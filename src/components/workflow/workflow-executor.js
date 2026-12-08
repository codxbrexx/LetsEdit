/**
 * Workflow Executor Sub-Module (Stage 2.5)
 * Handles client-side execution for single-document and multi-file batch operations:
 * Compress, Watermark, Security, Rotate, Grayscale, Flip, PDF/A, Repair,
 * Extract Text/Images, OCR, Deskew, Crop, Resize, Bates, N-Up, Split-in-Half,
 * Office Conversions (Word, Excel, PPT, HTML), Redaction, Organize, Split, and Sign.
 */

import { splitKeywordList } from '../../core/engine/redact-locate.js';
import { toFileNameStem } from '../../core/engine/text-extract.js';
import { defaultHeaderFooterConfig } from './workspace-header-footer-options.js';
import { enhanceDocumentImage } from '../../core/engine/image-enhance.js';
import { escapeHtml } from '../../utils/pdfjs-helpers.js';
import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import { pdfEngine } from '../../core/pdf-engine.js';
import { PageOperations } from '../../core/engine/page-ops.js';
import { encryptPdfBytes, isPdfEncrypted } from '../../core/pdf-security.js';
import { redactPageContentStreams } from '../../core/pdf-redactor.js';
import { Toast } from '../toast.js';
import { hexToRgb } from '../../utils/helpers.js';
import { batchProgressModal } from './batch-progress-modal.js';
import { getMiniLoadingSvg } from '../../utils/loading-spinner.js';

export async function processSingleDocument(manager, tool, file) {
  const primary = file;
  const id = tool.id;

  if (id === 'compress') {
    const res = await pdfEngine.compressPdf(primary.bytes, {
      strength: manager.compressStrength,
      removeMetadata: !!manager.compressRemoveMetadata
    });
    manager.lastCompressReport = res.report;
    return {
      name: `Compressed_${primary.name}`,
      bytes: res.bytes,
      blob: new Blob([res.bytes], { type: 'application/pdf' }),
      metrics: {
        originalSize: res.originalSize,
        compressedSize: res.compressedSize,
        savingsPercent: res.savingsPercent,
        hasSignature: res.hasSignature
      }
    };
  } else if (['watermark', 'watermark-pdf', 'add-watermark'].includes(id)) {
    const config = manager.watermarkConfig || {
      mode: manager.watermarkMode || 'text',
      text: manager.watermarkText || 'CONFIDENTIAL',
      fontFamily: manager.watermarkFont || 'HelveticaBold',
      fontSize: manager.watermarkFontSize,
      color: manager.watermarkColor || '#94a3b8',
      opacity: manager.watermarkOpacity !== undefined ? manager.watermarkOpacity : 0.3,
      rotation: manager.watermarkRotation !== undefined ? manager.watermarkRotation : 45,
      layer: manager.watermarkLayer || 'over',
      layout: manager.watermarkLayout || 'single',
      position: manager.watermarkPosition || 'center',
      offsetX: manager.watermarkOffsetX || 0,
      offsetY: manager.watermarkOffsetY || 0,
      pages: manager.watermarkPages || 'all',
      imageBytes: manager.watermarkImageBytes,
      imageFormat: manager.watermarkImageFormat || 'png',
      imageScale: manager.watermarkImageScale || 0.4
    };
    const wmBytes = await PageOperations.applyWatermark(primary.bytes, config, { fileName: primary.name });
    manager.lastWatermarkResult = wmBytes.report;
    return {
      name: `Watermarked_${primary.name}`,
      bytes: wmBytes,
      blob: new Blob([wmBytes], { type: 'application/pdf' }),
      watermarkReport: wmBytes.report
    };
  } else if (id === 'security') {
    const encBytes = await encryptPdfBytes(primary.bytes, {
      userPassword: manager.protectPassword,
      ownerPassword: manager.protectOwnerPassword || '',
      permissions: {
        printing: manager.allowPrinting,
        copying: manager.allowCopying,
        modifying: false
      }
    });
    return {
      name: `Protected_${primary.name}`,
      bytes: encBytes,
      blob: new Blob([encBytes], { type: 'application/pdf' })
    };
  } else if (id === 'rotate') {
    const { bytes: rotBytes } = await PageOperations.rotatePdf(primary.bytes, primary.rotation ?? 90, manager.rotateRange);
    return {
      name: `Rotated_${primary.name}`,
      bytes: rotBytes,
      blob: new Blob([rotBytes], { type: 'application/pdf' })
    };
  } else if (id === 'grayscale') {
    const grayBytes = await pdfEngine.convertToGrayscale(primary.bytes, {
      mode: manager.grayscaleMode || 'standard',
      preserveBlackText: manager.grayscalePreserveBlackText !== false
    });
    return {
      name: `Grayscale_${primary.name}`,
      bytes: grayBytes,
      blob: new Blob([grayBytes], { type: 'application/pdf' })
    };
  } else if (id === 'flip') {
    const flippedBytes = await PageOperations.flipPages(primary.bytes, { direction: manager.flipDirection || 'horizontal' });
    return {
      name: `Flipped_${primary.name}`,
      bytes: flippedBytes,
      blob: new Blob([flippedBytes], { type: 'application/pdf' })
    };
  } else if (id === 'pdfa') {
    const profile = manager.pdfaProfile || 'pdfa-1b';
    const pdfaBytes = await pdfEngine.convertToPdfA(primary.bytes, { profile });
    const validation = await pdfEngine.validatePdfA(pdfaBytes);
    const cleanPrefix = profile.toUpperCase().replace('-', '_');
    return {
      name: `${cleanPrefix}_${primary.name}`,
      bytes: pdfaBytes,
      blob: new Blob([pdfaBytes], { type: 'application/pdf' }),
      validation
    };
  } else if (id === 'repair') {
    const res = await pdfEngine.repairPdf(primary.bytes);
    manager.lastRepairResult = res;
    const cleanBytes = res.pdfBytes || res.repairedBytes;
    return {
      name: `Repaired_${primary.name}`,
      bytes: cleanBytes,
      blob: new Blob([cleanBytes], { type: 'application/pdf' }),
      repairResult: res
    };
  } else if (id === 'pdf-to-text') {
    const text = await pdfEngine.extractDocumentText(primary.bytes);
    const enc = new TextEncoder();
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}_text.txt`,
      bytes: enc.encode(text),
      blob: new Blob([text], { type: 'text/plain;charset=utf-8' })
    };
  } else if (id === 'ocr-pdf') {
    const ocrResult = await pdfEngine.applyOcr(primary.bytes, {
      language: manager.ocrLang || 'eng',
      pageRange: manager.ocrPageRange || 'all'
    });
    const ocrBytes = ocrResult.pdfBytes || ocrResult;
    return {
      name: `Searchable_OCR_${primary.name.replace(/\.[^/.]+$/, '')}.pdf`,
      bytes: ocrBytes,
      blob: new Blob([ocrBytes], { type: 'application/pdf' }),
      ocrResult
    };
  } else if (id === 'deskew') {
    const deskewedBytes = await PageOperations.deskewPdf(primary.bytes, manager.deskewAngle);
    return {
      name: `Straightened_${primary.name}`,
      bytes: deskewedBytes,
      blob: new Blob([deskewedBytes], { type: 'application/pdf' })
    };
  } else if (id === 'crop') {
    const croppedBytes = await PageOperations.cropPdf(primary.bytes, {
      top: manager.cropTop,
      right: manager.cropRight,
      bottom: manager.cropBottom,
      left: manager.cropLeft,
      pageScope: manager.cropApplyAll ? 'all' : 0
    });
    return {
      name: `Cropped_${primary.name}`,
      bytes: croppedBytes,
      blob: new Blob([croppedBytes], { type: 'application/pdf' })
    };
  } else if (['resize', 'resize-pdf', 'resize-margins', 'page-margins'].includes(id)) {
    const config = manager.resizeConfig || { marginTop: 20, marginRight: 20, marginBottom: 20, marginLeft: 20 };
    const resizedBytes = await PageOperations.resizePdf(primary.bytes, config);
    manager.lastResizeResult = resizedBytes.report;
    return {
      name: `Resized_${primary.name}`,
      bytes: resizedBytes,
      blob: new Blob([resizedBytes], { type: 'application/pdf' }),
      resizeReport: resizedBytes.report
    };
  } else if (['bates', 'bates-numbering', 'bates-numbering-pdf', 'bates-pdf'].includes(id)) {
    const batesBytes = await PageOperations.applyBatesNumbering(primary.bytes, {
      prefix: manager.batesPrefix,
      suffix: manager.batesSuffix,
      startNumber: manager.batesStart,
      digits: manager.batesDigits,
      position: manager.batesPos,
      fontFamily: manager.batesFont,
      fontSize: manager.batesFontSize,
      color: manager.batesColor,
      rangeRule: manager.batesRangeRule,
      marginTop: manager.batesMarginTop,
      marginBottom: manager.batesMarginBottom,
      marginLeft: manager.batesMarginLeft,
      marginRight: manager.batesMarginRight
    }, { fileName: primary.name });
    manager.lastBatesResult = batesBytes.report;
    return {
      name: `Bates_${primary.name}`,
      bytes: batesBytes,
      blob: new Blob([batesBytes], { type: 'application/pdf' }),
      batesReport: batesBytes.report
    };
  } else if (['nup', 'n-up', 'nup-pdf'].includes(id)) {
    const config = manager.nupConfig || { layout: manager.nupCount || 2 };
    const nupBytes = await PageOperations.applyNup(primary.bytes, config);
    manager.lastNupResult = nupBytes.report;
    return {
      name: `${nupBytes.layout || manager.nupCount || 2}Up_${primary.name}`,
      bytes: nupBytes,
      blob: new Blob([nupBytes], { type: 'application/pdf' }),
      nupReport: nupBytes.report
    };
  } else if (id === 'split-half') {
    const halvedBytes = await PageOperations.splitInHalf(primary.bytes, manager.splitHalfDirection, {
      fraction: manager.splitHalfPercent / 100,
      excludePages: manager.splitHalfExclude,
      rightToLeft: manager.splitHalfRightToLeft,
      autoExclude: manager.splitHalfAutoExclude,
      booklet: manager.splitHalfBooklet
    });
    return {
      name: `Halved_${primary.name}`,
      bytes: halvedBytes,
      blob: new Blob([halvedBytes], { type: 'application/pdf' })
    };
  } else if (id === 'pdf-to-word') {
    let pdfjsDoc = null;
    if (typeof window !== 'undefined' && pdfjsLib) {
      try {
        pdfjsDoc = await pdfjsLib.getDocument({ data: primary.bytes.slice(0) }).promise;
      } catch (e) {}
    }
    const docxResult = await PageOperations.pdfToWord(primary.bytes, {
      mode: manager.pdfToWordMode || 'flow',
      tableSensitivity: manager.pdfToWordTableSensitivity || 'balanced',
      pdfjsDoc,
      withReport: true
    });
    const docxBytes = docxResult.docxBytes || docxResult;
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}.docx`,
      bytes: docxBytes,
      blob: new Blob([docxBytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
      report: docxResult.report
    };
  } else if (id === 'pdf-to-excel') {
    let pdfjsDoc = null;
    if (typeof window !== 'undefined' && pdfjsLib) {
      try {
        pdfjsDoc = await pdfjsLib.getDocument({ data: primary.bytes.slice(0) }).promise;
      } catch (e) {}
    }
    const format = manager.pdfToExcelFormat || 'xlsx';
    const excelResult = await PageOperations.pdfToExcel(primary.bytes, {
      format,
      normalizeNumbers: manager.pdfToExcelNormalize !== false,
      pdfjsDoc,
      withReport: true
    });
    const isXlsx = format === 'xlsx';
    const fileBytes = excelResult.fileBytes || excelResult;
    const mimeType = isXlsx
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv;charset=utf-8';
    const ext = isXlsx ? 'xlsx' : 'csv';
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}.${ext}`,
      bytes: fileBytes,
      blob: new Blob([fileBytes], { type: mimeType }),
      report: excelResult.report
    };
  } else if (id === 'pdf-to-ppt' || id === 'pdf-to-pptx') {
    let pdfjsDoc = null;
    if (typeof window !== 'undefined' && pdfjsLib) {
      try {
        pdfjsDoc = await pdfjsLib.getDocument({ data: primary.bytes.slice(0) }).promise;
      } catch (e) {}
    }
    const pptxResult = await PageOperations.pdfToPpt(primary.bytes, {
      mode: manager.pdfToPptMode || 'editable',
      aspectRatio: manager.pdfToPptAspectRatio || 'auto',
      pdfjsDoc,
      withReport: true
    });
    const pptxBytes = pptxResult.pptxBytes || pptxResult;
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}.pptx`,
      bytes: pptxBytes,
      blob: new Blob([pptxBytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
      report: pptxResult.report
    };
  } else if (id === 'unlock') {
    if (!(await isPdfEncrypted(primary.bytes))) {
      Toast.info('This PDF was not password protected - saved a clean copy.');
    }
    const unlockedBytes = await pdfEngine.unlockPdf(primary.bytes, manager.unlockPassword || '');
    return {
      name: `Unlocked_${primary.name}`,
      bytes: unlockedBytes,
      blob: new Blob([unlockedBytes], { type: 'application/pdf' })
    };
  } else if (id === 'extract-pages') {
    if (!String(manager.extractRange ?? '1').trim()) throw new Error('Choose at least one page to extract.');
    const extracted = await PageOperations.extractPages(primary.bytes, manager.extractRange ?? '1');
    const base = primary.name.replace(/\.pdf$/i, '');
    return {
      name: `${base}_pages_${extracted.pages.length === 1 ? extracted.pages[0] : `${extracted.pages.length}pp`}.pdf`,
      bytes: extracted.bytes,
      blob: new Blob([extracted.bytes], { type: 'application/pdf' })
    };
  } else if (id === 'remove-annotations') {
    const cleaned = await PageOperations.removeAnnotations(primary.bytes, { groups: manager.annotGroups });
    manager.lastOperationMessage = cleaned.removed === 0
      ? 'No matching annotations were found - the document is unchanged.'
      : `Removed ${cleaned.removed} annotation${cleaned.removed === 1 ? '' : 's'}.`;
    if (cleaned.removed === 0) Toast.info(manager.lastOperationMessage); else Toast.success(manager.lastOperationMessage);
    return {
      name: `Cleaned_${primary.name}`,
      bytes: cleaned.bytes,
      blob: new Blob([cleaned.bytes], { type: 'application/pdf' })
    };
  } else if (['pagenumbers', 'page-numbers', 'pagenumbers-pdf', 'add-page-numbers'].includes(id)) {
    const config = {
      format: manager.pnFormat || 'Page {n} of {total}',
      style: manager.pnStyle || 'arabic',
      position: manager.pnPos || 'bottom-center',
      startNumber: manager.pnStartPage || 1,
      startPage: manager.pnFirstPage || 1,
      fontSize: manager.pnFontSize || 10,
      fontFamily: manager.pnFont || 'Helvetica',
      color: manager.pnColor || '#475569',
      rangeRule: manager.pnRangeRule || 'all'
    };
    const numberedBytes = await PageOperations.applyPageNumbers(primary.bytes, config, { fileName: primary.name });
    manager.lastPageNumbersResult = numberedBytes.report;
    return {
      name: `Numbered_${primary.name}`,
      bytes: numberedBytes,
      blob: new Blob([numberedBytes], { type: 'application/pdf' }),
      pageNumbersReport: numberedBytes.report
    };
  } else if (['flatten', 'flatten-pdf', 'flatten-forms'].includes(id)) {
    const flatBytes = await PageOperations.flattenPdf(primary.bytes, {
      mode: manager.flattenMode || 'all',
      stripXFA: manager.flattenStripXFA !== false,
      cleanNeedAppearances: manager.flattenCleanNeedAppearances !== false
    });
    manager.lastFlattenResult = flatBytes.report;
    return {
      name: `Flattened_${primary.name}`,
      bytes: flatBytes,
      blob: new Blob([flatBytes], { type: 'application/pdf' }),
      flattenReport: flatBytes.report
    };
  } else if (id === 'fill-forms') {
    const fieldVals = manager.formFieldValues || {};
    const flatten = Boolean(manager.flattenForms);
    const filledBytes = await PageOperations.fillFormFields(primary.bytes, fieldVals, { flatten });

    try {
      const xfdfRes = await PageOperations.exportFormData(filledBytes, 'xfdf');
      const jsonRes = await PageOperations.exportFormData(filledBytes, 'json');
      const csvRes = await PageOperations.exportFormData(filledBytes, 'csv');
      manager.formExportData = {
        xfdf: xfdfRes.content,
        json: jsonRes.content,
        csv: csvRes.content,
        fieldCount: Object.keys(fieldVals).length
      };
    } catch (e) {
      console.warn('Form data export caching warning:', e);
    }

    return {
      name: `Filled_${primary.name}`,
      bytes: filledBytes,
      blob: new Blob([filledBytes], { type: 'application/pdf' })
    };
  } else if (id === 'edit-metadata') {
    if (manager.metadataPendingStrip) {
      const sanitizedBytes = await PageOperations.stripMetadata(primary.bytes);
      const inspection = await PageOperations.inspectMetadata(sanitizedBytes);
      manager.lastMetadataResult = inspection;
      return {
        name: `Sanitized_${primary.name}`,
        bytes: sanitizedBytes,
        blob: new Blob([sanitizedBytes], { type: 'application/pdf' }),
        metadataResult: inspection
      };
    }

    const title = document.getElementById('meta-input-title')?.value ?? manager.documentMetadata?.info?.title ?? '';
    const author = document.getElementById('meta-input-author')?.value ?? manager.documentMetadata?.info?.author ?? '';
    const subject = document.getElementById('meta-input-subject')?.value ?? manager.documentMetadata?.info?.subject ?? '';
    const keywords = document.getElementById('meta-input-keywords')?.value ?? manager.documentMetadata?.info?.keywords ?? '';
    const creator = document.getElementById('meta-input-creator')?.value ?? manager.documentMetadata?.info?.creator ?? 'LetsEdit PDF Studio';
    const producer = document.getElementById('meta-input-producer')?.value ?? manager.documentMetadata?.info?.producer ?? 'LetsEdit Pro PDF Engine';

    const syncXmp = document.getElementById('meta-chk-sync-xmp')?.checked ?? true;
    const updateModTime = document.getElementById('meta-chk-update-modtime')?.checked ?? true;

    const updatedBytes = await PageOperations.updateMetadata(
      primary.bytes,
      { title, author, subject, keywords, creator, producer },
      { syncXmp, updateModificationDate: updateModTime }
    );

    const reInspection = await PageOperations.inspectMetadata(updatedBytes);
    manager.lastMetadataResult = reInspection;

    return {
      name: `Updated_${primary.name}`,
      bytes: updatedBytes,
      blob: new Blob([updatedBytes], { type: 'application/pdf' }),
      metadataResult: reInspection
    };
  } else if (id === 'pagelabels') {
    if (manager.pageLabelsPendingRemove) {
      const sanitizedBytes = await PageOperations.removePageLabels(primary.bytes);
      const inspection = await PageOperations.inspectPageLabels(sanitizedBytes);
      manager.lastPageLabelsResult = inspection;
      return {
        name: `DefaultNumbered_${primary.name}`,
        bytes: sanitizedBytes,
        blob: new Blob([sanitizedBytes], { type: 'application/pdf' }),
        pageLabelsResult: inspection
      };
    }

    const sections = manager.pageLabelSections || [
      { fromPage: 1, toPage: primary.pageCount || 1, style: 'D', prefix: '', startAt: 1 }
    ];
    const stampVisual = manager.pageLabelsStampVisual !== false;
    const position = manager.pageLabelsPosition || 'bottom-center';

    const updatedBytes = await PageOperations.applyPageLabels(primary.bytes, sections, {
      stampVisual,
      position
    });

    const inspection = await PageOperations.inspectPageLabels(updatedBytes);
    manager.lastPageLabelsResult = inspection;

    return {
      name: `PageLabeled_${primary.name}`,
      bytes: updatedBytes,
      blob: new Blob([updatedBytes], { type: 'application/pdf' }),
      pageLabelsResult: inspection
    };
  } else if (['sanitize', 'sanitize-pdf'].includes(id)) {
    const options = manager.sanitizeOptions || {
      purgeMetadata: true,
      purgeEmbeddedFiles: true,
      purgeScripts: true,
      purgeAnnotations: true,
      purgePrivateData: true,
      flattenForms: true
    };
    const sanitizedBytes = await PageOperations.sanitizeDocument(primary.bytes, options);
    manager.lastSanitizeResult = sanitizedBytes.report;
    return {
      name: `Sanitized_${primary.name}`,
      bytes: sanitizedBytes,
      blob: new Blob([sanitizedBytes], { type: 'application/pdf' }),
      sanitizeReport: sanitizedBytes.report
    };
  } else if (['bookmarks', 'outlines', 'pdf-bookmarks'].includes(id)) {
    let updatedBytes;
    if (manager.outlinesPendingRemove) {
      updatedBytes = await PageOperations.removeOutlines(primary.bytes);
    } else {
      const items = manager.outlineItems || [];
      updatedBytes = await PageOperations.applyOutlines(primary.bytes, items);
    }
    const inspection = await PageOperations.inspectOutlines(updatedBytes);
    manager.lastOutlinesResult = inspection;
    return {
      name: `Bookmarked_${primary.name}`,
      bytes: updatedBytes,
      blob: new Blob([updatedBytes], { type: 'application/pdf' }),
      outlinesResult: inspection
    };
  } else if (['header-footer', 'header_footer', 'add-header-footer'].includes(id)) {
    const config = manager.headerFooterConfig || defaultHeaderFooterConfig();
    const zones = ['leftHeader', 'centerHeader', 'rightHeader', 'leftFooter', 'centerFooter', 'rightFooter'];
    if (!zones.some((z) => String(config[z] || '').trim())) {
      throw new Error('Type something into at least one header or footer zone first.');
    }
    const updatedBytes = await PageOperations.applyHeaderFooter(primary.bytes, config, {
      fileName: primary.name,
      title: primary.name?.replace(/\.[^/.]+$/, '')
    });
    manager.lastHeaderFooterResult = updatedBytes.report;
    return {
      name: `HeaderFooter_${primary.name}`,
      bytes: updatedBytes,
      blob: new Blob([updatedBytes], { type: 'application/pdf' }),
      headerFooterReport: updatedBytes.report
    };
  } else if (['redact', 'redact-pdf'].includes(id)) {
    const kwList = splitKeywordList(manager.redactKeywords || '');
    const patterns = manager.redactPatterns || ['ssn', 'credit_card'];
    if (kwList.length === 0 && patterns.length === 0) {
      throw new Error('Type a word or phrase to redact, or tick at least one pattern (SSN, card, email, phone).');
    }
    const redactedBytes = await PageOperations.applyRedaction(primary.bytes, {
      keywords: kwList,
      patterns,
      appearance: manager.redactColor || '#000000',
      overlayText: manager.redactOverlayText !== undefined ? manager.redactOverlayText : '[REDACTED]'
    });
    if (redactedBytes.changed === false) {
      throw new Error('Nothing was redacted: no matches were found. Check the spelling, or run OCR first if this is a scanned document.');
    }
    manager.lastRedactResult = redactedBytes.report;
    return {
      name: `Redacted_${primary.name}`,
      bytes: redactedBytes,
      blob: new Blob([redactedBytes], { type: 'application/pdf' }),
      redactionReport: redactedBytes.report
    };
  } else if (id === 'excel-to-pdf') {
    const title = manager.excelTitle || primary.name.replace(/\.[^/.]+$/, '');
    const pdfBytes = await PageOperations.excelToPdf(primary.bytes, {
      title,
      fitMode: manager.excelFitMode || 'fit-columns',
      orientation: manager.excelOrientation || 'auto',
      pageSize: manager.excelPageSize || 'a4',
      gridlines: manager.excelGridlines !== false,
      zebra: manager.excelZebra !== false
    });
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}.pdf`,
      bytes: pdfBytes,
      blob: new Blob([pdfBytes], { type: 'application/pdf' }),
      report: pdfBytes.report
    };
  } else if (id === 'ppt-to-pdf') {
    const title = manager.pptTitle || primary.name.replace(/\.[^/.]+$/, '');
    const pdfBytes = await PageOperations.pptToPdf(primary.bytes, {
      title,
      layout: manager.pptHandoutLayout || '1-up'
    });
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}.pdf`,
      bytes: pdfBytes,
      blob: new Blob([pdfBytes], { type: 'application/pdf' }),
      report: pdfBytes.report
    };
  } else if (id === 'html-to-pdf') {
    const textDecoder = new TextDecoder('utf-8');
    const inputContent = textDecoder.decode(primary.bytes);
    const title = manager.htmlPdfDocTitle || primary.name.replace(/\.[^/.]+$/, '');
    const theme = manager.htmlPdfTheme || 'modern';
    const pageSize = manager.htmlPdfPageSize || 'A4';
    const orientation = manager.htmlPdfOrientation || 'portrait';
    const margin = manager.htmlPdfMargin || 40;
    const showHeader = manager.htmlPdfShowHeader !== false;
    const showFooter = manager.htmlPdfShowFooter !== false;

    const convertResult = await PageOperations.htmlToPdf(inputContent, {
      title,
      theme,
      pageSize,
      orientation,
      margin,
      showHeader,
      showFooter,
      withReport: true
    });

    const outBytes = convertResult.pdfBytes || convertResult;
    return {
      name: `${title.replace(/[/\\?%*:|"<>]/g, '_')}.pdf`,
      bytes: outBytes,
      blob: new Blob([outBytes], { type: 'application/pdf' })
    };
  } else if (id === 'word-to-pdf') {
    const pdfBytes = await PageOperations.wordToPdf(primary.bytes, {
      fontFamily: manager.wordFontFamily || 'helvetica',
      pageSize: manager.wordPageSize || 'a4'
    });
    return {
      name: `${primary.name.replace(/\.[^/.]+$/, '')}.pdf`,
      bytes: pdfBytes,
      blob: new Blob([pdfBytes], { type: 'application/pdf' })
    };
  } else if (id === 'rename') {
    // Whatever the panel shows is what gets used (it is pre-filled with the detected title).
    const typed = ((manager.container?.querySelector('#workflow-rename-input')?.value) ?? manager.renameCustomName ?? '').trim();
    let autoName = '';
    if (!typed) {
      try { autoName = toFileNameStem(await pdfEngine.detectDocumentTitle(primary.bytes)); } catch { autoName = ''; }
      if (!autoName || autoName === 'Renamed_Document') autoName = primary.name.replace(/\.pdf$/i, '') || 'Renamed_Document';
    }
    const finalName = typed || autoName;
    const fn = finalName.toLowerCase().endsWith('.pdf') ? finalName : `${finalName}.pdf`;
    return {
      name: fn,
      bytes: primary.bytes,
      blob: new Blob([primary.bytes], { type: 'application/pdf' })
    };
  } else {
    return {
      name: `Processed_${primary.name}`,
      bytes: primary.bytes,
      blob: new Blob([primary.bytes], { type: 'application/pdf' })
    };
  }
}

export async function executeAction(manager) {
  if (manager.uploadedFiles.length === 0) {
    Toast.error('Please add files to process');
    return;
  }

  const t = manager.activeTool;
  const execBtn = manager.container.querySelector('#btn-workspace-execute');
  if (execBtn) {
    execBtn.disabled = true;
    execBtn.innerHTML = `${getMiniLoadingSvg(14)} <span>Processing in browser...</span>`;
  }

  try {
    const primary = manager.uploadedFiles[0];
    const isCombiner = ['merge', 'compare', 'images-to-pdf', 'alternate-mix', 'scan', 'organize'].includes(t.id);

    if (t.id === 'security') {
      if (!manager.protectPassword) {
        Toast.warning('Please enter a password');
        if (execBtn) {
          execBtn.disabled = false;
          execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
        }
        return;
      }
      if (manager.protectPassword !== manager.protectConfirmPassword) {
        Toast.error('Passwords do not match');
        if (execBtn) {
          execBtn.disabled = false;
          execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
        }
        return;
      }
    }

    // MULTI-FILE BATCH PROCESSING (100% Free & Client-Side)
    if (!isCombiner && t.id !== 'split' && manager.uploadedFiles.length > 1) {
      batchProgressModal.startBatch({
        title: `Batch ${t.name || 'Processing'}: ${manager.uploadedFiles.length} Documents`,
        subtitle: `Executing ${t.name || 'action'} across all files • Zero telemetry`,
        files: manager.uploadedFiles
      });

      const batchZip = new JSZip();
      const names = new Set();
      for (let i = 0; i < manager.uploadedFiles.length; i++) {
        if (batchProgressModal.isCancelled) {
          Toast.info('Batch processing cancelled');
          break;
        }

        const f = manager.uploadedFiles[i];
        batchProgressModal.updateFileProgress(i, 20, 'Processing...');

        if (execBtn) {
          execBtn.innerHTML = `<span>Processing ${i + 1} of ${manager.uploadedFiles.length} (${escapeHtml(f.name.substring(0, 16))})...</span>`;
        }

        try {
          const res = await processSingleDocument(manager, t, f);
          const output = res?.bytes || (res?.blob && await res.blob.arrayBuffer());
          if (!output?.byteLength) throw new Error('The tool produced an empty file.');
          const extension = res.name.match(/\.[^./]+$/)?.[0] || '';
          const stem = res.name.slice(0, res.name.length - extension.length);
          let name = res.name;
          let suffix = 2;
          while (names.has(name.toLowerCase())) name = `${stem}_${suffix++}${extension}`;
          names.add(name.toLowerCase());
          batchZip.file(name, output);

          let metric = null;
          if (res.metrics?.savingsPercent) {
            metric = `-${res.metrics.savingsPercent}%`;
          }
          batchProgressModal.completeFile(i, { metric });
        } catch (err) {
          console.error(`Error processing file ${f.name}:`, err);
          batchProgressModal.failFile(i, err);
        }
      }

      if (!batchProgressModal.isCancelled) {
        batchProgressModal.finish();
      }
      if (names.size === 0) throw new Error('No files were completed.');

      const zipBlob = await batchZip.generateAsync({ type: 'blob' });
      manager.processedBlob = zipBlob;
      manager.processedFilename = `Batch_${t.id}_${names.size}_files.zip`;
    } else if (t.id === 'merge') {
      if (manager.uploadedFiles.length > 1) {
        batchProgressModal.startBatch({
          title: `Merging ${manager.uploadedFiles.length} Documents into Single PDF`,
          subtitle: 'Combining pages and streams in sequence • Zero telemetry',
          files: manager.uploadedFiles
        });
      }

      const fileItems = manager.uploadedFiles.map(f => ({ bytes: f.bytes, name: f.name, rotation: f.rotation }));
      const mergedBytes = await PageOperations.mergePdfAdvanced(fileItems, {
        generateToc: manager.mergeGenerateToc,
        tocTitle: manager.mergeTocTitle || 'Table of Contents',
        includeBookmarks: manager.mergeBookmarks !== false,
        addPageNumbers: manager.mergePageNums,
        addCoverPage: manager.mergeAddCover,
        coverTitle: manager.mergeCoverTitle,
        coverSubtitle: manager.mergeCoverSub,
        onProgress: ({ current, total }) => {
          if (manager.uploadedFiles.length > 1) {
            batchProgressModal.completeFile(current - 1);
            if (current < total) {
              batchProgressModal.updateFileProgress(current, 25, 'Merging...');
            }
          }
        }
      });

      if (manager.uploadedFiles.length > 1 && !batchProgressModal.isCancelled) {
        batchProgressModal.finish();
      }

      manager.processedBlob = new Blob([mergedBytes], { type: 'application/pdf' });
      manager.processedFilename = 'Merged_Document.pdf';
    } else if (t.id === 'split') {
      let splits = [];
      if (manager.splitMode === 'text') {
        splits = await PageOperations.splitByText(primary.bytes, {
          keyword: manager.splitTextKeyword || 'Invoice',
          mode: manager.splitTextMode || 'contains',
          filenamePattern: manager.splitTextPattern || '[text]_[n].pdf'
        });
      } else if (manager.splitMode === 'size') {
        splits = await PageOperations.splitBySize(primary.bytes, manager.splitMaxBytes);
      } else if (manager.splitMode === 'bookmarks') {
        splits = await PageOperations.splitByBookmarks(primary.bytes, manager.splitBookmarkOptions);
      } else if (manager.splitMode === 'all') {
        splits = await PageOperations.splitPdf(primary.bytes, 'all');
      } else {
        splits = await PageOperations.splitPdf(primary.bytes, manager.splitRange ?? '1');
      }

      if (splits.length === 1) {
        manager.processedBlob = new Blob([splits[0].bytes], { type: 'application/pdf' });
        manager.processedFilename = splits[0].name;
      } else {
        const zip = new JSZip();
        splits.forEach(s => zip.file(s.name, s.bytes));
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        manager.processedBlob = zipBlob;
        manager.processedFilename = `Split_${manager.splitMode}_${primary.name.replace(/\.[^/.]+$/, '')}.zip`;
      }
    } else if (t.id === 'images-to-pdf') {
      if (manager.uploadedFiles.length > 1) {
        batchProgressModal.startBatch({
          title: `Converting ${manager.uploadedFiles.length} Images to PDF`,
          subtitle: `Generating vector A4 pages with ${manager.imgOrientation} layout`,
          files: manager.uploadedFiles
        });
      }

      const imgList = manager.uploadedFiles.map(f => ({ bytes: f.bytes, name: f.name }));
      const pdfBytes = await PageOperations.imagesToPdf(imgList, {
        pageSize: manager.imgPageSize || 'a4',
        orientation: manager.imgOrientation || 'auto',
        margin: manager.imgMargin || 'small',
        layout: manager.imgLayout || '1-up',
        onProgress: ({ current, total }) => {
          if (manager.uploadedFiles.length > 1) {
            batchProgressModal.completeFile(current - 1);
            if (current < total) {
              batchProgressModal.updateFileProgress(current, 35, 'Embedding...');
            }
          }
        }
      });

      if (manager.uploadedFiles.length > 1 && !batchProgressModal.isCancelled) {
        batchProgressModal.finish();
      }

      manager.processedBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      manager.processedFilename = 'Images_Combined.pdf';
    } else if (t.id === 'to-image') {
      const dpi = parseInt(manager.imageDpi, 10) || 150;
      const format = manager.imageFormat || 'image/jpeg';
      const quality = (manager.imageQuality || 90) / 100;
      const pageRange = manager.imagePageRange || 'all';

      const res = await PageOperations.renderPagesToZip(primary.bytes, {
        dpi,
        format,
        quality,
        pageRange,
        baseName: primary.name
      }, (prog) => {
        if (execBtn) {
          execBtn.innerHTML = `<span>Rendering Page ${prog.current} of ${prog.total} (${prog.percent}%)...</span>`;
        }
      });

      if (res.totalImages === 1) {
        const single = await PageOperations.renderPageToImage(primary.bytes, res.images[0].pageNum, {
          dpi,
          format,
          quality,
          baseName: primary.name
        });
        manager.processedBlob = single.blob;
        manager.processedFilename = single.filename;
      } else {
        manager.processedBlob = res.zipBlob;
        manager.processedFilename = res.zipFilename;
      }
    } else if (t.id === 'compare') {
      if (manager.uploadedFiles.length < 2) {
        Toast.warning('Please upload at least 2 documents to compare');
        if (execBtn) {
          execBtn.disabled = false;
          execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
        }
        return;
      }
      const cmp = await pdfEngine.comparePdfs(manager.uploadedFiles[0].bytes, manager.uploadedFiles[1].bytes);
      manager.processedBlob = new Blob([cmp.reportPdfBytes], { type: 'application/pdf' });
      manager.processedFilename = `Comparison_Report_${manager.uploadedFiles[0].name.replace(/\.[^/.]+$/, '')}_vs_${manager.uploadedFiles[1].name.replace(/\.[^/.]+$/, '')}.pdf`;
      manager.compareResult = cmp;
      manager.compareDocA = manager.uploadedFiles[0];
      manager.compareDocB = manager.uploadedFiles[1];
    } else if (['extract-images', 'extract_images'].includes(t.id)) {
      const minDimension = parseInt(manager.extractMinSize, 10) || 0;
      const deduplicate = manager.extractDeduplicate !== false;
      const targetFormat = manager.extractTargetFormat || 'all';

      const result = await PageOperations.extractImages(primary.bytes, {
        minWidth: minDimension,
        minHeight: minDimension,
        deduplicate,
        targetFormat,
        withReport: true
      });

      if (!result.images || result.images.length === 0) {
        Toast.warning('No embedded image objects found matching your filter criteria');
        if (execBtn) {
          execBtn.disabled = false;
          execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
        }
        return;
      }

      manager.processedBlob = new Blob([result.zipBytes], { type: 'application/zip' });
      manager.processedFilename = `Extracted_Images_${primary.name.replace(/\.[^/.]+$/, '')}.zip`;
      manager.lastOperationMetrics = {
        operation: 'extract-images',
        imageCount: result.images.length,
        skippedDuplicates: result.report?.skippedDuplicates || 0,
        originalSize: primary.size,
        processedSize: result.zipBytes.byteLength
      };
    } else if (t.id === 'organize') {
      if (manager.organizePages.length === 0) {
        Toast.warning('Cannot save empty document. Please keep at least one page.');
        if (execBtn) {
          execBtn.disabled = false;
          execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
        }
        return;
      }
      const organizedBytes = await PageOperations.organizePages(
        primary.bytes,
        manager.organizePages.map(p => ({ index: p.originalIndex, rotation: p.rotation }))
      );
      manager.processedBlob = new Blob([organizedBytes], { type: 'application/pdf' });
      manager.processedFilename = `Organized_${primary.name}`;
    } else if (t.id === 'alternate-mix') {
      if (manager.uploadedFiles.length < 2) {
        Toast.warning('Please upload at least 2 PDF documents to alternate and mix');
        if (execBtn) {
          execBtn.disabled = false;
          execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
        }
        return;
      }
      const mixedBytes = await PageOperations.mixDocuments(manager.uploadedFiles.map(file => ({
        bytes: file.bytes,
        rotation: file.rotation,
        reverse: file.mixReverse,
        step: file.mixStep
      })));
      manager.processedBlob = new Blob([mixedBytes], { type: 'application/pdf' });
      manager.processedFilename = `Mixed_${manager.uploadedFiles[0].name}`;
    } else if (t.id === 'scan') {
      // "Auto-enhance document contrast": levels each page image so paper turns white and ink turns dark.
      // If an image cannot be processed the original is used, so one bad frame never fails the job.
      const enhance = manager.scanEnhance !== false;
      const imgList = [];
      for (const f of manager.uploadedFiles) {
        const better = enhance ? await enhanceDocumentImage(f.bytes) : null;
        imgList.push({ bytes: better || f.bytes, name: f.name });
      }
      const pdfBytes = await PageOperations.imagesToPdf(imgList, {
        orientation: 'portrait',
        margin: parseInt(manager.imgMargin, 10) || 0
      });
      manager.processedBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      manager.processedFilename = 'Scanned_Document.pdf';
    } else if (t.id === 'sign') {
      let sigBytes = null;
      if (manager.signDataUrl) {
        const base64 = manager.signDataUrl.split(',')[1];
        const binStr = atob(base64);
        sigBytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) sigBytes[i] = binStr.charCodeAt(i);
      } else {
        const offscreen = document.createElement('canvas');
        offscreen.width = 400;
        offscreen.height = 140;
        const oCtx = offscreen.getContext('2d');
        oCtx.fillStyle = '#0f172a';
        oCtx.font = `italic 42px '${manager.signFont}', 'Caveat', cursive, sans-serif`;
        oCtx.textBaseline = 'middle';
        oCtx.fillText(manager.signName || 'Authorized Signature', 20, 70);

        const dataUrl = offscreen.toDataURL('image/png');
        const base64 = dataUrl.split(',')[1];
        const binStr = atob(base64);
        sigBytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) sigBytes[i] = binStr.charCodeAt(i);
      }

      const signedBytes = await PageOperations.signPdf(primary.bytes, {
        imageBytes: sigBytes,
        isPng: true,
        position: manager.signPos,
        dateText: manager.includeSignDate ? manager.signDate : '',
        signerName: manager.signName || 'Authorized Signer',
        signerEmail: manager.signEmail || '',
        appendAuditCertificate: manager.appendAuditCertificate !== false,
        embedBadge: manager.embedSignBadge !== false,
        targetPage: (primary.pageCount || 1) - 1,
        width: 160,
        height: 56
      });
      manager.processedBlob = new Blob([signedBytes], { type: 'application/pdf' });
      manager.processedFilename = `Signed_${primary.name}`;
      manager.lastAuditRecord = signedBytes.auditRecord || null;
      if (manager.lastAuditRecord) {
        try {
          manager.standaloneAuditPdfBytes = await PageOperations.generateAuditCertificate(manager.lastAuditRecord, {
            signatureBytes: sigBytes,
            isPng: true
          });
        } catch (err) {
          console.warn('[WorkflowExecutor] Standalone audit cert generation failed:', err);
        }
      }
    } else if (t.id === 'ocr-pdf') {
      const ocrResult = await pdfEngine.applyOcr(primary.bytes, {
        language: manager.ocrLang || 'eng',
        pageRange: manager.ocrPageRange || 'all',
        onProgress: (p) => {
          if (execBtn) {
            execBtn.innerHTML = `<span>OCR Page ${p.page}/${p.totalPages} (${p.progress}%)</span>`;
          }
        }
      });
      const ocrBytes = ocrResult.pdfBytes || ocrResult;
      manager.processedBlob = new Blob([ocrBytes], { type: 'application/pdf' });
      manager.processedFilename = `Searchable_OCR_${primary.name.replace(/\.[^/.]+$/, '')}.pdf`;
      manager.lastOcrResult = ocrResult;
    } else {
      const res = await processSingleDocument(manager, t, primary);
      manager.processedBlob = res.blob || new Blob([res.bytes], { type: 'application/pdf' });
      manager.processedFilename = res.name;
      manager.lastOperationMetrics = res.metrics || null;
      if (res.ocrResult) manager.lastOcrResult = res.ocrResult;
    }

    manager.stage = 'complete';
    manager.render();
    Toast.success('Processing complete!');
  } catch (err) {
    console.error('Execution error:', err);
    Toast.error('Processing failed: ' + err.message);
    if (execBtn) {
      execBtn.disabled = false;
      execBtn.innerHTML = `<span>${manager.getExecuteButtonLabel()}</span>`;
    }
  }
}
