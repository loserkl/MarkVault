import fs from 'fs'
import Module, { createRequire } from 'node:module'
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
 * Collect node_modules search directories needed by SyncWorker when running from
 * a hot-update bundle outside app.asar (where no ancestor node_modules exists).
 */
export function collectWorkerNodePaths(extraPaths: string[] = []): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  const add = (dir?: string | null): void => {
    if (!dir) return
    const trimmed = dir.trim()
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    result.push(trimmed)
  }

  for (const dir of extraPaths) {
    add(dir)
  }

  for (const dir of (process.env.NODE_PATH || '').split(path.delimiter)) {
    add(dir)
  }

  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    const unpacked = path.join(resourcesPath, 'app.asar.unpacked', 'node_modules')
    if (fs.existsSync(unpacked)) add(unpacked)
    const asar = path.join(resourcesPath, 'app.asar', 'node_modules')
    if (fs.existsSync(asar)) add(asar)
  }

  try {
    const baseFile = typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'package.json')
    const req = createRequire(baseFile)
    const pkgPath = req.resolve('better-sqlite3/package.json')
    add(path.dirname(path.dirname(pkgPath)))
  } catch {
    // ignore if running in an environment without better-sqlite3
  }

  const globalPaths = (Module as typeof Module & { globalPaths?: string[] }).globalPaths
  if (Array.isArray(globalPaths)) {
    for (const dir of globalPaths) {
      add(dir)
    }
  }

  return result
}

/**
 * Electron's worker_threads runtime inherits process.env.NODE_PATH but starts
 * with Module.globalPaths = [] instead of running Module._initPaths(). When
 * SyncWorker runs from an extracted hot-update bundle (<userData>/updates/bundles/<ver>/main/),
 * top-level require('better-sqlite3') fails unless module lookup paths are
 * initialized BEFORE loading syncWorker.js. Passing paths via workerData avoids
 * any escaping issues with Windows backslashes, spaces, or non-ASCII paths.
 */
const SYNC_WORKER_BOOTSTRAP_SOURCE = `
'use strict';
const Module = require('node:module');
const path = require('node:path');
const { workerData } = require('node:worker_threads');
const extraPaths = Array.isArray(workerData && workerData.nodePaths)
  ? workerData.nodePaths.filter((p) => typeof p === 'string' && p.length > 0)
  : [];
if (extraPaths.length > 0) {
  const current = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
  const merged = Array.from(new Set([...extraPaths, ...current]));
  process.env.NODE_PATH = merged.join(path.delimiter);
}
if (typeof Module._initPaths === 'function') {
  Module._initPaths();
}
if (extraPaths.length > 0 && typeof Module._nodeModulePaths === 'function') {
  const origNodeModulePaths = Module._nodeModulePaths;
  Module._nodeModulePaths = function markvaultNodeModulePaths(from) {
    const base = origNodeModulePaths.call(this, from);
    const merged = Array.isArray(base) ? base.slice() : [];
    for (let i = 0; i < extraPaths.length; i++) {
      if (!merged.includes(extraPaths[i])) {
        merged.push(extraPaths[i]);
      }
    }
    return merged;
  };
}
require(workerData.scriptPath);
`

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

    const nodePaths = collectWorkerNodePaths()
    const w = new Worker(SYNC_WORKER_BOOTSTRAP_SOURCE, {
      eval: true,
      workerData: { scriptPath, nodePaths }
    })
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
