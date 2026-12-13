import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Real minimal PNG encoder/decoder + structured JPEG test codec carrying real RGB pixels & dimensions
const {
  mockState,
  MockClipboardItem,
  MockBrowserWindow,
  encodeRealPng,
  decodeImagePixels
} = vi.hoisted(() => {
  function crc32(buf: Buffer): number {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i]
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return (c ^ 0xffffffff) >>> 0
  }

  function makeChunk(type: string, data: Buffer): Buffer {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }

  function encodePng(width: number, height: number, rgb: Buffer, extraPaddingBytes = 0): Buffer {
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
    const idat = zlib.deflateSync(raw, { level: 1 })
    const chunks: Buffer[] = [
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', idat)
    ]
    if (extraPaddingBytes > 0) {
      chunks.push(makeChunk('tEXt', Buffer.alloc(extraPaddingBytes, 0x58)))
    }
    chunks.push(makeChunk('IEND', Buffer.alloc(0)))
    return Buffer.concat(chunks)
  }

  // Structured JPEG test container (starts with real JPEG SOI FF D8 + APP9 payload carrying dimensions & RGB pixels)
  const JPG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe9, 0x4d, 0x56, 0x4a, 0x50])
  function encodeTestJpeg(width: number, height: number, rgb: Buffer): Buffer {
    const header = Buffer.alloc(16)
    JPG_MAGIC.copy(header, 0)
    header.writeUInt32BE(width, 8)
    header.writeUInt32BE(height, 12)
    const body = zlib.deflateSync(rgb, { level: 1 })
    return Buffer.concat([header, body, Buffer.from([0xff, 0xd9])])
  }

  function decodePixels(buf: Buffer): { format: 'png' | 'jpg'; width: number; height: number; rgb: Buffer } | null {
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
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
      return { format: 'png', width, height, rgb }
    }
    if (buf.length > 18 && buf.subarray(0, 8).equals(JPG_MAGIC)) {
      const width = buf.readUInt32BE(8)
      const height = buf.readUInt32BE(12)
      const rgb = zlib.inflateSync(buf.subarray(16, buf.length - 2))
      return { format: 'jpg', width, height, rgb }
    }
    return null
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

  const state = {
    text: '',
    mimes: new Map<string, Buffer>(),
    writtenItems: [] as Array<{ types: string[]; getType: (t: string) => Promise<Blob> }>,
    writtenText: null as string | null,
    forceOversizedPngBytes: 0
  }

  function makeNativeImg(decoded: { width: number; height: number; rgb: Buffer; origPng?: Buffer } | null) {
    const empty = !decoded || decoded.width <= 0 || decoded.height <= 0
    return {
      isEmpty: () => empty,
      getSize: () => (empty ? { width: 0, height: 0 } : { width: decoded!.width, height: decoded!.height }),
      resize: ({ width, height }: { width: number; height: number }) => {
        if (empty) return makeNativeImg(null)
        const w = Math.max(1, Math.round(width))
        const h = Math.max(1, Math.round(height))
        return makeNativeImg({ width: w, height: h, rgb: resizeRgb(decoded!.rgb, decoded!.width, decoded!.height, w, h) })
      },
      toPNG: () => {
        if (empty) return Buffer.alloc(0)
        if (decoded!.origPng && state.forceOversizedPngBytes === 0) {
          return decoded!.origPng
        }
        return encodePng(decoded!.width, decoded!.height, decoded!.rgb, state.forceOversizedPngBytes)
      },
      toJPEG: () => {
        if (empty) return Buffer.alloc(0)
        return encodeTestJpeg(decoded!.width, decoded!.height, decoded!.rgb)
      },
      toDataURL: () => {
        if (empty) return ''
        const buf = encodePng(decoded!.width, decoded!.height, decoded!.rgb)
        return `data:image/png;base64,${buf.toString('base64')}`
      }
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
    private bounds = { x: 100, y: 100, width: 400, height: 300 }
    readonly webContents = {
      id: 1,
      mainFrame: {},
      isDestroyed: () => this.destroyed,
      isLoading: () => false,
      getOSProcessId: () => 999,
      send: () => undefined,
      on: () => undefined,
      setWindowOpenHandler: () => undefined,
      setBackgroundThrottling: () => undefined
    }
    constructor(opts?: { x?: number; y?: number; width?: number; height?: number }) {
      this.bounds = {
        x: opts?.x ?? 100,
        y: opts?.y ?? 100,
        width: opts?.width ?? 400,
        height: opts?.height ?? 300
      }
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

  return {
    mockState: state,
    MockClipboardItem: FakeClipboardItem,
    MockBrowserWindow: FakeBrowserWindow,
    encodeRealPng: (width: number, height: number, seed: number, extraPadding = 0) => {
      // Recognizable geometric color-band image per seed (realistic PNG/JPEG compression size)
      const rgb = Buffer.alloc(width * height * 3)
      const r0 = (seed * 53 + 20) % 256
      const g0 = (seed * 97 + 40) % 256
      const b0 = (seed * 149 + 60) % 256
      for (let y = 0; y < height; y++) {
        const band = Math.floor((y * 4) / height)
        const r = (r0 + band * 37) % 256
        const g = (g0 + band * 29) % 256
        const b = (b0 + band * 19) % 256
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3
          const accent = x < width / 4 ? 40 : 0
          rgb[i] = (r + accent) % 256
          rgb[i + 1] = g
          rgb[i + 2] = b
        }
      }
      return { png: encodePng(width, height, rgb, extraPadding), rgb }
    },
    decodeImagePixels: decodePixels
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
      mockState.writtenText = text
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
      const d = decodeImagePixels(buf)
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
      const origPng = d.format === 'png' ? buf : undefined
      // Re-create via real pixel helper
      const decoded = { width: d.width, height: d.height, rgb: d.rgb, origPng }
      return (function wrap(cur: typeof decoded) {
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
            return wrap({ width: dw, height: dh, rgb: out, origPng: undefined })
          },
          toPNG: () => {
            if (cur.origPng && mockState.forceOversizedPngBytes === 0) return cur.origPng
            // Encode fresh PNG from cur.rgb
            const rowLen = 1 + cur.width * 3
            const raw = Buffer.alloc(rowLen * cur.height)
            for (let y = 0; y < cur.height; y++) {
              raw[y * rowLen] = 0
              cur.rgb.copy(raw, y * rowLen + 1, y * cur.width * 3, (y + 1) * cur.width * 3)
            }
            const crc32 = (b: Buffer) => {
              let c = 0xffffffff
              for (let i = 0; i < b.length; i++) {
                c ^= b[i]
                for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
              }
              return (c ^ 0xffffffff) >>> 0
            }
            const chunk = (type: string, data: Buffer) => {
              const t = Buffer.from(type, 'ascii')
              const len = Buffer.alloc(4)
              len.writeUInt32BE(data.length, 0)
              const crc = Buffer.alloc(4)
              crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
              return Buffer.concat([len, t, data, crc])
            }
            const ihdr = Buffer.alloc(13)
            ihdr.writeUInt32BE(cur.width, 0)
            ihdr.writeUInt32BE(cur.height, 4)
            ihdr[8] = 8
            ihdr[9] = 2
            const chunks = [
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
              chunk('IHDR', ihdr),
              chunk('IDAT', zlib.deflateSync(raw, { level: 1 }))
            ]
            if (mockState.forceOversizedPngBytes > 0) {
              chunks.push(chunk('tEXt', Buffer.alloc(mockState.forceOversizedPngBytes, 0x58)))
            }
            chunks.push(chunk('IEND', Buffer.alloc(0)))
            return Buffer.concat(chunks)
          },
          toJPEG: () => {
            const magic = Buffer.from([0xff, 0xd8, 0xff, 0xe9, 0x4d, 0x56, 0x4a, 0x50])
            const header = Buffer.alloc(16)
            magic.copy(header, 0)
            header.writeUInt32BE(cur.width, 8)
            header.writeUInt32BE(cur.height, 12)
            return Buffer.concat([header, zlib.deflateSync(cur.rgb, { level: 1 }), Buffer.from([0xff, 0xd9])])
          },
          toDataURL: () => {
            const png = encodeRealPng(cur.width, cur.height, 1).png
            return `data:image/png;base64,${png.toString('base64')}`
          }
        }
      })(decoded)
    },
    createFromDataURL: (dataUrl: string) => {
      const idx = dataUrl.indexOf(',')
      const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : ''
      const buf = Buffer.from(b64, 'base64')
      // Reuse createFromBuffer logic
      const d = decodeImagePixels(buf)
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
      const cur = { width: d.width, height: d.height, rgb: d.rgb, origPng: d.format === 'png' ? buf : undefined }
      return (function wrap(c: typeof cur) {
        return {
          isEmpty: () => false,
          getSize: () => ({ width: c.width, height: c.height }),
          resize: ({ width, height }: { width: number; height: number }) => {
            const dw = Math.max(1, Math.round(width))
            const dh = Math.max(1, Math.round(height))
            const out = Buffer.alloc(dw * dh * 3)
            for (let y = 0; y < dh; y++) {
              const sy = Math.min(c.height - 1, Math.floor((y * c.height) / dh))
              for (let x = 0; x < dw; x++) {
                const sx = Math.min(c.width - 1, Math.floor((x * c.width) / dw))
                const si = (sy * c.width + sx) * 3
                const di = (y * dw + x) * 3
                out[di] = c.rgb[si]
                out[di + 1] = c.rgb[si + 1]
                out[di + 2] = c.rgb[si + 2]
              }
            }
            return wrap({ width: dw, height: dh, rgb: out, origPng: undefined })
          },
          toPNG: () => {
            if (c.origPng && mockState.forceOversizedPngBytes === 0) return c.origPng
            const rowLen = 1 + c.width * 3
            const raw = Buffer.alloc(rowLen * c.height)
            for (let y = 0; y < c.height; y++) {
              raw[y * rowLen] = 0
              c.rgb.copy(raw, y * rowLen + 1, y * c.width * 3, (y + 1) * c.width * 3)
            }
            const crc32 = (b: Buffer) => {
              let v = 0xffffffff
              for (let i = 0; i < b.length; i++) {
                v ^= b[i]
                for (let k = 0; k < 8; k++) v = (v >>> 1) ^ (0xedb88320 & -(v & 1))
              }
              return (v ^ 0xffffffff) >>> 0
            }
            const chunk = (type: string, data: Buffer) => {
              const t = Buffer.from(type, 'ascii')
              const len = Buffer.alloc(4)
              len.writeUInt32BE(data.length, 0)
              const crc = Buffer.alloc(4)
              crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
              return Buffer.concat([len, t, data, crc])
            }
            const ihdr = Buffer.alloc(13)
            ihdr.writeUInt32BE(c.width, 0)
            ihdr.writeUInt32BE(c.height, 4)
            ihdr[8] = 8
            ihdr[9] = 2
            const chunks = [
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
              chunk('IHDR', ihdr),
              chunk('IDAT', zlib.deflateSync(raw, { level: 1 }))
            ]
            if (mockState.forceOversizedPngBytes > 0) {
              chunks.push(chunk('tEXt', Buffer.alloc(mockState.forceOversizedPngBytes, 0x58)))
            }
            chunks.push(chunk('IEND', Buffer.alloc(0)))
            return Buffer.concat(chunks)
          },
          toJPEG: () => {
            const magic = Buffer.from([0xff, 0xd8, 0xff, 0xe9, 0x4d, 0x56, 0x4a, 0x50])
            const header = Buffer.alloc(16)
            magic.copy(header, 0)
            header.writeUInt32BE(c.width, 8)
            header.writeUInt32BE(c.height, 12)
            return Buffer.concat([header, zlib.deflateSync(c.rgb, { level: 1 }), Buffer.from([0xff, 0xd9])])
          },
          toDataURL: () => `data:image/png;base64,${buf.toString('base64')}`
        }
      })(cur)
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

import { ConfigStore } from '../src/main/core/configStore'
import { MEMORY_POLICY_PROFILES, MemoryManager } from '../src/main/core/memoryManager'
import { ClipboardHistoryService } from '../src/main/plugins/clipboardHistoryService'
import { ScreenshotService } from '../src/main/plugins/screenshotService'

const tempDirs: string[] = []
function makeTempDir(prefix = 'mv-batch1-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function readWrittenClipboardPng(): Promise<Buffer> {
  expect(mockState.writtenItems.length).toBeGreaterThan(0)
  const blob = await mockState.writtenItems[0].getType('image/png')
  return Buffer.from(await blob.arrayBuffer())
}

beforeEach(() => {
  mockState.text = ''
  mockState.mimes.clear()
  mockState.writtenItems = []
  mockState.writtenText = null
  mockState.forceOversizedPngBytes = 0
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Batch 1: Preserve image history & decouple hot cache trim from history deletion', () => {
  it('preserves 5 recognizable images (1 pinned) across gentle, deep, idle, policy switch, and double trim with lossless PNG & JPEG pixel verification', async () => {
    const dir = makeTempDir('mv-b1-5imgs-')
    const configStore = new ConfigStore(dir)
    const retention = configStore.getHistoryRetentionConfig()

    const clipSvc = new ClipboardHistoryService(dir, () => {}, {
      maxItems: retention.clipboardMaxItems,
      maxTotalChars: retention.clipboardMaxTotalChars,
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
    shotSvc.setHistoryCapacity(retention.screenshotMaxItems, retention.screenshotMaxBytes)

    // Prepare 5 recognizable distinct images (4 PNG + 1 oversized PNG that triggers JPEG fallback)
    const fixtures = [
      { w: 420, h: 300, seed: 1, jpegFallback: false },
      { w: 460, h: 320, seed: 2, jpegFallback: false },
      { w: 500, h: 340, seed: 3, jpegFallback: false },
      { w: 540, h: 360, seed: 4, jpegFallback: false },
      { w: 480, h: 360, seed: 5, jpegFallback: true }
    ]

    const recordedClip: Array<{ id: string; expectedPng?: Buffer; expectedRgb: Buffer; w: number; h: number; jpegFallback: boolean }> = []
    const recordedShots: Array<{ id: string; png: Buffer }> = []

    for (const f of fixtures) {
      const { png, rgb } = encodeRealPng(f.w, f.h, f.seed)
      // 1) Ingest into ClipboardHistoryService
      mockState.forceOversizedPngBytes = f.jpegFallback ? 2_600_000 : 0
      const entry = clipSvc.recordImageDataUrl(`data:image/png;base64,${png.toString('base64')}`, f.w, f.h)
      mockState.forceOversizedPngBytes = 0
      expect(entry).toBeTruthy()
      recordedClip.push({
        id: entry!.id,
        expectedPng: f.jpegFallback ? undefined : png,
        expectedRgb: rgb,
        w: f.w,
        h: f.h,
        jpegFallback: f.jpegFallback
      })

      // 2) Ingest into ScreenshotService via clipboard capture path
      mockState.mimes.set('image/png', png)
      const cap = await shotSvc.captureFromClipboard()
      expect(cap.error).toBeUndefined()
      expect(cap.id).toBeTruthy()
      recordedShots.push({ id: cap.id!, png })
    }

    // Pin the 2nd clipboard image & pin 1 active floating screenshot pin
    clipSvc.togglePin(recordedClip[1].id)
    const activePin = shotSvc.pinImage({
      dataUrl: `capture-frame://history/${encodeURIComponent(recordedShots[0].id)}`,
      width: 420,
      height: 300
    })
    expect(activePin).toBeTruthy()

    const clipOrderBefore = clipSvc.getState().items.map((i) => ({ id: i.id, pinned: i.pinned, fp: i.fingerprint }))
    const shotOrderBefore = shotSvc.getState().history.map((h) => ({ id: h.id, dataUrl: h.dataUrl, hasThumb: Boolean(h.thumbnailDataUrl) }))
    expect(clipOrderBefore).toHaveLength(5)
    expect(shotOrderBefore).toHaveLength(5)
    expect(shotOrderBefore.every((h) => h.dataUrl.startsWith('capture-frame://history/') && h.hasThumb)).toBe(true)

    const mgr = new MemoryManager({
      initialPolicy: 'balanced',
      getAppMetrics: () => [{ type: 'Browser', workingSetSizeKb: 200_000 }],
      getProcessMemoryUsage: () => process.memoryUsage(),
      getWindowCount: () => 2,
      getScreenshotMemoryStats: () => shotSvc.getMemoryStats(),
      getClipboardMemoryStats: () => clipSvc.getMemoryStats(),
      reclaimDatabaseMemory: () => 0,
      clearSessionCaches: async () => undefined,
      destroyIdleAuxWindows: () => false,
      trimScreenshotHistory: (mode) => shotSvc.trimHistoryForMemoryPressure(mode),
      trimClipboardHistory: (mode) => clipSvc.trimForMemoryPressure(mode),
      notifyRendererTrim: () => undefined,
      onPolicyChanged: (_p, profile) => {
        shotSvc.setHotCacheBudget(profile.screenshotSoftKeep)
        clipSvc.setHotCacheBudget(profile.clipboardSoftKeepImages)
      }
    })

    // Trigger: gentle -> deep -> background idle -> policy switches -> two consecutive trims
    await mgr.release('gentle', 'pressure', 'all')
    await mgr.release('deep', 'pressure', 'all')
    await mgr.release('gentle', 'idle', 'all')
    mgr.setPolicy(configStore.setMemoryPolicy('eco'))
    mgr.setPolicy(configStore.setMemoryPolicy('performance'))
    mgr.setPolicy(configStore.setMemoryPolicy('eco'))
    const double1 = clipSvc.trimForMemoryPressure('deep')
    const double2 = clipSvc.trimForMemoryPressure('deep')
    const shotDouble1 = shotSvc.trimHistoryForMemoryPressure('deep')
    const shotDouble2 = shotSvc.trimHistoryForMemoryPressure('deep')

    // Only index & thumbnails live in main process -> 0 evicted bytes, while disk blobs remain accounted separately!
    expect(double1).toBe(0)
    expect(double2).toBe(0)
    expect(shotDouble1).toBe(0)
    expect(shotDouble2).toBe(0)
    expect(clipSvc.getMemoryStats().diskBlobCount).toBe(5)
    expect(clipSvc.getMemoryStats().diskBlobBytes).toBeGreaterThan(0)
    expect(shotSvc.getMemoryStats().historyDiskBytes).toBeGreaterThan(0)

    // Verify clipboard order, metadata, thumbnails, full-res preview, and copy!
    const clipAfter = clipSvc.getState().items
    expect(clipAfter.map((i) => ({ id: i.id, pinned: i.pinned, fp: i.fingerprint }))).toEqual(clipOrderBefore)
    for (const rec of recordedClip) {
      const fullUrl = await clipSvc.getFullImageDataUrl(rec.id)
      expect(fullUrl).toBeTruthy()
      const previewBuf = Buffer.from(fullUrl!.slice(fullUrl!.indexOf(',') + 1), 'base64')

      const copied = await clipSvc.copyItem(rec.id)
      expect(copied).toBe(true)
      const copiedPngBuf = await readWrittenClipboardPng()

      if (!rec.jpegFallback) {
        // Exact byte match for PNG path!
        expect(previewBuf.equals(rec.expectedPng!)).toBe(true)
        expect(copiedPngBuf.equals(rec.expectedPng!)).toBe(true)
      } else {
        // JPEG fallback path: verify JPEG header in preview + decoded dimensions & pixels after copy transcode
        expect(fullUrl!.startsWith('data:image/jpeg;base64,')).toBe(true)
        const decodedPreview = decodeImagePixels(previewBuf)
        expect(decodedPreview?.width).toBe(rec.w)
        expect(decodedPreview?.height).toBe(rec.h)
        expect(decodedPreview?.rgb.equals(rec.expectedRgb)).toBe(true)

        const decodedCopy = decodeImagePixels(copiedPngBuf)
        expect(decodedCopy?.format).toBe('png')
        expect(decodedCopy?.width).toBe(rec.w)
        expect(decodedCopy?.height).toBe(rec.h)
        expect(decodedCopy?.rgb.equals(rec.expectedRgb)).toBe(true)
      }
    }

    // Verify ScreenshotService history order, thumbnails, active pin, copy, and paste back to note!
    const shotStateAfter = shotSvc.getState()
    expect(shotStateAfter.pins).toHaveLength(1)
    expect(shotStateAfter.pins[0].id).toBe(activePin!.id)
    expect(
      shotStateAfter.history.map((h) => ({ id: h.id, dataUrl: h.dataUrl, hasThumb: Boolean(h.thumbnailDataUrl) }))
    ).toEqual(shotOrderBefore)

    for (const shot of recordedShots) {
      const refUrl = `capture-frame://history/${encodeURIComponent(shot.id)}`
      expect(shotSvc.getHistoryImageResource(shot.id)?.filePath).toBeTruthy()
      const copyOk = await shotSvc.copyDataUrlToClipboard(refUrl)
      expect(copyOk).toBe(true)
      expect((await readWrittenClipboardPng()).equals(shot.png)).toBe(true)

      const insertRes = await shotSvc.insertDataUrlToActiveNote(refUrl)
      expect(insertRes.ok).toBe(true)
      expect(insertedAttachments.at(-1)?.bytes.equals(shot.png)).toBe(true)
    }

    // Restart recovery for clipboard (all 5 images survive restart!)
    clipSvc.stop()
    const reloadedConfig = new ConfigStore(dir)
    // Switching to eco did NOT shrink the independent balanced retention limits!
    expect(reloadedConfig.getMemoryPolicy()).toBe('eco')
    expect(reloadedConfig.getHistoryRetentionConfig().clipboardMaxItems).toBe(
      MEMORY_POLICY_PROFILES.balanced.clipboardMaxItems
    )
    const clipSvc2 = new ClipboardHistoryService(dir, () => {}, {
      maxItems: reloadedConfig.getHistoryRetentionConfig().clipboardMaxItems,
      maxTotalChars: reloadedConfig.getHistoryRetentionConfig().clipboardMaxTotalChars
    })
    expect(clipSvc2.getState().items.map((i) => i.id)).toEqual(clipOrderBefore.map((i) => i.id))
    const reloadedFull0 = await clipSvc2.getFullImageDataUrl(recordedClip[0].id)
    expect(Buffer.from(reloadedFull0!.slice(reloadedFull0!.indexOf(',') + 1), 'base64').equals(recordedClip[0].expectedPng!)).toBe(true)

    // Explicit delete & clear still work and delete blobs
    clipSvc2.deleteItem(recordedClip[0].id)
    expect(clipSvc2.getState().items).toHaveLength(4)
    expect(clipSvc2.getMemoryStats().diskBlobCount).toBe(4)
    clipSvc2.clearUnpinned()
    expect(clipSvc2.getState().items).toHaveLength(1)
    expect(clipSvc2.getState().items[0].id).toBe(recordedClip[1].id)
    expect(clipSvc2.getMemoryStats().diskBlobCount).toBe(1)
    clipSvc2.stop()

    // Screenshot explicit clear & destroy session cleanup
    shotSvc.clearHistory()
    expect(shotSvc.getState().history).toHaveLength(0)
    expect(shotSvc.getMemoryStats().historyDiskBytes).toBe(0)
    mockState.mimes.set('image/png', recordedShots[0].png)
    await shotSvc.captureFromClipboard()
    expect(fs.readdirSync(path.join(dir, 'screenshot-blobs')).length).toBe(1)
    shotSvc.destroy()
    expect(fs.readdirSync(path.join(dir, 'screenshot-blobs')).length).toBe(0)
  })

  it('preserves pre-upgrade history capacity on existing installs and balanced capacity on fresh installs across policy switches', () => {
    // 1. Old eco installation upgrading
    const oldEcoDir = makeTempDir('mv-b1-old-eco-')
    fs.writeFileSync(
      path.join(oldEcoDir, 'markvault-config.json'),
      JSON.stringify({ memoryPolicy: 'eco', theme: 'system' }),
      'utf8'
    )
    const oldEcoStore = new ConfigStore(oldEcoDir)
    expect(oldEcoStore.getHistoryRetentionConfig()).toEqual({
      screenshotMaxItems: MEMORY_POLICY_PROFILES.eco.screenshotMaxItems,
      screenshotMaxBytes: MEMORY_POLICY_PROFILES.eco.screenshotMaxBytes,
      clipboardMaxItems: MEMORY_POLICY_PROFILES.eco.clipboardMaxItems,
      clipboardMaxTotalChars: MEMORY_POLICY_PROFILES.eco.clipboardMaxTotalChars
    })
    oldEcoStore.setMemoryPolicy('performance')
    expect(new ConfigStore(oldEcoDir).getHistoryRetentionConfig().clipboardMaxItems).toBe(
      MEMORY_POLICY_PROFILES.eco.clipboardMaxItems
    )

    // 2. Fresh installation switching to eco immediately keeps balanced history limits across restart
    const freshDir = makeTempDir('mv-b1-fresh-')
    const freshStore = new ConfigStore(freshDir)
    expect(freshStore.getHistoryRetentionConfig().clipboardMaxItems).toBe(
      MEMORY_POLICY_PROFILES.balanced.clipboardMaxItems
    )
    freshStore.setMemoryPolicy('eco')
    const reopenedFresh = new ConfigStore(freshDir)
    expect(reopenedFresh.getMemoryPolicy()).toBe('eco')
    expect(reopenedFresh.getHistoryRetentionConfig().clipboardMaxItems).toBe(
      MEMORY_POLICY_PROFILES.balanced.clipboardMaxItems
    )
    expect(reopenedFresh.getHistoryRetentionConfig().screenshotMaxItems).toBe(
      MEMORY_POLICY_PROFILES.balanced.screenshotMaxItems
    )
  })

  it('enforces bounded capacity on new records using original record sizes so disk blobs never grow unboundedly', () => {
    const dir = makeTempDir('mv-b1-cap-')
    // Small retention budget: 800,000 chars (~600 KB binary)
    const svc = new ClipboardHistoryService(dir, () => {}, {
      maxItems: 40,
      maxTotalChars: 800_000
    })

    // Each image is ~300 KB PNG (~400,000 original base64 chars), thumbnail is tiny (~10 KB)
    for (let i = 1; i <= 5; i++) {
      const { png } = encodeRealPng(400, 300, i, 290_000)
      const entry = svc.recordImageDataUrl(`data:image/png;base64,${png.toString('base64')}`, 400, 300)
      expect(entry).toBeTruthy()
      // Thumbnail stored inline is tiny
      expect(entry!.value.length).toBeLessThan(80_000)
    }

    // Because original record size (~400k chars each) is accounted, max 2 fit in 800k budget (NOT all 5!)
    expect(svc.getState().items.length).toBeLessThanOrEqual(2)
    svc.stop()
    expect(fs.readdirSync(path.join(dir, 'clipboard-blobs')).length).toBeLessThanOrEqual(2)
  })

  it('handles legacy inline image records and simulated disk write failures without losing copyable data or stranding index blobs', async () => {
    const dir = makeTempDir('mv-b1-fail-')
    const { png } = encodeRealPng(480, 360, 7, 90_000)
    const inlineDataUrl = `data:image/png;base64,${png.toString('base64')}`
    expect(inlineDataUrl.length).toBeGreaterThan(96_000)

    const legacyFp = 'a'.repeat(64)
    fs.writeFileSync(
      path.join(dir, 'clipboard-history.json'),
      JSON.stringify({
        version: 1,
        monitoring: false,
        items: [
          {
            id: 'legacy-1',
            kind: 'image',
            value: inlineDataUrl,
            fingerprint: legacyFp,
            savedAt: Date.now(),
            pinned: false,
            width: 480,
            height: 360
          }
        ]
      }),
      'utf8'
    )

    // 1) Simulate blob write failure during load & trim -> sole inline copy MUST be preserved and copyable!
    const origWriteFileSync = fs.writeFileSync
    let failBlobWrites = true
    let failIndexWrites = false
    vi.spyOn(fs, 'writeFileSync').mockImplementation((filePath, data, opts) => {
      const p = String(filePath)
      if (failBlobWrites && p.includes('clipboard-blobs')) {
        throw new Error('ENOSPC simulated blob write failure')
      }
      if (failIndexWrites && p.includes('clipboard-history.json')) {
        throw new Error('EIO simulated index write failure')
      }
      return origWriteFileSync.call(fs, filePath, data, opts as fs.WriteFileOptions)
    })

    const svc = new ClipboardHistoryService(dir, () => {})
    expect(svc.getState().items).toHaveLength(1)
    expect(svc.getState().items[0].value).toBe(inlineDataUrl)
    // Deep trim with failing disk keeps inline copy intact & reports 0 evicted
    expect(svc.trimForMemoryPressure('deep')).toBe(0)
    expect(svc.getState().items[0].value).toBe(inlineDataUrl)
    expect(await svc.copyItem('legacy-1')).toBe(true)
    expect((await readWrittenClipboardPng()).equals(png)).toBe(true)

    // 2) Once disk recovers, deep trim offloads inline payload to verified blob + small thumbnail & reports evicted in-memory bytes
    failBlobWrites = false
    const evicted = svc.trimForMemoryPressure('deep')
    expect(evicted).toBeGreaterThan(50_000)
    expect(svc.getState().items).toHaveLength(1)
    expect(svc.getState().items[0].value.length).toBeLessThan(inlineDataUrl.length / 2)
    expect(svc.getMemoryStats().diskBlobCount).toBe(1)
    expect(await svc.copyItem('legacy-1')).toBe(true)
    expect((await readWrittenClipboardPng()).equals(png)).toBe(true)

    // Save index once cleanly so legacy-1 is persisted on disk
    svc.stop()

    // 3) Reopen & simulate index write failure during deleteItem -> old index blob MUST stay intact until save succeeds!
    const svc2 = new ClipboardHistoryService(dir, () => {})
    failIndexWrites = true
    svc2.deleteItem('legacy-1')
    // Index write failed -> blob referenced by previous persisted index is NOT deleted yet!
    expect(fs.readdirSync(path.join(dir, 'clipboard-blobs')).length).toBe(1)

    // 4) Once index write succeeds on stop(), orphan blob is cleaned up cleanly
    failIndexWrites = false
    svc2.stop()
    expect(fs.readdirSync(path.join(dir, 'clipboard-blobs')).length).toBe(0)
  })

  it('preserves sole inline screenshot image when screenshot blob write fails and offloads once disk recovers', async () => {
    const dir = makeTempDir('mv-b1-shot-fail-')
    const shotSvc = new ScreenshotService({
      userDataDir: dir,
      preloadPath: path.join(dir, 'preload.js'),
      getRendererEntryUrl: () => 'file:///index.html',
      getMainWindow: () => null,
      ensureMainWindow: () => undefined,
      onStateChanged: () => undefined
    })

    const { png } = encodeRealPng(400, 300, 9, 40_000)
    const origWriteFileSync = fs.writeFileSync
    let failShotBlob = true
    vi.spyOn(fs, 'writeFileSync').mockImplementation((filePath, data, opts) => {
      if (failShotBlob && String(filePath).includes('screenshot-blobs')) {
        throw new Error('EACCES simulated screenshot blob failure')
      }
      return origWriteFileSync.call(fs, filePath, data, opts as fs.WriteFileOptions)
    })

    mockState.mimes.set('image/png', png)
    const cap = await shotSvc.captureFromClipboard()
    expect(cap.error).toBeUndefined()
    // Blob write failed -> item falls back to inline dataUrl
    expect(shotSvc.getState().history[0].dataUrl.startsWith('data:image/png;base64,')).toBe(true)

    // Trim while disk still fails -> preserves sole inline dataUrl, evicts 0
    expect(shotSvc.trimHistoryForMemoryPressure('deep')).toBe(0)
    expect(shotSvc.getState().history[0].dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(await shotSvc.copyDataUrlToClipboard(shotSvc.getState().history[0].dataUrl)).toBe(true)
    expect((await readWrittenClipboardPng()).equals(png)).toBe(true)

    // Disk recovers -> trim offloads inline dataUrl to capture-frame://history/ while keeping thumbnail & history item
    failShotBlob = false
    const evicted = shotSvc.trimHistoryForMemoryPressure('deep')
    expect(evicted).toBeGreaterThan(20_000)
    expect(shotSvc.getState().history).toHaveLength(1)
    expect(shotSvc.getState().history[0].dataUrl.startsWith('capture-frame://history/')).toBe(true)
    expect(Boolean(shotSvc.getState().history[0].thumbnailDataUrl)).toBe(true)
    expect(await shotSvc.copyDataUrlToClipboard(shotSvc.getState().history[0].dataUrl)).toBe(true)
    expect((await readWrittenClipboardPng()).equals(png)).toBe(true)

    shotSvc.destroy()
  })
})
