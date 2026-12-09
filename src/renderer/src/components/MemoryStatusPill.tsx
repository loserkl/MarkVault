import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import type { AppMemoryStats } from '@shared/types'
import { Button, Popover, Tooltip, useToast } from '../ui'
import { useVisibilityInterval } from '../hooks/useVisibilityInterval'
const MemoryMonitorCard = lazy(() => import('./MemoryMonitorCard').then((module) => ({ default: module.MemoryMonitorCard })))

interface MemoryStatusPillProps {
  onOpenStorageSettings?: () => void
  tooltipSide?: 'top' | 'bottom'
}

function formatCompactMb(bytes: number): string {
  return `${Math.round(Math.max(0, bytes) / (1024 * 1024))} MB`
}

let cachedMemoryStats: AppMemoryStats | null = null

/**
 * Whisper-quiet live memory indicator sitting beside SyncStatusPill.
 * - Left-click opens inline visual MemoryMonitorCard popover (stacked bar + live trend chart + 1-click release)
 * - Right-click immediately executes 1-click deep memory release without opening any popup
 */
export const MemoryStatusPill = React.memo(function MemoryStatusPill({
  onOpenStorageSettings,
  tooltipSide = 'top'
}: MemoryStatusPillProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [stats, setStats] = useState<AppMemoryStats | null>(() => cachedMemoryStats)
  const [releasing, setReleasing] = useState(false)
  const fetching = useRef(false)
  const releasingRef = useRef(false)
  const toast = useToast()

  const applyStats = useCallback((next: AppMemoryStats | null) => {
    cachedMemoryStats = next
    setStats(next)
  }, [])

  const fetchStats = useCallback(async () => {
    if (fetching.current || releasingRef.current) return
    fetching.current = true
    try {
      const next = await window.api.getMemoryStats()
      if (!releasingRef.current) applyStats(next)
    } catch {
      // ignore if window closing
    } finally {
      fetching.current = false
    }
  }, [applyStats])

  useEffect(() => {
    if (!anchor && !document.hidden) void fetchStats()
  }, [anchor, fetchStats])
  useVisibilityInterval(() => {
    void fetchStats()
  }, anchor ? null : 30_000)

  const handleQuickRelease = useCallback(
    async (e: React.MouseEvent) => {
      e.preventDefault()
      if (releasingRef.current) return
      releasingRef.current = true
      setReleasing(true)
      try {
        const res = await window.api.releaseMemory('deep')
        applyStats(res.stats)
        const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1)
        toast({
          kind: 'success',
          message:
            res.freedBytes > 512 * 1024
              ? `内存释放完成：已释放 ${freedMb} MB（当前 ${formatCompactMb(res.afterBytes)}）`
              : `已完成内存缓存回收（当前 ${formatCompactMb(res.afterBytes)}）`
        })
      } catch {
        toast({ kind: 'error', message: '释放内存失败' })
      } finally {
        releasingRef.current = false
        setReleasing(false)
      }
    },
    [applyStats, toast]
  )

  const dotClass =
    stats?.level === 'high'
      ? 'bg-danger'
      : stats?.level === 'elevated'
        ? 'bg-warning'
        : 'bg-success'

  const policyText =
    stats?.policy === 'eco' ? '省内存' : stats?.policy === 'performance' ? '性能' : '均衡'
  const label = stats ? formatCompactMb(stats.totalWorkingSetBytes) : '内存'

  return (
    <>
      <Tooltip
        label={`内存 ${label}（${policyText}）· 左键详情，右键释放`}
        side={tooltipSide}
      >
        <Button
          variant="plain"
          size="xs"
          type="button"
          aria-label={`应用内存占用 ${label}`}
          aria-expanded={!!anchor}
          className="px-1.5 tabular-nums"
          onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
          onContextMenu={(event) => void handleQuickRelease(event)}
        >
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass} ${releasing ? 'mv-pulse-dot' : ''}`} />
          <span>{label}</span>
        </Button>
      </Tooltip>

      <Popover
        label="内存监控与精细管理"
        open={!!anchor}
        anchorEl={anchor}
        align="right"
        placement="bottom"
        widthClass="w-[376px] max-w-[calc(100vw-16px)]"
        onClose={() => setAnchor(null)}
      >
        <Suspense
          fallback={
            <div className="flex min-h-[340px] items-center justify-center p-4 text-footnote text-secondary">
              正在读取内存…
            </div>
          }
        >
        <MemoryMonitorCard
          compact
          livePolling={Boolean(anchor)}
          initialStats={stats}
          onStatsChange={applyStats}
          onToast={(msg, kind) => toast({ kind: kind ?? 'info', message: msg })}
          onOpenStorageSettings={
            onOpenStorageSettings
              ? () => {
                  setAnchor(null)
                  onOpenStorageSettings()
                }
              : undefined
          }
        />
        </Suspense>
      </Popover>
    </>
  )
})
