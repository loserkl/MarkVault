// 鼠标悬停或键盘聚焦提示时暂停计时，离开后继续。
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react'
import { CloseButton } from './ControlButtons'
import { Button } from './Button'

export type ToastKind = 'info' | 'success' | 'warning' | 'error'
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
  info: { Icon: Info, color: 'text-accent', accentVar: 'var(--mv-fill-accent)' },
  success: { Icon: CheckCircle2, color: 'text-success', accentVar: 'var(--mv-fill-success)' },
  warning: { Icon: TriangleAlert, color: 'text-warning', accentVar: 'var(--mv-fill-warning)' },
  error: { Icon: AlertCircle, color: 'text-danger', accentVar: 'var(--mv-fill-danger)' }
}

function Toast({
  item,
  dismiss,
  placement
}: {
  item: ToastItem
  dismiss: (id: number) => void
  placement: ToastPlacement
}) {
  const duration = item.durationMs ?? (item.action ? 6000 : 4000)
  const remaining = useRef(duration)
  const started = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { Icon, color, accentVar } = kinds[item.kind ?? 'info']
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
      role={item.kind === 'error' ? 'alert' : 'status'}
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
      className={`mv-toast-card titlebar-no-drag relative overflow-hidden pointer-events-auto ${
        placement === 'top-center' ? 'max-w-[min(28rem,calc(100vw-2rem))]' : 'max-w-lg'
      } py-2 pl-3 pr-1.5 rounded-xl mv-glass border border-separator-strong text-primary flex items-center gap-2 text-footnote ${item.closing ? 'mv-toast-out' : 'mv-toast-in'}`}
    >
      <Icon size={16} strokeWidth={1.75} className={`shrink-0 ${color}`} />
      <span className="break-words min-w-0" title={item.message}>{item.message}</span>
      {item.action && (
        <Button size="xs" variant="plain" onClick={() => {
          dismiss(item.id)
          item.action?.onClick()
        }} className="ml-1">
          {item.action.label}
        </Button>
      )}
      <CloseButton label="关闭通知" onClick={() => dismiss(item.id)} />
      <span aria-hidden="true" className="mv-toast-progress" />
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
    const item = { ...(typeof input === 'string' ? { message: input } : input), id: ++idRef.current, createdAt: Date.now() }
    if (compact && !item.action && item.kind === 'success') item.durationMs ??= 2200
    setItems((previous) => {
      if (!item.action && previous.some((existing) => existing.message === item.message && item.createdAt - existing.createdAt < 2000)) return previous
      const next = [...previous.filter((existing) => !existing.closing && (!compact || item.action || existing.action || existing.kind === 'error')), item]
      while (next.length > 3) {
        const ordinary = next.findIndex((existing) => !existing.action)
        if (ordinary < 0) break
        next.splice(ordinary, 1)
      }
      return next
    })
  }, [compact])

  const stackPositionClass =
    placement === 'top-center'
      ? 'top-[52px] left-1/2 -translate-x-1/2 items-center gap-1.5'
      : 'bottom-10 right-4 items-end gap-2'

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {!!items.length && createPortal(
        <div
          data-placement={placement}
          className={`mv-toast-stack fixed ${stackPositionClass} z-toast pointer-events-none flex max-w-[calc(100vw-2rem)] flex-col`}
        >
          {items.map((item) => <Toast key={item.id} item={item} dismiss={dismiss} placement={placement} />)}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ShowToastFn {
  return useContext(ToastContext)
}
