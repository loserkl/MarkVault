// 覆盖问候语切换时点和热力图色阶边界。
import { expect, it } from 'vitest'
import { greetingFor } from '../src/renderer/src/utils/greeting'
import { heatmapLevel } from '../src/renderer/src/utils/heatmapLevel'
it('greets according to local hour and boundary times', () => {
  const greet = (hour: number) => greetingFor(new Date(2026, 11, 7, hour))
  expect([0, 5, 11, 13, 18, 23].map(greet)).toEqual(['夜深了', '早上好', '中午好', '下午好', '晚上好', '晚上好'])
})
it('classifies words into five heatmap levels', () => {
  expect([0, 1, 25, 26, 50, 51, 75, 76, 100].map((n) => heatmapLevel(n, 100))).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4])
  expect(heatmapLevel(0, 0)).toBe(0)
})
