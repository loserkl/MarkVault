import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ORB_DEFAULT_SIZE,
  ORB_MENU_CARD_SIZE,
  ORB_MENU_HEIGHT,
  ORB_MENU_MAX_CARD_HEIGHT,
  ORB_MENU_MAX_CARD_WIDTH,
  ORB_MENU_MIN_CARD_HEIGHT,
  ORB_MENU_MIN_CARD_WIDTH,
  ORB_MENU_PADDING,
  ORB_MENU_WIDTH,
  ORB_PADDING,
  clampOrbMenuCardSize,
  clampOrbSize,
  getOrbMenuWindowSize,
  getOrbPeekWidth,
  getOrbWindowSize,
  placeOrbMenuBesideOrb,
  placeWidgetBesideOrb,
  resolveOrbWindowX,
  resolveOrbWindowY,
  snapOrbAfterDrag
} from '../src/shared/floatingOrb'
import { ConfigStore } from '../src/main/core/configStore'

const workArea = { x: 0, y: 24, width: 1440, height: 876 }
const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-orb-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('floating orb sizing & geometry', () => {
  it('clamps orb sizes to even values within [32, 72] and scales window & peek width proportionally', () => {
    expect(ORB_DEFAULT_SIZE).toBe(40)
    expect(clampOrbSize(undefined)).toBe(40)
    expect(clampOrbSize(10)).toBe(32)
    expect(clampOrbSize(120)).toBe(72)
    expect(clampOrbSize(45)).toBe(46)
    expect(getOrbWindowSize(32)).toBe(32 + ORB_PADDING * 2)
    expect(getOrbWindowSize(68)).toBe(68 + ORB_PADDING * 2)
    expect(getOrbPeekWidth(32)).toBeGreaterThanOrEqual(16)
    expect(getOrbPeekWidth(68)).toBeGreaterThan(getOrbPeekWidth(32))
  })

  it('snaps to left and right edges when released within threshold and autoDockEdge is true', () => {
    const core = 36
    const winSize = getOrbWindowSize(core)
    const leftSnap = snapOrbAfterDrag(4, 200, workArea, true, core)
    expect(leftSnap.dockEdge).toBe('left')
    expect(leftSnap.x).toBe(resolveOrbWindowX('left', false, workArea, undefined, core))

    const rightSnap = snapOrbAfterDrag(workArea.width - winSize, 200, workArea, true, core)
    expect(rightSnap.dockEdge).toBe('right')
    expect(rightSnap.x).toBe(resolveOrbWindowX('right', false, workArea, undefined, core))

    const middle = snapOrbAfterDrag(600, 200, workArea, true, core)
    expect(middle.dockEdge).toBe('none')
    expect(middle.x).toBe(600)

    const disabledDock = snapOrbAfterDrag(4, 200, workArea, false, core)
    expect(disabledDock.dockEdge).toBe('none')
  })

  it('keeps proportional peek width visible when tucked against either screen edge', () => {
    for (const core of [32, 40, 56, 68]) {
      const peek = getOrbPeekWidth(core)
      const leftTuckedX = resolveOrbWindowX('left', true, workArea, undefined, core)
      expect(leftTuckedX + ORB_PADDING + core - workArea.x).toBe(peek)

      const rightTuckedX = resolveOrbWindowX('right', true, workArea, undefined, core)
      expect(workArea.x + workArea.width - (rightTuckedX + ORB_PADDING)).toBe(peek)
    }
  })

  it('clamps Y coordinate within workArea even on secondary displays with offsets', () => {
    const secondary = { x: 1440, y: 100, width: 1920, height: 980 }
    const core = 52
    const tooHigh = resolveOrbWindowY(secondary, -500, core)
    expect(tooHigh + ORB_PADDING).toBeGreaterThanOrEqual(secondary.y)
    const tooLow = resolveOrbWindowY(secondary, 5000, core)
    expect(tooLow + ORB_PADDING + core).toBeLessThanOrEqual(secondary.y + secondary.height)
  })

  it('places expanded widget beside the orb without overlapping or escaping the screen', () => {
    const core = 36
    const winSize = getOrbWindowSize(core)
    const widgetSize = { width: 400, height: 600 }
    const rightOrb = { x: workArea.width - winSize, y: 300, width: winSize, height: winSize }
    const leftPlaced = placeWidgetBesideOrb(rightOrb, widgetSize, workArea, core)
    expect(leftPlaced.x + widgetSize.width).toBeLessThanOrEqual(rightOrb.x + ORB_PADDING)
    expect(leftPlaced.x).toBeGreaterThanOrEqual(workArea.x)
    expect(leftPlaced.y).toBeGreaterThanOrEqual(workArea.y)
    expect(leftPlaced.y + widgetSize.height).toBeLessThanOrEqual(workArea.y + workArea.height)

    const leftOrb = { x: -ORB_PADDING, y: 50, width: winSize, height: winSize }
    const rightPlaced = placeWidgetBesideOrb(leftOrb, widgetSize, workArea, core)
    expect(rightPlaced.x).toBeGreaterThanOrEqual(leftOrb.x + ORB_PADDING + core)
    expect(rightPlaced.x + widgetSize.width).toBeLessThanOrEqual(workArea.x + workArea.width)
  })

  it('keeps the right-click plugin launcher square and positions it beside the orb inside workArea', () => {
    expect(ORB_MENU_WIDTH).toBe(ORB_MENU_HEIGHT)
    expect(ORB_MENU_WIDTH).toBe(ORB_MENU_CARD_SIZE + ORB_MENU_PADDING * 2)

    const core = 40
    const winSize = getOrbWindowSize(core)
    const rightOrb = { x: workArea.width - winSize, y: 400, width: winSize, height: winSize }
    const leftMenu = placeOrbMenuBesideOrb(
      rightOrb,
      { width: ORB_MENU_WIDTH, height: ORB_MENU_HEIGHT },
      workArea,
      core
    )
    expect(leftMenu.x + ORB_MENU_WIDTH - ORB_MENU_PADDING).toBeLessThanOrEqual(rightOrb.x + ORB_PADDING)
    expect(leftMenu.x + ORB_MENU_PADDING).toBeGreaterThanOrEqual(workArea.x)
    expect(leftMenu.y + ORB_MENU_PADDING).toBeGreaterThanOrEqual(workArea.y)
    expect(leftMenu.y + ORB_MENU_HEIGHT - ORB_MENU_PADDING).toBeLessThanOrEqual(workArea.y + workArea.height)

    const leftOrb = { x: -ORB_PADDING, y: 12, width: winSize, height: winSize }
    const rightMenu = placeOrbMenuBesideOrb(
      leftOrb,
      { width: ORB_MENU_WIDTH, height: ORB_MENU_HEIGHT },
      workArea,
      core
    )
    expect(rightMenu.x + ORB_MENU_PADDING).toBeGreaterThanOrEqual(leftOrb.x + ORB_PADDING + core)
    expect(rightMenu.x + ORB_MENU_WIDTH - ORB_MENU_PADDING).toBeLessThanOrEqual(workArea.x + workArea.width)
    expect(rightMenu.y + ORB_MENU_PADDING).toBeGreaterThanOrEqual(workArea.y)
  })
})

describe('ConfigStore floating orb persistence', () => {
  it('defaults safely to 40px and persists clamped orb size across reloads', () => {
    const dir = makeTempDir()
    const store = new ConfigStore(dir)
    expect(store.getFloatingOrbPrefs()).toEqual({
      enabled: false,
      alwaysOnTop: true,
      autoDockEdge: true,
      dockEdge: 'none',
      size: 40,
      opacity: 1
    })

    store.updateFloatingOrbPrefs({
      enabled: true,
      alwaysOnTop: true,
      autoDockEdge: false,
      dockEdge: 'right',
      size: 34,
      opacity: 0.65,
      x: 1380,
      y: 420
    })

    const reloaded = new ConfigStore(dir)
    expect(reloaded.getFloatingOrbPrefs()).toEqual({
      enabled: true,
      alwaysOnTop: true,
      autoDockEdge: false,
      dockEdge: 'right',
      size: 34,
      opacity: 0.65,
      x: 1380,
      y: 420
    })

    // Legacy configs with alwaysOnTop=false or out-of-range opacity are normalized safely.
    const configFile = path.join(dir, 'markvault-config.json')
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    raw.floatingOrb.alwaysOnTop = false
    raw.floatingOrb.opacity = 0.01
    fs.writeFileSync(configFile, JSON.stringify(raw), 'utf8')
    const healed = new ConfigStore(dir).getFloatingOrbPrefs()
    expect(healed.alwaysOnTop).toBe(true)
    expect(healed.opacity).toBe(0.2)

    // Clamps and persists remembered launcher popup size across reloads.
    expect(clampOrbMenuCardSize(100, 9999)).toEqual({
      width: ORB_MENU_MIN_CARD_WIDTH,
      height: ORB_MENU_MAX_CARD_HEIGHT
    })
    expect(getOrbMenuWindowSize(440, 390)).toEqual({
      width: 440 + ORB_MENU_PADDING * 2,
      height: 390 + ORB_MENU_PADDING * 2
    })
    reloaded.updateFloatingOrbPrefs({ menuWidth: 460, menuHeight: 420 })
    const reloadedWithMenu = new ConfigStore(dir)
    expect(reloadedWithMenu.getFloatingOrbPrefs().menuWidth).toBe(460)
    expect(reloadedWithMenu.getFloatingOrbPrefs().menuHeight).toBe(420)
    reloadedWithMenu.updateFloatingOrbPrefs({ menuWidth: 9999, menuHeight: 50 })
    expect(reloadedWithMenu.getFloatingOrbPrefs().menuWidth).toBe(ORB_MENU_MAX_CARD_WIDTH)
    expect(reloadedWithMenu.getFloatingOrbPrefs().menuHeight).toBe(ORB_MENU_MIN_CARD_HEIGHT)

    // External system apps CRUD & reorder persistence
    reloadedWithMenu.addOrbExternalApp({ id: 'app1', name: 'Finder', path: '/System/Library/CoreServices/Finder.app' })
    reloadedWithMenu.addOrbExternalApp({ id: 'app2', name: 'Safari', path: '/Applications/Safari.app', shortcut: 'Alt+Shift+S' })
    // Duplicate path should be ignored safely
    reloadedWithMenu.addOrbExternalApp({ id: 'app3', name: 'Safari Dup', path: '/Applications/Safari.app' })
    expect(reloadedWithMenu.getOrbExternalApps()).toHaveLength(2)

    reloadedWithMenu.moveOrbExternalApp({ id: 'app2', targetId: 'app1', position: 'before' })
    reloadedWithMenu.updateOrbExternalApp('app1', { shortcut: 'Alt+Shift+F' })
    const reloadedApps = new ConfigStore(dir).getOrbExternalApps()
    expect(reloadedApps.map((a) => a.id)).toEqual(['app2', 'app1'])
    expect(reloadedApps[1].shortcut).toBe('Alt+Shift+F')

    reloadedWithMenu.removeOrbExternalApp('app2')
    expect(new ConfigStore(dir).getOrbExternalApps().map((a) => a.id)).toEqual(['app1'])

    // Unified plugin + system app menu order persistence
    reloadedWithMenu.setOrbMenuOrder(['app:app1', 'plugin:builtin.json-workbench', 'invalid:key', 'app:app1'])
    expect(new ConfigStore(dir).getOrbMenuOrder()).toEqual([
      'app:app1',
      'plugin:builtin.json-workbench'
    ])
  })
})
