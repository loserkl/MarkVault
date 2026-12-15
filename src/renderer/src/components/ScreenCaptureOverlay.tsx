import { ImagePlus } from 'lucide-react'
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
import { PAGE_GUIDES } from '../data/pageGuides'
import { PageGuide } from '../ui/PageGuide'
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

const HANDLE_POSITIONS: ReadonlyArray<{ id: HandleId; className: string }> = [
  { id: 'nw', className: 'left-0 top-0' },
  { id: 'n', className: 'left-1/2 top-0' },
  { id: 'ne', className: 'left-full top-0' },
  { id: 'e', className: 'left-full top-1/2' },
  { id: 'se', className: 'left-full top-full' },
  { id: 's', className: 'left-1/2 top-full' },
  { id: 'sw', className: 'left-0 top-full' },
  { id: 'w', className: 'left-0 top-1/2' }
]

const LOUPE_GRID_N = 11
const LOUPE_CELL_PX = 11
const LOUPE_PREVIEW_PX = LOUPE_GRID_N * LOUPE_CELL_PX
const LOUPE_BOX_W = 178

function clampRectToViewport(
  rect: PinBounds,
  viewport: { width: number; height: number }
): PinBounds {
  const maxW = Math.max(1, Math.round(viewport.width))
  const maxH = Math.max(1, Math.round(viewport.height))
  const x0 = Math.max(0, Math.min(maxW - 1, Math.round(rect.x)))
  const y0 = Math.max(0, Math.min(maxH - 1, Math.round(rect.y)))
  const x1 = Math.max(x0 + 1, Math.min(maxW, Math.round(rect.x + rect.width)))
  const y1 = Math.max(y0 + 1, Math.min(maxH, Math.round(rect.y + rect.height)))
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

function positionMaskQuad(
  el: HTMLDivElement | null,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  if (!el) return
  if (w <= 0 || h <= 0) {
    if (el.style.display !== 'none') el.style.display = 'none'
    return
  }
  if (el.style.display !== 'block') el.style.display = 'block'
  el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${w}, ${h})`
}

function readSessionIdFromHash(): string {
  const [, query = ''] = window.location.hash.split('?', 2)
  return new URLSearchParams(query).get('id') ?? ''
}

function isWarmModeFromHash(): boolean {
  const [, query = ''] = window.location.hash.split('?', 2)
  return new URLSearchParams(query).get('warm') === '1'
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
  const initialSessionId = useMemo(() => readSessionIdFromHash(), [])
  const isWarmMode = useMemo(() => isWarmModeFromHash(), [])
  const [session, setSession] = useState<CaptureOverlaySession | null>(null)
  const activeSessionId = session?.id ?? initialSessionId
  const activeSessionIdRef = useRef<string>(activeSessionId)
  activeSessionIdRef.current = activeSessionId
  const [imageEl, setImageEl] = useState<HTMLImageElement | ImageBitmap | null>(null)
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))

  const [selection, setSelection] = useState<PinBounds | null>(null)
  const [dragging, setDragging] = useState(false)

  // Default to freehand selection ('off') for zero-distraction, locked-120fps dragging;
  // users can still switch to 'window' (OS window snap) or 'auto' (element + window) from the top bar.
  const [snapMode, setSnapMode] = useState<SnapMode>('off')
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
  const [pendingText, setPendingText] = useState<PendingText | null>(null)
  const [hudToast, setHudToast] = useState<string | null>(null)

  // Pure GPU-Composited Layer Stack (0 full-screen 5K canvas repaints during hover/drag-select!):
  // 1. bgCanvasRef        — Static frozen desktop (alpha: false, painted ONCE per session)
  // 2. committedCanvasRef — Committed annotations (allocated ONLY when annotations exist)
  // 3. draftCanvasRef     — Live annotation stroke (allocated ONLY while actively drawing a tool)
  // 4. GPU DOM quads      — 4 dim-mask divs + selection/snap frame + 2 1px crosshairs + tiny 121x121 loupe
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const draftCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const draftCtxRef = useRef<CanvasRenderingContext2D | null>(null)
  const interactionLayerRef = useRef<HTMLDivElement | null>(null)

  const maskTopRef = useRef<HTMLDivElement | null>(null)
  const maskBottomRef = useRef<HTMLDivElement | null>(null)
  const maskLeftRef = useRef<HTMLDivElement | null>(null)
  const maskRightRef = useRef<HTMLDivElement | null>(null)
  const frameBoxRef = useRef<HTMLDivElement | null>(null)
  const frameHandlesRef = useRef<HTMLDivElement | null>(null)
  const frameBadgeRef = useRef<HTMLDivElement | null>(null)
  const crossVRef = useRef<HTMLDivElement | null>(null)
  const crossHRef = useRef<HTMLDivElement | null>(null)
  const loupeBoxRef = useRef<HTMLDivElement | null>(null)
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const loupeCtxRef = useRef<CanvasRenderingContext2D | null>(null)
  const loupeColorRowRef = useRef<HTMLDivElement | null>(null)
  const loupeSwatchRef = useRef<HTMLSpanElement | null>(null)
  const loupeColorTextRef = useRef<HTMLSpanElement | null>(null)
  const loupeCoordRef = useRef<HTMLDivElement | null>(null)
  const loupeHintRef = useRef<HTMLDivElement | null>(null)

  const surfaceRef = useRef<PixelSurface | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const dragRef = useRef<DragInteraction | null>(null)

  // High-frequency imperative refs (NEVER trigger React re-renders on pointermove!)
  const cursorPosRef = useRef<{ x: number; y: number } | null>(null)
  const liveSelectionRef = useRef<PinBounds | null>(null)
  const liveDraftRef = useRef<AnnotationItem | null>(null)
  const snapCandidatesRef = useRef<SnapCandidate[]>([])
  const snapIndexRef = useRef<number>(0)
  const draggingRef = useRef(false)
  const sessionRef = useRef<CaptureOverlaySession | null>(null)
  sessionRef.current = session
  const snapModeRef = useRef<SnapMode>(snapMode)
  snapModeRef.current = snapMode
  const colorFormatRef = useRef<PickedColorFormat>(colorFormat)
  colorFormatRef.current = colorFormat
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport

  const lastColorStrRef = useRef<string>('')
  const lastSnapBucketRef = useRef<string>('')
  const lastMaskKeyRef = useRef<string>('')
  const lastElementScanAtRef = useRef<number>(0)
  const elementScanTimerRef = useRef<number | null>(null)
  const hudTimerRef = useRef<number | null>(null)
  const drawRafRef = useRef<number | null>(null)
  const samplerTimerRef = useRef<number | null>(null)
  const submittingRef = useRef(false)
  const revealedSessionIdRef = useRef<string>('')
  const decodeSeqRef = useRef(0)
  const decodingImgRef = useRef<HTMLImageElement | null>(null)

  // Keep liveSelectionRef synchronized whenever React selection state changes (e.g. keyboard nudge, fullscreen, right-click reset)
  liveSelectionRef.current = dragRef.current ? liveSelectionRef.current : selection
  draggingRef.current = dragging

  const showHud = useCallback((msg: string) => {
    setHudToast(msg)
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    hudTimerRef.current = window.setTimeout(() => {
      hudTimerRef.current = null
      setHudToast(null)
    }, 1100)
  }, [])

  const getHoveredSnap = useCallback((): SnapCandidate | null => {
    if (liveSelectionRef.current || snapModeRef.current === 'off') return null
    const all = snapCandidatesRef.current
    if (all.length === 0) return null
    const filtered =
      snapModeRef.current === 'window' ? all.filter((c) => c.kind !== 'element') : all
    if (filtered.length === 0) return null
    return filtered[((snapIndexRef.current % filtered.length) + filtered.length) % filtered.length] ?? filtered[0]
  }, [])

  const hideLiveVisuals = useCallback(() => {
    for (const el of [
      maskTopRef.current,
      maskBottomRef.current,
      maskLeftRef.current,
      maskRightRef.current,
      frameBoxRef.current,
      frameBadgeRef.current,
      crossVRef.current,
      crossHRef.current,
      loupeBoxRef.current
    ]) {
      if (el && el.style.display !== 'none') el.style.display = 'none'
    }
    lastMaskKeyRef.current = ''
  }, [])

  /**
   * Pure GPU-Composited Live Overlay Updater (< 0.15ms per frame, 0 React re-renders, 0 full-screen canvas repaints).
   * - Updates 4 dim-mask quads + frame box ONLY when the cutout rect actually changes.
   * - Moves 1px crosshairs & tiny 121x121 loupe purely via GPU translate3d.
   * - Allocates full-screen draftCanvasRef ONLY while actively drawing an annotation stroke.
   */
  const drawLiveOverlay = useCallback(() => {
    const curSession = sessionRef.current
    if (!curSession) {
      hideLiveVisuals()
      return
    }
    const { width: vw, height: vh } = viewportRef.current
    const sel = liveSelectionRef.current
    const draft = liveDraftRef.current
    const hoveredSnap = sel ? null : getHoveredSnap()
    const cursorPos = cursorPosRef.current
    const isDraggingNow = draggingRef.current
    const curColorFmt = colorFormatRef.current

    // 1. Live annotation draft canvas (allocated ONLY while drawing; 0 MB VRAM during hover/drag-select!)
    const draftCanvas = draftCanvasRef.current
    if (draftCanvas) {
      if (sel && draft) {
        const dpr = window.devicePixelRatio || 1
        const targetW = Math.max(1, Math.round(vw * dpr))
        const targetH = Math.max(1, Math.round(vh * dpr))
        if (draftCanvas.width !== targetW || draftCanvas.height !== targetH) {
          draftCanvas.width = targetW
          draftCanvas.height = targetH
          draftCtxRef.current = draftCanvas.getContext('2d')
        }
        const dctx = (draftCtxRef.current ??= draftCanvas.getContext('2d'))
        if (dctx) {
          dctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          dctx.clearRect(0, 0, vw, vh)
          dctx.save()
          dctx.beginPath()
          dctx.rect(sel.x, sel.y, sel.width, sel.height)
          dctx.clip()
          drawAnnotationItem(dctx, draft, {
            bgCanvas: bgCanvasRef.current,
            surface: surfaceRef.current
          })
          dctx.restore()
        }
      } else if (draftCanvas.width !== 0 || draftCanvas.height !== 0) {
        draftCanvas.width = 0
        draftCanvas.height = 0
        draftCtxRef.current = null
      }
    }

    // 2. GPU-composited dim mask + selection/snap frame + badge (skipped completely if unchanged!)
    const cutout = sel ?? hoveredSnap?.rect ?? null
    const cutoutMode = sel
      ? isDraggingNow
        ? 'sel-drag'
        : 'sel'
      : hoveredSnap
        ? `snap-${hoveredSnap.kind}-${hoveredSnap.label}`
        : 'none'
    const maskKey = cutout
      ? `${cutoutMode}|${Math.round(cutout.x)},${Math.round(cutout.y)},${Math.round(cutout.width)},${Math.round(cutout.height)}|${vw}x${vh}`
      : `none|${vw}x${vh}`

    if (maskKey !== lastMaskKeyRef.current) {
      lastMaskKeyRef.current = maskKey
      if (!cutout) {
        positionMaskQuad(maskTopRef.current, 0, 0, vw, vh)
        positionMaskQuad(maskBottomRef.current, 0, 0, 0, 0)
        positionMaskQuad(maskLeftRef.current, 0, 0, 0, 0)
        positionMaskQuad(maskRightRef.current, 0, 0, 0, 0)
      } else {
        const cx = Math.max(0, Math.min(vw, Math.round(cutout.x)))
        const cy = Math.max(0, Math.min(vh, Math.round(cutout.y)))
        const cw = Math.max(0, Math.min(vw - cx, Math.round(cutout.width)))
        const ch = Math.max(0, Math.min(vh - cy, Math.round(cutout.height)))
        positionMaskQuad(maskTopRef.current, 0, 0, vw, cy)
        positionMaskQuad(maskBottomRef.current, 0, cy + ch, vw, Math.max(0, vh - (cy + ch)))
        positionMaskQuad(maskLeftRef.current, 0, cy, cx, ch)
        positionMaskQuad(maskRightRef.current, cx + cw, cy, Math.max(0, vw - (cx + cw)), ch)
      }

      const frameEl = frameBoxRef.current
      const handlesEl = frameHandlesRef.current
      if (frameEl) {
        if (!cutout) {
          if (frameEl.style.display !== 'none') frameEl.style.display = 'none'
        } else {
          const cx = Math.max(0, Math.min(vw, Math.round(cutout.x)))
          const cy = Math.max(0, Math.min(vh, Math.round(cutout.y)))
          const cw = Math.max(1, Math.min(vw - cx, Math.round(cutout.width)))
          const ch = Math.max(1, Math.min(vh - cy, Math.round(cutout.height)))
          if (frameEl.style.display !== 'block') frameEl.style.display = 'block'
          frameEl.style.transform = `translate3d(${cx}px, ${cy}px, 0)`
          frameEl.style.width = `${cw}px`
          frameEl.style.height = `${ch}px`
          if (sel) {
            frameEl.style.borderWidth = '1.5px'
            frameEl.style.borderColor = OVERLAY_CANVAS_COLORS.selectionBorder
            frameEl.style.boxShadow = `0 0 0 1px ${OVERLAY_CANVAS_COLORS.selectionBorderGlow}`
            if (handlesEl && handlesEl.style.display !== 'block') handlesEl.style.display = 'block'
          } else if (hoveredSnap) {
            frameEl.style.borderWidth = '2px'
            frameEl.style.borderColor =
              hoveredSnap.kind === 'element'
                ? OVERLAY_CANVAS_COLORS.snapElementBorder
                : OVERLAY_CANVAS_COLORS.snapWindowBorder
            frameEl.style.boxShadow = `0 0 0 1.5px ${OVERLAY_CANVAS_COLORS.selectionBorderGlow}`
            if (handlesEl && handlesEl.style.display !== 'none') handlesEl.style.display = 'none'
          }
        }
      }

      const badgeEl = frameBadgeRef.current
      if (badgeEl) {
        if (sel && isDraggingNow && sel.width >= 4 && sel.height >= 4) {
          const wb = curSession.windowBounds ?? curSession.displayBounds ?? { x: 0, y: 0 }
          const text = `${Math.round(wb.x + sel.x)}, ${Math.round(wb.y + sel.y)} · ${Math.round(sel.width)} × ${Math.round(sel.height)}`
          if (badgeEl.textContent !== text) badgeEl.textContent = text
          const bx = Math.max(8, Math.min(vw - 210, Math.round(sel.x)))
          const by = sel.y - 28 >= 8 ? Math.round(sel.y - 28) : Math.round(sel.y + 8)
          if (badgeEl.style.display !== 'block') badgeEl.style.display = 'block'
          badgeEl.style.transform = `translate3d(${bx}px, ${by}px, 0)`
        } else if (!sel && hoveredSnap) {
          const r = hoveredSnap.rect
          const kindPrefix =
            hoveredSnap.kind === 'element'
              ? '元素'
              : hoveredSnap.kind === 'window'
                ? '窗口'
                : '全屏'
          const text = `${kindPrefix} · ${hoveredSnap.label} (${Math.round(r.width)}×${Math.round(r.height)})`
          if (badgeEl.textContent !== text) badgeEl.textContent = text
          const bx = Math.max(8, Math.min(vw - 260, Math.round(r.x)))
          const by = r.y >= 30 ? Math.round(r.y - 28) : Math.round(r.y + 8)
          if (badgeEl.style.display !== 'block') badgeEl.style.display = 'block'
          badgeEl.style.transform = `translate3d(${bx}px, ${by}px, 0)`
        } else if (badgeEl.style.display !== 'none') {
          badgeEl.style.display = 'none'
        }
      }
    }

    // 3. GPU-composited 1px Crosshair + tiny 121x121 Magnifying Loupe
    const showLoupe = Boolean(
      cursorPos &&
        (!sel || (isDraggingNow && dragRef.current?.mode === 'create'))
    )
    const crossV = crossVRef.current
    const crossH = crossHRef.current
    const loupeBox = loupeBoxRef.current

    if (!showLoupe || !cursorPos) {
      if (crossV && crossV.style.display !== 'none') crossV.style.display = 'none'
      if (crossH && crossH.style.display !== 'none') crossH.style.display = 'none'
      if (loupeBox && loupeBox.style.display !== 'none') loupeBox.style.display = 'none'
      return
    }

    const mx = Math.round(cursorPos.x)
    const my = Math.round(cursorPos.y)

    if (!sel) {
      if (crossV) {
        if (crossV.style.display !== 'block') crossV.style.display = 'block'
        crossV.style.transform = `translate3d(${mx}px, 0, 0)`
      }
      if (crossH) {
        if (crossH.style.display !== 'block') crossH.style.display = 'block'
        crossH.style.transform = `translate3d(0, ${my}px, 0)`
      }
    } else {
      if (crossV && crossV.style.display !== 'none') crossV.style.display = 'none'
      if (crossH && crossH.style.display !== 'none') crossH.style.display = 'none'
    }

    const bg = bgCanvasRef.current
    const loupeCanvas = loupeCanvasRef.current
    if (!loupeBox || !loupeCanvas || !bg || bg.width <= 0 || bg.height <= 0) {
      if (loupeBox && loupeBox.style.display !== 'none') loupeBox.style.display = 'none'
      return
    }

    const surface = surfaceRef.current
    const boxH = surface ? LOUPE_PREVIEW_PX + 60 : LOUPE_PREVIEW_PX + 44
    const offset = 22
    const lx =
      mx + offset + LOUPE_BOX_W <= vw - 8
        ? mx + offset
        : Math.max(8, mx - offset - LOUPE_BOX_W)
    const ly =
      my + offset + boxH <= vh - 8 ? my + offset : Math.max(8, my - offset - boxH)

    if (loupeBox.style.display !== 'block') loupeBox.style.display = 'block'
    loupeBox.style.transform = `translate3d(${lx}px, ${ly}px, 0)`

    // Single 121x121 GPU-to-GPU blit (400x-1000x fewer pixels than full-screen Retina canvas!)
    const lctx = (loupeCtxRef.current ??= loupeCanvas.getContext('2d', { alpha: false }))
    if (lctx) {
      const half = Math.floor(LOUPE_GRID_N / 2)
      const px = Math.max(0, Math.min(vw - 1, mx))
      const py = Math.max(0, Math.min(vh - 1, my))
      lctx.fillStyle = OVERLAY_CANVAS_COLORS.loupeBg
      lctx.fillRect(0, 0, LOUPE_PREVIEW_PX, LOUPE_PREVIEW_PX)
      lctx.imageSmoothingEnabled = false
      const srcX0 = Math.max(0, px - half)
      const srcY0 = Math.max(0, py - half)
      const srcX1 = Math.min(vw, px - half + LOUPE_GRID_N)
      const srcY1 = Math.min(vh, py - half + LOUPE_GRID_N)
      if (srcX1 > srcX0 && srcY1 > srcY0) {
        const scaleX = bg.width / Math.max(1, vw)
        const scaleY = bg.height / Math.max(1, vh)
        lctx.drawImage(
          bg,
          srcX0 * scaleX,
          srcY0 * scaleY,
          (srcX1 - srcX0) * scaleX,
          (srcY1 - srcY0) * scaleY,
          (srcX0 - (px - half)) * LOUPE_CELL_PX,
          (srcY0 - (py - half)) * LOUPE_CELL_PX,
          (srcX1 - srcX0) * LOUPE_CELL_PX,
          (srcY1 - srcY0) * LOUPE_CELL_PX
        )
      }
    }

    const colorRow = loupeColorRowRef.current
    if (surface) {
      const sx = Math.max(0, Math.min(surface.width - 1, mx))
      const sy = Math.max(0, Math.min(surface.height - 1, my))
      const pIdx = (sy * surface.width + sx) * 4
      const r = surface.data[pIdx]
      const g = surface.data[pIdx + 1]
      const b = surface.data[pIdx + 2]
      const formattedColor = formatPickedColor(r, g, b, curColorFmt)
      const hexFill = formatPickedColor(r, g, b, 'hex')
      lastColorStrRef.current = formattedColor
      if (colorRow && colorRow.style.display !== 'flex') colorRow.style.display = 'flex'
      if (loupeSwatchRef.current && loupeSwatchRef.current.style.backgroundColor !== hexFill) {
        loupeSwatchRef.current.style.backgroundColor = hexFill
      }
      if (loupeColorTextRef.current && loupeColorTextRef.current.textContent !== formattedColor) {
        loupeColorTextRef.current.textContent = formattedColor
      }
      const hint = 'C 复制色值 · Shift 切格式 · Tab 切层'
      if (loupeHintRef.current && loupeHintRef.current.textContent !== hint) {
        loupeHintRef.current.textContent = hint
      }
    } else {
      if (colorRow && colorRow.style.display !== 'none') colorRow.style.display = 'none'
      const hint =
        snapModeRef.current === 'off' ? '拖选区域 · C 取色' : '拖选区域 · 单击选窗口 · C 取色'
      if (loupeHintRef.current && loupeHintRef.current.textContent !== hint) {
        loupeHintRef.current.textContent = hint
      }
    }

    const wb = curSession.windowBounds ?? curSession.displayBounds ?? { x: 0, y: 0 }
    const coordText = `X:${Math.round(wb.x + mx)}  Y:${Math.round(wb.y + my)}`
    if (loupeCoordRef.current && loupeCoordRef.current.textContent !== coordText) {
      loupeCoordRef.current.textContent = coordText
    }
  }, [getHoveredSnap, hideLiveVisuals])

  const scheduleLiveDraw = useCallback(() => {
    if (drawRafRef.current !== null) return
    drawRafRef.current = window.requestAnimationFrame(() => {
      drawRafRef.current = null
      drawLiveOverlay()
    })
  }, [drawLiveOverlay])

  const clearCanvasBackingStores = useCallback(() => {
    for (const c of [bgCanvasRef.current, committedCanvasRef.current, draftCanvasRef.current]) {
      if (c) {
        c.width = 0
        c.height = 0
      }
    }
    draftCtxRef.current = null
    surfaceRef.current = null
    hideLiveVisuals()
  }, [hideLiveVisuals])

  const resetInteractionState = useCallback(() => {
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current)
      hudTimerRef.current = null
    }
    if (drawRafRef.current !== null) {
      window.cancelAnimationFrame(drawRafRef.current)
      drawRafRef.current = null
    }
    if (samplerTimerRef.current !== null) {
      window.clearTimeout(samplerTimerRef.current)
      samplerTimerRef.current = null
    }
    if (elementScanTimerRef.current !== null) {
      window.clearTimeout(elementScanTimerRef.current)
      elementScanTimerRef.current = null
    }
    lastElementScanAtRef.current = 0
    lastMaskKeyRef.current = ''
    dragRef.current = null
    cursorPosRef.current = null
    liveSelectionRef.current = null
    liveDraftRef.current = null
    snapCandidatesRef.current = []
    snapIndexRef.current = 0
    draggingRef.current = false
    lastColorStrRef.current = ''
    lastSnapBucketRef.current = ''
    submittingRef.current = false
    revealedSessionIdRef.current = ''
    decodeSeqRef.current++
    if (decodingImgRef.current) {
      decodingImgRef.current.src = ''
      decodingImgRef.current = null
    }
    surfaceRef.current = null
    hideLiveVisuals()
    setSelection(null)
    setDragging(false)
    setActiveTool(null)
    setStepCounter(1)
    setAnnotations([])
    setRedoStack([])
    setPendingText(null)
    setHudToast(null)
  }, [hideLiveVisuals])

  // Kick off off-thread image decode immediately on IPC arrival (in parallel with React state commit)
  const applyIncomingSession = useCallback(
    (next: CaptureOverlaySession) => {
      if (sessionRef.current?.id === next.id) return
      resetInteractionState()
      setImageEl(null)
      const nextW = Math.max(
        1,
        Math.round(
          window.innerWidth >= 64
            ? window.innerWidth
            : next.windowBounds?.width || window.innerWidth
        )
      )
      const nextH = Math.max(
        1,
        Math.round(
          window.innerHeight >= 64
            ? window.innerHeight
            : next.windowBounds?.height || window.innerHeight
        )
      )
      setViewport({ width: nextW, height: nextH })
      setSession(next)

      if (next.imageUrl) {
        const seq = ++decodeSeqRef.current
        const targetSessionId = next.id
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.decoding = 'async'
        img.src = next.imageUrl
        decodingImgRef.current = img
        void img
          .decode()
          .then(() => {
            if (decodeSeqRef.current !== seq) {
              img.src = ''
              return
            }
            setImageEl(img)
          })
          .catch(() => {
            if (decodeSeqRef.current === seq) {
              void window.api.cancelInteractiveCapture(targetSessionId)
            }
          })
      }
    },
    [resetInteractionState]
  )

  // Fetch initial session (or register warm-window standby IPC listeners for instant <150ms reuse)
  useEffect(() => {
    let active = true
    const offStart = window.api.onCaptureStartSession((incoming) => {
      if (!active || !incoming) return
      applyIncomingSession(incoming)
    })
    const offReset = window.api.onCaptureReset(() => {
      if (!active) return
      resetInteractionState()
      setImageEl(null)
      setSession(null)
      clearCanvasBackingStores()
    })
    void window.api
      .getCaptureSession(initialSessionId || undefined)
      .then((res) => {
        if (!active) return
        if (!res) {
          if (isWarmMode) {
            // Pre-warm capture-frame:// Mojo protocol pipe during idle startup (saves ~35ms on first capture)
            void fetch('capture-frame://frame/__warmup', { cache: 'no-store' }).catch(() => undefined)
          } else if (initialSessionId) {
            void window.api.cancelInteractiveCapture(initialSessionId)
          }
          return
        }
        applyIncomingSession(res)
      })
      .catch(() => {
        if (!isWarmMode && initialSessionId) {
          void window.api.cancelInteractiveCapture(initialSessionId).catch(() => undefined)
        }
      })
    const offWindows = window.api.onCaptureWindowsUpdated((windows) => {
      setSession((prev) => (prev ? { ...prev, windows } : prev))
      lastSnapBucketRef.current = ''
      if (cursorPosRef.current && !liveSelectionRef.current) {
        scheduleLiveDraw()
      }
    })
    const onResize = () => {
      if (!sessionRef.current) return
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => {
      active = false
      offStart()
      offReset()
      offWindows()
      window.removeEventListener('resize', onResize)
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
      if (drawRafRef.current !== null) {
        window.cancelAnimationFrame(drawRafRef.current)
        drawRafRef.current = null
      }
      if (samplerTimerRef.current !== null) {
        window.clearTimeout(samplerTimerRef.current)
        samplerTimerRef.current = null
      }
      if (elementScanTimerRef.current !== null) {
        window.clearTimeout(elementScanTimerRef.current)
        elementScanTimerRef.current = null
      }
      decodeSeqRef.current++
      if (decodingImgRef.current) {
        decodingImgRef.current.src = ''
        decodingImgRef.current = null
      }
      clearCanvasBackingStores()
    }
  }, [
    applyIncomingSession,
    clearCanvasBackingStores,
    initialSessionId,
    isWarmMode,
    resetInteractionState,
    scheduleLiveDraw
  ])

  // Compute exact pixel crop matching windowBounds inside displayBounds (handles macOS menu bar/notch cleanly)
  const sourceCrop = useMemo(() => {
    if (!imageEl || !session) return undefined
    const natW = 'naturalWidth' in imageEl ? imageEl.naturalWidth || imageEl.width : imageEl.width
    const natH = 'naturalHeight' in imageEl ? imageEl.naturalHeight || imageEl.height : imageEl.height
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

  // Layer 1 (GPU Static Background): paint frozen screenshot ONCE + reveal overlay immediately,
  // then warm up the offscreen PixelSurface asynchronously on the next frame (0ms reveal block!)
  useEffect(() => {
    const bgCanvas = bgCanvasRef.current
    if (!bgCanvas || !imageEl || !session) return
    const curSessionId = session.id
    const dpr = window.devicePixelRatio || 1
    const vw = viewport.width
    const vh = viewport.height
    const targetW = Math.max(1, Math.round(vw * dpr))
    const targetH = Math.max(1, Math.round(vh * dpr))
    if (bgCanvas.width !== targetW || bgCanvas.height !== targetH) {
      bgCanvas.width = targetW
      bgCanvas.height = targetH
    }
    const bctx = bgCanvas.getContext('2d', { alpha: false })
    if (bctx) {
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (sourceCrop) {
        bctx.drawImage(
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
        bctx.drawImage(imageEl, 0, 0, vw, vh)
      }
    }

    // Invalidate cached logical pixel sampler & snap cache whenever viewport/sourceCrop changes
    surfaceRef.current = null
    lastSnapBucketRef.current = ''
    lastMaskKeyRef.current = ''
    snapCandidatesRef.current = []

    // Paint initial dim overlay immediately
    drawLiveOverlay()

    // Reveal the window on the very next GPU frame right after synchronous canvas draw (saves ~16ms vs double-rAF)
    if (curSessionId && revealedSessionIdRef.current !== curSessionId) {
      revealedSessionIdRef.current = curSessionId
      window.requestAnimationFrame(() => {
        if (activeSessionIdRef.current !== curSessionId) return
        void window.api
          .markCaptureReady(curSessionId)
          .then((actualBounds) => {
            if (!actualBounds || activeSessionIdRef.current !== curSessionId) return
            setSession((prev) => {
              if (!prev || prev.id !== curSessionId) return prev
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
            if (actualBounds.width >= 64 && actualBounds.height >= 64) {
              setViewport((prev) =>
                prev.width === actualBounds.width && prev.height === actualBounds.height
                  ? prev
                  : { width: actualBounds.width, height: actualBounds.height }
              )
            }
          })
          .catch(() => undefined)
      })
    }

    return () => {
      if (samplerTimerRef.current !== null) {
        window.clearTimeout(samplerTimerRef.current)
        samplerTimerRef.current = null
      }
    }
  }, [drawLiveOverlay, imageEl, session?.id, sourceCrop, viewport.height, viewport.width])

  // Build offscreen logical PixelSurface lazily ONLY when needed (optional element snap, mosaic tool, or C color pick).
  // Default 'window' mode skips full-screen getImageData() completely for 0ms hitch & 0 MB extra RAM!
  const ensurePixelSurface = useCallback((): PixelSurface | null => {
    if (surfaceRef.current) return surfaceRef.current
    if (!imageEl || !sessionRef.current) return null
    const { width: vw, height: vh } = viewportRef.current
    const sampler = document.createElement('canvas')
    sampler.width = Math.max(1, vw)
    sampler.height = Math.max(1, vh)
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
    sampler.width = 0
    sampler.height = 0
    return surfaceRef.current
  }, [imageEl, sourceCrop])

  useEffect(() => {
    if (!imageEl || !session) return
    if (snapMode !== 'auto' && activeTool !== 'mosaic') return
    if (surfaceRef.current) return
    const curSessionId = session.id
    if (samplerTimerRef.current !== null) window.clearTimeout(samplerTimerRef.current)
    samplerTimerRef.current = window.setTimeout(() => {
      samplerTimerRef.current = null
      if (activeSessionIdRef.current !== curSessionId) return
      ensurePixelSurface()
      lastSnapBucketRef.current = ''
      if (cursorPosRef.current) scheduleLiveDraw()
    }, 16)
    return () => {
      if (samplerTimerRef.current !== null) {
        window.clearTimeout(samplerTimerRef.current)
        samplerTimerRef.current = null
      }
    }
  }, [activeTool, ensurePixelSurface, imageEl, scheduleLiveDraw, session, snapMode])

  // Layer 2 (GPU Committed Annotations): allocate full-screen DPR backing store ONLY when annotations exist
  // (saves ~30-60 MB GPU VRAM on 4K/5K captures without annotations!)
  useEffect(() => {
    const committedCanvas = committedCanvasRef.current
    if (!committedCanvas || !session) return
    if (!selection || annotations.length === 0) {
      if (committedCanvas.width !== 0 || committedCanvas.height !== 0) {
        committedCanvas.width = 0
        committedCanvas.height = 0
      }
      return
    }
    const dpr = window.devicePixelRatio || 1
    const vw = viewport.width
    const vh = viewport.height
    const targetW = Math.max(1, Math.round(vw * dpr))
    const targetH = Math.max(1, Math.round(vh * dpr))
    if (committedCanvas.width !== targetW || committedCanvas.height !== targetH) {
      committedCanvas.width = targetW
      committedCanvas.height = targetH
    }
    const cctx = committedCanvas.getContext('2d')
    if (!cctx) return
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    cctx.clearRect(0, 0, vw, vh)

    cctx.save()
    cctx.beginPath()
    cctx.rect(selection.x, selection.y, selection.width, selection.height)
    cctx.clip()
    const backdrop = { bgCanvas: bgCanvasRef.current, surface: surfaceRef.current }
    for (const item of annotations) {
      drawAnnotationItem(cctx, item, backdrop)
    }
    cctx.restore()
  }, [annotations, selection, session, viewport.height, viewport.width])

  // Re-paint Layer 3 whenever low-frequency React state changes (selection commit, snapMode, colorFormat, dragging toggle)
  useEffect(() => {
    if (!session) return
    scheduleLiveDraw()
  }, [colorFormat, dragging, scheduleLiveDraw, selection, session, snapMode, viewport])

  useEffect(() => {
    if (!pendingText) return
    const frame = window.requestAnimationFrame(() => textInputRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [pendingText])

  const updateSnapAt = useCallback(
    (x: number, y: number, force = false) => {
      const curSession = sessionRef.current
      if (liveSelectionRef.current || snapModeRef.current === 'off' || !curSession) return

      const currentHovered = getHoveredSnap()
      const cursorOutsideCurrent = Boolean(currentHovered && !pointInRect(currentHovered.rect, x, y))
      const bucket = `${Math.floor(x / 12)},${Math.floor(y / 12)},${snapModeRef.current}`
      if (!force && !cursorOutsideCurrent && bucket === lastSnapBucketRef.current) return
      lastSnapBucketRef.current = bucket

      const now = performance.now()
      const isAuto = snapModeRef.current === 'auto'

      if (!force && isAuto && !cursorOutsideCurrent && currentHovered?.kind === 'element' && now - lastElementScanAtRef.current < 85) {
        return
      }

      if (isAuto && surfaceRef.current && !force && now - lastElementScanAtRef.current < 85) {
        // Schedule one trailing scan instead of wiping out element snapping with surface: null mid-move
        if (elementScanTimerRef.current !== null) {
          window.clearTimeout(elementScanTimerRef.current)
        }
        const waitMs = Math.max(16, Math.round(85 - (now - lastElementScanAtRef.current)))
        elementScanTimerRef.current = window.setTimeout(() => {
          elementScanTimerRef.current = null
          const pos = cursorPosRef.current
          if (!pos || liveSelectionRef.current || snapModeRef.current !== 'auto') return
          updateSnapAt(pos.x, pos.y, true)
          scheduleLiveDraw()
        }, waitMs)
        if (!cursorOutsideCurrent) return
      }

      const allowElementScan = isAuto && Boolean(surfaceRef.current)
      if (allowElementScan) {
        lastElementScanAtRef.current = now
        if (elementScanTimerRef.current !== null) {
          window.clearTimeout(elementScanTimerRef.current)
          elementScanTimerRef.current = null
        }
      }
      const next = resolveSnapCandidatesAtPoint({
        x,
        y,
        viewport: viewportRef.current,
        windowBounds: curSession.windowBounds ?? curSession.displayBounds,
        osWindows: curSession.windows ?? [],
        surface: allowElementScan ? surfaceRef.current : null
      })
      snapCandidatesRef.current = next
      snapIndexRef.current = 0
    },
    [getHoveredSnap, scheduleLiveDraw]
  )

  const handleCancel = useCallback(() => {
    const curId = activeSessionIdRef.current
    if (submittingRef.current || !curId) return
    submittingRef.current = true
    void window.api.cancelInteractiveCapture(curId).catch(() => {
      submittingRef.current = false
    })
  }, [])

  const commitPendingText = useCallback(() => {
    if (!pendingText) return
    const cur = pendingText
    setPendingText(null)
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
  }, [color, pendingText, strokeWidth])

  const handleComplete = useCallback(
    async (action: CaptureAction, rectOverride?: PinBounds) => {
      const rawRect = rectOverride ?? selection
      if (submittingRef.current || !imageEl || !rawRect) return
      const targetRect = clampRectToViewport(rawRect, viewport)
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
      try {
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
        const curId = activeSessionIdRef.current
        if (!curId) {
          submittingRef.current = false
          return
        }
        await window.api.completeInteractiveCapture({
          sessionId: curId,
          action,
          dataUrl,
          rect: targetRect
        })
      } catch {
        submittingRef.current = false
      }
    },
    [annotations, color, imageEl, pendingText, selection, sourceCrop, strokeWidth, viewport]
  )

  const handleUndo = useCallback(() => {
    if (annotations.length === 0) return
    const last = annotations[annotations.length - 1]
    setAnnotations((prev) => prev.slice(0, -1))
    setRedoStack((r) => [...r, last])
    if (last.kind === 'step') {
      setStepCounter(last.num)
    }
  }, [annotations])

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return
    const last = redoStack[redoStack.length - 1]
    setRedoStack((prev) => prev.slice(0, -1))
    setAnnotations((a) => [...a, last])
    if (last.kind === 'step') {
      setStepCounter(last.num + 1)
    }
  }, [redoStack])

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
      const next: SnapMode = cur === 'off' ? 'window' : cur === 'window' ? 'auto' : 'off'
      showHud(
        next === 'off'
          ? '吸附：自由框选'
          : next === 'window'
            ? '吸附：仅识别窗口'
            : '吸附：元素与窗口'
      )
      return next
    })
  }, [showHud])

  // Keyboard shortcuts (Shift clean tap cycles color format without colliding with Shift+Arrow / Ctrl+Shift+Z)
  useEffect(() => {
    let shiftTapPending = false
    const onKeyDown = (e: KeyboardEvent) => {
      if (!sessionRef.current) return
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
        snapIndexRef.current += 1
        scheduleLiveDraw()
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
      } else if (!mod && key === 'c' && !selection && cursorPosRef.current) {
        e.preventDefault()
        let picked = lastColorStrRef.current
        if (!picked) {
          const surf = ensurePixelSurface()
          if (surf) {
            const sx = Math.max(0, Math.min(surf.width - 1, Math.round(cursorPosRef.current.x)))
            const sy = Math.max(0, Math.min(surf.height - 1, Math.round(cursorPosRef.current.y)))
            const pIdx = (sy * surf.width + sx) * 4
            picked = formatPickedColor(
              surf.data[pIdx],
              surf.data[pIdx + 1],
              surf.data[pIdx + 2],
              colorFormatRef.current
            )
            lastColorStrRef.current = picked
            scheduleLiveDraw()
          }
        }
        if (picked) {
          void window.api.copyCaptureText(picked).then(() => {
            showHud(`已复制色值 ${picked}`)
          })
        }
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
        } else if (cursorPosRef.current) {
          const nx = Math.max(0, Math.min(viewport.width - 1, cursorPosRef.current.x + dx))
          const ny = Math.max(0, Math.min(viewport.height - 1, cursorPosRef.current.y + dy))
          cursorPosRef.current = { x: nx, y: ny }
          updateSnapAt(nx, ny, true)
          scheduleLiveDraw()
        }
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (!sessionRef.current) return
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
    ensurePixelSurface,
    handleCancel,
    handleComplete,
    handleCycleColorFormat,
    handleRedo,
    handleUndo,
    pendingText,
    scheduleLiveDraw,
    selection,
    showHud,
    snapMode,
    updateSnapAt,
    viewport.height,
    viewport.width
  ])

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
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
          liveSelectionRef.current = { ...selection }
          draggingRef.current = true
          setDragging(true)
          return
        }

        if (pointInRect(selection, x, y)) {
          if (activeTool === 'text') {
            void window.api.focusCaptureWindow(activeSessionIdRef.current)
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
            draggingRef.current = true
            setDragging(true)
            if (activeTool === 'rect') {
              liveDraftRef.current = { kind: 'rect', x, y, w: 0, h: 0, color, lineWidth: strokeWidth }
            } else if (activeTool === 'ellipse') {
              liveDraftRef.current = { kind: 'ellipse', x, y, w: 0, h: 0, color, lineWidth: strokeWidth }
            } else if (activeTool === 'arrow') {
              liveDraftRef.current = { kind: 'arrow', x1: x, y1: y, x2: x, y2: y, color, lineWidth: strokeWidth }
            } else if (activeTool === 'pen' || activeTool === 'highlight') {
              liveDraftRef.current = { kind: activeTool, points: [{ x, y }], color, lineWidth: strokeWidth }
            } else if (activeTool === 'mosaic') {
              liveDraftRef.current = { kind: 'mosaic', x, y, w: 0, h: 0, blockSize: mosaicBlock }
            } else if (activeTool === 'blur') {
              liveDraftRef.current = { kind: 'blur', x, y, w: 0, h: 0, radius: blurRadius }
            }
            scheduleLiveDraw()
            return
          }

          e.currentTarget.setPointerCapture(e.pointerId)
          dragRef.current = {
            mode: 'move',
            startX: x,
            startY: y,
            originSel: { ...selection }
          }
          liveSelectionRef.current = { ...selection }
          draggingRef.current = true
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
      liveDraftRef.current = null
      let hoveredSnap = !selection ? getHoveredSnap() : null
      if (!selection && snapModeRef.current !== 'off' && (!hoveredSnap || !pointInRect(hoveredSnap.rect, x, y))) {
        updateSnapAt(x, y, true)
        hoveredSnap = getHoveredSnap()
      }
      if (!selection && hoveredSnap && pointInRect(hoveredSnap.rect, x, y)) {
        dragRef.current = {
          mode: 'pending-snap-or-create',
          startX: x,
          startY: y,
          snapTarget: clampRectToViewport(hoveredSnap.rect, viewport)
        }
        draggingRef.current = true
        setDragging(true)
      } else {
        dragRef.current = { mode: 'create', startX: x, startY: y }
        liveSelectionRef.current = { x, y, width: 1, height: 1 }
        draggingRef.current = true
        setDragging(true)
        scheduleLiveDraw()
      }
    },
    [
      activeTool,
      blurRadius,
      color,
      commitPendingText,
      getHoveredSnap,
      imageEl,
      mosaicBlock,
      pendingText,
      scheduleLiveDraw,
      selection,
      stepCounter,
      strokeWidth,
      updateSnapAt,
      viewport
    ]
  )

  // Zero-React-re-render 120fps pointermove handler: mutates refs directly and schedules 1 GPU rAF paint per vsync
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const vw = viewportRef.current.width
      const vh = viewportRef.current.height
      const x = Math.max(0, Math.min(vw, e.clientX))
      const y = Math.max(0, Math.min(vh, e.clientY))
      cursorPosRef.current = { x, y }

      const drag = dragRef.current
      if (!drag) {
        const curSel = liveSelectionRef.current
        const nextCursor = curSel
          ? (() => {
              const hit = hitTestHandle(curSel, x, y)
              if (hit) return HANDLE_CURSORS[hit]
              if (pointInRect(curSel, x, y)) {
                return activeTool === 'text' ? 'text' : activeTool ? 'crosshair' : 'move'
              }
              return 'crosshair'
            })()
          : 'crosshair'
        if (interactionLayerRef.current && interactionLayerRef.current.style.cursor !== nextCursor) {
          interactionLayerRef.current.style.cursor = nextCursor
        }
        if (!curSel) {
          updateSnapAt(x, y)
          scheduleLiveDraw()
        }
        return
      }

      if (drag.mode === 'pending-snap-or-create') {
        if (Math.hypot(x - drag.startX, y - drag.startY) >= 6) {
          drag.mode = 'create'
          const rx = Math.min(drag.startX, x)
          const ry = Math.min(drag.startY, y)
          liveSelectionRef.current = {
            x: rx,
            y: ry,
            width: Math.abs(x - drag.startX),
            height: Math.abs(y - drag.startY)
          }
          scheduleLiveDraw()
        }
        return
      }

      if (drag.mode === 'create') {
        const rx = Math.min(drag.startX, x)
        const ry = Math.min(drag.startY, y)
        liveSelectionRef.current = {
          x: rx,
          y: ry,
          width: Math.abs(x - drag.startX),
          height: Math.abs(y - drag.startY)
        }
        scheduleLiveDraw()
        return
      }

      if (drag.mode === 'move' && drag.originSel) {
        const dx = x - drag.startX
        const dy = y - drag.startY
        const nx = Math.max(0, Math.min(vw - drag.originSel.width, drag.originSel.x + dx))
        const ny = Math.max(0, Math.min(vh - drag.originSel.height, drag.originSel.y + dy))
        liveSelectionRef.current = { ...drag.originSel, x: Math.round(nx), y: Math.round(ny) }
        scheduleLiveDraw()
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
        liveSelectionRef.current = {
          x: Math.round(Math.min(left, right)),
          y: Math.round(Math.min(top, bottom)),
          width: Math.round(Math.max(12, Math.abs(right - left))),
          height: Math.round(Math.max(12, Math.abs(bottom - top)))
        }
        scheduleLiveDraw()
        return
      }

      if (drag.mode === 'draw' && liveDraftRef.current) {
        const prev = liveDraftRef.current
        if (
          prev.kind === 'rect' ||
          prev.kind === 'ellipse' ||
          prev.kind === 'mosaic' ||
          prev.kind === 'blur'
        ) {
          prev.w = x - drag.startX
          prev.h = y - drag.startY
        } else if (prev.kind === 'arrow') {
          prev.x2 = x
          prev.y2 = y
        } else if (prev.kind === 'pen' || prev.kind === 'highlight') {
          prev.points.push({ x, y })
        }
        scheduleLiveDraw()
      }
    },
    [activeTool, scheduleLiveDraw, updateSnapAt]
  )

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      draggingRef.current = false
      setDragging(false)
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }

      if (drag.mode === 'pending-snap-or-create' && drag.snapTarget) {
        const snapped = drag.snapTarget
        liveSelectionRef.current = snapped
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
          liveSelectionRef.current = null
          setSelection(null)
          scheduleLiveDraw()
          return
        }
        const finalRect: PinBounds = { x: rx, y: ry, width: rw, height: rh }
        liveSelectionRef.current = finalRect
        setSelection(finalRect)
        // Express 0-click gesture: hold Cmd/Ctrl on drag release to pin directly in place
        if (e.metaKey || e.ctrlKey) {
          void handleComplete('pin', finalRect)
        }
        return
      }

      if (drag.mode === 'move' || drag.mode === 'resize') {
        if (liveSelectionRef.current) {
          setSelection({ ...liveSelectionRef.current })
        }
        return
      }

      if (drag.mode === 'draw') {
        const cur = liveDraftRef.current
        liveDraftRef.current = null
        if (cur) {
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
            const committed: AnnotationItem =
              cur.kind === 'pen' || cur.kind === 'highlight'
                ? { ...cur, points: cur.points.slice() }
                : { ...cur }
            setAnnotations((prev) => [...prev, committed])
            setRedoStack([])
          }
        }
        scheduleLiveDraw()
      }
    },
    [handleComplete, scheduleLiveDraw, viewport.height, viewport.width]
  )

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      const total = snapCandidatesRef.current.length
      if (liveSelectionRef.current || snapModeRef.current === 'off' || total <= 1) return
      e.preventDefault()
      const delta = e.deltaY > 0 ? 1 : -1
      snapIndexRef.current = (snapIndexRef.current + delta + total) % total
      scheduleLiveDraw()
    },
    [scheduleLiveDraw]
  )

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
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
        liveSelectionRef.current = null
        liveDraftRef.current = null
        setSelection(null)
        setActiveTool(null)
        setAnnotations([])
        setRedoStack([])
        setStepCounter(1)
        scheduleLiveDraw()
      } else {
        handleCancel()
      }
    },
    [handleCancel, pendingText, scheduleLiveDraw, selection]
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
      data-page-guide-surface
      onContextMenu={handleContextMenu}
      onWheel={handleWheel}
      className="relative h-screen w-screen select-none overflow-hidden bg-transparent"
    >
      <canvas
        ref={bgCanvasRef}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />
      <canvas
        ref={committedCanvasRef}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />
      <canvas
        ref={draftCanvasRef}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />

      {/* GPU-Composited 4-Quad Dim Mask (0 full-screen canvas repaints per pointer frame!) */}
      <div
        ref={maskTopRef}
        style={{
          display: 'none',
          width: 1,
          height: 1,
          transformOrigin: '0 0',
          willChange: 'transform',
          backgroundColor: OVERLAY_CANVAS_COLORS.mask
        }}
        className="pointer-events-none fixed left-0 top-0"
      />
      <div
        ref={maskBottomRef}
        style={{
          display: 'none',
          width: 1,
          height: 1,
          transformOrigin: '0 0',
          willChange: 'transform',
          backgroundColor: OVERLAY_CANVAS_COLORS.mask
        }}
        className="pointer-events-none fixed left-0 top-0"
      />
      <div
        ref={maskLeftRef}
        style={{
          display: 'none',
          width: 1,
          height: 1,
          transformOrigin: '0 0',
          willChange: 'transform',
          backgroundColor: OVERLAY_CANVAS_COLORS.mask
        }}
        className="pointer-events-none fixed left-0 top-0"
      />
      <div
        ref={maskRightRef}
        style={{
          display: 'none',
          width: 1,
          height: 1,
          transformOrigin: '0 0',
          willChange: 'transform',
          backgroundColor: OVERLAY_CANVAS_COLORS.mask
        }}
        className="pointer-events-none fixed left-0 top-0"
      />

      {/* GPU-Composited Selection / Snap Frame + 8 Resize Handles */}
      <div
        ref={frameBoxRef}
        style={{
          display: 'none',
          borderStyle: 'solid',
          willChange: 'transform'
        }}
        className="pointer-events-none fixed left-0 top-0 box-border"
      >
        <div ref={frameHandlesRef} style={{ display: 'none' }} className="pointer-events-none">
          {HANDLE_POSITIONS.map((h) => (
            <span
              key={h.id}
              style={{
                backgroundColor: OVERLAY_CANVAS_COLORS.handleFill,
                border: `1.5px solid ${OVERLAY_CANVAS_COLORS.handleStroke}`
              }}
              className={`absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ${h.className}`}
            />
          ))}
        </div>
      </div>

      {/* GPU-Composited Live Coordinate / Snap Label Badge */}
      <div
        ref={frameBadgeRef}
        style={{
          display: 'none',
          backgroundColor: OVERLAY_CANVAS_COLORS.snapLabelBg,
          color: OVERLAY_CANVAS_COLORS.loupeText,
          willChange: 'transform'
        }}
        className="pointer-events-none fixed left-0 top-0 whitespace-nowrap rounded-md px-2 py-0.5 font-mono text-caption font-medium tabular-nums shadow-card"
      />

      {/* GPU-Composited 1px Crosshair Lines */}
      <div
        ref={crossVRef}
        style={{
          display: 'none',
          willChange: 'transform',
          backgroundImage: `repeating-linear-gradient(to bottom, ${OVERLAY_CANVAS_COLORS.crosshair} 0 4px, transparent 4px 7px)`
        }}
        className="pointer-events-none fixed left-0 top-0 h-screen w-px"
      />
      <div
        ref={crossHRef}
        style={{
          display: 'none',
          willChange: 'transform',
          backgroundImage: `repeating-linear-gradient(to right, ${OVERLAY_CANVAS_COLORS.crosshair} 0 4px, transparent 4px 7px)`
        }}
        className="pointer-events-none fixed left-0 top-0 h-px w-screen"
      />

      {/* GPU-Composited Magnifying Loupe (121x121 dedicated canvas — 1 drawImage/frame!) */}
      <div
        ref={loupeBoxRef}
        style={{
          display: 'none',
          width: LOUPE_BOX_W,
          backgroundColor: OVERLAY_CANVAS_COLORS.loupeBg,
          border: `1px solid ${OVERLAY_CANVAS_COLORS.loupeBorder}`,
          willChange: 'transform'
        }}
        className="pointer-events-none fixed left-0 top-0 rounded-lg p-1.5 shadow-floating-bar"
      >
        <div
          style={{ width: LOUPE_PREVIEW_PX, height: LOUPE_PREVIEW_PX }}
          className="relative mx-auto overflow-hidden rounded-md"
        >
          <canvas
            ref={loupeCanvasRef}
            width={LOUPE_PREVIEW_PX}
            height={LOUPE_PREVIEW_PX}
            style={{ imageRendering: 'pixelated' }}
            className="block h-full w-full"
          />
          <div
            style={{
              backgroundSize: `${LOUPE_CELL_PX}px ${LOUPE_CELL_PX}px`,
              backgroundImage: `linear-gradient(to right, ${OVERLAY_CANVAS_COLORS.loupeGrid} 1px, transparent 1px), linear-gradient(to bottom, ${OVERLAY_CANVAS_COLORS.loupeGrid} 1px, transparent 1px)`
            }}
            className="pointer-events-none absolute inset-0"
          />
          <div
            style={{
              left: Math.floor(LOUPE_GRID_N / 2) * LOUPE_CELL_PX,
              top: Math.floor(LOUPE_GRID_N / 2) * LOUPE_CELL_PX,
              width: LOUPE_CELL_PX,
              height: LOUPE_CELL_PX,
              border: `1.5px solid ${OVERLAY_CANVAS_COLORS.loupeReticle}`
            }}
            className="pointer-events-none absolute box-border"
          />
        </div>
        <div className="mt-1.5 space-y-0.5 px-0.5">
          <div ref={loupeColorRowRef} style={{ display: 'none' }} className="items-center gap-1.5">
            <span
              ref={loupeSwatchRef}
              style={{ border: `1px solid ${OVERLAY_CANVAS_COLORS.loupeBorder}` }}
              className="inline-block h-3 w-3 shrink-0 rounded-sm"
            />
            <span
              ref={loupeColorTextRef}
              style={{ color: OVERLAY_CANVAS_COLORS.loupeText }}
              className="truncate font-mono text-caption font-semibold"
            />
          </div>
          <div
            ref={loupeCoordRef}
            style={{ color: OVERLAY_CANVAS_COLORS.loupeAccent }}
            className="font-mono text-caption font-medium tabular-nums"
          />
          <div
            ref={loupeHintRef}
            style={{ color: OVERLAY_CANVAS_COLORS.loupeSubtext }}
            className="truncate text-caption"
          />
        </div>
      </div>

      {/* Full-Screen Pointer Interaction Surface */}
      <div
        ref={interactionLayerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        style={{ cursor: 'crosshair' }}
        className="absolute inset-0 h-full w-full touch-none"
      />

      {/* Top-center compact status pill: snap mode + color format + fullscreen + settings + Exit */}
      {imageEl && (!selection || selection.y >= 56) && (
        <div className="pointer-events-none fixed inset-x-0 top-3 z-panel flex justify-center">
          <div className="pointer-events-auto mv-floating-dock inline-flex items-center gap-1.5 rounded-xl border border-separator-strong/80 px-2.5 py-1 text-caption text-primary shadow-floating-bar">
            {!selection ? (
              <>
                <Button
                  variant={snapMode === 'off' ? 'plain' : 'secondary'}
                  size="xs"
                  data-guide-target="capture-mode"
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
                  {snapMode === 'window'
                    ? `单击选窗口 · 拖动自由框选 · 按住 ${modKeyLabel} 松手直贴`
                    : snapMode === 'off'
                      ? `拖动自由框选 · 按住 ${modKeyLabel} 松手直贴`
                      : `单击选窗口/元素 · 按住 ${modKeyLabel} 松手直贴`}
                </span>
              </>
            ) : (
              <span className="px-1.5 text-secondary">
                双击复制 · 方向键 1px 微调 · 右键重选
              </span>
            )}
            <PageGuide guide={PAGE_GUIDES.capture} active={Boolean(session) && !dragging} />
            <IconButton
              size="xs"
              label="管理贴图与快捷键"
              onClick={() => void window.api.openScreenshotManagerFromCapture(activeSessionIdRef.current)}
            >
              <Settings2 strokeWidth={1.75} />
            </IconButton>
            <Button
              variant="danger"
              size="xs"
              data-guide-target="capture-exit"
              onClick={handleCancel}
              icon={<X className="h-3.5 w-3.5" strokeWidth={2} />}
            >
              退出 (Esc)
            </Button>
          </div>
        </div>
      )}

      {/* Live coordinate + W x H selection pill (drawn on GPU canvas while dragging for 0 DOM churn) */}
      {!dragging && selection && selection.width >= 4 && selection.height >= 4 && (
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
          style={{
            left: Math.max(8, Math.min(viewport.width - 188, pendingText.x)),
            top: Math.max(8, Math.min(viewport.height - 44, pendingText.y))
          }}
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
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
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
          data-guide-target="capture-selection-tools"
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

              <IconButton size="sm" label="美化截图" onClick={() => void handleComplete('beautify')}>
                <ImagePlus strokeWidth={1.75} />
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
          <div className="rounded-lg bg-hud/90 px-3.5 py-1.5 text-footnote font-medium text-hud-text shadow-card">
            {hudToast}
          </div>
        </div>
      )}
    </div>
  )
}
