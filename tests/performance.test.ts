import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { EditorState } from '@tiptap/pm/state'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { VaultDatabase } from '../src/main/core/database'
import {
  clearCodeHighlightCache,
  codeHighlightPluginKey,
  createCodeHighlightPlugin
} from '../src/renderer/src/components/editor/codeHighlightPlugin'
import { detectCodeLanguage, lowlight } from '../src/renderer/src/components/editor/lowlightSetup'

const tempDirs: string[] = []
function makeTempVault(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-perf-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Performance & Incremental Hot-Path Guarantees', () => {
  it('registers aliases without duplicating canonical lowlight grammars', () => {
    const langs = lowlight.listLanguages()
    expect(langs.length).toBeLessThanOrEqual(30)
    expect(lowlight.registered('ts')).toBe(true)
    expect(lowlight.registered('mysql')).toBe(true)
    expect(lowlight.registered('py')).toBe(true)
    expect(lowlight.registered('sh')).toBe(true)
    expect(detectCodeLanguage('SELECT id FROM orders WHERE status = 1;')).toBe('sql')
    expect(detectCodeLanguage('{"a": 1, "b": [2, 3]}')).toBe('json')
  })

  it('updates code highlight decorations incrementally and cleans up converted code blocks', () => {
    clearCodeHighlightCache()
    const schema = getSchema([StarterKit])
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('Hello world')]),
      schema.node('codeBlock', { language: 'sql' }, [
        schema.text('SELECT id, name FROM users WHERE active = 1;')
      ]),
      schema.node('codeBlock', { language: 'ts' }, [
        schema.text('const count: number = 42;')
      ])
    ])

    let state = EditorState.create({
      doc,
      plugins: [createCodeHighlightPlugin('codeBlock')]
    })

    const initialDecos = codeHighlightPluginKey.getState(state)!.find()
    expect(initialDecos.length).toBeGreaterThan(6)

    // 1. Typing in the paragraph shifts positions cleanly without losing code block highlights
    state = state.apply(state.tr.insertText(' updated', 6))
    const afterParaEdit = codeHighlightPluginKey.getState(state)!.find()
    expect(afterParaEdit.length).toBe(initialDecos.length)

    // 2. Converting the first codeBlock back into a paragraph removes its stale hljs decorations
    const sqlBlockPos = state.doc.child(0).nodeSize
    const sqlBlockNode = state.doc.child(1)
    const beforeTsDecos = codeHighlightPluginKey
      .getState(state)!
      .find(sqlBlockPos + sqlBlockNode.nodeSize, state.doc.content.size)
    expect(beforeTsDecos.length).toBeGreaterThan(2)

    state = state.apply(
      state.tr.setBlockType(sqlBlockPos, sqlBlockPos + sqlBlockNode.nodeSize, schema.nodes.paragraph)
    )
    const remainingInConvertedPara = codeHighlightPluginKey
      .getState(state)!
      .find(sqlBlockPos, sqlBlockPos + sqlBlockNode.nodeSize)
    expect(remainingInConvertedPara.length).toBe(0)

    const remainingInTsBlock = codeHighlightPluginKey
      .getState(state)!
      .find(sqlBlockPos + sqlBlockNode.nodeSize, state.doc.content.size)
    expect(remainingInTsBlock.length).toBe(beforeTsDecos.length)
  })

  it('serves getLightStats, getConflictCount, listNotes, and FTS-accelerated getBacklinks fast & accurately', () => {
    const dir = makeTempVault()
    const db = new VaultDatabase(dir, 'PerfMac', { deferStartupBackup: true })
    try {
      const target = db.createNote({
        title: '系统架构设计',
        contentMd: '# 系统架构设计\n核心文档'
      })
      const linker = db.createNote({
        title: '会议纪要',
        contentMd: '参考 [[系统架构设计]] 中的同步方案。'
      })
      db.createNote({
        title: '无关笔记',
        contentMd: '这里没有双链。'
      })

      // Verify FTS-accelerated backlinks match Chinese titles accurately
      const backlinks = db.getBacklinks(target.id)
      expect(backlinks.map((b) => b.id)).toEqual([linker.id])

      // Verify lightweight stats counts match full stats counts
      const light = db.getLightStats()
      const full = db.getStats()
      expect(light.noteCount).toBe(full.noteCount)
      expect(light.folderCount).toBe(full.folderCount)
      expect(light.tagCount).toBe(full.tagCount)
      expect(light.conflictCount).toBe(full.conflictCount)
      expect(light.trashCount).toBe(full.trashCount)
      expect(db.getConflictCount()).toBe(full.conflictCount)

      // Verify updated note persists and updates FTS + summary cleanly in a single transaction
      const updated = db.updateNote(linker.id, {
        contentMd: '参考 [[系统架构设计]] 和新补充内容。'
      })
      expect(updated.revision).toBe(2)
      expect(updated.summary).toContain('新补充内容')
      expect(db.searchNotes('新补充内容').some((r) => r.note.id === linker.id)).toBe(true)

      // Benchmark 300 notes: getLightStats & listNotes should finish in single-digit ms
      for (let i = 0; i < 300; i++) {
        db.createNote({
          title: `压测笔记 ${i}`,
          contentMd: `# 标题 ${i}\n\n${'正文内容测试性能表现。'.repeat(40)}`
        })
      }
      const t0 = performance.now()
      const lightAfter = db.getLightStats()
      const lightMs = performance.now() - t0
      expect(lightAfter.noteCount).toBeGreaterThanOrEqual(303)
      expect(lightMs).toBeLessThan(20)

      const t1 = performance.now()
      const summaries = db.listNotes({ sortBy: 'updated_at' })
      const listMs = performance.now() - t1
      expect(summaries.length).toBe(lightAfter.noteCount)
      expect(listMs).toBeLessThan(80)
    } finally {
      db.close()
    }
  })
})
