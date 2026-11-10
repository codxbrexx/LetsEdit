/**
 * Toast notifications.
 *  - messages are plain text (file names can never inject markup)
 *  - identical messages are merged into one toast with a "×N" counter instead of stacking
 *  - at most MAX_VISIBLE toasts are shown; the oldest is dropped first
 *  - errors stay longer; the container is an ARIA live region
 */

const MAX_VISIBLE = 3;
const DEFAULT_DURATION = { success: 2800, info: 3000, warning: 4500, error: 6500 };

export class Toast {
  static container = null;

  static init() {
    if (typeof document === 'undefined') return;
    if (!this.container) {
      this.container = document.createElement('div');
      this.container.className = 'toast-container';
      this.container.setAttribute('role', 'status');
      this.container.setAttribute('aria-live', 'polite');
      document.body.appendChild(this.container);
    }
  }

  static dismiss(item) {
    if (!item || !item.parentNode || item.dataset.closing) return;
    item.dataset.closing = '1';
    clearTimeout(item._timer);
    item.classList.add('toast-fadeout');
    setTimeout(() => item.remove(), 250);
  }

  static schedule(item, duration) {
    clearTimeout(item._timer);
    item._timer = setTimeout(() => Toast.dismiss(item), duration);
  }

  static show(message, type = 'info', duration) {
    if (typeof document === 'undefined') return;
    this.init();
    const text = String(message ?? '');
    const life = duration ?? DEFAULT_DURATION[type] ?? 3000;

    // Same message already on screen: bump a counter and restart its timer.
    const existing = Array.from(this.container.children).find(
      (el) => el.dataset.key === `${type}:${text}` && !el.dataset.closing
    );
    if (existing) {
      const n = (Number(existing.dataset.count) || 1) + 1;
      existing.dataset.count = String(n);
      let badge = existing.querySelector('.toast-count');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'toast-count';
        existing.querySelector('.toast-message').after(badge);
      }
      badge.textContent = `×${n}`;
      this.schedule(existing, life);
      return;
    }

    const icons = { success: '✓', error: '✕', info: 'ℹ', warning: '⚠' };
    const item = document.createElement('div');
    item.className = `toast-item toast-${type}`;
    item.dataset.key = `${type}:${text}`;

    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.textContent = icons[type] || 'ℹ';
    const msg = document.createElement('span');
    msg.className = 'toast-message';
    msg.textContent = text;
    const close = document.createElement('button');
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.innerHTML = '&times;';
    close.onclick = () => Toast.dismiss(item);
    item.append(icon, msg, close);

    this.container.appendChild(item);

    // Keep the stack short: drop the oldest beyond the cap.
    const live = Array.from(this.container.children).filter((el) => !el.dataset.closing);
    while (live.length > MAX_VISIBLE) Toast.dismiss(live.shift());

    this.schedule(item, life);
  }

  static success(msg, duration) { this.show(msg, 'success', duration); }
  static error(msg, duration) { this.show(msg, 'error', duration); }
  static info(msg, duration) { this.show(msg, 'info', duration); }
  static warning(msg, duration) { this.show(msg, 'warning', duration); }
}
