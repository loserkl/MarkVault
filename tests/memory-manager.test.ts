import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import {
  classifyMemoryLevel,
  MEMORY_AUTO_TRIM_THRESHOLD_BYTES,
  MEMORY_ELEVATED_BYTES,
  MEMORY_HIGH_BYTES,
  MemoryManager,
  summarizeProcessMetrics
} from '../src/main/core/memoryManager'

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

  it('records bounded history even when the memory panel polls more frequently than the sampling interval', () => {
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
    const trimScreenshotHistory = vi.fn((maxItems: number) => {
      const freed = maxItems === 0 ? historyBytes : 0
      if (maxItems === 0) {
        historyBytes = 0
        historyCount = 0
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
    expect(destroyIdleAuxWindows).toHaveBeenCalledTimes(1)
    expect(notifyRendererTrim).toHaveBeenCalledWith('deep')
    expect(trimScreenshotHistory).toHaveBeenCalledWith(0)
    expect(clearSessionCaches).toHaveBeenCalledWith(true)
    expect(res.freedBytes).toBe(120_000 * 1024)
    expect(res.afterBytes).toBeLessThan(res.beforeBytes)
    expect(res.stats.screenshotHistoryCount).toBe(0)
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

    // Above high threshold -> trims screenshot history to 2 & runs gentle session cache purge
    workingKb = Math.round((MEMORY_HIGH_BYTES + 20 * 1024 * 1024) / 1024)
    const trimmed = await manager.checkPressureAndTrim('pressure')
    expect(trimmed).not.toBeNull()
    expect(trimmed?.mode).toBe('gentle')
    expect(clearSessionCaches).toHaveBeenCalledWith(false)
    expect(trimScreenshotHistory).toHaveBeenCalledWith(2)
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
      expect(db.reclaimMemory()).toBe(2)
      // Database remains fully readable/writable right after shrink_memory
      expect(db.getNote(created.id)?.title).toBe('内存测试笔记')
    } finally {
      db.close()
    }
  })
})
