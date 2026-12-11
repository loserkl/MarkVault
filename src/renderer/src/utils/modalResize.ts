// 依据拖拽边和锚点计算新尺寸，并限制在可用视口内。
export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export type ResizeAnchor = 'center' | 'top-center' | 'right'

export interface ModalRectState {
  width: number
  height: number
  offsetX: number
  offsetY: number
}

export interface ResizeBounds {
  minW: number
  minH: number
  viewportW: number
  viewportH: number
  margin?: number
  anchor: ResizeAnchor
  initialTop?: number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

export function computeResizedModal(
  start: ModalRectState,
  dir: ResizeDirection,
  dx: number,
  dy: number,
  bounds: ResizeBounds
): ModalRectState {
  const margin = bounds.margin ?? 8
  const maxW = Math.max(bounds.minW, bounds.viewportW - margin * 2)
  const maxH = Math.max(bounds.minH, bounds.viewportH - margin * 2)

  if (bounds.anchor === 'right') {
    const rightMaxW = Math.max(bounds.minW, bounds.viewportW - 48)
    const width = dir.includes('w')
      ? Math.round(clamp(start.width - dx, bounds.minW, rightMaxW))
      : Math.round(clamp(start.width, bounds.minW, rightMaxW))
    return { width, height: start.height, offsetX: 0, offsetY: 0 }
  }

  const baseTop =
    bounds.anchor === 'top-center'
      ? (bounds.initialTop ?? Math.round(bounds.viewportH * 0.12))
      : (bounds.viewportH - start.height) / 2

  const startLeft = (bounds.viewportW - start.width) / 2 + start.offsetX
  const startRight = startLeft + start.width
  const startTop = baseTop + start.offsetY
  const startBottom = startTop + start.height

  let left = startLeft
  let right = startRight
  let top = startTop
  let bottom = startBottom

  if (dir.includes('e')) {
    right = clamp(startRight + dx, startLeft + bounds.minW, bounds.viewportW - margin)
  }
  if (dir.includes('w')) {
    left = clamp(startLeft + dx, margin, startRight - bounds.minW)
  }
  if (dir.includes('s')) {
    bottom = clamp(startBottom + dy, startTop + bounds.minH, bounds.viewportH - margin)
  }
  if (dir.includes('n')) {
    top = clamp(startTop + dy, margin, startBottom - bounds.minH)
  }

  const width = Math.round(clamp(right - left, bounds.minW, maxW))
  const height = Math.round(clamp(bottom - top, bounds.minH, maxH))
  const nextBaseTop =
    bounds.anchor === 'top-center'
      ? (bounds.initialTop ?? Math.round(bounds.viewportH * 0.12))
      : (bounds.viewportH - height) / 2

  const offsetX = Math.round(left - (bounds.viewportW - width) / 2) || 0
  const offsetY = Math.round(top - nextBaseTop) || 0

  return { width, height, offsetX, offsetY }
}

export function clampModalRectToViewport(
  rect: ModalRectState,
  bounds: ResizeBounds
): ModalRectState {
  const margin = bounds.margin ?? 8
  if (bounds.anchor === 'right') {
    const rightMaxW = Math.max(bounds.minW, bounds.viewportW - 48)
    return {
      width: Math.round(clamp(rect.width, bounds.minW, rightMaxW)),
      height: rect.height,
      offsetX: 0,
      offsetY: 0
    }
  }

  const maxW = Math.max(bounds.minW, bounds.viewportW - margin * 2)
  const maxH = Math.max(bounds.minH, bounds.viewportH - margin * 2)
  const width = Math.round(clamp(rect.width, bounds.minW, maxW))
  const height = Math.round(clamp(rect.height, bounds.minH, maxH))

  const maxOffsetX = Math.max(0, (bounds.viewportW - width) / 2 - margin)
  const offsetX = Math.round(clamp(rect.offsetX, -maxOffsetX, maxOffsetX)) || 0

  if (bounds.anchor === 'top-center') {
    const initialTop = bounds.initialTop ?? Math.round(bounds.viewportH * 0.12)
    const minOffsetY = margin - initialTop
    const maxOffsetY = Math.max(minOffsetY, bounds.viewportH - margin - height - initialTop)
    const offsetY = Math.round(clamp(rect.offsetY, minOffsetY, maxOffsetY)) || 0
    return { width, height, offsetX, offsetY }
  }

  const maxOffsetY = Math.max(0, (bounds.viewportH - height) / 2 - margin)
  const offsetY = Math.round(clamp(rect.offsetY, -maxOffsetY, maxOffsetY)) || 0
  return { width, height, offsetX, offsetY }
}
