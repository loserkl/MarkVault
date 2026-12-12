import fs from 'fs'
import os from 'os'
import path from 'path'
import { EventEmitter } from 'events'
import { execFileSync } from 'child_process'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { GitSyncService, cloneVaultFromGit } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import { extractGitBlobFromCommit } from '../src/main/sync/pipeline'
import { SyncIntegrityError } from '../src/main/sync/errors'
import {
  listVaultRecoveryDrafts,
  removeVaultRecoveryDraft,
  saveVaultRecoveryDraft
} from '../src/main/core/recoveryDrafts'
import { LocalRecoveryDraftStore, type StorageLike } from '../src/renderer/src/utils/autosaveDraftStore'
import { AutosaveQueue } from '../src/renderer/src/utils/autosaveQueue'
import type { RecoveryDraftEntry, UpdateNoteResult } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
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

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('P0-1: Git Snapshot Extraction 3-State Guard & Strict Merger Reads', () => {
  it('aborts sync instead of overwriting local edits when local snapshot extraction fails (ENOSPC)', async () => {
    const remoteBareDir = makeTempDir('mv-p01-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const devADir = makeTempDir('mv-p01-a-')
    const dbA = new VaultDatabase(devADir, 'DeviceA', { deferStartupBackup: true })
    const cfgA = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const syncA = new GitSyncService({ db: dbA, getConfig: () => cfgA, getToken: () => '', useWorker: false })

    const devBDir = path.join(makeTempDir('mv-p01-b-parent-'), 'vault-b')
    let dbB: VaultDatabase | null = null
    let syncB: GitSyncService | null = null
    let dbClone: VaultDatabase | null = null

    try {
      dbA.createNote({ title: '共同初始笔记', contentMd: 'Base content' })
      expect((await syncA.syncNow('manual')).ok).toBe(true)

      await cloneVaultFromGit({
        remoteUrl: remoteBareDir,
        branch: 'main',
        authType: 'none',
        targetDir: devBDir
      })
      dbB = new VaultDatabase(devBDir, 'DeviceB', { deferStartupBackup: true })
      const cfgB = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
      syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '', useWorker: false })

      // Diverged edits: B adds Note B and pushes; A adds Note A locally
      const noteB = dbB.createNote({ title: '笔记 B', contentMd: '来自设备 B 的内容' })
      expect((await syncB.syncNow('manual')).ok).toBe(true)

      const noteA = dbA.createNote({ title: '笔记 A', contentMd: '来自设备 A 的本地新增内容' })

      // Simulate temp-file write failure (ENOSPC) when extracting pre-merge.sqlite from HEAD
      const realCreateWriteStream = fs.createWriteStream
      const writeSpy = vi.spyOn(fs, 'createWriteStream').mockImplementation(((filePath: fs.PathLike, options?: unknown) => {
        if (String(filePath).endsWith('pre-merge.sqlite')) {
          const fake = new EventEmitter() as unknown as fs.WriteStream
          ;(fake as unknown as { writable: boolean }).writable = true
          ;(fake as unknown as { closed: boolean }).closed = false
          ;(fake as unknown as { write: () => boolean }).write = () => false
          ;(fake as unknown as { end: () => void }).end = () => {}
          ;(fake as unknown as { destroy: () => void }).destroy = () => {
            ;(fake as unknown as { closed: boolean }).closed = true
            fake.emit('close')
          }
          queueMicrotask(() => {
            const err = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
            fake.emit('error', err)
          })
          return fake
        }
        return realCreateWriteStream(filePath, options as Parameters<typeof fs.createWriteStream>[1])
      }) as typeof fs.createWriteStream)

      const failedSync = await syncA.syncNow('manual')
      writeSpy.mockRestore()

      // Sync MUST fail cleanly (never silently adopt remote DB and wipe Note A!)
      expect(failedSync.ok).toBe(false)
      expect(failedSync.status).toBe('error')
      expect(failedSync.message).toMatch(/磁盘空间不足/)
      expect(syncA.getStatus().errorKind).toBe('disk')
      expect(dbA.getNote(noteA.id)?.contentMd).toBe('来自设备 A 的本地新增内容')

      // After disk space recovers, retrying sync merges BOTH Note A and Note B cleanly and pushes to remote
      const recoveredSync = await syncA.syncNow('manual')
      expect(recoveredSync.ok).toBe(true)
      expect(dbA.getNote(noteA.id)?.contentMd).toBe('来自设备 A 的本地新增内容')
      expect(dbA.getNote(noteB.id)?.contentMd).toBe('来自设备 B 的内容')

      // Fresh clone from remote MUST contain both Note A and Note B
      const verifyCloneDir = path.join(makeTempDir('mv-p01-verify-'), 'vault-clone')
      await cloneVaultFromGit({
        remoteUrl: remoteBareDir,
        branch: 'main',
        authType: 'none',
        targetDir: verifyCloneDir
      })
      dbClone = new VaultDatabase(verifyCloneDir, 'VerifyClone', { deferStartupBackup: true })
      expect(dbClone.getNote(noteA.id)?.contentMd).toBe('来自设备 A 的本地新增内容')
      expect(dbClone.getNote(noteB.id)?.contentMd).toBe('来自设备 B 的内容')
    } finally {
      syncA.stopScheduler()
      syncB?.stopScheduler()
      dbA.close()
      dbB?.close()
      dbClone?.close()
    }
  })

  it('distinguishes present, confirmed-missing, and error (timeout / write failure) in extractGitBlobFromCommit', async () => {
    const repoDir = makeTempDir('mv-p01-blob-states-')
    execFileSync('git', ['init', '-b', 'main', repoDir])
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir })

    // Commit 1: README only (data/notes.sqlite genuinely missing)
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Empty repo\n', 'utf8')
    execFileSync('git', ['add', 'README.md'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'init readme'], { cwd: repoDir })
    const commitMissing = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir }).toString().trim()

    // Commit 2: includes data/notes.sqlite
    fs.mkdirSync(path.join(repoDir, 'data'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'data', 'notes.sqlite'), 'SQLITE_PAYLOAD_BYTES', 'utf8')
    execFileSync('git', ['add', 'data/notes.sqlite'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'add snapshot'], { cwd: repoDir })
    const commitPresent = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir }).toString().trim()

    const outDir = makeTempDir('mv-p01-out-')

    // 1. Confirmed missing
    const missingRes = await extractGitBlobFromCommit(
      commitMissing,
      'data/notes.sqlite',
      path.join(outDir, 'missing.sqlite'),
      { cwd: repoDir }
    )
    expect(missingRes.status).toBe('missing')

    // 2. Present
    const presentOut = path.join(outDir, 'present.sqlite')
    const presentRes = await extractGitBlobFromCommit(
      commitPresent,
      'data/notes.sqlite',
      presentOut,
      { cwd: repoDir }
    )
    expect(presentRes.status).toBe('present')
    expect(fs.readFileSync(presentOut, 'utf8')).toBe('SQLITE_PAYLOAD_BYTES')

    // 3. Temp file write failure (non-existent parent directory -> ENOENT write stream error)
    const writeErrRes = await extractGitBlobFromCommit(
      commitPresent,
      'data/notes.sqlite',
      path.join(outDir, 'no-such-dir', 'fail.sqlite'),
      { cwd: repoDir }
    )
    expect(writeErrRes.status).toBe('error')

    // 4. Git timeout when extracting blob (POSIX shell wrapper sleeping on `show`)
    if (process.platform !== 'win32') {
      const realGitBin = execFileSync('which', ['git']).toString().trim()
      const fakeGit = path.join(outDir, 'slow-git.sh')
      fs.writeFileSync(
        fakeGit,
        `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "show" ]; then
    sleep 3
    exit 0
  fi
done
exec "${realGitBin}" "$@"
`,
        { mode: 0o755 }
      )
      const timeoutRes = await extractGitBlobFromCommit(
        commitPresent,
        'data/notes.sqlite',
        path.join(outDir, 'timeout.sqlite'),
        { cwd: repoDir, gitBin: fakeGit, timeoutMs: 400 }
      )
      expect(timeoutRes.status).toBe('error')
      if (timeoutRes.status === 'error') {
        expect(timeoutRes.message).toMatch(/超时|timed out/i)
      }
    }
  })

  it('refuses to swallow required-table SQL errors in mergeSqliteDatabases while staying compatible with legacy DBs missing reminders', () => {
    const dirA = makeTempDir('mv-p01-merge-a-')
    const dirB = makeTempDir('mv-p01-merge-b-')
    const outDir = makeTempDir('mv-p01-merge-out-')
    const dbA = new VaultDatabase(dirA, 'A', { deferStartupBackup: true })
    const dbB = new VaultDatabase(dirB, 'B', { deferStartupBackup: true })

    try {
      dbA.createNote({ title: 'Note A', contentMd: 'A' })
      dbB.createNote({ title: 'Note B', contentMd: 'B' })

      const snapA = path.join(outDir, 'a.sqlite')
      const snapB = path.join(outDir, 'b.sqlite')
      dbA.vacuumWorkingInto(snapA)
      dbB.vacuumWorkingInto(snapB)

      // Drop optional reminders table from snapB -> merge MUST still succeed
      const legacyConn = new Database(snapB)
      legacyConn.exec(`DROP TABLE reminders`)
      legacyConn.close()

      const okOut = path.join(outDir, 'merged-ok.sqlite')
      expect(() =>
        mergeSqliteDatabases({
          localDbPath: snapA,
          remoteDbPath: snapB,
          baseDbPath: null,
          outputDbPath: okOut
        })
      ).not.toThrow()

      // Drop required `notes` table from snapA -> merge MUST throw SyncIntegrityError (never return [])
      const brokenConn = new Database(snapA)
      brokenConn.exec(`DROP TABLE notes`)
      brokenConn.close()

      expect(() =>
        mergeSqliteDatabases({
          localDbPath: snapA,
          remoteDbPath: snapB,
          baseDbPath: null,
          outputDbPath: path.join(outDir, 'merged-bad.sqlite')
        })
      ).toThrow(SyncIntegrityError)
    } finally {
      dbA.close()
      dbB.close()
    }
  })
})

describe('P0-2: Autosave Conflict Draft Preservation, EditSeq & Flush Ack Protocol', () => {
  it('transfers newer keystrokes typed during an in-flight conflicting save onto the conflict copy (AB never loses B)', async () => {
    const dir = makeTempDir('mv-p02-conflict-')
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })
    const storage = createMemoryStorage()
    const draftStore = new LocalRecoveryDraftStore(storage)

    try {
      const original = db.createNote({ title: '周报', contentMd: '初始内容' })
      // Simulate another device updating the note to revision 2
      db.updateNote(original.id, { contentMd: '远端最新内容' })

      let releaseFirstIpc!: (res: UpdateNoteResult) => void
      let callCount = 0
      const conflictEvents: Array<{ transferredToCopy: boolean; conflictCopyId: string }> = []

      const queue = new AutosaveQueue({
        draftStore,
        debounceMs: 5,
        updateNoteChecked: (noteId, patch, baseRevision) => {
          callCount++
          const result = db.updateNoteChecked(noteId, patch, baseRevision)
          if (callCount === 1) {
            return new Promise<UpdateNoteResult>((resolve) => {
              releaseFirstIpc = () => resolve(result)
            })
          }
          return Promise.resolve(result)
        },
        onConflict: (ev) => {
          conflictEvents.push({
            transferredToCopy: ev.transferredToCopy,
            conflictCopyId: ev.res.conflictCopyId
          })
        }
      })

      // 1. User types "A" against stale baseRevision=1 and starts saving
      queue.schedule({ id: original.id, revision: 1 }, '周报', 'A')
      const drainPromise = queue.drain()

      // 2. While first IPC ("A") is still in flight, user keeps typing "AB" and edits title
      queue.schedule({ id: original.id, revision: 1 }, '周报-补充', 'AB')

      // 3. First IPC returns status='conflict' with conflict copy containing "A"
      releaseFirstIpc(undefined as unknown as UpdateNoteResult)
      const drainedOk = await drainPromise

      expect(drainedOk).toBe(true)
      expect(callCount).toBe(2)
      expect(conflictEvents).toHaveLength(1)
      expect(conflictEvents[0].transferredToCopy).toBe(true)

      // Original note retains remote update untouched
      expect(db.getNote(original.id)?.contentMd).toBe('远端最新内容')

      // Conflict copy MUST contain the latest "AB" AND preserve the updated title + conflict suffix!
      const copy = db.getNote(conflictEvents[0].conflictCopyId)
      expect(copy).not.toBeNull()
      expect(copy?.contentMd).toBe('AB')
      expect(copy?.title).toMatch(/^周报-补充 \[冲突副本/)
      expect(queue.pendingCount()).toBe(0)
      expect(draftStore.list()).toHaveLength(0)
    } finally {
      db.close()
    }
  })

  it('reports failed flush ack and persists recoverable local + disk drafts when save fails (and never leaks locked notes)', async () => {
    const dir = makeTempDir('mv-p02-flush-')
    const localDir = path.join(dir, '.local')
    const storage = createMemoryStorage()
    const draftStore = new LocalRecoveryDraftStore(storage)
    const db = new VaultDatabase(dir, 'MacBook', { deferStartupBackup: true })

    try {
      const normalNote = db.createNote({ title: '草稿笔记', contentMd: '初始' })
      db.setLockPassword('pass1234')
      const lockedNote = db.createNote({ title: '加密笔记', contentMd: '机密初始' })
      db.setNoteLocked(lockedNote.id, true)

      let failWrites = true
      const queue = new AutosaveQueue({
        draftStore,
        persistDiskDraft: (entry: RecoveryDraftEntry) => {
          saveVaultRecoveryDraft(localDir, entry)
        },
        removeDiskDraft: (noteId?: string) => {
          removeVaultRecoveryDraft(localDir, noteId)
        },
        updateNoteChecked: async (noteId, patch, baseRevision) => {
          if (failWrites) {
            throw new Error('SQLITE_BUSY: database is locked')
          }
          return db.updateNoteChecked(noteId, patch, baseRevision)
        }
      })

      queue.schedule({ id: normalNote.id, revision: normalNote.revision, isLocked: false }, '草稿笔记', '未保存的关键内容')
      queue.schedule({ id: lockedNote.id, revision: lockedNote.revision, isLocked: true }, '加密笔记', 'TOP_SECRET_DRAFT')

      const failedAck = await queue.flushForAck()
      expect(failedAck.status).toBe('failed')
      expect(failedAck.pendingCount).toBe(2)
      expect(failedAck.error).toContain('SQLITE_BUSY')

      // Normal note draft MUST be persisted in BOTH localStorage and vault disk recovery store
      expect(draftStore.get(normalNote.id)?.contentMd).toBe('未保存的关键内容')
      const diskDrafts = listVaultRecoveryDrafts(localDir)
      expect(diskDrafts.map((d) => d.noteId)).toEqual([normalNote.id])
      expect(diskDrafts[0].contentMd).toBe('未保存的关键内容')

      // Locked note plaintext MUST NOT be written to unencrypted draft stores
      expect(draftStore.get(lockedNote.id)).toBeNull()
      expect(diskDrafts.some((d) => d.noteId === lockedNote.id)).toBe(false)

      // Once DB recovers, flushForAck succeeds and clears all recovery drafts
      failWrites = false
      const okAck = await queue.flushForAck()
      expect(okAck.status).toBe('ok')
      expect(okAck.pendingCount).toBe(0)
      expect(db.getNote(normalNote.id)?.contentMd).toBe('未保存的关键内容')
      expect(db.getNote(lockedNote.id)?.contentMd).toBe('TOP_SECRET_DRAFT')
      expect(draftStore.list()).toHaveLength(0)
      expect(listVaultRecoveryDrafts(localDir)).toHaveLength(0)
    } finally {
      db.close()
    }
  })
})

describe('P0-3: Main DB Transaction Consistency & FTS Derived-Index Recovery', () => {
  it('commits note + data_version + pending FTS atomically when FTS write fails, survives remote sync, and self-heals FTS', async () => {
    const remoteBareDir = makeTempDir('mv-p03-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const devADir = makeTempDir('mv-p03-a-')
    const dbA = new VaultDatabase(devADir, 'DeviceA', { deferStartupBackup: true })
    const cfgA = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const syncA = new GitSyncService({ db: dbA, getConfig: () => cfgA, getToken: () => '', useWorker: false })

    const devBDir = path.join(makeTempDir('mv-p03-b-parent-'), 'vault-b')
    let dbB: VaultDatabase | null = null
    let syncB: GitSyncService | null = null

    try {
      dbA.createNote({ title: '基线笔记', contentMd: 'Baseline' })
      expect((await syncA.syncNow('manual')).ok).toBe(true)
      expect(dbA.hasUnsnapshottedChanges()).toBe(false)

      await cloneVaultFromGit({
        remoteUrl: remoteBareDir,
        branch: 'main',
        authType: 'none',
        targetDir: devBDir
      })
      dbB = new VaultDatabase(devBDir, 'DeviceB', { deferStartupBackup: true })
      const cfgB = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
      syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '', useWorker: false })

      const remoteNote = dbB.createNote({ title: '远端新增', contentMd: 'Remote note content' })
      expect((await syncB.syncNow('manual')).ok).toBe(true)

      // Inject persistent FTS write failure on Device A
      const ftsSpy = vi.spyOn(dbA, 'upsertNoteFts').mockImplementation(() => {
        throw new Error('Simulated FTS corruption')
      })

      const noteA = dbA.createNote({
        title: 'FTS故障下新建笔记',
        contentMd: '正文关键词 FTS_RECOVERY_TOKEN_999'
      })

      // 1. Note is saved, data_version bumped atomically, and pending FTS outbox recorded
      expect(dbA.getNote(noteA.id)?.title).toBe('FTS故障下新建笔记')
      expect(dbA.hasUnsnapshottedChanges()).toBe(true)
      expect(dbA.listPendingFtsNoteIds()).toContain(noteA.id)

      // 2. Even while FTS is still failing, search degrades to main DB and STILL finds the note!
      const fallbackHits = dbA.searchNotes('FTS_RECOVERY_TOKEN_999')
      expect(fallbackHits.some((h) => h.note.id === noteA.id)).toBe(true)

      // 3. Recover FTS: search automatically drains pending queue and clears fts_pending_updates
      ftsSpy.mockRestore()
      const healedHits = dbA.searchNotes('FTS_RECOVERY_TOKEN_999')
      expect(healedHits.some((h) => h.note.id === noteA.id)).toBe(true)
      expect(dbA.listPendingFtsNoteIds()).toEqual([])

      // 4. Next remote sync MUST preserve noteA alongside remoteNote!
      const syncRes = await syncA.syncNow('manual')
      expect(syncRes.ok).toBe(true)
      expect(dbA.getNote(noteA.id)?.contentMd).toBe('正文关键词 FTS_RECOVERY_TOKEN_999')
      expect(dbA.getNote(remoteNote.id)?.contentMd).toBe('Remote note content')
    } finally {
      syncA.stopScheduler()
      syncB?.stopScheduler()
      dbA.close()
      dbB?.close()
    }
  })

  it('replays pending FTS updates automatically upon VaultDatabase reopen after a prior FTS failure', () => {
    const dir = makeTempDir('mv-p03-reopen-')
    const db1 = new VaultDatabase(dir, 'Mac', { deferStartupBackup: true })
    let createdId = ''
    try {
      vi.spyOn(db1, 'upsertNoteFts').mockImplementation(() => {
        throw new Error('FTS temporarily unavailable')
      })
      const created = db1.createNote({ title: '重启自愈测试', contentMd: 'RESTART_HEAL_TOKEN_777' })
      createdId = created.id
      expect(db1.listPendingFtsNoteIds()).toEqual([createdId])
    } finally {
      db1.close()
    }

    vi.restoreAllMocks()
    const db2 = new VaultDatabase(dir, 'Mac', { deferStartupBackup: true })
    try {
      expect(db2.listPendingFtsNoteIds()).toEqual([])
      const hits = db2.searchNotes('RESTART_HEAL_TOKEN_777')
      expect(hits.map((h) => h.note.id)).toEqual([createdId])
    } finally {
      db2.close()
    }
  })
})

describe('P0-4: Field-Level 3-Way Note Merge & Conservative Lock Preservation', () => {
  it('preserves device A lock, favorite, pin, and folder when device B concurrently edits note body', () => {
    const dirBase = makeTempDir('mv-p04-base-')
    const dirA = makeTempDir('mv-p04-a-')
    const dirB = makeTempDir('mv-p04-b-')
    const outDir = makeTempDir('mv-p04-out-')

    const dbBase = new VaultDatabase(dirBase, 'Base', { deferStartupBackup: true })
    let dbA: VaultDatabase | null = null
    let dbB: VaultDatabase | null = null
    let dbMerged: VaultDatabase | null = null

    try {
      dbBase.setLockPassword('secret2026', '锁提示')
      const folder = dbBase.createFolder('机密目录', null)
      const note = dbBase.createNote({
        title: '核心计划',
        contentMd: '初始正文内容 BASE_BODY'
      })

      const baseSnap = path.join(outDir, 'base.sqlite')
      dbBase.vacuumWorkingInto(baseSnap)

      // Clone base into Device A and Device B
      fs.mkdirSync(path.join(dirA, 'data'), { recursive: true })
      fs.copyFileSync(baseSnap, path.join(dirA, 'data', 'notes.sqlite'))
      fs.mkdirSync(path.join(dirB, 'data'), { recursive: true })
      fs.copyFileSync(baseSnap, path.join(dirB, 'data', 'notes.sqlite'))

      dbA = new VaultDatabase(dirA, 'DeviceA', { deferStartupBackup: true })
      dbB = new VaultDatabase(dirB, 'DeviceB', { deferStartupBackup: true })

      // Device A locks, favorites, pins, and moves the note (without changing body)
      dbA.updateNote(note.id, {
        isLocked: true,
        isFavorite: true,
        isPinned: true,
        folderId: folder.id
      })

      // Device B edits the body (unaware of A's lock/favorite/pin/folder move)
      dbB.updateNote(note.id, {
        contentMd: '设备 B 修改后的最新机密正文 UPDATED_SECRET_BODY_888'
      })

      const snapA = path.join(outDir, 'a.sqlite')
      const snapB = path.join(outDir, 'b.sqlite')
      const mergedPath = path.join(outDir, 'merged.sqlite')
      dbA.vacuumWorkingInto(snapA)
      dbB.vacuumWorkingInto(snapB)

      const report = mergeSqliteDatabases({
        localDbPath: snapA,
        remoteDbPath: snapB,
        baseDbPath: baseSnap,
        outputDbPath: mergedPath
      })
      expect(report.conflictCopiesCreated).toBe(0)

      const mergedVaultDir = makeTempDir('mv-p04-merged-')
      fs.mkdirSync(path.join(mergedVaultDir, 'data'), { recursive: true })
      fs.copyFileSync(mergedPath, path.join(mergedVaultDir, 'data', 'notes.sqlite'))
      dbMerged = new VaultDatabase(mergedVaultDir, 'Merged', { deferStartupBackup: true })

      const mergedNote = dbMerged.getNote(note.id)!
      expect(mergedNote.contentMd).toBe('设备 B 修改后的最新机密正文 UPDATED_SECRET_BODY_888')
      expect(mergedNote.isLocked).toBe(true)
      expect(mergedNote.isFavorite).toBe(true)
      expect(mergedNote.isPinned).toBe(true)
      expect(mergedNote.folderId).toBe(folder.id)

      // Privacy invariants: locked note MUST NOT leak into mirror export or FTS search
      dbMerged.exportMirrorMarkdown()
      const exportedFiles = fs.existsSync(dbMerged.paths.exportsDir)
        ? (fs.readdirSync(dbMerged.paths.exportsDir, { recursive: true }) as string[])
        : []
      expect(exportedFiles.some((f) => String(f).includes('核心计划'))).toBe(false)
      expect(dbMerged.searchNotes('UPDATED_SECRET_BODY_888')).toHaveLength(0)
    } finally {
      dbBase.close()
      dbA?.close()
      dbB?.close()
      dbMerged?.close()
    }
  })

  it('merges disjoint title vs body edits cleanly, honors clean unlock, and keeps lock on concurrent unlock+edit or conflict copy', () => {
    const dirBase = makeTempDir('mv-p04-rules-base-')
    const outDir = makeTempDir('mv-p04-rules-out-')
    const dbBase = new VaultDatabase(dirBase, 'Base', { deferStartupBackup: true })

    let dbA: VaultDatabase | null = null
    let dbB: VaultDatabase | null = null
    let dbMerged: VaultDatabase | null = null

    try {
      dbBase.setLockPassword('secret2026')
      const nTitleBody = dbBase.createNote({ title: '旧标题', contentMd: '旧正文' })
      const nCleanUnlock = dbBase.createNote({ title: '可解锁', contentMd: '可解锁正文', isLocked: true })
      const nUnsafeUnlock = dbBase.createNote({ title: '并发改锁', contentMd: '原始密文', isLocked: true })
      const nBothBodyLock = dbBase.createNote({ title: '双端正文冲突', contentMd: '基础正文' })

      const baseSnap = path.join(outDir, 'base.sqlite')
      dbBase.vacuumWorkingInto(baseSnap)

      const dirA = makeTempDir('mv-p04-rules-a-')
      const dirB = makeTempDir('mv-p04-rules-b-')
      fs.mkdirSync(path.join(dirA, 'data'), { recursive: true })
      fs.copyFileSync(baseSnap, path.join(dirA, 'data', 'notes.sqlite'))
      fs.mkdirSync(path.join(dirB, 'data'), { recursive: true })
      fs.copyFileSync(baseSnap, path.join(dirB, 'data', 'notes.sqlite'))

      dbA = new VaultDatabase(dirA, 'DeviceA', { deferStartupBackup: true })
      dbB = new VaultDatabase(dirB, 'DeviceB', { deferStartupBackup: true })

      // 1. Disjoint title (A) vs body (B)
      dbA.updateNote(nTitleBody.id, { title: '新标题A', isPinned: true })
      dbB.updateNote(nTitleBody.id, { contentMd: '新正文B', isFavorite: true })

      // 2. Clean unlock on A while B does not edit
      dbA.updateNote(nCleanUnlock.id, { isLocked: false })

      // 3. Unlock on A while B concurrently edits content while locked -> stay locked conservatively!
      dbA.updateNote(nUnsafeUnlock.id, { isLocked: false })
      dbB.updateNote(nUnsafeUnlock.id, { contentMd: '设备B在加锁状态下新写入的密文' })

      // 4. Both edit body differently AND A locks it -> BOTH winner and conflict copy MUST stay locked!
      dbA.updateNote(nBothBodyLock.id, { contentMd: '设备A的密文正文', isLocked: true })
      dbB.updateNote(nBothBodyLock.id, { contentMd: '设备B的竞争正文' })

      const snapA = path.join(outDir, 'a.sqlite')
      const snapB = path.join(outDir, 'b.sqlite')
      const mergedPath = path.join(outDir, 'merged.sqlite')
      dbA.vacuumWorkingInto(snapA)
      dbB.vacuumWorkingInto(snapB)

      const report = mergeSqliteDatabases({
        localDbPath: snapA,
        remoteDbPath: snapB,
        baseDbPath: baseSnap,
        outputDbPath: mergedPath
      })
      expect(report.conflictCopiesCreated).toBe(1)

      const mergedDir = makeTempDir('mv-p04-rules-merged-')
      fs.mkdirSync(path.join(mergedDir, 'data'), { recursive: true })
      fs.copyFileSync(mergedPath, path.join(mergedDir, 'data', 'notes.sqlite'))
      dbMerged = new VaultDatabase(mergedDir, 'Merged', { deferStartupBackup: true })

      const tb = dbMerged.getNote(nTitleBody.id)!
      expect(tb.title).toBe('新标题A')
      expect(tb.contentMd).toBe('新正文B')
      expect(tb.isPinned).toBe(true)
      expect(tb.isFavorite).toBe(true)

      expect(dbMerged.getNote(nCleanUnlock.id)?.isLocked).toBe(false)

      const unsafe = dbMerged.getNote(nUnsafeUnlock.id)!
      expect(unsafe.contentMd).toBe('设备B在加锁状态下新写入的密文')
      expect(unsafe.isLocked).toBe(true)

      const winner = dbMerged.getNote(nBothBodyLock.id)!
      expect(winner.isLocked).toBe(true)
      const conflicts = dbMerged.listNotes({ conflictsOnly: true })
      expect(conflicts).toHaveLength(1)
      expect(dbMerged.getNote(conflicts[0].id)?.isLocked).toBe(true)
    } finally {
      dbBase.close()
      dbA?.close()
      dbB?.close()
      dbMerged?.close()
    }
  })
})

describe('P0-5: Safe Backup Rotation, Pre-Restore Protection & Atomic Working DB Replacement', () => {
  it('restores the oldest (12th) rolling backup without ENOENT and retains a verified pre-restore rollback backup', () => {
    const dir = makeTempDir('mv-p05-12backups-')
    const db = new VaultDatabase(dir, 'Mac', { deferStartupBackup: true })

    try {
      const note = db.createNote({ title: '版本演进', contentMd: 'V1 原始版本内容' })
      const oldest = db.createLocalBackup('manual')
      const baseTime = Date.now() - 24 * 60 * 60 * 1000
      fs.utimesSync(oldest.fullPath, new Date(baseTime), new Date(baseTime))

      // Create 11 newer backups so there are exactly 12 backups and `oldest` is at index 11
      for (let i = 1; i <= 11; i++) {
        db.updateNote(note.id, { contentMd: `中间版本 ${i}` })
        const b = db.createLocalBackup('manual')
        const ts = new Date(baseTime + i * 60 * 1000)
        fs.utimesSync(b.fullPath, ts, ts)
      }

      // Latest working DB has V12 content
      db.updateNote(note.id, { contentMd: 'V12 当前最新内容' })
      const beforeList = db.listLocalBackups()
      expect(beforeList).toHaveLength(12)
      expect(beforeList[11].fullPath).toBe(oldest.fullPath)

      // Restoring the 12th (oldest) backup MUST succeed without ENOENT!
      expect(() => db.restoreFromSqliteBackup(oldest.fullPath)).not.toThrow()
      expect(db.getNote(note.id)?.contentMd).toBe('V1 原始版本内容')

      // Snapshot data/notes.sqlite must also reflect the restored V1 content
      const snapConn = new Database(db.paths.snapshotDb, { readonly: true, fileMustExist: true })
      try {
        const snapRow = snapConn.prepare(`SELECT content_md FROM notes WHERE id = ?`).get(note.id) as {
          content_md: string
        }
        expect(snapRow.content_md).toBe('V1 原始版本内容')
      } finally {
        snapConn.close()
      }

      // Rolling backups pruned cleanly to 12 AFTER restore, with newest pre-restore preserving V12!
      const afterList = db.listLocalBackups()
      expect(afterList).toHaveLength(12)
      expect(afterList[0].fileName).toMatch(/-pre-restore\.sqlite$/)
      const rollbackConn = new Database(afterList[0].fullPath, { readonly: true, fileMustExist: true })
      try {
        const prevRow = rollbackConn
          .prepare(`SELECT content_md FROM notes WHERE id = ?`)
          .get(note.id) as { content_md: string }
        expect(prevRow.content_md).toBe('V12 当前最新内容')
      } finally {
        rollbackConn.close()
      }
    } finally {
      db.close()
    }
  })

  it('refuses restore and leaves current DB untouched when pre-restore backup fails (e.g. disk full)', () => {
    const dir = makeTempDir('mv-p05-diskfull-')
    const db = new VaultDatabase(dir, 'Mac', { deferStartupBackup: true })

    try {
      const note = db.createNote({ title: '保护测试', contentMd: '旧版本' })
      const backup = db.createLocalBackup('manual')
      db.updateNote(note.id, { contentMd: '当前珍贵修改' })

      const backupSpy = vi.spyOn(db, 'createLocalBackup').mockImplementation(() => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      })

      expect(() => db.restoreFromSqliteBackup(backup.fullPath)).toThrow(/保护性回退备份失败|ENOSPC/)
      backupSpy.mockRestore()

      // Current working DB MUST still hold the untouched current data
      expect(db.getNote(note.id)?.contentMd).toBe('当前珍贵修改')
    } finally {
      db.close()
    }
  })

  it('keeps working.sqlite intact when rename fails during atomic replacement (no unlink-before-rename window)', () => {
    const dir = makeTempDir('mv-p05-atomic-swap-')
    const otherDir = makeTempDir('mv-p05-other-')
    const db = new VaultDatabase(dir, 'Mac', { deferStartupBackup: true })
    const otherDb = new VaultDatabase(otherDir, 'Other', { deferStartupBackup: true })

    try {
      const note = db.createNote({ title: '原工作库笔记', contentMd: '原子替换保护内容' })
      otherDb.createNote({ title: '目标替换笔记', contentMd: '新内容' })
      const replacementPath = path.join(otherDir, 'replacement.sqlite')
      otherDb.vacuumWorkingInto(replacementPath)

      const realRenameSync = fs.renameSync
      const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (to === db.paths.workingDb) {
          throw Object.assign(new Error('EPERM: simulated lock on working.sqlite'), { code: 'EPERM' })
        }
        return realRenameSync(from, to)
      })

      expect(() => db.swapWorkingDatabaseFromFile(replacementPath, 'pre-sync')).toThrow(/EPERM/)
      renameSpy.mockRestore()

      // working.sqlite was NEVER unlinked and remains immediately readable with original content
      expect(fs.existsSync(db.paths.workingDb)).toBe(true)
      expect(db.getNote(note.id)?.contentMd).toBe('原子替换保护内容')
      expect(
        fs.readdirSync(db.paths.localDir).some((f) => f.includes('.swap-') && f.endsWith('.tmp'))
      ).toBe(false)
    } finally {
      db.close()
      otherDb.close()
    }
  })
})
