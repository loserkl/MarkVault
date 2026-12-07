import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Cpu, RefreshCw, Sparkles } from 'lucide-react'
import type { AppMemoryStats, MemoryReleaseResult } from '@shared/types'
import { formatBytes, formatRelativeTime } from '../utils/format'
import { Button, IconButton } from '../ui'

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

function formatMb(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024)
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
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
  const [releasing, setReleasing] = useState(false)
  const fetching = useRef(false)
  const releasingRef = useRef(false)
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
    fetching.current = true
    try {
      const next = await window.api.getMemoryStats()
      if (releasingRef.current) return
      setStats(next)
      onStatsChange?.(next)
    } catch {
      // ignore transient IPC error
    } finally {
      fetching.current = false
    }
  }, [onStatsChange])

  useEffect(() => {
    if (!livePolling) return
    const poll = () => { if (!document.hidden) void refresh() }
    poll()
    const timer = window.setInterval(poll, 5000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [livePolling, refresh])

  const handleRelease = useCallback(async () => {
    if (releasingRef.current) return
    releasingRef.current = true
    setReleasing(true)
    try {
      const res = await window.api.releaseMemory('deep')
      setStats(res.stats)
      onStatsChange?.(res.stats)
      setLastReleaseBanner({ freedBytes: res.freedBytes, actions: res.actions })
      onReleased?.(res)
      const msg =
        res.freedBytes > 512 * 1024
          ? `内存释放完成：已释放 ${formatMb(res.freedBytes)}（当前 ${formatMb(res.afterBytes)}）`
          : `已完成缓存回收（当前 ${formatMb(res.afterBytes)}）`
      onToast?.(msg, 'success')
    } catch (err) {
      onToast?.(`释放内存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      releasingRef.current = false
      setReleasing(false)
    }
  }, [onReleased, onStatsChange, onToast])

  const segments = useMemo<MemorySegment[]>(() => {
    if (!stats) return []
    const other = Math.max(
      0,
      stats.otherBytes + Math.max(0, stats.totalWorkingSetBytes - stats.mainRssBytes - stats.rendererBytes - stats.gpuBytes - stats.otherBytes)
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
    const H = compact ? 66 : 86
    const padX = 4
    const padTop = 8
    const padBottom = 6
    const innerW = W - padX * 2
    const innerH = H - padTop - padBottom

    const vals = points.map((p) => p.totalBytes)
    const minVal = Math.min(...vals)
    const maxVal = Math.max(...vals)
    // Scale Y nicely so fluctuations are readable and threshold reference line appears when near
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

  return (
    <div className={compact ? 'p-3 space-y-3' : 'p-4 space-y-4'}>
      {/* Header KPI & 1-click release */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`font-semibold text-primary tabular-nums ${compact ? 'text-headline' : 'text-title'}`}>
              {stats ? formatMb(stats.totalWorkingSetBytes) : '读取中…'}
            </span>
            {stats && (
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption font-medium ${levelTone.badge}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${levelTone.dot}`} />
                {levelTone.label}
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
              {stats.screenshotHistoryCount > 0
                ? ` · 截图缓存 ${formatBytes(stats.screenshotHistoryBytes)}`
                : ''}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <IconButton label="刷新内存读数" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <Button
            variant="primary"
            size="sm"
            loading={releasing}
            icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => void handleRelease()}
          >
            释放内存
          </Button>
        </div>
      </div>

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
            className={`w-full overflow-visible ${compact ? 'h-16' : 'h-20'} ${levelTone.chartText}`}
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
