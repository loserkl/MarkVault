export const boxKinds = ['text', 'url', 'image', 'file', 'code', 'color'] as const
export type BoxKind = typeof boxKinds[number]
export interface BoxItem {
  id: string
  kind: BoxKind
  title: string
  value: string
  boxId: string | null
  tags: string[]
  starred: boolean
  createdAt: number
  language?: string
  domain?: string
  size?: number
  exists?: boolean
  thumbnail?: string
  blob?: string
}
export interface BoxGroup { id: string; name: string }
export interface BoxState {
  boxes: BoxGroup[]
  items: BoxItem[]
  canUndo: boolean
}
export interface BoxInput {
  value: string
  kind?: BoxKind
  boxId?: string | null
  title?: string
  tags?: string[]
  language?: string
}
export type BoxChange =
  | { type: 'add'; items: BoxInput[] }
  | { type: 'edit'; id: string; title: string; tags: string[]; language?: string; value?: string }
  | { type: 'star'; id: string }
  | { type: 'move'; ids: string[]; boxId: string | null }
  | { type: 'delete'; ids: string[] }
  | { type: 'undo' }
  | { type: 'create-box'; name: string }
  | { type: 'rename-box'; id: string; name: string }
  | { type: 'delete-box'; id: string }

export function inferBoxKind(value: string): BoxKind {
  const s = value.trim()
  if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(s)) return 'image'
  if (/^https?:\/\/\S+$/i.test(s)) {
    try { if (new URL(s).hostname) return 'url' } catch { /* leave invalid URLs as text */ }
  }
  if (/^(?:[a-z]:[\\/]|\/(?![/*]))[^\r\n\0]+$/i.test(s)) return 'file'
  if (/^(?:#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})|(?:rgb|hsl)a?\([\d.,% /+-]+\))$/i.test(s)) return 'color'
  if (/^(?:SELECT\b.+?\bFROM\b|INSERT INTO |DELETE FROM |UPDATE .+? SET |CREATE TABLE |(?:const|let|var|function|class|def|import|export)\s+\w|(?:git|npm|npx|pnpm|yarn|brew|docker|curl|pip|python3?)\s+|#!\/|\$\s+|\x60{3})/is.test(s)) return 'code'
  return 'text'
}
