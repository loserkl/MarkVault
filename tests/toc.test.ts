import { describe, expect, it } from 'vitest'
import { Node, getSchema, mergeAttributes } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {
  AUTO_TOC_END,
  AUTO_TOC_START,
  extractHeadingsFromMarkdown
} from '../src/renderer/src/utils/markdownLight'
import { renderMarkdownWithToc } from '../src/renderer/src/utils/markdown'
import {
  buildAutoTocMarkdown,
  findAutoTocBlockAtOffset,
  updateAutoTocInMarkdown
} from '../src/renderer/src/utils/toc'
import { collectProseMirrorHeadings } from '../src/renderer/src/utils/proseMirrorSectionMove'
import { moveMarkdownSection } from '../src/renderer/src/utils/sectionMove'
import {
  markdownToTiptapHtml,
  serializeProseMirrorDocToMarkdown
} from '../src/renderer/src/components/editor/markdownBridge'

const TestAutoTocBlock = Node.create({
  name: 'autoTocBlock',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-type="mv-toc"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'mv-toc' }), 0]
  }
})

const tocSchema = getSchema([StarterKit, TestAutoTocBlock])

describe('Unified jumpable & updatable Markdown TOC', () => {
  it('generates consistent slugs across parser and preview for Chinese, duplicates, TOC self, and code/math fences', () => {
    const body = [
      '# 项目方案',
      '',
      '## 讨论',
      '',
      '```markdown',
      '## 代码块中的示例标题',
      '<!-- mv-toc:start -->',
      '## 伪目录',
      '<!-- mv-toc:end -->',
      '```',
      '',
      '$$',
      '# 数学公式中的伪标题',
      '$$',
      '',
      '#### 跳级细项',
      '',
      '## 结论',
      '',
      '第一次结论。',
      '',
      '## 结论',
      '',
      '第二次结论。',
      '',
      '## 目录',
      '',
      '正文中真实名为「目录」的章节。'
    ].join('\n')

    const lightHeadings = extractHeadingsFromMarkdown(body)
    expect(lightHeadings.map((h) => `${h.level}:${h.text}:${h.slug}`)).toEqual([
      '1:项目方案:项目方案',
      '2:讨论:讨论',
      '4:跳级细项:跳级细项',
      '2:结论:结论',
      '2:结论:结论-2',
      '2:目录:目录'
    ])

    const tocMd = buildAutoTocMarkdown(lightHeadings)
    expect(tocMd.startsWith(AUTO_TOC_START)).toBe(true)
    expect(tocMd.endsWith(AUTO_TOC_END)).toBe(true)
    // Skipped level (H2 -> H4) indents cleanly by 2 spaces per tree depth (never 4 spaces -> code block)
    expect(tocMd).toContain('  - [讨论](#讨论)\n    - [跳级细项](#跳级细项)')
    expect(tocMd).toContain('  - [结论](#结论)')
    expect(tocMd).toContain('  - [结论](#结论-2)')
    expect(tocMd).toContain('  - [目录](#目录)')

    const withToc = `${tocMd}\n\n${body}`

    // Re-extracting headings excludes the TOC's own `## 目录` heading completely
    const afterHeadings = extractHeadingsFromMarkdown(withToc)
    expect(afterHeadings.map((h) => h.slug)).toEqual(lightHeadings.map((h) => h.slug))

    // Preview renderer produces identical headings & slugs and marks TOC own heading without stealing slug
    const preview = renderMarkdownWithToc(withToc)
    expect(preview.headings.map((h) => h.slug)).toEqual(lightHeadings.map((h) => h.slug))
    expect(preview.html).toContain('data-toc-heading="true"')
    expect(preview.html).toContain('data-heading-slug="结论"')
    expect(preview.html).toContain('data-heading-slug="结论-2"')
    expect(preview.html).toContain('data-heading-slug="目录"')
    expect(preview.html).not.toContain('data-heading-slug="目录-2"')
    expect(preview.html).toContain('href="#%E7%BB%93%E8%AE%BA-2"')
  })

  it('updates ONLY the generated TOC after renaming or section moving and leaves normal/legacy lists untouched', () => {
    const initialBody = [
      '## 讨论',
      '',
      '讨论正文',
      '',
      '## 结论',
      '',
      '结论正文',
      '',
      '- 手写清单项 1',
      '- 手写清单项 2'
    ].join('\n')

    const initialToc = buildAutoTocMarkdown(extractHeadingsFromMarkdown(initialBody), {
      headingLine: '## 内容导航'
    })
    let doc = `${initialToc}\n\n${initialBody}`

    // Rename 讨论 -> 深入讨论 and move 结论 before 深入讨论
    doc = doc.replace('## 讨论', '## 深入讨论')
    const moved = moveMarkdownSection(doc, 1, 'up')
    expect(moved.changed).toBe(true)
    if (!moved.changed) return
    doc = moved.markdown

    // Place cursor inside the hand-written list -> MUST NOT modify anything
    const manualListOffset = doc.indexOf('手写清单项 1')
    expect(findAutoTocBlockAtOffset(doc, manualListOffset)).toBeNull()
    const rejectedManual = updateAutoTocInMarkdown(doc, manualListOffset)
    expect(rejectedManual.status).toBe('not-in-toc')
    expect(rejectedManual.markdown).toBe(doc)

    // Place cursor inside the auto-generated TOC -> updates cleanly in one replacement
    const tocCursor = doc.indexOf('内容导航')
    const updated = updateAutoTocInMarkdown(doc, tocCursor)
    expect(updated.status).toBe('updated')
    expect(updated.count).toBe(2)
    expect(updated.markdown).toContain('## 内容导航')
    expect(updated.markdown.indexOf('- [结论](#结论)')).toBeLessThan(
      updated.markdown.indexOf('- [深入讨论](#深入讨论)')
    )
    // Hand-written list remained completely untouched
    expect(updated.markdown).toContain('- 手写清单项 1\n- 手写清单项 2')

    // Legacy plain TOC without auto-TOC markers is treated as an ordinary list
    const legacyNote = [
      '## 目录',
      '',
      '- 旧标题 A',
      '- 旧标题 B',
      '',
      '## 新标题 A',
      '',
      '正文'
    ].join('\n')
    const legacyCursor = legacyNote.indexOf('旧标题 A')
    const rejectedLegacy = updateAutoTocInMarkdown(legacyNote, legacyCursor)
    expect(rejectedLegacy.status).toBe('not-in-toc')
    expect(rejectedLegacy.markdown).toBe(legacyNote)
  })

  it('roundtrips auto-TOC markers and Chinese fragment anchors through Rich HTML and ProseMirror', () => {
    const body = '# 总览\n\n## 背景\n\n正文\n\n## 背景\n\n补充'
    const toc = buildAutoTocMarkdown(extractHeadingsFromMarkdown(body))
    const fullMd = `${toc}\n\n${body}`

    const html = markdownToTiptapHtml(fullMd)
    expect(html).toContain('<div data-type="mv-toc">')
    expect(html).toContain('href="#%E8%83%8C%E6%99%AF-2"')

    // Construct matching ProseMirror doc with AutoTocBlock and verify lossless serialization + heading exclusion
    const link1 = tocSchema.marks.link.create({ href: '#%E6%80%BB%E8%A7%88' })
    const link2 = tocSchema.marks.link.create({ href: '#%E8%83%8C%E6%99%AF' })
    const link3 = tocSchema.marks.link.create({ href: '#%E8%83%8C%E6%99%AF-2' })

    const pmDoc = tocSchema.node('doc', null, [
      tocSchema.node('autoTocBlock', null, [
        tocSchema.node('heading', { level: 2 }, [tocSchema.text('目录')]),
        tocSchema.node('bulletList', null, [
          tocSchema.node('listItem', null, [
            tocSchema.node('paragraph', null, [tocSchema.text('总览', [link1])]),
            tocSchema.node('bulletList', null, [
              tocSchema.node('listItem', null, [
                tocSchema.node('paragraph', null, [tocSchema.text('背景', [link2])])
              ]),
              tocSchema.node('listItem', null, [
                tocSchema.node('paragraph', null, [tocSchema.text('背景', [link3])])
              ])
            ])
          ])
        ])
      ]),
      tocSchema.node('heading', { level: 1 }, [tocSchema.text('总览')]),
      tocSchema.node('heading', { level: 2 }, [tocSchema.text('背景')]),
      tocSchema.node('paragraph', null, [tocSchema.text('正文')]),
      tocSchema.node('heading', { level: 2 }, [tocSchema.text('背景')]),
      tocSchema.node('paragraph', null, [tocSchema.text('补充')])
    ])

    // ProseMirror heading collector skips autoTocBlock's own `## 目录`
    const pmHeadings = collectProseMirrorHeadings(pmDoc).headings
    expect(pmHeadings.map((h) => `${h.text}:${h.slug}`)).toEqual([
      '总览:总览',
      '背景:背景',
      '背景:背景-2'
    ])

    // Serializing back to Markdown preserves markers AND clean decoded Chinese anchors
    const serialized = serializeProseMirrorDocToMarkdown(pmDoc)
    expect(serialized).toBe(fullMd)
  })
})
