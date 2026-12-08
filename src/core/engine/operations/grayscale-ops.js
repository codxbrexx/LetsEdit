/**
 * Adobe Acrobat Pro & iLovePDF Color Space Inversion & DeviceGray Grayscale Toner Saver Engine
 * Converts RGB/CMYK/ICCBased/Indexed/Lab/CalRGB vectors, strokes, text operators, shadings,
 * patterns, annotations, Form XObjects, and embedded image XObjects into genuine 1-channel
 * DeviceGray (both FlateDecode and 1-component DCTDecode JPEG) across Browser and Node.js,
 * while preserving image masks (/ImageMask, /SMask, /Mask) and scoping strictly by pageRange.
 */

import { parsePageRange } from '../../../utils/page-range.js';
import { ownedBytes } from '../../../utils/pdfjs-helpers.js';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
  rgb
} from 'pdf-lib';

// Standard ITU-T.81 Annex K.1 luminance quantization table
const STD_LUM_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99
];

const ZIGZAG_ORDER = [
   0,  1,  8, 16,  9,  2,  3, 10,
  17, 24, 32, 25, 18, 11,  4,  5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13,  6,  7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63
];

// ITU-T.81 Table K.3 (DC Luminance Huffman)
const DC_LUM_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUM_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// ITU-T.81 Table K.5 (AC Luminance Huffman)
const AC_LUM_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const AC_LUM_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa
];

function buildHuffmanEncodeTable(bits, vals) {
  const table = new Array(256);
  let code = 0;
  let p = 0;
  for (let len = 1; len <= 16; len++) {
    const count = bits[len - 1];
    for (let i = 0; i < count; i++) {
      table[vals[p++]] = [code, len];
      code++;
    }
    code <<= 1;
  }
  return table;
}

const DC_LUM_HUFF = buildHuffmanEncodeTable(DC_LUM_BITS, DC_LUM_VALS);
const AC_LUM_HUFF = buildHuffmanEncodeTable(AC_LUM_BITS, AC_LUM_VALS);

const DCT_COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  const cu = u === 0 ? 1 / Math.SQRT2 : 1;
  for (let x = 0; x < 8; x++) {
    DCT_COS[u * 8 + x] = 0.5 * cu * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

/**
 * Probe JPEG SOF header for dimensions and component count.
 */
export function readJpegInfo(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    while (i + 1 < bytes.length && bytes[i + 1] === 0xff) i++;
    if (i + 1 >= bytes.length) break;
    const marker = bytes[i + 1];
    if (marker === 0x00 || marker === 0x01 || marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (i + 3 >= bytes.length) break;
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 9 >= bytes.length) return null;
      return {
        height: (bytes[i + 5] << 8) | bytes[i + 6],
        width: (bytes[i + 7] << 8) | bytes[i + 8],
        components: bytes[i + 9]
      };
    }
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return null;
}

/**
 * Pure-JS Baseline 1-Channel Grayscale JPEG Encoder (SOF0, 1 component Y, JFIF 1.01).
 * Works identically in Node.js and Browser without relying on canvas RGB JPEG output.
 */
export function encodeGrayscaleJpeg(grayPixels, width, height, quality = 90) {
  const q = Math.max(1, Math.min(100, Math.round(quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  const qTable = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    qTable[i] = Math.max(1, Math.min(255, Math.floor((STD_LUM_QUANT[i] * scale + 50) / 100)));
  }

  const out = [];
  const pushBytes = (arr) => {
    for (let i = 0; i < arr.length; i++) out.push(arr[i]);
  };

  // SOI + APP0 (JFIF 1.01)
  pushBytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  // DQT (Table 0, 8-bit precision)
  pushBytes([0xff, 0xdb, 0x00, 0x43, 0x00]);
  for (let i = 0; i < 64; i++) out.push(qTable[ZIGZAG_ORDER[i]]);
  // SOF0 (Baseline DCT, 8-bit, 1 component)
  pushBytes([
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00
  ]);
  // DHT DC (Class 0, ID 0)
  const dcLen = 2 + 1 + 16 + DC_LUM_VALS.length;
  pushBytes([0xff, 0xc4, (dcLen >> 8) & 0xff, dcLen & 0xff, 0x00]);
  pushBytes(DC_LUM_BITS);
  pushBytes(DC_LUM_VALS);
  // DHT AC (Class 1, ID 0)
  const acLen = 2 + 1 + 16 + AC_LUM_VALS.length;
  pushBytes([0xff, 0xc4, (acLen >> 8) & 0xff, acLen & 0xff, 0x10]);
  pushBytes(AC_LUM_BITS);
  pushBytes(AC_LUM_VALS);
  // SOS (1 component)
  pushBytes([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);

  let bitBuf = 0;
  let bitCount = 0;
  const writeBits = (val, nbits) => {
    bitBuf = (bitBuf << nbits) | (val & ((1 << nbits) - 1));
    bitCount += nbits;
    while (bitCount >= 8) {
      bitCount -= 8;
      const b = (bitBuf >>> bitCount) & 0xff;
      out.push(b);
      if (b === 0xff) out.push(0x00);
    }
  };
  const bitSize = (v) => {
    let a = v < 0 ? -v : v;
    let n = 0;
    while (a > 0) { n++; a >>= 1; }
    return n;
  };
  const writeVli = (v, n) => writeBits(v < 0 ? v + (1 << n) - 1 : v, n);

  const tmp = new Float64Array(64);
  const coeffs = new Int32Array(64);
  let prevDc = 0;

  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      for (let y = 0; y < 8; y++) {
        const sy = y + by < height ? y + by : height - 1;
        const rowOff = sy * width;
        for (let u = 0; u < 8; u++) {
          let sum = 0;
          const cOff = u * 8;
          for (let x = 0; x < 8; x++) {
            const sx = x + bx < width ? x + bx : width - 1;
            sum += (grayPixels[rowOff + sx] - 128) * DCT_COS[cOff + x];
          }
          tmp[y * 8 + u] = sum;
        }
      }

      for (let u = 0; u < 8; u++) {
        for (let v = 0; v < 8; v++) {
          let sum = 0;
          const cOff = v * 8;
          for (let y = 0; y < 8; y++) {
            sum += tmp[y * 8 + u] * DCT_COS[cOff + y];
          }
          const idx = v * 8 + u;
          coeffs[idx] = Math.round(sum / qTable[idx]);
        }
      }

      // DC coefficient (clamp diff to 11-bit category max [-2047..2047])
      const rawDcDiff = coeffs[0] - prevDc;
      const dcDiff = Math.max(-2047, Math.min(2047, rawDcDiff));
      prevDc += dcDiff;
      if (dcDiff === 0) {
        const [c, l] = DC_LUM_HUFF[0];
        writeBits(c, l);
      } else {
        const s = bitSize(dcDiff);
        const [c, l] = DC_LUM_HUFF[s];
        writeBits(c, l);
        writeVli(dcDiff, s);
      }

      // AC coefficients in zigzag order (clamp to 10-bit baseline category max [-1023..1023])
      let end = 63;
      while (end > 0 && coeffs[ZIGZAG_ORDER[end]] === 0) end--;
      if (end === 0) {
        const [c, l] = AC_LUM_HUFF[0x00];
        writeBits(c, l);
      } else {
        let p = 1;
        while (p <= end) {
          let zeros = 0;
          while (p <= end && coeffs[ZIGZAG_ORDER[p]] === 0) {
            zeros++;
            p++;
          }
          while (zeros >= 16) {
            const [c, l] = AC_LUM_HUFF[0xf0];
            writeBits(c, l);
            zeros -= 16;
          }
          const val = Math.max(-1023, Math.min(1023, coeffs[ZIGZAG_ORDER[p++]]));
          if (val === 0) continue;
          const s = bitSize(val);
          const [c, l] = AC_LUM_HUFF[(zeros << 4) | s];
          writeBits(c, l);
          writeVli(val, s);
        }
        if (end < 63) {
          const [c, l] = AC_LUM_HUFF[0x00];
          writeBits(c, l);
        }
      }
    }
  }

  if (bitCount > 0) writeBits((1 << (8 - bitCount)) - 1, 8 - bitCount);
  pushBytes([0xff, 0xd9]);
  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// PDF Object & Stream Helpers
// ---------------------------------------------------------------------------

function nameOf(obj) {
  return obj instanceof PDFName ? (obj.decodeText?.() ?? String(obj).replace(/^\//, '')) : null;
}

function numberOf(context, val, fallback = undefined) {
  const o = val instanceof PDFRef ? context.lookup(val) : val;
  return o instanceof PDFNumber ? o.asNumber() : fallback;
}

function numbersFromArray(context, obj) {
  const resolved = obj instanceof PDFRef ? context.lookup(obj) : obj;
  if (!(resolved instanceof PDFArray)) return null;
  const out = [];
  for (let i = 0; i < resolved.size(); i++) {
    const n = numberOf(context, resolved.get(i));
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    out.push(n);
  }
  return out;
}

function filtersOf(context, dict) {
  let f = dict.get(PDFName.of('Filter'));
  if (f instanceof PDFRef) f = context.lookup(f);
  if (!f) return [];
  if (f instanceof PDFArray) return f.asArray().map((item) => nameOf(item instanceof PDFRef ? context.lookup(item) : item));
  const single = nameOf(f);
  return single ? [single] : [];
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterDecodeParms(context, dict, data, defaultWidth = 0, defaultColors = 1, defaultBpc = 8) {
  let dp = dict.get(PDFName.of('DecodeParms'));
  if (dp instanceof PDFRef) dp = context.lookup(dp);
  if (dp instanceof PDFArray) {
    // Take first dict with Predictor if filter array was used
    for (let i = 0; i < dp.size(); i++) {
      const candidate = context.lookup(dp.get(i));
      if (candidate instanceof PDFDict && candidate.has(PDFName.of('Predictor'))) {
        dp = candidate;
        break;
      }
    }
  }
  if (!(dp instanceof PDFDict)) return data;

  const predictor = numberOf(context, dp.get(PDFName.of('Predictor')), 1);
  if (predictor <= 1) return data;

  const colors = numberOf(context, dp.get(PDFName.of('Colors')), defaultColors);
  const bpc = numberOf(context, dp.get(PDFName.of('BitsPerComponent')), defaultBpc);
  const columns = numberOf(context, dp.get(PDFName.of('Columns')), defaultWidth);
  if (!columns || !colors || !bpc) return data;

  const rowBytes = Math.ceil((columns * colors * bpc) / 8);

  if (predictor === 2) {
    // TIFF Predictor 2 (horizontal differencing)
    if (bpc !== 8) return data;
    const rows = Math.floor(data.length / rowBytes);
    const out = new Uint8Array(rows * rowBytes);
    for (let y = 0; y < rows; y++) {
      const off = y * rowBytes;
      for (let x = 0; x < rowBytes; x++) {
        out[off + x] = (data[off + x] + (x >= colors ? out[off + x - colors] : 0)) & 0xff;
      }
    }
    return out;
  }

  if (predictor >= 10) {
    // PNG Predictor (1 filter byte + rowBytes per scanline)
    const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
    const stride = rowBytes + 1;
    const rows = Math.floor(data.length / stride);
    if (rows === 0) return data;
    const out = new Uint8Array(rows * rowBytes);
    let prior = new Uint8Array(rowBytes);
    for (let y = 0; y < rows; y++) {
      const inOff = y * stride;
      const outOff = y * rowBytes;
      const filterType = data[inOff];
      for (let x = 0; x < rowBytes; x++) {
        const raw = data[inOff + 1 + x];
        const left = x >= bpp ? out[outOff + x - bpp] : 0;
        const up = prior[x];
        const upLeft = x >= bpp ? prior[x - bpp] : 0;
        let val = raw;
        if (filterType === 1) val = (raw + left) & 0xff;
        else if (filterType === 2) val = (raw + up) & 0xff;
        else if (filterType === 3) val = (raw + ((left + up) >> 1)) & 0xff;
        else if (filterType === 4) val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
        out[outOff + x] = val;
      }
      prior = out.subarray(outOff, outOff + rowBytes);
    }
    return out;
  }

  return data;
}

function decodePdfStreamBytes(context, stream, defaultWidth = 0, defaultColors = 1, defaultBpc = 8) {
  if (!stream) return null;
  let rawBytes;
  if (typeof stream.getUnencodedContents === 'function') {
    rawBytes = stream.getUnencodedContents();
  } else if (stream instanceof PDFRawStream || stream.dict) {
    const filters = filtersOf(context, stream.dict);
    const hasFilter = filters.length > 0;
    if (!hasFilter) {
      rawBytes = stream.getContents();
    } else {
      rawBytes = decodePDFRawStream({ dict: stream.dict, contents: stream.getContents() }).getBytes();
    }
  } else {
    return null;
  }
  return unfilterDecodeParms(context, stream.dict, rawBytes, defaultWidth, defaultColors, defaultBpc);
}

function encodeLatin1(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function makeFlateStream(context, origDict, rawBytes) {
  const deflated = context.flateStream(rawBytes).contents;
  const newDict = origDict ? origDict.clone(context) : context.obj({});
  newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
  newDict.set(PDFName.of('Length'), PDFNumber.of(deflated.length));
  newDict.delete(PDFName.of('DecodeParms'));
  return PDFRawStream.of(newDict, deflated);
}

function resolveColorSpace(context, csObj, depth = 0) {
  if (!csObj || depth > 5) return { kind: 'Unknown', components: 0, csObj };
  const resolved = csObj instanceof PDFRef ? context.lookup(csObj) : csObj;
  if (resolved instanceof PDFName) {
    const nm = nameOf(resolved);
    if (nm === 'DeviceGray' || nm === 'CalGray' || nm === 'G') return { kind: nm === 'G' ? 'DeviceGray' : nm, components: 1, csObj: resolved };
    if (nm === 'DeviceRGB' || nm === 'CalRGB' || nm === 'RGB') return { kind: nm === 'RGB' ? 'DeviceRGB' : nm, components: 3, csObj: resolved };
    if (nm === 'DeviceCMYK' || nm === 'CMYK') return { kind: 'DeviceCMYK', components: 4, csObj: resolved };
    if (nm === 'Pattern') return { kind: 'Pattern', components: 0, csObj: resolved };
    return { kind: nm || 'Unknown', components: 0, csObj: resolved };
  }
  if (resolved instanceof PDFArray && resolved.size() > 0) {
    const head = nameOf(context.lookup(resolved.get(0)));
    if (head === 'CalGray') return { kind: 'CalGray', components: 1, csObj: resolved };
    if (head === 'CalRGB') return { kind: 'CalRGB', components: 3, csObj: resolved };
    if (head === 'Lab') return { kind: 'Lab', components: 3, csObj: resolved };
    if (head === 'DeviceRGB' || head === 'DeviceGray' || head === 'DeviceCMYK') {
      return resolveColorSpace(context, resolved.get(0), depth + 1);
    }
    if (head === 'ICCBased') {
      const prof = context.lookup(resolved.get(1));
      const n = prof?.dict ? numberOf(context, prof.dict.get(PDFName.of('N')), 3) : 3;
      const alt = prof?.dict ? resolveColorSpace(context, prof.dict.get(PDFName.of('Alternate')), depth + 1) : null;
      return { kind: 'ICCBased', components: n, iccN: n, altKind: alt?.kind || null, csObj: resolved };
    }
    if (head === 'Indexed' || head === 'I') {
      const base = resolveColorSpace(context, resolved.get(1), depth + 1);
      const hival = numberOf(context, resolved.get(2), 255);
      const lookupObj = context.lookup(resolved.get(3));
      return { kind: 'Indexed', components: 1, base, hival, lookupObj, csObj: resolved };
    }
    if (head === 'Pattern') {
      const base = resolved.size() > 1 ? resolveColorSpace(context, resolved.get(1), depth + 1) : null;
      return { kind: 'Pattern', components: base ? base.components : 0, base, csObj: resolved };
    }
    if (head === 'Separation') {
      const sepName = nameOf(context.lookup(resolved.get(1)));
      const alt = resolveColorSpace(context, resolved.get(2), depth + 1);
      const fnObj = context.lookup(resolved.get(3));
      return { kind: 'Separation', components: 1, sepName, alt, fnObj, csObj: resolved };
    }
    if (head === 'DeviceN') {
      const namesArr = context.lookup(resolved.get(1));
      const n = namesArr instanceof PDFArray ? namesArr.size() : 1;
      const alt = resolveColorSpace(context, resolved.get(2), depth + 1);
      const fnObj = context.lookup(resolved.get(3));
      return { kind: 'DeviceN', components: n, alt, fnObj, csObj: resolved };
    }
  }
  return { kind: 'Unknown', components: 0, csObj: resolved };
}

function isConvertibleColorSpace(csInfo, mode = 'standard') {
  if (!csInfo) return false;
  switch (csInfo.kind) {
    case 'DeviceRGB':
    case 'CalRGB':
    case 'DeviceCMYK':
    case 'Lab':
    case 'Separation':
    case 'DeviceN':
      return true;
    case 'ICCBased':
      return csInfo.components !== 1 || mode !== 'standard';
    case 'Indexed':
      return isConvertibleColorSpace(csInfo.base, mode) || mode !== 'standard';
    case 'DeviceGray':
    case 'CalGray':
      return mode !== 'standard';
    default:
      return false;
  }
}

function isColorArrayConvertible(arr, mode = 'standard') {
  if (!arr) return false;
  if (arr.length === 3 || arr.length === 4) return true;
  if (arr.length === 1 && mode !== 'standard') return true;
  return false;
}

// ---------------------------------------------------------------------------
// Raster Luminance & Pixel Conversion
// ---------------------------------------------------------------------------

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function applyToneCurve(lum, mode, preserveBlackText, isRaster) {
  if (isRaster) {
    if (mode === 'high-contrast') {
      lum = 1.35 * (lum - 0.5) + 0.5;
    } else if (mode === 'deep-monochrome' || mode === 'monochrome') {
      lum = lum < 0.52 ? 0.0 : 1.0;
    } else if (mode === 'toner-saver') {
      if (preserveBlackText && lum <= 0.10) return 0.0;
      if (lum >= 0.98) return 1.0;
      lum = Math.min(1.0, lum * 0.75 + 0.22);
    }
    return clamp01(lum);
  }

  if (preserveBlackText && lum <= 0.18) {
    return 0.0;
  }
  if (mode === 'high-contrast') {
    lum = 1.35 * (lum - 0.5) + 0.5;
  } else if (mode === 'deep-monochrome' || mode === 'monochrome') {
    lum = lum < 0.52 ? 0.0 : 1.0;
  } else if (mode === 'toner-saver') {
    if (lum >= 0.98) return 1.0;
    lum = Math.min(1.0, lum * 0.75 + 0.22);
  }
  return clamp01(lum);
}

function cmykToLum(c, m, y, k, mode, preserveBlackText, isRaster) {
  const r = (1 - c) * (1 - k);
  const g = (1 - m) * (1 - k);
  const b = (1 - y) * (1 - k);
  return applyToneCurve(0.299 * r + 0.587 * g + 0.114 * b, mode, preserveBlackText, isRaster);
}

function computeColorArrayLuminance(arr, mode, preserveBlackText, isRaster = false) {
  if (arr.length === 3) {
    return applyToneCurve(0.299 * arr[0] + 0.587 * arr[1] + 0.114 * arr[2], mode, preserveBlackText, isRaster);
  }
  if (arr.length === 4) {
    return cmykToLum(arr[0], arr[1], arr[2], arr[3], mode, preserveBlackText, isRaster);
  }
  if (arr.length === 1) {
    const v = clamp01(arr[0]);
    if (mode === 'standard') return v;
    if (v >= 0.99) return 1.0;
    return applyToneCurve(v, mode, preserveBlackText, isRaster);
  }
  return 0;
}

function applyDecode(val01, decodeArr, compIdx) {
  if (!decodeArr || decodeArr.length < (compIdx + 1) * 2) return val01;
  const dMin = decodeArr[compIdx * 2];
  const dMax = decodeArr[compIdx * 2 + 1];
  return clamp01(dMin + val01 * (dMax - dMin));
}

function rgbaToGray(rgba, width, height, mode, preserveBlackText) {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    const lum = applyToneCurve(0.299 * r + 0.587 * g + 0.114 * b, mode, preserveBlackText, true);
    gray[i] = Math.round(lum * 255);
  }
  return gray;
}

function rgbToGray(rgbBytes, width, height, mode, preserveBlackText) {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0, p = 0; i < total; i++, p += 3) {
    const r = rgbBytes[p] / 255;
    const g = rgbBytes[p + 1] / 255;
    const b = rgbBytes[p + 2] / 255;
    const lum = applyToneCurve(0.299 * r + 0.587 * g + 0.114 * b, mode, preserveBlackText, true);
    gray[i] = Math.round(lum * 255);
  }
  return gray;
}

function unpackIndexedPixels(raw, width, height, bpc) {
  const total = width * height;
  if (bpc === 8 && raw.length >= total) return raw.subarray(0, total);
  const out = new Uint8Array(total);
  const mask = (1 << bpc) - 1;
  const rowBytes = Math.ceil((width * bpc) / 8);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes;
    const outOff = y * width;
    for (let x = 0; x < width; x++) {
      const bitPos = x * bpc;
      const byteIdx = rowOff + (bitPos >> 3);
      if (byteIdx >= raw.length) break;
      const shift = 8 - bpc - (bitPos & 7);
      out[outOff + x] = (raw[byteIdx] >> shift) & mask;
    }
  }
  return out;
}

function getLookupBytes(context, lookupObj) {
  if (!lookupObj) return null;
  if (lookupObj instanceof PDFStream || lookupObj instanceof PDFRawStream) {
    return decodePdfStreamBytes(context, lookupObj);
  }
  if (lookupObj instanceof PDFHexString) {
    const hex = lookupObj.asString().replace(/[^0-9a-fA-F]/g, '');
    const out = new Uint8Array(Math.floor(hex.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  if (lookupObj instanceof PDFString) {
    const s = lookupObj.asString();
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Browser & PDF.js Image Decoding
// ---------------------------------------------------------------------------

async function decodeJpegViaBrowser(jpegBytes, width, height) {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  let bitmap;
  try {
    const blob = new Blob([jpegBytes], { type: 'image/jpeg' });
    try {
      bitmap = await createImageBitmap(blob, { imageOrientation: 'none', colorSpaceConversion: 'none' });
    } catch {
      bitmap = await createImageBitmap(blob);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}

function bitmapToRgba(bitmap, width, height) {
  let canvas;
  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(width, height);
  } else {
    return null;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  return new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
}

async function importPdfJs() {
  if (typeof window === 'undefined') {
    return await import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  const pdfjs = await import('pdfjs-dist');
  if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
    try {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    } catch {
      // Ignore if bundler does not resolve worker URL
    }
  }
  return pdfjs;
}

/**
 * Decodes complex PDF images (DCTDecode JPEG, JPXDecode, CCITT, JBIG2, DeviceCMYK, ICCBased,
 * Separation, DeviceN, Lab, color-key Mask) using a single synthetic 1-image-per-page helper PDF.
 * SMask and explicit Mask streams are intentionally excluded so color pixels remain unblended.
 */
async function decodeBatchWithPdfJs(srcDoc, jobs) {
  if (!jobs || jobs.length === 0) return new Map();

  const helperDoc = await PDFDocument.create();
  const copier = PDFObjectCopier.for(srcDoc.context, helperDoc.context);
  const copyKeys = [
    'Width', 'Height', 'BitsPerComponent', 'ColorSpace', 'Filter',
    'DecodeParms', 'Decode', 'ColorTransform', 'Interpolate', 'Intent', 'SMaskInData'
  ];

  const validJobs = [];
  for (const job of jobs) {
    try {
      const srcDict = job.stream.dict;
      const rawContents = job.stream.getContents();
      const hDict = helperDoc.context.obj({
        Type: 'XObject',
        Subtype: 'Image'
      });

      for (const k of copyKeys) {
        const keyName = PDFName.of(k);
        if (srcDict.has(keyName)) {
          hDict.set(keyName, copier.copy(srcDict.get(keyName)));
        }
      }

      // Copy Mask only when it is a color-key array ([min max ...]), never an explicit mask stream ref
      const maskVal = srcDict.get(PDFName.of('Mask'));
      if (maskVal) {
        const resolvedMask = srcDoc.context.lookup(maskVal);
        if (resolvedMask instanceof PDFArray) {
          hDict.set(PDFName.of('Mask'), copier.copy(resolvedMask));
        }
      }

      hDict.set(PDFName.of('Length'), PDFNumber.of(rawContents.length));
      const hStream = PDFRawStream.of(hDict, rawContents);
      const hRef = helperDoc.context.register(hStream);

      const page = helperDoc.addPage([Math.max(1, job.width), Math.max(1, job.height)]);
      page.node.set(PDFName.of('Resources'), helperDoc.context.obj({ XObject: { Im0: hRef } }));
      page.node.set(
        PDFName.of('Contents'),
        helperDoc.context.register(
          helperDoc.context.flateStream(new TextEncoder().encode(`q ${job.width} 0 0 ${job.height} 0 0 cm /Im0 Do Q`))
        )
      );
      validJobs.push(job);
    } catch {
      // Skip uncopyable stream
    }
  }

  const decodedMap = new Map();
  if (validJobs.length === 0) return decodedMap;

  const helperBytes = await helperDoc.save({ useObjectStreams: false });
  const pdfjs = await importPdfJs();
  const task = pdfjs.getDocument({ data: ownedBytes(helperBytes), verbosity: 0, isEvalSupported: false });

  try {
    const pdoc = await task.promise;
    const { OPS, ImageKind } = pdfjs;

    for (let idx = 0; idx < validJobs.length; idx++) {
      const job = validJobs[idx];
      let page;
      try {
        page = await pdoc.getPage(idx + 1);
        const ops = await page.getOperatorList();
        let imgObj = null;

        for (let i = 0; i < ops.fnArray.length; i++) {
          const fn = ops.fnArray[i];
          if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
            const name = ops.argsArray[i][0];
            imgObj = await new Promise((resolve) => {
              if (page.objs.has(name)) {
                resolve(page.objs.get(name));
              } else {
                const timer = setTimeout(() => resolve(null), 5000);
                page.objs.get(name, (data) => {
                  clearTimeout(timer);
                  resolve(data);
                });
              }
            });
            break;
          }
          if (fn === OPS.paintInlineImageXObject) {
            imgObj = ops.argsArray[i][0];
            break;
          }
        }

        if (!imgObj) continue;

        let rgba = null;
        let rgb = null;
        let hasAlpha = false;
        const w = imgObj.width || job.width;
        const h = imgObj.height || job.height;

        if (imgObj.data) {
          if (imgObj.kind === ImageKind.RGBA_32BPP && imgObj.data.length >= w * h * 4) {
            rgba = new Uint8Array(imgObj.data.buffer, imgObj.data.byteOffset, w * h * 4);
            hasAlpha = true;
          } else if (imgObj.kind === ImageKind.RGB_24BPP && imgObj.data.length >= w * h * 3) {
            rgb = new Uint8Array(imgObj.data.buffer, imgObj.data.byteOffset, w * h * 3);
          } else if (imgObj.kind === ImageKind.GRAYSCALE_1BPP) {
            const total = w * h;
            rgb = new Uint8Array(total * 3);
            const rowBytes = Math.ceil(w / 8);
            const raw = imgObj.data;
            for (let y = 0; y < h; y++) {
              for (let x = 0; x < w; x++) {
                const bit = (raw[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
                const v = bit ? 255 : 0;
                const p = (y * w + x) * 3;
                rgb[p] = v; rgb[p + 1] = v; rgb[p + 2] = v;
              }
            }
          }
        } else if (imgObj.bitmap) {
          rgba = bitmapToRgba(imgObj.bitmap, w, h);
          try { imgObj.bitmap.close?.(); } catch { /* ignore */ }
        }

        if (rgba || rgb) {
          decodedMap.set(job.key, { width: w, height: h, rgba, rgb, hasAlpha });
        }
      } catch {
        // Gracefully skip undecodable image
      } finally {
        page?.cleanup?.();
      }
    }
  } finally {
    await task.destroy();
  }

  return decodedMap;
}

// ---------------------------------------------------------------------------
// Content Stream Lexer & Rewriter (Strings, Comments, Inline Images, Color Ops)
// ---------------------------------------------------------------------------

function skipPdfString(text, pos) {
  // pos points to '('
  let i = pos + 1;
  let depth = 1;
  while (i < text.length && depth > 0) {
    const ch = text.charCodeAt(i);
    if (ch === 0x5c) { // '\'
      i += 2;
      continue;
    }
    if (ch === 0x28) depth++; // '('
    else if (ch === 0x29) depth--; // ')'
    i++;
  }
  return i;
}

function skipPdfHexOrDict(text, pos) {
  // pos points to '<'
  if (text.charCodeAt(pos + 1) === 0x3c) { // '<<'
    let i = pos + 2;
    let depth = 1;
    while (i < text.length && depth > 0) {
      const ch = text.charCodeAt(i);
      if (ch === 0x28) { i = skipPdfString(text, i); continue; }
      if (ch === 0x3c && text.charCodeAt(i + 1) === 0x3c) { depth++; i += 2; continue; }
      if (ch === 0x3e && text.charCodeAt(i + 1) === 0x3e) { depth--; i += 2; continue; }
      i++;
    }
    return i;
  }
  let i = pos + 1;
  while (i < text.length && text.charCodeAt(i) !== 0x3e) i++;
  return i < text.length ? i + 1 : i;
}

function isPdfWhitespace(code) {
  return code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09 || code === 0x0c || code === 0x00;
}

function isPdfDelimiter(code) {
  return (
    isPdfWhitespace(code) ||
    code === 0x28 || code === 0x29 || // ()
    code === 0x3c || code === 0x3e || // <>
    code === 0x5b || code === 0x5d || // []
    code === 0x7b || code === 0x7d || // {}
    code === 0x2f || code === 0x25    // / %
  );
}

function parseInlineImageTokens(headerStr) {
  const tokens = [];
  let i = 0;
  while (i < headerStr.length) {
    while (i < headerStr.length && isPdfWhitespace(headerStr.charCodeAt(i))) i++;
    if (i >= headerStr.length) break;
    const ch = headerStr.charCodeAt(i);
    if (ch === 0x25) { // % comment
      while (i < headerStr.length && headerStr.charCodeAt(i) !== 0x0a && headerStr.charCodeAt(i) !== 0x0d) i++;
      continue;
    }
    if (ch === 0x5b) { // '[' array
      const start = i;
      let depth = 1;
      i++;
      while (i < headerStr.length && depth > 0) {
        if (headerStr.charCodeAt(i) === 0x5b) depth++;
        else if (headerStr.charCodeAt(i) === 0x5d) depth--;
        i++;
      }
      tokens.push(headerStr.slice(start, i));
      continue;
    }
    if (ch === 0x2f) { // '/' name
      const start = i++;
      while (i < headerStr.length && !isPdfDelimiter(headerStr.charCodeAt(i))) i++;
      tokens.push(headerStr.slice(start, i));
      continue;
    }
    const start = i;
    while (i < headerStr.length && !isPdfDelimiter(headerStr.charCodeAt(i))) i++;
    if (i === start) i++;
    tokens.push(headerStr.slice(start, i));
  }
  return tokens;
}

function findInlineImageEnd(text, idEndPos, headerTokens) {
  // Check if uncompressed and dimensions are known
  const map = new Map();
  for (let i = 0; i + 1 < headerTokens.length; i += 2) {
    map.set(headerTokens[i], headerTokens[i + 1]);
  }
  const w = Number(map.get('/W') ?? map.get('/Width'));
  const h = Number(map.get('/H') ?? map.get('/Height'));
  const bpc = Number(map.get('/BPC') ?? map.get('/BitsPerComponent') ?? 8);
  const filter = map.get('/F') ?? map.get('/Filter') ?? '';
  const cs = map.get('/CS') ?? map.get('/ColorSpace') ?? '';
  const isMask = (map.get('/IM') ?? map.get('/ImageMask')) === 'true';

  // Single whitespace byte after ID (CRLF counts as 2 if \r\n? ISO 32000-1 says single byte, though CRLF sometimes occurs)
  let dataStart = idEndPos;
  if (dataStart < text.length && isPdfWhitespace(text.charCodeAt(dataStart))) {
    if (text.charCodeAt(dataStart) === 0x0d && text.charCodeAt(dataStart + 1) === 0x0a) {
      dataStart += 2;
    } else {
      dataStart += 1;
    }
  }

  let comps = 1;
  if (cs === '/RGB' || cs === '/DeviceRGB') comps = 3;
  else if (cs === '/CMYK' || cs === '/DeviceCMYK') comps = 4;

  if (!filter && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && !isMask && (cs === '/RGB' || cs === '/DeviceRGB' || cs === '/CMYK' || cs === '/DeviceCMYK' || cs === '/G' || cs === '/DeviceGray')) {
    const exactBytes = Math.ceil((w * comps * bpc) / 8) * h;
    let p = dataStart + exactBytes;
    while (p < text.length && isPdfWhitespace(text.charCodeAt(p))) p++;
    if (text.slice(p, p + 2) === 'EI' && (p + 2 >= text.length || isPdfDelimiter(text.charCodeAt(p + 2)))) {
      return { dataStart, dataEnd: dataStart + exactBytes, eiEnd: p + 2, map, w, h, bpc, comps, cs, filter, isMask };
    }
  }

  // Fallback: scan for <whitespace>EI<delimiter|EOF>
  let p = dataStart;
  while (p < text.length - 2) {
    if (isPdfWhitespace(text.charCodeAt(p)) && text.charCodeAt(p + 1) === 0x45 && text.charCodeAt(p + 2) === 0x49) {
      const after = p + 3;
      if (after >= text.length || isPdfDelimiter(text.charCodeAt(after))) {
        return { dataStart, dataEnd: p, eiEnd: after, map, w, h, bpc, comps, cs, filter, isMask };
      }
    }
    p++;
  }
  return null;
}

function tryConvertInlineImage(text, biStart, info, mode, preserveBlackText, context) {
  if (!info || info.isMask) return null;
  const { dataStart, dataEnd, eiEnd, map, w, h, bpc, cs, filter } = info;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || bpc !== 8) return null;

  const isRgb = cs === '/RGB' || cs === '/DeviceRGB';
  const isCmyk = cs === '/CMYK' || cs === '/DeviceCMYK';
  const isGray = cs === '/G' || cs === '/DeviceGray';
  if (!isRgb && !isCmyk && !(isGray && mode !== 'standard')) return null;
  if (filter && filter !== '/Fl' && filter !== '/FlateDecode') return null;

  const rawLatin = text.slice(dataStart, dataEnd);
  const rawU8 = new Uint8Array(rawLatin.length);
  for (let i = 0; i < rawLatin.length; i++) rawU8[i] = rawLatin.charCodeAt(i) & 0xff;

  let pixels = rawU8;
  if (filter === '/Fl' || filter === '/FlateDecode') {
    try {
      const dummyDict = context.obj({ Filter: 'FlateDecode' });
      pixels = decodePDFRawStream({ dict: dummyDict, contents: rawU8 }).getBytes();
    } catch {
      return null;
    }
  }

  const comps = isRgb ? 3 : isCmyk ? 4 : 1;
  if (pixels.length < w * h * comps) return null;

  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    let lum;
    if (comps === 3) {
      const p = i * 3;
      lum = applyToneCurve(0.299 * (pixels[p] / 255) + 0.587 * (pixels[p + 1] / 255) + 0.114 * (pixels[p + 2] / 255), mode, preserveBlackText, true);
    } else if (comps === 4) {
      const p = i * 4;
      lum = cmykToLum(pixels[p] / 255, pixels[p + 1] / 255, pixels[p + 2] / 255, pixels[p + 3] / 255, mode, preserveBlackText, true);
    } else {
      lum = applyToneCurve(pixels[i] / 255, mode, preserveBlackText, true);
    }
    gray[i] = Math.round(lum * 255);
  }

  let outBytes = gray;
  let outFilter = '';
  if (filter === '/Fl' || filter === '/FlateDecode') {
    outBytes = context.flateStream(gray).contents;
    outFilter = '/Fl';
  }

  // Rebuild inline image dictionary cleanly
  const parts = ['BI'];
  for (const [k, v] of map.entries()) {
    if (k === '/CS' || k === '/ColorSpace' || k === '/D' || k === '/Decode' || k === '/DP' || k === '/DecodeParms') continue;
    parts.push(`${k} ${v}`);
  }
  parts.push('/CS /G');
  if (outFilter && !map.has('/F') && !map.has('/Filter')) parts.push(`/F ${outFilter}`);
  parts.push('ID');

  let outLatin = '';
  for (let i = 0; i < outBytes.length; i++) outLatin += String.fromCharCode(outBytes[i]);

  return {
    start: biStart,
    end: eiEnd,
    replacement: `${parts.join(' ')} ${outLatin}\nEI`
  };
}

function resolveNamedColorSpaceForStream(context, resourcesDict, csName) {
  if (csName === 'DeviceGray' || csName === 'CalGray') return { kind: 'DeviceGray', components: 1 };
  if (csName === 'DeviceRGB' || csName === 'CalRGB') return { kind: 'DeviceRGB', components: 3 };
  if (csName === 'DeviceCMYK') return { kind: 'DeviceCMYK', components: 4 };
  if (csName === 'Pattern') return { kind: 'Pattern', components: 0 };

  if (resourcesDict instanceof PDFDict) {
    const csDict = context.lookupMaybe(resourcesDict.get(PDFName.of('ColorSpace')), PDFDict);
    if (csDict) {
      const entry = csDict.get(PDFName.of(csName));
      if (entry) return resolveColorSpace(context, entry);
    }
  }
  return { kind: 'Unknown', components: 0 };
}

function evalSimpleSeparationColor(context, csInfo, tint) {
  const t = clamp01(tint);
  const alt = csInfo.alt;
  const fnObj = csInfo.fnObj;
  if (fnObj instanceof PDFDict) {
    const fnType = numberOf(context, fnObj.get(PDFName.of('FunctionType')));
    if (fnType === 2) {
      const n = numberOf(context, fnObj.get(PDFName.of('N')), 1);
      const c0 = numbersFromArray(context, fnObj.get(PDFName.of('C0'))) || [0];
      const c1 = numbersFromArray(context, fnObj.get(PDFName.of('C1'))) || [1];
      const expT = Math.pow(t, n);
      const out = c0.map((v0, i) => clamp01(v0 + expT * ((c1[i] ?? 1) - v0)));
      if (alt?.kind === 'DeviceRGB' && out.length === 3) return { rgb: out };
      if (alt?.kind === 'DeviceCMYK' && out.length === 4) return { cmyk: out };
      if (alt?.kind === 'DeviceGray' && out.length === 1) return { gray: out[0] };
    }
  }
  if (csInfo.sepName === 'Black') return { gray: 1 - t };
  if (csInfo.sepName === 'Cyan') return { cmyk: [t, 0, 0, 0] };
  if (csInfo.sepName === 'Magenta') return { cmyk: [0, t, 0, 0] };
  if (csInfo.sepName === 'Yellow') return { cmyk: [0, 0, t, 0] };
  return null;
}

function convertContentStreamText(text, context, resourcesDict, mode, preserveBlackText, colorState) {
  const edits = [];
  const stack = []; // operand stack: { type, value, start, end }
  const stateStack = [];
  let replacedCount = 0;

  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text.charCodeAt(i);
    if (isPdfWhitespace(ch)) { i++; continue; }
    if (ch === 0x25) { // % comment
      while (i < len && text.charCodeAt(i) !== 0x0a && text.charCodeAt(i) !== 0x0d) i++;
      continue;
    }
    if (ch === 0x28) { // '(' literal string
      const start = i;
      i = skipPdfString(text, i);
      stack.push({ type: 'string', start, end: i });
      continue;
    }
    if (ch === 0x3c) { // '<' hex string or '<<' dict
      const start = i;
      i = skipPdfHexOrDict(text, i);
      stack.push({ type: 'hexdict', start, end: i });
      continue;
    }
    if (ch === 0x5b) { // '[' array
      const start = i++;
      let depth = 1;
      while (i < len && depth > 0) {
        const c = text.charCodeAt(i);
        if (c === 0x28) { i = skipPdfString(text, i); continue; }
        if (c === 0x5b) depth++;
        else if (c === 0x5d) depth--;
        i++;
      }
      stack.push({ type: 'array', start, end: i });
      continue;
    }
    if (ch === 0x2f) { // '/' name
      const start = i++;
      while (i < len && !isPdfDelimiter(text.charCodeAt(i))) i++;
      stack.push({ type: 'name', value: text.slice(start + 1, i), start, end: i });
      continue;
    }
    if (ch === 0x5d || ch === 0x7b || ch === 0x7d || ch === 0x3e || ch === 0x29) {
      i++;
      continue;
    }

    // Number or keyword/operator
    const start = i;
    while (i < len && !isPdfDelimiter(text.charCodeAt(i))) i++;
    const tok = text.slice(start, i);

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
      stack.push({ type: 'number', value: parseFloat(tok), start, end: i });
      continue;
    }

    // Inline image: BI ... ID <data> EI
    if (tok === 'BI') {
      // Find matching ID token
      let p = i;
      let idPos = -1;
      let idEnd = -1;
      while (p < len - 1) {
        const c = text.charCodeAt(p);
        if (c === 0x28) { p = skipPdfString(text, p); continue; }
        if (c === 0x49 && text.charCodeAt(p + 1) === 0x44 &&
            (p === i || isPdfDelimiter(text.charCodeAt(p - 1))) &&
            (p + 2 >= len || isPdfWhitespace(text.charCodeAt(p + 2)))) {
          idPos = p;
          idEnd = p + 2;
          break;
        }
        p++;
      }
      if (idPos !== -1) {
        const headerTokens = parseInlineImageTokens(text.slice(i, idPos));
        const info = findInlineImageEnd(text, idEnd, headerTokens);
        if (info) {
          const inlineEdit = tryConvertInlineImage(text, start, info, mode, preserveBlackText, context);
          if (inlineEdit) {
            edits.push(inlineEdit);
            replacedCount++;
          }
          i = info.eiEnd;
          stack.length = 0;
          continue;
        }
      }
      stack.length = 0;
      continue;
    }

    // Graphics state operators
    if (tok === 'q') {
      stateStack.push({ fill: colorState.fill, stroke: colorState.stroke });
      stack.length = 0;
      continue;
    }
    if (tok === 'Q') {
      const prev = stateStack.pop();
      if (prev) {
        colorState.fill = prev.fill;
        colorState.stroke = prev.stroke;
      }
      stack.length = 0;
      continue;
    }

    // Color space selection operators: cs / CS
    if (tok === 'cs' || tok === 'CS') {
      const isFill = tok === 'cs';
      const op = stack[stack.length - 1];
      if (op && op.type === 'name') {
        const csInfo = resolveNamedColorSpaceForStream(context, resourcesDict, op.value);
        if (isFill) colorState.fill = csInfo;
        else colorState.stroke = csInfo;

        if (isConvertibleColorSpace(csInfo, 'standard')) {
          edits.push({
            start: op.start,
            end: i,
            replacement: `/DeviceGray ${tok}`
          });
          replacedCount++;
        }
      }
      stack.length = 0;
      continue;
    }

    // RGB operators: rg / RG
    if ((tok === 'rg' || tok === 'RG') && stack.length >= 3) {
      const b = stack[stack.length - 1];
      const g = stack[stack.length - 2];
      const r = stack[stack.length - 3];
      if (r.type === 'number' && g.type === 'number' && b.type === 'number') {
        const lum = GrayscaleOps.calculateLuminance(r.value, g.value, b.value, mode, preserveBlackText);
        const grayOp = tok === 'rg' ? 'g' : 'G';
        edits.push({ start: r.start, end: i, replacement: `${lum.toFixed(3)} ${grayOp}` });
        replacedCount++;
        if (tok === 'rg') colorState.fill = { kind: 'DeviceGray', components: 1 };
        else colorState.stroke = { kind: 'DeviceGray', components: 1 };
      }
      stack.length = 0;
      continue;
    }

    // CMYK operators: k / K
    if ((tok === 'k' || tok === 'K') && stack.length >= 4) {
      const k = stack[stack.length - 1];
      const y = stack[stack.length - 2];
      const m = stack[stack.length - 3];
      const c = stack[stack.length - 4];
      if (c.type === 'number' && m.type === 'number' && y.type === 'number' && k.type === 'number') {
        const lum = GrayscaleOps.calculateCmykLuminance(c.value, m.value, y.value, k.value, mode, preserveBlackText);
        const grayOp = tok === 'k' ? 'g' : 'G';
        edits.push({ start: c.start, end: i, replacement: `${lum.toFixed(3)} ${grayOp}` });
        replacedCount++;
        if (tok === 'k') colorState.fill = { kind: 'DeviceGray', components: 1 };
        else colorState.stroke = { kind: 'DeviceGray', components: 1 };
      }
      stack.length = 0;
      continue;
    }

    // Gray operators: g / G
    if ((tok === 'g' || tok === 'G') && stack.length >= 1) {
      const v = stack[stack.length - 1];
      if (v.type === 'number') {
        if (tok === 'g') colorState.fill = { kind: 'DeviceGray', components: 1 };
        else colorState.stroke = { kind: 'DeviceGray', components: 1 };
        if (mode !== 'standard') {
          const val = clamp01(v.value);
          if (val > 0.001 && val < 0.99) {
            const lum = applyToneCurve(val, mode, preserveBlackText, false);
            if (Math.abs(lum - val) > 0.001) {
              edits.push({ start: v.start, end: i, replacement: `${lum.toFixed(3)} ${tok}` });
              replacedCount++;
            }
          }
        }
      }
      stack.length = 0;
      continue;
    }

    // Generic color operators: sc / SC / scn / SCN
    if (tok === 'sc' || tok === 'SC' || tok === 'scn' || tok === 'SCN') {
      const isFill = tok === 'sc' || tok === 'scn';
      const activeCS = isFill ? colorState.fill : colorState.stroke;
      const grayOp = isFill ? 'g' : 'G';
      const last = stack[stack.length - 1];

      // Pattern with color operands: e.g. 0.8 0.2 0.1 /P1 scn
      if ((tok === 'scn' || tok === 'SCN') && last?.type === 'name' && activeCS?.kind === 'Pattern') {
        const base = activeCS.base;
        const nums = stack.slice(0, -1);
        if (base && (base.kind === 'DeviceRGB' || base.kind === 'CalRGB') && nums.length >= 3) {
          const n = nums.slice(-3);
          if (n.every(x => x.type === 'number')) {
            const lum = GrayscaleOps.calculateLuminance(n[0].value, n[1].value, n[2].value, mode, preserveBlackText);
            edits.push({ start: n[0].start, end: i, replacement: `${lum.toFixed(3)} /${last.value} ${tok}` });
            replacedCount++;
          }
        } else if (base && base.kind === 'DeviceCMYK' && nums.length >= 4) {
          const n = nums.slice(-4);
          if (n.every(x => x.type === 'number')) {
            const lum = GrayscaleOps.calculateCmykLuminance(n[0].value, n[1].value, n[2].value, n[3].value, mode, preserveBlackText);
            edits.push({ start: n[0].start, end: i, replacement: `${lum.toFixed(3)} /${last.value} ${tok}` });
            replacedCount++;
          }
        }
      } else if (activeCS?.kind === 'Separation' && stack.length >= 1 && last?.type === 'number') {
        const evalRes = evalSimpleSeparationColor(context, activeCS, last.value);
        if (evalRes) {
          let lum = 0;
          if (evalRes.rgb) lum = GrayscaleOps.calculateLuminance(evalRes.rgb[0], evalRes.rgb[1], evalRes.rgb[2], mode, preserveBlackText);
          else if (evalRes.cmyk) lum = GrayscaleOps.calculateCmykLuminance(evalRes.cmyk[0], evalRes.cmyk[1], evalRes.cmyk[2], evalRes.cmyk[3], mode, preserveBlackText);
          else if (typeof evalRes.gray === 'number') lum = applyToneCurve(evalRes.gray, mode, preserveBlackText, false);
          edits.push({ start: last.start, end: i, replacement: `${lum.toFixed(3)} ${grayOp}` });
          replacedCount++;
        }
      } else {
        // Explicit or inferred 3-component RGB / 4-component CMYK / ICCBased
        const nums = stack.filter(x => x.type === 'number');
        const comps = activeCS?.components || (nums.length === 4 ? 4 : nums.length === 3 ? 3 : 0);
        if (comps === 3 && stack.length >= 3) {
          const n = stack.slice(-3);
          if (n.every(x => x.type === 'number')) {
            const lum = GrayscaleOps.calculateLuminance(n[0].value, n[1].value, n[2].value, mode, preserveBlackText);
            edits.push({ start: n[0].start, end: i, replacement: `${lum.toFixed(3)} ${grayOp}` });
            replacedCount++;
          }
        } else if (comps === 4 && stack.length >= 4) {
          const n = stack.slice(-4);
          if (n.every(x => x.type === 'number')) {
            const lum = GrayscaleOps.calculateCmykLuminance(n[0].value, n[1].value, n[2].value, n[3].value, mode, preserveBlackText);
            edits.push({ start: n[0].start, end: i, replacement: `${lum.toFixed(3)} ${grayOp}` });
            replacedCount++;
          }
        } else if (comps === 1 && mode !== 'standard' && stack.length >= 1 && last?.type === 'number') {
          const val = clamp01(last.value);
          if (val > 0.001 && val < 0.99) {
            const lum = applyToneCurve(val, mode, preserveBlackText, false);
            edits.push({ start: last.start, end: i, replacement: `${lum.toFixed(3)} ${grayOp}` });
            replacedCount++;
          }
        }
      }
      stack.length = 0;
      continue;
    }

    // Any other PDF operator clears operand stack
    stack.length = 0;
  }

  if (edits.length === 0) return { text, replacedCount: 0, changed: false };

  // Apply edits in reverse order
  let out = '';
  let cursor = 0;
  for (const e of edits) {
    if (e.start < cursor) continue;
    out += text.slice(cursor, e.start) + e.replacement;
    cursor = e.end;
  }
  out += text.slice(cursor);

  return { text: out, replacedCount, changed: out !== text };
}

// ---------------------------------------------------------------------------
// Page-Range Reachability & Copy-On-Write Ownership Helpers
// ---------------------------------------------------------------------------

function cloneContainerStructure(context, obj, depth = 0) {
  if (depth > 8 || !obj || obj instanceof PDFRef) return obj;
  if (obj instanceof PDFDict) {
    const cloned = context.obj({});
    for (const [k, v] of obj.entries()) {
      cloned.set(k, cloneContainerStructure(context, v, depth + 1));
    }
    return cloned;
  }
  if (obj instanceof PDFArray) {
    const cloned = PDFArray.withContext(context);
    for (let i = 0; i < obj.size(); i++) {
      cloned.push(cloneContainerStructure(context, obj.get(i), depth + 1));
    }
    return cloned;
  }
  return obj;
}

function getInheritedResourcesValue(context, pageNode) {
  const direct = pageNode.get(PDFName.of('Resources'));
  if (direct) return { val: direct, inherited: false };
  let parent = context.lookupMaybe(pageNode.get(PDFName.of('Parent')), PDFDict);
  while (parent) {
    const res = parent.get(PDFName.of('Resources'));
    if (res) return { val: res, inherited: true };
    parent = context.lookupMaybe(parent.get(PDFName.of('Parent')), PDFDict);
  }
  return { val: null, inherited: false };
}

function collectNestedRefs(context, obj, refSet, visited) {
  if (!obj) return;
  if (obj instanceof PDFRef) {
    const tag = obj.toString();
    refSet.add(tag);
    if (visited.has(tag)) return;
    visited.add(tag);
    const resolved = context.lookup(obj);
    collectNestedRefs(context, resolved, refSet, visited);
    return;
  }
  if (obj instanceof PDFDict) {
    for (const [k, v] of obj.entries()) {
      const kn = nameOf(k);
      if (kn === 'Parent' || kn === 'P' || kn === 'Kids' || kn === 'Popup' || kn === 'IRT') continue;
      collectNestedRefs(context, v, refSet, visited);
    }
    return;
  }
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      collectNestedRefs(context, obj.get(i), refSet, visited);
    }
    return;
  }
  if (obj instanceof PDFStream || obj instanceof PDFRawStream) {
    collectNestedRefs(context, obj.dict, refSet, visited);
  }
}

function collectPageReachableRefs(context, page, refSet, visited) {
  const node = page.node;
  const contents = node.get(PDFName.of('Contents'));
  if (contents) collectNestedRefs(context, contents, refSet, visited);

  const { val: resVal } = getInheritedResourcesValue(context, node);
  if (resVal) collectNestedRefs(context, resVal, refSet, visited);

  const group = node.get(PDFName.of('Group'));
  if (group) collectNestedRefs(context, group, refSet, visited);

  const annots = node.get(PDFName.of('Annots'));
  if (annots) collectNestedRefs(context, annots, refSet, visited);
}

function ensureOwnedDict(context, ownerDict, keyName, unselectedRefs, isPageNode = false) {
  let rawVal;
  let inherited = false;
  if (isPageNode && keyName === 'Resources') {
    const info = getInheritedResourcesValue(context, ownerDict);
    rawVal = info.val;
    inherited = info.inherited;
  } else {
    rawVal = ownerDict.get(PDFName.of(keyName));
  }
  if (!rawVal) return null;

  if (rawVal instanceof PDFRef) {
    const resolved = context.lookupMaybe(rawVal, PDFDict);
    if (!resolved) return null;
    if (inherited || unselectedRefs.has(rawVal.toString())) {
      const cloned = cloneContainerStructure(context, resolved);
      ownerDict.set(PDFName.of(keyName), cloned);
      return cloned;
    }
    return resolved;
  }

  if (rawVal instanceof PDFDict) {
    if (inherited) {
      const cloned = cloneContainerStructure(context, rawVal);
      ownerDict.set(PDFName.of(keyName), cloned);
      return cloned;
    }
    return rawVal;
  }
  return null;
}

export class GrayscaleOps {
  /**
   * Luminance weights adhering to ITU-R BT.601 / BT.709
   */
  static calculateLuminance(r, g, b, mode = 'standard', preserveBlackText = true) {
    let lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (preserveBlackText && lum <= 0.18) {
      return 0.0; // Crisp 100% black text
    }

    if (mode === 'high-contrast') {
      lum = 1.35 * (lum - 0.5) + 0.5;
    } else if (mode === 'deep-monochrome' || mode === 'monochrome') {
      lum = lum < 0.52 ? 0.0 : 1.0;
    } else if (mode === 'toner-saver') {
      // Keep pure white paper white; lighten non-black areas to conserve toner
      if (lum >= 0.98) return 1.0;
      lum = Math.min(1.0, lum * 0.75 + 0.22);
    }

    return Math.min(1.0, Math.max(0.0, lum));
  }

  /**
   * Converts CMYK values to luminance
   */
  static calculateCmykLuminance(c, m, y, k, mode = 'standard', preserveBlackText = true) {
    const r = (1 - c) * (1 - k);
    const g = (1 - m) * (1 - k);
    const b = (1 - y) * (1 - k);
    return this.calculateLuminance(r, g, b, mode, preserveBlackText);
  }

  /**
   * Core conversion method transforming a PDF into genuine 1-channel DeviceGray.
   */
  static async convertToGrayscale(rawBytes, options = {}) {
    if (!rawBytes) throw new Error('No PDF bytes provided for grayscale conversion');

    const mode = options.mode || 'standard'; // 'standard', 'high-contrast', 'deep-monochrome', 'toner-saver'
    const preserveBlackText = options.preserveBlackText !== false;
    const jpegQuality = Number.isFinite(options.jpegQuality) ? Math.max(1, Math.min(100, options.jpegQuality)) : 90;

    const doc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
    const context = doc.context;
    const count = doc.getPageCount();

    // Filter page indices strictly via shared parser
    const targetPages = parsePageRange(options.pageRange || 'all', count);
    const targetSet = new Set(targetPages);

    // Identify all indirect refs reachable from unselected pages for Copy-on-Write isolation
    const unselectedRefs = new Set();
    if (targetPages.length < count) {
      const visited = new Set();
      for (let i = 0; i < count; i++) {
        if (!targetSet.has(i)) {
          collectPageReachableRefs(context, doc.getPage(i), unselectedRefs, visited);
        }
      }
    }

    // Collect every Image ref used as an explicit /SMask or /Mask stream anywhere in the doc
    const maskImageRefs = new Set();
    for (const [, obj] of context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream || obj instanceof PDFStream) || !obj.dict) continue;
      if (nameOf(obj.dict.get(PDFName.of('Subtype'))) !== 'Image') continue;
      for (const maskKey of ['SMask', 'Mask']) {
        const m = obj.dict.get(PDFName.of(maskKey));
        if (m instanceof PDFRef) maskImageRefs.add(m.toString());
      }
    }

    let streamsUpdated = 0;
    let imagesConverted = 0;
    let colorOperatorsReplaced = 0;
    let formsUpdated = 0;
    let patternsUpdated = 0;
    let shadingsUpdated = 0;
    let annotationsUpdated = 0;
    let masksPreserved = 0;

    // -----------------------------------------------------------------------
    // Pass 1: Discover and batch-decode complex/JPEG images reachable from selected pages
    // -----------------------------------------------------------------------
    const pdfjsDecodeJobs = []; // { key, stream, width, height }
    const queuedKeys = new Set();
    const browserDecodedPixels = new Map(); // refTag -> { width, height, rgba, rgb, hasAlpha }

    const inspectResourceImages = async (resDict, visitedForms) => {
      if (!(resDict instanceof PDFDict)) return;
      const xobjDict = context.lookupMaybe(resDict.get(PDFName.of('XObject')), PDFDict);
      if (xobjDict) {
        for (const [, val] of xobjDict.entries()) {
          if (!(val instanceof PDFRef)) continue;
          const tag = val.toString();
          const obj = context.lookup(val);
          if (!(obj instanceof PDFRawStream || obj instanceof PDFStream) || !obj.dict) continue;
          const sub = nameOf(obj.dict.get(PDFName.of('Subtype')));

          if (sub === 'Form') {
            if (visitedForms.has(tag)) continue;
            visitedForms.add(tag);
            const fRes = context.lookupMaybe(obj.dict.get(PDFName.of('Resources')), PDFDict);
            if (fRes) await inspectResourceImages(fRes, visitedForms);
            continue;
          }

          if (sub !== 'Image') continue;
          if (maskImageRefs.has(tag)) continue;
          if (obj.dict.get(PDFName.of('ImageMask'))?.toString() === 'true') continue;
          if (queuedKeys.has(tag)) continue;

          const width = numberOf(context, obj.dict.get(PDFName.of('Width')), 0);
          const height = numberOf(context, obj.dict.get(PDFName.of('Height')), 0);
          if (!width || !height) continue;

          const csInfo = resolveColorSpace(context, obj.dict.get(PDFName.of('ColorSpace')));
          if (!isConvertibleColorSpace(csInfo, mode)) continue;

          const filters = filtersOf(context, obj.dict);
          const bpc = numberOf(context, obj.dict.get(PDFName.of('BitsPerComponent')), 8);
          const hasColorKeyMask = context.lookup(obj.dict.get(PDFName.of('Mask'))) instanceof PDFArray;
          const hasDecode = obj.dict.has(PDFName.of('Decode'));

          const simpleFilter = filters.every(
            f => f === 'FlateDecode' || f === 'LZWDecode' || f === 'RunLengthDecode' || f === 'ASCII85Decode' || f === 'ASCIIHexDecode'
          );
          const simpleCS =
            csInfo.kind === 'DeviceRGB' ||
            csInfo.kind === 'DeviceCMYK' ||
            csInfo.kind === 'DeviceGray' ||
            (csInfo.kind === 'Indexed' &&
              (csInfo.base?.kind === 'DeviceRGB' || csInfo.base?.kind === 'DeviceCMYK' || csInfo.base?.kind === 'DeviceGray'));

          // Can handle purely synchronously in JS without pdf.js when simple filter + simple CS + no color-key mask + no weird bpc
          if (simpleFilter && simpleCS && !hasColorKeyMask && ((csInfo.kind === 'Indexed' && [1, 2, 4, 8].includes(bpc)) || (csInfo.kind !== 'Indexed' && bpc === 8))) {
            continue;
          }

          // Optional custom decoder hook
          if (typeof options.imageDecoder === 'function') {
            try {
              const custom = await options.imageDecoder({
                bytes: obj.getContents(),
                width,
                height,
                filters,
                colorSpace: csInfo.kind,
                bitsPerComponent: bpc
              });
              if (custom && (custom.rgba || custom.rgb || custom.gray)) {
                browserDecodedPixels.set(tag, custom);
                queuedKeys.add(tag);
                continue;
              }
            } catch {
              // Fall through to browser/pdfjs decoder
            }
          }

          // Browser fast path for standard RGB/Gray DCTDecode without CMYK/ICCBased/ColorKey/custom Decode
          if (
            filters.length === 1 &&
            filters[0] === 'DCTDecode' &&
            !hasColorKeyMask &&
            !hasDecode &&
            (csInfo.kind === 'DeviceRGB' || csInfo.kind === 'CalRGB' || csInfo.kind === 'DeviceGray') &&
            typeof document !== 'undefined' &&
            typeof createImageBitmap === 'function'
          ) {
            const rgba = await decodeJpegViaBrowser(obj.getContents(), width, height);
            if (rgba) {
              browserDecodedPixels.set(tag, { width, height, rgba, hasAlpha: false });
              queuedKeys.add(tag);
              continue;
            }
          }

          queuedKeys.add(tag);
          pdfjsDecodeJobs.push({ key: tag, stream: obj, width, height });
        }
      }

      // Also inspect Tiling Patterns & ExtGState Luminosity SMask forms
      const patDict = context.lookupMaybe(resDict.get(PDFName.of('Pattern')), PDFDict);
      if (patDict) {
        for (const [, val] of patDict.entries()) {
          if (!(val instanceof PDFRef)) continue;
          const tag = val.toString();
          if (visitedForms.has(tag)) continue;
          visitedForms.add(tag);
          const obj = context.lookup(val);
          if ((obj instanceof PDFRawStream || obj instanceof PDFStream) && obj.dict) {
            const pRes = context.lookupMaybe(obj.dict.get(PDFName.of('Resources')), PDFDict);
            if (pRes) await inspectResourceImages(pRes, visitedForms);
          }
        }
      }

      const gsDict = context.lookupMaybe(resDict.get(PDFName.of('ExtGState')), PDFDict);
      if (gsDict) {
        for (const [, val] of gsDict.entries()) {
          const gs = context.lookupMaybe(val, PDFDict);
          const sm = gs ? context.lookupMaybe(gs.get(PDFName.of('SMask')), PDFDict) : null;
          if (sm && nameOf(context.lookup(sm.get(PDFName.of('S')))) === 'Luminosity') {
            const gRef = sm.get(PDFName.of('G'));
            if (gRef instanceof PDFRef && !visitedForms.has(gRef.toString())) {
              visitedForms.add(gRef.toString());
              const gObj = context.lookup(gRef);
              if (gObj?.dict) {
                const gRes = context.lookupMaybe(gObj.dict.get(PDFName.of('Resources')), PDFDict);
                if (gRes) await inspectResourceImages(gRes, visitedForms);
              }
            }
          }
        }
      }

      const fontDict = context.lookupMaybe(resDict.get(PDFName.of('Font')), PDFDict);
      if (fontDict) {
        for (const [, val] of fontDict.entries()) {
          if (!(val instanceof PDFRef)) continue;
          const tag = val.toString();
          if (visitedForms.has(tag)) continue;
          const fObj = context.lookupMaybe(val, PDFDict);
          if (fObj && nameOf(context.lookup(fObj.get(PDFName.of('Subtype')))) === 'Type3') {
            visitedForms.add(tag);
            const fRes = context.lookupMaybe(fObj.get(PDFName.of('Resources')), PDFDict);
            if (fRes) await inspectResourceImages(fRes, visitedForms);
          }
        }
      }
    };

    const inspectVisitedForms = new Set();
    for (const pageIdx of targetPages) {
      const page = doc.getPage(pageIdx);
      const res = page.node.Resources();
      if (res) await inspectResourceImages(res, inspectVisitedForms);

      const annots = context.lookupMaybe(page.node.get(PDFName.of('Annots')), PDFArray);
      if (annots) {
        for (let a = 0; a < annots.size(); a++) {
          const annot = context.lookupMaybe(annots.get(a), PDFDict);
          const ap = annot ? context.lookupMaybe(annot.get(PDFName.of('AP')), PDFDict) : null;
          if (!ap) continue;
          for (const key of ['N', 'R', 'D']) {
            const entry = ap.get(PDFName.of(key));
            if (entry instanceof PDFRef) {
              const obj = context.lookup(entry);
              if (obj?.dict && nameOf(obj.dict.get(PDFName.of('Subtype'))) === 'Form' && !inspectVisitedForms.has(entry.toString())) {
                inspectVisitedForms.add(entry.toString());
                const fRes = context.lookupMaybe(obj.dict.get(PDFName.of('Resources')), PDFDict);
                if (fRes) await inspectResourceImages(fRes, inspectVisitedForms);
              } else if (obj instanceof PDFDict) {
                for (const [, subRef] of obj.entries()) {
                  if (subRef instanceof PDFRef && !inspectVisitedForms.has(subRef.toString())) {
                    inspectVisitedForms.add(subRef.toString());
                    const sObj = context.lookup(subRef);
                    if (sObj?.dict) {
                      const fRes = context.lookupMaybe(sObj.dict.get(PDFName.of('Resources')), PDFDict);
                      if (fRes) await inspectResourceImages(fRes, inspectVisitedForms);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    const pdfjsDecodedPixels = await decodeBatchWithPdfJs(doc, pdfjsDecodeJobs);

    // -----------------------------------------------------------------------
    // Pass 2: Conversion & Copy-on-Write Scoping on Selected Pages
    // -----------------------------------------------------------------------
    const selectedCloneCache = new Map(); // origRefTag -> cloned PDFRef (or null if unchanged)
    const ownedProcessedRefs = new Set(); // origRefTag already converted in-place
    const activeRecursionStack = new Set();

    const convertColorArrayEntry = (dict, keyName, isRaster = false) => {
      const val = dict.get(PDFName.of(keyName));
      if (!val) return false;
      const arr = numbersFromArray(context, val);
      if (!isColorArrayConvertible(arr, mode)) return false;
      const lum = computeColorArrayLuminance(arr, mode, preserveBlackText, isRaster);
      dict.set(PDFName.of(keyName), context.obj([Number(lum.toFixed(4))]));
      return true;
    };

    const convertFunctionObj = (fnRefOrDict) => {
      const resolved = fnRefOrDict instanceof PDFRef ? context.lookup(fnRefOrDict) : fnRefOrDict;
      if (!(resolved instanceof PDFDict || resolved instanceof PDFStream || resolved instanceof PDFRawStream)) return { converted: false };
      const isStream = resolved instanceof PDFStream || resolved instanceof PDFRawStream;
      const dict = isStream ? resolved.dict : resolved;
      const fnType = numberOf(context, dict.get(PDFName.of('FunctionType')));

      if (fnType === 2) {
        const c0 = numbersFromArray(context, dict.get(PDFName.of('C0')));
        const c1 = numbersFromArray(context, dict.get(PDFName.of('C1')));
        if (!isColorArrayConvertible(c0, mode) && !isColorArrayConvertible(c1, mode)) return { converted: false };
        const newDict = dict.clone(context);
        if (c0 && isColorArrayConvertible(c0, mode)) {
          newDict.set(PDFName.of('C0'), context.obj([Number(computeColorArrayLuminance(c0, mode, preserveBlackText).toFixed(4))]));
        }
        if (c1 && isColorArrayConvertible(c1, mode)) {
          newDict.set(PDFName.of('C1'), context.obj([Number(computeColorArrayLuminance(c1, mode, preserveBlackText).toFixed(4))]));
        }
        newDict.set(PDFName.of('Range'), context.obj([0, 1]));
        return { converted: true, newObj: newDict };
      }

      if (fnType === 3) {
        const funcs = context.lookupMaybe(dict.get(PDFName.of('Functions')), PDFArray);
        if (!funcs) return { converted: false };
        const newFuncs = PDFArray.withContext(context);
        for (let i = 0; i < funcs.size(); i++) {
          const sub = convertFunctionObj(funcs.get(i));
          if (!sub.converted) return { converted: false };
          newFuncs.push(sub.newObj instanceof PDFRef ? sub.newObj : context.register(sub.newObj));
        }
        const newDict = dict.clone(context);
        newDict.set(PDFName.of('Functions'), newFuncs);
        newDict.set(PDFName.of('Range'), context.obj([0, 1]));
        return { converted: true, newObj: newDict };
      }

      return { converted: false };
    };

    const convertShadingObject = (shRefOrDict) => {
      const isRef = shRefOrDict instanceof PDFRef;
      const tag = isRef ? shRefOrDict.toString() : null;
      if (tag && selectedCloneCache.has(tag)) return { ref: selectedCloneCache.get(tag), changed: true };
      if (tag && ownedProcessedRefs.has(tag)) return { ref: shRefOrDict, changed: false };

      const obj = isRef ? context.lookup(shRefOrDict) : shRefOrDict;
      const isStream = obj instanceof PDFStream || obj instanceof PDFRawStream;
      const dict = isStream ? obj.dict : (obj instanceof PDFDict ? obj : null);
      if (!dict) return { ref: shRefOrDict, changed: false };

      const csInfo = resolveColorSpace(context, dict.get(PDFName.of('ColorSpace')));
      if (!isConvertibleColorSpace(csInfo, mode)) return { ref: shRefOrDict, changed: false };

      const shType = numberOf(context, dict.get(PDFName.of('ShadingType')));
      if (shType > 3) return { ref: shRefOrDict, changed: false };

      const fnVal = dict.get(PDFName.of('Function'));
      let newFnVal = null;
      if (fnVal) {
        const fnRes = convertFunctionObj(fnVal);
        if (!fnRes.converted) return { ref: shRefOrDict, changed: false };
        newFnVal = fnRes.newObj instanceof PDFDict ? context.register(fnRes.newObj) : fnRes.newObj;
      } else {
        return { ref: shRefOrDict, changed: false };
      }

      const newDict = dict.clone(context);
      newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'));
      newDict.set(PDFName.of('Function'), newFnVal);
      convertColorArrayEntry(newDict, 'Background', false);

      shadingsUpdated++;
      if (!isRef) return { ref: newDict, changed: true };

      if (unselectedRefs.has(tag)) {
        const newRef = context.register(newDict);
        selectedCloneCache.set(tag, newRef);
        return { ref: newRef, changed: true };
      }
      context.assign(shRefOrDict, newDict);
      ownedProcessedRefs.add(tag);
      return { ref: shRefOrDict, changed: true };
    };

    const convertImageXObject = async (imgRef) => {
      const tag = imgRef.toString();
      if (maskImageRefs.has(tag)) {
        masksPreserved++;
        return { ref: imgRef, changed: false };
      }
      if (selectedCloneCache.has(tag)) return { ref: selectedCloneCache.get(tag), changed: true };
      if (ownedProcessedRefs.has(tag)) return { ref: imgRef, changed: false };

      const origStream = context.lookup(imgRef);
      if (!(origStream instanceof PDFRawStream || origStream instanceof PDFStream) || !origStream.dict) {
        return { ref: imgRef, changed: false };
      }
      const dict = origStream.dict;
      if (nameOf(dict.get(PDFName.of('Subtype'))) !== 'Image') return { ref: imgRef, changed: false };
      if (dict.get(PDFName.of('ImageMask'))?.toString() === 'true') {
        masksPreserved++;
        return { ref: imgRef, changed: false };
      }

      const width = numberOf(context, dict.get(PDFName.of('Width')), 0);
      const height = numberOf(context, dict.get(PDFName.of('Height')), 0);
      if (!width || !height) return { ref: imgRef, changed: false };

      const csInfo = resolveColorSpace(context, dict.get(PDFName.of('ColorSpace')));
      if (!isConvertibleColorSpace(csInfo, mode)) return { ref: imgRef, changed: false };

      const bpc = numberOf(context, dict.get(PDFName.of('BitsPerComponent')), 8);
      if (csInfo.kind === 'DeviceGray' && bpc === 1) return { ref: imgRef, changed: false };

      const filters = filtersOf(context, dict);
      const decodeArr = numbersFromArray(context, dict.get(PDFName.of('Decode')));
      const hasColorKeyMask = context.lookup(dict.get(PDFName.of('Mask'))) instanceof PDFArray;
      const isJpeg = filters.includes('DCTDecode') || filters.includes('JPXDecode');

      let grayPixels = null;
      let extractedAlpha = null;

      // 1. Check decoded cache from browser / pdf.js / custom decoder
      const preDecoded = browserDecodedPixels.get(tag) || pdfjsDecodedPixels.get(tag);
      if (preDecoded) {
        const dw = preDecoded.width || width;
        const dh = preDecoded.height || height;
        if (preDecoded.gray && preDecoded.gray.length >= dw * dh) {
          grayPixels = preDecoded.gray.subarray(0, dw * dh);
        } else if (preDecoded.rgba) {
          grayPixels = rgbaToGray(preDecoded.rgba, dw, dh, mode, preserveBlackText);
          if (preDecoded.hasAlpha) {
            // Check if alpha actually contains any non-255 pixel
            let hasNonOpaque = false;
            for (let p = 3; p < dw * dh * 4; p += 4) {
              if (preDecoded.rgba[p] < 255) { hasNonOpaque = true; break; }
            }
            if (hasNonOpaque) {
              extractedAlpha = new Uint8Array(dw * dh);
              for (let i = 0, p = 3; i < dw * dh; i++, p += 4) extractedAlpha[i] = preDecoded.rgba[p];
            }
          }
        } else if (preDecoded.rgb) {
          grayPixels = rgbToGray(preDecoded.rgb, dw, dh, mode, preserveBlackText);
        }
      } else if (!isJpeg && !hasColorKeyMask) {
        // 2. Fast pure-JS stream decoding for Flate/LZW/RunLength/ASCII/Raw
        try {
          const decoded = decodePdfStreamBytes(context, origStream, width, csInfo.components || 3, bpc);
          if (decoded) {
            const total = width * height;
            if (csInfo.kind === 'DeviceRGB' && bpc === 8 && decoded.length >= total * 3) {
              grayPixels = new Uint8Array(total);
              for (let i = 0, p = 0; i < total; i++, p += 3) {
                const r = decodeArr ? applyDecode(decoded[p] / 255, decodeArr, 0) : decoded[p] / 255;
                const g = decodeArr ? applyDecode(decoded[p + 1] / 255, decodeArr, 1) : decoded[p + 1] / 255;
                const b = decodeArr ? applyDecode(decoded[p + 2] / 255, decodeArr, 2) : decoded[p + 2] / 255;
                grayPixels[i] = Math.round(applyToneCurve(0.299 * r + 0.587 * g + 0.114 * b, mode, preserveBlackText, true) * 255);
              }
            } else if (csInfo.kind === 'DeviceCMYK' && bpc === 8 && decoded.length >= total * 4) {
              grayPixels = new Uint8Array(total);
              for (let i = 0, p = 0; i < total; i++, p += 4) {
                const c = decodeArr ? applyDecode(decoded[p] / 255, decodeArr, 0) : decoded[p] / 255;
                const m = decodeArr ? applyDecode(decoded[p + 1] / 255, decodeArr, 1) : decoded[p + 1] / 255;
                const y = decodeArr ? applyDecode(decoded[p + 2] / 255, decodeArr, 2) : decoded[p + 2] / 255;
                const k = decodeArr ? applyDecode(decoded[p + 3] / 255, decodeArr, 3) : decoded[p + 3] / 255;
                grayPixels[i] = Math.round(cmykToLum(c, m, y, k, mode, preserveBlackText, true) * 255);
              }
            } else if (csInfo.kind === 'DeviceGray' && bpc === 8 && decoded.length >= total) {
              grayPixels = new Uint8Array(total);
              for (let i = 0; i < total; i++) {
                const v = decodeArr ? applyDecode(decoded[i] / 255, decodeArr, 0) : decoded[i] / 255;
                grayPixels[i] = Math.round(applyToneCurve(v, mode, preserveBlackText, true) * 255);
              }
            } else if (csInfo.kind === 'Indexed' && [1, 2, 4, 8].includes(bpc)) {
              const palette = getLookupBytes(context, csInfo.lookupObj);
              const baseKind = csInfo.base?.kind;
              const baseComps = csInfo.base?.components || 3;
              if (palette && (baseKind === 'DeviceRGB' || baseKind === 'DeviceCMYK' || baseKind === 'DeviceGray')) {
                const maxIdx = Math.min(csInfo.hival ?? 255, Math.floor(palette.length / baseComps) - 1);
                const grayLut = new Uint8Array(256);
                for (let idx = 0; idx <= maxIdx; idx++) {
                  const p = idx * baseComps;
                  let lum = 0;
                  if (baseKind === 'DeviceRGB') {
                    lum = applyToneCurve(0.299 * (palette[p] / 255) + 0.587 * (palette[p + 1] / 255) + 0.114 * (palette[p + 2] / 255), mode, preserveBlackText, true);
                  } else if (baseKind === 'DeviceCMYK') {
                    lum = cmykToLum(palette[p] / 255, palette[p + 1] / 255, palette[p + 2] / 255, palette[p + 3] / 255, mode, preserveBlackText, true);
                  } else {
                    lum = applyToneCurve(palette[p] / 255, mode, preserveBlackText, true);
                  }
                  grayLut[idx] = Math.round(lum * 255);
                }
                const indices = unpackIndexedPixels(decoded, width, height, bpc);
                grayPixels = new Uint8Array(total);
                for (let i = 0; i < total; i++) {
                  grayPixels[i] = grayLut[indices[i]];
                }
              }
            }
          }
        } catch {
          // Gracefully preserve original if decompression fails
        }
      }

      if (!grayPixels || grayPixels.length < width * height) {
        return { ref: imgRef, changed: false };
      }

      // Build new Image XObject dictionary preserving masks & geometric props
      const newDict = dict.clone(context);
      newDict.set(PDFName.of('Type'), PDFName.of('XObject'));
      newDict.set(PDFName.of('Subtype'), PDFName.of('Image'));
      newDict.set(PDFName.of('Width'), PDFNumber.of(width));
      newDict.set(PDFName.of('Height'), PDFNumber.of(height));
      newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'));
      newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
      newDict.delete(PDFName.of('Decode'));
      newDict.delete(PDFName.of('DecodeParms'));
      newDict.delete(PDFName.of('ColorTransform'));
      newDict.delete(PDFName.of('SMaskInData'));

      // Preserve external /SMask (updating /Matte to 1 component if present, cloning if shared)
      const smaskRef = newDict.get(PDFName.of('SMask'));
      if (smaskRef instanceof PDFRef) {
        masksPreserved++;
        const smObj = context.lookup(smaskRef);
        if ((smObj instanceof PDFRawStream || smObj instanceof PDFStream) && smObj.dict?.has(PDFName.of('Matte'))) {
          const matte = numbersFromArray(context, smObj.dict.get(PDFName.of('Matte')));
          if (matte && isColorArrayConvertible(matte, mode)) {
            const lum = computeColorArrayLuminance(matte, mode, preserveBlackText, true);
            const smDictClone = smObj.dict.clone(context);
            smDictClone.set(PDFName.of('Matte'), context.obj([Number(lum.toFixed(4))]));
            const updatedSm = PDFRawStream.of(smDictClone, smObj.getContents());
            const smTag = smaskRef.toString();
            if (unselectedRefs.has(smTag)) {
              const newSmRef = context.register(updatedSm);
              newDict.set(PDFName.of('SMask'), newSmRef);
            } else {
              context.assign(smaskRef, updatedSm);
            }
          }
        }
      } else if (dict.get(PDFName.of('Mask')) instanceof PDFRef) {
        masksPreserved++;
      } else if (extractedAlpha) {
        // Color-key /Mask [...] or SMaskInData alpha converted into clean DeviceGray /SMask
        newDict.delete(PDFName.of('Mask'));
        const smDeflated = context.flateStream(extractedAlpha).contents;
        const smDict = context.obj({
          Type: 'XObject',
          Subtype: 'Image',
          Width: width,
          Height: height,
          ColorSpace: 'DeviceGray',
          BitsPerComponent: 8,
          Filter: 'FlateDecode',
          Length: smDeflated.length
        });
        const newSmRef = context.register(PDFRawStream.of(smDict, smDeflated));
        newDict.set(PDFName.of('SMask'), newSmRef);
        masksPreserved++;
      } else if (hasColorKeyMask) {
        // Color-key mask matched no pixels (fully opaque) -> remove multi-channel Mask array so DeviceGray stays valid
        newDict.delete(PDFName.of('Mask'));
      }

      // Encode payload: DCTDecode/JPXDecode -> genuine 1-channel baseline JPEG; otherwise -> FlateDecode
      let outStream;
      if (isJpeg) {
        const jpegBytes = encodeGrayscaleJpeg(grayPixels, width, height, jpegQuality);
        newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        newDict.set(PDFName.of('Length'), PDFNumber.of(jpegBytes.length));
        outStream = PDFRawStream.of(newDict, jpegBytes);
      } else {
        const deflated = context.flateStream(grayPixels).contents;
        newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
        newDict.set(PDFName.of('Length'), PDFNumber.of(deflated.length));
        outStream = PDFRawStream.of(newDict, deflated);
      }

      imagesConverted++;
      if (unselectedRefs.has(tag)) {
        const newRef = context.register(outStream);
        selectedCloneCache.set(tag, newRef);
        return { ref: newRef, changed: true };
      }

      context.assign(imgRef, outStream);
      ownedProcessedRefs.add(tag);
      return { ref: imgRef, changed: true };
    };

    const convertGroupColorSpace = (dict) => {
      const grp = dict.get(PDFName.of('Group'));
      if (!grp) return false;
      const grpRef = grp instanceof PDFRef ? grp : null;
      const resolved = grpRef ? context.lookupMaybe(grpRef, PDFDict) : (grp instanceof PDFDict ? grp : null);
      if (!resolved) return false;
      const csInfo = resolveColorSpace(context, resolved.get(PDFName.of('CS')));
      if (!isConvertibleColorSpace(csInfo, 'standard')) return false;
      const newGrp = resolved.clone(context);
      newGrp.set(PDFName.of('CS'), PDFName.of('DeviceGray'));
      if (grpRef && unselectedRefs.has(grpRef.toString())) {
        dict.set(PDFName.of('Group'), context.register(newGrp));
      } else if (grpRef) {
        context.assign(grpRef, newGrp);
      } else {
        dict.set(PDFName.of('Group'), newGrp);
      }
      return true;
    };

    const processResources = async (ownerDict, isPageNode = false) => {
      const rawRes = isPageNode ? getInheritedResourcesValue(context, ownerDict).val : ownerDict.get(PDFName.of('Resources'));
      if (!rawRes) return false;

      let resDict = context.lookupMaybe(rawRes, PDFDict);
      if (!resDict) return false;

      let resOwned = false;
      const getOwnedRes = () => {
        if (!resOwned) {
          resDict = ensureOwnedDict(context, ownerDict, 'Resources', unselectedRefs, isPageNode);
          resOwned = true;
        }
        return resDict;
      };

      let anyChanged = false;

      // 1. XObjects (Images & Nested Form XObjects)
      const rawXObj = resDict.get(PDFName.of('XObject'));
      const xobjDict = context.lookupMaybe(rawXObj, PDFDict);
      if (xobjDict) {
        let ownedXObj = null;
        for (const [key, val] of xobjDict.entries()) {
          if (!(val instanceof PDFRef)) continue;
          const obj = context.lookup(val);
          if (!(obj instanceof PDFRawStream || obj instanceof PDFStream) || !obj.dict) continue;
          const sub = nameOf(obj.dict.get(PDFName.of('Subtype')));

          if (sub === 'Image') {
            const res = await convertImageXObject(val);
            if (res.changed && res.ref !== val) {
              if (!ownedXObj) ownedXObj = ensureOwnedDict(context, getOwnedRes(), 'XObject', unselectedRefs, false);
              ownedXObj.set(key, res.ref);
              anyChanged = true;
            }
          } else if (sub === 'Form') {
            const res = await processFormOrPatternStream(val, 'Form');
            if (res.changed && res.ref !== val) {
              if (!ownedXObj) ownedXObj = ensureOwnedDict(context, getOwnedRes(), 'XObject', unselectedRefs, false);
              ownedXObj.set(key, res.ref);
              anyChanged = true;
            }
          }
        }
      }

      // 2. Patterns (Tiling PatternType 1 & Shading PatternType 2)
      const patDict = context.lookupMaybe(resDict.get(PDFName.of('Pattern')), PDFDict);
      if (patDict) {
        let ownedPat = null;
        for (const [key, val] of patDict.entries()) {
          if (!(val instanceof PDFRef)) continue;
          const tag = val.toString();
          if (selectedCloneCache.has(tag)) {
            const cached = selectedCloneCache.get(tag);
            if (cached !== val) {
              if (!ownedPat) ownedPat = ensureOwnedDict(context, getOwnedRes(), 'Pattern', unselectedRefs, false);
              ownedPat.set(key, cached);
              anyChanged = true;
            }
            continue;
          }
          if (ownedProcessedRefs.has(tag)) continue;

          const obj = context.lookup(val);
          if ((obj instanceof PDFRawStream || obj instanceof PDFStream) && obj.dict) {
            const pType = numberOf(context, obj.dict.get(PDFName.of('PatternType')), 1);
            if (pType === 1) {
              const res = await processFormOrPatternStream(val, 'Pattern');
              if (res.changed && res.ref !== val) {
                if (!ownedPat) ownedPat = ensureOwnedDict(context, getOwnedRes(), 'Pattern', unselectedRefs, false);
                ownedPat.set(key, res.ref);
                anyChanged = true;
              }
            }
          } else if (obj instanceof PDFDict) {
            const pType = numberOf(context, obj.get(PDFName.of('PatternType')));
            if (pType === 2 && obj.has(PDFName.of('Shading'))) {
              const shRes = convertShadingObject(obj.get(PDFName.of('Shading')));
              if (shRes.changed) {
                patternsUpdated++;
                if (unselectedRefs.has(tag)) {
                  const newPat = obj.clone(context);
                  newPat.set(PDFName.of('Shading'), shRes.ref);
                  const newPatRef = context.register(newPat);
                  selectedCloneCache.set(tag, newPatRef);
                  if (!ownedPat) ownedPat = ensureOwnedDict(context, getOwnedRes(), 'Pattern', unselectedRefs, false);
                  ownedPat.set(key, newPatRef);
                } else {
                  obj.set(PDFName.of('Shading'), shRes.ref);
                  ownedProcessedRefs.add(tag);
                }
                anyChanged = true;
              }
            }
          }
        }
      }

      // 3. Shadings (/Resources /Shading)
      const shDict = context.lookupMaybe(resDict.get(PDFName.of('Shading')), PDFDict);
      if (shDict) {
        let ownedSh = null;
        for (const [key, val] of shDict.entries()) {
          const shRes = convertShadingObject(val);
          if (shRes.changed && shRes.ref !== val) {
            if (!ownedSh) ownedSh = ensureOwnedDict(context, getOwnedRes(), 'Shading', unselectedRefs, false);
            ownedSh.set(key, shRes.ref);
            anyChanged = true;
          }
        }
      }

      // 4. ColorSpaces (/Resources /ColorSpace — e.g. [/Pattern /DeviceRGB] -> [/Pattern /DeviceGray])
      const csDict = context.lookupMaybe(resDict.get(PDFName.of('ColorSpace')), PDFDict);
      if (csDict) {
        let ownedCs = null;
        for (const [key, val] of csDict.entries()) {
          const csInfo = resolveColorSpace(context, val);
          if (csInfo.kind === 'Pattern' && csInfo.base && isConvertibleColorSpace(csInfo.base, 'standard')) {
            const newArr = context.obj([PDFName.of('Pattern'), PDFName.of('DeviceGray')]);
            if (!ownedCs) ownedCs = ensureOwnedDict(context, getOwnedRes(), 'ColorSpace', unselectedRefs, false);
            ownedCs.set(key, newArr);
            anyChanged = true;
          }
        }
      }

      // 5. ExtGState (/SMask with /S /Luminosity)
      const gsDict = context.lookupMaybe(resDict.get(PDFName.of('ExtGState')), PDFDict);
      if (gsDict) {
        let ownedGs = null;
        for (const [key, val] of gsDict.entries()) {
          const gsRef = val instanceof PDFRef ? val : null;
          const gs = context.lookupMaybe(val, PDFDict);
          if (!gs) continue;
          const smVal = gs.get(PDFName.of('SMask'));
          const smRef = smVal instanceof PDFRef ? smVal : null;
          const sm = context.lookupMaybe(smVal, PDFDict);
          if (!sm || nameOf(context.lookup(sm.get(PDFName.of('S')))) !== 'Luminosity') continue;
          const gRef = sm.get(PDFName.of('G'));
          if (gRef instanceof PDFRef) {
            const formRes = await processFormOrPatternStream(gRef, 'Form');
            if (formRes.changed && formRes.ref !== gRef) {
              const newSm = sm.clone(context);
              newSm.set(PDFName.of('G'), formRes.ref);
              const newSmVal = smRef && unselectedRefs.has(smRef.toString()) ? context.register(newSm) : newSm;
              if (smRef && !unselectedRefs.has(smRef.toString())) {
                context.assign(smRef, newSm);
              } else {
                const newGs = gs.clone(context);
                newGs.set(PDFName.of('SMask'), newSmVal);
                if (gsRef && unselectedRefs.has(gsRef.toString())) {
                  const newGsRef = context.register(newGs);
                  if (!ownedGs) ownedGs = ensureOwnedDict(context, getOwnedRes(), 'ExtGState', unselectedRefs, false);
                  ownedGs.set(key, newGsRef);
                } else if (gsRef) {
                  context.assign(gsRef, newGs);
                } else {
                  if (!ownedGs) ownedGs = ensureOwnedDict(context, getOwnedRes(), 'ExtGState', unselectedRefs, false);
                  ownedGs.set(key, newGs);
                }
              }
              anyChanged = true;
            }
          }
        }
      }

      // 6. Type3 Fonts (/CharProcs & /Resources)
      const fontDict = context.lookupMaybe(resDict.get(PDFName.of('Font')), PDFDict);
      if (fontDict) {
        let ownedFont = null;
        for (const [key, val] of fontDict.entries()) {
          if (!(val instanceof PDFRef)) continue;
          const fObj = context.lookupMaybe(val, PDFDict);
          if (!fObj || nameOf(context.lookup(fObj.get(PDFName.of('Subtype')))) !== 'Type3') continue;
          const fTag = val.toString();
          if (selectedCloneCache.has(fTag)) {
            if (!ownedFont) ownedFont = ensureOwnedDict(context, getOwnedRes(), 'Font', unselectedRefs, false);
            ownedFont.set(key, selectedCloneCache.get(fTag));
            anyChanged = true;
            continue;
          }
          if (ownedProcessedRefs.has(fTag)) continue;

          const workFont = unselectedRefs.has(fTag) ? cloneContainerStructure(context, fObj) : fObj;
          let fontChanged = await processResources(workFont, false);
          const charProcs = context.lookupMaybe(workFont.get(PDFName.of('CharProcs')), PDFDict);
          if (charProcs) {
            let ownedCharProcs = null;
            const fRes = context.lookupMaybe(workFont.get(PDFName.of('Resources')), PDFDict);
            for (const [gk, gv] of charProcs.entries()) {
              if (!(gv instanceof PDFRef)) continue;
              const gs = context.lookup(gv);
              if (!(gs instanceof PDFRawStream || gs instanceof PDFStream)) continue;
              const decoded = decodePdfStreamBytes(context, gs);
              if (!decoded) continue;
              const text = new TextDecoder('latin1').decode(decoded);
              const conv = convertContentStreamText(text, context, fRes, mode, preserveBlackText, { fill: null, stroke: null });
              if (conv.changed) {
                colorOperatorsReplaced += conv.replacedCount;
                streamsUpdated++;
                fontChanged = true;
                const newGlyph = makeFlateStream(context, gs.dict, encodeLatin1(conv.text));
                if (unselectedRefs.has(gv.toString())) {
                  if (!ownedCharProcs) ownedCharProcs = ensureOwnedDict(context, workFont, 'CharProcs', unselectedRefs, false);
                  ownedCharProcs.set(gk, context.register(newGlyph));
                } else {
                  context.assign(gv, newGlyph);
                }
              }
            }
          }
          if (fontChanged) {
            if (unselectedRefs.has(fTag)) {
              const newFRef = context.register(workFont);
              selectedCloneCache.set(fTag, newFRef);
              if (!ownedFont) ownedFont = ensureOwnedDict(context, getOwnedRes(), 'Font', unselectedRefs, false);
              ownedFont.set(key, newFRef);
            } else {
              ownedProcessedRefs.add(fTag);
            }
            anyChanged = true;
          }
        }
      }

      return anyChanged;
    };

    const processFormOrPatternStream = async (streamRef, kind = 'Form') => {
      const tag = streamRef.toString();
      if (selectedCloneCache.has(tag)) return { ref: selectedCloneCache.get(tag), changed: true };
      if (ownedProcessedRefs.has(tag)) return { ref: streamRef, changed: false };
      if (activeRecursionStack.has(tag)) return { ref: streamRef, changed: false };

      const origStream = context.lookup(streamRef);
      if (!(origStream instanceof PDFRawStream || origStream instanceof PDFStream) || !origStream.dict) {
        return { ref: streamRef, changed: false };
      }

      activeRecursionStack.add(tag);
      try {
        const isShared = unselectedRefs.has(tag);
        const workDict = isShared ? cloneContainerStructure(context, origStream.dict) : origStream.dict;

        // If PatternType 1 PaintType 2 (uncolored tiling pattern), skip color op conversion inside stream, only recurse resources
        const isUncoloredPattern = kind === 'Pattern' && numberOf(context, workDict.get(PDFName.of('PaintType')), 1) === 2;

        const resChanged = await processResources(workDict, false);
        const groupChanged = kind === 'Form' ? convertGroupColorSpace(workDict) : false;

        let streamTextChanged = false;
        let outBytes = null;
        if (!isUncoloredPattern) {
          const decoded = decodePdfStreamBytes(context, origStream);
          if (decoded) {
            const text = new TextDecoder('latin1').decode(decoded);
            const fRes = context.lookupMaybe(workDict.get(PDFName.of('Resources')), PDFDict);
            const conv = convertContentStreamText(text, context, fRes, mode, preserveBlackText, { fill: null, stroke: null });
            if (conv.changed) {
              streamTextChanged = true;
              colorOperatorsReplaced += conv.replacedCount;
              streamsUpdated++;
              outBytes = encodeLatin1(conv.text);
            }
          }
        }

        if (!resChanged && !groupChanged && !streamTextChanged) {
          if (!isShared) ownedProcessedRefs.add(tag);
          return { ref: streamRef, changed: false };
        }

        if (kind === 'Form') formsUpdated++;
        else patternsUpdated++;

        let finalStream;
        if (outBytes !== null) {
          finalStream = makeFlateStream(context, workDict, outBytes);
        } else {
          // Preserve stream payload with updated dict (e.g. updated Resources/Group)
          finalStream = origStream instanceof PDFRawStream
            ? PDFRawStream.of(workDict, origStream.contents)
            : makeFlateStream(context, workDict, origStream.getUnencodedContents());
        }

        if (isShared) {
          const newRef = context.register(finalStream);
          selectedCloneCache.set(tag, newRef);
          return { ref: newRef, changed: true };
        }

        context.assign(streamRef, finalStream);
        ownedProcessedRefs.add(tag);
        return { ref: streamRef, changed: true };
      } finally {
        activeRecursionStack.delete(tag);
      }
    };

    // Process each selected page
    for (const pageIdx of targetPages) {
      const page = doc.getPage(pageIdx);
      const pageNode = page.node;

      // 1. Page Resources (Images, Nested Forms, Patterns, Shadings, ExtGStates, Fonts)
      await processResources(pageNode, true);

      // 2. Page Transparency Group
      convertGroupColorSpace(pageNode);

      // 3. Page Content Streams (using final owned Resources for cs/sc resolution)
      const pageRes = pageNode.Resources();
      const contents = pageNode.get(PDFName.of('Contents'));
      if (contents) {
        const streamState = { fill: null, stroke: null };
        const resolvedContents = contents instanceof PDFRef ? context.lookup(contents) : contents;

        if (contents instanceof PDFRef && !(resolvedContents instanceof PDFArray)) {
          const stream = resolvedContents;
          if (stream && stream.getContents) {
            const decoded = decodePdfStreamBytes(context, stream);
            if (decoded) {
              const text = new TextDecoder('latin1').decode(decoded);
              const conv = convertContentStreamText(text, context, pageRes, mode, preserveBlackText, streamState);
              if (conv.changed) {
                colorOperatorsReplaced += conv.replacedCount;
                streamsUpdated++;
                const newStream = makeFlateStream(context, stream.dict, encodeLatin1(conv.text));
                if (unselectedRefs.has(contents.toString())) {
                  pageNode.set(PDFName.of('Contents'), context.register(newStream));
                } else {
                  context.assign(contents, newStream);
                }
              }
            }
          }
        } else if (resolvedContents instanceof PDFArray) {
          let arr = resolvedContents;
          if (contents instanceof PDFRef && unselectedRefs.has(contents.toString())) {
            arr = cloneContainerStructure(context, resolvedContents);
            pageNode.set(PDFName.of('Contents'), arr);
          }
          for (let j = 0; j < arr.size(); j++) {
            const item = arr.get(j);
            const ref = item instanceof PDFRef ? item : null;
            const stream = ref ? context.lookup(ref) : item;
            if (!stream || !stream.getContents) continue;

            const decoded = decodePdfStreamBytes(context, stream);
            if (!decoded) continue;
            const text = new TextDecoder('latin1').decode(decoded);
            const conv = convertContentStreamText(text, context, pageRes, mode, preserveBlackText, streamState);
            if (conv.changed) {
              colorOperatorsReplaced += conv.replacedCount;
              streamsUpdated++;
              const newStream = makeFlateStream(context, stream.dict, encodeLatin1(conv.text));
              if (ref && unselectedRefs.has(ref.toString())) {
                arr.set(j, context.register(newStream));
              } else if (ref) {
                context.assign(ref, newStream);
              }
            }
          }
        }
      }

      // 4. Page Annotations (/C, /IC, /MK /BG & /BC, /AP appearance Form XObjects)
      const annotsVal = pageNode.get(PDFName.of('Annots'));
      let annotsArr = context.lookupMaybe(annotsVal, PDFArray);
      if (annotsArr) {
        if (annotsVal instanceof PDFRef && unselectedRefs.has(annotsVal.toString())) {
          annotsArr = cloneContainerStructure(context, annotsArr);
          pageNode.set(PDFName.of('Annots'), annotsArr);
        }
        for (let a = 0; a < annotsArr.size(); a++) {
          const item = annotsArr.get(a);
          const aRef = item instanceof PDFRef ? item : null;
          const aObj = context.lookupMaybe(item, PDFDict);
          if (!aObj) continue;

          const workAnnot = aRef && unselectedRefs.has(aRef.toString()) ? cloneContainerStructure(context, aObj) : aObj;
          let annotChanged = false;
          if (convertColorArrayEntry(workAnnot, 'C', false)) annotChanged = true;
          if (convertColorArrayEntry(workAnnot, 'IC', false)) annotChanged = true;

          const mk = context.lookupMaybe(workAnnot.get(PDFName.of('MK')), PDFDict);
          if (mk) {
            const ownedMk = cloneContainerStructure(context, mk);
            let mkChanged = false;
            if (convertColorArrayEntry(ownedMk, 'BG', false)) mkChanged = true;
            if (convertColorArrayEntry(ownedMk, 'BC', false)) mkChanged = true;
            if (mkChanged) {
              workAnnot.set(PDFName.of('MK'), ownedMk);
              annotChanged = true;
            }
          }

          const ap = context.lookupMaybe(workAnnot.get(PDFName.of('AP')), PDFDict);
          if (ap) {
            const ownedAp = cloneContainerStructure(context, ap);
            let apChanged = false;
            for (const apKey of ['N', 'R', 'D']) {
              const entry = ownedAp.get(PDFName.of(apKey));
              if (!entry) continue;
              if (entry instanceof PDFRef) {
                const target = context.lookup(entry);
                if (target instanceof PDFRawStream || target instanceof PDFStream) {
                  const res = await processFormOrPatternStream(entry, 'Form');
                  if (res.changed) {
                    ownedAp.set(PDFName.of(apKey), res.ref);
                    apChanged = true;
                  }
                } else if (target instanceof PDFDict) {
                  const stateDict = cloneContainerStructure(context, target);
                  let stateChanged = false;
                  for (const [sKey, sVal] of stateDict.entries()) {
                    if (sVal instanceof PDFRef) {
                      const res = await processFormOrPatternStream(sVal, 'Form');
                      if (res.changed) {
                        stateDict.set(sKey, res.ref);
                        stateChanged = true;
                      }
                    }
                  }
                  if (stateChanged) {
                    ownedAp.set(PDFName.of(apKey), context.register(stateDict));
                    apChanged = true;
                  }
                }
              }
            }
            if (apChanged) {
              workAnnot.set(PDFName.of('AP'), ownedAp);
              annotChanged = true;
            }
          }

          if (annotChanged) {
            annotationsUpdated++;
            if (aRef && unselectedRefs.has(aRef.toString())) {
              annotsArr.set(a, context.register(workAnnot));
            }
          }
        }
      }
    }

    const savedBytes = await doc.save({ updateMetadata: false });
    const originalSize = rawBytes.byteLength || rawBytes.length || 1;
    const newSize = savedBytes.byteLength || savedBytes.length || 1;
    const estimatedSavings = mode === 'toner-saver' ? 68 : mode === 'deep-monochrome' ? 74 : mode === 'high-contrast' ? 62 : 58;

    return {
      pdfBytes: savedBytes,
      report: {
        success: true,
        mode,
        preserveBlackText,
        totalPages: count,
        pagesConverted: targetPages.length,
        pagesProcessed: targetPages.length,
        streamsUpdated,
        imagesConverted,
        colorOperatorsReplaced,
        formsUpdated,
        patternsUpdated,
        shadingsUpdated,
        annotationsUpdated,
        masksPreserved,
        totalObjectsConverted:
          streamsUpdated + imagesConverted + colorOperatorsReplaced + formsUpdated + patternsUpdated + shadingsUpdated + annotationsUpdated,
        originalSizeBytes: originalSize,
        newSizeBytes: newSize,
        estimatedTonerSavingsPercent: estimatedSavings
      }
    };
  }

  /**
   * Generates a rich 4-page colorful test document with RGB and CMYK colors
   */
  static async createSampleGrayscalePdf() {
    const doc = await PDFDocument.create();
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await doc.embedFont(StandardFonts.Helvetica);

    // Page 1: Vibrant Corporate Cover Page
    const p1 = doc.addPage([595.28, 841.89]);
    p1.drawRectangle({ x: 0, y: 720, width: 595.28, height: 121.89, color: rgb(0.19, 0.02, 0.05) });
    p1.drawText('ANNUAL ENTERPRISE REPORT', { x: 40, y: 760, size: 24, font: fontBold, color: rgb(1, 1, 1) });
    p1.drawText('Fiscal Year 2026 Strategy & Performance Review', { x: 40, y: 735, size: 13, font: fontReg, color: rgb(0.9, 0.8, 0.8) });

    // Multi-color accent stripes
    p1.drawRectangle({ x: 40, y: 712, width: 120, height: 6, color: rgb(0.85, 0.15, 0.25) });
    p1.drawRectangle({ x: 165, y: 712, width: 120, height: 6, color: rgb(0.1, 0.65, 0.9) });
    p1.drawRectangle({ x: 290, y: 712, width: 120, height: 6, color: rgb(0.12, 0.75, 0.45) });

    p1.drawText('Executive Summary', { x: 40, y: 660, size: 18, font: fontBold, color: rgb(0.1, 0.3, 0.7) });
    p1.drawText('This document demonstrates full color-to-monochrome DeviceGray transformation.', { x: 40, y: 630, size: 11, font: fontReg, color: rgb(0.15, 0.15, 0.15) });
    p1.drawText('Preserving pure black text ensures readability without dot dithering.', { x: 40, y: 610, size: 11, font: fontReg, color: rgb(0.15, 0.15, 0.15) });

    // Page 2: Financial Charts with colored bars
    const p2 = doc.addPage([595.28, 841.89]);
    p2.drawText('Quarterly Revenue by Region', { x: 40, y: 780, size: 18, font: fontBold, color: rgb(0.8, 0.2, 0.1) });

    // Bar 1 (North America - Red)
    p2.drawRectangle({ x: 60, y: 550, width: 70, height: 180, color: rgb(0.92, 0.25, 0.2) });
    p2.drawText('Q1 ($92k)', { x: 65, y: 530, size: 11, font: fontBold, color: rgb(0.1, 0.1, 0.1) });

    // Bar 2 (Europe - Green)
    p2.drawRectangle({ x: 170, y: 550, width: 70, height: 210, color: rgb(0.16, 0.72, 0.44) });
    p2.drawText('Q2 ($115k)', { x: 175, y: 530, size: 11, font: fontBold, color: rgb(0.1, 0.1, 0.1) });

    // Bar 3 (Asia Pacific - Blue)
    p2.drawRectangle({ x: 280, y: 550, width: 70, height: 240, color: rgb(0.2, 0.45, 0.95) });
    p2.drawText('Q3 ($142k)', { x: 285, y: 530, size: 11, font: fontBold, color: rgb(0.1, 0.1, 0.1) });

    // Bar 4 (Global - Purple)
    p2.drawRectangle({ x: 390, y: 550, width: 70, height: 270, color: rgb(0.55, 0.25, 0.85) });
    p2.drawText('Q4 ($175k)', { x: 395, y: 530, size: 11, font: fontBold, color: rgb(0.1, 0.1, 0.1) });

    // Page 3: Marketing Flyer
    const p3 = doc.addPage([595.28, 841.89]);
    p3.drawRectangle({ x: 40, y: 680, width: 515.28, height: 120, color: rgb(0.98, 0.94, 0.9) });
    p3.drawText('Customer Satisfaction Metrics', { x: 60, y: 760, size: 18, font: fontBold, color: rgb(0.85, 0.4, 0.05) });
    p3.drawText('NPS Score: +78 Across 24,000 Verified Accounts', { x: 60, y: 730, size: 12, font: fontReg, color: rgb(0.2, 0.2, 0.2) });

    // KPI Badges
    p3.drawRectangle({ x: 60, y: 540, width: 140, height: 90, color: rgb(0.9, 0.96, 0.99), borderColor: rgb(0.15, 0.6, 0.85), borderWidth: 2 });
    p3.drawText('99.98%', { x: 90, y: 590, size: 22, font: fontBold, color: rgb(0.08, 0.45, 0.75) });
    p3.drawText('Uptime SLA', { x: 95, y: 560, size: 11, font: fontReg, color: rgb(0.3, 0.3, 0.3) });

    p3.drawRectangle({ x: 225, y: 540, width: 140, height: 90, color: rgb(0.99, 0.94, 0.95), borderColor: rgb(0.85, 0.2, 0.35), borderWidth: 2 });
    p3.drawText('1.8s', { x: 270, y: 590, size: 22, font: fontBold, color: rgb(0.75, 0.15, 0.25) });
    p3.drawText('Average Latency', { x: 250, y: 560, size: 11, font: fontReg, color: rgb(0.3, 0.3, 0.3) });

    // Page 4: Document Summary & Signatures
    const p4 = doc.addPage([595.28, 841.89]);
    p4.drawText('Compliance & Sign-off Certification', { x: 40, y: 780, size: 18, font: fontBold, color: rgb(0.1, 0.5, 0.35) });
    p4.drawText('Approved by Executive Steering Committee', { x: 40, y: 750, size: 12, font: fontReg, color: rgb(0.2, 0.2, 0.2) });
    p4.drawRectangle({ x: 40, y: 640, width: 220, height: 60, color: rgb(0.96, 0.96, 0.98), borderColor: rgb(0.6, 0.6, 0.7), borderWidth: 1 });
    p4.drawText('Chief Technology Officer', { x: 50, y: 680, size: 11, font: fontBold, color: rgb(0.15, 0.15, 0.15) });
    p4.drawText('Verified Electronic Signature', { x: 50, y: 655, size: 9.5, font: fontReg, color: rgb(0.05, 0.55, 0.4) });

    return await doc.save();
  }
}
