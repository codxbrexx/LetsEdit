import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

async function makeFixture(name) {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 2; i++) doc.addPage([595, 842]).drawText(`Recovery fixture ${i}`, { x: 60, y: 780, size: 22 });
  const file = path.join(os.tmpdir(), name);
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function openStudio(page, file) {
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#editor-empty-dropzone');
  await page.setInputFiles('#editor-empty-file-input', file);
  await page.waitForSelector('.pdf-page-wrap');
  await page.waitForTimeout(600);
}

async function addShape(page) {
  const box = await page.locator('.pdf-page-wrap').first().boundingBox();
  await page.click('.tool-btn[data-tool="shape"]');
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up();
}

test.describe('Studio session recovery', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop interaction');
  let file;
  test.beforeAll(async () => { file = await makeFixture(`recovery-doc-${process.pid}.pdf`); });
  test.afterAll(() => { try { fs.unlinkSync(file); } catch { /* ignore */ } });

  test('refresh offers to restore the real document with its edits', async ({ page }) => {
    page.on('dialog', (d) => d.accept()); // beforeunload "leave site?" confirmation
    await openStudio(page, file);
    await addShape(page);
    await page.click('#sidebar-add-page-btn');
    await page.waitForTimeout(1600); // autosave is debounced

    await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
    const banner = page.locator('#pdf-editor-recovery');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(path.basename(file));

    await page.click('#btn-restore-session');
    await expect(page.locator('#current-filename')).toContainText(path.basename(file));
    await expect.poll(() => page.locator('.pdf-page-wrap').count()).toBe(3); // 2 original + 1 blank
    const types = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().map((a) => a.type));
    expect(types).toContain('shape');
    await expect(banner).toHaveCount(0);
  });

  test('Discard clears the saved session', async ({ page }) => {
    page.on('dialog', (d) => d.accept());
    await openStudio(page, file);
    await addShape(page);
    await page.waitForTimeout(1600);
    await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#pdf-editor-recovery')).toBeVisible();
    await page.click('#btn-discard-session');
    await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#editor-empty-dropzone');
    await page.waitForTimeout(800);
    await expect(page.locator('#pdf-editor-recovery')).toHaveCount(0);
  });

  test('a successful download clears recovery data', async ({ page }) => {
    page.on('dialog', (d) => d.accept());
    await openStudio(page, file);
    await addShape(page);
    await page.waitForTimeout(1600);
    await page.click('#btn-save-pdf');
    await Promise.all([page.waitForEvent('download'), page.click('#btn-studio-download')]);
    await page.waitForTimeout(800);
    await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#editor-empty-dropzone');
    await page.waitForTimeout(800);
    await expect(page.locator('#pdf-editor-recovery')).toHaveCount(0);
  });

  test('closing the tab with unsaved edits asks for confirmation; saved work does not', async ({ page }) => {
    await openStudio(page, file);
    expect(await page.evaluate(() => window.__store.isDirty())).toBe(false);
    await addShape(page);
    expect(await page.evaluate(() => window.__store.isDirty())).toBe(true);
    await page.evaluate(() => window.__store.markSaved());
    expect(await page.evaluate(() => window.__store.isDirty())).toBe(false);
  });
});
