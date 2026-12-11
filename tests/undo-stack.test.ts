// 覆盖撤销记录的时效、失败重试和视图缓存逐出。
import { describe, expect, it, vi } from 'vitest'
import { UndoStack, neighborAfterDelete } from '../src/renderer/src/utils/undoStack'
import { ViewStateCache } from '../src/renderer/src/utils/noteViewState'

describe('workspace undo and view state', () => {
  it('consumes an entry only once and prefers the most recent entry', async () => {
    const stack = new UndoStack()
    const first = vi.fn(async () => {})
    const second = vi.fn(async () => {})
    const older = stack.push({ label: 'delete', expiresAt: Date.now() + 6000, undo: first })
    stack.push({ label: 'move', expiresAt: Date.now() + 6000, undo: second })
    expect(await stack.undo()).toBe(true)
    expect(second).toHaveBeenCalledOnce()
    expect(await stack.undo(older)).toBe(true)
    expect(await stack.undo(older)).toBe(false)
    expect(first).toHaveBeenCalledOnce()
  })
  it('drops expired actions and keeps only twenty entries', async () => {
    const stack = new UndoStack()
    const operation = vi.fn(async () => {})
    const expired = stack.push({ label: 'expired', expiresAt: Date.now() - 1, undo: operation })
    expect(await stack.undo(expired)).toBe(false)
    const oldest = stack.push({ label: 'oldest', expiresAt: Date.now() + 10000, undo: operation })
    for (let index = 0; index < 20; index++) stack.push({ label: String(index), expiresAt: Date.now() + 10000, undo: operation })
    expect(await stack.undo(oldest)).toBe(false)
  })
  it('keeps failed undo available, and chooses the nearest live note', async () => {
    const stack = new UndoStack()
    const operation = vi.fn(async () => {}).mockRejectedValueOnce(new Error('temporary'))
    stack.push({ label:'retry', expiresAt:Date.now()+6000, undo:operation })
    await expect(stack.undo()).rejects.toThrow('temporary')
    expect(await stack.undo()).toBe(true)
    expect(neighborAfterDelete(['a','b','c','d'], 'b', new Set(['b','c']))).toBe('d')
    expect(neighborAfterDelete(['a','b'], 'b', new Set(['b']))).toBe('a')
  })
  it('refreshes LRU recency and evicts only the least recently used state', () => {
    const cache = new ViewStateCache<number>(2)
    cache.set('a', 5); cache.set('b', 6); expect(cache.get('a')).toBe(5); cache.set('c', 7)
    expect(cache.get('b')).toBeUndefined(); expect(cache.get('a')).toBe(5); expect(cache.get('c')).toBe(7)
  })
})
