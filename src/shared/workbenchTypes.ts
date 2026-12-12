// 插件窗口与主进程共用请求结果及笔记插入结构。
export type WebToolPageState = { url?: string } & (
  | { status: 'loading' | 'ready' }
  | { status: 'error'; message: string }
)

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
  kind: 'text' | 'image'
  value: string
  fingerprint: string
  savedAt: number
  pinned: boolean
  width?: number
  height?: number
}

export interface BackgroundClipboardState {
  monitoring: boolean
  items: BackgroundClipboardEntry[]
}

export interface ClipboardPasteResult {
  ok: boolean
  pasted: boolean
  needsAccessibility?: boolean
}

export interface PluginNoteAvailability {
  canInsert: boolean
  canCreate: boolean
}

export interface PluginNoteInsertRequest {
  requestId: string
  vaultPath: string
  noteId: string
  markdown: string
  expiresAt: number
}

export type PluginNoteInsertResult = 'inserted' | 'no-vault' | 'no-note' | 'note-changed' | 'unavailable'

export const PATH_SEARCH_QUERY_LIMIT = 1024

export interface PathSearchMatch {
  path: string
  name: string
  kind: 'file' | 'folder'
}

export interface PathSearchResult {
  items: PathSearchMatch[]
  limited: boolean
}
