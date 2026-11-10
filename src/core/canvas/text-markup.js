/**
 * Smart text markup: turns a drag across the page into highlight / underline / strikeout rectangles that
 * snap to the words underneath, like selecting text in a reader.
 *
 * Everything here is pure (no DOM) so it can be unit-tested; callers pass in the text lines and a measuring function.
 *
 * Coordinates are CSS pixels relative to the page wrapper unless stated otherwise.
 */

/**
 * @typedef {{left:number, top:number, width:number, height:number, text:string, fontSize:number}} TextLine
 * @typedef {{x:number, y:number}} Pt
 */

/** Characters index range [start, end) of `text` whose horizontal extent overlaps [x0, x1] (px from the line's left edge). */
export function charRangeForSpan(text, x0, x1, lineWidth, measure) {
  if (!text) return null;
  const full = measure(text) || 1;
  const k = lineWidth / full; // fit real line width (font substitution makes the measured width differ slightly)
  // cumulative right edge of each character
  const edges = [];
  for (let i = 1; i <= text.length; i++) edges.push(measure(text.slice(0, i)) * k);
  let start = edges.findIndex((e) => e > x0);
  if (start === -1) return null;
  let end = start;
  for (let i = start; i < text.length; i++) {
    const left = i === 0 ? 0 : edges[i - 1];
    if (left < x1) end = i + 1;
  }
  if (end <= start) return null;
  return { start, end, edges, k };
}

/** Expand [start, end) outwards so it covers whole words (never trailing spaces). */
export function snapToWords(text, start, end) {
  let s = start;
  let e = end;
  // Only grow from a real character: a selection that starts or ends in whitespace must not drag in the word beside it.
  if (s < text.length && !/\s/.test(text[s])) while (s > 0 && !/\s/.test(text[s - 1])) s--;
  if (e > 0 && !/\s/.test(text[e - 1])) while (e < text.length && !/\s/.test(text[e])) e++;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return { start: s, end: e };
}

/**
 * Compute the markup rectangles for a stroke.
 * @param {TextLine[]} lines text lines on the page (page-wrapper px)
 * @param {Pt[]} stroke the dragged path (page-wrapper px)
 * @param {(text:string, fontSize:number)=>number} measureText width of text in px
 * @param {{snapWords?:boolean, minHits?:number}} [opts]
 * @returns {{rects:{x:number,y:number,width:number,height:number}[], text:string}|null} null when the stroke is not over text
 */
export function computeMarkupRects(lines, stroke, measureText, opts = {}) {
  const { snapWords = true, minHits = 2 } = opts;
  if (!stroke || stroke.length < 2) return null;
  const rects = [];
  const picked = [];

  for (const line of lines) {
    const band = { top: line.top - line.height * 0.15, bottom: line.top + line.height * 1.15 };
    const hits = stroke.filter((p) => p.y >= band.top && p.y <= band.bottom && p.x >= line.left - 6 && p.x <= line.left + line.width + 6);
    if (hits.length < minHits) continue;

    const xs = hits.map((p) => p.x);
    const x0 = Math.max(0, Math.min(...xs) - line.left);
    const x1 = Math.min(line.width, Math.max(...xs) - line.left);
    if (x1 - x0 < 2) continue;

    const measure = (t) => (line.measure ? line.measure(t) : measureText(t, line.fontSize));
    const range = charRangeForSpan(line.text, x0, x1, line.width, measure);
    if (!range) continue;
    let { start, end } = range;
    if (snapWords) ({ start, end } = snapToWords(line.text, start, end));
    if (end <= start) continue;

    const left = start === 0 ? 0 : range.edges[start - 1];
    const right = range.edges[end - 1];
    rects.push({
      x: line.left + left,
      y: line.top - line.fontSize * 0.08,
      width: Math.max(2, right - left),
      height: line.fontSize * 1.22
    });
    picked.push(line.text.slice(start, end));
  }

  if (rects.length === 0) return null;
  return { rects, text: picked.join(' ') };
}

/** Union bounding box of rectangles. */
export function unionBox(rects) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Build a markup annotation from page-pixel rects. Rects are stored relative to the annotation's own box (0..1),
 * the same convention drawings use, so moving the annotation just moves its box.
 */
export function buildMarkupAnnotation({ id, markupType, color, rects, text, wrapW, wrapH, opacity }) {
  const box = unionBox(rects);
  const local = rects.map((r) => ({
    x: (r.x - box.x) / box.width,
    y: (r.y - box.y) / box.height,
    width: r.width / box.width,
    height: r.height / box.height
  }));
  return {
    id,
    type: 'markup',
    markupType,
    color,
    opacity,
    text,
    x: box.x / wrapW,
    y: box.y / wrapH,
    width: box.width / wrapW,
    height: box.height / wrapH,
    rects: local
  };
}

/** Rectangles of a markup annotation in normalised page coordinates (0..1). */
export function markupPageRects(ann) {
  return (ann.rects || []).map((r) => ({
    x: ann.x + r.x * ann.width,
    y: ann.y + r.y * ann.height,
    width: r.width * ann.width,
    height: r.height * ann.height
  }));
}
