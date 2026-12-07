import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Kbd } from './Kbd'

interface TooltipProps {
  label: string
  shortcut?: string
  side?: 'top' | 'bottom' | 'right'
  delayMs?: number
  children: React.ReactElement
}

interface TooltipCoords {
  triggerCenterX: number
  x: number
  y: number
  actualSide: 'top' | 'bottom' | 'right'
  measured: boolean
}

export const Tooltip: React.FC<TooltipProps> = ({
  label,
  shortcut,
  side = 'bottom',
  delayMs = 400,
  children
}) => {
  const [coords, setCoords] = useState<TooltipCoords | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)

  const clear = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setCoords(null)
  }

  useEffect(() => clear, [])

  // Measure actual rendered tooltip width so wide/edge-adjacent tooltips never clip off-screen
  useLayoutEffect(() => {
    if (!coords || coords.measured || !tooltipRef.current) return
    const width = tooltipRef.current.offsetWidth
    const pad = 8
    if (coords.actualSide === 'right') {
      const clampedX = Math.max(pad, Math.min(window.innerWidth - width - pad, coords.x))
      setCoords((prev) => (prev ? { ...prev, x: clampedX, measured: true } : null))
      return
    }
    const left = Math.max(
      pad,
      Math.min(window.innerWidth - width - pad, Math.round(coords.triggerCenterX - width / 2))
    )
    setCoords((prev) => (prev ? { ...prev, x: left, measured: true } : null))
  }, [coords])

  const show = (el: HTMLElement) => {
    triggerRef.current = el
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      if (!triggerRef.current) return
      // Ultra-short windows (e.g. 44px compact mini-bar) cannot fit floating tooltips cleanly
      if (window.innerHeight < 64) return
      const rect = triggerRef.current.getBoundingClientRect()
      if (side === 'right') {
        setCoords({
          triggerCenterX: rect.right + 8,
          x: rect.right + 8,
          y: Math.max(22, Math.min(window.innerHeight - 22, rect.top + rect.height / 2)),
          actualSide: 'right',
          measured: false
        })
        return
      }
      const centerX = rect.left + rect.width / 2
      const canBottom = rect.bottom + 38 <= window.innerHeight
      const canTop = rect.top >= 40
      const actualSide: 'top' | 'bottom' =
        side === 'bottom'
          ? canBottom || !canTop
            ? 'bottom'
            : 'top'
          : canTop || !canBottom
            ? 'top'
            : 'bottom'
      const y = actualSide === 'bottom' ? rect.bottom + 6 : rect.top - 6
      setCoords({
        triggerCenterX: centerX,
        x: Math.max(8, Math.min(window.innerWidth - 8, centerX)),
        y,
        actualSide,
        measured: false
      })
    }, delayMs)
  }

  const childProps = children.props as React.HTMLAttributes<HTMLElement>
  const child = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget)
      childProps.onFocus?.(e)
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      clear()
      childProps.onBlur?.(e)
    },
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
            ref={tooltipRef}
            role="tooltip"
            style={{
              left: `${coords.x}px`,
              top: `${coords.y}px`,
              visibility: coords.measured ? 'visible' : 'hidden',
              transform:
                coords.actualSide === 'right'
                  ? 'translateY(-50%)'
                  : coords.actualSide === 'bottom'
                    ? undefined
                    : 'translateY(-100%)'
            }}
            className="fixed z-tooltip pointer-events-none px-2 py-1 rounded-sm bg-hud text-hud-text text-footnote font-medium shadow-popover ring-1 ring-white/10 dark:ring-white/15 backdrop-blur-md whitespace-nowrap flex items-center gap-2 mv-animate-in"
          >
            <span>{label}</span>
            {shortcut && (
              <Kbd keys={shortcut} />
            )}
          </div>,
          document.body
        )}
    </>
  )
}
