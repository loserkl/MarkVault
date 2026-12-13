import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { GitSyncService, cloneVaultFromGit } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('P0 Sync Race Protection (S1: WriteGate + 2nd-Stage Merge)', () => {
  it('preserves existing snapshots and exported backups when Windows blocks replacement', async () => {
    const db = new VaultDatabase(makeTempDir('mv-snapshot-locked-'), 'Windows', { deferStartupBackup: true })
    const sync = new GitSyncService({ db, getConfig: defaultGitConfig, getToken: () => '', useWorker: false })
    const backupPath = path.join(db.paths.root, 'exported.sqlite')
    const note = db.createNote({ title: 'Atomic backup', contentMd: 'Before the update' })
    db.createSnapshot(true)
    db.exportDatabaseBackup(backupPath)
    const oldSnapshot = fs.readFileSync(db.paths.snapshotDb)
    const oldBackup = fs.readFileSync(backupPath)
    const oldVersion = db.getMeta('last_snapshot_version')
    db.updateNote(note.id, { contentMd: 'After the update' })

    const renameSync = fs.renameSync
    const blockedRename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === db.paths.snapshotDb || to === backupPath) {
        throw Object.assign(new Error('Windows sharing violation'), { code: 'EPERM' })
      }
      renameSync(from, to)
    })
    try {
      expect(() => db.createSnapshot(true)).toThrow('Windows sharing violation')
      expect(() => db.exportDatabaseBackup(backupPath)).toThrow('Windows sharing violation')
      expect((await sync.syncNow('manual')).ok).toBe(false)
      expect(fs.readFileSync(db.paths.snapshotDb).equals(oldSnapshot)).toBe(true)
      expect(fs.readFileSync(backupPath).equals(oldBackup)).toBe(true)
      expect(db.getMeta('last_snapshot_version')).toBe(oldVersion)
      expect(db.hasUnsnapshottedChanges()).toBe(true)
      expect(fs.readdirSync(db.paths.dataDir)).toEqual(['notes.sqlite'])
      expect(fs.readdirSync(db.paths.root).some((name) => name.endsWith('.tmp'))).toBe(false)

      blockedRename.mockRestore()
      expect((await sync.syncNow('manual')).ok).toBe(true)
      db.exportDatabaseBackup(backupPath)
      expect(fs.readFileSync(db.paths.snapshotDb).equals(oldSnapshot)).toBe(false)
      expect(fs.readFileSync(backupPath).equals(oldBackup)).toBe(false)
    } finally {
      blockedRename.mockRestore()
      sync.stopScheduler()
      db.close()
    }
  })

  it('preserves local edits made after snapshot and before remote integration, then pushes them cleanly', async () => {
    const remoteBareDir = makeTempDir('mv-race-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    // 1. Device A creates initial shared notes B & C and pushes to remote
    const devADir = makeTempDir('mv-race-a-')
    const dbA = new VaultDatabase(devADir, 'MacBook-A')
    const cfgA = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }

    const noteB = dbA.createNote({ title: '笔记 B', contentMd: '初始内容 B' })
    const noteC = dbA.createNote({ title: '笔记 C', contentMd: '初始内容 C' })

    let injectDuringPull = false
    let noteAId = ''

    const syncA = new GitSyncService({
      db: dbA,
      getConfig: () => cfgA,
      getToken: () => '',
      hooks: {
        beforeIntegrate: () => {
          if (!injectDuringPull) return
          injectDuringPull = false
          // Simulate user writing note A & editing note B AFTER snapshot was taken, BEFORE remote C is integrated!
          const createdA = dbA.createNote({ title: '同步期间新建 A', contentMd: '新写的内容 A' })
          noteAId = createdA.id
          dbA.updateNote(noteB.id, { contentMd: '同步期间修改的 B' })
        }
      }
    })

    const initRes = await syncA.syncNow('manual')
    expect(initRes.ok).toBe(true)

    // 2. Device B clones remote, edits note C, and pushes to remote
    const devBDir = path.join(makeTempDir('mv-race-b-parent-'), 'vault-b')
    await cloneVaultFromGit({
      remoteUrl: remoteBareDir,
      branch: 'main',
      authType: 'none',
      targetDir: devBDir
    })
    const dbB = new VaultDatabase(devBDir, 'Windows-B')
    const cfgB = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '' })

    dbB.updateNote(noteC.id, { contentMd: '来自 Windows-B 的远端更新 C' })
    const pushB = await syncB.syncNow('manual')
    expect(pushB.ok).toBe(true)

    // 3. Device A syncs (ahead=0, behind=1), while user writes note A and modifies note B mid-flight!
    injectDuringPull = true
    const syncARes = await syncA.syncNow('manual')
    expect(syncARes.ok).toBe(true)

    // Verify ALL THREE changes exist locally in Device A!
    expect(dbA.getNote(noteAId)?.contentMd).toBe('新写的内容 A')
    expect(dbA.getNote(noteB.id)?.contentMd).toBe('同步期间修改的 B')
    expect(dbA.getNote(noteC.id)?.contentMd).toBe('来自 Windows-B 的远端更新 C')

    // 4. Device A runs another sync (should be clean noop or push), then Device B syncs and receives A & B!
    const syncA2 = await syncA.syncNow('manual')
    expect(syncA2.ok).toBe(true)

    const pullB = await syncB.syncNow('manual')
    expect(pullB.ok).toBe(true)
    expect(dbB.getNote(noteAId)?.contentMd).toBe('新写的内容 A')
    expect(dbB.getNote(noteB.id)?.contentMd).toBe('同步期间修改的 B')
    expect(dbB.getNote(noteC.id)?.contentMd).toBe('来自 Windows-B 的远端更新 C')

    dbA.close()
    dbB.close()
  })

  it('creates a conflict copy with conflict_source_id when both local mid-flight edit and remote edit touch the same note D', async () => {
    const remoteBareDir = makeTempDir('mv-race-conflict-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const devADir = makeTempDir('mv-race-conflict-a-')
    const dbA = new VaultDatabase(devADir, 'MacBook-A')
    const cfgA = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const noteD = dbA.createNote({ title: '共享笔记 D', contentMd: '初始内容 D' })

    let injectConflict = false
    const syncA = new GitSyncService({
      db: dbA,
      getConfig: () => cfgA,
      getToken: () => '',
      hooks: {
        beforeIntegrate: () => {
          if (!injectConflict) return
          injectConflict = false
          dbA.updateNote(noteD.id, { contentMd: 'MacBook-A 同步期间并发修改的 D' })
        }
      }
    })
    expect((await syncA.syncNow('manual')).ok).toBe(true)

    const devBDir = path.join(makeTempDir('mv-race-conflict-b-parent-'), 'vault-b')
    await cloneVaultFromGit({
      remoteUrl: remoteBareDir,
      branch: 'main',
      authType: 'none',
      targetDir: devBDir
    })
    const dbB = new VaultDatabase(devBDir, 'Windows-B')
    const cfgB = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '' })

    dbB.updateNote(noteD.id, { contentMd: 'Windows-B 修改的 D' })
    expect((await syncB.syncNow('manual')).ok).toBe(true)

    injectConflict = true
    const resA = await syncA.syncNow('manual')
    expect(resA.ok).toBe(true)
    expect(resA.status).toBe('conflict_copies')

    const latestD = dbA.getNote(noteD.id)!
    const conflicts = dbA.listNotes({ conflictsOnly: true })
    expect(conflicts.length).toBe(1)
    const copy = dbA.getNote(conflicts[0].id)!
    expect(copy.conflictSourceId).toBe(noteD.id)

    // Both edits must survive (one in-place on D, the other in the conflict copy)
    const contents = [latestD.contentMd, copy.contentMd].sort()
    expect(contents).toEqual(['MacBook-A 同步期间并发修改的 D', 'Windows-B 修改的 D'].sort())

    dbA.close()
    dbB.close()
  })

  it('keeps both full bodies, original note ID, and a single stable conflict copy across resync and reopen on both vaults', async () => {
    const remoteBareDir = makeTempDir('mv-conflict-stable-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteBareDir])

    const devADir = makeTempDir('mv-conflict-stable-a-')
    const devBDir = path.join(makeTempDir('mv-conflict-stable-b-parent-'), 'vault-b')
    const cfgA = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }
    const cfgB = { ...defaultGitConfig(), remoteUrl: remoteBareDir, branch: 'main', authType: 'none' as const }

    // 1. Both vaults share an original note via local bare Git repo
    let dbA = new VaultDatabase(devADir, 'Device-A', { deferStartupBackup: true })
    const sharedNote = dbA.createNote({ title: '同步冲突验证笔记', contentMd: '初始原文' })

    let injectA = false
    let syncA = new GitSyncService({
      db: dbA,
      getConfig: () => cfgA,
      getToken: () => '',
      useWorker: false,
      hooks: {
        beforeIntegrate: () => {
          if (!injectA) return
          injectA = false
          dbA.updateNote(sharedNote.id, { contentMd: 'A 版结论' })
        }
      }
    })
    expect((await syncA.syncNow('manual')).ok).toBe(true)

    await cloneVaultFromGit({
      remoteUrl: remoteBareDir,
      branch: 'main',
      authType: 'none',
      targetDir: devBDir
    })
    let dbB = new VaultDatabase(devBDir, 'Device-B', { deferStartupBackup: true })
    let syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '', useWorker: false })

    // 2. B edits to "B 版结论" and syncs; A writes "A 版结论" right before integrating remote
    dbB.updateNote(sharedNote.id, { contentMd: 'B 版结论' })
    expect((await syncB.syncNow('manual')).ok).toBe(true)

    injectA = true
    const firstConflictSync = await syncA.syncNow('manual')
    expect(firstConflictSync.ok).toBe(true)
    expect(firstConflictSync.status).toBe('conflict_copies')

    const origOnA = dbA.getNote(sharedNote.id)!
    const conflictsOnA = dbA.listNotes({ conflictsOnly: true })
    expect(conflictsOnA).toHaveLength(1)
    const conflictCopyId = conflictsOnA[0].id
    const copyOnA = dbA.getNote(conflictCopyId)!
    expect(copyOnA.conflictSourceId).toBe(sharedNote.id)
    expect([origOnA.contentMd, copyOnA.contentMd].sort()).toEqual(['A 版结论', 'B 版结论'].sort())

    // 3. Both sides sync again -> convergence without duplicating conflict copies
    expect((await syncA.syncNow('manual')).ok).toBe(true)
    expect((await syncB.syncNow('manual')).ok).toBe(true)
    expect((await syncA.syncNow('manual')).ok).toBe(true)

    // 4. Close and reopen BOTH vaults from disk and verify bodies + original ID + single conflict copy ID remain stable
    syncA.stopScheduler()
    syncB.stopScheduler()
    dbA.close()
    dbB.close()

    dbA = new VaultDatabase(devADir, 'Device-A', { deferStartupBackup: true })
    dbB = new VaultDatabase(devBDir, 'Device-B', { deferStartupBackup: true })
    syncA = new GitSyncService({ db: dbA, getConfig: () => cfgA, getToken: () => '', useWorker: false })
    syncB = new GitSyncService({ db: dbB, getConfig: () => cfgB, getToken: () => '', useWorker: false })

    try {
      // One more round-trip sync after reopen must also create zero extra conflict copies
      expect((await syncA.syncNow('manual')).ok).toBe(true)
      expect((await syncB.syncNow('manual')).ok).toBe(true)

      for (const [label, db] of [['A', dbA], ['B', dbB]] as const) {
        const primary = db.getNote(sharedNote.id)
        expect(primary, `Vault ${label} missing original note ID`).not.toBeNull()
        const conflicts = db.listNotes({ conflictsOnly: true })
        expect(conflicts, `Vault ${label} conflict copy count`).toHaveLength(1)
        expect(conflicts[0].id, `Vault ${label} conflict copy ID changed`).toBe(conflictCopyId)
        const conflictCopy = db.getNote(conflictCopyId)!
        expect(conflictCopy.conflictSourceId).toBe(sharedNote.id)
        expect([primary!.contentMd, conflictCopy.contentMd].sort()).toEqual(['A 版结论', 'B 版结论'].sort())
      }
    } finally {
      syncA.stopScheduler()
      syncB.stopScheduler()
      dbA.close()
      dbB.close()
    }
  })
})
