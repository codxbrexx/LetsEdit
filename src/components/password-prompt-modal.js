/**
 * Password prompt for protected PDFs (Sejda-style "This PDF is password protected").
 * promptForPdfPassword() resolves with the password the verifier accepted, or null if cancelled.
 */

import { escapeHtml } from '../utils/pdfjs-helpers.js';

/**
 * @param {{fileName: string, verify: (password:string)=>Promise<any>}} opts
 *   verify must resolve for a correct password and throw for a wrong one.
 * @returns {Promise<{password:string, result:any}|null>}
 */
export function promptForPdfPassword({ fileName, verify }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pwd-prompt-title');
    backdrop.innerHTML = `
      <div class="modal-dialog" style="max-width: 440px;">
        <div class="modal-header">
          <div style="display:flex; align-items:center; gap:10px;">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#30050d" stroke-width="2" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
            <h3 id="pwd-prompt-title">This PDF is password protected</h3>
          </div>
        </div>
        <form class="modal-body" id="pwd-prompt-form" autocomplete="off">
          <p style="margin:0 0 14px; font-size:13.5px; color:var(--text-muted); line-height:1.5;">
            Enter the password to open <strong style="color:var(--text-main); word-break:break-all;">${escapeHtml(fileName)}</strong>.
            Your file and password stay in your browser and are never uploaded.
          </p>
          <input type="password" id="pwd-prompt-input" class="form-input" placeholder="Document password" autocomplete="current-password" style="width:100%;" />
          <div id="pwd-prompt-error" role="alert" style="min-height:18px; margin-top:8px; font-size:12.5px; color:#dc2626; font-weight:600;"></div>
          <div style="padding-top:16px; display:flex; gap:10px; justify-content:flex-end;">
            <button type="button" class="btn btn-outline" id="pwd-prompt-cancel">Skip this file</button>
            <button type="submit" class="btn btn-primary" id="pwd-prompt-ok">Unlock</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(backdrop);

    const input = backdrop.querySelector('#pwd-prompt-input');
    const err = backdrop.querySelector('#pwd-prompt-error');
    const ok = backdrop.querySelector('#pwd-prompt-ok');
    const close = (value) => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    document.addEventListener('keydown', onKey, true);

    backdrop.querySelector('#pwd-prompt-cancel').onclick = () => close(null);
    backdrop.querySelector('#pwd-prompt-form').onsubmit = async (e) => {
      e.preventDefault();
      const password = input.value;
      ok.disabled = true;
      ok.textContent = 'Unlocking…';
      err.textContent = '';
      try {
        const result = await verify(password);
        close({ password, result });
      } catch (ex) {
        ok.disabled = false;
        ok.textContent = 'Unlock';
        err.textContent = ex?.code === 'WRONG_PASSWORD' ? 'Incorrect password. Please try again.' : (ex?.message || 'Could not unlock this file.');
        input.select();
      }
    };
    setTimeout(() => input.focus(), 30);
  });
}
