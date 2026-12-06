import type {
  GitConfig,
  MergeReport,
  SyncErrorKind,
  SyncPhase,
  SyncResult,
  SyncStatus,
  VaultReloadPayload
} from '../../shared/types'
import { VaultDatabase } from './database'
import { WriteGate } from '../sync/writeGate'
import {
  SyncPipeline,
  cloneVaultFromGit,
  testRemoteGitConnection,
  type SyncPipelineHooks
} from '../sync/pipeline'

export { cloneVaultFromGit, testRemoteGitConnection }

export class GitSyncService {
  public readonly writeGate: WriteGate
  public readonly pipeline: SyncPipeline

  private readonly db: VaultDatabase
  private readonly getConfig: () => GitConfig
  private readonly onStatusChange?: (status: SyncStatus) => void

  private syncing = false
  private currentPhase: SyncPhase | undefined = undefined
  private intervalTimer: NodeJS.Timeout | null = null
  private debounceTimer: NodeJS.Timeout | null = null
  private lastSyncedAt: number | null = null
  private lastAttemptAt: number | null = null
  private nextSyncAt: number | null = null
  private nextRetryAt: number | null = null
  private retryAttempt = 0
  private ahead = 0
  private behind = 0
  private lastError: string | null = null
  private errorKind: SyncErrorKind | undefined = undefined
  private paused = false

  constructor(params: {
    db: VaultDatabase
    writeGate?: WriteGate
    getConfig: () => GitConfig
    getToken: () => string
    onStatusChange?: (status: SyncStatus) => void
    onDatabaseReloaded?: (payload: VaultReloadPayload) => void
    requestRendererFlush?: () => Promise<void>
    isOnline?: () => boolean
    staleLockMs?: number
    offloadSnapshot?: (workingDbPath: string, targetPath: string) => Promise<void>
    offloadMerge?: (params: {
      localDbPath: string
      remoteDbPath: string
      baseDbPath: string | null
      outputDbPath: string
    }) => Promise<MergeReport>
    hooks?: SyncPipelineHooks
  }) {
    this.db = params.db
    this.writeGate = params.writeGate ?? new WriteGate()
    this.getConfig = params.getConfig
    this.onStatusChange = params.onStatusChange

    this.pipeline = new SyncPipeline({
      db: params.db,
      writeGate: this.writeGate,
      getConfig: params.getConfig,
      getToken: params.getToken,
      onProgress: (phase, detail) => {
        this.currentPhase = phase
        this.emitStatus(detail)
      },
      onDatabaseReloaded: params.onDatabaseReloaded,
      requestRendererFlush: params.requestRendererFlush,
      isOnline: params.isOnline,
      staleLockMs: params.staleLockMs,
      offloadSnapshot: params.offloadSnapshot,
      offloadMerge: params.offloadMerge,
      hooks: params.hooks
    })

    const logs = this.db.listSyncLogs(1)
    if (logs.length > 0 && logs[0].status !== 'error') {
      this.lastSyncedAt = logs[0].syncedAt
    }
  }

  public startScheduler(): void {
    this.stopScheduler()
    const cfg = this.getConfig()
    if (!cfg.autoSyncEnabled || this.paused) {
      this.nextSyncAt = null
      this.emitStatus()
      return
    }
    const intervalMs = Math.max(1, cfg.syncIntervalMinutes) * 60 * 1000
    this.nextSyncAt = Date.now() + intervalMs
    this.intervalTimer = setInterval(() => {
      this.nextSyncAt = Date.now() + intervalMs
      void this.syncNow('scheduled')
    }, intervalMs)
    this.emitStatus()
  }

  public stopScheduler(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.nextSyncAt = null
  }

  public notifyLocalChange(): void {
    const cfg = this.getConfig()
    this.emitStatus()
    if (!cfg.autoSyncEnabled || this.paused || !cfg.remoteUrl.trim()) return

    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    const delayMs = Math.max(10, cfg.debounceSeconds) * 1000
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.syncNow('debounced')
    }, delayMs)
  }

  public getStatus(): SyncStatus {
    const cfg = this.getConfig()
    const stats = this.db.getStats()
    const pendingChanges = this.db.hasUnsnapshottedChanges() || this.ahead > 0

    const base = {
      lastSyncedAt: this.lastSyncedAt,
      lastAttemptAt: this.lastAttemptAt,
      nextSyncAt: this.nextSyncAt,
      nextRetryAt: this.nextRetryAt,
      retryAttempt: this.retryAttempt,
      ahead: this.ahead,
      behind: this.behind,
      pendingChanges,
      conflictCount: stats.conflictCount,
      currentBranch: cfg.branch || 'main'
    }

    if (this.syncing) {
      return {
        ...base,
        state: 'syncing',
        phase: this.currentPhase,
        lastError: null
      }
    }
    if (!cfg.remoteUrl.trim()) {
      return {
        ...base,
        state: 'unconfigured',
        lastError: this.lastError,
        errorKind: this.errorKind
      }
    }
    if (this.paused) {
      return {
        ...base,
        state: 'paused',
        lastError: this.lastError,
        errorKind: this.errorKind
      }
    }
    if (this.lastError) {
      return {
        ...base,
        state: this.errorKind === 'offline' ? 'offline' : 'error',
        lastError: this.lastError,
        errorKind: this.errorKind
      }
    }
    if (pendingChanges) {
      return {
        ...base,
        state: 'pending',
        lastError: null
      }
    }
    return {
      ...base,
      state: this.lastSyncedAt ? 'synced' : 'idle',
      lastError: null
    }
  }

  private emitStatus(message?: string): void {
    if (!this.onStatusChange) return
    this.onStatusChange({ ...this.getStatus(), message })
  }

  public async syncNow(
    trigger: 'manual' | 'scheduled' | 'debounced' | 'quit' = 'manual'
  ): Promise<SyncResult> {
    if (this.syncing) {
      return { ok: false, status: 'noop', message: '正在同步中，请稍候…' }
    }

    this.syncing = true
    this.currentPhase = 'preflight'
    this.lastAttemptAt = Date.now()
    this.lastError = null
    this.errorKind = undefined
    this.emitStatus('正在同步…')

    try {
      const res = await this.pipeline.run(trigger)
      this.ahead = res.ahead
      this.behind = res.behind

      if (res.ok) {
        this.lastSyncedAt = Date.now()
        this.retryAttempt = 0
        this.nextRetryAt = null
        this.lastError = null
        this.errorKind = undefined
      } else {
        this.lastError = res.message
        this.errorKind = res.errorKind
      }

      return {
        ok: res.ok,
        status: res.status,
        message: res.message,
        commitHash: res.commitHash,
        mergeReport: res.mergeReport
      }
    } finally {
      this.syncing = false
      this.currentPhase = undefined
      this.emitStatus()
    }
  }

  public async compressGitHistory(): Promise<{ ok: boolean; message: string; savedBytes: number }> {
    if (this.syncing) {
      return { ok: false, message: '正在同步中，请稍后再试', savedBytes: 0 }
    }
    this.syncing = true
    this.emitStatus('正在压缩同步历史…')
    try {
      const res = await this.pipeline.compressGitHistory()
      return res
    } finally {
      this.syncing = false
      this.emitStatus()
    }
  }
}
