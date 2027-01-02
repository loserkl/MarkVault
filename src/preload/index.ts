/**
 * Electron Preload 安全上下文桥接层（向渲染进程暴露受控 IPC API）。
 * 作者：Xuesong Tang
 */
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { AiMemory, MemoryChange } from '../shared/ai/assistantTasks'
import type { GitDigest, GitDigestPeriod } from '../shared/ai/gitDigest'
import type { OrganizationReport } from '../shared/ai/organize'
import type { ApiWorkbenchRequest, ApiWorkbenchResponse, BackgroundClipboardState, ClipboardPasteResult, ClipboardWorkbenchItem, FolderDirectoryListOptions, FolderPathResolveResult, FolderSearchOpenMode, FolderSearchOptions, FolderSearchPreviewResult, FolderSearchQuickScope, OcrWorkbenchResponse, PathExistenceCheck, PathSearchResult, PluginHandoffPayload, PluginInsertWithAttachmentsPayload, PluginInvocationContext, PluginNoteAvailability, PluginNoteInsertOptions, PluginNoteInsertRequest, PluginNoteInsertResponse, PluginToAiHandoffPayload, WebToolBookmarkItem, WebToolClipResult, WebToolContextAction, WebToolCredentialPrompt, WebToolCredentialSummary, WebToolCredentialUpsertInput, WebToolFindCommand, WebToolFindOptions, WebToolFindResult, WebToolPageState, WebToolTabSummary } from '../shared/workbenchTypes'
import type { AppUpdateStatus, UpdatePreferences } from '../shared/updateTypes'
import type {
  PluginInvokeAction,
  PluginInvokePluginId,
  PluginInvokeRequest,
  PluginInvokeResponse,
  PluginInvokeResult
} from '../shared/pluginInvoke'
import type {
  FloatingOrbPrefs,
  FloatingOrbStatus,
  OrbMenuAction,
  OrbMenuData,
  OrbMenuResizeEdge,
  OrbShortcutTarget,
  OrbSystemAppCandidate
} from '../shared/floatingOrb'
import type { NetworkAuditSnapshot } from '../shared/networkAuditTypes'
import type {
  WebhookChannel,
  WebhookChannelUpsertInput,
  WebhookSendResult
} from '../shared/webhook'
import type {
  McpBridgeClientSnippets,
  McpBridgeConfig,
  McpBridgeStatus,
  McpClientTargetId
} from '../shared/mcpBridge'
import type { ClipboardPrivacyConfig, CurrentWifiInfo, WifiPage, WifiPasswordResult } from '../shared/workbenchTypes'
import type {
  DiskDeleteMode,
  DiskDeleteResponse,
  DiskOpenItemMode,
  DiskQuickLocation,
  DiskScanProgress,
  DiskScanResult,
  DiskVolumeInfo
} from '../shared/diskAnalyzer'
import type {
  AiActionPlan,
  AiChatMessage,
  AiCitationItem,
  AiConfig,
  AiConfigUpdate,
  AiExtensionSnapshot,
  AiConversationRecord,
  AiConversationSummary,
  AiFetchModelsResult,
  AiImageGenerationParams,
  AiImageGenerationResult,
  AiIndexStatus,
  AiLocalizeImageResult,
  AiModelOption,
  AiModelTier,
  AiProfileInput,
  AiProviderPreset,
  AiReasoningEffort,
  AiRetrieveResult,
  AiStreamEvent,
  AiUsageSummary,
  AppBackgroundConfig,
  AppBackgroundUpdatePatch,
  AppConfig,
  Attachment,
  AutoLaunchSettings,
  AutoLaunchUpdatePatch,
  CaptureCompleteInput,
  CaptureCompleteResult,
  CaptureDetectedWindow,
  CaptureOverlaySession,
  ClipboardFileImportResult,
  CloneVaultParams,
  ConflictPair,
  ConflictResolution,
  DailyMemoEntry,
  DailySummary,
  FloatingAlertPayload,
  FocusTimerState,
  FocusTimerKind,
  Folder,
  GitAuthType,
  GitConfig,
  GitConfigUpdate,
  GlobalShortcutId,
  GlobalShortcutPrefix,
  GlobalShortcutsState,
  GlobalShortcutUpdatePatch,
  HealthCheckReport,
  ImportProgress,
  ImportResult,
  InstalledPluginRecord,
  LocalBackupInfo,
  LocalHtmlTargetResolution,
  MemoryPolicy,
  MemoryReleaseMode,
  MemoryReleaseObservationRecord,
  MemoryTrimAckPayload,
  MemoryTrimMeta,
  PostTrimDbLatencySample,
  Note,
  NoteLockStatus,
  NoteQueryFilter,
  NoteSummary,
  NoteTaskItem,
  NoteUpdatePatch,
  NoteHeadingsResponse,
  NoteVersion,
  NotificationPreferences,
  OrphanCleanupResult,
  PinnedScreenshotDetail,
  PinnedScreenshotSummary,
  PinnedScreenshotUpdate,
  PluginBatchAction,
  PluginBatchActionResult,
  PluginCustomCategory,
  PluginManifest,
  PluginMove,
  PluginRegistrySource,
  PluginRepeatShortcutBehavior,
  PluginSdkCaptureResult,
  PluginSdkClipboardImageResult,
  PluginSdkFolderPickResult,
  PluginSdkFolderReadResult,
  PluginSdkFolderSearchResult,
  PluginSdkNoteSnapshot,
  PluginSdkOcrResult,
  PluginUsageSnapshot,
  PublishTheme,
  RecoveryDraftEntry,
  ReminderActionContext,
  RemoteRegistryFetchResult,
  ReminderCreateInput,
  ReminderItem,
  ReminderListOptions,
  ReminderSnoozeResult,
  ReminderUpdatePatch,
  ScreenshotCaptureResult,
  ScreenshotConfig,
  ScreenshotState,
  SearchResult,
  SyncFlushAckPayload,
  SyncLog,
  SyncResult,
  SyncStatus,
  Tag,
  ThemeMode,
  UpdateNoteResult,
  VaultInsights,
  VaultReloadPayload,
  VaultStats,
  WidgetData,
  WidgetDataOptions,
  WidgetState,
  WikiLinkPreview
} from '../shared/types'

import type { AwakeRequest, AwakeState } from '../shared/keepAwake'

import type { LedgerPatch, LedgerData } from '../shared/smartLedgerTypes'
import type { BoxChange, BoxState } from '../shared/universalBox'

import type {StickyAction,StickyState} from '../shared/stickyNotes'

import type {ShelfAction,ShelfView} from '../shared/shelfWindow'

import type {RulerState,RulerAction} from '../shared/rulerWindow'

import type { LayoutAction, LayoutState } from '../shared/windowManagerLayout'

export const api = {
  boxState: (): Promise<BoxState> => ipcRenderer.invoke('workbench:box-state'),
  boxApply: (change: BoxChange): Promise<BoxState> => ipcRenderer.invoke('workbench:box-apply', change),
  boxImage: (id: string): Promise<string> => ipcRenderer.invoke('workbench:box-image', id),
  boxFileAction: (id: string, action: 'open' | 'reveal' | 'copy'): Promise<boolean> =>
    ipcRenderer.invoke('workbench:box-file-action', id, action),
  startBoxDrag: (id: string): void => ipcRenderer.send('workbench:box-drag', id),
  boxExport: (): Promise<boolean> => ipcRenderer.invoke('workbench:box-export'),
  boxImport: (): Promise<BoxState | null> => ipcRenderer.invoke('workbench:box-import'),
  readPluginData: <T>(): Promise<T | null> => ipcRenderer.invoke('workbench:plugin-data-read'),
  writePluginData: (data: unknown): Promise<void> => ipcRenderer.invoke('workbench:plugin-data-write', data),
  keepAwakeState: (): Promise<AwakeState> => ipcRenderer.invoke('workbench:keep-awake-state'),
  startKeepAwake: (request: AwakeRequest): Promise<AwakeState> => ipcRenderer.invoke('workbench:keep-awake-start', request),
  stopKeepAwake: (): Promise<AwakeState> => ipcRenderer.invoke('workbench:keep-awake-stop'),
  keepAwakePrefs: (protect: boolean): Promise<AwakeState> => ipcRenderer.invoke('workbench:keep-awake-prefs', protect),
  onKeepAwakeChanged: (callback: (state: AwakeState) => void) => {
    const listener = (_: Electron.IpcRendererEvent, state: AwakeState) => callback(state)
    ipcRenderer.on('keep-awake:changed', listener)
    return () => { ipcRenderer.off('keep-awake:changed', listener) }
  },
  saveCardZip: (pages: Uint8Array[]): Promise<boolean> => ipcRenderer.invoke('workbench:save-card-zip', pages),
  readLedger: (year:number,end?:number):Promise<LedgerData> => ipcRenderer.invoke('workbench:ledger-read',year,end),
  backupLedger: ():Promise<LedgerData> => ipcRenderer.invoke('workbench:ledger-backup'),
  applyLedger: (change:LedgerPatch):Promise<void> => ipcRenderer.invoke('workbench:ledger-apply',change),
  stickyState: ():Promise<StickyState> => ipcRenderer.invoke('sticky:state'),
  stickyAction: (action:StickyAction):Promise<StickyState> => ipcRenderer.invoke('sticky:action',action),
  onStickyChanged: (cb:(state:StickyState)=>void)=>{
    const listener=(_:Electron.IpcRendererEvent,state:StickyState)=>cb(state)
    ipcRenderer.on('sticky:changed',listener)
    return ()=>{ipcRenderer.off('sticky:changed',listener)}
  },
  shelfAction:(action:ShelfAction):Promise<ShelfView>=>ipcRenderer.invoke('shelf:action',action),
  addShelfPaths:(paths:string[]):Promise<ShelfView>=>ipcRenderer.invoke('workbench:file-shelf-add-paths',paths),
  shelfAttachments:(ids:string[]):Promise<PluginInsertWithAttachmentsPayload>=>ipcRenderer.invoke('shelf:attachments',ids),
  startFileShelfDrag:(ids:string[]):void=>ipcRenderer.send('shelf:drag',ids),
  onShelfChanged:(cb:(state:ShelfView)=>void)=>{
    const listener=(_:Electron.IpcRendererEvent,state:ShelfView)=>cb(state)
    ipcRenderer.on('shelf:changed',listener)
    return ()=>{ipcRenderer.off('shelf:changed',listener)}
  },
  rulerState:():Promise<RulerState>=>ipcRenderer.invoke('ruler:state'),
  rulerAction:(action:RulerAction):Promise<RulerState>=>ipcRenderer.invoke('ruler:action',action),
  onRulerChanged:(cb:(state:RulerState)=>void)=>{
    const listener=(_:Electron.IpcRendererEvent,state:RulerState)=>cb(state)
    ipcRenderer.on('ruler:changed',listener)
    return ()=>{ipcRenderer.off('ruler:changed',listener)}
  },
  windowLayout: (action?: LayoutAction): Promise<LayoutState> => ipcRenderer.invoke('workbench:window-layout', action),
  getCurrentWifi: (): Promise<CurrentWifiInfo> => ipcRenderer.invoke('workbench:wifi-current'),
  listWifiProfiles: (): Promise<string[]> => ipcRenderer.invoke('workbench:wifi-profiles'),
  getWifiPassword: (ssid: string, profileName?: string): Promise<WifiPasswordResult> =>
    ipcRenderer.invoke('workbench:wifi-password', ssid, profileName),
  openWifiPage: (page: WifiPage): Promise<boolean> => ipcRenderer.invoke('workbench:wifi-open', page),
  workbenchRequest: (input: ApiWorkbenchRequest): Promise<ApiWorkbenchResponse> => ipcRenderer.invoke('workbench:request', input),
  workbenchOcr: (dataUrl: string, language: 'auto' | 'zh' | 'en'): Promise<OcrWorkbenchResponse> => ipcRenderer.invoke('workbench:ocr', dataUrl, language),
  ocrSessionCachePut: (key: string, dataUrl: string): Promise<{ ok: boolean; bytes: number }> =>
    ipcRenderer.invoke('workbench:ocr-cache-put', key, dataUrl),
  ocrSessionCacheGet: (key: string): Promise<string | null> =>
    ipcRenderer.invoke('workbench:ocr-cache-get', key),
  ocrSessionCacheVerify: (key: string): Promise<boolean> =>
    ipcRenderer.invoke('workbench:ocr-cache-verify', key),
  ocrSessionCacheDelete: (keys: string[]): Promise<void> =>
    ipcRenderer.invoke('workbench:ocr-cache-delete', keys),
  searchWorkbenchPaths: (
    query: string,
    directory: string | null,
    optionsOrForce?: FolderSearchOptions | boolean
  ): Promise<PathSearchResult> =>
    ipcRenderer.invoke('workbench:folder-search', query, directory, optionsOrForce),
  listWorkbenchDirectory: (
    targetPath: string,
    options?: FolderDirectoryListOptions
  ): Promise<PathSearchResult> =>
    ipcRenderer.invoke('workbench:folder-search-list-dir', targetPath, options),
  resolveWorkbenchPath: (rawInput: string): Promise<FolderPathResolveResult> =>
    ipcRenderer.invoke('workbench:folder-search-resolve-path', rawInput),
  prewarmFolderSearchScope: (directory: string | null): Promise<boolean> =>
    ipcRenderer.invoke('workbench:folder-search-prewarm', directory),
  getFolderSearchQuickScopes: (): Promise<FolderSearchQuickScope[]> =>
    ipcRenderer.invoke('workbench:folder-search-quick-scopes'),
  openWorkbenchSearchTerminal: (entryPath: string): Promise<boolean> =>
    ipcRenderer.invoke('workbench:folder-search-open-terminal', entryPath),
  readWorkbenchSearchTextFile: (filePath: string): Promise<{ name: string; content: string }> =>
    ipcRenderer.invoke('workbench:folder-search-read-text', filePath),
  chooseFolderSearchDirectory: (): Promise<string | null> => ipcRenderer.invoke('workbench:folder-search-choose-directory'),
  openWorkbenchSearchResult: (entryPath: string, mode?: FolderSearchOpenMode): Promise<void> =>
    ipcRenderer.invoke('workbench:folder-search-open', entryPath, mode),
  checkWorkbenchPathsExist: (paths: string[]): Promise<PathExistenceCheck[]> =>
    ipcRenderer.invoke('workbench:folder-search-check-paths', paths),
  diskListVolumes: (): Promise<DiskVolumeInfo[]> =>
    ipcRenderer.invoke('workbench:disk-volumes'),
  diskListQuickLocations: (): Promise<DiskQuickLocation[]> =>
    ipcRenderer.invoke('workbench:disk-quick-locations'),
  diskChooseDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke('workbench:disk-choose-directory'),
  diskScanDirectory: (targetPath: string, scanId?: string): Promise<DiskScanResult> =>
    ipcRenderer.invoke('workbench:disk-scan', targetPath, scanId),
  diskCancelScan: (scanId?: string): Promise<boolean> =>
    ipcRenderer.invoke('workbench:disk-scan-cancel', scanId),
  diskDeleteItems: (paths: string[], mode: DiskDeleteMode): Promise<DiskDeleteResponse> =>
    ipcRenderer.invoke('workbench:disk-delete', paths, mode),
  diskOpenItem: (targetPath: string, mode: DiskOpenItemMode): Promise<boolean> =>
    ipcRenderer.invoke('workbench:disk-open-item', targetPath, mode),
  onDiskScanProgress: (callback: (progress: DiskScanProgress) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: DiskScanProgress) => callback(progress)
    ipcRenderer.on('workbench:disk-scan-progress', handler)
    return () => ipcRenderer.removeListener('workbench:disk-scan-progress', handler)
  },
  previewWorkbenchSearchResult: (entryPath: string, focusLine?: number): Promise<FolderSearchPreviewResult> =>
    ipcRenderer.invoke('workbench:folder-search-preview', entryPath, focusLine),
  insertWorkbenchSearchAttachment: (
    filePath: string,
    requestId?: string
  ): Promise<{ ok: boolean; status: string; relPath?: string; error?: string }> =>
    ipcRenderer.invoke('workbench:folder-search-insert-attachment', filePath, requestId),
  insertPluginWithAttachments: (
    payload: PluginInsertWithAttachmentsPayload
  ): Promise<{ ok: boolean; status: string; relPaths?: string[]; error?: string }> =>
    ipcRenderer.invoke('plugin-window:insert-with-attachments', payload),
  readWorkbenchComparableFile: (filePath: string): Promise<{ name: string; content: string }> =>
    ipcRenderer.invoke('workbench:read-comparable-file', filePath),
  beautifySize: (header: Uint8Array): Promise<{width:number;height:number}|null> => ipcRenderer.invoke('workbench:beautify-size',header),
  readBeautifyImage: (file: string): Promise<Uint8Array> => ipcRenderer.invoke('workbench:read-beautify-image', file),
  readWorkbenchOcrImageFile: (filePath: string): Promise<{ name: string; dataUrl: string }> =>
    ipcRenderer.invoke('workbench:read-ocr-image-file', filePath),
  readWorkbenchDataFile: (
    filePath: string,
    sheetIndex?: number
  ): Promise<{
    name: string
    format: 'json' | 'csv' | 'tsv' | 'excel'
    text?: string
    rows?: string[][]
    sheetName?: string
    sheets?: string[]
  }> => ipcRenderer.invoke('workbench:read-data-file', filePath, sheetIndex),
  sendPluginMaterialToAi: (payload: PluginToAiHandoffPayload): Promise<boolean> =>
    ipcRenderer.invoke('plugin-window:send-to-ai', payload),
  onAiPluginHandoff: (callback: (payload: PluginToAiHandoffPayload) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: PluginToAiHandoffPayload) => callback(payload)
    ipcRenderer.on('ai:plugin-handoff', handler)
    return () => ipcRenderer.removeListener('ai:plugin-handoff', handler)
  },
  cancelWorkbenchJob: (): Promise<void> => ipcRenderer.invoke('workbench:cancel'),
  workbenchParseExcel: (
    bytes: Uint8Array,
    fileName: string,
    sheetIndex = 0
  ): Promise<{ rows: string[][]; sheetName: string; sheets: string[] }> =>
    ipcRenderer.invoke('workbench:parse-excel', bytes, fileName, sheetIndex),
  workbenchBuildExcel: (rows: string[][], sheetName = '数据'): Promise<Uint8Array> =>
    ipcRenderer.invoke('workbench:build-excel', rows, sheetName),
  workbenchExtractDocx: (bytes: Uint8Array): Promise<string> =>
    ipcRenderer.invoke('workbench:extract-docx', bytes),
  readWorkbenchClipboard: (imageOnly = false, previousFingerprint?: string): Promise<ClipboardWorkbenchItem | null> => ipcRenderer.invoke('workbench:read-clipboard', imageOnly, previousFingerprint),
  writeWorkbenchImage: (dataUrl: string): Promise<boolean> => ipcRenderer.invoke('workbench:write-image', dataUrl),
  getClipboardHistoryState: (): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:get-state'),
  setClipboardPrivacy: (privacy: ClipboardPrivacyConfig): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:privacy', privacy),
  setClipboardLabels: (id: string, alias: string, tags: string[]): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:labels', id, alias, tags),
  copyClipboardSelection: (text: string): Promise<boolean> => ipcRenderer.invoke('clipboard-history:copy-selection', text),
  setClipboardHistoryMonitoring: (enabled: boolean): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:set-monitoring', enabled),
  toggleClipboardHistoryPin: (id: string): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:toggle-pin', id),
  deleteClipboardHistoryItem: (id: string): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:delete', id),
  clearClipboardHistoryUnpinned: (): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:clear-unpinned'),
  updateClipboardHistoryText: (id: string, text: string): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:update-text', id, text),
  captureClipboardHistoryNow: (): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:capture-now'),
  copyClipboardHistoryItem: (
    id: string,
    overrideText?: string,
    closeWindow = false
  ): Promise<boolean> =>
    ipcRenderer.invoke('clipboard-history:copy-item', id, overrideText, closeWindow),
  pasteClipboardHistoryItem: (
    id: string,
    overrideText?: string,
    options?: { closeWindow?: boolean; autoPaste?: boolean }
  ): Promise<ClipboardPasteResult> =>
    ipcRenderer.invoke('clipboard-history:paste-item', id, overrideText, options),
  getClipboardHistoryImage: (id: string): Promise<string | null> =>
    ipcRenderer.invoke('clipboard-history:get-image', id),
  onClipboardHistoryChanged: (callback: (state: BackgroundClipboardState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: BackgroundClipboardState) => callback(state)
    ipcRenderer.on('clipboard-history:changed', handler)
    ipcRenderer.send('clipboard-history:subscribe', true)
    return () => {
      ipcRenderer.removeListener('clipboard-history:changed', handler)
      ipcRenderer.send('clipboard-history:subscribe', false)
    }
  },

  // App & Vault
  getAppConfig: (): Promise<AppConfig> => ipcRenderer.invoke('app:get-config'),
  getMainWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke('app:get-window-maximized'),
  toggleMainWindowMaximize: (): Promise<boolean> => ipcRenderer.invoke('app:toggle-window-maximize'),
  onMainWindowMaximizedChanged: (callback: (maximized: boolean) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, maximized: boolean) =>
      callback(Boolean(maximized))
    ipcRenderer.on('app:window-maximized-changed', handler)
    return () => ipcRenderer.removeListener('app:window-maximized-changed', handler)
  },
  getMemoryPolicy: (): Promise<MemoryPolicy> => ipcRenderer.invoke('app:get-memory-policy'),
  getMemoryWorkingSetBytes: (): Promise<number> => ipcRenderer.invoke('app:get-memory-working-set'),
  getMemoryObservations: (): Promise<{
    releases: MemoryReleaseObservationRecord[]
    postTrimDbLatencies: PostTrimDbLatencySample[]
  }> => ipcRenderer.invoke('app:get-memory-observations'),
  clearMemoryCaches: (): Promise<void> => ipcRenderer.invoke('app:clear-memory-caches'),
  setMemoryPolicy: (policy: MemoryPolicy): Promise<MemoryPolicy> =>
    ipcRenderer.invoke('app:set-memory-policy', policy),
  notifyMemoryTrimCapable: (): void => ipcRenderer.send('app:memory-trim-ready'),
  ackMemoryTrim: (payload: MemoryTrimAckPayload): void =>
    ipcRenderer.send('app:memory-trim-ack', payload),
  clearRendererBlinkCache: (): boolean => {
    try {
      webFrame.clearCache()
      return true
    } catch {
      return false
    }
  },
  setTheme: (theme: ThemeMode): Promise<AppConfig> => ipcRenderer.invoke('app:set-theme', theme),
  pickBackgroundImage: (): Promise<AppConfig | null> =>
    ipcRenderer.invoke('app:pick-background-image'),
  updateBackgroundConfig: (patch: AppBackgroundUpdatePatch): Promise<AppConfig> =>
    ipcRenderer.invoke('app:update-background', patch),
  clearBackgroundImage: (): Promise<AppConfig> => ipcRenderer.invoke('app:clear-background-image'),
  setDeviceName: (name: string): Promise<AppConfig> =>
    ipcRenderer.invoke('app:set-device-name', name),
  getAutoLaunchSettings: (): Promise<AutoLaunchSettings> =>
    ipcRenderer.invoke('app:get-auto-launch'),
  setAutoLaunchSettings: (patch: AutoLaunchUpdatePatch): Promise<AutoLaunchSettings> =>
    ipcRenderer.invoke('app:set-auto-launch', patch),

  openVault: (vaultPath: string): Promise<{ vaultPath: string }> =>
    ipcRenderer.invoke('vault:open', vaultPath),
  getRecommendedVaultPath: (): Promise<string> =>
    ipcRenderer.invoke('vault:get-recommended-path'),
  pickFolder: (title?: string): Promise<string | null> =>
    ipcRenderer.invoke('vault:pick-folder', title),
  closeVault: (): Promise<boolean> => ipcRenderer.invoke('vault:close'),
  openVaultInOs: (): Promise<boolean> => ipcRenderer.invoke('vault:open-in-os'),
  getVaultLightStats: (): Promise<VaultStats> => ipcRenderer.invoke('vault:light-stats'),
  getVaultStats: (): Promise<VaultStats> => ipcRenderer.invoke('vault:stats'),
  cleanupOrphanAttachments: (): Promise<OrphanCleanupResult> =>
    ipcRenderer.invoke('vault:cleanup-orphans'),
  runHealthCheck: (): Promise<HealthCheckReport> => ipcRenderer.invoke('vault:health-check'),
  listLocalBackups: (): Promise<LocalBackupInfo[]> => ipcRenderer.invoke('vault:list-backups'),
  createLocalBackup: (): Promise<LocalBackupInfo> => ipcRenderer.invoke('vault:create-backup'),
  exportSqliteBackup: (): Promise<{ filePath: string; sizeBytes: number } | null> =>
    ipcRenderer.invoke('vault:export-sqlite-backup'),
  restoreSqliteBackup: (specificPath?: string): Promise<{ restoredFrom: string } | null> =>
    ipcRenderer.invoke('vault:restore-sqlite-backup', specificPath),

  // Folders
  listFolders: (): Promise<Folder[]> => ipcRenderer.invoke('folders:list'),
  createFolder: (name: string, parentId: string | null): Promise<Folder> =>
    ipcRenderer.invoke('folders:create', name, parentId),
  renameFolder: (id: string, name: string): Promise<Folder> =>
    ipcRenderer.invoke('folders:rename', id, name),
  moveFolder: (id: string, parentId: string | null): Promise<Folder> =>
    ipcRenderer.invoke('folders:move', id, parentId),
  reorderFolders: (orderedIds: string[]): Promise<number> =>
    ipcRenderer.invoke('folders:reorder', orderedIds),
  deleteFolder: (id: string): Promise<boolean> => ipcRenderer.invoke('folders:delete', id),

  // Notes & Version History
  listNotes: (filter: NoteQueryFilter): Promise<NoteSummary[]> =>
    ipcRenderer.invoke('notes:list', filter),
  reorderNotes: (orderedIds: string[]): Promise<number> =>
    ipcRenderer.invoke('notes:reorder', orderedIds),
  getNote: (id: string): Promise<Note | null> => ipcRenderer.invoke('notes:get', id),
  createNote: (input: {
    folderId?: string | null
    title?: string
    contentMd?: string
    noteKind?: 'standard' | 'secret'
  }): Promise<Note> => ipcRenderer.invoke('notes:create', input),
  scanSensitiveNotes: (): Promise<Array<{ id: string; title: string; totalCount: number; labels: string[]; preview: string }>> =>
    ipcRenderer.invoke('notes:scan-sensitive'),
  copySecretText: (text: string, clearAfterMs?: number): Promise<boolean> =>
    ipcRenderer.invoke('clipboard:copy-secret', text, clearAfterMs),
  updateNote: (id: string, patch: NoteUpdatePatch): Promise<Note> =>
    ipcRenderer.invoke('notes:update', id, patch),
  updateNoteChecked: (
    id: string,
    patch: NoteUpdatePatch,
    baseRevision?: number
  ): Promise<UpdateNoteResult> =>
    ipcRenderer.invoke('notes:update-checked', id, patch, baseRevision),
  deleteNote: (id: string): Promise<boolean> => ipcRenderer.invoke('notes:delete', id),
  restoreNote: (id: string): Promise<Note | null> => ipcRenderer.invoke('notes:restore', id),
  emptyTrash: (): Promise<number> => ipcRenderer.invoke('notes:empty-trash'),
  resolveConflictCopy: (
    conflictNoteId: string,
    action: 'keep_as_normal' | 'delete'
  ): Promise<boolean> => ipcRenderer.invoke('notes:resolve-conflict', conflictNoteId, action),
  getConflictPair: (copyId: string): Promise<ConflictPair | null> =>
    ipcRenderer.invoke('conflict:get-pair', copyId),
  resolveConflictPair: (copyId: string, resolution: ConflictResolution): Promise<Note | null> =>
    ipcRenderer.invoke('conflict:resolve', copyId, resolution),
  showItemInFolder: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('shell:show-item-in-folder', filePath),
  searchNotes: (query: string, filter?: NoteQueryFilter): Promise<SearchResult[]> =>
    ipcRenderer.invoke('notes:search', query, filter),
  copyNoteFile: (noteId: string): Promise<{ count: number; fileNames: string[]; assetCount?: number; missingAssets?: number }> =>
    ipcRenderer.invoke('notes:copy-file', noteId),
  copyNoteFiles: (noteIds: string[]): Promise<{ count: number; fileNames: string[]; assetCount?: number; missingAssets?: number }> =>
    ipcRenderer.invoke('notes:copy-files', noteIds),
  copyFolderFiles: (folderId: string): Promise<{ count: number; fileNames: string[]; assetCount?: number; missingAssets?: number }> =>
    ipcRenderer.invoke('folders:copy-files', folderId),
  duplicateNote: (id: string): Promise<Note> => ipcRenderer.invoke('notes:duplicate', id),
  getBacklinks: (noteId: string): Promise<NoteSummary[]> =>
    ipcRenderer.invoke('notes:backlinks', noteId),
  previewNoteByTitle: (title: string): Promise<WikiLinkPreview | null> =>
    ipcRenderer.invoke('notes:preview-by-title', title),
  getNoteHeadingsByTitle: (title: string): Promise<NoteHeadingsResponse | null> =>
    ipcRenderer.invoke('notes:headings-by-title', title),
  openOrCreateNoteByTitle: (
    title: string,
    folderId: string | null
  ): Promise<{ note: Note; created: boolean; targetHeading?: string | null }> =>
    ipcRenderer.invoke('notes:open-or-create-by-title', title, folderId),
  writeStyledClipboard: (
    html: string,
    text: string,
    theme: PublishTheme,
    title?: string
  ): Promise<boolean> => ipcRenderer.invoke('clipboard:write-styled', html, text, theme, title),
  writeClipboardText: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('clipboard:write-text', text),
  writeClipboardImage: (dataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('clipboard:write-image', dataUrl),
  readClipboardText: (): Promise<string> => ipcRenderer.invoke('clipboard:read-text'),
  listNoteVersions: (noteId: string): Promise<NoteVersion[]> =>
    ipcRenderer.invoke('notes:list-versions', noteId),
  listNoteVersionsMeta: (
    noteId: string,
    limit?: number
  ): Promise<Array<Omit<NoteVersion, 'contentMd'> & { contentMd?: string }>> =>
    ipcRenderer.invoke('notes:list-versions-meta', noteId, limit),
  getNoteVersion: (versionId: number): Promise<NoteVersion | null> =>
    ipcRenderer.invoke('notes:get-version', versionId),

  // Note Privacy Lock
  getLockStatus: (): Promise<NoteLockStatus> => ipcRenderer.invoke('lock:get-status'),
  setupLockPassword: (password: string, hint?: string): Promise<NoteLockStatus> =>
    ipcRenderer.invoke('lock:setup-password', password, hint),
  changeLockPassword: (
    oldPassword: string,
    newPassword: string,
    hint?: string
  ): Promise<{ ok: boolean; status: NoteLockStatus }> =>
    ipcRenderer.invoke('lock:change-password', oldPassword, newPassword, hint),
  clearLockPassword: (
    password: string
  ): Promise<{ ok: boolean; unlockedNotes: number; status: NoteLockStatus }> =>
    ipcRenderer.invoke('lock:clear-password', password),
  unlockNoteSession: (password: string): Promise<{ ok: boolean; status: NoteLockStatus }> =>
    ipcRenderer.invoke('lock:unlock-session', password),
  relockNoteSession: (): Promise<NoteLockStatus> => ipcRenderer.invoke('lock:relock-session'),
  setNoteLocked: (
    noteId: string,
    locked: boolean
  ): Promise<{ note: Note; status: NoteLockStatus }> =>
    ipcRenderer.invoke('lock:set-note-locked', noteId, locked),
  onLockStateChanged: (callback: (status: NoteLockStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: NoteLockStatus) => callback(status)
    ipcRenderer.on('vault:lock-state-changed', handler)
    return () => ipcRenderer.removeListener('vault:lock-state-changed', handler)
  },
  saveNoteVersion: (noteId: string, reason?: string): Promise<NoteVersion> =>
    ipcRenderer.invoke('notes:save-version', noteId, reason),
  restoreNoteVersion: (noteId: string, versionId: number): Promise<Note> =>
    ipcRenderer.invoke('notes:restore-version', noteId, versionId),

  // Tags
  listTags: (): Promise<Tag[]> => ipcRenderer.invoke('tags:list'),
  createAndAttachTag: (noteId: string, tagName: string, color?: string): Promise<Tag> =>
    ipcRenderer.invoke('tags:create-and-attach', noteId, tagName, color),
  detachTag: (noteId: string, tagId: string): Promise<boolean> =>
    ipcRenderer.invoke('tags:detach', noteId, tagId),
  renameTag: (tagId: string, newName: string, color?: string): Promise<Tag> =>
    ipcRenderer.invoke('tags:rename', tagId, newName, color),
  deleteTag: (tagId: string): Promise<boolean> => ipcRenderer.invoke('tags:delete', tagId),

  // Attachments
  saveAttachmentBuffer: (
    dataBase64: string,
    originalName: string,
    mimeType?: string
  ): Promise<Attachment> =>
    ipcRenderer.invoke('attachments:save-buffer', dataBase64, originalName, mimeType),
  pickAndSaveImages: (): Promise<Attachment[]> => ipcRenderer.invoke('attachments:pick-and-save'),

  // Multi-Format Import & Export
  importAnyDialog: (targetFolderId: string | null): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:any-dialog', targetFolderId),
  importMdFolderDialog: (
    targetFolderId: string | null,
    localizeRemoteImages?: boolean
  ): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:md-folder-dialog', targetFolderId, localizeRemoteImages),
  importZipFolderDialog: (
    targetFolderId: string | null,
    localizeRemoteImages?: boolean
  ): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:zip-folder-dialog', targetFolderId, localizeRemoteImages),
  importDroppedPaths: (
    filePaths: string[],
    targetFolderId: string | null
  ): Promise<ImportResult> =>
    ipcRenderer.invoke('import:dropped-paths', filePaths, targetFolderId),
  importClipboardFiles: (
    targetFolderId: string | null,
    hintedPaths?: string[],
    explicit?: boolean
  ): Promise<ClipboardFileImportResult> =>
    ipcRenderer.invoke('import:clipboard-files', targetFolderId, hintedPaths, explicit),
  exportNote: (
    noteId: string,
    format: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv',
    options?: { mermaidImages?: Record<string, string>; password?: string; passwordHint?: string }
  ): Promise<{ filePath: string; assetCount?: number; missingAssets?: string[] } | null> =>
    ipcRenderer.invoke('export:note', noteId, format, options),
  exportVaultZip: (
    folderId: string | null
  ): Promise<{ filePath: string; noteCount: number; assetCount: number } | null> =>
    ipcRenderer.invoke('export:vault-zip', folderId),

  // Git Sync & Restore
  getGitConfig: (): Promise<GitConfig> => ipcRenderer.invoke('git:get-config'),
  updateGitConfig: (patch: GitConfigUpdate): Promise<GitConfig> =>
    ipcRenderer.invoke('git:update-config', patch),
  testGitConnection: (params: {
    remoteUrl: string
    authType: GitAuthType
    username?: string
    token?: string
    gitBinaryPath?: string
  }): Promise<{ ok: boolean; message: string; branches: string[] }> =>
    ipcRenderer.invoke('git:test-connection', params),
  syncNow: (): Promise<SyncResult> => ipcRenderer.invoke('git:sync-now'),
  pauseSync: (): Promise<SyncStatus> => ipcRenderer.invoke('git:pause'),
  resumeSync: (): Promise<SyncStatus> => ipcRenderer.invoke('git:resume'),
  getSyncStatus: (): Promise<SyncStatus> => ipcRenderer.invoke('git:status'),
  listSyncLogs: (): Promise<SyncLog[]> => ipcRenderer.invoke('git:logs'),
  compressGitHistory: (): Promise<{ ok: boolean; message: string; savedBytes: number }> =>
    ipcRenderer.invoke('git:compress-history'),
  cloneVaultFromGit: (params: CloneVaultParams): Promise<{ vaultPath: string }> =>
    ipcRenderer.invoke('git:clone-vault', params),
  ackSyncFlush: (requestId: string, result?: SyncFlushAckPayload): void =>
    ipcRenderer.send('sync:flush-ack', requestId, result),
  listRecoveryDrafts: (): Promise<RecoveryDraftEntry[]> =>
    ipcRenderer.invoke('drafts:list'),
  saveRecoveryDraft: (entry: RecoveryDraftEntry): Promise<boolean> =>
    ipcRenderer.invoke('drafts:save', entry),
  removeRecoveryDraft: (noteId?: string): Promise<boolean> =>
    ipcRenderer.invoke('drafts:remove', noteId),

  // Reminders, Daily Journal & Desktop Floating Widget
  listReminders: (options?: ReminderListOptions): Promise<ReminderItem[]> =>
    ipcRenderer.invoke('reminders:list', options),
  getReminderCounts: (): Promise<Pick<DailySummary, 'pendingCount' | 'dueCount' | 'completedTodayCount'>> =>
    ipcRenderer.invoke('reminders:get-counts'),
  createReminder: (input: ReminderCreateInput, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:create', input, vaultPath),
  updateReminder: (id: string, patch: ReminderUpdatePatch, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:update', id, patch, vaultPath),
  toggleReminderDone: (id: string, done?: boolean, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:toggle-done', id, done, vaultPath),
  completeReminderOccurrence: (
    id: string,
    ctx?: ReminderActionContext
  ): Promise<{ applied: boolean; staleReason?: string; item: ReminderItem | null }> =>
    ipcRenderer.invoke('reminders:complete-occurrence', id, ctx),
  snoozeReminder: (id: string, minutes: number, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:snooze', id, minutes, vaultPath),
  snoozeReminderWithResult: (
    id: string,
    minutes: number,
    ctx?: ReminderActionContext
  ): Promise<ReminderSnoozeResult> =>
    ipcRenderer.invoke('reminders:snooze-ex', id, minutes, ctx),
  setReminderPaused: (id: string, paused: boolean, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:set-paused', id, paused, vaultPath),
  stopIntervalReminder: (id: string, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:stop-interval', id, vaultPath),
  openMainSettings: (tab?: string): Promise<boolean> =>
    ipcRenderer.invoke('app:open-settings', tab),
  onOpenSettings: (callback: (tab: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, tab: string) => callback(tab)
    ipcRenderer.on('app:open-settings', handler)
    return () => ipcRenderer.removeListener('app:open-settings', handler)
  },
  deleteReminder: (id: string, vaultPath?: string): Promise<boolean> => ipcRenderer.invoke('reminders:delete', id, vaultPath),
  restoreReminder: (id: string, vaultPath?: string): Promise<boolean> =>
    ipcRenderer.invoke('reminders:restore', id, vaultPath),
  reorderReminders: (orderedIds: string[], vaultPath?: string): Promise<number> =>
    ipcRenderer.invoke('reminders:reorder', orderedIds, vaultPath),

  getDailySummary: (dateKey?: string): Promise<DailySummary | null> =>
    ipcRenderer.invoke('daily:summary', dateKey),
  openOrCreateDailyNote: (dateKey?: string, vaultPath?: string): Promise<{ note: Note; created: boolean }> =>
    ipcRenderer.invoke('daily:open-or-create', dateKey, vaultPath),
  appendDailyMemo: (
    text: string,
    dateKey?: string,
    vaultPath?: string
  ): Promise<{ note: Note; memo: DailyMemoEntry; createdNote: boolean }> =>
    ipcRenderer.invoke('daily:append-memo', text, dateKey, vaultPath),
  reorderDailyMemos: (
    orderedDisplayIndices: number[],
    dateKey?: string,
    vaultPath?: string,
    expected?: DailySummary['memoSource']
  ): Promise<{ note: Note; memos: DailyMemoEntry[]; changed: boolean } | null> =>
    ipcRenderer.invoke('daily:reorder-memos', orderedDisplayIndices, dateKey, vaultPath, expected),

  getWidgetData: (options?: WidgetDataOptions): Promise<WidgetData> =>
    ipcRenderer.invoke('widget:get-data', options),
  getWidgetState: (): Promise<WidgetState> => ipcRenderer.invoke('widget:get-state'),
  updateWidgetPreferences: (patch: { shortcut?: string; autoHide?: boolean }): Promise<WidgetState> => ipcRenderer.invoke('widget:update-settings', patch),
  openWidget: (): Promise<WidgetState> => ipcRenderer.invoke('widget:open'),
  closeWidget: (): Promise<WidgetState> => ipcRenderer.invoke('widget:close'),
  toggleWidget: (): Promise<WidgetState> => ipcRenderer.invoke('widget:toggle'),
  setWidgetPinned: (pinned: boolean): Promise<WidgetState> =>
    ipcRenderer.invoke('widget:set-pinned', pinned),
  setWidgetCompact: (compact: boolean): Promise<WidgetState> =>
    ipcRenderer.invoke('widget:set-compact', compact),
  dockWidgetToTray: (): Promise<WidgetState> => ipcRenderer.invoke('widget:dock-to-tray'),
  showMainWindow: (noteId?: string | null): Promise<boolean> =>
    ipcRenderer.invoke('widget:show-main', noteId),

  // 360-style Desktop Floating Orb
  getOrbStatus: (): Promise<FloatingOrbStatus> => ipcRenderer.invoke('orb:get-status'),
  openOrb: (options?: { hideWidget?: boolean }): Promise<FloatingOrbStatus> =>
    ipcRenderer.invoke('orb:open', options),
  closeOrb: (): Promise<FloatingOrbStatus> => ipcRenderer.invoke('orb:close'),
  updateOrbPrefs: (patch: Partial<FloatingOrbPrefs>): Promise<FloatingOrbStatus> =>
    ipcRenderer.invoke('orb:update-prefs', patch),
  orbDragStart: (): Promise<void> => ipcRenderer.invoke('orb:drag-start'),
  orbDragMove: (): Promise<void> => ipcRenderer.invoke('orb:drag-move'),
  orbDragEnd: (): Promise<FloatingOrbStatus> => ipcRenderer.invoke('orb:drag-end'),
  orbHoverChange: (hovered: boolean): Promise<void> =>
    ipcRenderer.invoke('orb:hover-change', hovered),
  orbPointerDown: (): Promise<void> => ipcRenderer.invoke('orb:pointer-down'),
  orbPrimaryClick: (): Promise<void> => ipcRenderer.invoke('orb:primary-click'),
  orbDoubleClick: (): Promise<void> => ipcRenderer.invoke('orb:double-click'),
  orbContextMenu: (): Promise<void> => ipcRenderer.invoke('orb:context-menu'),
  getOrbMenuData: (): Promise<OrbMenuData> => ipcRenderer.invoke('orb:get-menu-data'),
  orbLaunchPlugin: (pluginId: string): Promise<boolean> =>
    ipcRenderer.invoke('orb:launch-plugin', pluginId),
  orbMovePlugin: (move: PluginMove): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:move-plugin', move),
  orbTogglePluginPin: (pluginId: string): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:toggle-plugin-pin', pluginId),
  orbRenameWebPlugin: (
    pluginId: string,
    name: string,
    shortName?: string
  ): Promise<OrbMenuData> => ipcRenderer.invoke('orb:rename-web-plugin', pluginId, name, shortName),
  orbListSystemApps: (forceRefresh?: boolean): Promise<OrbSystemAppCandidate[]> =>
    ipcRenderer.invoke('orb:list-system-apps', forceRefresh),
  orbGetAppIcon: (appPath: string): Promise<string | null> =>
    ipcRenderer.invoke('orb:get-app-icon', appPath),
  orbAddExternalApp: (input: { name: string; path: string }): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:add-external-app', input),
  orbPickExternalApp: (): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:pick-external-app'),
  orbRemoveExternalApp: (id: string): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:remove-external-app', id),
  orbMoveExternalApp: (move: PluginMove): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:move-external-app', move),
  orbSetMenuOrder: (keys: string[]): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:set-menu-order', keys),
  orbMenuDragStart: (): Promise<void> => ipcRenderer.invoke('orb:menu-drag-start'),
  orbMenuDragEnd: (): Promise<void> => ipcRenderer.invoke('orb:menu-drag-end'),
  orbLaunchExternalApp: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('orb:launch-external-app', id),
  orbSetTargetShortcut: (payload: OrbShortcutTarget): Promise<OrbMenuData> =>
    ipcRenderer.invoke('orb:set-target-shortcut', payload),
  orbSetShortcutsPaused: (paused: boolean): Promise<void> =>
    ipcRenderer.invoke('orb:set-shortcuts-paused', paused),
  orbMenuResizeStart: (edge: OrbMenuResizeEdge): Promise<void> =>
    ipcRenderer.invoke('orb:menu-resize-start', edge),
  orbMenuResizeEnd: (): Promise<void> => ipcRenderer.invoke('orb:menu-resize-end'),
  orbMenuResetSize: (): Promise<void> => ipcRenderer.invoke('orb:menu-reset-size'),
  orbMenuAction: (action: OrbMenuAction): Promise<void> =>
    ipcRenderer.invoke('orb:menu-action', action),
  closeOrbMenu: (): Promise<void> => ipcRenderer.invoke('orb:close-menu'),
  onOrbMenuData: (callback: (data: OrbMenuData) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: OrbMenuData) => callback(data)
    ipcRenderer.on('orb:menu-data', handler)
    return () => ipcRenderer.removeListener('orb:menu-data', handler)
  },
  onOrbMenuReset: (callback: () => void): (() => void) => {
    const handler = () => callback()
    ipcRenderer.on('orb:menu-reset', handler)
    return () => ipcRenderer.removeListener('orb:menu-reset', handler)
  },
  onOrbStatusChanged: (callback: (status: FloatingOrbStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: FloatingOrbStatus) => callback(status)
    ipcRenderer.on('orb:status-changed', handler)
    return () => ipcRenderer.removeListener('orb:status-changed', handler)
  },

  // Notification Preferences, Floating Alert Banner & Main-Process Focus Timer
  getNotificationPrefs: (): Promise<NotificationPreferences> =>
    ipcRenderer.invoke('notifications:get-prefs'),
  updateNotificationPrefs: (
    patch: Partial<NotificationPreferences>
  ): Promise<NotificationPreferences> => ipcRenderer.invoke('notifications:set-prefs', patch),
  testNotification: (): Promise<boolean> => ipcRenderer.invoke('notifications:test'),
  openOsNotificationSettings: (): Promise<boolean> =>
    ipcRenderer.invoke('notifications:open-os-settings'),
  listWebhookChannels: (): Promise<WebhookChannel[]> =>
    ipcRenderer.invoke('webhooks:list'),
  upsertWebhookChannel: (input: WebhookChannelUpsertInput): Promise<WebhookChannel[]> =>
    ipcRenderer.invoke('webhooks:upsert', input),
  deleteWebhookChannel: (id: string): Promise<WebhookChannel[]> =>
    ipcRenderer.invoke('webhooks:delete', id),
  testWebhookChannel: (id: string): Promise<WebhookSendResult> =>
    ipcRenderer.invoke('webhooks:test', id),
  pushNoteToWebhook: (
    channelId: string,
    noteId: string,
    snapshot?: { title?: string; markdown?: string }
  ): Promise<WebhookSendResult> =>
    ipcRenderer.invoke('webhooks:push-note', channelId, noteId, snapshot),
  listActiveAlerts: (): Promise<FloatingAlertPayload[]> => ipcRenderer.invoke('alerts:list'),
  dismissAlert: (alertId?: string): Promise<FloatingAlertPayload[]> =>
    ipcRenderer.invoke('alerts:dismiss', alertId),

  getFocusState: (): Promise<FocusTimerState> => ipcRenderer.invoke('focus:get-state'),
  startFocusTimer: (options?: {
    kind?: FocusTimerKind
    presetMinutes?: number
    label?: string
    logToDaily?: boolean
  }): Promise<FocusTimerState> => ipcRenderer.invoke('focus:start', options),
  pauseFocusTimer: (): Promise<FocusTimerState> => ipcRenderer.invoke('focus:pause'),
  resetFocusTimer: (presetMinutes?: number): Promise<FocusTimerState> =>
    ipcRenderer.invoke('focus:reset', presetMinutes),
  updateFocusConfig: (patch: {
    kind?: FocusTimerKind
    presetMinutes?: number
    label?: string
    logToDaily?: boolean
    reset?: boolean
  }): Promise<FocusTimerState> => ipcRenderer.invoke('focus:update-config', patch),

  // Vault Insights, Cross-Note Task Aggregator & Custom Templates
  getVaultInsights: (days?: number): Promise<VaultInsights | null> =>
    ipcRenderer.invoke('insights:get', days),
  listNoteTasks: (options?: { includeDone?: boolean; limit?: number }): Promise<NoteTaskItem[]> =>
    ipcRenderer.invoke('tasks:list', options),
  listTaskNoteIds: (): Promise<string[]> => ipcRenderer.invoke('tasks:list-note-ids'),
  toggleNoteTaskLine: (noteId: string, lineIndex: number): Promise<Note | null> =>
    ipcRenderer.invoke('tasks:toggle', noteId, lineIndex),
  listCustomTemplates: (): Promise<Note[]> => ipcRenderer.invoke('templates:list-custom'),
  saveNoteAsTemplate: (noteId: string): Promise<Note> =>
    ipcRenderer.invoke('templates:save-from-note', noteId),
  saveSnippetAsTemplate: (payload: {
    name: string
    contentMd: string
    sourceNoteId?: string
  }): Promise<Note> => ipcRenderer.invoke('templates:save-snippet', payload),

  // Universal AI Assistant (Multi-Profile OpenAI / Responses / Claude / Ollama + Local History)
  getAiConfig: (): Promise<AiConfig> => ipcRenderer.invoke('ai:get-config'),
  listAiMemories: (): Promise<AiMemory[]> => ipcRenderer.invoke('ai:memories'),
  recognizeAiImage: (dataUrl: string): Promise<OcrWorkbenchResponse> => ipcRenderer.invoke('ai:ocr', dataUrl),
  organizeAiNotes: (): Promise<OrganizationReport> => ipcRenderer.invoke('ai:organize'),
  onAiContextInvalidated: (callback: () => void): (() => void) => {
    const handler = () => callback()
    ipcRenderer.on('ai:context-invalidated', handler)
    return () => ipcRenderer.removeListener('ai:context-invalidated', handler)
  },
  changeAiMemory: (change: MemoryChange): Promise<AiMemory[]> => ipcRenderer.invoke('ai:memory-change', change),
  collectGitDigest: (period: GitDigestPeriod, chooseFolders = false): Promise<GitDigest | null> =>
    ipcRenderer.invoke('ai:git-digest', period, chooseFolders),
  updateAiConfig: (patch: AiConfigUpdate): Promise<AiConfig> =>
    ipcRenderer.invoke('ai:update-config', patch),
  upsertAiProfile: (input: AiProfileInput): Promise<AiConfig> =>
    ipcRenderer.invoke('ai:upsert-profile', input),
  deleteAiProfile: (profileId: string): Promise<AiConfig> =>
    ipcRenderer.invoke('ai:delete-profile', profileId),
  setActiveAiProfile: (params: { profileId: string; model?: string }): Promise<AiConfig> =>
    ipcRenderer.invoke('ai:set-active-profile', params),
  fetchAiModels: (params?: {
    baseUrl?: string
    apiKey?: string
    clearApiKey?: boolean
    profileId?: string
    provider?: AiProviderPreset
  }): Promise<AiFetchModelsResult> => ipcRenderer.invoke('ai:fetch-models', params),
  testAiConnection: (params?: {
    baseUrl?: string
    apiKey?: string
    model?: string
    clearApiKey?: boolean
    profileId?: string
    provider?: AiProviderPreset
  }): Promise<{ ok: boolean; message: string; latencyMs: number }> =>
    ipcRenderer.invoke('ai:test-connection', params),
  streamAiChat: (params: {
    requestId: string
    messages: AiChatMessage[]
    temperature?: number
    profileId?: string
    model?: string
    tier?: AiModelTier
    capability?: string
    surface?: string
    maxOutputTokens?: number
    reasoningEffort?: AiReasoningEffort
    enableTools?: boolean
    enablePluginTools?: boolean
  }): Promise<{ started: boolean; model?: string; profileId?: string }> =>
    ipcRenderer.invoke('ai:stream-chat', params),
  runAiStream: (params: {
    useMemory?: boolean
    expectedBaseUrl?: string
    sources?: AiCitationItem[]
    requestId: string
    messages: AiChatMessage[]
    temperature?: number
    profileId?: string
    model?: string
    tier?: AiModelTier
    capability?: string
    surface?: string
    maxOutputTokens?: number
    reasoningEffort?: AiReasoningEffort
    enableTools?: boolean
    enablePluginTools?: boolean
  }): Promise<{ started: boolean; model?: string; profileId?: string }> =>
    ipcRenderer.invoke('ai:run', params),
  runAiJob: <T = Record<string, unknown>>(params: {
    capability: string
    surface?: string
    userPrompt: string
    systemPrompt?: string
    tier?: AiModelTier
    profileId?: string
    model?: string
    maxOutputTokens?: number
  }): Promise<
    | { ok: true; data: T; raw: string; elapsedMs: number; repaired: boolean }
    | { ok: false; error: string; raw: string; elapsedMs: number }
  > => ipcRenderer.invoke('ai:job', params),
  retrieveAiKnowledge: (params: {
    query: string
    embeddingBaseUrl?: string
    excludeNoteIds?: string[]
    maxChars?: number
    topK?: number
  }): Promise<AiRetrieveResult> => ipcRenderer.invoke('ai:retrieve', params),
  getAiRelatedNotes: (
    noteId: string,
    limit?: number
  ): Promise<Array<{ noteId: string; title: string; score: number }>> =>
    ipcRenderer.invoke('ai:related-notes', noteId, limit),
  detectLocalAi: (): Promise<{
    ok: boolean
    baseUrl: string
    models: AiModelOption[]
    message: string
  }> => ipcRenderer.invoke('ai:detect-local'),
  getAiUsageSummary: (days?: number): Promise<AiUsageSummary> =>
    ipcRenderer.invoke('ai:usage-summary', days),
  clearAiUsage: (): Promise<number> => ipcRenderer.invoke('ai:usage-clear'),
  getAiIndexStatus: (): Promise<AiIndexStatus> => ipcRenderer.invoke('ai:index-status'),
  estimateAiIndex: (): Promise<{
    noteCount: number
    estimatedTokens: number
    estimatedCostUsd: number
    model: string
    endpointLabel: string
    isLocal: boolean
  }> => ipcRenderer.invoke('ai:index-estimate'),
  startAiIndex: (params?: { rebuild?: boolean }): Promise<AiIndexStatus> =>
    ipcRenderer.invoke('ai:index-start', params),
  pauseAiIndex: (): Promise<AiIndexStatus> => ipcRenderer.invoke('ai:index-pause'),
  clearAiIndex: (): Promise<AiIndexStatus> => ipcRenderer.invoke('ai:index-clear'),
  executeAiActionPlan: (plan: AiActionPlan): Promise<AiActionPlan> =>
    ipcRenderer.invoke('ai:tool-execute', plan),
  undoAiActionPlan: (plan: AiActionPlan): Promise<AiActionPlan> =>
    ipcRenderer.invoke('ai:tool-undo', plan),
  abortAiChat: (requestId: string): Promise<boolean> => ipcRenderer.invoke('ai:abort', requestId),
  generateAiImage: (params: AiImageGenerationParams): Promise<AiImageGenerationResult> =>
    ipcRenderer.invoke('ai:generate-image', params),
  localizeAiImage: (url: string): Promise<AiLocalizeImageResult> =>
    ipcRenderer.invoke('ai:localize-image', url),
  listAiConversations: (options?: {
    noteId?: string | null
    query?: string
  }): Promise<AiConversationSummary[]> => ipcRenderer.invoke('ai:list-conversations', options),
  getAiConversation: (id: string): Promise<AiConversationRecord | null> =>
    ipcRenderer.invoke('ai:get-conversation', id),
  saveAiConversation: (conv: AiConversationRecord): Promise<AiConversationSummary | null> =>
    ipcRenderer.invoke('ai:save-conversation', conv),
  updateAiConversationMeta: (params: {
    id: string
    title?: string
    pinned?: boolean
  }): Promise<AiConversationSummary | null> =>
    ipcRenderer.invoke('ai:update-conversation-meta', params),
  deleteAiConversation: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('ai:delete-conversation', id),
  clearAiConversations: (noteId?: string | null): Promise<number> =>
    ipcRenderer.invoke('ai:clear-conversations', noteId),

  // File drop helper (Electron 32+ safe webUtils API)
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),

  // Main -> Renderer subscriptions
  onSyncStatusChanged: (callback: (status: SyncStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: SyncStatus) => callback(status)
    ipcRenderer.on('sync:status-changed', handler)
    return () => ipcRenderer.removeListener('sync:status-changed', handler)
  },
  onSyncFlushRequest: (callback: (requestId: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, requestId: string) => callback(requestId)
    ipcRenderer.on('sync:flush-request', handler)
    return () => ipcRenderer.removeListener('sync:flush-request', handler)
  },
  onVaultReloaded: (callback: (payload?: VaultReloadPayload) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload?: VaultReloadPayload) =>
      callback(payload)
    ipcRenderer.on('vault:reloaded', handler)
    return () => ipcRenderer.removeListener('vault:reloaded', handler)
  },
  onMenuAction: (callback: (action: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, action: string) => callback(action)
    ipcRenderer.on('menu:action', handler)
    return () => ipcRenderer.removeListener('menu:action', handler)
  },
  onRemindersChanged: (callback: () => void): (() => void) => {
    const handler = () => callback()
    ipcRenderer.on('reminders:changed', handler)
    return () => ipcRenderer.removeListener('reminders:changed', handler)
  },
  onOpenNoteRequest: (callback: (noteId: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, noteId: string) => callback(noteId)
    ipcRenderer.on('app:open-note', handler)
    return () => ipcRenderer.removeListener('app:open-note', handler)
  },
  onThemeChanged: (callback: (theme: ThemeMode) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, theme: ThemeMode) => callback(theme)
    ipcRenderer.on('theme:changed', handler)
    return () => ipcRenderer.removeListener('theme:changed', handler)
  },
  onBackgroundChanged: (callback: (bg: AppBackgroundConfig) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, bg: AppBackgroundConfig) => callback(bg)
    ipcRenderer.on('background:changed', handler)
    return () => ipcRenderer.removeListener('background:changed', handler)
  },
  onImportProgress: (callback: (progress: ImportProgress) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: ImportProgress) => callback(progress)
    ipcRenderer.on('import:progress', handler)
    return () => ipcRenderer.removeListener('import:progress', handler)
  },
  onWidgetStateChanged: (callback: (state: WidgetState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: WidgetState) => callback(state)
    ipcRenderer.on('widget:state-changed', handler)
    return () => ipcRenderer.removeListener('widget:state-changed', handler)
  },
  onAlertsChanged: (callback: (alerts: FloatingAlertPayload[]) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, alerts: FloatingAlertPayload[]) =>
      callback(alerts)
    ipcRenderer.on('alerts:changed', handler)
    return () => ipcRenderer.removeListener('alerts:changed', handler)
  },
  onFocusStateChanged: (callback: (state: FocusTimerState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: FocusTimerState) => callback(state)
    ipcRenderer.on('focus:state-changed', handler)
    return () => ipcRenderer.removeListener('focus:state-changed', handler)
  },
  onNotificationPrefsChanged: (
    callback: (prefs: NotificationPreferences) => void
  ): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, prefs: NotificationPreferences) =>
      callback(prefs)
    ipcRenderer.on('notifications:prefs-changed', handler)
    return () => ipcRenderer.removeListener('notifications:prefs-changed', handler)
  },
  onWebhookChannelsChanged: (
    callback: (channels: WebhookChannel[]) => void
  ): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, channels: WebhookChannel[]) =>
      callback(channels)
    ipcRenderer.on('webhooks:changed', handler)
    return () => ipcRenderer.removeListener('webhooks:changed', handler)
  },
  onAiStreamEvent: (callback: (event: AiStreamEvent) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, event: AiStreamEvent) => callback(event)
    ipcRenderer.on('ai:stream-event', handler)
    return () => ipcRenderer.removeListener('ai:stream-event', handler)
  },
  onAiConfigChanged: (callback: (config: AiConfig) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, config: AiConfig) => callback(config)
    ipcRenderer.on('ai:config-changed', handler)
    return () => ipcRenderer.removeListener('ai:config-changed', handler)
  },
  onAiIndexStatusChanged: (callback: (status: AiIndexStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: AiIndexStatus) => callback(status)
    ipcRenderer.on('ai:index-status-changed', handler)
    return () => ipcRenderer.removeListener('ai:index-status-changed', handler)
  },

  // Local Plugin System
  listPlugins: (): Promise<InstalledPluginRecord[]> => ipcRenderer.invoke('plugins:list'),
  movePlugin: (move: PluginMove): Promise<InstalledPluginRecord[]> => ipcRenderer.invoke('plugins:move', move),
  setPluginState: (
    id: string,
    patch: {
      enabled?: boolean
      pinned?: boolean
      repeatShortcutBehavior?: PluginRepeatShortcutBehavior
    }
  ): Promise<InstalledPluginRecord[]> => ipcRenderer.invoke('plugins:set-state', id, patch),
  listPluginCustomCategories: (): Promise<PluginCustomCategory[]> =>
    ipcRenderer.invoke('plugins:list-custom-categories'),
  createPluginCustomCategory: (
    name: string
  ): Promise<{ category: PluginCustomCategory; categories: PluginCustomCategory[] }> =>
    ipcRenderer.invoke('plugins:create-custom-category', name),
  renamePluginCustomCategory: (id: string, name: string): Promise<PluginCustomCategory[]> =>
    ipcRenderer.invoke('plugins:rename-custom-category', id, name),
  deletePluginCustomCategory: (
    id: string
  ): Promise<{ categories: PluginCustomCategory[]; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:delete-custom-category', id),
  setPluginCustomCategories: (
    pluginId: string,
    categoryIds: string[]
  ): Promise<InstalledPluginRecord[]> =>
    ipcRenderer.invoke('plugins:set-plugin-custom-categories', pluginId, categoryIds),
  setCustomCategoryPlugins: (
    categoryId: string,
    pluginIds: string[]
  ): Promise<InstalledPluginRecord[]> =>
    ipcRenderer.invoke('plugins:set-custom-category-plugins', categoryId, pluginIds),
  openHomeWindow: (): Promise<boolean> => ipcRenderer.invoke('app:open-home'),
  installPluginDialog: (): Promise<{
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
  } | null> => ipcRenderer.invoke('plugins:install-dialog'),
  installPluginFromFile: (
    filePath: string
  ): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:install-file', filePath),
  pickLocalHtmlFile: (defaultPath?: string): Promise<LocalHtmlTargetResolution | null> =>
    ipcRenderer.invoke('plugins:pick-local-html-file', defaultPath),
  resolveLocalHtmlTarget: (rawInput: string): Promise<LocalHtmlTargetResolution> =>
    ipcRenderer.invoke('plugins:resolve-local-html-target', rawInput),
  installPluginManifest: (
    manifest: PluginManifest
  ): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:install-manifest', manifest),
  renameWebPlugin: (
    pluginId: string,
    name: string,
    shortName?: string
  ): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:rename-web', pluginId, name, shortName),
  installAiHtmlAppPlugin: (params: {
    manifest: PluginManifest
    htmlSource: string
  }): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:install-ai-html-app', params),
  readAiHtmlAppSource: (pluginId: string): Promise<string | null> =>
    ipcRenderer.invoke('plugins:read-ai-html-app-source', pluginId),
  listAiExtensionSnapshots: (pluginId: string): Promise<AiExtensionSnapshot[]> =>
    ipcRenderer.invoke('plugins:list-ai-snapshots', pluginId),
  restoreAiExtensionSnapshot: (
    pluginId: string,
    snapshotId: string
  ): Promise<{
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
    htmlSource: string | null
  }> => ipcRenderer.invoke('plugins:restore-ai-snapshot', pluginId, snapshotId),
  getActiveNoteForPluginSdk: (): Promise<PluginSdkNoteSnapshot | null> =>
    ipcRenderer.invoke('plugins:get-active-note-for-sdk'),
  pluginSdkReadClipboardImage: (pluginId: string): Promise<PluginSdkClipboardImageResult> =>
    ipcRenderer.invoke('plugins:sdk-read-clipboard-image', pluginId),
  pluginSdkCaptureRegion: (pluginId: string): Promise<PluginSdkCaptureResult> =>
    ipcRenderer.invoke('plugins:sdk-capture-region', pluginId),
  pluginSdkOcrImage: (
    pluginId: string,
    dataUrl: string,
    language?: 'auto' | 'zh' | 'en'
  ): Promise<PluginSdkOcrResult> =>
    ipcRenderer.invoke('plugins:sdk-ocr-image', pluginId, dataUrl, language),
  pluginSdkPickFolder: (pluginId: string): Promise<PluginSdkFolderPickResult> =>
    ipcRenderer.invoke('plugins:sdk-pick-folder', pluginId),
  pluginSdkSearchFolder: (
    pluginId: string,
    scopeId: string,
    options?: {
      query?: string
      mode?: 'name' | 'content'
      extensions?: string[]
      maxResults?: number
    }
  ): Promise<PluginSdkFolderSearchResult> =>
    ipcRenderer.invoke('plugins:sdk-search-folder', pluginId, scopeId, options),
  pluginSdkReadFolderFile: (
    pluginId: string,
    scopeId: string,
    relativePath: string,
    maxChars?: number
  ): Promise<PluginSdkFolderReadResult> =>
    ipcRenderer.invoke('plugins:sdk-read-folder-file', pluginId, scopeId, relativePath, maxChars),
  stageOfflineAppPreview: (htmlSource: string): Promise<string> =>
    ipcRenderer.invoke('plugins:stage-offline-preview', htmlSource),
  installPluginFromUrl: (
    url: string
  ): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:install-url', url),
  resolveOfficialPluginUpdate: (
    id: string,
    choice: 'keep-custom' | 'install-copy' | 'replace-official'
  ): Promise<InstalledPluginRecord[]> =>
    ipcRenderer.invoke('plugins:resolve-official-update', id, choice),
  uninstallPlugin: (id: string): Promise<InstalledPluginRecord[]> =>
    ipcRenderer.invoke('plugins:uninstall', id),
  batchPluginAction: (
    pluginIds: string[],
    action: PluginBatchAction
  ): Promise<PluginBatchActionResult> =>
    ipcRenderer.invoke('plugins:batch-action', pluginIds, action),
  listPluginRegistries: (): Promise<PluginRegistrySource[]> =>
    ipcRenderer.invoke('plugins:list-registries'),
  addPluginRegistry: (name: string, url: string): Promise<PluginRegistrySource[]> =>
    ipcRenderer.invoke('plugins:add-registry', name, url),
  removePluginRegistry: (id: string): Promise<PluginRegistrySource[]> =>
    ipcRenderer.invoke('plugins:remove-registry', id),
  fetchRemotePluginRegistry: (url: string): Promise<RemoteRegistryFetchResult> =>
    ipcRenderer.invoke('plugins:fetch-registry', url),
  exportPluginDialog: (id: string): Promise<{ filePath: string } | null> =>
    ipcRenderer.invoke('plugins:export-dialog', id),
  openPluginsDir: (): Promise<boolean> => ipcRenderer.invoke('plugins:open-dir'),
  runScriptPlugin: (
    scriptCode: string,
    input: string,
    timeoutMs?: number,
    runKey?: string
  ): Promise<
    | { ok: true; output: string; info?: string; meta?: Record<string, unknown> }
    | { ok: false; error: string; meta?: Record<string, unknown> }
  > =>
    ipcRenderer.invoke('plugins:run-script', scriptCode, input, timeoutMs, runKey),
  cancelScriptPlugin: (runKey?: string): Promise<boolean> =>
    ipcRenderer.invoke('plugins:cancel-script', runKey),
  readJsonWorkbenchDraft: (): Promise<string | null> => ipcRenderer.invoke('plugins:read-json-draft'),
  writeJsonWorkbenchDraft: (contents: string | null): Promise<void> =>
    ipcRenderer.invoke('plugins:write-json-draft', contents),
  openPluginWindow: (
    pluginId: string,
    options?: {
      toggleIfOpen?: boolean
      initialText?: string | null
      handoff?: PluginHandoffPayload | null
    }
  ): Promise<boolean> => ipcRenderer.invoke('plugin-window:open', pluginId, options),
  invokePlugin: <P extends PluginInvokePluginId, A extends PluginInvokeAction<P>>(
    request: PluginInvokeRequest<P, A>
  ): Promise<PluginInvokeResponse<PluginInvokeResult<P, A>>> =>
    ipcRenderer.invoke('plugin:invoke', request),
  getPluginUsage: (): Promise<PluginUsageSnapshot> => ipcRenderer.invoke('plugins:get-usage'),
  onPluginUsageChanged: (callback: (usage: PluginUsageSnapshot) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, usage: PluginUsageSnapshot) => callback(usage)
    ipcRenderer.on('plugins:usage-changed', listener)
    return () => ipcRenderer.removeListener('plugins:usage-changed', listener)
  },
  setPluginWindowPinned: (pinned: boolean): Promise<boolean> =>
    ipcRenderer.invoke('plugin-window:set-pinned', pinned),
  minimizePluginWindow: (): Promise<boolean> =>
    ipcRenderer.invoke('plugin-window:minimize'),
  togglePluginWindowMaximize: (): Promise<boolean> =>
    ipcRenderer.invoke('plugin-window:toggle-maximize'),
  closePluginWindow: (): Promise<boolean> => ipcRenderer.invoke('plugin-window:close'),
  notifyWorkspacePainted: (): void => ipcRenderer.send('workspace:painted'),
  prewarmPluginWindow: (pluginId: string): void => ipcRenderer.send('plugin-window:prewarm', pluginId),
  setWebToolLayout: (bounds: Electron.Rectangle | null, visible: boolean): void =>
    ipcRenderer.send('web-tool:layout', bounds, visible),
  reloadWebTool: (): Promise<void> => ipcRenderer.invoke('web-tool:reload'),
  goBackWebTool: (): Promise<boolean> => ipcRenderer.invoke('web-tool:go-back'),
  goForwardWebTool: (): Promise<boolean> => ipcRenderer.invoke('web-tool:go-forward'),
  navigateWebTool: (url: string): Promise<{ ok: boolean; url?: string; error?: string }> =>
    ipcRenderer.invoke('web-tool:navigate', url),
  getWebToolZoom: (pluginId?: string): Promise<number> =>
    ipcRenderer.invoke('web-tool:get-zoom', pluginId),
  setWebToolZoom: (factor: number, pluginId?: string): Promise<number> =>
    ipcRenderer.invoke('web-tool:set-zoom', factor, pluginId),
  stepWebToolZoom: (direction: 'in' | 'out' | 'reset'): Promise<number> =>
    ipcRenderer.invoke('web-tool:step-zoom', direction),
  listWebToolBookmarks: (pluginId: string): Promise<WebToolBookmarkItem[]> =>
    ipcRenderer.invoke('web-tool:list-bookmarks', pluginId),
  saveWebToolBookmark: (
    pluginId: string,
    input: { id?: string; title: string; url: string }
  ): Promise<WebToolBookmarkItem[]> => ipcRenderer.invoke('web-tool:save-bookmark', pluginId, input),
  deleteWebToolBookmark: (pluginId: string, bookmarkId: string): Promise<WebToolBookmarkItem[]> =>
    ipcRenderer.invoke('web-tool:delete-bookmark', pluginId, bookmarkId),
  clipWebToolMarkdown: (mode?: 'selection' | 'article'): Promise<WebToolClipResult> =>
    ipcRenderer.invoke('web-tool:clip-markdown', mode ?? 'article'),
  onWebToolContextAction: (callback: (action: WebToolContextAction) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, action: WebToolContextAction) => callback(action)
    ipcRenderer.on('web-tool:context-action', handler)
    return () => ipcRenderer.removeListener('web-tool:context-action', handler)
  },
  openWebToolExternal: (): Promise<boolean> => ipcRenderer.invoke('web-tool:open-external'),
  revealWebToolLocalFile: (): Promise<boolean> => ipcRenderer.invoke('web-tool:reveal-local-file'),
  getWebToolPageInfo: (): Promise<{ url: string; title: string } | null> =>
    ipcRenderer.invoke('web-tool:get-page-info'),
  getRunningWebTools: (): Promise<string[]> => ipcRenderer.invoke('web-tool:get-running'),
  onRunningWebToolsChanged: (callback: (pluginIds: string[]) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, pluginIds: string[]) => callback(pluginIds)
    ipcRenderer.on('web-tool:running-changed', handler)
    return () => ipcRenderer.removeListener('web-tool:running-changed', handler)
  },
  getWebToolKeepAlive: (pluginId: string): Promise<boolean> =>
    ipcRenderer.invoke('web-tool:get-keep-alive', pluginId),
  setWebToolKeepAlive: (pluginId: string, keepAlive: boolean): Promise<boolean> =>
    ipcRenderer.invoke('web-tool:set-keep-alive', pluginId, keepAlive),
  destroyWebTool: (pluginId?: string): Promise<boolean> =>
    ipcRenderer.invoke('web-tool:destroy', pluginId),
  destroyAllWebTools: (): Promise<number> => ipcRenderer.invoke('web-tool:destroy-all'),
  listWebToolCredentials: (
    pluginId: string,
    origin?: string
  ): Promise<WebToolCredentialSummary[]> =>
    ipcRenderer.invoke('web-tool:list-credentials', pluginId, origin),
  saveWebToolCredential: (
    input: WebToolCredentialUpsertInput
  ): Promise<{ saved: WebToolCredentialSummary; credentials: WebToolCredentialSummary[] }> =>
    ipcRenderer.invoke('web-tool:save-credential', input),
  deleteWebToolCredential: (
    credentialId: string,
    pluginId?: string,
    origin?: string
  ): Promise<WebToolCredentialSummary[]> =>
    ipcRenderer.invoke('web-tool:delete-credential', credentialId, pluginId, origin),
  fillWebToolCredential: (
    credentialId: string
  ): Promise<{ ok: boolean; reason?: string; error?: string }> =>
    ipcRenderer.invoke('web-tool:fill-credential', credentialId),
  captureWebToolFormCredential: (): Promise<{
    origin: string
    username: string
    password: string
  } | null> => ipcRenderer.invoke('web-tool:capture-form-credential'),
  confirmPendingWebToolCredential: (): Promise<{
    ok: boolean
    origin?: string
    username?: string
    error?: string
  }> => ipcRenderer.invoke('web-tool:confirm-pending-credential'),
  dismissPendingWebToolCredential: (): Promise<boolean> =>
    ipcRenderer.invoke('web-tool:dismiss-pending-credential'),
  onWebToolCredentialPrompt: (
    callback: (prompt: WebToolCredentialPrompt | null) => void
  ): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, prompt: WebToolCredentialPrompt | null) =>
      callback(prompt)
    ipcRenderer.on('web-tool:credential-prompt', handler)
    return () => ipcRenderer.removeListener('web-tool:credential-prompt', handler)
  },
  onWebToolState: (callback: (state: WebToolPageState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: WebToolPageState) => callback(state)
    ipcRenderer.on('web-tool:state', handler)
    return () => ipcRenderer.removeListener('web-tool:state', handler)
  },
  findInWebTool: (options: WebToolFindOptions): Promise<WebToolFindResult> =>
    ipcRenderer.invoke('web-tool:find-query', options),
  jumpWebToolFind: (params: {
    mode: 'index' | 'step'
    index?: number
    delta?: number
    termFilter?: number | null
  }): Promise<{
    activeIndex: number
    total: number
    engine: 'dom' | 'native'
    rescanned?: WebToolFindResult
  }> => ipcRenderer.invoke('web-tool:find-jump', params),
  clearWebToolFind: (): Promise<boolean> => ipcRenderer.invoke('web-tool:find-clear'),
  readWebToolSelection: (): Promise<string> => ipcRenderer.invoke('web-tool:read-selection'),
  focusWebToolPage: (): Promise<boolean> => ipcRenderer.invoke('web-tool:focus-page'),
  listWebToolTabs: (): Promise<WebToolTabSummary[]> => ipcRenderer.invoke('web-tool:list-tabs'),
  createWebToolTab: (
    url?: string
  ): Promise<{ ok: boolean; tabId?: string; tabs: WebToolTabSummary[]; error?: string }> =>
    ipcRenderer.invoke('web-tool:create-tab', url),
  switchWebToolTab: (tabId: string): Promise<WebToolTabSummary[]> =>
    ipcRenderer.invoke('web-tool:switch-tab', tabId),
  closeWebToolTab: (tabId: string): Promise<WebToolTabSummary[]> =>
    ipcRenderer.invoke('web-tool:close-tab', tabId),
  onWebToolTabs: (callback: (tabs: WebToolTabSummary[]) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, tabs: WebToolTabSummary[]) => callback(tabs)
    ipcRenderer.on('web-tool:tabs', handler)
    return () => ipcRenderer.removeListener('web-tool:tabs', handler)
  },
  onWebToolFindCommand: (callback: (command: WebToolFindCommand) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, command: WebToolFindCommand) => callback(command)
    ipcRenderer.on('web-tool:find-command', handler)
    return () => ipcRenderer.removeListener('web-tool:find-command', handler)
  },
  notifyPluginWindowReady: (pluginId: string, revealRevision: number): void =>
    ipcRenderer.send('plugin-window:ready', pluginId, revealRevision),
  notifyPluginWindowLoadError: (detail: string): void =>
    ipcRenderer.send('plugin-window:load-error', detail),
  getPluginWindowInitState: (): Promise<{
    pluginId: string
    editPayload: {
      pinId?: string
      dataUrl: string
      width: number
      height: number
    } | null
    initialText: string | null
    invocationContext?: PluginInvocationContext | null
    handoff?: PluginHandoffPayload | null
    plugins: InstalledPluginRecord[]
    customCategories?: PluginCustomCategory[]
    noteAvailability: PluginNoteAvailability
    isMac: boolean
    visible: boolean
    maximized: boolean
    pinned: boolean
    revealRevision: number
  } | null> => ipcRenderer.invoke('plugin-window:get-init-state'),
  notifyWidgetReady: (): void => ipcRenderer.send('widget:ready'),
  notifyAlertReady: (): void => ipcRenderer.send('alert:ready'),
  notifyPinReady: (pinId: string): void => ipcRenderer.send('pin:ready', pinId),
  insertPluginOutputToMain: (
    markdown: string,
    options?: PluginNoteInsertOptions
  ): Promise<PluginNoteInsertResponse> =>
    ipcRenderer.invoke('plugin-window:insert-to-main', markdown, options),
  setPluginNoteTarget: (
    vaultPath: string | null,
    noteId: string | null,
    meta?: { title?: string; revision?: number; isLocked?: boolean }
  ): void => ipcRenderer.send('plugin-window:note-target', vaultPath, noteId, meta),
  ackPluginNoteInsert: (
    requestId: string,
    ack: boolean | PluginNoteInsertResponse
  ): void => ipcRenderer.send('plugin-window:insert-ack', requestId, ack),
  onPluginNoteInsert: (callback: (request: PluginNoteInsertRequest) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, request: PluginNoteInsertRequest) => callback(request)
    ipcRenderer.on('plugin-window:insert-request', handler)
    return () => ipcRenderer.removeListener('plugin-window:insert-request', handler)
  },
  onPluginNoteAvailability: (callback: (availability: PluginNoteAvailability) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, availability: PluginNoteAvailability) => callback(availability)
    ipcRenderer.on('plugin-window:note-availability', handler)
    return () => ipcRenderer.removeListener('plugin-window:note-availability', handler)
  },
  onPluginsChanged: (callback: () => void): (() => void) => {
    const handler = () => callback()
    ipcRenderer.on('plugins:changed', handler)
    return () => ipcRenderer.removeListener('plugins:changed', handler)
  },
  onPluginWindowSwitch: (
    callback: (pluginId: string, revealRevision?: number) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      pluginId: string,
      revealRevision?: number
    ) => callback(pluginId, revealRevision)
    ipcRenderer.on('plugin-window:switch', handler)
    return () => ipcRenderer.removeListener('plugin-window:switch', handler)
  },
  onPluginWindowPrewarmChunk: (
    callback: (pluginId: string, kind?: string | null) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      pluginId: string,
      kind?: string | null
    ) => callback(pluginId, kind ?? null)
    ipcRenderer.on('plugin-window:prewarm-chunk', handler)
    return () => ipcRenderer.removeListener('plugin-window:prewarm-chunk', handler)
  },
  onPluginWindowInitialText: (
    callback: (text: string, context?: PluginInvocationContext | null) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      text: string,
      context?: PluginInvocationContext | null
    ) => callback(text, context ?? null)
    ipcRenderer.on('plugin-window:initial-text', handler)
    return () => ipcRenderer.removeListener('plugin-window:initial-text', handler)
  },
  onPluginWindowHandoff: (callback: (payload: PluginHandoffPayload) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: PluginHandoffPayload) => callback(payload)
    ipcRenderer.on('plugin-window:handoff', handler)
    return () => ipcRenderer.removeListener('plugin-window:handoff', handler)
  },
  onPluginWindowVisibility: (callback: (visible: boolean, revealRevision: number) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, visible: boolean, revealRevision: number) =>
      callback(Boolean(visible), revealRevision)
    ipcRenderer.on('plugin-window:visibility', handler)
    return () => ipcRenderer.removeListener('plugin-window:visibility', handler)
  },
  onPluginWindowMaximizedChanged: (callback: (maximized: boolean) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, maximized: boolean) =>
      callback(Boolean(maximized))
    ipcRenderer.on('plugin-window:maximized-changed', handler)
    return () => ipcRenderer.removeListener('plugin-window:maximized-changed', handler)
  },

  // Screenshot & Screen-Pin Floating Windows
  getScreenshotState: (): Promise<ScreenshotState> => ipcRenderer.invoke('screenshot:get-state'),
  getScreenshotConfig: (): Promise<ScreenshotConfig> => ipcRenderer.invoke('screenshot:get-config'),
  updateScreenshotConfig: (patch: {
    capturePinShortcut?: string
    hideMainWindow?: boolean
    keepInTrayOnClose?: boolean
  }): Promise<ScreenshotState> => ipcRenderer.invoke('screenshot:update-config', patch),
  startInteractiveCapture: (options?: {
    hideMain?: boolean
    restoreMainAfter?: boolean
    delayMs?: number
  }): Promise<{ started: boolean; error?: string }> =>
    ipcRenderer.invoke('screenshot:start-capture', options),
  getCaptureSession: (sessionId?: string): Promise<CaptureOverlaySession | null> =>
    ipcRenderer.invoke('capture:get-session', sessionId),
  markCaptureReady: (
    sessionId?: string
  ): Promise<{ x: number; y: number; width: number; height: number } | null> =>
    ipcRenderer.invoke('capture:ready', sessionId),
  focusCaptureWindow: (sessionId?: string): Promise<boolean> =>
    ipcRenderer.invoke('capture:focus', sessionId),
  openScreenshotManagerFromCapture: (sessionId?: string): Promise<boolean> =>
    ipcRenderer.invoke('capture:open-manager', sessionId),
  cancelInteractiveCapture: (sessionId?: string): Promise<boolean> =>
    ipcRenderer.invoke('capture:cancel', sessionId),
  completeInteractiveCapture: (input: CaptureCompleteInput): Promise<CaptureCompleteResult> =>
    ipcRenderer.invoke('capture:complete', input),
  copyCaptureText: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('capture:copy-text', text),
  captureClipboardImage: (): Promise<ScreenshotCaptureResult> =>
    ipcRenderer.invoke('screenshot:capture-clipboard'),
  pinScreenshotImage: (input: {
    dataUrl: string
    width?: number
    height?: number
    updatePinId?: string
  }): Promise<PinnedScreenshotSummary | null> =>
    ipcRenderer.invoke('screenshot:pin-image', input),
  copyScreenshotDataUrl: (dataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('screenshot:copy-data-url', dataUrl),
  saveScreenshotDataUrl: (dataUrl: string): Promise<{ filePath: string } | null> =>
    ipcRenderer.invoke('screenshot:save-data-url', dataUrl),
  clearScreenshotHistory: (): Promise<ScreenshotState> =>
    ipcRenderer.invoke('screenshot:clear-history'),
  getPinDetail: (id: string): Promise<PinnedScreenshotDetail | null> =>
    ipcRenderer.invoke('pin:get-detail', id),
  movePinWindow: (id: string, x: number, y: number): void =>
    ipcRenderer.send('pin:move', id, x, y),
  zoomPinWindow: (id: string, zoom: number): Promise<PinnedScreenshotSummary | null> =>
    ipcRenderer.invoke('pin:zoom', id, zoom),
  setPinOpacity: (id: string, opacity: number): Promise<PinnedScreenshotSummary | null> =>
    ipcRenderer.invoke('pin:set-opacity', id, opacity),
  togglePinCollapsed: (id: string): Promise<PinnedScreenshotSummary | null> =>
    ipcRenderer.invoke('pin:toggle-collapsed', id),
  rotatePinWindow: (id: string): Promise<PinnedScreenshotSummary | null> =>
    ipcRenderer.invoke('pin:rotate', id),
  setPinClickThrough: (id: string, enabled: boolean): Promise<PinnedScreenshotSummary | null> =>
    ipcRenderer.invoke('pin:set-click-through', id, enabled),
  focusPinWindow: (id: string): Promise<boolean> => ipcRenderer.invoke('pin:focus', id),
  copyPinToClipboard: (id: string): Promise<boolean> => ipcRenderer.invoke('pin:copy', id),
  ocrPinWindow: (
    id: string,
    language?: 'auto' | 'zh' | 'en'
  ): Promise<{ ok: boolean; text: string; table: string; error?: string }> =>
    ipcRenderer.invoke('pin:ocr', id, language),
  openPinInOcr: (id: string): Promise<boolean> => ipcRenderer.invoke('pin:open-in-ocr', id),
  ocrScreenshotImage: (
    dataUrl: string,
    language?: 'auto' | 'zh' | 'en'
  ): Promise<{ ok: boolean; text: string; table: string; error?: string }> =>
    ipcRenderer.invoke('screenshot:ocr-image', dataUrl, language),
  openScreenshotImageInOcr: (dataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('screenshot:open-image-in-ocr', dataUrl),
  onPinTriggerOcr: (callback: (pinId: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, pinId: string) => callback(pinId)
    ipcRenderer.on('pin:trigger-ocr', handler)
    return () => ipcRenderer.removeListener('pin:trigger-ocr', handler)
  },
  savePinAsPng: (id: string): Promise<{ filePath: string } | null> =>
    ipcRenderer.invoke('pin:save', id),
  insertPinToActiveNote: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('pin:insert-to-note', id),
  insertScreenshotDataUrlToNote: (
    dataUrl: string,
    requestId?: string
  ): Promise<{ ok: boolean; status?: string; relPath?: string; error?: string }> =>
    ipcRenderer.invoke('screenshot:insert-data-url', dataUrl, requestId),
  editPinInWorkbench: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('pin:edit-in-workbench', id),
  showPinContextMenu: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('pin:show-context-menu', id),
  closePinWindow: (id: string): Promise<boolean> => ipcRenderer.invoke('pin:close', id),
  closeAllPinWindows: (): Promise<number> => ipcRenderer.invoke('pin:close-all'),
  toggleAllPinWindowsVisible: (): Promise<boolean> =>
    ipcRenderer.invoke('pin:toggle-all-visible'),
  onCaptureStartSession: (
    callback: (session: CaptureOverlaySession) => void
  ): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, session: CaptureOverlaySession) =>
      callback(session)
    ipcRenderer.on('capture:start-session', handler)
    return () => ipcRenderer.removeListener('capture:start-session', handler)
  },
  onCaptureReset: (callback: () => void): (() => void) => {
    const handler = () => callback()
    ipcRenderer.on('capture:reset', handler)
    return () => ipcRenderer.removeListener('capture:reset', handler)
  },
  onCaptureWindowsUpdated: (
    callback: (windows: CaptureDetectedWindow[]) => void
  ): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, windows: CaptureDetectedWindow[]) =>
      callback(windows)
    ipcRenderer.on('capture:windows-updated', handler)
    return () => ipcRenderer.removeListener('capture:windows-updated', handler)
  },
  onScreenshotStateChanged: (callback: (state: ScreenshotState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: ScreenshotState) => callback(state)
    let disposed = false
    ipcRenderer.on('screenshot:state-changed', handler)
    ipcRenderer.send('screenshot:subscribe', true)
    return () => {
      if (disposed) return
      disposed = true
      ipcRenderer.removeListener('screenshot:state-changed', handler)
      ipcRenderer.send('screenshot:subscribe', false)
    }
  },
  onPinUpdated: (callback: (detail: PinnedScreenshotUpdate | null) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, detail: PinnedScreenshotUpdate | null) =>
      callback(detail)
    ipcRenderer.on('pin:updated', handler)
    return () => ipcRenderer.removeListener('pin:updated', handler)
  },
  onScreenshotInsertMarkdown: (callback: (markdown: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, markdown: string) => callback(markdown)
    ipcRenderer.on('screenshot:insert-markdown', handler)
    return () => ipcRenderer.removeListener('screenshot:insert-markdown', handler)
  },
  onScreenshotEditInWorkbench: (
    callback: (payload: { pinId?: string; dataUrl: string; width: number; height: number }) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      payload: { pinId?: string; dataUrl: string; width: number; height: number }
    ) => callback(payload)
    ipcRenderer.on('screenshot:edit-in-workbench', handler)
    return () => ipcRenderer.removeListener('screenshot:edit-in-workbench', handler)
  },
  onMemoryTrim: (
    callback: (mode: MemoryReleaseMode, meta?: MemoryTrimMeta) => void
  ): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      mode: MemoryReleaseMode,
      meta?: MemoryTrimMeta
    ) => callback(mode, meta)
    ipcRenderer.on('app:memory-trim', handler)
    return () => ipcRenderer.removeListener('app:memory-trim', handler)
  },

  // Unified System Global Shortcuts
  getGlobalShortcuts: (): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:get-global'),
  updateGlobalShortcut: (
    id: GlobalShortcutId,
    patch: GlobalShortcutUpdatePatch
  ): Promise<GlobalShortcutsState> => ipcRenderer.invoke('shortcuts:update-global', id, patch),
  applyGlobalShortcutPrefix: (prefix: GlobalShortcutPrefix): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:apply-prefix', prefix),
  resetGlobalShortcuts: (): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:reset-global'),
  setGlobalShortcutsPaused: (paused: boolean): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:set-paused', paused),
  triggerGlobalShortcut: (id: GlobalShortcutId): Promise<boolean> =>
    ipcRenderer.invoke('shortcuts:trigger-global', id),
  setGlobalShortcutsHighPriority: (enabled: boolean): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:set-high-priority', enabled),
  reclaimGlobalShortcuts: (): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:reclaim-global'),
  requestAccessibilityPermission: (): Promise<GlobalShortcutsState> =>
    ipcRenderer.invoke('shortcuts:request-accessibility'),
  onGlobalShortcutsChanged: (callback: (state: GlobalShortcutsState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: GlobalShortcutsState) => callback(state)
    ipcRenderer.on('shortcuts:global-changed', handler)
    return () => ipcRenderer.removeListener('shortcuts:global-changed', handler)
  },

  // Signed Hot-Bundle App Updates
  getUpdateStatus: (): Promise<AppUpdateStatus> => ipcRenderer.invoke('app:get-update-status'),
  getUpdatePrefs: (): Promise<UpdatePreferences> => ipcRenderer.invoke('app:get-update-prefs'),
  setUpdatePrefs: (patch: Partial<UpdatePreferences>): Promise<UpdatePreferences> =>
    ipcRenderer.invoke('app:set-update-prefs', patch),
  checkForUpdates: (): Promise<AppUpdateStatus> => ipcRenderer.invoke('app:check-updates'),
  installHotUpdate: (options?: { forceRetry?: boolean }): Promise<AppUpdateStatus> =>
    ipcRenderer.invoke('app:install-hot-update', options),
  restartToApplyUpdate: (): Promise<boolean> => ipcRenderer.invoke('app:restart-to-apply-update'),
  rollbackHotUpdate: (): Promise<boolean> => ipcRenderer.invoke('app:rollback-hot-update'),
  openUpdateDownload: (url?: string): Promise<boolean> =>
    ipcRenderer.invoke('app:open-update-download', url),
  onUpdateStatusChanged: (callback: (status: AppUpdateStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: AppUpdateStatus) => callback(status)
    ipcRenderer.on('app:update-status', handler)
    return () => ipcRenderer.removeListener('app:update-status', handler)
  },

  // Privacy: Strict Offline Mode & Transparent Network Audit Log
  getNetworkAudit: (): Promise<NetworkAuditSnapshot> =>
    ipcRenderer.invoke('privacy:get-network-audit'),
  setStrictOfflineMode: (enabled: boolean): Promise<NetworkAuditSnapshot> =>
    ipcRenderer.invoke('privacy:set-strict-offline', enabled),
  clearNetworkAudit: (): Promise<NetworkAuditSnapshot> =>
    ipcRenderer.invoke('privacy:clear-network-audit'),
  onNetworkAuditChanged: (callback: (snapshot: NetworkAuditSnapshot) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, snapshot: NetworkAuditSnapshot) =>
      callback(snapshot)
    ipcRenderer.on('privacy:network-audit-changed', handler)
    return () => ipcRenderer.removeListener('privacy:network-audit-changed', handler)
  },

  // Local Loopback MCP Bridge (External AI Harnesses)
  getMcpBridgeStatus: (): Promise<McpBridgeStatus> => ipcRenderer.invoke('mcp:get-status'),
  updateMcpBridgeConfig: (patch: Partial<McpBridgeConfig>): Promise<McpBridgeStatus> =>
    ipcRenderer.invoke('mcp:update-config', patch),
  rotateMcpBridgeToken: (): Promise<McpBridgeStatus> => ipcRenderer.invoke('mcp:rotate-token'),
  getMcpBridgeSnippets: (): Promise<McpBridgeClientSnippets> =>
    ipcRenderer.invoke('mcp:get-snippets'),
  installMcpBridgeClient: (
    targetId: McpClientTargetId
  ): Promise<{ ok: boolean; configPath: string; status: McpBridgeStatus }> =>
    ipcRenderer.invoke('mcp:install-client', targetId),
  clearMcpBridgeActivity: (): Promise<McpBridgeStatus> =>
    ipcRenderer.invoke('mcp:clear-activity'),
  onMcpBridgeStatusChanged: (callback: (status: McpBridgeStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: McpBridgeStatus) => callback(status)
    ipcRenderer.on('mcp:status-changed', handler)
    return () => ipcRenderer.removeListener('mcp:status-changed', handler)
  }
}

export type MarkVaultApi = typeof api

contextBridge.exposeInMainWorld('api', api)
