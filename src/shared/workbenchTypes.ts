// 插件窗口与主进程共用请求结果及笔记插入结构。
export type WebToolPageState = {
  url?: string
  title?: string
  canGoBack?: boolean
  canGoForward?: boolean
  zoomFactor?: number
} & (
  | { status: 'loading' | 'ready' }
  | { status: 'error'; message: string }
)

export interface WebToolBookmarkItem {
  id: string
  title: string
  url: string
  createdAt: number
}

export interface WebToolClipResult {
  ok: boolean
  mode: 'selection' | 'article'
  title: string
  url: string
  markdown: string
  charCount: number
  hasSelection?: boolean
  truncated?: boolean
  error?: string
}

export type WebToolContextAction =
  | { action: 'insert-selection'; text: string; url: string; title: string }
  | { action: 'send-to-ai'; text: string; url: string; title: string }
  | { action: 'send-to-plugin'; targetPluginId: string; text: string; url: string; title: string }
  | { action: 'ocr-image'; dataUrl: string; srcUrl?: string }
  | { action: 'clip-page'; mode: 'selection' | 'article' }
  | { action: 'add-bookmark'; url: string; title: string }

export interface WebToolFindOptions {
  query: string
  matchCase?: boolean
  wholeWord?: boolean
  useRegex?: boolean
  multiTerm?: boolean
  /** Optional term index filter (0..4) when stepping or filtering in multi-term mode. */
  termFilter?: number | null
  /** Refresh highlights/counts without scrolling the page (used on dynamic DOM / route changes). */
  silent?: boolean
}

export interface WebToolFindTermStat {
  term: string
  termIndex: number
  count: number
}

export interface WebToolFindMatchItem {
  index: number
  termIndex: number
  matchedText: string
  beforeText: string
  afterText: string
  lineText: string
  heading?: string
  yRatio?: number
  isInputValue?: boolean
}

export interface WebToolFindResult {
  query: string
  total: number
  activeIndex: number
  engine: 'dom' | 'native'
  truncated?: boolean
  error?: string
  termStats: WebToolFindTermStat[]
  items: WebToolFindMatchItem[]
}

export type WebToolFindCommand =
  | { action: 'open'; initialQuery?: string }
  | { action: 'next' }
  | { action: 'prev' }
  | { action: 'page-changed' }
  | { action: 'results-updated'; result: WebToolFindResult }

export interface WebToolCredentialSummary {
  id: string
  pluginId: string
  origin: string
  label?: string
  username: string
  hasPassword: boolean
  autoFill: boolean
  updatedAt: number
}

export interface WebToolCredentialUpsertInput {
  id?: string
  pluginId: string
  origin: string
  label?: string
  username: string
  password?: string
  autoFill?: boolean
}

export interface WebToolCredentialPrompt {
  pluginId: string
  origin: string
  username: string
  isUpdate: boolean
}

// Wi-Fi passwords stay in the system viewer. Only current connection metadata crosses IPC.
export type WifiViewer = 'passwords' | 'keychain' | 'windows-settings' | 'windows-control' | 'unsupported'
export type WifiPage = 'viewer' | 'settings'
export type WifiConnection =
  | {
      status: 'connected'
      ssid: string | null
      security: 'open' | 'personal' | 'enterprise' | 'unknown'
      profileName?: string | null
      signal?: number | null
    }
  | { status: 'off' | 'disconnected' | 'unavailable' }
export interface CurrentWifiInfo {
  viewer: WifiViewer
  connection: WifiConnection
}
export type WifiPasswordResult =
  | { status: 'found'; password: string }
  | {
      status: 'missing' | 'unsupported' | 'error'
      reason?: 'not-found' | 'open-or-enterprise' | 'permission-denied' | 'service-stopped'
    }

export interface ApiWorkbenchRequest {
  method: string
  url: string
  headers: Array<[string, string]>
  body: string
}

export interface ApiWorkbenchResponse {
  status: number
  statusText: string
  headers: Array<[string, string]>
  body: string
  bytes: number
  elapsedMs: number
  truncated: boolean
}

export interface ClipboardWorkbenchItem {
  kind: 'text' | 'image'
  value: string
  fingerprint?: string
}

export interface OcrRegion {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface OcrWorkbenchResponse {
  text: string
  table: string
  regions?: OcrRegion[]
}

export interface BackgroundClipboardEntry {
  id: string
  kind: 'text' | 'image' | 'file'
  filePaths?: string[]
  sourceApp?: string
  tags?: string[]
  alias?: string
  value: string
  fingerprint: string
  savedAt: number
  pinned: boolean
  width?: number
  height?: number
}

export interface ClipboardPrivacyConfig {
  ignoredApps: string[]
  ignoreConcealedTypes: boolean
  pauseUntil?: number | null
}

export interface BackgroundClipboardState {
  monitoring: boolean
  privacy?: ClipboardPrivacyConfig
  items: BackgroundClipboardEntry[]
}

export interface ClipboardPasteResult {
  ok: boolean
  pasted: boolean
  needsAccessibility?: boolean
}

export interface PluginNoteTargetSnapshot {
  vaultPath: string
  noteId: string
  noteTitle: string
  revision: number
  isLocked: boolean
  sessionUnlocked: boolean
}

export interface PluginInvocationContext {
  invocationId: string
  pluginId: string
  vaultPath: string
  sourceNoteId: string
  sourceNoteTitle: string
  sourceRevision: number
  selectionText?: string
  mode: 'selection' | 'workspace'
  createdAt: number
}

export interface PluginNoteAvailability {
  canInsert: boolean
  canCreate: boolean
  activeNoteId?: string | null
  activeNoteTitle?: string | null
  activeNoteLocked?: boolean
}

export type PluginNoteInsertMode = 'insert' | 'replace-selection'

export interface PluginNoteInsertOptions {
  requestId?: string
  invocationId?: string | null
  mode?: PluginNoteInsertMode
  allowTargetFallback?: boolean
}

export interface PluginNoteInsertRequest {
  requestId: string
  vaultPath: string
  noteId: string
  markdown: string
  expiresAt: number
  mode?: PluginNoteInsertMode
  expectedRevision?: number
  expectedSelection?: string
  allowTargetFallback?: boolean
  sourceNoteTitle?: string
}

export type PluginNoteInsertResult =
  | 'inserted'
  | 'duplicate'
  | 'no-vault'
  | 'no-note'
  | 'locked'
  | 'vault-changed'
  | 'note-changed'
  | 'source-modified'
  | 'unavailable'

export interface PluginNoteInsertResponse {
  status: PluginNoteInsertResult
  activeNoteId?: string | null
  activeNoteTitle?: string | null
  sourceNoteTitle?: string | null
}

export const PATH_SEARCH_QUERY_LIMIT = 1024

export type FolderSearchMode = 'name' | 'content'
export type FolderSearchCategory = 'all' | 'file' | 'folder' | 'doc' | 'data' | 'image' | 'code'
export type FolderSearchSort = 'relevance' | 'mtime' | 'size' | 'name'

export interface FolderSearchOptions {
  forceRefresh?: boolean
  mode?: FolderSearchMode
  category?: FolderSearchCategory
  sortBy?: FolderSearchSort
}

export interface FolderDirectoryListOptions {
  recursive?: boolean
  includeHidden?: boolean
  category?: FolderSearchCategory
  sortBy?: FolderSearchSort
  filterQuery?: string
  limit?: number
  forceRefresh?: boolean
  /** When true, allows a non-existent path whose parent directory exists to filter that parent directory */
  allowPartialPath?: boolean
}

export interface FolderPathResolveResult {
  exists: boolean
  kind: 'file' | 'folder' | null
  resolvedPath: string
  directory: string | null
  parentDirectory: string | null
  error?: string
}

export interface FolderSearchQuickScope {
  id:
    | 'system'
    | 'vault'
    | 'desktop'
    | 'downloads'
    | 'documents'
    | 'home'
    | `drive:${string}`
    | `volume:${string}`
  label: string
  path: string | null
  kind?: 'system' | 'folder' | 'drive'
}

export interface PathSearchMatch {
  path: string
  name: string
  kind: 'file' | 'folder'
  sizeBytes?: number
  mtimeMs?: number
  matchLine?: number
  matchSnippet?: string
}

export interface PathSearchResult {
  items: PathSearchMatch[]
  limited: boolean
  mode?: FolderSearchMode
  scannedFiles?: number
  /** Canonical directory path when results come from direct path access / directory listing */
  resolvedDirectory?: string
  /** Parent directory of resolvedDirectory, or null at filesystem root */
  parentDirectory?: string | null
  /** Total matched entries before result cap (when known) */
  totalCount?: number
  /** Number of hidden entries omitted because includeHidden is false */
  hiddenCount?: number
  /** Whether the directory listing included subdirectories recursively */
  recursive?: boolean
  /** Trailing partial filename filter when typing an incomplete path */
  partialPathFilter?: string
  /** Set when direct path input pointed to an exact existing file */
  matchedFilePath?: string
  /** Set when direct path input did not match any existing path or parent directory */
  pathNotFound?: string
}

export type FolderSearchOpenMode = 'default' | 'reveal' | 'open'

export interface DocumentDiffHandoffFile {
  path: string
  name: string
  parentDir: string
}

interface TransferBase { id: string; sourcePluginId: string; createdAt: number }
export type PluginHandoffPayload =
  | (TransferBase & { kind: 'ocr-image-data'; dataUrl: string })
  | (TransferBase & { kind: 'image-beautify-transfer'; dataUrl?: string; filePath?: string; width?: number; height?: number; label?: string })
  | (TransferBase & { kind: 'text-card-transfer'; title?: string; text: string; footer?: string })
  | (TransferBase & { kind: 'universal-box-stash'; itemKind: 'text' | 'url' | 'image' | 'file' | 'code' | 'color'; title?: string; text?: string; dataUrl?: string; filePaths?: string[] })
  | {
      id: string
      kind: 'document-diff-files'
      sourcePluginId: string
      files: [DocumentDiffHandoffFile, DocumentDiffHandoffFile]
      createdAt: number
    }
  | {
      id: string
      kind: 'data-compare-files'
      sourcePluginId: string
      files: [DocumentDiffHandoffFile, DocumentDiffHandoffFile]
      createdAt: number
    }
  | {
      id: string
      kind: 'ocr-image-file'
      sourcePluginId: string
      file: DocumentDiffHandoffFile
      createdAt: number
    }
  | {
      id: string
      kind: 'json-response-snippet'
      sourcePluginId: string
      title: string
      jsonText: string
      sourcePath?: string
      createdAt: number
    }
  | {
      id: string
      kind: 'regex-lab-transfer'
      sourcePluginId: string
      pattern: string
      flags: string
      sampleText: string
      createdAt: number
    }
  | {
      id: string
      kind: 'text-transfer'
      sourcePluginId: string
      text: string
      label?: string
      createdAt: number
    }

export interface PluginAttachmentUploadItem {
  placeholder: string
  dataBase64: string
  fileName: string
  mimeType?: string
}

export interface PluginInsertWithAttachmentsPayload {
  requestId?: string
  markdownTemplate: string
  attachments: PluginAttachmentUploadItem[]
}

export interface PluginToAiMaterialItem {
  id: string
  label: string
  text: string
}

export type PluginToAiTaskPreset =
  | 'ocr-to-tasks'
  | 'diff-summary'
  | 'sql-analyze'
  | 'log-diagnose'
  | 'api-analyze'
  | 'data-compare-summary'
  | 'json-explain'
  | 'file-analyze'

export interface PluginToAiHandoffPayload {
  id: string
  sourcePluginId: string
  sourceLabel: string
  /** Local-only provenance detail (e.g. OCR image filename) shown in UI, never transmitted to AI. */
  localSourceDetail?: string
  taskPreset: PluginToAiTaskPreset
  instruction: string
  items: PluginToAiMaterialItem[]
  createdAt: number
}

export type FolderSearchPreviewResult =
  | {
      kind: 'image'
      path: string
      name: string
      dataUrl: string
      width: number
      height: number
      bytes: number
      truncated: boolean
    }
  | {
      kind: 'text'
      path: string
      name: string
      text: string
      bytes: number
      truncated: boolean
      startLine?: number
      focusLine?: number
    }

export interface PathExistenceCheck {
  path: string
  exists: boolean
  kind: 'file' | 'folder' | null
}

export type { WebToolTabSummary } from './webToolTabs'
