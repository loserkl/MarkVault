import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  decideAuxWindowCloseAction,
  decideIndependentWindowCloseAction,
  decideRepeatShortcutWindowAction,
  isPointInsideRect,
  type RectLike
} from '../src/main/core/windowTogglePolicy'
import {
  decideIndependentRevealAction,
  decideMainWindowRevealAction,
  decideOrbMenuCloseAction,
  decideSiblingPluginIsolationAction,
  isWorkspacePreservablePlugin
} from '../src/main/core/windowIsolationCoordinator'
import {
  computeCustomBackgroundVars,
  isSafeCustomBackgroundUrl
} from '../src/renderer/src/utils/appBackground'

const WINDOW_BOUNDS: RectLike = { x: 400, y: 200, width: 600, height: 500 }

describe('Window repeat-shortcut ergonomic policy', () => {
  it('checks point-in-rect accurately with optional directional margins', () => {
    expect(isPointInsideRect({ x: 500, y: 300 }, WINDOW_BOUNDS)).toBe(true)
    expect(isPointInsideRect({ x: 399, y: 300 }, WINDOW_BOUNDS)).toBe(false)
    expect(isPointInsideRect({ x: 500, y: 182 }, WINDOW_BOUNDS)).toBe(false)
    expect(isPointInsideRect({ x: 500, y: 182 }, WINDOW_BOUNDS, { top: 28 })).toBe(true)
    expect(isPointInsideRect({ x: 500, y: 170 }, WINDOW_BOUNDS, { top: 28 })).toBe(false)
  })

  it('brings buried or minimized windows forward instead of closing them when invoked outside MarkVault', () => {
    // Buried behind IDE even if cursor happens to sit over the same screen coordinates
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: false,
        pinned: false,
        outsideNoteApp: true,
        cursor: { x: 550, y: 350 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('focus')

    // Minimized window always restores & focuses
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: true,
        focused: false,
        pinned: true,
        outsideNoteApp: true,
        cursor: { x: 550, y: 350 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('focus')
  })

  it('only hides outside-invoked standalone plugins when visibly on top AND cursor is inside the plugin window', () => {
    // Focused + cursor inside -> hide
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: true,
        pinned: false,
        outsideNoteApp: true,
        cursor: { x: 600, y: 400 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('hide')

    // Focused + cursor outside (e.g. moved to IDE or second display) -> keep / bring to cursor display
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: true,
        pinned: false,
        outsideNoteApp: true,
        cursor: { x: 100, y: 100 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('focus')

    // Pinned floating window (unfocused) + cursor hovering over plugin -> hide
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: false,
        pinned: true,
        outsideNoteApp: true,
        cursor: { x: 500, y: 300 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('hide')

    // Pinned floating window (unfocused) + cursor in IDE -> focus pinned window instead of hiding
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: false,
        pinned: true,
        outsideNoteApp: true,
        cursor: { x: 50, y: 50 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('focus')
  })

  it('handles Clipboard History 18px spawn offset cleanly while still following far cursor moves', () => {
    const clipBounds: RectLike = { x: 300, y: 318, width: 400, height: 560 }
    const clipMargin = { top: 28, right: 8, bottom: 8, left: 8 }

    // Rapid double-press without moving mouse (cursor sits 18px above top border) -> hide
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: true,
        pinned: false,
        outsideNoteApp: true,
        cursor: { x: 440, y: 300 },
        bounds: clipBounds,
        focusedCursorMargin: clipMargin
      })
    ).toBe('hide')

    // Moved mouse far away to another input field -> reposition/focus near new cursor
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: true,
        pinned: false,
        outsideNoteApp: true,
        cursor: { x: 1200, y: 200 },
        bounds: clipBounds,
        focusedCursorMargin: clipMargin
      })
    ).toBe('focus')
  })

  it('expands compact desktop widget instead of closing it on repeat shortcut', () => {
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: true,
        pinned: true,
        outsideNoteApp: true,
        compact: true,
        cursor: { x: 500, y: 300 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('expand')
  })

  it('toggles focused windows inside the note workspace even if cursor sits elsewhere', () => {
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: true,
        pinned: false,
        outsideNoteApp: false,
        cursor: { x: 50, y: 50 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('hide')

    // Behind main note window -> bring forward
    expect(
      decideRepeatShortcutWindowAction({
        visible: true,
        minimized: false,
        focused: false,
        pinned: false,
        outsideNoteApp: false,
        cursor: { x: 50, y: 50 },
        bounds: WINDOW_BOUNDS
      })
    ).toBe('focus')
  })
})

describe('Independent desktop widget close policy (prevent mainWindow popup)', () => {
  it('hides background mainWindow and calls app.hide() before win.hide() on macOS when widget was opened outside MarkVault', () => {
    expect(
      decideIndependentWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleAuxOverlay: false,
        selfFocused: true
      })
    ).toEqual({
      hideMainWindowFirst: true,
      hideAppBeforeWindowHide: true,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false
    })
  })

  it('reactivates external app without app.hide() on macOS when another aux overlay (e.g. screen pin) stays visible', () => {
    expect(
      decideIndependentWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleAuxOverlay: true,
        selfFocused: true
      })
    ).toEqual({
      hideMainWindowFirst: true,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: true,
      reactivateExternalApp: true
    })
  })

  it('does not call app.hide() when blur-dismissed after user already clicked another app', () => {
    expect(
      decideIndependentWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        triggeredByBlur: true,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleAuxOverlay: false,
        selfFocused: false
      })
    ).toEqual({
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false
    })
  })

  it('returns to visible mainWindow when opened from workspace and user never left MarkVault', () => {
    expect(
      decideIndependentWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: false,
        anotherAppWindowFocused: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleAuxOverlay: false,
        selfFocused: true
      })
    ).toEqual({
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false
    })
  })

  it('stays independent when mainWindow was closed/hidden or minimized after opening widget', () => {
    expect(
      decideIndependentWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: false,
        anotherAppWindowFocused: false,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleAuxOverlay: false,
        selfFocused: true
      })
    ).toEqual({
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: true,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false
    })

    expect(
      decideIndependentWindowCloseAction({
        platform: 'win32',
        isQuitting: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleAuxOverlay: false,
        selfFocused: true
      })
    ).toEqual({
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: true,
      reactivateExternalApp: false
    })
  })
})

describe('Aux/Plugin/Reminder close policy (never pop up another plugin)', () => {
  it('focuses mainWindow before hiding when closing a plugin/widget inside MarkVault while another plugin is open', () => {
    expect(
      decideAuxWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: false,
        anotherAppWindowFocused: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: false,
        hasOtherVisibleStandalonePlugin: true,
        selfFocused: true
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: true,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst: true
    })
  })

  it('tucks buried unpinned plugins and calls app.hide() when closing a background plugin/widget with no pinned overlay', () => {
    expect(
      decideAuxWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: false,
        hasOtherVisibleStandalonePlugin: true,
        selfFocused: true
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: true,
      hideMainWindowFirst: true,
      hideAppBeforeWindowHide: true,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst: false
    })
  })

  it('reactivates external app instead of leaving another plugin focused when a pinned overlay stays visible', () => {
    expect(
      decideAuxWindowCloseAction({
        platform: 'darwin',
        isQuitting: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: true,
        hasOtherVisibleStandalonePlugin: true,
        selfFocused: true
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: true,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: true,
      reactivateExternalApp: true,
      focusMainWindowFirst: false
    })
  })

  it('guards destroyOnClose plugins and macOS reminder alert panels in main/index.ts', () => {
    const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main/index.ts'), 'utf8')
    // destroyOnClose path must run hideStandalonePluginWindow before timed silent destroy
    expect(mainSrc).toContain('hideStandalonePluginWindow(entry)')
    expect(mainSrc).toContain('destroyStandalonePluginWindow(entry, { silent: true })')
    // Floating reminder alert must use non-activating panel on macOS & tuck buried plugins on close
    expect(mainSrc).toContain("type: 'panel' as const")
    expect(mainSrc).toContain("isolateOtherUnpinnedPlugins('buried', win)")
    expect(mainSrc).toContain('tuckUnpinnedStandalonePlugins(true, win, true)')
  })
})

describe('Window Isolation Coordinator (strict domain independence)', () => {
  it('keeps orb menu completely non-activating and leaves background mainWindow/plugins untouched on macOS unless NSApp is hidden', () => {
    expect(
      decideIndependentRevealAction({
        platform: 'darwin',
        domain: 'orb-menu',
        openedFromBackground: true,
        appHidden: false,
        externalAppForeground: true,
        focusedWindowFullscreen: false,
        mainWindowVisible: true,
        mainWindowFocused: false
      })
    ).toEqual({
      captureExternalPid: false,
      hideUnfocusedMainWindow: false,
      tuckOtherUnpinnedPlugins: 'none',
      parkBuriedUnpinnedWidget: false,
      showHiddenApp: false,
      needsSpacePlacement: false,
      stealAppFocus: false
    })

    // Only when NSApp itself was explicitly hidden (Cmd+H) does revealing orb-menu isolate before app.show()
    expect(
      decideIndependentRevealAction({
        platform: 'darwin',
        domain: 'orb-menu',
        openedFromBackground: true,
        appHidden: true,
        externalAppForeground: true,
        focusedWindowFullscreen: false,
        mainWindowVisible: true,
        mainWindowFocused: false
      })
    ).toEqual({
      captureExternalPid: false,
      hideUnfocusedMainWindow: true,
      tuckOtherUnpinnedPlugins: 'all',
      parkBuriedUnpinnedWidget: true,
      showHiddenApp: true,
      needsSpacePlacement: false,
      stealAppFocus: false
    })
  })

  it('keeps visible mainWindow untouched when clicking orb while actively working inside mainWindow', () => {
    expect(
      decideIndependentRevealAction({
        platform: 'darwin',
        domain: 'orb-menu',
        openedFromBackground: false,
        appHidden: false,
        externalAppForeground: false,
        focusedWindowFullscreen: false,
        mainWindowVisible: true,
        mainWindowFocused: true
      })
    ).toEqual({
      captureExternalPid: false,
      hideUnfocusedMainWindow: false,
      tuckOtherUnpinnedPlugins: 'none',
      parkBuriedUnpinnedWidget: false,
      showHiddenApp: false,
      needsSpacePlacement: false,
      stealAppFocus: false
    })
  })

  it('keeps sibling unpinned plugins visible when opening orb/plugin from an already focused plugin over Chrome, while hiding unfocused mainWindow', () => {
    expect(
      decideIndependentRevealAction({
        platform: 'darwin',
        domain: 'plugin',
        openedFromBackground: true,
        appHidden: false,
        externalAppForeground: false,
        focusedWindowFullscreen: false,
        mainWindowVisible: true,
        mainWindowFocused: false
      })
    ).toEqual({
      captureExternalPid: false,
      hideUnfocusedMainWindow: true,
      tuckOtherUnpinnedPlugins: 'buried',
      parkBuriedUnpinnedWidget: false,
      showHiddenApp: false,
      needsSpacePlacement: true,
      stealAppFocus: true
    })
  })

  it('unhides NSApp only after hiding mainWindow & tucking unrelated plugins when app is hidden, and stays a clean no-op on Windows', () => {
    expect(
      decideIndependentRevealAction({
        platform: 'darwin',
        domain: 'widget',
        openedFromBackground: true,
        appHidden: true,
        externalAppForeground: true,
        focusedWindowFullscreen: false,
        mainWindowVisible: true,
        mainWindowFocused: false
      })
    ).toEqual({
      captureExternalPid: true,
      hideUnfocusedMainWindow: true,
      tuckOtherUnpinnedPlugins: 'all',
      parkBuriedUnpinnedWidget: false,
      showHiddenApp: true,
      needsSpacePlacement: true,
      stealAppFocus: true
    })

    expect(
      decideIndependentRevealAction({
        platform: 'win32',
        domain: 'orb-menu',
        openedFromBackground: true,
        appHidden: false,
        externalAppForeground: true,
        focusedWindowFullscreen: false,
        mainWindowVisible: true,
        mainWindowFocused: false
      })
    ).toEqual({
      captureExternalPid: false,
      hideUnfocusedMainWindow: false,
      tuckOtherUnpinnedPlugins: 'none',
      parkBuriedUnpinnedWidget: false,
      showHiddenApp: false,
      needsSpacePlacement: false,
      stealAppFocus: false
    })
  })

  it('preserves workspace-opened plugins on explicit main activation while tucking background popups', () => {
    expect(
      decideMainWindowRevealAction({
        platform: 'darwin',
        explicitAppActivate: true,
        appHidden: false,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        mainWindowFocused: false
      })
    ).toEqual({
      closeOrbMenu: true,
      tuckUnpinnedPlugins: 'all',
      preserveWorkspacePlugins: true,
      restoreSuspendedWorkspacePlugins: true,
      parkTransientTrayWidget: true,
      showHiddenApp: false,
      needsFocusBringToFront: true
    })

    expect(
      decideMainWindowRevealAction({
        platform: 'darwin',
        explicitAppActivate: false,
        appHidden: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: true
      })
    ).toEqual({
      closeOrbMenu: true,
      tuckUnpinnedPlugins: 'buried',
      preserveWorkspacePlugins: true,
      restoreSuspendedWorkspacePlugins: true,
      parkTransientTrayWidget: false,
      showHiddenApp: false,
      needsFocusBringToFront: false
    })
  })

  it('suspends workspace plugins without closing during macOS background isolation and tucks background/clipboard popups', () => {
    expect(
      isWorkspacePreservablePlugin({
        pluginId: 'builtin.json-workbench',
        launchedFromWorkspace: true,
        hidden: false,
        minimized: false
      })
    ).toBe(true)

    expect(
      isWorkspacePreservablePlugin({
        pluginId: 'builtin.clipboard-history',
        launchedFromWorkspace: true,
        hidden: false,
        minimized: false
      })
    ).toBe(false)

    // Clicking floating orb from Chrome while a workspace plugin is open -> suspend (do NOT close)
    expect(
      decideSiblingPluginIsolationAction({
        platform: 'darwin',
        mode: 'all',
        launchedFromWorkspace: true,
        pluginId: 'builtin.json-workbench',
        pinned: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: true
      })
    ).toBe('suspend')

    // Background-invoked plugin buried behind Chrome -> tuck cleanly
    expect(
      decideSiblingPluginIsolationAction({
        platform: 'darwin',
        mode: 'all',
        launchedFromWorkspace: false,
        pluginId: 'builtin.sql-workbench',
        pinned: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: true
      })
    ).toBe('tuck')

    // Pinned plugin stays untouched across every domain reveal
    expect(
      decideSiblingPluginIsolationAction({
        platform: 'darwin',
        mode: 'all',
        launchedFromWorkspace: true,
        pluginId: 'builtin.json-workbench',
        pinned: true,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: false
      })
    ).toBe('keep')
  })

  it('validates custom app background URLs and computes smooth frosted surface alphas', () => {
    expect(isSafeCustomBackgroundUrl('app-bg://custom/custom-bg-1700000-abcd1234.jpg')).toBe(true)
    expect(isSafeCustomBackgroundUrl('app-bg://custom/custom-bg-1-a.webp')).toBe(true)
    expect(isSafeCustomBackgroundUrl('file:///etc/passwd')).toBe(false)
    expect(isSafeCustomBackgroundUrl('app-bg://custom/../secret.png')).toBe(false)
    expect(isSafeCustomBackgroundUrl(null)).toBe(false)

    const defVars = computeCustomBackgroundVars({ opacity: 0.55, blur: 0 })
    expect(defVars.blurPx).toBe(0)
    expect(defVars.blurScale).toBe('1')
    expect(defVars.homeAlphaPct).toBeLessThan(defVars.windowAlphaPct)
    expect(defVars.windowAlphaPct).toBeLessThan(defVars.cardAlphaPct)

    const blurred = computeCustomBackgroundVars({ opacity: 1, blur: 12 })
    expect(blurred.blurPx).toBe(12)
    expect(Number(blurred.blurScale)).toBeGreaterThan(1)

    // Production renderer CSP must permit app-bg: images alongside vault-asset:
    const viteCfgSrc = fs.readFileSync(path.resolve(process.cwd(), 'electron.vite.config.ts'), 'utf8')
    expect(viteCfgSrc).toMatch(/img-src[^;\n]*\bapp-bg:/)
  })

  it('handles orb menu close across Esc, blur, return-to-window, and keepForeground transitions with zero NSApp activation churn on macOS', () => {
    // Opened from external app, dismissed via Esc/toggle on macOS non-activating NSPanel -> silent orderOut (no blur/hide/PID churn)
    expect(
      decideOrbMenuCloseAction({
        platform: 'darwin',
        isQuitting: false,
        keepForeground: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        triggeredByBlur: false,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: true,
        hasOtherVisibleStandalonePlugin: false,
        selfFocused: true,
        hasVisibleReturnWindow: false
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: false,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst: false,
      refocusReturnWindow: false
    })

    // Opened from external app, user clicked outside onto external app (blur) -> silent hide leaving background mainWindow untouched
    expect(
      decideOrbMenuCloseAction({
        platform: 'darwin',
        isQuitting: false,
        keepForeground: false,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        triggeredByBlur: true,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: true,
        hasOtherVisibleStandalonePlugin: false,
        selfFocused: false,
        hasVisibleReturnWindow: false
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: false,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst: false,
      refocusReturnWindow: false
    })

    // Opened while working inside mainWindow or an active plugin, dismissed via Esc -> refocus return window directly
    expect(
      decideOrbMenuCloseAction({
        platform: 'darwin',
        isQuitting: false,
        keepForeground: false,
        openedFromBackground: false,
        anotherAppWindowFocused: false,
        triggeredByBlur: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: true,
        hasOtherVisibleStandalonePlugin: true,
        selfFocused: true,
        hasVisibleReturnWindow: true
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: false,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst: false,
      refocusReturnWindow: true
    })

    // Clicking a plugin tile or external app -> keepForeground suppresses external bounce
    expect(
      decideOrbMenuCloseAction({
        platform: 'darwin',
        isQuitting: false,
        keepForeground: true,
        openedFromBackground: true,
        anotherAppWindowFocused: false,
        triggeredByBlur: false,
        skipExternalActivate: true,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        mainWindowFocused: false,
        hasOtherVisibleNonBuriedOverlay: true,
        hasOtherVisibleStandalonePlugin: false,
        selfFocused: true,
        hasVisibleReturnWindow: false
      })
    ).toEqual({
      tuckBuriedUnpinnedPlugins: false,
      hideMainWindowFirst: false,
      hideAppBeforeWindowHide: false,
      blurWindowBeforeHide: false,
      reactivateExternalApp: false,
      focusMainWindowFirst: false,
      refocusReturnWindow: false
    })
  })

  it('wires unified window isolation across orb menu, plugins, widget, and mainWindow in main/index.ts', () => {
    const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('decideIndependentRevealAction')
    expect(mainSrc).toContain('decideMainWindowRevealAction')
    expect(mainSrc).toContain('decideOrbMenuCloseAction')
    expect(mainSrc).toContain('beginOrbMenuTransitionGuard')
    expect(mainSrc).toContain('isWindowTransitioning()')
    // No legacy pairedWithMainWindow coupling left behind
    expect(mainSrc).not.toContain('pairedWithMainWindow')
    expect(mainSrc).not.toContain('restackPairedStandalonePlugins')
    expect(mainSrc).not.toContain('restorePairedPlugins')
    // revealOrbMenuWindow must run isolation plan before showing menuWin
    const revealOrbMatch = mainSrc.match(/function revealOrbMenuWindow\(\): void \{[\s\S]*?\n\}/)
    expect(revealOrbMatch).toBeTruthy()
    expect(revealOrbMatch![0]).toContain("domain: 'orb-menu'")
    expect(revealOrbMatch![0]).toContain('beginOrbMenuTransitionGuard()')
    expect(revealOrbMatch![0]).toContain('plan.hideUnfocusedMainWindow')
    expect(revealOrbMatch![0].indexOf('hideMainWindowForIsolation()')).toBeLessThan(
      revealOrbMatch![0].indexOf('menuWin.show()')
    )
    // Workspace-opened plugins survive returning to mainWindow without being closed
    expect(mainSrc).toContain('suspendWorkspacePluginForIsolation')
    expect(mainSrc).toContain('restoreWorkspacePluginsOnMainReveal')
    expect(mainSrc).toContain('mainWindowHiddenByIsolation')
    // closeOrbMenuWindow must hand off via decideOrbMenuCloseAction & activatePidMac
    const closeOrbMatch = mainSrc.match(/function closeOrbMenuWindow\([\s\S]*?\): void \{[\s\S]*?\n\}/)
    expect(closeOrbMatch).toBeTruthy()
    expect(closeOrbMatch![0]).toContain('decideOrbMenuCloseAction(')
    expect(closeOrbMatch![0]).toContain('activatePidMac(lastExternalPidMac)')
    // Launching plugin / external app from orb menu must pass keepForeground: true
    expect(mainSrc).toMatch(
      /'orb:launch-plugin'[\s\S]*?closeOrbMenuWindow\(\{ scheduleTuck: false, keepForeground: true \}\)/
    )
    expect(mainSrc).toMatch(
      /'orb:launch-external-app'[\s\S]*?closeOrbMenuWindow\(\{ scheduleTuck: false, keepForeground: true, skipExternalActivate: true \}\)/
    )
    // Tray "显示主窗口" raises only mainWindow without auto-restacking plugins
    expect(mainSrc).toMatch(/label: '显示主窗口',\s*\n\s*click: \(\) => ensureMainWindow\(true\)/)
  })
})
