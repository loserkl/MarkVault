import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileAutoNoteLinkMatcher, linkifyAutoNoteTitlesInHtml } from '../src/shared/autoNoteLinks'

describe('autoNoteLinks (implicit title matching & click-through HTML linkification)', () => {
  it('matches note titles longest-first, respects ASCII word boundaries, and excludes self/untitled/short titles', () => {
    const matcher = compileAutoNoteLinkMatcher(
      ['SCM', 'SCM生产库', 'Git', 'A', '无标题笔记', '当前笔记'],
      '当前笔记'
    )

    expect(matcher.count).toBe(3)

    const hits = matcher.findMatches('今天把 SCM生产库 用Git同步 到本地，但 digital 和当前笔记和 [[SCM]] 不应重复触发。')
    expect(hits.map((h) => h.title)).toEqual(['SCM生产库', 'Git'])
    expect(hits[0]).toMatchObject({ title: 'SCM生产库' })
    expect(hits[1]).toMatchObject({ title: 'Git' })

    // URLs containing note titles must not be broken
    const urlHits = matcher.findMatches('访问 https://example.com/SCM/Git 文档后再看 SCM')
    expect(urlHits.map((h) => h.title)).toEqual(['SCM'])
  })

  it('linkifies plain prose in rendered HTML while skipping links, code, pre, mermaid, katex, and explicit wikilinks', () => {
    const matcher = compileAutoNoteLinkMatcher(['SCM生产库', '备份方案'], '总览')
    const html = [
      '<p>请先查看 SCM生产库 与 备份方案 的说明。</p>',
      '<p><code>SCM生产库</code> <a href="https://a.com">备份方案</a></p>',
      '<p><a href="#" class="md-wikilink" data-wikilink="备份方案">备份方案</a></p>',
      '<div class="mermaid-block" data-mermaid="abc">SCM生产库</div>',
      '<span class="katex"><span>备份方案</span></span>',
      '<pre><code>SCM生产库</code></pre>'
    ].join('')

    const out = linkifyAutoNoteTitlesInHtml(html, matcher)
    const autoLinks = out.match(/class="md-autolink"/g) ?? []
    expect(autoLinks).toHaveLength(2)
    expect(out).toContain('class="md-autolink" data-wikilink="SCM生产库"')
    expect(out).toContain('class="md-autolink" data-wikilink="备份方案"')
    expect(out).toContain('<code>SCM生产库</code>')
    expect(out).toContain('<div class="mermaid-block" data-mermaid="abc">SCM生产库</div>')
    expect(out).toContain('<span class="katex"><span>备份方案</span></span>')
  })

  it('wires auto-link decorations, preview click-through, underline styles, and 笔记目录 label', () => {
    const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    expect(read('src/renderer/src/components/NavRail.tsx')).toContain('label="笔记目录"')
    expect(read('src/renderer/src/components/editor/richExtensions.tsx')).toContain("class: 'mv-autolink'")
    expect(read('src/renderer/src/components/editor/RichMarkdownEditor.tsx')).toContain('autoNoteLinkPluginKey')
    expect(read('src/renderer/src/components/editor/PreviewPane.tsx')).toContain('linkifyAutoNoteTitlesInHtml')
    expect(read('src/renderer/src/components/MarkdownEditor.tsx')).toContain('.md-wikilink, .md-autolink')
    expect(read('src/renderer/src/index.css')).toContain('.mv-autolink')
    expect(read('src/renderer/src/index.css')).toContain('a.md-autolink')
  })
})
