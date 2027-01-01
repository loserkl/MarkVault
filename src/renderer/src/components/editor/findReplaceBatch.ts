import type { Mark, Node as PMNode, Schema } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

/**
 * Applies a batch of non-overlapping Find matches to a ProseMirror Transaction.
 * When `matches.length > 200`, merges multiple matches inside the same text node into a single
 * `tr.replaceWith` step (using the FULL un-cut text node via `$from.parent.child($from.index())`,
 * never `$from.nodeAfter` which is sliced by `textOffset`), while falling back to back-to-front
 * `tr.insertText` for any node touched by cross-node spanning matches.
 */
export function applyBatchedFindReplaceAll(
  tr: Transaction,
  doc: PMNode,
  schema: Schema,
  matches: ReadonlyArray<{ from: number; to: number }>,
  replaceQuery: string | ((matchedText: string) => string)
): void {
  if (matches.length === 0) return
  const resolveReplacement =
    typeof replaceQuery === 'function' ? replaceQuery : () => replaceQuery

  if (matches.length <= 200) {
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]
      const matched = typeof replaceQuery === 'function' ? doc.textBetween(m.from, m.to, '\n', ' ') : ''
      tr.insertText(resolveReplacement(matched), m.from, m.to)
    }
    return
  }

  const perTextNode = new Map<
    number,
    {
      nodeEnd: number
      text: string
      marks: readonly Mark[]
      matches: Array<{ from: number; to: number }>
    }
  >()
  const fallbackMatches: Array<{ from: number; to: number }> = []
  const taintedNodeStarts = new Set<number>()

  for (const m of matches) {
    const $from = doc.resolve(m.from)
    const childIdx = $from.index()
    const fullChild = childIdx < $from.parent.childCount ? $from.parent.child(childIdx) : null
    const nodeStart = m.from - $from.textOffset
    const nodeEnd = fullChild?.isText ? nodeStart + fullChild.nodeSize : -1

    if (fullChild?.isText && fullChild.text && m.to <= nodeEnd) {
      let bucket = perTextNode.get(nodeStart)
      if (!bucket) {
        bucket = { nodeEnd, text: fullChild.text, marks: fullChild.marks, matches: [] }
        perTextNode.set(nodeStart, bucket)
      }
      bucket.matches.push(m)
    } else {
      // Any text node overlapped by a spanning match cannot safely be batch-replaced as a whole
      if (fullChild?.isText) taintedNodeStarts.add(nodeStart)
      const $to = doc.resolve(m.to)
      const toChildIdx = $to.index()
      const toChild = toChildIdx < $to.parent.childCount ? $to.parent.child(toChildIdx) : null
      if (toChild?.isText && $to.textOffset > 0) {
        taintedNodeStarts.add(m.to - $to.textOffset)
      }
      fallbackMatches.push(m)
    }
  }

  // Demote any tainted node's matches into fallbackMatches so ops are strictly disjoint
  for (const taintedStart of taintedNodeStarts) {
    const bucket = perTextNode.get(taintedStart)
    if (bucket) {
      fallbackMatches.push(...bucket.matches)
      perTextNode.delete(taintedStart)
    }
  }

  // Also check if any fallbackMatch spans completely across a third text node in between
  if (fallbackMatches.length > 0 && perTextNode.size > 0) {
    for (const fm of fallbackMatches) {
      for (const [nodeStart, bucket] of perTextNode) {
        if (fm.from < bucket.nodeEnd && fm.to > nodeStart) {
          fallbackMatches.push(...bucket.matches)
          perTextNode.delete(nodeStart)
        }
      }
    }
  }

  const ops: Array<{ from: number; to: number; run: () => void }> = []
  for (const [nodeStart, bucket] of perTextNode) {
    bucket.matches.sort((a, b) => a.from - b.from)
    ops.push({
      from: nodeStart,
      to: bucket.nodeEnd,
      run: () => {
        const parts: string[] = []
        let cursor = 0
        for (const m of bucket.matches) {
          const relFrom = m.from - nodeStart
          const relTo = m.to - nodeStart
          const matched = bucket.text.slice(relFrom, relTo)
          parts.push(bucket.text.slice(cursor, relFrom), resolveReplacement(matched))
          cursor = relTo
        }
        parts.push(bucket.text.slice(cursor))
        const nextText = parts.join('')
        if (nextText) {
          tr.replaceWith(nodeStart, bucket.nodeEnd, schema.text(nextText, bucket.marks))
        } else {
          tr.delete(nodeStart, bucket.nodeEnd)
        }
      }
    })
  }
  for (const m of fallbackMatches) {
    ops.push({
      from: m.from,
      to: m.to,
      run: () => {
        const matched = typeof replaceQuery === 'function' ? doc.textBetween(m.from, m.to, '\n', ' ') : ''
        tr.insertText(resolveReplacement(matched), m.from, m.to)
      }
    })
  }
  ops.sort((a, b) => b.from - a.from)
  for (const op of ops) op.run()
}
