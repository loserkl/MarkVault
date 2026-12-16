import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildSafeFencedCodeBlock,
  exceedsRichTableLimit,
  extractPlainTsvFromHtml,
  formatJsonLexical,
  formatLargePasteSummary,
  hasLineLongerThan,
  inspectJsonPaste,
  inspectMarkdownTablePaste,
  inspectRawHtmlTableSize,
  peekOversizedTabularPaste,
  processLargePasteAsync,
  RICH_TABLE_MAX_CELLS,
  RICH_TABLE_MAX_COLS,
  RICH_TABLE_MAX_ROWS,
  shouldFastPastePlainAsCodeBlock,
  shouldShowPasteProgress,
  type LargePasteProgress
} from '../src/renderer/src/utils/largePasteGuard'
import { computeCodeHighlightSpans } from '../src/renderer/src/components/editor/codeHighlightPlugin'
import { extractSummaryAndWordCount } from '../src/main/core/pathUtils'
import { detectTabularPaste } from '../src/renderer/src/utils/smartTablePaste'
import {
  LocalRecoveryDraftStore,
  MAX_LOCAL_DRAFT_CHARS,
  type StorageLike
} from '../src/renderer/src/utils/autosaveDraftStore'
import { renderMarkdownChunksWithToc, renderMarkdownWithToc } from '../src/renderer/src/utils/markdown'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { computeVersionDiff } from '../src/shared/versionDiff'
import { computeAiInlineDiff, computeAiSideBySideDiff } from '../src/shared/aiTextDiff'
import { findMarkdownHeadingFoldRange } from '../src/renderer/src/utils/headingFold'
import { applyBatchedFindReplaceAll } from '../src/renderer/src/components/editor/findReplaceBatch'
import { VaultDatabase } from '../src/main/core/database'
import { chunkMarkdownNote } from '../src/main/ai/aiIndex/chunker'
import { parseCsvTsvTextFast } from '../src/main/core/converter'
import { markdownToTiptapHtml } from '../src/renderer/src/components/editor/markdownBridge'
import { extractFencedCodeAtSourceLine } from '../src/renderer/src/utils/markdownLight'
import { extractPreviewColumnsFast, parseDelimited, rowsToData } from '../src/renderer/src/utils/workbenchData'

function buildTsvRows(rowCount: number, colCount: number): string {
  const header = Array.from({ length: colCount }, (_, c) => `col_${c + 1}`).join('\t')
  const lines = new Array<string>(rowCount)
  lines[0] = header
  for (let r = 1; r < rowCount; r++) {
    const cells = new Array<string>(colCount)
    cells[0] = String(100000 + r)
    for (let c = 1; c < colCount; c++) {
      cells[c] = c === 1 ? `用户_${r}` : `val_${r}_${c}`
    }
    lines[r] = cells.join('\t')
  }
  return lines.join('\n')
}

function buildHtmlTable(rowCount: number, colCount: number, pretty = false): string {
  const rows = new Array<string>(rowCount)
  for (let r = 0; r < rowCount; r++) {
    const tag = r === 0 ? 'th' : 'td'
    const cells = new Array<string>(colCount)
    for (let c = 0; c < colCount; c++) {
      const val = r === 0 ? `col_${c + 1}` : c === 1 ? `A &amp; B &lt;${r}&gt;` : `v_${r}_${c}`
      cells[c] = `<${tag}>${val}</${tag}>`
    }
    rows[r] = pretty
      ? `  <tr>\n    ${cells.join('\n    ')}\n  </tr>`
      : `<tr>${cells.join('')}</tr>`
  }
  return `<html><head><style>td{color:red;}</style></head><body><table>${
    pretty ? `\n${rows.join('\n')}\n` : rows.join('')
  }</table></body></html>`
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>()
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
    removeItem: (key) => {
      store.delete(key)
    }
  }
}

describe('largePasteGuard: O(1) pre-checks & thresholds', () => {
  it('flags oversized 10,000-row HTML table via earlyExit without misflagging multi-small-table docs', () => {
    const hugeHtml = buildHtmlTable(10_000, 10)
    const t0 = performance.now()
    const hugeRes = inspectRawHtmlTableSize(hugeHtml)
    const elapsed = performance.now() - t0
    expect(hugeRes.hasTable).toBe(true)
    expect(hugeRes.exceedsRichLimit).toBe(true)
    expect(hugeRes.partial).toBe(true)
    expect(elapsed).toBeLessThan(20)

    // 5 small tables (10x4 each = 200 total cells) should remain normal rich tables
    const smallTable = buildHtmlTable(10, 4)
    const multiSmall = `${smallTable}<p>间隔段落</p>${smallTable}<p>间隔段落</p>${smallTable}`
    const multiRes = inspectRawHtmlTableSize(multiSmall)
    expect(multiRes.hasTable).toBe(true)
    expect(multiRes.exceedsRichLimit).toBe(false)
  })

  it('detects oversized 10,000-row Markdown pipe table quickly and allows normal small tables', () => {
    const smallMd = [
      '| id | name | status |',
      '| --- | --- | --- |',
      ...Array.from({ length: 20 }, (_, i) => `| ${i + 1} | item_${i + 1} | ok |`)
    ].join('\n')
    expect(inspectMarkdownTablePaste(smallMd).exceedsRichLimit).toBe(false)

    const hugeMd = [
      '| id | name | email | role |',
      '| --- | --- | --- | --- |',
      ...Array.from({ length: 10_000 }, (_, i) => `| ${i + 1} | u_${i} | u${i}@test.com | dev |`)
    ].join('\n')
    const t0 = performance.now()
    const res = inspectMarkdownTablePaste(hugeMd)
    const elapsed = performance.now() - t0
    expect(res.hasTable).toBe(true)
    expect(res.exceedsRichLimit).toBe(true)
    expect(elapsed).toBeLessThan(20)
  })

  it('peeks oversized TSV (950 & 10,000 rows) in O(1) while leaving normal TSV alone', () => {
    const smallTsv = buildTsvRows(30, 5)
    expect(peekOversizedTabularPaste(smallTsv)).toBeNull()

    const db950 = buildTsvRows(950, 12)
    const peek950 = peekOversizedTabularPaste(db950)
    expect(peek950?.oversized).toBe(true)
    expect(peek950?.cols).toBe(12)

    const db10k = buildTsvRows(10_000, 15)
    const t0 = performance.now()
    const peek10k = peekOversizedTabularPaste(db10k)
    const elapsed = performance.now() - t0
    expect(peek10k?.oversized).toBe(true)
    expect(peek10k?.cols).toBe(15)
    expect(elapsed).toBeLessThan(15)
  })

  it('routes 950-row & 10,000-row single-column DB IDs to fastPaste while preserving Markdown articles', () => {
    const ids950 = Array.from({ length: 950 }, (_, i) => `ORD-2026-${100000 + i}`).join('\n')
    const d1 = shouldFastPastePlainAsCodeBlock(ids950)
    expect(d1.fastPaste).toBe(true)
    expect(d1.reason).toBe('large-text')

    const ids10k = Array.from({ length: 10_000 }, (_, i) => `ORD-2026-${100000 + i}`).join('\n')
    expect(shouldFastPastePlainAsCodeBlock(ids10k).fastPaste).toBe(true)

    const longArticle = Array.from(
      { length: 20 },
      (_, i) =>
        `## 第 ${i + 1} 章：系统设计\n\n这是第 ${i + 1} 章的正文说明段落，包含 **加粗** 和 \`代码\`。\n\n- 要点 A\n- 要点 B\n- 要点 C\n\n`
    ).join('\n')
    expect(shouldFastPastePlainAsCodeBlock(longArticle).fastPaste).toBe(false)
  })

  it('shows progress HUD for 900+ / 10,000+ rows and skips it for small pastes', () => {
    expect(shouldShowPasteProgress({ text: 'hello\nworld' })).toBe(false)
    expect(shouldShowPasteProgress({ text: buildTsvRows(100, 4) })).toBe(false)
    expect(shouldShowPasteProgress({ text: buildTsvRows(950, 10) })).toBe(true)
    expect(shouldShowPasteProgress({ text: buildTsvRows(10_000, 15) })).toBe(true)
    expect(shouldShowPasteProgress({ html: '<table>' + '<tr><td>x</td></tr>'.repeat(15_000) + '</table>' })).toBe(true)
  })

  it('detectTabularPaste never returns null for 10,000-row (> 5,000 rows) TSV', () => {
    const hugeTsv = buildTsvRows(10_000, 10)
    const detected = detectTabularPaste(hugeTsv)
    expect(detected).not.toBeNull()
    expect(detected?.oversized).toBe(true)
    expect(detected?.rows).toBe(10_000)
  })

  it('exceedsRichTableLimit matches exact thresholds', () => {
    expect(exceedsRichTableLimit(RICH_TABLE_MAX_ROWS, 5)).toBe(false)
    expect(exceedsRichTableLimit(RICH_TABLE_MAX_ROWS + 1, 5)).toBe(true)
    expect(exceedsRichTableLimit(10, RICH_TABLE_MAX_COLS + 1)).toBe(true)
    expect(exceedsRichTableLimit(100, 20, RICH_TABLE_MAX_CELLS + 1)).toBe(true)
  })
})

describe('largePasteGuard: async chunked 10,000-row processor & progress', () => {
  it('processes 10,000-row x 15-col TSV losslessly with monotonic progress updates', async () => {
    const tsv = buildTsvRows(10_000, 15).replace(/\n/g, '\r\n') + '\r\n'
    const updates: LargePasteProgress[] = []

    const res = await processLargePasteAsync({
      text: tsv,
      reason: 'large-table',
      onProgress: (p) => updates.push(p)
    })

    expect(res.cancelled).toBe(false)
    expect(res.rows).toBe(10_000)
    expect(res.cols).toBe(15)
    expect(res.normalizedText.includes('\r')).toBe(false)
    const lines = res.normalizedText.split('\n')
    expect(lines.length).toBe(10_000)
    expect(lines[0]).toContain('col_1\tcol_2')
    expect(lines[9_999]).toContain('109999\t用户_9999')

    expect(updates.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < updates.length; i++) {
      expect(updates[i].percent).toBeGreaterThanOrEqual(updates[i - 1].percent)
    }
    expect(updates[updates.length - 1].phase).toBe('inserting')
    expect(updates[updates.length - 1].processedRows).toBe(10_000)

    const fenced = buildSafeFencedCodeBlock(res.normalizedText, 'text', {
      knownMaxBackticks: res.maxBackticks,
      alreadyNormalized: true
    })
    expect(fenced.startsWith('```text\n')).toBe(true)
    expect(fenced.endsWith('\n```')).toBe(true)
    expect(formatLargePasteSummary(res.rows, res.cols, 'large-table')).toContain('10,000 行 × 15 列')
  })

  it('extracts 10,000-row HTML-only table cleanly across chunks with entity decoding', async () => {
    const html = buildHtmlTable(10_000, 6, true)
    const updates: LargePasteProgress[] = []

    const res = await processLargePasteAsync({
      text: '',
      html,
      reason: 'large-table',
      onProgress: (p) => updates.push(p)
    })

    expect(res.cancelled).toBe(false)
    expect(res.rows).toBe(10_000)
    expect(res.cols).toBe(6)
    const lines = res.normalizedText.split('\n')
    expect(lines.length).toBe(10_000)
    expect(lines[0]).toBe('col_1\tcol_2\tcol_3\tcol_4\tcol_5\tcol_6')
    expect(lines[1]).toBe('v_1_0\tA & B <1>\tv_1_2\tv_1_3\tv_1_4\tv_1_5')
    expect(lines[9_999]).toBe('v_9999_0\tA & B <9999>\tv_9999_2\tv_9999_3\tv_9999_4\tv_9999_5')
    expect(updates.length).toBeGreaterThanOrEqual(4)
  })

  it('extractPlainTsvFromHtml handles pretty-printed HTML without stray leading spaces', () => {
    const html = buildHtmlTable(3, 3, true)
    expect(extractPlainTsvFromHtml(html)).toBe(
      'col_1\tcol_2\tcol_3\nv_1_0\tA & B <1>\tv_1_2\nv_2_0\tA & B <2>\tv_2_2'
    )
  })

  it('computes safe backtick fence length when pasted cells contain triple backticks', async () => {
    const rows = Array.from({ length: 500 }, (_, i) =>
      i === 250 ? '250\t```sql\tSELECT 1' : `${i}\trow_${i}\tok`
    ).join('\n')
    const res = await processLargePasteAsync({ text: rows, reason: 'large-table' })
    expect(res.maxBackticks).toBe(3)
    const fenced = buildSafeFencedCodeBlock(res.normalizedText, 'text', {
      knownMaxBackticks: res.maxBackticks,
      alreadyNormalized: true
    })
    expect(fenced.startsWith('````text\n')).toBe(true)
    expect(fenced.endsWith('\n````')).toBe(true)
  })

  it('supports AbortSignal cancellation cleanly mid-flight', async () => {
    const hugeTsv = buildTsvRows(10_000, 12)
    const controller = new AbortController()
    let progressCalls = 0
    const res = await processLargePasteAsync({
      text: hugeTsv,
      reason: 'large-table',
      signal: controller.signal,
      onProgress: () => {
        progressCalls++
        if (progressCalls >= 2) controller.abort()
      }
    })
    expect(res.cancelled).toBe(true)
    expect(res.normalizedText).toBe('')
  })
})

describe('large note persistence & preview safeguards', () => {
  it('LocalRecoveryDraftStore skips huge >512KB notes from synchronous localStorage', () => {
    const storage = createMemoryStorage()
    const store = new LocalRecoveryDraftStore(storage)

    store.save({
      noteId: 'n-big',
      title: 'Initial',
      contentMd: 'small draft',
      baseRevision: 1,
      editSeq: 1,
      savedAt: 100
    })
    expect(store.get('n-big')?.contentMd).toBe('small draft')

    const hugeMd = 'x'.repeat(MAX_LOCAL_DRAFT_CHARS + 100)
    store.save({
      noteId: 'n-big',
      title: 'Huge 10k rows',
      contentMd: hugeMd,
      baseRevision: 1,
      editSeq: 2,
      savedAt: 200
    })
    // Stale small entry removed and huge note not written into synchronous localStorage
    expect(store.get('n-big')).toBeNull()
  })

  it('renders 10,000-row fenced code block in preview without attribute bloat or highlight stall', () => {
    const tsv = buildTsvRows(10_000, 10)
    const md = `# DB Export\n\n\`\`\`sql\n${tsv}\n\`\`\`\n`
    const t0 = performance.now()
    const rendered = renderMarkdownWithToc(md)
    const elapsed = performance.now() - t0

    expect(rendered.html).toContain('code-card code-card-large')
    expect(rendered.html).toContain('10,000 行')
    expect(rendered.html).toContain('class="code-copy-btn"')
    expect(rendered.html).not.toContain('data-copy-code="col_1')
    expect(rendered.html).toContain('109999\t用户_9999')
    expect(elapsed).toBeLessThan(400)
  })
})

describe('JSON paste freeze protection & 100k-char optimizations', () => {
  const buildMinifiedJson = (count: number) =>
    JSON.stringify({
      code: 200,
      message: 'success',
      emptyObj: {},
      emptyArr: [],
      data: Array.from({ length: count }, (_, i) => ({
        id: 10000 + i,
        user_name: `用户_${i}`,
        email: `user_${i}@example.com`,
        url: `https://api.example.com/v1/items/${i}`,
        note: `quoted "hello" \\ path_${i}`
      }))
    })

  it('inspectJsonPaste detects minified & pretty JSON in O(1) without misclassifying JS/WikiLink/short prose', () => {
    const mini40k = buildMinifiedJson(250)
    const t0 = performance.now()
    const res = inspectJsonPaste(mini40k)
    expect(performance.now() - t0).toBeLessThan(10)
    expect(res).toEqual({ isJson: true, needsFormat: true, length: mini40k.length })

    const pretty50k = JSON.stringify(JSON.parse(buildMinifiedJson(150)), null, 2)
    const prettyRes = inspectJsonPaste(pretty50k)
    expect(prettyRes?.isJson).toBe(true)
    expect(prettyRes?.needsFormat).toBe(false)

    // Must NOT misclassify JS blocks, WikiLinks, or short inline snippets
    expect(inspectJsonPaste('{"id": 1}')).toBeNull()
    expect(inspectJsonPaste('[[这是一篇很长的双链笔记标题名称用来测试不会误判为JSON数组'.repeat(4) + ']]')).toBeNull()
    expect(inspectJsonPaste('{\n  const x = 1;\n  const y = "a: b";\n  return x + y;\n}'.repeat(5))).toBeNull()
  })

  it('formatJsonLexical & processLargePasteAsync preserve 64-bit Snowflake IDs and stream 200KB+ JSON with progress', async () => {
    const rawWithBigInt =
      '{"orderId":1849302948573920192,"empty":{},"list":[],"items":[{"name":"a\\"b","ok":true,"n":null}]}'
    const formatted = formatJsonLexical(rawWithBigInt)
    expect(formatted).toContain('"orderId": 1849302948573920192')
    expect(formatted).toContain('"empty": {}')
    expect(formatted).toContain('"list": []')
    expect(formatted).toContain('"name": "a\\"b"')

    const mini200k = buildMinifiedJson(1200)
    expect(mini200k.length).toBeGreaterThan(150_000)
    expect(shouldShowPasteProgress({ text: mini200k, formatJson: true })).toBe(true)

    const updates: LargePasteProgress[] = []
    const res = await processLargePasteAsync({
      text: mini200k,
      reason: 'large-json',
      formatJson: true,
      onProgress: (p) => updates.push(p)
    })

    expect(res.cancelled).toBe(false)
    expect(res.rows).toBeGreaterThan(5_000)
    expect(hasLineLongerThan(res.normalizedText, 600)).toBe(false)
    expect(JSON.parse(res.normalizedText)).toEqual(JSON.parse(mini200k))
    expect(updates.length).toBeGreaterThanOrEqual(3)
    expect(formatLargePasteSummary(res.rows, 1, 'large-json', true)).toContain('自动换行格式化并粘贴 JSON')
  })

  it('blocks syntax highlight span explosion on minified & dense JSON while keeping normal code highlighted', () => {
    const mini20k = buildMinifiedJson(120)
    expect(computeCodeHighlightSpans(mini20k, 'json')).toEqual([])

    // Dense ~21KB pretty JSON (< 24KB char cap) still produces > 2,000 tokens -> blocked by MAX_HIGHLIGHT_SPANS
    const densePretty = JSON.stringify(JSON.parse(buildMinifiedJson(110)), null, 2)
    expect(densePretty.length).toBeLessThan(24_000)
    expect(computeCodeHighlightSpans(densePretty, 'json')).toEqual([])

    // Small JSON & normal code still highlight cleanly
    const smallJson = '{\n  "code": 200,\n  "message": "ok"\n}'
    expect(computeCodeHighlightSpans(smallJson, 'json').length).toBeGreaterThan(0)
    expect(computeCodeHighlightSpans('const x = 42\nreturn x', 'ts').length).toBeGreaterThan(0)
  })

  it('extractSummaryAndWordCount stays exact and fast on 100,000-char CJK+English documents', () => {
    const para =
      '这是一段十万字长文档性能测试段落，包含 **加粗**、`code`、以及 English words 123 和 [链接](https://example.com)。'
    const doc100k = Array.from({ length: 1_400 }, (_, i) =>
      i % 35 === 0 ? `## 第 ${i / 35 + 1} 章` : `${para}`
    ).join('\n\n')
    expect(doc100k.length).toBeGreaterThan(100_000)

    const t0 = performance.now()
    const res = extractSummaryAndWordCount(doc100k)
    const elapsed = performance.now() - t0
    expect(res.wordCount).toBeGreaterThan(40_000)
    expect(res.summary.length).toBe(180)
    expect(res.summary).not.toContain('##')
    expect(elapsed).toBeLessThan(30)
  })
})

describe('bulk-data safeguards across diff, preview chunks, and folding', () => {
  it('computeVersionDiff & computeAiSideBySideDiff handle completely different 10,000-line docs without Myers stall', () => {
    const oldLines = Array.from({ length: 10_000 }, (_, i) => `old_line_${i}_payload_data`).join('\n')
    const newLines = Array.from({ length: 10_000 }, (_, i) => `new_line_${i}_changed_item`).join('\n')

    const t0 = performance.now()
    const vDiff = computeVersionDiff(oldLines, newLines)
    const vElapsed = performance.now() - t0
    expect(vDiff.hasChanges).toBe(true)
    expect(vDiff.removedLines).toBe(10_000)
    expect(vDiff.addedLines).toBe(10_000)
    expect(vElapsed).toBeLessThan(250)

    const t1 = performance.now()
    const sideRows = computeAiSideBySideDiff(oldLines, newLines)
    const sElapsed = performance.now() - t1
    expect(sideRows.length).toBe(10_000)
    expect(sElapsed).toBeLessThan(250)
  })

  it('computeAiInlineDiff switches to bounded line diff on 100k-char documents without freezing', () => {
    const base = Array.from({ length: 1_500 }, (_, i) => `第${i}段：这是一段用于 AI 对比性能验证的中文正文内容。`).join('\n')
    const edited = base.replace('第750段：这是一段', '第750段：这是修改后的一段')
    expect(base.length).toBeGreaterThan(40_000)

    const t0 = performance.now()
    const diff = computeAiInlineDiff(base, edited)
    const elapsed = performance.now() - t0
    expect(diff.hasChanges).toBe(true)
    expect(diff.addedChars).toBeGreaterThan(0)
    expect(diff.removedChars).toBeGreaterThan(0)
    expect(elapsed).toBeLessThan(150)
  })

  it('renderMarkdownChunksWithToc splits 100k-char headingless prose into cached chunks for fast incremental edits', () => {
    const para =
      '这是一段没有任何标题标记的纯正文长文档段落，用于验证无标题十万字笔记在分屏与阅读模式下的增量分块缓存性能。'
    const doc100k = Array.from({ length: 2_000 }, (_, i) => `${para}（${i + 1}）`).join('\n\n')
    expect(doc100k.length).toBeGreaterThan(100_000)

    const cold = renderMarkdownChunksWithToc(doc100k)
    expect(cold.chunks.length).toBeGreaterThan(10)

    const edited = doc100k.replace('（1000）', '（1000-已改）')
    const t0 = performance.now()
    const warm = renderMarkdownChunksWithToc(edited)
    const elapsed = performance.now() - t0
    expect(warm.chunks.length).toBe(cold.chunks.length)
    expect(elapsed).toBeLessThan(120)
  })

  it('findMarkdownHeadingFoldRange indexes 10,000-line docs via WeakMap and ignores fenced # comments', () => {
    const lines: string[] = []
    const headingLines: number[] = []
    for (let s = 0; s < 50; s++) {
      headingLines.push(lines.length + 1)
      lines.push(`## Section ${s + 1}`)
      lines.push('```bash')
      lines.push('# comment inside code fence should not terminate section')
      lines.push('```')
      for (let k = 0; k < 196; k++) lines.push(`body line ${s}-${k}`)
    }
    const lineOffsets: number[] = []
    let off = 0
    for (const l of lines) {
      lineOffsets.push(off)
      off += l.length + 1
    }
    const doc = {
      lines: lines.length,
      line(n: number) {
        const text = lines[n - 1]
        const from = lineOffsets[n - 1]
        return { number: n, from, to: from + text.length, text }
      },
      lineAt(pos: number) {
        let lo = 0
        let hi = lineOffsets.length - 1
        while (lo < hi) {
          const mid = (lo + hi + 1) >>> 1
          if (lineOffsets[mid] <= pos) lo = mid
          else hi = mid - 1
        }
        return this.line(lo + 1)
      }
    }

    const t0 = performance.now()
    for (const hLine of headingLines) {
      const range = findMarkdownHeadingFoldRange(doc, hLine)
      expect(range).not.toBeNull()
    }
    // Line 3 is `# comment` inside fenced bash block -> must NOT be foldable
    expect(findMarkdownHeadingFoldRange(doc, 3)).toBeNull()
    expect(performance.now() - t0).toBeLessThan(100)
  })

  it('applyBatchedFindReplaceAll preserves full prefix/suffix when >200 matches start at textOffset > 0 and handles cross-mark spans', () => {
    const schema = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'inline*' },
        codeBlock: { group: 'block', content: 'text*', code: true, marks: '' },
        text: { group: 'inline' }
      },
      marks: {
        strong: {}
      }
    })

    // 1) Huge single text node inside codeBlock where first match is NOT at offset 0 (textOffset > 0)
    const rawCode = 'HEADER_PREFIX_KEEP ' + Array.from({ length: 350 }, (_, i) => `row_${i}:foo`).join('\n') + ' TAIL_KEEP'
    const codeDoc = schema.node('doc', null, [
      schema.node('codeBlock', null, [schema.text(rawCode)])
    ])
    const codeState = EditorState.create({ doc: codeDoc, schema })
    const codeMatches: Array<{ from: number; to: number }> = []
    codeDoc.descendants((node, pos) => {
      if (!node.isText || !node.text) return true
      let idx = node.text.indexOf('foo')
      while (idx !== -1) {
        codeMatches.push({ from: pos + idx, to: pos + idx + 3 })
        idx = node.text.indexOf('foo', idx + 3)
      }
      return true
    })
    expect(codeMatches.length).toBe(350)

    const codeTr = codeState.tr
    applyBatchedFindReplaceAll(codeTr, codeState.doc, schema, codeMatches, 'BAR_REPLACED')
    expect(codeTr.steps.length).toBe(1)
    expect(codeTr.doc.textContent).toBe(rawCode.replaceAll('foo', 'BAR_REPLACED'))

    // 2) Mixed formatted text with >200 matches including a cross-mark match spanning two adjacent text nodes
    const bold = schema.marks.strong.create()
    const paraDoc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('start ' + 'foo '.repeat(210) + 'fo', [bold]),
        schema.text('o end ' + 'foo '.repeat(15))
      ])
    ])
    const paraState = EditorState.create({ doc: paraDoc, schema })
    const paraMatches: Array<{ from: number; to: number }> = []
    // Collect matches across full paragraph text (including the cross-mark "fo"+"o")
    const paraText = paraDoc.child(0).textContent
    let pIdx = paraText.indexOf('foo')
    while (pIdx !== -1) {
      paraMatches.push({ from: 1 + pIdx, to: 1 + pIdx + 3 })
      pIdx = paraText.indexOf('foo', pIdx + 3)
    }
    expect(paraMatches.length).toBe(226)
    const paraTr = paraState.tr
    applyBatchedFindReplaceAll(paraTr, paraState.doc, schema, paraMatches, 'baz')
    expect(paraTr.doc.textContent).toBe(paraText.replaceAll('foo', 'baz'))
  })

  it('computeAiInlineDiff and computeVersionDiff fallback remain lossless without phantom trailing newlines', () => {
    const oldText = Array.from({ length: 2_500 }, (_, i) => `old_${i}`).join('\n')
    const newText = Array.from({ length: 2_500 }, (_, i) => `new_${i}`).join('\n')
    const inline = computeAiInlineDiff(oldText, newText)
    const rebuiltOld = inline.segments
      .filter((s) => s.kind !== 'added')
      .map((s) => s.text)
      .join('')
    const rebuiltNew = inline.segments
      .filter((s) => s.kind !== 'removed')
      .map((s) => s.text)
      .join('')
    expect(rebuiltOld).toBe(oldText)
    expect(rebuiltNew).toBe(newText)

    const withTrailingNlOld = `${oldText}\n`
    const withTrailingNlNew = `${newText}\n`
    const vDiff = computeVersionDiff(withTrailingNlOld, withTrailingNlNew)
    expect(vDiff.removedLines).toBe(2_500)
    expect(vDiff.addedLines).toBe(2_500)
  })
})

describe('100,000+ rows & multi-MB large-file optimizations', () => {
  it('VaultDatabase caps FTS5 trigram indexing for mega notes while keeping tail full-text search 100% lossless', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-mega-fts-'))
    const db = new VaultDatabase(dir)
    try {
      const filler = Array.from({ length: 12_000 }, (_, i) => `row_${i}\t订单编号_${100000 + i}\t华东区测试记录`).join('\n')
      const megaBody = `# 超大报表\n\n\`\`\`text\n${filler}\nFINAL_TAIL_NEEDLE_99999\n\`\`\`\n`
      expect(megaBody.length).toBeGreaterThan(280_000)

      const t0 = performance.now()
      const created = db.createNote({ title: '十万级大表', contentMd: megaBody })
      const createMs = performance.now() - t0
      expect(createMs).toBeLessThan(600)

      const searchHits = db.searchNotes('FINAL_TAIL_NEEDLE_99999')
      expect(searchHits.map((r) => r.note.id)).toContain(created.id)
      const listHits = db.listNotes({ search: 'FINAL_TAIL_NEEDLE_99999' })
      expect(listHits.map((n) => n.id)).toContain(created.id)
    } finally {
      db.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('chunkMarkdownNote bounds 100,000-row mega code blocks quickly without multi-MB chunk bloat', () => {
    const hugeLines = Array.from({ length: 100_000 }, (_, i) => `${i}\tuser_${i}\t2026-12-17\tok`).join('\n')
    const md = `# 报表说明\n\n这里是核心业务摘要。\n\n\`\`\`text\n${hugeLines}\n\`\`\`\n`
    const t0 = performance.now()
    const chunks = chunkMarkdownNote('mega-note', '大表笔记', md)
    const elapsed = performance.now() - t0

    expect(chunks.length).toBeGreaterThan(0)
    expect(chunks.length).toBeLessThanOrEqual(120)
    expect(Math.max(...chunks.map((c) => c.text.length))).toBeLessThanOrEqual(4_200)
    expect(elapsed).toBeLessThan(150)
  })

  it('parseCsvTsvTextFast parses 100,000-row CSV with quotes quickly and accurately', async () => {
    const lines = new Array<string>(100_001)
    lines[0] = 'id,name,note'
    for (let i = 1; i <= 100_000; i++) {
      lines[i] = i % 1000 === 0 ? `${i},"用户,${i}","带""引号""说明"` : `${i},user_${i},ok`
    }
    const csv = lines.join('\n')

    const t0 = performance.now()
    const res = await parseCsvTsvTextFast(csv, ',', 100_000)
    const elapsed = performance.now() - t0

    expect(res.rows.length).toBe(100_000)
    expect(res.truncated).toBe(true)
    expect(res.rows[0]).toEqual(['id', 'name', 'note'])
    expect(res.rows[1000]).toEqual(['1000', '用户,1000', '带"引号"说明'])
    expect(elapsed).toBeLessThan(600)
  })

  it('previews 100,000-row fenced code block via head+tail truncation while preserving lossless full copy and fast Tiptap HTML bridge', () => {
    const rows = Array.from({ length: 100_000 }, (_, i) => `row_${i + 1}\tval_${i + 1}`).join('\n')
    const md = `# 10万行数据\n\n\`\`\`text\n${rows}\n\`\`\`\n`

    const t0 = performance.now()
    const preview = renderMarkdownWithToc(md)
    const previewMs = performance.now() - t0
    expect(preview.html).toContain('code-card-truncated')
    expect(preview.html).toContain('100,000 行')
    expect(preview.html).toContain('row_1\tval_1')
    expect(preview.html).toContain('row_100000\tval_100000')
    expect(preview.html.length).toBeLessThan(500_000)
    expect(previewMs).toBeLessThan(400)

    // Full lossless extraction by data-source-line (line 2 is ```text)
    const extracted = extractFencedCodeAtSourceLine(md, 2)
    expect(extracted).toBe(`${rows}\n`)

    // markdownToTiptapHtml bypasses sanitize-html on huge code blocks while still sanitizing surrounding XSS
    const md50k = `# Safe\n\n<script>alert(1)</script>\n\n\`\`\`text\n${Array.from({ length: 50_000 }, (_, i) => `r_${i}`).join('\n')}\n\`\`\`\n`
    const t1 = performance.now()
    const tiptapHtml = markdownToTiptapHtml(md50k)
    const bridgeMs = performance.now() - t1
    expect(tiptapHtml).not.toContain('<script>')
    expect(tiptapHtml).toContain('r_0')
    expect(tiptapHtml).toContain('r_49999')
    expect(bridgeMs).toBeLessThan(400)
  })

  it('workbenchData parses 100,000-row CSV and previews columns in O(1)', () => {
    const lines = new Array<string>(100_001)
    lines[0] = 'order_id,customer,amount,status'
    for (let i = 1; i <= 100_000; i++) {
      lines[i] = `ORD${i},客户${i},${(i * 1.5).toFixed(2)},paid`
    }
    const csv = lines.join('\n')

    const tCol = performance.now()
    const cols = extractPreviewColumnsFast(csv, 'csv')
    expect(cols).toEqual(['order_id', 'customer', 'amount', 'status'])
    expect(performance.now() - tCol).toBeLessThan(15)

    const tParse = performance.now()
    const parsedRows = parseDelimited(csv, ',')
    const records = rowsToData(parsedRows)
    const parseMs = performance.now() - tParse
    expect(records.length).toBe(100_000)
    expect(records[99_999].order_id).toBe('ORD100000')
    expect(parseMs).toBeLessThan(1_500)
  })
})
