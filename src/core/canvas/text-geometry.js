/**
 * Shared geometry for text annotations, so what the user sees on screen is exactly what is exported.
 *
 *  - fontSize is stored in PDF points (zoom independent). On screen it is drawn at `fontSize * zoom` px.
 *  - `y` is the top of the text line box; the baseline sits at `y + BASELINE_RATIO * fontSize`.
 *  - the line box is LINE_HEIGHT * fontSize tall (covers ascenders and descenders).
 */

export const BASELINE_RATIO = 0.95;
export const LINE_HEIGHT = 1.2;

/** Annotation placement for text that already exists in the PDF (a pdf.js text cluster). */
export function geometryFromCluster(cluster, wrapW, wrapH, zoom, extra = {}) {
  const fsPx = cluster.fontSize;
  const top = cluster.vy - BASELINE_RATIO * fsPx;
  return {
    fontSize: fsPx / zoom,
    x: cluster.vx / wrapW,
    y: top / wrapH,
    height: (LINE_HEIGHT * fsPx + (extra.padY || 0)) / wrapH
  };
}

/** Measure text width in px using the same CSS font stack the editor displays. */
let measureCtx = null;
export function measureTextPx(text, fontCss, fontSizePx, bold = false) {
  if (typeof document === 'undefined') return text.length * fontSizePx * 0.55;
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${bold ? 'bold ' : ''}${fontSizePx}px ${fontCss}`;
  return measureCtx.measureText(text).width;
}
