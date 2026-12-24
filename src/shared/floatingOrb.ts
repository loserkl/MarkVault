export type OrbDockEdge = 'none' | 'left' | 'right'

export interface FloatingOrbPrefs {
  enabled: boolean
  alwaysOnTop: boolean
  autoDockEdge: boolean
  dockEdge: OrbDockEdge
  x?: number
  y?: number
}

export interface FloatingOrbStatus {
  open: boolean
  alwaysOnTop: boolean
  autoDockEdge: boolean
  dockEdge: OrbDockEdge
  tucked: boolean
  dueCount: number
  pendingCount: number
  focusActive: boolean
  focusPaused: boolean
  focusKind: 'focus' | 'break'
  focusRemainingSeconds: number
  focusTotalSeconds: number
  focusLabel: string
  hasVault: boolean
}

export interface OrbRect {
  x: number
  y: number
  width: number
  height: number
}

/** Transparent outer window size; leaves space for circular shadow, progress ring, and due badge. */
export const ORB_WINDOW_SIZE = 72
/** Visual diameter of the circular floating ball inside the transparent window. */
export const ORB_CORE_SIZE = 48
/** Distance between outer window edge and core circle edge on each side. */
export const ORB_PADDING = (ORB_WINDOW_SIZE - ORB_CORE_SIZE) / 2 // 12px
/** Visible slice of the core circle remaining on-screen when tucked against left/right edge. */
export const ORB_PEEK_WIDTH = 22
/** Horizontal margin from display workArea edge that triggers magnetic snapping. */
export const ORB_SNAP_THRESHOLD = 28
/** Extra vertical breathing room from top/bottom workArea edge. */
export const ORB_VERTICAL_MARGIN = 6

export function clamp(val: number, min: number, max: number): number {
  if (max < min) return min
  return Math.max(min, Math.min(max, val))
}

export function defaultFloatingOrbPrefs(): FloatingOrbPrefs {
  return {
    enabled: false,
    alwaysOnTop: true,
    autoDockEdge: true,
    dockEdge: 'none'
  }
}

export function resolveOrbWindowX(
  dockEdge: OrbDockEdge,
  tucked: boolean,
  workArea: OrbRect,
  freeX?: number
): number {
  const minVisibleX = workArea.x - ORB_PADDING + 2
  const maxVisibleX = workArea.x + workArea.width - ORB_WINDOW_SIZE + ORB_PADDING - 2

  if (dockEdge === 'left') {
    if (tucked) {
      return Math.round(workArea.x - ORB_PADDING - (ORB_CORE_SIZE - ORB_PEEK_WIDTH))
    }
    return Math.round(minVisibleX)
  }

  if (dockEdge === 'right') {
    if (tucked) {
      return Math.round(workArea.x + workArea.width - ORB_PADDING - ORB_PEEK_WIDTH)
    }
    return Math.round(maxVisibleX)
  }

  if (typeof freeX === 'number' && Number.isFinite(freeX)) {
    return Math.round(clamp(freeX, minVisibleX, maxVisibleX))
  }
  return Math.round(maxVisibleX)
}

export function resolveOrbWindowY(workArea: OrbRect, rawY?: number): number {
  const minY = workArea.y - ORB_PADDING + ORB_VERTICAL_MARGIN
  const maxY = workArea.y + workArea.height - ORB_WINDOW_SIZE + ORB_PADDING - ORB_VERTICAL_MARGIN
  if (typeof rawY === 'number' && Number.isFinite(rawY)) {
    return Math.round(clamp(rawY, minY, maxY))
  }
  // Default to lower-middle right side like classic 360 floating ball
  return Math.round(clamp(workArea.y + workArea.height * 0.62, minY, maxY))
}

/**
 * Given a released window top-left coordinate, snaps to the left or right display edge
 * when autoDockEdge is enabled and the core circle sits within ORB_SNAP_THRESHOLD pixels.
 */
export function snapOrbAfterDrag(
  rawX: number,
  rawY: number,
  workArea: OrbRect,
  autoDockEdge: boolean
): { x: number; y: number; dockEdge: OrbDockEdge } {
  const y = resolveOrbWindowY(workArea, rawY)
  const coreLeft = rawX + ORB_PADDING
  const coreRight = coreLeft + ORB_CORE_SIZE

  if (autoDockEdge) {
    if (coreLeft - workArea.x <= ORB_SNAP_THRESHOLD) {
      return {
        x: resolveOrbWindowX('left', false, workArea),
        y,
        dockEdge: 'left'
      }
    }
    if (workArea.x + workArea.width - coreRight <= ORB_SNAP_THRESHOLD) {
      return {
        x: resolveOrbWindowX('right', false, workArea),
        y,
        dockEdge: 'right'
      }
    }
  }

  return {
    x: resolveOrbWindowX('none', false, workArea, rawX),
    y,
    dockEdge: 'none'
  }
}

/**
 * Positions the expanded desktop widget neatly beside the floating orb without overlapping it
 * or clipping off the active display's workArea.
 */
export function placeWidgetBesideOrb(
  orbBounds: OrbRect,
  widgetSize: { width: number; height: number },
  workArea: OrbRect
): { x: number; y: number } {
  const gap = 10
  const orbCenterX = orbBounds.x + orbBounds.width / 2
  const workCenterX = workArea.x + workArea.width / 2
  const preferLeft = orbCenterX >= workCenterX

  const leftX = orbBounds.x + ORB_PADDING - gap - widgetSize.width
  const rightX = orbBounds.x + ORB_PADDING + ORB_CORE_SIZE + gap

  let x: number
  if (preferLeft) {
    x = leftX >= workArea.x ? leftX : rightX
  } else {
    x = rightX + widgetSize.width <= workArea.x + workArea.width ? rightX : leftX
  }
  x = clamp(x, workArea.x + 8, workArea.x + workArea.width - widgetSize.width - 8)

  const orbCenterY = orbBounds.y + orbBounds.height / 2
  const idealY = orbCenterY - widgetSize.height / 2
  const y = clamp(idealY, workArea.y + 8, workArea.y + workArea.height - widgetSize.height - 8)

  return { x: Math.round(x), y: Math.round(y) }
}
