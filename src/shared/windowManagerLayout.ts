export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
export const layouts = {
  'left-half': [0, 0, 0.5, 1],
  'right-half': [0.5, 0, 0.5, 1],
  'top-half': [0, 0, 1, 0.5],
  'bottom-half': [0, 0.5, 1, 0.5],
  'top-left': [0, 0, 0.5, 0.5],
  'top-right': [0.5, 0, 0.5, 0.5],
  'bottom-left': [0, 0.5, 0.5, 0.5],
  'bottom-right': [0.5, 0.5, 0.5, 0.5],
  'left-third': [0, 0, 1 / 3, 1],
  'center-third': [1 / 3, 0, 1 / 3, 1],
  'right-third': [2 / 3, 0, 1 / 3, 1],
  'left-two-thirds': [0, 0, 2 / 3, 1],
  'right-two-thirds': [1 / 3, 0, 2 / 3, 1],
  maximize: [0, 0, 1, 1],
  center: [0.14, 0.09, 0.72, 0.82]
}
export const layoutLabels: Record<LayoutKey, string> = {
  'left-half': '左半',
  'right-half': '右半',
  'top-half': '上半',
  'bottom-half': '下半',
  'top-left': '左上',
  'top-right': '右上',
  'bottom-left': '左下',
  'bottom-right': '右下',
  'left-third': '左三分之一',
  'center-third': '中三分之一',
  'right-third': '右三分之一',
  'left-two-thirds': '左三分之二',
  'right-two-thirds': '右三分之二',
  maximize: '最大化',
  center: '居中',
  restore: '复原',
  'next-display': '下一屏',
  'prev-display': '上一屏'
}
export type LayoutKey = keyof typeof layouts | 'restore' | 'next-display' | 'prev-display'
export const recommendedBindings = {
  'left-half': 'Control+Alt+Left',
  'right-half': 'Control+Alt+Right',
  'top-half': 'Control+Alt+Up',
  'bottom-half': 'Control+Alt+Down',
  maximize: 'Control+Alt+Enter',
  center: 'Control+Alt+C',
  restore: 'Control+Alt+Backspace'
}
export interface LayoutPreset {
  name: string
  ratio: number[]
}
export interface LayoutSettings {
  gapPx: number
  custom: LayoutPreset[]
  bindings: Record<string, string>
  center: number[]
}
export interface LayoutState extends LayoutSettings {
  trusted: boolean
  target?: string
  error?: string
  platform: string
}
export type LayoutAction =
  | { type: 'apply'; key: LayoutKey | number; own: boolean }
  | { type: 'settings'; patch: Partial<LayoutSettings> }
  | { type: 'permission' }
export function validRatio(r: number[]) {
  return (
    Array.isArray(r) &&
    r.length === 4 &&
    r.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
    r[2] > 0 &&
    r[3] > 0 &&
    r[0] + r[2] <= 1.00001 &&
    r[1] + r[3] <= 1.00001
  )
}
export function layoutRect(area: Rect, ratio: number[], gap = 0, min = { width: 120, height: 80 }): Rect {
  if (!validRatio(ratio)) throw new Error('布局必须在屏幕内')
  function axis(start: number, total: number, offset: number, size: number, minimum: number) {
    const end = Math.round((offset + size) * total) - (offset + size >= 0.99999 ? gap : Math.floor(gap / 2))
    const left = Math.round(offset * total) + (offset === 0 ? gap : Math.ceil(gap / 2))
    const width = Math.min(total - 2 * gap, Math.max(minimum, end - left))
    return [start + Math.max(gap, Math.min(left, total - width - gap)), width]
  }
  const [x, width] = axis(area.x, area.width, ratio[0], ratio[2], min.width)
  const [y, height] = axis(area.y, area.height, ratio[1], ratio[3], min.height)
  return { x, y, width, height }
}
export function mapDisplay(rect: Rect, src: Rect, dst: Rect, gap = 0) {
  const w = Math.min(1, rect.width / src.width),
    h = Math.min(1, rect.height / src.height)
  return layoutRect(
    dst,
    [
      Math.max(0, Math.min(1 - w, (rect.x - src.x) / src.width)),
      Math.max(0, Math.min(1 - h, (rect.y - src.y) / src.height)),
      w,
      h
    ],
    gap
  )
}
export class WindowUndo {
  private readonly history = new Map<string, Rect[]>()
  push(id: string, rect: Rect) {
    const stack = this.history.get(id) ?? []
    stack.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
    if (stack.length > 10) stack.shift()
    this.history.delete(id)
    this.history.set(id, stack)
    if (this.history.size > 64) this.history.delete(this.history.keys().next().value!)
  }
  pop(id: string) {
    return this.history.get(id)?.pop()
  }
  clear() {
    this.history.clear()
  }
  get size() {
    return this.history.size
  }
}
