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
 */
export class SyncWorkerClient {
  private worker: Worker | null = null
  private nextId = 1
  private pending = new Map<
    number,
    { resolve: (res: SyncWorkerResponse) => void; reject: (err: Error) => void }
  >()
  private readonly explicitWorkerPath?: string

  constructor(workerPath?: string) {
    this.explicitWorkerPath = workerPath
  }

  public isAvailable(): boolean {
    return Boolean(this.getWorkerPath())
  }

  private getWorkerPath(): string | null {
    if (this.explicitWorkerPath && fs.existsSync(this.explicitWorkerPath)) {
      return this.explicitWorkerPath
    }
    return resolveSyncWorkerPath()
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    const scriptPath = this.getWorkerPath()
    if (!scriptPath) {
      throw new Error('SyncWorker bundle (syncWorker.js) not found')
    }

    const w = new Worker(scriptPath)
    w.on('message', (msg: SyncWorkerResponse) => {
      const entry = this.pending.get(msg.id)
      if (!entry) return
      this.pending.delete(msg.id)
      entry.resolve(msg)
    })
    w.on('error', (err) => {
      this.failAllPending(err instanceof Error ? err : new Error(String(err)))
      this.worker = null
    })
    w.on('exit', (code) => {
      if (code !== 0) {
        this.failAllPending(new Error(`SyncWorker exited with code ${code}`))
      }
      this.worker = null
    })
    this.worker = w
    return w
  }

  private failAllPending(err: Error): void {
    for (const [, entry] of this.pending) {
      entry.reject(err)
    }
    this.pending.clear()
  }

  private call(req: Omit<SyncWorkerRequest, 'id'>): Promise<SyncWorkerResponse> {
    const w = this.ensureWorker()
    const id = this.nextId++
    return new Promise<SyncWorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      w.postMessage({ ...req, id })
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

  public async dispose(): Promise<void> {
    if (this.worker) {
      const w = this.worker
      this.worker = null
      this.failAllPending(new Error('SyncWorker disposed'))
      await w.terminate().catch(() => {})
    }
  }
}
