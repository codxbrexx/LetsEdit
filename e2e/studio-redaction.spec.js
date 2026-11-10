import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REAL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'real-world.pdf');

let hasPoppler = true;
try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch { hasPoppler = false; }

test('Studio black redaction permanently removes text under the box (CID-font PDF)', async ({ page }) => {
  test.skip(!hasPoppler, 'poppler-utils not installed');
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#editor-empty-dropzone');
  await page.setInputFiles('#editor-empty-file-input', REAL);
  await page.waitForSelector('.pdf-page-wrap');
  await page.waitForTimeout(1200);

  await page.click('.tool-btn[data-tool="whiteout"]');
  await page.click('input[name=whiteout-mode][value=black]');
  const span = await page.locator('.text-item', { hasText: 'Prepared by' }).first().boundingBox();
  const y = span.y + span.height / 2;
  await page.mouse.move(span.x + span.width * 0.2, y - 4);
  await page.mouse.down();
  await page.mouse.move(span.x + span.width * 0.55, y + 6, { steps: 8 });
  await page.mouse.up();

  await page.click('#btn-save-pdf');
  await page.waitForSelector('#btn-studio-download', { timeout: 30000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-studio-download')]);
  const out = path.join(os.tmpdir(), `studio-redact-${process.pid}.pdf`);
  await download.saveAs(out);

  const text = execFileSync('pdftotext', [out, '-'], { encoding: 'utf8' });
  expect(text).not.toContain('Finance Department');
  expect(text).toContain('INV-2026-0042'); // page 2 had no redaction, so it keeps its text
  expect(fs.readFileSync(out).toString('latin1')).not.toContain('Finance Department');
});
