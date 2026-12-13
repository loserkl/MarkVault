import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Real PNG encoder/decoder & clipboard/Electron harness for regression verification
const { mockState, MockClipboardItem, MockBrowserWindow, makeRecognizablePng, decodePng } = vi.hoisted(() => {
  function crc32(buf: Buffer): number {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i]
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return (c ^ 0xffffffff) >>> 0
  }

  function chunk(type: string, data: Buffer): Buffer {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }

  function encodePng(width: number, height: number, rgb: Buffer): Buffer {
    const rowLen = 1 + width * 3
    const raw = Buffer.alloc(rowLen * height)
    for (let y = 0; y < height; y++) {
      raw[y * rowLen] = 0
      rgb.copy(raw, y * rowLen + 1, y * width * 3, (y + 1) * width * 3)
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(width, 0)
    ihdr.writeUInt32BE(height, 4)
    ihdr[8] = 8
    ihdr[9] = 2
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
      chunk('IEND', Buffer.alloc(0))
    ])
  }

  function decodePngBuffer(buf: Buffer): { width: number; height: number; rgb: Buffer } | null {
    if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
    let off = 8
    let width = 0
    let height = 0
    const idats: Buffer[] = []
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off)
      const type = buf.subarray(off + 4, off + 8).toString('ascii')
      const data = buf.subarray(off + 8, off + 8 + len)
      if (type === 'IHDR' && data.length >= 8) {
        width = data.readUInt32BE(0)
        height = data.readUInt32BE(4)
      } else if (type === 'IDAT') {
        idats.push(data)
      }
      off += 12 + len
    }
    if (width <= 0 || height <= 0 || idats.length === 0) return null
    const raw = zlib.inflateSync(Buffer.concat(idats))
    const rowLen = 1 + width * 3
    const rgb = Buffer.alloc(width * height * 3)
    for (let y = 0; y < height; y++) {
      raw.copy(rgb, y * width * 3, y * rowLen + 1, y * rowLen + 1 + width * 3)
    }
    return { width, height, rgb }
  }

  function resizeRgb(src: Buffer, sw: number, sh: number, dw: number, dh: number): Buffer {
    const out = Buffer.alloc(dw * dh * 3)
    for (let y = 0; y < dh; y++) {
      const sy = Math.min(sh - 1, Math.floor((y * sh) / dh))
      for (let x = 0; x < dw; x++) {
        const sx = Math.min(sw - 1, Math.floor((x * sw) / dw))
        const si = (sy * sw + sx) * 3
        const di = (y * dw + x) * 3
        out[di] = src[si]
        out[di + 1] = src[si + 1]
        out[di + 2] = src[si + 2]
      }
    }
    return out
  }

  interface MockNativeImage {
    isEmpty: () => boolean
    getSize: () => { width: number; height: number }
    resize: (opts: { width: number; height: number }) => MockNativeImage
    toPNG: () => Buffer
    toJPEG: () => Buffer
    toDataURL: () => string
  }

  function wrapImage(
    decoded: { width: number; height: number; rgb: Buffer; origPng?: Buffer } | null
  ): MockNativeImage {
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      return {
        isEmpty: () => true,
        getSize: () => ({ width: 0, height: 0 }),
        resize: () => wrapImage(null),
        toPNG: () => Buffer.alloc(0),
        toJPEG: () => Buffer.alloc(0),
        toDataURL: () => ''
      }
    }
    return {
      isEmpty: () => false,
      getSize: () => ({ width: decoded.width, height: decoded.height }),
      resize: ({ width, height }: { width: number; height: number }) => {
        const dw = Math.max(1, Math.round(width))
        const dh = Math.max(1, Math.round(height))
        return wrapImage({ width: dw, height: dh, rgb: resizeRgb(decoded.rgb, decoded.width, decoded.height, dw, dh) })
      },
      toPNG: () => decoded.origPng ?? encodePng(decoded.width, decoded.height, decoded.rgb),
      toJPEG: () => decoded.origPng ?? encodePng(decoded.width, decoded.height, decoded.rgb),
      toDataURL: () =>
        `data:image/png;base64,${(decoded.origPng ?? encodePng(decoded.width, decoded.height, decoded.rgb)).toString('base64')}`
    }
  }

  class FakeClipboardItem {
    readonly types: string[]
    private readonly items: Record<string, Blob>
    constructor(items: Record<string, Blob>) {
      this.items = items
      this.types = Object.keys(items)
    }
    async getType(type: string): Promise<Blob> {
      const val = this.items[type]
      if (!val) throw new Error(`Missing type ${type}`)
      return val
    }
  }

  class FakeBrowserWindow {
    private destroyed = false
    private bounds = { x: 100, y: 100, width: 320, height: 240 }
    readonly webContents = {
      id: 1,
      mainFrame: {},
      isDestroyed: () => this.destroyed,
      isLoading: () => false,
      getOSProcessId: () => 888,
      send: () => undefined,
      on: () => undefined,
      setWindowOpenHandler: () => undefined,
      setBackgroundThrottling: () => undefined
    }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true }
    getBounds() { return { ...this.bounds } }
    setBounds(b: { x: number; y: number; width: number; height: number }) { this.bounds = { ...b } }
    setAspectRatio() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setMenu() {}
    show() {}
    showInactive() {}
    hide() {}
    focus() {}
    once() {}
    on() {}
    loadURL() { return Promise.resolve() }
  }

  const state = {
    text: '',
    mimes: new Map<string, Buffer>(),
    writtenItems: [] as Array<{ types: string[]; getType: (t: string) => Promise<Blob> }>
  }

  return {
    mockState: state,
    MockClipboardItem: FakeClipboardItem,
    MockBrowserWindow: FakeBrowserWindow,
    makeRecognizablePng: (width: number, height: number, seed: number) => {
      const rgb = Buffer.alloc(width * height * 3)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3
          rgb[i] = (seed * 47 + x * 3) % 256
          rgb[i + 1] = (seed * 83 + y * 5) % 256
          rgb[i + 2] = (seed * 131 + (x ^ y)) % 256
        }
      }
      return { png: encodePng(width, height, rgb), rgb, width, height }
    },
    decodePng: decodePngBuffer,
    wrapImage
  }
})

vi.mock('electron', () => ({
  app: { isHidden: () => false },
  BrowserWindow: MockBrowserWindow,
  ClipboardItem: MockClipboardItem,
  clipboard: {
    has: async (mime: string) => mockState.mimes.has(mime),
    readText: async () => mockState.text,
    read: async () => {
      if (mockState.mimes.size === 0) return []
      const entries: Record<string, Blob> = {}
      for (const [mime, buf] of mockState.mimes.entries()) {
        entries[mime] = new Blob([new Uint8Array(buf)], { type: mime })
      }
      return [new MockClipboardItem(entries)]
    },
    writeText: async (text: string) => {
      mockState.text = text
      mockState.mimes.clear()
    },
    write: async (items: Array<{ types: string[]; getType: (t: string) => Promise<Blob> }>) => {
      mockState.writtenItems = items
    }
  },
  desktopCapturer: { getSources: async () => [] },
  dialog: { showSaveDialog: async () => ({ canceled: true }) },
  globalShortcut: { register: () => true, unregister: () => undefined },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  nativeImage: {
    createFromBuffer: (buf: Buffer) => {
      const d = decodePng(buf)
      if (!d) {
        return {
          isEmpty: () => true,
          getSize: () => ({ width: 0, height: 0 }),
          resize: () => ({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }), toPNG: () => Buffer.alloc(0), toJPEG: () => Buffer.alloc(0), toDataURL: () => '' }),
          toPNG: () => Buffer.alloc(0),
          toJPEG: () => Buffer.alloc(0),
          toDataURL: () => ''
        }
      }
      return (function wrap(cur: { width: number; height: number; rgb: Buffer; origPng?: Buffer }) {
        return {
          isEmpty: () => false,
          getSize: () => ({ width: cur.width, height: cur.height }),
          resize: ({ width, height }: { width: number; height: number }) => {
            const dw = Math.max(1, Math.round(width))
            const dh = Math.max(1, Math.round(height))
            const out = Buffer.alloc(dw * dh * 3)
            for (let y = 0; y < dh; y++) {
              const sy = Math.min(cur.height - 1, Math.floor((y * cur.height) / dh))
              for (let x = 0; x < dw; x++) {
                const sx = Math.min(cur.width - 1, Math.floor((x * cur.width) / dw))
                const si = (sy * cur.width + sx) * 3
                const di = (y * dw + x) * 3
                out[di] = cur.rgb[si]
                out[di + 1] = cur.rgb[si + 1]
                out[di + 2] = cur.rgb[si + 2]
              }
            }
            return wrap({ width: dw, height: dh, rgb: out })
          },
          toPNG: () => cur.origPng ?? makeRecognizablePng(cur.width, cur.height, 1).png,
          toJPEG: () => cur.origPng ?? makeRecognizablePng(cur.width, cur.height, 1).png,
          toDataURL: () => `data:image/png;base64,${(cur.origPng ?? buf).toString('base64')}`
        }
      })({ ...d, origPng: buf })
    },
    createFromDataURL: (dataUrl: string) => {
      const idx = dataUrl.indexOf(',')
      const buf = Buffer.from(idx >= 0 ? dataUrl.slice(idx + 1) : '', 'base64')
      const d = decodePng(buf)
      if (!d) {
        return {
          isEmpty: () => true,
          getSize: () => ({ width: 0, height: 0 }),
          resize: () => ({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }), toPNG: () => Buffer.alloc(0), toJPEG: () => Buffer.alloc(0), toDataURL: () => '' }),
          toPNG: () => Buffer.alloc(0),
          toJPEG: () => Buffer.alloc(0),
          toDataURL: () => ''
        }
      }
      return {
        isEmpty: () => false,
        getSize: () => ({ width: d.width, height: d.height }),
        resize: ({ width, height }: { width: number; height: number }) => ({
          isEmpty: () => false,
          getSize: () => ({ width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }),
          toPNG: () => makeRecognizablePng(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), 1).png,
          toJPEG: () => makeRecognizablePng(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), 1).png,
          toDataURL: () => dataUrl
        }),
        toPNG: () => buf,
        toJPEG: () => buf,
        toDataURL: () => dataUrl
      }
    }
  },
  screen: {
    getCursorScreenPoint: () => ({ x: 400, y: 300 }),
    getDisplayNearestPoint: () => ({ id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
    getDisplayMatching: () => ({ id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
    getAllDisplays: () => [{ id: 1, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }]
  },
  shell: { openExternal: async () => undefined },
  systemPreferences: { getMediaAccessStatus: () => 'granted' },
  webContents: { fromId: () => null }
}))

import { MEMORY_POLICY_PROFILES, MemoryManager } from '../src/main/core/memoryManager'
import { ClipboardHistoryService } from '../src/main/plugins/clipboardHistoryService'
import { ScreenshotService } from '../src/main/plugins/screenshotService'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function readCopiedClipboardPng(): Promise<Buffer> {
  expect(mockState.writtenItems.length).toBeGreaterThan(0)
  const blob = await mockState.writtenItems[0].getType('image/png')
  return Buffer.from(await blob.arrayBuffer())
}

beforeEach(() => {
  mockState.text = ''
  mockState.mimes.clear()
  mockState.writtenItems = []
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Regression Path 2: Image History Retention, Balanced Minimize Purge, Manual Delete & Restart', () => {
  it('keeps all 5 copied PNGs (1 pinned) copyable with exact decoded pixels across gentle, deep, and balanced-minimize background purge, and keeps 4 usable after manual delete & restart', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-13T07:00:00Z'))

    const dir = makeTempDir('mv-reg-img-')
    const clipSvc = new ClipboardHistoryService(dir, () => {}, {
      maxItems: MEMORY_POLICY_PROFILES.balanced.clipboardMaxItems,
      maxTotalChars: MEMORY_POLICY_PROFILES.balanced.clipboardMaxTotalChars,
      softKeepImages: MEMORY_POLICY_PROFILES.balanced.clipboardSoftKeepImages
    })

    const insertedAttachments: Array<{ fileName: string; bytes: Buffer }> = []
    const shotSvc = new ScreenshotService({
      userDataDir: dir,
      preloadPath: path.join(dir, 'preload.js'),
      getRendererEntryUrl: () => 'file:///index.html',
      getMainWindow: () => null,
      ensureMainWindow: () => undefined,
      onStateChanged: () => undefined,
      insertAttachmentPngToMain: async (buffer, fileName) => {
        insertedAttachments.push({ fileName, bytes: Buffer.from(buffer) })
        return { ok: true, status: 'inserted', relPath: `assets/${fileName}` }
      }
    })

    // 1. Copy 5 distinct small recognizable PNGs into clipboard history & screenshot history
    const specs = [
      { label: 'img-1', w: 48, h: 32, seed: 11 },
      { label: 'img-2-pinned', w: 56, h: 40, seed: 22 },
      { label: 'img-3', w: 64, h: 48, seed: 33 },
      { label: 'img-4', w: 72, h: 44, seed: 44 },
      { label: 'img-5', w: 80, h: 52, seed: 55 }
    ]

    const clipRecords: Array<{ label: string; id: string; width: number; height: number; rgb: Buffer; png: Buffer }> = []
    const shotRecords: Array<{ label: string; id: string; width: number; height: number; rgb: Buffer; png: Buffer }> = []

    for (const s of specs) {
      const fixture = makeRecognizablePng(s.w, s.h, s.seed)
      mockState.mimes.set('image/png', fixture.png)
      const clipEntry = await clipSvc.captureNow()
      expect(clipEntry?.kind).toBe('image')
      clipRecords.push({ label: s.label, id: clipEntry!.id, ...fixture })

      const shotCap = await shotSvc.captureFromClipboard()
      expect(shotCap.error).toBeUndefined()
      shotRecords.push({ label: s.label, id: shotCap.id!, ...fixture })
    }

    // Pin 1 of the 5 images (#2) + pin 1 active screenshot pin
    clipSvc.togglePin(clipRecords[1].id)
    const activePin = shotSvc.pinImage({
      dataUrl: `capture-frame://history/${encodeURIComponent(shotRecords[1].id)}`,
      width: specs[1].w,
      height: specs[1].h
    })
    expect(activePin).toBeTruthy()

    // Record IDs, order, and copyable bytes BEFORE any memory purge
    const orderBefore = clipSvc.getState().items.map((item) => ({ id: item.id, pinned: item.pinned }))
    expect(orderBefore).toHaveLength(5)

    const verifyAllCopyable = async (
      svc: ClipboardHistoryService,
      expected: typeof clipRecords,
      stage: string
    ) => {
      const currentIds = svc.getState().items.map((i) => i.id)
      expect(currentIds, `${stage}: expected ${expected.length} images`).toHaveLength(expected.length)
      for (const rec of expected) {
        expect(currentIds, `${stage}: ${rec.label} vanished`).toContain(rec.id)
        mockState.writtenItems = []
        const ok = await svc.copyItem(rec.id)
        expect(ok, `${stage}: copyItem(${rec.label}) failed`).toBe(true)
        const copiedPng = await readCopiedClipboardPng()
        const decoded = decodePng(copiedPng)
        expect(decoded, `${stage}: ${rec.label} failed PNG decode`).not.toBeNull()
        expect(decoded!.width, `${stage}: ${rec.label} width mismatch`).toBe(rec.width)
        expect(decoded!.height, `${stage}: ${rec.label} height mismatch`).toBe(rec.height)
        expect(decoded!.rgb.equals(rec.rgb), `${stage}: ${rec.label} pixel mismatch`).toBe(true)
      }
    }

    await verifyAllCopyable(clipSvc, clipRecords, 'baseline-before-trim')

    let backgroundIdleTrimCalls = 0
    const mgr = new MemoryManager({
      initialPolicy: 'balanced',
      getAppMetrics: () => [{ type: 'Browser', workingSetSizeKb: 220_000 }],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => 2,
      getActivityState: () => ({
        mainWindowVisible: false,
        visibleStandalonePluginCount: 1,
        syncInProgress: false,
        activeWorkbenchJobCount: 0
      }),
      getScreenshotMemoryStats: () => shotSvc.getMemoryStats(),
      getClipboardMemoryStats: () => clipSvc.getMemoryStats(),
      reclaimDatabaseMemory: () => 0,
      clearSessionCaches: async () => undefined,
      destroyIdleAuxWindows: () => false,
      trimScreenshotHistory: (mode) => shotSvc.trimHistoryForMemoryPressure(mode),
      trimClipboardHistory: (mode) => {
        backgroundIdleTrimCalls++
        return clipSvc.trimForMemoryPressure(mode)
      },
      notifyRendererTrim: () => undefined
    })

    // 2. Trigger gentle purge via MemoryManager
    const gentleP = mgr.release('gentle', 'pressure', 'all')
    await vi.advanceTimersByTimeAsync(250)
    await gentleP
    expect(clipSvc.getState().items.map((i) => ({ id: i.id, pinned: i.pinned }))).toEqual(orderBefore)
    await verifyAllCopyable(clipSvc, clipRecords, 'after-gentle-trim')

    // 3. Trigger deep purge via MemoryManager
    const deepP = mgr.release('deep', 'pressure', 'all')
    await vi.advanceTimersByTimeAsync(250)
    await deepP
    expect(clipSvc.getState().items.map((i) => ({ id: i.id, pinned: i.pinned }))).toEqual(orderBefore)
    await verifyAllCopyable(clipSvc, clipRecords, 'after-deep-trim')

    // 4. Trigger balanced-profile minimize/backgrounded idle purge (60s delay!)
    // Advance past cooldown so idle trim actually executes
    await vi.advanceTimersByTimeAsync(MEMORY_POLICY_PROFILES.balanced.autoTrimCooldownMs + 5_000)
    const callsBeforeBg = backgroundIdleTrimCalls
    mgr.notifyWindowBackgrounded()
    await vi.advanceTimersByTimeAsync(MEMORY_POLICY_PROFILES.balanced.backgroundTrimDelayMs + 1_000)
    expect(backgroundIdleTrimCalls).toBeGreaterThan(callsBeforeBg)
    expect(clipSvc.getState().items.map((i) => ({ id: i.id, pinned: i.pinned }))).toEqual(orderBefore)
    await verifyAllCopyable(clipSvc, clipRecords, 'after-balanced-minimize-idle-trim')

    // 5. Verify screenshot history within same session: active pin, copy & insert to note all still work with exact pixels
    expect(shotSvc.getState().pins).toHaveLength(1)
    expect(shotSvc.getState().history).toHaveLength(5)
    for (const shot of shotRecords) {
      const refUrl = `capture-frame://history/${encodeURIComponent(shot.id)}`
      mockState.writtenItems = []
      expect(await shotSvc.copyDataUrlToClipboard(refUrl)).toBe(true)
      const decodedCopy = decodePng(await readCopiedClipboardPng())
      expect(decodedCopy?.width).toBe(shot.width)
      expect(decodedCopy?.height).toBe(shot.height)
      expect(decodedCopy?.rgb.equals(shot.rgb)).toBe(true)

      const ins = await shotSvc.insertDataUrlToActiveNote(refUrl)
      expect(ins.ok).toBe(true)
      const decodedIns = decodePng(insertedAttachments.at(-1)!.bytes)
      expect(decodedIns?.rgb.equals(shot.rgb)).toBe(true)
    }

    // 6. Manually delete 1 unpinned image -> remaining 4 MUST still be copyable & pixel-identical!
    const deleted = clipRecords[0]
    const surviving4 = clipRecords.slice(1)
    clipSvc.deleteItem(deleted.id)
    expect(clipSvc.getState().items.some((i) => i.id === deleted.id)).toBe(false)
    await verifyAllCopyable(clipSvc, surviving4, 'after-manual-delete-1')

    // 7. Restart persistence within budget -> reopen ClipboardHistoryService & verify all 4 still copy & decode!
    clipSvc.stop()
    const clipSvcReopened = new ClipboardHistoryService(dir, () => {}, {
      maxItems: MEMORY_POLICY_PROFILES.balanced.clipboardMaxItems,
      maxTotalChars: MEMORY_POLICY_PROFILES.balanced.clipboardMaxTotalChars,
      softKeepImages: MEMORY_POLICY_PROFILES.balanced.clipboardSoftKeepImages
    })
    await verifyAllCopyable(clipSvcReopened, surviving4, 'after-restart-reopen')
    clipSvcReopened.stop()

    // 8. Screenshot session close cleans up session blobs cleanly
    shotSvc.destroy()
    expect(fs.readdirSync(path.join(dir, 'screenshot-blobs'))).toHaveLength(0)
    mgr.stop()
  })
})
