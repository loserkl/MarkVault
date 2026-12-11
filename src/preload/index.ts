/**
 * Electron Preload 安全上下文桥接层（向渲染进程暴露受控 IPC API）。
 * 作者：Xuesong Tang
 */
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { ApiWorkbenchRequest, ApiWorkbenchResponse, BackgroundClipboardState, ClipboardPasteResult, ClipboardWorkbenchItem, OcrWorkbenchResponse, PluginNoteAvailability, PluginNoteInsertRequest, PluginNoteInsertResult } from '../shared/workbenchTypes'
import type {
  AiChatMessage,
  AiConfig,
  AiConfigUpdate,
  AiFetchModelsResult,
  AiStreamEvent,
  AppConfig,
  AppMemoryStats,
  Attachment,
  CaptureCompleteInput,
  CaptureCompleteResult,
  CaptureDetectedWindow,
  CaptureOverlaySession,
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
  MemoryPolicy,
  MemoryReleaseMode,
  MemoryReleaseResult,
  MemoryReleaseTarget,
  Note,
  NoteLockStatus,
  NoteQueryFilter,
  NoteSummary,
  NoteTaskItem,
  NoteUpdatePatch,
  NoteVersion,
  NotificationPreferences,
  OrphanCleanupResult,
  PinnedScreenshotDetail,
  PinnedScreenshotSummary,
  PinnedScreenshotUpdate,
  PluginManifest,
  PluginMove,
  PluginRegistrySource,
  PluginUsageSnapshot,
  PublishTheme,
  RemoteRegistryFetchResult,
  ReminderCreateInput,
  ReminderItem,
  ReminderUpdatePatch,
  RendererBlinkResourceUsage,
  ScreenshotCaptureResult,
  ScreenshotState,
  SearchResult,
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
  WidgetState
} from '../shared/types'

export const api = {
  workbenchRequest: (input: ApiWorkbenchRequest): Promise<ApiWorkbenchResponse> => ipcRenderer.invoke('workbench:request', input),
  workbenchOcr: (dataUrl: string, language: 'auto' | 'zh' | 'en'): Promise<OcrWorkbenchResponse> => ipcRenderer.invoke('workbench:ocr', dataUrl, language),
  cancelWorkbenchJob: (): Promise<void> => ipcRenderer.invoke('workbench:cancel'),
  readWorkbenchClipboard: (imageOnly = false, previousFingerprint?: string): Promise<ClipboardWorkbenchItem | null> => ipcRenderer.invoke('workbench:read-clipboard', imageOnly, previousFingerprint),
  writeWorkbenchImage: (dataUrl: string): Promise<boolean> => ipcRenderer.invoke('workbench:write-image', dataUrl),
  getClipboardHistoryState: (): Promise<BackgroundClipboardState> =>
    ipcRenderer.invoke('clipboard-history:get-state'),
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
  onClipboardHistoryChanged: (callback: (state: BackgroundClipboardState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: BackgroundClipboardState) => callback(state)
    ipcRenderer.on('clipboard-history:changed', handler)
    return () => ipcRenderer.removeListener('clipboard-history:changed', handler)
  },

  // App & Vault
  getAppConfig: (): Promise<AppConfig> => ipcRenderer.invoke('app:get-config'),
  getMemoryStats: (): Promise<AppMemoryStats> => ipcRenderer.invoke('app:get-memory-stats'),
  releaseMemory: (
    mode?: MemoryReleaseMode,
    target?: MemoryReleaseTarget
  ): Promise<MemoryReleaseResult> => ipcRenderer.invoke('app:release-memory', mode, target),
  setMemoryPolicy: (policy: MemoryPolicy): Promise<AppMemoryStats> =>
    ipcRenderer.invoke('app:set-memory-policy', policy),
  getRendererMemoryInfo: (): RendererBlinkResourceUsage => {
    try {
      const usage = webFrame.getResourceUsage()
      const imagesBytes = Math.max(0, Math.round(usage.images?.size ?? 0))
      const scriptsBytes = Math.max(0, Math.round(usage.scripts?.size ?? 0))
      const cssBytes = Math.max(0, Math.round(usage.cssStyleSheets?.size ?? 0))
      const fontsBytes = Math.max(0, Math.round(usage.fonts?.size ?? 0))
      const otherBytes = Math.max(
        0,
        Math.round((usage.other?.size ?? 0) + (usage.xslStyleSheets?.size ?? 0))
      )
      const perfMem = (
        performance as unknown as {
          memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number }
        }
      )?.memory
      return {
        imagesBytes,
        scriptsBytes,
        cssBytes,
        fontsBytes,
        otherBytes,
        totalBytes: imagesBytes + scriptsBytes + cssBytes + fontsBytes + otherBytes,
        jsHeapUsedBytes:
          typeof perfMem?.usedJSHeapSize === 'number' ? perfMem.usedJSHeapSize : undefined,
        jsHeapTotalBytes:
          typeof perfMem?.totalJSHeapSize === 'number' ? perfMem.totalJSHeapSize : undefined
      }
    } catch {
      return {
        imagesBytes: 0,
        scriptsBytes: 0,
        cssBytes: 0,
        fontsBytes: 0,
        otherBytes: 0,
        totalBytes: 0
      }
    }
  },
  clearRendererBlinkCache: (): boolean => {
    try {
      webFrame.clearCache()
      return true
    } catch {
      return false
    }
  },
  setTheme: (theme: ThemeMode): Promise<AppConfig> => ipcRenderer.invoke('app:set-theme', theme),
  setDeviceName: (name: string): Promise<AppConfig> =>
    ipcRenderer.invoke('app:set-device-name', name),

  openVault: (vaultPath: string): Promise<{ vaultPath: string }> =>
    ipcRenderer.invoke('vault:open', vaultPath),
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
  deleteFolder: (id: string): Promise<boolean> => ipcRenderer.invoke('folders:delete', id),

  // Notes & Version History
  listNotes: (filter: NoteQueryFilter): Promise<NoteSummary[]> =>
    ipcRenderer.invoke('notes:list', filter),
  getNote: (id: string): Promise<Note | null> => ipcRenderer.invoke('notes:get', id),
  createNote: (input: {
    folderId?: string | null
    title?: string
    contentMd?: string
  }): Promise<Note> => ipcRenderer.invoke('notes:create', input),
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
  searchNotes: (query: string): Promise<SearchResult[]> =>
    ipcRenderer.invoke('notes:search', query),
  copyNoteFile: (noteId: string): Promise<void> => ipcRenderer.invoke('notes:copy-file', noteId),
  duplicateNote: (id: string): Promise<Note> => ipcRenderer.invoke('notes:duplicate', id),
  getBacklinks: (noteId: string): Promise<NoteSummary[]> =>
    ipcRenderer.invoke('notes:backlinks', noteId),
  previewNoteByTitle: (title: string): Promise<NoteSummary | null> =>
    ipcRenderer.invoke('notes:preview-by-title', title),
  openOrCreateNoteByTitle: (
    title: string,
    folderId: string | null
  ): Promise<{ note: Note; created: boolean }> =>
    ipcRenderer.invoke('notes:open-or-create-by-title', title, folderId),
  writeStyledClipboard: (
    html: string,
    text: string,
    theme: PublishTheme,
    title?: string
  ): Promise<boolean> => ipcRenderer.invoke('clipboard:write-styled', html, text, theme, title),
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
  exportNote: (
    noteId: string,
    format: 'md' | 'md_zip' | 'docx' | 'html' | 'pdf' | 'txt' | 'csv'
  ): Promise<{ filePath: string } | null> => ipcRenderer.invoke('export:note', noteId, format),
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
  ackSyncFlush: (requestId: string): void => ipcRenderer.send('sync:flush-ack', requestId),

  // Reminders, Daily Journal & Desktop Floating Widget
  listReminders: (options?: { includeDone?: boolean }): Promise<ReminderItem[]> =>
    ipcRenderer.invoke('reminders:list', options),
  getReminderCounts: (): Promise<Pick<DailySummary, 'pendingCount' | 'dueCount' | 'completedTodayCount'>> =>
    ipcRenderer.invoke('reminders:get-counts'),
  createReminder: (input: ReminderCreateInput, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:create', input, vaultPath),
  updateReminder: (id: string, patch: ReminderUpdatePatch, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:update', id, patch, vaultPath),
  toggleReminderDone: (id: string, done?: boolean, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:toggle-done', id, done, vaultPath),
  snoozeReminder: (id: string, minutes: number, vaultPath?: string): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:snooze', id, minutes, vaultPath),
  deleteReminder: (id: string, vaultPath?: string): Promise<boolean> => ipcRenderer.invoke('reminders:delete', id, vaultPath),
  restoreReminder: (id: string, vaultPath?: string): Promise<boolean> =>
    ipcRenderer.invoke('reminders:restore', id, vaultPath),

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

  getWidgetData: (): Promise<WidgetData> => ipcRenderer.invoke('widget:get-data'),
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

  // Notification Preferences, Floating Alert Banner & Main-Process Focus Timer
  getNotificationPrefs: (): Promise<NotificationPreferences> =>
    ipcRenderer.invoke('notifications:get-prefs'),
  updateNotificationPrefs: (
    patch: Partial<NotificationPreferences>
  ): Promise<NotificationPreferences> => ipcRenderer.invoke('notifications:set-prefs', patch),
  testNotification: (): Promise<boolean> => ipcRenderer.invoke('notifications:test'),
  openOsNotificationSettings: (): Promise<boolean> =>
    ipcRenderer.invoke('notifications:open-os-settings'),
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

  // Universal OpenAI-Compatible AI Assistant
  getAiConfig: (): Promise<AiConfig> => ipcRenderer.invoke('ai:get-config'),
  updateAiConfig: (patch: AiConfigUpdate): Promise<AiConfig> =>
    ipcRenderer.invoke('ai:update-config', patch),
  fetchAiModels: (params?: {
    baseUrl?: string
    apiKey?: string
    clearApiKey?: boolean
  }): Promise<AiFetchModelsResult> => ipcRenderer.invoke('ai:fetch-models', params),
  testAiConnection: (params?: {
    baseUrl?: string
    apiKey?: string
    model?: string
    clearApiKey?: boolean
  }): Promise<{ ok: boolean; message: string; latencyMs: number }> =>
    ipcRenderer.invoke('ai:test-connection', params),
  streamAiChat: (params: {
    requestId: string
    messages: AiChatMessage[]
    temperature?: number
  }): Promise<{ started: boolean }> => ipcRenderer.invoke('ai:stream-chat', params),
  abortAiChat: (requestId: string): Promise<boolean> => ipcRenderer.invoke('ai:abort', requestId),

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

  // Local Plugin System
  listPlugins: (): Promise<InstalledPluginRecord[]> => ipcRenderer.invoke('plugins:list'),
  movePlugin: (move: PluginMove): Promise<InstalledPluginRecord[]> => ipcRenderer.invoke('plugins:move', move),
  setPluginState: (
    id: string,
    patch: { enabled?: boolean; pinned?: boolean }
  ): Promise<InstalledPluginRecord[]> => ipcRenderer.invoke('plugins:set-state', id, patch),
  installPluginDialog: (): Promise<{
    installed: InstalledPluginRecord
    plugins: InstalledPluginRecord[]
  } | null> => ipcRenderer.invoke('plugins:install-dialog'),
  installPluginManifest: (
    manifest: PluginManifest
  ): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:install-manifest', manifest),
  installPluginFromUrl: (
    url: string
  ): Promise<{ installed: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> =>
    ipcRenderer.invoke('plugins:install-url', url),
  uninstallPlugin: (id: string): Promise<InstalledPluginRecord[]> =>
    ipcRenderer.invoke('plugins:uninstall', id),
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
  ): Promise<{ ok: true; output: string; info?: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke('plugins:run-script', scriptCode, input, timeoutMs, runKey),
  cancelScriptPlugin: (runKey?: string): Promise<boolean> =>
    ipcRenderer.invoke('plugins:cancel-script', runKey),
  readJsonWorkbenchDraft: (): Promise<string | null> => ipcRenderer.invoke('plugins:read-json-draft'),
  writeJsonWorkbenchDraft: (contents: string | null): Promise<void> =>
    ipcRenderer.invoke('plugins:write-json-draft', contents),
  openPluginWindow: (
    pluginId: string,
    options?: { toggleIfOpen?: boolean; initialText?: string | null }
  ): Promise<boolean> => ipcRenderer.invoke('plugin-window:open', pluginId, options),
  getPluginUsage: (): Promise<PluginUsageSnapshot> => ipcRenderer.invoke('plugins:get-usage'),
  recordWorkspacePluginOpen: (pluginId: string): void =>
    ipcRenderer.send('plugins:record-workspace-open', pluginId),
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
    plugins: InstalledPluginRecord[]
    noteAvailability: PluginNoteAvailability
    isMac: boolean
    visible: boolean
    maximized: boolean
    pinned: boolean
    revealRevision: number
  } | null> => ipcRenderer.invoke('plugin-window:get-init-state'),
  consumePluginWindowEditPayload: (): Promise<{
    pinId?: string
    dataUrl: string
    width: number
    height: number
  } | null> => ipcRenderer.invoke('plugin-window:consume-edit-payload'),
  notifyWidgetReady: (): void => ipcRenderer.send('widget:ready'),
  notifyAlertReady: (): void => ipcRenderer.send('alert:ready'),
  notifyPinReady: (pinId: string): void => ipcRenderer.send('pin:ready', pinId),
  updatePluginWindowActive: (
    pluginId: string
  ): Promise<{ ok: boolean; redirected?: boolean }> =>
    ipcRenderer.invoke('plugin-window:update-active', pluginId),
  insertPluginOutputToMain: (markdown: string): Promise<PluginNoteInsertResult> =>
    ipcRenderer.invoke('plugin-window:insert-to-main', markdown),
  setPluginNoteTarget: (vaultPath: string | null, noteId: string | null): void =>
    ipcRenderer.send('plugin-window:note-target', vaultPath, noteId),
  ackPluginNoteInsert: (requestId: string, inserted: boolean): void =>
    ipcRenderer.send('plugin-window:insert-ack', requestId, inserted),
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
  onPluginWindowSwitch: (callback: (pluginId: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, pluginId: string) => callback(pluginId)
    ipcRenderer.on('plugin-window:switch', handler)
    return () => ipcRenderer.removeListener('plugin-window:switch', handler)
  },
  onPluginWindowInitialText: (callback: (text: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, text: string) => callback(text)
    ipcRenderer.on('plugin-window:initial-text', handler)
    return () => ipcRenderer.removeListener('plugin-window:initial-text', handler)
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
  updateScreenshotConfig: (patch: {
    capturePinShortcut?: string
    clipboardPinShortcut?: string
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
  pinClipboardImage: (): Promise<ScreenshotCaptureResult & { pinId?: string }> =>
    ipcRenderer.invoke('screenshot:pin-clipboard'),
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
  savePinAsPng: (id: string): Promise<{ filePath: string } | null> =>
    ipcRenderer.invoke('pin:save', id),
  insertPinToActiveNote: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('pin:insert-to-note', id),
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
  onMemoryTrim: (callback: (mode: MemoryReleaseMode) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, mode: MemoryReleaseMode) => callback(mode)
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
  }
}

export type MarkVaultApi = typeof api

contextBridge.exposeInMainWorld('api', api)
