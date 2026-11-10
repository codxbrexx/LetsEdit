/**
 * Canvas Events & Interaction Handler
 * Handles mouse interactions, freehand drawing, live stroke preview,
 * eraser gestures, bounding box drawing (whiteout/shape/link), and inline text editing.
 */

import { store } from '../state-store.js';
import { uid } from '../../utils/helpers.js';
import { Toast } from '../../components/toast.js';
import { EraserHandler } from './eraser.js';
import { TextClustering } from './text-clustering.js';
import { getCssFontFamily, detectFontIdFromPdf } from '../font-registry.js';
import { FormTool } from '../../tools/form-tool.js';
import { openLinkPopover } from '../../components/link-popover.js';
import { boundsOfPoints, toLocalPoints } from './vector-renderer.js';
import { computeMarkupRects, buildMarkupAnnotation } from './text-markup.js';
import { measureTextPx } from './text-geometry.js';
import { geometryFromCluster, LINE_HEIGHT } from './text-geometry.js';

export class CanvasEventsHandler {
  static bindPageEvents(manager, pageNum, wrap, annotCanvas) {
    let drawingPoints = [];

    const getPos = (e) => {
      const rect = wrap.getBoundingClientRect();
      const clientX = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY;
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
      return {
        px: x,
        py: y,
        normX: x / rect.width,
        normY: y / rect.height
      };
    };

    const handlePointerDown = (e) => {
      if (e.target.closest('.annot-item') || e.target.closest('.inline-text-editor')) return;

      const state = store.getState();
      const pos = getPos(e);

      if (state.activeTool === 'eraser') {
        if (e.cancelable) e.preventDefault();
        manager.isErasing = true;
        EraserHandler.eraseAtPosition(pageNum, pos, wrap);
        return;
      } else if (state.activeTool === 'draw' || state.activeTool === 'highlight') {
        if (e.cancelable) e.preventDefault();
        manager.isDrawing = true;
        drawingPoints = [{ x: pos.normX, y: pos.normY }];
      } else if (state.activeTool === 'whiteout' || state.activeTool === 'redact') {
        if (e.cancelable) e.preventDefault();
        CanvasEventsHandler.startBoxDrawing(pageNum, 'whiteout', pos, wrap);
      } else if (state.activeTool === 'shape') {
        if (e.cancelable) e.preventDefault();
        CanvasEventsHandler.startBoxDrawing(pageNum, 'shape', pos, wrap);
      } else if (state.activeTool === 'link') {
        if (e.cancelable) e.preventDefault();
        CanvasEventsHandler.startBoxDrawing(pageNum, 'link', pos, wrap);
      } else if (state.activeTool === 'text') {
        // Stop the browser's default mousedown focus shift, which would instantly blur (and discard) the new input.
        if (e.cancelable) e.preventDefault();
        CanvasEventsHandler.promptNewText(pageNum, pos, wrap);
      } else if (state.activeTool === 'note' || state.activeTool === 'comment') {
        if (e.cancelable) e.preventDefault(); // keep the focus we are about to give the note's textarea
        CanvasEventsHandler.addStickyNote(pageNum, pos, wrap);
      } else if (state.activeTool === 'form' || state.activeTool === 'forms') {
        if (e.cancelable) e.preventDefault();
        const formType = state.activeFormType || 'text';
        FormTool.addField(formType, pageNum, pos.normX, pos.normY);
      }
    };

    wrap.addEventListener('mousedown', handlePointerDown);
    wrap.addEventListener('touchstart', handlePointerDown, { passive: false });

    const handlePointerMove = (e) => {
      const pos = getPos(e);
      if (manager.isErasing) {
        if (e.cancelable) e.preventDefault();
        EraserHandler.eraseAtPosition(pageNum, pos, wrap);
        return;
      }
      if (!manager.isDrawing) return;
      if (e.cancelable) e.preventDefault();
      drawingPoints.push({ x: pos.normX, y: pos.normY });

      // Live sketch on annotCanvas
      const ctx = annotCanvas.getContext('2d');
      const state = store.getState();
      ctx.save();
      const isHl = state.activeTool === 'highlight';
      ctx.strokeStyle = isHl ? (state.activeHighlightColor || '#ffe14d') : (state.activeColor || '#ff0000');
      ctx.lineWidth = (isHl ? (state.activeHighlightWidth || 16) : (state.activeStrokeWidth || 3)) * (wrap.clientWidth / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (state.activeTool === 'highlight') ctx.globalAlpha = 0.4;

      const p1 = drawingPoints[drawingPoints.length - 2];
      const p2 = drawingPoints[drawingPoints.length - 1];
      if (p1 && p2) {
        ctx.beginPath();
        ctx.moveTo(p1.x * wrap.clientWidth, p1.y * wrap.clientHeight);
        ctx.lineTo(p2.x * wrap.clientWidth, p2.y * wrap.clientHeight);
        ctx.stroke();
      }
      ctx.restore();
    };

    wrap.addEventListener('mousemove', handlePointerMove);
    wrap.addEventListener('touchmove', handlePointerMove, { passive: false });

    const stopAction = () => {
      manager.isErasing = false;
      if (!manager.isDrawing) return;
      manager.isDrawing = false;
      const state = store.getState();
      // Highlighter in "smart" mode: snap to the words under the drag (highlight / underline / strikeout)
      if (drawingPoints.length > 1 && state.activeTool === 'highlight' && state.activeHighlightMode !== 'freehand') {
        const markup = CanvasEventsHandler.snapStrokeToText(pageNum, wrap, drawingPoints, state);
        if (markup) {
          store.addAnnotation(pageNum, markup);
          drawingPoints = [];
          return;
        }
      }
      if (drawingPoints.length > 1) {
        const isHl = state.activeTool === 'highlight';
        const strokeWidth = isHl ? (state.activeHighlightWidth || 16) : (state.activeStrokeWidth || 3);
        // The object's box hugs the stroke (plus half the line width) so it can be selected, moved and resized.
        const wpx = wrap.clientWidth || 1;
        const hpx = wrap.clientHeight || 1;
        const half = (strokeWidth * (wpx / 600)) / 2 + 2;
        const box = boundsOfPoints(drawingPoints, half / wpx, half / hpx);
        store.addAnnotation(pageNum, {
          id: uid('draw'),
          type: 'drawing',
          points: toLocalPoints(drawingPoints, box), // 0..1 inside the box
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          color: isHl ? (state.activeHighlightColor || '#ffe14d') : (state.activeColor || '#ff0000'),
          strokeWidth,
          isHighlighter: isHl
        });
      }
      drawingPoints = [];
    };

    wrap.addEventListener('mouseup', stopAction);
    wrap.addEventListener('mouseleave', stopAction);
    wrap.addEventListener('touchend', stopAction);
    wrap.addEventListener('touchcancel', stopAction);
  }

  /** Build a markup annotation from a dragged stroke, or null if the stroke is not over any text. */
  static snapStrokeToText(pageNum, wrap, normPoints, state) {
    const wpx = wrap.clientWidth || 1;
    const hpx = wrap.clientHeight || 1;
    const lines = [];
    wrap.querySelectorAll('.pdf-text-layer .text-item').forEach((span) => {
      if (span.style.visibility === 'hidden') return; // that text is being edited / replaced
      const fontSize = parseFloat(span.style.fontSize) || 12;
      const bold = span.style.fontWeight === 'bold';
      const fontCss = getCssFontFamily(span.dataset.fontId || 'Helvetica');
      lines.push({
        left: parseFloat(span.style.left) || 0,
        top: parseFloat(span.style.top) || 0,
        width: parseFloat(span.style.width) || 0,
        height: parseFloat(span.style.height) || fontSize,
        text: span.dataset.originalText || span.textContent || '',
        fontSize,
        measure: (t) => measureTextPx(t, fontCss, fontSize, bold)
      });
    });
    const stroke = normPoints.map((p) => ({ x: p.x * wpx, y: p.y * hpx }));
    const found = computeMarkupRects(lines, stroke, () => 0);
    if (!found) return null;
    const style = state.activeMarkupStyle || 'highlight';
    const colors = state.activeMarkupColors || {};
    return buildMarkupAnnotation({
      id: uid('markup'),
      markupType: style,
      color: colors[style] || (style === 'highlight' ? '#ffe14d' : '#dc2626'),
      opacity: style === 'highlight' ? 0.4 : 1,
      rects: found.rects,
      text: found.text,
      wrapW: wpx,
      wrapH: hpx
    });
  }

  static promptNewText(pageNum, pos, wrap) {
    const state = store.getState();
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-text-editor new-text-editor';
    input.placeholder = 'Type text here...';
    const activeFontId = state.activeFontId || state.activeFontFamily || 'Helvetica';
    const isBold = !!(state.activeBold || state.activeFontBold);
    const isItalic = !!(state.activeFontItalic || state.activeItalic);
    const isUnderline = !!state.activeUnderline;
    const isStrike = !!state.activeStrikethrough;
    const textAlign = state.activeTextAlign || 'left';
    const textBg = state.activeTextBgColor || 'transparent';
    const opacity = state.activeOpacity !== undefined ? state.activeOpacity : 1;

    input.style.left = `${pos.px}px`;
    input.style.top = `${pos.py}px`;
    input.style.fontSize = `${(state.activeFontSize || 16) * (state.scale || 1)}px`;
    input.style.color = state.activeColor || '#000000';
    input.style.fontFamily = getCssFontFamily(activeFontId);
    input.style.fontWeight = isBold ? 'bold' : 'normal';
    input.style.fontStyle = isItalic ? 'italic' : 'normal';
    if (isUnderline && isStrike) input.style.textDecoration = 'underline line-through';
    else if (isUnderline) input.style.textDecoration = 'underline';
    else if (isStrike) input.style.textDecoration = 'line-through';
    input.style.textAlign = textAlign;
    if (textBg && textBg !== 'transparent') input.style.backgroundColor = textBg;
    input.style.opacity = opacity;

    let closed = false;
    const commit = () => {
      if (closed) return; // removing a focused input re-fires blur; commit must be idempotent
      closed = true;
      const text = input.value.trim();
      if (input.isConnected) input.remove();
      if (text) {
        store.addAnnotation(pageNum, {
          id: uid('text'),
          type: 'text',
          text,
          x: pos.normX,
          y: pos.normY,
          width: Math.min(0.4, (text.length * 10) / w),
          height: 30 / h,
          fontSize: state.activeFontSize || 16,
          fontId: activeFontId,
          fontFamily: activeFontId,
          color: state.activeColor || '#000000',
          bold: isBold,
          italic: isItalic,
          underline: isUnderline,
          strikethrough: isStrike,
          align: textAlign,
          bgColor: textBg,
          opacity: opacity,
          hasUnderlay: false
        });
      }
    };

    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') {
        closed = true; // cancel: discard what was typed
        if (input.isConnected) input.remove();
      }
    });

    wrap.querySelector('.pdf-dom-layer').appendChild(input);
    input.focus();
    // Touch browsers can still move focus after the handler; re-assert once the event settles.
    setTimeout(() => { if (input.isConnected && document.activeElement !== input) input.focus(); }, 0);
  }

  static addStickyNote(pageNum, pos, wrap) {
    const state = store.getState();
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const noteId = uid('note');
    const noteAnn = {
      id: noteId,
      type: 'note',
      text: '', // the textarea shows its own placeholder; the comment text starts empty
      author: 'User',
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      x: pos.normX,
      y: pos.normY,
      width: Math.max(0.04, 30 / w),
      height: Math.max(0.035, 30 / h),
      color: state.activeColor && state.activeColor !== '#000000' ? state.activeColor : '#f59e0b',
      isOpen: true
    };
    store.addAnnotation(pageNum, noteAnn);
    // Put the cursor straight into the new note so the user can start typing
    setTimeout(() => {
      const ta = document.querySelector(`#annot-${noteId} .note-textarea`);
      if (ta) ta.focus();
    }, 30);
  }

  static startBoxDrawing(pageNum, toolType, startPos, wrap) {
    const state = store.getState();
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;

    const box = document.createElement('div');
    box.className = 'live-drag-box';
    wrap.appendChild(box);

    // Which way the user dragged matters for lines and arrows (so they can point in any direction)
    let flipX = false;
    let flipY = false;

    const onMove = (e) => {
      const rect = wrap.getBoundingClientRect();
      const clientX = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY;
      const curX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const curY = Math.max(0, Math.min(rect.height, clientY - rect.top));

      flipX = curX < startPos.px;
      flipY = curY < startPos.py;
      const left = Math.min(startPos.px, curX);
      const top = Math.min(startPos.py, curY);
      const width = Math.abs(curX - startPos.px);
      const height = Math.abs(curY - startPos.py);

      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
      window.removeEventListener('touchcancel', onUp);

      const left = parseFloat(box.style.left) || 0;
      const top = parseFloat(box.style.top) || 0;
      const width = parseFloat(box.style.width) || 0;
      const height = parseFloat(box.style.height) || 0;

      box.remove();

      const isLineShape = toolType === 'shape' && (store.getState().subTool === 'line' || store.getState().subTool === 'arrow');
      if (isLineShape ? Math.max(width, height) > 6 : (width > 5 && height > 5)) {
        if (toolType === 'whiteout') {
          store.addAnnotation(pageNum, {
            id: uid('whiteout'),
            type: 'whiteout',
            isBlackout: state.activeRedactMode === 'black',
            x: left / w,
            y: top / h,
            width: width / w,
            height: height / h
          });
        } else if (toolType === 'shape') {
          const shapeType = state.subTool || 'rectangle';
          const isLine = shapeType === 'line' || shapeType === 'arrow';
          // A perfectly horizontal / vertical line has ~0 height / width: give it a grabbable box and keep it straight.
          const flatY = isLine && height < 6;
          const flatX = isLine && width < 6;
          const boxH = flatY ? 12 : height;
          const boxW = flatX ? 12 : width;
          const boxTop = flatY ? top + height / 2 - 6 : top;
          const boxLeft = flatX ? left + width / 2 - 6 : left;
          store.addAnnotation(pageNum, {
            id: uid('shape'),
            type: 'shape',
            shapeType,
            x: boxLeft / w,
            y: boxTop / h,
            width: boxW / w,
            height: boxH / h,
            flipX: isLine && flipX,
            flipY: isLine && flipY,
            flatX,
            flatY,
            strokeColor: state.activeColor || '#000000',
            strokeWidth: state.activeStrokeWidth || 2,
            fillColor: state.activeFillColor || 'transparent'
          });
        } else if (toolType === 'link') {
          // Ask where the link goes in a popover anchored to the new hotspot (no blocking prompt()).
          const wrapRect = wrap.getBoundingClientRect();
          const anchor = new DOMRect(wrapRect.left + left, wrapRect.top + top, width, height);
          const preview = document.createElement('div');
          preview.className = 'live-drag-box link-pending-box';
          preview.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;`;
          wrap.appendChild(preview);
          const st = store.getState();
          const pageCount = st.pageOrder.filter(p => !st.deletedPages.has(p)).length;
          openLinkPopover({
            rect: anchor,
            pageCount,
            onCancel: () => preview.remove(),
            onSubmit: (link) => {
              preview.remove();
              store.addAnnotation(pageNum, {
                id: uid('link'),
                type: 'link',
                ...link,
                x: left / w,
                y: top / h,
                width: Math.max(0.04, width / w),
                height: Math.max(0.02, height / h)
              });
              Toast.success(link.targetType === 'page' ? `Link to page ${link.pageTarget} added` : 'Link added');
            }
          });
        }
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
    window.addEventListener('touchcancel', onUp);
  }

  static makeExistingTextEditable(manager, span, pageNum, cluster) {
    const refs = manager.pageElements.get(pageNum);
    if (!refs) return;

    span.style.visibility = 'hidden';

    const wrapW = refs.wrap.clientWidth;
    const wrapH = refs.wrap.clientHeight;

    // Use the fontId resolved from FontRegistry during text clustering
    const clusterFontId = cluster.fontId || detectFontIdFromPdf(cluster.fontName);
    const cssFontFamily = getCssFontFamily(clusterFontId);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-text-editor';
    input.value = cluster.str;
    input.style.left = `${cluster.vx - 3}px`;
    input.style.top = `${cluster.top - 2}px`;
    input.style.width = `${Math.max(cluster.width + 16, 90)}px`;
    input.style.height = `${cluster.height + 6}px`;
    input.style.fontSize = `${cluster.fontSize}px`;
    // Show the Google Font (or closest match) for pixel-perfect editing fidelity
    input.style.fontFamily = cssFontFamily;
    if (cluster.isBold) input.style.fontWeight = 'bold';

    const updateInputWidth = () => {
      const charW = (cluster.fontSize || 14) * 0.62;
      const dynamicWidth = Math.max(cluster.width + 16, (input.value.length * charW) + 28);
      input.style.width = `${dynamicWidth}px`;
    };
    input.addEventListener('input', updateInputWidth);

    let isCommitted = false;
    const commitChange = () => {
      if (isCommitted) return;
      isCommitted = true;
      const newText = input.value;
      input.remove();

      if (newText && newText !== cluster.str) {
        const zoom = store.getState().scale || 1;
        const charW = (cluster.fontSize || 14) * 0.62;
        const finalW = Math.max(cluster.width, newText.length * charW);
        const geo = geometryFromCluster(cluster, wrapW, wrapH, zoom, { padY: 2 });
        store.addAnnotation(pageNum, {
          id: uid('text'),
          replacedClusterId: cluster.id,
          type: 'text',
          text: newText,
          x: geo.x,
          y: geo.y,
          width: (finalW + 14) / wrapW,
          height: geo.height,
          fontSize: geo.fontSize,
          // Preserve both fontId (for export) and fontFamily (legacy compat)
          fontId: clusterFontId,
          fontFamily: clusterFontId,
          bold: cluster.isBold,
          color: '#000000',
          hasUnderlay: true,
          replacedText: cluster.str
        });
      } else {
        span.style.visibility = 'visible';
      }
    };

    input.addEventListener('blur', commitChange);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        input.blur();
      } else if (e.key === 'Escape') {
        isCommitted = true;
        input.remove();
        span.style.visibility = 'visible';
      }
    });

    refs.domLayer.appendChild(input);
    input.focus();
    input.select();
  }

  /**
   * Turns an existing text annotation back into an active inline editor on double click.
   */
  static makeExistingAnnotationEditable(manager, pageNum, ann, el) {
    const refs = manager.pageElements.get(pageNum);
    if (!refs) return;

    el.style.visibility = 'hidden';

    const fontId = ann.fontId || ann.fontFamily || 'Helvetica';
    const cssFont = getCssFontFamily(fontId);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-text-editor';
    input.value = ann.text || '';
    input.style.left = `${el.offsetLeft}px`;
    input.style.top = `${el.offsetTop}px`;
    input.style.width = `${Math.max(el.offsetWidth + 16, 90)}px`;
    input.style.height = `${Math.max(el.offsetHeight + 4, 26)}px`;
    input.style.fontSize = `${(ann.fontSize || 16) * (store.getState().scale || 1)}px`;
    input.style.fontFamily = cssFont;
    if (ann.bold) input.style.fontWeight = 'bold';
    if (ann.italic) input.style.fontStyle = 'italic';
    input.style.color = ann.color || '#000000';

    const updateWidth = () => {
      const charW = (ann.fontSize || 16) * (store.getState().scale || 1) * 0.62;
      input.style.width = `${Math.max(el.offsetWidth + 16, (input.value.length * charW) + 28)}px`;
    };
    input.addEventListener('input', updateWidth);

    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      const newText = input.value;
      input.remove();
      if (newText && newText !== ann.text) {
        const charW = (ann.fontSize || 16) * (store.getState().scale || 1) * 0.62;
        const newW = Math.max(el.offsetWidth, newText.length * charW) / (refs.wrap.clientWidth || 1);
        store.updateAnnotation(pageNum, ann.id, { text: newText, width: newW });
      } else {
        el.style.visibility = 'visible';
      }
    };

    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        input.blur();
      } else if (e.key === 'Escape') {
        committed = true;
        input.remove();
        el.style.visibility = 'visible';
      }
    });

    refs.domLayer.appendChild(input);
    input.focus();
    input.select();
  }
}
