/** Remove Annotations options: choose which kinds of annotation to strip. Links and form fields are kept unless asked. */
import { DEFAULT_ANNOTATION_GROUPS } from '../../core/engine/operations/annotation-ops.js';

const ROWS = [
  ['markup', 'Highlights, underline & strikeout', 'Text markup added in any PDF reader'],
  ['comments', 'Notes & text boxes', 'Sticky-note comments and typed text boxes'],
  ['drawings', 'Drawings & shapes', 'Freehand ink, lines, rectangles, ellipses, polygons'],
  ['stamps', 'Stamps & attachments', 'Image stamps and embedded file attachments'],
  ['links', 'Hyperlinks', 'Clickable links (kept by default)']
];

export function renderAnnotationsOptionsHtml(manager) {
  const groups = manager.annotGroups || DEFAULT_ANNOTATION_GROUPS;
  return `
    <div class="workflow-options-group">
      <label class="workflow-options-label">Remove these annotations</label>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${ROWS.map(([key, title, hint]) => `
          <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;color:var(--text-main);cursor:pointer;padding:8px 10px;background:var(--bg-surface);border-radius:8px;border:1px solid var(--border-subtle);">
            <input type="checkbox" class="annot-group-chk" data-group="${key}" ${groups.includes(key) ? 'checked' : ''} style="margin-top:2px;" />
            <div><strong style="display:block;">${title}</strong><span style="font-size:11px;color:var(--text-muted);">${hint}</span></div>
          </label>`).join('')}
      </div>
      <span style="font-size:11px;color:var(--text-muted);display:block;margin-top:10px;line-height:1.5;">
        Form fields and page content are never touched. To merge form answers into the page, use <strong>Flatten</strong>.
      </span>
    </div>`;
}

export function bindAnnotationsEvents(manager) {
  const boxes = [...manager.container.querySelectorAll('.annot-group-chk')];
  const sync = () => {
    manager.annotGroups = boxes.filter((b) => b.checked).map((b) => b.dataset.group);
    const btn = manager.container.querySelector('#btn-workspace-execute');
    if (btn) btn.disabled = manager.annotGroups.length === 0;
  };
  boxes.forEach((b) => { b.onchange = sync; });
  sync();
}
