import { test, describe } from 'node:test';
import assert from 'node:assert';
import { charRangeForSpan, snapToWords, computeMarkupRects, unionBox, buildMarkupAnnotation, markupPageRects } from '../src/core/canvas/text-markup.js';

// Monospace-ish measurer: 10px per character at fontSize 20 (0.5em)
const measure = (t, fs = 20) => t.length * fs * 0.5;
const line = (text, left = 100, top = 200) => ({ left, top, width: measure(text), height: 20, text, fontSize: 20 });

describe('text markup snapping', () => {
  test('charRangeForSpan maps pixels to character indexes', () => {
    const r = charRangeForSpan('hello world', 25, 62, 110, (t) => measure(t));
    assert.deepStrictEqual([r.start, r.end], [2, 7]); // x 25..62 touches chars 2..6
  });

  test('snapToWords expands to whole words and trims spaces', () => {
    assert.deepStrictEqual(snapToWords('The quick brown fox', 6, 12), { start: 4, end: 15 });
    assert.deepStrictEqual(snapToWords('a b c', 0, 3), { start: 0, end: 3 }); // already whole words
    const none = snapToWords('a  b', 1, 3);
    assert.ok(none.end <= none.start, 'only whitespace selected: nothing to mark');
    assert.deepStrictEqual(snapToWords('foo bar', 5, 6), { start: 4, end: 7 }); // mid-word grows both ways
  });

  test('a drag across a line highlights exactly the words under it', () => {
    const l = line('The quick brown fox');
    // drag from inside "quick" (x=100+55) to inside "brown" (x=100+120), at the text's height
    const stroke = [{ x: 155, y: 210 }, { x: 190, y: 211 }, { x: 220, y: 210 }];
    const out = computeMarkupRects([l], stroke, measure);
    assert.ok(out);
    assert.strictEqual(out.text, 'quick brown');
    assert.strictEqual(out.rects.length, 1);
    assert.ok(Math.abs(out.rects[0].x - (100 + 40)) < 1, 'starts at "quick"');
    assert.ok(Math.abs(out.rects[0].width - 110) < 1, 'covers "quick brown"');
  });

  test('a drag over several lines gives one rect per line', () => {
    const lines = [line('First line of text', 100, 100), line('Second line here', 100, 130), line('Third line', 100, 160)];
    const stroke = [{ x: 120, y: 110 }, { x: 200, y: 112 }, { x: 200, y: 140 }, { x: 120, y: 142 }];
    const out = computeMarkupRects(lines, stroke, measure);
    assert.strictEqual(out.rects.length, 2);
  });

  test('a stroke on empty page returns null (so the caller falls back to freehand)', () => {
    const out = computeMarkupRects([line('Some text')], [{ x: 500, y: 600 }, { x: 600, y: 610 }], measure);
    assert.strictEqual(out, null);
  });

  test('a stroke that only grazes the line with one point is ignored', () => {
    const out = computeMarkupRects([line('Some text')], [{ x: 120, y: 210 }, { x: 120, y: 400 }], measure);
    assert.strictEqual(out, null);
  });

  test('buildMarkupAnnotation stores rects box-local and markupPageRects restores page coordinates', () => {
    const rects = [{ x: 140, y: 198, width: 110, height: 24 }, { x: 100, y: 228, width: 60, height: 24 }];
    const ann = buildMarkupAnnotation({ id: 'm1', markupType: 'highlight', color: '#ffe14d', rects, text: 'x', wrapW: 600, wrapH: 800, opacity: 0.4 });
    ann.rects.forEach((r) => assert.ok(r.x >= 0 && r.x <= 1 && r.y >= 0 && r.y <= 1));
    const back = markupPageRects(ann);
    back.forEach((r, i) => {
      assert.ok(Math.abs(r.x * 600 - rects[i].x) < 1e-6);
      assert.ok(Math.abs(r.y * 800 - rects[i].y) < 1e-6);
      assert.ok(Math.abs(r.width * 600 - rects[i].width) < 1e-6);
    });
    assert.deepStrictEqual(Object.keys(unionBox(rects)), ['x', 'y', 'width', 'height']);
  });
});
