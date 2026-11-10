/**
 * Form Builder (Sejda "Create forms" / Acrobat "Prepare Form") tests.
 * Verifies real AcroForm output: names, flags, tooltips, max length, default values,
 * option lists, radio export values, signature fields, Acrobat format/validate scripts,
 * the Studio export path and POST /api/forms/create.
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert';
import { PDFDocument, PDFName, PDFSignature, PDFTextField } from 'pdf-lib';
import { pdfEngine } from '../src/core/pdf-engine.js';
import { FormOps } from '../src/core/engine/operations/form-ops.js';
import {
  buildFieldScripts,
  sanitizeFieldName,
  addFormFieldsToPdf,
  normToPdfRect
} from '../src/core/engine/operations/form-builder-ops.js';
import { handleFormRequest } from '../server/routes/form-routes.js';

function mockReq(body) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    on(event, handler) {
      if (event === 'data' && body !== null) handler(JSON.stringify(body));
      if (event === 'end') setTimeout(handler, 0);
    }
  };
}

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: '',
    writeHead(code, headers = {}) { this.statusCode = code; Object.assign(this.headers, headers); },
    setHeader(k, v) { this.headers[k] = v; },
    end(content) { this.body = content; }
  };
}

const flagsOf = (field) => field.acroField.getFlags();
const decodedString = (field, key) => field.acroField.dict.lookup(PDFName.of(key))?.decodeText?.();
const scriptOf = (field, key) => field.acroField.dict.lookup(PDFName.of('AA'))?.lookup(PDFName.of(key))?.lookup(PDFName.of('JS'))?.decodeText?.();

describe('Form builder engine', () => {
  let blankBytes;
  before(async () => {
    const d = await PDFDocument.create();
    d.addPage([612, 792]);
    d.addPage([612, 792]);
    blankBytes = await d.save();
  });

  test('sanitizeFieldName strips hierarchy dots and control characters', () => {
    assert.strictEqual(sanitizeFieldName('billing.address\n'), 'billing_address_');
    assert.strictEqual(sanitizeFieldName('  Name  '), 'Name');
    assert.strictEqual(sanitizeFieldName(null), '');
  });

  test('normToPdfRect converts top-left normalised geometry to PDF points', () => {
    const r = normToPdfRect({ x: 0.1, y: 0.1, width: 0.5, height: 0.05 }, 600, 800);
    assert.deepStrictEqual(r, { x: 60, y: 800 - 0.15 * 800, width: 300, height: 40 });
  });

  test('buildFieldScripts emits Acrobat built-ins for each format', () => {
    assert.match(buildFieldScripts({ format: 'number', decimals: 0 }).F, /^AFNumber_Format\(0,/);
    assert.match(buildFieldScripts({ format: 'currency', currencySymbol: '€' }).K, /AFNumber_Keystroke\(2, 0, 0, 0, "€", true\)/);
    assert.match(buildFieldScripts({ format: 'percent' }).F, /AFPercent_Format/);
    assert.match(buildFieldScripts({ formType: 'date' }).F, /AFDate_FormatEx\("mm\/dd\/yyyy"\)/);
    assert.match(buildFieldScripts({ format: 'date', datePattern: 'yyyy-mm-dd' }).K, /yyyy-mm-dd/);
    assert.strictEqual(buildFieldScripts({ format: 'phone' }).F, 'AFSpecial_Format(2);');
    assert.strictEqual(buildFieldScripts({ format: 'ssn' }).K, 'AFSpecial_Keystroke(3);');
    assert.match(buildFieldScripts({ format: 'email' }).V, /event\.rc = false/);
    assert.match(buildFieldScripts({ format: 'number', min: 1, max: 10 }).V, /AFRange_Validate\(true, 1, true, 10\)/);
    assert.deepStrictEqual(buildFieldScripts({ format: 'none' }), {});
  });

  test('regex validation is safely quoted and invalid patterns are dropped', () => {
    const evil = '"\\);app\\.launchURL\\("x"\\);//'; // valid regex that tries to break out of the string
    const v = buildFieldScripts({ format: 'regex', pattern: evil }).V;
    assert.ok(v.includes(JSON.stringify(evil)), 'pattern is embedded as a JSON string literal');
    assert.ok(!v.includes('("x");'), 'quotes stay escaped, no script break-out');
    assert.deepStrictEqual(buildFieldScripts({ format: 'regex', pattern: '([unclosed' }), {});
    assert.deepStrictEqual(buildFieldScripts({ format: 'regex', pattern: '' }), {});
  });

  test('addFormFieldsToPdf creates every field type with its properties', async () => {
    const { bytes, fields } = await addFormFieldsToPdf(blankBytes, [
      { page: 1, formType: 'text', fieldName: 'Full Name', x: 0.1, y: 0.1, width: 0.4, height: 0.04,
        required: true, tooltip: 'Your legal name', maxLength: 5, defaultValue: 'Alexander', align: 'center' },
      { page: 1, formType: 'textarea', fieldName: 'Comments', x: 0.1, y: 0.2, width: 0.6, height: 0.1, readOnly: true },
      { page: 1, formType: 'date', fieldName: 'Start Date', x: 0.1, y: 0.35, width: 0.3, height: 0.04, datePattern: 'dd/mm/yyyy' },
      { page: 1, formType: 'text', fieldName: 'Amount', x: 0.5, y: 0.35, width: 0.3, height: 0.04, format: 'currency', min: 0, max: 1000 },
      { page: 1, formType: 'checkbox', fieldName: 'Agree', x: 0.1, y: 0.45, width: 0.03, height: 0.025, checked: true },
      { page: 1, formType: 'radio', fieldName: 'Plan', groupName: 'Plan', exportValue: 'Basic', x: 0.1, y: 0.5, width: 0.03, height: 0.025 },
      { page: 1, formType: 'radio', fieldName: 'Plan', groupName: 'Plan', exportValue: 'Pro', x: 0.2, y: 0.5, width: 0.03, height: 0.025, checked: true },
      { page: 2, formType: 'dropdown', fieldName: 'Country', x: 0.1, y: 0.1, width: 0.3, height: 0.04,
        options: ['USA', 'Canada', 'UK', 'Canada'], value: 'UK', editable: true },
      { page: 2, formType: 'listbox', fieldName: 'Skills', x: 0.1, y: 0.2, width: 0.3, height: 0.12,
        options: ['JS', 'Go', 'Rust'], value: ['JS', 'Rust'], multiSelect: true },
      { page: 2, formType: 'signature', fieldName: 'Signature', x: 0.1, y: 0.5, width: 0.35, height: 0.06, required: true, tooltip: 'Sign here' }
    ]);

    assert.deepStrictEqual(fields.map((f) => f.name),
      ['Full Name', 'Comments', 'Start Date', 'Amount', 'Agree', 'Plan', 'Country', 'Skills', 'Signature']);

    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    const name = form.getTextField('Full Name');
    assert.strictEqual(name.isRequired(), true);
    assert.strictEqual(name.getMaxLength(), 5);
    assert.strictEqual(name.getText(), 'Alexa', 'default value is truncated to max length');
    assert.strictEqual(decodedString(name, 'TU'), 'Your legal name');
    assert.strictEqual(decodedString(name, 'DV'), 'Alexander');
    assert.strictEqual(name.acroField.getQuadding(), 1, 'centre aligned');

    const comments = form.getTextField('Comments');
    assert.strictEqual(comments.isMultiline(), true);
    assert.strictEqual(comments.isReadOnly(), true);

    const date = form.getTextField('Start Date');
    assert.match(scriptOf(date, 'F'), /AFDate_FormatEx\("dd\/mm\/yyyy"\)/);
    assert.match(scriptOf(date, 'K'), /AFDate_KeystrokeEx/);

    const amount = form.getTextField('Amount');
    assert.match(scriptOf(amount, 'F'), /AFNumber_Format\(2, 0, 0, 0, "\$", true\)/);
    assert.match(scriptOf(amount, 'V'), /AFRange_Validate\(true, 0, true, 1000\)/);

    assert.strictEqual(form.getCheckBox('Agree').isChecked(), true);

    const plan = form.getRadioGroup('Plan');
    assert.deepStrictEqual(plan.getOptions(), ['Basic', 'Pro']);
    assert.strictEqual(plan.getSelected(), 'Pro');

    const country = form.getDropdown('Country');
    assert.deepStrictEqual(country.getOptions(), ['USA', 'Canada', 'UK'], 'duplicate options removed');
    assert.deepStrictEqual(country.getSelected(), ['UK']);
    assert.strictEqual(country.isEditable(), true);

    const skills = form.getOptionList('Skills');
    assert.strictEqual(skills.isMultiselect(), true);
    assert.deepStrictEqual(skills.getSelected().sort(), ['JS', 'Rust']);

    const sig = form.getField('Signature');
    assert.ok(sig instanceof PDFSignature, 'signature is a real /Sig field');
    assert.strictEqual(flagsOf(sig) & 2, 2, 'signature marked required');
    assert.strictEqual(decodedString(sig, 'TU'), 'Sign here');
    const sigWidget = sig.acroField.getWidgets()[0];
    assert.ok(sigWidget.dict.lookup(PDFName.of('AP')), 'signature widget has an appearance stream');
    assert.strictEqual(doc.getPages().indexOf(doc.getPages().find((p) => p.ref === sigWidget.P())), 1, 'on page 2');
  });

  test('duplicate field names are made unique instead of colliding', async () => {
    const { fields } = await addFormFieldsToPdf(blankBytes, [
      { formType: 'text', fieldName: 'Name', x: 0.1, y: 0.1 },
      { formType: 'text', fieldName: 'Name', x: 0.1, y: 0.2 },
      { formType: 'checkbox', fieldName: 'Name', x: 0.1, y: 0.3, width: 0.03, height: 0.03 }
    ]);
    assert.deepStrictEqual(fields.map((f) => f.name), ['Name', 'Name_2', 'Name_3']);
  });

  test('addFormFieldsToPdf rejects empty input', async () => {
    await assert.rejects(() => addFormFieldsToPdf(blankBytes, []), /at least one form field/);
    await assert.rejects(() => addFormFieldsToPdf(null, [{}]), /PDF document is required/);
  });

  test('form inspector reports signature fields, tooltip and max length', async () => {
    const { bytes } = await addFormFieldsToPdf(blankBytes, [
      { formType: 'text', fieldName: 'Zip', x: 0.1, y: 0.1, maxLength: 5, tooltip: 'Postal code' },
      { formType: 'signature', fieldName: 'Sig1', x: 0.1, y: 0.3, width: 0.3, height: 0.06 }
    ]);
    const info = await FormOps.inspectFormFields(bytes);
    const zip = info.fields.find((f) => f.name === 'Zip');
    assert.strictEqual(zip.maxLength, 5);
    assert.strictEqual(zip.tooltip, 'Postal code');
    assert.strictEqual(info.fields.find((f) => f.name === 'Sig1').type, 'signature');
  });
});

describe('Studio export uses the form builder', () => {
  test('named Studio form fields export with their names and properties', async () => {
    pdfEngine.rawBytes = await pdfEngine.createSamplePdf();
    const state = {
      pageCount: 2, pageOrder: [1, 2], deletedPages: new Set(), pageRotations: { 1: 0, 2: 0 },
      annotations: {
        1: [
          { id: 'a', type: 'form', formType: 'text', fieldName: 'Email', x: 0.2, y: 0.2, width: 0.3, height: 0.04, format: 'email', required: true },
          { id: 'b', type: 'form', formType: 'signature', fieldName: 'Signature1', x: 0.2, y: 0.6, width: 0.3, height: 0.06 },
          { id: 'c', type: 'form', formType: 'listbox', fieldName: 'List Box1', x: 0.2, y: 0.3, width: 0.3, height: 0.1, options: ['A', 'B'] }
        ]
      },
      watermark: null, pageNumbers: null, exportPassword: null
    };
    const doc = await PDFDocument.load(await pdfEngine.exportPdf(state));
    const form = doc.getForm();
    const email = form.getTextField('Email');
    assert.ok(email instanceof PDFTextField);
    assert.strictEqual(email.isRequired(), true);
    assert.match(scriptOf(email, 'V'), /valid email/);
    assert.ok(form.getField('Signature1') instanceof PDFSignature);
    assert.deepStrictEqual(form.getOptionList('List Box1').getOptions(), ['A', 'B']);
  });
});

describe('POST /api/forms/create', () => {
  test('adds fields and returns the new PDF', async () => {
    const d = await PDFDocument.create();
    d.addPage();
    const pdfBase64 = Buffer.from(await d.save()).toString('base64');
    const res = mockRes();
    const handled = await handleFormRequest(mockReq({
      pdfBase64,
      fields: [
        { formType: 'text', fieldName: 'Company', x: 0.1, y: 0.1 },
        { formType: 'checkbox', fieldName: 'Subscribe', x: 0.1, y: 0.2, width: 0.03, height: 0.03 }
      ]
    }), res, '/api/forms/create', 'POST');
    assert.strictEqual(handled, true);
    assert.strictEqual(res.statusCode, 200);
    const payload = JSON.parse(res.body);
    assert.strictEqual(payload.success, true);
    assert.strictEqual(payload.fieldCount, 2);
    const out = await PDFDocument.load(Buffer.from(payload.pdfBase64, 'base64'));
    assert.deepStrictEqual(out.getForm().getFields().map((f) => f.getName()).sort(), ['Company', 'Subscribe']);
  });

  test('validates the request body', async () => {
    const r1 = mockRes();
    await handleFormRequest(mockReq({ fields: [{}] }), r1, '/api/forms/create', 'POST');
    assert.strictEqual(r1.statusCode, 400);
    const r2 = mockRes();
    await handleFormRequest(mockReq({ pdfBase64: 'AAAA', fields: [] }), r2, '/api/forms/create', 'POST');
    assert.strictEqual(r2.statusCode, 400);
  });
});
