import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { SplitOps } from '../src/core/engine/operations/split-ops.js';
import { PageOperations } from '../src/core/engine/page-ops.js';
import { extractPagesFromBytes } from '../src/core/engine/text-extract.js';
import { handleSplitMergeRequest } from '../server/routes/split-merge-routes.js';
import { renderToolOptionsHtml } from '../src/components/workflow/workspace-options.js';
import { bindWorkspaceOptionsEvents } from '../src/components/workflow/workspace-options-events.js';
import { getExecuteButtonLabel } from '../src/components/workflow/workspace-renderer.js';
import { processSingleDocument } from '../src/components/workflow/workflow-executor.js';

function createMockReq(method, urlPath, body = null, headers = {}) {
  return {
    method,
    url: urlPath,
    headers: { 'content-type': 'application/json', host: 'localhost:3000', ...headers },
    on(event, handler) {
      if (event === 'data' && body !== null) {
        handler(typeof body === 'string' ? body : JSON.stringify(body));
      }
      if (event === 'end') {
        setTimeout(handler, 0);
      }
    }
  };
}

function createMockRes() {
  return {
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
}

function withTempPdf(bytes, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'split-half-test-'));
  const filePath = join(dir, 'output.pdf');
  try {
    writeFileSync(filePath, bytes);
    return fn(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function inspectWithPopplerAndQpdf(bytes) {
  return withTempPdf(bytes, (filePath) => {
    const qpdfOutput = execFileSync('/usr/bin/qpdf', ['--check', filePath], { encoding: 'utf8' });
    const pdfInfo = execFileSync('/usr/bin/pdfinfo', ['-box', filePath], { encoding: 'utf8' });
    const pdfText = execFileSync('/usr/bin/pdftotext', [filePath, '-'], { encoding: 'utf8' });
    const pagesText = pdfText
      .split('\f')
      .map(chunk => chunk.trim())
      .filter(Boolean);
    return { qpdfOutput, pdfInfo, pdfText, pagesText };
  });
}

async function createSpreadFixture({
  frontCover = null,
  backCover = null,
  spreads = [],
  spreadWidth = 1190,
  spreadHeight = 842,
  coverWidth = 595,
  coverHeight = 842,
  direction = 'vertical',
  rotateSpreads = 0
} = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);

  if (frontCover) {
    const p = doc.addPage([coverWidth, coverHeight]);
    p.drawText(frontCover, { x: 40, y: coverHeight / 2, size: 18, font });
  }

  for (const [firstLabel, secondLabel] of spreads) {
    const p = doc.addPage([spreadWidth, spreadHeight]);
    if (direction === 'vertical') {
      p.drawText(firstLabel, { x: 60, y: spreadHeight / 2, size: 18, font });
      p.drawText(secondLabel, { x: spreadWidth / 2 + 60, y: spreadHeight / 2, size: 18, font });
    } else {
      p.drawText(firstLabel, { x: 60, y: spreadHeight * 0.75, size: 18, font });
      p.drawText(secondLabel, { x: 60, y: spreadHeight * 0.25, size: 18, font });
    }
    if (rotateSpreads) {
      p.setRotation(degrees(rotateSpreads));
    }
  }

  if (backCover) {
    const p = doc.addPage([coverWidth, coverHeight]);
    p.drawText(backCover, { x: 40, y: coverHeight / 2, size: 18, font });
  }

  return doc.save();
}

describe('Split in Half - Sejda Automatic Exclusions & Booklet Re-pagination', () => {
  test('autoExclude detects narrower portrait front/back covers while splitting landscape spreads', async () => {
    const input = await createSpreadFixture({
      frontCover: 'COVER_FRONT',
      backCover: 'COVER_BACK',
      spreads: [
        ['SPREAD_1_LEFT', 'SPREAD_1_RIGHT'],
        ['SPREAD_2_LEFT', 'SPREAD_2_RIGHT']
      ]
    });

    const out = await SplitOps.splitInHalf(input, 'vertical', { autoExclude: true });
    assert.deepEqual(out.report.autoExcludedPages, [1, 4]);
    assert.deepEqual(out.report.excludedPages, [1, 4]);
    assert.equal(out.report.outputPageCount, 6);

    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPageCount(), 6);
    for (const page of doc.getPages()) {
      const media = page.getMediaBox();
      assert.equal(media.width, 595);
      assert.equal(media.height, 842);
      assert.deepEqual(page.getCropBox(), media);
    }

    const { qpdfOutput, pagesText } = inspectWithPopplerAndQpdf(out);
    assert.match(qpdfOutput, /No syntax or stream encoding errors found/);
    assert.deepEqual(pagesText, [
      'COVER_FRONT',
      'SPREAD_1_LEFT',
      'SPREAD_1_RIGHT',
      'SPREAD_2_LEFT',
      'SPREAD_2_RIGHT',
      'COVER_BACK'
    ]);
  });

  test('autoExclude detects covers even when covers outnumber spreads or share width with different aspect', async () => {
    // 2 portrait covers (595x842) + 1 landscape spread (1190x842)
    const twoCoversOneSpread = await createSpreadFixture({
      frontCover: 'FRONT',
      backCover: 'BACK',
      spreads: [['INNER_L', 'INNER_R']]
    });
    const out1 = await SplitOps.splitInHalf(twoCoversOneSpread, 'vertical', { autoExclude: true });
    assert.deepEqual(out1.report.autoExcludedPages, [1, 3]);
    assert.equal((await PDFDocument.load(out1)).getPageCount(), 4);

    // Cover scaled to match spread width (1190x1684 portrait) alongside 1190x842 spreads
    const scaledCover = await createSpreadFixture({
      frontCover: 'SCALED_COVER',
      coverWidth: 1190,
      coverHeight: 1684,
      spreads: [
        ['A_LEFT', 'A_RIGHT'],
        ['B_LEFT', 'B_RIGHT']
      ]
    });
    const out2 = await SplitOps.splitInHalf(scaledCover, 'vertical', { autoExclude: true });
    assert.deepEqual(out2.report.autoExcludedPages, [1]);
    assert.equal((await PDFDocument.load(out2)).getPageCount(), 5);
  });

  test('autoExclude combines with manual excludePages, supports horizontal splits, and avoids false positives on uniform docs', async () => {
    const mixed = await createSpreadFixture({
      frontCover: 'FRONT_COVER',
      backCover: 'BACK_COVER',
      spreads: [
        ['S1_L', 'S1_R'],
        ['MANUAL_KEEP_WHOLE_L', 'MANUAL_KEEP_WHOLE_R'],
        ['S3_L', 'S3_R']
      ]
    });

    const out = await SplitOps.splitInHalf(mixed, 'vertical', {
      excludePages: '3',
      autoExclude: true
    });
    assert.deepEqual(out.report.manualExcludedPages, [3]);
    assert.deepEqual(out.report.autoExcludedPages, [1, 5]);
    assert.deepEqual(out.report.excludedPages, [1, 3, 5]);
    assert.equal((await PDFDocument.load(out)).getPageCount(), 7);

    // Horizontal split: half-height landscape cover (842x421) + full-height double-stacked spreads (842x842? wait: 595x842)
    const horiz = await createSpreadFixture({
      frontCover: 'HORIZ_COVER',
      coverWidth: 595,
      coverHeight: 421,
      spreadWidth: 595,
      spreadHeight: 842,
      direction: 'horizontal',
      spreads: [
        ['TOP_1', 'BOTTOM_1'],
        ['TOP_2', 'BOTTOM_2']
      ]
    });
    const horizOut = await SplitOps.splitInHalf(horiz, 'horizontal', { autoExclude: true });
    assert.deepEqual(horizOut.report.autoExcludedPages, [1]);
    const horizExtracted = inspectWithPopplerAndQpdf(horizOut);
    assert.deepEqual(horizExtracted.pagesText, ['HORIZ_COVER', 'TOP_1', 'BOTTOM_1', 'TOP_2', 'BOTTOM_2']);

    // Uniform document should not auto-exclude any pages
    const uniform = await createSpreadFixture({
      spreads: [['U1_L', 'U1_R'], ['U2_L', 'U2_R']]
    });
    const uniformOut = await SplitOps.splitInHalf(uniform, 'vertical', { autoExclude: true });
    assert.deepEqual(uniformOut.report.autoExcludedPages, []);
    assert.equal((await PDFDocument.load(uniformOut)).getPageCount(), 4);
  });

  test('booklet re-pagination orders 12-page L-to-R and 8-page R-to-L saddle-stitch spreads into sequential reading order', async () => {
    // 12-page L-to-R booklet: [12,1], [2,11], [10,3], [4,9], [8,5], [6,7]
    const ltrBooklet = await createSpreadFixture({
      spreads: [
        ['PAGE_12', 'PAGE_01'],
        ['PAGE_02', 'PAGE_11'],
        ['PAGE_10', 'PAGE_03'],
        ['PAGE_04', 'PAGE_09'],
        ['PAGE_08', 'PAGE_05'],
        ['PAGE_06', 'PAGE_07']
      ]
    });

    const ltrOut = await SplitOps.splitInHalf(ltrBooklet, 'vertical', { booklet: true });
    const ltrCheck = inspectWithPopplerAndQpdf(ltrOut);
    assert.match(ltrCheck.qpdfOutput, /No syntax or stream encoding errors found/);
    assert.deepEqual(ltrCheck.pagesText, [
      'PAGE_01', 'PAGE_02', 'PAGE_03', 'PAGE_04',
      'PAGE_05', 'PAGE_06', 'PAGE_07', 'PAGE_08',
      'PAGE_09', 'PAGE_10', 'PAGE_11', 'PAGE_12'
    ]);

    // 8-page R-to-L booklet: physical sheets laid flat [1,8], [7,2], [3,6], [5,4]
    const rtlBooklet = await createSpreadFixture({
      spreads: [
        ['RTL_01', 'RTL_08'],
        ['RTL_07', 'RTL_02'],
        ['RTL_03', 'RTL_06'],
        ['RTL_05', 'RTL_04']
      ]
    });

    const rtlOut = await SplitOps.splitInHalf(rtlBooklet, 'vertical', {
      bookletMode: 'saddle-stitch',
      rightToLeft: true
    });
    const rtlCheck = inspectWithPopplerAndQpdf(rtlOut);
    assert.match(rtlCheck.qpdfOutput, /No syntax or stream encoding errors found/);
    assert.deepEqual(rtlCheck.pagesText, [
      'RTL_01', 'RTL_02', 'RTL_03', 'RTL_04',
      'RTL_05', 'RTL_06', 'RTL_07', 'RTL_08'
    ]);
  });

  test('combined autoExclude + booklet handles landscape booklet spreads with portrait front/back covers and rotated/cropped scans', async () => {
    const fullBooklet = await createSpreadFixture({
      frontCover: 'COVER_FRONT',
      backCover: 'COVER_BACK',
      spreads: [
        ['BOOK_08', 'BOOK_01'],
        ['BOOK_02', 'BOOK_07'],
        ['BOOK_06', 'BOOK_03'],
        ['BOOK_04', 'BOOK_05']
      ]
    });

    const out = await SplitOps.splitInHalf(fullBooklet, 'vertical', {
      autoExclude: true,
      booklet: true
    });

    const doc = await PDFDocument.load(out);
    assert.equal(doc.getPageCount(), 10);
    for (const page of doc.getPages()) {
      const media = page.getMediaBox();
      assert.equal(media.width, 595);
      assert.equal(media.height, 842);
      assert.deepEqual(page.getCropBox(), media);
    }

    const { qpdfOutput, pdfInfo, pagesText } = inspectWithPopplerAndQpdf(out);
    assert.match(qpdfOutput, /No syntax or stream encoding errors found/);
    assert.match(pdfInfo, /Pages:\s+10/);
    assert.deepEqual(pagesText, [
      'COVER_FRONT',
      'BOOK_01', 'BOOK_02', 'BOOK_03', 'BOOK_04',
      'BOOK_05', 'BOOK_06', 'BOOK_07', 'BOOK_08',
      'COVER_BACK'
    ]);

    // Also verify rotated (90 deg) + offset CropBox spread + portrait cover under autoExclude + booklet
    const rotDoc = await PDFDocument.create();
    const font = await rotDoc.embedFont(StandardFonts.HelveticaBold);
    const cover = rotDoc.addPage([400, 600]);
    cover.drawText('ROT_COVER', { x: 40, y: 300, size: 16, font });

    // Create 2 landscape-when-rotated-90 spreads: raw [600, 800] rotated 90 deg -> visual width 800, height 600.
    // Under 90 deg CW rotation: unrotated low Y (y < 400) is visual LEFT, unrotated high Y (y > 400) is visual RIGHT.
    const spreadPairs = [['ROT_04', 'ROT_01'], ['ROT_02', 'ROT_03']];
    for (const [leftLabel, rightLabel] of spreadPairs) {
      const sp = rotDoc.addPage([600, 800]);
      sp.setCropBox(20, 40, 560, 720);
      sp.setRotation(degrees(90));
      sp.drawText(leftLabel, { x: 200, y: 180, size: 16, font });
      sp.drawText(rightLabel, { x: 200, y: 580, size: 16, font });
    }
    const rotOut = await SplitOps.splitInHalf(await rotDoc.save(), 'vertical', {
      autoExclude: true,
      booklet: true
    });
    const rotLoaded = await PDFDocument.load(rotOut);
    assert.equal(rotLoaded.getPageCount(), 5);
    assert.deepEqual(rotLoaded.getPages().map(p => p.getRotation().angle), [0, 90, 90, 90, 90]);
    const rotExtracted = await extractPagesFromBytes(rotOut);
    assert.deepEqual(rotExtracted.map(p => p.lines[0]?.text), [
      'ROT_COVER', 'ROT_01', 'ROT_02', 'ROT_03', 'ROT_04'
    ]);
    const rotCheck = inspectWithPopplerAndQpdf(rotOut);
    assert.match(rotCheck.qpdfOutput, /No syntax or stream encoding errors found/);
  });

  test('odd spread count booklet and horizontal booklet order cleanly', async () => {
    // 3 spreads = 6 pages: [6,1], [2,5], [4,3]
    const oddSpreads = await createSpreadFixture({
      spreads: [['P6', 'P1'], ['P2', 'P5'], ['P4', 'P3']]
    });
    const outOdd = await SplitOps.splitInHalf(oddSpreads, 'vertical', { booklet: true });
    assert.deepEqual(inspectWithPopplerAndQpdf(outOdd).pagesText, ['P1', 'P2', 'P3', 'P4', 'P5', 'P6']);

    // Horizontal booklet: [4,1], [2,3]
    const horizBooklet = await createSpreadFixture({
      spreadWidth: 595,
      spreadHeight: 842,
      direction: 'horizontal',
      spreads: [['H4', 'H1'], ['H2', 'H3']]
    });
    const outHoriz = await SplitOps.splitInHalf(horizBooklet, 'horizontal', { booklet: true });
    assert.deepEqual(inspectWithPopplerAndQpdf(outHoriz).pagesText, ['H1', 'H2', 'H3', 'H4']);
  });

  test('POST /api/split/in-half supports autoExclude and booklet/bookletMode options and validates errors', async () => {
    const input = await createSpreadFixture({
      frontCover: 'API_COVER',
      backCover: 'API_BACK',
      spreads: [
        ['API_4', 'API_1'],
        ['API_2', 'API_3']
      ]
    });
    const pdfBase64 = Buffer.from(input).toString('base64');

    const res = createMockRes();
    await handleSplitMergeRequest(createMockReq('POST', '/api/split/in-half', {
      pdfBase64,
      direction: 'vertical',
      autoExclude: true,
      bookletMode: 'booklet'
    }), res);
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.success, true);
    assert.equal(body.pageCount, 6);
    assert.deepEqual(body.autoExcludedPages, [1, 4]);
    assert.equal(body.booklet, true);

    const outBytes = Buffer.from(body.pdfBase64, 'base64');
    const check = inspectWithPopplerAndQpdf(outBytes);
    assert.match(check.qpdfOutput, /No syntax or stream encoding errors found/);
    assert.deepEqual(check.pagesText, ['API_COVER', 'API_1', 'API_2', 'API_3', 'API_4', 'API_BACK']);

    const badRes = createMockRes();
    await handleSplitMergeRequest(createMockReq('POST', '/api/split/in-half', {
      pdfBase64,
      direction: 'vertical',
      options: { bookletMode: 'invalid-mode' }
    }), badRes);
    assert.equal(badRes.statusCode, 422);
  });

  test('workflow options HTML, executor branch, and PageOperations facade integrate autoExclude and booklet', async () => {
    const mockManager = {
      activeTool: { id: 'split-half', title: 'Split PDF Down the Middle' },
      uploadedFiles: [{ name: 'scan.pdf' }],
      splitHalfDirection: 'vertical',
      splitHalfPercent: 50,
      splitHalfExclude: '',
      splitHalfRightToLeft: false,
      splitHalfAutoExclude: true,
      splitHalfBooklet: true,
      splitHalfAutoExcludedPages: [1, 4]
    };

    const html = renderToolOptionsHtml(mockManager);
    assert.match(html, /id="split-half-auto-exclude"/);
    assert.match(html, /id="split-half-booklet"/);
    assert.match(html, /Detected single\/cover pages: 1, 4/);
    assert.match(getExecuteButtonLabel(mockManager), /Split in Half \(vertical, booklet, auto-exclude\)/);

    const input = await createSpreadFixture({
      frontCover: 'WF_COVER',
      spreads: [['WF_4', 'WF_1'], ['WF_2', 'WF_3']]
    });
    const result = await processSingleDocument(mockManager, mockManager.activeTool, {
      name: 'scan.pdf',
      bytes: input
    });
    assert.equal(result.name, 'Halved_scan.pdf');
    assert.deepEqual(inspectWithPopplerAndQpdf(result.bytes).pagesText, [
      'WF_COVER', 'WF_1', 'WF_2', 'WF_3', 'WF_4'
    ]);

    const analysis = await SplitOps.analyzeSplitInHalf(input, 'vertical', { autoExclude: true, booklet: true });
    assert.deepEqual(analysis.autoExcludedPages, [1]);
    assert.equal(analysis.outputPageCount, 5);
    assert.equal(typeof PageOperations.splitInHalf, 'function');
  });

  test('covers-only mode, same-orientation narrow pages, all-excluded booklet, and event bindings work cleanly', async () => {
    // 1. Same-orientation narrower single pages (842x595) vs double-wide spreads (1684x595)
    const sameOrient = await createSpreadFixture({
      frontCover: 'LAND_COVER',
      coverWidth: 842,
      coverHeight: 595,
      spreadWidth: 1684,
      spreadHeight: 595,
      spreads: [
        ['W4', 'W1'],
        ['W2', 'W3']
      ]
    });
    const outSame = await SplitOps.splitInHalf(sameOrient, 'vertical', { autoExclude: true, booklet: true });
    assert.deepEqual(outSame.report.autoExcludedPages, [1]);
    assert.deepEqual(inspectWithPopplerAndQpdf(outSame).pagesText, ['LAND_COVER', 'W1', 'W2', 'W3', 'W4']);

    // 2. autoExclude: 'covers' only excludes edge covers, keeping interior narrow page split
    const interiorDoc = await PDFDocument.create();
    const font = await interiorDoc.embedFont(StandardFonts.Helvetica);
    const p1 = interiorDoc.addPage([595, 842]);
    p1.drawText('EDGE_COVER', { x: 40, y: 400, size: 14, font });
    const p2 = interiorDoc.addPage([1190, 842]);
    p2.drawText('S_L', { x: 40, y: 400, size: 14, font });
    p2.drawText('S_R', { x: 640, y: 400, size: 14, font });
    const p3 = interiorDoc.addPage([595, 842]);
    p3.drawText('MID_L', { x: 40, y: 400, size: 14, font });
    p3.drawText('MID_R', { x: 340, y: 400, size: 14, font });
    const p4 = interiorDoc.addPage([1190, 842]);
    p4.drawText('S2_L', { x: 40, y: 400, size: 14, font });
    p4.drawText('S2_R', { x: 640, y: 400, size: 14, font });
    const interiorBytes = await interiorDoc.save();
    const outCoversOnly = await SplitOps.splitInHalf(interiorBytes, 'vertical', { autoExclude: 'covers' });
    assert.deepEqual(outCoversOnly.report.autoExcludedPages, [1]);
    assert.equal(outCoversOnly.report.outputPageCount, 7);

    // 3. All pages excluded with booklet mode preserves pages cleanly
    const allExcluded = await SplitOps.splitInHalf(sameOrient, 'vertical', { excludePages: '1-3', booklet: true });
    assert.equal((await PDFDocument.load(allExcluded)).getPageCount(), 3);

    // 4. bindWorkspaceOptionsEvents wires #split-half-auto-exclude and #split-half-booklet
    const elements = new Map();
    const makeEl = (id, init = {}) => {
      const el = { id, value: '', valueAsNumber: 50, checked: false, style: {}, textContent: '', ...init };
      elements.set(`#${id}`, el);
      return el;
    };
    const percentEl = makeEl('split-half-percent', { valueAsNumber: 50 });
    makeEl('split-half-percent-label', { value: '50%' });
    makeEl('split-half-preview-line');
    makeEl('split-half-exclude', { value: '' });
    const autoEl = makeEl('split-half-auto-exclude', { checked: false });
    const statusEl = makeEl('split-half-auto-exclude-status');
    const bookletEl = makeEl('split-half-booklet', { checked: false });
    const rtlEl = makeEl('split-half-rtl', { checked: false });
    const badgeEl = makeEl('split-half-mode-badge');
    const execEl = makeEl('btn-workspace-execute');

    const mockManager = {
      activeTool: { id: 'split-half', title: 'Split PDF Down the Middle' },
      uploadedFiles: [{ name: 'booklet.pdf', bytes: sameOrient }],
      splitHalfDirection: 'vertical',
      splitHalfPercent: 50,
      splitHalfExclude: '',
      splitHalfRightToLeft: false,
      splitHalfAutoExclude: false,
      splitHalfBooklet: false,
      splitHalfAutoExcludedPages: [],
      getExecuteButtonLabel() { return getExecuteButtonLabel(this); },
      container: {
        querySelector: (sel) => elements.get(sel) || null,
        querySelectorAll: () => []
      }
    };
    bindWorkspaceOptionsEvents(mockManager);
    assert.ok(percentEl.oninput);
    autoEl.checked = true;
    await autoEl.onchange();
    assert.equal(mockManager.splitHalfAutoExclude, true);
    assert.deepEqual(mockManager.splitHalfAutoExcludedPages, [1]);
    assert.match(statusEl.textContent, /Detected single\/cover pages: 1/);

    bookletEl.checked = true;
    await bookletEl.onchange();
    assert.equal(mockManager.splitHalfBooklet, true);
    assert.match(badgeEl.textContent, /Booklet order · Auto-exclude/);
    assert.match(execEl.textContent, /booklet, auto-exclude/);

    rtlEl.checked = true;
    await rtlEl.onchange();
    assert.equal(mockManager.splitHalfRightToLeft, true);
  });
});
