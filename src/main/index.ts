/**
 * Electron 主进程入口：窗口生命周期、托盘、全局快捷键与 IPC 路由调度。
 * 作者：Mr. Tang
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import v8 from 'v8'
import vm from 'vm'
import { execFile } from 'child_process'
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  Tray
} from 'electron'
import { pathToFileURL } from 'url'
import type {
  AiChatMessage,
  AiConfigUpdate,
  AiStreamEvent,
  CloneVaultParams,
  ConflictResolution,
  FloatingAlertPayload,
  FocusTimerState,
  FocusTimerKind,
  GitAuthType,
  GitConfigUpdate,
  GlobalShortcutId,
  GlobalShortcutPrefix,
  GlobalShortcutsState,
  GlobalShortcutUpdatePatch,
  ImportProgress,
  ImportResult,
  MemoryPolicy,
  MemoryReleaseMode,
  MemoryReleaseTarget,
  Note,
  NoteLockStatus,
  NoteQueryFilter,
  NoteUpdatePatch,
  NotificationPreferences,
  PluginManifest,
  PublishTheme,
  ReminderCreateInput,
  ReminderItem,
  ReminderUpdatePatch,
  ThemeMode,
  WidgetState
} from '../shared/types'
import { focusSessionOutcome } from '../shared/focusSession'
import { ConfigStore, type SecretCryptoAdapter } from './core/configStore'
import { GlobalShortcutManager } from './core/globalShortcutManager'
import { MacEventTapBridge, resolveMacEventTapHelperPath } from './core/macEventTapBridge'
import { MemoryManager, type MemoryPolicyProfile } from './core/memoryManager'
import { PluginStore } from './plugins/pluginStore'
import { PluginScriptRunner } from './plugins/scriptRunner'
import { ScreenshotService } from './plugins/screenshotService'
import { VaultDatabase } from './core/database'
import { GitSyncService, cloneVaultFromGit, testRemoteGitConnection } from './core/gitSync'
import { ReminderScheduler } from './core/reminderScheduler'
import {
  fetchAiModels,
  isLocalOrLanHostname,
  streamAiChatCompletion,
  testAiConnection
} from './core/aiService'
import { createMarkVaultTrayIcon } from './core/trayIcon'
import { WriteGate } from './sync/writeGate'
import { mimeTypeFromExt, resolveVaultAssetPath, sanitizeFileName } from './core/pathUtils'

// Enable main-process-only manual GC hook for MemoryManager without exposing gc() to renderer contexts.
let mainProcessGc: (() => void) | null = null
try {
  v8.setFlagsFromString('--expose_gc')
  const fn = vm.runInNewContext('gc')
  if (typeof fn === 'function') {
    mainProcessGc = fn as () => void
  }
} catch {
  // ignore if V8 flag disallowed
}

// Cap Chromium HTTP disk cache to 50 MB and give V8 768 MB old-space headroom so heavy editing/scrolling avoids major GC pauses
app.commandLine.appendSwitch('disk-cache-size', String(50 * 1024 * 1024))
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=768')

// Lazy-load heavy multi-format converter (docx/xlsx/mammoth/jszip/unpdf/turndown) and HTML sanitizer
// (sanitize-html + postcss) on demand so Electron main process startup stays fast and lean (~10-15 MB saved).
let converterModulePromise: Promise<typeof import('./core/converter')> | null = null
function loadConverter(): Promise<typeof import('./core/converter')> {
  if (!converterModulePromise) {
    converterModulePromise = import('./core/converter')
  }
  return converterModulePromise
}

let noteHtmlModulePromise: Promise<typeof import('../shared/noteHtml')> | null = null
function loadNoteHtml(): Promise<typeof import('../shared/noteHtml')> {
  if (!noteHtmlModulePromise) {
    noteHtmlModulePromise = import('../shared/noteHtml')
  }
  return noteHtmlModulePromise
}

let publishHtmlModulePromise: Promise<typeof import('../shared/publishHtml')> | null = null
function loadPublishHtml(): Promise<typeof import('../shared/publishHtml')> {
  if (!publishHtmlModulePromise) {
    publishHtmlModulePromise = import('../shared/publishHtml')
  }
  return publishHtmlModulePromise
}

// Process-level resilience: never crash mid-write on unexpected transient errors
process.on('uncaughtException', (err) => {
  console.error('[MarkVault uncaughtException]', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[MarkVault unhandledRejection]', reason)
})

// Windows: ensure native Action Center notifications use MarkVault identity & single-instance lock restores tray window
if (process.platform === 'win32') {
  app.setAppUserModelId('com.markvault.app')
}
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

// Register custom asset & zero-copy capture frame protocols before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vault-asset',
    privileges: {
      standard: true,
      secure: true
    }
  },
  {
    scheme: 'capture-frame',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let widgetWindow: BrowserWindow | null = null
let widgetReadyToShow = false
let widgetContentPainted = false
let widgetRevealed = false
let widgetRevealFallbackTimer: ReturnType<typeof setTimeout> | null = null
let alertWindow: BrowserWindow | null = null
let alertReadyToShow = false
let alertContentPainted = false
let alertRevealed = false
let alertRevealFallbackTimer: ReturnType<typeof setTimeout> | null = null
let appTray: Tray | null = null
let rendererEntryUrl = ''
let configStore: ConfigStore
let pluginStore: PluginStore
const pluginScriptRunner = new PluginScriptRunner()
let screenshotService: ScreenshotService | null = null
let globalShortcutManager: GlobalShortcutManager | null = null
let memoryManager: MemoryManager | null = null
let activeDb: VaultDatabase | null = null
let activeSync: GitSyncService | null = null
let activeReminderScheduler: ReminderScheduler | null = null
let activeWriteGate: WriteGate = new WriteGate()
let lockSessionUnlocked = false
let startupSyncTimer: ReturnType<typeof setTimeout> | null = null
let startupBackupTimer: ReturnType<typeof setTimeout> | null = null
let widgetSaveBoundsTimer: ReturnType<typeof setTimeout> | null = null
let widgetTransitionTimer: ReturnType<typeof setTimeout> | null = null
let widgetCompact = false
let widgetAnchoredToTray = false
let widgetTransitioning = false
let widgetRequestedVisible = false
let widgetIdleTimer: ReturnType<typeof setTimeout> | null = null
let widgetShortcutOk = false
let trayReminderCounts = { pendingCount: 0, dueCount: 0, completedTodayCount: 0 }
let trayFocusBadgeText = ''
let floatingAlertQueue: FloatingAlertPayload[] = []
let focusState: FocusTimerState = {
  kind: 'focus',
  running: false,
  presetMinutes: 25,
  remainingSeconds: 25 * 60,
  endAt: null,
  label: '',
  logToDaily: true
}
let focusCompleteTimer: ReturnType<typeof setTimeout> | null = null
let focusTrayTickTimer: ReturnType<typeof setInterval> | null = null
let trayClickTimer: ReturnType<typeof setTimeout> | null = null
let onlineWatcherTimer: ReturnType<typeof setInterval> | null = null
let lastOnlineState = true
let isQuitting = false
const pendingFlushResolvers = new Map<string, () => void>()
const activeAiStreams = new Map<string, AbortController>()

interface StandalonePluginWindowEntry {
  pluginId: string
  label: string
  win: BrowserWindow
  pinned: boolean
  openedFromBackground: boolean
  lastFocusedAt: number
  pendingEditPayload: { pinId?: string; dataUrl: string; width: number; height: number } | null
  spaceRestoreTimer: ReturnType<typeof setTimeout> | null
  readyToShow: boolean
  contentPainted: boolean
  revealed: boolean
  revealFallbackTimer: ReturnType<typeof setTimeout> | null
}

const MAX_STANDALONE_PLUGIN_WINDOWS = 3
const standalonePluginWindows = new Map<string, StandalonePluginWindowEntry>()
let standalonePluginTransitioning = false
let standalonePluginTransitionTimer: ReturnType<typeof setTimeout> | null = null

function runDbWrite<T>(fn: () => Promise<T> | T): Promise<T> {
  return activeWriteGate.runWrite(fn)
}

function requestRendererFlush(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve()
  const requestId = `flush-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      pendingFlushResolvers.delete(requestId)
      resolve()
    }, 1500)
    pendingFlushResolvers.set(requestId, () => {
      clearTimeout(timer)
      pendingFlushResolvers.delete(requestId)
      resolve()
    })
    sendToRenderer('sync:flush-request', requestId)
  })
}

function createOsCryptoAdapter(): SecretCryptoAdapter {
  return {
    isAvailable: () => {
      try {
        return safeStorage.isEncryptionAvailable() &&
          (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
      } catch {
        return false
      }
    },
    encrypt: (plainText: string) => safeStorage.encryptString(plainText).toString('base64'),
    decrypt: (cipherBase64: string) =>
      safeStorage.decryptString(Buffer.from(cipherBase64, 'base64'))
  }
}

function sendToRenderer(channel: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function sendToAllWindows(channel: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send(channel, payload)
  }
  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.webContents.send(channel, payload)
  }
  for (const entry of standalonePluginWindows.values()) {
    if (!entry.win.isDestroyed()) {
      entry.win.webContents.send(channel, payload)
    }
  }
}

function getRendererEntryBaseUrl(): string {
  if (rendererEntryUrl) return rendererEntryUrl.split('#', 1)[0]
  const devUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  return new URL(devUrl || pathToFileURL(path.join(__dirname, '../renderer/index.html'))).href.split(
    '#',
    1
  )[0]
}

function isAllowedWebToolSubframe(
  event: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>
): boolean {
  if (event.isMainFrame) return false
  try {
    const parsed = new URL(event.url)
    if (parsed.origin === 'null') return false
    const allowed = pluginStore?.getAllowedWebToolOrigins()
    return Boolean(allowed && allowed.has(parsed.origin))
  } catch {
    return false
  }
}

function beginStandalonePluginTransitionGuard(): void {
  standalonePluginTransitioning = true
  if (standalonePluginTransitionTimer) clearTimeout(standalonePluginTransitionTimer)
  standalonePluginTransitionTimer = setTimeout(() => {
    standalonePluginTransitionTimer = null
    standalonePluginTransitioning = false
  }, 500)
}

function normalizeStandalonePluginId(rawId: string): string {
  const trimmed = String(rawId || '').trim()
  if (!trimmed || trimmed === 'center' || trimmed === 'plugin-center' || trimmed === '__plugin-center__') {
    return '__plugin-center__'
  }
  return trimmed
}

function resolveStandalonePluginLabel(pluginId: string): string {
  if (pluginId === '__plugin-center__') return '插件中心'
  if (pluginId === 'builtin.screenshot-pin:manager') return '截图与贴图管理'
  const found = pluginStore?.listPlugins().find((p) => p.manifest.id === pluginId)
  return found?.manifest.name || pluginId
}

function findStandalonePluginEntryBySender(
  sender: Electron.WebContents
): StandalonePluginWindowEntry | null {
  for (const entry of standalonePluginWindows.values()) {
    if (!entry.win.isDestroyed() && entry.win.webContents === sender) {
      return entry
    }
  }
  return null
}

function isStandalonePluginWebContents(
  sender: Electron.WebContents,
  frame?: Electron.WebFrameMain | null
): boolean {
  for (const entry of standalonePluginWindows.values()) {
    if (!entry.win.isDestroyed() && entry.win.webContents === sender) {
      return !frame || frame === entry.win.webContents.mainFrame
    }
  }
  return false
}

function showStandalonePluginWindowOnActiveSpace(
  entry: StandalonePluginWindowEntry,
  recenterIfOtherDisplay: boolean
): void {
  if (entry.win.isDestroyed()) return
  beginStandalonePluginTransitionGuard()

  if (recenterIfOtherDisplay) {
    const cursor = screen.getCursorScreenPoint()
    const targetDisplay = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay()
    const currentBounds = entry.win.getBounds()
    const currentDisplay = screen.getDisplayMatching(currentBounds)
    if (currentDisplay.id !== targetDisplay.id) {
      const wa = targetDisplay.workArea
      const nextW = Math.min(currentBounds.width, Math.max(620, wa.width - 48))
      const nextH = Math.min(currentBounds.height, Math.max(420, wa.height - 48))
      const nextX = Math.round(wa.x + (wa.width - nextW) / 2)
      const nextY = Math.round(wa.y + (wa.height - nextH) / 2)
      entry.win.setBounds({ x: nextX, y: nextY, width: nextW, height: nextH }, false)
    }
  }

  if (process.platform === 'darwin') {
    // If MarkVault was hidden (Cmd+H / app.hide), hide mainWindow before unhiding NSApp
    // so mainWindow NEVER pops back up when launching an independent plugin window.
    if (app.isHidden()) {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        mainWindow.hide()
      }
      app.show()
    }
    entry.win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
    entry.win.setAlwaysOnTop(true, 'floating')
  }

  if (entry.win.isMinimized()) {
    entry.win.restore()
  }
  entry.win.show()
  entry.win.moveTop()
  entry.win.focus()

  if (process.platform === 'darwin') {
    app.focus({ steal: true })
    entry.win.focus()
    if (entry.spaceRestoreTimer) clearTimeout(entry.spaceRestoreTimer)
    entry.spaceRestoreTimer = setTimeout(() => {
      entry.spaceRestoreTimer = null
      if (entry.win.isDestroyed()) return
      if (!entry.pinned) {
        entry.win.setAlwaysOnTop(false)
        entry.win.setVisibleOnAllWorkspaces(false)
      }
    }, 160)
  }

  entry.lastFocusedAt = Date.now()
}

function revealStandalonePluginWindowIfReady(entry: StandalonePluginWindowEntry, force = false): void {
  if (entry.revealed || entry.win.isDestroyed()) return
  if (!force && (!entry.readyToShow || !entry.contentPainted)) return
  entry.revealed = true
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  showStandalonePluginWindowOnActiveSpace(entry, false)
  if (entry.pendingEditPayload) {
    const payload = entry.pendingEditPayload
    entry.pendingEditPayload = null
    setTimeout(() => {
      if (!entry.win.isDestroyed()) {
        entry.win.webContents.send('screenshot:edit-in-workbench', payload)
      }
    }, 60)
  }
}

function destroyStandalonePluginWindow(entry: StandalonePluginWindowEntry): void {
  if (entry.spaceRestoreTimer) {
    clearTimeout(entry.spaceRestoreTimer)
    entry.spaceRestoreTimer = null
  }
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  for (const [key, val] of Array.from(standalonePluginWindows.entries())) {
    if (val === entry) standalonePluginWindows.delete(key)
  }
  const win = entry.win
  if (win.isDestroyed()) return

  const wcId = win.webContents.id
  screenshotService?.clearSubscribersForWebContents(wcId)

  const shouldHideAppOnMac =
    process.platform === 'darwin' &&
    !isQuitting &&
    !BrowserWindow.getAllWindows().some(
      (w) => w !== win && w !== mainWindow && !w.isDestroyed() && w.isVisible() && !w.isMinimized()
    ) &&
    (!mainWindow ||
      mainWindow.isDestroyed() ||
      !mainWindow.isVisible() ||
      mainWindow.isMinimized() ||
      entry.openedFromBackground)

  win.destroy()
  if (shouldHideAppOnMac) {
    beginStandalonePluginTransitionGuard()
    app.hide()
  }
}

function closeAllStandalonePluginWindows(): void {
  if (standalonePluginTransitionTimer) {
    clearTimeout(standalonePluginTransitionTimer)
    standalonePluginTransitionTimer = null
  }
  standalonePluginTransitioning = false
  for (const entry of Array.from(standalonePluginWindows.values())) {
    if (entry.spaceRestoreTimer) {
      clearTimeout(entry.spaceRestoreTimer)
      entry.spaceRestoreTimer = null
    }
    if (!entry.win.isDestroyed()) {
      screenshotService?.clearSubscribersForWebContents(entry.win.webContents.id)
      entry.win.destroy()
    }
  }
  standalonePluginWindows.clear()
}

function attachStandalonePluginInputShortcuts(entry: StandalonePluginWindowEntry): void {
  const isMac = process.platform === 'darwin'
  entry.win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return
    const mod = isMac ? input.meta && !input.control : input.control && !input.meta
    if (!mod || input.alt) return
    if (!input.shift && input.code === 'KeyW') {
      event.preventDefault()
      destroyStandalonePluginWindow(entry)
      return
    }
    if (input.shift && !globalShortcutManager?.isPaused()) {
      let nextId: string | null = null
      if (input.code === 'KeyP') nextId = '__plugin-center__'
      else if (input.code === 'KeyJ') nextId = 'builtin.json-workbench'
      else if (input.code === 'KeyE') nextId = 'builtin.sql-escape'
      else if (input.code === 'KeyU') nextId = 'builtin.dev-toolbox'
      if (nextId) {
        event.preventDefault()
        if (!entry.win.isDestroyed()) {
          entry.win.webContents.send('plugin-window:switch', nextId)
        }
      }
    }
  })
}

function openStandalonePluginWindow(
  rawPluginId: string,
  options?: { editPayload?: { pinId?: string; dataUrl: string; width: number; height: number } }
): boolean {
  if (rawPluginId === 'builtin.screenshot-pin' && !options?.editPayload) {
    void screenshotService?.triggerGlobalCapture()
    return true
  }

  const pluginId = normalizeStandalonePluginId(rawPluginId)
  const mainCurrentlyFocused = Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()
  )
  const openedFromBackground = !mainCurrentlyFocused

  const existing = standalonePluginWindows.get(pluginId)
  if (existing && !existing.win.isDestroyed()) {
    existing.openedFromBackground = openedFromBackground
    if (existing.revealed) {
      showStandalonePluginWindowOnActiveSpace(existing, true)
    }
    if (options?.editPayload) {
      if (existing.win.webContents.isLoading() || !existing.revealed) {
        existing.pendingEditPayload = options.editPayload
      } else {
        existing.win.webContents.send('screenshot:edit-in-workbench', options.editPayload)
      }
    }
    return true
  }

  // Enforce strict memory cap: at most MAX_STANDALONE_PLUGIN_WINDOWS live at once
  while (standalonePluginWindows.size >= MAX_STANDALONE_PLUGIN_WINDOWS) {
    const candidates = Array.from(standalonePluginWindows.values()).sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? 1 : -1
      return a.lastFocusedAt - b.lastFocusedAt
    })
    const victim = candidates[0]
    if (!victim) break
    destroyStandalonePluginWindow(victim)
  }

  const label = resolveStandalonePluginLabel(pluginId)
  const configuredTheme = configStore.getAppConfig().theme
  const isDark =
    configuredTheme === 'dark' ||
    (configuredTheme === 'system' && nativeTheme.shouldUseDarkColors)
  const isMac = process.platform === 'darwin'
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay()
  const wa = display.workArea

  const pluginMeta = pluginStore?.listPlugins().find((p) => p.manifest.id === pluginId)
  const preferredW =
    pluginId === 'builtin.sql-escape' ||
    pluginId === 'builtin.dev-toolbox' ||
    pluginMeta?.manifest.kind === 'transform'
      ? 980
      : 1060
  const preferredH =
    pluginId === 'builtin.sql-escape' ||
    pluginId === 'builtin.dev-toolbox' ||
    pluginMeta?.manifest.kind === 'transform'
      ? 660
      : 720
  const width = Math.min(preferredW, Math.max(620, wa.width - 48))
  const height = Math.min(preferredH, Math.max(420, wa.height - 48))
  const x = Math.round(wa.x + (wa.width - width) / 2)
  const y = Math.round(wa.y + (wa.height - height) / 2)

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 620,
    minHeight: 420,
    show: false,
    frame: false,
    resizable: true,
    minimizable: true,
    maximizable: true,
    hasShadow: true,
    acceptFirstMouse: true,
    title: `${label} — MarkVault`,
    backgroundColor: isDark ? '#152536' : '#fcfdff',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  if (!isMac) {
    win.setMenu(null)
  }

  const entry: StandalonePluginWindowEntry = {
    pluginId,
    label,
    win,
    pinned: false,
    openedFromBackground,
    lastFocusedAt: Date.now(),
    pendingEditPayload: options?.editPayload ?? null,
    spaceRestoreTimer: null,
    readyToShow: false,
    contentPainted: false,
    revealed: false,
    revealFallbackTimer: null
  }
  standalonePluginWindows.set(pluginId, entry)

  const wcId = win.webContents.id
  win.on('focus', () => {
    entry.lastFocusedAt = Date.now()
  })
  win.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    destroyStandalonePluginWindow(entry)
  })
  win.on('closed', () => {
    if (entry.spaceRestoreTimer) {
      clearTimeout(entry.spaceRestoreTimer)
      entry.spaceRestoreTimer = null
    }
    if (entry.revealFallbackTimer) {
      clearTimeout(entry.revealFallbackTimer)
      entry.revealFallbackTimer = null
    }
    for (const [key, val] of Array.from(standalonePluginWindows.entries())) {
      if (val === entry) standalonePluginWindows.delete(key)
    }
    screenshotService?.clearSubscribersForWebContents(wcId)
  })
  win.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame) {
      screenshotService?.clearSubscribersForWebContents(wcId)
    }
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDesc) => {
    console.error('[StandalonePluginWindow] failed to load:', errorCode, errorDesc)
    if (!win.isDestroyed()) {
      revealStandalonePluginWindowIfReady(entry, true)
    }
  })
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return
    entry.readyToShow = true
    if (entry.contentPainted) {
      revealStandalonePluginWindowIfReady(entry)
    } else if (!entry.revealFallbackTimer) {
      // Wait for React Suspense + plugin view first painted frame (plugin-window:ready)
      // so the window frame never flashes empty before plugin content renders.
      entry.revealFallbackTimer = setTimeout(() => {
        entry.revealFallbackTimer = null
        revealStandalonePluginWindowIfReady(entry, true)
      }, 700)
    }
  })

  attachStandalonePluginInputShortcuts(entry)
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const base = getRendererEntryBaseUrl()
    if (targetUrl.startsWith(base)) return
    event.preventDefault()
    try {
      const { protocol } = new URL(targetUrl)
      if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') {
        void shell.openExternal(targetUrl).catch(() => undefined)
      }
    } catch {
      // ignore malformed URL
    }
  })
  win.webContents.on('will-frame-navigate', (event) => {
    if (!isAllowedWebToolSubframe(event)) {
      event.preventDefault()
    }
  })
  win.webContents.on('will-redirect', (event) => {
    if (!isAllowedWebToolSubframe(event)) {
      event.preventDefault()
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    const scheme = URL.parse(url)?.protocol
    if (scheme === 'https:' || scheme === 'http:' || scheme === 'mailto:') {
      void shell.openExternal(url).catch(() => undefined)
    }
    return { action: 'deny' }
  })

  const target = new URL(getRendererEntryBaseUrl())
  const params = new URLSearchParams({
    id: pluginId,
    theme: isDark ? 'dark' : 'light'
  })
  target.hash = `plugin?${params}`
  void win.loadURL(target.href)
  return true
}

function openPluginPreferActiveContext(pluginId: string): void {
  const mainFocused = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused())
  if (mainFocused) {
    sendMenuActionToMainWindow(
      pluginId === '__plugin-center__' ? 'open-plugin-center' : `open-plugin:${pluginId}`
    )
    return
  }
  openStandalonePluginWindow(pluginId)
}

function isWidgetFocused(): boolean {
  return Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isFocused())
}

function sendToWidget(action: string): boolean {
  if (!isWidgetFocused() || !widgetWindow || widgetWindow.isDestroyed()) return false
  widgetWindow.webContents.send('menu:action', action)
  return true
}

function ensureMainWindow(focus = true): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
  }
  if (focus && mainWindow && !mainWindow.isDestroyed()) {
    const alreadyFront =
      mainWindow.isVisible() &&
      !mainWindow.isMinimized() &&
      mainWindow.isFocused() &&
      !(process.platform === 'darwin' && app.isHidden())
    if (!alreadyFront) {
      if (process.platform === 'darwin') {
        if (app.isHidden()) app.show()
        app.focus({ steal: true })
      }
      if (mainWindow.isMinimized()) {
        mainWindow.restore()
      }
      mainWindow.show()
      mainWindow.moveTop()
      mainWindow.focus()
      if (process.platform === 'darwin') {
        app.focus({ steal: true })
      }
    }
  }
  return mainWindow!
}

function sendMenuActionToMainWindow(action: string): void {
  const wasHiddenOrMinimized =
    !mainWindow ||
    mainWindow.isDestroyed() ||
    mainWindow.isMinimized() ||
    !mainWindow.isVisible() ||
    (process.platform === 'darwin' && app.isHidden())
  const win = ensureMainWindow(true)
  if (!win || win.isDestroyed()) return
  const deliver = () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('menu:action', action)
    }
  }
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(deliver, 260)
    })
  } else if (wasHiddenOrMinimized) {
    // Wait briefly for macOS unminimize animation & compositor wakeup so modals paint cleanly
    setTimeout(deliver, 120)
  } else {
    deliver()
  }
}

function playGentleNotificationSound(): void {
  try {
    if (process.platform === 'darwin') {
      const soundPath = '/System/Library/Sounds/Glass.aiff'
      if (fs.existsSync(soundPath)) {
        execFile('/usr/bin/afplay', [soundPath], () => undefined)
        return
      }
    }
    shell.beep()
  } catch {
    // ignore audio fallback failures
  }
}

function showOsNotification(
  title: string,
  body: string,
  onClick?: () => void,
  silent = false
): void {
  if (!Notification.isSupported()) return
  try {
    const notif = new Notification({
      title,
      body,
      silent
    })
    if (onClick) {
      notif.on('click', () => {
        try {
          onClick()
        } catch {
          // ignore
        }
      })
    }
    notif.show()
  } catch (err) {
    console.error('[MarkVault Notification error]', err)
  }
}

function closeFloatingAlertWindow(): void {
  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.close()
  }
  alertWindow = null
}

function openOrUpdateFloatingAlertWindow(): void {
  if (floatingAlertQueue.length === 0) {
    closeFloatingAlertWindow()
    return
  }

  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.webContents.send('alerts:changed', floatingAlertQueue)
    if (!alertWindow.isVisible()) {
      alertWindow.showInactive()
    }
    return
  }

  const isMac = process.platform === 'darwin'
  const width = 368
  const height = 148
  const cursorDisplay =
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) || screen.getPrimaryDisplay()
  const wa = cursorDisplay.workArea
  const x = Math.round(wa.x + wa.width - width - 16)
  const y = Math.round(wa.y + 14)

  const configuredAlertTheme = configStore.getAppConfig().theme
  const alertDark =
    configuredAlertTheme === 'dark' ||
    (configuredAlertTheme === 'system' && nativeTheme.shouldUseDarkColors)
  alertReadyToShow = false
  alertContentPainted = false
  alertRevealed = false
  if (alertRevealFallbackTimer) {
    clearTimeout(alertRevealFallbackTimer)
    alertRevealFallbackTimer = null
  }

  alertWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: true,
    alwaysOnTop: true,
    title: 'MarkVault 提醒通知',
    backgroundColor: isMac ? '#00000000' : alertDark ? '#1b2e42' : '#ffffff',
    ...(isMac
      ? {
          vibrancy: 'under-window' as const,
          visualEffectState: 'active' as const,
          roundedCorners: true
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  if (!isMac) {
    alertWindow.setMenu(null)
  }
  alertWindow.setAlwaysOnTop(true, 'floating')
  if (isMac) {
    alertWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }

  const revealAlertIfReady = (force = false) => {
    if (alertRevealed || !alertWindow || alertWindow.isDestroyed()) return
    if (!force && (!alertReadyToShow || !alertContentPainted)) return
    alertRevealed = true
    if (alertRevealFallbackTimer) {
      clearTimeout(alertRevealFallbackTimer)
      alertRevealFallbackTimer = null
    }
    alertWindow.showInactive()
  }

  alertWindow.once('ready-to-show', () => {
    if (!alertWindow || alertWindow.isDestroyed()) return
    alertReadyToShow = true
    alertWindow.webContents.send('alerts:changed', floatingAlertQueue)
    if (alertContentPainted) {
      revealAlertIfReady()
    } else if (!alertRevealFallbackTimer) {
      alertRevealFallbackTimer = setTimeout(() => {
        alertRevealFallbackTimer = null
        revealAlertIfReady(true)
      }, 500)
    }
  })
  alertWindow.on('closed', () => {
    if (alertRevealFallbackTimer) {
      clearTimeout(alertRevealFallbackTimer)
      alertRevealFallbackTimer = null
    }
    alertReadyToShow = false
    alertContentPainted = false
    alertRevealed = false
    alertWindow = null
    floatingAlertQueue = []
  })

  alertWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  alertWindow.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  alertWindow.webContents.on('will-redirect', (event) => event.preventDefault())
  alertWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const baseEntry = rendererEntryUrl.split('#', 1)[0]
  void alertWindow.loadURL(`${baseEntry}#alert?theme=${alertDark ? 'dark' : 'light'}`)
}

function dismissFloatingAlert(alertId?: string): FloatingAlertPayload[] {
  if (!alertId) {
    floatingAlertQueue = []
  } else {
    floatingAlertQueue = floatingAlertQueue.filter((a) => a.id !== alertId)
  }
  if (floatingAlertQueue.length === 0) {
    closeFloatingAlertWindow()
  } else if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.webContents.send('alerts:changed', floatingAlertQueue)
  }
  return floatingAlertQueue
}

function deliverNotification(alert: FloatingAlertPayload, onOsClick?: () => void): void {
  const prefs = configStore.getNotificationPreferences()

  // Play at most ONE crisp gentle sound (avoid double-chime when both OS + floating popup are enabled)
  if (prefs.soundEnabled && prefs.floatingPopup) {
    playGentleNotificationSound()
  }

  // Channel 1: Apple macOS Notification Center / Windows Toast
  if (prefs.systemNotification) {
    const osSilent = prefs.floatingPopup ? true : !prefs.soundEnabled
    showOsNotification(alert.title, alert.body, onOsClick, osSilent)
  }

  // Channel 2: MarkVault Non-Focus-Stealing Floating Alert Card (works even if macOS DND or unsigned app hides OS banners)
  if (prefs.floatingPopup) {
    floatingAlertQueue = [alert, ...floatingAlertQueue.filter((a) => a.id !== alert.id)].slice(0, 6)
    openOrUpdateFloatingAlertWindow()
  }
}

// ==================== Main-Process Backed Focus Timer (0 idle timers, survives widget close) ====================
function formatFocusClock(secs: number): string {
  const clamped = Math.max(0, Math.floor(secs))
  const mm = String(Math.floor(clamped / 60)).padStart(2, '0')
  const ss = String(clamped % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

function getFocusTimerState(): FocusTimerState {
  if (focusState.running && focusState.endAt) {
    const left = Math.max(0, Math.ceil((focusState.endAt - Date.now()) / 1000))
    return {
      ...focusState,
      remainingSeconds: left
    }
  }
  return { ...focusState }
}

function broadcastFocusState(): FocusTimerState {
  const snapshot = getFocusTimerState()
  sendToAllWindows('focus:state-changed', snapshot)
  return snapshot
}

function clearFocusTimers(): void {
  if (focusCompleteTimer) {
    clearTimeout(focusCompleteTimer)
    focusCompleteTimer = null
  }
  if (focusTrayTickTimer) {
    clearInterval(focusTrayTickTimer)
    focusTrayTickTimer = null
  }
}

function completeFocusSession(): void {
  clearFocusTimers()
  const finishedMins = focusState.presetMinutes
  const topic = focusState.label.trim()
  const outcome = focusSessionOutcome(focusState.kind, finishedMins, topic, focusState.logToDaily)

  focusState = {
    ...focusState,
    running: false,
    endAt: null,
    remainingSeconds: finishedMins * 60
  }
  trayFocusBadgeText = ''
  refreshTrayMenu()
  broadcastFocusState()

  deliverNotification(
    {
      id: `focus-${Date.now()}`,
      kind: 'focus',
      title: outcome.title,
      body: outcome.message,
      timeLabel: formatTimeNowHm()
    },
    () => openWidgetWindow({ forceCompact: false })
  )

  if (outcome.memo && activeDb) {
    const memoLine = outcome.memo
    void runDbWrite(() => requireDb().appendDailyMemo(memoLine))
      .then((res) => {
        activeSync?.notifyLocalChange()
        sendToAllWindows('vault:reloaded', { changedNoteIds: [res.note.id], localSource: true })
        sendToAllWindows('reminders:changed')
      })
      .catch(() => undefined)
  }
}

function formatTimeNowHm(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function startFocusTimer(options?: {
  kind?: FocusTimerKind
  presetMinutes?: number
  label?: string
  logToDaily?: boolean
}): FocusTimerState {
  clearFocusTimers()
  const preset =
    options?.presetMinutes !== undefined
      ? Math.max(1, Math.min(180, Math.round(options.presetMinutes)))
      : focusState.presetMinutes
  const label = options?.label !== undefined ? options.label.slice(0, 60) : focusState.label
  const logToDaily = options?.logToDaily !== undefined ? options.logToDaily : focusState.logToDaily
  const secs =
    options?.presetMinutes !== undefined
      ? preset * 60
      : focusState.remainingSeconds > 0
        ? focusState.remainingSeconds
        : preset * 60

  const endAt = Date.now() + secs * 1000
  focusState = {
    kind: options?.kind === 'focus' || options?.kind === 'break' ? options.kind : focusState.kind,
    running: true,
    presetMinutes: preset,
    remainingSeconds: secs,
    endAt,
    label,
    logToDaily
  }

  trayFocusBadgeText = formatFocusClock(secs)
  refreshTrayMenu()

  focusCompleteTimer = setTimeout(() => {
    completeFocusSession()
  }, secs * 1000)

  focusTrayTickTimer = setInterval(() => {
    if (!focusState.running || !focusState.endAt) {
      clearFocusTimers()
      return
    }
    const left = Math.max(0, Math.ceil((focusState.endAt - Date.now()) / 1000))
    if (left <= 0) {
      completeFocusSession()
      return
    }
    trayFocusBadgeText = formatFocusClock(left)
    updateTrayTitle()
  }, 1000)

  return broadcastFocusState()
}

function pauseFocusTimer(): FocusTimerState {
  const cur = getFocusTimerState()
  clearFocusTimers()
  focusState = {
    ...cur,
    running: false,
    endAt: null
  }
  trayFocusBadgeText = ''
  refreshTrayMenu()
  return broadcastFocusState()
}

function resetFocusTimer(presetMinutes?: number): FocusTimerState {
  clearFocusTimers()
  const nextPreset =
    presetMinutes !== undefined
      ? Math.max(1, Math.min(180, Math.round(presetMinutes)))
      : focusState.presetMinutes
  focusState = {
    ...focusState,
    running: false,
    presetMinutes: nextPreset,
    remainingSeconds: nextPreset * 60,
    endAt: null
  }
  trayFocusBadgeText = ''
  refreshTrayMenu()
  return broadcastFocusState()
}

function updateFocusConfig(patch: {
  kind?: FocusTimerKind
  presetMinutes?: number
  label?: string
  logToDaily?: boolean
}): FocusTimerState {
  const nextPreset =
    patch.presetMinutes !== undefined && !focusState.running
      ? Math.max(1, Math.min(180, Math.round(patch.presetMinutes)))
      : focusState.presetMinutes
  focusState = {
    ...focusState,
    kind: !focusState.running && (patch.kind === 'focus' || patch.kind === 'break') ? patch.kind : focusState.kind,
    presetMinutes: nextPreset,
    remainingSeconds:
      patch.presetMinutes !== undefined && !focusState.running
        ? nextPreset * 60
        : focusState.remainingSeconds,
    label: patch.label !== undefined ? patch.label.slice(0, 60) : focusState.label,
    logToDaily: patch.logToDaily !== undefined ? patch.logToDaily : focusState.logToDaily
  }
  return broadcastFocusState()
}

function formatReminderClock(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const WIDGET_DEFAULT_WIDTH = 400
const WIDGET_DEFAULT_HEIGHT = 600
const WIDGET_MIN_WIDTH = 340
const WIDGET_MIN_HEIGHT = 420
const WIDGET_MAX_WIDTH = 480
const WIDGET_MAX_HEIGHT = 760
const WIDGET_COMPACT_WIDTH = 348
const WIDGET_COMPACT_HEIGHT = 44

function buildTrayContextMenu(): Menu {
  const counts = activeDb
    ? activeDb.getReminderBadgeCounts()
    : { pendingCount: 0, dueCount: 0, completedTodayCount: 0 }
  const upcoming = activeDb ? activeDb.listReminders({ includeDone: false, limit: 5 }) : []
  const widgetOpen = widgetRequestedVisible && !!widgetWindow && !widgetWindow.isDestroyed()
  const enabledPlugins = pluginStore ? pluginStore.listPlugins().filter((p) => p.enabled) : []
  const orderedPlugins = [
    ...enabledPlugins.filter((p) => p.pinned),
    ...enabledPlugins.filter((p) => !p.pinned)
  ]
  const directTrayPlugins = orderedPlugins.slice(0, 6)
  const overflowTrayPlugins = orderedPlugins.slice(6)

  const menuTemplate: Electron.MenuItemConstructorOptions[] = [
    {
      label: widgetOpen ? '隐藏桌面小工具' : '打开桌面小工具',
      click: () => toggleWidgetWindow()
    },
    ...(widgetOpen
      ? [
          {
            label: widgetCompact ? '展开小工具' : '缩成迷你条',
            click: () => setWidgetCompact(!widgetCompact)
          },
          {
            label: process.platform === 'darwin' ? '贴靠到顶部栏下方' : '贴靠到系统托盘旁',
            click: () => dockWidgetToTray()
          }
        ]
      : [
          {
            label: '打开迷你小工具',
            click: () => openWidgetWindow({ forceCompact: true })
          }
        ]),
    { type: 'separator' },
    {
      label: '打开今日日记',
      accelerator: 'CmdOrCtrl+Shift+D',
      enabled: Boolean(activeDb),
      click: () => sendMenuActionToMainWindow('open-daily-note')
    },
    {
      label:
        counts.pendingCount > 0 ? `日程与提醒（${counts.pendingCount} 待办）` : '日程与提醒',
      enabled: Boolean(activeDb),
      click: () => sendMenuActionToMainWindow('open-daily-hub')
    },
    ...(upcoming.length > 0
      ? [
          { type: 'separator' as const },
          ...upcoming.map((item) => ({
            label: `${item.remindAt && item.remindAt <= Date.now() ? '● ' : '○ '}${item.title.slice(0, 22)}${item.title.length > 22 ? '…' : ''}${item.remindAt ? `  (${formatReminderClock(item.remindAt)})` : ''}`,
            click: () => {
              if (item.noteId) {
                ensureMainWindow(true)
                sendToRenderer('app:open-note', item.noteId)
              } else {
                openWidgetWindow({ forceCompact: false })
              }
            }
          }))
        ]
      : []),
    { type: 'separator' },
    {
      label: '立即区域截图（标注 / 复制 / 贴屏）',
      accelerator: screenshotService?.getConfig().capturePinShortcut || 'Alt+Shift+A',
      click: () => void screenshotService?.startInteractiveCapture({ restoreMainAfter: false })
    },
    {
      label: '剪贴板图片贴到屏幕',
      accelerator: screenshotService?.getConfig().clipboardPinShortcut || 'Alt+Shift+V',
      click: () => void screenshotService?.pinFromClipboard()
    },
    ...(screenshotService && screenshotService.getPinCount() > 0
      ? [
          {
            label: '隐藏 / 显示全部贴图',
            click: () => screenshotService?.toggleAllPinsVisible()
          },
          {
            label: `关闭全部贴图（${screenshotService.getPinCount()}）`,
            click: () => screenshotService?.closeAllPins()
          }
        ]
      : []),
    {
      label: '管理贴图与快捷键…',
      click: () => openStandalonePluginWindow('builtin.screenshot-pin:manager')
    },
    { type: 'separator' },
    {
      label: enabledPlugins.length > 0 ? `插件（${enabledPlugins.length}）` : '插件',
      enabled: false
    },
    ...directTrayPlugins.map<Electron.MenuItemConstructorOptions>((p) => ({
      label: p.manifest.name,
      accelerator: p.manifest.shortcut
        ? p.manifest.shortcut.replace(/^Mod\+/i, 'CmdOrCtrl+')
        : undefined,
      click: () => openStandalonePluginWindow(p.manifest.id)
    })),
    ...(overflowTrayPlugins.length > 0
      ? [
          {
            label: `更多插件（${overflowTrayPlugins.length}）`,
            submenu: overflowTrayPlugins.map<Electron.MenuItemConstructorOptions>((p) => ({
              label: p.manifest.name,
              accelerator: p.manifest.shortcut
                ? p.manifest.shortcut.replace(/^Mod\+/i, 'CmdOrCtrl+')
                : undefined,
              click: () => openStandalonePluginWindow(p.manifest.id)
            }))
          }
        ]
      : []),
    {
      label: '插件中心（管理与市场）…',
      accelerator: 'CmdOrCtrl+Shift+P',
      click: () => openStandalonePluginWindow('__plugin-center__')
    },
    { type: 'separator' },
    {
      label: '立即同步',
      enabled: Boolean(activeSync),
      click: () => sendToRenderer('menu:action', 'sync-now')
    },
    {
      label: (() => {
        const curMb = memoryManager
          ? Math.round(memoryManager.getStats().totalWorkingSetBytes / (1024 * 1024))
          : 0
        return curMb > 0 ? `释放内存（当前 ${curMb} MB）` : '释放内存'
      })(),
      click: () => {
        void memoryManager?.release('deep', 'manual').then((res) => {
          if (!res) return
          const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1)
          const curMb = Math.round(res.afterBytes / (1024 * 1024))
          sendToRenderer(
            'menu:action',
            `memory-released:${res.freedBytes > 512 * 1024 ? `已释放 ${freedMb} MB，当前占用 ${curMb} MB` : `已完成缓存回收，当前占用 ${curMb} MB`}`
          )
        })
      }
    },
    {
      label: '显示主窗口',
      click: () => ensureMainWindow(true)
    },
    { type: 'separator' },
    {
      label: '退出 MarkVault',
      click: () => app.quit()
    }
  ]

  return Menu.buildFromTemplate(menuTemplate)
}

function updateTrayTitle(): void {
  if (!appTray || appTray.isDestroyed() || process.platform !== 'darwin') return
  appTray.setTitle(trayFocusBadgeText ? ` ${trayFocusBadgeText}` : trayReminderCounts.dueCount ? ` ${trayReminderCounts.dueCount}` : '')
}

function refreshTrayMenu(): void {
  if (!appTray || appTray.isDestroyed()) return
  trayReminderCounts = activeDb ? activeDb.getReminderBadgeCounts() : { pendingCount: 0, dueCount: 0, completedTodayCount: 0 }
  const counts = trayReminderCounts
  updateTrayTitle()
  const trayActionHint =
    process.platform === 'win32'
      ? '左键小工具 · 双击主窗口 · 右键菜单'
      : '左键切换小工具，右键菜单'
  appTray.setToolTip(
    trayFocusBadgeText
      ? `MarkVault · 专注计时 ${trayFocusBadgeText}（${trayActionHint}）`
      : counts.dueCount > 0
        ? `MarkVault · ${counts.dueCount} 条提醒已到期（${trayActionHint}）`
        : counts.pendingCount > 0
          ? `MarkVault · ${counts.pendingCount} 条待办（${trayActionHint}）`
          : `MarkVault · ${trayActionHint}`
  )
}

function setupAppTray(): void {
  if (appTray && !appTray.isDestroyed()) return
  try {
    appTray = new Tray(createMarkVaultTrayIcon())
    if (process.platform === 'darwin') {
      // Prevent macOS from delaying/dropping rapid single-clicks on the top menu bar icon
      appTray.setIgnoreDoubleClickEvents(true)
    }
    // Left-click toggles the popover widget anchored near tray; on Windows debounce briefly so double-click opens main window cleanly without flashing widget
    appTray.on('click', (_event, bounds) => {
      if (process.platform === 'win32') {
        if (trayClickTimer) clearTimeout(trayClickTimer)
        trayClickTimer = setTimeout(() => {
          trayClickTimer = null
          toggleWidgetFromTray(bounds)
        }, 220)
      } else {
        toggleWidgetFromTray(bounds)
      }
    })
    if (process.platform === 'win32') {
      appTray.on('double-click', () => {
        if (trayClickTimer) {
          clearTimeout(trayClickTimer)
          trayClickTimer = null
        }
        ensureMainWindow(true)
      })
    }
    // Right-click opens full quick-action menu without blocking instant left-click popover
    appTray.on('right-click', () => {
      if (appTray && !appTray.isDestroyed()) {
        appTray.popUpContextMenu(buildTrayContextMenu())
      }
    })
    refreshTrayMenu()
  } catch (err) {
    console.error('[MarkVault Tray init error]', err)
  }
}

function notifyRemindersMutated(notifySync = true): void {
  activeReminderScheduler?.rearm()
  if (notifySync) activeSync?.notifyLocalChange()
  refreshTrayMenu()
  sendToAllWindows('reminders:changed')
}

function fireDueReminderNotifications(items: ReminderItem[]): void {
  for (const item of items) {
    const body = item.detail ? `${item.title}\n${item.detail}` : item.title
    const timeLabel = item.remindAt ? formatReminderClock(item.remindAt) : formatTimeNowHm()
    deliverNotification(
      {
        id: `rem-${item.id}-${item.remindAt ?? Date.now()}`,
        kind: 'reminder',
        title: 'MarkVault 定时提醒',
        body,
        timeLabel,
        reminderId: item.id,
        noteId: item.noteId
      },
      () => {
        if (item.noteId) {
          ensureMainWindow(true)
          sendToRenderer('app:open-note', item.noteId)
        } else {
          openWidgetWindow({ forceCompact: false })
        }
      }
    )
  }
  refreshTrayMenu()
  sendToAllWindows('reminders:changed')
}

let lastGlobalShortcutMenuSignature = ''

function syncExternalGlobalShortcutState(state: GlobalShortcutsState): void {
  // Always push tiny telemetry/status payload so Settings modal live-updates lastTriggered
  sendToAllWindows('shortcuts:global-changed', state)

  // Skip heavy OS menu rebuild, tray SQLite query & screenshot IPC broadcast when only lastTriggered changed
  const signature = `${state.paused ? 1 : 0}|${state.engine}|${state.items
    .map((i) => `${i.id}:${i.accelerator}:${i.enabled ? 1 : 0}:${i.registered ? 1 : 0}`)
    .join(',')}`
  if (signature === lastGlobalShortcutMenuSignature) {
    return
  }
  lastGlobalShortcutMenuSignature = signature

  const widgetEntry = state.items.find((i) => i.id === 'toggleWidget')
  if (widgetEntry) {
    const nextOk = widgetEntry.enabled ? widgetEntry.registered : false
    const prevShortcut = configStore.getWidgetBounds().shortcut
    const shortcutChanged = widgetEntry.accelerator !== prevShortcut
    if (shortcutChanged) {
      configStore.updateWidgetBounds({ shortcut: widgetEntry.accelerator })
    }
    const statusChanged = widgetShortcutOk !== nextOk
    widgetShortcutOk = nextOk
    if (shortcutChanged || statusChanged) {
      broadcastWidgetState()
    }
  }

  const captureEntry = state.items.find((i) => i.id === 'screenshotCapture')
  const clipEntry = state.items.find((i) => i.id === 'screenshotPinClipboard')
  if (screenshotService && (captureEntry || clipEntry)) {
    screenshotService.syncExternalShortcuts({
      capturePinShortcut: captureEntry?.accelerator,
      clipboardPinShortcut: clipEntry?.accelerator,
      capturePinShortcutOk: captureEntry ? (captureEntry.enabled ? captureEntry.registered : false) : undefined,
      clipboardPinShortcutOk: clipEntry ? (clipEntry.enabled ? clipEntry.registered : false) : undefined
    })
  }

  buildAppMenu()
  refreshTrayMenu()
}

function triggerGlobalShortcutAction(id: GlobalShortcutId): void {
  if (id === 'screenshotCapture') {
    void screenshotService?.triggerGlobalCapture()
  } else if (id === 'screenshotPinClipboard') {
    void screenshotService?.triggerGlobalPinClipboard()
  } else if (id === 'toggleWidget') {
    toggleWidgetWindow()
  } else if (id === 'quickSearch') {
    sendMenuActionToMainWindow('global:quick-search')
  } else if (id === 'newNote') {
    sendMenuActionToMainWindow('global:new-note')
  } else if (id === 'openJsonTool') {
    openStandalonePluginWindow('builtin.json-workbench')
  } else if (id === 'openSqlTool') {
    openStandalonePluginWindow('builtin.sql-escape')
  } else if (id === 'openDevToolbox') {
    openStandalonePluginWindow('builtin.dev-toolbox')
  }
}

function updateWidgetPreferences(patch: { shortcut?: string; autoHide?: boolean }): WidgetState {
  if (typeof patch.autoHide === 'boolean') configStore.updateWidgetBounds({ autoHide: patch.autoHide })
  if (typeof patch.shortcut === 'string') {
    const accelerator = patch.shortcut.trim()
    if (globalShortcutManager) {
      globalShortcutManager.syncExternalAccelerator('toggleWidget', accelerator)
    } else {
      if (!accelerator || accelerator.length > 80 || !/^(?:(?:CommandOrControl|CmdOrCtrl|Command|Cmd|Control|Ctrl|Alt|Option|Shift|Super)\+)+[A-Za-z0-9]+$/.test(accelerator)) {
        throw new Error('请填写带修饰键的全局快捷键，例如 Alt+Shift+Space')
      }
      configStore.updateWidgetBounds({ shortcut: accelerator })
    }
    buildAppMenu()
  }
  return broadcastWidgetState()
}

function getWidgetState(): WidgetState {
  const saved = configStore.getWidgetBounds()
  const open = widgetRequestedVisible && !!widgetWindow && !widgetWindow.isDestroyed()
  return {
    ...saved,
    shortcutOk: widgetShortcutOk,
    compact: open ? widgetCompact : saved.compact,
    anchoredToTray: open ? widgetAnchoredToTray : saved.anchoredToTray,
    open
  }
}

function broadcastWidgetState(): WidgetState {
  const st = getWidgetState()
  sendToAllWindows('widget:state-changed', st)
  return st
}

function clampRectIntoDisplay(
  x: number,
  y: number,
  width: number,
  height: number,
  display?: Electron.Display
): { x: number; y: number } {
  const targetDisplay =
    display ||
    screen.getDisplayNearestPoint({
      x: Math.round(x + width / 2),
      y: Math.round(y + height / 2)
    }) ||
    screen.getPrimaryDisplay()
  const wa = targetDisplay.workArea
  const minX = wa.x + 8
  const maxX = Math.max(minX, wa.x + wa.width - width - 8)
  const minY = wa.y + 6
  const maxY = Math.max(minY, wa.y + wa.height - height - 8)
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, x))),
    y: Math.round(Math.max(minY, Math.min(maxY, y)))
  }
}

function computeTrayAnchorPosition(
  trayBounds: Electron.Rectangle | null | undefined,
  width: number,
  height: number
): { x: number; y: number } {
  if (trayBounds && trayBounds.width > 0 && trayBounds.height > 0) {
    const display = screen.getDisplayMatching(trayBounds) || screen.getPrimaryDisplay()
    const wa = display.workArea
    const centeredX = Math.round(trayBounds.x + trayBounds.width / 2 - width / 2)
    // On macOS (or top taskbar), anchor immediately below tray icon; on bottom Windows taskbar, anchor above
    const isTopBar = trayBounds.y < wa.y + wa.height / 2
    const rawY = isTopBar
      ? Math.round(Math.max(wa.y + 6, trayBounds.y + trayBounds.height + 6))
      : Math.round(trayBounds.y - height - 8)
    return clampRectIntoDisplay(centeredX, rawY, width, height, display)
  }
  const primary = screen.getPrimaryDisplay().workArea
  return clampRectIntoDisplay(primary.x + primary.width - width - 16, primary.y + 10, width, height)
}

function clampWidgetPosition(
  x: number | undefined,
  y: number | undefined,
  width: number,
  height: number
): { x: number; y: number } {
  const displays = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay().workArea
  if (typeof x === 'number' && typeof y === 'number') {
    const onSomeScreen = displays.some((d) => {
      const wa = d.workArea
      return (
        x + 60 >= wa.x &&
        x <= wa.x + wa.width - 60 &&
        y + 32 >= wa.y &&
        y <= wa.y + wa.height - 32
      )
    })
    if (onSomeScreen) return clampRectIntoDisplay(x, y, width, height)
  }
  return {
    x: Math.round(primary.x + primary.width - width - 20),
    y: Math.round(primary.y + 16)
  }
}

function revealWidgetWindowIfReady(force = false): void {
  if (widgetRevealed || !widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed()) return
  if (!force && (!widgetReadyToShow || !widgetContentPainted)) return
  widgetRevealed = true
  if (widgetRevealFallbackTimer) {
    clearTimeout(widgetRevealFallbackTimer)
    widgetRevealFallbackTimer = null
  }
  widgetWindow.show()
  widgetWindow.moveTop()
  widgetWindow.focus()
  if (process.platform === 'darwin') {
    app.focus({ steal: true })
  }
  refreshTrayMenu()
  broadcastWidgetState()
}

function beginWidgetTransitionGuard(): void {
  widgetTransitioning = true
  if (widgetTransitionTimer) clearTimeout(widgetTransitionTimer)
  widgetTransitionTimer = setTimeout(() => {
    widgetTransitionTimer = null
    widgetTransitioning = false
  }, 360)
}

interface OpenWidgetOptions {
  anchorToTrayBounds?: Electron.Rectangle | null
  forceCompact?: boolean
}

function openWidgetWindow(options: OpenWidgetOptions = {}): WidgetState {
  widgetRequestedVisible = true
  beginWidgetTransitionGuard()
  if (widgetIdleTimer) { clearTimeout(widgetIdleTimer); widgetIdleTimer = null }
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    if (options.forceCompact !== undefined && options.forceCompact !== widgetCompact) {
      setWidgetCompact(options.forceCompact, options.anchorToTrayBounds)
    } else if (options.anchorToTrayBounds) {
      const b = widgetWindow.getBounds()
      const pos = computeTrayAnchorPosition(options.anchorToTrayBounds, b.width, b.height)
      beginWidgetTransitionGuard()
      widgetAnchoredToTray = true
      widgetWindow.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, true)
      configStore.updateWidgetBounds({ x: pos.x, y: pos.y, anchoredToTray: true })
    }
    if (process.platform === 'darwin') {
      if (app.isHidden()) {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
          mainWindow.hide()
        }
        app.show()
      }
      const keepTop = configStore.getWidgetBounds().alwaysOnTop || widgetAnchoredToTray
      widgetWindow.setAlwaysOnTop(keepTop, keepTop ? 'pop-up-menu' : 'normal')
      widgetWindow.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }
    widgetWindow.show()
    widgetWindow.moveTop()
    widgetWindow.focus()
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
    }
    refreshTrayMenu()
    return broadcastWidgetState()
  }

  const isMac = process.platform === 'darwin'
  const saved = configStore.getWidgetBounds()
  const startCompact = options.forceCompact !== undefined ? options.forceCompact : false
  widgetCompact = startCompact
  widgetAnchoredToTray = Boolean(options.anchorToTrayBounds || saved.anchoredToTray)

  const expandedW = Math.max(
    WIDGET_MIN_WIDTH,
    Math.min(WIDGET_MAX_WIDTH, saved.width ?? WIDGET_DEFAULT_WIDTH)
  )
  const expandedH = Math.max(
    WIDGET_MIN_HEIGHT,
    Math.min(WIDGET_MAX_HEIGHT, saved.height ?? WIDGET_DEFAULT_HEIGHT)
  )
  const width = startCompact ? WIDGET_COMPACT_WIDTH : expandedW
  const height = startCompact ? WIDGET_COMPACT_HEIGHT : expandedH

  const trayBounds =
    options.anchorToTrayBounds ??
    (widgetAnchoredToTray && appTray && !appTray.isDestroyed() ? appTray.getBounds() : null)
  const pos = trayBounds
    ? computeTrayAnchorPosition(trayBounds, width, height)
    : clampWidgetPosition(saved.x, saved.y, width, height)

  widgetWindow = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width,
    height,
    minWidth: startCompact ? WIDGET_COMPACT_WIDTH : WIDGET_MIN_WIDTH,
    minHeight: startCompact ? WIDGET_COMPACT_HEIGHT : WIDGET_MIN_HEIGHT,
    maxWidth: startCompact ? WIDGET_COMPACT_WIDTH : WIDGET_MAX_WIDTH,
    maxHeight: startCompact ? WIDGET_COMPACT_HEIGHT : WIDGET_MAX_HEIGHT,
    show: false,
    frame: false,
    resizable: !startCompact,
    skipTaskbar: true,
    hasShadow: true,
    alwaysOnTop: saved.alwaysOnTop,
    acceptFirstMouse: true,
    title: 'MarkVault 桌面小工具',
    backgroundColor: '#00000000',
    transparent: !isMac,
    ...(isMac
      ? {
          vibrancy: 'under-window' as const,
          visualEffectState: 'followWindow' as const,
          roundedCorners: true
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  if (!isMac) {
    widgetWindow.setMenu(null)
  }
  if (isMac) {
    if (app.isHidden()) {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        mainWindow.hide()
      }
      app.show()
    }
    const keepTop = saved.alwaysOnTop || widgetAnchoredToTray
    widgetWindow.setAlwaysOnTop(keepTop, keepTop ? 'pop-up-menu' : 'normal')
    widgetWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
  }

  const persistBoundsDebounced = (fromUserMove: boolean) => {
    if (widgetTransitioning) return
    if (fromUserMove) {
      widgetAnchoredToTray = false
    }
    if (widgetSaveBoundsTimer) clearTimeout(widgetSaveBoundsTimer)
    widgetSaveBoundsTimer = setTimeout(() => {
      widgetSaveBoundsTimer = null
      if (!widgetWindow || widgetWindow.isDestroyed() || widgetTransitioning) return
      const b = widgetWindow.getBounds()
      if (widgetCompact) {
        // Never overwrite saved expanded width/height while in mini capsule mode
        configStore.updateWidgetBounds({ x: b.x, y: b.y, anchoredToTray: widgetAnchoredToTray })
      } else {
        configStore.updateWidgetBounds({
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          anchoredToTray: widgetAnchoredToTray
        })
      }
      broadcastWidgetState()
    }, 250)
  }

  widgetReadyToShow = false
  widgetContentPainted = false
  widgetRevealed = false
  if (widgetRevealFallbackTimer) {
    clearTimeout(widgetRevealFallbackTimer)
    widgetRevealFallbackTimer = null
  }

  widgetWindow.on('moved', () => persistBoundsDebounced(true))
  widgetWindow.on('resized', () => persistBoundsDebounced(false))
  widgetWindow.once('ready-to-show', () => {
    if (!widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed()) return
    widgetReadyToShow = true
    if (widgetContentPainted) {
      revealWidgetWindowIfReady()
    } else if (!widgetRevealFallbackTimer) {
      widgetRevealFallbackTimer = setTimeout(() => {
        widgetRevealFallbackTimer = null
        revealWidgetWindowIfReady(true)
      }, 600)
    }
  })
  widgetWindow.on('blur', () => {
    if (widgetRequestedVisible && widgetAnchoredToTray && !configStore.getWidgetBounds().alwaysOnTop && configStore.getWidgetBounds().autoHide && !widgetTransitioning) closeWidgetWindow()
  })
  widgetWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    closeWidgetWindow()
  })
  widgetWindow.on('closed', () => {
    widgetRequestedVisible = false
    widgetReadyToShow = false
    widgetContentPainted = false
    widgetRevealed = false
    if (widgetRevealFallbackTimer) {
      clearTimeout(widgetRevealFallbackTimer)
      widgetRevealFallbackTimer = null
    }
    if (widgetIdleTimer) { clearTimeout(widgetIdleTimer); widgetIdleTimer = null }
    if (widgetSaveBoundsTimer) {
      clearTimeout(widgetSaveBoundsTimer)
      widgetSaveBoundsTimer = null
    }
    if (widgetTransitionTimer) {
      clearTimeout(widgetTransitionTimer)
      widgetTransitionTimer = null
    }
    widgetTransitioning = false
    widgetCompact = false
    widgetWindow = null
    if (!focusState.running && trayFocusBadgeText) {
      trayFocusBadgeText = ''
    }
    refreshTrayMenu()
    broadcastWidgetState()
  })

  widgetWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  attachWidgetWindowInputShortcuts(widgetWindow)
  widgetWindow.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  widgetWindow.webContents.on('will-redirect', (event) => event.preventDefault())
  widgetWindow.webContents.setWindowOpenHandler(({ url }) => {
    const scheme = URL.parse(url)?.protocol
    if (scheme === 'https:' || scheme === 'http:' || scheme === 'mailto:') {
      void shell.openExternal(url).catch(() => undefined)
    }
    return { action: 'deny' }
  })

  const entry = new URL(rendererEntryUrl.split('#', 1)[0])
  const parameters = new URLSearchParams({ theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light', compact: String(startCompact) })
  entry.hash = `widget?${parameters}`
  void widgetWindow.loadURL(entry.href)
  return broadcastWidgetState()
}

function closeWidgetWindow(): WidgetState {
  if (widgetRequestedVisible && widgetWindow && !widgetWindow.isDestroyed()) {
    beginWidgetTransitionGuard()
    if (widgetSaveBoundsTimer) {
      clearTimeout(widgetSaveBoundsTimer)
      widgetSaveBoundsTimer = null
    }
    const b = widgetWindow.getBounds()
    if (widgetCompact) {
      configStore.updateWidgetBounds({
        x: b.x,
        y: b.y,
        compact: false,
        anchoredToTray: widgetAnchoredToTray
      })
    } else {
      configStore.updateWidgetBounds({
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        compact: false,
        anchoredToTray: widgetAnchoredToTray
      })
    }
    widgetRequestedVisible = false
    widgetWindow.hide()
    if (process.platform === 'darwin' && !BrowserWindow.getAllWindows().some((window) => window !== widgetWindow && window.isVisible() && !window.isMinimized())) app.hide()
    if (widgetIdleTimer) clearTimeout(widgetIdleTimer)
    const hiddenWindow = widgetWindow
    widgetIdleTimer = setTimeout(() => {
      widgetIdleTimer = null
      if (!widgetRequestedVisible && !hiddenWindow.isDestroyed()) hiddenWindow.destroy()
    }, 90_000)
  }
  refreshTrayMenu()
  return broadcastWidgetState()
}

function hideWidgetForCapture(): { wasVisible: boolean; shouldRestore: boolean } {
  if (!widgetWindow || widgetWindow.isDestroyed() || !widgetWindow.isVisible()) {
    return { wasVisible: false, shouldRestore: false }
  }
  const saved = configStore.getWidgetBounds()
  const isTransientPopover = widgetAnchoredToTray && !saved.alwaysOnTop && saved.autoHide && !widgetCompact
  beginWidgetTransitionGuard()
  if (isTransientPopover) {
    // Transient tray popover: dismiss cleanly without triggering app.hide() so capture panel opens smoothly
    widgetRequestedVisible = false
    widgetWindow.hide()
    if (widgetIdleTimer) clearTimeout(widgetIdleTimer)
    const hiddenWindow = widgetWindow
    widgetIdleTimer = setTimeout(() => {
      widgetIdleTimer = null
      if (!widgetRequestedVisible && !hiddenWindow.isDestroyed()) hiddenWindow.destroy()
    }, 90_000)
    refreshTrayMenu()
    broadcastWidgetState()
    return { wasVisible: true, shouldRestore: false }
  }
  // Pinned / floating desktop widget or mini-bar: hide during capture and restore unobtrusively afterwards
  widgetWindow.hide()
  return { wasVisible: true, shouldRestore: true }
}

function restoreWidgetAfterCapture(): void {
  if (!widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed()) return
  beginWidgetTransitionGuard()
  const keepTop = configStore.getWidgetBounds().alwaysOnTop || widgetCompact
  if (process.platform === 'darwin') {
    widgetWindow.setAlwaysOnTop(keepTop, keepTop ? 'pop-up-menu' : 'normal')
  }
  widgetWindow.showInactive()
  if (keepTop) {
    widgetWindow.moveTop()
  }
}

function toggleWidgetWindow(): WidgetState {
  if (widgetRequestedVisible && widgetWindow && !widgetWindow.isDestroyed()) {
    return closeWidgetWindow()
  }
  return openWidgetWindow({ forceCompact: false })
}

function toggleWidgetFromTray(trayBounds?: Electron.Rectangle): WidgetState {
  const effectiveBounds =
    trayBounds && trayBounds.width > 0
      ? trayBounds
      : appTray && !appTray.isDestroyed()
        ? appTray.getBounds()
        : undefined

  if (!widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed()) {
    return openWidgetWindow({ anchorToTrayBounds: effectiveBounds, forceCompact: false })
  }
  if (widgetCompact) {
    // Clicking top menu bar icon while minimized to capsule expands smoothly right below top bar
    return setWidgetCompact(false, effectiveBounds)
  }
  if (widgetWindow.isVisible() && (widgetAnchoredToTray || widgetWindow.isFocused())) {
    return closeWidgetWindow()
  }
  if (effectiveBounds) {
    const b = widgetWindow.getBounds()
    const pos = computeTrayAnchorPosition(effectiveBounds, b.width, b.height)
    beginWidgetTransitionGuard()
    widgetAnchoredToTray = true
    widgetWindow.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, true)
    configStore.updateWidgetBounds({ x: pos.x, y: pos.y, anchoredToTray: true })
  }
  widgetWindow.show()
  widgetWindow.focus()
  refreshTrayMenu()
  return broadcastWidgetState()
}

function setWidgetCompact(
  compact: boolean,
  anchorTrayBounds?: Electron.Rectangle | null
): WidgetState {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    return openWidgetWindow({ forceCompact: compact, anchorToTrayBounds: anchorTrayBounds })
  }

  const cur = widgetWindow.getBounds()
  const saved = configStore.getWidgetBounds()

  // Preserve current expanded dimensions in one coalesced config write when collapsing into mini capsule
  const preservedDims =
    compact && !widgetCompact && cur.width >= WIDGET_MIN_WIDTH && cur.height >= WIDGET_MIN_HEIGHT
      ? { width: cur.width, height: cur.height }
      : {}

  const expandedW = Math.max(
    WIDGET_MIN_WIDTH,
    Math.min(WIDGET_MAX_WIDTH, (!widgetCompact ? cur.width : saved.width) ?? WIDGET_DEFAULT_WIDTH)
  )
  const expandedH = Math.max(
    WIDGET_MIN_HEIGHT,
    Math.min(WIDGET_MAX_HEIGHT, (!widgetCompact ? cur.height : saved.height) ?? WIDGET_DEFAULT_HEIGHT)
  )

  const targetW = compact ? WIDGET_COMPACT_WIDTH : expandedW
  const targetH = compact ? WIDGET_COMPACT_HEIGHT : expandedH

  let targetPos: { x: number; y: number }
  if (anchorTrayBounds && anchorTrayBounds.width > 0) {
    widgetAnchoredToTray = true
    targetPos = computeTrayAnchorPosition(anchorTrayBounds, targetW, targetH)
  } else {
    const display =
      screen.getDisplayNearestPoint({
        x: Math.round(cur.x + cur.width / 2),
        y: Math.round(cur.y + cur.height / 2)
      }) || screen.getPrimaryDisplay()
    const wa = display.workArea
    // Keep right edge pinned when living on right half of screen; left edge when on left half
    const isRightHalf = cur.x + cur.width / 2 > wa.x + wa.width / 2
    const nextX = isRightHalf ? cur.x + cur.width - targetW : cur.x
    targetPos = clampRectIntoDisplay(nextX, cur.y, targetW, targetH, display)
  }

  beginWidgetTransitionGuard()
  widgetCompact = compact
  // Notify renderer of compact transition BEFORE OS bounds change so layout switches without squishing
  broadcastWidgetState()

  if (compact) {
    widgetWindow.setResizable(false)
    widgetWindow.setMinimumSize(WIDGET_COMPACT_WIDTH, WIDGET_COMPACT_HEIGHT)
    widgetWindow.setMaximumSize(WIDGET_COMPACT_WIDTH, WIDGET_COMPACT_HEIGHT)
    widgetWindow.setBounds(
      { x: targetPos.x, y: targetPos.y, width: WIDGET_COMPACT_WIDTH, height: WIDGET_COMPACT_HEIGHT },
      false
    )
  } else {
    widgetWindow.setMinimumSize(WIDGET_MIN_WIDTH, WIDGET_MIN_HEIGHT)
    widgetWindow.setMaximumSize(WIDGET_MAX_WIDTH, WIDGET_MAX_HEIGHT)
    widgetWindow.setResizable(true)
    widgetWindow.setBounds(
      { x: targetPos.x, y: targetPos.y, width: targetW, height: targetH },
      false
    )
  }

  configStore.updateWidgetBounds({
    ...preservedDims,
    x: targetPos.x,
    y: targetPos.y,
    compact,
    anchoredToTray: widgetAnchoredToTray
  })
  widgetWindow.show()
  widgetWindow.focus()
  refreshTrayMenu()
  return broadcastWidgetState()
}

function dockWidgetToTray(): WidgetState {
  const trayBounds = appTray && !appTray.isDestroyed() ? appTray.getBounds() : null
  if (!widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed()) {
    return openWidgetWindow({ anchorToTrayBounds: trayBounds, forceCompact: false })
  }
  const b = widgetWindow.getBounds()
  const pos = computeTrayAnchorPosition(trayBounds, b.width, b.height)
  beginWidgetTransitionGuard()
  widgetAnchoredToTray = true
  widgetWindow.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, true)
  configStore.updateWidgetBounds({ x: pos.x, y: pos.y, anchoredToTray: true })
  widgetWindow.show()
  widgetWindow.focus()
  refreshTrayMenu()
  return broadcastWidgetState()
}

function setWidgetAlwaysOnTop(pinned: boolean): WidgetState {
  configStore.updateWidgetBounds({ alwaysOnTop: pinned })
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    if (process.platform === 'darwin') {
      widgetWindow.setAlwaysOnTop(pinned, pinned ? 'pop-up-menu' : 'normal')
      widgetWindow.setVisibleOnAllWorkspaces(pinned || widgetAnchoredToTray, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    } else {
      widgetWindow.setAlwaysOnTop(pinned)
    }
  }
  return broadcastWidgetState()
}

function requireDb(): VaultDatabase {
  if (!activeDb) {
    throw new Error('尚未打开笔记仓库，请先创建、打开或从 Git 恢复一个仓库文件夹')
  }
  return activeDb
}

let vaultLifecyclePromise: Promise<void> = Promise.resolve()

function showOpenDialogSafe(
  sender: Electron.WebContents | undefined,
  options: Electron.OpenDialogOptions
): Promise<Electron.OpenDialogReturnValue> {
  const fromSender = sender && !sender.isDestroyed() ? BrowserWindow.fromWebContents(sender) : null
  const parent =
    fromSender && !fromSender.isDestroyed()
      ? fromSender
      : mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : null
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)
}

function showSaveDialogSafe(
  sender: Electron.WebContents | undefined,
  options: Electron.SaveDialogOptions
): Promise<Electron.SaveDialogReturnValue> {
  const fromSender = sender && !sender.isDestroyed() ? BrowserWindow.fromWebContents(sender) : null
  const parent =
    fromSender && !fromSender.isDestroyed()
      ? fromSender
      : mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : null
  return parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options)
}

function requireSameDb(expected: VaultDatabase): VaultDatabase {
  if (activeDb !== expected || expected.isClosed()) {
    throw new Error('当前笔记仓库已切换或关闭，请重试')
  }
  return expected
}

function redactNoteIfLocked(note: Note | null): Note | null {
  if (!note || !note.isLocked || lockSessionUnlocked) return note
  return {
    ...note,
    contentMd: '',
    summary: '',
    lockedContentRedacted: true
  }
}

function assertNoteUnlocked(db: VaultDatabase, noteId: string): void {
  if (!lockSessionUnlocked && db.getNoteLockFlag(noteId)) {
    throw new Error('此笔记已加锁，请先解锁')
  }
}

function broadcastLockState(): void {
  if (!activeDb || activeDb.isClosed()) {
    sendToAllWindows('vault:lock-state-changed', {
      hasPassword: false,
      hint: '',
      sessionUnlocked: false,
      lockedNoteCount: 0
    } satisfies NoteLockStatus)
    return
  }
  sendToAllWindows('vault:lock-state-changed', activeDb.getLockStatus(lockSessionUnlocked))
}

function relockNoteSession(): void {
  if (!lockSessionUnlocked) return
  lockSessionUnlocked = false
  broadcastLockState()
}

async function closeActiveVaultAsync(): Promise<void> {
  if (startupSyncTimer) {
    clearTimeout(startupSyncTimer)
    startupSyncTimer = null
  }
  if (startupBackupTimer) {
    clearTimeout(startupBackupTimer)
    startupBackupTimer = null
  }
  const prevReminder = activeReminderScheduler
  const prevSync = activeSync
  const prevGate = activeWriteGate
  const prevDb = activeDb
  activeReminderScheduler = null
  activeSync = null
  activeDb = null
  lockSessionUnlocked = false

  if (prevReminder) {
    prevReminder.stop()
  }
  if (prevSync) {
    prevSync.stopScheduler()
    await prevSync.waitForIdle(2_500).catch(() => undefined)
  }
  if (prevGate && prevDb) {
    // Drain any in-flight runDbWrite() calls before closing SQLite handles (bounded timeout)
    await Promise.race([
      prevGate.withExclusive(() => undefined).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 2_500))
    ])
  }
  if (prevDb) {
    prevDb.close()
  }
  // Clear cached vault-asset:// responses on vault switch/close so identical asset paths never bleed across vaults
  void session.defaultSession.clearCache().catch(() => undefined)
  refreshTrayMenu()
  sendToAllWindows('reminders:changed')
}

function runSerializedVaultLifecycle<T>(fn: () => Promise<T>): Promise<T> {
  const next = vaultLifecyclePromise.then(fn, fn)
  vaultLifecyclePromise = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

async function openVault(vaultPath: string): Promise<{ vaultPath: string }> {
  return runSerializedVaultLifecycle(async () => {
    const resolved = path.resolve(vaultPath)
    await closeActiveVaultAsync()

    const appCfg = configStore.getAppConfig()
    const writeGate = new WriteGate()
    const db = new VaultDatabase(resolved, appCfg.deviceName, { deferStartupBackup: true })
    activeWriteGate = writeGate
    activeDb = db
    configStore.setCurrentVaultPath(resolved)

    // Defer rolling VACUUM INTO backup by 10s so startup/vault switching is instant
    startupBackupTimer = setTimeout(() => {
      startupBackupTimer = null
      if (activeDb !== db || db.isClosed()) return
      void writeGate
        .runWrite(() => {
          if (activeDb === db && !db.isClosed()) {
            db.ensurePeriodicLocalBackup()
          }
        })
        .catch(() => undefined)
    }, 10_000)

    const sync = new GitSyncService({
      db,
      writeGate,
      getConfig: () => configStore.getGitConfig(resolved),
      getToken: () => configStore.getDecryptedGitToken(resolved),
      onStatusChange: (status) => {
        if (activeSync !== sync) return
        sendToAllWindows('sync:status-changed', status)
      },
      onDatabaseReloaded: (payload) => {
        if (activeDb !== db) return
        activeReminderScheduler?.rearm()
        refreshTrayMenu()
        sendToAllWindows('vault:reloaded', payload)
        sendToAllWindows('reminders:changed')
        broadcastLockState()
      },
      requestRendererFlush,
      isOnline: () => net.isOnline()
    })
    activeSync = sync
    if (memoryManager) {
      sync.setWorkerIdleTerminateMs(memoryManager.getPolicyProfile().workerIdleTerminateMs)
    }
    sync.startScheduler()
    sendToAllWindows('sync:status-changed', sync.getStatus())

    activeReminderScheduler = new ReminderScheduler({
      db,
      onDue: fireDueReminderNotifications,
      isWriteLocked: () => writeGate.isExclusive()
    })
    activeReminderScheduler.start()
    refreshTrayMenu()
    sendToAllWindows('reminders:changed')

    // Startup catch-up (B6): if unpushed commits or unsnapshotted changes exist 20s after opening, sync once
    startupSyncTimer = setTimeout(() => {
      startupSyncTimer = null
      if (activeSync !== sync || activeDb !== db || db.isClosed()) return
      const cfg = configStore.getGitConfig(resolved)
      if (!cfg.autoSyncEnabled || !cfg.remoteUrl.trim()) return
      void sync
        .refreshAheadBehind()
        .then(({ ahead }) => {
          if (activeSync !== sync || activeDb !== db || db.isClosed()) return
          if (ahead > 0 || db.hasUnsnapshottedChanges()) {
            void sync.syncNow('startup')
          }
        })
        .catch(() => undefined)
    }, 20_000)

    return { vaultPath: resolved }
  })
}

async function exportHtmlToPdf(html: string, outputPath: string): Promise<void> {
  // Use a private 0700 temp dir + 0600 HTML file so private note content is never world-readable in /tmp
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'markvault-pdf-'))
  const tmpHtml = path.join(tmpDir, 'note.html')
  const pdfWin = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      javascript: false,
      spellcheck: false
    }
  })

  try {
    await fs.promises.writeFile(tmpHtml, html, { encoding: 'utf8', mode: 0o600 })
    await pdfWin.loadFile(tmpHtml)
    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }
    })
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    await fs.promises.writeFile(outputPath, pdfBuffer)
  } finally {
    pdfWin.destroy()
    void fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

function formatAcceleratorHint(accel: string): string {
  const isMac = process.platform === 'darwin'
  return accel
    .replace(/(?:CommandOrControl|CmdOrCtrl|Mod)\+/gi, isMac ? '⌘' : 'Ctrl+')
    .replace(/(?:Command|Cmd)\+/gi, isMac ? '⌘' : 'Win+')
    .replace(/Super\+/gi, isMac ? '⌘' : 'Win+')
    .replace(/(?:Control|Ctrl)\+/gi, isMac ? '⌃' : 'Ctrl+')
    .replace(/Shift\+/gi, isMac ? '⇧' : 'Shift+')
    .replace(/(?:Alt|Option)\+/gi, isMac ? '⌥' : 'Alt+')
}

function getPluginGlobalHint(pluginId: string): string {
  const map: Record<string, GlobalShortcutId> = {
    'builtin.json-workbench': 'openJsonTool',
    'builtin.sql-escape': 'openSqlTool',
    'builtin.dev-toolbox': 'openDevToolbox',
    'builtin.screenshot-pin': 'screenshotCapture'
  }
  const gid = map[pluginId]
  if (!gid || !globalShortcutManager) return ''
  const entry = globalShortcutManager.getEntry(gid)
  if (!entry || !entry.enabled) return ''
  return `（全局 ${formatAcceleratorHint(entry.accelerator)}）`
}

function attachMainWindowInputShortcuts(win: BrowserWindow): void {
  const isMac = process.platform === 'darwin'
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return
    const mod = isMac ? input.meta && !input.control : input.control && !input.meta
    if (!mod) return
    if (globalShortcutManager?.isPaused()) return
    const code = input.code
    let action: string | null = null
    if (input.shift && !input.alt) {
      if (code === 'KeyJ') action = 'open-plugin:builtin.json-workbench'
      else if (code === 'KeyE') action = 'open-plugin:builtin.sql-escape'
      else if (code === 'KeyU') action = 'open-plugin:builtin.dev-toolbox'
      else if (code === 'KeyA') action = 'open-plugin:builtin.screenshot-pin'
      else if (code === 'KeyP') action = 'open-plugin-center'
      else if (code === 'KeyD') action = 'open-daily-note'
      else if (code === 'KeyS') action = 'sync-now'
    } else if (!input.shift && !input.alt) {
      if (code === 'KeyK') action = 'quick-search'
      else if (code === 'KeyN') action = 'new-note'
      else if (code === 'Comma') action = 'open-settings'
      else if (code === 'Slash') action = 'open-shortcuts'
      else if (code === 'Backslash') action = 'toggle-zen'
      else if (code === 'KeyJ') action = 'toggle-ai'
      else if (code === 'Digit1') action = 'view-edit'
      else if (code === 'Digit2') action = 'view-split'
      else if (code === 'Digit3') action = 'view-preview'
    } else if (!input.shift && input.alt) {
      if (code === 'KeyD') action = 'open-daily-hub'
      else if (code === 'KeyT') action = 'new-from-template'
    }
    if (!action) return
    event.preventDefault()
    win.webContents.send('menu:action', action)
  })
}

function attachWidgetWindowInputShortcuts(win: BrowserWindow): void {
  const isMac = process.platform === 'darwin'
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return
    const mod = isMac ? input.meta && !input.control : input.control && !input.meta
    if (!mod || input.alt) return
    if (globalShortcutManager?.isPaused()) return
    const code = input.code
    let action: string | null = null
    if (!input.shift) {
      if (code === 'Digit1') action = 'widget-tab-tasks'
      else if (code === 'Digit2') action = 'widget-tab-memo'
      else if (code === 'Digit3') action = 'widget-tab-focus'
      else if (code === 'KeyN') action = 'widget-quick-add'
    } else {
      if (code === 'KeyP') action = 'widget-toggle-pin'
      else if (code === 'KeyM') action = 'widget-toggle-mini'
    }
    if (!action) return
    event.preventDefault()
    win.webContents.send('menu:action', action)
  })
}

function buildAppMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const, label: '关于 MarkVault' },
              { type: 'separator' as const },
              {
                label: '偏好设置…',
                accelerator: 'CmdOrCtrl+,',
                click: () => sendMenuActionToMainWindow('open-settings')
              },
              { type: 'separator' as const },
              { role: 'hide' as const, label: '隐藏 MarkVault' },
              { role: 'hideOthers' as const, label: '隐藏其他' },
              { role: 'unhide' as const, label: '全部显示' },
              { type: 'separator' as const },
              { role: 'quit' as const, label: '退出 MarkVault' }
            ]
          }
        ]
      : []),
    {
      label: '文件',
      submenu: [
        {
          label: '新建笔记',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            if (!sendToWidget('widget-quick-add')) {
              sendMenuActionToMainWindow('new-note')
            }
          }
        },
        {
          label: '今日日记',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => sendMenuActionToMainWindow('open-daily-note')
        },
        {
          label: '日程与提醒',
          accelerator: 'CmdOrCtrl+Alt+D',
          click: () => sendMenuActionToMainWindow('open-daily-hub')
        },
        {
          label: '桌面悬浮小工具',
          click: () => toggleWidgetWindow()
        },
        {
          label: '从模板新建…',
          accelerator: 'CmdOrCtrl+Alt+T',
          click: () => sendMenuActionToMainWindow('new-from-template')
        },
        {
          label: '全库搜索',
          accelerator: 'CmdOrCtrl+K',
          click: () => sendMenuActionToMainWindow('quick-search')
        },
        { type: 'separator' },
        {
          label: '导入文件…',
          click: () => sendMenuActionToMainWindow('import-any')
        },
        {
          label: '导入 Markdown 文件夹…',
          click: () => sendMenuActionToMainWindow('import-md-folder')
        },
        {
          label: '导入 ZIP 文件夹…',
          click: () => sendMenuActionToMainWindow('import-zip-folder')
        },
        { type: 'separator' },
        {
          label: '导出',
          submenu: [
            {
              label: '导出 Markdown (.md)…',
              click: () => sendMenuActionToMainWindow('export-md')
            },
            {
              label: '导出 Word (.docx)…',
              click: () => sendMenuActionToMainWindow('export-docx')
            },
            {
              label: '导出 PDF (.pdf)…',
              click: () => sendMenuActionToMainWindow('export-pdf')
            }
          ]
        },
        ...(!isMac
          ? [
              { type: 'separator' as const },
              {
                label: '设置…',
                accelerator: 'CmdOrCtrl+,',
                click: () => sendMenuActionToMainWindow('open-settings')
              },
              { role: 'quit' as const, label: '退出' }
            ]
          : [])
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '显示',
      submenu: [
        {
          label: '写作视图',
          accelerator: 'CmdOrCtrl+1',
          click: () => {
            if (!sendToWidget('widget-tab-tasks')) {
              sendMenuActionToMainWindow('view-edit')
            }
          }
        },
        {
          label: '源码视图',
          accelerator: 'CmdOrCtrl+2',
          click: () => {
            if (!sendToWidget('widget-tab-memo')) {
              sendMenuActionToMainWindow('view-split')
            }
          }
        },
        {
          label: '阅读视图',
          accelerator: 'CmdOrCtrl+3',
          click: () => {
            if (!sendToWidget('widget-tab-focus')) {
              sendMenuActionToMainWindow('view-preview')
            }
          }
        },
        { type: 'separator' },
        {
          label: '收起 / 展开侧边栏',
          accelerator: 'CmdOrCtrl+\\',
          click: () => sendMenuActionToMainWindow('toggle-zen')
        },
        {
          label: 'AI 写作助手',
          accelerator: 'CmdOrCtrl+J',
          click: () => sendMenuActionToMainWindow('toggle-ai')
        },
        {
          label: '切换浅色 / 深色外观',
          click: () => sendMenuActionToMainWindow('toggle-theme')
        },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小', accelerator: 'CmdOrCtrl+Shift+0' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '进入全屏幕' },
        { type: 'separator' },
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' }
      ]
    },
    {
      label: '插件',
      submenu: [
        ...(pluginStore
          ? pluginStore
              .listPlugins()
              .filter((p) => p.enabled)
              .map<Electron.MenuItemConstructorOptions>((p) => ({
                label: `${p.manifest.name}${getPluginGlobalHint(p.manifest.id)}`,
                accelerator: p.manifest.shortcut
                  ? p.manifest.shortcut.replace(/^Mod\+/i, 'CmdOrCtrl+')
                  : undefined,
                click: () => openPluginPreferActiveContext(p.manifest.id)
              }))
          : []),
        { type: 'separator' },
        {
          label: '插件中心（管理与在线市场）…',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => {
            if (!sendToWidget('widget-toggle-pin')) {
              openPluginPreferActiveContext('__plugin-center__')
            }
          }
        },
        {
          label: '从本地安装插件 (.json / .js)…',
          click: () => sendMenuActionToMainWindow('install-plugin-file')
        }
      ]
    },
    {
      label: '同步',
      submenu: [
        {
          label: '立即同步',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendMenuActionToMainWindow('sync-now')
        },
        {
          label: '暂停 / 恢复同步',
          click: () => sendMenuActionToMainWindow('toggle-sync-pause')
        },
        { type: 'separator' },
        {
          label: '查看同步日志…',
          click: () => sendMenuActionToMainWindow('open-sync-logs')
        }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'close', label: '关闭窗口', accelerator: 'CmdOrCtrl+Shift+W' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '快捷键说明',
          accelerator: 'CmdOrCtrl+/',
          click: () => sendMenuActionToMainWindow('open-shortcuts')
        },
        {
          label: '使用指南',
          click: () => sendMenuActionToMainWindow('open-help')
        }
      ]
    }
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

function createWindow(): void {
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'MarkVault',
    acceptFirstMouse: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#152536' : '#fcfdff',
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 16, y: 15 }
        }
      : {
          autoHideMenuBar: false
        }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    mainWindow?.focus()
  })

  mainWindow.on('focus', () => {
    activeSync?.notifyWindowFocus()
    memoryManager?.cancelBackgroundTrim()
    globalShortcutManager?.refreshHighPriorityStatus()
  })
  mainWindow.on('show', () => {
    memoryManager?.cancelBackgroundTrim()
  })
  mainWindow.on('hide', () => {
    memoryManager?.notifyWindowBackgrounded()
  })
  mainWindow.on('minimize', () => {
    memoryManager?.notifyWindowBackgrounded()
  })
  const mainWcId = mainWindow.webContents.id
  mainWindow.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame) {
      screenshotService?.clearSubscribersForWebContents(mainWcId)
    }
  })
  mainWindow.on('closed', () => {
    screenshotService?.clearSubscribersForWebContents(mainWcId)
  })

  // Keep mainWindow alive & hidden when user closes the window (not Cmd+Q / Quit),
  // so reopening from Dock/Tray is instant with zero reload or page jump while
  // MemoryManager automatically trims idle caches in the background.
  let closeFlushDone = false
  mainWindow.on('close', (event) => {
    const keepHidden =
      !isQuitting &&
      appTray &&
      !appTray.isDestroyed() &&
      (process.platform === 'darwin' || Boolean(screenshotService?.getConfig().keepInTrayOnClose))
    if (keepHidden) {
      event.preventDefault()
      if (process.platform === 'darwin' && mainWindow?.isFullScreen()) {
        mainWindow.once('leave-full-screen', () => {
          if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.hide()
          }
        })
        mainWindow.setFullScreen(false)
      } else {
        mainWindow?.hide()
      }
      return
    }
    if (!isQuitting && !closeFlushDone && activeDb && mainWindow && !mainWindow.isDestroyed()) {
      event.preventDefault()
      closeFlushDone = true
      const win = mainWindow
      void Promise.race([
        requestRendererFlush().catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 1_500))
      ]).finally(() => {
        if (!win.isDestroyed()) win.close()
      })
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    if (process.platform !== 'darwin' && !isQuitting) {
      app.quit()
    }
  })

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDesc) => {
    console.error('Renderer failed to load:', errorCode, errorDesc)
    mainWindow?.show()
  })
  attachMainWindowInputShortcuts(mainWindow)

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devEntry = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    if (devEntry && targetUrl.startsWith(devEntry)) return
    if (targetUrl.startsWith('file://')) return
    event.preventDefault()
    try {
      const { protocol } = new URL(targetUrl)
      if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') {
        void shell.openExternal(targetUrl).catch(() => undefined)
      }
    } catch {
      // ignore malformed URL
    }
  })
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (!isAllowedWebToolSubframe(event)) {
      event.preventDefault()
    }
  })
  mainWindow.webContents.on('will-redirect', (event) => {
    if (!isAllowedWebToolSubframe(event)) {
      event.preventDefault()
    }
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const scheme = URL.parse(url)?.protocol
    if (scheme === 'https:' || scheme === 'http:' || scheme === 'mailto:') {
      void shell.openExternal(url).catch(() => undefined)
    }
    return { action: 'deny' }
  })

  const devUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  rendererEntryUrl = new URL(devUrl || pathToFileURL(path.join(__dirname, '../renderer/index.html'))).href
  void mainWindow.loadURL(rendererEntryUrl)
}

function isAppRenderer(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  if (!frame) return false
  const expectedBase = rendererEntryUrl.split('#', 1)[0]
  if (frame.url.split('#', 1)[0] !== expectedBase) return false

  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    event.sender === mainWindow.webContents &&
    frame === mainWindow.webContents.mainFrame
  ) {
    return true
  }
  if (
    widgetWindow &&
    !widgetWindow.isDestroyed() &&
    event.sender === widgetWindow.webContents &&
    frame === widgetWindow.webContents.mainFrame
  ) {
    return true
  }
  if (
    alertWindow &&
    !alertWindow.isDestroyed() &&
    event.sender === alertWindow.webContents &&
    frame === alertWindow.webContents.mainFrame
  ) {
    return true
  }
  if (screenshotService?.isOwnedWebContents(event.sender, frame)) {
    return true
  }
  if (isStandalonePluginWebContents(event.sender, frame)) {
    return true
  }
  return false
}

function registerIpcHandlers(): void {
  const handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isAppRenderer(event)) throw new Error('此页面无权访问 MarkVault')
      return listener(event, ...args)
    })
  }
  // ==================== App & Vault ====================
  handle('app:get-config', () => configStore.getAppConfig())

  handle('app:set-theme', (_e, theme: ThemeMode) => {
    configStore.setTheme(theme)
    nativeTheme.themeSource = theme
    const updated = configStore.getAppConfig()
    sendToAllWindows('theme:changed', theme)
    return updated
  })

  handle('app:set-device-name', (_e, name: string) => {
    configStore.setDeviceName(name)
    return configStore.getAppConfig()
  })

  handle('app:get-memory-stats', () => {
    if (!memoryManager) throw new Error('内存管理服务尚未就绪')
    return memoryManager.getStats()
  })

  handle(
    'app:release-memory',
    (_e, mode?: MemoryReleaseMode, target?: MemoryReleaseTarget) => {
      if (!memoryManager) throw new Error('内存管理服务尚未就绪')
      const safeMode: MemoryReleaseMode = mode === 'gentle' ? 'gentle' : 'deep'
      const allowedTargets: ReadonlySet<MemoryReleaseTarget> = new Set([
        'all',
        'renderer',
        'sqlite',
        'screenshots',
        'workers',
        'chromium'
      ])
      const safeTarget: MemoryReleaseTarget =
        target && allowedTargets.has(target) ? target : 'all'
      return memoryManager.release(safeMode, 'manual', safeTarget)
    }
  )

  handle('app:set-memory-policy', (_e, policy: MemoryPolicy) => {
    if (!memoryManager) throw new Error('内存管理服务尚未就绪')
    const saved = configStore.setMemoryPolicy(policy)
    return memoryManager.setPolicy(saved)
  })

  handle('vault:open', (_e, vaultPath: string) => openVault(vaultPath))

  handle('vault:pick-folder', async (e, title = '选择笔记仓库文件夹') => {
    const res = await showOpenDialogSafe(e.sender, {
      title,
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  handle('vault:close', async () => {
    await runSerializedVaultLifecycle(() => closeActiveVaultAsync())
    configStore.setCurrentVaultPath(null)
    return true
  })

  handle('vault:open-in-os', () => {
    const db = requireDb()
    void shell.openPath(db.paths.root)
    return true
  })

  handle('vault:light-stats', () => requireDb().getLightStats())

  handle('vault:stats', () => requireDb().getStats())

  handle('vault:cleanup-orphans', () =>
    runDbWrite(() => {
      const db = requireDb()
      const res = db.cleanupOrphanAttachments()
      if (res.removedFiles > 0) activeSync?.notifyLocalChange()
      return res
    })
  )

  handle('vault:health-check', () => requireDb().runHealthCheck())

  handle('vault:list-backups', () => requireDb().listLocalBackups())

  handle('vault:create-backup', () => requireDb().createLocalBackup('manual'))

  handle('vault:export-sqlite-backup', async (e) => {
    const initialDb = requireDb()
    const res = await showSaveDialogSafe(e.sender, {
      title: '导出 SQLite 完整安全备份',
      defaultPath: `markvault-backup-${new Date().toISOString().slice(0, 10)}.sqlite`,
      filters: [{ name: 'SQLite 数据库备份', extensions: ['sqlite', 'db'] }]
    })
    if (res.canceled || !res.filePath) return null
    return requireSameDb(initialDb).exportDatabaseBackup(res.filePath)
  })

  handle('vault:restore-sqlite-backup', async (e, specificPath?: string) => {
    const initialDb = requireDb()
    let targetPath = specificPath
    if (!targetPath) {
      const res = await showOpenDialogSafe(e.sender, {
        title: '选择要恢复的 SQLite 备份文件',
        properties: ['openFile'],
        filters: [{ name: 'SQLite 备份文件', extensions: ['sqlite', 'db'] }]
      })
      if (res.canceled || res.filePaths.length === 0) return null
      targetPath = res.filePaths[0]
    }
    if (activeSync?.getStatus().state === 'syncing') {
      throw new Error('正在同步中，请等待同步完成后再恢复备份')
    }
    await activeWriteGate.withExclusive(() => {
      const db = requireSameDb(initialDb)
      db.restoreFromSqliteBackup(targetPath!)
      activeSync?.notifyLocalChange()
    })
    activeReminderScheduler?.rearm()
    sendToRenderer('vault:reloaded', { changedNoteIds: [] })
    return { restoredFrom: targetPath }
  })

  // ==================== Folders ====================
  handle('folders:list', () => requireDb().listFolders())

  handle('folders:create', (_e, name: string, parentId: string | null) =>
    runDbWrite(() => {
      const folder = requireDb().createFolder(name, parentId)
      activeSync?.notifyLocalChange()
      return folder
    })
  )

  handle('folders:rename', (_e, id: string, name: string) =>
    runDbWrite(() => {
      const folder = requireDb().renameFolder(id, name)
      activeSync?.notifyLocalChange()
      return folder
    })
  )

  handle('folders:delete', (_e, id: string) =>
    runDbWrite(() => {
      requireDb().deleteFolder(id)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  // ==================== Notes ====================
  handle('notes:list', (_e, filter: NoteQueryFilter) => requireDb().listNotes(filter))

  handle('notes:get', (_e, id: string) => redactNoteIfLocked(requireDb().getNote(id)))

  handle(
    'notes:create',
    (_e, input: { folderId?: string | null; title?: string; contentMd?: string }) =>
      runDbWrite(() => {
        const note = requireDb().createNote(input)
        activeSync?.notifyLocalChange()
        return note
      })
  )

  handle('notes:update', (_e, id: string, patch: NoteUpdatePatch) =>
    runDbWrite(() => {
      const db = requireDb()
      if (patch.contentMd !== undefined || patch.title !== undefined || patch.isLocked !== undefined) {
        assertNoteUnlocked(db, id)
      }
      const note = db.updateNote(id, patch)
      activeSync?.notifyLocalChange()
      return redactNoteIfLocked(note)!
    })
  )

  handle(
    'notes:update-checked',
    (_e, id: string, patch: NoteUpdatePatch, baseRevision?: number) =>
      runDbWrite(() => {
        const db = requireDb()
        if (patch.contentMd !== undefined || patch.title !== undefined || patch.isLocked !== undefined) {
          assertNoteUnlocked(db, id)
        }
        const res = db.updateNoteChecked(id, patch, baseRevision)
        activeSync?.notifyLocalChange()
        if (res.status === 'ok' && res.updatedWikiLinkNoteIds && res.updatedWikiLinkNoteIds.length > 0) {
          sendToAllWindows('vault:reloaded', {
            changedNoteIds: res.updatedWikiLinkNoteIds,
            localSource: true
          })
        }
        if (res.status === 'ok') {
          return { ...res, note: redactNoteIfLocked(res.note)! }
        }
        return {
          ...res,
          note: redactNoteIfLocked(res.note)!,
          conflictCopy: redactNoteIfLocked(res.conflictCopy)!
        }
      })
  )

  handle('notes:delete', (_e, id: string) =>
    runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, id)
      db.softDeleteNote(id)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  handle('notes:restore', (_e, id: string) =>
    runDbWrite(() => {
      const note = requireDb().restoreNote(id)
      activeSync?.notifyLocalChange()
      return redactNoteIfLocked(note)
    })
  )

  handle('notes:empty-trash', () =>
    runDbWrite(() => {
      const count = requireDb().emptyTrash()
      if (count > 0) activeSync?.notifyLocalChange()
      return count
    })
  )

  handle(
    'notes:resolve-conflict',
    (_e, conflictNoteId: string, action: 'keep_as_normal' | 'delete') =>
      runDbWrite(() => {
        requireDb().resolveConflictCopy(conflictNoteId, action)
        activeSync?.notifyLocalChange()
        return true
      })
  )

  handle('conflict:get-pair', (_e, copyId: string) =>
    requireDb().getConflictPair(copyId)
  )

  handle('conflict:resolve', (_e, copyId: string, resolution: ConflictResolution) =>
    runDbWrite(() => {
      const note = requireDb().resolveConflictPair(copyId, resolution)
      activeSync?.notifyLocalChange()
      return note
    })
  )

  handle('shell:show-item-in-folder', (_e, filePath: string) => {
    shell.showItemInFolder(filePath)
    return true
  })

  handle('notes:search', (_e, query: string) => requireDb().searchNotes(query))

  handle('notes:duplicate', (_e, id: string) =>
    runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, id)
      const copy = db.duplicateNote(id)
      activeSync?.notifyLocalChange()
      return redactNoteIfLocked(copy)!
    })
  )

  handle('notes:backlinks', (_e, noteId: string) => requireDb().getBacklinks(noteId))

  handle('notes:preview-by-title', (_e, title: string) => requireDb().previewNoteByTitle(title))

  handle('notes:open-or-create-by-title', (_e, title: string, folderId: string | null) =>
    runDbWrite(() => {
      const db = requireDb()
      const existing = db.findNoteByTitle(title)
      if (existing) return { note: redactNoteIfLocked(existing)!, created: false }
      const created = db.createNote({
        folderId,
        title: title.trim() || '无标题笔记',
        contentMd: `# ${title.trim()}\n\n`
      })
      activeSync?.notifyLocalChange()
      return { note: created, created: true }
    })
  )

  // ==================== Note Privacy Lock ====================
  handle('lock:get-status', () => requireDb().getLockStatus(lockSessionUnlocked))

  handle('lock:setup-password', (_e, password: string, hint = '') =>
    runDbWrite(() => {
      const db = requireDb()
      if (db.hasLockPassword()) {
        throw new Error('已设置过锁密码，请在设置中修改')
      }
      db.setLockPassword(password, hint)
      activeSync?.notifyLocalChange()
      const status = db.getLockStatus(lockSessionUnlocked)
      broadcastLockState()
      return status
    })
  )

  handle('lock:change-password', (_e, oldPassword: string, newPassword: string, hint?: string) =>
    runDbWrite(() => {
      const db = requireDb()
      const ok = db.changeLockPassword(oldPassword, newPassword, hint)
      if (ok) {
        activeSync?.notifyLocalChange()
        broadcastLockState()
      }
      return { ok, status: db.getLockStatus(lockSessionUnlocked) }
    })
  )

  handle('lock:clear-password', (_e, password: string) =>
    runDbWrite(() => {
      const db = requireDb()
      const res = db.clearLockPassword(password)
      if (res.ok) {
        lockSessionUnlocked = false
        activeSync?.notifyLocalChange()
        broadcastLockState()
        sendToAllWindows('vault:reloaded', { changedNoteIds: [], localSource: true })
      }
      return { ...res, status: db.getLockStatus(lockSessionUnlocked) }
    })
  )

  handle('lock:unlock-session', (_e, password: string) => {
    const db = requireDb()
    const ok = db.verifyLockPassword(password)
    if (ok) {
      lockSessionUnlocked = true
      broadcastLockState()
    }
    return { ok, status: db.getLockStatus(lockSessionUnlocked) }
  })

  handle('lock:relock-session', () => {
    const db = requireDb()
    lockSessionUnlocked = false
    const status = db.getLockStatus(false)
    broadcastLockState()
    return status
  })

  handle('lock:set-note-locked', (_e, noteId: string, locked: boolean) =>
    runDbWrite(() => {
      const db = requireDb()
      if (!locked) {
        assertNoteUnlocked(db, noteId)
      }
      const updated = db.setNoteLocked(noteId, locked)
      if (locked) {
        // Engage lock immediately for instant visual & privacy protection
        lockSessionUnlocked = false
      }
      activeSync?.notifyLocalChange()
      const status = db.getLockStatus(lockSessionUnlocked)
      broadcastLockState()
      return { note: redactNoteIfLocked(updated)!, status }
    })
  )

  handle(
    'clipboard:write-styled',
    async (_e, html: string, text: string, theme: PublishTheme = 'apple', title?: string) => {
      const db = activeDb
      const resolvePublishImg = (rawSrc: string): string | null => {
        const cleaned = rawSrc
          .trim()
          .replace(/^vault-asset:\/\/vault\//i, '')
          .replace(/^\.\//, '')
        if (/^https?:\/\//i.test(cleaned) || /^data:image\//i.test(cleaned)) {
          return cleaned
        }
        if (db && cleaned.startsWith('assets/')) {
          try {
            const absPath = resolveVaultAssetPath(db.paths.root, cleaned)
            if (absPath && fs.existsSync(absPath)) {
              const stat = fs.statSync(absPath)
              if (stat.size <= 4 * 1024 * 1024) {
                const ext = path.extname(absPath).slice(1).toLowerCase()
                const mime = mimeTypeFromExt(ext)
                const b64 = fs.readFileSync(absPath).toString('base64')
                return `data:${mime};base64,${b64}`
              }
            }
          } catch {
            // Fall back to removing broken local reference
          }
          return null
        }
        return null
      }
      const [{ sanitizeNoteHtml }, { buildStyledPublishHtml }] = await Promise.all([
        loadNoteHtml(),
        loadPublishHtml()
      ])
      const safeHtml = sanitizeNoteHtml(html, { resolveImageSrc: resolvePublishImg })
      const styledHtml = buildStyledPublishHtml(safeHtml, theme, title)
      await clipboard.write([
        new ClipboardItem({
          'text/html': styledHtml,
          'text/plain': text
        })
      ])
      return true
    }
  )

  handle('notes:list-versions', (_e, noteId: string) => {
    const db = requireDb()
    assertNoteUnlocked(db, noteId)
    return db.listNoteVersions(noteId)
  })
  handle('notes:list-versions-meta', (_e, noteId: string, limit?: number) => {
    const db = requireDb()
    assertNoteUnlocked(db, noteId)
    return db.listNoteVersionsMeta(noteId, limit)
  })
  handle('notes:get-version', (_e, versionId: number) => {
    const db = requireDb()
    const version = db.getNoteVersion(versionId)
    if (version) assertNoteUnlocked(db, version.noteId)
    return version
  })

  handle('notes:save-version', (_e, noteId: string, reason?: string) => {
    const db = requireDb()
    assertNoteUnlocked(db, noteId)
    return db.saveManualNoteVersion(noteId, reason)
  })

  handle('notes:restore-version', (_e, noteId: string, versionId: number) =>
    runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, noteId)
      const note = db.restoreNoteVersion(noteId, versionId)
      activeSync?.notifyLocalChange()
      return note
    })
  )

  // ==================== Tags ====================
  handle('tags:list', () => requireDb().listTags())

  handle('tags:create-and-attach', (_e, noteId: string, tagName: string, color?: string) =>
    runDbWrite(() => {
      const db = requireDb()
      const tag = db.createOrGetTag(tagName, color)
      db.addTagToNote(noteId, tag.id)
      activeSync?.notifyLocalChange()
      return tag
    })
  )

  handle('tags:detach', (_e, noteId: string, tagId: string) =>
    runDbWrite(() => {
      requireDb().removeTagFromNote(noteId, tagId)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  handle('tags:rename', (_e, tagId: string, newName: string, color?: string) =>
    runDbWrite(() => {
      const tag = requireDb().renameTag(tagId, newName, color)
      activeSync?.notifyLocalChange()
      return tag
    })
  )

  handle('tags:delete', (_e, tagId: string) =>
    runDbWrite(() => {
      requireDb().deleteTag(tagId)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  // ==================== Attachments (Clipboard Paste / Image Insert) ====================
  handle(
    'attachments:save-buffer',
    (_e, dataBase64: string, originalName: string, mimeType?: string) =>
      runDbWrite(() => {
        const db = requireDb()
        const buf = Buffer.from(dataBase64, 'base64')
        const att = db.saveAttachmentBuffer(buf, originalName, mimeType)
        activeSync?.notifyLocalChange()
        return att
      })
  )

  handle('attachments:pick-and-save', async (e) => {
    const initialDb = requireDb()
    const res = await showOpenDialogSafe(e.sender, {
      title: '选择要插入的图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return []
    return runDbWrite(() => {
      const db = requireSameDb(initialDb)
      const saved = res.filePaths.map((fp) => {
        const buf = fs.readFileSync(fp)
        return db.saveAttachmentBuffer(buf, path.basename(fp))
      })
      activeSync?.notifyLocalChange()
      return saved
    })
  })

  // ==================== Import / Export ====================
  async function runTrackedImport(
    initialLabel: string,
    work: (
      converter: typeof import('./core/converter'),
      onProgress: import('./core/converter').ImportProgressCallback
    ) => Promise<ImportResult>
  ): Promise<ImportResult> {
    const jobId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    let lastEmitAt = 0
    let lastPhase = ''

    const emit = (payload: ImportProgress, force = false) => {
      const now = Date.now()
      if (!force && payload.phase === lastPhase && now - lastEmitAt < 55) return
      lastEmitAt = now
      lastPhase = payload.phase
      sendToRenderer('import:progress', payload)

      if (mainWindow && !mainWindow.isDestroyed()) {
        if (payload.phase === 'done' || payload.phase === 'error') {
          mainWindow.setProgressBar(-1)
        } else if (payload.percent === null) {
          mainWindow.setProgressBar(process.platform === 'darwin' ? 0.08 : 2)
        } else {
          mainWindow.setProgressBar(Math.max(0.02, Math.min(0.99, payload.percent / 100)))
        }
      }
    }

    emit(
      {
        jobId,
        phase: 'preparing',
        label: initialLabel,
        percent: null,
        completed: 0,
        total: 0,
        importedNotes: 0,
        importedFolders: 0,
        extractedImages: 0,
        warningsCount: 0
      },
      true
    )

    try {
      const converter = await loadConverter()
      const out = await runDbWrite(async () => {
        const result = await work(converter, (ev) => {
          emit({ jobId, ...ev }, ev.phase !== lastPhase || (ev.total > 0 && ev.completed === ev.total))
        })
        if (result.importedNotes.length > 0 || result.importedFolders > 0) {
          activeSync?.notifyLocalChange()
        }
        return result
      })

      emit(
        {
          jobId,
          phase: 'done',
          label: out.importedNotes.length > 0 ? '导入完成' : '导入已结束',
          percent: 100,
          completed: out.importedNotes.length,
          total: out.importedNotes.length,
          importedNotes: out.importedNotes.length,
          importedFolders: out.importedFolders,
          extractedImages: out.extractedImages,
          warningsCount: out.warnings.length,
          warnings: out.warnings
        },
        true
      )
      return out
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      emit(
        {
          jobId,
          phase: 'error',
          label: '导入失败',
          percent: 100,
          completed: 0,
          total: 0,
          importedNotes: 0,
          importedFolders: 0,
          extractedImages: 0,
          warningsCount: 1,
          errorMessage: message
        },
        true
      )
      throw err
    } finally {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setProgressBar(-1)
      }
    }
  }

  handle('import:any-dialog', async (e, targetFolderId: string | null) => {
    const initialDb = requireDb()
    const res = await showOpenDialogSafe(e.sender, {
      title: '万能导入：选择文档或 ZIP 文件夹压缩包',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '所有支持的格式',
          extensions: ['docx', 'doc', 'xlsx', 'xls', 'csv', 'tsv', 'pdf', 'html', 'htm', 'rtf', 'md', 'markdown', 'txt', 'zip']
        },
        { name: 'ZIP 文件夹压缩包', extensions: ['zip'] },
        { name: 'Word 文档', extensions: ['docx', 'doc'] },
        { name: 'Excel / CSV 表格', extensions: ['xlsx', 'xls', 'csv', 'tsv'] },
        { name: 'PDF 文档', extensions: ['pdf'] },
        { name: 'HTML / RTF 文档', extensions: ['html', 'htm', 'rtf'] },
        { name: 'Markdown / 纯文本', extensions: ['md', 'markdown', 'txt'] }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runTrackedImport('正在准备导入文件…', ({ importAnySupportedPaths }, onProgress) =>
      importAnySupportedPaths(requireSameDb(initialDb), res.filePaths, targetFolderId, onProgress)
    )
  })

  handle(
    'import:md-folder-dialog',
    async (e, targetFolderId: string | null, localizeRemoteImages = false) => {
      const initialDb = requireDb()
      const res = await showOpenDialogSafe(e.sender, {
        title: '选择包含 Markdown 笔记的文件夹批量导入',
        properties: ['openDirectory']
      })
      if (res.canceled || res.filePaths.length === 0) return null
      return runTrackedImport('正在扫描文件夹…', ({ importMarkdownFolder }, onProgress) =>
        importMarkdownFolder(requireSameDb(initialDb), res.filePaths[0], targetFolderId, {
          localizeRemoteImages,
          onProgress
        })
      )
    }
  )

  handle(
    'import:zip-folder-dialog',
    async (e, targetFolderId: string | null, localizeRemoteImages = false) => {
      const initialDb = requireDb()
      const res = await showOpenDialogSafe(e.sender, {
        title: '选择 ZIP 文件夹压缩包批量导入',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'ZIP 文件夹压缩包', extensions: ['zip'] }]
      })
      if (res.canceled || res.filePaths.length === 0) return null
      return runTrackedImport('正在准备解压压缩包…', ({ importZipFolders }, onProgress) =>
        importZipFolders(requireSameDb(initialDb), res.filePaths, targetFolderId, {
          localizeRemoteImages,
          onProgress
        })
      )
    }
  )

  handle(
    'import:dropped-paths',
    async (_e, filePaths: string[], targetFolderId: string | null) => {
      const initialDb = requireDb()
      return runTrackedImport('正在准备导入拖入内容…', ({ importAnySupportedPaths }, onProgress) =>
        importAnySupportedPaths(requireSameDb(initialDb), filePaths, targetFolderId, onProgress)
      )
    }
  )

  handle(
    'export:note',
    async (e, noteId: string, format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv') => {
      const initialDb = requireDb()
      assertNoteUnlocked(initialDb, noteId)
      const note = initialDb.getNote(noteId)
      if (!note) throw new Error('笔记不存在')
      const baseName = sanitizeFileName(note.title || 'untitled')

      const extMap = {
        md: { ext: 'md', label: 'Markdown 文件' },
        md_zip: { ext: 'zip', label: 'Markdown 打包 (含图片)' },
        docx: { ext: 'docx', label: 'Word 文档' },
        html: { ext: 'html', label: '单文件 HTML' },
        pdf: { ext: 'pdf', label: 'PDF 文档' },
        txt: { ext: 'txt', label: '纯文本文件' },
        csv: { ext: 'csv', label: 'Excel 表格 (CSV)' }
      }
      const meta = extMap[format]

      const res = await showSaveDialogSafe(e.sender, {
        title: `导出为 ${meta.label}`,
        defaultPath: `${baseName}.${meta.ext}`,
        filters: [{ name: meta.label, extensions: [meta.ext] }]
      })
      if (res.canceled || !res.filePath) return null

      const converter = await loadConverter()
      const db = requireSameDb(initialDb)
      if (format === 'md') {
        converter.exportNoteToMarkdownFile(db, noteId, res.filePath, true)
      } else if (format === 'md_zip') {
        await converter.exportToMarkdownZip(db, res.filePath, { noteId })
      } else if (format === 'docx') {
        await converter.exportNoteToDocxFile(db, noteId, res.filePath)
      } else if (format === 'html') {
        converter.exportNoteToHtmlFile(db, noteId, res.filePath)
      } else if (format === 'pdf') {
        const { html } = converter.renderNoteToStandaloneHtml(db, noteId)
        await exportHtmlToPdf(html, res.filePath)
      } else if (format === 'txt') {
        converter.exportNoteToTxtFile(db, noteId, res.filePath)
      } else if (format === 'csv') {
        converter.exportNoteTablesToCsvFile(db, noteId, res.filePath)
      }
      return { filePath: res.filePath }
    }
  )

  handle('export:vault-zip', async (e, folderId: string | null) => {
    const initialDb = requireDb()
    const res = await showSaveDialogSafe(e.sender, {
      title: folderId ? '导出文件夹为 Markdown 压缩包' : '导出全部笔记为 Markdown 压缩包',
      defaultPath: `markvault-export-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    })
    if (res.canceled || !res.filePath) return null
    const { exportToMarkdownZip } = await loadConverter()
    const stats = await exportToMarkdownZip(requireSameDb(initialDb), res.filePath, {
      folderId,
      skipLocked: !lockSessionUnlocked
    })
    return { filePath: res.filePath, ...stats }
  })

  // ==================== Git Sync & New-Computer Restore ====================
  handle('git:get-config', () => {
    const db = requireDb()
    return configStore.getGitConfig(db.paths.root)
  })

  handle('git:update-config', (_e, patch: GitConfigUpdate) => {
    const db = requireDb()
    const updated = configStore.updateGitConfig(db.paths.root, patch)
    activeSync?.onConfigUpdated()
    return updated
  })

  handle(
    'git:test-connection',
    async (
      _e,
      params: {
        remoteUrl: string
        authType: GitAuthType
        username?: string
        token?: string
        gitBinaryPath?: string
      }
    ) => {
      let token = params.token
      if (!token && activeDb) {
        token = configStore.getDecryptedGitToken(activeDb.paths.root)
      }
      return testRemoteGitConnection({ ...params, token })
    }
  )

  ipcMain.on('sync:flush-ack', (event, requestId: string) => {
    if (!isAppRenderer(event)) return
    const resolver = pendingFlushResolvers.get(requestId)
    if (resolver) resolver()
  })

  handle('git:sync-now', async () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.syncNow('manual')
  })

  handle('git:pause', () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.pause()
  })

  handle('git:resume', () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.resume()
  })

  handle('git:status', () => {
    if (!activeSync) {
      return {
        state: 'unconfigured',
        lastSyncedAt: null,
        lastAttemptAt: null,
        nextSyncAt: null,
        nextRetryAt: null,
        retryAttempt: 0,
        ahead: 0,
        behind: 0,
        pendingChanges: false,
        lastError: null,
        conflictCount: 0,
        currentBranch: 'main'
      }
    }
    return activeSync.getStatus()
  })

  handle('git:logs', () => requireDb().listSyncLogs(50))

  handle('git:compress-history', async () => {
    if (!activeSync) throw new Error('尚未打开笔记仓库')
    return activeSync.compressGitHistory()
  })

  handle('git:clone-vault', async (_e, params: CloneVaultParams) => {
    const { vaultPath } = await cloneVaultFromGit(params)
    // Persist the remote config + token right away so new machine is immediately sync-ready!
    configStore.updateGitConfig(vaultPath, {
      remoteUrl: params.remoteUrl,
      branch: params.branch || 'main',
      authType: params.authType,
      username: params.username || '',
      token: params.token,
      gitBinaryPath: params.gitBinaryPath || '',
      autoSyncEnabled: true
    })
    return openVault(vaultPath)
  })

  // ==================== Reminders, Daily Notes & Desktop Floating Widget ====================
  handle('reminders:list', (_e, options?: { includeDone?: boolean }) => {
    if (!activeDb) return []
    return activeDb.listReminders(options)
  })

  handle('reminders:create', async (_e, input: ReminderCreateInput) => {
    const item = await runDbWrite(() => requireDb().createReminder(input))
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:update', async (_e, id: string, patch: ReminderUpdatePatch) => {
    const item = await runDbWrite(() => requireDb().updateReminder(id, patch))
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:toggle-done', async (_e, id: string, done?: boolean) => {
    const item = await runDbWrite(() => requireDb().toggleReminderDone(id, done))
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:snooze', async (_e, id: string, minutes: number) => {
    const item = await runDbWrite(() => requireDb().snoozeReminder(id, minutes))
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:delete', async (_e, id: string) => {
    const ok = await runDbWrite(() => requireDb().deleteReminder(id))
    notifyRemindersMutated(true)
    return ok
  })

  handle('daily:summary', (_e, dateKey?: string) => {
    if (!activeDb) return null
    return activeDb.getDailySummary(dateKey)
  })

  handle('daily:open-or-create', async (_e, dateKey?: string) => {
    const res = await runDbWrite(() => requireDb().openOrCreateDailyNote(dateKey))
    if (res.created) {
      activeSync?.notifyLocalChange()
      sendToAllWindows('vault:reloaded', { changedNoteIds: [res.note.id], localSource: true })
    }
    sendToAllWindows('reminders:changed')
    return res
  })

  handle('daily:append-memo', async (_e, text: string, dateKey?: string) => {
    const res = await runDbWrite(() => requireDb().appendDailyMemo(text, dateKey))
    activeSync?.notifyLocalChange()
    sendToAllWindows('vault:reloaded', { changedNoteIds: [res.note.id], localSource: true })
    sendToAllWindows('reminders:changed')
    return res
  })

  handle('widget:get-state', () => getWidgetState())
  handle('widget:update-settings', (_event, patch: { shortcut?: string; autoHide?: boolean }) => updateWidgetPreferences(patch))
  handle('widget:open', () => openWidgetWindow({ forceCompact: false }))
  handle('widget:close', () => closeWidgetWindow())
  handle('widget:toggle', () => toggleWidgetWindow())
  handle('widget:set-pinned', (_e, pinned: boolean) => setWidgetAlwaysOnTop(Boolean(pinned)))
  handle('widget:set-compact', (_e, compact: boolean) => setWidgetCompact(Boolean(compact)))
  handle('widget:dock-to-tray', () => dockWidgetToTray())

  handle('widget:show-main', (_e, noteId?: string | null) => {
    ensureMainWindow(true)
    if (noteId) {
      sendToRenderer('app:open-note', noteId)
    }
    return true
  })

  // Notification preferences, test alert, floating alert queue & OS settings
  handle('notifications:get-prefs', () => configStore.getNotificationPreferences())
  handle('notifications:set-prefs', (_e, patch: Partial<NotificationPreferences>) => {
    const next = configStore.updateNotificationPreferences(patch)
    sendToAllWindows('notifications:prefs-changed', next)
    return next
  })
  handle('notifications:test', () => {
    const prefs = configStore.getNotificationPreferences()
    const osNotifName =
      process.platform === 'darwin' ? 'macOS 系统通知中心' : 'Windows 系统通知中心'
    const channelHint =
      prefs.systemNotification && prefs.floatingPopup
        ? `${osNotifName} + 桌面强提醒浮窗均已开启`
        : prefs.floatingPopup
          ? '当前已开启桌面强提醒浮窗（不抢焦点）'
          : prefs.systemNotification
            ? `当前仅开启${osNotifName}（若未看到请检查系统通知权限）`
            : '提醒通道均已关闭，请在设置中打开至少一项'
    deliverNotification(
      {
        id: `test-${Date.now()}`,
        kind: 'test',
        title: 'MarkVault 提醒测试成功',
        body: `提醒通道运行正常！${channelHint}`,
        timeLabel: formatTimeNowHm()
      },
      () => openWidgetWindow({ forceCompact: false })
    )
    return true
  })
  handle('notifications:open-os-settings', async () => {
    try {
      if (process.platform === 'darwin') {
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.notifications')
      } else if (process.platform === 'win32') {
        await shell.openExternal('ms-settings:notifications')
      }
      return true
    } catch {
      return false
    }
  })

  handle('alerts:list', () => floatingAlertQueue)
  handle('alerts:dismiss', (_e, alertId?: string) => dismissFloatingAlert(alertId))

  // Main-process backed Focus Timer (survives closing widget window!)
  handle('focus:get-state', () => getFocusTimerState())
  handle(
    'focus:start',
    (_e, options?: { kind?: FocusTimerKind; presetMinutes?: number; label?: string; logToDaily?: boolean }) =>
      startFocusTimer(options)
  )
  handle('focus:pause', () => pauseFocusTimer())
  handle('focus:reset', (_e, presetMinutes?: number) => resetFocusTimer(presetMinutes))
  handle('focus:update-config', (_e, patch: { kind?: FocusTimerKind; presetMinutes?: number; label?: string; logToDaily?: boolean }) =>
    updateFocusConfig(patch)
  )

  // ==================== Vault Insights, Cross-Note Tasks & Custom Templates ====================
  handle('insights:get', (_e, days?: number) => {
    if (!activeDb) return null
    return activeDb.getWritingInsights(days)
  })

  handle('tasks:list', (_e, options?: { includeDone?: boolean; limit?: number }) => {
    if (!activeDb) return []
    return activeDb.listNoteTasks(options)
  })

  handle('tasks:list-note-ids', () => {
    if (!activeDb) return []
    return activeDb.listNoteIdsWithUnfinishedTasks()
  })

  handle('tasks:toggle', async (_e, noteId: string, lineIndex: number) => {
    const updated = await runDbWrite(() => requireDb().toggleNoteTaskLine(noteId, lineIndex))
    if (updated) {
      activeSync?.notifyLocalChange()
      sendToAllWindows('vault:reloaded', { changedNoteIds: [updated.id], localSource: true })
    }
    return updated
  })

  handle('templates:list-custom', () => {
    if (!activeDb) return []
    return activeDb.listCustomTemplates()
  })

  handle('templates:save-from-note', async (_e, noteId: string) => {
    const created = await runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, noteId)
      return db.saveNoteAsTemplate(noteId)
    })
    activeSync?.notifyLocalChange()
    sendToAllWindows('vault:reloaded', { changedNoteIds: [created.id], localSource: true })
    return created
  })

  // ==================== Universal OpenAI-Compatible AI Assistant ====================
  // Use Chromium's net.fetch so AI requests honor macOS/Windows system proxies (e.g. Clash/Mihomo) & OS certs
  const aiNetFetch = (input: string, init?: RequestInit): Promise<Response> =>
    net.fetch(input, init)

  handle('ai:get-config', () => configStore.getAiConfig())
  handle('ai:update-config', (_e, patch: AiConfigUpdate) => {
    const updated = configStore.updateAiConfig(patch)
    sendToAllWindows('ai:config-changed', updated)
    return updated
  })
  handle(
    'ai:fetch-models',
    async (_e, params?: { baseUrl?: string; apiKey?: string; clearApiKey?: boolean }) => {
      const cfg = configStore.getAiConfig()
      const baseUrl = params?.baseUrl?.trim() || cfg.baseUrl
      let apiKey = ''
      if (params?.apiKey !== undefined) {
        apiKey = params.apiKey.trim()
      } else if (!params?.clearApiKey) {
        const targetOrigin = URL.parse(baseUrl)?.origin
        const savedOrigin = URL.parse(cfg.baseUrl)?.origin
        if (targetOrigin && savedOrigin && targetOrigin === savedOrigin) {
          apiKey = configStore.getDecryptedAiApiKey()
        }
      }
      return fetchAiModels({ baseUrl, apiKey, fetchFn: aiNetFetch })
    }
  )
  handle(
    'ai:test-connection',
    async (
      _e,
      params?: { baseUrl?: string; apiKey?: string; model?: string; clearApiKey?: boolean }
    ) => {
      const cfg = configStore.getAiConfig()
      const baseUrl = params?.baseUrl?.trim() || cfg.baseUrl
      const model = params?.model?.trim() || cfg.model
      let apiKey = ''
      if (params?.apiKey !== undefined) {
        apiKey = params.apiKey.trim()
      } else if (!params?.clearApiKey) {
        const targetOrigin = URL.parse(baseUrl)?.origin
        const savedOrigin = URL.parse(cfg.baseUrl)?.origin
        if (targetOrigin && savedOrigin && targetOrigin === savedOrigin) {
          apiKey = configStore.getDecryptedAiApiKey()
        }
      }
      return testAiConnection({ baseUrl, apiKey, model, fetchFn: aiNetFetch })
    }
  )
  handle(
    'ai:stream-chat',
    (event, params: { requestId: string; messages: AiChatMessage[]; temperature?: number }) => {
      const cfg = configStore.getAiConfig()
      const apiKey = configStore.getDecryptedAiApiKey()
      const parsedHost = URL.parse(cfg.baseUrl)?.hostname ?? ''
      const allowKeyless =
        cfg.provider === 'custom' ||
        cfg.provider === 'ollama' ||
        isLocalOrLanHostname(parsedHost)
      if (!allowKeyless && !apiKey) {
        const errEvt: AiStreamEvent = {
          requestId: params.requestId,
          type: 'error',
          error: '尚未配置 AI API Key，请先在「设置 → AI 模型」中填写'
        }
        event.sender.send('ai:stream-event', errEvt)
        return { started: false }
      }

      const prev = activeAiStreams.get(params.requestId)
      if (prev) prev.abort()

      const controller = new AbortController()
      activeAiStreams.set(params.requestId, controller)

      const sender = event.sender
      const abortOnSenderGone = () => {
        try {
          controller.abort()
        } catch {
          // ignore
        }
      }
      sender.once('destroyed', abortOnSenderGone)
      sender.once('did-start-navigation', abortOnSenderGone)

      const messages: AiChatMessage[] =
        params.messages[0]?.role === 'system'
          ? params.messages
          : [{ role: 'system', content: cfg.systemPrompt }, ...params.messages]

      // Coalesce rapid SSE token deltas (~32ms) to reduce IPC messages & renderer re-renders by ~5-10x
      let pendingDelta = ''
      let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null
      const flushPendingDelta = () => {
        if (deltaFlushTimer) {
          clearTimeout(deltaFlushTimer)
          deltaFlushTimer = null
        }
        if (!pendingDelta) return
        const chunk = pendingDelta
        pendingDelta = ''
        if (!event.sender.isDestroyed()) {
          const evt: AiStreamEvent = { requestId: params.requestId, type: 'delta', delta: chunk }
          event.sender.send('ai:stream-event', evt)
        }
      }

      void streamAiChatCompletion({
        baseUrl: cfg.baseUrl,
        apiKey,
        model: cfg.model,
        temperature: params.temperature ?? cfg.temperature,
        messages,
        signal: controller.signal,
        fetchFn: aiNetFetch,
        onDelta: (delta) => {
          pendingDelta += delta
          if (!deltaFlushTimer) {
            deltaFlushTimer = setTimeout(flushPendingDelta, 32)
          }
        }
      })
        .then((fullText) => {
          flushPendingDelta()
          if (!event.sender.isDestroyed()) {
            const evt: AiStreamEvent = { requestId: params.requestId, type: 'done', fullText }
            event.sender.send('ai:stream-event', evt)
          }
        })
        .catch((err) => {
          flushPendingDelta()
          if (!event.sender.isDestroyed()) {
            const evt: AiStreamEvent = {
              requestId: params.requestId,
              type: 'error',
              error: err instanceof Error ? err.message : String(err)
            }
            event.sender.send('ai:stream-event', evt)
          }
        })
        .finally(() => {
          if (!sender.isDestroyed()) {
            sender.removeListener('destroyed', abortOnSenderGone)
            sender.removeListener('did-start-navigation', abortOnSenderGone)
          }
          if (deltaFlushTimer) {
            clearTimeout(deltaFlushTimer)
            deltaFlushTimer = null
          }
          pendingDelta = ''
          if (activeAiStreams.get(params.requestId) === controller) {
            activeAiStreams.delete(params.requestId)
          }
        })

      return { started: true }
    }
  )
  handle('ai:abort', (_e, requestId: string) => {
    const controller = activeAiStreams.get(requestId)
    if (controller) {
      controller.abort()
      activeAiStreams.delete(requestId)
    }
    return true
  })

  // Local & Online Plugin System (Built-in, .mvplugin.json, Boop .js scripts, Online Web Tools & Registries)
  handle('plugins:list', () => pluginStore.listPlugins())
  handle(
    'plugins:run-script',
    (_e, scriptCode: string, input: string, timeoutMs?: number, runKey?: string) =>
      pluginScriptRunner.run(scriptCode, input, timeoutMs, runKey)
  )
  handle('plugins:cancel-script', (_e, runKey?: string) => pluginScriptRunner.cancel(runKey))
  handle(
    'plugins:set-state',
    (_e, id: string, patch: { enabled?: boolean; pinned?: boolean }) => {
      const next = pluginStore.setPluginState(id, patch)
      buildAppMenu()
      sendToAllWindows('plugins:changed')
      return next
    }
  )
  handle('plugins:install-dialog', async (e) => {
    const parentWin =
      BrowserWindow.fromWebContents(e.sender) ??
      (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined)
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '安装本地插件 (.mvplugin.json 或 Boop .js 脚本)',
      properties: ['openFile'],
      filters: [
        { name: 'MarkVault 插件 / Boop 脚本', extensions: ['json', 'js', 'mjs'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = parentWin
      ? await dialog.showOpenDialog(parentWin, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (res.canceled || res.filePaths.length === 0) return null
    const installed = pluginStore.installFromFile(res.filePaths[0])
    buildAppMenu()
    sendToAllWindows('plugins:changed')
    return installed
  })
  handle('plugins:install-manifest', (_e, manifest: PluginManifest) => {
    const installed = pluginStore.installManifest(manifest)
    buildAppMenu()
    sendToAllWindows('plugins:changed')
    return installed
  })
  handle('plugins:install-url', async (_e, url: string) => {
    const installed = await pluginStore.installFromUrl(url)
    buildAppMenu()
    sendToAllWindows('plugins:changed')
    return installed
  })
  handle('plugins:uninstall', (_e, id: string) => {
    const next = pluginStore.uninstallPlugin(id)
    buildAppMenu()
    sendToAllWindows('plugins:changed')
    return next
  })
  handle('plugins:list-registries', () => pluginStore.listRegistries())
  handle('plugins:add-registry', (_e, name: string, url: string) =>
    pluginStore.addRegistry(name, url)
  )
  handle('plugins:remove-registry', (_e, id: string) => pluginStore.removeRegistry(id))
  handle('plugins:fetch-registry', (_e, url: string) => pluginStore.fetchRemoteRegistry(url))
  handle('plugins:export-dialog', async (e, id: string) => {
    const manifest = pluginStore.getPluginManifestForExport(id)
    const defaultName = `${sanitizeFileName(manifest.id)}.mvplugin.json`
    const parentWin =
      BrowserWindow.fromWebContents(e.sender) ??
      (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined)
    const saveOpts: Electron.SaveDialogOptions = {
      title: '导出插件包',
      defaultPath: defaultName,
      filters: [{ name: 'MarkVault 插件包', extensions: ['json'] }]
    }
    const res = parentWin
      ? await dialog.showSaveDialog(parentWin, saveOpts)
      : await dialog.showSaveDialog(saveOpts)
    if (res.canceled || !res.filePath) return null
    fs.writeFileSync(res.filePath, JSON.stringify(manifest, null, 2), 'utf8')
    return { filePath: res.filePath }
  })
  handle('plugins:open-dir', async () => {
    await shell.openPath(pluginStore.installedDir)
    return true
  })

  // Independent Standalone Plugin Windows (never wake mainWindow)
  handle('plugin-window:open', (_e, pluginId: string) => openStandalonePluginWindow(pluginId))
  handle('plugin-window:set-pinned', (e, pinned: boolean) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) return false
    entry.pinned = Boolean(pinned)
    if (entry.spaceRestoreTimer) {
      clearTimeout(entry.spaceRestoreTimer)
      entry.spaceRestoreTimer = null
    }
    if (process.platform === 'darwin') {
      entry.win.setAlwaysOnTop(entry.pinned, entry.pinned ? 'floating' : 'normal')
      entry.win.setVisibleOnAllWorkspaces(entry.pinned, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    } else {
      entry.win.setAlwaysOnTop(entry.pinned)
    }
    return entry.pinned
  })
  handle('plugin-window:toggle-maximize', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) return false
    if (entry.win.isMaximized()) {
      entry.win.unmaximize()
      return false
    }
    entry.win.maximize()
    return true
  })
  handle('plugin-window:close', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return false
    destroyStandalonePluginWindow(entry)
    return true
  })
  handle('plugin-window:consume-edit-payload', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return null
    const payload = entry.pendingEditPayload
    entry.pendingEditPayload = null
    return payload
  })
  ipcMain.on('plugin-window:ready', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) return
    entry.contentPainted = true
    revealStandalonePluginWindowIfReady(entry)
  })
  ipcMain.on('widget:ready', (e) => {
    if (!widgetWindow || widgetWindow.isDestroyed() || widgetWindow.webContents.id !== e.sender.id) return
    widgetContentPainted = true
    revealWidgetWindowIfReady()
  })
  ipcMain.on('alert:ready', (e) => {
    if (!alertWindow || alertWindow.isDestroyed() || alertWindow.webContents.id !== e.sender.id) return
    alertContentPainted = true
    if (alertReadyToShow && !alertRevealed) {
      alertRevealed = true
      if (alertRevealFallbackTimer) {
        clearTimeout(alertRevealFallbackTimer)
        alertRevealFallbackTimer = null
      }
      alertWindow.showInactive()
    }
  })
  ipcMain.on('pin:ready', (_e, pinId: string) => {
    if (typeof pinId === 'string' && pinId) {
      screenshotService?.markPinReady(pinId)
    }
  })
  handle('plugin-window:update-active', (e, nextRawId: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) return { ok: false }
    const nextId = normalizeStandalonePluginId(nextRawId)
    if (nextId === entry.pluginId) return { ok: true }
    const existing = standalonePluginWindows.get(nextId)
    if (existing && existing !== entry && !existing.win.isDestroyed()) {
      showStandalonePluginWindowOnActiveSpace(existing, true)
      return { ok: true, redirected: true }
    }
    standalonePluginWindows.delete(entry.pluginId)
    entry.pluginId = nextId
    entry.label = resolveStandalonePluginLabel(nextId)
    standalonePluginWindows.set(nextId, entry)
    entry.win.setTitle(`${entry.label} — MarkVault`)
    return { ok: true }
  })
  handle('plugin-window:insert-to-main', (_e, markdown: string) => {
    if (!activeDb || !markdown) return false
    const win = ensureMainWindow(true)
    if (!win || win.isDestroyed()) return false
    win.webContents.send('screenshot:insert-markdown', markdown)
    return true
  })

  // Screenshot & Screen-Pin Plugin Service
  const requireScreenshot = (): ScreenshotService => {
    if (!screenshotService) throw new Error('截图服务尚未初始化')
    return screenshotService
  }
  handle('screenshot:get-state', () => requireScreenshot().getState())
  handle(
    'screenshot:update-config',
    (
      _e,
      patch: {
        capturePinShortcut?: string
        clipboardPinShortcut?: string
        hideMainWindow?: boolean
        keepInTrayOnClose?: boolean
      }
    ) => requireScreenshot().updateConfig(patch)
  )
  handle(
    'screenshot:start-capture',
    (_e, options?: { hideMain?: boolean; restoreMainAfter?: boolean; delayMs?: number }) =>
      requireScreenshot().startInteractiveCapture(options)
  )
  handle('capture:get-session', (_e, sessionId?: string) =>
    requireScreenshot().getCaptureSession(sessionId)
  )
  handle('capture:ready', (_e, sessionId?: string) =>
    requireScreenshot().revealCaptureWindow(sessionId)
  )
  handle('capture:focus', (_e, sessionId?: string) =>
    requireScreenshot().focusCaptureWindow(sessionId)
  )
  handle('capture:open-manager', (_e, sessionId?: string) =>
    requireScreenshot().openManagerFromCapture(sessionId)
  )
  handle('capture:cancel', (_e, sessionId?: string) =>
    requireScreenshot().cancelInteractiveCapture(sessionId)
  )
  handle('capture:complete', (_e, input: import('../shared/types').CaptureCompleteInput) =>
    requireScreenshot().completeInteractiveCapture(input)
  )
  handle('capture:copy-text', (_e, text: string) =>
    requireScreenshot().copyTextToClipboard(text)
  )
  handle('screenshot:capture-clipboard', () => requireScreenshot().captureFromClipboard())
  handle('screenshot:pin-clipboard', () => requireScreenshot().pinFromClipboard())
  handle(
    'screenshot:pin-image',
    (_e, input: { dataUrl: string; width?: number; height?: number; updatePinId?: string }) =>
      requireScreenshot().pinImage(input)
  )
  handle('screenshot:copy-data-url', (_e, dataUrl: string) =>
    requireScreenshot().copyDataUrlToClipboard(dataUrl)
  )
  handle('screenshot:save-data-url', (_e, dataUrl: string) =>
    requireScreenshot().saveDataUrlAsPng(dataUrl)
  )
  handle('screenshot:clear-history', () => requireScreenshot().clearHistory())
  handle('pin:get-detail', (_e, id: string) => requireScreenshot().getPinDetail(id))
  handle('pin:zoom', (_e, id: string, zoom: number) => requireScreenshot().zoomPin(id, zoom))
  handle('pin:set-opacity', (_e, id: string, opacity: number) =>
    requireScreenshot().setPinOpacity(id, opacity)
  )
  handle('pin:toggle-collapsed', (_e, id: string) => requireScreenshot().togglePinCollapsed(id))
  handle('pin:rotate', (_e, id: string) => requireScreenshot().rotatePin(id))
  handle('pin:set-click-through', (_e, id: string, enabled: boolean) =>
    requireScreenshot().setPinClickThrough(id, enabled)
  )
  handle('pin:focus', (_e, id: string) => requireScreenshot().focusPin(id))
  handle('pin:copy', (_e, id: string) => requireScreenshot().copyPinToClipboard(id))
  handle('pin:save', (_e, id: string) => requireScreenshot().savePinAsPng(id))
  handle('pin:insert-to-note', (_e, id: string) => requireScreenshot().insertPinToActiveNote(id))
  handle('pin:edit-in-workbench', (_e, id: string) => requireScreenshot().editPinInWorkbench(id))
  handle('pin:show-context-menu', (_e, id: string) => {
    requireScreenshot().showPinContextMenu(id)
    return true
  })
  handle('pin:close', (_e, id: string) => requireScreenshot().closePin(id))
  handle('pin:close-all', () => requireScreenshot().closeAllPins())
  handle('pin:toggle-all-visible', () => requireScreenshot().toggleAllPinsVisible())
  ipcMain.on('pin:move', (e, id: string, x: number, y: number) => {
    if (!isAppRenderer(e)) return
    screenshotService?.movePinWindow(id, x, y)
  })
  ipcMain.on('screenshot:subscribe', (e, subscribed: boolean) => {
    const isMain = Boolean(mainWindow && !mainWindow.isDestroyed() && e.sender.id === mainWindow.webContents.id)
    if (!isMain && !isStandalonePluginWebContents(e.sender)) return
    const active = Boolean(subscribed)
    screenshotService?.setStateSubscribed(active, e.sender.id)
    // Pre-warm standby capture overlay on-demand when entering the screenshot workbench,
    // avoiding an unused ~85 MB Renderer process during normal note-taking startup.
    if (active && pluginStore?.isPluginEnabled('builtin.screenshot-pin')) {
      screenshotService?.prewarmCaptureOverlay()
    }
  })

  // Unified System Global Shortcuts
  const requireGlobalShortcuts = (): GlobalShortcutManager => {
    if (!globalShortcutManager) throw new Error('全局快捷键服务尚未初始化')
    return globalShortcutManager
  }
  handle('shortcuts:get-global', () => requireGlobalShortcuts().getState())
  handle(
    'shortcuts:update-global',
    (_e, id: GlobalShortcutId, patch: GlobalShortcutUpdatePatch) =>
      requireGlobalShortcuts().updateItem(id, patch)
  )
  handle('shortcuts:apply-prefix', (_e, prefix: GlobalShortcutPrefix) =>
    requireGlobalShortcuts().applyPrefixPreset(prefix)
  )
  handle('shortcuts:reset-global', () => requireGlobalShortcuts().resetDefaults())
  handle('shortcuts:set-paused', (_e, paused: boolean) =>
    requireGlobalShortcuts().setPaused(paused)
  )
  handle('shortcuts:trigger-global', (_e, id: GlobalShortcutId) =>
    requireGlobalShortcuts().trigger(id)
  )
  handle('shortcuts:set-high-priority', (_e, enabled: boolean) =>
    requireGlobalShortcuts().setHighPriorityEnabled(enabled)
  )
  handle('shortcuts:reclaim-global', () => requireGlobalShortcuts().reclaimAll())
  handle('shortcuts:request-accessibility', async () => {
    if (process.platform === 'darwin') {
      try {
        systemPreferences.isTrustedAccessibilityClient(true)
      } catch {
        // ignore
      }
      await shell
        .openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
        .catch(() => undefined)
      globalShortcutManager?.refreshHighPriorityStatus()
    }
    return requireGlobalShortcuts().getState()
  })
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    ensureMainWindow(true)
  })
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  configStore = new ConfigStore(app.getPath('userData'), createOsCryptoAdapter())
  pluginStore = new PluginStore(app.getPath('userData'))
  screenshotService = new ScreenshotService({
    userDataDir: app.getPath('userData'),
    preloadPath: path.join(__dirname, '../preload/index.js'),
    getRendererEntryUrl: () => rendererEntryUrl,
    getMainWindow: () => mainWindow,
    ensureMainWindow: (focus = true) => {
      ensureMainWindow(focus)
    },
    onStateChanged: () => {
      // Tray context menu is constructed dynamically on right-click; no need to query SQLite reminders on every pin event
    },
    hasActiveVault: () => Boolean(activeDb),
    saveAttachmentPng: async (buf, fileName) => {
      if (!activeDb) return null
      return runDbWrite(() => {
        const att = requireDb().saveAttachmentBuffer(buf, fileName, 'image/png')
        activeSync?.notifyLocalChange()
        return { relPath: att.relPath }
      })
    },
    onInsertMarkdownToMain: (markdown) => {
      const win = ensureMainWindow(true)
      if (win && !win.isDestroyed()) {
        win.webContents.send('screenshot:insert-markdown', markdown)
      }
    },
    onEditInWorkbench: (payload) => {
      openStandalonePluginWindow('builtin.screenshot-pin:manager', { editPayload: payload })
    },
    onOpenManager: () => {
      openStandalonePluginWindow('builtin.screenshot-pin:manager')
    },
    hideWidgetForCapture: () => hideWidgetForCapture(),
    restoreWidgetAfterCapture: () => restoreWidgetAfterCapture(),
    manageGlobalShortcuts: false,
    onShortcutConfigChanged: (patch) => {
      if (!globalShortcutManager) return
      if (patch.capturePinShortcut) {
        globalShortcutManager.syncExternalAccelerator('screenshotCapture', patch.capturePinShortcut)
      }
      if (patch.clipboardPinShortcut) {
        globalShortcutManager.syncExternalAccelerator('screenshotPinClipboard', patch.clipboardPinShortcut)
      }
    },
    onNotify: (title, body) => {
      deliverNotification({
        id: `shot-${Date.now()}`,
        kind: 'system',
        title,
        body,
        timeLabel: formatTimeNowHm()
      })
    }
  })

  const initialShotCfg = screenshotService.getConfig()
  const macTapHelperPath = resolveMacEventTapHelperPath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath()
  })
  const macEventTap =
    process.platform === 'darwin'
      ? new MacEventTapBridge({
          helperPath: macTapHelperPath,
          onTriggered: (id) => globalShortcutManager?.handleTapTriggered(id),
          onStatusChanged: () => {
            globalShortcutManager?.handleTapStatusChanged()
          }
        })
      : undefined

  globalShortcutManager = new GlobalShortcutManager({
    userDataDir: app.getPath('userData'),
    platform: process.platform,
    initialOverrides: {
      screenshotCapture: initialShotCfg.capturePinShortcut,
      screenshotPinClipboard: initialShotCfg.clipboardPinShortcut,
      toggleWidget: configStore.getWidgetBounds().shortcut
    },
    registerAccelerator: (accelerator, callback) => globalShortcut.register(accelerator, callback),
    unregisterAccelerator: (accelerator) => globalShortcut.unregister(accelerator),
    onTrigger: (id) => triggerGlobalShortcutAction(id),
    onChanged: (state) => syncExternalGlobalShortcutState(state),
    isAccessibilityTrusted: () =>
      process.platform === 'darwin'
        ? systemPreferences.isTrustedAccessibilityClient(false)
        : false,
    highPriorityTap: macEventTap
  })

  const applyMemoryPolicyProfile = (profile: MemoryPolicyProfile): void => {
    activeSync?.setWorkerIdleTerminateMs(profile.workerIdleTerminateMs)
    pluginScriptRunner.setIdleTerminateMs(
      Math.max(10_000, Math.round(profile.workerIdleTerminateMs * 0.67))
    )
    screenshotService?.setHistoryBudget(profile.screenshotMaxItems, profile.screenshotMaxBytes)
  }

  const resolveProcessRoles = (): Map<number, string> => {
    const roles = screenshotService?.getProcessRoleMap() ?? new Map<number, string>()
    try {
      roles.set(process.pid, '主进程')
      if (mainWindow && !mainWindow.isDestroyed()) {
        const pid = mainWindow.webContents.getOSProcessId()
        if (pid > 0) roles.set(pid, '主窗口渲染')
      }
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        const pid = widgetWindow.webContents.getOSProcessId()
        if (pid > 0) roles.set(pid, '桌面小工具')
      }
      if (alertWindow && !alertWindow.isDestroyed()) {
        const pid = alertWindow.webContents.getOSProcessId()
        if (pid > 0) roles.set(pid, '提醒弹窗')
      }
      for (const entry of standalonePluginWindows.values()) {
        if (!entry.win.isDestroyed()) {
          const pid = entry.win.webContents.getOSProcessId()
          if (pid > 0) roles.set(pid, `独立插件：${entry.label}`)
        }
      }
    } catch {
      // ignore closing window
    }
    return roles
  }

  memoryManager = new MemoryManager({
    initialPolicy: configStore.getMemoryPolicy(),
    getAppMetrics: () => {
      const roles = resolveProcessRoles()
      return app.getAppMetrics().map((m) => ({
        pid: m.pid,
        type: m.type,
        role:
          roles.get(m.pid) ??
          (m.serviceName?.includes('Network') ? '网络服务' : undefined) ??
          (m.name && m.name !== m.type ? m.name : undefined),
        workingSetSizeKb: m.memory?.workingSetSize ?? 0,
        privateBytesKb: m.memory?.privateBytes,
        cpuPercent: m.cpu?.percentCPUUsage
      }))
    },
    getProcessMemoryUsage: () => process.memoryUsage(),
    getSystemMemory: () => {
      try {
        const info = process.getSystemMemoryInfo()
        const totalBytes = Math.max(0, Math.round((info.total ?? 0) * 1024))
        let availableKb = info.free ?? 0
        if (process.platform === 'darwin') {
          // On macOS, free excludes reclaimable purgeable & file-backed cache pages
          availableKb = (info.free ?? 0) + (info.purgeable ?? 0) + (info.fileBacked ?? 0)
        } else if (
          process.platform === 'linux' &&
          typeof info.available === 'number' &&
          info.available > 0
        ) {
          availableKb = info.available
        }
        const freeBytes = Math.min(totalBytes, Math.max(0, Math.round(availableKb * 1024)))
        return { totalBytes, freeBytes }
      } catch {
        return { totalBytes: 0, freeBytes: 0 }
      }
    },
    getWindowCount: () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length,
    getScreenshotMemoryStats: () =>
      screenshotService?.getMemoryStats() ?? {
        historyCount: 0,
        historyBytes: 0,
        pinBytes: 0,
        activePinCount: 0
      },
    getSqliteMemoryStats: () =>
      activeDb?.getMemoryStats() ?? {
        dbCount: 0,
        pageCacheBytes: 0,
        walBytes: 0
      },
    getWorkerMemoryStats: () => ({
      syncWorkerAlive: activeSync?.isWorkerAlive() ?? false,
      scriptWorkerAlive: pluginScriptRunner.isWorkerAlive()
    }),
    getAuxWindowStats: () => ({
      widgetAlive: Boolean(widgetWindow && !widgetWindow.isDestroyed()),
      warmCaptureAlive: screenshotService?.isWarmCaptureAlive() ?? false,
      alertAlive: Boolean(alertWindow && !alertWindow.isDestroyed())
    }),
    reclaimDatabaseMemory: (mode) => (activeDb ? activeDb.reclaimMemory(mode) : 0),
    clearSessionCaches: async () => {
      await session.defaultSession.clearCache()
    },
    disposeIdleSyncWorker: async () => {
      const [syncFreed, scriptFreed] = await Promise.all([
        Promise.resolve(activeSync?.disposeIdleWorker() ?? false),
        pluginScriptRunner.disposeIfIdle()
      ])
      return syncFreed || scriptFreed
    },
    triggerMainGc: () => {
      if (!mainProcessGc) return false
      mainProcessGc()
      return true
    },
    destroyIdleAuxWindows: () => {
      let destroyed = false
      if (!widgetRequestedVisible && widgetWindow && !widgetWindow.isDestroyed()) {
        if (widgetIdleTimer) {
          clearTimeout(widgetIdleTimer)
          widgetIdleTimer = null
        }
        widgetWindow.destroy()
        destroyed = true
      }
      if (floatingAlertQueue.length === 0 && alertWindow && !alertWindow.isDestroyed()) {
        alertWindow.destroy()
        destroyed = true
      }
      if (screenshotService?.destroyWarmCaptureWindow()) {
        destroyed = true
      }
      return destroyed
    },
    trimScreenshotHistory: (maxItems) =>
      screenshotService?.trimHistoryForMemoryPressure(maxItems) ?? 0,
    notifyRendererTrim: (mode) => {
      sendToAllWindows('app:memory-trim', mode)
    },
    onPolicyChanged: (_policy, profile) => {
      applyMemoryPolicyProfile(profile)
    }
  })
  applyMemoryPolicyProfile(memoryManager.getPolicyProfile())
  memoryManager.start()
  nativeTheme.themeSource = configStore.getAppConfig().theme

  // Serve active capture frame zero-copy via capture-frame://frame/<sessionId>
  protocol.handle('capture-frame', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'frame' || request.method !== 'GET') {
        return new Response('Forbidden', { status: 403 })
      }
      const sessionId = decodeURIComponent(url.pathname.slice(1))
      if (sessionId === '__warmup') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
          }
        })
      }
      const resource = screenshotService?.getCaptureFrameResource(sessionId)
      if (!resource) {
        return new Response('Capture frame not found', { status: 404 })
      }
      const headers: Record<string, string> = {
        'Content-Type': resource.mime,
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store'
      }
      if (resource.filePath) {
        const file = await net.fetch(pathToFileURL(resource.filePath).href)
        return new Response(file.body, { status: file.status, headers })
      }
      if (resource.buffer) {
        const body = new Uint8Array(
          resource.buffer.buffer as ArrayBuffer,
          resource.buffer.byteOffset,
          resource.buffer.byteLength
        )
        return new Response(body, { status: 200, headers })
      }
      return new Response('Capture frame empty', { status: 404 })
    } catch {
      return new Response('Forbidden', { status: 403 })
    }
  })

  // Serve local Vault assets securely via vault-asset://vault/assets/2026/12/xxx.png
  protocol.handle('vault-asset', async (request) => {
    if (!activeDb) {
      return new Response('No active vault', { status: 404 })
    }
    try {
      const url = new URL(request.url)
      if (url.host !== 'vault' || url.username || url.password || request.method !== 'GET') {
        return new Response('Forbidden', { status: 403 })
      }
      const relPath = decodeURIComponent(url.pathname.slice(1))
      const fullPath = resolveVaultAssetPath(activeDb.paths.root, relPath)
      const mime = mimeTypeFromExt(path.extname(fullPath))
      const stat = await fs.promises.stat(fullPath).catch(() => null)
      if (!mime.startsWith('image/') || !stat?.isFile()) {
        return new Response('Asset not found', { status: 404 })
      }
      const file = await net.fetch(pathToFileURL(fullPath).href)
      const baseName = path.basename(fullPath, path.extname(fullPath))
      const isContentAddressed = /^[0-9a-f]{64}$/i.test(baseName)
      const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`
      return new Response(file.body, {
        status: file.status,
        headers: {
          'Content-Type': mime,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          ETag: etag,
          // Only mark 64-hex SHA-256 content-addressed assets immutable; named/imported assets revalidate
          'Cache-Control': isContentAddressed ? 'private, max-age=86400, immutable' : 'private, no-cache'
        }
      })
    } catch {
      return new Response('Forbidden', { status: 403 })
    }
  })

  registerIpcHandlers()

  // Auto-open last used vault if it still exists on disk
  const lastVault = configStore.getAppConfig().currentVaultPath
  if (lastVault && fs.existsSync(lastVault)) {
    try {
      await openVault(lastVault)
    } catch {
      // Let welcome screen handle recovery
    }
  }

  createWindow()
  setupAppTray()

  // registerAll() triggers syncExternalGlobalShortcutState() -> buildAppMenu() + refreshTrayMenu() once cleanly
  globalShortcutManager.registerAll()
  const repositionWidget = () => {
    screenshotService?.repositionAllPinsOnDisplayChange()
    if (!widgetWindow || widgetWindow.isDestroyed()) return
    const bounds = widgetWindow.getBounds()
    const position = clampWidgetPosition(bounds.x, bounds.y, bounds.width, bounds.height)
    beginWidgetTransitionGuard()
    widgetWindow.setBounds({
      x: position.x,
      y: position.y,
      width: bounds.width,
      height: bounds.height
    })
    configStore.updateWidgetBounds(position)
  }
  screen.on('display-removed', repositionWidget)
  screen.on('display-metrics-changed', repositionWidget)

  // System sleep / lock / wake triggers (sleep trim + auto-relock private notes + missed reminders catch-up)
  powerMonitor.on('suspend', () => {
    relockNoteSession()
    void memoryManager?.notifySystemSleep()
  })
  powerMonitor.on('lock-screen', () => {
    relockNoteSession()
    void memoryManager?.notifySystemSleep()
  })
  powerMonitor.on('resume', () => {
    activeSync?.notifySystemResume()
    activeReminderScheduler?.notifySystemResume()
    globalShortcutManager?.reclaimAll()
    void memoryManager?.checkPressureAndTrim('resume')
  })
  powerMonitor.on('unlock-screen', () => {
    activeSync?.notifySystemResume()
    activeReminderScheduler?.notifySystemResume()
    globalShortcutManager?.reclaimAll()
  })

  // Periodic online state monitor (30s): skip polling when no remote auto-sync is configured
  lastOnlineState = net.isOnline()
  onlineWatcherTimer = setInterval(() => {
    if (!activeDb || !activeSync) return
    const cfg = configStore.getGitConfig(activeDb.paths.root)
    if (!cfg.autoSyncEnabled || !cfg.remoteUrl.trim()) return
    const nowOnline = net.isOnline()
    if (nowOnline && !lastOnlineState) {
      activeSync.notifyNetworkOnline()
    } else if (!nowOnline && lastOnlineState) {
      activeSync.notifyNetworkOffline()
    }
    lastOnlineState = nowOnline
  }, 30_000)

  app.on('activate', () => {
    // Tray panel & standalone plugin windows have their own independent lifecycle
    // and must never restore the main editor when activating/closing.
    if (widgetRequestedVisible || widgetTransitioning || standalonePluginTransitioning) return
    ensureMainWindow(true)
  })
})

app.on('before-quit', (event) => {
  if (isQuitting) return
  event.preventDefault()
  isQuitting = true

  for (const controller of activeAiStreams.values()) {
    try {
      controller.abort()
    } catch {
      // ignore
    }
  }
  activeAiStreams.clear()

  const finishQuit = async () => {
    try {
      // 1. Flush any debounced renderer editor edits to SQLite before checking/closing vault
      if (mainWindow && !mainWindow.isDestroyed() && activeDb) {
        await Promise.race([
          requestRendererFlush().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 1_500))
        ])
      }

      // 2. Run quit-time sync (or wait for an already-running sync) before closing SQLite
      if (activeDb && activeSync && !activeDb.isClosed()) {
        const cfg = configStore.getGitConfig(activeDb.paths.root)
        if (cfg.syncOnQuit && (activeDb.hasUnsnapshottedChanges() || activeSync.getStatus().ahead > 0)) {
          let timedOut = false
          const timeout = new Promise<void>((resolve) =>
            setTimeout(() => {
              timedOut = true
              resolve()
            }, 8_000)
          )
          await Promise.race([activeSync.syncNow('quit').then(() => undefined), timeout]).catch(
            () => undefined
          )
          if (timedOut && activeDb && !activeDb.isClosed()) {
            try {
              activeDb.addSyncLog({
                status: 'noop',
                message: '退出时未能上传，下次启动将自动同步',
                durationMs: 8_000
              })
            } catch {
              // ignore
            }
          }
        } else if (activeSync.getStatus().state === 'syncing') {
          await activeSync.waitForIdle(4_000).catch(() => undefined)
        }
      }
    } finally {
      clearFocusTimers()
      if (trayClickTimer) {
        clearTimeout(trayClickTimer)
        trayClickTimer = null
      }
      closeFloatingAlertWindow()
      closeAllStandalonePluginWindows()
      memoryManager?.stop()
      globalShortcutManager?.destroy()
      screenshotService?.destroy()
      void pluginScriptRunner.dispose()
      if (onlineWatcherTimer) {
        clearInterval(onlineWatcherTimer)
        onlineWatcherTimer = null
      }
      await runSerializedVaultLifecycle(() => closeActiveVaultAsync()).catch(() => undefined)
      app.quit()
    }
  }

  void finishQuit()
})

app.on('will-quit', () => {
  if (trayClickTimer) {
    clearTimeout(trayClickTimer)
    trayClickTimer = null
  }
  closeAllStandalonePluginWindows()
  memoryManager?.stop()
  globalShortcutManager?.destroy()
  screenshotService?.destroy()
  void pluginScriptRunner.dispose()
  globalShortcut.unregisterAll()
  if (appTray && !appTray.isDestroyed()) {
    appTray.destroy()
    appTray = null
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
