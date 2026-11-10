/**
 * Advanced Document Search & Replace Engine
 * Supports literal text, case-sensitivity, regular expressions, Next/Prev navigation with
 * viewport auto-scrolling, active match highlighting, and single or batch replacement.
 */

import { pdfEngine } from '../core/pdf-engine.js';
import { store } from '../core/state-store.js';
import { uid } from '../utils/helpers.js';
import { Toast } from '../components/toast.js';
import { TextClustering } from '../core/canvas/text-clustering.js';
import { getCssFontFamily } from '../core/font-registry.js';
import { geometryFromCluster, measureTextPx, BASELINE_RATIO, LINE_HEIGHT } from '../core/canvas/text-geometry.js';

export class SearchReplaceTool {
  constructor() {
    this.matches = [];
    this.currentMatchIndex = -1;
  }

  async search(query, options = {}) {
    this.clearHighlights();
    this.matches = [];
    this.currentMatchIndex = -1;

    if (!query || query.trim() === '') return { total: 0, current: 0 };

    const state = store.getState();
    const isRegex = !!options.isRegex;
    const matchCase = !!options.matchCase;

    let regex;
    try {
      if (isRegex) {
        regex = new RegExp(query, matchCase ? 'g' : 'gi');
      } else {
        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        regex = new RegExp(escaped, matchCase ? 'g' : 'gi');
      }
    } catch (err) {
      Toast.error('Invalid regular expression: ' + err.message);
      return { total: 0, current: 0 };
    }

    const pageOrder = state.pageOrder && state.pageOrder.length > 0
      ? state.pageOrder
      : Array.from({ length: state.pageCount }, (_, i) => i + 1);

    for (const p of pageOrder) {
      if (state.deletedPages.has(p)) continue;
      const source = store.getPageSource(p);
      if (!source) continue; // inserted blank page has no text
      const page = await pdfEngine.getPage(source);
      const { items, viewport } = await pdfEngine.extractTextItems(page, state.scale, state.pageRotations[p] || 0);
      const clusters = TextClustering.clusterTextItems(items, viewport, state.scale);

      for (const cluster of clusters) {
        if (!cluster.str) continue;
        const text = cluster.str;

        // Reset regex state for global flag
        regex.lastIndex = 0;
        let match;
        while ((match = regex.exec(text)) !== null) {
          if (match[0].length === 0) { regex.lastIndex++; continue; } // avoid zero-width regex loops
          // Position the match with real glyph metrics (proportional fonts), scaled to the cluster's true width
          const fontCss = getCssFontFamily(cluster.fontId);
          const fullW = measureTextPx(text, fontCss, cluster.fontSize, cluster.isBold) || 1;
          const beforeW = measureTextPx(text.slice(0, match.index), fontCss, cluster.fontSize, cluster.isBold);
          const matchWNat = measureTextPx(match[0], fontCss, cluster.fontSize, cluster.isBold);
          const ratio = cluster.width / fullW;
          const matchX = cluster.vx + beforeW * ratio;
          const matchW = Math.max(6, matchWNat * ratio);

          this.matches.push({
            id: uid('m'),
            pageNum: p,
            matchedText: match[0],
            fullItemText: text,
            x: matchX,
            y: cluster.top,
            width: matchW,
            height: cluster.height,
            cluster,
            zoom: state.scale
          });

          if (!regex.global) break;
        }
      }
    }

    this.highlightMatches();

    if (this.matches.length > 0) {
      this.currentMatchIndex = 0;
      this.focusMatch(0);
    }

    return { total: this.matches.length, current: this.matches.length > 0 ? 1 : 0 };
  }

  highlightMatches() {
    if (typeof document === 'undefined') return;
    this.matches.forEach((m, idx) => {
      const pageWrap = document.getElementById(`page-wrap-${m.pageNum}`);
      if (!pageWrap) return;
      const overlay = pageWrap.querySelector('.pdf-dom-layer');
      if (!overlay) return;

      const hl = document.createElement('div');
      hl.className = 'search-match-highlight';
      hl.id = `match-hl-${idx}`;
      hl.style.left = `${m.x}px`;
      hl.style.top = `${m.y}px`;
      hl.style.width = `${m.width}px`;
      hl.style.height = `${m.height}px`;
      hl.dataset.matchIdx = idx;

      hl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.focusMatch(idx);
      });

      overlay.appendChild(hl);
    });
  }

  focusMatch(index) {
    if (this.matches.length === 0) return { current: 0, total: 0 };

    this.currentMatchIndex = (index + this.matches.length) % this.matches.length;
    const m = this.matches[this.currentMatchIndex];

    if (typeof document !== 'undefined') {
      document.querySelectorAll('.search-match-highlight').forEach(el => {
        el.classList.remove('active-match');
      });

      const activeEl = document.getElementById(`match-hl-${this.currentMatchIndex}`);
      if (activeEl) {
        activeEl.classList.add('active-match');
        if (typeof activeEl.scrollIntoView === 'function') {
          activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }

    return { current: this.currentMatchIndex + 1, total: this.matches.length };
  }

  nextMatch() {
    return this.focusMatch(this.currentMatchIndex + 1);
  }

  prevMatch() {
    return this.focusMatch(this.currentMatchIndex - 1);
  }

  /** Build the text annotation that visually replaces one match (same font, size and baseline). */
  buildReplacement(m, replaceText) {
    let w = 600;
    let h = 800;
    if (typeof document !== 'undefined') {
      const pageWrap = document.getElementById(`page-wrap-${m.pageNum}`);
      if (pageWrap) {
        w = pageWrap.clientWidth || 600;
        h = pageWrap.clientHeight || 800;
      }
    }
    // Matches built without a source cluster (e.g. programmatically) fall back to the match box itself.
    const c = m.cluster || { vx: m.x, vy: m.y + m.height, top: m.y, width: m.width, height: m.height, fontSize: m.height, fontId: 'Helvetica', isBold: false };
    const geo = geometryFromCluster({ ...c, vx: m.x }, w, h, m.zoom || 1, { padY: 2 });
    const fontCss = getCssFontFamily(c.fontId);
    const newW = measureTextPx(replaceText, fontCss, c.fontSize, c.isBold);
    return {
      id: uid('text'),
      type: 'text',
      text: replaceText,
      replacedText: m.matchedText,
      // How much of the original line the match occupied (pt) - used to pad the purged glyphs so the rest of the line doesn't shift
      replacedWidthPt: m.width / (m.zoom || 1),
      x: geo.x,
      y: geo.y,
      width: (Math.max(newW, m.width) + 6) / w,
      coverWidth: (m.width + 4) / w,
      height: geo.height,
      fontSize: geo.fontSize,
      fontId: c.fontId,
      fontFamily: c.fontId,
      bold: c.isBold,
      color: '#000000',
      hasUnderlay: true
    };
  }

  replaceCurrent(replaceText) {
    if (this.currentMatchIndex < 0 || this.currentMatchIndex >= this.matches.length) {
      Toast.info('No active match to replace');
      return null;
    }

    const m = this.matches[this.currentMatchIndex];
    store.addAnnotation(m.pageNum, this.buildReplacement(m, replaceText));

    // Remove current match from list and re-index
    if (typeof document !== 'undefined') {
      const activeEl = document.getElementById(`match-hl-${this.currentMatchIndex}`);
      if (activeEl) activeEl.remove();
    }

    this.matches.splice(this.currentMatchIndex, 1);
    this.clearHighlights();
    this.highlightMatches();

    if (this.matches.length > 0) {
      return this.focusMatch(this.currentMatchIndex);
    } else {
      this.currentMatchIndex = -1;
      return { current: 0, total: 0 };
    }
  }

  replaceAll(searchQuery, replaceText, options = {}) {
    if (this.matches.length === 0) {
      Toast.info('No matches found to replace');
      return 0;
    }

    let count = 0;
    for (const m of this.matches) {
      store.addAnnotation(m.pageNum, this.buildReplacement(m, replaceText));
      count++;
    }

    this.clearHighlights();
    this.matches = [];
    this.currentMatchIndex = -1;
    return count;
  }

  clearHighlights() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.search-match-highlight').forEach(el => el.remove());
  }
}

export const searchReplace = new SearchReplaceTool();
