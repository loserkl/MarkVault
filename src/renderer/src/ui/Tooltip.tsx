import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Kbd } from './Kbd'
import { isScrollingActive } from '../utils/spotlight'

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
}

export const Tooltip: React.FC<TooltipProps> = ({
  label,
  shortcut,
  side = 'bottom',
  delayMs = 400,
  children
}) => {
  const [coords, setCoords] = useState<TooltipCoords | null>(null)
  const coordsRef = useRef<TooltipCoords | null>(null)
  coordsRef.current = coords
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)

  const clear = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (coordsRef.current !== null) {
      coordsRef.current = null
      setCoords(null)
    }
  }

  useEffect(() => clear, [])

  // Dismiss any visible tooltip immediately on scroll, wheel, keydown, or blur (zero listeners while hidden)
  useEffect(() => {
    if (!coords) {
      return
    }
    const dismiss = () => {
      coordsRef.current = null
      setCoords(null)
    }
    window.addEventListener('scroll', dismiss, { capture: true, passive: true })
    window.addEventListener('wheel', dismiss, { capture: true, passive: true })
    window.addEventListener('keydown', dismiss, { capture: true, passive: true })
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('wheel', dismiss, true)
      window.removeEventListener('keydown', dismiss, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [coords])

  // Single-pass clamp directly on DOM ref (eliminates 2nd React commit & layout thrash)
  useLayoutEffect(() => {
    const el = tooltipRef.current
    if (!coords || !el) {
      return
    }
    const width = el.offsetWidth
    const height = el.offsetHeight
    const pad = 8
    const left =
      coords.actualSide === 'right'
        ? Math.max(pad, Math.min(window.innerWidth - width - pad, coords.x))
        : Math.max(pad, Math.min(window.innerWidth - width - pad, Math.round(coords.triggerCenterX - width / 2)))
    let top = coords.y
    if (coords.actualSide === 'right') {
      const half = height / 2
      top = Math.max(pad + half, Math.min(window.innerHeight - pad - half, coords.y))
    } else if (coords.actualSide === 'bottom') {
      top = Math.max(pad, Math.min(window.innerHeight - height - pad, coords.y))
    } else {
      top = Math.max(height + pad, Math.min(window.innerHeight - pad, coords.y))
    }
    el.style.left = `${Math.round(left)}px`
    el.style.top = `${Math.round(top)}px`
    el.style.visibility = 'visible'
  }, [coords])

  const show = (el: HTMLElement) => {
    if (isScrollingActive()) {
      return
    }
    triggerRef.current = el
    if (timerRef.current) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (isScrollingActive() || !triggerRef.current || !triggerRef.current.isConnected) {
        return
      }
      // Ultra-short windows (e.g. 44px compact mini-bar) cannot fit floating tooltips cleanly
      if (window.innerHeight < 64) {
        return
      }
      const rect = triggerRef.current.getBoundingClientRect()
      if (side === 'right') {
        setCoords({
          triggerCenterX: rect.right + 8,
          x: rect.right + 8,
          y: Math.max(22, Math.min(window.innerHeight - 22, rect.top + rect.height / 2)),
          actualSide: 'right'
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
        actualSide
      })
    }, delayMs)
  }

  const childProps = children.props as React.HTMLAttributes<HTMLElement>
  const child = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(':focus-visible')) {
        show(e.currentTarget)
      }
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
            data-side={coords.actualSide}
            style={{
              left: `${coords.x}px`,
              top: `${coords.y}px`,
              visibility: 'hidden',
              transformOrigin:
                coords.actualSide === 'right'
                  ? 'left center'
                  : coords.actualSide === 'top'
                    ? 'bottom center'
                    : 'top center',
              transform:
                coords.actualSide === 'right'
                  ? 'translateY(-50%)'
                  : coords.actualSide === 'bottom'
                    ? undefined
                    : 'translateY(-100%)'
            }}
            className="fixed z-tooltip pointer-events-none px-2 py-1 rounded-sm bg-hud text-hud-text text-footnote font-medium shadow-popover border border-hud-text/15 max-w-[min(320px,calc(100vw-16px))] flex items-center gap-2 mv-animate-in"
          >
            <span>{label}</span>
            {shortcut && (
              <Kbd keys={shortcut} inverted />
            )}
          </div>,
          document.body
        )}
    </>
  )
}
