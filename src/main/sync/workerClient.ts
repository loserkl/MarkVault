import fs from 'fs'
import path from 'path'
import { Worker } from 'worker_threads'
import type { MergeReport } from '../../shared/types'
import { SyncIntegrityError } from './errors'
import type { SyncWorkerRequest, SyncWorkerResponse } from './syncWorker'

export function resolveSyncWorkerPath(): string | null {
  const candidates = [
    path.join(__dirname, 'syncWorker.js'),
    path.resolve(__dirname, '../syncWorker.js'),
    path.resolve(process.cwd(), 'out/main/syncWorker.js')
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * Manages a background Node worker_threads Worker that executes heavy SQLite
 * VACUUM INTO snapshots, integrity checks, and 3-way row-level merges off the
 * Electron main thread so typing & IPC stay completely responsive.
 *
 * 作者：Xuesong Tang
 */
const DEFAULT_WORKER_IDLE_TERMINATE_MS = 45_000
const DEFAULT_WORKER_CALL_TIMEOUT_MS = 60_000

export class SyncWorkerClient {
  private worker: Worker | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private idleTerminateMs = DEFAULT_WORKER_IDLE_TERMINATE_MS
  private nextId = 1
  private pending = new Map<
    number,
    {
      resolve: (res: SyncWorkerResponse) => void
      reject: (err: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  private readonly explicitWorkerPath?: string

  constructor(workerPath?: string) {
    this.explicitWorkerPath = workerPath
  }

  public isAvailable(): boolean {
    return Boolean(this.getWorkerPath())
  }

  public isWorkerAlive(): boolean {
    return this.worker !== null
  }

  public setIdleTerminateMs(ms: number): void {
    this.idleTerminateMs = Math.max(5_000, Math.min(5 * 60_000, Math.round(ms)))
    if (this.worker && this.pending.size === 0) {
      this.scheduleIdleTerminate()
    }
  }

  private getWorkerPath(): string | null {
    if (this.explicitWorkerPath && fs.existsSync(this.explicitWorkerPath)) {
      return this.explicitWorkerPath
    }
    return resolveSyncWorkerPath()
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleTerminate(): void {
    this.clearIdleTimer()
    if (!this.worker || this.pending.size > 0) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      void this.disposeIfIdle()
    }, this.idleTerminateMs)
  }

  private ensureWorker(): Worker {
    this.clearIdleTimer()
    if (this.worker) return this.worker
    const scriptPath = this.getWorkerPath()
    if (!scriptPath) {
      throw new Error('SyncWorker bundle (syncWorker.js) not found')
    }

    const w = new Worker(scriptPath)
    w.on('message', (msg: SyncWorkerResponse) => {
      if (this.worker !== w) return
      const entry = this.pending.get(msg.id)
      if (!entry) return
      clearTimeout(entry.timer)
      this.pending.delete(msg.id)
      entry.resolve(msg)
      if (this.pending.size === 0) {
        this.scheduleIdleTerminate()
      }
    })
    w.on('error', (err) => {
      if (this.worker !== w) return
      this.clearIdleTimer()
      this.worker = null
      this.failAllPending(err instanceof Error ? err : new Error(String(err)))
    })
    w.on('exit', (code) => {
      if (this.worker !== w) return
      this.clearIdleTimer()
      this.worker = null
      if (this.pending.size > 0) {
        this.failAllPending(new Error(`SyncWorker exited unexpectedly with code ${code}`))
      }
    })
    this.worker = w
    return w
  }

  private failAllPending(err: Error): void {
    const entries = Array.from(this.pending.values())
    this.pending.clear()
    for (const entry of entries) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
  }

  private call(req: Omit<SyncWorkerRequest, 'id'>): Promise<SyncWorkerResponse> {
    const w = this.ensureWorker()
    const id = this.nextId++
    return new Promise<SyncWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return
        const staleWorker = this.worker
        if (staleWorker === w) {
          this.clearIdleTimer()
          this.worker = null
          this.failAllPending(new Error('SyncWorker operation timed out'))
          void staleWorker.terminate().catch(() => {})
        }
        reject(new Error('SyncWorker operation timed out'))
      }, DEFAULT_WORKER_CALL_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
      try {
        w.postMessage({ ...req, id })
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        if (this.pending.size === 0) {
          this.scheduleIdleTerminate()
        }
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  public async snapshot(workingDbPath: string, targetPath: string): Promise<void> {
    const res = await this.call({
      op: 'snapshot',
      workingDbPath,
      targetPath
    } as Omit<SyncWorkerRequest, 'id'>)
    if (!res.ok) {
      if (res.integrityError) throw new SyncIntegrityError(res.error)
      throw new Error(res.error)
    }
  }

  public async merge(params: {
    localDbPath: string
    remoteDbPath: string
    baseDbPath: string | null
    outputDbPath: string
  }): Promise<MergeReport> {
    const res = await this.call({
      op: 'merge',
      ...params
    } as Omit<SyncWorkerRequest, 'id'>)
    if (!res.ok) {
      if (res.integrityError) throw new SyncIntegrityError(res.error)
      throw new Error(res.error)
    }
    return res.report!
  }

  /** Terminate the worker thread if no sync operation is in flight (reclaims ~25-50 MB RSS). */
  public async disposeIfIdle(): Promise<boolean> {
    if (!this.worker || this.pending.size > 0) return false
    this.clearIdleTimer()
    const w = this.worker
    this.worker = null
    await w.terminate().catch(() => {})
    return true
  }

  public async dispose(): Promise<void> {
    this.clearIdleTimer()
    if (this.worker) {
      const w = this.worker
      this.worker = null
      this.failAllPending(new Error('SyncWorker disposed'))
      await w.terminate().catch(() => {})
    }
  }
}
