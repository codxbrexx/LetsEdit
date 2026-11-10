/**
 * PDF Exporter Sub-Module
 * Compiles all edits, annotations, form controls, vector shapes, signatures,
 * watermarks, bates numbering, page numbers, content-stream redactions, and
 * standard ISO 32000-1 AES encryption back into a compliant PDF.
 *
 * Font strategy:
 *  1. Attempt to fetch & embed Google Font TTF bytes via FontRegistry.
 *  2. Fall back to the closest pdf-lib StandardFont for non-embedded fonts.
 *  3. All text annotations store fontId (canonical FontRegistry key).
 */

import { PDFDocument, rgb, degrees, StandardFonts, PDFName, PDFString, LineCapStyle, BlendMode } from 'pdf-lib';
import { hexToRgb } from '../../utils/helpers.js';
import { lineEnds, arrowHead, toPagePoints } from '../canvas/vector-renderer.js';
import { markupPageRects } from '../canvas/text-markup.js';
import { encryptPdfBytes } from '../pdf-security.js';
import { redactPageContentStreams } from '../pdf-redactor.js';
import {
  fetchFontBytes,
  getStandardFontFallback,
  FONT_MAP
} from '../font-registry.js';

export class PdfExporter {
  /**
   * Text markup as a genuine PDF annotation (/Highlight, /Underline, /StrikeOut) with QuadPoints and an appearance
   * stream, so it shows in every viewer (including ones that do not synthesise appearances) and stays editable
   * in Acrobat and other annotation tools.
   */
  static addMarkupAnnotation(doc, page, ann, pWidth, pHeight) {
    const rects = markupPageRects(ann).map((r) => ({
      x: r.x * pWidth,
      y: pHeight - (r.y + r.height) * pHeight,
      w: r.width * pWidth,
      h: r.height * pHeight
    }));
    if (rects.length === 0) return;
    const { r, g, b } = hexToRgb(ann.color || '#ffe14d');
    const rgbStr = `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)}`;
    const opacity = ann.opacity ?? (ann.markupType === 'highlight' ? 0.4 : 1);
    const type = ann.markupType === 'underline' ? 'Underline' : ann.markupType === 'strikeout' ? 'StrikeOut' : 'Highlight';

    const x0 = Math.min(...rects.map((q) => q.x));
    const y0 = Math.min(...rects.map((q) => q.y));
    const x1 = Math.max(...rects.map((q) => q.x + q.w));
    const y1 = Math.max(...rects.map((q) => q.y + q.h));

    let content = '';
    if (type === 'Highlight') {
      content = `/GS0 gs ${rgbStr} rg\n` + rects.map((q) => `${q.x.toFixed(2)} ${q.y.toFixed(2)} ${q.w.toFixed(2)} ${q.h.toFixed(2)} re f`).join('\n');
    } else {
      content = `/GS0 gs ${rgbStr} RG\n` + rects.map((q) => {
        const lw = Math.max(0.75, q.h * 0.07);
        const ly = type === 'Underline' ? q.y + q.h * 0.1 : q.y + q.h * 0.48;
        return `${lw.toFixed(2)} w ${q.x.toFixed(2)} ${ly.toFixed(2)} m ${(q.x + q.w).toFixed(2)} ${ly.toFixed(2)} l S`;
      }).join('\n');
    }

    const ctx = doc.context;
    const gs = { Type: 'ExtGState', ca: opacity, CA: opacity };
    if (type === 'Highlight') gs.BM = 'Multiply'; // text underneath stays crisp
    const ap = ctx.stream(content, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [x0, y0, x1, y1],
      Resources: { ExtGState: { GS0: gs } }
    });
    const apRef = ctx.register(ap);
    const quad = rects.flatMap((q) => [q.x, q.y + q.h, q.x + q.w, q.y + q.h, q.x, q.y, q.x + q.w, q.y]);
    const annot = ctx.obj({
      Type: 'Annot',
      Subtype: type,
      Rect: [x0, y0, x1, y1],
      QuadPoints: quad,
      C: [r / 255, g / 255, b / 255],
      CA: opacity,
      F: 4,
      NM: PDFString.of(ann.id || 'markup'),
      Contents: PDFString.of((ann.text || '').replace(/[^\x20-\x7E]/g, ' ').slice(0, 500)),
      AP: { N: apRef }
    });
    page.node.addAnnot(ctx.register(annot));
  }

  /**
   * Resolves and embeds a font into a PDFDocument, with Google Fonts TTF priority
   * and pdf-lib StandardFont fallback.
   *
   * @param {PDFDocument} doc
   * @param {string} fontId - Canonical FontRegistry ID (e.g. 'Roboto', 'Merriweather')
   * @param {Map} cache - Per-export font cache to avoid redundant embedding
   * @returns {Promise<import('pdf-lib').PDFFont>}
   */
  static async resolveFont(doc, fontId, cache, isBold = false, isItalic = false) {
    const cacheKey = `${fontId}_${isBold ? 'b' : 'n'}_${isItalic ? 'i' : 'n'}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    // Try fetching Google Font TTF bytes
    try {
      const ttfBytes = await fetchFontBytes(fontId);
      if (ttfBytes) {
        const embedded = await doc.embedFont(ttfBytes, { subset: true });
        cache.set(cacheKey, embedded);
        return embedded;
      }
    } catch {
      // TTF fetch failed — fall through to standard font
    }

    // Fall back to closest StandardFont with bold/italic variants
    const stdFont = getStandardFontFallback(fontId, isBold, isItalic);
    const fb = await doc.embedFont(stdFont);
    cache.set(cacheKey, fb);
    return fb;
  }

  /**
   * Compiles all edits back into a vector PDF file using pdf-lib.
   */
  static async exportPdf(rawBytes, state) {
    let bytesToLoad = rawBytes;
    if ((!bytesToLoad || (bytesToLoad instanceof ArrayBuffer && bytesToLoad.byteLength === 0)) && state?.pdfBytes?.byteLength > 0) {
      bytesToLoad = state.pdfBytes;
    }
    if (!bytesToLoad || (bytesToLoad instanceof ArrayBuffer && bytesToLoad.byteLength === 0)) {
      throw new Error('No source PDF to export');
    }

    const safeBytes = bytesToLoad instanceof ArrayBuffer
      ? bytesToLoad.slice(0)
      : (bytesToLoad?.buffer ? bytesToLoad.buffer.slice(bytesToLoad.byteOffset, bytesToLoad.byteOffset + bytesToLoad.byteLength) : bytesToLoad);

    const sourceDoc = await PDFDocument.load(safeBytes);
    const finalDoc = await PDFDocument.create();

    // Per-export font resolution cache
    const fontCache = new Map();

    // Pre-embed the four standard PDF fallbacks
    const helvetica     = await finalDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await finalDoc.embedFont(StandardFonts.HelveticaBold);
    const timesRoman    = await finalDoc.embedFont(StandardFonts.TimesRoman);
    const courier       = await finalDoc.embedFont(StandardFonts.Courier);

    fontCache.set('Helvetica',        helvetica);
    fontCache.set('Times New Roman',  timesRoman);
    fontCache.set('Courier',          courier);
    fontCache.set('system-bold',      helveticaBold);

    if (state.metadata) {
      if (state.metadata.title)    finalDoc.setTitle(state.metadata.title);
      if (state.metadata.author)   finalDoc.setAuthor(state.metadata.author);
      if (state.metadata.subject)  finalDoc.setSubject(state.metadata.subject);
      if (state.metadata.keywords) {
        const kwList = Array.isArray(state.metadata.keywords)
          ? state.metadata.keywords
          : String(state.metadata.keywords).split(',').map(s => s.trim()).filter(Boolean);
        finalDoc.setKeywords(kwList);
      }
      if (state.metadata.creator)  finalDoc.setCreator(state.metadata.creator);
      if (state.metadata.producer) finalDoc.setProducer(state.metadata.producer);
    }

    const numSourcePages = sourceDoc.getPageCount();
    const radioGroups = new Map(); // radio group name -> PDFRadioGroup

    // Determine target page sequence from pageOrder
    const isDeleted = (p) => state.deletedPages?.has ? state.deletedPages.has(p) : false;
    const targetOrder = state.pageOrder && state.pageOrder.length > 0
      ? state.pageOrder.filter(p => !isDeleted(p))
      : Array.from({ length: numSourcePages }, (_, i) => i + 1).filter(p => !isDeleted(p));

    const totalPages = targetOrder.length;

    // Pages carrying an explicit black redaction: flattened after saving so the covered text really is gone.
    const blackoutPages = new Set();

    for (let outIdx = 0; outIdx < totalPages; outIdx++) {
      const origPage = targetOrder[outIdx];
      let copiedPage;
      // Logical page -> page of the loaded PDF it shows (0 = inserted blank page)
      const hasSourceMap = state.pageSources && Object.prototype.hasOwnProperty.call(state.pageSources, origPage);
      const sourcePage = hasSourceMap ? state.pageSources[origPage] : (origPage <= numSourcePages ? origPage : 0);
      if (sourcePage > 0 && sourcePage <= numSourcePages) {
        [copiedPage] = await finalDoc.copyPages(sourceDoc, [sourcePage - 1]);
        finalDoc.addPage(copiedPage);
      } else {
        copiedPage = finalDoc.addPage([595.28, 841.89]);
      }

      const { width: pWidth, height: pHeight } = copiedPage.getSize();

      // Apply crop margins if configured
      if (state.cropSettings) {
        const cs = state.cropSettings;
        if (cs.applyToAll || cs.pageNum === origPage) {
          const top    = Number(cs.top)    || 0;
          const right  = Number(cs.right)  || 0;
          const bottom = Number(cs.bottom) || 0;
          const left   = Number(cs.left)   || 0;
          copiedPage.setCropBox(left, bottom, Math.max(20, pWidth - left - right), Math.max(20, pHeight - top - bottom));
        }
      }

      // Apply rotation if any
      const addRotation = (state.pageRotations && state.pageRotations[origPage]) || 0;
      if (addRotation !== 0) {
        const curRot = copiedPage.getRotation().angle;
        copiedPage.setRotation(degrees((curRot + addRotation) % 360));
      }

      const annotations = (state.annotations && state.annotations[origPage]) || [];

      // Pass 1: True Redaction — purge underlying text content streams
      const redactionBoxes = [];
      const textTargets    = [];

      for (const ann of annotations) {
        if (ann.type === 'whiteout' || (ann.type === 'text' && ann.hasUnderlay)) {
          const normX = typeof ann.x === 'number' ? ann.x : 0;
          const normY = typeof ann.y === 'number' ? ann.y : 0;
          const normW = typeof ann.width === 'number' ? ann.width : 0.2;
          const normH = typeof ann.height === 'number' ? ann.height : 0.05;
          const pdfX = normX * pWidth;
          const pdfY = pHeight - (normY * pHeight) - (normH * pHeight);
          // A Find & Replace hit is a *partial* edit of a line: purge only the matched glyphs (below) and
          // never wipe the whole text operation that happens to start inside its box.
          const isPartialReplace = !!(ann.replacedText && !ann.replacedClusterId);
          if (!isPartialReplace) {
            redactionBoxes.push({ x: pdfX, y: pdfY, width: normW * pWidth, height: normH * pHeight });
          }
          if (ann.replacedText) {
            textTargets.push(isPartialReplace
              ? { text: ann.replacedText, padWidthPt: ann.replacedWidthPt, fontSizePt: ann.fontSize }
              : ann.replacedText);
          }
        }
      }

      if (redactionBoxes.length > 0 || textTargets.length > 0) {
        try {
          await redactPageContentStreams(finalDoc, copiedPage, redactionBoxes, textTargets);
        } catch (redactErr) {
          console.warn('Content stream redaction skipped for page:', redactErr);
        }
      }

      // Pass 2: Draw visual annotations
      for (const ann of annotations) {
        const normX = typeof ann.x === 'number' ? ann.x : 0;
        const normY = typeof ann.y === 'number' ? ann.y : 0;
        const normW = typeof ann.width === 'number' ? ann.width : 0.2;
        const normH = typeof ann.height === 'number' ? ann.height : 0.05;
        const pdfX = normX * pWidth;
        const pdfY = pHeight - (normY * pHeight) - (normH * pHeight);
        const pdfW = normW * pWidth;
        const pdfH = normH * pHeight;

        if (ann.type === 'whiteout') {
          const isBlackout = ann.color === '#000000' || ann.isBlackout;
          if (isBlackout) blackoutPages.add(outIdx + 1);
          copiedPage.drawRectangle({
            x: pdfX, y: pdfY, width: pdfW, height: pdfH,
            color: isBlackout ? rgb(0, 0, 0) : rgb(1, 1, 1),
            borderWidth: 0
          });

        } else if (ann.type === 'text') {
          if (ann.hasUnderlay) {
            // Cover the original glyphs: at least the width of the text that was replaced
            const coverW = Math.max(pdfW, (ann.coverWidth || 0) * pWidth);
            copiedPage.drawRectangle({ x: pdfX - 2, y: pdfY - 2, width: coverW + 4, height: pdfH + 4, color: rgb(1, 1, 1), borderWidth: 0 });
          }

          // Resolve the font — with bold & italic variants support
          const fontId = ann.fontId || ann.fontFamily || 'Helvetica';
          const font = await PdfExporter.resolveFont(finalDoc, fontId, fontCache, !!ann.bold, !!ann.italic);

          const { r, g, b } = hexToRgb(ann.color || '#000000');
          // fontSize is stored in PDF points (zoom independent)
          const fontSize = Math.max(4, ann.fontSize || 14);

          try {
            // Sanitize curly quotes, dashes, and unicode symbols for pdf-lib fonts
            const cleanText = (ann.text || '')
              .replace(/[\u2018\u2019]/g, "'")
              .replace(/[\u201C\u201D]/g, '"')
              .replace(/[\u2013\u2014]/g, '-')
              .replace(/\u2026/g, '...')
              .replace(/\u2022/g, '*');

            // Draw text background highlight if set
            if (ann.bgColor && ann.bgColor !== 'transparent') {
              const bg = hexToRgb(ann.bgColor);
              copiedPage.drawRectangle({
                x: pdfX - 2,
                y: pdfY - 2,
                width: pdfW + 4,
                height: pdfH + 4,
                color: rgb(bg.r / 255, bg.g / 255, bg.b / 255),
                borderWidth: 0
              });
            }

            // Calculate text width for alignment and decorations
            let textWidth = 0;
            try {
              textWidth = font.widthOfTextAtSize(cleanText, fontSize);
            } catch {
              textWidth = cleanText.length * fontSize * 0.55;
            }

            // Calculate alignment
            let drawX = pdfX;
            if (ann.align === 'center') {
              drawX = pdfX + Math.max(0, (pdfW - textWidth) / 2);
            } else if (ann.align === 'right') {
              drawX = pdfX + Math.max(0, pdfW - textWidth);
            }

            // Baseline = top of the line box + 0.95 * font size (same rule the on-screen renderer uses)
            const drawY = pHeight - (normY * pHeight) - 0.95 * fontSize;

            copiedPage.drawText(cleanText, {
              x: drawX,
              y: drawY,
              size: fontSize,
              font,
              color: rgb(r / 255, g / 255, b / 255),
              opacity: ann.opacity !== undefined ? Number(ann.opacity) : 1.0
            });

            // Draw vector Underline
            if (ann.underline) {
              copiedPage.drawLine({
                start: { x: drawX, y: drawY - 2 },
                end: { x: drawX + textWidth, y: drawY - 2 },
                thickness: Math.max(0.75, fontSize * 0.06),
                color: rgb(r / 255, g / 255, b / 255)
              });
            }

            // Draw vector Strikethrough
            if (ann.strikethrough) {
              copiedPage.drawLine({
                start: { x: drawX, y: drawY + (fontSize * 0.32) },
                end: { x: drawX + textWidth, y: drawY + (fontSize * 0.32) },
                thickness: Math.max(0.75, fontSize * 0.06),
                color: rgb(r / 255, g / 255, b / 255)
              });
            }
          } catch (textErr) {
            console.warn('Primary font drawText warning, trying ascii fallback:', textErr);
            try {
              const asciiOnly = (ann.text || '').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
              copiedPage.drawText(asciiOnly, {
                x: pdfX,
                y: pdfY + (pdfH * 0.2),
                size: fontSize,
                font: helvetica,
                color: rgb(r / 255, g / 255, b / 255)
              });
            } catch (fallbackErr) {
              console.error('Text annotation export fallback failed:', fallbackErr);
            }
          }

        } else if (ann.type === 'shape') {
          const { r: sr, g: sg, b: sb } = hexToRgb(ann.strokeColor || '#000000');
          const hasFill = ann.fillColor && ann.fillColor !== 'transparent';
          const fill = hasFill ? hexToRgb(ann.fillColor) : null;

          if (ann.shapeType === 'rectangle') {
            copiedPage.drawRectangle({
              x: pdfX, y: pdfY, width: pdfW, height: pdfH,
              borderColor: rgb(sr / 255, sg / 255, sb / 255),
              borderWidth: ann.strokeWidth || 2,
              color: fill ? rgb(fill.r / 255, fill.g / 255, fill.b / 255) : undefined,
              opacity: ann.opacity ?? 1,
              borderOpacity: ann.opacity ?? 1
            });
          } else if (ann.shapeType === 'ellipse') {
            copiedPage.drawEllipse({
              x: pdfX + (pdfW / 2), y: pdfY + (pdfH / 2),
              xScale: pdfW / 2, yScale: pdfH / 2,
              borderColor: rgb(sr / 255, sg / 255, sb / 255),
              borderWidth: ann.strokeWidth || 2,
              color: fill ? rgb(fill.r / 255, fill.g / 255, fill.b / 255) : undefined,
              opacity: ann.opacity ?? 1,
              borderOpacity: ann.opacity ?? 1
            });
          } else if (ann.shapeType === 'line' || ann.shapeType === 'arrow') {
            // End points follow the direction the user dragged (flipX / flipY) and flat (horizontal/vertical) lines.
            const e = lineEnds(ann, pdfW, pdfH); // measured from the top-left of the box, y pointing down
            const startX = pdfX + e.x1;
            const startY = pdfY + (pdfH - e.y1);
            const endX = pdfX + e.x2;
            const endY = pdfY + (pdfH - e.y2);
            const thickness = ann.strokeWidth || 2;
            const strokeColor = rgb(sr / 255, sg / 255, sb / 255);

            copiedPage.drawLine({
              start: { x: startX, y: startY },
              end: { x: endX, y: endY },
              thickness,
              color: strokeColor,
              opacity: ann.opacity ?? 1,
              lineCap: LineCapStyle.Round
            });

            if (ann.shapeType === 'arrow') {
              // Filled triangular head, identical geometry to the on-screen SVG (computed in y-down space, then flipped)
              const head = arrowHead(e.x1, e.y1, e.x2, e.y2, thickness);
              // drawSvgPath is y-down relative to its origin; with origin (0,0) a PDF y of Y is written as -Y
              const d = head
                .map(([hx, hy], i) => `${i === 0 ? 'M' : 'L'}${(pdfX + hx).toFixed(2)} ${(-(pdfY + (pdfH - hy))).toFixed(2)}`)
                .join(' ') + ' Z';
              copiedPage.drawSvgPath(d, {
                x: 0,
                y: 0,
                color: strokeColor,
                borderColor: strokeColor,
                borderWidth: 1,
                opacity: ann.opacity ?? 1,
                borderOpacity: ann.opacity ?? 1
              });
            }
          }

        } else if (ann.type === 'image' || ann.type === 'signature') {
          try {
            if (ann.dataUrl) {
              const imgBytes = await fetch(ann.dataUrl).then(r => r.arrayBuffer());
              let embeddedImg;
              if (ann.dataUrl.includes('image/jpeg') || ann.dataUrl.includes('image/jpg')) {
                embeddedImg = await finalDoc.embedJpg(imgBytes);
              } else {
                embeddedImg = await finalDoc.embedPng(imgBytes);
              }
              copiedPage.drawImage(embeddedImg, { x: pdfX, y: pdfY, width: pdfW, height: pdfH });
            }
          } catch (imgErr) {
            console.error('Failed to embed image in export:', imgErr);
          }

        } else if (ann.type === 'drawing') {
          if (ann.points && ann.points.length > 1) {
            const { r, g, b } = hexToRgb(ann.color || '#ff0000');
            const strokeColor = rgb(r / 255, g / 255, b / 255);
            const thickness = (ann.strokeWidth || 3) * (pWidth / 600);
            // One continuous path: smooth round joins, and translucent strokes do not double up where they overlap.
            // points are stored 0..1 inside the object's box: map them to page coordinates
            const d = toPagePoints(ann)
              .map((pt, i) => `${i === 0 ? 'M' : 'L'}${(pt.x * pWidth).toFixed(2)} ${(pt.y * pHeight).toFixed(2)}`)
              .join(' ');
            copiedPage.drawSvgPath(d, {
              x: 0,
              y: pHeight,
              borderColor: strokeColor,
              borderWidth: thickness,
              borderOpacity: ann.opacity ?? (ann.isHighlighter ? 0.4 : 1.0),
              borderLineCap: LineCapStyle.Round,
              ...(ann.isHighlighter ? { blendMode: BlendMode.Multiply } : {})
            });
          }

        } else if (ann.type === 'markup') {
          try {
            PdfExporter.addMarkupAnnotation(finalDoc, copiedPage, ann, pWidth, pHeight);
          } catch (markupErr) {
            console.error('Failed to export text markup:', markupErr);
          }

        } else if (ann.type === 'link') {
          try {
            const isPageTarget = ann.targetType === 'page';
            const targetPageIndex = Math.max(0, Math.min(finalDoc.getPageCount() - 1, (ann.pageTarget || 1) - 1));
            const targetPageRef = finalDoc.getPage(targetPageIndex).ref;

            const linkAction = isPageTarget
              ? { Type: 'Action', S: 'GoTo', D: [targetPageRef, PDFName.of('Fit')] }
              : { Type: 'Action', S: 'URI', URI: PDFString.of(ann.url || 'https://letsedit.dev') };

            const linkAnnot = finalDoc.context.obj({
              Type: 'Annot', Subtype: 'Link',
              Rect: [pdfX, pdfY, pdfX + pdfW, pdfY + pdfH],
              Border: [0, 0, 0], C: [0.15, 0.45, 0.95], A: linkAction
            });
            copiedPage.node.addAnnot(finalDoc.context.register(linkAnnot));
          } catch (linkErr) {
            console.error('Failed to create PDF Link annotation:', linkErr);
          }

        } else if (ann.type === 'form') {
          try {
            const form = finalDoc.getForm();
            if (ann.formType === 'checkbox') {
              const cb = form.createCheckBox(`cb_${ann.id}`);
              cb.addToPage(copiedPage, { x: pdfX, y: pdfY, width: Math.max(16, pdfW), height: Math.max(16, pdfH) });
              if (ann.checked) cb.check();
            } else if (ann.formType === 'radio') {
              // One PDF radio group per group name; later radios in the same group join it instead of failing
              const groupName = `rg_${ann.groupName || 'default'}`;
              if (!radioGroups.has(groupName)) radioGroups.set(groupName, form.createRadioGroup(groupName));
              const radioGroup = radioGroups.get(groupName);
              radioGroup.addOptionToPage(`opt_${ann.id}`, copiedPage, { x: pdfX, y: pdfY, width: Math.max(16, pdfW), height: Math.max(16, pdfH) });
              if (ann.checked) radioGroup.select(`opt_${ann.id}`);
            } else if (ann.formType === 'dropdown') {
              const dd = form.createDropdown(`dd_${ann.id}`);
              const ddH = Math.max(20, pdfH);
              dd.addToPage(copiedPage, { x: pdfX, y: pdfY, width: Math.max(80, pdfW), height: ddH });
              dd.setFontSize(Math.max(8, Math.min(14, ddH * 0.5)));
              const opts = ann.options || ['Option 1', 'Option 2', 'Option 3'];
              dd.addOptions(opts);
              if (ann.value && opts.includes(ann.value)) dd.select(ann.value);
            } else {
              const tf = form.createTextField(`tf_${ann.id}`);
              tf.addToPage(copiedPage, { x: pdfX, y: pdfY, width: pdfW, height: pdfH });
              if (ann.formType === 'textarea') tf.enableMultiline();
              tf.setFontSize(ann.formType === 'textarea' ? 11 : Math.max(8, Math.min(14, pdfH * 0.5)));
              if (ann.value) tf.setText(ann.value);
            }
          } catch (formErr) {
            console.error('Failed to create interactive AcroForm field:', formErr);
          }
        } else if (ann.type === 'note') {
          try {
            const { r, g, b } = hexToRgb(ann.color || '#f59e0b');
            const noteText = (ann.text || '').replace(/[^\x20-\x7E\xA0-\xFF\n\r\t]/g, ' ');
            const noteAnnot = finalDoc.context.obj({
              Type: 'Annot',
              Subtype: 'Text',
              Rect: [pdfX, pdfY, pdfX + Math.max(24, pdfW), pdfY + Math.max(24, pdfH)],
              Contents: PDFString.of(noteText),
              NM: PDFString.of(ann.id || 'note'),
              C: [r / 255, g / 255, b / 255],
              Name: PDFName.of('Comment')
            });
            copiedPage.node.addAnnot(finalDoc.context.register(noteAnnot));

            // Visual vector badge for universal PDF reader rendering
            const iconSize = Math.max(18, Math.min(28, pdfW || 24));
            copiedPage.drawRectangle({
              x: pdfX,
              y: pdfY,
              width: iconSize,
              height: iconSize,
              color: rgb(r / 255, g / 255, b / 255),
              borderColor: rgb(Math.max(0, (r - 40) / 255), Math.max(0, (g - 40) / 255), Math.max(0, (b - 40) / 255)),
              borderWidth: 1.2
            });

            // Clean message lines inside the note pin
            copiedPage.drawLine({
              start: { x: pdfX + 4, y: pdfY + iconSize - 6 },
              end: { x: pdfX + iconSize - 4, y: pdfY + iconSize - 6 },
              thickness: 1.2,
              color: rgb(1, 1, 1)
            });
            copiedPage.drawLine({
              start: { x: pdfX + 4, y: pdfY + iconSize - 10 },
              end: { x: pdfX + iconSize - 7, y: pdfY + iconSize - 10 },
              thickness: 1.2,
              color: rgb(1, 1, 1)
            });
          } catch (noteErr) {
            console.error('Failed to create PDF Note annotation:', noteErr);
          }
        }
      }

      // Add Document-wide Watermark if configured
      if (state.watermark && state.watermark.text) {
        const wmColor = hexToRgb(state.watermark.color || '#94a3b8');
        copiedPage.drawText(state.watermark.text, {
          x: pWidth * 0.2, y: pHeight * 0.5,
          size: state.watermark.fontSize || 42,
          font: helveticaBold,
          color: rgb(wmColor.r / 255, wmColor.g / 255, wmColor.b / 255),
          opacity: state.watermark.opacity || 0.3,
          rotate: degrees(state.watermark.rotation || 45)
        });
      }

      // Add Header / Footer Page Numbers if configured
      if (state.pageNumbers) {
        const pnFormat = state.pageNumbers.format || 'Page {n} of {total}';
        const pnText = pnFormat.replace('{n}', (outIdx + 1).toString()).replace('{total}', totalPages.toString());
        const pnSize = 10;
        const pnWidth = helvetica.widthOfTextAtSize(pnText, pnSize);
        let pnX = (pWidth - pnWidth) / 2;
        let pnY = 25;

        if (state.pageNumbers.position === 'bottom-left')  pnX = 36;
        else if (state.pageNumbers.position === 'bottom-right') pnX = pWidth - pnWidth - 36;
        else if (state.pageNumbers.position === 'top-center')   pnY = pHeight - 35;
        else if (state.pageNumbers.position === 'top-left')   { pnX = 36;                   pnY = pHeight - 35; }
        else if (state.pageNumbers.position === 'top-right')  { pnX = pWidth - pnWidth - 36; pnY = pHeight - 35; }

        copiedPage.drawText(pnText, { x: pnX, y: pnY, size: pnSize, font: helvetica, color: rgb(0.35, 0.35, 0.35) });
      }

      // Add Legal Bates Numbering if configured
      if (state.batesNumbering) {
        const bn = state.batesNumbering;
        const start = Number(bn.startNumber) || 1;
        const currentNum = start + outIdx;
        const digits = Number(bn.digits) || 6;
        const padded = String(currentNum).padStart(digits, '0');
        const batesText = `${bn.prefix || ''}${padded}${bn.suffix || ''}`;
        const batesSize = Number(bn.fontSize) || 10;
        const batesWidth = helveticaBold.widthOfTextAtSize(batesText, batesSize);
        const { r, g, b } = hexToRgb(bn.color || '#1e293b');

        let bnX = pWidth - batesWidth - 36;
        let bnY = 24;
        if (bn.position === 'bottom-left')   { bnX = 36;                    bnY = 24; }
        else if (bn.position === 'bottom-center') { bnX = (pWidth - batesWidth) / 2; bnY = 24; }
        else if (bn.position === 'bottom-right')  { bnX = pWidth - batesWidth - 36;  bnY = 24; }
        else if (bn.position === 'top-left')      { bnX = 36;                    bnY = pHeight - 34; }
        else if (bn.position === 'top-center')    { bnX = (pWidth - batesWidth) / 2; bnY = pHeight - 34; }
        else if (bn.position === 'top-right')     { bnX = pWidth - batesWidth - 36;  bnY = pHeight - 34; }

        copiedPage.drawText(batesText, { x: bnX, y: bnY, size: batesSize, font: helveticaBold, color: rgb(r / 255, g / 255, b / 255) });
      }
    }

    // Flatten interactive forms into read-only vector page content if configured
    if (state.flattenForms || state.flatten) {
      try { finalDoc.getForm().flatten(); } catch {}
    }

    let plainBytes = await finalDoc.save({ updateMetadata: false });
    PdfExporter.lastNotice = null;

    // Permanent (black) redaction: stripping content streams cannot reach text in embedded CID fonts, so the
    // affected pages are re-rendered with the boxes burned in and no text objects left. Browser only (needs a canvas).
    if (blackoutPages.size > 0 && typeof document !== 'undefined') {
      const { redactWithPdfJs } = await import('./redact-visual.js');
      const res = await redactWithPdfJs(plainBytes, { forcePages: [...blackoutPages], keepMetadata: true, boxes: [] });
      plainBytes = res.bytes;
      const n = blackoutPages.size;
      PdfExporter.lastNotice = `${n} page${n === 1 ? '' : 's'} with permanent redactions ${n === 1 ? 'was' : 'were'} flattened to images, so the covered text cannot be recovered.`;
    }

    // Apply standard PDF encryption if configured
    if (state.exportPassword && state.exportPassword.userPassword) {
      return await encryptPdfBytes(plainBytes, {
        userPassword: state.exportPassword.userPassword,
        ownerPassword: state.exportPassword.ownerPassword,
        permissions: state.exportPassword.permissions
      });
    }

    return plainBytes;
  }
}
