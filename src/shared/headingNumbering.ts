/**
 * Pure hierarchical Markdown heading numbering & stripping engine.
 * Zero DOM/Electron dependencies — shared across Rich (ProseMirror), Split (CodeMirror), and Vitest.
 */

export type HeadingNumberingMode = 'apply' | 'strip'

// Matches hierarchical decimal prefixes ("1.1 ", "1.1. ", "2.3.1、") or 1–3 digit
// single-level prefixes with explicit dot/enumeration comma ("1. ", "12. ", "1、").
// Deliberately avoids matching years ("2026 规划", "2026年"), dates ("2026-01-01"),
// percentages ("100%"), or multipliers ("2x").
const HEADING_NUMBER_PREFIX_RE = /^(?:\d+(?:\.\d+)+\.?(?:\s+|、)|\d{1,3}(?:\.|、)\s*)/

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/
const ATX_HEADING_RE = /^([ \t]{0,3})(#{1,6})([ \t]+)(.+?)([ \t]+#+[ \t]*)?$/

export interface StrippedHeadingPrefix {
  prefixLength: number
  stripped: string
}

export function stripHeadingNumberPrefix(text: string): StrippedHeadingPrefix {
  if (!text) return { prefixLength: 0, stripped: '' }
  const match = HEADING_NUMBER_PREFIX_RE.exec(text)
  if (!match) return { prefixLength: 0, stripped: text }
  const remainder = text.slice(match[0].length)
  // Guard against wiping a heading whose entire text happens to look like a number prefix
  if (!remainder.trim()) {
    return { prefixLength: 0, stripped: text }
  }
  return { prefixLength: match[0].length, stripped: remainder }
}

export function hasAnyNumberedHeading(headings: ReadonlyArray<{ text: string }>): boolean {
  return headings.some((h) => stripHeadingNumberPrefix(h.text).prefixLength > 0)
}

/**
 * Computes hierarchical prefixes normalized to the shallowest heading level in the document:
 * - Depth 0 (top level): "1. ", "2. ", ...
 * - Depth >= 1: "1.1 ", "1.2 ", "1.2.1 ", ...
 * Skipped intermediate levels (e.g. H2 -> H4) initialize missing ancestors to 1 instead of 0.
 */
export function computeHeadingPrefixes(levels: readonly number[]): string[] {
  if (levels.length === 0) return []
  const clamped = levels.map((lv) => Math.max(1, Math.min(6, Math.round(lv || 1))))
  const minLevel = Math.min(...clamped)
  const counters = [0, 0, 0, 0, 0, 0]

  return clamped.map((lv) => {
    const depth = Math.max(0, Math.min(5, lv - minLevel))
    for (let i = 0; i < depth; i++) {
      if (counters[i] === 0) counters[i] = 1
    }
    counters[depth] += 1
    for (let i = depth + 1; i < counters.length; i++) {
      counters[i] = 0
    }
    if (depth === 0) return `${counters[0]}. `
    return `${counters.slice(0, depth + 1).join('.')} `
  })
}

export function transformMarkdownHeadingNumbering(
  markdown: string,
  mode: HeadingNumberingMode
): { markdown: string; changed: number } {
  if (!markdown) return { markdown, changed: 0 }
  const lineBreak = markdown.includes('\r\n') ? '\r\n' : '\n'
  const lines = markdown.split(/\r?\n/)

  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  const headingLines: Array<{
    lineIdx: number
    indent: string
    hashes: string
    space: string
    body: string
    trailing: string
    level: number
  }> = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!inFence) {
      const open = FENCE_OPEN_RE.exec(line)
      if (open) {
        inFence = true
        fenceChar = open[1][0]
        fenceLen = open[1].length
        continue
      }
      const m = ATX_HEADING_RE.exec(line)
      if (m) {
        headingLines.push({
          lineIdx: i,
          indent: m[1],
          hashes: m[2],
          space: m[3],
          body: m[4],
          trailing: m[5] ?? '',
          level: m[2].length
        })
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`)
      if (closeRe.test(line)) {
        inFence = false
        fenceChar = ''
        fenceLen = 0
      }
    }
  }

  if (headingLines.length === 0) return { markdown, changed: 0 }

  const prefixes =
    mode === 'apply' ? computeHeadingPrefixes(headingLines.map((h) => h.level)) : null
  let changed = 0

  for (let i = 0; i < headingLines.length; i++) {
    const h = headingLines[i]
    const { stripped } = stripHeadingNumberPrefix(h.body)
    const nextBody = mode === 'apply' ? `${prefixes![i]}${stripped}` : stripped
    if (nextBody !== h.body) {
      lines[h.lineIdx] = `${h.indent}${h.hashes}${h.space}${nextBody}${h.trailing}`
      changed += 1
    }
  }

  if (changed === 0) return { markdown, changed: 0 }
  return { markdown: lines.join(lineBreak), changed }
}
