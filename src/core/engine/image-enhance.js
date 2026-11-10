/**
 * Document-scan enhancement ("Auto-enhance document contrast").
 *
 * Auto-levels on luminance: the darkest ~1% maps to black and the paper tone (a high percentile) maps to white,
 * which removes the grey cast of camera/scanner captures while keeping colour. The maths are pure functions
 * so they can be tested without a browser; the canvas wrapper just feeds them pixels.
 */

/** Luminance percentile levels for RGBA pixel data. */
export function levelsFromRgba(data, lowPct = 0.01, highPct = 0.92) {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) continue; // ignore transparent pixels
    const y = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    hist[Math.min(255, Math.round(y))]++;
    n++;
  }
  if (n === 0) return { lo: 0, hi: 255 };
  const find = (pct) => {
    const target = n * pct;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };
  return { lo: find(lowPct), hi: find(highPct) };
}

/** Linearly stretch [lo, hi] to [0, 255] on every colour channel, in place. Returns false if skipped. */
export function applyLevelsRgba(data, lo, hi) {
  if (hi - lo < 24) return false; // already flat / nearly uniform: stretching would only amplify noise
  const scale = 255 / (hi - lo);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = (v - lo) * scale;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
  return true;
}

/**
 * Browser helper: enhance an image file's bytes, returning JPEG bytes (or null if it could not be processed,
 * in which case the caller keeps the original).
 */
export async function enhanceDocumentImage(bytes, { maxEdge = 2600, quality = 0.9 } = {}) {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const img = ctx.getImageData(0, 0, w, h);
    const { lo, hi } = levelsFromRgba(img.data);
    if (!applyLevelsRgba(img.data, lo, hi)) return null;
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
