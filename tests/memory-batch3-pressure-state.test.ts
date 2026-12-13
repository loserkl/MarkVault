import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MEMORY_POLICY_PROFILES,
  MemoryManager,
  type MemoryActivitySnapshot
} from '../src/main/core/memoryManager'

const GiB = 1024 ** 3
const MiB = 1024 ** 2

function createHarness(overrides?: {
  initialWorkingMiB?: number
  osFreeGiB?: number
  activity?: Partial<MemoryActivitySnapshot>
}) {
  let workingMiB = overrides?.initialWorkingMiB ?? 400
  let osTotalBytes = 16 * GiB
  let osFreeBytes = (overrides?.osFreeGiB ?? 8) * GiB
  const activity: MemoryActivitySnapshot = {
    mainWindowVisible: true,
    visibleStandalonePluginCount: 0,
    syncInProgress: false,
    activeWorkbenchJobCount: 0,
    ...overrides?.activity
  }

  const getAppMetrics = vi.fn((includeDetails?: boolean) => [
    {
      pid: 1,
      type: 'Browser',
      role: includeDetails ? '主进程' : undefined,
      workingSetSizeKb: Math.round((workingMiB * MiB) / 1024)
    }
  ])
  const dispatchRendererTrim = vi.fn()
  const destroyIdleAuxWindows = vi.fn(() => true)
  const reclaimDatabaseMemory = vi.fn(() => 2)
  const clearSessionCaches = vi.fn(async () => undefined)
  const clearFolderSearchCache = vi.fn(async () => 0)
  const onAutoTrimmed = vi.fn()

  const manager = new MemoryManager({
    initialPolicy: 'balanced',
    getAppMetrics,
    getProcessMemoryUsage: () => process.memoryUsage(),
    getSystemMemory: () => ({ totalBytes: osTotalBytes, freeBytes: osFreeBytes }),
    getWindowCount: () => 2,
    getActivityState: () => ({ ...activity }),
    getScreenshotMemoryStats: () => ({ historyCount: 0, historyBytes: 0, activePinCount: 0 }),
    reclaimDatabaseMemory,
    clearSessionCaches,
    clearFolderSearchCache,
    destroyIdleAuxWindows,
    trimScreenshotHistory: () => 0,
    trimClipboardHistory: () => 0,
    notifyRendererTrim: () => undefined,
    dispatchRendererTrim,
    onAutoTrimmed
  })

  return {
    manager,
    activity,
    spies: {
      getAppMetrics,
      dispatchRendererTrim,
      destroyIdleAuxWindows,
      reclaimDatabaseMemory,
      onAutoTrimmed
    },
    setWorkingMiB(mib: number) {
      workingMiB = mib
    },
    setOsFreeMiB(mib: number) {
      osFreeBytes = mib * MiB
    }
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Batch 3: Transient spikes, sustained pressure escalation, and window-aware idle trim', () => {
  it('filters single transient spike (even above deep threshold) via lightweight 3s resample without trimming', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
    const h = createHarness({ initialWorkingMiB: 1020 }) // exceeds balanced deep 960 MiB under normal OS

    const p = h.manager.checkPressureAndTrim('pressure')
    expect(h.manager.getPressureEpisodeState().hasPendingConfirm).toBe(true)
    // Initial check should only do lightweight metric reading (no detailed process role scan)
    expect(h.spies.getAppMetrics).toHaveBeenCalledWith()

    // Spike subsides after 1.5s before 3s resample fires
    await vi.advanceTimersByTimeAsync(1_500)
    h.setWorkingMiB(420)
    await vi.advanceTimersByTimeAsync(2_000)

    const res = await p
    expect(res).toBeNull()
    expect(h.spies.onAutoTrimmed).not.toHaveBeenCalled()
    expect(h.spies.dispatchRendererTrim).not.toHaveBeenCalled()
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('none')
    h.manager.stop()
  })

  it('trims gently on sustained auto-threshold crossing and coalesces duplicate pending notifications', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
    const h = createHarness({ initialWorkingMiB: 700 }) // > 620 auto, < 960 deep

    const p1 = h.manager.checkPressureAndTrim('pressure')
    await vi.advanceTimersByTimeAsync(1_000)
    // Duplicate notification while confirm resample is pending -> coalesces onto same result
    const p2 = h.manager.checkPressureAndTrim('pressure')

    await vi.advanceTimersByTimeAsync(2_200)
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).not.toBeNull()
    expect(r1).toBe(r2)
    expect(r1?.mode).toBe('gentle')
    expect(h.spies.onAutoTrimmed).toHaveBeenCalledTimes(1)
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('gentle')

    // Within 4-minute cooldown at same gentle level -> skipped
    await vi.advanceTimersByTimeAsync(45_000)
    expect(await h.manager.checkPressureAndTrim('pressure')).toBeNull()
    expect(h.spies.onAutoTrimmed).toHaveBeenCalledTimes(1)
    h.manager.stop()
  })

  it('escalates from gentle to deep when memory rapidly worsens during gentle cooldown', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
    const h = createHarness({ initialWorkingMiB: 700 })

    // 1) Gentle trim executes at T=3s
    const gentleP = h.manager.checkPressureAndTrim('pressure')
    await vi.advanceTimersByTimeAsync(3_200)
    const gentleRes = await gentleP
    expect(gentleRes?.mode).toBe('gentle')

    // 2) Only 30s later (well inside 4m gentle cooldown!), memory surges past 960 MiB critical threshold
    await vi.advanceTimersByTimeAsync(30_000)
    h.setWorkingMiB(1010)
    const escalateP = h.manager.checkPressureAndTrim('pressure')
    expect(h.manager.getPressureEpisodeState().hasPendingConfirm).toBe(true)

    await vi.advanceTimersByTimeAsync(3_200)
    const deepRes = await escalateP
    expect(deepRes).not.toBeNull()
    expect(deepRes?.mode).toBe('deep')
    expect(h.spies.onAutoTrimmed).toHaveBeenCalledTimes(2)
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('deep')
    h.manager.stop()
  })

  it('handles critical OS pressure immediately, coalesces sustained severe checks, and resets after 2 consecutive healthy samples', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
    // 16 GiB RAM, 400 MiB free -> critical OS pressure (auto threshold scaled 0.8x = 496 MiB)
    const h = createHarness({ initialWorkingMiB: 540, osFreeGiB: 0.35 })

    // Immediate deep trim without 3s delay when OS is already critical and app exceeds adaptive auto threshold
    const p1 = h.manager.checkPressureAndTrim('pressure')
    await vi.advanceTimersByTimeAsync(200) // settle window inside release()
    const r1 = await p1
    expect(r1?.mode).toBe('deep')
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('deep')

    // Sustained severe pressure within 4-minute deep cooldown -> coalesced / skipped
    await vi.advanceTimersByTimeAsync(45_000)
    expect(await h.manager.checkPressureAndTrim('pressure')).toBeNull()
    expect(h.spies.onAutoTrimmed).toHaveBeenCalledTimes(1)

    // Still under critical OS pressure while app temporarily drops below auto -> does NOT count as recovery!
    h.setWorkingMiB(350)
    expect(await h.manager.checkPressureAndTrim('pressure')).toBeNull()
    expect(h.manager.getPressureEpisodeState().consecutiveRecoverySamples).toBe(0)
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('deep')

    // OS exits critical pressure & app stays below auto:
    // 1st healthy sample -> counter = 1, episode still active
    h.setOsFreeMiB(6_000)
    expect(await h.manager.checkPressureAndTrim('pressure')).toBeNull()
    expect(h.manager.getPressureEpisodeState().consecutiveRecoverySamples).toBe(1)
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('deep')

    // 2nd consecutive healthy sample -> resets episode back to initial state
    expect(await h.manager.checkPressureAndTrim('pressure')).toBeNull()
    expect(h.manager.getPressureEpisodeState().consecutiveRecoverySamples).toBe(0)
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('none')

    // After cooldown expires and pressure rises again -> runs fresh gentle trim (not stuck in deep)
    await vi.advanceTimersByTimeAsync(MEMORY_POLICY_PROFILES.balanced.autoTrimCooldownMs)
    h.setWorkingMiB(700)
    const freshP = h.manager.checkPressureAndTrim('pressure')
    await vi.advanceTimersByTimeAsync(3_200)
    const freshRes = await freshP
    expect(freshRes?.mode).toBe('gentle')
    expect(h.manager.getPressureEpisodeState().highestExecutedLevel).toBe('gentle')
    h.manager.stop()
  })

  it('re-samples after policy switch and system resume', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
    const h = createHarness({ initialWorkingMiB: 500 }) // healthy under balanced (620), above eco (420)
    h.manager.start()

    // Switch to eco -> schedules async resample -> after 50ms + 3s confirm + settle -> gentle trim runs!
    h.manager.setPolicy('eco')
    await vi.advanceTimersByTimeAsync(3_500)
    expect(h.spies.onAutoTrimmed).toHaveBeenCalledTimes(1)
    expect(h.spies.onAutoTrimmed.mock.calls[0][0].mode).toBe('gentle')

    // System resume resets episode state and evaluates fresh after cooldown
    await vi.advanceTimersByTimeAsync(MEMORY_POLICY_PROFILES.eco.autoTrimCooldownMs)
    const resumeP = h.manager.checkPressureAndTrim('resume')
    await vi.advanceTimersByTimeAsync(3_200)
    const resumeRes = await resumeP
    expect(resumeRes?.reason).toBe('resume')
    expect(resumeRes?.mode).toBe('gentle')
    h.manager.stop()
  })

  it('handles background timer with standalone plugin open: (1) hidden-only trim, (2) main window return cancels, (3) active sync defers', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))

    // Case 1: Main window hidden + standalone plugin visible -> after 60s, trims hidden windows only and protects visible plugin
    const h1 = createHarness({
      activity: {
        mainWindowVisible: false,
        visibleStandalonePluginCount: 1,
        syncInProgress: false
      }
    })
    h1.manager.notifyWindowBackgrounded()
    await vi.advanceTimersByTimeAsync(MEMORY_POLICY_PROFILES.balanced.backgroundTrimDelayMs + 300)
    expect(h1.spies.onAutoTrimmed).toHaveBeenCalledTimes(1)
    expect(h1.spies.onAutoTrimmed.mock.calls[0][0].reason).toBe('idle')
    expect(h1.spies.dispatchRendererTrim).toHaveBeenCalledWith(
      'gentle',
      expect.objectContaining({
        reason: 'idle',
        hiddenWindowsOnly: true,
        requestId: expect.any(String)
      })
    )
    h1.manager.stop()

    // Case 2: Main window hidden, user switches back before 60s -> timer checks activity & aborts
    const h2 = createHarness({
      activity: {
        mainWindowVisible: false,
        visibleStandalonePluginCount: 1,
        syncInProgress: false
      }
    })
    h2.manager.notifyWindowBackgrounded()
    await vi.advanceTimersByTimeAsync(30_000)
    h2.activity.mainWindowVisible = true
    await vi.advanceTimersByTimeAsync(35_000)
    expect(h2.spies.onAutoTrimmed).not.toHaveBeenCalled()
    expect(h2.spies.dispatchRendererTrim).not.toHaveBeenCalled()
    h2.manager.stop()

    // Case 3: Sync in progress at 60s -> defers by 15s and executes once sync finishes
    const h3 = createHarness({
      activity: {
        mainWindowVisible: false,
        visibleStandalonePluginCount: 1,
        syncInProgress: true
      }
    })
    h3.manager.notifyWindowBackgrounded()
    await vi.advanceTimersByTimeAsync(MEMORY_POLICY_PROFILES.balanced.backgroundTrimDelayMs + 500)
    // Still syncing -> deferred, NOT executed yet!
    expect(h3.spies.onAutoTrimmed).not.toHaveBeenCalled()
    expect(h3.manager.getPressureEpisodeState().hasPendingBackgroundTrim).toBe(true)

    // Sync completes -> deferred 15s check runs hidden-only idle trim cleanly
    h3.activity.syncInProgress = false
    await vi.advanceTimersByTimeAsync(15_500)
    expect(h3.spies.onAutoTrimmed).toHaveBeenCalledTimes(1)
    expect(h3.spies.dispatchRendererTrim).toHaveBeenCalledWith(
      'gentle',
      expect.objectContaining({
        reason: 'idle',
        hiddenWindowsOnly: true,
        requestId: expect.any(String)
      })
    )
    h3.manager.stop()
  })

  it('preserves same-target coalescing and different-target serialization under concurrent release requests', async () => {
    const h = createHarness()
    const [sameA, sameB] = await Promise.all([
      h.manager.release('gentle', 'manual', 'sqlite'),
      h.manager.release('gentle', 'manual', 'sqlite')
    ])
    expect(sameA).toBe(sameB)
    expect(h.spies.reclaimDatabaseMemory).toHaveBeenCalledTimes(1)

    h.spies.reclaimDatabaseMemory.mockClear()
    h.spies.dispatchRendererTrim.mockClear()
    const [diffSqlite, diffRenderer] = await Promise.all([
      h.manager.release('deep', 'manual', 'sqlite'),
      h.manager.release('deep', 'manual', 'renderer')
    ])
    expect(diffSqlite.target).toBe('sqlite')
    expect(diffRenderer.target).toBe('renderer')
    expect(h.spies.reclaimDatabaseMemory).toHaveBeenCalledTimes(1)
    expect(h.spies.dispatchRendererTrim).toHaveBeenCalledTimes(1)
    h.manager.stop()
  })
})
