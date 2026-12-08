# LetsEdit tool verification and work order

**Audit date** 9 December 2026

## 1. Compress PDF

The browser tool and Studio use a strength slider. Strength 0 keeps embedded image bytes intact and optimizes PDF structure. The maximum is calculated for each PDF using its input size divided by its page count. The shared engine recalculates the limit from the parsed PDF before it processes the file, including each member of a batch.

| Input size per page | Maximum strength |
| --- | ---: |
| Under 96 KiB | 0 |
| 96 to under 256 KiB | 50 |
| 256 to under 512 KiB | 70 |
| 512 KiB to under 1 MiB | 85 |
| 1 MiB and up | 100 |

These thresholds are conservative starting values. File size per page is a proxy for image density. The engine keeps embedded images below 16 KiB or 40,000 pixels, skips images with masks or custom decoding, and limits downsampling to at least two-thirds of the original longest edge. At the maximum strength, the JPEG encoder quality is 0.66. The result screen reports measured savings, and the engine returns the original when it cannot produce smaller bytes. A detected digital signature byte range also keeps the original. Use strength 0 when exact image preservation is required.

The Node API uses the same structural optimizer with effective strength 0 because JPEG encoding uses browser canvas. API verification covers output size, readable pages, and preserved metadata. Studio includes current edits when preparing a compressed download. Its in-place replacement is available for an unedited document.

**Remaining compression checks** Compare small-print and photographic scans at the supported caps, confirm preservation of image masks and signatures across third-party producers, and measure memory and throughput on long scans. Add placement-aware DPI controls and a preview comparison to the queue from the suite specification. Target output bytes vary with each document’s contents.

## How to work through this list

1. Reproduce through the tool’s upload or Studio entry point. Record the fixture, selected options, and visible result.
2. Download and reopen the output. Verify the property listed in the last column, then exercise a bad input and the relevant retry or batch behavior.
3. Record failures in [bug.md](bug.md). After each fix, run its focused engine and API tests where applicable, the browser flow, and an independent output check.
4. Complete the Sejda workflow gaps first. Continue with the iLovePDF feature inventory, then use Smallpdf and Acrobat as usability references. The existing [implementation plan](plan.md) and [suite specification](LETSEDIT_FULL_SUITE_REVERSE_ENGINEERING.md) record the reference scope.

## Standalone tools

The browser pass opens the registered tool routes, uploads representative fixtures or uses a tool’s built-in sample, then downloads the result. PDFs were reopened with Poppler or pdf-lib. ZIP and Office outputs were opened as archives. The **Next check** column tracks behavior and fidelity beyond the basic download.

| Order | Tool | Evidence from this pass | Next check |
| ---: | --- | --- | --- |
| 1 | Compress PDF | A two-page image fixture shrank from 257,946 to 79,257 bytes (69%). Poppler extracted identical text and reported the same 1,000 × 700 image dimensions. Both original and compressed pages were visually compared. The zero-strength download kept the exact embedded JPEG. A batch with identical source names reopened as two valid PDFs under distinct ZIP entries. | Validate small print, image masks, and throughput on high-resolution scans. |
| 2 | OCR PDF | BUG-053 fixed. Browser export of the image-only scan retained the text in line order. The regression suite checks default and layout-mode Poppler extraction and Unicode mapping. | Verify multilingual scans and complex layouts. |
| 3 | Grayscale PDF | BUG-054 fixed. Poppler reported a one-component grayscale JPEG in the browser export. Regression checks cover nested resources, masks, and selected-page isolation. | Check more third-party viewers and larger scans. |
| 4 | Deskew PDF | A synthetic skewed PDF reopened as three pages after processing. | Select automatic deskew and measure the angle before and after. |
| 5 | Repair PDF | The built-in damaged fixture reopened as a two-page PDF. | Verify content recovered from damaged cross-reference tables and report unrecoverable pages. |
| 6 | Extract Images | The photo fixture produced an archive with two entries. | Check exact contents, deduplication across pages, and mask handling. |
| 7 | Merge PDF | BUG-045 fixed. Regression fixtures verify inherited outline hierarchy, editable AcroForms, and remapped page links. The browser merge and rotation checks passed. | Open merged form and link fixtures in additional viewers. |
| 8 | Alternate & Mix | Two PDFs reopened as six pages. Browser coverage checks per-file turns and reverse order. | Check a file ending mid-turn and rotated pages with mixed sizes. |
| 9 | Split by Pages | The range 1–2 produced a readable two-page PDF. Browser coverage checks invalid ranges. | Check multiple groups, all-pages ZIP, and overlapping groups. |
| 10 | Split by Size | A 10 KB request produced one readable three-page file. Browser and Node coverage also check the byte ceiling. | Check near-limit files and pages that cannot fit individually. |
| 11 | Split by Bookmarks | The outline fixture produced four readable split PDFs. Browser coverage checks chapter filtering. | Check link destinations, nested outline levels, and one extra page at section boundaries. |
| 12 | Split by Text | The direct route produced a ZIP with three readable PDFs from three matching pages. Node coverage includes embedded-font text and unique output names. | Check matches interspersed with nonmatching pages in the browser. |
| 13 | Split in Half | BUG-046 fixed. Regression fixtures cover automatic cover exclusion, booklet page order, and API options. The rotated-crop browser regression passed. | Check booklet order against additional physical scan layouts. |
| 14 | Organize PDF | The three-page export reopened. Browser coverage checks duplication and independent rotation. | Verify reorder with mixed page sizes, links, and form widgets. |
| 15 | Delete Pages | Covered through the Organize interface’s delete action and the saved output. | Check the direct delete alias and attempts to remove every page. |
| 16 | Extract Pages | Selecting page 2 returned one readable page. Browser coverage checks source order and range errors. | Verify outlines and forms in extracted subsets. |
| 17 | Rotate PDF | The browser exported scoped cumulative rotation. | Check preservation of annotation positions on rotated pages. |
| 18 | Crop PDF | The 24 pt trim preset produced a readable three-page PDF. | Inspect CropBox coordinates and automatic crop on rotated scans. |
| 19 | Resize PDF | The built-in sample produced a readable four-page PDF. | Verify MediaBox dimensions and content placement for mixed sizes. |
| 20 | Flip PDF | The default flip produced a readable three-page PDF. | Verify both axes using an asymmetric page with annotations. |
| 21 | N-up PDF | The sample yielded four sheets. Browser coverage verifies the landscape layout for 2-up. | Check placement, borders, and gutter spacing for each layout. |
| 22 | Protect PDF | Poppler opened the output with the chosen password. Browser coverage verifies AES-256 and an unlock round trip. | Confirm permissions in independent viewers. |
| 23 | Unlock PDF | The AES-256 fixture reopened as four pages. Browser coverage rejects an incorrect password. | Check the remaining encryption variants through the browser. |
| 24 | Watermark PDF | The built-in sample produced four pages. Browser coverage checks missing image validation. | Verify text and image placement, opacity, and selected ranges. |
| 25 | Remove Annotations | The annotated fixture reopened after removal. Browser coverage checks that links and form fields remain by default. | Verify every removal category independently. |
| 26 | Redact PDF | A keyword redaction produced a readable three-page output. Browser coverage checks actual text removal and unaffected searchable pages. | Check graphics, vector-only content, and duplicate text in nested resources. |
| 27 | Flatten PDF | The built-in fixture reopened as three pages. Browser coverage checks retained form answers. | Verify appearances for all widget types and non-form annotations. |
| 28 | Sanitize PDF | The exposed-document fixture produced a readable PDF. | Compare the output and the audit report for attachments, scripts, and hidden fields. |
| 29 | Fill PDF Forms | The built-in AcroForm produced a readable PDF. Browser coverage checks entered fields and export. | Check radio groups, required fields, and XFA behavior. |
| 30 | Sign PDF | Self-signing produced a four-page PDF from three input pages, including an audit page. | Check draw and image input and audit certificate fields on real documents. |
| 31 | Request Signature | Signing request and certificate service tests ran. | Verify sender and recipient routes together with a real configured delivery provider. |
| 32 | Bookmarks | The built-in outline fixture produced a readable four-page PDF. | Follow added and moved destinations in two independent viewers. |
| 33 | Page Labels | The built-in sample reopened as five pages. | Verify mixed label styles and their page mappings in the viewer. |
| 34 | Header and Footer | A custom header produced a readable four-page PDF. Browser coverage checks empty settings and macros. | Verify all zones and variable substitution across selected pages. |
| 35 | Page Numbers | The built-in sample reopened as four pages. | Verify ranges, numbering offsets, and placement after rotation. |
| 36 | Bates Numbering | The built-in sample reopened as four pages. | Verify batch sequencing, prefixes, and leading zeroes. |
| 37 | Rename PDF | Browser output used the source heading for the filename. | Check duplicate names and Unicode headings across a batch. |
| 38 | Edit Metadata | The sample exported a readable PDF. Browser coverage verifies privacy stripping. | Check XMP, Info fields, and custom properties together. |
| 39 | PDF to JPG | The three-page fixture produced a three-entry ZIP. Browser coverage verifies page ranges. | Compare decoded images and dimensions at each DPI. |
| 40 | PDF to PNG | The PNG option produced a three-entry ZIP. | Decode each entry and verify transparency and DPI. |
| 41 | PDF to WebP | The WebP option produced a three-entry ZIP. | Decode each entry and verify quality control and browser compatibility. |
| 42 | PDF to TIFF | The registered PDF-to-image controls expose JPG, PNG, and WebP. | Add to the reference gap list and verify the format when available. |
| 43 | PDF to Text | The CID-font fixture exported 430 nonblank characters. Browser coverage checks real-world text. | Check reading order and line breaks in multicolumn and RTL documents. |
| 44 | PDF to Word | The generated DOCX reopened as an archive. | Open it in a word processor and inspect tables, selectable text, and pagination. |
| 45 | PDF to Excel | The generated XLSX reopened as an archive. | Open a table fixture in a spreadsheet tool and verify cell types and placement. |
| 46 | PDF to PowerPoint | The generated PPTX reopened as an archive. | Open it in a presentation tool and verify slide geometry and editability. |
| 47 | Images to PDF | The image sample produced a one-page PDF. | Test EXIF orientation, mixed formats, order, and page fitting. |
| 48 | HTML to PDF | The Unicode HTML fixture produced a readable PDF. | Check extracted Unicode, embedded fonts, links, and HTML with tables. |
| 49 | Word to PDF | The sample DOCX produced a one-page PDF. | Check margins, images, layout, and page breaks from multiple Word producers. |
| 50 | Excel to PDF | The generated XLSX produced a two-page PDF. | Check sheet range, headers, column widths, and print scaling. |
| 51 | PowerPoint to PDF | The generated PPTX produced a five-page PDF. | Check font substitution, slide geometry, and grouped shapes. |
| 52 | PDF/A | The three-page output opened and retained its text. | Verify each offered conformance level with veraPDF. |
| 53 | Compare PDF | Two distinct PDFs produced a readable comparison report. | Verify inserted, moved, and deleted pages and text overlays. |
| 54 | Scan to PDF | An uploaded image produced a one-page PDF. Browser coverage exercises enhancement. | Test actual camera capture and the mobile pairing handoff. |
| 55 | Workflow chaining | Tool handoff and batch progress are tracked in the existing plan. | Verify option persistence, partial failures, cancellation, and consecutive tools with downloads. |

## Studio tools

Studio verification uses the repository’s desktop interaction tests. Each row below lists the remaining fixture or export check for that editor control.

| Tool | Next check |
| --- | --- |
| Text and text formatting | Export multiple fonts and sizes over existing text and compare placement with the preview. |
| Links | Follow both internal and external links in the downloaded PDF. |
| Form builder | Verify every supported field type, properties, and tab order. |
| Images and stamps | Confirm export placement, opacity, scaling, and embedded image replacement. |
| Signature | Check type, draw, uploaded image, and camera workflows separately. |
| Whiteout | Verify visual coverage on text and images. Permanent redaction has its own separate output check. |
| Draw and eraser | Check an erased section on export and confirm undo restores the original stroke. |
| Text markup | Verify selection and geometry for highlight, underline, and strikeout, including multiline selections. |
| Notes | Confirm text, placement, and reopening of annotations. |
| Shapes and arrows | Verify placement, stroke, fill, and resize in exported PDFs. |
| Find & Replace | Compare search results and exported replacements on Unicode and multiline text. |
| Page tools | Verify reorder, duplicate, insert, delete, and rotation after several preceding edits. |
| Export and recovery | Reopen the output and check recovery after reload, cancellation, and a tab close. |

## Connected services

Provider verification remains open for deployed authentication, remote signing and mobile pairing, and cloud storage. Use configured test accounts and a device or browser session for both ends of each workflow.


## Verification runs

- The Node suite passed all 67 test files. The production build, sitemap generation, and prerender passed. Vite continues to report large bundles.
- The full desktop and mobile browser run had 223 passes, 43 skips, and four failures. The Studio compression test had an ambiguous result selector, which was corrected. The new selector and the three other failures passed on a focused serial rerun. The two Studio interaction timeouts and one mobile documentation timeout remain tracked as timing issues.
- The compression suite covers the adaptive limit, exact image preservation at strength 0, a growing candidate, preservation of signed input, Studio export, and ZIP download. The separate upload and download pass exercised 51 route and format combinations. Basic output checks passed across the run and its targeted reruns. The output checks in the table describe the fidelity and integration work that remains.

### Swarm integration

The integrated Node suite passed 610 tests, the focused browser suite passed 13 with one desktop-only case skipped on mobile, and the production build completed. CI and deployment test jobs install Ghostscript, Poppler, and qpdf for the PDF validation tests.
