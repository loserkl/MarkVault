import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { usePresence } from '../hooks/usePresence'
import { formatShortcut } from './Kbd'

let openPortalMenuCount = 0

export function hasOpenPortalMenu(): boolean {
  return openPortalMenuCount > 0
}

interface MenuContextValue {
  close: () => void
}

const MenuCtx = createContext<MenuContextValue>({ close: () => {} })

interface PortalMenuProps {
  open: boolean
  anchorEl?: HTMLElement | null
  point?: { x: number; y: number } | null
  align?: 'left' | 'right'
  placement?: 'bottom' | 'right-start'
  widthClass?: string
  dialogLabel?: string
  nonModal?: boolean
  focusOnOpen?: boolean
  onClose: () => void
  children: React.ReactNode
}

interface MenuCoords {
  left: number
  top: number
  origin: string
  side: 'top' | 'bottom' | 'right'
}

function computeMenuCoords(
  anchorEl: HTMLElement | null | undefined,
  point: { x: number; y: number } | null | undefined,
  align: 'left' | 'right',
  placement: 'bottom' | 'right-start',
  el: HTMLDivElement | null
): MenuCoords {
  const mw = el?.offsetWidth || 224
  const mh = el?.offsetHeight || 260
  const margin = 8

  let left = margin
  let top = margin
  let side: 'top' | 'bottom' | 'right' = 'bottom'
  let origin = align === 'right' ? 'top right' : 'top left'

  if (point) {
    left = point.x
    top = point.y
    const flipUp = top + mh > window.innerHeight - margin && point.y - mh > margin
    const flipLeft = left + mw > window.innerWidth - margin
    if (flipUp) {
      top = point.y - mh
      side = 'top'
    }
    origin = `${flipUp ? 'bottom' : 'top'} ${flipLeft ? 'right' : 'left'}`
  } else if (anchorEl) {
    const rect = anchorEl.getBoundingClientRect()
    if (placement === 'right-start') {
      left = rect.right + 8
      top = rect.top
      side = 'right'
      origin = 'left top'
    } else {
      left = align === 'right' ? rect.right - mw : rect.left
      top = rect.bottom + 6
      if (top + mh > window.innerHeight - margin && rect.top - mh - 6 > margin) {
        top = rect.top - mh - 6
        side = 'top'
        origin = align === 'right' ? 'bottom right' : 'bottom left'
      }
    }
  }

  left = Math.max(margin, Math.min(window.innerWidth - mw - margin, left))
  top = Math.max(margin, Math.min(window.innerHeight - mh - margin, top))
  return { left, top, origin, side }
}

export const PortalMenu: React.FC<PortalMenuProps> = ({
  open,
  anchorEl,
  point,
  align = 'left',
  placement = 'bottom',
  widthClass = 'w-56',
  dialogLabel,
  nonModal = false,
  focusOnOpen = true,
  onClose,
  children
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const frozenChildrenRef = useRef<React.ReactNode>(null)
  if (open) {
    frozenChildrenRef.current = children
  }
  const [pos, setPos] = useState<MenuCoords | null>(() =>
    open ? computeMenuCoords(anchorEl, point, align, placement, null) : null
  )
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    if (!open) {
      return
    }
    const update = () => {
      const next = computeMenuCoords(anchorEl, point, align, placement, menuRef.current)
      setPos((prev) =>
        prev &&
        Math.abs(prev.left - next.left) < 1 &&
        Math.abs(prev.top - next.top) < 1 &&
        prev.origin === next.origin &&
        prev.side === next.side
          ? prev
          : next
      )
    }
    update()
    const observer = new ResizeObserver(update)
    if (menuRef.current) {
      observer.observe(menuRef.current)
    }
    return () => observer.disconnect()
  }, [open, anchorEl, point, align, placement])

  useEffect(() => {
    if (!open) return
    if (!nonModal) openPortalMenuCount++
    let closedByKeyboard = false
    const previousFocus = document.activeElement as HTMLElement | null
    const focusable = () => [...(menuRef.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], textarea:not(:disabled), [tabindex="0"]'
    ) ?? [])].filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0)
    const frame = focusOnOpen ? requestAnimationFrame(() => {
      if (menuRef.current?.contains(document.activeElement)) return
      const inputEl = menuRef.current?.querySelector<HTMLElement>(
        'input:not(:disabled), textarea:not(:disabled)'
      )
      if (inputEl && inputEl.getClientRects().length > 0) {
        inputEl.focus({ preventScroll: true })
        return
      }
      const target = dialogLabel ? (focusable()[0] ?? menuRef.current) : menuRef.current
      target?.focus({ preventScroll: true })
    }) : 0
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      if (anchorEl?.contains(e.target as Node)) return
      onCloseRef.current()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const activeEl = document.activeElement as HTMLElement | null
      const focusInside = menuRef.current?.contains(activeEl)
      if (nonModal && !focusInside && !anchorEl?.contains(activeEl)) {
        if (e.key === 'Escape') onCloseRef.current()
        return
      }
      if (e.key === 'Escape') {
        // Let inline rename inputs / non-empty popover search fields consume Escape locally first
        if (
          activeEl &&
          menuRef.current?.contains(activeEl) &&
          (activeEl.dataset.escapeLocal === 'true' ||
            (activeEl instanceof HTMLInputElement && activeEl.value.length > 0 && activeEl.type !== 'checkbox' && activeEl.type !== 'radio') ||
            (activeEl instanceof HTMLTextAreaElement && activeEl.value.length > 0))
        ) {
          return
        }
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        closedByKeyboard = true
        onCloseRef.current()
        anchorEl?.focus({ preventScroll: true })
        return
      }
      if (dialogLabel && e.key === 'Tab') {
        if (nonModal && !focusInside) return
        if (nonModal) e.stopPropagation()
        const items = focusable()
        const index = items.indexOf(document.activeElement as HTMLElement)
        if (index < 0 || (e.shiftKey ? index === 0 : index === items.length - 1)) {
          e.preventDefault()
          const target = (e.shiftKey ? items.at(-1) : items[0]) ?? menuRef.current
          target?.focus()
        }
        return
      }
      if (nonModal) return
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== ' ')) {
        const activeEl = document.activeElement
        if (activeEl?.matches('input, textarea, select, [contenteditable="true"]')) return
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>(
            'button[role="menuitem"]:not(:disabled)'
          ) || []
        )
        if (items.length === 0) return
        const idx = items.indexOf(activeEl as HTMLButtonElement)
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (idx + 1) % items.length : e.key === 'ArrowUp' ? (idx <= 0 ? items.length - 1 : idx - 1) : items.findIndex((item, index) => index > idx && item.innerText.trim().toLowerCase().startsWith(e.key.toLowerCase()))
        if (next >= 0) { e.preventDefault(); items[next]?.focus() }
      }
    }
    const onAncestorScroll = (e: Event) => {
      const target = e.target as Node | null
      if (target && (menuRef.current?.contains(target) || menuRef.current?.contains(document.activeElement))) return
      onCloseRef.current()
    }
    const onResize = () => onCloseRef.current()

    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onAncestorScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      {
        cancelAnimationFrame(frame)
        if (closedByKeyboard) {
          const restore = anchorEl ?? previousFocus
          if (restore?.isConnected && (document.activeElement === document.body || menuRef.current?.contains(document.activeElement))) {
            restore.focus({ preventScroll: true })
          }
        }
      }
      if (!nonModal) openPortalMenuCount = Math.max(0, openPortalMenuCount - 1)
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onAncestorScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, anchorEl, dialogLabel, nonModal, focusOnOpen])

  const { present } = usePresence(open, 145)

  if (!present) {
    return null
  }

  const closing = !open
  const effectivePos = pos ?? computeMenuCoords(anchorEl, point, align, placement, menuRef.current)

  return createPortal(
    <MenuCtx.Provider value={{ close: onClose }}>
      <div
        ref={menuRef}
        role={dialogLabel ? 'dialog' : 'menu'}
        aria-label={dialogLabel}
        data-side={effectivePos.side}
        tabIndex={-1}
        inert={closing}
        aria-hidden={closing || undefined}
        style={{
          left: `${effectivePos.left}px`,
          top: `${effectivePos.top}px`,
          transformOrigin: effectivePos.origin
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className={`fixed z-popover ${widthClass} rounded-lg text-footnote text-primary outline-none ${
          closing ? 'mv-animate-out pointer-events-none' : nonModal ? '' : 'mv-animate-in'
        }`}
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] mv-glass border border-separator-strong" />
        <div className="relative max-h-[75vh] overflow-y-auto overscroll-y-contain mv-thin-scroll rounded-[inherit] p-1">
          {closing ? frozenChildrenRef.current : children}
        </div>
      </div>
    </MenuCtx.Provider>,
    document.body
  )
}

interface MenuItemProps {
  icon?: React.ReactNode
  label: string
  shortcut?: string
  danger?: boolean
  checked?: boolean
  disabled?: boolean
  onSelect: () => void
}

export const MenuItem: React.FC<MenuItemProps> = ({
  icon,
  label,
  shortcut,
  danger = false,
  checked = false,
  disabled = false,
  onSelect
}) => {
  const { close } = useContext(MenuCtx)
  return (
    <button
      type="button"
      role="menuitem"
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        close()
        onSelect()
      }}
      className={`mv-menu-row w-full text-left flex items-center gap-2 select-none disabled:opacity-40 disabled:pointer-events-none ${
        danger
          ? 'text-danger hover:bg-danger-soft focus-visible:bg-danger-soft'
          : checked
            ? 'text-accent font-medium hover:bg-subtle focus-visible:bg-subtle'
            : 'text-primary hover:bg-subtle focus-visible:bg-subtle'
      }`}
    >
      {icon && <span className="mv-menu-icon shrink-0">{icon}</span>}
      <span className="flex-1 truncate">{label}</span>
      {checked && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />}
      {shortcut && (
        <span className="text-caption opacity-65 font-mono shrink-0">
          {formatShortcut(shortcut)}
        </span>
      )}
    </button>
  )
}

export const MenuSeparator: React.FC = () => (
  <div role="separator" className="my-1.5 border-t border-separator" />
)

export const MenuSection: React.FC<{ title: string }> = ({ title }) => (
  <div className="px-2.5 py-1 text-caption font-semibold text-tertiary uppercase tracking-wider select-none">
    {title}
  </div>
)

export function Popover({ label, ...props }: Omit<PortalMenuProps, 'dialogLabel'> & { label: string }) {
  return <PortalMenu {...props} dialogLabel={label} />
}
