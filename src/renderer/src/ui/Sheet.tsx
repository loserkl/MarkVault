import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, Minimize2, X } from 'lucide-react'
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

function readStoredMaximized(key?: string): boolean {
  if (!key) return false
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function isEditableElement(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase()
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(type)
  }
  return false
}

interface SheetProps {
  open: boolean
  side?: 'center' | 'right'
  title?: string
  subtitle?: string
  icon?: React.ReactNode
  widthClass?: string
  heightClass?: string
  zIndexClass?: string
  headerExtra?: React.ReactNode
  footer?: React.ReactNode
  hideHeader?: boolean
  /** Click on dimmed backdrop closes modal (default true; set false for heavy workbenches to avoid accidental dismiss) */
  closeOnBackdrop?: boolean
  /** When true, pressing Escape while typing inside an input/textarea blurs the field first instead of closing the modal immediately */
  preventEscInEditable?: boolean
  /** Show a Maximize / Restore button in the header and support header double-click + ⌘⇧M */
  maximizable?: boolean
  /** Optional localStorage key to remember and share maximized state across related modals */
  maximizeStorageKey?: string
  onClose: () => void
  children: React.ReactNode
}

export const Sheet: React.FC<SheetProps> = ({
  open,
  side = 'center',
  title,
  subtitle,
  icon,
  widthClass = 'max-w-2xl',
  heightClass = 'max-h-[86vh]',
  zIndexClass = 'z-modal',
  headerExtra,
  footer,
  hideHeader = false,
  closeOnBackdrop = true,
  preventEscInEditable = false,
  maximizable = false,
  maximizeStorageKey,
  onClose,
  children
}) => {
  const sheetId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const [maximized, setMaximized] = useState<boolean>(() =>
    maximizable ? readStoredMaximized(maximizeStorageKey) : false
  )
  const [backdropNudge, setBackdropNudge] = useState(false)
  const nudgeTimerRef = useRef<number | null>(null)

  // Re-sync stored maximized state whenever sheet opens (so switching between plugin modals keeps exact size)
  useEffect(() => {
    if (!open || !maximizable) return
    setMaximized(readStoredMaximized(maximizeStorageKey))
  }, [open, maximizable, maximizeStorageKey])

  useEffect(() => {
    return () => {
      if (nudgeTimerRef.current) window.clearTimeout(nudgeTimerRef.current)
    }
  }, [])

  const toggleMaximized = useCallback(() => {
    if (!maximizable) return
    setMaximized((prev) => {
      const next = !prev
      if (maximizeStorageKey) {
        try {
          localStorage.setItem(maximizeStorageKey, next ? '1' : '0')
        } catch {
          // ignore
        }
      }
      return next
    })
  }, [maximizable, maximizeStorageKey])

  const triggerBackdropNudge = useCallback(() => {
    setBackdropNudge(true)
    if (nudgeTimerRef.current) window.clearTimeout(nudgeTimerRef.current)
    nudgeTimerRef.current = window.setTimeout(() => setBackdropNudge(false), 240)
  }, [])

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    pushSheetLayer(sheetId)
    const prevActive = document.activeElement as HTMLElement | null

    const focusable = () =>
      Array.from(panel.querySelectorAll<HTMLElement>(sheetFocusSelector)).filter(
        (el) =>
          el.tabIndex >= 0 &&
          !el.matches(':disabled') &&
          el.getClientRects().length > 0 &&
          !el.closest('[inert]') &&
          getComputedStyle(el).visibility === 'visible'
      )

    const raf = requestAnimationFrame(() => {
      if (!isTopSheetLayer(sheetId) || panel.contains(document.activeElement)) return
      const candidates = focusable()
      const field = candidates.find((el) =>
        el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select')
      )
      const target = field ?? candidates[0] ?? panel
      target.focus()
    })

    // Listen in bubble phase so inner inputs (search box, inline rename, textarea Tab indent)
    // get first chance to handle Escape / Tab via preventDefault() before Sheet intercepts them.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.defaultPrevented) return
      if (hasOpenPortalMenu()) return
      if (!isTopSheetLayer(sheetId)) return

      if (maximizable && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        e.stopPropagation()
        toggleMaximized()
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        const activeEl = document.activeElement
        if (preventEscInEditable && activeEl && panel.contains(activeEl) && isEditableElement(activeEl)) {
          ;(activeEl as HTMLElement).blur()
          panel.focus()
          return
        }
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
    window.addEventListener('keydown', onKeyDown, false)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKeyDown, false)
      popSheetLayer(sheetId)
      if (
        prevActive?.isConnected &&
        !panel.contains(prevActive) &&
        (document.activeElement === document.body || panel.contains(document.activeElement))
      ) {
        prevActive.focus()
      }
    }
  }, [open, sheetId, maximizable, preventEscInEditable, toggleMaximized])

  const { present } = usePresence(open, 190)

  if (!present) return null

  const closing = !open
  const isMax = maximizable && maximized

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      inert={closing}
      aria-hidden={closing || undefined}
      onClick={() => {
        if (closeOnBackdrop) onClose()
        else triggerBackdropNudge()
      }}
      className={`fixed inset-0 ${zIndexClass} bg-overlay backdrop-blur-[2px] flex items-center ${side === 'right' ? 'justify-end' : 'justify-center'} transition-[padding] duration-150 ${
        isMax ? 'p-2.5' : side === 'right' ? 'p-0' : 'p-4'
      } ${closing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'}`}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`mv-dialog-surface w-full ${
          isMax ? 'max-w-none h-full' : `${widthClass} ${heightClass}`
        } flex flex-col overflow-hidden transition-[box-shadow,transform] duration-150 ${
          backdropNudge ? 'ring-2 ring-accent/50 scale-[1.003]' : ''
        } ${side === 'right' ? 'mv-side-sheet' : ''} ${closing ? 'mv-sheet-out' : 'mv-sheet-in'}`}
      >
        {!hideHeader && (
          <div
            onDoubleClick={(e) => {
              if (!maximizable) return
              const target = e.target as HTMLElement | null
              if (target?.closest('button, input, select, textarea, a, [role="button"], [role="tab"]')) {
                return
              }
              toggleMaximized()
            }}
            className={`mv-dialog-heading ${
              subtitle ? 'min-h-[56px] py-2' : 'h-[52px]'
            } shrink-0 px-4 sm:px-5 border-b border-separator flex items-center justify-between gap-3`}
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
            <div className="flex items-center gap-1.5 shrink-0">
              {headerExtra}
              {maximizable && (
                <IconButton
                  label={isMax ? '还原窗口大小' : '最大化窗口'}
                  shortcut="Mod+Shift+M"
                  onClick={toggleMaximized}
                >
                  {isMax ? (
                    <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </IconButton>
              )}
              <IconButton
                label={preventEscInEditable ? '关闭（编辑外按 Esc）' : '关闭'}
                shortcut="Esc"
                onClick={onClose}
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>

        {footer && (
          <div className="mv-dialog-footer shrink-0 px-5 py-3 border-t border-separator flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
