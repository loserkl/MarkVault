import type { ThemeMode } from './theme'

export interface Folder {
  id: string
  name: string
  parentId: string | null
  sortOrder: number
  isDeleted: boolean
  createdAt: number
  updatedAt: number
  updatedBy: string
  noteCount?: number
}

export interface Tag {
  id: string
  name: string
  color: string
  isDeleted: boolean
  updatedAt: number
  noteCount?: number
}

export type NoteKind = 'standard' | 'secret'

export interface NoteSummary {
  id: string
  folderId: string | null
  title: string
  summary: string
  wordCount: number
  isPinned: boolean
  isFavorite: boolean
  isLocked: boolean
  noteKind?: NoteKind
  sortOrder?: number | null
  isConflictCopy: boolean
  conflictSourceId: string | null
  isDeleted: boolean
  deletedAt: number | null
  createdAt: number
  updatedAt: number
  updatedBy: string
  tags: Tag[]
}

export interface Note extends NoteSummary {
  contentMd: string
  contentHash: string
  revision: number
  lockedContentRedacted?: boolean
}

export interface Attachment {
  id: string
  relPath: string // Always POSIX relative path e.g. assets/2026/12/<sha256>.png
  originalName: string
  sha256: string
  mimeType: string
  sizeBytes: number
  isDeleted: boolean
  createdAt: number
  updatedAt: number
}

export type SyncLogStatus = 'success' | 'merged' | 'conflict_copies' | 'error' | 'noop'

export interface SyncLog {
  id: number
  status: SyncLogStatus
  commitHash: string | null
  changedNotes: number
  conflictCount: number
  message: string
  durationMs: number
  syncedAt: number
}

export type GitAuthType = 'https_token' | 'ssh' | 'none'

export interface GitConfig {
  remoteUrl: string
  branch: string
  authType: GitAuthType
  username: string
  hasToken: boolean
  autoSyncEnabled: boolean
  syncIntervalMinutes: number
  debounceSeconds: number
  syncOnQuit: boolean
  mirrorExportsMd: boolean
  gitBinaryPath: string
}

export interface GitConfigUpdate extends Partial<Omit<GitConfig, 'hasToken'>> {
  token?: string
  clearToken?: boolean
}

export type SyncState =
  | 'unconfigured'
  | 'idle'
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'backoff'
  | 'blocked'
  | 'paused'
  | 'error'

export type SyncPhase =
  | 'preflight'
  | 'snapshot'
  | 'commit'
  | 'fetch'
  | 'integrate'
  | 'push'
  | 'finalize'

export type SyncErrorKind =
  | 'offline'
  | 'network'
  | 'auth'
  | 'not_found'
  | 'rejected'
  | 'lock'
  | 'integrity'
  | 'disk'
  | 'unknown'

export interface SyncStatus {
  state: SyncState
  phase?: SyncPhase
  lastSyncedAt: number | null
  lastAttemptAt: number | null
  nextSyncAt: number | null
  nextRetryAt: number | null
  retryAttempt: number
  ahead: number
  behind: number
  pendingChanges: boolean
  lastError: string | null
  errorKind?: SyncErrorKind
  conflictCount: number
  currentBranch: string
  message?: string
}

export interface NoteUpdatePatch {
  title?: string
  contentMd?: string
  folderId?: string | null
  isPinned?: boolean
  isFavorite?: boolean
  isLocked?: boolean
  noteKind?: NoteKind
}

export interface NoteLockStatus {
  hasPassword: boolean
  hint: string
  sessionUnlocked: boolean
  lockedNoteCount: number
}

export type PublishTheme = 'apple' | 'wechat' | 'editorial'

export type UpdateNoteResult =
  | { status: 'ok'; note: Note; updatedWikiLinkNoteIds?: string[] }
  | { status: 'conflict'; note: Note; conflictCopyId: string; conflictCopy: Note }

export type SyncFlushAckStatus = 'ok' | 'failed' | 'timeout'

export interface SyncFlushAckPayload {
  status: 'ok' | 'failed'
  pendingCount?: number
  error?: string
}

export interface RendererFlushResult {
  status: SyncFlushAckStatus
  pendingCount?: number
  error?: string
}

export interface RecoveryDraftEntry {
  noteId: string
  vaultPath?: string
  title: string
  contentMd: string
  baseRevision: number
  editSeq: number
  savedAt: number
}

export interface ConflictPair {
  copy: Note
  original: Note | null
}

export type ConflictResolution = 'keep_original' | 'use_copy' | 'keep_both'

export interface NoteHeadingItem {
  level: number
  text: string
  slug: string
  path: string
  line: number
}

export interface NoteHeadingsResponse {
  noteId: string
  title: string
  isLocked: boolean
  headings: NoteHeadingItem[]
}

export interface WikiLinkPreview extends NoteSummary {
  sectionQuery?: string
  sectionHeading?: string
  sectionPath?: string
  sectionSnippet?: string
  sectionFound?: boolean
}

export interface VaultReloadPayload {
  changedNoteIds: string[]
  mergedCount?: number
  conflictCount?: number
  localSource?: boolean
  foldersChanged?: boolean
  noteOrderChanged?: boolean
  tagsChanged?: boolean
  remindersChanged?: boolean
}

export interface VaultStats {
  vaultPath: string
  noteCount: number
  folderCount: number
  tagCount: number
  attachmentCount: number
  conflictCount: number
  trashCount: number
  snapshotDbBytes: number
  workingDbBytes: number
  assetsBytes: number
  gitBytes: number
  orphanAttachmentCount: number
  orphanAttachmentBytes: number
}

export type { ThemeMode } from './theme'

export interface AppBackgroundConfig {
  /** Custom background image protocol URL (`app-bg://custom/<fileName>`), or null for default theme surface. */
  imageUrl: string | null
  /** Wallpaper visibility strength (0.15 - 1.0). Higher values let more of the wallpaper show through. */
  opacity: number
  /** Wallpaper blur radius in pixels (0 - 20). */
  blur: number
}

export interface AppBackgroundUpdatePatch {
  opacity?: number
  blur?: number
}

export interface AppConfig {
  currentVaultPath: string | null
  recentVaults: string[]
  theme: ThemeMode
  deviceName: string
  platform: string
  background?: AppBackgroundConfig
}

export interface AutoLaunchSettings {
  openAtLogin: boolean
  openAsHidden: boolean
  supported: boolean
  isPortableWindows: boolean
  executablePath: string
}

export interface AutoLaunchUpdatePatch {
  openAtLogin?: boolean
  openAsHidden?: boolean
}

export interface NoteQueryFilter {
  pinnedOnly?: boolean
  prioritizePinned?: boolean
  limit?: number
  folderId?: string | null
  folderIds?: string[]
  tagId?: string | null
  tagIds?: string[]
  noteIds?: string[]
  favoritesOnly?: boolean
  lockedOnly?: boolean
  conflictsOnly?: boolean
  trashOnly?: boolean
  search?: string
  sortBy?: 'updated_at' | 'created_at' | 'title' | 'manual'
  sortDir?: 'asc' | 'desc'
}

export interface SearchResult {
  note: NoteSummary
  snippet: string
}

export interface ImportResult {
  importedNotes: NoteSummary[]
  importedFolders: number
  extractedImages: number
  skippedDuplicates: number
  warnings: string[]
}

export type ClipboardFileImportResult =
  | { status: 'imported'; result: ImportResult; fileCount: number }
  | { status: 'no-files' }
  | { status: 'unsupported'; fileNames: string[] }

export type ImportProgressPhase = 'preparing' | 'extracting' | 'importing' | 'done' | 'error'

export interface ImportProgress {
  jobId: string
  phase: ImportProgressPhase
  label: string
  currentItem?: string
  percent: number | null
  completed: number
  total: number
  importedNotes: number
  importedFolders: number
  extractedImages: number
  skippedDuplicates?: number
  warningsCount: number
  warnings?: string[]
  errorMessage?: string
}

export interface CloneVaultParams {
  remoteUrl: string
  branch: string
  authType: GitAuthType
  username?: string
  token?: string
  targetDir: string
  gitBinaryPath?: string
}

export interface MergeReport {
  insertedNotes: number
  updatedNotes: number
  conflictCopiesCreated: number
  mergedFolders: number
  mergedTags: number
  mergedAttachments: number
  conflictNoteTitles: string[]
}

export interface SyncResult {
  ok: boolean
  status: SyncLogStatus
  message: string
  commitHash?: string
  mergeReport?: MergeReport
}

export interface OrphanCleanupResult {
  removedFiles: number
  freedBytes: number
}

export interface NoteVersion {
  id: number
  noteId: string
  title: string
  contentMd: string
  wordCount: number
  reason: string
  createdAt: number
}

export interface LocalBackupInfo {
  fileName: string
  fullPath: string
  sizeBytes: number
  createdAt: number
}

export interface HealthCheckReport {
  ok: boolean
  checkedAt: number
  workingDbOk: boolean
  workingDbDetail: string
  snapshotDbOk: boolean
  snapshotDbDetail: string
  searchDbOk: boolean
  searchDbDetail: string
  historyDbOk?: boolean
  historyDbDetail?: string
  missingAssetPaths: string[]
  backupCount: number
}

export type ReminderMode = 'todo' | 'scheduled' | 'interval'
export type ReminderRepeatRule = 'none' | 'daily' | 'weekdays' | 'weekly'
export type IntervalDaysRule = 'daily' | 'weekdays'

export interface IntervalScheduleConfig {
  intervalMinutes: number
  daysRule: IntervalDaysRule
  windowStartMin: number | null
  windowEndMin: number | null
  anchorAt: number
}

export interface ReminderListOptions {
  includeDone?: boolean
  scheduledOnly?: boolean
  /** When combined with `dueBefore`, also keeps unscheduled plain todos (`remindAt === null`). */
  includeUnscheduled?: boolean
  dueBefore?: number
  excludePaused?: boolean
  limit?: number
}

export interface ReminderItem {
  id: string
  title: string
  detail: string
  noteId: string | null
  mode: ReminderMode
  remindAt: number | null
  repeatRule: ReminderRepeatRule
  intervalMinutes: number | null
  intervalDays: IntervalDaysRule
  windowStartMin: number | null
  windowEndMin: number | null
  anchorAt: number | null
  isPaused: boolean
  snoozeUntil: number | null
  snoozeForOccurrence: number | null
  scheduleVersion: number
  lastFiredOccurrence: number | null
  priority: 0 | 1
  sortOrder: number | null
  isDone: boolean
  doneAt: number | null
  notifiedAt: number | null
  createdAt: number
  updatedAt: number
  updatedBy: string
}

export interface ReminderCreateInput {
  title: string
  detail?: string
  noteId?: string | null
  mode?: ReminderMode
  remindAt?: number | null
  repeatRule?: ReminderRepeatRule
  intervalMinutes?: number | null
  intervalDays?: IntervalDaysRule
  windowStartMin?: number | null
  windowEndMin?: number | null
  anchorAt?: number | null
  priority?: 0 | 1
}

export interface ReminderUpdatePatch {
  title?: string
  detail?: string
  noteId?: string | null
  mode?: ReminderMode
  remindAt?: number | null
  repeatRule?: ReminderRepeatRule
  intervalMinutes?: number | null
  intervalDays?: IntervalDaysRule
  windowStartMin?: number | null
  windowEndMin?: number | null
  anchorAt?: number | null
  isPaused?: boolean
  priority?: 0 | 1
  isDone?: boolean
}

export interface ReminderActionContext {
  vaultPath?: string
  scheduleVersion?: number
  occurrenceAt?: number
}

export interface ReminderSnoozeResult {
  item: ReminderItem
  mergedIntoNext: boolean
  effectiveAt: number | null
  message: string
}

export interface DailyMemoEntry {
  time: string
  text: string
}

export interface DailySummary {
  dateKey: string
  title: string
  noteId: string | null
  /** Source of the displayed memo indices. Omitted for hidden or absent entries. */
  memoSource?: Pick<Note, 'id' | 'contentHash'>
  memos: DailyMemoEntry[]
  pendingCount: number
  dueCount: number
  completedTodayCount: number
}

export type WidgetNoteTaskScope = 'off' | 'today' | 'all'

export interface WidgetDataOptions {
  noteTaskScope?: WidgetNoteTaskScope
  excludeNoteIds?: string[]
}

export interface WidgetData {
  vaultPath: string | null
  reminders: ReminderItem[]
  noteTasks: NoteTaskItem[]
  summary: DailySummary | null
}

export interface WidgetState {
  open: boolean
  alwaysOnTop: boolean
  compact: boolean
  anchoredToTray: boolean
  shortcut: string
  shortcutOk?: boolean
  autoHide: boolean
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface NotificationPreferences {
  systemNotification: boolean
  floatingPopup: boolean
  soundEnabled: boolean
  /** Floating alert auto-close duration in seconds (default 5; 0 = manual close only). */
  floatingAutoCloseSeconds?: number
  defaultIntervalMinutes?: number
  defaultIntervalDays?: IntervalDaysRule
  defaultIntervalWindowStart?: number | null
  defaultIntervalWindowEnd?: number | null
  defaultSnoozeMinutes?: number
}

export interface FloatingAlertPayload {
  id: string
  kind: 'reminder' | 'focus' | 'test' | 'system'
  title: string
  body: string
  timeLabel?: string
  reminderId?: string | null
  noteId?: string | null
  reminderMode?: ReminderMode
  occurrenceAt?: number | null
  scheduleVersion?: number
  vaultPath?: string | null
  defaultSnoozeMinutes?: number
  nextRemindAt?: number | null
  /** Auto-close duration in seconds (0 = manual close only). */
  autoCloseSeconds?: number
}

export type FocusTimerKind = 'focus' | 'break'

export interface FocusTimerState {
  kind: FocusTimerKind
  running: boolean
  presetMinutes: number
  remainingSeconds: number
  endAt: number | null
  label: string
  logToDaily: boolean
}

export interface HeatmapDayNoteRef {
  id: string
  title: string
  wordCount: number
}

export interface HeatmapDay {
  dateKey: string
  count: number
  words: number
  notes: HeatmapDayNoteRef[]
}

export interface VaultInsights {
  totalNotes: number
  totalWords: number
  activeDays: number
  currentStreak: number
  longestStreak: number
  wordsThisWeek: number
  notesThisWeek: number
  uncategorizedCount: number
  heatmap: HeatmapDay[]
  topTags: Array<{ id: string; name: string; count: number }>
}

export interface NoteTaskItem {
  noteId: string
  noteTitle: string
  folderId: string | null
  lineIndex: number
  text: string
  checked: boolean
  updatedAt: number
}

export type AiProviderPreset =
  | 'deepseek'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'qwen'
  | 'zhipu'
  | 'moonshot'
  | 'siliconflow'
  | 'openrouter'
  | 'doubao'
  | 'xai'
  | 'groq'
  | 'ollama'
  | 'lmstudio'
  | 'custom'

export type AiModelTier = 'main' | 'fast' | 'reasoning' | 'vision' | 'embedding' | 'image'

export type AiReasoningEffort = 'auto' | 'low' | 'medium' | 'high'

export interface AiModelRef {
  profileId: string
  model: string
}

export interface AiRoutingConfig {
  main?: AiModelRef
  fast?: AiModelRef
  reasoning?: AiModelRef
  vision?: AiModelRef
  embedding?: AiModelRef
  image?: AiModelRef
}

export type AiImageAspectRatio = '1:1' | '16:9' | '9:16' | '4:3' | '3:4'

export type AiImageStylePreset =
  | 'auto'
  | 'illustration'
  | 'infographic'
  | 'photo'
  | '3d'
  | 'watercolor'
  | 'cyber'

export interface AiImageGenerationParams {
  prompt: string
  aspectRatio?: AiImageAspectRatio
  style?: AiImageStylePreset
  quality?: 'standard' | 'hd'
  count?: number
  profileId?: string
  model?: string
  surface?: string
}

export interface AiGeneratedImageItem {
  /** Vault-relative path (e.g. `assets/2026/12/xxx.png`) when persisted in active vault */
  relPath?: string
  /** Fallback display URL (`data:image/...` or `https://...`) when vault is unavailable */
  url: string
  mime: string
  revisedPrompt?: string
  alt: string
}

export interface AiImageGenerationResult {
  ok: boolean
  images: AiGeneratedImageItem[]
  markdown: string
  revisedPrompt?: string
  model?: string
  elapsedMs: number
  error?: string
}

export interface AiLocalizeImageResult {
  ok: boolean
  relPath?: string
  dataUrl?: string
  mime?: string
  error?: string
}

export interface AiModelPricing {
  inputPerMillion: number
  outputPerMillion: number
}

export interface AiFeatureFlags {
  inlineGhost: boolean
  inlineGhostDailyCap: number
  autoTitleTags: boolean
  semanticIndex: boolean
  agentTools: boolean
  localOnly: boolean
  redactSensitive: boolean
  allowLocalOffline: boolean
  monthlyBudgetUsd?: number
  modelPricing?: Record<string, AiModelPricing>
}

export interface AiCustomPromptConfig {
  id: string
  label: string
  instruction: string
}

export interface AiProfile {
  id: string
  name: string
  provider: AiProviderPreset
  baseUrl: string
  model: string
  savedModels?: string[]
  hasApiKey: boolean
  temperature: number
  systemPrompt: string
  maxOutputTokens?: number
  contextWindow?: number
  connectTimeoutMs?: number
  idleTimeoutMs?: number
}

export interface AiProfileInput {
  id?: string
  name?: string
  provider?: AiProviderPreset
  baseUrl?: string
  model?: string
  savedModels?: string[]
  apiKey?: string
  clearApiKey?: boolean
  temperature?: number
  systemPrompt?: string
  maxOutputTokens?: number
  contextWindow?: number
  connectTimeoutMs?: number
  idleTimeoutMs?: number
  activate?: boolean
}

export interface AiConfig {
  provider: AiProviderPreset
  baseUrl: string
  model: string
  hasApiKey: boolean
  temperature: number
  systemPrompt: string
  activeProfileId?: string
  profiles?: AiProfile[]
  routing?: AiRoutingConfig
  features?: AiFeatureFlags
  customPrompts?: AiCustomPromptConfig[]
}

export interface AiConfigUpdate {
  provider?: AiProviderPreset
  baseUrl?: string
  model?: string
  savedModels?: string[]
  apiKey?: string
  clearApiKey?: boolean
  temperature?: number
  systemPrompt?: string
  maxOutputTokens?: number
  contextWindow?: number
  connectTimeoutMs?: number
  idleTimeoutMs?: number
  profileId?: string
  name?: string
  routing?: AiRoutingConfig
  features?: Partial<AiFeatureFlags>
  customPrompts?: AiCustomPromptConfig[]
}

export type AiContentPart =
  | { type: 'text'; text: string }
  | {
      type: 'image'
      mime: string
      dataBase64: string
      width?: number
      height?: number
      sizeBytes?: number
    }

export interface AiToolCall {
  id: string
  name: string
  argumentsJson: string
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | AiContentPart[]
  toolCallId?: string
  toolName?: string
  toolCalls?: AiToolCall[]
}

export interface AiCitationItem {
  index: number
  noteId: string
  noteTitle: string
  headingPath: string
  snippet: string
  score: number
  source: 'hybrid' | 'vector' | 'fts' | 'manual'
}

export interface AiRetrieveResult {
  query: string
  mode: 'hybrid' | 'fts'
  items: AiCitationItem[]
  materialText: string
  truncatedNote?: string
}

export interface AiUsageEntry {
  ts: number
  capability: string
  surface: string
  profileId: string
  model: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  elapsedMs: number
  ok: boolean
}

export interface AiUsageSummary {
  days: number
  totalRequests: number
  failedRequests: number
  totalPromptTokens: number
  totalCompletionTokens: number
  totalTokens: number
  estimatedCostUsd: number
  monthToDateCostUsd: number
  byModel: Array<{
    model: string
    requests: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    estimatedCostUsd: number
  }>
  byCapability: Array<{
    capability: string
    requests: number
    totalTokens: number
  }>
  byDay?: Array<{
    date: string
    requests: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    estimatedCostUsd: number
  }>
  bySurface?: Array<{
    surface: string
    requests: number
    totalTokens: number
    estimatedCostUsd: number
  }>
  avgElapsedMs?: number
  recentEntries?: AiUsageEntry[]
}

export interface AiIndexStatus {
  enabled: boolean
  state: 'idle' | 'indexing' | 'paused' | 'error'
  totalNotes: number
  indexedNotes: number
  totalChunks: number
  vectorCount: number
  embeddingModel: string
  dbSizeBytes: number
  lastUpdatedAt: number | null
  error?: string
}

export interface AiToolTraceItem {
  id: string
  name: string
  summary: string
  kind: 'read' | 'write'
  resultCount?: number
}

export type AiPendingActionKind =
  | 'create_note'
  | 'append_to_note'
  | 'update_note'
  | 'add_tags'
  | 'create_reminder'
  | 'create_plugin'

export interface AiPendingActionItem {
  id: string
  kind: AiPendingActionKind
  title: string
  detail: string
  payload: Record<string, unknown>
}

export interface AiActionPlan {
  planId: string
  summary: string
  items: AiPendingActionItem[]
  status: 'pending' | 'executed' | 'undone' | 'dismissed'
  undoTokens?: Array<{ kind: AiPendingActionKind; id: string; prevContent?: string; prevTags?: string[] }>
}

export interface AiModelOption {
  id: string
  ownedBy?: string
}

export interface AiFetchModelsResult {
  ok: boolean
  models: AiModelOption[]
  resolvedBaseUrl?: string
  message: string
  latencyMs: number
}

export interface AiTokenUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export interface AiStreamEvent {
  requestId: string
  type: 'delta' | 'reasoning' | 'done' | 'error' | 'tool-trace' | 'action-plan'
  delta?: string
  reasoningDelta?: string
  fullText?: string
  fullReasoning?: string
  usage?: AiTokenUsage
  elapsedMs?: number
  error?: string
  toolTrace?: AiToolTraceItem
  actionPlan?: AiActionPlan
}

export interface AiUsedMaterialSnapshot {
  sourceLabel: string
  scopeLabel: string
  charCount: number
  endpointLabel: string
  excerpt: string
  historyCount: number
  truncatedNote?: string
}

export interface AiStoredMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  error?: boolean
  promptLabel?: string
  rawPrompt?: string
  taskKind?: string
  model?: string
  elapsedMs?: number
  thinkingMs?: number
  usage?: AiTokenUsage
  selectionText?: string
  usedMaterial?: AiUsedMaterialSnapshot
  applied?: boolean
  sourceNoteId?: string | null
  createdAt: number
}

export interface AiConversationRecord {
  id: string
  title: string
  noteId: string | null
  noteTitle: string | null
  pinned: boolean
  model?: string
  profileId?: string
  createdAt: number
  updatedAt: number
  messages: AiStoredMessage[]
}

export interface AiConversationSummary {
  id: string
  title: string
  noteId: string | null
  noteTitle: string | null
  pinned: boolean
  model?: string
  messageCount: number
  preview: string
  createdAt: number
  updatedAt: number
}

// ==================== Local Plugin System ====================

export type PluginIconName =
  | 'braces'
  | 'database'
  | 'code'
  | 'wand'
  | 'hash'
  | 'clock'
  | 'table'
  | 'terminal'
  | 'file-text'
  | 'sparkles'
  | 'camera'
  | 'folder-search'
  | 'wifi'
  | 'ruler'
  | 'inbox'
  | 'layout-grid'
  | 'coffee'
  | 'sticky-note'
  | 'wallet'
  | 'hourglass'
  | 'package'
  | 'quote'
  | 'image-plus'
  | 'hard-drive'

export type PluginCategory = 'developer' | 'data' | 'text' | 'format'

export type PluginRepeatShortcutBehavior = 'close' | 'minimize'

export type PluginBatchAction =
  | { type: 'pin' }
  | { type: 'unpin' }
  | { type: 'enable' }
  | { type: 'disable' }
  | { type: 'uninstall' }
  | { type: 'set-repeat-behavior'; behavior: PluginRepeatShortcutBehavior }
  | { type: 'add-category'; categoryId: string }
  | { type: 'remove-category'; categoryId: string }

export interface PluginBatchActionResult {
  plugins: InstalledPluginRecord[]
  affected: number
  skipped: number
  uninstalledIds?: string[]
}

export interface PluginCustomCategory {
  id: string
  name: string
  createdAt: number
}

export type PluginTransformStep =
  | { op: 'trimLines' }
  | { op: 'filterEmptyLines' }
  | { op: 'dedupeLines'; caseInsensitive?: boolean }
  | { op: 'sortLines'; direction?: 'asc' | 'desc'; numeric?: boolean }
  | { op: 'splitToLines'; delimiter: string; regex?: boolean }
  | { op: 'extractColumn'; columnIndex: number; delimiter?: string }
  | { op: 'regexReplace'; pattern: string; flags?: string; replacement: string }
  | { op: 'sqlEscapeQuotes'; style?: 'double' | 'backslash' }
  | { op: 'wrapEachLine'; prefix?: string; suffix?: string }
  | {
      op: 'joinLines'
      separator: string
      chunkSize?: number
      chunkSeparator?: string
      chunkPrefix?: string
      chunkSuffix?: string
    }
  | { op: 'wrapAll'; prefix?: string; suffix?: string }
  | { op: 'changeCase'; mode: 'upper' | 'lower' | 'camel' | 'snake' }
  | { op: 'jsonFormat'; indent?: number }
  | { op: 'jsonMinify' }
  | { op: 'urlEncode' }
  | { op: 'urlDecode' }
  | { op: 'base64Encode' }
  | { op: 'base64Decode' }

export type PluginKind = 'builtin-ui' | 'transform' | 'script' | 'web-tool' | 'ai-tool'
export type PluginCompatibility = 'markvault' | 'boop-js' | 'web-app'

export type AiPluginFieldType = 'text' | 'textarea' | 'select' | 'toggle'

export interface AiPluginFieldSpec {
  id: string
  label: string
  type: AiPluginFieldType
  placeholder?: string
  defaultValue?: string
  options?: string[]
  required?: boolean
}

export interface AiPluginDefinition {
  systemPrompt: string
  promptTemplate: string
  fields?: AiPluginFieldSpec[]
  tier?: AiModelTier
  outputFormat?: 'markdown' | 'text' | 'json' | 'code' | 'mermaid'
  inputLabel?: string
  inputPlaceholder?: string
  requiresInput?: boolean
  temperature?: number
  quickFollowUps?: string[]
}

export interface PluginManifest {
  id: string
  name: string
  shortName?: string
  version: string
  author: string
  description: string
  icon: PluginIconName
  category: PluginCategory
  kind: PluginKind
  compatibility?: PluginCompatibility
  shortcut?: string
  sampleInput?: string
  outputLanguage?: string
  steps?: PluginTransformStep[]
  /** Sandboxed JS/Boop transform code for kind === 'script' (runs in zero-privilege Worker) */
  scriptCode?: string
  /** HTTP/HTTPS URL or local HTML file URL (file://...) for kind === 'web-tool'. */
  webUrl?: string
  /** Structured AI prompt + form fields definition for kind === 'ai-tool' */
  aiConfig?: AiPluginDefinition
  /** Marks a local HTML web-tool generated inside MarkVault's AI Extension Studio */
  aiAppGenerated?: boolean
  /** Marks a user-customized display name so official copy normalization never reverts it */
  customNamed?: boolean
  /** Original remote URL when installed from online source */
  sourceUrl?: string
  /** Transient embedded HTML source used during .mvext.json bundle export or remote catalog distribution */
  bundledHtmlSource?: string
}

export interface MarkVaultExtensionBundle {
  format: 'markvault-extension'
  schemaVersion: 1
  exportedAt: number
  manifest: PluginManifest
  htmlSource?: string
}

export interface AiExtensionSnapshot {
  id: string
  savedAt: number
  version: string
  summary: string
  manifest: PluginManifest
  htmlSource?: string
}

export interface PluginSdkNoteSnapshot {
  id: string
  title: string
  contentMd: string
  tags: string[]
}

export interface PluginSdkSearchHit {
  id: string
  title: string
  snippet: string
  updatedAt: number
}

export interface PluginSdkClipboardImageResult {
  ok: boolean
  dataUrl: string | null
  width?: number
  height?: number
  error?: string
}

export interface PluginSdkCaptureResult {
  ok: boolean
  canceled?: boolean
  dataUrl?: string
  width?: number
  height?: number
  error?: string
}

export interface PluginSdkOcrResult {
  ok: boolean
  text: string
  lines: Array<{ text: string }>
  lineCount: number
  engine?: string
  error?: string
}

export interface PluginSdkFolderPickResult {
  ok: boolean
  canceled?: boolean
  scopeId?: string
  folderName?: string
  error?: string
}

export interface PluginSdkFolderSearchMatch {
  relativePath: string
  name: string
  size: number
  ext: string
  modifiedAt: number
  line?: number
  snippet?: string
}

export interface PluginSdkFolderSearchResult {
  ok: boolean
  folderName?: string
  items: PluginSdkFolderSearchMatch[]
  truncated: boolean
  scannedFiles: number
  error?: string
}

export interface PluginSdkFolderReadResult {
  ok: boolean
  relativePath?: string
  content?: string
  truncated?: boolean
  size?: number
  error?: string
}

export type LocalHtmlTargetResolution =
  | {
      ok: true
      filePath: string
      fileUrl: string
      displayPath: string
      suggestedName: string
    }
  | {
      ok: false
      error: string
    }

export interface PluginRegistrySource {
  id: string
  name: string
  url: string
  addedAt: number
}

export interface RemoteRegistryFetchResult {
  sourceUrl: string
  registryName?: string
  plugins: PluginManifest[]
  fetchedAt: number
}

export interface OfficialPluginUpdateNotice {
  version: string
  locallyModified: boolean
}

export interface InstalledPluginRecord {
  manifest: PluginManifest
  builtin: boolean
  enabled: boolean
  pinned: boolean
  installedAt: number
  officialUpdate?: OfficialPluginUpdateNotice
  repeatShortcutBehavior?: PluginRepeatShortcutBehavior
  customCategories?: string[]
}

export interface PluginMove {
  id: string
  targetId: string
  position: 'before' | 'after'
}

export interface PluginUsageSnapshot {
  openCounts: Record<string, number>
  frequentPluginIds: string[]
}

// ==================== Screenshot & Screen Pin Plugin ====================

export interface ScreenshotCaptureResult {
  error?: string
  id?: string
  dataUrl?: string
  width?: number
  height?: number
  scaleFactor?: number
  createdAt?: number
}

export interface PinnedScreenshotSummary {
  id: string
  width: number
  height: number
  zoom: number
  opacity: number
  rotation: 0 | 90 | 180 | 270
  collapsed: boolean
  clickThrough: boolean
  visible: boolean
  createdAt: number
  thumbnailDataUrl: string
}

export interface PinnedScreenshotDetail extends PinnedScreenshotSummary {
  dataUrl: string
}

export interface PinnedScreenshotUpdate extends PinnedScreenshotSummary {
  dataUrl?: string
}

export interface ScreenshotHistoryItem {
  id: string
  dataUrl: string
  thumbnailDataUrl?: string
  width: number
  height: number
  createdAt: number
}

export interface ScreenshotConfig {
  capturePinShortcut: string
  capturePinShortcutOk: boolean
  hideMainWindow: boolean
  keepInTrayOnClose: boolean
}

export interface ScreenshotState {
  pins: PinnedScreenshotSummary[]
  history: ScreenshotHistoryItem[]
  config: ScreenshotConfig
}

export type CaptureAction = 'beautify' | 'copy' | 'pin' | 'save' | 'insert' | 'workbench' | 'ocr'

export interface CaptureDetectedWindow {
  ownerName: string
  title: string
  x: number
  y: number
  width: number
  height: number
}

export interface CaptureOverlaySession {
  id: string
  /** Zero-copy local protocol URL (capture-frame://frame/<id>) avoiding multi-MB IPC cloning */
  imageUrl?: string
  imageMime?: string
  displayBounds: { x: number; y: number; width: number; height: number }
  windowBounds: { x: number; y: number; width: number; height: number }
  pixelWidth: number
  pixelHeight: number
  scaleFactor: number
  hasActiveVault: boolean
  windows: CaptureDetectedWindow[]
}

export interface CaptureCompleteInput {
  sessionId: string
  action: CaptureAction
  dataUrl: string
  rect: { x: number; y: number; width: number; height: number }
}

export interface CaptureCompleteResult {
  ok: boolean
  action: CaptureAction
  pinId?: string
  filePath?: string
  error?: string
}

export type AppMemoryLevel = 'healthy' | 'elevated' | 'high'
export type MemoryReleaseMode = 'gentle' | 'deep'
export type MemoryPolicy = 'eco' | 'balanced' | 'performance'
export type MemoryReleaseTarget = 'all' | 'caches' | 'renderer' | 'sqlite' | 'screenshots' | 'workers' | 'chromium'
export type OsMemoryPressure = 'normal' | 'low' | 'critical'

export interface AppMemoryProcessInfo {
  pid: number
  type: string
  role: string
  workingSetBytes: number
  privateBytes?: number
  cpuPercent?: number
}

export interface MemorySubsystemsStats {
  sqlite: {
    dbCount: number
    pageCacheBytes: number
    walBytes: number
  }
  workers: {
    syncWorkerAlive: boolean
    scriptWorkerAlive: boolean
  }
  auxWindows: {
    widgetAlive: boolean
    warmCaptureAlive: boolean
    alertAlive: boolean
    activePinCount: number
  }
  screenshots: {
    historyCount: number
    historyBytes: number
    historyDiskBytes?: number
    pinBytes: number
  }
  clipboard?: {
    itemCount: number
    imageCount: number
    inMemoryBytes: number
    diskBlobCount: number
    diskBlobBytes: number
  }
}

export interface RendererCacheBreakdownItem {
  id: string
  label: string
  entries: number
  approxBytes: number
}

export interface AppMemorySample {
  at: number
  totalBytes: number
  mainBytes: number
  rendererBytes: number
  gpuBytes: number
}

export interface AppMemoryStats {
  policy: MemoryPolicy
  totalWorkingSetBytes: number
  mainRssBytes: number
  mainHeapUsedBytes: number
  mainHeapTotalBytes: number
  mainExternalBytes: number
  mainArrayBuffersBytes: number
  rendererBytes: number
  gpuBytes: number
  otherBytes: number
  osTotalBytes: number
  osFreeBytes: number
  osPressure: OsMemoryPressure
  processCount: number
  windowCount: number
  screenshotHistoryCount: number
  screenshotHistoryBytes: number
  activePinCount: number
  level: AppMemoryLevel
  elevatedThresholdBytes: number
  highThresholdBytes: number
  autoTrimThresholdBytes: number
  lastTrimAt: number | null
  lastFreedBytes: number
  autoTrimCount: number
  processes: AppMemoryProcessInfo[]
  subsystems: MemorySubsystemsStats
  history: AppMemorySample[]
}

export interface MemoryTrimMeta {
  requestId?: string
  reason?: 'manual' | 'idle' | 'pressure' | 'resume' | 'sleep'
  windowVisible?: boolean
  clearBlinkCache?: boolean
  hiddenWindowsOnly?: boolean
}

export type MemoryTrimWindowReceiptStatus = 'ok' | 'closed' | 'timeout' | 'error'

export interface MemoryTrimAckPayload {
  requestId: string
  status: 'ok' | 'error'
  durationMs: number
  beforeEntries: number
  afterEntries: number
  beforeApproxBytes: number
  afterApproxBytes: number
  blinkCacheCleared: boolean
  error?: string
}

export interface MemoryTrimWindowReceipt {
  webContentsId: number
  windowRole: string
  windowVisible: boolean
  status: MemoryTrimWindowReceiptStatus
  durationMs: number
  beforeEntries: number
  afterEntries: number
  evictedEntries: number
  beforeApproxBytes: number
  afterApproxBytes: number
  evictedApproxBytes: number
  blinkCacheCleared: boolean
  error?: string
}

export interface WorkingSetObservation {
  phase: 'before' | 'after_1s' | 'after_5s'
  at: number
  totalWorkingSetBytes: number
  mainBytes: number
  rendererBytes: number
  gpuBytes: number
  windowCount: number
  /** Signed working-set change relative to `before` (negative = drop, positive = rise). Shared pages may be double-counted across processes. */
  deltaTotalBytes: number
}

export interface MemoryReleaseObservationRecord {
  requestId: string
  startedAt: number
  finishedAt: number
  durationMs: number
  mode: MemoryReleaseMode
  target: MemoryReleaseTarget
  reason: 'manual' | 'idle' | 'pressure' | 'resume' | 'sleep'
  actionsExecuted: string[]
  cacheEviction: {
    rendererEntriesEvicted: number
    rendererApproxBytesEvicted: number
    mainReloadableBytesEvicted: number
    folderSearchScopesEvicted: number
    receipts: MemoryTrimWindowReceipt[]
  }
  diskBlobs: {
    screenshotDiskBytes: number
    clipboardDiskBytes: number
    ocrDiskBytes: number
  }
  workingSet: {
    note: string
    before: WorkingSetObservation
    after1s: WorkingSetObservation | null
    after5s: WorkingSetObservation | null
  }
}

export interface PostTrimDbLatencySample {
  trimAt: number
  mode: MemoryReleaseMode
  reason: 'manual' | 'idle' | 'pressure' | 'resume' | 'sleep'
  nextSaveMs: number | null
  nextSearchMs: number | null
}

export interface MemoryReleaseResult {
  requestId?: string
  mode: MemoryReleaseMode
  target: MemoryReleaseTarget
  reason: 'manual' | 'idle' | 'pressure' | 'resume' | 'sleep'
  beforeBytes: number
  afterBytes: number
  freedBytes: number
  workingSetDeltaBytes?: number
  actions: string[]
  observation?: MemoryReleaseObservationRecord
  stats: AppMemoryStats
}

// ==================== Unified Global Shortcuts ====================

export type BuiltinGlobalShortcutId =
  | 'screenshotCapture'
  | 'toggleWidget'
  | 'quickSearch'
  | 'newNote'
  | 'openJsonTool'
  | 'openSqlTool'
  | 'openDevToolbox'
  | 'openClipboardHistory'

export type PluginGlobalShortcutId = `plugin:${string}`
export type GlobalShortcutId = BuiltinGlobalShortcutId | PluginGlobalShortcutId

export type GlobalShortcutPrefix =
  | 'Alt+Shift'
  | 'Control+Alt'
  | 'Control+Shift'
  | 'Command+Control'
  | 'Command+Shift'

export type GlobalShortcutEngine = 'event-tap' | 'electron'

export interface GlobalShortcutLastTrigger {
  id: GlobalShortcutId
  label: string
  engine: GlobalShortcutEngine
  at: number
}

export interface GlobalShortcutEntry {
  id: GlobalShortcutId
  label: string
  description: string
  accelerator: string
  defaultAccelerator: string
  enabled: boolean
  registered: boolean
  conflictWith?: string | null
  error?: string | null
}

export interface GlobalShortcutsState {
  items: GlobalShortcutEntry[]
  paused: boolean
  platform: NodeJS.Platform
  engine: GlobalShortcutEngine
  highPrioritySupported: boolean
  highPriorityEnabled: boolean
  accessibilityTrusted: boolean
  lastTriggered?: GlobalShortcutLastTrigger | null
}

export interface GlobalShortcutUpdatePatch {
  accelerator?: string
  enabled?: boolean
}
