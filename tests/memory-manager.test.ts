import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { ConfigStore } from '../src/main/core/configStore'
import {
  classifyMemoryLevel,
  computeEffectiveThresholds,
  detectOsMemoryPressure,
  MEMORY_AUTO_TRIM_THRESHOLD_BYTES,
  MEMORY_ELEVATED_BYTES,
  MEMORY_HIGH_BYTES,
  MEMORY_POLICY_PROFILES,
  MemoryManager,
  summarizeProcessMetrics
} from '../src/main/core/memoryManager'
import { BoundedCache } from '../src/renderer/src/utils/boundedCache'
import {
  getRendererCacheBreakdown,
  registerMemoryCache,
  runMemoryTrimHandlers
} from '../src/renderer/src/utils/cacheRegistry'

describe('MemoryManager & Active Memory Reclamation', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('classifies memory pressure levels and summarizes Electron process metrics', () => {
    expect(classifyMemoryLevel(200 * 1024 * 1024)).toBe('healthy')
    expect(classifyMemoryLevel(MEMORY_ELEVATED_BYTES)).toBe('elevated')
    expect(classifyMemoryLevel(MEMORY_HIGH_BYTES)).toBe('high')

    const summary = summarizeProcessMetrics([
      { type: 'Browser', workingSetSizeKb: 100_000 },
      { type: 'Tab', workingSetSizeKb: 180_000 },
      { type: 'Tab', workingSetSizeKb: 40_000 },
      { type: 'GPU', workingSetSizeKb: 60_000 },
      { type: 'Utility', workingSetSizeKb: 20_000 }
    ])
    expect(summary.processCount).toBe(5)
    expect(summary.mainBytes).toBe(100_000 * 1024)
    expect(summary.rendererBytes).toBe(220_000 * 1024)
    expect(summary.gpuBytes).toBe(60_000 * 1024)
    expect(summary.otherBytes).toBe(20_000 * 1024)
    expect(summary.totalWorkingSetBytes).toBe(400_000 * 1024)
  })

  it('bounds diagnostic history when snapshots are requested repeatedly', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
      const manager = new MemoryManager({
        getAppMetrics: () => [{ type: 'Browser', workingSetSizeKb: 100_000 }],
        getProcessMemoryUsage: () => process.memoryUsage(),
        getWindowCount: () => 1,
        getScreenshotMemoryStats: () => ({ historyCount: 0, historyBytes: 0, activePinCount: 0 }),
        reclaimDatabaseMemory: () => 0,
        clearSessionCaches: async () => undefined,
        destroyIdleAuxWindows: () => false,
        trimScreenshotHistory: () => 0,
        notifyRendererTrim: () => undefined
      })
      manager.getStats()
      for (let index = 0; index < 10; index++) {
        vi.advanceTimersByTime(3000)
        manager.getStats()
      }
      expect(manager.getStats().history.length).toBeGreaterThan(2)
      for (let index = 0; index < 30; index++) {
        vi.advanceTimersByTime(10_000)
        manager.getStats()
      }
      expect(manager.getStats().history).toHaveLength(24)
    } finally {
      vi.useRealTimers()
    }
  })

  it('executes deep manual memory release across SQLite, Chromium caches, idle windows, screenshot buffers, and renderer caches', async () => {
    let rendererKb = 320_000
    let historyBytes = 12 * 1024 * 1024
    let historyCount = 4
    const clearSessionCaches = vi.fn(async (deep: boolean) => {
      if (deep) rendererKb -= 80_000
    })
    const reclaimDatabaseMemory = vi.fn(() => 2)
    const destroyIdleAuxWindows = vi.fn(() => {
      rendererKb -= 40_000
      return true
    })
    const trimScreenshotHistory = vi.fn((mode: 'gentle' | 'deep') => {
      // Evicts reloadable in-memory image buffers only; never truncates screenshot history count
      const freed = mode === 'deep' ? historyBytes : 0
      if (mode === 'deep') {
        historyBytes = 0
      }
      return freed
    })
    const notifyRendererTrim = vi.fn()

    const manager = new MemoryManager({
      getAppMetrics: () => [
        { type: 'Browser', workingSetSizeKb: 100_000 },
        { type: 'Tab', workingSetSizeKb: rendererKb },
        { type: 'GPU', workingSetSizeKb: 50_000 }
      ],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getSystemMemory: () => ({ totalBytes: 16 * 1024 ** 3, freeBytes: 8 * 1024 ** 3 }),
      getWindowCount: () => 1,
      getScreenshotMemoryStats: () => ({
        historyCount,
        historyBytes,
        activePinCount: 1
      }),
      reclaimDatabaseMemory,
      clearSessionCaches,
      destroyIdleAuxWindows,
      trimScreenshotHistory,
      notifyRendererTrim
    })

    const res = await manager.release('deep', 'manual')
    expect(reclaimDatabaseMemory).toHaveBeenCalledTimes(1)
    expect(destroyIdleAuxWindows).toHaveBeenCalledExactlyOnceWith({
      reason: 'manual',
      mode: 'deep',
      osPressure: 'normal'
    })
    expect(notifyRendererTrim).toHaveBeenCalledWith('deep')
    expect(trimScreenshotHistory).toHaveBeenCalledWith('deep')
    expect(clearSessionCaches).toHaveBeenCalledWith(true)
    expect(res.freedBytes).toBe(120_000 * 1024)
    expect(res.afterBytes).toBeLessThan(res.beforeBytes)
    expect(res.stats.screenshotHistoryCount).toBe(4) // history items preserved across memory release
    expect(res.stats.activePinCount).toBe(1) // never closes active pins
    expect(res.actions.length).toBeGreaterThanOrEqual(4)
    expect(res.stats.history.length).toBeGreaterThanOrEqual(2)
    expect(res.stats.history.at(-1)?.totalBytes).toBe(res.afterBytes)
    expect(res.stats.autoTrimThresholdBytes).toBe(MEMORY_AUTO_TRIM_THRESHOLD_BYTES)
  })

  it('auto-trims gently under memory pressure with cooldown protection', async () => {
    let workingKb = Math.round((MEMORY_AUTO_TRIM_THRESHOLD_BYTES - 50 * 1024 * 1024) / 1024)
    const trimScreenshotHistory = vi.fn(() => 0)
    const clearSessionCaches = vi.fn(async () => undefined)
    const onAutoTrimmed = vi.fn()

    const manager = new MemoryManager({
      confirmResampleDelayMs: 20,
      getAppMetrics: () => [{ type: 'Tab', workingSetSizeKb: workingKb }],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => 1,
      getScreenshotMemoryStats: () => ({ historyCount: 5, historyBytes: 8_000_000, activePinCount: 0 }),
      reclaimDatabaseMemory: () => 2,
      clearSessionCaches,
      destroyIdleAuxWindows: () => false,
      trimScreenshotHistory,
      notifyRendererTrim: () => undefined,
      onAutoTrimmed
    })

    // Below threshold -> no-op
    expect(await manager.checkPressureAndTrim('pressure')).toBeNull()

    // Above high threshold -> triggers gentle cache eviction without truncating history
    workingKb = Math.round((MEMORY_HIGH_BYTES + 20 * 1024 * 1024) / 1024)
    const trimmed = await manager.checkPressureAndTrim('pressure')
    expect(trimmed).not.toBeNull()
    expect(trimmed?.mode).toBe('gentle')
    expect(clearSessionCaches).toHaveBeenCalledWith(false)
    expect(trimScreenshotHistory).toHaveBeenCalledWith('gentle')
    expect(onAutoTrimmed).toHaveBeenCalledTimes(1)
    expect(manager.getStats().autoTrimCount).toBe(1)

    // Immediate second check -> skipped by cooldown
    expect(await manager.checkPressureAndTrim('pressure')).toBeNull()
    manager.stop()
  })

  it('reclaims SQLite page caches safely on an active VaultDatabase', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-mem-db-'))
    tempDirs.push(dir)
    const db = new VaultDatabase(dir, 'test-device')
    try {
      const created = db.createNote({ title: '内存测试笔记', contentMd: '# Hello\n\nBody text' })
      expect(db.reclaimMemory()).toBe(3)
      // Database remains fully readable/writable right after shrink_memory
      expect(db.getNote(created.id)?.title).toBe('内存测试笔记')
      const memStats = db.getMemoryStats()
      expect(memStats.dbCount).toBe(3)
      expect(memStats.pageCacheBytes).toBeGreaterThanOrEqual(0)
      expect(db.reclaimMemory('gentle')).toBe(3)
    } finally {
      db.close()
    }
  })

  it('adapts thresholds to policy & OS memory pressure, supports targeted subsystem cleanup, sleep trim, and persists memory policy', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-mem-policy-'))
    tempDirs.push(dir)

    // ConfigStore persistence
    const store = new ConfigStore(dir)
    expect(store.getMemoryPolicy()).toBe('balanced')
    expect(store.setMemoryPolicy('eco')).toBe('eco')
    expect(new ConfigStore(dir).getMemoryPolicy()).toBe('eco')

    // Adaptive OS pressure detection & threshold tightening
    expect(detectOsMemoryPressure(16 * 1024 ** 3, 8 * 1024 ** 3)).toBe('normal')
    expect(detectOsMemoryPressure(16 * 1024 ** 3, 1024 ** 3)).toBe('low')
    expect(detectOsMemoryPressure(16 * 1024 ** 3, 400 * 1024 ** 2)).toBe('critical')

    const normalTh = computeEffectiveThresholds('eco', 16 * 1024 ** 3, 8 * 1024 ** 3)
    const criticalTh = computeEffectiveThresholds('eco', 16 * 1024 ** 3, 400 * 1024 ** 2)
    expect(normalTh.autoTrimBytes).toBe(MEMORY_POLICY_PROFILES.eco.autoTrimBytes)
    expect(criticalTh.autoTrimBytes).toBeLessThan(normalTh.autoTrimBytes)
    expect(criticalTh.osPressure).toBe('critical')

    // Targeted per-subsystem release invokes ONLY requested subsystem
    const reclaimDatabaseMemory = vi.fn(() => 2)
    const clearSessionCaches = vi.fn(async () => undefined)
    const destroyIdleAuxWindows = vi.fn(() => true)
    const disposeIdleSyncWorker = vi.fn(async () => true)
    const trimScreenshotHistory = vi.fn(() => 4096)
    const notifyRendererTrim = vi.fn()
    const onPolicyChanged = vi.fn()

    const getAppMetrics = vi.fn(() => [
      { pid: 101, type: 'Browser', role: '主进程', workingSetSizeKb: 100_000 },
      { pid: 102, type: 'Tab', role: '主窗口渲染', workingSetSizeKb: 180_000 }
    ])
    const manager = new MemoryManager({
      initialPolicy: 'eco',
      getAppMetrics,
      getProcessMemoryUsage: () => process.memoryUsage(),
      getSystemMemory: () => ({ totalBytes: 16 * 1024 ** 3, freeBytes: 8 * 1024 ** 3 }),
      getWindowCount: () => 1,
      getScreenshotMemoryStats: () => ({
        historyCount: 3,
        historyBytes: 4 * 1024 * 1024,
        pinBytes: 1024 * 1024,
        activePinCount: 1
      }),
      getSqliteMemoryStats: () => ({ dbCount: 2, pageCacheBytes: 2 * 1024 * 1024, walBytes: 512 * 1024 }),
      getWorkerMemoryStats: () => ({ syncWorkerAlive: true, scriptWorkerAlive: false }),
      getAuxWindowStats: () => ({ widgetAlive: false, warmCaptureAlive: false, alertAlive: false }),
      reclaimDatabaseMemory,
      clearSessionCaches,
      destroyIdleAuxWindows,
      disposeIdleSyncWorker,
      trimScreenshotHistory,
      notifyRendererTrim,
      onPolicyChanged
    })

    const sqliteOnly = await manager.release('deep', 'manual', 'sqlite')
    expect(sqliteOnly.target).toBe('sqlite')
    expect(reclaimDatabaseMemory).toHaveBeenCalledWith('deep')
    expect(clearSessionCaches).not.toHaveBeenCalled()
    expect(trimScreenshotHistory).not.toHaveBeenCalled()
    expect(notifyRendererTrim).not.toHaveBeenCalled()
    expect(sqliteOnly.stats.processes[0].role).toBe('主窗口渲染')
    expect(sqliteOnly.stats.subsystems.sqlite.dbCount).toBe(2)
    expect(sqliteOnly.stats.subsystems.screenshots.pinBytes).toBe(1024 * 1024)

    // Policy switch triggers callback & updates thresholds live
    getAppMetrics.mockClear()
    expect(manager.setPolicy('performance')).toBe('performance')
    expect(onPolicyChanged).toHaveBeenCalledWith('performance', MEMORY_POLICY_PROFILES.performance)
    expect(getAppMetrics).not.toHaveBeenCalled()
    expect(manager.getWorkingSetBytes()).toBe(280_000 * 1024)
    expect(getAppMetrics).toHaveBeenCalledExactlyOnceWith()

    // System sleep triggers immediate gentle trim
    const sleepRes = await manager.notifySystemSleep()
    expect(sleepRes?.reason).toBe('sleep')
    expect(sleepRes?.mode).toBe('gentle')
    expect(notifyRendererTrim).toHaveBeenCalledWith('gentle')

    // Manual cache cleanup preserves screenshot and clipboard history.
    const trimCachedScreenshots = vi.fn(() => 4096)
    const trimClipboardHistory = vi.fn(() => 2048)
    const clearBrowserCache = vi.fn(async () => undefined)
    const clipManager = new MemoryManager({
      initialPolicy: 'eco',
      getAppMetrics: () => [{ pid: 101, type: 'Browser', workingSetSizeKb: 100_000 }],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => 1,
      getScreenshotMemoryStats: () => ({ historyCount: 0, historyBytes: 0, activePinCount: 0 }),
      reclaimDatabaseMemory: () => 0,
      clearSessionCaches: clearBrowserCache,
      destroyIdleAuxWindows: () => false,
      trimScreenshotHistory: trimCachedScreenshots,
      trimClipboardHistory,
      notifyRendererTrim: () => undefined
    })
    await clipManager.release('deep', 'manual', 'caches')
    expect(clearBrowserCache).toHaveBeenCalledWith(true)
    expect(trimCachedScreenshots).not.toHaveBeenCalled()
    expect(trimClipboardHistory).not.toHaveBeenCalled()
    const clipRes = await clipManager.release('deep', 'manual', 'screenshots')
    expect(trimClipboardHistory).toHaveBeenCalledWith('deep')
    expect(clipRes.actions).toContain('驱逐剪贴板历史可重载图像缓存')
    expect(MEMORY_POLICY_PROFILES.eco.clipboardMaxItems).toBeLessThan(
      MEMORY_POLICY_PROFILES.balanced.clipboardMaxItems
    )

    // Concurrent incompatible targeted releases serialize instead of dropping the second target
    reclaimDatabaseMemory.mockClear()
    trimScreenshotHistory.mockClear()
    const [rSqlite, rShots] = await Promise.all([
      manager.release('deep', 'manual', 'sqlite'),
      manager.release('deep', 'manual', 'screenshots')
    ])
    expect(rSqlite.target).toBe('sqlite')
    expect(rShots.target).toBe('screenshots')
    expect(reclaimDatabaseMemory).toHaveBeenCalledTimes(1)
    expect(trimScreenshotHistory).toHaveBeenCalledWith('deep')
  })

  it('preserves backslash/percent-encoded asset refs, matches ordered tasks, and returns rich FTS snippets', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-db-reg-'))
    tempDirs.push(dir)
    const db = new VaultDatabase(dir, 'test-device')
    try {
      const att1 = db.saveAttachmentBuffer(Buffer.from('img1'), 'win.png', 'image/png')
      const att2 = db.saveAttachmentBuffer(Buffer.from('img2'), 'enc.png', 'image/png')
      const winPath = att1.relPath.replace(/\//g, '\\')
      const encPath = att2.relPath.replace(/\//g, '%2F')
      const note = db.createNote({
        title: '回归测试笔记',
        contentMd: [
          `![a](${winPath})`,
          `![b](${encPath})`,
          '1. [ ] 有序列表未完成待办',
          '这是一段较长的正文内容用于验证全文检索摘要不会被 FTS5 trigram 截断成 26 个字符，包含关键词 MarkVaultPerformanceRegressionCheck 以及后续上下文说明。'
        ].join('\n')
      })

      // Neither backslash nor %2F referenced attachment should be flagged as orphan
      const orphans = db.findOrphanAttachments()
      expect(orphans.map((o) => o.id)).not.toContain(att1.id)
      expect(orphans.map((o) => o.id)).not.toContain(att2.id)

      // Ordered list task must be returned by listNoteIdsWithUnfinishedTasks
      expect(db.listNoteIdsWithUnfinishedTasks()).toContain(note.id)

      // Search snippet should retain rich context (>45 chars) around the matched keyword
      const hits = db.searchNotes('MarkVaultPerformanceRegressionCheck')
      expect(hits).toHaveLength(1)
      expect(hits[0].snippet).toContain('MarkVaultPerformanceRegressionCheck')
      expect(hits[0].snippet.length).toBeGreaterThan(45)
    } finally {
      db.close()
    }
  })

  it('supports tiered BoundedCache.trimTo and observable cacheRegistry gentle vs deep reclamation', () => {
    const cache = new BoundedCache<string, string>(10, 1000)
    for (let i = 0; i < 6; i++) {
      cache.set(`k${i}`, `v${i}`, 100)
    }
    expect(cache.getStats()).toEqual({ entries: 6, bytes: 600, maxEntries: 10, maxBytes: 1000 })

    // Touch k0 so it stays hot during gentle trim
    expect(cache.get('k0')).toBe('v0')

    const unregister = registerMemoryCache({
      id: 'test-tiered-cache',
      label: '测试分级缓存',
      getStats: () => {
        const st = cache.getStats()
        return { entries: st.entries, approxBytes: st.bytes }
      },
      trim: (mode) => {
        if (mode === 'gentle') cache.trimTo(2, 250)
        else cache.clear()
      }
    })

    try {
      const before = getRendererCacheBreakdown().find((c) => c.id === 'test-tiered-cache')
      expect(before).toEqual({
        id: 'test-tiered-cache',
        label: '测试分级缓存',
        entries: 6,
        approxBytes: 600
      })

      runMemoryTrimHandlers('gentle')
      expect(cache.getStats().entries).toBe(2)
      expect(cache.get('k0')).toBe('v0') // hot entry preserved!
      expect(cache.get('k1')).toBeUndefined() // oldest cold entry evicted!

      runMemoryTrimHandlers('deep')
      expect(cache.getStats().entries).toBe(0)
      expect(cache.getStats().bytes).toBe(0)
    } finally {
      unregister()
    }
  })
})
