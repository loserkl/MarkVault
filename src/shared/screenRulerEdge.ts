export type RulerUnit = 'px' | 'phys' | 'pt' | 'rem'
export interface RulerPoint { x: number; y: number }
export interface RulerFrame { width: number; height: number; data: Uint8ClampedArray }
export interface RulerRect { left: number; top: number; right: number; bottom: number }

export function rulerValue(px: number, unit: RulerUnit, scale: number, rootSize = 16): number {
  switch (unit) {
    case 'phys': return px * (scale > 0 ? scale : 1)
    case 'pt': return px * 72 / 96
    case 'rem': return px / (rootSize > 0 ? rootSize : 16)
    case 'px': return px
  }
}

export function formatRulerValue(px: number, unit: RulerUnit, scale: number, rootSize: number) {
  return Number(rulerValue(px, unit, scale, rootSize).toFixed(unit === 'rem' ? 3 : 2)) + ' ' + unit
}

export function rulerAspect(width: number, height: number): string {
  const w = Math.abs(Math.round(width)), h = Math.abs(Math.round(height))
  if (!w || !h) return '—'
  let a = w, b = h
  while (b) [a, b] = [b, a % b]
  return w / a + ':' + h / a
}

/** Screen coordinates, with clockwise angles measured from the positive x axis. */
export function rulerLine(start: RulerPoint, end: RulerPoint) {
  const dx = end.x - start.x, dy = end.y - start.y
  return { dx, dy, distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI }
}

function offset(frame: RulerFrame, x: number, y: number) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
      x >= frame.width || y >= frame.height || frame.data.length !== frame.width * frame.height * 4) {
    throw new RangeError('像素坐标或帧尺寸无效')
  }
  return (y * frame.width + x) * 4
}

export function rulerColor(frame: RulerFrame, { x, y }: RulerPoint) {
  const i = offset(frame, x, y)
  const rgb = [frame.data[i], frame.data[i + 1], frame.data[i + 2]]
  return { hex: '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(), rgb: 'rgb(' + rgb.join(', ') + ')' }
}

/**
 * Use the hovered pixel as the reference throughout each scan, so several
 * sub-threshold steps of an antialiased boundary cannot hide a real edge.
 * Bounds follow the canvas convention [left, right) × [top, bottom).
 */
export function scanRulerEdges(frame: RulerFrame, { x, y }: RulerPoint, tolerance = 24): RulerRect {
  const { data, width, height } = frame
  const origin = offset(frame, x, y)
  const r = data[origin], g = data[origin + 1], b = data[origin + 2]
  const limit = Math.min(60, Math.max(8, tolerance)) ** 2
  function matches(index: number) {
    const dr = data[index] - r, dg = data[index + 1] - g, db = data[index + 2] - b
    return dr * dr + dg * dg + db * db <= limit
  }
  let left = x, right = x + 1, top = y, bottom = y + 1
  const stride = width * 4
  while (left > 0 && matches(origin - (x - left + 1) * 4)) left--
  while (right < width && matches(origin + (right - x) * 4)) right++
  while (top > 0 && matches(origin - (y - top + 1) * stride)) top--
  while (bottom < height && matches(origin + (bottom - y) * stride)) bottom++
  return { left, top, right, bottom }
}
