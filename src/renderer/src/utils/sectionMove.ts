import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import {
  createHeadingSlugGenerator,
  extractHeadingsFromMarkdown,
  type TocHeading
} from './markdownLight'
import { buildOutlineTree, type OutlineTreeNode } from './outline'

export type SectionMoveDirection = 'up' | 'down'

export interface SectionMoveAvailability {
  canMoveUp: boolean
  canMoveDown: boolean
  prevSiblingIndex: number | null
  nextSiblingIndex: number | null
}

/**
 * Computes adjacent sibling swap availability for every heading in an outline tree.
 * Strictly follows `buildOutlineTree`'s parent-child hierarchy so a heading only swaps
 * with its immediately adjacent sibling sharing the same parent.
 */
export function computeSectionMoveAvailability(
  nodes: readonly OutlineTreeNode[]
): SectionMoveAvailability[] {
  const siblingsByParent = new Map<number | null, number[]>()
  for (const node of nodes) {
    let list = siblingsByParent.get(node.parentIndex)
    if (!list) {
      list = []
      siblingsByParent.set(node.parentIndex, list)
    }
    list.push(node.index)
  }

  const result: SectionMoveAvailability[] = nodes.map(() => ({
    canMoveUp: false,
    canMoveDown: false,
    prevSiblingIndex: null,
    nextSiblingIndex: null
  }))

  for (const siblings of siblingsByParent.values()) {
    for (let i = 0; i < siblings.length; i++) {
      const idx = siblings[i]
      const prev = i > 0 ? siblings[i - 1] : null
      const next = i + 1 < siblings.length ? siblings[i + 1] : null
      result[idx] = {
        canMoveUp: prev !== null,
        canMoveDown: next !== null,
        prevSiblingIndex: prev,
        nextSiblingIndex: next
      }
    }
  }

  return result
}

function splitTrailingEmptyLines(lines: string[]): { content: string[]; trailing: string[] } {
  let end = lines.length
  while (end > 0 && lines[end - 1].trim() === '') {
    end--
  }
  return {
    content: lines.slice(0, end),
    trailing: lines.slice(end)
  }
}

export type MarkdownSectionMoveResult =
  | {
      changed: true
      markdown: string
      movedHeadingIndex: number
      movedHeadingLine: number
      /** 0-based inclusive start line of swapped span */
      startLine: number
      /** 0-based exclusive end line of swapped span */
      endLine: number
      /** Replacement text for lines [startLine, endLine) */
      replacementLines: string[]
    }
  | { changed: false }

/**
 * Swaps an entire Markdown section (heading + body + tables + subheadings) with its
 * immediately adjacent sibling section under the same outline parent.
 * Skips fake `#` headings inside fenced code blocks and `$$` math blocks.
 */
export function moveMarkdownSection(
  markdown: string,
  headingIndex: number,
  direction: SectionMoveDirection
): MarkdownSectionMoveResult {
  const headings = extractHeadingsFromMarkdown(markdown)
  if (headingIndex < 0 || headingIndex >= headings.length) {
    return { changed: false }
  }

  const nodes = buildOutlineTree(headings)
  const availability = computeSectionMoveAvailability(nodes)
  const info = availability[headingIndex]
  const siblingIndex = direction === 'up' ? info.prevSiblingIndex : info.nextSiblingIndex
  if (siblingIndex === null) {
    return { changed: false }
  }

  const firstIdx = direction === 'up' ? siblingIndex : headingIndex
  const secondIdx = direction === 'up' ? headingIndex : siblingIndex

  const lines = markdown.split('\n')
  const startA = headings[firstIdx].line
  const startB = headings[secondIdx].line
  const lastDescOfB = secondIdx + nodes[secondIdx].descendantCount
  const endB = lastDescOfB + 1 < headings.length ? headings[lastDescOfB + 1].line : lines.length

  if (startA < 0 || startB <= startA || endB <= startB || endB > lines.length) {
    return { changed: false }
  }

  const rawA = lines.slice(startA, startB)
  const rawB = lines.slice(startB, endB)
  const { content: contentA, trailing: sepAB } = splitTrailingEmptyLines(rawA)
  const { content: contentB, trailing: trailAfterB } = splitTrailingEmptyLines(rawB)

  const replacementLines = [...contentB, ...sepAB, ...contentA, ...trailAfterB]
  const nextLines = [...lines.slice(0, startA), ...replacementLines, ...lines.slice(endB)]

  const movedHeadingIndex =
    direction === 'up' ? firstIdx : firstIdx + nodes[secondIdx].descendantCount + 1
  const movedHeadingLine =
    direction === 'up' ? startA : startA + contentB.length + sepAB.length

  return {
    changed: true,
    markdown: nextLines.join('\n'),
    movedHeadingIndex,
    movedHeadingLine,
    startLine: startA,
    endLine: endB,
    replacementLines
  }
}

export function collectProseMirrorHeadings(doc: PMNode): {
  headings: TocHeading[]
  positions: number[]
} {
  const headings: TocHeading[] = []
  const positions: number[] = []
  const slugGen = createHeadingSlugGenerator()
  let idx = 0
  doc.descendants((node, pos) => {
    if (node.type.name === 'autoTocBlock') {
      return false
    }
    if (node.type.name === 'heading') {
      const text = node.textContent.replace(/\s+/g, ' ').trim()
      if (text) {
        const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1))
        headings.push({
          id: `heading-${idx}`,
          slug: slugGen.next(text),
          level,
          text,
          line: idx
        })
        positions.push(pos)
        idx++
      }
      return false
    }
    if (node.isTextblock) return false
    return true
  })
  return { headings, positions }
}

function isTopLevelNodePosition(doc: PMNode, pos: number): boolean {
  if (pos < 0 || pos >= doc.content.size) return false
  const $inside = doc.resolve(pos + 1)
  return $inside.depth === 1 && $inside.before(1) === pos
}

function resolveTopLevelBoundaryBefore(doc: PMNode, pos: number): number {
  if (pos <= 0) return 0
  if (pos >= doc.content.size) return doc.content.size
  const $inside = doc.resolve(Math.min(pos + 1, doc.content.size))
  return $inside.depth >= 1 ? $inside.before(1) : pos
}

export interface ProseMirrorSectionMoveResult {
  tr: Transaction
  movedHeadingIndex: number
  movedHeadingPos: number
}

/**
 * Builds a single atomic, undoable ProseMirror transaction that swaps two adjacent
 * top-level sibling sections (including all paragraphs, lists, tables, code blocks,
 * and nested subheadings) and moves the text selection to the moved heading.
 */
export function createProseMirrorSectionMoveTransaction(
  state: EditorState,
  headingIndex: number,
  direction: SectionMoveDirection
): ProseMirrorSectionMoveResult | null {
  const { doc } = state
  const { headings, positions } = collectProseMirrorHeadings(doc)
  if (headingIndex < 0 || headingIndex >= headings.length) return null

  const nodes = buildOutlineTree(headings)
  const availability = computeSectionMoveAvailability(nodes)
  const info = availability[headingIndex]
  const siblingIndex = direction === 'up' ? info.prevSiblingIndex : info.nextSiblingIndex
  if (siblingIndex === null) return null

  const firstIdx = direction === 'up' ? siblingIndex : headingIndex
  const secondIdx = direction === 'up' ? headingIndex : siblingIndex

  const startPosA = positions[firstIdx]
  const startPosB = positions[secondIdx]
  if (!isTopLevelNodePosition(doc, startPosA) || !isTopLevelNodePosition(doc, startPosB)) {
    return null
  }

  const lastDescOfB = secondIdx + nodes[secondIdx].descendantCount
  let endPosB =
    lastDescOfB + 1 < headings.length
      ? resolveTopLevelBoundaryBefore(doc, positions[lastDescOfB + 1])
      : doc.content.size

  // Keep TrailingNode's synthetic empty trailing paragraph anchored at document end
  // rather than moving it in between swapped sections when moving the last section up.
  if (
    endPosB === doc.content.size &&
    doc.lastChild &&
    doc.lastChild.type.name === 'paragraph' &&
    doc.lastChild.content.size === 0
  ) {
    const candidateEnd = doc.content.size - doc.lastChild.nodeSize
    if (candidateEnd > startPosB) {
      endPosB = candidateEnd
    }
  }

  if (startPosB <= startPosA || endPosB <= startPosB) return null

  const fragA = doc.content.cut(startPosA, startPosB)
  const fragB = doc.content.cut(startPosB, endPosB)
  const swapped = fragB.append(fragA)

  const tr = state.tr.replaceWith(startPosA, endPosB, swapped)
  const movedHeadingPos = direction === 'up' ? startPosA : startPosA + fragB.size
  const movedHeadingIndex =
    direction === 'up' ? firstIdx : firstIdx + nodes[secondIdx].descendantCount + 1

  const targetAnchor = Math.min(movedHeadingPos + 1, tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetAnchor)))
  return { tr, movedHeadingIndex, movedHeadingPos }
}
