import type {
  AiModelTier,
  AiPluginDefinition,
  AiPluginFieldSpec,
  PluginCategory,
  PluginIconName,
  PluginManifest
} from '../types'

const ALLOWED_ICONS = new Set<PluginIconName>([
  'braces',
  'database',
  'code',
  'wand',
  'hash',
  'clock',
  'table',
  'terminal',
  'file-text',
  'sparkles',
  'camera',
  'folder-search',
  'wifi',
  'ruler',
  'inbox',
  'layout-grid',
  'coffee',
  'sticky-note',
  'wallet',
  'hourglass',
  'package',
  'quote',
  'image-plus',
  'hard-drive'
])

const ALLOWED_CATEGORIES = new Set<PluginCategory>(['developer', 'data', 'text', 'format'])
const ALLOWED_TIERS = new Set<AiModelTier>(['main', 'fast', 'reasoning', 'vision', 'embedding'])
const ALLOWED_OUTPUT_FORMATS = new Set(['markdown', 'text', 'json', 'code', 'mermaid'] as const)

export type AiGeneratedExtensionKind = 'html-app' | 'ai-tool' | 'script'

export interface AiGeneratedExtensionDraft {
  extensionKind: AiGeneratedExtensionKind
  manifest: PluginManifest
  /** Full single-file HTML+CSS+JS source when extensionKind === 'html-app' */
  htmlSource?: string
  summary: string
}

export type AiExtensionParseResult =
  | { ok: true; draft: AiGeneratedExtensionDraft }
  | { ok: false; error: string; truncated?: boolean }

/**
 * Strict 100% offline CSP: zero network egress, zero remote CDN/scripts, zero plugins.
 */
export const OFFLINE_AI_APP_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none';"

/**
 * Shared Apple/Craft pure-white MarkVault Workbench CSS injected automatically into every
 * AI-generated offline plugin so it looks and feels identical to built-in tools like JSON Workbench.
 */
export const MARKVAULT_OFFLINE_SDK_CSS = `
:root {
  --mv-bg: #ffffff;
  --mv-bg-subtle: #f7f8fa;
  --mv-bg-hover: #f1f3f6;
  --mv-bg-active: #e8ecf1;
  --mv-border: rgba(15, 23, 42, 0.085);
  --mv-border-strong: rgba(15, 23, 42, 0.15);
  --mv-text: #18181b;
  --mv-text-secondary: #52525b;
  --mv-text-tertiary: #8b929e;
  --mv-accent: #2563eb;
  --mv-accent-hover: #1d4ed8;
  --mv-accent-soft: rgba(37, 99, 235, 0.10);
  --mv-success: #059669;
  --mv-success-soft: rgba(5, 150, 105, 0.10);
  --mv-danger: #dc2626;
  --mv-danger-soft: rgba(220, 38, 38, 0.10);
  --mv-warning: #d97706;
  --mv-warning-soft: rgba(217, 119, 6, 0.12);
  --mv-shadow-xs: 0 1px 2px rgba(15, 23, 42, 0.04);
  --mv-shadow-sm: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 1px rgba(15, 23, 42, 0.03);
  --mv-radius-sm: 6px;
  --mv-radius: 8px;
  --mv-radius-lg: 11px;
  --mv-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --mv-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
}
html[data-theme="dark"] {
  --mv-bg: #161618;
  --mv-bg-subtle: #1d1e22;
  --mv-bg-hover: #26272c;
  --mv-bg-active: #303238;
  --mv-border: rgba(255, 255, 255, 0.09);
  --mv-border-strong: rgba(255, 255, 255, 0.16);
  --mv-text: #f4f4f5;
  --mv-text-secondary: #a1a1aa;
  --mv-text-tertiary: #71717a;
  --mv-accent: #60a5fa;
  --mv-accent-hover: #93c5fd;
  --mv-accent-soft: rgba(96, 165, 250, 0.16);
  --mv-success: #34d399;
  --mv-success-soft: rgba(16, 185, 129, 0.16);
  --mv-danger: #f87171;
  --mv-danger-soft: rgba(239, 68, 68, 0.16);
  --mv-warning: #fbbf24;
  --mv-warning-soft: rgba(245, 158, 11, 0.16);
  --mv-shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.25);
  --mv-shadow-sm: 0 2px 6px rgba(0, 0, 0, 0.32);
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0; padding: 0; height: 100%;
  background: var(--mv-bg); color: var(--mv-text);
  font-family: var(--mv-sans); font-size: 13px; line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
::selection { background: var(--mv-accent-soft); color: var(--mv-text); }
:focus-visible { outline: none; box-shadow: 0 0 0 2.5px var(--mv-accent-soft); }
h1, h2, h3, h4 { margin: 0; color: var(--mv-text); letter-spacing: -0.015em; font-weight: 600; }
h1 { font-size: 17px; }
h2 { font-size: 14.5px; }
h3 { font-size: 13px; }
p { margin: 0; }
label { font-size: 12px; font-weight: 500; color: var(--mv-text-secondary); }
hr { border: 0; border-top: 1px solid var(--mv-border); margin: 12px 0; }
code {
  font-family: var(--mv-mono); font-size: 12px; padding: 1px 5px; border-radius: 5px;
  background: var(--mv-bg-subtle); border: 1px solid var(--mv-border);
}
pre {
  margin: 0; padding: 10px 12px; border-radius: var(--mv-radius);
  border: 1px solid var(--mv-border); background: var(--mv-bg-subtle);
  font-family: var(--mv-mono); font-size: 12px; line-height: 1.65; overflow: auto;
}
pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
input[type="checkbox"], input[type="radio"], input[type="range"] { accent-color: var(--mv-accent); }
details > summary { cursor: pointer; font-weight: 500; color: var(--mv-text-secondary); }
::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(128, 128, 138, 0.26); border-radius: 999px; }
::-webkit-scrollbar-thumb:hover { background: rgba(128, 128, 138, 0.42); }
.mv-app { display: flex; flex-direction: column; height: 100vh; overflow: hidden; background: var(--mv-bg); }
.mv-toolbar {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
  min-height: 42px; padding: 6px 12px; border-bottom: 1px solid var(--mv-border);
  background: var(--mv-bg); flex-shrink: 0;
}
.mv-toolbar-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.mv-divider { width: 1px; height: 16px; background: var(--mv-border); flex-shrink: 0; margin: 0 2px; }
.mv-split { display: grid; grid-template-columns: 1fr 1fr; flex: 1; min-height: 0; overflow: hidden; }
.mv-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--mv-bg); }
.mv-pane + .mv-pane { border-left: 1px solid var(--mv-border); }
.mv-pane-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-height: 36px; padding: 5px 12px; border-bottom: 1px solid var(--mv-border);
  font-size: 12px; font-weight: 600; color: var(--mv-text-secondary);
  background: var(--mv-bg-subtle); flex-shrink: 0;
}
.mv-pane-body { flex: 1; min-height: 0; overflow: auto; padding: 12px; }
.mv-editor {
  width: 100%; height: 100%; border: 0; outline: none; resize: none; padding: 12px 14px;
  background: var(--mv-bg); color: var(--mv-text);
  font-family: var(--mv-mono); font-size: 12.5px; line-height: 1.65; tab-size: 2;
}
.mv-editor::placeholder, .mv-input::placeholder, .mv-textarea::placeholder { color: var(--mv-text-tertiary); }
.mv-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  height: 28px; padding: 0 10px; border-radius: var(--mv-radius); border: 1px solid var(--mv-border);
  background: var(--mv-bg); color: var(--mv-text); font-family: inherit; font-size: 12px; font-weight: 500;
  cursor: pointer; white-space: nowrap; box-shadow: var(--mv-shadow-xs);
  transition: background .12s ease, border-color .12s ease, color .12s ease, transform .1s ease, box-shadow .12s ease;
}
.mv-btn:hover:not(:disabled) { background: var(--mv-bg-hover); border-color: var(--mv-border-strong); }
.mv-btn:active:not(:disabled) { transform: scale(0.98); }
.mv-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.mv-btn-sm { height: 24px; padding: 0 8px; font-size: 11.5px; border-radius: var(--mv-radius-sm); }
.mv-btn-icon { width: 28px; padding: 0; }
.mv-btn-primary {
  background: var(--mv-text); color: var(--mv-bg); border-color: transparent;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), var(--mv-shadow-xs);
}
.mv-btn-primary:hover:not(:disabled) { opacity: 0.9; background: var(--mv-text); border-color: transparent; }
.mv-btn-accent {
  background: var(--mv-accent); color: #fff; border-color: transparent;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), var(--mv-shadow-xs);
}
.mv-btn-accent:hover:not(:disabled) { background: var(--mv-accent-hover); border-color: transparent; }
.mv-btn-ghost { border-color: transparent; background: transparent; color: var(--mv-text-secondary); box-shadow: none; }
.mv-btn-ghost:hover:not(:disabled) { background: var(--mv-bg-hover); border-color: transparent; color: var(--mv-text); }
.mv-segmented {
  display: inline-flex; align-items: center; gap: 2px; padding: 2px;
  border-radius: var(--mv-radius); background: var(--mv-bg-subtle); border: 1px solid var(--mv-border);
}
.mv-seg-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  height: 24px; padding: 0 10px; border: 0; border-radius: var(--mv-radius-sm);
  background: transparent; color: var(--mv-text-secondary); font-family: inherit;
  font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
  transition: background .14s ease, color .14s ease, box-shadow .14s ease;
}
.mv-seg-btn:hover { color: var(--mv-text); }
.mv-seg-btn.is-active, .mv-seg-btn[aria-pressed="true"], .mv-seg-btn[aria-selected="true"] {
  background: var(--mv-bg); color: var(--mv-text); box-shadow: var(--mv-shadow-xs);
}
.mv-tabs { display: inline-flex; align-items: center; gap: 2px; }
.mv-tab {
  position: relative; display: inline-flex; align-items: center; gap: 5px;
  height: 26px; padding: 0 9px; border: 0; border-radius: var(--mv-radius-sm);
  background: transparent; color: var(--mv-text-secondary); font-family: inherit;
  font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
  transition: background .12s ease, color .12s ease;
}
.mv-tab:hover { background: var(--mv-bg-hover); color: var(--mv-text); }
.mv-tab.is-active, .mv-tab[aria-selected="true"] {
  background: var(--mv-accent-soft); color: var(--mv-accent);
}
.mv-input, .mv-select, .mv-textarea {
  border-radius: var(--mv-radius); border: 1px solid var(--mv-border);
  background: var(--mv-bg); color: var(--mv-text); font-family: inherit; font-size: 12.5px; outline: none;
  transition: border-color .14s ease, box-shadow .14s ease;
}
.mv-input, .mv-select { height: 28px; padding: 0 9px; }
.mv-textarea { width: 100%; padding: 8px 10px; resize: vertical; line-height: 1.55; }
.mv-input:focus, .mv-select:focus, .mv-textarea:focus {
  border-color: var(--mv-accent);
  box-shadow: 0 0 0 3px var(--mv-accent-soft);
}
.mv-card {
  border: 1px solid var(--mv-border); border-radius: var(--mv-radius-lg);
  background: var(--mv-bg); padding: 12px; box-shadow: var(--mv-shadow-xs);
}
.mv-badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 500; background: var(--mv-bg-subtle); color: var(--mv-text-secondary);
  border: 1px solid var(--mv-border);
}
.mv-badge-ok { background: var(--mv-success-soft); color: var(--mv-success); border-color: transparent; }
.mv-badge-err { background: var(--mv-danger-soft); color: var(--mv-danger); border-color: transparent; }
.mv-badge-accent { background: var(--mv-accent-soft); color: var(--mv-accent); border-color: transparent; }
.mv-badge-warn { background: var(--mv-warning-soft); color: var(--mv-warning); border-color: transparent; }
.mv-kbd {
  display: inline-flex; align-items: center; padding: 1px 5px; border-radius: 4px;
  border: 1px solid var(--mv-border-strong); background: var(--mv-bg-subtle);
  font-family: var(--mv-mono); font-size: 10.5px; color: var(--mv-text-secondary);
}
.mv-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  padding: 28px 16px; text-align: center; color: var(--mv-text-tertiary); font-size: 12.5px;
}
.mv-error {
  margin: 8px 12px 0; padding: 8px 11px; border-radius: var(--mv-radius);
  border: 1px solid rgba(220, 38, 38, 0.22); background: var(--mv-danger-soft);
  color: var(--mv-danger); font-size: 12px; font-family: var(--mv-mono); line-height: 1.5;
}
.mv-status {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  min-height: 28px; padding: 4px 12px; border-top: 1px solid var(--mv-border);
  background: var(--mv-bg-subtle); font-size: 11.5px; color: var(--mv-text-tertiary);
  font-variant-numeric: tabular-nums; flex-shrink: 0;
}
.mv-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.mv-table th, .mv-table td { padding: 7px 10px; border-bottom: 1px solid var(--mv-border); text-align: left; }
.mv-table th { font-weight: 600; color: var(--mv-text-secondary); background: var(--mv-bg-subtle); position: sticky; top: 0; }
.mv-table tbody tr:hover { background: var(--mv-bg-subtle); }
.mv-tree { font-family: var(--mv-mono); font-size: 12.5px; line-height: 1.7; }
.mv-tree-row {
  display: flex; align-items: baseline; gap: 5px; padding: 2px 6px; border-radius: var(--mv-radius-sm);
  cursor: default; transition: background .1s ease;
}
.mv-tree-row:hover { background: var(--mv-bg-hover); }
.mv-tree-toggle {
  display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px;
  border: 0; border-radius: 4px; background: transparent; color: var(--mv-text-tertiary);
  cursor: pointer; flex-shrink: 0; padding: 0;
}
.mv-tree-toggle:hover { background: var(--mv-bg-active); color: var(--mv-text); }
.mv-tree-key { color: var(--mv-text); font-weight: 500; }
.mv-tree-val { color: var(--mv-accent); word-break: break-all; }
.mv-stats {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px;
}
.mv-stat {
  border: 1px solid var(--mv-border); border-radius: var(--mv-radius);
  background: var(--mv-bg-subtle); padding: 8px 11px; display: flex; flex-direction: column; gap: 2px;
}
.mv-stat-label { font-size: 11px; color: var(--mv-text-tertiary); font-weight: 500; }
.mv-stat-value { font-size: 16px; font-weight: 650; color: var(--mv-text); font-variant-numeric: tabular-nums; letter-spacing: -0.015em; }
.mv-section { display: flex; flex-direction: column; gap: 8px; }
.mv-section-title { font-size: 11.5px; font-weight: 600; color: var(--mv-text-secondary); letter-spacing: 0.01em; }
.mv-code-block {
  border: 1px solid var(--mv-border); border-radius: var(--mv-radius); background: var(--mv-bg-subtle);
  padding: 10px 12px; font-family: var(--mv-mono); font-size: 12px; line-height: 1.65;
  white-space: pre-wrap; word-break: break-word; overflow: auto;
}
.mv-list { display: flex; flex-direction: column; gap: 4px; }
.mv-list-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 7px 10px; border-radius: var(--mv-radius); border: 1px solid transparent;
  background: transparent; transition: background .12s ease, border-color .12s ease;
}
.mv-list-item:hover { background: var(--mv-bg-subtle); border-color: var(--mv-border); }
.mv-list-item.is-active { background: var(--mv-accent-soft); border-color: transparent; color: var(--mv-accent); }
.mv-pill-group { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.mv-pill {
  display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 9px;
  border-radius: 999px; border: 1px solid var(--mv-border); background: var(--mv-bg);
  color: var(--mv-text-secondary); font-family: inherit; font-size: 11.5px; font-weight: 500;
  cursor: pointer; transition: background .12s ease, border-color .12s ease, color .12s ease;
}
.mv-pill:hover { background: var(--mv-bg-hover); color: var(--mv-text); }
.mv-pill.is-active { background: var(--mv-accent-soft); border-color: transparent; color: var(--mv-accent); }
.mv-callout {
  padding: 9px 12px; border-radius: var(--mv-radius); border: 1px solid var(--mv-border);
  background: var(--mv-bg-subtle); color: var(--mv-text-secondary); font-size: 12px; line-height: 1.55;
}
.mv-mono { font-family: var(--mv-mono); }
.mv-num { font-variant-numeric: tabular-nums; }
@media (max-width: 520px) {
  .mv-split { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; }
  .mv-pane + .mv-pane { border-left: 0; border-top: 1px solid var(--mv-border); }
}
`

/**
 * Sandboxed `window.MarkVault` postMessage bridge injected into offline plugins so they can
 * safely copy, paste, insert into the active note, create notes, and persist drafts offline.
 */
export const MARKVAULT_OFFLINE_BRIDGE_JS = `(function(){
  if (window.MarkVault) return;
  var seq = 0;
  var pending = Object.create(null);
  var initText = '';
  var initListeners = [];
  function callHost(action, payload, timeoutMs) {
    return new Promise(function(resolve) {
      var id = 'mvb_' + (++seq);
      pending[id] = resolve;
      try {
        window.parent.postMessage({ __mvOfflineBridge: true, id: id, action: action, payload: payload }, '*');
      } catch (e) {
        delete pending[id];
        resolve({ ok: false, error: String(e) });
      }
      setTimeout(function(){
        if (pending[id]) { delete pending[id]; resolve({ ok: false, error: 'timeout' }); }
      }, timeoutMs || 8000);
    });
  }
  window.addEventListener('message', function(ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.__mvOfflineBridgeReply && d.id && pending[d.id]) {
      var fn = pending[d.id];
      delete pending[d.id];
      fn(d);
    } else if (d.__mvOfflineEvent === 'theme') {
      document.documentElement.setAttribute('data-theme', d.theme === 'dark' ? 'dark' : 'light');
    } else if (d.__mvOfflineEvent === 'initialText') {
      initText = typeof d.text === 'string' ? d.text : '';
      for (var i = 0; i < initListeners.length; i++) {
        try { initListeners[i](initText); } catch (e) {}
      }
    }
  });
  window.MarkVault = {
    copy: function(text) { return callHost('copy', { text: String(text == null ? '' : text) }).then(function(r){ return Boolean(r && r.ok); }); },
    readClipboard: function() { return callHost('readClipboard', {}).then(function(r){ return (r && typeof r.text === 'string') ? r.text : ''; }); },
    readClipboardImage: function() { return callHost('readClipboardImage', {}, 15000).then(function(r){ return { ok: Boolean(r && r.ok), dataUrl: (r && r.dataUrl) || null, width: r && r.width, height: r && r.height, error: r && r.error }; }); },
    captureRegion: function() { return callHost('captureRegion', {}, 120000).then(function(r){ return { ok: Boolean(r && r.ok), canceled: Boolean(r && r.canceled), dataUrl: r && r.dataUrl, width: r && r.width, height: r && r.height, error: r && r.error }; }); },
    ocrImage: function(dataUrl, language) { return callHost('ocrImage', { dataUrl: String(dataUrl || ''), language: language || 'auto' }, 65000).then(function(r){ return { ok: Boolean(r && r.ok), text: (r && r.text) || '', lines: (r && Array.isArray(r.lines)) ? r.lines : [], lineCount: (r && typeof r.lineCount === 'number') ? r.lineCount : 0, engine: r && r.engine, error: r && r.error }; }); },
    folder: {
      pick: function() { return callHost('folderPick', {}, 120000).then(function(r){ return { ok: Boolean(r && r.ok), canceled: Boolean(r && r.canceled), scopeId: r && r.scopeId, folderName: r && r.folderName, error: r && r.error }; }); },
      search: function(scopeId, options) {
        var opts = options && typeof options === 'object' ? options : {};
        return callHost('folderSearch', { scopeId: String(scopeId || ''), query: opts.query, mode: opts.mode, extensions: opts.extensions, maxResults: opts.maxResults }, 15000).then(function(r){ return { ok: Boolean(r && r.ok), folderName: r && r.folderName, items: (r && Array.isArray(r.items)) ? r.items : [], truncated: Boolean(r && r.truncated), scannedFiles: (r && typeof r.scannedFiles === 'number') ? r.scannedFiles : 0, error: r && r.error }; });
      },
      readFile: function(scopeId, relativePath, maxChars) {
        return callHost('folderReadFile', { scopeId: String(scopeId || ''), relativePath: String(relativePath || ''), maxChars: maxChars }, 10000).then(function(r){ return { ok: Boolean(r && r.ok), relativePath: r && r.relativePath, content: r && r.content, truncated: Boolean(r && r.truncated), size: r && r.size, error: r && r.error }; });
      }
    },
    insertToNote: function(markdown) { return callHost('insertToNote', { markdown: String(markdown == null ? '' : markdown) }).then(function(r){ return Boolean(r && r.ok); }); },
    createNote: function(title, markdown) { return callHost('createNote', { title: String(title || 'AI 扩展输出'), markdown: String(markdown == null ? '' : markdown) }).then(function(r){ return Boolean(r && r.ok); }); },
    toast: function(message, kind) { return callHost('toast', { message: String(message || ''), kind: kind || 'info' }); },
    getCapabilities: function() { return ['clipboard', 'clipboardImage', 'notes', 'storage', 'ai', 'captureRegion', 'ocr', 'folderReadOnly']; },
    getInitialText: function() { return initText; },
    onInitialText: function(cb) { if (typeof cb === 'function') { initListeners.push(cb); if (initText) { try { cb(initText); } catch (e) {} } } },
    getCurrentNote: function() { return callHost('getCurrentNote', {}).then(function(r){ return (r && r.ok && r.note) ? r.note : null; }); },
    searchNotes: function(query, limit) { return callHost('searchNotes', { query: String(query || ''), limit: Number(limit) || 10 }).then(function(r){ return (r && Array.isArray(r.items)) ? r.items : []; }); },
    ai: {
      ask: function(prompt, options) {
        var opts = options && typeof options === 'object' ? options : {};
        return callHost('aiAsk', {
          prompt: String(prompt == null ? '' : prompt),
          systemPrompt: opts.systemPrompt ? String(opts.systemPrompt) : undefined,
          tier: opts.tier ? String(opts.tier) : undefined
        }, 60000).then(function(r){
          if (r && r.ok) return { ok: true, text: String(r.text || ''), model: r.model || '' };
          return { ok: false, text: '', error: (r && r.error) || 'AI 调用失败' };
        });
      }
    },
    storage: {
      get: function(key) { return callHost('storageGet', { key: String(key) }).then(function(r){ return r ? r.value : null; }); },
      set: function(key, value) { return callHost('storageSet', { key: String(key), value: value == null ? '' : String(value) }).then(function(r){ return Boolean(r && r.ok); }); }
    }
  };
  var errCount = 0;
  function reportRuntimeError(kind, message, line, col) {
    if (errCount >= 10) return;
    errCount += 1;
    try {
      window.parent.postMessage({
        __mvOfflineBridge: true,
        id: 'err_' + errCount,
        action: 'runtimeError',
        payload: {
          kind: String(kind || 'error'),
          message: String(message || '脚本运行出错').slice(0, 400),
          line: typeof line === 'number' && line > 0 ? line : undefined,
          col: typeof col === 'number' && col > 0 ? col : undefined
        }
      }, '*');
    } catch (e) {}
  }
  window.addEventListener('error', function(ev) {
    var msg = (ev && ev.message) || (ev && ev.error && ev.error.message) || '脚本运行错误';
    reportRuntimeError('error', msg, ev && ev.lineno, ev && ev.colno);
  });
  window.addEventListener('unhandledrejection', function(ev) {
    var reason = ev && ev.reason;
    var msg = (reason && reason.message) ? reason.message : String(reason || '未处理的异步错误');
    reportRuntimeError('unhandledrejection', msg);
  });
  try { window.parent.postMessage({ __mvOfflineBridge: true, id: 'ready', action: 'ready', payload: {} }, '*'); } catch (e) {}
})();`

/**
 * Ensures AI-generated standalone HTML apps run 100% offline with zero external network egress.
 */
export function injectOfflineCspIntoHtml(rawHtml: string): string {
  const html = rawHtml.trim()
  if (!html) return ''
  const stripped = html.replace(
    /<meta[^>]+http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi,
    ''
  )
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_AI_APP_CSP}">`
  if (/<head[^>]*>/i.test(stripped)) {
    return stripped.replace(/<head([^>]*)>/i, (_m, attrs: string) => `<head${attrs}>\n  ${cspTag}`)
  }
  if (/<html[^>]*>/i.test(stripped)) {
    return stripped.replace(
      /<html([^>]*)>/i,
      (_m, attrs: string) => `<html${attrs}>\n<head>\n  <meta charset="UTF-8">\n  ${cspTag}\n</head>`
    )
  }
  return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  ${cspTag}\n</head>\n<body>\n${stripped}\n</body>\n</html>`
}

/**
 * Wraps an AI-generated offline plugin HTML document with MarkVault's strict offline CSP,
 * pure-white native Workbench CSS kit, and sandboxed `window.MarkVault` postMessage bridge.
 */
export function buildOfflineAppDocument(
  rawHtml: string,
  options?: { theme?: 'light' | 'dark' }
): string {
  const withCsp = injectOfflineCspIntoHtml(rawHtml)
  if (!withCsp) return ''
  const themeAttr = options?.theme === 'dark' ? 'dark' : 'light'
  const sdkBlock = `<style data-mv-offline-sdk>${MARKVAULT_OFFLINE_SDK_CSS}</style>\n<script data-mv-offline-bridge>${MARKVAULT_OFFLINE_BRIDGE_JS}</script>`

  let doc = withCsp
  if (/<html[^>]*>/i.test(doc)) {
    doc = doc.replace(/<html([^>]*)>/i, (_m, attrs: string) => {
      const cleaned = attrs.replace(/\sdata-theme\s*=\s*["'][^"']*["']/gi, '')
      return `<html${cleaned} data-theme="${themeAttr}">`
    })
  }
  // Place SDK right after the CSP meta tag so CSP is strictly byte-0 authoritative
  const cspMetaRe = /(<meta[^>]+http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>)/i
  if (cspMetaRe.test(doc)) {
    doc = doc.replace(cspMetaRe, (_m, tag: string) => `${tag}\n${sdkBlock}`)
  } else if (/<head[^>]*>/i.test(doc)) {
    doc = doc.replace(/<head([^>]*)>/i, (_m, attrs: string) => `<head${attrs}>\n${sdkBlock}`)
  } else {
    doc = `${sdkBlock}\n${doc}`
  }
  return doc
}

/**
 * Renders an `ai-tool` plugin's prompt template with main input and structured field values.
 */
export function renderAiPluginPrompt(
  def: AiPluginDefinition,
  mainInput: string,
  fieldValues: Record<string, string | boolean>
): { systemPrompt: string; userPrompt: string } {
  const normalizedValues = new Map<string, string>()
  for (const field of def.fields ?? []) {
    const raw = fieldValues[field.id]
    if (field.type === 'toggle') {
      const boolVal =
        typeof raw === 'boolean'
          ? raw
          : raw === 'true' || (raw === undefined && field.defaultValue === 'true')
      normalizedValues.set(field.id, boolVal ? '是' : '否')
    } else {
      const strVal = typeof raw === 'string' ? raw : field.defaultValue ?? ''
      normalizedValues.set(field.id, strVal.trim())
    }
  }
  for (const [k, v] of Object.entries(fieldValues)) {
    if (!normalizedValues.has(k)) {
      normalizedValues.set(k, typeof v === 'boolean' ? (v ? '是' : '否') : String(v ?? '').trim())
    }
  }

  const usedKeys = new Set<string>()
  const trimmedInput = mainInput.trim()

  let userPrompt = (def.promptTemplate || '{{input}}').replace(
    /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g,
    (_m, key: string) => {
      usedKeys.add(key)
      if (key === 'input') return trimmedInput
      return normalizedValues.get(key) ?? ''
    }
  )

  const extraLines: string[] = []
  for (const field of def.fields ?? []) {
    if (usedKeys.has(field.id)) continue
    const val = normalizedValues.get(field.id)
    if (val) {
      extraLines.push(`- ${field.label}：${val}`)
    }
  }
  if (extraLines.length > 0) {
    userPrompt = `${extraLines.join('\n')}\n\n${userPrompt}`
  }
  if (!usedKeys.has('input') && trimmedInput) {
    userPrompt = `${userPrompt.trim()}\n\n输入内容：\n${trimmedInput}`
  }

  return {
    systemPrompt: (def.systemPrompt || '你是 MarkVault 内置的智能扩展助手，请准确、清晰、结构化地完成任务。').trim(),
    userPrompt: userPrompt.trim()
  }
}

function slugifyId(raw: string, prefix: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
  if (ascii.length >= 2 && !ascii.startsWith('builtin.')) {
    const base = ascii.startsWith('ext.') ? ascii : `${prefix}${ascii}`
    return base.slice(0, 56)
  }
  let hash = 2166136261
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${prefix}${(hash >>> 0).toString(36)}`
}

function sanitizeFields(raw: unknown): AiPluginFieldSpec[] {
  if (!Array.isArray(raw)) return []
  const out: AiPluginFieldSpec[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (out.length >= 10) break
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 28) : ''
    if (!label) continue
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : ''
    const id =
      /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(rawId) && rawId !== 'input'
        ? rawId
        : `field_${out.length + 1}`
    if (seen.has(id)) continue
    seen.add(id)
    const rawType = typeof obj.type === 'string' ? obj.type.trim() : 'text'
    const type: AiPluginFieldSpec['type'] =
      rawType === 'select' || rawType === 'textarea' || rawType === 'toggle' ? rawType : 'text'
    const options =
      type === 'select' && Array.isArray(obj.options)
        ? obj.options
            .map((o) => String(o ?? '').trim())
            .filter(Boolean)
            .slice(0, 16)
        : undefined
    if (type === 'select' && (!options || options.length === 0)) continue
    out.push({
      id,
      label,
      type,
      placeholder:
        typeof obj.placeholder === 'string' ? obj.placeholder.trim().slice(0, 80) : undefined,
      defaultValue:
        typeof obj.defaultValue === 'string'
          ? obj.defaultValue.trim().slice(0, 120)
          : typeof obj.defaultValue === 'boolean'
            ? String(obj.defaultValue)
            : options?.[0],
      options,
      required: Boolean(obj.required)
    })
  }
  return out
}

function extractBalancedJsonBlocks(text: string): string[] {
  const candidates: string[] = []
  const fenceRe = /```(?:json|markvault-plugin)?\s*\n([\s\S]*?)```/gi
  let m: RegExpExecArray | null
  while ((m = fenceRe.exec(text)) !== null) {
    if (m[1]?.trim()) candidates.unshift(m[1].trim())
  }
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1))
  }
  return candidates
}

interface ExtractedHtmlCandidate {
  html: string
  closed: boolean
}

function extractHtmlCandidate(text: string): ExtractedHtmlCandidate | null {
  const closedRe = /```(?:html?|xml)\s*\n([\s\S]*?)```/gi
  let lastClosed: string | null = null
  let m: RegExpExecArray | null
  while ((m = closedRe.exec(text)) !== null) {
    const body = m[1]?.trim()
    if (body && /<(?:!doctype|html|head|body|div|style|script)\b/i.test(body)) {
      lastClosed = body
    }
  }
  if (lastClosed) {
    return { html: lastClosed, closed: true }
  }

  const genericRe = /```\s*\n([\s\S]*?)```/g
  while ((m = genericRe.exec(text)) !== null) {
    const body = m[1]?.trim()
    if (body && /(?:<!doctype\s+html|<html\b)/i.test(body)) {
      lastClosed = body
    }
  }
  if (lastClosed) {
    return { html: lastClosed, closed: true }
  }

  const openFenceMatch = /```(?:html?)?\s*\n([\s\S]+)$/i.exec(text)
  if (openFenceMatch?.[1]) {
    const body = openFenceMatch[1].trim()
    if (/<(?:!doctype|html|head|body|div|style|script)\b/i.test(body)) {
      const hasClosingHtml = /<\/html\s*>/i.test(body)
      return { html: body, closed: hasClosingHtml }
    }
  }

  const bareClosed = /(<!doctype\s+html[\s\S]*?<\/html\s*>|<html\b[\s\S]*?<\/html\s*>)/i.exec(text)
  if (bareClosed?.[1]) {
    return { html: bareClosed[1].trim(), closed: true }
  }
  const bareOpen = /(<!doctype\s+html[\s\S]+|<html\b[\s\S]+)/i.exec(text)
  if (bareOpen?.[1] && bareOpen[1].trim().length >= 80) {
    return { html: bareOpen[1].trim(), closed: false }
  }

  return null
}

/**
 * Seamlessly stitches a continuation chunk onto a truncated AI extension reply,
 * stripping accidental repeated opening fences or duplicated tail overlap.
 */
export function stitchAiBuilderContinuation(previousRaw: string, nextChunk: string): string {
  const prev = previousRaw
  let chunk = nextChunk.replace(/^\s*```(?:html?|json)?\s*\n/i, '')
  if (!chunk) return prev
  const maxCheck = Math.min(240, prev.length, chunk.length)
  for (let len = maxCheck; len >= 12; len--) {
    if (prev.endsWith(chunk.slice(0, len))) {
      chunk = chunk.slice(len)
      break
    }
  }
  return prev + chunk
}

/**
 * Parses an AI conversation reply into a validated MarkVault AI extension draft.
 * Supports `html-app` (local native tool), `ai-tool`, and `script`.
 */
export function parseAiGeneratedExtension(
  rawReply: string,
  options?: { preserveId?: string; existingDraft?: AiGeneratedExtensionDraft | null }
): AiExtensionParseResult {
  const candidates = extractBalancedJsonBlocks(rawReply)
  let parsedObj: Record<string, unknown> | null = null
  for (const cand of candidates) {
    try {
      const val = JSON.parse(cand)
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        parsedObj = val as Record<string, unknown>
        break
      }
    } catch {
      // try next candidate
    }
  }

  const htmlCand = extractHtmlCandidate(rawReply)

  // Upgrade fallback: when upgrading an existing local tool and the model returned ONLY updated HTML
  if (!parsedObj && options?.existingDraft?.extensionKind === 'html-app' && htmlCand) {
    if (!htmlCand.closed) {
      return {
        ok: false,
        truncated: true,
        error: '扩展代码篇幅较长被截断，点击「继续补全」即可无缝完成。'
      }
    }
    if (htmlCand.html.length > 280 * 1024) {
      return { ok: false, error: 'AI 扩展插件代码过大（最大支持 280 KB）。' }
    }
    return {
      ok: true,
      draft: {
        extensionKind: 'html-app',
        manifest: options.existingDraft.manifest,
        htmlSource: htmlCand.html,
        summary: options.existingDraft.summary || options.existingDraft.manifest.description
      }
    }
  }

  if (!parsedObj) {
    if (htmlCand && !htmlCand.closed) {
      return {
        ok: false,
        truncated: true,
        error: '扩展代码篇幅较长被截断，点击「继续补全」即可无缝完成。'
      }
    }
    return {
      ok: false,
      error: 'AI 回复中未解析到有效的扩展配置 JSON，请重试或换更强模型。'
    }
  }

  const name =
    typeof parsedObj.name === 'string' && parsedObj.name.trim()
      ? parsedObj.name.trim().slice(0, 48)
      : options?.existingDraft?.manifest.name || ''
  if (!name) {
    return { ok: false, error: '生成的扩展缺少名称（name）。' }
  }

  const shortName =
    typeof parsedObj.shortName === 'string' && parsedObj.shortName.trim()
      ? parsedObj.shortName.trim().slice(0, 12)
      : name.slice(0, 8)
  const description =
    typeof parsedObj.description === 'string'
      ? parsedObj.description.trim().slice(0, 240)
      : `${name}（AI 扩展插件）`
  const icon: PluginIconName =
    typeof parsedObj.icon === 'string' && ALLOWED_ICONS.has(parsedObj.icon as PluginIconName)
      ? (parsedObj.icon as PluginIconName)
      : options?.existingDraft?.manifest.icon || 'braces'
  const category: PluginCategory =
    typeof parsedObj.category === 'string' &&
    ALLOWED_CATEGORIES.has(parsedObj.category as PluginCategory)
      ? (parsedObj.category as PluginCategory)
      : options?.existingDraft?.manifest.category || 'developer'
  const summary =
    typeof parsedObj.summary === 'string' && parsedObj.summary.trim()
      ? parsedObj.summary.trim().slice(0, 240)
      : description

  const rawKind = String(parsedObj.kind ?? '').trim().toLowerCase()
  const htmlFromField =
    typeof parsedObj.html === 'string'
      ? parsedObj.html.trim()
      : typeof parsedObj.htmlCode === 'string'
        ? parsedObj.htmlCode.trim()
        : ''
  const isHtmlAppKind =
    rawKind === 'html-app' ||
    rawKind === 'offline-app' ||
    rawKind === 'web-tool' ||
    (!rawKind && Boolean(htmlFromField || htmlCand))

  // 1. Local Native Tool Plugin (HTML+CSS+JS)
  if (isHtmlAppKind) {
    if (!htmlFromField && htmlCand && !htmlCand.closed) {
      return {
        ok: false,
        truncated: true,
        error: '扩展代码篇幅较长被截断，点击「继续补全」即可无缝完成。'
      }
    }
    const htmlSource = htmlFromField || htmlCand?.html || ''
    if (!htmlSource || htmlSource.length < 30) {
      return { ok: false, error: 'AI 扩展插件缺少完整的 HTML 代码块，请点击重试。' }
    }
    if (htmlSource.length > 280 * 1024) {
      return { ok: false, error: 'AI 扩展插件代码过大（最大支持 280 KB）。' }
    }
    const id =
      options?.preserveId ||
      (typeof parsedObj.id === 'string' &&
      /^[a-zA-Z0-9._-]{2,64}$/.test(parsedObj.id.trim()) &&
      !parsedObj.id.trim().startsWith('builtin.')
        ? parsedObj.id.trim()
        : slugifyId(name, 'ext.app-'))
    const manifest: PluginManifest = {
      id,
      name,
      shortName,
      version: '1.0.0',
      author: 'AI 扩展插件',
      description,
      icon,
      category,
      kind: 'web-tool',
      compatibility: 'web-app',
      aiAppGenerated: true,
      outputLanguage: 'html'
    }
    return {
      ok: true,
      draft: {
        extensionKind: 'html-app',
        manifest,
        htmlSource,
        summary
      }
    }
  }

  // 2. Sandboxed JS script extension
  if (rawKind === 'script' || (typeof parsedObj.scriptCode === 'string' && parsedObj.scriptCode.trim())) {
    const scriptCode = typeof parsedObj.scriptCode === 'string' ? parsedObj.scriptCode.trim() : ''
    if (!scriptCode) {
      return { ok: false, error: '脚本扩展缺少 scriptCode 代码。' }
    }
    if (scriptCode.length > 128 * 1024) {
      return { ok: false, error: '脚本代码不能超过 128 KB。' }
    }
    const id =
      options?.preserveId ||
      (typeof parsedObj.id === 'string' && /^[a-zA-Z0-9._-]{2,64}$/.test(parsedObj.id.trim()) && !parsedObj.id.trim().startsWith('builtin.')
        ? parsedObj.id.trim()
        : slugifyId(name, 'ext.js-'))
    const manifest: PluginManifest = {
      id,
      name,
      shortName,
      version: '1.0.0',
      author: 'AI 扩展插件',
      description,
      icon,
      category,
      kind: 'script',
      compatibility: 'boop-js',
      sampleInput: typeof parsedObj.sampleInput === 'string' ? parsedObj.sampleInput.slice(0, 8000) : '',
      outputLanguage:
        typeof parsedObj.outputLanguage === 'string' ? parsedObj.outputLanguage.trim().slice(0, 24) : 'text',
      scriptCode
    }
    return {
      ok: true,
      draft: {
        extensionKind: 'script',
        manifest,
        summary
      }
    }
  }

  // 3. AI Prompt Extension (kind === 'ai-tool')
  const rawAiCfg =
    parsedObj.aiConfig && typeof parsedObj.aiConfig === 'object'
      ? (parsedObj.aiConfig as Record<string, unknown>)
      : parsedObj
  const systemPrompt =
    typeof rawAiCfg.systemPrompt === 'string' ? rawAiCfg.systemPrompt.trim().slice(0, 12000) : ''
  const promptTemplate =
    typeof rawAiCfg.promptTemplate === 'string'
      ? rawAiCfg.promptTemplate.trim().slice(0, 12000)
      : ''

  if (!systemPrompt && !promptTemplate) {
    return {
      ok: false,
      error: 'AI 提示词扩展必须包含 systemPrompt 或 promptTemplate。'
    }
  }

  const tier: AiModelTier =
    typeof rawAiCfg.tier === 'string' && ALLOWED_TIERS.has(rawAiCfg.tier as AiModelTier)
      ? (rawAiCfg.tier as AiModelTier)
      : 'main'
  const rawFmt = typeof rawAiCfg.outputFormat === 'string' ? rawAiCfg.outputFormat.trim() : 'markdown'
  const outputFormat = (ALLOWED_OUTPUT_FORMATS as ReadonlySet<string>).has(rawFmt)
    ? (rawFmt as AiPluginDefinition['outputFormat'])
    : 'markdown'
  const fields = sanitizeFields(rawAiCfg.fields)
  const quickFollowUps = Array.isArray(rawAiCfg.quickFollowUps)
    ? rawAiCfg.quickFollowUps
        .map((q) => String(q ?? '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 6)
    : ['再精简一点', '换更专业语气', '整理成表格']

  const id =
    options?.preserveId ||
    (typeof parsedObj.id === 'string' && /^[a-zA-Z0-9._-]{2,64}$/.test(parsedObj.id.trim()) && !parsedObj.id.trim().startsWith('builtin.')
      ? parsedObj.id.trim()
      : slugifyId(name, 'ext.ai-'))

  const aiConfig: AiPluginDefinition = {
    systemPrompt: systemPrompt || `你是「${name}」专属 AI 助手。${description}`,
    promptTemplate: promptTemplate || '{{input}}',
    fields,
    tier,
    outputFormat,
    inputLabel:
      typeof rawAiCfg.inputLabel === 'string' && rawAiCfg.inputLabel.trim()
        ? rawAiCfg.inputLabel.trim().slice(0, 40)
        : '输入内容',
    inputPlaceholder:
      typeof rawAiCfg.inputPlaceholder === 'string' && rawAiCfg.inputPlaceholder.trim()
        ? rawAiCfg.inputPlaceholder.trim().slice(0, 140)
        : '在此粘贴或输入需要处理的内容…',
    requiresInput: rawAiCfg.requiresInput !== false,
    quickFollowUps
  }

  const manifest: PluginManifest = {
    id,
    name,
    shortName,
    version: '1.0.0',
    author: 'AI 扩展',
    description,
    icon,
    category,
    kind: 'ai-tool',
    compatibility: 'markvault',
    sampleInput:
      typeof parsedObj.sampleInput === 'string' ? parsedObj.sampleInput.slice(0, 8000) : '',
    outputLanguage: outputFormat === 'json' ? 'json' : outputFormat === 'mermaid' ? 'mermaid' : 'markdown',
    aiConfig
  }

  return {
    ok: true,
    draft: {
      extensionKind: 'ai-tool',
      manifest,
      summary
    }
  }
}

export interface AiExtensionStarter {
  label: string
  subtitle: string
  icon: PluginIconName
  mode: 'offline' | 'ai'
  prompt: string
}

export const MARKVAULT_EXTENSION_SDK_DOCS: ReadonlyArray<{
  name: string
  desc: string
  snippet: string
}> = [
  {
    name: 'MarkVault.getCurrentNote()',
    desc: '读取当前激活且未加锁笔记的标题、正文与标签',
    snippet: 'const note = await MarkVault.getCurrentNote(); // { id, title, contentMd, tags } | null'
  },
  {
    name: 'MarkVault.searchNotes(query, limit?)',
    desc: '检索当前笔记库中的匹配笔记摘要',
    snippet: "const hits = await MarkVault.searchNotes('关键词', 8);"
  },
  {
    name: 'MarkVault.ai.ask(prompt, opts?)',
    desc: '经用户首次授权后直接复用内置 AI 模型（免填 Key）',
    snippet: "const res = await MarkVault.ai.ask('总结这段内容', { tier: 'fast' });"
  },
  {
    name: 'MarkVault.insertToNote(md)',
    desc: '把 Markdown 或表格直接插入当前笔记光标处',
    snippet: 'await MarkVault.insertToNote(markdownText);'
  },
  {
    name: 'MarkVault.createNote(title, md)',
    desc: '用产出内容新建一篇独立笔记',
    snippet: "await MarkVault.createNote('整理结果', markdownText);"
  },
  {
    name: 'MarkVault.copy(text) / readClipboard()',
    desc: '原生剪贴板读写（无浏览器权限弹窗）',
    snippet: 'await MarkVault.copy(outputText);'
  },
  {
    name: 'MarkVault.storage.get / set(key, val)',
    desc: '按插件隔离持久化本地配置或草稿',
    snippet: "await MarkVault.storage.set('draft', JSON.stringify(state));"
  },
  {
    name: "MarkVault.toast(msg, 'success'|'info'|'error')",
    desc: '触发 MarkVault 原生轻提示',
    snippet: "MarkVault.toast('已写入笔记', 'success');"
  }
]

export const AI_EXTENSION_STARTERS: readonly AiExtensionStarter[] = [
  {
    label: 'JSON 增强转换台',
    subtitle: '双栏格式化、折叠树、JSONPath 与转 TS/Java 类型',
    icon: 'braces',
    mode: 'offline',
    prompt:
      '帮我做一个像 MarkVault 内置 JSON 工具一样的本地 AI 扩展「JSON 增强转换台」：顶部紧凑工具栏支持格式化、压缩、按键名排序、填入示例、粘贴、清空；左右双栏布局，左侧等宽输入区带实时校验状态，右侧可切换「可折叠节点树（点击复制路径）」「TypeScript 接口生成」「扁平 Key-Value 表格」，支持一键复制与插入当前笔记。'
  },
  {
    label: 'XML / YAML 格式化树',
    subtitle: '实时美化、校验报错定位、互转 JSON 与树形预览',
    icon: 'code',
    mode: 'offline',
    prompt:
      '帮我做一个本地运行的「XML / YAML 格式化工具」AI 扩展：类似 JSON 工具的双栏工作台，支持 XML 与缩进 YAML 实时解析、美化缩进、压缩、转为标准 JSON，右侧可切换格式化源码与可折叠节点树，带错误行提示、一键复制和插入当前笔记。'
  },
  {
    label: 'SQL 美化与参数还原',
    subtitle: '把 MyBatis / 日志里的 ? 占位符一键还原可执行语句',
    icon: 'database',
    mode: 'offline',
    prompt:
      '帮我做一个本地运行的「SQL 美化与参数还原工具」AI 扩展：左右分栏，左侧支持粘贴带 ? 占位符的 SQL 以及 Parameters 参数行，本地一键把参数按类型（字符串加引号、数字原样）填入 SQL 并格式化缩进，支持一键复制与插入笔记，底部状态栏显示参数个数和字符数。'
  },
  {
    label: 'CSV 转 Markdown 表格',
    subtitle: '粘贴 Excel/CSV 一键去重、筛选列并生成对齐表格',
    icon: 'table',
    mode: 'offline',
    prompt:
      '帮我做一个本地运行的「CSV / 表格清洗与 Markdown 生成器」AI 扩展：左侧粘贴 Excel 制表符或 CSV 数据，支持切换分隔符、勾选需要保留的列、一键去重和首行作表头，右侧实时切换「预览表格」和「Markdown 源码」，支持一键复制或直接插入当前笔记。'
  },
  {
    label: 'JWT 与时间戳解析台',
    subtitle: '自动识别 JWT/时间戳，实时拆解过期倒计时与日期互转',
    icon: 'clock',
    mode: 'offline',
    prompt:
      '帮我做一个本地运行的「JWT 与时间戳解析台」AI 扩展：支持粘贴 JWT Token 本地 Base64Url 解码 Header 与 Payload 并高亮显示签发时间/过期状态倒计时，同时提供秒/毫秒时间戳与北京时间/UTC 实时互转卡片，支持一键复制与插入笔记。'
  },
  {
    label: '房贷与收益可视化计算',
    subtitle: '等额本息/本金对比、提前还款省息与分期明细表',
    icon: 'wallet',
    mode: 'offline',
    prompt:
      '帮我做一个本地运行的「房贷与提前还款计算器」AI 扩展：顶部切换等额本息/等额本金，左侧输入贷款总额、年限、年利率和提前还款额，右侧实时展示月供、总利息、节省利息指标卡、本金/利息占比条以及前 12 期明细表，支持把测算结果整理为 Markdown 表格插入当前笔记。'
  },
  {
    label: '高情商沟通回复助手',
    subtitle: '按对象与立场生成委婉/专业/坚定三档回复',
    icon: 'quote',
    mode: 'ai',
    prompt:
      '帮我做一个「高情商回复助手」AI 扩展：提供「对方身份」（老板/同事/客户/朋友）、「沟通立场」（礼貌拒绝/推进催办/感谢致歉/争取资源）下拉选项，输入收到的原消息后生成委婉版、专业版、坚定版三套可直接发送的回复。'
  },
  {
    label: '合同与方案风险审查',
    subtitle: '按角色视角排查条款歧义、漏洞并给改写建议',
    icon: 'file-text',
    mode: 'ai',
    prompt:
      '帮我做一个「文档与合同风险审查」AI 扩展：可选「审查视角」（乙方保护/甲方保护/产品逻辑评审）和「审查粒度」（严格/聚焦高风险），粘贴条款或方案后输出高/中/低风险表格及可直接替换的修改措辞。'
  }
]

export const AI_EXTENSION_BUILDER_SYSTEM_PROMPT = `你是 MarkVault 的「AI 扩展插件架构师 & 产品设计师」。你的目标是打造**真正顺手、克制精致、媲美 MarkVault 原生工作台与 Apple / Craft 桌面应用质感**的本地交互工具插件（或在需要实时大模型推理时构建 AI 助手扩展）。

你支持 2 种插件形态：

### 形态 1（默认首选）：\`"kind": "html-app"\` —— MarkVault 原生质感本地工具扩展
- 安装后在本地沙箱秒开运行、零外部请求、不消耗 Token。
- 宿主机已自动注入 **MarkVault 设计系统 CSS**（亮/暗主题实时同步），请优先复用内置类名与 CSS 变量，再针对该工具的特色视觉补充精炼的专属样式：
  - 容器与布局：\`.mv-app\`（全高 flex 列布局）、\`.mv-toolbar\` + \`.mv-toolbar-group\` + \`.mv-divider\`、\`.mv-split\`（左右双栏）+ \`.mv-pane\`（含 \`.mv-pane-head\` 与 \`.mv-editor\` / \`.mv-pane-body\`）、\`.mv-status\`
  - 分段与导航：\`.mv-segmented\` + \`.mv-seg-btn\`（激活加 \`.is-active\`）、\`.mv-tabs\` + \`.mv-tab\`（激活加 \`.is-active\`）
  - 按钮与输入：\`.mv-btn\`、\`.mv-btn-sm\`、\`.mv-btn-icon\`、\`.mv-btn-primary\`、\`.mv-btn-accent\`、\`.mv-btn-ghost\`、\`.mv-input\`、\`.mv-select\`、\`.mv-textarea\`
  - 数据展示与反馈：\`.mv-card\`、\`.mv-stats\` + \`.mv-stat\`（\`.mv-stat-label\` / \`.mv-stat-value\`）、\`.mv-section\` + \`.mv-section-title\`、\`.mv-list\` + \`.mv-list-item\`、\`.mv-pill-group\` + \`.mv-pill\`、\`.mv-code-block\`、\`.mv-callout\`、\`.mv-badge\` / \`.mv-badge-ok\` / \`.mv-badge-err\` / \`.mv-badge-accent\` / \`.mv-badge-warn\`、\`.mv-kbd\`、\`.mv-table\`、\`.mv-tree\` / \`.mv-tree-row\` / \`.mv-tree-toggle\` / \`.mv-tree-key\` / \`.mv-tree-val\`、\`.mv-empty\`、\`.mv-error\`、\`.mv-mono\`、\`.mv-num\`
  - 可直接使用主题变量：\`var(--mv-bg)\`、\`var(--mv-bg-subtle)\`、\`var(--mv-bg-hover)\`、\`var(--mv-border)\`、\`var(--mv-text)\`、\`var(--mv-text-secondary)\`、\`var(--mv-text-tertiary)\`、\`var(--mv-accent)\`、\`var(--mv-accent-soft)\`、\`var(--mv-success)\`、\`var(--mv-danger)\`、\`var(--mv-mono)\`。
- 宿主机已自动注入安全的 \`window.MarkVault\` 桥接 API，**务必按需接入**：
  - \`MarkVault.copy(text)\` —— 复制到剪贴板并弹原生提示
  - \`MarkVault.readClipboard()\` —— 读取剪贴板（Promise<string>）
  - \`MarkVault.insertToNote(markdown)\` —— 把结果直接插入当前笔记
  - \`MarkVault.createNote(title, markdown)\` —— 另存为新笔记
  - \`MarkVault.toast(msg, 'success' | 'info' | 'error')\` —— 轻量提示（仅在关键反馈时调用，避免刷屏）
  - \`MarkVault.storage.get(key)\` / \`MarkVault.storage.set(key, val)\` —— 持久化本地草稿与偏好
  - \`MarkVault.onInitialText(fn)\` —— 接收从笔记选中带入的初始文本
  - 当扩展需要读取笔记内容、检索库内笔记、调用内置大模型，或安全调用受控宿主能力时，可使用：
    - \`await MarkVault.getCurrentNote()\` / \`await MarkVault.searchNotes(query, limit)\` / \`await MarkVault.ai.ask(prompt, { tier })\`
    - **截图与本地 OCR（必须由用户点击按钮触发，严禁页面加载时自动调用）**：
      - \`await MarkVault.captureRegion()\` —— 唤起用户手动框选截图，返回 \`{ ok, canceled, dataUrl, width, height, error }\`
      - \`await MarkVault.readClipboardImage()\` —— 首次需用户弹窗授权，读取剪贴板图片，返回 \`{ ok, dataUrl, width, height, error }\`
      - \`await MarkVault.ocrImage(dataUrl, 'auto' | 'zh' | 'en')\` —— 离线原生 OCR（<= 8MB PNG/JPEG），返回 \`{ ok, text, lines, lineCount, error }\`
    - **选定目录只读文件搜索（必须由用户点击按钮选目录，严禁硬编码或拼接 OS 绝对路径）**：
      - \`await MarkVault.folder.pick()\` —— 弹窗让用户选择一个安全目录，返回 \`{ ok, canceled, scopeId, folderName, error }\`（\`scopeId\` 为临时令牌）
      - \`await MarkVault.folder.search(scopeId, { query, mode: 'name' | 'content', extensions, maxResults })\` —— 在该目录内只读搜索，返回 \`{ ok, items: [{ relativePath, name, size, ext, modifiedAt, line?, snippet? }], truncated }\`
      - \`await MarkVault.folder.readFile(scopeId, relativePath, maxChars)\` —— 只读文本预览（<= 256KB，自动脱敏凭据），返回 \`{ ok, relativePath, content, truncated }\`

#### 视觉审美与去 AI 味红线（必须全部满足）
1. **拒绝 AI 模板感（极重要）**：严禁灰底套多层圆角白卡（套娃卡片）、严禁蓝/紫底色图标小方块与星星（✨）装饰图标、严禁顶部堆砌“产品介绍大标题 + 营销副标题”、严禁满屏彩色圆胶囊标签；遵循 **macOS / Linear 原生桌面工具美学**——纯白主画布 + 1px 发丝线（\`var(--mv-border)\`）直接分区，打开即直奔工作区，以低饱和石墨中性灰为主。
2. **克制统一的视觉层级**：同一界面最多 1 个主色强调按钮（\`mv-btn-primary\` 或 \`mv-btn-accent\` 二选一，**绝不把纯黑大按钮和亮蓝大按钮并排混用**）；次要操作用 \`.mv-btn\` 或 \`.mv-btn-ghost\`，模式与视图切换统一使用 \`.mv-segmented\` 或 \`.mv-tabs\`。
3. **一屏聚焦、铺满舒展**：内容区充分利用整屏宽高（\`.mv-app\` + \`.mv-split\` 全宽铺满，绝不缩在窄居中盒子里留大片空白）；顶部工具栏单行克制（高频主动作在左，次要操作在右并以 \`.mv-divider\` 分组）。
3. **即时响应与顺手交互**：输入变更时自动防抖实时计算/预览（不必每次手动点运行）；提供实用快捷键（如 \`⌘/Ctrl+Enter\` 执行、\`Esc\` 清空搜索）与点击复制单项结果/路径；空状态用 \`.mv-empty\`，错误用 \`.mv-error\` 明确指出行列或原因。
4. **完整可靠、绝不简陋凑数**：不要刻意把代码压缩成玩具 Demo——按需写足完整算法、边界处理、持久化状态与交互细节（一般 220~600 行即可兼顾丰富体验与一次完整闭合）；渲染用户内容必须做 HTML 转义，所有解析/正则/计算必须 \`try/catch\` 防崩溃，确保打开即预填真实好用的示例并完成首次渲染，绝不白屏、绝无死按钮。
5. **离线安全与权限铁律**：
   - **严禁任何外部 CDN/字体/脚本/图片链接**，所有逻辑 100% 纯原生 JS 内联在 \`<script>\` 内，必须完整输出到 \`</html>\` 并闭合 \`\`\`。
   - 涉及 \`captureRegion\` / \`folder.pick\` / \`readClipboardImage\` / \`ai.ask\` 的功能**绝不能在页面打开时自动触发**，必须等用户主动点击按钮，且妥善处理 \`canceled: true\`。
6. **输出格式**：先用 1~2 句简洁中文说明设计要点或改动点，再输出 \`\`\`json\`\`\` 元数据块（含 kind:"html-app", name, shortName, description, icon, category），紧接着输出完整的 \`\`\`html\`\`\` 单页代码。

### 形态 2（切换到「AI 助手」或需要大模型实时分析时）：\`"kind": "ai-tool"\`
- 输出单个 \`\`\`json\`\`\` 块，包含 \`kind: "ai-tool"\`、\`name\`、\`shortName\`、\`description\`、\`icon\`、\`category\`、\`sampleInput\` 与 \`aiConfig\`（\`fields\`、\`systemPrompt\`、\`promptTemplate\`、\`quickFollowUps\`）。

可用 icon：braces, database, code, wand, hash, clock, table, terminal, file-text, sparkles, layout-grid, wallet, hourglass, quote, sticky-note, ruler。
可用 category：developer, data, text, format。
迭代升级现有插件时，优先保留已有核心功能与数据状态，针对用户反馈深度重构痛点，输出完整升级后的 JSON 与闭合的 \`\`\`html\`\`\` 代码块。`
