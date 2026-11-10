/**
 * Selective annotation removal.
 *
 * The old tool deleted every /Annots array, which also destroyed hyperlinks and the widgets of form fields
 * (leaving fields in the AcroForm that no longer appear on the page). This removes only the groups the user ticks
 * and always keeps form widgets.
 */
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFRef } from 'pdf-lib';

export const ANNOTATION_GROUPS = {
  markup: ['Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Caret'],
  comments: ['Text', 'FreeText'],
  drawings: ['Ink', 'Square', 'Circle', 'Line', 'Polygon', 'PolyLine'],
  stamps: ['Stamp', 'FileAttachment', 'Sound', 'Movie', 'Screen', '3D'],
  links: ['Link']
};

export const DEFAULT_ANNOTATION_GROUPS = ['markup', 'comments', 'drawings', 'stamps'];

export class AnnotationOps {
  /**
   * @param {Uint8Array|ArrayBuffer} rawBytes
   * @param {{groups?: string[], pages?: number[]}} [options] groups to remove (see ANNOTATION_GROUPS); pages = 0-based indices
   * @returns {Promise<{bytes: Uint8Array, removed: number, byType: Record<string, number>}>}
   */
  static async removeAnnotations(rawBytes, options = {}) {
    if (!rawBytes) throw new Error('No PDF provided');
    const groups = options.groups || DEFAULT_ANNOTATION_GROUPS;
    const subtypes = new Set(groups.flatMap((g) => ANNOTATION_GROUPS[g] || []));
    const doc = await PDFDocument.load(rawBytes, { ignoreEncryption: true, updateMetadata: false });
    const pageIdx = options.pages ? new Set(options.pages) : null;
    const byType = {};
    let removed = 0;

    doc.getPages().forEach((page, i) => {
      if (pageIdx && !pageIdx.has(i)) return;
      const annots = page.node.lookup(PDFName.of('Annots'));
      if (!(annots instanceof PDFArray)) return;

      const keep = [];
      const dropped = new Set();
      for (let k = 0; k < annots.size(); k++) {
        const entry = annots.get(k);
        const dict = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
        const subtype = dict instanceof PDFDict ? dict.lookup(PDFName.of('Subtype')) : null;
        const name = subtype ? subtype.toString().replace(/^\//, '') : '';
        if (name && subtypes.has(name)) {
          dropped.add(entry);
          byType[name] = (byType[name] || 0) + 1;
          removed++;
        } else {
          keep.push(entry);
        }
      }
      if (dropped.size === 0) return;

      // A popup window belongs to its parent annotation: once the parent is gone it would dangle.
      const finalKeep = keep.filter((entry) => {
        const dict = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
        if (!(dict instanceof PDFDict)) return true;
        const st = dict.lookup(PDFName.of('Subtype'));
        if (!st || st.toString() !== '/Popup') return true;
        const parent = dict.get(PDFName.of('Parent'));
        return !(parent && dropped.has(parent));
      });

      if (finalKeep.length === 0) page.node.delete(PDFName.of('Annots'));
      else page.node.set(PDFName.of('Annots'), doc.context.obj(finalKeep));

      // Drop the now orphaned objects so they are not written back out.
      for (const entry of dropped) if (entry instanceof PDFRef) doc.context.delete(entry);
    });

    return { bytes: await doc.save(), removed, byType };
  }
}
