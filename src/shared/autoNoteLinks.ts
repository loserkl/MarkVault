/**
 * Automatic implicit WikiLink matcher: detects occurrences of existing vault note titles
 * inside note content (longest-match-first, ASCII word-boundary safe, skipping URLs / [[...]] / code / HTML tags)
 * so both the Rich editor and Markdown preview can highlight them with an underline and click-through jump.
 */

export interface AutoNoteLinkMatch {
  start: number
  end: number
  title: string
}

export interface CompiledAutoNoteLinkMatcher {
  readonly signature: string
  readonly count: number
  findMatches: (text: string, maxMatches?: number) => AutoNoteLinkMatch[]
}

const DEFAULT_UNTITLED_NAMES = new Set([
  '无标题笔记',
  '无标题',
  '未命名',
  '未命名笔记',
  'untitled',
  'untitled note'
])

const MAX_INDEXED_TITLES = 1500
const MIN_TITLE_LENGTH = 2
const ASCII_WORD_RE = /[A-Za-z0-9_]/
const PROTECTED_SPAN_RE = /(?:https?:\/\/[^\s<>()]+|mailto:[^\s<>()]+|\[\[[^\]\n]+\]\]|&[A-Za-z0-9#]{2,12};)/gi

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const EMPTY_MATCHER: CompiledAutoNoteLinkMatcher = {
  signature: '',
  count: 0,
  findMatches: () => []
}

function findProtectedRanges(text: string): Array<[number, number]> {
  if (!text.includes('://') && !text.includes('[[') && !text.includes('mailto:') && !text.includes('&')) {
    return []
  }
  const ranges: Array<[number, number]> = []
  PROTECTED_SPAN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = PROTECTED_SPAN_RE.exec(text)) !== null) {
    ranges.push([m.index, m.index + m[0].length])
    if (m[0].length === 0) PROTECTED_SPAN_RE.lastIndex++
  }
  return ranges
}

function overlapsProtected(start: number, end: number, ranges: readonly [number, number][]): boolean {
  for (let i = 0; i < ranges.length; i++) {
    const [rStart, rEnd] = ranges[i]
    if (rEnd <= start) continue
    if (rStart >= end) return false
    return true
  }
  return false
}

export function compileAutoNoteLinkMatcher(
  titles: readonly string[],
  excludeTitle?: string | null
): CompiledAutoNoteLinkMatcher {
  if (!Array.isArray(titles) || titles.length === 0) return EMPTY_MATCHER

  const excludeKey = (excludeTitle ?? '').normalize('NFC').trim().toLowerCase()
  const canonicalByKey = new Map<string, string>()

  for (const raw of titles) {
    if (typeof raw !== 'string') continue
    const clean = raw.normalize('NFC').trim()
    if (clean.length < MIN_TITLE_LENGTH || clean.length > 120) continue
    const key = clean.toLowerCase()
    if (key === excludeKey || DEFAULT_UNTITLED_NAMES.has(key)) continue
    if (!canonicalByKey.has(key)) {
      canonicalByKey.set(key, clean)
    }
  }

  if (canonicalByKey.size === 0) return EMPTY_MATCHER

  // Longest-first so e.g. "SCM生产库" matches as one link instead of matching "SCM" inside it.
  const sorted = Array.from(canonicalByKey.values())
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .slice(0, MAX_INDEXED_TITLES)

  const signature = `${excludeKey}\0${sorted.length}\0${sorted.join('\u0001')}`
  const pattern = sorted.map(escapeRegex).join('|')
  let compiled: RegExp
  try {
    compiled = new RegExp(pattern, 'giu')
  } catch {
    return EMPTY_MATCHER
  }

  return {
    signature,
    count: sorted.length,
    findMatches(text: string, maxMatches = 80): AutoNoteLinkMatch[] {
      if (!text || text.length < MIN_TITLE_LENGTH || maxMatches <= 0) return []
      const protectedRanges = findProtectedRanges(text)
      const matches: AutoNoteLinkMatch[] = []
      compiled.lastIndex = 0
      let m: RegExpExecArray | null
      let guard = 0
      while ((m = compiled.exec(text)) !== null) {
        if (++guard > 2000) break
        const rawMatched = m[0]
        if (!rawMatched) {
          compiled.lastIndex++
          continue
        }
        const start = m.index
        const end = start + rawMatched.length
        if (protectedRanges.length > 0 && overlapsProtected(start, end, protectedRanges)) {
          continue
        }
        // Enforce ASCII word boundary on ASCII edges so "Git" doesn't match inside "digital",
        // while still matching mixed CJK+ASCII like "用Git同步" naturally.
        const firstCh = rawMatched[0]
        const lastCh = rawMatched[rawMatched.length - 1]
        if (ASCII_WORD_RE.test(firstCh) && start > 0 && ASCII_WORD_RE.test(text[start - 1])) {
          continue
        }
        if (ASCII_WORD_RE.test(lastCh) && end < text.length && ASCII_WORD_RE.test(text[end])) {
          continue
        }
        const canonical = canonicalByKey.get(rawMatched.normalize('NFC').toLowerCase()) ?? rawMatched
        matches.push({ start, end, title: canonical })
        if (matches.length >= maxMatches) break
      }
      return matches
    }
  }
}

const SKIP_HTML_TAGS = new Set([
  'a',
  'code',
  'pre',
  'script',
  'style',
  'svg',
  'math',
  'button',
  'textarea',
  'input',
  'select',
  'option'
])

const SKIP_CLASS_RE = /\b(?:mermaid-block|katex|code-card|md-wikilink|md-autolink|mv-auto-toc)\b/i

/**
 * Safely wraps auto-matched vault note titles inside already-sanitized Markdown preview HTML
 * without ever mutating tags, links, code blocks, math, Mermaid diagrams, or explicit wiki-links.
 */
export function linkifyAutoNoteTitlesInHtml(
  html: string,
  matcher: CompiledAutoNoteLinkMatcher | null | undefined,
  maxLinks = 300
): string {
  if (!html || !matcher || matcher.count === 0) return html

  const parts: string[] = []
  const skipStack: string[] = []
  let remaining = maxLinks
  let cursor = 0
  const len = html.length

  while (cursor < len) {
    const lt = html.indexOf('<', cursor)
    const textEnd = lt === -1 ? len : lt

    if (textEnd > cursor) {
      const seg = html.slice(cursor, textEnd)
      if (skipStack.length === 0 && remaining > 0 && seg.trim().length >= MIN_TITLE_LENGTH) {
        const matches = matcher.findMatches(seg, Math.min(40, remaining))
        if (matches.length === 0) {
          parts.push(seg)
        } else {
          let last = 0
          for (const m of matches) {
            if (m.start > last) parts.push(seg.slice(last, m.start))
            const safeTitle = escapeHtmlAttr(m.title)
            parts.push(
              `<a href="#" class="md-autolink" data-wikilink="${safeTitle}" title="点击穿透到笔记：${safeTitle}">${seg.slice(m.start, m.end)}</a>`
            )
            last = m.end
            remaining--
          }
          if (last < seg.length) parts.push(seg.slice(last))
        }
      } else {
        parts.push(seg)
      }
    }

    if (lt === -1) break
    const gt = html.indexOf('>', lt + 1)
    if (gt === -1) {
      parts.push(html.slice(lt))
      break
    }

    const tagToken = html.slice(lt, gt + 1)
    parts.push(tagToken)
    cursor = gt + 1

    // Track skipped subtrees (links, code blocks, math, mermaid, explicit wikilinks, etc.)
    if (tagToken.startsWith('<!--') || tagToken.startsWith('<!')) continue
    const closeMatch = /^<\/\s*([a-zA-Z0-9-]+)/.exec(tagToken)
    if (closeMatch) {
      const tagName = closeMatch[1].toLowerCase()
      if (skipStack.length > 0 && skipStack[skipStack.length - 1] === tagName) {
        skipStack.pop()
      }
      continue
    }
    const openMatch = /^<\s*([a-zA-Z0-9-]+)/.exec(tagToken)
    if (!openMatch) continue
    const tagName = openMatch[1].toLowerCase()
    const isSelfClosing =
      tagToken.endsWith('/>') ||
      tagName === 'br' ||
      tagName === 'hr' ||
      tagName === 'img' ||
      tagName === 'input' ||
      tagName === 'col'
    if (isSelfClosing) continue

    if (skipStack.length > 0) {
      // Nested tag of same name keeps balanced stack depth
      if (skipStack[skipStack.length - 1] === tagName) {
        skipStack.push(tagName)
      }
    } else if (SKIP_HTML_TAGS.has(tagName) || SKIP_CLASS_RE.test(tagToken)) {
      skipStack.push(tagName)
    }
  }

  return parts.join('')
}
