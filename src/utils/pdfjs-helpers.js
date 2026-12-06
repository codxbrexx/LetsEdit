/**
 * pdf.js helpers that behave identically across pdf.js versions.
 */

/**
 * Release a pdf.js document and its worker resources.
 * pdf.js >= 5 exposes destroy() on the loading task (doc.loadingTask), older
 * builds exposed it on the document proxy. Never throws.
 */
export async function releasePdfDoc(doc) {
  if (!doc) return;
  try {
    if (typeof doc.destroy === 'function') {
      await doc.destroy();
    } else if (doc.loadingTask && typeof doc.loadingTask.destroy === 'function') {
      await doc.loadingTask.destroy();
    } else if (typeof doc.cleanup === 'function') {
      await doc.cleanup();
    }
  } catch {
    /* already released */
  }
}

/**
 * Bytes safe to hand to pdf.js. getDocument() TRANSFERS typed arrays to its worker, which detaches the caller's
 * buffer; always pass a private copy so the original file stays usable afterwards.
 */
export function ownedBytes(data) {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  if (data && data.buffer instanceof ArrayBuffer) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  return data;
}

/** Escape text for safe interpolation into HTML (text nodes and quoted attributes). */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
