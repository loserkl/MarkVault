import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react'
import { IconButton } from './IconButton'

export type ToastKind = 'info' | 'success' | 'warning' | 'error'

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
}

type ShowToastFn = (input: string | ToastInput) => void

const ToastContext = createContext<ShowToastFn>(() => {})
const kinds = {
  info: { Icon: Info, color: 'text-accent' },
  success: { Icon: CheckCircle2, color: 'text-success' },
  warning: { Icon: TriangleAlert, color: 'text-warning' },
  error: { Icon: AlertCircle, color: 'text-danger' }
}

function Toast({ item, dismiss }: { item: ToastItem; dismiss: (id: number) => void }) {
  const duration = item.durationMs ?? (item.action ? 6000 : 4000)
  const remaining = useRef(duration)
  const started = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { Icon, color } = kinds[item.kind ?? 'info']
  const pause = useCallback(() => {
    if (timer.current === null) return
    clearTimeout(timer.current)
    timer.current = null
    remaining.current = Math.max(0, remaining.current - (performance.now() - started.current))
  }, [])
  const resume = useCallback(() => {
    if (timer.current !== null) return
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
        if (!event.currentTarget.contains(document.activeElement)) resume()
      }}
      onFocus={pause}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) resume()
      }}
      className="pointer-events-auto max-w-lg py-2 pl-3 pr-1.5 rounded-xl mv-glass border border-separator-strong text-primary flex items-center gap-2 text-footnote mv-toast-in"
    >
      <Icon size={16} strokeWidth={1.75} className={`shrink-0 ${color}`} />
      <span className="break-words min-w-0">{item.message}</span>
      {item.action && (
        <button type="button" onClick={() => {
          dismiss(item.id)
          item.action?.onClick()
        }} className="mv-keyboard-focus ml-1 px-2 py-1 rounded-md bg-subtle hover:bg-subtle-hover text-accent font-medium shrink-0">
          {item.action.label}
        </button>
      )}
      <IconButton label="关闭通知" onClick={() => dismiss(item.id)}><X size={14} /></IconButton>
    </div>
  )
}

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([])
  const idRef = useRef(0)
  const dismiss = useCallback((id: number) => setItems((previous) => previous.filter((item) => item.id !== id)), [])
  const showToast = useCallback<ShowToastFn>((input) => {
    const item = { ...(typeof input === 'string' ? { message: input } : input), id: ++idRef.current }
    setItems((previous) => [...previous.slice(-2), item])
  }, [])

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {!!items.length && createPortal(
        <div className="fixed bottom-10 right-4 z-toast pointer-events-none flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2">
          {items.map((item) => <Toast key={item.id} item={item} dismiss={dismiss} />)}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ShowToastFn {
  return useContext(ToastContext)
}
