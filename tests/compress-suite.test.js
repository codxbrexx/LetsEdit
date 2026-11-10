import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { CompressOps, normalizeCompressOptions, readJpegInfo } from '../src/core/engine/operations/compress-ops.js';
import { pdfEngine } from '../src/core/pdf-engine.js';
import { encryptPdfBytes } from '../src/core/pdf-security.js';

// Minimal valid baseline JPEG header with SOF0 (w x h, 3 components) padded to the requested size.
function fakeJpeg(width, height, size) {
  const head = [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const out = new Uint8Array(Math.max(size, head.length + 2));
  out.set(head);
  for (let i = head.length; i < out.length - 2; i++) out[i] = (i * 31) & 0x7f;
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}

async function pdfWithImage(imgBytes, w, h) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const img = await doc.embedJpg(imgBytes);
  const page = doc.addPage([400, 400]);
  page.drawText('hello compress', { x: 20, y: 360, size: 14, font });
  page.drawImage(img, { x: 20, y: 100, width: 300, height: 200 });
  return doc.save({ useObjectStreams: false });
}

describe('Compress PDF', () => {
  test('normalizeCompressOptions accepts strings, objects and legacy values', () => {
    assert.equal(normalizeCompressOptions('extreme').level, 'extreme');
    assert.equal(normalizeCompressOptions({ quality: 'less' }).level, 'less');
    assert.equal(normalizeCompressOptions(undefined).level, 'recommended');
    assert.equal(normalizeCompressOptions({ level: 'nonsense' }).level, 'recommended');
    assert.equal(normalizeCompressOptions({ removeMetadata: true }).removeMetadata, true);
  });

  test('readJpegInfo extracts dimensions and component count', () => {
    assert.deepEqual(readJpegInfo(fakeJpeg(640, 480, 100)), { width: 640, height: 480, components: 3 });
    assert.equal(readJpegInfo(new Uint8Array([1, 2, 3, 4])), null);
  });

  test('images are recompressed through the injected codec and the result is smaller', async () => {
    const src = await pdfWithImage(fakeJpeg(1200, 800, 400_000), 1200, 800);
    let seen = null;
    const res = await CompressOps.compressPdf(src, {
      level: 'extreme',
      imageCodec: async (input, info) => {
        seen = info;
        return { bytes: fakeJpeg(900, 600, 20_000), width: 900, height: 600, channels: 3 };
      }
    });
    assert.equal(seen.maxEdge, 1100);
    assert.equal(res.report.imagesRecompressed, 1);
    assert.ok(res.compressedSize < res.originalSize / 3, `expected big saving, got ${res.compressedSize}/${res.originalSize}`);
    assert.ok(res.savingsPercent > 60);
    const doc = await PDFDocument.load(res.bytes);
    assert.equal(doc.getPageCount(), 1);
  });

  test('result is never larger than the input', async () => {
    const src = await pdfWithImage(fakeJpeg(100, 100, 3000), 100, 100);
    const res = await CompressOps.compressPdf(src, {
      imageCodec: async () => ({ bytes: fakeJpeg(100, 100, 9000), width: 100, height: 100, channels: 3 })
    });
    assert.ok(res.compressedSize <= res.originalSize);
    assert.equal(res.report.imagesRecompressed, 0);
  });

  test('a throwing codec does not fail the job', async () => {
    const src = await pdfWithImage(fakeJpeg(800, 600, 50_000), 800, 600);
    const res = await CompressOps.compressPdf(src, { imageCodec: async () => { throw new Error('boom'); } });
    assert.ok(res.bytes.length > 0);
    assert.equal((await PDFDocument.load(res.bytes)).getPageCount(), 1);
  });

  test('removeMetadata strips the Info dictionary', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    doc.setTitle('Top Secret Title');
    doc.setAuthor('Jane Doe');
    const src = await doc.save();
    const res = await CompressOps.compressPdf(src, { removeMetadata: true, imageCodec: null });
    const out = await PDFDocument.load(res.bytes, { updateMetadata: false });
    assert.equal(out.getTitle(), undefined);
    assert.equal(out.getAuthor(), undefined);
  });

  test('engine facade exposes both bytes and compressedBytes', async () => {
    const src = await pdfWithImage(fakeJpeg(300, 200, 5000), 300, 200);
    const res = await pdfEngine.compressPdf(src, { level: 'recommended', imageCodec: null });
    assert.ok(res.bytes instanceof Uint8Array);
    assert.equal(res.bytes, res.compressedBytes);
    assert.equal(typeof res.savingsPercent, 'number');
  });

  test('encrypted PDFs give a clear error instead of corrupt output', async () => {
    const plain = await pdfWithImage(fakeJpeg(300, 200, 5000), 300, 200);
    const enc = await encryptPdfBytes(plain, { userPassword: 'x' });
    await assert.rejects(() => CompressOps.compressPdf(enc, { imageCodec: null }), /password-protected|encrypt/i);
  });
});
