import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, AlertCircle } from 'lucide-react'

export type ToastKind = 'info' | 'success' | 'error'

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

interface ToastItem {
  id: number
  message: string
  kind: ToastKind
  action?: ToastAction
}

type ShowToastFn = (input: string | ToastInput) => void

const ToastContext = createContext<ShowToastFn>(() => {})

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [item, setItem] = useState<ToastItem | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idRef = useRef(1)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const dismiss = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setItem(null)
  }, [])

  const showToast = useCallback<ShowToastFn>(
    (input) => {
      const normalized: ToastInput =
        typeof input === 'string' ? { message: input, kind: 'info' } : input
      const kind: ToastKind = normalized.kind ?? 'info'
      const duration = normalized.durationMs ?? (kind === 'error' ? 6000 : 3200)

      if (timerRef.current) clearTimeout(timerRef.current)
      const id = ++idRef.current
      setItem({
        id,
        message: normalized.message,
        kind,
        action: normalized.action
      })
      timerRef.current = setTimeout(() => {
        setItem((curr) => (curr && curr.id === id ? null : curr))
      }, duration)
    },
    []
  )

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {item &&
        createPortal(
          <div className="fixed bottom-7 left-1/2 -translate-x-1/2 z-[95] pointer-events-none px-4">
            <div
              key={item.id}
              role="status"
              aria-live="polite"
              className="pointer-events-auto max-w-lg pl-3.5 pr-3 py-2 rounded-xl mv-glass border border-separator-strong ring-1 ring-black/[0.04] dark:ring-white/[0.08] text-primary flex items-center gap-2.5 text-footnote font-medium mv-toast-in"
            >
              {item.kind === 'success' && (
                <CheckCircle2 className="w-4 h-4 text-success shrink-0 mv-check-pop" strokeWidth={1.85} />
              )}
              {item.kind === 'error' && (
                <AlertCircle className="w-4 h-4 text-danger shrink-0 mv-check-pop" strokeWidth={1.85} />
              )}
              <span className="truncate">{item.message}</span>
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    const fn = item.action!.onClick
                    dismiss()
                    fn()
                  }}
                  className="ml-1 px-2.5 py-1 rounded-md bg-subtle hover:bg-subtle-hover border border-separator text-accent text-caption font-medium transition-colors active:scale-95 shrink-0"
                >
                  {item.action.label}
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </ToastContext.Provider>
  )
}

export function useToast(): ShowToastFn {
  return useContext(ToastContext)
}
