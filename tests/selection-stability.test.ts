import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import {
  ActiveBlockFocusExtension,
  activeBlockFocusPluginKey
} from '../src/renderer/src/components/editor/activeBlockFocus'

describe('Editor Selection Stability & Zero-Churn Decorations', () => {
  const schema = getSchema([StarterKit])
  const plugins = ActiveBlockFocusExtension.config.addProseMirrorPlugins!.call({
    name: ActiveBlockFocusExtension.name,
    options: {},
    storage: {},
    editor: {} as never,
    type: null,
    parent: undefined
  })

  function createDocState() {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('第一段用于测试连续文本选择')]),
      schema.node('paragraph', null, [schema.text('第二段用于测试跨段落拖拽选择')]),
      schema.node('paragraph', null, [schema.text('第三段用于验证尾部段落稳定')])
    ])
    return EditorState.create({ schema, doc, plugins })
  }

  it('produces zero decorations when Paragraph Focus mode is OFF so dragging never mutates block DOM', () => {
    let state = createDocState()
    const initial = activeBlockFocusPluginKey.getState(state)!
    expect(initial.enabled).toBe(false)
    expect(initial.decorations.find()).toHaveLength(0)

    // Simulate dragging selection across multiple paragraphs while Paragraph Focus is OFF
    const endOfSecond = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize - 1
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, endOfSecond)))
    const afterDrag = activeBlockFocusPluginKey.getState(state)!
    expect(afterDrag).toBe(initial)
    expect(afterDrag.decorations.find()).toHaveLength(0)
  })

  it('reuses the exact DecorationSet reference inside the same block and highlights all spanned blocks during multi-block selection', () => {
    let state = createDocState()
    state = state.apply(state.tr.setMeta(activeBlockFocusPluginKey, { enabled: true }))
    const enabledState = activeBlockFocusPluginKey.getState(state)!
    expect(enabledState.enabled).toBe(true)
    expect(enabledState.decorations.find()).toHaveLength(1)

    // Moving caret within paragraph 1 must NOT allocate a new DecorationSet or mutate DOM attributes
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 4)))
    const sameBlockState = activeBlockFocusPluginKey.getState(state)!
    expect(sameBlockState).toBe(enabledState)
    expect(sameBlockState.decorations).toBe(enabledState.decorations)

    // Multi-paragraph range selection (para 1 -> para 2) highlights BOTH paragraphs cleanly
    const para1Size = state.doc.child(0).nodeSize
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 3, para1Size + 5))
    )
    const multiState = activeBlockFocusPluginKey.getState(state)!
    expect(multiState.decorations.find()).toHaveLength(2)

    // Extending selection within para 2 keeps the same DecorationSet reference (zero DOM churn!)
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 3, para1Size + 9))
    )
    expect(activeBlockFocusPluginKey.getState(state)).toBe(multiState)

    // Turning Paragraph Focus back OFF clears all decorations immediately
    state = state.apply(state.tr.setMeta(activeBlockFocusPluginKey, { enabled: false }))
    const disabledState = activeBlockFocusPluginKey.getState(state)!
    expect(disabledState.enabled).toBe(false)
    expect(disabledState.decorations.find()).toHaveLength(0)
  })
})
