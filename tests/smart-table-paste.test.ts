import { describe, expect, it } from 'vitest'
import {
  convertTabularPasteToMarkdown,
  detectTabularPaste,
  isInsideMarkdownCodeFence
} from '../src/renderer/src/utils/smartTablePaste'

describe('Smart inline table paste', () => {
  it('detects 2x2+ TSV copied from Excel/Feishu including empty cells, pipes, and multiline quoted cells', () => {
    const excelTsv = [
      '阶段\t负责人\t说明',
      '灰度\t张三\t"第一行\n第二行 | 含竖线"',
      '全量\t\t待确认'
    ].join('\n')

    const candidate = detectTabularPaste(excelTsv)
    expect(candidate).toEqual({ rows: 3, cols: 3, delimiter: 'tsv' })

    const withHeader = convertTabularPasteToMarkdown(excelTsv, true, 'tsv')
    expect(withHeader.markdown).toContain('| 阶段 | 负责人 | 说明 |')
    expect(withHeader.markdown).toContain('第一行<br>第二行 \\| 含竖线')
    expect(withHeader.markdown).toContain('| 全量 |  | 待确认 |')

    const withoutHeader = convertTabularPasteToMarkdown(excelTsv, false, 'tsv')
    expect(withoutHeader.markdown).toContain('| 列 1 | 列 2 | 列 3 |')
    expect(withoutHeader.markdown).toContain('| 阶段 | 负责人 | 说明 |')
  })

  it('ignores normal comma prose, single-row text, and already-formatted Markdown tables', () => {
    expect(detectTabularPaste('今天开会，讨论了架构、排期、验收。')).toBeNull()
    expect(detectTabularPaste('A\tB\tC')).toBeNull()
    expect(detectTabularPaste('普通行一\n普通行二\t带一个制表符')).toBeNull()
    expect(detectTabularPaste('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBeNull()
  })

  it('flags oversized sheets without throwing during detection', () => {
    const row = Array.from({ length: 105 }, (_, i) => `c${i}`).join('\t')
    const huge = `${row}\n${row}`
    expect(detectTabularPaste(huge)?.oversized).toBe(true)
  })

  it('detects fenced code block interiors accurately for Split/Source paste', () => {
    const md = ['普通段落', '```ts', 'const a = 1', '```', '围栏外正文'].join('\n')
    expect(isInsideMarkdownCodeFence(md, md.indexOf('普通段落') + 2)).toBe(false)
    expect(isInsideMarkdownCodeFence(md, md.indexOf('const a') + 4)).toBe(true)
    expect(isInsideMarkdownCodeFence(md, md.indexOf('围栏外正文') + 2)).toBe(false)
  })
})
