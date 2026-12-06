import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatShortcut } from './Kbd'

interface TooltipProps {
  label: string
  shortcut?: string
  side?: 'top' | 'bottom' | 'right'
  delayMs?: number
  children: React.ReactElement
}

export const Tooltip: React.FC<TooltipProps> = ({
  label,
  shortcut,
  side = 'bottom',
  delayMs = 420,
  children
}) => {
  const [coords, setCoords] = useState<{ x: number; y: number; actualSide: 'top' | 'bottom' | 'right' } | null>(
    null
  )
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)

  const clear = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setCoords(null)
  }

  useEffect(() => clear, [])

  const show = (el: HTMLElement) => {
    triggerRef.current = el
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      if (!triggerRef.current) return
      const rect = triggerRef.current.getBoundingClientRect()
      if (side === 'right') {
        setCoords({ x: rect.right + 8, y: Math.max(22, Math.min(window.innerHeight - 22, rect.top + rect.height / 2)), actualSide: 'right' })
        return
      }
      const cx = Math.max(72, Math.min(window.innerWidth - 72, rect.left + rect.width / 2))
      const preferBottom = side === 'bottom' && rect.bottom + 36 < window.innerHeight
      const actualSide: 'top' | 'bottom' = preferBottom ? 'bottom' : 'top'
      const y = actualSide === 'bottom' ? rect.bottom + 6 : rect.top - 6
      setCoords({ x: cx, y, actualSide })
    }, delayMs)
  }

  const child = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      show(e.currentTarget)
      const orig = (children.props as Record<string, unknown>).onMouseEnter as
        | ((ev: React.MouseEvent<HTMLElement>) => void)
        | undefined
      orig?.(e)
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      clear()
      const orig = (children.props as Record<string, unknown>).onMouseLeave as
        | ((ev: React.MouseEvent<HTMLElement>) => void)
        | undefined
      orig?.(e)
    },
    onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
      clear()
      const orig = (children.props as Record<string, unknown>).onMouseDown as
        | ((ev: React.MouseEvent<HTMLElement>) => void)
        | undefined
      orig?.(e)
    }
  })

  return (
    <>
      {child}
      {coords &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: `${coords.x}px`,
              top: `${coords.y}px`,
              transform: coords.actualSide === 'right' ? 'translateY(-50%)' : coords.actualSide === 'bottom' ? 'translateX(-50%)' : 'translate(-50%, -100%)'
            }}
            className="fixed z-[90] pointer-events-none px-2.5 py-1 rounded-lg bg-hud text-hud-text text-caption font-medium shadow-popover ring-1 ring-white/10 dark:ring-white/15 backdrop-blur-md whitespace-nowrap flex items-center gap-2 mv-animate-in"
          >
            <span>{label}</span>
            {shortcut && (
              <span className="px-1 py-0.5 rounded bg-white/10 dark:bg-white/12 text-[10px] opacity-85 font-mono leading-none">
                {formatShortcut(shortcut)}
              </span>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
