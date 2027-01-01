/**
 * Pure text search & regex replacement engine for in-note Find & Replace.
 * Zero DOM/ProseMirror dependencies — shared between FindHighlightExtension,
 * RichMarkdownEditor replace handlers, and Vitest.
 */

export const MAX_FIND_REGEX_LENGTH = 500
const WORD_CHAR_RE = /[A-Za-z0-9_]/

export interface CompiledFindRegex {
  regex: RegExp | null
  error: string | null
}

export function compileFindRegex(query: string, caseSensitive: boolean): CompiledFindRegex {
  if (!query) return { regex: null, error: null }
  if (query.length > MAX_FIND_REGEX_LENGTH) {
    return { regex: null, error: `正则表达式过长（最多 ${MAX_FIND_REGEX_LENGTH} 字符）` }
  }
  try {
    const flags = caseSensitive ? 'g' : 'gi'
    return { regex: new RegExp(query, flags), error: null }
  } catch (err) {
    const detail = err instanceof Error ? err.message : '语法错误'
    return { regex: null, error: `正则表达式语法有误：${detail}` }
  }
}

export interface TextMatchRange {
  start: number
  end: number
}

export function findMatchesInTextNode(
  raw: string,
  opts: {
    query: string
    caseSensitive: boolean
    wholeWord: boolean
    useRegex: boolean
    compiledRegex?: RegExp | null
    maxRemaining: number
    deadlineMs?: number
  }
): { ranges: TextMatchRange[]; truncated: boolean } {
  const { query, caseSensitive, wholeWord, useRegex, maxRemaining, deadlineMs } = opts
  const ranges: TextMatchRange[] = []
  if (!raw || maxRemaining <= 0) return { ranges, truncated: false }

  if (!useRegex) {
    const needle = caseSensitive ? query : query.toLowerCase()
    const hay = caseSensitive ? raw : raw.toLowerCase()
    let idx = hay.indexOf(needle)
    while (idx !== -1) {
      if (ranges.length >= maxRemaining) {
        return { ranges, truncated: true }
      }
      const endIdx = idx + needle.length
      const beforeOk = !wholeWord || idx === 0 || !WORD_CHAR_RE.test(raw[idx - 1])
      const afterOk = !wholeWord || endIdx >= raw.length || !WORD_CHAR_RE.test(raw[endIdx])
      if (beforeOk && afterOk) {
        ranges.push({ start: idx, end: endIdx })
        idx = hay.indexOf(needle, idx + Math.max(1, needle.length))
      } else {
        idx = hay.indexOf(needle, idx + 1)
      }
    }
    return { ranges, truncated: false }
  }

  const re = opts.compiledRegex
  if (!re) return { ranges, truncated: false }
  re.lastIndex = 0

  let steps = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    steps += 1
    if (deadlineMs !== undefined && (steps & 63) === 0 && performance.now() > deadlineMs) {
      return { ranges, truncated: true }
    }
    const matchedText = match[0]
    if (matchedText.length === 0) {
      // Advance past zero-length matches (e.g. ^, $, a*) so exec() never stalls
      re.lastIndex = match.index + 1
      if (re.lastIndex > raw.length) break
      continue
    }
    const startIdx = match.index
    const endIdx = startIdx + matchedText.length
    const beforeOk = !wholeWord || startIdx === 0 || !WORD_CHAR_RE.test(raw[startIdx - 1])
    const afterOk = !wholeWord || endIdx >= raw.length || !WORD_CHAR_RE.test(raw[endIdx])
    if (beforeOk && afterOk) {
      if (ranges.length >= maxRemaining) {
        return { ranges, truncated: true }
      }
      ranges.push({ start: startIdx, end: endIdx })
    }
  }
  return { ranges, truncated: false }
}

/**
 * Creates a reusable replacer function compiled once per replace / replace-all action.
 * Expands JS capture-group replacement templates ($1, $2, $&, $$) when regex mode is enabled;
 * returns `replaceTemplate` verbatim in plain-text mode.
 */
export function createFindReplacer(
  query: string,
  replaceTemplate: string,
  useRegex: boolean,
  caseSensitive: boolean
): (matchedText: string) => string {
  if (!useRegex || !query) return () => replaceTemplate
  const compiled = compileFindRegex(query, caseSensitive)
  if (!compiled.regex) return () => replaceTemplate
  const singleRe = new RegExp(compiled.regex.source, caseSensitive ? '' : 'i')
  return (matchedText: string) => matchedText.replace(singleRe, replaceTemplate)
}

export function resolveFindReplacement(
  matchedText: string,
  replaceTemplate: string,
  useRegex: boolean,
  caseSensitive: boolean,
  query: string
): string {
  return createFindReplacer(query, replaceTemplate, useRegex, caseSensitive)(matchedText)
}
