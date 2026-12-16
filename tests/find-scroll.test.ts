import { describe, expect, it } from 'vitest'
import {
  computeInnerScrollTarget,
  computeOuterScrollTarget
} from '../src/renderer/src/utils/findScroll'

describe('In-note search isolated inner-first scroll geometry', () => {
  it('scrolls ONLY inside a clamped code block (vertical + horizontal past sticky gutter) without moving the outer document', () => {
    const outerRect = { top: 80, bottom: 780, left: 0, right: 1000, width: 1000, height: 700 }
    const codeBodyRect = { top: 150, bottom: 670, left: 60, right: 940, width: 880, height: 520 }
    // Match is deep inside a 1,000-line wide code block (line 450, far right column)
    const rawMatchRect = { top: 9600, bottom: 9620, left: 1520, right: 1556, width: 36, height: 20 }

    const inner = computeInnerScrollTarget({
      matchRect: rawMatchRect,
      containerRect: codeBodyRect,
      scrollTop: 0,
      scrollLeft: 0,
      scrollHeight: 22000,
      clientHeight: 520,
      scrollWidth: 2600,
      clientWidth: 880,
      canScrollY: true,
      canScrollX: true,
      stickyLeftInset: 52
    })

    expect(inner.scrolledY).toBe(true)
    expect(inner.scrolledX).toBe(true)
    // Match lands cleanly inside the clamped code block viewport
    expect(inner.adjustedMatchRect.top).toBeGreaterThanOrEqual(codeBodyRect.top + 40)
    expect(inner.adjustedMatchRect.bottom).toBeLessThanOrEqual(codeBodyRect.bottom - 40)
    // Match lands to the right of the sticky line-number gutter
    expect(inner.adjustedMatchRect.left).toBeGreaterThanOrEqual(codeBodyRect.left + 52 + 20)
    expect(inner.adjustedMatchRect.right).toBeLessThanOrEqual(codeBodyRect.right - 20)

    // Outer document viewport should stay 100% frozen because the revealed match is already visible
    const outer = computeOuterScrollTarget({
      matchRect: inner.adjustedMatchRect,
      outerRect,
      scrollTop: 320,
      scrollHeight: 3000,
      clientHeight: 700,
      topClearance: 66
    })
    expect(outer.shouldScroll).toBe(false)
    expect(outer.nextScrollTop).toBe(320)
  })

  it('scrolls a wide table horizontally without shifting the outer page vertically when the row is already visible', () => {
    const outerRect = { top: 80, bottom: 780, left: 0, right: 1000, width: 1000, height: 700 }
    const tableWrapRect = { top: 240, bottom: 520, left: 60, right: 940, width: 880, height: 280 }
    const matchInRightCol = { top: 320, bottom: 342, left: 1280, right: 1320, width: 40, height: 22 }

    const inner = computeInnerScrollTarget({
      matchRect: matchInRightCol,
      containerRect: tableWrapRect,
      scrollTop: 0,
      scrollLeft: 0,
      scrollHeight: 280,
      clientHeight: 280,
      scrollWidth: 1800,
      clientWidth: 880,
      canScrollY: false,
      canScrollX: true
    })

    expect(inner.scrolledY).toBe(false)
    expect(inner.scrolledX).toBe(true)
    expect(inner.adjustedMatchRect.left).toBeGreaterThanOrEqual(tableWrapRect.left + 10)
    expect(inner.adjustedMatchRect.right).toBeLessThanOrEqual(tableWrapRect.right - 10)

    const outer = computeOuterScrollTarget({
      matchRect: inner.adjustedMatchRect,
      outerRect,
      scrollTop: 140,
      scrollHeight: 2400,
      clientHeight: 700,
      topClearance: 24
    })
    expect(outer.shouldScroll).toBe(false)
    expect(outer.nextScrollTop).toBe(140)
  })

  it('scrolls the outer document when jumping to a match located off-screen below', () => {
    const outerRect = { top: 80, bottom: 780, left: 0, right: 1000, width: 1000, height: 700 }
    const offscreenMatch = { top: 1420, bottom: 1440, left: 120, right: 160, width: 40, height: 20 }

    const outer = computeOuterScrollTarget({
      matchRect: offscreenMatch,
      outerRect,
      scrollTop: 0,
      scrollHeight: 4000,
      clientHeight: 700,
      topClearance: 64
    })
    expect(outer.shouldScroll).toBe(true)
    expect(outer.nextScrollTop).toBeGreaterThan(900)
    expect(outer.nextScrollTop).toBeLessThan(1200)
  })

  it('respects CSS zoom scaling when scrolling inside zoomed code blocks', () => {
    const codeBodyRect = { top: 150, bottom: 670, left: 60, right: 940, width: 880, height: 520 }
    const rawMatchRect = { top: 1650, bottom: 1675, left: 100, right: 140, width: 40, height: 25 }

    const normal = computeInnerScrollTarget({
      matchRect: rawMatchRect,
      containerRect: codeBodyRect,
      scrollTop: 0,
      scrollLeft: 0,
      scrollHeight: 5000,
      clientHeight: 416,
      scrollWidth: 880,
      clientWidth: 880,
      canScrollY: true,
      canScrollX: false,
      scaleY: 1
    })
    const zoomed = computeInnerScrollTarget({
      matchRect: rawMatchRect,
      containerRect: codeBodyRect,
      scrollTop: 0,
      scrollLeft: 0,
      scrollHeight: 5000,
      clientHeight: 416,
      scrollWidth: 880,
      clientWidth: 880,
      canScrollY: true,
      canScrollX: false,
      scaleY: 1.25
    })

    expect(zoomed.scrolledY).toBe(true)
    expect(zoomed.nextScrollTop).toBeCloseTo(normal.nextScrollTop / 1.25, 1)
  })

  it('nudges the outer document down when a match would otherwise sit behind the floating Find bar', () => {
    const outerRect = { top: 80, bottom: 780, left: 0, right: 1000, width: 1000, height: 700 }
    const behindFindBar = { top: 96, bottom: 116, left: 720, right: 760, width: 40, height: 20 }

    const outer = computeOuterScrollTarget({
      matchRect: behindFindBar,
      outerRect,
      scrollTop: 500,
      scrollHeight: 3000,
      clientHeight: 700,
      topClearance: 68
    })
    expect(outer.shouldScroll).toBe(true)
    expect(outer.nextScrollTop).toBeLessThan(500)
  })
})
