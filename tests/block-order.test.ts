// 移动前后的索引基于原始顺序，输入数组应保持不变。
import { expect, it } from 'vitest'
import { moveSibling } from '../src/renderer/src/utils/blockOrder'
it('moves blocks before or after a sibling without changing the original blocks', () => {
  const nodes = ['a', 'b', 'c', 'd']
  expect(moveSibling(nodes, 0, 2, true)).toEqual(['b', 'c', 'a', 'd'])
  expect(moveSibling(nodes, 3, 0, false)).toEqual(['d', 'a', 'b', 'c'])
  expect(moveSibling(nodes, 1, 1, true)).toEqual(nodes)
  expect(nodes).toEqual(['a', 'b', 'c', 'd'])
})
