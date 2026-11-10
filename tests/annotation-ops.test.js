import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString, PDFArray } from 'pdf-lib';
import { AnnotationOps } from '../src/core/engine/operations/annotation-ops.js';

async function annotatedPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  doc.getForm().createTextField('name').addToPage(page, { x: 20, y: 200, width: 120, height: 20 });
  const ctx = doc.context;
  const mk = (d) => ctx.register(ctx.obj(d));
  const rect = [10, 10, 100, 30];
  const hl = mk({ Type: 'Annot', Subtype: 'Highlight', Rect: rect, QuadPoints: [10, 30, 100, 30, 10, 10, 100, 10] });
  const popup = mk({ Type: 'Annot', Subtype: 'Popup', Rect: rect, Parent: hl });
  const link = mk({ Type: 'Annot', Subtype: 'Link', Rect: rect, A: { S: 'URI', URI: PDFString.of('https://example.com') } });
  const ink = mk({ Type: 'Annot', Subtype: 'Ink', Rect: rect, InkList: [[10, 10, 20, 20]] });
  const arr = page.node.lookup(PDFName.of('Annots'), PDFArray);
  [hl, popup, link, ink].forEach((r) => arr.push(r));
  return doc.save();
}

async function subtypes(bytes) {
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.lookup(PDFName.of('Annots'));
  return annots ? annots.asArray().map((r) => doc.context.lookup(r).get(PDFName.of('Subtype')).toString().slice(1)).sort() : [];
}

test('default removal strips markup/drawings and their popups but keeps links and form widgets', async () => {
  const res = await AnnotationOps.removeAnnotations(await annotatedPdf());
  assert.equal(res.removed, 2);
  assert.deepEqual(await subtypes(res.bytes), ['Link', 'Widget']);
  const form = (await PDFDocument.load(res.bytes)).getForm();
  assert.equal(form.getFields().length, 1);
});

test('links are only removed when asked, and form widgets never', async () => {
  const res = await AnnotationOps.removeAnnotations(await annotatedPdf(), { groups: ['markup', 'drawings', 'links'] });
  assert.deepEqual(await subtypes(res.bytes), ['Widget']);
  assert.equal(res.byType.Link, 1);
});

test('nothing selected removes nothing', async () => {
  const input = await annotatedPdf();
  const res = await AnnotationOps.removeAnnotations(input, { groups: [] });
  assert.equal(res.removed, 0);
  assert.deepEqual(await subtypes(res.bytes), ['Highlight', 'Ink', 'Link', 'Popup', 'Widget']);
});
