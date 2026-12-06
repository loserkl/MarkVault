import MarkdownIt from 'markdown-it'
// @ts-ignore markdown-it-task-lists lacks bundled types
import taskLists from 'markdown-it-task-lists'
import katex from 'katex'
import hljs from '@shared/hljsCore'
import { sanitizeNoteHtml } from '@shared/noteHtml'

export interface TocHeading {
  level: number
  text: string
  id: string
  line: number
}

const CALLOUT_META: Record<string, { label: string; kind: string; icon: string }> = {
  NOTE: {
    label: '说明',
    kind: 'note',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>'
  },
  TIP: {
    label: '提示',
    kind: 'tip',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"/></svg>'
  },
  IMPORTANT: {
    label: '重要',
    kind: 'important',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>'
  },
  WARNING: {
    label: '注意',
    kind: 'warning',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>'
  },
  CAUTION: {
    label: '警告',
    kind: 'caution',
    icon: '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>'
  }
}

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Lightweight inline & block KaTeX math plugin for markdown-it
 */
function mathPlugin(md: MarkdownIt): void {
  // Block math: $$ ... $$
  md.block.ruler.after('fence', 'math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine]
    const maxPos = state.eMarks[startLine]
    const firstLine = state.src.slice(startPos, maxPos).trim()
    if (!firstLine.startsWith('$$')) return false
    if (silent) return true

    // Single-line $$ ... $$
    if (firstLine.length > 4 && firstLine.endsWith('$$')) {
      const token = state.push('math_block', 'div', 0)
      token.content = firstLine.slice(2, -2).trim()
      token.map = [startLine, startLine + 1]
      state.line = startLine + 1
      return true
    }

    let nextLine = startLine + 1
    let found = false
    while (nextLine < endLine) {
      const p = state.bMarks[nextLine] + state.tShift[nextLine]
      const m = state.eMarks[nextLine]
      if (state.src.slice(p, m).trim().endsWith('$$')) {
        found = true
        break
      }
      nextLine++
    }
    if (!found) return false

    const lines: string[] = []
    const restFirst = firstLine.slice(2).trim()
    if (restFirst) lines.push(restFirst)
    for (let i = startLine + 1; i < nextLine; i++) {
      lines.push(state.src.slice(state.bMarks[i], state.eMarks[i]))
    }
    const lastLineText = state.src.slice(state.bMarks[nextLine], state.eMarks[nextLine]).trim()
    const beforeEnd = lastLineText.slice(0, -2).trim()
    if (beforeEnd) lines.push(beforeEnd)

    const token = state.push('math_block', 'div', 0)
    token.content = lines.join('\n').trim()
    token.map = [startLine, nextLine + 1]
    state.line = nextLine + 1
    return true
  })

  // Inline math: $ ... $
  md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
    const start = state.pos
    if (state.src[start] !== '$') return false
    if (state.src[start + 1] === '$' || state.src[start + 1] === ' ') return false

    let end = start + 1
    while (end < state.posMax) {
      if (state.src[end] === '\\') {
        end += 2
        continue
      }
      if (state.src[end] === '$') break
      if (state.src[end] === '\n') return false
      end++
    }
    if (end >= state.posMax || end === start + 1) return false
    if (state.src[end - 1] === ' ') return false
    // Avoid turning prices like "$100 ... $200" with digits right after closing $
    if (state.src[end + 1] && /\d/.test(state.src[end + 1])) return false

    const latex = state.src.slice(start + 1, end)
    if (!silent) {
      const token = state.push('math_inline', 'span', 0)
      token.content = latex
    }
    state.pos = end + 1
    return true
  })

  md.renderer.rules.math_block = (tokens, idx) => {
    const lineAttr = tokens[idx].map ? ` data-source-line="${tokens[idx].map![0]}"` : ''
    try {
      const rendered = katex.renderToString(tokens[idx].content, {
        displayMode: true,
        throwOnError: false,
        strict: false
      })
      return `<div class="math-block"${lineAttr}>${rendered}</div>\n`
    } catch {
      return `<pre class="math-error"${lineAttr}>${md.utils.escapeHtml(tokens[idx].content)}</pre>\n`
    }
  }

  md.renderer.rules.math_inline = (tokens, idx) => {
    try {
      return katex.renderToString(tokens[idx].content, {
        displayMode: false,
        throwOnError: false,
        strict: false
      })
    } catch {
      return `<code>${md.utils.escapeHtml(tokens[idx].content)}</code>`
    }
  }
}

/**
 * Lightweight extensions: ==highlight==, [[WikiLink]], ^sup^, ~sub~
 */
function richInlinePlugin(md: MarkdownIt): void {
  // ==highlight==
  md.inline.ruler.after('emphasis', 'mark_highlight', (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== '==') return false
    const end = state.src.indexOf('==', start + 2)
    if (end === -1 || end === start + 2) return false
    const inner = state.src.slice(start + 2, end)
    if (inner.includes('\n')) return false
    if (!silent) {
      const token = state.push('mark_highlight', 'mark', 0)
      token.content = inner
    }
    state.pos = end + 2
    return true
  })
  md.renderer.rules.mark_highlight = (tokens, idx) =>
    `<mark class="md-highlight">${md.renderInline(tokens[idx].content)}</mark>`

  // [[WikiLink]]
  md.inline.ruler.after('mark_highlight', 'wikilink', (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== '[[') return false
    const end = state.src.indexOf(']]', start + 2)
    if (end === -1 || end === start + 2) return false
    const title = state.src.slice(start + 2, end).trim()
    if (!title || title.includes('\n')) return false
    if (!silent) {
      const token = state.push('wikilink', 'a', 0)
      token.content = title
    }
    state.pos = end + 2
    return true
  })
  md.renderer.rules.wikilink = (tokens, idx) => {
    const title = tokens[idx].content
    return `<a href="#" class="md-wikilink" data-wikilink="${escapeAttr(title)}">${md.utils.escapeHtml(title)}</a>`
  }

  // ^superscript^
  md.inline.ruler.after('wikilink', 'sup_inline', (state, silent) => {
    const start = state.pos
    if (state.src[start] !== '^' || state.src[start + 1] === '^' || state.src[start + 1] === ' ')
      return false
    const end = state.src.indexOf('^', start + 1)
    if (end === -1 || end === start + 1) return false
    const inner = state.src.slice(start + 1, end)
    if (inner.includes('\n') || inner.includes(' ')) return false
    if (!silent) {
      const token = state.push('sup_inline', 'sup', 0)
      token.content = inner
    }
    state.pos = end + 1
    return true
  })
  md.renderer.rules.sup_inline = (tokens, idx) =>
    `<sup>${md.utils.escapeHtml(tokens[idx].content)}</sup>`

  // ~subscript~ (single tilde only, never clash with ~~strikethrough~~)
  md.inline.ruler.after('sup_inline', 'sub_inline', (state, silent) => {
    const start = state.pos
    if (
      state.src[start] !== '~' ||
      state.src[start + 1] === '~' ||
      state.src[start - 1] === '~' ||
      state.src[start + 1] === ' '
    ) {
      return false
    }
    const end = state.src.indexOf('~', start + 1)
    if (end === -1 || end === start + 1 || state.src[end + 1] === '~') return false
    const inner = state.src.slice(start + 1, end)
    if (inner.includes('\n') || inner.includes(' ')) return false
    if (!silent) {
      const token = state.push('sub_inline', 'sub', 0)
      token.content = inner
    }
    state.pos = end + 1
    return true
  })
  md.renderer.rules.sub_inline = (tokens, idx) =>
    `<sub>${md.utils.escapeHtml(tokens[idx].content)}</sub>`
}

/**
 * Transform GitHub-style Callout blockquotes: > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]
 */
function transformCallouts(html: string): string {
  return html.replace(
    /<blockquote([^>]*)>\s*<p([^>]*)>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<br\s*\/?>|\n)?([\s\S]*?)<\/blockquote>/gi,
    (_m, bqAttrs: string, pAttrs: string, rawType: string, rest: string) => {
      const key = rawType.toUpperCase()
      const meta = CALLOUT_META[key] || CALLOUT_META.NOTE
      const cleanedRest = rest.trimStart()
      return `<div class="md-callout md-callout-${meta.kind}"${bqAttrs}><div class="md-callout-title">${meta.icon}<span>${meta.label}</span></div><div class="md-callout-body"><p${pAttrs}>${cleanedRest}</div></div>`
    }
  )
}

interface PreviewRenderEnv {
  headings: TocHeading[]
  headingCounter: number
  hasMermaid: boolean
}

let cachedPreviewMd: MarkdownIt | null = null

function getPreviewMarkdownIt(): MarkdownIt {
  if (cachedPreviewMd) return cachedPreviewMd

  const md: MarkdownIt = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: false,
    typographer: true
  })

  md.use(taskLists, { enabled: true, label: false })
  md.use(mathPlugin)
  md.use(richInlinePlugin)

  // Inject source line mapping on block tokens for accurate split-screen sync scroll
  const lineMappedTokens = [
    'paragraph_open',
    'blockquote_open',
    'list_item_open',
    'table_open',
    'hr'
  ]
  for (const ruleName of lineMappedTokens) {
    const orig =
      md.renderer.rules[ruleName] ||
      ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
    md.renderer.rules[ruleName] = (tokens, idx, options, env, self) => {
      if (tokens[idx].map && tokens[idx].level === 0) {
        tokens[idx].attrSet('data-source-line', String(tokens[idx].map![0]))
      }
      return orig(tokens, idx, options, env, self)
    }
  }

  // Headings with TOC extraction + source line mapping (reads per-render env, zero closure leaks)
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  md.renderer.rules.heading_open = (tokens, idx, options, env: PreviewRenderEnv, self) => {
    const token = tokens[idx]
    const level = parseInt(token.tag.slice(1), 10) || 1
    const nextToken = tokens[idx + 1]
    const text = nextToken ? nextToken.content.trim() : ''
    const id = `heading-${env ? env.headingCounter++ : idx}`
    const line = token.map ? token.map[0] : 0
    token.attrSet('id', id)
    token.attrSet('data-source-line', String(line))
    if (text && env?.headings) {
      env.headings.push({ level, text, id, line })
    }
    return defaultHeadingOpen(tokens, idx, options, env, self)
  }

  // Enhanced fenced code blocks: Mermaid diagram support + Copy button + language badge
  md.renderer.rules.fence = (tokens, idx, _options, env: PreviewRenderEnv) => {
    const token = tokens[idx]
    const info = token.info ? token.info.trim() : ''
    const lang = info.split(/\s+/)[0].toLowerCase()
    const code = token.content
    const lineAttr = token.map ? ` data-source-line="${token.map[0]}"` : ''

    if (lang === 'mermaid') {
      if (env) env.hasMermaid = true
      const encoded = encodeURIComponent(code)
      return `<div class="mermaid-block"${lineAttr} data-mermaid="${encoded}"><div class="mermaid-loading">正在渲染 Mermaid 图表...</div></div>\n`
    }

    let highlighted = ''
    if (lang && hljs.getLanguage(lang)) {
      try {
        highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
      } catch {
        highlighted = md.utils.escapeHtml(code)
      }
    } else {
      highlighted = md.utils.escapeHtml(code)
    }

    const displayLang = lang || 'text'
    const encodedRaw = encodeURIComponent(code)
    return `<div class="code-card"${lineAttr}><div class="code-card-header"><span class="code-lang">${md.utils.escapeHtml(displayLang)}</span><button type="button" class="code-copy-btn" data-copy-code="${encodedRaw}">复制</button></div><pre class="hljs"><code>${highlighted}</code></pre></div>\n`
  }

  // Rewrite local vault relative paths assets/... -> vault-asset://vault/assets/... + enable Lightbox
  const defaultImage =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const srcIdx = token.attrIndex('src')
    if (srcIdx >= 0 && token.attrs) {
      const rawSrc = token.attrs[srcIdx][1]
      const cleaned = rawSrc.replace(/^\.\//, '')
      if (cleaned.startsWith('assets/')) {
        token.attrs[srcIdx][1] = `vault-asset://vault/${cleaned}`
      }
    }
    token.attrJoin('class', 'md-zoomable-img')
    return defaultImage(tokens, idx, options, env, self)
  }

  cachedPreviewMd = md
  return md
}

/**
 * Lightweight zero-HTML heading extractor for WYSIWYG edit mode OutlinePanel.
 * Skips fenced code blocks and display math blocks with O(n) single-pass scanning.
 */
export function extractHeadingsFromMarkdown(markdown: string): TocHeading[] {
  if (!markdown) return []
  const headings: TocHeading[] = []
  const lines = markdown.split('\n')
  let inFence: string | null = null
  let inMath = false
  let counter = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (!inFence) inFence = marker
      else if (inFence === marker) inFence = null
      continue
    }
    if (inFence) continue

    const trimmed = line.trim()
    if (trimmed.startsWith('$$')) {
      if (!(trimmed.length > 4 && trimmed.endsWith('$$'))) {
        inMath = !inMath
      }
      continue
    }
    if (inMath) continue

    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) {
      const text = m[2]
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[*_`~==]+/g, '')
        .trim()
      if (text) {
        headings.push({
          level: m[1].length,
          text,
          id: `heading-${counter++}`,
          line: i
        })
      }
    }
  }
  return headings
}

export function renderMarkdownWithToc(markdown: string): {
  html: string
  headings: TocHeading[]
  hasMermaid: boolean
} {
  const md = getPreviewMarkdownIt()
  const env: PreviewRenderEnv = {
    headings: [],
    headingCounter: 0,
    hasMermaid: false
  }

  let html = ''
  try {
    html = md.render(markdown || '', env)
    html = transformCallouts(html)
  } catch (err) {
    console.error('[MarkVault markdown render error]', err)
    html = `<div class="md-callout md-callout-warning"><div class="md-callout-title">渲染已降级保护</div><div class="md-callout-body"><p>文档中包含特殊语法导致预览异常，原文完全无损，请在源码区检查。</p></div></div><pre>${md.utils.escapeHtml(markdown || '')}</pre>`
  }

  // Also rewrite raw <img src="assets/..."> in HTML blocks
  html = html.replace(/src="(?:\.\/)?(assets\/[^"]+)"/gi, 'src="vault-asset://vault/$1"')

  // Mark task checkboxes with sequential data-task-index so preview clicks toggle Markdown cleanly
  let taskIdx = 0
  html = html.replace(/<input([^>]*class="task-list-item-checkbox"[^>]*)>/gi, (_m, attrs: string) => {
    const cleaned = attrs.replace(/\sdisabled(?:="")?/gi, '')
    return `<input data-task-index="${taskIdx++}"${cleaned}>`
  })

  return {
    html: sanitizeNoteHtml(html, { vaultPreview: true }),
    headings: env.headings,
    hasMermaid: env.hasMermaid
  }
}

/**
 * Toggle the N-th Markdown task list checkbox (- [ ] <-> - [x]) safely outside fenced code blocks.
 */
export function toggleTaskCheckboxInMarkdown(md: string, targetIndex: number): string {
  const lines = md.split('\n')
  let inFence = false
  let currentIdx = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue

    const match = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line)
    if (match) {
      if (currentIdx === targetIndex) {
        const nextCheck = match[2].toLowerCase() === 'x' ? ' ' : 'x'
        lines[i] = `${match[1]}${nextCheck}${match[3]}`
        return lines.join('\n')
      }
      currentIdx++
    }
  }
  return md
}

/**
 * Lazy-load Mermaid ONLY when a note actually renders ```mermaid blocks (zero overhead otherwise).
 * Serialized queue + monotonic renderId + suppressErrorRendering prevents Mermaid v12
 * concurrent races, sibling SVG collisions, and document.body error DOM leaks.
 */
let mermaidLoader: Promise<typeof import('mermaid').default> | null = null
let mermaidRenderQueue: Promise<void> = Promise.resolve()
let mermaidRenderSeq = 0
const mermaidSvgCache = new Map<string, string>()
const MAX_MERMAID_SVG_CACHE = 24
const MAX_MERMAID_SVG_BYTES = 200_000

export function clearMermaidCache(): void {
  mermaidSvgCache.clear()
}

function escapeMermaidErrorHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export async function renderMermaidSvg(
  code: string,
  isDark: boolean
): Promise<{ svg?: string; error?: string }> {
  const trimmed = code.trim()
  if (!trimmed) return { error: '请输入 Mermaid 图表代码' }

  const cacheKey = `${isDark ? 'd' : 'l'}\0${trimmed}`
  const cached = mermaidSvgCache.get(cacheKey)
  if (cached) {
    // Refresh LRU order
    mermaidSvgCache.delete(cacheKey)
    mermaidSvgCache.set(cacheKey, cached)
    return { svg: cached }
  }

  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then((m) => m.default, (error) => {
      mermaidLoader = null
      throw error
    })
  }
  const loader = mermaidLoader

  let result: { svg?: string; error?: string } = {}
  const run = async () => {
    const mermaid = await loader
    mermaid.initialize({
      startOnLoad: false,
      theme: isDark ? 'dark' : 'default',
      securityLevel: 'strict',
      suppressErrorRendering: true,
      flowchart: {
        useMaxWidth: true,
        htmlLabels: true,
        curve: 'basis'
      },
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif'
    })

    const renderId = `mv-mermaid-${++mermaidRenderSeq}`
    try {
      const rendered = await mermaid.render(renderId, trimmed)
      result = { svg: rendered.svg }
      if (rendered.svg.length <= MAX_MERMAID_SVG_BYTES) {
        if (mermaidSvgCache.size >= MAX_MERMAID_SVG_CACHE) {
          const oldest = mermaidSvgCache.keys().next().value
          if (oldest) mermaidSvgCache.delete(oldest)
        }
        mermaidSvgCache.set(cacheKey, rendered.svg)
      }
    } catch (err) {
      result = { error: err instanceof Error ? err.message : String(err) }
    } finally {
      // Clean up any stray temp containers Mermaid v12 may attach to document.body
      document.getElementById(`d${renderId}`)?.remove()
      document.getElementById(renderId)?.remove()
    }
  }

  const next = mermaidRenderQueue.then(run, run)
  mermaidRenderQueue = next.catch(() => {})
  try {
    await next
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  return result
}

export async function renderMermaidBlocksInContainer(
  container: HTMLElement,
  isDark: boolean
): Promise<void> {
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]'))
  if (blocks.length === 0) return

  const token = String(++mermaidRenderSeq)
  for (const block of blocks) {
    block.setAttribute('data-render-token', token)
  }

  for (const block of blocks) {
    const encoded = block.getAttribute('data-mermaid')
    if (!encoded) continue
    let code = ''
    try {
      code = decodeURIComponent(encoded)
    } catch {
      code = encoded
    }
    const { svg, error } = await renderMermaidSvg(code, isDark)
    // Skip stale writes if container unmounted or a newer render superseded this block
    if (!block.isConnected || block.getAttribute('data-render-token') !== token) continue

    if (svg) {
      block.innerHTML = svg
      block.classList.add('mermaid-rendered')
    } else {
      block.classList.remove('mermaid-rendered')
      block.innerHTML = `<pre class="mermaid-error">Mermaid 语法错误：${escapeMermaidErrorHtml(
        error || '无法解析图表语法'
      )}</pre>`
    }
  }
}
