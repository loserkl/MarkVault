import { describe, expect, it } from 'vitest'
import { Node, getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { NoteTable } from '../src/renderer/src/components/editor/noteTable'
import { buildTableMarkdown, parseTableDraft } from '../src/renderer/src/components/editor/tableDraft'
import {
  looksLikeMarkdown,
  markdownToTiptapHtml,
  serializeProseMirrorDocToMarkdown
} from '../src/renderer/src/components/editor/markdownBridge'
import { getNoteTemplates } from '../src/renderer/src/data/templates'
import {
  extractHeadingsFromMarkdown,
  renderMarkdownChunksWithToc,
  renderMarkdownWithToc
} from '../src/renderer/src/utils/markdown'
import { toggleTaskCheckboxInMarkdown } from '../src/renderer/src/utils/markdownLight'
import {
  CODE_LANGUAGES,
  detectCodeLanguage,
  lowlight,
  normalizeCodeLanguage
} from '../src/renderer/src/components/editor/lowlightSetup'
import { moveMarkdownSection } from '../src/renderer/src/utils/sectionMove'
import {
  CODE_BLOCK_BACKTICK_INPUT_REGEX,
  CODE_BLOCK_TILDE_INPUT_REGEX
} from '../src/shared/markdownFence'

const TestCallout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  addAttributes: () => ({ kind: { default: 'tip' } })
})
const TestMathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ latex: { default: '' } })
})
const TestMathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ latex: { default: '' } })
})
const TestMermaidBlock = Node.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ code: { default: '' } })
})
const TestDetailsBlock = Node.create({
  name: 'detailsBlock',
  group: 'block',
  content: 'block+',
  addAttributes: () => ({ summary: { default: '点击展开详情' } })
})
const TestWikiLink = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ title: { default: '' } })
})
const TestImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), rawSrc: { default: null }, alignment: { default: null } }
  }
}).configure({ inline: true })
const TestHeader = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), textAlign: { default: null } }
  }
})
const TestCell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), textAlign: { default: null } }
  }
})

const schema = getSchema([
  StarterKit,
  Highlight,
  TestImage,
  TaskList,
  TaskItem,
  NoteTable,
  TableRow,
  TestHeader,
  TestCell,
  TestCallout,
  TestMathBlock,
  TestMathInline,
  TestMermaidBlock,
  TestDetailsBlock,
  TestWikiLink
])

describe('Lossless Markdown <-> ProseMirror Bridge', () => {
  it('keeps table layout and editable GFM content across the builder, editor and preview', () => {
    const draft = {
      position: 'center' as const,
      columns: [
        { label: '**项目**', align: 'center' as const, width: '180' },
        { label: '备注', align: 'right' as const, width: '' }
      ],
      rows: [['A|B', '一<br>二']]
    }
    const markdown = buildTableMarkdown(draft)
    expect(markdown).toContain('| :---: | ---: |')
    expect(parseTableDraft(markdown)).toEqual(draft)
    expect(markdownToTiptapHtml(markdown)).toContain('<col width="180" />')
    const preview = renderMarkdownWithToc(markdown).html
    expect(preview).toContain('data-mv-table-position="center"')
    expect(preview).toContain('margin-left:auto;margin-right:auto')
    expect(preview).toContain('<col width="180" />')
    expect(preview).toContain('text-align:right')
    expect(preview).not.toContain('markvault:table')

    const table = schema.node('table', { tablePosition: 'right' }, [
      schema.node('tableRow', null, [
        schema.node('tableHeader', { colwidth: [200], textAlign: 'center' }, [
          schema.node('paragraph', null, schema.text('调整过的字段'))
        ])
      ])
    ])
    const saved = serializeProseMirrorDocToMarkdown(schema.node('doc', null, [table]))
    expect(parseTableDraft(saved)).toEqual({
      position: 'right',
      columns: [{ label: '调整过的字段', align: 'center', width: '200' }],
      rows: []
    })
  })

  it('only applies validated layout to the adjacent table', () => {
    const table = '| 列 | 第二列 |\n| --- | --- |\n| A | B |'
    const invalid = '<!-- markvault:table {"position":"bottom","widths":[10,"new",900]} -->'
    const detached = '<!-- markvault:table {"position":"center","widths":[200]} -->\n\n正文'

    for (const marker of [invalid, detached]) {
      const html = markdownToTiptapHtml(`${marker}\n${table}`)
      expect(html).not.toContain('data-mv-table-position')
      expect(html).not.toContain('<colgroup>')
    }
  })
  it('parses all rich Markdown constructs into clean Tiptap semantic HTML without syntax leakage', () => {
    const md = [
      '# 一级标题',
      '',
      '正文包含 **加粗**、*斜体*、~~删除线~~、==高亮==、<u>下划线</u>、`inline`、$E=mc^2$ 和 [[关联笔记]]。',
      '',
      '> [!TIP]',
      '> 这是提示内容',
      '',
      '- [x] 已完成任务',
      '- [ ] 待办任务',
      '',
      '| 列1 | 列2 |',
      '| :--- | :---: |',
      '| A | B |',
      '',
      '```ts',
      'const x = 1',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      '$$',
      'a^2 + b^2 = c^2',
      '$$',
      '',
      '![示意图](assets/demo.png)',
      '',
      '<details>',
      '<summary>展开查看</summary>',
      '',
      '内部细节',
      '',
      '</details>'
    ].join('\n')

    const html = markdownToTiptapHtml(md)
    expect(html).toContain('<h1>一级标题</h1>')
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('<em>斜体</em>')
    expect(html).toContain('<mark>高亮</mark>')
    expect(html).toContain('<u>下划线</u>')
    expect(html).toContain('data-type="math-inline" data-latex="E=mc^2"')
    expect(html).toContain('data-type="wiki-link" data-title="关联笔记"')
    expect(html).toContain('data-type="callout" data-kind="tip"')
    expect(html).toContain('data-type="taskList"')
    expect(html).toContain('data-type="taskItem" data-checked="true"')
    expect(html).toContain('data-type="taskItem" data-checked="false"')
    expect(html).toContain('<table>')
    expect(html).toContain('<code class="language-ts">const x = 1</code>')
    expect(html).toContain('data-type="mermaid-block"')
    expect(html).toContain('data-type="math-block" data-latex="a^2 + b^2 = c^2"')
    expect(html).toContain('src="vault-asset://vault/assets/demo.png"')
    expect(html).toContain('data-raw-src="assets/demo.png"')
    expect(html).toContain('data-type="details-block" data-summary="展开查看"')
  })

  it('parses every built-in note template cleanly without throwing', () => {
    for (const tpl of getNoteTemplates()) {
      const html = markdownToTiptapHtml(tpl.contentMd)
      expect(html.length).toBeGreaterThan(20)
      expect(html).not.toContain('undefined')
    }
  })

  it('serializes a full ProseMirror document with all custom nodes back to valid Markdown losslessly', () => {
    const doc = schema.node('doc', null, [
      schema.node('heading', { level: 2 }, [schema.text('架构总览')]),
      schema.node('paragraph', null, [
        schema.text('支持 '),
        schema.text('加粗', [schema.marks.bold.create()]),
        schema.text('、'),
        schema.text('高亮', [schema.marks.highlight.create()]),
        schema.text('、'),
        schema.text('下划线', [schema.marks.underline.create()]),
        schema.text('、'),
        schema.text('const a = 1', [schema.marks.code.create()]),
        schema.text(' 与 '),
        schema.node('wikiLink', { title: '目标笔记' }),
        schema.text(' 和 '),
        schema.node('mathInline', { latex: 'x^2' })
      ]),
      schema.node('callout', { kind: 'warning' }, [
        schema.node('paragraph', null, [schema.text('注意检查边界条件')])
      ]),
      schema.node('taskList', null, [
        schema.node('taskItem', { checked: true }, [
          schema.node('paragraph', null, [schema.text('写单测')])
        ]),
        schema.node('taskItem', { checked: false }, [
          schema.node('paragraph', null, [schema.text('打包发布')])
        ])
      ]),
      schema.node('table', null, [
        schema.node('tableRow', null, [
          schema.node('tableHeader', { textAlign: 'left' }, [
            schema.node('paragraph', null, [schema.text('字段')])
          ]),
          schema.node('tableHeader', { textAlign: 'center' }, [
            schema.node('paragraph', null, [schema.text('说明')])
          ])
        ]),
        schema.node('tableRow', null, [
          schema.node('tableCell', { textAlign: 'left' }, [
            schema.node('paragraph', null, [schema.text('a | b')])
          ]),
          schema.node('tableCell', { textAlign: 'center' }, [
            schema.node('paragraph', null, [schema.text('正常值')])
          ])
        ])
      ]),
      schema.node('codeBlock', { language: 'ts' }, [
        schema.text('const fence = "```"\nconsole.log(fence)')
      ]),
      schema.node('mermaidBlock', { code: 'flowchart LR\n  A --> B' }),
      schema.node('mathBlock', { latex: '\\sum_{i=1}^n i' }),
      schema.node('paragraph', null, [
        schema.node('image', {
          src: 'vault-asset://vault/assets/shot.png',
          rawSrc: 'assets/shot.png',
          alt: '截图'
        })
      ]),
      schema.node('detailsBlock', { summary: '折叠标题' }, [
        schema.node('paragraph', null, [schema.text('折叠正文')])
      ]),
      // Trailing empty paragraph (from TrailingNode) should be cleanly dropped
      schema.node('paragraph', null, [])
    ])

    const md = serializeProseMirrorDocToMarkdown(doc)

    expect(md).toContain('## 架构总览')
    expect(md).toContain('支持 **加粗**、==高亮==、<u>下划线</u>、`const a = 1` 与 [[目标笔记]] 和 $x^2$')
    expect(md).toContain('> [!WARNING]\n> 注意检查边界条件')
    expect(md).toContain('- [x] 写单测\n- [ ] 打包发布')
    expect(md).toContain('| 字段 | 说明 |\n| :--- | :---: |\n| a \\| b | 正常值 |')
    expect(md).toContain('````ts\nconst fence = "```"\nconsole.log(fence)\n````')
    expect(md).toContain('```mermaid\nflowchart LR\n  A --> B\n```')
    expect(md).toContain('$$\n\\sum_{i=1}^n i\n$$')
    // Must NEVER leak vault-asset://vault/ into saved Markdown
    expect(md).toContain('![截图](assets/shot.png)')
    expect(md).not.toContain('vault-asset://')
    expect(md).toContain('<details>\n<summary>折叠标题</summary>\n\n折叠正文\n\n</details>')
    expect(md.endsWith('\n\n')).toBe(false)
  })

  it('preserves nested formatting inside ==highlight==, empty task items, and text code blocks', () => {
    const html = markdownToTiptapHtml('==**加粗高亮**==\n\n- [ ]\n- [x] 完成')
    expect(html).toContain('<mark><strong>加粗高亮</strong></mark>')
    expect(html).toContain('data-type="taskList"')
    expect(html).toContain('data-type="taskItem" data-checked="false"')

    const doc = schema.node('doc', null, [
      schema.node('codeBlock', { language: 'text' }, [schema.text('plain notes')])
    ])
    expect(serializeProseMirrorDocToMarkdown(doc)).toBe('```text\nplain notes\n```')
  })

  it('detects Markdown text accurately on clipboard paste', () => {
    expect(looksLikeMarkdown('普通的一句中文')).toBe(false)
    expect(looksLikeMarkdown('## 二级标题\n内容')).toBe(true)
    expect(looksLikeMarkdown('```ts\nconst a = 1\n```')).toBe(true)
    expect(looksLikeMarkdown('- [ ] 待办事项')).toBe(true)
    expect(looksLikeMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe(true)
  })

  it('extracts headings cleanly without HTML and isolates singleton renderMarkdownWithToc calls', () => {
    const md1 = [
      '# 概览',
      '```bash',
      '# 这不是标题',
      '```',
      '$$',
      '# 数学公式内的注释',
      '$$',
      '## **核心特性**',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```'
    ].join('\n')

    const extracted = extractHeadingsFromMarkdown(md1)
    expect(extracted.map((h) => [h.level, h.text])).toEqual([
      [1, '概览'],
      [2, '核心特性']
    ])

    const r1 = renderMarkdownWithToc(md1)
    expect(r1.hasMermaid).toBe(true)
    expect(r1.headings.length).toBe(2)

    // Subsequent call on singleton MarkdownIt must start with a clean env
    const r2 = renderMarkdownWithToc('### 第二篇笔记\n\n普通正文')
    expect(r2.hasMermaid).toBe(false)
    expect(r2.headings.map((h) => [h.level, h.text, h.id])).toEqual([
      [3, '第二篇笔记', 'heading-0']
    ])
  })
})

it('preserves aligned image metadata and aliased wiki links in markdown', () => {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [
    schema.node('image', { src: 'assets/example.png', rawSrc: 'assets/example.png', alt: '示例', width: '75%', alignment: 'center' }),
    schema.node('wikiLink', { title: '原笔记|别名' })
  ])])
  const md = serializeProseMirrorDocToMarkdown(doc)
  expect(md).toContain('data-align="center"')
  expect(md).toContain('[[原笔记|别名]]')
  expect(markdownToTiptapHtml(md)).toContain('data-align="center"')
  const { html } = renderMarkdownWithToc(md)
  expect(html).toContain('data-align="center"')
  expect(html).toContain('data-wikilink="原笔记">别名')
})

describe('Direct parsing of md/markdown fences & removal of Markdown code block type', () => {
  it('excludes markdown/md from CODE_LANGUAGES, lowlight registration, normalization, and auto-detection', () => {
    expect(CODE_LANGUAGES.some((item) => item.value === 'markdown' || item.value === 'md')).toBe(false)
    expect(lowlight.registered('markdown')).toBe(false)
    expect(lowlight.registered('md')).toBe(false)
    expect(normalizeCodeLanguage('md')).toBe('auto')
    expect(normalizeCodeLanguage('markdown')).toBe('auto')
    expect(normalizeCodeLanguage('Markdown')).toBe('auto')

    const detected = detectCodeLanguage('# 标题\n\n- **加粗** 列表\n- [ ] 待办事项\n\n> 引用正文')
    expect(detected).not.toBe('markdown')
    expect(detected).not.toBe('md')

    // Serialization guard: even if a codeBlock node carries legacy md/markdown language, never emit ```md/```markdown
    const legacyDoc = schema.node('doc', null, [
      schema.node('codeBlock', { language: 'markdown' }, [schema.text('# hello')]),
      schema.node('codeBlock', { language: 'md' }, [schema.text('world')])
    ])
    const serialized = serializeProseMirrorDocToMarkdown(legacyDoc)
    expect(serialized).not.toContain('```markdown')
    expect(serialized).not.toContain('```md')
    expect(serialized).toContain('```\n# hello\n```')
  })

  it('directly parses md/markdown fenced blocks in Rich Editor bridge, Preview, TOC, and task toggling', () => {
    const md = [
      '# 外层标题',
      '',
      '```markdown',
      '## 内层标题',
      '',
      '包含 **加粗**、==高亮==、$E=mc^2$ 与 [[关联笔记]]。',
      '',
      '> [!TIP]',
      '> 内层提示卡片',
      '',
      '- [ ] 内层待办',
      '- [x] 内层已完成',
      '',
      '<!-- markvault:table {"position":"center","widths":[180]} -->',
      '| 字段 | 值 |',
      '| --- | --- |',
      '| A | 1 |',
      '```',
      '',
      '~~~md',
      '### 波浪号简写标题',
      '~~~',
      '',
      '````markdown',
      '#### 四反引号嵌套示例',
      '',
      '```ts',
      'const keepCode = 42',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '````',
      '',
      '```md',
      '```',
      '',
      '- [ ] 尾部待办'
    ].join('\n')

    // 1. Rich Editor HTML bridge
    const richHtml = markdownToTiptapHtml(md)
    expect(richHtml).toContain('<h1>外层标题</h1>')
    expect(richHtml).toContain('<h2>内层标题</h2>')
    expect(richHtml).toContain('<strong>加粗</strong>')
    expect(richHtml).toContain('<mark>高亮</mark>')
    expect(richHtml).toContain('data-type="math-inline" data-latex="E=mc^2"')
    expect(richHtml).toContain('data-type="wiki-link" data-title="关联笔记"')
    expect(richHtml).toContain('data-type="callout" data-kind="tip"')
    expect(richHtml).toContain('data-type="taskItem" data-checked="false"')
    expect(richHtml).toContain('data-mv-table-position="center"')
    expect(richHtml).toContain('<col width="180" />')
    expect(richHtml).toContain('<h3>波浪号简写标题</h3>')
    expect(richHtml).toContain('<h4>四反引号嵌套示例</h4>')
    expect(richHtml).toContain('<code class="language-ts">const keepCode = 42</code>')
    expect(richHtml).toContain('data-type="mermaid-block"')
    expect(richHtml).not.toContain('language-markdown')
    expect(richHtml).not.toContain('language-md')

    // 2. Preview renderer (single & chunked)
    const preview = renderMarkdownWithToc(md, { cacheable: false })
    expect(preview.html).toContain('>内层标题</h2>')
    expect(preview.html).toContain('>波浪号简写标题</h3>')
    expect(preview.html).toContain('>四反引号嵌套示例</h4>')
    expect(preview.html).toContain('class="code-lang">ts</span>')
    expect(preview.html).not.toContain('class="code-lang">markdown</span>')
    expect(preview.html).not.toContain('class="code-lang">md</span>')
    expect(preview.hasMermaid).toBe(true)
    expect(preview.hasMath).toBe(true)

    // 3. Outline / TOC heading extraction matches Preview 1:1 (including exact source line offsets)
    const lightHeadings = extractHeadingsFromMarkdown(md)
    expect(lightHeadings.map((h) => `${h.level}:${h.text}:${h.line}`)).toEqual([
      '1:外层标题:0',
      '2:内层标题:3',
      '3:波浪号简写标题:20',
      '4:四反引号嵌套示例:24'
    ])
    expect(preview.headings.map((h) => `${h.level}:${h.text}:${h.line}`)).toEqual(
      lightHeadings.map((h) => `${h.level}:${h.text}:${h.line}`)
    )

    // 4. Chunked preview keeps parity too
    const chunked = renderMarkdownChunksWithToc(md, { cacheable: false })
    expect(chunked.headings.map((h) => h.slug)).toEqual(preview.headings.map((h) => h.slug))

    // 5. Task checkbox toggling indices stay 1:1 with preview checkboxes
    const toggledFirst = toggleTaskCheckboxInMarkdown(md, 0)
    expect(toggledFirst).toContain('- [x] 内层待办')
    expect(toggledFirst).toContain('- [ ] 尾部待办')
    const toggledLast = toggleTaskCheckboxInMarkdown(md, 2)
    expect(toggledLast).toContain('- [ ] 内层待办')
    expect(toggledLast).toContain('- [x] 尾部待办')

    // 6. looksLikeMarkdown detects tilde markdown fences too
    expect(looksLikeMarkdown('~~~markdown\n普通文本\n~~~')).toBe(true)
    expect(looksLikeMarkdown('~~~md\n普通文本\n~~~')).toBe(true)

    // 7. Section move refuses safely when heading boundary is inside a raw md fence (never corrupts fences)
    expect(moveMarkdownSection(md, 1, 'down')).toEqual({ changed: false })
  })

  it('guards deeply nested markdown fences without infinite recursion or markdown language leakage', () => {
    const deep = [
      '````````markdown',
      '```````markdown',
      '``````markdown',
      '`````markdown',
      '````markdown',
      '```markdown',
      '# 极深嵌套',
      '```',
      '````',
      '`````',
      '``````',
      '```````',
      '````````'
    ].join('\n')
    const html = markdownToTiptapHtml(deep)
    expect(html).not.toContain('language-markdown')
    expect(html).not.toContain('language-md')
    expect(html).toContain('# 极深嵌套')

    const preview = renderMarkdownWithToc(deep, { cacheable: false })
    expect(preview.html).not.toContain('class="code-lang">markdown</span>')
    expect(preview.html).not.toContain('class="code-lang">md</span>')
  })

  it('prevents CodeBlock input rules from creating md/markdown code blocks while keeping other languages', () => {
    // Real code languages and bare fences still match
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('``` ')).toBe(true)
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('```ts ')).toBe(true)
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('```sql\n')).toBe(true)
    expect(CODE_BLOCK_TILDE_INPUT_REGEX.test('~~~python ')).toBe(true)

    // md / markdown fences must NEVER trigger a code block
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('```md ')).toBe(false)
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('```markdown ')).toBe(false)
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('```MD\n')).toBe(false)
    expect(CODE_BLOCK_BACKTICK_INPUT_REGEX.test('```Markdown ')).toBe(false)
    expect(CODE_BLOCK_TILDE_INPUT_REGEX.test('~~~md ')).toBe(false)
    expect(CODE_BLOCK_TILDE_INPUT_REGEX.test('~~~markdown\n')).toBe(false)
  })
})
