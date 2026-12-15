export const stickyThemes = ['yellow', 'mint', 'blue', 'pink', 'purple', 'white'] as const
export type StickyTheme = (typeof stickyThemes)[number]
export const MAX_OPEN_STICKY_WINDOWS = 8
export interface StickyRect {
  x: number
  y: number
  width: number
  height: number
}
export interface StickyNote {
  id: string
  text: string
  theme: StickyTheme
  pinned: boolean
  opacity: number
  collapsed: boolean
  checklist: boolean
  fontSize: number
  archived: boolean
  deleted: boolean
  updatedAt: number
  bounds: StickyRect
}
export interface StickyState {
  notes: StickyNote[]
  openIds: string[]
  restore: boolean
}
export type StickyAction =
  | { type: 'new'; text?: string; theme?: StickyTheme }
  | { type: 'show' | 'hide' | 'arrange' }
  | { type: 'restore'; enabled: boolean }
  | { type: 'open' | 'archive' | 'delete' | 'recover' | 'note' | 'copy'; id: string }
  | { type: 'update'; id: string; patch: Partial<StickyNote> }

export function toggleTask(text: string, index: number) {
  return text
    .split('\n')
    .map((line, i) =>
      i !== index
        ? line
        : /^- \[[xX]\] /.test(line)
          ? '- [ ] ' + line.slice(6)
          : '- [x] ' + line.replace(/^- \[ \] /, '')
    )
    .join('\n')
}
export function clampSticky(rect: StickyRect, area: StickyRect): StickyRect {
  const width = Math.min(rect.width, area.width),
    height = Math.min(rect.height, area.height)
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(rect.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(rect.y, area.y + area.height - height))
  }
}
export function arrangeSticky(area: StickyRect, count: number) {
  const columns = Math.max(1, Math.min(count, Math.floor((area.width - 12) / 292) || Math.floor(area.width / 212)))
  const width = Math.min(280, Math.max(200, Math.floor((area.width - 12) / columns) - 12))
  const height = Math.min(260, Math.max(140, Math.floor((area.height - 12) / Math.ceil(count / columns)) - 12))
  return Array.from({ length: count }, (_, i) =>
    clampSticky(
      {
        x: area.x + 12 + (i % columns) * (width + 12),
        y: area.y + 12 + Math.floor(i / columns) * (height + 12),
        width,
        height
      },
      area
    )
  )
}
