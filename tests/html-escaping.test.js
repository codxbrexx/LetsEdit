import { test, describe } from 'node:test';
import assert from 'node:assert';
import { escapeHtml, ownedBytes } from '../src/utils/pdfjs-helpers.js';

describe('escapeHtml', () => {
  test('neutralises markup and attribute breakouts', () => {
    const evil = `"><img src=x onerror=alert(1)> <script>alert('x')</script> & ' `;
    const out = escapeHtml(evil);
    assert.ok(!/[<>"]/.test(out), out);
    assert.ok(out.includes('&lt;img'));
    assert.ok(out.includes('&amp;'));
    assert.ok(out.includes('&#39;'));
  });
  test('handles null, undefined and numbers', () => {
    assert.strictEqual(escapeHtml(null), '');
    assert.strictEqual(escapeHtml(undefined), '');
    assert.strictEqual(escapeHtml(42), '42');
  });
});

describe('ownedBytes (pdf.js transfers the buffer it is given)', () => {
  test('returns a private copy for Uint8Array, ArrayBuffer and views', () => {
    const buf = new Uint8Array([1, 2, 3, 4]).buffer;
    const copies = [ownedBytes(new Uint8Array(buf)), ownedBytes(buf), ownedBytes(new DataView(buf, 1, 2))];
    for (const c of copies) assert.notStrictEqual(c.buffer, buf);
    assert.deepStrictEqual([...copies[0]], [1, 2, 3, 4]);
    assert.deepStrictEqual([...copies[1]], [1, 2, 3, 4]);
    assert.deepStrictEqual([...copies[2]], [2, 3]);
  });
  test('transferring the copy never detaches the original', () => {
    const original = new Uint8Array([9, 9, 9]);
    const copy = ownedBytes(original);
    structuredClone(copy, { transfer: [copy.buffer] }); // what the pdf.js worker does
    assert.strictEqual(original.byteLength, 3);
    assert.strictEqual(original[0], 9);
  });
});
