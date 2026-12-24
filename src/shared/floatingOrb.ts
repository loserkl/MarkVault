export type OrbDockEdge = 'none' | 'left' | 'right'

export interface FloatingOrbPrefs {
  enabled: boolean
  alwaysOnTop: boolean
  autoDockEdge: boolean
  dockEdge: OrbDockEdge
  size: number
  x?: number
  y?: number
}

export interface FloatingOrbStatus {
  open: boolean
  alwaysOnTop: boolean
  autoDockEdge: boolean
  dockEdge: OrbDockEdge
  size: number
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

export const ORB_MIN_SIZE = 32
export const ORB_MAX_SIZE = 72
export const ORB_DEFAULT_SIZE = 40
export const ORB_SIZE_PRESETS = [
  { size: 32, label: '小 (32px)' },
  { size: 40, label: '标准 (40px)' },
  { size: 48, label: '中 (48px)' },
  { size: 56, label: '大 (56px)' },
  { size: 68, label: '特大 (68px)' }
] as const

/** Distance between outer transparent window edge and core circle edge on each side. */
export const ORB_PADDING = 12
/** Backward-compatible default constants. */
export const ORB_CORE_SIZE = ORB_DEFAULT_SIZE
export const ORB_WINDOW_SIZE = ORB_DEFAULT_SIZE + ORB_PADDING * 2
export const ORB_PEEK_WIDTH = 18
/** Horizontal margin from display workArea edge that triggers magnetic snapping. */
export const ORB_SNAP_THRESHOLD = 28
/** Extra vertical breathing room from top/bottom workArea edge. */
export const ORB_VERTICAL_MARGIN = 6

export function clamp(val: number, min: number, max: number): number {
  if (max < min) return min
  return Math.max(min, Math.min(max, val))
}

export function clampOrbSize(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return ORB_DEFAULT_SIZE
  return Math.round(clamp(raw, ORB_MIN_SIZE, ORB_MAX_SIZE) / 2) * 2
}

export function getOrbWindowSize(coreSize: number = ORB_DEFAULT_SIZE): number {
  return clampOrbSize(coreSize) + ORB_PADDING * 2
}

export function getOrbPeekWidth(coreSize: number = ORB_DEFAULT_SIZE): number {
  return Math.max(16, Math.round(clampOrbSize(coreSize) * 0.45))
}

export function defaultFloatingOrbPrefs(): FloatingOrbPrefs {
  return {
    enabled: false,
    alwaysOnTop: true,
    autoDockEdge: true,
    dockEdge: 'none',
    size: ORB_DEFAULT_SIZE
  }
}

export function resolveOrbWindowX(
  dockEdge: OrbDockEdge,
  tucked: boolean,
  workArea: OrbRect,
  freeX?: number,
  coreSize: number = ORB_DEFAULT_SIZE
): number {
  const safeCore = clampOrbSize(coreSize)
  const winSize = getOrbWindowSize(safeCore)
  const peekWidth = getOrbPeekWidth(safeCore)
  const minVisibleX = workArea.x - ORB_PADDING + 2
  const maxVisibleX = workArea.x + workArea.width - winSize + ORB_PADDING - 2

  if (dockEdge === 'left') {
    if (tucked) {
      return Math.round(workArea.x - ORB_PADDING - (safeCore - peekWidth))
    }
    return Math.round(minVisibleX)
  }

  if (dockEdge === 'right') {
    if (tucked) {
      return Math.round(workArea.x + workArea.width - ORB_PADDING - peekWidth)
    }
    return Math.round(maxVisibleX)
  }

  if (typeof freeX === 'number' && Number.isFinite(freeX)) {
    return Math.round(clamp(freeX, minVisibleX, maxVisibleX))
  }
  return Math.round(maxVisibleX)
}

export function resolveOrbWindowY(
  workArea: OrbRect,
  rawY?: number,
  coreSize: number = ORB_DEFAULT_SIZE
): number {
  const winSize = getOrbWindowSize(coreSize)
  const minY = workArea.y - ORB_PADDING + ORB_VERTICAL_MARGIN
  const maxY = workArea.y + workArea.height - winSize + ORB_PADDING - ORB_VERTICAL_MARGIN
  if (typeof rawY === 'number' && Number.isFinite(rawY)) {
    return Math.round(clamp(rawY, minY, maxY))
  }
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
  autoDockEdge: boolean,
  coreSize: number = ORB_DEFAULT_SIZE
): { x: number; y: number; dockEdge: OrbDockEdge } {
  const safeCore = clampOrbSize(coreSize)
  const y = resolveOrbWindowY(workArea, rawY, safeCore)
  const coreLeft = rawX + ORB_PADDING
  const coreRight = coreLeft + safeCore

  if (autoDockEdge) {
    if (coreLeft - workArea.x <= ORB_SNAP_THRESHOLD) {
      return {
        x: resolveOrbWindowX('left', false, workArea, undefined, safeCore),
        y,
        dockEdge: 'left'
      }
    }
    if (workArea.x + workArea.width - coreRight <= ORB_SNAP_THRESHOLD) {
      return {
        x: resolveOrbWindowX('right', false, workArea, undefined, safeCore),
        y,
        dockEdge: 'right'
      }
    }
  }

  return {
    x: resolveOrbWindowX('none', false, workArea, rawX, safeCore),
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
  workArea: OrbRect,
  coreSize: number = ORB_DEFAULT_SIZE
): { x: number; y: number } {
  const safeCore = clampOrbSize(coreSize)
  const gap = 10
  const orbCenterX = orbBounds.x + orbBounds.width / 2
  const workCenterX = workArea.x + workArea.width / 2
  const preferLeft = orbCenterX >= workCenterX

  const leftX = orbBounds.x + ORB_PADDING - gap - widgetSize.width
  const rightX = orbBounds.x + ORB_PADDING + safeCore + gap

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
