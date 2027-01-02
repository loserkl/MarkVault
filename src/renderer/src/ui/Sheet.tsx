import React, { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, Maximize2, Minimize2, Minus, Pin } from 'lucide-react'
import { usePresence } from '../hooks/usePresence'
import { IconButton } from './IconButton'
import { CloseButton } from './ControlButtons'
import { closeExternalPortalMenus, hasOpenPortalMenu } from './Menu'
import { dismissActiveTooltip } from './Tooltip'
import { ResizeHandles, useModalResize } from './ResizableModal'
import type { PageGuideContent } from '../data/pageGuides'
import { isPageGuideTourOpen, PageGuide, PageGuideScopeContext, popPageGuideScope, pushPageGuideScope } from './PageGuide'

export interface StandalonePluginWindowContextValue {
  standalone: boolean
  pinned: boolean
  maximized: boolean
  visible: boolean
  revealSeq: number
  onTogglePin: () => void
  onMinimizeWindow?: () => void
  onToggleMaximize: () => void
  onCloseWindow: () => void
}

export const StandalonePluginContext =
  React.createContext<StandalonePluginWindowContextValue | null>(null)

// Module-level stack so Escape ONLY closes the topmost open Sheet or child modal (never parent + child together)
const openSheetStack: string[] = []
// Track modal sheets that actually render an overlay backdrop (excludes standalone full-window roots)
const openOverlayStack: string[] = []
const sheetFocusSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], [contenteditable="true"]'

export function pushSheetLayer(id: string, hasOverlay = true): void {
  const existing = openSheetStack.lastIndexOf(id)
  if (existing !== -1) openSheetStack.splice(existing, 1)
  openSheetStack.push(id)
  if (hasOverlay) {
    const ovIdx = openOverlayStack.lastIndexOf(id)
    if (ovIdx !== -1) openOverlayStack.splice(ovIdx, 1)
    openOverlayStack.push(id)
  }
}

export function popSheetLayer(id: string): void {
  const idx = openSheetStack.lastIndexOf(id)
  if (idx !== -1) openSheetStack.splice(idx, 1)
  const ovIdx = openOverlayStack.lastIndexOf(id)
  if (ovIdx !== -1) openOverlayStack.splice(ovIdx, 1)
}

export function isTopSheetLayer(id: string): boolean {
  return openSheetStack[openSheetStack.length - 1] === id
}

export function isModalOpen(): boolean {
  return openOverlayStack.length > 0
}

const sheetWidths = {
  sm: 'max-w-[400px]', md: 'max-w-[560px]', lg: 'max-w-[720px]', xl: 'max-w-[min(960px,90vw)]',
  workbench: 'max-w-[1220px] w-[94vw]'
}

const sheetMinSizes: Record<keyof typeof sheetWidths, { w: number; h: number }> = {
  sm: { w: 300, h: 160 },
  md: { w: 360, h: 240 },
  lg: { w: 420, h: 280 },
  xl: { w: 520, h: 340 },
  workbench: { w: 560, h: 360 }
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

function canFocusInSheet(el: HTMLElement): boolean {
  return !el.matches(':disabled') && el.getClientRects().length > 0 &&
    !el.closest('[inert]') && getComputedStyle(el).visibility === 'visible'
}

function getSheetTabStops(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(sheetFocusSelector))
    .filter((el) => el.tabIndex >= 0 && canFocusInSheet(el))
}

// Opening a sheet needs one target. Only Tab navigation needs the full list of
// visible controls (potentially hundreds in clipboard history or plugin lists).
function initialSheetFocus(panel: HTMLElement): HTMLElement {
  for (const el of panel.querySelectorAll<HTMLElement>('[data-initial-focus]')) {
    if (canFocusInSheet(el)) return el
  }
  for (const el of panel.querySelectorAll<HTMLElement>(sheetFocusSelector)) {
    if (el.tabIndex < 0) continue
    if (!isEditableElement(el)) continue
    if (canFocusInSheet(el)) return el
  }
  return panel
}

export interface SheetProps {
  size?: keyof typeof sheetWidths
  variant?: 'lightbox'
  role?: 'dialog' | 'alertdialog'
  labelledBy?: string
  describedBy?: string
  open: boolean
  side?: 'center' | 'right'
  title?: string
  subtitle?: string
  icon?: React.ReactNode
  iconCategory?: 'developer' | 'data' | 'text' | 'format'
  widthClass?: string
  heightClass?: string
  zIndexClass?: string
  headerExtra?: React.ReactNode
  pageGuide?: PageGuideContent
  /** When true, keeps PageGuide registered for menu-driven launch without taking a header icon slot */
  hideHeaderPageGuide?: boolean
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
  /** Allow free drag resizing on edges & corners (defaults to true except lightbox) */
  resizable?: boolean
  /** Optional localStorage key to remember resized width/height */
  resizeStorageKey?: string
  /** Whether the outer rounded surface clips children with overflow:hidden (set false when children round their own corners so inner scrollers stay on 1 RenderPass without an RRect offscreen mask) */
  clipSurface?: boolean
  minWidth?: number
  minHeight?: number
  /** When inside mainWindow, show a 1-click pop-out button to detach this plugin into an independent window */
  popoutPluginId?: string
  /** Optional custom tooltip / aria-label for the header close button */
  closeLabel?: string
  onClose: () => void
  children: React.ReactNode
}

export const Sheet: React.FC<SheetProps> = ({
  open,
  side = 'center',
  size = 'lg',
  variant,
  role = 'dialog',
  labelledBy,
  describedBy,
  title,
  subtitle,
  icon,
  iconCategory,
  widthClass,
  heightClass,
  zIndexClass = 'z-modal',
  headerExtra,
  pageGuide,
  hideHeaderPageGuide = false,
  footer,
  hideHeader = false,
  closeOnBackdrop = true,
  preventEscInEditable = false,
  maximizable = false,
  maximizeStorageKey,
  resizable,
  resizeStorageKey,
  clipSurface = true,
  minWidth,
  minHeight,
  popoutPluginId,
  closeLabel,
  onClose,
  children
}) => {
  const sheetId = useId()
  const standaloneCtx = useContext(StandalonePluginContext)
  const [nested, setNested] = useState(() => open && isModalOpen())
  const isStandaloneRoot = Boolean(
    standaloneCtx?.standalone && popoutPluginId && role === 'dialog' && variant !== 'lightbox'
  )
  const standaloneVisible = standaloneCtx?.visible
  const standaloneRevealSeq = standaloneCtx?.revealSeq ?? 0
  const toggleStandaloneMaximize = standaloneCtx?.onToggleMaximize
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  if (open && !wasOpenRef.current) previousFocusRef.current = document.activeElement as HTMLElement | null
  wasOpenRef.current = open
  const panelRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const [maximized, setMaximized] = useState<boolean>(() =>
    maximizable ? readStoredMaximized(maximizeStorageKey) : false
  )
  const [backdropNudge, setBackdropNudge] = useState(false)
  const nudgeTimerRef = useRef<number | null>(null)

  // Re-sync stored maximized state BEFORE paint whenever sheet opens or switches plugin key
  useLayoutEffect(() => {
    if (!open || !maximizable) return
    setMaximized(readStoredMaximized(maximizeStorageKey))
  }, [open, maximizable, maximizeStorageKey])

  useEffect(() => {
    return () => {
      if (nudgeTimerRef.current) window.clearTimeout(nudgeTimerRef.current)
    }
  }, [])

  const setMaximizedStored = useCallback(
    (next: boolean) => {
      setMaximized(next)
      if (maximizeStorageKey) {
        try {
          localStorage.setItem(maximizeStorageKey, next ? '1' : '0')
        } catch {
          // ignore
        }
      }
    },
    [maximizeStorageKey]
  )

  const toggleMaximized = useCallback(() => {
    if (isStandaloneRoot && toggleStandaloneMaximize) {
      toggleStandaloneMaximize()
      return
    }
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
  }, [isStandaloneRoot, toggleStandaloneMaximize, maximizable, maximizeStorageKey])

  const canResize = isStandaloneRoot ? false : (resizable ?? variant !== 'lightbox')
  const resizeAnchor = side === 'right' ? 'right' : 'center'
  const effectiveResizeKey =
    resizeStorageKey ?? (canResize && role === 'dialog' && title ? `mv:sheetSize:${title}` : undefined)
  const effectiveMinW = minWidth ?? (side === 'right' ? 280 : sheetMinSizes[size].w)
  const effectiveMinH = minHeight ?? sheetMinSizes[size].h
  const backdropDownRef = useRef(false)

  const handleUnmaximizeForResize = useCallback(() => {
    setMaximizedStored(false)
  }, [setMaximizedStored])

  const { customRect, justResizedRef, startResize, resetSize } = useModalResize({
    open,
    enabled: canResize,
    anchor: resizeAnchor,
    minW: effectiveMinW,
    minH: effectiveMinH,
    storageKey: effectiveResizeKey,
    panelRef,
    isMaximized: maximizable && maximized,
    onUnmaximize: handleUnmaximizeForResize
  })

  const triggerBackdropNudge = useCallback(() => {
    setBackdropNudge(true)
    if (nudgeTimerRef.current) window.clearTimeout(nudgeTimerRef.current)
    nudgeTimerRef.current = window.setTimeout(() => setBackdropNudge(false), 240)
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    setNested(!isStandaloneRoot && isModalOpen())
    pushSheetLayer(sheetId, !isStandaloneRoot)
    if (!isStandaloneRoot) {
      closeExternalPortalMenus(panel)
      pushPageGuideScope(sheetId)
    }
    return () => {
      popSheetLayer(sheetId)
      if (!isStandaloneRoot) popPageGuideScope(sheetId)
    }
  }, [open, sheetId, isStandaloneRoot])

  // Resolve focus before the first visible frame, including when a prewarmed window is opened.
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!open || !panel || !isTopSheetLayer(sheetId) || isPageGuideTourOpen()) return
    if (isStandaloneRoot && !standaloneVisible) return
    const activeEl = document.activeElement as HTMLElement | null
    const activeInHeading = Boolean(activeEl?.closest('.mv-dialog-heading'))
    if (standaloneRevealSeq === 0 && activeEl && panel.contains(activeEl) && !activeInHeading) return

    const target = initialSheetFocus(panel)
    if (!isEditableElement(target)) {
      panel.dataset.suppressAutoFocusRing = 'true'
    } else {
      delete panel.dataset.suppressAutoFocusRing
    }
    dismissActiveTooltip()
    if (document.activeElement !== target) target.focus({ preventScroll: true })
  }, [open, isStandaloneRoot, sheetId, standaloneVisible, standaloneRevealSeq])

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    const prevActive = previousFocusRef.current

    // Listen in bubble phase so inner inputs (search box, inline rename, textarea Tab indent)
    // get first chance to handle Escape / Tab via preventDefault() before Sheet intercepts them.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.defaultPrevented) return
      if (hasOpenPortalMenu()) return
      if (!isTopSheetLayer(sheetId)) return

      if (
        panel.dataset.suppressAutoFocusRing === 'true' &&
        (e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')
      ) {
        delete panel.dataset.suppressAutoFocusRing
      }

      if (maximizable && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        e.stopPropagation()
        toggleMaximized()
        return
      }

      if (e.key === 'Escape') {
        if (document.querySelector('[data-hotkey-recording="true"]')) return
        e.preventDefault()
        e.stopPropagation()
        const activeEl = document.activeElement
        if (preventEscInEditable && activeEl && panel.contains(activeEl) && isEditableElement(activeEl)) {
          panel.focus({ preventScroll: true })
          return
        }
        onCloseRef.current()
      } else if (e.key === 'Tab') {
        const candidates = getSheetTabStops(panel)
        const current = candidates.indexOf(document.activeElement as HTMLElement)
        if (current === -1 || (e.shiftKey ? current === 0 : current === candidates.length - 1)) {
          e.preventDefault()
          const next = e.shiftKey ? candidates.at(-1) : candidates[0]
          const target = next ?? panel
          if (document.activeElement !== target) target.focus({ preventScroll: true })
        }
      }
    }
    const onWindowFocus = () => {
      if (!isTopSheetLayer(sheetId) || isPageGuideTourOpen()) return
      const activeEl = document.activeElement as HTMLElement | null
      if (
        activeEl &&
        activeEl.closest('.mv-dialog-heading') &&
        panel.contains(activeEl) &&
        !isEditableElement(activeEl)
      ) {
        panel.dataset.suppressAutoFocusRing = 'true'
        panel.focus({ preventScroll: true })
        dismissActiveTooltip()
      }
    }
    window.addEventListener('keydown', onKeyDown, false)
    window.addEventListener('focus', onWindowFocus)
    return () => {
      window.removeEventListener('keydown', onKeyDown, false)
      window.removeEventListener('focus', onWindowFocus)
      if (
        prevActive?.isConnected &&
        !panel.contains(prevActive) &&
        (document.activeElement === document.body || panel.contains(document.activeElement))
      ) {
        prevActive.focus({ preventScroll: true })
      }
    }
  }, [open, sheetId, maximizable, preventEscInEditable, toggleMaximized])

  const { present } = usePresence(open, 165)

  if (!present) return null

  const closing = !open
  const isMax = isStandaloneRoot ? Boolean(standaloneCtx?.maximized) : maximizable && maximized
  const hasCustomSize = Boolean(canResize && customRect && !isMax && variant !== 'lightbox')

  if (isStandaloneRoot && standaloneCtx) {
    return (
      <div
        ref={panelRef}
        data-page-guide-surface
        tabIndex={-1}
        role={role}
        aria-label={labelledBy ? undefined : title}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="mv-plugin-shell fixed inset-0 flex flex-col bg-window overflow-hidden outline-none"
      >
        {!hideHeader && (
          <div
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement | null
              if (target?.closest('button, input, select, textarea, a, [role="button"], [role="tab"]')) {
                return
              }
              standaloneCtx.onToggleMaximize()
            }}
            className="titlebar-drag select-none mv-dialog-heading mv-plugin-header shrink-0"
          >
            <div
              data-has-subtitle={subtitle ? 'true' : undefined}
              className="mv-plugin-header-inner flex w-full min-w-0 items-center justify-between"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {icon && (
                  <span
                    data-plugin-category={iconCategory}
                    className="mv-plugin-badge w-7 h-7"
                  >
                    {icon}
                  </span>
                )}
                <div className="min-w-0">
                  <h3 className="text-callout font-semibold tracking-[-0.015em] text-primary truncate leading-snug">{title}</h3>
                  {subtitle && (
                    <p className="mv-plugin-subtitle text-caption text-secondary truncate leading-snug">
                      {subtitle}
                    </p>
                  )}
                </div>
              </div>
              <div className="titlebar-no-drag flex min-w-0 shrink-0 items-center gap-1.5">
                {headerExtra}
                {pageGuide && (
                  <PageGuide
                    size="xs"
                    guide={pageGuide}
                    active={open && standaloneCtx.visible}
                    scope={null}
                    hideTrigger={hideHeaderPageGuide}
                    externalAnchorEl={panelRef.current}
                  />
                )}
                <div className="mv-window-controls shrink-0">
                  <IconButton
                    size="xs"
                    label={standaloneCtx.pinned ? '取消窗口置顶' : '置顶窗口（悬浮在所有应用最前）'}
                    active={standaloneCtx.pinned}
                    onClick={standaloneCtx.onTogglePin}
                  >
                    <Pin
                      className={`w-3.5 h-3.5 ${standaloneCtx.pinned ? 'fill-current' : ''}`}
                      strokeWidth={1.75}
                    />
                  </IconButton>
                  {standaloneCtx.onMinimizeWindow && (
                    <IconButton
                      size="xs"
                      label="最小化窗口"
                      onClick={standaloneCtx.onMinimizeWindow}
                    >
                      <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                  <IconButton
                    size="xs"
                    label={standaloneCtx.maximized ? '还原窗口大小' : '最大化窗口'}
                    shortcut="Mod+Shift+M"
                    onClick={standaloneCtx.onToggleMaximize}
                  >
                    {standaloneCtx.maximized ? (
                      <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                  <CloseButton size="xs" label={closeLabel} onClick={onClose} />
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="mv-sheet-body flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>

        {footer && (
          <div className="mv-dialog-footer shrink-0 px-5 py-3 border-t border-separator flex flex-wrap items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    )
  }

  const panelSizeClass =
    isMax || variant === 'lightbox'
      ? 'w-full max-w-none h-full'
      : hasCustomSize
        ? side === 'right'
          ? 'max-w-none h-full'
          : 'max-w-none max-h-none'
        : `w-full ${widthClass ?? sheetWidths[size]} ${
            heightClass ?? (size === 'workbench' ? 'h-[86vh]' : 'max-h-[86vh]')
          }`

  const panelInlineStyle: React.CSSProperties | undefined =
    hasCustomSize && customRect
      ? side === 'right'
        ? { width: `${customRect.width}px` }
        : {
            width: `${customRect.width}px`,
            height: `${customRect.height}px`,
            transform:
              customRect.offsetX || customRect.offsetY
                ? `translate3d(${customRect.offsetX}px, ${customRect.offsetY}px, 0)`
                : undefined
          }
      : undefined

  return createPortal(
    <div
      role={role}
      aria-modal="true"
      aria-label={labelledBy ? undefined : title}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      inert={closing}
      aria-hidden={closing || undefined}
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (!isTopSheetLayer(sheetId)) return
        if (justResizedRef.current) return
        if (!backdropDownRef.current || e.target !== e.currentTarget) return
        backdropDownRef.current = false
        if (closeOnBackdrop) onClose()
        else triggerBackdropNudge()
      }}
      className={`fixed inset-0 ${nested && zIndexClass === 'z-modal' ? 'z-modal-nested' : zIndexClass} flex items-center ${side === 'right' ? 'justify-end' : 'justify-center'} ${
        isMax ? 'p-2.5' : side === 'right' || hasCustomSize ? 'p-0' : 'p-4'
      } ${closing ? 'pointer-events-none' : ''}`}
    >
      {!nested && (
        <div
          aria-hidden="true"
          className={`mv-overlay pointer-events-none absolute inset-0 ${closing ? 'mv-backdrop-out' : 'mv-backdrop-in'}`}
        />
      )}
      <div
        ref={panelRef}
        data-page-guide-surface
        tabIndex={-1}
        style={panelInlineStyle}
        onClick={(e) => e.stopPropagation()}
        className={`mv-dialog-surface relative shrink-0 outline-none ${panelSizeClass} ${variant === 'lightbox' ? 'mv-lightbox-surface' : ''} ${(maximizable || canResize) && variant !== 'lightbox' ? 'mv-sheet-maximizable' : ''} flex flex-col ${clipSurface ? 'overflow-hidden' : 'overflow-visible'} ${
          backdropNudge ? 'transition-transform duration-[var(--mv-dur-fast)] outline outline-2 outline-accent/50 scale-[1.003]' : ''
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
              size === 'workbench'
                ? 'mv-plugin-header'
                : `${subtitle ? 'h-[50px]' : 'h-[44px]'} border-b border-separator`
            } shrink-0`}
          >
            <div
              data-has-subtitle={size === 'workbench' && subtitle ? 'true' : undefined}
              className={`${
                size === 'workbench' ? 'mv-plugin-header-inner' : 'h-full gap-3 px-5'
              } flex w-full min-w-0 items-center justify-between`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {icon && (
                  <span
                    data-plugin-category={iconCategory}
                    className="mv-plugin-badge w-7 h-7"
                  >
                    {icon}
                  </span>
                )}
                <div className="min-w-0">
                  <h3 className="text-callout font-semibold tracking-[-0.015em] text-primary truncate leading-snug">{title}</h3>
                  {subtitle && (
                    <p className="mv-plugin-subtitle text-caption text-secondary truncate leading-snug">
                      {subtitle}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex min-w-0 shrink-0 items-center gap-1.5">
                {headerExtra}
                {pageGuide && (
                  <PageGuide
                    size="xs"
                    guide={pageGuide}
                    active={open}
                    scope={sheetId}
                    hideTrigger={hideHeaderPageGuide}
                    externalAnchorEl={panelRef.current}
                  />
                )}
                <div className={size === 'workbench' ? 'mv-window-controls shrink-0' : 'flex shrink-0 items-center gap-1'}>
                  {!standaloneCtx?.standalone && popoutPluginId && (
                    <IconButton
                      size="xs"
                      label="在独立窗口打开"
                      onClick={() => {
                        void window.api?.openPluginWindow?.(popoutPluginId)
                        onClose()
                      }}
                    >
                      <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                  {maximizable && (
                    <IconButton
                      size="xs"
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
                  <CloseButton size="xs" label={closeLabel} onClick={onClose} />
                </div>
              </div>
            </div>
          </div>
        )}

        <div className={`mv-sheet-body flex-1 min-h-0 flex flex-col ${clipSurface ? 'overflow-hidden' : 'overflow-visible'}`}>
          <PageGuideScopeContext.Provider value={sheetId}>{children}</PageGuideScopeContext.Provider>
        </div>

        {footer && (
          <div className="mv-dialog-footer shrink-0 px-5 py-3 border-t border-separator flex flex-wrap items-center justify-end gap-2">
            {footer}
          </div>
        )}
        {canResize && (
          <ResizeHandles
            anchor={resizeAnchor}
            onResizeStart={startResize}
            onResetSize={resetSize}
          />
        )}
      </div>
    </div>,
    document.body
  )
}
