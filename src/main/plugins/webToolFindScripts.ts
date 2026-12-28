// 运行在隔离执行世界（isolated world）中的页内增强搜索与高亮引擎。
// 使用 Chromium 原生 CSS Custom Highlight API（零 DOM 修改，不破坏 React/Vue/ERP 站点），
// 配合 CSSOM 定位高亮框与右侧多色标记条，完全兼容严格 CSP 页面与深浅色主题。
import {
  WEB_TOOL_FIND_MAX_LIST_ITEMS,
  WEB_TOOL_FIND_MAX_MATCHES,
  type CompiledFindPattern
} from '../../shared/webToolFind'

export const WEB_TOOL_FIND_HIGHLIGHT_CSS = `
::highlight(mv-find-term-0) { background-color: rgba(250, 204, 21, 0.52); color: inherit; }
::highlight(mv-find-term-1) { background-color: rgba(56, 189, 248, 0.44); color: inherit; }
::highlight(mv-find-term-2) { background-color: rgba(74, 222, 128, 0.44); color: inherit; }
::highlight(mv-find-term-3) { background-color: rgba(192, 132, 252, 0.44); color: inherit; }
::highlight(mv-find-term-4) { background-color: rgba(251, 113, 133, 0.44); color: inherit; }
::highlight(mv-find-active) { background-color: #ff9500; color: #111827; }
`

// 浏览器原生 Cmd/Ctrl+F 透传检测：捕获阶段保存事件引用，在整轮 dispatch 结束后由主进程直接读取
// event.defaultPrevented（避免 Blink 在单个监听器后立即刷新微任务导致误判）；
// 网页自身消费快捷键时不抢占，未消费时回退打开 MarkVault DOM 搜索栏。
export function buildInstallFindKeyDelegationHookScript(): string {
  return `(() => {
    function attach(win) {
      try {
        if (!win || win.__mvFindKeyHookInstalled) return;
        win.__mvFindKeyHookInstalled = true;
        win.addEventListener('keydown', (e) => {
          const isMac = /mac/i.test((win.navigator && win.navigator.platform) || '');
          const mod = isMac ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && !e.metaKey);
          if (!mod || e.altKey || e.shiftKey || e.code !== 'KeyF') return;
          globalThis.__mvLastFindKey = { ts: Date.now(), event: e, consumed: false };
        }, true);
      } catch {}
    }
    attach(window);
    try {
      const frames = document.querySelectorAll('iframe');
      for (let i = 0; i < frames.length; i++) {
        try {
          if (frames[i].contentWindow) attach(frames[i].contentWindow);
        } catch {}
      }
    } catch {}
    return true;
  })();`
}

export function buildConsumeFindKeyOutcomeScript(sinceMs: number): string {
  const cutoff = Math.max(0, Math.floor(sinceMs))
  return `(() => {
    const rec = globalThis.__mvLastFindKey;
    if (!rec || rec.consumed || typeof rec.ts !== 'number' || (Date.now() - rec.ts) > ${cutoff}) {
      if (rec) rec.event = null;
      return { seen: false, prevented: false };
    }
    rec.consumed = true;
    const prevented = Boolean(rec.event && rec.event.defaultPrevented);
    rec.event = null;
    return { seen: true, prevented };
  })();`
}

export function buildReadSelectionForFindScript(): string {
  return `(() => {
    function readDocSelection(doc) {
      try {
        const active = doc.activeElement;
        if (active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && !/^(password|hidden)$/i.test(active.type || '')))) {
          const start = typeof active.selectionStart === 'number' ? active.selectionStart : 0;
          const end = typeof active.selectionEnd === 'number' ? active.selectionEnd : 0;
          if (end > start && typeof active.value === 'string') {
            return active.value.slice(start, end);
          }
        }
        const sel = doc.defaultView ? doc.defaultView.getSelection() : window.getSelection();
        const text = sel ? String(sel.toString() || '') : '';
        if (text.trim()) return text;
      } catch {
        // ignore
      }
      return '';
    }
    const mainText = readDocSelection(document);
    if (mainText.trim()) return mainText;
    try {
      const frames = document.querySelectorAll('iframe');
      for (const frame of frames) {
        try {
          if (frame.contentDocument) {
            const sub = readDocSelection(frame.contentDocument);
            if (sub.trim()) return sub;
          }
        } catch {
          // Cross-origin iframe
        }
      }
    } catch {
      // ignore
    }
    return '';
  })();`
}

const FIND_ENGINE_RUNTIME = `
const __MV_TERM_COLORS = ['#eab308', '#0ea5e9', '#22c55e', '#a855f7', '#f43f5e'];
const __MV_SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH',
  'OBJECT', 'EMBED', 'CANVAS', 'AUDIO', 'VIDEO', 'HEAD',
  'TITLE', 'META', 'LINK', 'OPTION', 'DATALIST'
]);
const __MV_BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'CAPTION', 'DD', 'DETAILS',
  'DIALOG', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER',
  'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN',
  'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD',
  'TFOOT', 'TH', 'THEAD', 'TR', 'UL'
]);
const __MV_HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const __MV_INLINE_FAST_TAGS = new Set([
  'SPAN', 'A', 'CODE', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'SMALL',
  'SUB', 'SUP', 'MARK', 'ABBR', 'CITE', 'Q', 'TIME', 'KBD', 'SAMP',
  'VAR', 'BDI', 'BDO', 'WBR', 'FONT', 'LABEL'
]);
const __MV_SEARCHABLE_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'number', 'tel']);

function __mvNormalizeSpaces(str) {
  return String(str || '').replace(/\\s+/g, ' ').trim();
}

function __mvIsElementVisible(el, win) {
  if (!el || el.nodeType !== 1) return false;
  if (el.hidden) return false;
  if (el.hasAttribute && el.hasAttribute('data-mv-find-overlay')) return false;
  if (typeof el.checkVisibility === 'function') {
    try {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    } catch {
      // fall through
    }
  }
  try {
    const style = (win || window).getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
  } catch {
    // ignore
  }
  return true;
}

function __mvIsBlockElement(el, win) {
  if (!el || el.nodeType !== 1) return false;
  if (__MV_BLOCK_TAGS.has(el.tagName)) return true;
  if (__MV_INLINE_FAST_TAGS.has(el.tagName)) return false;
  try {
    const display = (win || window).getComputedStyle(el).display;
    return display && !display.startsWith('inline') && display !== 'contents';
  } catch {
    return false;
  }
}

function __mvGetFrameOffset(frameEl) {
  if (!frameEl || !frameEl.isConnected) return { x: 0, y: 0 };
  try {
    const r = frameEl.getBoundingClientRect();
    return { x: r.left, y: r.top };
  } catch {
    return { x: 0, y: 0 };
  }
}

function __mvGetRawMatchRect(entry) {
  if (!entry) return null;
  try {
    if (entry.kind === 'input') {
      if (!entry.element || !entry.element.isConnected) return null;
      const r = entry.element.getBoundingClientRect();
      if (r.width < 1 && r.height < 1) return null;
      return r;
    }
    if (!entry.range || !entry.range.startContainer || !entry.range.startContainer.isConnected) return null;
    const rects = entry.range.getClientRects();
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].width > 0.5 || rects[i].height > 0.5) {
        return rects[i];
      }
    }
    const fallback = entry.range.getBoundingClientRect();
    if (!fallback || (fallback.width < 0.5 && fallback.height < 0.5)) return null;
    return fallback;
  } catch {
    return null;
  }
}

function __mvGetMatchViewportRect(entry) {
  const r = __mvGetRawMatchRect(entry);
  if (!r) return null;
  const offset = __mvGetFrameOffset(entry.frameEl);
  return { left: r.left + offset.x, top: r.top + offset.y, width: r.width, height: r.height };
}

function __mvIsClippedByNonScrollableAncestor(targetNode, rawRect, doc) {
  if (!targetNode || !rawRect || !doc) return false;
  try {
    const targetWin = doc.defaultView || window;
    let parent = targetNode.nodeType === 1 ? targetNode.parentElement : (targetNode.parentElement || null);
    while (parent && parent !== doc.body && parent !== doc.documentElement) {
      const style = targetWin.getComputedStyle(parent);
      if (style) {
        const oy = style.overflowY;
        const ox = style.overflowX;
        const hardClipY = oy === 'hidden' || oy === 'clip';
        const hardClipX = ox === 'hidden' || ox === 'clip';
        if (hardClipY || hardClipX) {
          const pr = parent.getBoundingClientRect();
          if (hardClipY && (pr.height <= 2 || rawRect.bottom <= pr.top + 1 || rawRect.top >= pr.bottom - 1)) {
            return true;
          }
          if (hardClipX && (pr.width <= 2 || rawRect.right <= pr.left + 1 || rawRect.left >= pr.right - 1)) {
            return true;
          }
        }
      }
      parent = parent.parentElement;
    }
  } catch {
    // ignore
  }
  return false;
}

function __mvIsMatchClippedByScrollAncestor(entry, rawRect) {
  if (!entry || !rawRect) return false;
  try {
    const targetWin = (entry.doc && entry.doc.defaultView) || window;
    const targetNode = entry.kind === 'input'
      ? entry.element
      : (entry.range && entry.range.startContainer
          ? (entry.range.startContainer.nodeType === 1 ? entry.range.startContainer : entry.range.startContainer.parentElement)
          : null);
    let parent = targetNode ? targetNode.parentElement : null;
    while (parent && parent !== entry.doc.body && parent !== entry.doc.documentElement) {
      const style = targetWin.getComputedStyle(parent);
      if (style) {
        const oy = style.overflowY;
        const ox = style.overflowX;
        const clipsY = oy === 'hidden' || oy === 'auto' || oy === 'scroll' || oy === 'clip' || oy === 'overlay';
        const clipsX = ox === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'clip' || ox === 'overlay';
        if (clipsY || clipsX) {
          const pr = parent.getBoundingClientRect();
          if (clipsY && (rawRect.bottom <= pr.top + 1 || rawRect.top >= pr.bottom - 1)) return true;
          if (clipsX && (rawRect.right <= pr.left + 1 || rawRect.left >= pr.right - 1)) return true;
        }
      }
      parent = parent.parentElement;
    }
  } catch {
    // ignore
  }
  return false;
}

function __mvEnsureOverlay() {
  const state = globalThis.__mvFindState;
  if (!state) return null;
  if (state.overlayHost && state.overlayHost.isConnected && state.spotlightEl && state.railEl) {
    return state;
  }
  try {
    const existing = document.querySelector('[data-mv-find-overlay="1"]');
    if (existing) existing.remove();
    const host = document.createElement('div');
    host.setAttribute('data-mv-find-overlay', '1');
    host.style.position = 'fixed';
    host.style.inset = '0';
    host.style.pointerEvents = 'none';
    host.style.zIndex = '2147483647';
    host.style.overflow = 'hidden';

    const root = host.attachShadow ? host.attachShadow({ mode: 'closed' }) : host;

    const spotlight = document.createElement('div');
    spotlight.style.position = 'fixed';
    spotlight.style.pointerEvents = 'none';
    spotlight.style.display = 'none';
    spotlight.style.borderRadius = '3px';
    spotlight.style.border = '1.5px solid #ff9500';
    spotlight.style.boxShadow = '0 0 0 2px rgba(255, 149, 0, 0.24), 0 1px 6px rgba(0, 0, 0, 0.14)';
    spotlight.style.backgroundColor = 'rgba(255, 149, 0, 0.12)';
    spotlight.style.boxSizing = 'border-box';

    const rail = document.createElement('div');
    rail.style.position = 'fixed';
    rail.style.top = '6px';
    rail.style.bottom = '6px';
    rail.style.right = '2px';
    rail.style.width = '7px';
    rail.style.pointerEvents = 'none';
    rail.style.display = 'none';
    rail.style.borderRadius = '999px';
    rail.style.overflow = 'hidden';

    root.appendChild(spotlight);
    root.appendChild(rail);
    (document.documentElement || document.body).appendChild(host);

    state.overlayHost = host;
    state.spotlightEl = spotlight;
    state.railEl = rail;

    if (!state.boundReposition) {
      let rafId = 0;
      const schedule = () => {
        if (rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          __mvPositionSpotlight(false);
        });
      };
      state.repositionHandler = schedule;
      state.cancelRepositionRaf = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      };
      window.addEventListener('scroll', schedule, true);
      window.addEventListener('resize', schedule, { passive: true });
      state.boundReposition = true;
    }
    return state;
  } catch {
    return null;
  }
}

function __mvRenderMinimap(matches, activeIndex) {
  const state = __mvEnsureOverlay();
  if (!state || !state.railEl) return;
  const rail = state.railEl;
  rail.textContent = '';
  if (!matches || matches.length === 0) {
    rail.style.display = 'none';
    return;
  }
  rail.style.display = 'block';
  const frag = document.createDocumentFragment();
  // Bucket non-active ticks to at most ~140 visual ticks so huge match counts stay ultra-lightweight.
  const seenBuckets = new Set();
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const ratio = typeof m.yRatio === 'number' ? Math.max(0, Math.min(1, m.yRatio)) : 0;
    const isActive = i === activeIndex;
    const bucket = Math.round(ratio * 160);
    const key = bucket + ':' + m.termIndex;
    if (!isActive && seenBuckets.has(key)) continue;
    if (!isActive) seenBuckets.add(key);

    const tick = document.createElement('div');
    tick.style.position = 'absolute';
    tick.style.left = isActive ? '0px' : '1px';
    tick.style.right = isActive ? '0px' : '1px';
    tick.style.top = (ratio * 100).toFixed(2) + '%';
    tick.style.height = isActive ? '4px' : '2px';
    tick.style.borderRadius = '2px';
    tick.style.backgroundColor = isActive ? '#ff9500' : (__MV_TERM_COLORS[m.termIndex % __MV_TERM_COLORS.length] || '#eab308');
    tick.style.opacity = isActive ? '1' : '0.82';
    tick.style.zIndex = isActive ? '2' : '1';
    if (isActive) {
      tick.style.boxShadow = '0 0 4px rgba(255, 149, 0, 0.75)';
    }
    frag.appendChild(tick);
  }
  rail.appendChild(frag);
}

function __mvPositionSpotlight(pulse) {
  const state = globalThis.__mvFindState;
  if (!state || !state.spotlightEl) return;
  const entry = state.matches && state.activeIndex >= 0 ? state.matches[state.activeIndex] : null;
  if (!entry) {
    state.spotlightEl.style.display = 'none';
    return;
  }
  const rawRect = __mvGetRawMatchRect(entry);
  if (!rawRect || __mvIsMatchClippedByScrollAncestor(entry, rawRect)) {
    state.spotlightEl.style.display = 'none';
    return;
  }
  const offset = __mvGetFrameOffset(entry.frameEl);
  const rect = { left: rawRect.left + offset.x, top: rawRect.top + offset.y, width: rawRect.width, height: rawRect.height };
  const vh = window.innerHeight || 0;
  const vw = window.innerWidth || 0;
  if (rect.top + rect.height < 0 || rect.top > vh || rect.left + rect.width < 0 || rect.left > vw) {
    state.spotlightEl.style.display = 'none';
    return;
  }
  const padX = entry.kind === 'input' ? 2 : 3;
  const padY = entry.kind === 'input' ? 2 : 2;
  const el = state.spotlightEl;
  el.style.display = 'block';
  el.style.left = Math.max(0, rect.left - padX) + 'px';
  el.style.top = Math.max(0, rect.top - padY) + 'px';
  el.style.width = Math.max(8, rect.width + padX * 2) + 'px';
  el.style.height = Math.max(12, rect.height + padY * 2) + 'px';
  if (pulse && typeof el.animate === 'function') {
    try {
      el.animate(
        [
          { transform: 'scale(1.14)', opacity: 0.95 },
          { transform: 'scale(1)', opacity: 1 }
        ],
        { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    } catch {
      // ignore
    }
  }
}

function __mvApplyActiveHighlight(activeIndex, shouldScroll) {
  const state = globalThis.__mvFindState;
  if (!state) return -1;
  const matches = state.matches || [];
  if (matches.length === 0 || activeIndex < 0 || activeIndex >= matches.length) {
    state.activeIndex = -1;
    if (typeof CSS !== 'undefined' && CSS.highlights) {
      try { CSS.highlights.delete('mv-find-active'); } catch {}
    }
    if (state.spotlightEl) state.spotlightEl.style.display = 'none';
    __mvRenderMinimap([], -1);
    return -1;
  }
  state.activeIndex = activeIndex;
  const entry = matches[activeIndex];

  if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
    try {
      CSS.highlights.delete('mv-find-active');
      if (entry.kind === 'range' && entry.range && entry.range.startContainer.isConnected && !entry.frameEl) {
        const activeHl = new Highlight(entry.range);
        activeHl.priority = 10;
        CSS.highlights.set('mv-find-active', activeHl);
      }
    } catch {
      // ignore
    }
  }

  // Also paint active highlight inside same-origin iframe if match lives in one
  for (const doc of (state.subDocs || [])) {
    try {
      const win = doc.defaultView;
      if (win && win.CSS && win.CSS.highlights) {
        win.CSS.highlights.delete('mv-find-active');
        if (entry.doc === doc && entry.kind === 'range' && entry.range && entry.range.startContainer.isConnected && typeof win.Highlight === 'function') {
          const subActiveHl = new win.Highlight(entry.range);
          subActiveHl.priority = 10;
          win.CSS.highlights.set('mv-find-active', subActiveHl);
        }
      }
    } catch {
      // ignore
    }
  }

  if (shouldScroll) {
    __mvScrollMatchIntoView(entry);
  }
  __mvPositionSpotlight(shouldScroll);
  __mvRenderMinimap(matches, activeIndex);
  if (shouldScroll) {
    window.requestAnimationFrame(() => __mvPositionSpotlight(false));
  }
  return activeIndex;
}

function __mvClamp(value, min, max) {
  if (max <= min) return min;
  return Math.max(min, Math.min(max, value));
}

function __mvIsScrollableOverflow(val) {
  return val === 'auto' || val === 'scroll' || val === 'overlay';
}

function __mvCanScrollDocument(doc, win, axis) {
  try {
    const se = doc.scrollingElement || doc.documentElement || doc.body;
    if (!se) return false;
    const htmlStyle = doc.documentElement ? win.getComputedStyle(doc.documentElement) : null;
    const bodyStyle = doc.body ? win.getComputedStyle(doc.body) : null;
    const prop = axis === 'x' ? 'overflowX' : 'overflowY';
    const htmlOv = htmlStyle ? htmlStyle[prop] : '';
    const bodyOv = bodyStyle ? bodyStyle[prop] : '';
    // App-shell SPAs (ERP/Vue/AntD/Element) lock html/body overflow to hidden/clip;
    // programmatic window.scrollTo on hidden roots permanently shoves top headers off-screen!
    if (htmlOv === 'hidden' || htmlOv === 'clip' || bodyOv === 'hidden' || bodyOv === 'clip') {
      return false;
    }
    if (axis === 'x') {
      return se.scrollWidth > (win.innerWidth || se.clientWidth) + 2;
    }
    return se.scrollHeight > (win.innerHeight || se.clientHeight) + 2;
  } catch {
    return false;
  }
}

function __mvScrollElementIntoScrollableAncestors(el, doc, win) {
  let parent = el ? el.parentElement : null;
  while (parent && parent !== doc.body && parent !== doc.documentElement) {
    try {
      const style = win.getComputedStyle(parent);
      const canY = style && __mvIsScrollableOverflow(style.overflowY) && parent.scrollHeight > parent.clientHeight + 2;
      if (canY) {
        const er = el.getBoundingClientRect();
        const pr = parent.getBoundingClientRect();
        if (er.top < pr.top + 16 || er.bottom > pr.bottom - 16) {
          const idealTop = pr.top + Math.max(16, pr.height * 0.35);
          parent.scrollTop = __mvClamp(parent.scrollTop + (er.top - idealTop), 0, parent.scrollHeight - parent.clientHeight);
        }
      }
    } catch {
      // ignore
    }
    parent = parent.parentElement;
  }
}

function __mvDetectStickyTopInset(container, win) {
  try {
    const cr = container.getBoundingClientRect();
    let maxInset = 0;
    const stickyEls = container.querySelectorAll('thead, [style*="sticky"]');
    for (let i = 0; i < Math.min(stickyEls.length, 6); i++) {
      const el = stickyEls[i];
      const st = win.getComputedStyle(el);
      if (st && st.position === 'sticky') {
        const er = el.getBoundingClientRect();
        if (er.top <= cr.top + 8 && er.height > 0 && er.height < cr.height * 0.4) {
          maxInset = Math.max(maxInset, er.bottom - cr.top);
        }
      }
    }
    return maxInset;
  } catch {
    return 0;
  }
}

function __mvDetectFixedTopHeaderInset(doc, win) {
  try {
    const vw = win.innerWidth || 0;
    if (vw < 40 || typeof doc.elementsFromPoint !== 'function') return 0;
    const probePoints = [vw * 0.5, vw * 0.25];
    let maxBottom = 0;
    for (const x of probePoints) {
      const els = doc.elementsFromPoint(x, 8);
      for (let i = 0; i < Math.min(els.length, 8); i++) {
        const el = els[i];
        if (!el || el === doc.body || el === doc.documentElement) continue;
        if (el.hasAttribute && el.hasAttribute('data-mv-find-overlay')) continue;
        const st = win.getComputedStyle(el);
        if (!st || (st.position !== 'fixed' && st.position !== 'sticky')) continue;
        const r = el.getBoundingClientRect();
        if (r.top <= 16 && r.height > 0 && r.height <= 120 && r.width >= vw * 0.45) {
          maxBottom = Math.max(maxBottom, r.bottom);
        }
      }
    }
    return maxBottom;
  } catch {
    return 0;
  }
}

function __mvScrollMatchIntoView(entry) {
  if (!entry) return;
  try {
    const targetDoc = entry.doc || document;
    const targetWin = targetDoc.defaultView || window;
    const targetNode = entry.kind === 'input'
      ? entry.element
      : (entry.range && entry.range.startContainer
          ? (entry.range.startContainer.nodeType === 1 ? entry.range.startContainer : entry.range.startContainer.parentElement)
          : null);
    if (!targetNode || !targetNode.isConnected) return;

    // Auto-open collapsed <details> ancestors so matches inside foldouts become visible before measuring
    let walker = targetNode.parentElement;
    while (walker && walker !== targetDoc.body && walker !== targetDoc.documentElement) {
      if (walker.tagName === 'DETAILS' && !walker.open) {
        walker.open = true;
      }
      walker = walker.parentElement;
    }

    // Step 1: Synchronously scroll ONLY explicitly scrollable inner containers (never overflow:hidden/clip!).
    // Also include <body> when <html> is overflow:hidden and <body> is the actual scrollable container.
    const topVh = targetWin.innerHeight || 0;
    const topVw = targetWin.innerWidth || 0;
    let handledByInnerY = false;
    let handledByInnerX = false;
    let lockedAppShellY = false;
    const htmlStyleRoot = targetDoc.documentElement ? targetWin.getComputedStyle(targetDoc.documentElement) : null;
    const htmlLockedY = Boolean(htmlStyleRoot && (htmlStyleRoot.overflowY === 'hidden' || htmlStyleRoot.overflowY === 'clip'));
    let parent = targetNode.parentElement;
    while (parent && parent !== targetDoc.documentElement) {
      const isBody = parent === targetDoc.body;
      if (isBody && !htmlLockedY) break;
      try {
        const style = targetWin.getComputedStyle(parent);
        const canY = style && __mvIsScrollableOverflow(style.overflowY) && parent.scrollHeight > parent.clientHeight + 2;
        const canX = style && __mvIsScrollableOverflow(style.overflowX) && parent.scrollWidth > parent.clientWidth + 2;
        if (!isBody && style && (style.overflowY === 'hidden' || style.overflowY === 'clip') && topVh > 0) {
          const prLock = parent.getBoundingClientRect();
          // Only treat as a viewport-locked app shell when bounded to the viewport height (not a tall wrapper).
          if (prLock.height >= topVh * 0.8 && prLock.height <= topVh + 32 && prLock.top >= -16 && prLock.top <= 32) {
            lockedAppShellY = true;
          }
        }
        if (canY || canX) {
          const r = __mvGetRawMatchRect(entry);
          if (!r) break;
          const pr = parent.getBoundingClientRect();
          const scaleX = parent.offsetWidth > 0 ? pr.width / parent.offsetWidth : 1;
          const scaleY = parent.offsetHeight > 0 ? pr.height / parent.offsetHeight : 1;
          const sx = scaleX > 0.1 && scaleX <= 5 ? scaleX : 1;
          const sy = scaleY > 0.1 && scaleY <= 5 ? scaleY : 1;

          if (canY) {
            if (topVh > 0 && pr.top >= -8 && pr.bottom <= topVh + 8) {
              handledByInnerY = true;
            }
            const stickyTop = __mvDetectStickyTopInset(parent, targetWin);
            const usableH = Math.max(24, pr.height - stickyTop);
            const padY = Math.min(44, Math.max(16, usableH * 0.16));
            const safeTop = pr.top + stickyTop + padY;
            const safeBottom = pr.bottom - padY;
            if (r.top < safeTop || r.bottom > safeBottom) {
              const idealTop = Math.max(safeTop, pr.top + stickyTop + usableH * 0.4 - r.height / 2);
              const nextTop = __mvClamp(parent.scrollTop + (r.top - idealTop) / sy, 0, parent.scrollHeight - parent.clientHeight);
              parent.scrollTop = nextTop;
            }
          }

          if (canX) {
            if (topVw > 0 && pr.left >= -8 && pr.right <= topVw + 8) {
              handledByInnerX = true;
            }
            const rAfterY = __mvGetRawMatchRect(entry) || r;
            const padX = Math.min(32, Math.max(12, pr.width * 0.08));
            const safeLeft = pr.left + padX;
            const safeRight = pr.right - padX;
            if (rAfterY.left < safeLeft || rAfterY.right > safeRight) {
              const idealLeft = pr.left + Math.max(padX, pr.width * 0.28);
              const nextLeft = __mvClamp(parent.scrollLeft + (rAfterY.left - idealLeft) / sx, 0, parent.scrollWidth - parent.clientWidth);
              parent.scrollLeft = nextLeft;
            }
          }
        }
      } catch {
        // ignore
      }
      parent = parent.parentElement;
    }

    // Scroll inside a multi-line <textarea> to bring the matched line into view without stealing Find focus
    if (entry.kind === 'input' && entry.element && entry.element.tagName === 'TEXTAREA' && typeof entry.start === 'number') {
      try {
        const ta = entry.element;
        if (ta.scrollHeight > ta.clientHeight + 4) {
          const val = String(ta.value || '');
          const totalLines = Math.max(1, val.split('\\n').length);
          const matchLine = val.slice(0, entry.start).split('\\n').length - 1;
          const approxY = (matchLine / totalLines) * ta.scrollHeight;
          ta.scrollTop = __mvClamp(approxY - ta.clientHeight * 0.35, 0, ta.scrollHeight - ta.clientHeight);
        }
      } catch {
        // ignore
      }
    }

    // If match lives inside an iframe, adjust only explicitly scrollable ancestors (never native scrollIntoView,
    // which forcibly scrolls overflow:hidden app-shell headers out of view!).
    if (entry.frameEl && entry.frameEl.isConnected) {
      const fr = entry.frameEl.getBoundingClientRect();
      const outerVh = window.innerHeight || 0;
      if (outerVh > 0 && (fr.bottom < 32 || fr.top > outerVh - 32)) {
        __mvScrollElementIntoScrollableAncestors(entry.frameEl, document, window);
        if (__mvCanScrollDocument(document, window, 'y')) {
          const curY = window.scrollY || window.pageYOffset || 0;
          window.scrollTo({ top: Math.max(0, curY + fr.top - outerVh * 0.25), behavior: 'auto' });
        }
      }
    }

    // Step 2: Check post-inner-scroll viewport rect; ONLY move the outer window when the document itself
    // is genuinely user-scrollable AND the match is not already managed by an in-viewport inner scroll pane.
    const finalRect = __mvGetRawMatchRect(entry);
    if (!finalRect) return;
    const vh = targetWin.innerHeight || 0;
    const vw = targetWin.innerWidth || 0;
    const fixedTop = __mvDetectFixedTopHeaderInset(targetDoc, targetWin);
    const safeTop = Math.max(36, fixedTop + 16);
    const safeBottom = vh - Math.max(32, Math.min(68, vh * 0.12));
    const safeLeft = 20;
    const safeRight = vw - 20;

    let nextWinY = null;
    let nextWinX = null;
    if (!handledByInnerY && !lockedAppShellY && vh > 0 && __mvCanScrollDocument(targetDoc, targetWin, 'y') && (finalRect.top < safeTop || finalRect.bottom > safeBottom)) {
      const curY = targetWin.scrollY || targetWin.pageYOffset || 0;
      const idealY = Math.max(safeTop + 12, vh * 0.38 - finalRect.height / 2);
      nextWinY = Math.max(0, curY + (finalRect.top - idealY));
    }
    if (!handledByInnerX && vw > 0 && __mvCanScrollDocument(targetDoc, targetWin, 'x') && (finalRect.left < safeLeft || finalRect.right > safeRight)) {
      const curX = targetWin.scrollX || targetWin.pageXOffset || 0;
      const idealX = Math.max(safeLeft + 12, vw * 0.3);
      nextWinX = Math.max(0, curX + (finalRect.left - idealX));
    }
    if (nextWinY !== null || nextWinX !== null) {
      targetWin.scrollTo({
        top: nextWinY !== null ? nextWinY : (targetWin.scrollY || targetWin.pageYOffset || 0),
        left: nextWinX !== null ? nextWinX : (targetWin.scrollX || targetWin.pageXOffset || 0),
        behavior: 'auto'
      });
    }
  } catch {
    // Never fall back to native scrollIntoView(): in Chromium it scrolls overflow:hidden ERP app shells upward.
  }
}

function __mvInstallDomWatchers(state, docs) {
  if (typeof MutationObserver === 'undefined') return;
  const observers = [];
  const markDirty = (mutations) => {
    if (!state || globalThis.__mvFindState !== state) return;
    let meaningful = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      const t = m.target;
      if (t && t.nodeType === 1 && (t.hasAttribute?.('data-mv-find-overlay') || t.closest?.('[data-mv-find-overlay="1"]'))) {
        continue;
      }
      if (m.type === 'characterData') {
        meaningful = true;
        break;
      }
      if (m.addedNodes && m.addedNodes.length > 0) {
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (n.nodeType === 1 && n.hasAttribute?.('data-mv-find-overlay')) continue;
          meaningful = true;
          break;
        }
      }
      if (!meaningful && m.removedNodes && m.removedNodes.length > 0) {
        for (let j = 0; j < m.removedNodes.length; j++) {
          const n = m.removedNodes[j];
          if (n.nodeType === 1 && n.hasAttribute?.('data-mv-find-overlay')) continue;
          meaningful = true;
          break;
        }
      }
      if (meaningful) break;
    }
    if (!meaningful) return;
    state.domDirty = true;
    state.domDirtyCount = (state.domDirtyCount || 0) + 1;
  };

  for (const doc of docs) {
    try {
      const root = doc && (doc.body || doc.documentElement);
      if (!root) continue;
      const obs = new MutationObserver(markDirty);
      obs.observe(root, { childList: true, subtree: true, characterData: true });
      observers.push(obs);
    } catch {
      // ignore
    }
  }
  state.mutationObservers = observers;
}

function __mvClearFindState() {
  const state = globalThis.__mvFindState;
  if (typeof CSS !== 'undefined' && CSS.highlights) {
    try {
      CSS.highlights.delete('mv-find-active');
      for (let i = 0; i < 5; i++) CSS.highlights.delete('mv-find-term-' + i);
    } catch {
      // ignore
    }
  }
  if (state) {
    for (const doc of (state.subDocs || [])) {
      try {
        const win = doc.defaultView;
        if (win && win.CSS && win.CSS.highlights) {
          win.CSS.highlights.delete('mv-find-active');
          for (let i = 0; i < 5; i++) win.CSS.highlights.delete('mv-find-term-' + i);
        }
        const styleEl = doc.querySelector('style[data-mv-find-substyle]');
        if (styleEl) styleEl.remove();
      } catch {
        // ignore
      }
    }
    if (Array.isArray(state.mutationObservers)) {
      for (const obs of state.mutationObservers) {
        try { obs.disconnect(); } catch {}
      }
      state.mutationObservers = [];
    }
    if (state.cancelRepositionRaf) {
      try { state.cancelRepositionRaf(); } catch {}
    }
    if (state.boundReposition && state.repositionHandler) {
      try {
        window.removeEventListener('scroll', state.repositionHandler, true);
        window.removeEventListener('resize', state.repositionHandler);
      } catch {}
    }
    if (state.overlayHost) {
      try { state.overlayHost.remove(); } catch {}
    }
  }
  try {
    const stray = document.querySelector('[data-mv-find-overlay="1"]');
    if (stray) stray.remove();
  } catch {}
  globalThis.__mvFindState = null;
}
`

export function buildExecuteFindScript(params: {
  query: string
  patterns: CompiledFindPattern[]
  maxMatches?: number
  maxListItems?: number
  silent?: boolean
  stepDelta?: number
  termFilter?: number | null
}): string {
  const payload = JSON.stringify({
    query: params.query,
    patterns: params.patterns,
    maxMatches: params.maxMatches ?? WEB_TOOL_FIND_MAX_MATCHES,
    maxListItems: params.maxListItems ?? WEB_TOOL_FIND_MAX_LIST_ITEMS,
    silent: Boolean(params.silent),
    stepDelta: typeof params.stepDelta === 'number' ? params.stepDelta : 0,
    termFilter: typeof params.termFilter === 'number' ? params.termFilter : null,
    subframeCss: WEB_TOOL_FIND_HIGHLIGHT_CSS
  })

  return `(() => {
    ${FIND_ENGINE_RUNTIME}
    const prevState = globalThis.__mvFindState;
    const prevTotal = prevState && Array.isArray(prevState.matches) ? prevState.matches.length : 0;
    const prevActiveIndex = prevState && typeof prevState.activeIndex === 'number' ? prevState.activeIndex : -1;
    const prevActiveEntry = prevState && prevActiveIndex >= 0 && prevState.matches ? prevState.matches[prevActiveIndex] : null;
    const prevAnchorKey = prevActiveEntry ? prevActiveEntry.anchorKey || '' : '';
    __mvClearFindState();

    const cfg = ${payload};
    const compiled = [];
    for (const p of cfg.patterns) {
      try {
        compiled.push({
          term: p.term,
          termIndex: p.termIndex,
          regex: new RegExp(p.source, p.flags)
        });
      } catch (err) {
        return {
          query: cfg.query,
          total: 0,
          activeIndex: -1,
          engine: 'dom',
          error: '正则编译失败',
          termStats: [],
          items: []
        };
      }
    }

    const termCounts = cfg.patterns.map((p) => ({
      term: p.term,
      termIndex: p.termIndex,
      count: 0
    }));
    const matches = [];
    const items = [];
    const subDocs = [];
    let hasCrossOriginFrame = false;
    const isEmbedOrPdf =
      document.contentType === 'application/pdf' ||
      Boolean(document.querySelector('embed[type*="pdf" i], object[type*="pdf" i]'));
    const hasRealLayout = (window.innerWidth || 0) > 0 && (window.innerHeight || 0) > 0;
    const docHeight = Math.max(
      1,
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0,
      window.innerHeight || 1
    );
    const scrollY = window.scrollY || window.pageYOffset || 0;
    let truncated = false;

    function buildSnippet(fullText, matchStart, matchEnd) {
      const radius = 36;
      const rawBefore = fullText.slice(Math.max(0, matchStart - radius), matchStart);
      const rawMatched = fullText.slice(matchStart, matchEnd);
      const rawAfter = fullText.slice(matchEnd, Math.min(fullText.length, matchEnd + radius));
      const beforePrefix = matchStart > radius ? '…' : '';
      const afterSuffix = matchEnd + radius < fullText.length ? '…' : '';
      const beforeText = beforePrefix + rawBefore.replace(/\\s+/g, ' ');
      const afterText = rawAfter.replace(/\\s+/g, ' ') + afterSuffix;
      // Extract enclosing single line / compact sentence for clean note export
      const lineStart = fullText.lastIndexOf('\\n', Math.max(0, matchStart - 1)) + 1;
      const nextNl = fullText.indexOf('\\n', matchEnd);
      const lineEnd = nextNl === -1 ? fullText.length : nextNl;
      let lineText = fullText.slice(lineStart, lineEnd).replace(/\\s+/g, ' ').trim();
      if (lineText.length > 260) {
        const relStart = Math.max(0, matchStart - lineStart - 100);
        const relEnd = Math.min(lineText.length, matchEnd - lineStart + 120);
        lineText = (relStart > 0 ? '…' : '') + lineText.slice(relStart, relEnd).trim() + (relEnd < lineText.length ? '…' : '');
      }
      return { beforeText, matchedText: rawMatched, afterText, lineText };
    }

    function computeYRatio(rect) {
      if (!rect) return 0;
      const absTop = Math.max(0, rect.top + scrollY);
      return Math.max(0, Math.min(1, absTop / docHeight));
    }

    function scanBlock(segments, blockText, doc, frameEl, heading) {
      if (!blockText || !blockText.trim() || matches.length >= cfg.maxMatches) return;
      const hits = [];
      for (const c of compiled) {
        c.regex.lastIndex = 0;
        let m;
        let guard = 0;
        while ((m = c.regex.exec(blockText)) !== null) {
          if (++guard > 4000) break;
          if (m[0].length === 0) {
            c.regex.lastIndex++;
            continue;
          }
          hits.push({ start: m.index, end: m.index + m[0].length, termIndex: c.termIndex });
          if (hits.length >= cfg.maxMatches) break;
        }
      }
      if (hits.length === 0) return;
      hits.sort((a, b) => a.start - b.start || b.end - a.end || a.termIndex - b.termIndex);

      let segCursor = 0;
      let prevStart = -1;
      let prevEnd = -1;
      for (const hit of hits) {
        if (matches.length >= cfg.maxMatches) {
          truncated = true;
          break;
        }
        if (hit.start === prevStart && hit.end === prevEnd) continue;
        prevStart = hit.start;
        prevEnd = hit.end;

        while (segCursor < segments.length && segments[segCursor].end <= hit.start) {
          segCursor++;
        }
        if (segCursor >= segments.length) break;
        const startSeg = segments[segCursor];
        let endIdx = segCursor;
        while (endIdx < segments.length && segments[endIdx].end < hit.end) {
          endIdx++;
        }
        if (endIdx >= segments.length) break;
        const endSeg = segments[endIdx];

        let range;
        try {
          range = doc.createRange();
          range.setStart(startSeg.node, hit.start - startSeg.start);
          range.setEnd(endSeg.node, hit.end - endSeg.start);
        } catch {
          continue;
        }

        let rect = null;
        if (hasRealLayout) {
          const offset = __mvGetFrameOffset(frameEl);
          const rects = range.getClientRects();
          let rawFirst = null;
          for (let rIdx = 0; rIdx < rects.length; rIdx++) {
            if (rects[rIdx].width >= 0.5 || rects[rIdx].height >= 0.5) {
              rawFirst = rects[rIdx];
              rect = {
                left: rects[rIdx].left + offset.x,
                top: rects[rIdx].top + offset.y,
                width: rects[rIdx].width,
                height: rects[rIdx].height
              };
              break;
            }
          }
          if (!rect || !rawFirst) continue; // Collapsed / sr-only / hidden off-layout match
          if (__mvIsClippedByNonScrollableAncestor(startSeg.node, rawFirst, doc)) continue;
        }

        const idx = matches.length;
        const yRatio = computeYRatio(rect);
        const snip = buildSnippet(blockText, hit.start, hit.end);
        const anchorKey = hit.termIndex + '|' + snip.matchedText + '|' + snip.beforeText.slice(-18) + '|' + snip.afterText.slice(0, 18);
        matches.push({ kind: 'range', range, doc, frameEl, termIndex: hit.termIndex, yRatio, top: rect ? rect.top : 0, anchorKey });
        if (termCounts[hit.termIndex]) termCounts[hit.termIndex].count++;

        if (items.length < cfg.maxListItems) {
          items.push({
            index: idx,
            termIndex: hit.termIndex,
            matchedText: snip.matchedText,
            beforeText: snip.beforeText,
            afterText: snip.afterText,
            lineText: snip.lineText,
            heading: heading || undefined,
            yRatio
          });
        }
      }
    }

    function scanInputElement(el, doc, frameEl, heading) {
      if (matches.length >= cfg.maxMatches) {
        truncated = true;
        return;
      }
      const val = typeof el.value === 'string' ? el.value : '';
      if (!val.trim()) return;
      const hits = [];
      for (const c of compiled) {
        c.regex.lastIndex = 0;
        let m;
        let guard = 0;
        while ((m = c.regex.exec(val)) !== null) {
          if (++guard > 500) break;
          if (m[0].length === 0) {
            c.regex.lastIndex++;
            continue;
          }
          hits.push({ start: m.index, end: m.index + m[0].length, termIndex: c.termIndex });
        }
      }
      if (hits.length === 0) return;
      hits.sort((a, b) => a.start - b.start || b.end - a.end);

      const offset = __mvGetFrameOffset(frameEl);
      let rect = null;
      if (hasRealLayout) {
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.height < 12) return;
        if (__mvIsClippedByNonScrollableAncestor(el, r, doc)) return;
        rect = { left: r.left + offset.x, top: r.top + offset.y, width: r.width, height: r.height };
      }
      const yRatio = computeYRatio(rect);
      for (const hit of hits) {
        if (matches.length >= cfg.maxMatches) {
          truncated = true;
          break;
        }
        const idx = matches.length;
        const snip = buildSnippet(val, hit.start, hit.end);
        const anchorKey = 'in|' + hit.termIndex + '|' + snip.matchedText + '|' + snip.beforeText.slice(-16);
        matches.push({
          kind: 'input',
          element: el,
          start: hit.start,
          end: hit.end,
          doc,
          frameEl,
          termIndex: hit.termIndex,
          yRatio,
          top: rect ? rect.top : 0,
          anchorKey
        });
        if (termCounts[hit.termIndex]) termCounts[hit.termIndex].count++;
        if (items.length < cfg.maxListItems) {
          items.push({
            index: idx,
            termIndex: hit.termIndex,
            matchedText: snip.matchedText,
            beforeText: snip.beforeText,
            afterText: snip.afterText,
            lineText: snip.lineText,
            heading: heading || undefined,
            yRatio,
            isInputValue: true
          });
        }
      }
    }

    function walkDocument(doc, frameEl) {
      const root = doc.body || doc.documentElement;
      if (!root) return;
      const win = doc.defaultView || window;
      let currentHeading = '';
      let segments = [];
      let textParts = [];
      let textLen = 0;

      function flushBlock() {
        if (segments.length > 0 && textLen > 0) {
          scanBlock(segments, textParts.join(''), doc, frameEl, currentHeading);
        }
        segments = [];
        textParts = [];
        textLen = 0;
      }

      function traverse(node) {
        if (matches.length >= cfg.maxMatches) {
          truncated = true;
          return;
        }
        if (node.nodeType === 3) {
          const val = node.nodeValue;
          if (val && val.length > 0) {
            segments.push({ node, start: textLen, end: textLen + val.length });
            textParts.push(val);
            textLen += val.length;
          }
          return;
        }
        if (node.nodeType !== 1 && node.nodeType !== 11) return;

        if (node.nodeType === 1) {
          const tag = node.tagName;
          if (__MV_SKIP_TAGS.has(tag)) return;
          if (!__mvIsElementVisible(node, win)) return;

          if (tag === 'IFRAME') {
            flushBlock();
            try {
              if (node.contentDocument && node.contentDocument.body) {
                subDocs.push(node.contentDocument);
                walkDocument(node.contentDocument, node);
              } else {
                hasCrossOriginFrame = true;
              }
            } catch {
              // Cross-origin iframe
              hasCrossOriginFrame = true;
            }
            return;
          }

          if (tag === 'TEXTAREA' || (tag === 'INPUT' && __MV_SEARCHABLE_INPUT_TYPES.has(String(node.type || '').toLowerCase()))) {
            flushBlock();
            scanInputElement(node, doc, frameEl, currentHeading);
            return;
          }

          const isBlock = __mvIsBlockElement(node, win);
          if (isBlock) flushBlock();

          if (__MV_HEADING_TAGS.has(tag) || node.getAttribute('role') === 'heading') {
            const hText = __mvNormalizeSpaces(node.textContent).slice(0, 64);
            if (hText) currentHeading = hText;
          }

          if (node.shadowRoot) {
            for (let child = node.shadowRoot.firstChild; child; child = child.nextSibling) {
              traverse(child);
            }
          }
          for (let child = node.firstChild; child; child = child.nextSibling) {
            traverse(child);
          }

          if (isBlock) flushBlock();
          return;
        }

        // DocumentFragment / ShadowRoot
        for (let child = node.firstChild; child; child = child.nextSibling) {
          traverse(child);
        }
      }

      traverse(root);
      flushBlock();
    }

    walkDocument(document, null);

    // Register CSS Custom Highlights per term (zero DOM mutation!)
    if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
      const buckets = [[], [], [], [], []];
      for (const m of matches) {
        if (m.kind === 'range' && !m.frameEl) {
          buckets[m.termIndex % 5].push(m.range);
        }
      }
      for (let i = 0; i < 5; i++) {
        if (buckets[i].length > 0) {
          try {
            CSS.highlights.set('mv-find-term-' + i, new Highlight(...buckets[i]));
          } catch {
            // ignore
          }
        }
      }
    }

    // Same-origin subframe highlights (best effort, respects CSP)
    for (const subDoc of subDocs) {
      try {
        const subWin = subDoc.defaultView;
        if (subWin && subWin.CSS && subWin.CSS.highlights && typeof subWin.Highlight === 'function') {
          if (!subDoc.querySelector('style[data-mv-find-substyle]')) {
            const styleEl = subDoc.createElement('style');
            styleEl.setAttribute('data-mv-find-substyle', '1');
            styleEl.textContent = cfg.subframeCss;
            (subDoc.head || subDoc.documentElement).appendChild(styleEl);
          }
          const subBuckets = [[], [], [], [], []];
          for (const m of matches) {
            if (m.kind === 'range' && m.doc === subDoc) {
              subBuckets[m.termIndex % 5].push(m.range);
            }
          }
          for (let i = 0; i < 5; i++) {
            if (subBuckets[i].length > 0) {
              subWin.CSS.highlights.set('mv-find-term-' + i, new subWin.Highlight(...subBuckets[i]));
            }
          }
        }
      } catch {
        // ignore subframe CSP errors
      }
    }

    // Pick smart active match:
    // - On silent live-DOM refresh or stale-step rescan: preserve previous match anchor (plus optional stepDelta)
    // - On fresh query: prefer first match currently visible inside viewport, then first below top, then 0
    let activeIndex = -1;
    let shouldScrollNow = !cfg.silent;
    if (matches.length > 0) {
      if ((cfg.silent || cfg.stepDelta !== 0) && prevTotal > 0) {
        let anchored = -1;
        if (prevAnchorKey) {
          let bestDist = Infinity;
          for (let i = 0; i < matches.length; i++) {
            if (matches[i].anchorKey === prevAnchorKey) {
              const dist = prevActiveIndex >= 0 ? Math.abs(i - prevActiveIndex) : i;
              if (dist < bestDist) {
                bestDist = dist;
                anchored = i;
              }
            }
          }
        }
        if (anchored < 0 && prevActiveIndex >= 0) {
          anchored = Math.max(0, Math.min(matches.length - 1, prevActiveIndex));
        }
        if (anchored < 0) anchored = 0;

        if (cfg.stepDelta !== 0) {
          const step = cfg.stepDelta < 0 ? -1 : 1;
          const allowed = cfg.termFilter === null
            ? null
            : matches.map((m, idx) => (m.termIndex === cfg.termFilter ? idx : -1)).filter((idx) => idx >= 0);
          if (allowed && allowed.length > 0) {
            const pos = allowed.indexOf(anchored);
            activeIndex = pos === -1
              ? (step > 0 ? (allowed.find((idx) => idx > anchored) ?? allowed[0]) : allowed[allowed.length - 1])
              : allowed[(pos + step + allowed.length) % allowed.length];
          } else {
            activeIndex = (anchored + step + matches.length) % matches.length;
          }
          shouldScrollNow = true;
        } else {
          activeIndex = anchored;
          shouldScrollNow = false;
        }
      } else {
        const vh = window.innerHeight || 0;
        activeIndex = 0;
        if (hasRealLayout) {
          const inViewIdx = matches.findIndex((m) => m.top >= 40 && m.top <= Math.max(80, vh - 24));
          if (inViewIdx >= 0) {
            activeIndex = inViewIdx;
          } else {
            const belowIdx = matches.findIndex((m) => m.top >= 12);
            if (belowIdx >= 0) activeIndex = belowIdx;
          }
        }
        // If this was a silent refresh after previously having 0 matches, highlight without jarring scroll if already visible
        shouldScrollNow = !cfg.silent;
      }
    }

    const nextState = {
      query: cfg.query,
      patterns: cfg.patterns,
      matches,
      subDocs,
      activeIndex,
      domDirty: false,
      domDirtyCount: 0,
      mutationObservers: [],
      overlayHost: null,
      spotlightEl: null,
      railEl: null,
      boundReposition: false,
      repositionHandler: null,
      cancelRepositionRaf: null
    };
    globalThis.__mvFindState = nextState;
    __mvInstallDomWatchers(nextState, [document, ...subDocs]);

    if (activeIndex >= 0) {
      __mvApplyActiveHighlight(activeIndex, shouldScrollNow);
    }

    return {
      query: cfg.query,
      total: matches.length,
      activeIndex,
      engine: 'dom',
      truncated,
      hasNativeFallbackSurface: hasCrossOriginFrame || isEmbedOrPdf,
      termStats: termCounts,
      items
    };
  })();`
}

export function buildCheckFindDirtyScript(): string {
  return `(() => {
    const s = globalThis.__mvFindState;
    if (!s) return { hasState: false, dirty: true, dirtyCount: 0, total: 0 };
    return {
      hasState: true,
      dirty: Boolean(s.domDirty),
      dirtyCount: typeof s.domDirtyCount === 'number' ? s.domDirtyCount : 0,
      total: Array.isArray(s.matches) ? s.matches.length : 0
    };
  })();`
}

export function buildJumpFindScript(params: {
  mode: 'index' | 'step'
  index?: number
  delta?: number
  termFilter?: number | null
}): string {
  const payload = JSON.stringify(params)
  return `(() => {
    ${FIND_ENGINE_RUNTIME}
    const cfg = ${payload};
    const state = globalThis.__mvFindState;
    if (!state || !Array.isArray(state.matches) || state.matches.length === 0 || state.domDirty) {
      return { ok: false, stale: true, dirty: Boolean(state && state.domDirty), activeIndex: state ? state.activeIndex : -1, total: state && state.matches ? state.matches.length : 0 };
    }
    const matches = state.matches;
    const total = matches.length;
    const termFilter = typeof cfg.termFilter === 'number' ? cfg.termFilter : null;

    let nextIndex = state.activeIndex;
    if (cfg.mode === 'index' && typeof cfg.index === 'number') {
      nextIndex = Math.max(0, Math.min(total - 1, Math.floor(cfg.index)));
    } else {
      const step = typeof cfg.delta === 'number' && cfg.delta < 0 ? -1 : 1;
      const allowedIndices = termFilter === null
        ? null
        : matches.map((m, idx) => (m.termIndex === termFilter ? idx : -1)).filter((idx) => idx >= 0);
      if (allowedIndices && allowedIndices.length === 0) {
        return { ok: true, stale: false, activeIndex: state.activeIndex, total };
      }
      if (allowedIndices) {
        const pos = allowedIndices.indexOf(state.activeIndex);
        if (pos === -1) {
          const after = allowedIndices.find((idx) => idx > state.activeIndex);
          nextIndex = step > 0 ? (after ?? allowedIndices[0]) : allowedIndices[allowedIndices.length - 1];
        } else {
          nextIndex = allowedIndices[(pos + step + allowedIndices.length) % allowedIndices.length];
        }
      } else {
        const base = state.activeIndex < 0 ? (step > 0 ? -1 : 0) : state.activeIndex;
        nextIndex = (base + step + total) % total;
      }
    }

    const candidate = matches[nextIndex];
    const connected = candidate
      ? (candidate.kind === 'input'
          ? Boolean(candidate.element && candidate.element.isConnected)
          : Boolean(candidate.range && candidate.range.startContainer && candidate.range.startContainer.isConnected))
      : false;

    if (!connected) {
      return { ok: false, stale: true, activeIndex: -1, total };
    }

    __mvApplyActiveHighlight(nextIndex, true);
    return { ok: true, stale: false, activeIndex: nextIndex, total };
  })();`
}

export function buildClearFindScript(): string {
  return `(() => {
    ${FIND_ENGINE_RUNTIME}
    __mvClearFindState();
    return true;
  })();`
}
