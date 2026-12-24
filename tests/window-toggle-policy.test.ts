import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  decideAuxWindowCloseAction,
  decideIndependentWindowCloseAction,
  decideRepeatShortcutWindowAction,
  isPointInsideRect,
  shouldPairStandalonePluginWithMainWindow,
  shouldPreservePluginOnMainActivate,
  shouldRestackPairedPluginOnMainFocus,
  type RectLike
} from '../src/main/core/windowTogglePolicy'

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
    expect(mainSrc).toContain('tuckUnpinnedStandalonePlugins(true, win)')
  })
})

describe('Workspace-paired plugin preservation across app switches', () => {
  it('pairs only non-transient plugins opened from a visible unminimized main workspace', () => {
    expect(
      shouldPairStandalonePluginWithMainWindow({
        pluginId: 'builtin.json-workbench',
        openedFromBackground: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        appHidden: false,
        warmStandbyPluginId: '__warm-standby__'
      })
    ).toBe(true)

    // Background-invoked plugin must NOT pair with mainWindow
    expect(
      shouldPairStandalonePluginWithMainWindow({
        pluginId: 'builtin.json-workbench',
        openedFromBackground: true,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        appHidden: false,
        warmStandbyPluginId: '__warm-standby__'
      })
    ).toBe(false)

    // Transient Clipboard History popover must NOT pair
    expect(
      shouldPairStandalonePluginWithMainWindow({
        pluginId: 'builtin.clipboard-history',
        openedFromBackground: false,
        mainWindowVisible: true,
        mainWindowMinimized: false,
        appHidden: false,
        warmStandbyPluginId: '__warm-standby__'
      })
    ).toBe(false)

    // Hidden / minimized / appHidden mainWindow must NOT pair
    expect(
      shouldPairStandalonePluginWithMainWindow({
        pluginId: 'builtin.sql-workbench',
        openedFromBackground: false,
        mainWindowVisible: false,
        mainWindowMinimized: false,
        appHidden: false
      })
    ).toBe(false)
    expect(
      shouldPairStandalonePluginWithMainWindow({
        pluginId: 'builtin.sql-workbench',
        openedFromBackground: false,
        mainWindowVisible: true,
        mainWindowMinimized: true,
        appHidden: false
      })
    ).toBe(false)
  })

  it('preserves paired visible plugins only while mainWindow stays visible and unminimized', () => {
    expect(
      shouldPreservePluginOnMainActivate({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false
      })
    ).toBe(true)

    // Closed or minimized plugin stays gone
    expect(
      shouldPreservePluginOnMainActivate({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: true,
        minimized: false
      })
    ).toBe(false)
    expect(
      shouldPreservePluginOnMainActivate({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: true
      })
    ).toBe(false)

    // Unpaired background plugin or minimized/hidden mainWindow -> tuck as before
    expect(
      shouldPreservePluginOnMainActivate({
        pairedWithMainWindow: false,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false
      })
    ).toBe(false)
    expect(
      shouldPreservePluginOnMainActivate({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: true,
        hidden: false,
        minimized: false
      })
    ).toBe(false)
  })

  it('restacks paired plugins only when returning from an external app and they sat above mainWindow', () => {
    // Returning from external app (Cmd+Tab / clicking mainWindow) with plugin previously on top -> restack
    expect(
      shouldRestackPairedPluginOnMainFocus({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: true,
        pluginLastFocusSeq: 2,
        mainWindowLastFocusSeq: 1,
        requireBuried: true
      })
    ).toBe(true)

    // Clicking mainWindow while already inside MarkVault -> keep mainWindow on top
    expect(
      shouldRestackPairedPluginOnMainFocus({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: false,
        pluginLastFocusSeq: 2,
        mainWindowLastFocusSeq: 1,
        requireBuried: true
      })
    ).toBe(false)

    // Plugin deliberately placed behind mainWindow before leaving MarkVault -> do not pop over mainWindow
    expect(
      shouldRestackPairedPluginOnMainFocus({
        pairedWithMainWindow: true,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: true,
        pluginLastFocusSeq: 2,
        mainWindowLastFocusSeq: 3,
        requireBuried: false
      })
    ).toBe(false)

    // Transient Clipboard History and unpaired background plugins are never restacked
    expect(
      shouldRestackPairedPluginOnMainFocus({
        pairedWithMainWindow: true,
        pluginId: 'builtin.clipboard-history',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: true,
        pluginLastFocusSeq: 5,
        mainWindowLastFocusSeq: 1,
        requireBuried: false
      })
    ).toBe(false)
    expect(
      shouldRestackPairedPluginOnMainFocus({
        pairedWithMainWindow: false,
        pluginId: 'builtin.json-workbench',
        mainWindowVisible: true,
        mainWindowMinimized: false,
        hidden: false,
        minimized: false,
        buriedBehindExternalApp: true,
        pluginLastFocusSeq: 5,
        mainWindowLastFocusSeq: 1,
        requireBuried: false
      })
    ).toBe(false)
  })

  it('wires workspace-paired restore on activate, did-become-active, mainWindow focus, and tray reopen without breaking tuck rules', () => {
    const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main/index.ts'), 'utf8')
    expect(mainSrc).toContain('shouldPairStandalonePluginWithMainWindow')
    expect(mainSrc).toContain('shouldPreservePluginOnMainActivate')
    expect(mainSrc).toContain('shouldRestackPairedPluginOnMainFocus')
    expect(mainSrc).toContain("app.on('did-resign-active'")
    expect(mainSrc).toContain("app.on('did-become-active'")
    expect(mainSrc).toContain('applyFullscreenSpacePlacementForPairedPlugin')
    expect(mainSrc).toContain('ensureMainWindow(true, { restorePairedPlugins: true })')
    expect(mainSrc).toContain('tuckUnpinnedStandalonePlugins(false, undefined, true)')
    expect(mainSrc).toContain('clearPairedStandalonePlugins()')
    // mainWindow focus handler must capture buried paired plugins BEFORE clearing background flags
    const focusBlock = mainSrc.match(/mainWindow\.on\('focus', \(\) => \{[\s\S]*?\n  \}\)/)
    expect(focusBlock).toBeTruthy()
    const collectIdx = focusBlock![0].indexOf('collectPairedPluginsToRestack({ onlyBuried: true })')
    const clearIdx = focusBlock![0].indexOf('clearStandalonePluginBackgroundFlags()')
    expect(collectIdx).toBeGreaterThan(-1)
    expect(clearIdx).toBeGreaterThan(collectIdx)
    // Tray "显示主窗口" must preserve paired plugins rather than tucking them
    expect(mainSrc).toMatch(/label: '显示主窗口',\s*\n\s*click: \(\) => ensureMainWindow\(true, \{ restorePairedPlugins: true \}\)/)
  })
})
