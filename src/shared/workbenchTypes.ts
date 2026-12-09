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
