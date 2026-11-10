/**
 * Contextual Tool Options Renderers
 * Provides panels for active editor tools: Text, Shape, Pen, Highlighter, Eraser,
 * Whiteout, Signatures, Stamps, Form Fields, Links, and Search/Replace.
 */

import { openLinkPopover } from '../link-popover.js';
import { store } from '../../core/state-store.js';
import { Toast } from '../toast.js';
import { uid } from '../../utils/helpers.js';
import { searchReplace } from '../../tools/search-replace.js';
import { FormTool } from '../../tools/form-tool.js';
import { generateFontOptionsHtml } from '../../core/font-registry.js';

export class ToolRenderers {
  static renderTool(panel, tool) {
    const state = store.getState();

    switch (tool) {
      case 'text':
        panel.setHeading('Text Options', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="4 7 4 4 20 4 20 7"></polyline><line x1="9" y1="20" x2="15" y2="20"></line><line x1="12" y1="4" x2="12" y2="20"></line></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Font Family</label>
            <select class="select-sm w-full" id="opt-text-font">
              ${generateFontOptionsHtml(state.activeFontFamily || state.activeFontId || 'Helvetica')}
            </select>
          </div>

          <div class="opt-group">
            <label class="opt-label">Font Size (${state.activeFontSize || 16}px)</label>
            <div class="flex items-center gap-2">
              <button class="btn btn-sm btn-outline" id="opt-text-size-minus" style="padding:4px 10px;">-</button>
              <select class="select-sm flex-1" id="opt-text-size">
                ${[10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map(s => `
                  <option value="${s}" ${state.activeFontSize === s ? 'selected' : ''}>${s} px</option>
                `).join('')}
              </select>
              <button class="btn btn-sm btn-outline" id="opt-text-size-plus" style="padding:4px 10px;">+</button>
            </div>
          </div>

          <div class="opt-group">
            <label class="opt-label">Text Color</label>
            <div class="color-palette-grid">
              ${['#000000', '#1e293b', '#30050d', '#dc2626', '#059669', '#7c3aed', '#ea580c', '#0891b2'].map(c => `
                <button class="color-swatch-btn ${state.activeColor === c ? 'active' : ''}" style="background-color:${c};" data-color="${c}"></button>
              `).join('')}
            </div>
            <div class="flex items-center gap-2 mt-2">
              <input type="color" id="opt-text-custom-color" class="color-input-badge" value="${state.activeColor || '#000000'}" />
              <span class="text-xs text-muted">Custom Hex</span>
            </div>
          </div>

          <div class="opt-group">
            <label class="opt-label">Quick Presets</label>
            <div class="flex flex-col gap-2">
              <button class="btn btn-outline btn-sm w-full" id="btn-add-heading" style="text-align:left; font-weight:700;">+ Heading (24px Bold)</button>
              <button class="btn btn-outline btn-sm w-full" id="btn-add-subheading" style="text-align:left; font-weight:600;">+ Subheading (18px)</button>
              <button class="btn btn-outline btn-sm w-full" id="btn-add-body" style="text-align:left;">+ Body Text (14px)</button>
            </div>
          </div>
        `;
        ToolRenderers.bindTextOptions(panel);
        break;

      case 'shape':
        panel.setHeading('Shape Options', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect></svg>`);
        const subTool = state.subTool || 'rectangle';
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Shape Geometry</label>
            <div class="segmented-control w-full">
              <button class="segment-btn ${subTool === 'rectangle' ? 'active' : ''}" data-shape="rectangle">Rectangle</button>
              <button class="segment-btn ${subTool === 'ellipse' ? 'active' : ''}" data-shape="ellipse">Circle</button>
              <button class="segment-btn ${subTool === 'line' ? 'active' : ''}" data-shape="line">Line</button>
              <button class="segment-btn ${subTool === 'arrow' ? 'active' : ''}" data-shape="arrow">Arrow</button>
            </div>
          </div>

          <div class="opt-group">
            <label class="opt-label">Stroke & Border Color</label>
            <div class="color-palette-grid">
              ${['#000000', '#30050d', '#dc2626', '#059669', '#7c3aed', '#ea580c', '#64748b', '#ffffff'].map(c => `
                <button class="color-swatch-btn ${state.activeColor === c ? 'active' : ''}" style="background-color:${c};" data-color="${c}"></button>
              `).join('')}
            </div>
            <div class="flex items-center gap-2 mt-2">
              <input type="color" id="opt-shape-custom-color" class="color-input-badge" value="${state.activeColor || '#000000'}" />
              <span class="text-xs text-muted">Custom Color</span>
            </div>
          </div>

          <div class="opt-group">
            <label class="opt-label">Stroke Thickness (${state.activeStrokeWidth || 2}px)</label>
            <input type="range" id="opt-shape-thickness" min="1" max="10" step="1" value="${state.activeStrokeWidth || 2}" class="range-slider w-full" />
            <div class="flex justify-between text-xs text-muted mt-1">
              <span>1px Thin</span>
              <span>5px Medium</span>
              <span>10px Bold</span>
            </div>
          </div>
        `;
        ToolRenderers.bindShapeOptions(panel);
        break;

      case 'draw':
        panel.setHeading('Freehand Pen', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Ink Color</label>
            <div class="color-palette-grid">
              ${['#000000', '#1e3a8a', '#30050d', '#dc2626', '#059669', '#7c3aed'].map(c => `
                <button class="color-swatch-btn ${state.activeColor === c ? 'active' : ''}" style="background-color:${c};" data-color="${c}"></button>
              `).join('')}
            </div>
            <div class="flex items-center gap-2 mt-2">
              <input type="color" id="opt-draw-custom-color" class="color-input-badge" value="${state.activeColor || '#000000'}" />
              <span class="text-xs text-muted">Custom Ink</span>
            </div>
          </div>

          <div class="opt-group">
            <label class="opt-label">Pen Tip Width (${state.activeStrokeWidth || 2}px)</label>
            <input type="range" id="opt-draw-width" min="1" max="12" step="1" value="${state.activeStrokeWidth || 2}" class="range-slider w-full" />
          </div>

          <div class="opt-group">
            <div class="info-callout text-xs text-muted">
              💡 Drag smoothly across the page to draw. Drawings are preserved as high-resolution vector lines on export.
            </div>
          </div>
        `;
        ToolRenderers.bindDrawOptions(panel);
        break;

      case 'highlight': {
        panel.setHeading('Highlighter', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2l4 4L7 17H3v-4L14 2z"></path><path d="M3 22h18"></path></svg>`);
        const mode = state.activeHighlightMode || 'smart';
        const style = state.activeMarkupStyle || 'highlight';
        const colors = state.activeMarkupColors || {};
        const curColor = mode === 'smart' ? (colors[style] || '#ffe14d') : (state.activeHighlightColor || '#ffe14d');
        const swatches = [
          { c: '#ffe14d', name: 'Yellow' }, { c: '#4ade80', name: 'Green' }, { c: '#22d3ee', name: 'Cyan' },
          { c: '#f472b6', name: 'Pink' }, { c: '#fb923c', name: 'Orange' }, { c: '#dc2626', name: 'Red' }, { c: '#2563eb', name: 'Blue' }
        ];
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Mode</label>
            <div class="segmented-control w-full" id="hl-mode">
              <button class="segment-btn ${mode === 'smart' ? 'active' : ''}" data-mode="smart" title="Drag across text: the words under the drag are marked">Smart text</button>
              <button class="segment-btn ${mode === 'freehand' ? 'active' : ''}" data-mode="freehand" title="Paint a free-form highlighter stroke">Freehand</button>
            </div>
          </div>
          ${mode === 'smart' ? `
          <div class="opt-group">
            <label class="opt-label">Style</label>
            <div class="segmented-control w-full" id="hl-style">
              <button class="segment-btn ${style === 'highlight' ? 'active' : ''}" data-style="highlight">Highlight</button>
              <button class="segment-btn ${style === 'underline' ? 'active' : ''}" data-style="underline">Underline</button>
              <button class="segment-btn ${style === 'strikeout' ? 'active' : ''}" data-style="strikeout">Strikeout</button>
            </div>
          </div>` : ''}

          <div class="opt-group">
            <label class="opt-label">Color</label>
            <div class="color-palette-grid">
              ${swatches.map(item => `
                <button class="color-swatch-btn ${curColor.toLowerCase() === item.c ? 'active' : ''}" style="background-color:${item.c}; border:1px solid #cbd5e1;" data-color="${item.c}" title="${item.name}" aria-label="${item.name}"></button>
              `).join('')}
            </div>
          </div>

          ${mode === 'freehand' ? `
          <div class="opt-group">
            <label class="opt-label">Highlight Width (<span id="opt-hl-width-val">${state.activeHighlightWidth || 16}</span>px)</label>
            <input type="range" id="opt-hl-width" min="8" max="28" step="2" value="${state.activeHighlightWidth || 16}" class="range-slider w-full" />
          </div>` : ''}

          <div class="opt-group">
            <div class="info-callout text-xs text-muted">
              ${mode === 'smart'
                ? '✨ Drag across text to mark exactly the words you cover. It is saved as a real PDF annotation that Acrobat and other viewers can edit. Drag over empty space to draw freehand.'
                : '✨ Translucent highlighter strokes allow underlying document text to remain crisp and readable.'}
            </div>
          </div>
        `;
        ToolRenderers.bindHighlightOptions(panel);
        break;
      }

      case 'eraser':
        panel.setHeading('Continuous Eraser', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M18 13l-7-7L3 14l7 7 8-8z"></path><line x1="14" y1="22" x2="22" y2="22"></line></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Eraser Radius (20px)</label>
            <input type="range" id="opt-eraser-radius" min="10" max="40" step="2" value="20" class="range-slider w-full" />
          </div>

          <div class="opt-group">
            <div class="info-callout text-xs text-muted">
              🧹 Hold and drag over any freehand drawing or highlight stroke to erase it dynamically.
            </div>
          </div>
        `;
        break;

      case 'whiteout':
        panel.setHeading('Redact & Whiteout', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Redaction Type</label>
            <div class="flex flex-col gap-2">
              <label class="radio-label">
                <input type="radio" name="whiteout-mode" value="white" ${state.activeRedactMode !== 'black' ? 'checked' : ''} />
                <span>Whiteout Box (Visual clean cover)</span>
              </label>
              <label class="radio-label">
                <input type="radio" name="whiteout-mode" value="black" ${state.activeRedactMode === 'black' ? 'checked' : ''} />
                <span>Black Redaction (Permanent purge)</span>
              </label>
            </div>
          </div>

          <div class="opt-group">
            <div class="info-callout text-xs text-muted">
              🔒 Draw a box over any sensitive data, numbers, or addresses. Whiteout masks pixels; black permanent redaction strips underlying byte streams on export.
            </div>
          </div>
        `;

        const radios = panel.bodyEl.querySelectorAll('input[name="whiteout-mode"]');
        radios.forEach(r => {
          r.onchange = () => {
            store.getState().activeRedactMode = r.value === 'black' ? 'black' : 'white';
          };
        });
        break;

      case 'sign':
        panel.setHeading('Signatures', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"></path><path d="M14 7h7v7"></path></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <button class="btn btn-primary w-full" id="opt-btn-new-signature">
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 4v16m8-8H4"></path></svg>
              <span>Create / Add Signature</span>
            </button>
          </div>

          <div class="opt-group">
            <label class="opt-label">4 Ways to Sign</label>
            <ul class="text-xs text-muted list-disc pl-4 space-y-1">
              <li><strong>Draw:</strong> Smooth cubic Bezier ink pad</li>
              <li><strong>Type:</strong> Beautiful handwriting fonts</li>
              <li><strong>Upload:</strong> Image with transparent background</li>
              <li><strong>Camera:</strong> Instant ink scanner from paper</li>
            </ul>
          </div>
        `;

        const signBtn = panel.bodyEl.querySelector('#opt-btn-new-signature');
        if (signBtn) {
          signBtn.onclick = () => {
            const toolBtn = document.querySelector('[data-tool="sign"]');
            if (toolBtn) toolBtn.click();
          };
        }
        break;

      case 'image':
      case 'stamp':
        panel.setHeading('Stamps & Badges', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <button class="btn btn-outline btn-sm w-full mb-3" id="opt-btn-upload-image">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>
              <span>Upload Custom Image / Logo</span>
            </button>
          </div>

          <div class="opt-group">
            <label class="opt-label">One-Click Document Stamps</label>
            <div class="stamp-grid">
              ${[
                { text: 'APPROVED', color: '#16a34a' },
                { text: 'REJECTED', color: '#dc2626' },
                { text: 'CONFIDENTIAL', color: '#30050d' },
                { text: 'PAID', color: '#059669' },
                { text: 'VOID', color: '#ea580c' },
                { text: 'FINAL', color: '#7c3aed' },
                { text: 'SIGN HERE', color: '#d97706' },
                { text: 'DATE', color: '#0284c7' }
              ].map(s => `
                <button class="stamp-badge-btn" data-stamp="${s.text}" data-color="${s.color}" style="border-color:${s.color}; color:${s.color};">
                  ${s.text === 'DATE' ? '📅 DATE STAMP' : s.text}
                </button>
              `).join('')}
            </div>
          </div>
        `;

        const uploadImgBtn = panel.bodyEl.querySelector('#opt-btn-upload-image');
        if (uploadImgBtn) {
          uploadImgBtn.onclick = () => {
            if (window.letseditStudio && window.letseditStudio.imageTool) {
              window.letseditStudio.imageTool.open();
            } else {
              const imgToolBtn = document.querySelector('[data-tool="image"]');
              if (imgToolBtn) imgToolBtn.click();
            }
          };
        }

        const stampBtns = panel.bodyEl.querySelectorAll('.stamp-badge-btn');
        stampBtns.forEach(b => {
          b.onclick = () => {
            let text = b.dataset.stamp;
            if (text === 'DATE') {
              const d = new Date();
              text = d.toISOString().slice(0, 10);
            }
            const color = b.dataset.color;
            ToolRenderers.insertStampAnnotation(text, color);
          };
        });
        break;

      case 'form':
      case 'forms':
        panel.setHeading('Form Fields', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label">Interactive Field Types</label>
            <div class="flex flex-col gap-2">
              <button class="btn btn-outline btn-sm w-full" id="opt-btn-add-textbox">+ Text Box</button>
              <button class="btn btn-outline btn-sm w-full" id="opt-btn-add-textarea">+ Text Area</button>
              <button class="btn btn-outline btn-sm w-full" id="opt-btn-add-checkbox">+ Checkbox</button>
              <button class="btn btn-outline btn-sm w-full" id="opt-btn-add-radio">+ Radio Button</button>
              <button class="btn btn-outline btn-sm w-full" id="opt-btn-add-dropdown">+ Dropdown Menu</button>
            </div>
          </div>

          <div class="opt-group">
            <div class="info-callout text-xs text-muted">
              📝 Click any button above or click directly anywhere on the page to place fields.
            </div>
          </div>
        `;

        const addTxt = panel.bodyEl.querySelector('#opt-btn-add-textbox');
        const addTa = panel.bodyEl.querySelector('#opt-btn-add-textarea');
        const addCb = panel.bodyEl.querySelector('#opt-btn-add-checkbox');
        const addRad = panel.bodyEl.querySelector('#opt-btn-add-radio');
        const addDd = panel.bodyEl.querySelector('#opt-btn-add-dropdown');

        if (addTxt) addTxt.onclick = () => {
          store.setState({ activeFormType: 'text' });
          FormTool.addField('text');
        };
        if (addTa) addTa.onclick = () => {
          store.setState({ activeFormType: 'textarea' });
          FormTool.addField('textarea');
        };
        if (addCb) addCb.onclick = () => {
          store.setState({ activeFormType: 'checkbox' });
          FormTool.addField('checkbox');
        };
        if (addRad) addRad.onclick = () => {
          store.setState({ activeFormType: 'radio' });
          FormTool.addField('radio');
        };
        if (addDd) addDd.onclick = () => {
          store.setState({ activeFormType: 'dropdown' });
          FormTool.addField('dropdown');
        };
        break;

      case 'link':
        panel.setHeading('Link Options', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <div class="info-callout text-xs text-muted" style="margin-bottom:12px;">
              🔗 <strong>Click & drag</strong> across any text or area on the page to create a clickable Link Hotspot.
            </div>
            <label class="opt-label">Quick Actions</label>
            <div class="flex flex-col gap-2">
              <button class="btn btn-sm btn-outline flex items-center justify-center gap-2" id="btn-opt-add-url-link">
                <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>
                <span>Add Web Link (URL)</span>
              </button>
              <button class="btn btn-sm btn-outline flex items-center justify-center gap-2" id="btn-opt-add-page-link">
                <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                <span>Add Internal Page Jump</span>
              </button>
            </div>
          </div>
          <div class="opt-group">
            <label class="opt-label">Compatibility</label>
            <p class="text-xs text-muted">Links will be permanently embedded into vector PDF format compliant with ISO 32000-1 and clickable in Acrobat, Chrome, and Apple Preview.</p>
          </div>
        `;
        // Quick actions place a hotspot on the page the user is looking at, then ask where it goes.
        const placeQuickLink = (button, mode) => {
          const st = store.getState();
          let pageNum = st.currentPage || 1;
          if (st.deletedPages.has(pageNum)) pageNum = st.pageOrder.find(p => !st.deletedPages.has(p)) || 1;
          const pageCount = st.pageOrder.filter(p => !st.deletedPages.has(p)).length;
          openLinkPopover({
            rect: button.getBoundingClientRect(),
            initial: { targetType: mode },
            pageCount,
            onSubmit: (link) => {
              store.addAnnotation(pageNum, {
                id: uid('link'),
                type: 'link',
                ...link,
                x: 0.3,
                y: 0.3,
                width: mode === 'page' ? 0.25 : 0.35,
                height: 0.05
              });
              Toast.success('Link placed - drag it over the text you want to link.');
            }
          });
        };
        const addUrlBtn = panel.bodyEl.querySelector('#btn-opt-add-url-link');
        if (addUrlBtn) addUrlBtn.onclick = () => placeQuickLink(addUrlBtn, 'url');
        const addPageBtn = panel.bodyEl.querySelector('#btn-opt-add-page-link');
        if (addPageBtn) addPageBtn.onclick = () => placeQuickLink(addPageBtn, 'page');
        break;

      case 'replace':
        panel.setHeading('Find & Replace', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <label class="opt-label" for="opt-find-q">Find</label>
            <input type="search" id="opt-find-q" class="input-sm w-full" placeholder="Search the whole document..." autocomplete="off" />
          </div>
          <div class="opt-group">
            <label class="opt-label" for="opt-replace-q">Replace with</label>
            <input type="text" id="opt-replace-q" class="input-sm w-full" placeholder="Replacement text..." autocomplete="off" />
          </div>
          <div class="opt-group">
            <label class="flex items-center gap-2 text-xs" style="cursor:pointer;">
              <input type="checkbox" id="opt-find-case" /> <span>Match case</span>
            </label>
          </div>
          <div class="opt-group">
            <div class="flex items-center justify-between mb-2">
              <span id="opt-search-count" class="text-xs font-semibold text-muted" aria-live="polite">Type to search</span>
              <div class="flex items-center gap-1">
                <button class="btn btn-sm btn-outline" id="opt-find-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">◀</button>
                <button class="btn btn-sm btn-outline" id="opt-find-next" title="Next match (Enter)" aria-label="Next match">▶</button>
              </div>
            </div>
            <div class="flex gap-2">
              <button class="btn btn-sm btn-outline flex-1" id="opt-btn-replace-one" disabled>Replace</button>
              <button class="btn btn-sm btn-primary flex-1" id="opt-btn-replace-all" disabled>Replace All</button>
            </div>
          </div>
        `;
        ToolRenderers.bindReplaceOptions(panel);
        break;

      case 'select':
      default:
        panel.setHeading('Selection & Layout', `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M3 3l7 18 3-7 7-3L3 3z"></path></svg>`);
        panel.bodyEl.innerHTML = `
          <div class="opt-group">
            <div class="info-callout text-xs text-muted" style="margin-bottom:12px;">
              🖱️ Click on any text, drawing, shape, or form element in the document to select and customize its properties.
            </div>
          </div>

          <div class="opt-group">
            <label class="opt-label">Keyboard Shortcuts</label>
            <div class="space-y-1 text-xs text-muted">
              <div class="flex justify-between py-1 border-b border-subtle">
                <span>Select & Move</span>
                <kbd class="kbd-badge">V</kbd>
              </div>
              <div class="flex justify-between py-1 border-b border-subtle">
                <span>Text Tool</span>
                <kbd class="kbd-badge">T</kbd>
              </div>
              <div class="flex justify-between py-1 border-b border-subtle">
                <span>Undo / Redo</span>
                <span><kbd class="kbd-badge">Ctrl+Z</kbd> / <kbd class="kbd-badge">Ctrl+Y</kbd></span>
              </div>
              <div class="flex justify-between py-1 border-b border-subtle">
                <span>All Tools Hub</span>
                <kbd class="kbd-badge">/</kbd>
              </div>
              <div class="flex justify-between py-1">
                <span>Delete Selected</span>
                <kbd class="kbd-badge">Del</kbd>
              </div>
            </div>
          </div>
        `;
        break;
    }
  }

  static bindTextOptions(panel) {
    const fontSel = panel.bodyEl.querySelector('#opt-text-font');
    if (fontSel) {
      fontSel.onchange = (e) => {
        store.getState().activeFontFamily = e.target.value;
        store.getState().activeFontId = e.target.value;
      };
    }

    const sizeSel = panel.bodyEl.querySelector('#opt-text-size');
    const sizeMinus = panel.bodyEl.querySelector('#opt-text-size-minus');
    const sizePlus = panel.bodyEl.querySelector('#opt-text-size-plus');

    if (sizeSel) {
      sizeSel.onchange = (e) => {
        store.getState().activeFontSize = parseInt(e.target.value, 10);
      };
    }
    if (sizeMinus && sizeSel) {
      sizeMinus.onclick = () => {
        const cur = parseInt(sizeSel.value, 10);
        if (cur > 8) {
          sizeSel.value = (cur - 2).toString();
          store.getState().activeFontSize = cur - 2;
        }
      };
    }
    if (sizePlus && sizeSel) {
      sizePlus.onclick = () => {
        const cur = parseInt(sizeSel.value, 10);
        if (cur < 72) {
          sizeSel.value = (cur + 2).toString();
          store.getState().activeFontSize = cur + 2;
        }
      };
    }

    const swatches = panel.bodyEl.querySelectorAll('.color-swatch-btn');
    swatches.forEach(s => {
      s.onclick = () => {
        swatches.forEach(b => b.classList.remove('active'));
        s.classList.add('active');
        store.getState().activeColor = s.dataset.color;
        const customColor = panel.bodyEl.querySelector('#opt-text-custom-color');
        if (customColor) customColor.value = s.dataset.color;
      };
    });

    const customColor = panel.bodyEl.querySelector('#opt-text-custom-color');
    if (customColor) {
      customColor.oninput = (e) => {
        store.getState().activeColor = e.target.value;
        swatches.forEach(b => b.classList.remove('active'));
      };
    }

    const headingBtn = panel.bodyEl.querySelector('#btn-add-heading');
    if (headingBtn) {
      headingBtn.onclick = () => {
        store.getState().activeFontSize = 24;
        store.getState().activeFontFamily = 'Helvetica';
        store.setTool('text');
        Toast.info('Click anywhere on the document to place Heading');
      };
    }

    const subheadBtn = panel.bodyEl.querySelector('#btn-add-subheading');
    if (subheadBtn) {
      subheadBtn.onclick = () => {
        store.getState().activeFontSize = 18;
        store.setTool('text');
        Toast.info('Click anywhere on the document to place Subheading');
      };
    }

    const bodyBtn = panel.bodyEl.querySelector('#btn-add-body');
    if (bodyBtn) {
      bodyBtn.onclick = () => {
        store.getState().activeFontSize = 14;
        store.setTool('text');
        Toast.info('Click anywhere on the document to place Body text');
      };
    }
  }

  static bindShapeOptions(panel) {
    const segmentBtns = panel.bodyEl.querySelectorAll('.segment-btn');
    segmentBtns.forEach(btn => {
      btn.onclick = () => {
        segmentBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        store.getState().subTool = btn.dataset.shape;
      };
    });

    const swatches = panel.bodyEl.querySelectorAll('.color-swatch-btn');
    swatches.forEach(s => {
      s.onclick = () => {
        swatches.forEach(b => b.classList.remove('active'));
        s.classList.add('active');
        store.getState().activeColor = s.dataset.color;
      };
    });

    const thickSlider = panel.bodyEl.querySelector('#opt-shape-thickness');
    if (thickSlider) {
      thickSlider.oninput = (e) => {
        store.getState().activeStrokeWidth = parseInt(e.target.value, 10);
      };
    }
  }

  static bindDrawOptions(panel) {
    const swatches = panel.bodyEl.querySelectorAll('.color-swatch-btn');
    swatches.forEach(s => {
      s.onclick = () => {
        swatches.forEach(b => b.classList.remove('active'));
        s.classList.add('active');
        store.getState().activeColor = s.dataset.color;
      };
    });

    const widthSlider = panel.bodyEl.querySelector('#opt-draw-width');
    if (widthSlider) {
      widthSlider.oninput = (e) => {
        store.getState().activeStrokeWidth = parseInt(e.target.value, 10);
      };
    }
  }

  static bindHighlightOptions(panel) {
    const rerender = () => panel.render();
    panel.bodyEl.querySelectorAll('#hl-mode .segment-btn').forEach((b) => {
      b.onclick = () => { store.getState().activeHighlightMode = b.dataset.mode; rerender(); };
    });
    panel.bodyEl.querySelectorAll('#hl-style .segment-btn').forEach((b) => {
      b.onclick = () => { store.getState().activeMarkupStyle = b.dataset.style; rerender(); };
    });

    const swatches = panel.bodyEl.querySelectorAll('.color-swatch-btn');
    swatches.forEach(sw => {
      sw.onclick = () => {
        swatches.forEach(b => b.classList.remove('active'));
        sw.classList.add('active');
        const st = store.getState();
        if ((st.activeHighlightMode || 'smart') === 'smart') {
          st.activeMarkupColors = { ...(st.activeMarkupColors || {}), [st.activeMarkupStyle || 'highlight']: sw.dataset.color };
        } else {
          st.activeHighlightColor = sw.dataset.color;
        }
        const inp = document.getElementById('prop-color');
        if (inp) inp.value = sw.dataset.color;
      };
    });

    const widthSlider = panel.bodyEl.querySelector('#opt-hl-width');
    if (widthSlider) {
      widthSlider.oninput = (e) => {
        const val = parseInt(e.target.value, 10);
        store.getState().activeHighlightWidth = val;
        const label = panel.bodyEl.querySelector('#opt-hl-width-val');
        if (label) label.textContent = String(val);
      };
    }
  }

  static bindReplaceOptions(panel) {
    const $ = (sel) => panel.bodyEl.querySelector(sel);
    const findInp = $('#opt-find-q');
    const replaceInp = $('#opt-replace-q');
    const caseChk = $('#opt-find-case');
    const countBadge = $('#opt-search-count');
    const prevBtn = $('#opt-find-prev');
    const nextBtn = $('#opt-find-next');
    const repOneBtn = $('#opt-btn-replace-one');
    const repAllBtn = $('#opt-btn-replace-all');

    let searchToken = 0; // discards results of superseded searches
    let timer = null;

    const render = () => {
      const total = searchReplace.matches.length;
      const cur = searchReplace.currentMatchIndex;
      if (!findInp.value.trim()) countBadge.textContent = 'Type to search';
      else countBadge.textContent = total > 0 ? `${cur + 1} of ${total}` : 'No matches';
      repOneBtn.disabled = total === 0;
      repAllBtn.disabled = total === 0;
      prevBtn.disabled = nextBtn.disabled = total < 2;
    };

    const runSearch = async () => {
      const token = ++searchToken;
      const q = findInp.value;
      countBadge.textContent = q.trim() ? 'Searching…' : 'Type to search';
      await searchReplace.search(q, { matchCase: caseChk.checked });
      if (token !== searchToken) return; // a newer search is in flight
      render();
    };

    const schedule = () => { clearTimeout(timer); timer = setTimeout(runSearch, 220); };

    findInp.addEventListener('input', schedule);
    caseChk.addEventListener('change', runSearch);
    findInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(timer);
        if (searchReplace.matches.length === 0) { runSearch(); return; }
        (e.shiftKey ? searchReplace.prevMatch() : searchReplace.nextMatch());
        render();
      }
    });
    prevBtn.onclick = () => { searchReplace.prevMatch(); render(); };
    nextBtn.onclick = () => { searchReplace.nextMatch(); render(); };

    repOneBtn.onclick = () => {
      searchReplace.replaceCurrent(replaceInp.value);
      render();
    };
    repAllBtn.onclick = () => {
      const count = searchReplace.replaceAll(findInp.value, replaceInp.value);
      if (count > 0) Toast.success(`Replaced ${count} occurrence${count === 1 ? '' : 's'}`);
      render();
    };

    render();
    // Re-open with a previous query (panel is re-rendered when switching tools).
    setTimeout(() => findInp.focus(), 30);
  }

  static insertStampAnnotation(text, color) {
    const state = store.getState();
    let pageNum = state.currentPage || 1;
    if (state.deletedPages.has(pageNum)) {
      for (let p = 1; p <= state.pageCount; p++) {
        if (!state.deletedPages.has(p)) {
          pageNum = p;
          break;
        }
      }
    }

    const cvs = document.createElement('canvas');
    cvs.width = 300;
    cvs.height = 100;
    const ctx = cvs.getContext('2d');
    ctx.clearRect(0, 0, 300, 100);

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 284, 84);

    ctx.font = 'bold 28px Helvetica, Arial, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 150, 50);
    ctx.restore();

    const dataUrl = cvs.toDataURL('image/png');
    const ann = {
      id: uid('stamp'),
      type: 'image',
      dataUrl,
      x: 0.35,
      y: 0.15,
      width: 0.3,
      height: 0.1
    };

    store.addAnnotation(pageNum, ann);
    Toast.success(`Placed ${text} stamp on page ${pageNum}`);
  }
}
