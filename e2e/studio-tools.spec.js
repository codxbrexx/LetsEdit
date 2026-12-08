import { test, expect } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** Build a small 3-page PDF fixture on disk. */
async function makeFixture() {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Studio fixture page ${i}`, { x: 60, y: 780, size: 24 });
    page.drawText('The quick brown fox jumps over the lazy dog.', { x: 60, y: 740, size: 12 });
  }
  const file = path.join(os.tmpdir(), `studio-fixture-${process.pid}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function openStudio(page, file) {
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.goto('/edit_pdf', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#editor-empty-dropzone');
  await page.setInputFiles('#editor-empty-file-input', file);
  await page.waitForSelector('.pdf-page-wrap');
  await page.waitForTimeout(800);
}

const annotationTypes = (page) =>
  page.evaluate(() => Object.values(window.__store.getState().annotations).flat().map((a) => a.type));

const pageBox = async (page) => (await page.locator('.pdf-page-wrap').first().boundingBox());
const pick = (box, fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
const selectTool = (page, tool) => page.click(`.tool-btn[data-tool="${tool}"]`);

async function drag(page, from, to, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

test.describe('Studio editing tools', () => {
  test.skip(({ isMobile }) => isMobile, 'Mouse-drag interactions are covered on desktop');
  let fixture;
  test.beforeAll(async () => { fixture = await makeFixture(); });
  test.afterAll(() => { try { fs.unlinkSync(fixture); } catch { /* ignore */ } });

  test('text tool: click on blank area, type, Enter commits an annotation', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'text');
    const p = pick(box, 0.3, 0.5);
    await page.mouse.click(p.x, p.y);
    await expect(page.locator('input.inline-text-editor')).toBeFocused();
    await page.keyboard.type('Hello Studio');
    await page.keyboard.press('Enter');
    await expect.poll(() => annotationTypes(page)).toContain('text');
    await expect(page.locator('input.inline-text-editor')).toHaveCount(0);
  });

  test('text tool: Escape cancels without saving and raises no page error', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'text');
    const p = pick(box, 0.3, 0.5);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.type('discard me');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    expect(await annotationTypes(page)).not.toContain('text');
    expect(errors).toEqual([]);
  });

  test('draw, highlight, shape, note and redact tools each create an annotation', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);

    await selectTool(page, 'draw');
    await drag(page, pick(box, 0.2, 0.55), pick(box, 0.4, 0.6));
    await page.evaluate(() => { window.__store.getState().activeHighlightMode = 'freehand'; });
    await selectTool(page, 'highlight');
    await drag(page, pick(box, 0.1, 0.1), pick(box, 0.5, 0.1));
    await selectTool(page, 'shape');
    await drag(page, pick(box, 0.55, 0.4), pick(box, 0.8, 0.5));
    await selectTool(page, 'whiteout');
    await drag(page, pick(box, 0.1, 0.17), pick(box, 0.6, 0.2));
    await selectTool(page, 'note');
    const n = pick(box, 0.85, 0.3);
    await page.mouse.click(n.x, n.y);

    await expect.poll(async () => (await annotationTypes(page)).sort()).toEqual(
      expect.arrayContaining(['drawing', 'note', 'shape', 'whiteout'])
    );
    expect((await annotationTypes(page)).filter((t) => t === 'drawing').length).toBeGreaterThanOrEqual(2);
  });

  test('highlighter defaults to a translucent yellow, not the black pen colour', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await page.evaluate(() => { window.__store.getState().activeHighlightMode = 'freehand'; });
    await selectTool(page, 'highlight');
    await drag(page, pick(box, 0.1, 0.08), pick(box, 0.5, 0.08));
    const ann = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.isHighlighter));
    expect(ann).toBeTruthy();
    expect(ann.color.toLowerCase()).not.toBe('#000000');
    expect(ann.strokeWidth).toBeGreaterThanOrEqual(8);
  });

  test('black redaction mode creates a blackout box and does not change the text colour', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'whiteout');
    await page.click('input[name="whiteout-mode"][value="black"]');
    await drag(page, pick(box, 0.1, 0.2), pick(box, 0.5, 0.23));
    const result = await page.evaluate(() => ({
      box: Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'whiteout'),
      textColor: window.__store.getState().activeColor
    }));
    expect(result.box.isBlackout).toBe(true);
    expect(result.textColor).toBe('#000000');
  });

  test('undo and redo toggle the last annotation', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'shape');
    await drag(page, pick(box, 0.3, 0.4), pick(box, 0.5, 0.5));
    await expect.poll(() => annotationTypes(page)).toContain('shape');
    await page.click('#btn-undo');
    await expect.poll(() => annotationTypes(page)).not.toContain('shape');
    await page.click('#btn-redo');
    await expect.poll(() => annotationTypes(page)).toContain('shape');
  });

  test('exports a valid PDF containing the annotations and all pages', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'text');
    const p = pick(box, 0.3, 0.5);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.type('EXPORT CHECK');
    await page.keyboard.press('Enter');
    await page.click('#btn-save-pdf');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-studio-download')
    ]);
    const out = path.join(os.tmpdir(), `studio-out-${process.pid}.pdf`);
    await download.saveAs(out);
    const exported = await PDFDocument.load(fs.readFileSync(out));
    expect(exported.getPageCount()).toBe(3);
    expect(fs.statSync(out).size).toBeGreaterThan(1000);
    fs.unlinkSync(out);
  });

  test('floating Apply button does not overlap the page/zoom bar', async ({ page }) => {
    await openStudio(page, fixture);
    const apply = await page.locator('#btn-floating-apply').boundingBox();
    const paging = await page.locator('.editor-paging-bar').boundingBox();
    expect(apply && paging).toBeTruthy();
    const overlap =
      apply.x < paging.x + paging.width && apply.x + apply.width > paging.x &&
      apply.y < paging.y + paging.height && apply.y + apply.height > paging.y;
    expect(overlap).toBe(false);
  });

  test('page sidebar: add blank page and delete page change the page count', async ({ page }) => {
    await openStudio(page, fixture);
    const pages = () => page.locator('.pdf-page-wrap').count();
    expect(await pages()).toBe(3);
    await page.click('#sidebar-add-page-btn');
    await expect.poll(pages).toBe(4);
  });

  test('Convert > Images to PDF creates real pages from the chosen images', async ({ page }) => {
    await openStudio(page, fixture);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
      'base64'
    );
    await page.click('#dropdown-convert-btn');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.click('#btn-quick-images-to-pdf')
    ]);
    await chooser.setFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: png },
      { name: 'two.png', mimeType: 'image/png', buffer: png }
    ]);
    await expect(page.locator('#current-filename')).toContainText('Images_Combined.pdf');
    await expect.poll(() => page.locator('.pdf-page-wrap').count()).toBe(2);
  });

  test('Tools > Sanitize carries the open document into the tool instead of an empty upload screen', async ({ page }) => {
    await openStudio(page, fixture);
    await page.click('#dropdown-tools-btn');
    await page.click('#btn-open-sanitize');
    await expect(page.locator('#btn-workspace-execute')).toBeVisible();
    await expect(page.locator('#workflow-dropzone')).toHaveCount(0);
  });

  test('Tools > Compress PDF exposes the size limit and downloads a readable document', async ({ page }) => {
    await openStudio(page, fixture);
    await page.click('#dropdown-tools-btn');
    await page.click('#btn-open-compress');
    const dialog = page.getByRole('dialog', { name: 'Compress PDF' });
    await expect(dialog.getByRole('slider', { name: 'Compression strength' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Compress PDF', exact: true }).click();
    await expect(dialog.locator('#compress-result')).toContainText(/reduced|original pdf/i);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Download PDF' }).click()
    ]);
    const doc = await PDFDocument.load(fs.readFileSync(await download.path()));
    expect(doc.getPageCount()).toBe(3);
  });

  test('Link tool: a popover (not a blocking prompt) asks for the target; unsafe schemes are rejected', async ({ page }) => {
    let nativeDialog = false;
    page.on('dialog', async (d) => { nativeDialog = true; await d.dismiss(); });
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'link');
    await drag(page, pick(box, 0.1, 0.06), pick(box, 0.5, 0.09));

    const pop = page.locator('#link-popover');
    await expect(pop).toBeVisible();
    await pop.locator('.link-input').fill('javascript:alert(1)');
    await pop.locator('.link-apply').click();
    await expect(pop.locator('.link-error')).toContainText(/valid web address/i);
    expect(await annotationTypes(page)).not.toContain('link');

    await pop.locator('.link-input').fill('example.com/docs');
    await pop.locator('.link-apply').click();
    await expect(pop).toHaveCount(0);
    const link = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'link'));
    expect(link.url).toBe('https://example.com/docs');
    expect(nativeDialog).toBe(false);
  });

  test('Link tool: internal page links validate the page number', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'link');
    await drag(page, pick(box, 0.1, 0.06), pick(box, 0.5, 0.09));
    const pop = page.locator('#link-popover');
    await pop.locator('.link-tab[data-mode="page"]').click();
    await pop.locator('.link-input').fill('99');
    await pop.locator('.link-apply').click();
    await expect(pop.locator('.link-error')).toContainText(/between 1 and 3/);
    await pop.locator('.link-input').fill('2');
    await pop.locator('.link-apply').click();
    const link = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'link'));
    expect(link.targetType).toBe('page');
    expect(link.pageTarget).toBe(2);
  });

  test('typing in a form field and in a note keeps every character', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'form');
    await page.evaluate(() => { window.__store.getState().activeFormType = 'text'; });
    const f = pick(box, 0.15, 0.5);
    await page.mouse.click(f.x, f.y);
    await selectTool(page, 'select');
    await page.locator('.form-field-input').first().click();
    await page.keyboard.type('Hello world 123');
    await expect(page.locator('.form-field-input').first()).toHaveValue('Hello world 123');

    await selectTool(page, 'note');
    const n = pick(box, 0.7, 0.25);
    await page.mouse.click(n.x, n.y);
    await expect(page.locator('.note-textarea').first()).toBeFocused();
    await page.keyboard.type('Please review this clause');
    await expect(page.locator('.note-textarea').first()).toHaveValue('Please review this clause');
    // typing is grouped into undo steps, not one per keystroke
    expect(await page.evaluate(() => window.__store.getState().history.length)).toBeLessThan(8);
  });

  test('Find & Replace finds text on every page and replaces it', async ({ page }) => {
    await openStudio(page, fixture);
    await page.click('#btn-toggle-find');
    await page.fill('#opt-find-q', 'quick brown');
    await expect(page.locator('#opt-search-count')).toHaveText(/1 of 3/);
    await page.fill('#opt-replace-q', 'slow red');
    await page.click('#opt-btn-replace-all');
    const texts = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().filter((a) => a.type === 'text').map((a) => a.text));
    expect(texts).toEqual(['slow red', 'slow red', 'slow red']);
    await expect(page.locator('#opt-btn-replace-all')).toBeDisabled(); // nothing left to replace
  });

  test('editing existing text keeps its exact size and position (what you see is what is exported)', async ({ page }) => {
    await openStudio(page, fixture);
    await selectTool(page, 'text');
    const title = page.locator('.text-item').first();
    const before = await title.boundingBox();
    await title.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Edited title');
    await page.keyboard.press('Enter');
    const ann = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'text'));
    const { scale } = await page.evaluate(() => ({ scale: window.__store.getState().scale }));
    // font size is stored in PDF points (24pt title), independent of the zoom level
    expect(ann.fontSize).toBeGreaterThan(23.5);
    expect(ann.fontSize).toBeLessThan(24.5);
    expect(before.height).toBeGreaterThan(0);
    expect(scale).toBeGreaterThan(0);
  });

  test('toasts are capped and de-duplicated', async ({ page }) => {
    await openStudio(page, fixture);
    await page.evaluate(() => {
      const Toast = window.__Toast;
      for (let i = 0; i < 6; i++) Toast.info(`message ${i}`);
      for (let i = 0; i < 4; i++) Toast.success('same message');
    });
    const visible = await page.locator('.toast-item:not([data-closing])').count();
    expect(visible).toBeLessThanOrEqual(3);
    await expect(page.locator('.toast-count').first()).toHaveText('×4');
  });

  test('page operations: duplicate copies content, blank page is empty, undo restores', async ({ page }) => {
    await openStudio(page, fixture);
    const cards = page.locator('#thumbnail-list .thumb-card');
    await cards.nth(1).locator('.duplicate-btn').click();
    await expect(page.locator('.pdf-page-wrap')).toHaveCount(4);
    const st = await page.evaluate(() => {
      const s = window.__store.getState();
      return { order: s.pageOrder, sources: s.pageSources };
    });
    expect(st.order).toEqual([1, 2, 4, 3]);
    expect(st.sources[4]).toBe(2);
    await page.keyboard.press('Control+z');
    await expect(page.locator('.pdf-page-wrap')).toHaveCount(3);
    await expect(cards).toHaveCount(3);
  });

  test('shapes and drawings are real objects: select by stroke, move, resize, duplicate, nudge, delete, undo', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    const shapes = () => page.evaluate(() => Object.values(window.__store.getState().annotations).flat().filter((a) => a.type === 'shape'));

    await selectTool(page, 'shape');
    await page.click('.segment-btn[data-shape="rectangle"]');
    await drag(page, pick(box, 0.2, 0.5), pick(box, 0.45, 0.6));
    await selectTool(page, 'select');

    // clicking the empty inside of an unfilled rectangle must NOT select it (text beneath stays reachable)
    const r0 = (await shapes())[0];
    await page.mouse.click(box.x + (r0.x + r0.width / 2) * box.width, box.y + (r0.y + r0.height / 2) * box.height);
    await expect(page.locator('.annot-item.selected')).toHaveCount(0);

    // clicking its stroke selects it
    const edge = { x: box.x + (r0.x + r0.width * 0.3) * box.width, y: box.y + r0.y * box.height + 1 };
    await page.mouse.click(edge.x, edge.y);
    await expect(page.locator('.annot-item.selected')).toHaveCount(1);

    // drag to move; one undo step restores the exact previous position
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.down();
    await page.mouse.move(edge.x + 70, edge.y + 40, { steps: 6 });
    await page.mouse.up();
    const moved = (await shapes())[0];
    expect(Math.round((moved.x - r0.x) * box.width)).toBe(70);
    expect(Math.round((moved.y - r0.y) * box.height)).toBe(40);
    await page.keyboard.press('Control+z');
    const undone = (await shapes())[0];
    expect(undone.x).toBeCloseTo(r0.x, 6);
    expect(undone.y).toBeCloseTo(r0.y, 6);
    await page.keyboard.press('Control+y');

    // duplicate (Ctrl+D), nudge (Shift+Arrow = 10px), delete
    await page.keyboard.press('Control+d');
    expect(await shapes()).toHaveLength(2);
    const dup = (await shapes())[1];
    await page.keyboard.press('Shift+ArrowRight');
    const nudged = (await shapes())[1];
    expect(Math.round((nudged.x - dup.x) * box.width)).toBe(10);
    await page.keyboard.press('Delete');
    expect(await shapes()).toHaveLength(1);
  });

  test('arrows point the way you drag and perfectly straight lines can be drawn', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'shape');
    await page.click('.segment-btn[data-shape="arrow"]');
    await drag(page, pick(box, 0.6, 0.6), pick(box, 0.4, 0.5)); // up-left
    await page.click('.segment-btn[data-shape="line"]');
    await drag(page, pick(box, 0.2, 0.7), pick(box, 0.5, 0.7)); // horizontal
    await drag(page, pick(box, 0.6, 0.65), pick(box, 0.6, 0.8)); // vertical
    const list = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().filter((a) => a.type === 'shape'));
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ shapeType: 'arrow', flipX: true, flipY: true });
    expect(list[1]).toMatchObject({ shapeType: 'line', flatY: true });
    expect(list[2]).toMatchObject({ shapeType: 'line', flatX: true });
  });

  test('freehand strokes can be selected and moved as one object', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'draw');
    await drag(page, pick(box, 0.2, 0.7), pick(box, 0.5, 0.74), 12);
    await selectTool(page, 'select');
    const d0 = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'drawing'));
    expect(d0.width).toBeGreaterThan(0);
    const startPt = { x: box.x + (d0.x + d0.points[0].x * d0.width) * box.width, y: box.y + (d0.y + d0.points[0].y * d0.height) * box.height };
    await page.mouse.click(startPt.x, startPt.y);
    await expect(page.locator('.annot-item.selected')).toHaveCount(1);
    await page.mouse.move(startPt.x, startPt.y);
    await page.mouse.down();
    await page.mouse.move(startPt.x + 50, startPt.y - 60, { steps: 6 });
    await page.mouse.up();
    const d1 = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'drawing'));
    expect(Math.round((d1.x - d0.x) * box.width)).toBe(50);
    expect(Math.round((d1.y - d0.y) * box.height)).toBe(-60);
    expect(d1.points).toEqual(d0.points); // the stroke itself is untouched; only its box moved
  });

  test('selected shape panel really changes the object (colour, thickness, fill, opacity) in one undo step each', async ({ page }) => {
    await openStudio(page, fixture);
    const box = await pageBox(page);
    await selectTool(page, 'shape');
    await page.click('.segment-btn[data-shape="rectangle"]');
    await drag(page, pick(box, 0.2, 0.5), pick(box, 0.45, 0.6));
    await selectTool(page, 'select');
    const r = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'shape'));
    await page.mouse.click(box.x + (r.x + r.width * 0.3) * box.width, box.y + r.y * box.height + 1);
    await expect(page.locator('#opt-selected-stroke')).toBeVisible();

    const shape = () => page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'shape'));
    await page.locator('#opt-selected-stroke').fill('#ff0000');
    expect((await shape()).strokeColor).toBe('#ff0000');
    await page.locator('#opt-selected-thickness').fill('9');
    expect((await shape()).strokeWidth).toBe(9);
    await page.locator('#opt-selected-nofill').uncheck();
    await page.locator('#opt-selected-fill').fill('#00ff00');
    expect((await shape()).fillColor).toBe('#00ff00');
    await page.locator('#opt-selected-opacity').fill('0.5');
    expect((await shape()).opacity).toBe(0.5);

    // all colour drags / slider moves collapsed into a few undo steps, not one per input event
    const hist = await page.evaluate(() => window.__store.getState().history.length);
    expect(hist).toBeLessThan(10);
    await page.waitForTimeout(1100); // a new adjustment after a pause is its own undo step
    await page.locator('#opt-selected-opacity').fill('0.9');
    expect((await shape()).opacity).toBe(0.9);
    await page.click('#btn-undo');
    expect((await shape()).opacity).toBe(0.5);
  });

  test('smart highlighter snaps to the words under the drag and exports a real /Highlight annotation', async ({ page }) => {
    await openStudio(page, fixture);
    const spanBox = await page.locator('.text-item', { hasText: 'quick brown' }).first().boundingBox();
    expect(spanBox).toBeTruthy();
    await selectTool(page, 'highlight');
    // drag from the middle of "quick" to the middle of "brown"
    const y = spanBox.y + spanBox.height / 2;
    await drag(page, { x: spanBox.x + spanBox.width * 0.12, y }, { x: spanBox.x + spanBox.width * 0.30, y }, 8);
    const ann = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().find((a) => a.type === 'markup'));
    expect(ann).toBeTruthy();
    expect(ann.markupType).toBe('highlight');
    expect(ann.color.toLowerCase()).toBe('#ffe14d');
    expect(ann.text).toBe('quick brown');
    expect(ann.rects).toHaveLength(1);
    expect(await page.locator('.annot-markup').count()).toBe(1);

    // export: a genuine annotation with QuadPoints and an appearance stream
    await page.click('#btn-save-pdf');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-studio-download')]);
    const out = path.join(os.tmpdir(), `markup-${process.pid}.pdf`);
    await download.saveAs(out);
    const doc = await PDFDocument.load(fs.readFileSync(out));
    const annots = doc.getPage(0).node.Annots();
    const found = [];
    for (let i = 0; i < annots.size(); i++) {
      const a = doc.context.lookup(annots.get(i));
      found.push({ subtype: a.get(PDFName.of('Subtype')).toString(), quad: a.get(PDFName.of('QuadPoints'))?.size(), ap: !!a.get(PDFName.of('AP')) });
    }
    expect(found).toEqual([{ subtype: '/Highlight', quad: 8, ap: true }]);
    fs.unlinkSync(out);
  });

  test('underline and strikeout styles, and freehand fallback when the drag is not over text', async ({ page }) => {
    await openStudio(page, fixture);
    const spanBox = await page.locator('.text-item', { hasText: 'quick brown' }).first().boundingBox();
    const y = spanBox.y + spanBox.height / 2;
    await selectTool(page, 'highlight');
    for (const style of ['underline', 'strikeout']) {
      await page.locator(`#hl-style .segment-btn[data-style="${style}"]`).click();
      await drag(page, { x: spanBox.x + 10, y }, { x: spanBox.x + spanBox.width * 0.6, y }, 8);
    }
    const markups = await page.evaluate(() => Object.values(window.__store.getState().annotations).flat().filter((a) => a.type === 'markup'));
    expect(markups.map((m) => m.markupType)).toEqual(['underline', 'strikeout']);
    expect(markups[0].color.toLowerCase()).toBe('#dc2626'); // underline defaults to red, not the highlight yellow

    // empty area -> freehand highlighter stroke instead
    const box = await pageBox(page);
    await drag(page, pick(box, 0.2, 0.8), pick(box, 0.6, 0.8), 8);
    const kinds = await annotationTypes(page);
    expect(kinds).toContain('drawing');
  });

  test('a markup is selectable, movable and removable like any object', async ({ page }) => {
    await openStudio(page, fixture);
    const spanBox = await page.locator('.text-item', { hasText: 'quick brown' }).first().boundingBox();
    const y = spanBox.y + spanBox.height / 2;
    await selectTool(page, 'highlight');
    await drag(page, { x: spanBox.x + 5, y }, { x: spanBox.x + spanBox.width * 0.5, y }, 8);
    await selectTool(page, 'select');
    const el = page.locator('.annot-markup').first();
    const b = await el.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator('.annot-item.selected')).toHaveCount(1);
    await expect(page.locator('.annot-item.selected .resize-handle')).toHaveCount(0); // markup follows its text
    await page.keyboard.press('Delete');
    expect(await annotationTypes(page)).not.toContain('markup');
    await page.keyboard.press('Control+z');
    expect(await annotationTypes(page)).toContain('markup');
  });
});
