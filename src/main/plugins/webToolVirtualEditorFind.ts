// 运行在页面主世界（World 0）的虚拟化代码编辑器全文检索与跳转引擎：
// 支持 Monaco Editor（Nacos / Apollo / Swagger / VS Code Web，兼容 0.15~0.52+ 及 React Fiber）、
// CodeMirror 5、CodeMirror 6 与 Ace Editor，解决虚拟滚动下视口外文本无法被 DOM 搜索命中的问题。
import {
  WEB_TOOL_FIND_MAX_LIST_ITEMS,
  WEB_TOOL_FIND_MAX_MATCHES,
  type CompiledFindPattern
} from '../../shared/webToolFind'

export interface VirtualEditorFindItem {
  localIndex: number
  termIndex: number
  matchedText: string
  beforeText: string
  afterText: string
  lineText: string
  heading?: string
  yRatio: number
}

export interface VirtualEditorFindResult {
  editorCount: number
  total: number
  activeIndex: number
  truncated: boolean
  termStats: Array<{ term: string; termIndex: number; count: number }>
  termIndices: number[]
  items: VirtualEditorFindItem[]
}

const VIRTUAL_EDITOR_SELECTORS = '.monaco-editor, .CodeMirror, .cm-editor, .ace_editor'

/**
 * Isolated-world capture-phase keydown hook that records whether the page itself handled
 * Cmd/Ctrl+F (e.g. Nacos Monaco Editor opening its built-in Find/Replace widget, even when
 * the editor calls e.stopPropagation()).
 */
export function buildInstallFindKeyDelegationHookScript(): string {
  return `(() => {
    function hasVisibleEditorFindWidget(doc) {
      try {
        const els = doc.querySelectorAll(
          '.monaco-editor .find-widget.visible, .monaco-editor .find-widget[aria-hidden="false"], .CodeMirror-dialog, .cm-search, .ace_search'
        );
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          const st = (doc.defaultView || window).getComputedStyle(el);
          if (st && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0') {
            const r = el.getBoundingClientRect();
            if (r.width > 20 && r.height > 12) return true;
          }
        }
      } catch {}
      return false;
    }
    function attach(win) {
      try {
        if (!win || win.__mvFindKeyHookInstalled) return;
        win.__mvFindKeyHookInstalled = true;
        win.addEventListener('keydown', (e) => {
          const isMac = /mac/i.test((win.navigator && win.navigator.platform) || '');
          const mod = isMac ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && !e.metaKey);
          if (!mod || e.altKey || e.shiftKey || e.code !== 'KeyF') return;
          const nextSeq = (globalThis.__mvFindKeySeq || 0) + 1;
          globalThis.__mvFindKeySeq = nextSeq;
          const doc = win.document;
          const hadWidgetBefore = doc ? hasVisibleEditorFindWidget(doc) : false;
          const record = {
            seq: nextSeq,
            ts: Date.now(),
            prevented: Boolean(e.defaultPrevented),
            widgetOpened: false
          };
          globalThis.__mvLastFindKey = record;
          queueMicrotask(() => {
            record.prevented = Boolean(e.defaultPrevented);
            if (!hadWidgetBefore && doc && hasVisibleEditorFindWidget(doc)) {
              record.widgetOpened = true;
            }
          });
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
    if (!rec || typeof rec.ts !== 'number' || (Date.now() - rec.ts) > ${cutoff}) {
      return { seen: false, prevented: false, widgetOpened: false };
    }
    if (rec.consumed) {
      return { seen: false, prevented: false, widgetOpened: false };
    }
    rec.consumed = true;
    return {
      seen: true,
      prevented: Boolean(rec.prevented),
      widgetOpened: Boolean(rec.widgetOpened)
    };
  })();`
}

const VIRTUAL_EDITOR_RUNTIME = `
const __MV_VE_ATTR = 'data-mv-find-ve-indexed';
const __MV_VE_STYLE_ID = 'mv-ve-find-style';

function __mvVeEnsureHighlightStyle(doc) {
  try {
    if (!doc || doc.getElementById(__MV_VE_STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = __MV_VE_STYLE_ID;
    style.textContent =
      '.mv-ve-find-match{background-color:rgba(250,204,21,0.38)!important;border-radius:2px;}' +
      '.mv-ve-find-active{background-color:rgba(255,149,0,0.68)!important;outline:1.5px solid #ff9500!important;border-radius:2px;}';
    (doc.head || doc.documentElement).appendChild(style);
  } catch {}
}

function __mvVeIsMonacoEditorInstance(obj) {
  return Boolean(
    obj &&
    typeof obj === 'object' &&
    typeof obj.getModel === 'function' &&
    typeof obj.revealLineInCenter === 'function' &&
    typeof obj.setSelection === 'function'
  );
}

function __mvVeFindMonacoEditorFromDom(el) {
  if (!el) return null;
  const directKeys = ['monacoEditor', '_monacoEditor', 'editor', '_editor', '__monacoEditor'];
  let cur = el;
  for (let depth = 0; cur && depth < 5; depth++, cur = cur.parentElement) {
    for (const k of directKeys) {
      try {
        if (__mvVeIsMonacoEditorInstance(cur[k])) return cur[k];
      } catch {}
    }
  }
  // Inspect React Fiber / Vue component instances attached to ancestor DOM nodes (covers Nacos 1.x/2.x/3.x)
  const visited = new Set();
  const inspectObj = (obj, budget) => {
    if (!obj || typeof obj !== 'object' || visited.has(obj) || budget <= 0) return null;
    if (__mvVeIsMonacoEditorInstance(obj)) return obj;
    visited.add(obj);
    const probeProps = ['monacoEditor', 'editor', '_editor', 'codeEditor', 'instance', 'current'];
    for (const p of probeProps) {
      try {
        const v = obj[p];
        if (__mvVeIsMonacoEditorInstance(v)) return v;
        if (v && typeof v === 'object' && __mvVeIsMonacoEditorInstance(v.current)) return v.current;
      } catch {}
    }
    return null;
  };
  cur = el;
  for (let depth = 0; cur && depth < 6; depth++, cur = cur.parentElement) {
    let keys;
    try { keys = Object.keys(cur); } catch { continue; }
    for (const key of keys) {
      if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        let fiber = cur[key];
        for (let hop = 0; fiber && hop < 18; hop++, fiber = fiber.return) {
          const foundState = inspectObj(fiber.stateNode, 2);
          if (foundState) return foundState;
          let hook = fiber.memoizedState;
          for (let h = 0; hook && h < 12; h++, hook = hook.next) {
            const foundHook = inspectObj(hook.memoizedState, 2);
            if (foundHook) return foundHook;
          }
        }
      } else if (key === '__vue__' || key === '__vueParentComponent') {
        let comp = cur[key];
        for (let hop = 0; comp && hop < 10; hop++, comp = comp.parent || comp.$parent) {
          const found = inspectObj(comp, 2) || inspectObj(comp.proxy, 2) || inspectObj(comp.setupState, 2);
          if (found) return found;
        }
      }
    }
  }
  return null;
}

function __mvVeIsVisible(el, win) {
  if (!el || !el.isConnected) return false;
  try {
    const st = (win || window).getComputedStyle(el);
    if (!st || st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 12 && r.height > 12;
  } catch {
    return false;
  }
}

function __mvVeCollectEditorsInDoc(doc, frameEl, out) {
  if (!doc || !doc.body) return;
  const win = doc.defaultView || window;
  const seenModels = new Set();
  const seenElements = new Set();

  // 1. Monaco Editors
  const monacoNodes = doc.querySelectorAll('.monaco-editor');
  if (monacoNodes.length > 0) {
    let apiEditors = [];
    try {
      if (win.monaco && win.monaco.editor && typeof win.monaco.editor.getEditors === 'function') {
        apiEditors = win.monaco.editor.getEditors() || [];
      }
    } catch {}

    const globalFallbackEditor = __mvVeIsMonacoEditorInstance(win.monacoEditor) ? win.monacoEditor : null;
    const matchedEditors = new Set();

    for (let i = 0; i < monacoNodes.length; i++) {
      const domEl = monacoNodes[i];
      if (seenElements.has(domEl) || !__mvVeIsVisible(domEl, win)) continue;
      // Ignore nested mini/diff sub-editors if parent already captured
      if (domEl.parentElement && domEl.parentElement.closest('.monaco-editor')) continue;

      let editor = apiEditors.find((ed) => {
        try {
          const node = ed.getDomNode && ed.getDomNode();
          return node && (node === domEl || domEl.contains(node) || node.contains(domEl));
        } catch { return false; }
      }) || null;

      if (!editor) {
        editor = __mvVeFindMonacoEditorFromDom(domEl);
      }
      if (!editor && globalFallbackEditor && monacoNodes.length === 1) {
        editor = globalFallbackEditor;
      }

      let model = null;
      if (editor) {
        try { model = editor.getModel(); } catch {}
      }

      if (model && typeof model.getValue === 'function') {
        seenElements.add(domEl);
        seenModels.add(model);
        if (editor) matchedEditors.add(editor);
        out.push({ kind: 'monaco', domEl, doc, win, frameEl, editor, model, decorations: [] });
        continue;
      }

      // Fallback for older Monaco (e.g. Nacos 1.x/2.0 without getEditors()) where Fiber didn't expose editor:
      // still read full model text from monaco.editor.getModels()!
      try {
        if (win.monaco && win.monaco.editor && typeof win.monaco.editor.getModels === 'function') {
          const allModels = (win.monaco.editor.getModels() || []).filter((m) => m && !seenModels.has(m) && typeof m.getValue === 'function');
          if (allModels.length > 0) {
            const visibleSample = (domEl.querySelector('.view-lines')?.textContent || '').trim().slice(0, 60);
            let chosen = allModels[0];
            if (visibleSample) {
              const hit = allModels.find((m) => {
                try { return String(m.getValue() || '').includes(visibleSample.slice(0, 24)); } catch { return false; }
              });
              if (hit) chosen = hit;
            }
            seenElements.add(domEl);
            seenModels.add(chosen);
            out.push({ kind: 'monaco', domEl, doc, win, frameEl, editor: null, model: chosen, decorations: [] });
          }
        }
      } catch {}
    }
  }

  // 2. CodeMirror 5
  const cm5Nodes = doc.querySelectorAll('.CodeMirror');
  for (let i = 0; i < cm5Nodes.length; i++) {
    const domEl = cm5Nodes[i];
    if (seenElements.has(domEl) || !__mvVeIsVisible(domEl, win)) continue;
    const cm = domEl.CodeMirror;
    if (cm && typeof cm.getValue === 'function') {
      seenElements.add(domEl);
      out.push({ kind: 'cm5', domEl, doc, win, frameEl, cm, marks: [] });
    }
  }

  // 3. CodeMirror 6
  const cm6Nodes = doc.querySelectorAll('.cm-editor');
  for (let i = 0; i < cm6Nodes.length; i++) {
    const domEl = cm6Nodes[i];
    if (seenElements.has(domEl) || !__mvVeIsVisible(domEl, win)) continue;
    const contentEl = domEl.querySelector('.cm-content');
    const view = contentEl && contentEl.cmView && contentEl.cmView.view;
    if (view && view.state && view.state.doc && typeof view.state.doc.toString === 'function') {
      seenElements.add(domEl);
      out.push({ kind: 'cm6', domEl, doc, win, frameEl, view });
    }
  }

  // 4. Ace Editor
  const aceNodes = doc.querySelectorAll('.ace_editor');
  for (let i = 0; i < aceNodes.length; i++) {
    const domEl = aceNodes[i];
    if (seenElements.has(domEl) || !__mvVeIsVisible(domEl, win)) continue;
    const editor = domEl.env && domEl.env.editor;
    if (editor && typeof editor.getValue === 'function') {
      seenElements.add(domEl);
      out.push({ kind: 'ace', domEl, doc, win, frameEl, editor, markers: [] });
    }
  }
}

function __mvVeClearDecorations(state) {
  if (!state || !Array.isArray(state.editors)) return;
  for (const ed of state.editors) {
    try {
      if (ed.domEl && ed.domEl.removeAttribute) ed.domEl.removeAttribute(__MV_VE_ATTR);
    } catch {}
    try {
      if (ed.kind === 'monaco' && ed.editor && typeof ed.editor.deltaDecorations === 'function' && ed.decorations?.length) {
        ed.decorations = ed.editor.deltaDecorations(ed.decorations, []);
      } else if (ed.kind === 'cm5' && Array.isArray(ed.marks)) {
        for (const m of ed.marks) { try { m.clear(); } catch {} }
        ed.marks = [];
      } else if (ed.kind === 'ace' && ed.editor && ed.editor.session && Array.isArray(ed.markers)) {
        for (const id of ed.markers) { try { ed.editor.session.removeMarker(id); } catch {} }
        ed.markers = [];
      }
    } catch {}
  }
  try {
    const staleAttrs = document.querySelectorAll('[' + __MV_VE_ATTR + ']');
    for (let i = 0; i < staleAttrs.length; i++) staleAttrs[i].removeAttribute(__MV_VE_ATTR);
  } catch {}
}

function __mvVeBuildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function __mvVeOffsetToLineCol(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, col: offset - lineStarts[lineIdx] + 1 };
}

function __mvVeApplyMonacoDecorations(ed, matchesForEditor, activeLocalIndex) {
  if (!ed || ed.kind !== 'monaco' || !ed.editor || typeof ed.editor.deltaDecorations !== 'function') return;
  try {
    __mvVeEnsureHighlightStyle(ed.doc);
    const decs = [];
    const cap = Math.min(matchesForEditor.length, 400);
    for (let i = 0; i < cap; i++) {
      const m = matchesForEditor[i];
      const isAct = m.localIndex === activeLocalIndex;
      decs.push({
        range: {
          startLineNumber: m.line,
          startColumn: m.col,
          endLineNumber: m.endLine,
          endColumn: m.endCol
        },
        options: {
          inlineClassName: isAct ? 'mv-ve-find-active' : 'mv-ve-find-match',
          overviewRuler: {
            color: isAct ? '#ff9500' : '#eab308',
            position: 4
          }
        }
      });
    }
    ed.decorations = ed.editor.deltaDecorations(ed.decorations || [], decs);
  } catch {}
}

function __mvVeJumpToMatch(state, localIndex, shouldScroll) {
  if (!state || !Array.isArray(state.matches)) return -1;
  if (localIndex < 0 || localIndex >= state.matches.length) {
    state.activeIndex = -1;
    for (const ed of state.editors) {
      if (ed.kind === 'monaco') {
        const list = state.matches.filter((m) => m.editorIdx === ed.editorIdx);
        __mvVeApplyMonacoDecorations(ed, list, -1);
      }
    }
    return -1;
  }
  state.activeIndex = localIndex;
  const target = state.matches[localIndex];
  const ed = state.editors[target.editorIdx];
  if (!ed) return localIndex;

  // Update decorations across all Monaco editors so active match stands out clearly
  for (const candidate of state.editors) {
    if (candidate.kind === 'monaco') {
      const list = state.matches.filter((m) => m.editorIdx === candidate.editorIdx);
      __mvVeApplyMonacoDecorations(candidate, list, candidate === ed ? localIndex : -1);
    }
  }

  if (!shouldScroll) return localIndex;

  try {
    if (ed.kind === 'monaco' && ed.editor) {
      const range = {
        startLineNumber: target.line,
        startColumn: target.col,
        endLineNumber: target.endLine,
        endColumn: target.endCol
      };
      if (typeof ed.editor.revealRangeInCenter === 'function') {
        ed.editor.revealRangeInCenter(range);
      } else if (typeof ed.editor.revealLineInCenter === 'function') {
        ed.editor.revealLineInCenter(target.line);
      }
      if (typeof ed.editor.setSelection === 'function') {
        ed.editor.setSelection(range);
      }
    } else if (ed.kind === 'cm5' && ed.cm) {
      const from = { line: target.line - 1, ch: target.col - 1 };
      const to = { line: target.endLine - 1, ch: target.endCol - 1 };
      if (typeof ed.cm.setSelection === 'function') ed.cm.setSelection(from, to);
      if (typeof ed.cm.charCoords === 'function' && typeof ed.cm.scrollTo === 'function') {
        const coords = ed.cm.charCoords(from, 'local');
        if (coords && typeof coords.top === 'number') {
          ed.cm.scrollTo(null, Math.max(0, coords.top - 120));
        }
      }
    } else if (ed.kind === 'cm6' && ed.view) {
      try {
        ed.view.dispatch({ selection: { anchor: target.startOffset, head: target.endOffset } });
      } catch {}
      if (typeof ed.view.lineBlockAt === 'function' && ed.view.scrollDOM) {
        const block = ed.view.lineBlockAt(target.startOffset);
        if (block && typeof block.top === 'number') {
          ed.view.scrollDOM.scrollTop = Math.max(0, block.top - Math.max(80, ed.view.scrollDOM.clientHeight * 0.35));
        }
      }
    } else if (ed.kind === 'ace' && ed.editor) {
      if (typeof ed.editor.gotoLine === 'function') {
        ed.editor.gotoLine(target.line, target.col - 1, false);
      }
      if (typeof ed.editor.scrollToLine === 'function') {
        ed.editor.scrollToLine(target.line - 1, true, false, () => {});
      }
      if (ed.editor.selection && typeof ed.editor.selection.setSelectionRange === 'function') {
        ed.editor.selection.setSelectionRange({
          start: { row: target.line - 1, column: target.col - 1 },
          end: { row: target.endLine - 1, column: target.endCol - 1 }
        });
      }
    }
  } catch {}
  return localIndex;
}
`

export function buildExecuteVirtualEditorFindScript(params: {
  query: string
  patterns: CompiledFindPattern[]
  maxMatches?: number
  maxListItems?: number
}): string {
  const payload = JSON.stringify({
    query: params.query,
    patterns: params.patterns,
    maxMatches: params.maxMatches ?? WEB_TOOL_FIND_MAX_MATCHES,
    maxListItems: params.maxListItems ?? WEB_TOOL_FIND_MAX_LIST_ITEMS
  })

  return `(() => {
    // Fast exit (<0.1ms) on normal pages without any virtualized code editor
    const hasQuick = Boolean(document.querySelector(${JSON.stringify(VIRTUAL_EDITOR_SELECTORS)}));
    let hasFrameQuick = false;
    if (!hasQuick) {
      try {
        const frames = document.querySelectorAll('iframe');
        for (let i = 0; i < frames.length; i++) {
          try {
            if (frames[i].contentDocument && frames[i].contentDocument.querySelector(${JSON.stringify(VIRTUAL_EDITOR_SELECTORS)})) {
              hasFrameQuick = true;
              break;
            }
          } catch {}
        }
      } catch {}
    }
    if (!hasQuick && !hasFrameQuick) {
      if (globalThis.__mvVeFindState) {
        ${VIRTUAL_EDITOR_RUNTIME}
        __mvVeClearDecorations(globalThis.__mvVeFindState);
        globalThis.__mvVeFindState = null;
      }
      return null;
    }

    ${VIRTUAL_EDITOR_RUNTIME}
    if (globalThis.__mvVeFindState) {
      __mvVeClearDecorations(globalThis.__mvVeFindState);
      globalThis.__mvVeFindState = null;
    }

    const cfg = ${payload};
    const editors = [];
    __mvVeCollectEditorsInDoc(document, null, editors);
    try {
      const frames = document.querySelectorAll('iframe');
      for (let i = 0; i < frames.length; i++) {
        try {
          if (frames[i].contentDocument) {
            __mvVeCollectEditorsInDoc(frames[i].contentDocument, frames[i], editors);
          }
        } catch {}
      }
    } catch {}

    if (editors.length === 0) return null;

    const compiled = [];
    for (const p of cfg.patterns) {
      try {
        compiled.push({ term: p.term, termIndex: p.termIndex, regex: new RegExp(p.source, p.flags) });
      } catch {
        return null;
      }
    }

    const termCounts = cfg.patterns.map((p) => ({ term: p.term, termIndex: p.termIndex, count: 0 }));
    const matches = [];
    const items = [];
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

    for (let editorIdx = 0; editorIdx < editors.length; editorIdx++) {
      const ed = editors[editorIdx];
      ed.editorIdx = editorIdx;
      let text = '';
      try {
        if (ed.kind === 'monaco' && ed.model) text = String(ed.model.getValue() || '');
        else if (ed.kind === 'cm5' && ed.cm) text = String(ed.cm.getValue() || '');
        else if (ed.kind === 'cm6' && ed.view) text = String(ed.view.state.doc.toString() || '');
        else if (ed.kind === 'ace' && ed.editor) text = String(ed.editor.getValue() || '');
      } catch {
        continue;
      }

      // Mark DOM container so isolated-world DOM walker skips partial virtualized lines (zero duplicates!)
      try { ed.domEl.setAttribute(__MV_VE_ATTR, '1'); } catch {}

      if (!text) continue;
      const hits = [];
      for (const c of compiled) {
        c.regex.lastIndex = 0;
        let m;
        let guard = 0;
        while ((m = c.regex.exec(text)) !== null) {
          if (++guard > 8000) break;
          if (m[0].length === 0) {
            c.regex.lastIndex++;
            continue;
          }
          hits.push({ start: m.index, end: m.index + m[0].length, termIndex: c.termIndex });
          if (hits.length >= cfg.maxMatches) break;
        }
      }
      if (hits.length === 0) continue;
      hits.sort((a, b) => a.start - b.start || b.end - a.end || a.termIndex - b.termIndex);

      const lineStarts = __mvVeBuildLineStarts(text);
      const totalLines = Math.max(1, lineStarts.length);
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

        const startPos = __mvVeOffsetToLineCol(lineStarts, hit.start);
        const endPos = __mvVeOffsetToLineCol(lineStarts, hit.end);
        const localIndex = matches.length;
        const yRatio = Math.max(0, Math.min(1, (startPos.line - 1) / totalLines));
        const snip = buildSnippet(text, hit.start, hit.end);

        matches.push({
          localIndex,
          editorIdx,
          startOffset: hit.start,
          endOffset: hit.end,
          line: startPos.line,
          col: startPos.col,
          endLine: endPos.line,
          endCol: endPos.col,
          termIndex: hit.termIndex,
          yRatio
        });
        if (termCounts[hit.termIndex]) termCounts[hit.termIndex].count++;
        if (items.length < cfg.maxListItems) {
          items.push({
            localIndex,
            termIndex: hit.termIndex,
            matchedText: snip.matchedText,
            beforeText: snip.beforeText,
            afterText: snip.afterText,
            lineText: snip.lineText,
            heading: '代码编辑器 · 第 ' + startPos.line + ' 行',
            yRatio
          });
        }
      }
    }

    const state = {
      query: cfg.query,
      editors,
      matches,
      activeIndex: -1
    };
    globalThis.__mvVeFindState = state;

    // Paint non-active match highlights in Monaco editors immediately
    for (const ed of editors) {
      if (ed.kind === 'monaco') {
        const list = matches.filter((m) => m.editorIdx === ed.editorIdx);
        __mvVeApplyMonacoDecorations(ed, list, -1);
      }
    }

    return {
      editorCount: editors.length,
      total: matches.length,
      activeIndex: -1,
      truncated,
      termStats: termCounts,
      termIndices: matches.map((m) => m.termIndex),
      items
    };
  })();`
}

export function buildJumpVirtualEditorFindScript(localIndex: number, shouldScroll = true): string {
  return `(() => {
    ${VIRTUAL_EDITOR_RUNTIME}
    const state = globalThis.__mvVeFindState;
    if (!state) return { ok: false, activeIndex: -1, total: 0 };
    const idx = __mvVeJumpToMatch(state, ${Math.floor(localIndex)}, ${Boolean(shouldScroll)});
    return { ok: true, activeIndex: idx, total: state.matches.length };
  })();`
}

export function buildClearVirtualEditorFindScript(): string {
  return `(() => {
    if (!globalThis.__mvVeFindState && !document.querySelector('[data-mv-find-ve-indexed]')) {
      return true;
    }
    ${VIRTUAL_EDITOR_RUNTIME}
    if (globalThis.__mvVeFindState) {
      __mvVeClearDecorations(globalThis.__mvVeFindState);
      globalThis.__mvVeFindState = null;
    } else {
      __mvVeClearDecorations({ editors: [] });
    }
    return true;
  })();`
}
