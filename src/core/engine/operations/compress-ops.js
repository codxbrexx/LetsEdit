/**
 * Compress PDF Operations
 *
 * Real size reduction, entirely client-side:
 *  1. Image recompression  - JPEG (DCT) and 8-bit RGB/Gray Flate images are re-encoded at a
 *                            lower JPEG quality and, if oversized, downscaled (per level).
 *  2. Stream compression   - uncompressed streams are Flate-compressed.
 *  3. Garbage collection   - objects no longer reachable from the trailer are dropped.
 *  4. Object streams       - saved with PDF 1.5 object streams / xref streams.
 *  5. Optional metadata strip.
 *
 * The result is never larger than the input: if nothing was gained the original bytes are returned.
 * The image codec is injectable so the pipeline is testable outside a browser.
 */

import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFDict,
  PDFArray,
  PDFRef,
  PDFStream
} from 'pdf-lib';

export const COMPRESSION_LEVELS = {
  less: 20,
  recommended: 50,
  extreme: 100
};

export function maxCompressionStrength(byteLength, pageCount) {
  const kibPerPage = byteLength / Math.max(1, pageCount || 1) / 1024;
  if (kibPerPage < 96) return 0;
  if (kibPerPage < 256) return 50;
  if (kibPerPage < 512) return 70;
  if (kibPerPage < 1024) return 85;
  return 100;
}

export function normalizeCompressOptions(options) {
  let opts = options;
  if (typeof opts === 'string') opts = { level: opts };
  opts = opts || {};
  let level = opts.level || opts.quality;
  if (!Object.hasOwn(COMPRESSION_LEVELS, level)) {
    if (level === 'low') level = 'extreme';
    else if (level === 'high') level = 'less';
    else level = 'recommended';
  }
  return {
    level,
    strength: Number.isFinite(opts.strength) ? Math.round(opts.strength) : COMPRESSION_LEVELS[level],
    removeMetadata: !!opts.removeMetadata,
    imageCodec: opts.imageCodec === undefined
      ? (typeof document === 'undefined' ? null : defaultBrowserImageCodec)
      : opts.imageCodec,
    onProgress: typeof opts.onProgress === 'function' ? opts.onProgress : null
  };
}

async function pipeThrough(bytes, stream) {
  const response = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await response.arrayBuffer());
}

export const flateCompress = (bytes) => pipeThrough(bytes, new CompressionStream('deflate'));
export const flateDecompress = (bytes) => pipeThrough(bytes, new DecompressionStream('deflate'));

/**
 * Browser image codec: (pixelsOrJpeg, info) -> JPEG bytes.
 * Input is either {jpeg: Uint8Array} or {raw: Uint8Array, channels: 1|3}.
 * Returns { bytes, width, height, channels } or null when unsupported.
 */
export async function defaultBrowserImageCodec(input, { width, height, maxEdge, quality }) {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));

  let bitmap;
  if (input.jpeg) {
    bitmap = await createImageBitmap(new Blob([input.jpeg], { type: 'image/jpeg' }), {
      imageOrientation: 'none',
      colorSpaceConversion: 'none'
    });
  } else {
    const rgba = new Uint8ClampedArray(width * height * 4);
    const { raw, channels } = input;
    for (let i = 0, p = 0, q = 0; i < width * height; i++) {
      if (channels === 3) {
        rgba[q++] = raw[p++]; rgba[q++] = raw[p++]; rgba[q++] = raw[p++];
      } else {
        const v = raw[p++]; rgba[q++] = v; rgba[q++] = v; rgba[q++] = v;
      }
      rgba[q++] = 255;
    }
    bitmap = await createImageBitmap(new ImageData(rgba, width, height));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, outW, outH);
  bitmap.close?.();

  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());

  // Detect gray vs colour output from the JPEG SOF component count.
  let channels = input.channels === 1 ? 1 : 3;
  const probe = readJpegInfo(bytes);
  if (probe) channels = probe.components;
  return { bytes, width: outW, height: outH, channels };
}

/** Parse the SOF marker of a JPEG: width, height, number of components. */
export function readJpegInfo(b) {
  if (!b || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], components: b[i + 9] };
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

function nameOf(obj) {
  return obj instanceof PDFName ? obj.decodeText?.() ?? String(obj).replace(/^\//, '') : null;
}

function filtersOf(dict) {
  const f = dict.get(PDFName.of('Filter'));
  if (!f) return [];
  if (f instanceof PDFArray) return f.asArray().map(nameOf);
  return [nameOf(f)];
}

function numberOf(context, v) {
  const o = v instanceof PDFRef ? context.lookup(v) : v;
  return o instanceof PDFNumber ? o.asNumber() : undefined;
}

function colorSpaceName(context, dict) {
  let cs = dict.get(PDFName.of('ColorSpace'));
  if (cs instanceof PDFRef) cs = context.lookup(cs);
  return cs instanceof PDFName ? nameOf(cs) : null;
}

/** Recompress eligible images in-place. Returns count/bytes saved. */
async function recompressImages(doc, cfg, strength) {
  const { context } = doc;
  const stats = { images: 0, recompressed: 0, bytesSaved: 0 };
  const entries = [];
  const masks = new Set();
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (nameOf(obj.dict.get(PDFName.of('Subtype'))) !== 'Image') continue;
    entries.push([ref, obj]);
    for (const key of ['SMask', 'Mask']) {
      const mask = obj.dict.get(PDFName.of(key));
      if (mask instanceof PDFRef) masks.add(mask);
    }
  }

  let done = 0;
  for (const [ref, stream] of entries) {
    stats.images++;
    const dict = stream.dict;
    try {
      // Skip stencil masks, images with soft masks / colour-key masks, indexed & CMYK spaces.
      if (dict.get(PDFName.of('ImageMask'))?.toString() === 'true') continue;
      if (masks.has(ref) || ['SMask', 'Mask', 'SMaskInData', 'Decode', 'DecodeParms'].some(
        key => dict.has(PDFName.of(key))
      )) continue;

      const width = numberOf(context, dict.get(PDFName.of('Width')));
      const height = numberOf(context, dict.get(PDFName.of('Height')));
      if (!width || !height) continue;
      const cs = colorSpaceName(context, dict);
      if (cs !== 'DeviceRGB' && cs !== 'DeviceGray') continue;
      const bpc = numberOf(context, dict.get(PDFName.of('BitsPerComponent')));
      const filters = filtersOf(dict);
      const original = stream.getContents();
      if (original.length < 16 * 1024 || width * height < 40_000 || bpc !== 8) continue;
      let input = null;

      if (filters.length === 1 && filters[0] === 'DCTDecode') {
        input = { jpeg: original, channels: cs === 'DeviceGray' ? 1 : 3 };
      } else if (filters.length === 1 && filters[0] === 'FlateDecode') {
        const channels = cs === 'DeviceGray' ? 1 : 3;
        const raw = await flateDecompress(original);
        if (raw.length !== width * height * channels) continue;
        input = { raw, channels };
      } else {
        continue;
      }

      const sourceEdge = Math.max(width, height);
      const maxEdge = Math.max(4200 - (24 * strength), Math.ceil(sourceEdge * 2 / 3));
      const quality = 0.92 - (0.0026 * strength);
      const out = await cfg.imageCodec(input, { width, height, maxEdge, quality });
      if (!out || !out.bytes) continue;

      const gain = original.length - out.bytes.length;
      if (gain <= original.length * 0.05) continue;

      const newDict = dict.clone(context);
      newDict.set(PDFName.of('Width'), PDFNumber.of(out.width));
      newDict.set(PDFName.of('Height'), PDFNumber.of(out.height));
      newDict.set(PDFName.of('ColorSpace'), PDFName.of(out.channels === 1 ? 'DeviceGray' : 'DeviceRGB'));
      newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
      newDict.set(PDFName.of('Length'), PDFNumber.of(out.bytes.length));
      context.assign(ref, PDFRawStream.of(newDict, out.bytes));
      stats.recompressed++;
      stats.bytesSaved += gain;
    } catch (err) {
      // A single undecodable image must never fail the whole job.
      console.warn('Compress: skipped an image', err?.message || err);
    } finally {
      done++;
      cfg.onProgress?.({ stage: 'images', current: done, total: entries.length });
    }
  }
  return stats;
}

/** Flate-compress raw streams that have no filter (content streams, fonts, metadata, ...). */
async function deflateRawStreams(doc) {
  if (typeof CompressionStream === 'undefined') return 0;
  const { context } = doc;
  let n = 0;
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.has(PDFName.of('Filter'))) continue;
    const type = nameOf(dict.get(PDFName.of('Type')));
    if (type === 'XRef' || type === 'ObjStm') continue;
    const bytes = obj.getContents();
    if (bytes.length < 128) continue;
    const packed = await flateCompress(bytes);
    if (packed.length >= bytes.length) continue;
    const newDict = dict.clone(context);
    newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    newDict.set(PDFName.of('Length'), PDFNumber.of(packed.length));
    context.assign(ref, PDFRawStream.of(newDict, packed));
    n++;
  }
  return n;
}

/** Drop indirect objects that are not reachable from the trailer. */
export function collectGarbage(doc) {
  const { context } = doc;
  const keep = new Set();
  const stack = [];
  const trailer = context.trailerInfo;
  for (const key of ['Root', 'Info', 'Encrypt']) {
    if (trailer[key] instanceof PDFRef) stack.push(trailer[key]);
  }

  const visitObj = (obj) => {
    if (!obj) return;
    if (obj instanceof PDFRef) { stack.push(obj); return; }
    if (obj instanceof PDFDict) { for (const [, v] of obj.entries()) visitObj(v); return; }
    if (obj instanceof PDFArray) { for (const v of obj.asArray()) visitObj(v); return; }
    if (obj instanceof PDFStream) visitObj(obj.dict);
  };

  while (stack.length) {
    const ref = stack.pop();
    const tag = ref.toString();
    if (keep.has(tag)) continue;
    keep.add(tag);
    visitObj(context.lookup(ref));
  }

  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!keep.has(ref.toString())) { context.delete(ref); removed++; }
  }
  return removed;
}

export class CompressOps {
  static COMPRESSION_LEVELS = COMPRESSION_LEVELS;

  static async compressPdf(pdfBytes, options = {}) {
    const cfg = normalizeCompressOptions(options);
    const original = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
    const originalSize = original.byteLength;

    const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });

    if (doc.isEncrypted) {
      throw new Error('This PDF is password-protected. Unlock it first, then compress.');
    }
    const maxStrength = maxCompressionStrength(originalSize, doc.getPageCount());
    const hasSignature = doc.context.enumerateIndirectObjects().some(([, obj]) =>
      obj instanceof PDFDict && obj.has(PDFName.of('Contents')) &&
      doc.context.lookup(obj.get(PDFName.of('ByteRange'))) instanceof PDFArray
    );
    if (hasSignature) {
      return {
        bytes: original, compressedBytes: original, originalSize, compressedSize: originalSize,
        savingsPercent: 0, level: cfg.level, strength: 0, maxStrength, keptOriginal: true, hasSignature,
        report: { imagesFound: 0, imagesRecompressed: 0, imageBytesSaved: 0, streamsDeflated: 0, orphanObjectsRemoved: 0 }
      };
    }
    const strength = cfg.imageCodec ? Math.max(0, Math.min(cfg.strength, maxStrength)) : 0;

    if (cfg.removeMetadata) {
      const info = doc.context.trailerInfo;
      delete info.Info;
      doc.catalog.delete(PDFName.of('Metadata'));
    }

    const imageStats = strength > 0
      ? await recompressImages(doc, cfg, strength)
      : { images: 0, recompressed: 0, bytesSaved: 0 };
    const deflated = await deflateRawStreams(doc);
    const removedObjects = collectGarbage(doc);

    const packed = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });

    let bytes = packed;
    let keptOriginal = false;
    if (packed.byteLength >= originalSize) {
      bytes = original;
      keptOriginal = true;
    }
    const compressedSize = bytes.byteLength;
    const savings = Math.max(0, originalSize - compressedSize);

    return {
      bytes,
      compressedBytes: bytes,
      originalSize,
      compressedSize,
      savingsPercent: originalSize > 0 ? Math.round((savings / originalSize) * 100) : 0,
      level: cfg.level,
      strength,
      maxStrength,
      keptOriginal,
      hasSignature,
      report: {
        imagesFound: imageStats.images,
        imagesRecompressed: imageStats.recompressed,
        imageBytesSaved: imageStats.bytesSaved,
        streamsDeflated: deflated,
        orphanObjectsRemoved: removedObjects
      }
    };
  }
}
