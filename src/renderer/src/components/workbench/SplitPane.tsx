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
    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize'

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
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      document.body.style.cursor = prevCursor
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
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

      {mode === 'split' && (
        <div
          role="separator"
          aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
          aria-label="拖拽调整面板比例（双击重置）"
          title="拖拽调整比例，双击重置"
          onMouseDown={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDoubleClick={resetRatio}
          className={`group shrink-0 relative z-10 flex items-center justify-center transition-colors duration-[var(--mv-dur-fast)] ${
            isHorizontal
              ? 'w-[7px] -mx-[3px] cursor-col-resize'
              : 'h-[7px] -my-[3px] cursor-row-resize'
          }`}
        >
          <span
            className={`block transition-colors duration-[var(--mv-dur-fast)] ${
              isHorizontal ? 'w-px h-full' : 'h-px w-full'
            } ${dragging ? 'bg-accent' : 'bg-separator group-hover:bg-accent/70'}`}
          />
          <span
            aria-hidden="true"
            className={`absolute rounded-full transition-opacity duration-[var(--mv-dur-fast)] ${
              isHorizontal ? 'w-1 h-8' : 'h-1 w-8'
            } ${dragging ? 'bg-accent opacity-90' : 'bg-accent/60 opacity-0 group-hover:opacity-100'}`}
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
