import { describe, expect, it } from 'vitest'
import {
  clearMarkdownPreviewCaches,
  renderMarkdownChunksWithToc
} from '../src/renderer/src/utils/markdown'

describe('Streaming Markdown chunked preview compiler', () => {
  it('splits streaming Markdown > 1,400 chars into multiple chunks while keeping short non-streaming docs single-chunk', () => {
    clearMarkdownPreviewCaches()
    const blocks = Array.from({ length: 30 }, (_, idx) => {
      return `### 段落 ${idx + 1}\n\n这是一段用于流式输出分段编译的性能测试文本，每段保持足够长度以便触发流式切分阈值（共第 ${idx + 1} 节：验证渐进式分块稳定命中）。\n`
    })
    const doc = blocks.join('\n')
    expect(doc.length).toBeGreaterThan(1_400)
    expect(doc.length).toBeLessThan(12_000)

    const nonStreaming = renderMarkdownChunksWithToc(doc, { streaming: false })
    expect(nonStreaming.chunks.length).toBe(1)

    const streaming1 = renderMarkdownChunksWithToc(doc, { streaming: true, cacheable: false })
    expect(streaming1.chunks.length).toBeGreaterThan(1)

    // Appending to the streaming tail preserves exact === string references for earlier chunks
    const appended = `${doc}\n### 尾巴新增段落\n\n正在流式吐出的最后一行正文内容。`
    const streaming2 = renderMarkdownChunksWithToc(appended, { streaming: true, cacheable: false })
    expect(streaming2.chunks.length).toBeGreaterThanOrEqual(streaming1.chunks.length)
    for (let i = 0; i < streaming1.chunks.length - 1; i++) {
      expect(streaming2.chunks[i].html).toBe(streaming1.chunks[i].html)
    }
    expect(streaming2.chunks[streaming2.chunks.length - 1].html).toContain('正在流式吐出的最后一行正文内容')
  })

  it('never splits inside open or multi-line ``` / ~~~ fences or $$ math blocks', () => {
    clearMarkdownPreviewCaches()
    const prefix = Array.from({ length: 8 }, (_, i) => `前导段落 ${i + 1}：${'内容'.repeat(40)}`).join('\n\n')
    const backtickBody = Array.from({ length: 40 }, (_, i) => `const line${i} = "${'x'.repeat(30)}"`).join('\n\n')
    const tildeBody = Array.from({ length: 40 }, (_, i) => `echo "step ${i} ${'y'.repeat(30)}"`).join('\n\n')
    const mathBody = Array.from({ length: 30 }, (_, i) => `x_{${i}} = \\sum_{k=1}^{n} a_k + ${'1'.repeat(20)}`).join('\n\n')

    const docWithClosedBlocks = [
      prefix,
      '```ts',
      backtickBody,
      '```',
      '',
      '~~~bash',
      tildeBody,
      '~~~',
      '',
      '$$',
      mathBody,
      '$$',
      '',
      '结尾普通段落'
    ].join('\n')

    const res = renderMarkdownChunksWithToc(docWithClosedBlocks, { streaming: true, cacheable: false })
    expect(res.chunks.length).toBeGreaterThan(1)
    // All 3 fenced blocks must appear unbroken inside single chunks
    const backtickChunk = res.chunks.find((c) => c.html.includes('line0') || c.html.includes('line39'))
    expect(backtickChunk?.html).toContain('line0')
    expect(backtickChunk?.html).toContain('line39')

    const tildeChunk = res.chunks.find((c) => c.html.includes('step 0') || c.html.includes('step 39'))
    expect(tildeChunk?.html).toContain('step 0')
    expect(tildeChunk?.html).toContain('step 39')

    const mathChunk = res.chunks.find((c) => c.html.includes('math-block'))
    expect(mathChunk?.html).toContain('x_{0}')
    expect(mathChunk?.html).toContain('x_{29}')

    // Unclosed tail ``` fence during mid-stream must remain unified
    const unclosedStream = `${prefix}\n\n\`\`\`python\n${Array.from({ length: 40 }, (_, i) => `print("item_${i}_${'z'.repeat(25)}")`).join('\n\n')}`
    const unclosedRes = renderMarkdownChunksWithToc(unclosedStream, { streaming: true, cacheable: false })
    const codeChunk = unclosedRes.chunks.find((c) => c.html.includes('item_0_'))
    expect(codeChunk?.html).toContain('item_39_')
  })

  it('sanitizes XSS vectors in streaming mode', () => {
    clearMarkdownPreviewCaches()
    const payload = [
      Array.from({ length: 10 }, (_, i) => `安全内容行 ${i}：${'测试'.repeat(35)}`).join('\n\n'),
      '<script>alert(1)</script>',
      '<img src="https://example.com/a.png" onerror="alert(2)">'
    ].join('\n\n')

    const res = renderMarkdownChunksWithToc(payload, { streaming: true, cacheable: false })
    const joined = res.chunks.map((c) => c.html).join('\n')
    expect(joined).not.toContain('<script')
    expect(joined).not.toContain('onerror=')
  })
})
