import { expect, it } from 'vitest'
import {
  frameSize,
  ratios,
  defaultStyle,
  addBeautyPreset,
  checkImage,
  edgePalette,
  type BeautyPreset
} from '../src/shared/screenshotBeautifierPresets'
it.each(ratios)('centers the image at ratio %s', (r) => {
  const frame = frameSize(380, 570, { ...defaultStyle, inset: 10, ratio: ratios.indexOf(r) })
  expect(frame.x * 2 + 400).toBe(frame.width)
  expect(frame.y * 2 + 630).toBe(frame.height)
  if (r) expect(frame.width / frame.height).toBeCloseTo(r, 2)
})
it('crops the long side while keeping the shell, inset and padding intact', () => {
  const style = { ...defaultStyle, ratio: 3, crop: true, inset: 10 }
  const wide = frameSize(800, 400, style)
  expect(wide).toMatchObject({ cropW: 440, cropH: 400, width: 604, height: 604, x: 72, y: 72 })
  const tall = frameSize(400, 800, style)
  expect(tall).toMatchObject({ cropW: 400, cropH: 360, width: 564, height: 564, x: 72, y: 72 })
  expect(frameSize(400, 800, { ...style, ratio: 0 })).toMatchObject({ cropW: 400, cropH: 800 })
  expect(frameSize(1, 1, { ...style, ratio: 5 })).toMatchObject({ cropW: 1, cropH: 1 })
})
it('rejects oversized input', () => {
  expect(() => checkImage(8193, 1, 4)).toThrow()
  expect(() => checkImage(4001, 4000, 4)).toThrow()
  expect(() => checkImage(1, 1, 21 * 1024 * 1024)).toThrow()
})
it('serializes and bounds presets', () => {
  let presets: BeautyPreset[] = []
  for (let i = 0; i < 15; i++) presets = addBeautyPreset(presets, String(i), defaultStyle)
  expect(JSON.parse(JSON.stringify(presets))).toEqual(presets)
  expect(presets).toHaveLength(12)
  expect(presets.at(-1)?.name).toBe('3')
})
it('ignores center and transparent pixels', () => {
  const data = new Uint8ClampedArray(36)
  data.set([45, 70, 100, 255])
  data.set([255, 0, 0, 255], 16)
  expect(edgePalette(data, 3, 3)[0]).toBe('rgb(45,70,100)')
})
