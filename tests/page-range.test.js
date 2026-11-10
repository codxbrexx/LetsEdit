import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePageRange, parsePageGroups, validatePageRange, PageRangeError } from '../src/utils/page-range.js';

const pages = (expr, total = 10) => parsePageRange(expr, total).map((i) => i + 1);

test('plain numbers, ranges and lists', () => {
  assert.deepEqual(pages('3'), [3]);
  assert.deepEqual(pages('2-5'), [2, 3, 4, 5]);
  assert.deepEqual(pages('1-3, 7, 9-10'), [1, 2, 3, 7, 9, 10]);
  assert.deepEqual(pages('1;3;5'), [1, 3, 5]);
  assert.deepEqual(pages('1 3 5'), [1, 3, 5]);
  assert.deepEqual(pages(' 2 - 4 '), [2, 3, 4]);
});

test('open ended ranges and the last keyword', () => {
  assert.deepEqual(pages('8-'), [8, 9, 10]);
  assert.deepEqual(pages('-3'), [1, 2, 3]);
  assert.deepEqual(pages('last'), [10]);
  assert.deepEqual(pages('8-last'), [8, 9, 10]);
  assert.deepEqual(pages('1,last'), [1, 10]);
});

test('reversed ranges are read the intuitive way and ranges are clipped to the document', () => {
  assert.deepEqual(pages('5-3'), [3, 4, 5]);
  assert.deepEqual(pages('8-999'), [8, 9, 10]);
});

test('all / odd / even / empty', () => {
  assert.equal(pages('all').length, 10);
  assert.equal(pages('').length, 10);
  assert.equal(pages(null).length, 10);
  assert.deepEqual(pages('odd'), [1, 3, 5, 7, 9]);
  assert.deepEqual(pages('even'), [2, 4, 6, 8, 10]);
});

test('duplicates are removed from the union but kept per group', () => {
  assert.deepEqual(pages('1-3, 2-4'), [1, 2, 3, 4]);
  const groups = parsePageGroups('1-3, 2-4', 10);
  assert.equal(groups.length, 2);
  assert.equal(groups[1].label, '2-4');
});

test('arrays and numbers are accepted', () => {
  assert.deepEqual(pages([3, 1, 3]), [1, 3]);
  assert.deepEqual(pages(4), [4]);
});

test('invalid input throws a readable PageRangeError instead of silently selecting everything', () => {
  for (const bad of ['abc', '11', '0', '1-2-3', '12-14', '2,x']) {
    assert.throws(() => parsePageRange(bad, 10), PageRangeError, bad);
  }
  assert.throws(() => parsePageRange([99], 10), /does not exist/);
  assert.throws(() => parsePageRange('11', 10), /Page 11 does not exist \(the document has 10 pages\)/);
  assert.throws(() => parsePageRange('1', 0), /no pages/);
});

test('validatePageRange returns null when valid and a message otherwise', () => {
  assert.equal(validatePageRange('1-3', 5), null);
  assert.match(validatePageRange('9', 5), /does not exist/);
});

test('compressRanges produces a compact expression that parses back to the same pages', async () => {
  const { compressRanges } = await import('../src/utils/page-range.js');
  assert.equal(compressRanges([0, 1, 2, 4, 6, 7]), '1-3, 5, 7-8');
  assert.equal(compressRanges([]), '');
  assert.equal(compressRanges([5, 5, 3]), '4, 6');
  assert.deepEqual(parsePageRange(compressRanges([0, 2, 3, 9]), 10), [0, 2, 3, 9]);
});
