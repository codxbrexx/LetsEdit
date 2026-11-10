import { test, expect, devices } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

async function makeFixture() {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 2; i++) doc.addPage([595, 842]).drawText(`Layout fixture ${i}`, { x: 60, y: 780, size: 24 });
  const file = path.join(os.tmpdir(), `studio-layout-${process.pid}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function load(page, file) {
  await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#editor-empty-dropzone');
  await page.setInputFiles('#editor-empty-file-input', file);
  await page.waitForSelector('.pdf-page-wrap');
  await page.waitForTimeout(500);
}

const right = (page, sel) => page.locator(sel).evaluate((e) => Math.round(e.getBoundingClientRect().right));

test.describe('Studio layout – desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop breakpoints only');
  let fixture;
  test.beforeAll(async () => { fixture = await makeFixture(); });
  test.afterAll(() => { try { fs.unlinkSync(fixture); } catch { /* ignore */ } });

  for (const width of [1920, 1440, 1280, 1100]) {
    test(`navbar keeps Apply changes and the account button on screen at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await load(page, fixture);
      expect(await right(page, '#btn-save-pdf')).toBeLessThanOrEqual(width);
      expect(await right(page, '#btn-open-auth')).toBeLessThanOrEqual(width);
    });

    test(`tool row is fully reachable (no clipped left/right) at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await load(page, fixture);
      const first = await page.locator('.app-toolbar .tool-btn').first().evaluate((e) => Math.round(e.getBoundingClientRect().left));
      expect(first).toBeGreaterThanOrEqual(0);
      expect(await right(page, '#btn-toggle-find')).toBeLessThanOrEqual(width);
    });
  }

  test('Fit to Width scales the page to the viewport width', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await load(page, fixture);
    await page.click('#btn-fit-width');
    await page.waitForTimeout(400);
    const { pageW, vpW } = await page.evaluate(() => ({
      pageW: document.querySelector('.pdf-page-wrap').getBoundingClientRect().width,
      vpW: document.getElementById('document-viewport').clientWidth
    }));
    expect(Math.abs(pageW - (vpW - 48))).toBeLessThan(6);
  });

  test('Fit Page makes a whole page visible without scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await load(page, fixture);
    await page.click('#btn-fit-page');
    await page.waitForTimeout(400);
    const { pageH, vpH } = await page.evaluate(() => ({
      pageH: document.querySelector('.pdf-page-wrap').getBoundingClientRect().height,
      vpH: document.getElementById('document-viewport').clientHeight
    }));
    expect(pageH).toBeLessThanOrEqual(vpH);
  });
});

test.describe('Studio layout – phone', () => {
  // defaultBrowserType can't be overridden inside a describe block
  const { defaultBrowserType: _ignored, ...phone } = devices['Pixel 5'];
  test.use(phone);
  let fixture;
  test.beforeAll(async () => { fixture = await makeFixture(); });
  test.afterAll(() => { try { fs.unlinkSync(fixture); } catch { /* ignore */ } });

  test('the page opens fitted to the screen and the document does not scroll sideways', async ({ page }) => {
    await load(page, fixture);
    const m = await page.evaluate(() => ({
      pageW: document.querySelector('.pdf-page-wrap').getBoundingClientRect().width,
      vw: innerWidth,
      scrollW: document.documentElement.scrollWidth
    }));
    expect(m.pageW).toBeLessThanOrEqual(m.vw);
    expect(m.scrollW).toBeLessThanOrEqual(m.vw);
  });

  test('floating Apply bar does not overlap the page bar', async ({ page }) => {
    await load(page, fixture);
    const apply = await page.locator('#btn-floating-apply').boundingBox();
    const paging = await page.locator('.editor-paging-bar').boundingBox();
    const overlap = apply.y < paging.y + paging.height && apply.y + apply.height > paging.y &&
      apply.x < paging.x + paging.width && apply.x + apply.width > paging.x;
    expect(overlap).toBe(false);
  });
});
