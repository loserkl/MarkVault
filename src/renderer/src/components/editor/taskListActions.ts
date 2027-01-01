import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'

/**
 * Normalizes selected note text or a block's plain text into a clean reminder draft title:
 * collapses newlines/whitespace, strips leading Markdown markers, and caps length cleanly.
 */
export function sanitizeReminderPrefillTitle(rawText: string, maxLen = 120): string {
  const collapsed = String(rawText ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!collapsed) return ''
  const cleaned = collapsed
    .replace(/^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|>\s+|#{1,6}\s+|\d+[.)、]\s*)+/, '')
    .trim()
  const finalTitle = cleaned || collapsed
  return finalTitle.length > maxLen ? `${finalTitle.slice(0, maxLen - 1).trimEnd()}…` : finalTitle
}

export function findEnclosingTaskList(
  doc: PMNode,
  blockPos: number,
  blockNode: PMNode
): { pos: number; node: PMNode } | null {
  if (blockNode.type.name === 'taskList') {
    return { pos: blockPos, node: blockNode }
  }
  if (blockNode.type.name !== 'taskItem') return null
  if (blockPos < 0 || blockPos > doc.content.size) return null
  try {
    const $pos = doc.resolve(blockPos)
    for (let depth = $pos.depth; depth >= 1; depth--) {
      const ancestor = $pos.node(depth)
      if (ancestor.type.name === 'taskList') {
        return { pos: $pos.before(depth), node: ancestor }
      }
    }
  } catch {
    return null
  }
  return null
}

export function countTaskListStats(taskListNode: PMNode): {
  total: number
  checked: number
  unchecked: number
  hasUnorderedCompleted: boolean
} {
  let total = 0
  let checked = 0
  let seenChecked = false
  let hasUnorderedCompleted = false
  taskListNode.forEach((child) => {
    if (child.type.name !== 'taskItem') return
    total += 1
    if (child.attrs.checked) {
      checked += 1
      seenChecked = true
    } else if (seenChecked) {
      hasUnorderedCompleted = true
    }
  })
  return {
    total,
    checked,
    unchecked: total - checked,
    hasUnorderedCompleted
  }
}

/**
 * Moves checked direct `taskItem` children to the bottom of `taskListNode` while preserving
 * relative order within both unchecked and checked groups. Single undoable transaction.
 */
export function createSortCompletedTasksTransaction(
  state: EditorState,
  taskListPos: number,
  taskListNode: PMNode
): { tr: Transaction; moved: number } | null {
  const stats = countTaskListStats(taskListNode)
  if (!stats.hasUnorderedCompleted) return null

  const unchecked: PMNode[] = []
  const checked: PMNode[] = []
  taskListNode.forEach((child) => {
    if (child.type.name === 'taskItem' && child.attrs.checked) {
      checked.push(child)
    } else {
      unchecked.push(child)
    }
  })

  const nextNode = taskListNode.type.create(taskListNode.attrs, [...unchecked, ...checked])
  const tr = state.tr.replaceWith(taskListPos, taskListPos + taskListNode.nodeSize, nextNode)
  return { tr, moved: checked.length }
}

/**
 * Removes all checked direct `taskItem` children from `taskListNode`.
 * Deletes the whole `taskList` block if every item was completed. Single undoable transaction.
 */
export function createClearCompletedTasksTransaction(
  state: EditorState,
  taskListPos: number,
  taskListNode: PMNode
): { tr: Transaction; removed: number } | null {
  const remaining: PMNode[] = []
  let removed = 0
  taskListNode.forEach((child) => {
    if (child.type.name === 'taskItem' && child.attrs.checked) {
      removed += 1
    } else {
      remaining.push(child)
    }
  })
  if (removed === 0) return null

  const end = taskListPos + taskListNode.nodeSize
  if (remaining.length === 0) {
    return { tr: state.tr.delete(taskListPos, end), removed }
  }
  const nextNode = taskListNode.type.create(taskListNode.attrs, remaining)
  return { tr: state.tr.replaceWith(taskListPos, end, nextNode), removed }
}
