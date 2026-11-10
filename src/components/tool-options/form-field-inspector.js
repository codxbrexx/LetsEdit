/**
 * Form Field Properties Inspector (Acrobat "Prepare Form" properties / Sejda forms panel)
 * General: name, tooltip, required, read-only.
 * Text: default value, max length, font size, alignment, format & validation.
 * Choice: options (one per line), default selection, editable / multi-select.
 * Radio: group name and export value. Checkbox: checked by default.
 */

import { store } from '../../core/state-store.js';
import { Toast } from '../toast.js';
import { escapeHtml } from '../../utils/pdfjs-helpers.js';
import { sanitizeFieldName, DATE_PATTERNS } from '../../core/engine/operations/form-builder-ops.js';
import { FormTool } from '../../tools/form-tool.js';

export const FORM_TYPE_LABELS = {
  text: 'Text Field', textarea: 'Text Area', date: 'Date Field', checkbox: 'Checkbox', radio: 'Radio Button',
  dropdown: 'Dropdown', listbox: 'List Box', signature: 'Signature Field'
};

const FORMAT_LABELS = {
  none: 'None', number: 'Number', currency: 'Currency', percent: 'Percentage', date: 'Date',
  phone: 'Phone (US)', zip: 'ZIP code', zip4: 'ZIP + 4', ssn: 'Social Security Number', email: 'Email', regex: 'Custom pattern (regex)'
};

const esc = (v) => escapeHtml(String(v ?? ''));
const check = (id, label, on) => `
  <label class="flex items-center gap-2 text-xs" style="cursor:pointer;">
    <input type="checkbox" id="${id}" ${on ? 'checked' : ''} /> <span>${label}</span>
  </label>`;

function allFields() {
  return Object.values(store.getState().annotations || {}).flat().filter((a) => a && a.type === 'form');
}

export class FormFieldInspector {
  static heading(ann) {
    return FORM_TYPE_LABELS[ann.formType] || 'Form Field';
  }

  static html(ann) {
    const t = ann.formType || 'text';
    const isText = t === 'text' || t === 'textarea' || t === 'date';
    const isChoice = t === 'dropdown' || t === 'listbox';
    const fmt = ann.format || (t === 'date' ? 'date' : 'none');
    const numeric = ['number', 'currency', 'percent'].includes(fmt);
    const name = t === 'radio' ? (ann.groupName || ann.fieldName || '') : (ann.fieldName || '');

    let html = `
      <div class="opt-group">
        <label class="opt-label" for="opt-form-name">${t === 'radio' ? 'Group Name' : 'Field Name'}</label>
        <input type="text" class="input-sm w-full" id="opt-form-name" value="${esc(name)}" maxlength="120" spellcheck="false" />
        <p class="text-xs text-muted" style="margin-top:4px;">${t === 'radio' ? 'Radios with the same group name form one question.' : 'Used when exporting or importing form data (XFDF, FDF, JSON, CSV).'}</p>
      </div>
      <div class="opt-group">
        <label class="opt-label" for="opt-form-tooltip">Tooltip</label>
        <input type="text" class="input-sm w-full" id="opt-form-tooltip" value="${esc(ann.tooltip)}" placeholder="Shown when hovering the field" maxlength="300" />
      </div>
      <div class="opt-group flex flex-col gap-2">
        ${check('opt-form-required', 'Required field', ann.required)}
        ${check('opt-form-readonly', 'Read-only', ann.readOnly)}
      </div>`;

    if (t === 'radio') {
      html += `
      <div class="opt-group">
        <label class="opt-label" for="opt-form-export">Export Value</label>
        <input type="text" class="input-sm w-full" id="opt-form-export" value="${esc(ann.exportValue)}" maxlength="120" />
      </div>
      <div class="opt-group flex flex-col gap-2">
        ${check('opt-form-checked', 'Selected by default', ann.checked)}
        <button class="btn btn-outline btn-sm w-full" id="opt-form-new-group" type="button">Start a new radio group</button>
      </div>`;
    }

    if (t === 'checkbox') {
      html += `<div class="opt-group">${check('opt-form-checked', 'Checked by default', ann.checked)}</div>`;
    }

    if (isText) {
      html += `
      <div class="opt-group">
        <label class="opt-label" for="opt-form-default">Default Value</label>
        <input type="text" class="input-sm w-full" id="opt-form-default" value="${esc(ann.defaultValue)}" />
      </div>
      <div class="opt-group flex gap-2">
        ${t !== 'date' ? `<div class="flex-1">
          <label class="opt-label" for="opt-form-maxlen">Max Length</label>
          <input type="number" class="input-sm w-full" id="opt-form-maxlen" min="0" max="10000" value="${esc(ann.maxLength || '')}" placeholder="No limit" />
        </div>` : ''}
        <div class="flex-1">
          <label class="opt-label" for="opt-form-fontsize">Font Size</label>
          <input type="number" class="input-sm w-full" id="opt-form-fontsize" min="4" max="72" value="${esc(ann.fontSize || '')}" placeholder="Auto" />
        </div>
      </div>
      <div class="opt-group">
        <label class="opt-label">Alignment</label>
        <div class="segmented-control w-full" id="opt-form-align">
          ${['left', 'center', 'right'].map((a) => `<button type="button" class="segment-btn ${(ann.align || 'left') === a ? 'active' : ''}" data-align="${a}">${a[0].toUpperCase() + a.slice(1)}</button>`).join('')}
        </div>
      </div>
      <div class="opt-group">
        <label class="opt-label" for="opt-form-format">Format &amp; Validation</label>
        <select class="select-sm w-full" id="opt-form-format" ${t === 'date' ? 'disabled' : ''}>
          ${Object.entries(FORMAT_LABELS).map(([k, label]) => `<option value="${k}" ${fmt === k ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>`;

      if (numeric) {
        html += `
      <div class="opt-group flex gap-2">
        <div class="flex-1">
          <label class="opt-label" for="opt-form-decimals">Decimals</label>
          <input type="number" class="input-sm w-full" id="opt-form-decimals" min="0" max="10" value="${esc(ann.decimals ?? 2)}" />
        </div>
        ${fmt === 'currency' ? `<div class="flex-1">
          <label class="opt-label" for="opt-form-currency">Symbol</label>
          <input type="text" class="input-sm w-full" id="opt-form-currency" maxlength="4" value="${esc(ann.currencySymbol ?? '$')}" />
        </div>` : ''}
      </div>
      <div class="opt-group flex gap-2">
        <div class="flex-1">
          <label class="opt-label" for="opt-form-min">Minimum</label>
          <input type="number" class="input-sm w-full" id="opt-form-min" value="${esc(ann.min ?? '')}" placeholder="None" />
        </div>
        <div class="flex-1">
          <label class="opt-label" for="opt-form-max">Maximum</label>
          <input type="number" class="input-sm w-full" id="opt-form-max" value="${esc(ann.max ?? '')}" placeholder="None" />
        </div>
      </div>`;
      }
      if (fmt === 'date') {
        html += `
      <div class="opt-group">
        <label class="opt-label" for="opt-form-datepattern">Date Pattern</label>
        <select class="select-sm w-full" id="opt-form-datepattern">
          ${DATE_PATTERNS.map((p) => `<option value="${p}" ${(ann.datePattern || 'mm/dd/yyyy') === p ? 'selected' : ''}>${p}</option>`).join('')}
        </select>
      </div>`;
      }
      if (fmt === 'regex') {
        html += `
      <div class="opt-group">
        <label class="opt-label" for="opt-form-pattern">Pattern</label>
        <input type="text" class="input-sm w-full" id="opt-form-pattern" value="${esc(ann.pattern)}" placeholder="^[A-Z]{2}[0-9]{4}$" spellcheck="false" />
        <label class="opt-label" for="opt-form-patternmsg" style="margin-top:8px;">Error Message</label>
        <input type="text" class="input-sm w-full" id="opt-form-patternmsg" value="${esc(ann.patternMessage)}" placeholder="The value does not match the required format." />
      </div>`;
      }
    }

    if (isChoice) {
      const opts = Array.isArray(ann.options) ? ann.options : [];
      html += `
      <div class="opt-group">
        <label class="opt-label" for="opt-form-options">Options (one per line)</label>
        <textarea class="textarea-sm w-full" id="opt-form-options" rows="4">${esc(opts.join('\n'))}</textarea>
      </div>
      <div class="opt-group">
        <label class="opt-label" for="opt-form-selected">Default Selection</label>
        <select class="select-sm w-full" id="opt-form-selected">
          <option value="">(none)</option>
          ${opts.map((o) => `<option value="${esc(o)}" ${(Array.isArray(ann.value) ? ann.value.includes(o) : ann.value === o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}
        </select>
      </div>
      <div class="opt-group">
        ${t === 'dropdown' ? check('opt-form-editable', 'Allow custom text entry', ann.editable) : check('opt-form-multi', 'Allow multiple selections', ann.multiSelect)}
      </div>`;
    }

    if (t === 'signature') {
      html += `
      <div class="opt-group">
        <div class="info-callout text-xs text-muted">Adds an empty digital signature field. Recipients sign it in Acrobat, Preview, or with Sign PDF.</div>
      </div>`;
    }
    return html;
  }

  static bind(root, pageNum, ann, rerender) {
    const $ = (id) => root.querySelector(`#${id}`);
    const update = (patch) => store.updateAnnotation(pageNum, ann.id, patch);
    const onChange = (id, fn) => { const el = $(id); if (el) el.onchange = (e) => fn(e.target); };

    onChange('opt-form-name', (el) => {
      const clean = sanitizeFieldName(el.value);
      const current = ann.formType === 'radio' ? (ann.groupName || ann.fieldName) : ann.fieldName;
      if (!clean) {
        el.value = current || '';
        Toast.warning('A field name is required');
        return;
      }
      if (ann.formType === 'radio') {
        // Rename the whole group so its radios stay together
        const old = ann.groupName;
        allFields().filter((a) => a.formType === 'radio' && a.groupName === old && a.id !== ann.id)
          .forEach((a) => { a.groupName = clean; a.fieldName = clean; });
        update({ groupName: clean, fieldName: clean });
        store.setEditorPrefs({ lastRadioGroup: clean });
      } else {
        const clash = allFields().some((a) => a.id !== ann.id && (a.fieldName === clean || a.groupName === clean));
        if (clash) Toast.info(`Another field is already named "${clean}"; it will be saved as "${clean}_2"`);
        update({ fieldName: clean });
      }
      el.value = clean;
    });
    onChange('opt-form-tooltip', (el) => update({ tooltip: el.value.trim() }));
    onChange('opt-form-required', (el) => update({ required: el.checked }));
    onChange('opt-form-readonly', (el) => update({ readOnly: el.checked }));
    onChange('opt-form-export', (el) => {
      const clean = sanitizeFieldName(el.value);
      if (clean) update({ exportValue: clean });
      el.value = clean || ann.exportValue || '';
    });
    onChange('opt-form-checked', (el) => {
      if (ann.formType === 'radio' && el.checked) {
        allFields().filter((a) => a.formType === 'radio' && a.groupName === ann.groupName && a.id !== ann.id)
          .forEach((a) => { a.checked = false; });
      }
      update({ checked: el.checked });
    });
    const newGroup = $('opt-form-new-group');
    if (newGroup) newGroup.onclick = () => {
      FormTool.startNewRadioGroup();
      Toast.info('The next radio button you place starts a new group');
    };

    onChange('opt-form-default', (el) => update({ defaultValue: el.value, value: el.value }));
    onChange('opt-form-maxlen', (el) => {
      const n = Number.parseInt(el.value, 10);
      update({ maxLength: Number.isFinite(n) && n > 0 ? Math.min(10000, n) : null });
    });
    onChange('opt-form-fontsize', (el) => {
      const n = Number(el.value);
      update({ fontSize: Number.isFinite(n) && n >= 4 ? Math.min(72, n) : null });
    });
    root.querySelectorAll('#opt-form-align .segment-btn').forEach((b) => {
      b.onclick = () => { update({ align: b.dataset.align }); rerender(); };
    });
    onChange('opt-form-format', (el) => { update({ format: el.value }); rerender(); });
    onChange('opt-form-decimals', (el) => update({ decimals: Math.max(0, Math.min(10, Number.parseInt(el.value, 10) || 0)) }));
    onChange('opt-form-currency', (el) => update({ currencySymbol: el.value }));
    onChange('opt-form-min', (el) => update({ min: el.value === '' ? null : Number(el.value) }));
    onChange('opt-form-max', (el) => update({ max: el.value === '' ? null : Number(el.value) }));
    onChange('opt-form-datepattern', (el) => update({ datePattern: el.value, placeholder: el.value }));
    onChange('opt-form-pattern', (el) => {
      try {
        new RegExp(el.value);
        update({ pattern: el.value });
      } catch {
        Toast.warning('That is not a valid regular expression');
      }
    });
    onChange('opt-form-patternmsg', (el) => update({ patternMessage: el.value.trim() }));

    onChange('opt-form-options', (el) => {
      const opts = [...new Set(el.value.split('\n').map((s) => s.trim()).filter(Boolean))].slice(0, 500);
      if (!opts.length) {
        Toast.warning('Add at least one option');
        el.value = (ann.options || []).join('\n');
        return;
      }
      const keep = Array.isArray(ann.value) ? ann.value.filter((v) => opts.includes(v)) : (opts.includes(ann.value) ? ann.value : '');
      update({ options: opts, value: keep });
      rerender();
    });
    onChange('opt-form-selected', (el) => update({ value: ann.formType === 'listbox' && el.value ? [el.value] : el.value }));
    onChange('opt-form-editable', (el) => update({ editable: el.checked }));
    onChange('opt-form-multi', (el) => update({ multiSelect: el.checked }));
  }
}
