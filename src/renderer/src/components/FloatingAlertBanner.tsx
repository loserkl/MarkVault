import { CloseButton, Button } from '../ui'
import React, { useEffect, useRef, useState } from 'react'
import {
  BellRing,
  Check,
  Clock,
  ExternalLink,
  MoreHorizontal,
  Pause,
  Repeat,
  Sparkles,
  Square,
  Timer
} from 'lucide-react'
import type { FloatingAlertPayload } from '@shared/types'

/**
 * Ultra-lightweight native floating alert card (#alert):
 * - Zero editor dependencies, never steals keyboard focus (focusable: false).
 * - Supports both standard reminders ("已完成 / +5分 / +15分") and interval reminders
 *   ("本次完成 / 稍后 N 分 / 暂停 / 更多 -> +15分 / 结束重复 / 打开笔记").
 * - Binds every action to vaultPath + scheduleVersion + occurrenceAt so stale clicks never drift new cycles.
 */
export const FloatingAlertBanner: React.FC = () => {
  const [alerts, setAlerts] = useState<FloatingAlertPayload[]>([])
  const [hovered, setHovered] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void window.api.listActiveAlerts().then((items) => { if (live) setAlerts(items) }).catch(() => undefined)
    const unsub = window.api.onAlertsChanged(setAlerts)
    return () => {
      live = false
      unsub()
    }
  }, [])

  const current = alerts[0] ?? null
  const hasAlert = current !== null
  const notifiedReadyRef = useRef(false)

  useEffect(() => {
    setMoreOpen(false)
    setBusy(false)
  }, [current?.id])

  useEffect(() => {
    if (!hasAlert || notifiedReadyRef.current) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        notifiedReadyRef.current = true
        window.api.notifyAlertReady?.()
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [hasAlert])

  useEffect(() => {
    if (!current || hovered || moreOpen || busy) return
    const autoCloseSeconds = current.autoCloseSeconds ?? 5
    if (autoCloseSeconds <= 0) return
    const ms = autoCloseSeconds * 1000
    const t = setTimeout(() => {
      void window.api.dismissAlert(current.id).catch(() => undefined)
    }, ms)
    return () => clearTimeout(t)
  }, [current, hovered, moreOpen, busy])

  if (!current) {
    return <div className="h-full w-full" />
  }

  const isInterval = current.kind === 'reminder' && current.reminderMode === 'interval'
  const snoozeMins = current.defaultSnoozeMinutes ?? 5
  const actionCtx = {
    vaultPath: current.vaultPath ?? undefined,
    scheduleVersion: current.scheduleVersion,
    occurrenceAt: current.occurrenceAt ?? undefined
  }

  const handleComplete = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (current.reminderId) {
        await window.api.completeReminderOccurrence(current.reminderId, actionCtx)
      }
      await window.api.dismissAlert(current.id)
    } catch (err) {
      console.error('[FloatingAlertBanner] complete failed:', err)
    } finally {
      setBusy(false)
    }
  }

  const handleSnooze = async (mins: number) => {
    if (busy) return
    setBusy(true)
    try {
      if (current.reminderId) {
        await window.api.snoozeReminderWithResult(current.reminderId, mins, actionCtx)
      }
      await window.api.dismissAlert(current.id)
    } catch (err) {
      console.error('[FloatingAlertBanner] snooze failed:', err)
    } finally {
      setBusy(false)
    }
  }

  const handlePause = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (current.reminderId) {
        await window.api.setReminderPaused(current.reminderId, true, current.vaultPath ?? undefined)
      }
      await window.api.dismissAlert(current.id)
    } catch (err) {
      console.error('[FloatingAlertBanner] pause failed:', err)
    } finally {
      setBusy(false)
    }
  }

  const handleStopRepeat = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (current.reminderId) {
        await window.api.stopIntervalReminder(current.reminderId, current.vaultPath ?? undefined)
      }
      await window.api.dismissAlert(current.id)
    } catch (err) {
      console.error('[FloatingAlertBanner] stop repeat failed:', err)
    } finally {
      setBusy(false)
    }
  }

  const handleOpen = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (current.noteId) {
        await window.api.showMainWindow(current.noteId)
      } else {
        await window.api.openWidget()
      }
      await window.api.dismissAlert(current.id)
    } catch (err) {
      console.error('[FloatingAlertBanner] open failed:', err)
    } finally {
      setBusy(false)
    }
  }

  const Icon =
    current.kind === 'focus'
      ? Timer
      : current.kind === 'test' || current.kind === 'system'
        ? Sparkles
        : isInterval
          ? Repeat
          : BellRing
  const badgeText =
    current.kind === 'focus'
      ? '专注完成'
      : current.kind === 'test'
        ? '提醒测试'
        : current.kind === 'system'
          ? '系统提示'
          : isInterval
            ? '间隔提醒'
            : '日程提醒'
  const badgeStyle =
    current.kind === 'focus'
      ? 'bg-success-soft text-success'
      : current.kind === 'test' || current.kind === 'system' || isInterval
        ? 'bg-accent-soft text-accent'
        : 'bg-danger-soft text-danger'

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`h-full w-full p-3.5 flex flex-col justify-between bg-popover/95 text-primary border border-separator-strong/90 ${
        typeof navigator !== 'undefined' && /win/i.test(navigator.platform) ? 'rounded-none' : 'rounded-xl'
      } overflow-hidden select-none mv-slide-down`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption font-semibold ${badgeStyle}`}
          >
            <Icon className="w-3 h-3 shrink-0" strokeWidth={1.75} />
            <span>{badgeText}</span>
          </span>
          {current.timeLabel && (
            <span className="text-caption text-tertiary tabular-nums">{current.timeLabel}</span>
          )}
          {alerts.length > 1 && (
            <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-secondary text-caption tabular-nums">
              1/{alerts.length}
            </span>
          )}
        </div>
        <CloseButton label="关闭提醒" shortcut={false} onClick={() => void window.api.dismissAlert(current.id)} />
      </div>

      <div className="min-w-0 my-1">
        <div className="text-body font-semibold text-primary truncate">{current.title}</div>
        <div className="text-caption text-secondary whitespace-pre-line break-words line-clamp-3 leading-snug mt-0.5">
          {current.body}
        </div>
      </div>

      <div className="space-y-1.5 pt-1">
        {current.kind === 'reminder' && current.reminderId ? (
          isInterval ? (
            <>
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="sm"
                    type="button"
                    disabled={busy}
                    onClick={() => void handleComplete()}
                  >
                    <Check className="w-3 h-3" strokeWidth={1.75} />
                    <span>本次完成</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSnooze(snoozeMins)}
                  >
                    <Clock className="w-3 h-3" strokeWidth={1.75} />
                    <span>稍后 {snoozeMins} 分</span>
                  </Button>
                  <Button
                    variant="plain"
                    size="sm"
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePause()}
                  >
                    <Pause className="w-3 h-3" strokeWidth={1.75} />
                    <span>暂停</span>
                  </Button>
                </div>
                <Button
                  variant="plain"
                  size="sm"
                  type="button"
                  aria-label="更多操作"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </Button>
              </div>
              {moreOpen && (
                <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-separator/70">
                  <Button variant="secondary" size="xs" type="button" disabled={busy} onClick={() => void handleSnooze(15)}>
                    稍后 15 分
                  </Button>
                  <Button variant="secondary" size="xs" type="button" disabled={busy} onClick={() => void handleSnooze(30)}>
                    稍后 30 分
                  </Button>
                  {current.noteId && (
                    <Button variant="plain" size="xs" type="button" disabled={busy} onClick={() => void handleOpen()}>
                      <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                      <span>关联笔记</span>
                    </Button>
                  )}
                  <Button
                    variant="danger"
                    size="xs"
                    type="button"
                    disabled={busy}
                    className="ml-auto"
                    onClick={() => void handleStopRepeat()}
                  >
                    <Square className="w-2.5 h-2.5" strokeWidth={1.75} />
                    <span>结束重复</span>
                  </Button>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <Button variant="primary" size="sm" type="button" disabled={busy} onClick={() => void handleComplete()}>
                  <Check className="w-3 h-3" strokeWidth={1.75} />
                  <span>已完成</span>
                </Button>
                <Button variant="secondary" size="sm" type="button" disabled={busy} onClick={() => void handleSnooze(snoozeMins)}>
                  <Clock className="w-3 h-3" strokeWidth={1.75} />
                  <span>+{snoozeMins}分</span>
                </Button>
                <Button variant="secondary" size="sm" type="button" disabled={busy} onClick={() => void handleSnooze(15)}>
                  +15分
                </Button>
              </div>
              {current.noteId ? (
                <Button variant="plain" size="sm" type="button" disabled={busy} onClick={() => void handleOpen()}>
                  <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                  <span>笔记</span>
                </Button>
              ) : (
                <Button variant="plain" size="sm" type="button" disabled={busy} onClick={() => void window.api.dismissAlert(current.id).catch(() => undefined)}>
                  知道了
                </Button>
              )}
            </div>
          )
        ) : (
          <div className="flex items-center justify-between gap-1.5">
            <Button variant="primary" size="sm" type="button" disabled={busy} onClick={() => void handleOpen()}>
              <span>打开小工具</span>
            </Button>
            <Button variant="secondary" size="sm" type="button" disabled={busy} onClick={() => void window.api.dismissAlert(current.id).catch(() => undefined)}>
              知道了
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

export default FloatingAlertBanner
