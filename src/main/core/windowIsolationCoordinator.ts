import {
  decideAuxWindowCloseAction,
  type AuxWindowCloseContext,
  type AuxWindowClosePlan
} from './windowTogglePolicy'

export type WindowDomain = 'main' | 'orb-menu' | 'plugin' | 'widget'

export interface IndependentRevealContext {
  platform: NodeJS.Platform
  domain: Exclude<WindowDomain, 'main'>
  openedFromBackground: boolean
  appHidden: boolean
  /** True when no MarkVault window currently holds focus (an external app is foreground). */
  externalAppForeground: boolean
  /** True when the currently focused MarkVault window is in macOS fullscreen. */
  focusedWindowFullscreen: boolean
  mainWindowVisible: boolean
  mainWindowFocused: boolean
  /** True when mainWindow was left behind an external app (even if a plugin/widget later took focus). */
  mainWindowBuriedBehindExternalApp?: boolean
}

export interface IndependentRevealPlan {
  /** Capture the frontmost external app PID before activating NSApp so close returns cleanly. */
  captureExternalPid: boolean
  /** Hide an unfocused background mainWindow BEFORE activating NSApp so macOS never raises it. */
  hideUnfocusedMainWindow: boolean
  /**
   * Tuck other visible unpinned standalone plugins BEFORE activating NSApp so macOS never raises
   * unrelated plugins together:
   * - 'all': tuck all other unpinned standalone plugins (external app was foreground or app hidden)
   * - 'buried': tuck only plugins already marked buriedBehindExternalApp
   * - 'none': leave sibling plugins untouched (e.g. Windows/Linux)
   */
  tuckOtherUnpinnedPlugins: 'all' | 'buried' | 'none'
  /** Park a buried unpinned desktop widget before activating NSApp so it cannot photobomb. */
  parkBuriedUnpinnedWidget: boolean
  /** Un-hide NSApp AFTER hiding mainWindow & tucking unrelated windows so only target appears. */
  showHiddenApp: boolean
  /** Temporarily place target across Spaces/fullscreen so macOS never switches Spaces. */
  needsSpacePlacement: boolean
  /** Call app.focus({ steal: true }) on macOS so target takes focus over external/fullscreen apps. */
  stealAppFocus: boolean
}

/**
 * Decides how to reveal any independent auxiliary domain (floating orb menu, standalone plugin,
 * or desktop widget) without dragging mainWindow or unrelated plugins to the foreground.
 */
export function decideIndependentRevealAction(
  ctx: IndependentRevealContext
): IndependentRevealPlan {
  if (ctx.platform !== 'darwin') {
    return {
      captureExternalPid: false,
      hideUnfocusedMainWindow: false,
      tuckOtherUnpinnedPlugins: 'none',
      parkBuriedUnpinnedWidget: false,
      showHiddenApp: false,
      needsSpacePlacement: false,
      stealAppFocus: false
    }
  }

  // On macOS, orbMenuWindow is an ElectronNSPanel (`type: 'panel'`) carrying
  // NSWindowStyleMaskNonactivatingPanel: `menuWin.show()` makes it key via
  // `makeKeyAndOrderFront:` WITHOUT activating NSApp, raising mainWindow, or
  // deactivating the user's current foreground app. Isolation is only needed
  // when NSApp itself was explicitly hidden (e.g. Cmd+H) and must be unhidden.
  if (ctx.domain === 'orb-menu') {
    if (!ctx.appHidden) {
      return {
        captureExternalPid: false,
        hideUnfocusedMainWindow: false,
        tuckOtherUnpinnedPlugins: 'none',
        parkBuriedUnpinnedWidget: false,
        showHiddenApp: false,
        needsSpacePlacement: false,
        stealAppFocus: false
      }
    }
    return {
      captureExternalPid: false,
      hideUnfocusedMainWindow: !ctx.mainWindowFocused,
      tuckOtherUnpinnedPlugins: 'all',
      parkBuriedUnpinnedWidget: true,
      showHiddenApp: true,
      needsSpacePlacement: false,
      stealAppFocus: false
    }
  }

  const fromOutsideOrHidden =
    ctx.appHidden ||
    ctx.openedFromBackground ||
    ctx.externalAppForeground ||
    Boolean(ctx.mainWindowBuriedBehindExternalApp)
  const needsSpacePlacement = fromOutsideOrHidden || ctx.focusedWindowFullscreen

  return {
    captureExternalPid: ctx.openedFromBackground && ctx.externalAppForeground,
    // When app.isHidden() is true on macOS, Electron reports mainWindowVisible=false even though
    // AppKit still unhides mainWindow on app.show(); explicitly hide unfocused mainWindow in both cases.
    hideUnfocusedMainWindow:
      !ctx.mainWindowFocused && fromOutsideOrHidden && (ctx.mainWindowVisible || ctx.appHidden),
    tuckOtherUnpinnedPlugins: ctx.externalAppForeground || ctx.appHidden ? 'all' : 'buried',
    parkBuriedUnpinnedWidget:
      ctx.domain !== 'widget' && (ctx.externalAppForeground || ctx.appHidden),
    showHiddenApp: ctx.appHidden,
    needsSpacePlacement,
    stealAppFocus: needsSpacePlacement
  }
}

export interface MainWindowRevealContext {
  platform: NodeJS.Platform
  /** True for Dock activate / second-instance where background-invoked unpinned popups should tuck. */
  explicitAppActivate: boolean
  appHidden: boolean
  mainWindowVisible: boolean
  mainWindowMinimized: boolean
  mainWindowFocused: boolean
}

export interface MainWindowRevealPlan {
  closeOrbMenu: boolean
  /** Tuck only background-invoked / transient plugins; workspace-opened plugins stay open. */
  tuckUnpinnedPlugins: 'all' | 'buried'
  preserveWorkspacePlugins: true
  restoreSuspendedWorkspacePlugins: boolean
  parkTransientTrayWidget: boolean
  showHiddenApp: boolean
  needsFocusBringToFront: boolean
}

/**
 * Decides how to reveal mainWindow explicitly (Dock icon, tray, orb double-click, MarkVault tile,
 * or shortcut) while keeping workspace-opened plugins alive and background popups cleanly tucked.
 */
export function decideMainWindowRevealAction(
  ctx: MainWindowRevealContext
): MainWindowRevealPlan {
  const isMac = ctx.platform === 'darwin'
  const alreadyFront =
    ctx.mainWindowVisible &&
    !ctx.mainWindowMinimized &&
    ctx.mainWindowFocused &&
    !(isMac && ctx.appHidden)

  return {
    closeOrbMenu: true,
    tuckUnpinnedPlugins: ctx.explicitAppActivate ? 'all' : 'buried',
    preserveWorkspacePlugins: true,
    restoreSuspendedWorkspacePlugins: isMac,
    parkTransientTrayWidget: ctx.explicitAppActivate,
    showHiddenApp: isMac && ctx.appHidden,
    needsFocusBringToFront: !alreadyFront
  }
}

export function isWorkspacePreservablePlugin(ctx: {
  pluginId: string
  launchedFromWorkspace: boolean
  hidden: boolean
  minimized: boolean
  warmStandbyPluginId?: string
}): boolean {
  if (!ctx.launchedFromWorkspace || ctx.hidden || ctx.minimized) return false
  if (ctx.pluginId === 'builtin.clipboard-history') return false
  if (ctx.warmStandbyPluginId && ctx.pluginId === ctx.warmStandbyPluginId) return false
  return true
}

/**
 * Decides what to do with a sibling unpinned standalone plugin before activating NSApp
 * for an independent domain (floating orb menu, background plugin, or widget):
 * - 'suspend': temporarily hide the OS window without closing or clearing state (workspace-opened plugin)
 * - 'tuck': hide & mark closed (background popup / transient Clipboard History)
 * - 'keep': leave visible untouched
 */
export function decideSiblingPluginIsolationAction(ctx: {
  platform: NodeJS.Platform
  mode: 'all' | 'buried' | 'none'
  launchedFromWorkspace: boolean
  pluginId: string
  pinned: boolean
  hidden: boolean
  minimized: boolean
  buriedBehindExternalApp: boolean
  warmStandbyPluginId?: string
}): 'keep' | 'suspend' | 'tuck' {
  if (ctx.platform !== 'darwin' || ctx.mode === 'none' || ctx.pinned || ctx.hidden || ctx.minimized) {
    return 'keep'
  }
  if (ctx.mode === 'buried' && !ctx.buriedBehindExternalApp) {
    return 'keep'
  }
  if (
    isWorkspacePreservablePlugin({
      pluginId: ctx.pluginId,
      launchedFromWorkspace: ctx.launchedFromWorkspace,
      hidden: ctx.hidden,
      minimized: ctx.minimized,
      warmStandbyPluginId: ctx.warmStandbyPluginId
    })
  ) {
    return 'suspend'
  }
  return 'tuck'
}

export interface OrbMenuCloseContext extends AuxWindowCloseContext {
  /** True when immediately transitioning to another MarkVault window or newly launched app. */
  keepForeground?: boolean
  /** True when orb menu was opened from another visible MarkVault window that is still visible. */
  hasVisibleReturnWindow: boolean
}

export interface OrbMenuClosePlan extends AuxWindowClosePlan {
  /** Return focus directly to the MarkVault window that was focused before opening the orb menu. */
  refocusReturnWindow: boolean
}

/**
 * Decides focus handoff when closing the floating orb quick workbench menu.
 * Guarantees dismissing via blur, Esc, or orb toggle returns cleanly to the previous app/window
 * without ever raising background mainWindow or hiding the floating orb itself.
 */
export function decideOrbMenuCloseAction(ctx: OrbMenuCloseContext): OrbMenuClosePlan {
  const noop: OrbMenuClosePlan = {
    tuckBuriedUnpinnedPlugins: false,
    hideMainWindowFirst: false,
    hideAppBeforeWindowHide: false,
    blurWindowBeforeHide: false,
    reactivateExternalApp: false,
    focusMainWindowFirst: false,
    refocusReturnWindow: false
  }
  if (ctx.isQuitting || ctx.keepForeground || ctx.anotherAppWindowFocused) {
    return noop
  }
  if (!ctx.triggeredByBlur && ctx.hasVisibleReturnWindow) {
    return {
      ...noop,
      refocusReturnWindow: true
    }
  }
  // macOS orbMenuWindow is a non-activating NSPanel: hiding it via `orderOut:` cleanly yields
  // key routing back to the still-active foreground app without `blur()` (`orderOut`+`orderBack`),
  // `app.hide()`, `mainWindow` hiding, or external PID reactivation churn.
  if (ctx.platform === 'darwin') {
    return noop
  }
  return {
    ...decideAuxWindowCloseAction(ctx),
    refocusReturnWindow: false
  }
}
