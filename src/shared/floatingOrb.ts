import type { PluginCategory, PluginIconName } from './types'

export type OrbDockEdge = 'none' | 'left' | 'right'

export type OrbMenuResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export type OrbMenuAction =
  | 'main'
  | 'widget'
  | 'quick-add'
  | 'capture'
  | 'focus'
  | 'plugin-center'
  | 'toggle-dock'
  | 'toggle-pin'
  | 'cycle-size'
  | 'cycle-opacity'
  | 'hide-orb'

export interface OrbExternalApp {
  id: string
  name: string
  path: string
  shortcut?: string
  iconDataUrl?: string
}

export interface OrbSystemAppCandidate {
  name: string
  path: string
}

export interface OrbShortcutTarget {
  kind: 'plugin' | 'external' | 'core'
  id: string
  accelerator: string
}

export interface OrbMenuPluginItem {
  id: string
  name: string
  fullName: string
  description: string
  icon: PluginIconName
  category: PluginCategory
  pinned: boolean
  isWebTool?: boolean
  shortcut?: string
}

export interface OrbMenuData {
  plugins: OrbMenuPluginItem[]
  externalApps: OrbExternalApp[]
  itemOrder: string[]
  coreShortcuts: {
    main?: string
    widget?: string
  }
  platform: NodeJS.Platform
  status: FloatingOrbStatus
}

export interface FloatingOrbPrefs {
  enabled: boolean
  alwaysOnTop: boolean
  autoDockEdge: boolean
  dockEdge: OrbDockEdge
  size: number
  opacity: number
  x?: number
  y?: number
  menuWidth?: number
  menuHeight?: number
}

export interface FloatingOrbStatus {
  open: boolean
  menuOpen?: boolean
  alwaysOnTop: boolean
  autoDockEdge: boolean
  dockEdge: OrbDockEdge
  size: number
  opacity: number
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

export const ORB_MIN_OPACITY = 0.2
export const ORB_MAX_OPACITY = 1
export const ORB_DEFAULT_OPACITY = 1
export const ORB_OPACITY_STEP = 0.05
export const ORB_OPACITY_PRESETS = [
  { opacity: 1, label: '不透明 (100%)' },
  { opacity: 0.85, label: '轻透 (85%)' },
  { opacity: 0.65, label: '半透 (65%)' },
  { opacity: 0.45, label: '柔和 (45%)' },
  { opacity: 0.25, label: '极透 (25%)' }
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

export function clampOrbOpacity(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return ORB_DEFAULT_OPACITY
  const clamped = clamp(raw, ORB_MIN_OPACITY, ORB_MAX_OPACITY)
  return Number((Math.round(clamped * 20) / 20).toFixed(2))
}

export function getOrbWindowSize(coreSize: number = ORB_DEFAULT_SIZE): number {
  return clampOrbSize(coreSize) + ORB_PADDING * 2
}

export function getOrbPeekWidth(coreSize: number = ORB_DEFAULT_SIZE): number {
  return Math.max(16, Math.round(clampOrbSize(coreSize) * 0.45))
}

export const ORB_CORE_ORDER_KEYS = ['core:main', 'core:reminders'] as const
export type OrbCoreOrderKey = (typeof ORB_CORE_ORDER_KEYS)[number]

export function isValidOrbMenuOrderKey(key: string): boolean {
  return (
    key.startsWith('plugin:') ||
    key.startsWith('app:') ||
    (ORB_CORE_ORDER_KEYS as readonly string[]).includes(key)
  )
}

export function normalizeOrbMenuOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const key of raw) {
    if (typeof key !== 'string') continue
    const trimmed = key.trim()
    if (!trimmed || seen.has(trimmed) || !isValidOrbMenuOrderKey(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

/**
 * Merges a persisted order with currently available dynamic items (`plugin:*` / `app:*`).
 * Core entries (`core:main`, `core:reminders`) stay at their saved slots once moved,
 * and stay at the front for existing configs saved before core reordering was introduced.
 */
export function mergeOrbMenuOrder(savedOrder: readonly string[], dynamicDefaultKeys: readonly string[]): string[] {
  const validSet = new Set<string>([...ORB_CORE_ORDER_KEYS, ...dynamicDefaultKeys])
  const seen = new Set<string>()
  const persisted: string[] = []
  for (const key of savedOrder) {
    if (!validSet.has(key) || seen.has(key)) continue
    seen.add(key)
    persisted.push(key)
  }
  const missingCore = ORB_CORE_ORDER_KEYS.filter((k) => !seen.has(k))
  const missingDynamic = dynamicDefaultKeys.filter((k) => !seen.has(k))
  return [...missingCore, ...persisted, ...missingDynamic]
}

export function defaultFloatingOrbPrefs(): FloatingOrbPrefs {
  return {
    enabled: false,
    alwaysOnTop: true,
    autoDockEdge: true,
    dockEdge: 'none',
    size: ORB_DEFAULT_SIZE,
    opacity: ORB_DEFAULT_OPACITY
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

/** Padding on each side of the square floating orb menu window for its drop shadow. */
export const ORB_MENU_PADDING = 8
/** Visible square card edge length for the right-click plugin launcher popup. */
export const ORB_MENU_CARD_SIZE = 380
export const ORB_MENU_MIN_CARD_WIDTH = 280
export const ORB_MENU_MIN_CARD_HEIGHT = 260
export const ORB_MENU_MAX_CARD_WIDTH = 720
export const ORB_MENU_MAX_CARD_HEIGHT = 680
export const ORB_MENU_WIDTH = ORB_MENU_CARD_SIZE + ORB_MENU_PADDING * 2
export const ORB_MENU_HEIGHT = ORB_MENU_CARD_SIZE + ORB_MENU_PADDING * 2

export function clampOrbMenuCardSize(
  rawWidth?: number,
  rawHeight?: number
): { width: number; height: number } {
  const w =
    typeof rawWidth === 'number' && Number.isFinite(rawWidth)
      ? Math.round(clamp(rawWidth, ORB_MENU_MIN_CARD_WIDTH, ORB_MENU_MAX_CARD_WIDTH))
      : ORB_MENU_CARD_SIZE
  const h =
    typeof rawHeight === 'number' && Number.isFinite(rawHeight)
      ? Math.round(clamp(rawHeight, ORB_MENU_MIN_CARD_HEIGHT, ORB_MENU_MAX_CARD_HEIGHT))
      : ORB_MENU_CARD_SIZE
  return { width: w, height: h }
}

export function getOrbMenuWindowSize(
  cardWidth?: number,
  cardHeight?: number
): { width: number; height: number } {
  const card = clampOrbMenuCardSize(cardWidth, cardHeight)
  return {
    width: card.width + ORB_MENU_PADDING * 2,
    height: card.height + ORB_MENU_PADDING * 2
  }
}

/**
 * Positions the square right-click plugin launcher popup neatly beside the floating orb
 * without overlapping it or clipping outside the active display's workArea.
 */
export function placeOrbMenuBesideOrb(
  orbBounds: OrbRect,
  menuSize: { width: number; height: number } = { width: ORB_MENU_WIDTH, height: ORB_MENU_HEIGHT },
  workArea: OrbRect,
  coreSize: number = ORB_DEFAULT_SIZE
): { x: number; y: number } {
  const safeCore = clampOrbSize(coreSize)
  const gap = 10
  const orbCenterX = orbBounds.x + orbBounds.width / 2
  const workCenterX = workArea.x + workArea.width / 2
  const preferLeft = orbCenterX >= workCenterX

  // Account for transparent shadow margins on both windows so visible cards sit `gap` apart.
  const leftX = orbBounds.x + ORB_PADDING - gap - (menuSize.width - ORB_MENU_PADDING)
  const rightX = orbBounds.x + ORB_PADDING + safeCore + gap - ORB_MENU_PADDING

  let x: number
  if (preferLeft) {
    x = leftX >= workArea.x - ORB_MENU_PADDING ? leftX : rightX
  } else {
    x = rightX + menuSize.width - ORB_MENU_PADDING <= workArea.x + workArea.width ? rightX : leftX
  }
  const minX = workArea.x + 6 - ORB_MENU_PADDING
  const maxX = workArea.x + workArea.width - menuSize.width + ORB_MENU_PADDING - 6
  x = clamp(x, minX, maxX)

  const orbCenterY = orbBounds.y + orbBounds.height / 2
  const idealY = orbCenterY - menuSize.height / 2
  const minY = workArea.y + 6 - ORB_MENU_PADDING
  const maxY = workArea.y + workArea.height - menuSize.height + ORB_MENU_PADDING - 6
  const y = clamp(idealY, minY, maxY)

  return { x: Math.round(x), y: Math.round(y) }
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
