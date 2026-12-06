import React, { createContext, useCallback, useContext, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Sheet } from './Sheet'
import { Button } from './Button'

export interface ConfirmOptions {
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  destructive?: boolean
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn>(async () => false)

export const ConfirmProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<{
    opts: ConfirmOptions
    resolve: (ok: boolean) => void
  } | null>(null)

  const confirm = useCallback<ConfirmFn>((opts) => {
    return new Promise<boolean>((resolve) => {
      setState({ opts, resolve })
    })
  }, [])

  const finish = (ok: boolean) => {
    if (!state) return
    const { resolve } = state
    setState(null)
    resolve(ok)
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Sheet
        open={Boolean(state)}
        title={state?.opts.title}
        widthClass="max-w-sm"
        zIndexClass="z-[80]"
        hideHeader
        onClose={() => finish(false)}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => finish(false)}>
              {state?.opts.cancelText || '取消'}
            </Button>
            <Button
              variant={state?.opts.destructive ? 'destructive' : 'primary'}
              size="sm"
              onClick={() => finish(true)}
            >
              {state?.opts.confirmText || '确认'}
            </Button>
          </>
        }
      >
        {state && (
          <div className="p-5 flex items-start gap-3">
            {state.opts.destructive && (
              <div className="w-8 h-8 rounded-lg bg-danger-soft text-danger flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" strokeWidth={1.75} />
              </div>
            )}
            <div className="space-y-1 min-w-0">
              <div className="text-headline text-primary">{state.opts.title}</div>
              <p className="text-footnote text-secondary leading-relaxed whitespace-pre-line">
                {state.opts.message}
              </p>
            </div>
          </div>
        )}
      </Sheet>
    </ConfirmContext.Provider>
  )
}

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext)
}
