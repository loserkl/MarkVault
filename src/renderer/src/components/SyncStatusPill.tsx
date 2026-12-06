import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw } from 'lucide-react'
import type { SyncPhase, SyncStatus } from '@shared/types'
import { formatDateTime, formatRelativeTime } from '../utils/format'

interface SyncStatusPillProps {
  status: SyncStatus
  compact?: boolean
  onSyncNow: () => void
  onResumeSync: () => void
  onOpenSyncSettings: (highlightIssue?: boolean) => void
  onOpenSyncLogs: () => void
}

function phaseLabel(phase?: SyncPhase): string {
  switch (phase) {
    case 'preflight':
    case 'snapshot':
    case 'commit':
      return '准备快照…'
    case 'fetch':
      return '正在拉取…'
    case 'integrate':
      return '正在合并…'
    case 'push':
      return '正在上传…'
    default:
      return '正在同步…'
  }
}

function formatCountdown(targetMs: number | null, nowMs: number): string {
  if (!targetMs) return '稍后重试'
  const diffSec = Math.max(1, Math.ceil((targetMs - nowMs) / 1000))
  if (diffSec < 60) return `${diffSec} 秒后重试`
  const mins = Math.ceil(diffSec / 60)
  return `${mins} 分钟后重试`
}

export const SyncStatusPill: React.FC<SyncStatusPillProps> = ({
  status,
  compact = false,
  onSyncNow,
  onResumeSync,
  onOpenSyncSettings,
  onOpenSyncLogs
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [hoverOpen, setHoverOpen] = useState(false)
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const [popoverPos, setPopoverPos] = useState<{ left: number; bottom: number } | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Tick every 10s ONLY when relative time or backoff countdown needs refreshing (zero idle timer!)
  useEffect(() => {
    if (!status.lastSyncedAt && status.state !== 'backoff') return
    const id = setInterval(() => setNowMs(Date.now()), 10_000)
    return () => clearInterval(id)
  }, [status.lastSyncedAt, status.state])

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    }
  }, [])

  const openPopover = () => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) {
      setPopoverPos({
        left: Math.max(12, Math.min(window.innerWidth - 272, compact ? rect.right + 8 : rect.left)),
        bottom: compact ? Math.max(8, window.innerHeight - rect.bottom) : window.innerHeight - rect.top + 8
      })
    }
    setHoverOpen(true)
  }

  const scheduleHidePopover = () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => setHoverOpen(false), 180)
  }

  useEffect(() => {
    if (!pinnedOpen) return
    const close = () => {
      setPinnedOpen(false)
      setHoverOpen(false)
    }
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (!btnRef.current?.contains(target) && !popoverRef.current?.contains(target)) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [pinnedOpen])

  // Map 8 sync states per B7 spec
  const view = (() => {
    switch (status.state) {
      case 'unconfigured':
        return {
          dot: <span className="w-2 h-2 rounded-full bg-tertiary shrink-0" />,
          label: '设置同步',
          disabled: false,
          onClick: () => onOpenSyncSettings(false)
        }
      case 'syncing':
        return {
          dot: <RefreshCw className="w-3 h-3 text-accent animate-spin shrink-0" strokeWidth={2} />,
          label: phaseLabel(status.phase),
          disabled: true,
          onClick: () => {}
        }
      case 'offline':
        return {
          dot: <span className="w-2 h-2 rounded-full border border-tertiary shrink-0" />,
          label: '离线',
          disabled: false,
          onClick: onSyncNow
        }
      case 'backoff':
        return {
          dot: <span className="w-2 h-2 rounded-full border border-warning shrink-0" />,
          label: formatCountdown(status.nextRetryAt, nowMs),
          disabled: false,
          onClick: onSyncNow
        }
      case 'blocked':
      case 'error':
        return {
          dot: <span className="w-2 h-2 rounded-full bg-danger shrink-0" />,
          label: '需要处理',
          disabled: false,
          onClick: () => onOpenSyncSettings(true)
        }
      case 'paused':
        return {
          dot: <span className="w-2 h-2 rounded-full bg-tertiary shrink-0" />,
          label: '已暂停',
          disabled: false,
          onClick: onResumeSync
        }
      case 'pending':
        return {
          dot: <span className="w-2 h-2 rounded-full bg-warning shrink-0" />,
          label: '有未同步的更改',
          disabled: false,
          onClick: onSyncNow
        }
      case 'synced':
      case 'idle':
      default:
        return {
          dot: <span className="w-2 h-2 rounded-full bg-success shrink-0" />,
          label: status.lastSyncedAt ? `已同步 · ${formatRelativeTime(status.lastSyncedAt)}` : '已就绪',
          disabled: false,
          onClick: onSyncNow
        }
    }
  })()

  const compactDot = status.state === 'syncing'
    ? 'bg-accent mv-pulse-dot'
    : ['blocked', 'error', 'paused'].includes(status.state)
      ? 'bg-danger'
      : ['pending', 'backoff'].includes(status.state)
        ? 'bg-warning'
        : ['synced', 'idle'].includes(status.state) ? 'bg-success' : 'bg-tertiary'

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={!compact && view.disabled}
        aria-label={compact ? `同步状态：${view.label}` : undefined}
        aria-expanded={compact ? hoverOpen || pinnedOpen : undefined}
        title={compact ? view.label : undefined}
        onClick={compact ? () => {
          if (pinnedOpen) {
            setPinnedOpen(false)
            setHoverOpen(false)
          } else {
            openPopover()
            setPinnedOpen(true)
          }
        } : view.onClick}
        onMouseEnter={openPopover}
        onMouseLeave={scheduleHidePopover}
        className={compact ? 'mv-rail-sync mv-keyboard-focus titlebar-no-drag' : 'flex-1 min-w-0 h-7 px-2 rounded-md flex items-center gap-2 text-caption text-secondary hover:bg-subtle hover:text-primary transition-colors disabled:opacity-75 select-none'}
      >
        {compact ? <span className={`w-2 h-2 rounded-full ${compactDot}`} /> : <>{view.dot}<span className="truncate">{view.label}</span></>}
      </button>

      {(hoverOpen || pinnedOpen) &&
        popoverPos &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ left: `${popoverPos.left}px`, bottom: `${popoverPos.bottom}px` }}
            onMouseEnter={() => {
              if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
            }}
            onMouseLeave={scheduleHidePopover}
            className="fixed z-[55] w-64 rounded-xl mv-glass border border-separator-strong p-3 space-y-2 text-footnote text-primary mv-animate-in"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-primary">同步状态</span>
              <span className="text-caption font-mono text-secondary">{status.currentBranch}</span>
            </div>

            <div className="space-y-1 text-caption text-secondary">
              <div className="flex justify-between gap-2">
                <span>上次成功</span>
                <span className="text-primary tabular-nums">
                  {status.lastSyncedAt ? formatDateTime(status.lastSyncedAt) : '尚未同步'}
                </span>
              </div>
              {status.nextSyncAt && status.state !== 'paused' && status.state !== 'blocked' && (
                <div className="flex justify-between gap-2">
                  <span>下次同步</span>
                  <span className="text-primary tabular-nums">
                    {formatDateTime(status.nextSyncAt).slice(11)}
                  </span>
                </div>
              )}
              {status.nextRetryAt && status.state === 'backoff' && (
                <div className="flex justify-between gap-2">
                  <span>下次重试</span>
                  <span className="text-warning tabular-nums">
                    {formatCountdown(status.nextRetryAt, nowMs)}
                  </span>
                </div>
              )}
              {(status.ahead > 0 || status.behind > 0) && (
                <div className="flex justify-between gap-2">
                  <span>提交差异</span>
                  <span className="text-primary tabular-nums">
                    本地待推送 {status.ahead} · 远端新增 {status.behind}
                  </span>
                </div>
              )}
            </div>

            {status.lastError && (
              <div className="p-2 rounded-sm bg-danger-soft text-caption text-danger leading-relaxed break-words">
                {status.lastError}
              </div>
            )}

            <div className="pt-1 border-t border-separator flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setHoverOpen(false)
                  setPinnedOpen(false)
                  onOpenSyncLogs()
                }}
                className="text-caption text-accent hover:underline"
              >
                查看同步日志
              </button>
              <button
                type="button"
                onClick={() => {
                  setHoverOpen(false)
                  setPinnedOpen(false)
                  if (
                    status.state === 'unconfigured' ||
                    status.state === 'blocked' ||
                    status.state === 'error'
                  ) {
                    onOpenSyncSettings(status.state === 'blocked' || status.state === 'error')
                  } else if (status.state === 'paused') {
                    onResumeSync()
                  } else {
                    onSyncNow()
                  }
                }}
                className="text-caption font-medium text-primary hover:text-accent"
              >
                {status.state === 'unconfigured'
                  ? '去设置'
                  : status.state === 'blocked' || status.state === 'error'
                    ? '去处理'
                    : status.state === 'paused'
                      ? '恢复同步'
                      : '立即同步'}
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
