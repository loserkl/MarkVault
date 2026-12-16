// 在线 Web / 本地 HTML 页内搜索的纯逻辑：多词解析、正则安全校验、选中文本预填、历史记录与摘录导出。
import type { WebToolFindMatchItem, WebToolFindOptions } from './workbenchTypes'

export const WEB_TOOL_FIND_MAX_MATCHES = 1500
export const WEB_TOOL_FIND_MAX_LIST_ITEMS = 300
export const WEB_TOOL_FIND_MAX_TERMS = 5
export const WEB_TOOL_FIND_MAX_QUERY_LENGTH = 500
export const WEB_TOOL_FIND_HISTORY_LIMIT = 8

export interface CompiledFindPattern {
  term: string
  termIndex: number
  source: string
  flags: string
}

export type CompiledWebToolFindPlan =
  | { ok: true; empty: true; patterns: []; canFallbackNative: false }
  | {
      ok: true
      empty: false
      patterns: CompiledFindPattern[]
      canFallbackNative: boolean
      nativeQuery: string
      matchCase: boolean
    }
  | { ok: false; error: string }

const NESTED_QUANTIFIER_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/

export function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function wrapWholeWordPattern(literalSource: string, rawTerm: string): string {
  const startsWithWord = /^[A-Za-z0-9_]/.test(rawTerm)
  const endsWithWord = /[A-Za-z0-9_]$/.test(rawTerm)
  const prefix = startsWithWord ? '(?<![A-Za-z0-9_])' : ''
  const suffix = endsWithWord ? '(?![A-Za-z0-9_])' : ''
  return `${prefix}${literalSource}${suffix}`
}

/**
 * Splits a multi-term search query by whitespace while preserving `"quoted phrases"`.
 * Deduplicates terms and caps to `WEB_TOOL_FIND_MAX_TERMS` so each gets a distinct color.
 */
export function parseMultiTermQuery(rawQuery: string, matchCase = false): string[] {
  const trimmed = rawQuery.trim()
  if (!trimmed) return []
  const tokens: string[] = []
  const seen = new Set<string>()
  const tokenRe = /"([^"]+)"|'([^']+)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = tokenRe.exec(trimmed)) !== null) {
    const token = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (!token) continue
    const dedupeKey = matchCase ? token : token.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    tokens.push(token)
    if (tokens.length >= WEB_TOOL_FIND_MAX_TERMS) break
  }
  return tokens
}

export function compileWebToolFindPlan(options: WebToolFindOptions): CompiledWebToolFindPlan {
  const rawQuery = typeof options.query === 'string' ? options.query : ''
  const matchCase = Boolean(options.matchCase)
  const wholeWord = Boolean(options.wholeWord)
  const useRegex = Boolean(options.useRegex)
  const multiTerm = Boolean(options.multiTerm) && !useRegex

  if (rawQuery.length > WEB_TOOL_FIND_MAX_QUERY_LENGTH) {
    return { ok: false, error: `搜索词过长（最多 ${WEB_TOOL_FIND_MAX_QUERY_LENGTH} 字）` }
  }

  if (rawQuery.trim().length === 0) {
    return { ok: true, empty: true, patterns: [], canFallbackNative: false }
  }

  const flags = matchCase ? 'g' : 'gi'

  if (useRegex) {
    if (NESTED_QUANTIFIER_RE.test(rawQuery)) {
      return { ok: false, error: '正则存在回溯风险，请简化嵌套量词' }
    }
    try {
      // Validate compilation up front before crossing into page isolated world.
      new RegExp(rawQuery, flags)
    } catch (error) {
      const detail = error instanceof Error ? error.message.replace(/^Invalid regular expression:\s*/i, '') : '语法无效'
      return { ok: false, error: `正则错误：${detail}` }
    }
    return {
      ok: true,
      empty: false,
      patterns: [{ term: rawQuery, termIndex: 0, source: rawQuery, flags }],
      canFallbackNative: false,
      nativeQuery: '',
      matchCase
    }
  }

  if (multiTerm) {
    const terms = parseMultiTermQuery(rawQuery, matchCase)
    if (terms.length === 0) {
      return { ok: true, empty: true, patterns: [], canFallbackNative: false }
    }
    const patterns: CompiledFindPattern[] = terms.map((term, termIndex) => {
      const escaped = escapeRegExpLiteral(term)
      const source = wholeWord ? wrapWholeWordPattern(escaped, term) : escaped
      return { term, termIndex, source, flags }
    })
    return {
      ok: true,
      empty: false,
      patterns,
      canFallbackNative: !wholeWord && terms.length === 1,
      nativeQuery: terms.length === 1 ? terms[0] : '',
      matchCase
    }
  }

  const escaped = escapeRegExpLiteral(rawQuery)
  const source = wholeWord ? wrapWholeWordPattern(escaped, rawQuery) : escaped
  return {
    ok: true,
    empty: false,
    patterns: [{ term: rawQuery, termIndex: 0, source, flags }],
    canFallbackNative: !wholeWord,
    nativeQuery: rawQuery,
    matchCase
  }
}

/**
 * Accepts short single-line webpage selections to auto-prefill the Find bar on Cmd/Ctrl+F.
 * Long or multi-line selections are intentionally ignored so the search box never overflows.
 */
export function normalizeSelectionForFind(rawSelection: string | null | undefined): string {
  if (typeof rawSelection !== 'string') return ''
  const trimmed = rawSelection.trim()
  if (!trimmed || trimmed.length > 120) return ''
  if (/[\r\n]/.test(trimmed)) return ''
  return trimmed
}

export function pushFindHistory(
  history: readonly string[],
  query: string,
  limit = WEB_TOOL_FIND_HISTORY_LIMIT
): string[] {
  const cleaned = query.trim()
  if (!cleaned) return [...history]
  const next = [cleaned, ...history.filter((item) => item !== cleaned)]
  return next.slice(0, Math.max(1, limit))
}

function normalizeExportLine(item: WebToolFindMatchItem): string {
  const base = (item.lineText || `${item.beforeText}${item.matchedText}${item.afterText}`)
    .replace(/\s+/g, ' ')
    .trim()
  return base
}

export function formatFindMatchesAsPlainText(items: readonly WebToolFindMatchItem[]): string {
  const lines: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const line = normalizeExportLine(item)
    if (!line) continue
    const key = `${item.heading ?? ''}\0${line}`
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(item.heading ? `[${item.heading}] ${line}` : line)
  }
  return lines.join('\n')
}

export function formatFindMatchesAsMarkdown(params: {
  pageTitle: string
  pageUrl: string
  query: string
  total: number
  items: readonly WebToolFindMatchItem[]
}): string {
  const safeTitle = (params.pageTitle || params.pageUrl || '网页').replace(/[\[\]]/g, '').trim()
  const safeUrl = (params.pageUrl || '').trim()
  const safeQuery = params.query.replace(/`/g, "'").trim()
  const header = `### 页内搜索摘录：\`${safeQuery}\`（共 ${params.total} 处命中）`
  const sourceLine = safeUrl
    ? `> 来源：[${safeTitle}](${safeUrl})`
    : `> 来源：${safeTitle}`

  const bullets: string[] = []
  const seen = new Set<string>()
  for (const item of params.items) {
    const line = normalizeExportLine(item)
    if (!line) continue
    const key = `${item.heading ?? ''}\0${line}`
    if (seen.has(key)) continue
    seen.add(key)
    const prefix = item.heading ? `**${item.heading.replace(/\*/g, '')}**：` : ''
    bullets.push(`- ${prefix}${line}`)
  }

  return [header, sourceLine, '', ...bullets].join('\n').trim() + '\n'
}
