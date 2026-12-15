import type { ShelfState } from './fileShelf'
export type ShelfAction =
  | { type: 'state' | 'clear' | 'undo' | 'dock' | 'undock' | 'close' | 'expand' | 'collapse' }
  | { type: 'remove' | 'copy' | 'zip' | 'save-zip'; ids: string[] }
  | { type: 'stage'; kind: 'image' | 'text'; value: string }
  | { type: 'prefs'; patch: Partial<ShelfPrefs> }
export interface ShelfPrefs {
  left: boolean
  autoCollapse: boolean
  autoRemove: boolean
  grouped: boolean
  y?: number
}
export type ShelfView = ShelfState & { prefs: ShelfPrefs; compact: boolean }
