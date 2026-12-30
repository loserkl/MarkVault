import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockClipboardState, mockImageState, MockClipboardItem, makeFakeNativeImage } = vi.hoisted(() => {
  const clipboardState = {
    text: '',
    mimes: new Map<string, Buffer>(),
    writtenText: null as string | null,
    writtenItems: [] as unknown[]
  }
  const imageState = {
    pngSizeBytes: 1200,
    jpegSizeBytes: 800,
    width: 640,
    height: 480
  }
  function createFakeNativeImage(raw: Buffer) {
    const isEmpty = raw.length === 0
    return {
      isEmpty: () => isEmpty,
      getSize: () => ({ width: imageState.width, height: imageState.height }),
      resize: ({ width, height }: { width: number; height: number }) =>
        createFakeNativeImage(Buffer.concat([raw, Buffer.from(`:${width}x${height}`)])),
      toPNG: () => {
        const out = Buffer.alloc(imageState.pngSizeBytes, 0x42)
        raw.subarray(0, Math.min(raw.length, out.length)).copy(out)
        return out
      },
      toJPEG: () => {
        const out = Buffer.alloc(imageState.jpegSizeBytes, 0x55)
        raw.subarray(0, Math.min(raw.length, out.length)).copy(out)
        return out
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
  return {
    mockClipboardState: clipboardState,
    mockImageState: imageState,
    MockClipboardItem: FakeClipboardItem,
    makeFakeNativeImage: createFakeNativeImage
  }
})

vi.mock('electron', () => ({
  ClipboardItem: MockClipboardItem,
  clipboard: {
    has: async (mime: string) => mockClipboardState.mimes.has(mime),
    readText: async () => mockClipboardState.text,
    read: async () => {
      if (mockClipboardState.mimes.size === 0) return []
      const entries: Record<string, Blob> = {}
      for (const [mime, buf] of mockClipboardState.mimes.entries()) {
        entries[mime] = new Blob([new Uint8Array(buf)], { type: mime })
      }
      return [new MockClipboardItem(entries)]
    },
    writeText: async (text: string) => {
      mockClipboardState.writtenText = text
      mockClipboardState.text = text
      mockClipboardState.mimes.clear()
    },
    write: async (items: unknown[]) => {
      mockClipboardState.writtenItems = items
    }
  },
  nativeImage: {
    createFromBuffer: (buf: Buffer) => makeFakeNativeImage(buf),
    createFromDataURL: (dataUrl: string) => {
      const idx = dataUrl.indexOf(',')
      const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : ''
      return makeFakeNativeImage(Buffer.from(b64, 'base64'))
    }
  }
}))

import { ClipboardHistoryService } from '../src/main/plugins/clipboardHistoryService'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-clip-test-'))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  mockClipboardState.text = ''
  mockClipboardState.mimes.clear()
  mockClipboardState.writtenText = null
  mockClipboardState.writtenItems = []
  mockImageState.pngSizeBytes = 1200
  mockImageState.jpegSizeBytes = 800
  mockImageState.width = 640
  mockImageState.height = 480
})

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('ClipboardHistoryService image capture, copy suppression, and persistence', () => {
  it('prioritizes image capture when Chrome/WeChat/Finder also puts an image URL or filename in text/plain', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})
    mockClipboardState.text = 'https://cdn.example.com/assets/screenshot-2026.png'
    mockClipboardState.mimes.set('image/png', Buffer.from('fake-png-bytes-1'))

    const captured = await svc.captureNow()
    expect(captured?.kind).toBe('image')
    expect(captured?.value.startsWith('data:image/png;base64,')).toBe(true)
    expect(captured?.width).toBe(640)
    expect(captured?.height).toBe(480)
    svc.stop()
  })

  it('prefers text over preview image for Excel/Word tab-separated or multiline copies', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})
    mockClipboardState.text = '订单号\t金额\nA001\t128.50'
    mockClipboardState.mimes.set('image/png', Buffer.from('excel-preview-img'))

    const captured = await svc.captureNow()
    expect(captured?.kind).toBe('text')
    expect(captured?.value).toBe('订单号\t金额\nA001\t128.50')
    svc.stop()
  })

  it('falls back to crisp JPEG instead of dropping oversized Retina PNG screenshots', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})
    mockImageState.pngSizeBytes = 2_800_000
    mockImageState.jpegSizeBytes = 320_000
    mockClipboardState.mimes.set('image/png', Buffer.from('retina-photo-raw'))

    const captured = await svc.captureNow()
    expect(captured?.kind).toBe('image')
    expect(captured?.value.startsWith('data:image/jpeg;base64,')).toBe(true)
    svc.stop()
  })

  it('records MarkVault screenshot dataUrls immediately and persists recent unpinned images across restart', () => {
    const dir = makeTempDir()
    const svc1 = new ClipboardHistoryService(dir, () => {})
    const pngPayload = `data:image/png;base64,${Buffer.from('shot-payload').toString('base64')}`
    const recorded = svc1.recordImageDataUrl(pngPayload, 1280, 720)
    expect(recorded?.kind).toBe('image')
    expect(recorded?.width).toBe(1280)
    expect(recorded?.height).toBe(720)
    svc1.stop()

    const svc2 = new ClipboardHistoryService(dir, () => {})
    const reloaded = svc2.getState().items
    expect(reloaded.length).toBe(1)
    expect(reloaded[0].kind).toBe('image')
    expect(reloaded[0].width).toBe(1280)
    svc2.stop()
  })

  it('captures macOS WeChat/Snipaste/Finder images exposed only as text/uri-list local image file + TIFF', async () => {
    const dir = makeTempDir()
    const imgFile = path.join(dir, 'wechat-shot.png')
    fs.writeFileSync(imgFile, Buffer.from('local-png-file-bytes'))
    const svc = new ClipboardHistoryService(dir, () => {})
    mockClipboardState.text = ''
    mockClipboardState.mimes.set('text/uri-list', Buffer.from(`file://${imgFile}\r\n`, 'utf8'))

    const captured = await svc.captureNow()
    expect(captured?.kind).toBe('image')
    expect(captured?.value.startsWith('data:image/png;base64,')).toBe(true)
    svc.stop()
  })

  it('writes image and text items cleanly via copyItem without creating duplicates', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})
    mockClipboardState.text = 'hello markvault'
    const textEntry = await svc.captureNow()
    expect(textEntry?.kind).toBe('text')

    mockClipboardState.text = ''
    mockClipboardState.mimes.set('image/png', Buffer.from('img-copy-test'))
    const imgEntry = await svc.captureNow()
    expect(imgEntry?.kind).toBe('image')

    const copiedImg = await svc.copyItem(imgEntry!.id)
    expect(copiedImg).toBe(true)
    expect(mockClipboardState.writtenItems.length).toBe(1)

    const copiedText = await svc.copyItem(textEntry!.id)
    expect(copiedText).toBe(true)
    expect(mockClipboardState.writtenText).toBe('hello markvault')
    expect(svc.getState().items.length).toBe(2)
    svc.stop()
  })

  it('separates hot-cache budget from history capacity and preserves all image entries across gentle/deep trims', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})

    // Capture a large text entry (> 4096 chars) so lastTextSnapshot is populated
    mockClipboardState.text = 'T'.repeat(6000)
    const bigText = await svc.captureNow()
    expect(bigText?.kind).toBe('text')

    // Record 4 images and pin the oldest one
    const imgs = ['img-a', 'img-b', 'img-c', 'img-d'].map((seed, idx) =>
      svc.recordImageDataUrl(
        `data:image/png;base64,${Buffer.from(`${seed}-${idx}`).toString('base64')}`,
        320,
        240
      )
    )
    expect(imgs.every(Boolean)).toBe(true)
    svc.togglePin(imgs[0]!.id)

    const idsBefore = svc.getState().items.map((i) => i.id)

    // Policy hot-cache budget change never shortens visible history
    svc.setHotCacheBudget(1)
    expect(svc.getState().items.map((i) => i.id)).toEqual(idsBefore)

    // Gentle trim keeps all pinned & unpinned image items intact
    const freedGentle = svc.trimForMemoryPressure('gentle')
    expect(freedGentle).toBe(0)
    const afterGentle = svc.getState().items
    expect(afterGentle.map((i) => i.id)).toEqual(idsBefore)
    expect(afterGentle.filter((i) => i.kind === 'image' && i.pinned)).toHaveLength(1)
    expect(afterGentle.filter((i) => i.kind === 'image' && !i.pinned)).toHaveLength(3)
    expect(afterGentle.filter((i) => i.kind === 'text')).toHaveLength(1)

    // Deep trim also preserves all unpinned images (disk-backed full images remain reloadable & copyable)
    const freedDeep = svc.trimForMemoryPressure('deep')
    expect(freedDeep).toBe(0)
    const afterDeep = svc.getState().items
    expect(afterDeep.map((i) => i.id)).toEqual(idsBefore)
    expect(afterDeep.filter((i) => i.kind === 'image' && i.pinned)).toHaveLength(1)
    expect(afterDeep.filter((i) => i.kind === 'image' && !i.pinned)).toHaveLength(3)
    expect(afterDeep.filter((i) => i.kind === 'text')).toHaveLength(1)

    // Explicit clearUnpinned still removes unpinned entries while preserving pinned items
    svc.clearUnpinned()
    expect(svc.getState().items.filter((i) => i.kind === 'image' && i.pinned)).toHaveLength(1)
    expect(svc.getState().items.filter((i) => !i.pinned)).toHaveLength(0)
    svc.stop()
  })

  it('offloads full-resolution images to disk blobs while keeping inline thumbnails lightweight and copy/preview lossless', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})
    mockImageState.width = 1600
    mockImageState.height = 1200
    mockImageState.pngSizeBytes = 180_000
    mockImageState.jpegSizeBytes = 12_000

    const fullBytes = Buffer.alloc(180_000, 0x61)
    const fullDataUrl = `data:image/png;base64,${fullBytes.toString('base64')}`
    const entry = svc.recordImageDataUrl(fullDataUrl, 1600, 1200)
    expect(entry).toBeTruthy()
    expect(entry!.kind).toBe('image')
    // Inline state holds compact resized thumbnail rather than 180 KB full-res payload
    expect(entry!.value.length).toBeLessThan(fullDataUrl.length / 3)

    const blobDir = path.join(dir, 'clipboard-blobs')
    expect(fs.existsSync(blobDir)).toBe(true)
    expect(fs.readdirSync(blobDir).length).toBe(1)

    const resolvedFull = await svc.getFullImageDataUrl(entry!.id)
    expect(resolvedFull).toBe(fullDataUrl)

    // Deleting the entry prunes its disk blob cleanly
    svc.deleteItem(entry!.id)
    expect(fs.readdirSync(blobDir).length).toBe(0)
    svc.stop()
  })

  it('supports synchronous hasItem check, lightweight syncNow skip, and caches JPEG-to-PNG copy conversions', async () => {
    const dir = makeTempDir()
    const svc = new ClipboardHistoryService(dir, () => {})
    mockClipboardState.text = 'fast paste text'
    const first = await svc.captureNow()
    expect(first).toBeTruthy()
    expect(svc.hasItem(first!.id)).toBe(true)
    expect(svc.hasItem('non-existent-id')).toBe(false)

    // Unchanged clipboard -> syncNow returns null cleanly without duplicate writes
    const unchanged = await svc.syncNow()
    expect(unchanged).toBeNull()

    // Record a JPEG-backed Retina screenshot and copy it twice
    mockImageState.pngSizeBytes = 2_800_000
    mockImageState.jpegSizeBytes = 240_000
    mockClipboardState.text = ''
    mockClipboardState.mimes.set('image/png', Buffer.from('retina-jpeg-cache-test'))
    const imgEntry = await svc.captureNow()
    expect(imgEntry?.kind).toBe('image')

    // Copy twice: succeeds both times and exercises JPEG->PNG cache cleanly
    mockImageState.pngSizeBytes = 1200
    expect(await svc.copyItem(imgEntry!.id)).toBe(true)
    expect(await svc.copyItem(imgEntry!.id)).toBe(true)
    expect(mockClipboardState.writtenItems.length).toBe(1)

    // Memory pressure trim clears conversion cache cleanly
    expect(svc.trimForMemoryPressure('deep')).toBeGreaterThanOrEqual(1200)
    svc.stop()
  })

  it('keeps copied/pasted entry in its original order without bumping to front or re-recording', async () => {
    const dir = makeTempDir()
    const updates: string[][] = []
    const svc = new ClipboardHistoryService(dir, (state) => {
      updates.push(state.items.map((i) => i.value))
    })

    // Capture 4 text entries: oldest -> newest
    mockClipboardState.text = 'pinned-alpha'
    const pinnedItem = await svc.captureNow()
    mockClipboardState.text = 'old-beta\nline-2'
    const oldItem = await svc.captureNow()
    mockClipboardState.text = 'mid-gamma'
    await svc.captureNow()
    mockClipboardState.text = 'new-delta'
    await svc.captureNow()

    // Pin pinned-alpha so it stays first
    svc.togglePin(pinnedItem!.id)
    const expectedOrder = ['pinned-alpha', 'new-delta', 'mid-gamma', 'old-beta\nline-2']
    const savedAtBefore = svc.getState().items.map((i) => i.savedAt)
    expect(svc.getState().items.map((i) => i.value)).toEqual(expectedOrder)
    const updateCountBeforeCopy = updates.length

    // Copy/paste old-beta -> writes to OS clipboard (CV) WITHOUT reordering or emitting spurious list updates
    const ok = await svc.copyItem(oldItem!.id)
    expect(ok).toBe(true)
    expect(mockClipboardState.writtenText).toBe('old-beta\nline-2')
    expect(svc.getState().items.map((i) => i.value)).toEqual(expectedOrder)
    expect(svc.getState().items.map((i) => i.savedAt)).toEqual(savedAtBefore)
    expect(updates.length).toBe(updateCountBeforeCopy)

    // Subsequent syncNow (including Windows CRLF read-back normalization) must NOT re-record or bump order
    mockClipboardState.text = 'old-beta\r\nline-2'
    expect(await svc.syncNow()).toBeNull()
    expect(svc.getState().items.map((i) => i.value)).toEqual(expectedOrder)
    expect(svc.getState().items.map((i) => i.savedAt)).toEqual(savedAtBefore)

    // Copying a pinned item also keeps list order untouched
    expect(await svc.copyItem(pinnedItem!.id)).toBe(true)
    expect(svc.getState().items.map((i) => i.value)).toEqual(expectedOrder)

    // Genuinely new external copies still prepend right below pinned items
    mockClipboardState.text = 'fresh-epsilon'
    expect(await svc.syncNow()).toMatchObject({ value: 'fresh-epsilon' })
    expect(svc.getState().items.map((i) => i.value)).toEqual([
      'pinned-alpha',
      'fresh-epsilon',
      'new-delta',
      'mid-gamma',
      'old-beta\nline-2'
    ])

    // Persists stable order across restart
    svc.stop()
    const svc2 = new ClipboardHistoryService(dir, () => {})
    expect(svc2.getState().items.map((i) => i.value)).toEqual([
      'pinned-alpha',
      'fresh-epsilon',
      'new-delta',
      'mid-gamma',
      'old-beta\nline-2'
    ])
    svc2.stop()
  })
})

describe('Standalone plugin independence invariants', () => {
  it('never pops up mainWindow on plugin hide or app activate when a standalone plugin is visible', () => {
    const mainSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/index.ts'), 'utf8')
    const hideMatch = mainSrc.match(/function hideStandalonePluginWindow\([\s\S]*?\n\}/)
    expect(hideMatch).toBeTruthy()
    expect(hideMatch![0]).toContain('suppressWindowOpacityForIsolation(win)\n      win.hide()')
    expect(hideMatch![0]).toContain('app.hide()')
    expect(hideMatch![0]).not.toContain('mainWindow.focus()')
    expect(hideMatch![0]).toContain('entry.openedFromBackground')
    expect(hideMatch![0]).not.toContain("entry.pluginId === 'builtin.clipboard-history'")

    const activateMatch = mainSrc.match(/app\.on\('activate',[\s\S]*?\n  \}\)/)
    expect(activateMatch).toBeTruthy()
    expect(activateMatch![0]).toContain('isWindowTransitioning()')
    expect(activateMatch![0]).toContain('ensureMainWindow(true, { explicitAppActivate: true })')
    expect(activateMatch![0]).not.toContain('entry.win.isFocused()')

    const openMatch = mainSrc.match(/function openStandalonePluginWindow\([\s\S]*?\n\}/)
    expect(openMatch).toBeTruthy()
    expect(openMatch![0]).toContain('captureFrontmostExternalPidMacSync()')
    expect(openMatch![0]).toContain('consumeLastTriggeredFrontPid(')
    expect(openMatch![0]).toContain('clipboardHistoryService?.syncNow()')

    const activatePidMatch = mainSrc.match(/function activatePidMac\([\s\S]*?\n\}/)
    expect(activatePidMatch).toBeTruthy()
    expect(activatePidMatch![0]).toContain('macEventTapBridge?.activatePid(pid)')

    const pasteHandlerIdx = mainSrc.indexOf("'clipboard-history:paste-item'")
    expect(pasteHandlerIdx).toBeGreaterThan(-1)
    const pasteHandlerSlice = mainSrc.slice(pasteHandlerIdx, pasteHandlerIdx + 3600)
    expect(pasteHandlerSlice).toContain('macEventTapBridge.synthesizePaste(')
    // Native macOS paste runs BEFORE fallback globalShortcutManager.setPaused(true) to avoid shortcut teardown storms
    expect(pasteHandlerSlice.indexOf('macEventTapBridge.synthesizePaste(')).toBeLessThan(
      pasteHandlerSlice.indexOf('globalShortcutManager?.setPaused(true)')
    )
    // Window hides concurrently with copyPromise instead of waiting serially behind disk/image I/O
    expect(pasteHandlerSlice.indexOf('hideStandalonePluginWindow(')).toBeLessThan(
      pasteHandlerSlice.indexOf('await copyPromise')
    )
    // Missing macOS Accessibility returns needsAccessibility BEFORE hiding the window so user sees the prompt immediately
    expect(pasteHandlerSlice.indexOf('needsAccessibility: true')).toBeLessThan(
      pasteHandlerSlice.indexOf('hideStandalonePluginWindow(')
    )

    const triggerMatch = mainSrc.match(/function triggerGlobalShortcutAction\([\s\S]*?\n\}/)
    expect(triggerMatch).toBeTruthy()
    expect(triggerMatch![0]).toContain("toggleStandalonePluginWindow('builtin.json-workbench')")
    expect(triggerMatch![0]).toContain("toggleStandalonePluginWindow('builtin.sql-escape')")
    expect(triggerMatch![0]).toContain("toggleStandalonePluginWindow('builtin.dev-toolbox')")
    expect(triggerMatch![0]).toContain("toggleStandalonePluginWindow('builtin.clipboard-history')")

    const shouldHideMatch = mainSrc.match(
      /function shouldHideStandalonePluginOnRepeatShortcut\([\s\S]*?\n\}/
    )
    expect(shouldHideMatch).toBeTruthy()
    expect(shouldHideMatch![0]).toContain('decideRepeatShortcutWindowAction')
    expect(shouldHideMatch![0]).toContain('outsideNoteApp')
    expect(shouldHideMatch![0]).toContain('focusedCursorMargin')

    const toggleWidgetMatch = mainSrc.match(/function toggleWidgetWindow\([\s\S]*?\n\}/)
    expect(toggleWidgetMatch).toBeTruthy()
    expect(toggleWidgetMatch![0]).toContain('decideRepeatShortcutWindowAction')
  })
})
