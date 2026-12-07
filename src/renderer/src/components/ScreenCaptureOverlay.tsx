import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Circle,
  Download,
  Droplets,
  Eraser,
  FilePlus2,
  Grid,
  Hash,
  Highlighter,
  Maximize2,
  Pencil,
  Pin,
  Redo2,
  RotateCcw,
  Scan,
  Settings2,
  Square,
  Type,
  Undo2,
  X
} from 'lucide-react'
import type { CaptureAction, CaptureOverlaySession } from '../../../shared/types'
import { computeSelectionToolbarPos, type PinBounds } from '../../../shared/pinGeometry'
import { Button, IconButton } from '../ui'
import {
  ANNOTATION_SWATCHES,
  BLUR_PRESETS,
  drawAnnotationItem,
  exportCroppedAnnotatedPng,
  formatPickedColor,
  MOSAIC_PRESETS,
  OVERLAY_CANVAS_COLORS,
  STROKE_PRESETS,
  type AnnotationItem,
  type AnnotationTool,
  type PickedColorFormat
} from '../utils/screenshotAnnotation'
import {
  resolveSnapCandidatesAtPoint,
  type PixelSurface,
  type SnapCandidate
} from '../utils/captureElementDetect'

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
type SnapMode = 'auto' | 'window' | 'off'

interface DragInteraction {
  mode: 'pending-snap-or-create' | 'create' | 'move' | 'resize' | 'draw'
  handle?: HandleId
  startX: number
  startY: number
  originSel?: PinBounds
  snapTarget?: PinBounds
}

interface PendingText {
  x: number
  y: number
  value: string
}

const HANDLE_LIST: readonly HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

const HANDLE_CURSORS: Record<HandleId, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize'
}

const COLOR_FORMATS: readonly PickedColorFormat[] = ['hex', 'rgb', 'hsl']

const TOOL_ITEMS: ReadonlyArray<{
  id: AnnotationTool
  label: string
  icon: React.ReactNode
}> = [
  { id: 'rect', label: '矩形', icon: <Square strokeWidth={1.75} /> },
  { id: 'ellipse', label: '椭圆', icon: <Circle strokeWidth={1.75} /> },
  { id: 'arrow', label: '箭头', icon: <ArrowUpRight strokeWidth={1.75} /> },
  { id: 'pen', label: '画笔', icon: <Pencil strokeWidth={1.75} /> },
  { id: 'highlight', label: '荧光笔', icon: <Highlighter strokeWidth={1.75} /> },
  { id: 'step', label: '步骤序号 ①②③', icon: <Hash strokeWidth={1.75} /> },
  { id: 'mosaic', label: '像素马赛克', icon: <Grid strokeWidth={1.75} /> },
  { id: 'blur', label: '模糊打码', icon: <Droplets strokeWidth={1.75} /> },
  { id: 'text', label: '文字', icon: <Type strokeWidth={1.75} /> }
]

const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')

function readSessionIdFromHash(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  return new URLSearchParams(query).get('id') ?? ''
}

function getHandleCenter(sel: PinBounds, handle: HandleId): { x: number; y: number } {
  const cx = sel.x + sel.width / 2
  const cy = sel.y + sel.height / 2
  const r = sel.x + sel.width
  const b = sel.y + sel.height
  switch (handle) {
    case 'nw': return { x: sel.x, y: sel.y }
    case 'n': return { x: cx, y: sel.y }
    case 'ne': return { x: r, y: sel.y }
    case 'e': return { x: r, y: cy }
    case 'se': return { x: r, y: b }
    case 's': return { x: cx, y: b }
    case 'sw': return { x: sel.x, y: b }
    case 'w': return { x: sel.x, y: cy }
  }
}

function hitTestHandle(sel: PinBounds, x: number, y: number): HandleId | null {
  const threshold = 9
  for (const h of HANDLE_LIST) {
    const pt = getHandleCenter(sel, h)
    if (Math.abs(x - pt.x) <= threshold && Math.abs(y - pt.y) <= threshold) {
      return h
    }
  }
  return null
}

function pointInRect(r: PinBounds, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
}

export default function ScreenCaptureOverlay() {
  const sessionId = useMemo(() => readSessionIdFromHash(), [])
  const [session, setSession] = useState<CaptureOverlaySession | null>(null)
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null)
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))

  const [selection, setSelection] = useState<PinBounds | null>(null)
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null)
  const [hoverCursor, setHoverCursor] = useState<string>('crosshair')
  const [dragging, setDragging] = useState(false)

  // Auto window & UI element snap state
  const [snapMode, setSnapMode] = useState<SnapMode>('auto')
  const [snapCandidates, setSnapCandidates] = useState<SnapCandidate[]>([])
  const [snapIndex, setSnapIndex] = useState<number>(0)
  const [colorFormat, setColorFormat] = useState<PickedColorFormat>('hex')

  // On-screen annotations
  const [activeTool, setActiveTool] = useState<AnnotationTool | null>(null)
  const [color, setColor] = useState<string>(ANNOTATION_SWATCHES[0].hex)
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_PRESETS[1].width)
  const [mosaicBlock, setMosaicBlock] = useState<number>(MOSAIC_PRESETS[1].blockSize)
  const [blurRadius, setBlurRadius] = useState<number>(BLUR_PRESETS[1].radius)
  const [stepCounter, setStepCounter] = useState<number>(1)
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([])
  const [redoStack, setRedoStack] = useState<AnnotationItem[]>([])
  const [draft, setDraft] = useState<AnnotationItem | null>(null)
  const [pendingText, setPendingText] = useState<PendingText | null>(null)
  const [hudToast, setHudToast] = useState<string | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const surfaceRef = useRef<PixelSurface | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const dragRef = useRef<DragInteraction | null>(null)
  const lastColorStrRef = useRef<string>('')
  const lastSnapBucketRef = useRef<string>('')
  const hudTimerRef = useRef<number | null>(null)
  const moveRafRef = useRef<number | null>(null)
  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null)
  const submittingRef = useRef(false)
  const revealedRef = useRef(false)

  const showHud = useCallback((msg: string) => {
    setHudToast(msg)
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    hudTimerRef.current = window.setTimeout(() => {
      hudTimerRef.current = null
      setHudToast(null)
    }, 1100)
  }, [])

  // Fetch frozen capture session (auto-exit on any IPC error so overlay can never lock the screen)
  useEffect(() => {
    let active = true
    void window.api
      .getCaptureSession(sessionId)
      .then((res) => {
        if (!active) return
        if (!res) {
          void window.api.cancelInteractiveCapture(sessionId)
          return
        }
        setViewport({ width: window.innerWidth, height: window.innerHeight })
        setSession(res)
      })
      .catch(() => {
        void window.api.cancelInteractiveCapture(sessionId).catch(() => undefined)
      })
    const offWindows = window.api.onCaptureWindowsUpdated((windows) => {
      setSession((prev) => (prev ? { ...prev, windows } : prev))
      lastSnapBucketRef.current = ''
    })
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => {
      active = false
      offWindows()
      window.removeEventListener('resize', onResize)
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current)
        moveRafRef.current = null
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0
        canvasRef.current.height = 0
      }
      if (sampleCanvasRef.current) {
        sampleCanvasRef.current.width = 0
        sampleCanvasRef.current.height = 0
        sampleCanvasRef.current = null
      }
      surfaceRef.current = null
    }
  }, [sessionId])

  // Load frozen image
  useEffect(() => {
    if (!session?.dataUrl) return
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) setImageEl(img)
    }
    img.onerror = () => {
      if (!cancelled) void window.api.cancelInteractiveCapture(sessionId)
    }
    img.src = session.dataUrl
    return () => {
      cancelled = true
    }
  }, [session?.dataUrl, sessionId])

  // Compute exact pixel crop matching windowBounds inside displayBounds (handles macOS menu bar/notch cleanly)
  const sourceCrop = useMemo(() => {
    if (!imageEl || !session) return undefined
    const natW = imageEl.naturalWidth || imageEl.width
    const natH = imageEl.naturalHeight || imageEl.height
    const disp = session.displayBounds
    const win = session.windowBounds ?? disp
    const sx = natW / Math.max(1, disp.width)
    const sy = natH / Math.max(1, disp.height)
    const x = Math.max(0, Math.min(natW - 1, (win.x - disp.x) * sx))
    const y = Math.max(0, Math.min(natH - 1, (win.y - disp.y) * sy))
    const width = Math.max(1, Math.min(natW - x, win.width * sx))
    const height = Math.max(1, Math.min(natH - y, win.height * sy))
    return { x, y, width, height }
  }, [imageEl, session])

  // Rebuild offscreen sampler & in-memory PixelSurface once per capture/resize for 60fps loupe + element detection
  useEffect(() => {
    if (!imageEl) return
    const sampler = document.createElement('canvas')
    sampler.width = Math.max(1, viewport.width)
    sampler.height = Math.max(1, viewport.height)
    const sctx = sampler.getContext('2d', { willReadFrequently: true })
    if (sctx) {
      if (sourceCrop) {
        sctx.drawImage(
          imageEl,
          sourceCrop.x,
          sourceCrop.y,
          sourceCrop.width,
          sourceCrop.height,
          0,
          0,
          sampler.width,
          sampler.height
        )
      } else {
        sctx.drawImage(imageEl, 0, 0, sampler.width, sampler.height)
      }
      const imgData = sctx.getImageData(0, 0, sampler.width, sampler.height)
      surfaceRef.current = {
        width: sampler.width,
        height: sampler.height,
        data: imgData.data
      }
    }
    const prevSampler = sampleCanvasRef.current
    if (prevSampler) {
      prevSampler.width = 0
      prevSampler.height = 0
    }
    sampleCanvasRef.current = sampler
    lastSnapBucketRef.current = ''
  }, [imageEl, sourceCrop, viewport.height, viewport.width])

  useEffect(() => {
    if (pendingText) {
      window.setTimeout(() => textInputRef.current?.focus(), 16)
    }
  }, [pendingText])

  // Active hovered auto-snap candidate (before user draws a selection)
  const hoveredSnap = useMemo<SnapCandidate | null>(() => {
    if (selection || snapMode === 'off' || snapCandidates.length === 0) return null
    const filtered =
      snapMode === 'window'
        ? snapCandidates.filter((c) => c.kind !== 'element')
        : snapCandidates
    if (filtered.length === 0) return null
    return filtered[snapIndex % filtered.length] ?? filtered[0]
  }, [selection, snapCandidates, snapIndex, snapMode])

  const updateSnapAt = useCallback(
    (x: number, y: number, force = false) => {
      if (selection || snapMode === 'off' || !session) return
      const bucket = `${Math.floor(x / 5)},${Math.floor(y / 5)},${snapMode}`
      if (!force && bucket === lastSnapBucketRef.current) return
      lastSnapBucketRef.current = bucket
      const next = resolveSnapCandidatesAtPoint({
        x,
        y,
        viewport,
        windowBounds: session.windowBounds ?? session.displayBounds,
        osWindows: session.windows ?? [],
        surface: snapMode === 'auto' ? surfaceRef.current : null
      })
      setSnapCandidates(next)
      setSnapIndex(0)
    },
    [selection, session, snapMode, viewport]
  )

  const handleCancel = useCallback(() => {
    if (submittingRef.current) return
    submittingRef.current = true
    void window.api.cancelInteractiveCapture(sessionId)
  }, [sessionId])

  const commitPendingText = useCallback(() => {
    setPendingText((cur) => {
      if (!cur) return null
      const trimmed = cur.value.trim()
      if (trimmed) {
        setAnnotations((prev) => [
          ...prev,
          {
            kind: 'text',
            x: cur.x,
            y: cur.y,
            text: trimmed,
            color,
            fontSize: Math.round(14 + strokeWidth * 1.6)
          }
        ])
        setRedoStack([])
      }
      return null
    })
  }, [color, strokeWidth])

  const handleComplete = useCallback(
    async (action: CaptureAction, rectOverride?: PinBounds) => {
      const targetRect = rectOverride ?? selection
      if (submittingRef.current || !imageEl || !targetRect) return
      if (targetRect.width < 4 || targetRect.height < 4) return
      const finalAnnotations: AnnotationItem[] =
        pendingText && pendingText.value.trim()
          ? [
              ...annotations,
              {
                kind: 'text',
                x: pendingText.x,
                y: pendingText.y,
                text: pendingText.value.trim(),
                color,
                fontSize: Math.round(14 + strokeWidth * 1.6)
              }
            ]
          : annotations
      if (pendingText) setPendingText(null)
      submittingRef.current = true
      const dataUrl = exportCroppedAnnotatedPng(
        imageEl,
        viewport,
        targetRect,
        finalAnnotations,
        sourceCrop
      )
      if (!dataUrl) {
        submittingRef.current = false
        return
      }
      await window.api.completeInteractiveCapture({
        sessionId,
        action,
        dataUrl,
        rect: targetRect
      })
    },
    [annotations, color, imageEl, pendingText, selection, sessionId, sourceCrop, strokeWidth, viewport]
  )

  const handleUndo = useCallback(() => {
    setAnnotations((prev) => {
      if (prev.length === 0) return prev
      const last = prev[prev.length - 1]
      setRedoStack((r) => [...r, last])
      if (last.kind === 'step') {
        setStepCounter(last.num)
      }
      return prev.slice(0, -1)
    })
  }, [])

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev
      const last = prev[prev.length - 1]
      setAnnotations((a) => [...a, last])
      if (last.kind === 'step') {
        setStepCounter(last.num + 1)
      }
      return prev.slice(0, -1)
    })
  }, [])

  const handleSelectFullscreen = useCallback(() => {
    setSelection({ x: 0, y: 0, width: viewport.width, height: viewport.height })
    setActiveTool(null)
  }, [viewport.height, viewport.width])

  const handleCycleColorFormat = useCallback(() => {
    setColorFormat((cur) => {
      const next = COLOR_FORMATS[(COLOR_FORMATS.indexOf(cur) + 1) % COLOR_FORMATS.length]
      showHud(`取色格式：${next.toUpperCase()}`)
      return next
    })
  }, [showHud])

  const handleCycleSnapMode = useCallback(() => {
    setSnapMode((cur) => {
      const next: SnapMode = cur === 'auto' ? 'window' : cur === 'window' ? 'off' : 'auto'
      showHud(
        next === 'auto'
          ? '吸附：元素与窗口'
          : next === 'window'
            ? '吸附：仅识别窗口'
            : '吸附：已关闭'
      )
      return next
    })
  }, [showHud])

  // Keyboard shortcuts (Shift clean tap cycles color format without colliding with Shift+Arrow / Ctrl+Shift+Z)
  useEffect(() => {
    let shiftTapPending = false
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        if (!selection && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) {
          shiftTapPending = true
        }
        return
      }
      shiftTapPending = false

      if (pendingText) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setPendingText(null)
        }
        return
      }
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()

      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      } else if (e.key === 'Tab' && !selection && snapMode !== 'off') {
        e.preventDefault()
        setSnapIndex((i) => i + 1)
      } else if (e.key === 'Enter' && selection) {
        e.preventDefault()
        void handleComplete('copy')
      } else if (mod && key === 'c' && selection) {
        e.preventDefault()
        void handleComplete('copy')
      } else if (mod && key === 's' && selection) {
        e.preventDefault()
        void handleComplete('save')
      } else if (mod && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
      } else if (!IS_MAC && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && key === 'y') {
        e.preventDefault()
        handleRedo()
      } else if (!mod && (key === 't' || key === 'p') && selection) {
        e.preventDefault()
        void handleComplete('pin')
      } else if (!mod && key === 'c' && !selection && cursorPos && lastColorStrRef.current) {
        e.preventDefault()
        const picked = lastColorStrRef.current
        void window.api.copyCaptureText(picked).then(() => {
          showHud(`已复制色值 ${picked}`)
        })
      } else if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        if (selection) {
          setSelection((cur) => {
            if (!cur) return null
            if (e.altKey) {
              const nw = Math.max(12, Math.min(viewport.width - cur.x, cur.width + dx))
              const nh = Math.max(12, Math.min(viewport.height - cur.y, cur.height + dy))
              return { ...cur, width: nw, height: nh }
            }
            const nx = Math.max(0, Math.min(viewport.width - cur.width, cur.x + dx))
            const ny = Math.max(0, Math.min(viewport.height - cur.height, cur.y + dy))
            return { ...cur, x: nx, y: ny }
          })
        } else if (cursorPos) {
          const nx = Math.max(0, Math.min(viewport.width - 1, cursorPos.x + dx))
          const ny = Math.max(0, Math.min(viewport.height - 1, cursorPos.y + dy))
          setCursorPos({ x: nx, y: ny })
          updateSnapAt(nx, ny, true)
        }
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && shiftTapPending && !selection && !pendingText) {
        shiftTapPending = false
        handleCycleColorFormat()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    cursorPos,
    handleCancel,
    handleComplete,
    handleCycleColorFormat,
    handleRedo,
    handleUndo,
    pendingText,
    selection,
    showHud,
    snapMode,
    updateSnapAt,
    viewport.height,
    viewport.width
  ])

  // Render full-screen canvas: frozen screen + dim mask + auto-snap OR selection + annotations + loupe
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !imageEl) return
    const dpr = window.devicePixelRatio || 1
    const vw = viewport.width
    const vh = viewport.height
    const targetW = Math.max(1, Math.round(vw * dpr))
    const targetH = Math.max(1, Math.round(vh * dpr))
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, vw, vh)

    // 1. Frozen desktop background (aligned 1:1 to actual windowBounds)
    if (sourceCrop) {
      ctx.drawImage(
        imageEl,
        sourceCrop.x,
        sourceCrop.y,
        sourceCrop.width,
        sourceCrop.height,
        0,
        0,
        vw,
        vh
      )
    } else {
      ctx.drawImage(imageEl, 0, 0, vw, vh)
    }

    // Helper: dim everything outside `cutout`
    const drawMaskAround = (cutout: PinBounds | null) => {
      ctx.fillStyle = OVERLAY_CANVAS_COLORS.mask
      if (!cutout) {
        ctx.fillRect(0, 0, vw, vh)
        return
      }
      const { x, y, width, height } = cutout
      ctx.fillRect(0, 0, vw, y)
      ctx.fillRect(0, y + height, vw, Math.max(0, vh - (y + height)))
      ctx.fillRect(0, y, x, height)
      ctx.fillRect(x + width, y, Math.max(0, vw - (x + width)), height)
    }

    if (selection) {
      drawMaskAround(selection)
      const { x, y, width, height } = selection

      // Annotations clipped strictly inside selection
      if (annotations.length > 0 || draft) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(x, y, width, height)
        ctx.clip()
        for (const item of annotations) {
          drawAnnotationItem(ctx, item)
        }
        if (draft) {
          drawAnnotationItem(ctx, draft)
        }
        ctx.restore()
      }

      // Crisp selection border + 8 resize handles
      ctx.save()
      ctx.strokeStyle = OVERLAY_CANVAS_COLORS.selectionBorderGlow
      ctx.lineWidth = 2.5
      ctx.strokeRect(x - 0.5, y - 0.5, width + 1, height + 1)
      ctx.strokeStyle = OVERLAY_CANVAS_COLORS.selectionBorder
      ctx.lineWidth = 1.5
      ctx.strokeRect(x, y, width, height)

      for (const h of HANDLE_LIST) {
        const pt = getHandleCenter(selection, h)
        ctx.fillStyle = OVERLAY_CANVAS_COLORS.handleFill
        ctx.strokeStyle = OVERLAY_CANVAS_COLORS.handleStroke
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      ctx.restore()
    } else if (hoveredSnap) {
      // Auto-detected window / UI element highlight (Snipaste / WeChat snap feel!)
      const r = hoveredSnap.rect
      drawMaskAround(r)
      const borderColor =
        hoveredSnap.kind === 'element'
          ? OVERLAY_CANVAS_COLORS.snapElementBorder
          : OVERLAY_CANVAS_COLORS.snapWindowBorder

      ctx.save()
      ctx.strokeStyle = OVERLAY_CANVAS_COLORS.selectionBorderGlow
      ctx.lineWidth = 3.5
      ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.width - 2), Math.max(0, r.height - 2))
      ctx.strokeStyle = borderColor
      ctx.lineWidth = 2
      ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.width - 2), Math.max(0, r.height - 2))

      // Label pill for hovered window / element
      const kindPrefix =
        hoveredSnap.kind === 'element'
          ? '元素'
          : hoveredSnap.kind === 'window'
            ? '窗口'
            : '全屏'
      const text = `${kindPrefix} · ${hoveredSnap.label} (${r.width}×${r.height})`
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif'
      const textW = ctx.measureText(text).width
      const pillW = Math.min(vw - 16, textW + 16)
      const pillH = 22
      const pillX = Math.max(8, Math.min(vw - pillW - 8, r.x))
      const pillY = r.y >= 30 ? r.y - pillH - 6 : r.y + 8

      ctx.fillStyle = OVERLAY_CANVAS_COLORS.snapLabelBg
      ctx.beginPath()
      ctx.roundRect(pillX, pillY, pillW, pillH, 6)
      ctx.fill()
      ctx.fillStyle = OVERLAY_CANVAS_COLORS.loupeText
      ctx.textBaseline = 'middle'
      ctx.fillText(text, pillX + 8, pillY + pillH / 2, pillW - 16)
      ctx.restore()
    } else {
      drawMaskAround(null)
    }

    // Crosshair + Pro Magnifying Loupe (coordinates + HEX/RGB/HSL color inspector)
    const showLoupe = Boolean(
      cursorPos &&
        (!selection || (dragging && dragRef.current?.mode === 'create'))
    )
    if (showLoupe && cursorPos) {
      const mx = Math.round(cursorPos.x)
      const my = Math.round(cursorPos.y)

      if (!selection) {
        ctx.save()
        ctx.strokeStyle = OVERLAY_CANVAS_COLORS.crosshair
        ctx.lineWidth = 1
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(mx + 0.5, 0)
        ctx.lineTo(mx + 0.5, vh)
        ctx.moveTo(0, my + 0.5)
        ctx.lineTo(vw, my + 0.5)
        ctx.stroke()
        ctx.restore()
      }

      const sampler = sampleCanvasRef.current
      const surface = surfaceRef.current
      if (sampler && surface) {
        const gridN = 11
        const half = Math.floor(gridN / 2)
        const cellPx = 11
        const previewSize = gridN * cellPx
        const boxW = Math.max(previewSize + 14, 178)
        const boxH = previewSize + 58
        const offset = 22
        const lx = mx + offset + boxW <= vw - 8 ? mx + offset : Math.max(8, mx - offset - boxW)
        const ly = my + offset + boxH <= vh - 8 ? my + offset : Math.max(8, my - offset - boxH)

        const px = Math.max(0, Math.min(surface.width - 1, mx))
        const py = Math.max(0, Math.min(surface.height - 1, my))
        // O(1) zero-allocation lookup into cached PixelSurface (avoids Skia GPU->CPU readback on every mousemove)
        const pIdx = (py * surface.width + px) * 4
        const r = surface.data[pIdx]
        const g = surface.data[pIdx + 1]
        const b = surface.data[pIdx + 2]
        const formattedColor = formatPickedColor(r, g, b, colorFormat)
        const hexFill = formatPickedColor(r, g, b, 'hex')
        lastColorStrRef.current = formattedColor

        const wb = session?.windowBounds ?? session?.displayBounds ?? { x: 0, y: 0 }
        const absX = Math.round(wb.x + mx)
        const absY = Math.round(wb.y + my)

        ctx.save()
        ctx.fillStyle = OVERLAY_CANVAS_COLORS.loupeBg
        ctx.strokeStyle = OVERLAY_CANVAS_COLORS.loupeBorder
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(lx, ly, boxW, boxH, 9)
        ctx.fill()
        ctx.stroke()

        // Magnified pixel region centered inside box
        const pxLeft = lx + Math.round((boxW - previewSize) / 2)
        const pyTop = ly + 7
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(pxLeft, pyTop, previewSize, previewSize, 5)
        ctx.clip()
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(
          sampler,
          px - half,
          py - half,
          gridN,
          gridN,
          pxLeft,
          pyTop,
          previewSize,
          previewSize
        )
        ctx.strokeStyle = OVERLAY_CANVAS_COLORS.loupeGrid
        ctx.lineWidth = 0.5
        for (let i = 1; i < gridN; i++) {
          ctx.beginPath()
          ctx.moveTo(pxLeft + i * cellPx, pyTop)
          ctx.lineTo(pxLeft + i * cellPx, pyTop + previewSize)
          ctx.moveTo(pxLeft, pyTop + i * cellPx)
          ctx.lineTo(pxLeft + previewSize, pyTop + i * cellPx)
          ctx.stroke()
        }
        ctx.strokeStyle = OVERLAY_CANVAS_COLORS.loupeReticle
        ctx.lineWidth = 1.5
        ctx.strokeRect(
          pxLeft + half * cellPx + 0.5,
          pyTop + half * cellPx + 0.5,
          cellPx - 1,
          cellPx - 1
        )
        ctx.restore()

        const infoLeft = lx + 8
        const row1Y = pyTop + previewSize + 8

        // Color swatch + formatted HEX/RGB/HSL
        ctx.fillStyle = hexFill
        ctx.fillRect(infoLeft, row1Y, 12, 12)
        ctx.strokeStyle = OVERLAY_CANVAS_COLORS.loupeBorder
        ctx.strokeRect(infoLeft, row1Y, 12, 12)

        ctx.font = '600 11px "SF Mono", Menlo, monospace'
        ctx.fillStyle = OVERLAY_CANVAS_COLORS.loupeText
        ctx.textBaseline = 'top'
        ctx.fillText(formattedColor, infoLeft + 17, row1Y, boxW - 32)

        // Exact screen coordinates
        ctx.font = '500 10px "SF Mono", Menlo, monospace'
        ctx.fillStyle = OVERLAY_CANVAS_COLORS.loupeAccent
        ctx.fillText(`X:${absX}  Y:${absY}`, infoLeft, row1Y + 17)

        // Key hints
        ctx.font = '400 10px -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif'
        ctx.fillStyle = OVERLAY_CANVAS_COLORS.loupeSubtext
        ctx.fillText('C 复制色值 · Shift 切格式 · Tab 切层', infoLeft, row1Y + 32, boxW - 16)
        ctx.restore()
      }
    }

    // Reveal the capture overlay window ONLY after the first painted screenshot frame is committed (zero flash/pop)
    if (!revealedRef.current) {
      revealedRef.current = true
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          void window.api
            .markCaptureReady(sessionId)
            .then((actualBounds) => {
              if (!actualBounds) return
              setSession((prev) => {
                if (!prev) return prev
                const cur = prev.windowBounds
                if (
                  cur.x === actualBounds.x &&
                  cur.y === actualBounds.y &&
                  cur.width === actualBounds.width &&
                  cur.height === actualBounds.height
                ) {
                  return prev
                }
                return { ...prev, windowBounds: actualBounds }
              })
            })
            .catch(() => undefined)
        })
      })
    }
  }, [
    annotations,
    colorFormat,
    cursorPos,
    draft,
    dragging,
    hoveredSnap,
    imageEl,
    selection,
    session,
    sessionId,
    sourceCrop,
    viewport
  ])

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 || !imageEl) return
      const x = Math.max(0, Math.min(viewport.width, e.clientX))
      const y = Math.max(0, Math.min(viewport.height, e.clientY))

      if (pendingText) {
        commitPendingText()
        return
      }

      if (selection) {
        const hit = hitTestHandle(selection, x, y)
        if (hit) {
          e.currentTarget.setPointerCapture(e.pointerId)
          dragRef.current = {
            mode: 'resize',
            handle: hit,
            startX: x,
            startY: y,
            originSel: { ...selection }
          }
          setDragging(true)
          return
        }

        if (pointInRect(selection, x, y)) {
          if (activeTool === 'text') {
            void window.api.focusCaptureWindow(sessionId)
            setPendingText({ x, y, value: '' })
            return
          }
          if (activeTool === 'step') {
            const radius = strokeWidth <= 3 ? 11 : strokeWidth <= 5 ? 14 : 18
            const num = stepCounter
            setAnnotations((prev) => [...prev, { kind: 'step', x, y, num, color, radius }])
            setRedoStack([])
            setStepCounter(num + 1)
            return
          }
          if (activeTool) {
            e.currentTarget.setPointerCapture(e.pointerId)
            dragRef.current = { mode: 'draw', startX: x, startY: y }
            setDragging(true)
            if (activeTool === 'rect') {
              setDraft({ kind: 'rect', x, y, w: 0, h: 0, color, lineWidth: strokeWidth })
            } else if (activeTool === 'ellipse') {
              setDraft({ kind: 'ellipse', x, y, w: 0, h: 0, color, lineWidth: strokeWidth })
            } else if (activeTool === 'arrow') {
              setDraft({ kind: 'arrow', x1: x, y1: y, x2: x, y2: y, color, lineWidth: strokeWidth })
            } else if (activeTool === 'pen' || activeTool === 'highlight') {
              setDraft({ kind: activeTool, points: [{ x, y }], color, lineWidth: strokeWidth })
            } else if (activeTool === 'mosaic') {
              setDraft({ kind: 'mosaic', x, y, w: 0, h: 0, blockSize: mosaicBlock })
            } else if (activeTool === 'blur') {
              setDraft({ kind: 'blur', x, y, w: 0, h: 0, radius: blurRadius })
            }
            return
          }

          e.currentTarget.setPointerCapture(e.pointerId)
          dragRef.current = {
            mode: 'move',
            startX: x,
            startY: y,
            originSel: { ...selection }
          }
          setDragging(true)
          return
        }
      }

      // Fresh selection: if a window/element is currently auto-snapped, single click selects it; drag overrides into custom box
      e.currentTarget.setPointerCapture(e.pointerId)
      setActiveTool(null)
      setAnnotations([])
      setRedoStack([])
      setStepCounter(1)
      setDraft(null)
      if (!selection && hoveredSnap) {
        dragRef.current = {
          mode: 'pending-snap-or-create',
          startX: x,
          startY: y,
          snapTarget: hoveredSnap.rect
        }
        setDragging(true)
      } else {
        dragRef.current = { mode: 'create', startX: x, startY: y }
        setSelection({ x, y, width: 1, height: 1 })
        setDragging(true)
      }
    },
    [
      activeTool,
      blurRadius,
      color,
      commitPendingText,
      hoveredSnap,
      imageEl,
      mosaicBlock,
      pendingText,
      selection,
      sessionId,
      stepCounter,
      strokeWidth,
      viewport
    ]
  )

  const processPointerMove = useCallback(
    (x: number, y: number) => {
      setCursorPos({ x, y })

      const drag = dragRef.current
      if (!drag) {
        if (selection) {
          const hit = hitTestHandle(selection, x, y)
          if (hit) {
            setHoverCursor(HANDLE_CURSORS[hit])
          } else if (pointInRect(selection, x, y)) {
            setHoverCursor(activeTool === 'text' ? 'text' : activeTool ? 'crosshair' : 'move')
          } else {
            setHoverCursor('crosshair')
          }
        } else {
          setHoverCursor('crosshair')
          updateSnapAt(x, y)
        }
        return
      }

      if (drag.mode === 'pending-snap-or-create') {
        if (Math.hypot(x - drag.startX, y - drag.startY) >= 6) {
          drag.mode = 'create'
          const rx = Math.min(drag.startX, x)
          const ry = Math.min(drag.startY, y)
          setSelection({ x: rx, y: ry, width: Math.abs(x - drag.startX), height: Math.abs(y - drag.startY) })
        }
        return
      }

      if (drag.mode === 'create') {
        const rx = Math.min(drag.startX, x)
        const ry = Math.min(drag.startY, y)
        const rw = Math.abs(x - drag.startX)
        const rh = Math.abs(y - drag.startY)
        setSelection({ x: rx, y: ry, width: rw, height: rh })
        return
      }

      if (drag.mode === 'move' && drag.originSel) {
        const dx = x - drag.startX
        const dy = y - drag.startY
        const nx = Math.max(0, Math.min(viewport.width - drag.originSel.width, drag.originSel.x + dx))
        const ny = Math.max(0, Math.min(viewport.height - drag.originSel.height, drag.originSel.y + dy))
        setSelection({ ...drag.originSel, x: Math.round(nx), y: Math.round(ny) })
        return
      }

      if (drag.mode === 'resize' && drag.originSel && drag.handle) {
        const o = drag.originSel
        let left = o.x
        let top = o.y
        let right = o.x + o.width
        let bottom = o.y + o.height
        if (drag.handle.includes('w')) left = x
        if (drag.handle.includes('e')) right = x
        if (drag.handle.includes('n')) top = y
        if (drag.handle.includes('s')) bottom = y
        const nx = Math.min(left, right)
        const ny = Math.min(top, bottom)
        const nw = Math.max(12, Math.abs(right - left))
        const nh = Math.max(12, Math.abs(bottom - top))
        setSelection({ x: Math.round(nx), y: Math.round(ny), width: Math.round(nw), height: Math.round(nh) })
        return
      }

      if (drag.mode === 'draw') {
        setDraft((prev) => {
          if (!prev) return null
          if (
            prev.kind === 'rect' ||
            prev.kind === 'ellipse' ||
            prev.kind === 'mosaic' ||
            prev.kind === 'blur'
          ) {
            return { ...prev, w: x - drag.startX, h: y - drag.startY }
          }
          if (prev.kind === 'arrow') {
            return { ...prev, x2: x, y2: y }
          }
          if (prev.kind === 'pen' || prev.kind === 'highlight') {
            return { ...prev, points: [...prev.points, { x, y }] }
          }
          return prev
        })
      }
    },
    [activeTool, selection, updateSnapAt, viewport]
  )

  // Coalesce high-polling pointermove events (e.g. 240Hz/1000Hz Windows mice) to 1 render per vsync frame
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const x = Math.max(0, Math.min(viewport.width, e.clientX))
      const y = Math.max(0, Math.min(viewport.height, e.clientY))
      // Keep freehand pen strokes full-resolution; coalesce hover/box/rect/blur drag via rAF
      if (dragRef.current?.mode === 'draw' && (activeTool === 'pen' || activeTool === 'highlight')) {
        processPointerMove(x, y)
        return
      }
      pendingMoveRef.current = { x, y }
      if (moveRafRef.current === null) {
        moveRafRef.current = window.requestAnimationFrame(() => {
          moveRafRef.current = null
          const next = pendingMoveRef.current
          pendingMoveRef.current = null
          if (next) processPointerMove(next.x, next.y)
        })
      }
    },
    [activeTool, processPointerMove, viewport.height, viewport.width]
  )

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current)
        moveRafRef.current = null
      }
      pendingMoveRef.current = null
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      setDragging(false)
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }

      if (drag.mode === 'pending-snap-or-create' && drag.snapTarget) {
        const snapped = drag.snapTarget
        setSelection(snapped)
        // Hold Cmd/Ctrl + single click on auto-snapped window/element -> instant 0-click pin!
        if (e.metaKey || e.ctrlKey) {
          void handleComplete('pin', snapped)
        }
        return
      }

      if (drag.mode === 'create') {
        const x = Math.max(0, Math.min(viewport.width, e.clientX))
        const y = Math.max(0, Math.min(viewport.height, e.clientY))
        const rx = Math.round(Math.min(drag.startX, x))
        const ry = Math.round(Math.min(drag.startY, y))
        const rw = Math.round(Math.abs(x - drag.startX))
        const rh = Math.round(Math.abs(y - drag.startY))
        if (rw < 8 || rh < 8) {
          setSelection(null)
          return
        }
        const finalRect: PinBounds = { x: rx, y: ry, width: rw, height: rh }
        setSelection(finalRect)
        // Express 0-click gesture: hold Cmd/Ctrl on drag release to pin directly in place
        if (e.metaKey || e.ctrlKey) {
          void handleComplete('pin', finalRect)
        }
        return
      }

      if (drag.mode === 'draw') {
        setDraft((cur) => {
          if (!cur) return null
          const valid =
            cur.kind === 'rect' ||
            cur.kind === 'ellipse' ||
            cur.kind === 'mosaic' ||
            cur.kind === 'blur'
              ? Math.abs(cur.w) >= 4 && Math.abs(cur.h) >= 4
              : cur.kind === 'arrow'
                ? Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) >= 6
                : cur.kind === 'pen' || cur.kind === 'highlight'
                  ? cur.points.length >= 2
                  : true
          if (valid) {
            setAnnotations((prev) => [...prev, cur])
            setRedoStack([])
          }
          return null
        })
      }
    },
    [handleComplete, viewport.height, viewport.width]
  )

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (selection || snapMode === 'off' || snapCandidates.length <= 1) return
      e.preventDefault()
      const delta = e.deltaY > 0 ? 1 : -1
      setSnapIndex((i) => (i + delta + snapCandidates.length) % snapCandidates.length)
    },
    [selection, snapCandidates.length, snapMode]
  )

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!selection || activeTool) return
      if (pointInRect(selection, e.clientX, e.clientY)) {
        void handleComplete('copy')
      }
    },
    [activeTool, handleComplete, selection]
  )

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      if (pendingText) {
        setPendingText(null)
        return
      }
      if (selection) {
        setSelection(null)
        setActiveTool(null)
        setAnnotations([])
        setRedoStack([])
        setStepCounter(1)
        setDraft(null)
      } else {
        handleCancel()
      }
    },
    [handleCancel, pendingText, selection]
  )

  const showFloatingToolbar = Boolean(
    selection && selection.width >= 10 && selection.height >= 10 && !dragging
  )

  const toolbarPos = useMemo(() => {
    if (!selection) return { x: 16, y: 16 }
    const estW = session?.hasActiveVault ? 620 : 580
    const estH = activeTool ? 86 : 44
    return computeSelectionToolbarPos(selection, viewport, { width: estW, height: estH })
  }, [activeTool, selection, session?.hasActiveVault, viewport])

  const sizeBadgePos = useMemo(() => {
    if (!selection) return { x: 12, y: 12 }
    const yAbove = selection.y - 28
    return {
      x: Math.max(8, Math.min(viewport.width - 210, selection.x)),
      y: yAbove >= 8 ? yAbove : selection.y + 8
    }
  }, [selection, viewport.width])

  const modKeyLabel = IS_MAC ? '⌘' : 'Ctrl'
  const modPrefix = IS_MAC ? '⌘' : 'Ctrl+'
  const modShiftPrefix = IS_MAC ? '⌘⇧' : 'Ctrl+Shift+'
  const wbOrigin = session?.windowBounds ?? session?.displayBounds ?? { x: 0, y: 0 }

  return (
    <div
      onContextMenu={handleContextMenu}
      onWheel={handleWheel}
      className="relative h-screen w-screen select-none overflow-hidden bg-transparent"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        style={{ cursor: hoverCursor }}
        className="block h-full w-full touch-none"
      />

      {/* Top-center compact status pill: snap mode + color format + fullscreen + settings + Exit */}
      {imageEl && (!selection || selection.y >= 56) && (
        <div className="pointer-events-none fixed inset-x-0 top-3 z-panel flex justify-center">
          <div className="pointer-events-auto mv-floating-dock inline-flex items-center gap-1.5 rounded-full border border-separator-strong/80 px-2.5 py-1 text-caption text-primary shadow-floating-bar">
            {!selection ? (
              <>
                <Button
                  variant={snapMode === 'off' ? 'plain' : 'secondary'}
                  size="xs"
                  onClick={handleCycleSnapMode}
                  title="切换自动吸附模式（悬停时可用 Tab 或滚轮切窗口/元素）"
                  icon={<Scan className="h-3.5 w-3.5 text-accent" strokeWidth={1.75} />}
                >
                  {snapMode === 'auto'
                    ? '元素+窗口'
                    : snapMode === 'window'
                      ? '仅窗口'
                      : '自由框选'}
                </Button>
                <Button
                  variant="plain"
                  size="xs"
                  onClick={handleCycleColorFormat}
                  title="切换取色格式 (Shift)，按 C 复制当前像素色值"
                >
                  <span className="font-mono">{colorFormat.toUpperCase()}</span>
                </Button>
                <Button
                  variant="plain"
                  size="xs"
                  onClick={handleSelectFullscreen}
                  title="一键选中整个屏幕"
                  icon={<Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />}
                >
                  全屏
                </Button>
                <span className="hidden px-1 text-secondary md:inline">
                  单击选窗口/元素 · 按住 {modKeyLabel} 松手直贴
                </span>
              </>
            ) : (
              <span className="px-1.5 text-secondary">
                双击复制 · 方向键 1px 微调 · 右键重选
              </span>
            )}
            <IconButton
              size="xs"
              label="管理贴图与快捷键"
              onClick={() => void window.api.openScreenshotManagerFromCapture(sessionId)}
            >
              <Settings2 strokeWidth={1.75} />
            </IconButton>
            <Button
              variant="danger"
              size="xs"
              onClick={handleCancel}
              icon={<X className="h-3.5 w-3.5" strokeWidth={2} />}
            >
              退出 (Esc)
            </Button>
          </div>
        </div>
      )}

      {/* Live coordinate + W x H selection pill */}
      {selection && selection.width >= 4 && selection.height >= 4 && (
        <div
          style={{ left: sizeBadgePos.x, top: sizeBadgePos.y }}
          className="pointer-events-none fixed z-panel rounded-md bg-hud/90 px-2 py-0.5 font-mono text-caption font-medium tabular-nums text-hud-text shadow-card"
        >
          {Math.round(wbOrigin.x + selection.x)}, {Math.round(wbOrigin.y + selection.y)} ·{' '}
          {Math.round(selection.width)} × {Math.round(selection.height)}
        </div>
      )}

      {/* Inline text annotation input on frozen screen */}
      {pendingText && (
        <div
          style={{ left: pendingText.x, top: pendingText.y }}
          className="fixed z-popover flex items-center gap-1 rounded-md border border-accent bg-elevated p-1 shadow-popover"
        >
          <input
            ref={textInputRef}
            type="text"
            value={pendingText.value}
            onChange={(e) =>
              setPendingText((cur) => (cur ? { ...cur, value: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commitPendingText()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setPendingText(null)
              }
            }}
            onBlur={commitPendingText}
            placeholder="输入文字，回车确认"
            className="w-40 bg-transparent px-1.5 py-0.5 text-caption text-primary outline-none"
          />
        </div>
      )}

      {/* Snipaste / WeChat-style floating selection toolbar */}
      {showFloatingToolbar && (
        <div
          ref={toolbarRef}
          style={{ left: toolbarPos.x, top: toolbarPos.y }}
          className="fixed z-popover flex flex-col items-end gap-1.5"
        >
          <div className="mv-floating-dock flex items-center gap-1 rounded-lg border border-separator-strong/90 px-1.5 py-1 shadow-floating-bar">
            {/* On-screen annotation & redaction tools */}
            <div className="flex items-center gap-0.5">
              {TOOL_ITEMS.map((item) => {
                const isSelected = activeTool === item.id
                return (
                  <IconButton
                    key={item.id}
                    size="sm"
                    active={isSelected}
                    label={item.label}
                    onClick={() => setActiveTool((cur) => (cur === item.id ? null : item.id))}
                  >
                    {item.icon}
                  </IconButton>
                )
              })}
              <IconButton
                size="sm"
                label={`撤销 (${modPrefix}Z)`}
                disabled={annotations.length === 0}
                onClick={handleUndo}
              >
                <Undo2 strokeWidth={1.75} />
              </IconButton>
              <IconButton
                size="sm"
                label={`重做 (${modShiftPrefix}Z)`}
                disabled={redoStack.length === 0}
                onClick={handleRedo}
              >
                <Redo2 strokeWidth={1.75} />
              </IconButton>
            </div>

            <div className="mx-0.5 h-5 w-px bg-separator-strong" />

            {/* User-controlled output actions (Pin & Copy placed rightmost beneath mouse release) */}
            <div className="flex items-center gap-1">
              {session?.hasActiveVault && (
                <IconButton
                  size="sm"
                  label="插入当前笔记"
                  onClick={() => void handleComplete('insert')}
                >
                  <FilePlus2 strokeWidth={1.75} />
                </IconButton>
              )}

              <IconButton
                size="sm"
                label={`保存为 PNG (${modPrefix}S)`}
                onClick={() => void handleComplete('save')}
              >
                <Download strokeWidth={1.75} />
              </IconButton>

              <IconButton
                size="sm"
                danger
                label="取消并关闭截图 (Esc)"
                onClick={handleCancel}
              >
                <X strokeWidth={2} />
              </IconButton>

              <Button
                variant="secondary"
                size="xs"
                onClick={() => void handleComplete('pin')}
                title="固定到屏幕最前悬浮显示 (快捷键 T)"
                icon={<Pin className="h-3.5 w-3.5 text-accent" strokeWidth={2} />}
              >
                贴屏
              </Button>

              <Button
                variant="primary"
                size="xs"
                onClick={() => void handleComplete('copy')}
                title="复制到剪贴板并完成 (Enter / 双击)"
                icon={<Check className="h-3.5 w-3.5" strokeWidth={2} />}
              >
                复制
              </Button>
            </div>
          </div>

          {/* Context-aware sub-bar: mosaic granularity / blur intensity / step counter / color & stroke */}
          {activeTool && (
            <div className="mv-floating-dock flex items-center gap-2 rounded-lg border border-separator-strong/80 px-2.5 py-1 shadow-popover">
              {activeTool === 'mosaic' ? (
                <>
                  <span className="text-caption text-secondary">马赛克粒度</span>
                  <div className="flex items-center gap-0.5">
                    {MOSAIC_PRESETS.map((p) => (
                      <Button
                        key={p.id}
                        variant={mosaicBlock === p.blockSize ? 'secondary' : 'plain'}
                        size="xs"
                        onClick={() => setMosaicBlock(p.blockSize)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>
                </>
              ) : activeTool === 'blur' ? (
                <>
                  <span className="text-caption text-secondary">模糊强度</span>
                  <div className="flex items-center gap-0.5">
                    {BLUR_PRESETS.map((p) => (
                      <Button
                        key={p.id}
                        variant={blurRadius === p.radius ? 'secondary' : 'plain'}
                        size="xs"
                        onClick={() => setBlurRadius(p.radius)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    {ANNOTATION_SWATCHES.map((sw) => {
                      const selected = color === sw.hex
                      return (
                        <button
                          key={sw.id}
                          type="button"
                          data-composite-row="true"
                          aria-label={sw.label}
                          title={sw.label}
                          onClick={() => setColor(sw.hex)}
                          style={{ backgroundColor: sw.hex }}
                          className={`h-4 w-4 rounded-full border border-separator-strong transition-transform ${
                            selected
                              ? 'scale-110 ring-2 ring-accent ring-offset-1 ring-offset-window'
                              : 'opacity-80 hover:opacity-100'
                          }`}
                        />
                      )
                    })}
                  </div>
                  <div className="h-4 w-px bg-separator-strong" />
                  <div className="flex items-center gap-0.5">
                    {STROKE_PRESETS.map((p) => (
                      <Button
                        key={p.id}
                        variant={strokeWidth === p.width ? 'secondary' : 'plain'}
                        size="xs"
                        onClick={() => setStrokeWidth(p.width)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>
                  {activeTool === 'step' && (
                    <>
                      <div className="h-4 w-px bg-separator-strong" />
                      <span className="text-caption tabular-nums text-secondary">
                        下一序号: {stepCounter}
                      </span>
                      <IconButton
                        size="xs"
                        label="重置序号为 1"
                        onClick={() => setStepCounter(1)}
                      >
                        <RotateCcw strokeWidth={1.75} />
                      </IconButton>
                    </>
                  )}
                </>
              )}
              {annotations.length > 0 && (
                <>
                  <div className="h-4 w-px bg-separator-strong" />
                  <IconButton
                    size="xs"
                    label="清空标注"
                    onClick={() => {
                      setAnnotations([])
                      setRedoStack([])
                      setStepCounter(1)
                    }}
                  >
                    <Eraser strokeWidth={1.75} />
                  </IconButton>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Transient center HUD feedback */}
      {hudToast && (
        <div className="pointer-events-none fixed inset-0 z-toast flex items-center justify-center">
          <div className="rounded-full bg-hud/90 px-3.5 py-1.5 text-footnote font-medium text-hud-text shadow-card">
            {hudToast}
          </div>
        </div>
      )}
    </div>
  )
}
