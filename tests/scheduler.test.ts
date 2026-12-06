import { afterEach, describe, expect, it, vi } from 'vitest'
import { SyncScheduler } from '../src/main/sync/scheduler'
import { defaultGitConfig } from '../src/main/core/configStore'
import type { SyncPipelineRunResult } from '../src/main/sync/pipeline'

function makeOkResult(): SyncPipelineRunResult {
  return { ok: true, status: 'success', message: 'ok', ahead: 0, behind: 0 }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('SyncScheduler: Idle Debounce, Single-Flight Coalescing & Manual Backoff Bypass', () => {
  it('debounces continuous typing and only fires after full idle window (60s)', async () => {
    vi.useFakeTimers()
    const cfg = { ...defaultGitConfig(), remoteUrl: 'https://example.com/notes.git', debounceSeconds: 60 }
    const executeSync = vi.fn(async () => makeOkResult())

    const scheduler = new SyncScheduler({
      getConfig: () => cfg,
      hasPendingLocalChanges: () => true,
      getConflictCount: () => 0,
      executeSync,
      enableJitter: false
    })

    // Simulate typing every 30s -> debounce should keep resetting
    scheduler.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(executeSync).toHaveBeenCalledTimes(0)

    scheduler.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(45_000)
    expect(executeSync).toHaveBeenCalledTimes(0)

    scheduler.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(executeSync).toHaveBeenCalledTimes(0)

    // Complete the 60s idle window -> fires once
    await vi.advanceTimersByTimeAsync(2_000)
    expect(executeSync).toHaveBeenCalledTimes(1)
    expect(executeSync).toHaveBeenCalledWith('debounced')

    scheduler.stop()
  })

  it('coalesces multiple mid-sync triggers into exactly ONE follow-up run (single-flight)', async () => {
    vi.useFakeTimers()
    const cfg = { ...defaultGitConfig(), remoteUrl: 'https://example.com/notes.git' }
    let releaseFirst!: () => void
    let callNum = 0

    const executeSync = vi.fn(async () => {
      callNum++
      if (callNum === 1) {
        await new Promise<void>((r) => {
          releaseFirst = r
        })
      }
      return makeOkResult()
    })

    const scheduler = new SyncScheduler({
      getConfig: () => cfg,
      hasPendingLocalChanges: () => false,
      getConflictCount: () => 0,
      executeSync,
      enableJitter: false
    })

    const p1 = scheduler.trigger('manual')
    expect(scheduler.getStatus().state).toBe('syncing')

    // Trigger 3 times while first run is in flight -> must coalesce into ONE rerun
    void scheduler.trigger('debounced')
    void scheduler.trigger('scheduled')
    void scheduler.trigger('focus')
    expect(executeSync).toHaveBeenCalledTimes(1)

    releaseFirst()
    await p1

    expect(executeSync).toHaveBeenCalledTimes(2)
    expect(scheduler.getStatus().state).toBe('synced')

    scheduler.stop()
  })

  it('manual sync skips exponential backoff wait immediately and resets retry counter on success', async () => {
    vi.useFakeTimers()
    const cfg = { ...defaultGitConfig(), remoteUrl: 'https://example.com/notes.git' }
    let shouldFail = true
    let hasPending = true

    const executeSync = vi.fn(async (): Promise<SyncPipelineRunResult> => {
      if (shouldFail) {
        return {
          ok: false,
          status: 'error',
          message: '网络不稳定，稍后自动重试',
          errorKind: 'network',
          ahead: 1,
          behind: 0
        }
      }
      hasPending = false
      return makeOkResult()
    })

    const scheduler = new SyncScheduler({
      getConfig: () => cfg,
      hasPendingLocalChanges: () => hasPending,
      getConflictCount: () => 0,
      executeSync,
      enableJitter: false
    })

    // First failure -> backoff (attempt=1, delay=30s)
    await scheduler.trigger('scheduled')
    expect(scheduler.getStatus().state).toBe('backoff')
    expect(scheduler.getStatus().retryAttempt).toBe(1)
    expect(scheduler.getStatus().nextRetryAt).not.toBeNull()

    // Second failure via timer -> attempt=2, delay=60s
    await vi.advanceTimersByTimeAsync(30_000)
    expect(scheduler.getStatus().state).toBe('backoff')
    expect(scheduler.getStatus().retryAttempt).toBe(2)

    // Manual trigger bypasses the 60s wait immediately!
    shouldFail = false
    const res = await scheduler.trigger('manual')
    expect(res.ok).toBe(true)
    expect(scheduler.getStatus().state).toBe('synced')
    expect(scheduler.getStatus().retryAttempt).toBe(0)
    expect(scheduler.getStatus().nextRetryAt).toBeNull()

    scheduler.stop()
  })
})
