import type { CaptureDetectedWindow } from '../../../shared/types'
import type { PinBounds } from '../../../shared/pinGeometry'

export interface SnapCandidate {
  kind: 'element' | 'window' | 'screen'
  label: string
  rect: PinBounds
}

export interface PixelSurface {
  width: number
  height: number
  data: Uint8ClampedArray
}

function colorDist(
  data: Uint8ClampedArray,
  idxA: number,
  rB: number,
  gB: number,
  bB: number
): number {
  return (
    Math.abs(data[idxA] - rB) +
    Math.abs(data[idxA + 1] - gB) +
    Math.abs(data[idxA + 2] - bB)
  )
}

function pixelIdx(w: number, x: number, y: number): number {
  return (y * w + x) * 4
}

/**
 * Sample dominant background RGB in a local patch around (cx, cy) by quantized color binning.
 * This ignores crisp text strokes or icons under the cursor and locks onto the containing card/panel surface.
 */
function sampleDominantBg(
  surface: PixelSurface,
  cx: number,
  cy: number,
  clip: PinBounds
): [number, number, number] {
  const { width, height, data } = surface
  const minX = Math.max(0, clip.x)
  const minY = Math.max(0, clip.y)
  const maxX = Math.min(width - 1, clip.x + clip.width - 1)
  const maxY = Math.min(height - 1, clip.y + clip.height - 1)

  const bins = new Map<number, { count: number; r: number; g: number; b: number }>()
  for (let dy = -10; dy <= 10; dy += 2) {
    const y = Math.max(minY, Math.min(maxY, cy + dy))
    for (let dx = -10; dx <= 10; dx += 2) {
      const x = Math.max(minX, Math.min(maxX, cx + dx))
      const idx = pixelIdx(width, x, y)
      const r = data[idx]
      const g = data[idx + 1]
      const b = data[idx + 2]
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
      const entry = bins.get(key)
      if (entry) {
        entry.count++
        entry.r += r
        entry.g += g
        entry.b += b
      } else {
        bins.set(key, { count: 1, r, g, b })
      }
    }
  }

  let best = { count: 0, r: 0, g: 0, b: 0 }
  for (const entry of bins.values()) {
    if (entry.count > best.count) best = entry
  }
  if (best.count === 0) {
    const idx = pixelIdx(
      width,
      Math.max(0, Math.min(width - 1, cx)),
      Math.max(0, Math.min(height - 1, cy))
    )
    return [data[idx], data[idx + 1], data[idx + 2]]
  }
  return [
    Math.round(best.r / best.count),
    Math.round(best.g / best.count),
    Math.round(best.b / best.count)
  ]
}

/**
 * Pure visual UI element detector: given frozen desktop pixels and cursor (x, y) inside `clip`,
 * finds an enclosing UI card / button / sidebar / panel rectangle using multi-probe orthogonal
 * boundary scanning (robust against text inside cards, fast enough for 60fps hover).
 */
export function detectUiElementRectAtPoint(
  surface: PixelSurface,
  rawX: number,
  rawY: number,
  clip: PinBounds
): PinBounds | null {
  const x = Math.round(rawX)
  const y = Math.round(rawY)
  if (
    x < clip.x + 2 ||
    x >= clip.x + clip.width - 2 ||
    y < clip.y + 2 ||
    y >= clip.y + clip.height - 2
  ) {
    return null
  }

  const { width, height, data } = surface
  const minX = Math.max(0, clip.x)
  const minY = Math.max(0, clip.y)
  const maxX = Math.min(width - 1, clip.x + clip.width - 1)
  const maxY = Math.min(height - 1, clip.y + clip.height - 1)

  const [bgR, bgG, bgB] = sampleDominantBg(surface, x, y, clip)
  const bgThreshold = 26
  const gradThreshold = 24

  // Probe offsets perpendicular to scan direction (5 probes -> requires >= 4 agreeing to ignore text glyphs)
  const vProbes = [-10, -5, 0, 5, 10]
    .map((d) => Math.max(minY, Math.min(maxY, y + d)))
  const hProbes = [-14, -7, 0, 7, 14]
    .map((d) => Math.max(minX, Math.min(maxX, x + d)))

  const isVerticalEdge = (colX: number, prevColX: number, probes: number[]): boolean => {
    let outsideHits = 0
    let gradHits = 0
    for (const py of probes) {
      const iCur = pixelIdx(width, colX, py)
      const iPrev = pixelIdx(width, prevColX, py)
      if (colorDist(data, iCur, bgR, bgG, bgB) > bgThreshold) outsideHits++
      if (colorDist(data, iCur, data[iPrev], data[iPrev + 1], data[iPrev + 2]) > gradThreshold) {
        gradHits++
      }
    }
    return outsideHits >= 4 || gradHits >= 4
  }

  const isHorizontalEdge = (rowY: number, prevRowY: number, probes: number[]): boolean => {
    let outsideHits = 0
    let gradHits = 0
    for (const px of probes) {
      const iCur = pixelIdx(width, px, rowY)
      const iPrev = pixelIdx(width, px, prevRowY)
      if (colorDist(data, iCur, bgR, bgG, bgB) > bgThreshold) outsideHits++
      if (colorDist(data, iCur, data[iPrev], data[iPrev + 1], data[iPrev + 2]) > gradThreshold) {
        gradHits++
      }
    }
    return outsideHits >= 4 || gradHits >= 4
  }

  // Pass 1: find rough horizontal & vertical bounds around cursor
  let left = minX
  for (let cx = x - 1; cx > minX; cx--) {
    if (isVerticalEdge(cx, cx + 1, vProbes)) {
      left = cx + 1
      break
    }
  }
  let right = maxX
  for (let cx = x + 1; cx < maxX; cx++) {
    if (isVerticalEdge(cx, cx - 1, vProbes)) {
      right = cx - 1
      break
    }
  }
  let top = minY
  for (let cy = y - 1; cy > minY; cy--) {
    if (isHorizontalEdge(cy, cy + 1, hProbes)) {
      top = cy + 1
      break
    }
  }
  let bottom = maxY
  for (let cy = y + 1; cy < maxY; cy++) {
    if (isHorizontalEdge(cy, cy - 1, hProbes)) {
      bottom = cy - 1
      break
    }
  }

  // Pass 2: refine edges with probes distributed across the discovered box span.
  // Guard each axis against collapsing/escaping when an internal header or divider differs from (x, y).
  const roughW = right - left + 1
  const roughH = bottom - top + 1
  if (roughW < 24 || roughH < 18) return null

  const refinedVProbes = [0.2, 0.35, 0.5, 0.65, 0.8].map((t) =>
    Math.max(minY, Math.min(maxY, Math.round(top + roughH * t)))
  )
  const refinedHProbes = [0.2, 0.35, 0.5, 0.65, 0.8].map((t) =>
    Math.max(minX, Math.min(maxX, Math.round(left + roughW * t)))
  )

  const anchorX = Math.min(right, Math.max(left, x))
  const anchorY = Math.min(bottom, Math.max(top, y))

  let rLeft = minX
  for (let cx = anchorX - 1; cx > minX; cx--) {
    if (isVerticalEdge(cx, cx + 1, refinedVProbes)) {
      rLeft = cx + 1
      break
    }
  }
  let rRight = maxX
  for (let cx = anchorX + 1; cx < maxX; cx++) {
    if (isVerticalEdge(cx, cx - 1, refinedVProbes)) {
      rRight = cx - 1
      break
    }
  }
  let rTop = minY
  for (let cy = anchorY - 1; cy > minY; cy--) {
    if (isHorizontalEdge(cy, cy + 1, refinedHProbes)) {
      rTop = cy + 1
      break
    }
  }
  let rBottom = maxY
  for (let cy = anchorY + 1; cy < maxY; cy++) {
    if (isHorizontalEdge(cy, cy - 1, refinedHProbes)) {
      rBottom = cy - 1
      break
    }
  }

  const refW = rRight - rLeft + 1
  const refH = rBottom - rTop + 1
  const useRefinedX =
    rLeft <= x &&
    x <= rRight &&
    refW >= Math.max(24, Math.round(roughW * 0.55)) &&
    refW <= Math.round(roughW * 1.45)
  const useRefinedY =
    rTop <= y &&
    y <= rBottom &&
    refH >= Math.max(18, Math.round(roughH * 0.55)) &&
    refH <= Math.round(roughH * 1.45)

  let finalLeft = useRefinedX ? rLeft : left
  let finalRight = useRefinedX ? rRight : right
  let finalTop = useRefinedY ? rTop : top
  let finalBottom = useRefinedY ? rBottom : bottom

  // Include 1px border when stopping strictly inside clip bounds so cards/buttons aren't clipped
  if (finalLeft > minX) finalLeft -= 1
  if (finalRight < maxX) finalRight += 1
  if (finalTop > minY) finalTop -= 1
  if (finalBottom < maxY) finalBottom += 1

  // Guarantee cursor (x, y) is always inside the returned element rect
  if (x < finalLeft || x > finalRight || y < finalTop || y > finalBottom) return null

  const finalW = finalRight - finalLeft + 1
  const finalH = finalBottom - finalTop + 1
  if (finalW < 36 || finalH < 26) return null

  // Reject degenerate ultra-thin strips (e.g. accidental text baseline / divider line)
  const aspect = Math.max(finalW / finalH, finalH / finalW)
  if (aspect > 14) return null

  // Reject if essentially identical to the enclosing clip window (>= 90% area)
  const clipArea = Math.max(1, clip.width * clip.height)
  if ((finalW * finalH) / clipArea >= 0.9) return null

  return {
    x: finalLeft,
    y: finalTop,
    width: finalW,
    height: finalH
  }
}

/**
 * Clamp and convert a global OS window rect into viewport-relative bounds.
 */
export function clipWindowToViewport(
  win: CaptureDetectedWindow,
  windowBounds: PinBounds,
  viewport: { width: number; height: number }
): PinBounds | null {
  const x0 = Math.max(0, Math.round(win.x - windowBounds.x))
  const y0 = Math.max(0, Math.round(win.y - windowBounds.y))
  const x1 = Math.min(viewport.width, Math.round(win.x + win.width - windowBounds.x))
  const y1 = Math.min(viewport.height, Math.round(win.y + win.height - windowBounds.y))
  const width = x1 - x0
  const height = y1 - y0
  if (width < 32 || height < 24) return null
  return { x: x0, y: y0, width, height }
}

/**
 * Build an ordered snap hierarchy at cursor (x, y):
 *   1. Inner UI element (if cleanly detected inside the topmost window)
 *   2. Topmost OS window under cursor (and distinct underlying windows)
 *   3. Full screen fallback
 * Users can cycle through candidates with Tab (just like Snipaste).
 */
export function resolveSnapCandidatesAtPoint(params: {
  x: number
  y: number
  viewport: { width: number; height: number }
  windowBounds: PinBounds
  osWindows: readonly CaptureDetectedWindow[]
  surface: PixelSurface | null
}): SnapCandidate[] {
  const { x, y, viewport, windowBounds, osWindows, surface } = params
  const screenRect: PinBounds = { x: 0, y: 0, width: viewport.width, height: viewport.height }

  const matchedWindows: SnapCandidate[] = []
  for (const w of osWindows) {
    const rect = clipWindowToViewport(w, windowBounds, viewport)
    if (!rect) continue
    if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) {
      const dup = matchedWindows.some(
        (m) =>
          Math.abs(m.rect.x - rect.x) <= 4 &&
          Math.abs(m.rect.y - rect.y) <= 4 &&
          Math.abs(m.rect.width - rect.width) <= 4 &&
          Math.abs(m.rect.height - rect.height) <= 4
      )
      if (!dup) {
        const label = w.title ? `${w.ownerName} · ${w.title}` : w.ownerName
        matchedWindows.push({ kind: 'window', label, rect })
      }
    }
    if (matchedWindows.length >= 2) break
  }

  const enclosingClip = matchedWindows[0]?.rect ?? screenRect
  const candidates: SnapCandidate[] = []

  if (surface) {
    const elemRect = detectUiElementRectAtPoint(surface, x, y, enclosingClip)
    if (elemRect) {
      candidates.push({
        kind: 'element',
        label: '界面元素',
        rect: elemRect
      })
    }
  }

  for (const winCand of matchedWindows) {
    candidates.push(winCand)
  }

  const hasScreenSize = candidates.some(
    (c) =>
      Math.abs(c.rect.width - screenRect.width) <= 8 &&
      Math.abs(c.rect.height - screenRect.height) <= 8
  )
  if (!hasScreenSize) {
    candidates.push({
      kind: 'screen',
      label: '整个屏幕',
      rect: screenRect
    })
  }

  return candidates
}
