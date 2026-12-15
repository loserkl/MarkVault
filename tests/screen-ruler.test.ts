import { describe, expect, it } from 'vitest'
import {
  formatRulerValue, rulerAspect, rulerColor, rulerLine, rulerValue, scanRulerEdges
} from '../src/shared/screenRulerEdge'

function frame(width: number, height: number, color: (x: number, y: number) => number[]) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set([...color(x, y), 255], (y * width + x) * 4)
  }
  return { width, height, data }
}

describe('screen ruler', () => {
  it('finds the four exclusive boundaries of a uniform block', () => {
    const surface = frame(16, 11, (x, y) => x >= 3 && x < 12 && y >= 1 && y < 10 ? [15, 255, 0] : [31, 239, 16])
    expect(scanRulerEdges(surface, { x: 5, y: 7 })).toEqual({ left: 3, top: 1, right: 12, bottom: 10 })
    expect(rulerColor(surface, { x: 4, y: 5 })).toEqual({ hex: '#0FFF00', rgb: 'rgb(15, 255, 0)' })
  })

  it('stops at cumulative anti-aliased color changes and respects the tolerance', () => {
    const surface = frame(11, 11, (x, y) => [Math.max(Math.abs(5 - x), Math.abs(5 - y)) * 9, 0, 0])
    expect(scanRulerEdges(surface, { x: 5, y: 5 }, 20)).toEqual({ left: 3, top: 3, right: 8, bottom: 8 })
    expect(scanRulerEdges(surface, { x: 5, y: 5 }, 8)).toEqual({ left: 5, top: 5, right: 6, bottom: 6 })
    expect(scanRulerEdges(surface, { x: 5, y: 5 }, 60)).toEqual({ left: 0, top: 0, right: 11, bottom: 11 })
  })

  it('terminates at corners without wrapping rows or accepting invalid frames', () => {
    const surface = frame(10, 6, () => [0, 0, 0])
    for (const point of [{ x: 0, y: 0 }, { x: 9, y: 5 }]) {
      expect(scanRulerEdges(surface, point)).toEqual({ left: 0, top: 0, right: 10, bottom: 6 })
    }
    expect(() => scanRulerEdges(surface, { x: 10, y: 1 })).toThrow()
    expect(() => scanRulerEdges({ ...surface, height: 7 }, { x: 0, y: 1 })).toThrow()
  })

  it.each([1, 1.5, 2])('converts CSS lengths at scale %d', scale => {
    expect(rulerValue(96, 'phys', scale)).toBe(96 * scale)
    expect(rulerValue(96, 'px', scale)).toBe(96)
    expect(rulerValue(96, 'pt', scale)).toBe(72)
    expect(rulerValue(96, 'rem', scale)).toBe(6)
    expect(formatRulerValue(30, 'rem', scale, 20)).toBe('1.5 rem')
  })

  it('reduces ratios and gives signed deltas and clockwise screen angles', () => {
    expect(rulerAspect(1920, 1080)).toBe('16:9')
    expect(rulerAspect(480, 640)).toBe('3:4')
    expect(rulerAspect(0, 20)).toBe('—')
    expect(rulerLine({ x: 8, y: 6 }, { x: 5, y: 10 })).toMatchObject({ dx: -3, dy: 4, distance: 5 })
    expect(rulerLine({ x: 5, y: 5 }, { x: 6, y: 4 }).angle).toBeCloseTo(-45)
  })
})
