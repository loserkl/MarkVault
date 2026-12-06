import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatShortcut } from './Kbd'

interface MenuContextValue {
  close: () => void
}

const MenuCtx = createContext<MenuContextValue>({ close: () => {} })

interface PortalMenuProps {
  open: boolean
  anchorEl?: HTMLElement | null
  point?: { x: number; y: number } | null
  align?: 'left' | 'right'
  widthClass?: string
  onClose: () => void
  children: React.ReactNode
}

export const PortalMenu: React.FC<PortalMenuProps> = ({
  open,
  anchorEl,
  point,
  align = 'left',
  widthClass = 'w-56',
  onClose,
  children
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const compute = () => {
      const el = menuRef.current
      const mw = el?.offsetWidth || 224
      const mh = el?.offsetHeight || 260
      const margin = 8

      let left = margin
      let top = margin

      if (point) {
        left = point.x
        top = point.y
      } else if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect()
        left = align === 'right' ? rect.right - mw : rect.left
        top = rect.bottom + 6
        if (top + mh > window.innerHeight - margin && rect.top - mh - 6 > margin) {
          top = rect.top - mh - 6
        }
      }

      left = Math.max(margin, Math.min(window.innerWidth - mw - margin, left))
      top = Math.max(margin, Math.min(window.innerHeight - mh - margin, top))
      setPos({ left, top })
    }

    compute()
    const raf = requestAnimationFrame(compute)
    return () => cancelAnimationFrame(raf)
  }, [open, anchorEl, point, align])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      if (anchorEl?.contains(e.target as Node)) return
      onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ||
            []
        )
        if (items.length === 0) return
        const idx = items.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          e.key === 'ArrowDown'
            ? (idx + 1) % items.length
            : (idx - 1 + items.length) % items.length
        items[next]?.focus()
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onClose)
    }
  }, [open, anchorEl, onClose])

  if (!open) return null

  return createPortal(
    <MenuCtx.Provider value={{ close: onClose }}>
      <div
        ref={menuRef}
        role="menu"
        style={{
          left: `${pos?.left ?? -9999}px`,
          top: `${pos?.top ?? -9999}px`
        }}
        onClick={(e) => e.stopPropagation()}
        className={`fixed z-[80] ${widthClass} max-h-[75vh] overflow-y-auto rounded-lg bg-elevated border border-separator-strong shadow-popover p-1 text-body text-primary mv-animate-in`}
      >
        {children}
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
      disabled={disabled}
      onClick={() => {
        close()
        onSelect()
      }}
      className={`w-full h-7 px-2 rounded-sm text-left flex items-center gap-2 transition-colors focus:outline-none disabled:opacity-40 select-none ${
        danger
          ? 'text-danger hover:bg-danger hover:text-white focus:bg-danger focus:text-white'
          : checked
            ? 'bg-accent text-white font-medium'
            : 'text-primary hover:bg-accent hover:text-white focus:bg-accent focus:text-white'
      }`}
    >
      {icon && <span className="shrink-0 opacity-80">{icon}</span>}
      <span className="flex-1 truncate">{label}</span>
      {shortcut && <span className="text-caption opacity-65 font-mono shrink-0">{formatShortcut(shortcut)}</span>}
    </button>
  )
}

export const MenuSeparator: React.FC = () => (
  <div role="separator" className="my-1 border-t border-separator" />
)

export const MenuSection: React.FC<{ title: string }> = ({ title }) => (
  <div className="px-2 py-1 text-caption font-medium text-secondary select-none">{title}</div>
)
