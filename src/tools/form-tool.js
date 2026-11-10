/**
 * Form Fields Tool (Sejda "Create forms" / Acrobat "Prepare Form")
 * Field types: Text, Text Area, Date, Checkbox, Radio Button, Dropdown, List Box, Signature.
 * New fields get Acrobat-style unique names (Text1, Check Box2, Group1/Choice1 ...),
 * editable afterwards in the field properties panel.
 */

import { store } from '../core/state-store.js';
import { uid } from '../utils/helpers.js';

const NAME_PREFIX = {
  text: 'Text', textarea: 'Text Area', date: 'Date', checkbox: 'Check Box',
  dropdown: 'Dropdown', listbox: 'List Box', signature: 'Signature', radio: 'Group'
};

const SIZE = {
  text: [0.28, 0.035], textarea: [0.35, 0.09], date: [0.2, 0.035], checkbox: [0.03, 0.022],
  radio: [0.03, 0.022], dropdown: [0.28, 0.035], listbox: [0.28, 0.1], signature: [0.3, 0.06]
};

function allFormFields() {
  const anns = store.getState().annotations || {};
  return Object.values(anns).flat().filter((a) => a && a.type === 'form');
}

/** Next free "<Prefix><n>" name across every page of the document. */
export function nextFieldName(formType, extraTaken = []) {
  const prefix = NAME_PREFIX[formType] || 'Field';
  const taken = new Set(extraTaken);
  allFormFields().forEach((a) => {
    if (a.fieldName) taken.add(a.fieldName);
    if (a.groupName) taken.add(a.groupName);
  });
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Copy of a field with a fresh id/name (Ctrl+D and "Duplicate"). Radios stay in their group. */
export function cloneFormField(ann) {
  const copy = { ...ann, id: uid('form'), x: ann.x + 0.02, y: ann.y + 0.02 };
  if (Array.isArray(ann.options)) copy.options = [...ann.options];
  if (ann.formType === 'radio') {
    const siblings = allFormFields().filter((a) => a.formType === 'radio' && a.groupName === ann.groupName);
    copy.exportValue = `Choice${siblings.length + 1}`;
    copy.checked = false;
  } else if (ann.fieldName) {
    copy.fieldName = nextFieldName(ann.formType);
  }
  return copy;
}

export class FormTool {
  static addField(formType = 'text', pageNum = 1, x = null, y = null) {
    const state = store.getState();
    let target = pageNum;
    if (state.deletedPages.has(target)) {
      for (let p = 1; p <= state.pageCount; p++) {
        if (!state.deletedPages.has(p)) {
          target = p;
          break;
        }
      }
    }

    const type = SIZE[formType] ? formType : 'text';
    const [width, height] = SIZE[type];
    let posX = x !== null ? Math.max(0.02, Math.min(0.98 - width, x)) : 0.35;
    let posY = y !== null ? Math.max(0.02, Math.min(0.98 - height, y)) : 0.5;
    if (x === null && y === null) ({ x: posX, y: posY } = FormTool.freeSlot(target, width, height));
    const isChoice = type === 'dropdown' || type === 'listbox';

    const field = {
      id: uid('form'),
      type: 'form',
      formType: type,
      x: posX,
      y: posY,
      width,
      height,
      required: false,
      readOnly: false,
      tooltip: '',
      placeholder: type === 'date' ? 'mm/dd/yyyy' : (type === 'text' || type === 'textarea' ? 'Interactive input...' : undefined),
      options: isChoice ? ['Option 1', 'Option 2', 'Option 3'] : undefined,
      value: type === 'dropdown' ? 'Option 1' : '',
      checked: false
    };

    if (type === 'radio') {
      // Keep adding to the most recent group so "Radio, Radio, Radio" builds one question
      const lastGroup = state.lastRadioGroup && allFormFields().some((a) => a.groupName === state.lastRadioGroup)
        ? state.lastRadioGroup : nextFieldName('radio');
      const siblings = allFormFields().filter((a) => a.formType === 'radio' && a.groupName === lastGroup);
      field.groupName = lastGroup;
      field.fieldName = lastGroup;
      field.exportValue = `Choice${siblings.length + 1}`;
      store.setEditorPrefs({ lastRadioGroup: lastGroup });
    } else {
      field.fieldName = nextFieldName(type);
    }
    if (type === 'date') {
      field.format = 'date';
      field.datePattern = 'mm/dd/yyyy';
    }

    store.addAnnotation(target, field);
    return field;
  }

  /** First spot (top to bottom, then a second column) where a new field overlaps no existing annotation. */
  static freeSlot(pageNum, width, height) {
    const anns = (store.getState().annotations || {})[pageNum] || [];
    const overlaps = (x, y) => anns.some((a) => a && typeof a.x === 'number' &&
      x < a.x + (a.width || 0) && x + width > a.x && y < a.y + (a.height || 0) && y + height > a.y);
    for (const x of [0.1, 0.55]) {
      for (let y = 0.12; y + height <= 0.95; y += 0.015) {
        if (!overlaps(x, y)) return { x, y };
      }
    }
    return { x: 0.35, y: 0.5 };
  }

  /** Starts a new radio group: the next radio placed begins Group<n+1>. */
  static startNewRadioGroup() {
    store.setEditorPrefs({ lastRadioGroup: null });
  }
}
