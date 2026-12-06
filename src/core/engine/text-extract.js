/**
 * Real text extraction on top of pdf.js.
 *
 * The previous extractor regex-scanned content streams, which only works for toy PDFs with literal strings. Anything
 * produced by Word, Chrome, LibreOffice or InDesign uses embedded subset fonts (CID/Identity-H) and came out as garbage.
 * pdf.js applies the fonts' ToUnicode maps, so we reconstruct reading-order lines from its positioned items.
 */
import { ownedBytes } from '../../utils/pdfjs-helpers.js';

const LIGATURES = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
const LIGATURE_RE = new RegExp(`[${Object.keys(LIGATURES).join('')}]`, 'g');

/**
 * Group pdf.js text items into lines (top to bottom). Each line keeps its parts (left to right) with positions,
 * so callers such as the redaction locator can map text back to coordinates.
 * @returns {{y:number, fontSize:number, parts:{str:string,x:number,y:number,w:number,fontSize:number,index:number}[]}[]}
 */
export function groupItemsIntoLines(items) {
  const entries = [];
  (items || []).forEach((it, index) => {
    if (typeof it.str !== 'string' || !it.transform) return;
    const fontSize = Math.hypot(it.transform[0], it.transform[1]) || it.height || 10;
    entries.push({ str: it.str.replace(LIGATURE_RE, (m) => LIGATURES[m]), x: it.transform[4], y: it.transform[5], w: it.width || 0, fontSize, index, fontName: it.fontName });
  });
  // Top of the page first (PDF y grows upwards), then left to right.
  entries.sort((a, b) => (Math.abs(b.y - a.y) > 0 ? b.y - a.y : a.x - b.x));

  const lines = [];
  for (const e of entries) {
    const last = lines[lines.length - 1];
    const sameLine = last && Math.abs(last.y - e.y) <= Math.max(2, Math.min(last.fontSize, e.fontSize) * 0.45);
    if (sameLine) {
      last.parts.push(e);
      last.fontSize = Math.max(last.fontSize, e.fontSize);
    } else {
      lines.push({ y: e.y, fontSize: e.fontSize, parts: [e] });
    }
  }
  lines.forEach((l) => l.parts.sort((a, b) => a.x - b.x));
  return lines;
}

/**
 * Join a line's parts into text, inserting a space where there is a visible gap.
 * `spans` says which characters of `text` came from which part (synthetic spaces belong to no part).
 */
export function buildLineText(parts) {
  let text = '';
  let prevEnd = null;
  const spans = [];
  for (const p of parts) {
    if (prevEnd !== null && p.str) {
      const gap = p.x - prevEnd;
      const needsSpace = gap > p.fontSize * 0.18 && !/\s$/.test(text) && !/^\s/.test(p.str);
      if (needsSpace) text += gap > p.fontSize * 2.5 ? '   ' : ' ';
    }
    spans.push({ start: text.length, end: text.length + p.str.length, part: p });
    text += p.str;
    prevEnd = p.x + p.w;
  }
  return { text, spans };
}

/**
 * Group pdf.js text items into plain lines (top to bottom, left to right within a line).
 * @returns {{text:string, x:number, y:number, fontSize:number, width:number}[]}
 */
export function itemsToLines(items) {
  return groupItemsIntoLines(items)
    .map((line) => {
      const { text } = buildLineText(line.parts);
      const first = line.parts[0];
      const last = line.parts[line.parts.length - 1];
      return { text: text.replace(/[ \t]+$/g, ''), x: first.x, y: line.y, fontSize: line.fontSize, width: last.x + last.w - first.x };
    })
    .filter((l) => l.text.trim().length > 0);
}

/** Lines of every page. pdfDoc is a pdf.js document; it is not destroyed here. */
export async function extractLinesFromDoc(pdfDoc, { maxPages = Infinity } = {}) {
  const pages = [];
  const total = Math.min(pdfDoc.numPages, maxPages);
  for (let p = 1; p <= total; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    pages.push({ pageNum: p, lines: itemsToLines(content.items) });
    page.cleanup?.();
  }
  return pages;
}

/** Format pages the way the "PDF to Text" tool writes them. */
export function formatPagesAsText(pages) {
  return pages.map((pg) => `--- Page ${pg.pageNum} ---\n${pg.lines.map((l) => l.text).join('\n')}\n`).join('\n');
}

/**
 * Open the given bytes with pdf.js (on a private copy so the caller's buffer is never detached),
 * run `fn(pdfDoc)`, and always release the document.
 */
export async function withPdfJsDocument(rawBytes, fn, password) {
  const pdfjs = typeof window === 'undefined'
    ? await import('pdfjs-dist/legacy/build/pdf.mjs')
    : await import('pdfjs-dist');
  const task = pdfjs.getDocument({ data: ownedBytes(rawBytes), password, isEvalSupported: false });
  try {
    return await fn(await task.promise);
  } finally {
    await task.destroy();
  }
}

export async function extractPagesFromBytes(rawBytes, opts) {
  return withPdfJsDocument(rawBytes, (doc) => extractLinesFromDoc(doc, opts));
}

/**
 * Best guess for a document's title: the biggest text on the first page that has any (like Sejda's
 * "rename by heading"). A title that wraps onto a second line of the same size is joined.
 * Returns '' when the page has no text (scanned document).
 */
export function detectTitleFromLines(lines, { maxLength = 60 } = {}) {
  const usable = (lines || []).filter((l) => l.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 3);
  if (usable.length === 0) return '';
  const max = Math.max(...usable.map((l) => l.fontSize));
  const idx = usable.findIndex((l) => l.fontSize >= max - 0.5);
  let title = usable[idx].text;
  const next = usable[idx + 1];
  if (next && next.fontSize >= max - 0.5 && Math.abs(next.y - usable[idx].y) < max * 2) title += ' ' + next.text;
  return title.replace(/\s+/g, ' ').trim().slice(0, maxLength).trim();
}

/** Turn arbitrary text into a safe file name stem. */
export function toFileNameStem(text, fallback = 'Renamed_Document') {
  const cleaned = String(text || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 _.-]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');
  return cleaned || fallback;
}
