/**
 * Electron 主进程入口：窗口生命周期、托盘、全局快捷键与 IPC 路由调度。
 * 作者：Xuesong Tang
 */
import { parseImageDimensions } from './core/imageDimensions'
import { resolveWindowsPowerShellPath } from './core/winPowerShell'
import type { KeepAwakeService } from './plugins/keepAwakeService'
import { awakeLabel, type AwakeRequest } from '../shared/keepAwake'
import { PluginJsonStore } from './plugins/pluginJsonStore'
import type { TextCardZip } from './plugins/textCardZip'
import type { SmartLedgerService } from './plugins/smartLedgerService'
import type { UniversalBoxService } from './plugins/universalBoxService'
import type { BoxChange } from '../shared/universalBox'
import type { LedgerPatch } from '../shared/smartLedgerTypes'
import type { StickyNotesService } from './plugins/stickyNotesService'
import type { StickyAction,StickyState } from '../shared/stickyNotes'
import type { FileShelfService } from './plugins/fileShelfService'
import type { ShelfAction, ShelfPrefs, ShelfView } from '../shared/shelfWindow'
import type { ScreenRulerService } from './plugins/screenRulerService'
import type {RulerAction} from '../shared/rulerWindow'
import type { WindowManagerService } from './plugins/windowManagerService'
import type { DiskAnalyzerService } from './plugins/diskAnalyzerService'
import { layoutLabels, type LayoutAction, type LayoutKey } from '../shared/windowManagerLayout'
import fs from 'fs'
import os from 'os'
import path from 'path'
import v8 from 'v8'
import vm from 'vm'
import { execFile, execFileSync, spawn, type ChildProcess } from 'child_process'
import { createHash, randomUUID } from 'node:crypto'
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
  nativeImage,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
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
  AiConversationRecord,
  AiProfileInput,
  AiProviderPreset,
  AiStreamEvent,
  AiTokenUsage,
  AppBackgroundUpdatePatch,
  AutoLaunchSettings,
  AutoLaunchUpdatePatch,
  CloneVaultParams,
  ConflictResolution,
  DailySummary,
  FloatingAlertPayload,
  FocusTimerState,
  GitAuthType,
  GitConfigUpdate,
  GlobalShortcutId,
  GlobalShortcutPrefix,
  GlobalShortcutsState,
  GlobalShortcutUpdatePatch,
  ImportProgress,
  ImportResult,
  MemoryPolicy,
  MemoryTrimAckPayload,
  MemoryTrimWindowReceipt,
  Note,
  NoteLockStatus,
  NoteQueryFilter,
  NoteUpdatePatch,
  NotificationPreferences,
  PluginBatchAction,
  PluginManifest,
  PluginMove,
  PluginRepeatShortcutBehavior,
  PluginUsageSnapshot,
  PublishTheme,
  RecoveryDraftEntry,
  ReminderActionContext,
  ReminderCreateInput,
  ReminderItem,
  ReminderListOptions,
  ReminderSnoozeResult,
  ReminderUpdatePatch,
  RendererFlushResult,
  SyncFlushAckPayload,
  ThemeMode,
  WidgetState
} from '../shared/types'
import type {
  ApiWorkbenchRequest,
  ClipboardPasteResult,
  ClipboardWorkbenchItem,
  FolderDirectoryListOptions,
  FolderPathResolveResult,
  FolderSearchOpenMode,
  FolderSearchOptions,
  FolderSearchPreviewResult,
  FolderSearchQuickScope,
  PathExistenceCheck,
  PluginHandoffPayload,
  PluginInvocationContext,
  PluginNoteAvailability,
  PluginNoteInsertOptions,
  PluginNoteInsertRequest,
  PluginNoteInsertResponse,
  PluginToAiHandoffPayload,
  WebToolCredentialUpsertInput,
  WebToolFindOptions
} from '../shared/workbenchTypes'
import {
  canDirectOpenSearchEntry,
  getSearchPreviewKind,
  isAttachableSearchEntry,
  isComparableDataPath,
  isComparableDocumentPath,
  isMacPackagePath,
  isOcrImagePath
} from '../shared/folderSearchActions'
import { assembleClippedArticleMarkdown } from '../shared/webToolEnhancements'
import type { AppUpdateStatus, UpdatePreferences } from '../shared/updateTypes'
import type { NetworkAuditSnapshot } from '../shared/networkAuditTypes'
import { focusSessionOutcome } from '../shared/focusSession'
import { isPluginShortcutId, pluginShortcutId } from '../shared/pluginShortcuts'
import { getNativeThemeSource, resolveThemePalette } from '../shared/theme'
import { fitWindowToWorkArea } from '../shared/windowLayout'
import { FOLDER_SEARCH_PLUGIN_ID, DISK_ANALYZER_PLUGIN_ID, WIFI_PASSWORD_PLUGIN_ID } from '../shared/workbenchPlugins'
import type { DiskDeleteMode, DiskOpenItemMode } from '../shared/diskAnalyzer'
import {
  captureExecutableIdentity,
  ConfigStore,
  describeUnavailableSecretStorage,
  isExecutableReplacedOnDisk,
  type PersistedMainWindowPref,
  type PersistedPluginWindowPref,
  type SecretCryptoAdapter
} from './core/configStore'
import {
  AUTO_LAUNCH_HIDDEN_ARG,
  buildLoginItemSettingsPayload,
  shouldStartWindowHidden,
  WINDOWS_AUTO_LAUNCH_REG_NAME
} from './core/autoLaunch'
import {
  assertValidVaultTargetPath,
  formatVaultAccessError,
  probeVaultDirectoryWritable,
  resolveRecommendedDefaultVaultPath
} from './core/vaultAccess'
import { markHotBundleHealthy } from './core/hotUpdateState'
import { networkGuard } from './core/networkGuard'
import { HotUpdateService } from './core/updateService'
import {
  cleanAppDisplayName,
  getAppIconDataUrl,
  getCachedAppIconDataUrl,
  isValidSystemAppPath,
  launchSystemApp,
  pickSystemAppWithDialog,
  scanInstalledSystemApps
} from './core/systemAppsService'
import { GlobalShortcutManager } from './core/globalShortcutManager'
import { MacEventTapBridge, resolveMacEventTapHelperPath } from './core/macEventTapBridge'
import { WinMouseHookBridge, resolveWinMouseHookScriptPath } from './core/winMouseHookBridge'
import { MemoryManager, type MemoryPolicyProfile } from './core/memoryManager'
import { PluginStore } from './plugins/pluginStore'
import { PluginScriptRunner } from './plugins/scriptRunner'
import { ScreenshotService } from './plugins/screenshotService'
import { PluginRuntimeRegistry } from './plugins/pluginRuntimeRegistry'
import {
  defaultWindowSpec,
  STANDALONE_PLUGIN_WINDOW_SPECS,
  NON_PREWARM_PLUGIN_IDS,
  shouldDefaultMaximizeStandalonePlugin
} from './plugins/pluginWindowSpecs'
import { ClipboardHistoryService } from './plugins/clipboardHistoryService'
import { nativeClipboardHooks } from './plugins/clipboardPrivacy'
import { readSystemClipboardImage } from './plugins/clipboardImageIO'
import {
  readSystemClipboardTextWithRetry,
  writeSystemClipboardItems,
  writeSystemClipboardText
} from './plugins/clipboardWrite'
import { OcrSessionStore } from './plugins/ocrSessionStore'
import {
  buildOfflineAppDocument,
  OFFLINE_AI_APP_CSP
} from '../shared/ai/aiPluginRuntime'
import { PluginSdkBridgeService } from './plugins/pluginSdkBridgeService'
import { LOCAL_WEB_SCHEME, resolveLocalHtmlTargetInput } from './plugins/localHtmlProtocol'
import { isLocalHtmlFileUrl } from '../shared/localHtmlUrl'
import { WebToolView } from './plugins/webToolView'
import {
  deriveWebToolTabLabel,
  resolveNextActiveTabIdOnClose,
  WEB_TOOL_MAX_TABS,
  type WebToolTabSummary
} from '../shared/webToolTabs'
import { VaultDatabase } from './core/database'
import { PluginWritebackCoordinator } from './core/pluginWriteback'
import {
  listVaultRecoveryDrafts,
  removeVaultRecoveryDraft,
  saveVaultRecoveryDraft
} from './core/recoveryDrafts'
import {
  buildUniqueMarkdownFileNames,
  copyFilePathsToClipboard,
  copyFilesToClipboard,
  hasClipboardFileCandidate,
  isImportableClipboardPath,
  isLocalClipboardPath,
  readFilePathsFromClipboard
} from './core/fileClipboard'
import { GitSyncService, cloneVaultFromGit, testRemoteGitConnection } from './core/gitSync'
import { ReminderScheduler } from './core/reminderScheduler'
import { dispatchWebhookBroadcast, sendWebhookToTarget } from './core/webhookService'
import { McpBridgeService } from './core/mcpBridgeService'
import type { McpBridgeConfig, McpClientTargetId } from '../shared/mcpBridge'
import type { WebhookChannelUpsertInput, WebhookPushMessage } from '../shared/webhook'
import {
  ORB_DEFAULT_SIZE,
  ORB_MENU_CARD_SIZE,
  ORB_MENU_MAX_CARD_HEIGHT,
  ORB_MENU_MAX_CARD_WIDTH,
  ORB_MENU_MIN_CARD_HEIGHT,
  ORB_MENU_MIN_CARD_WIDTH,
  ORB_MENU_PADDING,
  ORB_OPACITY_PRESETS,
  ORB_SIZE_PRESETS,
  clampOrbMenuCardSize,
  clampOrbOpacity,
  clampOrbSize,
  getOrbMenuWindowSize,
  getOrbWindowSize,
  mergeOrbMenuOrder,
  placeOrbMenuBesideOrb,
  placeWidgetBesideOrb,
  resolveOrbWindowX,
  resolveOrbWindowY,
  snapOrbAfterDrag,
  type FloatingOrbPrefs,
  type FloatingOrbStatus,
  type OrbMenuAction,
  type OrbMenuData,
  type OrbMenuResizeEdge,
  type OrbShortcutTarget
} from '../shared/floatingOrb'
import { registerAiIpcHandlers, type AiRuntimeController } from './ai/aiIpc'
import { closeAllAiHistoryDbs } from './ai/aiHistoryDb'
import { createMarkVaultTrayIcon } from './core/trayIcon'
import {
  isPluginInvokeCapability,
  resolvePluginInvokeClipboardText,
  type PluginInvokeResponse
} from '../shared/pluginInvoke'
import {
  decideAuxWindowCloseAction,
  decideRepeatShortcutWindowAction,
  isPointInsideRect
} from './core/windowTogglePolicy'
import {
  decideIndependentRevealAction,
  decideMainWindowRevealAction,
  decideOrbMenuCloseAction,
  decideSiblingPluginIsolationAction,
  isWorkspacePreservablePlugin
} from './core/windowIsolationCoordinator'
import { WriteGate } from './sync/writeGate'
import {
  mimeTypeFromExt,
  normalizeVaultAssetRef,
  resolveVaultAssetPath,
  sanitizeFileName
} from './core/pathUtils'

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

// Cap Chromium HTTP disk cache to 50 MB while letting V8 size heaps dynamically across main and helper processes
app.commandLine.appendSwitch('disk-cache-size', String(50 * 1024 * 1024))

// Lazy-load heavy multi-format converter (docx/xlsx/mammoth/jszip/unpdf/turndown) and HTML sanitizer
// (sanitize-html + postcss) on demand so Electron main process startup stays fast and lean (~10-15 MB saved).
let converterModulePromise: Promise<typeof import('./core/converter')> | null = null
function loadConverter(): Promise<typeof import('./core/converter')> {
  if (!converterModulePromise) {
    converterModulePromise = import('./core/converter').catch((err) => {
      converterModulePromise = null
      throw err
    })
  }
  return converterModulePromise
}

let noteHtmlModulePromise: Promise<typeof import('../shared/noteHtml')> | null = null
function loadNoteHtml(): Promise<typeof import('../shared/noteHtml')> {
  if (!noteHtmlModulePromise) {
    noteHtmlModulePromise = import('../shared/noteHtml').catch((err) => {
      noteHtmlModulePromise = null
      throw err
    })
  }
  return noteHtmlModulePromise
}

let publishHtmlModulePromise: Promise<typeof import('../shared/publishHtml')> | null = null
function loadPublishHtml(): Promise<typeof import('../shared/publishHtml')> {
  if (!publishHtmlModulePromise) {
    publishHtmlModulePromise = import('../shared/publishHtml').catch((err) => {
      publishHtmlModulePromise = null
      throw err
    })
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
const gotSingleInstanceLock =
  process.env.MARKVAULT_SINGLE_INSTANCE_LOCKED === '1' || app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

// Register custom asset & zero-copy capture frame protocols before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vault-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  },
  {
    scheme: 'app-bg',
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
  },
  {
    scheme: LOCAL_WEB_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  },
  {
    scheme: 'mv-offline-app',
    privileges: {
      standard: true,
      secure: true
    }
  }
])

const offlineAppPreviewCache = new Map<string, string>()

let mainWindow: BrowserWindow | null = null
let hasCreatedMainWindowOnce = false
let mainWindowNeedsInitialMaximize = false
let mainWindowRestoreBounds: Electron.Rectangle | null = null
let mainWindowPrefCache: PersistedMainWindowPref | null = null
let pendingMainWindowPrefPatch: Partial<Omit<PersistedMainWindowPref, 'updatedAt'>> | null = null
let mainWindowPrefSaveTimer: ReturnType<typeof setTimeout> | null = null
let lastSentMainWindowMaximized: boolean | null = null
let widgetWindow: BrowserWindow | null = null
let widgetContentPainted = false
let widgetRevealed = false
let alertWindow: BrowserWindow | null = null
let orbWindow: BrowserWindow | null = null
let orbClosingIntentionally = false
let orbMenuWindow: BrowserWindow | null = null
let orbMenuReady = false
let orbMenuPendingShow = false
let orbMenuPendingShowTimer: ReturnType<typeof setTimeout> | null = null
let lastOrbMenuDataKey = ''
let orbMenuPrewarmTimer: ReturnType<typeof setTimeout> | null = null
let orbMenuResizing = false
let orbMenuDragging = false
let orbMenuPickingApp = false
let orbMenuDragOffset = { x: 0, y: 0 }
let orbMenuDragTimer: ReturnType<typeof setInterval> | null = null
let orbMenuResizeTimer: ReturnType<typeof setInterval> | null = null
let orbMenuResizeState: {
  edge: OrbMenuResizeEdge
  startCursor: { x: number; y: number }
  startBounds: Electron.Rectangle
  workArea: Electron.Rectangle
  lastBoundsKey: string
} | null = null
let orbMenuOpenedAt = 0
let orbMenuClosedByBlurAt = 0
let orbMenuClosedByBlurOnOrbAt = 0
let orbMenuDismissedByOrbFocus = false
let orbMenuDismissedByOrbAt = 0
let orbMenuOpenedFromBackground = false
let orbMenuReturnWindow: BrowserWindow | null = null
let orbLastReturnWindow: BrowserWindow | null = null
let lastNonOrbFocusedWindow: BrowserWindow | null = null
let lastNonOrbBlurAt = 0
let orbFocusPredecessor: BrowserWindow | null = null
let orbFocusPredecessorAt = 0
let orbMenuHandoffAt = 0
let orbMenuHandoffHadForegroundMarkVaultWindow = false
let orbMenuTransitioning = false
let orbMenuTransitionTimer: ReturnType<typeof setTimeout> | null = null
let orbTucked = false
let orbHovered = false
let orbDragging = false
let orbMenuOpen = false
let orbContextMenuOpen = false
let orbDragOffset = { x: 0, y: 0 }
let orbPointerDownAnchor: {
  cursorX: number
  cursorY: number
  winX: number
  winY: number
  at: number
} | null = null
let orbTuckTimer: ReturnType<typeof setTimeout> | null = null
let orbAnimTimer: ReturnType<typeof setInterval> | null = null
let orbDragTimer: ReturnType<typeof setInterval> | null = null
let orbTickTimer: ReturnType<typeof setInterval> | null = null
let alertContentPainted = false
let alertRevealed = false
let appTray: Tray | null = null
let rendererEntryUrl = ''
let configStore: ConfigStore
let pluginStore: PluginStore
const pluginScriptRunner = new PluginScriptRunner()
let screenshotService: ScreenshotService | null = null
let globalShortcutManager: GlobalShortcutManager | null = null
const shortcutRecordingCleanup = new Map<Electron.WebContents, () => void>()

function endShortcutRecording(sender: Electron.WebContents): void {
  shortcutRecordingCleanup.get(sender)?.()
}

function clearAllShortcutRecordingLocks(): void {
  for (const cleanup of Array.from(shortcutRecordingCleanup.values())) {
    cleanup()
  }
}

/**
 * Reliably raises and focuses a window on Windows even when Win32 Foreground Lock
 * (e.g. after async first-paint reveal or out-of-process mouse hook triggers) would
 * otherwise leave the window buried behind the foreground app flashing in the taskbar.
 * Never drops alwaysOnTop on pinned windows.
 */
function focusWindowReliablyWin32(
  win: BrowserWindow,
  shouldStayAlwaysOnTop: () => boolean
): void {
  if (process.platform !== 'win32' || win.isDestroyed()) return
  if (win.isMinimized()) {
    win.restore()
  }
  const alreadyTop = shouldStayAlwaysOnTop() || win.isAlwaysOnTop()
  if (!alreadyTop) {
    win.setAlwaysOnTop(true)
  }
  win.show()
  win.moveTop()
  win.focus()
  if (!alreadyTop) {
    setTimeout(() => {
      if (!win.isDestroyed() && !shouldStayAlwaysOnTop()) {
        win.setAlwaysOnTop(false)
      }
    }, 40).unref()
  }
}
let memoryManager: MemoryManager | null = null
let aiRuntime: AiRuntimeController | null = null
let mcpBridgeService: McpBridgeService | null = null
let activeDb: VaultDatabase | null = null

function ensureMcpBridgeService(): McpBridgeService {
  if (!mcpBridgeService) {
    mcpBridgeService = new McpBridgeService({
      appVersion: app.getVersion(),
      getConfig: () => configStore.getMcpBridgeConfig(),
      updateConfig: (patch) => configStore.updateMcpBridgeConfig(patch),
      getDatabase: () => (activeDb && !activeDb.isClosed() ? activeDb : null),
      onVaultMutated: (event) => {
        if (event.deletedNoteIds?.length) {
          for (const deletedId of event.deletedNoteIds) {
            try {
              aiRuntime?.indexManager.purgeNote(deletedId)
            } catch (err) {
              console.warn('[MarkVault] Failed to purge AI index for MCP deleted note:', deletedId, err)
            }
          }
        }
        if (event.reminderChanged) {
          notifyRemindersMutated(true)
        } else {
          activeSync?.notifyLocalChange()
        }
        if (event.changedNoteIds.length > 0 || !event.reminderChanged) {
          sendToAllWindows('vault:reloaded', {
            changedNoteIds: event.changedNoteIds,
            localSource: true
          })
        }
      },
      onStatusChanged: (status) => {
        sendToAllWindows('mcp:status-changed', status)
      }
    })
  }
  return mcpBridgeService
}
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
let widgetBlurPending = false
let widgetRequestedVisible = false
let widgetOpenedFromBackground = false
let widgetBuriedBehindExternalApp = false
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
let focusSessionVaultPath: string | null | undefined
let trayClickTimer: ReturnType<typeof setTimeout> | null = null
let onlineWatcherTimer: ReturnType<typeof setInterval> | null = null
let jsonDraftWrite = Promise.resolve()
let isQuitting = false
let relaunchOnQuit = false
let updateService: HotUpdateService | null = null
let hotBootMarkedHealthy = false
let startupUpdateCheckTimer: ReturnType<typeof setTimeout> | null = null
let startupShortcutRetryTimer: ReturnType<typeof setTimeout> | null = null
let hotHealthFallbackTimer: ReturnType<typeof setTimeout> | null = null
let networkAuditBroadcastTimer: ReturnType<typeof setTimeout> | null = null
let pendingNetworkAuditSnapshot: NetworkAuditSnapshot | null = null

function isEffectiveOnline(): boolean {
  return !networkGuard.isStrictOfflineMode() && net.isOnline()
}

function scheduleBroadcastNetworkAudit(snapshot: NetworkAuditSnapshot): void {
  pendingNetworkAuditSnapshot = snapshot
  if (networkAuditBroadcastTimer) return
  networkAuditBroadcastTimer = setTimeout(() => {
    networkAuditBroadcastTimer = null
    const latest = pendingNetworkAuditSnapshot
    pendingNetworkAuditSnapshot = null
    if (latest && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('privacy:network-audit-changed', latest)
    }
  }, 120)
  networkAuditBroadcastTimer.unref()
}

function getHotUpdatesDir(): string {
  return process.env.MARKVAULT_HOT_UPDATES_DIR || path.join(app.getPath('userData'), 'updates')
}

function confirmHotBundleBootHealthy(): void {
  if (hotBootMarkedHealthy) return
  hotBootMarkedHealthy = true
  if (hotHealthFallbackTimer) {
    clearTimeout(hotHealthFallbackTimer)
    hotHealthFallbackTimer = null
  }
  if (process.env.MARKVAULT_UPDATE_SOURCE === 'hot-bundle') {
    const activeVer = process.env.MARKVAULT_ACTIVE_VERSION || app.getVersion()
    try {
      markHotBundleHealthy(getHotUpdatesDir(), activeVer)
    } catch (err) {
      console.warn('[MarkVault Update] Failed to mark hot bundle healthy:', err)
    }
  }
}

function broadcastUpdateStatus(status: AppUpdateStatus): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:update-status', status)
  }
}

function requireUpdateService(): HotUpdateService {
  if (!updateService) throw new Error('更新服务尚未初始化')
  return updateService
}
const pluginRuntimeRegistry = new PluginRuntimeRegistry(Object.keys(STANDALONE_PLUGIN_WINDOW_SPECS), id => {
  const entry = standalonePluginWindows.get(id)
  return entry && !entry.win.isDestroyed() ? 1 : 0
})
let clipboardHistoryService: ClipboardHistoryService | null = null
let ocrSessionStore: OcrSessionStore | null = null
const memoryTrimCapableWebContents = new Set<number>()
const memoryTrimWatchedWebContents = new WeakSet<Electron.WebContents>()
const pendingMemoryTrimReceipts = new Map<string, (ack: MemoryTrimAckPayload) => void>()
const activeTrimReceiptAborts = new Set<() => void>()
const clipboardSubscriberCounts = new Map<number, number>()
let standbyReplenishTimer: ReturnType<typeof setTimeout> | null = null
let clipboardPasteInFlight = false
let suppressClipboardReopenUntil = 0
let clipboardPrevExternalPid: number | null = null
let lastExternalPidMac: number | null = null
let externalBlurCheckTimer: ReturnType<typeof setTimeout> | null = null
let mainWindowHiddenByIsolation = false
let mainWindowHiddenByIsolationTimer: ReturnType<typeof setTimeout> | null = null
let mainWindowBuriedBehindExternalApp = false
let mainWindowIntentionalRevealAt = 0
let lastMainWindowFocusedAt = 0
let externalActivateGen = 0
let pendingExternalActivateProc: ChildProcess | null = null
let macEventTapBridge: MacEventTapBridge | null = null

function setClipboardHistorySubscribed(webContentsId: number, subscribed: boolean): void {
  const current = clipboardSubscriberCounts.get(webContentsId) ?? 0
  if (subscribed) {
    clipboardSubscriberCounts.set(webContentsId, current + 1)
    return
  }
  if (current <= 1) {
    clipboardSubscriberCounts.delete(webContentsId)
  } else {
    clipboardSubscriberCounts.set(webContentsId, current - 1)
  }
}

function clearClipboardSubscribersForWebContents(webContentsId: number): void {
  clipboardSubscriberCounts.delete(webContentsId)
}

function broadcastClipboardHistoryState(state: unknown): void {
  if (clipboardSubscriberCounts.size === 0) {
    return
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) {
      continue
    }
    const wc = win.webContents
    if (!wc.isDestroyed() && clipboardSubscriberCounts.has(wc.id)) {
      wc.send('clipboard-history:changed', state)
    }
  }
}

function isOwnAppFrontmostMacSync(): boolean {
  if (process.platform !== 'darwin') return false
  try {
    const frontAsn = execFileSync('/usr/bin/lsappinfo', ['front'], {
      timeout: 65,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    if (!frontAsn) return false
    const info = execFileSync('/usr/bin/lsappinfo', ['info', '-only', 'pid', frontAsn], {
      timeout: 65,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const match = info.match(/"pid"\s*=\s*(\d+)/)
    return Boolean(match && Number(match[1]) === process.pid)
  } catch {
    return false
  }
}

function captureFrontmostExternalPidMacSync(): number | null {
  if (process.platform !== 'darwin') return null
  const ownPid = process.pid
  // Fast native path via /usr/bin/lsappinfo (~15ms); avoid slow 220ms synchronous osascript stalls on hotkey press
  try {
    const frontAsn = execFileSync('/usr/bin/lsappinfo', ['front'], {
      timeout: 65,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    if (frontAsn) {
      const info = execFileSync('/usr/bin/lsappinfo', ['info', '-only', 'pid', frontAsn], {
        timeout: 65,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      })
      const match = info.match(/"pid"\s*=\s*(\d+)/)
      if (match) {
        const pid = Number(match[1])
        if (Number.isInteger(pid) && pid > 0 && pid !== ownPid) {
          lastExternalPidMac = pid
          return pid
        }
        if (pid === ownPid) return null
      }
    }
  } catch {
    // Refresh asynchronously without stalling the main thread; caller falls back to cached lastExternalPidMac
    void captureFrontmostExternalPidMac()
  }
  return null
}

function captureFrontmostExternalPidMac(): Promise<number | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null)
  const ownPid = process.pid
  return new Promise((resolve) => {
    execFile('/usr/bin/lsappinfo', ['front'], { timeout: 200 }, (frontErr, frontOut) => {
      const asn = !frontErr ? frontOut.trim() : ''
      if (asn) {
        execFile('/usr/bin/lsappinfo', ['info', '-only', 'pid', asn], { timeout: 200 }, (infoErr, infoOut) => {
          if (!infoErr) {
            const match = infoOut.match(/"pid"\s*=\s*(\d+)/)
            if (match) {
              const pid = Number(match[1])
              const valid = Number.isInteger(pid) && pid > 0 && pid !== ownPid ? pid : null
              if (valid) lastExternalPidMac = valid
              return resolve(valid)
            }
          }
          resolve(null)
        })
        return
      }
      const script = `ObjC.import('AppKit'); const app = $.NSWorkspace.sharedWorkspace.frontmostApplication; const pid = app ? Number(app.processIdentifier) : 0; pid && pid !== ${ownPid} ? String(pid) : '';`
      execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 500 }, (err, stdout) => {
        if (err) return resolve(null)
        const pid = Number(stdout.trim())
        const valid = Number.isInteger(pid) && pid > 0 && pid !== ownPid ? pid : null
        if (valid) lastExternalPidMac = valid
        resolve(valid)
      })
    })
  })
}

function cancelExternalAppSwitchCheck(): void {
  if (externalBlurCheckTimer) {
    clearTimeout(externalBlurCheckTimer)
    externalBlurCheckTimer = null
  }
}

function scheduleExternalAppSwitchCheck(): void {
  const scheduleWithDelay = (delayMs: number) => {
    if (externalBlurCheckTimer) {
      clearTimeout(externalBlurCheckTimer)
    }
    externalBlurCheckTimer = setTimeout(() => {
      externalBlurCheckTimer = null
      if (isQuitting || BrowserWindow.getFocusedWindow()) {
        return
      }
      // Defer once while an internal MarkVault window handoff (orb -> plugin/widget, cold reveal)
      // is in flight so transient 0-window ticks never falsely bury or tuck active windows.
      if (isWindowTransitioning() && delayMs < 200) {
        scheduleWithDelay(220)
        return
      }
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isFocused()) {
        mainWindowBuriedBehindExternalApp = true
      }
      for (const entry of Array.from(standalonePluginWindows.values())) {
        if (entry.hidden || entry.win.isDestroyed() || !entry.win.isVisible()) continue
        const keepWorkspace = isWorkspacePreservablePlugin({
          pluginId: entry.pluginId,
          launchedFromWorkspace: entry.launchedFromWorkspace,
          hidden: entry.hidden,
          minimized: entry.win.isMinimized(),
          warmStandbyPluginId: WARM_STANDBY_PLUGIN_ID
        })
        if (!keepWorkspace) {
          entry.openedFromBackground = true
        }
        if (!entry.pinned) {
          if (entry.pluginId === 'builtin.clipboard-history' && !clipboardPasteInFlight) {
            tuckBuriedStandalonePluginWindow(entry)
            continue
          }
          releaseStandalonePluginSpacePlacement(entry)
          entry.buriedBehindExternalApp = true
        }
      }
      if (widgetRequestedVisible && widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible()) {
        widgetOpenedFromBackground = true
        const keepTop = Boolean(configStore.getWidgetBounds().alwaysOnTop || widgetAnchoredToTray)
        if (!keepTop) {
          releaseWidgetTemporarySpacePlacement(widgetWindow)
          widgetBuriedBehindExternalApp = true
        }
      }
      if (process.platform === 'darwin') {
      void captureFrontmostExternalPidMac()
    }
    }, delayMs)
  }
  scheduleWithDelay(80)
}

function cancelPendingExternalActivateMac(): void {
  externalActivateGen++
  const proc = pendingExternalActivateProc
  pendingExternalActivateProc = null
  if (proc && !proc.killed) {
    try {
      proc.kill()
    } catch {
      // ignore
    }
  }
}

function activatePidMac(pid: number): Promise<boolean> {
  if (process.platform !== 'darwin' || !Number.isInteger(pid) || pid <= 0) return Promise.resolve(false)
  cancelPendingExternalActivateMac()
  const gen = externalActivateGen
  // Fast native path via resident Swift helper (<1ms, zero osascript JXA spawn)
  if (macEventTapBridge?.activatePid(pid)) {
    return Promise.resolve(true)
  }
  const script = `ObjC.import('AppKit'); const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}); Boolean(a && a.activateWithOptions(3));`
  return new Promise((resolve) => {
    const child = execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script],
      { timeout: 600 },
      (err, stdout) => {
        if (pendingExternalActivateProc === child) {
          pendingExternalActivateProc = null
        }
        resolve(gen === externalActivateGen && !err && stdout.trim() === 'true')
      }
    )
    pendingExternalActivateProc = child
  })
}
const pendingFlushResolvers = new Map<string, (result: RendererFlushResult) => void>()
const pluginWriteback = new PluginWritebackCoordinator()
const activeAiStreams = new Map<string, AbortController>()

interface StandalonePluginWindowEntry {
  pluginId: string
  label: string
  win: BrowserWindow
  pinned: boolean
  hidden: boolean
  prewarming: boolean
  standbyMounted: boolean
  openedFromBackground: boolean
  launchedFromWorkspace: boolean
  suspendedByIsolation: boolean
  buriedBehindExternalApp: boolean
  lastFocusedAt: number
  pendingEditPayload: { pinId?: string; dataUrl: string; width: number; height: number } | null
  pendingInitialText: string | null
  pendingInvocationContext: PluginInvocationContext | null
  pendingHandoff: PluginHandoffPayload | null
  blurHideTimer: ReturnType<typeof setTimeout> | null
  launchPageReady: boolean
  revealRevision: number
  contentPainted: boolean
  revealed: boolean
  revealFallbackTimer: ReturnType<typeof setTimeout> | null
  idleDestroyTimer: ReturnType<typeof setTimeout> | null
  webToolIdleTimer: ReturnType<typeof setTimeout> | null
  pendingDefaultMaximize: boolean
  repositioningMaximize: boolean
  webToolView?: WebToolView
  webToolTabs?: Array<{
    id: string
    view: WebToolView
    title: string
    url: string
    status: 'loading' | 'ready' | 'error'
  }>
  activeWebToolTabId?: string
  webToolLastLayout?: { bounds: Electron.Rectangle; visible: boolean } | null
}

const MAX_STANDALONE_PLUGIN_WINDOWS = 3
const WARM_STANDBY_PLUGIN_ID = '__warm-standby__'
const standalonePluginWindows = new Map<string, StandalonePluginWindowEntry>()
let frequentStandalonePluginIds = new Set<string>()
let lastBroadcastRunningWebToolsKey = ''
let standalonePluginTransitioning = false
let standalonePluginTransitionTimer: ReturnType<typeof setTimeout> | null = null
let standalonePrewarmTimer: ReturnType<typeof setTimeout> | null = null
let startupPluginPrewarmPending = true
let intentPrewarmEntry: StandalonePluginWindowEntry | null = null
const workbenchJobs = new Map<string, AbortController>()

function cancelWorkbenchJob(senderId: number, slot?: string): void {
  if (slot) {
    const key = `${senderId}:${slot}`
    const controller = workbenchJobs.get(key)
    if (controller) {
      controller.abort(new Error('操作已取消'))
      workbenchJobs.delete(key)
    }
    return
  }
  const prefix = `${senderId}:`
  for (const [key, controller] of Array.from(workbenchJobs.entries())) {
    if (key.startsWith(prefix)) {
      controller.abort(new Error('操作已取消'))
      workbenchJobs.delete(key)
    }
  }
}

function runDbWrite<T>(fn: () => Promise<T> | T): Promise<T> {
  return activeWriteGate.runWrite(fn)
}

function requestRendererFlush(timeoutMs = 1500): Promise<RendererFlushResult> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.resolve({ status: 'ok', pendingCount: 0 })
  }
  const requestId = `flush-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return new Promise<RendererFlushResult>((resolve) => {
    const timer = setTimeout(() => {
      pendingFlushResolvers.delete(requestId)
      resolve({ status: 'timeout' })
    }, timeoutMs)
    pendingFlushResolvers.set(requestId, (result) => {
      clearTimeout(timer)
      pendingFlushResolvers.delete(requestId)
      resolve(result)
    })
    sendToRenderer('sync:flush-request', requestId)
  })
}

function createOsCryptoAdapter(): SecretCryptoAdapter {
  const startupExecIdentity =
    process.platform === 'darwin' ? captureExecutableIdentity(process.execPath) : null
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
      safeStorage.decryptString(Buffer.from(cipherBase64, 'base64')),
    getUnavailableReason: () => {
      let linuxBackend: string | undefined
      if (process.platform === 'linux') {
        try {
          linuxBackend = safeStorage.getSelectedStorageBackend()
        } catch {
          linuxBackend = undefined
        }
      }
      return describeUnavailableSecretStorage({
        platform: process.platform,
        executableReplaced:
          process.platform === 'darwin' && isExecutableReplacedOnDisk(startupExecIdentity),
        linuxBackend
      })
    }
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
  if (orbWindow && !orbWindow.isDestroyed()) {
    orbWindow.webContents.send(channel, payload)
  }
  for (const entry of standalonePluginWindows.values()) {
    if (!entry.win.isDestroyed()) {
      entry.win.webContents.send(channel, payload)
    }
  }
}

/**
 * Broadcasts local vault mutations ONLY to other live windows (never echoing back to the
 * originating window, and never waking hidden widget/prewarmed plugin windows).
 */
function notifyPeerWindowsOnLocalVaultWrite(
  sender: Electron.WebContents | null | undefined,
  payload: { changedNoteIds: string[]; foldersChanged?: boolean; noteOrderChanged?: boolean }
): void {
  const fullPayload = { ...payload, localSource: true }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents !== sender) {
    mainWindow.webContents.send('vault:reloaded', fullPayload)
  }
  if (
    widgetWindow &&
    !widgetWindow.isDestroyed() &&
    widgetRequestedVisible &&
    widgetWindow.webContents !== sender
  ) {
    widgetWindow.webContents.send('reminders:changed')
  }
  for (const entry of standalonePluginWindows.values()) {
    if (
      !entry.win.isDestroyed() &&
      entry.win.isVisible() &&
      entry.win.webContents !== sender
    ) {
      entry.win.webContents.send('vault:reloaded', fullPayload)
    }
  }
}

function getPluginNoteAvailability(): PluginNoteAvailability {
  return pluginWriteback.getAvailability(activeDb && !activeDb.isClosed() ? activeDb.paths.root : null)
}

function verifyActiveDbNoteState(noteId: string) {
  if (!activeDb || activeDb.isClosed()) return null
  const note = activeDb.getNote(noteId)
  if (!note) {
    return { exists: false, isDeleted: true, isLocked: false, revision: 0, title: '' }
  }
  return {
    exists: true,
    isDeleted: note.isDeleted,
    isLocked: note.isLocked,
    revision: note.revision,
    title: note.title
  }
}

function sendConfirmedInsertToMainWindow(request: PluginNoteInsertRequest): boolean {
  const win = mainWindow
  if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
  win.webContents.send('plugin-window:insert-request', request)
  return true
}

function sendPluginNoteAvailabilityToEntry(
  entry: StandalonePluginWindowEntry,
  availability: PluginNoteAvailability = getPluginNoteAvailability()
): void {
  if (!entry.win.isDestroyed()) {
    entry.win.webContents.send('plugin-window:note-availability', availability)
  }
}

function broadcastPluginNoteAvailability(): void {
  const availability = getPluginNoteAvailability()
  for (const entry of standalonePluginWindows.values()) {
    sendPluginNoteAvailabilityToEntry(entry, availability)
  }
}

function refreshSyncNetworkWatcher(): void {
  if (onlineWatcherTimer) clearInterval(onlineWatcherTimer)
  onlineWatcherTimer = null
  const sync = activeSync
  if (!activeDb || !sync) return
  const cfg = configStore.getGitConfig(activeDb.paths.root)
  if (!cfg.autoSyncEnabled || !cfg.remoteUrl.trim()) return

  let wasOnline = isEffectiveOnline()
  if (!wasOnline) sync.notifyNetworkOffline()
  onlineWatcherTimer = setInterval(() => {
    const online = isEffectiveOnline()
    if (online === wasOnline) return
    wasOnline = online
    if (online) sync.notifyNetworkOnline()
    else sync.notifyNetworkOffline()
  }, 30_000)
}

function getRendererEntryBaseUrl(): string {
  if (rendererEntryUrl) return rendererEntryUrl.split('#', 1)[0]
  const devUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  return new URL(devUrl || pathToFileURL(path.join(__dirname, '../renderer/index.html'))).href.split(
    '#',
    1
  )[0]
}

function workspaceBackgroundColor(theme = configStore.getAppConfig().theme): string {
  return resolveThemePalette(theme, nativeTheme.shouldUseDarkColors).window
}

function updateWindowThemeBackgrounds(theme: ThemeMode): void {
  const background = workspaceBackgroundColor(theme)
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(background)
  if (process.platform === 'win32' && widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.setBackgroundColor(background)
  }
  if (process.platform !== 'darwin' && alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.setBackgroundColor(background)
  }
  for (const { win } of standalonePluginWindows.values()) {
    if (!win.isDestroyed()) win.setBackgroundColor(background)
  }
}

function isAllowedWebToolSubframe(
  event: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>
): boolean {
  if (event.isMainFrame) return false
  try {
    const parsed = new URL(event.url)
    if (
      parsed.protocol === 'mv-offline-app:' &&
      (parsed.host === 'installed' || parsed.host === 'preview')
    ) {
      return true
    }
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
  }, 650)
}

function beginOrbMenuTransitionGuard(): void {
  orbMenuTransitioning = true
  if (orbMenuTransitionTimer) clearTimeout(orbMenuTransitionTimer)
  orbMenuTransitionTimer = setTimeout(() => {
    orbMenuTransitionTimer = null
    orbMenuTransitioning = false
  }, 650)
}

function clearOrbMenuTransitionGuard(): void {
  if (orbMenuTransitionTimer) {
    clearTimeout(orbMenuTransitionTimer)
    orbMenuTransitionTimer = null
  }
  orbMenuTransitioning = false
}

function isWindowTransitioning(): boolean {
  return widgetTransitioning || standalonePluginTransitioning || orbMenuTransitioning
}

function normalizeStandalonePluginId(rawId: string): string {
  const trimmed = String(rawId || '').trim()
  if (trimmed === WARM_STANDBY_PLUGIN_ID) return WARM_STANDBY_PLUGIN_ID
  if (!trimmed || trimmed === 'center' || trimmed === 'plugin-center' || trimmed === '__plugin-center__') {
    return '__plugin-center__'
  }
  return trimmed
}

function resolveStandalonePluginLabel(pluginId: string): string {
  if (pluginId === WARM_STANDBY_PLUGIN_ID) return '独立插件'
  if (pluginId === '__plugin-center__') return '插件中心'
  if (pluginId === 'builtin.screenshot-pin:manager') return '截图与贴图管理'
  return pluginStore?.getPluginManifest(pluginId)?.name || pluginId
}

const preferredPluginWindowSizes = new Map<string, { width: number; height: number }>()
const preferredPluginWindowMaximized = new Map<string, boolean>()
const PLUGIN_WINDOW_PREFS_SAVE_DEBOUNCE_MS = 450
const pendingPluginWindowPrefPatches = new Map<
  string,
  Partial<Omit<PersistedPluginWindowPref, 'updatedAt'>> | null
>()
let pluginWindowPrefsSaveTimer: ReturnType<typeof setTimeout> | null = null

function hydratePluginWindowPreferences(): void {
  if (!configStore) return
  const saved = configStore.getPluginWindowPrefs()
  for (const [pluginId, pref] of Object.entries(saved)) {
    if (!pluginId || pluginId === WARM_STANDBY_PLUGIN_ID) continue
    if (typeof pref.width === 'number' && typeof pref.height === 'number') {
      preferredPluginWindowSizes.set(pluginId, { width: pref.width, height: pref.height })
    }
    if (typeof pref.maximized === 'boolean') {
      preferredPluginWindowMaximized.set(pluginId, pref.maximized)
    }
  }
}

function flushPendingPluginWindowPrefs(): void {
  if (pluginWindowPrefsSaveTimer) {
    clearTimeout(pluginWindowPrefsSaveTimer)
    pluginWindowPrefsSaveTimer = null
  }
  if (pendingPluginWindowPrefPatches.size === 0 || !configStore) return
  const batch: Record<string, Partial<Omit<PersistedPluginWindowPref, 'updatedAt'>> | null> = {}
  for (const [id, patch] of pendingPluginWindowPrefPatches.entries()) {
    batch[id] = patch
  }
  pendingPluginWindowPrefPatches.clear()
  try {
    configStore.updatePluginWindowPrefsBatch(batch)
  } catch (err) {
    console.error('[plugin-window-prefs] Failed to persist window preferences:', err)
  }
}

function schedulePluginWindowPrefPersist(
  pluginId: string,
  patch: Partial<Omit<PersistedPluginWindowPref, 'updatedAt'>> | null
): void {
  if (!pluginId || pluginId === WARM_STANDBY_PLUGIN_ID) return
  if (patch === null) {
    pendingPluginWindowPrefPatches.set(pluginId, null)
  } else {
    const prev = pendingPluginWindowPrefPatches.get(pluginId)
    pendingPluginWindowPrefPatches.set(pluginId, prev ? { ...prev, ...patch } : { ...patch })
  }
  if (pluginWindowPrefsSaveTimer) {
    clearTimeout(pluginWindowPrefsSaveTimer)
  }
  pluginWindowPrefsSaveTimer = setTimeout(() => {
    pluginWindowPrefsSaveTimer = null
    flushPendingPluginWindowPrefs()
  }, PLUGIN_WINDOW_PREFS_SAVE_DEBOUNCE_MS)
  pluginWindowPrefsSaveTimer.unref?.()
}

function rememberPluginWindowSize(pluginId: string, width: number, height: number): void {
  if (!pluginId || pluginId === WARM_STANDBY_PLUGIN_ID) return
  const w = Math.round(width)
  const h = Math.round(height)
  const minimum = getStandalonePluginMinSize(pluginId)
  if (w < minimum.width || h < minimum.height || w > 8192 || h > 8192) return
  const prev = preferredPluginWindowSizes.get(pluginId)
  if (prev && prev.width === w && prev.height === h) return
  preferredPluginWindowSizes.set(pluginId, { width: w, height: h })
  schedulePluginWindowPrefPersist(pluginId, { width: w, height: h })
}

function rememberPluginWindowMaximized(pluginId: string, maximized: boolean): void {
  if (!pluginId || pluginId === WARM_STANDBY_PLUGIN_ID) return
  if (preferredPluginWindowMaximized.get(pluginId) === maximized) return
  preferredPluginWindowMaximized.set(pluginId, maximized)
  schedulePluginWindowPrefPersist(pluginId, { maximized })
}

function resolveInitialPluginMaximized(pluginId: string): boolean {
  if (!pluginId || pluginId === WARM_STANDBY_PLUGIN_ID) return false
  const preferred = preferredPluginWindowMaximized.get(pluginId)
  if (preferred !== undefined) return preferred
  return shouldDefaultMaximizeStandalonePlugin(pluginId, pluginStore?.getPluginManifest(pluginId))
}

function getStandalonePluginMinSize(pluginId: string) {
  return STANDALONE_PLUGIN_WINDOW_SPECS[pluginId]?.minSize ?? defaultWindowSpec.minSize
}

function computeStandalonePluginBounds(pluginId: string, popupSize?: { width: number; height: number }) {
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay()
  const wa = display.workArea
  if (pluginId === WARM_STANDBY_PLUGIN_ID) {
    // Only the host listeners are needed until the first switch. Allocate
    // the full backing surface when a real plugin claims this window.
    const shellSize = { width: 64, height: 64 }
    return fitWindowToWorkArea(wa, shellSize, shellSize)
  }
  const spec = STANDALONE_PLUGIN_WINDOW_SPECS[pluginId] ?? defaultWindowSpec
  if (spec.compactPopup) {
    const preferredPopup = popupSize ?? preferredPluginWindowSizes.get(pluginId) ?? spec.defaultSize
    const { width, height, minWidth, minHeight } = fitWindowToWorkArea(wa, preferredPopup, spec.minSize, 48)
    const mx = Math.min(16, Math.floor((wa.width - width) / 2))
    const my = Math.min(16, Math.floor((wa.height - height) / 2))
    const x = Math.max(wa.x + mx, Math.min(wa.x + wa.width - width - mx, Math.round(cursor.x - width * 0.35)))
    const y = Math.max(wa.y + my, Math.min(wa.y + wa.height - height - my, Math.round(cursor.y + 18)))
    return { x, y, width, height, minWidth, minHeight }
  }
  const preferred = preferredPluginWindowSizes.get(pluginId) ?? spec.defaultSize
  const base = fitWindowToWorkArea(wa, preferred, spec.minSize, 48)
  // Gently cascade newly created independent plugin windows when other plugins are open on the same display
  let openSiblings = 0
  for (const entry of standalonePluginWindows.values()) {
    if (
      entry.pluginId === pluginId ||
      entry.pluginId === WARM_STANDBY_PLUGIN_ID ||
      entry.pluginId === 'builtin.clipboard-history' ||
      entry.hidden ||
      entry.win.isDestroyed() ||
      !entry.win.isVisible()
    ) {
      continue
    }
    const siblingDisplay = screen.getDisplayMatching(entry.win.getBounds())
    if (siblingDisplay.id === display.id) openSiblings++
  }
  if (openSiblings === 0) return base
  const step = (openSiblings % 6) * 28
  const maxX = Math.max(wa.x, wa.x + wa.width - base.width - 16)
  const maxY = Math.max(wa.y, wa.y + wa.height - base.height - 16)
  return {
    ...base,
    x: Math.min(maxX, base.x + step),
    y: Math.min(maxY, base.y + step)
  }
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

function isMainWindowVisibleUnminimized(): boolean {
  return Boolean(
    mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      !mainWindow.isMinimized()
  )
}

function isCursorOnOrbWindow(): boolean {
  if (!orbWindow || orbWindow.isDestroyed() || !orbWindow.isVisible()) return false
  const cursor = getCursorScreenPointSafe()
  if (!cursor) return false
  return isPointInsideRect(cursor, orbWindow.getBounds(), { top: 4, right: 4, bottom: 4, left: 4 })
}

function clearMainWindowHiddenByIsolationFlag(): void {
  mainWindowHiddenByIsolation = false
  if (mainWindowHiddenByIsolationTimer) {
    clearTimeout(mainWindowHiddenByIsolationTimer)
    mainWindowHiddenByIsolationTimer = null
  }
}

const isolationZeroOpacityWindows = new WeakSet<BrowserWindow>()

function suppressWindowOpacityForIsolation(win: BrowserWindow | null | undefined): void {
  if (process.platform !== 'darwin' || !win || win.isDestroyed()) return
  try {
    win.setOpacity(0)
    isolationZeroOpacityWindows.add(win)
  } catch {
    // ignore
  }
}

function restoreWindowOpacityForReveal(win: BrowserWindow | null | undefined): void {
  if (process.platform !== 'darwin' || !win || win.isDestroyed()) return
  if (!isolationZeroOpacityWindows.has(win)) return
  isolationZeroOpacityWindows.delete(win)
  try {
    win.setOpacity(1)
  } catch {
    // ignore
  }
}

function hideMainWindowForIsolation(force = false): void {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    (!force && mainWindow.isFocused()) ||
    mainWindow.isMinimized()
  ) {
    return
  }
  const appHiddenMac = process.platform === 'darwin' && app.isHidden()
  if (!mainWindow.isVisible() && !appHiddenMac) {
    return
  }
  // Keep flag active across macOS's async 'hide' event (~10-20ms after hide() returns) so
  // mainWindow.on('hide') never misclassifies an isolation hide as user-closed and wipes state.
  mainWindowHiddenByIsolation = true
  if (mainWindowHiddenByIsolationTimer) clearTimeout(mainWindowHiddenByIsolationTimer)
  mainWindowHiddenByIsolationTimer = setTimeout(() => {
    mainWindowHiddenByIsolationTimer = null
    mainWindowHiddenByIsolation = false
  }, 350)
  suppressWindowOpacityForIsolation(mainWindow)
  mainWindow.hide()
}

function suspendWorkspacePluginForIsolation(entry: StandalonePluginWindowEntry): void {
  if (entry.hidden || entry.pinned || entry.win.isDestroyed()) return
  entry.suspendedByIsolation = true
  if (entry.win.isVisible() || (process.platform === 'darwin' && app.isHidden())) {
    suppressWindowOpacityForIsolation(entry.win)
    entry.win.hide()
  }
  releaseStandalonePluginSpacePlacement(entry)
}

function isolateOtherUnpinnedPlugins(
  mode: 'all' | 'buried' | 'none',
  excludeWin?: BrowserWindow
): void {
  if (mode === 'none') return
  const appHiddenMac = process.platform === 'darwin' && app.isHidden()
  for (const entry of Array.from(standalonePluginWindows.values())) {
    if (
      entry.win === excludeWin ||
      entry.win.isDestroyed() ||
      (!entry.win.isVisible() && !appHiddenMac)
    ) {
      continue
    }
    const action = decideSiblingPluginIsolationAction({
      platform: process.platform,
      mode,
      launchedFromWorkspace: entry.launchedFromWorkspace,
      pluginId: entry.pluginId,
      pinned: entry.pinned,
      hidden: entry.hidden,
      minimized: entry.win.isMinimized(),
      buriedBehindExternalApp: entry.buriedBehindExternalApp,
      warmStandbyPluginId: WARM_STANDBY_PLUGIN_ID
    })
    if (action === 'suspend') {
      suspendWorkspacePluginForIsolation(entry)
    } else if (action === 'tuck') {
      tuckBuriedStandalonePluginWindow(entry)
    }
  }
}

/**
 * Safely un-hides NSApp on macOS when revealing a single independent auxiliary window (orb menu,
 * standalone plugin, or desktop widget), synchronously re-hiding any unfocused mainWindow or
 * isolated sibling windows that AppKit restores from its hidden list before any frame paints.
 */
function showHiddenAppIsolatedMac(
  targetWin: BrowserWindow,
  options: {
    hideUnfocusedMainWindow: boolean
    isolatePluginsMode: 'all' | 'buried' | 'none'
    parkBuriedUnpinnedWidget: boolean
  }
): void {
  if (process.platform !== 'darwin' || !app.isHidden()) return
  // Principle-level zero-flash barrier: set opacity=0 on every non-target window BEFORE app.show()
  // so AppKit's unhide pass can NEVER visually flash mainWindow, closed plugins, or parked widget
  // even if the user manually hid the app with Cmd+H.
  if (options.hideUnfocusedMainWindow && mainWindow && !mainWindow.isDestroyed()) {
    suppressWindowOpacityForIsolation(mainWindow)
  }
  for (const entry of Array.from(standalonePluginWindows.values())) {
    if (entry.win === targetWin || entry.win.isDestroyed()) continue
    if (
      entry.hidden ||
      entry.suspendedByIsolation ||
      (options.isolatePluginsMode !== 'none' && !entry.pinned)
    ) {
      suppressWindowOpacityForIsolation(entry.win)
    }
  }
  if (
    widgetWindow &&
    widgetWindow !== targetWin &&
    !widgetWindow.isDestroyed() &&
    (options.parkBuriedUnpinnedWidget || !widgetRequestedVisible || !configStore.getWidgetBounds().alwaysOnTop)
  ) {
    suppressWindowOpacityForIsolation(widgetWindow)
  }
  restoreWindowOpacityForReveal(targetWin)
  app.show()
  if (
    options.hideUnfocusedMainWindow &&
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible()
  ) {
    hideMainWindowForIsolation(true)
  }
  for (const entry of Array.from(standalonePluginWindows.values())) {
    if (entry.win === targetWin || entry.win.isDestroyed() || !entry.win.isVisible()) continue
    if (entry.hidden || entry.suspendedByIsolation) {
      suppressWindowOpacityForIsolation(entry.win)
      entry.win.hide()
      releaseStandalonePluginSpacePlacement(entry)
    }
  }
  if (options.isolatePluginsMode !== 'none') {
    isolateOtherUnpinnedPlugins(options.isolatePluginsMode, targetWin)
  }
  if (
    options.parkBuriedUnpinnedWidget &&
    widgetWindow &&
    widgetWindow !== targetWin &&
    !widgetWindow.isDestroyed() &&
    widgetWindow.isVisible()
  ) {
    if (!widgetRequestedVisible || !configStore.getWidgetBounds().alwaysOnTop) {
      suppressWindowOpacityForIsolation(widgetWindow)
      widgetWindow.hide()
      releaseWidgetTemporarySpacePlacement(widgetWindow)
    }
  }
}

function restoreWorkspacePluginsOnMainReveal(
  restoreSuspended: boolean,
  mainFocusedAtBeforeReveal: number
): void {
  if (isQuitting || !isMainWindowVisibleUnminimized()) return
  const entries = Array.from(standalonePluginWindows.values())
    .filter((entry) => {
      if (entry.win.isDestroyed()) return false
      if (
        !isWorkspacePreservablePlugin({
          pluginId: entry.pluginId,
          launchedFromWorkspace: entry.launchedFromWorkspace,
          hidden: entry.hidden,
          minimized: entry.win.isMinimized(),
          warmStandbyPluginId: WARM_STANDBY_PLUGIN_ID
        })
      ) {
        return false
      }
      if (entry.suspendedByIsolation) return restoreSuspended
      return entry.win.isVisible() && entry.buriedBehindExternalApp
    })
    .sort((a, b) => a.lastFocusedAt - b.lastFocusedAt)

  if (entries.length === 0) return

  let anyPlacedAboveMain = false
  const mainFullscreen = Boolean(
    process.platform === 'darwin' && mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()
  )
  for (const entry of entries) {
    if (entry.win.isDestroyed() || entry.hidden) continue
    const wasSuspended = entry.suspendedByIsolation
    const wasAboveMain = entry.lastFocusedAt > mainFocusedAtBeforeReveal
    entry.suspendedByIsolation = false
    entry.buriedBehindExternalApp = false
    entry.openedFromBackground = false
    if (mainFullscreen && !entry.pinned && !entry.win.isAlwaysOnTop()) {
      entry.win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
      entry.win.setAlwaysOnTop(true, 'floating')
    }
    if (wasSuspended) {
      restoreWindowOpacityForReveal(entry.win)
      entry.win.showInactive()
    }
    if (wasAboveMain) {
      entry.win.moveTop()
      anyPlacedAboveMain = true
    }
  }
  if (!anyPlacedAboveMain && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
    mainWindow.moveTop()
    mainWindow.focus()
  }
}

function clearStandalonePluginBackgroundFlags(): void {
  widgetOpenedFromBackground = false
  for (const entry of standalonePluginWindows.values()) {
    entry.openedFromBackground = false
  }
}

function parkBuriedUnpinnedWidgetIfNeeded(forceAllUnpinned: boolean): void {
  const appHiddenMac = process.platform === 'darwin' && app.isHidden()
  if (
    !widgetRequestedVisible ||
    !widgetWindow ||
    widgetWindow.isDestroyed() ||
    (!widgetWindow.isVisible() && !appHiddenMac) ||
    configStore.getWidgetBounds().alwaysOnTop
  ) {
    return
  }
  if (!forceAllUnpinned && !widgetBuriedBehindExternalApp) return
  parkWidgetWindow(widgetWindow)
  broadcastWidgetState()
}

function isMainWorkspaceForeground(): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized()) {
    return false
  }
  if (mainWindow.isFocused()) return true
  const focused = BrowserWindow.getFocusedWindow()
  if (!focused || focused.isDestroyed()) return false
  if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow === focused && !orbMenuOpenedFromBackground) {
    return true
  }
  if (widgetWindow && !widgetWindow.isDestroyed() && widgetWindow === focused && !widgetOpenedFromBackground) {
    return true
  }
  for (const entry of standalonePluginWindows.values()) {
    if (entry.win === focused && !entry.openedFromBackground) return true
  }
  return false
}

function releaseStandalonePluginSpacePlacement(entry: StandalonePluginWindowEntry): void {
  const { win } = entry
  if (process.platform !== 'darwin' || entry.pinned || win.isDestroyed() || !win.isAlwaysOnTop()) return
  win.setAlwaysOnTop(false)
  win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
}

function tuckBuriedStandalonePluginWindow(entry: StandalonePluginWindowEntry): void {
  if (entry.hidden || entry.win.isDestroyed()) return
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  if (entry.blurHideTimer) {
    clearTimeout(entry.blurHideTimer)
    entry.blurHideTimer = null
  }
  entry.hidden = true
  entry.revealed = false
  entry.launchedFromWorkspace = false
  entry.suspendedByIsolation = false
  entry.buriedBehindExternalApp = false
  entry.pendingEditPayload = null
  entry.pendingInitialText = null
  entry.pendingInvocationContext = null
  entry.pendingHandoff = null
  entry.webToolLastLayout = null
  hideAllEntryWebToolTabs(entry)
  scheduleHiddenWebToolRelease(entry)
  if (!entry.win.webContents.isDestroyed()) {
    entry.win.webContents.send('plugin-window:visibility', false, entry.revealRevision)
    entry.win.webContents.setBackgroundThrottling(true)
  }
  suppressWindowOpacityForIsolation(entry.win)
  entry.win.hide()
  releaseStandalonePluginSpacePlacement(entry)
  scheduleClosedStandalonePluginRecycling(entry)
}

function showStandalonePluginWindowOnActiveSpace(
  entry: StandalonePluginWindowEntry,
  recenterIfOtherDisplay: boolean
): void {
  if (entry.win.isDestroyed()) return
  if (entry.blurHideTimer) {
    clearTimeout(entry.blurHideTimer)
    entry.blurHideTimer = null
  }
  entry.hidden = false
  entry.buriedBehindExternalApp = false
  entry.win.webContents.setBackgroundThrottling(false)
  cancelPendingExternalActivateMac()
  beginStandalonePluginTransitionGuard()

  let shouldMaximize = entry.pendingDefaultMaximize
  entry.pendingDefaultMaximize = false

  if (entry.win.isMinimized()) {
    entry.win.restore()
  }

  if (recenterIfOtherDisplay) {
    const cursor = screen.getCursorScreenPoint()
    const targetDisplay = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay()
    const currentBounds = entry.win.getBounds()
    const currentDisplay = screen.getDisplayMatching(currentBounds)
    const workArea = targetDisplay.workArea
    if (entry.pluginId === 'builtin.clipboard-history' && entry.openedFromBackground && !entry.pinned) {
      // Win+V ergonomics: pop open right near the user's cursor, clamped safely inside workArea
      const { minWidth, minHeight, ...bounds } = computeStandalonePluginBounds(entry.pluginId, currentBounds)
      entry.win.setMinimumSize(minWidth, minHeight)
      entry.win.setBounds(bounds, false)
    } else if (
      currentDisplay.id !== targetDisplay.id ||
      currentBounds.width > workArea.width ||
      currentBounds.height > workArea.height
    ) {
      const wasMaximized = entry.win.isMaximized()
      if (wasMaximized) {
        shouldMaximize = true
        entry.repositioningMaximize = true
        entry.win.unmaximize()
        entry.repositioningMaximize = false
      }
      const restoreSize = wasMaximized
        ? preferredPluginWindowSizes.get(entry.pluginId) ??
          (STANDALONE_PLUGIN_WINDOW_SPECS[entry.pluginId] ?? defaultWindowSpec).defaultSize
        : currentBounds
      const { minWidth, minHeight, ...bounds } = fitWindowToWorkArea(
        workArea,
        restoreSize,
        getStandalonePluginMinSize(entry.pluginId),
        48
      )
      entry.win.setMinimumSize(minWidth, minHeight)
      entry.win.setBounds(bounds, false)
    }
  }

  // Read foreground focus BEFORE closing orbMenuWindow so orb->plugin handoff never looks like an external app switch.
  const focusedBeforeOrbClose = BrowserWindow.getFocusedWindow()
  const fromRecentOrbHandoff =
    Date.now() - orbMenuHandoffAt < 1_500 && orbMenuHandoffHadForegroundMarkVaultWindow
  const effectiveFocused =
    focusedBeforeOrbClose && focusedBeforeOrbClose !== orbWindow ? focusedBeforeOrbClose : null
  if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
    closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
  }
  const plan = decideIndependentRevealAction({
    platform: process.platform,
    domain: 'plugin',
    openedFromBackground: entry.openedFromBackground,
    appHidden: Boolean(process.platform === 'darwin' && app.isHidden()),
    externalAppForeground: !effectiveFocused && !fromRecentOrbHandoff,
    focusedWindowFullscreen: Boolean(
      effectiveFocused && !effectiveFocused.isDestroyed() && effectiveFocused.isFullScreen()
    ),
    mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
    mainWindowBuriedBehindExternalApp
  })
  if (plan.hideUnfocusedMainWindow) {
    hideMainWindowForIsolation()
  }
  if (plan.tuckOtherUnpinnedPlugins !== 'none') {
    isolateOtherUnpinnedPlugins(plan.tuckOtherUnpinnedPlugins, entry.win)
  }
  if (plan.parkBuriedUnpinnedWidget) {
    parkBuriedUnpinnedWidgetIfNeeded(true)
  }
  if (plan.showHiddenApp && process.platform === 'darwin' && app.isHidden()) {
    showHiddenAppIsolatedMac(entry.win, {
      hideUnfocusedMainWindow: plan.hideUnfocusedMainWindow,
      isolatePluginsMode: plan.tuckOtherUnpinnedPlugins,
      parkBuriedUnpinnedWidget: plan.parkBuriedUnpinnedWidget
    })
  }
  if (plan.needsSpacePlacement && !entry.pinned && !entry.win.isAlwaysOnTop()) {
    entry.win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
    entry.win.setAlwaysOnTop(true, 'floating')
  }

  if (process.platform === 'win32') {
    if (shouldMaximize && !entry.win.isMaximized()) {
      entry.repositioningMaximize = true
      entry.win.maximize()
      entry.repositioningMaximize = false
    }
    focusWindowReliablyWin32(entry.win, () => entry.pinned)
    if (shouldMaximize && !entry.win.isMaximized()) {
      entry.repositioningMaximize = true
      entry.win.maximize()
      entry.repositioningMaximize = false
    }
  } else {
    if (entry.win.isMinimized()) {
      entry.win.restore()
    }
    // Show the target window BEFORE activating NSApp so macOS always has a visible keyable window
    // on the current Space and never raises mainWindow or switches Spaces.
    if (shouldMaximize && !entry.win.isMaximized()) {
      suppressWindowOpacityForIsolation(entry.win)
      entry.win.show()
      entry.repositioningMaximize = true
      entry.win.maximize()
      entry.repositioningMaximize = false
      restoreWindowOpacityForReveal(entry.win)
    } else {
      restoreWindowOpacityForReveal(entry.win)
      entry.win.show()
    }
    if (plan.stealAppFocus && process.platform === 'darwin') {
      app.focus({ steal: true })
    }
    entry.win.moveTop()
    entry.win.focus()
  }
  if (shouldMaximize && !entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
    entry.win.webContents.send('plugin-window:maximized-changed', entry.win.isMaximized())
  }
  if (entry.pluginId === 'builtin.clipboard-history' && !entry.win.webContents.isDestroyed()) {
    entry.win.webContents.focus()
  }

  entry.lastFocusedAt = Date.now()
}

function revealStandalonePluginWindowIfReady(entry: StandalonePluginWindowEntry): void {
  if (
    entry.pluginId === WARM_STANDBY_PLUGIN_ID ||
    entry.hidden ||
    entry.revealed ||
    entry.win.isDestroyed()
  ) {
    return
  }
  if (!entry.contentPainted) {
    if (entry.launchPageReady && !entry.revealFallbackTimer) {
      // A missed paint notification must not leave a cached window hidden indefinitely.
      entry.revealFallbackTimer = setTimeout(() => {
        entry.revealFallbackTimer = null
        if (entry.hidden || entry.revealed || entry.win.isDestroyed()) return
        entry.revealed = true
        showStandalonePluginWindowOnActiveSpace(entry, true)
      }, 1_200)
    }
    return
  }
  entry.revealed = true
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  deliverStandalonePluginEdit(entry)
  deliverStandalonePluginInitialText(entry)
  deliverStandalonePluginHandoff(entry)
  showStandalonePluginWindowOnActiveSpace(entry, true)
}

function deliverStandalonePluginEdit(entry: StandalonePluginWindowEntry): void {
  if (
    (!entry.contentPainted && !entry.standbyMounted) ||
    entry.hidden ||
    entry.win.isDestroyed() ||
    !entry.pendingEditPayload
  ) {
    return
  }
  const payload = entry.pendingEditPayload
  entry.pendingEditPayload = null
  entry.win.webContents.send('screenshot:edit-in-workbench', payload)
}

function deliverStandalonePluginInitialText(entry: StandalonePluginWindowEntry): void {
  if (
    (!entry.contentPainted && !entry.standbyMounted) ||
    entry.hidden ||
    entry.win.isDestroyed() ||
    (typeof entry.pendingInitialText !== 'string' && entry.pendingInvocationContext === null)
  ) {
    return
  }
  const text = entry.pendingInitialText
  const context = entry.pendingInvocationContext
  entry.pendingInitialText = null
  entry.pendingInvocationContext = null
  entry.win.webContents.send('plugin-window:initial-text', text ?? '', context)
}

function deliverStandalonePluginHandoff(entry: StandalonePluginWindowEntry): void {
  if (
    (!entry.contentPainted && !entry.standbyMounted) ||
    entry.hidden ||
    entry.win.isDestroyed() ||
    !entry.pendingHandoff
  ) {
    return
  }
  const payload = entry.pendingHandoff
  entry.pendingHandoff = null
  entry.win.webContents.send('plugin-window:handoff', payload)
}

function clearStandalonePluginIdleTimer(entry: StandalonePluginWindowEntry): void {
  if (entry.idleDestroyTimer) {
    clearTimeout(entry.idleDestroyTimer)
  }
  entry.idleDestroyTimer = null
}

function clearWebToolIdleTimer(entry: StandalonePluginWindowEntry): void {
  if (entry.webToolIdleTimer) {
    clearTimeout(entry.webToolIdleTimer)
    entry.webToolIdleTimer = null
  }
}

function isWebToolPlugin(pluginId: string): boolean {
  if (!pluginId || pluginId === WARM_STANDBY_PLUGIN_ID || pluginId === '__plugin-center__') return false
  const manifest = pluginStore?.getPluginManifest(pluginId)
  return manifest?.kind === 'web-tool' && !manifest.aiAppGenerated
}

function getPluginPreloadKind(pluginId: string): string | undefined {
  if (pluginId === WARM_STANDBY_PLUGIN_ID || pluginId === '__plugin-center__') return undefined
  const manifest = pluginStore?.getPluginManifest(pluginId)
  return manifest?.kind === 'web-tool' && manifest.aiAppGenerated ? 'offline-app' : manifest?.kind
}

function isWebToolEntry(entry: StandalonePluginWindowEntry): boolean {
  return Boolean(entry.webToolView) || isWebToolPlugin(entry.pluginId)
}

function isWebToolKeepAlive(pluginId: string): boolean {
  return isWebToolPlugin(pluginId) && configStore.isWebToolKeepAlive(pluginId)
}

function getRunningWebToolPluginIds(): string[] {
  const ids: string[] = []
  for (const entry of standalonePluginWindows.values()) {
    if (entry.win.isDestroyed() || !isWebToolEntry(entry)) continue
    if (entry.webToolView || !entry.hidden) {
      if (!ids.includes(entry.pluginId)) ids.push(entry.pluginId)
    }
  }
  return ids
}

function publishRunningWebTools(): void {
  const ids = getRunningWebToolPluginIds()
  const key = ids.join('\n')
  if (key === lastBroadcastRunningWebToolsKey) return
  lastBroadcastRunningWebToolsKey = key
  sendToAllWindows('web-tool:running-changed', ids)
}

function summarizeEntryWebToolTabs(entry: StandalonePluginWindowEntry): WebToolTabSummary[] {
  const list = entry.webToolTabs ?? []
  const activeId = entry.activeWebToolTabId ?? list[0]?.id ?? ''
  const fallbackName = pluginStore?.getPluginManifest(entry.pluginId)?.name ?? '网页'
  return list.map((tab) => ({
    id: tab.id,
    title: deriveWebToolTabLabel(tab.title, tab.url, fallbackName),
    url: tab.url,
    status: tab.status,
    active: tab.id === activeId
  }))
}

function publishEntryWebToolTabs(entry: StandalonePluginWindowEntry): WebToolTabSummary[] {
  const tabs = summarizeEntryWebToolTabs(entry)
  if (!entry.win.isDestroyed()) {
    entry.win.webContents.send('web-tool:tabs', tabs)
  }
  return tabs
}

function hideAllEntryWebToolTabs(entry: StandalonePluginWindowEntry): void {
  const list = entry.webToolTabs
  if (list && list.length > 0) {
    for (const tab of list) tab.view.setLayout(null, false)
    return
  }
  entry.webToolView?.setLayout(null, false)
}

function destroyEntryWebToolView(entry: StandalonePluginWindowEntry): boolean {
  clearWebToolIdleTimer(entry)
  const list = entry.webToolTabs
  let destroyedAny = false
  if (list && list.length > 0) {
    for (const tab of list) {
      tab.view.destroy()
    }
    entry.webToolTabs = undefined
    entry.activeWebToolTabId = undefined
    entry.webToolView = undefined
    entry.webToolLastLayout = null
    destroyedAny = true
  } else if (entry.webToolView) {
    entry.webToolView.destroy()
    entry.webToolView = undefined
    entry.webToolLastLayout = null
    destroyedAny = true
  }
  if (destroyedAny) {
    publishRunningWebTools()
  }
  return destroyedAny
}

function scheduleHiddenWebToolRelease(entry: StandalonePluginWindowEntry): void {
  clearWebToolIdleTimer(entry)
  if (!entry.webToolView) {
    return
  }
  if (isWebToolKeepAlive(entry.pluginId)) {
    return
  }
  const policy = configStore.getMemoryPolicy()
  const delayMs = policy === 'eco' ? 5_000 : policy === 'performance' ? 90_000 : 25_000
  entry.webToolIdleTimer = setTimeout(() => {
    entry.webToolIdleTimer = null
    if (entry.hidden && !isWebToolKeepAlive(entry.pluginId)) {
      destroyEntryWebToolView(entry)
    }
  }, delayMs)
}

function scheduleStandalonePluginRecycling(entry: StandalonePluginWindowEntry, delayMs: number): void {
  clearStandalonePluginIdleTimer(entry)
  if (frequentStandalonePluginIds.has(entry.pluginId) || isWebToolKeepAlive(entry.pluginId)) {
    return
  }
  entry.idleDestroyTimer = setTimeout(() => {
    entry.idleDestroyTimer = null
    if (entry.hidden && !isWebToolKeepAlive(entry.pluginId)) {
      const wasStandby = entry.pluginId === WARM_STANDBY_PLUGIN_ID
      destroyStandalonePluginWindow(entry, { silent: true })
      if (!wasStandby) {
        scheduleStandbyShellReplenish(800)
      }
    }
  }, delayMs)
}

function scheduleClosedStandalonePluginRecycling(entry: StandalonePluginWindowEntry, balancedDelayMs = 25_000): void {
  const policy = configStore.getMemoryPolicy()
  scheduleStandalonePluginRecycling(entry, policy === 'eco' ? 250 : policy === 'performance' ? 90_000 : balancedDelayMs)
  if (policy === 'performance') {
    return
  }

  for (const other of standalonePluginWindows.values()) {
    if (other !== entry && other.hidden && other.pluginId !== WARM_STANDBY_PLUGIN_ID) {
      scheduleStandalonePluginRecycling(other, 250)
    }
  }
}

function resumeStandalonePluginWindow(entry: StandalonePluginWindowEntry): void {
  if (intentPrewarmEntry === entry) {
    intentPrewarmEntry = null
  }
  clearStandalonePluginIdleTimer(entry)
  clearWebToolIdleTimer(entry)
  const updatedInputBeforeReveal = !entry.revealed && entry.standbyMounted &&
    (entry.pendingEditPayload !== null || entry.pendingInitialText !== null || entry.pendingInvocationContext !== null || entry.pendingHandoff !== null)
  if (entry.hidden || updatedInputBeforeReveal) {
    entry.hidden = false
    entry.revealRevision++
    entry.contentPainted = false
    entry.win.webContents.setBackgroundThrottling(false)
    if (entry.standbyMounted) {
      sendPluginNoteAvailabilityToEntry(entry)
      deliverStandalonePluginEdit(entry)
      deliverStandalonePluginInitialText(entry)
      deliverStandalonePluginHandoff(entry)
      entry.win.webContents.send('plugin-window:visibility', true, entry.revealRevision)
    }
  }
  if (entry.revealed) {
    if (entry.standbyMounted) {
      sendPluginNoteAvailabilityToEntry(entry)
    }
    deliverStandalonePluginEdit(entry)
    deliverStandalonePluginInitialText(entry)
    deliverStandalonePluginHandoff(entry)
    if (
      entry.pluginId === 'builtin.clipboard-history' &&
      !entry.win.isDestroyed() &&
      !entry.win.isFocused() &&
      entry.standbyMounted
    ) {
      entry.revealRevision++
      entry.win.webContents.send('plugin-window:visibility', true, entry.revealRevision)
    }
    showStandalonePluginWindowOnActiveSpace(entry, true)
  } else {
    revealStandalonePluginWindowIfReady(entry)
  }
}

function focusAlreadyVisibleMainWindowOnAuxClose(): void {
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized() &&
    !(process.platform === 'darwin' && app.isHidden())
  ) {
    mainWindow.focus()
  }
}

function hideStandalonePluginWindow(
  entry: StandalonePluginWindowEntry,
  switching = false,
  skipExternalActivate = false
): void {
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  if (entry.blurHideTimer) {
    clearTimeout(entry.blurHideTimer)
    entry.blurHideTimer = null
  }
  const win = entry.win
  if (win.isDestroyed() || entry.hidden) return

  cancelWorkbenchJob(win.webContents.id)
  entry.hidden = true
  entry.revealed = false
  entry.launchedFromWorkspace = false
  entry.suspendedByIsolation = false
  entry.buriedBehindExternalApp = false
  entry.pendingEditPayload = null
  entry.pendingInitialText = null
  entry.pendingInvocationContext = null
  entry.pendingHandoff = null
  entry.webToolLastLayout = null
  hideAllEntryWebToolTabs(entry)
  scheduleHiddenWebToolRelease(entry)
  win.webContents.send('plugin-window:visibility', false, entry.revealRevision)
  win.webContents.setBackgroundThrottling(true)
  scheduleClosedStandalonePluginRecycling(entry)
  endShortcutRecording(win.webContents)
  beginStandalonePluginTransitionGuard()
  if (switching) {
    win.hide()
    releaseStandalonePluginSpacePlacement(entry)
    return
  }

  // If the user already focused another MarkVault window (e.g. mainWindow or another plugin),
  // hide ONLY this window without disturbing focus or calling app.hide().
  const focusedOther = BrowserWindow.getFocusedWindow()
  const anotherAppWindowFocused = Boolean(
    focusedOther &&
      !focusedOther.isDestroyed() &&
      focusedOther !== win &&
      focusedOther !== orbWindow
  )
  const plan = decideAuxWindowCloseAction({
    platform: process.platform,
    isQuitting,
    openedFromBackground: entry.openedFromBackground,
    anotherAppWindowFocused,
    skipExternalActivate,
    mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    mainWindowMinimized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()),
    mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
    hasOtherVisibleNonBuriedOverlay: hasVisibleNonBuriedAuxOverlay(win),
    hasOtherVisibleStandalonePlugin: hasOtherVisibleStandalonePlugin(win),
    hasOtherVisibleNonBuriedSiblingPlugin: hasVisibleNonBuriedStandalonePlugin(win),
    selfFocused: win.isFocused()
  })

  if (plan.tuckBuriedUnpinnedPlugins) {
    // Isolate buried unpinned sibling plugins so closing this window never photobombs a stale
    // plugin from behind an external app, while keeping actively visible side-by-side plugins intact.
    const tuckAllUnpinned = plan.hideAppBeforeWindowHide
    if (process.platform === 'darwin') {
      isolateOtherUnpinnedPlugins(tuckAllUnpinned ? 'all' : 'buried', win)
    } else {
      tuckUnpinnedStandalonePlugins(!tuckAllUnpinned, win, true)
    }
  }
  if (plan.hideMainWindowFirst) {
    hideMainWindowForIsolation()
  }
  if (plan.focusMainWindowFirst) {
    focusAlreadyVisibleMainWindowOnAuxClose()
  }
  if (process.platform === 'darwin') {
    if (plan.hideAppBeforeWindowHide) {
      // Order out this window BEFORE calling app.hide() (mainWindow & sibling unpinned plugins are
      // already isolated above), so AppKit NEVER records this closed plugin in its _hiddenWindows
      // restore list and can never flash it back on screen during the next app.show().
      suppressWindowOpacityForIsolation(win)
      win.hide()
      if (!isQuitting) {
        app.hide()
      }
    } else if (plan.blurWindowBeforeHide) {
      win.blur()
      suppressWindowOpacityForIsolation(win)
      win.hide()
    } else {
      win.hide()
    }
    releaseStandalonePluginSpacePlacement(entry)
    if (plan.reactivateExternalApp && lastExternalPidMac) {
      void activatePidMac(lastExternalPidMac)
    }
    return
  }
  if (plan.blurWindowBeforeHide) {
    win.blur()
  }
  win.hide()
  releaseStandalonePluginSpacePlacement(entry)
}

function closeStandalonePluginWindow(entry: StandalonePluginWindowEntry): void {
  if (STANDALONE_PLUGIN_WINDOW_SPECS[entry.pluginId]?.destroyOnClose) {
    setImmediate(() => destroyStandalonePluginWindow(entry))
    return
  }
  if (isWebToolEntry(entry) && !isWebToolKeepAlive(entry.pluginId)) {
    destroyStandalonePluginWindow(entry)
    return
  }
  hideStandalonePluginWindow(entry)
}

function minimizeStandalonePluginWindow(entry: StandalonePluginWindowEntry): void {
  if (entry.win.isDestroyed() || entry.hidden) return
  clearStandalonePluginIdleTimer(entry)
  clearWebToolIdleTimer(entry)
  if (entry.blurHideTimer) {
    clearTimeout(entry.blurHideTimer)
    entry.blurHideTimer = null
  }
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  if (!entry.pinned) {
    releaseStandalonePluginSpacePlacement(entry)
  }
  beginStandalonePluginTransitionGuard()
  entry.win.minimize()
}

function dismissStandalonePluginOnRepeatShortcut(entry: StandalonePluginWindowEntry): void {
  const behavior = pluginStore?.getRepeatShortcutBehavior(entry.pluginId) ?? 'close'
  if (behavior === 'minimize') {
    minimizeStandalonePluginWindow(entry)
    return
  }
  closeStandalonePluginWindow(entry)
}

function destroyStandalonePluginWindow(
  entry: StandalonePluginWindowEntry,
  options?: { silent?: boolean }
): void {
  if (
    entry.pluginId === shelfId &&
    standalonePluginWindows.get(shelfId) === entry &&
    !(shelfWindow && !shelfWindow.isDestroyed() && shelfWindow.isVisible())
  ) {
    stopShelf(true)
  }
  if(!entry.win.isDestroyed()){
    const timer=closingToolWindows.get(entry.win)
    if(timer){clearTimeout(timer);closingToolWindows.delete(entry.win)}
  }
  clearStandalonePluginIdleTimer(entry)
  destroyEntryWebToolView(entry)
  entry.pendingEditPayload = null
  entry.pendingInitialText = null
  entry.pendingInvocationContext = null
  entry.pendingHandoff = null
  if (entry.revealFallbackTimer) {
    clearTimeout(entry.revealFallbackTimer)
    entry.revealFallbackTimer = null
  }
  if (entry.blurHideTimer) {
    clearTimeout(entry.blurHideTimer)
    entry.blurHideTimer = null
  }
  const wasVisible = !entry.hidden && !entry.win.isDestroyed() && entry.win.isVisible()
  for (const [key, val] of Array.from(standalonePluginWindows.entries())) {
    if (val === entry) {
      standalonePluginWindows.delete(key)
    }
  }
  publishRunningWebTools()
  const win = entry.win
  if (win.isDestroyed()) {
    return
  }

  const wcId = win.webContents.id
  cancelWorkbenchJob(wcId)
  screenshotService?.clearSubscribersForWebContents(wcId)
  clearClipboardSubscribersForWebContents(wcId)
  if (!isQuitting && wasVisible) {
    endShortcutRecording(win.webContents)
  }

  if (!options?.silent && wasVisible && !isQuitting) {
    const focusedOther = BrowserWindow.getFocusedWindow()
    const anotherAppWindowFocused = Boolean(
      focusedOther &&
        !focusedOther.isDestroyed() &&
        focusedOther !== win &&
        focusedOther !== orbWindow
    )
    const plan = decideAuxWindowCloseAction({
      platform: process.platform,
      isQuitting,
      openedFromBackground: entry.openedFromBackground,
      anotherAppWindowFocused,
      mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
      mainWindowMinimized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()),
      mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
      hasOtherVisibleNonBuriedOverlay: hasVisibleNonBuriedAuxOverlay(win),
      hasOtherVisibleStandalonePlugin: hasOtherVisibleStandalonePlugin(win),
      hasOtherVisibleNonBuriedSiblingPlugin: hasVisibleNonBuriedStandalonePlugin(win),
      selfFocused: win.isFocused()
    })
    beginStandalonePluginTransitionGuard()
    if (plan.tuckBuriedUnpinnedPlugins) {
      const tuckAllUnpinned = plan.hideAppBeforeWindowHide
      if (process.platform === 'darwin') {
        isolateOtherUnpinnedPlugins(tuckAllUnpinned ? 'all' : 'buried', win)
      } else {
        tuckUnpinnedStandalonePlugins(!tuckAllUnpinned, win, true)
      }
    }
    if (plan.hideMainWindowFirst) {
      hideMainWindowForIsolation()
    }
    if (plan.focusMainWindowFirst && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
      mainWindow.focus()
    }
    if (plan.hideAppBeforeWindowHide) {
      suppressWindowOpacityForIsolation(win)
      win.hide()
      app.hide()
    } else if (plan.blurWindowBeforeHide) {
      win.blur()
    }
    win.destroy()
    if (plan.reactivateExternalApp && process.platform === 'darwin' && lastExternalPidMac) {
      void activatePidMac(lastExternalPidMac)
    }
    return
  }
  win.destroy()
}

function failStandalonePluginWindow(entry: StandalonePluginWindowEntry, detail: string): void {
  if (entry.win.isDestroyed() || isQuitting) return
  const shouldNotify = !entry.hidden
  destroyStandalonePluginWindow(entry, { silent: true })
  if (shouldNotify) {
    void dialog.showMessageBox({
      type: 'error',
      message: `无法打开「${entry.label}」`,
      detail,
      buttons: ['关闭']
    }).catch(() => undefined)
  }
}

function closeAllStandalonePluginWindows(): void {
  if (standalonePrewarmTimer) {
    clearTimeout(standalonePrewarmTimer)
    standalonePrewarmTimer = null
  }
  if (standbyReplenishTimer) {
    clearTimeout(standbyReplenishTimer)
    standbyReplenishTimer = null
  }
  if (externalBlurCheckTimer) {
    clearTimeout(externalBlurCheckTimer)
    externalBlurCheckTimer = null
  }
  if (standalonePluginTransitionTimer) {
    clearTimeout(standalonePluginTransitionTimer)
    standalonePluginTransitionTimer = null
  }
  standalonePluginTransitioning = false
  for (const entry of Array.from(standalonePluginWindows.values())) {
    clearStandalonePluginIdleTimer(entry)
    destroyEntryWebToolView(entry)
    entry.pendingEditPayload = null
    entry.pendingInitialText = null
    entry.pendingInvocationContext = null
    entry.pendingHandoff = null
    if (entry.revealFallbackTimer) {
      clearTimeout(entry.revealFallbackTimer)
      entry.revealFallbackTimer = null
    }
    if (entry.blurHideTimer) {
      clearTimeout(entry.blurHideTimer)
      entry.blurHideTimer = null
    }
    if (!entry.win.isDestroyed()) {
      const wcId = entry.win.webContents.id
      screenshotService?.clearSubscribersForWebContents(wcId)
      clearClipboardSubscribersForWebContents(wcId)
      entry.win.destroy()
    }
  }
  standalonePluginWindows.clear()
}

function attachStandalonePluginInputShortcuts(
  entry: StandalonePluginWindowEntry,
  contents = entry.win.webContents
): void {
  const isMac = process.platform === 'darwin'
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat || globalShortcutManager?.isPaused()) return
    const mod = isMac ? input.meta && !input.control : input.control && !input.meta
    if (!mod || input.alt) return
    if (!input.shift && input.code === 'KeyW') {
      // Let JsonToolModal handle Mod+W in renderer to close individual tabs before closing the window
      if (entry.pluginId === 'builtin.json-workbench') return
      event.preventDefault()
      if (isWebToolEntry(entry) && !isWebToolKeepAlive(entry.pluginId)) {
        setImmediate(() => {
          if (!entry.win.isDestroyed()) destroyStandalonePluginWindow(entry)
        })
      } else {
        hideStandalonePluginWindow(entry)
      }
      return
    }
    if (input.shift && input.code === 'KeyW' && isWebToolEntry(entry)) {
      event.preventDefault()
      setImmediate(() => {
        if (!entry.win.isDestroyed()) destroyStandalonePluginWindow(entry)
      })
      return
    }
    if (input.shift) {
      let nextId: string | null = null
      if (input.code === 'KeyP') nextId = '__plugin-center__'
      else if (input.code === 'KeyJ') nextId = 'builtin.json-workbench'
      else if (input.code === 'KeyE') nextId = 'builtin.sql-escape'
      else if (input.code === 'KeyU') nextId = 'builtin.dev-toolbox'
      else if (input.code === 'KeyA') nextId = 'builtin.screenshot-pin'
      if (nextId) {
        event.preventDefault()
        if (nextId === 'builtin.screenshot-pin') {
          void screenshotService?.triggerGlobalCapture()
        } else if (nextId === entry.pluginId) {
          if (shouldHideStandalonePluginOnRepeatShortcut(entry)) {
            dismissStandalonePluginOnRepeatShortcut(entry)
          }
        } else {
          // Open the target plugin in its own independent window without affecting the current plugin
          toggleStandalonePluginWindow(nextId, { fromWorkspace: !entry.openedFromBackground })
        }
      }
    }
  })
}

function createStandalonePluginEntry(
  pluginId: string,
  openedFromBackground: boolean,
  editPayload: { pinId?: string; dataUrl: string; width: number; height: number } | null,
  prewarming = false,
  initialText: string | null = null,
  invocationContext: PluginInvocationContext | null = null,
  handoff: PluginHandoffPayload | null = null,
  launchedFromWorkspace = false
): StandalonePluginWindowEntry {
  const isStandby = pluginId === WARM_STANDBY_PLUGIN_ID
  const label = resolveStandalonePluginLabel(pluginId)
  const configuredTheme = configStore.getAppConfig().theme
  const isMac = process.platform === 'darwin'
  const bounds = computeStandalonePluginBounds(pluginId)

  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    resizable: true,
    minimizable: true,
    maximizable: true,
    hasShadow: true,
    acceptFirstMouse: true,
    title: `${label} — MarkVault`,
    backgroundColor: workspaceBackgroundColor(configuredTheme),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // Allow the initial paint signal to run at full speed, including during prewarm.
      backgroundThrottling: isStandby
    }
  })

  if (!isMac) {
    win.setMenu(null)
  }
  // Keep main-managed plugin OS window title (`${label} — MarkVault`); never let index.html's `<title>MarkVault</title>` overwrite it.
  win.on('page-title-updated', (e) => e.preventDefault())

  const entry: StandalonePluginWindowEntry = {
    pluginId,
    label,
    win,
    pinned: false,
    hidden: isStandby || prewarming,
    prewarming,
    standbyMounted: false,
    openedFromBackground,
    launchedFromWorkspace,
    suspendedByIsolation: false,
    buriedBehindExternalApp: false,
    lastFocusedAt: Date.now(),
    pendingEditPayload: editPayload,
    pendingInitialText: initialText,
    pendingInvocationContext: invocationContext,
    pendingHandoff: handoff,
    blurHideTimer: null,
    launchPageReady: false,
    revealRevision: 0,
    contentPainted: false,
    revealed: false,
    revealFallbackTimer: null,
    idleDestroyTimer: null,
    webToolIdleTimer: null,
    pendingDefaultMaximize: !isStandby && resolveInitialPluginMaximized(pluginId),
    repositioningMaximize: false
  }
  standalonePluginWindows.set(pluginId, entry)

  const wcId = win.webContents.id
  win.on('focus', () => {
    cancelExternalAppSwitchCheck()
    if (entry.blurHideTimer) {
      clearTimeout(entry.blurHideTimer)
      entry.blurHideTimer = null
    }
    entry.buriedBehindExternalApp = false
    entry.suspendedByIsolation = false
    entry.lastFocusedAt = Date.now()
    if (process.platform === 'darwin' && entry.openedFromBackground) {
      hideMainWindowForIsolation()
    }
  })
  win.on('blur', () => {
    scheduleExternalAppSwitchCheck()
    // 等焦点切换完成后再恢复普通层级，避免 macOS 在输入时重新设置窗口焦点。
    if (process.platform === 'darwin' && entry.pluginId !== 'builtin.clipboard-history') {
      setImmediate(() => {
        if (!win.isDestroyed() && !win.isFocused()) releaseStandalonePluginSpacePlacement(entry)
      })
    }
    // Unpinned Clipboard History behaves like a transient Spotlight/Win+V popover:
    // clicking anywhere outside (external app OR another MarkVault window) cleanly dismisses it
    // instead of leaving it glued on top of the clicked window.
    if (entry.pluginId === 'builtin.clipboard-history' && !entry.pinned) {
      if (entry.blurHideTimer) clearTimeout(entry.blurHideTimer)
      entry.blurHideTimer = setTimeout(() => {
        entry.blurHideTimer = null
        if (
          entry.hidden ||
          entry.pinned ||
          clipboardPasteInFlight ||
          win.isDestroyed() ||
          win.isFocused()
        ) {
          return
        }
        tuckBuriedStandalonePluginWindow(entry)
      }, 90)
    }
  })
  win.on('resized', () => {
    if (
      win.isDestroyed() ||
      win.isMaximized() ||
      win.isFullScreen() ||
      entry.hidden ||
      !entry.revealed ||
      entry.repositioningMaximize ||
      entry.pluginId === WARM_STANDBY_PLUGIN_ID
    ) {
      return
    }
    const bounds = win.getBounds()
    const workArea = screen.getDisplayMatching(bounds).workArea
    if (!isMeaningfullySmallerThanWorkArea(bounds, workArea)) {
      // User manually dragged edges to fill the display: remember maximized state without overwriting restore size.
      rememberPluginWindowMaximized(entry.pluginId, true)
      return
    }
    rememberPluginWindowSize(entry.pluginId, bounds.width, bounds.height)
    rememberPluginWindowMaximized(entry.pluginId, false)
  })
  win.on('maximize', () => {
    if (win.isDestroyed()) return
    if (!entry.repositioningMaximize && entry.revealed && entry.pluginId !== WARM_STANDBY_PLUGIN_ID) {
      rememberPluginWindowMaximized(entry.pluginId, true)
    }
    win.webContents.send('plugin-window:maximized-changed', true)
  })
  win.on('unmaximize', () => {
    if (win.isDestroyed()) return
    if (!entry.repositioningMaximize && entry.revealed && entry.pluginId !== WARM_STANDBY_PLUGIN_ID) {
      rememberPluginWindowMaximized(entry.pluginId, false)
      if (!preferredPluginWindowSizes.has(entry.pluginId)) {
        const bounds = win.getBounds()
        const workArea = screen.getDisplayMatching(bounds).workArea
        if (isMeaningfullySmallerThanWorkArea(bounds, workArea)) {
          rememberPluginWindowSize(entry.pluginId, bounds.width, bounds.height)
        }
      }
    }
    win.webContents.send('plugin-window:maximized-changed', false)
  })
  win.on('enter-full-screen', () => {
    if (win.isDestroyed()) return
    if (!entry.repositioningMaximize && entry.revealed && entry.pluginId !== WARM_STANDBY_PLUGIN_ID) {
      rememberPluginWindowMaximized(entry.pluginId, true)
    }
    win.webContents.send('plugin-window:maximized-changed', true)
  })
  win.on('leave-full-screen', () => {
    if (win.isDestroyed()) return
    const nextMax = win.isMaximized()
    if (!entry.repositioningMaximize && entry.revealed && entry.pluginId !== WARM_STANDBY_PLUGIN_ID) {
      rememberPluginWindowMaximized(entry.pluginId, nextMax)
    }
    win.webContents.send('plugin-window:maximized-changed', nextMax)
  })
  win.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    closeStandalonePluginWindow(entry)
  })
  win.on('closed', () => {
    const closeTimer = closingToolWindows.get(win)
    if (closeTimer) {
      clearTimeout(closeTimer)
      closingToolWindows.delete(win)
    }
    if (
    entry.pluginId === shelfId &&
    standalonePluginWindows.get(shelfId) === entry &&
    !(shelfWindow && !shelfWindow.isDestroyed() && shelfWindow.isVisible())
  ) {
    stopShelf(true)
  }
    destroyEntryWebToolView(entry)
    if (intentPrewarmEntry === entry) {
      intentPrewarmEntry = null
    }
    cancelWorkbenchJob(wcId)
    clearStandalonePluginIdleTimer(entry)
    entry.pendingEditPayload = null
    if (entry.revealFallbackTimer) {
      clearTimeout(entry.revealFallbackTimer)
      entry.revealFallbackTimer = null
    }
    if (entry.blurHideTimer) {
      clearTimeout(entry.blurHideTimer)
      entry.blurHideTimer = null
    }
    for (const [key, val] of Array.from(standalonePluginWindows.entries())) {
      if (val === entry) {
        standalonePluginWindows.delete(key)
      }
    }
    publishRunningWebTools()
    screenshotService?.clearSubscribersForWebContents(wcId)
    clearClipboardSubscribersForWebContents(wcId)
  })
  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame) {
      screenshotService?.clearSubscribersForWebContents(wcId)
      clearClipboardSubscribersForWebContents(wcId)
      if (!isInPlace) {
        destroyEntryWebToolView(entry)
        entry.standbyMounted = false
        entry.launchPageReady = false
        entry.contentPainted = false
      }
    }
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDesc, _url, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) failStandalonePluginWindow(entry, errorDesc)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    failStandalonePluginWindow(entry, details.reason)
  })
  win.webContents.on('dom-ready', () => {
    if (win.isDestroyed()) return
    entry.launchPageReady = true
    revealStandalonePluginWindowIfReady(entry)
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
  const pluginKind = getPluginPreloadKind(pluginId)
  const params = new URLSearchParams({
    id: pluginId,
    title: label,
    theme: configuredTheme,
    background: workspaceBackgroundColor(configuredTheme)
  })
  if (pluginKind) params.set('kind', pluginKind)
  if (prewarming) params.set('prewarm', '1')
  target.hash = `plugin?${params}`
  void win.loadURL(target.href).catch(() => undefined)
  return entry
}

function prewarmStandalonePluginStandby(): void {
  if (isQuitting || !rendererEntryUrl) {
    return
  }
  const policy = configStore.getMemoryPolicy()
  if (policy === 'eco') {
    return
  }
  if (memoryManager && memoryManager.getOsMemoryPressure() !== 'normal') {
    return
  }
  if (standalonePluginWindows.has(WARM_STANDBY_PLUGIN_ID)) {
    return
  }
  if (!reserveStandalonePluginSlot(undefined, false)) {
    return
  }
  const entry = createStandalonePluginEntry(WARM_STANDBY_PLUGIN_ID, true, null)
  scheduleStandalonePluginRecycling(entry, policy === 'performance' ? 300_000 : 120_000)
}

function scheduleStandbyShellReplenish(delayMs = 1_800): void {
  if (standbyReplenishTimer) {
    clearTimeout(standbyReplenishTimer)
    standbyReplenishTimer = null
  }
  if (isQuitting || configStore.getMemoryPolicy() === 'eco') {
    return
  }
  standbyReplenishTimer = setTimeout(() => {
    standbyReplenishTimer = null
    prewarmStandalonePluginStandby()
  }, delayMs)
  standbyReplenishTimer.unref()
}

function resolveResidentFrequentPluginIds(
  { frequentPluginIds, openCounts }: PluginUsageSnapshot,
  policy: MemoryPolicy
): string[] {
  if (policy === 'eco') {
    return []
  }
  const activelyUsed = frequentPluginIds.filter((id) => (openCounts[id] ?? 0) > 0 && !isWebToolPlugin(id) && !NON_PREWARM_PLUGIN_IDS.has(id))
  if (policy === 'balanced') {
    return activelyUsed.slice(0, 1)
  }
  return activelyUsed.slice(0, 2)
}

function startStandalonePluginPrewarm(): void {
  if (!startupPluginPrewarmPending || isQuitting || !rendererEntryUrl) {
    return
  }
  startupPluginPrewarmPending = false
  if (configStore.getMemoryPolicy() === 'performance' && pluginStore?.isPluginEnabled('builtin.screenshot-pin')) {
    screenshotService?.prewarmCaptureOverlay()
  }
  warmUsedPluginWindows()
}

function warmUsedPluginWindows(): void {
  const usage = pluginStore.getPluginUsage()
  const policy = configStore.getMemoryPolicy()
  // Fresh balanced profiles wait for an actual hover/keyboard intent. Returning
  // users keep their existing ready shell and resident frequently used tools.
  if (policy === 'performance' || resolveResidentFrequentPluginIds(usage, policy).length) {
    prewarmStandalonePluginStandby()
  }
  refreshFrequentPluginWindows(usage)
}

function prewarmPluginOnIntent(id: string): void {
  if (isQuitting || memoryManager?.getOsMemoryPressure() !== 'normal') {
    return
  }
  const policy = configStore.getMemoryPolicy()
  if (policy === 'eco') {
    return
  }
  const normalized = normalizeStandalonePluginId(id)
  if (normalized === 'builtin.screenshot-pin' || NON_PREWARM_PLUGIN_IDS.has(normalized) || isWebToolPlugin(normalized)) {
    return
  }
  if (normalized !== '__plugin-center__' && !pluginStore?.isPluginEnabled(normalized)) {
    return
  }
  const existing = standalonePluginWindows.get(normalized)
  if (existing && !existing.win.isDestroyed()) {
    if (existing === intentPrewarmEntry && existing.hidden) {
      scheduleStandalonePluginRecycling(existing, 15_000)
    }
    return
  }

  // Zero-extra-process acceleration for both 'balanced' and 'performance':
  // 1. Ensure the single shared standby shell is alive (re-creating it if its idle TTL expired)
  // 2. Ask the mounted standby shell to pre-parse the hovered plugin's JS chunk into V8
  const standby = standalonePluginWindows.get(WARM_STANDBY_PLUGIN_ID)
  if (standby && !standby.win.isDestroyed()) {
    scheduleStandalonePluginRecycling(standby, policy === 'performance' ? 300_000 : 120_000)
    // A shared renderer may later belong to a different plugin. Loading a
    // private chunk there would keep it parsed after its owner was disabled.
    if (pluginRuntimeRegistry.hasRuntime(normalized)) return
    if (standby.standbyMounted && !standby.win.webContents.isLoading()) {
      const kind = getPluginPreloadKind(normalized)
      standby.win.webContents.send('plugin-window:prewarm-chunk', normalized, kind ?? null)
    }
    return
  }

  // A single hover should never create both a spare renderer and a dedicated one.
  if (policy !== 'performance' || normalized === '__plugin-center__' || pluginRuntimeRegistry.hasRuntime(normalized)) {
    prewarmStandalonePluginStandby()
    return
  }
  if (intentPrewarmEntry?.hidden && !frequentStandalonePluginIds.has(intentPrewarmEntry.pluginId)) {
    destroyStandalonePluginWindow(intentPrewarmEntry, { silent: true })
  }
  if (!reserveStandalonePluginSlot(undefined, false)) {
    return
  }
  try {
    const entry = createStandalonePluginEntry(normalized, false, null, true)
    intentPrewarmEntry = entry
    scheduleStandalonePluginRecycling(entry, 15_000)
  } catch (error) {
    console.warn('[StandalonePluginWindow] Failed to prewarm:', normalized, error)
  }
}

function refreshFrequentPluginWindows(usage: PluginUsageSnapshot): void {
  if (isQuitting || !rendererEntryUrl) {
    return
  }
  const policy = configStore.getMemoryPolicy()
  const pluginIds = resolveResidentFrequentPluginIds(usage, policy)
  const next = policy !== 'eco'
    ? new Set(pluginIds.map((id) => (id === 'builtin.screenshot-pin' ? 'builtin.screenshot-pin:manager' : id)))
    : new Set<string>()
  const changed =
    next.size !== frequentStandalonePluginIds.size ||
    [...next].some((id) => !frequentStandalonePluginIds.has(id))
  const previous = frequentStandalonePluginIds
  frequentStandalonePluginIds = next

  const keepCaptureWarm = policy === 'performance' && usage.frequentPluginIds.includes('builtin.screenshot-pin')
  screenshotService?.setKeepCaptureWarm(keepCaptureWarm)
  if (keepCaptureWarm) {
    screenshotService?.prewarmCaptureOverlay()
  }
  for (const id of previous) {
    const entry = standalonePluginWindows.get(id)
    if (!next.has(id) && entry?.hidden) {
      destroyStandalonePluginWindow(entry, { silent: true })
    }
  }
  for (const id of next) {
    const entry = standalonePluginWindows.get(id)
    if (entry) {
      clearStandalonePluginIdleTimer(entry)
    }
  }

  if (startupPluginPrewarmPending || (standalonePrewarmTimer && !changed)) {
    return
  }
  if (standalonePrewarmTimer) {
    clearTimeout(standalonePrewarmTimer)
  }
  standalonePrewarmTimer = null
  const missing = [...next].filter((id) => !standalonePluginWindows.has(id))
  const warmNext = (): void => {
    standalonePrewarmTimer = null
    if (isQuitting || (memoryManager && memoryManager.getOsMemoryPressure() !== 'normal')) {
      return
    }
    // Keep startup imports staggered so a heavy plugin cannot contend with four others.
    const pending = [...standalonePluginWindows.values()].some(
      (entry) => entry.prewarming && Date.now() - entry.lastFocusedAt < 2_000
    )
    const id = pending ? undefined : missing.shift()
    if (
      id &&
      frequentStandalonePluginIds.has(id) &&
      !standalonePluginWindows.has(id) &&
      reserveStandalonePluginSlot(undefined, false)
    ) {
      try {
        createStandalonePluginEntry(id, false, null, true)
      } catch (error) {
        console.warn('[StandalonePluginWindow] Failed to prewarm:', id, error)
      }
    }
    if (missing.length > 0) standalonePrewarmTimer = setTimeout(warmNext, 120)
  }
  if (missing.length > 0) standalonePrewarmTimer = setTimeout(warmNext, 80)
}

function publishPluginUsage(): void {
  const usage = pluginStore.getPluginUsage()
  refreshFrequentPluginWindows(usage)
  sendToRenderer('plugins:usage-changed', usage)
  const center = standalonePluginWindows.get('__plugin-center__')
  if (center && !center.win.isDestroyed()) center.win.webContents.send('plugins:usage-changed', usage)
}

function teardownPluginRuntime(pluginId: string, reason: 'disable' | 'uninstall'): void {
  const windowId = pluginId === 'builtin.screenshot-pin' ? 'builtin.screenshot-pin:manager' : pluginId
  if (frequentStandalonePluginIds.delete(windowId) && standalonePrewarmTimer) {
    clearTimeout(standalonePrewarmTimer)
    standalonePrewarmTimer = null
  }
  const entry = standalonePluginWindows.get(windowId)
  if (entry) {
    if (intentPrewarmEntry === entry) intentPrewarmEntry = null
    // Detach now, destroy after the invoking frame has received its reply.
    standalonePluginWindows.delete(windowId)
    if (!entry.win.isDestroyed()) cancelWorkbenchJob(entry.win.webContents.id)
    setImmediate(() => destroyStandalonePluginWindow(entry, { silent: true }))
  }
  if (pluginId === 'builtin.screenshot-pin') {
    screenshotService?.setKeepCaptureWarm(false)
    screenshotService?.cancelInteractiveCapture()
    screenshotService?.destroyWarmCaptureWindow()
    screenshotService?.closeAllPins()
  }
  if (reason === 'uninstall') {
    preferredPluginWindowSizes.delete(windowId)
    preferredPluginWindowMaximized.delete(windowId)
    schedulePluginWindowPrefPersist(windowId, null)
  }
  const cleanup = reason === 'uninstall'
    ? pluginRuntimeRegistry.notifyUninstalled(pluginId)
    : pluginRuntimeRegistry.notifyDisabled(pluginId)
  void cleanup.catch(() => console.error('插件资源回收失败', pluginId))
}

function syncPluginRuntime(id: string, wasEnabled: boolean): void {
  const enabled = pluginStore.isPluginEnabled(id)
  if (wasEnabled && !enabled) teardownPluginRuntime(id, 'disable')
  if (!wasEnabled && enabled) {
    void pluginRuntimeRegistry.notifyEnabled(id).catch(() => console.error('插件启动失败', id))
  }
}

function publishPluginCatalogChange(): void {
  refreshTrayMenu()
  const plugins = pluginStore.listPlugins()
  globalShortcutManager?.refreshPluginBindings(plugins)
  for (const entry of standalonePluginWindows.values()) {
    if (!entry.webToolView && !(entry.webToolTabs && entry.webToolTabs.length > 0)) continue
    const plugin = plugins.find(({ manifest }) => manifest.id === entry.pluginId)
    const rootUrl = entry.webToolTabs?.[0]?.view.url ?? entry.webToolView?.url
    if (plugin?.enabled && plugin.manifest.webUrl === rootUrl) continue
    destroyEntryWebToolView(entry)
    if (entry.hidden) {
      destroyStandalonePluginWindow(entry, { silent: true })
    }
  }
  publishRunningWebTools()
  buildAppMenu()
  sendToAllWindows('plugins:changed')
  publishPluginUsage()
}

function recordPluginOpen(pluginId: string): void {
  if (pluginId === '__plugin-center__' || pluginId === WARM_STANDBY_PLUGIN_ID || isQuitting) return
  const id = pluginId === 'builtin.screenshot-pin:manager' ? 'builtin.screenshot-pin' : pluginId
  try {
    if (pluginStore?.recordPluginOpen(id)) publishPluginUsage()
  } catch (error) {
    console.warn('[StandalonePluginWindow] Failed to update plugin usage:', error)
  }
}

function reserveStandalonePluginSlot(except?: StandalonePluginWindowEntry, recycle = true): boolean {
  // Never evict actively open/visible plugin windows — each open plugin stays completely independent.
  // Only bound hidden non-frequent standby caches when recycling idle slots.
  const candidates = [...standalonePluginWindows.values()].filter(
    (entry) => entry !== except && entry.hidden && !frequentStandalonePluginIds.has(entry.pluginId) && !isWebToolKeepAlive(entry.pluginId)
  )
  if (candidates.length < MAX_STANDALONE_PLUGIN_WINDOWS) return true
  if (!recycle) return false
  candidates.sort((a, b) => a.lastFocusedAt - b.lastFocusedAt)
  destroyStandalonePluginWindow(candidates[0], { silent: true })
  return true
}

function openStandalonePluginWindow(
  rawPluginId: string,
  options?: {
    editPayload?: { pinId?: string; dataUrl: string; width: number; height: number }
    fromWorkspace?: boolean
    openedFromBackground?: boolean
    initialText?: string | null
    handoff?: PluginHandoffPayload | null
    targetCaptured?: boolean
  }
): boolean {
  const normalizedId = normalizeStandalonePluginId(rawPluginId)
  const requiredId = normalizedId === 'builtin.screenshot-pin:manager' ? 'builtin.screenshot-pin' : normalizedId
  if (requiredId !== '__plugin-center__' && !pluginStore?.isPluginEnabled(requiredId)) return false
  if (rawPluginId === 'builtin.screenshot-pin' && !options?.editPayload) {
    const fromRecentOrbMenu = Date.now() - orbMenuHandoffAt < 400
    void screenshotService?.triggerGlobalCapture({
      delayMs: fromRecentOrbMenu ? 60 : 0,
      forceRestartStale: true
    })
    return true
  }

  const pluginId = normalizeStandalonePluginId(rawPluginId)
  if (pluginId === 'builtin.clipboard-history' && Date.now() < suppressClipboardReopenUntil) {
    return false
  }
  const openedFromBackground =
    options?.openedFromBackground ?? (!options?.fromWorkspace && !isMainWorkspaceForeground())
  const launchedFromWorkspace =
    !openedFromBackground &&
    pluginId !== 'builtin.clipboard-history' &&
    pluginId !== WARM_STANDBY_PLUGIN_ID &&
    isMainWindowVisibleUnminimized()
  // A warm window can steal foreground before the helper has read it.
  if (pluginId === wmId && !options?.targetCaptured && openedFromBackground && !BrowserWindow.getFocusedWindow()) {
    const wm = getOrCreateWM()
    void wm.capture().then(() => {
      if (windowMgr === wm && !isQuitting) openStandalonePluginWindow(pluginId, { ...options, targetCaptured: true })
    })
    return true
  }
  const nextInitialText = typeof options?.initialText === 'string' ? options.initialText : null
  const nextHandoff = options?.handoff ?? null
  const invocationContext =
    options?.fromWorkspace && nextInitialText !== null
      ? pluginWriteback.createInvocation({
          pluginId,
          currentVaultPath: activeDb && !activeDb.isClosed() ? activeDb.paths.root : null,
          mode: 'selection',
          selectionText: nextInitialText
        })
      : options?.fromWorkspace
        ? pluginWriteback.createInvocation({
            pluginId,
            currentVaultPath: activeDb && !activeDb.isClosed() ? activeDb.paths.root : null,
            mode: 'workspace'
          })
        : null
  // Capture the external frontmost PID before NSApp activation steals focus so closing ANY
  // background-invoked standalone plugin returns focus cleanly without waking mainWindow.
  let capturedExternalPid: number | null = null
  if (openedFromBackground && process.platform === 'darwin') {
    const tapFrontPid = macEventTapBridge?.consumeLastTriggeredFrontPid(process.pid) ?? null
    if (tapFrontPid) {
      lastExternalPidMac = tapFrontPid
      capturedExternalPid = tapFrontPid
    } else if (!BrowserWindow.getFocusedWindow()) {
      capturedExternalPid = captureFrontmostExternalPidMacSync()
    }
  }
  if (pluginId === 'builtin.clipboard-history') {
    // Auto-wake native helper immediately if macOS Accessibility was just granted without focusing mainWindow
    globalShortcutManager?.refreshHighPriorityStatus()
    // Lightweight incremental sync so ⌘C → shortcut never misses a freshly copied item
    // without forcing redundant multi-MB image re-encoding on every open.
    void clipboardHistoryService?.syncNow()
    clipboardPrevExternalPid =
      openedFromBackground && process.platform === 'darwin'
        ? capturedExternalPid ?? lastExternalPidMac
        : null
  }

  const existing = standalonePluginWindows.get(pluginId)
  if (existing && !existing.win.isDestroyed()) {
    if (existing.hidden) {
      reserveStandalonePluginSlot(existing)
      existing.launchedFromWorkspace = launchedFromWorkspace
    } else if (launchedFromWorkspace) {
      existing.launchedFromWorkspace = true
    }
    existing.openedFromBackground = openedFromBackground
    existing.suspendedByIsolation = false
    if (options?.editPayload) existing.pendingEditPayload = options.editPayload
    if (nextInitialText !== null) existing.pendingInitialText = nextInitialText
    if (invocationContext !== null) existing.pendingInvocationContext = invocationContext
    if (nextHandoff !== null) existing.pendingHandoff = nextHandoff
    resumeStandalonePluginWindow(existing)
    setImmediate(() => recordPluginOpen(pluginId))
    return true
  }

  // A click can follow pointer-down before the spare renderer has even loaded.
  // Claim it now so the same launch never starts two renderers.
  const standby = standalonePluginWindows.get(WARM_STANDBY_PLUGIN_ID)
  if (standby && !standby.win.isDestroyed()) {
    clearStandalonePluginIdleTimer(standby)
    clearWebToolIdleTimer(standby)
    standalonePluginWindows.delete(WARM_STANDBY_PLUGIN_ID)
    standby.pluginId = pluginId
    standby.label = resolveStandalonePluginLabel(pluginId)
    standby.openedFromBackground = openedFromBackground
    standby.launchedFromWorkspace = launchedFromWorkspace
    standby.suspendedByIsolation = false
    standby.hidden = false
    if (standby.standbyMounted) standby.revealRevision++
    standby.contentPainted = false
    standby.revealed = false
    standby.pendingEditPayload = options?.editPayload ?? null
    standby.pendingInitialText = nextInitialText
    standby.pendingInvocationContext = invocationContext
    standby.pendingHandoff = nextHandoff
    standalonePluginWindows.set(pluginId, standby)

    const { minWidth, minHeight, ...bounds } = computeStandalonePluginBounds(pluginId)
    standby.win.setMinimumSize(minWidth, minHeight)
    standby.win.setBounds(bounds, false)
    standby.pendingDefaultMaximize = resolveInitialPluginMaximized(pluginId)
    standby.win.setTitle(`${standby.label} — MarkVault`)
    standby.win.webContents.setBackgroundThrottling(false)
    // Before get-init-state, leave all one-shot input on the entry. The renderer
    // receives the claimed ID, visibility, revision and input in that snapshot.
    if (standby.standbyMounted) {
      sendPluginNoteAvailabilityToEntry(standby)
      deliverStandalonePluginInitialText(standby)
      deliverStandalonePluginHandoff(standby)
      standby.win.webContents.send('plugin-window:switch', pluginId, standby.revealRevision)
      standby.win.webContents.send('plugin-window:maximized-changed', standby.pendingDefaultMaximize)
      deliverStandalonePluginEdit(standby)
    }
    revealStandalonePluginWindowIfReady(standby)
    setImmediate(() => recordPluginOpen(pluginId))
    scheduleStandbyShellReplenish(600)
    return true
  }

  reserveStandalonePluginSlot()
  createStandalonePluginEntry(
    pluginId,
    openedFromBackground,
    options?.editPayload ?? null,
    false,
    nextInitialText,
    invocationContext,
    nextHandoff,
    launchedFromWorkspace
  )
  setImmediate(() => recordPluginOpen(pluginId))
  return true
}

function getCursorScreenPointSafe(): { x: number; y: number } | null {
  try {
    return screen.getCursorScreenPoint()
  } catch {
    return null
  }
}

function shouldHideStandalonePluginOnRepeatShortcut(entry: StandalonePluginWindowEntry): boolean {
  if (entry.hidden || entry.win.isDestroyed()) return false
  return (
    decideRepeatShortcutWindowAction({
      visible: entry.win.isVisible(),
      minimized: entry.win.isMinimized(),
      focused: entry.win.isFocused(),
      pinned: entry.pinned,
      outsideNoteApp: entry.openedFromBackground || !isMainWorkspaceForeground(),
      cursor: getCursorScreenPointSafe(),
      bounds: entry.win.getBounds(),
      focusedCursorMargin:
        entry.pluginId === 'builtin.clipboard-history'
          ? { top: 28, right: 8, bottom: 8, left: 8 }
          : undefined
    }) === 'hide'
  )
}

function toggleStandalonePluginWindow(
  rawPluginId: string,
  options?: { fromWorkspace?: boolean; initialText?: string | null }
): boolean {
  if (rawPluginId === 'builtin.screenshot-pin') {
    if (!pluginStore?.isPluginEnabled(rawPluginId)) return false
    void screenshotService?.triggerGlobalCapture()
    return true
  }
  const pluginId = normalizeStandalonePluginId(rawPluginId)
  if (pluginId === 'builtin.clipboard-history') {
    if (Date.now() < suppressClipboardReopenUntil || clipboardPasteInFlight) {
      return false
    }
  }
  const existing = standalonePluginWindows.get(pluginId)
  if (pluginId === shelfId && shelfCompact && shelfWindow && !shelfWindow.isDestroyed() && shelfWindow.isVisible()) {
    placeShelf(false, true)
    broadcastShelf(shelfView())
    shelfWindow.focus()
    return true
  }
  if (existing && shouldHideStandalonePluginOnRepeatShortcut(existing)) {
    if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
      closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
    }
    dismissStandalonePluginOnRepeatShortcut(existing)
    return true
  }
  return openStandalonePluginWindow(pluginId, options)
}

function openPluginPreferActiveContext(pluginId: string): void {
  // Always open every plugin in its own independent standalone window so plugins never block notes or each other
  const mainFocused = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused())
  openStandalonePluginWindow(pluginId, { fromWorkspace: mainFocused })
}

function isWidgetFocused(): boolean {
  return Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isFocused())
}

function sendToWidget(action: string): boolean {
  if (!isWidgetFocused() || !widgetWindow || widgetWindow.isDestroyed()) return false
  widgetWindow.webContents.send('menu:action', action)
  return true
}

function findStandaloneEntryByWindow(win: BrowserWindow): StandalonePluginWindowEntry | null {
  for (const entry of standalonePluginWindows.values()) {
    if (entry.win === win) return entry
  }
  return null
}

function hasVisibleNonBuriedAuxOverlay(excludeWin?: BrowserWindow): boolean {
  return BrowserWindow.getAllWindows().some((w) => {
    if (w === excludeWin || w === mainWindow || w.isDestroyed() || !w.isVisible() || w.isMinimized()) {
      return false
    }
    const pluginEntry = findStandaloneEntryByWindow(w)
    if (pluginEntry) {
      // Only genuinely visible PINNED standalone plugins stay on screen as overlays;
      // unpinned or buried standalone plugins must NEVER block app.hide() or pop up on close.
      return !pluginEntry.hidden && pluginEntry.pinned && !pluginEntry.buriedBehindExternalApp
    }
    if (w === widgetWindow && widgetBuriedBehindExternalApp && !configStore.getWidgetBounds().alwaysOnTop) {
      return false
    }
    return true
  })
}

function hasOtherVisibleStandalonePlugin(excludeWin?: BrowserWindow): boolean {
  for (const entry of standalonePluginWindows.values()) {
    if (
      entry.win === excludeWin ||
      entry.hidden ||
      entry.win.isDestroyed() ||
      !entry.win.isVisible() ||
      entry.win.isMinimized()
    ) {
      continue
    }
    return true
  }
  return false
}

function hasVisibleNonBuriedStandalonePlugin(excludeWin?: BrowserWindow): boolean {
  for (const entry of standalonePluginWindows.values()) {
    if (
      entry.win === excludeWin ||
      entry.hidden ||
      entry.suspendedByIsolation ||
      entry.buriedBehindExternalApp ||
      entry.pluginId === WARM_STANDBY_PLUGIN_ID ||
      entry.pluginId === 'builtin.clipboard-history' ||
      entry.win.isDestroyed() ||
      !entry.win.isVisible() ||
      entry.win.isMinimized()
    ) {
      continue
    }
    return true
  }
  return false
}

function tuckUnpinnedStandalonePlugins(
  onlyBuried = false,
  excludeWin?: BrowserWindow,
  preserveWorkspace = false
): void {
  for (const entry of Array.from(standalonePluginWindows.values())) {
    if (
      entry.win === excludeWin ||
      entry.hidden ||
      entry.pinned ||
      entry.win.isDestroyed() ||
      !entry.win.isVisible() ||
      entry.win.isMinimized()
    ) {
      continue
    }
    if (
      preserveWorkspace &&
      isWorkspacePreservablePlugin({
        pluginId: entry.pluginId,
        launchedFromWorkspace: entry.launchedFromWorkspace,
        hidden: entry.hidden,
        minimized: entry.win.isMinimized(),
        warmStandbyPluginId: WARM_STANDBY_PLUGIN_ID
      })
    ) {
      continue
    }
    if (onlyBuried && !entry.buriedBehindExternalApp) continue
    tuckBuriedStandalonePluginWindow(entry)
  }
}

function ensureMainWindow(
  focus = true,
  options?: { explicitAppActivate?: boolean }
): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
  }
  if (focus && mainWindow && !mainWindow.isDestroyed()) {
    const plan = decideMainWindowRevealAction({
      platform: process.platform,
      explicitAppActivate: Boolean(options?.explicitAppActivate),
      appHidden: Boolean(process.platform === 'darwin' && app.isHidden()),
      mainWindowVisible: mainWindow.isVisible(),
      mainWindowMinimized: mainWindow.isMinimized(),
      mainWindowFocused: mainWindow.isFocused()
    })
    if (plan.closeOrbMenu && orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
      closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
    }
    // Tuck only stale background-invoked popups BEFORE activating NSApp; keep workspace-opened
    // plugins alive so switching out to another app and back to MarkVault never closes them.
    tuckUnpinnedStandalonePlugins(plan.tuckUnpinnedPlugins === 'buried', undefined, plan.preserveWorkspacePlugins)
    if (
      plan.parkTransientTrayWidget &&
      widgetRequestedVisible &&
      isTransientTrayWidget() &&
      widgetWindow &&
      !widgetWindow.isDestroyed()
    ) {
      parkWidgetWindow(widgetWindow)
      broadcastWidgetState()
    }
    clearStandalonePluginBackgroundFlags()
    cancelPendingExternalActivateMac()
    clearOrbMenuTransitionGuard()
    clearMainWindowHiddenByIsolationFlag()
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    orbMenuClosedByBlurAt = 0
    orbMenuClosedByBlurOnOrbAt = 0
    mainWindowBuriedBehindExternalApp = false
    mainWindowIntentionalRevealAt = Date.now()
    const prevMainFocusedAt = lastMainWindowFocusedAt
    if (plan.needsFocusBringToFront) {
      const needsInitMax = mainWindowNeedsInitialMaximize
      if (needsInitMax) mainWindowNeedsInitialMaximize = false
      if (process.platform === 'darwin') {
        if (plan.showHiddenApp && app.isHidden()) {
          for (const entry of Array.from(standalonePluginWindows.values())) {
            if (entry.win.isDestroyed()) continue
            if (entry.hidden || entry.suspendedByIsolation) {
              suppressWindowOpacityForIsolation(entry.win)
            }
          }
          if (widgetWindow && !widgetWindow.isDestroyed() && !widgetRequestedVisible) {
            suppressWindowOpacityForIsolation(widgetWindow)
          }
          app.show()
          for (const entry of Array.from(standalonePluginWindows.values())) {
            if (!entry.win.isDestroyed() && (entry.hidden || entry.suspendedByIsolation) && entry.win.isVisible()) {
              entry.win.hide()
            }
          }
          if (widgetWindow && !widgetWindow.isDestroyed() && !widgetRequestedVisible && widgetWindow.isVisible()) {
            widgetWindow.hide()
          }
        }
        app.focus({ steal: true })
      }
      if (process.platform === 'win32') {
        if (needsInitMax && !mainWindow.isMaximized()) mainWindow.maximize()
        focusWindowReliablyWin32(mainWindow, () => false)
        if (needsInitMax && !mainWindow.isMaximized()) mainWindow.maximize()
      } else {
        if (mainWindow.isMinimized()) {
          mainWindow.restore()
        }
        if (needsInitMax && !mainWindow.isMaximized()) {
          suppressWindowOpacityForIsolation(mainWindow)
          mainWindow.show()
          mainWindow.maximize()
          restoreWindowOpacityForReveal(mainWindow)
        } else {
          restoreWindowOpacityForReveal(mainWindow)
          mainWindow.show()
        }
        mainWindow.moveTop()
        mainWindow.focus()
        if (process.platform === 'darwin') {
          app.focus({ steal: true })
        }
      }
    }
    restoreWorkspacePluginsOnMainReveal(plan.restoreSuspendedWorkspacePlugins, prevMainFocusedAt)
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
  const win = alertWindow
  alertWindow = null
  alertContentPainted = false
  alertRevealed = false
  if (!win || win.isDestroyed()) return
  beginStandalonePluginTransitionGuard()
  if (!isQuitting) {
    // Closing a reminder banner must NEVER wake up or raise any background standalone plugin,
    // while preserving workspace-launched unpinned plugins.
    if (process.platform === 'darwin') {
      isolateOtherUnpinnedPlugins('buried', win)
    } else {
      tuckUnpinnedStandalonePlugins(true, win, true)
    }
  }
  const hadMarkVaultFocus = Boolean(BrowserWindow.getFocusedWindow())
  try {
    win.hide()
  } catch {
    // ignore
  }
  setImmediate(() => {
    if (!win.isDestroyed()) {
      win.destroy()
    }
  })
  if (!isQuitting && !hadMarkVaultFocus && process.platform === 'darwin' && isOwnAppFrontmostMacSync()) {
    // Only yield if macOS actually activated MarkVault during alert dismissal;
    // never switch away from whatever external app is already frontmost.
    if (!hasVisibleNonBuriedAuxOverlay(win)) {
      app.hide()
    } else if (lastExternalPidMac) {
      void activatePidMac(lastExternalPidMac)
    }
  }
}

function openOrUpdateFloatingAlertWindow(): void {
  if (floatingAlertQueue.length === 0) {
    closeFloatingAlertWindow()
    return
  }

  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.webContents.send('alerts:changed', floatingAlertQueue)
    if (alertRevealed && !alertWindow.isVisible()) {
      alertWindow.showInactive()
    }
    return
  }

  const isMac = process.platform === 'darwin'
  const width = 376
  const height = 190
  const cursorDisplay =
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) || screen.getPrimaryDisplay()
  const wa = cursorDisplay.workArea
  const x = Math.round(wa.x + wa.width - width - 16)
  const y = Math.round(wa.y + 14)

  const configuredAlertTheme = configStore.getAppConfig().theme
  alertContentPainted = false
  alertRevealed = false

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
    backgroundColor: isMac ? '#00000000' : workspaceBackgroundColor(configuredAlertTheme),
    ...(isMac
      ? {
          type: 'panel' as const,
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
      spellcheck: false,
      backgroundThrottling: false
    }
  })

  if (!isMac) {
    alertWindow.setMenu(null)
  }
  const createdAlertWin = alertWindow
  createdAlertWin.on('page-title-updated', (e) => e.preventDefault())
  if (isMac) {
    createdAlertWin.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
  }
  createdAlertWin.setAlwaysOnTop(true, 'floating')

  createdAlertWin.on('closed', () => {
    if (alertWindow !== createdAlertWin) return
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
  const win = alertWindow
  void win.loadURL(`${baseEntry}#alert?theme=${configuredAlertTheme}`).catch(() => {
    if (!win.isDestroyed()) win.destroy()
  })
}

function revealAlertWindowIfReady(): void {
  if (!alertContentPainted || alertRevealed || !alertWindow || alertWindow.isDestroyed()) return
  alertRevealed = true
  alertWindow.showInactive()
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
    const enrichedAlert: FloatingAlertPayload = {
      ...alert,
      autoCloseSeconds: alert.autoCloseSeconds ?? prefs.floatingAutoCloseSeconds ?? 5
    }
    floatingAlertQueue = [enrichedAlert, ...floatingAlertQueue.filter((a) => a.id !== enrichedAlert.id)].slice(0, 6)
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
  syncOrbFocusTickTimer()
  broadcastOrbStatus()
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
  if (!focusState.running) return
  clearFocusTimers()
  const finishedMins = focusState.presetMinutes
  const topic = focusState.label.trim()
  const outcome = focusSessionOutcome(focusState.kind, finishedMins, topic, focusState.logToDaily)
  const sessionDb = activeDb?.paths.root === focusSessionVaultPath ? activeDb : null
  focusSessionVaultPath = undefined

  focusState = {
    ...focusState,
    running: false,
    endAt: null,
    remainingSeconds: finishedMins * 60
  }
  trayFocusBadgeText = ''
  updateTrayPresentation()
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

  if (outcome.memo && sessionDb) {
    const memoLine = outcome.memo
    void runDbWrite(() => {
      if (activeDb !== sessionDb || sessionDb.isClosed()) return null
      const existingId = sessionDb.findDailyNoteId()
      if (existingId) assertNoteUnlocked(sessionDb, existingId)
      return sessionDb.appendDailyMemo(memoLine)
    })
      .then((res) => {
        if (!res || activeDb !== sessionDb) return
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

type FocusTimerOptions = Partial<Pick<FocusTimerState, 'kind' | 'presetMinutes' | 'label' | 'logToDaily'>>
type FocusTimerConfigPatch = FocusTimerOptions & { reset?: boolean }

function focusPresetMinutes(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(1, Math.min(180, Math.round(value)))
    : undefined
}

function startFocusTimer(options?: FocusTimerOptions): FocusTimerState {
  if (focusState.running && !options) return getFocusTimerState()
  clearFocusTimers()
  const requestedPreset = focusPresetMinutes(options?.presetMinutes)
  const preset = requestedPreset ?? focusState.presetMinutes
  const kind = options?.kind === 'focus' || options?.kind === 'break' ? options.kind : focusState.kind
  const label = typeof options?.label === 'string' ? options.label.slice(0, 60) : focusState.label
  const logToDaily = typeof options?.logToDaily === 'boolean' ? options.logToDaily : focusState.logToDaily
  const newSession = focusSessionVaultPath === undefined || requestedPreset !== undefined || kind !== focusState.kind
  if (newSession) focusSessionVaultPath = activeDb?.paths.root ?? null
  const secs = newSession || focusState.remainingSeconds <= 0 ? preset * 60 : getFocusTimerState().remainingSeconds

  const endAt = Date.now() + secs * 1000
  focusState = {
    kind,
    running: true,
    presetMinutes: preset,
    remainingSeconds: secs,
    endAt,
    label,
    logToDaily
  }

  trayFocusBadgeText = formatFocusClock(secs)
  updateTrayPresentation()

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
    const badge = formatFocusClock(left)
    if (trayFocusBadgeText !== badge) {
      trayFocusBadgeText = badge
      updateTrayPresentation()
    }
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
  updateTrayPresentation()
  return broadcastFocusState()
}

function resetFocusTimer(presetMinutes?: number): FocusTimerState {
  return updateFocusConfig({ presetMinutes, reset: true })
}

function updateFocusConfig(patch: FocusTimerConfigPatch): FocusTimerState {
  const reset = patch.reset === true
  const running = focusState.running && !reset
  const requestedPreset = running ? undefined : focusPresetMinutes(patch.presetMinutes)
  const nextPreset = requestedPreset ?? focusState.presetMinutes
  const kind = !running && (patch.kind === 'focus' || patch.kind === 'break') ? patch.kind : focusState.kind
  const resetRemaining = reset || requestedPreset !== undefined || kind !== focusState.kind
  if (resetRemaining) focusSessionVaultPath = undefined
  if (reset) {
    clearFocusTimers()
    trayFocusBadgeText = ''
    updateTrayPresentation()
  }
  focusState = {
    ...focusState,
    kind,
    running,
    presetMinutes: nextPreset,
    endAt: reset ? null : focusState.endAt,
    remainingSeconds: resetRemaining ? nextPreset * 60 : focusState.remainingSeconds,
    label: typeof patch.label === 'string' ? patch.label.slice(0, 60) : focusState.label,
    logToDaily: typeof patch.logToDaily === 'boolean' ? patch.logToDaily : focusState.logToDaily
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
const WIDGET_COMPACT_WIDTH = 308
const WIDGET_COMPACT_HEIGHT = 36
const WIDGET_RETAIN_AFTER_HIDE_MS = 90_000

async function clearMemoryCaches(): Promise<void> {
  if (!memoryManager) throw new Error('内存管理服务尚未就绪')
  await memoryManager.release('deep', 'manual', 'caches')
}

// Each entry is emitted separately in electron.vite.config.ts. Keep first-use
// loading synchronous for native drag gestures and foreground-window capture.
// Names are compile-time literals only, never derived from IPC or a manifest.
interface PluginServiceModules {
  smartLedgerService: typeof import('./plugins/smartLedgerService')
  universalBoxService: typeof import('./plugins/universalBoxService')
  fileShelfService: typeof import('./plugins/fileShelfService')
  stickyNotesService: typeof import('./plugins/stickyNotesService')
  screenRulerService: typeof import('./plugins/screenRulerService')
  windowManagerService: typeof import('./plugins/windowManagerService')
  keepAwakeService: typeof import('./plugins/keepAwakeService')
}
function loadPluginService<K extends keyof PluginServiceModules>(name: K): PluginServiceModules[K] {
  return require(path.join(__dirname, name + '.js'))
}

const privatePluginIds = ['builtin.screenshot-beautifier', 'builtin.life-progress']
const privateData = new Map<string, PluginJsonStore<unknown>>()
function getPluginDataStore(id: string) {
  let store = privateData.get(id)
  if (!store) {
    store = new PluginJsonStore<unknown>(app.getPath('userData'), id.slice('builtin.'.length), () => null)
    privateData.set(id, store)
  }
  return store
}
function releasePluginData(id: string) {
  const bytes = privateData.get(id)?.getApproxBytes() ?? 0
  privateData.get(id)?.unload()
  privateData.delete(id)
  return bytes
}
for (const id of privatePluginIds) {
  pluginRuntimeRegistry.register(id, {
    onDisable: () => {
      releasePluginData(id)
    },
    trimMemory: () => releasePluginData(id),
    getMemoryStats: () => ({
      active: privateData.has(id),
      windowCount: 0,
      approxBytes: privateData.get(id)?.getApproxBytes() ?? 0
    })
  })
}

let cardZip: TextCardZip | undefined
pluginRuntimeRegistry.register('builtin.text-card', {
  onDisable: () => {
    cardZip?.disable()
    cardZip = undefined
  },
  isActive: () => !!cardZip?.active
})

let keepAwake: KeepAwakeService | null = null
const awakeId = 'builtin.keep-awake'
function getOrCreateKeepAwakeService() {
  if (keepAwake) return keepAwake
  const prefs = getPluginDataStore(awakeId).load() as { stopOnBattery?: boolean } | null
  keepAwake = new (loadPluginService('keepAwakeService').KeepAwakeService)(
    {
      start: (mode) => powerSaveBlocker.start(mode),
      stop: (id) => powerSaveBlocker.stop(id),
      watch: (cb) => {
        powerMonitor.on('on-battery', cb)
        return () => {
          powerMonitor.off('on-battery', cb)
        }
      },
      changed: (state) => {
        updateTrayPresentation()
        for (const entry of standalonePluginWindows.values()) {
          if (entry.pluginId === awakeId && !entry.win.isDestroyed())
            entry.win.webContents.send('keep-awake:changed', state)
        }
      },
      notify: (body) => showOsNotification('防止休眠', body, undefined, true)
    },
    prefs?.stopOnBattery !== false
  )
  return keepAwake
}
pluginRuntimeRegistry.register(awakeId, {
  onDisable: () => {
    keepAwake?.stop()
    keepAwake = null
    releasePluginData(awakeId)
  },
  getMemoryStats: () => ({
    active: !!keepAwake?.state().active,
    windowCount: 0,
    approxBytes: privateData.get(awakeId)?.getApproxBytes() ?? 0
  })
})

const boxPluginId = 'builtin.universal-box'
let universalBox: UniversalBoxService | undefined
function getOrCreateBoxService() {
  return (universalBox ??= new (loadPluginService('universalBoxService').UniversalBoxService)(app.getPath('userData'), (bytes) => {
    const image = nativeImage.createFromBuffer(bytes)
    if (image.isEmpty()) throw new Error('无法识别图片')
    const { width, height } = image.getSize()
    const scale = Math.min(1, 192 / Math.max(width, height))
    const thumb = image.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale))
    })
    return 'data:image/jpeg;base64,' + thumb.toJPEG(78).toString('base64')
  }))
}
pluginRuntimeRegistry.register(boxPluginId, {
  onDisable: () => {
    universalBox?.cleanupTransfers()
    universalBox?.unload()
    universalBox = undefined
  },
  onUninstall: () => loadPluginService('universalBoxService').UniversalBoxService.clearTemporaryFiles(app.getPath('userData')),
  trimMemory: () => {
    const bytes = universalBox?.bytes() ?? 0
    universalBox?.unload()
    return bytes
  },
  getMemoryStats: () => ({
    active: !!universalBox?.bytes(),
    windowCount: 0,
    approxBytes: universalBox?.bytes() ?? 0
  })
})

let ledger: SmartLedgerService | undefined
function getOrCreateLedgerService() {
  return (ledger ??= new (loadPluginService('smartLedgerService').SmartLedgerService)(app.getPath('userData')))
}
pluginRuntimeRegistry.register('builtin.smart-ledger', {
  onDisable: () => {
    ledger?.unload()
    ledger = undefined
  },
  trimMemory: () => {
    const bytes = ledger?.bytes() ?? 0
    ledger?.unload()
    return bytes
  },
  getMemoryStats: () => ({ active: !!ledger?.bytes(), windowCount: 0, approxBytes: ledger?.bytes() ?? 0 })
})

let diskAnalyzerService: DiskAnalyzerService | undefined
async function getOrCreateDiskAnalyzerService(): Promise<DiskAnalyzerService> {
  if (!diskAnalyzerService) {
    const { DiskAnalyzerService: Ctor } = await import('./plugins/diskAnalyzerService')
    diskAnalyzerService ??= new Ctor()
  }
  return diskAnalyzerService
}
pluginRuntimeRegistry.register(DISK_ANALYZER_PLUGIN_ID, {
  onDisable: () => {
    diskAnalyzerService?.cancelAll()
    diskAnalyzerService = undefined
  },
  onBeforeQuit: () => {
    diskAnalyzerService?.cancelAll()
  },
  trimMemory: () => diskAnalyzerService?.trimMemory() ?? 0,
  getMemoryStats: () => diskAnalyzerService?.getMemoryStats() ?? { active: false, windowCount: 0, approxBytes: 0 }
})

function createToolWindow(hash: string, options: Electron.BrowserWindowConstructorOptions) {
  const isRuler = hash === 'ruler'
  const win = new BrowserWindow({
    ...options,
    frame: false,
    show: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      ...(isRuler ? { zoomFactor: 1.0 } : {})
    }
  })
  if (process.platform !== 'darwin') {
    win.setMenu(null)
  }
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (isRuler) {
    const lockRulerZoom = () => {
      if (win.isDestroyed() || win.webContents.isDestroyed()) return
      try {
        win.webContents.setZoomLevel(0)
        win.webContents.setZoomFactor(1)
        void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
      } catch {
        // ignore
      }
    }
    win.webContents.on('dom-ready', lockRulerZoom)
    win.webContents.on('did-finish-load', lockRulerZoom)
    win.webContents.on('zoom-changed', lockRulerZoom)
  }
  win.on('hide', () => {
    if (!isQuitting) {
      if (process.platform === 'darwin') {
        isolateOtherUnpinnedPlugins('buried', win)
      } else {
        tuckUnpinnedStandalonePlugins(true, win, true)
      }
    }
  })
  const toolUrl = new URL(getRendererEntryBaseUrl())
  if (isRuler) toolUrl.searchParams.set('mv_win', 'ruler')
  toolUrl.hash = hash
  void win.loadURL(toolUrl.href).catch(() => {
    if (!win.isDestroyed()) win.destroy()
  })
  return win
}
function cursorArea(rect?: Electron.Rectangle) {
  return (rect ? screen.getDisplayMatching(rect) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()))
    .workArea
}
const stickyId = 'builtin.sticky-notes'
let sticky: StickyNotesService | undefined
let stickyTimer: ReturnType<typeof setTimeout> | undefined
function getOrCreateSticky() {
  return (sticky ??= new (loadPluginService('stickyNotesService').StickyNotesService)(app.getPath('userData'), {
    create: (id, bounds) =>
      createToolWindow('sticky?id=' + id, {
        ...bounds,
        resizable: true,
        maximizable: false,
        fullscreenable: false,
        hasShadow: true,
        title: '桌面便签'
      }),
    area: cursorArea,
    failure: () => showOsNotification('桌面便签', '保存失败，请检查磁盘空间'),
    changed: (s) => {
      const manager = standalonePluginWindows.get(stickyId)
      if (manager && !manager.win.isDestroyed()) manager.win.webContents.send('sticky:changed', s)
    }
  }))
}
function restoreStickyWindows() {
  if (!pluginStore.isPluginEnabled(stickyId)) return
  const pref = new PluginJsonStore(app.getPath('userData'), 'sticky-restore', () => false)
  if (!pref.load()) return
  stickyTimer = setTimeout(() => {
    if (pluginStore.isPluginEnabled(stickyId)) getOrCreateSticky().restore()
  }, 1800)
}
pluginRuntimeRegistry.register(stickyId, {
  onDisable: () => {
    clearTimeout(stickyTimer)
    try {
      sticky?.disable()
    } finally {
      sticky = undefined
    }
  },
  getMemoryStats: () => ({
    active: !!sticky?.count,
    windowCount: sticky?.count ?? 0,
    approxBytes: sticky?.bytes() ?? 0
  })
})

const shelfId = 'builtin.file-shelf'
let shelf: FileShelfService | undefined
let shelfWindow: BrowserWindow | undefined
let shelfPrefs: PluginJsonStore<ShelfPrefs> | undefined
let shelfCompact = false
const closingToolWindows = new Map<BrowserWindow, ReturnType<typeof setTimeout>>()
const closingShelves = new Map<BrowserWindow, ReturnType<typeof setTimeout>>()
function shelfSettings() {
  return (shelfPrefs ??= new PluginJsonStore<ShelfPrefs>(app.getPath('userData'), 'file-shelf-prefs', () => ({
    left: false,
    autoCollapse: false,
    autoRemove: false,
    grouped: false
  })))
}
function getOrCreateShelf() {
  return (shelf ??= new (loadPluginService('fileShelfService').FileShelfService)(app.getPath('userData'), {
    getIcon: (file) => app.getFileIcon(file, { size: 'normal' }),
    fallback: () => createMarkVaultTrayIcon().resize({ width: 32, height: 32 }),
    changed: (state) => {
      if (shelf) broadcastShelf({ ...state, prefs: shelfSettings().load(), compact: shelfCompact })
    }
  }))
}
function shelfView(): ShelfView {
  return { ...getOrCreateShelf().state(), prefs: shelfSettings().load(), compact: shelfCompact }
}
function broadcastShelf(view: ShelfView) {
  for (const w of [shelfWindow, standalonePluginWindows.get(shelfId)?.win]) {
    if (w && !w.isDestroyed()) w.webContents.send('shelf:changed', view)
  }
}
function placeShelf(compact: boolean, here = false) {
  const win = shelfWindow
  if (!win || win.isDestroyed()) return
  const pref = shelfSettings().load()
  const area = cursorArea(here ? undefined : win.getBounds())
  const width = compact ? 28 : Math.min(330, area.width),
    height = Math.min(360, area.height)
  shelfCompact = compact
  const y = Math.max(
    area.y,
    Math.min(area.y + area.height - height, pref.y ?? Math.round(area.y + (area.height - height) / 2))
  )
  const targetBounds = { x: pref.left ? area.x : area.x + area.width - width, y, width, height }
  if (process.platform !== 'darwin') {
    win.setResizable(true)
    win.setMinimumSize(28, 180)
    win.setBounds(targetBounds, false)
    win.setResizable(false)
  } else {
    win.setBounds(targetBounds, false)
  }
}
function releaseShelfWindow(delayed = false) {
  const win = shelfWindow
  shelfWindow = undefined
  shelfCompact = false
  if (!win || win.isDestroyed()) return
  if (!delayed) {
    win.destroy()
    return
  }
  win.hide()
  closingShelves.set(
    win,
    setTimeout(() => {
      closingShelves.delete(win)
      if (!win.isDestroyed()) win.destroy()
    }, 80)
  )
}
function openShelfWindow() {
  const isNewWindow = !shelfWindow || shelfWindow.isDestroyed()
  if (isNewWindow) {
    const win = createToolWindow('shelf', {
      width: 330,
      height: 360,
      resizable: false,
      alwaysOnTop: true,
      title: '中转托盘'
    })
    shelfWindow = win
    let shelfShown = false
    const showShelf = () => {
      if (shelfShown || win.isDestroyed() || shelfWindow !== win) return
      shelfShown = true
      win.show()
    }
    win.once('ready-to-show', showShelf)
    win.webContents.once('did-finish-load', () => {
      setTimeout(showShelf, 30)
    })
    win.on('moved', () => {
      if (shelfWindow !== win || shelfCompact) return
      const b = win.getBounds(),
        area = cursorArea(b)
      const pref = shelfSettings().load()
      const left = b.x + b.width / 2 < area.x + area.width / 2
      if (pref.y !== b.y || left !== pref.left) {
        shelfSettings().save({ ...pref, y: b.y, left })
        placeShelf(false)
        broadcastShelf(shelfView())
      }
    })
    win.on('closed', () => {
      if (shelfWindow === win) {
        shelfWindow = undefined
        shelfCompact = false
      }
    })
  }
  placeShelf(false, true)
  if (!isNewWindow && shelfWindow && !shelfWindow.isDestroyed()) {
    shelfWindow.show()
  }
}
function stopShelf(onClose = false) {
  releaseShelfWindow()
  for (const [w, timer] of closingShelves) {
    clearTimeout(timer)
    if (!w.isDestroyed()) w.destroy()
  }
  closingShelves.clear()
  try {
    if (onClose) shelf?.close()
    else shelf?.unload()
  } catch {
    console.warn('中转站临时文件清理未完成')
  } finally {
    shelf = undefined
    shelfPrefs?.unload()
    shelfPrefs = undefined
  }
}
pluginRuntimeRegistry.register(shelfId, {
  onDisable: () => stopShelf(),
  onBeforeQuit: () => stopShelf(true),
  onUninstall: () => loadPluginService('fileShelfService').FileShelfService.cleanStaging(app.getPath('userData')),
  trimMemory: () => shelf?.trim() ?? 0,
  getMemoryStats: () => ({
    active: !!shelf,
    windowCount: shelfWindow ? 1 : 0,
    approxBytes: (shelf?.bytes() ?? 0) + (shelfPrefs?.getApproxBytes() ?? 0)
  })
})

const rulerId = 'builtin.screen-ruler'
let ruler: ScreenRulerService | undefined
function getOrCreateRuler() {
  return (ruler ??= new (loadPluginService('screenRulerService').ScreenRulerService)(app.getPath('userData'), {
    create: createToolWindow,
    cursor: () => screen.getCursorScreenPoint(),
    display: (b) =>
      b ? screen.getDisplayMatching(b) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),
    capture: (display) => {
      if (!screenshotService) throw new Error('截图服务尚未就绪')
      return screenshotService.captureRulerFrame(display)
    },
    notify: (s) => {
      const panel = standalonePluginWindows.get(rulerId)
      if (panel && !panel.win.isDestroyed()) panel.win.webContents.send('ruler:changed', s)
    }
  }))
}
pluginRuntimeRegistry.register(rulerId, {
  onDisable: () => {
    ruler?.disable()
    ruler = undefined
  },
  getMemoryStats: () => ({
    active: !!ruler?.count,
    windowCount: ruler?.count ?? 0,
    approxBytes: ruler?.bytes() ?? 0
  })
})

const wmId = 'builtin.window-manager'
let windowMgr: WindowManagerService | undefined
function wmPreference() {
  return new PluginJsonStore(app.getPath('userData'), 'window-manager-enabled', () => false)
}
function getOrCreateWM() {
  const windows = process.platform === 'win32'
  return (windowMgr ??= new (loadPluginService('windowManagerService').WindowManagerService)({
    root: app.getPath('userData'),
    bin: app.isPackaged
      ? path.join(process.resourcesPath, 'bin')
      : path.join(app.getAppPath(), windows ? 'native/windows' : 'build/mac'),
    trusted: () =>
      windows || (process.platform === 'darwin' && systemPreferences.isTrustedAccessibilityClient(false)),
    bindings: (map) => globalShortcutManager?.setLayoutBindings(map),
    displays: () => screen.getAllDisplays(),
    display: (r) => screen.getDisplayMatching(r),
    fromNative: (r) => (windows ? screen.screenToDipRect(null, r) : r),
    toNative: (r) => (windows ? screen.dipToScreenRect(null, r) : r),
    own: (r) => {
      const win = mainWindow
      if (!win || win.isDestroyed()) throw new Error('请先打开 MarkVault 主窗口')
      if (win.isFullScreen()) throw new Error('请先退出主窗口全屏模式')
      if (r) {
        if (win.isMinimized()) win.restore()
        if (win.isMaximized()) win.unmaximize()
        const [minWidth, minHeight] = win.getMinimumSize()
        const area = screen.getDisplayMatching(r).workArea
        const width = Math.min(area.width, Math.max(minWidth, r.width))
        const height = Math.min(area.height, Math.max(minHeight, r.height))
        win.setBounds({
          width,
          height,
          x: Math.max(area.x, Math.min(r.x, area.x + area.width - width)),
          y: Math.max(area.y, Math.min(r.y, area.y + area.height - height))
        })
        if (!win.isVisible()) win.showInactive()
      }
      return win.getBounds()
    },
    permission: async () => {
      if (process.platform === 'darwin')
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
    }
  }))
}
function restoreWindowShortcuts() {
  if (!pluginStore?.isPluginEnabled(wmId)) return
  try {
    if (wmPreference().load() === true) getOrCreateWM().restoreBindings()
  } catch {
    console.warn('窗口管理快捷键配置读取失败')
  }
}
pluginRuntimeRegistry.register(wmId, {
  onEnable: restoreWindowShortcuts,
  onDisable: () => {
    windowMgr?.disable()
    windowMgr = undefined
  },
  getMemoryStats: () => ({ active: !!windowMgr, windowCount: 0, approxBytes: windowMgr?.bytes ?? 0 })
})
async function applyForegroundLayout(key: LayoutKey) {
  if (!pluginStore?.isPluginEnabled(wmId)) return
  const wm = getOrCreateWM()
  try {
    if (BrowserWindow.getFocusedWindow()) throw new Error('请先聚焦需要排布的外部窗口')
    await wm.capture()
    if (windowMgr === wm) await wm.act({ type: 'apply', key, own: false })
  } catch (e) {
    if (windowMgr === wm) showOsNotification('窗口管理', e instanceof Error ? e.message : '无法调整此窗口')
  }
}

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

  const awake = keepAwake?.state()
  const menuTemplate: Electron.MenuItemConstructorOptions[] = [
    ...(awake?.active ? [{
      label: '防止休眠运行中（' + (awake.until === null ? '' : '剩余 ') + awakeLabel(awake.until) + '）· 点击停止',
      click: () => { keepAwake?.stop() }
    }] : []),
    {
      label: widgetOpen ? '隐藏桌面小工具' : '打开桌面小工具',
      click: () => toggleWidgetWindow()
    },
    {
      label: orbWindow && !orbWindow.isDestroyed() && orbWindow.isVisible() ? '隐藏桌面悬浮球' : '显示桌面悬浮球',
      click: () => {
        if (orbWindow && !orbWindow.isDestroyed() && orbWindow.isVisible()) {
          closeFloatingOrbWindow(true)
        } else {
          openFloatingOrbWindow()
        }
      }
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
      visible: pluginStore?.isPluginEnabled('builtin.screenshot-pin') ?? false,
      label: '立即区域截图（标注 / 复制 / 贴屏）',
      accelerator:
        screenshotService?.getConfig().capturePinShortcut ||
        (process.platform === 'win32' ? 'Control+Alt+A' : 'Alt+Shift+A'),
      click: () => void screenshotService?.startInteractiveCapture({ restoreMainAfter: false })
    },
    ...(pluginStore?.isPluginEnabled(wmId) ? [{
      label: '窗口分屏',
      submenu: (['left-half', 'right-half', 'maximize', 'center', 'next-display', 'restore'] as const)
        .map(key => ({ label: layoutLabels[key], click: () => void applyForegroundLayout(key) }))
    }] : []),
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
      label: '清理缓存',
      enabled: Boolean(memoryManager),
      click: () => {
        void clearMemoryCaches()
          .then(() => sendToRenderer('menu:action', 'memory-cache-cleared'))
          .catch(() => sendToRenderer('menu:action', 'memory-cache-clear-failed'))
      }
    },
    {
      label: '显示主窗口',
      click: () => ensureMainWindow(true)
    },
    ...(process.platform === 'darwin' || process.platform === 'win32'
      ? [
          {
            label: '开机自动启动',
            type: 'checkbox' as const,
            checked: getAutoLaunchSettings().openAtLogin,
            enabled: app.isPackaged,
            click: (menuItem: Electron.MenuItem) => {
              try {
                updateAutoLaunchSettings({ openAtLogin: menuItem.checked })
                refreshTrayMenu()
              } catch (err) {
                console.error('[MarkVault AutoLaunch Tray toggle failed]', err)
              }
            }
          }
        ]
      : []),
    { type: 'separator' },
    {
      label: '退出 MarkVault',
      click: () => app.quit()
    }
  ]

  return Menu.buildFromTemplate(menuTemplate)
}

function updateTrayPresentation(): void {
  if (!appTray || appTray.isDestroyed()) return
  const counts = trayReminderCounts
  if (process.platform === 'darwin') {
    appTray.setTitle(trayFocusBadgeText ? ` ${trayFocusBadgeText}` : counts.dueCount ? ` ${counts.dueCount}` : '')
  }
  const trayActionHint = (keepAwake?.state().active ? '防止休眠运行中 · ' : '') + (
    process.platform === 'win32'
      ? '左键小工具 · 双击主窗口 · 右键菜单'
      : '左键切换小工具，右键菜单')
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

function refreshTrayMenu(): void {
  if (!appTray || appTray.isDestroyed()) return
  trayReminderCounts = activeDb ? activeDb.getReminderBadgeCounts() : { pendingCount: 0, dueCount: 0, completedTodayCount: 0 }
  updateTrayPresentation()
  broadcastOrbStatus()
}

function getOrbStatusSnapshot(): FloatingOrbStatus {
  const prefs = configStore.getFloatingOrbPrefs()
  const focus = getFocusTimerState()
  const counts = activeDb
    ? activeDb.getReminderBadgeCounts()
    : { pendingCount: 0, dueCount: 0, completedTodayCount: 0 }
  const open = Boolean(orbWindow && !orbWindow.isDestroyed() && orbWindow.isVisible())
  const focusActive = focus.running || (focus.remainingSeconds > 0 && focus.remainingSeconds < focus.presetMinutes * 60)
  return {
    open,
    menuOpen: orbMenuOpen,
    alwaysOnTop: true,
    autoDockEdge: prefs.autoDockEdge,
    dockEdge: prefs.dockEdge,
    size: prefs.size,
    opacity: prefs.opacity,
    tucked: orbTucked,
    dueCount: counts.dueCount,
    pendingCount: counts.pendingCount,
    focusActive,
    focusPaused: !focus.running && focusActive,
    focusKind: focus.kind,
    focusRemainingSeconds: focus.remainingSeconds,
    focusTotalSeconds: Math.max(1, focus.presetMinutes * 60),
    focusLabel: focus.label || '',
    hasVault: Boolean(activeDb && !activeDb.isClosed())
  }
}

function broadcastOrbStatus(): FloatingOrbStatus {
  const status = getOrbStatusSnapshot()
  if (orbWindow && !orbWindow.isDestroyed()) {
    orbWindow.webContents.send('orb:status-changed', status)
  }
  if (orbMenuWindow && !orbMenuWindow.isDestroyed()) {
    orbMenuWindow.webContents.send('orb:status-changed', status)
  }
  sendToRenderer('orb:status-changed', status)
  return status
}

function clearOrbTimers(): void {
  if (orbTuckTimer) {
    clearTimeout(orbTuckTimer)
    orbTuckTimer = null
  }
  if (orbAnimTimer) {
    clearInterval(orbAnimTimer)
    orbAnimTimer = null
  }
  if (orbDragTimer) {
    clearInterval(orbDragTimer)
    orbDragTimer = null
  }
}

function syncOrbFocusTickTimer(): void {
  const shouldTick = Boolean(
    orbWindow && !orbWindow.isDestroyed() && orbWindow.isVisible() && focusState.running
  )
  if (!shouldTick) {
    if (orbTickTimer) {
      clearInterval(orbTickTimer)
      orbTickTimer = null
    }
    return
  }
  if (orbTickTimer) return
  orbTickTimer = setInterval(() => {
    if (!orbWindow || orbWindow.isDestroyed() || !orbWindow.isVisible() || !focusState.running) {
      if (orbTickTimer) {
        clearInterval(orbTickTimer)
        orbTickTimer = null
      }
      return
    }
    broadcastOrbStatus()
  }, 1_000)
  orbTickTimer.unref()
}

function getOrbDisplayForBounds(bounds?: Electron.Rectangle): Electron.Display {
  if (bounds) {
    return screen.getDisplayMatching(bounds) || screen.getPrimaryDisplay()
  }
  const cursor = getCursorScreenPointSafe()
  if (cursor) {
    return screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay()
  }
  return screen.getPrimaryDisplay()
}

function animateOrbToX(targetX: number, targetY?: number): void {
  const win = orbWindow
  if (!win || win.isDestroyed()) return
  if (orbAnimTimer) {
    clearInterval(orbAnimTimer)
    orbAnimTimer = null
  }
  const winSize = getOrbWindowSize(configStore.getFloatingOrbPrefs().size)
  const start = win.getBounds()
  const destY = targetY !== undefined ? Math.round(targetY) : start.y
  const destX = Math.round(targetX)
  // Skip redundant sub-2px writes so Windows fractional DPI rounding never triggers a micro-jump.
  if (Math.abs(destX - start.x) <= 2 && Math.abs(destY - start.y) <= 2) {
    return
  }
  const startedAt = Date.now()
  const durationMs = 150
  let lastKey = `${start.x},${start.y}`
  orbAnimTimer = setInterval(() => {
    if (!orbWindow || orbWindow.isDestroyed() || orbDragging) {
      if (orbAnimTimer) {
        clearInterval(orbAnimTimer)
        orbAnimTimer = null
      }
      return
    }
    const curSize = getOrbWindowSize(configStore.getFloatingOrbPrefs().size)
    const t = Math.min(1, (Date.now() - startedAt) / durationMs)
    const eased = 1 - Math.pow(1 - t, 3)
    const x = Math.round(start.x + (destX - start.x) * eased)
    const y = Math.round(start.y + (destY - start.y) * eased)
    const key = `${x},${y}`
    if (key !== lastKey) {
      lastKey = key
      orbWindow.setBounds({ x, y, width: curSize, height: curSize }, false)
    }
    if (t >= 1 && orbAnimTimer) {
      clearInterval(orbAnimTimer)
      orbAnimTimer = null
    }
  }, 16)
}

function scheduleOrbTuck(delayMs = 520): void {
  if (orbTuckTimer) {
    clearTimeout(orbTuckTimer)
    orbTuckTimer = null
  }
  const prefs = configStore.getFloatingOrbPrefs()
  if (
    !orbWindow ||
    orbWindow.isDestroyed() ||
    !prefs.autoDockEdge ||
    prefs.dockEdge === 'none' ||
    orbDragging ||
    orbHovered ||
    orbMenuOpen ||
    orbContextMenuOpen
  ) {
    return
  }
  orbTuckTimer = setTimeout(() => {
    orbTuckTimer = null
    const latest = configStore.getFloatingOrbPrefs()
    if (
      !orbWindow ||
      orbWindow.isDestroyed() ||
      !latest.autoDockEdge ||
      latest.dockEdge === 'none' ||
      orbDragging ||
      orbHovered ||
      orbMenuOpen ||
      orbContextMenuOpen
    ) {
      return
    }
    const curBounds = orbWindow.getBounds()
    const cursor = getCursorScreenPointSafe()
    // Guard against spurious WM_MOUSELEAVE fired on Windows while the orb slides out under the pointer.
    if (
      cursor &&
      cursor.x >= curBounds.x &&
      cursor.x <= curBounds.x + curBounds.width &&
      cursor.y >= curBounds.y &&
      cursor.y <= curBounds.y + curBounds.height
    ) {
      orbHovered = true
      return
    }
    orbTucked = true
    const display = getOrbDisplayForBounds(curBounds)
    const tuckedX = resolveOrbWindowX(latest.dockEdge, true, display.workArea, undefined, latest.size)
    animateOrbToX(tuckedX)
    broadcastOrbStatus()
  }, delayMs)
}

function notifyOrbWindowStatus(): void {
  if (orbWindow && !orbWindow.isDestroyed() && !orbWindow.webContents.isDestroyed()) {
    orbWindow.webContents.send('orb:status-changed', getOrbStatusSnapshot())
  }
}

function untuckOrbNow(immediate = false): void {
  if (orbTuckTimer) {
    clearTimeout(orbTuckTimer)
    orbTuckTimer = null
  }
  if (!orbWindow || orbWindow.isDestroyed()) return
  const prefs = configStore.getFloatingOrbPrefs()
  if (immediate && (orbTucked || orbAnimTimer !== null)) {
    if (orbAnimTimer) {
      clearInterval(orbAnimTimer)
      orbAnimTimer = null
    }
    const wasTucked = orbTucked
    orbTucked = false
    if (prefs.dockEdge !== 'none') {
      const curBounds = orbWindow.getBounds()
      const display = getOrbDisplayForBounds(curBounds)
      const openX = resolveOrbWindowX(prefs.dockEdge, false, display.workArea, prefs.x, prefs.size)
      const winSize = getOrbWindowSize(prefs.size)
      if (Math.abs(curBounds.x - openX) > 1) {
        orbWindow.setBounds({ x: openX, y: curBounds.y, width: winSize, height: winSize }, false)
      }
    }
    if (wasTucked) {
      broadcastOrbStatus()
    }
    return
  }
  if (!orbTucked && prefs.dockEdge === 'none') return
  if (orbTucked) {
    orbTucked = false
    const display = getOrbDisplayForBounds(orbWindow.getBounds())
    const openX = resolveOrbWindowX(prefs.dockEdge, false, display.workArea, prefs.x, prefs.size)
    animateOrbToX(openX)
    broadcastOrbStatus()
  }
}

function applyOrbWindowPolicy(win: BrowserWindow): void {
  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
    win.setAlwaysOnTop(true, 'floating', 1)
  } else {
    // skipTaskbar is already configured at BrowserWindow creation; avoid re-calling setSkipTaskbar(true)
    // on Win32 because it triggers ITaskbarList/WS_EX_TOOLWINDOW redraw churn.
    win.setAlwaysOnTop(true, 'floating')
  }
}

function setBoundsAllowingResize(
  win: BrowserWindow,
  bounds: Electron.Rectangle,
  keepResizable = false
): void {
  if (win.isDestroyed()) return
  const cur = win.getBounds()
  // Ignore <= 2px fractional Windows DPI rounding jitter so Win32 never toggles WS_THICKFRAME on open.
  const sizeChanged = Math.abs(cur.width - bounds.width) > 2 || Math.abs(cur.height - bounds.height) > 2
  if (process.platform === 'win32' && sizeChanged && !win.isResizable()) {
    win.setResizable(true)
    win.setBounds(bounds, false)
    if (!keepResizable) {
      win.setResizable(false)
    }
    return
  }
  win.setBounds(bounds, false)
}

function blurOrbWindowIfFocusedWin32(): void {
  if (process.platform !== 'win32') return
  if (orbWindow && !orbWindow.isDestroyed() && orbWindow.isFocused()) {
    orbWindow.blur()
    // Re-assert WS_EX_TOPMOST (SWP_NOACTIVATE) because Chromium's HWND Deactivate() strips topmost Z-order on blur.
    applyOrbWindowPolicy(orbWindow)
  }
}

function ensureOrbAlwaysVisible(): void {
  if (isQuitting || orbClosingIntentionally) return
  if (!configStore.getFloatingOrbPrefs().enabled) return
  if (!orbWindow || orbWindow.isDestroyed()) return
  if (process.platform === 'darwin' && app.isHidden()) return
  if (orbWindow.isMinimized()) {
    orbWindow.restore()
  }
  if (!orbWindow.isAlwaysOnTop()) {
    applyOrbWindowPolicy(orbWindow)
  }
  if (!orbWindow.isVisible()) {
    orbWindow.showInactive()
  }
}

function applyOrbOpacityLive(nextOpacity: number, broadcast = true): FloatingOrbStatus {
  const safeOpacity = clampOrbOpacity(nextOpacity)
  configStore.updateFloatingOrbPrefs({ opacity: safeOpacity })
  return broadcast ? broadcastOrbStatus() : getOrbStatusSnapshot()
}

function applyOrbSizeLive(nextSize: number, broadcast = true): FloatingOrbStatus {
  const safeCore = clampOrbSize(nextSize)
  const next = configStore.updateFloatingOrbPrefs({ size: safeCore })
  if (orbWindow && !orbWindow.isDestroyed()) {
    clearOrbTimers()
    const b = orbWindow.getBounds()
    const winSize = getOrbWindowSize(safeCore)
    const display = getOrbDisplayForBounds(b)
    const centerY = b.y + b.height / 2
    const centerX = b.x + b.width / 2
    const effectiveTuck = orbTucked && next.autoDockEdge && next.dockEdge !== 'none'
    const x = resolveOrbWindowX(
      next.dockEdge,
      effectiveTuck,
      display.workArea,
      centerX - winSize / 2,
      safeCore
    )
    const y = resolveOrbWindowY(display.workArea, centerY - winSize / 2, safeCore)
    setBoundsAllowingResize(orbWindow, { x, y, width: winSize, height: winSize })
    if (!effectiveTuck) {
      configStore.updateFloatingOrbPrefs({ x, y })
    }
  }
  return broadcast ? broadcastOrbStatus() : getOrbStatusSnapshot()
}

function repositionFloatingOrb(): void {
  closeOrbMenuWindow()
  if (!orbWindow || orbWindow.isDestroyed()) return
  const prefs = configStore.getFloatingOrbPrefs()
  const winSize = getOrbWindowSize(prefs.size)
  const bounds = orbWindow.getBounds()
  const display = getOrbDisplayForBounds(bounds)
  const effectiveTuck = orbTucked && prefs.autoDockEdge && prefs.dockEdge !== 'none'
  const x = resolveOrbWindowX(prefs.dockEdge, effectiveTuck, display.workArea, bounds.x, prefs.size)
  const y = resolveOrbWindowY(display.workArea, bounds.y, prefs.size)
  setBoundsAllowingResize(orbWindow, { x, y, width: winSize, height: winSize })
  if (!effectiveTuck) {
    configStore.updateFloatingOrbPrefs({ x, y })
  }
}

function stopOrbMenuDragLoop(): void {
  if (orbMenuDragTimer) {
    clearInterval(orbMenuDragTimer)
    orbMenuDragTimer = null
  }
  orbMenuDragging = false
}

function stopOrbMenuResizeLoop(): void {
  if (orbMenuResizeTimer) {
    clearInterval(orbMenuResizeTimer)
    orbMenuResizeTimer = null
  }
  orbMenuResizing = false
  orbMenuResizeState = null
  if (
    process.platform === 'win32' &&
    orbMenuWindow &&
    !orbMenuWindow.isDestroyed() &&
    orbMenuWindow.isResizable()
  ) {
    orbMenuWindow.setResizable(false)
  }
}

function resolveRememberedOrbMenuWindowSize(workArea: Electron.Rectangle): {
  width: number
  height: number
} {
  const prefs = configStore.getFloatingOrbPrefs()
  const raw = getOrbMenuWindowSize(prefs.menuWidth, prefs.menuHeight)
  const maxW = Math.max(ORB_MENU_MIN_CARD_WIDTH + ORB_MENU_PADDING * 2, workArea.width + ORB_MENU_PADDING * 2 - 12)
  const maxH = Math.max(ORB_MENU_MIN_CARD_HEIGHT + ORB_MENU_PADDING * 2, workArea.height + ORB_MENU_PADDING * 2 - 12)
  return {
    width: Math.round(Math.min(raw.width, maxW)),
    height: Math.round(Math.min(raw.height, maxH))
  }
}

function applyOrbMenuResizeStep(): void {
  const st = orbMenuResizeState
  const menuWin = orbMenuWindow
  if (!orbMenuResizing || !st || !menuWin || menuWin.isDestroyed()) {
    stopOrbMenuResizeLoop()
    return
  }
  const cur = screen.getCursorScreenPoint()
  const dx = cur.x - st.startCursor.x
  const dy = cur.y - st.startCursor.y
  const wa = st.workArea
  const p = ORB_MENU_PADDING
  const minW = ORB_MENU_MIN_CARD_WIDTH + p * 2
  const minH = ORB_MENU_MIN_CARD_HEIGHT + p * 2
  const maxW = Math.max(minW, Math.min(ORB_MENU_MAX_CARD_WIDTH + p * 2, wa.width + p * 2 - 12))
  const maxH = Math.max(minH, Math.min(ORB_MENU_MAX_CARD_HEIGHT + p * 2, wa.height + p * 2 - 12))

  let left = st.startBounds.x
  let top = st.startBounds.y
  let right = st.startBounds.x + st.startBounds.width
  let bottom = st.startBounds.y + st.startBounds.height

  const minScreenX = wa.x - p + 4
  const maxScreenX = wa.x + wa.width + p - 4
  const minScreenY = wa.y - p + 4
  const maxScreenY = wa.y + wa.height + p - 4

  if (st.edge.includes('w')) {
    left = Math.max(minScreenX, Math.min(right - minW, left + dx))
    left = Math.max(right - maxW, left)
  } else if (st.edge.includes('e')) {
    right = Math.min(maxScreenX, Math.max(left + minW, right + dx))
    right = Math.min(left + maxW, right)
  }

  if (st.edge.includes('n')) {
    top = Math.max(minScreenY, Math.min(bottom - minH, top + dy))
    top = Math.max(bottom - maxH, top)
  } else if (st.edge.includes('s')) {
    bottom = Math.min(maxScreenY, Math.max(top + minH, bottom + dy))
    bottom = Math.min(top + maxH, bottom)
  }

  const x = Math.round(left)
  const y = Math.round(top)
  const width = Math.round(right - left)
  const height = Math.round(bottom - top)
  const key = `${x},${y},${width},${height}`
  if (key === st.lastBoundsKey) return
  st.lastBoundsKey = key
  menuWin.setBounds({ x, y, width, height }, false)
}

function startOrbMenuResize(edge: OrbMenuResizeEdge): void {
  const menuWin = orbMenuWindow
  if (!menuWin || menuWin.isDestroyed()) return
  stopOrbMenuResizeLoop()
  if (process.platform === 'win32' && !menuWin.isResizable()) {
    menuWin.setResizable(true)
  }
  const startBounds = menuWin.getBounds()
  const display = getOrbDisplayForBounds(startBounds)
  orbMenuResizing = true
  orbMenuResizeState = {
    edge,
    startCursor: screen.getCursorScreenPoint(),
    startBounds,
    workArea: display.workArea,
    lastBoundsKey: `${startBounds.x},${startBounds.y},${startBounds.width},${startBounds.height}`
  }
  orbMenuResizeTimer = setInterval(applyOrbMenuResizeStep, 12)
}

function finishOrbMenuResize(): void {
  const menuWin = orbMenuWindow
  const wasResizing = orbMenuResizing
  stopOrbMenuResizeLoop()
  if (!wasResizing || !menuWin || menuWin.isDestroyed()) return
  const b = menuWin.getBounds()
  const clamped = clampOrbMenuCardSize(b.width - ORB_MENU_PADDING * 2, b.height - ORB_MENU_PADDING * 2)
  configStore.updateFloatingOrbPrefs({
    menuWidth: clamped.width,
    menuHeight: clamped.height
  })
}

function resetOrbMenuSize(): void {
  stopOrbMenuResizeLoop()
  configStore.updateFloatingOrbPrefs({
    menuWidth: ORB_MENU_CARD_SIZE,
    menuHeight: ORB_MENU_CARD_SIZE
  })
  const orbWin = orbWindow
  const menuWin = orbMenuWindow
  if (!orbWin || orbWin.isDestroyed() || !menuWin || menuWin.isDestroyed()) return
  const ob = orbWin.getBounds()
  const display = getOrbDisplayForBounds(ob)
  const menuSize = getOrbMenuWindowSize(ORB_MENU_CARD_SIZE, ORB_MENU_CARD_SIZE)
  const pos = placeOrbMenuBesideOrb(ob, menuSize, display.workArea, configStore.getFloatingOrbPrefs().size)
  setBoundsAllowingResize(menuWin, { x: pos.x, y: pos.y, width: menuSize.width, height: menuSize.height })
}

function closeOrbMenuWindow(options?: {
  fromBlur?: boolean
  scheduleTuck?: boolean
  destroy?: boolean
  keepForeground?: boolean
  skipExternalActivate?: boolean
}): void {
  stopOrbMenuResizeLoop()
  stopOrbMenuDragLoop()
  if (orbMenuPendingShowTimer) {
    clearTimeout(orbMenuPendingShowTimer)
    orbMenuPendingShowTimer = null
  }
  if (options?.fromBlur) {
    orbMenuClosedByBlurAt = Date.now()
  } else {
    orbMenuClosedByBlurOnOrbAt = 0
  }
  const wasMenuOpen = orbMenuOpen
  const menuWin = orbMenuWindow
  const wasVisible = Boolean(menuWin && !menuWin.isDestroyed() && menuWin.isVisible())
  const wasFromBackground = orbMenuOpenedFromBackground
  const returnWin = orbMenuReturnWindow
  if (returnWin && !returnWin.isDestroyed()) {
    orbLastReturnWindow = returnWin
  }
  orbMenuOpen = false
  orbMenuPendingShow = false
  orbMenuOpenedFromBackground = false
  orbMenuReturnWindow = null
  if (wasMenuOpen) {
    notifyOrbWindowStatus()
  }

  if (menuWin && !menuWin.isDestroyed()) {
    endShortcutRecording(menuWin.webContents)
  }

  const focusedOther = BrowserWindow.getFocusedWindow()
  const anotherAppWindowFocused = Boolean(
    focusedOther &&
      !focusedOther.isDestroyed() &&
      focusedOther !== menuWin &&
      focusedOther !== orbWindow
  )
  const hasVisibleReturnWindow = Boolean(
    returnWin &&
      !returnWin.isDestroyed() &&
      returnWin !== menuWin &&
      returnWin !== orbWindow &&
      returnWin.isVisible() &&
      !returnWin.isMinimized()
  )
  const plan =
    wasVisible && menuWin && !menuWin.isDestroyed()
      ? decideOrbMenuCloseAction({
          platform: process.platform,
          isQuitting,
          keepForeground: Boolean(options?.keepForeground),
          openedFromBackground: wasFromBackground,
          anotherAppWindowFocused,
          triggeredByBlur: Boolean(options?.fromBlur),
          skipExternalActivate: Boolean(options?.skipExternalActivate),
          mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
          mainWindowMinimized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()),
          mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
          hasOtherVisibleNonBuriedOverlay: hasVisibleNonBuriedAuxOverlay(menuWin),
          hasOtherVisibleStandalonePlugin: hasOtherVisibleStandalonePlugin(menuWin),
          selfFocused: menuWin.isFocused(),
          hasVisibleReturnWindow
        })
      : null

  if (plan) {
    const hasTransitionWork =
      !options?.keepForeground &&
      (plan.tuckBuriedUnpinnedPlugins ||
        plan.hideMainWindowFirst ||
        plan.hideAppBeforeWindowHide ||
        plan.blurWindowBeforeHide ||
        plan.reactivateExternalApp ||
        plan.refocusReturnWindow ||
        plan.focusMainWindowFirst)
    if (hasTransitionWork) {
      beginOrbMenuTransitionGuard()
    }
    if (plan.tuckBuriedUnpinnedPlugins) {
      if (process.platform === 'darwin') {
        isolateOtherUnpinnedPlugins('buried', menuWin ?? undefined)
      } else {
        tuckUnpinnedStandalonePlugins(true, menuWin ?? undefined, true)
      }
    }
    if (plan.hideMainWindowFirst) {
      hideMainWindowForIsolation()
    }
    if (plan.refocusReturnWindow && returnWin && !returnWin.isDestroyed()) {
      returnWin.focus()
    } else if (plan.focusMainWindowFirst) {
      focusAlreadyVisibleMainWindowOnAuxClose()
    }
  }

  if (options?.destroy) {
    if (orbMenuPrewarmTimer) {
      clearTimeout(orbMenuPrewarmTimer)
      orbMenuPrewarmTimer = null
    }
    orbMenuWindow = null
    orbMenuReady = false
    lastOrbMenuDataKey = ''
    if (menuWin && !menuWin.isDestroyed()) {
      if (plan?.hideAppBeforeWindowHide) {
        suppressWindowOpacityForIsolation(menuWin)
        menuWin.hide()
        app.hide()
      } else if (plan?.blurWindowBeforeHide) {
        menuWin.blur()
      }
      menuWin.destroy()
    }
  } else if (wasVisible && menuWin && !menuWin.isDestroyed()) {
    if (!menuWin.webContents.isDestroyed()) {
      menuWin.webContents.send('orb:menu-reset')
    }
    if (plan?.hideAppBeforeWindowHide) {
      suppressWindowOpacityForIsolation(menuWin)
      menuWin.hide()
      app.hide()
    } else if (plan?.blurWindowBeforeHide && !(process.platform === 'win32' && options?.fromBlur)) {
      // On Windows, fromBlur means menuWin already lost focus (e.g. clicking focusable orbWindow);
      // calling menuWin.blur() again triggers redundant Win32 activation churn that blurs orbWindow.
      menuWin.blur()
      suppressWindowOpacityForIsolation(menuWin)
      menuWin.hide()
    } else {
      menuWin.hide()
    }
  }

  if (
    process.platform === 'win32' &&
    !options?.fromBlur &&
    !options?.keepForeground &&
    !plan?.refocusReturnWindow &&
    !plan?.focusMainWindowFirst
  ) {
    blurOrbWindowIfFocusedWin32()
    setImmediate(blurOrbWindowIfFocusedWin32)
  }

  if (plan?.reactivateExternalApp && process.platform === 'darwin' && lastExternalPidMac) {
    void activatePidMac(lastExternalPidMac)
  }
  ensureOrbAlwaysVisible()
  if (options?.scheduleTuck !== false) {
    scheduleOrbTuck(600)
  }
}

function closeFloatingOrbWindow(persistDisabled = true): FloatingOrbStatus {
  orbClosingIntentionally = true
  try {
    closeOrbMenuWindow({ scheduleTuck: false, destroy: true, keepForeground: true })
    clearOrbTimers()
    if (orbTickTimer) {
      clearInterval(orbTickTimer)
      orbTickTimer = null
    }
    if (orbMenuTransitionTimer) {
      clearTimeout(orbMenuTransitionTimer)
      orbMenuTransitionTimer = null
    }
    orbMenuTransitioning = false
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    orbMenuClosedByBlurAt = 0
    orbMenuClosedByBlurOnOrbAt = 0
    orbMenuHandoffAt = 0
    orbMenuHandoffHadForegroundMarkVaultWindow = false
    orbLastReturnWindow = null
    orbFocusPredecessor = null
    orbFocusPredecessorAt = 0
    orbTucked = false
    orbHovered = false
    orbDragging = false
    orbPointerDownAnchor = null
    orbMenuOpen = false
    if (persistDisabled) {
      configStore.updateFloatingOrbPrefs({ enabled: false })
    }
    const win = orbWindow
    orbWindow = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
    return broadcastOrbStatus()
  } finally {
    orbClosingIntentionally = false
  }
}

function openFloatingOrbWindow(options?: { hideWidget?: boolean }): FloatingOrbStatus {
  const isMac = process.platform === 'darwin'
  let nextPrefs = configStore.updateFloatingOrbPrefs({ enabled: true })
  let anchoredFromWidget = false

  if (options?.hideWidget && widgetWindow && !widgetWindow.isDestroyed() && widgetRequestedVisible) {
    const wb = widgetWindow.getBounds()
    const display = screen.getDisplayMatching(wb) || screen.getPrimaryDisplay()
    const wa = display.workArea
    const preferRight = wb.x + wb.width / 2 >= wa.x + wa.width / 2
    const dockEdge = nextPrefs.autoDockEdge ? (preferRight ? 'right' : 'left') : 'none'
    const anchorX = resolveOrbWindowX(dockEdge, false, wa, undefined, nextPrefs.size)
    const anchorY = resolveOrbWindowY(wa, wb.y + Math.min(80, Math.round(wb.height * 0.2)), nextPrefs.size)
    nextPrefs = configStore.updateFloatingOrbPrefs({ x: anchorX, y: anchorY, dockEdge })
    anchoredFromWidget = true
  }

  if (options?.hideWidget && widgetWindow && !widgetWindow.isDestroyed() && widgetRequestedVisible) {
    parkWidgetWindow(widgetWindow)
    broadcastWidgetState()
  }

  if (orbWindow && !orbWindow.isDestroyed()) {
    orbClosingIntentionally = false
    applyOrbWindowPolicy(orbWindow)
    if (anchoredFromWidget && typeof nextPrefs.x === 'number' && typeof nextPrefs.y === 'number') {
      const coreSize = nextPrefs.size || ORB_DEFAULT_SIZE
      const winSize = getOrbWindowSize(coreSize)
      setBoundsAllowingResize(orbWindow, {
        x: Math.round(nextPrefs.x),
        y: Math.round(nextPrefs.y),
        width: winSize,
        height: winSize
      })
    }
    if (!orbWindow.isVisible()) {
      orbWindow.showInactive()
    }
    untuckOrbNow()
    syncOrbFocusTickTimer()
    return broadcastOrbStatus()
  }

  const display =
    typeof nextPrefs.x === 'number' && typeof nextPrefs.y === 'number'
      ? screen.getDisplayNearestPoint({ x: nextPrefs.x, y: nextPrefs.y }) || screen.getPrimaryDisplay()
      : screen.getPrimaryDisplay()
  const wa = display.workArea
  const startDock = nextPrefs.dockEdge
  const coreSize = nextPrefs.size || ORB_DEFAULT_SIZE
  const winSize = getOrbWindowSize(coreSize)
  const startX = resolveOrbWindowX(startDock, false, wa, nextPrefs.x, coreSize)
  const startY = resolveOrbWindowY(wa, nextPrefs.y, coreSize)

  orbClosingIntentionally = false
  orbTucked = false
  orbHovered = false
  orbDragging = false

  orbWindow = new BrowserWindow({
    x: startX,
    y: startY,
    width: winSize,
    height: winSize,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    // Dragging is handled via main-process setBounds; keeping movable:false on macOS stops AppKit from
    // treating clicks in the top 28px of this frameless panel as a titlebar drag that activates NSApp.
    movable: !isMac,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // macOS uses non-activating NSPanel; Windows needs focusable: true so clicks legally grant
    // Win32 Foreground Lock to orbMenuWindow & native context menus (showInactive never steals focus).
    focusable: !isMac,
    skipTaskbar: true,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    title: 'MarkVault 悬浮球',
    backgroundColor: '#00000000',
    ...(isMac
      ? {
          type: 'panel' as const
        }
      : process.platform === 'win32'
        ? { thickFrame: false }
        : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      zoomFactor: 1.0,
      backgroundThrottling: false
    }
  })

  if (!isMac) {
    orbWindow.setMenu(null)
  }
  orbWindow.on('page-title-updated', (e) => e.preventDefault())
  applyOrbWindowPolicy(orbWindow)

  const win = orbWindow
  const lockOrbZoom = () => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return
    try {
      win.webContents.setZoomLevel(0)
      win.webContents.setZoomFactor(1)
      void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
    } catch {
      // ignore
    }
  }
  win.webContents.on('dom-ready', lockOrbZoom)
  win.webContents.on('did-finish-load', lockOrbZoom)
  win.webContents.on('zoom-changed', lockOrbZoom)
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  win.webContents.on('will-redirect', (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('render-process-gone', () => {
    if (!win.isDestroyed()) win.destroy()
  })
  win.on('hide', () => {
    if (!orbClosingIntentionally && !isQuitting) setImmediate(ensureOrbAlwaysVisible)
  })
  win.on('focus', () => {
    if (
      lastNonOrbFocusedWindow &&
      !lastNonOrbFocusedWindow.isDestroyed() &&
      Date.now() - lastNonOrbBlurAt < 140
    ) {
      orbFocusPredecessor = lastNonOrbFocusedWindow
      orbFocusPredecessorAt = Date.now()
    } else {
      orbFocusPredecessor = null
      orbFocusPredecessorAt = 0
    }
  })
  win.on('blur', () => {
    // On Windows, hiding orbMenuWindow during mousedown can momentarily blur orbWindow before
    // mouseup arrives; preserve orbMenuDismissedByOrbFocus across the click release window.
    if (process.platform !== 'win32' || Date.now() - orbMenuDismissedByOrbAt >= 650) {
      orbMenuDismissedByOrbFocus = false
    }
  })
  let orbInitialShown = false
  let orbShowFallbackTimer: ReturnType<typeof setTimeout> | null = null
  const showInitialOrb = () => {
    if (orbShowFallbackTimer) {
      clearTimeout(orbShowFallbackTimer)
      orbShowFallbackTimer = null
    }
    if (orbInitialShown || orbWindow !== win || win.isDestroyed()) return
    orbInitialShown = true
    applyOrbWindowPolicy(win)
    win.showInactive()
    syncOrbFocusTickTimer()
    broadcastOrbStatus()
    if (nextPrefs.autoDockEdge && nextPrefs.dockEdge !== 'none') {
      scheduleOrbTuck(1_400)
    }
    if (orbMenuPrewarmTimer) clearTimeout(orbMenuPrewarmTimer)
    orbMenuPrewarmTimer = setTimeout(() => {
      orbMenuPrewarmTimer = null
      if (orbWindow && !orbWindow.isDestroyed()) {
        ensureOrbMenuWindow()
      }
    }, 120)
  }
  win.once('ready-to-show', showInitialOrb)
  // On Windows, hidden transparent layered HWNDs may not fire `ready-to-show` until shown.
  win.webContents.once('did-finish-load', () => {
    if (orbInitialShown || orbWindow !== win || win.isDestroyed()) return
    if (orbShowFallbackTimer) clearTimeout(orbShowFallbackTimer)
    orbShowFallbackTimer = setTimeout(showInitialOrb, 30)
  })
  orbShowFallbackTimer = setTimeout(showInitialOrb, 1_200)
  win.on('closed', () => {
    if (orbShowFallbackTimer) {
      clearTimeout(orbShowFallbackTimer)
      orbShowFallbackTimer = null
    }
    if (orbWindow === win) {
      clearOrbTimers()
      if (orbTickTimer) {
        clearInterval(orbTickTimer)
        orbTickTimer = null
      }
      orbWindow = null
    }
  })

  const entry = new URL(rendererEntryUrl.split('#', 1)[0])
  entry.searchParams.set('mv_win', 'orb')
  const parameters = new URLSearchParams({ theme: configStore.getAppConfig().theme })
  entry.hash = `orb?${parameters}`
  void win.loadURL(entry.href).catch((error) => {
    if (win.isDestroyed()) return
    console.error('[MarkVault orb load]', error)
    win.destroy()
  })
  return broadcastOrbStatus()
}

function restoreFloatingOrbIfEnabled(): void {
  if (!configStore.getFloatingOrbPrefs().enabled) return
  openFloatingOrbWindow()
}

function toggleDesktopWidgetBesideOrb(options?: { openedFromBackground?: boolean }): void {
  const fromBackground =
    options?.openedFromBackground ?? (orbMenuOpen ? orbMenuOpenedFromBackground : !isMainWorkspaceForeground())
  closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
  untuckOrbNow(true)
  const widgetOpen = widgetRequestedVisible && Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible())
  const widgetPrefs = configStore.getWidgetBounds()
  if (widgetOpen && !widgetCompact && widgetWindow) {
    if (widgetWindow.isFocused() || (widgetPrefs.alwaysOnTop && !widgetBuriedBehindExternalApp)) {
      closeWidgetWindow()
      return
    }
  }
  openWidgetWindow({ forceCompact: false, openedFromBackground: fromBackground })
  if (orbWindow && !orbWindow.isDestroyed() && widgetWindow && !widgetWindow.isDestroyed()) {
    const ob = orbWindow.getBounds()
    const wb = widgetWindow.getBounds()
    const display = getOrbDisplayForBounds(ob)
    const pos = placeWidgetBesideOrb(
      ob,
      { width: wb.width, height: wb.height },
      display.workArea,
      configStore.getFloatingOrbPrefs().size
    )
    beginWidgetTransitionGuard()
    widgetWindow.setBounds({ x: pos.x, y: pos.y, width: wb.width, height: wb.height }, true)
    saveWidgetBounds({ x: pos.x, y: pos.y, anchoredToTray: false })
  }
}

function handleOrbPointerDown(): void {
  if (isQuitting) return
  // Capture the exact press anchor immediately (both macOS & Windows) so drag-start snaps
  // onto the original grab point instead of trailing behind the threshold offset.
  if (orbWindow && !orbWindow.isDestroyed()) {
    const p = getCursorScreenPointSafe()
    if (p) {
      const b = orbWindow.getBounds()
      orbPointerDownAnchor = { cursorX: p.x, cursorY: p.y, winX: b.x, winY: b.y, at: Date.now() }
    }
  }
}

function handleOrbPrimaryClick(): void {
  orbPointerDownAnchor = null
  toggleOrbPluginMenu()
}

function handleOrbDoubleClick(): void {
  orbPointerDownAnchor = null
  orbMenuDismissedByOrbFocus = false
  orbMenuDismissedByOrbAt = 0
  orbMenuClosedByBlurAt = 0
  orbMenuClosedByBlurOnOrbAt = 0
  const mainWasFocused = Boolean(
    mainWindow &&
      !mainWindow.isDestroyed() &&
      isMainWindowVisibleUnminimized() &&
      (mainWindow.isFocused() ||
        (orbFocusPredecessor === mainWindow && Date.now() - orbFocusPredecessorAt < 600) ||
        ((orbMenuReturnWindow === mainWindow || orbLastReturnWindow === mainWindow) &&
          Date.now() - orbMenuOpenedAt < 600))
  )
  closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
  untuckOrbNow(true)
  if (mainWasFocused && mainWindow && !mainWindow.isDestroyed()) {
    if (process.platform === 'darwin' || Boolean(screenshotService?.getConfig().keepInTrayOnClose)) {
      mainWindow.hide()
    } else {
      mainWindow.minimize()
    }
    return
  }
  ensureMainWindow(true)
}

function getOrbMenuDataSnapshot(): OrbMenuData {
  const enabledPlugins = pluginStore ? pluginStore.listPlugins().filter((p) => p.enabled) : []
  const orderedPlugins = [
    ...enabledPlugins.filter((p) => p.pinned),
    ...enabledPlugins.filter((p) => !p.pinned)
  ]
  const shortcutEntry = (id: GlobalShortcutId): string | undefined => {
    const entry = globalShortcutManager?.getEntry(id)
    return entry?.enabled && entry.accelerator ? entry.accelerator : undefined
  }
  const externalApps = configStore.getOrbExternalApps().map((item) => ({
    ...item,
    iconDataUrl: getCachedAppIconDataUrl(item.path)
  }))
  const defaultKeys = [
    ...orderedPlugins.map((p) => `plugin:${p.manifest.id}`),
    ...externalApps.map((a) => `app:${a.id}`)
  ]
  const itemOrder = mergeOrbMenuOrder(configStore.getOrbMenuOrder(), defaultKeys)
  return {
    plugins: orderedPlugins.map((p) => ({
      id: p.manifest.id,
      name: p.manifest.shortName || p.manifest.name,
      fullName: p.manifest.name,
      description: p.manifest.description || '',
      icon: p.manifest.icon,
      category: p.manifest.category,
      pinned: p.pinned,
      isWebTool: p.manifest.kind === 'web-tool' && !p.manifest.aiAppGenerated && !p.builtin,
      shortcut: shortcutEntry(pluginShortcutId(p.manifest.id))
    })),
    externalApps,
    itemOrder,
    coreShortcuts: {
      main: shortcutEntry('quickSearch'),
      widget: shortcutEntry('toggleWidget')
    },
    platform: process.platform,
    status: getOrbStatusSnapshot()
  }
}

function openWidgetAndQuickAdd(options?: { openedFromBackground?: boolean }): void {
  openWidgetWindow({ forceCompact: false, openedFromBackground: options?.openedFromBackground })
  const win = widgetWindow
  if (!win || win.isDestroyed()) return
  const sendQuickAdd = () => {
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.webContents.send('menu:action', 'widget-quick-add')
    }
  }
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', sendQuickAdd)
  } else {
    setImmediate(sendQuickAdd)
  }
}

function runOrbMenuAction(action: OrbMenuAction): void {
  if (action === 'toggle-dock') {
    const prefs = configStore.getFloatingOrbPrefs()
    const next = configStore.updateFloatingOrbPrefs({ autoDockEdge: !prefs.autoDockEdge })
    if (!next.autoDockEdge) {
      untuckOrbNow()
    }
    broadcastOrbStatus()
    return
  }
  if (action === 'toggle-pin') {
    configStore.updateFloatingOrbPrefs({ alwaysOnTop: true })
    if (orbWindow && !orbWindow.isDestroyed()) {
      applyOrbWindowPolicy(orbWindow)
    }
    broadcastOrbStatus()
    return
  }
  if (action === 'cycle-opacity') {
    const current = clampOrbOpacity(configStore.getFloatingOrbPrefs().opacity)
    const idx = ORB_OPACITY_PRESETS.findIndex((preset) => Math.abs(preset.opacity - current) < 0.05)
    const nextPreset = ORB_OPACITY_PRESETS[(idx + 1) % ORB_OPACITY_PRESETS.length]
    applyOrbOpacityLive(nextPreset.opacity)
    return
  }
  if (action === 'cycle-size') {
    const current = configStore.getFloatingOrbPrefs().size
    const idx = ORB_SIZE_PRESETS.findIndex((preset) => Math.abs(preset.size - current) <= 2)
    const nextPreset = ORB_SIZE_PRESETS[(idx + 1) % ORB_SIZE_PRESETS.length]
    applyOrbSizeLive(nextPreset.size)
    if (orbWindow && !orbWindow.isDestroyed() && orbMenuWindow && !orbMenuWindow.isDestroyed()) {
      const ob = orbWindow.getBounds()
      const display = getOrbDisplayForBounds(ob)
      const menuSize = resolveRememberedOrbMenuWindowSize(display.workArea)
      const pos = placeOrbMenuBesideOrb(ob, menuSize, display.workArea, nextPreset.size)
      setBoundsAllowingResize(orbMenuWindow, { x: pos.x, y: pos.y, width: menuSize.width, height: menuSize.height })
    }
    return
  }
  if (action === 'hide-orb') {
    closeFloatingOrbWindow(true)
    return
  }

  const fromBackground = orbMenuOpenedFromBackground
  if (action === 'focus') {
    closeOrbMenuWindow({ scheduleTuck: false })
    const focus = getFocusTimerState()
    const focusActive =
      focus.running ||
      (focus.remainingSeconds > 0 && focus.remainingSeconds < focus.presetMinutes * 60)
    if (focus.running) {
      pauseFocusTimer()
    } else if (focusActive) {
      startFocusTimer({ kind: focus.kind, presetMinutes: focus.presetMinutes, label: focus.label })
    } else {
      startFocusTimer({ kind: 'focus', presetMinutes: 25, label: '专注' })
    }
    return
  }

  orbMenuDismissedByOrbFocus = false
  orbMenuDismissedByOrbAt = 0
  orbMenuClosedByBlurAt = 0
  orbMenuClosedByBlurOnOrbAt = 0
  orbMenuHandoffAt = Date.now()
  orbMenuHandoffHadForegroundMarkVaultWindow = Boolean(
    orbMenuReturnWindow &&
      !orbMenuReturnWindow.isDestroyed() &&
      orbMenuReturnWindow.isVisible() &&
      !orbMenuReturnWindow.isMinimized()
  )
  closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
  if (action === 'main') {
    ensureMainWindow(true)
  } else if (action === 'widget') {
    toggleDesktopWidgetBesideOrb({ openedFromBackground: fromBackground })
  } else if (action === 'quick-add') {
    openWidgetAndQuickAdd({ openedFromBackground: fromBackground })
  } else if (action === 'capture') {
    void screenshotService?.triggerGlobalCapture({ delayMs: 60, forceRestartStale: true })
  } else if (action === 'plugin-center') {
    openStandalonePluginWindow('__plugin-center__', { openedFromBackground: fromBackground })
  }
}

function getOrbMenuDataKey(): string {
  const enabledPlugins = pluginStore ? pluginStore.listPlugins().filter((p) => p.enabled) : []
  const shortcutKey = (id: GlobalShortcutId): string => {
    const entry = globalShortcutManager?.getEntry(id)
    return entry?.enabled && entry.accelerator ? entry.accelerator : ''
  }
  const pluginPart = enabledPlugins
    .map((p) => `${p.manifest.id}:${p.pinned ? 1 : 0}:${p.manifest.name}:${p.manifest.shortName || ''}:${shortcutKey(pluginShortcutId(p.manifest.id))}`)
    .join(',')
  const appPart = configStore
    .getOrbExternalApps()
    .map((a) => `${a.id}:${a.name}:${a.path}:${a.shortcut || ''}:${getCachedAppIconDataUrl(a.path) ? 1 : 0}`)
    .join(',')
  const orderPart = configStore.getOrbMenuOrder().join(',')
  const corePart = `${shortcutKey('quickSearch')}|${shortcutKey('toggleWidget')}`
  const status = getOrbStatusSnapshot()
  const statusPart = `${status.dueCount}|${status.pendingCount}|${status.focusActive ? 1 : 0}|${status.focusPaused ? 1 : 0}|${status.size}|${status.opacity}|${status.alwaysOnTop ? 1 : 0}|${status.autoDockEdge ? 1 : 0}|${status.dockEdge}|${status.hasVault ? 1 : 0}`
  return `${process.platform}#${pluginPart}#${appPart}#${orderPart}#${corePart}#${statusPart}`
}

function revealOrbMenuWindow(): void {
  const win = orbWindow
  const menuWin = orbMenuWindow
  if (!win || win.isDestroyed() || !menuWin || menuWin.isDestroyed()) return
  const rawFocused = BrowserWindow.getFocusedWindow()
  const focusedWindow = rawFocused && rawFocused !== win ? rawFocused : null
  const plan = decideIndependentRevealAction({
    platform: process.platform,
    domain: 'orb-menu',
    openedFromBackground: orbMenuOpenedFromBackground,
    appHidden: Boolean(process.platform === 'darwin' && app.isHidden()),
    externalAppForeground: !focusedWindow,
    focusedWindowFullscreen: Boolean(
      focusedWindow && !focusedWindow.isDestroyed() && focusedWindow.isFullScreen()
    ),
    mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
    mainWindowBuriedBehindExternalApp
  })

  cancelPendingExternalActivateMac()
  beginOrbMenuTransitionGuard()
  if (plan.captureExternalPid) {
    captureFrontmostExternalPidMacSync()
  }
  if (plan.hideUnfocusedMainWindow) {
    hideMainWindowForIsolation()
  }
  if (plan.tuckOtherUnpinnedPlugins !== 'none') {
    isolateOtherUnpinnedPlugins(plan.tuckOtherUnpinnedPlugins, menuWin)
  }
  if (plan.parkBuriedUnpinnedWidget) {
    parkBuriedUnpinnedWidgetIfNeeded(true)
  }
  if (plan.showHiddenApp && process.platform === 'darwin' && app.isHidden()) {
    showHiddenAppIsolatedMac(menuWin, {
      hideUnfocusedMainWindow: plan.hideUnfocusedMainWindow,
      isolatePluginsMode: plan.tuckOtherUnpinnedPlugins,
      parkBuriedUnpinnedWidget: plan.parkBuriedUnpinnedWidget
    })
  }

  if (orbMenuPendingShowTimer) {
    clearTimeout(orbMenuPendingShowTimer)
    orbMenuPendingShowTimer = null
  }
  const prefs = configStore.getFloatingOrbPrefs()
  const ob = win.getBounds()
  const display = getOrbDisplayForBounds(ob)
  const menuSize = resolveRememberedOrbMenuWindowSize(display.workArea)
  const pos = placeOrbMenuBesideOrb(ob, menuSize, display.workArea, prefs.size)
  const curB = menuWin.getBounds()
  if (
    Math.abs(curB.x - pos.x) > 1 ||
    Math.abs(curB.y - pos.y) > 1 ||
    Math.abs(curB.width - menuSize.width) > 2 ||
    Math.abs(curB.height - menuSize.height) > 2
  ) {
    setBoundsAllowingResize(menuWin, { x: pos.x, y: pos.y, width: menuSize.width, height: menuSize.height })
  }
  orbMenuOpen = true
  orbMenuPendingShow = false
  orbMenuDismissedByOrbFocus = false
  orbMenuDismissedByOrbAt = 0
  orbMenuOpenedAt = Date.now()
  notifyOrbWindowStatus()
  if (!menuWin.isAlwaysOnTop()) {
    menuWin.setAlwaysOnTop(true, 'pop-up-menu')
  }
  if (process.platform === 'win32' && menuWin.isMinimized()) {
    menuWin.restore()
  }
  const nextKey = getOrbMenuDataKey()
  if (nextKey !== lastOrbMenuDataKey) {
    lastOrbMenuDataKey = nextKey
    menuWin.webContents.send('orb:menu-data', getOrbMenuDataSnapshot())
  } else {
    menuWin.webContents.send('orb:menu-reset')
  }
  cancelExternalAppSwitchCheck()
  restoreWindowOpacityForReveal(menuWin)
  menuWin.show()
  if (plan.stealAppFocus && process.platform === 'darwin') {
    app.focus({ steal: true })
  }
  if (!menuWin.isFocused()) {
    // On both macOS (ElectronNSPanel makeKeyAndOrderFront:) and Windows (DWM activation),
    // show() already focuses the panel in one pass; only invoke focus() if not yet active.
    menuWin.focus()
  }
}

function ensureOrbMenuWindow(): BrowserWindow | null {
  if (orbMenuWindow && !orbMenuWindow.isDestroyed()) return orbMenuWindow
  const orbWin = orbWindow
  const isMac = process.platform === 'darwin'
  const prefs = configStore.getFloatingOrbPrefs()
  const ob = orbWin && !orbWin.isDestroyed() ? orbWin.getBounds() : { x: 0, y: 0, width: 64, height: 64 }
  const display = getOrbDisplayForBounds(ob)
  const menuSize = resolveRememberedOrbMenuWindowSize(display.workArea)
  const pos = placeOrbMenuBesideOrb(ob, menuSize, display.workArea, prefs.size)

  orbMenuReady = false
  const menuWin = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: menuSize.width,
    height: menuSize.height,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    // Dragging is handled via main-process setBounds; keeping movable:false on macOS stops AppKit from
    // treating clicks in the top 28px of this frameless panel as a titlebar drag that activates NSApp.
    movable: !isMac,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: true,
    acceptFirstMouse: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'MarkVault 快捷工作台',
    backgroundColor: '#00000000',
    ...(isMac
      ? { type: 'panel' as const }
      : process.platform === 'win32'
        ? { thickFrame: false }
        : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  })

  if (!isMac) {
    menuWin.setMenu(null)
  }
  menuWin.on('page-title-updated', (e) => e.preventDefault())
  if (isMac) {
    menuWin.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
  }
  menuWin.setAlwaysOnTop(true, 'pop-up-menu')

  orbMenuWindow = menuWin
  let readyFallbackTimer: ReturnType<typeof setTimeout> | null = null
  const markOrbMenuReady = () => {
    if (readyFallbackTimer) {
      clearTimeout(readyFallbackTimer)
      readyFallbackTimer = null
    }
    if (orbMenuReady || orbMenuWindow !== menuWin || menuWin.isDestroyed()) return
    orbMenuReady = true
    lastOrbMenuDataKey = getOrbMenuDataKey()
    if (!menuWin.webContents.isDestroyed()) {
      menuWin.webContents.send('orb:menu-data', getOrbMenuDataSnapshot())
    }
    if (orbMenuPendingShow) {
      revealOrbMenuWindow()
    }
  }
  menuWin.webContents.on('will-navigate', (event) => event.preventDefault())
  menuWin.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  menuWin.webContents.on('will-redirect', (event) => event.preventDefault())
  menuWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  menuWin.webContents.on('render-process-gone', () => {
    if (orbMenuWindow === menuWin) closeOrbMenuWindow({ destroy: true })
  })
  menuWin.on('focus', () => {
    cancelExternalAppSwitchCheck()
  })
  menuWin.on('blur', () => {
    scheduleExternalAppSwitchCheck()
    if (
      !orbMenuOpen ||
      orbMenuWindow !== menuWin ||
      !menuWin.isVisible() ||
      orbMenuResizing ||
      orbMenuDragging ||
      orbMenuPickingApp
    ) {
      return
    }
    const blurGraceMs = process.platform === 'darwin' ? 120 : 320
    if (Date.now() - orbMenuOpenedAt < blurGraceMs) return
    const focusedNow = BrowserWindow.getFocusedWindow()
    if (focusedNow === menuWin || menuWin.isFocused()) return
    const cursorOnOrb = isCursorOnOrbWindow()
    orbMenuClosedByBlurOnOrbAt = cursorOnOrb ? Date.now() : 0
    // Only Windows has a focusable orbWindow that blurs orbMenuWindow before delivering its click;
    // macOS orbWindow is focusable: false, so setting orbMenuDismissedByOrbFocus on blur would
    // spuriously swallow a genuine follow-up click within 220ms.
    if (process.platform === 'win32' && ((orbWindow && focusedNow === orbWindow) || cursorOnOrb)) {
      orbMenuDismissedByOrbFocus = true
      orbMenuDismissedByOrbAt = Date.now()
    }
    closeOrbMenuWindow({ fromBlur: true })
  })
  menuWin.once('ready-to-show', markOrbMenuReady)
  // On Windows, hidden transparent layered HWNDs frequently suppress `ready-to-show` until shown.
  menuWin.webContents.once('did-finish-load', () => {
    if (orbMenuReady || orbMenuWindow !== menuWin || menuWin.isDestroyed()) return
    if (readyFallbackTimer) clearTimeout(readyFallbackTimer)
    readyFallbackTimer = setTimeout(markOrbMenuReady, 30)
  })
  menuWin.on('closed', () => {
    if (readyFallbackTimer) {
      clearTimeout(readyFallbackTimer)
      readyFallbackTimer = null
    }
    if (orbMenuPendingShowTimer) {
      clearTimeout(orbMenuPendingShowTimer)
      orbMenuPendingShowTimer = null
    }
    if (orbMenuWindow === menuWin) {
      orbMenuWindow = null
      orbMenuReady = false
      lastOrbMenuDataKey = ''
      orbMenuPendingShow = false
      orbMenuOpen = false
      orbMenuOpenedFromBackground = false
      orbMenuReturnWindow = null
      notifyOrbWindowStatus()
      scheduleOrbTuck(600)
    }
  })

  const entry = new URL(rendererEntryUrl.split('#', 1)[0])
  const parameters = new URLSearchParams({ theme: configStore.getAppConfig().theme })
  entry.hash = `orb-menu?${parameters}`
  void menuWin.loadURL(entry.href).catch((error) => {
    if (menuWin.isDestroyed()) return
    console.error('[MarkVault orb-menu load]', error)
    closeOrbMenuWindow({ destroy: true })
  })
  return menuWin
}

function toggleOrbPluginMenu(): void {
  const win = orbWindow
  if (!win || win.isDestroyed()) return
  const now = Date.now()
  if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
    // Ignore Win32 hardware/compatibility double-fire immediately after reveal so one click never opens/toggles twice.
    if (process.platform === 'win32' && now - orbMenuOpenedAt < 180) {
      return
    }
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    closeOrbMenuWindow()
    return
  }
  if (orbMenuPendingShow) {
    return
  }
  const orbClickBlurGuardMs =
    process.platform === 'win32' ? (win.isFocused() ? 1500 : 650) : 220
  if (
    orbMenuDismissedByOrbFocus &&
    now - orbMenuDismissedByOrbAt < orbClickBlurGuardMs
  ) {
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    orbMenuClosedByBlurAt = 0
    orbMenuClosedByBlurOnOrbAt = 0
    blurOrbWindowIfFocusedWin32()
    return
  }
  // Never re-open on pointerup right after mousedown on/over orbWindow already dismissed the menu via blur.
  const blurOnOrbGuardMs = process.platform === 'win32' ? 450 : 320
  if (
    ((orbMenuClosedByBlurOnOrbAt > 0 && now - orbMenuClosedByBlurOnOrbAt < blurOnOrbGuardMs) ||
      (process.platform === 'win32' &&
        orbMenuClosedByBlurAt > 0 &&
        now - orbMenuClosedByBlurAt < 450)) &&
    isCursorOnOrbWindow()
  ) {
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    orbMenuClosedByBlurAt = 0
    orbMenuClosedByBlurOnOrbAt = 0
    blurOrbWindowIfFocusedWin32()
    return
  }
  orbMenuDismissedByOrbFocus = false
  orbMenuDismissedByOrbAt = 0
  orbMenuClosedByBlurAt = 0
  orbMenuClosedByBlurOnOrbAt = 0
  const rawFocused = BrowserWindow.getFocusedWindow()
  const focusedBeforeOpen =
    rawFocused &&
    !rawFocused.isDestroyed() &&
    rawFocused !== orbMenuWindow &&
    rawFocused !== orbWindow
      ? rawFocused
      : rawFocused === orbWindow &&
          orbFocusPredecessor &&
          !orbFocusPredecessor.isDestroyed() &&
          Date.now() - orbFocusPredecessorAt < 600
        ? orbFocusPredecessor
        : null
  const fromMainOrWorkspaceWindow =
    focusedBeforeOpen === mainWindow ||
    (focusedBeforeOpen === widgetWindow && !widgetOpenedFromBackground) ||
    Array.from(standalonePluginWindows.values()).some(
      (entry) => entry.win === focusedBeforeOpen && !entry.openedFromBackground
    )
  orbMenuOpenedFromBackground = !fromMainOrWorkspaceWindow && !isMainWorkspaceForeground()
  orbMenuReturnWindow = focusedBeforeOpen
  untuckOrbNow(true)
  const menuWin = ensureOrbMenuWindow()
  if (!menuWin || menuWin.isDestroyed()) return
  if (orbMenuReady) {
    revealOrbMenuWindow()
  } else if (!menuWin.webContents.isLoading()) {
    orbMenuReady = true
    revealOrbMenuWindow()
  } else {
    orbMenuPendingShow = true
    if (orbMenuPendingShowTimer) clearTimeout(orbMenuPendingShowTimer)
    orbMenuPendingShowTimer = setTimeout(() => {
      orbMenuPendingShowTimer = null
      if (!orbMenuPendingShow || !orbMenuWindow || orbMenuWindow.isDestroyed()) return
      orbMenuReady = true
      revealOrbMenuWindow()
    }, 450)
  }
}

function showOrbContextMenu(): void {
  const win = orbWindow
  if (!win || win.isDestroyed()) return
  orbMenuDismissedByOrbFocus = false
  orbMenuDismissedByOrbAt = 0
  closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
  untuckOrbNow(true)
  orbContextMenuOpen = true
  const prefs = configStore.getFloatingOrbPrefs()
  const focus = getFocusTimerState()
  const widgetOpen = widgetRequestedVisible && Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible())
  const focusActive = focus.running || (focus.remainingSeconds > 0 && focus.remainingSeconds < focus.presetMinutes * 60)

  const menu = Menu.buildFromTemplate([
    {
      label: '打开笔记软件（MarkVault）',
      click: () => ensureMainWindow(true)
    },
    {
      label: widgetOpen && !widgetCompact ? '收起桌面小工具' : '展开桌面小工具',
      click: () => toggleDesktopWidgetBesideOrb()
    },
    {
      label: '快速新建待办',
      click: () => openWidgetAndQuickAdd()
    },
    {
      label: '立即截图',
      click: () => void screenshotService?.startInteractiveCapture({ restoreMainAfter: false })
    },
    {
      label: focus.running ? '暂停专注计时' : focusActive ? '继续专注计时' : '开始 25 分钟专注',
      click: () => {
        if (focus.running) {
          pauseFocusTimer()
        } else if (focusActive) {
          startFocusTimer({ kind: focus.kind, presetMinutes: focus.presetMinutes, label: focus.label })
        } else {
          startFocusTimer({ kind: 'focus', presetMinutes: 25, label: '专注' })
        }
      }
    },
    { type: 'separator' },
    {
      label: '悬浮球大小',
      submenu: ORB_SIZE_PRESETS.map((preset) => ({
        label: preset.label,
        type: 'radio' as const,
        checked: Math.abs(prefs.size - preset.size) <= 2,
        click: () => {
          applyOrbSizeLive(preset.size)
        }
      }))
    },
    {
      label: '悬浮球透明度',
      submenu: ORB_OPACITY_PRESETS.map((preset) => ({
        label: preset.label,
        type: 'radio' as const,
        checked: Math.abs(clampOrbOpacity(prefs.opacity) - preset.opacity) < 0.05,
        click: () => {
          applyOrbOpacityLive(preset.opacity)
        }
      }))
    },
    {
      label: '贴边自动隐藏',
      type: 'checkbox',
      checked: prefs.autoDockEdge,
      click: (item) => {
        const next = configStore.updateFloatingOrbPrefs({ autoDockEdge: item.checked })
        if (!next.autoDockEdge) {
          untuckOrbNow()
        } else if (next.dockEdge !== 'none') {
          scheduleOrbTuck(600)
        }
        broadcastOrbStatus()
      }
    },
    { type: 'separator' },
    {
      label: '隐藏悬浮球',
      click: () => closeFloatingOrbWindow(true)
    }
  ])
  menu.popup({
    window: win,
    callback: () => {
      orbContextMenuOpen = false
      blurOrbWindowIfFocusedWin32()
      scheduleOrbTuck(600)
    }
  })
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
      if (trayClickTimer) {
        clearTimeout(trayClickTimer)
        trayClickTimer = null
      }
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

function dismissQueuedReminderAlerts(reminderId?: string): void {
  const before = floatingAlertQueue.length
  floatingAlertQueue = reminderId
    ? floatingAlertQueue.filter((a) => a.reminderId !== reminderId)
    : floatingAlertQueue.filter((a) => a.kind !== 'reminder')
  if (floatingAlertQueue.length !== before) {
    if (floatingAlertQueue.length === 0) {
      closeFloatingAlertWindow()
    } else if (alertWindow && !alertWindow.isDestroyed()) {
      alertWindow.webContents.send('alerts:changed', floatingAlertQueue)
    }
  }
}

function getGuardedWebhookFetch() {
  const guarded = networkGuard.wrapFetch('webhook', (input, init) =>
    net.fetch(typeof input === 'string' ? input : input.toString(), init)
  )
  return (input: string | URL, init?: RequestInit): Promise<Response> =>
    guarded(input, init ? { ...init, redirect: 'error' } : { redirect: 'error' })
}

function forwardRemindersToWebhooks(items: Array<{ title: string; body: string; timeLabel: string }>): void {
  const targets = configStore.getReminderWebhookTargets()
  if (targets.length === 0 || items.length === 0) return
  const fetchImpl = getGuardedWebhookFetch()
  for (const item of items) {
    const message: WebhookPushMessage = {
      kind: 'reminder',
      title: item.title,
      markdown: item.body,
      timeLabel: item.timeLabel
    }
    void dispatchWebhookBroadcast(targets, message, { fetchImpl }).catch(() => {
      // Never disrupt OS / floating notifications if an external webhook fails.
    })
  }
}

function fireDueReminderNotifications(items: ReminderItem[]): void {
  const prefs = configStore.getNotificationPreferences()
  const currentVaultPath = activeDb?.paths.root ?? null
  const webhookQueue: Array<{ title: string; body: string; timeLabel: string }> = []
  for (const item of items) {
    const persisted = activeDb && !activeDb.isClosed() ? activeDb.getReminder(item.id) : null
    const timeLabel = item.remindAt ? formatReminderClock(item.remindAt) : formatTimeNowHm()
    const body =
      item.mode === 'interval'
        ? item.detail || '本次完成后，后续提醒继续。'
        : item.detail || '定时提醒已到期'
    webhookQueue.push({ title: item.title, body, timeLabel })
    deliverNotification(
      {
        id: `rem-${item.id}-${item.remindAt ?? Date.now()}`,
        kind: 'reminder',
        title: item.title,
        body,
        timeLabel,
        reminderId: item.id,
        noteId: item.noteId,
        reminderMode: item.mode,
        occurrenceAt: item.lastFiredOccurrence ?? item.remindAt,
        scheduleVersion: item.scheduleVersion,
        vaultPath: currentVaultPath,
        defaultSnoozeMinutes: prefs.defaultSnoozeMinutes ?? 5,
        nextRemindAt: persisted?.remindAt ?? null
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
  forwardRemindersToWebhooks(webhookQueue)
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
  if (captureEntry) {
    screenshotService?.syncCaptureShortcut(captureEntry.accelerator, captureEntry.enabled && captureEntry.registered)
  }

  buildAppMenu()
  refreshTrayMenu()
}

function triggerGlobalShortcutAction(id: GlobalShortcutId): void {
  if (id === 'screenshotCapture') {
    void screenshotService?.triggerGlobalCapture()
  } else if (id === 'toggleWidget') {
    toggleWidgetWindow()
  } else if (id === 'quickSearch') {
    sendMenuActionToMainWindow('global:quick-search')
  } else if (id === 'newNote') {
    sendMenuActionToMainWindow('global:new-note')
  } else if (id === 'openJsonTool') {
    toggleStandalonePluginWindow('builtin.json-workbench')
  } else if (id === 'openSqlTool') {
    toggleStandalonePluginWindow('builtin.sql-escape')
  } else if (id === 'openDevToolbox') {
    toggleStandalonePluginWindow('builtin.dev-toolbox')
  } else if (id === 'openClipboardHistory') {
    toggleStandalonePluginWindow('builtin.clipboard-history')
  } else if (isPluginShortcutId(id)) {
    const pluginId = id.slice('plugin:'.length)
    if (id.startsWith('plugin:sysapp.')) {
      const appId = id.slice('plugin:sysapp.'.length)
      const target = configStore.getOrbExternalApps().find((item) => item.id === appId)
      if (target) void launchSystemApp(target.path)
      return
    }
    if (id.startsWith('plugin:layout.')) {
      const key = id.slice('plugin:layout.'.length)
      if (Object.hasOwn(layoutLabels, key)) void applyForegroundLayout(key as LayoutKey)
      return
    }
    if (pluginId===rulerId && pluginStore.isPluginEnabled(rulerId)) {
      void getOrCreateRuler().toggle().then(opened=>{if(!opened)toggleStandalonePluginWindow(pluginId)})
      return
    }
    if (pluginStore.isPluginEnabled(pluginId)) toggleStandalonePluginWindow(pluginId)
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

function saveWidgetBounds(patch: Partial<Omit<WidgetState, 'open'>>): void {
  const saved = configStore.getWidgetBounds()
  if (Object.entries(patch).some(([key, value]) => saved[key as keyof typeof saved] !== value)) {
    configStore.updateWidgetBounds(patch)
  }
}

function isTransientTrayWidget(): boolean {
  if (!widgetAnchoredToTray || widgetCompact) return false
  const { alwaysOnTop, autoHide } = configStore.getWidgetBounds()
  return !alwaysOnTop && autoHide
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

function applyWidgetWindowPolicy(win: BrowserWindow): boolean {
  const pinned = configStore.getWidgetBounds().alwaysOnTop
  if (process.platform === 'darwin') {
    const keepTop = pinned || widgetAnchoredToTray
    win.setAlwaysOnTop(keepTop, keepTop ? 'pop-up-menu' : 'normal')
    win.setVisibleOnAllWorkspaces(keepTop, {
      visibleOnFullScreen: keepTop,
      skipTransformProcessType: true
    })
    return keepTop
  }
  win.setAlwaysOnTop(pinned)
  return pinned
}

function releaseWidgetTemporarySpacePlacement(win: BrowserWindow): void {
  if (process.platform !== 'darwin' || win.isDestroyed()) return
  const keepTop = Boolean(configStore.getWidgetBounds().alwaysOnTop || widgetAnchoredToTray)
  if (keepTop || !win.isAlwaysOnTop()) return
  win.setAlwaysOnTop(false)
  win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
}

function revealWidgetWindowIfReady(): void {
  const win = widgetWindow
  if (!widgetRequestedVisible || !win || win.isDestroyed()) return
  if (!widgetContentPainted) return
  widgetRevealed = true
  widgetBuriedBehindExternalApp = false
  cancelPendingExternalActivateMac()
  beginWidgetTransitionGuard()

  const focusedBeforeOrbClose = BrowserWindow.getFocusedWindow()
  const fromRecentOrbHandoff =
    Date.now() - orbMenuHandoffAt < 1_500 && orbMenuHandoffHadForegroundMarkVaultWindow
  const effectiveFocused =
    focusedBeforeOrbClose && focusedBeforeOrbClose !== orbWindow ? focusedBeforeOrbClose : null
  if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
    closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
  }

  const plan = decideIndependentRevealAction({
    platform: process.platform,
    domain: 'widget',
    openedFromBackground: widgetOpenedFromBackground,
    appHidden: Boolean(process.platform === 'darwin' && app.isHidden()),
    externalAppForeground: !effectiveFocused && !fromRecentOrbHandoff,
    focusedWindowFullscreen: Boolean(
      effectiveFocused && !effectiveFocused.isDestroyed() && effectiveFocused.isFullScreen()
    ),
    mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
    mainWindowBuriedBehindExternalApp
  })

  if (plan.hideUnfocusedMainWindow) {
    hideMainWindowForIsolation()
  }
  if (plan.tuckOtherUnpinnedPlugins !== 'none') {
    isolateOtherUnpinnedPlugins(plan.tuckOtherUnpinnedPlugins, win)
  }
  if (plan.showHiddenApp && process.platform === 'darwin' && app.isHidden()) {
    showHiddenAppIsolatedMac(win, {
      hideUnfocusedMainWindow: plan.hideUnfocusedMainWindow,
      isolatePluginsMode: plan.tuckOtherUnpinnedPlugins,
      parkBuriedUnpinnedWidget: false
    })
  }

  const keepTop = applyWidgetWindowPolicy(win)
  if (plan.needsSpacePlacement && !keepTop && !win.isAlwaysOnTop()) {
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
    win.setAlwaysOnTop(true, 'floating')
  }

  restoreWindowOpacityForReveal(win)
  if (process.platform === 'win32') {
    focusWindowReliablyWin32(win, () => Boolean(configStore.getWidgetBounds().alwaysOnTop))
  } else {
    if (win.isMinimized()) {
      win.restore()
    }
    win.show()
    if (plan.stealAppFocus && process.platform === 'darwin') {
      app.focus({ steal: true })
    }
    win.moveTop()
    win.focus()
  }
}

function beginWidgetTransitionGuard(): void {
  widgetTransitioning = true
  if (widgetTransitionTimer) clearTimeout(widgetTransitionTimer)
  widgetTransitionTimer = setTimeout(() => {
    widgetTransitionTimer = null
    widgetTransitioning = false
    if (widgetBlurPending) {
      widgetBlurPending = false
      if (widgetRequestedVisible && widgetWindow?.isVisible() && !widgetWindow.isFocused() && isTransientTrayWidget()) {
        closeWidgetWindow({ triggeredByBlur: true })
      }
    }
  }, 360)
}

interface OpenWidgetOptions {
  anchorToTrayBounds?: Electron.Rectangle | null
  forceCompact?: boolean
  fromWorkspace?: boolean
  openedFromBackground?: boolean
}

function openWidgetWindow(options: OpenWidgetOptions = {}): WidgetState {
  const openedFromBackground =
    options.openedFromBackground ?? (!options.fromWorkspace && !isMainWorkspaceForeground())
  widgetRequestedVisible = true
  widgetOpenedFromBackground = openedFromBackground
  widgetBuriedBehindExternalApp = false
  beginWidgetTransitionGuard()

  if (openedFromBackground && process.platform === 'darwin') {
    const tapFrontPid = macEventTapBridge?.consumeLastTriggeredFrontPid(process.pid) ?? null
    if (tapFrontPid) {
      lastExternalPidMac = tapFrontPid
    } else if (!BrowserWindow.getFocusedWindow()) {
      captureFrontmostExternalPidMacSync()
    }
  }

  if (widgetIdleTimer) { clearTimeout(widgetIdleTimer); widgetIdleTimer = null }
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.setBackgroundThrottling(false)
    if (options.forceCompact !== undefined && options.forceCompact !== widgetCompact) {
      return setWidgetCompact(options.forceCompact, options.anchorToTrayBounds, {
        relocateToCursorDisplay: openedFromBackground && !options.anchorToTrayBounds
      })
    }
    if (options.anchorToTrayBounds) {
      const b = widgetWindow.getBounds()
      const pos = computeTrayAnchorPosition(options.anchorToTrayBounds, b.width, b.height)
      widgetAnchoredToTray = true
      widgetWindow.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, true)
      saveWidgetBounds({ x: pos.x, y: pos.y, anchoredToTray: true })
    } else if (openedFromBackground) {
      const cursor = getCursorScreenPointSafe()
      if (cursor) {
        const cursorDisplay = screen.getDisplayNearestPoint(cursor)
        const b = widgetWindow.getBounds()
        const widgetDisplay = screen.getDisplayNearestPoint({
          x: Math.round(b.x + b.width / 2),
          y: Math.round(b.y + b.height / 2)
        })
        if (cursorDisplay.id !== widgetDisplay.id) {
          const wa = cursorDisplay.workArea
          const clamped = clampRectIntoDisplay(
            Math.round(wa.x + wa.width - b.width - 20),
            Math.round(wa.y + 16),
            b.width,
            b.height,
            cursorDisplay
          )
          widgetAnchoredToTray = false
          widgetWindow.setBounds({ x: clamped.x, y: clamped.y, width: b.width, height: b.height }, false)
          saveWidgetBounds({ x: clamped.x, y: clamped.y, anchoredToTray: false })
        }
      }
    }
    revealWidgetWindowIfReady()
    return broadcastWidgetState()
  }

  const isMac = process.platform === 'darwin'
  const isWindows = process.platform === 'win32'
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
  let pos = trayBounds
    ? computeTrayAnchorPosition(trayBounds, width, height)
    : clampWidgetPosition(saved.x, saved.y, width, height)
  if (!trayBounds && openedFromBackground) {
    const cursor = getCursorScreenPointSafe()
    if (cursor) {
      const cursorDisplay = screen.getDisplayNearestPoint(cursor)
      const savedDisplay = screen.getDisplayNearestPoint({
        x: Math.round(pos.x + width / 2),
        y: Math.round(pos.y + height / 2)
      })
      if (cursorDisplay.id !== savedDisplay.id) {
        const wa = cursorDisplay.workArea
        pos = clampRectIntoDisplay(
          Math.round(wa.x + wa.width - width - 20),
          Math.round(wa.y + 16),
          width,
          height,
          cursorDisplay
        )
      }
    }
  }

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
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: true,
    alwaysOnTop: saved.alwaysOnTop,
    acceptFirstMouse: true,
    title: 'MarkVault 桌面小工具',
    backgroundColor: isWindows ? workspaceBackgroundColor() : '#00000000',
    transparent: !isMac && !isWindows,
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
      spellcheck: false,
      backgroundThrottling: false
    }
  })

  if (!isMac) {
    widgetWindow.setMenu(null)
  }
  const win = widgetWindow
  win.on('page-title-updated', (e) => e.preventDefault())

  const persistBoundsDebounced = (fromUserMove: boolean) => {
    if (widgetTransitioning) return
    if (fromUserMove && widgetAnchoredToTray) {
      widgetAnchoredToTray = false
      applyWidgetWindowPolicy(win)
    }
    if (widgetSaveBoundsTimer) clearTimeout(widgetSaveBoundsTimer)
    widgetSaveBoundsTimer = setTimeout(() => {
      widgetSaveBoundsTimer = null
      if (!widgetWindow || widgetWindow.isDestroyed() || widgetTransitioning) return
      const b = widgetWindow.getBounds()
      if (widgetCompact) {
        // Never overwrite saved expanded width/height while in mini capsule mode
        saveWidgetBounds({ x: b.x, y: b.y, anchoredToTray: widgetAnchoredToTray })
      } else {
        saveWidgetBounds({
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

  widgetContentPainted = false
  widgetRevealed = false

  widgetWindow.on('moved', () => persistBoundsDebounced(true))
  widgetWindow.on('resized', () => persistBoundsDebounced(false))
  widgetWindow.on('focus', () => {
    cancelExternalAppSwitchCheck()
    widgetBlurPending = false
    widgetBuriedBehindExternalApp = false
    if (process.platform === 'darwin' && widgetOpenedFromBackground) {
      hideMainWindowForIsolation()
    }
  })
  widgetWindow.on('blur', () => {
    scheduleExternalAppSwitchCheck()
    if (process.platform === 'darwin') {
      setImmediate(() => {
        if (!win.isDestroyed() && !win.isFocused()) {
          releaseWidgetTemporarySpacePlacement(win)
        }
      })
    }
    if (!widgetRequestedVisible || !isTransientTrayWidget()) return
    if (widgetTransitioning) widgetBlurPending = true
    else closeWidgetWindow({ triggeredByBlur: true })
  })
  widgetWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    closeWidgetWindow()
  })
  widgetWindow.on('closed', () => {
    widgetRequestedVisible = false
    widgetContentPainted = false
    widgetRevealed = false
    widgetOpenedFromBackground = false
    widgetBuriedBehindExternalApp = false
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
    widgetBlurPending = false
    widgetCompact = false
    widgetWindow = null
    broadcastWidgetState()
  })

  widgetWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  attachWidgetWindowInputShortcuts(widgetWindow)
  widgetWindow.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  widgetWindow.webContents.on('will-redirect', (event) => event.preventDefault())
  widgetWindow.webContents.on('render-process-gone', () => {
    if (!win.isDestroyed()) win.destroy()
  })
  widgetWindow.webContents.setWindowOpenHandler(({ url }) => {
    const scheme = URL.parse(url)?.protocol
    if (scheme === 'https:' || scheme === 'http:' || scheme === 'mailto:') {
      void shell.openExternal(url).catch(() => undefined)
    }
    return { action: 'deny' }
  })

  const entry = new URL(rendererEntryUrl.split('#', 1)[0])
  const parameters = new URLSearchParams({ theme: configStore.getAppConfig().theme, compact: String(startCompact) })
  entry.hash = `widget?${parameters}`
  void win.loadURL(entry.href).catch((error) => {
    if (win.isDestroyed()) return
    console.error('[MarkVault widget load]', error)
    win.destroy()
  })
  return broadcastWidgetState()
}

function parkWidgetWindow(win: BrowserWindow): void {
  beginWidgetTransitionGuard()
  widgetBlurPending = false
  if (widgetSaveBoundsTimer) {
    clearTimeout(widgetSaveBoundsTimer)
    widgetSaveBoundsTimer = null
  }
  const { x, y, width, height } = win.getBounds()
  saveWidgetBounds({
    x,
    y,
    ...(!widgetCompact && { width, height }),
    compact: false,
    anchoredToTray: widgetAnchoredToTray
  })
  widgetRequestedVisible = false
  widgetRevealed = false
  widgetBuriedBehindExternalApp = false
  endShortcutRecording(win.webContents)
  win.webContents.setBackgroundThrottling(true)
  suppressWindowOpacityForIsolation(win)
  win.hide()
  releaseWidgetTemporarySpacePlacement(win)
  if (widgetIdleTimer) {
    clearTimeout(widgetIdleTimer)
  }
  const policy = configStore.getMemoryPolicy()
  const retainMs = policy === 'eco' ? 15_000 : policy === 'performance' ? WIDGET_RETAIN_AFTER_HIDE_MS : 45_000
  widgetIdleTimer = setTimeout(() => {
    widgetIdleTimer = null
    if (widgetWindow === win && !widgetRequestedVisible && !win.isDestroyed()) {
      win.destroy()
    }
  }, retainMs)
}

function closeWidgetWindow(options?: { triggeredByBlur?: boolean }): WidgetState {
  const win = widgetWindow
  if (widgetRequestedVisible && win && !win.isDestroyed()) {
    const focusedOther = BrowserWindow.getFocusedWindow()
    const anotherAppWindowFocused = Boolean(
      focusedOther &&
        !focusedOther.isDestroyed() &&
        focusedOther !== win &&
        focusedOther !== orbWindow
    )
    const plan = decideAuxWindowCloseAction({
      platform: process.platform,
      isQuitting,
      openedFromBackground: widgetOpenedFromBackground,
      anotherAppWindowFocused,
      triggeredByBlur: Boolean(options?.triggeredByBlur),
      mainWindowVisible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
      mainWindowMinimized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()),
      mainWindowFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
      hasOtherVisibleNonBuriedOverlay: hasVisibleNonBuriedAuxOverlay(win),
      hasOtherVisibleStandalonePlugin: hasOtherVisibleStandalonePlugin(win),
      hasOtherVisibleNonBuriedSiblingPlugin: hasVisibleNonBuriedStandalonePlugin(win),
      selfFocused: win.isFocused()
    })

    beginWidgetTransitionGuard()
    if (plan.tuckBuriedUnpinnedPlugins) {
      const tuckAllUnpinned = plan.hideAppBeforeWindowHide
      if (process.platform === 'darwin') {
        isolateOtherUnpinnedPlugins(tuckAllUnpinned ? 'all' : 'buried', win)
      } else {
        tuckUnpinnedStandalonePlugins(!tuckAllUnpinned, win, true)
      }
    }
    if (plan.hideMainWindowFirst) {
      hideMainWindowForIsolation()
    }
    if (plan.focusMainWindowFirst && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
      mainWindow.focus()
    }
    if (plan.hideAppBeforeWindowHide) {
      beginStandalonePluginTransitionGuard()
      // Park & order out the widget BEFORE app.hide() (mainWindow & sibling plugins are already
      // isolated above), so AppKit never saves this closed widget into _hiddenWindows.
      parkWidgetWindow(win)
      app.hide()
    } else {
      if (plan.blurWindowBeforeHide) {
        win.blur()
      }
      parkWidgetWindow(win)
    }
    if (plan.reactivateExternalApp && process.platform === 'darwin' && lastExternalPidMac) {
      void activatePidMac(lastExternalPidMac)
    }
  }
  return broadcastWidgetState()
}

function hideWidgetForCapture(): { wasVisible: boolean; shouldRestore: boolean } {
  if (!widgetWindow || widgetWindow.isDestroyed() || !widgetWindow.isVisible()) {
    return { wasVisible: false, shouldRestore: false }
  }
  if (isTransientTrayWidget()) {
    // Transient tray popover: dismiss cleanly without triggering app.hide() so capture panel opens smoothly
    parkWidgetWindow(widgetWindow)
    broadcastWidgetState()
    return { wasVisible: true, shouldRestore: false }
  }
  // Pinned / floating desktop widget or mini-bar: hide during capture and restore unobtrusively afterwards
  beginWidgetTransitionGuard()
  widgetWindow.hide()
  return { wasVisible: true, shouldRestore: true }
}

function restoreWidgetAfterCapture(): void {
  if (!widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed() || widgetWindow.isVisible()) return
  beginWidgetTransitionGuard()
  const keepTop = applyWidgetWindowPolicy(widgetWindow)
  widgetWindow.showInactive()
  if (keepTop) {
    widgetWindow.moveTop()
  }
}

function toggleWidgetWindow(options?: { fromWorkspace?: boolean }): WidgetState {
  const outsideNoteApp =
    widgetOpenedFromBackground || (!options?.fromWorkspace && !isMainWorkspaceForeground())
  if (widgetRequestedVisible && widgetWindow && !widgetWindow.isDestroyed()) {
    const alwaysOnTop = Boolean(configStore.getWidgetBounds().alwaysOnTop)
    const effectivePinned =
      process.platform === 'darwin' ? Boolean(alwaysOnTop || widgetAnchoredToTray) : alwaysOnTop
    const decision = decideRepeatShortcutWindowAction({
      visible: widgetWindow.isVisible(),
      minimized: widgetWindow.isMinimized(),
      focused: widgetWindow.isFocused(),
      pinned: effectivePinned,
      outsideNoteApp,
      compact: widgetCompact,
      cursor: getCursorScreenPointSafe(),
      bounds: widgetWindow.getBounds()
    })
    if (decision === 'hide') {
      return closeWidgetWindow()
    }
    if (decision === 'expand') {
      return openWidgetWindow({ forceCompact: false, fromWorkspace: options?.fromWorkspace })
    }
    return openWidgetWindow({ forceCompact: false, fromWorkspace: options?.fromWorkspace })
  }
  return openWidgetWindow({ forceCompact: false, fromWorkspace: options?.fromWorkspace })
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
  const alwaysOnTop = Boolean(configStore.getWidgetBounds().alwaysOnTop)
  const effectivePinned =
    process.platform === 'darwin' ? Boolean(alwaysOnTop || widgetAnchoredToTray) : alwaysOnTop
  if (widgetWindow.isVisible() && (effectivePinned || widgetWindow.isFocused())) {
    return closeWidgetWindow()
  }
  return openWidgetWindow({ anchorToTrayBounds: effectiveBounds })
}

function setWidgetCompact(
  compact: boolean,
  anchorTrayBounds?: Electron.Rectangle | null,
  options?: { relocateToCursorDisplay?: boolean }
): WidgetState {
  if (!widgetRequestedVisible || !widgetWindow || widgetWindow.isDestroyed()) {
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
  const curDisplay =
    screen.getDisplayNearestPoint({
      x: Math.round(cur.x + cur.width / 2),
      y: Math.round(cur.y + cur.height / 2)
    }) || screen.getPrimaryDisplay()
  const cursorForRelocate =
    !anchorTrayBounds && options?.relocateToCursorDisplay ? getCursorScreenPointSafe() : null
  const cursorDisplay = cursorForRelocate ? screen.getDisplayNearestPoint(cursorForRelocate) : null

  if (cursorDisplay && cursorDisplay.id !== curDisplay.id) {
    const wa = cursorDisplay.workArea
    widgetAnchoredToTray = false
    targetPos = clampRectIntoDisplay(
      Math.round(wa.x + wa.width - targetW - 20),
      Math.round(wa.y + 16),
      targetW,
      targetH,
      cursorDisplay
    )
  } else {
    const trayBounds =
      anchorTrayBounds ??
      (widgetAnchoredToTray && appTray && !appTray.isDestroyed() ? appTray.getBounds() : null)
    if (trayBounds && trayBounds.width > 0) {
      widgetAnchoredToTray = true
      targetPos = computeTrayAnchorPosition(trayBounds, targetW, targetH)
    } else {
      const wa = curDisplay.workArea
      // Keep right edge pinned when living on right half of screen; left edge when on left half
      const isRightHalf = cur.x + cur.width / 2 > wa.x + wa.width / 2
      const nextX = isRightHalf ? cur.x + cur.width - targetW : cur.x
      targetPos = clampRectIntoDisplay(nextX, cur.y, targetW, targetH, curDisplay)
    }
  }

  beginWidgetTransitionGuard()
  widgetCompact = compact
  // Notify renderer of compact transition BEFORE OS bounds change so layout switches without squishing
  broadcastWidgetState()

  if (compact) {
    // Adjust bounds before locking WS_THICKFRAME/max size so Windows transitions never jump.
    widgetWindow.setResizable(true)
    widgetWindow.setMaximumSize(WIDGET_MAX_WIDTH, WIDGET_MAX_HEIGHT)
    widgetWindow.setMinimumSize(WIDGET_COMPACT_WIDTH, WIDGET_COMPACT_HEIGHT)
    widgetWindow.setBounds(
      { x: targetPos.x, y: targetPos.y, width: WIDGET_COMPACT_WIDTH, height: WIDGET_COMPACT_HEIGHT },
      false
    )
    widgetWindow.setMaximumSize(WIDGET_COMPACT_WIDTH, WIDGET_COMPACT_HEIGHT)
    widgetWindow.setResizable(false)
  } else {
    widgetWindow.setMaximumSize(WIDGET_MAX_WIDTH, WIDGET_MAX_HEIGHT)
    widgetWindow.setMinimumSize(WIDGET_MIN_WIDTH, WIDGET_MIN_HEIGHT)
    widgetWindow.setResizable(true)
    widgetWindow.setBounds(
      { x: targetPos.x, y: targetPos.y, width: targetW, height: targetH },
      false
    )
  }

  saveWidgetBounds({
    ...preservedDims,
    x: targetPos.x,
    y: targetPos.y,
    compact,
    anchoredToTray: widgetAnchoredToTray
  })
  revealWidgetWindowIfReady()
  return broadcastWidgetState()
}

function dockWidgetToTray(): WidgetState {
  const trayBounds = appTray && !appTray.isDestroyed() ? appTray.getBounds() : null
  return openWidgetWindow({ anchorToTrayBounds: trayBounds, forceCompact: widgetRequestedVisible ? undefined : false })
}

function setWidgetAlwaysOnTop(pinned: boolean): WidgetState {
  saveWidgetBounds({ alwaysOnTop: pinned })
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    applyWidgetWindowPolicy(widgetWindow)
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
  const currentTarget = pluginWriteback.getActiveTarget()
  if (currentTarget && activeDb && !activeDb.isClosed()) {
    const dbNote = activeDb.getNote(currentTarget.noteId)
    if (dbNote && !dbNote.isDeleted) {
      pluginWriteback.setActiveTarget(
        {
          ...currentTarget,
          noteTitle: dbNote.title,
          revision: dbNote.revision,
          isLocked: dbNote.isLocked,
          sessionUnlocked: lockSessionUnlocked
        },
        activeDb.paths.root
      )
    } else {
      pluginWriteback.setActiveTarget(null, activeDb.paths.root)
    }
    broadcastPluginNoteAvailability()
  }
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
  aiRuntime?.abortAllStreamsForNoteLock()
  broadcastLockState()
}

async function closeActiveVaultAsync(): Promise<void> {
  aiRuntime?.onVaultChanged()
  closeAllAiHistoryDbs()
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
  dismissQueuedReminderAlerts()
  pluginWriteback.clearVaultContext()
  if (prevDb) broadcastPluginNoteAvailability()
  refreshSyncNetworkWatcher()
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

function getRecommendedDefaultVaultPath(): string {
  try {
    return resolveRecommendedDefaultVaultPath(app.getPath('documents'))
  } catch {
    return resolveRecommendedDefaultVaultPath(null)
  }
}

function getAutoLaunchSettings(): AutoLaunchSettings {
  const persisted = configStore.getAutoLaunchPrefs()
  const resolved = buildLoginItemSettingsPayload({
    platform: process.platform,
    execPath: process.execPath,
    portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
    openAtLogin: persisted.openAtLogin,
    openAsHidden: persisted.openAsHidden,
    isPackaged: app.isPackaged
  })
  let liveOpenAtLogin = persisted.openAtLogin
  if (resolved.supported) {
    try {
      const loginInfo =
        process.platform === 'win32'
          ? app.getLoginItemSettings({
              path: resolved.executablePath,
              args: resolved.payload.args
            })
          : app.getLoginItemSettings()
      liveOpenAtLogin = Boolean(
        process.platform === 'win32'
          ? loginInfo.openAtLogin || loginInfo.executableWillLaunchAtLogin
          : loginInfo.openAtLogin
      )
    } catch {
      liveOpenAtLogin = persisted.openAtLogin
    }
  }
  return {
    openAtLogin: liveOpenAtLogin,
    openAsHidden: persisted.openAsHidden,
    supported: resolved.supported,
    isPortableWindows: resolved.isPortableWindows,
    executablePath: resolved.executablePath
  }
}

function updateAutoLaunchSettings(patch: AutoLaunchUpdatePatch): AutoLaunchSettings {
  const current = getAutoLaunchSettings()
  const nextOpenAtLogin =
    patch.openAtLogin !== undefined ? Boolean(patch.openAtLogin) : current.openAtLogin
  const nextOpenAsHidden =
    patch.openAsHidden !== undefined ? Boolean(patch.openAsHidden) : current.openAsHidden
  const resolved = buildLoginItemSettingsPayload({
    platform: process.platform,
    execPath: process.execPath,
    portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
    openAtLogin: nextOpenAtLogin,
    openAsHidden: nextOpenAsHidden,
    isPackaged: app.isPackaged
  })

  if (!resolved.supported) {
    throw new Error(
      app.isPackaged
        ? '当前操作系统暂不支持内置开机自启动配置'
        : '开发模式下不支持写入系统开机自启动项，请在打包后的安装包中使用'
    )
  }

  try {
    if (process.platform === 'win32') {
      // Clear any previous entry registered under 'MarkVault' with opposite args before writing the new setting.
      const clearArgsList = !nextOpenAtLogin
        ? [[], [AUTO_LAUNCH_HIDDEN_ARG]]
        : [nextOpenAsHidden ? [] : [AUTO_LAUNCH_HIDDEN_ARG]]
      for (const staleArgs of clearArgsList) {
        app.setLoginItemSettings({
          openAtLogin: false,
          enabled: false,
          name: WINDOWS_AUTO_LAUNCH_REG_NAME,
          path: resolved.executablePath,
          args: staleArgs
        })
      }
      app.setLoginItemSettings(resolved.payload)
    } else {
      app.setLoginItemSettings(resolved.payload)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      process.platform === 'win32'
        ? `设置开机自启动失败（可能被系统或安全软件拦截注册表启动项）：${msg}`
        : `设置开机自启动失败，请检查系统「登录项」权限：${msg}`
    )
  }

  configStore.setAutoLaunchPrefs({
    openAtLogin: nextOpenAtLogin,
    openAsHidden: nextOpenAsHidden
  })
  refreshTrayMenu()
  return getAutoLaunchSettings()
}

async function openVault(vaultPath: string): Promise<{ vaultPath: string }> {
  return runSerializedVaultLifecycle(async () => {
    // Validate target directory and probe write permission BEFORE closing any currently open vault
    const resolved = assertValidVaultTargetPath(vaultPath, {
      platform: process.platform,
      execPath: process.execPath,
      portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR ?? null,
      resourcesPath: process.resourcesPath ?? null
    })
    probeVaultDirectoryWritable(resolved, process.platform)

    await closeActiveVaultAsync()

    const appCfg = configStore.getAppConfig()
    const writeGate = new WriteGate()
    let db: VaultDatabase
    try {
      db = new VaultDatabase(resolved, appCfg.deviceName, { deferStartupBackup: true })
    } catch (err) {
      throw formatVaultAccessError(resolved, err, process.platform)
    }
    activeWriteGate = writeGate
    activeDb = db
    broadcastPluginNoteAvailability()
    configStore.setCurrentVaultPath(resolved)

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
      isOnline: () => isEffectiveOnline()
    })
    activeSync = sync
    if (memoryManager) {
      sync.setWorkerIdleTerminateMs(memoryManager.getPolicyProfile().workerIdleTerminateMs)
    }
    sync.startScheduler()
    refreshSyncNetworkWatcher()

    startupBackupTimer = setTimeout(() => {
      startupBackupTimer = null
      if (activeSync !== sync || activeDb !== db || db.isClosed()) return
      void sync.ensurePeriodicLocalBackup().catch(() => undefined)
    }, 10_000)

    activeReminderScheduler = new ReminderScheduler({
      db,
      onDue: fireDueReminderNotifications,
      isWriteLocked: () => writeGate.isExclusive()
    })
    activeReminderScheduler.start()
    refreshTrayMenu()
    sendToAllWindows('reminders:changed')

    const cfg = configStore.getGitConfig(resolved)
    if (cfg.autoSyncEnabled && cfg.remoteUrl.trim()) {
      startupSyncTimer = setTimeout(() => {
        startupSyncTimer = null
        if (activeSync !== sync || activeDb !== db || db.isClosed() || isQuitting) return
        const latest = configStore.getGitConfig(resolved)
        if (!latest.autoSyncEnabled || !latest.remoteUrl.trim()) return
        const status = sync.getStatus()
        if (status.state === 'pending') void sync.syncNow('startup')
        else if (status.state === 'idle' || status.state === 'synced') sync.notifyWindowFocus()
      }, 20_000)
    }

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
    // Allow Blink a brief settle tick to finish decoding large inlined Base64 images before snapshotting PDF.
    await new Promise<void>((resolve) => setTimeout(resolve, 120))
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

/**
 * Batch-rasterizes pure-SVG strings (e.g. 1:1 flowchart SVGs) into crisp 2x Retina PNG buffers
 * inside a single isolated offscreen Chromium window (used as main-process fallback when export
 * or file-copy is triggered without renderer pre-rendered PNGs).
 */
async function rasterizeSvgsToPngBuffers(
  entries: ReadonlyArray<{ key: string; svg: string }>,
  scale = 2
): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>()
  if (entries.length === 0) return result

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'markvault-svg2png-'))
  const tmpHtml = path.join(tmpDir, 'raster.html')
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })

  try {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'"></head><body></body></html>`
    await fs.promises.writeFile(tmpHtml, html, { encoding: 'utf8', mode: 0o600 })
    await win.loadFile(tmpHtml)

    const payloadJson = JSON.stringify(entries)
    const script = `(async () => {
      const items = ${payloadJson};
      const reqScale = ${Number.isFinite(scale) ? Math.max(1, Math.min(3, scale)) : 2};
      const MAX_EDGE = 4096;
      const MAX_PIXELS = 16000000;
      const PAD = 24;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const out = [];
      if (!ctx) return out;
      for (const item of items) {
        try {
          const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(item.svg);
          const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('load failed'));
            el.src = dataUrl;
          });
          const w = Math.max(1, Math.ceil(img.naturalWidth || img.width || 720));
          const h = Math.max(1, Math.ceil(img.naturalHeight || img.height || 360));
          const totalW = w + PAD * 2;
          const totalH = h + PAD * 2;
          const maxEdge = Math.max(totalW, totalH, 1);
          const s = Math.max(0.5, Math.min(reqScale, MAX_EDGE / maxEdge, Math.sqrt(MAX_PIXELS / Math.max(totalW * totalH, 1))));
          canvas.width = Math.max(1, Math.round(totalW * s));
          canvas.height = Math.max(1, Math.round(totalH * s));
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(s, s);
          ctx.drawImage(img, PAD, PAD, w, h);
          const png = canvas.toDataURL('image/png');
          out.push({ key: item.key, png: png && png.startsWith('data:image/png;base64,') ? png : null });
        } catch {
          out.push({ key: item.key, png: null });
        }
      }
      canvas.width = 0;
      canvas.height = 0;
      return out;
    })()`

    const rendered = await Promise.race([
      win.webContents.executeJavaScript(script, true) as Promise<
        Array<{ key: string; png: string | null }>
      >,
      new Promise<Array<{ key: string; png: string | null }>>((resolve) =>
        setTimeout(() => resolve([]), 15000)
      )
    ])

    for (const item of rendered || []) {
      if (!item?.key || typeof item.png !== 'string') continue
      const prefix = 'data:image/png;base64,'
      if (!item.png.startsWith(prefix)) continue
      const buf = Buffer.from(item.png.slice(prefix.length), 'base64')
      if (buf.length > 0 && buf.length <= 20 * 1024 * 1024) {
        result.set(item.key, buf)
      }
    }
  } catch (err) {
    console.warn('[export] Failed to rasterize flowchart SVGs to PNG:', err)
  } finally {
    if (!win.isDestroyed()) win.destroy()
    void fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
  return result
}

async function resolveExportMermaidPngMap(
  markdowns: readonly string[],
  supplied?: Record<string, string>
): Promise<Map<string, Buffer>> {
  const pngMap = new Map<string, Buffer>()
  const MAX_DIAGRAMS = 50
  const MAX_PNG_BYTES = 20 * 1024 * 1024

  if (supplied && typeof supplied === 'object') {
    const prefix = 'data:image/png;base64,'
    let count = 0
    for (const [rawKey, rawVal] of Object.entries(supplied)) {
      if (count >= MAX_DIAGRAMS) break
      if (typeof rawKey !== 'string' || typeof rawVal !== 'string') continue
      if (!rawVal.startsWith(prefix)) continue
      const b64 = rawVal.slice(prefix.length).replace(/\s+/g, '')
      const estBytes = Math.ceil((b64.length * 3) / 4)
      if (estBytes <= 0 || estBytes > MAX_PNG_BYTES) continue
      const buf = Buffer.from(b64, 'base64')
      if (buf.length > 0 && buf.length <= MAX_PNG_BYTES) {
        pngMap.set(rawKey, buf)
        count++
      }
    }
  }

  const hasMermaidCandidate = markdowns.some((md) => /\bmermaid\b/i.test(md))
  if (!hasMermaidCandidate) return pngMap

  const [{ extractMermaidCodeBlocks }, { parseMermaidFlowchart, preprocessMermaidSource }, { renderFlowchartCanvasSvg }] =
    await Promise.all([
      import('../shared/mermaidExportMap'),
      import('../shared/flowchartCodec'),
      import('../shared/flowchartSvgRenderer')
    ])

  const pendingSvgs: Array<{ key: string; svg: string }> = []
  const seenKeys = new Set<string>(pngMap.keys())
  let seq = 0
  for (const md of markdowns) {
    for (const block of extractMermaidCodeBlocks(md)) {
      if (seenKeys.has(block.key) || pendingSvgs.length >= MAX_DIAGRAMS) continue
      seenKeys.add(block.key)
      try {
        const prepared = preprocessMermaidSource(block.code)
        const parsed = prepared ? parseMermaidFlowchart(prepared) : null
        if (parsed && (parsed.nodes.length > 0 || (parsed.subgraphs?.length ?? 0) > 0)) {
          const svg = renderFlowchartCanvasSvg(parsed, false, `mv-export-png-${++seq}`)
          if (svg) pendingSvgs.push({ key: block.key, svg })
        }
      } catch {
        // skip unparseable block cleanly
      }
    }
  }

  if (pendingSvgs.length > 0) {
    const rasterized = await rasterizeSvgsToPngBuffers(pendingSvgs, 2)
    for (const [k, v] of rasterized.entries()) {
      pngMap.set(k, v)
    }
  }

  return pngMap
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
  const entry = globalShortcutManager?.getEntry(pluginShortcutId(pluginId))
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
      if (code === 'KeyJ') action = 'toggle-ai-sidebar'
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
      else if (code === 'KeyJ') action = 'open-plugin:builtin.json-workbench'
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
                label: '设置…',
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
          label: '导入文件',
          click: () => sendMenuActionToMainWindow('import-any')
        },
        {
          label: '导入文件夹',
          click: () => sendMenuActionToMainWindow('import-md-folder')
        },
        {
          label: '导入 ZIP',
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
              label: '导出 Markdown 打包 (含图片 .zip)…',
              click: () => sendMenuActionToMainWindow('export-md-zip')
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
          label: 'AI 行内写作 / 助手',
          accelerator: 'CmdOrCtrl+J',
          click: () => sendMenuActionToMainWindow('toggle-ai')
        },
        {
          label: 'AI 侧栏助手',
          accelerator: 'CmdOrCtrl+Shift+J',
          click: () => sendMenuActionToMainWindow('toggle-ai-sidebar')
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
        { role: 'close', label: '关闭窗口', accelerator: 'CmdOrCtrl+Shift+W' },
        { type: 'separator' },
        {
          label: '打开 / 隐藏桌面悬浮球',
          click: () => {
            if (orbWindow && !orbWindow.isDestroyed() && orbWindow.isVisible()) {
              closeFloatingOrbWindow(true)
            } else {
              openFloatingOrbWindow()
            }
          }
        },
        {
          label: '呼出 / 收起桌面小工具',
          click: () => toggleWidgetWindow({ fromWorkspace: true })
        }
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

function isMainWindowExpanded(win: BrowserWindow): boolean {
  return win.isFullScreen() || win.isMaximized()
}

function isMeaningfullySmallerThanWorkArea(
  rect: Electron.Rectangle,
  workArea: Electron.Rectangle
): boolean {
  return rect.width < workArea.width - 36 || rect.height < workArea.height - 36
}

function computeMainWindowRestoreBounds(win: BrowserWindow): Electron.Rectangle {
  const workArea = screen.getDisplayMatching(win.getBounds()).workArea
  if (mainWindowRestoreBounds && isMeaningfullySmallerThanWorkArea(mainWindowRestoreBounds, workArea)) {
    const width = Math.min(workArea.width, Math.max(720, mainWindowRestoreBounds.width))
    const height = Math.min(workArea.height, Math.max(560, mainWindowRestoreBounds.height))
    const x = Math.min(
      Math.max(mainWindowRestoreBounds.x, workArea.x),
      workArea.x + workArea.width - width
    )
    const y = Math.min(
      Math.max(mainWindowRestoreBounds.y, workArea.y),
      workArea.y + workArea.height - height
    )
    return { x, y, width, height }
  }
  const width = Math.min(1200, Math.max(880, Math.round(workArea.width * 0.8)))
  const height = Math.min(780, Math.max(600, Math.round(workArea.height * 0.82)))
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    width,
    height
  }
}

function broadcastMainWindowMaximized(win: BrowserWindow, force = false): boolean {
  const expanded = !win.isDestroyed() && isMainWindowExpanded(win)
  if (!win.isDestroyed() && (force || lastSentMainWindowMaximized !== expanded)) {
    lastSentMainWindowMaximized = expanded
    win.webContents.send('app:window-maximized-changed', expanded)
  }
  return expanded
}

function hydrateMainWindowPreference(): void {
  if (!configStore) return
  mainWindowPrefCache = configStore.getMainWindowPref() ?? null
}

function flushPendingMainWindowPref(): void {
  if (mainWindowPrefSaveTimer) {
    clearTimeout(mainWindowPrefSaveTimer)
    mainWindowPrefSaveTimer = null
  }
  if (!pendingMainWindowPrefPatch || !configStore) return
  const patch = pendingMainWindowPrefPatch
  pendingMainWindowPrefPatch = null
  try {
    configStore.updateMainWindowPref(patch)
  } catch (err) {
    console.error('[main-window-prefs] Failed to persist main window preferences:', err)
  }
}

function scheduleMainWindowPrefPersist(
  patch: Partial<Omit<PersistedMainWindowPref, 'updatedAt'>>
): void {
  pendingMainWindowPrefPatch = pendingMainWindowPrefPatch
    ? { ...pendingMainWindowPrefPatch, ...patch }
    : { ...patch }
  if (mainWindowPrefSaveTimer) {
    clearTimeout(mainWindowPrefSaveTimer)
  }
  mainWindowPrefSaveTimer = setTimeout(() => {
    mainWindowPrefSaveTimer = null
    flushPendingMainWindowPref()
  }, PLUGIN_WINDOW_PREFS_SAVE_DEBOUNCE_MS)
  mainWindowPrefSaveTimer.unref?.()
}

function rememberMainWindowMaximized(maximized: boolean): void {
  if (mainWindowPrefCache?.maximized === maximized) return
  mainWindowPrefCache = {
    ...(mainWindowPrefCache ?? { updatedAt: 0 }),
    maximized,
    updatedAt: Date.now()
  }
  scheduleMainWindowPrefPersist({ maximized })
}

function rememberMainWindowBounds(bounds: Electron.Rectangle, maximized?: boolean): void {
  const width = Math.round(bounds.width)
  const height = Math.round(bounds.height)
  const x = Math.round(bounds.x)
  const y = Math.round(bounds.y)
  if (width < 720 || height < 560 || width > 8192 || height > 8192) return
  mainWindowRestoreBounds = { x, y, width, height }
  const prev = mainWindowPrefCache
  const nextMax = maximized !== undefined ? maximized : prev?.maximized
  if (
    prev &&
    prev.x === x &&
    prev.y === y &&
    prev.width === width &&
    prev.height === height &&
    prev.maximized === nextMax
  ) {
    return
  }
  const patch: Partial<Omit<PersistedMainWindowPref, 'updatedAt'>> = { x, y, width, height }
  if (maximized !== undefined) patch.maximized = maximized
  mainWindowPrefCache = {
    ...(prev ?? { updatedAt: 0 }),
    ...patch,
    updatedAt: Date.now()
  }
  scheduleMainWindowPrefPersist(patch)
}

function resolveInitialMainWindowBounds(saved: PersistedMainWindowPref | null): Electron.Rectangle {
  const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  if (saved?.width && saved?.height) {
    if (typeof saved.x === 'number' && typeof saved.y === 'number') {
      const targetDisplay =
        screen.getDisplayMatching({
          x: saved.x,
          y: saved.y,
          width: saved.width,
          height: saved.height
        }) || screen.getPrimaryDisplay()
      const wa = targetDisplay.workArea
      const width = Math.min(wa.width, Math.max(720, saved.width))
      const height = Math.min(wa.height, Math.max(560, saved.height))
      const x = Math.min(Math.max(saved.x, wa.x), wa.x + wa.width - width)
      const y = Math.min(Math.max(saved.y, wa.y), wa.y + wa.height - height)
      return { x, y, width, height }
    }
    const fitted = fitWindowToWorkArea(
      cursorDisplay.workArea,
      { width: saved.width, height: saved.height },
      { width: 720, height: 560 }
    )
    return { x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height }
  }
  const fitted = fitWindowToWorkArea(
    cursorDisplay.workArea,
    { width: 1360, height: 860 },
    { width: 720, height: 560 }
  )
  return { x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height }
}

function createWindow(): void {
  const isProcessResume = hasCreatedMainWindowOnce
  hasCreatedMainWindowOnce = true
  const savedPref = mainWindowPrefCache ?? configStore?.getMainWindowPref() ?? null
  mainWindowNeedsInitialMaximize = savedPref?.maximized !== false
  const bounds = resolveInitialMainWindowBounds(savedPref)
  mainWindowRestoreBounds = savedPref?.width && savedPref?.height ? { ...bounds } : null
  lastSentMainWindowMaximized = null
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 720,
    minHeight: 560,
    show: false,
    title: 'MarkVault',
    acceptFirstMouse: true,
    backgroundColor: workspaceBackgroundColor(),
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

  const startHiddenAtBoot =
    !isProcessResume &&
    (() => {
      try {
        const loginInfo =
          process.platform === 'darwin' || process.platform === 'win32'
            ? app.getLoginItemSettings()
            : undefined
        return shouldStartWindowHidden({
          argv: process.argv,
          wasOpenedAtLogin: loginInfo?.wasOpenedAtLogin,
          openAsHiddenPref: configStore.getAutoLaunchPrefs().openAsHidden
        })
      } catch {
        return false
      }
    })()

  mainWindow.once('ready-to-show', () => {
    if (startHiddenAtBoot || !mainWindow || mainWindow.isDestroyed()) return
    const shouldMaximize = mainWindowNeedsInitialMaximize
    mainWindowNeedsInitialMaximize = false
    if (shouldMaximize) {
      if (process.platform === 'darwin') {
        suppressWindowOpacityForIsolation(mainWindow)
        mainWindow.show()
        if (!mainWindow.isMaximized()) mainWindow.maximize()
        restoreWindowOpacityForReveal(mainWindow)
      } else {
        if (!mainWindow.isMaximized()) mainWindow.maximize()
        mainWindow.show()
      }
    } else {
      mainWindow.show()
    }
    mainWindow.focus()
    broadcastMainWindowMaximized(mainWindow, true)
  })

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible() && !mainWindowNeedsInitialMaximize) {
        rememberMainWindowMaximized(true)
      }
      broadcastMainWindowMaximized(mainWindow)
    }
  })
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible() && !mainWindowNeedsInitialMaximize) {
        const b = mainWindow.getBounds()
        const wa = screen.getDisplayMatching(b).workArea
        if (isMeaningfullySmallerThanWorkArea(b, wa)) {
          rememberMainWindowBounds(b, false)
        } else {
          rememberMainWindowMaximized(false)
        }
      }
      broadcastMainWindowMaximized(mainWindow)
    }
  })
  mainWindow.on('enter-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible() && !mainWindowNeedsInitialMaximize) {
        rememberMainWindowMaximized(true)
      }
      broadcastMainWindowMaximized(mainWindow)
    }
  })
  mainWindow.on('leave-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible() && !mainWindowNeedsInitialMaximize) {
        rememberMainWindowMaximized(mainWindow.isMaximized())
      }
      broadcastMainWindowMaximized(mainWindow)
    }
  })
  mainWindow.on('resized', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isVisible() && !mainWindowNeedsInitialMaximize && !isMainWindowExpanded(mainWindow)) {
      const b = mainWindow.getBounds()
      const wa = screen.getDisplayMatching(b).workArea
      if (isMeaningfullySmallerThanWorkArea(b, wa)) {
        rememberMainWindowBounds(b, false)
      } else {
        rememberMainWindowMaximized(true)
      }
    }
    broadcastMainWindowMaximized(mainWindow)
  })
  mainWindow.on('moved', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isVisible() && !mainWindowNeedsInitialMaximize && !isMainWindowExpanded(mainWindow)) {
      const b = mainWindow.getBounds()
      const wa = screen.getDisplayMatching(b).workArea
      if (isMeaningfullySmallerThanWorkArea(b, wa)) {
        rememberMainWindowBounds(b)
      }
    }
  })

  mainWindow.on('focus', () => {
    cancelExternalAppSwitchCheck()
    mainWindowBuriedBehindExternalApp = false
    clearStandalonePluginBackgroundFlags()
    lastMainWindowFocusedAt = Date.now()
    lastExternalPidMac = null
    if (!startupSyncTimer) {
      activeSync?.notifyWindowFocus()
    }
    memoryManager?.cancelBackgroundTrim()
    globalShortcutManager?.refreshHighPriorityStatus()
  })
  mainWindow.on('blur', () => {
    scheduleExternalAppSwitchCheck()
  })
  mainWindow.on('show', () => {
    clearMainWindowHiddenByIsolationFlag()
    memoryManager?.cancelBackgroundTrim()
  })
  mainWindow.on('hide', () => {
    const wasIsolationHide = mainWindowHiddenByIsolation
    clearMainWindowHiddenByIsolationFlag()
    if (!wasIsolationHide) {
      mainWindowBuriedBehindExternalApp = false
      for (const entry of standalonePluginWindows.values()) {
        entry.launchedFromWorkspace = false
        entry.suspendedByIsolation = false
      }
    }
    if (widgetRequestedVisible) widgetOpenedFromBackground = true
    memoryManager?.notifyWindowBackgrounded()
  })
  mainWindow.on('minimize', () => {
    mainWindowBuriedBehindExternalApp = false
    for (const entry of standalonePluginWindows.values()) {
      entry.launchedFromWorkspace = false
      entry.suspendedByIsolation = false
    }
    if (widgetRequestedVisible) widgetOpenedFromBackground = true
    memoryManager?.notifyWindowBackgrounded()
  })
  const mainWcId = mainWindow.webContents.id
  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame) {
      screenshotService?.clearSubscribersForWebContents(mainWcId)
      clearClipboardSubscribersForWebContents(mainWcId)
      if (!isInPlace && pluginWriteback.getActiveTarget()) {
        pluginWriteback.setActiveTarget(null, activeDb?.paths.root ?? null)
        broadcastPluginNoteAvailability()
      }
    }
  })
  mainWindow.on('closed', () => {
    mainWindowNeedsInitialMaximize = false
    mainWindowRestoreBounds = null
    lastSentMainWindowMaximized = null
    screenshotService?.clearSubscribersForWebContents(mainWcId)
    clearClipboardSubscribersForWebContents(mainWcId)
    pluginWriteback.setActiveTarget(null, activeDb?.paths.root ?? null)
    broadcastPluginNoteAvailability()
  })

  // Keep mainWindow alive & hidden when user closes the window (not Cmd+Q / Quit),
  // so reopening from Dock/Tray is instant with zero reload or page jump while
  // MemoryManager automatically trims idle caches in the background.
  let closeFlushDone = false
  mainWindow.on('close', (event) => {
    const keepHidden =
      !isQuitting &&
      (process.platform === 'darwin' ||
        (Boolean(appTray && !appTray.isDestroyed()) &&
          Boolean(screenshotService?.getConfig().keepInTrayOnClose)))
    if (keepHidden) {
      event.preventDefault()
      if (activeDb && mainWindow && !mainWindow.isDestroyed()) {
        void requestRendererFlush().catch(() => undefined)
      }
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
      void (async () => {
        let flushRes = await requestRendererFlush(2_500)
        if (flushRes.status === 'timeout') {
          flushRes = await requestRendererFlush(1_500)
        }
        if (flushRes.status !== 'ok' && !win.isDestroyed() && win.isVisible()) {
          const choice = dialog.showMessageBoxSync(win, {
            type: 'warning',
            buttons: ['取消关闭', '仍要关闭（已保留本地草稿）'],
            defaultId: 0,
            cancelId: 0,
            title: '有笔记修改尚未保存',
            message:
              flushRes.status === 'failed'
                ? '当前有笔记保存失败，草稿已暂存至本地恢复区。'
                : '保存当前笔记超时，草稿已暂存至本地恢复区。',
            detail: '建议取消关闭并重试保存；如果继续关闭，下次打开将自动恢复草稿。'
          })
          if (choice === 0) {
            closeFlushDone = false
            return
          }
        }
        if (!win.isDestroyed()) win.close()
      })()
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
  const theme = configStore.getAppConfig().theme
  const workspaceParams = new URLSearchParams({ theme, background: workspaceBackgroundColor(theme) })
  if (isProcessResume) workspaceParams.set('resume', '1')
  void mainWindow.loadURL(`${getRendererEntryBaseUrl()}#workspace?${workspaceParams.toString()}`)
}

function isAppRenderer(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  if (!frame) return false
  const expectedBase = rendererEntryUrl.split(/[?#]/, 1)[0]
  if (frame.url.split(/[?#]/, 1)[0] !== expectedBase) return false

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
  if (
    orbWindow &&
    !orbWindow.isDestroyed() &&
    event.sender === orbWindow.webContents &&
    frame === orbWindow.webContents.mainFrame
  ) {
    return true
  }
  if (
    orbMenuWindow &&
    !orbMenuWindow.isDestroyed() &&
    event.sender === orbMenuWindow.webContents &&
    frame === orbMenuWindow.webContents.mainFrame
  ) {
    return true
  }
  if (frame === event.sender.mainFrame && ruler?.owner(event.sender)) return true
  if (frame === event.sender.mainFrame && shelfWindow && !shelfWindow.isDestroyed() && event.sender===shelfWindow.webContents) return true
  if (frame === event.sender.mainFrame && sticky?.owner(event.sender)) return true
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
      if(ruler?.owner(event.sender)&&!['app:get-config','ruler:action','ruler:state'].includes(channel))throw new Error('标尺不可执行此操作')
      if(shelfWindow&&!shelfWindow.isDestroyed()&&event.sender===shelfWindow.webContents&&
        !['shelf:action','workbench:file-shelf-add-paths','app:get-config'].includes(channel))throw new Error('中转托盘不可执行此操作')
      if (sticky?.owner(event.sender) && !['sticky:state','sticky:action','app:get-config'].includes(channel)) throw new Error('便签不可执行此操作')
      if (
        orbWindow &&
        !orbWindow.isDestroyed() &&
        event.sender === orbWindow.webContents &&
        ![
          'app:get-config',
          'orb:get-status',
          'orb:drag-start',
          'orb:drag-move',
          'orb:drag-end',
          'orb:hover-change',
          'orb:pointer-down',
          'orb:primary-click',
          'orb:double-click',
          'orb:context-menu'
        ].includes(channel)
      ) {
        throw new Error('悬浮球不可执行此操作')
      }
      if (
        orbMenuWindow &&
        !orbMenuWindow.isDestroyed() &&
        event.sender === orbMenuWindow.webContents &&
        ![
          'app:get-config',
          'orb:get-status',
          'orb:update-prefs',
          'orb:get-menu-data',
          'orb:launch-plugin',
          'orb:move-plugin',
          'orb:toggle-plugin-pin',
          'orb:rename-web-plugin',
          'orb:list-system-apps',
          'orb:get-app-icon',
          'orb:add-external-app',
          'orb:pick-external-app',
          'orb:remove-external-app',
          'orb:move-external-app',
          'orb:set-menu-order',
          'orb:menu-drag-start',
          'orb:menu-drag-end',
          'orb:launch-external-app',
          'orb:set-target-shortcut',
          'orb:set-shortcuts-paused',
          'orb:menu-resize-start',
          'orb:menu-resize-end',
          'orb:menu-reset-size',
          'orb:menu-action',
          'orb:close-menu'
        ].includes(channel)
      ) {
        throw new Error('悬浮球插件面板不可执行此操作')
      }
      return listener(event, ...args)
    })
  }
  // ==================== App & Vault ====================
  handle('app:get-config', () => configStore.getAppConfig())
  handle('app:get-window-maximized', (e) => {
    if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) {
      return false
    }
    return isMainWindowExpanded(mainWindow) || mainWindowNeedsInitialMaximize
  })
  handle('app:toggle-window-maximize', (e) => {
    if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) {
      return false
    }
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false)
      return false
    }
    if (mainWindow.isMaximized()) {
      const target = computeMainWindowRestoreBounds(mainWindow)
      mainWindow.unmaximize()
      const current = mainWindow.getBounds()
      const wa = screen.getDisplayMatching(current).workArea
      if (!isMeaningfullySmallerThanWorkArea(current, wa)) {
        mainWindow.setBounds(target, process.platform === 'darwin')
        rememberMainWindowBounds(target, false)
      } else {
        rememberMainWindowBounds(current, false)
      }
      broadcastMainWindowMaximized(mainWindow, true)
      return false
    }
    const current = mainWindow.getBounds()
    const wa = screen.getDisplayMatching(current).workArea
    if (isMeaningfullySmallerThanWorkArea(current, wa)) {
      rememberMainWindowBounds(current, true)
    } else {
      rememberMainWindowMaximized(true)
    }
    mainWindow.maximize()
    broadcastMainWindowMaximized(mainWindow, true)
    return true
  })

  handle('app:set-theme', (_e, theme: ThemeMode) => {
    configStore.setTheme(theme)
    const updated = configStore.getAppConfig()
    nativeTheme.themeSource = getNativeThemeSource(updated.theme)
    updateWindowThemeBackgrounds(updated.theme)
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('theme:changed', updated.theme)
    }
    return updated
  })

  const broadcastAppBackgroundChanged = (updated: ReturnType<typeof configStore.getAppConfig>) => {
    if (!updated.background) return
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('background:changed', updated.background)
    }
  }

  const getCustomBackgroundsDir = () => path.join(app.getPath('userData'), 'backgrounds')

  const cleanupOldCustomBackgrounds = (keepFileName: string | null) => {
    const dir = getCustomBackgroundsDir()
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir)) {
      if (!/^custom-bg-[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif|avif)$/i.test(entry)) continue
      if (keepFileName && entry === keepFileName) continue
      try {
        fs.unlinkSync(path.join(dir, entry))
      } catch {
        // ignore stale file cleanup failures
      }
    }
  }

  handle('app:pick-background-image', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw new Error('仅支持在主窗口设置背景图')
    }
    const res = await showOpenDialogSafe(event.sender, {
      title: '选择软件背景图',
      properties: ['openFile'],
      filters: [
        { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const srcPath = res.filePaths[0]
    const ext = path.extname(srcPath).toLowerCase()
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'].includes(ext)) {
      throw new Error('仅支持 PNG、JPG、WebP、GIF 或 AVIF 格式的图片')
    }
    const stat = await fs.promises.stat(srcPath)
    if (!stat.isFile()) {
      throw new Error('所选路径不是有效文件')
    }
    if (stat.size > 20 * 1024 * 1024) {
      throw new Error('背景图文件不能超过 20 MB，请选择更轻量的图片')
    }
    const dir = getCustomBackgroundsDir()
    await fs.promises.mkdir(dir, { recursive: true })
    const fileName = `custom-bg-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
    const destPath = path.join(dir, fileName)
    await fs.promises.copyFile(srcPath, destPath)
    configStore.setAppBackgroundFileName(fileName)
    cleanupOldCustomBackgrounds(fileName)
    const updated = configStore.getAppConfig()
    broadcastAppBackgroundChanged(updated)
    return updated
  })

  handle('app:update-background', (event, patch: AppBackgroundUpdatePatch) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw new Error('仅支持在主窗口调整背景图')
    }
    configStore.updateAppBackground(patch ?? {})
    const updated = configStore.getAppConfig()
    broadcastAppBackgroundChanged(updated)
    return updated
  })

  handle('app:clear-background-image', (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw new Error('仅支持在主窗口移除背景图')
    }
    configStore.setAppBackgroundFileName(null)
    cleanupOldCustomBackgrounds(null)
    const updated = configStore.getAppConfig()
    broadcastAppBackgroundChanged(updated)
    return updated
  })

  handle('app:set-device-name', (_e, name: string) => {
    configStore.setDeviceName(name)
    return configStore.getAppConfig()
  })

  handle('app:get-auto-launch', () => getAutoLaunchSettings())

  handle('app:set-auto-launch', (_e, patch: AutoLaunchUpdatePatch) =>
    updateAutoLaunchSettings(patch ?? {})
  )

  handle('app:get-memory-policy', () => configStore.getMemoryPolicy())

  handle('app:get-memory-working-set', () => {
    if (!memoryManager) throw new Error('内存管理服务尚未就绪')
    return memoryManager.getWorkingSetBytes()
  })

  handle('app:get-memory-observations', () => ({
    releases: memoryManager?.getReleaseObservations() ?? [],
    postTrimDbLatencies: memoryManager?.getPostTrimDbLatencies() ?? []
  }))

  ipcMain.on('app:memory-trim-ready', (e) => {
    if (!isAppRenderer(e)) return
    const wc = e.sender
    const wcId = wc.id
    memoryTrimCapableWebContents.add(wcId)
    if (!memoryTrimWatchedWebContents.has(wc)) {
      memoryTrimWatchedWebContents.add(wc)
      wc.once('destroyed', () => {
        memoryTrimCapableWebContents.delete(wcId)
      })
      wc.on('did-start-navigation', (_ev, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) {
          memoryTrimCapableWebContents.delete(wcId)
        }
      })
    }
  })

  ipcMain.on('app:memory-trim-ack', (e, payload: MemoryTrimAckPayload) => {
    if (!isAppRenderer(e) || !payload || typeof payload.requestId !== 'string') return
    const key = `${payload.requestId}:${e.sender.id}`
    const settle = pendingMemoryTrimReceipts.get(key)
    if (settle) {
      pendingMemoryTrimReceipts.delete(key)
      settle(payload)
    }
  })

  handle('app:clear-memory-caches', clearMemoryCaches)

  handle('app:set-memory-policy', (_e, policy: MemoryPolicy) => {
    if (!memoryManager) throw new Error('内存管理服务尚未就绪')
    const saved = memoryManager.setPolicy(configStore.setMemoryPolicy(policy))
    publishPluginUsage()
    return saved
  })

  handle('vault:open', (_e, vaultPath: string) => openVault(vaultPath))

  handle('vault:get-recommended-path', () => getRecommendedDefaultVaultPath())

  handle('vault:pick-folder', async (e, title = '选择笔记仓库文件夹') => {
    let defaultPath: string | undefined
    if (!activeDb) {
      try {
        defaultPath = app.getPath('documents')
      } catch {
        defaultPath = undefined
      }
    }
    const res = await showOpenDialogSafe(e.sender, {
      title,
      defaultPath,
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

  handle('vault:stats', async () => {
    const db = requireDb()
    const stats = await db.getStats()
    requireSameDb(db)
    return stats
  })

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
    lockSessionUnlocked = false
    broadcastLockState()
    activeReminderScheduler?.rearm()
    sendToRenderer('vault:reloaded', { changedNoteIds: [] })
    return { restoredFrom: targetPath }
  })

  // ==================== Folders ====================
  handle('folders:list', () => requireDb().listFolders())

  handle('folders:create', (e, name: string, parentId: string | null) =>
    runDbWrite(() => {
      const folder = requireDb().createFolder(name, parentId)
      activeSync?.notifyLocalChange()
      notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [], foldersChanged: true })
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

  handle('folders:move', (_e, id: string, parentId: string | null) =>
    runDbWrite(() => {
      const folder = requireDb().moveFolder(id, parentId)
      activeSync?.notifyLocalChange()
      return folder
    })
  )

  handle('folders:reorder', (e, orderedIds: string[]) =>
    runDbWrite(() => {
      if (!Array.isArray(orderedIds)) throw new Error('无效的文件夹排序列表')
      const changed = requireDb().reorderFolders(orderedIds)
      if (changed > 0) {
        activeSync?.notifyLocalChange()
        notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [], foldersChanged: true })
      }
      return changed
    })
  )

  handle('folders:delete', (_e, id: string) =>
    runDbWrite(() => {
      const db = requireDb()
      if (!lockSessionUnlocked && db.folderHasLockedNotes(id)) {
        throw new Error('该文件夹内包含已加锁笔记，请先解锁后再删除')
      }
      db.deleteFolder(id)
      activeSync?.notifyLocalChange()
      return true
    })
  )

  const copyNotesAsMarkdownFiles = async (
    rawNoteIds: readonly string[],
    emptyError = '没有可复制的笔记'
  ): Promise<{ count: number; fileNames: string[]; assetCount: number; missingAssets: number }> => {
    const uniqueIds = [...new Set(rawNoteIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
    if (uniqueIds.length === 0) throw new Error(emptyError)

    const initialDb = requireDb()
    const { exportNoteToMarkdownFile } = await loadConverter()
    const db = requireSameDb(initialDb)

    const notes: Array<{ id: string; title: string; contentMd: string }> = []
    for (const id of uniqueIds) {
      if (!lockSessionUnlocked && db.getNoteLockFlag(id)) {
        throw new Error(uniqueIds.length > 1 ? '所选笔记包含已加锁笔记，请先解锁后再复制' : '此笔记已加锁，请先解锁')
      }
      const note = db.getNote(id)
      if (note && !note.isDeleted) {
        notes.push({ id: note.id, title: note.title, contentMd: note.contentMd })
      }
    }
    if (notes.length === 0) throw new Error(uniqueIds.length > 1 ? emptyError : '笔记不存在')

    const mermaidImages = await resolveExportMermaidPngMap(notes.map((n) => n.contentMd))
    const fileNames = buildUniqueMarkdownFileNames(
      notes.map((n) => n.title),
      sanitizeFileName
    )
    let assetCount = 0
    let missingAssets = 0
    await copyFilesToClipboard(
      notes.map((note, index) => ({
        fileName: fileNames[index],
        writeFile: (filePath) => {
          const stats = exportNoteToMarkdownFile(db, note.id, filePath, {
            includeAssets: false,
            inlineAssets: true,
            mermaidImages
          })
          assetCount += stats.assetCount
          missingAssets += stats.missingAssets.length
        }
      })),
      {
        runWrite: clipboardHistoryService
          ? (fn) => clipboardHistoryService!.runWithClipboardWriteLock(fn)
          : undefined
      }
    )
    return { count: notes.length, fileNames, assetCount, missingAssets }
  }

  handle('folders:copy-files', async (_e, folderId: string) => {
    const db = requireDb()
    if (!lockSessionUnlocked && db.folderHasLockedNotes(folderId)) {
      throw new Error('该文件夹内包含已加锁笔记，请先解锁后再复制')
    }
    const notes = db.listNotes({ folderId })
    if (notes.length === 0) {
      throw new Error('该文件夹内没有可复制的笔记')
    }
    return copyNotesAsMarkdownFiles(
      notes.map((n) => n.id),
      '该文件夹内没有可复制的笔记'
    )
  })

  // ==================== Notes ====================
  handle('notes:list', (_e, filter: NoteQueryFilter) => requireDb().listNotes(filter))

  handle('notes:reorder', (e, orderedIds: string[]) =>
    runDbWrite(() => {
      if (!Array.isArray(orderedIds)) throw new Error('无效的笔记排序列表')
      const changed = requireDb().reorderNotes(orderedIds)
      if (changed > 0) {
        activeSync?.notifyLocalChange()
        notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [], noteOrderChanged: true })
      }
      return changed
    })
  )

  handle('notes:get', (_e, id: string) => redactNoteIfLocked(requireDb().getNote(id)))

  handle('notes:copy-file', async (_e, noteId: string) => {
    return copyNotesAsMarkdownFiles([noteId])
  })

  handle('notes:copy-files', async (_e, noteIds: string[]) => {
    if (!Array.isArray(noteIds)) throw new Error('请选择要复制的笔记')
    return copyNotesAsMarkdownFiles(noteIds)
  })

  handle(
    'notes:create',
    (e, input: { folderId?: string | null; title?: string; contentMd?: string; noteKind?: 'standard' | 'secret' }) =>
      runDbWrite(() => {
        const note = requireDb().createNote(input)
        activeSync?.notifyLocalChange()
        notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [note.id] })
        return note
      })
  )

  handle('notes:scan-sensitive', () => requireDb().scanSensitiveStandardNotes())

  handle('notes:update', (e, id: string, patch: NoteUpdatePatch) =>
    runDbWrite(() => {
      const t0 = performance.now()
      const db = requireDb()
      if (patch.contentMd !== undefined || patch.title !== undefined || patch.isLocked !== undefined || patch.noteKind !== undefined) {
        assertNoteUnlocked(db, id)
      }
      const res = db.updateNoteChecked(id, patch)
      const note = res.note
      memoryManager?.recordPostTrimDbLatency('save', performance.now() - t0)
      activeSync?.notifyLocalChange()
      if (!note.isLocked && note.noteKind !== 'secret') {
        aiRuntime?.indexManager.scheduleNoteUpdate(note.id)
      } else {
        aiRuntime?.indexManager.purgeNote(note.id)
      }
      const wikiIds = res.status === 'ok' ? res.updatedWikiLinkNoteIds ?? [] : []
      if (wikiIds.length > 0 || patch.noteKind !== undefined) {
        const changedIds = Array.from(new Set([...wikiIds, ...(patch.noteKind !== undefined ? [note.id] : [])]))
        sendToAllWindows('vault:reloaded', {
          changedNoteIds: changedIds,
          localSource: true
        })
      }
      notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [note.id] })
      return redactNoteIfLocked(note)!
    })
  )

  handle(
    'notes:update-checked',
    (e, id: string, patch: NoteUpdatePatch, baseRevision?: number) =>
      runDbWrite(() => {
        const t0 = performance.now()
        const db = requireDb()
        if (patch.contentMd !== undefined || patch.title !== undefined || patch.isLocked !== undefined || patch.noteKind !== undefined) {
          assertNoteUnlocked(db, id)
        }
        const res = db.updateNoteChecked(id, patch, baseRevision)
        memoryManager?.recordPostTrimDbLatency('save', performance.now() - t0)
        activeSync?.notifyLocalChange()
        if (res.status === 'ok') {
          if (res.updatedWikiLinkNoteIds && res.updatedWikiLinkNoteIds.length > 0) {
            sendToAllWindows('vault:reloaded', {
              changedNoteIds: res.updatedWikiLinkNoteIds,
              localSource: true
            })
          }
          notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [res.note.id] })
          if (!res.note.isLocked && res.note.noteKind !== 'secret') {
            aiRuntime?.indexManager.scheduleNoteUpdate(res.note.id)
          } else {
            aiRuntime?.indexManager.purgeNote(res.note.id)
          }
          return { ...res, note: redactNoteIfLocked(res.note)! }
        }
        return {
          ...res,
          note: redactNoteIfLocked(res.note)!,
          conflictCopy: redactNoteIfLocked(res.conflictCopy)!
        }
      })
  )

  handle('notes:delete', (e, id: string) =>
    runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, id)
      db.softDeleteNote(id)
      try {
        aiRuntime?.indexManager.purgeNote(id)
      } catch (err) {
        console.warn('[MarkVault] Failed to purge AI index for deleted note:', id, err)
      }
      activeSync?.notifyLocalChange()
      notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [id] })
      return true
    })
  )

  handle('notes:restore', (e, id: string) =>
    runDbWrite(() => {
      const note = requireDb().restoreNote(id)
      activeSync?.notifyLocalChange()
      if (note) notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [note.id] })
      return redactNoteIfLocked(note)
    })
  )

  handle('notes:empty-trash', () =>
    runDbWrite(() => {
      const count = requireDb().emptyTrash({ skipLocked: !lockSessionUnlocked })
      if (count > 0) activeSync?.notifyLocalChange()
      return count
    })
  )

  handle(
    'notes:resolve-conflict',
    (_e, conflictNoteId: string, action: 'keep_as_normal' | 'delete') =>
      runDbWrite(() => {
        const db = requireDb()
        assertNoteUnlocked(db, conflictNoteId)
        db.resolveConflictCopy(conflictNoteId, action)
        activeSync?.notifyLocalChange()
        return true
      })
  )

  handle('conflict:get-pair', (_e, copyId: string) => {
    const db = requireDb()
    assertNoteUnlocked(db, copyId)
    const pair = db.getConflictPair(copyId)
    if (pair?.original) {
      assertNoteUnlocked(db, pair.original.id)
    }
    return pair
      ? {
          copy: redactNoteIfLocked(pair.copy)!,
          original: redactNoteIfLocked(pair.original)
        }
      : null
  })

  handle('conflict:resolve', (_e, copyId: string, resolution: ConflictResolution) =>
    runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, copyId)
      const pair = db.getConflictPair(copyId)
      if (pair?.original) {
        assertNoteUnlocked(db, pair.original.id)
      }
      const note = db.resolveConflictPair(copyId, resolution)
      activeSync?.notifyLocalChange()
      return redactNoteIfLocked(note)
    })
  )

  handle('shell:show-item-in-folder', (_e, filePath: string) => {
    if (typeof filePath !== 'string' || filePath.trim().length === 0) {
      return false
    }
    shell.showItemInFolder(path.normalize(path.resolve(filePath)))
    return true
  })

  handle('notes:search', (_e, query: string, filter?: NoteQueryFilter) => {
    const t0 = performance.now()
    const results = requireDb().searchNotes(query, filter)
    memoryManager?.recordPostTrimDbLatency('search', performance.now() - t0)
    return results
  })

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

  handle('notes:preview-by-title', (_e, title: string) => {
    const db = requireDb()
    return db.previewNoteByTitle(title, {
      sessionUnlocked: !db.hasLockPassword() || lockSessionUnlocked
    })
  })

  handle('notes:headings-by-title', (_e, title: string) => {
    const db = requireDb()
    return db.getNoteHeadingsByTitle(title, {
      sessionUnlocked: !db.hasLockPassword() || lockSessionUnlocked
    })
  })

  handle('notes:open-or-create-by-title', (_e, title: string, folderId: string | null) =>
    runDbWrite(() => {
      const db = requireDb()
      const resolved = db.resolveWikiLinkNote(title)
      if (resolved.note) {
        return {
          note: redactNoteIfLocked(resolved.note)!,
          created: false,
          targetHeading: resolved.targetHeading
        }
      }
      const cleanTitle = resolved.resolvedTitle.trim() || '无标题笔记'
      const created = db.createNote({
        folderId,
        title: cleanTitle,
        contentMd: `# ${cleanTitle}\n\n`
      })
      activeSync?.notifyLocalChange()
      return { note: created, created: true, targetHeading: resolved.targetHeading }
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
    aiRuntime?.abortAllStreamsForNoteLock()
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
        aiRuntime?.indexManager.purgeNote(noteId)
        aiRuntime?.abortAllStreamsForNoteLock()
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
      const preloadedDataUrls = new Map<string, string>()
      if (db && html) {
        const srcRe = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi
        const refs = new Set<string>()
        let m: RegExpExecArray | null
        while ((m = srcRe.exec(html)) !== null) {
          const rawSrc = (m[1] ?? m[2] ?? '').trim()
          if (rawSrc && !/^https?:\/\//i.test(rawSrc) && !/^data:image\//i.test(rawSrc)) {
            const rel = normalizeVaultAssetRef(rawSrc)
            if (rel) refs.add(rel)
          }
        }
        await Promise.all(
          [...refs].map(async (relPath) => {
            try {
              const absPath = resolveVaultAssetPath(db.paths.root, relPath)
              if (!absPath) return
              const stat = await fs.promises.stat(absPath)
              if (stat.size <= 20 * 1024 * 1024) {
                const ext = path.extname(absPath).slice(1).toLowerCase()
                const mime = mimeTypeFromExt(ext)
                const buf = await fs.promises.readFile(absPath)
                preloadedDataUrls.set(relPath, `data:${mime};base64,${buf.toString('base64')}`)
              }
            } catch {
              // ignore broken/missing local asset
            }
          })
        )
      }
      const resolvePublishImg = (rawSrc: string): string | null => {
        const trimmed = rawSrc.trim()
        if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed)) {
          return trimmed
        }
        const relPath = normalizeVaultAssetRef(trimmed)
        return relPath ? (preloadedDataUrls.get(relPath) ?? null) : null
      }
      const [{ sanitizeNoteHtml }, { buildStyledPublishHtml }] = await Promise.all([
        loadNoteHtml(),
        loadPublishHtml()
      ])
      const safeHtml = sanitizeNoteHtml(html, { resolveImageSrc: resolvePublishImg })
      const styledHtml = buildStyledPublishHtml(safeHtml, theme, title)
      const runWrite = () =>
        writeSystemClipboardItems(() => [
          new ClipboardItem({
            'text/html': styledHtml,
            'text/plain': text
          })
        ])
      return clipboardHistoryService
        ? clipboardHistoryService.runWithClipboardWriteLock(runWrite)
        : runWrite()
    }
  )

  handle('clipboard:write-text', async (_e, text: string): Promise<boolean> => {
    if (typeof text !== 'string' || text.length > 20 * 1024 * 1024) {
      return false
    }
    const runWrite = () => writeSystemClipboardText(text)
    return clipboardHistoryService
      ? clipboardHistoryService.runWithClipboardWriteLock(runWrite)
      : runWrite()
  })

  const writeImageDataUrlToClipboard = async (
    dataUrl: string,
    maxBytes: number
  ): Promise<boolean> => {
    if (
      typeof dataUrl !== 'string' ||
      dataUrl.length > maxBytes ||
      !/^data:image\/(?:png|jpeg|webp);base64,/.test(dataUrl)
    ) {
      throw new Error('图片格式无效')
    }
    const image = nativeImage.createFromDataURL(dataUrl)
    if (image.isEmpty()) throw new Error('图片为空')
    const pngBuf = image.toPNG()
    const runWrite = () =>
      writeSystemClipboardItems(() => [
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(pngBuf)], { type: 'image/png' })
        })
      ])
    const ok = clipboardHistoryService
      ? await clipboardHistoryService.runWithClipboardWriteLock(runWrite)
      : await runWrite()
    if (!ok) {
      throw new Error('写入剪贴板失败')
    }
    clipboardHistoryService?.recordImageDataUrl(dataUrl)
    return true
  }

  handle('clipboard:write-image', async (_e, dataUrl: string): Promise<boolean> => {
    return writeImageDataUrlToClipboard(dataUrl, 16 * 1024 * 1024)
  })

  handle('clipboard:read-text', async (): Promise<string> => {
    const runRead = () => readSystemClipboardTextWithRetry()
    return clipboardHistoryService
      ? clipboardHistoryService.runWithClipboardWriteLock(runRead)
      : runRead()
  })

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
    const files = await Promise.all(
      res.filePaths.map(async (fp) => ({
        name: path.basename(fp),
        buf: await fs.promises.readFile(fp)
      }))
    )
    return runDbWrite(() => {
      const db = requireSameDb(initialDb)
      const saved = files.map(({ name, buf }) => db.saveAttachmentBuffer(buf, name))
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
          label: out.importedNotes.length > 0 || out.skippedDuplicates > 0 ? '导入完成' : '导入已结束',
          percent: 100,
          completed: out.importedNotes.length,
          total: out.importedNotes.length,
          importedNotes: out.importedNotes.length,
          importedFolders: out.importedFolders,
          extractedImages: out.extractedImages,
          skippedDuplicates: out.skippedDuplicates,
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
      setTimeout(() => {
        mainProcessGc?.()
      }, 1_500).unref()
    }
  }

  handle('import:any-dialog', async (e, targetFolderId: string | null) => {
    const initialDb = requireDb()
    const res = await showOpenDialogSafe(e.sender, {
      title: '导入文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '支持的格式',
          extensions: ['docx', 'doc', 'xlsx', 'xls', 'csv', 'tsv', 'pdf', 'html', 'htm', 'rtf', 'md', 'markdown', 'txt', 'json', 'sql', 'zip']
        },
        { name: 'ZIP 压缩包', extensions: ['zip'] },
        { name: 'Word 文档', extensions: ['docx', 'doc'] },
        { name: 'Excel / CSV 表格', extensions: ['xlsx', 'xls', 'csv', 'tsv'] },
        { name: 'PDF 文档', extensions: ['pdf'] },
        { name: 'SQL 脚本', extensions: ['sql'] },
        { name: 'HTML / RTF 文档', extensions: ['html', 'htm', 'rtf'] },
        { name: 'Markdown / 纯文本 / JSON', extensions: ['md', 'markdown', 'txt', 'json'] }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return runTrackedImport('准备导入…', ({ importAnySupportedPaths }, onProgress) =>
      importAnySupportedPaths(requireSameDb(initialDb), res.filePaths, targetFolderId, onProgress)
    )
  })

  handle(
    'import:md-folder-dialog',
    async (e, targetFolderId: string | null, localizeRemoteImages = false) => {
      const initialDb = requireDb()
      const res = await showOpenDialogSafe(e.sender, {
        title: '导入文件夹',
        properties: ['openDirectory', 'multiSelections']
      })
      if (res.canceled || res.filePaths.length === 0) return null
      return runTrackedImport('扫描文件夹…', ({ importAnySupportedPaths }, onProgress) =>
        importAnySupportedPaths(requireSameDb(initialDb), res.filePaths, targetFolderId, onProgress, {
          localizeRemoteImages
        })
      )
    }
  )

  handle(
    'import:zip-folder-dialog',
    async (e, targetFolderId: string | null, localizeRemoteImages = false) => {
      const initialDb = requireDb()
      const res = await showOpenDialogSafe(e.sender, {
        title: '导入 ZIP',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
      })
      if (res.canceled || res.filePaths.length === 0) return null
      return runTrackedImport('准备解压…', ({ importZipFolders }, onProgress) =>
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
      return runTrackedImport('准备导入…', ({ importAnySupportedPaths }, onProgress) =>
        importAnySupportedPaths(requireSameDb(initialDb), filePaths, targetFolderId, onProgress)
      )
    }
  )

  handle(
    'import:clipboard-files',
    async (
      _e,
      targetFolderId: string | null,
      hintedPaths?: string[],
      explicit?: boolean
    ): Promise<import('../shared/types').ClipboardFileImportResult> => {
      const initialDb = requireDb()
      const validHinted = Array.isArray(hintedPaths)
        ? [...new Set(hintedPaths.filter((p) => isLocalClipboardPath(p) && fs.existsSync(p)))].slice(0, 50)
        : []

      let candidatePaths = validHinted
      if (candidatePaths.length === 0) {
        const hasCandidate = await hasClipboardFileCandidate(clipboard)
        let shouldProbeDirect = hasCandidate || explicit === true
        if (!shouldProbeDirect) {
          // Electron's clipboard.has()/read() can miss bare NSURL file references on macOS;
          // probe directly only when clipboard text is absent or a short single line so normal text pastes stay fast.
          const clipText = typeof clipboard.readText === 'function' ? await Promise.resolve(clipboard.readText()).catch(() => '') : ''
          shouldProbeDirect = !clipText || (!/[\r\n]/.test(clipText) && clipText.length <= 260)
        }
        if (!shouldProbeDirect) {
          return { status: 'no-files' }
        }
        const readPaths = await readFilePathsFromClipboard()
        candidatePaths = readPaths.filter((p) => isLocalClipboardPath(p) && fs.existsSync(p))
      }

      if (candidatePaths.length === 0) {
        return { status: 'no-files' }
      }

      const importablePaths = candidatePaths.filter(isImportableClipboardPath)
      if (importablePaths.length === 0) {
        return {
          status: 'unsupported',
          fileNames: candidatePaths.map((p) => path.basename(p))
        }
      }

      const result = await runTrackedImport('正在导入剪贴板文件…', ({ importAnySupportedPaths }, onProgress) =>
        importAnySupportedPaths(requireSameDb(initialDb), importablePaths, targetFolderId, onProgress)
      )
      return {
        status: 'imported',
        result,
        fileCount: importablePaths.length
      }
    }
  )

  handle(
    'export:note',
    async (
      e,
      noteId: string,
      format: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv',
      options?: { mermaidImages?: Record<string, string>; password?: string; passwordHint?: string }
    ) => {
      const initialDb = requireDb()
      assertNoteUnlocked(initialDb, noteId)
      const note = initialDb.getNote(noteId)
      if (!note) throw new Error('笔记不存在')
      if (format === 'encrypted_html') {
        const pwd = typeof options?.password === 'string' ? options.password : ''
        if (pwd.length < 4 || pwd.length > 256) {
          throw new Error('加密口令长度须在 4 至 256 个字符之间')
        }
      }
      const baseName = sanitizeFileName(note.title || 'untitled')

      const extMap = {
        md: { ext: 'md', label: 'Markdown 文件' },
        md_zip: { ext: 'zip', label: 'Markdown 打包 (含图片)' },
        docx: { ext: 'docx', label: 'Word 文档' },
        html: { ext: 'html', label: '单文件 HTML' },
        encrypted_html: { ext: 'html', label: '加密单文件 HTML' },
        pdf: { ext: 'pdf', label: 'PDF 文档' },
        txt: { ext: 'txt', label: '纯文本文件' },
        csv: { ext: 'csv', label: 'Excel 表格 (CSV)' }
      }
      const meta = extMap[format]

      const res = await showSaveDialogSafe(e.sender, {
        title: `导出为 ${meta.label}`,
        defaultPath: format === 'encrypted_html' ? `${baseName}-加密.html` : `${baseName}.${meta.ext}`,
        filters: [{ name: meta.label, extensions: [meta.ext] }]
      })
      if (res.canceled || !res.filePath) return null

      const converter = await loadConverter()
      const db = requireSameDb(initialDb)
      assertNoteUnlocked(db, noteId)
      const freshNote = db.getNote(noteId)
      if (!freshNote) throw new Error('笔记不存在')
      const mermaidImages =
        format === 'md' || format === 'md_zip' || format === 'docx' || format === 'html' || format === 'encrypted_html' || format === 'pdf'
          ? await resolveExportMermaidPngMap([freshNote.contentMd], options?.mermaidImages)
          : undefined
      const rasterizeImageToPng = (buf: Buffer): Buffer | null => {
        try {
          const img = nativeImage.createFromBuffer(buf)
          if (img.isEmpty()) return null
          const png = img.toPNG()
          return png.length > 0 ? png : null
        } catch {
          return null
        }
      }
      let assetCount: number | undefined
      let missingAssets: string[] | undefined
      if (format === 'md') {
        const mdStats = converter.exportNoteToMarkdownFile(db, noteId, res.filePath, {
          includeAssets: true,
          inlineAssets: false,
          mermaidImages
        })
        assetCount = mdStats.assetCount
        missingAssets = mdStats.missingAssets
      } else if (format === 'md_zip') {
        const zipStats = await converter.exportToMarkdownZip(db, res.filePath, {
          noteId,
          mermaidImages
        })
        assetCount = zipStats.assetCount
      } else if (format === 'docx') {
        const docxStats = await converter.exportNoteToDocxFile(db, noteId, res.filePath, {
          rasterizeImageToPng,
          mermaidImages
        })
        assetCount = docxStats.assetCount
      } else if (format === 'html') {
        const htmlStats = converter.exportNoteToHtmlFile(db, noteId, res.filePath, {
          mermaidImages
        })
        assetCount = htmlStats.assetCount
      } else if (format === 'encrypted_html') {
        const encStats = converter.exportNoteToEncryptedHtmlFile(db, noteId, res.filePath, {
          mermaidImages,
          password: String(options?.password ?? ''),
          hint: typeof options?.passwordHint === 'string' ? options.passwordHint : undefined
        })
        assetCount = encStats.assetCount
      } else if (format === 'pdf') {
        const { html, assetCount: pdfAssets } = converter.renderNoteToStandaloneHtml(db, noteId, {
          mermaidImages
        })
        await exportHtmlToPdf(html, res.filePath)
        assetCount = pdfAssets
      } else if (format === 'txt') {
        converter.exportNoteToTxtFile(db, noteId, res.filePath)
      } else if (format === 'csv') {
        converter.exportNoteTablesToCsvFile(db, noteId, res.filePath)
      }
      return { filePath: res.filePath, assetCount, missingAssets }
    }
  )

  handle('export:vault-zip', async (e, folderId: string | null) => {
    const initialDb = requireDb()
    const folderName = folderId
      ? initialDb.listFolders().find((f) => f.id === folderId)?.name
      : null
    const dateStamp = new Date().toISOString().slice(0, 10)
    const defaultZipName = folderName
      ? `${sanitizeFileName(folderName, 'folder')}-${dateStamp}.zip`
      : `markvault-export-${dateStamp}.zip`
    const res = await showSaveDialogSafe(e.sender, {
      title: folderId ? '导出文件夹为 Markdown 压缩包' : '导出全部笔记为 Markdown 压缩包',
      defaultPath: defaultZipName,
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
    refreshSyncNetworkWatcher()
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

  ipcMain.on('sync:flush-ack', (event, requestId: string, payload?: Partial<SyncFlushAckPayload>) => {
    if (!isAppRenderer(event)) return
    const resolver = pendingFlushResolvers.get(requestId)
    if (resolver) {
      resolver({
        status: payload?.status === 'failed' ? 'failed' : 'ok',
        pendingCount: typeof payload?.pendingCount === 'number' ? payload.pendingCount : undefined,
        error: typeof payload?.error === 'string' ? payload.error : undefined
      })
    }
  })

  handle('drafts:list', () => {
    if (!activeDb || activeDb.isClosed()) return []
    return listVaultRecoveryDrafts(activeDb.paths.localDir)
  })

  handle('drafts:save', (_e, entry: RecoveryDraftEntry) => {
    if (!activeDb || activeDb.isClosed()) return false
    // Defense-in-depth: never persist locked or secret document plaintext to unencrypted draft storage
    const note = activeDb.getNote(entry.noteId)
    if (note?.isLocked || note?.noteKind === 'secret') return false
    saveVaultRecoveryDraft(activeDb.paths.localDir, entry)
    return true
  })

  handle('drafts:remove', (_e, noteId?: string) => {
    if (!activeDb || activeDb.isClosed()) return false
    removeVaultRecoveryDraft(activeDb.paths.localDir, noteId)
    return true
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
    const validatedTarget = assertValidVaultTargetPath(params.targetDir, {
      platform: process.platform,
      execPath: process.execPath,
      portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR ?? null,
      resourcesPath: process.resourcesPath ?? null
    })
    probeVaultDirectoryWritable(validatedTarget, process.platform)
    const { vaultPath } = await cloneVaultFromGit({ ...params, targetDir: validatedTarget })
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
  const writeReminderOrDaily = <T>(vaultPath: string | undefined, write: (db: VaultDatabase) => T): Promise<T> => {
    const db = requireDb()
    if (vaultPath !== undefined && db.paths.root !== vaultPath) {
      throw new Error('笔记仓库已切换')
    }
    return runDbWrite(() => write(requireSameDb(db)))
  }

  handle('reminders:list', (_e, options?: ReminderListOptions) => {
    if (!activeDb) return []
    return activeDb.listReminders(options)
  })
  handle('reminders:get-counts', () =>
    activeDb?.getReminderBadgeCounts() ?? { pendingCount: 0, dueCount: 0, completedTodayCount: 0 }
  )

  handle('reminders:create', async (_e, input: ReminderCreateInput, vaultPath?: string) => {
    const item = await writeReminderOrDaily(vaultPath, (db) => db.createReminder(input))
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:update', async (_e, id: string, patch: ReminderUpdatePatch, vaultPath?: string) => {
    const item = await writeReminderOrDaily(vaultPath, (db) => db.updateReminder(id, patch))
    dismissQueuedReminderAlerts(id)
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:toggle-done', async (_e, id: string, done?: boolean, vaultPath?: string) => {
    const item = await writeReminderOrDaily(vaultPath, (db) => db.toggleReminderDone(id, done))
    dismissQueuedReminderAlerts(id)
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:complete-occurrence', async (_e, id: string, ctx?: ReminderActionContext) => {
    const res = await writeReminderOrDaily(ctx?.vaultPath, (db) =>
      db.completeReminderOccurrence(id, ctx)
    )
    if (res.applied) {
      dismissQueuedReminderAlerts(id)
      notifyRemindersMutated(true)
    }
    return res
  })

  handle('reminders:snooze', async (_e, id: string, minutes: number, vaultPath?: string) => {
    const item = await writeReminderOrDaily(vaultPath, (db) => db.snoozeReminder(id, minutes))
    dismissQueuedReminderAlerts(id)
    notifyRemindersMutated(true)
    return item
  })

  handle(
    'reminders:snooze-ex',
    async (_e, id: string, minutes: number, ctx?: ReminderActionContext): Promise<ReminderSnoozeResult> => {
      const res = await writeReminderOrDaily(ctx?.vaultPath, (db) =>
        db.snoozeReminderWithResult(id, minutes, ctx)
      )
      dismissQueuedReminderAlerts(id)
      notifyRemindersMutated(true)
      return res
    }
  )

  handle('reminders:set-paused', async (_e, id: string, paused: boolean, vaultPath?: string) => {
    const item = await writeReminderOrDaily(vaultPath, (db) => db.setReminderPaused(id, paused))
    dismissQueuedReminderAlerts(id)
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:stop-interval', async (_e, id: string, vaultPath?: string) => {
    const item = await writeReminderOrDaily(vaultPath, (db) => db.stopIntervalReminder(id))
    dismissQueuedReminderAlerts(id)
    notifyRemindersMutated(true)
    return item
  })

  handle('reminders:delete', async (_e, id: string, vaultPath?: string) => {
    const ok = await writeReminderOrDaily(vaultPath, (db) => db.deleteReminder(id))
    if (ok) {
      dismissQueuedReminderAlerts(id)
      notifyRemindersMutated(true)
    }
    return ok
  })

  handle('app:open-settings', (_e, tab?: string) => {
    ensureMainWindow(true)
    sendToRenderer('app:open-settings', typeof tab === 'string' ? tab : 'notifications')
    return true
  })

  handle('reminders:restore', async (_e, id: string, vaultPath?: string) => {
    const ok = await writeReminderOrDaily(vaultPath, (db) => db.restoreReminder(id))
    if (ok) notifyRemindersMutated(true)
    return ok
  })

  handle('reminders:reorder', async (_e, orderedIds: string[], vaultPath?: string) => {
    if (!Array.isArray(orderedIds)) return 0
    const changed = await writeReminderOrDaily(vaultPath, (db) => db.reorderReminders(orderedIds))
    if (changed > 0) notifyRemindersMutated(true)
    return changed
  })

  handle('daily:summary', (_e, dateKey?: string) => {
    if (!activeDb) return null
    return activeDb.getDailySummary(dateKey, lockSessionUnlocked)
  })

  handle('daily:open-or-create', async (_e, dateKey?: string, vaultPath?: string) => {
    const res = await writeReminderOrDaily(vaultPath, (db) => db.openOrCreateDailyNote(dateKey))
    if (res.created) {
      activeSync?.notifyLocalChange()
      sendToAllWindows('vault:reloaded', { changedNoteIds: [res.note.id], localSource: true })
    }
    sendToAllWindows('reminders:changed')
    return { ...res, note: redactNoteIfLocked(res.note)! }
  })

  handle('daily:append-memo', async (e, text: string, dateKey?: string, vaultPath?: string) => {
    if (mainWindow && !mainWindow.isDestroyed() && e.sender !== mainWindow.webContents) {
      await requestRendererFlush(600).catch(() => undefined)
    }
    const res = await writeReminderOrDaily(vaultPath, (db) => {
      const existingId = db.findDailyNoteId(dateKey)
      if (existingId) {
        assertNoteUnlocked(db, existingId)
      }
      return db.appendDailyMemo(text, dateKey)
    })
    activeSync?.notifyLocalChange()
    sendToAllWindows('vault:reloaded', {
      changedNoteIds: [res.note.id],
      foldersChanged: res.createdNote,
      localSource: true
    })
    sendToAllWindows('reminders:changed')
    return { ...res, note: redactNoteIfLocked(res.note)! }
  })

  handle(
    'daily:reorder-memos',
    async (
      e,
      orderedDisplayIndices: number[],
      dateKey?: string,
      vaultPath?: string,
      expected?: DailySummary['memoSource']
    ) => {
      if (!Array.isArray(orderedDisplayIndices)) return null
      if (mainWindow && !mainWindow.isDestroyed() && e.sender !== mainWindow.webContents) {
        const flush = await requestRendererFlush()
        if (flush.status !== 'ok' || flush.pendingCount) {
          throw new Error('主窗口还有笔记未保存，暂时无法调整闪念顺序')
        }
      }
      const res = await writeReminderOrDaily(vaultPath, (db) => {
        const existingId = db.findDailyNoteId(dateKey)
        if (existingId) {
          assertNoteUnlocked(db, existingId)
        }
        return db.reorderDailyMemos(orderedDisplayIndices, dateKey, expected)
      })
      if (!res) return null
      if (res.changed) {
        activeSync?.notifyLocalChange()
        sendToAllWindows('vault:reloaded', {
          changedNoteIds: [res.note.id],
          foldersChanged: false,
          localSource: true
        })
        sendToAllWindows('reminders:changed')
      }
      return { ...res, note: redactNoteIfLocked(res.note)! }
    }
  )

  handle('widget:get-data', (_e, options?: { noteTaskScope?: 'off' | 'today' | 'all'; excludeNoteIds?: string[] }) => {
    const db = activeDb
    const scope = options?.noteTaskScope ?? 'today'
    const excludeNoteIds = Array.isArray(options?.excludeNoteIds) ? options.excludeNoteIds : undefined
    const noteTasks =
      !db || scope === 'off'
        ? []
        : db.listNoteTasks({
            includeDone: false,
            limit: 30,
            scope: scope === 'all' ? 'all' : 'today-daily',
            excludeNoteIds
          })
    return {
      vaultPath: db?.paths.root ?? null,
      reminders: db?.listReminders({ includeDone: true }) ?? [],
      noteTasks,
      summary: db?.getDailySummary(undefined, lockSessionUnlocked) ?? null
    }
  })
  handle('widget:get-state', () => getWidgetState())
  handle('widget:update-settings', (_event, patch: { shortcut?: string; autoHide?: boolean }) => updateWidgetPreferences(patch))
  handle('widget:open', (event) => {
    const fromWorkspace = Boolean(
      mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && mainWindow.isFocused()
    )
    return openWidgetWindow({ forceCompact: false, fromWorkspace })
  })
  handle('widget:close', () => closeWidgetWindow())
  handle('widget:toggle', (event) => {
    const fromWorkspace = Boolean(
      mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && mainWindow.isFocused()
    )
    return toggleWidgetWindow({ fromWorkspace })
  })
  handle('widget:set-pinned', (_e, pinned: boolean) => setWidgetAlwaysOnTop(Boolean(pinned)))
  handle('widget:set-compact', (_e, compact: boolean) => setWidgetCompact(Boolean(compact)))
  handle('widget:dock-to-tray', () => dockWidgetToTray())

  handle('widget:show-main', (_e, noteId?: string | null) => {
    ensureMainWindow(true)
    if (widgetRequestedVisible && widgetWindow && !widgetWindow.isDestroyed() && isTransientTrayWidget()) {
      parkWidgetWindow(widgetWindow)
      broadcastWidgetState()
    }
    if (noteId) {
      sendToRenderer('app:open-note', noteId)
    }
    return true
  })

  // 360-style Desktop Floating Orb IPC
  handle('orb:get-status', () => getOrbStatusSnapshot())
  handle('orb:open', (_e, options?: { hideWidget?: boolean }) => openFloatingOrbWindow(options))
  handle('orb:close', () => closeFloatingOrbWindow(true))
  handle('orb:update-prefs', (_e, patch: Partial<FloatingOrbPrefs>) => {
    const next = configStore.updateFloatingOrbPrefs(patch)
    if (patch.enabled === false) {
      return closeFloatingOrbWindow(true)
    }
    if (patch.enabled === true && (!orbWindow || orbWindow.isDestroyed())) {
      return openFloatingOrbWindow()
    }
    if (patch.size !== undefined) {
      applyOrbSizeLive(patch.size, false)
    }
    if (orbWindow && !orbWindow.isDestroyed()) {
      applyOrbWindowPolicy(orbWindow)
      if (!next.autoDockEdge) {
        untuckOrbNow()
      } else if (next.dockEdge !== 'none') {
        scheduleOrbTuck(600)
      }
    }
    return broadcastOrbStatus()
  })
  handle('orb:drag-start', () => {
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
    if (!orbWindow || orbWindow.isDestroyed()) return
    clearOrbTimers()
    const wasTucked = orbTucked
    orbDragging = true
    orbTucked = false
    if (wasTucked) broadcastOrbStatus()
    const cursor = screen.getCursorScreenPoint()
    const b = orbWindow.getBounds()
    const dragSize = getOrbWindowSize(configStore.getFloatingOrbPrefs().size)
    const anchor = orbPointerDownAnchor
    orbPointerDownAnchor = null
    const useAnchor = Boolean(anchor && Date.now() - anchor.at < 1500)
    const rawOffX = useAnchor ? anchor!.cursorX - anchor!.winX : cursor.x - b.x
    const rawOffY = useAnchor ? anchor!.cursorY - anchor!.winY : cursor.y - b.y
    orbDragOffset = {
      x: Math.max(0, Math.min(dragSize, rawOffX)),
      y: Math.max(0, Math.min(dragSize, rawOffY))
    }
    // Frame-0 catch-up: immediately position the orb onto the grab offset before the first timer tick.
    const initX = Math.round(cursor.x - orbDragOffset.x)
    const initY = Math.round(cursor.y - orbDragOffset.y)
    let lastKey = `${initX},${initY}`
    if (initX !== b.x || initY !== b.y) {
      orbWindow.setBounds({ x: initX, y: initY, width: dragSize, height: dragSize }, false)
    }
    orbDragTimer = setInterval(() => {
      if (!orbDragging || !orbWindow || orbWindow.isDestroyed()) {
        if (orbDragTimer) {
          clearInterval(orbDragTimer)
          orbDragTimer = null
        }
        return
      }
      const p = screen.getCursorScreenPoint()
      const nx = Math.round(p.x - orbDragOffset.x)
      const ny = Math.round(p.y - orbDragOffset.y)
      const key = `${nx},${ny}`
      if (key === lastKey) return
      lastKey = key
      // Explicit width/height prevents 1px size drift on Windows 125%/150% DPI scaling.
      orbWindow.setBounds({ x: nx, y: ny, width: dragSize, height: dragSize }, false)
    }, 8)
  })
  handle('orb:drag-move', () => {
    if (!orbDragging || orbDragTimer || !orbWindow || orbWindow.isDestroyed()) return
    const cursor = screen.getCursorScreenPoint()
    const dragSize = getOrbWindowSize(configStore.getFloatingOrbPrefs().size)
    orbWindow.setBounds(
      {
        x: Math.round(cursor.x - orbDragOffset.x),
        y: Math.round(cursor.y - orbDragOffset.y),
        width: dragSize,
        height: dragSize
      },
      false
    )
  })
  handle('orb:drag-end', () => {
    orbPointerDownAnchor = null
    if (orbDragTimer) {
      clearInterval(orbDragTimer)
      orbDragTimer = null
    }
    if (!orbWindow || orbWindow.isDestroyed()) return getOrbStatusSnapshot()
    orbDragging = false
    const b = orbWindow.getBounds()
    const display = getOrbDisplayForBounds(b)
    const prefs = configStore.getFloatingOrbPrefs()
    const winSize = getOrbWindowSize(prefs.size)
    const snapped = snapOrbAfterDrag(b.x, b.y, display.workArea, prefs.autoDockEdge, prefs.size)
    const cursor = getCursorScreenPointSafe()
    orbHovered = Boolean(
      cursor &&
        isPointInsideRect(cursor, { x: snapped.x, y: snapped.y, width: winSize, height: winSize })
    )
    configStore.updateFloatingOrbPrefs({
      x: snapped.x,
      y: snapped.y,
      dockEdge: snapped.dockEdge
    })
    animateOrbToX(snapped.x, snapped.y)
    blurOrbWindowIfFocusedWin32()
    if (prefs.autoDockEdge && snapped.dockEdge !== 'none') {
      scheduleOrbTuck(900)
    }
    return broadcastOrbStatus()
  })
  handle('orb:hover-change', (_e, hovered: boolean) => {
    if (orbDragging) return
    orbHovered = Boolean(hovered)
    if (orbHovered) {
      untuckOrbNow()
    } else {
      if (process.platform !== 'win32' || Date.now() - orbMenuDismissedByOrbAt >= 650) {
        orbMenuDismissedByOrbFocus = false
        orbMenuDismissedByOrbAt = 0
      }
      scheduleOrbTuck(450)
    }
  })
  handle('orb:pointer-down', () => handleOrbPointerDown())
  handle('orb:primary-click', () => handleOrbPrimaryClick())
  handle('orb:double-click', () => handleOrbDoubleClick())
  handle('orb:context-menu', () => showOrbContextMenu())
  handle('orb:get-menu-data', () => getOrbMenuDataSnapshot())
  handle('orb:launch-plugin', (_e, pluginId: unknown) => {
    const fromBackground = orbMenuOpenedFromBackground
    orbMenuDismissedByOrbFocus = false
    orbMenuDismissedByOrbAt = 0
    orbMenuClosedByBlurAt = 0
    orbMenuClosedByBlurOnOrbAt = 0
    orbMenuHandoffAt = Date.now()
    orbMenuHandoffHadForegroundMarkVaultWindow = Boolean(
      orbMenuReturnWindow &&
        !orbMenuReturnWindow.isDestroyed() &&
        orbMenuReturnWindow.isVisible() &&
        !orbMenuReturnWindow.isMinimized()
    )
    closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
    if (typeof pluginId !== 'string' || !pluginId.trim()) return false
    return openStandalonePluginWindow(pluginId, { openedFromBackground: fromBackground })
  })
  handle('orb:move-plugin', (_e, move: PluginMove) => {
    pluginStore.movePlugin(move)
    publishPluginCatalogChange()
    return getOrbMenuDataSnapshot()
  })
  handle('orb:toggle-plugin-pin', (_e, pluginId: unknown) => {
    if (typeof pluginId !== 'string' || !pluginId.trim()) return getOrbMenuDataSnapshot()
    const current = pluginStore.listPlugins().find((item) => item.manifest.id === pluginId)
    if (current) {
      const nextPinned = !current.pinned
      pluginStore.setPluginState(pluginId, { pinned: nextPinned })
      if (nextPinned) {
        const snapshot = getOrbMenuDataSnapshot()
        const key = `plugin:${pluginId}`
        const reordered = [key, ...snapshot.itemOrder.filter((k) => k !== key)]
        configStore.setOrbMenuOrder(reordered)
      }
      publishPluginCatalogChange()
    }
    return getOrbMenuDataSnapshot()
  })
  handle('orb:rename-web-plugin', (_e, pluginId: unknown, name: unknown, shortName?: unknown) => {
    if (typeof pluginId !== 'string' || typeof name !== 'string') {
      throw new Error('无效的重命名参数')
    }
    const res = pluginStore.renameWebPlugin(
      pluginId,
      name,
      typeof shortName === 'string' ? shortName : undefined
    )
    const openWin = standalonePluginWindows.get(res.installed.manifest.id)
    if (openWin && !openWin.win.isDestroyed()) {
      openWin.win.setTitle(res.installed.manifest.name)
    }
    publishPluginCatalogChange()
    return getOrbMenuDataSnapshot()
  })
  handle('orb:list-system-apps', (_e, forceRefresh?: unknown) =>
    scanInstalledSystemApps(Boolean(forceRefresh))
  )
  handle('orb:get-app-icon', (_e, appPath: unknown) =>
    typeof appPath === 'string' ? getAppIconDataUrl(appPath) : null
  )
  handle('orb:add-external-app', (_e, input: unknown) => {
    if (!input || typeof input !== 'object') return getOrbMenuDataSnapshot()
    const raw = input as { name?: unknown; path?: unknown }
    if (typeof raw.path !== 'string' || !isValidSystemAppPath(raw.path) || !fs.existsSync(raw.path)) {
      throw new Error('无效的系统应用路径')
    }
    const name =
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 48)
        : cleanAppDisplayName(raw.path)
    configStore.addOrbExternalApp({
      id: randomUUID().replace(/-/g, '').slice(0, 12),
      name,
      path: raw.path.trim()
    })
    return getOrbMenuDataSnapshot()
  })
  handle('orb:pick-external-app', async () => {
    orbMenuPickingApp = true
    try {
      const picked = await pickSystemAppWithDialog(orbMenuWindow)
      if (picked) {
        configStore.addOrbExternalApp({
          id: randomUUID().replace(/-/g, '').slice(0, 12),
          name: picked.name,
          path: picked.path
        })
      }
    } finally {
      orbMenuPickingApp = false
      if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
        orbMenuWindow.focus()
      }
    }
    return getOrbMenuDataSnapshot()
  })
  handle('orb:remove-external-app', (_e, id: unknown) => {
    if (typeof id !== 'string' || !id.trim()) return getOrbMenuDataSnapshot()
    const next = configStore.removeOrbExternalApp(id)
    globalShortcutManager?.setExternalAppBindings(next, { strict: false })
    return getOrbMenuDataSnapshot()
  })
  handle('orb:move-external-app', (_e, move: PluginMove) => {
    if (
      !move ||
      typeof move.id !== 'string' ||
      typeof move.targetId !== 'string' ||
      (move.position !== 'before' && move.position !== 'after')
    ) {
      return getOrbMenuDataSnapshot()
    }
    configStore.moveOrbExternalApp(move)
    return getOrbMenuDataSnapshot()
  })
  handle('orb:set-menu-order', (_e, keys: unknown) => {
    if (Array.isArray(keys)) {
      configStore.setOrbMenuOrder(keys.filter((k): k is string => typeof k === 'string'))
    }
    return getOrbMenuDataSnapshot()
  })
  handle('orb:menu-drag-start', () => {
    const menuWin = orbMenuWindow
    if (!menuWin || menuWin.isDestroyed()) return
    stopOrbMenuDragLoop()
    orbMenuDragging = true
    const cursor = screen.getCursorScreenPoint()
    const b = menuWin.getBounds()
    const dragW = b.width
    const dragH = b.height
    orbMenuDragOffset = { x: cursor.x - b.x, y: cursor.y - b.y }
    let lastKey = `${b.x},${b.y}`
    orbMenuDragTimer = setInterval(() => {
      if (!orbMenuDragging || !orbMenuWindow || orbMenuWindow.isDestroyed()) {
        stopOrbMenuDragLoop()
        return
      }
      const p = screen.getCursorScreenPoint()
      const wa = (screen.getDisplayNearestPoint(p) || screen.getPrimaryDisplay()).workArea
      const nx = Math.round(p.x - orbMenuDragOffset.x)
      const ny = Math.round(Math.max(wa.y - ORB_MENU_PADDING, p.y - orbMenuDragOffset.y))
      const key = `${nx},${ny}`
      if (key === lastKey) return
      lastKey = key
      // Explicit width/height prevents 1px size drift on Windows 125%/150% DPI scaling.
      orbMenuWindow.setBounds({ x: nx, y: ny, width: dragW, height: dragH }, false)
    }, 12)
  })
  handle('orb:menu-drag-end', () => {
    stopOrbMenuDragLoop()
  })
  handle('orb:launch-external-app', (_e, id: unknown) => {
    if (typeof id !== 'string' || !id.trim()) return false
    const found = configStore.getOrbExternalApps().find((item) => item.id === id)
    if (!found) return false
    // Fire OS launch immediately BEFORE hiding the panel so target app activation runs in parallel.
    void launchSystemApp(found.path)
    closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true, skipExternalActivate: true })
    return true
  })
  const setShortcutsPausedForSender = (sender: Electron.WebContents, paused: boolean) => {
    const manager = requireGlobalShortcuts()
    if (!paused) {
      endShortcutRecording(sender)
      return manager.getState()
    }
    const id = sender.id
    if (!shortcutRecordingCleanup.has(sender)) {
      const ownerWin = BrowserWindow.fromWebContents(sender)
      const finish = () => endShortcutRecording(sender)
      const onNavigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
        if (event.isMainFrame && !event.isSameDocument) finish()
      }
      shortcutRecordingCleanup.set(sender, () => {
        shortcutRecordingCleanup.delete(sender)
        sender.removeListener('destroyed', finish)
        sender.removeListener('did-start-navigation', onNavigation)
        if (ownerWin && !ownerWin.isDestroyed()) {
          ownerWin.removeListener('blur', finish)
          ownerWin.removeListener('hide', finish)
          ownerWin.removeListener('minimize', finish)
        }
        if (!sender.isDestroyed()) sender.setIgnoreMenuShortcuts(false)
        if (!isQuitting) manager.setPaused(false, id)
      })
      sender.once('destroyed', finish)
      sender.on('did-start-navigation', onNavigation)
      if (ownerWin && !ownerWin.isDestroyed()) {
        ownerWin.on('blur', finish)
        ownerWin.on('hide', finish)
        ownerWin.on('minimize', finish)
      }
      sender.setIgnoreMenuShortcuts(true)
    }
    return manager.setPaused(true, id)
  }
  handle('orb:set-shortcuts-paused', (e, paused: unknown) => {
    setShortcutsPausedForSender(e.sender, Boolean(paused))
  })
  handle('orb:set-target-shortcut', (e, payload: OrbShortcutTarget) => {
    endShortcutRecording(e.sender)
    if (!payload || typeof payload.id !== 'string' || typeof payload.accelerator !== 'string') {
      throw new Error('无效的快捷键参数')
    }
    const manager = requireGlobalShortcuts()
    const accel = payload.accelerator.trim()
    if (payload.kind === 'external') {
      const list = configStore.getOrbExternalApps()
      if (!list.some((item) => item.id === payload.id)) {
        throw new Error('未找到对应的系统应用')
      }
      const nextList = list.map((item) =>
        item.id === payload.id ? { ...item, shortcut: accel || undefined } : item
      )
      manager.setExternalAppBindings(nextList, { strict: true })
      configStore.updateOrbExternalApp(payload.id, { shortcut: accel || null })
    } else if (payload.kind === 'plugin') {
      if (!pluginStore.isPluginEnabled(payload.id)) {
        throw new Error('插件未启用')
      }
      const shortcutId = pluginShortcutId(payload.id)
      const prev = manager.getEntry(shortcutId)
      const patch = accel
        ? { accelerator: accel, enabled: true }
        : isPluginShortcutId(shortcutId)
          ? { accelerator: '', enabled: false }
          : { enabled: false }
      const next = manager.updateItem(shortcutId, patch)
      const entry = next.items.find((item) => item.id === shortcutId)
      if (accel && !entry?.registered) {
        manager.updateItem(
          shortcutId,
          prev ? { accelerator: prev.accelerator, enabled: prev.enabled } : { accelerator: '', enabled: false }
        )
        throw new Error(entry?.error ?? '快捷键暂未生效，请换一个组合键')
      }
    } else if (payload.kind === 'core') {
      const shortcutId: GlobalShortcutId | null =
        payload.id === 'main' ? 'quickSearch' : payload.id === 'widget' ? 'toggleWidget' : null
      if (!shortcutId) throw new Error('无效的快捷入口')
      const prev = manager.getEntry(shortcutId)
      const patch = accel ? { accelerator: accel, enabled: true } : { enabled: false }
      const next = manager.updateItem(shortcutId, patch)
      const entry = next.items.find((item) => item.id === shortcutId)
      if (accel && !entry?.registered) {
        manager.updateItem(
          shortcutId,
          prev ? { accelerator: prev.accelerator, enabled: prev.enabled } : { enabled: false }
        )
        throw new Error(entry?.error ?? '快捷键暂未生效，请换一个组合键')
      }
    }
    return getOrbMenuDataSnapshot()
  })
  handle('orb:menu-resize-start', (_e, edge: unknown) => {
    const validEdges: OrbMenuResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
    if (typeof edge !== 'string' || !validEdges.includes(edge as OrbMenuResizeEdge)) return
    startOrbMenuResize(edge as OrbMenuResizeEdge)
  })
  handle('orb:menu-resize-end', () => finishOrbMenuResize())
  handle('orb:menu-reset-size', () => resetOrbMenuSize())
  handle('orb:menu-action', (_e, action: unknown) => {
    const validActions: OrbMenuAction[] = [
      'main',
      'widget',
      'quick-add',
      'capture',
      'focus',
      'plugin-center',
      'toggle-dock',
      'toggle-pin',
      'cycle-size',
      'cycle-opacity',
      'hide-orb'
    ]
    if (typeof action !== 'string' || !validActions.includes(action as OrbMenuAction)) return
    runOrbMenuAction(action as OrbMenuAction)
  })
  handle('orb:close-menu', () => closeOrbMenuWindow())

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

  // IM Bot Webhooks (Feishu / DingTalk / WeCom)
  handle('webhooks:list', () => configStore.listWebhookChannels())
  handle('webhooks:upsert', (_e, input: WebhookChannelUpsertInput) => {
    const next = configStore.upsertWebhookChannel(input)
    sendToAllWindows('webhooks:changed', next)
    return next
  })
  handle('webhooks:delete', (_e, id: string) => {
    const next = configStore.deleteWebhookChannel(id)
    sendToAllWindows('webhooks:changed', next)
    return next
  })
  handle('webhooks:test', async (_e, id: string) => {
    const target = configStore.getResolvedWebhookTarget(id)
    if (!target) {
      throw new Error('未找到对应的群机器人配置')
    }
    return sendWebhookToTarget(
      target,
      {
        kind: 'test',
        title: 'MarkVault 推送测试成功',
        markdown: '机器人连接正常！\n- 到期提醒可自动推送到这里\n- 在笔记右上角分享菜单也可一键发送当前笔记',
        timeLabel: formatTimeNowHm()
      },
      { fetchImpl: getGuardedWebhookFetch() }
    )
  })
  handle(
    'webhooks:push-note',
    async (_e, channelId: string, noteId: string, snapshot?: { title?: string; markdown?: string }) => {
      const db = activeDb
      if (!db || db.isClosed()) {
        throw new Error('请先打开笔记库')
      }
      const target = configStore.getResolvedWebhookTarget(channelId)
      if (!target) {
        throw new Error('未找到对应的群机器人配置')
      }
      if (!target.channel.enabled) {
        throw new Error(`机器人「${target.channel.name}」已停用，请先在设置中启用`)
      }
      const note = db.getNote(noteId)
      if (!note || note.isDeleted) {
        throw new Error('未找到要推送的笔记')
      }
      if (note.isLocked || note.noteKind === 'secret') {
        throw new Error('密码文档与已加锁笔记不能直接推送到外部群机器人')
      }
      const title =
        typeof snapshot?.title === 'string' && snapshot.title.trim()
          ? snapshot.title
          : note.title || '无标题笔记'
      const markdown =
        typeof snapshot?.markdown === 'string' ? snapshot.markdown : note.contentMd || '（空笔记）'
      return sendWebhookToTarget(
        target,
        {
          kind: 'note',
          title,
          markdown,
          timeLabel: formatTimeNowHm()
        },
        { fetchImpl: getGuardedWebhookFetch() }
      )
    }
  )

  // ==================== Local Loopback MCP Bridge (External AI Harnesses) ====================
  handle('mcp:get-status', () => ensureMcpBridgeService().getStatus())
  handle('mcp:update-config', (_e, patch: Partial<McpBridgeConfig>) =>
    ensureMcpBridgeService().updateConfig(patch)
  )
  handle('mcp:rotate-token', () => ensureMcpBridgeService().rotateToken())
  handle('mcp:get-snippets', () => ensureMcpBridgeService().getClientSnippets())
  handle('mcp:install-client', (_e, targetId: McpClientTargetId) =>
    ensureMcpBridgeService().installToClient(targetId)
  )
  handle('mcp:clear-activity', () => ensureMcpBridgeService().clearActivity())

  handle('alerts:list', () => floatingAlertQueue)
  handle('alerts:dismiss', (_e, alertId?: string) => dismissFloatingAlert(alertId))

  // Main-process backed Focus Timer (survives closing widget window!)
  handle('focus:get-state', () => getFocusTimerState())
  handle(
    'focus:start',
    (_e, options?: FocusTimerOptions) => startFocusTimer(options)
  )
  handle('focus:pause', () => pauseFocusTimer())
  handle('focus:reset', (_e, presetMinutes?: number) => resetFocusTimer(presetMinutes))
  handle('focus:update-config', (_e, patch: FocusTimerConfigPatch) => updateFocusConfig(patch))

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

  handle('tasks:toggle', async (e, noteId: string, lineIndex: number) => {
    if (mainWindow && !mainWindow.isDestroyed() && e.sender !== mainWindow.webContents) {
      await requestRendererFlush(600).catch(() => undefined)
    }
    const updated = await runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, noteId)
      return db.toggleNoteTaskLine(noteId, lineIndex)
    })
    if (updated) {
      activeSync?.notifyLocalChange()
      sendToAllWindows('vault:reloaded', { changedNoteIds: [updated.id], localSource: true })
    }
    return redactNoteIfLocked(updated)
  })

  handle('templates:list-custom', () => {
    if (!activeDb) return []
    return activeDb.listCustomTemplates()
  })

  handle('templates:save-from-note', async (_e, noteId: string) => {
    const created = await runDbWrite(() => {
      const db = requireDb()
      assertNoteUnlocked(db, noteId)
      if (db.getNoteLockFlag(noteId)) {
        throw new Error('已加锁笔记的正文受隐私保护，不能存为普通模板')
      }
      return db.saveNoteAsTemplate(noteId)
    })
    activeSync?.notifyLocalChange()
    sendToAllWindows('vault:reloaded', { changedNoteIds: [created.id], localSource: true })
    return created
  })

  handle(
    'templates:save-snippet',
    async (_e, payload: { name: string; contentMd: string; sourceNoteId?: string }) => {
      const created = await runDbWrite(() => {
        const db = requireDb()
        if (payload.sourceNoteId) {
          assertNoteUnlocked(db, payload.sourceNoteId)
          if (db.getNoteLockFlag(payload.sourceNoteId)) {
            throw new Error('已加锁笔记的正文受隐私保护，不能存为普通片段')
          }
        }
        return db.saveSnippetAsTemplate(payload.name, payload.contentMd, payload.sourceNoteId)
      })
      activeSync?.notifyLocalChange()
      sendToAllWindows('vault:reloaded', { changedNoteIds: [created.id], localSource: true })
      return created
    }
  )

  // ==================== Unified AI Platform (Gateway, Capabilities, Semantic KB, Agent Tools, History) ====================
  const guardedAiFetch = networkGuard.wrapFetch('ai', (input, init) =>
    net.fetch(typeof input === 'string' ? input : input.toString(), init)
  )
  // Never forward AI payloads, including loopback-only preferences, through HTTP redirects.
  const aiNetFetch = (input: string, init?: RequestInit): Promise<Response> =>
    guardedAiFetch(input, init?.body ? { ...init, redirect: 'error' } : init)

  handle('ai:organize', async () => {
    const db = activeDb
    if (!db || db.isClosed()) throw new Error('请先打开笔记库')
    const { organizeKnowledge } = await import('../shared/ai/organize')
    const { createHash } = await import('node:crypto')
    if (activeDb !== db || db.isClosed()) throw new Error('笔记库已切换')
    const notes = db.listNotes({}).filter((n) => !n.isLocked && n.noteKind !== 'secret' && !n.isDeleted)
    // Only notes of the same word count can have identical bodies. Never send bodies to the renderer.
    const counts = new Map<number, number>()
    for (const note of notes) counts.set(note.wordCount, (counts.get(note.wordCount) ?? 0) + 1)
    const hashes = new Map<string, string>()
    let lastYield = Date.now()
    for (const n of notes) {
      if ((counts.get(n.wordCount) ?? 0) < 2) continue
      const body = db.getUnlockedNoteContent(n.id)?.contentMd.trim()
      if (body) hashes.set(n.id, createHash('sha256').update(body).digest('hex'))
      if (Date.now() - lastYield >= 10) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        if (activeDb !== db || db.isClosed()) throw new Error('笔记库已切换')
        lastYield = Date.now()
      }
    }
    const allowed = new Set(db.listUnlockedNoteIds())
    return organizeKnowledge(notes.filter((n) => allowed.has(n.id)), db.listFolders(), hashes)
  })

  // Only native directory selections are accepted. Paths stay in the main process.
  let gitSelection: { vault: string; senderId: number; roots: string[] } | null = null
  handle('ai:git-digest', async (event, period: import('../shared/ai/gitDigest').GitDigestPeriod, choose = false) => {
    const vault = activeDb?.paths.localDir
    if (!vault || activeDb?.isClosed()) throw new Error('请先打开笔记库')
    const senderId = event.sender.id
    if (choose || !gitSelection || gitSelection.vault !== vault || gitSelection.senderId !== senderId) {
      const selected = await showOpenDialogSafe(event.sender, {
        title: '选择 Git 仓库或项目目录（可多选）',
        properties: ['openDirectory', 'multiSelections']
      })
      if (selected.canceled || !selected.filePaths.length || activeDb?.paths.localDir !== vault) return null
      gitSelection = { vault, senderId, roots: selected.filePaths }
    }
    const roots = gitSelection.roots
    const { collectGitDigest } = await import('./ai/gitDigest')
    const result = await collectGitDigest(roots, period)
    return activeDb?.paths.localDir === vault ? result : null
  })

  aiRuntime = registerAiIpcHandlers({
    handle,
    configStore,
    networkGuard,
    aiNetFetch,
    activeAiStreams,
    sendToAllWindows,
    vault: {
      getLocalDir: () =>
        activeDb && !activeDb.isClosed() ? activeDb.paths.localDir : app.getPath('userData'),
      isNoteLocked: (noteId) => {
        if (!activeDb || activeDb.isClosed()) return false
        return activeDb.getNoteLockFlag(noteId)
      },
      searchNotesFts: (query, limit = 30) => {
        if (!activeDb || activeDb.isClosed()) return []
        return activeDb
          .searchNotes(query, {})
          .filter((r) => !r.note.isLocked && r.note.noteKind !== 'secret')
          .slice(0, limit)
          .map((r) => ({ id: r.note.id, title: r.note.title, isLocked: r.note.isLocked, noteKind: r.note.noteKind }))
      },
      getNote: (noteId) => {
        if (!activeDb || activeDb.isClosed()) return null
        return activeDb.getUnlockedNoteContent(noteId)
      },
      listUnlockedNoteIds: () => {
        if (!activeDb || activeDb.isClosed()) return []
        return activeDb.listUnlockedNoteIds()
      },
      countUnlockedNotes: () => {
        if (!activeDb || activeDb.isClosed()) return 0
        return activeDb.countUnlockedNotes()
      },
      saveAttachment: (buffer, fileName, mimeType) => {
        if (!activeDb || activeDb.isClosed()) return null
        try {
          const att = activeDb.saveAttachmentBuffer(buffer, fileName, mimeType)
          return att?.relPath ? { relPath: att.relPath } : null
        } catch {
          return null
        }
      },
      workspaceAdapter: {
        searchNotes: (query, limit = 8) => {
          if (!activeDb || activeDb.isClosed()) return []
          return activeDb
            .searchNotes(query, {})
            .filter((r) => !r.note.isLocked && r.note.noteKind !== 'secret')
            .slice(0, limit)
            .map((r) => ({
              id: r.note.id,
              title: r.note.title,
              folderId: r.note.folderId,
              tags: r.note.tags.map((t) => t.name),
              updatedAt: r.note.updatedAt,
              isLocked: r.note.isLocked,
              isDeleted: r.note.isDeleted
            }))
        },
        listNotes: (limit = 10) => {
          if (!activeDb || activeDb.isClosed()) return []
          return activeDb
            .listNotes({})
            .filter((n) => !n.isLocked && n.noteKind !== 'secret')
            .slice(0, limit)
            .map((n) => ({
              id: n.id,
              title: n.title,
              folderId: n.folderId,
              tags: n.tags.map((t) => t.name),
              updatedAt: n.updatedAt,
              isLocked: n.isLocked,
              isDeleted: n.isDeleted
            }))
        },
        getNote: (noteId) => {
          if (!activeDb || activeDb.isClosed()) return null
          const n = activeDb.getNote(noteId)
          if (!n || n.isLocked || n.noteKind === 'secret' || n.isDeleted) return null
          return {
            id: n.id,
            title: n.title,
            folderId: n.folderId,
            tags: n.tags.map((t) => t.name),
            updatedAt: n.updatedAt,
            isLocked: n.isLocked,
            isDeleted: n.isDeleted,
            contentMd: n.contentMd
          }
        },
        listReminders: () => {
          if (!activeDb || activeDb.isClosed()) return []
          return activeDb.listReminders({ includeDone: false }).map((r) => ({
            id: r.id,
            title: r.title,
            status: r.isDone ? 'done' : r.isPaused ? 'paused' : 'pending',
            dueAt: r.remindAt
          }))
        },
        listFolders: () => {
          if (!activeDb || activeDb.isClosed()) return []
          return activeDb.listFolders().map((f) => ({
            id: f.id,
            name: f.name,
            parentId: f.parentId
          }))
        },
        listTags: () => {
          if (!activeDb || activeDb.isClosed()) return []
          return activeDb.listTags().map((t) => ({ name: t.name, count: t.noteCount ?? 0 }))
        },
        createNote: ({ title, contentMd, tags }) => {
          const db = requireDb()
          const note = db.createNote({ title, contentMd })
          for (const rawName of tags ?? []) {
            const clean = rawName.trim()
            if (!clean) continue
            const tag = db.createOrGetTag(clean)
            db.addTagToNote(note.id, tag.id)
          }
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [note.id], localSource: true })
          return { id: note.id, title: note.title }
        },
        appendToNote: ({ noteId, appendMd }) => {
          const db = requireDb()
          const prev = db.getNote(noteId)
          if (!prev || prev.isLocked || prev.noteKind === 'secret' || prev.isDeleted) return null
          const nextContent = prev.contentMd.trimEnd()
            ? `${prev.contentMd.trimEnd()}\n\n${appendMd}`
            : appendMd
          db.updateNote(noteId, { contentMd: nextContent })
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [noteId], localSource: true })
          return { prevContent: prev.contentMd }
        },
        updateNoteContent: ({ noteId, findText, replaceText }) => {
          const db = requireDb()
          const prev = db.getNote(noteId)
          if (!prev || prev.isLocked || prev.noteKind === 'secret' || prev.isDeleted || !findText || !prev.contentMd.includes(findText)) {
            return null
          }
          const nextContent = prev.contentMd.replace(findText, replaceText)
          db.updateNote(noteId, { contentMd: nextContent })
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [noteId], localSource: true })
          return { prevContent: prev.contentMd }
        },
        restoreNoteContent: (noteId, contentMd) => {
          if (!activeDb || activeDb.isClosed()) return false
          const prev = activeDb.getNote(noteId)
          if (!prev || prev.isLocked || prev.noteKind === 'secret') return false
          activeDb.updateNote(noteId, { contentMd })
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [noteId], localSource: true })
          return true
        },
        deleteNotePermanentlyOrTrash: (noteId) => {
          if (!activeDb || activeDb.isClosed()) return false
          const prev = activeDb.getNote(noteId)
          if (!prev || prev.isLocked || prev.noteKind === 'secret') return false
          activeDb.softDeleteNote(noteId)
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [noteId], localSource: true })
          return true
        },
        addTagsToNote: (noteId, tags) => {
          const db = requireDb()
          const prev = db.getNote(noteId)
          if (!prev || prev.isLocked || prev.noteKind === 'secret' || prev.isDeleted) return null
          const prevTagNames = prev.tags.map((t) => t.name)
          for (const rawName of tags) {
            const clean = rawName.trim()
            if (!clean) continue
            const tag = db.createOrGetTag(clean)
            db.addTagToNote(noteId, tag.id)
          }
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [noteId], localSource: true })
          return { prevTags: prevTagNames }
        },
        setNoteTags: (noteId, tags) => {
          if (!activeDb || activeDb.isClosed()) return false
          const prev = activeDb.getNote(noteId)
          if (!prev || prev.isLocked || prev.noteKind === 'secret') return false
          const wanted = new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))
          for (const existing of prev.tags) {
            if (!wanted.has(existing.name.toLowerCase())) {
              activeDb.removeTagFromNote(noteId, existing.id)
            }
          }
          for (const rawName of tags) {
            const clean = rawName.trim()
            if (!clean) continue
            const tag = activeDb.createOrGetTag(clean)
            activeDb.addTagToNote(noteId, tag.id)
          }
          activeSync?.notifyLocalChange()
          sendToAllWindows('vault:reloaded', { changedNoteIds: [noteId], localSource: true })
          return true
        },
        createReminder: ({ title, dueAt, note }) => {
          const db = requireDb()
          const item = db.createReminder({
            title,
            mode: dueAt ? 'scheduled' : 'todo',
            remindAt: dueAt ?? null,
            detail: note || ''
          })
          activeSync?.notifyLocalChange()
          sendToAllWindows('reminders:changed')
          return { id: item.id }
        },
        deleteReminder: (id) => {
          if (!activeDb || activeDb.isClosed()) return false
          const ok = activeDb.deleteReminder(id)
          if (ok) {
            activeSync?.notifyLocalChange()
            sendToAllWindows('reminders:changed')
          }
          return ok
        },
        listPlugins: () =>
          pluginStore.listPlugins().map((rec) => ({
            id: rec.manifest.id,
            name: rec.manifest.name,
            description: rec.manifest.description,
            kind: rec.manifest.kind,
            enabled: rec.enabled,
            aiGenerated: Boolean(rec.manifest.aiAppGenerated)
          })),
        installHtmlPlugin: ({ id, name, description, htmlSource, category, icon }) => {
          const ALLOWED_PLUGIN_ICONS = new Set([
            'braces', 'database', 'code', 'wand', 'hash', 'clock', 'table', 'terminal',
            'file-text', 'sparkles', 'camera', 'folder-search', 'wifi', 'ruler', 'inbox',
            'layout-grid', 'coffee', 'sticky-note', 'wallet', 'hourglass', 'package', 'quote',
            'image-plus', 'hard-drive'
          ])
          const safeCategory =
            category === 'developer' || category === 'data' || category === 'text' || category === 'format'
              ? category
              : 'format'
          const safeIcon = (icon && ALLOWED_PLUGIN_ICONS.has(icon) ? icon : 'sparkles') as PluginManifest['icon']
          const wasEnabled = pluginStore.isPluginEnabled(id)
          const installed = pluginStore.installAiHtmlApp(
            {
              id,
              name,
              shortName: name.slice(0, 8),
              version: '1.0.0',
              description: description || 'AI 对话生成的本地离线插件',
              category: safeCategory,
              icon: safeIcon,
              author: 'AI 生成'
            },
            htmlSource
          )
          const installedId = installed.installed.manifest.id
          syncPluginRuntime(installedId, wasEnabled)
          publishPluginCatalogChange()
          standalonePluginWindows.get(installedId)?.webToolView?.reload()
          return { id: installedId, name: installed.installed.manifest.name }
        },
        uninstallPlugin: (pluginId) => {
          if (!pluginId || pluginId.startsWith('builtin.')) return false
          try {
            pluginStore.uninstallPlugin(pluginId)
            publishPluginCatalogChange()
            return true
          } catch {
            return false
          }
        }
      }
    }
  })

  // Local & Online Plugin System (Built-in, .mvplugin.json, Boop .js scripts, Online Web Tools & Registries)
  handle('plugins:list', () => pluginStore.listPlugins())
  handle('plugins:move', (_e, move: PluginMove) => {
    const next = pluginStore.movePlugin(move)
    publishPluginCatalogChange()
    return next
  })
  handle('plugins:get-usage', () => pluginStore.getPluginUsage())
  handle(
    'plugins:run-script',
    (_e, scriptCode: string, input: string, timeoutMs?: number, runKey?: string) =>
      pluginScriptRunner.run(scriptCode, input, timeoutMs, runKey)
  )
  handle('plugins:cancel-script', (_e, runKey?: string) => pluginScriptRunner.cancel(runKey))
  handle(
    'plugins:set-state',
    (
      _e,
      id: string,
      patch: {
        enabled?: boolean
        pinned?: boolean
        repeatShortcutBehavior?: PluginRepeatShortcutBehavior
      }
    ) => {
      const wasEnabled = pluginStore.isPluginEnabled(id)
      const next = pluginStore.setPluginState(id, patch)
      syncPluginRuntime(id, wasEnabled)
      publishPluginCatalogChange()
      return next
    }
  )
  handle('plugins:list-custom-categories', () => pluginStore.listCustomCategories())
  handle('plugins:create-custom-category', (_e, name: string) => {
    const res = pluginStore.createCustomCategory(name)
    publishPluginCatalogChange()
    return res
  })
  handle('plugins:rename-custom-category', (_e, id: string, name: string) => {
    const res = pluginStore.renameCustomCategory(id, name)
    publishPluginCatalogChange()
    return res
  })
  handle('plugins:delete-custom-category', (_e, id: string) => {
    const res = pluginStore.deleteCustomCategory(id)
    publishPluginCatalogChange()
    return res
  })
  handle('plugins:set-plugin-custom-categories', (_e, pluginId: string, categoryIds: string[]) => {
    const next = pluginStore.setPluginCustomCategories(pluginId, categoryIds)
    publishPluginCatalogChange()
    return next
  })
  handle('plugins:set-custom-category-plugins', (_e, categoryId: string, pluginIds: string[]) => {
    const next = pluginStore.setCustomCategoryPlugins(categoryId, pluginIds)
    publishPluginCatalogChange()
    return next
  })
  handle('app:open-home', (e) => {
    const senderEntry = findStandalonePluginEntryBySender(e.sender)
    ensureMainWindow(true)
    sendMenuActionToMainWindow('open-home')
    if (senderEntry && senderEntry.pluginId === '__plugin-center__') {
      hideStandalonePluginWindow(senderEntry)
    }
    return true
  })
  handle('plugins:install-dialog', async (e) => {
    const parentWin =
      BrowserWindow.fromWebContents(e.sender) ??
      (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined)
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '安装本地插件 (.mvext.json、.mvplugin.json、Boop .js 或本地 HTML)',
      properties: ['openFile'],
      filters: [
        { name: 'MarkVault 插件 / 扩展包 / 本地 HTML', extensions: ['json', 'mvext.json', 'js', 'mjs', 'html', 'htm'] },
        { name: '本地 HTML 网页', extensions: ['html', 'htm'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = parentWin
      ? await dialog.showOpenDialog(parentWin, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (res.canceled || res.filePaths.length === 0) return null
    const installed = pluginStore.installFromFile(res.filePaths[0])
    publishPluginCatalogChange()
    return installed
  })
  handle('plugins:install-file', (_e, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('插件文件路径不能为空')
    }
    const installed = pluginStore.installFromFile(filePath.trim())
    const id = installed.installed.manifest.id
    syncPluginRuntime(id, false)
    publishPluginCatalogChange()
    return installed
  })
  handle('plugins:pick-local-html-file', async (e, defaultPath?: string) => {
    const parentWin =
      BrowserWindow.fromWebContents(e.sender) ??
      (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined)
    let resolvedDefaultPath: string | undefined
    if (typeof defaultPath === 'string' && defaultPath.trim()) {
      const candidate = resolveLocalHtmlTargetInput(defaultPath)
      if (candidate.ok) {
        resolvedDefaultPath = candidate.filePath
      } else {
        const cleanDir = path.dirname(defaultPath.trim().replace(/^["']|["']$/g, ''))
        if (cleanDir && fs.existsSync(cleanDir)) {
          resolvedDefaultPath = cleanDir
        }
      }
    }
    const dialogOpts: Electron.OpenDialogOptions = {
      title: '选择本地 HTML 网页文件',
      ...(resolvedDefaultPath ? { defaultPath: resolvedDefaultPath } : {}),
      properties: ['openFile'],
      filters: [
        { name: '本地 HTML 网页 (*.html, *.htm)', extensions: ['html', 'htm'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = parentWin
      ? await dialog.showOpenDialog(parentWin, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (res.canceled || res.filePaths.length === 0) return null
    return resolveLocalHtmlTargetInput(res.filePaths[0])
  })
  handle('plugins:resolve-local-html-target', (_e, rawInput: string) =>
    resolveLocalHtmlTargetInput(typeof rawInput === 'string' ? rawInput : '')
  )
  handle('plugins:install-manifest', (_e, manifest: PluginManifest) => {
    const wasEnabled = pluginStore.isPluginEnabled(manifest.id)
    const installed = pluginStore.installManifest(manifest)
    const openWin = standalonePluginWindows.get(installed.installed.manifest.id)
    if (openWin && !openWin.win.isDestroyed()) {
      openWin.win.setTitle(installed.installed.manifest.name)
    }
    syncPluginRuntime(installed.installed.manifest.id, wasEnabled)
    publishPluginCatalogChange()
    return installed
  })
  handle('plugins:rename-web', (_e, pluginId: string, name: string, shortName?: string) => {
    const res = pluginStore.renameWebPlugin(pluginId, name, shortName)
    const openWin = standalonePluginWindows.get(res.installed.manifest.id)
    if (openWin && !openWin.win.isDestroyed()) {
      openWin.win.setTitle(res.installed.manifest.name)
    }
    publishPluginCatalogChange()
    return res
  })
  handle(
    'plugins:install-ai-html-app',
    (_e, params: { manifest: PluginManifest; htmlSource: string }) => {
      const wasEnabled = pluginStore.isPluginEnabled(params?.manifest?.id ?? '')
      const installed = pluginStore.installAiHtmlApp(params.manifest, params.htmlSource)
      const installedId = installed.installed.manifest.id
      syncPluginRuntime(installedId, wasEnabled)
      publishPluginCatalogChange()
      standalonePluginWindows.get(installedId)?.webToolView?.reload()
      return installed
    }
  )
  handle('plugins:read-ai-html-app-source', (_e, pluginId: string) =>
    pluginStore.readAiHtmlAppSource(typeof pluginId === 'string' ? pluginId : '')
  )
  handle('plugins:list-ai-snapshots', (_e, pluginId: string) =>
    pluginStore.listAiExtensionSnapshots(typeof pluginId === 'string' ? pluginId : '')
  )
  handle('plugins:restore-ai-snapshot', (_e, pluginId: string, snapshotId: string) => {
    const id = typeof pluginId === 'string' ? pluginId : ''
    const sid = typeof snapshotId === 'string' ? snapshotId : ''
    const wasEnabled = pluginStore.isPluginEnabled(id)
    const restored = pluginStore.restoreAiExtensionSnapshot(id, sid)
    syncPluginRuntime(id, wasEnabled)
    publishPluginCatalogChange()
    standalonePluginWindows.get(id)?.webToolView?.reload()
    return restored
  })
  handle('plugins:get-active-note-for-sdk', () => {
    const avail = getPluginNoteAvailability()
    if (!avail.activeNoteId || avail.activeNoteLocked || !activeDb || activeDb.isClosed()) {
      return null
    }
    const note = activeDb.getNote(avail.activeNoteId)
    if (!note || note.isDeleted || note.isLocked || note.noteKind === 'secret') {
      return null
    }
    return {
      id: note.id,
      title: note.title,
      contentMd: note.contentMd.slice(0, 80_000),
      tags: note.tags.map((t) => t.name)
    }
  })
  const pluginSdkBridge = new PluginSdkBridgeService()
  const sdkBoundOwners = new Set<number>()
  const bindSdkOwnerLifecycle = (sender: Electron.WebContents) => {
    const ownerId = sender.id
    if (sdkBoundOwners.has(ownerId)) return
    sdkBoundOwners.add(ownerId)
    sender.once('destroyed', () => {
      sdkBoundOwners.delete(ownerId)
      pluginSdkBridge.revokeOwner(ownerId)
    })
  }
  handle('plugins:sdk-read-clipboard-image', async (e, pluginId: string) => {
    bindSdkOwnerLifecycle(e.sender)
    const rate = pluginSdkBridge.checkRate(e.sender.id, pluginId, 'readClipboardImage')
    if (!rate.allowed) {
      return { ok: false, dataUrl: null, error: '读取剪贴板图片过于频繁，请稍候再试' }
    }
    try {
      const readRes = await readSystemClipboardImage()
      if (readRes.status !== 'image' || readRes.img.isEmpty()) {
        return { ok: true, dataUrl: null }
      }
      const img = readRes.img
      const size = img.getSize()
      let outWidth = size.width
      let outHeight = size.height
      const MAX_SDK_IMAGE_CHARS = 6 * 1024 * 1024
      let dataUrl = `data:image/png;base64,${img.toPNG().toString('base64')}`
      if (dataUrl.length > MAX_SDK_IMAGE_CHARS) {
        dataUrl = `data:image/jpeg;base64,${img.toJPEG(88).toString('base64')}`
      }
      if (dataUrl.length > MAX_SDK_IMAGE_CHARS) {
        const resized = img.resize({ width: Math.max(320, Math.round(size.width * 0.6)) })
        const rsz = resized.getSize()
        outWidth = rsz.width
        outHeight = rsz.height
        dataUrl = `data:image/jpeg;base64,${resized.toJPEG(85).toString('base64')}`
      }
      if (dataUrl.length > MAX_SDK_IMAGE_CHARS) {
        return { ok: false, dataUrl: null, error: '剪贴板图片体积超过 6 MB 上限' }
      }
      return { ok: true, dataUrl, width: outWidth, height: outHeight }
    } catch {
      return { ok: false, dataUrl: null, error: '读取剪贴板图片失败' }
    }
  })
  handle('plugins:sdk-capture-region', async (e, pluginId: string) => {
    bindSdkOwnerLifecycle(e.sender)
    const rate = pluginSdkBridge.checkRate(e.sender.id, pluginId, 'captureRegion')
    if (!rate.allowed) {
      return { ok: false, error: '截图过于频繁，请稍候再试' }
    }
    return requireScreenshot().captureRegionForPluginSdk(e.sender)
  })
  handle(
    'plugins:sdk-ocr-image',
    async (
      e,
      pluginId: string,
      dataUrl: string,
      language: 'auto' | 'zh' | 'en' = 'auto'
    ) => {
      bindSdkOwnerLifecycle(e.sender)
      const rate = pluginSdkBridge.checkRate(e.sender.id, pluginId, 'ocrImage')
      if (!rate.allowed) {
        return { ok: false, text: '', lines: [], lineCount: 0, error: 'OCR 识别过于频繁，请稍候再试' }
      }
      if (
        typeof dataUrl !== 'string' ||
        !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) ||
        dataUrl.length > 8 * 1024 * 1024
      ) {
        return {
          ok: false,
          text: '',
          lines: [],
          lineCount: 0,
          error: '仅支持 8 MB 以内的 PNG / JPEG 图片'
        }
      }
      const safeLang: 'auto' | 'zh' | 'en' =
        language === 'zh' || language === 'en' ? language : 'auto'
      try {
        const res = await runWindowJob(e.sender, recognizeImage(dataUrl, safeLang))
        const text = typeof res?.text === 'string' ? res.text : ''
        const lines = Array.isArray(res?.regions)
          ? res.regions.map((r) => ({ text: r.text }))
          : text
            ? text.split(/\r?\n/).filter(Boolean).map((line) => ({ text: line }))
            : []
        return {
          ok: true,
          text,
          lines,
          lineCount: lines.length,
          engine: process.platform === 'darwin' ? 'macOS Vision' : 'Windows OCR'
        }
      } catch (err) {
        return {
          ok: false,
          text: '',
          lines: [],
          lineCount: 0,
          error: err instanceof Error ? err.message : '本地 OCR 识别失败'
        }
      }
    }
  )
  handle('plugins:sdk-pick-folder', async (e, pluginId: string) => {
    bindSdkOwnerLifecycle(e.sender)
    const rate = pluginSdkBridge.checkRate(e.sender.id, pluginId, 'pickFolder')
    if (!rate.allowed) {
      return { ok: false, error: '选择目录操作过于频繁，请稍候再试' }
    }
    const parentWin = BrowserWindow.fromWebContents(e.sender) ?? mainWindow ?? undefined
    const res = parentWin && !parentWin.isDestroyed()
      ? await dialog.showOpenDialog(parentWin, {
          title: '为 AI 扩展选择只读授权目录',
          buttonLabel: '只读授权此目录',
          properties: ['openDirectory']
        })
      : await dialog.showOpenDialog({
          title: '为 AI 扩展选择只读授权目录',
          buttonLabel: '只读授权此目录',
          properties: ['openDirectory']
        })
    if (res.canceled || !res.filePaths?.[0]) {
      return { ok: false, canceled: true }
    }
    return pluginSdkBridge.folders.registerScope(e.sender.id, pluginId, res.filePaths[0])
  })
  handle(
    'plugins:sdk-search-folder',
    async (
      e,
      pluginId: string,
      scopeId: string,
      options?: {
        query?: string
        mode?: 'name' | 'content'
        extensions?: string[]
        maxResults?: number
      }
    ) => {
      bindSdkOwnerLifecycle(e.sender)
      return pluginSdkBridge.folders.searchFolder(e.sender.id, pluginId, scopeId, options)
    }
  )
  handle(
    'plugins:sdk-read-folder-file',
    async (
      e,
      pluginId: string,
      scopeId: string,
      relativePath: string,
      maxChars?: number
    ) => {
      bindSdkOwnerLifecycle(e.sender)
      return pluginSdkBridge.folders.readFolderFile(
        e.sender.id,
        pluginId,
        scopeId,
        relativePath,
        maxChars
      )
    }
  )
  handle('plugins:stage-offline-preview', (_e, htmlSource: string) => {
    const html = typeof htmlSource === 'string' ? htmlSource.slice(0, 320 * 1024) : ''
    const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    offlineAppPreviewCache.set(token, html)
    if (offlineAppPreviewCache.size > 6) {
      const oldest = offlineAppPreviewCache.keys().next().value
      if (oldest) offlineAppPreviewCache.delete(oldest)
    }
    return token
  })
  handle('plugins:install-url', async (_e, url: string) => {
    const installed = await pluginStore.installFromUrl(url)
    publishPluginCatalogChange()
    return installed
  })
  handle(
    'plugins:resolve-official-update',
    (_e, id: string, choice: 'keep-custom' | 'install-copy' | 'replace-official') => {
      const next = pluginStore.resolveOfficialPluginUpdate(id, choice)
      publishPluginCatalogChange()
      return next
    }
  )
  handle('plugins:uninstall', (_e, id: string) => {
    const next = pluginStore.uninstallPlugin(id)
    configStore.clearWebToolCredentialsForPlugin(id)
    teardownPluginRuntime(id, 'uninstall')
    publishPluginCatalogChange()
    return next
  })
  handle('plugins:batch-action', (_e, pluginIds: string[], action: PluginBatchAction) => {
    const before = new Map(pluginStore.listPlugins().map(p => [p.manifest.id, p.enabled]))
    const res = pluginStore.batchPluginAction(pluginIds, action)
    for (const id of res.uninstalledIds ?? []) {
      configStore.clearWebToolCredentialsForPlugin(id)
      teardownPluginRuntime(id, 'uninstall')
    }
    if (action.type === 'enable' || action.type === 'disable') {
      for (const { manifest, enabled } of res.plugins) {
        const prev = before.get(manifest.id)
        if (prev !== undefined && prev !== enabled) syncPluginRuntime(manifest.id, prev)
      }
    }
    if (res.affected > 0) {
      publishPluginCatalogChange()
    }
    return res
  })
  handle('plugins:list-registries', () => pluginStore.listRegistries())
  handle('plugins:add-registry', (_e, name: string, url: string) =>
    pluginStore.addRegistry(name, url)
  )
  handle('plugins:remove-registry', (_e, id: string) => pluginStore.removeRegistry(id))
  handle('plugins:fetch-registry', (_e, url: string) => pluginStore.fetchRemoteRegistry(url))
  handle('plugins:export-dialog', async (e, id: string) => {
    const bundle = pluginStore.buildPluginExportBundle(id)
    const defaultName = `${sanitizeFileName(bundle.manifest.id)}.mvext.json`
    const parentWin =
      BrowserWindow.fromWebContents(e.sender) ??
      (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined)
    const saveOpts: Electron.SaveDialogOptions = {
      title: '导出 MarkVault 扩展分享包',
      defaultPath: defaultName,
      filters: [{ name: 'MarkVault 扩展分享包 (.mvext.json)', extensions: ['mvext.json', 'json'] }]
    }
    const res = parentWin
      ? await dialog.showSaveDialog(parentWin, saveOpts)
      : await dialog.showSaveDialog(saveOpts)
    if (res.canceled || !res.filePath) return null
    fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf8')
    return { filePath: res.filePath }
  })
  handle('plugins:open-dir', async () => {
    await shell.openPath(pluginStore.installedDir)
    return true
  })

  // Independent Standalone Plugin Windows (never wake mainWindow)
  const jsonDraftPath = path.join(app.getPath('userData'), 'json-workbench-draft.json')
  handle('plugins:read-json-draft', async () => {
    await jsonDraftWrite
    try {
      return await fs.promises.readFile(jsonDraftPath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  })
  handle('plugins:write-json-draft', (_e, contents: string | null) => {
    const write = jsonDraftWrite.then(async () => {
      if (contents === null) {
        await fs.promises.rm(jsonDraftPath, { force: true })
        return
      }
      if (typeof contents !== 'string') throw new Error('JSON 草稿格式无效')
      const tempPath = `${jsonDraftPath}.${process.pid}.tmp`
      try {
        await fs.promises.writeFile(tempPath, contents, { encoding: 'utf8', mode: 0o600 })
        await fs.promises.rename(tempPath, jsonDraftPath)
      } catch (error) {
        await fs.promises.rm(tempPath, { force: true }).catch(() => undefined)
        throw error
      }
    })
    jsonDraftWrite = write.catch(() => undefined)
    return write
  })
  const requireWorkbench = (sender: Electron.WebContents, ids: string[]) => {
    const entry = findStandalonePluginEntryBySender(sender)
    if (!entry || entry.hidden || !ids.includes(entry.pluginId) || !pluginStore.isPluginEnabled(entry.pluginId)) throw new Error('此工具当前不可用')
    return entry.pluginId
  }
  const runWindowJob = async <T>(
    sender: Electron.WebContents,
    work: (signal: AbortSignal) => Promise<T>,
    timeoutMs = 60_000,
    slot = 'default'
  ) => {
    const key = `${sender.id}:${slot}`
    cancelWorkbenchJob(sender.id, slot)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('操作超时')), timeoutMs)
    workbenchJobs.set(key, controller)
    try {
      return await work(controller.signal)
    } finally {
      clearTimeout(timeout)
      if (workbenchJobs.get(key) === controller) workbenchJobs.delete(key)
    }
  }
  const runWorkbenchJob = <T>(
    sender: Electron.WebContents,
    ids: string[],
    work: (signal: AbortSignal) => Promise<T>,
    timeoutMs?: number,
    slot = 'default'
  ) => {
    requireWorkbench(sender, ids)
    return runWindowJob(sender, work, timeoutMs, slot)
  }
  const requireWifiWindow = (sender: Electron.WebContents) => {
    const entry = findStandalonePluginEntryBySender(sender)
    if (!entry || entry.hidden || entry.pluginId !== WIFI_PASSWORD_PLUGIN_ID ||
        !pluginStore?.isPluginEnabled(WIFI_PASSWORD_PLUGIN_ID)) {
      throw new Error('此工具当前不可用')
    }
    return entry.win
  }
  handle('workbench:plugin-data-read', (e) =>
    getPluginDataStore(requireWorkbench(e.sender, privatePluginIds)).load()
  )
  handle('workbench:plugin-data-write', (e, data: unknown) => {
    const id = requireWorkbench(e.sender, privatePluginIds)
    if (!data || typeof data !== 'object') throw new Error('插件数据无效')
    getPluginDataStore(id).save(data)
  })
  handle('workbench:keep-awake-state', (e) => {
    requireWorkbench(e.sender, [awakeId])
    return getOrCreateKeepAwakeService().state()
  })
  handle('workbench:keep-awake-start', (e, request: AwakeRequest) => {
    requireWorkbench(e.sender, [awakeId])
    return getOrCreateKeepAwakeService().start(request)
  })
  handle('workbench:keep-awake-stop', (e) => {
    requireWorkbench(e.sender, [awakeId])
    return getOrCreateKeepAwakeService().stop()
  })
  handle('workbench:keep-awake-prefs', (e, stopOnBattery: boolean) => {
    requireWorkbench(e.sender, [awakeId])
    if (typeof stopOnBattery !== 'boolean') throw new Error('偏好无效')
    getPluginDataStore(awakeId).save({ stopOnBattery })
    return getOrCreateKeepAwakeService().setPrefs(stopOnBattery)
  })
  handle('workbench:save-card-zip', async (e, pages: Uint8Array[]) => {
    requireWorkbench(e.sender, ['builtin.text-card'])
    if (
      !Array.isArray(pages) ||
      !pages.length ||
      pages.length > 500 ||
      pages.some((p) => !(p instanceof Uint8Array)) ||
      pages.reduce((sum, p) => sum + p.byteLength, 0) > 128 * 1024 * 1024
    )
      throw new Error('卡片过多，请分段导出')
    const { filePath, canceled } = await dialog.showSaveDialog({
      defaultPath: '文字卡片.zip',
      filters: [{ name: 'ZIP', extensions: ['zip'] }]
    })
    if (!filePath || canceled) return false
    requireWorkbench(e.sender, ['builtin.text-card'])
    const { TextCardZip } = await import('./plugins/textCardZip')
    requireWorkbench(e.sender, ['builtin.text-card'])
    cardZip ??= new TextCardZip()
    await cardZip.save(pages, filePath)
    return true
  })

  const requireBox = (sender: Electron.WebContents) => {
    requireWorkbench(sender, [boxPluginId])
    return getOrCreateBoxService()
  }
  handle('workbench:box-state', (e) => requireBox(e.sender).state())
  handle('workbench:box-apply', (e, change: BoxChange) => requireBox(e.sender).apply(change))
  handle('workbench:box-image', (e, id: string) => requireBox(e.sender).image(id))
  handle('workbench:box-file-action', async (e, id: string, action: 'open' | 'reveal' | 'copy') => {
    const box = requireBox(e.sender)
    if (!['copy', 'open', 'reveal'].includes(action)) throw new Error('不支持的文件操作')
    const { path: file } = box.file(id)
    if (action === 'copy') {
      const write = () => {
        requireWorkbench(e.sender, [boxPluginId])
        return copyFilePathsToClipboard([file])
      }
      if (clipboardHistoryService) await clipboardHistoryService.runWithClipboardWriteLock(write)
      else await write()
    } else if (action === 'reveal') shell.showItemInFolder(file)
    else {
      const target = fs.realpathSync(file)
      if (
        !canDirectOpenSearchEntry({ path: target, kind: 'file' }, process.platform === 'darwin') ||
        /\.(?:lnk|url|desktop|webloc|hta|js|jse|wsf|wsh)$/i.test(target)
      ) {
        throw new Error('请在所在文件夹中确认后打开')
      }
      const error = await shell.openPath(target)
      if (error) throw new Error(error)
    }
    return true
  })
  ipcMain.on('workbench:box-drag', (e, id: string) => {
    if (!isAppRenderer(e)) return
    try {
      const { path: file, item } = requireBox(e.sender).file(id)
      const icon = item.thumbnail
        ? nativeImage.createFromDataURL(item.thumbnail).resize({ width: 32 })
        : createMarkVaultTrayIcon()
      e.sender.startDrag({ file, icon })
    } catch {
      /* A disappeared reference cannot start a native drag. */
    }
  })
  handle('workbench:box-export', async (e) => {
    requireWorkbench(e.sender, [boxPluginId])
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: '万能收纳盒.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (canceled || !filePath) return false
    const backup = requireBox(e.sender).exportJson()
    const tmp = filePath + '.tmp.' + randomUUID()
    try {
      await fs.promises.writeFile(tmp, backup, { flag: 'wx', mode: 0o600 })
      requireWorkbench(e.sender, [boxPluginId])
      await fs.promises.rename(tmp, filePath)
    } catch (error) {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined)
      throw error
    }
    return true
  })
  handle('workbench:box-import', async (e) => {
    requireWorkbench(e.sender, [boxPluginId])
    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (canceled || !filePaths.length) return null
    requireWorkbench(e.sender, [boxPluginId])
    const stat = await fs.promises.lstat(filePaths[0])
    if (!stat.isFile() || stat.size > loadPluginService('universalBoxService').MAX_BOX_BACKUP) throw new Error('请选择不超过 128 MiB 的收纳盒备份')
    const raw = await fs.promises.readFile(filePaths[0], 'utf8')
    return requireBox(e.sender).importJson(raw)
  })

  handle('workbench:ledger-read', (e, year: number, end?: number) => {
    requireWorkbench(e.sender, ['builtin.smart-ledger'])
    return getOrCreateLedgerService().read(year, end)
  })
  handle('workbench:ledger-backup', (e) => {
    requireWorkbench(e.sender, ['builtin.smart-ledger'])
    return getOrCreateLedgerService().backup()
  })
  handle('workbench:ledger-apply', (e, change: LedgerPatch) => {
    requireWorkbench(e.sender, ['builtin.smart-ledger'])
    getOrCreateLedgerService().apply(change)
  })

  function stickySender(sender: Electron.WebContents) {
    const owner = sticky?.owner(sender)
    if (!owner) requireWorkbench(sender, [stickyId])
    if (!pluginStore.isPluginEnabled(stickyId)) throw new Error('桌面便签已停用')
    return owner
  }
  handle('sticky:state', (e) => {
    const id = stickySender(e.sender)
    return getOrCreateSticky().state(id)
  })
  handle('sticky:action', async (e, a: StickyAction) => {
    const id = stickySender(e.sender)
    if (id && (!('id' in a) || a.id !== id || !['copy', 'note', 'update', 'archive', 'delete'].includes(a.type)))
      throw new Error('不可操作其他便签')
    const service = getOrCreateSticky()
    if (a.type === 'note' || a.type === 'copy') {
      const current = service.state(id).notes.find((n) => n.id === a.id)
      if (!current) throw new Error('便签已移除')
      if (a.type === 'copy') {
        const write = () => writeSystemClipboardText(current.text)
        if (
          !(await (clipboardHistoryService ? clipboardHistoryService.runWithClipboardWriteLock(write) : write()))
        )
          throw new Error('复制失败')
      } else
        await runDbWrite(() => {
          const note = requireDb().createNote({
            title: current.text.split('\n')[0].trim().slice(0, 60) || '桌面便签',
            contentMd: current.text
          })
          activeSync?.notifyLocalChange()
          notifyPeerWindowsOnLocalVaultWrite(e.sender, { changedNoteIds: [note.id] })
        })
    } else {
      service.act(a)
      if (a.type === 'restore')
        new PluginJsonStore(app.getPath('userData'), 'sticky-restore', () => false).save(a.enabled === true)
    }
    return service.state(id)
  })

  function requireShelf(sender: Electron.WebContents) {
    if (!shelfWindow || shelfWindow.isDestroyed() || shelfWindow.webContents !== sender)
      requireWorkbench(sender, [shelfId])
    if (!pluginStore.isPluginEnabled(shelfId)) throw new Error('中转站已停用')
    return getOrCreateShelf()
  }
  handle('workbench:file-shelf-add-paths', (e, paths: string[]) => {
    requireShelf(e.sender).addPaths(paths)
    const view = shelfView()
    broadcastShelf(view)
    return view
  })
  handle('shelf:attachments', (e, ids: string[]) => {
    requireWorkbench(e.sender, [shelfId])
    return requireShelf(e.sender).attachments(ids)
  })
  handle('shelf:action', async (e, a: ShelfAction) => {
    const service = requireShelf(e.sender)
    switch (a.type) {
      case 'stage':
        service.stage(a.value, a.kind)
        break
      case 'clear':
        service.clear()
        break
      case 'undo':
        service.undo()
        break
      case 'remove':
        service.remove(a.ids)
        break
      case 'copy': {
        const paths = service.paths(a.ids)
        if (!paths.length) throw new Error('文件不存在')
        const write = () => {
          requireShelf(e.sender)
          return copyFilePathsToClipboard(paths)
        }
        if (clipboardHistoryService) await clipboardHistoryService.runWithClipboardWriteLock(write)
        else await write()
        break
      }
      case 'zip':
        await service.zip(a.ids)
        break
      case 'save-zip': {
        const result = await dialog.showSaveDialog({
          defaultPath: '中转文件.zip',
          filters: [{ name: 'ZIP', extensions: ['zip'] }]
        })
        if (result.filePath && !result.canceled && service === shelf) await service.zip(a.ids, result.filePath)
        break
      }
      case 'dock':
        openShelfWindow()
        break
      case 'undock':
        releaseShelfWindow(true)
        break
      case 'close': {
        const last = shelfView()
        releaseShelfWindow(true)
        return last
      }
      case 'collapse':
        if (shelfSettings().load().autoCollapse) placeShelf(true)
        break
      case 'expand':
        placeShelf(false)
        break
      case 'prefs': {
        const p = { ...shelfSettings().load() }
        for (const k of ['left', 'autoCollapse', 'autoRemove', 'grouped'] as const)
          if (typeof a.patch[k] === 'boolean') p[k] = a.patch[k]!
        shelfSettings().save(p)
        placeShelf(false)
        break
      }
    }
    if (shelf !== service) throw new Error('中转站已关闭')
    const view = shelfView()
    if (a.type !== 'state') broadcastShelf(view)
    return view
  })
  ipcMain.on('shelf:drag', (e, ids: string[]) => {
    if (!isAppRenderer(e)) return
    try {
      const service = requireShelf(e.sender)
      const files = service.paths(ids)
      if (files.length) {
        e.sender.startDrag({ file: files[0], files, icon: service.icon(files[0]) })
        if (service === shelf && shelfSettings().load().autoRemove) service.removeDragged(files)
      }
      if (service === shelf) broadcastShelf(shelfView())
    } catch {
      if (shelf) broadcastShelf(shelfView())
    }
  })

  function requireRuler(sender: Electron.WebContents) {
    if (!ruler?.owner(sender)) requireWorkbench(sender, [rulerId])
    if (!pluginStore.isPluginEnabled(rulerId)) throw new Error('标尺已停用')
    return getOrCreateRuler()
  }
  handle('ruler:state', (e) => requireRuler(e.sender).state())
  handle('ruler:action', async (e, a: RulerAction) => {
    const service = requireRuler(e.sender)
    if (a.type === 'copy') {
      if (typeof a.value !== 'string' || a.value.length > 1024) throw new Error('读数无效')
      const write = () => writeSystemClipboardText(a.value)
      if (!(await (clipboardHistoryService ? clipboardHistoryService.runWithClipboardWriteLock(write) : write())))
        throw new Error('复制失败')
    } else if (a.type === 'pin' || a.type === 'copy-image') {
      if (
        !service.owner(e.sender) ||
        !a.value.startsWith('data:image/png;base64,') ||
        a.value.length > 32 * 1024 * 1024
      )
        throw new Error('图片无效或过大')
      const ok =
        a.type === 'pin'
          ? screenshotService?.pinImage({ dataUrl: a.value })
          : await screenshotService?.copyDataUrlToClipboard(a.value)
      if (!ok) throw new Error('导出失败')
    } else await service.act(a)
    if (ruler !== service) throw new Error('标尺已关闭')
    return service.state()
  })

  handle('workbench:window-layout', async (e, action?: LayoutAction) => {
    requireWorkbench(e.sender, [wmId])
    const wm = getOrCreateWM()
    if (action) {
      await wm.act(action)
      if (windowMgr !== wm) throw new Error('窗口管理已停用')
      if (action.type === 'settings' && action.patch.bindings) {
        wmPreference().save(Object.keys(action.patch.bindings).length > 0)
      }
    }
    return wm.state()
  })

  handle('workbench:wifi-current', (e) =>
    runWorkbenchJob(e.sender, [WIFI_PASSWORD_PLUGIN_ID], async (signal) => {
      const { getCurrentWifi } = await import('./plugins/wifiService')
      requireWifiWindow(e.sender)
      const info = await getCurrentWifi(signal)
      requireWifiWindow(e.sender)
      return info
    }, 6000, 'wifi-current')
  )
  handle('workbench:wifi-profiles', (e) =>
    runWorkbenchJob(e.sender, [WIFI_PASSWORD_PLUGIN_ID], async (signal) => {
      requireWifiWindow(e.sender)
      const { listWindowsWifiProfiles } = await import('./plugins/wifiService')
      const list = await listWindowsWifiProfiles(signal)
      requireWifiWindow(e.sender)
      return list
    }, 5000, 'wifi-profiles')
  )
  handle('workbench:wifi-password', (e, ssid: unknown, profileName?: unknown) =>
    runWorkbenchJob(e.sender, [WIFI_PASSWORD_PLUGIN_ID], async (signal) => {
      requireWifiWindow(e.sender)
      if (typeof ssid !== 'string') return { status: 'error' as const }
      const { getWindowsWifiPassword } = await import('./plugins/wifiService')
      const safeProfile = typeof profileName === 'string' && profileName.trim() ? profileName : undefined
      const result = await getWindowsWifiPassword(ssid, signal, safeProfile)
      requireWifiWindow(e.sender)
      return result
    }, 5000, 'wifi-password')
  )
  handle('workbench:wifi-open', async (e, page: unknown) => {
    if (page !== 'viewer' && page !== 'settings') return false
    requireWifiWindow(e.sender)
    const { openWifiPage } = await import('./plugins/wifiService')
    const win = requireWifiWindow(e.sender)
    if (!win.isVisible() || !win.isFocused()) return false
    return openWifiPage(page, shell)
  })
  handle('workbench:request', (e, input: ApiWorkbenchRequest) =>
    runWorkbenchJob(e.sender, ['builtin.api-client'], async (signal) => {
      const { sendWorkbenchRequest } = await import('./plugins/workbenchService')
      return sendWorkbenchRequest(input, signal)
    })
  )
  const recognizeImage = (dataUrl: string, language: 'auto' | 'zh' | 'en') =>
    async (signal: AbortSignal) => {
      const { recognizeWorkbenchImage } = await import('./plugins/workbenchService')
      return recognizeWorkbenchImage(dataUrl, language, app.getAppPath(), app.isPackaged ? process.resourcesPath : null, signal)
    }
  handle('ai:ocr', (e, dataUrl: string) => {
    if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) {
      throw new Error('请在主窗口使用图片识别')
    }
    return runWindowJob(e.sender, recognizeImage(dataUrl, 'auto'))
  })
  handle('workbench:ocr', (e, dataUrl: string, language: 'auto' | 'zh' | 'en') =>
    runWorkbenchJob(e.sender, ['builtin.ocr-tool'], recognizeImage(dataUrl, language))
  )
  const requireOcrOwnerAllowHidden = (sender: Electron.WebContents) => {
    const entry = findStandalonePluginEntryBySender(sender)
    if (!entry || entry.pluginId !== 'builtin.ocr-tool' || !pluginStore.isPluginEnabled('builtin.ocr-tool')) {
      throw new Error('此工具当前不可用')
    }
    return entry.pluginId
  }
  handle('workbench:ocr-cache-put', (e, key: string, dataUrl: string) => {
    requireOcrOwnerAllowHidden(e.sender)
    return ocrSessionStore?.putImageDataUrl(key, dataUrl) ?? { ok: false, bytes: 0 }
  })
  handle('workbench:ocr-cache-get', async (e, key: string) => {
    requireOcrOwnerAllowHidden(e.sender)
    return (await ocrSessionStore?.getImageDataUrl(key)) ?? null
  })
  handle('workbench:ocr-cache-verify', (e, key: string) => {
    requireOcrOwnerAllowHidden(e.sender)
    return ocrSessionStore?.verifyReadable(key) ?? false
  })
  handle('workbench:ocr-cache-delete', (_e, keys: string[]) => {
    if (Array.isArray(keys)) {
      ocrSessionStore?.deleteKeys(keys)
    }
  })
  handle(
    'workbench:folder-search',
    (e, query: string, directory: string | null, optionsOrForce?: FolderSearchOptions | boolean) =>
      runWorkbenchJob(
        e.sender,
        [FOLDER_SEARCH_PLUGIN_ID],
        async (signal) => {
          const { searchPaths } = await import('./plugins/folderSearchService')
          const opts: FolderSearchOptions =
            typeof optionsOrForce === 'boolean'
              ? { forceRefresh: optionsOrForce }
              : optionsOrForce && typeof optionsOrForce === 'object'
                ? optionsOrForce
                : {}
          return searchPaths(query, directory, signal, opts)
        },
        15_000,
        'search'
      )
  )
  handle(
    'workbench:folder-search-list-dir',
    (e, targetPath: string, options?: FolderDirectoryListOptions) =>
      runWorkbenchJob(
        e.sender,
        [FOLDER_SEARCH_PLUGIN_ID],
        async (signal) => {
          const { listDirectoryEntries } = await import('./plugins/folderSearchService')
          const opts: FolderDirectoryListOptions =
            options && typeof options === 'object' ? options : {}
          return listDirectoryEntries(targetPath, signal, opts)
        },
        15_000,
        'search'
      )
  )
  handle(
    'workbench:folder-search-resolve-path',
    async (e, rawInput: string): Promise<FolderPathResolveResult> => {
      requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
      const { resolveDirectPath } = await import('./plugins/folderSearchService')
      return resolveDirectPath(rawInput)
    }
  )
  handle(
    'workbench:folder-search-prewarm',
    async (e, directory: string | null): Promise<boolean> => {
      requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
      const { prewarmFolderSearchScope } = await import('./plugins/folderSearchService')
      return prewarmFolderSearchScope(typeof directory === 'string' && directory.trim() ? directory : null)
    }
  )
  handle('workbench:folder-search-quick-scopes', async (e): Promise<FolderSearchQuickScope[]> => {
    requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
    const scopes: FolderSearchQuickScope[] = [{ id: 'system', label: '全系统', path: null, kind: 'system' }]
    const vaultRoot = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
    if (vaultRoot) {
      scopes.push({ id: 'vault', label: '笔记库', path: vaultRoot, kind: 'folder' })
    }
    const candidates: Array<{ id: FolderSearchQuickScope['id']; label: string; name: 'desktop' | 'downloads' | 'documents' | 'home' }> = [
      { id: 'desktop', label: '桌面', name: 'desktop' },
      { id: 'downloads', label: '下载', name: 'downloads' },
      { id: 'documents', label: '文档', name: 'documents' }
    ]
    for (const c of candidates) {
      try {
        const dirPath = app.getPath(c.name)
        if (!dirPath) continue
        const st = await fs.promises.stat(dirPath).catch(() => null)
        if (st?.isDirectory()) {
          scopes.push({ id: c.id, label: c.label, path: dirPath, kind: 'folder' })
        }
      } catch {
        // ignore missing OS path
      }
    }
    try {
      const { listFolderSearchVolumeScopes } = await import('./plugins/folderSearchService')
      const volumeScopes = await listFolderSearchVolumeScopes()
      const seenPaths = new Set(
        scopes
          .map((s) => s.path?.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase())
          .filter(Boolean)
      )
      for (const vol of volumeScopes) {
        const norm = vol.path?.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
        if (norm && seenPaths.has(norm)) continue
        if (norm) seenPaths.add(norm)
        scopes.push(vol)
      }
    } catch {
      // ignore volume enumeration error
    }
    return scopes
  })
  handle('workbench:folder-search-open-terminal', async (e, entryPath: string): Promise<boolean> => {
    requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
    if (typeof entryPath !== 'string' || !entryPath.trim()) {
      throw new Error('路径无效')
    }
    const normalized = path.normalize(entryPath)
    const st = await fs.promises.stat(normalized).catch(() => null)
    if (!st) throw new Error('目标文件或目录已移动或无法访问')
    const targetDir = st.isDirectory() ? normalized : path.dirname(normalized)
    if (process.platform === 'darwin') {
      await new Promise<void>((resolve, reject) => {
        execFile('/usr/bin/open', ['-a', 'Terminal', targetDir], (err) => (err ? reject(err) : resolve()))
      })
      return true
    }
    if (process.platform === 'win32') {
      const powershell = resolveWindowsPowerShellPath()
      const spawned = await new Promise<boolean>((resolve) => {
        const child = spawn(
          powershell,
          ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process cmd.exe -WorkingDirectory $env:MV_TERM_DIR'],
          {
            env: { ...process.env, MV_TERM_DIR: targetDir },
            detached: true,
            stdio: 'ignore',
            windowsHide: true
          }
        )
        let settled = false
        child.once('error', () => {
          if (!settled) {
            settled = true
            resolve(false)
          }
        })
        child.once('spawn', () => {
          if (!settled) {
            settled = true
            child.unref()
            resolve(true)
          }
        })
      })
      if (!spawned) {
        const openErr = await shell.openPath(targetDir)
        if (openErr) throw new Error(`无法打开终端或目录：${openErr}`)
      }
      return true
    }
    const openErr = await shell.openPath(targetDir)
    if (openErr) throw new Error(`无法打开目录：${openErr}`)
    return true
  })
  handle(
    'workbench:folder-search-read-text',
    async (e, filePath: string): Promise<{ name: string; content: string }> => {
      requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
      if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('文件路径无效')
      const normalized = path.normalize(filePath)
      const st = await fs.promises.stat(normalized).catch(() => null)
      if (!st || !st.isFile()) throw new Error('文件已移动或无法读取')
      if (st.size > 2 * 1024 * 1024) throw new Error('文件超过 2 MiB，请直接用外部应用打开')
      const buf = await fs.promises.readFile(normalized)
      let content: string
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(buf)
      } catch {
        content = new TextDecoder('gb18030').decode(buf)
      }
      return { name: path.basename(normalized), content }
    }
  )
  handle('workbench:folder-search-choose-directory', async (e) => {
    requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
    const result = await showOpenDialogSafe(e.sender, {
      title: '选择目录',
      properties: ['openDirectory']
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  handle('workbench:folder-search-open', async (e, entryPath: string, mode: FolderSearchOpenMode = 'default') => {
    requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
    const { getSearchPathKind } = await import('./plugins/folderSearchService')
    const kind = await getSearchPathKind(entryPath)
    if (!kind) throw new Error('文件或文件夹已移动或无法访问')
    const isMac = process.platform === 'darwin'
    const isPackage = isMacPackagePath(entryPath, isMac)
    const normalized = path.normalize(entryPath)
    const revealPath =
      normalized === '/' || /^[a-zA-Z]:[\\/]?$/.test(normalized)
        ? /^[a-zA-Z]:/.test(normalized)
          ? `${normalized.slice(0, 2)}\\`
          : '/'
        : normalized.replace(/[\\/]+$/, '') || normalized
    if (mode === 'reveal') {
      shell.showItemInFolder(revealPath)
      return
    }
    if (kind === 'folder' && !isPackage) {
      if (await shell.openPath(entryPath)) throw new Error('无法打开该文件夹')
      return
    }
    if (mode === 'open' && canDirectOpenSearchEntry({ path: entryPath, kind }, isMac)) {
      const openErr = await shell.openPath(entryPath)
      if (openErr) throw new Error(`无法使用默认应用打开文件：${openErr}`)
      return
    }
    shell.showItemInFolder(revealPath)
  })
  handle('workbench:folder-search-check-paths', async (e, paths: string[]): Promise<PathExistenceCheck[]> => {
    requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
    if (!Array.isArray(paths) || paths.length > 16) throw new Error('路径数量超出限制')
    const { getSearchPathKind } = await import('./plugins/folderSearchService')
    return Promise.all(
      paths.map(async (p) => {
        const str = typeof p === 'string' ? p : ''
        const kind = str ? await getSearchPathKind(str) : null
        return { path: str, exists: kind !== null, kind }
      })
    )
  })

  // Disk Space Analyzer & Cleaner (builtin.disk-analyzer)
  handle('workbench:disk-volumes', async (e) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const svc = await getOrCreateDiskAnalyzerService()
    return svc.listVolumes()
  })
  handle('workbench:disk-quick-locations', async (e) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const svc = await getOrCreateDiskAnalyzerService()
    const vaultRoot = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
    return svc.listQuickLocations(vaultRoot)
  })
  handle('workbench:disk-choose-directory', async (e) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const result = await showOpenDialogSafe(e.sender, {
      title: '选择要分析的文件夹',
      properties: ['openDirectory']
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  handle('workbench:disk-scan', async (e, targetPath: string, clientScanId?: string) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const svc = await getOrCreateDiskAnalyzerService()
    const sender = e.sender
    const ownerId = sender.id
    const onDestroyed = () => {
      svc.cancelScan(undefined, ownerId)
    }
    sender.once('destroyed', onDestroyed)
    try {
      return await svc.startScan(
        targetPath,
        (progress) => {
          if (!sender.isDestroyed()) {
            sender.send('workbench:disk-scan-progress', progress)
          }
        },
        ownerId,
        typeof clientScanId === 'string' ? clientScanId : undefined
      )
    } finally {
      if (!sender.isDestroyed()) {
        sender.removeListener('destroyed', onDestroyed)
      }
    }
  })
  handle('workbench:disk-scan-cancel', async (e, scanId?: string) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const svc = await getOrCreateDiskAnalyzerService()
    return svc.cancelScan(typeof scanId === 'string' ? scanId : undefined, e.sender.id)
  })
  handle('workbench:disk-delete', async (e, paths: string[], mode: DiskDeleteMode) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const svc = await getOrCreateDiskAnalyzerService()
    const vaultRoot = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
    return svc.deleteTargets(paths, mode, vaultRoot)
  })
  handle('workbench:disk-open-item', async (e, targetPath: string, mode: DiskOpenItemMode) => {
    requireWorkbench(e.sender, [DISK_ANALYZER_PLUGIN_ID])
    const svc = await getOrCreateDiskAnalyzerService()
    return svc.openItem(targetPath, mode)
  })
  handle('workbench:read-comparable-file', async (e, filePath: string): Promise<{ name: string; content: string }> => {
    requireWorkbench(e.sender, ['builtin.document-diff'])
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('文件路径无效')
    }
    const normalized = path.normalize(filePath)
    if (!isComparableDocumentPath(normalized)) {
      throw new Error('仅支持对比 Markdown (.md)、TXT (.txt) 或 Word (.docx) 文档')
    }
    let st: fs.Stats
    try {
      st = await fs.promises.stat(normalized)
    } catch {
      throw new Error('文件已移动、删除或无法访问')
    }
    if (!st.isFile()) {
      throw new Error('目标不是可读取的普通文件')
    }
    const name = path.basename(normalized)
    if (/\.docx$/i.test(name)) {
      if (st.size > 8 * 1024 * 1024) throw new Error('Word 文件超过 8 MiB 上限')
      const buf = await fs.promises.readFile(normalized)
      const { extractDocxTextForWorkbench } = await import('./plugins/officeBridge')
      const content = await extractDocxTextForWorkbench(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
      if (content.length > 2 * 1024 * 1024) throw new Error('文档正文超出 2 Mi 字符上限')
      return { name, content }
    }
    if (st.size > 2 * 1024 * 1024) throw new Error('文本文件超过 2 MiB 上限')
    const content = await fs.promises.readFile(normalized, 'utf8')
    if (content.length > 2 * 1024 * 1024) throw new Error('文本超出 2 Mi 字符上限')
    return { name, content }
  })
  handle(
    'workbench:folder-search-preview',
    (e, entryPath: string, focusLine?: number): Promise<FolderSearchPreviewResult> =>
      runWorkbenchJob(
        e.sender,
        [FOLDER_SEARCH_PLUGIN_ID],
        async (signal) => {
          if (typeof entryPath !== 'string' || !entryPath.trim()) {
            throw new Error('文件路径无效')
          }
          const normalized = path.normalize(entryPath)
          const previewKind = getSearchPreviewKind({ path: normalized, kind: 'file' })
          if (!previewKind) {
            throw new Error('当前仅支持预览常见图片与文本/代码/配置文件')
          }
          let st: fs.Stats
          try {
            st = await fs.promises.stat(normalized)
          } catch {
            throw new Error('文件已移动或无法访问')
          }
          if (signal.aborted) throw new Error('已取消预览')
          if (!st.isFile()) throw new Error('目标不是普通文件')
          const name = path.basename(normalized)

          if (previewKind === 'image') {
            if (st.size > 16 * 1024 * 1024) {
              throw new Error('图片超过 16 MiB 预览上限，请直接定位或用默认应用打开')
            }
            const buf = await fs.promises.readFile(normalized)
            if (signal.aborted) throw new Error('已取消预览')
            if (/\.svg$/i.test(name)) {
              const dataUrl = `data:image/svg+xml;base64,${buf.toString('base64')}`
              return {
                kind: 'image',
                path: normalized,
                name,
                dataUrl,
                width: 0,
                height: 0,
                bytes: st.size,
                truncated: false
              }
            }
            const img = nativeImage.createFromBuffer(buf)
            if (img.isEmpty()) throw new Error('无法解码该图片文件')
            const origSize = img.getSize()
            const maxEdge = 960
            const scaled = Math.max(origSize.width, origSize.height) > maxEdge
            const thumb = scaled
              ? img.resize(
                  origSize.width >= origSize.height
                    ? { width: maxEdge }
                    : { height: maxEdge }
                )
              : img
            const dataUrl = `data:image/jpeg;base64,${thumb.toJPEG(82).toString('base64')}`
            return {
              kind: 'image',
              path: normalized,
              name,
              dataUrl,
              width: origSize.width,
              height: origSize.height,
              bytes: st.size,
              truncated: scaled
            }
          }

          // Text/code preview: if a target line is requested (grep hit) and file is <= 2 MiB,
          // extract a clean window around that line; otherwise read only first 24 KiB chunk.
          const MAX_PREVIEW_BYTES = 24 * 1024
          const requestedLine =
            typeof focusLine === 'number' && Number.isFinite(focusLine) && focusLine >= 1
              ? Math.floor(focusLine)
              : undefined
          if (requestedLine && st.size <= 2 * 1024 * 1024 && st.size > MAX_PREVIEW_BYTES) {
            const full = await fs.promises.readFile(normalized, 'utf8')
            if (signal.aborted) throw new Error('已取消预览')
            const allLines = full.split('\n')
            const startIdx = Math.max(0, requestedLine - 40)
            const endIdx = Math.min(allLines.length, requestedLine + 80)
            const slice = allLines.slice(startIdx, endIdx).join('\n').slice(0, MAX_PREVIEW_BYTES)
            return {
              kind: 'text',
              path: normalized,
              name,
              text: slice,
              bytes: st.size,
              truncated: startIdx > 0 || endIdx < allLines.length,
              startLine: startIdx + 1,
              focusLine: requestedLine
            }
          }

          const fh = await fs.promises.open(normalized, 'r')
          try {
            const toRead = Math.min(st.size, MAX_PREVIEW_BYTES)
            const buf = Buffer.alloc(toRead)
            const { bytesRead } = await fh.read(buf, 0, toRead, 0)
            if (signal.aborted) throw new Error('已取消预览')
            const text = buf.subarray(0, bytesRead).toString('utf8').replace(/\uFFFD$/, '')
            return {
              kind: 'text',
              path: normalized,
              name,
              text,
              bytes: st.size,
              truncated: st.size > MAX_PREVIEW_BYTES,
              startLine: 1,
              focusLine: requestedLine
            }
          } finally {
            await fh.close().catch(() => undefined)
          }
        },
        8_000,
        'preview'
      )
  )
  handle(
    'workbench:folder-search-insert-attachment',
    async (e, filePath: string, requestId?: string) => {
      requireWorkbench(e.sender, [FOLDER_SEARCH_PLUGIN_ID])
      if (typeof filePath !== 'string' || !filePath.trim()) {
        return { ok: false, status: 'unavailable', error: '文件路径无效' }
      }
      const normalized = path.normalize(filePath)
      const isMac = process.platform === 'darwin'
      if (!isAttachableSearchEntry({ path: normalized, kind: 'file' }, isMac)) {
        return { ok: false, status: 'unavailable', error: '应用包或可执行文件不支持作为笔记附件插入' }
      }
      let st: fs.Stats
      try {
        st = await fs.promises.stat(normalized)
      } catch {
        return { ok: false, status: 'unavailable', error: '文件已移动或无法访问' }
      }
      if (!st.isFile()) {
        return { ok: false, status: 'unavailable', error: '仅支持将普通文件作为附件插入' }
      }
      if (st.size > 20 * 1024 * 1024) {
        return { ok: false, status: 'unavailable', error: '文件超过 20 MiB 附件上限' }
      }
      const buf = await fs.promises.readFile(normalized)
      const fileName = path.basename(normalized)
      const ext = path.extname(fileName).toLowerCase()
      const mimeMap: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
        '.pdf': 'application/pdf',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.csv': 'text/csv',
        '.txt': 'text/plain',
        '.md': 'text/markdown',
        '.json': 'application/json'
      }
      const mimeType = mimeMap[ext] ?? 'application/octet-stream'
      const asImage = mimeType.startsWith('image/')
      const currentVault = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
      const res = await pluginWriteback.insertAttachmentWithConfirm({
        requestId,
        buffer: buf,
        fileName,
        mimeType,
        altText: fileName,
        asImage,
        currentVaultPath: currentVault,
        sessionUnlocked: lockSessionUnlocked,
        verifyNote: verifyActiveDbNoteState,
        findExistingBySha256: (sha256) =>
          activeDb && !activeDb.isClosed() ? activeDb.findAttachmentBySha256(sha256) : null,
        saveAttachment: async (buffer, name, mime) => {
          if (!activeDb || activeDb.isClosed()) return null
          return runDbWrite(() => {
            const att = requireDb().saveAttachmentBuffer(buffer, name, mime)
            activeSync?.notifyLocalChange()
            return { id: att.id, relPath: att.relPath }
          })
        },
        rollbackUnreferencedAttachment: async (attachmentId) => {
          if (!activeDb || activeDb.isClosed()) return
          await runDbWrite(() => {
            if (activeDb && !activeDb.isClosed()) {
              activeDb.deleteAttachmentIfUnreferenced(attachmentId)
            }
          })
        },
        sendToRenderer: (req) => {
          const win = ensureMainWindow(true)
          if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
          win.webContents.send('plugin-window:insert-request', req)
          return true
        }
      })
      if (res.ok) clearStandalonePluginBackgroundFlags()
      return res
    }
  )
  handle('workbench:beautify-size', (e, header: Uint8Array) => {
    requireWorkbench(e.sender, ['builtin.screenshot-beautifier'])
    if (!(header instanceof Uint8Array) || header.length > 1024 * 1024) throw new Error('图片头无效')
    return parseImageDimensions(Buffer.from(header), '')
  })
  handle('workbench:read-beautify-image', async (e, file: string) => {
    requireWorkbench(e.sender, ['builtin.screenshot-beautifier'])
    if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.(png|webp|jpe?g)$/i.test(file)) throw new Error('图片路径无效')
    const stat = await fs.promises.lstat(file)
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error('无法打开图片或文件超过 20 MiB')
    return new Uint8Array(await fs.promises.readFile(file))
  })
  handle('workbench:read-ocr-image-file', async (e, filePath: string): Promise<{ name: string; dataUrl: string }> => {
    requireWorkbench(e.sender, ['builtin.ocr-tool'])
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('图片路径无效')
    }
    const normalized = path.normalize(filePath)
    if (!isOcrImagePath(normalized)) {
      throw new Error('OCR 仅支持读取 PNG 或 JPEG 图片')
    }
    let st: fs.Stats
    try {
      st = await fs.promises.stat(normalized)
    } catch {
      throw new Error('图片文件已移动或无法访问')
    }
    if (!st.isFile()) throw new Error('目标不是有效的图片文件')
    if (st.size > 16 * 1024 * 1024) throw new Error('图片文件超过 16 MiB 上限')
    const buf = await fs.promises.readFile(normalized)
    let img = nativeImage.createFromBuffer(buf)
    if (img.isEmpty()) throw new Error('无法解码图片文件')
    const size = img.getSize()
    const maxDim = 3200
    if (Math.max(size.width, size.height) > maxDim) {
      const scale = maxDim / Math.max(size.width, size.height)
      img = img.resize({
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale))
      })
    }
    const pngBuf = img.toPNG()
    if (pngBuf.length <= 13 * 1024 * 1024) {
      return {
        name: path.basename(normalized),
        dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`
      }
    }
    const jpgBuf = img.toJPEG(92)
    return {
      name: path.basename(normalized),
      dataUrl: `data:image/jpeg;base64,${jpgBuf.toString('base64')}`
    }
  })
  handle(
    'workbench:read-data-file',
    async (
      e,
      filePath: string,
      sheetIndex = 0
    ): Promise<{
      name: string
      format: 'json' | 'csv' | 'tsv' | 'excel'
      text?: string
      rows?: string[][]
      sheetName?: string
      sheets?: string[]
    }> => {
      requireWorkbench(e.sender, ['builtin.data-compare'])
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new Error('数据文件路径无效')
      }
      const normalized = path.normalize(filePath)
      if (!isComparableDataPath(normalized)) {
        throw new Error('仅支持对比 CSV、TSV、Excel (.xlsx/.xls) 或 JSON 数据文件')
      }
      let st: fs.Stats
      try {
        st = await fs.promises.stat(normalized)
      } catch {
        throw new Error('数据文件已移动或无法访问')
      }
      if (!st.isFile()) throw new Error('目标不是可读取的普通文件')
      const name = path.basename(normalized)
      const ext = path.extname(name).toLowerCase()
      if (ext === '.xlsx' || ext === '.xls') {
        if (st.size > 8 * 1024 * 1024) throw new Error('Excel 文件超过 8 MiB 上限')
        const buf = await fs.promises.readFile(normalized)
        const { parseExcelForWorkbench } = await import('./plugins/officeBridge')
        const parsed = await parseExcelForWorkbench(
          new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
          name,
          sheetIndex
        )
        return {
          name,
          format: 'excel',
          rows: parsed.rows,
          sheetName: parsed.sheetName,
          sheets: parsed.sheets
        }
      }
      if (st.size > 2 * 1024 * 1024) throw new Error('数据文件超过 2 MiB 上限')
      const text = await fs.promises.readFile(normalized, 'utf8')
      const format = ext === '.tsv' ? 'tsv' : ext === '.csv' ? 'csv' : 'json'
      return { name, format, text }
    }
  )
  handle('plugin-window:send-to-ai', (e, payload: PluginToAiHandoffPayload) => {
    const isMainSender = Boolean(mainWindow && !mainWindow.isDestroyed() && e.sender === mainWindow.webContents)
    const senderEntry = findStandalonePluginEntryBySender(e.sender)
    if (!isMainSender && !(senderEntry && isWebToolEntry(senderEntry))) {
      requireWorkbench(e.sender, [
        'builtin.ocr-tool',
        'builtin.document-diff',
        'builtin.sql-workbench',
        'builtin.log-analyzer',
        'builtin.api-client',
        'builtin.data-compare',
        'builtin.smart-ledger',
        'builtin.json-workbench',
        'builtin.folder-search'
      ])
    }
    if (
      !payload ||
      !Array.isArray(payload.items) ||
      payload.items.length === 0 ||
      payload.items.length > 100
    ) {
      throw new Error('请选择至少一条有效文本内容后再发送给 AI')
    }
    // Strictly sanitize: only explicit selected text items cross to AI (never images or file paths).
    // For OCR handoffs, source filenames stay in localSourceDetail for local UI display only.
    const allowedPresets = new Set<PluginToAiHandoffPayload['taskPreset']>([
      'ocr-to-tasks',
      'diff-summary',
      'sql-analyze',
      'log-diagnose',
      'api-analyze',
      'data-compare-summary',
      'json-explain',
      'file-analyze'
    ])
    const taskPreset: PluginToAiHandoffPayload['taskPreset'] = allowedPresets.has(payload.taskPreset)
      ? payload.taskPreset
      : 'ocr-to-tasks'
    const rawLocalDetail =
      typeof payload.localSourceDetail === 'string' ? payload.localSourceDetail.trim() : ''
    const localSourceDetail = rawLocalDetail ? path.basename(rawLocalDetail).slice(0, 160) : undefined
    const sanitized: PluginToAiHandoffPayload = {
      id: String(payload.id || randomUUID()).slice(0, 80),
      sourcePluginId: String(payload.sourcePluginId || '').slice(0, 64),
      sourceLabel:
        taskPreset === 'ocr-to-tasks'
          ? 'OCR 识别段落'
          : String(payload.sourceLabel || '插件结果').slice(0, 120),
      ...(localSourceDetail ? { localSourceDetail } : {}),
      taskPreset,
      instruction: String(payload.instruction || '').slice(0, 2000),
      items: payload.items
        .map((it, idx) => ({
          id: String(it.id || `item-${idx}`).slice(0, 64),
          label: String(it.label || `片段 ${idx + 1}`).slice(0, 120),
          text: String(it.text || '').slice(0, 12000)
        }))
        .filter((it) => it.text.trim().length > 0),
      createdAt: Number(payload.createdAt) || Date.now()
    }
    if (sanitized.items.length === 0) {
      throw new Error('所选片段内容为空')
    }
    const win = ensureMainWindow(true)
    if (!win || win.isDestroyed()) throw new Error('主窗口暂未就绪')
    win.webContents.send('ai:plugin-handoff', sanitized)
    clearStandalonePluginBackgroundFlags()
    return true
  })
  handle('workbench:cancel', (e) => {
    cancelWorkbenchJob(e.sender.id)
  })
  handle('workbench:parse-excel', async (e, bytes: Uint8Array, fileName: string, sheetIndex = 0) => {
    requireWorkbench(e.sender, [
      'builtin.data-converter',
      'builtin.data-compare',
      'builtin.sql-workbench'
    ])
    const { parseExcelForWorkbench } = await import('./plugins/officeBridge')
    return parseExcelForWorkbench(bytes, fileName, sheetIndex)
  })
  handle('workbench:build-excel', async (e, rows: string[][], sheetName = '数据') => {
    requireWorkbench(e.sender, ['builtin.data-converter'])
    const { buildExcelForWorkbench } = await import('./plugins/officeBridge')
    return buildExcelForWorkbench(rows, sheetName)
  })
  handle('workbench:extract-docx', async (e, bytes: Uint8Array) => {
    requireWorkbench(e.sender, ['builtin.document-diff'])
    const { extractDocxTextForWorkbench } = await import('./plugins/officeBridge')
    return extractDocxTextForWorkbench(bytes)
  })
  handle('workbench:read-clipboard', async (e, imageOnly = false, previousFingerprint?: string): Promise<ClipboardWorkbenchItem | null> => {
    const sourceId = requireWorkbench(e.sender, [
      'builtin.clipboard-history',
      'builtin.screenshot-beautifier',
      'builtin.universal-box',
      'builtin.ocr-tool',
      'builtin.qr-tool',
      'builtin.image-studio',
      'builtin.image-stitch'
    ])
    if (!imageOnly) {
      const text = await readSystemClipboardTextWithRetry().catch(() => '')
      if (text && text.length <= 250_000) {
        const fingerprint = createHash('sha256').update('text').update(text).digest('hex')
        return fingerprint === previousFingerprint ? null : { kind: 'text', value: text, fingerprint }
      }
    }
    const readRes = await readSystemClipboardImage(previousFingerprint)
    if (readRes.status !== 'image') return null
    let image = readRes.img
    const fingerprint = readRes.rawFp
    if (image.isEmpty()) return null
    const size = image.getSize()
    const beauty = sourceId === 'builtin.screenshot-beautifier' || sourceId === 'builtin.universal-box'
    if (beauty && (size.width * size.height > 16_000_000 || Math.max(size.width, size.height) > 8192)) {
      throw new Error('截图超过 1600 万像素或单边超过 8192 像素')
    }
    const maxDimension = beauty ? 8192 : imageOnly ? 3200 : 1800
    if (Math.max(size.width, size.height) > maxDimension) {
      const scale = maxDimension / Math.max(size.width, size.height)
      image = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) })
    }
    let data = image.toPNG()
    if (data.length > 1_000_000 && !imageOnly && !beauty) {
      const dimensions = image.getSize()
      const scale = Math.min(1, 900 / Math.max(dimensions.width, dimensions.height))
      data = image.resize({ width: Math.max(1, Math.round(dimensions.width * scale)), height: Math.max(1, Math.round(dimensions.height * scale)) }).toPNG()
    }
    if (data.length > (beauty ? 20 * 1024 * 1024 : imageOnly ? 10 * 1024 * 1024 : 1_300_000)) return null
    return { kind: 'image', value: 'data:image/png;base64,' + data.toString('base64'), fingerprint }
  })
  handle('workbench:write-image', async (e, dataUrl: string) => {
    const sourceId = requireWorkbench(e.sender, [
      'builtin.clipboard-history',
      'builtin.screenshot-beautifier',
      'builtin.universal-box',
      'builtin.text-card',
      'builtin.life-progress',
      'builtin.qr-tool',
      'builtin.diagram-tool',
      'builtin.ocr-tool',
      'builtin.image-studio',
      'builtin.image-stitch'
    ])
    const maxBytes =
      (['builtin.screenshot-beautifier', 'builtin.text-card', 'builtin.universal-box'].includes(
        sourceId
      )
        ? 28
        : 8) *
      1024 *
      1024
    return writeImageDataUrlToClipboard(dataUrl, maxBytes)
  })
  // Read-only hydration is also used by the hidden, prewarmed clipboard window.
  const isClipboardRenderer = (sender: Electron.WebContents) =>
    findStandalonePluginEntryBySender(sender)?.pluginId === 'builtin.clipboard-history' &&
    pluginStore.isPluginEnabled('builtin.clipboard-history')
  handle('clipboard-history:privacy', (e, config) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    if (!clipboardHistoryService || !config || !Array.isArray(config.ignoredApps)) throw new Error('隐私设置无效')
    return clipboardHistoryService.setPrivacy(config)
  })
  handle('clipboard-history:labels', (e, id: string, alias: string, tags: string[]) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    if (!clipboardHistoryService) throw new Error('剪贴板历史已停用')
    return clipboardHistoryService.setLabels(id, alias, tags)
  })
  handle('clipboard-history:copy-selection', (e, text: string) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    return clipboardHistoryService?.copySelection(text) ?? false
  })
  handle('clipboard:copy-secret', async (_e, text: string, clearAfterMs?: number) => {
    if (typeof text !== 'string' || !text || text.length > 65_536) return false
    if (clipboardHistoryService) {
      return clipboardHistoryService.copySecretText(text, clearAfterMs)
    }
    return writeSystemClipboardText(text)
  })
  handle('clipboard-history:get-state', async (e) => {
    if (!isClipboardRenderer(e.sender)) return { monitoring: false, items: [] }
    await clipboardHistoryService?.awaitPendingSync(120)
    return clipboardHistoryService?.getState() ?? { monitoring: false, items: [] }
  })
  handle('clipboard-history:get-image', (e, id: string) => {
    if (!isClipboardRenderer(e.sender)) return null
    if (typeof id !== 'string' || !id) {
      return null
    }
    return clipboardHistoryService?.getFullImageDataUrl(id) ?? null
  })
  ipcMain.on('clipboard-history:subscribe', (e, subscribed: boolean) => {
    if (!isAppRenderer(e) || !isClipboardRenderer(e.sender)) {
      return
    }
    if (clipboardHistoryService) setClipboardHistorySubscribed(e.sender.id, Boolean(subscribed))
  })
  handle('clipboard-history:set-monitoring', (e, enabled: boolean) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    return clipboardHistoryService?.setMonitoring(Boolean(enabled)) ?? { monitoring: false, items: [] }
  })
  handle('clipboard-history:toggle-pin', (e, id: string) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    return clipboardHistoryService?.togglePin(id) ?? { monitoring: false, items: [] }
  })
  handle('clipboard-history:delete', (e, id: string) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    return clipboardHistoryService?.deleteItem(id) ?? { monitoring: false, items: [] }
  })
  handle('clipboard-history:clear-unpinned', (e) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    return clipboardHistoryService?.clearUnpinned() ?? { monitoring: false, items: [] }
  })
  handle('clipboard-history:update-text', (e, id: string, text: string) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    return clipboardHistoryService?.updateText(id, text) ?? { monitoring: false, items: [] }
  })
  handle('clipboard-history:capture-now', async (e) => {
    requireWorkbench(e.sender, ['builtin.clipboard-history'])
    await clipboardHistoryService?.captureNow()
    return clipboardHistoryService?.getState() ?? { monitoring: false, items: [] }
  })
function simulateSystemPasteShortcut(): Promise<boolean> {
  if (process.platform === 'darwin') {
    return new Promise((resolve) => {
      execFile(
        '/usr/bin/osascript',
        ['-e', 'tell application "System Events" to keystroke "v" using command down'],
        { timeout: 1500 },
        (err) => resolve(!err)
      )
    })
  }
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      execFile(
        resolveWindowsPowerShellPath(),
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-Command',
          '$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys("^v")'
        ],
        { timeout: 3500, windowsHide: true },
        (err) => resolve(!err)
      )
    })
  }
  return Promise.resolve(false)
}

  handle(
    'clipboard-history:copy-item',
    async (e, id: string, overrideText?: string, closeWindow = false) => {
      requireWorkbench(e.sender, ['builtin.clipboard-history'])
      const ok = (await clipboardHistoryService?.copyItem(id, overrideText)) ?? false
      if (ok && closeWindow) {
        const entry = findStandalonePluginEntryBySender(e.sender)
        if (entry) hideStandalonePluginWindow(entry)
      }
      return ok
    }
  )
  handle(
    'clipboard-history:paste-item',
    async (
      e,
      id: string,
      overrideText?: string,
      options?: { closeWindow?: boolean; autoPaste?: boolean }
    ): Promise<ClipboardPasteResult> => {
      requireWorkbench(e.sender, ['builtin.clipboard-history'])
      if (clipboardPasteInFlight) {
        return { ok: true, pasted: false }
      }
      if (!clipboardHistoryService?.hasItem(id)) {
        return { ok: false, pasted: false }
      }
      clipboardPasteInFlight = true
      try {
        const entry = findStandalonePluginEntryBySender(e.sender)
        const wasOpenedFromBackground = Boolean(entry?.openedFromBackground)
        const mainWindowVisible = Boolean(
          mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
        )
        const targetExternalPid =
          clipboardPrevExternalPid ??
          (process.platform === 'darwin' && (wasOpenedFromBackground || !mainWindowVisible)
            ? lastExternalPidMac
            : null)
        clipboardPrevExternalPid = null

        const shouldClose = Boolean(options?.closeWindow)
        // Synthesize system Cmd+V / Ctrl+V when returning to an external foreground app
        const shouldAutoPaste = Boolean(
          options?.autoPaste && shouldClose && (wasOpenedFromBackground || Boolean(targetExternalPid))
        )

        // Check macOS Accessibility BEFORE hiding the window so missing permission is surfaced
        // immediately instead of silently hiding the popup with zero feedback.
        if (shouldAutoPaste && process.platform === 'darwin') {
          const trusted = systemPreferences.isTrustedAccessibilityClient(false)
          if (!trusted) {
            const ok = await clipboardHistoryService.copyItem(id, overrideText)
            return { ok, pasted: false, needsAccessibility: true }
          }
          globalShortcutManager?.refreshHighPriorityStatus()
        }

        // Start clipboard write immediately and overlap window hide + OS focus return in parallel
        // so the panel vanishes at t=0ms and target app activation runs concurrently with disk/image copy!
        const copyPromise = clipboardHistoryService.copyItem(id, overrideText)

        if (shouldClose) {
          suppressClipboardReopenUntil = Date.now() + 500
          if (entry) {
            if (wasOpenedFromBackground || Boolean(targetExternalPid)) {
              entry.openedFromBackground = true
            }
            hideStandalonePluginWindow(entry, false, shouldAutoPaste)
          }
        }

        const ok = await copyPromise
        if (!ok) {
          suppressClipboardReopenUntil = 0
          return { ok: false, pasted: false }
        }
        if (!shouldAutoPaste) {
          suppressClipboardReopenUntil = Date.now() + 80
          return { ok: true, pasted: false }
        }
        if (process.platform === 'darwin') {
          // Native Swift helper suppresses Cmd+V inline (~8-20ms) without pausing shortcuts.
          if (macEventTapBridge) {
            const nativePasted = await macEventTapBridge.synthesizePaste(targetExternalPid, 80, true)
            if (nativePasted) {
              suppressClipboardReopenUntil = Date.now() + 90
              return { ok: true, pasted: true }
            }
          }
        }
        // Pause shortcuts on fallback only if Cmd/Ctrl+V itself is bound.
        const pause = Boolean(globalShortcutManager?.hasActiveAccelerator('CommandOrControl+V'))
        if (pause) globalShortcutManager?.setPaused(true)
        try {
          if (process.platform === 'darwin' && targetExternalPid) {
            await activatePidMac(targetExternalPid)
          }
          await new Promise((resolve) => setTimeout(resolve, 30))
          const pasted = await simulateSystemPasteShortcut()
          return { ok: true, pasted }
        } finally {
          suppressClipboardReopenUntil = Date.now() + 140
          if (pause) globalShortcutManager?.setPaused(false)
        }
      } finally {
        clipboardPasteInFlight = false
      }
    }
  )
  handle(
    'plugin-window:open',
    (
      e,
      pluginId: string,
      options?: {
        toggleIfOpen?: boolean
        initialText?: string | null
        handoff?: PluginHandoffPayload | null
      }
    ) => {
      const workspace = mainWindow
      const fromWorkspace = Boolean(
        workspace && !workspace.isDestroyed() && workspace.webContents === e.sender &&
        workspace.isVisible() && !workspace.isMinimized()
      )
      if (pluginId === 'builtin.text-card' && typeof options?.initialText === 'string' && options.initialText.length > 512 * 1024) {
        throw new Error('文字超过单次制卡上限，请分段制作')
      }
      const initialText =
        typeof options?.initialText === 'string' && options.initialText.length <= 512 * 1024
          ? options.initialText
          : null
      let handoff: PluginHandoffPayload | null = null
      const rawHandoff = options?.handoff
      if (rawHandoff && typeof rawHandoff === 'object') {
        const sanitizeFileRef = (f: { path: string; name?: string; parentDir?: string }) => ({
          path: f.path.slice(0, 4096),
          name: String(f.name || path.basename(f.path)).slice(0, 260),
          parentDir: String(f.parentDir || path.dirname(f.path)).slice(0, 4096)
        })
        const source = findStandalonePluginEntryBySender(e.sender)
        const base = {
          id: String(rawHandoff.id || randomUUID()).slice(0, 80),
          sourcePluginId: source?.pluginId ?? 'workspace',
          createdAt: Date.now()
        }
        const safeImage = (data?: string) => typeof data === 'string' && data.length < 28 * 1024 * 1024 &&
          /^data:image\/(png|jpeg|webp);base64,/.test(data) ? data : undefined
        const safePath = (val: unknown): val is string => typeof val === 'string' && val.length <= 4096 &&
          !val.includes('\0') && path.isAbsolute(val)
        if (rawHandoff.kind === 'text-card-transfer' && typeof rawHandoff.text === 'string' && rawHandoff.text.length > 512 * 1024) {
          throw new Error('文字超过单次制卡上限，请分段制作')
        }
        if (rawHandoff.kind === 'text-card-transfer' && pluginId === 'builtin.text-card' &&
            typeof rawHandoff.text === 'string' && rawHandoff.text.length <= 512 * 1024) {
          handoff = { ...base, kind: rawHandoff.kind, text: rawHandoff.text,
            title: String(rawHandoff.title ?? '').slice(0, 200), footer: String(rawHandoff.footer ?? '').slice(0, 200) }
        } else if (rawHandoff.kind === 'ocr-image-data' && pluginId === 'builtin.ocr-tool') {
          const dataUrl = safeImage(rawHandoff.dataUrl)
          if (dataUrl) handoff = { ...base, kind: rawHandoff.kind, dataUrl }
        } else if (rawHandoff.kind === 'image-beautify-transfer' && pluginId === 'builtin.screenshot-beautifier') {
          const reference = rawHandoff.dataUrl
          const image = source?.pluginId === 'builtin.screenshot-pin:manager' && typeof reference === 'string' && reference.startsWith('capture-frame://history/')
            ? screenshotService?.resolveImageDataUrl(reference) ?? undefined : reference
          handoff = { ...base, kind: rawHandoff.kind, dataUrl: safeImage(image),
            filePath: safePath(rawHandoff.filePath) ? rawHandoff.filePath : undefined,
            label: String(rawHandoff.label ?? '').slice(0, 200), width: Number(rawHandoff.width) || undefined,
            height: Number(rawHandoff.height) || undefined }
        } else if (rawHandoff.kind === 'universal-box-stash' &&
            ['builtin.universal-box', 'builtin.file-shelf'].includes(pluginId) &&
            ['text','url','image','file','code','color'].includes(rawHandoff.itemKind)) {
          if (rawHandoff.filePaths && (!Array.isArray(rawHandoff.filePaths) ||
              rawHandoff.filePaths.length > 256 || !rawHandoff.filePaths.every(safePath))) {
            throw new Error('请检查文件路径，每次最多转交 256 个文件')
          }
          if (rawHandoff.text != null && (typeof rawHandoff.text !== 'string' || rawHandoff.text.length > 1_000_000)) {
            throw new Error('文本过长，请分批收纳')
          }
          handoff = { ...base, kind: rawHandoff.kind, itemKind: rawHandoff.itemKind,
            title: String(rawHandoff.title ?? '').slice(0, 200), text: rawHandoff.text ?? '',
            dataUrl: safeImage(source?.pluginId === 'builtin.screenshot-pin:manager' &&
              typeof rawHandoff.dataUrl === 'string' && rawHandoff.dataUrl.startsWith('capture-frame://history/')
              ? screenshotService?.resolveImageDataUrl(rawHandoff.dataUrl) ?? undefined : rawHandoff.dataUrl),
            filePaths: rawHandoff.filePaths }
        } else if (
          (rawHandoff.kind === 'document-diff-files' || rawHandoff.kind === 'data-compare-files') &&
          Array.isArray(rawHandoff.files) &&
          rawHandoff.files.length === 2 &&
          typeof rawHandoff.files[0]?.path === 'string' &&
          typeof rawHandoff.files[1]?.path === 'string'
        ) {
          handoff = {
            id: String(rawHandoff.id || randomUUID()).slice(0, 80),
            kind: rawHandoff.kind,
            sourcePluginId: String(rawHandoff.sourcePluginId || '').slice(0, 64),
            files: [sanitizeFileRef(rawHandoff.files[0]), sanitizeFileRef(rawHandoff.files[1])],
            createdAt: Number(rawHandoff.createdAt) || Date.now()
          }
        } else if (
          rawHandoff.kind === 'ocr-image-file' &&
          rawHandoff.file &&
          typeof rawHandoff.file.path === 'string'
        ) {
          handoff = {
            id: String(rawHandoff.id || randomUUID()).slice(0, 80),
            kind: 'ocr-image-file',
            sourcePluginId: String(rawHandoff.sourcePluginId || '').slice(0, 64),
            file: sanitizeFileRef(rawHandoff.file),
            createdAt: Number(rawHandoff.createdAt) || Date.now()
          }
        } else if (
          rawHandoff.kind === 'json-response-snippet' &&
          typeof rawHandoff.jsonText === 'string' &&
          rawHandoff.jsonText.length <= 2 * 1024 * 1024
        ) {
          handoff = {
            id: String(rawHandoff.id || randomUUID()).slice(0, 80),
            kind: 'json-response-snippet',
            sourcePluginId: String(rawHandoff.sourcePluginId || '').slice(0, 64),
            title: String(rawHandoff.title || '接口响应').slice(0, 120),
            jsonText: rawHandoff.jsonText,
            sourcePath: typeof rawHandoff.sourcePath === 'string' ? rawHandoff.sourcePath.slice(0, 200) : undefined,
            createdAt: Number(rawHandoff.createdAt) || Date.now()
          }
        } else if (
          rawHandoff.kind === 'regex-lab-transfer' &&
          typeof rawHandoff.pattern === 'string' &&
          typeof rawHandoff.sampleText === 'string' &&
          rawHandoff.sampleText.length <= 512 * 1024
        ) {
          handoff = {
            id: String(rawHandoff.id || randomUUID()).slice(0, 80),
            kind: 'regex-lab-transfer',
            sourcePluginId: String(rawHandoff.sourcePluginId || '').slice(0, 64),
            pattern: rawHandoff.pattern.slice(0, 4096),
            flags: typeof rawHandoff.flags === 'string' ? rawHandoff.flags.replace(/[^gimsuydv]/g, '').slice(0, 10) : 'gm',
            sampleText: rawHandoff.sampleText,
            createdAt: Number(rawHandoff.createdAt) || Date.now()
          }
        } else if (
          rawHandoff.kind === 'text-transfer' &&
          typeof rawHandoff.text === 'string' &&
          rawHandoff.text.length <= 2 * 1024 * 1024
        ) {
          handoff = {
            id: String(rawHandoff.id || randomUUID()).slice(0, 80),
            kind: 'text-transfer',
            sourcePluginId: String(rawHandoff.sourcePluginId || '').slice(0, 64),
            text: rawHandoff.text,
            label: typeof rawHandoff.label === 'string' ? rawHandoff.label.slice(0, 120) : undefined,
            createdAt: Number(rawHandoff.createdAt) || Date.now()
          }
        }
      }
      if (options?.toggleIfOpen) {
        return toggleStandalonePluginWindow(pluginId, { fromWorkspace, initialText })
      }
      return openStandalonePluginWindow(pluginId, { fromWorkspace, initialText, handoff })
    }
  )
  // Implicit headless plugin-to-plugin invocation: executes supported capabilities directly
  // in main process and returns typed results without opening/flashing the target plugin window.
  handle(
    'plugin:invoke',
    async (
      e,
      rawRequest: {
        pluginId?: string
        action?: string
        input?: Record<string, unknown>
        copyToClipboard?: boolean
        recordInClipboardHistory?: boolean
      }
    ): Promise<PluginInvokeResponse> => {
      const pluginId = typeof rawRequest?.pluginId === 'string' ? rawRequest.pluginId.trim() : ''
      const action = typeof rawRequest?.action === 'string' ? rawRequest.action.trim() : ''
      const input = rawRequest?.input && typeof rawRequest.input === 'object' ? rawRequest.input : null
      if (!pluginId || !action || !input || !isPluginInvokeCapability(pluginId, action)) {
        return { ok: false, code: 'unsupported', error: '目标插件暂不支持后台隐式调用' }
      }
      if (!pluginStore?.isPluginEnabled(pluginId)) {
        return { ok: false, code: 'disabled', error: '请先在插件中心安装并启用目标插件' }
      }

      const safePath = (val: unknown): val is string =>
        typeof val === 'string' && val.length > 0 && val.length <= 4096 && !val.includes('\0') && path.isAbsolute(val)
      const safeImage = (val: unknown): val is string =>
        typeof val === 'string' &&
        val.length < 28 * 1024 * 1024 &&
        /^data:image\/(png|jpeg|webp);base64,/.test(val)

      try {
        let result: unknown
        if (pluginId === 'builtin.ocr-tool' && action === 'recognize') {
          if (!safeImage(input.dataUrl)) {
            return { ok: false, code: 'invalid-input', error: 'OCR 仅支持 PNG / JPEG / WebP 图片' }
          }
          const language: 'auto' | 'zh' | 'en' =
            input.language === 'zh' || input.language === 'en' ? input.language : 'auto'
          const ocr = await runWindowJob(e.sender, recognizeImage(input.dataUrl, language))
          const text = typeof ocr?.text === 'string' ? ocr.text : ''
          const table = typeof ocr?.table === 'string' ? ocr.table : ''
          const lineCount = Array.isArray(ocr?.regions)
            ? ocr.regions.length
            : text.trim()
              ? text.split(/\r?\n/).filter((line) => line.trim().length > 0).length
              : 0
          result = { text, table, charCount: text.length, lineCount }
        } else if (pluginId === 'builtin.universal-box' && action === 'stash') {
          const itemKind = String(input.itemKind || '')
          if (!['text', 'url', 'image', 'file', 'code', 'color'].includes(itemKind)) {
            return { ok: false, code: 'invalid-input', error: '不支持的收纳类型' }
          }
          const boxId = typeof input.boxId === 'string' ? input.boxId : null
          const title = typeof input.title === 'string' ? input.title.slice(0, 200) : undefined
          const tags = Array.isArray(input.tags)
            ? input.tags.filter((t): t is string => typeof t === 'string').slice(0, 10)
            : undefined
          const items: Array<{
            value: string
            kind?: 'text' | 'url' | 'image' | 'file' | 'code' | 'color'
            boxId?: string | null
            title?: string
            tags?: string[]
          }> = []
          if (itemKind === 'image') {
            if (!safeImage(input.dataUrl)) {
              return { ok: false, code: 'invalid-input', error: '图片数据无效或过大' }
            }
            items.push({ kind: 'image', value: input.dataUrl, boxId, title, tags })
          } else if (itemKind === 'file') {
            if (
              !Array.isArray(input.filePaths) ||
              input.filePaths.length === 0 ||
              input.filePaths.length > 256 ||
              !input.filePaths.every(safePath)
            ) {
              return { ok: false, code: 'invalid-input', error: '文件路径无效，每次最多收纳 256 个文件' }
            }
            for (const fp of input.filePaths) {
              items.push({
                kind: 'file',
                value: fp,
                boxId,
                title: input.filePaths.length === 1 ? title : undefined,
                tags
              })
            }
          } else {
            if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 1_000_000) {
              return { ok: false, code: 'invalid-input', error: '收纳文本为空或过长' }
            }
            items.push({
              kind: itemKind === 'text' ? undefined : (itemKind as 'url' | 'code' | 'color'),
              value: input.text,
              boxId,
              title,
              tags
            })
          }
          const state = getOrCreateBoxService().apply({ type: 'add', items })
          result = { count: items.length, totalItems: state.items.length, boxId }
        } else if (pluginId === 'builtin.file-shelf' && action === 'add-paths') {
          if (
            !Array.isArray(input.filePaths) ||
            input.filePaths.length === 0 ||
            input.filePaths.length > 256 ||
            !input.filePaths.every(safePath)
          ) {
            return { ok: false, code: 'invalid-input', error: '文件路径无效，每次最多添加 256 个文件' }
          }
          const state = getOrCreateShelf().addPaths(input.filePaths)
          broadcastShelf(shelfView())
          result = { addedCount: input.filePaths.length, totalItems: state.items.length }
        } else {
          return { ok: false, code: 'unsupported', error: '目标插件暂不支持后台隐式调用' }
        }

        let copied = false
        if (rawRequest.copyToClipboard) {
          const textToCopy = resolvePluginInvokeClipboardText(pluginId, action, result)
          if (textToCopy) {
            if (rawRequest.recordInClipboardHistory === false && clipboardHistoryService) {
              copied = await clipboardHistoryService.copySelection(textToCopy)
            } else if (clipboardHistoryService) {
              await clipboardHistoryService.runWithClipboardWriteLock(async () => {
                copied = await writeSystemClipboardText(textToCopy)
              })
              if (copied) await clipboardHistoryService.syncNow().catch(() => null)
            } else {
              copied = await writeSystemClipboardText(textToCopy)
            }
          }
        }
        return { ok: true, result, copied }
      } catch (err) {
        return {
          ok: false,
          code: 'failed',
          error: err instanceof Error ? err.message : '调用目标插件失败'
        }
      }
    }
  )
  handle(
    'plugin-window:insert-with-attachments',
    async (
      e,
      payload: {
        requestId?: string
        markdownTemplate: string
        attachments: Array<{
          placeholder: string
          dataBase64: string
          fileName: string
          mimeType?: string
        }>
      }
    ) => {
      const entry = findStandalonePluginEntryBySender(e.sender)
      if (!entry && e.sender !== mainWindow?.webContents) {
        return { ok: false, status: 'unavailable', error: '仅允许已授权的插件窗口插入附件' }
      }
      if (!payload || typeof payload.markdownTemplate !== 'string' || !Array.isArray(payload.attachments)) {
        return { ok: false, status: 'unavailable', error: '附件参数无效' }
      }
      if (payload.attachments.length > 4) {
        return { ok: false, status: 'unavailable', error: '单次最多同时附带 4 个文件' }
      }
      const parsedAttachments: Array<{
        placeholder: string
        buffer: Buffer
        fileName: string
        mimeType?: string
      }> = []
      for (const att of payload.attachments) {
        if (
          !att ||
          typeof att.placeholder !== 'string' ||
          typeof att.dataBase64 !== 'string' ||
          typeof att.fileName !== 'string'
        ) {
          return { ok: false, status: 'unavailable', error: '附件格式无效' }
        }
        const cleanedB64 = att.dataBase64.replace(/^data:[^;]+;base64,/, '')
        const buf = Buffer.from(cleanedB64, 'base64')
        if (buf.length === 0) {
          return { ok: false, status: 'unavailable', error: `附件「${att.fileName}」为空` }
        }
        if (buf.length > 20 * 1024 * 1024) {
          return { ok: false, status: 'unavailable', error: `附件「${att.fileName}」超过 20 MiB 上限` }
        }
        parsedAttachments.push({
          placeholder: att.placeholder,
          buffer: buf,
          fileName: path.basename(att.fileName).slice(0, 180) || 'attachment.bin',
          mimeType: typeof att.mimeType === 'string' ? att.mimeType.slice(0, 120) : 'application/octet-stream'
        })
      }
      const currentVault = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
      return pluginWriteback.insertMarkdownWithAttachments({
        requestId: payload.requestId,
        markdownTemplate: payload.markdownTemplate,
        attachments: parsedAttachments,
        currentVaultPath: currentVault,
        sessionUnlocked: lockSessionUnlocked,
        verifyNote: verifyActiveDbNoteState,
        findExistingBySha256: (sha256) =>
          activeDb && !activeDb.isClosed() ? activeDb.findAttachmentBySha256(sha256) : null,
        saveAttachment: async (buf, fileName, mimeType) => {
          return runDbWrite(async () => {
            if (!activeDb || activeDb.isClosed()) return null
            const att = await activeDb.saveAttachmentBuffer(buf, fileName, mimeType)
            activeSync?.notifyLocalChange()
            return { id: att.id, relPath: att.relPath }
          })
        },
        rollbackUnreferencedAttachment: async (attachmentId) => {
          return runDbWrite(() => {
            if (!activeDb || activeDb.isClosed()) return
            activeDb.deleteAttachmentIfUnreferenced(attachmentId)
          })
        },
        sendToRenderer: sendConfirmedInsertToMainWindow
      })
    }
  )
  handle('plugin-window:set-pinned', (e, pinned: boolean) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) return false
    entry.pinned = Boolean(pinned)
    if (process.platform === 'darwin') {
      entry.win.setAlwaysOnTop(entry.pinned, entry.pinned ? 'floating' : 'normal')
      entry.win.setVisibleOnAllWorkspaces(entry.pinned, {
        visibleOnFullScreen: entry.pinned,
        skipTransformProcessType: true
      })
    } else {
      entry.win.setAlwaysOnTop(entry.pinned)
    }
    return entry.pinned
  })
  ipcMain.on('workspace:painted', (e) => {
    if (e.sender === mainWindow?.webContents && isAppRenderer(e)) {
      confirmHotBundleBootHealthy()
      startStandalonePluginPrewarm()
    }
  })
  ipcMain.on('plugin-window:prewarm', (e, pluginId: string) => {
    if (!isAppRenderer(e) || typeof pluginId !== 'string' || pluginId.length > 64) return
    prewarmPluginOnIntent(pluginId)
  })
  handle('plugin-window:minimize', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) {
      return false
    }
    minimizeStandalonePluginWindow(entry)
    return true
  })
  handle('plugin-window:toggle-maximize', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry || entry.win.isDestroyed()) {
      return false
    }
    if (entry.win.isFullScreen()) {
      entry.win.setFullScreen(false)
      return false
    }
    if (entry.win.isMaximized()) {
      entry.win.unmaximize()
      if (!entry.win.isDestroyed()) {
        const current = entry.win.getBounds()
        const workArea = screen.getDisplayMatching(current).workArea
        if (!isMeaningfullySmallerThanWorkArea(current, workArea)) {
          const spec = STANDALONE_PLUGIN_WINDOW_SPECS[entry.pluginId] ?? defaultWindowSpec
          const restoreTarget = preferredPluginWindowSizes.get(entry.pluginId) ?? spec.defaultSize
          const { minWidth, minHeight, ...bounds } = fitWindowToWorkArea(
            workArea,
            restoreTarget,
            getStandalonePluginMinSize(entry.pluginId),
            48
          )
          entry.win.setMinimumSize(minWidth, minHeight)
          entry.win.setBounds(bounds, false)
        }
        if (entry.revealed && entry.pluginId !== WARM_STANDBY_PLUGIN_ID) {
          rememberPluginWindowMaximized(entry.pluginId, false)
        }
      }
      return false
    }
    if (entry.revealed && entry.pluginId !== WARM_STANDBY_PLUGIN_ID) {
      const current = entry.win.getBounds()
      const workArea = screen.getDisplayMatching(current).workArea
      if (isMeaningfullySmallerThanWorkArea(current, workArea)) {
        rememberPluginWindowSize(entry.pluginId, current.width, current.height)
      }
    }
    entry.win.maximize()
    return true
  })
  handle('plugin-window:close', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return false
    if (STANDALONE_PLUGIN_WINDOW_SPECS[entry.pluginId]?.destroyOnClose) {
      // Run full focus-handoff close policy first (so macOS never surfaces another plugin),
      // then dispose the renderer after the IPC response settles.
      hideStandalonePluginWindow(entry)
      clearTimeout(closingToolWindows.get(entry.win))
      closingToolWindows.set(entry.win, setTimeout(() => {
        closingToolWindows.delete(entry.win)
        if (entry.hidden && !entry.win.isDestroyed()) {
          destroyStandalonePluginWindow(entry, { silent: true })
        }
      }, 80))
      return true
    }
    if (isWebToolEntry(entry) && !isWebToolKeepAlive(entry.pluginId)) {
      setImmediate(() => {
        if (!entry.win.isDestroyed()) destroyStandalonePluginWindow(entry)
      })
      return true
    }
    hideStandalonePluginWindow(entry)
    return true
  })
  const switchEntryWebToolTab = (entry: StandalonePluginWindowEntry, tabId: string): WebToolTabSummary[] => {
    const list = entry.webToolTabs ?? []
    const target = list.find((t) => t.id === tabId)
    if (!target) return summarizeEntryWebToolTabs(entry)
    entry.activeWebToolTabId = target.id
    entry.webToolView = target.view
    const layout = entry.webToolLastLayout
    for (const tab of list) {
      if (tab.id === target.id) {
        tab.view.setLayout(layout && !entry.hidden ? layout.bounds : null, Boolean(layout?.visible && !entry.hidden))
      } else {
        tab.view.setLayout(null, false)
      }
    }
    if (!entry.win.isDestroyed()) {
      entry.win.webContents.send('web-tool:state', target.view.getCurrentState())
    }
    return publishEntryWebToolTabs(entry)
  }

  const closeEntryWebToolTab = (entry: StandalonePluginWindowEntry, tabId: string): WebToolTabSummary[] => {
    const list = entry.webToolTabs ?? []
    const targetIdx = list.findIndex((t) => t.id === tabId)
    if (targetIdx < 0) return summarizeEntryWebToolTabs(entry)
    if (list.length <= 1) {
      // Closing the last tab closes/hides the standalone window just like before.
      setImmediate(() => {
        if (!entry.win.isDestroyed()) closeStandalonePluginWindow(entry)
      })
      return summarizeEntryWebToolTabs(entry)
    }
    const nextActiveId = resolveNextActiveTabIdOnClose(list, tabId, entry.activeWebToolTabId ?? list[0].id)
    const [removed] = list.splice(targetIdx, 1)
    removed.view.destroy()
    entry.webToolTabs = list
    if (nextActiveId) {
      return switchEntryWebToolTab(entry, nextActiveId)
    }
    return publishEntryWebToolTabs(entry)
  }

  const createEntryWebToolTab = (
    entry: StandalonePluginWindowEntry,
    rawUrl?: string
  ): { ok: boolean; tabId?: string; tabs: WebToolTabSummary[]; error?: string } => {
    const manifest = pluginStore.getPluginManifest(entry.pluginId)
    if (!pluginStore.isPluginEnabled(entry.pluginId) || manifest?.kind !== 'web-tool' || !manifest.webUrl) {
      return { ok: false, tabs: summarizeEntryWebToolTabs(entry), error: '网页工具不可用' }
    }
    const list = (entry.webToolTabs ??= [])
    if (isLocalHtmlFileUrl(manifest.webUrl) && list.length >= 1) {
      return {
        ok: false,
        tabs: summarizeEntryWebToolTabs(entry),
        error: '本地 HTML 工具仅支持单标签页'
      }
    }
    if (list.length >= WEB_TOOL_MAX_TABS) {
      return {
        ok: false,
        tabs: summarizeEntryWebToolTabs(entry),
        error: `单窗口最多同时打开 ${WEB_TOOL_MAX_TABS} 个标签页`
      }
    }
    const targetUrl =
      typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : manifest.webUrl
    const tabId = randomUUID()
    const tabRecord: {
      id: string
      view: WebToolView
      title: string
      url: string
      status: 'loading' | 'ready' | 'error'
    } = {
      id: tabId,
      view: null as unknown as WebToolView,
      title: '',
      url: targetUrl,
      status: 'loading'
    }
    const applyZoomAcrossTabs = (factor: number) => {
      configStore.setWebToolZoomFactor(entry.pluginId, factor)
      for (const peer of entry.webToolTabs ?? []) {
        if (peer.id !== tabId) {
          peer.view.setZoomFactor(factor, { notify: false })
        }
      }
    }
    try {
      tabRecord.view = new WebToolView(entry.win, targetUrl, {
        pluginId: entry.pluginId,
        initialZoomFactor: configStore.getWebToolZoomFactor(entry.pluginId),
        onZoomChanged: applyZoomAcrossTabs,
        isActive: () => entry.activeWebToolTabId === tabId,
        onStateChange: (nextState) => {
          tabRecord.title = nextState.title ?? tabRecord.title
          tabRecord.url = nextState.url ?? tabRecord.url
          tabRecord.status = nextState.status
          publishEntryWebToolTabs(entry)
        },
        onRequestNewTab: (nextUrl) => {
          const created = createEntryWebToolTab(entry, nextUrl)
          if (!created.ok) {
            tabRecord.view.navigateTo(nextUrl)
          }
        },
        onShortcutCommand: (action) => {
          if (action === 'new-tab') {
            void createEntryWebToolTab(entry)
          } else if (action === 'close-tab') {
            closeEntryWebToolTab(entry, entry.activeWebToolTabId ?? tabId)
          } else if (action === 'next-tab' || action === 'prev-tab') {
            const curList = entry.webToolTabs ?? []
            if (curList.length <= 1) return
            const curIdx = Math.max(0, curList.findIndex((t) => t.id === entry.activeWebToolTabId))
            const delta = action === 'next-tab' ? 1 : -1
            const next = curList[(curIdx + delta + curList.length) % curList.length]
            if (next) switchEntryWebToolTab(entry, next.id)
          }
        },
        credentialBridge: {
          findAutoFill: (pluginId, origin) =>
            configStore.findAutoFillWebToolCredential(pluginId, origin),
          hasMatching: (pluginId, origin, username, password) =>
            configStore.hasMatchingWebToolCredential(pluginId, origin, username, password),
          save: (input) => {
            configStore.upsertWebToolCredential(input)
            return true
          }
        }
      })
    } catch (error) {
      console.warn('[WebTool] Failed to create the browser view:', error)
      return {
        ok: false,
        tabs: summarizeEntryWebToolTabs(entry),
        error: '无法创建网页视图'
      }
    }
    attachStandalonePluginInputShortcuts(entry, tabRecord.view.webContents)
    list.push(tabRecord)
    const tabs = switchEntryWebToolTab(entry, tabId)
    publishRunningWebTools()
    return { ok: true, tabId, tabs }
  }

  ipcMain.on('web-tool:layout', (e, bounds: Electron.Rectangle | null, visible: boolean) => {
    if (!isAppRenderer(e)) {
      return
    }
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) {
      return
    }
    if (!bounds || entry.hidden) {
      entry.webToolLastLayout = null
      hideAllEntryWebToolTabs(entry)
      if (entry.hidden) {
        scheduleHiddenWebToolRelease(entry)
      }
      return
    }
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) {
      return
    }
    clearWebToolIdleTimer(entry)
    entry.webToolLastLayout = { bounds, visible: visible === true }
    if (!entry.webToolView) {
      const created = createEntryWebToolTab(entry)
      if (!created.ok) {
        e.sender.send('web-tool:state', { status: 'error', message: created.error || '无法创建网页视图' })
        return
      }
    }
    const activeId = entry.activeWebToolTabId
    const list = entry.webToolTabs
    if (list && list.length > 0 && activeId) {
      for (const tab of list) {
        if (tab.id === activeId) {
          tab.view.setLayout(bounds, visible === true)
        } else {
          tab.view.setLayout(null, false)
        }
      }
    } else {
      entry.webToolView?.setLayout(bounds, visible === true)
    }
  })
  handle('web-tool:list-tabs', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    return entry ? summarizeEntryWebToolTabs(entry) : []
  })
  handle('web-tool:create-tab', (e, rawUrl?: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return { ok: false, tabs: [], error: '网页窗口不可用' }
    return createEntryWebToolTab(entry, rawUrl)
  })
  handle('web-tool:switch-tab', (e, tabId: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return []
    return switchEntryWebToolTab(entry, String(tabId ?? ''))
  })
  handle('web-tool:close-tab', (e, tabId: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return []
    return closeEntryWebToolTab(entry, String(tabId ?? ''))
  })
  handle('web-tool:reload', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) throw new Error('网页视图不可用，请重新打开插件')
    view.reload()
  })
  handle('web-tool:go-back', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    return view ? view.goBack() : false
  })
  handle('web-tool:go-forward', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    return view ? view.goForward() : false
  })
  handle('web-tool:navigate', (e, rawUrl: string) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return { ok: false, error: '网页视图不可用，请重新打开插件' }
    return view.navigateTo(String(rawUrl ?? ''))
  })
  handle('web-tool:get-zoom', (e, pluginId?: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (entry?.webToolView) return entry.webToolView.getZoomFactor()
    const key = typeof pluginId === 'string' && pluginId.trim() ? pluginId.trim() : entry?.pluginId ?? ''
    return key ? configStore.getWebToolZoomFactor(key) : 1.0
  })
  handle('web-tool:set-zoom', (e, factor: number, pluginId?: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (entry?.webToolView) return entry.webToolView.setZoomFactor(Number(factor))
    const key = typeof pluginId === 'string' && pluginId.trim() ? pluginId.trim() : entry?.pluginId ?? ''
    return key ? configStore.setWebToolZoomFactor(key, Number(factor)) : 1.0
  })
  handle('web-tool:step-zoom', (e, direction: 'in' | 'out' | 'reset') => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return 1.0
    const safeDir = direction === 'in' || direction === 'out' ? direction : 'reset'
    return view.stepZoom(safeDir)
  })
  handle('web-tool:list-bookmarks', (_e, pluginId: string) =>
    typeof pluginId === 'string' ? configStore.listWebToolBookmarks(pluginId) : []
  )
  handle(
    'web-tool:save-bookmark',
    (_e, pluginId: string, input: { id?: string; title: string; url: string }) =>
      configStore.upsertWebToolBookmark(String(pluginId ?? ''), input)
  )
  handle('web-tool:delete-bookmark', (_e, pluginId: string, bookmarkId: string) =>
    configStore.deleteWebToolBookmark(String(pluginId ?? ''), String(bookmarkId ?? ''))
  )
  handle('web-tool:clip-markdown', async (e, mode: 'selection' | 'article' = 'article') => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) {
      return {
        ok: false,
        mode,
        title: '',
        url: '',
        markdown: '',
        charCount: 0,
        error: '网页视图不可用，请重新打开插件'
      }
    }
    const safeMode = mode === 'selection' ? 'selection' : 'article'
    const extracted = await view.extractClipHtml(safeMode)
    if (!extracted.ok || !extracted.html.trim()) {
      return {
        ok: false,
        mode: extracted.mode,
        title: extracted.title,
        url: extracted.url,
        markdown: '',
        charCount: 0,
        hasSelection: extracted.hasSelection,
        error: extracted.error || '当前页面未提取到有效正文'
      }
    }
    try {
      const { createTurndown } = await loadConverter()
      const td = createTurndown()
      const rawMarkdown = td.turndown(extracted.html)
      const assembled = assembleClippedArticleMarkdown({
        title: extracted.title,
        url: extracted.url,
        bodyMarkdown: rawMarkdown,
        mode: extracted.mode
      })
      return {
        ok: true,
        mode: extracted.mode,
        title: extracted.title,
        url: extracted.url,
        markdown: assembled.markdown,
        charCount: assembled.charCount,
        hasSelection: extracted.hasSelection,
        truncated: extracted.truncated || assembled.truncated
      }
    } catch {
      return {
        ok: false,
        mode: extracted.mode,
        title: extracted.title,
        url: extracted.url,
        markdown: '',
        charCount: 0,
        hasSelection: extracted.hasSelection,
        error: '转换网页正文为 Markdown 失败，请重试'
      }
    }
  })
  handle('web-tool:open-external', async (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return false
    return view.openExternal()
  })
  handle('web-tool:reveal-local-file', async (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return false
    return view.revealLocalFile()
  })
  handle('web-tool:get-page-info', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return null
    return view.getPageInfo()
  })
  handle('web-tool:get-running', () => getRunningWebToolPluginIds())
  handle('web-tool:get-keep-alive', (_e, pluginId: string) =>
    typeof pluginId === 'string' ? configStore.isWebToolKeepAlive(pluginId) : false
  )
  handle('web-tool:set-keep-alive', (_e, pluginId: string, keepAlive: boolean) => {
    if (typeof pluginId !== 'string' || !pluginId.trim()) return false
    const next = configStore.setWebToolKeepAlive(pluginId, Boolean(keepAlive))
    const entry = standalonePluginWindows.get(pluginId)
    if (entry && isWebToolEntry(entry)) {
      if (next) {
        clearWebToolIdleTimer(entry)
        clearStandalonePluginIdleTimer(entry)
      } else if (entry.hidden) {
        destroyStandalonePluginWindow(entry, { silent: true })
      }
    }
    return next
  })
  handle('web-tool:destroy', (e, pluginId?: string) => {
    const isExternalTarget = typeof pluginId === 'string' && pluginId.trim().length > 0
    const entry = isExternalTarget
      ? standalonePluginWindows.get(pluginId.trim())
      : findStandalonePluginEntryBySender(e.sender)
    if (!entry || !isWebToolEntry(entry)) return false
    if (!isExternalTarget || entry.win.webContents.id === e.sender.id) {
      setImmediate(() => {
        if (!entry.win.isDestroyed()) destroyStandalonePluginWindow(entry, { silent: isExternalTarget })
      })
      return true
    }
    destroyStandalonePluginWindow(entry, { silent: true })
    return true
  })
  handle('web-tool:destroy-all', () => {
    let closed = 0
    for (const entry of Array.from(standalonePluginWindows.values())) {
      if (!isWebToolEntry(entry) || entry.win.isDestroyed()) continue
      destroyStandalonePluginWindow(entry, { silent: true })
      closed++
    }
    return closed
  })
  handle('web-tool:list-credentials', (_e, pluginId: string, origin?: string) =>
    typeof pluginId === 'string' ? configStore.listWebToolCredentials(pluginId, origin) : []
  )
  handle('web-tool:save-credential', (e, input: WebToolCredentialUpsertInput) => {
    const res = configStore.upsertWebToolCredential(input)
    findStandalonePluginEntryBySender(e.sender)?.webToolView?.resetAutoFillState()
    return res
  })
  handle(
    'web-tool:delete-credential',
    (e, credentialId: string, pluginId?: string, origin?: string) => {
      const res = configStore.deleteWebToolCredential(credentialId, pluginId, origin)
      findStandalonePluginEntryBySender(e.sender)?.webToolView?.resetAutoFillState()
      return res
    }
  )
  handle('web-tool:fill-credential', async (e, credentialId: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    const view = entry?.webToolView
    if (!entry || !view || view.isLocalHtml) {
      return { ok: false, reason: 'no-password-field', error: '当前网页视图不可用' }
    }
    const dec = configStore.getDecryptedWebToolCredentialDetailed(String(credentialId ?? ''))
    if (!dec.ok) {
      return { ok: false, reason: dec.reason, error: dec.error || '无法解密已存密码' }
    }
    if (dec.cred.pluginId !== entry.pluginId) {
      return { ok: false, reason: 'not-found', error: '此账号不属于当前插件' }
    }
    const filled = await view.fillCredentialsDetailed(
      dec.cred.username,
      dec.cred.password,
      dec.cred.origin,
      false
    )
    if (filled.ok) return { ok: true }
    if (filled.reason === 'origin-mismatch') {
      return { ok: false, reason: filled.reason, error: '当前页面域名与已存账号不一致，已拒绝自动填入' }
    }
    return { ok: false, reason: filled.reason, error: '当前页面未找到可填入的登录密码框' }
  })
  handle('web-tool:capture-form-credential', async (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view || view.isLocalHtml) return null
    return view.readLiveFormCredentials()
  })
  handle('web-tool:confirm-pending-credential', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view || view.isLocalHtml) return { ok: false, error: '当前网页视图不可用' }
    return view.confirmPendingCredential()
  })
  handle('web-tool:dismiss-pending-credential', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    view?.dismissPendingCredential()
    return true
  })
  handle('web-tool:find-query', async (e, options: WebToolFindOptions) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) {
      return {
        query: typeof options?.query === 'string' ? options.query : '',
        total: 0,
        activeIndex: -1,
        engine: 'dom' as const,
        termStats: [],
        items: []
      }
    }
    return view.findInPageSmart(options)
  })
  handle(
    'web-tool:find-jump',
    async (
      e,
      params: { mode: 'index' | 'step'; index?: number; delta?: number; termFilter?: number | null }
    ) => {
      const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
      if (!view) return { activeIndex: -1, total: 0, engine: 'dom' as const }
      return view.stepFindMatch(params)
    }
  )
  handle('web-tool:find-clear', async (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return false
    return view.clearFindInPage()
  })
  handle('web-tool:read-selection', async (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    if (!view) return ''
    return view.readSelectionForFind()
  })
  handle('web-tool:focus-page', (e) => {
    const view = findStandalonePluginEntryBySender(e.sender)?.webToolView
    return view ? view.focusPage() : false
  })
  handle('plugin-window:get-init-state', (e) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (!entry) return null
    entry.standbyMounted = true
    const editPayload = entry.pendingEditPayload
    entry.pendingEditPayload = null
    const initialText = entry.pendingInitialText
    entry.pendingInitialText = null
    const invocationContext = entry.pendingInvocationContext
    entry.pendingInvocationContext = null
    const handoff = entry.pendingHandoff
    entry.pendingHandoff = null
    return {
      pluginId: entry.pluginId,
      editPayload,
      initialText,
      invocationContext,
      handoff,
      plugins: pluginStore.listPlugins(),
      customCategories: pluginStore.listCustomCategories(),
      noteAvailability: getPluginNoteAvailability(),
      isMac: process.platform === 'darwin',
      visible: !entry.hidden,
      maximized: !entry.win.isDestroyed() && (entry.win.isMaximized() || entry.pendingDefaultMaximize),
      pinned: entry.pinned,
      revealRevision: entry.revealRevision
    }
  })
  ipcMain.on('plugin-window:ready', (e, pluginId: string, revealRevision: number) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (
      !entry || entry.pluginId !== pluginId || entry.revealRevision !== revealRevision ||
      !isAppRenderer(e) || (entry.hidden && !entry.prewarming)
    ) return
    entry.contentPainted = true
    entry.prewarming = false
    if (entry.hidden) {
      entry.win.webContents.setBackgroundThrottling(true)
      return
    }
    revealStandalonePluginWindowIfReady(entry)
    deliverStandalonePluginEdit(entry)
    deliverStandalonePluginInitialText(entry)
    deliverStandalonePluginHandoff(entry)
  })
  ipcMain.on('plugin-window:load-error', (e, detail: string) => {
    const entry = findStandalonePluginEntryBySender(e.sender)
    if (entry && isAppRenderer(e) && typeof detail === 'string') {
      failStandalonePluginWindow(entry, detail.slice(0, 500))
    }
  })
  ipcMain.on('widget:ready', (e) => {
    if (!widgetWindow || widgetWindow.isDestroyed() || widgetWindow.webContents.id !== e.sender.id) return
    widgetContentPainted = true
    if (!widgetRevealed) revealWidgetWindowIfReady()
  })
  ipcMain.on('alert:ready', (e) => {
    if (!alertWindow || alertWindow.isDestroyed() || alertWindow.webContents.id !== e.sender.id) return
    alertContentPainted = true
    revealAlertWindowIfReady()
  })
  ipcMain.on('pin:ready', (_e, pinId: string) => {
    if (typeof pinId === 'string' && pinId) {
      screenshotService?.markPinReady(pinId)
    }
  })
  ipcMain.on(
    'plugin-window:note-target',
    (
      e,
      vaultPath: string | null,
      noteId: string | null,
      meta?: { title?: string; revision?: number; isLocked?: boolean }
    ) => {
      if (e.sender !== mainWindow?.webContents || !isAppRenderer(e)) return
      const prevAvail = getPluginNoteAvailability()
      const currentVault = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
      if (typeof vaultPath === 'string' && currentVault === vaultPath && typeof noteId === 'string' && noteId) {
        const dbNote = activeDb!.getNoteTargetMeta(noteId)
        if (dbNote && !dbNote.isDeleted) {
          pluginWriteback.setActiveTarget(
            {
              vaultPath,
              noteId,
              noteTitle: typeof meta?.title === 'string' ? meta.title : dbNote.title,
              revision: typeof meta?.revision === 'number' ? meta.revision : dbNote.revision,
              isLocked: typeof meta?.isLocked === 'boolean' ? meta.isLocked : dbNote.isLocked,
              sessionUnlocked: lockSessionUnlocked
            },
            currentVault
          )
        } else {
          pluginWriteback.setActiveTarget(null, currentVault)
        }
      } else {
        pluginWriteback.setActiveTarget(null, currentVault)
      }
      const nextAvail = getPluginNoteAvailability()
      if (
        prevAvail.canInsert !== nextAvail.canInsert ||
        prevAvail.activeNoteId !== nextAvail.activeNoteId ||
        prevAvail.activeNoteTitle !== nextAvail.activeNoteTitle ||
        prevAvail.activeNoteLocked !== nextAvail.activeNoteLocked
      ) {
        broadcastPluginNoteAvailability()
      }
    }
  )
  ipcMain.on(
    'plugin-window:insert-ack',
    (e, requestId: string, ack: boolean | PluginNoteInsertResponse) => {
      if (e.sender === mainWindow?.webContents && isAppRenderer(e) && typeof requestId === 'string') {
        pluginWriteback.ackInsert(requestId, ack)
      }
    }
  )
  handle(
    'plugin-window:insert-to-main',
    async (
      e,
      markdown: string,
      options?: PluginNoteInsertOptions
    ): Promise<PluginNoteInsertResponse> => {
      if (!findStandalonePluginEntryBySender(e.sender) || typeof markdown !== 'string' || !markdown) {
        return { status: 'unavailable' }
      }
      const currentVault = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
      const response = await pluginWriteback.dispatchInsert({
        requestId: options?.requestId,
        markdown,
        invocationId: options?.invocationId,
        mode: options?.mode,
        allowTargetFallback: options?.allowTargetFallback,
        currentVaultPath: currentVault,
        sessionUnlocked: lockSessionUnlocked,
        verifyNote: verifyActiveDbNoteState,
        sendToRenderer: sendConfirmedInsertToMainWindow
      })
      if (response.status === 'inserted' || response.status === 'duplicate') {
        clearStandalonePluginBackgroundFlags()
        ensureMainWindow(true)
      }
      return response
    }
  )

  // Screenshot & Screen-Pin Plugin Service
  const requireScreenshot = (): ScreenshotService => {
    if (!screenshotService) throw new Error('截图服务尚未初始化')
    return screenshotService
  }
  handle('screenshot:get-state', () => requireScreenshot().getState())
  handle('screenshot:get-config', () => requireScreenshot().getConfig())
  handle(
    'screenshot:update-config',
    (
      _e,
      patch: {
        capturePinShortcut?: string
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
  handle('pin:ocr', (_e, id: string, language?: 'auto' | 'zh' | 'en') =>
    requireScreenshot().ocrPin(id, language === 'zh' || language === 'en' ? language : 'auto')
  )
  handle('pin:open-in-ocr', (_e, id: string) => requireScreenshot().openPinInOcr(id))
  handle('screenshot:ocr-image', (_e, dataUrl: string, language?: 'auto' | 'zh' | 'en') =>
    requireScreenshot().ocrImageDataUrl(dataUrl, {
      language: language === 'zh' || language === 'en' ? language : 'auto',
      copyToClipboard: true
    })
  )
  handle('screenshot:open-image-in-ocr', (_e, dataUrl: string) =>
    requireScreenshot().openDataUrlInOcr(dataUrl)
  )
  handle('pin:save', (_e, id: string) => requireScreenshot().savePinAsPng(id))
  handle('pin:insert-to-note', (_e, id: string) => requireScreenshot().insertPinToActiveNote(id))
  handle('screenshot:insert-data-url', (_e, dataUrl: string, requestId?: string) =>
    requireScreenshot().insertDataUrlToActiveNote(dataUrl, requestId)
  )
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
    if (active && configStore.getMemoryPolicy() === 'performance' && pluginStore?.isPluginEnabled('builtin.screenshot-pin')) {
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
  handle('shortcuts:set-paused', (e, paused: boolean) =>
    setShortcutsPausedForSender(e.sender, paused)
  )
  handle('shortcuts:trigger-global', (_e, id: GlobalShortcutId) =>
    requireGlobalShortcuts().trigger(id)
  )
  handle('shortcuts:set-high-priority', (_e, enabled: boolean) =>
    requireGlobalShortcuts().setHighPriorityEnabled(enabled)
  )
  handle('shortcuts:reclaim-global', () => {
    clearAllShortcutRecordingLocks()
    return requireGlobalShortcuts().reclaimAll()
  })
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

  // Signed Hot-Bundle Update & Release Checks
  handle('app:get-update-status', () => requireUpdateService().getStatus())
  handle('app:get-update-prefs', () => configStore.getUpdatePrefs())
  handle('app:set-update-prefs', (_e, patch: Partial<UpdatePreferences>) => {
    const next = configStore.updateUpdatePrefs(patch)
    updateService?.refreshStatus()
    return next
  })
  handle('app:check-updates', () => requireUpdateService().checkForUpdates())
  handle('app:install-hot-update', (_e, options?: { forceRetry?: boolean }) =>
    requireUpdateService().downloadAndInstallHotUpdate(options)
  )
  handle('app:restart-to-apply-update', () => {
    relaunchOnQuit = true
    setImmediate(() => app.quit())
    return true
  })
  handle('app:rollback-hot-update', () => {
    requireUpdateService().rollbackToBuiltinVersion()
    relaunchOnQuit = true
    setImmediate(() => app.quit())
    return true
  })
  handle('app:open-update-download', async (_e, url?: string) => {
    const status = requireUpdateService().getStatus()
    const target =
      (typeof url === 'string' && url.trim()) || status.fullDownloadUrl || status.releasePageUrl || ''
    const parsed = target ? URL.parse(target) : null
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
      throw new Error('无效的更新下载链接')
    }
    await shell.openExternal(parsed.href)
    return true
  })

  // Privacy: Strict Offline Mode & Transparent Network Audit Log
  handle('privacy:get-network-audit', () => networkGuard.getSnapshot())
  handle('privacy:set-strict-offline', (_e, enabled: boolean) => {
    const saved = configStore.updatePrivacyNetworkConfig({ strictOfflineMode: Boolean(enabled) })
    networkGuard.setStrictOfflineMode(saved.strictOfflineMode)
    if (saved.strictOfflineMode) {
      activeSync?.notifyNetworkOffline()
    } else if (net.isOnline()) {
      activeSync?.notifyNetworkOnline()
    }
    return networkGuard.getSnapshot()
  })
  handle('privacy:clear-network-audit', () => networkGuard.clearLog())
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    ensureMainWindow(true, { explicitAppActivate: true })
  })
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  configStore = new ConfigStore(app.getPath('userData'), createOsCryptoAdapter())
  hydrateMainWindowPreference()
  hydratePluginWindowPreferences()
  networkGuard.setStrictOfflineMode(configStore.getPrivacyNetworkConfig().strictOfflineMode)
  networkGuard.installSessionGuard(session.defaultSession, 'renderer', {
    skipLoopback: !app.isPackaged
  })
  networkGuard.onChanged((snapshot) => scheduleBroadcastNetworkAudit(snapshot))
  updateService = new HotUpdateService({
    updatesDir: getHotUpdatesDir(),
    currentVersion: process.env.MARKVAULT_ACTIVE_VERSION || app.getVersion(),
    builtinVersion: process.env.MARKVAULT_BUILTIN_VERSION || app.getVersion(),
    runningHotBundle: process.env.MARKVAULT_UPDATE_SOURCE === 'hot-bundle',
    getFeedUrl: () => configStore.getUpdatePrefs().customFeedUrl,
    getAutoCheckEnabled: () => configStore.getUpdatePrefs().autoCheckEnabled,
    onStatusChange: (status) => broadcastUpdateStatus(status)
  })
  pluginStore = new PluginStore(app.getPath('userData'))
  screenshotService = new ScreenshotService({
    userDataDir: app.getPath('userData'),
    preloadPath: path.join(__dirname, '../preload/index.js'),
    getRendererEntryUrl: () => rendererEntryUrl,
    getTheme: () => configStore.getAppConfig().theme,
    getMemoryPolicy: () => configStore.getMemoryPolicy(),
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
    insertAttachmentPngToMain: async (buf, fileName, requestId) => {
      const currentVault = activeDb && !activeDb.isClosed() ? activeDb.paths.root : null
      const res = await pluginWriteback.insertAttachmentWithConfirm({
        requestId,
        buffer: buf,
        fileName,
        mimeType: 'image/png',
        altText: '截图',
        currentVaultPath: currentVault,
        sessionUnlocked: lockSessionUnlocked,
        verifyNote: verifyActiveDbNoteState,
        findExistingBySha256: (sha256) =>
          activeDb && !activeDb.isClosed() ? activeDb.findAttachmentBySha256(sha256) : null,
        saveAttachment: async (buffer, name, mimeType) => {
          if (!activeDb || activeDb.isClosed()) return null
          return runDbWrite(() => {
            const att = requireDb().saveAttachmentBuffer(buffer, name, mimeType)
            activeSync?.notifyLocalChange()
            return { id: att.id, relPath: att.relPath }
          })
        },
        rollbackUnreferencedAttachment: async (attachmentId) => {
          if (!activeDb || activeDb.isClosed()) return
          await runDbWrite(() => {
            if (activeDb && !activeDb.isClosed()) {
              activeDb.deleteAttachmentIfUnreferenced(attachmentId)
            }
          })
        },
        sendToRenderer: (req) => {
          const win = ensureMainWindow(true)
          if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
          win.webContents.send('plugin-window:insert-request', req)
          return true
        }
      })
      if (res.ok) {
        clearStandalonePluginBackgroundFlags()
      }
      return res
    },
    onBeautify: dataUrl => openStandalonePluginWindow('builtin.screenshot-beautifier', {
      handoff: { kind:'image-beautify-transfer', id:randomUUID(), createdAt:Date.now(), sourcePluginId:'builtin.screenshot-pin', dataUrl }
    }),
    onEditInWorkbench: (payload) => {
      openStandalonePluginWindow('builtin.screenshot-pin:manager', { editPayload: payload })
    },
    onOpenManager: () => {
      openStandalonePluginWindow('builtin.screenshot-pin:manager')
    },
    onCaptureStarted: () => recordPluginOpen('builtin.screenshot-pin'),
    hideWidgetForCapture: () => hideWidgetForCapture(),
    restoreWidgetAfterCapture: () => restoreWidgetAfterCapture(),
    hideAuxWindowsForCapture: () => {
      // Hide Orb Menu panel and Screenshot Manager if visible; leave all other independent plugins untouched
      // so taking a screenshot never kills or interferes with open JSON/SQL/OCR/Clipboard/etc. windows.
      let hidAny = false
      if (orbMenuWindow && !orbMenuWindow.isDestroyed() && orbMenuWindow.isVisible()) {
        closeOrbMenuWindow({ scheduleTuck: false, keepForeground: true })
        hidAny = true
      }
      const manager = standalonePluginWindows.get('builtin.screenshot-pin:manager')
      if (manager && !manager.hidden && !manager.win.isDestroyed() && manager.win.isVisible()) {
        manager.hidden = true
        manager.revealed = false
        manager.win.webContents.send('plugin-window:visibility', false, manager.revealRevision)
        manager.win.webContents.setBackgroundThrottling(true)
        manager.win.hide()
        scheduleClosedStandalonePluginRecycling(manager, 30_000)
        hidAny = true
      }
      return hidAny
    },
    manageGlobalShortcuts: false,
    onShortcutConfigChanged: (accelerator) => {
      globalShortcutManager?.syncExternalAccelerator('screenshotCapture', accelerator)
    },
    onCopiedImage: (dataUrl) => {
      clipboardHistoryService?.recordImageDataUrl(dataUrl)
    },
    onRecognizeImage: async (dataUrl, language = 'auto') => {
      const { recognizeWorkbenchImage } = await import('./plugins/workbenchService')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('OCR 识别超时')), 45_000)
      try {
        return await recognizeWorkbenchImage(
          dataUrl,
          language,
          app.getAppPath(),
          app.isPackaged ? process.resourcesPath : null,
          controller.signal
        )
      } finally {
        clearTimeout(timer)
      }
    },
    onOpenInOcrTool: (dataUrl) => {
      if (!pluginStore?.isPluginEnabled('builtin.ocr-tool')) {
        return false
      }
      return openStandalonePluginWindow('builtin.ocr-tool', {
        handoff: {
          kind: 'ocr-image-data',
          id: randomUUID(),
          createdAt: Date.now(),
          sourcePluginId: 'builtin.screenshot-pin',
          dataUrl
        }
      })
    },
    copyTextToClipboard: async (text) => {
      if (!text) return false
      const runCopy = () => writeSystemClipboardText(text)
      return clipboardHistoryService
        ? clipboardHistoryService.runWithClipboardWriteLock(runCopy)
        : runCopy()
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
      : process.platform === 'win32'
        ? new WinMouseHookBridge({
            scriptPath: resolveWinMouseHookScriptPath({
              isPackaged: app.isPackaged,
              resourcesPath: process.resourcesPath,
              appPath: app.getAppPath()
            }),
            fallbackDir: path.join(app.getPath('userData'), 'bin'),
            onTriggered: (id) => globalShortcutManager?.handleTapTriggered(id),
            onStatusChanged: () => {
              globalShortcutManager?.handleTapStatusChanged()
            }
          })
        : undefined
  macEventTapBridge = process.platform === 'darwin' ? (macEventTap as MacEventTapBridge) : null

  globalShortcutManager = new GlobalShortcutManager({
    userDataDir: app.getPath('userData'),
    platform: process.platform,
    initialOverrides: {
      screenshotCapture: initialShotCfg.capturePinShortcut,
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
  globalShortcutManager.setExternalAppBindings(configStore.getOrbExternalApps(), { strict: false })

  const initialHistoryRetention = configStore.getHistoryRetentionConfig()
  screenshotService?.setHistoryCapacity(
    initialHistoryRetention.screenshotMaxItems,
    initialHistoryRetention.screenshotMaxBytes
  )

  const applyMemoryPolicyProfile = (profile: MemoryPolicyProfile): void => {
    activeSync?.setWorkerIdleTerminateMs(profile.workerIdleTerminateMs)
    pluginScriptRunner.setIdleTerminateMs(
      Math.max(10_000, Math.round(profile.workerIdleTerminateMs * 0.67))
    )
    // Memory policy switches adjust hot-cache budgets only; history retention capacity stays independent.
    screenshotService?.setHotCacheBudget(profile.screenshotSoftKeep)
    clipboardHistoryService?.setHotCacheBudget(profile.clipboardSoftKeepImages)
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
          if (pid > 0) {
            roles.set(
              pid,
              entry.pluginId === WARM_STANDBY_PLUGIN_ID
                ? '插件快速启动常驻'
                : entry.hidden
                  ? `独立插件（待命）：${entry.label}`
                  : `独立插件：${entry.label}`
            )
          }
        }
      }
    } catch {
      // ignore closing window
    }
    return roles
  }

  memoryManager = new MemoryManager({
    initialPolicy: configStore.getMemoryPolicy(),
    getAppMetrics: (includeProcessDetails) => {
      const roles = includeProcessDetails ? resolveProcessRoles() : null
      return app.getAppMetrics().map((m) => {
        const sample = { type: m.type, workingSetSizeKb: m.memory?.workingSetSize ?? 0 }
        if (!roles) return sample
        return {
          ...sample,
          pid: m.pid,
          role:
            roles.get(m.pid) ??
            (m.serviceName?.includes('Network') ? '网络服务' : undefined) ??
            (m.name && m.name !== m.type ? m.name : undefined),
          privateBytesKb: m.memory?.privateBytes,
          cpuPercent: m.cpu?.percentCPUUsage
        }
      })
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
    getActivityState: () => {
      const mainWindowVisible = Boolean(
        mainWindow &&
          !mainWindow.isDestroyed() &&
          mainWindow.isVisible() &&
          !mainWindow.isMinimized()
      )
      let visibleStandalonePluginCount = 0
      for (const entry of standalonePluginWindows.values()) {
        if (
          entry.pluginId !== WARM_STANDBY_PLUGIN_ID &&
          !entry.hidden &&
          !entry.win.isDestroyed() &&
          entry.win.isVisible() &&
          !entry.win.isMinimized()
        ) {
          visibleStandalonePluginCount += 1
        }
      }
      const syncInProgress = activeSync?.getStatus().state === 'syncing'
      return {
        mainWindowVisible,
        visibleStandalonePluginCount,
        syncInProgress
      }
    },
    getOcrDiskBytes: () => ocrSessionStore?.getDiskBytes() ?? 0,
    getScreenshotMemoryStats: () =>
      screenshotService?.getMemoryStats() ?? {
        historyCount: 0,
        historyBytes: 0,
        historyDiskBytes: 0,
        pinBytes: 0,
        activePinCount: 0
      },
    getClipboardMemoryStats: () =>
      clipboardHistoryService?.getMemoryStats() ?? {
        itemCount: 0,
        imageCount: 0,
        inMemoryBytes: 0,
        diskBlobCount: 0,
        diskBlobBytes: 0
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
    reclaimDatabaseMemory: (mode) => {
      aiRuntime?.onMemoryTrim()
      closeAllAiHistoryDbs()
      return activeDb ? activeDb.reclaimMemory(mode) : 0
    },
    clearSessionCaches: async (clearHttpCache) => {
      if (clearHttpCache) {
        await session.defaultSession.clearCache()
      }
    },
    clearFolderSearchCache: async () => {
      for (const entry of standalonePluginWindows.values()) {
        if (
          entry.pluginId === FOLDER_SEARCH_PLUGIN_ID &&
          !entry.hidden &&
          !entry.win.isDestroyed() &&
          entry.win.isVisible() &&
          !entry.win.isMinimized()
        ) {
          // Folder search plugin is currently visible; leave its active index intact
          return 0
        }
      }
      const { clearFolderSearchCache } = await import('./plugins/folderSearchService')
      return clearFolderSearchCache()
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
    destroyIdleAuxWindows: ({ reason, mode, osPressure }) => {
      let destroyed = false
      const keepFrequent =
        mode === 'gentle' &&
        osPressure === 'normal' &&
        (reason === 'idle' || reason === 'pressure' || reason === 'resume')
      if (!keepFrequent && standalonePrewarmTimer) {
        clearTimeout(standalonePrewarmTimer)
        standalonePrewarmTimer = null
      }
      if (!keepFrequent && standbyReplenishTimer) {
        clearTimeout(standbyReplenishTimer)
        standbyReplenishTimer = null
      }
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
      const keepCaptureWarm =
        keepFrequent &&
        configStore.getMemoryPolicy() === 'performance' &&
        frequentStandalonePluginIds.has('builtin.screenshot-pin:manager')
      if (!keepCaptureWarm && screenshotService?.destroyWarmCaptureWindow()) {
        destroyed = true
      }
      for (const entry of Array.from(standalonePluginWindows.values())) {
        const keepWebAlive = keepFrequent && isWebToolKeepAlive(entry.pluginId)
        if (entry.hidden && !keepWebAlive && destroyEntryWebToolView(entry)) {
          destroyed = true
        }
        if (
          entry.hidden &&
          !entry.win.isDestroyed() &&
          !keepWebAlive &&
          (!keepFrequent || !frequentStandalonePluginIds.has(entry.pluginId))
        ) {
          destroyStandalonePluginWindow(entry, { silent: true })
          destroyed = true
        }
      }
      return destroyed
    },
    trimScreenshotHistory: (mode) =>
      screenshotService?.trimHistoryForMemoryPressure(mode) ?? 0,
    trimPluginRuntimes: (mode) => pluginRuntimeRegistry.trimAll(mode),
    trimClipboardHistory: (mode) =>
      clipboardHistoryService?.trimForMemoryPressure(mode) ?? 0,
    notifyRendererTrim: (mode) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('app:memory-trim', mode)
        }
      }
    },
    dispatchRendererTrim: async (mode, meta) => {
      const isWindowVisiblyActive = (win: BrowserWindow): boolean => {
        if (win.isDestroyed()) return false
        for (const entry of standalonePluginWindows.values()) {
          if (entry.win === win) {
            // Open standalone plugin windows (even when temporarily unfocused) count as visible
            return !entry.hidden && win.isVisible() && !win.isMinimized()
          }
        }
        if (win === widgetWindow) {
          return widgetRequestedVisible && win.isVisible() && !win.isMinimized()
        }
        return win.isVisible() && !win.isMinimized()
      }

      const resolveWindowRoleLabel = (win: BrowserWindow): string => {
        if (win === mainWindow) return '主窗口'
        if (win === widgetWindow) return '桌面小工具'
        if (win === alertWindow) return '提醒浮窗'
        for (const entry of standalonePluginWindows.values()) {
          if (entry.win === win) {
            return entry.pluginId === WARM_STANDBY_PLUGIN_ID
              ? '插件待命窗口'
              : `独立插件：${entry.label}`
          }
        }
        return win.getTitle() || '辅助窗口'
      }

      const targets = BrowserWindow.getAllWindows()
        .filter((win) => !win.isDestroyed())
        .map((win) => ({
          win,
          visible: isWindowVisiblyActive(win),
          role: resolveWindowRoleLabel(win)
        }))
        // Prioritize hidden windows first so background/cold renderers release before visible ones
        .sort((a, b) => Number(a.visible) - Number(b.visible))

      const requestId = meta.requestId
      const receiptTimeoutMs = 450
      const receiptPromises: Array<Promise<MemoryTrimWindowReceipt>> = []

      for (const { win, visible, role } of targets) {
        if (win.isDestroyed() || isQuitting) continue
        if (meta.hiddenWindowsOnly && visible) {
          // User is actively using a visible standalone plugin while main window is hidden:
          // reclaim hidden windows only and leave visible plugin input, preview, and tasks untouched.
          continue
        }
        const wc = win.webContents
        if (wc.isDestroyed()) continue
        const clearBlinkCache = mode === 'deep' || !visible
        const wcId = wc.id
        const canCollectReceipt =
          Boolean(requestId) &&
          !wc.isLoading() &&
          memoryTrimCapableWebContents.has(wcId)

        if (!canCollectReceipt) {
          wc.send('app:memory-trim', mode, {
            ...meta,
            windowVisible: visible,
            clearBlinkCache
          })
          continue
        }

        const key = `${requestId}:${wcId}`
        const dispatchedAt = performance.now()
        const receiptPromise = new Promise<MemoryTrimWindowReceipt>((resolve) => {
          let settled = false
          const cleanup = () => {
            pendingMemoryTrimReceipts.delete(key)
            activeTrimReceiptAborts.delete(abortForQuit)
            clearTimeout(timer)
            if (!wc.isDestroyed()) {
              wc.removeListener('destroyed', onClosed)
            }
            if (!win.isDestroyed()) {
              win.removeListener('closed', onClosed)
            }
          }
          const finish = (receipt: MemoryTrimWindowReceipt) => {
            if (settled) return
            settled = true
            cleanup()
            resolve(receipt)
          }
          const makeStatusReceipt = (status: 'closed' | 'timeout'): MemoryTrimWindowReceipt => ({
            webContentsId: wcId,
            windowRole: role,
            windowVisible: visible,
            status,
            durationMs: Math.round((performance.now() - dispatchedAt) * 100) / 100,
            beforeEntries: 0,
            afterEntries: 0,
            evictedEntries: 0,
            beforeApproxBytes: 0,
            afterApproxBytes: 0,
            evictedApproxBytes: 0,
            blinkCacheCleared: false
          })
          const onClosed = () => finish(makeStatusReceipt('closed'))
          const abortForQuit = () => finish(makeStatusReceipt('closed'))
          const timer = setTimeout(() => finish(makeStatusReceipt('timeout')), receiptTimeoutMs)
          timer.unref?.()

          activeTrimReceiptAborts.add(abortForQuit)
          wc.once('destroyed', onClosed)
          win.once('closed', onClosed)
          pendingMemoryTrimReceipts.set(key, (ack) => {
            const beforeEntries = Math.max(0, Number(ack.beforeEntries) || 0)
            const afterEntries = Math.max(0, Number(ack.afterEntries) || 0)
            const beforeApproxBytes = Math.max(0, Number(ack.beforeApproxBytes) || 0)
            const afterApproxBytes = Math.max(0, Number(ack.afterApproxBytes) || 0)
            finish({
              webContentsId: wcId,
              windowRole: role,
              windowVisible: visible,
              status: ack.status === 'error' ? 'error' : 'ok',
              durationMs:
                typeof ack.durationMs === 'number' && Number.isFinite(ack.durationMs)
                  ? Math.round(ack.durationMs * 100) / 100
                  : Math.round((performance.now() - dispatchedAt) * 100) / 100,
              beforeEntries,
              afterEntries,
              evictedEntries: Math.max(0, beforeEntries - afterEntries),
              beforeApproxBytes,
              afterApproxBytes,
              evictedApproxBytes: Math.max(0, beforeApproxBytes - afterApproxBytes),
              blinkCacheCleared: Boolean(ack.blinkCacheCleared),
              ...(ack.error ? { error: String(ack.error) } : {})
            })
          })

          try {
            wc.send('app:memory-trim', mode, {
              ...meta,
              windowVisible: visible,
              clearBlinkCache
            })
          } catch (err) {
            finish({
              ...makeStatusReceipt('closed'),
              status: 'error',
              error: err instanceof Error ? err.message : String(err)
            })
          }
        })
        receiptPromises.push(receiptPromise)
      }

      if (receiptPromises.length === 0) return []
      return Promise.all(receiptPromises)
    },
    onPolicyChanged: (_policy, profile) => {
      applyMemoryPolicyProfile(profile)
    }
  })
  applyMemoryPolicyProfile(memoryManager.getPolicyProfile())
  memoryManager.start()
  const initialTheme = configStore.getAppConfig().theme
  nativeTheme.themeSource = getNativeThemeSource(initialTheme)
  nativeTheme.on('updated', () => {
    if (configStore.getAppConfig().theme === 'system') updateWindowThemeBackgrounds('system')
  })

  // Serve AI-generated 100% offline plugins & studio previews on an isolated scheme with its own strict offline CSP
  // so inline plugin scripts run cleanly while keeping MarkVault's parent renderer locked to `script-src 'self'`.
  protocol.handle('mv-offline-app', (request) => {
    try {
      if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405 })
      const url = new URL(request.url)
      const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'
      const rawId = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      let rawHtml: string | null = null
      if (url.host === 'installed') {
        rawHtml = pluginStore?.readAiHtmlAppSource(rawId) ?? null
      } else if (url.host === 'preview') {
        rawHtml = offlineAppPreviewCache.get(rawId) ?? null
      } else {
        return new Response('Forbidden', { status: 403 })
      }
      if (!rawHtml) {
        return new Response('Not Found', { status: 404 })
      }
      const doc = buildOfflineAppDocument(rawHtml, { theme })
      return new Response(doc, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': OFFLINE_AI_APP_CSP
        }
      })
    } catch {
      return new Response('Internal Error', { status: 500 })
    }
  })

  // Serve active capture frames and disk-backed screenshot history zero-copy via capture-frame://
  protocol.handle('capture-frame', async (request) => {
    try {
      const url = new URL(request.url)
      const isFrameRequest = url.host === 'frame'
      const isHistoryRequest = url.host === 'history'
      if ((!isFrameRequest && !isHistoryRequest) || request.method !== 'GET') {
        return new Response('Forbidden', { status: 403 })
      }
      const resourceId = decodeURIComponent(url.pathname.slice(1))
      if (isFrameRequest && resourceId === '__warmup') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
          }
        })
      }
      const resource = isHistoryRequest
        ? screenshotService?.getHistoryImageResource(resourceId)
        : ruler?.resource(resourceId) ?? screenshotService?.getCaptureFrameResource(resourceId)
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

  // Serve custom user background image securely via app-bg://custom/custom-bg-xxx.png
  protocol.handle('app-bg', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'custom' || url.username || url.password || request.method !== 'GET') {
        return new Response('Forbidden', { status: 403 })
      }
      const rawName = decodeURIComponent(url.pathname.slice(1))
      if (!/^custom-bg-[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif|avif)$/i.test(rawName)) {
        return new Response('Forbidden', { status: 403 })
      }
      const dir = path.resolve(app.getPath('userData'), 'backgrounds')
      const fullPath = path.resolve(dir, rawName)
      if (!fullPath.startsWith(dir + path.sep)) {
        return new Response('Forbidden', { status: 403 })
      }
      const mime = mimeTypeFromExt(path.extname(fullPath))
      const stat = await fs.promises.stat(fullPath).catch(() => null)
      if (!mime.startsWith('image/') || !stat?.isFile()) {
        return new Response('Background not found', { status: 404 })
      }
      const file = await net.fetch(pathToFileURL(fullPath).href)
      return new Response(file.body, {
        status: file.status,
        headers: {
          'Content-Type': mime,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, max-age=31536000, immutable'
        }
      })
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
      const reqOrigin = request.headers.get('origin') || ''
      const allowLocalCors =
        !reqOrigin ||
        reqOrigin === 'null' ||
        reqOrigin.startsWith('file://') ||
        /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(reqOrigin)
      return new Response(file.body, {
        status: file.status,
        headers: {
          'Content-Type': mime,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          ...(allowLocalCors ? { 'Access-Control-Allow-Origin': '*' } : {}),
          ETag: etag,
          // Only mark 64-hex SHA-256 content-addressed assets immutable; named/imported assets revalidate
          'Cache-Control': isContentAddressed ? 'private, max-age=86400, immutable' : 'private, no-cache'
        }
      })
    } catch {
      return new Response('Forbidden', { status: 403 })
    }
  })

  ocrSessionStore = new OcrSessionStore(app.getPath('userData'))
  const ensureClipboardHistoryService = () => {
    if (clipboardHistoryService || !pluginStore.isPluginEnabled('builtin.clipboard-history')) return
    const retention = configStore.getHistoryRetentionConfig()
    clipboardHistoryService = new ClipboardHistoryService(app.getPath('userData'), broadcastClipboardHistoryState, {
      clipboardHooks: nativeClipboardHooks,
      maxItems: retention.clipboardMaxItems,
      maxTotalChars: retention.clipboardMaxTotalChars,
      softKeepImages: memoryManager?.getPolicyProfile().clipboardSoftKeepImages
    })
    clipboardHistoryService.start()
  }
  pluginRuntimeRegistry.register('builtin.clipboard-history', {
    onEnable: ensureClipboardHistoryService,
    onDisable: () => {
      clipboardHistoryService?.stop()
      clipboardHistoryService?.unloadMemory()
      clipboardHistoryService = null
      clipboardSubscriberCounts.clear()
      clipboardPrevExternalPid = null
    },
    getMemoryStats: () => ({
      active: !!clipboardHistoryService, windowCount: 0,
      approxBytes: clipboardHistoryService?.getMemoryStats().inMemoryBytes ?? 0
    })
  })
  if (pluginStore.isPluginEnabled('builtin.clipboard-history')) {
    await pluginRuntimeRegistry.notifyEnabled('builtin.clipboard-history')
  }

  registerIpcHandlers()

  // Initialize local loopback MCP Bridge if enabled in user settings (auto-deploys hot-updateable shim)
  void ensureMcpBridgeService()
    .initializeFromConfig()
    .catch((err) => {
      console.warn('[MarkVault] Failed to initialize MCP bridge:', err)
    })

  // Auto-open last used vault if it still exists on disk
  const lastVault = configStore.getAppConfig().currentVaultPath
  if (lastVault && fs.existsSync(lastVault)) {
    try {
      await openVault(lastVault)
    } catch {
      // Let welcome screen handle recovery
    }
  }

  app.on('browser-window-blur', (_event, blurredWin) => {
    if (
      blurredWin &&
      !blurredWin.isDestroyed() &&
      blurredWin !== orbWindow &&
      blurredWin !== orbMenuWindow
    ) {
      lastNonOrbFocusedWindow = blurredWin
      lastNonOrbBlurAt = Date.now()
    }
  })

  createWindow()
  setupAppTray()
  restoreStickyWindows()
  restoreFloatingOrbIfEnabled()

  globalShortcutManager.refreshPluginBindings(pluginStore.listPlugins())
  restoreWindowShortcuts()
  if (process.platform === 'win32' && globalShortcutManager.hasFailedEnabledRegistrations()) {
    startupShortcutRetryTimer = setTimeout(() => {
      startupShortcutRetryTimer = null
      if (isQuitting || !globalShortcutManager) return
      if (globalShortcutManager.hasFailedEnabledRegistrations()) {
        globalShortcutManager.reclaimAll()
      }
    }, 1_500)
    startupShortcutRetryTimer.unref()
  }
  setTimeout(startStandalonePluginPrewarm, 1_600).unref()
  hotHealthFallbackTimer = setTimeout(() => {
    confirmHotBundleBootHealthy()
  }, 8_000)
  hotHealthFallbackTimer.unref()
  startupUpdateCheckTimer = setTimeout(() => {
    startupUpdateCheckTimer = null
    if (isQuitting || !updateService) return
    const updatePrefs = configStore.getUpdatePrefs()
    if (!updatePrefs.autoCheckEnabled || !updatePrefs.customFeedUrl.trim()) return
    if (!isEffectiveOnline()) return
    void updateService.checkForUpdates().catch(() => undefined)
  }, 6_000)
  startupUpdateCheckTimer.unref()
  const clampWindowToDisplay = (
    win: BrowserWindow | null,
    minSize: { width: number; height: number },
    margin = 24
  ) => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || win.isFullScreen()) return
    const b = win.getBounds()
    const display = screen.getDisplayMatching(b) || screen.getPrimaryDisplay()
    const wa = display.workArea
    const visibleX = Math.max(b.x, wa.x) < Math.min(b.x + b.width, wa.x + wa.width)
    const visibleY = Math.max(b.y, wa.y) < Math.min(b.y + b.height, wa.y + wa.height)
    const outOfBounds =
      !visibleX || !visibleY || b.width > wa.width || b.height > wa.height
    if (!outOfBounds) return
    const { minWidth, minHeight, ...fitted } = fitWindowToWorkArea(wa, b, minSize, margin)
    win.setMinimumSize(minWidth, minHeight)
    win.setBounds(fitted, false)
  }

  const repositionWidget = () => {
    placeShelf(shelfCompact)
    ruler?.reposition()
    sticky?.reposition()
    repositionFloatingOrb()
    screenshotService?.repositionAllPinsOnDisplayChange()
    clampWindowToDisplay(mainWindow, { width: 720, height: 560 }, 16)
    for (const entry of standalonePluginWindows.values()) {
      if (!entry.hidden) {
        clampWindowToDisplay(entry.win, getStandalonePluginMinSize(entry.pluginId), 48)
      }
    }
    if (!widgetWindow || widgetWindow.isDestroyed()) return
    const bounds = widgetWindow.getBounds()
    const trayBounds = widgetAnchoredToTray && appTray && !appTray.isDestroyed() ? appTray.getBounds() : null
    const position = trayBounds
      ? computeTrayAnchorPosition(trayBounds, bounds.width, bounds.height)
      : clampWidgetPosition(bounds.x, bounds.y, bounds.width, bounds.height)
    if (position.x === bounds.x && position.y === bounds.y) return
    beginWidgetTransitionGuard()
    widgetWindow.setBounds({
      x: position.x,
      y: position.y,
      width: bounds.width,
      height: bounds.height
    })
    saveWidgetBounds(position)
  }
  screen.on('display-removed', repositionWidget)
  screen.on('display-metrics-changed', repositionWidget)

  // System sleep / lock / wake triggers (best-effort flush before auto-relocking private notes + sleep trim)
  const flushThenRelock = (): void => {
    if (!lockSessionUnlocked) return
    void requestRendererFlush(800)
      .catch(() => ({ status: 'failed' as const }))
      .finally(() => {
        relockNoteSession()
      })
  }
  const restoreFrequentPlugins = (): void => {
    if (memoryManager?.getOsMemoryPressure() === 'normal') {
      warmUsedPluginWindows()
    }
  }
  powerMonitor.on('suspend', () => {
    flushThenRelock()
    void memoryManager?.notifySystemSleep()
  })
  powerMonitor.on('lock-screen', () => {
    flushThenRelock()
    void memoryManager?.notifySystemSleep()
  })
  powerMonitor.on('resume', () => {
    activeSync?.notifySystemResume()
    activeReminderScheduler?.notifySystemResume()
    globalShortcutManager?.reclaimAll()
    void memoryManager?.checkPressureAndTrim('resume').then((released) => {
      if (released?.mode !== 'deep') restoreFrequentPlugins()
    }).catch(() => undefined)
  })
  powerMonitor.on('unlock-screen', () => {
    activeSync?.notifySystemResume()
    activeReminderScheduler?.notifySystemResume()
    globalShortcutManager?.reclaimAll()
    restoreFrequentPlugins()
  })

  if (process.platform === 'darwin') {
    app.on('did-resign-active', () => {
      if (isQuitting) return
      setImmediate(ensureOrbAlwaysVisible)
      if (isWindowTransitioning()) return
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isFocused()) {
        mainWindowBuriedBehindExternalApp = true
      }
      for (const entry of Array.from(standalonePluginWindows.values())) {
        if (entry.pinned || entry.hidden || entry.win.isDestroyed() || !entry.win.isVisible()) {
          continue
        }
        const keepWorkspace = isWorkspacePreservablePlugin({
          pluginId: entry.pluginId,
          launchedFromWorkspace: entry.launchedFromWorkspace,
          hidden: entry.hidden,
          minimized: entry.win.isMinimized(),
          warmStandbyPluginId: WARM_STANDBY_PLUGIN_ID
        })
        if (!keepWorkspace) {
          entry.openedFromBackground = true
        }
        if (entry.pluginId === 'builtin.clipboard-history' && !clipboardPasteInFlight) {
          tuckBuriedStandalonePluginWindow(entry)
          continue
        }
        releaseStandalonePluginSpacePlacement(entry)
        entry.buriedBehindExternalApp = true
      }
      if (
        widgetRequestedVisible &&
        widgetWindow &&
        !widgetWindow.isDestroyed() &&
        widgetWindow.isVisible()
      ) {
        widgetOpenedFromBackground = true
        const keepTop = Boolean(configStore.getWidgetBounds().alwaysOnTop || widgetAnchoredToTray)
        if (!keepTop) {
          releaseWidgetTemporarySpacePlacement(widgetWindow)
          widgetBuriedBehindExternalApp = true
        }
      }
    })

    app.on('did-become-active', () => {
      if (isQuitting) return
      setImmediate(ensureOrbAlwaysVisible)
    })
  }

  app.on('activate', () => {
    // Guard against internal programmatic transitions (e.g. orb menu, plugin, or widget)
    // and spurious macOS AppKit activations triggered while clicking the floating orb.
    if (isWindowTransitioning() || (process.platform === 'darwin' && isCursorOnOrbWindow())) return
    ensureMainWindow(true, { explicitAppActivate: true })
  })
})

app.on('before-quit', (event) => {
  if (isQuitting) return
  event.preventDefault()
  isQuitting = true
  // Abort any in-flight memory trim receipt waits immediately so app exit is never delayed
  for (const abort of Array.from(activeTrimReceiptAborts)) {
    try {
      abort()
    } catch {
      // ignore
    }
  }

  const finishQuit = async () => {
    // 1. Flush any debounced renderer editor edits BEFORE tearing down services or closing vault
    if (mainWindow && !mainWindow.isDestroyed() && activeDb && !activeDb.isClosed()) {
      let flushRes = await requestRendererFlush(2_500)
      if (flushRes.status === 'timeout') {
        flushRes = await requestRendererFlush(1_500)
      }
      if (flushRes.status !== 'ok') {
        console.warn('[MarkVault] Quit flush did not confirm save:', flushRes)
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
          const choice = dialog.showMessageBoxSync(mainWindow, {
            type: 'warning',
            buttons: ['取消退出', '仍要退出（已保留本地草稿）'],
            defaultId: 0,
            cancelId: 0,
            title: '有笔记修改尚未保存',
            message:
              flushRes.status === 'failed'
                ? '当前有笔记保存失败，草稿已暂存至本地恢复区。'
                : '保存当前笔记超时，草稿已暂存至本地恢复区。',
            detail: '建议取消退出并重试保存；如果继续退出，下次打开将自动恢复草稿。'
          })
          if (choice === 0) {
            isQuitting = false
            relaunchOnQuit = false
            return
          }
        }
      }
    }

    pluginStore?.flushPluginUsage()
    await pluginRuntimeRegistry.shutdownAll().catch(() => console.error('部分插件关闭失败'))

    for (const controller of activeAiStreams.values()) {
      try {
        controller.abort()
      } catch {
        // ignore
      }
    }
    activeAiStreams.clear()

    try {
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
      await jsonDraftWrite
      if (trayClickTimer) {
        clearTimeout(trayClickTimer)
        trayClickTimer = null
      }
      closeFloatingAlertWindow()
      closeFloatingOrbWindow(false)
      flushPendingMainWindowPref()
      flushPendingPluginWindowPrefs()
      closeAllStandalonePluginWindows()
      await mcpBridgeService?.stop().catch(() => undefined)
      aiRuntime?.onVaultChanged()
      closeAllAiHistoryDbs()
      memoryManager?.stop()
      globalShortcutManager?.destroy()
      screenshotService?.destroy()
      ocrSessionStore?.clearAllSync()
      void pluginScriptRunner.dispose()
      void import('./plugins/folderSearchService')
        .then(({ disposeWindowsSearchWorker }) => disposeWindowsSearchWorker())
        .catch(() => undefined)
      if (onlineWatcherTimer) {
        clearInterval(onlineWatcherTimer)
        onlineWatcherTimer = null
      }
      if (startupUpdateCheckTimer) {
        clearTimeout(startupUpdateCheckTimer)
        startupUpdateCheckTimer = null
      }
      if (startupShortcutRetryTimer) {
        clearTimeout(startupShortcutRetryTimer)
        startupShortcutRetryTimer = null
      }
      if (hotHealthFallbackTimer) {
        clearTimeout(hotHealthFallbackTimer)
        hotHealthFallbackTimer = null
      }
      if (networkAuditBroadcastTimer) {
        clearTimeout(networkAuditBroadcastTimer)
        networkAuditBroadcastTimer = null
      }
      await runSerializedVaultLifecycle(() => closeActiveVaultAsync()).catch(() => undefined)
      if (relaunchOnQuit) {
        try {
          app.releaseSingleInstanceLock()
        } catch {
          // ignore
        }
        app.relaunch({
          args: process.argv
            .slice(1)
            .filter((arg) => arg !== AUTO_LAUNCH_HIDDEN_ARG && arg !== '--hidden')
        })
      }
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
  ocrSessionStore?.clearAllSync()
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
