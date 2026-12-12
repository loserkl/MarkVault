export interface RectLike {
  x: number
  y: number
  width: number
  height: number
}

export interface PointLike {
  x: number
  y: number
}

export interface CursorMargin {
  top?: number
  right?: number
  bottom?: number
  left?: number
}

export function isPointInsideRect(
  point: PointLike,
  rect: RectLike,
  margin?: CursorMargin
): boolean {
  const top = margin?.top ?? 0
  const right = margin?.right ?? 0
  const bottom = margin?.bottom ?? 0
  const left = margin?.left ?? 0
  return (
    point.x >= rect.x - left &&
    point.x <= rect.x + rect.width + right &&
    point.y >= rect.y - top &&
    point.y <= rect.y + rect.height + bottom
  )
}

export interface RepeatShortcutWindowContext {
  visible: boolean
  minimized: boolean
  focused: boolean
  pinned: boolean
  /** True when invoked outside MarkVault or the main note workspace is not foreground. */
  outsideNoteApp: boolean
  /** True when the window is collapsed to a compact capsule (e.g. mini widget) and should expand first. */
  compact?: boolean
  cursor: PointLike | null
  bounds: RectLike
  /** Optional cursor halo applied only while focused (e.g. Clipboard History spawns 18px below cursor). */
  focusedCursorMargin?: CursorMargin
}

export type RepeatShortcutDecision = 'hide' | 'expand' | 'focus'

export function decideRepeatShortcutWindowAction(
  ctx: RepeatShortcutWindowContext
): RepeatShortcutDecision {
  if (!ctx.visible || ctx.minimized) return 'focus'
  if (ctx.compact) return 'expand'

  const margin = ctx.focused ? ctx.focusedCursorMargin : undefined
  const cursorInWindow = ctx.cursor ? isPointInsideRect(ctx.cursor, ctx.bounds, margin) : false

  if (ctx.outsideNoteApp) {
    // Invoked outside MarkVault: only hide on repeat shortcut when the window is visibly on top
    // (focused or pinned) AND the mouse cursor is inside that window; otherwise bring/reposition it forward.
    return (ctx.focused || ctx.pinned) && cursorInWindow ? 'hide' : 'focus'
  }

  // Inside MarkVault workspace: hide if focused or pinned under cursor; otherwise bring forward.
  return ctx.focused || (ctx.pinned && cursorInWindow) ? 'hide' : 'focus'
}

export interface IndependentWindowCloseContext {
  platform: NodeJS.Platform
  isQuitting: boolean
  openedFromBackground: boolean
  /** Another window of the same app (e.g. mainWindow or a plugin) already holds focus. */
  anotherAppWindowFocused: boolean
  /** True when close is triggered by blur (user already clicked another app). */
  triggeredByBlur?: boolean
  mainWindowVisible: boolean
  mainWindowMinimized: boolean
  mainWindowFocused: boolean
  /** True if another auxiliary floating overlay (screen pin, alert banner, pinned plugin) stays visible. */
  hasOtherVisibleAuxOverlay: boolean
  selfFocused: boolean
}

export interface IndependentWindowClosePlan {
  hideMainWindowFirst: boolean
  hideAppBeforeWindowHide: boolean
  blurWindowBeforeHide: boolean
  reactivateExternalApp: boolean
}

/**
 * Decides how to hide/close an independent auxiliary window (e.g. Desktop Widget)
 * so macOS/Windows never promote or flash the background main note window.
 */
export function decideIndependentWindowCloseAction(
  ctx: IndependentWindowCloseContext
): IndependentWindowClosePlan {
  const noop: IndependentWindowClosePlan = {
    hideMainWindowFirst: false,
    hideAppBeforeWindowHide: false,
    blurWindowBeforeHide: false,
    reactivateExternalApp: false
  }
  if (ctx.isQuitting || ctx.anotherAppWindowFocused) {
    return noop
  }

  const shouldStayIndependent =
    ctx.openedFromBackground || !ctx.mainWindowVisible || ctx.mainWindowMinimized
  if (!shouldStayIndependent) {
    return noop
  }

  if (ctx.platform === 'darwin') {
    const hideMainWindowFirst = ctx.mainWindowVisible && !ctx.mainWindowFocused
    if (ctx.triggeredByBlur && !ctx.selfFocused) {
      return {
        hideMainWindowFirst,
        hideAppBeforeWindowHide: false,
        blurWindowBeforeHide: false,
        reactivateExternalApp: false
      }
    }
    if (!ctx.hasOtherVisibleAuxOverlay) {
      return {
        hideMainWindowFirst,
        hideAppBeforeWindowHide: true,
        blurWindowBeforeHide: false,
        reactivateExternalApp: false
      }
    }
    return {
      hideMainWindowFirst,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: true,
      reactivateExternalApp: true
    }
  }

  return {
    hideMainWindowFirst: false,
    hideAppBeforeWindowHide: false,
    blurWindowBeforeHide: true,
    reactivateExternalApp: false
  }
}
