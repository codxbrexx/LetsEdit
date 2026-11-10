/**
 * Finds WHERE sensitive text sits on a page, from pdf.js text items. Pure (no DOM) so it is unit-testable.
 *
 * The old redactor searched raw content-stream strings, which cannot see text in embedded CID fonts (nearly every
 * PDF made by Word, Chrome or InDesign), so it reported success while leaving the text intact. Locating by position
 * works for any font because pdf.js has already decoded the glyphs.
 */
import { groupItemsIntoLines, buildLineText } from './text-extract.js';

// Predefined patterns for common sensitive data.
export const REDACTION_PATTERNS = {
  ssn: /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g,
  credit_card: /\b(?:\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}|\d{4}[ -]?\d{6}[ -]?\d{5})\b/g,
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  phone: /\b(?:\+?1[-. ]?)?\(?([0-9]{3})\)?[-. ]?([0-9]{3})[-. ]?([0-9]{4})\b/g
};

const PATTERN_LABELS = { ssn: 'SSN / National ID', credit_card: 'Credit Card Number', email: 'Email Address', phone: 'Phone Number' };

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function splitKeywordList(value) {
  if (Array.isArray(value)) return value.map((k) => String(k).trim()).filter(Boolean);
  // A comma only separates terms when followed by whitespace (or at the end), so "$500,000" and "1,450.00" stay whole.
  if (typeof value === 'string') return value.split(/[;\n]+|,\s+|,$/).map((k) => k.trim()).filter(Boolean);
  return [];
}

/** Keyword + pattern options -> [{type, name, regex}] (fresh RegExp objects, global + case-insensitive). */
export function buildMatchers(options = {}) {
  const keywords = [...splitKeywordList(options.keywords), ...splitKeywordList(options.customKeywords)];
  const patterns = Array.isArray(options.patterns) ? [...options.patterns] : [];
  if (options.ssn) patterns.push('ssn');
  if (options.creditCard || options.credit_card) patterns.push('credit_card');
  if (options.email) patterns.push('email');
  if (options.phone) patterns.push('phone');

  const matchers = [];
  for (const kw of new Set(keywords)) {
    // Whitespace inside a keyword matches any run of whitespace, so "John  Doe" still hits "John Doe".
    matchers.push({ type: 'custom', name: `Keyword: ${kw}`, regex: new RegExp(escapeRegExp(kw).replace(/\s+/g, '\\s+'), 'gi') });
  }
  for (const id of new Set(patterns)) {
    if (REDACTION_PATTERNS[id]) matchers.push({ type: id, name: PATTERN_LABELS[id], regex: new RegExp(REDACTION_PATTERNS[id].source, 'gi') });
  }
  return matchers;
}

/**
 * Locate matches on one page.
 * @param {object[]} items pdf.js text items
 * @param {{type:string,name:string,regex:RegExp}[]} matchers
 * @param {(text:string, fontSize:number, fontName?:string)=>number} [measure] width of text; only ratios matter.
 *        Default assumes equal character widths (fine for tests and as a fallback).
 * @returns {{type:string,name:string,text:string,x:number,y:number,width:number,height:number}[]} rects in PDF user space (points)
 */
export function findRedactionRects(items, matchers, measure = (t) => t.length) {
  const rects = [];
  for (const line of groupItemsIntoLines(items)) {
    const { text, spans } = buildLineText(line.parts);
    if (!text.trim()) continue;

    for (const m of matchers) {
      m.regex.lastIndex = 0;
      let hit;
      while ((hit = m.regex.exec(text)) !== null) {
        if (hit[0].length === 0) { m.regex.lastIndex++; continue; }
        const mStart = hit.index;
        const mEnd = hit.index + hit[0].length;
        let x0 = Infinity;
        let x1 = -Infinity;
        let fontSize = 0;
        let baseline = line.y;

        for (const span of spans) {
          const s = Math.max(mStart, span.start);
          const e = Math.min(mEnd, span.end);
          if (e <= s) continue;
          const p = span.part;
          const full = measure(p.str, p.fontSize, p.fontName) || 1;
          const k = p.w > 0 ? p.w / full : 1; // fit the real width (font substitution makes the measured width differ)
          const a = s - span.start;
          const b = e - span.start;
          const left = a === 0 ? 0 : measure(p.str.slice(0, a), p.fontSize, p.fontName) * k;
          const right = b >= p.str.length ? p.w : measure(p.str.slice(0, b), p.fontSize, p.fontName) * k;
          x0 = Math.min(x0, p.x + left);
          x1 = Math.max(x1, p.x + right);
          if (p.fontSize > fontSize) { fontSize = p.fontSize; baseline = p.y; }
        }
        if (!Number.isFinite(x0) || x1 <= x0) continue;

        const padX = Math.max(1.5, fontSize * 0.12);
        rects.push({
          type: m.type,
          name: m.name,
          text: hit[0],
          x: x0 - padX,
          y: baseline - fontSize * 0.28,
          width: x1 - x0 + padX * 2,
          height: fontSize * 1.2
        });
      }
    }
  }
  return rects;
}

/** Group rects by pattern for the scan summary. */
export function summariseMatches(rects, pageNumber) {
  const byName = new Map();
  for (const r of rects) {
    const e = byName.get(r.name) || { pageIndex: pageNumber - 1, pageNumber, type: r.type, pattern: r.name, count: 0, samples: [] };
    e.count++;
    if (e.samples.length < 3 && !e.samples.includes(r.text)) e.samples.push(r.text);
    byName.set(r.name, e);
  }
  return [...byName.values()];
}
