import { store } from '../core/state-store.js';
import { pdfEngine } from '../core/pdf-engine.js';
import { Toast } from './toast.js';
import { downloadBlob, formatFileSize } from '../utils/helpers.js';
import { bindCompressionSlider, renderCompressionSlider } from './workflow/workspace-compress-options.js';

export class CompressModal {
  constructor() {
    this.modal = null;
    this.job = null;
    if (typeof document !== 'undefined') this.init();
  }

  init() {
    this.modal = document.createElement('div');
    this.modal.className = 'modal-backdrop';
    this.modal.id = 'compress-modal';
    this.modal.style.display = 'none';
    this.modal.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="compress-title" style="max-width: 520px;">
        <div class="modal-header">
          <h3 id="compress-title">Compress PDF</h3>
          <button class="modal-close-btn" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body">
          <p id="compress-orig-size"></p>
          <div id="compress-slider-slot"></div>
          <label>
            <input type="checkbox" id="compress-strip-meta" />
            Remove document metadata
          </label>
          <p id="compress-result" role="status"></p>
        </div>
        <div class="modal-footer">
          <button class="btn btn-outline" id="btn-compress-cancel">Close</button>
          <button class="btn btn-outline" id="btn-compress-apply" hidden>Apply to Document</button>
          <button class="btn btn-outline" id="btn-compress-download" hidden>Download PDF</button>
          <button class="btn btn-primary" id="btn-compress-run">Compress PDF</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.modal);
    this.modal.querySelector('.modal-close-btn').onclick = () => this.hide();
    this.modal.querySelector('#btn-compress-cancel').onclick = () => this.hide();
    this.modal.querySelector('#btn-compress-run').onclick = () => this.compress();
    this.modal.querySelector('#btn-compress-apply').onclick = () => this.apply();
    this.modal.querySelector('#compress-strip-meta').onchange = () => this.clearResult();
    this.modal.querySelector('#btn-compress-download').onclick = () => {
      const job = this.job;
      if (!job?.result) return;
      const name = job.filename.replace(/\.pdf$/i, '') + '_compressed.pdf';
      downloadBlob(new Blob([job.result.bytes], { type: 'application/pdf' }), name);
    };
  }

  clearResult() {
    if (this.job) this.job.result = null;
    this.modal.querySelector('#compress-result').textContent = '';
    this.modal.querySelector('#btn-compress-download').hidden = true;
    this.modal.querySelector('#btn-compress-apply').hidden = true;
  }

  async show() {
    if (!this.modal) return;
    const state = store.getState();
    if (!state.pdfBytes) {
      Toast.error('No document loaded');
      return;
    }
    const job = {
      source: state.pdfBytes,
      filename: state.filename || 'Document.pdf',
      version: store.editVersion,
      hasEdits: store.hasEdits()
    };
    this.job = job;
    this.clearResult();
    const sliderSlot = this.modal.querySelector('#compress-slider-slot');
    sliderSlot.replaceChildren();
    const fileInfo = this.modal.querySelector('#compress-orig-size');
    fileInfo.textContent = job.filename;
    const run = this.modal.querySelector('#btn-compress-run');
    const metadata = this.modal.querySelector('#compress-strip-meta');
    run.disabled = true;
    run.textContent = 'Compress PDF';
    metadata.disabled = true;
    metadata.checked = false;
    this.modal.style.display = 'flex';

    try {
      const bytes = job.hasEdits ? await pdfEngine.exportPdf(state) : job.source;
      if (this.job !== job) return;
      job.bytes = bytes;
      fileInfo.textContent = `${job.filename} · ${formatFileSize(bytes.byteLength)}`;
      const pageCount = state.pageOrder.length || state.pageCount;
      sliderSlot.innerHTML = renderCompressionSlider('studio-compression-strength', [{ bytes, pageCount }]);
      bindCompressionSlider(sliderSlot, 'studio-compression-strength', () => this.clearResult());
      run.disabled = false;
      metadata.disabled = false;
    } catch (err) {
      if (this.job === job) this.modal.querySelector('#compress-result').textContent = err.message;
    }
  }

  async compress() {
    const job = this.job;
    if (!job?.bytes) return;
    this.clearResult();
    const slider = this.modal.querySelector('#studio-compression-strength');
    const metadata = this.modal.querySelector('#compress-strip-meta');
    const run = this.modal.querySelector('#btn-compress-run');
    const strength = slider.valueAsNumber;
    run.disabled = metadata.disabled = slider.disabled = true;
    run.textContent = 'Compressing…';
    const status = this.modal.querySelector('#compress-result');

    try {
      const result = await pdfEngine.compressPdf(job.bytes, { strength, removeMetadata: metadata.checked });
      if (this.job !== job) return;
      job.result = result;
      if (result.hasSignature) {
        status.textContent = 'The original PDF is ready to download with its digital signature intact.';
      } else if (result.keptOriginal) {
        status.textContent = 'This setting could not reduce the file size. The download contains the original PDF.';
      } else {
        status.textContent = `Reduced from ${formatFileSize(result.originalSize)} to ${formatFileSize(result.compressedSize)}.`;
      }
      this.modal.querySelector('#btn-compress-download').hidden = false;
      this.modal.querySelector('#btn-compress-apply').hidden = job.hasEdits || result.keptOriginal;
    } catch (err) {
      if (this.job === job) status.textContent = `Compression failed. ${err.message}`;
    } finally {
      if (this.job === job) {
        run.disabled = metadata.disabled = false;
        slider.disabled = Number(slider.max) === 0;
        run.textContent = 'Compress PDF';
      }
    }
  }

  async apply() {
    const job = this.job;
    if (!job?.result || job.hasEdits) return;
    if (store.getState().pdfBytes !== job.source || store.editVersion !== job.version) {
      Toast.error('The open document has changed. Compress it again to apply a new result.');
      return;
    }

    const button = this.modal.querySelector('#btn-compress-apply');
    button.disabled = true;
    try {
      const bytes = job.result.bytes;
      const info = await pdfEngine.loadPdf(bytes);
      store.setDocument(bytes, job.filename, info.numPages);
      this.hide();
      Toast.success('Compressed PDF loaded in workspace');
    } catch (err) {
      Toast.error(`Could not open compressed PDF. ${err.message}`);
    } finally {
      button.disabled = false;
    }
  }

  hide() {
    this.job = null;
    if (this.modal) this.modal.style.display = 'none';
  }
}

export const compressModal = new CompressModal();
