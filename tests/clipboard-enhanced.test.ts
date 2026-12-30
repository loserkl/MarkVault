import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_CLIPBOARD_MERGE_SEPARATOR,
  clipboardTransforms,
  defaultClipboardPrivacy,
  mergeClipboardText,
  normalizeClipboardMergeSeparator,
  resolveClipboardMergeSeparator,
  searchClipboard
} from '../src/shared/clipboardEnhanced'
import { ClipboardHistoryService } from '../src/main/plugins/clipboardHistoryService'
import type { ClipboardHooks } from '../src/main/plugins/clipboardPrivacy'

const mock = vi.hoisted(() => ({
  text: '', formats: new Map<string, string>(),
  readText: vi.fn(async (): Promise<string> => mock.text),
  writeText: vi.fn(async (value: string) => { mock.text = value; mock.formats.clear() })
}))
vi.mock('electron', () => ({
  clipboard: {
    readText: mock.readText,
    writeText: mock.writeText,
    read: async () => [{
      types: [...mock.formats.keys()], getType: async (t: string) => new Blob([mock.formats.get(t) ?? ''])
    }]
  },
  nativeImage: {}, ClipboardItem: class {}
}))

let dir: string
let service: ClipboardHistoryService
let hooks: ClipboardHooks
let sourceApp: string
let disk: string
beforeEach(() => {
  vi.clearAllMocks()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-private-clipboard-'))
  disk = path.join(dir, 'clipboard-history.json')
  sourceApp = 'Writer'
  hooks = {
    source: vi.fn(async () => sourceApp),
    readFiles: vi.fn(async () => Array.from({ length: 52 }, (_, i) => path.join(dir, 'reference-' + i + '.txt'))),
    writeFiles: vi.fn(async () => { mock.formats.set('text/uri-list', 'file:///changed') })
  }
  mock.text = ''
  mock.formats.clear()
  service = new ClipboardHistoryService(dir, vi.fn(), { clipboardHooks: hooks, maxItems: 16 })
})
afterEach(() => {
  service.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('optional clipboard metadata and privacy', () => {
  it.each([
    ['truncated JSON', '{"version":1,'],
    ['unknown schema', '{"version":2,"items":[]}'],
    ['missing items', '{"version":1}'],
    ['invalid item', '{"version":1,"items":[{}]}'],
    ['missing index', null]
  ])('preserves the original index and all blobs across disable with %s', async (_, raw) => {
    service.stop()
    const blobs = path.join(dir, 'clipboard-blobs')
    const fingerprint = 'a'.repeat(64)
    const blob = path.join(blobs, fingerprint + '.png')
    fs.mkdirSync(blobs)
    fs.writeFileSync(blob, 'original')
    if (raw !== null) fs.writeFileSync(disk, raw)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    service = new ClipboardHistoryService(dir, vi.fn(), { clipboardHooks: hooks })
    service.start()
    mock.text = 'must not capture with lost privacy settings'
    expect(service.getState().monitoring).toBe(false)
    expect(await service.captureNow()).toBeNull()
    expect(mock.readText).not.toHaveBeenCalled()
    expect(() => service.setMonitoring(true)).toThrow('读取失败')
    expect(() => service.clearUnpinned()).toThrow('读取失败')
    service.stop()
    service.unloadMemory()
    expect(fs.existsSync(disk) ? fs.readFileSync(disk, 'utf8') : null).toBe(raw)
    expect(fs.readFileSync(blob, 'utf8')).toBe('original')

    const item = { id: 'a', kind: 'image', value: 'thumbnail', savedAt: 1, pinned: true, fingerprint }
    fs.writeFileSync(disk, JSON.stringify({ version: 1, monitoring: false, items: [item] }))
    service = new ClipboardHistoryService(dir, vi.fn(), { clipboardHooks: hooks })
    expect(await service.getFullImageDataUrl('a')).toBe('data:image/png;base64,' + Buffer.from('original').toString('base64'))
    service.stop()
    service.unloadMemory()
    service.stop()
    expect(fs.existsSync(blob)).toBe(true)
  })
  it('opens version 1 unchanged and preserves extra legacy data when adding labels', async () => {
    service.stop()
    const item = { id: 'old', kind: 'text', savedAt: 10, pinned: false, value: '地址', fingerprint: 'fp', extra: 21 }
    const raw = JSON.stringify({ version: 1, monitoring: false, items: [item] })
    fs.writeFileSync(disk, raw)
    service = new ClipboardHistoryService(dir, vi.fn(), { clipboardHooks: hooks })
    service.start()
    expect(mock.readText).not.toHaveBeenCalled()
    expect(fs.readFileSync(disk, 'utf8')).toBe(raw)
    expect(await service.syncNow()).toBeNull()
    service.setLabels('old', 'addr', ['住宅', '公司', '公司', '3', '4', '5', '6'])
    service.stop()
    expect(JSON.parse(fs.readFileSync(disk, 'utf8'))).toMatchObject({
      version: 1, monitoring: false, items: [{ ...item, alias: 'addr', tags: ['住宅', '公司', '3', '4', '5'] }]
    })
  })
  it.each([
    'org.nspasteboard.ConcealedType', 'org.nspasteboard.TransientType',
    'electron application/osclipboard;format="com.agilebits.onepassword"',
    'ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory'
  ])('rejects %s before reading source or writing history', async type => {
    mock.text = 'a private\nmultiline value'
    mock.formats.set(type, '\0\0\0\0')
    expect(await service.captureNow()).toBeNull()
    expect(await service.syncNow()).toBeNull()
    expect(service.getState().items).toHaveLength(0)
    expect(hooks.source).not.toHaveBeenCalled()
    expect(fs.existsSync(disk)).toBe(false)
  })
  it('ignores exclusions case-insensitively and probes the foreground app only on changes', async () => {
    vi.useFakeTimers()
    service.setPrivacy({ ...defaultClipboardPrivacy, ignoredApps: ['1Password'] })
    await vi.advanceTimersByTimeAsync(0)
    sourceApp = '1password.exe'
    mock.text = 'ignored'
    expect(await service.syncNow()).toBeNull()
    sourceApp = 'Writer'
    expect(await service.syncNow()).toBeNull()
    mock.text = 'safe'
    mock.formats.set('CanIncludeInClipboardHistory', '\x01\0\0\0')
    expect(await service.syncNow()).toMatchObject({ value: 'safe', sourceApp: 'Writer' })
    expect(await service.syncNow()).toBeNull()
    expect(hooks.source).toHaveBeenCalledTimes(2)
  })
  it('resumes after the privacy timeout without capturing paused content or leaving a timer', async () => {
    vi.useFakeTimers()
    service.setPrivacy({ ...defaultClipboardPrivacy, pauseUntil: Date.now() + 300_000 })
    mock.text = 'pause only'
    expect(await service.captureNow()).toBeNull()
    await vi.advanceTimersByTimeAsync(299_999)
    expect(mock.readText).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(service.getState().items).toEqual([])
    expect(service.getState().privacy?.pauseUntil).toBeNull()
    mock.text = 'resumed'
    await vi.advanceTimersByTimeAsync(400)
    expect(service.getState().items.map(i => i.value)).toEqual(['resumed'])
    service.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('rejects a source probe completing after disable', async () => {
    let resolve!: (name: string) => void
    hooks.source = () => new Promise<string>(r => { resolve = r })
    mock.text = 'in flight'
    const pending = service.syncNow()
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
    service.stop()
    service.unloadMemory()
    resolve('Writer')
    expect(await pending).toBeNull()
    expect(service.getState().items).toEqual([])
    expect(fs.existsSync(disk)).toBe(false)
  })
  it('still checks the image payload of a web URI without reading files', async () => {
    mock.formats.set('text/uri-list', 'https://example.test/sample')
    mock.formats.set('image/png', 'mock-image')
    vi.mocked(hooks.readFiles).mockResolvedValue([])
    const read = vi.spyOn(service as any, 'readClipboardImage').mockResolvedValue({ status: 'unchanged' })
    expect(await service.captureNow()).toBeNull()
    expect(read).toHaveBeenCalledOnce()
    mock.text = 'file:///sample.png'
    await service.captureNow()
    expect(read).toHaveBeenCalledOnce()
  })

  it('records at most 50 references without opening files and suppresses re-copy', async () => {
    mock.formats.set('text/uri-list', 'file:///example')
    const entry = await service.syncNow()
    expect(entry?.kind).toBe('file')
    expect(entry?.filePaths).toHaveLength(50)
    expect(searchClipboard(entry!, 'reference-32')).toBe(true)
    expect(await service.syncNow()).toBeNull()
    expect(hooks.readFiles).toHaveBeenCalledOnce()
    expect(await service.copyItem(entry!.id)).toBe(true)
    expect(hooks.writeFiles).toHaveBeenCalledWith(entry!.filePaths)
    expect(await service.syncNow()).toBeNull()
    expect(service.getState().items).toHaveLength(1)
    service.stop()
    service = new ClipboardHistoryService(dir, vi.fn(), { clipboardHooks: hooks })
    expect(service.getState().items[0].filePaths).toEqual(entry!.filePaths)
  })
  it('protects tagged snippets from capacity eviction and supports metadata search', async () => {
    mock.text = 'first'
    const entry = await service.captureNow()
    service.setLabels(entry!.id, 'ADDR', ['地址'])
    for (let i = 0; i < 20; i++) {
      mock.text = 'added-' + i
      await service.captureNow()
    }
    const items = service.getState().items
    expect(items).toHaveLength(16)
    const kept = items.find(i => i.id === entry!.id)!
    for (const term of ['addr', '地址', 'writer', 'first']) expect(searchClipboard(kept, term)).toBe(true)
    expect(service.clearUnpinned().items).toEqual([kept])
  })
  it('merges in click order, keeps originals, and avoids recording merged or cleaned text', async () => {
    mock.text = 'first'
    const a = (await service.captureNow())!
    mock.text = 'second'
    const b = (await service.captureNow())!
    const ids = [b.id, a.id, b.id]
    expect(DEFAULT_CLIPBOARD_MERGE_SEPARATOR).toBe('\n\n')
    expect(normalizeClipboardMergeSeparator('invalid')).toBe('\n\n')
    expect(normalizeClipboardMergeSeparator('\n')).toBe('\n')
    expect(resolveClipboardMergeSeparator('custom', '\\n---\\n\\t')).toBe('\n---\n\t')
    expect(mergeClipboardText([a, b], [a.id, b.id])).toBe('first\n\nsecond')
    expect(mergeClipboardText([a, b], ids, '\t', false)).toBe('second\tfirst\tsecond')
    const merged = mergeClipboardText([a, b], ids, ' + ', true)
    expect(merged).toBe('second + first')
    await service.copySelection(merged)
    expect(mock.writeText).toHaveBeenCalledWith(merged)
    expect(await service.syncNow()).toBeNull()
    expect(service.getState().items.map(i => i.value)).toEqual(['second', 'first'])
    expect(clipboardTransforms['提取全部 URL']('链接 https://one.test，https://two.test')).toBe('https://one.test\nhttps://two.test')
    expect(clipboardTransforms['去首尾空白与多余空行'](' A\n\n\n  B ')).toBe('A\n\n  B')
  })
})
