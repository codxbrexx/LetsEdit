export const WORKFLOW_TOOLS_CONFIG = {
  merge: {
    id: 'merge',
    title: 'Merge PDF files',
    subtitle: 'Combine PDFs and images in the order you want with the easiest PDF merger available.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"></path></svg>`,
    color: '#30050d',
    accept: '.pdf,image/png,image/jpeg,image/webp,image/jpg',
    multiple: true,
    buttonText: 'Select PDF & Image files',
    dropText: 'or drop PDFs and images here',
    badge: 'PDF, PNG, JPG accepted'
  },
  compress: {
    id: 'compress',
    title: 'Compress PDF file',
    subtitle: 'Reduce file size while preserving maximal vector and image quality.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M4 14h6m-6-4h6m4 8h6m-6-4h6M4 6h16M4 18h4"></path></svg>`,
    color: '#059669',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  split: {
    id: 'split',
    title: 'Split PDF file',
    subtitle: 'Separate one page or a whole set for easy conversion into independent PDF files.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M16 3h5v5M8 3H3v5M12 22V2"></path></svg>`,
    color: '#ea580c',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'PDF only'
  },
  'images-to-pdf': {
    id: 'images-to-pdf',
    title: 'Convert Images to PDF',
    subtitle: 'Transform JPG, PNG, and WebP images into a single professional PDF document.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
    color: '#d97706',
    accept: 'image/png,image/jpeg,image/webp,image/jpg',
    multiple: true,
    buttonText: 'Select Image files',
    dropText: 'or drop images here',
    badge: 'PNG, JPG, WebP'
  },
  'to-image': {
    id: 'to-image',
    title: 'Convert PDF to JPG / PNG',
    subtitle: 'Render and extract high-resolution raster images from your PDF pages.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
    color: '#d97706',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'ocr-pdf': {
    id: 'ocr-pdf',
    title: 'OCR PDF — Searchable Text',
    subtitle: 'Extract text from scanned documents and create a selectable vector text layer.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="17" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>`,
    color: '#6366f1',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select Scanned PDF',
    dropText: 'or drop scanned PDF here',
    badge: 'Scanned PDF'
  },
  repair: {
    id: 'repair',
    title: 'Repair Corrupted PDF',
    subtitle: 'Reconstruct broken xref tables and salvage unreadable PDF documents.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg>`,
    color: '#ef4444',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select Damaged PDF(s)',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  compare: {
    id: 'compare',
    title: 'Compare PDF Documents',
    subtitle: 'Visually diff two PDF documents to highlight word insertions and deletions.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>`,
    color: '#6366f1',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select 2 PDF files to Compare',
    dropText: 'or drop 2 PDFs here',
    badge: 'Select 2 files'
  },
  watermark: {
    id: 'watermark',
    title: 'Add Watermark to PDF',
    subtitle: 'Stamp text or an image across all pages with custom rotation and opacity.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path></svg>`,
    color: '#30050d',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  security: {
    id: 'security',
    title: 'Protect PDF with Password',
    subtitle: 'Encrypt your PDF with standard ISO 32000-1 AES-256 encryption.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`,
    color: '#dc2626',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  rotate: {
    id: 'rotate',
    title: 'Rotate PDF pages',
    subtitle: 'Rotate your PDF pages permanently 90°, 180°, or 270° clockwise.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>`,
    color: '#f59e0b',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  crop: {
    id: 'crop',
    title: 'Crop PDF Margins',
    subtitle: 'Trim margin borders, remove scanner lines, and resize page bounds.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M6 2v14a2 2 0 0 0 2 2h14"></path><path d="M18 22V8a2 2 0 0 0-2-2H2"></path></svg>`,
    color: '#0d9488',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  resize: {
    id: 'resize',
    title: 'Resize PDF Margins & Page',
    subtitle: 'Add binding margins (ring/spiral binder) or fit pages to standard A4/Letter.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"></path></svg>`,
    color: '#6366f1',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  grayscale: {
    id: 'grayscale',
    title: 'Convert PDF to Grayscale',
    subtitle: 'Desaturate colors and convert strokes to monochrome to save printing toner.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><path d="M12 2a10 10 0 0 0 0 20z"></path></svg>`,
    color: '#475569',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  flip: {
    id: 'flip',
    title: 'Flip / Mirror PDF',
    subtitle: 'Mirror PDF coordinates horizontally or vertically for iron-on transfers or inverted scans.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M12 4v16"></path></svg>`,
    color: '#8b5cf6',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  pdfa: {
    id: 'pdfa',
    title: 'Convert PDF to PDF/A',
    subtitle: 'Conform document to ISO 19005-1 archival standard for permanent storage.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`,
    color: '#10b981',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'extract-images': {
    id: 'extract-images',
    title: 'Extract Images from PDF',
    subtitle: 'Export all embedded high-resolution JPEG, PNG, and WebP images into a ZIP file.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
    color: '#ec4899',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'pdf-to-text': {
    id: 'pdf-to-text',
    title: 'Extract Text from PDF',
    subtitle: 'Decompress content streams and export clean plain searchable text to a TXT file.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><line x1="21" y1="10" x2="3" y2="10"></line><line x1="21" y1="6" x2="3" y2="6"></line><line x1="21" y1="14" x2="3" y2="14"></line><line x1="17" y1="18" x2="3" y2="18"></line></svg>`,
    color: '#334155',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  deskew: {
    id: 'deskew',
    title: 'Deskew & Straighten PDF',
    subtitle: 'Automatically detect tilt and straighten crooked scanner pages with precision angle calibration.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"></path><line x1="18" y1="14" x2="18" y2="18"></line><line x1="14" y1="18" x2="18" y2="18"></line></svg>`,
    color: '#0891b2',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select Scanned PDF',
    dropText: 'or drop scanned PDF here',
    badge: 'PDF only'
  },
  organize: {
    id: 'organize',
    title: 'Organize PDF Pages',
    subtitle: 'Sort, rotate, and delete PDF pages in a visual interactive grid with drag-and-drop reordering.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>`,
    color: '#30050d',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'PDF only'
  },
  bates: {
    id: 'bates',
    title: 'Bates Numbering for PDF',
    subtitle: 'Add sequential legal Bates stamps with custom prefixes, starting number, and zero-padding.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>`,
    color: '#1e293b',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  nup: {
    id: 'nup',
    title: 'Adobe Acrobat & iLovePDF N-Up Imposition',
    subtitle: 'Impose multiple pages per sheet (2-Up, 4-Up, 6-Up, 8-Up) with custom margins, borders, and orientation.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="12" y1="3" x2="12" y2="21"></line><line x1="3" y1="12" x2="21" y2="12"></line></svg>`,
    color: '#3b82f6',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: '2/4/6/8-Up Imposition'
  },
  'split-half': {
    id: 'split-half',
    title: 'Split PDF Down the Middle',
    subtitle: 'Bisect two-page book scans (A3 to double A4 or A4 to double A5) vertically or horizontally.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path><line x1="12" y1="2" x2="12" y2="22" stroke-dasharray="3 3"></line></svg>`,
    color: '#4f46e5',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select Book Scan PDF',
    dropText: 'or drop PDF here',
    badge: 'Book Scan Slicer'
  },
  'alternate-mix': {
    id: 'alternate-mix',
    title: 'Alternate & Mix PDF',
    subtitle: 'Interleave pages from two or more PDFs, including front and back scans.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>`,
    color: '#0891b2',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop two or more PDFs here',
    badge: 'Two or more PDFs'
  },
  'pdf-to-word': {
    id: 'pdf-to-word',
    title: 'Convert PDF to Word DOC',
    subtitle: 'Extract text, formatting, and layout from PDF into an editable Word document.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>`,
    color: '#30050d',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'pdf-to-excel': {
    id: 'pdf-to-excel',
    title: 'Convert PDF to Excel / CSV',
    subtitle: 'Extract table data and columns from PDF into a spreadsheet CSV file.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="3" y1="15" x2="21" y2="15"></line><line x1="9" y1="3" x2="9" y2="21"></line><line x1="15" y1="3" x2="15" y2="21"></line></svg>`,
    color: '#107c41',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'pdf-to-ppt': {
    id: 'pdf-to-ppt',
    title: 'Convert PDF to PowerPoint',
    subtitle: 'Convert PDF document pages into high-resolution presentation slides.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>`,
    color: '#d24726',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  unlock: {
    id: 'unlock',
    title: 'Unlock PDF Restrictions',
    subtitle: 'Remove owner passwords and printing/copying restrictions from PDF documents.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>`,
    color: '#10b981',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select Locked PDF(s)',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'remove-annotations': {
    id: 'remove-annotations',
    title: 'Remove Annotations from PDF',
    subtitle: 'Batch remove highlights, strikeouts, sticky notes, and drawings to clean up document vectors.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`,
    color: '#dc2626',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'extract-pages': {
    id: 'extract-pages',
    title: 'Extract Pages from PDF',
    subtitle: 'Select and extract custom pages into a new independent PDF document.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>`,
    color: '#ea580c',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'Extract Pages'
  },
  rename: {
    id: 'rename',
    title: 'Rename PDF by Content',
    subtitle: 'Automatically detect document title, heading, or invoice number to rename file.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`,
    color: '#059669',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  'html-to-pdf': {
    id: 'html-to-pdf',
    title: 'Convert HTML to PDF',
    subtitle: 'Convert web pages, HTML files, or raw code into a clean, vector PDF document.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>`,
    color: '#30050d',
    accept: '.html,.htm,text/html,text/plain',
    multiple: false,
    buttonText: 'Select HTML file',
    dropText: 'or drop HTML file here',
    badge: 'HTML to PDF'
  },
  'word-to-pdf': {
    id: 'word-to-pdf',
    title: 'Convert Word DOCX to PDF',
    subtitle: 'Creates a clean PDF document from Microsoft Word DOCX files client-side.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>`,
    color: '#30050d',
    accept: '.docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword',
    multiple: true,
    buttonText: 'Select Word file(s)',
    dropText: 'or drop Word DOCX here',
    badge: 'Batch Supported'
  },
  sign: {
    id: 'sign',
    title: 'Sign PDF Document',
    subtitle: 'Sign your document with a legally binding electronic signature (draw ink, handwritten text, or image stamp).',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path><path d="M2 2l7.586 7.586"></path><circle cx="11" cy="11" r="2"></circle></svg>`,
    color: '#30050d',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file to Sign',
    dropText: 'or drop PDF here',
    badge: 'e-Sign PDF'
  },
  pagenumbers: {
    id: 'pagenumbers',
    title: 'Add Page Numbers to PDF',
    subtitle: 'Stamp page numbers across all or selected pages with customizable position and format.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="8" y1="12" x2="16" y2="12"></line><line x1="12" y1="8" x2="12" y2="16"></line></svg>`,
    color: '#30050d',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Page Numbers'
  },
  'fill-forms': {
    id: 'fill-forms',
    title: 'Fill & Sign PDF Forms',
    subtitle: 'Inspect and fill interactive AcroForm fields, auto-populate sample data, or export/import XFDF, FDF, JSON, and CSV.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M9 15h6"></path><path d="M9 11h6"></path><path d="M9 19h4"></path></svg>`,
    color: '#2563eb',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select Fillable PDF',
    dropText: 'or drop interactive form PDF here',
    badge: 'AcroForm XFDF/JSON'
  },
  flatten: {
    id: 'flatten',
    title: 'Flatten PDF Form Fields',
    subtitle: 'Bake interactive AcroForm fields and annotations into static vectors to make them uneditable.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>`,
    color: '#0d9488',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  redact: {
    id: 'redact',
    title: 'Redact PDF — Remove Sensitive Data',
    subtitle: 'Permanently sanitize confidential text, words, and coordinates from underlying PDF streams.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="8" y1="12" x2="16" y2="12"></line></svg>`,
    color: '#0f172a',
    accept: '.pdf,application/pdf',
    multiple: true,
    buttonText: 'Select PDF files',
    dropText: 'or drop PDF(s) here',
    badge: 'Batch Supported'
  },
  scan: {
    id: 'scan',
    title: 'Scan to PDF',
    subtitle: 'Capture documents from your device camera or mobile scanner directly into a sharp PDF document.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>`,
    color: '#30050d',
    accept: 'image/*,.pdf',
    multiple: true,
    buttonText: 'Scan Document / Camera',
    dropText: 'or snap pictures / upload scans',
    badge: 'Camera & Scanner'
  },
  'excel-to-pdf': {
    id: 'excel-to-pdf',
    title: 'Excel to PDF Converter',
    subtitle: 'Convert Excel spreadsheets (.xlsx, .xls) and CSV tables into beautifully formatted PDF documents.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="16" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>`,
    color: '#107c41',
    accept: '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv',
    multiple: true,
    buttonText: 'Select Spreadsheet(s)',
    dropText: 'or drop XLSX / CSV here',
    badge: 'Batch Supported'
  },
  'ppt-to-pdf': {
    id: 'ppt-to-pdf',
    title: 'PowerPoint to PDF Converter',
    subtitle: 'Convert PowerPoint presentations (.pptx, .ppt) into crisp, presentation-ready vector PDF slide decks.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>`,
    color: '#d24726',
    accept: '.pptx,.ppt,application/vnd.openxmlformats-officedocument.presentationml.presentation',
    multiple: true,
    buttonText: 'Select Presentation(s)',
    dropText: 'or drop PPTX here',
    badge: 'Batch Supported'
  },
  'edit-metadata': {
    id: 'edit-metadata',
    title: 'Edit PDF Metadata & Adobe XMP',
    subtitle: 'Inspect and edit document properties, Title, Author, Subject, Keywords, and synchronize ISO 16684-1 Adobe XMP packet streams.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>`,
    color: '#6366f1',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'Adobe XMP & Info Dict'
  },
  pagelabels: {
    id: 'pagelabels',
    title: 'Multi-Section Page Labels',
    subtitle: 'Divide documents into sections with Roman, Arabic, or alphabetic numbering schemes embedded in the ISO 32000-1 /PageLabels catalog.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="16" y2="17"></line></svg>`,
    color: '#6366f1',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'ISO 32000-1 /PageLabels'
  },
  sanitize: {
    id: 'sanitize',
    title: 'Sanitize Document',
    subtitle: 'Remove sensitive hidden information, tracking metadata, embedded files, JavaScript actions, and private app data.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>`,
    color: '#059669',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF to Sanitize',
    dropText: 'or drop confidential PDF here',
    badge: 'Adobe Anti-Forensics & Privacy'
  },
  bookmarks: {
    id: 'bookmarks',
    title: 'Document Bookmarks & Outline',
    subtitle: 'Create, edit, nest, and color-code interactive navigation bookmark outlines in the ISO 32000-1 /Outlines hierarchy.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>`,
    color: '#6366f1',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'ISO 32000-1 /Outlines'
  },
  'header-footer': {
    id: 'header-footer',
    title: 'Header & Footer',
    subtitle: 'Stamp professional 6-zone dynamic headers and footers with page numbers, date macros, custom margins, and divider rules.',
    icon: `<svg width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>`,
    color: '#4338ca',
    accept: '.pdf,application/pdf',
    multiple: false,
    buttonText: 'Select PDF file',
    dropText: 'or drop PDF here',
    badge: 'Adobe 6-Zone Macros'
  }
};

WORKFLOW_TOOLS_CONFIG.protect = WORKFLOW_TOOLS_CONFIG.security;
WORKFLOW_TOOLS_CONFIG.metadata = WORKFLOW_TOOLS_CONFIG['edit-metadata'];
WORKFLOW_TOOLS_CONFIG['edit-pdf-metadata'] = WORKFLOW_TOOLS_CONFIG['edit-metadata'];
WORKFLOW_TOOLS_CONFIG['pdf-properties'] = WORKFLOW_TOOLS_CONFIG['edit-metadata'];
WORKFLOW_TOOLS_CONFIG['page-labels'] = WORKFLOW_TOOLS_CONFIG.pagelabels;
WORKFLOW_TOOLS_CONFIG['pdf-page-labels'] = WORKFLOW_TOOLS_CONFIG.pagelabels;
WORKFLOW_TOOLS_CONFIG['sanitize-pdf'] = WORKFLOW_TOOLS_CONFIG.sanitize;
WORKFLOW_TOOLS_CONFIG['clean-pdf'] = WORKFLOW_TOOLS_CONFIG.sanitize;
WORKFLOW_TOOLS_CONFIG['remove-hidden-info'] = WORKFLOW_TOOLS_CONFIG.sanitize;
WORKFLOW_TOOLS_CONFIG.outlines = WORKFLOW_TOOLS_CONFIG.bookmarks;
WORKFLOW_TOOLS_CONFIG['pdf-bookmarks'] = WORKFLOW_TOOLS_CONFIG.bookmarks;
WORKFLOW_TOOLS_CONFIG['edit-bookmarks'] = WORKFLOW_TOOLS_CONFIG.bookmarks;
WORKFLOW_TOOLS_CONFIG.header_footer = WORKFLOW_TOOLS_CONFIG['header-footer'];
WORKFLOW_TOOLS_CONFIG['add-header-footer'] = WORKFLOW_TOOLS_CONFIG['header-footer'];
WORKFLOW_TOOLS_CONFIG['headers-and-footers'] = WORKFLOW_TOOLS_CONFIG['header-footer'];
WORKFLOW_TOOLS_CONFIG['n-up'] = WORKFLOW_TOOLS_CONFIG.nup;
WORKFLOW_TOOLS_CONFIG['nup-pdf'] = WORKFLOW_TOOLS_CONFIG.nup;
WORKFLOW_TOOLS_CONFIG['n-up-pdf'] = WORKFLOW_TOOLS_CONFIG.nup;
WORKFLOW_TOOLS_CONFIG['resize-pdf'] = WORKFLOW_TOOLS_CONFIG.resize;
WORKFLOW_TOOLS_CONFIG['resize-margins'] = WORKFLOW_TOOLS_CONFIG.resize;
WORKFLOW_TOOLS_CONFIG['page-margins'] = WORKFLOW_TOOLS_CONFIG.resize;

export const CHAIN_TOOLS = [
  {
    id: 'compress',
    title: 'Compress PDF',
    desc: 'Reduce file size with smart stream optimization',
    color: '#059669',
    icon: `<svg width="20" height="20" fill="none" stroke="#059669" stroke-width="2" viewBox="0 0 24 24"><path d="M4 14h6m-6-4h6m4 8h6m-6-4h6M4 6h16M4 18h4"></path></svg>`
  },
  {
    id: 'security',
    title: 'Protect with Password',
    desc: 'Encrypt with military-grade AES-256 standard',
    color: '#dc2626',
    icon: `<svg width="20" height="20" fill="none" stroke="#dc2626" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`
  },
  {
    id: 'split',
    title: 'Split PDF Pages',
    desc: 'Extract individual pages or custom ranges',
    color: '#ea580c',
    icon: `<svg width="20" height="20" fill="none" stroke="#ea580c" stroke-width="2" viewBox="0 0 24 24"><path d="M16 3h5v5M8 3H3v5M12 22V2"></path></svg>`
  },
  {
    id: 'organize',
    title: 'Organize & Rotate',
    desc: 'Reorder, delete, duplicate, or rotate pages',
    color: '#30050d',
    icon: `<svg width="20" height="20" fill="none" stroke="#30050d" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>`
  },
  {
    id: 'to-image',
    title: 'PDF to JPG / PNG',
    desc: 'Export pages as high-resolution images',
    color: '#d97706',
    icon: `<svg width="20" height="20" fill="none" stroke="#d97706" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`
  },
  {
    id: 'watermark',
    title: 'Add Watermark',
    desc: 'Stamp copyright or confidentiality text',
    color: '#06b6d4',
    icon: `<svg width="20" height="20" fill="none" stroke="#06b6d4" stroke-width="2" viewBox="0 0 24 24"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path></svg>`
  },
  {
    id: 'bates',
    title: 'Bates Numbering',
    desc: 'Stamp sequential legal index numbers',
    color: '#475569',
    icon: `<svg width="20" height="20" fill="none" stroke="#475569" stroke-width="2" viewBox="0 0 24 24"><line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line></svg>`
  },
  {
    id: 'pdfa',
    title: 'PDF/A Preservation',
    desc: 'Convert to ISO standard archival format',
    color: '#30050d',
    icon: `<svg width="20" height="20" fill="none" stroke="#30050d" stroke-width="2" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><path d="M9 12l2 2 4-4"></path></svg>`
  },
  {
    id: 'repair',
    title: 'Repair Corrupt PDF',
    desc: 'Salvage unreadable documents and restore structure',
    color: '#ef4444',
    icon: `<svg width="20" height="20" fill="none" stroke="#ef4444" stroke-width="2" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg>`
  },
  {
    id: 'fill-forms',
    title: 'Fill & Sign Forms',
    desc: 'Fill interactive AcroForm fields & export data',
    color: '#2563eb',
    icon: `<svg width="20" height="20" fill="none" stroke="#2563eb" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M9 15h6"></path><path d="M9 11h6"></path><path d="M9 19h4"></path></svg>`
  }
];

