import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AiChatMessage,
  AiConfig,
  AiConfigUpdate,
  AiFetchModelsResult,
  AiStreamEvent,
  AppConfig,
  Attachment,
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
  HealthCheckReport,
  ImportProgress,
  ImportResult,
  InstalledPluginRecord,
  LocalBackupInfo,
  Note,
  NoteQueryFilter,
  NoteSummary,
  NoteTaskItem,
  NoteUpdatePatch,
  NoteVersion,
  NotificationPreferences,
  OrphanCleanupResult,
  PluginManifest,
  PluginRegistrySource,
  PublishTheme,
  RemoteRegistryFetchResult,
  ReminderCreateInput,
  ReminderItem,
  ReminderUpdatePatch,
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
  WidgetState
} from '../shared/types'

export const api = {
  // App & Vault
  getAppConfig: (): Promise<AppConfig> => ipcRenderer.invoke('app:get-config'),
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
  writeRichClipboard: (html: string, text: string): Promise<boolean> =>
    ipcRenderer.invoke('clipboard:write-rich', html, text),
  writeStyledClipboard: (
    html: string,
    text: string,
    theme: PublishTheme,
    title?: string
  ): Promise<boolean> => ipcRenderer.invoke('clipboard:write-styled', html, text, theme, title),
  listNoteVersions: (noteId: string): Promise<NoteVersion[]> =>
    ipcRenderer.invoke('notes:list-versions', noteId),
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
  importWordDialog: (targetFolderId: string | null): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:word-dialog', targetFolderId),
  importExcelDialog: (targetFolderId: string | null): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:excel-dialog', targetFolderId),
  importPdfDialog: (targetFolderId: string | null): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:pdf-dialog', targetFolderId),
  importHtmlRtfDialog: (targetFolderId: string | null): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:html-rtf-dialog', targetFolderId),
  importMdFilesDialog: (
    targetFolderId: string | null,
    localizeRemoteImages?: boolean
  ): Promise<ImportResult | null> =>
    ipcRenderer.invoke('import:md-files-dialog', targetFolderId, localizeRemoteImages),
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
  createReminder: (input: ReminderCreateInput): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:create', input),
  updateReminder: (id: string, patch: ReminderUpdatePatch): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:update', id, patch),
  toggleReminderDone: (id: string, done?: boolean): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:toggle-done', id, done),
  snoozeReminder: (id: string, minutes: number): Promise<ReminderItem> =>
    ipcRenderer.invoke('reminders:snooze', id, minutes),
  deleteReminder: (id: string): Promise<boolean> => ipcRenderer.invoke('reminders:delete', id),

  getDailySummary: (dateKey?: string): Promise<DailySummary | null> =>
    ipcRenderer.invoke('daily:summary', dateKey),
  openOrCreateDailyNote: (dateKey?: string): Promise<{ note: Note; created: boolean }> =>
    ipcRenderer.invoke('daily:open-or-create', dateKey),
  appendDailyMemo: (
    text: string,
    dateKey?: string
  ): Promise<{ note: Note; memo: DailyMemoEntry; createdNote: boolean }> =>
    ipcRenderer.invoke('daily:append-memo', text, dateKey),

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
  setTrayFocusBadge: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('widget:set-tray-badge', text),
  showMainWindow: (noteId?: string | null): Promise<boolean> =>
    ipcRenderer.invoke('widget:show-main', noteId),
  sendOsNotification: (title: string, body: string): Promise<boolean> =>
    ipcRenderer.invoke('widget:notify', title, body),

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
  }): Promise<FocusTimerState> => ipcRenderer.invoke('focus:update-config', patch),

  // Vault Insights, Cross-Note Task Aggregator & Custom Templates
  getVaultInsights: (days?: number): Promise<VaultInsights | null> =>
    ipcRenderer.invoke('insights:get', days),
  listNoteTasks: (options?: { includeDone?: boolean; limit?: number }): Promise<NoteTaskItem[]> =>
    ipcRenderer.invoke('tasks:list', options),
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
  openPluginsDir: (): Promise<boolean> => ipcRenderer.invoke('plugins:open-dir')
}

export type MarkVaultApi = typeof api

contextBridge.exposeInMainWorld('api', api)
