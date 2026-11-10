import { test, describe } from 'node:test';
import assert from 'node:assert';
import { PDFDocument } from 'pdf-lib';
import { lineEnds, arrowHead, boundsOfPoints, toLocalPoints, toPagePoints } from '../src/core/canvas/vector-renderer.js';
import { StateStore } from '../src/core/state-store.js';
import { PdfExporter } from '../src/core/engine/exporter.js';

describe('vector geometry', () => {
  test('lineEnds follows the drag direction', () => {
    assert.deepStrictEqual(lineEnds({}, 100, 50), { x1: 0, y1: 0, x2: 100, y2: 50 });
    assert.deepStrictEqual(lineEnds({ flipX: true }, 100, 50), { x1: 100, y1: 0, x2: 0, y2: 50 });
    assert.deepStrictEqual(lineEnds({ flipY: true }, 100, 50), { x1: 0, y1: 50, x2: 100, y2: 0 });
    assert.deepStrictEqual(lineEnds({ flipX: true, flipY: true }, 100, 50), { x1: 100, y1: 50, x2: 0, y2: 0 });
  });

  test('flat lines stay perfectly straight in the middle of their slim box', () => {
    assert.deepStrictEqual(lineEnds({ flatY: true }, 100, 12), { x1: 0, y1: 6, x2: 100, y2: 6 });
    assert.deepStrictEqual(lineEnds({ flatX: true, flipY: true }, 12, 80), { x1: 6, y1: 80, x2: 6, y2: 0 });
  });

  test('arrow head has its tip at the line end and is symmetric about the line', () => {
    const [tip, a, b] = arrowHead(0, 0, 100, 0, 2);
    assert.deepStrictEqual(tip, [100, 0]);
    assert.ok(a[0] < 100 && b[0] < 100);
    assert.ok(Math.abs(a[1] + b[1]) < 1e-9, 'barbs are mirror images');
  });

  test('drawing points round-trip between page space and box-local space', () => {
    const page = [{ x: 0.2, y: 0.3 }, { x: 0.4, y: 0.5 }, { x: 0.3, y: 0.4 }];
    const box = boundsOfPoints(page, 0.01, 0.01);
    const local = toLocalPoints(page, box);
    local.forEach((p) => assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));
    const back = toPagePoints({ ...box, points: local });
    back.forEach((p, i) => {
      assert.ok(Math.abs(p.x - page[i].x) < 1e-9);
      assert.ok(Math.abs(p.y - page[i].y) < 1e-9);
    });
  });

  test('a horizontal stroke gets a non-zero box', () => {
    const box = boundsOfPoints([{ x: 0.1, y: 0.5 }, { x: 0.6, y: 0.5 }]);
    assert.ok(box.height > 0);
  });

  test('moving or resizing a drawing only changes its box: the stroke follows without remapping points', () => {
    const page = [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.4 }];
    const box = boundsOfPoints(page);
    const ann = { ...box, points: toLocalPoints(page, box) };
    const moved = toPagePoints({ ...ann, x: ann.x + 0.1, y: ann.y + 0.1 });
    assert.ok(Math.abs(moved[0].x - 0.3) < 1e-9 && Math.abs(moved[1].y - 0.5) < 1e-9);
    const scaled = toPagePoints({ ...ann, width: ann.width * 2 });
    assert.ok(Math.abs(scaled[1].x - (0.2 + 0.4)) < 1e-9);
  });
});

describe('export of vector objects', () => {
  test('arrows, lines and drawings export without errors in all directions', async () => {
    const src = await PDFDocument.create();
    src.addPage([400, 400]);
    const bytes = await src.save();
    const store = new StateStore();
    store.setDocument(bytes.buffer, 'd.pdf', 1);
    const base = { x: 0.2, y: 0.2, width: 0.3, height: 0.2, strokeColor: '#ff0000', strokeWidth: 3 };
    for (const [shapeType, flags] of [['arrow', {}], ['arrow', { flipX: true, flipY: true }], ['line', { flatY: true }], ['line', { flatX: true }], ['ellipse', {}], ['rectangle', { fillColor: '#00ff00' }]]) {
      store.addAnnotation(1, { id: `s${Math.random()}`, type: 'shape', shapeType, ...base, ...flags });
    }
    const pts = [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0 }];
    store.addAnnotation(1, { id: 'd1', type: 'drawing', x: 0.4, y: 0.5, width: 0.3, height: 0.2, points: pts, color: '#0000ff', strokeWidth: 4 });
    store.addAnnotation(1, { id: 'h1', type: 'drawing', x: 0.1, y: 0.8, width: 0.5, height: 0.05, points: pts, color: '#ffe14d', strokeWidth: 16, isHighlighter: true });
    const out = await PdfExporter.exportPdf(bytes, store.getState());
    assert.strictEqual((await PDFDocument.load(out)).getPageCount(), 1);
  });
});
