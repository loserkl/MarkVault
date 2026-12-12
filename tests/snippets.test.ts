import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { VaultDatabase } from '../src/main/core/database'
import { serializeProseMirrorSelectionToMarkdown } from '../src/renderer/src/components/editor/markdownBridge'
import {
  createSlashCommands,
  matchSlashCommand
} from '../src/renderer/src/components/editor/slashCommands'
import { suggestSnippetName } from '../src/renderer/src/data/templates'

const tempDirs: string[] = []

function makeTempVault(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-snippets-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

const selectionSchema = getSchema([StarterKit, Highlight, TaskList, TaskItem])

describe('Snippet storage, privacy lock guard, and selection serialization', () => {
  it('saves snippets to 我的模板 with 模板 tag and enforces note lock protection', () => {
    const vault = makeTempVault()
    const db = new VaultDatabase(vault)
    try {
      const normal = db.createNote({
        title: '会议纪要',
        contentMd: '第一段\n\n- [ ] 整理**行动项**并同步[文档](https://example.com)'
      })
      const saved = db.saveSnippetAsTemplate(
        '行动项清单',
        '- [ ] 整理**行动项**并同步[文档](https://example.com)',
        normal.id
      )
      expect(saved.title).toBe('行动项清单')
      expect(saved.contentMd).toBe('- [ ] 整理**行动项**并同步[文档](https://example.com)')
      expect(saved.tags.some((t) => t.name === '模板')).toBe(true)

      const templates = db.listCustomTemplates()
      expect(templates.some((t) => t.id === saved.id)).toBe(true)

      // Lock a note and verify neither full template nor snippet can copy its content
      db.setLockPassword('secret-pass', 'hint')
      const secret = db.createNote({
        title: '机密备忘',
        contentMd: '高度敏感内容'
      })
      db.setNoteLocked(secret.id, true)

      expect(() =>
        db.saveSnippetAsTemplate('泄露片段', '高度敏感内容', secret.id)
      ).toThrow(/隐私保护|已加锁/)
      expect(() => db.saveNoteAsTemplate(secret.id)).toThrow(/隐私保护|已加锁/)
      expect(() => db.saveSnippetAsTemplate('空白', '   ')).toThrow(/为空/)
    } finally {
      db.close()
    }
  })

  it('serializes ProseMirror selection preserving links, emphasis, and lists', () => {
    const linkMark = selectionSchema.marks.link.create({ href: 'https://example.com' })
    const boldMark = selectionSchema.marks.bold.create()
    const italicMark = selectionSchema.marks.italic.create()

    const doc = selectionSchema.node('doc', null, [
      selectionSchema.node('paragraph', null, [
        selectionSchema.text('前缀 '),
        selectionSchema.text('重点', [boldMark]),
        selectionSchema.text(' 与 '),
        selectionSchema.text('斜体', [italicMark]),
        selectionSchema.text(' '),
        selectionSchema.text('参考链接', [linkMark])
      ]),
      selectionSchema.node('bulletList', null, [
        selectionSchema.node('listItem', null, [
          selectionSchema.node('paragraph', null, [
            selectionSchema.text('第一项 '),
            selectionSchema.text('强调', [boldMark])
          ])
        ]),
        selectionSchema.node('listItem', null, [
          selectionSchema.node('paragraph', null, [
            selectionSchema.text('第二项 '),
            selectionSchema.text('链接', [linkMark])
          ])
        ])
      ])
    ])

    // Inline selection inside first paragraph (from "重点" to end of paragraph)
    const p1 = doc.child(0)
    const inlineStart = 1 + '前缀 '.length
    const inlineEnd = 1 + p1.content.size
    const inlineMd = serializeProseMirrorSelectionToMarkdown(doc, inlineStart, inlineEnd)
    expect(inlineMd).toBe('**重点** 与 *斜体* [参考链接](https://example.com)')

    // Multi-block selection spanning paragraph + bullet list
    const fullMd = serializeProseMirrorSelectionToMarkdown(doc, inlineStart, doc.content.size)
    expect(fullMd).toContain('**重点** 与 *斜体* [参考链接](https://example.com)')
    expect(fullMd).toContain('- 第一项 **强调**')
    expect(fullMd).toContain('- 第二项 [链接](https://example.com)')
  })

  it('matches /片段 slash command and generates clean default snippet names', () => {
    const cmds = createSlashCommands({
      onOpenTableModal: () => {},
      onPickImage: () => {},
      onOpenSnippetPicker: () => {}
    })
    const snippetCmd = cmds.find((c) => c.id === 'snippet')
    expect(snippetCmd).toBeDefined()
    expect(matchSlashCommand('片段', snippetCmd!)).toBe(true)
    expect(matchSlashCommand('pd', snippetCmd!)).toBe(true)
    expect(matchSlashCommand('snippet', snippetCmd!)).toBe(true)

    expect(suggestSnippetName('## **行动清单** [详情](https://a.com)\n- [ ] 第一项')).toBe(
      '行动清单 详情'
    )
    expect(suggestSnippetName('- [ ] 跟进评审结论')).toBe('跟进评审结论')
    expect(suggestSnippetName('   ')).toBe('常用片段')
  })
})
