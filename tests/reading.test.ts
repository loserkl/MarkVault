// 用 350 和 351 字覆盖整分钟边界。
import { expect, it } from 'vitest'
import { readingMinutes } from '../src/renderer/src/utils/reading'
it('rounds reading time up to a whole minute', () => {
  expect(readingMinutes(0)).toBe(1)
  expect(readingMinutes(350)).toBe(1)
  expect(readingMinutes(351)).toBe(2)
})
