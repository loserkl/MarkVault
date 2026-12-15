import fs from 'fs'
import os from 'os'
import path from 'path'
import { monitorEventLoopDelay } from 'perf_hooks'
import Database from 'better-sqlite3'
import { ulid } from 'ulid'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase, verifySqliteFile } from '../src/main/core/database'
import { SyncWorkerClient, collectWorkerNodePaths, resolveSyncWorkerPath } from '../src/main/sync/workerClient'
import { sha256String } from '../src/main/core/pathUtils'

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

function bulkInsertNotes(dbPath: string, count: number, prefix: string): void {
  const conn = new Database(dbPath)
  const now = Date.now()
  const stmt = conn.prepare(
    `INSERT INTO notes (
      id, folder_id, title, content_md, summary, content_hash, revision,
      word_count, is_pinned, is_favorite, is_conflict_copy, conflict_source_id,
      is_deleted, deleted_at, created_at, updated_at, updated_by
    ) VALUES (?, NULL, ?, ?, ?, ?, 1, 20, 0, 0, 0, NULL, 0, NULL, ?, ?, 'BenchMac')`
  )
  const tx = conn.transaction(() => {
    for (let i = 0; i < count; i++) {
      const title = `${prefix} 笔记 ${i}`
      const content = `# ${title}\n\n这是第 ${i} 篇用于验证后台线程非阻塞性能的测试内容。`
      stmt.run(ulid(), title, content, content.slice(0, 40), sha256String(`${title}\n${content}`), now, now)
    }
  })
  tx()
  conn.pragma('wal_checkpoint(TRUNCATE)')
  conn.close()
}

describe('SyncWorker Offload: Non-Blocking Snapshot & Merge on 10,000 Notes', () => {
  it('runs VACUUM INTO snapshot and 3-way merge of 10,000 notes off the main thread with event loop delay < 50ms', async () => {
    const workerScript = resolveSyncWorkerPath()
    expect(workerScript, 'out/main/syncWorker.js must exist (run npm run build first)').toBeTruthy()

    const root = makeTempDir('mv-worker-bench-')
    const db = new VaultDatabase(root, 'BenchMac')
    db.close()

    // Seed 10,000 notes into working.sqlite
    bulkInsertNotes(db.paths.workingDb, 10_000, '本地')

    // Prepare a remote DB copy with 50 additional notes
    const remoteDbPath = path.join(root, 'remote.sqlite')
    fs.copyFileSync(db.paths.workingDb, remoteDbPath)
    bulkInsertNotes(remoteDbPath, 50, '远端')

    const snapPath = path.join(root, 'snap.sqlite')
    const mergedPath = path.join(root, 'merged.sqlite')

    const client = new SyncWorkerClient(workerScript!)
    // Warm up worker thread creation outside the measurement window
    const warmPath = path.join(root, 'warm.sqlite')
    await client.snapshot(db.paths.workingDb, warmPath)

    const monitor = monitorEventLoopDelay({ resolution: 5 })
    monitor.enable()

    // Measure snapshot + 3-way merge of 10,000+ notes in background worker_threads
    await client.snapshot(db.paths.workingDb, snapPath)
    const report = await client.merge({
      localDbPath: snapPath,
      remoteDbPath,
      baseDbPath: null,
      outputDbPath: mergedPath
    })

    monitor.disable()
    await client.dispose()

    const maxDelayMs = monitor.max / 1e6
    expect(maxDelayMs).toBeLessThan(50)

    // Verify integrity & merged row count (10,000 local + 50 remote + 1 welcome note)
    expect(verifySqliteFile(snapPath, true, true).ok).toBe(true)
    expect(verifySqliteFile(mergedPath, true, true).ok).toBe(true)
    expect(report.insertedNotes).toBe(50)

    const verifyConn = new Database(mergedPath, { readonly: true })
    const total = (verifyConn.prepare(`SELECT COUNT(*) AS c FROM notes WHERE is_deleted = 0`).get() as { c: number }).c
    verifyConn.close()
    expect(total).toBeGreaterThanOrEqual(10_050)
  })

  it('boots SyncWorker from an isolated hot-bundle directory outside node_modules (including CJK paths)', async () => {
    const builtWorker = resolveSyncWorkerPath()
    expect(builtWorker, 'out/main/syncWorker.js must exist (run npm run build first)').toBeTruthy()
    const builtMainDir = path.dirname(builtWorker!)
    const builtChunksDir = path.join(builtMainDir, 'chunks')

    // Copy syncWorker.js + chunks into a temp dir with NO ancestor node_modules and a CJK path segment
    const root = makeTempDir('mv-hot-worker-')
    const hotMainDir = path.join(root, '松哥的软件', 'updates', 'bundles', '0.2.6', 'main')
    fs.mkdirSync(path.join(hotMainDir, 'chunks'), { recursive: true })
    fs.copyFileSync(builtWorker!, path.join(hotMainDir, 'syncWorker.js'))
    if (fs.existsSync(builtChunksDir)) {
      for (const file of fs.readdirSync(builtChunksDir)) {
        fs.copyFileSync(path.join(builtChunksDir, file), path.join(hotMainDir, 'chunks', file))
      }
    }

    const db = new VaultDatabase(path.join(root, 'vault'), 'WinFriend')
    db.close()
    bulkInsertNotes(db.paths.workingDb, 3, '热更新本地')

    const remoteDbPath = path.join(root, 'remote.sqlite')
    fs.copyFileSync(db.paths.workingDb, remoteDbPath)
    bulkInsertNotes(remoteDbPath, 2, '热更新远端')

    const snapPath = path.join(root, 'snap.sqlite')
    const mergedPath = path.join(root, 'merged.sqlite')

    expect(collectWorkerNodePaths().some((p) => fs.existsSync(path.join(p, 'better-sqlite3')))).toBe(true)

    const client = new SyncWorkerClient(path.join(hotMainDir, 'syncWorker.js'))
    try {
      await client.snapshot(db.paths.workingDb, snapPath)
      const report = await client.merge({
        localDbPath: snapPath,
        remoteDbPath,
        baseDbPath: null,
        outputDbPath: mergedPath
      })
      expect(verifySqliteFile(snapPath, true, true).ok).toBe(true)
      expect(verifySqliteFile(mergedPath, true, true).ok).toBe(true)
      expect(report.insertedNotes).toBe(2)
    } finally {
      await client.dispose()
    }
  })
})
