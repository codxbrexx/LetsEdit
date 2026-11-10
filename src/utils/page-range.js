/**
 * Page range expressions, the way Sejda / Acrobat users type them:
 *   "all" | "odd" | "even" | "3" | "2-5" | "5-" (to the end) | "-3" (first three) | "last" | "2-last" | "1-3, 7, 9-"
 * Separators: comma, semicolon or whitespace. Reversed ranges ("5-2") are read as 2-5.
 *
 * Pure and dependency free so every tool can share it. Unlike the old per-tool parsers it never silently
 * falls back to "all pages": bad input throws a PageRangeError whose message is safe to show to the user.
 */

export class PageRangeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PageRangeError';
  }
}

const KEYWORDS = new Set(['all', 'odd', 'even']);

function toPage(token, total) {
  const t = token.toLowerCase();
  if (t === 'last' || t === 'end') return total;
  if (t === 'first' || t === 'start') return 1;
  if (!/^\d+$/.test(t)) return NaN;
  return parseInt(t, 10);
}

/**
 * Parse an expression into ordered groups (one group per comma separated part).
 * @param {string|number|number[]|null|undefined} expr
 * @param {number} total number of pages in the document
 * @returns {{label:string, pages:number[]}[]} pages are 0-based and ascending within each group
 */
export function parsePageGroups(expr, total) {
  if (!Number.isInteger(total) || total < 1) throw new PageRangeError('The document has no pages.');
  const all = Array.from({ length: total }, (_, i) => i);

  if (expr === null || expr === undefined) return [{ label: 'all', pages: all }];
  if (Array.isArray(expr)) {
    const pages = [...new Set(expr.map(Number))].filter((p) => Number.isInteger(p));
    const bad = pages.find((p) => p < 1 || p > total);
    if (bad !== undefined) throw new PageRangeError(`Page ${bad} does not exist (the document has ${total} page${total === 1 ? '' : 's'}).`);
    return [{ label: pages.map((p) => p).join(','), pages: pages.map((p) => p - 1).sort((a, b) => a - b) }];
  }
  if (typeof expr === 'number') expr = String(expr);

  const text = String(expr).trim();
  if (!text) return [{ label: 'all', pages: all }];
  const lower = text.toLowerCase();
  if (lower === 'all') return [{ label: 'all', pages: all }];

  const groups = [];
  for (const rawPart of text.split(/[,;]+/)) {
    // Whitespace inside a part ("1 - 3") is tolerated; whitespace between parts ("1-3 5") separates them.
    const part = rawPart.trim().replace(/\s*-\s*/g, '-');
    if (!part) continue;
    for (const token of part.split(/\s+/)) {
      const t = token.toLowerCase();
      if (t === 'odd') groups.push({ label: 'odd', pages: all.filter((i) => i % 2 === 0) });
      else if (t === 'even') groups.push({ label: 'even', pages: all.filter((i) => i % 2 === 1) });
      else if (t === 'all') groups.push({ label: 'all', pages: all });
      else groups.push(parseToken(token, total));
    }
  }
  if (groups.length === 0) throw new PageRangeError('Enter the pages you want, for example 1-3, 5, 8-.');
  return groups;
}

function parseToken(token, total) {
  const dash = token.indexOf('-');
  if (dash === -1) {
    const p = toPage(token, total);
    if (Number.isNaN(p)) throw new PageRangeError(`"${token}" is not a valid page. Use numbers like 3, ranges like 2-5, or last.`);
    if (p < 1 || p > total) throw new PageRangeError(`Page ${p} does not exist (the document has ${total} page${total === 1 ? '' : 's'}).`);
    return { label: String(p), pages: [p - 1] };
  }
  const [aStr, bStr, ...extra] = token.split('-');
  if (extra.length) throw new PageRangeError(`"${token}" is not a valid range.`);
  let a = aStr === '' ? 1 : toPage(aStr, total);
  let b = bStr === '' ? total : toPage(bStr, total);
  if (Number.isNaN(a) || Number.isNaN(b)) throw new PageRangeError(`"${token}" is not a valid range. Use something like 2-5, 5- or 2-last.`);
  if (a > b) [a, b] = [b, a];
  if (a < 1) a = 1;
  if (a > total) throw new PageRangeError(`Page ${a} does not exist (the document has ${total} page${total === 1 ? '' : 's'}).`);
  if (b > total) b = total; // "1-999" simply means "to the end"
  const pages = [];
  for (let p = a; p <= b; p++) pages.push(p - 1);
  return { label: `${a}-${b}`, pages };
}

/** Union of all groups: unique, ascending, 0-based page indices. */
export function parsePageRange(expr, total) {
  const set = new Set();
  for (const g of parsePageGroups(expr, total)) g.pages.forEach((p) => set.add(p));
  return [...set].sort((a, b) => a - b);
}

/** Non-throwing check for live validation in option panels. Returns null when valid, otherwise the message. */
export function validatePageRange(expr, total) {
  try {
    parsePageRange(expr, total);
    return null;
  } catch (e) {
    if (e instanceof PageRangeError) return e.message;
    throw e;
  }
}

/** 0-based indices -> compact expression, e.g. [0,1,2,4,6,7] -> "1-3, 5, 7-8". */
export function compressRanges(indices) {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i] + 1}-${sorted[j] + 1}` : String(sorted[i] + 1));
    i = j + 1;
  }
  return parts.join(', ');
}
