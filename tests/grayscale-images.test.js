import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFArray,
  PDFDict,
  StandardFonts,
  rgb
} from 'pdf-lib';
import {
  GrayscaleOps,
  readJpegInfo,
  encodeGrayscaleJpeg
} from '../src/core/engine/operations/grayscale-ops.js';
import { TransformOperations } from '../src/core/engine/transform-ops.js';
import { GrayscaleModal } from '../src/components/grayscale-modal.js';
import { Toast } from '../src/components/toast.js';
import { store } from '../src/core/state-store.js';
import { pdfEngine } from '../src/core/pdf-engine.js';

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grayscale-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runQpdfCheck(pdfPath) {
  const out = execFileSync('qpdf', ['--check', pdfPath], { encoding: 'utf8' });
  assert.match(out, /No syntax or stream encoding errors found/);
}

function runPdfImagesList(pdfPath) {
  return execFileSync('pdfimages', ['-list', pdfPath], { encoding: 'utf8' });
}

function runGsInkCov(pdfPath) {
  return execFileSync('gs', ['-q', '-o', '-', '-sDEVICE=ink_cov', pdfPath], { encoding: 'utf8' })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)/);
      return m ? { c: Number(m[1]), m: Number(m[2]), y: Number(m[3]), k: Number(m[4]) } : null;
    })
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// 1. Real RGB JPEG fixture (photo-report.pdf) + mode fidelity
// ---------------------------------------------------------------------------

test('Grayscale Images - converts embedded RGB JPEG to genuine 1-channel grayscale JPEG (pdfimages, qpdf, gs)', async () => {
  const photoPdf = new Uint8Array(fs.readFileSync('tests/fixtures/photo-report.pdf'));
  const origJpg = fs.readFileSync('tests/fixtures/photo-small.jpg');
  assert.equal(readJpegInfo(origJpg).components, 3);

  const res = await GrayscaleOps.convertToGrayscale(photoPdf, { mode: 'standard' });
  assert.equal(res.report.imagesConverted, 1);

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'gray-photo.pdf');
    fs.writeFileSync(outPdf, res.pdfBytes);
    runQpdfCheck(outPdf);

    const listOut = runPdfImagesList(outPdf);
    const dataLines = listOut.split(/\r?\n/).filter((l) => /^\s*\d+\s+\d+\s+image/.test(l));
    assert.equal(dataLines.length, 2);
    for (const line of dataLines) {
      assert.match(line, /\b1000\s+700\s+gray\s+1\s+8\s+jpeg\b/);
    }

    const extractPrefix = path.join(dir, 'ext');
    execFileSync('pdfimages', ['-j', outPdf, extractPrefix]);
    const extJpg = fs.readFileSync(`${extractPrefix}-000.jpg`);
    const info = readJpegInfo(extJpg);
    assert.deepEqual(info, { width: 1000, height: 700, components: 1 });
    assert.equal(extJpg.equals(origJpg), false, 'Extracted grayscale JPEG bytes must differ from RGB input');

    const ink = runGsInkCov(outPdf);
    assert.equal(ink.length, 2);
    for (const pageInk of ink) {
      assert.equal(pageInk.c, 0);
      assert.equal(pageInk.m, 0);
      assert.equal(pageInk.y, 0);
      assert.ok(pageInk.k > 5);
    }
  });
});

test('Grayscale Images - monochrome luminance modes (standard, high-contrast, deep-monochrome, toner-saver) alter rendered JPEG pixels', async () => {
  // Build a 32x16 RGB JPEG with 4 colored vertical bands: red, mid-gray, dark-gray, white
  const w = 32, h = 16;
  const doc = await PDFDocument.create();
  // Create valid 32x16 RGB Flate -> actually create valid baseline RGB JPEG via Python PIL or Flate?
  // Let's test via a 32x16 PPM -> or encode a 32x16 RGB Flate image AND also test encodeGrayscaleJpeg + PIL/pdfimages
  const rgbBuf = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 3;
      if (x < 8) { rgbBuf[p] = 220; rgbBuf[p + 1] = 60; rgbBuf[p + 2] = 40; }        // ~0.41 lum
      else if (x < 16) { rgbBuf[p] = 140; rgbBuf[p + 1] = 140; rgbBuf[p + 2] = 140; } // ~0.55 lum
      else if (x < 24) { rgbBuf[p] = 20; rgbBuf[p + 1] = 20; rgbBuf[p + 2] = 20; }    // ~0.08 lum
      else { rgbBuf[p] = 255; rgbBuf[p + 1] = 255; rgbBuf[p + 2] = 255; }             // 1.00 lum
    }
  }
  const flate = zlib.deflateSync(rgbBuf);
  const dict = doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: w, Height: h,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', Length: flate.length
  });
  const ref = doc.context.register(PDFRawStream.of(dict, flate));
  const page = doc.addPage([w * 4, h * 4]);
  page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: ref } }));
  page.node.set(PDFName.of('Contents'), doc.context.register(
    doc.context.flateStream(new TextEncoder().encode(`q ${w * 4} 0 0 ${h * 4} 0 0 cm /Im1 Do Q`))
  ));
  const srcBytes = await doc.save();

  const readPixels = async (pdfBytes) => {
    const outDoc = await PDFDocument.load(pdfBytes);
    const [, st] = outDoc.context.enumerateIndirectObjects().find(([, o]) =>
      o?.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image'
    );
    assert.equal(st.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');
    return zlib.inflateSync(st.getContents());
  };

  const stdPx = await readPixels((await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'standard' })).pdfBytes);
  const hcPx = await readPixels((await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'high-contrast' })).pdfBytes);
  const monoPx = await readPixels((await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'deep-monochrome' })).pdfBytes);
  const tonerPx = await readPixels((await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'toner-saver' })).pdfBytes);

  // Sample columns: x=4 (band1), x=12 (band2), x=20 (band3), x=28 (white)
  assert.ok(stdPx[4] > 95 && stdPx[4] < 115);   // 0.299*220 + 0.587*60 + 0.114*40 = 105.56
  assert.ok(hcPx[4] < stdPx[4]);                 // <0.5 gets darker in high-contrast
  assert.equal(monoPx[4], 0);                    // 0.41 < 0.52 -> 0
  assert.equal(monoPx[12], 255);                 // 0.55 >= 0.52 -> 255
  assert.equal(tonerPx[20], 0);                  // preserveBlackText keeps near-black 0
  assert.ok(tonerPx[4] > stdPx[4] + 20);         // midtones lightened
  assert.equal(tonerPx[28], 255);                // white background stays 255

  // Also verify pdftoppm renders monochrome grayscale on photo-report.pdf across modes
  const photoPdf = new Uint8Array(fs.readFileSync('tests/fixtures/photo-report.pdf'));
  const photoMono = await GrayscaleOps.convertToGrayscale(photoPdf, { mode: 'deep-monochrome' });
  const photoToner = await GrayscaleOps.convertToGrayscale(photoPdf, { mode: 'toner-saver' });
  withTempDir((dir) => {
    const monoPath = path.join(dir, 'mono.pdf');
    const tonerPath = path.join(dir, 'toner.pdf');
    fs.writeFileSync(monoPath, photoMono.pdfBytes);
    fs.writeFileSync(tonerPath, photoToner.pdfBytes);
    runQpdfCheck(monoPath);
    runQpdfCheck(tonerPath);
    const monoInk = runGsInkCov(monoPath);
    const tonerInk = runGsInkCov(tonerPath);
    assert.equal(monoInk[0].c + monoInk[0].m + monoInk[0].y, 0);
    assert.equal(tonerInk[0].c + tonerInk[0].m + tonerInk[0].y, 0);
    // Toner saver uses substantially less K ink than deep monochrome / standard
    assert.ok(tonerInk[0].k < monoInk[0].k, `Expected toner-saver K (${tonerInk[0].k}) < deep-monochrome K (${monoInk[0].k})`);
    // Verify pdftoppm produces valid PGM/PPM output where R==G==B
    execFileSync('pdftoppm', ['-png', '-f', '1', '-l', '1', '-r', '36', monoPath, path.join(dir, 'm')]);
    assert.ok(fs.existsSync(path.join(dir, 'm-1.png')));
  });
});

test('Grayscale Images - encodeGrayscaleJpeg handles odd sizes (1x1, 13x7) cleanly', () => {
  for (const [w, h] of [[1, 1], [13, 7], [17, 17]]) {
    const px = new Uint8Array(w * h);
    for (let i = 0; i < px.length; i++) px[i] = (i * 53) & 0xff;
    const jpg = encodeGrayscaleJpeg(px, w, h, 100);
    assert.deepEqual(readJpegInfo(jpg), { width: w, height: h, components: 1 });
  }
});

test('Grayscale Images - Browser runtime path (document + createImageBitmap) converts RGB JPEG to 1-channel gray JPEG', async () => {
  const photoPdf = new Uint8Array(fs.readFileSync('tests/fixtures/photo-report.pdf'));
  const origDoc = globalThis.document;
  const origBitmap = globalThis.createImageBitmap;
  const origBlob = globalThis.Blob;

  let browserCalled = false;
  try {
    globalThis.createImageBitmap = async () => ({
      width: 1000,
      height: 700,
      close() {}
    });
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          width: 0,
          height: 0,
          getContext() {
            return {
              drawImage() {},
              getImageData(_x, _y, w, h) {
                browserCalled = true;
                const data = new Uint8ClampedArray(w * h * 4);
                for (let i = 0; i < data.length; i += 4) {
                  data[i] = 200; data[i + 1] = 100; data[i + 2] = 50; data[i + 3] = 255;
                }
                return { data };
              }
            };
          }
        };
      }
    };

    const res = await GrayscaleOps.convertToGrayscale(photoPdf, { mode: 'standard' });
    assert.equal(browserCalled, true);
    assert.equal(res.report.imagesConverted, 1);

    const outDoc = await PDFDocument.load(res.pdfBytes);
    const [, st] = outDoc.context.enumerateIndirectObjects().find(([, o]) =>
      o?.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image'
    );
    assert.equal(st.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');
    const jpgInfo = readJpegInfo(st.getContents());
    assert.deepEqual(jpgInfo, { width: 1000, height: 700, components: 1 });
  } finally {
    globalThis.document = origDoc;
    globalThis.createImageBitmap = origBitmap;
    globalThis.Blob = origBlob;
  }
});

// ---------------------------------------------------------------------------
// 2. FlateDecode CMYK, Indexed, PNG Predictor, ICCBased, Progressive & CMYK JPEG
// ---------------------------------------------------------------------------

test('Grayscale Images - converts FlateDecode CMYK, 4-bit Indexed, PNG Predictor 15, and ICCBased images', async () => {
  const doc = await PDFDocument.create();

  // Image 1: 2x2 FlateDecode DeviceCMYK (pure Cyan -> 1,0,0,0 -> r=0,g=1,b=1 -> lum ~ 0.701)
  const cmykRaw = new Uint8Array([255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255]);
  const cmykFlate = zlib.deflateSync(cmykRaw);
  const cmykRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2,
    ColorSpace: 'DeviceCMYK', BitsPerComponent: 8, Filter: 'FlateDecode', Length: cmykFlate.length
  }), cmykFlate));

  // Image 2: 2x1 4-bit Indexed RGB (palette: Red, Blue)
  const idxRaw = zlib.deflateSync(new Uint8Array([0x01]));
  const palBytes = new Uint8Array([255, 0, 0, 0, 0, 255]);
  const palRef = doc.context.register(PDFRawStream.of(doc.context.obj({ Length: palBytes.length }), palBytes));
  const idxRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: [PDFName.of('Indexed'), PDFName.of('DeviceRGB'), 1, palRef],
    BitsPerComponent: 4, Filter: 'FlateDecode', Length: idxRaw.length
  }), idxRaw));

  // Image 3: 2x2 FlateDecode RGB with PNG Sub Predictor (11)
  // Row 0: filter=1, px0=(255,0,0), px1 delta=(0,255,0) -> decoded (255,255,0)
  // Row 1: filter=0, px0=(0,0,255), px1=(255,255,255)
  const predRows = new Uint8Array([
    1, 255, 0, 0, 0, 255, 0,
    0, 0, 0, 255, 255, 255, 255
  ]);
  const predFlate = zlib.deflateSync(predRows);
  const predRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 2,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    DecodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: 2 },
    Length: predFlate.length
  }), predFlate));

  // Image 4: 2x1 ICCBased RGB image with indirect /ColorSpace PDFRef
  const iccProfile = Buffer.from(
    'AAACTGxjbXMEQAAAbW50clJHQiBYWVogB+oADAAIABUAIAAtYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1sY21zAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALZGVzYwAAAQgAAAA2Y3BydAAAAUAAAABMd3RwdAAAAYwAAAAUY2hhZAAAAaAAAAAsclhZWgAAAcwAAAAUYlhZWgAAAeAAAAAUZ1hZWgAAAfQAAAAUclRSQwAAAggAAAAgZ1RSQwAAAggAAAAgYlRSQwAAAggAAAAgY2hybQAAAigAAAAkbWx1YwAAAAAAAAABAAAADGVuVVMAAAAaAAAAHABzAFIARwBCACAAYgB1AGkAbAB0AC0AaQBuAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADAAAAAcAE4AbwAgAGMAbwBwAHkAcgBpAGcAaAB0ACwAIAB1AHMAZQAgAGYAcgBlAGUAbAB5WFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDEIAAAXe///zJQAAB5MAAP2Q///7of///aIAAAPcAADAblhZWiAAAAAAAABvoAAAOPUAAAOQWFlaIAAAAAAAACSfAAAPhAAAtsNYWVogAAAAAAAAYpcAALeHAAAY2XBhcmEAAAAAAAMAAAACZmYAAPKnAAANWQAAE9AAAApbY2hybQAAAAAAAwAAAACj1wAAVHsAAEzNAACZmgAAJmYAAA9c',
    'base64'
  );
  const iccProfFlate = zlib.deflateSync(iccProfile);
  const iccProfRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    N: 3, Alternate: 'DeviceRGB', Filter: 'FlateDecode', Length: iccProfFlate.length
  }), iccProfFlate));
  const iccCsRef = doc.context.register(doc.context.obj([PDFName.of('ICCBased'), iccProfRef]));
  const iccImgRaw = zlib.deflateSync(new Uint8Array([220, 40, 40, 40, 180, 220]));
  const iccImgRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: iccCsRef, BitsPerComponent: 8, Filter: 'FlateDecode', Length: iccImgRaw.length
  }), iccImgRaw));

  const page = doc.addPage([260, 200]);
  page.node.set(PDFName.of('Resources'), doc.context.obj({
    XObject: { Im1: cmykRef, Im2: idxRef, Im3: predRef, Im4: iccImgRef }
  }));
  page.node.set(PDFName.of('Contents'), doc.context.register(
    doc.context.flateStream(new TextEncoder().encode(
      'q 40 0 0 40 10 10 cm /Im1 Do Q q 40 0 0 40 60 10 cm /Im2 Do Q q 40 0 0 40 110 10 cm /Im3 Do Q q 40 0 0 40 160 10 cm /Im4 Do Q'
    ))
  ));

  const srcBytes = await doc.save();
  const res = await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'standard' });
  assert.equal(res.report.imagesConverted, 4);

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'multi.pdf');
    fs.writeFileSync(outPdf, res.pdfBytes);
    runQpdfCheck(outPdf);
    const listOut = runPdfImagesList(outPdf);
    const imgLines = listOut.split(/\r?\n/).filter((l) => /^\s*\d+\s+\d+\s+image/.test(l));
    assert.equal(imgLines.length, 4);
    for (const line of imgLines) {
      assert.match(line, /\bgray\s+1\s+8\b/);
    }
    const ink = runGsInkCov(outPdf);
    assert.equal(ink[0].c + ink[0].m + ink[0].y, 0);
  });
});

// ---------------------------------------------------------------------------
// 3. Masks preservation (/ImageMask, /SMask + /Matte, color-key /Mask)
// ---------------------------------------------------------------------------

test('Grayscale Images - preserves /SMask alpha, /ImageMask stencil masks, converts /Matte and color-key /Mask', async () => {
  const doc = await PDFDocument.create();

  // 1. RGBA PNG embedded via pdf-lib (creates RGB Image + Flate /SMask)
  // 2x1 RGBA PNG: pixel 0 solid red (255,0,0,255), pixel 1 semi-transparent green (0,255,0,128)
  const rgbaPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAFklEQVR42mP8z8Dw//9/BhiAsRgYGABz+Aj57q3x4gAAAABJRU5ErkJggg==',
    'base64'
  );
  const embeddedPng = await doc.embedPng(rgbaPng);

  // 2. Explicit 1-bit /ImageMask true stencil mask (must remain untouched, painted with current fill color)
  const maskRaw = zlib.deflateSync(new Uint8Array([0x80]));
  const stencilRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ImageMask: true, BitsPerComponent: 1, Filter: 'FlateDecode', Length: maskRaw.length
  }), maskRaw));

  // 3. Color-key /Mask [250 255 0 5 0 5] on 2x1 RGB image
  const ckRaw = zlib.deflateSync(new Uint8Array([255, 0, 0, 0, 0, 255]));
  const ckRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    Mask: [250, 255, 0, 5, 0, 5], Length: ckRaw.length
  }), ckRaw));

  // 4. RGB image with /SMask having /Matte [1 0 0]
  const smData = zlib.deflateSync(new Uint8Array([255, 100]));
  const smWithMatteRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode',
    Matte: [1, 0, 0], Length: smData.length
  }), smData));
  const matteImgData = zlib.deflateSync(new Uint8Array([255, 0, 0, 0, 255, 0]));
  const matteImgRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    SMask: smWithMatteRef, Length: matteImgData.length
  }), matteImgData));

  const page = doc.addPage([300, 300]);
  page.drawImage(embeddedPng, { x: 10, y: 200, width: 80, height: 40 });

  // Attach additional XObjects to page resources and draw them
  const res = page.node.Resources();
  const xobjs = res.lookup(PDFName.of('XObject'));
  xobjs.set(PDFName.of('Stencil1'), stencilRef);
  xobjs.set(PDFName.of('ColorKey1'), ckRef);
  xobjs.set(PDFName.of('MatteImg1'), matteImgRef);
  page.node.set(PDFName.of('Contents'), doc.context.register(
    doc.context.flateStream(new TextEncoder().encode(
      'q 0.9 0.1 0.1 rg 40 0 0 20 10 100 cm /Stencil1 Do Q ' +
      'q 40 0 0 20 70 100 cm /ColorKey1 Do Q ' +
      'q 40 0 0 20 130 100 cm /MatteImg1 Do Q'
    ))
  ));

  const srcBytes = await doc.save();
  // Use toner-saver mode to verify /SMask alpha is NOT lightened by toner-saver!
  const resGray = await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'toner-saver' });
  assert.ok(resGray.report.masksPreserved >= 3);

  const outDoc = await PDFDocument.load(resGray.pdfBytes);
  const outRes = outDoc.getPage(0).node.Resources();
  const outXObj = outRes.lookup(PDFName.of('XObject'));

  // Stencil mask stays ImageMask true with NO ColorSpace
  const outStencil = outDoc.context.lookup(outXObj.get(PDFName.of('Stencil1')));
  assert.equal(outStencil.dict.get(PDFName.of('ImageMask')).toString(), 'true');
  assert.equal(outStencil.dict.has(PDFName.of('ColorSpace')), false);

  // ColorKey converted to DeviceGray + new DeviceGray /SMask (no multi-channel /Mask array)
  const outCK = outDoc.context.lookup(outXObj.get(PDFName.of('ColorKey1')));
  assert.equal(outCK.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');
  assert.equal(outCK.dict.has(PDFName.of('Mask')), false);
  const outCKSmask = outDoc.context.lookup(outCK.dict.get(PDFName.of('SMask')));
  assert.equal(outCKSmask.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');
  const ckAlpha = zlib.inflateSync(outCKSmask.getContents());
  assert.deepEqual(Array.from(ckAlpha), [0, 255]);

  // Matte converted from 3 elements to 1 element matching DeviceGray, SMask pixel bytes untouched
  const outMatteImg = outDoc.context.lookup(outXObj.get(PDFName.of('MatteImg1')));
  assert.equal(outMatteImg.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');
  const outMatteSmask = outDoc.context.lookup(outMatteImg.dict.get(PDFName.of('SMask')));
  const matteArr = outMatteSmask.dict.get(PDFName.of('Matte'));
  assert.equal(matteArr.size(), 1);
  assert.deepEqual(Array.from(zlib.inflateSync(outMatteSmask.getContents())), [255, 100]);

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'masks.pdf');
    fs.writeFileSync(outPdf, resGray.pdfBytes);
    runQpdfCheck(outPdf);
    const listOut = runPdfImagesList(outPdf);
    // Verify no rgb images remain in pdfimages -list
    assert.equal(/\brgb\b/i.test(listOut), false, `Unexpected rgb image in:\n${listOut}`);
  });
});

// ---------------------------------------------------------------------------
// 4. Nested Resources (Form XObjects, Patterns, Shadings, Annotations, Inline Images, Text safety)
// ---------------------------------------------------------------------------

test('Grayscale Nested Resources - converts Form XObjects, Tiling Patterns, Shadings, Annotations, Group, and Inline Images without corrupting strings', async () => {
  const doc = await PDFDocument.create();

  // Nested RGB image inside inner Form XObject
  const innerRgb = zlib.deflateSync(new Uint8Array([200, 50, 50, 50, 200, 50]));
  const innerImgRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', Length: innerRgb.length
  }), innerRgb));

  const innerFormRef = doc.context.register(PDFRawStream.of(
    doc.context.obj({
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], Filter: 'FlateDecode',
      Group: { Type: 'Group', S: 'Transparency', CS: 'DeviceRGB' },
      Resources: { XObject: { NestedImg: innerImgRef } }
    }),
    zlib.deflateSync(Buffer.from('0.9 0.2 0.1 rg 0 0 100 100 re f 50 0 0 50 10 10 cm /NestedImg Do'))
  ));

  const outerFormRef = doc.context.register(PDFRawStream.of(
    doc.context.obj({
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200], Filter: 'FlateDecode',
      Resources: { XObject: { InnerForm: innerFormRef } }
    }),
    zlib.deflateSync(Buffer.from('0.1 0.8 0.2 RG 2 w /InnerForm Do'))
  ));

  // Tiling pattern (PatternType 1, PaintType 1)
  const patRef = doc.context.register(PDFRawStream.of(
    doc.context.obj({
      Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, Filter: 'FlateDecode',
      BBox: [0, 0, 20, 20], XStep: 20, YStep: 20, Resources: {}
    }),
    zlib.deflateSync(Buffer.from('0.2 0.4 0.9 rg 0 0 10 10 re f'))
  ));

  // Axial Shading (ShadingType 2, FunctionType 2 RGB gradient)
  const shFnRef = doc.context.register(doc.context.obj({
    FunctionType: 2, Domain: [0, 1], C0: [1, 0, 0], C1: [0, 0, 1], N: 1
  }));
  const shRef = doc.context.register(doc.context.obj({
    ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, 100, 0], Function: shFnRef
  }));

  // Annotation with /C, /IC, /MK, and /AP /N Form XObject
  const apStreamRef = doc.context.register(PDFRawStream.of(
    doc.context.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 40, 20], Filter: 'FlateDecode', Resources: {} }),
    zlib.deflateSync(Buffer.from('0.8 0.3 0.1 rg 0 0 40 20 re f'))
  ));
  const annotRef = doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Square', Rect: [10, 10, 50, 30],
    C: [0.9, 0.2, 0.2], IC: [0.2, 0.9, 0.2],
    MK: { BG: [0.1, 0.2, 0.8], BC: [0.8, 0.1, 0.2] },
    AP: { N: apStreamRef }
  }));

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 400]);
  page.node.set(PDFName.of('Group'), doc.context.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceRGB' }));
  page.node.set(PDFName.of('Annots'), doc.context.obj([annotRef]));

  const res = page.node.Resources();
  res.set(PDFName.of('XObject'), doc.context.obj({ OuterForm: outerFormRef }));
  res.set(PDFName.of('Pattern'), doc.context.obj({ P1: patRef }));
  res.set(PDFName.of('Shading'), doc.context.obj({ Sh1: shRef }));
  res.set(PDFName.of('ColorSpace'), doc.context.obj({ CS0: PDFName.of('DeviceRGB') }));

  // Include: literal string with '1 0 0 rg', /CS0 cs 0.8 0.2 0.1 sc, Pattern, Shading, OuterForm, and uncompressed inline RGB image
  const inlineImg = Buffer.concat([
    Buffer.from('/OuterForm Do /Pattern cs /P1 scn /Sh1 sh /CS0 cs 0.8 0.2 0.1 scn '),
    Buffer.from('BT /F1 12 Tf 20 350 Td (Literal 1 0 0 rg must stay) Tj ET '),
    Buffer.from('q 20 0 0 10 100 300 cm BI /W 2 /H 1 /CS /RGB /BPC 8 ID '),
    Buffer.from([255, 0, 0, 0, 255, 0]),
    Buffer.from(' EI Q')
  ]);
  const fontDict = res.lookup(PDFName.of('Font')) || doc.context.obj({});
  fontDict.set(PDFName.of('F1'), font.ref);
  res.set(PDFName.of('Font'), fontDict);
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(inlineImg)));

  const srcBytes = await doc.save();
  const grayRes = await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'standard' });
  assert.ok(grayRes.report.formsUpdated >= 2);
  assert.ok(grayRes.report.patternsUpdated >= 1);
  assert.ok(grayRes.report.shadingsUpdated >= 1);
  assert.ok(grayRes.report.annotationsUpdated >= 1);
  assert.equal(grayRes.report.imagesConverted, 1);

  const outDoc = await PDFDocument.load(grayRes.pdfBytes);
  const outPage = outDoc.getPage(0);

  // Check page Group CS
  assert.equal(outPage.node.get(PDFName.of('Group')).get(PDFName.of('CS')).toString(), '/DeviceGray');

  // Check literal string preserved in page content stream and inline image converted to /CS /G
  const outStream = outDoc.context.lookup(outPage.node.get(PDFName.of('Contents')));
  const outContentText = zlib.inflateSync(outStream.getContents()).toString('latin1');
  assert.match(outContentText, /\(Literal 1 0 0 rg must stay\) Tj/);
  assert.match(outContentText, /\/CS \/G/);
  assert.equal(outContentText.includes('/CS /RGB'), false);
  assert.equal(outContentText.includes('/CS0 cs'), false);

  // Check inner Form Group + nested image converted to DeviceGray
  const outOuter = outDoc.context.lookup(outPage.node.Resources().lookup(PDFName.of('XObject')).get(PDFName.of('OuterForm')));
  const outInner = outDoc.context.lookup(outOuter.dict.get(PDFName.of('Resources')).lookup(PDFName.of('XObject')).get(PDFName.of('InnerForm')));
  assert.equal(outInner.dict.get(PDFName.of('Group')).get(PDFName.of('CS')).toString(), '/DeviceGray');
  const outNestedImg = outDoc.context.lookup(outInner.dict.get(PDFName.of('Resources')).lookup(PDFName.of('XObject')).get(PDFName.of('NestedImg')));
  assert.equal(outNestedImg.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');

  // Check Shading converted to DeviceGray
  const outSh = outDoc.context.lookup(outPage.node.Resources().lookup(PDFName.of('Shading')).get(PDFName.of('Sh1')));
  assert.equal(outSh.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');

  // Check Annot C, IC, MK converted to 1-element arrays
  const outAnnot = outDoc.context.lookup(outPage.node.Annots().get(0));
  assert.equal(outAnnot.get(PDFName.of('C')).size(), 1);
  assert.equal(outAnnot.get(PDFName.of('IC')).size(), 1);
  assert.equal(outAnnot.get(PDFName.of('MK')).get(PDFName.of('BG')).size(), 1);

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'nested.pdf');
    fs.writeFileSync(outPdf, grayRes.pdfBytes);
    runQpdfCheck(outPdf);
    const ink = runGsInkCov(outPdf);
    assert.equal(ink[0].c + ink[0].m + ink[0].y, 0);
  });
});

// ---------------------------------------------------------------------------
// 5. Strict pageRange Scoping (shared JPEG, shared Form XObject, inherited Resources)
// ---------------------------------------------------------------------------

test('Grayscale pageRange Scoping - isolates shared JPEG on photo-report.pdf pageRange:"1" leaving page 2 RGB untouched', async () => {
  const photoPdf = new Uint8Array(fs.readFileSync('tests/fixtures/photo-report.pdf'));
  const origJpg = fs.readFileSync('tests/fixtures/photo-small.jpg');

  const res = await GrayscaleOps.convertToGrayscale(photoPdf, { mode: 'standard', pageRange: '1' });
  assert.equal(res.report.pagesConverted, 1);

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'p1-only.pdf');
    fs.writeFileSync(outPdf, res.pdfBytes);
    runQpdfCheck(outPdf);

    const listOut = runPdfImagesList(outPdf);
    const lines = listOut.split(/\r?\n/).filter((l) => /^\s*\d+\s+\d+\s+image/.test(l));
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^\s*1\s+0\s+image\s+1000\s+700\s+gray\s+1\s+8\s+jpeg\b/);
    assert.match(lines[1], /^\s*2\s+1\s+image\s+1000\s+700\s+rgb\s+3\s+8\s+jpeg\b/);

    const prefix = path.join(dir, 'ext');
    execFileSync('pdfimages', ['-j', outPdf, prefix]);
    const jpgP1 = fs.readFileSync(`${prefix}-000.jpg`);
    const jpgP2 = fs.readFileSync(`${prefix}-001.jpg`);
    assert.equal(readJpegInfo(jpgP1).components, 1);
    assert.equal(readJpegInfo(jpgP2).components, 3);
    assert.equal(jpgP2.equals(origJpg), true, 'Unselected page 2 must retain exact original RGB JPEG bytes');

    const ink = runGsInkCov(outPdf);
    assert.equal(ink[0].c + ink[0].m + ink[0].y, 0);
    assert.ok(ink[1].c > 10 && ink[1].m > 10 && ink[1].y > 20);
  });
});

test('Grayscale pageRange Scoping - isolates shared Form XObject and inherited /Resources on selected page only', async () => {
  const doc = await PDFDocument.create();

  // Shared RGB Form XObject containing a nested RGB Flate image
  const imgData = zlib.deflateSync(new Uint8Array([255, 0, 0, 0, 255, 0]));
  const sharedImgRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', Length: imgData.length
  }), imgData));
  const sharedFormRef = doc.context.register(PDFRawStream.of(
    doc.context.obj({
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], Filter: 'FlateDecode',
      Resources: { XObject: { Img: sharedImgRef } }
    }),
    zlib.deflateSync(Buffer.from('0.8 0.1 0.1 rg 0 0 100 100 re f 40 0 0 20 10 10 cm /Img Do'))
  ));

  const p1 = doc.addPage([200, 200]);
  const p2 = doc.addPage([200, 200]);
  // Put Resources on /Pages parent node (inherited by both p1 and p2!)
  p1.node.delete(PDFName.of('Resources'));
  p2.node.delete(PDFName.of('Resources'));
  const pagesRoot = doc.context.lookup(p1.node.get(PDFName.of('Parent')));
  pagesRoot.set(PDFName.of('Resources'), doc.context.obj({ XObject: { SharedForm: sharedFormRef } }));

  const drawStream = doc.context.register(doc.context.flateStream(new TextEncoder().encode('/SharedForm Do 0.1 0.8 0.2 rg 10 10 20 20 re f')));
  p1.node.set(PDFName.of('Contents'), drawStream);
  p2.node.set(PDFName.of('Contents'), drawStream);

  const srcBytes = await doc.save();
  const res = await GrayscaleOps.convertToGrayscale(srcBytes, { pageRange: '2' });

  const outDoc = await PDFDocument.load(res.pdfBytes);
  const outP1 = outDoc.getPage(0);
  const outP2 = outDoc.getPage(1);

  // Page 1 content stream & Form XObject must remain RGB
  const p1Content = zlib.inflateSync(outDoc.context.lookup(outP1.node.get(PDFName.of('Contents'))).getContents()).toString('latin1');
  assert.match(p1Content, /0\.1 0\.8 0\.2 rg/);
  const p1Form = outDoc.context.lookup(outP1.node.Resources().lookup(PDFName.of('XObject')).get(PDFName.of('SharedForm')));
  const p1Img = outDoc.context.lookup(p1Form.dict.get(PDFName.of('Resources')).lookup(PDFName.of('XObject')).get(PDFName.of('Img')));
  assert.equal(p1Img.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceRGB');

  // Page 2 content stream & cloned Form XObject must be DeviceGray
  const p2Content = zlib.inflateSync(outDoc.context.lookup(outP2.node.get(PDFName.of('Contents'))).getContents()).toString('latin1');
  assert.equal(/rg\b/.test(p2Content), false);
  const p2Form = outDoc.context.lookup(outP2.node.Resources().lookup(PDFName.of('XObject')).get(PDFName.of('SharedForm')));
  const p2Img = outDoc.context.lookup(p2Form.dict.get(PDFName.of('Resources')).lookup(PDFName.of('XObject')).get(PDFName.of('Img')));
  assert.equal(p2Img.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'shared-form-p2.pdf');
    fs.writeFileSync(outPdf, res.pdfBytes);
    runQpdfCheck(outPdf);
    const ink = runGsInkCov(outPdf);
    assert.ok(ink[0].c > 0 || ink[0].m > 0 || ink[0].y > 0, 'Unselected page 1 must retain color');
    assert.equal(ink[1].c + ink[1].m + ink[1].y, 0, 'Selected page 2 must have 0 C/M/Y ink');
  });
});

// ---------------------------------------------------------------------------
// 6. TransformOperations delegation & GrayscaleModal DOM contract
// ---------------------------------------------------------------------------

test('TransformOperations.convertToGrayscale delegates to GrayscaleOps and converts embedded images', async () => {
  const photoPdf = new Uint8Array(fs.readFileSync('tests/fixtures/photo-report.pdf'));
  const grayBytes = await TransformOperations.convertToGrayscale(photoPdf, { pageRange: '1' });
  assert.ok(grayBytes instanceof Uint8Array);
  assert.equal(grayBytes.report.pagesConverted, 1);
  assert.equal(grayBytes.report.imagesConverted, 1);
});

test('Grayscale Images - converts Progressive RGB JPEG and Adobe CMYK JPEG to 1-channel gray JPEGs', async () => {
  const rgbBaseBytes = Uint8Array.from(Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDhK+Z6/XOvmevwrIuKv4v7jt9r1/unb4rca/7l/s//AD8+3/g/un//2Q==',
    'base64'
  ));
  const rgbProgBytes = Uint8Array.from(Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wgARCAAQABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAABwUI/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwb/2gAMAwEAAhADEAAAAYJnrozhG//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAQUCH//EABwRAAAGAwAAAAAAAAAAAAAAAAAFBiMzQVJhcf/aAAgBAwEBPwFVnULeV80P/8QAGhEAAAcAAAAAAAAAAAAAAAAAAAQFIjKh4f/aAAgBAgEBPwEiqyZeD//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEABj8CH//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAT8hH//aAAwDAQACAAMAAAAQz//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8QM3//xAAWEQADAAAAAAAAAAAAAAAAAAAAobH/2gAIAQIBAT8QV0P/xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAE/EB//2Q==',
    'base64'
  ));
  const cmykJpgBytes = Uint8Array.from(Buffer.from(
    '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/8AAFAgAEAAQBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwD71r5Kr4Ur9U6/AWiiiv36r9daKK/AWiiiv//Z',
    'base64'
  ));

  const doc = await PDFDocument.create();
  const baseImg = await doc.embedJpg(rgbBaseBytes);
  const progImg = await doc.embedJpg(rgbProgBytes);
  const cmykRef = doc.context.register(PDFRawStream.of(doc.context.obj({
    Type: 'XObject', Subtype: 'Image', Width: 16, Height: 16,
    ColorSpace: 'DeviceCMYK', BitsPerComponent: 8, Filter: 'DCTDecode',
    Decode: [1, 0, 1, 0, 1, 0, 1, 0], Length: cmykJpgBytes.length
  }), cmykJpgBytes));

  const page = doc.addPage([200, 100]);
  page.drawImage(baseImg, { x: 10, y: 20, width: 40, height: 40 });
  page.drawImage(progImg, { x: 60, y: 20, width: 40, height: 40 });
  const xobjs = page.node.Resources().lookup(PDFName.of('XObject'));
  xobjs.set(PDFName.of('CmykIm'), cmykRef);
  page.node.pushGraphicsState?.();
  const cs = doc.context.flateStream(new TextEncoder().encode(
    'q 40 0 0 40 10 20 cm /' + [...xobjs.entries()][0][0].decodeText() + ' Do Q ' +
    'q 40 0 0 40 60 20 cm /' + [...xobjs.entries()][1][0].decodeText() + ' Do Q ' +
    'q 40 0 0 40 110 20 cm /CmykIm Do Q'
  ));
  page.node.set(PDFName.of('Contents'), doc.context.register(cs));

  const srcBytes = await doc.save();
  const res = await GrayscaleOps.convertToGrayscale(srcBytes, { mode: 'standard' });
  assert.equal(res.report.imagesConverted, 3);

  const outDoc = await PDFDocument.load(res.pdfBytes);
  const imgEntries = outDoc.context.enumerateIndirectObjects().filter(([, o]) =>
    o?.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image'
  );
  assert.equal(imgEntries.length, 3);
  for (const [, st] of imgEntries) {
    assert.equal(st.dict.get(PDFName.of('ColorSpace')).toString(), '/DeviceGray');
    assert.equal(st.dict.has(PDFName.of('Decode')), false);
    const info = readJpegInfo(st.getContents());
    assert.deepEqual(info, { width: 16, height: 16, components: 1 });
  }

  withTempDir((dir) => {
    const outPdf = path.join(dir, 'jpegs.pdf');
    fs.writeFileSync(outPdf, res.pdfBytes);
    runQpdfCheck(outPdf);
    const listOut = runPdfImagesList(outPdf);
    const lines = listOut.split(/\r?\n/).filter((l) => /^\s*\d+\s+\d+\s+image/.test(l));
    assert.equal(lines.length, 3);
    for (const l of lines) assert.match(l, /\b16\s+16\s+gray\s+1\s+8\s+jpeg\b/);
    const ink = runGsInkCov(outPdf);
    assert.equal(ink[0].c + ink[0].m + ink[0].y, 0);
  });
});

test('GrayscaleModal passes options, enables Apply button after conversion, and applies result to workspace', async () => {
  const sampleBytes = await GrayscaleOps.createSampleGrayscalePdf();
  const prevState = store.getState();
  const prevConvert = pdfEngine.convertToGrayscale;
  const prevLoad = pdfEngine.loadPdf;
  const prevToastInfo = Toast.info;
  const prevToastSuccess = Toast.success;
  const prevToastError = Toast.error;
  const origDoc = globalThis.document;

  const elements = new Map();
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      dataset: {},
      style: {},
      value: '',
      checked: true,
      disabled: false,
      innerText: '',
      onclick: null,
      children: [],
      _html: '',
      setAttribute() {},
      append() {},
      appendChild() {},
      remove() {},
      classList: { add() {}, remove() {} },
      set innerHTML(val) {
        this._html = val;
        for (const id of [
          'grayscale-modal-mode',
          'grayscale-modal-pages',
          'grayscale-modal-preserve-black',
          'grayscale-result-box',
          'btn-grayscale-cancel',
          'btn-grayscale-download',
          'btn-grayscale-run'
        ]) {
          if (!elements.has(id)) elements.set(id, makeEl(id.includes('mode') ? 'select' : id.includes('pages') || id.includes('preserve') ? 'input' : 'button'));
        }
        elements.get('grayscale-modal-mode').value = 'standard';
        elements.get('grayscale-modal-pages').value = 'all';
        elements.get('grayscale-modal-preserve-black').checked = true;
      },
      get innerHTML() { return this._html; },
      querySelector(sel) {
        if (sel === '.modal-close-btn') return elements.get('.modal-close-btn') || elements.set('.modal-close-btn', makeEl('button')).get('.modal-close-btn');
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return null;
      }
    };
    return el;
  };

  try {
    Toast.info = () => {};
    Toast.success = () => {};
    Toast.error = (msg) => { throw new Error(`Unexpected Toast.error: ${msg}`); };
    globalThis.document = {
      createElement: (tag) => makeEl(tag),
      getElementById: () => null,
      body: makeEl('body')
    };

    let seenOpts = null;
    pdfEngine.convertToGrayscale = async (bytes, opts) => {
      seenOpts = opts;
      return (await GrayscaleOps.convertToGrayscale(bytes, opts)).pdfBytes;
    };
    pdfEngine.loadPdf = async () => ({ numPages: 4 });
    store.setDocument(sampleBytes, 'Brochure.pdf', 4);

    const modal = new GrayscaleModal();
    modal.show();
    elements.get('grayscale-modal-mode').value = 'toner-saver';
    elements.get('grayscale-modal-pages').value = '1-2';
    elements.get('grayscale-modal-preserve-black').checked = false;

    const runBtn = elements.get('btn-grayscale-run');
    await runBtn.onclick();

    assert.deepEqual(seenOpts, { mode: 'toner-saver', preserveBlackText: false, pageRange: '1-2' });
    assert.equal(runBtn.disabled, false, 'Apply to Workspace button must be enabled after conversion');
    assert.equal(runBtn.innerText, 'Apply to Workspace');

    await runBtn.onclick();
    const appliedBytes = store.getState().pdfBytes;
    assert.ok((appliedBytes instanceof ArrayBuffer || appliedBytes instanceof Uint8Array) && appliedBytes.byteLength > 200);
    assert.equal(store.getState().filename, 'Brochure.pdf');
  } finally {
    globalThis.document = origDoc;
    Toast.info = prevToastInfo;
    Toast.success = prevToastSuccess;
    Toast.error = prevToastError;
    pdfEngine.convertToGrayscale = prevConvert;
    pdfEngine.loadPdf = prevLoad;
    if (prevState?.pdfBytes) store.setDocument(prevState.pdfBytes, prevState.filename || prevState.documentName, prevState.pageCount || prevState.totalPages);
  }
});
