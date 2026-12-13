import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { MemoryManager } from '../src/main/core/memoryManager'
import { OcrSessionStore } from '../src/main/plugins/ocrSessionStore'
import {
  getRendererCacheBreakdown,
  runMemoryTrimHandlers
} from '../src/renderer/src/utils/cacheRegistry'
import { clearWikiPreviewCache, fetchWikiPreview } from '../src/renderer/src/utils/wikiPreviewCache'

const tempDirs: string[] = []
function makeTempDir(prefix = 'mv-b2-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  clearWikiPreviewCache()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Batch 2: Restrict gentle trim to cold caches & protect foreground work', () => {
  it('separates auto gentle/sleep/deep paths from manual HTTP cache clear and runs main-process V8 GC only on deep', async () => {
    const clearSessionCaches = vi.fn(async (_clearHttp: boolean) => undefined)
    const clearFolderSearchCache = vi.fn(async () => 3)
    const triggerMainGc = vi.fn(() => true)
    const dispatchRendererTrim = vi.fn()
    const reclaimDatabaseMemory = vi.fn(() => 2)
    const trimScreenshotHistory = vi.fn(() => 0)
    const trimClipboardHistory = vi.fn(() => 0)

    const mgr = new MemoryManager({
      getAppMetrics: () => [{ type: 'Browser', workingSetSizeKb: 250_000 }],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => 2,
      getScreenshotMemoryStats: () => ({ historyCount: 2, historyBytes: 1024, activePinCount: 0 }),
      reclaimDatabaseMemory,
      clearSessionCaches,
      clearFolderSearchCache,
      destroyIdleAuxWindows: () => false,
      triggerMainGc,
      trimScreenshotHistory,
      trimClipboardHistory,
      notifyRendererTrim: () => undefined,
      dispatchRendererTrim
    })

    // 1) Auto gentle idle trim: reclaims folder search cache, does NOT clear HTTP cache, does NOT run main V8 GC
    const gentleIdle = await mgr.release('gentle', 'idle', 'all')
    expect(clearFolderSearchCache).toHaveBeenCalledTimes(1)
    expect(clearSessionCaches).not.toHaveBeenCalled()
    expect(triggerMainGc).not.toHaveBeenCalled()
    expect(dispatchRendererTrim).toHaveBeenLastCalledWith(
      'gentle',
      expect.objectContaining({ reason: 'idle', hiddenWindowsOnly: false })
    )
    expect(gentleIdle.actions).toContain('回收目录搜索缓存（3 项）')

    // 2) Auto deep pressure trim: still leaves defaultSession HTTP cache to manual cleanup, DOES run main V8 GC after countable caches
    clearFolderSearchCache.mockClear()
    const deepAuto = await mgr.release('deep', 'pressure', 'all')
    expect(clearFolderSearchCache).toHaveBeenCalledTimes(1)
    expect(clearSessionCaches).not.toHaveBeenCalled()
    expect(triggerMainGc).toHaveBeenCalledTimes(1)
    expect(deepAuto.actions).toContain('触发主进程 V8 GC')

    // 3) Manual settings "清理缓存" (`deep / manual / caches`): clears HTTP cache, folder search cache, SQLite, renderer caches; never touches history
    clearFolderSearchCache.mockClear()
    clearSessionCaches.mockClear()
    trimScreenshotHistory.mockClear()
    trimClipboardHistory.mockClear()
    const manualCaches = await mgr.release('deep', 'manual', 'caches')
    expect(clearFolderSearchCache).toHaveBeenCalledTimes(1)
    expect(clearSessionCaches).toHaveBeenCalledExactlyOnceWith(true)
    expect(trimScreenshotHistory).not.toHaveBeenCalled()
    expect(trimClipboardHistory).not.toHaveBeenCalled()
    expect(manualCaches.actions).toContain('清理 Chromium 默认会话网络缓存')
  })

  it('retains up to 40 unexpired hot wiki previews across gentle trim with zero duplicate IPC queries and clears on deep', async () => {
    const previewByTitle = vi.fn(async (title: string) => ({
      id: `note-${title}`,
      folderId: null,
      title,
      summary: `Summary for ${title}`,
      wordCount: 10,
      isPinned: false,
      isFavorite: false,
      isLocked: false,
      isConflictCopy: false,
      conflictSourceId: null,
      isDeleted: false,
      deletedAt: null,
      createdAt: 1,
      updatedAt: 1,
      updatedBy: 'test',
      tags: []
    }))
    ;(globalThis as { window?: unknown }).window = {
      api: { previewNoteByTitle: previewByTitle }
    }

    try {
      clearWikiPreviewCache()
      // Populate 50 unexpired previews (titles 0..49)
      for (let i = 0; i < 50; i++) {
        await fetchWikiPreview(`双链-${i}`)
      }
      expect(previewByTitle).toHaveBeenCalledTimes(50)

      // Gentle trim trims LRU down to 40 hot previews (retains 10..49, evicts 0..9)
      runMemoryTrimHandlers('gentle')
      const afterGentle = getRendererCacheBreakdown().find((c) => c.id === 'wiki-preview')
      expect(afterGentle?.entries).toBe(40)

      // Re-fetching the 40 newest hot previews must cause ZERO duplicate IPC queries
      previewByTitle.mockClear()
      for (let i = 10; i < 50; i++) {
        const res = await fetchWikiPreview(`双链-${i}`)
        expect(res?.title).toBe(`双链-${i}`)
      }
      expect(previewByTitle).toHaveBeenCalledTimes(0)

      // Deep trim clears all previews
      runMemoryTrimHandlers('deep')
      expect(getRendererCacheBreakdown().find((c) => c.id === 'wiki-preview')?.entries).toBe(0)
    } finally {
      delete (globalThis as { window?: unknown }).window
    }
  })

  it('records next autosave and search latency after gentle SQLite trim', async () => {
    const dir = makeTempDir('mv-b2-sql-')
    const db = new VaultDatabase(dir, 'test-device', { deferStartupBackup: true })
    try {
      const note = db.createNote({
        title: '温和回收重建测试',
        contentMd: '# 标题\n\n包含关键词 GentleSqliteRebuildCheck 的正文内容。'
      })

      const mgr = new MemoryManager({
        getAppMetrics: () => [{ type: 'Browser', workingSetSizeKb: 120_000 }],
        getProcessMemoryUsage: () => process.memoryUsage(),
        getWindowCount: () => 1,
        getScreenshotMemoryStats: () => ({ historyCount: 0, historyBytes: 0, activePinCount: 0 }),
        reclaimDatabaseMemory: (mode) => db.reclaimMemory(mode),
        clearSessionCaches: async () => undefined,
        destroyIdleAuxWindows: () => false,
        trimScreenshotHistory: () => 0,
        notifyRendererTrim: () => undefined
      })

      await mgr.release('gentle', 'idle', 'all')

      const tSave = performance.now()
      db.updateNote(note.id, { contentMd: '# 标题\n\n更新后的正文 GentleSqliteRebuildCheck' })
      mgr.recordPostTrimDbLatency('save', performance.now() - tSave)

      const tSearch = performance.now()
      const hits = db.searchNotes('GentleSqliteRebuildCheck')
      mgr.recordPostTrimDbLatency('search', performance.now() - tSearch)

      expect(hits).toHaveLength(1)
      const samples = mgr.getPostTrimDbLatencies()
      expect(samples).toHaveLength(1)
      expect(samples[0].mode).toBe('gentle')
      expect(samples[0].nextSaveMs).not.toBeNull()
      expect(samples[0].nextSearchMs).not.toBeNull()
      expect(samples[0].nextSaveMs!).toBeGreaterThanOrEqual(0)
      expect(samples[0].nextSearchMs!).toBeGreaterThanOrEqual(0)
    } finally {
      db.close()
    }
  })

  it('backs OCR history images with verified readable session files and refuses eviction when backing fails', async () => {
    const dir = makeTempDir('mv-b2-ocr-')
    const store = new OcrSessionStore(dir)
    const png1 = `data:image/png;base64,${Buffer.from('ocr-image-1-payload').toString('base64')}`
    const png2 = `data:image/png;base64,${Buffer.from('ocr-orig-crop-source').toString('base64')}`

    // Put & verify readable
    const put1 = store.putImageDataUrl('ocr_item_1', png1)
    const put2 = store.putImageDataUrl('ocr_orig_1', png2)
    expect(put1.ok).toBe(true)
    expect(put2.ok).toBe(true)
    expect(store.verifyReadable('ocr_item_1')).toBe(true)
    expect(await store.getImageDataUrl('ocr_item_1')).toBe(png1)
    expect(await store.getImageDataUrl('ocr_orig_1')).toBe(png2)
    expect(store.getDiskBytes()).toBeGreaterThan(0)

    // Simulated write failure returns ok: false so OcrTool retains inline image
    const origWrite = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation((p, d, o) => {
      if (String(p).includes('ocr_fail')) throw new Error('ENOSPC simulated OCR store failure')
      return origWrite.call(fs, p, d, o as fs.WriteFileOptions)
    })
    expect(store.putImageDataUrl('ocr_fail', png1)).toEqual({ ok: false, bytes: 0 })
    expect(store.verifyReadable('ocr_fail')).toBe(false)

    // Delete specific keys & full session cleanup
    store.deleteKeys(['ocr_item_1'])
    expect(store.verifyReadable('ocr_item_1')).toBe(false)
    expect(store.verifyReadable('ocr_orig_1')).toBe(true)
    store.clearAllSync()
    expect(store.getDiskBytes()).toBe(0)
    expect(store.verifyReadable('ocr_orig_1')).toBe(false)
  })

  it('enforces renderer cold-trim invariants across App, main, ClipboardHistoryTool, FolderSearchTool, and OcrTool', () => {
    const root = path.resolve(__dirname, '..')

    // 1. App.tsx: no duplicate clearWikiPreviewCache() in onMemoryTrim; Blink cache gated by mode/visibility
    const appSrc = fs.readFileSync(path.join(root, 'src/renderer/src/App.tsx'), 'utf8')
    const appTrimBlock = appSrc.match(/const unsubMemoryTrim = window\.api\.onMemoryTrim\([\s\S]*?\n    \}\)/)?.[0]
    expect(appTrimBlock).toBeTruthy()
    expect(appTrimBlock).not.toContain('clearWikiPreviewCache()')
    expect(appTrimBlock).toContain('clearBlinkCache')
    expect(appTrimBlock).toContain("mode === 'deep' || document.visibilityState === 'hidden'")
    // Vault switch / reload still clear wikiPreviewCache
    expect(appSrc).toContain('clearWikiPreviewCache()')

    // 2. main.tsx: auxiliary window Blink cache also gated by mode/visibility
    const mainEntrySrc = fs.readFileSync(path.join(root, 'src/renderer/src/main.tsx'), 'utf8')
    expect(mainEntrySrc).toContain('clearBlinkCache')
    expect(mainEntrySrc).toContain("mode === 'deep' || document.visibilityState === 'hidden'")

    // 3. ClipboardHistoryTool: preserves active visible preview, skips fetch when hidden, cancels in-flight
    const clipToolSrc = fs.readFileSync(
      path.join(root, 'src/renderer/src/components/workbench/ClipboardHistoryTool.tsx'),
      'utf8'
    )
    expect(clipToolSrc).toContain("id: 'clipboard-split-full-images'")
    expect(clipToolSrc).toContain('isWindowVisibleRef.current && selectedImageIdRef.current')
    expect(clipToolSrc).toContain('if (!isWindowVisible || !selectedImageId || cachedSelectedFullImage)')
    expect(clipToolSrc).toContain('fullImageFetchSeqRef.current')

    // 4. FolderSearchTool: preserves query and IME composition on unfocused deep trim, releases only results
    const searchToolSrc = fs.readFileSync(
      path.join(root, 'src/renderer/src/components/workbench/FolderSearchTool.tsx'),
      'utf8'
    )
    const searchTrimBlock = searchToolSrc.match(/id: 'folder-search-results'[\s\S]*?\n    \}\)/)?.[0]
    expect(searchTrimBlock).toBeTruthy()
    expect(searchTrimBlock).not.toContain('resetSearch()')
    expect(searchTrimBlock).toContain('!composingRef.current')
    expect(searchTrimBlock).toContain('setResultsEvicted(true)')

    // 5. OcrTool: never wipes history array on trim; verifies backing before eviction; uses thumbnails in list
    const ocrToolSrc = fs.readFileSync(
      path.join(root, 'src/renderer/src/components/workbench/OcrTool.tsx'),
      'utf8'
    )
    const ocrTrimBlock = ocrToolSrc.match(/id: 'workbench-ocr-history'[\s\S]*?\n    \}\)/)?.[0]
    expect(ocrTrimBlock).toBeTruthy()
    expect(ocrTrimBlock).not.toContain('setHistory([])')
    expect(ocrToolSrc).toContain('ocrSessionCacheVerify')
    expect(ocrToolSrc).toContain('ocrSessionCachePut')
    expect(ocrToolSrc).toContain('item.thumbnail || item.image')
  })
})
