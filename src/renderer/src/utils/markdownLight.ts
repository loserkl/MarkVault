export const AUTO_TOC_START = '<!-- mv-toc:start -->'
export const AUTO_TOC_END = '<!-- mv-toc:end -->'

export interface TocHeading {
  level: number
  text: string
  id: string
  slug?: string
  line: number
}

export interface AutoTocBlockRange {
  startLine: number
  endLine: number
  startOffset: number
  endOffset: number
}

interface FenceState {
  marker: '`' | '~'
  length: number
}

function updateFenceState(
  line: string,
  current: FenceState | null
): { fence: FenceState | null; isFenceLine: boolean } {
  if (!current) {
    const openMatch = /^\s*(`{3,}|~{3,})/.exec(line)
    if (!openMatch) return { fence: null, isFenceLine: false }
    const seq = openMatch[1]
    const marker = seq[0] as '`' | '~'
    if (marker === '`' && line.slice(openMatch[0].length).includes('`')) {
      return { fence: null, isFenceLine: false }
    }
    return { fence: { marker, length: seq.length }, isFenceLine: true }
  }

  const closeMatch = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
  if (closeMatch && closeMatch[1][0] === current.marker && closeMatch[1].length >= current.length) {
    return { fence: null, isFenceLine: true }
  }
  return { fence: current, isFenceLine: false }
}

/**
 * Deterministic heading slug shared between Markdown preview anchors, TOC generator,
 * and Rich editor in-page navigation. Supports Chinese, English, digits, and punctuation.
 */
export function slugifyHeadingText(raw: string): string {
  const normalized = raw
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized || 'section'
}

export interface HeadingSlugGenerator {
  next: (text: string) => string
}

/**
 * Produces unique, collision-free heading slugs across a single document.
 * Duplicate headings receive `-2`, `-3`, ... suffixes without colliding with existing slugs.
 */
export function createHeadingSlugGenerator(): HeadingSlugGenerator {
  const used = new Set<string>()
  const counts = new Map<string, number>()

  return {
    next(text: string): string {
      const base = slugifyHeadingText(text)
      if (!used.has(base)) {
        used.add(base)
        counts.set(base, 1)
        return base
      }
      let n = (counts.get(base) || 1) + 1
      while (used.has(`${base}-${n}`)) {
        n++
      }
      counts.set(base, n)
      const slug = `${base}-${n}`
      used.add(slug)
      return slug
    }
  }
}

/**
 * Finds all matched `<!-- mv-toc:start --> ... <!-- mv-toc:end -->` auto-generated TOC ranges
 * outside fenced code blocks and `$$` display math blocks.
 */
export function findAutoTocBlocks(markdown: string): AutoTocBlockRange[] {
  if (!markdown || !markdown.includes(AUTO_TOC_START)) return []
  const lines = markdown.split('\n')
  const ranges: AutoTocBlockRange[] = []
  let inFence: FenceState | null = null
  let inMath = false
  let openStartLine = -1
  let openStartOffset = 0
  let offset = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const lineEndOffset = offset + line.length
    const fenceUpdate = updateFenceState(line, inFence)
    inFence = fenceUpdate.fence
    if (!fenceUpdate.isFenceLine && !inFence) {
      const trimmed = line.trim()
      if (trimmed.startsWith('$$')) {
        if (!(trimmed.length > 4 && trimmed.endsWith('$$'))) {
          inMath = !inMath
        }
      } else if (!inMath) {
        if (openStartLine < 0 && trimmed === AUTO_TOC_START) {
          openStartLine = i
          openStartOffset = offset
        } else if (openStartLine >= 0 && trimmed === AUTO_TOC_END) {
          ranges.push({
            startLine: openStartLine,
            endLine: i,
            startOffset: openStartOffset,
            endOffset: lineEndOffset
          })
          openStartLine = -1
        }
      }
    }
    offset = lineEndOffset + 1
  }

  return ranges
}

export function findAutoTocBlockAtOffset(
  markdown: string,
  cursorOffset: number
): AutoTocBlockRange | null {
  const blocks = findAutoTocBlocks(markdown)
  for (const block of blocks) {
    if (cursorOffset >= block.startOffset && cursorOffset <= block.endOffset) {
      return block
    }
  }
  return null
}

function isLineInRanges(line: number, ranges: readonly AutoTocBlockRange[]): boolean {
  for (let i = 0; i < ranges.length; i++) {
    if (line >= ranges[i].startLine && line <= ranges[i].endLine) {
      return true
    }
  }
  return false
}

/**
 * Lightweight zero-dependency heading extractor for WYSIWYG edit mode OutlinePanel & TOC.
 * Skips fenced code blocks, display math blocks, and auto-generated TOC blocks in O(n).
 */
export function extractHeadingsFromMarkdown(markdown: string): TocHeading[] {
  if (!markdown) return []
  const headings: TocHeading[] = []
  const tocBlocks = findAutoTocBlocks(markdown)
  const slugGen = createHeadingSlugGenerator()
  const lines = markdown.split('\n')
  let inFence: FenceState | null = null
  let inMath = false
  let counter = 0

  for (let i = 0; i < lines.length; i++) {
    if (tocBlocks.length > 0 && isLineInRanges(i, tocBlocks)) continue
    const line = lines[i]
    const fenceUpdate = updateFenceState(line, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine || inFence) continue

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
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_all, target: string, alias?: string) => alias || target)
        .replace(/[*_`~==]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      if (text) {
        headings.push({
          level: m[1].length,
          text,
          id: `heading-${counter++}`,
          slug: slugGen.next(text),
          line: i
        })
      }
    }
  }
  return headings
}

/**
 * Extract the exact raw body of a fenced code block starting at 0-based `sourceLine`
 * without allocating a full-document lines array (handles 100,000+ line mega-blocks in O(N)).
 */
export function extractFencedCodeAtSourceLine(markdown: string, sourceLine: number): string | null {
  if (!markdown || sourceLine < 0) return null
  const len = markdown.length
  let lineNo = 0
  let pos = 0

  while (lineNo < sourceLine && pos < len) {
    const nl = markdown.indexOf('\n', pos)
    if (nl === -1) return null
    pos = nl + 1
    lineNo++
  }
  if (lineNo !== sourceLine || pos >= len) return null

  const openEndRaw = markdown.indexOf('\n', pos)
  const openEnd = openEndRaw === -1 ? len : openEndRaw
  const openLine =
    openEnd > pos && markdown.charCodeAt(openEnd - 1) === 13
      ? markdown.slice(pos, openEnd - 1)
      : markdown.slice(pos, openEnd)
  const openMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(openLine)
  if (!openMatch) return null
  const fenceChar = openMatch[1][0]
  const fenceLen = openMatch[1].length
  if (fenceChar === '`' && openMatch[2].includes('`')) return null

  if (openEndRaw === -1) return ''
  const bodyStart = openEndRaw + 1
  let scan = bodyStart

  while (scan < len) {
    const nl = markdown.indexOf('\n', scan)
    const lineEnd = nl === -1 ? len : nl
    const rawLine =
      lineEnd > scan && markdown.charCodeAt(lineEnd - 1) === 13
        ? markdown.slice(scan, lineEnd - 1)
        : markdown.slice(scan, lineEnd)
    const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rawLine)
    if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
      const body = markdown.slice(bodyStart, scan)
      return body.replace(/\r\n?/g, '\n')
    }
    if (nl === -1) break
    scan = nl + 1
  }

  return markdown.slice(bodyStart).replace(/\r\n?/g, '\n')
}

/**
 * Toggle the N-th Markdown task list checkbox (- [ ] <-> - [x]) safely outside fenced code blocks.
 */
export function toggleTaskCheckboxInMarkdown(md: string, targetIndex: number): string {
  if (targetIndex < 0) return md
  const lines = md.split('\n')
  let inFence: FenceState | null = null
  let currentIdx = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceUpdate = updateFenceState(line, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine || inFence) continue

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
