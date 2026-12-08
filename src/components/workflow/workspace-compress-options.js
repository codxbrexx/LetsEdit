import { COMPRESSION_LEVELS, maxCompressionStrength } from '../../core/engine/operations/compress-ops.js';

export function renderCompressionSlider(id, files, requested = COMPRESSION_LEVELS.recommended) {
  const max = files.reduce((limit, file) => Math.max(
    limit, maxCompressionStrength(file.bytes?.byteLength ?? file.size, file.pageCount)
  ), 0);
  const value = Math.min(requested, max);
  const hint = max === 0
    ? 'Only lossless optimization is available at this size per page.'
    : files.length > 1
      ? 'Each PDF has its own limit based on its size per page.'
      : 'The maximum strength depends on the PDF’s size per page.';
  return `
    <div class="workflow-options-group compression-slider">
      <label for="${id}" class="workflow-options-label">Compression strength</label>
      <input type="range" id="${id}" min="0" max="${max}" step="1" value="${value}"
        ${max === 0 ? 'disabled' : ''} aria-describedby="${id}-hint"
        aria-valuetext="${compressionStrengthLabel(value)}" />
      ${max > 0 ? '<div class="compression-slider-labels"><span>Lossless</span><span>More compression</span></div>' : ''}
      <output for="${id}">${compressionStrengthLabel(value)}</output>
      <p id="${id}-hint">${hint} Actual savings are shown after processing.</p>
    </div>
  `;
}

function compressionStrengthLabel(value) {
  return Number(value) === 0 ? 'Lossless' : `${value} / 100 strength`;
}

export function bindCompressionSlider(container, id, onChange) {
  const slider = container.querySelector(`#${id}`);
  if (!slider) return;
  slider.oninput = () => {
    const strength = slider.valueAsNumber;
    const label = compressionStrengthLabel(strength);
    container.querySelector(`output[for="${id}"]`).textContent = label;
    slider.setAttribute('aria-valuetext', label);
    onChange(strength);
  };
}
