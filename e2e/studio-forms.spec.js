import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName, PDFSignature } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** Sejda "Create forms" / Acrobat "Prepare Form" in the Studio, checked against the saved PDF. */

async function makeFixture() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText('Application form', { x: 60, y: 780, size: 24 });
  const file = path.join(os.tmpdir(), `forms-fixture-${process.pid}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function openStudio(page, file) {
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#editor-empty-dropzone');
  await page.setInputFiles('#editor-empty-file-input', file);
  await page.waitForSelector('.pdf-page-wrap');
  await page.waitForTimeout(800);
}

const formFields = (page) => page.evaluate(() =>
  Object.values(window.__store.getState().annotations).flat().filter((a) => a.type === 'form')
    .map(({ formType, fieldName, groupName, exportValue, required, tooltip, maxLength, options }) =>
      ({ formType, fieldName, groupName, exportValue, required, tooltip, maxLength, options })));

test.describe('Studio form builder', () => {
  test.skip(({ isMobile }) => isMobile, 'Form building is a desktop workflow');
  let fixture;
  test.beforeAll(async () => { fixture = await makeFixture(); });
  test.afterAll(() => { try { fs.unlinkSync(fixture); } catch { /* ignore */ } });

  test('panel buttons add every field type with Acrobat-style unique names', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openStudio(page, fixture);
    await page.click('.tool-btn[data-tool="form"]');
    for (const t of ['textbox', 'textbox', 'textarea', 'date', 'checkbox', 'radio', 'radio', 'dropdown', 'listbox', 'signature']) {
      await page.click(`#opt-btn-add-${t}`);
    }
    const fields = await formFields(page);
    expect(fields.map((f) => f.fieldName)).toEqual([
      'Text1', 'Text2', 'Text Area1', 'Date1', 'Check Box1', 'Group1', 'Group1', 'Dropdown1', 'List Box1', 'Signature1'
    ]);
    expect(fields.filter((f) => f.formType === 'radio').map((f) => f.exportValue)).toEqual(['Choice1', 'Choice2']);
    await expect(page.locator('.annot-form textarea.form-field-textarea')).toHaveCount(1);
    await expect(page.locator('.annot-form .form-field-signature')).toHaveCount(1);
    await expect(page.locator('.annot-form select.form-field-listbox')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('field properties panel edits are saved into the exported AcroForm', async ({ page }) => {
    await openStudio(page, fixture);
    await page.click('.tool-btn[data-tool="form"]');
    await page.click('#opt-btn-add-textbox');
    await page.click('#opt-btn-add-dropdown');
    await page.click('#opt-btn-add-signature');

    // Select the text field and set its properties
    await page.click('.tool-btn[data-tool="select"]');
    await page.locator('.annot-form.form-type-text .form-field-input').click();
    await expect(page.locator('#opt-form-name')).toBeVisible();
    await page.fill('#opt-form-name', 'applicant.email');
    await page.press('#opt-form-name', 'Enter');
    await page.fill('#opt-form-tooltip', 'Work email');
    await page.press('#opt-form-tooltip', 'Enter');
    await page.check('#opt-form-required');
    await page.fill('#opt-form-maxlen', '60');
    await page.press('#opt-form-maxlen', 'Enter');
    await page.selectOption('#opt-form-format', 'email');

    // Dropdown options
    await page.locator('.annot-form.form-type-dropdown select').click();
    await page.fill('#opt-form-options', 'Engineering\nDesign\nSales');
    await page.locator('#opt-form-options').blur();
    await page.selectOption('#opt-form-selected', 'Design');

    const fields = await formFields(page);
    const email = fields.find((f) => f.formType === 'text');
    expect(email).toMatchObject({ fieldName: 'applicant_email', required: true, tooltip: 'Work email', maxLength: 60 });
    expect(fields.find((f) => f.formType === 'dropdown').options).toEqual(['Engineering', 'Design', 'Sales']);
    await expect(page.locator('.annot-form.form-type-text')).toHaveClass(/form-field-required/);

    await page.click('#btn-save-pdf');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-studio-download')]);
    const out = path.join(os.tmpdir(), `forms-out-${process.pid}.pdf`);
    await download.saveAs(out);
    const doc = await PDFDocument.load(fs.readFileSync(out));
    const form = doc.getForm();
    const tf = form.getTextField('applicant_email');
    expect(tf.isRequired()).toBe(true);
    expect(tf.getMaxLength()).toBe(60);
    expect(tf.acroField.dict.lookup(PDFName.of('TU')).decodeText()).toBe('Work email');
    const js = tf.acroField.dict.lookup(PDFName.of('AA')).lookup(PDFName.of('V')).lookup(PDFName.of('JS')).decodeText();
    expect(js).toContain('valid email');
    const dd = form.getDropdown('Dropdown1');
    expect(dd.getOptions()).toEqual(['Engineering', 'Design', 'Sales']);
    expect(dd.getSelected()).toEqual(['Design']);
    expect(form.getField('Signature1')).toBeInstanceOf(PDFSignature);
    fs.unlinkSync(out);
  });

  test('Ctrl+D duplicates a field with a new unique name', async ({ page }) => {
    await openStudio(page, fixture);
    await page.click('.tool-btn[data-tool="form"]');
    await page.click('#opt-btn-add-checkbox');
    await page.click('.tool-btn[data-tool="select"]');
    await page.locator('.annot-form.form-type-checkbox').click({ position: { x: 2, y: 2 } });
    await page.keyboard.press('Control+d');
    await expect.poll(async () => (await formFields(page)).map((f) => f.fieldName)).toEqual(['Check Box1', 'Check Box2']);
  });
});
