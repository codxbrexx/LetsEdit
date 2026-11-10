import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import '../src/core/engine/safe-text.js';
import { toSupportedText, getReplacedCharCount, resetReplacedCharCount } from '../src/core/engine/safe-text.js';
import { PageOperations } from '../src/core/engine/page-ops.js';

describe('safe text fallback for standard fonts', () => {
  test('drawText with unsupported symbols no longer throws and produces a valid PDF', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([400, 300]);
    page.drawText('Done ✓ → next ★ 日本語 😀 Привет', { x: 20, y: 200, size: 14, font });
    assert.ok(font.widthOfTextAtSize('✓ 日本語', 12) > 0);
    const bytes = await doc.save();
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  });

  test('supported text is never altered', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const text = 'Café résumé “quotes” €100 — dash • bullet … ½';
    assert.equal(toSupportedText(font, text), text);
  });

  test('accents are stripped, symbols approximated, unknown scripts become ?', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    resetReplacedCharCount();
    assert.equal(toSupportedText(font, 'Łódź'), 'Lódz'); // ó is native WinAnsi, Ł and ź are approximated
    assert.equal(toSupportedText(font, '✓ ok'), 'v ok');
    assert.equal(toSupportedText(font, 'a → b'), 'a -> b');
    assert.equal(toSupportedText(font, '日本'), '??');
    assert.equal(toSupportedText(font, 'zero​width'), 'zerowidth');
    assert.ok(getReplacedCharCount() >= 6);
  });

  test('HTML to PDF converts a document containing unsupported characters', async () => {
    const html = '<html><body><h1>Reporte ✓ 2026</h1><p>Next → step ★ 日本語 😀</p></body></html>';
    const bytes = await PageOperations.htmlToPdf(html, {});
    const out = bytes.pdfBytes || bytes;
    assert.ok((await PDFDocument.load(out)).getPageCount() >= 1);
  });
});
