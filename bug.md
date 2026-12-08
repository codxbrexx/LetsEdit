# Bug Tracking & QA Audit Ledger

This document tracks all defects, UI/UX issues, regression anomalies, and performance bottlenecks identified during Playwright end-to-end browser testing and manual audits.

---

## Issue Status Summary
- **Open Issues:** 1 (see "Known Limitations")
- **Resolved Issues:** 38
- **Unit Tests:** 562 / 562 Passing (100%)
- **Playwright E2E Tests:** 209 passed, 1 flaky, 42 skipped across Desktop Chromium & Mobile Chrome (desktop-only specs skip on the phone profile). The flaky one is `auth-flow` "wrong password": its alert is checked before the message text arrives under parallel load, and it passes on its own (6/6).

---

## Resolved Defect Log

### BUG-001: Hardcoded Mock Account Fallback in Firebase Auth
- **Status:** RESOLVED
- **Root Cause:** `FirebaseAuthService.signInWithGoogle()` defaulted to a hardcoded `alex.morgan@gmail.com` mock user if popup closed or configuration was absent.
- **Resolution:**
  - Removed mock account generation completely from browser client code.
  - Configured live Firebase credentials for `lets-edit-inc` project (`1:285657458145:web:2fe8f13287f73e3ac35ea0`).
  - Added authentic `signInWithPopup(this.auth, GoogleAuthProvider)` with profile/email scopes and specific error handling (`popup-closed`, `popup-blocked`, `unauthorized-domain`).

### BUG-002: Studio Empty State Upload Had Test Sample Contract Row
- **Status:** RESOLVED
- **Root Cause:** `src/core/canvas/empty-state.js` contained "Want to test first? Load sample contract" button row and sample generator handlers.
- **Resolution:**
  - Completely removed sample contract and test buttons from the Studio empty state.
  - Redesigned into clean Adobe Acrobat / Landing page style uploader with 2px dashed border, glowing document badge, "Select PDF file" primary button, "Blank Page" secondary action, and in-browser privacy pills.

### BUG-003: /login Route Rendered "Guest User" Account Dashboard
- **Status:** RESOLVED
- **Root Cause:** `AccountPage` subscribed to `store.subscribe('user-changed')` and called `this.render()` whenever `show-account` class was active, even when user was `null`, falling back to guest user account profile.
- **Resolution:** Updated subscriber to check if `user` is non-null before rendering account settings, and render `this.renderFullPageAuth()` when unauthenticated.

### BUG-004: Landing Header "Log in" Button Navigated Away Instead of Opening Auth Modal
- **Status:** RESOLVED
- **Root Cause:** `#btn-landing-auth` click handler was calling `router.navigate('/login')` instead of opening the popup `#auth-modal`.
- **Resolution:** Updated click handler in `landing-page.js` to call `authModal.open('login')` for seamless modal overlay authentication.

### BUG-005: CI Pipeline Test Failures in Node 20 Runner Due to Missing ES2024 Iterator Global
- **Status:** RESOLVED
- **Root Cause:** Modern `pdfjs-dist` (v4.4+) executes top-level code `if (typeof Iterator.prototype.join !== "function")` which throws `ReferenceError: Iterator is not defined` in Node 20 (standardized in ES2024 / Node 22+). This caused 5 test suites (`compare-diff`, `ocr-engine`, `pdf-export`, `router`, and `search-replace`) to crash in GitHub Actions CI.
- **Resolution:**
  - Created `tests/setup.js` with ECMAScript `Iterator` global polyfill.
  - Added `--import ./tests/setup.js` to `npm test` script in `package.json`.
  - Upgraded GitHub Actions runners in `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` to Node.js 22 (Active LTS).
  - Fixed `projectId` to `lets-edit-inc` and added Cloudflare Turnstile environment secret mapping in `deploy.yml`.

### BUG-006: Protect PDF produced a corrupt file (fake encryption)
- **Status:** RESOLVED
- **Root Cause:** `applyPdfEncryption` only added an `/Encrypt` dictionary. No string or stream was encrypted and keys were derived from a made-up document ID, so every reader rejected the file even with the right password, while the UI claimed "AES-256".
- **Resolution:** New `src/core/pdf-security.js`: real AES-256 (V5/R6, ISO 32000-2) via WebCrypto with user + owner passwords and permissions (a random owner secret is used when none is given so print/copy limits are enforced). Verified against Poppler and Ghostscript (`algorithm:AES-256`, correct password opens, wrong/no password rejected).

### BUG-007: Unlock PDF ignored the password and returned garbage for real protected files
- **Status:** RESOLVED
- **Root Cause:** `unlockPdf` copied pages of a still-encrypted document without decrypting anything.
- **Resolution:** Real decryption for RC4-40, RC4-128, AES-128 and AES-256 (R5/R6), user *or* owner password, including files whose objects live in encrypted `/ObjStm` streams. Wrong passwords raise `PdfPasswordError`. Regression fixtures made by pypdf and Ghostscript live in `tests/fixtures/encrypted/`.

### BUG-008: Uploading a locked PDF to any other tool failed silently
- **Status:** RESOLVED
- **Resolution:** Sejda-style "This PDF is password protected" prompt on upload (`password-prompt-modal.js`): inline error on a wrong password, Escape/"Skip this file" to cancel. Unlocking an unprotected file now says so.

### BUG-009: Compress PDF downloaded a 9-byte file and never actually compressed
- **Status:** RESOLVED
- **Root Cause:** The executor read `res.compressedBytes` (engine returned `res.bytes`) and passed a level string where an options object was expected; the engine itself was only a pdf-lib re-save.
- **Resolution:** New `compress-ops.js`: JPEG re-encode / downscale per level (Less / Recommended / Extreme), Flate for raw streams, orphan-object GC, object streams, optional metadata strip; never larger than the input; clear message when already optimal. 716 KB image PDF -> 137 KB in the browser.

### BUG-010: PDF -> JPG/PNG crashed (`doc.destroy is not a function`) and re-parsed the PDF for every page
- **Status:** RESOLVED
- **Resolution:** Shared `releasePdfDoc()` helper (pdf.js 6 exposes `destroy` on the loading task); the document is opened once for all pages. The same bad `pdfDoc.destroy()` calls in the uploader / deskew auto-detect / crop auto-margins were silently aborting those features and are fixed.

### BUG-011: PDF/A conversion threw `instance is not defined`
- **Status:** RESOLVED (`manager.pdfaProfile`).

### BUG-012: Header & Footer success screen had no Download button
- **Status:** RESOLVED
- **Root Cause:** Default macros like `<<Page>>` were injected as raw HTML and swallowed the rest of the page.
- **Resolution:** `escapeHtml` applied to those cells, to file names on the success screen and in the workspace file cards.

### BUG-013: Studio Text tool did nothing when clicking the page
- **Status:** RESOLVED
- **Root Cause:** The handler runs on `mousedown` without `preventDefault()`, so the browser's focus shift blurred the new input immediately and the blur handler discarded it.
- **Resolution:** `preventDefault()` + focus re-assert; `commit` is idempotent (also fixes an `Element.remove` page error) and Escape now truly cancels instead of saving.

### BUG-014: Highlighter exported as a thin grey line
- **Status:** RESOLVED
- **Root Cause:** It inherited the pen colour (default black) and 3 px width; export drew many separate translucent segments.
- **Resolution:** Dedicated yellow colour / 16 px width state, wired to the highlight panel and toolbar; export draws one smooth round-capped path with Multiply blend so text stays crisp.

### BUG-015: "Black Redaction" mode exported a white box
- **Status:** RESOLVED
- **Root Cause:** The radio overwrote the shared text colour (`activeColor`) and nothing set `isBlackout`.
- **Resolution:** Dedicated `activeRedactMode`; boxes carry `isBlackout`; on-screen and export match. (Underlying text was already being purged in both modes.)

### BUG-016: Studio layout defects
- **Status:** RESOLVED
- Floating "Apply changes" covered the page/zoom bar (desktop) and the mobile "lift" rule keyed on a body class nothing ever set.
- Tool row clipped on both sides at >=1440 px (`justify-content: center` + overflow) and Find was unreachable; navbar pushed "Log in" off-screen with long file names; navbar labels wrapped onto two lines.
- **Fit to Width / Fit Page** were no-ops (looked up a non-existent `#viewport`); pages opened at 120% on phones with half the page cut off - now fitted to the screen.

### BUG-017: Images -> PDF quick action produced an empty PDF; Sanitize / Flatten dropped the open document
- **Status:** RESOLVED
- **Resolution:** Images are passed as `{name, bytes}` items with a clear error if none are readable; the filename pill now follows every `document-loaded`; Sanitize/Flatten hand the open document (edits applied) to the tool instead of an empty upload screen.

### BUG-018: Any character outside WinAnsi crashed conversions
- **Status:** RESOLVED
- **Root Cause:** pdf-lib standard fonts throw `WinAnsi cannot encode "✓"` - one symbol aborted HTML/Word/Excel/PPT->PDF, watermarks, numbering, headers, Bates and typed text.
- **Resolution:** `safe-text.js` patches `PDFFont` once: keeps supported characters untouched, strips accents (Ł->L), maps symbols (✓->v, ->->), else `?`.

### BUG-019: Find & Replace never worked
- **Status:** RESOLVED
- **Root Cause:** The panel called the *async* `search()` without awaiting it and read the result immediately (always "0 matches"), passed the wrong arguments to `replaceAll` (replacement would have been `undefined`), and the single **Replace** button was never wired.
- **Resolution:** Debounced async search with "n of N", Enter / Shift+Enter navigation, Match case, working Replace and Replace All. Match boxes are measured with the real font, the replaced word keeps its font/size/baseline, and the removed glyphs are padded so the rest of the line does not shift. A partial replace no longer wipes the whole text operation it sits in.

### BUG-020: Typed / edited text exported ~19% larger than it looked (and in the wrong place)
- **Status:** RESOLVED
- **Root Cause:** Annotation font size was stored as raw screen pixels (zoom included) but exported against a 600px-wide page.
- **Resolution:** Font size is stored in PDF points and drawn on screen as `pt x zoom`; `y` is the line top with baseline `y + 0.95 x size`, the same rule on screen and in the export. Editing existing text now reproduces the original glyph size and position exactly (verified: x=60.0, y=44.8, height 22.20 before and after).

### BUG-021: Duplicated / inserted pages exported blank, undo of page operations left the view stale
- **Status:** RESOLVED
- **Root Cause:** Two diverging paths: the quick-action buttons rewrote the PDF bytes (shifting every later page number) while the sidebar only touched the store, which never recorded which original page a duplicate came from. The sidebar also ignored duplicate/undo/redo events.
- **Resolution:** A page-source model in the store (`pageSources`: logical page -> original page, `0` = blank) used by the viewer, thumbnails, search and export. Undo/redo rebuild the view when page structure changed. Sidebar "Merge PDF" now adds pages to the open document (applying existing edits first) instead of navigating away.

### BUG-022: "Restore session" applied your edits to a fabricated sample PDF; every store event serialised all annotations to localStorage
- **Status:** RESOLVED
- **Resolution:** Real recovery: the actual document and session are kept in IndexedDB (debounced, this device only), restored through a banner that appears only in the Studio, cleared after a successful download or Discard, plus a "leave site?" warning while there are unsaved edits. Removed the synchronous per-event JSON serialisation (it copied embedded images on every zoom and tool change).

### BUG-023: Form fields and notes could not be typed into; fields were invisible
- **Status:** RESOLVED
- **Root Cause:** Every keystroke updated the store, which rebuilt the input and dropped focus (only the first character survived). Notes started with the placeholder as real text. Fields had no visible border or fill. Multiple radios in one group and the dropdown font size broke the export.
- **Resolution:** An inline update path (no rebuild, one undo step per typing burst), notes start empty and focused, fields get a light-blue fill/border, one PDF radio group per group name, sensible field font sizes.

### BUG-024: Links used a blocking `prompt()`, could not be edited, and accepted unsafe URLs
- **Status:** RESOLVED
- **Resolution:** Inline link popover (web address or page number, validated; `javascript:`, `data:`, `file:` etc. rejected), used for new links, the quick-action buttons (which always targeted page 1) and double-click to edit/remove an existing link.

### BUG-025: Shapes, lines, arrows, drawings and highlights were not real objects
- **Status:** RESOLVED
- **Root Cause:** They were painted on a canvas with no hit-testable element: no select, move, resize, recolour or delete. Lines could only point top-left to bottom-right, horizontal/vertical lines could not be drawn, the properties panel wrote keys the renderer never read, undo of a move was a no-op (the gizmo mutated the annotation before the snapshot), and any click inside the panel deselected the object.
- **Resolution:** Vector objects are SVG elements (stroke-accurate selection; an unfilled box never blocks text beneath it), lines/arrows follow the drag direction and can be straight, live resize, commit-only gizmo (one correct undo step), pointer events (touch/pen), Shift = proportional, Ctrl+D duplicate, arrow-key nudge, a working colour/thickness/fill/opacity panel with one undo step per adjustment, and clicks in the panel no longer deselect.

### BUG-026: Highlighter could not mark text precisely
- **Status:** RESOLVED
- **Resolution:** Smart text markup: dragging snaps to the words under the stroke (Highlight / Underline / Strikeout, multi-line), exported as genuine PDF `/Highlight`, `/Underline`, `/StrikeOut` annotations with QuadPoints and appearance streams (verified in Ghostscript and Poppler). Drag over empty space still draws freehand. Existing markup does not steal the pointer while a drawing tool is active.

### BUG-027: Notifications and rendering efficiency
- **Status:** RESOLVED
- Toasts: plain text (no HTML injection), de-duplicated with a counter, capped at 3, ARIA live region, placed below the Studio toolbars instead of over the Apply button.
- Thumbnails render lazily (150-page file: first page 1.4s -> 0.8s, initial thumbnail renders 150 -> 2). Undo snapshots share image data instead of JSON-copying it (5 x 4MB images: 535ms -> ~0ms per action and no 30 x duplicated copies in memory).
- A race that appended pages twice when two document loads overlapped is fixed.

### BUG-028: Stored-XSS / injection through externally supplied text
- **Status:** RESOLVED
- Recipient names and colours on the signing page (set by the *sender*), cloud-drive file names, user names, export file name attribute, image names and a few messages are now escaped.

### BUG-029: pdf.js detached the caller's buffer (PDF -> JPG with a page range failed)
- **Status:** RESOLVED
- `getDocument()` transfers typed arrays to its worker; call sites in image export, compare, OCR and the signing page now pass a private copy (`ownedBytes`).

### BUG-030: Dead / misleading options
- **Status:** RESOLVED
- Word -> PDF A4 / US Letter buttons had no handler and the engine ignored `pageSize` (now both work; also Legal/A3/A5 in the engine). Scan "Auto-enhance document contrast" did nothing (now a real auto-levels pass). Watermark image mode with no image crashed with a `null` error (clear message now). Metadata "1-Click Privacy Strip" used a blocking `confirm()` and its flag was never cleared.

### BUG-031: Missing Studio plumbing
- **Status:** RESOLVED
- Fit-to-width / fit-page looked up a non-existent element; pages open fitted on phones; toolbar and navbar fit from 900px to 1920px (long file names included); floating Apply no longer overlaps the page bar.

### BUG-032: Redaction left the text in real-world PDFs (security)
- **Status:** RESOLVED
- Both the Redact tool and Studio "Black Redaction (Permanent purge)" searched raw content-stream strings, which cannot see text in embedded CID/Identity-H fonts (Word, Chrome, InDesign, LibreOffice output). They reported success, and on these files `isForensicallyClean: true`, while `pdftotext` still read every redacted word. Now `redact-locate.js` finds matches by position from pdf.js text, and `redact-visual.js` re-renders each affected page with the boxes burned in and builds a fresh file. The redacted words are absent from extracted text and from the raw bytes. Pages without matches keep selectable text. No match now gives an error instead of a fake success. The Studio export flattens pages that carry a black box and says so in a toast.
- Keyword lists split on every comma, so the panel's own example `$500,000` became `$500` + `000`, which would have redacted every "000". Commas now separate terms only when followed by a space.

### BUG-033: PDF to Text / Rename produced garbage on real PDFs
- **Status:** RESOLVED
- `extractDocumentText(bytes)` used a regex content-stream reader for real-world files (CID fonts came out as `4 X D U W H U O \`). It also preferred whatever document was open in the Studio over the bytes it was given. It now goes through pdf.js (`text-extract.js`), rebuilds lines in reading order, expands ligatures, and always reads the bytes passed in. Rename picks the largest heading on page 1 ("Quarterly_Financial_Report.pdf"), and the executor uses the name shown in the field.

### BUG-034: Extract Pages did nothing
- **Status:** RESOLVED
- The tool had no options and fell through to a branch that returned the file unchanged. It now has a range field, quick picks (odd/even/first/last/invert/clear), a clickable page grid, live validation, and a real `extractPages` engine op.

### BUG-035: Page ranges silently fell back to "all pages"
- **Status:** RESOLVED
- Ten tools had their own range parsers. Several stamped every page on a typo (`99` → all pages), `5-` and `3-1` produced nothing, and PDF→JPG turned an invalid page into page 1. A single strict parser (`utils/page-range.js`: `5-`, `-3`, `last`, `2-last`, odd/even, reversed ranges) now throws readable errors. Split shows "N files will be created" or the error live and disables the button.

### BUG-036: Option handlers called a method that did not exist
- **Status:** RESOLVED
- About 40 handlers called `manager.renderOptions()` / `renderOptionsPanel()`, which were never defined. Page Labels add/remove/sample, the Redact scan button, Metadata and Flatten threw. Header & Footer presets, Resize presets, N-up tiles, Watermark, Outline and Sanitize silently did nothing on screen. Both are now implemented: they re-render the workspace and keep scroll and focus.

### BUG-037: Header & Footer preview broke the page and stamped CONFIDENTIAL by default
- **Status:** RESOLVED
- The preview injected raw `<<Title>>` and the user's own zone text into HTML. The browser parsed it as a tag, so the options sidebar vanished, and the user text was an injection hole. The preview now shows the real resolved text, escaped. Defaults were Title/Date/FileName/"CONFIDENTIAL" with skip-first on; they are now a single "Page X of Y" footer. All zones empty gives a clear message.

### BUG-038: Smaller tool defects found by checking real output
- **Status:** RESOLVED
- Remove Annotations deleted every `/Annots` array, including hyperlinks and form-field widgets. It now removes only the ticked groups (markup, notes, drawings, stamps; links optional), drops orphaned popups, and always keeps widgets.
- N-up: the panel sends `orientation: 'auto'`, which the engine did not resolve, so 2-up made portrait sheets with tiny pages.
- Organize, Merge and other file cards: the × delete button was covered by the thumbnail (its transform creates a stacking context), so it could not be clicked.
- Alternate & Mix reversed Document B by default. Reversing is now opt-in, for duplex scans.

### How the tool options were audited
Round 3 added semantic checks: each tool runs a realistic scenario on a 6-page document with a unique mark per page and on a Chrome-generated PDF with embedded CID fonts. The output is then inspected with pdftotext / pdfinfo / pdfimages and pixel comparison. Two throw-away harnesses drive every option control of all 46 workflow tools in a real browser: one changes each control and compares a fingerprint of the output (page geometry, text, rendered pages, document info, outline/labels, ZIP/office parts) to a baseline; the other reports controls that change nothing at all. Triage found the issues above; the remaining "no effect" hits are controls that re-select the default value or act only on content the test file lacks.

## Known Limitations
- **Non-Latin scripts (CJK, Arabic, emoji) in generated PDFs** render as `?` because the standard PDF fonts cannot draw them. Embedding a Unicode font (fontkit + a bundled Noto subset) is the planned follow-up.
- Smart text markup needs selectable text: on a scanned page run OCR first (otherwise the highlighter falls back to a freehand stroke).
- Moving a shape/markup over a different page is not supported (objects belong to one page).
- Redacted pages are flattened to images (200 dpi) so nothing under the boxes survives. Text on those pages is no longer selectable; run OCR afterwards if needed. Matches that wrap across two lines are not found as one phrase.
- Editing existing text in a CID-font PDF covers the old text visually, but the original glyphs can remain in the text layer.
- OCR loads Tesseract from a CDN at runtime, so it needs a network connection the first time.

## Test hooks
- In dev builds only (`import.meta.env.DEV`), the editor state is exposed as `window.__store` for e2e assertions; it is absent from production bundles.

---

## Playwright End-to-End Test Suite Verification
- `e2e/landing-hero.spec.js`: 6/6 tests passing (Display-height hero, exploration scroll cue, #232323 dark mode theme).
- `e2e/auth-flow.spec.js`: 6/6 tests passing (Google Auth button present, Microsoft Auth removed, /login & /signup Google Auth).
- `e2e/studio-upload.spec.js`: 4/4 tests passing (Adobe Acrobat uploader, no test buttons, blank page editable canvas).
- `e2e/tools-and-legal.spec.js`: 8/8 tests passing (Privacy policy, Terms of service, Security whitepaper, /merge_pdf workflow).
- `e2e/studio-tools.spec.js`: 25 desktop tests (text/draw/highlight/shape/note/redact, links, forms/notes typing, Find & Replace, WYSIWYG text, object manipulation, smart markup + PDF annotations, page operations, toasts, undo/redo, export, Images->PDF, Sanitize hand-off).
- `e2e/studio-recovery.spec.js`: 4 tests (restore / discard / clear-after-download / unsaved warning).
- `e2e/studio-layout.spec.js`: 12 tests (navbar/toolbar at 1100-1920 px, Fit buttons, phone fit, bar overlap).
- `e2e/workflow-extra.spec.js`: 15 tests (extract/split ranges, real-world PDF text + rename + redaction, keyword lists, remove annotations, N-up orientation, organize delete, alternate & mix order, header & footer defaults/presets).
- `e2e/studio-redaction.spec.js`: Studio black redaction removes text from a CID-font PDF.
- `e2e/workflow-tools.spec.js`: 18 tests that check real output (compress shrinks, AES-256 protect/unlock round trip, locked-file prompt, rotate/merge/ZIP outputs, Unicode HTML).

## Verification pass on 6 December 2026

The original Node baseline passed all 67 test files. Historical status above remains useful for tracing prior changes. The current parity audit is tracked in [plan.md](plan.md).

| Issue | Reproduction and resolution | Status |
| --- | --- | --- |
| BUG-039 | Select three PDFs in Alternate & Mix and download the result. The executor previously used only the first two. The workspace and shared engine now use every file, with per-file page direction, pages per turn, and rotation. The API uses the same engine. | Engine and API regression passed. |
| BUG-040 | Split a rotated, offset, cropped scan. The older cut used the unrotated MediaBox with origin zero and left the physical sheet size unchanged. The engine now splits the visible area in reading order and updates page boundaries. The workflow adds a position slider, excluded ranges, and a right-to-left option. | Engine and API regression passed. |
| BUG-041 | Request a size below what a single page requires, or split a long document under a generous limit. The engine previously emitted oversize files and rebuilt the trial PDF after every page. It now checks the serialized byte limit, reports an unfit page, and searches the range in larger steps. The workspace accepts KB and MB. | Engine and API regression passed. |
| BUG-042 | Rotate a file card before merging, or generate a contents section for more than 26 files. The engine now applies the rotation, paginates contents, and preserves Unicode in outline bookmark titles. | Engine regression passed with 28 inputs and bookmark destination assertions. |
| BUG-043 | Split a PDF with subset-embedded CID fonts, or choose a filename pattern that repeats. Split by Text now uses PDF.js for decoding and emits unique, sanitized names. The Node runtime uses PDF.js's legacy build and passes it an owned Uint8Array. | Engine and API regressions passed on the real-world PDF fixture and repeated output names. |

### Open findings

- **BUG-044** The backend authentication implementation still contains simulated verification and account-creation branches. The authentication specification also lists a fixed 2FA code and simulated Turnstile fallback under production behavior. Production verification is open pending reconciliation and configured provider tests.
- **BUG-045** Merge generates one bookmark per input. Inheriting the source outline and verifying preservation of interactive forms and cross-page links remain open.
- **BUG-046** Split in Half supports manual exclusions, configurable position, and reading order. Sejda’s automatic exclusion and booklet re-pagination options remain open.

| Issue | Reproduction and resolution | Status |
| --- | --- | --- |
| BUG-047 | A valid nested bookmark points to a named destination. Split by Bookmarks previously read only top-level raw dictionaries. The workspace and API now resolve explicit and named destinations through PDF.js and support depth, title matching, and an optional extra page. | Engine and API regression passed. |
| BUG-048 | Organize lacked page duplication. The workspace and API now duplicate and rotate each copy independently. | Engine and API regression passed. |
| BUG-049 | Equivalent page groups such as `1, first` collided in the ZIP. The engine now emits distinct filenames and rejects groups that contain no pages. The workspace blocks an empty custom range and keeps each split mode directly reachable by URL. | Engine regression passed. |

### Current verification

- All 67 Node test files passed. The focused merge and split suite passed all 19 tests covering tool behavior and API contracts.
- The production build completed, including sitemap generation and static prerendering. The build continues to report large browser chunks.
- The browser suite recorded 221 passes, 42 skips, and one Studio recovery timeout. The recovery test passed on a serial rerun and three concurrent repeats. The Studio text and redaction checks also passed on a serial rerun. The timing issue remains open as **BUG-050**.
- The updated merge, alternate mix, split in half, split by size, split by bookmarks, and organize download tests passed on desktop and mobile Chromium.
- Live requests to `/api/merge/alternate`, `/api/split/in-half`, `/api/split/by-size`, and `/api/organize/pages` returned PDFs that passed `qpdf --check`.
- With a generated 150-page text PDF and a 1 MB limit, Split by Size took a median of 2,203 ms before the change and 95 ms after it, over three local runs per version. Both outputs contained 150 pages in a 28,844-byte PDF. This measures a single fixture where the entire output fits in one part.

**BUG-051 — Rotate PDF preview and export diverged.** Turning a file twice displayed 180° in the preview, while the export used only the last click and rotated by 90°. The browser now uses each file’s accumulated rotation and accepts a page range. The existing backend route uses the same engine and accepts an explicit zero-degree adjustment.

**BUG-052 — Intermittent mobile upload timeout.** The parallel browser recheck passed 15 of 16 cases. The mobile scan-splitting case timed out before the workspace opened and passed in isolation. The full suite had also passed that case. The cause of the intermittent upload stall remains open.

Both rotation tests passed on desktop and mobile Chromium. The final Node test run and production build passed after the rotation change.

## Compression and tool verification on 9 December 2026

- **BUG-051** The compression presets exposed the same strength for every input, Studio’s “Low” option selected the strongest legacy mode, and the API re-saved PDFs through a separate implementation. The browser and Studio now use a file-size-per-page slider with lossless strength 0, the engine clamps every request, and the API uses the same lossless structure pass. The optimizer returns the original when its candidate fails to save bytes.
- **BUG-052** Equal source names could overwrite an earlier output in a batch ZIP. Each successful result now gets a distinct name, and the download is offered after at least one result completes.
- **BUG-053** OCR recognized every word on an image-only English fixture, but Poppler’s default extraction interleaved words from different lines. Layout-mode extraction showed the expected lines. Fix and verify the text layer’s reading order.
- **BUG-054** Grayscale rendered the photo fixture in gray while its embedded JPEG remained byte-for-byte identical to the RGB input. Verify actual image conversion and consistency across renderers and extractors.
- **BUG-055** Two Studio interaction tests and one mobile documentation test timed out in the parallel browser run and passed serially. Capture a repeatable failure before editing their timing behavior.
- Track individual tool evidence and the next verification steps in [TOOL_VERIFICATION.md](TOOL_VERIFICATION.md).

### Swarm integration

- **BUG-045 and BUG-046 resolved.** Merge preserves source outline hierarchy, interactive forms, and internal links. Split in Half supports automatic cover exclusion and booklet repagination.
- **BUG-053 and BUG-054 resolved.** The browser OCR fixture exported readable text in reading order. The grayscale browser fixture exported genuine one-component JPEG data.
