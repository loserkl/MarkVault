import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { buildExcelForWorkbench, parseExcelForWorkbench } from '../src/main/plugins/officeBridge'
import { GitSyncService } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import { CURRENT_SCHEMA_VERSION, SchemaVersionIncompatibleError } from '../src/main/core/schema'
import type { GitConfig, VaultReloadPayload } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeGitConfig(remoteUrl: string): GitConfig {
  return {
    ...defaultGitConfig(),
    remoteUrl,
    branch: 'main',
    authType: 'none',
    mirrorExportsMd: false
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Architecture & reliability upgrades', () => {
  describe('1. Dedicated history.sqlite isolated from rebuildable search_fts.sqlite', () => {
    it('preserves note_versions and sync_logs when search_fts.sqlite is corrupted and self-healed', () => {
      const vaultDir = makeTempDir('mv-history-iso-')
      const db = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })

      const note = db.createNote({ title: '版本测试', contentMd: '初始内容 12345' })
      db.saveManualNoteVersion(note.id, '重要里程碑快照')
      db.addSyncLog({ status: 'success', changedNotes: 1, message: '首次同步完成', durationMs: 120 })

      expect(fs.existsSync(db.paths.historyDb)).toBe(true)
      expect(db.listNoteVersions(note.id).some((v) => v.reason === '重要里程碑快照')).toBe(true)
      expect(db.listSyncLogs(10).some((l) => l.message === '首次同步完成')).toBe(true)

      // Confirm search_fts.sqlite contains ONLY FTS tables, no note_versions or sync_logs
      const searchInspect = new Database(db.paths.searchDb, { readonly: true })
      const searchTables = (
        searchInspect.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{
          name: string
        }>
      ).map((r) => r.name)
      searchInspect.close()
      expect(searchTables).not.toContain('note_versions')
      expect(searchTables).not.toContain('sync_logs')

      db.close()

      // Corrupt search_fts.sqlite on disk
      fs.writeFileSync(db.paths.searchDb, 'CORRUPTED_FTS_FILE_BYTES_00000000')
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(db.paths.searchDb + suffix)) fs.unlinkSync(db.paths.searchDb + suffix)
      }

      // Reopen -> FTS self-heals automatically while history.sqlite remains 100% intact
      const reopened = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })
      try {
        expect(reopened.listNotes({ search: '初始内容' }).some((n) => n.id === note.id)).toBe(true)
        expect(reopened.listNoteVersions(note.id).some((v) => v.reason === '重要里程碑快照')).toBe(
          true
        )
        expect(reopened.listSyncLogs(10).some((l) => l.message === '首次同步完成')).toBe(true)
        expect(reopened.runHealthCheck().historyDbOk).toBe(true)
      } finally {
        reopened.close()
      }
    })

    it('losslessly migrates legacy note_versions and sync_logs from search_fts.sqlite into history.sqlite', () => {
      const vaultDir = makeTempDir('mv-history-migrate-')
      const db = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })
      const note = db.createNote({ title: '旧库迁移笔记', contentMd: '正文内容' })
      db.close()

      // Simulate legacy vault layout: remove history.sqlite and seed legacy tables inside search_fts.sqlite
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(db.paths.historyDb + suffix)) fs.unlinkSync(db.paths.historyDb + suffix)
      }
      const legacySearch = new Database(db.paths.searchDb)
      legacySearch.exec(`
        CREATE TABLE IF NOT EXISTS note_versions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          note_id TEXT NOT NULL,
          title TEXT NOT NULL,
          content_md TEXT NOT NULL,
          word_count INTEGER NOT NULL DEFAULT 0,
          reason TEXT NOT NULL DEFAULT 'auto',
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          status TEXT NOT NULL,
          commit_hash TEXT NULL,
          changed_notes INTEGER NOT NULL DEFAULT 0,
          conflict_count INTEGER NOT NULL DEFAULT 0,
          message TEXT NOT NULL DEFAULT '',
          duration_ms INTEGER NOT NULL DEFAULT 0,
          synced_at INTEGER NOT NULL
        );
      `)
      legacySearch
        .prepare(
          `INSERT INTO note_versions (note_id, title, content_md, word_count, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(note.id, '旧历史标题', '旧历史正文', 5, '旧版手动快照', 1700000000000)
      legacySearch
        .prepare(
          `INSERT INTO sync_logs (status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run('success', 'abc1234', 2, 0, '旧版同步记录', 88, 1700000005000)
      legacySearch.close()

      // Reopen -> migrates cleanly to history.sqlite and drops legacy tables from search_fts.sqlite
      const migrated = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })
      try {
        const versions = migrated.listNoteVersions(note.id)
        expect(versions.some((v) => v.reason === '旧版手动快照' && v.contentMd === '旧历史正文')).toBe(
          true
        )
        const logs = migrated.listSyncLogs(10)
        expect(logs.some((l) => l.message === '旧版同步记录' && l.commitHash === 'abc1234')).toBe(
          true
        )

        const verifySearch = new Database(migrated.paths.searchDb, { readonly: true })
        const remaining = (
          verifySearch.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{
            name: string
          }>
        ).map((r) => r.name)
        verifySearch.close()
        expect(remaining).not.toContain('note_versions')
        expect(remaining).not.toContain('sync_logs')
      } finally {
        migrated.close()
      }
    })

    it('quarantines a corrupted history.sqlite cleanly instead of blocking vault startup', () => {
      const vaultDir = makeTempDir('mv-history-corrupt-')
      const db = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })
      const note = db.createNote({ title: '主库笔记', contentMd: '重要内容' })
      db.close()

      fs.writeFileSync(db.paths.historyDb, 'CORRUPTED_HISTORY_DB_HEADER_XXXX')
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(db.paths.historyDb + suffix)) fs.unlinkSync(db.paths.historyDb + suffix)
      }

      const recovered = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })
      try {
        expect(recovered.getNote(note.id)?.title).toBe('主库笔记')
        expect(recovered.runHealthCheck().historyDbOk).toBe(true)
        const quarantined = fs
          .readdirSync(recovered.paths.localDir)
          .filter((name) => name.startsWith('history.sqlite.corrupt-'))
        expect(quarantined.length).toBeGreaterThanOrEqual(1)
      } finally {
        recovered.close()
      }
    })

    it('sanitizes illegal Excel worksheet characters in officeBridge without failing', () => {
      const bytes = buildExcelForWorkbench(
        [
          ['列1', '列2'],
          ['A', 'B']
        ],
        'Q1:预算/汇总?[2026]*'
      )
      const parsed = parseExcelForWorkbench(bytes, 'test.xlsx', 0)
      expect(parsed.rows).toEqual([
        ['列1', '列2'],
        ['A', 'B']
      ])
      expect(parsed.sheetName).not.toMatch(/[\\/:*?[\]]/)
    })
  })

  describe('2. Schema version compatibility guard on open, swap, and 3-way merge', () => {
    it('rejects opening a higher-version database without mutating it', () => {
      const vaultDir = makeTempDir('mv-schema-open-')
      const db = new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })
      db.createNote({ title: '测试', contentMd: '正文' })
      db.close()

      // Bump schema_version in working.sqlite to simulate a future MarkVault release
      const future = new Database(db.paths.workingDb)
      future
        .prepare(`UPDATE app_meta SET value = ? WHERE key = 'schema_version'`)
        .run(String(CURRENT_SCHEMA_VERSION + 5))
      future.exec(`CREATE TABLE future_feature_table (id TEXT PRIMARY KEY)`)
      future.close()

      expect(() => new VaultDatabase(vaultDir, 'DeviceA', { deferStartupBackup: true })).toThrow(
        SchemaVersionIncompatibleError
      )

      // Confirm future table & version were NOT altered or downgraded
      const inspect = new Database(db.paths.workingDb, { readonly: true })
      const ver = (
        inspect.prepare(`SELECT value FROM app_meta WHERE key = 'schema_version'`).get() as {
          value: string
        }
      ).value
      const hasFutureTable = Boolean(
        inspect
          .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'future_feature_table'`)
          .get()
      )
      inspect.close()
      expect(ver).toBe(String(CURRENT_SCHEMA_VERSION + 5))
      expect(hasFutureTable).toBe(true)
    })

    it('aborts 3-way merge and working DB swap when remote/source schema_version is newer', () => {
      const dir = makeTempDir('mv-schema-merge-')
      const vaultA = path.join(dir, 'vaultA')
      const vaultB = path.join(dir, 'vaultB')
      const dbA = new VaultDatabase(vaultA, 'A', { deferStartupBackup: true })
      const dbB = new VaultDatabase(vaultB, 'B', { deferStartupBackup: true })

      dbA.createNote({ title: 'A 笔记', contentMd: 'A 内容' })
      dbA.createSnapshot(true)
      dbB.createNote({ title: 'B 笔记', contentMd: 'B 内容' })
      dbB.createSnapshot(true)
      dbB.close()

      // Upgrade B's snapshot to a future schema_version
      const remoteFuture = new Database(dbB.paths.snapshotDb)
      remoteFuture
        .prepare(`UPDATE app_meta SET value = ? WHERE key = 'schema_version'`)
        .run(String(CURRENT_SCHEMA_VERSION + 1))
      remoteFuture.close()

      const outPath = path.join(dir, 'merged.sqlite')
      expect(() =>
        mergeSqliteDatabases({
          localDbPath: dbA.paths.snapshotDb,
          remoteDbPath: dbB.paths.snapshotDb,
          outputDbPath: outPath
        })
      ).toThrow(SchemaVersionIncompatibleError)
      expect(fs.existsSync(outPath)).toBe(false)

      // Also verify swapWorkingDatabaseFromFile refuses to replace live DB with higher-version file
      expect(() => dbA.swapWorkingDatabaseFromFile(dbB.paths.snapshotDb, 'pre-sync')).toThrow(
        /高于当前 MarkVault 支持的最高版本/
      )
      expect(dbA.listNotes({}).some((n) => n.title === 'A 笔记')).toBe(true)
      dbA.close()
    })
  })

  describe('3. Sync-swap full entity refresh (tags, reminders, folders) and FTS tag indexing', () => {
    it('triggers onDatabaseReloaded and updates FTS tags_text when remote only adds a tag and reminder', async () => {
      const root = makeTempDir('mv-sync-entities-')
      const bareRemote = path.join(root, 'remote.git')
      fs.mkdirSync(bareRemote, { recursive: true })
      git(bareRemote, ['init', '--bare', '--initial-branch=main'])

      const vaultA = path.join(root, 'deviceA')
      const vaultB = path.join(root, 'deviceB')

      // Device A creates initial note and pushes to bare remote
      const dbA = new VaultDatabase(vaultA, 'DeviceA', { deferStartupBackup: true })
      const sharedNote = dbA.createNote({ title: '共享文档', contentMd: '基础正文内容' })
      const reloadedA: VaultReloadPayload[] = []
      const syncA = new GitSyncService({
        db: dbA,
        getConfig: () => makeGitConfig(bareRemote),
        getToken: () => '',
        useWorker: false,
        onDatabaseReloaded: (payload) => reloadedA.push(payload)
      })
      const firstPush = await syncA.syncNow()
      expect(firstPush.ok).toBe(true)

      // Clone remote into Device B
      git(root, ['clone', bareRemote, vaultB])
      const dbB = new VaultDatabase(vaultB, 'DeviceB', { deferStartupBackup: true })
      const syncB = new GitSyncService({
        db: dbB,
        getConfig: () => makeGitConfig(bareRemote),
        getToken: () => '',
        useWorker: false
      })

      // Device B ONLY attaches a brand-new tag + creates a reminder + creates a folder (does NOT edit note content!)
      const newTag = dbB.createOrGetTag('同步专属标签XYZ')
      dbB.addTagToNote(sharedNote.id, newTag.id)
      dbB.createReminder({
        title: '远端新增喝水提醒',
        mode: 'scheduled',
        remindAt: Date.now() + 3_600_000
      })
      dbB.createFolder('远端新目录')

      const pushB = await syncB.syncNow()
      expect(pushB.ok).toBe(true)

      // Device A pulls from remote
      const pullA = await syncA.syncNow()
      expect(pullA.ok).toBe(true)

      // 1. onDatabaseReloaded MUST have fired with tagsChanged, remindersChanged, foldersChanged!
      expect(reloadedA).toHaveLength(1)
      expect(reloadedA[0].tagsChanged).toBe(true)
      expect(reloadedA[0].remindersChanged).toBe(true)
      expect(reloadedA[0].foldersChanged).toBe(true)

      // 2. New tag MUST be immediately searchable via FTS5 without manual FTS rebuild!
      const ftsHits = dbA.listNotes({ search: '同步专属标签XYZ' })
      expect(ftsHits.some((n) => n.id === sharedNote.id)).toBe(true)

      // 3. Remote reminder & folder exist locally
      expect(dbA.listReminders({ includeDone: true }).some((r) => r.title === '远端新增喝水提醒')).toBe(
        true
      )
      expect(dbA.listFolders().some((f) => f.name === '远端新目录')).toBe(true)

      syncA.stopScheduler()
      syncB.stopScheduler()
      dbA.close()
      dbB.close()
    })
  })
})
