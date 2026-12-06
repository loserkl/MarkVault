import React, { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'
import { hasOpenPortalMenu } from './Menu'

// Module-level stack so Escape ONLY closes the topmost open Sheet (never parent + ConfirmDialog together)
const openSheetStack: string[] = []
const sheetFocusSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], [contenteditable="true"]'

interface SheetProps {
  open: boolean
  title?: string
  subtitle?: string
  icon?: React.ReactNode
  widthClass?: string
  heightClass?: string
  zIndexClass?: string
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
  zIndexClass = 'z-[70]',
  headerExtra,
  footer,
  hideHeader = false,
  onClose,
  children
}) => {
  const sheetId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    openSheetStack.push(sheetId)
    const prevActive = document.activeElement as HTMLElement | null

    const focusable = () => Array.from(panel.querySelectorAll<HTMLElement>(sheetFocusSelector))
      .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0 &&
        getComputedStyle(el).visibility === 'visible')

    const raf = requestAnimationFrame(() => {
      if (panel.contains(document.activeElement)) return
      const candidates = focusable()
      const field = candidates.find((el) => el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select'))
      const target = field ?? candidates[0] ?? panel
      target.focus()
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (hasOpenPortalMenu()) return
      if (openSheetStack[openSheetStack.length - 1] !== sheetId) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      } else if (e.key === 'Tab') {
        const candidates = focusable()
        const current = candidates.indexOf(document.activeElement as HTMLElement)
        if (current === -1 || (e.shiftKey ? current === 0 : current === candidates.length - 1)) {
          e.preventDefault()
          const next = e.shiftKey ? candidates.at(-1) : candidates[0]
          const target = next ?? panel
          target.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKeyDown, true)
      const idx = openSheetStack.lastIndexOf(sheetId)
      if (idx !== -1) openSheetStack.splice(idx, 1)
      if (prevActive?.isConnected && !panel.contains(prevActive) &&
          (document.activeElement === document.body || panel.contains(document.activeElement))) {
        prevActive.focus()
      }
    }
  }, [open, sheetId])

  if (!open) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className={`fixed inset-0 ${zIndexClass} bg-overlay backdrop-blur-sm flex items-center justify-center p-4 mv-backdrop-in`}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${widthClass} ${heightClass} bg-elevated rounded-2xl shadow-modal border border-separator-strong ring-1 ring-black/[0.04] dark:ring-white/[0.06] flex flex-col overflow-hidden mv-sheet-in`}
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
