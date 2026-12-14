import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { createHeadingSlugGenerator, type TocHeading } from './markdownLight'
import { buildOutlineTree } from './outline'
import { computeSectionMoveAvailability, type SectionMoveDirection } from './sectionMove'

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
