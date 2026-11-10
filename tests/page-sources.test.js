import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { StateStore } from '../src/core/state-store.js';
import { PdfExporter } from '../src/core/engine/exporter.js';

async function threePagePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) doc.addPage([300, 300]).drawText(`ORIGINAL ${i}`, { x: 20, y: 200, size: 18, font });
  return doc.save();
}

describe('Page source model (duplicate / blank / undo)', () => {
  let store;
  beforeEach(() => {
    store = new StateStore();
    store.setDocument(new Uint8Array([1]).buffer, 'doc.pdf', 3);
  });

  test('original pages map to themselves; new pages start blank', () => {
    assert.strictEqual(store.getPageSource(2), 2);
    store.addBlankPage(0);
    const blank = store.getState().pageOrder[1];
    assert.strictEqual(blank, 4);
    assert.strictEqual(store.getPageSource(4), 0);
  });

  test('a duplicate points at the same original page, including duplicates of duplicates', () => {
    const d1 = store.duplicatePage(2);
    const d2 = store.duplicatePage(d1);
    assert.strictEqual(store.getPageSource(d1), 2);
    assert.strictEqual(store.getPageSource(d2), 2);
    assert.deepStrictEqual(store.getState().pageOrder, [1, 2, d1, d2, 3]);
  });

  test('duplicating a blank page stays blank', () => {
    store.addBlankPage();
    const blank = store.getState().pageCount;
    const copy = store.duplicatePage(blank);
    assert.strictEqual(store.getPageSource(copy), 0);
  });

  test('undo and redo restore page sources together with page order', () => {
    const d = store.duplicatePage(1);
    assert.strictEqual(store.getPageSource(d), 1);
    store.undo();
    assert.strictEqual(store.getState().pageCount, 3);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(store.getState().pageSources, d), false);
    store.redo();
    assert.strictEqual(store.getPageSource(d), 1);
  });

  test('setDocument resets page sources', () => {
    store.duplicatePage(1);
    store.setDocument(new Uint8Array([2]).buffer, 'other.pdf', 2);
    assert.deepStrictEqual(store.getState().pageSources, {});
    assert.strictEqual(store.getState().originalPageCount, 2);
  });

  test('export: duplicated pages carry the original content, blank pages are empty', async () => {
    const bytes = await threePagePdf();
    const dup = store.duplicatePage(2);
    store.addBlankPage(0);
    const out = await PdfExporter.exportPdf(bytes, store.getState());
    const result = await PDFDocument.load(out);
    // order: 1, blank, 2, dup-of-2, 3
    assert.strictEqual(result.getPageCount(), 5);
    const hexOf = (t) => Buffer.from(t, 'latin1').toString('hex').toUpperCase();
    const pageText = (i) => {
      const contents = result.getPage(i).node.Contents();
      const parts = contents && contents.asArray
        ? contents.asArray().map((r) => result.context.lookup(r))
        : [contents && contents.getContents ? contents : result.context.lookup(contents)];
      return parts.filter(Boolean)
        .map((st) => Buffer.from(require_inflate(st.getContents())).toString('latin1'))
        .join('\n').toUpperCase();
    };
    assert.ok(pageText(0).includes(hexOf('ORIGINAL 1')));
    assert.ok(pageText(2).includes(hexOf('ORIGINAL 2')));
    assert.ok(pageText(3).includes(hexOf('ORIGINAL 2')), 'duplicate page must keep the original content');
    assert.ok(pageText(4).includes(hexOf('ORIGINAL 3')));
    assert.ok(!pageText(1).includes('ORIGINAL'), 'blank page has no inherited content');
    void dup;
  });
});

import { inflateSync } from 'node:zlib';
function require_inflate(b) { try { return inflateSync(Buffer.from(b)); } catch { return Buffer.from(b); } }
