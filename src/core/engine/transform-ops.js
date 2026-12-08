/**
 * Transform Operations Sub-Module
 * Handles Grayscale desaturation (DeviceGray), page margin resizing with standard bounds,
 * and cross-reference stream compression (PDF 1.5+ object streams).
 */

import { PDFDocument, PDFName, rgb } from 'pdf-lib';
import { hexToRgb } from '../../utils/helpers.js';
import { CompressOps } from './operations/compress-ops.js';
import { GrayscaleOps } from './operations/grayscale-ops.js';

export class TransformOperations {
  /**
   * Resizes page margins or bounds per Sejda's Resize PDF tool.
   */
  static async resizePdfMargins(pdfBytes, options = {}) {
    const {
      marginTop = 0,
      marginRight = 0,
      marginBottom = 0,
      marginLeft = 0,
      pageSize = 'original',
      backgroundColor = '#ffffff'
    } = options;

    const srcDoc = await PDFDocument.load(pdfBytes);
    const newDoc = await PDFDocument.create();
    const pageCount = srcDoc.getPageCount();

    const STANDARD_SIZES = {
      a4: [595.28, 841.89],
      letter: [612.0, 792.0],
      legal: [612.0, 1008.0]
    };

    const { r, g, b } = hexToRgb(backgroundColor || '#ffffff');
    const bgCol = rgb(r / 255, g / 255, b / 255);

    for (let i = 0; i < pageCount; i++) {
      const srcPage = srcDoc.getPage(i);
      const { width: origWidth, height: origHeight } = srcPage.getSize();

      if (!srcPage.node.get(PDFName.of('Contents'))) {
        srcPage.node.set(PDFName.of('Contents'), srcDoc.context.register(srcDoc.context.stream('')));
      }

      let newWidth, newHeight, drawX, drawY, drawW, drawH;

      if (pageSize !== 'original' && STANDARD_SIZES[pageSize.toLowerCase()]) {
        [newWidth, newHeight] = STANDARD_SIZES[pageSize.toLowerCase()];
        const availableW = Math.max(10, newWidth - (Number(marginLeft) + Number(marginRight)));
        const availableH = Math.max(10, newHeight - (Number(marginTop) + Number(marginBottom)));
        const scale = Math.min(availableW / origWidth, availableH / origHeight, 1.0);
        drawW = origWidth * scale;
        drawH = origHeight * scale;
        drawX = Number(marginLeft) + (availableW - drawW) / 2;
        drawY = Number(marginBottom) + (availableH - drawH) / 2;
      } else {
        newWidth = origWidth + Number(marginLeft) + Number(marginRight);
        newHeight = origHeight + Number(marginTop) + Number(marginBottom);
        drawX = Number(marginLeft);
        drawY = Number(marginBottom);
        drawW = origWidth;
        drawH = origHeight;
      }

      const embedded = await newDoc.embedPage(srcPage);
      const newPage = newDoc.addPage([newWidth, newHeight]);
      newPage.drawRectangle({
        x: 0,
        y: 0,
        width: newWidth,
        height: newHeight,
        color: bgCol
      });
      newPage.drawPage(embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH
      });
    }

    return await newDoc.save({ updateMetadata: false });
  }

  /**
   * Compresses a PDF: image recompression/downscaling, stream deflate, garbage collection
   * and object streams. See CompressOps for details.
   */
  static async compressPdf(pdfBytes, options = {}) {
    return CompressOps.compressPdf(pdfBytes, options);
  }

  /**
   * Converts a PDF to monochrome grayscale per Sejda Grayscale tool specifications.
   * Delegates to GrayscaleOps for DeviceGray vector, image, mask, and nested resource conversion.
   */
  static async convertToGrayscale(pdfBytes, options = {}) {
    const res = await GrayscaleOps.convertToGrayscale(pdfBytes, options);
    if (options && options.withReport) return res;
    if (res && res.pdfBytes) {
      res.pdfBytes.report = res.report;
      return res.pdfBytes;
    }
    return res;
  }
}
