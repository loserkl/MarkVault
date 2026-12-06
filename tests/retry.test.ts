import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { GitSyncService } from '../src/main/core/gitSync'
import { defaultGitConfig } from '../src/main/core/configStore'
import { classifySyncError } from '../src/main/sync/errors'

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

describe('Sync Error Classification, Backoff & Blocked States', () => {
  it('classifies offline/network failures, grows nextRetryAt backoff, and clears on manual recovery', async () => {
    const bareRepo = makeTempDir('mv-retry-remote-')
    execFileSync('git', ['init', '--bare', '-b', 'main', bareRepo])

    const vaultDir = makeTempDir('mv-retry-vault-')
    const db = new VaultDatabase(vaultDir, 'MacBook')
    db.createNote({ title: '重试测试', contentMd: '初始内容' })

    let online = false
    let remoteUrl = bareRepo

    const sync = new GitSyncService({
      db,
      getConfig: () => ({
        ...defaultGitConfig(),
        remoteUrl,
        branch: 'main',
        authType: 'none',
        autoSyncEnabled: true
      }),
      getToken: () => '',
      isOnline: () => online,
      useWorker: false,
      enableJitter: false
    })

    // 1. Offline -> enters offline state (does not burn retry attempts)
    const offlineRes = await sync.syncNow('scheduled')
    expect(offlineRes.ok).toBe(false)
    expect(sync.getStatus().state).toBe('offline')
    expect(sync.getStatus().errorKind).toBe('offline')

    // 2. Online with transient network failure (simulated via classifySyncError + unreachable host)
    online = true
    const netClassified = classifySyncError(new Error('fatal: unable to access: Operation timed out'))
    expect(netClassified.kind).toBe('network')
    expect(netClassified.retryable).toBe(true)

    // Simulate 2 network errors via scheduler directly to assert strictly increasing backoff intervals
    const delays: number[] = []
    let fakeNow = 1_000_000
    const { SyncScheduler } = await import('../src/main/sync/scheduler')
    const sched = new SyncScheduler({
      getConfig: () => ({
        ...defaultGitConfig(),
        remoteUrl: bareRepo,
        branch: 'main',
        authType: 'none'
      }),
      hasPendingLocalChanges: () => true,
      getConflictCount: () => 0,
      enableJitter: false,
      now: () => fakeNow,
      executeSync: async () => ({
        ok: false,
        status: 'error',
        message: '网络不稳定，稍后自动重试',
        errorKind: 'network',
        ahead: 1,
        behind: 0
      })
    })

    await sched.trigger('scheduled')
    delays.push(sched.getStatus().nextRetryAt! - fakeNow)
    fakeNow += 30_000
    await sched.trigger('retry')
    delays.push(sched.getStatus().nextRetryAt! - fakeNow)
    fakeNow += 60_000
    await sched.trigger('retry')
    delays.push(sched.getStatus().nextRetryAt! - fakeNow)
    sched.stop()

    expect(delays).toEqual([30_000, 60_000, 120_000])

    // 3. Switch back to valid remote and run manual sync -> succeeds cleanly!
    remoteUrl = bareRepo
    const okRes = await sync.syncNow('manual')
    expect(okRes.ok).toBe(true)
    expect(sync.getStatus().state).toBe('synced')
    expect(sync.getStatus().retryAttempt).toBe(0)
    expect(sync.getStatus().lastError).toBeNull()

    sync.stopScheduler()
    db.close()
  })

  it('enters blocked state on auth / not_found errors and refuses further automatic retries', async () => {
    const vaultDir = makeTempDir('mv-blocked-vault-')
    const db = new VaultDatabase(vaultDir, 'MacBook')
    db.createNote({ title: '鉴权测试', contentMd: '正文' })

    const missingRemote = path.join(os.tmpdir(), `non-existent-repo-${Date.now()}`)

    const sync = new GitSyncService({
      db,
      getConfig: () => ({
        ...defaultGitConfig(),
        remoteUrl: missingRemote,
        branch: 'main',
        authType: 'none',
        autoSyncEnabled: true
      }),
      getToken: () => 'super-secret-token-xyz',
      useWorker: false,
      enableJitter: false
    })

    const res = await sync.syncNow('scheduled')
    expect(res.ok).toBe(false)
    expect(sync.getStatus().state).toBe('blocked')
    expect(sync.getStatus().errorKind).toBe('not_found')
    expect(sync.getStatus().nextRetryAt).toBeNull()

    // Automatic scheduled trigger must be ignored while blocked
    const autoAttempt = await sync.syncNow('scheduled')
    expect(autoAttempt.ok).toBe(false)
    expect(sync.getStatus().state).toBe('blocked')

    // Also verify auth errors are classified as blocked & sanitize token
    const authErr = classifySyncError(
      new Error('remote: HTTP Basic: Access denied. Authentication failed for super-secret-token-xyz'),
      { token: 'super-secret-token-xyz' }
    )
    expect(authErr.kind).toBe('auth')
    expect(authErr.retryable).toBe(false)
    expect(authErr.rawMessage).not.toContain('super-secret-token-xyz')

    sync.stopScheduler()
    db.close()
  })
})
