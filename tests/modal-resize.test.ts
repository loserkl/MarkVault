import { describe, expect, it } from 'vitest'
import { fitWindowToWorkArea } from '../src/shared/windowLayout'
import {
  clampModalRectToViewport,
  computeResizedModal,
  type ModalRectState
} from '../src/renderer/src/utils/modalResize'

it('keeps desktop windows inside a high-DPI Windows work area with a left-side monitor', () => {
  const area = { x: -910, y: 0, width: 910, height: 480 }
  expect(fitWindowToWorkArea(area, { width: 1360, height: 860 }, { width: 960, height: 620 })).toEqual({
    ...area, minWidth: 910, minHeight: 480
  })
  const smallArea = { x: -600, y: 30, width: 600, height: 400 }
  expect(fitWindowToWorkArea(smallArea, { width: 1060, height: 720 }, { width: 620, height: 420 }, 48)).toEqual({
    ...smallArea, minWidth: 600, minHeight: 400
  })
  expect(fitWindowToWorkArea(area, { width: 1060, height: 720 }, { width: 620, height: 420 }, 48)).toEqual({
    x: -886, y: 24, width: 862, height: 432, minWidth: 620, minHeight: 420
  })
})

describe('Modal free drag resizing geometry', () => {
  const baseBounds = {
    minW: 360,
    minH: 260,
    viewportW: 1200,
    viewportH: 800,
    margin: 8,
    anchor: 'center' as const
  }

  it('tracks east/south drags 1:1 while keeping opposite edges stationary', () => {
    const start: ModalRectState = { width: 600, height: 400, offsetX: 0, offsetY: 0 }
    // Initially left = 300, right = 900, top = 200, bottom = 600
    const next = computeResizedModal(start, 'se', 100, 80, baseBounds)
    expect(next.width).toBe(700)
    expect(next.height).toBe(480)
    // Left edge must stay at 300: (1200 - 700)/2 + offsetX = 250 + 50 = 300
    expect((1200 - next.width) / 2 + next.offsetX).toBe(300)
    // Top edge must stay at 200: (800 - 480)/2 + offsetY = 160 + 40 = 200
    expect((800 - next.height) / 2 + next.offsetY).toBe(200)
  })

  it('tracks west/north drags 1:1 and respects min/max bounds without moving opposite edge', () => {
    const start: ModalRectState = { width: 600, height: 400, offsetX: 0, offsetY: 0 }
    // Shrink from west beyond minW
    const shrunk = computeResizedModal(start, 'w', 500, 0, baseBounds)
    expect(shrunk.width).toBe(360)
    // Right edge must remain at 900
    expect((1200 - shrunk.width) / 2 + shrunk.offsetX + shrunk.width).toBe(900)

    // Expand north beyond top viewport margin (8px)
    const expanded = computeResizedModal(start, 'n', 0, -500, baseBounds)
    expect((800 - expanded.height) / 2 + expanded.offsetY).toBe(8)
    // Bottom edge must remain at 600
    expect((800 - expanded.height) / 2 + expanded.offsetY + expanded.height).toBe(600)
  })

  it('supports top-center anchor (QuickSearchModal) and right-side drawer anchor', () => {
    const palette = computeResizedModal(
      { width: 760, height: 480, offsetX: 0, offsetY: 0 },
      's',
      0,
      120,
      { ...baseBounds, anchor: 'top-center', initialTop: 96 }
    )
    expect(palette.height).toBe(600)
    expect(palette.offsetY).toBe(0)

    const drawer = computeResizedModal(
      { width: 400, height: 800, offsetX: 0, offsetY: 0 },
      'w',
      -120,
      50,
      { ...baseBounds, minW: 280, anchor: 'right' }
    )
    expect(drawer.width).toBe(520)
    expect(drawer.offsetX).toBe(0)
  })

  it('clamps oversized modals cleanly when viewport shrinks', () => {
    const clamped = clampModalRectToViewport(
      { width: 1100, height: 760, offsetX: 200, offsetY: -150 },
      { ...baseBounds, viewportW: 900, viewportH: 600 }
    )
    expect(clamped.width).toBe(884)
    expect(clamped.height).toBe(584)
    expect(clamped.offsetX).toBe(0)
    expect(clamped.offsetY).toBe(0)
  })
})
