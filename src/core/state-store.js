/**
 * Central State Store for PDF Editor
 * Manages document metadata, annotations per page, undo/redo, and autosave.
 */

/**
 * Copy the annotation map for undo history.
 * Annotation objects and their mutable arrays (points, options) are copied; large immutable strings such as
 * image data URLs are shared by reference instead of being duplicated for each of the 30 history entries.
 */
export function cloneAnnotations(map) {
  const out = {};
  for (const [page, list] of Object.entries(map || {})) {
    out[page] = (list || []).map((a) => {
      const copy = { ...a };
      if (Array.isArray(a.points)) copy.points = a.points.map((pt) => ({ ...pt }));
      if (Array.isArray(a.options)) copy.options = [...a.options];
      return copy;
    });
  }
  return out;
}

export class StateStore {
  constructor() {
    this.editVersion = 0;   // bumps on every mutation (all mutations go through saveSnapshot / undo / redo)
    this.savedVersion = 0;  // editVersion at the last successful export
    this.subscribers = new Set();
    this.reset();
  }

  reset() {
    this.state = {
      file: null,              // File object or null
      filename: 'Untitled.pdf',
      pdfBytes: null,          // ArrayBuffer of the source PDF
      pageCount: 0,
      scale: 1.2,              // Zoom scale
      activeTool: 'select',    // 'select', 'text', 'draw', 'highlight', 'whiteout', 'shape', 'sign', 'image', 'form'
      subTool: null,
      activeColor: '#000000',
      activeHighlightColor: '#ffe14d', // highlighter has its own colour/width so it never inherits the black pen
      activeHighlightWidth: 16,
      activeHighlightMode: 'smart', // 'smart' snaps to the words under the drag; 'freehand' paints a free stroke
      activeMarkupStyle: 'highlight', // 'highlight' | 'underline' | 'strikeout' (smart mode)
      activeMarkupColors: { highlight: '#ffe14d', underline: '#dc2626', strikeout: '#dc2626' },
      activeRedactMode: 'white', // 'white' = whiteout box, 'black' = black redaction box
      activeFontSize: 16,
      activeFontFamily: 'Helvetica',
      activeFontId: 'Helvetica',
      activeBold: false,
      activeItalic: false,
      activeUnderline: false,
      activeStrikethrough: false,
      activeTextAlign: 'left',
      activeTextBgColor: 'transparent',
      activeOpacity: 1.0,
      activeStrokeWidth: 2,
      activeFillColor: 'transparent',
      pageRotations: {},       // pageNum (1-based) -> rotation (0, 90, 180, 270)
      pageOrder: [],           // array of page numbers representing active sequence, e.g. [1, 2, 3]
      originalPageCount: 0,    // pages in the loaded PDF (logical pages above this are duplicates / blanks)
      pageSources: {},         // logicalPage -> original page it shows (0 = blank). Missing = identity
      deletedPages: new Set(), // Set of deleted page numbers
      annotations: {},         // pageNum -> array of annotation items
      watermark: null,         // { text, opacity, rotation, color, fontSize }
      pageNumbers: null,       // { format, position }
      exportPassword: null,    // { userPassword, ownerPassword }
      metadata: {              // PDF document properties
        title: '',
        author: '',
        subject: '',
        keywords: '',
        creator: 'PDF Studio Pro',
        producer: 'PDF Studio Vector Engine'
      },
      cropSettings: null,      // { top: 0, right: 0, bottom: 0, left: 0, applyToAll: true, pageNum: 1 }
      batesNumbering: null,    // { prefix, startNumber, digits, suffix, position, fontSize, color }
      flattenForms: false,     // whether to flatten interactive AcroForm fields
      history: [],             // Undo stack
      future: [],              // Redo stack
      user: typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('pdf_user') || 'null') : null,
      isSearching: false,
      searchQuery: '',
      replaceQuery: '',
      searchResults: []
    };
  }

  getState() {
    return this.state;
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  notify(event, payload) {
    this.subscribers.forEach(cb => {
      try {
        cb(event, this.state, payload);
      } catch (err) {
        console.error('Subscriber error:', err);
      }
    });
  }

  setTool(tool, subTool = null) {
    this.state.activeTool = tool;
    this.state.subTool = subTool;
    if (typeof document !== 'undefined' && document.body) {
      document.body.dataset.activeTool = tool;
    }
    this.notify('tool-changed', { tool, subTool });
  }

  setScale(scale) {
    this.state.scale = Math.min(Math.max(scale, 0.4), 3.0);
    this.notify('scale-changed', { scale: this.state.scale });
  }

  setDocument(pdfBytes, filename = 'document.pdf', pageCount = 0) {
    this.saveSnapshot('Load Document');
    const safeBytes = pdfBytes instanceof ArrayBuffer
      ? pdfBytes.slice(0)
      : (pdfBytes?.buffer ? pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) : pdfBytes);
    this.state.pdfBytes = safeBytes;
    this.state.filename = filename;
    this.state.pageCount = pageCount;
    this.state.originalPageCount = pageCount;
    this.state.pageSources = {};
    this.state.pageRotations = {};
    this.state.pageOrder = [];
    this.state.deletedPages = new Set();
    this.state.annotations = {};
    for (let i = 1; i <= pageCount; i++) {
      this.state.pageOrder.push(i);
      this.state.annotations[i] = [];
      this.state.pageRotations[i] = 0;
    }
    this.notify('document-loaded', { pageCount, filename, pageOrder: this.state.pageOrder });
  }

  reorderPages(fromIndex, toIndex) {
    this.saveSnapshot('Reorder Pages');
    const [moved] = this.state.pageOrder.splice(fromIndex, 1);
    this.state.pageOrder.splice(toIndex, 0, moved);
    this.notify('pages-reordered', { pageOrder: this.state.pageOrder });
  }

  /** True when the document differs from the file that was loaded (annotations or page changes). */
  hasEdits() {
    const st = this.state;
    if (!st.pdfBytes) return false;
    return Object.values(st.annotations || {}).some(l => l && l.length) ||
      Object.keys(st.pageSources || {}).length > 0 ||
      st.deletedPages.size > 0 ||
      Object.values(st.pageRotations || {}).some(r => r) ||
      st.pageOrder.some((pg, i) => pg !== i + 1);
  }

  /** Unsaved = edited since load and since the last successful export. */
  isDirty() {
    return this.hasEdits() && this.editVersion !== this.savedVersion;
  }

  markSaved() {
    this.savedVersion = this.editVersion;
    this.notify('document-saved', {});
  }

  /** The serialisable part of the editing session (used for crash/refresh recovery). */
  getSessionSnapshot() {
    const st = this.state;
    return {
      pageCount: st.pageCount,
      originalPageCount: st.originalPageCount,
      pageOrder: [...st.pageOrder],
      pageSources: { ...st.pageSources },
      pageRotations: { ...st.pageRotations },
      deletedPages: [...st.deletedPages],
      annotations: cloneAnnotations(st.annotations)
    };
  }

  /** Re-apply a recovered session on top of the freshly loaded original document. */
  restoreSession(snap) {
    const st = this.state;
    st.pageCount = snap.pageCount;
    st.originalPageCount = snap.originalPageCount;
    st.pageOrder = [...snap.pageOrder];
    st.pageSources = { ...snap.pageSources };
    st.pageRotations = { ...snap.pageRotations };
    st.deletedPages = new Set(snap.deletedPages);
    st.annotations = snap.annotations;
    st.history = [];
    st.future = [];
    this.editVersion++;
    this.notify('document-loaded', { pageCount: st.pageCount, filename: st.filename, pageOrder: st.pageOrder });
  }

  /** Which page of the loaded PDF a logical page shows: 1-based original page, or 0 for a blank page. */
  getPageSource(pageNum) {
    const src = this.state.pageSources || {};
    if (Object.prototype.hasOwnProperty.call(src, pageNum)) return src[pageNum];
    return pageNum <= (this.state.originalPageCount || this.state.pageCount) ? pageNum : 0;
  }

  addBlankPage(afterPageIndex = null) {
    this.saveSnapshot('Add Blank Page');
    const newPageNum = ++this.state.pageCount;
    this.state.pageSources[newPageNum] = 0;
    this.state.annotations[newPageNum] = [];
    this.state.pageRotations[newPageNum] = 0;
    if (afterPageIndex === null || afterPageIndex < 0 || afterPageIndex >= this.state.pageOrder.length) {
      this.state.pageOrder.push(newPageNum);
    } else {
      this.state.pageOrder.splice(afterPageIndex + 1, 0, newPageNum);
    }
    this.notify('page-added', { pageNum: newPageNum, isBlank: true, pageOrder: this.state.pageOrder });
  }

  duplicatePage(pageNum) {
    this.saveSnapshot('Duplicate Page');
    const newPageNum = ++this.state.pageCount;
    this.state.pageSources[newPageNum] = this.getPageSource(pageNum);
    const sourceAnnots = this.state.annotations[pageNum] || [];
    this.state.annotations[newPageNum] = cloneAnnotations({ x: sourceAnnots }).x.map(a => ({
      ...a,
      id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6)
    }));
    this.state.pageRotations[newPageNum] = this.state.pageRotations[pageNum] || 0;

    const idx = this.state.pageOrder.indexOf(pageNum);
    if (idx !== -1) {
      this.state.pageOrder.splice(idx + 1, 0, newPageNum);
    } else {
      this.state.pageOrder.push(newPageNum);
    }
    this.notify('page-duplicated', { pageNum: newPageNum, sourcePageNum: pageNum, pageOrder: this.state.pageOrder });
    return newPageNum;
  }

  setWatermark(watermark) {
    this.saveSnapshot('Set Watermark');
    this.state.watermark = watermark;
    this.notify('watermark-updated', { watermark });
  }

  setPageNumbers(pageNumbers) {
    this.saveSnapshot('Set Page Numbers');
    this.state.pageNumbers = pageNumbers;
    this.notify('pagenumbers-updated', { pageNumbers });
  }

  setExportPassword(pwdConfig) {
    this.state.exportPassword = pwdConfig;
    this.notify('password-updated', { exportPassword: pwdConfig });
  }

  setMetadata(meta) {
    this.saveSnapshot('Update Metadata');
    this.state.metadata = { ...this.state.metadata, ...meta };
    this.notify('metadata-updated', { metadata: this.state.metadata });
  }

  setCropSettings(crop) {
    this.saveSnapshot('Crop Margins');
    this.state.cropSettings = crop;
    this.notify('crop-updated', { cropSettings: crop });
  }

  clearCropSettings() {
    this.saveSnapshot('Reset Crop');
    this.state.cropSettings = null;
    this.notify('crop-cleared', {});
  }

  setBatesNumbering(bates) {
    this.saveSnapshot('Set Bates Numbering');
    this.state.batesNumbering = bates;
    this.notify('bates-updated', { batesNumbering: bates });
  }

  clearBatesNumbering() {
    this.saveSnapshot('Clear Bates Numbering');
    this.state.batesNumbering = null;
    this.notify('bates-cleared', {});
  }

  setFlattenForms(flatten) {
    this.state.flattenForms = !!flatten;
    this.notify('flatten-updated', { flattenForms: this.state.flattenForms });
  }

  /** UI preferences that are not document edits (no undo step, no dirty flag): active form type, radio group. */
  setEditorPrefs(patch = {}) {
    const allowed = ['activeFormType', 'lastRadioGroup'];
    Object.keys(patch).forEach((k) => { if (allowed.includes(k)) this.state[k] = patch[k]; });
  }

  getAnnotations(pageNum) {
    if (!this.state.annotations[pageNum]) {
      this.state.annotations[pageNum] = [];
    }
    return this.state.annotations[pageNum];
  }

  addAnnotation(pageNum, annotation, skipHistory = false) {
    if (!skipHistory) this.saveSnapshot('Add Annotation');
    else this.editVersion++;
    if (!this.state.annotations[pageNum]) {
      this.state.annotations[pageNum] = [];
    }
    this.state.annotations[pageNum].push(annotation);
    this.notify('annotation-added', { pageNum, annotation });
  }

  /**
   * Update an annotation while the user is typing inside its own on-screen control (form field, note text).
   * Does NOT re-render the page (that would rebuild the input and drop focus after every keystroke) and
   * groups a burst of typing into a single undo step.
   */
  updateAnnotationInline(pageNum, id, updates) {
    const item = this.getAnnotations(pageNum).find(a => a.id === id);
    if (!item) return;
    if (!this._typingBurst) this.saveSnapshot('Edit Field'); // one undo step per burst
    clearTimeout(this._typingBurst);
    this._typingBurst = setTimeout(() => { this._typingBurst = null; }, 1200);
    Object.assign(item, updates);
    this.editVersion++;
    this.notify('annotation-edited', { pageNum, id, updates });
  }

  /**
   * Update while the user drags a colour picker or slider: the object repaints live, but the whole gesture
   * is a single undo step instead of one history entry per input event.
   */
  updateAnnotationLive(pageNum, id, updates) {
    const item = this.getAnnotations(pageNum).find(a => a.id === id);
    if (!item) return;
    if (!this._liveBurst) this.saveSnapshot('Adjust Object');
    clearTimeout(this._liveBurst);
    this._liveBurst = setTimeout(() => { this._liveBurst = null; }, 900);
    Object.assign(item, updates);
    this.editVersion++;
    this.notify('annotation-updated', { pageNum, annotation: item });
  }

  updateAnnotation(pageNum, id, updates) {
    this.saveSnapshot('Update Annotation');
    const list = this.getAnnotations(pageNum);
    const item = list.find(a => a.id === id);
    if (item) {
      Object.assign(item, updates);
      this.notify('annotation-updated', { pageNum, id, annotation: item });
    }
  }

  removeAnnotation(pageNum, id) {
    this.saveSnapshot('Delete Annotation');
    const list = this.getAnnotations(pageNum);
    const idx = list.findIndex(a => a.id === id);
    if (idx !== -1) {
      const removed = list.splice(idx, 1)[0];
      this.notify('annotation-removed', { pageNum, annotation: removed });
    }
  }

  rotatePage(pageNum, angle = 90) {
    this.saveSnapshot('Rotate Page');
    const current = this.state.pageRotations[pageNum] || 0;
    this.state.pageRotations[pageNum] = (current + angle) % 360;
    this.notify('page-rotated', { pageNum, rotation: this.state.pageRotations[pageNum] });
  }

  deletePage(pageNum) {
    this.saveSnapshot('Delete Page');
    this.state.deletedPages.add(pageNum);
    this.state.pageOrder = this.state.pageOrder.filter(p => p !== pageNum);
    this.notify('page-deleted', { pageNum, pageOrder: this.state.pageOrder });
  }

  saveSnapshot(actionName = 'Edit') {
    this.editVersion++;
    const snapshot = {
      actionName,
      pageCount: this.state.pageCount,
      annotations: cloneAnnotations(this.state.annotations),
      pageRotations: { ...this.state.pageRotations },
      pageOrder: [...this.state.pageOrder],
      pageSources: { ...this.state.pageSources },
      deletedPages: new Set(this.state.deletedPages),
      metadata: { ...this.state.metadata },
      cropSettings: this.state.cropSettings ? { ...this.state.cropSettings } : null,
      batesNumbering: this.state.batesNumbering ? { ...this.state.batesNumbering } : null,
      flattenForms: this.state.flattenForms
    };
    this.state.history.push(snapshot);
    if (this.state.history.length > 30) {
      this.state.history.shift();
    }
    this.state.future = [];
    this.notify('history-changed', { canUndo: true, canRedo: false });
  }

  undo() {
    if (this.state.history.length === 0) return;
    this.editVersion++;
    const currentSnapshot = {
      pageCount: this.state.pageCount,
      annotations: cloneAnnotations(this.state.annotations),
      pageRotations: { ...this.state.pageRotations },
      pageOrder: [...this.state.pageOrder],
      pageSources: { ...this.state.pageSources },
      deletedPages: new Set(this.state.deletedPages),
      metadata: { ...this.state.metadata },
      cropSettings: this.state.cropSettings ? { ...this.state.cropSettings } : null,
      batesNumbering: this.state.batesNumbering ? { ...this.state.batesNumbering } : null,
      flattenForms: this.state.flattenForms
    };
    this.state.future.push(currentSnapshot);

    const prev = this.state.history.pop();
    if (typeof prev.pageCount === 'number') this.state.pageCount = prev.pageCount;
    this.state.annotations = prev.annotations;
    this.state.pageRotations = prev.pageRotations;
    if (prev.pageOrder) this.state.pageOrder = [...prev.pageOrder];
    if (prev.pageSources) this.state.pageSources = { ...prev.pageSources };
    this.state.deletedPages = prev.deletedPages;
    if (prev.metadata) this.state.metadata = { ...prev.metadata };
    this.state.cropSettings = prev.cropSettings ? { ...prev.cropSettings } : null;
    this.state.batesNumbering = prev.batesNumbering ? { ...prev.batesNumbering } : null;
    this.state.flattenForms = !!prev.flattenForms;

    this.notify('undo-performed', {
      canUndo: this.state.history.length > 0,
      canRedo: true
    });
  }

  redo() {
    if (this.state.future.length === 0) return;
    this.editVersion++;
    const currentSnapshot = {
      pageCount: this.state.pageCount,
      annotations: cloneAnnotations(this.state.annotations),
      pageRotations: { ...this.state.pageRotations },
      pageOrder: [...this.state.pageOrder],
      pageSources: { ...this.state.pageSources },
      deletedPages: new Set(this.state.deletedPages),
      metadata: { ...this.state.metadata },
      cropSettings: this.state.cropSettings ? { ...this.state.cropSettings } : null,
      batesNumbering: this.state.batesNumbering ? { ...this.state.batesNumbering } : null,
      flattenForms: this.state.flattenForms
    };
    this.state.history.push(currentSnapshot);

    const next = this.state.future.pop();
    if (typeof next.pageCount === 'number') this.state.pageCount = next.pageCount;
    this.state.annotations = next.annotations;
    this.state.pageRotations = next.pageRotations;
    if (next.pageOrder) this.state.pageOrder = [...next.pageOrder];
    if (next.pageSources) this.state.pageSources = { ...next.pageSources };
    this.state.deletedPages = next.deletedPages;
    if (next.metadata) this.state.metadata = { ...next.metadata };
    this.state.cropSettings = next.cropSettings ? { ...next.cropSettings } : null;
    this.state.batesNumbering = next.batesNumbering ? { ...next.batesNumbering } : null;
    this.state.flattenForms = !!next.flattenForms;

    this.notify('redo-performed', {
      canUndo: true,
      canRedo: this.state.future.length > 0
    });
  }

  setUser(user) {
    this.state.user = user;
    if (typeof localStorage !== 'undefined') {
      if (user) {
        localStorage.setItem('pdf_user', JSON.stringify(user));
      } else {
        localStorage.removeItem('pdf_user');
      }
    }
    this.notify('user-changed', { user });
  }
}

export const store = new StateStore();
