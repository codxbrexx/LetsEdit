import { test } from 'node:test';
import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { PDFDocument, PDFHexString, PDFName, StandardFonts, degrees } from 'pdf-lib';
import { MergeOps } from '../src/core/engine/operations/merge-ops.js';
import { extractPagesFromBytes } from '../src/core/engine/text-extract.js';
import { SplitOps } from '../src/core/engine/operations/split-ops.js';
import { PageOperations } from '../src/core/engine/page-ops.js';
import { handleSplitMergeRequest } from '../server/routes/split-merge-routes.js';

// Mock request / response helpers for backend testing
function createMockReq(method, urlPath, body = null, headers = {}) {
  const req = {
    method,
    url: urlPath,
    headers: { 'content-type': 'application/json', host: 'localhost:3000', ...headers },
    listeners: {},
    on(event, handler) {
      this.listeners[event] = handler;
      if (event === 'data' && body !== null) {
        handler(typeof body === 'string' ? body : JSON.stringify(body));
      }
      if (event === 'end') {
        setTimeout(handler, 0);
      }
    }
  };
  return req;
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = { ...this.headers, ...headers };
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(content) {
      this.body = content;
    }
  };
  return res;
}

// Helper to create a test PDF with text
async function createTestDocWithPages(pageTexts) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pageTexts.length; i++) {
    const page = doc.addPage([500, 700]);
    page.drawText(pageTexts[i], { x: 50, y: 650, size: 14, font });
  }
  return await doc.save();
}

test('MergeOps - mergePdfAdvanced merges documents with Table of Contents (TOC)', async () => {
  const doc1 = await createTestDocWithPages(['Document One Content']);
  const doc2 = await createTestDocWithPages(['Document Two Content']);

  const files = [
    { name: 'Financial_Report.pdf', bytes: doc1 },
    { name: 'Audit_Summary.pdf', bytes: doc2 }
  ];

  const mergedBytes = await MergeOps.mergePdfAdvanced(files, {
    generateToc: true,
    tocTitle: 'Executive Summary Index'
  });

  assert.ok(mergedBytes instanceof Uint8Array);
  const resultDoc = await PDFDocument.load(mergedBytes);

  // 2 original pages + 1 TOC page = 3 pages
  assert.strictEqual(resultDoc.getPageCount(), 3);
});

test('MergeOps - mergePdfAdvanced injects Cover Page and continuous page numbers', async () => {
  const doc1 = await createTestDocWithPages(['Report Section 1']);
  const doc2 = await createTestDocWithPages(['Report Section 2']);

  const files = [
    { name: 'Section_A.pdf', bytes: doc1 },
    { name: 'Section_B.pdf', bytes: doc2 }
  ];

  const mergedBytes = await MergeOps.mergePdfAdvanced(files, {
    addCoverPage: true,
    coverTitle: 'Annual Corporate Filing',
    generateToc: true,
    addPageNumbers: true
  });

  const resultDoc = await PDFDocument.load(mergedBytes);
  // 1 cover + 1 TOC + 2 document pages = 4 pages
  assert.strictEqual(resultDoc.getPageCount(), 4);
});

test('MergeOps - mergePdfAdvanced creates PDF Outline Bookmarks (/Outlines)', async () => {
  const doc1 = await createTestDocWithPages(['Page from doc 1']);
  const doc2 = await createTestDocWithPages(['Page from doc 2']);

  const files = [
    { name: 'Alpha.pdf', bytes: doc1 },
    { name: 'Beta.pdf', bytes: doc2 }
  ];

  const mergedBytes = await MergeOps.mergePdfAdvanced(files, {
    includeBookmarks: true
  });

  const resultDoc = await PDFDocument.load(mergedBytes);
  assert.strictEqual(resultDoc.catalog.has(PDFName.of('Outlines')), true);
});

test('SplitOps - splitByText partitions document by keyword occurrence (contains mode)', async () => {
  const docBytes = await createTestDocWithPages([
    'Invoice Header for Customer A',
    'Customer A line items and details',
    'Invoice Header for Customer B',
    'Customer B line items and details'
  ]);

  const splits = await SplitOps.splitByText(docBytes, {
    keyword: 'Invoice',
    mode: 'contains',
    filenamePattern: 'Order_[n].pdf'
  });

  assert.strictEqual(splits.length, 2);
  assert.strictEqual(splits[0].name, 'Order_1.pdf');
  assert.strictEqual(splits[0].pageCount, 2);
  assert.strictEqual(splits[0].pages, '1-2');

  assert.strictEqual(splits[1].name, 'Order_2.pdf');
  assert.strictEqual(splits[1].pageCount, 2);
  assert.strictEqual(splits[1].pages, '3-4');

  // Verify sub-documents are valid PDFs
  const subDoc1 = await PDFDocument.load(splits[0].bytes);
  assert.strictEqual(subDoc1.getPageCount(), 2);
});

test('SplitOps - splitByText partitions document when captured regex value changes (change mode)', async () => {
  const docBytes = await createTestDocWithPages([
    'Statement for Account #ACC-1001 (Page 1 of 2)',
    'Statement for Account #ACC-1001 (Page 2 of 2)',
    'Statement for Account #ACC-2002 (Page 1 of 1)'
  ]);

  const splits = await SplitOps.splitByText(docBytes, {
    keyword: /Account\s*#?([A-Za-z0-9_-]+)/i,
    mode: 'change',
    filenamePattern: 'Statement_[text].pdf'
  });

  assert.strictEqual(splits.length, 2);
  assert.strictEqual(splits[0].name, 'Statement_ACC-1001.pdf');
  assert.strictEqual(splits[0].pageCount, 2);

  assert.strictEqual(splits[1].name, 'Statement_ACC-2002.pdf');
  assert.strictEqual(splits[1].pageCount, 1);
});

test('PageOperations facade delegates mergePdfAdvanced and splitByText seamlessly', async () => {
  const doc1 = await createTestDocWithPages(['Invoice #555 Part 1']);
  const doc2 = await createTestDocWithPages(['Invoice #666 Part 2']);

  const merged = await PageOperations.mergePdfAdvanced([
    { name: 'Doc1.pdf', bytes: doc1 },
    { name: 'Doc2.pdf', bytes: doc2 }
  ], { generateToc: true });

  assert.ok(merged.byteLength > 500);

  const splits = await PageOperations.splitByText(merged, {
    keyword: 'Invoice',
    mode: 'contains'
  });
  assert.ok(splits.length >= 2);
});

test('Split & Merge API Route - POST /api/merge/advanced generates combined PDF', async () => {
  const doc1 = await createTestDocWithPages(['Document One API']);
  const doc2 = await createTestDocWithPages(['Document Two API']);

  const req = createMockReq('POST', '/api/merge/advanced', {
    files: [
      { name: 'DocA.pdf', base64: Buffer.from(doc1).toString('base64') },
      { name: 'DocB.pdf', base64: Buffer.from(doc2).toString('base64') }
    ],
    options: {
      generateToc: true,
      includeBookmarks: true
    }
  });
  const res = createMockRes();

  const handled = await handleSplitMergeRequest(req, res);
  assert.strictEqual(handled, true);
  assert.strictEqual(res.statusCode, 200);

  const data = JSON.parse(res.body);
  assert.strictEqual(data.success, true);
  assert.ok(data.mergedPdfBase64.length > 100);

  const mergedBuf = Buffer.from(data.mergedPdfBase64, 'base64');
  const loaded = await PDFDocument.load(mergedBuf);
  assert.strictEqual(loaded.getPageCount(), 3);
});

test('Split & Merge API Route - POST /api/split/by-text splits uploaded PDF by keyword', async () => {
  const docBytes = await createTestDocWithPages([
    'Invoice #701 Client A',
    'Invoice #702 Client B'
  ]);
  const base64 = Buffer.from(docBytes).toString('base64');

  const req = createMockReq('POST', '/api/split/by-text', {
    pdfBase64: base64,
    keyword: 'Invoice',
    mode: 'contains',
    filenamePattern: 'Split_[text]_[n].pdf'
  });
  const res = createMockRes();

  const handled = await handleSplitMergeRequest(req, res);
  assert.strictEqual(handled, true);
  assert.strictEqual(res.statusCode, 200);

  const data = JSON.parse(res.body);
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.totalSplits, 2);
  assert.strictEqual(data.splits[0].name, 'Split_Invoice_1.pdf');
  assert.strictEqual(data.splits[1].name, 'Split_Invoice_2.pdf');
});

test('MergeOps - insertBlankPage inserts blank page at target position', async () => {
  const docBytes = await createTestDocWithPages(['Page 1', 'Page 2']);
  const withInserted = await MergeOps.insertBlankPage(docBytes, 0); // after index 0
  const loaded = await PDFDocument.load(withInserted);
  assert.strictEqual(loaded.getPageCount(), 3);
});

test('MergeOps - duplicatePage clones page at target index', async () => {
  const docBytes = await createTestDocWithPages(['Page 1', 'Page 2']);
  const withDuplicated = await MergeOps.duplicatePage(docBytes, 1); // duplicate page index 1
  const loaded = await PDFDocument.load(withDuplicated);
  assert.strictEqual(loaded.getPageCount(), 3);
});

test('PageOperations facade exposes insertBlankPage and duplicatePage', async () => {
  const docBytes = await createTestDocWithPages(['Only Page']);
  const dup = await PageOperations.duplicatePage(docBytes, 0);
  const loaded = await PDFDocument.load(dup);
  assert.strictEqual(loaded.getPageCount(), 2);
});

test('Merge preserves card rotations and paginates long tables of contents', async () => {
  const source = await PDFDocument.create();
  source.addPage().setRotation(degrees(90));
  const bytes = await source.save();
  const files = Array.from({ length: 28 }, (_, i) => ({
    bytes, name: i === 0 ? '見積.pdf' : `Document ${i + 1}.pdf`, rotation: i === 0 ? 90 : 0
  }));
  const output = await MergeOps.mergePdfAdvanced(files, { generateToc: true, addCoverPage: true });
  const merged = await PDFDocument.load(output);
  assert.equal(merged.getPageCount(), 31);
  assert.equal(merged.getPage(3).getRotation().angle, 180);
  const outlines = merged.catalog.lookup(PDFName.of('Outlines'));
  const first = outlines.lookup(PDFName.of('First'));
  const last = outlines.lookup(PDFName.of('Last'));
  assert.equal(first.lookup(PDFName.of('Title')).decodeText(), '見積');
  assert.equal(first.lookup(PDFName.of('Dest')).get(0), merged.getPage(3).ref);
  assert.equal(last.lookup(PDFName.of('Dest')).get(0), merged.getPage(30).ref);
  const tocText = (await extractPagesFromBytes(output, { maxPages: 3 }))[2].lines.map(line => line.text).join(' ');
  assert.match(tocText, /Document 28.*Page 31/);
});

test('Alternate & Mix uses every input in per-file turn order through the API', async () => {
  const labels = [['One', 'Two', 'Three'], ['Four', 'Five'], ['Six']];
  const files = await Promise.all(labels.map(async list => ({
    base64: Buffer.from(await createTestDocWithPages(list)).toString('base64')
  })));
  Object.assign(files[1], { reverse: true, step: 2 });
  const res = createMockRes();
  await handleSplitMergeRequest(createMockReq('POST', '/api/merge/alternate', { files }), res);
  assert.equal(res.statusCode, 200);
  const { mergedPdfBase64 } = JSON.parse(res.body);
  const pages = await extractPagesFromBytes(Buffer.from(mergedPdfBase64, 'base64'));
  assert.deepEqual(pages.map(page => page.lines[0].text), ['One', 'Five', 'Four', 'Six', 'Two', 'Three']);
});

test('Split in Half uses physical page bounds and reading order with an offset CropBox and rotation', async () => {
  const source = await PDFDocument.create();
  const page = source.addPage([400, 600]);
  page.setMediaBox(-25, 40, 400, 600);
  page.setCropBox(10, 100, 300, 480);
  page.setRotation(degrees(90));
  source.addPage([110, 200]);
  const input = Buffer.from(await source.save()).toString('base64');
  const res = createMockRes();
  await handleSplitMergeRequest(createMockReq('POST', '/api/split/in-half', {
    pdfBase64: input,
    direction: 'vertical',
    options: { fraction: 0.25, rightToLeft: true, excludePages: '2' }
  }), res);
  assert.equal(res.statusCode, 200);
  const { pdfBase64 } = JSON.parse(res.body);
  const output = await PDFDocument.load(Buffer.from(pdfBase64, 'base64'));
  assert.equal(output.getPageCount(), 3);
  const boxes = [
    { x: 10, y: 220, width: 300, height: 360 },
    { x: 10, y: 100, width: 300, height: 120 },
    { x: 0, y: 0, width: 110, height: 200 }
  ];
  assert.deepEqual(output.getPages().map(p => p.getMediaBox()), boxes);
  assert.deepEqual(output.getPages().map(p => p.getCropBox()), boxes);
  assert.deepEqual(output.getPages().map(p => p.getRotation().angle), [90, 90, 0]);
});

test('Split by Size returns all pages within the limit and rejects an unfit single page', async () => {
  const bytes = await createTestDocWithPages(Array.from({ length: 16 }, (_, index) => `Page ${index + 1}`));
  const res = createMockRes();
  await handleSplitMergeRequest(createMockReq('POST', '/api/split/by-size', {
    pdfBase64: Buffer.from(bytes).toString('base64'), maxBytes: 1600
  }), res);
  assert.equal(res.statusCode, 200);
  const { splits } = JSON.parse(res.body);
  assert.ok(splits.length > 1);
  assert.equal(splits.reduce((sum, part) => sum + part.pageCount, 0), 16);
  assert.ok(splits.every(part => Buffer.from(part.pdfBase64, 'base64').length <= 1600));
  await assert.rejects(() => SplitOps.splitBySize(bytes, 100), /Page 1 needs \d+ bytes/);
});

test('Split by Text recognizes embedded-font text and generates unique ZIP entry names', async () => {
  const fixture = await readFile(new URL('./fixtures/real-world.pdf', import.meta.url));
  const splits = await SplitOps.splitByText(fixture, {
    keyword: 'Quarterly Financial Report',
    filenamePattern: '[text].pdf'
  });
  assert.equal(splits[0].matchedValue, 'Quarterly Financial Report');
  const repeated = await createTestDocWithPages(['Order', 'Order', 'Order']);
  const parts = await SplitOps.splitByText(repeated, { keyword: /Order/g, filenamePattern: '../same.pdf' });
  assert.equal(parts.length, 3);
  assert.equal(new Set(parts.map(p => p.name)).size, 3);
  assert.ok(parts.every(p => !p.name.includes('/')));
});

test('Split by Bookmarks resolves named destinations at the selected depth', async () => {
  const source = await PDFDocument.load(await createTestDocWithPages(['Intro', 'Start', 'Body', 'Next', 'End']));
  const ctx = source.context;
  const ref = ctx.nextRef();
  const parent = ctx.nextRef();
  const target = PDFName.of('PartStart');
  const first = ctx.nextRef();
  const second = ctx.nextRef();
  const destination = index => [source.getPage(index).ref, PDFName.of('Fit')];
  ctx.assign(ref, ctx.obj({ Type: 'Outlines', First: parent, Last: parent, Count: 3 }));
  ctx.assign(parent, ctx.obj({ Title: PDFHexString.fromText('Parent'), Parent: ref, Dest: destination(0), First: first, Last: second, Count: 2 }));
  ctx.assign(first, ctx.obj({ Title: PDFHexString.fromText('Part A'), Parent: parent, Dest: target, Next: second }));
  ctx.assign(second, ctx.obj({ Title: PDFHexString.fromText('Part B'), Parent: parent, Dest: destination(3), Prev: first }));
  source.catalog.set(PDFName.of('Outlines'), ref);
  source.catalog.set(PDFName.of('Dests'), ctx.obj({ PartStart: destination(1) }));

  const body = {
    pdfBase64: Buffer.from(await source.save()).toString('base64'),
    options: { level: 2, contains: 'PART', includeExtraPage: true }
  };
  const res = createMockRes();
  await handleSplitMergeRequest(createMockReq('POST', '/api/split/by-bookmarks', body), res);
  assert.equal(res.statusCode, 200);
  const { splits } = JSON.parse(res.body);
  assert.deepEqual(splits.map(({ title, pages }) => [title, pages]), [
    ['Introduction', '1-1'], ['Part A', '2-4'], ['Part B', '4-5']
  ]);
});

test('Organize API allows duplicate pages with independent rotation', async () => {
  const bytes = await createTestDocWithPages(['First', 'Second']);
  const res = createMockRes();
  await handleSplitMergeRequest(createMockReq('POST', '/api/organize/pages', {
    pdfBase64: Buffer.from(bytes).toString('base64'),
    pages: [1, { index: 1, rotation: 90 }, 0]
  }), res);
  assert.equal(res.statusCode, 200);
  const output = await PDFDocument.load(Buffer.from(JSON.parse(res.body).pdfBase64, 'base64'));
  assert.deepEqual(output.getPages().map(p => p.getRotation().angle), [0, 90, 0]);
});

test('Repeated ranges produce distinct files and an empty range group is rejected', async () => {
  const bytes = await createTestDocWithPages(['First']);
  const splits = await SplitOps.splitPdf(bytes, '1, first');
  assert.deepEqual(splits.map(split => split.name), ['split_range_1.pdf', 'split_range_1_2.pdf']);
  await assert.rejects(() => SplitOps.splitPdf(bytes, 'even'), /contains no pages/);
});
