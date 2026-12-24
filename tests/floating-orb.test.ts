import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ORB_CORE_SIZE,
  ORB_PADDING,
  ORB_PEEK_WIDTH,
  ORB_WINDOW_SIZE,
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

describe('floating orb geometry & edge snapping', () => {
  it('snaps to left and right edges when released within threshold and autoDockEdge is true', () => {
    const leftSnap = snapOrbAfterDrag(4, 200, workArea, true)
    expect(leftSnap.dockEdge).toBe('left')
    expect(leftSnap.x).toBe(resolveOrbWindowX('left', false, workArea))

    const rightSnap = snapOrbAfterDrag(workArea.width - ORB_WINDOW_SIZE, 200, workArea, true)
    expect(rightSnap.dockEdge).toBe('right')
    expect(rightSnap.x).toBe(resolveOrbWindowX('right', false, workArea))

    const middle = snapOrbAfterDrag(600, 200, workArea, true)
    expect(middle.dockEdge).toBe('none')
    expect(middle.x).toBe(600)

    const disabledDock = snapOrbAfterDrag(4, 200, workArea, false)
    expect(disabledDock.dockEdge).toBe('none')
  })

  it('keeps ORB_PEEK_WIDTH visible when tucked against either screen edge', () => {
    const leftTuckedX = resolveOrbWindowX('left', true, workArea)
    const leftCoreRight = leftTuckedX + ORB_PADDING + ORB_CORE_SIZE
    expect(leftCoreRight - workArea.x).toBe(ORB_PEEK_WIDTH)

    const rightTuckedX = resolveOrbWindowX('right', true, workArea)
    const rightCoreLeft = rightTuckedX + ORB_PADDING
    expect(workArea.x + workArea.width - rightCoreLeft).toBe(ORB_PEEK_WIDTH)
  })

  it('clamps Y coordinate within workArea even on secondary displays with offsets', () => {
    const secondary = { x: 1440, y: 100, width: 1920, height: 980 }
    const tooHigh = resolveOrbWindowY(secondary, -500)
    expect(tooHigh + ORB_PADDING).toBeGreaterThanOrEqual(secondary.y)
    const tooLow = resolveOrbWindowY(secondary, 5000)
    expect(tooLow + ORB_PADDING + ORB_CORE_SIZE).toBeLessThanOrEqual(secondary.y + secondary.height)
  })

  it('places expanded widget beside the orb without overlapping or escaping the screen', () => {
    const widgetSize = { width: 400, height: 600 }
    const rightOrb = { x: workArea.width - ORB_WINDOW_SIZE, y: 300, width: ORB_WINDOW_SIZE, height: ORB_WINDOW_SIZE }
    const leftPlaced = placeWidgetBesideOrb(rightOrb, widgetSize, workArea)
    expect(leftPlaced.x + widgetSize.width).toBeLessThanOrEqual(rightOrb.x + ORB_PADDING)
    expect(leftPlaced.x).toBeGreaterThanOrEqual(workArea.x)
    expect(leftPlaced.y).toBeGreaterThanOrEqual(workArea.y)
    expect(leftPlaced.y + widgetSize.height).toBeLessThanOrEqual(workArea.y + workArea.height)

    const leftOrb = { x: -ORB_PADDING, y: 50, width: ORB_WINDOW_SIZE, height: ORB_WINDOW_SIZE }
    const rightPlaced = placeWidgetBesideOrb(leftOrb, widgetSize, workArea)
    expect(rightPlaced.x).toBeGreaterThanOrEqual(leftOrb.x + ORB_PADDING + ORB_CORE_SIZE)
    expect(rightPlaced.x + widgetSize.width).toBeLessThanOrEqual(workArea.x + workArea.width)
  })
})

describe('ConfigStore floating orb persistence', () => {
  it('defaults safely and persists orb preferences across reloads', () => {
    const dir = makeTempDir()
    const store = new ConfigStore(dir)
    expect(store.getFloatingOrbPrefs()).toEqual({
      enabled: false,
      alwaysOnTop: true,
      autoDockEdge: true,
      dockEdge: 'none'
    })

    store.updateFloatingOrbPrefs({
      enabled: true,
      alwaysOnTop: true,
      autoDockEdge: false,
      dockEdge: 'right',
      x: 1380,
      y: 420
    })

    const reloaded = new ConfigStore(dir)
    expect(reloaded.getFloatingOrbPrefs()).toEqual({
      enabled: true,
      alwaysOnTop: true,
      autoDockEdge: false,
      dockEdge: 'right',
      x: 1380,
      y: 420
    })
  })
})
