/**
 * Safe text encoding for pdf-lib's built-in (WinAnsi) fonts.
 *
 * pdf-lib throws `WinAnsi cannot encode "✓"` for any character the standard fonts do not contain,
 * which would abort an entire conversion / watermark / numbering job over a single symbol.
 * This module patches PDFFont so unsupported characters degrade gracefully:
 *   1. stripped accents       (ő → o, ž → z)
 *   2. symbol approximations   (✓ → v, → → ->, ★ → *, ﬁ → fi, ...)
 *   3. a "?" placeholder       (CJK, emoji, Arabic ... need an embedded Unicode font)
 * Characters the font already supports are never touched. Import this module once (side effect).
 */

import { PDFFont } from 'pdf-lib';

const REPLACEMENTS = {
  '✓': 'v', '✔': 'v', '✅': 'v', '✗': 'x', '✘': 'x', '❌': 'x', '✕': 'x', '☑': 'v', '☐': 'o',
  '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '⇐': '<=', '↑': '^', '↓': 'v', '➔': '->', '➜': '->', '►': '>', '◄': '<',
  '★': '*', '☆': '*', '✦': '*', '✱': '*', '●': '•', '○': 'o', '■': '•', '□': 'o', '▪': '•', '▫': 'o', '◆': '•', '◇': 'o',
  '‐': '-', '‑': '-', '‒': '-', '−': '-', '﹣': '-', '⁃': '-',
  '‹': '<', '›': '>', '«': '«', '»': '»',
  '′': "'", '″': '"', '‵': "'",
  [String.fromCharCode(0xa0)]: ' ', [String.fromCharCode(0x2002)]: ' ', [String.fromCharCode(0x2003)]: ' ',
  [String.fromCharCode(0x2009)]: ' ', [String.fromCharCode(0x202f)]: ' ', [String.fromCharCode(0x3000)]: ' ',
  'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl',
  '№': 'No.', '℃': '°C', '℉': '°F', '≈': '~', '≠': '!=', '≤': '<=', '≥': '>=', '∞': 'inf', '√': 'sqrt',
  'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'Ħ': 'H', 'ħ': 'h', 'ı': 'i', 'Ŀ': 'L', 'ŀ': 'l', 'ĸ': 'k',
  'Ω': 'Ohm', 'µ': 'µ', 'ʼ': "'", 'ˆ': '^', '˜': '~'
};

// Zero-width / formatting characters that should simply disappear.
const INVISIBLE = new RegExp('[\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2060-\\u2064\\ufeff\\u00ad\\ufe0e\\ufe0f]', 'g');
const COMBINING = new RegExp('[\\u0300-\\u036f]', 'g');

const charsetCache = new WeakMap();
let replacedCount = 0;

/** How many characters have been substituted since load (useful for user-facing notices). */
export const getReplacedCharCount = () => replacedCount;
export const resetReplacedCharCount = () => { replacedCount = 0; };

function supportedSet(font) {
  let set = charsetCache.get(font);
  if (!set) {
    set = new Set(font.getCharacterSet());
    charsetCache.set(font, set);
  }
  return set;
}

/**
 * Return `text` with every character the font cannot encode replaced by the best available fallback.
 * Exported for testing; also usable directly before calling drawText on a standard font.
 */
export function toSupportedText(font, text) {
  const str = String(text ?? '').replace(INVISIBLE, '');
  const supported = supportedSet(font);
  let out = '';
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (supported.has(cp) || ch === '\n' || ch === '\r' || ch === '\t') { out += ch; continue; }
    replacedCount++;

    let sub = REPLACEMENTS[ch];
    if (sub === undefined) {
      const stripped = ch.normalize('NFKD').replace(COMBINING, '');
      sub = stripped && [...stripped].every(c => supported.has(c.codePointAt(0))) ? stripped : '?';
    }
    // Make sure the substitute itself is encodable.
    out += [...sub].every(c => supported.has(c.codePointAt(0))) ? sub : '?';
  }
  return out;
}

const NEEDS_FALLBACK = /cannot encode/i;
let installed = false;

export function installSafeText() {
  if (installed || !PDFFont || !PDFFont.prototype) return;
  installed = true;

  const wrap = (name) => {
    const original = PDFFont.prototype[name];
    if (typeof original !== 'function') return;
    PDFFont.prototype[name] = function patched(text, ...rest) {
      try {
        return original.call(this, text, ...rest);
      } catch (err) {
        if (!NEEDS_FALLBACK.test(String(err && err.message))) throw err;
        return original.call(this, toSupportedText(this, text), ...rest);
      }
    };
  };

  wrap('encodeText');
  wrap('widthOfTextAtSize');
}

installSafeText();
