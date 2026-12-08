export interface PinBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WorkAreaRect {
  x: number
  y: number
  width: number
  height: number
}

export const MIN_PIN_ZOOM = 0.25
export const MAX_PIN_ZOOM = 4
export const MIN_PIN_OPACITY = 0.2
export const MAX_PIN_OPACITY = 1
export const MIN_PIN_EDGE = 72
export const COLLAPSED_PIN_SIZE = 56

/** Electron can return an empty display ID. Only fall back when there is one screen. */
export function findCaptureDisplaySource<T extends { display_id: string }>(
  sources: readonly T[],
  displayId: number,
  displayCount: number
): T | undefined {
  return sources.find((source) => source.display_id === String(displayId)) ??
    (displayCount === 1 && sources.length === 1 ? sources[0] : undefined)
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

export function clampPinOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) return 1
  return Math.round(clamp(opacity, MIN_PIN_OPACITY, MAX_PIN_OPACITY) * 100) / 100
}

export function clampPinZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1
  return Math.round(clamp(zoom, MIN_PIN_ZOOM, MAX_PIN_ZOOM) * 100) / 100
}

export function clampPinPositionToArea(
  x: number,
  y: number,
  width: number,
  _height: number,
  area: WorkAreaRect
): { x: number; y: number } {
  const pad = 24
  const minX = area.x - Math.max(0, width - pad)
  const maxX = area.x + area.width - pad
  const minY = area.y
  const maxY = area.y + area.height - pad
  return {
    x: Math.round(clamp(x, minX, Math.max(minX, maxX))),
    y: Math.round(clamp(y, minY, Math.max(minY, maxY)))
  }
}

/**
 * Inspect PNG pHYs chunk to detect macOS Retina (144 DPI = ~5669 px/m -> 2x) or 3x DPI
 * so clipboard-pinned images render at crisp 1:1 logical size instead of 2x oversized.
 */
export function detectPngScaleFactor(bytes: Uint8Array): number {
  if (bytes.length < 33) return 1
  // Verify PNG signature
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return 1
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const type0 = bytes[offset + 4]
    const type1 = bytes[offset + 5]
    const type2 = bytes[offset + 6]
    const type3 = bytes[offset + 7]
    // 'pHYs' = 0x70, 0x48, 0x59, 0x73
    if (type0 === 0x70 && type1 === 0x48 && type2 === 0x59 && type3 === 0x73 && length === 9) {
      if (offset + 8 + 9 <= bytes.length) {
        const pxPerUnitX = view.getUint32(offset + 8, false)
        const unit = bytes[offset + 16]
        if (unit === 1 && pxPerUnitX > 0) {
          if (pxPerUnitX >= 8000) return 3
          if (pxPerUnitX >= 4800) return 2
          return 1
        }
      }
      break
    }
    // Stop at IDAT (pHYs must appear before IDAT)
    if (type0 === 0x49 && type1 === 0x44 && type2 === 0x41 && type3 === 0x54) break
    const nextOffset = offset + 12 + length
    if (nextOffset <= offset) break
    offset = nextOffset
  }
  return 1
}

export function computeInitialPinBounds(
  logicalWidth: number,
  logicalHeight: number,
  cursor: { x: number; y: number },
  area: WorkAreaRect
): PinBounds {
  const maxW = Math.max(MIN_PIN_EDGE, Math.round(area.width * 0.72))
  const maxH = Math.max(MIN_PIN_EDGE, Math.round(area.height * 0.72))
  let width = Math.max(MIN_PIN_EDGE, Math.round(logicalWidth))
  let height = Math.max(MIN_PIN_EDGE, Math.round(logicalHeight))

  const scale = Math.min(1, maxW / width, maxH / height)
  width = Math.max(MIN_PIN_EDGE, Math.round(width * scale))
  height = Math.max(MIN_PIN_EDGE, Math.round(height * scale))

  const rawX = Math.round(cursor.x - width / 2)
  const rawY = Math.round(cursor.y - height / 2)
  const x = Math.round(clamp(rawX, area.x + 12, Math.max(area.x + 12, area.x + area.width - width - 12)))
  const y = Math.round(clamp(rawY, area.y + 12, Math.max(area.y + 12, area.y + area.height - height - 12)))
  return { x, y, width, height }
}

/**
 * Place a newly pinned screenshot seamlessly at the exact screen selection rectangle
 * (Snipaste-style in-place pin) without jumping to cursor center.
 */
export function computeExactPinBounds(
  logicalWidth: number,
  logicalHeight: number,
  origin: { x: number; y: number },
  area: WorkAreaRect
): PinBounds {
  const maxW = Math.max(MIN_PIN_EDGE, Math.round(area.width * 0.92))
  const maxH = Math.max(MIN_PIN_EDGE, Math.round(area.height * 0.92))
  let width = Math.max(MIN_PIN_EDGE, Math.round(logicalWidth))
  let height = Math.max(MIN_PIN_EDGE, Math.round(logicalHeight))

  const scale = Math.min(1, maxW / width, maxH / height)
  width = Math.max(MIN_PIN_EDGE, Math.round(width * scale))
  height = Math.max(MIN_PIN_EDGE, Math.round(height * scale))

  const x = Math.round(clamp(origin.x, area.x, Math.max(area.x, area.x + area.width - width)))
  const y = Math.round(clamp(origin.y, area.y, Math.max(area.y, area.y + area.height - height)))
  return { x, y, width, height }
}

export function computeZoomedPinBounds(
  current: PinBounds,
  baseWidth: number,
  baseHeight: number,
  targetZoom: number,
  area: WorkAreaRect
): { bounds: PinBounds; zoom: number } {
  const zoom = clampPinZoom(targetZoom)
  const maxW = Math.max(MIN_PIN_EDGE, Math.round(area.width * 0.94))
  const maxH = Math.max(MIN_PIN_EDGE, Math.round(area.height * 0.94))

  let width = Math.max(MIN_PIN_EDGE, Math.round(baseWidth * zoom))
  let height = Math.max(MIN_PIN_EDGE, Math.round(baseHeight * zoom))

  const fitScale = Math.min(1, maxW / width, maxH / height)
  if (fitScale < 1) {
    width = Math.max(MIN_PIN_EDGE, Math.round(width * fitScale))
    height = Math.max(MIN_PIN_EDGE, Math.round(height * fitScale))
  }

  const effectiveZoom = Math.round((width / Math.max(1, baseWidth)) * 100) / 100
  const centerX = current.x + current.width / 2
  const centerY = current.y + current.height / 2
  const pos = clampPinPositionToArea(centerX - width / 2, centerY - height / 2, width, height, area)

  return {
    bounds: { x: pos.x, y: pos.y, width, height },
    zoom: effectiveZoom
  }
}

export function computeRotatedPinBounds(
  current: PinBounds,
  area: WorkAreaRect
): PinBounds {
  const width = Math.max(MIN_PIN_EDGE, current.height)
  const height = Math.max(MIN_PIN_EDGE, current.width)
  const centerX = current.x + current.width / 2
  const centerY = current.y + current.height / 2
  const pos = clampPinPositionToArea(centerX - width / 2, centerY - height / 2, width, height, area)
  return { x: pos.x, y: pos.y, width, height }
}

/**
 * Position the Snipaste-style floating action bar below the selection rect,
 * flipping above or inside bottom when near viewport edges.
 */
export function computeSelectionToolbarPos(
  selection: PinBounds,
  viewport: { width: number; height: number },
  toolbar: { width: number; height: number }
): { x: number; y: number } {
  const margin = 10
  const gap = 8
  const rawX = selection.x + selection.width - toolbar.width
  const x = Math.round(clamp(rawX, margin, Math.max(margin, viewport.width - toolbar.width - margin)))

  const belowY = selection.y + selection.height + gap
  if (belowY + toolbar.height + margin <= viewport.height) {
    return { x, y: Math.round(belowY) }
  }
  const aboveY = selection.y - toolbar.height - gap
  if (aboveY >= margin) {
    return { x, y: Math.round(aboveY) }
  }
  const insideY = clamp(
    selection.y + selection.height - toolbar.height - gap,
    margin,
    Math.max(margin, viewport.height - toolbar.height - margin)
  )
  return { x, y: Math.round(insideY) }
}
