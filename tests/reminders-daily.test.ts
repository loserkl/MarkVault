import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { ReminderScheduler } from '../src/main/core/reminderScheduler'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import type { ReminderItem } from '../src/shared/types'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Daily Journal, Quick Memos, Reminders & Zero-Polling Scheduler', () => {
  it('creates daily notes once, appends timestamped quick memos under 闪念记录, and parses summary', () => {
    const dir = makeTempDir('mv-daily-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      const first = db.openOrCreateDailyNote('2026-12-06')
      expect(first.created).toBe(true)
      expect(first.note.title).toBe('2026-12-06 周日')
      expect(first.note.contentMd.startsWith('## 今日计划')).toBe(true)
      expect(first.note.contentMd).not.toContain('# 2026-12-06 周日')
      expect(first.note.tags.some((t) => t.name === '日记')).toBe(true)

      const second = db.openOrCreateDailyNote('2026-12-06')
      expect(second.created).toBe(false)
      expect(second.note.id).toBe(first.note.id)

      const existingTitle = '2026-12-05 周六'
      const existingContent = `# ${existingTitle}\n\n## 今日计划\n\n已有正文`
      const existing = db.createNote({ title: existingTitle, contentMd: existingContent })
      const reopened = db.openOrCreateDailyNote('2026-12-05')
      expect(reopened.created).toBe(false)
      expect(reopened.note.id).toBe(existing.id)
      expect(reopened.note.contentMd).toBe(existingContent)

      const m1 = db.appendDailyMemo('买咖啡豆和牛奶', '2026-12-06')
      const multiLineMemo = '下午 3 点同步项目进度\n\n- **15:30** 二次复核'
      const m2 = db.appendDailyMemo(multiLineMemo, '2026-12-06')
      expect(m2.note.contentMd).toContain('## 闪念记录')
      expect(m2.note.contentMd).toContain('买咖啡豆和牛奶')
      expect(m2.note.contentMd).toContain('下午 3 点同步项目进度')
      expect(m1.memo.time).toMatch(/^\d{2}:\d{2}$/)

      const summary = db.getDailySummary('2026-12-06')
      expect(summary.noteId).toBe(first.note.id)
      expect(summary.memos.length).toBe(2)
      expect(summary.memos[0].text).toBe(multiLineMemo)
      expect(summary.memos[1].text).toBe('买咖啡豆和牛奶')
    } finally {
      db.close()
    }
  })

  it('handles reminder CRUD, recurring roll-forward, snooze, and single-timer scheduler without double-firing', () => {
    const dir = makeTempDir('mv-rem-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      const now = Date.now()
      const dueItem = db.createReminder({
        title: '提交周报',
        remindAt: now - 1000,
        repeatRule: 'daily',
        priority: 1
      })
      const futureItem = db.createReminder({
        title: '晚上看书',
        remindAt: now + 3_600_000,
        repeatRule: 'none'
      })

      const fired: ReminderItem[] = []
      const scheduler = new ReminderScheduler({
        db,
        onDue: (items) => fired.push(...items)
      })
      // Flush due once -> fires exactly once
      scheduler.flushDue()
      expect(fired.map((i) => i.id)).toEqual([dueItem.id])

      // Flushing again immediately must NOT double-fire the already-notified item
      scheduler.flushDue()
      expect(fired.length).toBe(1)

      // Completing a daily recurring reminder rolls remindAt forward into the future & clears notifiedAt
      const rolled = db.toggleReminderDone(dueItem.id)
      expect(rolled.isDone).toBe(false)
      expect(rolled.remindAt).toBeGreaterThan(now)
      expect(rolled.notifiedAt).toBeNull()
      expect(rolled.doneAt).not.toBeNull()

      // Snoozing shifts remindAt forward cleanly
      const snoozed = db.snoozeReminder(futureItem.id, 15)
      expect(snoozed.remindAt).toBeGreaterThanOrEqual(now + 14 * 60_000)

      // Completing a non-recurring reminder marks it done
      const done = db.toggleReminderDone(futureItem.id)
      expect(done.isDone).toBe(true)
      expect(db.deleteReminder(done.id)).toBe(true)
      expect(db.getReminder(done.id)).toBeNull()
      expect(db.restoreReminder(done.id)).toBe(true)
      expect(db.restoreReminder(done.id)).toBe(false)
      expect(db.getReminder(done.id)).toMatchObject({ id: done.id, isDone: true, doneAt: done.doneAt })

      scheduler.stop()
    } finally {
      db.close()
    }
  })

  it('merges reminders across devices via sqliteMerger LWW without data loss', () => {
    const dirA = makeTempDir('mv-rem-a-')
    const dirB = makeTempDir('mv-rem-b-')
    const outDir = makeTempDir('mv-rem-out-')

    const dbA = new VaultDatabase(dirA, 'Mac', { deferStartupBackup: true })
    const dbB = new VaultDatabase(dirB, 'Win', { deferStartupBackup: true })
    try {
      const rA = dbA.createReminder({ title: 'Mac 待办', remindAt: Date.now() + 60_000 })
      const rB = dbB.createReminder({ title: 'Win 待办', remindAt: Date.now() + 120_000 })

      const snapA = dbA.createSnapshot(true).path
      const snapB = dbB.createSnapshot(true).path
      const mergedPath = path.join(outDir, 'merged.sqlite')

      mergeSqliteDatabases({
        localDbPath: snapA,
        remoteDbPath: snapB,
        outputDbPath: mergedPath
      })

      // Open merged snapshot into a fresh vault to verify both devices' reminders survived
      const dirC = makeTempDir('mv-rem-c-')
      fs.mkdirSync(path.join(dirC, 'data'), { recursive: true })
      fs.copyFileSync(mergedPath, path.join(dirC, 'data', 'notes.sqlite'))
      const dbC = new VaultDatabase(dirC, 'Merged', { deferStartupBackup: true })
      try {
        const all = dbC.listReminders({ includeDone: true })
        const ids = all.map((r) => r.id)
        expect(ids).toContain(rA.id)
        expect(ids).toContain(rB.id)
      } finally {
        dbC.close()
      }
    } finally {
      dbA.close()
      dbB.close()
    }
  })
})
