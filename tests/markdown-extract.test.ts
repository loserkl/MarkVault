// 覆盖列表嵌套、代码段排除和 Markdown 导出转义。
import { describe, expect, it } from 'vitest'
import {
  collectMarkdownLinks,
  collectMarkdownTasks,
  formatCollectedLinks,
  formatCollectedTasks
} from '../src/renderer/src/utils/markdownExtract'

describe('Link extraction', () => {
  it('keeps link order, deduplicates equivalent addresses, and uses the first available label', () => {
    const source = [
      '参考：https://EXAMPLE.com:443/guide，https://example.com/news。',
      '[阅读 **指南**](https://example.com/guide) [相同链接](https://example.com/guide)',
      '[本页](#overview) [发邮件](mailto:dev@example.com)',
      '[参考文档][ref]',
      '',
      '[ref]: https://example.com/中文',
      '',
      '<https://example.com/guide#details> 和 \x60https://example.com/code\x60',
      '',
      '\x60\x60\x60',
      'https://example.com/sample',
      '\x60\x60\x60'
    ].join('\n')

    expect(collectMarkdownLinks(source)).toEqual([
      { url: 'https://example.com/guide', label: '阅读 指南' },
      { url: 'https://example.com/news', label: '' },
      { url: 'https://example.com/%E4%B8%AD%E6%96%87', label: '参考文档' },
      { url: 'https://example.com/guide#details', label: '' }
    ])
  })

  it('exports plain URLs and valid Markdown for labels with brackets and URLs with parentheses', () => {
    const links = collectMarkdownLinks('[术语 \\[A\\]](https://example.com/a(b)?q=1&n=2) <https://example.com/path>')

    expect(formatCollectedLinks(links, 'url')).toBe(
      'https://example.com/a(b)?q=1&n=2\nhttps://example.com/path'
    )
    const formatted = formatCollectedLinks(links, 'markdown')
    expect(formatted).toBe('- [术语 \\[A\\]](<https://example.com/a(b)?q=1&n=2>)\n- <https://example.com/path>')
    expect(collectMarkdownLinks(formatted)).toEqual(links)
    expect(collectMarkdownLinks('没有链接，也有文件名 example.com')).toEqual([])
  })
})

describe('Task filtering', () => {
  it('extracts nested, numbered, and quoted list items while ignoring ordinary text and code', () => {
    const source = [
      '- [ ] 准备发布',
      '  补充 **发布说明**',
      '  - [X] 审阅代码',
      '',
      '> 1. [x] 确定发布日期',
      '',
      '这不是任务 [ ] 核对',
      '',
      '\x60\x60\x60md',
      '- [ ] 示例',
      '\x60\x60\x60',
      '',
      '    - [ ] 缩进代码'
    ].join('\r\n')
    const tasks = collectMarkdownTasks(source)

    expect(formatCollectedTasks(tasks, 'all')).toEqual({
      text: '- [ ] 准备发布\n  补充 **发布说明**\n- [x] 审阅代码\n- [x] 确定发布日期',
      completed: 2,
      shown: 3
    })
    expect(formatCollectedTasks(tasks, 'open')).toEqual({
      text: '- [ ] 准备发布\n  补充 **发布说明**',
      completed: 2,
      shown: 1
    })
    expect(formatCollectedTasks(tasks, 'completed')).toEqual({
      text: '- [x] 审阅代码\n- [x] 确定发布日期',
      completed: 2,
      shown: 2
    })
    expect(formatCollectedTasks(collectMarkdownTasks(''), 'completed')).toEqual({
      text: '',
      completed: 0,
      shown: 0
    })
  })
})
