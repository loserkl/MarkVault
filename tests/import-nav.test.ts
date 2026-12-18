import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { resolvePostImportNav, resolveTargetFolderId } from '../src/renderer/src/hooks/useVault'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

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
    expect(resolvePostImportNav({ type: 'favorites' }, 'folder-xiaoxiong', true)).toEqual({ type: 'tree' })
    expect(
      resolvePostImportNav({ type: 'folder', folderId: 'folder-other' }, 'folder-xiaoxiong', true)
    ).toEqual({ type: 'tree' })
    expect(resolvePostImportNav({ type: 'trash' }, 'folder-xiaoxiong', true)).toEqual({ type: 'tree' })
  })

  it('leaves trash/conflicts to tree view on general import, while preserving other views', () => {
    expect(resolvePostImportNav({ type: 'trash' }, undefined, true)).toEqual({ type: 'tree' })
    expect(resolvePostImportNav({ type: 'conflicts' }, undefined, true)).toEqual({ type: 'tree' })
    expect(resolvePostImportNav({ type: 'tree' }, undefined, true)).toBeNull()
    expect(resolvePostImportNav({ type: 'favorites' }, undefined, true)).toBeNull()
  })
})

describe('resolveTargetFolderId', () => {
  it('follows the active note folder when working in File Directory tree view', () => {
    expect(
      resolveTargetFolderId({ type: 'tree' }, { folderId: 'folder-xiaoxiong', isDeleted: false })
    ).toBe('folder-xiaoxiong')
    expect(resolveTargetFolderId({ type: 'tree' }, { folderId: null, isDeleted: false })).toBeNull()
    expect(
      resolveTargetFolderId({ type: 'tree' }, { folderId: 'folder-xiaoxiong', isDeleted: true })
    ).toBeNull()
    expect(resolveTargetFolderId({ type: 'tree' }, null)).toBeNull()
  })

  it('returns the folderId in folder view and null in global views', () => {
    expect(
      resolveTargetFolderId(
        { type: 'folder', folderId: 'folder-a' },
        { folderId: 'folder-b', isDeleted: false }
      )
    ).toBe('folder-a')
    expect(
      resolveTargetFolderId({ type: 'tag', tagId: 'tag-1' }, { folderId: 'folder-b', isDeleted: false })
    ).toBeNull()
    expect(
      resolveTargetFolderId({ type: 'favorites' }, { folderId: 'folder-b', isDeleted: false })
    ).toBeNull()
  })
})

describe('VaultDatabase.moveFolder', () => {
  it('nests folders, moves back to root, and blocks cycles or missing targets', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-move-folder-'))
    tempDirs.push(dir)
    const db = new VaultDatabase(dir, 'MacBook')

    try {
      const parent = db.createFolder('项目', null)
      const child = db.createFolder('小熊', null)
      const grandChild = db.createFolder('子目录', child.id)

      const movedIntoParent = db.moveFolder(child.id, parent.id)
      expect(movedIntoParent.parentId).toBe(parent.id)

      // Cycle protection: cannot move into self or descendant
      expect(() => db.moveFolder(parent.id, parent.id)).toThrow('不能将文件夹移动到自身或其子文件夹下')
      expect(() => db.moveFolder(parent.id, child.id)).toThrow('不能将文件夹移动到自身或其子文件夹下')
      expect(() => db.moveFolder(parent.id, grandChild.id)).toThrow('不能将文件夹移动到自身或其子文件夹下')

      // Missing target protection
      expect(() => db.moveFolder(child.id, 'non-existent-id')).toThrow('目标文件夹不存在')

      // Move back to root
      const movedToRoot = db.moveFolder(child.id, null)
      expect(movedToRoot.parentId).toBeNull()
    } finally {
      db.close()
    }
  })
})
