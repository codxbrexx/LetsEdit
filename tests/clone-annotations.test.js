import { test, describe } from 'node:test';
import assert from 'node:assert';
import { StateStore, cloneAnnotations } from '../src/core/state-store.js';

describe('cloneAnnotations / undo history', () => {
  test('copies annotations and their point/option arrays but shares large image strings', () => {
    const big = 'data:image/png;base64,' + 'A'.repeat(1000);
    const src = { 1: [{ id: 'a', type: 'drawing', points: [{ x: 0, y: 0 }], dataUrl: big }, { id: 'b', type: 'form', options: ['x'] }] };
    const copy = cloneAnnotations(src);
    assert.notStrictEqual(copy[1][0], src[1][0]);
    assert.notStrictEqual(copy[1][0].points, src[1][0].points);
    assert.notStrictEqual(copy[1][0].points[0], src[1][0].points[0]);
    assert.notStrictEqual(copy[1][1].options, src[1][1].options);
    assert.strictEqual(copy[1][0].dataUrl, src[1][0].dataUrl);
    copy[1][0].points[0].x = 99;
    assert.strictEqual(src[1][0].points[0].x, 0);
  });

  test('later edits never corrupt earlier undo steps', () => {
    const s = new StateStore();
    s.setDocument(new Uint8Array([1]).buffer, 'd.pdf', 1);
    s.addAnnotation(1, { id: 'p', type: 'drawing', points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }], x: 0, y: 0, width: 0.1, height: 0.1 });
    s.updateAnnotation(1, 'p', { x: 0.5 });
    s.getAnnotations(1)[0].points[0].x = 0.9; // in-place mutation after the snapshot
    s.undo(); // back to before the update
    const restored = s.getAnnotations(1)[0];
    assert.strictEqual(restored.x, 0);
    assert.strictEqual(restored.points[0].x, 0.1);
  });

  test('inline edits form a single undo step per typing burst', () => {
    const s = new StateStore();
    s.setDocument(new Uint8Array([1]).buffer, 'd.pdf', 1);
    s.addAnnotation(1, { id: 'f', type: 'form', formType: 'text', value: '' });
    const before = s.getState().history.length;
    for (const v of ['H', 'He', 'Hel', 'Hell', 'Hello']) s.updateAnnotationInline(1, 'f', { value: v });
    assert.strictEqual(s.getState().history.length, before + 1);
    assert.strictEqual(s.getAnnotations(1)[0].value, 'Hello');
    s.undo();
    assert.strictEqual(s.getAnnotations(1)[0].value, '');
  });
});
