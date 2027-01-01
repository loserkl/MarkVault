import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  desktopCapturer,
  dialog,
  globalShortcut,
  Menu,
  nativeImage,
  screen,
  shell,
  systemPreferences,
  webContents,
  type WebContents
} from 'electron'
import type {
  CaptureCompleteInput,
  CaptureCompleteResult,
  CaptureDetectedWindow,
  CaptureOverlaySession,
  MemoryPolicy,
  MemoryReleaseMode,
  PinnedScreenshotDetail,
  PinnedScreenshotSummary,
  PluginSdkCaptureResult,
  ScreenshotCaptureResult,
  ScreenshotConfig,
  ScreenshotHistoryItem,
  ScreenshotState,
  ThemeMode
} from '../../shared/types'
import { readSystemClipboardImage } from './clipboardImageIO'
import { writeSystemClipboardItems, writeSystemClipboardText } from './clipboardWrite'
import {
  clampPinOpacity,
  clampPinPositionToArea,
  COLLAPSED_PIN_SIZE,
  computeExactPinBounds,
  computeInitialPinBounds,
  computeRotatedPinBounds,
  computeZoomedPinBounds,
  detectPngScaleFactor,
  findCaptureDisplaySource,
  MIN_PIN_EDGE,
  type PinBounds
} from '../../shared/pinGeometry'

interface PersistedScreenshotConfig {
  capturePinShortcut: string
  hideMainWindow: boolean
  keepInTrayOnClose: boolean
}

const DEFAULT_CONFIG: PersistedScreenshotConfig = {
  capturePinShortcut: process.platform === 'win32' ? 'Control+Alt+A' : 'Alt+Shift+A',
  hideMainWindow: true,
  keepInTrayOnClose: true
}

const MAX_HISTORY_ITEMS = 8
const MAX_HISTORY_TOTAL_BYTES = 18 * 1024 * 1024
const MAX_ACTIVE_PINS = 16
const HISTORY_PROTOCOL_PREFIX = 'capture-frame://history/'
const SAFE_HISTORY_ID_RE = /^[A-Za-z0-9_-]{3,80}$/
/** Auto-recycle idle standby capture window after 10 minutes in balanced mode (0 MB GPU VRAM when parked at 16x16) */
const WARM_CAPTURE_IDLE_MS = 600_000
/** Compositor settle delay (~3.5 frames at 60Hz) ONLY when a visible MarkVault window was just hidden before screen grab */
const HIDE_SETTLE_DELAY_MS = 55

interface ManagedPin {
  id: string
  win: BrowserWindow
  dataUrl: string
  thumbnailDataUrl: string
  baseWidth: number
  baseHeight: number
  zoom: number
  opacity: number
  rotation: 0 | 90 | 180 | 270
  collapsed: boolean
  expandedBounds: PinBounds | null
  clickThrough: boolean
  preClickThroughOpacity?: number
  visible: boolean
  createdAt: number
  readyToShow: boolean
  painted: boolean
  revealed: boolean
  revealFallbackTimer: ReturnType<typeof setTimeout> | null
}

interface ActiveCaptureSession {
  id: string
  tmpFilePath: string | null
  memoryBuffer: Buffer | null
  imageMime: string
  displayBounds: PinBounds
  windowBounds: PinBounds
  pixelWidth: number
  pixelHeight: number
  scaleFactor: number
  restoreMainWindow: boolean
  restoreWidget: boolean
  rendererHydrated: boolean
  shown: boolean
  fallbackShowTimer: ReturnType<typeof setTimeout> | null
  hydrationRetryTimer: ReturnType<typeof setTimeout> | null
  windowDetection: AbortController
  windows: CaptureDetectedWindow[]
  win: BrowserWindow
  sdkCallback?: (result: PluginSdkCaptureResult) => void
  sdkCallerWebContents?: WebContents | null
}

export interface ScreenshotServiceDeps {
  userDataDir: string
  preloadPath: string
  getRendererEntryUrl: () => string
  getTheme?: () => ThemeMode
  getMemoryPolicy?: () => MemoryPolicy
  getMainWindow: () => BrowserWindow | null
  ensureMainWindow: (focus?: boolean) => void
  onStateChanged: () => void
  hasActiveVault?: () => boolean
  saveAttachmentPng?: (buffer: Buffer, fileName: string) => Promise<{ relPath: string } | null>
  onInsertMarkdownToMain?: (markdown: string) => void
  insertAttachmentPngToMain?: (
    buffer: Buffer,
    fileName: string,
    requestId?: string
  ) => Promise<{ ok: boolean; status?: string; relPath?: string; error?: string }>
  onBeautify?: (dataUrl: string) => boolean
  onEditInWorkbench?: (payload: { pinId?: string; dataUrl: string; width: number; height: number }) => void
  onOpenManager?: () => void
  onCaptureStarted?: () => void
  /** Hide the desktop widget immediately before capture; returns whether it was visible and whether to restore after */
  hideWidgetForCapture?: () => { wasVisible: boolean; shouldRestore: boolean }
  restoreWidgetAfterCapture?: () => void
  /** Silently hide any visible standalone MarkVault plugin windows before capture (without hiding external apps) */
  hideAuxWindowsForCapture?: () => boolean
  /** Set false when GlobalShortcutManager owns OS-level registration to prevent double registration */
  manageGlobalShortcuts?: boolean
  onShortcutConfigChanged?: (accelerator: string) => void
  onCopiedImage?: (dataUrl: string, width?: number, height?: number) => void
  onRecognizeImage?: (dataUrl: string, language?: 'auto' | 'zh' | 'en') => Promise<{ text: string; table: string }>
  onOpenInOcrTool?: (dataUrl: string) => boolean
  copyTextToClipboard?: (text: string) => Promise<boolean>
  onNotify?: (title: string, body: string) => void
}

function dataUrlToBuffer(dataUrl: string): Buffer {
  const idx = dataUrl.indexOf(',')
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl
  return Buffer.from(b64, 'base64')
}

/**
 * Read pixel dimensions directly from BMP or PNG header in ~0.01ms
 * without decoding a 20MB+ Retina bitmap via nativeImage.createFromBuffer.
 */
function readImageHeaderSize(buf: Buffer, mime: string): { width: number; height: number } | null {
  if (mime === 'image/bmp' && buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
    const width = Math.abs(buf.readInt32LE(18))
    const height = Math.abs(buf.readInt32LE(22))
    if (width > 0 && height > 0) return { width, height }
  }
  if (
    mime === 'image/png' &&
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    if (width > 0 && height > 0) return { width, height }
  }
  return null
}

/**
 * Read pixel dimensions directly from the first 54 bytes of a BMP/PNG file on disk (~0.05ms, 0 MB heap)
 * instead of loading the entire 20MB+ Retina capture into Node memory.
 */
function readImageHeaderFromFile(
  filePath: string,
  mime: string
): { width: number; height: number } | null {
  let fd: number | null = null
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size < 26) return null
    fd = fs.openSync(filePath, 'r')
    const header = Buffer.allocUnsafe(54)
    const bytesRead = fs.readSync(fd, header, 0, Math.min(54, stat.size), 0)
    if (bytesRead < 24) return null
    return readImageHeaderSize(header.subarray(0, bytesRead), mime)
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // ignore close failure
      }
    }
  }
}

/**
 * Wrap raw Electron NativeImage.toBitmap() top-down 32-bit BGRA pixels into a lossless
 * uncompressed BMP buffer in ~1ms (avoids ~300ms PNG zlib compression on Windows/4K screens).
 */
function wrapBgraAsBmp(bgra: Buffer, width: number, height: number): Buffer {
  const headerSize = 54
  const imageSize = width * height * 4
  const out = Buffer.allocUnsafe(headerSize + imageSize)
  // BITMAPFILEHEADER (14 bytes)
  out[0] = 0x42 // 'B'
  out[1] = 0x4d // 'M'
  out.writeUInt32LE(headerSize + imageSize, 2)
  out.writeUInt32LE(0, 6)
  out.writeUInt32LE(headerSize, 10)
  // BITMAPINFOHEADER (40 bytes, negative height = top-down BGRA)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(-height, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(32, 28)
  out.writeUInt32LE(0, 30) // BI_RGB
  out.writeUInt32LE(imageSize, 34)
  out.writeInt32LE(0, 38)
  out.writeInt32LE(0, 42)
  out.writeUInt32LE(0, 46)
  out.writeUInt32LE(0, 50)
  bgra.copy(out, headerSize, 0, Math.min(bgra.length, imageSize))
  return out
}

function makeThumbnailDataUrl(img: Electron.NativeImage): string {
  const size = img.getSize()
  if (size.width <= 320 && size.height <= 320) {
    return img.toDataURL()
  }
  const scale = Math.min(320 / Math.max(1, size.width), 320 / Math.max(1, size.height))
  const resized = img.resize({
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
    quality: 'good'
  })
  return resized.toDataURL()
}

function execFileAsync(file: string, args: string[], timeoutMs = 10_000): Promise<{ ok: boolean; code?: number }> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: timeoutMs }, (error) => {
      if (!error) resolve({ ok: true })
      else resolve({ ok: false, code: typeof error.code === 'number' ? error.code : 1 })
    })
  })
}

function buildMacosWindowListJxa(ownPid: number): string {
  return `
ObjC.import('CoreGraphics');
const ref = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0);
const raw = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
const ownPid = ${Number.isInteger(ownPid) && ownPid > 0 ? ownPid : -1};
const skipOwners = {
  'Window Server': 1,
  'Dock': 1,
  'Control Center': 1,
  '控制中心': 1,
  'Notification Center': 1,
  '通知中心': 1,
  'Spotlight': 1,
  '聚焦': 1,
  'Wallpaper': 1,
  'universalAccessAuthWarn': 1,
  'TextInputMenuAgent': 1
};
const out = [];
for (let i = 0; i < raw.length; i++) {
  const w = raw[i];
  const layer = Number(w.kCGWindowLayer || 0);
  if (layer !== 0) continue;
  const pid = Number(w.kCGWindowOwnerPID || 0);
  if (ownPid > 0 && pid === ownPid) continue;
  const alpha = w.kCGWindowAlpha === undefined ? 1 : Number(w.kCGWindowAlpha);
  if (alpha <= 0.05) continue;
  const owner = String(w.kCGWindowOwnerName || '');
  if (!owner || skipOwners[owner]) continue;
  const name = String(w.kCGWindowName || '');
  if (name === 'MarkVault 截图') continue;
  const b = w.kCGWindowBounds || {};
  const width = Math.round(Number(b.Width || 0));
  const height = Math.round(Number(b.Height || 0));
  if (width < 60 || height < 40) continue;
  out.push({
    ownerName: owner,
    title: name.slice(0, 60),
    x: Math.round(Number(b.X || 0)),
    y: Math.round(Number(b.Y || 0)),
    width,
    height
  });
  if (out.length >= 24) break;
}
JSON.stringify(out);
`.trim()
}

const WIN32_WINDOW_LIST_PS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class MVWinEnum {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT rect, int size);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public class WindowInfo {
    public string ownerName, title;
    public int x, y, width, height;
  }
  public static List<WindowInfo> List() {
    uint ownPid = 0;
    uint.TryParse(Environment.GetEnvironmentVariable("MV_OWN_PID") ?? "", out ownPid);
    var previousDpi = IntPtr.Zero;
    try {
      previousDpi = SetThreadDpiAwarenessContext(new IntPtr(-4));
      if (previousDpi == IntPtr.Zero) previousDpi = SetThreadDpiAwarenessContext(new IntPtr(-3));
    } catch (EntryPointNotFoundException) {
      SetProcessDPIAware();
    }
    var result = new List<WindowInfo>();
    try {
      EnumWindows((h, l) => {
        if (!IsWindowVisible(h) || IsIconic(h)) return true;
        int cloaked = 0;
        if (DwmGetWindowAttribute(h, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return true;
        if (ownPid != 0) {
          uint pid = 0;
          GetWindowThreadProcessId(h, out pid);
          if (pid == ownPid) return true;
        }
        int len = GetWindowTextLength(h);
        if (len <= 0) return true;
        var buffer = new StringBuilder(len + 1);
        GetWindowText(h, buffer, buffer.Capacity);
        string title = buffer.ToString().Trim();
        if (title.Length == 0 || title == "MarkVault 截图" || title == "Program Manager") return true;
        RECT rect;
        if (DwmGetWindowAttribute(h, 9, out rect, Marshal.SizeOf(typeof(RECT))) != 0) {
          if (!GetWindowRect(h, out rect)) return true;
        }
        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;
        if (width < 36 || height < 28) return true;
        if (title.Length > 60) title = title.Substring(0, Char.IsHighSurrogate(title[59]) ? 59 : 60);
        result.Add(new WindowInfo { ownerName = title, title = "", x = rect.Left, y = rect.Top, width = width, height = height });
        return result.Count < 32;
      }, IntPtr.Zero);
    } finally {
      if (previousDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(previousDpi);
    }
    return result;
  }
}
"@
ConvertTo-Json -InputObject @( [MVWinEnum]::List() ) -Compress
`.trim()

// -Command can reparse quote and newline characters passed through CreateProcess.
const WIN32_WINDOW_LIST_COMMAND = Buffer.from(WIN32_WINDOW_LIST_PS, 'utf16le').toString('base64')

function filterWindowsForDisplay(
  raw: CaptureDetectedWindow[],
  displayBounds: PinBounds
): CaptureDetectedWindow[] {
  return raw.filter((w) => {
    const interW =
      Math.min(w.x + w.width, displayBounds.x + displayBounds.width) -
      Math.max(w.x, displayBounds.x)
    const interH =
      Math.min(w.y + w.height, displayBounds.y + displayBounds.height) -
      Math.max(w.y, displayBounds.y)
    return interW >= 32 && interH >= 24
  })
}

function convertWinPhysicalToDip(
  raw: CaptureDetectedWindow,
  fallbackScale: number
): CaptureDetectedWindow {
  try {
    if (typeof screen.screenToDipRect === 'function') {
      const dip = screen.screenToDipRect(null, {
        x: Math.round(raw.x),
        y: Math.round(raw.y),
        width: Math.round(raw.width),
        height: Math.round(raw.height)
      })
      return {
        ownerName: raw.ownerName,
        title: raw.title,
        x: Math.round(dip.x),
        y: Math.round(dip.y),
        width: Math.round(dip.width),
        height: Math.round(dip.height)
      }
    }
  } catch {
    // fallback below
  }
  const sf = Number.isFinite(fallbackScale) && fallbackScale > 0 ? fallbackScale : 1
  const origin = screen.screenToDipPoint({ x: raw.x, y: raw.y })
  return {
    ownerName: raw.ownerName,
    title: raw.title,
    x: origin.x,
    y: origin.y,
    width: Math.round(raw.width / sf),
    height: Math.round(raw.height / sf)
  }
}

export function normalizeWinDetectedWindows(parsed: unknown): CaptureDetectedWindow[] {
  if (Array.isArray(parsed)) {
    return parsed as CaptureDetectedWindow[]
  }
  if (
    parsed &&
    typeof parsed === 'object' &&
    'width' in parsed &&
    'height' in parsed &&
    typeof (parsed as { width: unknown }).width === 'number' &&
    typeof (parsed as { height: unknown }).height === 'number'
  ) {
    return [parsed as CaptureDetectedWindow]
  }
  return []
}

function detectOnScreenWindowsWin(
  displayBounds: PinBounds,
  scaleFactor: number,
  signal: AbortSignal
): Promise<CaptureDetectedWindow[]> {
  if (process.platform !== 'win32') {
    return Promise.resolve([])
  }
  const powershell = path.win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  return new Promise((resolve) => {
    execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', WIN32_WINDOW_LIST_COMMAND],
      {
        timeout: 4500,
        maxBuffer: 512 * 1024,
        windowsHide: true,
        signal,
        env: { ...process.env, MV_OWN_PID: String(process.pid) }
      },
      (error, stdout) => {
        if (error || !stdout) {
          resolve([])
          return
        }
        try {
          const items = normalizeWinDetectedWindows(JSON.parse(stdout.replace(/^\uFEFF/, '').trim()))
          if (items.length === 0) {
            resolve([])
            return
          }
          const converted = items
            .map((w) => convertWinPhysicalToDip(w, scaleFactor))
            .filter((w) => w.width >= 36 && w.height >= 28)
          resolve(filterWindowsForDisplay(converted, displayBounds))
        } catch {
          resolve([])
        }
      }
    )
  })
}

function detectOnScreenWindows(
  displayBounds: PinBounds,
  scaleFactor: number,
  signal: AbortSignal
): Promise<CaptureDetectedWindow[]> {
  if (process.platform === 'darwin') return detectOnScreenWindowsMac(displayBounds, signal)
  if (process.platform === 'win32') return detectOnScreenWindowsWin(displayBounds, scaleFactor, signal)
  return Promise.resolve([])
}

function unhideProcessWithoutActivationMac(pid: number): Promise<boolean> {
  if (process.platform !== 'darwin' || !Number.isInteger(pid) || pid <= 0) {
    return Promise.resolve(false)
  }
  const script = `ObjC.import('AppKit'); const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}); Boolean(a && a.unhide());`
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 600 }, (err, stdout) => {
      resolve(!err && stdout.trim() === 'true')
    })
  })
}

function detectOnScreenWindowsMac(displayBounds: PinBounds, signal: AbortSignal): Promise<CaptureDetectedWindow[]> {
  if (process.platform !== 'darwin') return Promise.resolve([])
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', buildMacosWindowListJxa(process.pid)],
      { timeout: 600, maxBuffer: 512 * 1024, signal },
      (error, stdout) => {
        if (error || !stdout) {
          resolve([])
          return
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as CaptureDetectedWindow[]
          resolve(Array.isArray(parsed) ? filterWindowsForDisplay(parsed, displayBounds) : [])
        } catch {
          resolve([])
        }
      }
    )
  })
}

/**
 * 屏幕截图、框选捕获与桌面置顶贴图（Pin）服务类。
 * 作者：Xuesong Tang
 */
export class ScreenshotService {
  private readonly configPath: string
  private readonly historyBlobDir: string
  private readonly historyBlobFiles = new Map<string, { filePath: string; byteLength: number }>()
  private config: PersistedScreenshotConfig
  private capturePinShortcutOk = false
  private registeredCaptureShortcut: string | null = null
  private readonly pins = new Map<string, ManagedPin>()
  private readonly history: ScreenshotHistoryItem[] = []
  private activeCapture: ActiveCaptureSession | null = null
  private warmCaptureWin: BrowserWindow | null = null
  private warmCaptureReady = false
  private warmCaptureDisplayId: number | null = null
  private warmCaptureScaleFactor: number | null = null
  private warmIdleTimer: ReturnType<typeof setTimeout> | null = null
  private parkCleanupTimer: ReturnType<typeof setTimeout> | null = null
  private keepCaptureWarm = false
  private maxHistoryItems = MAX_HISTORY_ITEMS
  private maxHistoryTotalBytes = MAX_HISTORY_TOTAL_BYTES
  private hotCacheSoftKeep = 2
  private destroyed = false
  private captureEscRegistered = false
  private capturing = false
  private seq = 0

  constructor(private readonly deps: ScreenshotServiceDeps) {
    this.configPath = path.join(deps.userDataDir, 'screenshot-config.json')
    this.historyBlobDir = path.join(deps.userDataDir, 'screenshot-blobs')
    this.cleanupAllHistoryBlobFiles()
    this.config = this.readConfig()
  }

  private readConfig(): PersistedScreenshotConfig {
    try {
      if (!fs.existsSync(this.configPath)) return { ...DEFAULT_CONFIG }
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<PersistedScreenshotConfig>
      return {
        capturePinShortcut:
          typeof raw.capturePinShortcut === 'string' && raw.capturePinShortcut.trim()
            ? raw.capturePinShortcut.trim()
            : DEFAULT_CONFIG.capturePinShortcut,
        hideMainWindow:
          typeof raw.hideMainWindow === 'boolean'
            ? raw.hideMainWindow
            : DEFAULT_CONFIG.hideMainWindow,
        keepInTrayOnClose:
          typeof raw.keepInTrayOnClose === 'boolean'
            ? raw.keepInTrayOnClose
            : DEFAULT_CONFIG.keepInTrayOnClose
      }
    } catch {
      return { ...DEFAULT_CONFIG }
    }
  }

  private writeConfig(): void {
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true })
      const tmp = `${this.configPath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), 'utf8')
      fs.renameSync(tmp, this.configPath)
    } catch {
      // ignore disk write errors
    }
  }

  getConfig(): ScreenshotConfig {
    return {
      ...this.config,
      capturePinShortcutOk: this.capturePinShortcutOk
    }
  }

  isInteractiveCaptureActive(): boolean {
    return Boolean(this.activeCapture && !this.activeCapture.win.isDestroyed())
  }

  private isInteractiveCaptureVisiblyActive(): boolean {
    const cur = this.activeCapture
    if (!cur || cur.win.isDestroyed()) return false
    return cur.shown && cur.win.isVisible() && cur.win.getOpacity() > 0.1
  }

  private clearSessionTimers(session: ActiveCaptureSession): void {
    if (session.fallbackShowTimer) {
      clearTimeout(session.fallbackShowTimer)
      session.fallbackShowTimer = null
    }
    if (session.hydrationRetryTimer) {
      clearTimeout(session.hydrationRetryTimer)
      session.hydrationRetryTimer = null
    }
  }

  async triggerGlobalCapture(options?: {
    delayMs?: number
    forceRestartStale?: boolean
  }): Promise<void> {
    if (this.isInteractiveCaptureActive()) {
      const visiblyActive = this.isInteractiveCaptureVisiblyActive()
      this.cancelInteractiveCapture()
      if (visiblyActive && !options?.forceRestartStale) {
        return
      }
    }
    // If a prior capture invocation is still winding down, wait briefly instead of dropping the click.
    if (this.capturing) {
      const deadline = Date.now() + 500
      while (this.capturing && !this.destroyed && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40))
      }
      if (this.destroyed) return
      if (this.isInteractiveCaptureActive()) {
        if (this.isInteractiveCaptureVisiblyActive() && !options?.forceRestartStale) {
          return
        }
        this.cancelInteractiveCapture()
      }
    }
    const res = await this.startInteractiveCapture({
      restoreMainAfter: false,
      delayMs: options?.delayMs
    })
    if (!res.started && res.error) {
      this.deps.onNotify?.('MarkVault 截图提示', res.error)
    }
  }

  syncCaptureShortcut(accelerator: string, registered: boolean): void {
    const shortcutChanged = accelerator !== this.config.capturePinShortcut
    if (!shortcutChanged && registered === this.capturePinShortcutOk) return
    if (shortcutChanged) {
      this.config.capturePinShortcut = accelerator
      this.writeConfig()
    }
    this.capturePinShortcutOk = registered
    this.broadcastState()
  }

  registerShortcuts(): void {
    if (this.deps.manageGlobalShortcuts === false) return
    this.unregisterShortcuts()
    if (this.config.capturePinShortcut) {
      try {
        this.capturePinShortcutOk = globalShortcut.register(this.config.capturePinShortcut, () => {
          void this.triggerGlobalCapture()
        })
        if (this.capturePinShortcutOk) {
          this.registeredCaptureShortcut = this.config.capturePinShortcut
        }
      } catch {
        this.capturePinShortcutOk = false
      }
    }
  }

  unregisterShortcuts(): void {
    if (this.deps.manageGlobalShortcuts === false) return
    if (this.registeredCaptureShortcut) {
      try {
        globalShortcut.unregister(this.registeredCaptureShortcut)
      } catch {
        // ignore
      }
      this.registeredCaptureShortcut = null
    }
    this.capturePinShortcutOk = false
  }

  updateConfig(patch: Partial<PersistedScreenshotConfig>): ScreenshotState {
    const accelerator = typeof patch.capturePinShortcut === 'string' ? patch.capturePinShortcut.trim() : ''
    const shortcutChanged = accelerator !== '' && accelerator !== this.config.capturePinShortcut
    if (shortcutChanged) {
      if (this.deps.manageGlobalShortcuts === false && this.deps.onShortcutConfigChanged) {
        // 由全局管理器校验组合键，并同步规范化后的按键与注册状态。
        this.deps.onShortcutConfigChanged(accelerator)
      } else {
        this.config.capturePinShortcut = accelerator
      }
    }
    if (typeof patch.hideMainWindow === 'boolean') {
      this.config.hideMainWindow = patch.hideMainWindow
    }
    if (typeof patch.keepInTrayOnClose === 'boolean') {
      this.config.keepInTrayOnClose = patch.keepInTrayOnClose
    }
    this.writeConfig()
    if (shortcutChanged) {
      this.registerShortcuts()
    }
    this.broadcastState()
    return this.getState()
  }

  private summarizePin(entry: ManagedPin): PinnedScreenshotSummary {
    const b = entry.win.isDestroyed()
      ? { width: entry.baseWidth, height: entry.baseHeight }
      : entry.win.getBounds()
    return {
      id: entry.id,
      width: entry.collapsed ? entry.baseWidth : b.width,
      height: entry.collapsed ? entry.baseHeight : b.height,
      zoom: entry.zoom,
      opacity: entry.opacity,
      rotation: entry.rotation,
      collapsed: entry.collapsed,
      clickThrough: entry.clickThrough,
      visible: entry.visible,
      createdAt: entry.createdAt,
      thumbnailDataUrl: entry.thumbnailDataUrl
    }
  }

  getState(): ScreenshotState {
    const pins: PinnedScreenshotSummary[] = []
    for (const entry of this.pins.values()) {
      if (!entry.win.isDestroyed()) {
        pins.push(this.summarizePin(entry))
      }
    }
    return {
      pins,
      history: [...this.history],
      config: this.getConfig()
    }
  }

  getPinCount(): number {
    let count = 0
    for (const entry of this.pins.values()) {
      if (!entry.win.isDestroyed()) count++
    }
    return count
  }

  getPinDetail(id: string): PinnedScreenshotDetail | null {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return null
    return {
      ...this.summarizePin(entry),
      // Return unrotated base dimensions so re-editing a zoomed/rotated pin never corrupts baseWidth/baseHeight
      width: entry.baseWidth,
      height: entry.baseHeight,
      dataUrl: entry.dataUrl
    }
  }

  private resolveHistoryBlobPath(historyId: string): string | null {
    if (!SAFE_HISTORY_ID_RE.test(historyId)) {
      return null
    }
    return path.join(this.historyBlobDir, `${historyId}.png`)
  }

  private verifyHistoryBlobReadableSync(
    filePath: string,
    expectedBytes?: number
  ): { ok: boolean; byteLength: number } {
    let fd: number | null = null
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size <= 0) {
        return { ok: false, byteLength: 0 }
      }
      if (typeof expectedBytes === 'number' && expectedBytes > 0 && stat.size !== expectedBytes) {
        return { ok: false, byteLength: 0 }
      }
      fd = fs.openSync(filePath, 'r')
      const probe = Buffer.allocUnsafe(Math.min(16, stat.size))
      const bytesRead = fs.readSync(fd, probe, 0, probe.length, 0)
      if (bytesRead <= 0) {
        return { ok: false, byteLength: 0 }
      }
      return { ok: true, byteLength: stat.size }
    } catch {
      return { ok: false, byteLength: 0 }
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {
          // ignore close error
        }
      }
    }
  }

  private writeHistoryBlobSync(historyId: string, buf: Buffer): boolean {
    const filePath = this.resolveHistoryBlobPath(historyId)
    if (!filePath || buf.length === 0) {
      return false
    }
    const tmpPath = `${filePath}.${process.pid}.${++this.seq}.tmp`
    try {
      fs.mkdirSync(this.historyBlobDir, { recursive: true })
      fs.writeFileSync(tmpPath, buf)
      fs.renameSync(tmpPath, filePath)
      const verified = this.verifyHistoryBlobReadableSync(filePath, buf.length)
      if (!verified.ok) {
        return false
      }
      this.historyBlobFiles.set(historyId, { filePath, byteLength: verified.byteLength })
      return true
    } catch {
      this.cleanupTempFile(tmpPath)
      return false
    }
  }

  private pruneHistoryBlobFiles(): void {
    const activeIds = new Set(this.history.map((item) => item.id))
    for (const [id, meta] of Array.from(this.historyBlobFiles.entries())) {
      if (!activeIds.has(id)) {
        this.historyBlobFiles.delete(id)
        this.cleanupTempFile(meta.filePath)
      }
    }
  }

  private cleanupAllHistoryBlobFiles(): void {
    this.historyBlobFiles.clear()
    try {
      if (!fs.existsSync(this.historyBlobDir)) {
        return
      }
      for (const name of fs.readdirSync(this.historyBlobDir)) {
        this.cleanupTempFile(path.join(this.historyBlobDir, name))
      }
    } catch {
      // ignore cleanup error
    }
  }

  getHistoryImageResource(
    historyId: string
  ): { filePath?: string; buffer?: Buffer; mime: string } | null {
    const meta = this.historyBlobFiles.get(historyId)
    if (!meta) {
      return null
    }
    try {
      if (fs.existsSync(meta.filePath)) {
        return { filePath: meta.filePath, mime: 'image/png' }
      }
    } catch {
      // ignore
    }
    return null
  }

  private extractHistoryRefId(dataUrlOrRef: string): string | null {
    if (!dataUrlOrRef || !dataUrlOrRef.startsWith(HISTORY_PROTOCOL_PREFIX)) {
      return null
    }
    try {
      return decodeURIComponent(dataUrlOrRef.slice(HISTORY_PROTOCOL_PREFIX.length))
    } catch {
      return null
    }
  }

  private resolveImageBuffer(dataUrlOrRef: string): Buffer | null {
    const histId = this.extractHistoryRefId(dataUrlOrRef)
    if (histId) {
      const res = this.getHistoryImageResource(histId)
      if (!res?.filePath) {
        return null
      }
      try {
        const buf = fs.readFileSync(res.filePath)
        return buf.length > 0 ? buf : null
      } catch {
        return null
      }
    }
    if (!dataUrlOrRef || !dataUrlOrRef.startsWith('data:image/')) {
      return null
    }
    const buf = dataUrlToBuffer(dataUrlOrRef)
    return buf.length > 0 ? buf : null
  }

  resolveImageDataUrl(dataUrlOrRef: string): string | null {
    if (dataUrlOrRef && dataUrlOrRef.startsWith('data:image/')) {
      return dataUrlOrRef
    }
    const buf = this.resolveImageBuffer(dataUrlOrRef)
    if (!buf) {
      return null
    }
    return `data:image/png;base64,${buf.toString('base64')}`
  }

  private pushHistory(item: ScreenshotHistoryItem): void {
    const existingIdx = this.history.findIndex((h) => h.id === item.id || h.dataUrl === item.dataUrl)
    if (existingIdx >= 0) {
      this.history.splice(existingIdx, 1)
    }
    const raw = this.resolveImageBuffer(item.dataUrl)
    let thumb = item.thumbnailDataUrl
    if (!thumb && raw) {
      try {
        const img = nativeImage.createFromBuffer(raw)
        if (!img.isEmpty()) {
          thumb = makeThumbnailDataUrl(img)
        }
      } catch {
        // fallback to dataUrl
      }
    }
    let storedUrl = item.dataUrl
    if (raw && !item.dataUrl.startsWith(HISTORY_PROTOCOL_PREFIX) && this.writeHistoryBlobSync(item.id, raw)) {
      storedUrl = `${HISTORY_PROTOCOL_PREFIX}${encodeURIComponent(item.id)}`
    }
    this.history.unshift({
      ...item,
      dataUrl: storedUrl,
      thumbnailDataUrl: thumb
    })
    this.enforceHistoryBudget()
  }

  private enforceHistoryBudget(): boolean {
    const prevLen = this.history.length
    if (this.history.length > this.maxHistoryItems) {
      this.history.length = this.maxHistoryItems
    }
    let totalBytes = 0
    for (let i = 0; i < this.history.length; i++) {
      const entry = this.history[i]
      const entryBytes = this.historyBlobFiles.get(entry.id)?.byteLength ?? entry.dataUrl.length
      totalBytes += entryBytes
      if (i > 0 && totalBytes > this.maxHistoryTotalBytes) {
        this.history.length = i
        break
      }
    }
    this.pruneHistoryBlobFiles()
    return this.history.length !== prevLen
  }

  /**
   * Configure bounded session history retention capacity (enforced when adding new captures).
   * Never immediately truncates existing visible history.
   */
  setHistoryCapacity(maxItems: number, maxTotalBytes: number): void {
    this.maxHistoryItems = Math.max(1, Math.min(32, Math.round(maxItems)))
    this.maxHistoryTotalBytes = Math.max(2 * 1024 * 1024, Math.round(maxTotalBytes))
  }

  /**
   * Adjust hot-cache budget when switching MemoryPolicy (eco / balanced / performance).
   * Never shortens screenshot history or removes session files.
   */
  setHotCacheBudget(softKeepItems: number): void {
    this.hotCacheSoftKeep = Math.max(0, Math.min(16, Math.round(softKeepItems)))
  }

  getHotCacheBudget(): number {
    return this.hotCacheSoftKeep
  }

  isWarmCaptureAlive(): boolean {
    return Boolean(this.warmCaptureWin && !this.warmCaptureWin.isDestroyed())
  }

  getProcessRoleMap(): Map<number, string> {
    const map = new Map<number, string>()
    try {
      if (this.warmCaptureWin && !this.warmCaptureWin.isDestroyed()) {
        const pid = this.warmCaptureWin.webContents.getOSProcessId()
        if (pid > 0) map.set(pid, '截图遮罩窗口')
      }
      if (this.activeCapture && !this.activeCapture.win.isDestroyed()) {
        const pid = this.activeCapture.win.webContents.getOSProcessId()
        if (pid > 0) map.set(pid, '截图遮罩窗口')
      }
      let pinIndex = 0
      for (const entry of this.pins.values()) {
        if (!entry.win.isDestroyed()) {
          pinIndex += 1
          const pid = entry.win.webContents.getOSProcessId()
          if (pid > 0) map.set(pid, pinIndex > 1 ? `贴图窗口 #${pinIndex}` : '贴图窗口')
        }
      }
    } catch {
      // ignore if window closing
    }
    return map
  }

  clearHistory(): ScreenshotState {
    this.history.length = 0
    this.pruneHistoryBlobFiles()
    this.broadcastState()
    return this.getState()
  }

  deleteHistoryItem(id: string): ScreenshotState {
    const idx = this.history.findIndex((item) => item.id === id)
    if (idx < 0) return this.getState()
    this.history.splice(idx, 1)
    this.pruneHistoryBlobFiles()
    this.broadcastState()
    return this.getState()
  }

  getMemoryStats(): {
    historyCount: number
    historyBytes: number
    historyDiskBytes: number
    pinBytes: number
    activePinCount: number
  } {
    let historyBytes = 0
    for (const item of this.history) {
      historyBytes += item.dataUrl.length + (item.thumbnailDataUrl?.length ?? 0)
    }
    let historyDiskBytes = 0
    for (const meta of this.historyBlobFiles.values()) {
      historyDiskBytes += meta.byteLength
    }
    let pinBytes = 0
    for (const entry of this.pins.values()) {
      if (!entry.win.isDestroyed()) {
        pinBytes += entry.dataUrl.length + entry.thumbnailDataUrl.length
      }
    }
    return {
      historyCount: this.history.length,
      historyBytes,
      historyDiskBytes,
      pinBytes,
      activePinCount: this.getPinCount()
    }
  }

  /**
   * Reclaim reloadable in-memory inline screenshot data under memory pressure without deleting ANY
   * session history items, capture-frame://history/ references, disk blobs, thumbnails, or active pins.
   * Only offloads inline data:image/ entries after confirming disk write + rename + readability.
   * Returns approximate in-process bytes evicted (distinct from on-disk blob bytes).
   */
  trimHistoryForMemoryPressure(_mode: MemoryReleaseMode = 'gentle'): number {
    let evictedBytes = 0
    let mutated = false
    for (let i = 0; i < this.history.length; i++) {
      const item = this.history[i]
      if (!item.dataUrl.startsWith('data:image/')) {
        continue
      }
      const raw = this.resolveImageBuffer(item.dataUrl)
      if (!raw || raw.length === 0) {
        continue
      }
      let thumb = item.thumbnailDataUrl
      if (!thumb) {
        try {
          const img = nativeImage.createFromBuffer(raw)
          if (!img.isEmpty()) {
            thumb = makeThumbnailDataUrl(img)
          }
        } catch {
          // keep inline if thumbnail cannot be generated
        }
      }
      if (!thumb) {
        continue
      }
      if (!this.writeHistoryBlobSync(item.id, raw)) {
        // Sole available inline copy: preserve it when disk write fails
        continue
      }
      if (!this.getHistoryImageResource(item.id)) {
        continue
      }
      const refUrl = `${HISTORY_PROTOCOL_PREFIX}${encodeURIComponent(item.id)}`
      const prevBytes = item.dataUrl.length + (item.thumbnailDataUrl?.length ?? 0)
      const nextBytes = refUrl.length + thumb.length
      if (nextBytes < prevBytes) {
        evictedBytes += prevBytes - nextBytes
      }
      this.history[i] = {
        ...item,
        dataUrl: refUrl,
        thumbnailDataUrl: thumb
      }
      mutated = true
    }
    if (mutated) {
      this.broadcastState()
    }
    return evictedBytes
  }

  /** Lightweight single-pin metadata push (omits multi-MB dataUrl; avoids tray & mainWindow broadcast churn on wheel/resize) */
  private notifyPinMetaChanged(entry: ManagedPin): void {
    if (!entry.win.isDestroyed()) {
      entry.win.webContents.send('pin:updated', this.summarizePin(entry))
    }
  }

  private readonly subscriberCounts = new Map<number, number>()

  /** Track ScreenshotPluginModal listeners per webContents.id so closed modal skips 18 MB base64 IPC broadcasts. */
  setStateSubscribed(subscribed: boolean, webContentsId = 0): void {
    const prev = this.subscriberCounts.get(webContentsId) ?? 0
    const next = Math.max(0, prev + (subscribed ? 1 : -1))
    if (next === 0) {
      this.subscriberCounts.delete(webContentsId)
    } else {
      this.subscriberCounts.set(webContentsId, next)
    }
  }

  /** Reset stale subscriber count if a renderer reloads or closes while modal was open. */
  clearSubscribersForWebContents(webContentsId: number): void {
    this.subscriberCounts.delete(webContentsId)
  }

  private broadcastState(updatedPinId?: string): void {
    if (this.subscriberCounts.size > 0) {
      const mainWin = this.deps.getMainWindow()
      const mainWcId = mainWin && !mainWin.isDestroyed() ? mainWin.webContents.id : -1
      let snapshot: ScreenshotState | null = null
      const delivered = new Set<number>()
      for (const [wcId, count] of Array.from(this.subscriberCounts.entries())) {
        if (count <= 0) {
          this.subscriberCounts.delete(wcId)
          continue
        }
        if (wcId === 0) {
          if (mainWin && !mainWin.isDestroyed() && !delivered.has(mainWcId)) {
            delivered.add(mainWcId)
            mainWin.webContents.send('screenshot:state-changed', (snapshot ??= this.getState()))
          }
          continue
        }
        const wc = webContents.fromId(wcId)
        if (!wc || wc.isDestroyed()) {
          this.subscriberCounts.delete(wcId)
          continue
        }
        if (!delivered.has(wcId)) {
          delivered.add(wcId)
          wc.send('screenshot:state-changed', (snapshot ??= this.getState()))
        }
      }
    }
    for (const entry of this.pins.values()) {
      if (!entry.win.isDestroyed()) {
        // Only send full dataUrl when a pin's pixel buffer was explicitly replaced
        const payload = updatedPinId === entry.id ? this.getPinDetail(entry.id) : this.summarizePin(entry)
        entry.win.webContents.send('pin:updated', payload)
      }
    }
    this.deps.onStateChanged()
  }

  private registerCaptureEscShortcut(): void {
    if (this.captureEscRegistered) return
    try {
      this.captureEscRegistered = globalShortcut.register('Escape', () => {
        this.cancelInteractiveCapture()
      })
    } catch {
      this.captureEscRegistered = false
    }
  }

  private unregisterCaptureEscShortcut(): void {
    if (!this.captureEscRegistered) return
    this.captureEscRegistered = false
    try {
      globalShortcut.unregister('Escape')
    } catch {
      // ignore
    }
  }

  /**
   * Authorizes IPC calls originating from the capture overlay (including standby warm window)
   * or any floating pin window.
   */
  isOwnedWebContents(sender: Electron.WebContents, frame: Electron.WebFrameMain): boolean {
    if (
      this.warmCaptureWin &&
      !this.warmCaptureWin.isDestroyed() &&
      sender === this.warmCaptureWin.webContents &&
      frame === this.warmCaptureWin.webContents.mainFrame
    ) {
      return true
    }
    if (
      this.activeCapture &&
      !this.activeCapture.win.isDestroyed() &&
      sender === this.activeCapture.win.webContents &&
      frame === this.activeCapture.win.webContents.mainFrame
    ) {
      return true
    }
    for (const entry of this.pins.values()) {
      if (
        !entry.win.isDestroyed() &&
        sender === entry.win.webContents &&
        frame === entry.win.webContents.mainFrame
      ) {
        return true
      }
    }
    return false
  }

  private cleanupTempFile(filePath: string | null): void {
    if (!filePath) return
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    } catch {
      // ignore temp cleanup errors
    }
  }

  private clearWarmIdleTimer(): void {
    if (this.warmIdleTimer) {
      clearTimeout(this.warmIdleTimer)
      this.warmIdleTimer = null
    }
  }

  private clearParkCleanupTimer(): void {
    if (this.parkCleanupTimer) {
      clearTimeout(this.parkCleanupTimer)
      this.parkCleanupTimer = null
    }
  }

  private scheduleWarmCaptureIdleDestroy(): void {
    this.clearWarmIdleTimer()
    if (this.destroyed || !this.warmCaptureWin || this.warmCaptureWin.isDestroyed()) return
    const policy = this.deps.getMemoryPolicy?.() ?? 'balanced'
    // In performance mode keep the 16x16 zero-VRAM standby alive until memory pressure or app quit;
    // in balanced mode keep it warm for 10 minutes so daily screenshots are always instant.
    if (policy === 'performance' || this.keepCaptureWarm) return
    const delay = policy === 'eco' ? 45_000 : WARM_CAPTURE_IDLE_MS
    this.warmIdleTimer = setTimeout(() => {
      this.warmIdleTimer = null
      if (!this.activeCapture) {
        this.destroyWarmCaptureWindow()
      }
    }, delay)
  }

  /**
   * Pin overlay/pin WebContents strictly to 100% zoom so Chromium's shared HostZoomMap
   * (e.g. when the user zoomed MarkVault's main window via Cmd/Ctrl +/-) never shrinks or
   * offsets the full-screen capture coordinate space.
   */
  private lockOverlayZoomTo100(win: BrowserWindow): void {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return
    try {
      win.webContents.setZoomLevel(0)
      win.webContents.setZoomFactor(1)
      void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
    } catch {
      // ignore on tearing-down webContents
    }
  }

  private createCaptureBrowserWindow(displayRect: PinBounds): BrowserWindow {
    const isMac = process.platform === 'darwin'
    const win = new BrowserWindow({
      x: displayRect.x,
      y: displayRect.y,
      width: displayRect.width,
      height: displayRect.height,
      show: false,
      opacity: 0,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      alwaysOnTop: true,
      acceptFirstMouse: true,
      // Capture overlay displays a 100% opaque frozen desktop frame; disabling window transparency
      // eliminates macOS WindowServer full-screen Retina alpha compositing on every pointer frame.
      transparent: false,
      backgroundColor: '#000000',
      ...(isMac
        ? { type: 'panel', roundedCorners: false, hiddenInMissionControl: true }
        : { thickFrame: false }),
      title: 'MarkVault 截图',
      webPreferences: {
        preload: this.deps.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        zoomFactor: 1.0,
        // Keep unthrottled during initial mount so ScreenCaptureOverlay hydrates immediately;
        // getCaptureSession() enables throttling once parked idle at 16x16.
        backgroundThrottling: false
      }
    })

    if (!isMac) {
      win.setMenu(null)
    }
    win.setAlwaysOnTop(true, 'screen-saver')
    if (isMac) {
      win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }

    const enforceZoom100 = () => this.lockOverlayZoomTo100(win)
    win.webContents.on('dom-ready', enforceZoom100)
    win.webContents.on('did-finish-load', enforceZoom100)
    win.webContents.on('zoom-changed', enforceZoom100)

    // Main-process safety net: Escape (before hydrate or with Shift), Cmd/Ctrl+W ALWAYS exits cleanly;
    // also block Cmd/Ctrl +/-/0 so the capture overlay can never be accidentally zoomed off 1:1.
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const isZoomKey =
        (input.meta || input.control) &&
        (input.key === '=' || input.key === '+' || input.key === '-' || input.key === '_' || input.key === '0')
      if (isZoomKey) {
        event.preventDefault()
        this.lockOverlayZoomTo100(win)
        return
      }
      const cur = this.activeCapture
      if (!cur || cur.win !== win) return
      const isCloseShortcut = (input.meta || input.control) && input.key.toLowerCase() === 'w'
      const isForceEsc = input.key === 'Escape' && (!cur.rendererHydrated || input.shift)
      if (isCloseShortcut || isForceEsc) {
        event.preventDefault()
        this.cancelInteractiveCapture(cur.id)
      }
    })

    const handleFatalLoadError = () => {
      if (this.warmCaptureWin === win) {
        this.clearWarmIdleTimer()
        this.clearParkCleanupTimer()
        this.warmCaptureWin = null
        this.warmCaptureReady = false
        this.warmCaptureDisplayId = null
        this.warmCaptureScaleFactor = null
      }
      if (this.activeCapture?.win === win) {
        this.cancelInteractiveCapture(this.activeCapture.id)
      }
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }
    win.webContents.on('did-fail-load', handleFatalLoadError)
    win.webContents.on('render-process-gone', handleFatalLoadError)

    win.on('closed', () => {
      if (this.warmCaptureWin === win) {
        this.clearWarmIdleTimer()
        this.clearParkCleanupTimer()
        this.warmCaptureWin = null
        this.warmCaptureReady = false
        this.warmCaptureDisplayId = null
        this.warmCaptureScaleFactor = null
      }
      const cur = this.activeCapture
      if (cur && cur.win === win) {
        cur.windowDetection.abort()
        this.unregisterCaptureEscShortcut()
        this.clearSessionTimers(cur)
        this.cleanupTempFile(cur.tmpFilePath)
        cur.tmpFilePath = null
        cur.memoryBuffer = null
        this.activeCapture = null
        if (cur.restoreWidget) {
          this.deps.restoreWidgetAfterCapture?.()
        }
        if (cur.restoreMainWindow) {
          const mainWin = this.deps.getMainWindow()
          if (mainWin && !mainWin.isDestroyed()) mainWin.show()
        }
        if (cur.sdkCallback) {
          const caller = cur.sdkCallerWebContents
          if (caller && !caller.isDestroyed()) {
            const callerWin = BrowserWindow.fromWebContents(caller)
            if (callerWin && !callerWin.isDestroyed()) callerWin.focus()
          }
          cur.sdkCallback({ ok: false, canceled: true })
        }
      }
    })

    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.on('will-frame-navigate', (event) => event.preventDefault())
    win.webContents.on('will-redirect', (event) => event.preventDefault())

    const baseUrl = this.deps.getRendererEntryUrl().split('#', 1)[0]
    const urlObj = new URL(baseUrl)
    // Distinct query key isolates Chromium's per-URL HostZoomMap on file:// from mainWindow zoom.
    urlObj.searchParams.set('mv_win', 'capture')
    const params = new URLSearchParams({
      warm: '1',
      theme: this.deps.getTheme?.() ?? 'system'
    })
    urlObj.hash = `capture?${params.toString()}`
    void win.loadURL(urlObj.href).catch(() => undefined)

    return win
  }

  private ensureWarmCaptureWindow(
    displayRect: PinBounds,
    displayMeta?: { id: number; scaleFactor: number },
    isPrewarm = false
  ): BrowserWindow {
    if (this.destroyed) {
      throw new Error('ScreenshotService is destroyed')
    }
    this.clearWarmIdleTimer()
    this.clearParkCleanupTimer()
    if (this.warmCaptureWin && !this.warmCaptureWin.isDestroyed()) {
      const displayChanged = Boolean(
        displayMeta &&
          (this.warmCaptureDisplayId !== displayMeta.id ||
            this.warmCaptureScaleFactor !== displayMeta.scaleFactor)
      )
      if (!displayChanged) {
        if (!isPrewarm && !this.warmCaptureWin.webContents.isDestroyed()) {
          this.warmCaptureWin.webContents.setBackgroundThrottling(false)
        }
        return this.warmCaptureWin
      }
      // Recreate cleanly on display or DPI change so Windows/macOS never carry stale cross-DPI
      // bounds or WM_DPICHANGED size distortion from the previous monitor.
      const stale = this.warmCaptureWin
      this.warmCaptureWin = null
      this.warmCaptureReady = false
      this.warmCaptureDisplayId = null
      this.warmCaptureScaleFactor = null
      if (!stale.isDestroyed()) stale.destroy()
    }
    this.warmCaptureReady = false
    const win = this.createCaptureBrowserWindow(displayRect)
    this.warmCaptureWin = win
    this.warmCaptureDisplayId = displayMeta?.id ?? null
    this.warmCaptureScaleFactor = displayMeta?.scaleFactor ?? null
    return win
  }

  /**
   * Pre-warm a hidden capture overlay with no screenshot pixels allocated.
   */
  prewarmCaptureOverlay(): void {
    if (this.destroyed || this.activeCapture || this.capturing) return
    if (this.warmCaptureWin && !this.warmCaptureWin.isDestroyed()) return
    const entryUrl = this.deps.getRendererEntryUrl()
    if (!entryUrl) return
    try {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const b = display.bounds
      // Keep idle pre-warmed window tiny (16x16) to avoid allocating a 30-60 MB 5K transparent GPU surface;
      // startInteractiveCapture expands it to full displayRect right before reveal.
      this.ensureWarmCaptureWindow(
        {
          x: Math.round(b.x),
          y: Math.round(b.y),
          width: 16,
          height: 16
        },
        { id: display.id, scaleFactor: display.scaleFactor || 1 },
        true
      )
      this.scheduleWarmCaptureIdleDestroy()
    } catch {
      // ignore on unready display
    }
  }

  setKeepCaptureWarm(keepWarm: boolean): void {
    if (this.keepCaptureWarm === keepWarm) return
    this.keepCaptureWarm = keepWarm
    this.scheduleWarmCaptureIdleDestroy()
  }

  /** Destroy the idle capture overlay on timeout or memory pressure. */
  destroyWarmCaptureWindow(): boolean {
    this.clearWarmIdleTimer()
    this.clearParkCleanupTimer()
    if (this.activeCapture) return false
    const win = this.warmCaptureWin
    this.warmCaptureWin = null
    this.warmCaptureReady = false
    this.warmCaptureDisplayId = null
    this.warmCaptureScaleFactor = null
    if (win && !win.isDestroyed()) {
      win.destroy()
      return true
    }
    return false
  }

  private parkCaptureWindow(win: BrowserWindow): void {
    this.clearParkCleanupTimer()
    if (this.destroyed || win.isDestroyed()) {
      if (!win.isDestroyed()) win.destroy()
      return
    }
    if (this.warmCaptureWin !== win) {
      win.destroy()
      return
    }
    try {
      // Hide IMMEDIATELY while the frozen desktop canvas is still painted so macOS WindowServer
      // removes the opaque panel in a single atomic transaction (no black #000000 flash frame).
      win.setIgnoreMouseEvents(true)
      win.hide()
      // Defer invisible standby reset + 16x16 VRAM shrink until after the panel is completely off-screen.
      this.parkCleanupTimer = setTimeout(() => {
        this.parkCleanupTimer = null
        if (
          this.destroyed ||
          win.isDestroyed() ||
          this.warmCaptureWin !== win ||
          this.activeCapture?.win === win
        ) {
          return
        }
        try {
          win.setOpacity(0)
          if (!win.webContents.isDestroyed()) {
            win.webContents.send('capture:reset')
            win.webContents.setBackgroundThrottling(true)
          }
          // Shrink parked standby window to 16x16 to drop the full-screen Retina GPU backing store
          const b = win.getBounds()
          win.setResizable(true)
          win.setBounds({ x: b.x, y: b.y, width: 16, height: 16 }, false)
          win.setResizable(false)
          this.scheduleWarmCaptureIdleDestroy()
        } catch {
          this.warmCaptureWin = null
          this.warmCaptureReady = false
          this.warmCaptureDisplayId = null
          this.warmCaptureScaleFactor = null
          if (!win.isDestroyed()) win.destroy()
        }
      }, 80)
    } catch {
      this.warmCaptureWin = null
      this.warmCaptureReady = false
      this.warmCaptureDisplayId = null
      this.warmCaptureScaleFactor = null
      if (!win.isDestroyed()) win.destroy()
    }
  }

  private buildCaptureOverlayPayload(cur: ActiveCaptureSession): CaptureOverlaySession {
    return {
      id: cur.id,
      imageUrl: `capture-frame://frame/${encodeURIComponent(cur.id)}`,
      imageMime: cur.imageMime,
      displayBounds: cur.displayBounds,
      windowBounds: cur.windowBounds,
      pixelWidth: cur.pixelWidth,
      pixelHeight: cur.pixelHeight,
      scaleFactor: cur.scaleFactor,
      hasActiveVault: Boolean(this.deps.hasActiveVault?.()),
      windows: cur.windows
    }
  }

  /**
   * Serve the active capture session's frozen frame over custom capture-frame:// protocol
   * without reading 20MB+ into Node heap or structured-cloning across IPC.
   */
  async captureRulerFrame(display: Electron.Display): Promise<Buffer> {
    if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      throw new Error('缺少屏幕录制权限')
    }
    const { width, height } = display.bounds
    const sf = display.scaleFactor || 1
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.round(width * sf), height: Math.round(height * sf) }
    })
    const selected = findCaptureDisplaySource(sources, display.id, screen.getAllDisplays().length)
    if (!selected || selected.thumbnail.isEmpty()) throw new Error('未找到当前屏幕')
    const size = selected.thumbnail.getSize()
    return wrapBgraAsBmp(selected.thumbnail.toBitmap(),size.width,size.height)
  }

  getCaptureFrameResource(
    sessionId: string
  ): { filePath?: string; buffer?: Buffer; mime: string } | null {
    const cur = this.activeCapture
    if (!cur || !sessionId || cur.id !== sessionId) return null
    if (cur.tmpFilePath) {
      return { filePath: cur.tmpFilePath, mime: cur.imageMime }
    }
    if (cur.memoryBuffer && cur.memoryBuffer.length > 0) {
      return { buffer: cur.memoryBuffer, mime: cur.imageMime }
    }
    return null
  }

  async captureRegionForPluginSdk(callerWebContents?: WebContents | null): Promise<PluginSdkCaptureResult> {
    if (this.destroyed) {
      return { ok: false, error: '截图服务已关闭' }
    }
    if (this.activeCapture || this.capturing) {
      return { ok: false, error: '当前已有截图会话进行中，请先完成或按 Esc 取消' }
    }
    if (callerWebContents?.isDestroyed()) {
      return { ok: false, error: '发起截图的窗口已关闭' }
    }
    return new Promise<PluginSdkCaptureResult>((resolve) => {
      let settled = false
      const onCallerDestroyed = () => {
        if (this.activeCapture?.sdkCallback === finish) {
          this.cancelInteractiveCapture(this.activeCapture.id)
        }
        finish({ ok: false, canceled: true })
      }
      const finish = (result: PluginSdkCaptureResult) => {
        if (settled) return
        settled = true
        if (callerWebContents && !callerWebContents.isDestroyed()) {
          callerWebContents.removeListener('destroyed', onCallerDestroyed)
        }
        resolve(result)
      }
      if (callerWebContents) {
        callerWebContents.once('destroyed', onCallerDestroyed)
      }
      void this.startInteractiveCapture({
        hideMain: false,
        restoreMainAfter: false,
        sdkCallback: finish,
        sdkCallerWebContents: callerWebContents ?? null
      })
        .then((res) => {
          if (!res.started || !this.activeCapture) {
            finish({ ok: false, error: res.error || '未能启动截图选区' })
          }
        })
        .catch((err) => {
          finish({
            ok: false,
            error: err instanceof Error ? err.message : '启动截图选区失败'
          })
        })
    })
  }

  /**
   * Snipaste/PixPin-style full-screen frozen capture overlay:
   * User freely selects/adjusts region, optionally annotates on screen,
   * and explicitly chooses Copy / Pin to Screen / Insert to Note / Save / Cancel.
   */
  async startInteractiveCapture(options?: {
    hideMain?: boolean
    restoreMainAfter?: boolean
    delayMs?: number
    sdkCallback?: (result: PluginSdkCaptureResult) => void
    sdkCallerWebContents?: WebContents | null
  }): Promise<{ started: boolean; error?: string }> {
    if (this.destroyed) {
      return { started: false }
    }
    if (this.activeCapture && !this.activeCapture.win.isDestroyed()) {
      if (!this.activeCapture.shown) {
        this.revealCaptureWindow(this.activeCapture.id)
      }
      return { started: true }
    }
    if (this.capturing) {
      return { started: false }
    }
    if (process.platform === 'darwin') {
      const screenStatus = systemPreferences.getMediaAccessStatus('screen')
      if (screenStatus !== 'granted') {
        // Trigger macOS TCC registration so MarkVault appears automatically in Screen Recording settings
        void desktopCapturer
          .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
          .catch(() => undefined)
        const msg =
          '未获得 macOS「屏幕录制」权限（无开发者证书的本地重新打包会使旧授权失效，导致只能截到空桌面壁纸）。\n\n请在「系统设置 → 隐私与安全性 → 录屏与系统录音」中先选中 MarkVault 点左下角「-」删除旧项，再点「+」重新添加 /Applications/MarkVault.app 并重启应用。'
        void dialog
          .showMessageBox({
            type: 'warning',
            title: 'MarkVault 需要「屏幕录制」权限',
            message: '当前未获得 macOS 屏幕录制权限，无法截取其他软件窗口',
            detail: msg,
            buttons: ['打开系统设置', '知道了'],
            defaultId: 0,
            cancelId: 1
          })
          .then(({ response }) => {
            if (response === 0) {
              void shell.openExternal(
                'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
              )
            }
          })
          .catch(() => undefined)
        return { started: false, error: '未获得 macOS「屏幕录制」权限，请重新授权 MarkVault 后重试' }
      }
    }
    this.capturing = true

    const mainWin = this.deps.getMainWindow()
    const shouldHideMain = Boolean(
      (options?.hideMain ?? this.config.hideMainWindow) &&
        mainWin &&
        !mainWin.isDestroyed() &&
        mainWin.isVisible()
    )
    const restoreMainWindow = Boolean(options?.restoreMainAfter && shouldHideMain)
    let restoreWidget = false
    const tmpBase = path.join(os.tmpdir(), `markvault-freeze-${Date.now()}-${++this.seq}`)
    const tmpBmp = `${tmpBase}.bmp`
    const tmpPng = `${tmpBase}.png`
    let retainedTmpFile: string | null = null
    const windowDetection = new AbortController()

    try {
      // Always hide MarkVault's own floating widget & standalone plugin windows so only the note app gets out of the way
      const widgetHide = this.deps.hideWidgetForCapture?.() ?? {
        wasVisible: false,
        shouldRestore: false
      }
      restoreWidget = widgetHide.shouldRestore
      const hidAuxPlugins = Boolean(this.deps.hideAuxWindowsForCapture?.())

      const delayMs = options?.delayMs ?? 0
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(800, delayMs)))
      }
      if (this.destroyed) return { started: false }
      if (shouldHideMain && mainWin && !mainWin.isDestroyed()) {
        mainWin.hide()
      }
      if (shouldHideMain || widgetHide.wasVisible || hidAuxPlugins) {
        await new Promise((r) => setTimeout(r, HIDE_SETTLE_DELAY_MS))
      }
      if (this.destroyed) return { started: false }

      const cursor = screen.getCursorScreenPoint()
      const display = screen.getDisplayNearestPoint(cursor)
      const b = display.bounds
      const sf = display.scaleFactor || 1
      const displayRect: PinBounds = {
        x: Math.round(b.x),
        y: Math.round(b.y),
        width: Math.round(b.width),
        height: Math.round(b.height)
      }

      // Ensure warm capture window (overlapping cold boot with screencapture!) & enumerate windows in parallel.
      // If macOS NSApp is currently hidden (e.g. after closing a standalone plugin or Cmd+H), unhide WITHOUT
      // activating MarkVault so macOS NEVER steals focus, leaves Fullscreen Spaces, or hides the user's other app.
      const unhidePromise =
        process.platform === 'darwin' && app.isHidden()
          ? (() => {
              if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible()) {
                mainWin.hide()
              }
              this.deps.hideAuxWindowsForCapture?.()
              this.deps.hideWidgetForCapture?.()
              return unhideProcessWithoutActivationMac(process.pid)
            })()
          : Promise.resolve(false)
      const displayMeta = { id: display.id, scaleFactor: sf }
      let win = this.ensureWarmCaptureWindow(displayRect, displayMeta)
      const windowsPromise = detectOnScreenWindows(displayRect, sf, windowDetection.signal)

      let tmpFilePath: string | null = null
      let memoryBuffer: Buffer | null = null
      let imageMime = 'image/bmp'
      let pixelSize: { width: number; height: number } | null = null

      if (process.platform === 'darwin') {
        const isSingleDisplay = screen.getAllDisplays().length === 1
        const rectArg = `${displayRect.x},${displayRect.y},${displayRect.width},${displayRect.height}`
        // Uncompressed lossless BMP skips ~300ms PNG compression; omitting -R on single-display saves ~30ms more
        const bmpArgs = isSingleDisplay
          ? ['-x', '-t', 'bmp', tmpBmp]
          : ['-x', '-t', 'bmp', '-R', rectArg, tmpBmp]
        await execFileAsync('/usr/sbin/screencapture', bmpArgs)
        const bmpHeader = readImageHeaderFromFile(tmpBmp, 'image/bmp')
        if (bmpHeader) {
          tmpFilePath = tmpBmp
          imageMime = 'image/bmp'
          pixelSize = bmpHeader
        } else {
          const pngArgs = isSingleDisplay
            ? ['-x', '-t', 'png', tmpPng]
            : ['-x', '-t', 'png', '-R', rectArg, tmpPng]
          await execFileAsync('/usr/sbin/screencapture', pngArgs)
          const pngHeader = readImageHeaderFromFile(tmpPng, 'image/png')
          if (pngHeader) {
            tmpFilePath = tmpPng
            imageMime = 'image/png'
            pixelSize = pngHeader
          }
        }
      }

      if (!tmpFilePath && !this.destroyed) {
        let timeout: ReturnType<typeof setTimeout> | undefined
        const sources = await Promise.race([
          desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: {
              width: Math.max(1, Math.round(b.width * sf)),
              height: Math.max(1, Math.round(b.height * sf))
            }
          }),
          new Promise<Electron.DesktopCapturerSource[]>((resolve) => {
            timeout = setTimeout(() => resolve([]), 10_000)
          })
        ]).finally(() => clearTimeout(timeout))
        const matched = findCaptureDisplaySource(sources, display.id, screen.getAllDisplays().length)
        if (matched && !matched.thumbnail.isEmpty()) {
          const sz = matched.thumbnail.getSize()
          const bgra = matched.thumbnail.toBitmap()
          if (sz.width > 0 && sz.height > 0 && bgra.length >= sz.width * sz.height * 4) {
            memoryBuffer = wrapBgraAsBmp(bgra, sz.width, sz.height)
            imageMime = 'image/bmp'
            pixelSize = sz
          } else {
            memoryBuffer = matched.thumbnail.toPNG()
            imageMime = 'image/png'
            pixelSize = sz
          }
        }
      }
      if (this.destroyed) return { started: false }

      if ((!tmpFilePath && (!memoryBuffer || memoryBuffer.length === 0)) || !pixelSize) {
        if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
        if (shouldHideMain && mainWin && !mainWin.isDestroyed()) mainWin.show()
        this.scheduleWarmCaptureIdleDestroy()
        return {
          started: false,
          error: process.platform === 'darwin'
            ? '未能获取屏幕画面，请在「系统设置 → 隐私与安全性 → 屏幕录制」中授权 MarkVault'
            : '未能获取当前屏幕的画面。请确认桌面已解锁，并将指针移到要截取的显示器后重试'
        }
      }

      if (win.isDestroyed()) {
        try {
          win = this.ensureWarmCaptureWindow(displayRect, displayMeta)
        } catch {
          if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
          if (shouldHideMain && mainWin && !mainWin.isDestroyed()) mainWin.show()
          return { started: false, error: '截图窗口初始化中断，请重试' }
        }
      }

      const id = `cap-${Date.now().toString(36)}-${++this.seq}`
      const isMac = process.platform === 'darwin'

      // Pre-settle macOS/Windows final bounds while completely invisible (opacity = 0)
      // so Frame 1 renders with 100% final windowBounds (eliminates notch/menu-bar shake & handles monitor switches).
      if (!win.webContents.isDestroyed()) {
        // Keep rAF unthrottled during opacity=0 reveal sequence; re-enabled when parked
        win.webContents.setBackgroundThrottling(false)
        this.lockOverlayZoomTo100(win)
      }
      win.setOpacity(0)
      win.setIgnoreMouseEvents(true)
      win.setAlwaysOnTop(true, 'screen-saver')
      if (isMac) {
        await unhidePromise
        win.setVisibleOnAllWorkspaces(true, {
          visibleOnFullScreen: true,
          skipTransformProcessType: true
        })
        if (app.isHidden()) {
          const mw = this.deps.getMainWindow()
          if (mw && !mw.isDestroyed() && mw.isVisible()) {
            mw.hide()
          }
          this.deps.hideAuxWindowsForCapture?.()
          this.deps.hideWidgetForCapture?.()
          await unhideProcessWithoutActivationMac(process.pid)
        }
      }
      win.setResizable(true)
      win.setMinimumSize(1, 1)
      win.setMaximumSize(0, 0)
      win.setBounds(displayRect, false)
      win.showInactive()
      let settledWinBounds = win.getBounds()
      if (
        settledWinBounds.x !== displayRect.x ||
        settledWinBounds.y !== displayRect.y ||
        settledWinBounds.width !== displayRect.width ||
        settledWinBounds.height !== displayRect.height
      ) {
        win.setBounds(displayRect, false)
        settledWinBounds = win.getBounds()
      }
      if (
        !isMac &&
        (Math.abs(settledWinBounds.width - displayRect.width) > 2 ||
          Math.abs(settledWinBounds.height - displayRect.height) > 2 ||
          Math.abs(settledWinBounds.x - displayRect.x) > 2 ||
          Math.abs(settledWinBounds.y - displayRect.y) > 2)
      ) {
        await new Promise((r) => setTimeout(r, 16))
        if (!win.isDestroyed()) {
          win.setBounds(displayRect, false)
          win.setContentBounds(displayRect, false)
          settledWinBounds = win.getBounds()
        }
      }
      win.setResizable(false)

      retainedTmpFile = tmpFilePath
      const session: ActiveCaptureSession = {
        id,
        tmpFilePath,
        memoryBuffer,
        imageMime,
        displayBounds: displayRect,
        windowBounds: settledWinBounds,
        pixelWidth: pixelSize.width,
        pixelHeight: pixelSize.height,
        scaleFactor: sf,
        restoreMainWindow,
        restoreWidget,
        rendererHydrated: false,
        shown: false,
        fallbackShowTimer: null,
        hydrationRetryTimer: null,
        windowDetection,
        windows: [],
        win,
        sdkCallback: options?.sdkCallback,
        sdkCallerWebContents: options?.sdkCallerWebContents
      }
      this.activeCapture = session

      void windowsPromise.then((lateWindows) => {
        if (
          lateWindows.length > 0 &&
          this.activeCapture?.id === id &&
          !win.isDestroyed()
        ) {
          this.activeCapture.windows = lateWindows
          if (this.activeCapture.rendererHydrated || this.warmCaptureReady) {
            win.webContents.send('capture:windows-updated', lateWindows)
          }
        }
      })

      const isWarmReady = this.warmCaptureReady
      session.fallbackShowTimer = setTimeout(() => {
        session.fallbackShowTimer = null
        if (session.shown || this.activeCapture?.id !== id || win.isDestroyed()) return
        if (!session.rendererHydrated) {
          if (this.warmCaptureReady && !win.webContents.isDestroyed()) {
            session.rendererHydrated = true
            win.webContents.send('capture:start-session', this.buildCaptureOverlayPayload(session))
            session.fallbackShowTimer = setTimeout(() => {
              session.fallbackShowTimer = null
              if (!session.shown && this.activeCapture?.id === id && !win.isDestroyed()) {
                this.revealCaptureWindow(id)
              }
            }, 600)
            return
          }
          // Never reveal an unhydrated empty overlay that would invisibly eat clicks.
          this.cancelInteractiveCapture(id)
          this.deps.onNotify?.('MarkVault 截图提示', '截图界面响应超时，请重试')
          return
        }
        this.revealCaptureWindow(id)
      }, isWarmReady ? 900 : 1800)

      if (isWarmReady) {
        session.rendererHydrated = true
        win.webContents.send('capture:start-session', this.buildCaptureOverlayPayload(session))
      } else {
        // Guard against cold-boot race where renderer mounted and got null from getCaptureSession right before activeCapture was stored.
        session.hydrationRetryTimer = setTimeout(() => {
          session.hydrationRetryTimer = null
          if (
            this.activeCapture?.id === id &&
            !session.rendererHydrated &&
            !win.isDestroyed() &&
            !win.webContents.isDestroyed() &&
            this.warmCaptureReady
          ) {
            session.rendererHydrated = true
            win.webContents.send('capture:start-session', this.buildCaptureOverlayPayload(session))
          }
        }, 160)
      }

      this.deps.onCaptureStarted?.()
      return { started: true }
    } catch (err) {
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (shouldHideMain && mainWin && !mainWin.isDestroyed()) mainWin.show()
      this.scheduleWarmCaptureIdleDestroy()
      return { started: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      this.capturing = false
      if (this.activeCapture?.windowDetection !== windowDetection) windowDetection.abort()
      for (const f of [tmpBmp, tmpPng]) {
        if (f !== retainedTmpFile) {
          this.cleanupTempFile(f)
        }
      }
    }
  }

  getCaptureSession(sessionId?: string): CaptureOverlaySession | null {
    this.warmCaptureReady = true
    const cur = this.activeCapture
    if (!cur || cur.win.isDestroyed()) {
      // Idle pre-warm hydration finished: sleep cleanly at 0% CPU until next capture
      if (this.warmCaptureWin && !this.warmCaptureWin.isDestroyed() && !this.warmCaptureWin.webContents.isDestroyed()) {
        this.warmCaptureWin.webContents.setBackgroundThrottling(true)
      }
      return null
    }
    if (sessionId && cur.id !== sessionId) return null
    if (cur.hydrationRetryTimer) {
      clearTimeout(cur.hydrationRetryTimer)
      cur.hydrationRetryTimer = null
    }
    cur.rendererHydrated = true
    cur.windowBounds = cur.win.getBounds()
    return this.buildCaptureOverlayPayload(cur)
  }

  revealCaptureWindow(sessionId?: string): PinBounds | null {
    const cur = this.activeCapture
    if (!cur || cur.win.isDestroyed()) return null
    if (sessionId && cur.id !== sessionId) return null
    this.clearSessionTimers(cur)
    if (!cur.shown) {
      cur.shown = true
      this.lockOverlayZoomTo100(cur.win)
      // Window was already pre-settled at opacity: 0 — reveal in-place with ZERO bounds jump & ZERO shake!
      cur.win.setIgnoreMouseEvents(false)
      cur.win.setAlwaysOnTop(true, 'screen-saver')
      cur.win.setOpacity(1)
      cur.win.moveTop()
      if (process.platform !== 'darwin') {
        cur.win.focus()
      } else {
        // NEVER activate NSApp / call cur.win.focus() on macOS: activating a regular Dock app
        // kicks macOS out of Fullscreen Spaces and hides/switches away from the user's other app.
        // The non-activating NSPanel receives full hover + first-click events via acceptFirstMouse,
        // and session-scoped global Escape ensures Esc always exits cleanly.
        this.registerCaptureEscShortcut()
      }
    }
    cur.windowBounds = cur.win.getBounds()
    return cur.windowBounds
  }

  focusCaptureWindow(sessionId?: string): boolean {
    const cur = this.activeCapture
    if (!cur || cur.win.isDestroyed()) return false
    if (sessionId && cur.id !== sessionId) return false
    // Once user focuses the panel (e.g. inline text input), let renderer handle Escape locally
    this.unregisterCaptureEscShortcut()
    cur.win.focus()
    return true
  }

  openManagerFromCapture(sessionId?: string): boolean {
    this.cancelInteractiveCapture(sessionId)
    this.deps.onOpenManager?.()
    return true
  }

  cancelInteractiveCapture(sessionId?: string): boolean {
    const cur = this.activeCapture
    if (!cur) return false
    if (sessionId && cur.id !== sessionId) return false
    this.unregisterCaptureEscShortcut()
    this.clearSessionTimers(cur)
    this.activeCapture = null
    cur.windowDetection.abort()
    this.cleanupTempFile(cur.tmpFilePath)
    cur.tmpFilePath = null
    cur.memoryBuffer = null
    this.parkCaptureWindow(cur.win)
    if (cur.restoreWidget) {
      this.deps.restoreWidgetAfterCapture?.()
    }
    if (cur.restoreMainWindow) {
      const mainWin = this.deps.getMainWindow()
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.show()
      }
    }
    if (cur.sdkCallback) {
      const caller = cur.sdkCallerWebContents
      if (caller && !caller.isDestroyed()) {
        const callerWin = BrowserWindow.fromWebContents(caller)
        if (callerWin && !callerWin.isDestroyed()) callerWin.focus()
      }
      cur.sdkCallback({ ok: false, canceled: true })
    }
    return true
  }

  async completeInteractiveCapture(input: CaptureCompleteInput): Promise<CaptureCompleteResult> {
    const cur = this.activeCapture
    if (!cur || cur.id !== input.sessionId) {
      return { ok: false, action: input.action, error: '截图会话已过期' }
    }
    const windowBounds = cur.win.isDestroyed() ? cur.windowBounds : cur.win.getBounds()
    const restoreMainWindow = cur.restoreMainWindow
    const restoreWidget = cur.restoreWidget
    const sdkCallback = cur.sdkCallback
    const sdkCaller = cur.sdkCallerWebContents
    this.unregisterCaptureEscShortcut()
    this.clearSessionTimers(cur)
    this.activeCapture = null
    cur.windowDetection.abort()
    this.cleanupTempFile(cur.tmpFilePath)
    cur.tmpFilePath = null
    cur.memoryBuffer = null
    this.parkCaptureWindow(cur.win)

    const logicalW = Math.max(1, Math.round(input.rect.width))
    const logicalH = Math.max(1, Math.round(input.rect.height))
    if (
      typeof input.dataUrl !== 'string' ||
      !input.dataUrl.startsWith('data:image/') ||
      input.dataUrl.length > 32 * 1024 * 1024
    ) {
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (sdkCallback) {
        if (sdkCaller && !sdkCaller.isDestroyed()) {
          const callerWin = BrowserWindow.fromWebContents(sdkCaller)
          if (callerWin && !callerWin.isDestroyed()) callerWin.focus()
        }
        sdkCallback({ ok: false, error: '截图数据无效或体积过大' })
      }
      return { ok: false, action: input.action, error: '截图数据无效或体积过大' }
    }

    if (sdkCallback) {
      let safeDataUrl = input.dataUrl
      let outW = logicalW
      let outH = logicalH
      const MAX_SDK_IMAGE_CHARS = 6 * 1024 * 1024
      if (safeDataUrl.length > MAX_SDK_IMAGE_CHARS) {
        try {
          const img = nativeImage.createFromBuffer(dataUrlToBuffer(safeDataUrl))
          if (!img.isEmpty()) {
            const jpg = img.toJPEG(88)
            const jpgUrl = `data:image/jpeg;base64,${jpg.toString('base64')}`
            if (jpgUrl.length <= MAX_SDK_IMAGE_CHARS) {
              safeDataUrl = jpgUrl
            } else {
              const sz = img.getSize()
              const resized = img.resize({ width: Math.max(320, Math.round(sz.width * 0.6)) })
              const rsz = resized.getSize()
              outW = rsz.width
              outH = rsz.height
              safeDataUrl = `data:image/jpeg;base64,${resized.toJPEG(85).toString('base64')}`
            }
          }
        } catch {
          // fall back to clipped error below if image conversion fails
        }
      }
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (sdkCaller && !sdkCaller.isDestroyed()) {
        const callerWin = BrowserWindow.fromWebContents(sdkCaller)
        if (callerWin && !callerWin.isDestroyed()) callerWin.focus()
      }
      if (safeDataUrl.length > MAX_SDK_IMAGE_CHARS) {
        sdkCallback({ ok: false, error: '截图体积超过 6 MB 上限，请缩小框选区域后重试' })
      } else {
        sdkCallback({ ok: true, dataUrl: safeDataUrl, width: outW, height: outH })
      }
      return { ok: true, action: input.action }
    }
    const createdAt = Date.now()
    const histId = `shot-${createdAt.toString(36)}-${++this.seq}`
    this.pushHistory({
      id: histId,
      dataUrl: input.dataUrl,
      width: logicalW,
      height: logicalH,
      createdAt
    })
    if (input.action !== 'pin') {
      this.broadcastState()
    }

    if (input.action === 'copy') {
      const ok = await this.copyDataUrlToClipboard(input.dataUrl)
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (restoreMainWindow) {
        const mainWin = this.deps.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) mainWin.show()
      }
      return { ok, action: 'copy' }
    }

    if (input.action === 'pin') {
      const pinned = this.pinImage({
        dataUrl: input.dataUrl,
        width: logicalW,
        height: logicalH,
        skipHistory: true,
        exactPosition: {
          x: Math.round(windowBounds.x + input.rect.x),
          y: Math.round(windowBounds.y + input.rect.y)
        }
      })
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      return { ok: Boolean(pinned), action: 'pin', pinId: pinned?.id }
    }

    if (input.action === 'save') {
      const saved = await this.saveDataUrlAsPng(input.dataUrl)
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (restoreMainWindow) {
        const mainWin = this.deps.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) mainWin.show()
      }
      return { ok: Boolean(saved?.filePath), action: 'save', filePath: saved?.filePath }
    }

    if (input.action === 'insert') {
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      const buf = dataUrlToBuffer(input.dataUrl)
      const fileName = `screenshot-${Date.now()}.png`
      if (this.deps.insertAttachmentPngToMain) {
        const res = await this.deps.insertAttachmentPngToMain(buf, fileName)
        return { ok: res.ok, action: 'insert', error: res.error }
      }
      if (!this.deps.saveAttachmentPng || !this.deps.onInsertMarkdownToMain) {
        return { ok: false, action: 'insert', error: '请先打开笔记仓库' }
      }
      const saved = await this.deps.saveAttachmentPng(buf, fileName)
      if (!saved) {
        return { ok: false, action: 'insert', error: '请先打开笔记仓库' }
      }
      this.deps.onInsertMarkdownToMain(`\n![截图](${saved.relPath})\n`)
      return { ok: true, action: 'insert' }
    }

    if (input.action === 'beautify') {
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      const ok = !!this.deps.onBeautify?.(input.dataUrl)
      if (!ok) this.deps.onNotify?.('截图已保留在历史中', '请先在插件中心安装并开启「截图美化」')
      return { ok, action: 'beautify' }
    }

    if (input.action === 'workbench') {
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (this.deps.onEditInWorkbench) {
        this.deps.onEditInWorkbench({
          dataUrl: input.dataUrl,
          width: logicalW,
          height: logicalH
        })
      }
      return { ok: true, action: 'workbench' }
    }

    if (input.action === 'ocr') {
      if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
      if (restoreMainWindow) {
        const mainWin = this.deps.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) mainWin.show()
      }
      const res = await this.ocrImageDataUrl(input.dataUrl, { copyToClipboard: true })
      if (!res.ok) {
        this.deps.onNotify?.('截图提取文字失败', res.error || '未能识别截图中的文字')
      } else if (!res.text.trim()) {
        this.deps.onNotify?.('未识别到文字', '请框选更清晰的文字区域后重试')
      } else {
        const firstLine = res.text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? ''
        const preview = firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine
        this.deps.onNotify?.(`已提取并复制 ${res.text.length} 字`, preview || '文字已复制到剪贴板')
      }
      return { ok: res.ok, action: 'ocr', error: res.error }
    }

    if (restoreWidget) this.deps.restoreWidgetAfterCapture?.()
    return { ok: false, action: input.action }
  }

  async copyTextToClipboard(text: string): Promise<boolean> {
    if (this.deps.copyTextToClipboard) {
      return this.deps.copyTextToClipboard(text)
    }
    return writeSystemClipboardText(text)
  }

  async ocrImageDataUrl(
    dataUrl: string,
    options?: { language?: 'auto' | 'zh' | 'en'; copyToClipboard?: boolean }
  ): Promise<{ ok: boolean; text: string; table: string; error?: string }> {
    const rawBuf = this.resolveImageBuffer(dataUrl)
    if (!rawBuf || rawBuf.length === 0) {
      return { ok: false, text: '', table: '', error: '截图数据已失效或不可读' }
    }
    if (!this.deps.onRecognizeImage) {
      return { ok: false, text: '', table: '', error: '当前环境暂不支持离线 OCR' }
    }
    const safeUrl = dataUrl.startsWith('data:image/')
      ? dataUrl
      : `data:image/png;base64,${rawBuf.toString('base64')}`
    try {
      const recognized = await this.deps.onRecognizeImage(safeUrl, options?.language ?? 'auto')
      const text = (recognized.text || '').trim()
      const table = (recognized.table || '').trim()
      if (options?.copyToClipboard && text) {
        await this.copyTextToClipboard(text)
      }
      return { ok: true, text, table }
    } catch (err) {
      return {
        ok: false,
        text: '',
        table: '',
        error: err instanceof Error ? err.message : '离线 OCR 识别失败'
      }
    }
  }

  async ocrPin(
    id: string,
    language: 'auto' | 'zh' | 'en' = 'auto'
  ): Promise<{ ok: boolean; text: string; table: string; error?: string }> {
    const entry = this.pins.get(id)
    if (!entry) {
      return { ok: false, text: '', table: '', error: '贴图已关闭' }
    }
    return this.ocrImageDataUrl(entry.dataUrl, { language, copyToClipboard: true })
  }

  openDataUrlInOcr(dataUrl: string): boolean {
    if (!this.deps.onOpenInOcrTool) return false
    const rawBuf = this.resolveImageBuffer(dataUrl)
    if (!rawBuf || rawBuf.length === 0) return false
    const safeUrl = dataUrl.startsWith('data:image/')
      ? dataUrl
      : `data:image/png;base64,${rawBuf.toString('base64')}`
    return this.deps.onOpenInOcrTool(safeUrl)
  }

  openPinInOcr(id: string): boolean {
    const entry = this.pins.get(id)
    if (!entry) return false
    return this.openDataUrlInOcr(entry.dataUrl)
  }

  async captureFromClipboard(): Promise<ScreenshotCaptureResult> {
    try {
      const readRes = await readSystemClipboardImage()
      if (readRes.status !== 'image') {
        return { error: '剪贴板中暂无图片（可先复制任意截图或图片）' }
      }
      const img = readRes.img
      if (img.isEmpty()) {
        return { error: '剪贴板图片格式不受支持' }
      }
      const png = img.toPNG()
      const size = img.getSize()
      const dataUrl = `data:image/png;base64,${png.toString('base64')}`
      const createdAt = Date.now()
      const id = `clip-${createdAt.toString(36)}-${++this.seq}`
      const pngScale = detectPngScaleFactor(png)
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const sf = pngScale > 1 ? pngScale : size.width > display.workArea.width ? display.scaleFactor || 1 : 1
      const logicalWidth = Math.max(1, Math.round(size.width / sf))
      const logicalHeight = Math.max(1, Math.round(size.height / sf))
      this.pushHistory({ id, dataUrl, width: logicalWidth, height: logicalHeight, createdAt })
      this.broadcastState()
      return {
        id,
        dataUrl,
        width: logicalWidth,
        height: logicalHeight,
        scaleFactor: 1,
        createdAt
      }
    } catch {
      return { error: '剪贴板中暂无图片（可先复制任意截图或图片）' }
    }
  }

  pinImage(input: {
    dataUrl: string
    width?: number
    height?: number
    updatePinId?: string
    skipHistory?: boolean
    exactPosition?: { x: number; y: number }
  }): PinnedScreenshotSummary | null {
    if (this.destroyed) {
      return null
    }
    const buf = this.resolveImageBuffer(input.dataUrl)
    const resolvedDataUrl = this.resolveImageDataUrl(input.dataUrl)
    if (!buf || !resolvedDataUrl) {
      return null
    }
    const img = nativeImage.createFromBuffer(buf)
    if (img.isEmpty()) {
      return null
    }

    const pixelSize = img.getSize()
    const cursor = screen.getCursorScreenPoint()
    const display = input.exactPosition
      ? screen.getDisplayMatching({
          x: Math.round(input.exactPosition.x),
          y: Math.round(input.exactPosition.y),
          width: Math.max(1, Math.round(input.width ?? 1)),
          height: Math.max(1, Math.round(input.height ?? 1))
        })
      : screen.getDisplayNearestPoint(cursor)
    const sf = display.scaleFactor || 1
    const logicalW = Math.max(
      MIN_PIN_EDGE,
      Math.round(input.width && input.width > 0 ? input.width : pixelSize.width / sf)
    )
    const logicalH = Math.max(
      MIN_PIN_EDGE,
      Math.round(input.height && input.height > 0 ? input.height : pixelSize.height / sf)
    )
    const thumb = makeThumbnailDataUrl(img)

    // Update existing pin in place when returning from annotation workbench
    if (input.updatePinId) {
      const existing = this.pins.get(input.updatePinId)
      if (existing && !existing.win.isDestroyed()) {
        const wasRotated = existing.rotation % 180 !== 0
        existing.dataUrl = resolvedDataUrl
        existing.thumbnailDataUrl = thumb
        existing.baseWidth = logicalW
        existing.baseHeight = logicalH
        existing.rotation = 0
        if (existing.collapsed) {
          this.togglePinCollapsed(existing.id)
        }
        if (wasRotated && !existing.win.isDestroyed()) {
          const cur = existing.win.getBounds()
          const targetW = Math.max(MIN_PIN_EDGE, Math.round(logicalW * existing.zoom))
          const targetH = Math.max(MIN_PIN_EDGE, Math.round(logicalH * existing.zoom))
          const pos = clampPinPositionToArea(cur.x, cur.y, targetW, targetH, screen.getDisplayMatching(cur).workArea)
          existing.win.setAspectRatio(targetW / Math.max(1, targetH))
          existing.win.setBounds({ x: pos.x, y: pos.y, width: targetW, height: targetH })
        }
        existing.win.show()
        existing.win.focus()
        this.broadcastState(existing.id)
        return this.summarizePin(existing)
      }
    }

    // Evict oldest pin if hitting safety cap
    if (this.pins.size >= MAX_ACTIVE_PINS) {
      const oldest = this.pins.values().next().value
      if (oldest) this.closePin(oldest.id)
    }

    const id = `pin-${Date.now().toString(36)}-${++this.seq}`
    const initialBounds = input.exactPosition
      ? computeExactPinBounds(logicalW, logicalH, input.exactPosition, display.bounds)
      : computeInitialPinBounds(logicalW, logicalH, cursor, display.workArea)
    const isMac = process.platform === 'darwin'

    const win = new BrowserWindow({
      x: initialBounds.x,
      y: initialBounds.y,
      width: initialBounds.width,
      height: initialBounds.height,
      minWidth: MIN_PIN_EDGE,
      minHeight: MIN_PIN_EDGE,
      show: false,
      frame: false,
      resizable: true,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // Keep transparent: true on resizable frameless pins (avoids Windows DWM thickFrame white border)
      // while disabling hasShadow to eliminate per-frame NSWindow/DWM shadow ghosting & drag stutter.
      hasShadow: false,
      alwaysOnTop: true,
      acceptFirstMouse: true,
      transparent: true,
      backgroundColor: '#00000000',
      ...(isMac
        ? { type: 'panel', roundedCorners: true, hiddenInMissionControl: true }
        : {}),
      title: 'MarkVault 贴图',
      webPreferences: {
        preload: this.deps.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        zoomFactor: 1.0,
        backgroundThrottling: false
      }
    })

    if (isMac) {
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    } else {
      win.setMenu(null)
      win.setAlwaysOnTop(true, 'floating')
    }
    win.setAspectRatio(initialBounds.width / Math.max(1, initialBounds.height))

    const entry: ManagedPin = {
      id,
      win,
      dataUrl: resolvedDataUrl,
      thumbnailDataUrl: thumb,
      baseWidth: initialBounds.width,
      baseHeight: initialBounds.height,
      zoom: 1,
      opacity: 1,
      rotation: 0,
      collapsed: false,
      expandedBounds: null,
      clickThrough: false,
      visible: true,
      createdAt: Date.now(),
      readyToShow: false,
      painted: false,
      revealed: false,
      revealFallbackTimer: null
    }
    this.pins.set(id, entry)
    if (!input.skipHistory && !input.dataUrl.startsWith(HISTORY_PROTOCOL_PREFIX)) {
      this.pushHistory({
        id: `hist-${id}`,
        dataUrl: resolvedDataUrl,
        thumbnailDataUrl: thumb,
        width: logicalW,
        height: logicalH,
        createdAt: entry.createdAt
      })
    }

    const markPinReadyToShow = () => {
      if (win.isDestroyed()) return
      entry.readyToShow = true
      if (entry.painted) {
        this.revealPinIfReady(entry)
      } else if (!entry.revealFallbackTimer) {
        entry.revealFallbackTimer = setTimeout(() => {
          entry.revealFallbackTimer = null
          this.revealPinIfReady(entry, true)
        }, 500)
      }
    }
    win.once('ready-to-show', markPinReadyToShow)
    // On Windows, hidden transparent pins may suppress `ready-to-show` until shown.
    win.webContents?.once?.('did-finish-load', () => {
      if (entry.readyToShow || entry.revealed || win.isDestroyed()) return
      setTimeout(markPinReadyToShow, 30)
    })

    win.on('resized', () => {
      if (win.isDestroyed() || entry.collapsed) return
      const b = win.getBounds()
      const refW = entry.rotation % 180 === 0 ? entry.baseWidth : entry.baseHeight
      entry.zoom = Math.round((b.width / Math.max(1, refW)) * 100) / 100
      this.notifyPinMetaChanged(entry)
    })

    win.on('closed', () => {
      if (entry.revealFallbackTimer) {
        clearTimeout(entry.revealFallbackTimer)
        entry.revealFallbackTimer = null
      }
      // Only broadcast when this pin was closed externally (closePin / closeAllPins already deleted it)
      if (this.pins.delete(id)) {
        this.broadcastState()
      }
    })

    win.webContents.on('did-fail-load', () => {
      this.closePin(id)
    })
    win.webContents.on('render-process-gone', () => {
      this.closePin(id)
    })

    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.on('will-frame-navigate', (event) => event.preventDefault())
    win.webContents.on('will-redirect', (event) => event.preventDefault())
    win.webContents.setWindowOpenHandler(({ url }) => {
      const scheme = URL.parse(url)?.protocol
      if (scheme === 'https:' || scheme === 'http:') {
        void shell.openExternal(url).catch(() => undefined)
      }
      return { action: 'deny' }
    })

    const enforcePinZoom100 = () => this.lockOverlayZoomTo100(win)
    win.webContents.on('dom-ready', enforcePinZoom100)
    win.webContents.on('did-finish-load', enforcePinZoom100)
    win.webContents.on('zoom-changed', enforcePinZoom100)

    const baseUrl = this.deps.getRendererEntryUrl().split('#', 1)[0]
    const urlObj = new URL(baseUrl)
    urlObj.searchParams.set('mv_win', 'pin')
    const params = new URLSearchParams({
      id,
      theme: this.deps.getTheme?.() ?? 'system'
    })
    urlObj.hash = `pin?${params.toString()}`
    void win.loadURL(urlObj.href).catch(() => undefined)

    this.broadcastState()
    return this.summarizePin(entry)
  }

  private getAuthoritativePinSize(entry: ManagedPin): { width: number; height: number } {
    if (entry.collapsed) {
      return { width: COLLAPSED_PIN_SIZE, height: COLLAPSED_PIN_SIZE }
    }
    const refW = entry.rotation % 180 === 0 ? entry.baseWidth : entry.baseHeight
    const refH = entry.rotation % 180 === 0 ? entry.baseHeight : entry.baseWidth
    return {
      width: Math.max(40, Math.round(refW * entry.zoom)),
      height: Math.max(40, Math.round(refH * entry.zoom))
    }
  }

  movePinWindow(id: string, x: number, y: number): void {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return
    const b = entry.win.getBounds()
    const { width, height } = this.getAuthoritativePinSize(entry)
    const display = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) })
    const pos = clampPinPositionToArea(x, y, width, height, display.workArea)
    if (pos.x === b.x && pos.y === b.y) return
    // Authoritative width/height + animate=false prevents cumulative Windows 125%/150% DPI size creep and AppKit drag lag
    entry.win.setBounds({ x: pos.x, y: pos.y, width, height }, false)
  }

  zoomPin(id: string, targetZoom: number): PinnedScreenshotSummary | null {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return null
    if (entry.collapsed) {
      this.togglePinCollapsed(id)
    }
    const current = entry.win.getBounds()
    const display = screen.getDisplayMatching(current)
    const refW = entry.rotation % 180 === 0 ? entry.baseWidth : entry.baseHeight
    const refH = entry.rotation % 180 === 0 ? entry.baseHeight : entry.baseWidth
    const next = computeZoomedPinBounds(current, refW, refH, targetZoom, display.workArea)
    entry.zoom = next.zoom
    entry.win.setBounds(next.bounds)
    this.notifyPinMetaChanged(entry)
    return this.summarizePin(entry)
  }

  setPinOpacity(id: string, opacity: number): PinnedScreenshotSummary | null {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return null
    const clamped = clampPinOpacity(opacity)
    entry.opacity = clamped
    entry.win.setOpacity(clamped)
    this.notifyPinMetaChanged(entry)
    return this.summarizePin(entry)
  }

  togglePinCollapsed(id: string): PinnedScreenshotSummary | null {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return null
    const current = entry.win.getBounds()
    const display = screen.getDisplayMatching(current)

    if (!entry.collapsed) {
      entry.expandedBounds = current
      entry.collapsed = true
      entry.win.setAspectRatio(1)
      entry.win.setMinimumSize(COLLAPSED_PIN_SIZE, COLLAPSED_PIN_SIZE)
      entry.win.setBounds(
        {
          x: current.x,
          y: current.y,
          width: COLLAPSED_PIN_SIZE,
          height: COLLAPSED_PIN_SIZE
        },
        false
      )
      entry.win.setResizable(false)
    } else {
      const target = entry.expandedBounds ?? {
        x: current.x,
        y: current.y,
        width: entry.baseWidth,
        height: entry.baseHeight
      }
      const pos = clampPinPositionToArea(current.x, current.y, target.width, target.height, display.workArea)
      entry.collapsed = false
      entry.expandedBounds = null
      entry.win.setMinimumSize(MIN_PIN_EDGE, MIN_PIN_EDGE)
      entry.win.setResizable(true)
      entry.win.setAspectRatio(target.width / Math.max(1, target.height))
      entry.win.setBounds({
        x: pos.x,
        y: pos.y,
        width: target.width,
        height: target.height
      })
    }
    this.broadcastState()
    return this.summarizePin(entry)
  }

  rotatePin(id: string): PinnedScreenshotSummary | null {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return null
    if (entry.collapsed) this.togglePinCollapsed(id)
    const nextRot = ((entry.rotation + 90) % 360) as 0 | 90 | 180 | 270
    entry.rotation = nextRot
    const current = entry.win.getBounds()
    const display = screen.getDisplayMatching(current)
    const rotated = computeRotatedPinBounds(current, display.workArea)
    entry.win.setAspectRatio(rotated.width / Math.max(1, rotated.height))
    entry.win.setBounds(rotated)
    this.broadcastState()
    return this.summarizePin(entry)
  }

  setPinClickThrough(id: string, enabled: boolean): PinnedScreenshotSummary | null {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return null
    entry.clickThrough = enabled
    entry.win.setIgnoreMouseEvents(enabled, { forward: true })
    if (enabled) {
      if (entry.opacity > 0.85) {
        entry.preClickThroughOpacity = entry.opacity
        entry.opacity = 0.75
        entry.win.setOpacity(0.75)
      }
    } else if (typeof entry.preClickThroughOpacity === 'number') {
      entry.opacity = entry.preClickThroughOpacity
      entry.preClickThroughOpacity = undefined
      entry.win.setOpacity(entry.opacity)
    }
    this.broadcastState()
    return this.summarizePin(entry)
  }

  focusPin(id: string): boolean {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return false
    if (entry.clickThrough) {
      this.setPinClickThrough(id, false)
    }
    if (!entry.visible) {
      entry.visible = true
      entry.win.show()
    } else {
      entry.win.show()
    }
    entry.win.focus()
    this.broadcastState()
    return true
  }

  async copyPinToClipboard(id: string): Promise<boolean> {
    const entry = this.pins.get(id)
    if (!entry) return false
    return this.copyDataUrlToClipboard(entry.dataUrl)
  }

  async copyDataUrlToClipboard(dataUrl: string): Promise<boolean> {
    try {
      const rawBuf = this.resolveImageBuffer(dataUrl)
      if (!rawBuf || rawBuf.length === 0) {
        return false
      }
      // Fast path: already PNG bytes — skip redundant decode + PNG re-encode!
      const isPng =
        rawBuf.length >= 8 &&
        rawBuf[0] === 0x89 &&
        rawBuf[1] === 0x50 &&
        rawBuf[2] === 0x4e &&
        rawBuf[3] === 0x47
      let pngBuf: Buffer
      if (isPng) {
        pngBuf = rawBuf
      } else {
        const img = nativeImage.createFromBuffer(rawBuf)
        if (img.isEmpty()) {
          return false
        }
        pngBuf = img.toPNG()
      }
      const pngView = new Uint8Array(pngBuf.buffer as ArrayBuffer, pngBuf.byteOffset, pngBuf.byteLength)
      const ok = await writeSystemClipboardItems(() => [
        new ClipboardItem({ 'image/png': new Blob([pngView], { type: 'image/png' }) })
      ])
      if (!ok) {
        return false
      }
      if (this.deps.onCopiedImage) {
        const notifyUrl = dataUrl.startsWith('data:image/')
          ? dataUrl
          : `data:image/png;base64,${pngBuf.toString('base64')}`
        this.deps.onCopiedImage(notifyUrl)
      }
      return true
    } catch {
      return false
    }
  }

  async saveDataUrlAsPng(dataUrl: string, parentWin?: BrowserWindow | null): Promise<{ filePath: string } | null> {
    const rawBuf = this.resolveImageBuffer(dataUrl)
    if (!rawBuf) {
      return null
    }
    const stamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19)
    const mainWin = this.deps.getMainWindow()
    const owner =
      parentWin && !parentWin.isDestroyed() && parentWin.isVisible()
        ? parentWin
        : mainWin && !mainWin.isDestroyed() && mainWin.isVisible()
          ? mainWin
          : undefined
    const opts: Electron.SaveDialogOptions = {
      title: '保存截图',
      defaultPath: `MarkVault-截图-${stamp}.png`,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    }
    const res = owner
      ? await dialog.showSaveDialog(owner, opts)
      : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) {
      return null
    }
    try {
      await fs.promises.writeFile(res.filePath, rawBuf)
    } catch {
      return null
    }
    return { filePath: res.filePath }
  }

  async savePinAsPng(id: string): Promise<{ filePath: string } | null> {
    const entry = this.pins.get(id)
    if (!entry) return null
    return this.saveDataUrlAsPng(entry.dataUrl, entry.win)
  }

  async insertDataUrlToActiveNote(
    dataUrl: string,
    requestId?: string
  ): Promise<{ ok: boolean; status?: string; relPath?: string; error?: string }> {
    const buf = this.resolveImageBuffer(dataUrl)
    if (!buf || buf.length === 0) {
      return { ok: false, error: '截图数据已失效或不可读' }
    }
    const fileName = `screenshot-${Date.now()}.png`
    if (this.deps.insertAttachmentPngToMain) {
      return this.deps.insertAttachmentPngToMain(buf, fileName, requestId)
    }
    if (!this.deps.saveAttachmentPng || !this.deps.onInsertMarkdownToMain) {
      return { ok: false, error: '请先打开笔记仓库' }
    }
    const saved = await this.deps.saveAttachmentPng(buf, fileName)
    if (!saved) return { ok: false, error: '请先打开笔记仓库' }
    this.deps.onInsertMarkdownToMain(`\n![截图](${saved.relPath})\n`)
    return { ok: true, relPath: saved.relPath }
  }

  async insertPinToActiveNote(id: string): Promise<boolean> {
    const entry = this.pins.get(id)
    if (!entry) return false
    const buf = this.resolveImageBuffer(entry.dataUrl)
    if (!buf || buf.length === 0) return false
    const fileName = `screenshot-${Date.now()}.png`
    if (this.deps.insertAttachmentPngToMain) {
      const res = await this.deps.insertAttachmentPngToMain(buf, fileName)
      if (!res.ok && res.error) {
        this.deps.onNotify?.('无法插入贴图到笔记', res.error)
      }
      return res.ok
    }
    if (!this.deps.saveAttachmentPng || !this.deps.onInsertMarkdownToMain) return false
    const saved = await this.deps.saveAttachmentPng(buf, fileName)
    if (!saved) return false
    this.deps.onInsertMarkdownToMain(`\n![截图](${saved.relPath})\n`)
    return true
  }

  editPinInWorkbench(id: string): boolean {
    const entry = this.pins.get(id)
    if (!entry || !this.deps.onEditInWorkbench) return false
    this.deps.onEditInWorkbench({
      pinId: entry.id,
      dataUrl: entry.dataUrl,
      width: entry.baseWidth,
      height: entry.baseHeight
    })
    return true
  }

  showPinContextMenu(id: string): void {
    const entry = this.pins.get(id)
    if (!entry || entry.win.isDestroyed()) return
    const opacityItems = [1, 0.85, 0.7, 0.5, 0.3].map((val) => ({
      label: `${Math.round(val * 100)}%`,
      type: 'radio' as const,
      checked: Math.abs(entry.opacity - val) < 0.05,
      click: () => this.setPinOpacity(id, val)
    }))
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: '复制图片',
        accelerator: 'CmdOrCtrl+C',
        click: () => void this.copyPinToClipboard(id)
      },
      ...(this.deps.saveAttachmentPng && (!this.deps.hasActiveVault || this.deps.hasActiveVault())
        ? [
            {
              label: '插入当前笔记',
              click: () => void this.insertPinToActiveNote(id)
            }
          ]
        : []),
      {
        label: '提取文字 (OCR)',
        accelerator: 'O',
        click: () => {
          if (!entry.win.isDestroyed()) {
            entry.win.webContents.send('pin:trigger-ocr', id)
          }
        }
      },
      {
        label: '在 OCR 工具中细调…',
        click: () => this.openPinInOcr(id)
      },
      {
        label: '在工作台标注编辑…',
        click: () => this.editPinInWorkbench(id)
      },
      { type: 'separator' },
      {
        label: `还原 100%（当前 ${Math.round(entry.zoom * 100)}%）`,
        click: () => this.zoomPin(id, 1)
      },
      {
        label: '放大 (+15%)',
        click: () => this.zoomPin(id, entry.zoom + 0.15)
      },
      {
        label: '缩小 (-15%)',
        click: () => this.zoomPin(id, entry.zoom - 0.15)
      },
      {
        label: '顺时针旋转 90°',
        click: () => this.rotatePin(id)
      },
      {
        label: '透明度',
        submenu: opacityItems
      },
      {
        label: entry.collapsed ? '展开贴图' : '折叠为缩略图',
        click: () => this.togglePinCollapsed(id)
      },
      {
        label: entry.clickThrough ? '取消鼠标穿透' : '开启鼠标穿透（不拦截点击）',
        click: () => this.setPinClickThrough(id, !entry.clickThrough)
      },
      { type: 'separator' },
      {
        label: '保存为 PNG…',
        accelerator: 'CmdOrCtrl+S',
        click: () => void this.savePinAsPng(id)
      },
      {
        label: '关闭此贴图',
        accelerator: 'Escape',
        click: () => this.closePin(id)
      },
      ...(this.pins.size > 1
        ? [
            {
              label: `关闭全部贴图（${this.pins.size}）`,
              click: () => this.closeAllPins()
            }
          ]
        : [])
    ]
    const menu = Menu.buildFromTemplate(template)
    menu.popup({ window: entry.win })
  }

  private revealPinIfReady(entry: ManagedPin, force = false): void {
    if (entry.revealed || entry.win.isDestroyed()) return
    if (!force && (!entry.readyToShow || !entry.painted)) return
    entry.revealed = true
    if (entry.revealFallbackTimer) {
      clearTimeout(entry.revealFallbackTimer)
      entry.revealFallbackTimer = null
    }
    entry.win.showInactive()
  }

  markPinReady(id: string): void {
    const entry = this.pins.get(id)
    if (!entry) return
    entry.painted = true
    if (!entry.readyToShow && !entry.revealFallbackTimer) {
      entry.revealFallbackTimer = setTimeout(() => {
        entry.revealFallbackTimer = null
        this.revealPinIfReady(entry, true)
      }, 250)
    }
    this.revealPinIfReady(entry)
  }

  closePin(id: string): boolean {
    const entry = this.pins.get(id)
    if (!entry) return false
    if (entry.revealFallbackTimer) {
      clearTimeout(entry.revealFallbackTimer)
      entry.revealFallbackTimer = null
    }
    this.pins.delete(id)
    if (!entry.win.isDestroyed()) {
      entry.win.destroy()
    }
    this.broadcastState()
    return true
  }

  closeAllPins(): number {
    const entries = Array.from(this.pins.values())
    this.pins.clear()
    for (const entry of entries) {
      if (entry.revealFallbackTimer) {
        clearTimeout(entry.revealFallbackTimer)
        entry.revealFallbackTimer = null
      }
      if (!entry.win.isDestroyed()) {
        entry.win.destroy()
      }
    }
    this.broadcastState()
    return entries.length
  }

  toggleAllPinsVisible(): boolean {
    const active = Array.from(this.pins.values()).filter((e) => !e.win.isDestroyed())
    if (active.length === 0) return false
    const anyVisible = active.some((e) => e.visible)
    for (const entry of active) {
      entry.visible = !anyVisible
      if (entry.visible) entry.win.showInactive()
      else entry.win.hide()
    }
    this.broadcastState()
    return !anyVisible
  }

  repositionAllPinsOnDisplayChange(): void {
    for (const entry of this.pins.values()) {
      if (entry.win.isDestroyed()) continue
      const b = entry.win.getBounds()
      const { width, height } = this.getAuthoritativePinSize(entry)
      const display = screen.getDisplayMatching(b)
      const pos = clampPinPositionToArea(b.x, b.y, width, height, display.workArea)
      entry.win.setBounds({ x: pos.x, y: pos.y, width, height })
    }
  }

  destroy(): void {
    this.destroyed = true
    this.unregisterShortcuts()
    this.cancelInteractiveCapture()
    this.destroyWarmCaptureWindow()
    this.closeAllPins()
    this.cleanupAllHistoryBlobFiles()
  }
}
