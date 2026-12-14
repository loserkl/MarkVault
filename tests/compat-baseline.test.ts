import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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
  computeExpectedWordCount?: (md: string) => number
  readRawNoteFromVault?: (
    vaultDir: string,
    noteId: string
  ) => { id: string; title: string; contentMd: string; revision: number; wordCount: number } | null
  validatePhaseResult?: (
    phase: string,
    buildLabel: string,
    output: unknown,
    expectations?: Record<string, unknown>
  ) => void
  computeBuildManifest?: (outDir: string) => {
    fileCount: number
    manifestSha256: string
    files: Record<string, string>
  }
  writeExclusiveCompatReport?: (
    reportDir: string,
    targetFilePath: string,
    reportObj: Record<string, unknown>
  ) => string
  validateApiWorkbenchLocalStorage?: (ls: Record<string, string | null>) => {
    ok: boolean
    errors: string[]
  }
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
    it.each(['workingDb', 'snapshotDb'] as const)('detects lost reminder order in %s and reads legacy tables', (which) => {
      const { bundle, ids } = buildSyntheticVaultFixture(makeTempRoot('mv-order-audit-'))
      const db = new VaultDatabase(bundle.vaultDir, 'test', { deferStartupBackup: true })
      const target = which === 'workingDb' ? db.paths.workingDb : db.paths.snapshotDb
      try {
        db.reorderReminders([ids.remIntervalId, ids.remPausedId])
        db.createSnapshot(true)
      } finally {
        db.close()
      }
      const capture = () => auditLib.captureCompatSnapshot(bundle)
      const before = capture()
      const mutate = (sql: string) => {
        const conn = new Database(target)
        try { conn.exec(sql) } finally { conn.close() }
      }
      mutate('UPDATE reminders SET sort_order = NULL')
      const unranked = capture()
      const result = auditLib.compareCompatSnapshots(before, unranked)
      expect(result.unexpectedDiffs).toContainEqual(expect.objectContaining({
        category: which === 'workingDb' ? 'reminders' : 'snapshotDb.reminders',
        field: 'sortOrder',
        id: ids.remIntervalId
      }))
      // An absent column means the same as a NULL rank on an unranked legacy vault.
      mutate('ALTER TABLE reminders DROP COLUMN sort_order')
      const legacy = capture()
      expect(legacy[which]).toEqual(unranked[which])
    })

    it('reports the failing build, error type and exit code without revealing the build log', () => {
      const cli = path.resolve(__dirname, '../scripts/test-compat-baseline.cjs')
      const result = spawnSync(process.execPath, ['-e', `
        const child = require('node:child_process')
        child.execFileSync = () => 'abc1234'
        child.spawnSync = (bin) => bin.endsWith('tar')
          ? { status: 0 }
          : { status: 37, stderr: 'sensitive build log /Users/private/build' }
        require(process.argv[1])
      `, cli], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      expect(result.status).toBe(1)
      const failure = result.stderr.split('=== Step 0 Compatibility Baseline FAILED ===')[1]
      expect(JSON.parse(failure)).toMatchObject({
        phase: 'build', build: 'v0.2.3', errorType: 'ProcessError', exitCode: 37
      })
      expect(failure).not.toContain('sensitive build log')
      expect(failure).not.toContain('/Users/')
    })

    it('refuses an unverified --builds-dir before launching Electron or replacing any file', () => {
      const root = makeTempRoot('mv-old-builds-')
      const file = path.join(root, 'builds', 'candidate', 'out', 'main', 'index.js')
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, 'previous build')
      const cli = path.resolve(__dirname, '../scripts/test-compat-baseline.cjs')
      const result = spawnSync(process.execPath, ['-e', `
        const child = require('node:child_process')
        child.execFileSync = () => 'abc1234'
        child.spawnSync = () => { throw new Error('unexpected launch') }
        require(process.argv[1])
      `, cli, `--builds-dir=${root}`], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      expect(result.status).toBe(1)
      const failure = result.stderr.split('=== Step 0 Compatibility Baseline FAILED ===')[1]
      expect(JSON.parse(failure)).toMatchObject({ phase: 'build_cache', field: 'manifest' })
      expect(fs.readFileSync(file, 'utf8')).toBe('previous build')
    })

    it('rejects a stale stored snapshot content_hash even when the original text is intact', () => {
      const { bundle, ids } = buildSyntheticVaultFixture(makeTempRoot('mv-snapshot-hash-'))
      const before = auditLib.captureCompatSnapshot(bundle)
      const conn = new Database(path.join(bundle.vaultDir, 'data', 'notes.sqlite'))
      try {
        conn.prepare("UPDATE notes SET content_hash='wrong' WHERE id=?").run(ids.noteAId)
      } finally {
        conn.close()
      }
      const result = auditLib.compareCompatSnapshots(before, auditLib.captureCompatSnapshot(bundle))
      expect(result.unexpectedDiffs).toContainEqual(expect.objectContaining({
        category: 'snapshotDb.notes', id: ids.noteAId, field: 'contentHashMatchesRecomputed'
      }))
    })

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
      const diff = auditLib.compareCompatSnapshots(baseline, after, { allowNewBackups: true })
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
      const diff = auditLib.compareCompatSnapshots(baseline, after, { allowNewBackups: true })
      expect(diff.ok).toBe(true)
      expect(after.historyDb.noteVersionCount).toBe(baseline.historyDb.noteVersionCount)
      expect(after.historyDb.syncLogCount).toBe(baseline.historyDb.syncLogCount)
    })
  })

  describe('4. Rework Group A: Strict Rollback Expectations & Phase Output Validation', () => {
    it('rejects truncated body, unpinning, extra revision bump, missing note_attachments, swapped PNG, and unauthorized note_versions while passing exact append', () => {
      const root = makeTempRoot('mv-compat-rework-a1-')
      const { bundle, ids } = buildSyntheticVaultFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      const masterRawA = auditLib.readRawNoteFromVault?.(bundle.vaultDir, ids.noteAId)
      expect(masterRawA).toBeTruthy()
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)

      const newPng = auditLib.generateSyntheticPng(16, 16, [255, 160, 0, 255], 77)
      const expectedNewPngSha = auditLib.sha256Bytes(newPng)
      const markerA = '[CANDIDATE_ROLLBACK_MARKER_A_2026]'

      const buildDeclaredForAppend = (attId: string, attRelPath: string) => {
        const expectedBody = `${masterRawA!.contentMd}\n\n${markerA}\n\n![新增回退测试图片](${attRelPath})\n`
        return {
          expectedBody,
          declared: {
            expectedNoteUpdates: {
              [ids.noteAId]: {
                contentSha256: auditLib.sha256Text(expectedBody),
                contentByteLength: Buffer.byteLength(expectedBody, 'utf8'),
                revision: masterRawA!.revision + 1,
                wordCount: auditLib.computeExpectedWordCount!(expectedBody),
                assetRefs: [ids.attARelPath, attRelPath].sort(),
                assetRefCounts: { [ids.attARelPath]: 1, [attRelPath]: 1 }
              }
            },
            expectedAddedAttachments: {
              [attId]: {
                relPath: attRelPath,
                sha256: expectedNewPngSha,
                sizeBytes: newPng.length,
                mimeType: 'image/png',
                originalName: 'rollback-new.png'
              }
            },
            expectedAddedNoteAttachments: [`${ids.noteAId}::${attId}`],
            expectedAddedNoteVersions: {
              allowedNoteIds: [ids.noteAId],
              maxAddedPerNote: 1,
              expectedContentSha256ByNoteId: {
                [ids.noteAId]: [auditLib.sha256Text(expectedBody)]
              }
            }
          }
        }
      }

      const applyValidAppend = (cloneVaultDir: string) => {
        const db = new VaultDatabase(cloneVaultDir, 'Candidate', { deferStartupBackup: true })
        try {
          const att = db.saveAttachmentBuffer(newPng, 'rollback-new.png', 'image/png')
          const cur = db.getNote(ids.noteAId)!
          const nextBody = `${cur.contentMd}\n\n${markerA}\n\n![新增回退测试图片](${att.relPath})\n`
          db.updateNote(ids.noteAId, { contentMd: nextBody })
          return { attId: att.id, attRelPath: att.relPath }
        } finally {
          db.close()
        }
      }

      // Case 0: Valid exact append passes
      const cloneOk = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-ok'),
        rootDir: root
      })
      const okAdded = applyValidAppend(cloneOk.vaultDir)
      const { declared: okDeclared } = buildDeclaredForAppend(okAdded.attId, okAdded.attRelPath)
      const okDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneOk),
        okDeclared
      )
      expect(okDiff.ok).toBe(true)

      // Case 1: Truncate original body (keeping old img + marker + new img) MUST fail
      const cloneTrunc = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-trunc'),
        rootDir: root
      })
      const truncAdded = applyValidAppend(cloneTrunc.vaultDir)
      const { declared: truncDeclared } = buildDeclaredForAppend(truncAdded.attId, truncAdded.attRelPath)
      {
        const db = new VaultDatabase(cloneTrunc.vaultDir, 'Candidate', { deferStartupBackup: true })
        try {
          const truncated = `![图A](${ids.attARelPath})\n\n${markerA}\n\n![新增回退测试图片](${truncAdded.attRelPath})\n`
          db.updateNote(ids.noteAId, { contentMd: truncated })
        } finally {
          db.close()
        }
      }
      const truncDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneTrunc),
        truncDeclared
      )
      expect(truncDiff.ok).toBe(false)
      expect(
        truncDiff.unexpectedDiffs.some((d) => d.category === 'notes' && d.id === ids.noteAId && d.field === 'contentSha256')
      ).toBe(true)

      // Case 2: Standalone unpin (isPinned 1 -> 0) with valid body MUST fail
      const cloneUnpin = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-unpin'),
        rootDir: root
      })
      const unpinAdded = applyValidAppend(cloneUnpin.vaultDir)
      const { declared: unpinDeclared } = buildDeclaredForAppend(unpinAdded.attId, unpinAdded.attRelPath)
      {
        const conn = new Database(path.join(cloneUnpin.vaultDir, '.local', 'working.sqlite'))
        conn.prepare(`UPDATE notes SET is_pinned = 0 WHERE id = ?`).run(ids.noteAId)
        conn.close()
      }
      const unpinDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneUnpin),
        unpinDeclared
      )
      expect(unpinDiff.ok).toBe(false)
      expect(
        unpinDiff.unexpectedDiffs.some((d) => d.category === 'notes' && d.id === ids.noteAId && d.field === 'isPinned')
      ).toBe(true)

      // Case 3: Extra revision bump (revision = master + 2) with valid body MUST fail
      const cloneRev = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-extra-rev'),
        rootDir: root
      })
      const revAdded = applyValidAppend(cloneRev.vaultDir)
      const { declared: revDeclared } = buildDeclaredForAppend(revAdded.attId, revAdded.attRelPath)
      {
        const conn = new Database(path.join(cloneRev.vaultDir, '.local', 'working.sqlite'))
        conn.prepare(`UPDATE notes SET revision = revision + 1 WHERE id = ?`).run(ids.noteAId)
        conn.close()
      }
      const revDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneRev),
        revDeclared
      )
      expect(revDiff.ok).toBe(false)
      expect(
        revDiff.unexpectedDiffs.some((d) => d.category === 'notes' && d.id === ids.noteAId && d.field === 'revision')
      ).toBe(true)

      // Case 4: Missing note_attachments link for new PNG MUST fail
      const cloneNoLink = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-missing-link'),
        rootDir: root
      })
      const noLinkAdded = applyValidAppend(cloneNoLink.vaultDir)
      const { declared: noLinkDeclared } = buildDeclaredForAppend(noLinkAdded.attId, noLinkAdded.attRelPath)
      {
        const conn = new Database(path.join(cloneNoLink.vaultDir, '.local', 'working.sqlite'))
        conn
          .prepare(`DELETE FROM note_attachments WHERE note_id = ? AND attachment_id = ?`)
          .run(ids.noteAId, noLinkAdded.attId)
        conn.close()
      }
      const noLinkDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneNoLink),
        noLinkDeclared
      )
      expect(noLinkDiff.ok).toBe(false)
      expect(
        noLinkDiff.unexpectedDiffs.some(
          (d) => d.category === 'noteAttachments' && d.id === `${ids.noteAId}::${noLinkAdded.attId}`
        )
      ).toBe(true)

      // Case 5: Replaced PNG bytes (different valid PNG saved under same attachment ID) MUST fail
      const cloneSwapPng = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-swap-png'),
        rootDir: root
      })
      const swapPngAdded = applyValidAppend(cloneSwapPng.vaultDir)
      const { declared: swapPngDeclared } = buildDeclaredForAppend(swapPngAdded.attId, swapPngAdded.attRelPath)
      {
        const otherPng = auditLib.generateSyntheticPng(16, 16, [5, 5, 5, 255], 99)
        const otherSha = auditLib.sha256Bytes(otherPng)
        fs.writeFileSync(path.join(cloneSwapPng.vaultDir, swapPngAdded.attRelPath), otherPng)
        const conn = new Database(path.join(cloneSwapPng.vaultDir, '.local', 'working.sqlite'))
        conn
          .prepare(`UPDATE attachments SET sha256 = ?, size_bytes = ? WHERE id = ?`)
          .run(otherSha, otherPng.length, swapPngAdded.attId)
        conn.close()
      }
      const swapPngDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneSwapPng),
        swapPngDeclared
      )
      expect(swapPngDiff.ok).toBe(false)
      expect(
        swapPngDiff.unexpectedDiffs.some(
          (d) => d.category === 'attachments' && d.id === swapPngAdded.attId
        )
      ).toBe(true)

      // Case 6: Unauthorized note_versions row added to unrelated noteB MUST fail
      const cloneExtraVer = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'a1-extra-version'),
        rootDir: root
      })
      const extraVerAdded = applyValidAppend(cloneExtraVer.vaultDir)
      const { declared: extraVerDeclared } = buildDeclaredForAppend(
        extraVerAdded.attId,
        extraVerAdded.attRelPath
      )
      {
        const hConn = new Database(path.join(cloneExtraVer.vaultDir, '.local', 'history.sqlite'))
        hConn
          .prepare(
            `INSERT INTO note_versions (note_id, title, content_md, word_count, reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(ids.noteBId, '未授权版本', '意外历史', 4, '自动快照', Date.now())
        hConn.close()
      }
      const extraVerDiff = auditLib.compareCompatSnapshots(
        baseline,
        auditLib.captureCompatSnapshot(cloneExtraVer),
        extraVerDeclared
      )
      expect(extraVerDiff.ok).toBe(false)
      expect(
        extraVerDiff.unexpectedDiffs.some(
          (d) => d.category === 'history.noteVersions' && d.id === ids.noteBId
        )
      ).toBe(true)
    })

    it('rejects missing phase output, renderer asset failure, clipboard byte mismatch, missing partition cookie, and missing/nonzero network audit', () => {
      expect(typeof auditLib.validatePhaseResult).toBe('function')
      const validate = auditLib.validatePhaseResult!
      const validOut = {
        assetChecks: [
          { relPath: 'assets/2026/12/a.png', ok: true, w: 16, h: 16 },
          { relPath: 'assets/2026/12/b.png', ok: true, w: 16, h: 16 }
        ],
        allAssetsLoadedInRenderer: true,
        clipboardImageReadbackOk: true,
        clipboardImageId: 'clip-1',
        clipboardImageSha256: 'abc123',
        rendererUiState: {
          localStorage: {},
          webToolPartitionCookie: 'persisted-ok-2026'
        },
        networkAudit: {
          present: true,
          mainExternalBlocks: 0,
          sessionExternalBlocks: 0,
          auditEntryCount: 0
        }
      }
      const baseExpect = {
        expectedAssetRelPaths: ['assets/2026/12/a.png', 'assets/2026/12/b.png'],
        expectedClipboardImageId: 'clip-1',
        expectedClipboardImageSha256: 'abc123',
        expectedWebToolPartitionCookie: 'persisted-ok-2026'
      }

      // Valid output passes
      expect(() => validate('noop_inspect', 'candidate', validOut, baseExpect)).not.toThrow()
      // Missing phase output fails
      expect(() => validate('noop_inspect', 'candidate', null, baseExpect)).toThrow(/phaseOutput/i)
      // Failed asset decode fails
      expect(() =>
        validate(
          'noop_inspect',
          'candidate',
          {
            ...validOut,
            allAssetsLoadedInRenderer: false,
            assetChecks: [
              { relPath: 'assets/2026/12/a.png', ok: false, w: 0, h: 0 },
              { relPath: 'assets/2026/12/b.png', ok: true, w: 16, h: 16 }
            ]
          },
          baseExpect
        )
      ).toThrow(/assetLoad/i)
      // Missing asset in assetChecks fails even if allAssetsLoadedInRenderer=true
      expect(() =>
        validate(
          'noop_inspect',
          'candidate',
          {
            ...validOut,
            assetChecks: [{ relPath: 'assets/2026/12/a.png', ok: true, w: 16, h: 16 }]
          },
          baseExpect
        )
      ).toThrow(/assetPaths/i)
      // Clipboard readback false or SHA-256 mismatch fails
      expect(() =>
        validate(
          'noop_inspect',
          'v0.2.3',
          { ...validOut, clipboardImageReadbackOk: false },
          baseExpect
        )
      ).toThrow(/clipboardImage/i)
      expect(() =>
        validate(
          'noop_inspect',
          'v0.2.3',
          { ...validOut, clipboardImageSha256: 'wrong-sha' },
          baseExpect
        )
      ).toThrow(/clipboardImageSha256/i)
      // Web partition cookie missing fails
      expect(() =>
        validate(
          'noop_inspect',
          'candidate',
          { ...validOut, rendererUiState: { localStorage: {}, webToolPartitionCookie: null } },
          baseExpect
        )
      ).toThrow(/webToolPartitionCookie/i)
      // Missing networkAudit cannot default to 0
      expect(() =>
        validate('seed_v023', 'v0.2.3', { ...validOut, networkAudit: undefined }, {})
      ).toThrow(/networkAudit/i)
      // Simulated session external network event fails
      expect(() =>
        validate(
          'noop_inspect',
          'candidate',
          {
            ...validOut,
            networkAudit: { present: true, mainExternalBlocks: 0, sessionExternalBlocks: 1, auditEntryCount: 0 }
          },
          baseExpect
        )
      ).toThrow(/networkExternal/i)
    })
  })

  describe('5. Rework Group B: 12 Independent Storage Comparator Anomalies (B1-B12) & Backup Rotation', () => {
    function buildGroupBBaseFixture(rootDir: string) {
      const built = buildSyntheticVaultFixture(rootDir)
      const { vaultDir, userDataDir } = built.bundle

      // Ensure 1 local backup exists in master
      const db = new VaultDatabase(vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      let backupFileName = ''
      try {
        const b = db.createLocalBackup('manual')
        backupFileName = b.fileName
      } finally {
        db.close()
      }

      // Seed screenshot-config.json (B10), vaultless userData/ai-conversations.json (B11),
      // and synthetic mock-encrypted AI profile in markvault-config.json (B12)
      fs.writeFileSync(
        path.join(userDataDir, 'screenshot-config.json'),
        JSON.stringify(
          { capturePinShortcut: 'Alt+Shift+A', hideMainWindow: true, keepInTrayOnClose: true },
          null,
          2
        )
      )
      fs.writeFileSync(
        path.join(userDataDir, 'ai-conversations.json'),
        JSON.stringify(
          {
            version: 1,
            conversations: [
              {
                id: 'vaultless-ai-conv-1',
                title: '无仓库 AI 合成会话',
                noteId: null,
                noteTitle: null,
                pinned: false,
                model: 'mock-model-v1',
                createdAt: 1760000000000,
                updatedAt: 1760000001000,
                messages: [
                  { id: 'vm1', role: 'user', content: '无仓库合成问题', createdAt: 1760000000000 },
                  { id: 'vm2', role: 'assistant', content: '无仓库合成回复', createdAt: 1760000001000 }
                ]
              }
            ]
          },
          null,
          2
        )
      )
      const cfgPath = path.join(userDataDir, 'markvault-config.json')
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
      const mockCipherA = Buffer.from('MOCK_SAFE_STORAGE:mock-secret-alpha-001', 'utf8').toString('base64')
      cfg.activeAiProfileId = 'profile-b12'
      cfg.aiProfiles = [
        {
          id: 'profile-b12',
          name: 'Mock Profile B12',
          provider: 'openai',
          baseUrl: 'http://127.0.0.1:1/v1',
          model: 'mock-model-v1',
          encryptedApiKey: mockCipherA,
          keyEncryptedWithOs: true,
          temperature: 0.2,
          systemPrompt: '合成系统提示词'
        }
      ]
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2))

      return { ...built, backupFileName }
    }

    function runB1toB3Setup(rootDir: string) {
      const { bundle, ids } = buildGroupBBaseFixture(rootDir)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      const masterRawA = auditLib.readRawNoteFromVault!(bundle.vaultDir, ids.noteAId)!
      auditLib.setTreeReadOnly(path.join(rootDir, 'master'), true)

      const newPng = auditLib.generateSyntheticPng(16, 16, [255, 160, 0, 255], 77)
      const newPngSha = auditLib.sha256Bytes(newPng)
      const markerA = '[CANDIDATE_ROLLBACK_MARKER_A_2026]'

      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(rootDir, 'clone'),
        rootDir
      })
      const db = new VaultDatabase(clone.vaultDir, 'Candidate', { deferStartupBackup: true })
      let attId = ''
      let attRelPath = ''
      try {
        const att = db.saveAttachmentBuffer(newPng, 'rollback-new.png', 'image/png')
        attId = att.id
        attRelPath = att.relPath
        const cur = db.getNote(ids.noteAId)!
        db.updateNote(ids.noteAId, {
          contentMd: `${cur.contentMd}\n\n${markerA}\n\n![新增回退测试图片](${att.relPath})\n`
        })
      } finally {
        db.close()
      }
      const expectedBody = `${masterRawA.contentMd}\n\n${markerA}\n\n![新增回退测试图片](${attRelPath})\n`
      const declared = {
        expectedNoteUpdates: {
          [ids.noteAId]: {
            contentSha256: auditLib.sha256Text(expectedBody),
            contentByteLength: Buffer.byteLength(expectedBody, 'utf8'),
            revision: masterRawA.revision + 1,
            wordCount: auditLib.computeExpectedWordCount!(expectedBody),
            assetRefs: [ids.attARelPath, attRelPath].sort(),
            assetRefCounts: { [ids.attARelPath]: 1, [attRelPath]: 1 }
          }
        },
        expectedAddedAttachments: {
          [attId]: {
            relPath: attRelPath,
            sha256: newPngSha,
            sizeBytes: newPng.length,
            mimeType: 'image/png',
            originalName: 'rollback-new.png'
          }
        },
        expectedAddedNoteAttachments: [`${ids.noteAId}::${attId}`],
        expectedAddedNoteVersions: {
          allowedNoteIds: [ids.noteAId],
          maxAddedPerNote: 1,
          expectedContentSha256ByNoteId: { [ids.noteAId]: [auditLib.sha256Text(expectedBody)] }
        }
      }
      return { baseline, clone, ids, attId, attRelPath, markerA, declared }
    }

    it('B01: detects truncated original text on append even when DB recalculates hash', () => {
      const root = makeTempRoot('mv-compat-b01-')
      const { baseline, clone, ids, attRelPath, markerA, declared } = runB1toB3Setup(root)
      const db = new VaultDatabase(clone.vaultDir, 'Candidate', { deferStartupBackup: true })
      try {
        db.updateNote(ids.noteAId, {
          contentMd: `![图A](${ids.attARelPath})\n\n${markerA}\n\n![新增回退测试图片](${attRelPath})\n`
        })
      } finally {
        db.close()
      }
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), declared)
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'notes' && d.id === ids.noteAId && d.field === 'contentSha256')).toBe(true)
    })

    it('B02: detects missing note_attachments link for newly appended image', () => {
      const root = makeTempRoot('mv-compat-b02-')
      const { baseline, clone, ids, attId, declared } = runB1toB3Setup(root)
      const conn = new Database(path.join(clone.vaultDir, '.local', 'working.sqlite'))
      conn.prepare(`DELETE FROM note_attachments WHERE note_id = ? AND attachment_id = ?`).run(ids.noteAId, attId)
      conn.close()
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), declared)
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'noteAttachments' && d.id === `${ids.noteAId}::${attId}`)).toBe(true)
    })

    it('B03: detects unexpected unpinning (is_pinned=0) during valid append', () => {
      const root = makeTempRoot('mv-compat-b03-')
      const { baseline, clone, ids, declared } = runB1toB3Setup(root)
      const conn = new Database(path.join(clone.vaultDir, '.local', 'working.sqlite'))
      conn.prepare(`UPDATE notes SET is_pinned = 0 WHERE id = ?`).run(ids.noteAId)
      conn.close()
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), declared)
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'notes' && d.id === ids.noteAId && d.field === 'isPinned')).toBe(true)
    })

    it('B04: detects disappearance of the sole existing local backup', () => {
      const root = makeTempRoot('mv-compat-b04-')
      const { bundle, backupFileName } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      fs.unlinkSync(path.join(clone.vaultDir, '.local', 'backups', backupFileName))
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'local.backups' && d.id === backupFileName)).toBe(true)
    })

    it('B05: detects same-name backup replaced by valid SQLite DB missing reminders', () => {
      const root = makeTempRoot('mv-compat-b05-')
      const { bundle, backupFileName } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const bConn = new Database(path.join(clone.vaultDir, '.local', 'backups', backupFileName))
      bConn.exec(`DELETE FROM reminders`)
      bConn.close()
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'local.backups' && d.id === backupFileName)).toBe(true)
    })

    it('B06: detects reminders cleared in data/notes.sqlite while working.sqlite stays intact', () => {
      const root = makeTempRoot('mv-compat-b06-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const sConn = new Database(path.join(clone.vaultDir, 'data', 'notes.sqlite'))
      sConn.exec(`DELETE FROM reminders`)
      sConn.close()
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'snapshotDb.reminders')).toBe(true)
    })

    it('B07: detects last_snapshot_version forced equal to data_version while working-only note remains unsnapshotted', () => {
      const root = makeTempRoot('mv-compat-b07-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const wConn = new Database(path.join(clone.vaultDir, '.local', 'working.sqlite'))
      const dv = (wConn.prepare(`SELECT value FROM app_meta WHERE key = 'data_version'`).get() as { value: string }).value
      wConn.prepare(`UPDATE app_meta SET value = ? WHERE key = 'last_snapshot_version'`).run(dv)
      wConn.close()

      const checkDb = new VaultDatabase(clone.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      expect(checkDb.hasUnsnapshottedChanges()).toBe(false)
      expect(checkDb.createSnapshot(false).created).toBe(false)
      checkDb.close()

      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(res.unexpectedDiffs.some((d) => d.category === 'workingDb.syncState')).toBe(true)
    })

    it('B08: detects title mutation on an existing note_versions row', () => {
      const root = makeTempRoot('mv-compat-b08-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const hConn = new Database(path.join(clone.vaultDir, '.local', 'history.sqlite'))
      const firstVer = hConn.prepare(`SELECT id FROM note_versions ORDER BY id ASC LIMIT 1`).get() as { id: number }
      hConn.prepare(`UPDATE note_versions SET title = '被篡改的历史标题' WHERE id = ?`).run(firstVer.id)
      hConn.close()
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(
        res.unexpectedDiffs.some(
          (d) => d.category === 'history.noteVersions' && d.field === 'title'
        )
      ).toBe(true)
    })

    it('B09: detects conflict_count mutation on an existing sync_logs row', () => {
      const root = makeTempRoot('mv-compat-b09-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const hConn = new Database(path.join(clone.vaultDir, '.local', 'history.sqlite'))
      const firstLog = hConn.prepare(`SELECT id FROM sync_logs ORDER BY id ASC LIMIT 1`).get() as { id: number }
      hConn.prepare(`UPDATE sync_logs SET conflict_count = 9 WHERE id = ?`).run(firstLog.id)
      hConn.close()
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(
        res.unexpectedDiffs.some(
          (d) => d.category === 'history.syncLogs' && d.field === 'conflictCount'
        )
      ).toBe(true)
    })

    it('B10: detects flipped hideMainWindow in screenshot-config.json', () => {
      const root = makeTempRoot('mv-compat-b10-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const scPath = path.join(clone.userDataDir, 'screenshot-config.json')
      const sc = JSON.parse(fs.readFileSync(scPath, 'utf8'))
      sc.hideMainWindow = !sc.hideMainWindow
      fs.writeFileSync(scPath, JSON.stringify(sc, null, 2))
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(
        res.unexpectedDiffs.some(
          (d) => d.category === 'userData.screenshotConfig' && d.field === 'hideMainWindow'
        )
      ).toBe(true)
    })

    it('B11: detects cleared synthetic conversation in vaultless userData/ai-conversations.json', () => {
      const root = makeTempRoot('mv-compat-b11-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      fs.writeFileSync(
        path.join(clone.userDataDir, 'ai-conversations.json'),
        JSON.stringify({ version: 1, conversations: [] }, null, 2)
      )
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(
        res.unexpectedDiffs.some(
          (d) =>
            d.category === 'userData.vaultlessAiConversations' && d.id === 'vaultless-ai-conv-1'
        )
      ).toBe(true)
    })

    it('B12: detects non-empty mock ciphertext A replaced by different non-empty mock ciphertext B', () => {
      const root = makeTempRoot('mv-compat-b12-')
      const { bundle } = buildGroupBBaseFixture(root)
      const baseline = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)
      const clone = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'clone'),
        rootDir: root
      })
      const cfgPath = path.join(clone.userDataDir, 'markvault-config.json')
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
      cfg.aiProfiles[0].encryptedApiKey = Buffer.from(
        'MOCK_SAFE_STORAGE:mock-secret-DIFFERENT-999',
        'utf8'
      ).toString('base64')
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2))
      const res = auditLib.compareCompatSnapshots(baseline, auditLib.captureCompatSnapshot(clone), {})
      expect(res.ok).toBe(false)
      expect(
        res.unexpectedDiffs.some(
          (d) => d.category === 'userData.config' && d.field === 'aiProfiles'
        )
      ).toBe(true)
    })

    it('allows legal backup additions and 12-backup rolling rotation while rejecting illegal deletion', () => {
      // Subcase 0: Legal backup addition (1 -> 2 backups) passes when allowNewBackups=true and fails when not declared
      const rootAdd = makeTempRoot('mv-compat-rework-b-addbackup-')
      const { bundle: addBundle } = buildGroupBBaseFixture(rootAdd)
      const before1 = auditLib.captureCompatSnapshot(addBundle)
      auditLib.setTreeReadOnly(path.join(rootAdd, 'master'), true)
      const cloneAdd = auditLib.cloneFixtureBundle({
        sourceBundle: addBundle,
        targetBundleDir: path.join(rootAdd, 'add-1'),
        rootDir: rootAdd
      })
      const dbAdd = new VaultDatabase(cloneAdd.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      try {
        dbAdd.createLocalBackup('manual')
        expect(dbAdd.listLocalBackups()).toHaveLength(2)
      } finally {
        dbAdd.close()
      }
      const addSnap = auditLib.captureCompatSnapshot(cloneAdd)
      expect(auditLib.compareCompatSnapshots(before1, addSnap, { allowNewBackups: true }).ok).toBe(true)
      expect(auditLib.compareCompatSnapshots(before1, addSnap, {}).ok).toBe(false)

      const root = makeTempRoot('mv-compat-rework-b-rotation-')
      const { bundle } = buildGroupBBaseFixture(root)

      // Seed 12 distinct timestamped backups on master (1 already exists; create 11 more)
      const db = new VaultDatabase(bundle.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      const baseTime = Date.now() - 24 * 3_600_000
      try {
        const existing = db.listLocalBackups()
        fs.utimesSync(existing[0].fullPath, new Date(baseTime), new Date(baseTime))
        for (let i = 1; i < 12; i++) {
          const b = db.createLocalBackup('manual')
          const ts = new Date(baseTime + i * 60_000)
          fs.utimesSync(b.fullPath, ts, ts)
        }
        expect(db.listLocalBackups()).toHaveLength(12)
      } finally {
        db.close()
      }

      const before12 = auditLib.captureCompatSnapshot(bundle)
      auditLib.setTreeReadOnly(path.join(root, 'master'), true)

      // Subcase 1: Legal 13th backup prunes ONLY the oldest backup -> passes with backupRotationPolicy
      const cloneRotate = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'legal-rotate'),
        rootDir: root
      })
      const dbRot = new VaultDatabase(cloneRotate.vaultDir, 'CompatUnitHost', { deferStartupBackup: true })
      try {
        dbRot.createLocalBackup('manual')
        expect(dbRot.listLocalBackups()).toHaveLength(12)
      } finally {
        dbRot.close()
      }
      const rotPass = auditLib.compareCompatSnapshots(before12, auditLib.captureCompatSnapshot(cloneRotate), {
        allowNewBackups: true,
        backupRotationKeepCount: 12
      })
      expect(rotPass.ok).toBe(true)

      // Subcase 2: Deleting a NEWER (non-oldest) backup MUST STILL FAIL even when rotation policy is enabled!
      const cloneBadDel = auditLib.cloneFixtureBundle({
        sourceBundle: bundle,
        targetBundleDir: path.join(root, 'illegal-del'),
        rootDir: root
      })
      const backupsDir = path.join(cloneBadDel.vaultDir, '.local', 'backups')
      const sortedByMtime = fs
        .readdirSync(backupsDir)
        .filter((f) => f.endsWith('.sqlite'))
        .map((f) => ({ f, mtime: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
      fs.unlinkSync(path.join(backupsDir, sortedByMtime[0].f))
      const badDelRes = auditLib.compareCompatSnapshots(before12, auditLib.captureCompatSnapshot(cloneBadDel), {
        allowNewBackups: true,
        backupRotationKeepCount: 12
      })
      expect(badDelRes.ok).toBe(false)
      expect(
        badDelRes.unexpectedDiffs.some((d) => d.category === 'local.backups' && d.id === sortedByMtime[0].f)
      ).toBe(true)
    })
  })

  describe('6. Rework Group C: Real API Storage Keys, Full out/ Manifest Hash, Safe Exclusive Report Output', () => {
    it('C1: validates real mv:api:envs:v1 (rows), mv:api:bookmarks:v1, mv:api:history:v1 keys and fails when any real key is removed', () => {
      expect(typeof auditLib.validateApiWorkbenchLocalStorage).toBe('function')
      const validateApi = auditLib.validateApiWorkbenchLocalStorage!
      const validLs: Record<string, string | null> = {
        'mv:api:envs:v1': JSON.stringify([
          {
            id: 'env-synth',
            name: 'SyntheticCompatEnv',
            rows: [
              { id: 'r1', key: 'baseUrl', value: 'http://127.0.0.1:1', enabled: true },
              { id: 'r2', key: 'mockHeader', value: 'synth-val', enabled: true }
            ]
          }
        ]),
        'mv:api:bookmarks:v1': JSON.stringify([
          {
            id: 'bm-synth-1',
            name: '合成收藏请求',
            method: 'GET',
            url: '{{baseUrl}}/health',
            params: [],
            headers: [],
            authKind: 'none',
            authToken: '',
            authUser: '',
            authPass: '',
            authKeyName: 'X-API-Key',
            authKeyIn: 'header',
            bodyKind: 'none',
            body: '',
            formRows: [],
            updatedAt: 1760000000000
          }
        ]),
        'mv:api:history:v1': JSON.stringify([
          {
            id: 'hist-synth-1',
            name: '合成历史请求',
            method: 'GET',
            url: '{{baseUrl}}/ping',
            params: [],
            headers: [],
            authKind: 'none',
            authToken: '',
            authUser: '',
            authPass: '',
            authKeyName: 'X-API-Key',
            authKeyIn: 'header',
            bodyKind: 'none',
            body: '',
            formRows: [],
            status: 200,
            elapsedMs: 12,
            updatedAt: 1760000000000
          }
        ])
      }
      expect(validateApi(validLs).ok).toBe(true)

      // Removing mv:api:envs:v1, mv:api:bookmarks:v1, or mv:api:history:v1 MUST fail!
      expect(validateApi({ ...validLs, 'mv:api:envs:v1': null }).ok).toBe(false)
      expect(validateApi({ ...validLs, 'mv:api:bookmarks:v1': null }).ok).toBe(false)
      expect(validateApi({ ...validLs, 'mv:api:history:v1': null }).ok).toBe(false)

      // Legacy wrong shape using `variables` instead of `rows` MUST fail!
      expect(
        validateApi({
          ...validLs,
          'mv:api:envs:v1': JSON.stringify([{ id: 'e', name: 'Bad', variables: [{ key: 'a', value: 'b' }] }])
        }).ok
      ).toBe(false)
    })

    it('C3: detects renderer-only changes across full out/ manifest even when main and preload entries are identical', () => {
      expect(typeof auditLib.computeBuildManifest).toBe('function')
      const computeManifest = auditLib.computeBuildManifest!
      const root = makeTempRoot('mv-compat-rework-c3-')
      const outA = path.join(root, 'out-a')
      const outB = path.join(root, 'out-b')

      for (const dir of [outA, outB]) {
        fs.mkdirSync(path.join(dir, 'main', 'chunks'), { recursive: true })
        fs.mkdirSync(path.join(dir, 'preload'), { recursive: true })
        fs.mkdirSync(path.join(dir, 'renderer', 'assets'), { recursive: true })
        fs.writeFileSync(path.join(dir, 'main', 'index.js'), 'MAIN_IDENTICAL_BYTES')
        fs.writeFileSync(path.join(dir, 'main', 'syncWorker.js'), 'WORKER_IDENTICAL_BYTES')
        fs.writeFileSync(path.join(dir, 'preload', 'index.js'), 'PRELOAD_IDENTICAL_BYTES')
        fs.writeFileSync(path.join(dir, 'renderer', 'index.html'), '<html><body>v1</body></html>')
        fs.writeFileSync(path.join(dir, 'renderer', 'assets', 'app.js'), 'console.log("v1")')
      }

      const mA = computeManifest(outA)
      const mB = computeManifest(outB)
      expect(mA.fileCount).toBe(5)
      expect(mA.manifestSha256).toBe(mB.manifestSha256)

      // Modify ONLY a renderer file while keeping main/index.js and preload/index.js identical
      fs.writeFileSync(path.join(outB, 'renderer', 'assets', 'app.js'), 'console.log("v2-step1-fix")')
      const mBChanged = computeManifest(outB)
      expect(mBChanged.files['main/index.js']).toBe(mA.files['main/index.js'])
      expect(mBChanged.files['preload/index.js']).toBe(mA.files['preload/index.js'])
      expect(mBChanged.manifestSha256).not.toBe(mA.manifestSha256)
    })

    it('C4: enforces dedicated report directory, exclusive creation (anti-overwrite), and rejects path traversal', () => {
      expect(typeof auditLib.writeExclusiveCompatReport).toBe('function')
      const writeReport = auditLib.writeExclusiveCompatReport!
      const root = makeTempRoot('mv-compat-rework-c4-')
      const reportDir = path.join(root, 'qa-reports')
      const target = path.join(reportDir, 'run-001.json')

      // 1. Fresh file inside dedicated directory succeeds
      const writtenPath = writeReport(reportDir, target, { status: 'ok', counts: { notes: 1 } })
      expect(fs.existsSync(writtenPath)).toBe(true)
      const origBytes = fs.readFileSync(writtenPath, 'utf8')

      // 2. Existing file MUST be refused (no overwrite!) and original content stays untouched
      expect(() => writeReport(reportDir, target, { status: 'overwrite-attempt' })).toThrow(/already exists|EEXIST/i)
      expect(fs.readFileSync(writtenPath, 'utf8')).toBe(origBytes)

      // 3. Path traversal / outside dedicated directory MUST be refused
      expect(() =>
        writeReport(reportDir, path.join(reportDir, '..', 'escape.json'), { status: 'escape' })
      ).toThrow(/ISOLATION VIOLATION|outside/i)
      expect(() =>
        writeReport(reportDir, path.join(os.tmpdir(), `outside-${Date.now()}.json`), { status: 'outside' })
      ).toThrow(/ISOLATION VIOLATION|outside/i)

      // 4. Public report sanitization strips raw paths, bodies, config values, and secrets/ciphertexts
      const sanitizedTarget = path.join(reportDir, 'run-002-sanitized.json')
      writeReport(reportDir, sanitizedTarget, {
        status: 'ok',
        syntheticId: 'note-synth-1',
        counts: { notes: 5 },
        rawPath: '/Users/alice/Documents/real-vault',
        apiKey: 'mock-sk-never-emit',
        contentMd: 'secret body text',
        nested: {
          note: 'MOCK_SAFE_STORAGE:secret-value',
          absPath: '/var/folders/xx/markvault-compat-step0-123/vault'
        }
      })
      const rawOut = fs.readFileSync(sanitizedTarget, 'utf8')
      expect(rawOut).toContain('note-synth-1')
      expect(rawOut).not.toContain('/Users/alice')
      expect(rawOut).not.toContain('mock-sk-never-emit')
      expect(rawOut).not.toContain('secret body text')
      expect(rawOut).not.toContain('MOCK_SAFE_STORAGE:')
      expect(rawOut).not.toContain('/var/folders/xx/')

      // 5. CLI entrypoint rejects existing report file and outside paths immediately (no overwrite)
      const cliScript = path.resolve(__dirname, '../scripts/test-compat-baseline.cjs')
      const cliOverwrite = spawnSync(
        process.execPath,
        [cliScript, `--report-dir=${reportDir}`, `--report-json=${target}`, '--skip-vitest'],
        { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
      )
      expect(cliOverwrite.status).not.toBe(0)
      expect(fs.readFileSync(target, 'utf8')).toBe(origBytes)

      const cliEscape = spawnSync(
        process.execPath,
        [cliScript, `--report-dir=${reportDir}`, `--report-json=${path.join(reportDir, '..', 'escape-cli.json')}`, '--skip-vitest'],
        { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
      )
      expect(cliEscape.status).not.toBe(0)
      expect(fs.existsSync(path.join(reportDir, '..', 'escape-cli.json'))).toBe(false)
    })
  })
})
