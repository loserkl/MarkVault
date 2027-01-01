import MarkdownIt from 'markdown-it'
import type { Node as PMNode, Mark } from '@tiptap/pm/model'
import { normalizeRelativeVaultAssetPath, sanitizeNoteHtml } from '@shared/noteHtml'
import { cjkFriendlyEmphasisPlugin } from '@shared/markdownCjk'
import {
  formatCodeFenceInfo,
  parseCodeFenceInfo,
  unwrapMarkdownFencePlugin
} from '@shared/markdownFence'
import { tableAlignment, tableColumnWidth, tableLayoutPlugin, withTableLayout } from '@shared/tableLayout'
import { buildColoredSpanOpenTag, normalizeNoteColorValue } from '@shared/noteColors'
import { AUTO_TOC_END, AUTO_TOC_START } from '../../utils/markdownLight'
import { BoundedCache } from '../../utils/boundedCache'
import { registerMemoryCache } from '../../utils/cacheRegistry'

export type CalloutKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'

const CALLOUT_ALIAS_MAP: Record<string, CalloutKind> = {
  note: 'note',
  info: 'note',
  abstract: 'note',
  summary: 'note',
  tldr: 'note',
  todo: 'note',
  tip: 'tip',
  hint: 'tip',
  success: 'tip',
  check: 'tip',
  done: 'tip',
  important: 'important',
  example: 'important',
  warning: 'warning',
  attention: 'warning',
  question: 'warning',
  help: 'warning',
  faq: 'warning',
  caution: 'caution',
  danger: 'caution',
  error: 'caution',
  failure: 'caution',
  fail: 'caution',
  missing: 'caution',
  bug: 'caution'
}

const CALLOUT_MARKER_RE =
  /^\[!(NOTE|INFO|ABSTRACT|SUMMARY|TLDR|TODO|TIP|HINT|SUCCESS|CHECK|DONE|IMPORTANT|EXAMPLE|WARNING|ATTENTION|QUESTION|HELP|FAQ|CAUTION|DANGER|ERROR|FAILURE|FAIL|MISSING|BUG)\][+-]?\s*/i

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function resolveVaultAssetUrl(rawSrc: string): string {
  const trimmed = rawSrc.trim()
  const normalized = normalizeRelativeVaultAssetPath(trimmed)
  if (normalized) {
    return `vault-asset://vault/${normalized}`
  }
  return trimmed
}

export function stripVaultAssetPrefix(src: string): string {
  const cleaned = src.trim()
  if (cleaned.startsWith('vault-asset://vault/')) {
    return cleaned.slice('vault-asset://vault/'.length)
  }
  return cleaned
}

/**
 * Detect whether a plain-text clipboard paste looks like Markdown so pasting from
 * ChatGPT / GitHub / docs turns cleanly into rich blocks instead of raw syntax.
 */
export function looksLikeMarkdown(text: string): boolean {
  if (!text || text.length < 3) return false
  const lines = text.split(/\r?\n/)
  let score = 0
  for (const line of lines) {
    if (/^#{1,6}\s+\S/.test(line)) score += 2
    if (/^\s*(?:```|~~~)/.test(line)) score += 3
    if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) score += 2
    if (/^\s*\|.*\|.*\|\s*$/.test(line)) score += 2
    if (/^\s*>\s+\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(line)) score += 3
    if (/^\s*[-*+]\s+\S/.test(line) || /^\s*\d+\.\s+\S/.test(line)) score += 1
    if (/\*\*[^*\n]+\*\*/.test(line) || /\[[^\]\n]+\]\(https?:\/\/[^)\n]+\)/.test(line)) {
      score += 1
    }
    if (score >= 2) return true
  }
  return false
}

// ==================== Markdown -> Tiptap Semantic HTML ====================

function createEditorMarkdownParser(): MarkdownIt {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: false,
    typographer: false
  })
  md.use(cjkFriendlyEmphasisPlugin)
  md.use(tableLayoutPlugin, { editor: true })
  md.use(unwrapMarkdownFencePlugin)

  // 1. Block math: $$ ... $$
  md.block.ruler.after('fence', 'mv_math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine]
    const maxPos = state.eMarks[startLine]
    const firstLine = state.src.slice(startPos, maxPos).trim()
    if (!firstLine.startsWith('$$')) return false
    if (silent) return true

    if (firstLine.length > 4 && firstLine.endsWith('$$')) {
      const token = state.push('mv_math_block', 'div', 0)
      token.content = firstLine.slice(2, -2).trim()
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

    const parts: string[] = []
    const restFirst = firstLine.slice(2).trim()
    if (restFirst) parts.push(restFirst)
    for (let i = startLine + 1; i < nextLine; i++) {
      parts.push(state.src.slice(state.bMarks[i], state.eMarks[i]))
    }
    const lastLineText = state.src.slice(state.bMarks[nextLine], state.eMarks[nextLine]).trim()
    const beforeEnd = lastLineText.slice(0, -2).trim()
    if (beforeEnd) parts.push(beforeEnd)

    const token = state.push('mv_math_block', 'div', 0)
    token.content = parts.join('\n').trim()
    state.line = nextLine + 1
    return true
  })

  // 1b. Auto-generated TOC block: <!-- mv-toc:start --> ... <!-- mv-toc:end -->
  md.block.ruler.before('html_block', 'mv_auto_toc', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine]
    const maxPos = state.eMarks[startLine]
    if (state.src.slice(startPos, maxPos).trim() !== AUTO_TOC_START) return false

    let closeLine = startLine + 1
    let foundClose = false
    while (closeLine < endLine) {
      const p = state.bMarks[closeLine] + state.tShift[closeLine]
      const m = state.eMarks[closeLine]
      if (state.src.slice(p, m).trim() === AUTO_TOC_END) {
        foundClose = true
        break
      }
      closeLine++
    }
    if (!foundClose) return false
    if (silent) return true

    const innerLines: string[] = []
    for (let i = startLine + 1; i < closeLine; i++) {
      innerLines.push(state.src.slice(state.bMarks[i], state.eMarks[i]))
    }
    const token = state.push('mv_auto_toc', 'div', 0)
    token.meta = { bodyMd: innerLines.join('\n').trim() }
    state.line = closeLine + 1
    return true
  })

  // 2. Collapsible <details><summary>...</summary> ... </details>
  md.block.ruler.before('html_block', 'mv_details_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine]
    const maxPos = state.eMarks[startLine]
    const firstLine = state.src.slice(startPos, maxPos).trim()
    if (!/^<details(\s+open)?>/i.test(firstLine)) return false
    if (silent) return true

    // Handle valid single-line `<details><summary>...</summary>...</details>` as well as multi-line
    // while skipping `</details>` occurrences inside fenced code blocks.
    const singleLineMatch = /^<details(?:\s+open)?>([\s\S]*)<\/details>\s*$/i.exec(firstLine)
    let closeLine = startLine
    let foundClose = Boolean(singleLineMatch)
    if (!foundClose) {
      closeLine = startLine + 1
      let activeFenceChar = ''
      let activeFenceLen = 0
      while (closeLine < endLine) {
        const p = state.bMarks[closeLine] + state.tShift[closeLine]
        const m = state.eMarks[closeLine]
        const lineText = state.src.slice(p, m).trim()
        if (!activeFenceChar) {
          const openFence = /^(`{3,}|~{3,})/.exec(lineText)
          if (openFence && !(openFence[1][0] === '`' && lineText.slice(openFence[0].length).includes('`'))) {
            activeFenceChar = openFence[1][0]
            activeFenceLen = openFence[1].length
            closeLine++
            continue
          }
          if (/^<\/details>\s*$/i.test(lineText)) {
            foundClose = true
            break
          }
        } else if (new RegExp(`^${activeFenceChar}{${activeFenceLen},}\\s*$`).test(lineText)) {
          activeFenceChar = ''
          activeFenceLen = 0
        }
        closeLine++
      }
    }
    if (!foundClose) return false

    const innerLines: string[] = []
    let summary = '点击展开详情'
    let summaryCaptured = false

    const restOnFirst = (singleLineMatch ? singleLineMatch[1] : firstLine.replace(/^<details(?:\s+open)?>/i, '')).trim()
    if (restOnFirst) {
      const sm = /^<summary>([\s\S]*?)<\/summary>(.*)$/i.exec(restOnFirst)
      if (sm) {
        summary = sm[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() || summary
        summaryCaptured = true
        if (sm[2].trim()) innerLines.push(sm[2].trim())
      } else {
        innerLines.push(restOnFirst)
      }
    }

    for (let i = startLine + 1; i < closeLine; i++) {
      const lineText = state.src.slice(state.bMarks[i], state.eMarks[i])
      if (!summaryCaptured) {
        const sm = /^\s*<summary>([\s\S]*?)<\/summary>\s*$/i.exec(lineText)
        if (sm) {
          summary = sm[1].trim() || summary
          summaryCaptured = true
          continue
        }
      }
      innerLines.push(lineText)
    }

    const token = state.push('mv_details_block', 'div', 0)
    token.meta = { summary, bodyMd: innerLines.join('\n').trim() }
    state.line = closeLine + 1
    return true
  })

  // 3. Inline math: $ ... $
  md.inline.ruler.after('escape', 'mv_math_inline', (state, silent) => {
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
    if (state.src[end + 1] && /\d/.test(state.src[end + 1])) return false

    const latex = state.src.slice(start + 1, end)
    if (!silent) {
      const token = state.push('mv_math_inline', 'span', 0)
      token.content = latex
    }
    state.pos = end + 1
    return true
  })

  // 4. ==highlight==
  md.inline.ruler.after('emphasis', 'mv_highlight', (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== '==') return false
    const end = state.src.indexOf('==', start + 2)
    if (end === -1 || end === start + 2) return false
    const inner = state.src.slice(start + 2, end)
    if (inner.includes('\n')) return false
    if (!silent) {
      const token = state.push('mv_highlight', 'mark', 0)
      token.content = inner
    }
    state.pos = end + 2
    return true
  })

  // 5. [[WikiLink]]
  md.inline.ruler.after('mv_highlight', 'mv_wikilink', (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== '[[') return false
    const end = state.src.indexOf(']]', start + 2)
    if (end === -1 || end === start + 2) return false
    const title = state.src.slice(start + 2, end).trim()
    if (!title || title.includes('\n')) return false
    if (!silent) {
      const token = state.push('mv_wikilink', 'span', 0)
      token.content = title
    }
    state.pos = end + 2
    return true
  })

  // 6. Core rule: convert GFM task lists (- [ ] / - [x]) into native Tiptap taskList / taskItem
  md.core.ruler.after('inline', 'mv_task_lists', (state) => {
    const tokens = state.tokens
    const ulStack: Array<{ openIdx: number; hasTasks: boolean }> = []

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      if (tok.type === 'bullet_list_open') {
        ulStack.push({ openIdx: i, hasTasks: false })
      } else if (tok.type === 'bullet_list_close') {
        const ctx = ulStack.pop()
        if (ctx && ctx.hasTasks) {
          tokens[ctx.openIdx].attrSet('data-type', 'taskList')
        }
      } else if (tok.type === 'list_item_open' && ulStack.length > 0) {
        const pOpen = tokens[i + 1]
        const inlineTok = tokens[i + 2]
        if (
          pOpen &&
          pOpen.type === 'paragraph_open' &&
          inlineTok &&
          inlineTok.type === 'inline' &&
          inlineTok.children &&
          inlineTok.children.length > 0
        ) {
          const firstChild = inlineTok.children[0]
          if (firstChild.type === 'text') {
            const m = /^\[([ xX])\](?:\s+|$)/.exec(firstChild.content)
            if (m) {
              const checked = m[1].toLowerCase() === 'x'
              firstChild.content = firstChild.content.slice(m[0].length)
              inlineTok.content = inlineTok.content.replace(/^\[([ xX])\](?:\s+|$)/, '')
              tok.attrSet('data-type', 'taskItem')
              tok.attrSet('data-checked', checked ? 'true' : 'false')
              ulStack[ulStack.length - 1].hasTasks = true
            }
          }
        }
      }
    }
  })

  // 7. Core rule: convert GitHub Callouts (> [!TIP] ...) into <div data-type="callout" data-kind="...">
  md.core.ruler.after('mv_task_lists', 'mv_callouts', (state) => {
    const tokens = state.tokens
    const bqStack: Array<{ openIdx: number; isCallout: boolean }> = []

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      if (tok.type === 'blockquote_open') {
        let isCallout = false
        const pOpen = tokens[i + 1]
        const inlineTok = tokens[i + 2]
        if (
          pOpen &&
          pOpen.type === 'paragraph_open' &&
          inlineTok &&
          inlineTok.type === 'inline' &&
          inlineTok.children &&
          inlineTok.children.length > 0
        ) {
          const firstChild = inlineTok.children[0]
          if (firstChild.type === 'text') {
            const m = CALLOUT_MARKER_RE.exec(firstChild.content)
            if (m) {
              const kind: CalloutKind = CALLOUT_ALIAS_MAP[m[1].toLowerCase()] ?? 'note'
              isCallout = true
              tok.tag = 'div'
              tok.attrSet('data-type', 'callout')
              tok.attrSet('data-kind', kind)

              firstChild.content = firstChild.content.slice(m[0].length)
              // If the marker was followed by a softbreak/hardbreak on its own line, drop that break
              if (
                firstChild.content === '' &&
                inlineTok.children.length > 1 &&
                (inlineTok.children[1].type === 'softbreak' ||
                  inlineTok.children[1].type === 'hardbreak')
              ) {
                inlineTok.children.splice(0, 2)
              } else if (firstChild.content === '' && inlineTok.children.length === 1) {
                // Header-only first paragraph followed by another paragraph — keep clean empty or remove
                const pClose = tokens[i + 3]
                const nextBlock = tokens[i + 4]
                if (pClose?.type === 'paragraph_close' && nextBlock && nextBlock.type !== 'blockquote_close') {
                  pOpen.hidden = true
                  inlineTok.children = []
                  pClose.hidden = true
                }
              }
            }
          }
        }
        bqStack.push({ openIdx: i, isCallout })
      } else if (tok.type === 'blockquote_close') {
        const ctx = bqStack.pop()
        if (ctx?.isCallout) {
          tok.tag = 'div'
        }
      }
    }
  })

  // Custom renderers
  md.renderer.rules.mv_math_block = (tokens, idx) =>
    `<div data-type="math-block" data-latex="${escapeHtml(tokens[idx].content)}"></div>\n`

  md.renderer.rules.mv_math_inline = (tokens, idx) =>
    `<span data-type="math-inline" data-latex="${escapeHtml(tokens[idx].content)}"></span>`

  md.renderer.rules.mv_highlight = (tokens, idx) =>
    `<mark>${md.renderInline(tokens[idx].content)}</mark>`

  md.renderer.rules.mv_wikilink = (tokens, idx) => {
    const title = tokens[idx].content
    return `<span data-type="wiki-link" data-title="${escapeHtml(title)}">${escapeHtml(title)}</span>`
  }

  md.renderer.rules.mv_auto_toc = (tokens, idx) => {
    const meta = tokens[idx].meta as { bodyMd: string }
    const innerHtml = meta.bodyMd ? md.render(meta.bodyMd) : '<p></p>'
    return `<div data-type="mv-toc">${innerHtml}</div>\n`
  }

  md.renderer.rules.mv_details_block = (tokens, idx) => {
    const meta = tokens[idx].meta as { summary: string; bodyMd: string }
    const innerHtml = meta.bodyMd ? md.render(meta.bodyMd) : '<p></p>'
    return `<div data-type="details-block" data-summary="${escapeHtml(meta.summary)}">${innerHtml}</div>\n`
  }

  md.renderer.rules.fence = (tokens, idx, _options, env?: { safeCodeBlocks?: string[]; codePlaceholderPrefix?: string }) => {
    const token = tokens[idx]
    const info = token.info ? token.info.trim() : ''
    const { lang, title } = parseCodeFenceInfo(info)
    const code = token.content.replace(/\n$/, '')

    if (lang === 'mermaid') {
      return `<div data-type="mermaid-block" data-code="${escapeHtml(code)}"></div>\n`
    }
    const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ''
    const titleAttr = title ? ` data-title="${escapeHtml(title)}"` : ''
    const html = `<pre${titleAttr}><code${cls}${titleAttr}>${escapeHtml(code)}</code></pre>\n`
    // Bypass htmlparser2 character-by-character sanitization on huge already-escaped code blocks (>32 KB)
    if (code.length > 32_768 && env?.safeCodeBlocks && env.codePlaceholderPrefix) {
      const slot = env.safeCodeBlocks.length
      env.safeCodeBlocks.push(html)
      return `<pre${titleAttr}>${env.codePlaceholderPrefix}${slot}__</pre>\n`
    }
    return html
  }

  const defaultImage =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const srcIdx = token.attrIndex('src')
    if (srcIdx >= 0 && token.attrs) {
      const rawSrc = token.attrs[srcIdx][1].trim()
      const normalized = normalizeRelativeVaultAssetPath(rawSrc)
      const cleaned = normalized ?? rawSrc.replace(/^\.\//, '')
      token.attrSet('data-raw-src', cleaned)
      if (normalized) {
        token.attrs[srcIdx][1] = `vault-asset://vault/${normalized}`
      }
    }
    return defaultImage(tokens, idx, options, env, self)
  }

  return md
}

let cachedParser: MarkdownIt | null = null

const TIPTAP_HTML_CACHE_MAX_BYTES = 3 * 1024 * 1024
const TIPTAP_HTML_CACHE_MAX_INPUT = 256 * 1024
const tiptapHtmlCache = new BoundedCache<string, string>(32, TIPTAP_HTML_CACHE_MAX_BYTES)

registerMemoryCache({
  id: 'tiptap-html-bridge',
  label: '富文本 Markdown 解析缓存',
  getStats: () => {
    const st = tiptapHtmlCache.getStats()
    return { entries: st.entries, approxBytes: st.bytes }
  },
  trim: (mode) => {
    if (mode === 'gentle') {
      tiptapHtmlCache.trimTo(8, 768 * 1024)
    } else {
      tiptapHtmlCache.clear()
    }
  }
})

export function markdownToTiptapHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) {
    return '<p></p>'
  }
  const cacheable = markdown.length <= TIPTAP_HTML_CACHE_MAX_INPUT
  if (cacheable) {
    const cached = tiptapHtmlCache.get(markdown)
    if (cached !== undefined) {
      return cached
    }
  }
  if (!cachedParser) {
    cachedParser = createEditorMarkdownParser()
  }
  try {
    const safeCodeBlocks: string[] = []
    const codePlaceholderPrefix = `__MV_SAFE_CODE_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}_`
    const rawHtml = cachedParser.render(markdown, { safeCodeBlocks, codePlaceholderPrefix })
    let rendered = sanitizeNoteHtml(rawHtml, { vaultPreview: true })
    if (safeCodeBlocks.length > 0) {
      for (let i = 0; i < safeCodeBlocks.length; i++) {
        const marker = `<pre>${codePlaceholderPrefix}${i}__</pre>`
        const pos = rendered.indexOf(marker)
        if (pos !== -1) {
          rendered =
            rendered.slice(0, pos) +
            safeCodeBlocks[i].trimEnd() +
            rendered.slice(pos + marker.length)
        }
      }
    }
    const result = rendered || '<p></p>'
    if (cacheable) {
      tiptapHtmlCache.set(markdown, result, (markdown.length + result.length) * 2)
    }
    return result
  } catch (err) {
    console.error('[markdownBridge] parse error:', err)
    return `<pre><code>${escapeHtml(markdown)}</code></pre>`
  }
}

// ==================== ProseMirror Doc -> Lossless Standard Markdown ====================

function wrapInlineCode(text: string): string {
  let maxRun = 0
  const matches = text.match(/`+/g)
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length
    }
  }
  const fence = '`'.repeat(maxRun + 1)
  const needsPad = text.startsWith('`') || text.endsWith('`') || (maxRun > 0 && (text.startsWith(' ') || text.endsWith(' ')))
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

function wrapFlanking(text: string, marker: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)
  if (!m || !m[2]) return text
  return `${m[1]}${marker}${m[2]}${marker}${m[3]}`
}

function wrapFlankingTag(text: string, openTag: string, closeTag: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)
  if (!m || !m[2]) return text
  return `${m[1]}${openTag}${m[2]}${closeTag}${m[3]}`
}

function serializeTextWithMarks(text: string, marks: readonly Mark[]): string {
  if (!text) return ''

  // Code mark is innermost and literal
  const hasCode = marks.some((m) => m.type.name === 'code')
  let out = hasCode ? wrapInlineCode(text) : text

  let fgColor: string | null = null
  let bgColor: string | null = null
  let linkMark: Mark | null = null

  // Apply non-code, non-color, non-link marks first in deterministic order
  for (const mark of marks) {
    switch (mark.type.name) {
      case 'code':
        break
      case 'textColor':
        fgColor = normalizeNoteColorValue(mark.attrs.color, 'fg')
        break
      case 'textBg':
        bgColor = normalizeNoteColorValue(mark.attrs.bg, 'bg')
        break
      case 'link':
        linkMark = mark
        break
      case 'bold':
        out = wrapFlanking(out, '**')
        break
      case 'italic':
        out = wrapFlanking(out, '*')
        break
      case 'strike':
        out = wrapFlanking(out, '~~')
        break
      case 'highlight':
        out = wrapFlanking(out, '==')
        break
      case 'underline':
        out = `<u>${out}</u>`
        break
      default:
        break
    }
  }

  // Merge foreground & background colors into a single semantic+inline-style <span>
  const spanOpen = buildColoredSpanOpenTag(fgColor, bgColor)
  if (spanOpen) {
    out = wrapFlankingTag(out, spanOpen, '</span>')
  }

  if (linkMark) {
    let href = String(linkMark.attrs.href || '')
    if (href.startsWith('#')) {
      try {
        href = `#${decodeURIComponent(href.slice(1))}`
      } catch {
        // keep raw fragment if malformed percent sequence
      }
    }
    const title = linkMark.attrs.title ? ` "${String(linkMark.attrs.title)}"` : ''
    out = `[${out}](${href}${title})`
  }
  return out
}

function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!a[i].eq(b[i])) return false
  }
  return true
}

function serializeInline(parent: PMNode, inTableCell = false, singleLine = false): string {
  let out = ''
  let textBuf = ''
  let activeMarks: readonly Mark[] = []

  const flushText = () => {
    if (!textBuf) return
    const safe = inTableCell ? textBuf.replace(/\|/g, '\\|') : textBuf
    out += serializeTextWithMarks(safe, activeMarks)
    textBuf = ''
    activeMarks = []
  }

  parent.forEach((child) => {
    if (child.isText) {
      const content = child.text || ''
      if (textBuf && sameMarks(activeMarks, child.marks)) {
        textBuf += content
      } else {
        flushText()
        textBuf = content
        activeMarks = child.marks
      }
      return
    }

    flushText()

    switch (child.type.name) {
      case 'hardBreak':
        out += singleLine ? ' ' : inTableCell ? '<br>' : '  \n'
        break
      case 'image': {
        const rawSrc = stripVaultAssetPrefix(String(child.attrs.rawSrc || child.attrs.src || ''))
        const rawAlt = String(child.attrs.alt || '')
        const rawWidth = typeof child.attrs.width === 'string' ? child.attrs.width.trim() : ''
        const hasCustomWidth =
          Boolean(rawWidth) && /^\d{1,4}(?:%|px)$/.test(rawWidth)
        const alignment = ['left', 'center', 'right'].includes(child.attrs.alignment) ? String(child.attrs.alignment) : ''
        if (hasCustomWidth || alignment) {
          const titleAttr = child.attrs.title ? ` title="${escapeHtml(String(child.attrs.title))}"` : ''
          const widthAttr = hasCustomWidth ? ` width="${escapeHtml(rawWidth)}"` : ''
          const alignAttr = alignment ? ` data-align="${alignment}"` : ''
          out += `<img src="${escapeHtml(rawSrc)}" alt="${escapeHtml(rawAlt)}"${widthAttr}${alignAttr}${titleAttr} />`
        } else {
          const alt = rawAlt.replace(/\]/g, '\\]')
          const title = child.attrs.title ? ` "${String(child.attrs.title)}"` : ''
          out += `![${alt}](${rawSrc}${title})`
        }
        break
      }
      case 'wikiLink': {
        const title = String(child.attrs.title || '').trim()
        if (title) out += `[[${title}]]`
        break
      }
      case 'mathInline': {
        const latex = String(child.attrs.latex || '').trim()
        if (latex) out += `$${latex}$`
        break
      }
      default:
        out += child.textContent
        break
    }
  })

  flushText()
  return out
}

function indentBlock(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : ''))
    .join('\n')
}

function serializeListItemChildren(item: PMNode, firstPrefix: string, contIndent: string): string {
  const blocks: string[] = []
  item.forEach((child) => {
    blocks.push(serializeBlock(child))
  })
  if (blocks.length === 0) return firstPrefix.trimEnd()

  const firstLines = blocks[0].split('\n')
  const head = `${firstPrefix}${firstLines[0]}`
  const restFirst = firstLines.slice(1).map((l) => (l ? `${contIndent}${l}` : ''))

  const otherBlocks = blocks.slice(1).map((b) => indentBlock(b, contIndent))
  const parts = [head, ...restFirst]
  if (otherBlocks.length > 0) {
    // Nested lists sit right beneath with a single newline; multi-paragraphs get blank line
    for (let i = 0; i < otherBlocks.length; i++) {
      const childNode = item.child(i + 1)
      const isNestedList =
        childNode.type.name === 'bulletList' ||
        childNode.type.name === 'orderedList' ||
        childNode.type.name === 'taskList'
      parts.push(isNestedList ? otherBlocks[i] : `\n${otherBlocks[i]}`)
    }
  }
  return parts.join('\n')
}

export function serializeTable(table: PMNode): string {
  const rows: Array<Array<{ text: string; align: string | null }>> = []
  const cellBg: Record<string, string> = {}
  let hasCellBg = false

  table.forEach((row, _rowOffset, rowIndex) => {
    const cells: Array<{ text: string; align: string | null }> = []
    row.forEach((cell, _cellOffset, colIndex) => {
      const cellParts: string[] = []
      cell.forEach((child) => {
        if (child.type.name === 'paragraph') {
          cellParts.push(serializeInline(child, true))
        } else {
          cellParts.push(serializeBlock(child).replace(/\n/g, '<br>').replace(/\|/g, '\\|'))
        }
      })
      const align = (cell.attrs.textAlign as string | null) || null
      const bg = normalizeNoteColorValue(cell.attrs.cellBg, 'bg')
      if (bg) {
        cellBg[`${rowIndex},${colIndex}`] = bg
        hasCellBg = true
      }
      cells.push({ text: cellParts.join('<br>').trim(), align })
    })
    if (cells.length > 0) rows.push(cells)
  })

  if (rows.length === 0) return ''
  const colCount = Math.max(...rows.map((r) => r.length))
  const padRow = (r: Array<{ text: string; align: string | null }>) => {
    const padded = [...r]
    while (padded.length < colCount) padded.push({ text: '', align: null })
    return padded
  }

  const header = padRow(rows[0])
  const headerLine = `| ${header.map((c) => c.text).join(' | ')} |`
  const sepLine = `| ${header
    .map((c) => {
      if (c.align === 'center') return ':---:'
      if (c.align === 'right') return '---:'
      if (c.align === 'left') return ':---'
      return '---'
    })
    .join(' | ')} |`

  const bodyLines = rows.slice(1).map((r) => {
    const padded = padRow(r)
    return `| ${padded.map((c) => c.text).join(' | ')} |`
  })

  const widths = Array.from({ length: colCount }, (_, index) =>
    tableColumnWidth(table.firstChild?.maybeChild(index)?.attrs.colwidth?.[0])
  )
  return withTableLayout([headerLine, sepLine, ...bodyLines].join('\n'), {
    position: tableAlignment(table.attrs.tablePosition),
    widths,
    ...(hasCellBg ? { cellBg } : {})
  })
}

function serializeFencedCode(lang: string, code: string, title?: string | null): string {
  let maxBackticks = 2
  if (code.includes('```')) {
    const matches = code.match(/`{3,}/g)
    if (matches) {
      for (const m of matches) {
        if (m.length > maxBackticks) maxBackticks = m.length
      }
    }
  }
  const fence = '`'.repeat(maxBackticks + 1)
  const info = formatCodeFenceInfo(lang, title)
  return `${fence}${info}\n${code}\n${fence}`
}

function serializeBlock(node: PMNode): string {
  switch (node.type.name) {
    case 'heading': {
      const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1))
      return `${'#'.repeat(level)} ${serializeInline(node, false, true)}`
    }
    case 'paragraph':
      return serializeInline(node)
    case 'horizontalRule':
      return '---'
    case 'codeBlock': {
      const lang = String(node.attrs.language || '')
      const title = String(node.attrs.title || '')
      return serializeFencedCode(lang, node.textContent, title)
    }
    case 'mermaidBlock': {
      const code = String(node.attrs.code || '')
      return serializeFencedCode('mermaid', code)
    }
    case 'mathBlock': {
      const latex = String(node.attrs.latex || '').trim()
      return `$$\n${latex}\n$$`
    }
    case 'blockquote': {
      const innerParts: string[] = []
      node.forEach((child) => innerParts.push(serializeBlock(child)))
      const inner = innerParts.join('\n\n')
      return inner
        .split('\n')
        .map((line) => (line.length > 0 ? `> ${line}` : '>'))
        .join('\n')
    }
    case 'callout': {
      const kind = String(node.attrs.kind || 'note').toUpperCase()
      const innerParts: string[] = []
      node.forEach((child) => innerParts.push(serializeBlock(child)))
      const inner = innerParts.join('\n\n')
      const quoted = inner
        .split('\n')
        .map((line) => (line.length > 0 ? `> ${line}` : '>'))
        .join('\n')
      return `> [!${kind}]\n${quoted}`
    }
    case 'autoTocBlock': {
      const innerParts: string[] = []
      node.forEach((child) => innerParts.push(serializeBlock(child)))
      const body = innerParts.join('\n\n').trim()
      return `${AUTO_TOC_START}\n${body}\n${AUTO_TOC_END}`
    }
    case 'detailsBlock': {
      const summary = String(node.attrs.summary || '点击展开详情')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      const innerParts: string[] = []
      node.forEach((child) => innerParts.push(serializeBlock(child)))
      const body = innerParts.join('\n\n').trim()
      return `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`
    }
    case 'bulletList': {
      const items: string[] = []
      node.forEach((item) => {
        items.push(serializeListItemChildren(item, '- ', '  '))
      })
      return items.join('\n')
    }
    case 'orderedList': {
      const start = Number(node.attrs.start) || 1
      const items: string[] = []
      node.forEach((item, _offset, idx) => {
        const prefix = `${start + idx}. `
        items.push(serializeListItemChildren(item, prefix, ' '.repeat(prefix.length)))
      })
      return items.join('\n')
    }
    case 'taskList': {
      const items: string[] = []
      node.forEach((item) => {
        const checked = Boolean(item.attrs.checked)
        items.push(serializeListItemChildren(item, checked ? '- [x] ' : '- [ ] ', '  '))
      })
      return items.join('\n')
    }
    case 'table':
      return serializeTable(node)
    default:
      return node.textContent
  }
}

function serializeFragmentToMarkdown(fragment: import('@tiptap/pm/model').Fragment): string {
  const blocks: string[] = []
  let inlineParts: string[] = []

  const flushInline = () => {
    if (inlineParts.length === 0) return
    blocks.push(inlineParts.join(''))
    inlineParts = []
  }

  let listRun: string[] = []
  const flushListRun = () => {
    if (listRun.length === 0) return
    blocks.push(listRun.join('\n'))
    listRun = []
  }

  fragment.forEach((child) => {
    if (child.isInline) {
      flushListRun()
      if (child.isText) {
        inlineParts.push(serializeTextWithMarks(child.text || '', child.marks))
      } else if (child.type.name === 'hardBreak') {
        inlineParts.push('  \n')
      } else if (child.type.name === 'wikiLink') {
        const title = String(child.attrs.title || '').trim()
        if (title) inlineParts.push(`[[${title}]]`)
      } else if (child.type.name === 'mathInline') {
        const latex = String(child.attrs.latex || '').trim()
        if (latex) inlineParts.push(`$${latex}$`)
      } else if (child.type.name === 'image') {
        const rawSrc = stripVaultAssetPrefix(String(child.attrs.rawSrc || child.attrs.src || ''))
        const alt = String(child.attrs.alt || '').replace(/\]/g, '\\]')
        const title = child.attrs.title ? ` "${String(child.attrs.title)}"` : ''
        inlineParts.push(`![${alt}](${rawSrc}${title})`)
      } else {
        inlineParts.push(child.textContent)
      }
      return
    }

    flushInline()
    if (child.type.name === 'listItem') {
      listRun.push(serializeListItemChildren(child, '- ', '  '))
      return
    }
    if (child.type.name === 'taskItem') {
      const checked = Boolean(child.attrs.checked)
      listRun.push(serializeListItemChildren(child, checked ? '- [x] ' : '- [ ] ', '  '))
      return
    }
    flushListRun()
    blocks.push(serializeBlock(child))
  })

  flushInline()
  flushListRun()

  while (blocks.length > 1 && blocks[blocks.length - 1] === '') {
    blocks.pop()
  }
  if (blocks.length === 1 && blocks[0] === '') {
    return ''
  }
  return blocks.join('\n\n')
}

export function serializeProseMirrorSelectionToMarkdown(
  doc: PMNode,
  from: number,
  to: number
): string {
  const safeFrom = Math.max(0, Math.min(from, doc.content.size))
  const safeTo = Math.max(safeFrom, Math.min(to, doc.content.size))
  if (safeFrom === safeTo) return ''

  const $from = doc.resolve(safeFrom)
  const $to = doc.resolve(safeTo)
  // If selecting inside a single list item (partial text vs full list item), preserve list marker only when whole item or multi-item is selected
  if ($from.sameParent($to) && $from.parent.type.name === 'heading') {
    const isWholeHeading =
      safeFrom === $from.start($from.depth) && safeTo === $from.end($from.depth)
    const slice = doc.slice(safeFrom, safeTo)
    if (!isWholeHeading && slice.content.childCount === 1 && slice.content.firstChild?.type.name === 'heading') {
      return serializeInline(slice.content.firstChild, false, true).trim()
    }
  }

  const slice = doc.slice(safeFrom, safeTo)
  return serializeFragmentToMarkdown(slice.content).trim()
}

export function serializeProseMirrorDocToMarkdown(doc: PMNode): string {
  const blocks: string[] = []
  doc.forEach((child) => {
    blocks.push(serializeBlock(child))
  })
  // Drop trailing single empty paragraph added by TrailingNode when other blocks exist
  while (blocks.length > 1 && blocks[blocks.length - 1] === '') {
    blocks.pop()
  }
  if (blocks.length === 1 && blocks[0] === '') {
    return ''
  }
  return blocks.join('\n\n')
}
