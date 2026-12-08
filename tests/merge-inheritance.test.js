import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  PDFDocument,
  PDFName,
  PDFHexString,
  PDFString,
  PDFNumber,
  PDFNull,
  StandardFonts
} from 'pdf-lib';
import { MergeOps } from '../src/core/engine/operations/merge-ops.js';
import { OutlineOps } from '../src/core/engine/operations/outline-ops.js';
import { FormOps } from '../src/core/engine/operations/form-ops.js';
import { withPdfJsDocument } from '../src/core/engine/text-extract.js';

const execFileAsync = promisify(execFile);

async function runQpdfCheck(pdfBytes) {
  const dir = await mkdtemp(path.join(tmpdir(), 'merge-qpdf-'));
  const filePath = path.join(dir, 'merged.pdf');
  try {
    await writeFile(filePath, pdfBytes);
    const { stdout, stderr } = await execFileAsync('/usr/bin/qpdf', ['--check', filePath]);
    return { ok: true, stdout, stderr };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function resolveOutlinePageIndex(pdfDoc, dest) {
  if (!dest) return null;
  const resolved = typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
  if (!Array.isArray(resolved) || resolved.length === 0) return null;
  const target = resolved[0];
  return Number.isInteger(target) ? target : await pdfDoc.getPageIndex(target);
}

async function buildDoc1WithOutlinesAndLinks() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = [];
  for (let i = 0; i < 4; i++) {
    const p = doc.addPage([500, 700]);
    p.drawText(`Doc1 Page ${i + 1}`, { x: 50, y: 650, size: 14, font });
    pages.push(p);
  }

  const ctx = doc.context;

  // PDF 1.1 /Catalog /Dests
  doc.catalog.set(
    PDFName.of('Dests'),
    ctx.obj({
      PartTwo: [pages[1].ref, PDFName.of('XYZ'), 25, 650, 1.2],
      BackToStart: [pages[0].ref, PDFName.of('Fit')]
    })
  );

  // PDF 1.2+ /Catalog /Names /Dests multi-node name tree
  const leaf1 = ctx.register(ctx.obj({
    Limits: [PDFString.of('deep-target'), PDFString.of('doc1-sec2')],
    Names: [
      PDFString.of('deep-target'), [pages[3].ref, PDFName.of('FitH'), 500],
      PDFString.of('doc1-sec2'), ctx.obj({ D: [pages[1].ref, PDFName.of('Fit')] })
    ]
  }));
  const destsRoot = ctx.register(ctx.obj({ Kids: [leaf1] }));
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: destsRoot }));

  // Nested /Outlines with Unicode, styling, /Dest, /A /GoTo, /URI
  const outlinesRef = ctx.nextRef();
  const ch1Ref = ctx.nextRef();
  const sec11Ref = ctx.nextRef();
  const sec12Ref = ctx.nextRef();
  const sub121Ref = ctx.nextRef();
  const leaf1211Ref = ctx.nextRef();
  const uriRef = ctx.nextRef();

  ctx.assign(outlinesRef, ctx.obj({
    Type: 'Outlines',
    First: ch1Ref,
    Last: uriRef,
    Count: 6
  }));
  ctx.assign(ch1Ref, ctx.obj({
    Title: PDFHexString.fromText('Chapter 1 — 見積'),
    Parent: outlinesRef,
    Dest: [pages[0].ref, PDFName.of('Fit')],
    F: 2,
    C: [1, 0, 0],
    First: sec11Ref,
    Last: sec12Ref,
    Count: 4,
    Next: uriRef
  }));
  ctx.assign(sec11Ref, ctx.obj({
    Title: PDFHexString.fromText('Section 1.1'),
    Parent: ch1Ref,
    Dest: PDFName.of('PartTwo'),
    F: 1,
    Next: sec12Ref
  }));
  ctx.assign(sec12Ref, ctx.obj({
    Title: PDFHexString.fromText('Section 1.2'),
    Parent: ch1Ref,
    Prev: sec11Ref,
    A: ctx.obj({ Type: 'Action', S: 'GoTo', D: PDFString.of('deep-target') }),
    First: sub121Ref,
    Last: sub121Ref,
    Count: 2
  }));
  ctx.assign(sub121Ref, ctx.obj({
    Title: PDFHexString.fromText('Sub 1.2.1'),
    Parent: sec12Ref,
    A: ctx.obj({ Type: 'Action', S: 'GoTo', D: [pages[2].ref, PDFName.of('FitV'), 10] }),
    First: leaf1211Ref,
    Last: leaf1211Ref,
    Count: 1
  }));
  ctx.assign(leaf1211Ref, ctx.obj({
    Title: PDFHexString.fromText('Leaf 1.2.1.1'),
    Parent: sub121Ref,
    Dest: [pages[3].ref, PDFName.of('Fit')]
  }));
  ctx.assign(uriRef, ctx.obj({
    Title: PDFHexString.fromText('External Ref'),
    Parent: outlinesRef,
    Prev: ch1Ref,
    A: ctx.obj({ Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/docs') })
  }));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);

  // Cross-page & external /Link annotations on Page 0 and Page 2
  const linkExplicit = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 600, 180, 620],
    Border: [0, 0, 0],
    Dest: [pages[2].ref, PDFName.of('XYZ'), 50, 700, PDFNull]
  }));
  const linkNamedAction = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 560, 180, 580],
    Border: [0, 0, 0],
    A: ctx.obj({ Type: 'Action', S: 'GoTo', D: PDFString.of('doc1-sec2') })
  }));
  const linkUri = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 520, 180, 540],
    Border: [0, 0, 0],
    A: ctx.obj({ Type: 'Action', S: 'URI', URI: PDFString.of('https://letsedit.example.com') })
  }));
  pages[0].node.addAnnot(linkExplicit);
  pages[0].node.addAnnot(linkNamedAction);
  pages[0].node.addAnnot(linkUri);

  const linkBackNamed = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 600, 180, 620],
    Border: [0, 0, 0],
    Dest: PDFName.of('BackToStart')
  }));
  pages[2].node.addAnnot(linkBackNamed);

  return await doc.save();
}

async function buildDoc2WithCollidingNamesAndLinks() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = [];
  for (let i = 0; i < 3; i++) {
    const p = doc.addPage([500, 700]);
    p.drawText(`Doc2 Page ${i + 1}`, { x: 50, y: 650, size: 14, font });
    pages.push(p);
  }

  const ctx = doc.context;

  // Same named destination key 'deep-target' as Doc1, pointing to Doc2 page 2
  const leaf = ctx.register(ctx.obj({
    Limits: [PDFString.of('deep-target'), PDFString.of('deep-target')],
    Names: [PDFString.of('deep-target'), [pages[2].ref, PDFName.of('Fit')]]
  }));
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: ctx.register(ctx.obj({ Kids: [leaf] })) }));

  const outlinesRef = ctx.nextRef();
  const appARef = ctx.nextRef();
  const appA1Ref = ctx.nextRef();

  ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: appARef, Last: appARef, Count: 2 }));
  ctx.assign(appARef, ctx.obj({
    Title: PDFHexString.fromText('Appendix A'),
    Parent: outlinesRef,
    Dest: [pages[0].ref, PDFName.of('Fit')],
    First: appA1Ref,
    Last: appA1Ref,
    Count: 1
  }));
  ctx.assign(appA1Ref, ctx.obj({
    Title: PDFHexString.fromText('Appendix A.1'),
    Parent: appARef,
    Dest: PDFString.of('deep-target')
  }));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);

  const linkGoToForward = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [40, 580, 160, 600],
    Border: [0, 0, 0],
    A: ctx.obj({ Type: 'Action', S: 'GoTo', D: [pages[1].ref, PDFName.of('FitH'), 600] })
  }));
  pages[0].node.addAnnot(linkGoToForward);

  // Integer page index destination [0 /Fit]
  const linkIntBack = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [40, 540, 160, 560],
    Border: [0, 0, 0],
    Dest: ctx.obj([PDFNumber.of(0), PDFName.of('Fit')])
  }));
  const linkExt = ctx.register(ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [40, 500, 160, 520],
    Border: [0, 0, 0],
    A: ctx.obj({ Type: 'Action', S: 'URI', URI: PDFString.of('https://example.org/help') })
  }));
  pages[1].node.addAnnot(linkIntBack);
  pages[1].node.addAnnot(linkExt);

  return await doc.save();
}

async function buildFormDoc1() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p0 = doc.addPage([595, 842]);
  const p1 = doc.addPage([595, 842]);
  p0.drawText('Form 1 Page 1', { x: 40, y: 790, size: 14, font });
  p1.drawText('Form 1 Page 2', { x: 40, y: 790, size: 14, font });

  const form = doc.getForm();
  const nameField = form.createTextField('applicant_name');
  nameField.addToPage(p0, { x: 40, y: 700, width: 200, height: 24 });
  nameField.setText('Alice');

  const terms = form.createCheckBox('terms');
  terms.addToPage(p0, { x: 40, y: 660, width: 18, height: 18 });
  terms.check();

  const radio = form.createRadioGroup('tier');
  radio.addOptionToPage('Basic', p0, { x: 40, y: 620, width: 16, height: 16 });
  radio.addOptionToPage('Pro', p1, { x: 40, y: 700, width: 16, height: 16 });
  radio.select('Pro');

  const dropdown = form.createDropdown('country');
  dropdown.addOptions(['US', 'CA', 'UK']);
  dropdown.addToPage(p1, { x: 40, y: 640, width: 150, height: 24 });
  dropdown.select('CA');

  // Ensure /DR, /DA, /NeedAppearances exist on AcroForm
  const acroForm = doc.catalog.lookup(PDFName.of('AcroForm'));
  acroForm.set(PDFName.of('NeedAppearances'), doc.context.obj(true));
  acroForm.set(PDFName.of('DA'), PDFString.of('/Helv 11 Tf 0 g'));
  acroForm.set(
    PDFName.of('DR'),
    doc.context.obj({
      Font: {
        Helv: doc.context.register(doc.context.obj({
          Type: 'Font',
          Subtype: 'Type1',
          BaseFont: 'Helvetica',
          Encoding: 'WinAnsiEncoding'
        }))
      }
    })
  );

  return await doc.save();
}

async function buildFormDoc2() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const p0 = doc.addPage([595, 842]);
  const p1 = doc.addPage([595, 842]);
  p0.drawText('Form 2 Page 1', { x: 40, y: 790, size: 14, font });
  p1.drawText('Form 2 Page 2', { x: 40, y: 790, size: 14, font });

  const form = doc.getForm();
  // Collides with Doc1's 'applicant_name'
  const nameField = form.createTextField('applicant_name');
  nameField.addToPage(p0, { x: 40, y: 700, width: 200, height: 24 });
  nameField.setText('Bob');

  const newsletter = form.createCheckBox('newsletter');
  newsletter.addToPage(p0, { x: 40, y: 660, width: 18, height: 18 });

  const skills = form.createOptionList('skills');
  skills.addOptions(['JS', 'PDF', 'TS']);
  skills.addToPage(p1, { x: 40, y: 620, width: 140, height: 60 });
  skills.select('PDF');

  const radio = form.createRadioGroup('tier');
  radio.addOptionToPage('Starter', p0, { x: 40, y: 600, width: 16, height: 16 });
  radio.addOptionToPage('Enterprise', p1, { x: 40, y: 560, width: 16, height: 16 });
  radio.select('Enterprise');

  const acroForm = doc.catalog.lookup(PDFName.of('AcroForm'));
  acroForm.set(PDFName.of('DA'), PDFString.of('/CustomF1 10 Tf 0 g'));
  acroForm.set(
    PDFName.of('DR'),
    doc.context.obj({
      Font: {
        CustomF1: doc.context.register(doc.context.obj({
          Type: 'Font',
          Subtype: 'Type1',
          BaseFont: 'Times-Roman',
          Encoding: 'WinAnsiEncoding'
        }))
      }
    })
  );

  return await doc.save();
}

test('MergeOps - inherits multi-level outlines, Unicode, named dests, GoTo & URI actions without preface', async () => {
  const doc1 = await buildDoc1WithOutlinesAndLinks();
  const doc2 = await buildDoc2WithCollidingNamesAndLinks();

  const mergedBytes = await MergeOps.mergePdfAdvanced([
    { name: 'Alpha_見積.pdf', bytes: doc1 },
    { name: 'Beta_Report.pdf', bytes: doc2 }
  ]);

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    assert.equal(pdfDoc.numPages, 7);
    const outline = await pdfDoc.getOutline();
    assert.equal(outline.length, 2);

    const alpha = outline[0];
    assert.equal(alpha.title, 'Alpha 見積');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, alpha.dest), 0);
    assert.equal(alpha.items.length, 2);

    const ch1 = alpha.items[0];
    assert.equal(ch1.title, 'Chapter 1 — 見積');
    assert.equal(ch1.bold, true);
    assert.equal(ch1.color[0], 255);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, ch1.dest), 0);
    assert.equal(ch1.items.length, 2);

    const sec11 = ch1.items[0];
    assert.equal(sec11.title, 'Section 1.1');
    assert.equal(sec11.italic, true);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, sec11.dest), 1);
    assert.equal(sec11.dest[1].name, 'XYZ');
    assert.equal(sec11.dest[2], 25);
    assert.equal(sec11.dest[3], 650);

    const sec12 = ch1.items[1];
    assert.equal(sec12.title, 'Section 1.2');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, sec12.dest), 3);
    assert.equal(sec12.dest[1].name, 'FitH');

    const sub121 = sec12.items[0];
    assert.equal(sub121.title, 'Sub 1.2.1');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, sub121.dest), 2);
    assert.equal(sub121.items[0].title, 'Leaf 1.2.1.1');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, sub121.items[0].dest), 3);

    const extRef = alpha.items[1];
    assert.equal(extRef.title, 'External Ref');
    assert.equal(extRef.url, 'https://example.com/docs');

    const beta = outline[1];
    assert.equal(beta.title, 'Beta Report');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, beta.dest), 4);
    assert.equal(beta.items[0].title, 'Appendix A');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, beta.items[0].dest), 4);
    assert.equal(beta.items[0].items[0].title, 'Appendix A.1');
    // Colliding 'deep-target' in Doc2 must resolve to Doc2 page 2 (index 6), NOT Doc1 page 3
    assert.equal(await resolveOutlinePageIndex(pdfDoc, beta.items[0].items[0].dest), 6);
  });
});

test('MergeOps - outline & cross-page link destinations account for Cover Page and TOC preface offsets', async () => {
  const doc1 = await buildDoc1WithOutlinesAndLinks();
  const doc2 = await buildDoc2WithCollidingNamesAndLinks();

  const mergedBytes = await MergeOps.mergePdfAdvanced(
    [
      { name: 'Alpha_見積.pdf', bytes: doc1 },
      { name: 'Beta_Report.pdf', bytes: doc2 }
    ],
    {
      addCoverPage: true,
      generateToc: true,
      addPageNumbers: true,
      includeBookmarks: true
    }
  );

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    // 1 Cover + 1 TOC + 4 Doc1 + 3 Doc2 = 9 pages (preface offset = 2)
    assert.equal(pdfDoc.numPages, 9);

    const outline = await pdfDoc.getOutline();
    assert.equal(outline.length, 2);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[0].dest), 2);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[0].items[0].items[0].dest), 3);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[0].items[0].items[1].dest), 5);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[0].items[0].items[1].items[0].dest), 4);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[1].dest), 6);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[1].items[0].items[0].dest), 8);

    // Cross-page & URI /Link annotations on Doc1 Page 0 (merged page 3 -> 1-based)
    const p3 = await pdfDoc.getPage(3);
    const p3Annots = await p3.getAnnotations();
    const p3Links = p3Annots.filter(a => a.subtype === 'Link');
    assert.equal(p3Links.length, 3);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, p3Links[0].dest), 4);
    assert.equal(p3Links[0].dest[1].name, 'XYZ');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, p3Links[1].dest), 3);
    assert.equal(p3Links[2].url, 'https://letsedit.example.com/');

    // Back-link on Doc1 Page 2 (merged page 5 -> 1-based) via /Catalog /Dests
    const p5 = await pdfDoc.getPage(5);
    const p5Links = (await p5.getAnnotations()).filter(a => a.subtype === 'Link');
    assert.equal(p5Links.length, 1);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, p5Links[0].dest), 2);

    // Forward /GoTo link on Doc2 Page 0 (merged page 7 -> 1-based)
    const p7 = await pdfDoc.getPage(7);
    const p7Links = (await p7.getAnnotations()).filter(a => a.subtype === 'Link');
    assert.equal(p7Links.length, 1);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, p7Links[0].dest), 7); // Doc2 page 1 -> index 7

    // Backward integer dest link + URI on Doc2 Page 1 (merged page 8 -> 1-based)
    const p8 = await pdfDoc.getPage(8);
    const p8Links = (await p8.getAnnotations()).filter(a => a.subtype === 'Link');
    assert.equal(p8Links.length, 2);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, p8Links[0].dest), 6); // Doc2 page 0 -> index 6
    assert.equal(p8Links[1].url, 'https://example.org/help');
  });
});

test('MergeOps - includeBookmarks: false omits synthetic file wrappers while keeping source outlines', async () => {
  const doc1 = await buildDoc1WithOutlinesAndLinks();
  const doc2 = await buildDoc2WithCollidingNamesAndLinks();

  const mergedBytes = await MergeOps.mergePdfAdvanced(
    [
      { name: 'Alpha.pdf', bytes: doc1 },
      { name: 'Beta.pdf', bytes: doc2 }
    ],
    { includeBookmarks: false }
  );

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    const outline = await pdfDoc.getOutline();
    assert.deepEqual(
      outline.map(item => item.title),
      ['Chapter 1 — 見積', 'External Ref', 'Appendix A']
    );
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[2].items[0].dest), 6);
  });
});

test('MergeOps - handles circular and malformed outlines cleanly without hanging', async () => {
  const badDoc = await PDFDocument.create();
  badDoc.addPage([400, 600]);
  const ctx = badDoc.context;
  const outlinesRef = ctx.nextRef();
  const aRef = ctx.nextRef();
  const bRef = ctx.nextRef();
  const cRef = ctx.nextRef();
  const orphanPageRef = ctx.register(ctx.obj({ Type: 'Page', MediaBox: [0, 0, 100, 100] }));

  // Sibling cycle A -> B -> A, child cycle A -> C -> A, dangling dest & missing named dest
  ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: aRef, Last: bRef, Count: 3 }));
  ctx.assign(aRef, ctx.obj({
    Title: PDFHexString.fromText('Cyclic Item A'),
    Parent: outlinesRef,
    Next: bRef,
    First: cRef,
    Last: cRef,
    Dest: [orphanPageRef, PDFName.of('Fit')]
  }));
  ctx.assign(bRef, ctx.obj({
    Title: PDFHexString.fromText('Cyclic Item B'),
    Parent: outlinesRef,
    Prev: aRef,
    Next: aRef,
    Dest: PDFName.of('NonExistentDest')
  }));
  ctx.assign(cRef, ctx.obj({
    Title: PDFHexString.fromText('Cyclic Child C'),
    Parent: aRef,
    First: aRef,
    Last: aRef,
    A: ctx.obj({ Type: 'Action', S: 'URI', URI: PDFString.of('https://safe.example.com') })
  }));
  badDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  const badBytes = await badDoc.save();

  const goodDoc = await PDFDocument.create();
  goodDoc.addPage([400, 600]);
  const goodBytes = await goodDoc.save();

  const mergedBytes = await MergeOps.mergePdfAdvanced([
    { name: 'Malformed.pdf', bytes: badBytes },
    { name: 'Clean.pdf', bytes: goodBytes }
  ]);

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    const outline = await pdfDoc.getOutline();
    assert.equal(outline.length, 2);
    assert.equal(outline[0].items.length, 2);
    assert.equal(outline[0].items[0].title, 'Cyclic Item A');
    assert.equal(outline[0].items[0].dest, null); // dangling page ref omitted cleanly
    assert.equal(outline[0].items[0].items[0].title, 'Cyclic Child C');
    assert.equal(outline[0].items[0].items[0].url, 'https://safe.example.com/');
    assert.equal(outline[0].items[1].title, 'Cyclic Item B');
    assert.equal(outline[0].items[1].dest, null);
  });
});

test('MergeOps - merges AcroForm fields, resources (/DR, /DA, /NeedAppearances), resolves collisions, and keeps widgets editable', async () => {
  const form1Bytes = await buildFormDoc1();
  const form2Bytes = await buildFormDoc2();

  const mergedBytes = await MergeOps.mergePdfAdvanced(
    [
      { name: 'Form1.pdf', bytes: form1Bytes },
      { name: 'Form2.pdf', bytes: form2Bytes }
    ],
    { addCoverPage: true, generateToc: true }
  );

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  const mergedDoc = await PDFDocument.load(mergedBytes);
  assert.equal(mergedDoc.getPageCount(), 6); // 1 cover + 1 toc + 2 + 2

  // Verify AcroForm dictionary entries preserved
  const acroForm = mergedDoc.catalog.lookup(PDFName.of('AcroForm'));
  assert.ok(acroForm);
  assert.equal(acroForm.has(PDFName.of('NeedAppearances')), true);
  assert.equal(acroForm.has(PDFName.of('DR')), true);
  assert.equal(acroForm.has(PDFName.of('DA')), true);
  const drFont = acroForm.lookup(PDFName.of('DR')).lookup(PDFName.of('Font'));
  assert.ok(drFont.has(PDFName.of('Helv')));
  assert.ok(drFont.has(PDFName.of('CustomF1')));

  const form = mergedDoc.getForm();
  const names = form.getFields().map(f => f.getName());
  assert.deepEqual(names, [
    'applicant_name',
    'terms',
    'tier',
    'country',
    'applicant_name_2',
    'newsletter',
    'skills',
    'tier_2'
  ]);

  assert.equal(form.getTextField('applicant_name').getText(), 'Alice');
  assert.equal(form.getTextField('applicant_name_2').getText(), 'Bob');
  assert.equal(form.getCheckBox('terms').isChecked(), true);
  assert.equal(form.getCheckBox('newsletter').isChecked(), false);
  assert.equal(form.getRadioGroup('tier').getSelected(), 'Pro');
  assert.equal(form.getRadioGroup('tier_2').getSelected(), 'Enterprise');
  assert.deepEqual(form.getDropdown('country').getSelected(), ['CA']);
  assert.deepEqual(form.getOptionList('skills').getSelected(), ['PDF']);

  // Verify every widget points to its copied page (/P) and is listed in that page's /Annots
  const pages = mergedDoc.getPages();
  const checkWidgetOnPage = (fieldName, expectedPageIdx) => {
    const widgets = form.getField(fieldName).acroField.getWidgets();
    assert.ok(widgets.some(w => w.P() === pages[expectedPageIdx].ref), `${fieldName} should have widget on page ${expectedPageIdx}`);
  };
  checkWidgetOnPage('applicant_name', 2);
  checkWidgetOnPage('terms', 2);
  checkWidgetOnPage('tier', 2);
  checkWidgetOnPage('tier', 3);
  checkWidgetOnPage('country', 3);
  checkWidgetOnPage('applicant_name_2', 4);
  checkWidgetOnPage('newsletter', 4);
  checkWidgetOnPage('skills', 5);
  checkWidgetOnPage('tier_2', 4);
  checkWidgetOnPage('tier_2', 5);

  // Edit all fields in the merged PDF, re-save, and verify round-trip persistence
  form.getTextField('applicant_name').setText('Alice Updated');
  form.getTextField('applicant_name_2').setText('Bob Updated');
  form.getCheckBox('terms').uncheck();
  form.getCheckBox('newsletter').check();
  form.getRadioGroup('tier').select('Basic');
  form.getRadioGroup('tier_2').select('Starter');
  form.getDropdown('country').select('UK');
  form.getOptionList('skills').select('TS');

  const editedBytes = await mergedDoc.save();
  const qpdfEdited = await runQpdfCheck(editedBytes);
  assert.equal(qpdfEdited.ok, true);

  const reloaded = await PDFDocument.load(editedBytes);
  const reloadedForm = reloaded.getForm();
  assert.equal(reloadedForm.getTextField('applicant_name').getText(), 'Alice Updated');
  assert.equal(reloadedForm.getTextField('applicant_name_2').getText(), 'Bob Updated');
  assert.equal(reloadedForm.getCheckBox('terms').isChecked(), false);
  assert.equal(reloadedForm.getCheckBox('newsletter').isChecked(), true);
  assert.equal(reloadedForm.getRadioGroup('tier').getSelected(), 'Basic');
  assert.equal(reloadedForm.getRadioGroup('tier_2').getSelected(), 'Starter');
  assert.deepEqual(reloadedForm.getDropdown('country').getSelected(), ['UK']);
  assert.deepEqual(reloadedForm.getOptionList('skills').getSelected(), ['TS']);

  // Also verify widget annotations via pdfjs-dist
  await withPdfJsDocument(editedBytes, async (pdfDoc) => {
    const page3Annots = await (await pdfDoc.getPage(3)).getAnnotations();
    const page5Annots = await (await pdfDoc.getPage(5)).getAnnotations();
    assert.ok(page3Annots.some(a => a.subtype === 'Widget' && a.fieldName === 'applicant_name' && a.fieldValue === 'Alice Updated'));
    assert.ok(page5Annots.some(a => a.subtype === 'Widget' && a.fieldName === 'applicant_name_2' && a.fieldValue === 'Bob Updated'));
  });
});

test('MergeOps - mergeExternalPdf preserves and merges outlines, colliding AcroForms, and cross-page links', async () => {
  const baseDocBytes = await buildDoc1WithOutlinesAndLinks();
  // Add a colliding form field to baseDocBytes
  const baseDoc = await PDFDocument.load(baseDocBytes);
  const baseForm = baseDoc.getForm();
  const baseTf = baseForm.createTextField('shared_field');
  baseTf.addToPage(baseDoc.getPage(0), { x: 220, y: 600, width: 140, height: 22 });
  baseTf.setText('PrimaryValue');
  const primaryBytes = await baseDoc.save();

  const extDocBytes = await buildDoc2WithCollidingNamesAndLinks();
  const extDoc = await PDFDocument.load(extDocBytes);
  const extForm = extDoc.getForm();
  const extTf = extForm.createTextField('shared_field');
  extTf.addToPage(extDoc.getPage(1), { x: 220, y: 600, width: 140, height: 22 });
  extTf.setText('ExternalValue');
  const finalExtBytes = await extDoc.save();

  const mergedBytes = await MergeOps.mergeExternalPdf(primaryBytes, finalExtBytes);
  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  const merged = await PDFDocument.load(mergedBytes);
  assert.equal(merged.getPageCount(), 7);
  const form = merged.getForm();
  assert.equal(form.getTextField('shared_field').getText(), 'PrimaryValue');
  assert.equal(form.getTextField('shared_field_2').getText(), 'ExternalValue');

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    const outline = await pdfDoc.getOutline();
    assert.deepEqual(
      outline.map(i => i.title),
      ['Chapter 1 — 見積', 'External Ref', 'Appendix A']
    );
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[2].dest), 4);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[2].items[0].dest), 6);

    const extPage0Links = (await (await pdfDoc.getPage(5)).getAnnotations()).filter(a => a.subtype === 'Link');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, extPage0Links[0].dest), 5);
  });
});

test('MergeOps - handles mixed PDF + image + PDF preserving offsets for outlines, forms, and links', async () => {
  const doc1 = await buildDoc1WithOutlinesAndLinks();
  const doc2 = await buildDoc2WithCollidingNamesAndLinks();
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
    0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82
  ]);

  const mergedBytes = await MergeOps.mergePdf([
    { name: 'First.pdf', bytes: doc1 },
    { name: 'Divider.png', bytes: pngBytes },
    { name: 'Second.pdf', bytes: doc2 }
  ]);

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    assert.equal(pdfDoc.numPages, 8); // 4 + 1 + 3
    const outline = await pdfDoc.getOutline();
    assert.equal(outline.length, 3);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[1].dest), 4); // Divider.png
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[2].dest), 5); // Second.pdf
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[2].items[0].items[0].dest), 7);

    const doc2Page1Links = (await (await pdfDoc.getPage(7)).getAnnotations()).filter(a => a.subtype === 'Link');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, doc2Page1Links[0].dest), 5);
  });
});

test('MergeOps - resolves hierarchical AcroForm field collisions and colliding /DR font keys', async () => {
  const makeDoc = async (baseFontName, firstVal, lastVal) => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([500, 700]);
    const form = doc.getForm();
    const f1 = form.createTextField('applicant.first');
    f1.addToPage(p, { x: 40, y: 600, width: 160, height: 22 });
    f1.setText(firstVal);
    f1.acroField.dict.delete(PDFName.of('DA')); // inherit DA from AcroForm
    const f2 = form.createTextField('applicant.last');
    f2.addToPage(p, { x: 220, y: 600, width: 160, height: 22 });
    f2.setText(lastVal);
    f2.acroField.setDefaultAppearance('/SharedF 10 Tf 0 g');

    const acroForm = doc.catalog.lookup(PDFName.of('AcroForm'));
    acroForm.set(PDFName.of('DA'), PDFString.of('/SharedF 11 Tf 0 g'));
    acroForm.set(
      PDFName.of('DR'),
      doc.context.obj({
        Font: {
          SharedF: doc.context.register(doc.context.obj({
            Type: 'Font',
            Subtype: 'Type1',
            BaseFont: baseFontName,
            Encoding: 'WinAnsiEncoding'
          }))
        }
      })
    );
    return await doc.save({ updateFieldAppearances: false });
  };

  const doc1 = await makeDoc('Courier', 'Ada', 'Lovelace');
  const doc2 = await makeDoc('Times-Roman', 'Grace', 'Hopper');

  const mergedBytes = await MergeOps.mergePdfAdvanced([
    { name: 'One.pdf', bytes: doc1 },
    { name: 'Two.pdf', bytes: doc2 }
  ]);

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  const merged = await PDFDocument.load(mergedBytes);
  const form = merged.getForm();
  assert.equal(form.getTextField('applicant.first').getText(), 'Ada');
  assert.equal(form.getTextField('applicant.last').getText(), 'Lovelace');
  assert.equal(form.getTextField('applicant_2.first').getText(), 'Grace');
  assert.equal(form.getTextField('applicant_2.last').getText(), 'Hopper');

  // Verify colliding /SharedF font key was disambiguated in /DR /Font and propagated to doc2 fields
  const drFont = merged.catalog.lookup(PDFName.of('AcroForm')).lookup(PDFName.of('DR')).lookup(PDFName.of('Font'));
  assert.ok(drFont.has(PDFName.of('SharedF')));
  assert.ok(drFont.has(PDFName.of('SharedF_2')));
  assert.match(form.getTextField('applicant_2.first').acroField.getDefaultAppearance() || '', /\/SharedF_2\s+11\s+Tf/);
  assert.match(form.getTextField('applicant_2.last').acroField.getDefaultAppearance() || '', /\/SharedF_2\s+10\s+Tf/);
});

test('MergeOps - real sample outlines, fillable form PDF, and annotated.pdf fixture merge cleanly', async () => {
  const sampleOutlinesBytes = await OutlineOps.createSampleOutlinesPdf();
  const sampleFormBytes = await FormOps.createSampleFillableFormPdf();
  const annotatedBytes = await readFile(new URL('./fixtures/annotated.pdf', import.meta.url));

  const mergedBytes = await MergeOps.mergePdfAdvanced(
    [
      { name: 'Architecture_Guide.pdf', bytes: sampleOutlinesBytes },
      { name: 'Registration_Form.pdf', bytes: sampleFormBytes },
      { name: 'Annotated_Sample.pdf', bytes: annotatedBytes }
    ],
    { addCoverPage: true, generateToc: true }
  );

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  // Check OutlineOps.inspectOutlines compatibility + page offsets (preface = 2, Guide = pages 3..6)
  const outlineInspection = await OutlineOps.inspectOutlines(mergedBytes);
  assert.equal(outlineInspection.hasOutlines, true);
  assert.equal(outlineInspection.items.length, 3);
  assert.equal(outlineInspection.items[0].title, 'Architecture Guide');
  assert.equal(outlineInspection.items[0].pageNumber, 3);
  assert.equal(outlineInspection.items[0].children.length, 4);
  assert.equal(outlineInspection.items[0].children[1].title, '2. System Architecture');
  assert.equal(outlineInspection.items[0].children[1].pageNumber, 4);
  assert.equal(outlineInspection.items[0].children[1].children.length, 2);
  assert.equal(outlineInspection.items[0].children[1].children[0].pageNumber, 4);
  assert.equal(outlineInspection.items[0].children[3].pageNumber, 6);

  // Check FormOps.inspectFormFields compatibility (Registration_Form page 7, Annotated_Sample page 8)
  const formInspection = await FormOps.inspectFormFields(mergedBytes);
  assert.equal(formInspection.hasForm, true);
  const byName = new Map(formInspection.fields.map(f => [f.name, f]));
  assert.equal(byName.get('full_name')?.value, 'Jane Doe');
  assert.equal(byName.get('full_name')?.widgets[0]?.pageIndex, 6);
  assert.equal(byName.get('department')?.value, 'Engineering');
  assert.equal(byName.get('engagement_type')?.value, 'Full-Time Employee');
  assert.equal(byName.get('terms_accepted')?.isChecked, true);
  assert.equal(byName.get('name')?.widgets[0]?.pageIndex, 7);

  // Check pdfjs-dist sees Link + Widget on Annotated_Sample page (1-based page 8)
  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    const annots = await (await pdfDoc.getPage(8)).getAnnotations();
    assert.ok(annots.some(a => a.subtype === 'Link' && a.url === 'https://example.com/'));
    assert.ok(annots.some(a => a.subtype === 'Widget' && a.fieldName === 'name'));
  });
});

test('MergeOps - rotated input cards preserve outlines, AcroForm widgets, and cross-page links alongside Cover/TOC', async () => {
  const doc1 = await buildDoc1WithOutlinesAndLinks();
  const form1 = await buildFormDoc1();

  const mergedBytes = await MergeOps.mergePdfAdvanced(
    [
      { name: 'Rotated_Guide.pdf', bytes: doc1, rotation: 90 },
      { name: 'Rotated_Form.pdf', bytes: form1, rotation: 180 }
    ],
    { addCoverPage: true, generateToc: true }
  );

  const qpdfRes = await runQpdfCheck(mergedBytes);
  assert.equal(qpdfRes.ok, true);

  const merged = await PDFDocument.load(mergedBytes);
  assert.equal(merged.getPageCount(), 8); // 1 cover + 1 toc + 4 + 2
  assert.equal(merged.getPage(2).getRotation().angle, 90);
  assert.equal(merged.getPage(6).getRotation().angle, 180);

  const form = merged.getForm();
  assert.equal(form.getTextField('applicant_name').getText(), 'Alice');
  assert.equal(form.getTextField('applicant_name').acroField.getWidgets()[0].P(), merged.getPage(6).ref);

  await withPdfJsDocument(mergedBytes, async (pdfDoc) => {
    const outline = await pdfDoc.getOutline();
    assert.equal(outline[0].title, 'Rotated Guide');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[0].items[0].items[0].dest), 3);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, outline[0].items[0].items[1].dest), 5);

    const linksP3 = (await (await pdfDoc.getPage(3)).getAnnotations()).filter(a => a.subtype === 'Link');
    assert.equal(await resolveOutlinePageIndex(pdfDoc, linksP3[0].dest), 4);
    assert.equal(await resolveOutlinePageIndex(pdfDoc, linksP3[1].dest), 3);
  });
});
