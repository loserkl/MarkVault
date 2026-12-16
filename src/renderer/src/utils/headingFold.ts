/**
 * Pure, allocation-minimal helpers for heading section folding across
 * WYSIWYG (ProseMirror), Read/Preview DOM, and Split Source (CodeMirror).
 */
import type { LineReadableDoc } from './editorSmartInput'
import { isDocPosInsideCodeFence } from './editorSmartInput'

export interface FoldBlockDescriptor {
  /** Heading level (1–6), or null for non-heading top-level blocks. */
  readonly level: number | null
}

export interface ComputedFoldResult {
  readonly hiddenIndices: Set<number>
  readonly hiddenCountByHeading: Map<number, number>
}

/**
 * Returns the exclusive end block index of the section belonging to `headingIndex`.
 * A section continues until the next heading whose level is `<= headingLevel` (or doc end).
 */
export function findHeadingSectionEndIndex(
  blocks: ReadonlyArray<FoldBlockDescriptor>,
  headingIndex: number
): number {
  if (headingIndex < 0 || headingIndex >= blocks.length) return Math.max(0, headingIndex + 1)
  const headingLevel = blocks[headingIndex].level
  if (headingLevel === null) return headingIndex + 1

  let end = headingIndex + 1
  while (end < blocks.length) {
    const lvl = blocks[end].level
    if (lvl !== null && lvl <= headingLevel) break
    end++
  }
  return end
}

/**
 * Computes hidden block indices and per-heading folded counts for a set of folded headings.
 * Supports nested folds cleanly: unfolding an outer heading preserves inner folded headings.
 */
export function computeFoldedBlocks(
  blocks: ReadonlyArray<FoldBlockDescriptor>,
  foldedHeadingIndices: ReadonlySet<number>
): ComputedFoldResult {
  const hiddenIndices = new Set<number>()
  const hiddenCountByHeading = new Map<number, number>()
  if (foldedHeadingIndices.size === 0 || blocks.length === 0) {
    return { hiddenIndices, hiddenCountByHeading }
  }

  for (const hIdx of foldedHeadingIndices) {
    if (hIdx < 0 || hIdx >= blocks.length) continue
    if (blocks[hIdx].level === null) continue
    const endIdx = findHeadingSectionEndIndex(blocks, hIdx)
    const count = endIdx - hIdx - 1
    if (count <= 0) continue
    hiddenCountByHeading.set(hIdx, count)
    for (let i = hIdx + 1; i < endIdx; i++) {
      hiddenIndices.add(i)
    }
  }

  return { hiddenIndices, hiddenCountByHeading }
}

interface DocHeadingIndex {
  /** Heading entries outside fenced code blocks, sorted by 1-based line number. */
  headings: Array<{ line: number; level: number }>
  /** Quick O(1) lookup from 1-based heading line -> index in `headings`. */
  lineToIdx: Map<number, number>
}

const docHeadingIndexCache = new WeakMap<LineReadableDoc, DocHeadingIndex>()

function getOrBuildDocHeadingIndex(doc: LineReadableDoc): DocHeadingIndex {
  const cached = docHeadingIndexCache.get(doc)
  if (cached) return cached

  const headings: Array<{ line: number; level: number }> = []
  const lineToIdx = new Map<number, number>()
  let openFenceChar = ''
  let openFenceLen = 0

  for (let i = 1; i <= doc.lines; i++) {
    const text = doc.line(i).text
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(text)
    if (fenceMatch) {
      const fence = fenceMatch[1]
      const ch = fence[0]
      if (!openFenceChar) {
        if (!(ch === '`' && fenceMatch[2].includes('`'))) {
          openFenceChar = ch
          openFenceLen = fence.length
        }
      } else if (ch === openFenceChar && fence.length >= openFenceLen && fenceMatch[2].trim() === '') {
        openFenceChar = ''
        openFenceLen = 0
      }
      continue
    }
    if (openFenceChar) continue
    const headingMatch = /^\s{0,3}(#{1,6})(?:\s|$)/.exec(text)
    if (headingMatch) {
      lineToIdx.set(i, headings.length)
      headings.push({ line: i, level: headingMatch[1].length })
    }
  }

  const index: DocHeadingIndex = { headings, lineToIdx }
  docHeadingIndexCache.set(doc, index)
  return index
}

/**
 * Finds the CodeMirror fold range `{ from, to }` for an ATX Markdown heading line
 * (1-based `lineNumber`), ignoring `#` lines inside fenced code blocks and trimming
 * trailing blank lines before the next sibling/parent heading.
 * Uses a WeakMap-cached single-pass index on large docs so scrolling 10,000-line notes is O(1)/O(H).
 */
export function findMarkdownHeadingFoldRange(
  doc: LineReadableDoc,
  lineNumber: number
): { from: number; to: number } | null {
  if (lineNumber < 1 || lineNumber >= doc.lines) return null
  const headerLine = doc.line(lineNumber)
  const match = /^\s{0,3}(#{1,6})(?:\s|$)/.exec(headerLine.text)
  if (!match) return null

  const level = match[1].length
  let endLineNum = doc.lines

  if (doc.lines > 300 && typeof doc === 'object' && doc !== null) {
    const idx = getOrBuildDocHeadingIndex(doc)
    const hIdx = idx.lineToIdx.get(lineNumber)
    if (hIdx === undefined) return null
    for (let k = hIdx + 1; k < idx.headings.length; k++) {
      if (idx.headings[k].level <= level) {
        endLineNum = idx.headings[k].line - 1
        break
      }
    }
  } else {
    if (isDocPosInsideCodeFence(doc, headerLine.from)) return null
    let openFenceChar = ''
    let openFenceLen = 0

    for (let i = lineNumber + 1; i <= doc.lines; i++) {
      const text = doc.line(i).text
      const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(text)
      if (fenceMatch) {
        const fence = fenceMatch[1]
        const ch = fence[0]
        if (!openFenceChar) {
          if (!(ch === '`' && fenceMatch[2].includes('`'))) {
            openFenceChar = ch
            openFenceLen = fence.length
          }
        } else if (ch === openFenceChar && fence.length >= openFenceLen && fenceMatch[2].trim() === '') {
          openFenceChar = ''
          openFenceLen = 0
        }
        continue
      }
      if (openFenceChar) continue
      const nextHeading = /^\s{0,3}(#{1,6})(?:\s|$)/.exec(text)
      if (nextHeading && nextHeading[1].length <= level) {
        endLineNum = i - 1
        break
      }
    }
  }

  // Trim trailing blank lines so spacing before the next heading remains visible
  while (endLineNum > lineNumber && doc.line(endLineNum).text.trim() === '') {
    endLineNum--
  }
  if (endLineNum <= lineNumber) return null

  const endLine = doc.line(endLineNum)
  return { from: headerLine.to, to: endLine.to }
}
