import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginRuntimeRegistry } from '../src/main/plugins/pluginRuntimeRegistry'
import { PluginJsonStore } from '../src/main/plugins/pluginJsonStore'
import { NON_PREWARM_PLUGIN_IDS, STANDALONE_PLUGIN_WINDOW_SPECS } from '../src/main/plugins/pluginWindowSpecs'
import { ClipboardHistoryService } from '../src/main/plugins/clipboardHistoryService'
import { copyFilePathsToClipboard, readFilePathsFromClipboard } from '../src/main/core/fileClipboard'

const launch = vi.hoisted(() => vi.fn())
const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: launch }),
  spawn: spawnMock
}))
vi.mock('electron', () => ({ clipboard: {}, nativeImage: {}, ClipboardItem: class {} }))

const roots: string[] = []
function temporaryProfile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-idle-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  launch.mockReset()
  spawnMock.mockReset()
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('plugin runtime lifecycle', () => {
  it('reports absent plugins without creating services and tears down exactly once per lifecycle', async () => {
    const registry = new PluginRuntimeRegistry(['untouched'])
    const onEnable = vi.fn()
    const onDisable = vi.fn()
    const onUninstall = vi.fn()
    const trimMemory = vi.fn(() => 50)
    registry.register('a', { onEnable, onDisable, onUninstall, trimMemory, isActive: () => false })
    expect(registry.getSnapshot().untouched).toEqual({ active: false, windowCount: 0, approxBytes: 0 })
    expect(onEnable).not.toHaveBeenCalled()
    await registry.notifyEnabled('a')
    await registry.notifyEnabled('a')
    expect(onEnable).toHaveBeenCalledTimes(1)
    expect(registry.trimAll('deep')).toBe(50)
    expect(trimMemory).toHaveBeenCalledWith('deep')
    const stopped = registry.notifyDisabled('a')
    expect(onDisable).toHaveBeenCalledTimes(1)
    await stopped
    await registry.notifyDisabled('a')
    expect(registry.trimAll('gentle')).toBe(0)
    await registry.notifyEnabled('a')
    await registry.notifyUninstalled('a')
    await registry.notifyUninstalled('a')
    await registry.shutdownAll()
    expect(onEnable).toHaveBeenCalledTimes(2)
    expect(onDisable).toHaveBeenCalledTimes(2)
    expect(onUninstall).toHaveBeenCalledTimes(1)
  })

  it('waits for asynchronous release before uninstall and invokes every shutdown handler synchronously', async () => {
    const registry = new PluginRuntimeRegistry()
    const events: string[] = []
    registry.register('a', {
      onDisable: async () => { await Promise.resolve(); events.push('disabled') },
      onUninstall: () => { events.push('uninstalled') }
    })
    await registry.notifyUninstalled('a')
    registry.register('a', { onDisable: () => { events.push('replacement') } })
    registry.register('b', {
      onDisable: vi.fn(),
      onBeforeQuit: () => { events.push('flush') },
      getMemoryStats: () => ({ active: true, windowCount: 2, approxBytes: 100 })
    })
    expect(registry.getSnapshot().b.windowCount).toBe(2)
    const quit = registry.shutdownAll()
    expect(events).toEqual(['disabled', 'uninstalled', 'replacement', 'flush'])
    await quit
    await registry.shutdownAll()
    expect(events).toHaveLength(4)
  })

  it('counts workbench windows independently of service instances', () => {
    let windows = 1
    const registry = new PluginRuntimeRegistry(['test'], () => windows)
    expect(registry.getSnapshot().test).toEqual({ active: true, approxBytes: 0, windowCount: 1 })
    windows = 0
    expect(registry.getSnapshot().test.active).toBe(false)
  })

  it('excludes system windows from hover and resident prewarming and preserves compact clipboard geometry', () => {
    for (const name of ['keep-awake', 'sticky-notes', 'screen-ruler', 'file-shelf', 'window-manager']) {
      const id = 'builtin.' + name
      expect(NON_PREWARM_PLUGIN_IDS.has(id)).toBe(true)
      expect(STANDALONE_PLUGIN_WINDOW_SPECS[id].allowPrewarm).toBe(false)
    }
    expect(STANDALONE_PLUGIN_WINDOW_SPECS['builtin.clipboard-history'].minSize).toEqual({ width: 340, height: 380 })
    for (const spec of Object.values(STANDALONE_PLUGIN_WINDOW_SPECS)) {
      expect(spec.defaultSize.width).toBeGreaterThanOrEqual(spec.minSize.width)
      expect(spec.defaultSize.height).toBeGreaterThanOrEqual(spec.minSize.height)
    }
  })
})

describe('disk-backed plugin data', () => {
  it('writes atomically, observes byte limits and restores from disk after unloading', () => {
    const dir = temporaryProfile()
    const store = new PluginJsonStore(dir, 'ledger/year-2026.json', () => ({ title: '' }), 20)
    expect(fs.readdirSync(dir)).toEqual([])
    expect(store.getApproxBytes()).toBe(0)
    expect(store.load()).toEqual({ title: '' })
    store.save({ title: '一' })
    const original = fs.readFileSync(store.filePath)
    expect(store.getApproxBytes()).toBe(original.length)
    expect(() => store.save({ title: '一二三四五' })).toThrow(/大小/)
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('I/O') })
    expect(() => store.save({ title: '二' })).toThrow('I/O')
    expect(fs.readdirSync(path.dirname(store.filePath))).toEqual(['year-2026.json'])
    store.unload()
    expect(store.getApproxBytes()).toBe(0)
    expect(fs.readFileSync(store.filePath)).toEqual(original)
    expect(store.load()).toEqual({ title: '一' })
    expect(() => new PluginJsonStore(dir, '../vault', () => ({}))).toThrow()
  })

  it('quarantines malformed data before falling back, including write-first consumers', () => {
    const dir = temporaryProfile()
    const store = new PluginJsonStore(dir, 'universal-box/index', () => ['default'])
    store.save(['a'])
    for (const attempt of ['read', 'write']) {
      fs.writeFileSync(store.filePath, 'broken')
      store.unload()
      if (attempt === 'read') expect(store.load()).toEqual(['default'])
      else store.save(['b'])
    }
    const parent = path.dirname(store.filePath)
    const backups = fs.readdirSync(parent).filter((name) => /^index\.corrupt\.\d+\.json$/.test(name))
    expect(backups).toHaveLength(2)
    for (const file of backups) expect(fs.readFileSync(path.join(parent, file), 'utf8')).toBe('broken')
  })

  it('unloads a paused v1 clipboard without replacing pinned, ordered or blob-backed items', async () => {
    const dir = temporaryProfile()
    const fp = 'a'.repeat(64)
    const items = [
      { id: 'a', kind: 'text', value: 'first', fingerprint: 'a', savedAt: 1, pinned: true },
      { id: 'b', kind: 'image', value: 'data:image/png;base64,AQ==', fingerprint: fp, savedAt: 3, pinned: false },
      { id: 'c', kind: 'text', value: 'last', fingerprint: 'c', savedAt: 2, pinned: false }
    ]
    const file = path.join(dir, 'clipboard-history.json')
    const data = JSON.stringify({ version: 1, monitoring: false, items })
    fs.writeFileSync(file, data)
    fs.mkdirSync(path.join(dir, 'clipboard-blobs'))
    const bytes = Buffer.from('original image fixture')
    fs.writeFileSync(path.join(dir, 'clipboard-blobs', fp + '.png'), bytes)
    const service = new ClipboardHistoryService(dir, vi.fn())
    expect(service.getState().items).toEqual(items)
    service.stop()
    service.unloadMemory()
    expect(service.getMemoryStats()).toMatchObject({ itemCount: 0, inMemoryBytes: 0 })
    expect(fs.readFileSync(file, 'utf8')).toBe(data)
    const restored = new ClipboardHistoryService(dir, vi.fn())
    expect(restored.getState()).toMatchObject({ monitoring: false, items })
    expect(await restored.getFullImageDataUrl('b')).toBe('data:image/png;base64,' + bytes.toString('base64'))
    restored.stop()
  })

  it.skipIf(!['win32', 'darwin'].includes(process.platform))('passes multiple file references as data without touching the real clipboard', async () => {
    const dir = temporaryProfile()
    const file = path.join(dir, '测试 & $() .txt')
    fs.writeFileSync(file, 'fixture')
    if (process.platform === 'darwin') {
      spawnMock.mockImplementationOnce(() => {
        const proc = new EventEmitter() as EventEmitter & {
          stdin: EventEmitter & { end: () => void }
          stdout: EventEmitter
          stderr: EventEmitter
          kill: () => boolean
        }
        proc.stdin = Object.assign(new EventEmitter(), {
          end: () => queueMicrotask(() => proc.emit('close', 0, null))
        })
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        proc.kill = vi.fn(() => true)
        queueMicrotask(() => proc.stdout.emit('data', 'READY\n'))
        return proc
      })
      launch.mockResolvedValueOnce({ stdout: JSON.stringify([file, dir]) })
    } else {
      launch.mockResolvedValueOnce({ stdout: '' })
    }
    await copyFilePathsToClipboard([file, dir, file])
    if (process.platform === 'darwin') {
      expect(spawnMock.mock.calls[0][1].slice(-2)).toEqual([file, dir])
    } else {
      expect(JSON.parse(launch.mock.calls[0][2].env.MARKVAULT_CLIPBOARD_FILES)).toEqual([file, dir])
    }
    launch.mockResolvedValueOnce({ stdout: JSON.stringify([dir, file, file, 'relative', null]) })
    expect(await readFilePathsFromClipboard()).toEqual([dir, file])
    expect(launch.mock.calls.at(-1)?.[2].timeout).toBe(2000)
    launch.mockRejectedValueOnce(new Error('timed out'))
    expect(await readFilePathsFromClipboard()).toEqual([])
    await expect(copyFilePathsToClipboard([path.join(dir, 'absent')])).rejects.toThrow()
    expect(launch).toHaveBeenCalledTimes(3)
  })
})
