/**
 * Permanent redaction that works on any PDF.
 *
 *  1. pdf.js tells us where every match is (see redact-locate.js).
 *  2. Each affected page is re-rendered to an image with opaque boxes burned in.
 *  3. A brand new document is assembled: affected pages are the flattened images, other pages are copied untouched.
 *
 * Because the output is a fresh file and the affected pages contain no text objects at all, the redacted words cannot
 * be recovered by copy/paste, text extraction, or by reading the file bytes. (Pages WITHOUT matches keep their
 * selectable text.) Metadata and bookmarks of the source are not carried over, as they can leak the same information.
 */
import { PDFDocument } from 'pdf-lib';
import { withPdfJsDocument } from './text-extract.js';
import { buildMatchers, findRedactionRects, summariseMatches } from './redact-locate.js';

function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

async function canvasToJpeg(canvas, quality) {
  if (canvas.convertToBlob) return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Map a PDF-space rectangle through a pdf.js viewport transform ([a,b,c,d,e,f]) -> [x1,y1,x2,y2] in canvas pixels. */
export function toViewportRect(t, r) {
  const pt = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
  const [x1, y1] = pt(r.x, r.y);
  const [x2, y2] = pt(r.x + r.width, r.y + r.height);
  return [x1, y1, x2, y2];
}

/** Measure text width with the browser's own font metrics (ratios only matter, see findRedactionRects). */
function makeMeasure(styles) {
  const ctx = makeCanvas(1, 1).getContext('2d');
  return (text, fontSize, fontName) => {
    const family = (styles && fontName && styles[fontName]?.fontFamily) || 'sans-serif';
    ctx.font = `100px ${family}`;
    return ctx.measureText(text).width;
  };
}

async function locateOnPage(page, matchers) {
  const content = await page.getTextContent();
  return findRedactionRects(content.items, matchers, makeMeasure(content.styles));
}

/**
 * Scan only (no changes): where would redaction hit?
 * @returns {{totalMatches:number, matches:object[], totalPages:number, scannedPages:number}}
 */
export async function scanForSensitiveData(rawBytes, options = {}) {
  const matchers = buildMatchers(options);
  if (matchers.length === 0) return { totalMatches: 0, matches: [], totalPages: 0, scannedPages: 0 };
  return withPdfJsDocument(rawBytes, async (doc) => {
    const matches = [];
    let total = 0;
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const rects = await locateOnPage(page, matchers);
      page.cleanup?.();
      total += rects.length;
      matches.push(...summariseMatches(rects, p));
    }
    return { totalMatches: total, matches, totalPages: doc.numPages, scannedPages: doc.numPages };
  });
}

/**
 * @param {Uint8Array} rawBytes
 * @param {{keywords?:string|string[], patterns?:string[], boxes?:{pageIndex:number,x:number,y:number,width:number,height:number}[],
 *          targetPages?:number[], appearance?:string, overlayText?:string, dpi?:number, onProgress?:(done:number,total:number)=>void}} options
 *        boxes use PDF coordinates (points, origin bottom-left, unrotated page).
 */
export async function redactWithPdfJs(rawBytes, options = {}) {
  const originalSize = rawBytes.byteLength;
  const matchers = buildMatchers(options);
  const boxes = options.boxes || [];
  const appearance = String(options.appearance || options.color || '#000000').toLowerCase();
  const whiteout = ['#ffffff', 'white', 'whiteout'].includes(appearance);
  const overlayText = options.overlayText ? String(options.overlayText).trim() : '';
  const dpi = Math.min(300, Math.max(96, options.dpi || 200));
  const targetPages = Array.isArray(options.targetPages) && options.targetPages.length ? new Set(options.targetPages.map(Number)) : null;
  // 1-based pages that must be flattened even when nothing was matched on them (the Studio already drew its boxes).
  const forcePages = new Set((options.forcePages || []).map(Number));

  const rendered = new Map(); // pageIndex -> {jpeg, width, height}
  const perPage = [];
  let totalPages = 0;

  await withPdfJsDocument(rawBytes, async (doc) => {
    totalPages = doc.numPages;
    for (let p = 1; p <= doc.numPages; p++) {
      options.onProgress?.(p - 1, doc.numPages);
      if (targetPages && !targetPages.has(p)) continue;
      const page = await doc.getPage(p);
      const rects = matchers.length ? await locateOnPage(page, matchers) : [];
      const manual = boxes.filter((b) => b.pageIndex === p - 1 || b.page === p);
      if (rects.length === 0 && manual.length === 0 && !forcePages.has(p)) { page.cleanup?.(); continue; }

      const viewport = page.getViewport({ scale: dpi / 72 });
      const canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const cover = [...rects, ...manual.map((b) => ({ x: b.x, y: b.y, width: b.width, height: b.height }))];
      ctx.fillStyle = whiteout ? '#ffffff' : '#000000';
      for (const r of cover) {
        const [x1, y1, x2, y2] = toViewportRect(viewport.transform, r);
        const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
        ctx.fillRect(x, y, w, h);
        if (overlayText) {
          const size = Math.max(8, Math.min(h * 0.6, 28));
          ctx.font = `bold ${size}px Helvetica, Arial, sans-serif`;
          if (ctx.measureText(overlayText).width <= w - 4) {
            ctx.fillStyle = whiteout ? '#333333' : '#ffffff';
            ctx.textBaseline = 'middle';
            ctx.fillText(overlayText, x + (w - ctx.measureText(overlayText).width) / 2, y + h / 2);
            ctx.fillStyle = whiteout ? '#ffffff' : '#000000';
          }
        }
      }

      const jpeg = await canvasToJpeg(canvas, 0.92);
      const base = page.getViewport({ scale: 1 });
      rendered.set(p - 1, { jpeg, width: base.width, height: base.height });
      perPage.push({ pageNumber: p, matches: rects.length, manualBoxes: manual.length });
      canvas.width = canvas.height = 1; // release the bitmap
      page.cleanup?.();
    }
    options.onProgress?.(doc.numPages, doc.numPages);
  });

  if (rendered.size === 0) {
    return { bytes: rawBytes, changed: false, report: buildReport({ totalPages, perPage, originalSize, outputSize: originalSize, whiteout, overlayText, dpi }) };
  }

  const src = await PDFDocument.load(rawBytes, { ignoreEncryption: true, updateMetadata: false });
  const out = await PDFDocument.create();
  for (let i = 0; i < src.getPageCount(); i++) {
    const r = rendered.get(i);
    if (r) {
      const img = await out.embedJpg(r.jpeg);
      const page = out.addPage([r.width, r.height]);
      page.drawImage(img, { x: 0, y: 0, width: r.width, height: r.height });
    } else {
      const [copied] = await out.copyPages(src, [i]);
      out.addPage(copied);
    }
  }
  if (options.keepMetadata) {
    if (src.getTitle()) out.setTitle(src.getTitle());
    if (src.getAuthor()) out.setAuthor(src.getAuthor());
    if (src.getSubject()) out.setSubject(src.getSubject());
    const kw = src.getKeywords();
    if (kw) out.setKeywords(kw.split(/[,;]\s*/).filter(Boolean));
  }
  out.setProducer('LetsEdit');
  out.setCreator('LetsEdit');
  const bytes = await out.save({ useObjectStreams: true });
  return { bytes, changed: true, report: buildReport({ totalPages, perPage, originalSize, outputSize: bytes.byteLength, whiteout, overlayText, dpi }) };
}

function buildReport({ totalPages, perPage, originalSize, outputSize, whiteout, overlayText, dpi }) {
  const matches = perPage.reduce((n, p) => n + p.matches, 0);
  const manual = perPage.reduce((n, p) => n + p.manualBoxes, 0);
  return {
    redactedItemsCount: matches + manual,
    textTargetsCount: matches,
    explicitBoxesCount: manual,
    redactedPages: perPage.map((p) => p.pageNumber),
    flattenedPages: perPage.map((p) => p.pageNumber),
    appearance: whiteout ? 'whiteout' : 'blackout',
    overlayText: overlayText || null,
    // True only for pages that were redacted: they were re-rendered as images, so no text object survives on them.
    isForensicallyClean: perPage.length > 0,
    totalPages,
    originalSize,
    outputSize,
    bytesSaved: Math.max(0, originalSize - outputSize),
    dpi,
    timestamp: new Date().toISOString()
  };
}
