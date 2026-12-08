import type {
  AppMemoryLevel,
  AppMemorySample,
  AppMemoryStats,
  MemoryReleaseMode,
  MemoryReleaseResult
} from '../../shared/types'

export interface ProcessMetricSample {
  type: string
  workingSetSizeKb: number
  privateBytesKb?: number
}

export interface MemoryManagerDeps {
  getAppMetrics: () => ProcessMetricSample[]
  getProcessMemoryUsage: () => NodeJS.MemoryUsage
  getWindowCount: () => number
  getScreenshotMemoryStats: () => {
    historyCount: number
    historyBytes: number
    activePinCount: number
  }
  reclaimDatabaseMemory: () => Promise<number> | number
  clearSessionCaches: (deep: boolean) => Promise<void>
  destroyIdleAuxWindows: () => boolean
  disposeIdleSyncWorker?: () => Promise<boolean> | boolean
  triggerMainGc?: () => boolean
  trimScreenshotHistory: (maxItems: number) => number
  notifyRendererTrim: (mode: MemoryReleaseMode) => void
  onAutoTrimmed?: (result: MemoryReleaseResult) => void
}

export const MEMORY_ELEVATED_BYTES = 450 * 1024 * 1024
export const MEMORY_HIGH_BYTES = 750 * 1024 * 1024
export const MEMORY_AUTO_TRIM_THRESHOLD_BYTES = 620 * 1024 * 1024
const MONITOR_INTERVAL_MS = 60_000
const BACKGROUND_TRIM_DELAY_MS = 2 * 60_000
const AUTO_TRIM_COOLDOWN_MS = 5 * 60_000
const MAX_HISTORY_POINTS = 24
const MIN_SAMPLE_GAP_MS = 10_000

export function classifyMemoryLevel(totalBytes: number): AppMemoryLevel {
  if (totalBytes >= MEMORY_HIGH_BYTES) return 'high'
  if (totalBytes >= MEMORY_ELEVATED_BYTES) return 'elevated'
  return 'healthy'
}

export function summarizeProcessMetrics(samples: readonly ProcessMetricSample[]): {
  totalWorkingSetBytes: number
  mainBytes: number
  rendererBytes: number
  gpuBytes: number
  otherBytes: number
  processCount: number
} {
  let mainBytes = 0
  let rendererBytes = 0
  let gpuBytes = 0
  let otherBytes = 0

  for (const sample of samples) {
    const kb = Math.max(0, Number.isFinite(sample.workingSetSizeKb) ? sample.workingSetSizeKb : 0)
    const bytes = Math.round(kb * 1024)
    const kind = (sample.type || '').toLowerCase()
    if (kind === 'browser') {
      mainBytes += bytes
    } else if (kind === 'tab' || kind === 'renderer') {
      rendererBytes += bytes
    } else if (kind === 'gpu') {
      gpuBytes += bytes
    } else {
      otherBytes += bytes
    }
  }

  return {
    totalWorkingSetBytes: mainBytes + rendererBytes + gpuBytes + otherBytes,
    mainBytes,
    rendererBytes,
    gpuBytes,
    otherBytes,
    processCount: samples.length
  }
}

export class MemoryManager {
  private readonly deps: MemoryManagerDeps
  private monitorTimer: ReturnType<typeof setInterval> | null = null
  private backgroundTimer: ReturnType<typeof setTimeout> | null = null
  private releasingPromise: Promise<MemoryReleaseResult> | null = null
  private lastTrimAt: number | null = null
  private lastFreedBytes = 0
  private lastAutoTrimAt = 0
  private autoTrimCount = 0
  private readonly history: AppMemorySample[] = []

  constructor(deps: MemoryManagerDeps) {
    this.deps = deps
  }

  private pushSample(sample: AppMemorySample, force = false): void {
    const last = this.history[this.history.length - 1]
    if (!force && last && sample.at - last.at < MIN_SAMPLE_GAP_MS) {
      return
    }
    this.history.push(sample)
    if (this.history.length > MAX_HISTORY_POINTS) {
      this.history.splice(0, this.history.length - MAX_HISTORY_POINTS)
    }
  }

  getStats(recordForce = false): AppMemoryStats {
    const samples = this.deps.getAppMetrics()
    const summary = summarizeProcessMetrics(samples)
    const mem = this.deps.getProcessMemoryUsage()
    const shot = this.deps.getScreenshotMemoryStats()
    const totalWorkingSetBytes =
      summary.totalWorkingSetBytes > 0 ? summary.totalWorkingSetBytes : mem.rss
    const mainRssBytes = summary.mainBytes > 0 ? summary.mainBytes : mem.rss

    this.pushSample(
      {
        at: Date.now(),
        totalBytes: totalWorkingSetBytes,
        mainBytes: mainRssBytes,
        rendererBytes: summary.rendererBytes,
        gpuBytes: summary.gpuBytes
      },
      recordForce
    )

    return {
      totalWorkingSetBytes,
      mainRssBytes,
      mainHeapUsedBytes: mem.heapUsed,
      rendererBytes: summary.rendererBytes,
      gpuBytes: summary.gpuBytes,
      otherBytes: summary.otherBytes,
      processCount: Math.max(1, summary.processCount),
      windowCount: this.deps.getWindowCount(),
      screenshotHistoryCount: shot.historyCount,
      screenshotHistoryBytes: shot.historyBytes,
      activePinCount: shot.activePinCount,
      level: classifyMemoryLevel(totalWorkingSetBytes),
      elevatedThresholdBytes: MEMORY_ELEVATED_BYTES,
      highThresholdBytes: MEMORY_HIGH_BYTES,
      autoTrimThresholdBytes: MEMORY_AUTO_TRIM_THRESHOLD_BYTES,
      lastTrimAt: this.lastTrimAt,
      lastFreedBytes: this.lastFreedBytes,
      autoTrimCount: this.autoTrimCount,
      history: this.history.slice()
    }
  }

  async release(
    mode: MemoryReleaseMode = 'deep',
    reason: 'manual' | 'idle' | 'pressure' | 'resume' = 'manual'
  ): Promise<MemoryReleaseResult> {
    if (this.releasingPromise) return this.releasingPromise

    const run = (async (): Promise<MemoryReleaseResult> => {
      const before = this.getStats(true)
      const actions: string[] = []

      // 1. Reclaim SQLite page caches & passive WAL checkpoint (safe while open)
      try {
        const shrunkDbs = await this.deps.reclaimDatabaseMemory()
        if (shrunkDbs > 0) actions.push('回收 SQLite 页缓存')
      } catch {
        // ignore busy DB during active write
      }

      // 2. Destroy hidden idle auxiliary windows & idle background sync worker
      try {
        if (this.deps.destroyIdleAuxWindows()) {
          actions.push('销毁后台空闲小工具进程')
        }
      } catch {
        // ignore
      }
      try {
        if (await this.deps.disposeIdleSyncWorker?.()) {
          actions.push('回收空闲后台同步线程')
        }
      } catch {
        // ignore
      }

      // 3. Clear renderer-side in-memory caches (Mermaid SVGs, Wiki previews)
      try {
        this.deps.notifyRendererTrim(mode)
        actions.push('清理渲染器图表与预览缓存')
      } catch {
        // ignore
      }

      // 4. Trim screenshot history image buffers (manual deep clears all; pressure trims to 2 recent)
      try {
        if (mode === 'deep') {
          const freedHist = this.deps.trimScreenshotHistory(0)
          if (freedHist > 0) actions.push('清空截图历史缓存')
        } else if (before.totalWorkingSetBytes >= MEMORY_HIGH_BYTES) {
          const freedHist = this.deps.trimScreenshotHistory(2)
          if (freedHist > 0) actions.push('精简截图历史缓存')
        }
      } catch {
        // ignore
      }

      // 5. Clear Chromium HTTP / decoded resource caches (preserve V8 code caches to avoid recompile CPU spikes)
      try {
        await this.deps.clearSessionCaches(mode === 'deep')
        actions.push('清理 Chromium 资源缓存')
      } catch {
        // ignore
      }

      // 6. Trigger V8 GC in main process when exposed
      try {
        let ranGc = false
        if (this.deps.triggerMainGc) {
          ranGc = Boolean(this.deps.triggerMainGc())
        } else {
          const maybeGc = (globalThis as { gc?: () => void }).gc
          if (typeof maybeGc === 'function') {
            maybeGc()
            ranGc = true
          }
        }
        if (ranGc) {
          actions.push('触发主进程 GC')
        }
      } catch {
        // ignore
      }

      // Give Chromium a brief settle window to release reclaimed pages before re-measuring
      await new Promise((r) => setTimeout(r, 140))

      const after = this.getStats(true)
      const freedBytes = Math.max(0, before.totalWorkingSetBytes - after.totalWorkingSetBytes)
      this.lastTrimAt = Date.now()
      this.lastFreedBytes = freedBytes
      if (reason !== 'manual') {
        this.lastAutoTrimAt = this.lastTrimAt
        this.autoTrimCount += 1
      }

      const result: MemoryReleaseResult = {
        mode,
        beforeBytes: before.totalWorkingSetBytes,
        afterBytes: after.totalWorkingSetBytes,
        freedBytes,
        actions,
        stats: {
          ...after,
          lastTrimAt: this.lastTrimAt,
          lastFreedBytes: this.lastFreedBytes,
          autoTrimCount: this.autoTrimCount
        }
      }

      if (reason !== 'manual') {
        this.deps.onAutoTrimmed?.(result)
      }
      return result
    })()

    this.releasingPromise = run
    try {
      return await run
    } finally {
      this.releasingPromise = null
    }
  }

  /** Trigger automatic gentle trim when total working set exceeds pressure threshold (with cooldown). */
  async checkPressureAndTrim(reason: 'pressure' | 'resume' = 'pressure'): Promise<MemoryReleaseResult | null> {
    const now = Date.now()
    if (now - this.lastAutoTrimAt < AUTO_TRIM_COOLDOWN_MS) return null
    const stats = this.getStats()
    if (stats.totalWorkingSetBytes < MEMORY_AUTO_TRIM_THRESHOLD_BYTES) return null
    return this.release('gentle', reason)
  }

  /** Schedule a gentle background trim after the main window is minimized or hidden to tray. */
  notifyWindowBackgrounded(): void {
    this.cancelBackgroundTrim()
    this.backgroundTimer = setTimeout(() => {
      this.backgroundTimer = null
      const now = Date.now()
      if (now - this.lastAutoTrimAt < AUTO_TRIM_COOLDOWN_MS) return
      void this.release('gentle', 'idle').catch(() => undefined)
    }, BACKGROUND_TRIM_DELAY_MS)
  }

  cancelBackgroundTrim(): void {
    if (this.backgroundTimer) {
      clearTimeout(this.backgroundTimer)
      this.backgroundTimer = null
    }
  }

  start(): void {
    if (this.monitorTimer) return
    try {
      this.getStats(true)
    } catch {
      // ignore initial metric error
    }
    this.monitorTimer = setInterval(() => {
      void this.checkPressureAndTrim('pressure').catch(() => undefined)
    }, MONITOR_INTERVAL_MS)
  }

  stop(): void {
    this.cancelBackgroundTrim()
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer)
      this.monitorTimer = null
    }
  }
}
