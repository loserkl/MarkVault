import { expect, it } from 'vitest'
import { hasUnfinishedTask } from '../src/renderer/src/utils/markdownTasks'
it('recognizes open Markdown tasks while ignoring checked tasks and fenced examples', () => {
  expect(hasUnfinishedTask('- [x] 完成\n\n```md\n- [ ] 示例\n```')).toBe(false)
  expect(hasUnfinishedTask('- 项目\n  - [ ] 待处理')).toBe(true)
  expect(hasUnfinishedTask('* [ ] 待处理')).toBe(true)
})
