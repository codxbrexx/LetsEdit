import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMatchers, findRedactionRects, summariseMatches, splitKeywordList } from '../src/core/engine/redact-locate.js';
import { itemsToLines, detectTitleFromLines, toFileNameStem } from '../src/core/engine/text-extract.js';

const item = (str, x, y, w, size = 10) => ({ str, transform: [size, 0, 0, size, x, y], width: w, height: size });

test('keyword inside one text run: rect covers just that substring (uniform glyph widths)', () => {
  // "Invoice INV-42 paid" = 19 chars over 190pt -> 10pt per char; INV-42 spans chars 8..14
  const rects = findRedactionRects([item('Invoice INV-42 paid', 100, 700, 190)], buildMatchers({ keywords: 'INV-42' }));
  assert.equal(rects.length, 1);
  const r = rects[0];
  assert.ok(r.x <= 180 && r.x >= 177, `x=${r.x}`);
  assert.ok(r.x + r.width >= 240 && r.x + r.width <= 243, `right=${r.x + r.width}`);
  assert.ok(r.y < 700 && r.y + r.height > 700 + 8, 'covers the glyph height around the baseline');
});

test('match spanning two text runs on one line produces one rect over both', () => {
  const rects = findRedactionRects([item('John', 50, 500, 40), item('Doe', 95, 500, 30)], buildMatchers({ keywords: 'John Doe' }));
  assert.equal(rects.length, 1);
  assert.ok(rects[0].x <= 50 && rects[0].x + rects[0].width >= 125);
});

test('matching is case-insensitive and whitespace tolerant; no match returns nothing', () => {
  const items = [item('Project   Valkyrie', 10, 10, 180)];
  assert.equal(findRedactionRects(items, buildMatchers({ keywords: 'project valkyrie' })).length, 1);
  assert.equal(findRedactionRects(items, buildMatchers({ keywords: 'apollo' })).length, 0);
});

test('patterns: ssn, credit card, email, phone are found', () => {
  const items = [item('SSN 123-45-6789 card 4532 8912 3456 7890 mail a.b@corp.com tel +1 (555) 234-5678', 0, 100, 800)];
  const m = buildMatchers({ patterns: ['ssn', 'credit_card', 'email', 'phone'] });
  const types = findRedactionRects(items, m).map((r) => r.type).sort();
  assert.deepEqual([...new Set(types)], ['credit_card', 'email', 'phone', 'ssn']);
});

test('special regex characters in a keyword are taken literally', () => {
  const items = [item('cost $1,450.00 (net)', 0, 0, 200)];
  assert.equal(findRedactionRects(items, buildMatchers({ keywords: '$1,450.00 (net)' })).length, 1);
  assert.equal(findRedactionRects(items, buildMatchers({ keywords: '.*' })).length, 0);
});

test('summariseMatches counts per pattern with samples', () => {
  const rects = findRedactionRects([item('a@x.com b@y.com', 0, 0, 150)], buildMatchers({ patterns: ['email'] }));
  const s = summariseMatches(rects, 3);
  assert.equal(s[0].count, 2);
  assert.equal(s[0].pageNumber, 3);
  assert.deepEqual(s[0].samples, ['a@x.com', 'b@y.com']);
});

test('splitKeywordList accepts strings and arrays', () => {
  assert.deepEqual(splitKeywordList('a, b;c\n d'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(splitKeywordList('John Doe, $500,000, 1,450.00'), ['John Doe', '$500,000', '1,450.00']);
  assert.deepEqual(splitKeywordList([' x ', '']), ['x']);
});

test('itemsToLines rebuilds reading order and spacing; ligatures are expanded', () => {
  const lines = itemsToLines([item('world', 60, 700, 30), item('Hello', 10, 700, 40), item('Secondﬁ line', 10, 680, 90), item('', 0, 650, 0)]);
  assert.deepEqual(lines.map((l) => l.text), ['Hello world', 'Secondfi line']);
});

test('detectTitleFromLines prefers the largest text and joins a wrapped title', () => {
  const lines = itemsToLines([item('Quarterly Financial', 10, 800, 200, 30), item('Report 2026', 10, 765, 150, 30), item('Prepared by Finance', 10, 740, 140, 12)]);
  assert.equal(detectTitleFromLines(lines), 'Quarterly Financial Report 2026');
  assert.equal(detectTitleFromLines([]), '');
});

test('toFileNameStem makes safe names', () => {
  assert.equal(toFileNameStem('Quarterly Report: 2026/Q1?'), 'Quarterly_Report_2026_Q1');
  assert.equal(toFileNameStem('Café déjà vu'), 'Cafe_deja_vu');
  assert.equal(toFileNameStem('???'), 'Renamed_Document');
});
