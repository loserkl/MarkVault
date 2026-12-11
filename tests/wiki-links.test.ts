// 代码示例中的双链不参与索引，正文别名仍可解析。
import { expect, it } from 'vitest'
import { extractWikiLinks } from '../src/renderer/src/utils/wikiLinks'

it('extracts unique wiki targets with aliases and ignores example code', () => {
  const md = ['[[发布|发布计划]] [[发布]] [[资料]]', '`[[inline]]`', '```ts', '[[fenced]]', '```', '~~~', '[[tilde]]', '~~~', '    [[indented]]', '\\[[escaped]]', '[[ 文档 ]]'].join('\n')
  expect(extractWikiLinks(md)).toEqual([
    { title: '发布', alias: '发布计划' },
    { title: '资料', alias: null },
    { title: '文档', alias: null }
  ])
})

it('skips fenced examples nested in a quotation or list', () => {
  const md = '> ```md\n> [[quotation example]]\n> ```\n\n- 项目\n\n  ```md\n  [[list example]]\n  ```\n\n[[正确链接]]'
  expect(extractWikiLinks(md)).toEqual([{ title: '正确链接', alias: null }])
})

it('extracts wiki links inside deeply nested lists and ignores indented triple-backtick code lines', () => {
  const md = [
    '- 一级',
    '  - 二级',
    '    - 三级 [[嵌套列表链接]]',
    '',
    '    ```',
    '',
    '[[缩进代码后的链接]]'
  ].join('\n')
  expect(extractWikiLinks(md)).toEqual([
    { title: '嵌套列表链接', alias: null },
    { title: '缩进代码后的链接', alias: null }
  ])
})
