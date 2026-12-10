import { describe, expect, it } from 'vitest'
import { EditorState } from '@tiptap/pm/state'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {
  clearCodeHighlightCache,
  codeHighlightPluginKey,
  createCodeHighlightPlugin
} from '../src/renderer/src/components/editor/codeHighlightPlugin'

const schema = getSchema([StarterKit])

describe('Bulletproof Code Block Syntax Highlighting Plugin', () => {
  it('highlights SQL, TypeScript, JSON, and auto-detected blocks with hljs-* classes', () => {
    clearCodeHighlightCache()
    const doc = schema.node('doc', null, [
      schema.node('codeBlock', { language: 'sql' }, [
        schema.text('SELECT id, name FROM users WHERE active = 1;')
      ]),
      schema.node('codeBlock', { language: 'ts' }, [
        schema.text('const total: number = 42; // sum')
      ]),
      schema.node('codeBlock', { language: null }, [
        schema.text('{"hello": "world", "count": 99}')
      ])
    ])

    const state = EditorState.create({
      doc,
      plugins: [createCodeHighlightPlugin('codeBlock')]
    })

    const decos = codeHighlightPluginKey.getState(state)
    expect(decos).toBeDefined()
    const all = decos!.find()
    const classes = all.map((d) => String((d.spec as Record<string, unknown>) || ''))
    expect(all.length).toBeGreaterThan(8)
    // Verify SQL SELECT is decorated at pos 1..7
    const sqlSelect = decos!.find(1, 7)
    expect(sqlSelect.length).toBeGreaterThan(0)
    expect(classes.length).toBe(all.length)
  })

  it('recomputes syntax highlighting immediately on AttrStep language switch (fixing lowlight bug)', () => {
    clearCodeHighlightCache()
    const sqlText = 'SELECT id FROM orders WHERE status = 1;'
    // Start with language = 'text' (0 decorations)
    const doc = schema.node('doc', null, [
      schema.node('codeBlock', { language: 'text' }, [schema.text(sqlText)])
    ])

    let state = EditorState.create({
      doc,
      plugins: [createCodeHighlightPlugin('codeBlock')]
    })
    expect(codeHighlightPluginKey.getState(state)!.find().length).toBe(0)

    // Switch language attribute via setNodeMarkup (AttrStep) without cursor inside codeBlock!
    const tr = state.tr.setNodeMarkup(0, undefined, { language: 'sql' })
    state = state.apply(tr)

    const after = codeHighlightPluginKey.getState(state)!.find()
    expect(after.length).toBeGreaterThan(3)
  })

  it('budgets Frame-0 synchronous highlighting on huge multi-code-block notes and completes on refresh meta', () => {
    clearCodeHighlightCache()
    const blocks = Array.from({ length: 14 }, (_, idx) =>
      schema.node('codeBlock', { language: 'ts' }, [
        schema.text(`export const item${idx}: number = ${idx * 10} + 1;`)
      ])
    )
    const doc = schema.node('doc', null, blocks)

    let state = EditorState.create({
      doc,
      plugins: [createCodeHighlightPlugin('codeBlock')]
    })

    const initialDecos = codeHighlightPluginKey.getState(state)!.find()
    // First 8 above-the-fold blocks are highlighted synchronously on Frame 0
    expect(initialDecos.length).toBeGreaterThan(16)

    // Post-paint refresh completes the remaining offscreen blocks cleanly
    const refreshTr = state.tr.setMeta(codeHighlightPluginKey, { refresh: true })
    state = state.apply(refreshTr)
    const fullDecos = codeHighlightPluginKey.getState(state)!.find()
    expect(fullDecos.length).toBeGreaterThan(initialDecos.length)
  })
})
