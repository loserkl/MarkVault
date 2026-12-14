import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

export interface SplitPaneProps {
  /** Unique key to persist the user's preferred split ratio across sessions */
  storageKey?: string
  direction?: 'horizontal' | 'vertical'
  defaultRatio?: number
  minRatio?: number
  maxRatio?: number
  /** Minimum pixel size enforced for first/second pane on resize (without overwriting saved wide ratio) */
  minFirstPx?: number
  minSecondPx?: number
  /** Auto-stack horizontal split into vertical when container width drops below this threshold (0 disables) */
  stackBelowPx?: number
  /** 'split' shows both panes with draggable handle; 'first' or 'second' focuses one pane */
  mode?: 'split' | 'first' | 'second'
  first: ReactNode
  second: ReactNode
  className?: string
  firstClassName?: string
  secondClassName?: string
}

function readStoredRatio(key: string | undefined, fallback: number, min: number, max: number): number {
  if (!key) return fallback
  try {
    const raw = Number(localStorage.getItem(key))
    if (Number.isFinite(raw) && raw >= min && raw <= max) return raw
  } catch {
    // ignore storage errors
  }
  return fallback
}

export const SplitPane: React.FC<SplitPaneProps> = ({
  storageKey,
  direction = 'horizontal',
  defaultRatio = 50,
  minRatio = 22,
  maxRatio = 78,
  minFirstPx = 180,
  minSecondPx = 180,
  stackBelowPx = 480,
  mode = 'split',
  first,
  second,
  className = '',
  firstClassName = '',
  secondClassName = ''
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [ratio, setRatio] = useState<number>(() =>
    readStoredRatio(storageKey, defaultRatio, minRatio, maxRatio)
  )
  const [containerSpan, setContainerSpan] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [dragging, setDragging] = useState(false)
  const ratioRef = useRef(ratio)
  ratioRef.current = ratio

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      setContainerSpan((prev) =>
        Math.abs(prev.w - rect.width) < 1 && Math.abs(prev.h - rect.height) < 1
          ? prev
          : { w: rect.width, h: rect.height }
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const isStacked =
    direction === 'horizontal' &&
    mode === 'split' &&
    stackBelowPx > 0 &&
    containerSpan.w > 0 &&
    containerSpan.w < stackBelowPx
  const effectiveDirection: 'horizontal' | 'vertical' = isStacked ? 'vertical' : direction
  const isHorizontal = effectiveDirection === 'horizontal'

  // Dynamically clamp rendered ratio to honour minFirstPx/minSecondPx at narrow widths without mutating saved wide ratio
  const activeSpan = isHorizontal ? containerSpan.w : containerSpan.h
  const effectiveMinPx = isHorizontal ? minFirstPx : Math.min(minFirstPx, 120)
  const effectiveMaxSecondPx = isHorizontal ? minSecondPx : Math.min(minSecondPx, 120)
  let effectiveMinRatio = minRatio
  let effectiveMaxRatio = maxRatio
  if (activeSpan > 0 && activeSpan > effectiveMinPx + effectiveMaxSecondPx) {
    effectiveMinRatio = Math.max(minRatio, (effectiveMinPx / activeSpan) * 100)
    effectiveMaxRatio = Math.min(maxRatio, 100 - (effectiveMaxSecondPx / activeSpan) * 100)
  } else if (activeSpan > 0 && effectiveMinPx + effectiveMaxSecondPx > 0) {
    const balanced = (effectiveMinPx / (effectiveMinPx + effectiveMaxSecondPx)) * 100
    effectiveMinRatio = Math.min(minRatio, balanced)
    effectiveMaxRatio = Math.max(maxRatio, balanced)
  }
  const renderedRatio = isStacked
    ? Math.max(32, Math.min(62, ratio))
    : effectiveMinRatio <= effectiveMaxRatio
      ? Math.max(effectiveMinRatio, Math.min(effectiveMaxRatio, ratio))
      : 50

  // Reload ratio cleanly whenever storageKey / layout direction switches (e.g., ApiClient H⇄V or SQL modes)
  useEffect(() => {
    setRatio(readStoredRatio(storageKey, defaultRatio, minRatio, maxRatio))
  }, [storageKey, defaultRatio, minRatio, maxRatio])

  const persistRatio = useCallback(
    (next: number) => {
      if (!storageKey) return
      try {
        localStorage.setItem(storageKey, String(Math.round(next * 10) / 10))
      } catch {
        // ignore storage errors
      }
    },
    [storageKey]
  )

  useEffect(() => {
    if (!dragging) return
    let rafId = 0
    const prevCursor = document.body.style.cursor
    const prevUserSelect = document.body.style.userSelect
    document.body.style.cursor = isHorizontal ? 'col-resize' : 'row-resize'
    document.body.style.userSelect = 'none'

    const onMove = (e: MouseEvent) => {
      const box = containerRef.current?.getBoundingClientRect()
      if (!box) return
      const span = isHorizontal ? box.width : box.height
      if (span <= 0) return
      const pos = isHorizontal ? e.clientX - box.left : e.clientY - box.top
      const lo = isStacked ? 32 : Math.min(effectiveMinRatio, effectiveMaxRatio)
      const hi = isStacked ? 62 : Math.max(effectiveMinRatio, effectiveMaxRatio)
      const next = Math.max(lo, Math.min(hi, (pos / span) * 100))
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        rafId = 0
        setRatio(next)
      })
    }

    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      setDragging(false)
      if (!isStacked) persistRatio(ratioRef.current)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onUp)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevUserSelect
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onUp)
    }
  }, [dragging, isHorizontal, isStacked, effectiveMinRatio, effectiveMaxRatio, persistRatio])

  const resetRatio = useCallback(() => {
    setRatio(defaultRatio)
    persistRatio(defaultRatio)
  }, [defaultRatio, persistRatio])

  return (
    <div
      ref={containerRef}
      data-stacked={isStacked ? 'true' : undefined}
      className={`flex-1 min-h-0 min-w-0 flex overflow-hidden ${isHorizontal ? 'flex-row' : 'flex-col'} ${
        dragging ? 'select-none' : ''
      } ${className}`}
    >
      {mode !== 'second' && (
        <div
          style={
            mode === 'split'
              ? isHorizontal
                ? { width: `${renderedRatio}%` }
                : { height: `${renderedRatio}%` }
              : undefined
          }
          className={`min-w-0 min-h-0 flex flex-col overflow-hidden ${
            mode === 'split' ? 'shrink-0' : 'flex-1'
          } ${firstClassName}`}
        >
          {first}
        </div>
      )}

      {dragging && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 z-modal ${isHorizontal ? 'cursor-col-resize' : 'cursor-row-resize'}`}
        />
      )}
      {mode === 'split' && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
          aria-valuenow={Math.round(renderedRatio)}
          aria-valuemin={Math.round(effectiveMinRatio)}
          aria-valuemax={Math.round(effectiveMaxRatio)}
          aria-label="拖拽或用方向键调整面板比例（双击重置）"
          title="拖拽调整比例，双击重置"
          onMouseDown={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onKeyDown={(e) => {
            const dec = isHorizontal ? e.key === 'ArrowLeft' : e.key === 'ArrowUp'
            const inc = isHorizontal ? e.key === 'ArrowRight' : e.key === 'ArrowDown'
            if (!dec && !inc) return
            e.preventDefault()
            const next = Math.max(minRatio, Math.min(maxRatio, ratioRef.current + (inc ? 3 : -3)))
            setRatio(next)
            if (!isStacked) persistRatio(next)
          }}
          onDoubleClick={resetRatio}
          className={`mv-keyboard-focus group shrink-0 relative z-10 flex items-center justify-center transition-colors duration-[var(--mv-dur-fast)] ${
            isHorizontal
              ? 'w-[7px] -ml-[1px] -mr-[5px] cursor-col-resize'
              : 'h-[7px] -mt-[1px] -mb-[5px] cursor-row-resize'
          }`}
        >
          <span
            className={`pointer-events-none absolute block transition-colors duration-[var(--mv-dur-fast)] ${
              isHorizontal ? 'left-px top-0 bottom-0 w-px' : 'top-px left-0 right-0 h-px'
            } ${dragging ? 'bg-accent' : 'bg-separator/80 group-hover:bg-accent/70'}`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute rounded-full transition-opacity duration-[var(--mv-dur-fast)] ${
              isHorizontal ? 'left-0 w-1 h-9' : 'top-0 h-1 w-9'
            } ${dragging ? 'bg-accent opacity-95 shadow-card' : 'bg-separator-strong/90 group-hover:bg-accent/90 opacity-0 group-hover:opacity-100'}`}
          />
        </div>
      )}

      {mode !== 'first' && (
        <div className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${secondClassName}`}>
          {second}
        </div>
      )}
    </div>
  )
}
