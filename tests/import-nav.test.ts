import { describe, expect, it } from 'vitest'
import { resolvePostImportNav } from '../src/renderer/src/hooks/useVault'

describe('resolvePostImportNav', () => {
  it('stays in File Directory tree view when importing into a targeted folder', () => {
    expect(resolvePostImportNav({ type: 'tree' }, 'folder-xiaoxiong', true)).toBeNull()
    expect(resolvePostImportNav({ type: 'tree' }, 'folder-xiaoxiong', false)).toBeNull()
  })

  it('stays in the same folder view if already viewing that exact target folder', () => {
    expect(
      resolvePostImportNav({ type: 'folder', folderId: 'folder-xiaoxiong' }, 'folder-xiaoxiong', true)
    ).toBeNull()
  })

  it('routes non-tree views to tree view when importing into a specific target folder', () => {
    expect(resolvePostImportNav({ type: 'all' }, 'folder-xiaoxiong', true)).toEqual({ type: 'tree' })
    expect(
      resolvePostImportNav({ type: 'folder', folderId: 'folder-other' }, 'folder-xiaoxiong', true)
    ).toEqual({ type: 'tree' })
    expect(resolvePostImportNav({ type: 'trash' }, 'folder-xiaoxiong', true)).toEqual({ type: 'tree' })
  })

  it('leaves trash/conflicts to tree view on general import, while preserving other views', () => {
    expect(resolvePostImportNav({ type: 'trash' }, undefined, true)).toEqual({ type: 'tree' })
    expect(resolvePostImportNav({ type: 'conflicts' }, undefined, true)).toEqual({ type: 'tree' })
    expect(resolvePostImportNav({ type: 'tree' }, undefined, true)).toBeNull()
    expect(resolvePostImportNav({ type: 'all' }, undefined, true)).toBeNull()
  })
})
