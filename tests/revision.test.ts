import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('P0 Optimistic Concurrency (B5: baseRevision) & Conflict Pair Resolution', () => {
  it('blocks stale baseRevision overwrite and creates a linked conflict copy instead', () => {
    const dir = makeTempDir('mv-rev-')
    const db = new VaultDatabase(dir, 'MacBook-Pro')

    const note = db.createNote({ title: '周报', contentMd: '第 1 版内容' })
    expect(note.revision).toBe(1)

    // Fresh revision succeeds and increments revision
    const okRes = db.updateNoteChecked(note.id, { contentMd: '远端刚拉下来的第 2 版内容' }, 1)
    expect(okRes.status).toBe('ok')
    expect(okRes.note.revision).toBe(2)

    // Stale editor still holds baseRevision = 1 and tries to write differing content
    const conflictRes = db.updateNoteChecked(
      note.id,
      { contentMd: '旧编辑器缓存里未保存的本地改动' },
      1
    )
    expect(conflictRes.status).toBe('conflict')
    if (conflictRes.status !== 'conflict') throw new Error('Expected conflict')

    // Original note MUST remain untouched at revision 2
    expect(conflictRes.note.contentMd).toBe('远端刚拉下来的第 2 版内容')
    expect(db.getNote(note.id)?.contentMd).toBe('远端刚拉下来的第 2 版内容')

    // Conflict copy MUST contain the incoming edit and link back to original note
    const pair = db.getConflictPair(conflictRes.conflictCopyId)
    expect(pair).not.toBeNull()
    expect(pair!.copy.isConflictCopy).toBe(true)
    expect(pair!.copy.conflictSourceId).toBe(note.id)
    expect(pair!.copy.contentMd).toBe('旧编辑器缓存里未保存的本地改动')
    expect(pair!.original?.id).toBe(note.id)

    // Resolve using 'use_copy': original gets copy content AND records pre-conflict backup in note_versions
    const resolved = db.resolveConflictPair(conflictRes.conflictCopyId, 'use_copy')
    expect(resolved?.id).toBe(note.id)
    expect(resolved?.contentMd).toBe('旧编辑器缓存里未保存的本地改动')
    expect(db.getNote(conflictRes.conflictCopyId)?.isDeleted).toBe(true)

    const versions = db.listNoteVersions(note.id)
    expect(versions.some((v) => v.contentMd === '远端刚拉下来的第 2 版内容')).toBe(true)

    db.close()
  })

  it('supports keep_original and keep_both resolutions cleanly', () => {
    const dir = makeTempDir('mv-rev-res-')
    const db = new VaultDatabase(dir, 'MacBook-Pro')

    const note = db.createNote({ title: '方案设计', contentMd: '版本 A' })
    db.updateNote(note.id, { contentMd: '版本 B' }) // revision -> 2

    const c1 = db.updateNoteChecked(note.id, { contentMd: '冲突内容 1' }, 1)
    expect(c1.status).toBe('conflict')
    if (c1.status !== 'conflict') throw new Error('Expected conflict')

    db.resolveConflictPair(c1.conflictCopyId, 'keep_original')
    expect(db.getNote(note.id)?.contentMd).toBe('版本 B')
    expect(db.getNote(c1.conflictCopyId)?.isDeleted).toBe(true)

    const c2 = db.updateNoteChecked(note.id, { contentMd: '冲突内容 2' }, 1)
    expect(c2.status).toBe('conflict')
    if (c2.status !== 'conflict') throw new Error('Expected conflict')

    const kept = db.resolveConflictPair(c2.conflictCopyId, 'keep_both')
    expect(kept?.isConflictCopy).toBe(false)
    expect(kept?.conflictSourceId).toBeNull()
    expect(kept?.title).toBe('方案设计')
    expect(db.getNote(note.id)?.contentMd).toBe('版本 B')

    db.close()
  })
})
