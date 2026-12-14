import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { CURRENT_SCHEMA_VERSION } from '../src/main/core/schema'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import {
  dropEdgeAtPointerY,
  moveIndexStep,
  moveIndexToFront,
  moveItemStepById,
  moveItemToFrontById,
  reorderArrayById,
  reorderArrayByIndex
} from '../src/renderer/src/components/widget/widgetOrder'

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

describe('Widget order pure helpers', () => {
  it('computes drop edge from pointer Y midpoint', () => {
    expect(dropEdgeAtPointerY({ top: 100, height: 40 }, 119)).toBe('top')
    expect(dropEdgeAtPointerY({ top: 100, height: 40 }, 120)).toBe('bottom')
    expect(dropEdgeAtPointerY({ top: 100, height: 40 }, 135)).toBe('bottom')
  })

  it('reorders items by id and detects no-op drops accurately', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

    // Move d before a -> [d, a, b, c]
    expect(reorderArrayById(items, 'd', 'a', 'top')?.map((x) => x.id)).toEqual(['d', 'a', 'b', 'c'])
    // Move a after c -> [b, c, a, d]
    expect(reorderArrayById(items, 'a', 'c', 'bottom')?.map((x) => x.id)).toEqual(['b', 'c', 'a', 'd'])
    // No-op: dragging a to top of b (already right before b)
    expect(reorderArrayById(items, 'a', 'b', 'top')).toBeNull()
    // No-op: dragging b to bottom of a (already right after a)
    expect(reorderArrayById(items, 'b', 'a', 'bottom')).toBeNull()
    // No-op: dropping onto itself
    expect(reorderArrayById(items, 'b', 'b', 'top')).toBeNull()
  })

  it('moves items to front or one step up/down by id and by index', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(moveItemToFrontById(items, 'a')).toBeNull()
    expect(moveItemToFrontById(items, 'c')?.map((x) => x.id)).toEqual(['c', 'a', 'b'])
    expect(moveItemStepById(items, 'c', -1)?.map((x) => x.id)).toEqual(['a', 'c', 'b'])
    expect(moveItemStepById(items, 'a', -1)).toBeNull()
    expect(moveItemStepById(items, 'c', 1)).toBeNull()
    expect(moveItemStepById(items, 'a', 1)?.map((x) => x.id)).toEqual(['b', 'a', 'c'])

    const memos = ['m0', 'm1', 'm2']
    expect(moveIndexToFront(memos, 0)).toBeNull()
    expect(moveIndexToFront(memos, 2)).toEqual({ items: ['m2', 'm0', 'm1'], indices: [2, 0, 1] })
    expect(moveIndexStep(memos, 1, -1)).toEqual({ items: ['m1', 'm0', 'm2'], indices: [1, 0, 2] })
    expect(reorderArrayByIndex(memos, 2, 0, 'top')).toEqual({
      items: ['m2', 'm0', 'm1'],
      indices: [2, 0, 1]
    })
    expect(reorderArrayByIndex(memos, 0, 1, 'top')).toBeNull()
  })
})

describe('Reminder sort_order persistence, legacy upgrade & sync merge', () => {
  it('persists custom order across reopen and lets plain todos sit ahead of scheduled reminders', () => {
    const dir = makeTempDir('mv-rem-order-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      const now = Date.now()
      const scheduled = db.createReminder(
        { title: '下午 3 点开会', mode: 'scheduled', remindAt: now + 3_600_000 },
        now
      )
      const todo1 = db.createReminder({ title: '普通待办 A', mode: 'todo' }, now + 1000)
      const todo2 = db.createReminder({ title: '重点待办 B', mode: 'todo' }, now + 2000)

      // Default order before manual sort: scheduled first, then newest plain todo
      expect(db.listReminders({ includeDone: false }).map((r) => r.id)).toEqual([
        scheduled.id,
        todo2.id,
        todo1.id
      ])

      // Move plain todo2 to front ahead of scheduled reminder
      const changed = db.reorderReminders([todo2.id, scheduled.id, todo1.id], now + 5000)
      expect(changed).toBe(3)
      expect(db.listReminders({ includeDone: false }).map((r) => r.id)).toEqual([
        todo2.id,
        scheduled.id,
        todo1.id
      ])

      // Re-applying identical order is a clean no-op
      expect(db.reorderReminders([todo2.id, scheduled.id, todo1.id], now + 6000)).toBe(0)

      // New reminder created later (sort_order = NULL) does not displace manually front-ordered items
      const todo3 = db.createReminder({ title: '后续新增待办', mode: 'todo' }, now + 7000)
      expect(db.listReminders({ includeDone: false }).map((r) => r.id)).toEqual([
        todo2.id,
        scheduled.id,
        todo1.id,
        todo3.id
      ])
    } finally {
      db.close()
    }

    // Reopen database from disk to verify persistence
    const reopened = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      expect(reopened.listReminders({ includeDone: false }).map((r) => r.title)).toEqual([
        '重点待办 B',
        '下午 3 点开会',
        '普通待办 A',
        '后续新增待办'
      ])
    } finally {
      reopened.close()
    }
  })

  it('preserves reminder sort_order across sqliteMerger cross-device sync and upgrades legacy DBs', () => {
    const dirA = makeTempDir('mv-rem-order-a-')
    const dirB = makeTempDir('mv-rem-order-b-')
    const outDir = makeTempDir('mv-rem-order-out-')

    const dbA = new VaultDatabase(dirA, 'Mac', { deferStartupBackup: true })
    const dbB = new VaultDatabase(dirB, 'Win', { deferStartupBackup: true })
    try {
      const now = Date.now()
      const r1 = dbA.createReminder({ title: '第一项', mode: 'todo' }, now)
      const r2 = dbA.createReminder({ title: '第二项', mode: 'todo' }, now + 1000)
      dbA.reorderReminders([r1.id, r2.id], now + 2000)

      const snapA = dbA.createSnapshot(true).path
      const snapB = dbB.createSnapshot(true).path
      const mergedPath = path.join(outDir, 'merged.sqlite')
      mergeSqliteDatabases({ localDbPath: snapA, remoteDbPath: snapB, outputDbPath: mergedPath })

      const dirC = makeTempDir('mv-rem-order-c-')
      fs.mkdirSync(path.join(dirC, 'data'), { recursive: true })
      fs.copyFileSync(mergedPath, path.join(dirC, 'data', 'notes.sqlite'))
      const dbC = new VaultDatabase(dirC, 'Merged', { deferStartupBackup: true })
      try {
        const list = dbC.listReminders({ includeDone: false })
        expect(list.map((r) => r.id)).toEqual([r1.id, r2.id])
        expect(list.map((r) => r.sortOrder)).toEqual([10, 20])
      } finally {
        dbC.close()
      }
    } finally {
      dbA.close()
      dbB.close()
    }

    // Legacy database missing sort_order column upgrades transparently without bumping schema_version
    const legacyDir = makeTempDir('mv-rem-order-legacy-')
    const localDir = path.join(legacyDir, '.local')
    fs.mkdirSync(localDir, { recursive: true })
    const raw = new Database(path.join(localDir, 'working.sqlite'))
    try {
      raw.exec(`
        CREATE TABLE folders (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE notes (
          id TEXT PRIMARY KEY, folder_id TEXT NULL, title TEXT NOT NULL,
          content_md TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
          content_hash TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
          word_count INTEGER NOT NULL DEFAULT 0, is_pinned INTEGER NOT NULL DEFAULT 0,
          is_favorite INTEGER NOT NULL DEFAULT 0, is_conflict_copy INTEGER NOT NULL DEFAULT 0,
          conflict_source_id TEXT NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
          deleted_at INTEGER NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          updated_by TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#3b82f6', is_deleted INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
        CREATE TABLE note_tags (note_id TEXT NOT NULL, tag_id TEXT NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (note_id, tag_id));
        CREATE TABLE attachments (id TEXT PRIMARY KEY, rel_path TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL DEFAULT '', sha256 TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL DEFAULT 'application/octet-stream', size_bytes INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE note_attachments (note_id TEXT NOT NULL, attachment_id TEXT NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (note_id, attachment_id));
        CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE reminders (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
          note_id TEXT NULL, remind_at INTEGER NULL, repeat_rule TEXT NOT NULL DEFAULT 'none',
          priority INTEGER NOT NULL DEFAULT 0, is_done INTEGER NOT NULL DEFAULT 0,
          done_at INTEGER NULL, notified_at INTEGER NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT ''
        );
      `)
    } finally {
      raw.close()
    }
    const upgraded = new VaultDatabase(legacyDir, 'Upgraded', { deferStartupBackup: true })
    try {
      expect(upgraded.getMeta('schema_version')).toBe(String(CURRENT_SCHEMA_VERSION))
      const a = upgraded.createReminder({ title: '旧库待办 1', mode: 'todo' })
      const b = upgraded.createReminder({ title: '旧库待办 2', mode: 'todo' })
      expect(upgraded.reorderReminders([a.id, b.id])).toBe(2)
      expect(upgraded.listReminders({ includeDone: false }).map((r) => r.id)).toEqual([a.id, b.id])
    } finally {
      upgraded.close()
    }
  })
})

describe('Daily memo lossless markdown reordering', () => {
  it('reorders single-line and multi-line memos in 闪念记录 without disturbing surrounding sections or code fences', () => {
    const dir = makeTempDir('mv-memo-order-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    try {
      const dateKey = '2026-12-14'
      const { note } = db.openOrCreateDailyNote(dateKey)
      db.updateNote(note.id, {
        contentMd: [
          '## 今日计划',
          '',
          '- [ ] 审核方案',
          '',
          '## 闪念记录',
          '',
          '- **09:10** 第一条普通闪念',
          '- **10:20** 第二条多行闪念',
          '  第二行补充细节',
          '  ',
          '  - **10:25** 内嵌子项',
          '- **11:30** 第三条重点闪念',
          '```text',
          '- **11:35** 代码块内日志不参与排序',
          '```',
          '',
          '## 日终小结',
          '',
          '保留原样'
        ].join('\n')
      })

      // Initial display order is newest-first: [11:30, 10:20, 09:10]
      expect(db.getDailySummary(dateKey).memos.map((m) => m.time)).toEqual(['11:30', '10:20', '09:10'])

      // Move display index 2 (09:10) to front -> desired display order [2, 0, 1] => [09:10, 11:30, 10:20]
      const res = db.reorderDailyMemos([2, 0, 1], dateKey)
      expect(res?.changed).toBe(true)
      expect(res?.memos.map((m) => m.time)).toEqual(['09:10', '11:30', '10:20'])
      expect(res?.memos[2].text).toBe('第二条多行闪念\n第二行补充细节\n\n- **10:25** 内嵌子项')

      // Surrounding sections & code fence remain intact verbatim
      const md = db.getNote(note.id)!.contentMd
      expect(md).toContain('## 今日计划\n\n- [ ] 审核方案')
      expect(md).toContain('```text\n- **11:35** 代码块内日志不参与排序\n```')
      expect(md).toContain('## 日终小结\n\n保留原样')

      // Invalid permutation or identity does not mutate the note
      expect(db.reorderDailyMemos([0, 1, 2], dateKey)?.changed).toBe(false)
      expect(db.reorderDailyMemos([0, 0, 1], dateKey)?.changed).toBe(false)
      expect(db.reorderDailyMemos([0, 1], dateKey)?.changed).toBe(false)
    } finally {
      db.close()
    }
  })
})

describe('Widget drag-and-drop & move-to-front UI wiring', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

  it('wires drag handles, drop indicators, and move-to-front arrow in ReminderRow, WidgetTodos, and WidgetMemos', () => {
    const row = read('src/renderer/src/components/widget/ReminderRow.tsx')
    const todos = read('src/renderer/src/components/widget/WidgetTodos.tsx')
    const memos = read('src/renderer/src/components/widget/WidgetMemos.tsx')
    const css = read('src/renderer/src/styles/components.css')

    expect(row).toContain('ArrowUpToLine')
    expect(row).toContain('GripVertical')
    expect(row).toContain('label="移到最前"')
    expect(row).toContain('data-widget-drag-item')
    expect(row).toContain('data-widget-drop-edge')

    expect(todos).toContain('reorderReminders')
    expect(todos).toContain('handleMoveToFront')
    expect(todos).toContain('label="移到最前"')
    expect(todos).toContain('label="上移一位"')
    expect(todos).toContain('label="下移一位"')

    expect(memos).toContain('reorderDailyMemos')
    expect(memos).toContain('ArrowUpToLine')
    expect(memos).toContain('GripVertical')
    expect(memos).toContain('label="移到最前"')

    expect(css).toContain("[data-widget-drop-edge='top']::before")
    expect(css).toContain("[data-widget-drop-edge='bottom']::before")
  })
})
