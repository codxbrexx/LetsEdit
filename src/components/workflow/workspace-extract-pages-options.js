/**
 * Extract Pages options (Sejda "Extract pages" behaviour): type a range, use a quick pick, or click page numbers.
 * Everything is validated live with the same parser the engine uses, so what the panel says is what you get.
 */
import { parsePageRange, compressRanges, PageRangeError } from '../../utils/page-range.js';

const MAX_GRID_BUTTONS = 300;

export function renderExtractPagesOptionsHtml(manager) {
  const primary = manager.uploadedFiles[0] || {};
  const pageCount = primary.pageCount || 1;
  const range = manager.extractRange ?? '1';
  const grid = pageCount <= MAX_GRID_BUTTONS
    ? Array.from({ length: pageCount }, (_, i) => `<button type="button" class="extract-page-cell" data-page="${i + 1}" aria-pressed="false">${i + 1}</button>`).join('')
    : '';

  return `
    <div class="workflow-options-group">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <label class="workflow-options-label" style="margin:0;" for="extract-range-input">Pages to extract</label>
        <span style="font-size:11px;font-weight:600;color:var(--primary);background:rgba(48,5,13,0.08);padding:2px 8px;border-radius:12px;">${pageCount} total page${pageCount === 1 ? '' : 's'}</span>
      </div>
      <input type="text" id="extract-range-input" class="input-sm" autocomplete="off" spellcheck="false"
        style="width:100%;padding:8px 12px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-card);color:var(--text-main);"
        value="${String(range).replace(/"/g, '&quot;')}" placeholder="e.g. 1-3, 5, 8-" />
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;">
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="all">All</button>
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="odd">Odd</button>
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="even">Even</button>
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="first">First</button>
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="last">Last</button>
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="invert">Invert</button>
        <button type="button" class="btn btn-xs btn-outline extract-quick" data-quick="clear">Clear</button>
      </div>
      <div id="extract-range-status" role="status" aria-live="polite" style="font-size:12px;min-height:18px;margin-bottom:8px;"></div>
      ${grid ? `<div id="extract-page-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(34px,1fr));gap:4px;max-height:220px;overflow:auto;padding:2px;">${grid}</div>` : ''}
      <span style="font-size:11px;color:var(--text-muted);display:block;margin-top:8px;line-height:1.5;">
        Selected pages are copied, in document order, into <strong>one</strong> new PDF. Use <code>5-</code> for "page 5 to the end" and <code>last</code> for the final page.
      </span>
    </div>
    <style>
      .extract-page-cell{padding:6px 0;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-card);color:var(--text-main);font-size:12px;cursor:pointer}
      .extract-page-cell:hover{border-color:var(--primary)}
      .extract-page-cell[aria-pressed="true"]{background:var(--primary);color:#fff;border-color:var(--primary)}
    </style>
  `;
}

/** Resolve the manager's current range. Returns {pages} or {error}. */
export function resolveExtractRange(manager) {
  const total = manager.uploadedFiles[0]?.pageCount || 1;
  if (!String(manager.extractRange ?? '1').trim()) return { error: 'Choose at least one page to extract.', total };
  try {
    return { pages: parsePageRange(manager.extractRange ?? '1', total), total };
  } catch (e) {
    if (e instanceof PageRangeError) return { error: e.message, total };
    throw e;
  }
}

export function bindExtractPagesEvents(manager) {
  const c = manager.container;
  const input = c?.querySelector('#extract-range-input');
  if (!input) return;
  const status = c.querySelector('#extract-range-status');
  const cells = [...c.querySelectorAll('.extract-page-cell')];
  const execBtn = () => c.querySelector('#btn-workspace-execute');

  const refresh = () => {
    const res = resolveExtractRange(manager);
    const selected = new Set(res.pages || []);
    cells.forEach((cell) => cell.setAttribute('aria-pressed', selected.has(Number(cell.dataset.page) - 1) ? 'true' : 'false'));
    if (res.error) {
      status.style.color = '#dc2626';
      status.textContent = res.error;
    } else {
      status.style.color = 'var(--text-muted)';
      const n = res.pages.length;
      status.textContent = `${n} page${n === 1 ? '' : 's'} selected${n <= 12 ? `: ${res.pages.map((p) => p + 1).join(', ')}` : ''}`;
    }
    const btn = execBtn();
    if (btn) {
      btn.disabled = !!res.error;
      const label = btn.querySelector('span');
      if (label) label.textContent = manager.getExecuteButtonLabel();
    }
  };

  const setRange = (text) => {
    manager.extractRange = text;
    input.value = text;
    refresh();
  };

  input.oninput = () => {
    manager.extractRange = input.value;
    refresh();
  };

  cells.forEach((cell) => {
    cell.onclick = () => {
      const res = resolveExtractRange(manager);
      const set = new Set(res.pages || []);
      const idx = Number(cell.dataset.page) - 1;
      if (set.has(idx)) set.delete(idx); else set.add(idx);
      setRange(compressRanges([...set]));
    };
  });

  c.querySelectorAll('.extract-quick').forEach((btn) => {
    btn.onclick = () => {
      const total = manager.uploadedFiles[0]?.pageCount || 1;
      const quick = btn.dataset.quick;
      if (quick === 'all') setRange(`1-${total}`);
      else if (quick === 'odd') setRange('odd');
      else if (quick === 'even') setRange(total > 1 ? 'even' : '');
      else if (quick === 'first') setRange('1');
      else if (quick === 'last') setRange(String(total));
      else if (quick === 'clear') setRange('');
      else if (quick === 'invert') {
        const res = resolveExtractRange(manager);
        const set = new Set(res.pages || []);
        setRange(compressRanges(Array.from({ length: total }, (_, i) => i).filter((i) => !set.has(i))));
      }
    };
  });

  refresh();
}
