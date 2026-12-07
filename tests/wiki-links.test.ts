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
