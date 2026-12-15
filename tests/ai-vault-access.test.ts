import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'

describe('AI vault access', () => {
  let dir: string
  let db: VaultDatabase

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-vault-'))
    db = new VaultDatabase(dir, 'ai-test', { deferStartupBackup: true })
    for (const note of db.listNotes()) db.softDeleteNote(note.id)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('preserves pinned and recent ordering without hydrating notes or tags', () => {
    const pinned = db.createNote({ title: '置顶', isPinned: true })
    const publicNote = db.createNote({ title: '普通笔记', contentMd: '# Markdown' })
    db.addTagToNote(publicNote.id, db.createOrGetTag('示例').id)
    db.createNote({ title: '最近笔记' })
    const hidden = db.createNote({ title: '已锁定', isLocked: true, isPinned: true })
    const deleted = db.createNote({ title: '回收站' })
    db.softDeleteNote(deleted.id)
    const expectedIds = db.listNotes().filter((note) => !note.isLocked).map((note) => note.id)
    const listNotes = vi.spyOn(db, 'listNotes')
    const getNote = vi.spyOn(db, 'getNote')

    expect(db.countUnlockedNotes()).toBe(3)
    expect(db.listUnlockedNoteIds()).toEqual(expectedIds)
    expect(expectedIds[0]).toBe(pinned.id)
    expect(db.getUnlockedNoteContent(publicNote.id)).toStrictEqual({
      id: publicNote.id,
      title: publicNote.title,
      contentMd: publicNote.contentMd
    })
    expect(db.getUnlockedNoteContent(hidden.id)).toBeNull()
    expect(db.getUnlockedNoteContent(deleted.id)).toBeNull()
    expect(db.getUnlockedNoteContent('missing')).toBeNull()
    expect(listNotes).not.toHaveBeenCalled()
    expect(getNote).not.toHaveBeenCalled()
  })

  it('rechecks queued IDs after locking, deleting, restoring and purging', () => {
    db.setLockPassword('test-password')
    const { id } = db.createNote({ title: '候选笔记', contentMd: '正文' })
    expect(db.listUnlockedNoteIds()).toEqual([id])

    db.setNoteLocked(id, true)
    expect(db.getNoteLockFlag(id)).toBe(true)
    expect(db.getUnlockedNoteContent(id)).toBeNull()
    expect(db.countUnlockedNotes()).toBe(0)
    expect(db.listUnlockedNoteIds()).toEqual([])

    db.setNoteLocked(id, false)
    expect(db.getUnlockedNoteContent(id)?.contentMd).toBe('正文')
    db.softDeleteNote(id)
    expect(db.getUnlockedNoteContent(id)).toBeNull()
    expect(db.countUnlockedNotes()).toBe(0)
    db.restoreNote(id)
    expect(db.listUnlockedNoteIds()).toEqual([id])
    expect(db.countUnlockedNotes()).toBe(1)
    expect(db.getUnlockedNoteContent(id)?.contentMd).toBe('正文')

    db.softDeleteNote(id)
    db.emptyTrash()
    expect(db.getUnlockedNoteContent(id)).toBeNull()
    expect(db.countUnlockedNotes()).toBe(0)
    expect(db.listUnlockedNoteIds()).toEqual([])
  })
})
