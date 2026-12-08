/**
 * Regression Tests for BUG-053: OCR Reading Order, 3 Tr Invisibility, & Multilingual Support
 *
 * Verifies:
 * - Default `pdftotext` (without `-layout`) and `pdftotext -layout` extract lines in exact reading order
 *   without interleaving words across lines even with baseline jitter, descenders, and unsorted mock words.
 * - `pdfjs-dist` `getTextContent()` and `pdfEngine.extractDocumentText()` extract clean reading-order text.
 * - Multi-column reading order (header -> left column -> right column -> footer) and key-value table rows.
 * - True ISO 32000-1 `3 Tr` invisible text rendering mode (no visible ink rendered, no opacity GS bloat).
 * - Accented Western languages (spa/fra/deu/ita/por) and non-WinAnsi scripts (rus/chi_sim/jpn/ara),
 *   including >254 unique Unicode glyphs across multiple Type 3 /ToUnicode banks.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFArray } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfEngine } from '../src/core/pdf-engine.js';
import { ExtractionOcrOperations } from '../src/core/engine/extraction-ocr.js';

function withTempPdf(pdfBytes, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-ro-'));
  const pdfPath = path.join(dir, 'sample.pdf');
  try {
    fs.writeFileSync(pdfPath, pdfBytes);
    return fn(pdfPath, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function getPdfJsPageItems(pdfBytes, pageNum = 1) {
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes), isEvalSupported: false });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    return content.items.filter(it => typeof it.str === 'string' && it.str.length > 0);
  } finally {
    await task.destroy();
  }
}

async function createImageOnlyPdf(width = 600, height = 800) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([width, height]);
  // 1x1 white PNG simulating a scanned image page with no native text layer
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const img = await doc.embedPng(Buffer.from(pngBase64, 'base64'));
  page.drawImage(img, { x: 0, y: 0, width, height });
  return await doc.save();
}

describe('BUG-053: OCR Invisible Text Layer Reading Order & Multilingual Tests', () => {
  test('default pdftotext and -layout preserve exact line reading order despite baseline jitter and unsorted words', async () => {
    const rawBytes = await createImageOnlyPdf(600, 800);

    // Unsorted words with baseline/descender jitter and wider-than-1em word gaps
    // that previously caused Poppler default pdftotext to interleave words across lines.
    const scrambledWords = [
      { text: 'INV-2026-0042', bbox: { x0: 255, y0: 102, x1: 375, y1: 118 }, confidence: 97 },
      { text: 'today', bbox: { x0: 150, y0: 48, x1: 195, y1: 63 }, confidence: 96 },
      { text: 'Amount', bbox: { x0: 50, y0: 150, x1: 120, y1: 166 }, confidence: 95 },
      { text: 'Hello', bbox: { x0: 50, y0: 50, x1: 90, y1: 66 }, confidence: 98 },
      { text: '$4,730.00', bbox: { x0: 135, y0: 148, x1: 225, y1: 165 }, confidence: 99 },
      { text: 'Reference', bbox: { x0: 50, y0: 100, x1: 145, y1: 116 }, confidence: 95 },
      { text: 'page', bbox: { x0: 100, y0: 51, x1: 138, y1: 69 }, confidence: 94 }, // descenders p/g
      { text: 'number', bbox: { x0: 160, y0: 99, x1: 235, y1: 115 }, confidence: 96 },
      { text: 'line', bbox: { x0: 50, y0: 198, x1: 85, y1: 214 }, confidence: 94 },
      { text: 'verified', bbox: { x0: 145, y0: 201, x1: 210, y1: 217 }, confidence: 97 },
      { text: 'order', bbox: { x0: 95, y0: 199, x1: 135, y1: 215 }, confidence: 95 }
    ];

    const result = await pdfEngine.applyOcr(rawBytes, {
      language: 'eng',
      mockOcrResults: [{ pageIndex: 0, words: scrambledWords }]
    });

    const expectedLines = [
      'Hello page today',
      'Reference number INV-2026-0042',
      'Amount $4,730.00',
      'line order verified'
    ];

    // Check JS fullText reflects reading order when text wasn't explicitly supplied
    for (const expected of expectedLines) {
      assert(result.fullText.includes(expected), `fullText missing "${expected}"`);
    }

    // Verify qpdf --check, pdftotext (default without -layout), and pdftotext -layout
    withTempPdf(result.pdfBytes, (pdfPath) => {
      const qpdfCheck = execFileSync('/usr/bin/qpdf', ['--check', pdfPath], { encoding: 'utf8' });
      assert(qpdfCheck.includes('No syntax or stream encoding errors'));

      const defaultText = execFileSync('/usr/bin/pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
      const defaultLines = defaultText.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== '\f');
      assert.deepStrictEqual(defaultLines, expectedLines);

      const layoutText = execFileSync('/usr/bin/pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
      const layoutLines = layoutText.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== '\f');
      assert.deepStrictEqual(layoutLines, expectedLines);
    });

    // Verify pdfjs-dist getTextContent() order and copy/paste extractDocumentText()
    const items = await getPdfJsPageItems(result.pdfBytes, 1);
    assert.deepStrictEqual(items.map(i => i.str.trim()).filter(Boolean), expectedLines);

    const extracted = await pdfEngine.extractDocumentText(result.pdfBytes);
    assert.strictEqual(
      extracted.trim(),
      `--- Page 1 ---\n${expectedLines.join('\n')}`
    );
  });

  test('injects true ISO 32000-1 3 Tr invisible text mode with zero visible ink', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    const rawBytes = await doc.save();

    const result = await pdfEngine.applyOcr(rawBytes, {
      language: 'eng',
      mockOcrResults: [{
        pageIndex: 0,
        words: [{ text: 'INVISIBLE_TEXT_3TR', x: 30, y: 100, width: 140, height: 16 }]
      }]
    });

    const outDoc = await PDFDocument.load(result.pdfBytes);
    const page = outDoc.getPage(0);
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    let combinedStream = '';
    for (const ref of refs) {
      let bytes = outDoc.context.lookup(ref).contents;
      try { bytes = zlib.inflateSync(bytes); } catch {}
      combinedStream += Buffer.from(bytes).toString('latin1') + '\n';
    }

    assert(/\b3\s+Tr\b/.test(combinedStream), 'Content stream must emit 3 Tr rendering mode');
    assert(!/\/GS-\d+\s+gs/.test(combinedStream), 'Should not emit opacity 0.001 ExtGState bloat');

    // Confirm rasterized page via Ghostscript remains 100% pure white (pixel intensity 255)
    if (fs.existsSync('/usr/bin/gs')) {
      withTempPdf(result.pdfBytes, (pdfPath, dir) => {
        const pgmPath = path.join(dir, 'page.pgm');
        execFileSync('/usr/bin/gs', [
          '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pgmraw', '-r72',
          `-sOutputFile=${pgmPath}`, pdfPath
        ]);
        const pgm = fs.readFileSync(pgmPath);
        const match = pgm.slice(0, 160).toString('latin1').match(/^P5\n(?:#[^\n]*\n)?\d+ \d+\n\d+\n/);
        assert(match, 'Valid PGM header expected from Ghostscript');
        let minIntensity = 255;
        for (let i = match[0].length; i < pgm.length; i++) {
          if (pgm[i] < minIntensity) minIntensity = pgm[i];
        }
        assert.strictEqual(minIntensity, 255, '3 Tr text must render zero visible ink');
      });
    }

    // Still 100% extractable
    withTempPdf(result.pdfBytes, (pdfPath) => {
      const text = execFileSync('/usr/bin/pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
      assert(text.includes('INVISIBLE_TEXT_3TR'));
    });
  });

  test('orders two-column prose top-to-bottom per column between full-width header and footer', async () => {
    const rawBytes = await createImageOnlyPdf(600, 800);

    // Normal 15pt line spacing on 12pt font so Poppler coalesces columns into blocks too
    const words = [
      // Header (full width across gutter)
      { text: 'Financial', x: 180, y: 750, width: 80, height: 16 },
      { text: 'Overview', x: 268, y: 751, width: 85, height: 16 },
      // Right column (interleaved in array before left column)
      { text: 'Right', x: 330, y: 700, width: 35, height: 12 },
      { text: 'column', x: 371, y: 701, width: 48, height: 12 },
      { text: 'line', x: 425, y: 700, width: 25, height: 12 },
      { text: 'one', x: 456, y: 699, width: 25, height: 12 },
      { text: 'Right', x: 330, y: 685, width: 35, height: 12 },
      { text: 'column', x: 371, y: 685, width: 48, height: 12 },
      { text: 'line', x: 425, y: 686, width: 25, height: 12 },
      { text: 'two', x: 456, y: 684, width: 25, height: 12 },
      { text: 'Right', x: 330, y: 670, width: 35, height: 12 },
      { text: 'column', x: 371, y: 670, width: 48, height: 12 },
      { text: 'line', x: 425, y: 671, width: 25, height: 12 },
      { text: 'three', x: 456, y: 670, width: 35, height: 12 },
      // Left column
      { text: 'Left', x: 50, y: 702, width: 30, height: 12 },
      { text: 'column', x: 86, y: 701, width: 48, height: 12 },
      { text: 'line', x: 140, y: 702, width: 25, height: 12 },
      { text: 'one', x: 171, y: 703, width: 25, height: 12 },
      { text: 'Left', x: 50, y: 687, width: 30, height: 12 },
      { text: 'column', x: 86, y: 687, width: 48, height: 12 },
      { text: 'line', x: 140, y: 688, width: 25, height: 12 },
      { text: 'two', x: 171, y: 686, width: 25, height: 12 },
      { text: 'Left', x: 50, y: 672, width: 30, height: 12 },
      { text: 'column', x: 86, y: 673, width: 48, height: 12 },
      { text: 'line', x: 140, y: 672, width: 25, height: 12 },
      { text: 'three', x: 171, y: 672, width: 35, height: 12 },
      // Footer
      { text: 'Confidential', x: 220, y: 45, width: 75, height: 10 },
      { text: 'Report', x: 302, y: 45, width: 45, height: 10 }
    ];

    const result = await pdfEngine.applyOcr(rawBytes, {
      language: 'eng',
      mockOcrResults: [{ pageIndex: 0, words }]
    });

    const expectedOrder = [
      'Financial Overview',
      'Left column line one',
      'Left column line two',
      'Left column line three',
      'Right column line one',
      'Right column line two',
      'Right column line three',
      'Confidential Report'
    ];

    const items = await getPdfJsPageItems(result.pdfBytes, 1);
    assert.deepStrictEqual(items.map(i => i.str.trim()).filter(Boolean), expectedOrder);

    withTempPdf(result.pdfBytes, (pdfPath) => {
      const def = execFileSync('/usr/bin/pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
      const defLines = def.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== '\f');
      assert.deepStrictEqual(defLines, expectedOrder);

      const lay = execFileSync('/usr/bin/pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
      assert(lay.includes('Left column line one') && lay.includes('Right column line one'));
    });
  });

  test('keeps key-value table rows aligned row-by-row rather than splitting into columns', async () => {
    const rawBytes = await createImageOnlyPdf(600, 800);
    const words = [
      { text: '$10.00', x: 455, y: 680, width: 50, height: 12 },
      { text: 'Subtotal', x: 50, y: 700, width: 55, height: 12 },
      { text: '$100.00', x: 450, y: 699, width: 55, height: 12 },
      { text: 'amount', x: 112, y: 701, width: 50, height: 12 },
      { text: 'Tax', x: 50, y: 681, width: 25, height: 12 },
      { text: 'rate', x: 82, y: 680, width: 30, height: 12 }
    ];

    const result = await pdfEngine.applyOcr(rawBytes, {
      language: 'eng',
      mockOcrResults: [{ pageIndex: 0, words }]
    });

    const extracted = await pdfEngine.extractDocumentText(result.pdfBytes);
    const lines = extracted.split(/\r?\n/).filter(Boolean);
    assert(lines[1].includes('Subtotal amount') && lines[1].includes('$100.00'));
    assert(lines[2].includes('Tax rate') && lines[2].includes('$10.00'));

    withTempPdf(result.pdfBytes, (pdfPath) => {
      const lay = execFileSync('/usr/bin/pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
      const layLines = lay.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== '\f');
      assert.strictEqual(layLines.length, 2);
      assert(layLines[0].startsWith('Subtotal amount') && layLines[0].endsWith('$100.00'));
      assert(layLines[1].startsWith('Tax rate') && layLines[1].endsWith('$10.00'));
    });
  });

  test('preserves accented Western text and multilingual scripts (Cyrillic, CJK, Arabic, >254 glyphs)', async () => {
    const rawBytes = await createImageOnlyPdf(600, 800);

    // 280 distinct CJK characters to force >1 Type 3 font bank (OcrU0 + OcrU1)
    let cjkLong = '';
    for (let i = 0; i < 280; i++) cjkLong += String.fromCodePoint(0x4E00 + i);

    const words = [
      // Accented Latin (including NFD decomposed Cafe\u0301 -> NFC Café)
      { text: 'Cafe\u0301', x: 50, y: 740, width: 35, height: 12 },
      { text: 'résumé', x: 92, y: 741, width: 45, height: 12 },
      { text: 'Año', x: 144, y: 739, width: 25, height: 12 },
      { text: 'Straße', x: 176, y: 740, width: 40, height: 12 },
      { text: 'São', x: 222, y: 740, width: 25, height: 12 },
      { text: '€100', x: 254, y: 741, width: 32, height: 12 },
      // Extended Latin outside WinAnsi
      { text: 'Łódź', x: 50, y: 720, width: 35, height: 12 },
      { text: 'český', x: 92, y: 719, width: 40, height: 12 },
      // Cyrillic (rus)
      { text: 'Привет', x: 50, y: 700, width: 50, height: 12 },
      { text: 'мир', x: 108, y: 699, width: 30, height: 12 },
      // Japanese (jpn)
      { text: '日本語', x: 50, y: 680, width: 45, height: 12 },
      { text: 'テスト', x: 102, y: 681, width: 45, height: 12 },
      // Arabic (ara) - right-to-left physical placement
      { text: 'مرحبا', x: 120, y: 660, width: 45, height: 12 },
      { text: 'بكم', x: 75, y: 659, width: 35, height: 12 },
      // Multi-bank CJK (chi_sim)
      { text: cjkLong.slice(0, 140), x: 50, y: 635, width: 500, height: 10 },
      { text: cjkLong.slice(140, 280), x: 50, y: 615, width: 500, height: 10 }
    ];

    const result = await ExtractionOcrOperations.applyOcr(rawBytes, null, {
      language: 'chi_sim',
      mockOcrResults: [{ pageIndex: 0, words }]
    });

    withTempPdf(result.pdfBytes, (pdfPath) => {
      const qpdfOut = execFileSync('/usr/bin/qpdf', ['--check', pdfPath], { encoding: 'utf8' });
      assert(qpdfOut.includes('No syntax or stream encoding errors'));

      const def = execFileSync('/usr/bin/pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
      const defLines = def.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== '\f');
      assert.strictEqual(defLines[0], 'Café résumé Año Straße São €100');
      assert.strictEqual(defLines[1], 'Łódź český');
      assert.strictEqual(defLines[2], 'Привет мир');
      assert.strictEqual(defLines[3], '日本語 テスト');
      assert(defLines[4].includes('مرحبا بكم'), `Expected Arabic reading order, got: ${JSON.stringify(defLines[4])}`);
      assert.strictEqual(defLines[5], cjkLong.slice(0, 140));
      assert.strictEqual(defLines[6], cjkLong.slice(140, 280));

      const lay = execFileSync('/usr/bin/pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
      assert(lay.includes('Café résumé Año Straße São €100'));
      assert(lay.includes('Привет мир'));
      assert(lay.includes(cjkLong.slice(140, 280)));
    });

    const items = await getPdfJsPageItems(result.pdfBytes, 1);
    const pdfjsText = items.map(i => i.str).join('');
    for (const expected of [
      'Café résumé Año Straße São €100',
      'Łódź český',
      'Привет мир',
      '日本語 テスト',
      'مرحبا بكم',
      cjkLong.slice(0, 140),
      cjkLong.slice(140, 280)
    ]) {
      assert(pdfjsText.includes(expected), `pdfjs-dist output missing "${expected}"`);
    }

    const extracted = await pdfEngine.extractDocumentText(result.pdfBytes);
    assert(extracted.includes(cjkLong.slice(0, 140)), 'extractDocumentText should preserve first CJK line');
    assert(extracted.includes(cjkLong.slice(140, 280)), 'extractDocumentText should preserve second multi-bank CJK line');
  });

  test('scales imageWidth/imageHeight bbox coordinates accurately and isolates unpaired cm transforms', async () => {
    const rwBytes = fs.readFileSync(new URL('./fixtures/real-world.pdf', import.meta.url));
    const result = await pdfEngine.applyOcr(rwBytes, {
      pageRange: [1],
      language: 'eng',
      mockOcrResults: [{
        pageIndex: 0,
        imageWidth: 1190,
        imageHeight: 1684,
        words: [
          { text: 'SCALED_OK', bbox: { x0: 100, y0: 1500, x1: 300, y1: 1532 } }
        ]
      }]
    });

    withTempPdf(result.pdfBytes, (pdfPath) => {
      const qpdfOut = execFileSync('/usr/bin/qpdf', ['--check', pdfPath], { encoding: 'utf8' });
      assert(qpdfOut.includes('No syntax or stream encoding errors'));

      const def = execFileSync('/usr/bin/pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
      assert(def.includes('Quarterly Financial Report'));
      assert(def.includes('SCALED_OK'));
    });

    const items = await getPdfJsPageItems(result.pdfBytes, 1);
    const scaled = items.find(i => i.str.includes('SCALED_OK'));
    assert(scaled, 'SCALED_OK should appear in pdf.js text content');
    // x0=100 on 1190px -> ~50pt on 595pt A4 page
    assert(scaled.transform[4] >= 45 && scaled.transform[4] <= 55, `Expected x ~50, got ${scaled.transform[4]}`);
  });
});
