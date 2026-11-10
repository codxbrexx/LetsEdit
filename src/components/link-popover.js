/**
 * Inline link editor (replaces the blocking browser prompt()).
 * A link points at either a web address (http, https, mailto, tel) or a page of the document.
 */

import { escapeHtml } from '../utils/pdfjs-helpers.js';

const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/**
 * Normalise what the user typed into a safe URL, or return null if it is not acceptable.
 * Anything with a scheme other than http/https/mailto/tel (javascript:, data:, file: ...) is rejected.
 */
export function normalizeLinkUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]*\.[^/:]*:\d+(\/|$)/.test(text);
  const candidate = hasScheme ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    if (!ALLOWED_SCHEMES.has(url.protocol)) return null;
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Open the popover. Returns a function that closes it.
 * @param {{rect: DOMRect, initial?: {targetType:'url'|'page', url?:string, pageTarget?:number},
 *          pageCount: number, onSubmit: (link:{targetType:string,url?:string,pageTarget?:number})=>void,
 *          onCancel?: ()=>void, onDelete?: ()=>void}} opts
 */
export function openLinkPopover({ rect, initial = {}, pageCount = 1, onSubmit, onCancel, onDelete }) {
  document.getElementById('link-popover')?.remove();

  let mode = initial.targetType === 'page' ? 'page' : 'url';
  const pop = document.createElement('div');
  pop.id = 'link-popover';
  pop.className = 'link-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Link target');
  pop.innerHTML = `
    <div class="link-popover-tabs" role="tablist">
      <button type="button" class="link-tab" data-mode="url" role="tab">Web address</button>
      <button type="button" class="link-tab" data-mode="page" role="tab">Page in this document</button>
    </div>
    <form class="link-popover-form" novalidate>
      <input class="link-input" type="text" autocomplete="off" spellcheck="false" aria-label="Link target" />
      <div class="link-error" role="alert"></div>
      <div class="link-actions">
        ${onDelete ? '<button type="button" class="btn btn-sm btn-outline link-delete">Remove link</button>' : '<span></span>'}
        <span class="link-actions-right">
          <button type="button" class="btn btn-sm btn-outline link-cancel">Cancel</button>
          <button type="submit" class="btn btn-sm btn-primary link-apply">Apply</button>
        </span>
      </div>
    </form>`;
  document.body.appendChild(pop);

  const input = pop.querySelector('.link-input');
  const error = pop.querySelector('.link-error');

  const place = () => {
    const w = pop.offsetWidth || 320;
    const h = pop.offsetHeight || 150;
    let left = rect.left;
    let top = rect.bottom + 8;
    if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
    if (left < 12) left = 12;
    if (top + h > window.innerHeight - 12) top = Math.max(12, rect.top - h - 8);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  };

  const renderMode = () => {
    pop.querySelectorAll('.link-tab').forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (mode === 'url') {
      input.type = 'text';
      input.placeholder = 'example.com or https://example.com';
      input.removeAttribute('min'); input.removeAttribute('max');
      if (initial.targetType === 'url' && initial.url && !input.dataset.touched) input.value = initial.url;
      else if (!input.dataset.touched) input.value = '';
    } else {
      input.type = 'number';
      input.min = '1'; input.max = String(pageCount);
      input.placeholder = `1 - ${pageCount}`;
      if (initial.targetType === 'page' && initial.pageTarget && !input.dataset.touched) input.value = String(initial.pageTarget);
      else if (!input.dataset.touched) input.value = '';
    }
    error.textContent = '';
    place();
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('mousedown', onOutside, true);
    pop.remove();
  };
  const cancel = () => { close(); onCancel?.(); };

  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } };
  const onOutside = (e) => { if (!pop.contains(e.target)) cancel(); };
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0);

  pop.querySelectorAll('.link-tab').forEach((b) => {
    b.onclick = () => { mode = b.dataset.mode; input.dataset.touched = ''; renderMode(); input.focus(); };
  });
  input.addEventListener('input', () => { input.dataset.touched = '1'; error.textContent = ''; });
  pop.querySelector('.link-cancel').onclick = cancel;
  const del = pop.querySelector('.link-delete');
  if (del) del.onclick = () => { close(); onDelete(); };

  pop.querySelector('.link-popover-form').onsubmit = (e) => {
    e.preventDefault();
    if (mode === 'page') {
      const n = parseInt(input.value, 10);
      if (!Number.isInteger(n) || n < 1 || n > pageCount) {
        error.textContent = `Enter a page number between 1 and ${pageCount}.`;
        return;
      }
      close();
      onSubmit({ targetType: 'page', pageTarget: n, url: undefined });
    } else {
      const url = normalizeLinkUrl(input.value);
      if (!url) {
        error.innerHTML = escapeHtml('Enter a valid web address (http, https, mailto or tel).');
        return;
      }
      close();
      onSubmit({ targetType: 'url', url, pageTarget: undefined });
    }
  };

  renderMode();
  input.focus();
  input.select();
  return close;
}
