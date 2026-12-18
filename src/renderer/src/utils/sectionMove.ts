import { extractHeadingsFromMarkdown, hasLineInsideAnyFence } from './markdownLight'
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
  const boundaries = endB < lines.length ? [startA, startB, endB] : [startA, startB]
  if (hasLineInsideAnyFence(lines, boundaries)) {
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
