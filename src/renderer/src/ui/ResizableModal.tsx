import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  clampModalRectToViewport,
  computeResizedModal,
  type ModalRectState,
  type ResizeAnchor,
  type ResizeDirection
} from '../utils/modalResize'

const CURSOR_BY_DIR: Record<ResizeDirection, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize'
}

interface StoredModalSize {
  width: number
  height: number
}

function readStoredModalSize(key?: string): StoredModalSize | null {
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredModalSize>
    if (
      typeof parsed.width === 'number' &&
      Number.isFinite(parsed.width) &&
      typeof parsed.height === 'number' &&
      Number.isFinite(parsed.height) &&
      parsed.width > 120 &&
      parsed.height > 120
    ) {
      return { width: parsed.width, height: parsed.height }
    }
  } catch {
    // ignore storage errors
  }
  return null
}

function writeStoredModalSize(key: string | undefined, size: StoredModalSize | null): void {
  if (!key) return
  try {
    if (!size) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(size))
  } catch {
    // ignore storage errors
  }
}

export interface UseModalResizeOptions {
  open: boolean
  enabled: boolean
  anchor: ResizeAnchor
  minW: number
  minH: number
  storageKey?: string
  panelRef: React.RefObject<HTMLDivElement | null>
  isMaximized?: boolean
  onUnmaximize?: () => void
  initialTopRatio?: number
}

export function useModalResize({
  open,
  enabled,
  anchor,
  minW,
  minH,
  storageKey,
  panelRef,
  isMaximized = false,
  onUnmaximize,
  initialTopRatio = 0.12
}: UseModalResizeOptions) {
  const getBounds = useCallback(() => {
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    return {
      minW,
      minH,
      viewportW,
      viewportH,
      margin: 8,
      anchor,
      initialTop: anchor === 'top-center' ? Math.round(viewportH * initialTopRatio) : undefined
    }
  }, [anchor, initialTopRatio, minH, minW])

  const computeInitialRect = useCallback((): ModalRectState | null => {
    if (!open || !enabled) return null
    const saved = readStoredModalSize(storageKey)
    if (!saved) return null
    return clampModalRectToViewport(
      { width: saved.width, height: saved.height, offsetX: 0, offsetY: 0 },
      getBounds()
    )
  }, [open, enabled, storageKey, getBounds])

  const [customRect, setCustomRect] = useState<ModalRectState | null>(computeInitialRect)
  const [resizing, setResizing] = useState(false)
  const justResizedRef = useRef(false)
  const justResizedTimerRef = useRef<number | null>(null)
  const customRectRef = useRef<ModalRectState | null>(customRect)
  customRectRef.current = customRect

  // Hydrate persisted size BEFORE browser paint when modal opens or switches plugin key
  // so the dialog border never paints once at default size and jumps on frame 2.
  useLayoutEffect(() => {
    if (!open || !enabled) return
    setCustomRect(computeInitialRect())
  }, [open, enabled, computeInitialRect])

  // Keep custom dimensions inside viewport when window resizes
  useEffect(() => {
    if (!open || !enabled) return
    const onWindowResize = () => {
      setCustomRect((prev) => (prev ? clampModalRectToViewport(prev, getBounds()) : null))
    }
    window.addEventListener('resize', onWindowResize)
    return () => window.removeEventListener('resize', onWindowResize)
  }, [open, enabled, getBounds])

  useEffect(() => {
    return () => {
      if (justResizedTimerRef.current !== null) {
        window.clearTimeout(justResizedTimerRef.current)
      }
    }
  }, [])

  const activeDragCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.()
      activeDragCleanupRef.current = null
    }
  }, [])

  const resetSize = useCallback(() => {
    setCustomRect(null)
    writeStoredModalSize(storageKey, null)
  }, [storageKey])

  const startResize = useCallback(
    (dir: ResizeDirection, event: React.MouseEvent) => {
      if (!enabled || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()

      const panel = panelRef.current
      if (!panel) return
      const rect = panel.getBoundingClientRect()
      const bounds = getBounds()

      let startState: ModalRectState
      if (anchor === 'right') {
        startState = { width: Math.round(rect.width), height: Math.round(rect.height), offsetX: 0, offsetY: 0 }
      } else {
        const baseTop =
          anchor === 'top-center'
            ? (bounds.initialTop ?? Math.round(bounds.viewportH * initialTopRatio))
            : (bounds.viewportH - rect.height) / 2
        startState = {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          offsetX: Math.round(rect.left - (bounds.viewportW - rect.width) / 2),
          offsetY: Math.round(rect.top - baseTop)
        }
      }

      if (isMaximized) {
        onUnmaximize?.()
      }

      const startX = event.clientX
      const startY = event.clientY
      let latest = startState
      let rafId: number | null = null

      setCustomRect(startState)
      setResizing(true)
      document.body.classList.add('mv-modal-resizing')
      document.body.style.cursor = CURSOR_BY_DIR[dir]

      const onMove = (ev: MouseEvent) => {
        const dx = ev.clientX - startX
        const dy = ev.clientY - startY
        latest = computeResizedModal(startState, dir, dx, dy, getBounds())
        if (rafId !== null) return
        rafId = requestAnimationFrame(() => {
          rafId = null
          setCustomRect(latest)
        })
      }

      const cleanupDrag = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        document.body.classList.remove('mv-modal-resizing')
        document.body.style.cursor = ''
        if (activeDragCleanupRef.current === cleanupDrag) {
          activeDragCleanupRef.current = null
        }
      }

      const onUp = () => {
        cleanupDrag()
        setCustomRect(latest)
        setResizing(false)
        writeStoredModalSize(storageKey, { width: latest.width, height: latest.height })

        justResizedRef.current = true
        if (justResizedTimerRef.current !== null) {
          window.clearTimeout(justResizedTimerRef.current)
        }
        justResizedTimerRef.current = window.setTimeout(() => {
          justResizedRef.current = false
        }, 120)
      }

      activeDragCleanupRef.current?.()
      activeDragCleanupRef.current = cleanupDrag
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
    [anchor, enabled, getBounds, initialTopRatio, isMaximized, onUnmaximize, panelRef, storageKey]
  )

  return {
    customRect,
    resizing,
    justResizedRef,
    startResize,
    resetSize
  }
}

interface ResizeHandlesProps {
  anchor: ResizeAnchor
  onResizeStart: (dir: ResizeDirection, event: React.MouseEvent) => void
  onResetSize: () => void
}

export const ResizeHandles: React.FC<ResizeHandlesProps> = ({
  anchor,
  onResizeStart,
  onResetSize
}) => {
  const stopClick = (event: React.MouseEvent) => {
    event.stopPropagation()
  }

  if (anchor === 'right') {
    return (
      <div
        aria-hidden="true"
        title="拖动调整宽度，双击恢复默认"
        onMouseDown={(e) => onResizeStart('w', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute inset-y-0 left-0 z-20 w-2 cursor-ew-resize hover:bg-accent/25 transition-colors"
      />
    )
  }

  const edgeTip = '拖动调整窗口大小，双击恢复默认尺寸'

  return (
    <>
      {/* 4 Edge Handles */}
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('n', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute inset-x-3 top-0 z-20 h-1.5 cursor-ns-resize"
      />
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('s', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute inset-x-3 bottom-0 z-20 h-1.5 cursor-ns-resize"
      />
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('w', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute inset-y-3 left-0 z-20 w-1.5 cursor-ew-resize"
      />
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('e', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute inset-y-3 right-0 z-20 w-1.5 cursor-ew-resize"
      />

      {/* 4 Corner Handles */}
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('nw', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute top-0 left-0 z-20 w-3.5 h-3.5 cursor-nwse-resize"
      />
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('ne', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute top-0 right-0 z-20 w-3.5 h-3.5 cursor-nesw-resize"
      />
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('sw', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="absolute bottom-0 left-0 z-20 w-3.5 h-3.5 cursor-nesw-resize"
      />
      <div
        aria-hidden="true"
        title={edgeTip}
        onMouseDown={(e) => onResizeStart('se', e)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onResetSize()
        }}
        onClick={stopClick}
        className="group absolute bottom-0 right-0 z-20 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-1"
      >
        <span className="mv-resize-grip w-2.5 h-2.5 opacity-45 group-hover:opacity-100 transition-opacity pointer-events-none" />
      </div>
    </>
  )
}
