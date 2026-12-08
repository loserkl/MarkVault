import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { getSchema, type Editor } from '@tiptap/core'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { VaultDatabase } from '../src/main/core/database'
import { rewriteWikiLinksInMarkdown } from '../src/shared/wikiLinks'
import { polishMarkdownTypography } from '../src/shared/textPolish'
import { computeVersionDiff } from '../src/shared/versionDiff'
import { buildStyledPublishHtml } from '../src/shared/publishHtml'
import { sanitizeNoteHtml } from '../src/shared/noteHtml'
import {
  markdownToTiptapHtml,
  serializeProseMirrorDocToMarkdown
} from '../src/renderer/src/components/editor/markdownBridge'
import {
  getActiveTableColumnAlignment,
  moveCurrentBlock,
  setTableColumnAlignment
} from '../src/renderer/src/components/editor/blockKeymap'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore cleanup failures
    }
  }
})

const TestImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      rawSrc: { default: null },
      width: { default: null }
    }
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

const testSchema = getSchema([StarterKit, TestImage, Table, TableRow, TestHeader, TestCell])

function createHeadlessEditor(doc: ReturnType<typeof testSchema.node>, cursorPos: number) {
  let state = EditorState.create({
    schema: testSchema,
    doc,
    selection: TextSelection.create(doc, cursorPos)
  })
  const dispatch = (tr: Transaction) => {
    state = state.apply(tr)
  }
  const editor = {
    isDestroyed: false,
    isEditable: true,
    get state() {
      return state
    },
    view: {
      isDestroyed: false,
      composing: false,
      dom: {} as HTMLElement,
      dispatch,
      focus: () => {}
    }
  } as unknown as Editor

  return {
    editor,
    getState: () => state
  }
}

describe('WikiLink Rename Propagation & Hover Preview', () => {
  it('rewrites WikiLinks outside code blocks and inline code while preserving aliases', () => {
    const md = [
      '请参考 [[架构设计]] 以及 [[架构设计|核心架构]]。',
      '行内代码 `[[架构设计]]` 不应被修改。',
      '```md',
      '代码块里的 [[架构设计]] 也不应被修改。',
      '```',
      '结尾再次链接 [[架构设计]]。'
    ].join('\n')

    const res = rewriteWikiLinksInMarkdown(md, '架构设计', '系统架构 v2')
    expect(res.replacements).toBe(3)
    expect(res.content).toContain('请参考 [[系统架构 v2]] 以及 [[系统架构 v2|核心架构]]。')
    expect(res.content).toContain('行内代码 `[[架构设计]]` 不应被修改。')
    expect(res.content).toContain('代码块里的 [[架构设计]] 也不应被修改。')
    expect(res.content).toContain('结尾再次链接 [[系统架构 v2]]。')
  })

  it('auto-updates backlinks in VaultDatabase on rename, guards duplicate title owners, and serves previewNoteByTitle', () => {
    const dir = makeTempDir('mv-wikilink-')
    const db = new VaultDatabase(dir, 'MacBook-Pro')

    const target = db.createNote({
      title: 'Q1_OKR 100%',
      contentMd: '这是目标笔记的正文摘要，用于测试悬停预览卡片。'
    })
    const tag = db.createOrGetTag('规划')
    db.addTagToNote(target.id, tag.id)

    const referrer = db.createNote({
      title: '项目周报',
      contentMd: '本周围绕 [[Q1_OKR 100%]] 推进，保留代码 `[[Q1_OKR 100%]]`。'
    })

    // Hover preview lookup
    const preview = db.previewNoteByTitle('q1_okr 100%')
    expect(preview).not.toBeNull()
    expect(preview!.id).toBe(target.id)
    expect(preview!.tags.map((t) => t.name)).toEqual(['规划'])
    expect(db.previewNoteByTitle('不存在的笔记')).toBeNull()

    // Rename note -> automatically updates referrer & keeps backlinks intact
    const res = db.updateNoteChecked(target.id, { title: 'Q2 战略规划' }, target.revision)
    expect(res.status).toBe('ok')
    if (res.status !== 'ok') throw new Error('Expected ok result')
    expect(res.updatedWikiLinkNoteIds).toEqual([referrer.id])

    const updatedReferrer = db.getNote(referrer.id)!
    expect(updatedReferrer.contentMd).toBe(
      '本周围绕 [[Q2 战略规划]] 推进，保留代码 `[[Q1_OKR 100%]]`。'
    )
    expect(db.getBacklinks(target.id).map((n) => n.id)).toEqual([referrer.id])

    // Duplicate title safeguard: if two notes share a title, renaming one must NOT hijack links
    const dupA = db.createNote({ title: '会议纪要', contentMd: 'A' })
    const dupB = db.createNote({ title: '会议纪要', contentMd: 'B' })
    const refDup = db.createNote({ title: '索引', contentMd: '查看 [[会议纪要]]' })
    db.updateNote(dupA.id, { title: '产品周会' })
    expect(db.getNote(refDup.id)?.contentMd).toBe('查看 [[会议纪要]]')
    expect(db.getNote(dupB.id)?.title).toBe('会议纪要')

    db.close()
  })
})

describe('One-Click CJK Typography Polish', () => {
  it('polishes CJK-Latin spacing and collapses blank lines while protecting code, math, URLs, links, frontmatter, and hard breaks', () => {
    const raw = [
      '---',
      'title: 使用React19测试',
      '---',
      '',
      '##   产品说明',
      '使用React19和TypeScript5开发，性能提升100%以上 。',
      '保留行尾硬换行  ',
      '第二行，链接 [查看React文档](https://react.dev/测试123) 与 [[笔记2026]] 和 $E=mc^2$。',
      '行内代码 `const x = "中文123"` 与 https://example.com/中文123 保持原样。',
      '',
      '',
      '',
      '```ts',
      '// 代码里的中文123与多空行必须保留',
      '',
      '',
      'const msg = "你好React"',
      '```',
      '',
      '| 列A | 列B |',
      '| :--- | :---: |',
      '| 测试1 | 完成2 |'
    ].join('\n')

    const res = polishMarkdownTypography(raw)
    expect(res.changeCount).toBeGreaterThan(0)
    expect(res.content).toContain('title: 使用React19测试') // frontmatter untouched
    expect(res.content).toContain('## 产品说明')
    expect(res.content).toContain('使用 React19 和 TypeScript5 开发，性能提升 100% 以上。')
    expect(res.content).toContain('保留行尾硬换行  \n') // two-space hard break preserved
    expect(res.content).toContain('[查看React文档](https://react.dev/测试123)')
    expect(res.content).toContain('[[笔记2026]]')
    expect(res.content).toContain('`const x = "中文123"`')
    expect(res.content).toContain('https://example.com/中文123')
    expect(res.content).toContain('// 代码里的中文123与多空行必须保留\n\n\nconst msg = "你好React"')
    expect(res.content).toContain('| 测试 1 | 完成 2 |')
    expect(res.content).not.toContain('\n\n\n```ts')

    // Strictly idempotent
    const second = polishMarkdownTypography(res.content)
    expect(second.changeCount).toBe(0)
    expect(second.content).toBe(res.content)
  })
})

describe('Version History Line Diff', () => {
  it('computes unified line diff counts and line numbers accurately', () => {
    const oldMd = '# 标题\n第一段内容\n即将删除的行\n结尾段落'
    const newMd = '# 标题\n第一段内容\n新增的一行\n又新增一行\n结尾段落'

    const diff = computeVersionDiff(oldMd, newMd)
    expect(diff.hasChanges).toBe(true)
    expect(diff.removedLines).toBe(1)
    expect(diff.addedLines).toBe(2)
    expect(diff.unchangedLines).toBe(3)
    expect(diff.rows.find((r) => r.kind === 'removed')?.text).toBe('即将删除的行')
    expect(diff.rows.filter((r) => r.kind === 'added').map((r) => r.text)).toEqual([
      '新增的一行',
      '又新增一行'
    ])

    const same = computeVersionDiff(newMd, newMd)
    expect(same.hasChanges).toBe(false)
    expect(same.addedLines).toBe(0)
    expect(same.removedLines).toBe(0)
  })
})

describe('Block Move (Alt+Up/Down), Table Column Alignment & Image Width Round-Trip', () => {
  it('moves top-level blocks and list items up/down cleanly while preserving caret inside moved block', () => {
    const doc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [testSchema.text('第一段')]),
      testSchema.node('paragraph', null, [testSchema.text('第二段')]),
      testSchema.node('paragraph', null, [testSchema.text('第三段')])
    ])
    // Place cursor inside second paragraph ("第二段")
    const secondParaInnerPos = doc.child(0).nodeSize + 2
    const { editor, getState } = createHeadlessEditor(doc, secondParaInnerPos)

    expect(moveCurrentBlock(editor, 'up')).toBe(true)
    expect(getState().doc.child(0).textContent).toBe('第二段')
    expect(getState().doc.child(1).textContent).toBe('第一段')
    expect(getState().selection.$from.parent.textContent).toBe('第二段')

    // At top -> moving up returns false
    expect(moveCurrentBlock(editor, 'up')).toBe(false)

    // Move down twice to bottom
    expect(moveCurrentBlock(editor, 'down')).toBe(true)
    expect(moveCurrentBlock(editor, 'down')).toBe(true)
    expect(getState().doc.child(2).textContent).toBe('第二段')
    expect(getState().selection.$from.parent.textContent).toBe('第二段')
    expect(moveCurrentBlock(editor, 'down')).toBe(false)

    // List item reordering stays inside the list
    const listDoc = testSchema.node('doc', null, [
      testSchema.node('bulletList', null, [
        testSchema.node('listItem', null, [
          testSchema.node('paragraph', null, [testSchema.text('条目 A')])
        ]),
        testSchema.node('listItem', null, [
          testSchema.node('paragraph', null, [testSchema.text('条目 B')])
        ])
      ])
    ])
    const itemBPos = 1 + listDoc.child(0).child(0).nodeSize + 3
    const listHarness = createHeadlessEditor(listDoc, itemBPos)
    expect(moveCurrentBlock(listHarness.editor, 'up')).toBe(true)
    expect(listHarness.getState().doc.child(0).child(0).textContent).toBe('条目 B')
    expect(listHarness.getState().doc.child(0).child(1).textContent).toBe('条目 A')
  })

  it('sets column alignment across every row in a table and serializes GFM alignment markers', () => {
    const doc = testSchema.node('doc', null, [
      testSchema.node('table', null, [
        testSchema.node('tableRow', null, [
          testSchema.node('tableHeader', null, [
            testSchema.node('paragraph', null, [testSchema.text('名称')])
          ]),
          testSchema.node('tableHeader', null, [
            testSchema.node('paragraph', null, [testSchema.text('数量')])
          ])
        ]),
        testSchema.node('tableRow', null, [
          testSchema.node('tableCell', null, [
            testSchema.node('paragraph', null, [testSchema.text('苹果')])
          ]),
          testSchema.node('tableCell', null, [
            testSchema.node('paragraph', null, [testSchema.text('42')])
          ])
        ])
      ])
    ])
    // Put cursor inside second body cell ("42", column index 1)
    const table = doc.child(0)
    const row0Size = table.child(0).nodeSize
    const cell0Size = table.child(1).child(0).nodeSize
    const col1BodyPos = 1 + row0Size + 1 + cell0Size + 2
    const { editor, getState } = createHeadlessEditor(doc, col1BodyPos)

    expect(setTableColumnAlignment(editor, 'right')).toBe(true)
    expect(getActiveTableColumnAlignment(editor)).toBe('right')

    const updatedTable = getState().doc.child(0)
    expect(updatedTable.child(0).child(1).attrs.textAlign).toBe('right')
    expect(updatedTable.child(1).child(1).attrs.textAlign).toBe('right')
    expect(updatedTable.child(0).child(0).attrs.textAlign).toBeNull()

    const md = serializeProseMirrorDocToMarkdown(getState().doc)
    expect(md).toContain('| --- | ---: |')
  })

  it('serializes custom image width as clean HTML and keeps default 100% width as standard Markdown', () => {
    const doc = testSchema.node('doc', null, [
      testSchema.node('paragraph', null, [
        testSchema.node('image', {
          src: 'vault-asset://vault/assets/2026/arch.png',
          rawSrc: 'assets/2026/arch.png',
          alt: '系统架构图',
          width: '75%'
        })
      ]),
      testSchema.node('paragraph', null, [
        testSchema.node('image', {
          src: 'vault-asset://vault/assets/2026/full.png',
          rawSrc: 'assets/2026/full.png',
          alt: '全宽截图',
          width: null
        })
      ])
    ])

    const md = serializeProseMirrorDocToMarkdown(doc)
    expect(md).toContain('<img src="assets/2026/arch.png" alt="系统架构图" width="75%" />')
    expect(md).toContain('![全宽截图](assets/2026/full.png)')

    // Round-trip back through markdownToTiptapHtml keeps width + vault-asset protocol intact
    const html = markdownToTiptapHtml(md)
    expect(html).toContain('src="vault-asset://vault/assets/2026/arch.png"')
    expect(html).toContain('alt="系统架构图"')
    expect(html).toContain('width="75%"')
  })
})

describe('Styled Publish Copy HTML Formatter', () => {
  it('injects theme-specific inline CSS safely while preserving table alignment and escaping title', () => {
    const rawHtml = sanitizeNoteHtml(
      '<h2>章节</h2><p>正文</p><table><thead><tr><th style="text-align: center">居中列</th></tr></thead><tbody><tr><td>数据</td></tr></tbody></table><button class="code-copy-btn">复制</button><script>alert(1)</script>',
      { vaultPreview: true }
    )
    const wechat = buildStyledPublishHtml(rawHtml, 'wechat', '发布<标题>')
    expect(wechat).toContain('#07c160')
    expect(wechat).toContain('text-align:center')
    expect(wechat).toContain('发布&lt;标题&gt;')
    expect(wechat).not.toContain('code-copy-btn')
    expect(wechat).not.toContain('<script>')

    const editorial = buildStyledPublishHtml(rawHtml, 'editorial')
    expect(editorial).toContain('#9a4f2c')
    expect(editorial).toContain('Songti SC')
  })
})
