// 范围选择应跟随界面排序，操作不能修改旧选择。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  clear,
  range,
  rangeFromActive,
  selectAll,
  toggle,
  toggleFromActive
} from '../src/renderer/src/utils/multiSelect'

describe('note list selection', () => {
  const order = ['a', 'd', 'c', 'b']
  it('toggles an item without mutating previous selection', () => {
    const original = toggle(clear(), 'a')
    const added = toggle(original, 'c')
    expect([...original.ids]).toEqual(['a'])
    expect([...toggle(added, 'a').ids]).toEqual(['c'])
  })
  it('selects in display order and keeps the range anchor', () => {
    const original = toggle(clear(), 'c')
    expect([...range(original, order, 'a').ids]).toEqual(['a', 'd', 'c'])
    expect(range(original, order, 'b').anchor).toBe('c')
    expect([...range(toggle(clear(), 'missing'), order, 'b').ids]).toEqual(['b'])
  })
  it('selects all visible rows and clears the selection', () => {
    expect([...selectAll(order).ids]).toEqual(order)
    expect(clear().anchor).toBeNull()
  })

  it('includes the currently active note on first Cmd/Ctrl+Click even when anchor is null or stale', () => {
    // Regression: after app launch / view switch / note tab switch, multiSelection has anchor=null while activeId='a' is highlighted.
    const twoSelected = toggleFromActive(clear(), order, 'd', 'a')
    expect([...twoSelected.ids]).toEqual(['a', 'd'])
    expect(twoSelected.anchor).toBe('d')

    // Adding a third note preserves all three
    const threeSelected = toggleFromActive(twoSelected, order, 'c', 'a')
    expect([...threeSelected.ids]).toEqual(['a', 'd', 'c'])

    // Cmd/Ctrl+Click on the active note itself starts multi-selection with it, then next click adds the second
    const startOnActive = toggleFromActive(clear(), order, 'a', 'a')
    expect([...startOnActive.ids]).toEqual(['a'])
    expect([...toggleFromActive(startOnActive, order, 'b', 'a').ids]).toEqual(['a', 'b'])

    // Toggling off the active note removes it cleanly and moves anchor to a remaining selected row
    const afterUnselectActive = toggleFromActive(twoSelected, order, 'a', 'a')
    expect([...afterUnselectActive.ids]).toEqual(['d'])
    expect(afterUnselectActive.anchor).toBe('d')

    // Toggling off the last selected row resets anchor to null cleanly
    const emptied = toggleFromActive(afterUnselectActive, order, 'd', 'a')
    expect([...emptied.ids]).toEqual([])
    expect(emptied.anchor).toBeNull()
  })

  it('recovers Shift+Click range anchor from activeId when previous anchor was deleted or stale', () => {
    // Regression: deleting 'deleted-id' leaves stale anchor='deleted-id' while workspace moves activeId to 'd'.
    const staleAfterDelete = { ids: new Set<string>(), anchor: 'deleted-id' }
    const ranged = rangeFromActive(staleAfterDelete, order, 'b', 'd')
    expect([...ranged.ids]).toEqual(['d', 'c', 'b'])
    expect(ranged.anchor).toBe('d')

    // Switching active note via tab/search to 'c' while no multi-selection is active anchors Shift+Click from 'c'
    const switchedTab = { ids: new Set<string>(), anchor: 'a' }
    const fromNewActive = rangeFromActive(switchedTab, order, 'b', 'c')
    expect([...fromNewActive.ids]).toEqual(['c', 'b'])
    expect(fromNewActive.anchor).toBe('c')
  })

  it('keeps NoteListPanel visual selection and batch delete wired to active-aware multi-select', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/renderer/src/components/NoteListPanel.tsx'),
      'utf8'
    )
    expect(src).toContain('multi.toggleFromActive(previous, visibleIds, id, selectedNoteId)')
    expect(src).toContain('multi.rangeFromActive(previous, visibleIds, id, selectedNoteId)')
    expect(src).toContain('const isRowSelected = hasMultiSelection ? multiSelection.ids.has(note.id) : isSelected')
  })
})
