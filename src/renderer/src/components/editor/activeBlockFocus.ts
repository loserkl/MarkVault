import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface ActiveBlockFocusState {
  enabled: boolean
  start: number
  end: number
  decorations: DecorationSet
}

export const activeBlockFocusPluginKey = new PluginKey<ActiveBlockFocusState>('mvActiveBlockFocus')

function buildActiveBlockFocusState(
  state: EditorState,
  enabled: boolean,
  prev?: ActiveBlockFocusState,
  docChanged = true
): ActiveBlockFocusState {
  if (!enabled) {
    if (prev && !prev.enabled) return prev
    return { enabled: false, start: -1, end: -1, decorations: DecorationSet.empty }
  }

  const { $from, $to, empty } = state.selection
  if ($from.depth < 1) {
    if (prev && prev.enabled && prev.start === -1 && prev.end === -1) return prev
    return { enabled: true, start: -1, end: -1, decorations: DecorationSet.empty }
  }

  const rangeStart = $from.before(1)
  const rangeEnd = empty ? $from.after(1) : $to.depth >= 1 ? $to.after(1) : $from.after(1)
  if (rangeEnd <= rangeStart) {
    return { enabled: true, start: -1, end: -1, decorations: DecorationSet.empty }
  }

  // Zero-churn fast path: keep exact same DecorationSet reference when active block range is unchanged!
  if (!docChanged && prev && prev.enabled && prev.start === rangeStart && prev.end === rangeEnd) {
    return prev
  }

  const decos: Decoration[] = []
  let pos = 0
  for (let i = 0; i < state.doc.childCount; i++) {
    const child = state.doc.child(i)
    const childEnd = pos + child.nodeSize
    if (childEnd > rangeStart && pos < rangeEnd) {
      decos.push(Decoration.node(pos, childEnd, { class: 'mv-active-block' }))
    }
    pos = childEnd
    if (pos >= rangeEnd) break
  }

  return {
    enabled: true,
    start: rangeStart,
    end: rangeEnd,
    decorations: DecorationSet.create(state.doc, decos)
  }
}

/**
 * Pure ProseMirror decoration plugin for Paragraph Focus Mode:
 * - Emits ZERO decorations when disabled (never mutates block DOM attributes during normal editing/selection)
 * - Reuses the exact DecorationSet reference when moving caret/selection within the same block range
 * - Highlights all spanned top-level blocks during multi-paragraph selection
 */
export const ActiveBlockFocusExtension = Extension.create({
  name: 'mvActiveBlockFocus',

  addProseMirrorPlugins() {
    return [
      new Plugin<ActiveBlockFocusState>({
        key: activeBlockFocusPluginKey,
        state: {
          init(_config, state) {
            return buildActiveBlockFocusState(state, false)
          },
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(activeBlockFocusPluginKey) as { enabled?: boolean } | undefined
            const enabled = meta?.enabled !== undefined ? meta.enabled : prev.enabled
            if (!enabled) {
              return prev.enabled
                ? { enabled: false, start: -1, end: -1, decorations: DecorationSet.empty }
                : prev
            }
            if (!tr.docChanged && !tr.selectionSet && meta?.enabled === undefined) {
              return prev
            }
            return buildActiveBlockFocusState(newState, enabled, prev, tr.docChanged)
          }
        },
        props: {
          decorations(state) {
            return activeBlockFocusPluginKey.getState(state)?.decorations ?? DecorationSet.empty
          }
        }
      })
    ]
  }
})
