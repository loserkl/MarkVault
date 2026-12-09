import { describe, expect, it } from 'vitest'
import { clearMarkdownPreviewCaches, renderMarkdownWithToc } from '../src/renderer/src/utils/markdown'
import { clearMermaidCache, getCachedMermaidSvg } from '../src/renderer/src/utils/mermaidRenderer'

describe('Rendering & UX invariants', () => {
  it('extracts plain heading text for TOC instead of raw Markdown syntax', () => {
    clearMarkdownPreviewCaches()
    const md = [
      '# **安装** `markvault` [文档](https://example.com)',
      '',
      '## *步骤* ~~旧~~ _新_',
      '',
      '正文段落'
    ].join('\n')

    const { headings } = renderMarkdownWithToc(md)
    expect(headings).toHaveLength(2)
    expect(headings[0].text).toBe('安装 markvault 文档')
    expect(headings[0].level).toBe(1)
    expect(headings[1].text).toBe('步骤 旧 新')
    expect(headings[1].level).toBe(2)
  })

  it('decorates both Markdown images and raw HTML <img> tags with zoom + lazy loading attributes', () => {
    clearMarkdownPreviewCaches()
    const md = [
      '![图1](vault-asset://a.png)',
      '',
      '<img src="vault-asset://b.png" alt="raw" />'
    ].join('\n')

    const { html } = renderMarkdownWithToc(md)
    const imgMatches = html.match(/<img\b[^>]*>/gi) ?? []
    expect(imgMatches).toHaveLength(2)
    for (const tag of imgMatches) {
      expect(tag).toContain('md-zoomable-img')
      expect(tag).toContain('loading="lazy"')
      expect(tag).toContain('decoding="async"')
    }
  })

  it('returns undefined cleanly from synchronous Mermaid cache lookup on cache miss', () => {
    clearMermaidCache()
    expect(getCachedMermaidSvg('graph TD\n  A-->B', false)).toBeUndefined()
    expect(getCachedMermaidSvg('graph TD\n  A-->B', true)).toBeUndefined()
  })
})
