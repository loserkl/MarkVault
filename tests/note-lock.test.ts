import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'

const tmpDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Note Privacy Lock (Password, Redaction & 3-Way Sync)', () => {
  it('sets, verifies, changes, and clears lock password while protecting locked note privacy', () => {
    const dir = makeTempDir('mv-lock-test-')
    const db = new VaultDatabase(dir, 'MacTest')
    try {
      const note = db.createNote({
        title: '机密方案',
        contentMd: '# 机密方案\n\n内部暗号 TOPSECRET999\n\n- [ ] 机密待办事项'
      })
      const tag = db.createOrGetTag('私密')
      db.addTagToNote(note.id, tag.id)

      expect(db.hasLockPassword()).toBe(false)
      expect(() => db.setNoteLocked(note.id, true)).toThrow('请先设置笔记锁密码')
      expect(() => db.setLockPassword('123')).toThrow('密码至少需要 4 位字符')

      db.setLockPassword('pass1234', '常用数字')
      expect(db.hasLockPassword()).toBe(true)
      expect(db.verifyLockPassword('wrong')).toBe(false)
      expect(db.verifyLockPassword('pass1234')).toBe(true)

      const locked = db.setNoteLocked(note.id, true)
      expect(locked.isLocked).toBe(true)
      expect(locked.summary).toBe('')

      const status = db.getLockStatus(false)
      expect(status).toEqual({
        hasPassword: true,
        hint: '常用数字',
        sessionUnlocked: false,
        lockedNoteCount: 1
      })

      // List summary is redacted
      const listed = db.listNotes().find((n) => n.id === note.id)!
      expect(locked.id).toBe(listed.id)
      expect(listed.isLocked).toBe(true)
      expect(listed.summary).toBe('')

      // Full-text & short-token search must NOT match secret body, but CAN find by title/tag with empty snippet
      expect(db.searchNotes('TOPSECRET999')).toHaveLength(0)
      expect(db.searchNotes('暗号')).toHaveLength(0)
      const byTitle = db.searchNotes('机密方案')
      expect(byTitle).toHaveLength(1)
      expect(byTitle[0].note.isLocked).toBe(true)
      expect(byTitle[0].snippet).toBe('')

      // Cross-note tasks & mirror exports skip locked notes
      expect(db.listNoteTasks({ includeDone: true }).filter((t) => t.noteId === note.id)).toHaveLength(0)
      expect(db.listNoteIdsWithUnfinishedTasks()).not.toContain(note.id)
      const exportedCount = db.exportMirrorMarkdown()
      const exportedFiles = fs.readdirSync(db.paths.exportsDir, { recursive: true }) as string[]
      expect(exportedFiles.some((f) => String(f).includes('机密方案'))).toBe(false)
      expect(exportedCount).toBeGreaterThanOrEqual(0)

      // Change password
      expect(db.changeLockPassword('bad', 'newpass88')).toBe(false)
      expect(db.changeLockPassword('pass1234', 'newpass88', '新提示')).toBe(true)
      expect(db.verifyLockPassword('pass1234')).toBe(false)
      expect(db.verifyLockPassword('newpass88')).toBe(true)
      expect(db.getLockStatus(true).hint).toBe('新提示')

      // Clear password unlocks all notes and restores body search & tasks
      expect(db.clearLockPassword('wrong')).toEqual({ ok: false, unlockedNotes: 0 })
      const cleared = db.clearLockPassword('newpass88')
      expect(cleared).toEqual({ ok: true, unlockedNotes: 1 })
      expect(db.hasLockPassword()).toBe(false)
      expect(db.getNote(note.id)?.isLocked).toBe(false)
      expect(db.searchNotes('TOPSECRET999')).toHaveLength(1)
      expect(db.listNoteTasks().filter((t) => t.noteId === note.id)).toHaveLength(1)
    } finally {
      db.close()
    }
  })

  it('preserves is_locked and syncs vault lock password metadata across 3-way SQLite merge', () => {
    const dirA = makeTempDir('mv-lock-a-')
    const dirB = makeTempDir('mv-lock-b-')
    const outDir = makeTempDir('mv-lock-out-')
    const dbA = new VaultDatabase(dirA, 'DeviceA')
    const dbB = new VaultDatabase(dirB, 'DeviceB')
    try {
      dbA.setLockPassword('sync2026', '同步提示')
      const nA = dbA.createNote({ title: '加密备忘', contentMd: '私密正文' })
      dbA.setNoteLocked(nA.id, true)
      dbB.createNote({ title: '普通笔记', contentMd: '公开正文' })

      const snapA = path.join(outDir, 'a.sqlite')
      const snapB = path.join(outDir, 'b.sqlite')
      const mergedPath = path.join(outDir, 'merged.sqlite')
      dbA.vacuumWorkingInto(snapA)
      dbB.vacuumWorkingInto(snapB)

      mergeSqliteDatabases({
        localDbPath: snapA,
        remoteDbPath: snapB,
        baseDbPath: null,
        outputDbPath: mergedPath
      })

      const mergedVaultDir = makeTempDir('mv-lock-merged-')
      fs.mkdirSync(path.join(mergedVaultDir, 'data'), { recursive: true })
      fs.copyFileSync(mergedPath, path.join(mergedVaultDir, 'data', 'notes.sqlite'))
      const dbMerged = new VaultDatabase(mergedVaultDir, 'DeviceC')
      try {
        expect(dbMerged.hasLockPassword()).toBe(true)
        expect(dbMerged.verifyLockPassword('sync2026')).toBe(true)
        expect(dbMerged.getLockStatus(false).hint).toBe('同步提示')
        expect(dbMerged.getNote(nA.id)?.isLocked).toBe(true)
        expect(dbMerged.getLockStatus(false).lockedNoteCount).toBe(1)

        // Daily note memo redaction + folderHasLockedNotes + emptyTrash skipLocked protection
        const dailyRes = dbMerged.appendDailyMemo('私密速记内容', '2026-12-08')
        dbMerged.setNoteLocked(dailyRes.note.id, true)
        expect(dbMerged.getDailySummary('2026-12-08', false).memos).toHaveLength(0)
        expect(dbMerged.getDailySummary('2026-12-08', true).memos.length).toBeGreaterThan(0)

        const folder = dbMerged.createFolder('私密目录', null)
        const nestedFolder = dbMerged.createFolder('子目录', folder.id)
        const lockedInFolder = dbMerged.createNote({ folderId: nestedFolder.id, title: '机密', contentMd: 'top secret' })
        dbMerged.setNoteLocked(lockedInFolder.id, true)
        expect(dbMerged.folderHasLockedNotes(folder.id)).toBe(true)
        expect(dbMerged.folderHasLockedNotes(nestedFolder.id)).toBe(true)

        // Merge invariant: clearing password on one device must unlock concurrently locked notes on the other
        dbMerged.clearLockPassword('sync2026')
        const snapCleared = path.join(outDir, 'cleared.sqlite')
        const mergedClearedPath = path.join(outDir, 'merged-cleared.sqlite')
        dbMerged.vacuumWorkingInto(snapCleared)
        mergeSqliteDatabases({
          localDbPath: snapA,
          remoteDbPath: snapCleared,
          baseDbPath: null,
          outputDbPath: mergedClearedPath
        })
        const clearedVaultDir = makeTempDir('mv-lock-cleared-')
        fs.mkdirSync(path.join(clearedVaultDir, 'data'), { recursive: true })
        fs.copyFileSync(mergedClearedPath, path.join(clearedVaultDir, 'data', 'notes.sqlite'))
        const dbAfterClear = new VaultDatabase(clearedVaultDir, 'DeviceD')
        try {
          expect(dbAfterClear.hasLockPassword()).toBe(false)
          expect(dbAfterClear.getNote(nA.id)?.isLocked).toBe(false)
          expect(dbAfterClear.getLockStatus(false).lockedNoteCount).toBe(0)
        } finally {
          dbAfterClear.close()
        }
      } finally {
        dbMerged.close()
      }
    } finally {
      dbA.close()
      dbB.close()
    }
  })
})
