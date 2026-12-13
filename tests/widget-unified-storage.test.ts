import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'

const tempDirs: string[] = []

function createTempVault(): VaultDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-unified-widget-'))
  tempDirs.push(dir)
  return new VaultDatabase(dir, 'test-device')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Desktop widget & main vault unified storage', () => {
  it('surfaces plain todos created in widget alongside scheduled reminders when includeUnscheduled is enabled', () => {
    const db = createTempVault()
    try {
      const now = Date.now()
      const tomorrowMidnight = now + 12 * 3_600_000
      const nextWeek = now + 7 * 86_400_000

      const plainTodo = db.createReminder({ title: '桌面小工具普通待办', mode: 'todo', remindAt: null }, now)
      const todayScheduled = db.createReminder(
        { title: '今日会议提醒', mode: 'scheduled', remindAt: now + 3_600_000 },
        now
      )
      db.createReminder({ title: '下周远期提醒', mode: 'scheduled', remindAt: nextWeek }, now)

      const unifiedHome = db.listReminders({
        includeDone: false,
        dueBefore: tomorrowMidnight,
        includeUnscheduled: true,
        excludePaused: true,
        limit: 5
      })
      expect(unifiedHome.map((r) => r.id)).toEqual([todayScheduled.id, plainTodo.id])

      const scheduledOnly = db.listReminders({
        includeDone: false,
        scheduledOnly: true,
        dueBefore: tomorrowMidnight,
        excludePaused: true
      })
      expect(scheduledOnly.map((r) => r.id)).toEqual([todayScheduled.id])
    } finally {
      db.close()
    }
  })

  it('shares note markdown tasks and daily memos in the same working.sqlite vault with bidirectional updates', () => {
    const db = createTempVault()
    try {
      const note = db.createNote({
        title: '上线清单',
        contentMd: '# 上线前核对\n\n- [ ] 核对灰度开关\n- [ ] 检查监控告警\n'
      })

      const tasksBefore = db
        .listNoteTasks({ includeDone: false, limit: 30 })
        .filter((t) => t.noteId === note.id)
      expect(tasksBefore).toHaveLength(2)
      expect(tasksBefore[0].noteId).toBe(note.id)
      expect(tasksBefore[0].text).toBe('核对灰度开关')

      // Checking off from widget writes directly back to the main vault note
      const updated = db.toggleNoteTaskLine(note.id, tasksBefore[0].lineIndex)
      expect(updated?.contentMd).toContain('- [x] 核对灰度开关')
      expect(
        db
          .listNoteTasks({ includeDone: false, limit: 30 })
          .filter((t) => t.noteId === note.id)
          .map((t) => t.text)
      ).toEqual(['检查监控告警'])

      // Daily memo writes into the same vault's 日常日记 note
      const memoRes = db.appendDailyMemo('和小工具共用同一个笔记仓库')
      const persistedNote = db.getNote(memoRes.note.id)
      expect(persistedNote?.contentMd).toContain('和小工具共用同一个笔记仓库')
      const summary = db.getDailySummary()
      expect(summary.noteId).toBe(memoRes.note.id)
      expect(summary.memos.some((m) => m.text === '和小工具共用同一个笔记仓库')).toBe(true)
    } finally {
      db.close()
    }
  })
})
