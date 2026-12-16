// 运行在隔离执行世界（isolated world）中的网页正文与选中片段提取脚本。
// 全程仅操作离线克隆节点（cloneNode），零修改原网页 DOM，兼容严格 CSP 与现代 SPA 站点。

const MAX_CLIP_HTML_BYTES = 600_000

export function buildExtractClipHtmlScript(mode: 'selection' | 'article'): string {
  const payload = JSON.stringify({ mode, maxHtmlBytes: MAX_CLIP_HTML_BYTES })
  return `(() => {
    const cfg = ${payload};
    const baseHref = document.baseURI || window.location.href || '';

    function resolveAbsUrl(raw) {
      if (!raw || typeof raw !== 'string') return '';
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('vbscript:')) return '';
      if (trimmed.startsWith('data:image/')) return trimmed.length <= 120000 ? trimmed : '';
      try {
        const resolved = new URL(trimmed, baseHref);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          return resolved.toString();
        }
      } catch {
        // ignore invalid url
      }
      return '';
    }

    function readSelectionFragment() {
      try {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
        const text = String(sel.toString() || '').trim();
        if (!text) return null;
        const wrapper = document.createElement('div');
        for (let i = 0; i < sel.rangeCount; i++) {
          const range = sel.getRangeAt(i);
          const frag = range.cloneContents();
          // Preserve fenced code formatting when selecting inside a <pre> or <code>
          const ancestor = range.commonAncestorContainer;
          const ancestorEl = ancestor && ancestor.nodeType === 1 ? ancestor : ancestor?.parentElement;
          const enclosingPre = ancestorEl && ancestorEl.closest ? ancestorEl.closest('pre') : null;
          if (enclosingPre && !frag.querySelector('pre')) {
            const pre = document.createElement('pre');
            const code = document.createElement('code');
            const srcCode = enclosingPre.querySelector('code');
            if (srcCode && srcCode.className) code.className = srcCode.className;
            code.appendChild(frag);
            pre.appendChild(code);
            wrapper.appendChild(pre);
          } else {
            wrapper.appendChild(frag);
          }
        }
        return wrapper;
      } catch {
        return null;
      }
    }

    function scoreCandidate(el) {
      if (!el || el.nodeType !== 1) return -1;
      if (el.hidden) return -1;
      try {
        const st = window.getComputedStyle(el);
        if (st && (st.display === 'none' || st.visibility === 'hidden')) return -1;
      } catch {
        // ignore
      }
      const text = String(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (text.length < 80) return text.length * 0.2;
      let linkTextLen = 0;
      const links = el.querySelectorAll('a');
      for (let i = 0; i < Math.min(links.length, 400); i++) {
        linkTextLen += String(links[i].textContent || '').trim().length;
      }
      const linkRatio = Math.min(0.95, linkTextLen / Math.max(1, text.length));
      const pCount = el.querySelectorAll('p, pre, li, h1, h2, h3, table, blockquote').length;
      return text.length * (1 - linkRatio * 0.65) + Math.min(pCount, 120) * 18;
    }

    function pickArticleRoot() {
      const selectors = [
        'article',
        'main',
        '[role="main"]',
        '.markdown-body',
        '.article-content',
        '.post-content',
        '.entry-content',
        '.doc-content',
        '.wiki-content',
        '.prose',
        '#content',
        '#main-content',
        '._content'
      ];
      const candidates = [];
      const seen = new Set();
      for (const sel of selectors) {
        try {
          const nodes = document.querySelectorAll(sel);
          for (const node of nodes) {
            if (!seen.has(node)) {
              seen.add(node);
              candidates.push(node);
            }
          }
        } catch {
          // ignore
        }
      }
      let best = null;
      let bestScore = 120;
      for (const el of candidates) {
        const s = scoreCandidate(el);
        if (s > bestScore) {
          bestScore = s;
          best = el;
        }
      }
      return best || document.body || document.documentElement;
    }

    function sanitizeClone(root) {
      const stripSelectors = [
        'script', 'style', 'noscript', 'iframe', 'object', 'embed', 'canvas', 'svg',
        'template', 'nav', 'aside', 'footer', 'form', 'button', 'input', 'select', 'textarea',
        '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '[role="search"]',
        '[aria-hidden="true"]', '[hidden]', '[data-mv-find-overlay]',
        '.sidebar', '.toc', '.table-of-contents', '.breadcrumb', '.breadcrumbs',
        '.share-buttons', '.social-share', '.cookie-banner', '.advertisement', '.ad-banner',
        '.comments', '#comments'
      ];
      for (const sel of stripSelectors) {
        try {
          const nodes = root.querySelectorAll(sel);
          for (const node of nodes) {
            if (node !== root) node.remove();
          }
        } catch {
          // ignore
        }
      }

      // Normalize links to absolute http(s) URLs
      const anchors = root.querySelectorAll('a[href]');
      for (const a of anchors) {
        const rawHref = a.getAttribute('href') || '';
        if (rawHref.startsWith('#')) {
          a.removeAttribute('href');
          continue;
        }
        const abs = resolveAbsUrl(rawHref);
        if (abs) a.setAttribute('href', abs);
        else a.removeAttribute('href');
      }

      // Normalize images (including common lazy-load attributes)
      const imgs = root.querySelectorAll('img');
      for (const img of imgs) {
        const rawSrc =
          img.getAttribute('data-src') ||
          img.getAttribute('data-original') ||
          img.getAttribute('data-lazy-src') ||
          img.getAttribute('src') ||
          '';
        const abs = resolveAbsUrl(rawSrc);
        if (abs) {
          img.setAttribute('src', abs);
        } else {
          img.remove();
        }
      }

      // Preserve code language hints for fenced Markdown code blocks
      const pres = root.querySelectorAll('pre');
      for (const pre of pres) {
        const code = pre.querySelector('code');
        const langAttr = pre.getAttribute('data-language') || pre.getAttribute('data-lang') || '';
        if (code && langAttr && !/language-/.test(code.className || '')) {
          code.className = ((code.className || '') + ' language-' + langAttr.trim()).trim();
        }
      }
      return root;
    }

    const selectionFrag = readSelectionFragment();
    const hasSelection = Boolean(selectionFrag);

    let targetContainer = null;
    let resolvedMode = cfg.mode;
    if (cfg.mode === 'selection') {
      if (!selectionFrag) {
        return {
          ok: false,
          mode: 'selection',
          hasSelection: false,
          title: document.title || '',
          url: window.location.href || '',
          html: '',
          error: '当前网页未选中文字，请先拖选内容或切换为「整页正文」剪藏'
        };
      }
      targetContainer = selectionFrag;
    } else {
      const rootEl = pickArticleRoot();
      if (!rootEl) {
        return {
          ok: false,
          mode: 'article',
          hasSelection,
          title: document.title || '',
          url: window.location.href || '',
          html: '',
          error: '当前页面无可提取的正文内容'
        };
      }
      const wrapper = document.createElement('div');
      wrapper.appendChild(rootEl.cloneNode(true));
      targetContainer = wrapper;
    }

    sanitizeClone(targetContainer);
    let html = targetContainer.innerHTML || '';
    let truncated = false;
    if (html.length > cfg.maxHtmlBytes) {
      html = html.slice(0, cfg.maxHtmlBytes);
      truncated = true;
    }

    const h1 = document.querySelector('article h1, main h1, h1');
    const h1Text = h1 ? String(h1.textContent || '').replace(/\\s+/g, ' ').trim() : '';
    const docTitle = String(document.title || '').replace(/\\s+/g, ' ').trim();
    const title = (h1Text && h1Text.length >= 2 && h1Text.length <= 90 ? h1Text : docTitle) || docTitle || h1Text;

    return {
      ok: Boolean(html.trim()),
      mode: resolvedMode,
      hasSelection,
      truncated,
      title,
      url: window.location.href || '',
      html,
      error: html.trim() ? undefined : '提取到的正文内容为空'
    };
  })();`
}
