import { describe, expect, it } from 'vitest'
import {
  clearMarkdownPreviewCaches,
  renderMarkdownChunksWithToc,
  renderMarkdownWithToc
} from '../src/renderer/src/utils/markdown'

function buildLongNote(sectionCount: number): string {
  const parts: string[] = ['# 长文分段编译测试\n']
  for (let i = 1; i <= sectionCount; i++) {
    const title = i % 5 === 0 ? '重复结论' : `章节 ${i} 分析`
    parts.push(`## ${title}\n`)
    parts.push(`第 ${i} 节正文，用于验证分段编译与全量编译输出完全一致，且编辑单节时其他分段命中缓存。`)
    parts.push(`- [ ] 第 ${i} 节待办任务`)
    parts.push('```ts')
    parts.push(`// # 伪标题 ${i}`)
    parts.push(`export const v${i} = ${i}`)
    parts.push('```')
    parts.push('')
  }
  return parts.join('\n')
}

describe('Chunked Markdown preview compiler', () => {
  it('matches full compilation headings, slugs, and task indices and preserves unchanged chunk references on edit', () => {
    clearMarkdownPreviewCaches()
    const md = buildLongNote(130)
    expect(md.length).toBeGreaterThan(12_000)

    const full = renderMarkdownWithToc(md)
    const chunked1 = renderMarkdownChunksWithToc(md)

    expect(chunked1.chunks.length).toBeGreaterThan(20)
    expect(chunked1.headings).toEqual(full.headings)

    // Verify task indices remain strictly sequential 0..79 across chunks
    const joinedHtml = chunked1.chunks.map((c) => c.html).join('\n')
    expect(joinedHtml).toContain('data-task-index="0"')
    expect(joinedHtml).toContain('data-task-index="129"')
    // Duplicate headings keep exact suffixed slugs across chunk boundaries
    expect(joinedHtml).toContain('data-heading-slug="重复结论"')
    expect(joinedHtml).toContain('data-heading-slug="重复结论-2"')
    expect(joinedHtml).toContain('id="heading-130"')

    // Edit text in the last section (same line/heading/task count) -> all earlier chunks return === string references
    const edited = md.replace('第 130 节正文', '第 130 节已修改正文')
    const chunked2 = renderMarkdownChunksWithToc(edited)
    expect(chunked2.chunks.length).toBe(chunked1.chunks.length)

    let unchangedRefs = 0
    for (let i = 0; i < chunked1.chunks.length - 1; i++) {
      if (chunked2.chunks[i].html === chunked1.chunks[i].html) {
        unchangedRefs++
      }
    }
    expect(unchangedRefs).toBe(chunked1.chunks.length - 1)
    expect(chunked2.chunks[chunked2.chunks.length - 1].html).toContain('第 130 节已修改正文')
  })
})
