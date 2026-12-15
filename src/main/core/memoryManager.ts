import type {
  AppMemoryLevel,
  AppMemoryProcessInfo,
  AppMemorySample,
  AppMemoryStats,
  MemoryPolicy,
  MemoryReleaseMode,
  MemoryReleaseObservationRecord,
  MemoryReleaseResult,
  MemoryReleaseTarget,
  MemorySubsystemsStats,
  MemoryTrimMeta,
  MemoryTrimWindowReceipt,
  OsMemoryPressure,
  PostTrimDbLatencySample,
  WorkingSetObservation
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

export interface MemoryActivitySnapshot {
  mainWindowVisible: boolean
  visibleStandalonePluginCount: number
  syncInProgress: boolean
  activeWorkbenchJobCount?: number
}

export interface MemoryReleaseOptions {
  hiddenWindowsOnly?: boolean
}

export interface MemoryManagerDeps {
  initialPolicy?: MemoryPolicy
  confirmResampleDelayMs?: number
  backgroundSyncDeferMs?: number
  postObservation1sMs?: number
  postObservation5sMs?: number
  getAppMetrics: (includeProcessDetails?: boolean) => ProcessMetricSample[]
  getProcessMemoryUsage: () => NodeJS.MemoryUsage
  getSystemMemory?: () => { totalBytes: number; freeBytes: number }
  getWindowCount: () => number
  getActivityState?: () => MemoryActivitySnapshot
  getScreenshotMemoryStats: () => {
    historyCount: number
    historyBytes: number
    historyDiskBytes?: number
    pinBytes?: number
    activePinCount: number
  }
  getClipboardMemoryStats?: () => {
    itemCount: number
    imageCount: number
    inMemoryBytes: number
    diskBlobCount: number
    diskBlobBytes: number
  }
  getOcrDiskBytes?: () => number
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
  clearSessionCaches: (clearHttpCache: boolean) => Promise<void>
  clearFolderSearchCache?: () => Promise<number> | number
  destroyIdleAuxWindows: (release: {
    reason: MemoryReleaseResult['reason']
    mode: MemoryReleaseMode
    osPressure: OsMemoryPressure
  }) => boolean
  disposeIdleSyncWorker?: () => Promise<boolean> | boolean
  triggerMainGc?: () => boolean
  trimScreenshotHistory: (mode: MemoryReleaseMode) => number
  trimPluginRuntimes?: (mode: MemoryReleaseMode) => number
  trimClipboardHistory?: (mode: MemoryReleaseMode) => number
  notifyRendererTrim: (mode: MemoryReleaseMode) => void
  dispatchRendererTrim?: (
    mode: MemoryReleaseMode,
    meta: MemoryTrimMeta
  ) => Promise<MemoryTrimWindowReceipt[] | void> | MemoryTrimWindowReceipt[] | void
  onPolicyChanged?: (policy: MemoryPolicy, profile: MemoryPolicyProfile) => void
  onAutoTrimmed?: (result: MemoryReleaseResult) => void
}

const MONITOR_INTERVAL_MS = 45_000
const DEFAULT_CONFIRM_RESAMPLE_DELAY_MS = 3_000
const DEFAULT_BACKGROUND_SYNC_DEFER_MS = 15_000
const DEFAULT_POST_OBSERVATION_1S_MS = 1_000
const DEFAULT_POST_OBSERVATION_5S_MS = 5_000
const POLICY_RESAMPLE_DELAY_MS = 50
const MAX_HISTORY_POINTS = 24
const MAX_RELEASE_OBSERVATIONS = 24
const WORKING_SET_SHARED_PAGES_NOTE =
  '各进程工作集求和，共享页可能重复计入；正值表示上升，负值表示下降。'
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
  private policyResampleTimer: ReturnType<typeof setTimeout> | null = null
  private activeRelease: {
    mode: MemoryReleaseMode
    target: MemoryReleaseTarget
    hiddenWindowsOnly: boolean
    promise: Promise<MemoryReleaseResult>
  } | null = null
  private pendingConfirm: {
    timer: ReturnType<typeof setTimeout>
    promise: Promise<MemoryReleaseResult | null>
    resolve: (result: MemoryReleaseResult | null) => void
    reason: 'pressure' | 'resume'
  } | null = null
  private pressureEpisodeLevel: 'none' | 'gentle' | 'deep' = 'none'
  private consecutiveRecoverySamples = 0
  private lastTrimAt: number | null = null
  private lastFreedBytes = 0
  private lastAutoTrimAt = 0
  private lastGentleAutoTrimAt = 0
  private lastDeepAutoTrimAt = 0
  private autoTrimCount = 0
  private releaseSeq = 0
  private readonly history: AppMemorySample[] = []
  private readonly releaseObservations: MemoryReleaseObservationRecord[] = []
  private readonly observationTimers = new Set<ReturnType<typeof setTimeout>>()
  private pendingPostTrimDbSample: PostTrimDbLatencySample | null = null
  private readonly postTrimDbLatencies: PostTrimDbLatencySample[] = []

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
    this.cancelPendingConfirm()
    this.pressureEpisodeLevel = 'none'
    this.consecutiveRecoverySamples = 0
    const profile = this.getPolicyProfile()
    this.deps.onPolicyChanged?.(valid, profile)
    if (this.backgroundTimer) {
      // Re-arm pending background trim with new policy delay
      this.notifyWindowBackgrounded()
    }
    // Re-sample asynchronously after policy change when monitoring is active
    if (this.monitorTimer) {
      this.cancelPolicyResample()
      this.policyResampleTimer = setTimeout(() => {
        this.policyResampleTimer = null
        void this.checkPressureAndTrim('pressure').catch(() => undefined)
      }, POLICY_RESAMPLE_DELAY_MS)
    }
    return valid
  }

  getPressureEpisodeState(): {
    highestExecutedLevel: 'none' | 'gentle' | 'deep'
    consecutiveRecoverySamples: number
    hasPendingConfirm: boolean
    hasPendingBackgroundTrim: boolean
    lastGentleAutoTrimAt: number
    lastDeepAutoTrimAt: number
  } {
    return {
      highestExecutedLevel: this.pressureEpisodeLevel,
      consecutiveRecoverySamples: this.consecutiveRecoverySamples,
      hasPendingConfirm: this.pendingConfirm !== null,
      hasPendingBackgroundTrim: this.backgroundTimer !== null,
      lastGentleAutoTrimAt: this.lastGentleAutoTrimAt,
      lastDeepAutoTrimAt: this.lastDeepAutoTrimAt
    }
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

  recordPostTrimDbLatency(kind: 'save' | 'search', durationMs: number): void {
    const sample = this.pendingPostTrimDbSample
    if (!sample || !Number.isFinite(durationMs) || durationMs < 0) return
    const rounded = Math.round(durationMs * 100) / 100
    if (kind === 'save' && sample.nextSaveMs === null) {
      sample.nextSaveMs = rounded
    } else if (kind === 'search' && sample.nextSearchMs === null) {
      sample.nextSearchMs = rounded
    }
    if (sample.nextSaveMs !== null && sample.nextSearchMs !== null) {
      this.pendingPostTrimDbSample = null
    }
  }

  getPostTrimDbLatencies(): PostTrimDbLatencySample[] {
    return this.postTrimDbLatencies.map((s) => ({ ...s }))
  }

  getReleaseObservations(): MemoryReleaseObservationRecord[] {
    return this.releaseObservations.map((obs) => ({
      ...obs,
      actionsExecuted: obs.actionsExecuted.slice(),
      cacheEviction: {
        ...obs.cacheEviction,
        receipts: obs.cacheEviction.receipts.map((r) => ({ ...r }))
      },
      diskBlobs: { ...obs.diskBlobs },
      workingSet: {
        note: obs.workingSet.note,
        before: { ...obs.workingSet.before },
        after1s: obs.workingSet.after1s ? { ...obs.workingSet.after1s } : null,
        after5s: obs.workingSet.after5s ? { ...obs.workingSet.after5s } : null
      }
    }))
  }

  private captureWorkingSetObservation(
    phase: WorkingSetObservation['phase'],
    baselineTotalBytes?: number
  ): WorkingSetObservation {
    const summary = summarizeProcessMetrics(this.deps.getAppMetrics())
    const mem = this.deps.getProcessMemoryUsage()
    const totalWorkingSetBytes =
      summary.totalWorkingSetBytes > 0 ? summary.totalWorkingSetBytes : mem.rss
    const mainBytes = summary.mainBytes > 0 ? summary.mainBytes : mem.rss
    return {
      phase,
      at: Date.now(),
      totalWorkingSetBytes,
      mainBytes,
      rendererBytes: summary.rendererBytes,
      gpuBytes: summary.gpuBytes,
      windowCount: this.deps.getWindowCount(),
      deltaTotalBytes:
        typeof baselineTotalBytes === 'number'
          ? totalWorkingSetBytes - baselineTotalBytes
          : 0
    }
  }

  private scheduleDelayedWorkingSetObservation(
    record: MemoryReleaseObservationRecord,
    slot: 'after1s' | 'after5s',
    delayMs: number
  ): void {
    const phase: WorkingSetObservation['phase'] = slot === 'after1s' ? 'after_1s' : 'after_5s'
    const timer = setTimeout(() => {
      this.observationTimers.delete(timer)
      try {
        record.workingSet[slot] = this.captureWorkingSetObservation(
          phase,
          record.workingSet.before.totalWorkingSetBytes
        )
      } catch {
        // ignore metrics error during shutdown
      }
    }, Math.max(0, delayMs))
    timer.unref?.()
    this.observationTimers.add(timer)
  }

  private beginPostTrimDbObservation(
    mode: MemoryReleaseMode,
    reason: MemoryReleaseResult['reason']
  ): void {
    const sample: PostTrimDbLatencySample = {
      trimAt: Date.now(),
      mode,
      reason,
      nextSaveMs: null,
      nextSearchMs: null
    }
    this.pendingPostTrimDbSample = sample
    this.postTrimDbLatencies.push(sample)
    if (this.postTrimDbLatencies.length > 16) {
      this.postTrimDbLatencies.splice(0, this.postTrimDbLatencies.length - 16)
    }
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
        historyDiskBytes: shot.historyDiskBytes ?? 0,
        pinBytes: shot.pinBytes ?? 0
      },
      ...(this.deps.getClipboardMemoryStats
        ? { clipboard: this.deps.getClipboardMemoryStats() }
        : {})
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
    target: MemoryReleaseTarget = 'all',
    options?: MemoryReleaseOptions
  ): Promise<MemoryReleaseResult> {
    const hiddenWindowsOnly = Boolean(options?.hiddenWindowsOnly)
    if (this.activeRelease) {
      const active = this.activeRelease
      const subsumesTarget = active.target === 'all' || active.target === target
      const subsumesMode = active.mode === 'deep' || mode === 'gentle'
      const subsumesScope = !active.hiddenWindowsOnly || hiddenWindowsOnly
      if (subsumesTarget && subsumesMode && subsumesScope) {
        return active.promise
      }
      // Serialize incompatible concurrent release requests instead of dropping a deeper or different target
      await active.promise.catch(() => undefined)
      return this.release(mode, reason, target, options)
    }

    const run = (async (): Promise<MemoryReleaseResult> => {
      const requestId = `trim-${Date.now().toString(36)}-${++this.releaseSeq}`
      const startedAt = Date.now()
      const before = this.getStats(true)
      const beforeWsObs: WorkingSetObservation = {
        phase: 'before',
        at: startedAt,
        totalWorkingSetBytes: before.totalWorkingSetBytes,
        mainBytes: before.mainRssBytes,
        rendererBytes: before.rendererBytes,
        gpuBytes: before.gpuBytes,
        windowCount: before.windowCount,
        deltaTotalBytes: 0
      }
      const actions: string[] = []
      let receipts: MemoryTrimWindowReceipt[] = []
      let mainReloadableBytesEvicted = 0
      let folderSearchScopesEvicted = 0
      const runAll = target === 'all'
      const cleanCaches = runAll || target === 'caches'

      // 1. Reclaim SQLite page caches & WAL checkpoint (PASSIVE on gentle, TRUNCATE on deep)
      if (cleanCaches || target === 'sqlite') {
        try {
          const shrunkDbs = await this.deps.reclaimDatabaseMemory(mode)
          if (shrunkDbs > 0) {
            this.beginPostTrimDbObservation(mode, reason)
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

      // 3. Tiered renderer cache reclamation (JS LRU caches; Blink image cache cleared only on deep or hidden windows)
      if (cleanCaches || target === 'renderer') {
        try {
          if (this.deps.dispatchRendererTrim) {
            const collected = await this.deps.dispatchRendererTrim(mode, {
              requestId,
              reason,
              hiddenWindowsOnly
            })
            if (Array.isArray(collected)) {
              receipts = collected
            }
          } else {
            this.deps.notifyRendererTrim(mode)
          }
          actions.push(
            hiddenWindowsOnly
              ? '裁剪后台隐藏窗口冷缓存（保护可见插件）'
              : mode === 'deep'
                ? '清理渲染器可重建缓存与隐藏窗口图像缓存'
                : '裁剪渲染器过期与超预算冷缓存'
          )
        } catch {
          // ignore
        }
      }

      // 4. Evict reloadable in-memory image buffers only (NEVER deletes screenshot or clipboard history items or disk blobs)
      if (runAll || target === 'screenshots') {
        try {
          const freedHist = this.deps.trimScreenshotHistory(mode)
          if (freedHist > 0) {
            mainReloadableBytesEvicted += freedHist
            actions.push('驱逐截图历史可重载内存缓存')
          }
        } catch {
          // ignore
        }
        try {
          const freedClip = this.deps.trimClipboardHistory?.(mode) ?? 0
          if (freedClip > 0) {
            mainReloadableBytesEvicted += freedClip
            actions.push(
              mode === 'deep' ? '驱逐剪贴板历史可重载图像缓存' : '精简剪贴板历史冷图像缓存'
            )
          }
        } catch {
          // ignore
        }
      }

      // 5. Reclaim directory search cache separately; leave defaultSession HTTP cache for explicit user cleanup
      if (cleanCaches) {
        const released = this.deps.trimPluginRuntimes?.(mode) ?? 0
        if (released) {
          mainReloadableBytesEvicted += released
          actions.push('释放插件可重建缓存')
        }
      }
      if (cleanCaches || target === 'chromium') {
        const clearHttpCache = mode === 'deep' && reason === 'manual'
        try {
          if (this.deps.clearFolderSearchCache) {
            const evictedScopes = await this.deps.clearFolderSearchCache()
            if (evictedScopes > 0) {
              folderSearchScopesEvicted = evictedScopes
              actions.push(`回收目录搜索缓存（${evictedScopes} 项）`)
            }
          }
          if (clearHttpCache || !this.deps.clearFolderSearchCache) {
            await this.deps.clearSessionCaches(clearHttpCache)
            if (clearHttpCache) {
              actions.push('清理 Chromium 默认会话网络缓存')
            }
          }
        } catch {
          // ignore
        }
      }

      // 6. Trigger V8 GC in main process ONLY on deep release after countable caches have been reclaimed
      if (mode === 'deep' && (runAll || target === 'workers' || target === 'screenshots' || target === 'sqlite')) {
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
      const finishedAt = Date.now()
      const freedBytes = Math.max(0, before.totalWorkingSetBytes - after.totalWorkingSetBytes)
      const workingSetDeltaBytes = after.totalWorkingSetBytes - before.totalWorkingSetBytes
      this.lastTrimAt = finishedAt
      this.lastFreedBytes = freedBytes
      if (reason !== 'manual') {
        this.lastAutoTrimAt = this.lastTrimAt
        this.autoTrimCount += 1
        if (reason === 'pressure' || reason === 'resume') {
          this.consecutiveRecoverySamples = 0
          if (mode === 'deep') {
            this.pressureEpisodeLevel = 'deep'
            this.lastDeepAutoTrimAt = this.lastTrimAt
          } else {
            if (this.pressureEpisodeLevel === 'none') {
              this.pressureEpisodeLevel = 'gentle'
            }
            this.lastGentleAutoTrimAt = this.lastTrimAt
          }
        }
      }

      const rendererEntriesEvicted = receipts.reduce((sum, r) => sum + r.evictedEntries, 0)
      const rendererApproxBytesEvicted = receipts.reduce((sum, r) => sum + r.evictedApproxBytes, 0)
      const observation: MemoryReleaseObservationRecord = {
        requestId,
        startedAt,
        finishedAt,
        durationMs: Math.max(0, finishedAt - startedAt),
        mode,
        target,
        reason,
        actionsExecuted: actions.slice(),
        cacheEviction: {
          rendererEntriesEvicted,
          rendererApproxBytesEvicted,
          mainReloadableBytesEvicted,
          folderSearchScopesEvicted,
          receipts
        },
        diskBlobs: {
          screenshotDiskBytes: after.subsystems.screenshots.historyDiskBytes ?? 0,
          clipboardDiskBytes: after.subsystems.clipboard?.diskBlobBytes ?? 0,
          ocrDiskBytes: this.deps.getOcrDiskBytes?.() ?? 0
        },
        workingSet: {
          note: WORKING_SET_SHARED_PAGES_NOTE,
          before: beforeWsObs,
          after1s: null,
          after5s: null
        }
      }
      this.releaseObservations.push(observation)
      if (this.releaseObservations.length > MAX_RELEASE_OBSERVATIONS) {
        this.releaseObservations.splice(0, this.releaseObservations.length - MAX_RELEASE_OBSERVATIONS)
      }
      this.scheduleDelayedWorkingSetObservation(
        observation,
        'after1s',
        this.deps.postObservation1sMs ?? DEFAULT_POST_OBSERVATION_1S_MS
      )
      this.scheduleDelayedWorkingSetObservation(
        observation,
        'after5s',
        this.deps.postObservation5sMs ?? DEFAULT_POST_OBSERVATION_5S_MS
      )

      const result: MemoryReleaseResult = {
        requestId,
        mode,
        target,
        reason,
        beforeBytes: before.totalWorkingSetBytes,
        afterBytes: after.totalWorkingSetBytes,
        freedBytes,
        workingSetDeltaBytes,
        actions,
        observation,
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

    const entry = { mode, target, hiddenWindowsOnly, promise: run }
    this.activeRelease = entry
    try {
      return await run
    } finally {
      if (this.activeRelease === entry) {
        this.activeRelease = null
      }
    }
  }

  private cancelPendingConfirm(): void {
    if (!this.pendingConfirm) return
    const pending = this.pendingConfirm
    this.pendingConfirm = null
    clearTimeout(pending.timer)
    pending.resolve(null)
  }

  private cancelPolicyResample(): void {
    if (this.policyResampleTimer) {
      clearTimeout(this.policyResampleTimer)
      this.policyResampleTimer = null
    }
  }

  private observeLightPressure(): {
    effective: ReturnType<typeof computeEffectiveThresholds>
    totalWorkingSetBytes: number
    aboveAuto: boolean
    aboveDeep: boolean
    isCriticalOs: boolean
  } {
    const sys = this.getSystemMemory()
    const effective = computeEffectiveThresholds(this.policy, sys.totalBytes, sys.freeBytes)
    const totalWorkingSetBytes = this.getWorkingSetBytes()
    return {
      effective,
      totalWorkingSetBytes,
      aboveAuto: totalWorkingSetBytes >= effective.autoTrimBytes,
      aboveDeep: totalWorkingSetBytes >= effective.criticalBytes,
      isCriticalOs: effective.osPressure === 'critical'
    }
  }

  private recordHealthyObservation(isCriticalOs: boolean): void {
    if (isCriticalOs) {
      this.consecutiveRecoverySamples = 0
      return
    }
    if (this.pressureEpisodeLevel !== 'none') {
      this.consecutiveRecoverySamples += 1
      if (this.consecutiveRecoverySamples >= 2) {
        this.pressureEpisodeLevel = 'none'
        this.consecutiveRecoverySamples = 0
      }
    }
  }

  /**
   * Automatic adaptive pressure reclamation:
   * - Observes latest OS pressure & working set BEFORE evaluating cooldowns
   * - Filters single-shot spikes via a lightweight ~3s resample (OS pressure + working set only)
   * - Escalates to deep trim on sustained critical threshold crossing or immediate critical OS pressure,
   *   bypassing ordinary gentle cooldown when escalating
   * - Coalesces duplicate pressure notifications within the same episode and resets after 2 healthy samples
   */
  async checkPressureAndTrim(
    reason: 'pressure' | 'resume' = 'pressure'
  ): Promise<MemoryReleaseResult | null> {
    if (reason === 'resume') {
      this.cancelPendingConfirm()
      this.pressureEpisodeLevel = 'none'
      this.consecutiveRecoverySamples = 0
    }

    const profile = this.getPolicyProfile()
    const now = Date.now()
    const obs = this.observeLightPressure()

    if (!obs.aboveAuto) {
      this.cancelPendingConfirm()
      this.recordHealthyObservation(obs.isCriticalOs)
      return null
    }

    this.consecutiveRecoverySamples = 0
    const immediateSevere = obs.isCriticalOs && obs.aboveAuto

    // Immediate handling when OS is already under critical memory pressure and app exceeds auto threshold
    if (immediateSevere) {
      const canRunDeep =
        this.pressureEpisodeLevel !== 'deep' ||
        now - this.lastDeepAutoTrimAt >= profile.autoTrimCooldownMs
      if (!canRunDeep) {
        return null
      }
      const pending = this.pendingConfirm
      if (pending) {
        this.pendingConfirm = null
        clearTimeout(pending.timer)
      }
      const result = await this.release('deep', reason, 'all')
      pending?.resolve(result)
      return result
    }

    // Check whether an action would even be permitted before scheduling the 3s confirm resample
    const canEscalateToDeep =
      obs.aboveDeep &&
      (this.pressureEpisodeLevel !== 'deep' ||
        now - this.lastDeepAutoTrimAt >= profile.autoTrimCooldownMs)
    const canRunGentle =
      !obs.aboveDeep &&
      now - this.lastAutoTrimAt >= profile.autoTrimCooldownMs

    if (!canEscalateToDeep && !canRunGentle) {
      return null
    }

    // Coalesce repeated notifications while a lightweight confirmation resample is already pending
    if (this.pendingConfirm) {
      return this.pendingConfirm.promise
    }

    const delayMs = Math.max(0, this.deps.confirmResampleDelayMs ?? DEFAULT_CONFIRM_RESAMPLE_DELAY_MS)
    let resolveConfirm!: (result: MemoryReleaseResult | null) => void
    const promise = new Promise<MemoryReleaseResult | null>((resolve) => {
      resolveConfirm = resolve
    })

    const timer = setTimeout(() => {
      if (this.pendingConfirm?.timer !== timer) return
      this.pendingConfirm = null

      const currentProfile = this.getPolicyProfile()
      const resampledAt = Date.now()
      const resampled = this.observeLightPressure()

      if (!resampled.aboveAuto) {
        this.recordHealthyObservation(resampled.isCriticalOs)
        resolveConfirm(null)
        return
      }

      this.consecutiveRecoverySamples = 0
      const targetMode: MemoryReleaseMode =
        resampled.aboveDeep || resampled.isCriticalOs ? 'deep' : 'gentle'

      if (targetMode === 'deep') {
        const allowDeep =
          this.pressureEpisodeLevel !== 'deep' ||
          resampledAt - this.lastDeepAutoTrimAt >= currentProfile.autoTrimCooldownMs
        if (!allowDeep) {
          resolveConfirm(null)
          return
        }
      } else {
        const allowGentle = resampledAt - this.lastAutoTrimAt >= currentProfile.autoTrimCooldownMs
        if (!allowGentle) {
          resolveConfirm(null)
          return
        }
      }

      void this.release(targetMode, reason, 'all')
        .then(resolveConfirm)
        .catch(() => resolveConfirm(null))
    }, delayMs)

    this.pendingConfirm = { timer, promise, resolve: resolveConfirm, reason }
    return promise
  }

  /** Immediate gentle trim on system sleep / screen lock so idle laptops hold minimal RAM. */
  async notifySystemSleep(): Promise<MemoryReleaseResult | null> {
    this.cancelBackgroundTrim()
    this.cancelPendingConfirm()
    const profile = this.getPolicyProfile()
    const now = Date.now()
    if (now - this.lastAutoTrimAt < Math.min(60_000, profile.autoTrimCooldownMs)) return null
    return this.release('gentle', 'sleep', 'all')
  }

  /** Schedule a gentle background trim after the main window is minimized or hidden to tray. */
  notifyWindowBackgrounded(): void {
    this.cancelBackgroundTrim()
    const profile = this.getPolicyProfile()
    this.scheduleBackgroundCheck(profile.backgroundTrimDelayMs)
  }

  private scheduleBackgroundCheck(delayMs: number): void {
    this.cancelBackgroundTrim()
    this.backgroundTimer = setTimeout(() => {
      this.backgroundTimer = null
      const profile = this.getPolicyProfile()
      const activity = this.deps.getActivityState?.()
      if (activity?.mainWindowVisible) {
        // User returned to main window before delay elapsed -> cancel background trim
        return
      }
      if (activity?.syncInProgress) {
        // Defer background trim while Git/SQLite sync is actively running
        const deferMs = Math.max(
          1_000,
          Math.min(
            this.deps.backgroundSyncDeferMs ?? DEFAULT_BACKGROUND_SYNC_DEFER_MS,
            profile.backgroundTrimDelayMs
          )
        )
        this.scheduleBackgroundCheck(deferMs)
        return
      }
      const now = Date.now()
      if (now - this.lastAutoTrimAt < profile.autoTrimCooldownMs) return
      const hiddenWindowsOnly = Boolean(activity && activity.visibleStandalonePluginCount > 0)
      void this.release('gentle', 'idle', 'all', { hiddenWindowsOnly }).catch(() => undefined)
    }, delayMs)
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
    this.cancelPendingConfirm()
    this.cancelPolicyResample()
    for (const timer of this.observationTimers) {
      clearTimeout(timer)
    }
    this.observationTimers.clear()
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer)
      this.monitorTimer = null
    }
  }
}
