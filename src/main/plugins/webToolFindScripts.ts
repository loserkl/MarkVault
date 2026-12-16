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

function __mvGetMatchViewportRect(entry) {
  if (!entry) return null;
  try {
    const offset = __mvGetFrameOffset(entry.frameEl);
    if (entry.kind === 'input') {
      if (!entry.element || !entry.element.isConnected) return null;
      const r = entry.element.getBoundingClientRect();
      if (r.width < 1 && r.height < 1) return null;
      return { left: r.left + offset.x, top: r.top + offset.y, width: r.width, height: r.height };
    }
    if (!entry.range || !entry.range.startContainer || !entry.range.startContainer.isConnected) return null;
    const rects = entry.range.getClientRects();
    let r = null;
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].width > 0.5 || rects[i].height > 0.5) {
        r = rects[i];
        break;
      }
    }
    if (!r) r = entry.range.getBoundingClientRect();
    if (!r || (r.width < 0.5 && r.height < 0.5)) return null;
    return { left: r.left + offset.x, top: r.top + offset.y, width: r.width, height: r.height };
  } catch {
    return null;
  }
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
    spotlight.style.borderRadius = '4px';
    spotlight.style.border = '2px solid #ff9500';
    spotlight.style.boxShadow = '0 0 0 3px rgba(255, 149, 0, 0.28), 0 2px 10px rgba(0, 0, 0, 0.18)';
    spotlight.style.backgroundColor = 'rgba(255, 149, 0, 0.14)';
    spotlight.style.boxSizing = 'border-box';
    spotlight.style.willChange = 'transform, top, left, width, height';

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
  const rect = __mvGetMatchViewportRect(entry);
  if (!rect) {
    state.spotlightEl.style.display = 'none';
    return;
  }
  const vh = window.innerHeight || 0;
  const vw = window.innerWidth || 0;
  if (rect.top + rect.height < -24 || rect.top > vh + 24 || rect.left + rect.width < -24 || rect.left > vw + 24) {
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
  __mvPositionSpotlight(true);
  __mvRenderMinimap(matches, activeIndex);
  // Re-sync spotlight after smooth scroll settles
  if (shouldScroll) {
    window.setTimeout(() => __mvPositionSpotlight(false), 180);
    window.setTimeout(() => __mvPositionSpotlight(false), 380);
  }
  return activeIndex;
}

function __mvScrollMatchIntoView(entry) {
  if (!entry) return;
  try {
    if (entry.frameEl && entry.frameEl.isConnected) {
      entry.frameEl.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
    }
    const targetWin = (entry.doc && entry.doc.defaultView) || window;
    const targetNode = entry.kind === 'input'
      ? entry.element
      : (entry.range && entry.range.startContainer
          ? (entry.range.startContainer.nodeType === 1 ? entry.range.startContainer : entry.range.startContainer.parentElement)
          : null);
    if (!targetNode || !targetNode.isConnected) return;

    // Step 1: Center inside any scrollable container ancestor first (handles overflow-y containers & huge <pre> blocks)
    const getRect = () => entry.kind === 'input' ? entry.element.getBoundingClientRect() : entry.range.getBoundingClientRect();
    let r = getRect();
    let parent = targetNode.parentElement;
    while (parent && parent !== entry.doc.body && parent !== entry.doc.documentElement) {
      try {
        const style = targetWin.getComputedStyle(parent);
        const overflowY = style ? style.overflowY : '';
        if ((overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') && parent.scrollHeight > parent.clientHeight + 4) {
          const pr = parent.getBoundingClientRect();
          const pad = Math.min(60, pr.height * 0.2);
          if (r.top < pr.top + pad || r.bottom > pr.bottom - pad) {
            const delta = (r.top + r.height / 2) - (pr.top + pr.height / 2);
            parent.scrollTo({ top: parent.scrollTop + delta, behavior: 'smooth' });
          }
          r = getRect();
        }
      } catch {
        // ignore
      }
      parent = parent.parentElement;
    }

    // Step 2: Center inside the target window viewport (works even inside a single giant <pre> or article)
    r = getRect();
    const vh = targetWin.innerHeight || 0;
    const vw = targetWin.innerWidth || 0;
    const safeMarginY = Math.min(96, vh * 0.18);
    if (vh > 0 && (r.top < safeMarginY || r.bottom > vh - safeMarginY)) {
      const deltaY = (r.top + r.height / 2) - vh * 0.42;
      targetWin.scrollBy({ top: deltaY, behavior: 'smooth' });
    }
    if (vw > 0 && (r.left < 16 || r.right > vw - 16)) {
      const deltaX = (r.left + r.width / 2) - vw * 0.4;
      targetWin.scrollBy({ left: deltaX, behavior: 'smooth' });
    }
  } catch {
    // Fallback to standard scrollIntoView
    try {
      const fallbackEl = entry.kind === 'input'
        ? entry.element
        : (entry.range?.startContainer?.parentElement ?? null);
      fallbackEl?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    } catch {
      // ignore
    }
  }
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
}): string {
  const payload = JSON.stringify({
    query: params.query,
    patterns: params.patterns,
    maxMatches: params.maxMatches ?? WEB_TOOL_FIND_MAX_MATCHES,
    maxListItems: params.maxListItems ?? WEB_TOOL_FIND_MAX_LIST_ITEMS,
    subframeCss: WEB_TOOL_FIND_HIGHLIGHT_CSS
  })

  return `(() => {
    ${FIND_ENGINE_RUNTIME}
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
          for (let rIdx = 0; rIdx < rects.length; rIdx++) {
            if (rects[rIdx].width >= 0.5 || rects[rIdx].height >= 0.5) {
              rect = {
                left: rects[rIdx].left + offset.x,
                top: rects[rIdx].top + offset.y,
                width: rects[rIdx].width,
                height: rects[rIdx].height
              };
              break;
            }
          }
          if (!rect) continue; // Collapsed / sr-only / hidden off-layout match
        }

        const idx = matches.length;
        const yRatio = computeYRatio(rect);
        matches.push({ kind: 'range', range, doc, frameEl, termIndex: hit.termIndex, yRatio, top: rect ? rect.top : 0 });
        if (termCounts[hit.termIndex]) termCounts[hit.termIndex].count++;

        if (items.length < cfg.maxListItems) {
          const snip = buildSnippet(blockText, hit.start, hit.end);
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
        if (r.width < 1 && r.height < 1) return;
        rect = { left: r.left + offset.x, top: r.top + offset.y, width: r.width, height: r.height };
      }
      const yRatio = computeYRatio(rect);
      for (const hit of hits) {
        if (matches.length >= cfg.maxMatches) {
          truncated = true;
          break;
        }
        const idx = matches.length;
        matches.push({
          kind: 'input',
          element: el,
          start: hit.start,
          end: hit.end,
          doc,
          frameEl,
          termIndex: hit.termIndex,
          yRatio,
          top: rect ? rect.top : 0
        });
        if (termCounts[hit.termIndex]) termCounts[hit.termIndex].count++;
        if (items.length < cfg.maxListItems) {
          const snip = buildSnippet(val, hit.start, hit.end);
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
              }
            } catch {
              // Cross-origin iframe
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

    // Pick smart initial active match: first match currently at or below viewport top
    let activeIndex = -1;
    if (matches.length > 0) {
      activeIndex = 0;
      if (hasRealLayout) {
        const nearIdx = matches.findIndex((m) => m.top >= 12);
        if (nearIdx >= 0) activeIndex = nearIdx;
      }
    }

    globalThis.__mvFindState = {
      query: cfg.query,
      patterns: cfg.patterns,
      matches,
      subDocs,
      activeIndex,
      overlayHost: null,
      spotlightEl: null,
      railEl: null,
      boundReposition: false,
      repositionHandler: null,
      cancelRepositionRaf: null
    };

    if (activeIndex >= 0) {
      __mvApplyActiveHighlight(activeIndex, true);
    }

    return {
      query: cfg.query,
      total: matches.length,
      activeIndex,
      engine: 'dom',
      truncated,
      termStats: termCounts,
      items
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
    if (!state || !Array.isArray(state.matches) || state.matches.length === 0) {
      return { ok: false, stale: true, activeIndex: -1, total: 0 };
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
