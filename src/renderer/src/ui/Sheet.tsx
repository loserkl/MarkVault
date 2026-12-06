import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'

interface SheetProps {
  open: boolean
  title?: string
  subtitle?: string
  icon?: React.ReactNode
  widthClass?: string
  heightClass?: string
  headerExtra?: React.ReactNode
  footer?: React.ReactNode
  hideHeader?: boolean
  onClose: () => void
  children: React.ReactNode
}

export const Sheet: React.FC<SheetProps> = ({
  open,
  title,
  subtitle,
  icon,
  widthClass = 'max-w-2xl',
  heightClass = 'max-h-[86vh]',
  headerExtra,
  footer,
  hideHeader = false,
  onClose,
  children
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const prevActive = document.activeElement as HTMLElement | null

    const raf = requestAnimationFrame(() => {
      const target = panelRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])'
      )
      target?.focus()
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKeyDown, true)
      prevActive?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-overlay backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${widthClass} ${heightClass} bg-elevated rounded-xl shadow-modal border border-separator-strong flex flex-col overflow-hidden mv-animate-in`}
      >
        {!hideHeader && (
          <div className="h-12 shrink-0 px-5 border-b border-separator flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {icon && <span className="text-secondary shrink-0">{icon}</span>}
              <h3 className="text-headline text-primary truncate">{title}</h3>
              {subtitle && <span className="text-footnote text-secondary truncate">{subtitle}</span>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {headerExtra}
              <IconButton label="关闭" shortcut="Esc" onClick={onClose}>
                <X className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>

        {footer && (
          <div className="shrink-0 px-5 py-3 border-t border-separator bg-sidebar/50 flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
