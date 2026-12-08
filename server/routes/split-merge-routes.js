/**
 * Advanced Merge & Split API Routes
 * Conforms to Sejda & Adobe Acrobat Advanced Merge & Split specifications:
 * 1. POST /api/merge/advanced   - Multi-document merge with TOC, bookmarks, and cover page
 * 2. POST /api/split/by-text    - Split by keyword occurrence or regex value change
 * 3. POST /api/split/by-bookmarks - Split by PDF bookmark/outline chapter structure
 * 4. POST /api/merge/alternate - Interleave pages from two or more PDFs
 * 5. POST /api/split/in-half - Split visible pages along the requested axis
 * 6. POST /api/split/by-size - Split within a maximum file size
 * 7. POST /api/organize/pages - Reorder, duplicate and rotate pages
 */

import { parseJsonBody, sendJson } from '../db.js';
import { MergeOps } from '../../src/core/engine/operations/merge-ops.js';
import { SplitOps } from '../../src/core/engine/operations/split-ops.js';

export async function handleSplitMergeRequest(req, res, pathname = null, method = null) {
  const urlObj = req.url ? new URL(req.url, 'http://localhost') : { pathname: '' };
  const actualPath = pathname || urlObj.pathname;
  const actualMethod = method || req.method;

  // 1. POST /api/merge/advanced
  if (actualPath === '/api/merge/advanced' && actualMethod === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const { files, options = {} } = body;

      if (!Array.isArray(files) || files.length === 0) {
        return sendJson(res, 400, { success: false, error: 'Missing or empty files array.' });
      }

      const fileList = files.map((f, idx) => ({
        name: f.name || `Document_${idx + 1}.pdf`,
        bytes: Buffer.from(f.base64 || f.fileBase64 || '', 'base64'),
        rotation: f.rotation
      }));

      const mergedBytes = await MergeOps.mergePdfAdvanced(fileList, options);
      const outBuffer = Buffer.from(mergedBytes);

      return sendJson(res, 200, {
        success: true,
        mergedPdfBase64: outBuffer.toString('base64'),
        size: outBuffer.length
      });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  // 2. POST /api/split/by-text
  if (actualPath === '/api/split/by-text' && actualMethod === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const b64 = body.pdfBase64 || body.fileBase64;
      const { keyword, mode = 'contains', filenamePattern = '[text]_[n].pdf' } = body;

      if (!b64) {
        return sendJson(res, 400, { success: false, error: 'Missing pdfBase64 / fileBase64 payload.' });
      }

      const buffer = Buffer.from(b64, 'base64');
      const results = await SplitOps.splitByText(buffer, { keyword, mode, filenamePattern });

      const splits = results.map(r => ({
        name: r.name,
        pdfBase64: Buffer.from(r.bytes).toString('base64'),
        pageCount: r.pageCount,
        pages: r.pages,
        matchedValue: r.matchedValue
      }));

      return sendJson(res, 200, {
        success: true,
        splits,
        totalSplits: splits.length
      });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  // 3. POST /api/split/by-bookmarks
  if (actualPath === '/api/split/by-bookmarks' && actualMethod === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const b64 = body.pdfBase64 || body.fileBase64;

      if (!b64) {
        return sendJson(res, 400, { success: false, error: 'Missing pdfBase64 payload.' });
      }

      const buffer = Buffer.from(b64, 'base64');
      const results = await SplitOps.splitByBookmarks(buffer, body.options);

      const splits = results.map(r => ({
        name: r.name,
        title: r.title,
        pdfBase64: Buffer.from(r.bytes).toString('base64'),
        pageCount: r.pageCount,
        pages: r.pages
      }));

      return sendJson(res, 200, {
        success: true,
        splits,
        totalSplits: splits.length
      });
    } catch (err) {
      return sendJson(res, 500, { success: false, error: err.message });
    }
  }

  if (actualMethod === 'POST' && ['/api/merge/alternate', '/api/split/in-half', '/api/split/by-size', '/api/organize/pages'].includes(actualPath)) {
    try {
      const body = await parseJsonBody(req);
      const { files, pdfBase64, fileBase64, direction, options, maxBytes, pages } = body;
      if (actualPath === '/api/merge/alternate') {
        if (!Array.isArray(files) || files.length < 2 || files.some(file => !file || !hasPdfPayload(file.base64 || file.fileBase64))) {
          return sendJson(res, 400, { success: false, error: 'Provide at least two files with base64 PDF data.' });
        }
        const output = await SplitOps.mixDocuments(files.map(file => ({
          bytes: Buffer.from(file.base64 || file.fileBase64, 'base64'),
          reverse: file.reverse,
          step: file.step,
          rotation: file.rotation
        })));
        return sendJson(res, 200, { success: true, mergedPdfBase64: Buffer.from(output).toString('base64'), size: output.length });
      }

      const payload = pdfBase64 || fileBase64;
      if (!hasPdfPayload(payload)) {
        return sendJson(res, 400, { success: false, error: 'Provide base64 PDF data.' });
      }
      const bytes = Buffer.from(payload, 'base64');
      if (actualPath === '/api/organize/pages') {
        if (!Array.isArray(pages) || !pages.length || pages.some(page => !Number.isInteger(typeof page === 'number' ? page : page?.index))) {
          return sendJson(res, 400, { success: false, error: 'Provide a page list with zero-based page indices.' });
        }
        const output = await MergeOps.organizePages(bytes, pages);
        return sendJson(res, 200, { success: true, pdfBase64: Buffer.from(output).toString('base64'), size: output.length });
      }
      if (actualPath === '/api/split/in-half') {
        const splitOptions = {
          ...(body.fraction !== undefined ? { fraction: body.fraction } : {}),
          ...(body.rightToLeft !== undefined ? { rightToLeft: body.rightToLeft } : {}),
          ...(body.excludePages !== undefined ? { excludePages: body.excludePages } : {}),
          ...(body.autoExclude !== undefined ? { autoExclude: body.autoExclude } : {}),
          ...(body.booklet !== undefined ? { booklet: body.booklet } : {}),
          ...(body.bookletMode !== undefined ? { bookletMode: body.bookletMode } : {}),
          ...(options && typeof options === 'object' ? options : {})
        };
        const output = await SplitOps.splitInHalf(bytes, direction, splitOptions);
        const report = output.report || {};
        return sendJson(res, 200, {
          success: true,
          pdfBase64: Buffer.from(output).toString('base64'),
          size: output.length,
          pageCount: report.outputPageCount,
          excludedPages: report.excludedPages,
          autoExcludedPages: report.autoExcludedPages,
          booklet: report.booklet
        });
      }

      const parts = await SplitOps.splitBySize(bytes, maxBytes);
      const splits = parts.map(({ bytes: part, ...info }) => ({ ...info, pdfBase64: Buffer.from(part).toString('base64') }));
      return sendJson(res, 200, { success: true, splits, totalSplits: splits.length });
    } catch (err) {
      return sendJson(res, 422, { success: false, error: err.message });
    }
  }

  return false;
}

function hasPdfPayload(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
