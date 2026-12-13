// 代码示例中的双链不参与索引，正文别名与章节锚点仍可解析。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { extractWikiLinks } from '../src/renderer/src/utils/wikiLinks'
import {
  extractHeadingIndex,
  extractSectionSnippet,
  findMatchingHeadingIndex,
  formatWikiLinkDisplay,
  parseWikiLinkRaw,
  rewriteWikiLinksInMarkdown
} from '../src/shared/wikiLinks'
import { VaultDatabase } from '../src/main/core/database'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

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

it('parses section WikiLinks, preserves sections & aliases on rename, and matches duplicate headings', () => {
  expect(parseWikiLinkRaw('上线决定#回滚条件|回滚方案')).toEqual({
    rawTarget: '上线决定#回滚条件',
    noteTitle: '上线决定',
    heading: '回滚条件',
    alias: '回滚方案'
  })
  expect(formatWikiLinkDisplay('上线决定#回滚条件')).toBe('上线决定 › 回滚条件')
  expect(formatWikiLinkDisplay('上线决定#回滚条件|自定义别名')).toBe('自定义别名')

  const doc = [
    '# 发布方案',
    '## 结论',
    '第一处结论内容。',
    '## 风险与回滚',
    '### 回滚条件',
    '错误率超过 1% 立即回滚。',
    '## 结论',
    '第二处结论内容（最终拍板）。'
  ].join('\n')

  const headings = extractHeadingIndex(doc)
  expect(headings.map((h) => h.slug)).toEqual(['发布方案', '结论', '风险与回滚', '回滚条件', '结论-2'])
  expect(headings[3].path).toBe('发布方案 / 风险与回滚 / 回滚条件')
  expect(findMatchingHeadingIndex(headings, '结论-2')).toBe(4)
  expect(extractSectionSnippet(doc, '结论-2').snippet).toContain('第二处结论内容')
  expect(extractSectionSnippet(doc, '回滚条件').snippet).toContain('错误率超过 1%')

  const rewritten = rewriteWikiLinksInMarkdown(
    '参考 [[上线决定#回滚条件]] 与 [[上线决定#结论-2|最终结论]]，以及 `[[上线决定#回滚条件]]`。',
    '上线决定',
    '灰度上线决定'
  )
  expect(rewritten.replacements).toBe(2)
  expect(rewritten.content).toBe(
    '参考 [[灰度上线决定#回滚条件]] 与 [[灰度上线决定#结论-2|最终结论]]，以及 `[[上线决定#回滚条件]]`。'
  )
})

it('supports section backlinks, locked section preview redaction, and legacy # note titles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-wiki-sec-'))
  tempDirs.push(dir)
  const db = new VaultDatabase(dir, 'Dev', { deferStartupBackup: true })
  try {
    const decision = db.createNote({
      title: '上线决定',
      contentMd: '# 上线决定\n\n## 回滚条件\n错误率 > 1% 时立刻回滚。\n\n## 结论\n周四灰度。\n\n## 结论\n周五复核。'
    })
    const legacyHash = db.createNote({
      title: 'C# 指南',
      contentMd: '# C# 指南\n\n完整标题带井号的老笔记。'
    })
    const weekly = db.createNote({
      title: '周报',
      contentMd: '本周参考 [[上线决定#回滚条件|回滚标准]]，也参考 [[C# 指南]]。'
    })

    // Backlinks find section links and alias links
    const backlinks = db.getBacklinks(decision.id)
    expect(backlinks.some((n) => n.id === weekly.id)).toBe(true)

    // Preview resolves section snippet & missing section cleanly
    const secPreview = db.previewNoteByTitle('上线决定#回滚条件')
    expect(secPreview?.id).toBe(decision.id)
    expect(secPreview?.sectionFound).toBe(true)
    expect(secPreview?.sectionSnippet).toContain('错误率 > 1%')

    const missingSec = db.previewNoteByTitle('上线决定#不存在章节')
    expect(missingSec?.id).toBe(decision.id)
    expect(missingSec?.sectionFound).toBe(false)

    // Legacy exact title with `#` takes precedence over section splitting
    const legacyPreview = db.previewNoteByTitle('C# 指南')
    expect(legacyPreview?.id).toBe(legacyHash.id)
    expect(legacyPreview?.sectionQuery).toBeUndefined()
    const legacyResolved = db.resolveWikiLinkNote('C# 指南')
    expect(legacyResolved.note?.id).toBe(legacyHash.id)
    expect(legacyResolved.targetHeading).toBeNull()

    // Section link on non-existent note NEVER yields a bogus `Note#Section` title
    const missingResolved = db.resolveWikiLinkNote('未建笔记#某章节')
    expect(missingResolved.note).toBeNull()
    expect(missingResolved.resolvedTitle).toBe('未建笔记')
    expect(missingResolved.targetHeading).toBe('某章节')

    // Privacy lock blocks section headings and snippet previews while locked
    db.setLockPassword('secret123', 'hint')
    db.setNoteLocked(decision.id, true)
    const lockedHeadings = db.getNoteHeadingsByTitle('上线决定', { sessionUnlocked: false })
    expect(lockedHeadings?.isLocked).toBe(true)
    expect(lockedHeadings?.headings).toEqual([])
    const lockedPreview = db.previewNoteByTitle('上线决定#回滚条件', { sessionUnlocked: false })
    expect(lockedPreview?.sectionSnippet).toBeUndefined()
    expect(lockedPreview?.summary).toBe('')
  } finally {
    db.close()
  }
})
