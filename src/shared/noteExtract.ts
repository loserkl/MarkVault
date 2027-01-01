/**
 * Pure domain helpers for extracting a Markdown selection or heading section into
 * a linked child note (`[[Title]]`). Zero DOM/Electron dependencies.
 */

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/
const ATX_HEADING_RE = /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/

function cleanTitleText(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias || target)
    .replace(/[`*_~]/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|>\s+|#{1,6}\s+)+/, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Derives a unique, filesystem-safe note title from a preferred heading or the first
 * meaningful line of Markdown content, deduplicating against existing vault note titles.
 */
export function deriveExtractedNoteTitle(
  contentMd: string,
  preferredTitle?: string,
  existingTitles: ReadonlyArray<string> = [],
  maxLen = 48
): string {
  let base = cleanTitleText(preferredTitle ?? '')
  if (!base) {
    const lines = String(contentMd ?? '').split(/\r?\n/)
    for (const line of lines) {
      const candidate = cleanTitleText(line)
      if (candidate) {
        base = candidate
        break
      }
    }
  }
  if (!base) base = '拆分笔记'
  if (base.length > maxLen) {
    base = base.slice(0, maxLen).trim()
  }

  const taken = new Set(existingTitles.map((t) => t.trim().toLowerCase()).filter(Boolean))
  if (!taken.has(base.toLowerCase())) return base

  for (let suffix = 2; suffix < 500; suffix++) {
    const candidate = `${base} (${suffix})`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base} (${Date.now()})`
}

export interface ExtractedSectionRange {
  startLine: number
  /** Exclusive 0-based line index of section end. */
  endLine: number
  level: number
  title: string
  sectionMd: string
  /** Section Markdown with the redundant top heading line stripped (falls back to sectionMd if empty). */
  bodyMd: string
}

/**
 * Finds the exact 0-based line range [startLine, endLine) of the `headingIndex`-th ATX heading
 * (skipping headings inside fenced code blocks).
 */
export function extractSectionRangeFromMarkdown(
  markdown: string,
  headingIndex: number
): ExtractedSectionRange | null {
  if (!markdown || headingIndex < 0) return null
  const lines = markdown.split(/\r?\n/)
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let seen = 0

  let startLine = -1
  let targetLevel = 0
  let title = ''
  let endLine = lines.length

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
        const level = m[1].length
        if (startLine === -1) {
          if (seen === headingIndex) {
            startLine = i
            targetLevel = level
            title = m[2].trim()
          }
          seen += 1
        } else if (level <= targetLevel) {
          endLine = i
          break
        }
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

  if (startLine === -1) return null

  const sectionLines = lines.slice(startLine, endLine)
  const sectionMd = sectionLines.join('\n').trim()
  const bodyMd = sectionLines.slice(1).join('\n').trim() || sectionMd

  return {
    startLine,
    endLine,
    level: targetLevel,
    title,
    sectionMd,
    bodyMd
  }
}
