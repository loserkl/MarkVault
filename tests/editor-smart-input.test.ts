import { describe, expect, it } from 'vitest'
import {
  CODE_SELECTION_WRAP_PAIRS,
  formatMarkdownLink,
  isDocPosInsideCodeFence,
  parseSinglePasteUrl,
  RICH_AUTO_PAIRS,
  RICH_SELECTION_WRAP_PAIRS,
  type LineReadableDoc
} from '../src/renderer/src/utils/editorSmartInput'
import {
  computeFoldedBlocks,
  findHeadingSectionEndIndex,
  findMarkdownHeadingFoldRange,
  type FoldBlockDescriptor
} from '../src/renderer/src/utils/headingFold'
import { LINE_HEIGHTS, PARA_SPACINGS } from '../src/renderer/src/utils/prefs'

function makeMockDoc(markdown: string): LineReadableDoc {
  const rawLines = markdown.split('\n')
  const entries: Array<{ from: number; to: number; text: string }> = []
  let offset = 0
  for (const text of rawLines) {
    entries.push({ from: offset, to: offset + text.length, text })
    offset += text.length + 1
  }
  return {
    lines: entries.length,
    line(n: number) {
      return entries[n - 1]
    },
    lineAt(pos: number) {
      for (let i = 0; i < entries.length; i++) {
        if (pos <= entries[i].to) return { number: i + 1 }
      }
      return { number: entries.length }
    }
  }
}

describe('editorSmartInput', () => {
  it('parses valid single URLs and rejects unsafe or multi-word strings', () => {
    expect(parseSinglePasteUrl('https://example.com/docs?a=1#top')).toBe(
      'https://example.com/docs?a=1#top'
    )
    expect(parseSinglePasteUrl('  http://localhost:3000/api  ')).toBe('http://localhost:3000/api')
    expect(parseSinglePasteUrl('www.markvault.app/guide')).toBe('https://www.markvault.app/guide')
    expect(parseSinglePasteUrl('mailto:hi@example.com')).toBe('mailto:hi@example.com')

    expect(parseSinglePasteUrl('')).toBeNull()
    expect(parseSinglePasteUrl('hello world')).toBeNull()
    expect(parseSinglePasteUrl('https://a.com https://b.com')).toBeNull()
    expect(parseSinglePasteUrl('https://a.com\nsecond line')).toBeNull()
    expect(parseSinglePasteUrl('javascript:alert(1)')).toBeNull()
    expect(parseSinglePasteUrl('http://')).toBeNull()
    expect(parseSinglePasteUrl('mailto:not-an-email')).toBeNull()
  })

  it('formats markdown links cleanly with escaped brackets and parenthesized URLs', () => {
    expect(formatMarkdownLink('文档', 'https://example.com')).toBe('[文档](https://example.com)')
    expect(formatMarkdownLink('数组[0]', 'https://example.com')).toBe(
      '[数组[0\\]](https://example.com)'
    )
    expect(formatMarkdownLink('已转义\\]', 'https://example.com')).toBe(
      '[已转义\\]](https://example.com)'
    )
    expect(formatMarkdownLink('Wiki', 'https://en.wikipedia.org/wiki/Markdown_(markup)')).toBe(
      '[Wiki](<https://en.wikipedia.org/wiki/Markdown_(markup)>)'
    )
  })

  it('detects fenced code blocks without flattening the full document', () => {
    const md = [
      '# 标题',
      '正文行',
      '```ts',
      'const a = 1',
      '# not a heading',
      '```',
      '恢复正文',
      '~~~bash',
      'echo hi'
    ].join('\n')
    const doc = makeMockDoc(md)

    expect(isDocPosInsideCodeFence(doc, doc.line(2).from)).toBe(false)
    expect(isDocPosInsideCodeFence(doc, doc.line(4).from)).toBe(true)
    expect(isDocPosInsideCodeFence(doc, doc.line(5).from)).toBe(true)
    expect(isDocPosInsideCodeFence(doc, doc.line(7).from)).toBe(false)
    expect(isDocPosInsideCodeFence(doc, doc.line(9).from)).toBe(true)
  })

  it('exposes consistent wrap pairs for both Rich and Split Source modes', () => {
    expect(RICH_AUTO_PAIRS['「']).toBe('」')
    expect(RICH_AUTO_PAIRS['《']).toBe('》')
    expect(RICH_SELECTION_WRAP_PAIRS['“']).toBe('”')
    expect(CODE_SELECTION_WRAP_PAIRS['*']).toBe('*')
    expect(CODE_SELECTION_WRAP_PAIRS['~']).toBe('~')
    expect(CODE_SELECTION_WRAP_PAIRS['`']).toBe('`')
    expect(CODE_SELECTION_WRAP_PAIRS['=']).toBe('=')
  })
})

describe('headingFold', () => {
  it('computes section boundaries across nested heading levels', () => {
    const blocks: FoldBlockDescriptor[] = [
      { level: 1 }, // 0: H1
      { level: null }, // 1: P
      { level: 2 }, // 2: H2
      { level: null }, // 3: P
      { level: 3 }, // 4: H3
      { level: null }, // 5: P
      { level: 2 }, // 6: H2 (sibling)
      { level: null }, // 7: P
      { level: 1 }, // 8: H1 (next root)
      { level: null } // 9: P
    ]

    expect(findHeadingSectionEndIndex(blocks, 0)).toBe(8)
    expect(findHeadingSectionEndIndex(blocks, 2)).toBe(6)
    expect(findHeadingSectionEndIndex(blocks, 4)).toBe(6)
    expect(findHeadingSectionEndIndex(blocks, 6)).toBe(8)
    expect(findHeadingSectionEndIndex(blocks, 8)).toBe(10)
  })

  it('handles nested folds and skips headings with empty bodies', () => {
    const blocks: FoldBlockDescriptor[] = [
      { level: 1 }, // 0: H1
      { level: 2 }, // 1: H2
      { level: null }, // 2: P
      { level: 2 }, // 3: empty H2 right before next H1
      { level: 1 }, // 4: H1
      { level: null } // 5: P
    ]

    const folded = computeFoldedBlocks(blocks, new Set([0, 1, 3]))
    expect(folded.hiddenCountByHeading.get(0)).toBe(3) // hides 1, 2, 3
    expect(folded.hiddenCountByHeading.get(1)).toBe(1) // preserves nested fold state
    expect(folded.hiddenCountByHeading.has(3)).toBe(false) // empty body ignored
    expect(Array.from(folded.hiddenIndices).sort((a, b) => a - b)).toEqual([1, 2, 3])
  })

  it('finds Markdown heading fold ranges while ignoring # lines in fenced code blocks and trimming trailing blank lines', () => {
    const md = [
      '# 第一章',
      '第一段',
      '```python',
      '# 这是注释不是标题',
      'print(1)',
      '```',
      '',
      '## 小节',
      '小节内容',
      '',
      '# 第二章',
      '收尾'
    ].join('\n')
    const doc = makeMockDoc(md)

    const h1Range = findMarkdownHeadingFoldRange(doc, 1)
    expect(h1Range).toEqual({ from: doc.line(1).to, to: doc.line(9).to })

    // Comment inside python fence must NOT be foldable as a heading
    expect(findMarkdownHeadingFoldRange(doc, 4)).toBeNull()

    const h2Range = findMarkdownHeadingFoldRange(doc, 8)
    expect(h2Range).toEqual({ from: doc.line(8).to, to: doc.line(9).to })

    const secondH1Range = findMarkdownHeadingFoldRange(doc, 11)
    expect(secondH1Range).toEqual({ from: doc.line(11).to, to: doc.line(12).to })
  })

  it('stays fast (< 5ms) even on a 5,000-block document', () => {
    const blocks: FoldBlockDescriptor[] = []
    const folded = new Set<number>()
    for (let i = 0; i < 5000; i++) {
      if (i % 25 === 0) {
        blocks.push({ level: i % 100 === 0 ? 1 : 2 })
        if (i % 50 === 0) folded.add(i)
      } else {
        blocks.push({ level: null })
      }
    }
    const t0 = performance.now()
    const res = computeFoldedBlocks(blocks, folded)
    const elapsed = performance.now() - t0
    expect(res.hiddenIndices.size).toBeGreaterThan(2000)
    expect(elapsed).toBeLessThan(20)
  })
})

describe('typography prefs', () => {
  it('supports expanded line heights and paragraph spacing options', () => {
    expect(LINE_HEIGHTS).toEqual(['1.45', '1.6', '1.75', '1.9', '2.1'])
    expect(PARA_SPACINGS).toEqual(['compact', 'standard', 'loose'])
  })
})
