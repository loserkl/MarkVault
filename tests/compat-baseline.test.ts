import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import { CURRENT_SCHEMA_VERSION, SchemaVersionIncompatibleError } from '../src/main/core/schema'
import {
  listVaultRecoveryDrafts,
  removeVaultRecoveryDraft,
  saveVaultRecoveryDraft
} from '../src/main/core/recoveryDrafts'
import { LocalRecoveryDraftStore, type StorageLike } from '../src/renderer/src/utils/autosaveDraftStore'
import { AutosaveQueue } from '../src/renderer/src/utils/autosaveQueue'
import type { RecoveryDraftEntry } from '../src/shared/types'

interface AuditDiff {
  category: string
  id: string
  field: string
  before: unknown
  after: unknown
  reason: string
}

interface CompatSnapshot {
  workingDb: {
    quickCheckOk: boolean
    notes: Record<
      string,
      {
        id: string
        title: string
        contentSha256: string
        contentHashMatchesRecomputed: boolean
        isDeleted: number
        deletedAt: number | null
        isPurgedTombstone: boolean
        isLocked: number
        isConflictCopy: number
        conflictSourceId: string | null
        assetRefs: string[]
        missingAssetRefs: string[]
      }
    >
    attachments: Record<
      string,
      {
        id: string
        relPath: string
        storedSha256: string
        diskReadable?: boolean
        diskSha256?: string | null
        sha256MatchesStored?: boolean
      }
    >
    reminders: Record<
      string,
      {
        id: string
        noteId: string | null
        mode: string
        intervalMinutes: number | null
        isPaused: number
        snoozeUntil: number | null
        effectiveNextTrigger: number | null
      }
    >
    appMeta: Record<string, string>
  } | null
  snapshotDb: {
    notes: Record<string, { id: string; title: string; contentSha256: string }>
  } | null
  historyDb: {
    exists: boolean
    quickCheckOk: boolean
    noteVersionCount: number
    syncLogCount: number
  }
}

interface CompareResult {
  ok: boolean
  unexpectedDiffs: AuditDiff[]
  expectedDiffs: AuditDiff[]
  runtimeDeltas: Array<Record<string, unknown>>
  summaryCounts: Record<string, number>
}

interface CompatAuditLib {
  sha256Text: (text: string) => string
  sha256Bytes: (buf: Buffer) => string
  assertInsideRoot: (rootDir: string, targetPath: string, label?: string) => string
  assertConfigPathsIsolated: (
    rootDir: string,
    userDataDir: string,
    forbiddenSubstrings?: string[]
  ) => unknown
  assertGitRepoConfigIsolated: (
    rootDir: string,
    vaultDir: string,
    forbiddenSubstrings?: string[]
  ) => void
  setTreeReadOnly: (targetDir: string, readOnly: boolean) => void
  cloneFixtureBundle: (params: {
    sourceBundle: {
      vaultDir: string
      userDataDir: string
      sessionDataDir?: string
      remoteGitDir?: string | null
    }
    targetBundleDir: string
    rootDir: string
  }) => {
    vaultDir: string
    userDataDir: string
    sessionDataDir: string
    remoteGitDir: string | null
  }
  generateSyntheticPng: (width: number, height: number, rgbaSeed?: number[], tagByte?: number) => Buffer
  captureCompatSnapshot: (bundle: {
    vaultDir: string
    userDataDir?: string
    sessionDataDir?: string
    remoteGitDir?: string | null
  }) => CompatSnapshot
  compareCompatSnapshots: (
    before: CompatSnapshot,
    after: CompatSnapshot,
    declaredChanges?: Record<string, unknown>
  ) => CompareResult
}

const require = createRequire(import.meta.url)
const auditLib = require('../scripts/compat-audit-lib.cjs') as CompatAuditLib

const tempRoots: string[] = []

function makeTempRoot(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>()
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
    removeItem: (key) => {
      store.delete(key)
    }
  }
}

/**
 * Build a compact synthetic vault containing two same-title different-ID notes, nested Chinese
 * folders, tags, real PNG attachments, locked note, version history, conflict copy, trash,
 * permanent delete tombstone, future interval/paused/snoozed reminders, snapshot + working-only note.
 */
function buildSyntheticVaultFixture(rootDir: string) {
  const vaultDir = path.join(rootDir, 'master', 'vault')
  const userDataDir = path.join(rootDir, 'master', 'userData')
  const sessionDataDir = path.join(rootDir, 'master', 'sessionData')
  fs.mkdirSync(vaultDir, { recursive: true })
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(sessionDataDir, { recursive: true })

  fs.writeFileSync(
    path.join(userDataDir, 'markvault-config.json'),
    JSON.stringify(
      {
        currentVaultPath: vaultDir,
        recentVaults: [vaultDir],
        theme: 'light',
        deviceName: 'CompatUnitHost',
        memoryPolicy: 'balanced',
        privacyNetwork: { strictOfflineMode: true },
        updatePrefs: { autoCheckEnabled: false, customFeedUrl: '' },
        vaultGitConfigs: {}
      },
      null,
      2
    )
  )

  const db = new VaultDatabase(vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
  try {
    const parentFolder = db.createFolder('项目档案', null)
    const childFolder = db.createFolder('需求规划', parentFolder.id)

    const pngA = auditLib.generateSyntheticPng(16, 16, [20, 120, 220, 255], 11)
    const pngB = auditLib.generateSyntheticPng(16, 16, [220, 90, 40, 255], 22)
    const attA = db.saveAttachmentBuffer(pngA, 'diagram-a.png', 'image/png')
    const attB = db.saveAttachmentBuffer(pngB, 'diagram-b.png', 'image/png')

    const noteA = db.createNote({
      folderId: childFolder.id,
      title: '同名对比样本笔记',
      contentMd: `# Alpha 正文\n\n唯一标识 ALPHA_BODY_001\n\n![图A](${attA.relPath})\n`
    })
    const noteB = db.createNote({
      folderId: parentFolder.id,
      title: '同名对比样本笔记',
      contentMd: `# Beta 正文\n\n唯一标识 BETA_BODY_002\n\n![图B](${attB.relPath})\n`
    })

    const tag = db.createOrGetTag('兼容性核心')
    db.addTagToNote(noteA.id, tag.id)
    db.addTagToNote(noteB.id, tag.id)
    db.updateNote(noteA.id, { isPinned: true, isFavorite: true })
    db.saveManualNoteVersion(noteA.id, '基线快照')

    db.setLockPassword('MockLock#2026', '合成测试锁')
    const lockedNote = db.createNote({ title: '加密样本', contentMd: '机密正文 LOCKED_003' })
    db.setNoteLocked(lockedNote.id, true)

    const conflictBase = db.createNote({ title: '冲突基准', contentMd: '初始正文' })
    db.updateNote(conflictBase.id, { contentMd: '版本二正文' })
    const conflictRes = db.updateNoteChecked(conflictBase.id, { contentMd: '并发冲突分支' }, 1)
    if (conflictRes.status !== 'conflict') {
      throw new Error('Expected stale baseRevision to create a conflict copy')
    }

    const purgedNote = db.createNote({ title: '待永久清空', contentMd: '即将清空' })
    db.softDeleteNote(purgedNote.id)
    db.emptyTrash()

    const trashNote = db.createNote({ title: '废纸篓保留', contentMd: '留在废纸篓' })
    db.softDeleteNote(trashNote.id)

    const now = Date.now()
    const remInterval = db.createReminder({
      title: '周期复盘提醒',
      noteId: noteA.id,
      mode: 'interval',
      intervalMinutes: 60,
      intervalDays: 'weekdays',
      windowStartMin: 540,
      windowEndMin: 1080,
      anchorAt: now + 6 * 3_600_000
    })
    const remPaused = db.createReminder({
      title: '暂停中的提醒',
      noteId: noteB.id,
      mode: 'interval',
      intervalMinutes: 90,
      intervalDays: 'daily',
      anchorAt: now + 8 * 3_600_000
    })
    db.setReminderPaused(remPaused.id, true)

    const remSnoozedBase = db.createReminder({
      title: '稍后提醒样本',
      noteId: noteA.id,
      mode: 'interval',
      intervalMinutes: 240,
      intervalDays: 'daily',
      anchorAt: now + 4 * 3_600_000
    })
    const snoozeRes = db.snoozeReminderWithResult(remSnoozedBase.id, 60)
    expect(snoozeRes.mergedIntoNext).toBe(false)
    expect(snoozeRes.item.snoozeUntil).not.toBeNull()

    db.addSyncLog({
      status: 'success',
      commitHash: 'synth001',
      changedNotes: 4,
      message: '合成初次同步',
      durationMs: 42
    })
    db.createSnapshot(true)

    const workingOnlyNote = db.createNote({
      title: '仅工作库未同步笔记',
      contentMd: 'WORKING_ONLY_UNSYNCED_999'
    })

    return {
      bundle: { vaultDir, userDataDir, sessionDataDir, remoteGitDir: null },
      ids: {
        noteAId: noteA.id,
        noteBId: noteB.id,
        attAId: attA.id,
        attARelPath: attA.relPath,
        attBId: attB.id,
        lockedNoteId: lockedNote.id,
        conflictBaseId: conflictBase.id,
        conflictCopyId: conflictRes.conflictCopyId,
        purgedNoteId: purgedNote.id,
        trashNoteId: trashNote.id,
        remIntervalId: remInterval.id,
        remPausedId: remPaused.id,
        remSnoozedId: remSnoozedBase.id,
        workingOnlyNoteId: workingOnlyNote.id
      }
    }
  } finally {
    db.close()
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!
    try {
      auditLib.setTreeReadOnly(dir, false)
    } catch {
      // ignore
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('Step 0 · Compatibility Baseline & Comparator Self-Check', () => {
  describe('1. Comparator Self-Check (Mutation Detection)', () => {
    it('detects swapped bodies between two same-title notes even when counts and stored hashes stay consistent', () => {
      const root = makeTempRoot('mv-compat-selfcheck-swap-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)

      // Freeze master sample read-only and mutate only a one-off isolated clone
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone-swap'),
        rootDir: root
      })

      const conn = new Database(path.join(clone.vaultDir, '.local', 'working.sqlite'))
      try {
        const rowA = conn
          .prepare(`SELECT title, content_md, summary, content_hash, word_count FROM notes WHERE id = ?`)
          .get(ids.noteAId) as {
          title: string
          content_md: string
          summary: string
          content_hash: string
          word_count: number
        }
        const rowB = conn
          .prepare(`SELECT title, content_md, summary, content_hash, word_count FROM notes WHERE id = ?`)
          .get(ids.noteBId) as {
          title: string
          content_md: string
          summary: string
          content_hash: string
          word_count: number
        }
        expect(rowA.title).toBe(rowB.title)

        // Swap content_md AND update stored content_hash/summary/word_count so row count,
        // title set, and per-row stored hashes all appear internally valid!
        const update = conn.prepare(
          `UPDATE notes SET content_md = ?, summary = ?, content_hash = ?, word_count = ? WHERE id = ?`
        )
        conn.transaction(() => {
          update.run(rowB.content_md, rowB.summary, rowB.content_hash, rowB.word_count, ids.noteAId)
          update.run(rowA.content_md, rowA.summary, rowA.content_hash, rowA.word_count, ids.noteBId)
        })()
      } finally {
        conn.close()
      }

      const mutated = auditLib.captureCompatSnapshot(clone)
      const diff = auditLib.compareCompatSnapshots(baseline, mutated, {})

      // Same total note count, yet comparator MUST fail and pinpoint BOTH specific note IDs!
      expect(Object.keys(mutated.workingDb!.notes).length).toBe(Object.keys(baseline.workingDb!.notes).length)
      expect(diff.ok).toBe(false)
      const shaDiffIds = diff.unexpectedDiffs
        .filter((d) => d.category === 'notes' && d.field === 'contentSha256')
        .map((d) => d.id)
        .sort()
      expect(shaDiffIds).toEqual([ids.noteAId, ids.noteBId].sort())
    })

    it('detects missing attachment file on disk and byte-level corruption even when DB rows remain intact', () => {
      const root = makeTempRoot('mv-compat-selfcheck-att-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)

      // Subcase A: Delete attachment file from assets/ while leaving DB row untouched
      const cloneMissing = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone-missing-att'),
        rootDir: root
      })
      const attDiskPath = path.join(cloneMissing.vaultDir, ids.attARelPath)
      expect(fs.existsSync(attDiskPath)).toBe(true)
      fs.unlinkSync(attDiskPath)

      const missingDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneMissing),
        {}
      )
      expect(missingDiff.ok).toBe(false)
      expect(
        missingDiff.unexpectedDiffs.some(
          (d) => d.category === 'attachments' && d.id === ids.attAId && d.field === 'diskReadable'
        )
      ).toBe(true)
      expect(
        missingDiff.unexpectedDiffs.some(
          (d) => d.category === 'notes' && d.id === ids.noteAId && d.field === 'missingAssetRefs'
        )
      ).toBe(true)

      // Subcase B: Corrupt 1 byte of attachment file (same byte size!) -> caught via recomputed SHA-256
      const cloneCorrupt = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone-corrupt-att'),
        rootDir: root
      })
      const corruptPath = path.join(cloneCorrupt.vaultDir, ids.attARelPath)
      const origBytes = fs.readFileSync(corruptPath)
      const tampered = Buffer.from(origBytes)
      tampered[tampered.length - 1] ^= 0xff
      fs.writeFileSync(corruptPath, tampered)

      const corruptDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneCorrupt),
        {}
      )
      expect(corruptDiff.ok).toBe(false)
      expect(
        corruptDiff.unexpectedDiffs.some(
          (d) => d.category === 'attachments' && d.id === ids.attAId && d.field === 'diskSha256'
        )
      ).toBe(true)
    })

    it('detects raw body tampering with stale content_hash and purged tombstone resurrection', () => {
      const root = makeTempRoot('mv-compat-selfcheck-tombstone-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)

      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone-tamper'),
        rootDir: root
      })
      const conn = new Database(path.join(clone.vaultDir, '.local', 'working.sqlite'))
      try {
        // Tamper raw content_md WITHOUT modifying stored content_hash
        conn
          .prepare(`UPDATE notes SET content_md = content_md || 'TAMPERED' WHERE id = ?`)
          .run(ids.noteAId)
        // Resurrect purged tombstone
        conn
          .prepare(`UPDATE notes SET is_deleted = 0, deleted_at = NULL WHERE id = ?`)
          .run(ids.purgedNoteId)
      } finally {
        conn.close()
      }

      const diff = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(diff.ok).toBe(false)
      expect(
        diff.unexpectedDiffs.some(
          (d) =>
            d.category === 'notes' &&
            d.id === ids.noteAId &&
            d.field === 'contentHashMatchesRecomputed'
        )
      ).toBe(true)
      expect(
        diff.unexpectedDiffs.some(
          (d) => d.category === 'tombstones' && d.id === ids.purgedNoteId && d.field === 'isPurgedTombstone'
        )
      ).toBe(true)
    })

    it('enforces strict path and remote-URL isolation guards immediately on any violation', () => {
      const root = makeTempRoot('mv-compat-isolation-guard-')
      const inside = path.join(root, 'profile')
      fs.mkdirSync(inside, { recursive: true })

      expect(() => auditLib.assertInsideRoot(root, path.join(root, '..', 'outside'), 'escape')).toThrow(
        /ISOLATION VIOLATION/
      )
      expect(() => auditLib.assertInsideRoot(root, os.homedir(), 'realHome')).toThrow(/ISOLATION VIOLATION/)

      // Config referencing an external HTTPS Git remote must fail immediately
      fs.writeFileSync(
        path.join(inside, 'markvault-config.json'),
        JSON.stringify({
          currentVaultPath: path.join(root, 'vault'),
          recentVaults: [path.join(root, 'vault')],
          vaultGitConfigs: {
            [path.join(root, 'vault')]: { remoteUrl: 'https://github.com/real-user/private.git' }
          }
        })
      )
      expect(() => auditLib.assertConfigPathsIsolated(root, inside)).toThrow(/ISOLATION VIOLATION/)

      // Vault .git/config referencing an SSH remote must fail immediately
      const vaultDir = path.join(root, 'vault')
      fs.mkdirSync(path.join(vaultDir, '.git'), { recursive: true })
      fs.writeFileSync(
        path.join(vaultDir, '.git', 'config'),
        '[remote "origin"]\n\turl = git@gitee.com:real-user/notes.git\n'
      )
      expect(() => auditLib.assertGitRepoConfigIsolated(root, vaultDir)).toThrow(/ISOLATION VIOLATION/)
    })
  })

  describe('2. Legacy Schema Compatibility (Missing Columns, Legacy Search History, Future Version)', () => {
    it('upgrades legacy DB missing notes.is_locked and reminder interval/pause/snooze columns without bumping schema_version', () => {
      const root = makeTempRoot('mv-compat-legacy-cols-')
      const vaultDir = path.join(root, 'legacy-vault')
      const localDir = path.join(vaultDir, '.local')
      fs.mkdirSync(localDir, { recursive: true })

      const legacyDbPath = path.join(localDir, 'working.sqlite')
      const now = Date.now()
      const futureAt = now + 5 * 3_600_000
      const bodyText = '旧版缺列数据库正文 LEGACY_COLUMNS_BODY_42'
      const bodySha = auditLib.sha256Text(bodyText)
      const storedHash = auditLib.sha256Text(`旧库笔记\n${bodyText}`)

      const legacyConn = new Database(legacyDbPath)
      try {
        // Minimal legacy schema intentionally OMITTING notes.is_locked and all v1 interval/pause/snooze reminder columns
        legacyConn.exec(`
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
          CREATE TABLE tags (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#3b82f6',
            is_deleted INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
          );
          CREATE TABLE note_tags (
            note_id TEXT NOT NULL, tag_id TEXT NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL, PRIMARY KEY (note_id, tag_id)
          );
          CREATE TABLE attachments (
            id TEXT PRIMARY KEY, rel_path TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL DEFAULT '',
            sha256 TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
            size_bytes INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
          );
          CREATE TABLE note_attachments (
            note_id TEXT NOT NULL, attachment_id TEXT NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL, PRIMARY KEY (note_id, attachment_id)
          );
          CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
          CREATE TABLE reminders (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
            note_id TEXT NULL, remind_at INTEGER NULL, repeat_rule TEXT NOT NULL DEFAULT 'none',
            priority INTEGER NOT NULL DEFAULT 0, is_done INTEGER NOT NULL DEFAULT 0,
            done_at INTEGER NULL, notified_at INTEGER NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT ''
          );
        `)
        legacyConn
          .prepare(
            `INSERT INTO notes (id, title, content_md, summary, content_hash, revision, word_count, created_at, updated_at, updated_by)
             VALUES (?, ?, ?, ?, ?, 1, 18, ?, ?, 'LegacyMac')`
          )
          .run('legacy-note-1', '旧库笔记', bodyText, bodyText, storedHash, now, now)
        legacyConn
          .prepare(
            `INSERT INTO reminders (id, title, detail, note_id, remind_at, repeat_rule, priority, is_done, is_deleted, created_at, updated_at, updated_by)
             VALUES (?, ?, ?, ?, ?, 'none', 1, 0, 0, ?, ?, 'LegacyMac')`
          )
          .run('legacy-rem-1', '旧库定时提醒', '保留提醒时间', 'legacy-note-1', futureAt, now, now)
      } finally {
        legacyConn.close()
      }

      const upgraded = new VaultDatabase(vaultDir, 'CandidateMac', { deferStartupBackup: true })
      try {
        const note = upgraded.getNote('legacy-note-1')
        expect(note).not.toBeNull()
        expect(auditLib.sha256Text(note!.contentMd)).toBe(bodySha)
        expect(note!.isLocked).toBe(false)

        const rem = upgraded.getReminder('legacy-rem-1')
        expect(rem).not.toBeNull()
        expect(rem!.mode).toBe('scheduled')
        expect(rem!.noteId).toBe('legacy-note-1')
        expect(rem!.remindAt).toBe(futureAt)
        expect(rem!.isPaused).toBe(false)

        expect(upgraded.getMeta('schema_version')).toBe(String(CURRENT_SCHEMA_VERSION))
        expect(CURRENT_SCHEMA_VERSION).toBe(1)
      } finally {
        upgraded.close()
      }
    })

    it('migrates legacy note_versions and sync_logs from search_fts.sqlite into history.sqlite with zero loss or duplication', () => {
      const root = makeTempRoot('mv-compat-legacy-search-history-')
      const vaultDir = path.join(root, 'vault')
      const initDb = new VaultDatabase(vaultDir, 'LegacyMac', { deferStartupBackup: true })
      const note = initDb.createNote({ title: '历史迁移样本', contentMd: '当前正文内容' })
      initDb.close()

      // Replace history.sqlite with legacy tables embedded inside search_fts.sqlite
      const historyPath = path.join(vaultDir, '.local', 'history.sqlite')
      const searchPath = path.join(vaultDir, '.local', 'search_fts.sqlite')
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(historyPath + suffix)) fs.unlinkSync(historyPath + suffix)
      }
      const legacySearch = new Database(searchPath)
      try {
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
          .run(note.id, '历史版本1', '旧搜索库历史正文_A', 9, '旧版手动备份', 1730000001000)
        legacySearch
          .prepare(
            `INSERT INTO sync_logs (status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run('success', 'legacy777', 3, 0, '旧搜索库同步日志', 55, 1730000002000)
      } finally {
        legacySearch.close()
      }

      const migrated = new VaultDatabase(vaultDir, 'CandidateMac', { deferStartupBackup: true })
      try {
        const versions = migrated.listNoteVersions(note.id)
        const matchingVersions = versions.filter(
          (v) => v.reason === '旧版手动备份' && v.contentMd === '旧搜索库历史正文_A'
        )
        expect(matchingVersions).toHaveLength(1)

        const logs = migrated.listSyncLogs(20)
        const matchingLogs = logs.filter(
          (l) => l.commitHash === 'legacy777' && l.message === '旧搜索库同步日志'
        )
        expect(matchingLogs).toHaveLength(1)

        // Confirm legacy tables were dropped only after verified transfer
        const checkSearch = new Database(searchPath, { readonly: true })
        const tableNames = (
          checkSearch.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{
            name: string
          }>
        ).map((r) => r.name)
        checkSearch.close()
        expect(tableNames).not.toContain('note_versions')
        expect(tableNames).not.toContain('sync_logs')
      } finally {
        migrated.close()
      }
    })

    it('rejects future schema_version on open, swap, and 3-way merge without mutating database files', () => {
      const root = makeTempRoot('mv-compat-future-schema-')
      const vaultA = path.join(root, 'vaultA')
      const vaultB = path.join(root, 'vaultB')
      const dbA = new VaultDatabase(vaultA, 'A', { deferStartupBackup: true })
      const dbB = new VaultDatabase(vaultB, 'B', { deferStartupBackup: true })
      try {
        dbA.createNote({ title: 'A', contentMd: 'body A' })
        dbA.createSnapshot(true)
        dbB.createNote({ title: 'B', contentMd: 'body B' })
        dbB.createSnapshot(true)
      } finally {
        dbB.close()
      }

      const futureConn = new Database(path.join(vaultB, '.local', 'working.sqlite'))
      futureConn
        .prepare(`UPDATE app_meta SET value = ? WHERE key = 'schema_version'`)
        .run(String(CURRENT_SCHEMA_VERSION + 2))
      futureConn.close()

      const futureSnapConn = new Database(path.join(vaultB, 'data', 'notes.sqlite'))
      futureSnapConn
        .prepare(`UPDATE app_meta SET value = ? WHERE key = 'schema_version'`)
        .run(String(CURRENT_SCHEMA_VERSION + 2))
      futureSnapConn.close()

      expect(() => new VaultDatabase(vaultB, 'B', { deferStartupBackup: true })).toThrow(
        SchemaVersionIncompatibleError
      )
      expect(() =>
        mergeSqliteDatabases({
          localDbPath: path.join(vaultA, 'data', 'notes.sqlite'),
          remoteDbPath: path.join(vaultB, 'data', 'notes.sqlite'),
          outputDbPath: path.join(root, 'merged.sqlite')
        })
      ).toThrow(SchemaVersionIncompatibleError)
      expect(() =>
        dbA.swapWorkingDatabaseFromFile(path.join(vaultB, 'data', 'notes.sqlite'), 'pre-sync')
      ).toThrow(/高于当前 MarkVault 支持的最高版本/)

      dbA.close()
    })
  })

  describe('3. Abnormal / Fault Paths on Isolated Copies (Disk Full, Backup Failure, Replace Failure, Index Corruption)', () => {
    it('keeps working-only unsynchronized note intact across clean reopen without snapshot overwrite', () => {
      const root = makeTempRoot('mv-compat-working-only-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const before = auditLib.captureCompatSnapshot(bundle)

      // Confirm working-only note is in working.sqlite and ABSENT from data/notes.sqlite
      expect(before.workingDb!.notes[ids.workingOnlyNoteId]).toBeDefined()
      expect(before.snapshotDb!.notes[ids.workingOnlyNoteId]).toBeUndefined()

      // Reopen and close with zero edits
      const reopened = new VaultDatabase(bundle.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      try {
        expect(reopened.getNote(ids.workingOnlyNoteId)?.contentMd).toBe('WORKING_ONLY_UNSYNCED_999')
        expect(reopened.hasUnsnapshottedChanges()).toBe(true)
      } finally {
        reopened.close()
      }

      const after = auditLib.captureCompatSnapshot(bundle)
      const diff = auditLib.compareCompatSnapshots(before, after, {})
      expect(diff.ok).toBe(true)
      expect(after.workingDb!.notes[ids.workingOnlyNoteId]).toBeDefined()
      expect(after.snapshotDb!.notes[ids.workingOnlyNoteId]).toBeUndefined()
    })

    it('surfaces disk-full (ENOSPC) save failure, preserves recovery drafts, and keeps existing DB readable', async () => {
      const root = makeTempRoot('mv-compat-fault-enospc-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)

      const db = new VaultDatabase(bundle.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      const storage = createMemoryStorage()
      const draftStore = new LocalRecoveryDraftStore(storage)
      try {
        const currentNote = db.getNote(ids.noteAId)!
        const queue = new AutosaveQueue({
          draftStore,
          persistDiskDraft: (entry: RecoveryDraftEntry) =>
            saveVaultRecoveryDraft(db.paths.localDir, entry),
          removeDiskDraft: (noteId?: string) => removeVaultRecoveryDraft(db.paths.localDir, noteId),
          updateNoteChecked: async () => {
            throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
          }
        })

        queue.schedule(
          { id: currentNote.id, revision: currentNote.revision, isLocked: false },
          currentNote.title,
          '磁盘满期间未能落盘的编辑内容'
        )
        const ack = await queue.flushForAck()
        expect(ack.status).toBe('failed')
        expect(ack.error).toMatch(/ENOSPC/)
        expect(draftStore.get(currentNote.id)?.contentMd).toBe('磁盘满期间未能落盘的编辑内容')
        expect(listVaultRecoveryDrafts(db.paths.localDir).some((d) => d.noteId === currentNote.id)).toBe(
          true
        )

        // Existing note content in SQLite remains 100% intact and readable
        expect(auditLib.sha256Text(db.getNote(ids.noteAId)!.contentMd)).toBe(
          baseline.workingDb!.notes[ids.noteAId].contentSha256
        )
      } finally {
        db.close()
      }
    })

    it('aborts safely on backup failure and atomic replacement failure (EPERM) with zero corruption', () => {
      const root = makeTempRoot('mv-compat-fault-backup-swap-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)

      const otherVault = path.join(root, 'other-vault')
      const otherDb = new VaultDatabase(otherVault, 'Other', { deferStartupBackup: true })
      const replacementPath = path.join(root, 'replacement.sqlite')
      try {
        otherDb.createNote({ title: '替换源', contentMd: '替换内容' })
        otherDb.vacuumWorkingInto(replacementPath)
      } finally {
        otherDb.close()
      }

      const db = new VaultDatabase(bundle.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      try {
        const manualBackup = db.createLocalBackup('manual')

        // 1. Pre-restore backup fails -> restore aborts cleanly, live DB untouched
        const backupSpy = vi.spyOn(db, 'createLocalBackup').mockImplementation(() => {
          throw Object.assign(new Error('ENOSPC: simulated backup failure'), { code: 'ENOSPC' })
        })
        expect(() => db.restoreFromSqliteBackup(manualBackup.fullPath)).toThrow(/保护性回退备份失败|ENOSPC/)
        backupSpy.mockRestore()

        // 2. Atomic replacement (working.sqlite + snapshot) blocked by EPERM -> both stay readable & no .tmp leak
        const realRenameSync = fs.renameSync
        const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
          if (to === db.paths.workingDb || to === db.paths.snapshotDb) {
            throw Object.assign(new Error('EPERM: simulated atomic rename lock'), { code: 'EPERM' })
          }
          return realRenameSync(from, to)
        })
        expect(() => db.swapWorkingDatabaseFromFile(replacementPath, 'pre-sync')).toThrow(/EPERM/)
        expect(() => db.createSnapshot(true)).toThrow(/EPERM/)
        renameSpy.mockRestore()

        expect(fs.existsSync(db.paths.workingDb)).toBe(true)
        expect(fs.existsSync(db.paths.snapshotDb)).toBe(true)
        expect(db.getNote(ids.workingOnlyNoteId)?.contentMd).toBe('WORKING_ONLY_UNSYNCED_999')
        expect(
          fs.readdirSync(db.paths.localDir).some((f) => f.includes('.swap-') && f.endsWith('.tmp'))
        ).toBe(false)
      } finally {
        db.close()
      }

      const after = auditLib.captureCompatSnapshot(bundle)
      const diff = auditLib.compareCompatSnapshots(baseline, after, {})
      expect(diff.ok).toBe(true)
    })

    it('self-heals corrupted search_fts.sqlite while preserving all business records and history.sqlite', () => {
      const root = makeTempRoot('mv-compat-fault-fts-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)

      // Corrupt search_fts.sqlite on disk
      const searchDbPath = path.join(bundle.vaultDir, '.local', 'search_fts.sqlite')
      fs.writeFileSync(searchDbPath, 'CORRUPTED_FTS_INDEX_BYTES_STEP0_TEST')
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(searchDbPath + suffix)) fs.unlinkSync(searchDbPath + suffix)
      }

      const healed = new VaultDatabase(bundle.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      try {
        const hits = healed.searchNotes('ALPHA_BODY_001')
        expect(hits.some((h) => h.note.id === ids.noteAId)).toBe(true)
        expect(healed.listNoteVersions(ids.noteAId).some((v) => v.reason === '基线快照')).toBe(true)
        expect(healed.listSyncLogs(10).some((l) => l.commitHash === 'synth001')).toBe(true)
        expect(healed.runHealthCheck().historyDbOk).toBe(true)
      } finally {
        healed.close()
      }

      const after = auditLib.captureCompatSnapshot(bundle)
      const diff = auditLib.compareCompatSnapshots(baseline, after, {})
      expect(diff.ok).toBe(true)
      expect(after.historyDb.noteVersionCount).toBe(baseline.historyDb.noteVersionCount)
      expect(after.historyDb.syncLogCount).toBe(baseline.historyDb.syncLogCount)
    })
  })
})
