/**
 * Split & Page Extraction Operations
 * Handles range splitting, split by size, split by bookmarks, extract every N pages,
 * split in half (book bisecting), and alternate mix (duplex scans).
 */

import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { extractPagesFromBytes, withPdfJsDocument } from '../text-extract.js';
import { parsePageGroups, parsePageRange } from '../../../utils/page-range.js';

export class SplitOps {
  /**
   * Splits or extracts pages from a PDF based on a range expression.
   * e.g. "1-2, 3" -> generates separate documents.
   */
  static async splitPdf(rawBytes, rangeExpression, options = {}) {
    if (!rawBytes) throw new Error('No PDF loaded to split');

    if (options?.mode === 'text' || (typeof rangeExpression === 'string' && rangeExpression.startsWith('text:'))) {
      const textParam = options?.keyword || (typeof rangeExpression === 'string' ? rangeExpression.replace('text:', '') : '');
      return await SplitOps.splitByText(rawBytes, { keyword: textParam, ...options });
    }

    if (options?.mode === 'size' || (typeof rangeExpression === 'string' && rangeExpression.startsWith('size:'))) {
      const sizeParam = options.maxBytes ?? (rangeExpression?.startsWith('size:') ? Number(rangeExpression.slice(5)) : undefined);
      return await SplitOps.splitBySize(rawBytes, sizeParam);
    }

    if (options?.mode === 'bookmarks' || rangeExpression === 'bookmarks') {
      return await SplitOps.splitByBookmarks(rawBytes, options);
    }

    if (options?.mode === 'every_n' || (typeof rangeExpression === 'string' && rangeExpression.startsWith('every:'))) {
      const nParam = options.everyN ?? (rangeExpression?.startsWith('every:') ? Number(rangeExpression.slice(6)) : undefined);
      return await SplitOps.splitEveryN(rawBytes, nParam);
    }

    const sourceDoc = await PDFDocument.load(rawBytes);
    const totalPages = sourceDoc.getPageCount();

    if (!rangeExpression || rangeExpression.trim().toLowerCase() === 'all') {
      const results = [];
      for (let i = 0; i < totalPages; i++) {
        const subDoc = await PDFDocument.create();
        const [page] = await subDoc.copyPages(sourceDoc, [i]);
        subDoc.addPage(page);
        const bytes = await subDoc.save();
        results.push({
          name: `page_${i + 1}.pdf`,
          bytes,
          pageCount: 1,
          pages: `${i + 1}`
        });
      }
      return results;
    }

    // One output file per comma separated group ("1-3, 5, 8-" -> three files). Bad input throws a readable error.
    const groups = parsePageGroups(rangeExpression, totalPages);
    const results = [];
    const occurrences = new Map();
    for (const g of groups) {
      if (!g.pages.length) throw new Error(`The range "${g.label}" contains no pages.`);
      const occurrence = (occurrences.get(g.label) ?? 0) + 1;
      occurrences.set(g.label, occurrence);
      const suffix = occurrence > 1 ? `_${occurrence}` : '';
      const subDoc = await PDFDocument.create();
      const pages = await subDoc.copyPages(sourceDoc, g.pages);
      pages.forEach(pg => subDoc.addPage(pg));
      const bytes = await subDoc.save();
      results.push({
        name: `split_range_${g.label}${suffix}.pdf`,
        bytes,
        pageCount: g.pages.length,
        pages: g.label
      });
    }

    return results;
  }

  /**
   * Extracts the chosen pages into ONE new document (document order, duplicates removed).
   * "2-4, 9, last" -> a single PDF holding pages 2,3,4,9 and the last page.
   */
  static async extractPages(rawBytes, rangeExpression) {
    if (!rawBytes) throw new Error('No PDF loaded to extract from');
    const sourceDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true, updateMetadata: false });
    const indices = parsePageRange(rangeExpression, sourceDoc.getPageCount());
    const out = await PDFDocument.create();
    const copied = await out.copyPages(sourceDoc, indices);
    copied.forEach(pg => out.addPage(pg));
    const title = sourceDoc.getTitle();
    if (title) out.setTitle(title);
    return { bytes: await out.save(), pageCount: indices.length, pages: indices.map(i => i + 1) };
  }

  /**
   * Splits a PDF document into parts where each part is approximately or under target bytes.
   * Conforms to Sejda Split by Size specification.
   */
  static async splitBySize(rawBytes, maxBytes = 5242880) {
    if (!rawBytes) throw new Error('No PDF loaded to split');
    const sourceDoc = await PDFDocument.load(rawBytes);
    const totalPages = sourceDoc.getPageCount();
    if (totalPages === 0) return [];

    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
      throw new Error('Enter a positive whole number of bytes for the maximum file size.');
    }

    const results = [];
    async function encode(start, count) {
      const doc = await PDFDocument.create();
      const indices = Array.from({ length: count }, (_, i) => start + i);
      for (const page of await doc.copyPages(sourceDoc, indices)) doc.addPage(page);
      return doc.save();
    }

    for (let start = 0; start < totalPages;) {
      const remaining = totalPages - start;
      let count = 1;
      let bytes = await encode(start, count);
      if (bytes.length > maxBytes) {
        throw new Error(`Page ${start + 1} needs ${bytes.length} bytes on its own. Increase the maximum file size.`);
      }

      // Try exponentially larger chunks before narrowing the final interval.
      let limit = remaining + 1;
      while (count < remaining) {
        const next = Math.min(count * 2, remaining);
        const candidate = await encode(start, next);
        if (candidate.length > maxBytes) {
          limit = next;
          break;
        }
        count = next;
        bytes = candidate;
      }
      while (limit - count > 1) {
        const next = Math.floor((count + limit) / 2);
        const candidate = await encode(start, next);
        if (candidate.length > maxBytes) {
          limit = next;
        } else {
          count = next;
          bytes = candidate;
        }
      }

      const pages = `${start + 1}-${start + count}`;
      results.push({ name: `part_${results.length + 1}_pages_${pages}.pdf`, bytes, pageCount: count, size: bytes.length, pages });
      start += count;
    }

    return results;
  }

  /**
   * Splits a PDF document by its bookmarks / table of contents outline.
   * Conforms to Sejda Split by Bookmarks specification.
   */
  static async splitByBookmarks(rawBytes, { level = 1, contains = '', includeExtraPage = false } = {}) {
    if (!rawBytes) throw new Error('No PDF loaded to split');
    if (!Number.isSafeInteger(level) || level < 1 || typeof contains !== 'string') {
      throw new Error('Choose a valid bookmark level and title filter.');
    }
    const sourceDoc = await PDFDocument.load(rawBytes);
    const totalPages = sourceDoc.getPageCount();
    const filter = contains.trim().toLowerCase();

    const bookmarks = await withPdfJsDocument(rawBytes, async doc => {
      let items = await doc.getOutline();
      if (!items?.length) throw new Error('No bookmarks or table of contents found in this PDF document.');
      for (let depth = 1; depth < level && items.length; depth++) {
        items = items.flatMap(item => item.items);
      }
      const starts = new Map();
      for (const item of items) {
        if (!item.title.toLowerCase().includes(filter)) continue;
        try {
          const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
          if (!Array.isArray(dest)) continue;
          const target = dest[0];
          const index = Number.isInteger(target) ? target : target && await doc.getPageIndex(target);
          if (Number.isInteger(index) && index >= 0 && index < totalPages && !starts.has(index)) {
            starts.set(index, item.title.trim());
          }
        } catch {
          // A bookmark can target a missing page or a nonlocal destination.
        }
      }
      return [...starts].sort(([a], [b]) => a - b);
    });

    if (!bookmarks.length) throw new Error('No bookmarks with valid page destinations matched your options.');
    const hasPreface = bookmarks[0][0] > 0;
    if (hasPreface) bookmarks.unshift([0, 'Introduction']);

    const results = [];
    for (const [i, [start, title]] of bookmarks.entries()) {
      const next = bookmarks[i + 1]?.[0] ?? totalPages;
      const isPreface = hasPreface && i === 0;
      const end = Math.min(totalPages, next + (includeExtraPage && !isPreface ? 1 : 0));
      const indices = Array.from({ length: end - start }, (_, offset) => start + offset);
      const subDoc = await PDFDocument.create();
      for (const page of await subDoc.copyPages(sourceDoc, indices)) subDoc.addPage(page);
      const prefix = String(i + (hasPreface ? 0 : 1)).padStart(2, '0');
      const safeTitle = title.replace(/[/\\?%*:|"<>\x00-\x1f]/g, '_') || 'Chapter';
      results.push({
        name: `${prefix}_${safeTitle}.pdf`,
        title,
        bytes: await subDoc.save(),
        pageCount: indices.length,
        pages: `${start + 1}-${end}`
      });
    }
    return results;
  }

  /**
   * Splits a PDF document every N pages.
   * Conforms to Sejda Extract Every N Pages mode.
   */
  static async splitEveryN(rawBytes, n = 1) {
    if (!rawBytes) throw new Error('No PDF loaded to split');
    const sourceDoc = await PDFDocument.load(rawBytes);
    const totalPages = sourceDoc.getPageCount();
    if (totalPages === 0) return [];

    const step = Math.max(1, parseInt(n, 10) || 1);
    const results = [];
    let chunkIndex = 1;

    for (let i = 0; i < totalPages; i += step) {
      const pageIndices = [];
      const end = Math.min(i + step, totalPages);
      for (let p = i; p < end; p++) pageIndices.push(p);

      const subDoc = await PDFDocument.create();
      const copied = await subDoc.copyPages(sourceDoc, pageIndices);
      copied.forEach(p => subDoc.addPage(p));
      const bytes = await subDoc.save();

      const startNum = i + 1;
      const endNum = end;
      results.push({
        name: step === 1 ? `page_${startNum}.pdf` : `chunk_${chunkIndex}_pages_${startNum}-${endNum}.pdf`,
        bytes,
        pageCount: pageIndices.length,
        pages: `${startNum}-${endNum}`
      });
      chunkIndex++;
    }

    return results;
  }

  /**
   * Slices each page down the middle (Sejda Split in Half tool).
   */
  static async splitInHalf(rawBytes, direction = 'vertical', { fraction = 0.5, rightToLeft = false, excludePages = '' } = {}) {
    if (!rawBytes) throw new Error('No PDF loaded');
    if (!['vertical', 'horizontal'].includes(direction) || !Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) {
      throw new Error('Choose a split direction and a split position between 0% and 100%.');
    }

    const sourceDoc = await PDFDocument.load(rawBytes);
    const finalDoc = await PDFDocument.create();
    const indices = sourceDoc.getPageIndices();
    const excluded = new Set(excludePages.trim() ? parsePageRange(excludePages, indices.length) : []);
    const copies = await finalDoc.copyPages(sourceDoc, indices.flatMap(i => excluded.has(i) ? [i] : [i, i]));
    let nextCopy = 0;

    for (const i of indices) {
      const first = copies[nextCopy++];
      if (excluded.has(i)) {
        finalDoc.addPage(first);
        continue;
      }

      const second = copies[nextCopy++];
      const media = first.getMediaBox();
      const crop = first.getCropBox();
      const x = Math.max(media.x, crop.x);
      const y = Math.max(media.y, crop.y);
      const width = Math.min(media.x + media.width, crop.x + crop.width) - x;
      const height = Math.min(media.y + media.height, crop.y + crop.height) - y;
      if (width <= 0 || height <= 0) throw new Error(`Page ${i + 1} has no visible area to split.`);

      const rotation = ((first.getRotation().angle % 360) + 360) % 360;
      const vertical = direction === 'vertical';
      const splitX = vertical === (rotation % 180 === 0);
      const lowFirst = vertical ? rotation < 180 : rotation === 90 || rotation === 180;
      const lowFraction = lowFirst ? fraction : 1 - fraction;
      const boxes = splitX
        ? [[x, y, width * lowFraction, height], [x + width * lowFraction, y, width * (1 - lowFraction), height]]
        : [[x, y, width, height * lowFraction], [x, y + height * lowFraction, width, height * (1 - lowFraction)]];
      if (!lowFirst) boxes.reverse();

      for (const [part, page] of [first, second].entries()) {
        page.setMediaBox(...boxes[part]);
        page.setCropBox(...boxes[part]);
        // Optional boxes now default to the new visible boundaries.
        for (const name of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(PDFName.of(name));
      }
      if (vertical && rightToLeft) finalDoc.addPage(second);
      finalDoc.addPage(first);
      if (!vertical || !rightToLeft) finalDoc.addPage(second);
    }

    return finalDoc.save();
  }

  /** Compatibility entry point for two-file Studio mixes. */
  static async alternateMix(docABytes, docBBytes, { reverseB = true } = {}) {
    return SplitOps.mixDocuments([{ bytes: docABytes }, { bytes: docBBytes, reverse: reverseB }]);
  }

  static async mixDocuments(files) {
    if (!Array.isArray(files) || files.length < 2) throw new Error('Select at least two PDFs to mix.');
    const finalDoc = await PDFDocument.create();
    const sources = [];
    for (const { bytes, reverse = false, step = 1, rotation = 0 } of files) {
      if (!Number.isSafeInteger(step) || step < 1) throw new Error('Pages per turn must be a positive whole number.');
      const source = await PDFDocument.load(bytes);
      const indices = source.getPageIndices();
      if (reverse) indices.reverse();
      const pages = await finalDoc.copyPages(source, indices);
      if (rotation) {
        for (const page of pages) page.setRotation(degrees((page.getRotation().angle + rotation) % 360));
      }
      sources.push({ pages, step, offset: 0 });
    }

    // Remove exhausted sources so unbalanced files don't require visiting empty slots.
    let active = sources;
    while (active.length) {
      const pending = [];
      for (const source of active) {
        const end = Math.min(source.pages.length, source.offset + source.step);
        while (source.offset < end) finalDoc.addPage(source.pages[source.offset++]);
        if (source.offset < source.pages.length) pending.push(source);
      }
      active = pending;
    }

    return finalDoc.save();
  }

  /**
   * Splits a PDF document by text keyword or regex pattern match / value change.
   * Conforms to Sejda Split by Text / Invoice Change specification.
   */
  static async splitByText(rawBytes, options = {}) {
    if (!rawBytes) throw new Error('No PDF loaded to split');
    const sourceDoc = await PDFDocument.load(rawBytes);
    const totalPages = sourceDoc.getPageCount();
    if (totalPages === 0) return [];

    const keyword = options.keyword || options.text || 'Invoice';
    const mode = options.mode || 'contains'; // 'contains' or 'change'
    const pattern = options.filenamePattern || '[text]_[n].pdf';

    const pageTexts = Array.isArray(options.pageTexts) && options.pageTexts.length === totalPages
      ? options.pageTexts.map(text => String(text ?? ''))
      : (await extractPagesFromBytes(rawBytes)).map(page => page.lines.map(line => line.text).join('\n'));

    // Prepare regex matcher
    let regex;
    try {
      regex = keyword instanceof RegExp ? new RegExp(keyword.source, keyword.flags.replace(/[gy]/g, '')) : new RegExp(keyword, 'i');
    } catch {
      regex = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }

    // Partition into page chunks
    const chunks = [];
    let curChunk = [];
    let curMatchedValue = '';
    let lastSeenValue = null;

    for (let i = 0; i < totalPages; i++) {
      const pText = pageTexts[i] || '';
      const match = pText.match(regex);
      const matchedStr = match ? (match[1] || match[0]) : '';

      if (mode === 'change') {
        if (matchedStr && lastSeenValue !== null && matchedStr !== lastSeenValue && curChunk.length > 0) {
          chunks.push({ pages: [...curChunk], value: lastSeenValue });
          curChunk = [i];
          curMatchedValue = matchedStr;
          lastSeenValue = matchedStr;
        } else {
          curChunk.push(i);
          if (matchedStr) lastSeenValue = matchedStr;
          if (!curMatchedValue && matchedStr) curMatchedValue = matchedStr;
        }
      } else {
        // 'contains' mode: start new chunk whenever keyword appears (except at start of document)
        if (match && i > 0 && curChunk.length > 0) {
          chunks.push({ pages: [...curChunk], value: curMatchedValue });
          curChunk = [i];
          curMatchedValue = matchedStr;
        } else {
          curChunk.push(i);
          if (match && !curMatchedValue) curMatchedValue = matchedStr;
        }
      }
    }

    if (curChunk.length > 0) {
      chunks.push({ pages: [...curChunk], value: curMatchedValue || lastSeenValue || String(keyword) });
    }

    // Generate sub-documents for each chunk
    const results = [];
    const usedNames = new Set();
    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const chunk = chunks[cIdx];
      const subDoc = await PDFDocument.create();
      const copied = await subDoc.copyPages(sourceDoc, chunk.pages);
      copied.forEach(p => subDoc.addPage(p));
      const bytes = await subDoc.save();

      const startP = chunk.pages[0] + 1;
      const endP = chunk.pages[chunk.pages.length - 1] + 1;
      const nStr = String(cIdx + 1);
      const name = pattern
        .replace(/\[text\]/gi, () => chunk.value || 'part')
        .replace(/\[n\]/gi, nStr)
        .replace(/\[pages\]/gi, `${startP}-${endP}`)
        .replace(/[/\\?%*:|"<>\x00-\x1F]/g, '_').trim();
      const stem = name.replace(/\.pdf$/i, '').replace(/^[. ]+|[. ]+$/g, '') || 'part';
      let filename = `${stem}.pdf`;
      let suffix = 2;
      while (usedNames.has(filename.toLowerCase())) filename = `${stem}_${suffix++}.pdf`;
      usedNames.add(filename.toLowerCase());

      results.push({
        name: filename,
        bytes,
        pageCount: chunk.pages.length,
        pages: `${startP}-${endP}`,
        matchedValue: chunk.value
      });
    }

    return results;
  }
}
