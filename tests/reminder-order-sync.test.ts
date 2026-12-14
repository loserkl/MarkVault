import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultGitConfig } from '../src/main/core/configStore'
import { VaultDatabase } from '../src/main/core/database'
import { cloneVaultFromGit, GitSyncService } from '../src/main/core/gitSync'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'

const cleanup: Array<() => void> = []
afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
})

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-order-'))
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function open(root: string, name: string, snapshot?: string) {
  const dir = path.join(root, name)
  if (snapshot) {
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true })
    fs.copyFileSync(snapshot, path.join(dir, 'data', 'notes.sqlite'))
  }
  const db = new VaultDatabase(dir, name, { deferStartupBackup: true })
  cleanup.push(() => { if (!db.isClosed()) db.close() })
  return db
}

function service(db: VaultDatabase, remoteUrl: string) {
  const config = { ...defaultGitConfig(), remoteUrl, branch: 'main', authType: 'none' as const }
  const sync = new GitSyncService({ db, getConfig: () => config, getToken: () => '', useWorker: false })
  cleanup.push(() => sync.stopScheduler())
  return async () => {
    const res = await sync.syncNow('manual')
    expect(res.ok, res.message).toBe(true)
    return res.status
  }
}

async function pair() {
  const root = makeRoot()
  const remoteUrl = path.join(root, 'remote.git')
  execFileSync('git', ['init', '--bare', '-b', 'main', remoteUrl])
  const a = open(root, 'a')
  const time = Date.now() - 60_000
  const ids = ['complete', 'rename', 'delete', 'keep'].map((title, i) =>
    a.createReminder({ title, mode: 'todo' }, time + i).id
  )
  const interval = a.createReminder({
    title: 'timer', mode: 'interval', intervalMinutes: 60, remindAt: Date.now() + 3_600_000
  })
  const syncA = service(a, remoteUrl)
  await syncA()
  await cloneVaultFromGit({ remoteUrl, branch: 'main', authType: 'none', targetDir: path.join(root, 'b') })
  const b = open(root, 'b')
  return { root, remoteUrl, a, b, syncA, syncB: service(b, remoteUrl), ids, timer: interval.id }
}

describe('Reminder order is independent of edits', () => {
  it.each(['edit-first', 'sort-first'])('keeps changes on both devices, %s', async (direction) => {
    const { root, a, b, syncA, syncB, ids, timer } = await pair()
    a.toggleReminderDone(ids[0], true)
    a.updateReminder(ids[1], { title: 'renamed' })
    a.deleteReminder(ids[2])
    a.updateReminder(timer, { isPaused: true })
    b.reorderReminders([...ids, timer], Date.now() + 1000)
    const [first, second] = direction === 'edit-first' ? [syncA, syncB] : [syncB, syncA]
    await first()
    await second()
    await first()
    for (let i = 0; i < 2; i++) {
      expect(await second()).toBe('noop')
      expect(await first()).toBe('noop')
    }
    for (const db of [a, b]) {
      db.close()
      const check = open(root, db.deviceName)
      expect(check.getReminder(ids[0])?.isDone).toBe(true)
      expect(check.getReminder(ids[1])?.title).toBe('renamed')
      expect(check.listReminders().map(r => r.id)).not.toContain(ids[2])
      expect(check.getReminder(timer)?.isPaused).toBe(true)
      expect(check.listReminders({ includeDone: false }).map(r => r.id)).toEqual([ids[1], ids[3], timer])
      expect(check.restoreReminder(ids[2])).toBe(true)
    }
  })

  it('keeps the business clock, tracks pending changes, and rolls back on version write failure', () => {
    const db = open(makeRoot(), 'clock')
    const t = Date.now() - 10_000
    const r = db.createReminder({ title: 'clock' }, t)
    db.createSnapshot(true)
    const version = db.getDataVersion()
    const raw = new Database(db.paths.workingDb)
    try {
      raw.exec("CREATE TRIGGER rejectVersion BEFORE UPDATE OF value ON app_meta WHEN NEW.key='data_version' BEGIN SELECT RAISE(ABORT,'fail version'); END")
      expect(() => db.reorderReminders([r.id])).toThrow('fail version')
      expect(db.getReminder(r.id)?.sortOrder).toBeNull()
      raw.exec('DROP TRIGGER rejectVersion')
    } finally {
      raw.close()
    }
    expect(db.reorderReminders([r.id])).toBe(1)
    expect(db.getReminder(r.id)?.updatedAt).toBe(t)
    expect(db.hasUnsnapshottedChanges()).toBe(true)
    expect(db.reorderReminders([r.id])).toBe(0)
    expect(db.getDataVersion()).toBe(version + 1)
  })

  it('keeps a later explicit undo even when the other device both sorts and edits', async () => {
    const { a, b, ids, syncA, syncB } = await pair()
    a.reorderReminders(ids)
    a.toggleReminderDone(ids[0], true)
    a.deleteReminder(ids[1])
    await syncA()
    b.toggleReminderDone(ids[0], true)
    b.toggleReminderDone(ids[0], false)
    b.deleteReminder(ids[1])
    expect(b.restoreReminder(ids[1])).toBe(true)
    await syncB()
    await syncA()
    for (const db of [a, b]) {
      expect(db.getReminder(ids[0])?.isDone).toBe(false)
      expect(db.getReminder(ids[1])?.sortOrder).toBe(20)
    }
  })

  it('keeps device-local snooze when only a remote order is fast-forwarded', async () => {
    const { a, timer, syncA, syncB, b, ids } = await pair()
    const snooze = a.snoozeReminder(timer, 5)
    expect(snooze.snoozeUntil).not.toBeNull()
    b.reorderReminders([...ids, timer])
    await syncB()
    await syncA()
    expect(a.getReminder(timer)?.snoozeUntil).toBe(snooze.snoozeUntil)
    expect(a.getReminder(timer)?.sortOrder).toBe(50)
    expect(await syncB()).toBe('noop')
    b.updateReminder(timer, { isPaused: true })
    await syncB()
    await syncA()
    expect(a.getReminder(timer)?.snoozeUntil).toBeNull()
    expect(a.claimDueReminders(snooze.snoozeUntil! + 1000)).toEqual([])
  })

  it('does not notify twice after remote sorting and still notifies for a new schedule', async () => {
    const { a, b, ids, syncA, syncB } = await pair()
    const due = Date.now() + 60_000
    const item = a.createReminder({ title: 'call', mode: 'scheduled', remindAt: due })
    await syncA()
    await syncB()
    expect(a.claimDueReminders(due).map(r => r.id)).toEqual([item.id])
    b.reorderReminders([item.id, ...ids])
    await syncB()
    await syncA()
    expect(a.claimDueReminders(due + 1)).toEqual([])
    b.updateReminder(item.id, { remindAt: due + 60_000 })
    await syncB()
    await syncA()
    expect(a.claimDueReminders(due + 60_000).map(r => r.id)).toEqual([item.id])
  })

  it('recovers known ranks from HEAD when a legacy fast-forward drops the column', async () => {
    const { root, a, b, syncA, syncB, ids } = await pair()
    b.reorderReminders(ids)
    await syncB()
    await syncA()
    a.updateReminder(ids[1], { title: 'legacy edit' })
    a.deleteReminder(ids[2])
    a.createSnapshot(true)
    // Simulate the shape produced by the v0.2.3 merger without changing either working DB.
    const incoming = new Database(a.paths.snapshotDb)
    try { incoming.exec('ALTER TABLE reminders DROP COLUMN sort_order') } finally { incoming.close() }
    await syncA()
    await syncB()
    expect(b.getReminder(ids[1])?.title).toBe('legacy edit')
    expect(b.listReminders().map(r => r.id)).not.toContain(ids[2])
    expect(b.getReminder(ids[1])?.sortOrder).toBe(20)
    await syncA()
    expect(a.getReminder(ids[1])?.sortOrder).toBe(20)
    expect(await syncB()).toBe('noop')
    expect(await syncA()).toBe('noop')
    b.close()
    expect(open(root, 'b').getReminder(ids[1])?.sortOrder).toBe(20)
  })

  it('uses the published order when a third, out-of-date device pulls a legacy merge first', async () => {
    const { root, remoteUrl, a, b, ids, syncA, syncB } = await pair()
    b.reorderReminders([...ids].reverse())
    await syncB()
    await cloneVaultFromGit({ remoteUrl, branch: 'main', authType: 'none', targetDir: path.join(root, 'c') })
    const c = open(root, 'c')
    const syncC = service(c, remoteUrl)
    b.reorderReminders(ids)
    await syncB()
    // Construct the two-parent history of a legacy merge in the disposable vault.
    a.updateReminder(ids[0], { title: 'legacy edit' })
    a.createSnapshot(true)
    const legacy = new Database(a.paths.snapshotDb)
    try { legacy.exec('ALTER TABLE reminders DROP COLUMN sort_order') } finally { legacy.close() }
    const git = (...args: string[]) => execFileSync('git', args, { cwd: a.paths.root })
    git('add', 'data/notes.sqlite')
    git('commit', '-qm', 'legacy edit')
    git('fetch', '-q', 'origin')
    git('merge', '-q', '--no-ff', '-s', 'ours', 'origin/main', '-m', 'legacy merge')
    await syncA()
    await syncC()
    await syncB()
    for (const db of [b, c]) {
      expect(db.getReminder(ids[0])?.title).toBe('legacy edit')
      expect(db.getReminder(ids[0])?.sortOrder).toBe(10)
      expect(db.getReminder(ids[3])?.sortOrder).toBe(40)
    }
    expect(await syncC()).toBe('noop')
  })

  it('merges old timestamped reorders, ordinary edits and conflicting orders independently', () => {
    const root = makeRoot()
    const db = open(root, 'base')
    const t = Date.now() - 20_000
    const ids = ['one', 'two', 'three'].map((title, i) => db.createReminder({ title }, t + i).id)
    db.reorderReminders(ids, t + 10)
    const base = db.createSnapshot(true).path
    const a = open(root, 'edit', base)
    const b = open(root, 'sort', base)
    a.updateReminder(ids[0], { title: 'renamed' }, t + 100)
    b.reorderReminders([ids[2], ids[0], ids[1]], t + 200)
    const left = a.createSnapshot(true).path
    const right = b.createSnapshot(true).path
    const raw = new Database(right)
    try { raw.prepare("UPDATE reminders SET updated_at=?, updated_by='old'").run(t + 200) } finally { raw.close() }
    let n = 0
    function merge(localDbPath: string, remoteDbPath: string, baseDbPath: string | null = base) {
      const outputDbPath = path.join(root, 'merged-' + ++n + '.sqlite')
      mergeSqliteDatabases({ localDbPath, remoteDbPath, baseDbPath, outputDbPath })
      const check = open(root, 'result-' + n, outputDbPath)
      return check.listReminders().map(r => [r.title, r.sortOrder])
    }
    const expected = [['three', 10], ['renamed', 20], ['two', 30]]
    expect(merge(left, right)).toEqual(expected)
    expect(merge(right, left)).toEqual(expected)
    // Two devices reorder the same group concurrently. Both merge directions must
    // produce one complete permutation and preserve the actual title edit.
    a.reorderReminders([ids[1], ids[0], ids[2]])
    const sortedLeft = a.createSnapshot(true).path
    const result = merge(sortedLeft, right)
    expect(result).toEqual(merge(right, sortedLeft))
    expect(result.map(row => row[1])).toEqual([10, 20, 30])
    expect(result.map(row => row[0])).toContain('renamed')
    const c = open(root, 'without-base', base)
    c.updateReminder(ids[0], { title: 'latest' }, t + 150)
    const legacy = c.createSnapshot(true).path
    const old = new Database(legacy)
    try { old.exec('ALTER TABLE reminders DROP COLUMN sort_order') } finally { old.close() }
    expect(merge(legacy, sortedLeft, null)).toContainEqual(['latest', 20])
    expect(merge(sortedLeft, legacy, null)).toContainEqual(['latest', 20])
  })
})
