import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MemoryTrimWindowReceipt } from '../src/shared/types'
import { MemoryManager } from '../src/main/core/memoryManager'

afterEach(() => {
  vi.useRealTimers()
})

describe('Batch 4: Reclaim receipts, 1s/5s working-set observations, and separate accounting', () => {
  it('assigns unique requestIds, aggregates ok/closed/timeout/error receipts, and separates actions, cache eviction, disk blobs, and signed working-set deltas', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))

    let mainKb = 150_000
    let rendererKb = 350_000
    let gpuKb = 80_000
    let windowCount = 3

    const receiptsToReturn: MemoryTrimWindowReceipt[] = [
      {
        webContentsId: 1,
        windowRole: '主窗口',
        windowVisible: true,
        status: 'ok',
        durationMs: 4.2,
        beforeEntries: 120,
        afterEntries: 40,
        evictedEntries: 80,
        beforeApproxBytes: 240_000,
        afterApproxBytes: 80_000,
        evictedApproxBytes: 160_000,
        blinkCacheCleared: false
      },
      {
        webContentsId: 2,
        windowRole: '独立插件：剪贴板历史',
        windowVisible: false,
        status: 'closed',
        durationMs: 1.5,
        beforeEntries: 0,
        afterEntries: 0,
        evictedEntries: 0,
        beforeApproxBytes: 0,
        afterApproxBytes: 0,
        evictedApproxBytes: 0,
        blinkCacheCleared: false
      },
      {
        webContentsId: 3,
        windowRole: '独立插件：文件搜索',
        windowVisible: false,
        status: 'timeout',
        durationMs: 450,
        beforeEntries: 0,
        afterEntries: 0,
        evictedEntries: 0,
        beforeApproxBytes: 0,
        afterApproxBytes: 0,
        evictedApproxBytes: 0,
        blinkCacheCleared: false
      },
      {
        webContentsId: 4,
        windowRole: '桌面小工具',
        windowVisible: false,
        status: 'error',
        durationMs: 2.1,
        beforeEntries: 10,
        afterEntries: 10,
        evictedEntries: 0,
        beforeApproxBytes: 4_000,
        afterApproxBytes: 4_000,
        evictedApproxBytes: 0,
        blinkCacheCleared: false,
        error: 'simulated trim failure'
      }
    ]

    const dispatchRendererTrim = vi.fn(async (_mode, meta) => {
      expect(typeof meta.requestId).toBe('string')
      expect(meta.requestId!.length).toBeGreaterThan(5)
      return receiptsToReturn
    })

    const manager = new MemoryManager({
      getAppMetrics: () => [
        { type: 'Browser', workingSetSizeKb: mainKb },
        { type: 'Tab', workingSetSizeKb: rendererKb },
        { type: 'GPU', workingSetSizeKb: gpuKb }
      ],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => windowCount,
      getScreenshotMemoryStats: () => ({
        historyCount: 3,
        historyBytes: 24_000,
        historyDiskBytes: 3_500_000,
        pinBytes: 0,
        activePinCount: 0
      }),
      getClipboardMemoryStats: () => ({
        itemCount: 5,
        imageCount: 5,
        inMemoryBytes: 50_000,
        diskBlobCount: 5,
        diskBlobBytes: 2_100_000
      }),
      getOcrDiskBytes: () => 850_000,
      reclaimDatabaseMemory: () => 2,
      clearSessionCaches: async () => undefined,
      clearFolderSearchCache: () => 2,
      destroyIdleAuxWindows: () => true,
      trimScreenshotHistory: () => 0,
      trimClipboardHistory: () => 12_000,
      notifyRendererTrim: () => undefined,
      dispatchRendererTrim
    })

    // Launch release -> during release working set rises temporarily (+20 MiB), then drops at +1s (-60 MiB), and rebounds slightly at +5s (+10 MiB vs before)
    const releasePromise = manager.release('gentle', 'pressure', 'all')
    rendererKb = 370_000 // +20,000 KB right at end of release (tests positive delta!)
    await vi.advanceTimersByTimeAsync(200)
    const result = await releasePromise

    expect(result.requestId).toBeTruthy()
    expect(result.workingSetDeltaBytes).toBe(20_000 * 1024) // positive signed delta preserved!
    expect(result.freedBytes).toBe(0)

    const obs = result.observation!
    expect(obs.requestId).toBe(result.requestId)
    expect(obs.actionsExecuted.length).toBeGreaterThanOrEqual(3)

    // Cache eviction accounting (separate from disk blobs & working set)
    expect(obs.cacheEviction.rendererEntriesEvicted).toBe(80)
    expect(obs.cacheEviction.rendererApproxBytesEvicted).toBe(160_000)
    expect(obs.cacheEviction.mainReloadableBytesEvicted).toBe(12_000)
    expect(obs.cacheEviction.folderSearchScopesEvicted).toBe(2)
    expect(obs.cacheEviction.receipts.map((r) => r.status)).toEqual(['ok', 'closed', 'timeout', 'error'])
    expect(obs.cacheEviction.receipts[3].error).toBe('simulated trim failure')

    // Disk blobs accounted separately
    expect(obs.diskBlobs).toEqual({
      screenshotDiskBytes: 3_500_000,
      clipboardDiskBytes: 2_100_000,
      ocrDiskBytes: 850_000
    })

    // Before snapshot recorded; 1s and 5s observations pending
    expect(obs.workingSet.note).toContain('共享页')
    expect(obs.workingSet.before.totalWorkingSetBytes).toBe(580_000 * 1024)
    expect(obs.workingSet.before.mainBytes).toBe(150_000 * 1024)
    expect(obs.workingSet.before.rendererBytes).toBe(350_000 * 1024)
    expect(obs.workingSet.before.gpuBytes).toBe(80_000 * 1024)
    expect(obs.workingSet.before.windowCount).toBe(3)
    expect(obs.workingSet.after1s).toBeNull()
    expect(obs.workingSet.after5s).toBeNull()

    // At +1s: working set dropped by 60,000 KB (negative signed delta!) and windowCount dropped to 2
    rendererKb = 290_000
    windowCount = 2
    await vi.advanceTimersByTimeAsync(1_050)
    const after1s = manager.getReleaseObservations()[0].workingSet.after1s!
    expect(after1s.phase).toBe('after_1s')
    expect(after1s.totalWorkingSetBytes).toBe(520_000 * 1024)
    expect(after1s.deltaTotalBytes).toBe(-60_000 * 1024)
    expect(after1s.windowCount).toBe(2)

    // At +5s: working set rose by +15,000 KB over before (positive signed delta!)
    rendererKb = 365_000
    await vi.advanceTimersByTimeAsync(4_050)
    const after5s = manager.getReleaseObservations()[0].workingSet.after5s!
    expect(after5s.phase).toBe('after_5s')
    expect(after5s.totalWorkingSetBytes).toBe(595_000 * 1024)
    expect(after5s.deltaTotalBytes).toBe(15_000 * 1024)

    manager.stop()
  })

  it('bounds release observation history to 24 entries, allows empty-cache 0 eviction, and cancels pending observation timers on stop()', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))

    const manager = new MemoryManager({
      getAppMetrics: () => [{ type: 'Browser', workingSetSizeKb: 100_000 }],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => 1,
      getScreenshotMemoryStats: () => ({ historyCount: 0, historyBytes: 0, activePinCount: 0 }),
      reclaimDatabaseMemory: () => 0,
      clearSessionCaches: async () => undefined,
      destroyIdleAuxWindows: () => false,
      trimScreenshotHistory: () => 0,
      notifyRendererTrim: () => undefined,
      dispatchRendererTrim: async () => [
        {
          webContentsId: 1,
          windowRole: '主窗口',
          windowVisible: true,
          status: 'ok',
          durationMs: 0.4,
          beforeEntries: 0,
          afterEntries: 0,
          evictedEntries: 0,
          beforeApproxBytes: 0,
          afterApproxBytes: 0,
          evictedApproxBytes: 0,
          blinkCacheCleared: false
        }
      ]
    })

    const seenIds = new Set<string>()
    for (let i = 0; i < 30; i++) {
      const p = manager.release('gentle', 'manual', 'renderer')
      await vi.advanceTimersByTimeAsync(200)
      const r = await p
      seenIds.add(r.requestId!)
    }

    expect(seenIds.size).toBe(30)
    const list = manager.getReleaseObservations()
    expect(list).toHaveLength(24)
    expect(list.at(-1)?.cacheEviction.rendererEntriesEvicted).toBe(0)

    // Stopping cancels all pending 1s/5s observation timers cleanly
    const lastId = list.at(-1)!.requestId
    manager.stop()
    await vi.advanceTimersByTimeAsync(6_000)
    const afterStop = manager.getReleaseObservations().find((o) => o.requestId === lastId)!
    expect(afterStop.workingSet.after5s).toBeNull()
  })

  it('wires non-blocking trim-capable registration, receipt ack, and quit abort in main/preload/renderer', () => {
    const root = path.resolve(__dirname, '..')
    const mainSrc = fs.readFileSync(path.join(root, 'src/main/index.ts'), 'utf8')
    const preloadSrc = fs.readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8')
    const appSrc = fs.readFileSync(path.join(root, 'src/renderer/src/App.tsx'), 'utf8')
    const auxSrc = fs.readFileSync(path.join(root, 'src/renderer/src/main.tsx'), 'utf8')

    expect(preloadSrc).toContain('notifyMemoryTrimCapable')
    expect(preloadSrc).toContain('ackMemoryTrim')
    expect(preloadSrc).toContain('getMemoryObservations')

    expect(mainSrc).toContain("'app:memory-trim-ready'")
    expect(mainSrc).toContain("'app:memory-trim-ack'")
    expect(mainSrc).toContain("'app:get-memory-observations'")
    expect(mainSrc).toContain('memoryTrimCapableWebContents.has(wcId)')
    expect(mainSrc).toContain('activeTrimReceiptAborts')

    expect(appSrc).toContain('getRendererCacheBreakdown()')
    expect(appSrc).toContain('ackMemoryTrim?.(')
    expect(appSrc).toContain('notifyMemoryTrimCapable?.()')

    expect(auxSrc).toContain('getRendererCacheBreakdown()')
    expect(auxSrc).toContain('ackMemoryTrim?.(')
    expect(auxSrc).toContain('notifyMemoryTrimCapable?.()')
  })
})
