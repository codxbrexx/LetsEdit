# LetsEdit implementation and verification plan

## Baseline on 6 December 2026

LetsEdit uses Vite for the tool workflows and Studio, PDF.js for rendering and text extraction, and pdf-lib plus specialized modules for editing and output. Ordinary PDF tools use browser-side processing. The Node service runs explicit API requests, and account and integration features have separate service dependencies.

The first baseline passed 67 Node test files. The historic percentages in todo.md describe feature presence. Use the checks below to track verified behavior and fidelity. The initial Playwright run required loopback access and a local Chromium revision override. The landing route already directs users to a tool-specific upload page.

Repository references are [todo.md](todo.md), [bug.md](bug.md), [rea.md](rea.md), the [Sejda suite specification](LETSEDIT_FULL_SUITE_REVERSE_ENGINEERING.md), the [editor specification](LETSEDIT_CORE_EDITOR_SPECIFICATION.md), and the [authentication specification](LETSEDIT_AUTH_SPECIFICATION.md).

## Order of work

The current tool-by-tool work queue starts with the size-dependent compression fix and continues with individual output checks in [TOOL_VERIFICATION.md](TOOL_VERIFICATION.md).

| Order | Tool group | Behavior to verify | Status |
| --- | --- | --- | --- |
| 1 | Merge PDF, Alternate & Mix | Input order, image orientation, page rotation, document bookmarks, navigable contents, existing form fields and links | Merge rotation and multi-page contents implemented. Alternate & Mix accepts every file and exposes reverse order and pages per turn. Source outlines, interactive forms, and page links now have dedicated regressions. |
| 2 | Split by pages, size, bookmarks, text, and in half | Range and ZIP outputs, byte ceilings, bookmark destinations, embedded-font text, visible scan bounds, reading order | Size limits, embedded-font text splitting, unique names, bookmark depth and named destinations, and adjustable scan slicing implemented. Booklet ordering and automatic cover exclusions are implemented and covered by regressions. |
| 3 | Organize, Delete, Extract, Rotate, Crop, Resize, Flip, N-up | Reorder, duplication, per-page settings, mixed page sizes, rotated and cropped inputs, page mapping | Existing organize deletion and extract range tests. Organize duplication and scoped, cumulative rotation implemented in the browser and API. Complete the remaining geometry cases. |
| 4 | Protect, Unlock, Watermark, Flatten, Remove Annotations, Redact, Sanitize | Password interoperability, visible and searchable output, form appearances, permanent redaction, metadata and embedded content | Existing regression suites. Broaden fixture coverage. |
| 5 | Editor, Fill & Sign, Create Forms, Bookmarks, Page Labels, Header and Footer, Bates Numbering, Page Numbers, Rename, Edit Metadata | Preview and export fidelity, Unicode, editable structure, undo and redo, recovery | Existing Studio and utility workflows. Verify persistence and export across formats. |
| 6 | Compress, Deskew, Grayscale, OCR, Extract Images, Repair | Measured size and rendering quality, preserved vectors, scanned text accuracy, damaged fixtures, large-document performance | Existing engines. Real scans, additional OCR languages, and performance still need verification. |
| 7 | PDF to JPG, PNG, TIFF, Text, Word, Excel and PowerPoint. Images, HTML and Office files to PDF | File format conformance, orientation and DPI, selectable text, table and slide fidelity, Unicode fonts, image and font embedding | Reassess each format as a distinct workflow. |
| 8 | Sejda Workflows | Ordered task chaining, output hand-off, option persistence, failures and cancellation | Compare the public workflow against the existing batch and tool features. |
| 9 | PDF/A, Compare, Scan to PDF, signing requests and audit certificates | Independent PDF/A validation, visible diffs, mobile upload hand-off, signing state and certificate integrity | Code exists. Gather browser, file, and integration evidence. |
| 10 | Remaining iLovePDF features, followed by Smallpdf and Acrobat usability comparisons | Document the observed behavior of AI summarization, translation and Markdown export, then audit gaps in ordinary PDF tools and navigation | Public catalog inventory only. Start implementation after the Sejda pass. |

Public references for the scope above are [Sejda](https://www.sejda.com/), [Sejda Alternate & Mix](https://www.sejda.com/alternate-mix-pdf), [Sejda Split in Half](https://www.sejda.com/split-pdf-down-the-middle), [Sejda Split by Size](https://www.sejda.com/split-pdf-by-size), [Sejda Split by Bookmarks](https://www.sejda.com/split-pdf-by-outline), [iLovePDF](https://www.ilovepdf.com/), [Smallpdf](https://smallpdf.com/), and [Adobe Acrobat](https://www.adobe.com/in/acrobat/pdf-and-document-essentials.html). The repository contains prior Sejda captures under reference/. The Codex session lacked an REA MCP connection. The pinned REA 6.7.0 CLI captured the Alternate & Mix upload page in an isolated Chromium profile. Evidence `ev_87f20271197b3882afe6c62f4964921a1ea061d4d122ab75f424164f15a6b799` confirms that the public page describes two or more inputs, reversing a file, and selecting a different number of pages per turn. A separate successful bookmark capture, `ev_dc6b97bad29b52d2c644da91bbb0aadfc4f0e1765548678cead384245faa6139`, recorded the dedicated bookmark-splitting page and its level, title filter, and extra-page controls in the DOM. Neither scenario uploaded a PDF. The older local Sejda artifacts were also inventoried, but the static-analysis worker did not produce a complete analysis.

## Verification for each tool

1. Open the tool from its normal entry point, select a real file, configure the operation, process it, and download the result.
2. Reopen the output and inspect the format, page order, geometry, text, or structured data relevant to the operation. Use a small fixture, a representative real document, and the input that exposed the defect.
3. Check invalid inputs and partial failures. For server-backed features, exercise the real request contract and verify that success requires a usable result.
4. Record the fixtures and checks in bug.md. Keep any gap open until its output has been independently checked.
5. After basic correctness, measure processing time and memory for representative large files. Track browser startup and worker costs separately from tool execution.

## Account and deployment verification

Verify email registration, login, logout and session expiry against the configured backend and Firebase deployments. Check Google OAuth and Turnstile against configured services. Reconcile the specification with the repository’s simulated verification branches before recording production readiness. Keep this workstream tracked separately because these checks require deployed provider configuration.
