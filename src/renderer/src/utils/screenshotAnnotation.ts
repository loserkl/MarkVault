export type AnnotationTool =
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'pen'
  | 'highlight'
  | 'step'
  | 'mosaic'
  | 'blur'
  | 'text'

export type PickedColorFormat = 'hex' | 'rgb' | 'hsl'

export interface AnnotationSwatch {
  id: string
  label: string
  hex: string
}

export const ANNOTATION_SWATCHES: readonly AnnotationSwatch[] = [
  { id: 'red', label: '醒目红', hex: '#ef4444' },
  { id: 'amber', label: '暖橙黄', hex: '#f59e0b' },
  { id: 'green', label: '标注绿', hex: '#10b981' },
  { id: 'cyan', label: '青蓝', hex: '#06b6d4' },
  { id: 'blue', label: '科技蓝', hex: '#3b82f6' },
  { id: 'purple', label: '高亮紫', hex: '#8b5cf6' },
  { id: 'ink', label: '深炭黑', hex: '#18181b' },
  { id: 'white', label: '纯白', hex: '#ffffff' }
] as const

export const STROKE_PRESETS: ReadonlyArray<{ id: string; label: string; width: number }> = [
  { id: 'sm', label: '细', width: 2.5 },
  { id: 'md', label: '中', width: 4.5 },
  { id: 'lg', label: '粗', width: 8 }
]

export const MOSAIC_PRESETS: ReadonlyArray<{ id: string; label: string; blockSize: number }> = [
  { id: 'sm', label: '细', blockSize: 8 },
  { id: 'md', label: '中', blockSize: 14 },
  { id: 'lg', label: '粗', blockSize: 22 }
]

export const BLUR_PRESETS: ReadonlyArray<{ id: string; label: string; radius: number }> = [
  { id: 'sm', label: '轻', radius: 6 },
  { id: 'md', label: '中', radius: 12 },
  { id: 'lg', label: '强', radius: 20 }
]

/** Shared canvas drawing palette for the capture overlay (kept out of .tsx for UI convention guard) */
export const OVERLAY_CANVAS_COLORS = {
  mask: 'rgba(15, 23, 42, 0.34)',
  selectionBorder: '#3b82f6',
  selectionBorderGlow: 'rgba(255, 255, 255, 0.9)',
  snapWindowBorder: '#3b82f6',
  snapElementBorder: '#10b981',
  snapLabelBg: 'rgba(15, 23, 42, 0.88)',
  handleFill: '#ffffff',
  handleStroke: '#3b82f6',
  crosshair: 'rgba(59, 130, 246, 0.85)',
  loupeBg: 'rgba(15, 23, 42, 0.94)',
  loupeBorder: 'rgba(255, 255, 255, 0.28)',
  loupeGrid: 'rgba(255, 255, 255, 0.14)',
  loupeReticle: '#3b82f6',
  loupeText: '#f8fafc',
  loupeSubtext: '#cbd5e1',
  loupeAccent: '#60a5fa'
} as const

export type AnnotationItem =
  | {
      kind: 'rect'
      x: number
      y: number
      w: number
      h: number
      color: string
      lineWidth: number
    }
  | {
      kind: 'ellipse'
      x: number
      y: number
      w: number
      h: number
      color: string
      lineWidth: number
    }
  | {
      kind: 'arrow'
      x1: number
      y1: number
      x2: number
      y2: number
      color: string
      lineWidth: number
    }
  | {
      kind: 'pen' | 'highlight'
      points: Array<{ x: number; y: number }>
      color: string
      lineWidth: number
    }
  | {
      kind: 'step'
      x: number
      y: number
      num: number
      color: string
      radius: number
    }
  | {
      kind: 'mosaic'
      x: number
      y: number
      w: number
      h: number
      blockSize: number
    }
  | {
      kind: 'blur'
      x: number
      y: number
      w: number
      h: number
      radius: number
    }
  | {
      kind: 'text'
      x: number
      y: number
      text: string
      color: string
      fontSize: number
    }

function resolveCanvasPixelRect(
  ctx: CanvasRenderingContext2D,
  rawX: number,
  rawY: number,
  rawW: number,
  rawH: number
): { px0: number; py0: number; w: number; h: number; scale: number } | null {
  const transform = ctx.getTransform()
  const scaleX = Math.hypot(transform.a, transform.b) || 1
  const scaleY = Math.hypot(transform.c, transform.d) || 1
  const cw = ctx.canvas.width
  const ch = ctx.canvas.height
  const px0 = Math.max(0, Math.floor(Math.min(rawX, rawX + rawW) * scaleX + transform.e))
  const py0 = Math.max(0, Math.floor(Math.min(rawY, rawY + rawH) * scaleY + transform.f))
  const px1 = Math.min(cw, Math.ceil(Math.max(rawX, rawX + rawW) * scaleX + transform.e))
  const py1 = Math.min(ch, Math.ceil(Math.max(rawY, rawY + rawH) * scaleY + transform.f))
  const w = px1 - px0
  const h = py1 - py0
  if (w < 2 || h < 2) return null
  return { px0, py0, w, h, scale: Math.max(scaleX, scaleY) }
}

export interface AnnotationBackdropSource {
  /** Static GPU background canvas matching ctx.canvas physical size (for zero-readback GPU blur) */
  bgCanvas?: HTMLCanvasElement | null
  /** Cached 1x logical PixelSurface in JS memory (for O(1) zero-readback mosaic) */
  surface?: { width: number; height: number; data: Uint8ClampedArray } | null
}

function applyMosaicRegion(
  ctx: CanvasRenderingContext2D,
  rawX: number,
  rawY: number,
  rawW: number,
  rawH: number,
  blockSize: number,
  backdrop?: AnnotationBackdropSource
): void {
  // Fast zero-readback path on GPU overlay: sample directly from cached logical PixelSurface
  if (backdrop?.surface) {
    const surf = backdrop.surface
    const x0 = Math.max(0, Math.floor(Math.min(rawX, rawX + rawW)))
    const y0 = Math.max(0, Math.floor(Math.min(rawY, rawY + rawH)))
    const x1 = Math.min(surf.width, Math.ceil(Math.max(rawX, rawX + rawW)))
    const y1 = Math.min(surf.height, Math.ceil(Math.max(rawY, rawY + rawH)))
    const w = x1 - x0
    const h = y1 - y0
    if (w < 2 || h < 2) return
    const cell = Math.max(6, Math.round(blockSize))
    const data = surf.data
    const sw = surf.width

    ctx.save()
    for (let by = 0; by < h; by += cell) {
      const bh = Math.min(cell, h - by)
      for (let bx = 0; bx < w; bx += cell) {
        const bw = Math.min(cell, w - bx)
        let r = 0
        let g = 0
        let b = 0
        let count = 0
        const step = bw >= 8 && bh >= 8 ? 2 : 1
        for (let py = by; py < by + bh; py += step) {
          const rowOff = (y0 + py) * sw
          for (let px = bx; px < bx + bw; px += step) {
            const idx = (rowOff + (x0 + px)) * 4
            r += data[idx]
            g += data[idx + 1]
            b += data[idx + 2]
            count++
          }
        }
        if (count === 0) continue
        ctx.fillStyle = `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`
        ctx.fillRect(x0 + bx, y0 + by, bw, bh)
      }
    }
    ctx.restore()
    return
  }

  const box = resolveCanvasPixelRect(ctx, rawX, rawY, rawW, rawH)
  if (!box) return
  const { px0, py0, w, h, scale } = box

  const cell = Math.max(6, Math.round(blockSize * scale))
  const imageData = ctx.getImageData(px0, py0, w, h)
  const data = imageData.data

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  for (let by = 0; by < h; by += cell) {
    const bh = Math.min(cell, h - by)
    for (let bx = 0; bx < w; bx += cell) {
      const bw = Math.min(cell, w - bx)
      let r = 0
      let g = 0
      let b = 0
      let count = 0
      for (let py = by; py < by + bh; py++) {
        for (let px = bx; px < bx + bw; px++) {
          const idx = (py * w + px) * 4
          r += data[idx]
          g += data[idx + 1]
          b += data[idx + 2]
          count++
        }
      }
      if (count === 0) continue
      ctx.fillStyle = `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`
      ctx.fillRect(px0 + bx, py0 + by, bw, bh)
    }
  }
  ctx.restore()
}

function applyBlurRegion(
  ctx: CanvasRenderingContext2D,
  rawX: number,
  rawY: number,
  rawW: number,
  rawH: number,
  radius: number,
  backdrop?: AnnotationBackdropSource
): void {
  const box = resolveCanvasPixelRect(ctx, rawX, rawY, rawW, rawH)
  if (!box) return
  const { px0, py0, w, h, scale } = box
  const blurPx = Math.max(3, Math.round(radius * scale))
  const pad = blurPx * 2

  const srcCanvas = backdrop?.bgCanvas && backdrop.bgCanvas.width === ctx.canvas.width && backdrop.bgCanvas.height === ctx.canvas.height
    ? backdrop.bgCanvas
    : ctx.canvas

  const srcX = Math.max(0, px0 - pad)
  const srcY = Math.max(0, py0 - pad)
  const srcR = Math.min(srcCanvas.width, px0 + w + pad)
  const srcB = Math.min(srcCanvas.height, py0 + h + pad)
  const srcW = srcR - srcX
  const srcH = srcB - srcY
  if (srcW < 2 || srcH < 2) return

  const tmp = document.createElement('canvas')
  tmp.width = srcW
  tmp.height = srcH
  try {
    const tctx = tmp.getContext('2d')
    if (!tctx) return

    tctx.filter = `blur(${blurPx}px)`
    tctx.drawImage(srcCanvas, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH)

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.beginPath()
    ctx.rect(px0, py0, w, h)
    ctx.clip()
    ctx.drawImage(tmp, px0 - srcX, py0 - srcY, w, h, px0, py0, w, h)
    ctx.restore()
  } finally {
    tmp.width = 0
    tmp.height = 0
  }
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number
): void {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 2) return
  const angle = Math.atan2(dy, dx)
  const headLen = Math.max(12, lineWidth * 3.8)
  const headAngle = Math.PI / 6

  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const shaftEndX = x2 - Math.cos(angle) * (headLen * 0.65)
  const shaftEndY = y2 - Math.sin(angle) * (headLen * 0.65)
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(shaftEndX, shaftEndY)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - headLen * Math.cos(angle - headAngle), y2 - headLen * Math.sin(angle - headAngle))
  ctx.lineTo(x2 - headLen * Math.cos(angle + headAngle), y2 - headLen * Math.sin(angle + headAngle))
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawStepBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  num: number,
  color: string,
  radius: number
): void {
  const isLightFill = color.toLowerCase() === '#ffffff'
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.34)'
  ctx.shadowBlur = Math.max(4, radius * 0.35)
  ctx.shadowOffsetY = 1.5

  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fill()

  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = isLightFill ? '#18181b' : '#ffffff'
  ctx.lineWidth = Math.max(1.75, radius * 0.14)
  ctx.stroke()

  ctx.fillStyle = isLightFill ? '#18181b' : '#ffffff'
  ctx.font = `700 ${Math.round(radius * 1.15)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(num), x, y + 0.5)
  ctx.restore()
}

export function drawAnnotationItem(
  ctx: CanvasRenderingContext2D,
  item: AnnotationItem,
  backdrop?: AnnotationBackdropSource
): void {
  if (item.kind === 'mosaic') {
    applyMosaicRegion(ctx, item.x, item.y, item.w, item.h, item.blockSize, backdrop)
    return
  }
  if (item.kind === 'blur') {
    applyBlurRegion(ctx, item.x, item.y, item.w, item.h, item.radius, backdrop)
    return
  }
  if (item.kind === 'step') {
    drawStepBadge(ctx, item.x, item.y, item.num, item.color, item.radius)
    return
  }

  ctx.save()
  if (item.kind === 'rect') {
    ctx.strokeStyle = item.color
    ctx.lineWidth = item.lineWidth
    ctx.lineJoin = 'round'
    ctx.strokeRect(item.x, item.y, item.w, item.h)
  } else if (item.kind === 'ellipse') {
    const cx = item.x + item.w / 2
    const cy = item.y + item.h / 2
    const rx = Math.abs(item.w) / 2
    const ry = Math.abs(item.h) / 2
    if (rx >= 1 && ry >= 1) {
      ctx.strokeStyle = item.color
      ctx.lineWidth = item.lineWidth
      ctx.beginPath()
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
  } else if (item.kind === 'arrow') {
    drawArrow(ctx, item.x1, item.y1, item.x2, item.y2, item.color, item.lineWidth)
  } else if (item.kind === 'pen' || item.kind === 'highlight') {
    if (item.points.length >= 2) {
      ctx.strokeStyle = item.color
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (item.kind === 'highlight') {
        ctx.globalAlpha = 0.34
        ctx.lineWidth = item.lineWidth * 4.5
      } else {
        ctx.lineWidth = item.lineWidth
      }
      ctx.beginPath()
      ctx.moveTo(item.points[0].x, item.points[0].y)
      for (let i = 1; i < item.points.length; i++) {
        ctx.lineTo(item.points[i].x, item.points[i].y)
      }
      ctx.stroke()
    }
  } else if (item.kind === 'text') {
    const trimmed = item.text.trim()
    if (trimmed) {
      ctx.font = `600 ${item.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif`
      ctx.textBaseline = 'top'
      ctx.shadowColor = 'rgba(0, 0, 0, 0.38)'
      ctx.shadowBlur = Math.max(2, item.fontSize * 0.14)
      ctx.shadowOffsetY = 1
      ctx.fillStyle = item.color
      const lines = trimmed.split('\n')
      lines.forEach((line, idx) => {
        ctx.fillText(line, item.x, item.y + idx * Math.round(item.fontSize * 1.25))
      })
    }
  }
  ctx.restore()
}

export function renderAnnotatedImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  items: readonly AnnotationItem[],
  draft?: AnnotationItem | null
): void {
  const w = image.naturalWidth || image.width
  const h = image.naturalHeight || image.height
  if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
    ctx.canvas.width = w
    ctx.canvas.height = h
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(image, 0, 0, w, h)
  for (const item of items) {
    drawAnnotationItem(ctx, item)
  }
  if (draft) {
    drawAnnotationItem(ctx, draft)
  }
}

/**
 * Crop the full-resolution Retina frozen screenshot to `selection` (logical viewport coords)
 * and bake all viewport-coordinate annotations crisply at native Retina pixel resolution.
 * Optional `sourceCrop` aligns the visible window sub-region when macOS constrains window bounds.
 */
export function exportCroppedAnnotatedPng(
  image: HTMLImageElement | ImageBitmap,
  viewport: { width: number; height: number },
  selection: { x: number; y: number; width: number; height: number },
  items: readonly AnnotationItem[],
  sourceCrop?: { x: number; y: number; width: number; height: number }
): string {
  const natW = 'naturalWidth' in image ? image.naturalWidth || image.width : image.width
  const natH = 'naturalHeight' in image ? image.naturalHeight || image.height : image.height
  const cropX = sourceCrop ? sourceCrop.x : 0
  const cropY = sourceCrop ? sourceCrop.y : 0
  const cropW = sourceCrop ? sourceCrop.width : natW
  const cropH = sourceCrop ? sourceCrop.height : natH
  const sx = cropW / Math.max(1, viewport.width)
  const sy = cropH / Math.max(1, viewport.height)

  const srcX = Math.max(0, Math.round(cropX + selection.x * sx))
  const srcY = Math.max(0, Math.round(cropY + selection.y * sy))
  const outW = Math.max(1, Math.min(natW - srcX, Math.round(selection.width * sx)))
  const outH = Math.max(1, Math.min(natH - srcY, Math.round(selection.height * sy)))

  const outCanvas = document.createElement('canvas')
  outCanvas.width = outW
  outCanvas.height = outH
  try {
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return ''

    ctx.drawImage(image, srcX, srcY, outW, outH, 0, 0, outW, outH)

    if (items.length > 0) {
      ctx.save()
      ctx.setTransform(sx, 0, 0, sy, -selection.x * sx, -selection.y * sy)
      for (const item of items) {
        drawAnnotationItem(ctx, item)
      }
      ctx.restore()
    }

    return outCanvas.toDataURL('image/png')
  } finally {
    outCanvas.width = 0
    outCanvas.height = 0
  }
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase()
}

export function rgbToHslString(r: number, g: number, b: number): string {
  const rn = Math.max(0, Math.min(255, r)) / 255
  const gn = Math.max(0, Math.min(255, g)) / 255
  const bn = Math.max(0, Math.min(255, b)) / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h = Math.round(h * 60)
    if (h < 0) h += 360
  }
  return `hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
}

export function formatPickedColor(
  r: number,
  g: number,
  b: number,
  format: PickedColorFormat
): string {
  if (format === 'rgb') return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`
  if (format === 'hsl') return rgbToHslString(r, g, b)
  return rgbToHex(r, g, b)
}

export function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',')
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'OS'])
const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight'
])

/**
 * Convert a DOM KeyboardEvent into an Electron globalShortcut accelerator string.
 * Uses `e.code` for letter/digit/function keys so macOS Option-key symbols (e.g. Option+A -> "å")
 * and Chinese IME (e.g. Sogou Pinyin key="Process") still record cleanly as "Alt+A".
 */
export function keyboardEventToAccelerator(
  e: {
    key: string
    code?: string
    metaKey?: boolean
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
  },
  isMac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
): string | null {
  const code = e.code ?? ''
  if (MODIFIER_KEYS.has(e.key) || MODIFIER_CODES.has(code)) return null

  let mainKey = ''
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    mainKey = code
  } else if (/^F([1-9]|1[0-2])$/.test(e.key)) {
    mainKey = e.key
  } else if (/^Key[A-Z]$/.test(code)) {
    mainKey = code.slice(3)
  } else if (/^Digit[0-9]$/.test(code)) {
    mainKey = code.slice(5)
  } else if (/^Numpad[0-9]$/.test(code)) {
    mainKey = code.slice(6)
  } else if (code === 'Space' || e.key === ' ' || e.key === '\u00a0') {
    mainKey = 'Space'
  } else if (e.key.length === 1 && /^[a-z0-9]$/i.test(e.key)) {
    mainKey = e.key.toUpperCase()
  } else {
    return null
  }

  const mods: string[] = []
  if (e.metaKey) mods.push(isMac ? 'Command' : 'Super')
  if (e.ctrlKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')

  // Allow bare function keys (F1..F12), otherwise require at least one modifier
  if (mods.length === 0 && !/^F([1-9]|1[0-2])$/.test(mainKey)) {
    return null
  }

  return [...mods, mainKey].join('+')
}
