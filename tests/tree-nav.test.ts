// 键盘移动顺序应与展开后的可见目录一致。
import { describe, expect, it } from 'vitest'
import { buildVisibleTreeItems, resolveTreeKeyAction } from '../src/renderer/src/utils/treeNav'

describe('Directory tree keyboard navigation', () => {
  const childrenByParent = new Map<string | null, Array<{ id: string; parentId: string | null }>>([
    [null, [{ id: 'f1', parentId: null }, { id: 'f2', parentId: null }]],
    ['f1', [{ id: 'f1a', parentId: 'f1' }]],
    ['f1a', []],
    ['f2', []]
  ])
  const notesByFolder = new Map<string | null, Array<{ id: string; folderId: string | null }>>([
    ['f1', [{ id: 'n1', folderId: 'f1' }]],
    ['f1a', [{ id: 'n1a', folderId: 'f1a' }]],
    ['f2', [{ id: 'n2', folderId: 'f2' }]],
    [null, [{ id: 'nroot', folderId: null }]]
  ])

  it('builds exact visual order respecting collapsed folders', () => {
    const items = buildVisibleTreeItems(childrenByParent, notesByFolder, { f1: true, f1a: false, f2: true })
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      'folder:f1',
      'folder:f1a',
      'note:n1',
      'folder:f2',
      'note:n2',
      'note:nroot'
    ])
  })

  it('supports ArrowUp/Down across folders and notes, and ArrowRight/Left expand/collapse/parent jump', () => {
    const items = buildVisibleTreeItems(childrenByParent, notesByFolder, { f1: true, f1a: false, f2: true })

    expect(resolveTreeKeyAction(items, { kind: 'folder', id: 'f1' }, 'ArrowDown')).toEqual({
      type: 'move',
      target: { kind: 'folder', id: 'f1a' }
    })
    expect(resolveTreeKeyAction(items, { kind: 'folder', id: 'f1a' }, 'ArrowRight')).toEqual({
      type: 'expand',
      folderId: 'f1a'
    })
    expect(resolveTreeKeyAction(items, { kind: 'folder', id: 'f1' }, 'ArrowRight')).toEqual({
      type: 'move',
      target: { kind: 'folder', id: 'f1a' }
    })
    expect(resolveTreeKeyAction(items, { kind: 'folder', id: 'f1' }, 'ArrowLeft')).toEqual({
      type: 'collapse',
      folderId: 'f1'
    })
    expect(resolveTreeKeyAction(items, { kind: 'folder', id: 'f1a' }, 'ArrowLeft')).toEqual({
      type: 'move',
      target: { kind: 'folder', id: 'f1' }
    })
    expect(resolveTreeKeyAction(items, { kind: 'note', id: 'n1' }, 'ArrowLeft')).toEqual({
      type: 'move',
      target: { kind: 'folder', id: 'f1' }
    })
    expect(resolveTreeKeyAction(items, { kind: 'note', id: 'nroot' }, 'ArrowLeft')).toEqual({
      type: 'none'
    })
  })
})
