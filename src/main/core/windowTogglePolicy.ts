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

export interface StandalonePluginPairContext {
  pluginId: string
  openedFromBackground: boolean
  mainWindowVisible: boolean
  mainWindowMinimized: boolean
  appHidden: boolean
  warmStandbyPluginId?: string
}

/**
 * Only non-transient standalone plugins opened while the main note workspace is
 * visibly active stay paired with the main window across app switches.
 */
export function shouldPairStandalonePluginWithMainWindow(
  ctx: StandalonePluginPairContext
): boolean {
  if (ctx.openedFromBackground) return false
  if (!ctx.mainWindowVisible || ctx.mainWindowMinimized || ctx.appHidden) return false
  if (ctx.pluginId === 'builtin.clipboard-history') return false
  if (ctx.warmStandbyPluginId && ctx.pluginId === ctx.warmStandbyPluginId) return false
  return true
}

/**
 * Returns true when a workspace-paired plugin should survive returning to the
 * main note app instead of being tucked as a stale background-invoked popup.
 */
export function shouldPreservePluginOnMainActivate(ctx: {
  pairedWithMainWindow: boolean
  pluginId: string
  mainWindowVisible: boolean
  mainWindowMinimized: boolean
  hidden: boolean
  minimized: boolean
}): boolean {
  if (!ctx.pairedWithMainWindow || ctx.hidden || ctx.minimized) return false
  if (ctx.pluginId === 'builtin.clipboard-history') return false
  return ctx.mainWindowVisible && !ctx.mainWindowMinimized
}

/**
 * Returns true when a workspace-paired standalone plugin should be restacked
 * above mainWindow upon returning from an external app, without popping up
 * plugins that were deliberately placed behind mainWindow inside MarkVault.
 */
export function shouldRestackPairedPluginOnMainFocus(ctx: {
  pairedWithMainWindow: boolean
  pluginId: string
  mainWindowVisible: boolean
  mainWindowMinimized: boolean
  hidden: boolean
  minimized: boolean
  buriedBehindExternalApp: boolean
  pluginLastFocusSeq: number
  mainWindowLastFocusSeq: number
  requireBuried?: boolean
}): boolean {
  if (
    !shouldPreservePluginOnMainActivate({
      pairedWithMainWindow: ctx.pairedWithMainWindow,
      pluginId: ctx.pluginId,
      mainWindowVisible: ctx.mainWindowVisible,
      mainWindowMinimized: ctx.mainWindowMinimized,
      hidden: ctx.hidden,
      minimized: ctx.minimized
    })
  ) {
    return false
  }
  if (ctx.requireBuried && !ctx.buriedBehindExternalApp) return false
  return ctx.pluginLastFocusSeq >= ctx.mainWindowLastFocusSeq
}

export interface AuxWindowCloseContext {
  platform: NodeJS.Platform
  isQuitting: boolean
  openedFromBackground: boolean
  /** Another window of the same app already holds focus (user explicitly switched to it). */
  anotherAppWindowFocused: boolean
  /** True when close is triggered by blur (user already clicked another app). */
  triggeredByBlur?: boolean
  /** True when caller handles external activation itself (e.g. clipboard auto-paste). */
  skipExternalActivate?: boolean
  mainWindowVisible: boolean
  mainWindowMinimized: boolean
  mainWindowFocused: boolean
  /** True ONLY when a genuinely visible, non-buried pinned overlay / sticky / pin / widget stays on screen. */
  hasOtherVisibleNonBuriedOverlay: boolean
  /** True when another visible, non-minimized standalone plugin window exists (e.g. behind mainWindow). */
  hasOtherVisibleStandalonePlugin: boolean
  selfFocused: boolean
}

export interface AuxWindowClosePlan {
  tuckBuriedUnpinnedPlugins: boolean
  hideMainWindowFirst: boolean
  hideAppBeforeWindowHide: boolean
  blurWindowBeforeHide: boolean
  reactivateExternalApp: boolean
  /** Focus mainWindow before hiding/destroying so the OS never promotes another standalone plugin window. */
  focusMainWindowFirst: boolean
}

/**
 * Unified close/hide focus handoff policy for standalone plugins, desktop widgets,
 * and reminder banners. Guarantees closing one auxiliary window NEVER pops up or
 * activates another unrelated plugin window.
 */
export function decideAuxWindowCloseAction(ctx: AuxWindowCloseContext): AuxWindowClosePlan {
  const noop: AuxWindowClosePlan = {
    tuckBuriedUnpinnedPlugins: false,
    hideMainWindowFirst: false,
    hideAppBeforeWindowHide: false,
    blurWindowBeforeHide: false,
    reactivateExternalApp: false,
    focusMainWindowFirst: false
  }
  if (ctx.isQuitting || ctx.anotherAppWindowFocused) {
    return noop
  }

  const shouldStayIndependent =
    ctx.openedFromBackground || !ctx.mainWindowVisible || ctx.mainWindowMinimized

  if (!shouldStayIndependent) {
    // Workspace-invoked close with a visible, non-minimized mainWindow:
    // tuck buried plugins and explicitly focus mainWindow when another plugin exists
    // so macOS/Windows never promote an unrelated background plugin window.
    return {
      tuckBuriedUnpinnedPlugins: true,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst:
        ctx.hasOtherVisibleStandalonePlugin && !ctx.mainWindowFocused && !ctx.triggeredByBlur
    }
  }

  if (ctx.platform === 'darwin') {
    const hideMainWindowFirst = ctx.mainWindowVisible && !ctx.mainWindowFocused
    if (ctx.triggeredByBlur && !ctx.selfFocused) {
      return {
        tuckBuriedUnpinnedPlugins: true,
        hideMainWindowFirst,
        hideAppBeforeWindowHide: false,
        blurWindowBeforeHide: false,
        reactivateExternalApp: false,
        focusMainWindowFirst: false
      }
    }
    if (!ctx.hasOtherVisibleNonBuriedOverlay) {
      return {
        tuckBuriedUnpinnedPlugins: true,
        hideMainWindowFirst,
        hideAppBeforeWindowHide: true,
        blurWindowBeforeHide: false,
        reactivateExternalApp: false,
        focusMainWindowFirst: false
      }
    }
    return {
      tuckBuriedUnpinnedPlugins: true,
      hideMainWindowFirst,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: true,
      reactivateExternalApp: !ctx.skipExternalActivate,
      focusMainWindowFirst: false
    }
  }

  return {
    tuckBuriedUnpinnedPlugins: true,
    hideMainWindowFirst: false,
    hideAppBeforeWindowHide: false,
    blurWindowBeforeHide: true,
    reactivateExternalApp: false,
    focusMainWindowFirst: false
  }
}
