import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures');
const PAGES6 = path.join(FIX, 'pages6.pdf');
const REAL = path.join(FIX, 'real-world.pdf'); // made by Chrome: embedded CID subset fonts, like Word/InDesign output
const ANNOTATED = path.join(FIX, 'annotated.pdf');
const X3 = path.join(FIX, 'x3.pdf');
const Y3 = path.join(FIX, 'y3.pdf');

let hasPoppler = true;
try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch { hasPoppler = false; }
const pdfText = (file) => execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
const marks = (file) => (pdfText(file).match(/PAGE-[XY]?\d-MARK/g) || []).map((m) => m.replace(/PAGE-|-MARK/g, '')).join(',');

async function openTool(page, route, files) {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page.setInputFiles('#workflow-file-input', files);
  await page.waitForSelector('#btn-workspace-execute');
}

async function runTool(page, route, files, beforeRun) {
  await openTool(page, route, files);
  if (beforeRun) await beforeRun(page);
  await page.click('#btn-workspace-execute');
  await Promise.race([
    page.waitForSelector('#btn-success-download', { timeout: 60000 }),
    page.waitForSelector('.toast-error', { timeout: 60000 }).then(async (e) => { throw new Error('Tool failed: ' + (await e.textContent()).trim()); })
  ]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-success-download')]);
  const out = path.join(os.tmpdir(), `wfx-${process.pid}-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(out);
  return { file: out, name: download.suggestedFilename() };
}

test.describe('Page range handling', () => {
  test('Extract Pages builds ONE document from the typed range, in document order', async ({ page }) => {
    test.skip(!hasPoppler, 'poppler-utils not installed');
    const { file } = await runTool(page, '/extract_pages_pdf', PAGES6, async (p) => {
      await p.fill('#extract-range-input', '5-, 2');
    });
    expect((await PDFDocument.load(fs.readFileSync(file))).getPageCount()).toBe(3);
    expect(marks(file)).toBe('2,5,6');
  });

  test('Extract Pages validates the range live and blocks the button', async ({ page }) => {
    await openTool(page, '/extract_pages_pdf', PAGES6);
    await page.fill('#extract-range-input', '9');
    await expect(page.locator('#extract-range-status')).toContainText('does not exist');
    await expect(page.locator('#btn-workspace-execute')).toBeDisabled();
    await page.click('.extract-page-cell[data-page="2"]');
    await expect(page.locator('#extract-range-input')).toHaveValue('2');
    await expect(page.locator('#btn-workspace-execute')).toBeEnabled();
    await expect(page.locator('#btn-workspace-execute')).toContainText('Extract 1 Page');
  });

  test('Split explains a bad range instead of silently producing nothing', async ({ page }) => {
    await openTool(page, '/split_pdf', PAGES6);
    await page.fill('#split-range-input', '3, 12');
    await expect(page.locator('#split-range-status')).toContainText('Page 12 does not exist');
    await expect(page.locator('#btn-workspace-execute')).toBeDisabled();
    await page.fill('#split-range-input', '1-2, 6-');
    await expect(page.locator('#split-range-status')).toContainText('2 files will be created');
  });
});

test.describe('Real-world PDFs (embedded CID fonts)', () => {
  test('PDF to Text reads text that content-stream scanning cannot see', async ({ page }) => {
    const { file } = await runTool(page, '/pdf_to_text', REAL);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain('Quarterly Financial Report');
    expect(text).toContain('café, naïve, Zürich');
    expect(text).toContain('INV-2026-0042');
    expect(text).toMatch(/--- Page 2 ---/);
  });

  test('Rename by heading picks the largest text on page 1', async ({ page }) => {
    await openTool(page, '/rename_pdf', REAL);
    await expect(page.locator('#workflow-rename-input')).toHaveValue('Quarterly_Financial_Report.pdf');
    await page.click('#btn-workspace-execute');
    await page.waitForSelector('#btn-success-download');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-success-download')]);
    expect(download.suggestedFilename()).toBe('Quarterly_Financial_Report.pdf');
  });

  test('Redact really removes the text from a Chrome/Word style PDF', async ({ page }) => {
    test.skip(!hasPoppler, 'poppler-utils not installed');
    const { file } = await runTool(page, '/redact_pdf', REAL, async (p) => {
      await p.fill('#workflow-redact-keywords', 'INV-2026-0042, Finance Department');
    });
    const text = pdfText(file);
    expect(text).not.toMatch(/INV-2026-0042|Finance Department/);
    expect(fs.readFileSync(file).toString('latin1')).not.toMatch(/INV-2026-0042|Finance Department/);
    expect(execFileSync('pdfimages', ['-list', file], { encoding: 'utf8' })).toMatch(/image/); // flattened pages are images
  });

  test('Redact only flattens pages that matched; other pages keep selectable text', async ({ page }) => {
    test.skip(!hasPoppler, 'poppler-utils not installed');
    const { file } = await runTool(page, '/redact_pdf', PAGES6, async (p) => {
      await p.fill('#workflow-redact-keywords', 'secret3, secret5');
    });
    expect((await PDFDocument.load(fs.readFileSync(file))).getPageCount()).toBe(6);
    expect(pdfText(file)).not.toMatch(/secret3|secret5/);
    expect(marks(file)).toBe('1,2,4,6');
  });

  test('Redact with no match says so instead of faking success', async ({ page }) => {
    await openTool(page, '/redact_pdf', PAGES6);
    await page.fill('#workflow-redact-keywords', 'zzz-not-in-document');
    await page.evaluate(() => { window.__wfm.redactPatterns = []; });
    await page.click('#btn-workspace-execute');
    await expect(page.locator('.toast-error')).toContainText('Nothing was redacted');
    await expect(page.locator('#btn-success-download')).toHaveCount(0);
  });

  test('Redact keyword lists keep amounts like $500,000 whole', async ({ page }) => {
    await openTool(page, '/redact_pdf', PAGES6);
    await page.fill('#workflow-redact-keywords', 'secret1, $500,000');
    await page.click('#btn-redact-scan-now');
    await expect(page.locator('#redact-scan-summary')).toContainText('Keyword: secret1');
    await expect(page.locator('#redact-scan-summary')).not.toContainText('Keyword: 000');
  });
});

test.describe('Other tools', () => {
  test('Remove Annotations keeps hyperlinks and form fields by default', async ({ page }) => {
    const { file } = await runTool(page, '/remove_annotations_pdf', ANNOTATED);
    const doc = await PDFDocument.load(fs.readFileSync(file));
    const annots = doc.getPage(0).node.lookup(PDFName.of('Annots'));
    const subtypes = annots.asArray().map((r) => doc.context.lookup(r).get(PDFName.of('Subtype')).toString()).sort();
    expect(subtypes).toEqual(['/Link', '/Widget']);
    expect(doc.getForm().getTextField('name').getText()).toBe('keep-me');
  });

  test('N-up 2-up produces landscape sheets (panel sends orientation "auto")', async ({ page }) => {
    const { file } = await runTool(page, '/nup_pdf', PAGES6);
    const doc = await PDFDocument.load(fs.readFileSync(file));
    expect(doc.getPageCount()).toBe(3);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
  });

  test('Organize: the delete (x) button is clickable and the saved file reflects it', async ({ page }) => {
    await openTool(page, '/organize_pdf', PAGES6);
    await page.waitForSelector('.organize-page-card');
    await page.click('[data-del-page="1"]');
    await expect(page.locator('.organize-page-card')).toHaveCount(5);
    await page.click('#btn-workspace-execute');
    await page.waitForSelector('#btn-success-download');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-success-download')]);
    const out = path.join(os.tmpdir(), `wfx-org-${process.pid}.pdf`);
    await download.saveAs(out);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBe(5);
  });

  test('Alternate & Mix interleaves in natural order unless "reverse" is ticked', async ({ page }) => {
    test.skip(!hasPoppler, 'poppler-utils not installed');
    const plain = await runTool(page, '/alternate_mix_pdf', [X3, Y3]);
    expect(marks(plain.file)).toBe('X1,Y1,X2,Y2,X3,Y3');
    const reversed = await runTool(page, '/alternate_mix_pdf', [X3, Y3], async (p) => { await p.check('#workflow-alternate-reverse'); });
    expect(marks(reversed.file)).toBe('X1,Y3,X2,Y2,X3,Y1');
  });

  test('Header & Footer starts neutral, and macro presets do not break the page', async ({ page }) => {
    test.skip(!hasPoppler, 'poppler-utils not installed');
    const { file } = await runTool(page, '/header_footer_pdf', PAGES6);
    const text = pdfText(file);
    expect(text).toContain('Page 2 of 6');
    expect(text).not.toMatch(/CONFIDENTIAL/);

    await openTool(page, '/header_footer_pdf', PAGES6);
    await page.click('.hf-preset-btn[data-preset="formal"]');
    await expect(page.locator('#hf-in-center-header')).toHaveValue('<<Title>>'); // panel re-rendered with the preset
    await expect(page.locator('.workflow-sidebar-card')).toHaveCount(1); // used to vanish: raw "<<Title>>" was parsed as a tag
  });

  test('Header & Footer with every zone empty says what to do', async ({ page }) => {
    await openTool(page, '/header_footer_pdf', PAGES6);
    await page.fill('#hf-in-center-footer', '');
    await page.click('#btn-workspace-execute');
    await expect(page.locator('.toast-error')).toContainText('at least one header or footer zone');
  });
});
