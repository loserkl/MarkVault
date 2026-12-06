import React, { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { usePresence } from '../hooks/usePresence'
import { IconButton } from './IconButton'
import { hasOpenPortalMenu } from './Menu'

// Module-level stack so Escape ONLY closes the topmost open Sheet or child modal (never parent + child together)
const openSheetStack: string[] = []
const sheetFocusSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], [contenteditable="true"]'

export function pushSheetLayer(id: string): void {
  const existing = openSheetStack.lastIndexOf(id)
  if (existing !== -1) openSheetStack.splice(existing, 1)
  openSheetStack.push(id)
}

export function popSheetLayer(id: string): void {
  const idx = openSheetStack.lastIndexOf(id)
  if (idx !== -1) openSheetStack.splice(idx, 1)
}

export function isTopSheetLayer(id: string): boolean {
  return openSheetStack[openSheetStack.length - 1] === id
}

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
    pushSheetLayer(sheetId)
    const prevActive = document.activeElement as HTMLElement | null

    const focusable = () => Array.from(panel.querySelectorAll<HTMLElement>(sheetFocusSelector))
      .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0 &&
        !el.closest('[inert]') && getComputedStyle(el).visibility === 'visible')

    const raf = requestAnimationFrame(() => {
      if (!isTopSheetLayer(sheetId) || panel.contains(document.activeElement)) return
      const candidates = focusable()
      const field = candidates.find((el) => el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select'))
      const target = field ?? candidates[0] ?? panel
      target.focus()
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (hasOpenPortalMenu()) return
      if (!isTopSheetLayer(sheetId)) return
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
      popSheetLayer(sheetId)
      if (prevActive?.isConnected && !panel.contains(prevActive) &&
          (document.activeElement === document.body || panel.contains(document.activeElement))) {
        prevActive.focus()
      }
    }
  }, [open, sheetId])

  const { present } = usePresence(open, 190)

  if (!present) return null

  const closing = !open

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      inert={closing}
      aria-hidden={closing || undefined}
      onClick={onClose}
      className={`fixed inset-0 ${zIndexClass} bg-overlay backdrop-blur-md flex items-center justify-center p-4 ${
        closing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'
      }`}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${widthClass} ${heightClass} bg-elevated rounded-2xl shadow-modal border border-separator-strong ring-1 ring-black/[0.04] dark:ring-white/[0.07] flex flex-col overflow-hidden ${
          closing ? 'mv-sheet-out' : 'mv-sheet-in'
        }`}
      >
        {!hideHeader && (
          <div
            className={`${
              subtitle ? 'min-h-[58px] py-2.5' : 'h-[52px]'
            } shrink-0 px-5 border-b border-separator bg-list/40 flex items-center justify-between gap-3`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {icon && (
                <span className="w-7 h-7 rounded-lg bg-accent-soft text-accent border border-accent/15 flex items-center justify-center shrink-0">
                  {icon}
                </span>
              )}
              <div className="min-w-0">
                <h3 className="text-headline text-primary truncate leading-snug">{title}</h3>
                {subtitle && (
                  <p className="text-caption text-secondary truncate mt-0.5 leading-snug">
                    {subtitle}
                  </p>
                )}
              </div>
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
          <div className="shrink-0 px-5 py-3 border-t border-separator bg-sidebar/55 flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
