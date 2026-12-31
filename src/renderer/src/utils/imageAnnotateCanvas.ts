import { NOTE_COLOR_PRESETS, type NoteColorPresetId } from '@shared/noteColors'

export type ImageAnnotateTool = 'rect' | 'arrow' | 'text' | 'mosaic'

export const ANNOTATE_COLOR_OPTIONS: ReadonlyArray<{
  id: NoteColorPresetId
  label: string
  hex: string
  uiVar: string
}> = (['red', 'orange', 'green', 'blue'] as const).map((id) => {
  const found = NOTE_COLOR_PRESETS.find((p) => p.id === id)!
  return {
    id,
    label: found.label,
    hex: found.fgHex,
    uiVar: found.fgVar
  }
})

export interface ImageAnnotationItem {
  id: string
  tool: ImageAnnotateTool
  colorHex: string
  /** Normalized [0..1] coordinates relative to image width/height. */
  x1: number
  y1: number
  x2: number
  y2: number
  text?: string
}

function applyPixelMosaic(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  canvasW: number,
  canvasH: number
): void {
  const x = Math.max(0, Math.floor(Math.min(rx, rx + rw)))
  const y = Math.max(0, Math.floor(Math.min(ry, ry + rh)))
  const w = Math.min(canvasW - x, Math.ceil(Math.abs(rw)))
  const h = Math.min(canvasH - y, Math.ceil(Math.abs(rh)))
  if (w < 2 || h < 2) return

  const blockSize = Math.max(8, Math.round(Math.max(canvasW, canvasH) / 72))
  const imgData = ctx.getImageData(x, y, w, h)
  const data = imgData.data

  for (let by = 0; by < h; by += blockSize) {
    const bh = Math.min(blockSize, h - by)
    for (let bx = 0; bx < w; bx += blockSize) {
      const bw = Math.min(blockSize, w - bx)
      let rSum = 0
      let gSum = 0
      let bSum = 0
      let aSum = 0
      const count = bw * bh
      for (let py = by; py < by + bh; py++) {
        for (let px = bx; px < bx + bw; px++) {
          const idx = (py * w + px) * 4
          rSum += data[idx]
          gSum += data[idx + 1]
          bSum += data[idx + 2]
          aSum += data[idx + 3]
        }
      }
      const rAvg = Math.round(rSum / count)
      const gAvg = Math.round(gSum / count)
      const bAvg = Math.round(bSum / count)
      const aAvg = Math.round(aSum / count)
      for (let py = by; py < by + bh; py++) {
        for (let px = bx; px < bx + bw; px++) {
          const idx = (py * w + px) * 4
          data[idx] = rAvg
          data[idx + 1] = gAvg
          data[idx + 2] = bAvg
          data[idx + 3] = aAvg
        }
      }
    }
  }
  ctx.putImageData(imgData, x, y)
}

function drawArrowItem(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  colorHex: string,
  strokeW: number
): void {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 3) return
  const angle = Math.atan2(dy, dx)
  const headLen = Math.max(12, strokeW * 4.2)
  const headAngle = Math.PI / 6.5

  const lineEndX = x2 - Math.cos(angle) * (headLen * 0.55)
  const lineEndY = y2 - Math.sin(angle) * (headLen * 0.55)

  ctx.save()
  ctx.strokeStyle = colorHex
  ctx.fillStyle = colorHex
  ctx.lineWidth = strokeW
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(lineEndX, lineEndY)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - headLen * Math.cos(angle - headAngle),
    y2 - headLen * Math.sin(angle - headAngle)
  )
  ctx.lineTo(
    x2 - headLen * Math.cos(angle + headAngle),
    y2 - headLen * Math.sin(angle + headAngle)
  )
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawTextItem(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  colorHex: string,
  scaleUnit: number,
  canvasW: number,
  canvasH: number
): void {
  const clean = (text || '').trim()
  if (!clean) return
  const fontSize = Math.max(14, Math.round(scaleUnit * 18))
  const padX = Math.round(fontSize * 0.5)
  const padY = Math.round(fontSize * 0.28)
  const fontFamily =
    "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif"

  ctx.save()
  ctx.font = `600 ${fontSize}px ${fontFamily}`
  const lines = clean.split('\n')
  let maxW = 0
  for (const line of lines) {
    const w = ctx.measureText(line).width
    if (w > maxW) maxW = w
  }
  const lineH = Math.round(fontSize * 1.32)
  const boxW = maxW + padX * 2
  const boxH = lines.length * lineH + padY * 2
  const margin = Math.max(4, Math.round(scaleUnit * 4))
  const bx = Math.max(margin, Math.min(x, Math.max(margin, canvasW - boxW - margin)))
  const by = Math.max(margin, Math.min(y, Math.max(margin, canvasH - boxH - margin)))
  const r = Math.min(6 * scaleUnit, boxH / 2)

  ctx.fillStyle = 'rgba(15, 23, 42, 0.84)'
  ctx.strokeStyle = colorHex
  ctx.lineWidth = Math.max(1.5, scaleUnit * 1.75)

  ctx.beginPath()
  ctx.moveTo(bx + r, by)
  ctx.arcTo(bx + boxW, by, bx + boxW, by + boxH, r)
  ctx.arcTo(bx + boxW, by + boxH, bx, by + boxH, r)
  ctx.arcTo(bx, by + boxH, bx, by, r)
  ctx.arcTo(bx, by, bx + boxW, by, r)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'top'
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], bx + padX, by + padY + i * lineH + Math.round(fontSize * 0.1))
  }
  ctx.restore()
}

export function renderImageWithAnnotations(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  items: readonly ImageAnnotationItem[],
  draftItem: ImageAnnotationItem | null,
  targetWidth: number,
  targetHeight: number
): void {
  if (targetWidth < 2 || targetHeight < 2) return
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth
    canvas.height = targetHeight
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.clearRect(0, 0, targetWidth, targetHeight)
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

  const scaleUnit = Math.max(0.75, Math.min(targetWidth, targetHeight) / 640)
  const strokeW = Math.max(2, Math.round(scaleUnit * 3))
  const all = draftItem ? [...items, draftItem] : items

  // Render mosaics first so subsequent arrows/boxes/labels sit crisply on top of blurred areas
  for (const item of all) {
    if (item.tool !== 'mosaic') continue
    applyPixelMosaic(
      ctx,
      item.x1 * targetWidth,
      item.y1 * targetHeight,
      (item.x2 - item.x1) * targetWidth,
      (item.y2 - item.y1) * targetHeight,
      targetWidth,
      targetHeight
    )
  }

  for (const item of all) {
    if (item.tool === 'mosaic') continue
    const x1 = item.x1 * targetWidth
    const y1 = item.y1 * targetHeight
    const x2 = item.x2 * targetWidth
    const y2 = item.y2 * targetHeight

    if (item.tool === 'rect') {
      const rx = Math.min(x1, x2)
      const ry = Math.min(y1, y2)
      const rw = Math.abs(x2 - x1)
      const rh = Math.abs(y2 - y1)
      if (rw < 2 && rh < 2) continue
      ctx.save()
      ctx.strokeStyle = item.colorHex
      ctx.lineWidth = strokeW
      ctx.lineJoin = 'round'
      ctx.strokeRect(rx, ry, rw, rh)
      ctx.restore()
    } else if (item.tool === 'arrow') {
      drawArrowItem(ctx, x1, y1, x2, y2, item.colorHex, strokeW)
    } else if (item.tool === 'text' && item.text) {
      drawTextItem(ctx, x1, y1, item.text, item.colorHex, scaleUnit, targetWidth, targetHeight)
    }
  }
}

/** Exports the full-resolution lossless PNG base64 string (without `data:image/png;base64,` prefix). */
export function exportAnnotatedPngBase64(
  img: HTMLImageElement,
  items: readonly ImageAnnotationItem[]
): string | null {
  const natW = img.naturalWidth || img.width
  const natH = img.naturalHeight || img.height
  if (!natW || !natH) return null
  const out = document.createElement('canvas')
  try {
    renderImageWithAnnotations(out, img, items, null, natW, natH)
    const dataUrl = out.toDataURL('image/png')
    const prefix = 'data:image/png;base64,'
    return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : null
  } finally {
    out.width = 0
    out.height = 0
  }
}
