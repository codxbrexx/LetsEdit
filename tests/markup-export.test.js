import { test, describe } from 'node:test';
import assert from 'node:assert';
import { PDFDocument, PDFName } from 'pdf-lib';
import { StateStore } from '../src/core/state-store.js';
import { PdfExporter } from '../src/core/engine/exporter.js';
import { buildMarkupAnnotation } from '../src/core/canvas/text-markup.js';

async function exportWith(markupType) {
  const src = await PDFDocument.create();
  src.addPage([600, 800]);
  const bytes = await src.save();
  const store = new StateStore();
  store.setDocument(bytes.buffer, 'd.pdf', 1);
  const rects = [{ x: 100, y: 100, width: 200, height: 24 }, { x: 100, y: 130, width: 120, height: 24 }];
  store.addAnnotation(1, buildMarkupAnnotation({ id: `m-${markupType}`, markupType, color: '#ffe14d', rects, text: 'hello world', wrapW: 600, wrapH: 800, opacity: markupType === 'highlight' ? 0.4 : 1 }));
  const out = await PdfExporter.exportPdf(bytes, store.getState());
  const doc = await PDFDocument.load(out);
  const annots = doc.getPage(0).node.Annots();
  return { doc, annot: doc.context.lookup(annots.get(0)), count: annots.size() };
}

describe('text markup export', () => {
  for (const [markupType, subtype] of [['highlight', '/Highlight'], ['underline', '/Underline'], ['strikeout', '/StrikeOut']]) {
    test(`${markupType} becomes a real ${subtype} annotation with QuadPoints and an appearance stream`, async () => {
      const { doc, annot, count } = await exportWith(markupType);
      assert.strictEqual(count, 1, 'one annotation covering both lines');
      assert.strictEqual(annot.get(PDFName.of('Subtype')).toString(), subtype);
      assert.strictEqual(annot.get(PDFName.of('QuadPoints')).size(), 16, '2 rects x 8 numbers');
      const ap = doc.context.lookup(annot.get(PDFName.of('AP')).get(PDFName.of('N')));
      assert.ok(ap && ap.dict.get(PDFName.of('BBox')), 'appearance stream with a bounding box');
      assert.strictEqual(annot.get(PDFName.of('F')).toString(), '4', 'print flag');
    });
  }

  test('highlight appearance multiplies over the text so it stays readable', async () => {
    const { doc, annot } = await exportWith('highlight');
    const ap = doc.context.lookup(annot.get(PDFName.of('AP')).get(PDFName.of('N')));
    const gs = ap.dict.lookup(PDFName.of('Resources')).lookup(PDFName.of('ExtGState')).lookup(PDFName.of('GS0'));
    assert.strictEqual(gs.get(PDFName.of('BM')).toString(), '/Multiply');
  });
});
