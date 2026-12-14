import { describe, expect, it, vi } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { EditorState } from '@tiptap/pm/state'
import { history, undo, redo } from '@tiptap/pm/history'
import { NoteTable } from '../src/renderer/src/components/editor/noteTable'
import { serializeProseMirrorDocToMarkdown } from '../src/renderer/src/components/editor/markdownBridge'
import { extractHeadingsFromMarkdown } from '../src/renderer/src/utils/markdownLight'
import { buildOutlineTree } from '../src/renderer/src/utils/outline'
import { createProseMirrorSectionMoveTransaction } from '../src/renderer/src/utils/proseMirrorSectionMove'
import {
  computeSectionMoveAvailability,
  moveMarkdownSection
} from '../src/renderer/src/utils/sectionMove'

const pmSchema = getSchema([StarterKit, NoteTable, TableRow, TableHeader, TableCell])

describe('Outline section moving (Markdown & ProseMirror)', () => {
  it('moves 结论 before 讨论 along with its body, table, and subheadings, and roundtrips cleanly', () => {
    const md = [
      '# 项目复盘',
      '',
      '前言段落。',
      '',
      '## 讨论',
      '',
      '讨论正文。',
      '',
      '### 讨论细节',
      '',
      '- 观点 A',
      '',
      '## 结论',
      '',
      '| 指标 | 结果 |',
      '| --- | --- |',
      '| 延迟 | 18ms |',
      '',
      '### 后续行动',
      '',
      '落地验证。'
    ].join('\n')

    const headings = extractHeadingsFromMarkdown(md)
    expect(headings.map((h) => h.text)).toEqual([
      '项目复盘',
      '讨论',
      '讨论细节',
      '结论',
      '后续行动'
    ])

    const tree = buildOutlineTree(headings)
    const avail = computeSectionMoveAvailability(tree)
    // Root H1 has no siblings
    expect(avail[0]).toMatchObject({ canMoveUp: false, canMoveDown: false })
    // 讨论 is first H2 sibling -> can only move down
    expect(avail[1]).toMatchObject({ canMoveUp: false, canMoveDown: true, nextSiblingIndex: 3 })
    // 讨论细节 is sole child of 讨论 -> disabled both ways
    expect(avail[2]).toMatchObject({ canMoveUp: false, canMoveDown: false })
    // 结论 is last H2 sibling -> can only move up
    expect(avail[3]).toMatchObject({ canMoveUp: true, canMoveDown: false, prevSiblingIndex: 1 })

    // Move 结论 (index 3) up before 讨论 (index 1)
    const movedUp = moveMarkdownSection(md, 3, 'up')
    expect(movedUp.changed).toBe(true)
    if (!movedUp.changed) return

    expect(movedUp.movedHeadingIndex).toBe(1)
    const nextHeadings = extractHeadingsFromMarkdown(movedUp.markdown)
    expect(nextHeadings.map((h) => h.text)).toEqual([
      '项目复盘',
      '结论',
      '后续行动',
      '讨论',
      '讨论细节'
    ])
    // Table and subheading stayed attached to 结论
    expect(movedUp.markdown.indexOf('| 延迟 | 18ms |')).toBeLessThan(
      movedUp.markdown.indexOf('## 讨论')
    )
    expect(movedUp.markdown.indexOf('### 后续行动')).toBeLessThan(
      movedUp.markdown.indexOf('## 讨论')
    )

    // Move 结论 (now index 1) back down -> byte-for-byte identical original Markdown
    const movedBack = moveMarkdownSection(movedUp.markdown, movedUp.movedHeadingIndex, 'down')
    expect(movedBack.changed).toBe(true)
    if (!movedBack.changed) return
    expect(movedBack.markdown).toBe(md)
    expect(movedBack.movedHeadingIndex).toBe(3)
  })

  it('handles duplicate Chinese headings, skipped levels, and ignores fake headings inside code/math fences', () => {
    const md = [
      '# 总纲',
      '',
      '### 重复章节',
      '',
      '```markdown',
      '## 伪标题不应出现在大纲',
      '### 也不应截断章节',
      '```',
      '',
      '$$',
      '# 数学块中的井号注释',
      '$$',
      '',
      '##### 跳级子标题',
      '',
      '第一节独有正文。',
      '',
      '### 重复章节',
      '',
      '第二节独有正文。'
    ].join('\n')

    const headings = extractHeadingsFromMarkdown(md)
    expect(headings.map((h) => `${h.level}:${h.text}`)).toEqual([
      '1:总纲',
      '3:重复章节',
      '5:跳级子标题',
      '3:重复章节'
    ])

    // Move second "重复章节" (index 3, last section) up before first "重复章节" (index 1)
    const res = moveMarkdownSection(md, 3, 'up')
    expect(res.changed).toBe(true)
    if (!res.changed) return

    expect(res.movedHeadingIndex).toBe(1)
    expect(res.markdown.indexOf('第二节独有正文。')).toBeLessThan(
      res.markdown.indexOf('## 伪标题不应出现在大纲')
    )
    expect(res.markdown.indexOf('##### 跳级子标题')).toBeGreaterThan(
      res.markdown.indexOf('第二节独有正文。')
    )
    expect(res.markdown.indexOf('# 数学块中的井号注释')).toBeGreaterThan(
      res.markdown.indexOf('第二节独有正文。')
    )

    // Trying to move index 1 up again (now first sibling under 总纲) returns changed: false
    expect(moveMarkdownSection(res.markdown, 1, 'up').changed).toBe(false)
  })

  it('swaps ProseMirror sections in a single undoable transaction preserving tables, subheadings, and trailing paragraph', () => {
    const table = pmSchema.node('table', null, [
      pmSchema.node('tableRow', null, [
        pmSchema.node('tableHeader', null, [
          pmSchema.node('paragraph', null, [pmSchema.text('列1')])
        ]),
        pmSchema.node('tableHeader', null, [
          pmSchema.node('paragraph', null, [pmSchema.text('列2')])
        ])
      ]),
      pmSchema.node('tableRow', null, [
        pmSchema.node('tableCell', null, [
          pmSchema.node('paragraph', null, [pmSchema.text('值1')])
        ]),
        pmSchema.node('tableCell', null, [
          pmSchema.node('paragraph', null, [pmSchema.text('值2')])
        ])
      ])
    ])

    const doc = pmSchema.node('doc', null, [
      pmSchema.node('heading', { level: 2 }, [pmSchema.text('讨论')]),
      pmSchema.node('paragraph', null, [pmSchema.text('讨论内容')]),
      pmSchema.node('heading', { level: 2 }, [pmSchema.text('结论')]),
      table,
      pmSchema.node('heading', { level: 3 }, [pmSchema.text('结论子节')]),
      pmSchema.node('paragraph', null, [pmSchema.text('最终收尾')]),
      // Synthetic trailing empty paragraph (TrailingNode)
      pmSchema.node('paragraph')
    ])

    const initialMd = serializeProseMirrorDocToMarkdown(doc)
    let state = EditorState.create({ doc, plugins: [history()] })

    // Move 结论 (index 1) up before 讨论 (index 0)
    const moveRes = createProseMirrorSectionMoveTransaction(state, 1, 'up')
    expect(moveRes).not.toBeNull()
    if (!moveRes) return

    state = state.apply(moveRes.tr)
    expect(moveRes.movedHeadingIndex).toBe(0)
    // Selection moved inside the moved heading "结论"
    expect(state.selection.$from.parent.type.name).toBe('heading')
    expect(state.selection.$from.parent.textContent).toBe('结论')

    const swappedMd = serializeProseMirrorDocToMarkdown(state.doc)
    expect(swappedMd.indexOf('## 结论')).toBeLessThan(swappedMd.indexOf('## 讨论'))
    expect(swappedMd.indexOf('| 值1 | 值2 |')).toBeLessThan(swappedMd.indexOf('## 讨论'))
    expect(swappedMd.indexOf('### 结论子节')).toBeLessThan(swappedMd.indexOf('## 讨论'))
    // Trailing empty paragraph stayed at document end, not wedged between 结论 and 讨论
    expect(state.doc.lastChild?.type.name).toBe('paragraph')
    expect(state.doc.lastChild?.content.size).toBe(0)

    // Single Undo restores exact original document
    const didUndo = undo(state, (tr) => {
      state = state.apply(tr)
    })
    expect(didUndo).toBe(true)
    expect(serializeProseMirrorDocToMarkdown(state.doc)).toBe(initialMd)

    // Single Redo reapplies exact swapped order
    const didRedo = redo(state, (tr) => {
      state = state.apply(tr)
    })
    expect(didRedo).toBe(true)
    expect(serializeProseMirrorDocToMarkdown(state.doc)).toBe(swappedMd)
  })

  it('loads Markdown outline actions without initializing ProseMirror state', async () => {
    vi.resetModules()
    const loadState = vi.fn(() => {
      throw new Error('Markdown outline actions must not load the rich editor')
    })
    vi.doMock('@tiptap/pm/state', loadState)
    try {
      const outline = await import('../src/renderer/src/utils/sectionMove')
      expect(outline.moveMarkdownSection('# A\n# B', 1, 'up')).toMatchObject({
        changed: true,
        markdown: '# B\n# A'
      })
      expect(loadState).not.toHaveBeenCalled()
    } finally {
      vi.doUnmock('@tiptap/pm/state')
      vi.resetModules()
    }
  })
})
