import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { md5, rc4 } from '../src/core/pdf-crypto.js';
import {
  encryptPdfBytes,
  decryptPdfBytes,
  isPdfEncrypted,
  buildPermissions,
  PdfPasswordError
} from '../src/core/pdf-security.js';

async function makePdf(pages = 2) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    doc.addPage([300, 300]).drawText(`Secret page ${i + 1}`, { x: 20, y: 150, size: 18, font });
  }
  doc.setTitle('Confidential Title');
  return doc.save();
}

describe('pdf-crypto primitives', () => {
  test('md5 matches Node crypto for several lengths', () => {
    for (const len of [0, 1, 55, 56, 63, 64, 65, 200]) {
      const data = new Uint8Array(len).map((_, i) => (i * 7 + 3) & 255);
      const expected = createHash('md5').update(data).digest('hex');
      assert.equal(Buffer.from(md5(data)).toString('hex'), expected, `length ${len}`);
    }
  });

  test('rc4 is symmetric', () => {
    const key = new TextEncoder().encode('key');
    const data = new TextEncoder().encode('Plaintext');
    assert.deepEqual(rc4(key, rc4(key, data)), data);
  });

  test('buildPermissions clears flags when restricted', () => {
    const all = buildPermissions({});
    const noPrint = buildPermissions({ printing: false });
    const noCopy = buildPermissions({ copying: false });
    assert.ok((all & 4) !== 0 && (all & 16) !== 0);
    assert.equal(noPrint & 4, 0);
    assert.equal(noPrint & 2048, 0);
    assert.equal(noCopy & 16, 0);
    assert.ok((noCopy & 4) !== 0);
  });
});

describe('AES-256 protect / unlock', () => {
  test('encrypted output is flagged encrypted, uses AES-256 R6 and hides plaintext', async () => {
    const enc = await encryptPdfBytes(await makePdf(), { userPassword: 'open-sesame' });
    assert.equal(await isPdfEncrypted(enc), true);
    const doc = await PDFDocument.load(enc, { ignoreEncryption: true });
    const encDict = doc.context.lookup(doc.context.trailerInfo.Encrypt);
    assert.equal(encDict.get(PDFName.of('V')).asNumber(), 5);
    assert.equal(encDict.get(PDFName.of('R')).asNumber(), 6);
    assert.equal(encDict.get(PDFName.of('U')).asBytes().length, 48);
    const raw = Buffer.from(enc).toString('latin1');
    assert.ok(!raw.includes('Confidential Title'), 'Info strings must not be stored in the clear');
  });

  test('round trip with the user password restores a readable, identical page set', async () => {
    const original = await makePdf(3);
    const enc = await encryptPdfBytes(original, { userPassword: 'pw1' });
    const dec = await decryptPdfBytes(enc, 'pw1');
    assert.equal(await isPdfEncrypted(dec), false);
    const doc = await PDFDocument.load(dec);
    assert.equal(doc.getPageCount(), 3);
    assert.equal(doc.getTitle(), 'Confidential Title');
    // every page's content stream must inflate back to the original drawing text
    const texts = [];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!obj.getContents) continue;
      try { texts.push(Buffer.from(inflateSync(Buffer.from(obj.getContents()))).toString('latin1')); } catch { /* not flate */ }
    }
    const joined = texts.join('\n');
    const hex = (t) => Buffer.from(t, 'latin1').toString('hex').toUpperCase();
    for (let i = 1; i <= 3; i++) {
      assert.ok(joined.toUpperCase().includes(hex(`Secret page ${i}`)), `page ${i} text recovered`);
    }
  });

  test('wrong password throws PdfPasswordError', async () => {
    const enc = await encryptPdfBytes(await makePdf(), { userPassword: 'right' });
    await assert.rejects(() => decryptPdfBytes(enc, 'wrong'), (e) => e instanceof PdfPasswordError);
    await assert.rejects(() => decryptPdfBytes(enc, ''), (e) => e instanceof PdfPasswordError);
  });

  test('owner password also unlocks', async () => {
    const enc = await encryptPdfBytes(await makePdf(), { userPassword: 'user', ownerPassword: 'owner' });
    const dec = await decryptPdfBytes(enc, 'owner');
    assert.equal((await PDFDocument.load(dec)).getPageCount(), 2);
  });

  test('unicode passwords work', async () => {
    const enc = await encryptPdfBytes(await makePdf(), { userPassword: 'pässwörd-密码' });
    const dec = await decryptPdfBytes(enc, 'pässwörd-密码');
    assert.equal((await PDFDocument.load(dec)).getPageCount(), 2);
  });

  test('decrypting a file that is not encrypted returns a valid PDF', async () => {
    const dec = await decryptPdfBytes(await makePdf(2), '');
    assert.equal((await PDFDocument.load(dec)).getPageCount(), 2);
  });

  test('encrypting an already encrypted file is rejected', async () => {
    const enc = await encryptPdfBytes(await makePdf(), { userPassword: 'x' });
    await assert.rejects(() => encryptPdfBytes(enc, { userPassword: 'y' }), /encrypt/i);
  });
});

// Files produced by independent encryptors (pypdf, Ghostscript) – proves real-world interoperability.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'encrypted');
const load = (n) => new Uint8Array(readFileSync(join(FIX, n)));
const hexOf = (t) => Buffer.from(t, 'latin1').toString('hex').toUpperCase();

function allStreamText(doc) {
  const out = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!obj.getContents) continue;
    try { out.push(Buffer.from(inflateSync(Buffer.from(obj.getContents()))).toString('latin1')); } catch { /* not flate */ }
  }
  return out.join('\n').toUpperCase();
}

describe('Unlock files made by other tools', () => {
  const cases = [
    ['pypdf-aes128.pdf', 'AES-128 (V4/R4)'],
    ['pypdf-aes256.pdf', 'AES-256 (V5/R6)'],
    ['pypdf-rc4-128.pdf', 'RC4-128 (R3)'],
    ['pypdf-rc4-40.pdf', 'RC4-40 (R2)'],
    ['gs-rc4-128-objstm.pdf', 'RC4-128 with encrypted object streams']
  ];
  for (const [file, label] of cases) {
    test(`${label}: user + owner password unlock, wrong password rejected`, async () => {
      const bytes = load(file);
      assert.equal(await isPdfEncrypted(bytes), true);
      for (const pw of ['user1', 'owner1']) {
        const dec = await decryptPdfBytes(bytes, pw);
        assert.equal(await isPdfEncrypted(dec), false);
        const doc = await PDFDocument.load(dec);
        assert.equal(doc.getPageCount(), 4);
        const text = allStreamText(doc);
        assert.ok(text.includes(hexOf('Alpha Invoice page 1')) || text.includes('ALPHA INVOICE PAGE 1'), 'page text restored');
        if (!file.startsWith('gs-')) assert.equal(doc.getTitle(), 'Fixture Title');
      }
      await assert.rejects(() => decryptPdfBytes(bytes, 'nope'), (e) => e instanceof PdfPasswordError);
      await assert.rejects(() => decryptPdfBytes(bytes, ''), (e) => e instanceof PdfPasswordError);
    });
  }
});
