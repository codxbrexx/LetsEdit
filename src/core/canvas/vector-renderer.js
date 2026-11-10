/**
 * Vector annotations (rectangle, ellipse, line, arrow, freehand drawing, highlighter) as SVG.
 *
 * Drawing them as DOM/SVG instead of painting a canvas makes them real objects: they can be hit-tested
 * accurately on their stroke, selected, moved, resized (live) and deleted like text and images.
 *
 * Model
 *  - shape:   box (x, y, width, height) in page-normalised units, strokeWidth in PDF points.
 *             line/arrow run from one corner to the opposite corner; flipX / flipY choose which diagonal.
 *  - drawing: box in page-normalised units; `points` are normalised to that box (0..1 inside it);
 *             strokeWidth is "px on a 600px wide page" (the same convention the export uses).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** Bounding box of drawing points given in page-normalised coordinates, padded so the stroke fits. */
export function boundsOfPoints(points, padX = 0, padY = 0) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  minX = Math.max(0, minX - padX); minY = Math.max(0, minY - padY);
  maxX = Math.min(1, maxX + padX); maxY = Math.min(1, maxY + padY);
  return { x: minX, y: minY, width: Math.max(maxX - minX, 0.002), height: Math.max(maxY - minY, 0.002) };
}

/** Convert page-normalised points to box-local (0..1 inside the box). */
export function toLocalPoints(points, box) {
  return points.map((p) => ({ x: (p.x - box.x) / box.width, y: (p.y - box.y) / box.height }));
}

/** Convert box-local points back to page-normalised coordinates. */
export function toPagePoints(ann) {
  return (ann.points || []).map((p) => ({ x: ann.x + p.x * ann.width, y: ann.y + p.y * ann.height }));
}

/** The two end points of a line/arrow inside a W x H box, honouring its flips. */
export function lineEnds(ann, W, H) {
  const x1 = ann.flipX ? W : 0;
  const x2 = ann.flipX ? 0 : W;
  const y1 = ann.flipY ? H : 0;
  const y2 = ann.flipY ? 0 : H;
  // A straight horizontal / vertical line sits in the middle of its (slim) box
  if (ann.flatY) return { x1, y1: H / 2, x2, y2: H / 2 };
  if (ann.flatX) return { x1: W / 2, y1, x2: W / 2, y2 };
  return { x1, y1, x2, y2 };
}

/** Points of the arrow head triangle for a line ending at (x2, y2). */
export function arrowHead(x1, y1, x2, y2, strokePx) {
  const headLen = Math.max(9, strokePx * 3.5);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7;
  return [
    [x2, y2],
    [x2 - headLen * Math.cos(angle - spread), y2 - headLen * Math.sin(angle - spread)],
    [x2 - headLen * Math.cos(angle + spread), y2 - headLen * Math.sin(angle + spread)]
  ];
}

/**
 * Paint an annotation into an <svg> sized W x H (pixels).
 * @param {SVGElement} svg
 * @param {object} ann
 * @param {number} W element width in px
 * @param {number} H element height in px
 * @param {number} zoom current zoom (px per PDF point)
 * @param {number} pageWidthPx rendered page width in px (for the drawing stroke convention)
 */
export function paintVector(svg, ann, W, H, zoom, pageWidthPx) {
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  svg.setAttribute('viewBox', `0 0 ${Math.max(W, 1)} ${Math.max(H, 1)}`);

  if (ann.type === 'markup') {
    const color = ann.color || '#ffe14d';
    const opacity = ann.opacity ?? (ann.markupType === 'highlight' ? 0.4 : 1);
    svg.style.opacity = opacity;
    for (const r of ann.rects || []) {
      const x = r.x * W, y = r.y * H, w = r.width * W, h = r.height * H;
      // transparent hit area so the markup can be selected anywhere along its text
      svg.appendChild(svgEl('rect', { x, y, width: w, height: h, fill: 'transparent', 'pointer-events': 'all' }));
      if (ann.markupType === 'underline' || ann.markupType === 'strikeout') {
        const ly = ann.markupType === 'underline' ? y + h * 0.9 : y + h * 0.52;
        svg.appendChild(svgEl('line', { x1: x, y1: ly, x2: x + w, y2: ly, stroke: color, 'stroke-width': Math.max(1, h * 0.07), 'stroke-linecap': 'round', 'pointer-events': 'none' }));
      } else {
        svg.appendChild(svgEl('rect', { x, y, width: w, height: h, rx: 2, fill: color, 'pointer-events': 'none' }));
      }
    }
    return;
  }

  if (ann.type === 'drawing') {
    const pts = ann.points || [];
    if (pts.length < 2) return;
    const strokePx = (ann.strokeWidth || 3) * (pageWidthPx / 600);
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${(p.x * W).toFixed(1)} ${(p.y * H).toFixed(1)}`).join(' ');
    const common = { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    // Wide invisible band so thin strokes are easy to click
    svg.appendChild(svgEl('path', { d, ...common, stroke: 'transparent', 'stroke-width': Math.max(14, strokePx + 8), 'pointer-events': 'stroke' }));
    svg.appendChild(svgEl('path', {
      d, ...common,
      stroke: ann.color || '#ff0000',
      'stroke-width': strokePx,
      'stroke-opacity': ann.opacity ?? (ann.isHighlighter ? 0.4 : 1),
      'pointer-events': 'none'
    }));
    return;
  }

  // shapes (opacity applies to the whole object)
  svg.style.opacity = ann.opacity ?? 1;
  const sw = Math.max(0.5, (ann.strokeWidth || 2) * zoom);
  const stroke = ann.strokeColor || '#000000';
  const filled = ann.fillColor && ann.fillColor !== 'transparent';
  const fill = filled ? ann.fillColor : 'none';
  const hit = (extra) => svgEl(extra.tag, { ...extra.attrs, fill: filled ? 'transparent' : 'none', stroke: 'transparent', 'stroke-width': Math.max(14, sw + 8), 'pointer-events': filled ? 'all' : 'stroke' });

  if (ann.shapeType === 'ellipse') {
    const attrs = { cx: W / 2, cy: H / 2, rx: Math.max(0, (W - sw) / 2), ry: Math.max(0, (H - sw) / 2) };
    svg.appendChild(hit({ tag: 'ellipse', attrs }));
    svg.appendChild(svgEl('ellipse', { ...attrs, fill, stroke, 'stroke-width': sw, 'pointer-events': 'none' }));
  } else if (ann.shapeType === 'line' || ann.shapeType === 'arrow') {
    const { x1, y1, x2, y2 } = lineEnds(ann, W, H);
    const attrs = { x1, y1, x2, y2 };
    svg.appendChild(hit({ tag: 'line', attrs }));
    svg.appendChild(svgEl('line', { ...attrs, stroke, 'stroke-width': sw, 'stroke-linecap': 'round', 'pointer-events': 'none' }));
    if (ann.shapeType === 'arrow') {
      const pts = arrowHead(x1, y1, x2, y2, sw).map((p) => p.join(',')).join(' ');
      svg.appendChild(svgEl('polygon', { points: pts, fill: stroke, stroke, 'stroke-width': 1, 'stroke-linejoin': 'round', 'pointer-events': 'none' }));
    }
  } else {
    const attrs = { x: sw / 2, y: sw / 2, width: Math.max(0, W - sw), height: Math.max(0, H - sw) };
    svg.appendChild(hit({ tag: 'rect', attrs }));
    svg.appendChild(svgEl('rect', { ...attrs, fill, stroke, 'stroke-width': sw, 'pointer-events': 'none' }));
  }
}
