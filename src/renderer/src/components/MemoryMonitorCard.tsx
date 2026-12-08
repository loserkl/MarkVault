import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Cpu, RefreshCw, Sparkles, Zap } from 'lucide-react'
import type {
  AppMemoryStats,
  MemoryPolicy,
  MemoryReleaseMode,
  MemoryReleaseResult,
  MemoryReleaseTarget,
  RendererBlinkResourceUsage,
  RendererCacheBreakdownItem
} from '@shared/types'
import { formatBytes, formatRelativeTime } from '../utils/format'
import { getRendererCacheBreakdown } from '../utils/cacheRegistry'
import { useVisibilityInterval } from '../hooks/useVisibilityInterval'
import { Button, IconButton, SegmentedControl } from '../ui'

interface MemoryMonitorCardProps {
  /** Compact mode renders inside the bottom-bar Popover; full mode renders inside Settings -> Storage */
  compact?: boolean
  /** Enable lightweight live polling while panel is visible */
  livePolling?: boolean
  /** Optional external stats snapshot for immediate paint */
  initialStats?: AppMemoryStats | null
  onStatsChange?: (stats: AppMemoryStats) => void
  onReleased?: (res: MemoryReleaseResult) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
  onOpenStorageSettings?: () => void
}

interface MemorySegment {
  id: string
  label: string
  bytes: number
  dotClass: string
  barClass: string
}

const POLICY_OPTIONS: Array<{ value: MemoryPolicy; label: string }> = [
  { value: 'eco', label: '省内存' },
  { value: 'balanced', label: '均衡' },
  { value: 'performance', label: '性能' }
]

const POLICY_HINTS: Record<MemoryPolicy, string> = {
  eco: '后台 25 秒自动整理 · 较低回收阈值 · 精简缓存预算',
  balanced: '后台 1 分钟自动整理 · 自适应系统余量 · 兼顾流畅与省内存',
  performance: '后台 3 分钟整理 · 保留更大编辑器与图表缓存'
}

function formatMb(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024)
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

function formatGb(bytes: number): string {
  const gb = Math.max(0, bytes) / (1024 * 1024 * 1024)
  return gb >= 10 ? `${gb.toFixed(1)} GB` : `${gb.toFixed(2)} GB`
}

function readRendererTelemetry(): {
  blink: RendererBlinkResourceUsage
  jsCaches: RendererCacheBreakdownItem[]
} {
  const blink = window.api.getRendererMemoryInfo?.() ?? {
    imagesBytes: 0,
    scriptsBytes: 0,
    cssBytes: 0,
    fontsBytes: 0,
    otherBytes: 0,
    totalBytes: 0
  }
  return {
    blink,
    jsCaches: getRendererCacheBreakdown()
  }
}

export const MemoryMonitorCard: React.FC<MemoryMonitorCardProps> = ({
  compact = false,
  livePolling = true,
  initialStats = null,
  onStatsChange,
  onReleased,
  onToast,
  onOpenStorageSettings
}) => {
  const [stats, setStats] = useState<AppMemoryStats | null>(initialStats)
  const [rendererTelemetry, setRendererTelemetry] = useState(() => readRendererTelemetry())
  const [releasingTarget, setReleasingTarget] = useState<string | null>(null)
  const [switchingPolicy, setSwitchingPolicy] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(!compact)
  const fetching = useRef(false)
  const releasingRef = useRef(false)
  const mutationSeqRef = useRef(0)
  const [lastReleaseBanner, setLastReleaseBanner] = useState<{
    freedBytes: number
    actions: string[]
  } | null>(null)
  const gradientId = useId()

  useEffect(() => {
    if (initialStats) setStats(initialStats)
  }, [initialStats])

  const refresh = useCallback(async () => {
    if (fetching.current || releasingRef.current) return
    const startSeq = mutationSeqRef.current
    fetching.current = true
    try {
      const next = await window.api.getMemoryStats()
      if (releasingRef.current || mutationSeqRef.current !== startSeq) return
      setStats(next)
      setRendererTelemetry(readRendererTelemetry())
      onStatsChange?.(next)
    } catch {
      // ignore transient IPC error
    } finally {
      fetching.current = false
    }
  }, [onStatsChange])

  useEffect(() => {
    if (livePolling && !document.hidden) {
      void refresh()
    }
  }, [livePolling, refresh])

  useVisibilityInterval(() => {
    void refresh()
  }, livePolling ? 5000 : null)

  const handleRelease = useCallback(
    async (mode: MemoryReleaseMode = 'deep', target: MemoryReleaseTarget = 'all') => {
      if (releasingRef.current) return
      mutationSeqRef.current += 1
      releasingRef.current = true
      setReleasingTarget(`${mode}:${target}`)
      try {
        const res = await window.api.releaseMemory(mode, target)
        setStats(res.stats)
        setRendererTelemetry(readRendererTelemetry())
        onStatsChange?.(res.stats)
        setLastReleaseBanner({ freedBytes: res.freedBytes, actions: res.actions })
        onReleased?.(res)
        const targetLabel =
          target === 'sqlite'
            ? 'SQLite 缓存回收'
            : target === 'renderer'
              ? '渲染缓存整理'
              : target === 'screenshots'
                ? '截图历史清空'
                : target === 'workers'
                  ? '空闲进程回收'
                  : target === 'chromium'
                    ? 'Chromium 资源清理'
                    : mode === 'gentle'
                      ? '轻度内存整理'
                      : '深度内存释放'
        const msg =
          res.freedBytes > 512 * 1024
            ? `${targetLabel}完成：已释放 ${formatMb(res.freedBytes)}（当前 ${formatMb(res.afterBytes)}）`
            : `${targetLabel}完成（当前 ${formatMb(res.afterBytes)}）`
        onToast?.(msg, 'success')
      } catch (err) {
        onToast?.(`释放内存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      } finally {
        releasingRef.current = false
        setReleasingTarget(null)
      }
    },
    [onReleased, onStatsChange, onToast]
  )

  const handlePolicyChange = useCallback(
    async (nextPolicy: MemoryPolicy) => {
      if (switchingPolicy || releasingRef.current || stats?.policy === nextPolicy) return
      mutationSeqRef.current += 1
      setSwitchingPolicy(true)
      try {
        const updated = await window.api.setMemoryPolicy(nextPolicy)
        setStats(updated)
        onStatsChange?.(updated)
        const name = POLICY_OPTIONS.find((o) => o.value === nextPolicy)?.label ?? nextPolicy
        onToast?.(`已切换内存策略为「${name}」`, 'success')
      } catch (err) {
        onToast?.(`切换内存策略失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      } finally {
        setSwitchingPolicy(false)
      }
    },
    [onStatsChange, onToast, stats?.policy, switchingPolicy]
  )

  const segments = useMemo<MemorySegment[]>(() => {
    if (!stats) return []
    const other = Math.max(
      0,
      stats.otherBytes +
        Math.max(
          0,
          stats.totalWorkingSetBytes -
            stats.mainRssBytes -
            stats.rendererBytes -
            stats.gpuBytes -
            stats.otherBytes
        )
    )
    return [
      {
        id: 'renderer',
        label: '界面与编辑器',
        bytes: stats.rendererBytes,
        dotClass: 'bg-accent',
        barClass: 'bg-accent'
      },
      {
        id: 'main',
        label: '主进程与数据库',
        bytes: stats.mainRssBytes,
        dotClass: 'bg-success',
        barClass: 'bg-success'
      },
      {
        id: 'gpu',
        label: '图形 GPU',
        bytes: stats.gpuBytes,
        dotClass: 'bg-warning',
        barClass: 'bg-warning'
      },
      {
        id: 'other',
        label: '其他进程',
        bytes: other,
        dotClass: 'bg-tertiary',
        barClass: 'bg-tertiary/50'
      }
    ].filter((seg) => seg.bytes > 0 || seg.id === 'renderer' || seg.id === 'main')
  }, [stats])

  // Build responsive SVG sparkline geometry
  const chart = useMemo(() => {
    const raw = stats?.history ?? []
    const points =
      raw.length >= 2
        ? raw
        : stats
          ? [
              {
                at: Date.now() - 3000,
                totalBytes: stats.totalWorkingSetBytes,
                mainBytes: stats.mainRssBytes,
                rendererBytes: stats.rendererBytes,
                gpuBytes: stats.gpuBytes
              },
              {
                at: Date.now(),
                totalBytes: stats.totalWorkingSetBytes,
                mainBytes: stats.mainRssBytes,
                rendererBytes: stats.rendererBytes,
                gpuBytes: stats.gpuBytes
              }
            ]
          : []
    if (points.length < 2 || !stats) return null

    const W = 320
    const H = compact ? 60 : 84
    const padX = 4
    const padTop = 8
    const padBottom = 6
    const innerW = W - padX * 2
    const innerH = H - padTop - padBottom

    const vals = points.map((p) => p.totalBytes)
    const minVal = Math.min(...vals)
    const maxVal = Math.max(...vals)
    const ceiling = Math.max(
      maxVal * 1.15,
      stats.elevatedThresholdBytes * 0.72,
      minVal + 64 * 1024 * 1024
    )
    const floor = Math.max(0, Math.min(minVal * 0.78, ceiling * 0.35))
    const span = Math.max(1, ceiling - floor)

    const coords = points.map((p, i) => {
      const x = padX + (i / (points.length - 1)) * innerW
      const ratio = Math.max(0, Math.min(1, (p.totalBytes - floor) / span))
      const y = padTop + innerH - ratio * innerH
      return { x, y, bytes: p.totalBytes }
    })

    const linePath = coords
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(' ')
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(H - padBottom).toFixed(1)} L${coords[0].x.toFixed(1)},${(H - padBottom).toFixed(1)} Z`

    const autoTrimRatio = (stats.autoTrimThresholdBytes - floor) / span
    const thresholdY =
      autoTrimRatio >= 0.04 && autoTrimRatio <= 0.96
        ? padTop + innerH - autoTrimRatio * innerH
        : null

    return {
      W,
      H,
      linePath,
      areaPath,
      lastPoint: coords[coords.length - 1],
      thresholdY,
      minBytes: minVal,
      peakBytes: maxVal
    }
  }, [compact, stats])

  const levelTone =
    stats?.level === 'high'
      ? {
          badge: 'bg-danger-soft text-danger',
          chartText: 'text-danger',
          dot: 'bg-danger',
          label: '较高'
        }
      : stats?.level === 'elevated'
        ? {
            badge: 'bg-warning-soft text-warning',
            chartText: 'text-warning',
            dot: 'bg-warning',
            label: '偏高'
          }
        : {
            badge: 'bg-success-soft text-success',
            chartText: 'text-accent',
            dot: 'bg-success',
            label: '正常'
          }

  const totalForRatio = Math.max(
    1,
    segments.reduce((acc, s) => acc + s.bytes, 0)
  )

  const jsCacheTotalBytes = rendererTelemetry.jsCaches.reduce((acc, c) => acc + c.approxBytes, 0)
  const jsCacheTotalEntries = rendererTelemetry.jsCaches.reduce((acc, c) => acc + c.entries, 0)
  const activePolicy: MemoryPolicy = stats?.policy ?? 'balanced'
  const isBusy = releasingTarget !== null

  const activeWorkerLabels: string[] = []
  if (stats?.subsystems.workers.syncWorkerAlive) activeWorkerLabels.push('同步线程')
  if (stats?.subsystems.workers.scriptWorkerAlive) activeWorkerLabels.push('脚本沙箱')
  if (stats?.subsystems.auxWindows.widgetAlive) activeWorkerLabels.push('小工具窗口')
  if (stats?.subsystems.auxWindows.warmCaptureAlive) activeWorkerLabels.push('截图遮罩')
  if (stats?.subsystems.auxWindows.alertAlive) activeWorkerLabels.push('提醒弹窗')

  return (
    <div className={compact ? 'p-3 space-y-2.5' : 'p-4 space-y-4'}>
      {/* Header KPI & 2-tier release */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`font-semibold text-primary tabular-nums ${compact ? 'text-headline' : 'text-title'}`}
            >
              {stats ? formatMb(stats.totalWorkingSetBytes) : '读取中…'}
            </span>
            {stats && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption font-medium ${levelTone.badge}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${levelTone.dot}`} />
                {levelTone.label}
              </span>
            )}
            {stats && stats.osPressure !== 'normal' && (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-sm text-caption font-medium ${
                  stats.osPressure === 'critical'
                    ? 'bg-danger-soft text-danger'
                    : 'bg-warning-soft text-warning'
                }`}
              >
                {stats.osPressure === 'critical' ? '系统内存紧张' : '系统余量偏低'}
              </span>
            )}
            {lastReleaseBanner && lastReleaseBanner.freedBytes > 512 * 1024 && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm text-caption font-medium bg-success-soft text-success tabular-nums">
                -{formatMb(lastReleaseBanner.freedBytes)}
              </span>
            )}
          </div>
          {stats && (
            <div className="mt-0.5 text-caption text-tertiary tabular-nums">
              {stats.processCount} 进程 · {stats.windowCount} 窗口
              {stats.activePinCount > 0 ? ` · ${stats.activePinCount} 贴图` : ''}
              {stats.osTotalBytes > 0
                ? ` · 系统可用 ${formatGb(stats.osFreeBytes)} / ${formatGb(stats.osTotalBytes)}`
                : ''}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <IconButton label="刷新内存读数" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          {!compact && (
            <Button
              variant="secondary"
              size="sm"
              loading={releasingTarget === 'gentle:all'}
              disabled={isBusy && releasingTarget !== 'gentle:all'}
              icon={<Zap className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void handleRelease('gentle', 'all')}
            >
              轻度整理
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            loading={releasingTarget === 'deep:all'}
            disabled={isBusy && releasingTarget !== 'deep:all'}
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleRelease('deep', 'all')}
          >
            {compact ? '释放内存' : '深度释放'}
          </Button>
        </div>
      </div>

      {/* Adaptive Memory Policy Selector */}
      {stats && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle/60 border border-separator/60 px-2.5 py-1.5">
          <div className="min-w-0">
            <div className="text-caption font-medium text-secondary">内存策略</div>
            {!compact && (
              <div className="text-micro text-tertiary truncate">{POLICY_HINTS[activePolicy]}</div>
            )}
          </div>
          <SegmentedControl
            label="内存管理策略"
            size="sm"
            value={activePolicy}
            options={POLICY_OPTIONS}
            onChange={(next) => void handlePolicyChange(next)}
          />
        </div>
      )}

      {/* Stacked Composition Bar */}
      {stats && (
        <div className="space-y-2">
          <div
            className="h-2.5 w-full rounded-full bg-subtle overflow-hidden flex gap-0.5 p-0.5"
            role="img"
            aria-label="应用内存组成分布条"
          >
            {segments.map((seg) => {
              const pct = Math.max(seg.bytes > 0 ? 3 : 0, (seg.bytes / totalForRatio) * 100)
              return (
                <div
                  key={seg.id}
                  style={{ width: `${pct.toFixed(2)}%` }}
                  title={`${seg.label}：${formatMb(seg.bytes)} (${Math.round((seg.bytes / totalForRatio) * 100)}%)`}
                  className={`h-full rounded-full transition-[width] duration-[var(--mv-dur-base)] ${seg.barClass}`}
                />
              )
            })}
          </div>

          <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
            {segments.map((seg) => {
              const pct = Math.round((seg.bytes / totalForRatio) * 100)
              return (
                <div
                  key={seg.id}
                  className="px-2.5 py-1.5 rounded-lg bg-subtle/70 border border-separator/60 flex flex-col gap-0.5"
                >
                  <div className="flex items-center gap-1.5 text-caption text-secondary truncate">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dotClass}`} />
                    <span className="truncate">{seg.label}</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-1 tabular-nums">
                    <span className="text-footnote font-semibold text-primary">
                      {formatMb(seg.bytes)}
                    </span>
                    <span className="text-caption text-tertiary">{pct}%</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Live Memory Trend Sparkline Area Chart */}
      {chart && stats && (
        <div className="rounded-lg bg-subtle/50 border border-separator/70 px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between text-caption text-tertiary tabular-nums">
            <span className="inline-flex items-center gap-1 font-medium text-secondary">
              <Cpu className="w-3 h-3" strokeWidth={1.75} />
              内存趋势（每 5 秒刷新）
            </span>
            <span>
              低 {formatMb(chart.minBytes)} · 峰 {formatMb(chart.peakBytes)}
            </span>
          </div>

          <svg
            viewBox={`0 0 ${chart.W} ${chart.H}`}
            className={`w-full overflow-visible ${compact ? 'h-14' : 'h-20'} ${levelTone.chartText}`}
            role="img"
            aria-label="应用实时内存趋势折线图"
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {chart.thresholdY !== null && (
              <g className="text-warning">
                <line
                  x1="0"
                  y1={chart.thresholdY}
                  x2={chart.W}
                  y2={chart.thresholdY}
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                />
                <text
                  x={chart.W - 2}
                  y={Math.max(10, chart.thresholdY - 3)}
                  textAnchor="end"
                  fill="currentColor"
                  fontSize="9"
                  opacity="0.8"
                >
                  自动回收线 {Math.round(stats.autoTrimThresholdBytes / (1024 * 1024))} MB
                </text>
              </g>
            )}

            <path d={chart.areaPath} fill={`url(#${gradientId})`} />
            <path
              d={chart.linePath}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle
              cx={chart.lastPoint.x}
              cy={chart.lastPoint.y}
              r="3.2"
              fill="currentColor"
            />
          </svg>
        </div>
      )}

      {/* Last Release Actions Feedback */}
      {lastReleaseBanner && lastReleaseBanner.actions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {lastReleaseBanner.actions.map((act) => (
            <span
              key={act}
              className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success text-micro"
            >
              {act}
            </span>
          ))}
        </div>
      )}

      {/* Collapsible / Full Fine-Grained Subsystem & Process Management */}
      {stats && (
        <div className="rounded-lg border border-separator/70 bg-subtle/40 overflow-hidden">
          {compact && (
            <Button
              variant="plain"
              size="xs"
              type="button"
              onClick={() => setDetailsOpen((v) => !v)}
              className="w-full justify-between px-2.5 py-1.5 rounded-none text-caption text-secondary hover:bg-subtle"
            >
              <span className="inline-flex items-center gap-1 font-medium">
                {detailsOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                子系统精细清理与进程明细
              </span>
              <span className="text-micro text-tertiary tabular-nums">
                V8 堆 {formatMb(stats.mainHeapUsedBytes)}
              </span>
            </Button>
          )}

          {detailsOpen && (
            <div className={`space-y-2.5 ${compact ? 'px-2.5 pb-2.5 pt-1 border-t border-separator/50' : 'p-3'}`}>
              {/* Targeted Subsystem Controls */}
              <div className="space-y-1.5">
                <div className="text-micro font-semibold text-tertiary">按子系统精细回收</div>

                {/* 1. Renderer Blink + JS Caches */}
                <div className="flex items-center justify-between gap-2 text-caption">
                  <div className="min-w-0">
                    <div className="text-primary font-medium truncate">渲染缓存（Blink + JS）</div>
                    <div className="text-micro text-tertiary tabular-nums truncate">
                      Blink {formatBytes(rendererTelemetry.blink.totalBytes)}（图{' '}
                      {formatBytes(rendererTelemetry.blink.imagesBytes)}） · JS 缓存{' '}
                      {formatBytes(jsCacheTotalBytes)}（{jsCacheTotalEntries} 项）
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="secondary"
                      size="xs"
                      loading={releasingTarget === 'gentle:renderer'}
                      disabled={isBusy && releasingTarget !== 'gentle:renderer'}
                      onClick={() => void handleRelease('gentle', 'renderer')}
                    >
                      裁剪
                    </Button>
                    <Button
                      variant="plain"
                      size="xs"
                      loading={releasingTarget === 'deep:renderer'}
                      disabled={isBusy && releasingTarget !== 'deep:renderer'}
                      onClick={() => void handleRelease('deep', 'renderer')}
                    >
                      清空
                    </Button>
                  </div>
                </div>

                {/* 2. SQLite Page Cache & WAL */}
                <div className="flex items-center justify-between gap-2 text-caption">
                  <div className="min-w-0">
                    <div className="text-primary font-medium truncate">SQLite 数据库页缓存</div>
                    <div className="text-micro text-tertiary tabular-nums truncate">
                      {stats.subsystems.sqlite.dbCount} 个库 · 页缓存{' '}
                      {formatBytes(stats.subsystems.sqlite.pageCacheBytes)} · WAL{' '}
                      {formatBytes(stats.subsystems.sqlite.walBytes)}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={releasingTarget === 'deep:sqlite'}
                    disabled={
                      stats.subsystems.sqlite.dbCount === 0 ||
                      (isBusy && releasingTarget !== 'deep:sqlite')
                    }
                    onClick={() => void handleRelease('deep', 'sqlite')}
                  >
                    回收
                  </Button>
                </div>

                {/* 3. Screenshot History & Active Pins */}
                <div className="flex items-center justify-between gap-2 text-caption">
                  <div className="min-w-0">
                    <div className="text-primary font-medium truncate">截图历史与贴图缓存</div>
                    <div className="text-micro text-tertiary tabular-nums truncate">
                      历史 {stats.subsystems.screenshots.historyCount} 张（
                      {formatBytes(stats.subsystems.screenshots.historyBytes)}） · 活跃贴图{' '}
                      {stats.activePinCount} 个（{formatBytes(stats.subsystems.screenshots.pinBytes)}）
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={releasingTarget === 'deep:screenshots'}
                    disabled={
                      stats.subsystems.screenshots.historyCount === 0 ||
                      (isBusy && releasingTarget !== 'deep:screenshots')
                    }
                    onClick={() => void handleRelease('deep', 'screenshots')}
                  >
                    清空历史
                  </Button>
                </div>

                {/* 4. Background Workers & Aux Windows */}
                <div className="flex items-center justify-between gap-2 text-caption">
                  <div className="min-w-0">
                    <div className="text-primary font-medium truncate">后台线程与空闲窗口</div>
                    <div className="text-micro text-tertiary truncate">
                      {activeWorkerLabels.length > 0
                        ? `运行中：${activeWorkerLabels.join('、')}`
                        : '当前无常驻空闲线程或隐藏窗口'}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={releasingTarget === 'deep:workers'}
                    disabled={
                      activeWorkerLabels.length === 0 ||
                      (isBusy && releasingTarget !== 'deep:workers')
                    }
                    onClick={() => void handleRelease('deep', 'workers')}
                  >
                    回收空闲
                  </Button>
                </div>

                {/* 5. Chromium HTTP / Resource Cache */}
                <div className="flex items-center justify-between gap-2 text-caption">
                  <div className="min-w-0">
                    <div className="text-primary font-medium truncate">Chromium 网络与解码缓存</div>
                    <div className="text-micro text-tertiary tabular-nums truncate">
                      主进程 V8 堆 {formatMb(stats.mainHeapUsedBytes)} /{' '}
                      {formatMb(stats.mainHeapTotalBytes)}
                      {stats.mainArrayBuffersBytes > 0
                        ? ` · 原生缓冲 ${formatBytes(stats.mainArrayBuffersBytes)}`
                        : ''}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={releasingTarget === 'deep:chromium'}
                    disabled={isBusy && releasingTarget !== 'deep:chromium'}
                    onClick={() => void handleRelease('deep', 'chromium')}
                  >
                    清理
                  </Button>
                </div>
              </div>

              {/* Renderer JS LRU Breakdown (non-empty modules) */}
              {!compact && rendererTelemetry.jsCaches.length > 0 && (
                <div className="pt-2 border-t border-separator/50 space-y-1">
                  <div className="text-micro font-semibold text-tertiary">已加载模块缓存占用</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {rendererTelemetry.jsCaches.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-window/70 border border-separator/50 text-micro tabular-nums"
                      >
                        <span className="text-secondary truncate">{c.label}</span>
                        <span className="text-primary shrink-0">
                          {c.entries} 项 · {formatBytes(c.approxBytes)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Process List */}
              {stats.processes.length > 0 && (
                <div className="pt-2 border-t border-separator/50 space-y-1">
                  <div className="flex items-center justify-between text-micro font-semibold text-tertiary">
                    <span>实时进程明细（{stats.processes.length}）</span>
                    <span>工作集{stats.processes.some((p) => p.privateBytes) ? ' / 私有' : ''}</span>
                  </div>
                  <div className="space-y-1 max-h-36 overflow-y-auto mv-thin-scroll">
                    {stats.processes.map((proc, idx) => (
                      <div
                        key={`${proc.pid}-${idx}`}
                        className="flex items-center justify-between gap-2 text-micro tabular-nums px-2 py-1 rounded-md bg-window/70 border border-separator/40"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-primary truncate">{proc.role}</span>
                          {proc.pid > 0 && (
                            <span className="text-tertiary shrink-0">#{proc.pid}</span>
                          )}
                        </div>
                        <span className="text-secondary shrink-0">
                          {formatMb(proc.workingSetBytes)}
                          {proc.privateBytes !== undefined && proc.privateBytes > 0
                            ? ` / ${formatMb(proc.privateBytes)}`
                            : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Auto-reclaim status & optional link */}
      {stats && (
        <div className="flex items-center justify-between gap-2 text-caption text-tertiary">
          <span className="truncate">
            自动优化已启用（累计 {stats.autoTrimCount} 次
            {stats.lastTrimAt ? ` · 上次 ${formatRelativeTime(stats.lastTrimAt)}` : ''}）
          </span>
          {compact && onOpenStorageSettings && (
            <Button variant="link" size="xs" onClick={onOpenStorageSettings}>
              详情
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
