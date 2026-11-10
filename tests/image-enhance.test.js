import { test, describe } from 'node:test';
import assert from 'node:assert';
import { levelsFromRgba, applyLevelsRgba } from '../src/core/engine/image-enhance.js';

const rgba = (values) => new Uint8ClampedArray(values.flatMap((v) => [v, v, v, 255]));

describe('scan auto-levels', () => {
  test('grey-cast paper is stretched to white and ink to black', () => {
    // 90% paper at 190, 10% ink at 40
    const px = rgba([...Array(90).fill(190), ...Array(10).fill(40)]);
    const { lo, hi } = levelsFromRgba(px);
    assert.ok(lo <= 40 && hi >= 188, `lo=${lo} hi=${hi}`);
    assert.strictEqual(applyLevelsRgba(px, lo, hi), true);
    assert.strictEqual(px[0], 255, 'paper becomes white');
    assert.strictEqual(px[90 * 4], 0, 'ink becomes black');
  });

  test('colour is preserved (same stretch on every channel)', () => {
    const data = new Uint8ClampedArray([200, 100, 50, 255, 40, 40, 40, 255, 220, 220, 220, 255, 220, 220, 220, 255]);
    const { lo, hi } = levelsFromRgba(data, 0, 0.99);
    applyLevelsRgba(data, lo, hi);
    assert.ok(data[0] > data[1] && data[1] > data[2], 'hue ordering kept');
  });

  test('flat or nearly uniform images are left untouched', () => {
    const px = rgba(Array(100).fill(128));
    const { lo, hi } = levelsFromRgba(px);
    assert.strictEqual(applyLevelsRgba(px, lo, hi), false);
    assert.strictEqual(px[0], 128);
  });

  test('transparent pixels are ignored and an empty image does not crash', () => {
    const data = new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 0]);
    assert.deepStrictEqual(levelsFromRgba(data), { lo: 0, hi: 255 });
  });
});
