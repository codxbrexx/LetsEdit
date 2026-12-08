import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures');
const PHOTO_PDF = path.join(FIX, 'photo-report.pdf');
const LOCKED_PDF = path.join(FIX, 'encrypted', 'pypdf-aes256.pdf');
const UNICODE_HTML = path.join(FIX, 'unicode.html');
const PHOTO_JPG = path.join(FIX, 'photo-small.jpg');

async function plainPdf(pages = 3) {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) doc.addPage([595, 842]).drawText(`Workflow fixture page ${i}`, { x: 60, y: 780, size: 22 });
  const file = path.join(os.tmpdir(), `wf-${process.pid}-${pages}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function makeFormPdf() {
  const doc = await PDFDocument.create();
  const p = doc.addPage([595, 842]);
  p.drawText('Application Form', { x: 50, y: 780, size: 20 });
  const form = doc.getForm();
  form.createTextField('full_name').addToPage(p, { x: 120, y: 722, width: 200, height: 22 });
  form.createCheckBox('agree').addToPage(p, { x: 120, y: 686, width: 16, height: 16 });
  const dd = form.createDropdown('country');
  dd.addOptions(['India', 'France', 'Brazil']);
  dd.addToPage(p, { x: 120, y: 642, width: 160, height: 22 });
  doc.setTitle('Form doc'); doc.setAuthor('Alice'); doc.setSubject('Subject'); doc.setKeywords(['k1']);
  const file = path.join(os.tmpdir(), `wf-form-${process.pid}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function runTool(page, route, files, beforeRun) {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await page.setInputFiles('#workflow-file-input', files);
  await page.waitForSelector('#btn-workspace-execute');
  if (beforeRun) await beforeRun(page);
  await page.click('#btn-workspace-execute');
  await Promise.race([
    page.waitForSelector('#btn-success-download', { timeout: 45000 }),
    page.waitForSelector('.toast-error', { timeout: 45000 }).then(async (e) => { throw new Error('Tool failed: ' + (await e.textContent()).trim()); })
  ]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-success-download')]);
  const out = path.join(os.tmpdir(), `wf-out-${process.pid}-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(out);
  return out;
}

test.describe('Workflow tools (real output checks)', () => {
  let plain;
  test.beforeAll(async () => { plain = await plainPdf(3); });

  test('Compress PDF really shrinks an image-heavy PDF and keeps every page', async ({ page }) => {
    const out = await runTool(page, '/compress_pdf', PHOTO_PDF, async (p) => {
      const slider = p.getByRole('slider', { name: 'Compression strength' });
      await expect(slider).toHaveAttribute('max', '50');
      await expect(slider).toHaveValue('50');
    });
    const before = fs.statSync(PHOTO_PDF).size;
    const after = fs.statSync(out).size;
    expect(after).toBeGreaterThan(1000); // regression: used to download a 9-byte file
    expect(after).toBeLessThan(before * 0.8);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBe(2);
  });

  test('Compress PDF at zero keeps the original JPEG and limits small PDFs to lossless', async ({ page }) => {
    const out = await runTool(page, '/compress_pdf', PHOTO_PDF, async (p) => {
      const slider = p.getByRole('slider', { name: 'Compression strength' });
      await slider.focus();
      await slider.press('Home');
      await expect(slider).toHaveValue('0');
      await expect(p.locator('output[for="workflow-compression-strength"]')).toHaveText('Lossless');
    });
    const imageBytes = async (file) => {
      const doc = await PDFDocument.load(fs.readFileSync(file));
      return doc.context.enumerateIndirectObjects().find(([, obj]) =>
        obj.dict?.get(PDFName.of('Subtype')) === PDFName.of('Image')
      )[1].getContents();
    };
    expect(Buffer.from(await imageBytes(out)).equals(Buffer.from(await imageBytes(PHOTO_PDF)))).toBe(true);

    await page.goto('/compress_pdf', { waitUntil: 'domcontentloaded' });
    await page.setInputFiles('#workflow-file-input', plain);
    const slider = page.getByRole('slider', { name: 'Compression strength' });
    await expect(slider).toBeDisabled();
    await expect(slider).toHaveValue('0');
  });

  test('Protect PDF produces a genuinely encrypted AES-256 file; Unlock restores it', async ({ page }) => {
    const protectedFile = await runTool(page, '/protect_pdf', plain, async (p) => {
      await p.fill('#protect-pwd-input', 'S3cret!pass');
      await p.fill('#protect-conf-input', 'S3cret!pass');
    });
    const head = fs.readFileSync(protectedFile).toString('latin1');
    expect(head).toMatch(/\/Encrypt/);
    expect(head).toMatch(/AESV3/);
    await expect(PDFDocument.load(fs.readFileSync(protectedFile))).rejects.toThrow(/encrypted/i);

    const unlocked = await runTool(page, '/unlock_pdf', protectedFile, async (p) => {
      await p.fill('#workflow-unlock-password', 'S3cret!pass');
    });
    const doc = await PDFDocument.load(fs.readFileSync(unlocked)); // would throw if still encrypted
    expect(doc.getPageCount()).toBe(3);
  });

  test('Unlock with a wrong password shows an error instead of a broken file', async ({ page }) => {
    await page.goto('/unlock_pdf', { waitUntil: 'domcontentloaded' });
    await page.setInputFiles('#workflow-file-input', LOCKED_PDF);
    await page.waitForSelector('#btn-workspace-execute');
    await page.fill('#workflow-unlock-password', 'definitely-wrong');
    await page.click('#btn-workspace-execute');
    await expect(page.locator('.toast-error')).toContainText(/password/i);
    await expect(page.locator('#btn-success-download')).toHaveCount(0);
  });

  test('uploading a locked PDF to another tool asks for the password and then works', async ({ page }) => {
    await page.goto('/rotate_pdf', { waitUntil: 'domcontentloaded' });
    await page.setInputFiles('#workflow-file-input', LOCKED_PDF);
    await page.waitForSelector('#pwd-prompt-input');

    await page.fill('#pwd-prompt-input', 'nope');
    await page.keyboard.press('Enter');
    await expect(page.locator('#pwd-prompt-error')).toContainText(/incorrect/i);

    await page.fill('#pwd-prompt-input', 'user1');
    await page.keyboard.press('Enter');
    await expect(page.locator('#btn-workspace-execute')).toBeVisible();
    await expect(page.locator('#pwd-prompt-input')).toHaveCount(0);
  });

  test('Header & Footer success screen keeps its download button (macros contain < and >)', async ({ page }) => {
    const out = await runTool(page, '/header-footer', plain);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBe(3);
  });

  test('PDF to JPG renders every page into a ZIP', async ({ page }) => {
    const out = await runTool(page, '/pdf_to_jpg', plain);
    const buf = fs.readFileSync(out);
    expect(buf.subarray(0, 2).toString()).toBe('PK');
    expect(buf.length).toBeGreaterThan(3000);
  });

  test('PDF to PDF/A completes', async ({ page }) => {
    const out = await runTool(page, '/pdf_to_pdfa', plain);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBe(3);
  });

  test('HTML to PDF survives characters outside the standard PDF fonts', async ({ page }) => {
    const out = await runTool(page, '/html_to_pdf', UNICODE_HTML);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBeGreaterThanOrEqual(1);
  });

  test('Rotate PDF applies the rotation to every page', async ({ page }) => {
    const out = await runTool(page, '/rotate_pdf', plain);
    const doc = await PDFDocument.load(fs.readFileSync(out));
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90, 90, 90]);
  });

  test('Rotate PDF exports the cumulative preview rotation for selected pages', async ({ page }) => {
    const out = await runTool(page, '/rotate_pdf', plain, async (p) => {
      await p.click('#btn-batch-rotate-right');
      await p.click('#btn-batch-rotate-right');
      await p.fill('#rotate-page-range', '2');
    });
    const doc = await PDFDocument.load(fs.readFileSync(out));
    expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([0, 180, 0]);
  });

  test('Merge PDF combines two documents', async ({ page }) => {
    const two = await plainPdf(2);
    const out = await runTool(page, '/merge_pdf', [plain, two]);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBe(5);
  });

  test('Batch: compressing two files with the same name keeps both in the ZIP', async ({ page }) => {
    const second = { name: path.basename(PHOTO_PDF), mimeType: 'application/pdf', buffer: fs.readFileSync(plain) };
    const first = { ...second, buffer: fs.readFileSync(PHOTO_PDF) };
    const out = await runTool(page, '/compress_pdf', [first, second]);
    const zip = await JSZip.loadAsync(fs.readFileSync(out));
    const photo = await zip.file('Compressed_photo-report.pdf').async('uint8array');
    const text = await zip.file('Compressed_photo-report_2.pdf').async('uint8array');
    expect(photo.length).toBeLessThan(fs.statSync(PHOTO_PDF).size);
    expect(text.length).toBeLessThanOrEqual(fs.statSync(plain).size);
    expect((await PDFDocument.load(photo)).getPageCount()).toBe(2);
    expect((await PDFDocument.load(text)).getPageCount()).toBe(3);
  });

  test('PDF to JPG honours a page range (regression: detached ArrayBuffer crash)', async ({ page }) => {
    const out = await runTool(page, '/pdf_to_jpg', plain, async (p) => {
      await p.fill('#image-pagerange-input', '1-2');
    });
    const zip = await JSZip.loadAsync(fs.readFileSync(out));
    expect(Object.keys(zip.files).filter((n) => /\.(jpe?g|png)$/i.test(n))).toHaveLength(2);
  });

  test('Watermark in image mode without an image explains what is missing', async ({ page }) => {
    await page.goto('/watermark_pdf', { waitUntil: 'domcontentloaded' });
    await page.setInputFiles('#workflow-file-input', plain);
    await page.waitForSelector('#btn-workspace-execute');
    await page.locator('button', { hasText: 'Image Stamp' }).click();
    await page.click('#btn-workspace-execute');
    await expect(page.locator('.toast-error')).toContainText(/Choose a PNG or JPG image/);
    await expect(page.locator('#btn-success-download')).toHaveCount(0);
  });

  test('Edit Metadata: 1-Click Privacy Strip removes author/title/subject/keywords from the file', async ({ page }) => {
    const form = await makeFormPdf();
    const out = await runTool(page, '/edit_pdf_metadata', form, async (p) => {
      await p.click('#meta-btn-strip-all');
    });
    const doc = await PDFDocument.load(fs.readFileSync(out), { updateMetadata: false });
    expect(doc.getTitle() || '').toBe('');
    expect(doc.getAuthor() || '').toBe('');
    expect(doc.getSubject() || '').toBe('');
    expect(doc.getKeywords() || '').toBe('');
  });

  test('Scan Document: auto-enhance really processes the image (and can be turned off)', async ({ page }) => {
    const enhanced = await runTool(page, '/scan_pdf', PHOTO_JPG);
    const raw = await runTool(page, '/scan_pdf', PHOTO_JPG, async (p) => { await p.uncheck('#chk-scan-contrast'); });
    expect(fs.statSync(enhanced).size).not.toBe(fs.statSync(raw).size);
  });

  test('Redact: keyword removes the matching text from the file', async ({ page }) => {
    const out = await runTool(page, '/redact_pdf', plain, async (p) => {
      await p.fill('#workflow-redact-keywords', 'fixture');
    });
    const raw = Buffer.from(fs.readFileSync(out)).toString('latin1');
    expect(raw.includes('Workflow fixture')).toBe(false);
    expect((await PDFDocument.load(fs.readFileSync(out))).getPageCount()).toBe(3);
  });

  test('Fill & Sign form fields, then Flatten leaves the answers as plain page content', async ({ page }) => {
    const form = await makeFormPdf();
    const filled = await runTool(page, '/fill_pdf', form, async (p) => {
      await p.locator('.workflow-sidebar-card input[type=text]').first().fill('Jane Doe');
      await p.locator('.workflow-sidebar-card input[type=checkbox]:not(#chk-form-flatten)').first().check();
      await p.locator('.workflow-sidebar-card select').first().selectOption({ index: 2 });
    });
    const f = (await PDFDocument.load(fs.readFileSync(filled))).getForm();
    expect(f.getTextField('full_name').getText()).toBe('Jane Doe');
    expect(f.getCheckBox('agree').isChecked()).toBe(true);
    expect(f.getDropdown('country').getSelected()).toEqual(['Brazil']);

    const flat = await runTool(page, '/flatten_pdf', filled);
    expect((await PDFDocument.load(fs.readFileSync(flat))).getForm().getFields()).toHaveLength(0);
  });

  test('Word to PDF: the US Letter button really switches the page size', async ({ page }) => {
    const a4 = await runTool(page, '/word_to_pdf', path.join(FIX, 'sample.docx'));
    const letter = await runTool(page, '/word_to_pdf', path.join(FIX, 'sample.docx'), async (p) => {
      await p.locator('.btn-word-size[data-size="letter"]').click();
    });
    const size = async (f) => (await PDFDocument.load(fs.readFileSync(f))).getPage(0).getSize();
    const a = await size(a4);
    const l = await size(letter);
    expect(Math.round(a.width)).toBe(595);
    expect(Math.round(l.width)).toBe(612);
    expect(Math.round(l.height)).toBe(792);
  });
});
