import type { TocHeading } from './markdownLight'

export type OutlineTaskState = 'none' | 'unchecked' | 'checked'

export interface OutlineTreeNode {
  heading: TocHeading
  index: number
  depth: number
  parentIndex: number | null
  hasChildren: boolean
  descendantCount: number
  taskState: OutlineTaskState
  displayText: string
}

function parseHeadingTask(raw: string): { taskState: OutlineTaskState; displayText: string } {
  const unchecked = /^(?:\[\s?\]|☐)\s+(.+)$/.exec(raw)
  if (unchecked) {
    return { taskState: 'unchecked', displayText: unchecked[1].trim() }
  }
  const checked = /^(?:\[[xX]\]|[☑✅])\s+(.+)$/.exec(raw)
  if (checked) {
    return { taskState: 'checked', displayText: checked[1].trim() }
  }
  return { taskState: 'none', displayText: raw }
}

/**
 * Converts a flat Markdown heading list into a normalized parent-child outline tree.
 * Guarantees contiguous depth levels (0, 1, 2, ...) even if headings skip levels (e.g. H1 -> H4).
 */
export function buildOutlineTree(headings: TocHeading[]): OutlineTreeNode[] {
  const nodes: OutlineTreeNode[] = []
  const stack: Array<{ level: number; index: number }> = []

  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i]
    while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
      stack.pop()
    }
    const parentIndex = stack.length > 0 ? stack[stack.length - 1].index : null
    const depth = stack.length
    const { taskState, displayText } = parseHeadingTask(heading.text)

    if (parentIndex !== null) {
      nodes[parentIndex].hasChildren = true
    }
    for (const anc of stack) {
      nodes[anc.index].descendantCount += 1
    }

    nodes.push({
      heading,
      index: i,
      depth,
      parentIndex,
      hasChildren: false,
      descendantCount: 0,
      taskState,
      displayText
    })
    stack.push({ level: heading.level, index: i })
  }

  return nodes
}

/**
 * Returns the ordered visible outline nodes taking manual folds and optional search filter into account.
 */
export function getVisibleOutlineNodes(
  nodes: OutlineTreeNode[],
  collapsedIndices: ReadonlySet<number>,
  query: string
): OutlineTreeNode[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  if (tokens.length > 0) {
    return nodes.filter((node) => {
      const hay = node.heading.text.toLowerCase()
      return tokens.every((tok) => hay.includes(tok))
    })
  }

  if (collapsedIndices.size === 0) return nodes

  const visible: OutlineTreeNode[] = []
  for (const node of nodes) {
    let hidden = false
    let cur = node.parentIndex
    while (cur !== null) {
      if (collapsedIndices.has(cur)) {
        hidden = true
        break
      }
      cur = nodes[cur]?.parentIndex ?? null
    }
    if (!hidden) visible.push(node)
  }
  return visible
}

/**
 * When the active heading sits inside a collapsed parent section, highlights the nearest visible
 * collapsed ancestor so reading position stays legible without overriding manual folds.
 */
export function resolveVisibleActiveIndex(
  nodes: OutlineTreeNode[],
  activeIndex: number,
  collapsedIndices: ReadonlySet<number>
): number {
  if (activeIndex < 0 || activeIndex >= nodes.length) return -1
  if (collapsedIndices.size === 0) return activeIndex

  let resolved = activeIndex
  let cur = nodes[activeIndex].parentIndex
  while (cur !== null) {
    if (collapsedIndices.has(cur)) {
      resolved = cur
    }
    cur = nodes[cur]?.parentIndex ?? null
  }
  return resolved
}
