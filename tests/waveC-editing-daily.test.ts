import { describe, expect, it } from 'vitest'
import {
  buildScopedFocusReview,
  computeTypographyLineDiff,
  evaluateFileHashEntry,
  extractLocatedMarkdownTasks,
  filterFocusSessionsByNote,
  groupMarkdownLinksWithProvenance,
  parseHashManifest,
  splitDocumentSections,
  stitchSectionIntoDocument,
  summarizeRichMarkdown,
  toggleLocatedMarkdownTask,
  toReadingProseText
} from '../src/shared/waveCBuiltinHelpers'
import { countPastedText } from '../src/renderer/src/utils/everydayTools'

describe('Wave C — Editing, Assets & Daily Builtin Tools Acceptance Suite', () => {
  it('builtin.file-hash parses multi-line manifest and classifies matched / mismatch / unprovided / ambiguous', () => {
    const hashA = 'a'.repeat(64)
    const hashB = 'b'.repeat(64)
    const hashBWrong = 'c'.repeat(64)
    const manifest = parseHashManifest(`${hashA}  A.txt\n${hashBWrong}  B.txt`)
    expect(manifest).toHaveLength(2)

    const verdictA = evaluateFileHashEntry(
      { name: 'A.txt', sha256: hashA, sha512: '', sha1: '', md5: '' },
      { manifestEntries: manifest }
    )
    const verdictB = evaluateFileHashEntry(
      { name: 'B.txt', sha256: hashB, sha512: '', sha1: '', md5: '' },
      { manifestEntries: manifest }
    )
    const verdictC = evaluateFileHashEntry(
      { name: 'C.txt', sha256: 'd'.repeat(64), sha512: '', sha1: '', md5: '' },
      { manifestEntries: manifest }
    )

    expect(verdictA.status).toBe('matched')
    expect(verdictB.status).toBe('mismatch')
    expect(verdictC.status).toBe('unprovided')

    // Ambiguous duplicate filename in manifest
    const ambManifest = parseHashManifest(`${hashA}  dup.txt\n${hashB}  dup.txt`)
    const verdictDup = evaluateFileHashEntry(
      { name: 'dup.txt', sha256: hashB, sha512: '', sha1: '', md5: '' },
      { manifestEntries: ambManifest }
    )
    expect(verdictDup.status).toBe('ambiguous')
    const resolvedDup = evaluateFileHashEntry(
      { name: 'dup.txt', sha256: hashB, sha512: '', sha1: '', md5: '' },
      { manifestEntries: ambManifest, selectedManifestIndex: 1 }
    )
    expect(resolvedDup.status).toBe('matched')
  })

  it('builtin.rich-paste summarizes retained headings, lists, and links accurately', () => {
    const md = '## 接口规范\n\n- 项 1\n- 项 2 见 [文档](https://example.test)\n'
    expect(summarizeRichMarkdown(md)).toEqual({ headings: 1, listItems: 2, links: 1, images: 0, tables: 0 })
  })

  it('builtin.text-count distinguishes source (6 non-space) vs reading prose (2 non-space) on **测试** with 2 Han in both', () => {
    const src = '**测试**'
    const srcCount = countPastedText(src).metrics
    const proseCount = countPastedText(toReadingProseText(src, false)).metrics
    expect(srcCount.charactersWithoutSpaces).toBe(6)
    expect(proseCount.charactersWithoutSpaces).toBe(2)
    expect(srcCount.han).toBe(2)
    expect(proseCount.han).toBe(2)
  })

  it('builtin.chinese-typography stitches processed section back without losing untouched tail END-1213', () => {
    const doc = '# 第一节\n测试API排版\n\n# 第二节\n尾段内容 END-1213'
    const sections = splitDocumentSections(doc)
    expect(sections).toHaveLength(2)
    const formattedFirst = '# 第一节\n测试 API 排版\n\n'
    const stitched = stitchSectionIntoDocument(doc, sections[0], formattedFirst)
    expect(stitched).toContain('测试 API 排版')
    expect(stitched).toContain('END-1213')
    const diff = computeTypographyLineDiff(doc.slice(sections[0].start, sections[0].end), formattedFirst)
    expect(diff).toHaveLength(1)
    expect(diff[0].lineNo).toBe(2)
  })

  it('builtin.link-extract groups duplicate URLs with exact section heading and 1-based line numbers', () => {
    const md = [
      '## 第一节',
      '参考 [说明](https://example.test/spec)',
      '## 第二节',
      '详见 [规格](https://example.test/spec) 以及 [官网](https://other.test)'
    ].join('\n')
    const groups = groupMarkdownLinksWithProvenance(md)
    expect(groups).toHaveLength(2)
    expect(groups[0].url).toBe('https://example.test/spec')
    expect(groups[0].occurrences).toEqual([
      { title: '说明', heading: '第一节', lineNo: 2 },
      { title: '规格', heading: '第二节', lineNo: 4 }
    ])
  })

  it('builtin.task-filter toggles only the exact verified line across duplicate tasks and rejects moved lines', () => {
    const md = ['## 第一节', '- [ ] 发报价', '## 第二节', '- [ ] 发报价'].join('\n')
    const tasks = extractLocatedMarkdownTasks(md)
    expect(tasks).toHaveLength(2)
    expect(tasks[0]).toMatchObject({ lineNo: 2, heading: '第一节', checked: false })
    expect(tasks[1]).toMatchObject({ lineNo: 4, heading: '第二节', checked: false })

    // Complete ONLY section 2 task (line 4)
    const toggled = toggleLocatedMarkdownTask(md, 4, '- [ ] 发报价', '第二节')
    expect(toggled.ok).toBe(true)
    if (toggled.ok) {
      const nextTasks = extractLocatedMarkdownTasks(toggled.nextMarkdown)
      expect(nextTasks[0].checked).toBe(false)
      expect(nextTasks[1].checked).toBe(true)

      // If original document shifted section 1's identical task onto line 4, heading check MUST refuse!
      const modified = '## 新增开头\n\n' + md
      const stale = toggleLocatedMarkdownTask(modified, 4, '- [ ] 发报价', '第二节')
      expect(stale.ok).toBe(false)
    }
  })

  it('builtin.pomodoro-focus filters today sessions by linked project note and recomputes totals accurately', () => {
    const sessions = [
      { id: '1', task: '接口设计', minutes: 25, finishedAt: '10:00', linkedNoteId: 'note-a', linkedNoteTitle: '项目 A' },
      { id: '2', task: '页面联调', minutes: 25, finishedAt: '11:00', linkedNoteId: 'note-b', linkedNoteTitle: '项目 B' }
    ]
    const onlyA = filterFocusSessionsByNote(sessions, 'note-a')
    expect(onlyA).toHaveLength(1)
    const reviewA = buildScopedFocusReview(onlyA, '2026-12-13', '项目 A')
    expect(reviewA).toContain('25 分钟')
    expect(reviewA).toContain('接口设计')
    expect(reviewA).not.toContain('页面联调')

    const allReview = buildScopedFocusReview(filterFocusSessionsByNote(sessions, 'all'), '2026-12-13', null)
    expect(allReview).toContain('50 分钟')
  })
})
