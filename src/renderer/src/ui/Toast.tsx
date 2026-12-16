// 鼠标悬停或键盘聚焦提示时暂停计时，离开后继续。
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, Info, TriangleAlert, X } from 'lucide-react'
import { getPref } from '../utils/prefs'
import {
  resolveToastDurationMs,
  shouldSuppressToast,
  type ToastKind
} from './toastPolicy'

export type { ToastKind }
export { resolveToastDurationMs, shouldSuppressToast }
export type ToastPlacement = 'bottom-right' | 'top-center'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastInput {
  message: string
  kind?: ToastKind
  action?: ToastAction
  durationMs?: number
}

interface ToastItem extends ToastInput {
  id: number
  createdAt: number
  closing?: boolean
}

type ShowToastFn = (input: string | ToastInput) => void

const ToastContext = createContext<ShowToastFn>(() => {})
const kinds = {
  info: { Icon: Info, accentVar: 'var(--mv-hud-info)' },
  success: { Icon: Check, accentVar: 'var(--mv-hud-success)' },
  warning: { Icon: TriangleAlert, accentVar: 'var(--mv-hud-warning)' },
  error: { Icon: AlertCircle, accentVar: 'var(--mv-hud-danger)' }
}

function Toast({
  item,
  dismiss,
  placement,
  compact
}: {
  item: ToastItem
  dismiss: (id: number) => void
  placement: ToastPlacement
  compact: boolean
}) {
  const duration = resolveToastDurationMs(item, compact)
  const remaining = useRef(duration)
  const started = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const kind = item.kind ?? 'info'
  const persistent = Boolean(item.action || kind === 'error' || kind === 'warning')
  const { Icon, accentVar } = kinds[kind]
  const pause = useCallback(() => {
    if (timer.current === null) {
      return
    }
    clearTimeout(timer.current)
    timer.current = null
    remaining.current = Math.max(0, remaining.current - (performance.now() - started.current))
  }, [])
  const resume = useCallback(() => {
    if (timer.current !== null) {
      return
    }
    started.current = performance.now()
    timer.current = setTimeout(() => dismiss(item.id), remaining.current)
  }, [dismiss, item.id])

  useEffect(() => {
    resume()
    return pause
  }, [pause, resume])

  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      data-kind={kind}
      onClick={persistent ? undefined : () => dismiss(item.id)}
      onMouseEnter={pause}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) {
          resume()
        }
      }}
      onFocus={pause}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) {
          resume()
        }
      }}
      inert={item.closing}
      style={
        {
          '--mv-toast-dur': `${duration}ms`,
          '--mv-toast-accent': accentVar
        } as React.CSSProperties
      }
      className={`mv-toast-card titlebar-no-drag relative overflow-hidden pointer-events-auto select-none ${
        placement === 'top-center' ? 'max-w-[min(24rem,calc(100vw-2rem))]' : 'max-w-md'
      } ${
        compact
          ? `min-h-[28px] py-1 pl-2.5 ${persistent ? 'pr-1.5' : 'pr-3'} text-caption`
          : `min-h-[34px] py-1.5 pl-3 ${persistent ? 'pr-2' : 'pr-3.5'} text-footnote`
      } ${
        persistent ? '' : 'cursor-pointer'
      } rounded-lg font-medium tracking-[-0.005em] leading-snug flex items-center gap-2 ${item.closing ? 'mv-toast-out' : 'mv-toast-in'}`}
    >
      <Icon
        size={compact ? 13 : 14}
        strokeWidth={kind === 'success' ? 2.4 : 2}
        data-kind={kind}
        className="mv-toast-icon shrink-0"
      />
      <span className="break-words min-w-0" title={item.message}>{item.message}</span>
      {item.action && (
        <button
          type="button"
          onClick={() => {
            dismiss(item.id)
            item.action?.onClick()
          }}
          className="ml-0.5 shrink-0 px-2 py-0.5 rounded-md bg-hud-text/15 hover:bg-hud-text/25 text-hud-text text-caption font-medium transition-colors"
        >
          {item.action.label}
        </button>
      )}
      {persistent && (
        <button
          type="button"
          aria-label="关闭通知"
          onClick={() => dismiss(item.id)}
          className="ml-0.5 shrink-0 w-5 h-5 rounded-md inline-flex items-center justify-center text-hud-text/60 hover:text-hud-text hover:bg-hud-text/15 transition-colors"
        >
          <X className="w-3 h-3" strokeWidth={2} />
        </button>
      )}
      {persistent && <span aria-hidden="true" className="mv-toast-progress" />}
    </div>
  )
}

export const ToastProvider: React.FC<{
  children: React.ReactNode
  compact?: boolean
  placement?: ToastPlacement
}> = ({ children, compact = false, placement = 'bottom-right' }) => {
  const [items, setItems] = useState<ToastItem[]>([])
  const idRef = useRef(0)
  const removalTimers = useRef(new Map<number, number>())
  useEffect(() => {
    const timers = removalTimers.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])
  const dismiss = useCallback((id: number) => {
    const timers = removalTimers.current
    if (timers.has(id)) return
    setItems((previous) => previous.map((item) => item.id === id ? { ...item, closing: true } : item))
    timers.set(id, window.setTimeout(() => {
      timers.delete(id)
      setItems((previous) => previous.filter((item) => item.id !== id))
    }, 180))
  }, [])
  const showToast = useCallback<ShowToastFn>((input) => {
    const raw = typeof input === 'string' ? { message: input } : input
    const verbosity = typeof localStorage !== 'undefined' ? getPref('toastVerbosity') : 'standard'
    if (shouldSuppressToast(raw, verbosity)) return
    const item: ToastItem = { ...raw, id: ++idRef.current, createdAt: Date.now() }
    const isOrdinary = !item.action && (item.kind ?? 'info') !== 'error' && item.kind !== 'warning'
    setItems((previous) => {
      if (!item.action && previous.some((existing) => !existing.closing && existing.message === item.message && item.createdAt - existing.createdAt < 2500)) {
        return previous
      }
      // Replace any previous ordinary non-action success/info toast so rapid operations never pile up
      const kept = previous.filter((existing) => {
        if (existing.closing) return false
        const existingOrdinary = !existing.action && (existing.kind ?? 'info') !== 'error' && existing.kind !== 'warning'
        if (isOrdinary && existingOrdinary) return false
        if (compact && existingOrdinary && !item.action && item.kind !== 'error') return false
        return true
      })
      const next = [...kept, item]
      const maxVisible = compact ? 2 : 2
      while (next.length > maxVisible) {
        const ordinary = next.findIndex((existing) => !existing.action && existing.kind !== 'error')
        if (ordinary >= 0) next.splice(ordinary, 1)
        else next.shift()
      }
      return next
    })
  }, [compact])

  const stackPositionClass =
    placement === 'top-center'
      ? 'top-[7px] left-1/2 -translate-x-1/2 items-center gap-1.5'
      : 'bottom-10 right-4 items-end gap-1.5'

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {!!items.length && createPortal(
        <div
          data-placement={placement}
          className={`mv-toast-stack fixed ${stackPositionClass} z-toast pointer-events-none flex max-w-[calc(100vw-2rem)] flex-col`}
        >
          {items.map((item) => <Toast key={item.id} item={item} dismiss={dismiss} placement={placement} compact={compact} />)}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ShowToastFn {
  return useContext(ToastContext)
}
