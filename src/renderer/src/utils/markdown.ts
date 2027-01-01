import MarkdownIt from 'markdown-it'
import { formatWikiLinkDisplay, parseWikiLinkRaw } from '@shared/wikiLinks'
// @ts-ignore markdown-it-task-lists lacks bundled types
import taskLists from 'markdown-it-task-lists'
import hljs from '@shared/hljsCore'
import { isSafeImageDataUrl, normalizeRelativeVaultAssetPath, sanitizeNoteHtml } from '@shared/noteHtml'
import { tableLayoutPlugin } from '@shared/tableLayout'
import { cjkFriendlyEmphasisPlugin } from '@shared/markdownCjk'
import { parseCodeFenceInfo, unwrapMarkdownFencePlugin } from '@shared/markdownFence'
import {
  createHeadingSlugGenerator,
  extractHeadingsFromMarkdown,
  findAutoTocBlocks,
  type AutoTocBlockRange,
  type HeadingSlugGenerator,
  type TocHeading
} from './markdownLight'
import { getLoadedKatex } from './katexLoader'
import { BoundedCache } from './boundedCache'
import { registerMemoryCache } from './cacheRegistry'
import { hasLineLongerThan, MAX_SAFE_HIGHLIGHT_LINE_LEN } from './largePasteGuard'

export interface CompiledMarkdownChunk {
  key: string
  html: string
  startLine: number
}

export interface CompiledMarkdownResult {
  html: string
  headings: TocHeading[]
  hasMermaid: boolean
  hasMath: boolean
}

export interface CompiledMarkdownChunksResult {
  chunks: CompiledMarkdownChunk[]
  headings: TocHeading[]
  hasMermaid: boolean
  hasMath: boolean
  /** Lightweight version fingerprint changing whenever any chunk's HTML changes */
  versionKey: string
}

interface CachedSectionBase {
  templateHtml: string
  headings: TocHeading[]
  taskCount: number
  hasMermaid: boolean
  hasMath: boolean
}

const MAX_CACHED_MARKDOWN_CHARS = 180_000
const CHUNK_SPLIT_THRESHOLD_CHARS = 12_000
const STREAMING_CHUNK_SPLIT_THRESHOLD_CHARS = 1_400
const STREAMING_SECTION_TARGET_CHARS = 900
const hljsPreviewCache = new BoundedCache<string, string>(256, 1_536 * 1024)
const katexPreviewCache = new BoundedCache<string, string>(512, 2_048 * 1024)
const compiledMarkdownCache = new BoundedCache<string, CompiledMarkdownResult>(28, 1_536 * 1024)
const sectionBaseCache = new BoundedCache<string, CachedSectionBase>(512, 8 * 1024 * 1024)
const stampedChunkCache = new BoundedCache<string, string>(512, 8 * 1024 * 1024)

export function clearMarkdownPreviewCaches(): void {
  hljsPreviewCache.clear()
  katexPreviewCache.clear()
  compiledMarkdownCache.clear()
  sectionBaseCache.clear()
  stampedChunkCache.clear()
}

registerMemoryCache({
  id: 'markdown-preview',
  label: 'Markdown 预览与公式缓存',
  getStats: () => {
    const h = hljsPreviewCache.getStats()
    const k = katexPreviewCache.getStats()
    const c = compiledMarkdownCache.getStats()
    const sb = sectionBaseCache.getStats()
    const sc = stampedChunkCache.getStats()
    return {
      entries: h.entries + k.entries + c.entries + sb.entries + sc.entries,
      approxBytes: h.bytes + k.bytes + c.bytes + sb.bytes + sc.bytes
    }
  },
  trim: (mode) => {
    if (mode === 'gentle') {
      hljsPreviewCache.trimTo(64, 384 * 1024)
      katexPreviewCache.trimTo(96, 512 * 1024)
      compiledMarkdownCache.trimTo(8, 384 * 1024)
      sectionBaseCache.trimTo(128, 2 * 1024 * 1024)
      stampedChunkCache.trimTo(128, 2 * 1024 * 1024)
    } else {
      clearMarkdownPreviewCaches()
    }
  }
})

export type { TocHeading }
export { extractHeadingsFromMarkdown }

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

  md.renderer.rules.math_block = (tokens, idx, _options, env: PreviewRenderEnv) => {
    const lineAttr = tokens[idx].map ? ` data-source-line="${tokens[idx].map![0]}"` : ''
    const expr = tokens[idx].content
    if (env) env.hasMath = true
    const cacheKey = `B:${expr}`
    const cached = katexPreviewCache.get(cacheKey)
    if (cached !== undefined) {
      return `<div class="math-block"${lineAttr}>${cached}</div>\n`
    }
    const katex = getLoadedKatex()
    if (!katex) {
      return `<div class="math-block"${lineAttr}><code>${md.utils.escapeHtml(expr)}</code></div>\n`
    }
    try {
      const rendered = katex.renderToString(expr, {
        displayMode: true,
        throwOnError: false,
        strict: false
      })
      katexPreviewCache.set(cacheKey, rendered, rendered.length * 2)
      return `<div class="math-block"${lineAttr}>${rendered}</div>\n`
    } catch {
      return `<pre class="math-error"${lineAttr}>${md.utils.escapeHtml(expr)}</pre>\n`
    }
  }

  md.renderer.rules.math_inline = (tokens, idx, _options, env: PreviewRenderEnv) => {
    const expr = tokens[idx].content
    if (env) env.hasMath = true
    const cacheKey = `I:${expr}`
    const cached = katexPreviewCache.get(cacheKey)
    if (cached !== undefined) return cached
    const katex = getLoadedKatex()
    if (!katex) {
      return `<code>${md.utils.escapeHtml(expr)}</code>`
    }
    try {
      const rendered = katex.renderToString(expr, {
        displayMode: false,
        throwOnError: false,
        strict: false
      })
      katexPreviewCache.set(cacheKey, rendered, rendered.length * 2)
      return rendered
    } catch {
      return `<code>${md.utils.escapeHtml(expr)}</code>`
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
    const parsed = parseWikiLinkRaw(tokens[idx].content)
    const label = formatWikiLinkDisplay(tokens[idx].content)
    return `<a href="#" class="md-wikilink" data-wikilink="${escapeAttr(parsed.rawTarget)}">${md.utils.escapeHtml(label)}</a>`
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

const CALLOUT_ALIAS_KEYS: Record<string, keyof typeof CALLOUT_META> = {
  NOTE: 'NOTE',
  INFO: 'NOTE',
  ABSTRACT: 'NOTE',
  SUMMARY: 'NOTE',
  TLDR: 'NOTE',
  TODO: 'NOTE',
  TIP: 'TIP',
  HINT: 'TIP',
  SUCCESS: 'TIP',
  CHECK: 'TIP',
  DONE: 'TIP',
  IMPORTANT: 'IMPORTANT',
  EXAMPLE: 'IMPORTANT',
  WARNING: 'WARNING',
  ATTENTION: 'WARNING',
  QUESTION: 'WARNING',
  HELP: 'WARNING',
  FAQ: 'WARNING',
  CAUTION: 'CAUTION',
  DANGER: 'CAUTION',
  ERROR: 'CAUTION',
  FAILURE: 'CAUTION',
  FAIL: 'CAUTION',
  MISSING: 'CAUTION',
  BUG: 'CAUTION'
}

/**
 * Transform GitHub / Obsidian Callout blockquotes: > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]
 * Uses balanced <blockquote> depth scanning so nested blockquotes inside a callout never corrupt HTML nesting.
 */
function transformCallouts(html: string): string {
  const openRe =
    /<blockquote([^>]*)>\s*<p([^>]*)>\[!(NOTE|INFO|ABSTRACT|SUMMARY|TLDR|TODO|TIP|HINT|SUCCESS|CHECK|DONE|IMPORTANT|EXAMPLE|WARNING|ATTENTION|QUESTION|HELP|FAQ|CAUTION|DANGER|ERROR|FAILURE|FAIL|MISSING|BUG)\][+-]?(?:<br\s*\/?>|\n)?/gi
  const tagRe = /<(\/?)blockquote\b[^>]*>/gi
  let out = ''
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = openRe.exec(html)) !== null) {
    const startIdx = match.index
    if (startIdx < cursor) continue
    tagRe.lastIndex = startIdx + match[0].length
    let depth = 1
    let closeStart = -1
    let closeEnd = -1
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = tagRe.exec(html)) !== null) {
      if (tagMatch[1] === '/') {
        depth--
        if (depth === 0) {
          closeStart = tagMatch.index
          closeEnd = tagRe.lastIndex
          break
        }
      } else {
        depth++
      }
    }
    if (closeStart < 0) continue
    const [, bqAttrs, pAttrs, rawType] = match
    const key = CALLOUT_ALIAS_KEYS[rawType.toUpperCase()] || 'NOTE'
    const meta = CALLOUT_META[key] || CALLOUT_META.NOTE
    const cleanedRest = html.slice(startIdx + match[0].length, closeStart).trimStart()
    out += html.slice(cursor, startIdx)
    out += `<div class="md-callout md-callout-${meta.kind}"${bqAttrs}><div class="md-callout-title">${meta.icon}<span>${meta.label}</span></div><div class="md-callout-body"><p${pAttrs}>${cleanedRest}</div></div>`
    cursor = closeEnd
    openRe.lastIndex = closeEnd
  }
  return cursor === 0 ? html : out + html.slice(cursor)
}

interface PreviewRenderEnv {
  headings: TocHeading[]
  headingCounter: number
  slugGen: HeadingSlugGenerator
  tocLineRanges: AutoTocBlockRange[]
  hasMermaid: boolean
  hasMath: boolean
  safeCodeSlots?: string[]
  codePlaceholderPrefix?: string
}

const PREVIEW_MEGA_CODE_MAX_LINES = 15_000
const PREVIEW_MEGA_CODE_MAX_CHARS = 1_500_000
const PREVIEW_MEGA_CODE_HEAD_LINES = 1_200
const PREVIEW_MEGA_CODE_TAIL_LINES = 200

function slicePreviewCodeHeadTail(
  code: string,
  headLines: number,
  tailLines: number,
  totalLines: number
): { previewCode: string; omittedLines: number; omittedChars: number } {
  const len = code.length
  const effectiveLen = len > 0 && code.charCodeAt(len - 1) === 10 ? len - 1 : len
  // Find end of `headLines`
  let headEnd = effectiveLen
  let count = 0
  let pos = 0
  while (pos < effectiveLen && count < headLines) {
    const nl = code.indexOf('\n', pos)
    if (nl === -1 || nl >= effectiveLen) {
      headEnd = effectiveLen
      break
    }
    count++
    pos = nl + 1
    if (count === headLines) {
      headEnd = nl
      break
    }
  }
  if (headEnd > 320_000) {
    const cut = code.lastIndexOf('\n', 320_000)
    headEnd = cut > 0 ? cut : 320_000
  }

  // Find start of last `tailLines`
  let tailStart = effectiveLen
  let backCount = 0
  let rpos = effectiveLen - 1
  while (rpos > headEnd && backCount < tailLines) {
    const nl = code.lastIndexOf('\n', rpos)
    if (nl === -1 || nl <= headEnd) {
      tailStart = headEnd + 1
      break
    }
    backCount++
    if (backCount === tailLines) {
      tailStart = nl + 1
      break
    }
    rpos = nl - 1
  }
  if (effectiveLen - tailStart > 80_000) {
    const cut = code.indexOf('\n', effectiveLen - 80_000)
    tailStart = cut !== -1 && cut < effectiveLen ? cut + 1 : effectiveLen - 80_000
  }

  const headPart = code.slice(0, headEnd)
  const tailPart = tailStart > headEnd + 1 && tailStart < effectiveLen ? code.slice(tailStart, effectiveLen) : ''
  const omittedLines = Math.max(0, totalLines - count - (tailPart ? backCount : 0))
  const omittedChars = Math.max(0, effectiveLen - headPart.length - tailPart.length)
  const omitDesc =
    totalLines > 5 && omittedLines > 0
      ? `中间 ${omittedLines.toLocaleString('zh-CN')} 行`
      : `中间 ${omittedChars.toLocaleString('zh-CN')} 字符`
  const marker = `\n\n··· 已折叠${omitDesc}（内容完整，点右上角「复制」可复制全部） ···\n\n`
  return {
    previewCode: tailPart ? `${headPart}${marker}${tailPart}\n` : `${headPart}\n`,
    omittedLines,
    omittedChars
  }
}

function restoreSafeCodeSlots(html: string, prefix: string, slots: string[]): string {
  if (slots.length === 0) return html
  let out = html
  for (let i = 0; i < slots.length; i++) {
    const marker = `<pre>${prefix}${i}__</pre>`
    const idx = out.indexOf(marker)
    if (idx !== -1) {
      out = out.slice(0, idx) + slots[i] + out.slice(idx + marker.length)
    }
  }
  return out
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

  // Allow all safe image data URIs (including image/jpg, image/svg+xml, image/avif, charset=...)
  // and vault-asset:// links so AI-generated images never fall back to raw Markdown text.
  const defaultValidateLink = md.validateLink.bind(md)
  md.validateLink = (url: string): boolean => {
    const trimmed = (url || '').trim()
    if (/^vault-asset:\/\/vault\/assets\//i.test(trimmed)) return true
    if (/^data:image\//i.test(trimmed)) return isSafeImageDataUrl(trimmed)
    return defaultValidateLink(url)
  }

  md.use(cjkFriendlyEmphasisPlugin)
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
  md.use(tableLayoutPlugin)
  // Wrap standard Markdown preview tables (without layout metadata) in .mv-table-scroll
  // so wide tables scroll horizontally and sticky headers stay pinned cleanly.
  const prevTableOpen =
    md.renderer.rules.table_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  const prevTableClose =
    md.renderer.rules.table_close ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.table_open = (tokens, idx, options, env, self) => {
    const html = prevTableOpen(tokens, idx, options, env, self)
    return tokens[idx].meta ? html : `<div class="mv-table-scroll">\n${html}`
  }
  md.renderer.rules.table_close = (tokens, idx, options, env, self) => {
    const html = prevTableClose(tokens, idx, options, env, self)
    return tokens[idx].meta ? html : `${html}</div>\n`
  }
  md.use(unwrapMarkdownFencePlugin)

  // Headings with TOC extraction + source line mapping (reads per-render env, zero closure leaks)
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  md.renderer.rules.heading_open = (tokens, idx, options, env: PreviewRenderEnv, self) => {
    const token = tokens[idx]
    const level = parseInt(token.tag.slice(1), 10) || 1
    const nextToken = tokens[idx + 1]
    const text = nextToken
      ? (nextToken.children
          ? nextToken.children
              .map((child) => {
                if (
                  child.type === 'text' ||
                  child.type === 'code_inline' ||
                  child.type === 'mv_highlight' ||
                  child.type === 'mark_highlight' ||
                  child.type === 'sup_inline' ||
                  child.type === 'sub_inline' ||
                  child.type === 'math_inline'
                ) {
                  return child.content
                }
                if (child.type === 'mv_wikilink' || child.type === 'wikilink') {
                  const parts = child.content.split('|')
                  return parts[1] || parts[0] || ''
                }
                if (child.type === 'image') {
                  return child.content || ''
                }
                return ''
              })
              .join('')
          : nextToken.content
        )
          .replace(/\s+/g, ' ')
          .trim()
      : ''
    const line = token.map ? token.map[0] : 0
    const isTocOwnHeading = Boolean(
      env?.tocLineRanges?.some((r) => line >= r.startLine && line <= r.endLine)
    )
    token.attrSet('data-source-line', String(line))
    if (isTocOwnHeading) {
      token.attrSet('data-toc-heading', 'true')
    } else {
      const id = `heading-${env ? env.headingCounter++ : idx}`
      const slug = text ? (env?.slugGen ? env.slugGen.next(text) : '') : ''
      token.attrSet('id', id)
      if (slug) {
        token.attrSet('data-heading-slug', slug)
      }
      if (text && env?.headings) {
        env.headings.push({ level, text, id, slug, line })
      }
    }
    return defaultHeadingOpen(tokens, idx, options, env, self)
  }

  // Enhanced fenced code blocks: Mermaid diagram support + Copy button + language badge
  md.renderer.rules.fence = (tokens, idx, _options, env: PreviewRenderEnv) => {
    const token = tokens[idx]
    const info = token.info ? token.info.trim() : ''
    const { lang, title: fenceTitle } = parseCodeFenceInfo(info)
    const code = token.content
    const lineAttr = token.map ? ` data-source-line="${token.map[0]}"` : ''

    if (lang === 'mermaid') {
      if (env) env.hasMermaid = true
      const encoded = encodeURIComponent(code)
      return `<div class="mermaid-block"${lineAttr} data-mermaid="${encoded}"><div class="mermaid-loading">正在渲染 Mermaid 图表...</div></div>\n`
    }

    const MAX_PREVIEW_HIGHLIGHT_LEN = 24_000
    const MAX_INLINE_COPY_CODE_LEN = 32_000

    let lineCount = 0
    if (code.length > 0) {
      const effectiveLen = code.endsWith('\n') ? code.length - 1 : code.length
      lineCount = effectiveLen > 0 ? 1 : 0
      let pos = 0
      while (pos < effectiveLen) {
        const nl = code.indexOf('\n', pos)
        if (nl === -1 || nl >= effectiveLen) break
        lineCount++
        pos = nl + 1
      }
    }
    const isLargeCode = lineCount > 120
    const isMegaTruncated =
      lineCount > PREVIEW_MEGA_CODE_MAX_LINES || code.length > PREVIEW_MEGA_CODE_MAX_CHARS

    let highlighted = ''
    let truncNoticeHtml = ''
    let usedHljs = false
    if (isMegaTruncated) {
      const { previewCode, omittedLines, omittedChars } = slicePreviewCodeHeadTail(
        code,
        PREVIEW_MEGA_CODE_HEAD_LINES,
        PREVIEW_MEGA_CODE_TAIL_LINES,
        lineCount
      )
      highlighted = md.utils.escapeHtml(previewCode)
      const omitSummary =
        lineCount > 5 && omittedLines > 0
          ? `省略中间 ${omittedLines.toLocaleString('zh-CN')} 行 / 共 ${lineCount.toLocaleString('zh-CN')} 行`
          : `省略中间 ${omittedChars.toLocaleString('zh-CN')} 字符 / 共 ${code.length.toLocaleString('zh-CN')} 字符`
      truncNoticeHtml = `<div class="code-card-trunc-notice">内容较长，已展示首尾部分（${omitSummary}）· 点右上角「复制」可复制全部</div>`
    } else if (
      lang &&
      lang !== 'text' &&
      lang !== 'plaintext' &&
      code.length <= MAX_PREVIEW_HIGHLIGHT_LEN &&
      !hasLineLongerThan(code, MAX_SAFE_HIGHLIGHT_LINE_LEN) &&
      hljs.getLanguage(lang)
    ) {
      const cacheKey = `${lang}\u0000${code}`
      const cached = hljsPreviewCache.get(cacheKey)
      if (cached !== undefined) {
        highlighted = cached
        usedHljs = true
      } else {
        try {
          highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
          hljsPreviewCache.set(cacheKey, highlighted, highlighted.length * 2)
          usedHljs = true
        } catch {
          highlighted = md.utils.escapeHtml(code)
        }
      }
    } else {
      highlighted = md.utils.escapeHtml(code)
    }

    const displayLang = lang || 'text'
    const filenameHtml = fenceTitle
      ? `<span class="code-card-filename">${md.utils.escapeHtml(fenceTitle)}</span>`
      : ''
    const encodedRaw = !isMegaTruncated && code.length <= MAX_INLINE_COPY_CODE_LEN ? encodeURIComponent(code) : ''
    const cardClass = isMegaTruncated
      ? 'code-card code-card-large code-card-truncated'
      : isLargeCode
        ? 'code-card code-card-large'
        : 'code-card'
    const metaHtml = isLargeCode
      ? `<span class="code-card-meta">${lineCount.toLocaleString('zh-CN')} 行</span>`
      : ''
    const preHtml = `<pre class="hljs"><code>${highlighted}</code></pre>`
    // Bypass htmlparser2 character-by-character sanitization ONLY on huge pure escapeHtml() code blocks (>32 KB, zero tags)
    const bodyHtml =
      !usedHljs && highlighted.length > 32_768 && env?.safeCodeSlots && env.codePlaceholderPrefix
        ? (() => {
            const slot = env.safeCodeSlots.length
            env.safeCodeSlots.push(preHtml)
            return `<pre>${env.codePlaceholderPrefix}${slot}__</pre>`
          })()
        : preHtml
    return `<div class="${cardClass}"${lineAttr}><div class="code-card-header"><span class="code-card-title"><span class="code-lang">${md.utils.escapeHtml(displayLang)}</span>${filenameHtml}${metaHtml}</span><button type="button" class="code-copy-btn" data-copy-code="${encodedRaw}">复制</button></div>${bodyHtml}${truncNoticeHtml}</div>\n`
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
      const normalized = normalizeRelativeVaultAssetPath(rawSrc)
      if (normalized) {
        token.attrSet('data-raw-src', normalized)
        token.attrs[srcIdx][1] = `vault-asset://vault/${normalized}`
      } else {
        token.attrSet('data-raw-src', rawSrc)
      }
    }
    token.attrJoin('class', 'md-zoomable-img')
    token.attrSet('loading', 'lazy')
    token.attrSet('decoding', 'async')
    token.attrSet('referrerpolicy', 'no-referrer')
    return defaultImage(tokens, idx, options, env, self)
  }

  cachedPreviewMd = md
  return md
}

/**
 * Normalizes AI-emitted Markdown image destinations that CommonMark would otherwise fail to parse:
 * - Strips accidental whitespace/newlines inside base64 `data:image/...` URIs.
 * - Percent-encodes raw spaces in `http(s)://...` image URLs (e.g. Pollinations / prompt URLs) while preserving optional `"title"`.
 */
export function normalizeMarkdownImageTargets(markdown: string): string {
  if (!markdown || !markdown.includes('![')) return markdown
  return markdown.replace(
    /!\[([^\]]*)\]\(([^)]+)\)/g,
    (full, alt: string, inner: string) => {
      const trimmed = inner.trim()
      if (/^data:image\//i.test(trimmed) && /;base64,/i.test(trimmed)) {
        const compact = trimmed.replace(/\s+/g, '')
        return compact === trimmed ? full : `![${alt}](${compact})`
      }
      if (/^https?:\/\//i.test(trimmed) && /\s/.test(trimmed)) {
        const titleMatch = /^(https?:\/\/[^\r\n]+?)\s+("[^"]*"|'[^']*')$/.exec(trimmed)
        if (titleMatch) {
          const urlPart = titleMatch[1].replace(/ /g, '%20')
          return `![${alt}](${urlPart} ${titleMatch[2]})`
        }
        if (!/[\r\n]/.test(trimmed)) {
          return `![${alt}](${trimmed.replace(/ /g, '%20')})`
        }
      }
      return full
    }
  )
}

export function renderMarkdownWithToc(
  markdown: string,
  options?: { cacheable?: boolean }
): CompiledMarkdownResult {
  const raw = markdown || ''
  const cacheable = options?.cacheable !== false && raw.length <= MAX_CACHED_MARKDOWN_CHARS
  const cacheKey = cacheable ? `${getLoadedKatex() ? 1 : 0}\u0000${raw}` : ''
  if (cacheable) {
    const cached = compiledMarkdownCache.get(cacheKey)
    if (cached !== undefined) {
      return {
        html: cached.html,
        headings: cached.headings.slice(),
        hasMermaid: cached.hasMermaid,
        hasMath: cached.hasMath
      }
    }
  }

  const md = getPreviewMarkdownIt()
  const safeCodeSlots: string[] = []
  const codePlaceholderPrefix = `__MV_PREV_CODE_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}_`
  const env: PreviewRenderEnv = {
    headings: [],
    headingCounter: 0,
    slugGen: createHeadingSlugGenerator(),
    tocLineRanges: findAutoTocBlocks(raw),
    hasMermaid: false,
    hasMath: false,
    safeCodeSlots,
    codePlaceholderPrefix
  }

  let html = ''
  let renderFailed = false
  try {
    html = md.render(normalizeMarkdownImageTargets(raw), env)
    html = transformCallouts(html)
  } catch (err) {
    renderFailed = true
    console.error('[MarkVault markdown render error]', err)
    html = `<div class="md-callout md-callout-warning"><div class="md-callout-title">渲染已降级保护</div><div class="md-callout-body"><p>文档中包含特殊语法导致预览异常，原文完全无损，请在源码区检查。</p></div></div><pre>${md.utils.escapeHtml(raw)}</pre>`
  }

  // Also rewrite raw <img src="assets/..."> (including Windows assets\...) in HTML blocks & ensure zoomable/lazy styling
  html = html.replace(/(?<![\w-])src="(?:\.[\\/])?(assets[\\/][^"]+)"/gi, (_m, rel: string) => `src="vault-asset://vault/${rel.replace(/\\/g, '/')}"`)
  html = html.replace(/<img\b([^>]*?)>/gi, (_match, attrs: string) => {
    let nextAttrs = attrs
    if (!/\bclass=/i.test(nextAttrs)) {
      nextAttrs += ' class="md-zoomable-img"'
    } else if (!/\bmd-zoomable-img\b/.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\bclass="([^"]*)"/i, 'class="$1 md-zoomable-img"')
    }
    if (!/\bloading=/i.test(nextAttrs)) {
      nextAttrs += ' loading="lazy" decoding="async"'
    }
    if (!/\breferrerpolicy=/i.test(nextAttrs)) {
      nextAttrs += ' referrerpolicy="no-referrer"'
    }
    return `<img${nextAttrs}>`
  })

  // Mark task checkboxes with sequential data-task-index so preview clicks toggle Markdown cleanly
  let taskIdx = 0
  html = html.replace(/<input([^>]*class="task-list-item-checkbox"[^>]*)>/gi, (_m, attrs: string) => {
    const cleaned = attrs.replace(/\sdisabled(?:="")?/gi, '')
    return `<input data-task-index="${taskIdx++}"${cleaned}>`
  })

  const safeHtml = restoreSafeCodeSlots(
    sanitizeNoteHtml(html, { vaultPreview: true }),
    codePlaceholderPrefix,
    safeCodeSlots
  )
  if (cacheable && !renderFailed) {
    const approxBytes = (raw.length + safeHtml.length) * 2 + env.headings.length * 96
    compiledMarkdownCache.set(
      cacheKey,
      {
        html: safeHtml,
        headings: env.headings.slice(),
        hasMermaid: env.hasMermaid,
        hasMath: env.hasMath
      },
      approxBytes
    )
  }

  return {
    html: safeHtml,
    headings: env.headings,
    hasMermaid: env.hasMermaid,
    hasMath: env.hasMath
  }
}

interface RawMarkdownChunk {
  text: string
  startLine: number
}

function splitMarkdownIntoSafeChunks(
  markdown: string,
  minChunkChars = 0
): RawMarkdownChunk[] {
  const lines = markdown.split('\n')
  const chunks: RawMarkdownChunk[] = []
  let inFence: { marker: '`' | '~'; length: number } | null = null
  let inMath = false
  let detailsDepth = 0
  let inAutoToc = false
  let chunkStart = 0
  let currentChars = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    currentChars += line.length + 1

    if (!inFence) {
      const openFence = /^\s*(`{3,}|~{3,})/.exec(line)
      if (openFence) {
        const seq = openFence[1]
        const marker = seq[0] as '`' | '~'
        if (!(marker === '`' && line.slice(openFence[0].length).includes('`'))) {
          inFence = { marker, length: seq.length }
          continue
        }
      }
    } else {
      const closeFence = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
      if (
        closeFence &&
        closeFence[1][0] === inFence.marker &&
        closeFence[1].length >= inFence.length
      ) {
        inFence = null
      }
      continue
    }

    const trimmed = line.trim()
    if (trimmed.startsWith('$$')) {
      if (!(trimmed.length > 4 && trimmed.endsWith('$$'))) {
        inMath = !inMath
      }
      continue
    }
    if (inMath) continue

    if (trimmed === '<!-- mv-toc:start -->') {
      inAutoToc = true
      continue
    }
    if (inAutoToc) {
      if (trimmed === '<!-- mv-toc:end -->') inAutoToc = false
      continue
    }

    if (/^<details(?:\s+open)?>/i.test(trimmed)) {
      detailsDepth++
      continue
    }
    if (/^<\/details>\s*$/i.test(trimmed)) {
      if (detailsDepth > 0) detailsDepth--
      continue
    }
    if (detailsDepth > 0) continue

    if (i > chunkStart && /^#{1,6}\s+\S/.test(line)) {
      chunks.push({
        text: lines.slice(chunkStart, i).join('\n'),
        startLine: chunkStart
      })
      chunkStart = i
      currentChars = line.length + 1
      continue
    }

    if (minChunkChars > 0 && currentChars >= minChunkChars && trimmed === '' && i + 1 < lines.length) {
      chunks.push({
        text: lines.slice(chunkStart, i + 1).join('\n'),
        startLine: chunkStart
      })
      chunkStart = i + 1
      currentChars = 0
    }
  }

  if (chunkStart < lines.length) {
    chunks.push({
      text: lines.slice(chunkStart).join('\n'),
      startLine: chunkStart
    })
  }
  return chunks
}

function compileMarkdownSectionBase(
  segment: string,
  katexKey: string,
  cacheable = true
): CachedSectionBase {
  const cacheKey = `${katexKey}\u0000${segment}`
  const cached = cacheable ? sectionBaseCache.get(cacheKey) : undefined
  if (cached) return cached

  const md = getPreviewMarkdownIt()
  const safeCodeSlots: string[] = []
  const codePlaceholderPrefix = `__MV_SEC_CODE_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}_`
  const env: PreviewRenderEnv = {
    headings: [],
    headingCounter: 0,
    slugGen: createHeadingSlugGenerator(),
    tocLineRanges: findAutoTocBlocks(segment),
    hasMermaid: false,
    hasMath: false,
    safeCodeSlots,
    codePlaceholderPrefix
  }

  let html = ''
  let renderFailed = false
  try {
    html = md.render(normalizeMarkdownImageTargets(segment), env)
    html = transformCallouts(html)
  } catch (err) {
    renderFailed = true
    console.error('[MarkVault markdown section render error]', err)
    html = `<pre>${md.utils.escapeHtml(segment)}</pre>`
  }

  html = html.replace(
    /(?<![\w-])src="(?:\.[\\/])?(assets[\\/][^"]+)"/gi,
    (_m, rel: string) => `src="vault-asset://vault/${rel.replace(/\\/g, '/')}"`
  )
  html = html.replace(/<img\b([^>]*?)>/gi, (_match, attrs: string) => {
    let nextAttrs = attrs
    if (!/\bclass=/i.test(nextAttrs)) {
      nextAttrs += ' class="md-zoomable-img"'
    } else if (!/\bmd-zoomable-img\b/.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\bclass="([^"]*)"/i, 'class="$1 md-zoomable-img"')
    }
    if (!/\bloading=/i.test(nextAttrs)) {
      nextAttrs += ' loading="lazy" decoding="async"'
    }
    if (!/\breferrerpolicy=/i.test(nextAttrs)) {
      nextAttrs += ' referrerpolicy="no-referrer"'
    }
    return `<img${nextAttrs}>`
  })

  let taskCount = 0
  html = html.replace(
    /<input([^>]*class="task-list-item-checkbox"[^>]*)>/gi,
    (_m, attrs: string) => {
      const cleaned = attrs.replace(/\sdisabled(?:="")?/gi, '')
      return `<input data-task-index="${taskCount++}"${cleaned}>`
    }
  )

  const safeHtml = restoreSafeCodeSlots(
    sanitizeNoteHtml(html, { vaultPreview: true }),
    codePlaceholderPrefix,
    safeCodeSlots
  )
  const entry: CachedSectionBase = {
    templateHtml: safeHtml,
    headings: env.headings,
    taskCount,
    hasMermaid: env.hasMermaid,
    hasMath: env.hasMath
  }
  if (cacheable && !renderFailed) {
    const approxBytes = (segment.length + safeHtml.length) * 2 + env.headings.length * 96
    sectionBaseCache.set(cacheKey, entry, approxBytes)
  }
  return entry
}

function escapeAttrValue(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Fast 32-bit FNV-1a content hash so equal-length edits (e.g. inside Mermaid blocks) always change versionKey. */
function hashStringFnv1a(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * Incremental section-chunked compiler for long Markdown documents in Preview/Split panes.
 * Unchanged sections hit O(1) caches and return reference-identical HTML strings so React.memo
 * skips DOM replacement for all untouched sections during live editing.
 */
export function renderMarkdownChunksWithToc(
  markdown: string,
  options?: { streaming?: boolean; cacheable?: boolean }
): CompiledMarkdownChunksResult {
  const raw = markdown || ''
  const isStreaming = Boolean(options?.streaming)
  const threshold = isStreaming ? STREAMING_CHUNK_SPLIT_THRESHOLD_CHARS : CHUNK_SPLIT_THRESHOLD_CHARS
  const cacheable = options?.cacheable ?? !isStreaming
  if (raw.length < threshold || /^\s*\[[^\]]+\]:\s+/m.test(raw)) {
    const single = renderMarkdownWithToc(raw, { cacheable })
    return {
      chunks: [{ key: '0', html: single.html, startLine: 0 }],
      headings: single.headings,
      hasMermaid: single.hasMermaid,
      hasMath: single.hasMath,
      versionKey: `single:${raw.length}:${hashStringFnv1a(raw).toString(36)}:${hashStringFnv1a(single.html).toString(36)}`
    }
  }

  // Even headingless 100k-char prose documents split cleanly on blank lines (~6 KB chunks)
  // so editing paragraph #500 only recompiles and patches ONE 6 KB PreviewChunk!
  const targetChunkChars = isStreaming ? STREAMING_SECTION_TARGET_CHARS : 6_000
  const rawChunks = splitMarkdownIntoSafeChunks(raw, targetChunkChars)
  if (rawChunks.length <= 1) {
    const single = renderMarkdownWithToc(raw, { cacheable })
    return {
      chunks: [{ key: '0', html: single.html, startLine: 0 }],
      headings: single.headings,
      hasMermaid: single.hasMermaid,
      hasMath: single.hasMath,
      versionKey: `single:${raw.length}:${hashStringFnv1a(raw).toString(36)}:${hashStringFnv1a(single.html).toString(36)}`
    }
  }

  const katexKey = getLoadedKatex() ? 'k1' : 'k0'
  const globalSlugGen = createHeadingSlugGenerator()
  const allHeadings: TocHeading[] = []
  const outChunks: CompiledMarkdownChunk[] = []
  let headingOffset = 0
  let taskOffset = 0
  let hasMermaid = false
  let hasMath = false
  let hashAcc = 0x811c9dc5

  for (let i = 0; i < rawChunks.length; i++) {
    const chunk = rawChunks[i]
    // During streaming, stable prefix chunks benefit from LRU cache while the mutating final chunk skips caching
    const chunkCacheable = cacheable || i < rawChunks.length - 1
    const base = compileMarkdownSectionBase(chunk.text, katexKey, chunkCacheable)
    if (base.hasMermaid) hasMermaid = true
    if (base.hasMath) hasMath = true

    const chunkHeadings: TocHeading[] = []
    let slugChanged = false
    for (let hIdx = 0; hIdx < base.headings.length; hIdx++) {
      const h = base.headings[hIdx]
      const globalSlug = globalSlugGen.next(h.text)
      if (globalSlug !== h.slug) slugChanged = true
      const mapped: TocHeading = {
        level: h.level,
        text: h.text,
        id: `heading-${headingOffset + hIdx}`,
        slug: globalSlug,
        line: chunk.startLine + h.line
      }
      chunkHeadings.push(mapped)
      allHeadings.push(mapped)
    }

    const slugSig = chunkHeadings.map((h) => h.slug || '').join('\u0001')
    const stampedKey = `${katexKey}|${chunk.startLine}|${headingOffset}|${taskOffset}|${slugSig}|${chunk.text}`
    let finalHtml = chunkCacheable ? stampedChunkCache.get(stampedKey) : undefined

    if (finalHtml === undefined) {
      let stamped = base.templateHtml
      if (chunk.startLine > 0) {
        stamped = stamped.replace(
          /data-source-line="(\d+)"/g,
          (_m, n: string) => `data-source-line="${Number(n) + chunk.startLine}"`
        )
      }
      if ((headingOffset > 0 || slugChanged) && chunkHeadings.length > 0) {
        stamped = stamped.replace(
          /<(h[1-6])\b([^>]*)\bid="heading-(\d+)"([^>]*)>/g,
          (_m, tag: string, before: string, rawIdx: string, after: string) => {
            const localIdx = Number(rawIdx)
            const mapped = chunkHeadings[localIdx]
            if (!mapped) return _m
            const nextId = mapped.id
            const nextSlugAttr = mapped.slug
              ? `data-heading-slug="${escapeAttrValue(mapped.slug)}"`
              : ''
            const merged = `${before}id="${nextId}"${after}`.replace(
              /data-heading-slug="[^"]*"/,
              nextSlugAttr
            )
            return `<${tag}${merged}>`
          }
        )
      }
      if (taskOffset > 0 && base.taskCount > 0) {
        stamped = stamped.replace(
          /data-task-index="(\d+)"/g,
          (_m, n: string) => `data-task-index="${Number(n) + taskOffset}"`
        )
      }
      finalHtml = stamped
      if (chunkCacheable) {
        stampedChunkCache.set(stampedKey, finalHtml, finalHtml.length * 2)
      }
    }

    hashAcc = hashStringFnv1a(finalHtml, hashAcc ^ (i * 31))
    outChunks.push({
      key: String(i),
      html: finalHtml,
      startLine: chunk.startLine
    })

    headingOffset += base.headings.length
    taskOffset += base.taskCount
  }

  return {
    chunks: outChunks,
    headings: allHeadings,
    hasMermaid,
    hasMath,
    versionKey: `${outChunks.length}:${(hashAcc >>> 0).toString(36)}`
  }
}
