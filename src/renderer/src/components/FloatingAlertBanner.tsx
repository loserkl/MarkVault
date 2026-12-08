import { CloseButton, Button } from '../ui'
import React, { useEffect, useRef, useState } from 'react'
import { BellRing, Check, Clock, ExternalLink, Sparkles, Timer } from 'lucide-react'
import type { FloatingAlertPayload } from '@shared/types'

/**
 * Ultra-lightweight Apple glass floating alert banner (#alert) — zero editor dependencies,
 * never steals keyboard focus (focusable: false), pauses auto-dismiss on hover,
 * and destroys its window immediately on dismiss (0 MB idle RAM).
 */
export const FloatingAlertBanner: React.FC = () => {
  const [alerts, setAlerts] = useState<FloatingAlertPayload[]>([])
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    let activeTheme: 'system' | 'light' | 'dark' = 'system'
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = activeTheme === 'dark' || (activeTheme === 'system' && mq.matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    void window.api.getAppConfig().then((cfg) => {
      activeTheme = cfg.theme
      apply()
    })
    mq.addEventListener('change', apply)
    const unsub = window.api.onThemeChanged((next) => {
      activeTheme = next
      apply()
    })
    return () => {
      mq.removeEventListener('change', apply)
      unsub()
    }
  }, [])

  useEffect(() => {
    void window.api.listActiveAlerts().then(setAlerts)
    const unsub = window.api.onAlertsChanged(setAlerts)
    return () => unsub()
  }, [])

  const current = alerts[0] ?? null
  const notifiedReadyRef = useRef(false)

  useEffect(() => {
    if (!current || notifiedReadyRef.current) return
    notifiedReadyRef.current = true
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        window.api.notifyAlertReady?.()
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [current])

  useEffect(() => {
    if (!current || hovered) return
    const ms = current.kind === 'test' || current.kind === 'system' ? 7500 : 20000
    const t = setTimeout(() => {
      void window.api.dismissAlert(current.id)
    }, ms)
    return () => clearTimeout(t)
  }, [current, hovered])

  if (!current) {
    return <div className="h-full w-full" />
  }

  const handleComplete = async () => {
    if (current.reminderId) {
      await window.api.toggleReminderDone(current.reminderId, true)
    }
    await window.api.dismissAlert(current.id)
  }

  const handleSnooze = async (mins: number) => {
    if (current.reminderId) {
      await window.api.snoozeReminder(current.reminderId, mins)
    }
    await window.api.dismissAlert(current.id)
  }

  const handleOpen = async () => {
    if (current.noteId) {
      await window.api.showMainWindow(current.noteId)
    } else {
      await window.api.openWidget()
    }
    await window.api.dismissAlert(current.id)
  }

  const Icon =
    current.kind === 'focus'
      ? Timer
      : current.kind === 'test' || current.kind === 'system'
        ? Sparkles
        : BellRing
  const badgeText =
    current.kind === 'focus'
      ? '专注完成'
      : current.kind === 'test'
        ? '提醒测试'
        : current.kind === 'system'
          ? '系统提示'
          : '日程提醒'
  const badgeStyle =
    current.kind === 'focus'
      ? 'bg-success-soft text-success'
      : current.kind === 'test' || current.kind === 'system'
        ? 'bg-accent-soft text-accent'
        : 'bg-danger-soft text-danger'

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="h-full w-full p-3.5 flex flex-col justify-between bg-popover/95 text-primary border border-separator-strong/90 rounded-xl overflow-hidden select-none mv-slide-down"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-caption font-semibold ${badgeStyle}`}
          >
            <Icon className="w-3 h-3 shrink-0" strokeWidth={2} />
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
        <div className="text-caption text-secondary line-clamp-2 leading-snug mt-0.5">
          {current.body}
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5 pt-1">
        {current.kind === 'reminder' && current.reminderId ? (
          <>
            <div className="flex items-center gap-1.5">
              <Button variant="primary" size="sm"
                type="button"
                onClick={() => void handleComplete()}
              >
                <Check className="w-3 h-3" strokeWidth={2} />
                <span>已完成</span>
              </Button>
              <Button variant="secondary" size="sm"
                type="button"
                onClick={() => void handleSnooze(5)}
              >
                <Clock className="w-3 h-3" strokeWidth={1.75} />
                <span>+5分</span>
              </Button>
              <Button variant="secondary" size="sm"
                type="button"
                onClick={() => void handleSnooze(15)}
              >
                +15分
              </Button>
            </div>
            {current.noteId ? (
              <Button variant="plain" size="sm"
                type="button"
                onClick={() => void handleOpen()}
              >
                <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                <span>笔记</span>
              </Button>
            ) : (
              <Button variant="plain" size="sm"
                type="button"
                onClick={() => void window.api.dismissAlert(current.id)}
              >
                知道了
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="primary" size="sm"
              type="button"
              onClick={() => void handleOpen()}
            >
              <span>打开小工具</span>
            </Button>
            <Button variant="secondary" size="sm"
              type="button"
              onClick={() => void window.api.dismissAlert(current.id)}
            >
              知道了
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

export default FloatingAlertBanner
