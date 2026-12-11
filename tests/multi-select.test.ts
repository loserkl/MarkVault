// 范围选择应跟随界面排序，操作不能修改旧选择。
import { describe, expect, it } from 'vitest'
import { clear, range, selectAll, toggle } from '../src/renderer/src/utils/multiSelect'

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
})
