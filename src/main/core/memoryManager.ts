import type {
  AppMemoryLevel,
  AppMemoryProcessInfo,
  AppMemorySample,
  AppMemoryStats,
  MemoryPolicy,
  MemoryReleaseMode,
  MemoryReleaseResult,
  MemoryReleaseTarget,
  MemorySubsystemsStats,
  OsMemoryPressure
} from '../../shared/types'

export interface ProcessMetricSample {
  pid?: number
  type: string
  role?: string
  workingSetSizeKb: number
  privateBytesKb?: number
  cpuPercent?: number
}

export interface MemoryPolicyProfile {
  policy: MemoryPolicy
  elevatedBytes: number
  autoTrimBytes: number
  highBytes: number
  criticalBytes: number
  backgroundTrimDelayMs: number
  autoTrimCooldownMs: number
  workerIdleTerminateMs: number
  screenshotMaxItems: number
  screenshotMaxBytes: number
  screenshotSoftKeep: number
  clipboardMaxItems: number
  clipboardMaxTotalChars: number
  clipboardSoftKeepImages: number
}

export const MEMORY_ELEVATED_BYTES = 450 * 1024 * 1024
export const MEMORY_HIGH_BYTES = 750 * 1024 * 1024
export const MEMORY_AUTO_TRIM_THRESHOLD_BYTES = 620 * 1024 * 1024

export const MEMORY_POLICY_PROFILES: Record<MemoryPolicy, MemoryPolicyProfile> = {
  eco: {
    policy: 'eco',
    elevatedBytes: 320 * 1024 * 1024,
    autoTrimBytes: 420 * 1024 * 1024,
    highBytes: 560 * 1024 * 1024,
    criticalBytes: 720 * 1024 * 1024,
    backgroundTrimDelayMs: 25_000,
    autoTrimCooldownMs: 2 * 60_000,
    workerIdleTerminateMs: 15_000,
    screenshotMaxItems: 4,
    screenshotMaxBytes: 6 * 1024 * 1024,
    screenshotSoftKeep: 1,
    clipboardMaxItems: 40,
    clipboardMaxTotalChars: 2_200_000,
    clipboardSoftKeepImages: 1
  },
  balanced: {
    policy: 'balanced',
    elevatedBytes: MEMORY_ELEVATED_BYTES,
    autoTrimBytes: MEMORY_AUTO_TRIM_THRESHOLD_BYTES,
    highBytes: MEMORY_HIGH_BYTES,
    criticalBytes: 960 * 1024 * 1024,
    backgroundTrimDelayMs: 60_000,
    autoTrimCooldownMs: 4 * 60_000,
    workerIdleTerminateMs: 45_000,
    screenshotMaxItems: 8,
    screenshotMaxBytes: 14 * 1024 * 1024,
    screenshotSoftKeep: 2,
    clipboardMaxItems: 80,
    clipboardMaxTotalChars: 4_800_000,
    clipboardSoftKeepImages: 3
  },
  performance: {
    policy: 'performance',
    elevatedBytes: 600 * 1024 * 1024,
    autoTrimBytes: 850 * 1024 * 1024,
    highBytes: 1050 * 1024 * 1024,
    criticalBytes: 1350 * 1024 * 1024,
    backgroundTrimDelayMs: 3 * 60_000,
    autoTrimCooldownMs: 8 * 60_000,
    workerIdleTerminateMs: 90_000,
    screenshotMaxItems: 10,
    screenshotMaxBytes: 24 * 1024 * 1024,
    screenshotSoftKeep: 4,
    clipboardMaxItems: 100,
    clipboardMaxTotalChars: 6_500_000,
    clipboardSoftKeepImages: 6
  }
}

export interface MemoryManagerDeps {
  initialPolicy?: MemoryPolicy
  getAppMetrics: (includeProcessDetails?: boolean) => ProcessMetricSample[]
  getProcessMemoryUsage: () => NodeJS.MemoryUsage
  getSystemMemory?: () => { totalBytes: number; freeBytes: number }
  getWindowCount: () => number
  getScreenshotMemoryStats: () => {
    historyCount: number
    historyBytes: number
    pinBytes?: number
    activePinCount: number
  }
  getSqliteMemoryStats?: () => {
    dbCount: number
    pageCacheBytes: number
    walBytes: number
  }
  getWorkerMemoryStats?: () => {
    syncWorkerAlive: boolean
    scriptWorkerAlive: boolean
  }
  getAuxWindowStats?: () => {
    widgetAlive: boolean
    warmCaptureAlive: boolean
    alertAlive: boolean
  }
  reclaimDatabaseMemory: (mode?: MemoryReleaseMode) => Promise<number> | number
  clearSessionCaches: (deep: boolean) => Promise<void>
  destroyIdleAuxWindows: (release: {
    reason: MemoryReleaseResult['reason']
    mode: MemoryReleaseMode
    osPressure: OsMemoryPressure
  }) => boolean
  disposeIdleSyncWorker?: () => Promise<boolean> | boolean
  triggerMainGc?: () => boolean
  trimScreenshotHistory: (maxItems: number) => number
  trimClipboardHistory?: (mode: MemoryReleaseMode) => number
  notifyRendererTrim: (mode: MemoryReleaseMode) => void
  onPolicyChanged?: (policy: MemoryPolicy, profile: MemoryPolicyProfile) => void
  onAutoTrimmed?: (result: MemoryReleaseResult) => void
}

const MONITOR_INTERVAL_MS = 45_000
const MAX_HISTORY_POINTS = 24
const MIN_SAMPLE_GAP_MS = 10_000
const MIN_ADAPTIVE_THRESHOLD_BYTES = 240 * 1024 * 1024

export function detectOsMemoryPressure(totalBytes: number, freeBytes: number): OsMemoryPressure {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0 || !Number.isFinite(freeBytes) || freeBytes < 0) {
    return 'normal'
  }
  const freeRatio = freeBytes / totalBytes
  if (freeRatio < 0.06 || freeBytes < 512 * 1024 * 1024) return 'critical'
  if (freeRatio < 0.12 || freeBytes < 1200 * 1024 * 1024) return 'low'
  return 'normal'
}

export function computeEffectiveThresholds(
  policy: MemoryPolicy,
  osTotalBytes: number,
  osFreeBytes: number
): {
  elevatedBytes: number
  autoTrimBytes: number
  highBytes: number
  criticalBytes: number
  osPressure: OsMemoryPressure
} {
  const profile = MEMORY_POLICY_PROFILES[policy] ?? MEMORY_POLICY_PROFILES.balanced
  const osPressure = detectOsMemoryPressure(osTotalBytes, osFreeBytes)
  const isSmallRamDevice = osTotalBytes > 0 && osTotalBytes <= 8.5 * 1024 * 1024 * 1024

  let scale = 1
  if (osPressure === 'critical') scale = 0.8
  else if (osPressure === 'low' || isSmallRamDevice) scale = 0.9

  const scaled = (v: number) => Math.max(MIN_ADAPTIVE_THRESHOLD_BYTES, Math.round(v * scale))
  return {
    elevatedBytes: scaled(profile.elevatedBytes),
    autoTrimBytes: scaled(profile.autoTrimBytes),
    highBytes: scaled(profile.highBytes),
    criticalBytes: scaled(profile.criticalBytes),
    osPressure
  }
}

export function classifyMemoryLevel(
  totalBytes: number,
  elevatedBytes = MEMORY_ELEVATED_BYTES,
  highBytes = MEMORY_HIGH_BYTES
): AppMemoryLevel {
  if (totalBytes >= highBytes) return 'high'
  if (totalBytes >= elevatedBytes) return 'elevated'
  return 'healthy'
}

function defaultRoleForProcessType(type: string): string {
  const kind = (type || '').toLowerCase()
  if (kind === 'browser') return '主进程'
  if (kind === 'tab' || kind === 'renderer') return '渲染进程'
  if (kind === 'gpu') return 'GPU 合成进程'
  if (kind === 'utility') return '网络与系统服务'
  if (kind === 'zygote') return '进程孵化器'
  return type || '辅助进程'
}

function processWorkingSetBytes(kb: number): number {
  return Math.max(0, Number.isFinite(kb) ? Math.round(kb * 1024) : 0)
}

export function summarizeProcessMetrics(samples: readonly ProcessMetricSample[]): {
  totalWorkingSetBytes: number
  mainBytes: number
  rendererBytes: number
  gpuBytes: number
  otherBytes: number
  processCount: number
  processes: AppMemoryProcessInfo[]
} {
  let mainBytes = 0
  let rendererBytes = 0
  let gpuBytes = 0
  let otherBytes = 0
  const processes: AppMemoryProcessInfo[] = []

  for (const sample of samples) {
    const bytes = processWorkingSetBytes(sample.workingSetSizeKb)
    const privateBytes =
      typeof sample.privateBytesKb === 'number' && Number.isFinite(sample.privateBytesKb)
        ? Math.max(0, Math.round(sample.privateBytesKb * 1024))
        : undefined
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
    processes.push({
      pid: sample.pid ?? 0,
      type: sample.type || 'Unknown',
      role: sample.role || defaultRoleForProcessType(sample.type),
      workingSetBytes: bytes,
      privateBytes,
      cpuPercent:
        typeof sample.cpuPercent === 'number' && Number.isFinite(sample.cpuPercent)
          ? Math.round(sample.cpuPercent * 10) / 10
          : undefined
    })
  }

  processes.sort((a, b) => b.workingSetBytes - a.workingSetBytes)

  return {
    totalWorkingSetBytes: mainBytes + rendererBytes + gpuBytes + otherBytes,
    mainBytes,
    rendererBytes,
    gpuBytes,
    otherBytes,
    processCount: samples.length,
    processes
  }
}

/**
 * 多进程内存监控与分级主动回收管理器。
 * 作者：Xuesong Tang
 */
export class MemoryManager {
  private readonly deps: MemoryManagerDeps
  private policy: MemoryPolicy
  private monitorTimer: ReturnType<typeof setInterval> | null = null
  private backgroundTimer: ReturnType<typeof setTimeout> | null = null
  private activeRelease: {
    mode: MemoryReleaseMode
    target: MemoryReleaseTarget
    promise: Promise<MemoryReleaseResult>
  } | null = null
  private lastTrimAt: number | null = null
  private lastFreedBytes = 0
  private lastAutoTrimAt = 0
  private autoTrimCount = 0
  private readonly history: AppMemorySample[] = []

  constructor(deps: MemoryManagerDeps) {
    this.deps = deps
    this.policy = deps.initialPolicy ?? 'balanced'
  }

  getPolicyProfile(): MemoryPolicyProfile {
    return MEMORY_POLICY_PROFILES[this.policy] ?? MEMORY_POLICY_PROFILES.balanced
  }

  setPolicy(nextPolicy: MemoryPolicy): MemoryPolicy {
    const valid: MemoryPolicy =
      nextPolicy === 'eco' || nextPolicy === 'performance' ? nextPolicy : 'balanced'
    this.policy = valid
    const profile = this.getPolicyProfile()
    this.deps.onPolicyChanged?.(valid, profile)
    if (this.backgroundTimer) {
      // Re-arm pending background trim with new policy delay
      this.notifyWindowBackgrounded()
    }
    return valid
  }

  private getSystemMemory(): { totalBytes: number; freeBytes: number } {
    if (this.deps.getSystemMemory) {
      return this.deps.getSystemMemory()
    }
    // Without platform-aware available-memory metrics (e.g. Electron's process.getSystemMemoryInfo
    // which accounts for macOS purgeable/fileBacked & Linux MemAvailable), avoid misclassifying
    // macOS's intentionally small os.freemem() as critical pressure.
    return { totalBytes: 0, freeBytes: 0 }
  }

  getOsMemoryPressure(): OsMemoryPressure {
    const { totalBytes, freeBytes } = this.getSystemMemory()
    return detectOsMemoryPressure(totalBytes, freeBytes)
  }

  getWorkingSetBytes(): number {
    const total = this.deps.getAppMetrics().reduce(
      (bytes, sample) => bytes + processWorkingSetBytes(sample.workingSetSizeKb), 0
    )
    return total || this.deps.getProcessMemoryUsage().rss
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
    const samples = this.deps.getAppMetrics(true)
    const summary = summarizeProcessMetrics(samples)
    const mem = this.deps.getProcessMemoryUsage()
    const sys = this.getSystemMemory()
    const effective = computeEffectiveThresholds(this.policy, sys.totalBytes, sys.freeBytes)
    const shot = this.deps.getScreenshotMemoryStats()
    const sqlite = this.deps.getSqliteMemoryStats?.() ?? {
      dbCount: 0,
      pageCacheBytes: 0,
      walBytes: 0
    }
    const workers = this.deps.getWorkerMemoryStats?.() ?? {
      syncWorkerAlive: false,
      scriptWorkerAlive: false
    }
    const aux = this.deps.getAuxWindowStats?.() ?? {
      widgetAlive: false,
      warmCaptureAlive: false,
      alertAlive: false
    }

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

    const subsystems: MemorySubsystemsStats = {
      sqlite,
      workers,
      auxWindows: {
        ...aux,
        activePinCount: shot.activePinCount
      },
      screenshots: {
        historyCount: shot.historyCount,
        historyBytes: shot.historyBytes,
        pinBytes: shot.pinBytes ?? 0
      }
    }

    return {
      policy: this.policy,
      totalWorkingSetBytes,
      mainRssBytes,
      mainHeapUsedBytes: mem.heapUsed,
      mainHeapTotalBytes: mem.heapTotal,
      mainExternalBytes: mem.external,
      mainArrayBuffersBytes: mem.arrayBuffers,
      rendererBytes: summary.rendererBytes,
      gpuBytes: summary.gpuBytes,
      otherBytes: summary.otherBytes,
      osTotalBytes: sys.totalBytes,
      osFreeBytes: sys.freeBytes,
      osPressure: effective.osPressure,
      processCount: Math.max(1, summary.processCount),
      windowCount: this.deps.getWindowCount(),
      screenshotHistoryCount: shot.historyCount,
      screenshotHistoryBytes: shot.historyBytes + (shot.pinBytes ?? 0),
      activePinCount: shot.activePinCount,
      level: classifyMemoryLevel(totalWorkingSetBytes, effective.elevatedBytes, effective.highBytes),
      elevatedThresholdBytes: effective.elevatedBytes,
      highThresholdBytes: effective.highBytes,
      autoTrimThresholdBytes: effective.autoTrimBytes,
      lastTrimAt: this.lastTrimAt,
      lastFreedBytes: this.lastFreedBytes,
      autoTrimCount: this.autoTrimCount,
      processes: summary.processes,
      subsystems,
      history: this.history.slice()
    }
  }

  async release(
    mode: MemoryReleaseMode = 'deep',
    reason: 'manual' | 'idle' | 'pressure' | 'resume' | 'sleep' = 'manual',
    target: MemoryReleaseTarget = 'all'
  ): Promise<MemoryReleaseResult> {
    if (this.activeRelease) {
      const active = this.activeRelease
      const subsumesTarget = active.target === 'all' || active.target === target
      const subsumesMode = active.mode === 'deep' || mode === 'gentle'
      if (subsumesTarget && subsumesMode) {
        return active.promise
      }
      // Serialize incompatible concurrent release requests instead of dropping a deeper or different target
      await active.promise.catch(() => undefined)
      return this.release(mode, reason, target)
    }

    const run = (async (): Promise<MemoryReleaseResult> => {
      const profile = this.getPolicyProfile()
      const before = this.getStats(true)
      const actions: string[] = []
      const runAll = target === 'all'
      const cleanCaches = runAll || target === 'caches'

      // 1. Reclaim SQLite page caches & WAL checkpoint (PASSIVE on gentle, TRUNCATE on deep)
      if (cleanCaches || target === 'sqlite') {
        try {
          const shrunkDbs = await this.deps.reclaimDatabaseMemory(mode)
          if (shrunkDbs > 0) {
            actions.push(mode === 'deep' ? '回收 SQLite 页缓存并截断 WAL' : '回收 SQLite 页缓存')
          }
        } catch {
          // ignore busy DB during active write
        }
      }

      // 2. Destroy hidden idle auxiliary windows & idle background workers (sync / plugin script)
      if (runAll || target === 'workers') {
        try {
          if (this.deps.destroyIdleAuxWindows({ reason, mode, osPressure: before.osPressure })) {
            actions.push('销毁后台空闲辅助窗口进程')
          }
        } catch {
          // ignore
        }
        try {
          if (await this.deps.disposeIdleSyncWorker?.()) {
            actions.push('回收空闲同步与插件脚本线程')
          }
        } catch {
          // ignore
        }
      }

      // 3. Tiered renderer cache reclamation (JS LRU caches + Blink webFrame.clearCache)
      if (cleanCaches || target === 'renderer') {
        try {
          this.deps.notifyRendererTrim(mode)
          actions.push(
            mode === 'deep'
              ? '清空渲染器 JS 与 Blink 图像缓存'
              : '裁剪渲染器冷缓存并清理 Blink 缓存'
          )
        } catch {
          // ignore
        }
      }

      // 4. Trim screenshot history & unpinned clipboard image buffers (never closes active pins or pinned clipboard items)
      if (runAll || target === 'screenshots') {
        try {
          if (mode === 'deep' || target === 'screenshots') {
            const freedHist = this.deps.trimScreenshotHistory(0)
            if (freedHist > 0) {
              actions.push('清空截图历史图像缓存')
            }
          } else if (
            before.totalWorkingSetBytes >= before.highThresholdBytes ||
            before.subsystems.screenshots.historyBytes > profile.screenshotMaxBytes / 2
          ) {
            const freedHist = this.deps.trimScreenshotHistory(profile.screenshotSoftKeep)
            if (freedHist > 0) {
              actions.push(`精简截图历史缓存至最近 ${profile.screenshotSoftKeep} 张`)
            }
          }
        } catch {
          // ignore
        }
        try {
          const freedClip = this.deps.trimClipboardHistory?.(mode) ?? 0
          if (freedClip > 0) {
            actions.push(
              mode === 'deep' ? '释放剪贴板历史未固定大图缓存' : '精简剪贴板历史冷图像缓存'
            )
          }
        } catch {
          // ignore
        }
      }

      // 5. Clear Chromium HTTP / decoded resource caches (preserve V8 code caches)
      if (cleanCaches || target === 'chromium') {
        try {
          await this.deps.clearSessionCaches(mode === 'deep')
          actions.push('清理 Chromium 网络与资源缓存')
        } catch {
          // ignore
        }
      }

      // 6. Trigger V8 GC in main process when exposed
      if (runAll || target === 'workers' || target === 'screenshots' || target === 'sqlite') {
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
            actions.push('触发主进程 V8 GC')
          }
        } catch {
          // ignore
        }
      }

      // Give Chromium/V8 a brief settle window to return reclaimed pages before re-measuring
      await new Promise((r) => setTimeout(r, runAll && mode === 'deep' ? 160 : 120))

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
        target,
        reason,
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

    const entry = { mode, target, promise: run }
    this.activeRelease = entry
    try {
      return await run
    } finally {
      if (this.activeRelease === entry) {
        this.activeRelease = null
      }
    }
  }

  /**
   * Automatic adaptive pressure reclamation:
   * - Runs gentle trim once total working set exceeds adaptive autoTrim threshold
   * - Escalates to deep trim only when crossing critical runaway threshold
   */
  async checkPressureAndTrim(
    reason: 'pressure' | 'resume' = 'pressure'
  ): Promise<MemoryReleaseResult | null> {
    const profile = this.getPolicyProfile()
    const now = Date.now()
    if (now - this.lastAutoTrimAt < profile.autoTrimCooldownMs) return null

    const sys = this.getSystemMemory()
    const effective = computeEffectiveThresholds(this.policy, sys.totalBytes, sys.freeBytes)
    const totalWorkingSetBytes = this.getWorkingSetBytes()
    if (totalWorkingSetBytes < effective.autoTrimBytes) return null

    const escalatedMode: MemoryReleaseMode =
      totalWorkingSetBytes >= effective.criticalBytes ? 'deep' : 'gentle'
    return this.release(escalatedMode, reason, 'all')
  }

  /** Immediate gentle trim on system sleep / screen lock so idle laptops hold minimal RAM. */
  async notifySystemSleep(): Promise<MemoryReleaseResult | null> {
    this.cancelBackgroundTrim()
    const profile = this.getPolicyProfile()
    const now = Date.now()
    if (now - this.lastAutoTrimAt < Math.min(60_000, profile.autoTrimCooldownMs)) return null
    return this.release('gentle', 'sleep', 'all')
  }

  /** Schedule a gentle background trim after the main window is minimized or hidden to tray. */
  notifyWindowBackgrounded(): void {
    this.cancelBackgroundTrim()
    const profile = this.getPolicyProfile()
    this.backgroundTimer = setTimeout(() => {
      this.backgroundTimer = null
      const now = Date.now()
      if (now - this.lastAutoTrimAt < profile.autoTrimCooldownMs) return
      void this.release('gentle', 'idle', 'all').catch(() => undefined)
    }, profile.backgroundTrimDelayMs)
  }

  cancelBackgroundTrim(): void {
    if (this.backgroundTimer) {
      clearTimeout(this.backgroundTimer)
      this.backgroundTimer = null
    }
  }

  start(): void {
    if (this.monitorTimer) return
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
