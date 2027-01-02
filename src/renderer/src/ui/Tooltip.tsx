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

interface TriggerBox {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

interface TooltipCoords {
  trigger: TriggerBox
  preferredSide: 'top' | 'bottom' | 'right'
}

// Keep at most one custom Tooltip visible at a time so focus + hover tooltips never overlap.
let activeTooltipDismiss: (() => void) | null = null

// Distinguish deliberate keyboard navigation from initial window open / OS reactivation focus.
let lastInputWasKeyboard = false
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      lastInputWasKeyboard =
        e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End'
    },
    { capture: true, passive: true }
  )
  window.addEventListener(
    'pointerdown',
    () => {
      lastInputWasKeyboard = false
    },
    { capture: true, passive: true }
  )
  window.addEventListener(
    'mousedown',
    () => {
      lastInputWasKeyboard = false
    },
    { capture: true, passive: true }
  )
  window.addEventListener(
    'blur',
    () => {
      lastInputWasKeyboard = false
    },
    { passive: true }
  )
}

export function dismissActiveTooltip(): void {
  if (activeTooltipDismiss) {
    const dismiss = activeTooltipDismiss
    activeTooltipDismiss = null
    dismiss()
  }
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
  const dismissRef = useRef<() => void>(() => {})

  const clear = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (activeTooltipDismiss === dismissRef.current) {
      activeTooltipDismiss = null
    }
    if (coordsRef.current !== null) {
      coordsRef.current = null
      setCoords(null)
    }
  }

  dismissRef.current = clear

  useEffect(() => clear, [])

  // Dismiss any visible tooltip immediately on scroll, wheel, keydown, or blur (zero listeners while hidden)
  useEffect(() => {
    if (!coords) {
      return
    }
    const dismiss = () => {
      if (activeTooltipDismiss === dismissRef.current) {
        activeTooltipDismiss = null
      }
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

  // Single-pass natural measurement at (0,0) before clamping so right viewport edge never wraps text vertically,
  // and native Electron WebContentsView regions are never overlapped/clipped.
  useLayoutEffect(() => {
    const el = tooltipRef.current
    if (!coords || !el) {
      return
    }
    const width = el.offsetWidth
    const height = el.offsetHeight
    const pad = 8
    const gap = 8
    const { trigger, preferredSide } = coords

    const nativeVp = document.querySelector<HTMLElement>('[data-native-web-viewport]')
    const nativeRect = nativeVp ? nativeVp.getBoundingClientRect() : null
    const triggerAboveNative = Boolean(
      nativeRect && nativeRect.height > 0 && trigger.bottom <= nativeRect.top + 4
    )
    const safeBottom =
      triggerAboveNative && nativeRect
        ? Math.min(window.innerHeight, nativeRect.top)
        : window.innerHeight

    const centerX = trigger.left + trigger.width / 2
    const centerY = trigger.top + trigger.height / 2
    const fitsBottom = trigger.bottom + gap + height <= safeBottom - 4
    const fitsTop = trigger.top - gap - height >= 4

    let actualSide: 'top' | 'bottom' | 'left' | 'right' = preferredSide
    let left = 0
    let top = 0

    if (preferredSide === 'right') {
      if (trigger.right + gap + width <= window.innerWidth - pad) {
        actualSide = 'right'
        left = trigger.right + gap
      } else {
        actualSide = 'left'
        left = trigger.left - width - gap
      }
      top = Math.max(4, Math.min(safeBottom - height - 4, centerY - height / 2))
    } else if (preferredSide === 'bottom') {
      if (fitsBottom) {
        actualSide = 'bottom'
        left = Math.max(pad, Math.min(window.innerWidth - width - pad, centerX - width / 2))
        top = trigger.bottom + gap
      } else if (fitsTop) {
        actualSide = 'top'
        left = Math.max(pad, Math.min(window.innerWidth - width - pad, centerX - width / 2))
        top = trigger.top - height - gap
      } else {
        // Header trigger constrained by a native WebContentsView below: sit neatly beside the button
        const placeLeft = trigger.left > window.innerWidth / 2
        actualSide = placeLeft ? 'left' : 'right'
        left = placeLeft
          ? Math.max(pad, trigger.left - width - gap)
          : Math.min(window.innerWidth - width - pad, trigger.right + gap)
        top = Math.max(4, Math.min(safeBottom - height - 4, centerY - height / 2))
      }
    } else {
      if (fitsTop) {
        actualSide = 'top'
        left = Math.max(pad, Math.min(window.innerWidth - width - pad, centerX - width / 2))
        top = trigger.top - height - gap
      } else if (fitsBottom) {
        actualSide = 'bottom'
        left = Math.max(pad, Math.min(window.innerWidth - width - pad, centerX - width / 2))
        top = trigger.bottom + gap
      } else {
        const placeLeft = trigger.left > window.innerWidth / 2
        actualSide = placeLeft ? 'left' : 'right'
        left = placeLeft
          ? Math.max(pad, trigger.left - width - gap)
          : Math.min(window.innerWidth - width - pad, trigger.right + gap)
        top = Math.max(4, Math.min(safeBottom - height - 4, centerY - height / 2))
      }
    }

    el.dataset.side = actualSide
    el.style.transformOrigin =
      actualSide === 'right'
        ? 'left center'
        : actualSide === 'left'
          ? 'right center'
          : actualSide === 'top'
            ? 'bottom center'
            : 'top center'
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
      if (window.innerHeight < 64) {
        return
      }
      const rect = triggerRef.current.getBoundingClientRect()
      if (activeTooltipDismiss && activeTooltipDismiss !== dismissRef.current) {
        activeTooltipDismiss()
      }
      activeTooltipDismiss = dismissRef.current
      setCoords({
        trigger: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height
        },
        preferredSide: side
      })
    }, delayMs)
  }

  const childProps = children.props as React.HTMLAttributes<HTMLElement>
  const child = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (
        lastInputWasKeyboard &&
        e.currentTarget.matches(':focus-visible') &&
        !e.currentTarget.closest('[data-suppress-auto-focus-ring="true"]')
      ) {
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

  const singleLine = label.length <= 26 && !label.includes('\n')

  return (
    <>
      {child}
      {coords &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            style={{
              left: '0px',
              top: '0px',
              visibility: 'hidden'
            }}
            className={`fixed z-tooltip pointer-events-none w-max max-w-[min(320px,calc(100vw-16px))] px-2.5 py-1 rounded-lg bg-hud text-hud-text text-caption font-medium leading-4 tracking-[0.005em] shadow-popover border border-hud-text/15 flex items-center gap-1.5 mv-animate-in ${
              singleLine ? 'whitespace-nowrap' : ''
            }`}
          >
            <span className={singleLine ? 'whitespace-nowrap' : 'whitespace-pre-line leading-snug'}>{label}</span>
            {shortcut && <Kbd keys={shortcut} inverted />}
          </div>,
          document.body
        )}
    </>
  )
}
