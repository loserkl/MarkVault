import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

export interface SplitPaneProps {
  /** Unique key to persist the user's preferred split ratio across sessions */
  storageKey?: string
  direction?: 'horizontal' | 'vertical'
  defaultRatio?: number
  minRatio?: number
  maxRatio?: number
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
  const [dragging, setDragging] = useState(false)
  const ratioRef = useRef(ratio)
  ratioRef.current = ratio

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
    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize'
    document.body.style.userSelect = 'none'

    const onMove = (e: MouseEvent) => {
      const box = containerRef.current?.getBoundingClientRect()
      if (!box) return
      const span = direction === 'horizontal' ? box.width : box.height
      if (span <= 0) return
      const pos = direction === 'horizontal' ? e.clientX - box.left : e.clientY - box.top
      const next = Math.max(minRatio, Math.min(maxRatio, (pos / span) * 100))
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
      persistRatio(ratioRef.current)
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
  }, [dragging, direction, minRatio, maxRatio, persistRatio])

  const resetRatio = useCallback(() => {
    setRatio(defaultRatio)
    persistRatio(defaultRatio)
  }, [defaultRatio, persistRatio])

  const isHorizontal = direction === 'horizontal'

  return (
    <div
      ref={containerRef}
      className={`flex-1 min-h-0 min-w-0 flex overflow-hidden ${isHorizontal ? 'flex-row' : 'flex-col'} ${
        dragging ? 'select-none' : ''
      } ${className}`}
    >
      {mode !== 'second' && (
        <div
          style={
            mode === 'split'
              ? isHorizontal
                ? { width: `${ratio}%` }
                : { height: `${ratio}%` }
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
          aria-valuenow={Math.round(ratio)}
          aria-valuemin={minRatio}
          aria-valuemax={maxRatio}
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
            persistRatio(next)
          }}
          onDoubleClick={resetRatio}
          className={`mv-keyboard-focus group shrink-0 relative z-10 flex items-center justify-center transition-colors duration-[var(--mv-dur-fast)] ${
            isHorizontal
              ? 'w-[11px] -mx-[5px] cursor-col-resize'
              : 'h-[11px] -my-[5px] cursor-row-resize'
          }`}
        >
          <span
            className={`block transition-colors duration-[var(--mv-dur-fast)] ${
              isHorizontal ? 'w-px h-full' : 'h-px w-full'
            } ${dragging ? 'bg-accent' : 'bg-separator/80 group-hover:bg-accent/70'}`}
          />
          <span
            aria-hidden="true"
            className={`absolute rounded-full transition-opacity duration-[var(--mv-dur-fast)] ${
              isHorizontal ? 'w-1 h-9' : 'h-1 w-9'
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
