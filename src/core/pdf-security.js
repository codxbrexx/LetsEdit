/**
 * Real PDF encryption / decryption (client-side, WebCrypto).
 *
 *  - encryptPdfBytes : AES-256 (V5 / R6, ISO 32000-2) with user + owner passwords and permissions.
 *  - decryptPdfBytes : removes protection from RC4-40, RC4-128, AES-128 (V4) and AES-256 (R5/R6)
 *                      files, authenticating either the user or the owner password.
 *
 * Only strings and streams are transformed; page content is never re-rendered, so text stays
 * selectable and vector quality is untouched.
 */

import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFHexString,
  PDFString,
  PDFDict,
  PDFArray,
  PDFRef,
  PDFRawStream,
  PDFStream,
  PDFBool,
  PDFObjectStreamParser,
  PDFParser
} from 'pdf-lib';
import { collectGarbage } from './engine/operations/compress-ops.js';
import { md5, rc4, padPassword, PDF_PADDING } from './pdf-crypto.js';

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('Secure encryption needs a modern browser with WebCrypto (HTTPS or localhost).');
  return s;
};

const ZERO_IV = new Uint8Array(16);

export class PdfPasswordError extends Error {
  constructor(message = 'Incorrect password') {
    super(message);
    this.name = 'PdfPasswordError';
    this.code = 'WRONG_PASSWORD';
  }
}

// ───────────────────────── byte helpers ─────────────────────────

const concat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};
const toHex = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s) => new TextEncoder().encode(s || '').slice(0, 127);

// ───────────────────────── AES primitives ─────────────────────────

async function aesKey(raw, usage) {
  return subtle().importKey('raw', raw, { name: 'AES-CBC' }, false, usage);
}

/** AES-CBC encrypt WITHOUT padding (input must be a multiple of 16). */
async function aesCbcEncryptNoPad(key, iv, data) {
  const out = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, await aesKey(key, ['encrypt']), data));
  return out.slice(0, data.length); // drop the PKCS#7 block WebCrypto appends
}

/** AES-CBC decrypt WITHOUT padding (input must be a multiple of 16). */
async function aesCbcDecryptNoPad(key, iv, data) {
  const k = await aesKey(key, ['encrypt', 'decrypt']);
  const lastBlock = data.slice(data.length - 16);
  // Craft a trailing block that decrypts to valid PKCS#7 padding so WebCrypto accepts the input.
  const pad = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: lastBlock }, k, new Uint8Array(0)));
  const full = concat(data, pad.slice(0, 16));
  return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv }, k, full));
}

/** PDF AES object encryption: random IV prefix + CBC/PKCS#7. */
async function aesEncryptObject(cryptoKey, data) {
  const iv = randomBytes(16);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, cryptoKey, data));
  return concat(iv, ct);
}

async function aesDecryptObject(cryptoKey, data) {
  if (data.length < 32) return new Uint8Array(0);
  const iv = data.slice(0, 16);
  let body = data.slice(16);
  body = body.slice(0, body.length - (body.length % 16));
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv }, cryptoKey, body));
  } catch {
    return data; // malformed padding: leave untouched rather than destroy the object
  }
}

// ───────────────────── ISO 32000-2 Algorithm 2.B ─────────────────────

async function sha(bits, data) {
  return new Uint8Array(await subtle().digest(`SHA-${bits}`, data));
}

export async function hashR6(password, salt, udata = new Uint8Array(0)) {
  let K = await sha(256, concat(password, salt, udata));
  let round = 0;
  for (;;) {
    const one = concat(password, K, udata);
    const K1 = new Uint8Array(one.length * 64);
    for (let i = 0; i < 64; i++) K1.set(one, i * one.length);
    const E = await aesCbcEncryptNoPad(K.slice(0, 16), K.slice(16, 32), K1);
    let mod = 0;
    for (let i = 0; i < 16; i++) mod += E[i];
    mod %= 3;
    K = await sha(mod === 0 ? 256 : mod === 1 ? 384 : 512, E);
    round++;
    if (round >= 64 && E[E.length - 1] <= round - 32) break;
  }
  return K.slice(0, 32);
}

const hashR5 = async (password, salt, udata = new Uint8Array(0)) => sha(256, concat(password, salt, udata));

// ───────────────────────── permissions ─────────────────────────

/** Build the signed 32-bit /P value. Unspecified permissions default to allowed. */
export function buildPermissions(perms = {}) {
  let p = 0xfffff0c0; // reserved bits set
  const allow = (flag, bits) => { if (flag !== false) p |= bits; };
  allow(perms.printing, 4 | 2048);
  allow(perms.modifying, 8 | 256 | 1024);
  allow(perms.annotating ?? perms.modifying, 32);
  allow(perms.copying, 16 | 512);
  return p | 0; // signed int32
}

// ───────────────────────── object traversal ─────────────────────────

const isStringObj = (o) => o instanceof PDFString || o instanceof PDFHexString;

/** Apply async transform `fn(bytes)->bytes` to every string nested inside a PDF object (not streams' data). */
async function mapStrings(obj, fn) {
  if (isStringObj(obj)) return PDFHexString.of(toHex(await fn(obj.asBytes())));
  if (obj instanceof PDFDict) {
    for (const [key, val] of Array.from(obj.entries())) {
      const next = await mapStrings(val, fn);
      if (next !== val) obj.set(key, next);
    }
  } else if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const val = obj.get(i);
      const next = await mapStrings(val, fn);
      if (next !== val) obj.set(i, next);
    }
  }
  return obj;
}

/** Walk every indirect object, transforming strings and stream data. */
async function transformDocument(doc, { stringFn, streamFn, skip }) {
  const { context } = doc;
  const entries = Array.from(context.enumerateIndirectObjects());
  for (const [ref, obj] of entries) {
    if (skip?.(ref, obj)) continue;
    if (obj instanceof PDFStream) {
      const type = obj.dict.get(PDFName.of('Type'));
      if (type instanceof PDFName && type.asString() === '/XRef') continue;
      await mapStrings(obj.dict, (b) => stringFn(ref, b));
      if (streamFn) {
        const rawStream = obj instanceof PDFRawStream ? obj : null;
        if (!rawStream) throw new Error('Unexpected non-raw stream encountered while processing the PDF.');
        const out = await streamFn(ref, rawStream.getContents(), rawStream.dict);
        if (out) {
          rawStream.dict.set(PDFName.of('Length'), PDFNumber.of(out.length));
          context.assign(ref, PDFRawStream.of(rawStream.dict, out));
        }
      }
    } else if (isStringObj(obj)) {
      context.assign(ref, await mapStrings(obj, (b) => stringFn(ref, b)));
    } else {
      await mapStrings(obj, (b) => stringFn(ref, b));
    }
  }
}

// ───────────────────────── encryption ─────────────────────────

/**
 * Encrypt a PDF with AES-256. Returns the protected file bytes.
 * @param {Uint8Array} pdfBytes
 * @param {{userPassword?:string, ownerPassword?:string, permissions?:object}} opts
 */
export async function encryptPdfBytes(pdfBytes, opts = {}) {
  pdfBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const userPassword = opts.userPassword ?? '';
  // A distinct owner secret makes the print/copy restrictions meaningful for whoever opens with the user password.
  const ownerPassword = opts.ownerPassword || toHex(randomBytes(16));

  // Normalise: a plain save gives us only raw streams and no object streams.
  const src = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const flat = await src.save({ useObjectStreams: false, updateMetadata: false });
  const doc = await PDFDocument.load(flat, { updateMetadata: false });
  if (doc.isEncrypted) throw new Error('This PDF is already encrypted. Unlock it first.');

  const fileKey = randomBytes(32);
  const P = buildPermissions(opts.permissions || {});
  const encryptMetadata = opts.encryptMetadata !== false;

  // User entries
  const uPwd = utf8(userPassword);
  const uVal = randomBytes(8);
  const uKeySalt = randomBytes(8);
  const U = concat(await hashR6(uPwd, uVal), uVal, uKeySalt); // 48 bytes
  const UE = await aesCbcEncryptNoPad(await hashR6(uPwd, uKeySalt), ZERO_IV, fileKey);

  // Owner entries (bound to U)
  const oPwd = utf8(ownerPassword);
  const oVal = randomBytes(8);
  const oKeySalt = randomBytes(8);
  const O = concat(await hashR6(oPwd, oVal, U), oVal, oKeySalt);
  const OE = await aesCbcEncryptNoPad(await hashR6(oPwd, oKeySalt, U), ZERO_IV, fileKey);

  // Perms block
  const perms = new Uint8Array(16);
  new DataView(perms.buffer).setInt32(0, P, true);
  perms.set([0xff, 0xff, 0xff, 0xff], 4);
  perms[8] = encryptMetadata ? 0x54 : 0x46; // 'T' / 'F'
  perms.set([0x61, 0x64, 0x62], 9); // 'adb'
  perms.set(randomBytes(4), 12);
  const Perms = await aesCbcEncryptNoPad(fileKey, ZERO_IV, perms);

  const key = await aesKey(fileKey, ['encrypt']);
  const encryptFn = (bytes) => aesEncryptObject(key, bytes);

  await transformDocument(doc, {
    stringFn: (_ref, bytes) => encryptFn(bytes),
    streamFn: async (_ref, bytes, dict) => {
      const type = dict.get(PDFName.of('Type'));
      if (!encryptMetadata && type instanceof PDFName && type.asString() === '/Metadata') return null;
      return encryptFn(bytes);
    }
  });

  const encryptDict = doc.context.obj({
    Filter: 'Standard',
    V: 5,
    R: 6,
    Length: 256,
    CF: { StdCF: { CFM: 'AESV3', AuthEvent: 'DocOpen', Length: 32 } },
    StmF: 'StdCF',
    StrF: 'StdCF',
    O: PDFHexString.of(toHex(O)),
    U: PDFHexString.of(toHex(U)),
    OE: PDFHexString.of(toHex(OE)),
    UE: PDFHexString.of(toHex(UE)),
    P,
    Perms: PDFHexString.of(toHex(Perms)),
    EncryptMetadata: encryptMetadata ? PDFBool.True : PDFBool.False
  });
  doc.context.trailerInfo.Encrypt = doc.context.register(encryptDict);

  return doc.save({ useObjectStreams: false, updateMetadata: false, addDefaultPage: false });
}

// ───────────────────────── decryption ─────────────────────────

const num = (ctx, v, d) => {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  return o instanceof PDFNumber ? o.asNumber() : d;
};
const strBytes = (ctx, v) => {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  return isStringObj(o) ? o.asBytes() : null;
};
const nameVal = (ctx, v) => {
  const o = v instanceof PDFRef ? ctx.lookup(v) : v;
  return o instanceof PDFName ? o.asString().replace(/^\//, '') : null;
};

function readEncryptDict(doc) {
  const { context } = doc;
  const ref = context.trailerInfo.Encrypt;
  const dict = ref instanceof PDFRef ? context.lookup(ref) : ref;
  if (!(dict instanceof PDFDict)) return null;
  const V = num(context, dict.get(PDFName.of('V')), 0);
  const R = num(context, dict.get(PDFName.of('R')), 2);
  let lengthBits = num(context, dict.get(PDFName.of('Length')), 40);
  const cfDict = dict.get(PDFName.of('CF'));
  const cf = cfDict instanceof PDFRef ? context.lookup(cfDict) : cfDict;
  const cfm = (name) => {
    if (!name || name === 'Identity') return 'None';
    if (!(cf instanceof PDFDict)) return 'V2';
    const f0 = cf.get(PDFName.of(name));
    const f = f0 instanceof PDFRef ? context.lookup(f0) : f0;
    if (!(f instanceof PDFDict)) return 'None';
    const m = nameVal(context, f.get(PDFName.of('CFM')));
    if (m === 'V2' || m === 'AESV2' || m === 'AESV3') return m;
    return 'None';
  };
  let stmMethod = 'V2';
  let strMethod = 'V2';
  if (V >= 4) {
    stmMethod = cfm(nameVal(context, dict.get(PDFName.of('StmF'))) || 'Identity');
    strMethod = cfm(nameVal(context, dict.get(PDFName.of('StrF'))) || 'Identity');
    if (stmMethod === 'AESV2' || strMethod === 'AESV2') lengthBits = 128;
  }
  const em = dict.get(PDFName.of('EncryptMetadata'));
  const encryptMetadata = !(em instanceof PDFBool && em.asBoolean() === false);
  return {
    dict, ref, V, R, lengthBits, stmMethod, strMethod, encryptMetadata,
    O: strBytes(context, dict.get(PDFName.of('O'))),
    U: strBytes(context, dict.get(PDFName.of('U'))),
    OE: strBytes(context, dict.get(PDFName.of('OE'))),
    UE: strBytes(context, dict.get(PDFName.of('UE'))),
    P: num(context, dict.get(PDFName.of('P')), 0)
  };
}

const eq = (a, b, n) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };

function computeLegacyKey(pwdPadded, enc, id0) {
  const n = enc.R === 2 ? 5 : Math.max(5, Math.min(16, enc.lengthBits / 8));
  const p = new Uint8Array(4);
  new DataView(p.buffer).setInt32(0, enc.P | 0, true);
  const parts = [pwdPadded, enc.O.slice(0, 32), p, id0];
  if (enc.R >= 4 && !enc.encryptMetadata) parts.push(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
  let h = md5(concat(...parts));
  if (enc.R >= 3) for (let i = 0; i < 50; i++) h = md5(h.slice(0, n));
  return h.slice(0, n);
}

function checkLegacyUserKey(key, enc, id0) {
  if (enc.R === 2) {
    return eq(rc4(key, PDF_PADDING), enc.U, 32) ? key : null;
  }
  let x = rc4(key, md5(concat(PDF_PADDING, id0)));
  for (let i = 1; i <= 19; i++) x = rc4(key.map(b => b ^ i), x);
  return eq(x, enc.U, 16) ? key : null;
}

function legacyUserPasswordFromOwner(ownerPwd, enc) {
  const n = enc.R === 2 ? 5 : Math.max(5, Math.min(16, enc.lengthBits / 8));
  let h = md5(padPassword(ownerPwd));
  if (enc.R >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const key = h.slice(0, n);
  let x = enc.O.slice(0, 32);
  if (enc.R === 2) return rc4(key, x);
  for (let i = 19; i >= 0; i--) x = rc4(key.map(b => b ^ i), x);
  return x;
}

async function authenticate(doc, enc, password) {
  const ids = doc.context.trailerInfo.ID;
  let id0 = new Uint8Array(0);
  if (ids instanceof PDFArray && ids.size() > 0) id0 = strBytes(doc.context, ids.get(0)) || id0;
  if (!id0.length && ids && ids.asArray) id0 = new Uint8Array(0);

  if (enc.R >= 5) {
    const pwd = utf8(password);
    const hash = enc.R === 5 ? hashR5 : hashR6;
    const U = enc.U;
    const O = enc.O;
    if (eq(await hash(pwd, U.slice(32, 40)), U, 32)) {
      const ik = await hash(pwd, U.slice(40, 48));
      return aesCbcDecryptNoPad(ik, ZERO_IV, enc.UE.slice(0, 32));
    }
    if (eq(await hash(pwd, O.slice(32, 40), U.slice(0, 48)), O, 32)) {
      const ik = await hash(pwd, O.slice(40, 48), U.slice(0, 48));
      return aesCbcDecryptNoPad(ik, ZERO_IV, enc.OE.slice(0, 32));
    }
    return null;
  }

  const pwdBytes = new TextEncoder().encode(password || '');
  const asUser = checkLegacyUserKey(computeLegacyKey(padPassword(password || ''), enc, id0), enc, id0);
  if (asUser) return asUser;
  const userPwdPadded = legacyUserPasswordFromOwner(password || '', enc);
  const viaOwner = checkLegacyUserKey(computeLegacyKey(userPwdPadded, enc, id0), enc, id0);
  void pwdBytes;
  return viaOwner;
}

function objectKey(fileKey, ref, method) {
  if (method === 'AESV3') return fileKey;
  const extra = [ref.objectNumber & 0xff, (ref.objectNumber >> 8) & 0xff, (ref.objectNumber >> 16) & 0xff,
    ref.generationNumber & 0xff, (ref.generationNumber >> 8) & 0xff];
  const parts = [fileKey, new Uint8Array(extra)];
  if (method === 'AESV2') parts.push(new Uint8Array([0x73, 0x41, 0x6c, 0x54])); // 'sAlT'
  return md5(concat(...parts)).slice(0, Math.min(fileKey.length + 5, 16));
}

/** True when the bytes are an encrypted PDF (does not need the password). */
export async function isPdfEncrypted(pdfBytes) {
  pdfBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.isEncrypted;
  } catch {
    // Encrypted files with object streams can fail to parse without decryption.
    const head = new TextDecoder('latin1').decode(pdfBytes.slice(-4096));
    return /\/Encrypt\b/.test(head);
  }
}

/**
 * Remove password protection. Throws PdfPasswordError for a wrong password.
 * Returns the decrypted PDF bytes (unchanged copy if the file was not encrypted).
 */
let objStmLock = Promise.resolve();

/**
 * Load a PDF while capturing /ObjStm streams instead of letting pdf-lib parse them.
 * In an encrypted file those streams are ciphertext: pdf-lib would fail on them and then discards
 * them, so we record each stream with its object number and parse it ourselves after decryption.
 * Serialised through a lock because it temporarily swaps pdf-lib parser methods.
 */
async function loadCapturingObjectStreams(bytes) {
  const run = async () => {
    const origForStream = PDFObjectStreamParser.forStream;
    const origHeader = PDFParser.prototype.parseIndirectObjectHeader;
    const captured = [];
    let lastRef = null;
    PDFParser.prototype.parseIndirectObjectHeader = function patchedHeader() {
      lastRef = origHeader.call(this);
      return lastRef;
    };
    PDFObjectStreamParser.forStream = (rawStream) => {
      captured.push({ ref: lastRef, stream: rawStream });
      return { parseIntoContext: async () => {} };
    };
    try {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      return { doc, objectStreams: captured };
    } finally {
      PDFObjectStreamParser.forStream = origForStream;
      PDFParser.prototype.parseIndirectObjectHeader = origHeader;
    }
  };
  const next = objStmLock.then(run, run);
  objStmLock = next.catch(() => {});
  return next;
}

/**
 * Remove password protection. Throws PdfPasswordError for a wrong password.
 * Returns the decrypted PDF bytes (an unchanged-content copy if the file was not encrypted).
 */
export async function decryptPdfBytes(pdfBytes, password = '') {
  pdfBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  let doc = null;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    // Encrypted object streams can make a normal load throw; retry with them bypassed below.
  }
  if (doc && !doc.isEncrypted) return await doc.save({ useObjectStreams: false, updateMetadata: false });

  let captured = [];
  try {
    ({ doc, objectStreams: captured } = await loadCapturingObjectStreams(pdfBytes));
  } catch (err) {
    throw new Error(`This file could not be read as a PDF (${err.message}).`);
  }
  if (!doc.isEncrypted) return await doc.save({ useObjectStreams: false, updateMetadata: false });

  const enc = readEncryptDict(doc);
  if (!enc || !enc.O || !enc.U) throw new Error('Unsupported or damaged PDF encryption dictionary.');
  if (nameVal(doc.context, enc.dict.get(PDFName.of('Filter'))) !== 'Standard') {
    throw new Error('This PDF uses a certificate/public-key security handler, which cannot be unlocked with a password.');
  }

  const fileKey = await authenticate(doc, enc, password);
  if (!fileKey) throw new PdfPasswordError(password ? 'Incorrect password' : 'This PDF needs a password to open');

  const { context } = doc;
  const encryptDictRef = enc.ref instanceof PDFRef ? enc.ref : null;
  const keyCache = new Map();
  const getAesKey = async (raw) => {
    const id = toHex(raw);
    if (!keyCache.has(id)) keyCache.set(id, await aesKey(raw, ['decrypt']));
    return keyCache.get(id);
  };

  const decryptWith = async (method, ref, bytes) => {
    if (method === 'None') return bytes;
    const k = objectKey(fileKey, ref, method);
    if (method === 'V2') return rc4(k, bytes);
    return aesDecryptObject(await getAesKey(k), bytes);
  };

  // 1. Decrypt the captured object streams as a whole (their members are not individually encrypted).
  const objectStreams = [];
  for (const { ref, stream } of captured) {
    if (!ref) continue;
    const bytes = await decryptWith(enc.stmMethod, ref, stream.getContents());
    objectStreams.push({ dict: stream.dict, bytes });
  }

  // 2. Decrypt all remaining strings and streams.
  await transformDocument(doc, {
    skip: (ref) => encryptDictRef && ref === encryptDictRef,
    stringFn: (ref, bytes) => decryptWith(enc.strMethod, ref, bytes),
    streamFn: async (ref, bytes, dict) => {
      const type = dict.get(PDFName.of('Type'));
      if (!enc.encryptMetadata && type instanceof PDFName && type.asString() === '/Metadata') return null;
      // Streams with an explicit Identity crypt filter are stored in the clear.
      const filter = dict.get(PDFName.of('Filter'));
      if (filter instanceof PDFName && filter.asString() === '/Crypt') return null;
      return decryptWith(enc.stmMethod, ref, bytes);
    }
  });

  // 3. Parse the now-readable object streams back into the document.
  for (const { dict, bytes } of objectStreams) {
    dict.set(PDFName.of('Length'), PDFNumber.of(bytes.length));
    await PDFObjectStreamParser.forStream(PDFRawStream.of(dict, bytes)).parseIntoContext();
  }

  if (encryptDictRef) context.delete(encryptDictRef);
  delete context.trailerInfo.Encrypt;
  collectGarbage(doc);
  return doc.save({ useObjectStreams: false, updateMetadata: false, addDefaultPage: false });
}
