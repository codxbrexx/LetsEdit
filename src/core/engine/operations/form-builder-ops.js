/**
 * Form Builder Engine (Sejda "Create PDF forms" / Acrobat "Prepare Form")
 *
 * Turns form-field definitions into real ISO 32000 AcroForm fields:
 *   text, textarea (multi-line), date, checkbox, radio, dropdown (combo box),
 *   listbox, signature (unsigned /Sig field).
 *
 * Field properties: name, tooltip (/TU), required, read-only, default value (/DV),
 * max length, font size, alignment, options, editable combo, multi-select list,
 * radio group + export value.
 *
 * Formatting & validation (Acrobat built-ins, honoured by Acrobat, Chrome/PDFium
 * and Foxit): number, currency, percent, date, phone, zip, zip+4, SSN, email,
 * custom regular expression and numeric range.
 *
 * Shared by the Studio exporter (browser) and POST /api/forms/create (Node).
 * Field geometry uses the Studio convention: normalised 0..1, top-left origin.
 */

import { PDFDocument, PDFName, PDFHexString, TextAlignment, StandardFonts } from 'pdf-lib';

export const FORM_FIELD_TYPES = ['text', 'textarea', 'date', 'checkbox', 'radio', 'dropdown', 'listbox', 'signature'];

export const FORM_FORMATS = ['none', 'number', 'currency', 'percent', 'date', 'phone', 'zip', 'zip4', 'ssn', 'email', 'regex'];

export const DATE_PATTERNS = ['mm/dd/yyyy', 'dd/mm/yyyy', 'yyyy-mm-dd', 'mmm d, yyyy', 'dd.mm.yyyy'];

const LEGACY_PREFIX = { text: 'tf_', textarea: 'tf_', date: 'tf_', checkbox: 'cb_', dropdown: 'dd_', listbox: 'lb_', signature: 'sig_' };

/** PDF field names may not contain '.' (it denotes hierarchy) or control characters. */
export function sanitizeFieldName(name) {
  return String(name ?? '')
    .replace(/[.\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, 120);
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

const finiteOrNull = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Builds the Acrobat JavaScript for a field's format / keystroke / validate actions.
 * Pure function (exported for tests). Returns { F?, K?, V? } script strings.
 */
export function buildFieldScripts(ann = {}) {
  const fmt = FORM_FORMATS.includes(ann.format) ? ann.format : (ann.formType === 'date' ? 'date' : 'none');
  const dec = clampInt(ann.decimals, 0, 10, 2);
  const scripts = {};
  const js = (s) => JSON.stringify(String(s ?? ''));

  switch (fmt) {
    case 'number':
      scripts.F = `AFNumber_Format(${dec}, 0, 0, 0, "", true);`;
      scripts.K = `AFNumber_Keystroke(${dec}, 0, 0, 0, "", true);`;
      break;
    case 'currency': {
      const sym = js(ann.currencySymbol ?? '$');
      scripts.F = `AFNumber_Format(${dec}, 0, 0, 0, ${sym}, true);`;
      scripts.K = `AFNumber_Keystroke(${dec}, 0, 0, 0, ${sym}, true);`;
      break;
    }
    case 'percent':
      scripts.F = `AFPercent_Format(${dec}, 0);`;
      scripts.K = `AFPercent_Keystroke(${dec}, 0);`;
      break;
    case 'date': {
      const pattern = js(DATE_PATTERNS.includes(ann.datePattern) ? ann.datePattern : 'mm/dd/yyyy');
      scripts.F = `AFDate_FormatEx(${pattern});`;
      scripts.K = `AFDate_KeystrokeEx(${pattern});`;
      break;
    }
    case 'zip':   scripts.F = 'AFSpecial_Format(0);'; scripts.K = 'AFSpecial_Keystroke(0);'; break;
    case 'zip4':  scripts.F = 'AFSpecial_Format(1);'; scripts.K = 'AFSpecial_Keystroke(1);'; break;
    case 'phone': scripts.F = 'AFSpecial_Format(2);'; scripts.K = 'AFSpecial_Keystroke(2);'; break;
    case 'ssn':   scripts.F = 'AFSpecial_Format(3);'; scripts.K = 'AFSpecial_Keystroke(3);'; break;
    case 'email':
      scripts.V = 'if (event.value && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(event.value)) { app.alert("Please enter a valid email address."); event.rc = false; }';
      break;
    case 'regex': {
      const pattern = String(ann.pattern ?? '').slice(0, 500);
      if (pattern) {
        try { new RegExp(pattern); } catch { break; } // never emit a script that cannot compile
        const msg = js(ann.patternMessage || 'The value does not match the required format.');
        scripts.V = `if (event.value && !(new RegExp(${js(pattern)})).test(event.value)) { app.alert(${msg}); event.rc = false; }`;
      }
      break;
    }
    default:
      break;
  }

  // Numeric range only makes sense for numeric formats
  if (['number', 'currency', 'percent'].includes(fmt)) {
    const min = finiteOrNull(ann.min);
    const max = finiteOrNull(ann.max);
    if (min !== null || max !== null) {
      scripts.V = `AFRange_Validate(${min !== null}, ${min ?? 0}, ${max !== null}, ${max ?? 0});`;
    }
  }
  return scripts;
}

const ALIGN = { left: TextAlignment.Left, center: TextAlignment.Center, right: TextAlignment.Right };

/**
 * Creates a builder bound to one PDFDocument. Call addField() per field, in any order.
 * Names are de-duplicated (Field, Field_2, ...); radios sharing a group name join one group.
 */
export function createFormBuilder(doc, { font = null } = {}) {
  const form = doc.getForm();
  const usedNames = new Set();
  try { form.getFields().forEach((f) => usedNames.add(f.getName())); } catch { /* no form yet */ }
  const radioGroups = new Map();
  const radioValues = new Map(); // group -> Set(export values)
  let helv = font;
  const created = [];

  const uniqueName = (base) => {
    let name = base || 'Field';
    let i = 2;
    while (usedNames.has(name)) name = `${base}_${i++}`;
    usedNames.add(name);
    return name;
  };

  const setString = (field, key, value) => {
    if (value === undefined || value === null || value === '') return;
    field.acroField.dict.set(PDFName.of(key), PDFHexString.fromText(String(value)));
  };

  const applyCommon = (field, ann) => {
    if (ann.required) field.enableRequired();
    if (ann.readOnly) field.enableReadOnly();
    setString(field, 'TU', ann.tooltip);
  };

  const applyScripts = (field, ann) => {
    const scripts = buildFieldScripts(ann);
    const keys = Object.keys(scripts);
    if (!keys.length) return;
    const aa = {};
    keys.forEach((k) => {
      aa[k] = doc.context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFHexString.fromText(scripts[k]) });
    });
    field.acroField.dict.set(PDFName.of('AA'), doc.context.obj(aa));
  };

  const fontSizeFor = (ann, h, cap = 14) => {
    const explicit = Number(ann.fontSize);
    if (Number.isFinite(explicit) && explicit > 0) return Math.min(72, Math.max(4, explicit));
    return Math.max(8, Math.min(cap, h * 0.5));
  };

  async function addSignature(page, ann, rect, name) {
    if (!helv) helv = await doc.embedFont(StandardFonts.Helvetica);
    const w = Math.max(40, rect.width);
    const h = Math.max(18, rect.height);
    const fs = Math.max(6, Math.min(12, h * 0.4));
    const label = 'Sign here';
    const tx = Math.max(3, (w - helv.widthOfTextAtSize(label, fs)) / 2);
    const ty = (h - fs) / 2 + fs * 0.22;
    const content = [
      'q 0.937 0.965 1 rg 0 0 ' + w + ' ' + h + ' re f Q',
      'q 0.145 0.388 0.922 RG 1 w [3 2] 0 d 0.5 0.5 ' + (w - 1) + ' ' + (h - 1) + ' re S Q',
      'BT /F1 ' + fs + ' Tf 0.145 0.388 0.922 rg ' + tx.toFixed(2) + ' ' + ty.toFixed(2) + ' Td (' + label + ') Tj ET'
    ].join('\n');
    const ap = doc.context.register(doc.context.stream(content, {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Resources: { Font: { F1: helv.ref } }
    }));
    const flags = (ann.required ? 2 : 0) | (ann.readOnly ? 1 : 0);
    const dict = {
      Type: 'Annot', Subtype: 'Widget', FT: 'Sig',
      T: PDFHexString.fromText(name),
      Rect: [rect.x, rect.y, rect.x + w, rect.y + h],
      F: 4, P: page.ref, AP: { N: ap }
    };
    if (flags) dict.Ff = flags;
    if (ann.tooltip) dict.TU = PDFHexString.fromText(String(ann.tooltip));
    const ref = doc.context.register(doc.context.obj(dict));
    page.node.addAnnot(ref);
    form.acroForm.addField(ref);
  }

  /**
   * @param {PDFPage} page target page
   * @param {object} ann field definition (Studio form annotation shape)
   * @param {{x:number,y:number,width:number,height:number}} rect PDF points, bottom-left origin
   */
  async function addField(page, ann, rect) {
    const type = FORM_FIELD_TYPES.includes(ann.formType) ? ann.formType : 'text';
    const named = !!sanitizeFieldName(ann.fieldName);
    const box = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };

    if (type === 'radio') {
      const rawGroup = named ? sanitizeFieldName(ann.groupName || ann.fieldName) : `rg_${ann.groupName || 'default'}`;
      if (!radioGroups.has(rawGroup)) {
        const groupName = uniqueName(rawGroup);
        radioGroups.set(rawGroup, form.createRadioGroup(groupName));
        radioValues.set(rawGroup, new Set());
        created.push({ name: groupName, type: 'radio' });
      }
      const group = radioGroups.get(rawGroup);
      const values = radioValues.get(rawGroup);
      let value = sanitizeFieldName(ann.exportValue) || (named ? `Choice${values.size + 1}` : `opt_${ann.id}`);
      let i = 2;
      const base = value;
      while (values.has(value)) value = `${base}_${i++}`;
      values.add(value);
      group.addOptionToPage(value, page, { ...box, width: Math.max(12, box.width), height: Math.max(12, box.height) });
      if (ann.checked) group.select(value);
      applyCommon(group, ann);
      return group.getName();
    }

    const name = uniqueName(named ? sanitizeFieldName(ann.fieldName) : `${LEGACY_PREFIX[type]}${ann.id}`);
    created.push({ name, type });

    if (type === 'signature') {
      await addSignature(page, ann, box, name);
      return name;
    }

    if (type === 'checkbox') {
      const cb = form.createCheckBox(name);
      cb.addToPage(page, { ...box, width: Math.max(12, box.width), height: Math.max(12, box.height) });
      if (ann.checked) cb.check();
      applyCommon(cb, ann);
      return name;
    }

    if (type === 'dropdown' || type === 'listbox') {
      const opts = (Array.isArray(ann.options) && ann.options.length ? ann.options : ['Option 1', 'Option 2', 'Option 3'])
        .map((o) => String(o)).filter((o) => o.trim() !== '');
      const uniqueOpts = [...new Set(opts)];
      const field = type === 'dropdown' ? form.createDropdown(name) : form.createOptionList(name);
      const h = type === 'dropdown' ? Math.max(16, box.height) : Math.max(24, box.height);
      field.addOptions(uniqueOpts);
      if (type === 'dropdown' && ann.editable) field.enableEditing();
      if (type === 'listbox' && ann.multiSelect) field.enableMultiselect();
      field.addToPage(page, { ...box, width: Math.max(40, box.width), height: h });
      field.setFontSize(fontSizeFor(ann, type === 'dropdown' ? h : 24));
      const selected = (Array.isArray(ann.value) ? ann.value : [ann.value]).filter((v) => uniqueOpts.includes(v));
      if (selected.length) field.select(type === 'listbox' && ann.multiSelect ? selected : selected[0]);
      applyCommon(field, ann);
      return name;
    }

    // text / textarea / date
    const tf = form.createTextField(name);
    const maxLen = type === 'date' ? 0 : clampInt(ann.maxLength, 0, 10000, 0);
    if (maxLen > 0) tf.setMaxLength(maxLen);
    if (type === 'textarea') tf.enableMultiline();
    tf.addToPage(page, box);
    tf.setFontSize(type === 'textarea' && !(Number(ann.fontSize) > 0) ? 11 : fontSizeFor(ann, box.height));
    if (ALIGN[ann.align]) tf.setAlignment(ALIGN[ann.align]);
    const initial = String(ann.value || ann.defaultValue || '');
    if (initial) tf.setText(maxLen > 0 ? initial.slice(0, maxLen) : initial);
    setString(tf, 'DV', ann.defaultValue);
    applyCommon(tf, ann);
    applyScripts(tf, ann);
    return name;
  }

  return { form, addField, get created() { return created.slice(); } };
}

/** Studio normalised (top-left) geometry -> PDF points (bottom-left). */
export function normToPdfRect(ann, pageWidth, pageHeight) {
  const x = Number(ann.x) || 0;
  const y = Number(ann.y) || 0;
  const w = Number(ann.width) || 0.25;
  const h = Number(ann.height) || 0.04;
  return { x: x * pageWidth, y: pageHeight - (y + h) * pageHeight, width: w * pageWidth, height: h * pageHeight };
}

/**
 * Adds fields to an existing PDF (used by the backend and batch tooling).
 * @param {Uint8Array|ArrayBuffer} pdfBytes
 * @param {Array<object>} fields each { page (1-based), formType, fieldName, x, y, width, height, ... }
 * @returns {Promise<{ bytes: Uint8Array, fields: Array<{name:string,type:string}> }>}
 */
export async function addFormFieldsToPdf(pdfBytes, fields = []) {
  if (!pdfBytes) throw new Error('A PDF document is required.');
  if (!Array.isArray(fields) || fields.length === 0) throw new Error('Provide at least one form field.');
  if (fields.length > 2000) throw new Error('Too many form fields (max 2000).');
  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const builder = createFormBuilder(doc);
  for (const f of fields) {
    const pageIdx = clampInt(f.page ?? f.pageNum ?? 1, 1, pages.length, 1) - 1;
    const page = pages[pageIdx];
    const { width, height } = page.getSize();
    await builder.addField(page, { id: `${pageIdx + 1}_${builder.created.length + 1}`, ...f }, normToPdfRect(f, width, height));
  }
  const bytes = await doc.save();
  return { bytes, fields: builder.created };
}

export const FormBuilderOps = { createFormBuilder, addFormFieldsToPdf, buildFieldScripts, sanitizeFieldName, normToPdfRect };
