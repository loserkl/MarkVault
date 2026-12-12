import type {
  GitConfig,
  MergeReport,
  RendererFlushResult,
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
import { SyncScheduler, type SyncTrigger } from '../sync/scheduler'
import { SyncWorkerClient } from '../sync/workerClient'

export { cloneVaultFromGit, testRemoteGitConnection }

/**
 * 基于 SQLite 行级三方合并与 Git 仓库的同步协调服务。
 * 作者：Xuesong Tang
 */
export class GitSyncService {
  public readonly writeGate: WriteGate
  public readonly pipeline: SyncPipeline
  public readonly scheduler: SyncScheduler

  private readonly workerClient: SyncWorkerClient | null
  private readonly db: VaultDatabase
  private readonly getConfig: () => GitConfig
  private readonly getToken: () => string
  private readonly offloadSnapshot?: (workingDbPath: string, targetPath: string) => Promise<void>
  private stopped = false

  constructor(params: {
    db: VaultDatabase
    writeGate?: WriteGate
    getConfig: () => GitConfig
    getToken: () => string
    onStatusChange?: (status: SyncStatus) => void
    onDatabaseReloaded?: (payload: VaultReloadPayload) => void
    requestRendererFlush?: () => Promise<RendererFlushResult | void>
    isOnline?: () => boolean
    staleLockMs?: number
    gitTimeoutMs?: number
    useWorker?: boolean
    enableJitter?: boolean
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
    this.getToken = params.getToken

    const wantsWorker = params.useWorker ?? true
    const candidateWorker = wantsWorker ? new SyncWorkerClient() : null
    this.workerClient = candidateWorker && candidateWorker.isAvailable() ? candidateWorker : null
    this.offloadSnapshot = params.offloadSnapshot ?? this.workerClient?.snapshot.bind(this.workerClient)

    const logs = this.db.listSyncLogs(1)
    const initialLastSyncedAt =
      logs.length > 0 && logs[0].status !== 'error' ? logs[0].syncedAt : null

    this.pipeline = new SyncPipeline({
      db: params.db,
      writeGate: this.writeGate,
      getConfig: params.getConfig,
      getToken: params.getToken,
      onProgress: (phase, detail) => {
        this.scheduler.setPhase(phase, detail)
      },
      onDatabaseReloaded: params.onDatabaseReloaded,
      requestRendererFlush: params.requestRendererFlush,
      isOnline: params.isOnline,
      staleLockMs: params.staleLockMs,
      gitTimeoutMs: params.gitTimeoutMs,
      offloadSnapshot: this.offloadSnapshot,
      offloadMerge:
        params.offloadMerge ??
        (this.workerClient ? (p) => this.workerClient!.merge(p) : undefined),
      hooks: params.hooks
    })

    this.scheduler = new SyncScheduler({
      getConfig: params.getConfig,
      hasPendingLocalChanges: () => this.db.hasUnsnapshottedChanges(),
      getConflictCount: () => this.db.getConflictCount(),
      executeSync: (trigger) => this.pipeline.run(trigger),
      onStatusChange: params.onStatusChange,
      initialLastSyncedAt,
      enableJitter: params.enableJitter
    })
  }

  public startScheduler(): void {
    this.stopped = false
    this.scheduler.start()
    void this.refreshAheadBehind().catch(() => undefined)
  }

  public onConfigUpdated(): void {
    this.scheduler.onConfigUpdated()
    void this.refreshAheadBehind().catch(() => undefined)
  }

  public stopScheduler(): void {
    this.stopped = true
    this.scheduler.stop()
    void this.workerClient?.dispose()
  }

  public async ensurePeriodicLocalBackup(): Promise<void> {
    await this.writeGate.runWrite(() => {
      if (this.stopped || this.db.isClosed()) return
      return this.db.ensurePeriodicLocalBackupAsync(this.offloadSnapshot)
    })
  }

  public waitForIdle(timeoutMs = 5_000): Promise<void> {
    return this.scheduler.waitForIdle(timeoutMs)
  }

  public async disposeIdleWorker(): Promise<boolean> {
    return this.workerClient ? this.workerClient.disposeIfIdle() : false
  }

  public isWorkerAlive(): boolean {
    return this.workerClient ? this.workerClient.isWorkerAlive() : false
  }

  public setWorkerIdleTerminateMs(ms: number): void {
    this.workerClient?.setIdleTerminateMs(ms)
  }

  public pause(): SyncStatus {
    return this.scheduler.pause()
  }

  public resume(): SyncStatus {
    return this.scheduler.resume()
  }

  public notifyLocalChange(): void {
    this.scheduler.notifyLocalChange()
  }

  public notifySystemResume(): void {
    this.scheduler.notifySystemResume()
  }

  public notifyWindowFocus(): void {
    this.scheduler.notifyWindowFocus()
  }

  public notifyNetworkOnline(): void {
    this.scheduler.notifyNetworkOnline()
  }

  public notifyNetworkOffline(): void {
    this.scheduler.notifyNetworkOffline()
  }

  public async refreshAheadBehind(): Promise<{ ahead: number; behind: number }> {
    const counts = await this.pipeline.getAheadBehind(this.getConfig(), this.getToken())
    if (!this.db.isClosed()) {
      this.scheduler.setAheadBehind(counts.ahead, counts.behind)
    }
    return counts
  }

  public getStatus(): SyncStatus {
    return this.scheduler.getStatus()
  }

  public syncNow(trigger: SyncTrigger = 'manual'): Promise<SyncResult> {
    return this.scheduler.trigger(trigger)
  }

  public async compressGitHistory(): Promise<{ ok: boolean; message: string; savedBytes: number }> {
    const res = await this.scheduler.runExclusiveMaintenance(() => this.pipeline.compressGitHistory())
    if (!res.ok) {
      return { ok: false, message: '正在同步中，请稍后再试', savedBytes: 0 }
    }
    return res.value
  }
}
