import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
import {
  getRendererCacheBreakdown,
  runMemoryTrimHandlers
} from '../src/renderer/src/utils/cacheRegistry'
import {
  clearMarkdownPreviewCaches,
  renderMarkdownWithToc
} from '../src/renderer/src/utils/markdown'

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

  it('serves getLightStats, getConflictCount, listNotes, and FTS-accelerated getBacklinks fast & accurately', async () => {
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
      const full = await db.getStats()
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

  it('resolves multi-level folder hierarchies via recursive CTE and survives deep statement-cache reclamation', () => {
    const dir = makeTempVault()
    const db = new VaultDatabase(dir, 'PerfMac', { deferStartupBackup: true })
    try {
      const initialFolderCount = db.listFolders().length
      const root = db.createFolder('研发中心', null)
      const child = db.createFolder('架构组', root.id)
      const leaf = db.createFolder('性能优化专项', child.id)
      const outside = db.createFolder('行政归档', null)

      const perfTag = db.createOrGetTag('perf', '#3b82f6')
      const n1 = db.createNote({ title: '总纲', folderId: root.id, contentMd: '# 总纲' })
      const n2 = db.createNote({ title: '子模块', folderId: child.id, contentMd: '# 子模块 [[总纲]]' })
      const n3 = db.createNote({ title: '压测报告', folderId: leaf.id, contentMd: '# 压测报告' })
      db.addTagToNote(n1.id, perfTag.id)
      db.addTagToNote(n3.id, perfTag.id)
      db.createNote({ title: '外部文档', folderId: outside.id, contentMd: '# 外部文档' })

      const subtreeIds = db
        .listNotes({ folderId: root.id })
        .map((item) => item.id)
        .sort()
      expect(subtreeIds).toEqual([n1.id, n2.id, n3.id].sort())

      // Deep memory reclamation clears bounded prepared-statement caches and re-prepares seamlessly
      db.reclaimMemory('deep')

      expect(db.listFolders().length).toBe(initialFolderCount + 4)
      expect(db.listTags().some((t) => t.name === 'perf')).toBe(true)
      expect(db.getBacklinks(n1.id).map((b) => b.id)).toEqual([n2.id])
      expect(db.listNotes({ folderId: child.id }).map((item) => item.id).sort()).toEqual(
        [n2.id, n3.id].sort()
      )
    } finally {
      db.close()
    }
  })

  it('totals nested attachment and Git directories without synchronous filesystem calls', async () => {
    const root = makeTempVault()
    const db = new VaultDatabase(root, 'PerfMac', { deferStartupBackup: true })
    const assets = path.join(db.paths.assetsDir, 'nested')
    const gitObjects = path.join(root, '.git', 'objects')
    fs.mkdirSync(assets, { recursive: true })
    fs.mkdirSync(gitObjects, { recursive: true })
    fs.writeFileSync(path.join(assets, 'asset.bin'), Buffer.alloc(120))
    fs.writeFileSync(path.join(gitObjects, 'object'), Buffer.alloc(240))

    const readDir = vi.spyOn(fs, 'readdirSync')
    const stat = vi.spyOn(fs, 'statSync')
    try {
      const stats = await db.getStats()
      expect(stats.assetsBytes).toBe(120)
      expect(stats.gitBytes).toBe(240)
      expect(readDir).not.toHaveBeenCalled()
      expect(stat).not.toHaveBeenCalled()
    } finally {
      readDir.mockRestore()
      stat.mockRestore()
      db.close()
    }
  })

  it('caches compiled Markdown previews with defensive TOC copies and trims under gentle/deep memory pressure', () => {
    clearMarkdownPreviewCaches()
    const sample = '# 一级标题\n\n> [!TIP]\n> 高性能缓存提示\n\n```ts\nexport const ok = true\n```\n\n## 二级标题\n- [x] 已完成'
    const first = renderMarkdownWithToc(sample)
    expect(first.headings.length).toBe(2)
    expect(first.html).toContain('md-callout-tip')

    // Mutating caller headings array must never corrupt cached compilation results
    first.headings.push({ level: 3, text: '外部脏改', id: 'dirty', line: 99 })
    const second = renderMarkdownWithToc(sample)
    expect(second.html).toBe(first.html)
    expect(second.headings.length).toBe(2)

    for (let i = 0; i < 12; i++) {
      renderMarkdownWithToc(`# 文档 ${i}\n\n正文段落 ${i}，用于验证 LRU 容量裁剪。`)
    }

    const beforeTrim = getRendererCacheBreakdown().find((c) => c.id === 'markdown-preview')
    expect(beforeTrim).toBeDefined()
    expect(beforeTrim!.entries).toBeGreaterThan(10)

    runMemoryTrimHandlers('gentle')
    const afterGentle = getRendererCacheBreakdown().find((c) => c.id === 'markdown-preview')
    expect(afterGentle!.entries).toBeLessThan(beforeTrim!.entries)
    expect(afterGentle!.entries).toBeGreaterThan(0)

    runMemoryTrimHandlers('deep')
    const afterDeep = getRendererCacheBreakdown().find((c) => c.id === 'markdown-preview')
    expect(afterDeep!.entries).toBe(0)
  })

  it('keeps plugin prewarm separate from the entry chunk and memoizes editor/home props', () => {
    const rootDir = path.resolve(__dirname, '..')
    const mainEntrySrc = fs.readFileSync(path.join(rootDir, 'src/renderer/src/main.tsx'), 'utf8')
    expect(mainEntrySrc).toContain("from './ui/ConfirmDialog'")
    expect(mainEntrySrc).toContain("from './ui/Toast'")
    expect(mainEntrySrc).not.toMatch(/from ['"]\.\/ui['"]/) 

    const confirmSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/src/ui/ConfirmDialog.tsx'), 'utf8')
    expect(confirmSrc).toContain('{options !== null && (')

    const mainProcessSrc = fs.readFileSync(path.join(rootDir, 'src/main/index.ts'), 'utf8')
    expect(mainProcessSrc).toContain("handle('plugins:get-usage', () => pluginStore.getPluginUsage())")
    const prewarm = mainProcessSrc.match(/function refreshFrequentPluginWindows\([\s\S]*?\n\}/)?.[0]
    expect(prewarm).toMatch(/policy !== 'eco'\s*\? new Set\(pluginIds\.map\(/)
    expect(prewarm).toContain("'builtin.screenshot-pin:manager'")
    expect(prewarm).toContain('startupPluginPrewarmPending')
    const startup = mainProcessSrc.match(/function startStandalonePluginPrewarm\([\s\S]*?\n\}/)?.[0]
    expect(startup).toMatch(/if \(configStore\.getMemoryPolicy\(\) === 'performance' && pluginStore\?\.isPluginEnabled\('builtin\.screenshot-pin'\)\) \{\s+screenshotService\?\.prewarmCaptureOverlay\(\)/)

    const appSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/src/App.tsx'), 'utf8')
    expect(appSrc).toContain('currentNote={homeCurrentNote}')
    expect(appSrc).toContain('tabsBar={noteTabsBar}')
  })
})
