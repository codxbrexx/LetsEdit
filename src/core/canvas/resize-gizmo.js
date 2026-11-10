/**
 * Resize Gizmo & Drag Handler
 * 8-point bounding handles (nw, n, ne, e, se, s, sw, w) and drag-to-move for page annotations.
 *
 * Rules that keep editing predictable:
 *  - The annotation itself is NOT touched while dragging: only the DOM element moves (and vector objects repaint
 *    live). The new geometry is committed once, on release, through the store, so a move or resize is exactly one
 *    undo step and undo really restores the previous position.
 *  - Pointer events are used, so objects can be moved and resized with a finger or pen as well as a mouse.
 *  - Holding Shift while dragging a corner handle keeps the proportions.
 */

import { store } from '../state-store.js';

const MIN_W = 0.02;
const MIN_H = 0.015;

function pageSize(pageElements, pageNum) {
  const refs = pageElements.get(pageNum);
  if (!refs) return null;
  return { w: refs.wrap.clientWidth || 1, h: refs.wrap.clientHeight || 1 };
}

function applyBox(el, box, size) {
  el.style.left = `${box.x * size.w}px`;
  el.style.top = `${box.y * size.h}px`;
  el.style.width = `${box.width * size.w}px`;
  el.style.height = `${box.height * size.h}px`;
  if (typeof el._redrawVector === 'function') el._redrawVector(box.width * size.w, box.height * size.h);
}

export class ResizeGizmo {
  static attachResizeHandles(el, pageNum, ann, pageElements, onSelect) {
    const directions = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    for (const dir of directions) {
      const handle = document.createElement('div');
      handle.className = `resize-handle handle-${dir}`;
      handle.dataset.dir = dir;
      handle.style.touchAction = 'none';

      handle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const size = pageSize(pageElements, pageNum);
        if (!size) return;
        if (onSelect) onSelect(pageNum, ann, el);

        const start = { x: ann.x, y: ann.y, width: ann.width, height: ann.height };
        const ratio = start.width / Math.max(start.height, 1e-6);
        const startX = e.clientX;
        const startY = e.clientY;
        let cur = { ...start };

        const onMove = (ev) => {
          const dx = (ev.clientX - startX) / size.w;
          const dy = (ev.clientY - startY) / size.h;
          let { x, y, width, height } = start;

          if (dir.includes('e')) width = Math.max(MIN_W, start.width + dx);
          if (dir.includes('w')) {
            width = Math.max(MIN_W, start.width - dx);
            x = start.x + (start.width - width);
          }
          if (dir.includes('s')) height = Math.max(MIN_H, start.height + dy);
          if (dir.includes('n')) {
            height = Math.max(MIN_H, start.height - dy);
            y = start.y + (start.height - height);
          }

          // Shift on a corner: keep proportions (use the larger movement)
          if (ev.shiftKey && dir.length === 2) {
            const byWidth = Math.abs(width - start.width) * size.w >= Math.abs(height - start.height) * size.h;
            if (byWidth) height = Math.max(MIN_H, width / ratio);
            else width = Math.max(MIN_W, height * ratio);
            if (dir.includes('w')) x = start.x + (start.width - width);
            if (dir.includes('n')) y = start.y + (start.height - height);
          }

          // Keep the object on the page
          x = Math.max(0, Math.min(1 - Math.min(width, 1), x));
          y = Math.max(0, Math.min(1 - Math.min(height, 1), y));
          cur = { x, y, width, height };
          applyBox(el, cur, size);
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          const changed = ['x', 'y', 'width', 'height'].some((k) => Math.abs(cur[k] - start[k]) > 1e-6);
          if (changed) store.updateAnnotation(pageNum, ann.id, cur);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      el.appendChild(handle);
    }
  }

  static makeDraggable(el, pageNum, ann, pageElements, onSelect) {
    el.style.touchAction = 'none';

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest('.annot-delete-btn') || e.target.closest('.resize-handle')) return;
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;

      e.stopPropagation();
      if (onSelect) onSelect(pageNum, ann, el);

      const size = pageSize(pageElements, pageNum);
      if (!size) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const origX = Number.isFinite(ann.x) ? ann.x : 0;
      const origY = Number.isFinite(ann.y) ? ann.y : 0;
      const annW = (Number.isFinite(ann.width) && ann.width > 0) ? ann.width : Math.max(0.04, el.offsetWidth / size.w);
      const annH = (Number.isFinite(ann.height) && ann.height > 0) ? ann.height : Math.max(0.02, el.offsetHeight / size.h);
      let cur = { x: origX, y: origY };
      let moved = false;

      const onMove = (ev) => {
        if (Math.abs(ev.clientX - startX) > 3 || Math.abs(ev.clientY - startY) > 3) moved = true;
        if (!moved) return;
        const dx = (ev.clientX - startX) / size.w;
        const dy = (ev.clientY - startY) / size.h;
        cur = {
          x: Math.max(0, Math.min(Math.max(0, 1 - annW), origX + dx)),
          y: Math.max(0, Math.min(Math.max(0, 1 - annH), origY + dy))
        };
        el.style.left = `${cur.x * size.w}px`;
        el.style.top = `${cur.y * size.h}px`;
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (moved) store.updateAnnotation(pageNum, ann.id, { x: cur.x, y: cur.y, width: annW, height: annH });
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }
}
