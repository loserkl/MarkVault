import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockClipboard, MockClipboardItem, makeFakeNativeImage } = vi.hoisted(() => {
  const state = {
    text: '',
    mimes: new Map<string, Buffer>(),
    readCount: 0,
    hasCount: 0,
    writeTextCalls: 0,
    writeItemsCalls: 0,
    failWriteTextTimes: 0,
    silentDropWriteTextTimes: 0,
    failWriteItemsTimes: 0,
    failReadTextTimes: 0,
    convertLfToCrLfOnRead: false
  }

  function createFakeNativeImage(raw: Buffer) {
    const isEmpty = raw.length === 0
    return {
      isEmpty: () => isEmpty,
      getSize: () => ({ width: 320, height: 240 }),
      resize: ({ width, height }: { width: number; height: number }) =>
        createFakeNativeImage(Buffer.concat([raw, Buffer.from(`:${width}x${height}`)])),
      toPNG: () => {
        const out = Buffer.alloc(600, 0x42)
        raw.subarray(0, Math.min(raw.length, out.length)).copy(out)
        return out
      },
      toJPEG: () => {
        const out = Buffer.alloc(400, 0x55)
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
    mockClipboard: state,
    MockClipboardItem: FakeClipboardItem,
    makeFakeNativeImage: createFakeNativeImage
  }
})

vi.mock('electron', () => ({
  ClipboardItem: MockClipboardItem,
  clipboard: {
    has: async (mime: string) => {
      mockClipboard.hasCount += 1
      return mockClipboard.mimes.has(mime)
    },
    readText: async () => {
      if (mockClipboard.failReadTextTimes > 0) {
        mockClipboard.failReadTextTimes -= 1
        throw new Error('Win32 OpenClipboard ERROR_ACCESS_DENIED')
      }
      return mockClipboard.convertLfToCrLfOnRead
        ? mockClipboard.text.replace(/\r?\n/g, '\r\n')
        : mockClipboard.text
    },
    read: async () => {
      mockClipboard.readCount += 1
      if (mockClipboard.mimes.size === 0) return []
      const entries: Record<string, Blob> = {}
      for (const [mime, buf] of mockClipboard.mimes.entries()) {
        entries[mime] = new Blob([new Uint8Array(buf)], { type: mime })
      }
      return [new MockClipboardItem(entries)]
    },
    writeText: async (text: string) => {
      mockClipboard.writeTextCalls += 1
      if (mockClipboard.failWriteTextTimes > 0) {
        mockClipboard.failWriteTextTimes -= 1
        throw new Error('Win32 OpenClipboard busy')
      }
      if (mockClipboard.silentDropWriteTextTimes > 0) {
        mockClipboard.silentDropWriteTextTimes -= 1
        // Simulate Windows clipboard write silently ignored while locked
        return
      }
      mockClipboard.text = text
      mockClipboard.mimes.clear()
    },
    write: async () => {
      mockClipboard.writeItemsCalls += 1
      if (mockClipboard.failWriteItemsTimes > 0) {
        mockClipboard.failWriteItemsTimes -= 1
        throw new Error('Win32 OpenClipboard busy')
      }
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

import {
  readSystemClipboardTextWithRetry,
  writeSystemClipboardItems,
  writeSystemClipboardText
} from '../src/main/plugins/clipboardWrite'
import { ClipboardHistoryService } from '../src/main/plugins/clipboardHistoryService'
import { copyTextToClipboard, readTextFromClipboard } from '../src/renderer/src/utils/clipboardWrite'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-win-clip-test-'))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  mockClipboard.text = ''
  mockClipboard.mimes.clear()
  mockClipboard.readCount = 0
  mockClipboard.hasCount = 0
  mockClipboard.writeTextCalls = 0
  mockClipboard.writeItemsCalls = 0
  mockClipboard.failWriteTextTimes = 0
  mockClipboard.silentDropWriteTextTimes = 0
  mockClipboard.failWriteItemsTimes = 0
  mockClipboard.failReadTextTimes = 0
  mockClipboard.convertLfToCrLfOnRead = false
})

afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Windows clipboard reliability, Win32 lock avoidance, and hover-thickening scrollbars', () => {
  it('retries transient Win32 OpenClipboard errors AND detects silent dropped writes via read-back verification', async () => {
    mockClipboard.text = 'stale-old-clipboard'
    mockClipboard.failWriteTextTimes = 1
    mockClipboard.silentDropWriteTextTimes = 2

    const ok = await writeSystemClipboardText("('A001', 'A002')", {
      platform: 'win32',
      baseDelayMs: 1
    })
    expect(ok).toBe(true)
    expect(mockClipboard.writeTextCalls).toBe(4)
    expect(mockClipboard.text).toBe("('A001', 'A002')")
  })

  it('normalizes CRLF during Windows clipboard read-back verification so multiline SQL outputs pass on first try', async () => {
    mockClipboard.convertLfToCrLfOnRead = true
    const multilineSql = "(\n  'SO001',\n  'SO002'\n)"

    const ok = await writeSystemClipboardText(multilineSql, {
      platform: 'win32',
      baseDelayMs: 1
    })
    expect(ok).toBe(true)
    expect(mockClipboard.writeTextCalls).toBe(1)
  })

  it('retries transient Win32 locks for rich/image clipboard writes and clipboard text reads', async () => {
    mockClipboard.failWriteItemsTimes = 2
    const itemsOk = await writeSystemClipboardItems(
      () => [new MockClipboardItem({ 'image/png': new Blob([new Uint8Array([1, 2, 3])]) }) as unknown as Electron.ClipboardItem],
      { platform: 'win32', baseDelayMs: 1 }
    )
    expect(itemsOk).toBe(true)
    expect(mockClipboard.writeItemsCalls).toBe(3)

    mockClipboard.text = 'copied-from-excel'
    mockClipboard.failReadTextTimes = 2
    const readText = await readSystemClipboardTextWithRetry({ platform: 'win32', baseDelayMs: 1 })
    expect(readText).toBe('copied-from-excel')
  })

  it('uses Win32-calm polling cadence, deduplicates clipboard.read() to at most 1 call per poll, and serializes writes', async () => {
    const dir = makeTempDir()
    const winSvc = new ClipboardHistoryService(dir, () => {}, { platform: 'win32' })
    const macSvc = new ClipboardHistoryService(dir, () => {}, { platform: 'darwin' })

    expect(winSvc.computeNextPollDelayMs()).toBeGreaterThanOrEqual(800)
    expect(macSvc.computeNextPollDelayMs()).toBe(350)

    // Short text + image MIME present: should inspect text/rtf & image via ONE clipboard.read(), ZERO clipboard.has()!
    mockClipboard.text = 'short-token'
    mockClipboard.mimes.set('text/rtf', Buffer.from('{\\rtf1 short-token}'))
    mockClipboard.mimes.set('image/png', Buffer.from('preview-png'))
    const captured = await winSvc.captureNow()
    expect(captured?.kind).toBe('text')
    expect(captured?.value).toBe('short-token')
    expect(mockClipboard.readCount).toBe(1)
    expect(mockClipboard.hasCount).toBe(0)

    // Copy back with transient Windows lock failure -> retries & succeeds inside write lock
    mockClipboard.text = 'something-else'
    mockClipboard.failWriteTextTimes = 1
    mockClipboard.silentDropWriteTextTimes = 1
    const copied = await winSvc.copyItem(captured!.id)
    expect(copied).toBe(true)
    expect(mockClipboard.text).toBe('short-token')

    // While write lock is active, non-forced background sync is skipped to avoid self-contention
    mockClipboard.text = 'external-change-during-lock'
    const duringLock = await winSvc.runWithClipboardWriteLock(async () => winSvc.syncNow())
    expect(duringLock).toBeNull()

    winSvc.stop()
    macSvc.stop()
  })

  it('routes renderer copyTextToClipboard & readTextFromClipboard through main-process IPC with resilient fallback', async () => {
    const ipcWrite = vi.fn().mockResolvedValue(true)
    const ipcRead = vi.fn().mockResolvedValue('from-ipc-clipboard')
    vi.stubGlobal('window', {
      api: {
        writeClipboardText: ipcWrite,
        readClipboardText: ipcRead
      }
    })

    expect(await copyTextToClipboard("('X1', 'X2')")).toBe(true)
    expect(ipcWrite).toHaveBeenCalledWith("('X1', 'X2')")
    expect(await readTextFromClipboard()).toBe('from-ipc-clipboard')

    // Fallback to retried navigator.clipboard when IPC is absent
    vi.stubGlobal('window', {})
    let navAttempts = 0
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi.fn(async () => {
          navAttempts += 1
          if (navAttempts < 2) throw new Error('Document is not focused')
        }),
        readText: vi.fn(async () => 'from-web-clipboard')
      }
    })

    expect(await copyTextToClipboard('fallback-text')).toBe(true)
    expect(navAttempts).toBe(2)
    expect(await readTextFromClipboard()).toBe('from-web-clipboard')
  })

  it('enforces zero raw navigator.clipboard.writeText leaks across renderer components, unobstructed SQL IN scrollbars, and hover-thickening scrollbar CSS', () => {
    const rendererRoot = path.join(process.cwd(), 'src/renderer/src')

    // 1. Every renderer component uses copyTextToClipboard instead of raw navigator.clipboard.writeText
    const walkTsx = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name)
        return entry.isDirectory() ? walkTsx(full) : entry.name.endsWith('.tsx') ? [full] : []
      })
    const rawWriteLeaks: string[] = []
    for (const file of walkTsx(rendererRoot)) {
      const src = fs.readFileSync(file, 'utf8')
      if (/navigator\.clipboard\s*\.\s*writeText\s*\(/.test(src)) {
        rawWriteLeaks.push(path.relative(rendererRoot, file))
      }
    }
    expect(rawWriteLeaks).toEqual([])

    // 2. SqlEscapePluginModal keeps bounded flex scroll panes + deferred autoCopyOnPaste
    const sqlModal = fs.readFileSync(
      path.join(rendererRoot, 'components/SqlEscapePluginModal.tsx'),
      'utf8'
    )
    expect(sqlModal).toContain('copyTextToClipboard')
    expect(sqlModal).toContain('readTextFromClipboard')
    expect(sqlModal).toContain('autoCopyTimerRef')
    expect(sqlModal).toContain('flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden bg-window')

    // 3. SplitPane separator does not intrude 2px into the left pane's vertical scrollbar
    const splitPane = fs.readFileSync(
      path.join(rendererRoot, 'components/workbench/SplitPane.tsx'),
      'utf8'
    )
    expect(splitPane).toContain('-ml-[1px] -mr-[5px]')
    expect(splitPane).not.toContain('-ml-[2px]')

    // 4. Unified thin-at-rest + hover-thickening scrollbar tokens & zero-layout-shift border-inset rules
    const tokensCss = fs.readFileSync(path.join(rendererRoot, 'styles/tokens.css'), 'utf8')
    const indexCss = fs.readFileSync(path.join(rendererRoot, 'index.css'), 'utf8')
    const workspaceCss = fs.readFileSync(path.join(rendererRoot, 'styles/workspace.css'), 'utf8')

    expect(tokensCss).toContain('--mv-scrollbar-thumb:')
    expect(tokensCss).toContain('--mv-scrollbar-thumb-hover:')
    expect(tokensCss).toContain('--mv-scrollbar-thumb-active:')

    const thinThumb = indexCss.match(/\.mv-thin-scroll::-webkit-scrollbar-thumb\s*\{([^}]+)\}/)?.[1] ?? ''
    const thinHover = indexCss.match(/\.mv-thin-scroll:hover::-webkit-scrollbar-thumb\s*\{([^}]+)\}/)?.[1] ?? ''
    const thinThumbHover =
      indexCss.match(/\.mv-thin-scroll::-webkit-scrollbar-thumb:active\s*\{([^}]+)\}/)?.[1] ?? ''

    expect(thinThumb).toContain('background-color: var(--mv-scrollbar-thumb);')
    expect(thinThumb).toContain('border: 5px solid transparent;')
    expect(thinThumb).toContain('background-clip: content-box;')
    expect(thinHover).toContain('border-width: 4px;')
    expect(thinThumbHover).toContain('border-width: 2px;')

    const jsonScroller = indexCss.match(/\.mv-json-source-editor\s+\.cm-scroller\s*\{([^}]+)\}/)?.[1] ?? ''
    expect(jsonScroller).not.toContain('scrollbar-width')

    // Menus, popovers, and generic dialog scrollers must not force a blank right scrollbar-gutter when non-scrolling
    expect(indexCss).not.toMatch(/\.mv-thin-scroll\.overflow-y-auto[\s\S]*?scrollbar-gutter:\s*stable/)
    expect(indexCss).not.toMatch(/\[role='dialog'\]\s+\.overflow-y-auto[\s\S]*?scrollbar-gutter:\s*stable/)
    expect(indexCss).toContain('.mv-portal-menu .mv-thin-scroll::-webkit-scrollbar')

    expect(workspaceCss).toContain('.mv-rail-scroll::-webkit-scrollbar-thumb:active')
  })
})
