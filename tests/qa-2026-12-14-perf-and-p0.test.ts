import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearMarkdownPreviewCaches, renderMarkdownChunksWithToc } from '../src/renderer/src/utils/markdown'
import { VaultDatabase } from '../src/main/core/database'
import {
  clearAiConversations,
  deleteAiConversation,
  getAiConversation,
  listAiConversations,
  saveAiConversation,
  updateAiConversationMeta
} from '../src/main/core/aiHistoryStore'

const ROOT = path.resolve(__dirname, '..')
const tempDirs: string[] = []
function makeTempDir(prefix = 'mv-qa14-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  clearMarkdownPreviewCaches()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('2026-12-14 QA Audit P0 Bug Fixes & P1 Performance Regressions', () => {
  it('P0-1: changes versionKey on equal-length Mermaid edits for both single-chunk and multi-chunk docs', () => {
    const shortA = '# 图表\n\n```mermaid\ngraph LR\n  A --> B\n```\n'
    const shortB = '# 图表\n\n```mermaid\ngraph LR\n  A --> C\n```\n'
    expect(shortA.length).toBe(shortB.length)
    const rA = renderMarkdownChunksWithToc(shortA)
    const rB = renderMarkdownChunksWithToc(shortB)
    expect(rA.versionKey).not.toBe(rB.versionKey)

    const filler = Array.from({ length: 160 }, (_, i) => `## Section ${i}\n\n${'内容段落测试文本。'.repeat(18)}`).join('\n\n')
    const longA = `${filler}\n\n## Mermaid\n\n\`\`\`mermaid\ngraph TD\n  Start --> Alpha\n\`\`\`\n`
    const longB = `${filler}\n\n## Mermaid\n\n\`\`\`mermaid\ngraph TD\n  Start --> Bravo\n\`\`\`\n`
    expect(longA.length).toBe(longB.length)
    const lA = renderMarkdownChunksWithToc(longA)
    const lB = renderMarkdownChunksWithToc(longB)
    expect(lA.chunks.length).toBeGreaterThan(1)
    expect(lA.versionKey).not.toBe(lB.versionKey)
  })

  it('P1-2 & P1-6: writes clean-shutdown sentinel on close, still self-heals external corruption, and flushes debounced large-note FTS on search', async () => {
    const dir = makeTempDir('mv-db-opt-')
    const db1 = new VaultDatabase(dir, 'qa-mac', { deferStartupBackup: true })
    const bigBody = `# 超长笔记\n\n${'本地优先知识库性能压测内容。'.repeat(700)}\n\n初始关键词 InitLargeToken`
    const note = db1.createNote({ title: '大文档', contentMd: bigBody })

    // Large-note update (>12KB) debounces FTS rebuild, yet searchNotes() flushes immediately and finds the new token
    const updatedBody = `${bigBody}\n\n新增关键词 FreshDebouncedFtsToken999`
    db1.updateNote(note.id, { contentMd: updatedBody })
    const hits = db1.searchNotes('FreshDebouncedFtsToken999')
    expect(hits.some((h) => h.note.id === note.id)).toBe(true)

    // Lightweight metadata lookup matches note without full content_md fetch
    const meta = db1.getNoteTargetMeta(note.id)
    expect(meta).toEqual({
      id: note.id,
      title: '大文档',
      revision: 2,
      isDeleted: false,
      isLocked: false
    })

    // Clean close writes sentinel; reopen consumes sentinel cleanly and preserves all data
    const sentinelPath = path.join(db1.paths.localDir, '.clean-shutdown.json')
    db1.close()
    expect(fs.existsSync(sentinelPath)).toBe(true)

    const db2 = new VaultDatabase(dir, 'qa-mac', { deferStartupBackup: true })
    expect(fs.existsSync(sentinelPath)).toBe(false)
    expect(db2.getNote(note.id)?.contentMd).toContain('FreshDebouncedFtsToken999')

    // Create a local backup (and remove initial empty snapshot) to verify corruption self-healing despite sentinel
    db2.createLocalBackup()
    db2.close()
    expect(fs.existsSync(sentinelPath)).toBe(true)
    if (fs.existsSync(db2.paths.snapshotDb)) fs.unlinkSync(db2.paths.snapshotDb)

    // Corrupt working.sqlite externally (mtime/size changes -> sentinel rejects skip -> quick_check quarantines & recovers!)
    fs.writeFileSync(db2.paths.workingDb, 'NOT_A_VALID_SQLITE_FILE_CORRUPTED')
    const db3 = new VaultDatabase(dir, 'qa-mac', { deferStartupBackup: true })
    expect(db3.getNote(note.id)?.title).toBe('大文档')
    expect(fs.readdirSync(db2.paths.localDir).some((f) => f.startsWith('working.corrupted-'))).toBe(true)
    db3.close()
  })

  it('P1-7: aiHistoryStore serves cached reads accurately and stays coherent across all mutations', () => {
    const dir = makeTempDir('mv-ai-cache-')
    expect(listAiConversations(dir)).toEqual([])

    const saved = saveAiConversation(dir, {
      id: 'conv-1',
      title: '性能优化讨论',
      noteId: 'note-1',
      noteTitle: '架构文档',
      pinned: false,
      createdAt: 1000,
      updatedAt: 2000,
      messages: [
        { id: 'm1', role: 'user', content: '如何消除卡顿？', createdAt: 1000 },
        { id: 'm2', role: 'assistant', content: '减少同步主线程阻塞。', createdAt: 2000 }
      ]
    })
    expect(saved?.id).toBe('conv-1')
    expect(listAiConversations(dir, { noteId: 'note-1' })).toHaveLength(1)
    expect(getAiConversation(dir, 'conv-1')?.messages).toHaveLength(2)

    const renamed = updateAiConversationMeta(dir, 'conv-1', { title: '已重命名', pinned: true })
    expect(renamed?.title).toBe('已重命名')
    expect(renamed?.pinned).toBe(true)
    expect(listAiConversations(dir)[0].title).toBe('已重命名')

    expect(deleteAiConversation(dir, 'conv-1')).toBe(true)
    expect(listAiConversations(dir)).toEqual([])

    saveAiConversation(dir, {
      id: 'conv-2',
      title: '第二条',
      noteId: 'note-2',
      noteTitle: null,
      pinned: false,
      createdAt: 3000,
      updatedAt: 3000,
      messages: [{ id: 'm3', role: 'user', content: 'hello', createdAt: 3000 }]
    })
    expect(clearAiConversations(dir)).toBe(1)
    expect(listAiConversations(dir)).toEqual([])
  })

  it('enforces P0-2..P0-7 and P1 architectural invariants across main & renderer source files', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/index.ts'), 'utf8')
    const folderSearchSrc = fs.readFileSync(path.join(ROOT, 'src/main/plugins/folderSearchService.ts'), 'utf8')
    const aiPanelSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/AiAssistantPanel.tsx'), 'utf8')
    const aiMdSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/ai/AiMarkdownRenderer.tsx'), 'utf8')
    const mdEditorSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/MarkdownEditor.tsx'), 'utf8')
    const clipToolSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/workbench/ClipboardHistoryTool.tsx'), 'utf8')
    const hostSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/StandalonePluginHost.tsx'), 'utf8')
    const cmSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/editor/useCodeMirror.ts'), 'utf8')
    const quickSearchSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/QuickSearchModal.tsx'), 'utf8')
    const noteListSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/components/NoteListPanel.tsx'), 'utf8')

    // P0-2: get-state awaits pending clipboard sync
    expect(mainSrc).toContain('await clipboardHistoryService?.awaitPendingSync(')
    // P0-3: shared plugin min-size helper used in both cross-display & clampWindowToDisplay
    expect(mainSrc).toContain('function getStandalonePluginMinSize(')
    expect(mainSrc).toContain('getStandalonePluginMinSize(entry.pluginId)')
    // P0-4: folderSearchService cancels superseded builds and checks generation staleness
    expect(folderSearchSrc).toContain('prev.cancel()')
    expect(folderSearchSrc).toContain('if (!isStale())')
    // P0-5: standby TTL is longer in performance (300s) than balanced (120s)
    expect(mainSrc).toContain("policy === 'performance' ? 300_000 : 120_000")
    // P0-6 & P1-7: AiAssistantPanel gates background work on isPanelVisible & persists directly without state-updater side effect
    expect(aiPanelSrc).toContain('const isPanelVisible = open || wideModalOpen')
    expect(aiPanelSrc).toContain('if (!isPanelVisible) return')
    expect(aiPanelSrc).toContain('export default React.memo(AiAssistantPanel)')
    // P0-7 & P1-8: NoteTitleInput debounced emit passes ownedNoteIdRef.current and documentHeading is memoized
    expect(mdEditorSrc).toContain('onChangeRef.current(next, ownedNoteIdRef.current)')
    expect(mdEditorSrc).toContain('const documentHeading = useMemo(() => {')
    expect(mdEditorSrc).toContain('open={inspectorOpen && inspectorTab === \'ai\'}')
    // P1-1: mainWindow focus does NOT re-spawn prewarm windows every focus; uses lightweight getNoteTargetMeta
    const focusHandler = mainSrc.match(/mainWindow\.on\('focus', \(\) => \{[\s\S]*?\n  \}\)/)?.[0] ?? ''
    expect(focusHandler).not.toContain('prewarmStandalonePluginStandby()')
    expect(mainSrc).toContain('activeDb!.getNoteTargetMeta(noteId)')
    // P1-5: 1-rAF warm reveal path in StandalonePluginHost
    expect(hostSrc).toContain('warmReveal={revealRevision > 0}')
    // P1-9: chunked throttled AI markdown streaming
    expect(aiMdSrc).toContain('renderMarkdownChunksWithToc')
    expect(aiMdSrc).toContain('const AiMarkdownChunk = React.memo')
    // P1-10: ClipboardHistoryTool gates subscription & timer on isWindowVisible and caches smartKind
    expect(clipToolSrc).toContain('smartKindCacheRef')
    expect(clipToolSrc).toContain('const filterChipDefs = useMemo(')
    // P1-11: QuickSearchModal & NoteListPanel progressive rendering caps
    expect(quickSearchSrc).toContain('visibleRowLimit')
    expect(noteListSrc).toContain('flatVisibleLimit')
    // P1-12: Split scroll-sync targets actual article.markdown-preview & versionKey
    expect(cmSrc).toContain("previewEl.querySelector<HTMLElement>('article.markdown-preview')")
    expect(cmSrc).toContain('cache.versionKey !== versionKey')
  })
})
