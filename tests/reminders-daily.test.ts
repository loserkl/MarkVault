import fs from 'fs'
import os from 'os'
import path from 'path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { ReminderScheduler } from '../src/main/core/reminderScheduler'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import { previewNextOccurrences } from '../src/shared/reminderSchedule'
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

  it('fires 3 consecutive interval occurrences without clicking Done and snoozes without drifting next slot (Example 1)', () => {
    const dir = makeTempDir('mv-int-1-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      // Monday 2026-12-14 09:00 local
      const tCreate = new Date(2026, 11, 14, 9, 0, 0, 0).getTime()
      const t0945 = new Date(2026, 11, 14, 9, 45, 0, 0).getTime()
      const t0950 = new Date(2026, 11, 14, 9, 50, 0, 0).getTime()
      const t1030 = new Date(2026, 11, 14, 10, 30, 0, 0).getTime()
      const t1115 = new Date(2026, 11, 14, 11, 15, 0, 0).getTime()
      const t1200 = new Date(2026, 11, 14, 12, 0, 0, 0).getTime()

      const created = db.createReminder(
        {
          title: '起身活动',
          mode: 'interval',
          remindAt: t0945,
          anchorAt: t0945,
          intervalMinutes: 45,
          intervalDays: 'weekdays',
          windowStartMin: 9 * 60,
          windowEndMin: 18 * 60
        },
        tCreate
      )
      expect(created.mode).toBe('interval')
      expect(created.remindAt).toBe(t0945)

      // Preview next 3 occurrences matches exact grid [09:45, 10:30, 11:15]
      expect(
        previewNextOccurrences(
          {
            intervalMinutes: 45,
            daysRule: 'weekdays',
            windowStartMin: 540,
            windowEndMin: 1080,
            anchorAt: t0945
          },
          tCreate,
          3
        )
      ).toEqual([t0945, t1030, t1115])

      let fakeNow = t0945
      const fired: Array<{ id: string; at: number | null }> = []
      const scheduler = new ReminderScheduler({
        db,
        nowFn: () => fakeNow,
        onDue: (items) => items.forEach((i) => fired.push({ id: i.id, at: i.remindAt }))
      })

      // 1) 09:45 fires -> DB automatically advances remindAt to 10:30 even without clicking Done!
      scheduler.flushDue()
      expect(fired).toEqual([{ id: created.id, at: t0945 }])
      expect(db.getReminder(created.id)?.remindAt).toBe(t1030)

      // Snooze 5 minutes at 09:45 -> fires one-off at 09:50 WITHOUT moving 10:30!
      const snoozeRes = db.snoozeReminderWithResult(created.id, 5, { occurrenceAt: t0945 }, t0945)
      expect(snoozeRes.mergedIntoNext).toBe(false)
      expect(snoozeRes.item.snoozeUntil).toBe(t0950)
      expect(snoozeRes.item.remindAt).toBe(t1030)
      expect(db.getNextDueReminderAt()).toBe(t0950)

      // 2) 09:50 snooze fires once -> snooze cleared, next due is still 10:30
      fakeNow = t0950
      scheduler.flushDue()
      expect(fired.length).toBe(2)
      expect(db.getReminder(created.id)?.snoozeUntil).toBeNull()
      expect(db.getReminder(created.id)?.remindAt).toBe(t1030)
      expect(db.getNextDueReminderAt()).toBe(t1030)

      // 3) 10:30 fires (even though user ignored previous alerts) -> DB advances to 11:15
      fakeNow = t1030
      scheduler.flushDue()
      expect(fired[2]).toEqual({ id: created.id, at: t1030 })
      expect(db.getReminder(created.id)?.remindAt).toBe(t1115)

      // 4) Stale click on old 09:45 notification after 10:30 already fired must be ignored!
      const stale = db.completeReminderOccurrence(
        created.id,
        { occurrenceAt: t0945, scheduleVersion: created.scheduleVersion },
        t1030 + 60_000
      )
      expect(stale.applied).toBe(false)
      expect(stale.staleReason).toContain('过期')

      // 5) 11:15 fires -> DB advances to 12:00
      fakeNow = t1115
      scheduler.flushDue()
      expect(fired[3]).toEqual({ id: created.id, at: t1115 })
      expect(db.getReminder(created.id)?.remindAt).toBe(t1200)

      scheduler.stop()
    } finally {
      db.close()
    }
  })

  it('skips exclusive end boundary & weekends cleanly and merges out-of-window snooze (Example 2)', () => {
    const dir = makeTempDir('mv-int-2-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      // Friday 2026-12-18 17:15 -> 18:00 is exclusive end -> next valid is Monday 2026-12-21 09:00
      const fri1715 = new Date(2026, 11, 18, 17, 15, 0, 0).getTime()
      const fri1758 = new Date(2026, 11, 18, 17, 58, 0, 0).getTime()
      const mon0900 = new Date(2026, 11, 21, 9, 0, 0, 0).getTime()

      const item = db.createReminder(
        {
          title: '起身活动',
          mode: 'interval',
          remindAt: fri1715,
          anchorAt: fri1715,
          intervalMinutes: 45,
          intervalDays: 'weekdays',
          windowStartMin: 9 * 60,
          windowEndMin: 18 * 60
        },
        fri1715 - 60_000
      )

      const claimed = db.claimDueReminders(fri1715)
      expect(claimed.length).toBe(1)
      expect(claimed[0].remindAt).toBe(fri1715)
      expect(db.getReminder(item.id)?.remindAt).toBe(mon0900)

      // Snooze at Fri 17:58 by 5 min (18:03 -> outside 09:00-18:00) merges into Mon 09:00
      const snooze = db.snoozeReminderWithResult(item.id, 5, undefined, fri1758)
      expect(snooze.mergedIntoNext).toBe(true)
      expect(snooze.effectiveAt).toBe(mon0900)
      expect(snooze.item.snoozeUntil).toBeNull()
    } finally {
      db.close()
    }
  })

  it('prevents sleep/restart notification floods and supports pause/resume/stop cleanly', () => {
    const dir = makeTempDir('mv-int-sleep-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      const mon0945 = new Date(2026, 11, 14, 9, 45, 0, 0).getTime()
      const mon1245 = new Date(2026, 11, 14, 12, 45, 0, 0).getTime()
      const mon1310 = new Date(2026, 11, 14, 13, 10, 0, 0).getTime()
      const mon1330 = new Date(2026, 11, 14, 13, 30, 0, 0).getTime()
      const sat1100 = new Date(2026, 11, 19, 11, 0, 0, 0).getTime()
      const monNext0900 = new Date(2026, 11, 21, 9, 0, 0, 0).getTime()

      const item = db.createReminder(
        {
          title: '喝水',
          mode: 'interval',
          remindAt: mon0945,
          anchorAt: mon0945,
          intervalMinutes: 45,
          intervalDays: 'weekdays',
          windowStartMin: 9 * 60,
          windowEndMin: 18 * 60
        },
        mon0945 - 60_000
      )

      // Slept across 09:45, 10:30, 11:15, 12:00, 12:45 -> waking at 13:10 fires ONLY ONE catch-up (12:45) and sets next 13:30
      const wakeCatchup = db.claimDueReminders(mon1310)
      expect(wakeCatchup.length).toBe(1)
      expect(wakeCatchup[0].remindAt).toBe(mon1245)
      expect(db.getReminder(item.id)?.remindAt).toBe(mon1330)

      // Waking on Saturday 11:00 (out of Mon-Fri window) fires ZERO alerts and silently jumps to Monday 09:00
      const weekendWake = db.claimDueReminders(sat1100)
      expect(weekendWake.length).toBe(0)
      expect(db.getReminder(item.id)?.remindAt).toBe(monNext0900)

      // Pause excludes from scheduler & lightweight today query; resume recalculates future valid slot
      const paused = db.setReminderPaused(item.id, true, monNext0900 - 30_000)
      expect(paused.isPaused).toBe(true)
      expect(db.getNextDueReminderAt()).toBeNull()
      expect(db.listReminders({ includeDone: false, excludePaused: true, limit: 3 })).toEqual([])

      const resumed = db.setReminderPaused(item.id, false, monNext0900 + 5 * 60_000)
      expect(resumed.isPaused).toBe(false)
      expect(resumed.remindAt).toBe(new Date(2026, 11, 21, 9, 45, 0, 0).getTime())

      // Stop repeat cleanly finishes the reminder
      const stopped = db.stopIntervalReminder(item.id, monNext0900 + 10 * 60_000)
      expect(stopped.isDone).toBe(true)
      expect(db.getNextDueReminderAt()).toBeNull()
    } finally {
      db.close()
    }
  })

  it('migrates legacy 14-column reminders table and prevents local interval ticks from clobbering remote plan edits during merge', () => {
    // 1) Legacy DB migration check (start from valid DB, replace reminders with legacy 14-column table, then reopen)
    const legacyDir = makeTempDir('mv-legacy-rem-')
    const seed = new VaultDatabase(legacyDir, 'OldMac', { deferStartupBackup: true })
    const legacyDbPath = seed.paths.workingDb
    seed.close()
    const raw = new Database(legacyDbPath)
    const now = Date.now()
    raw.exec(`
      DROP TABLE reminders;
      CREATE TABLE reminders (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        note_id TEXT NULL,
        remind_at INTEGER NULL,
        repeat_rule TEXT NOT NULL DEFAULT 'none',
        priority INTEGER NOT NULL DEFAULT 0,
        is_done INTEGER NOT NULL DEFAULT 0,
        done_at INTEGER NULL,
        notified_at INTEGER NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        updated_by TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO reminders VALUES ('r-timed', '旧定时', '', NULL, ${now + 60_000}, 'daily', 0, 0, NULL, NULL, 0, ${now}, ${now}, 'OldMac');
      INSERT INTO reminders VALUES ('r-todo', '旧待办', '', NULL, NULL, 'none', 0, 0, NULL, NULL, 0, ${now}, ${now}, 'OldMac');
    `)
    raw.close()

    const migrated = new VaultDatabase(legacyDir, 'NewMac', { deferStartupBackup: true })
    try {
      expect(migrated.getReminder('r-timed')?.mode).toBe('scheduled')
      expect(migrated.getReminder('r-todo')?.mode).toBe('todo')
    } finally {
      migrated.close()
    }

    // 2) Plan vs delivery separation during cross-device merge
    const dirA = makeTempDir('mv-int-merge-a-')
    const dirB = makeTempDir('mv-int-merge-b-')
    const outDir = makeTempDir('mv-int-merge-out-')
    const dbA = new VaultDatabase(dirA, 'Mac', { deferStartupBackup: true })
    try {
      const t0945 = new Date(2026, 11, 14, 9, 45, 0, 0).getTime()
      const created = dbA.createReminder(
        {
          title: '喝水',
          mode: 'interval',
          remindAt: t0945,
          anchorAt: t0945,
          intervalMinutes: 45,
          intervalDays: 'weekdays',
          windowStartMin: 540,
          windowEndMin: 1080
        },
        t0945 - 60_000
      )
      const baseSnap = dbA.createSnapshot(true).path

      // Seed device B from base snapshot
      fs.mkdirSync(path.join(dirB, 'data'), { recursive: true })
      fs.copyFileSync(baseSnap, path.join(dirB, 'data', 'notes.sqlite'))
      const dbB = new VaultDatabase(dirB, 'Win', { deferStartupBackup: true })
      try {
        // Device B user edits interval to 60 minutes (bumps updated_at + schedule_version)
        dbB.updateReminder(created.id, { intervalMinutes: 60 }, t0945 - 10_000)

        // Device A does NOT edit, only fires an automatic delivery tick at 09:45 (must NOT bump updated_at!)
        dbA.claimDueReminders(t0945)

        const snapA = dbA.createSnapshot(true).path
        const snapB = dbB.createSnapshot(true).path
        const mergedPath = path.join(outDir, 'merged.sqlite')
        mergeSqliteDatabases({
          localDbPath: snapA,
          remoteDbPath: snapB,
          baseDbPath: baseSnap,
          outputDbPath: mergedPath
        })

        const dirVerify = makeTempDir('mv-int-merge-v-')
        fs.mkdirSync(path.join(dirVerify, 'data'), { recursive: true })
        fs.copyFileSync(mergedPath, path.join(dirVerify, 'data', 'notes.sqlite'))
        const dbV = new VaultDatabase(dirVerify, 'Verify', { deferStartupBackup: true })
        try {
          const merged = dbV.getReminder(created.id)!
          expect(merged.mode).toBe('interval')
          // Device B's 60-minute user edit wins cleanly over Device A's local delivery tick!
          expect(merged.intervalMinutes).toBe(60)
          expect(merged.scheduleVersion).toBe(2)
        } finally {
          dbV.close()
        }
      } finally {
        dbB.close()
      }
    } finally {
      dbA.close()
    }
  })

  it('eliminates nested popups in DailyHubModal via inline master-detail editing and keeps reminder editor fixed-height', () => {
    const dailyHubSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/DailyHubModal.tsx'),
      'utf8'
    )
    const sheetSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/ReminderEditorSheet.tsx'),
      'utf8'
    )
    const editorSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/src/components/UnifiedReminderEditor.tsx'),
      'utf8'
    )
    // DailyHubModal embeds UnifiedReminderEditor directly with zero nested ReminderEditorSheet modal
    expect(dailyHubSrc).not.toContain('ReminderEditorSheet')
    expect(dailyHubSrc).toContain('<UnifiedReminderEditor')
    expect(dailyHubSrc).toContain('layout="modal"')
    expect(dailyHubSrc).toContain('heightClass="h-[min(650px,86vh)]"')

    // Standalone ReminderEditorSheet (used from HomeDashboard) stays fixed-height with zero tab-switch jump
    expect(sheetSrc).toContain('widthClass="max-w-[448px]"')
    expect(sheetSrc).toContain('heightClass="h-[min(610px,84vh)]"')
    expect(sheetSrc).toContain('layout="modal"')
    expect(editorSrc).toContain('isModalLayout && reminderMode === \'todo\'')
    expect(editorSrc).toContain('grid-cols-2 gap-2.5')
    expect(editorSrc).toContain('grid-cols-3 gap-1.5')
  })
})
