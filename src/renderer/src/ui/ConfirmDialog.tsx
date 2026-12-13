// 确认结果以 Promise 返回，关闭或取消时解析为 false。
import React, { createContext, useCallback, useContext, useId, useRef, useState } from 'react'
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
  const titleId = useId()
  const messageId = useId()
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const [open, setOpen] = useState(false)
  const pending = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback<ConfirmFn>((opts) => {
    if (pending.current) {
      return Promise.resolve(false)
    }
    return new Promise<boolean>((resolve) => {
      pending.current = resolve
      setOptions(opts)
      setOpen(true)
    })
  }, [])

  const finish = (ok: boolean): void => {
    const resolve = pending.current
    if (!resolve) {
      return
    }
    pending.current = null
    setOpen(false)
    resolve(ok)
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {options !== null && (
        <Sheet
          open={open}
          title={options.title}
          size="sm"
          role="alertdialog"
          labelledBy={titleId}
          describedBy={messageId}
          zIndexClass="z-confirm"
          hideHeader
          resizable={false}
          onClose={() => finish(false)}
          footer={
            <>
              <Button variant="secondary" size="md" data-initial-focus onClick={() => finish(false)}>
                {options.cancelText || '取消'}
              </Button>
              <Button
                variant={options.destructive ? 'destructive' : 'primary'}
                size="md"
                onClick={() => finish(true)}
              >
                {options.confirmText || '确认'}
              </Button>
            </>
          }
        >
          <div className="p-5 flex items-start gap-3 overflow-y-auto mv-thin-scroll">
            {options.destructive && (
              <div className="w-8 h-8 rounded-lg bg-danger-soft text-danger flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" strokeWidth={1.75} />
              </div>
            )}
            <div className="space-y-1 min-w-0">
              <div id={titleId} className="text-headline text-primary break-words">{options.title}</div>
              <p id={messageId} className="text-body text-secondary leading-relaxed whitespace-pre-line break-words">
                {options.message}
              </p>
            </div>
          </div>
        </Sheet>
      )}
    </ConfirmContext.Provider>
  )
}

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext)
}
