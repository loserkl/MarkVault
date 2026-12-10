import type {
  GitConfig,
  SyncErrorKind,
  SyncPhase,
  SyncResult,
  SyncState,
  SyncStatus
} from '../../shared/types'
import { computeBackoffDelayMs } from './errors'
import type { SyncPipelineRunResult } from './pipeline'

export type SyncTrigger =
  | 'manual'
  | 'scheduled'
  | 'debounced'
  | 'quit'
  | 'resume'
  | 'online'
  | 'focus'
  | 'retry'
  | 'startup'

export interface SyncSchedulerDeps {
  getConfig: () => GitConfig
  hasPendingLocalChanges: () => boolean
  getConflictCount: () => number
  executeSync: (
    trigger: 'manual' | 'scheduled' | 'debounced' | 'quit' | 'resume' | 'online' | 'focus'
  ) => Promise<SyncPipelineRunResult>
  onStatusChange?: (status: SyncStatus) => void
  initialLastSyncedAt?: number | null
  enableJitter?: boolean
  now?: () => number
}

const MAX_UNKNOWN_RETRIES = 5
const FOCUS_MIN_ELAPSED_MS = 5 * 60 * 1000
const RESUME_DELAY_MS = 10_000

/**
 * Non-blocking single-flight SyncScheduler state machine (B2 / B6):
 * - Single setTimeout (no drift-prone setInterval), computes exact nextSyncAt
 * - Idle debounce after edits (default 60s; resets on continuous typing)
 * - Single-flight + rerunRequested coalesce (never drops changes arriving mid-sync)
 * - Error-kind aware: offline -> Offline (waits for network), auth/not_found/integrity/disk -> Blocked,
 *   network/rejected/lock/unknown -> exponential Backoff (30s..30m, unknown blocks after 5 attempts)
 * - Manual sync skips backoff wait immediately
 *
 * 作者：Xuesong Tang
 */
export class SyncScheduler {
  private readonly deps: SyncSchedulerDeps
  private readonly enableJitter: boolean
  private readonly now: () => number

  private running = false
  private rerunRequested = false
  private paused = false
  private offline = false
  private blocked = false
  private currentPhase: SyncPhase | undefined = undefined
  private statusMessage: string | undefined = undefined

  private lastSyncedAt: number | null
  private lastAttemptAt: number | null = null
  private nextSyncAt: number | null = null
  private nextRetryAt: number | null = null
  private retryAttempt = 0
  private ahead = 0
  private behind = 0
  private lastError: string | null = null
  private errorKind: SyncErrorKind | undefined = undefined
  private lastEmittedState: SyncStatus['state'] | null = null
  private lastEmittedConflictCount = -1

  private periodicTimer: ReturnType<typeof setTimeout> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private resumeTimer: ReturnType<typeof setTimeout> | null = null
  private activeRunPromise: Promise<SyncResult> | null = null
  private maintenanceActive = false
  private disposed = false

  constructor(deps: SyncSchedulerDeps) {
    this.deps = deps
    this.enableJitter = deps.enableJitter ?? true
    this.now = deps.now ?? (() => Date.now())
    this.lastSyncedAt = deps.initialLastSyncedAt ?? null
  }

  public setPhase(phase: SyncPhase, detail?: string): void {
    if (this.disposed) return
    this.currentPhase = phase
    this.statusMessage = detail
    this.emitStatus()
  }

  public setAheadBehind(ahead: number, behind: number): void {
    if (this.disposed) return
    this.ahead = ahead
    this.behind = behind
    this.emitStatus()
  }

  public start(): void {
    this.disposed = false
    this.clearTimers()
    const cfg = this.deps.getConfig()
    if (!cfg.remoteUrl.trim() || !cfg.autoSyncEnabled || this.paused) {
      this.emitStatus()
      return
    }
    this.scheduleNextPeriodic()
    this.emitStatus()
  }

  public stop(): void {
    this.disposed = true
    this.rerunRequested = false
    this.clearTimers()
    this.nextSyncAt = null
    this.nextRetryAt = null
  }

  public async waitForIdle(timeoutMs = 5_000): Promise<void> {
    const active = this.activeRunPromise
    if (!active) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      active.catch(() => undefined),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) })
    ]).finally(() => clearTimeout(timer))
  }

  public async runExclusiveMaintenance<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
    if (this.disposed || this.running || this.maintenanceActive) {
      return { ok: false }
    }
    this.maintenanceActive = true
    this.clearTimers()
    try {
      const value = await fn()
      return { ok: true, value }
    } finally {
      this.maintenanceActive = false
      if (!this.disposed && !this.blocked && !this.paused) {
        this.scheduleNextPeriodic()
      }
    }
  }

  public onConfigUpdated(): void {
    if (this.disposed) return
    // Fixing config unblocks auth/not_found errors and restarts schedule
    this.blocked = false
    this.offline = false
    this.lastError = null
    this.errorKind = undefined
    this.retryAttempt = 0
    this.nextRetryAt = null
    this.start()
  }

  public pause(): SyncStatus {
    this.paused = true
    this.clearTimers()
    this.nextSyncAt = null
    this.nextRetryAt = null
    this.emitStatus('同步已暂停')
    return this.getStatus()
  }

  public resume(): SyncStatus {
    this.paused = false
    this.blocked = false
    this.start()
    if (this.deps.hasPendingLocalChanges() || this.ahead > 0) {
      void this.trigger('manual')
    } else {
      this.emitStatus()
    }
    return this.getStatus()
  }

  /**
   * Called on every local note/folder/tag/attachment edit.
   * Implements true idle debounce: continuous typing keeps resetting the timer
   * so sync only fires after `debounceSeconds` (default 60s) of typing idle.
   */
  public notifyLocalChange(): void {
    if (this.disposed) return
    const cfg = this.deps.getConfig()
    // Avoid redundant IPC broadcasts during continuous typing when already 'pending',
    // while still emitting whenever conflictCount changes (creation/resolution/delete/restore).
    if (
      this.running ||
      this.lastEmittedState !== 'pending' ||
      this.deps.getConflictCount() !== this.lastEmittedConflictCount
    ) {
      this.emitStatus()
    }

    if (!cfg.autoSyncEnabled || this.paused || !cfg.remoteUrl.trim()) return
    if (this.blocked || this.offline) return

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    const delayMs = Math.max(10, cfg.debounceSeconds) * 1000
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.trigger('debounced')
    }, delayMs)
  }

  /**
   * System woke from sleep or screen unlocked -> delayed 10s sync.
   */
  public notifySystemResume(): void {
    if (this.disposed) return
    const cfg = this.deps.getConfig()
    if (!cfg.autoSyncEnabled || this.paused || this.blocked || !cfg.remoteUrl.trim()) return
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null
      void this.trigger('resume')
    }, RESUME_DELAY_MS)
  }

  /**
   * Window regained focus -> sync if > 5 minutes since last successful sync.
   */
  public notifyWindowFocus(): void {
    if (this.disposed || this.running || this.retryTimer) return
    const cfg = this.deps.getConfig()
    if (!cfg.autoSyncEnabled || this.paused || this.blocked || this.offline || !cfg.remoteUrl.trim()) {
      return
    }
    const elapsed = this.lastSyncedAt ? this.now() - this.lastSyncedAt : Infinity
    if (elapsed >= FOCUS_MIN_ELAPSED_MS) {
      void this.trigger('focus')
    }
  }

  /**
   * Network transitioned offline -> online -> sync immediately!
   */
  public notifyNetworkOnline(): void {
    if (this.disposed) return
    const wasOffline = this.offline
    this.offline = false
    const cfg = this.deps.getConfig()
    if (!cfg.remoteUrl.trim() || this.paused || this.blocked) {
      this.emitStatus()
      return
    }
    if (wasOffline || this.deps.hasPendingLocalChanges() || this.ahead > 0) {
      this.clearRetryTimer()
      void this.trigger('online')
    } else {
      this.emitStatus()
    }
  }

  public notifyNetworkOffline(): void {
    if (this.disposed) return
    if (!this.offline) {
      this.offline = true
      this.clearRetryTimer()
      this.emitStatus('离线，联网后自动同步')
    }
  }

  public getStatus(): SyncStatus {
    const cfg = this.deps.getConfig()
    const pendingChanges = this.deps.hasPendingLocalChanges() || this.ahead > 0
    const conflictCount = this.deps.getConflictCount()

    let state: SyncState
    if (this.running) {
      state = 'syncing'
    } else if (!cfg.remoteUrl.trim()) {
      state = 'unconfigured'
    } else if (this.paused) {
      state = 'paused'
    } else if (this.blocked) {
      state = 'blocked'
    } else if (this.offline) {
      state = 'offline'
    } else if (this.nextRetryAt !== null && this.lastError) {
      state = 'backoff'
    } else if (pendingChanges) {
      state = 'pending'
    } else {
      state = this.lastSyncedAt ? 'synced' : 'idle'
    }

    return {
      state,
      phase: this.running ? this.currentPhase : undefined,
      lastSyncedAt: this.lastSyncedAt,
      lastAttemptAt: this.lastAttemptAt,
      nextSyncAt: this.paused || this.blocked || !cfg.autoSyncEnabled ? null : this.nextSyncAt,
      nextRetryAt: this.nextRetryAt,
      retryAttempt: this.retryAttempt,
      ahead: this.ahead,
      behind: this.behind,
      pendingChanges,
      lastError: this.running ? null : this.lastError,
      errorKind: this.running ? undefined : this.errorKind,
      conflictCount,
      currentBranch: cfg.branch || 'main',
      message: this.statusMessage
    }
  }

  private emitStatus(message?: string): void {
    if (this.disposed) return
    if (message !== undefined) {
      this.statusMessage = message
    }
    const status = this.getStatus()
    this.lastEmittedState = status.state
    this.lastEmittedConflictCount = status.conflictCount
    this.deps.onStatusChange?.(status)
  }

  private clearTimers(): void {
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer)
      this.periodicTimer = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.resumeTimer) {
      clearTimeout(this.resumeTimer)
      this.resumeTimer = null
    }
    this.clearRetryTimer()
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    this.nextRetryAt = null
  }

  private scheduleNextPeriodic(): void {
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer)
      this.periodicTimer = null
    }
    if (this.disposed || this.maintenanceActive) {
      this.nextSyncAt = null
      return
    }
    const cfg = this.deps.getConfig()
    if (!cfg.autoSyncEnabled || this.paused || this.blocked || !cfg.remoteUrl.trim()) {
      this.nextSyncAt = null
      return
    }
    const baseMs = Math.max(1, cfg.syncIntervalMinutes) * 60 * 1000
    const delayMs = this.enableJitter
      ? Math.round(baseMs * (0.9 + Math.random() * 0.2))
      : baseMs
    this.nextSyncAt = this.now() + delayMs
    this.periodicTimer = setTimeout(() => {
      this.periodicTimer = null
      void this.trigger('scheduled')
    }, delayMs)
  }

  private scheduleBackoff(): void {
    this.clearRetryTimer()
    if (this.disposed) return
    const delayMs = computeBackoffDelayMs(this.retryAttempt, this.enableJitter)
    this.nextRetryAt = this.now() + delayMs
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.nextRetryAt = null
      void this.trigger('retry')
    }, delayMs)
  }

  /**
   * Single-flight trigger with rerunRequested coalescing.
   * Manual trigger bypasses backoff & blocked waits immediately.
   */
  public trigger(trigger: SyncTrigger = 'manual'): Promise<SyncResult> {
    if (this.disposed) {
      return Promise.resolve({ ok: false, status: 'noop', message: '同步服务已关闭' })
    }
    if (this.maintenanceActive) {
      return Promise.resolve({ ok: false, status: 'noop', message: '正在执行仓库维护，请稍后再试' })
    }
    const isManual = trigger === 'manual'
    const isQuit = trigger === 'quit'

    if (this.paused && !isManual && !isQuit) {
      return Promise.resolve({ ok: false, status: 'noop', message: '同步已暂停' })
    }
    if (this.blocked && !isManual && !isQuit) {
      return Promise.resolve({ ok: false, status: 'error', message: this.lastError || '同步已暂停，请检查设置' })
    }

    // Single-flight: coalesce any triggers arriving while already syncing into one immediate follow-up run
    if (this.running) {
      this.rerunRequested = true
      return this.activeRunPromise ?? Promise.resolve({ ok: true, status: 'noop', message: '正在同步中…' })
    }

    if (isManual) {
      this.blocked = false
      this.offline = false
      this.clearRetryTimer()
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }

    const promise = this.runLoop(trigger)
    this.activeRunPromise = promise
    return promise
  }

  private async runLoop(initialTrigger: SyncTrigger): Promise<SyncResult> {
    let currentTrigger = initialTrigger
    let lastResult: SyncResult = { ok: true, status: 'noop', message: '已是最新状态' }

    this.running = true
    this.rerunRequested = false

    try {
      while (true) {
        this.lastAttemptAt = this.now()
        this.currentPhase = 'preflight'
        this.statusMessage = '正在同步…'
        this.emitStatus()

        const pipelineTrigger =
          currentTrigger === 'retry' || currentTrigger === 'startup'
            ? 'scheduled'
            : currentTrigger

        const res = await this.deps.executeSync(pipelineTrigger)
        this.ahead = res.ahead
        this.behind = res.behind

        lastResult = {
          ok: res.ok,
          status: res.status,
          message: res.message,
          commitHash: res.commitHash,
          mergeReport: res.mergeReport
        }

        if (res.ok) {
          this.lastSyncedAt = this.now()
          this.retryAttempt = 0
          this.nextRetryAt = null
          this.lastError = null
          this.errorKind = undefined
          this.offline = false
          this.blocked = false
          this.statusMessage = res.message
          this.clearRetryTimer()

          // If another trigger arrived mid-sync (or new unsnapshotted edits happened during sync), run ONE coalesced pass!
          if (!this.disposed && this.rerunRequested && currentTrigger !== 'quit') {
            this.rerunRequested = false
            currentTrigger = 'debounced'
            continue
          }
          break
        }

        if (this.disposed) break

        // Failure path: classify by errorKind
        this.lastError = res.message
        this.errorKind = res.errorKind ?? 'unknown'
        this.statusMessage = res.message
        this.rerunRequested = false

        if (this.errorKind === 'offline') {
          this.offline = true
          this.clearRetryTimer()
        } else if (
          this.errorKind === 'auth' ||
          this.errorKind === 'not_found' ||
          this.errorKind === 'integrity' ||
          this.errorKind === 'disk'
        ) {
          this.blocked = true
          this.clearRetryTimer()
        } else if (this.errorKind === 'unknown') {
          this.retryAttempt++
          if (this.retryAttempt >= MAX_UNKNOWN_RETRIES) {
            this.blocked = true
            this.clearRetryTimer()
          } else {
            this.scheduleBackoff()
          }
        } else {
          // network / rejected / lock -> exponential backoff
          this.retryAttempt++
          this.scheduleBackoff()
        }

        break
      }
    } finally {
      this.running = false
      this.currentPhase = undefined
      this.activeRunPromise = null
      if (!this.disposed) {
        if (!this.blocked && !this.paused && !this.maintenanceActive) {
          this.scheduleNextPeriodic()
        }
        this.emitStatus()
      }
    }

    return lastResult
  }
}
