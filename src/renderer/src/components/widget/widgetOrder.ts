// 桌面小工具待办与闪念列表的拖拽插位、置顶与步进排序计算。

export type WidgetDropEdge = 'top' | 'bottom'

export function dropEdgeAtPointerY(rect: Pick<DOMRect, 'top' | 'height'>, clientY: number): WidgetDropEdge {
  return clientY >= rect.top + rect.height / 2 ? 'bottom' : 'top'
}

export function reorderArrayById<T extends { id: string }>(
  items: readonly T[],
  sourceId: string,
  targetId: string,
  edge: WidgetDropEdge
): T[] | null {
  const from = items.findIndex((item) => item.id === sourceId)
  const target = items.findIndex((item) => item.id === targetId)
  if (from < 0 || target < 0 || from === target) return null
  const insertion = target + (edge === 'bottom' ? 1 : 0) - (from < target ? 1 : 0)
  if (from === insertion) return null
  const next = items.slice()
  const [moved] = next.splice(from, 1)
  next.splice(insertion, 0, moved)
  return next
}

export function moveItemToFrontById<T extends { id: string }>(
  items: readonly T[],
  id: string
): T[] | null {
  const from = items.findIndex((item) => item.id === id)
  if (from <= 0) return null
  const next = items.slice()
  const [moved] = next.splice(from, 1)
  next.unshift(moved)
  return next
}

export function moveItemStepById<T extends { id: string }>(
  items: readonly T[],
  id: string,
  delta: -1 | 1
): T[] | null {
  const from = items.findIndex((item) => item.id === id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= items.length) return null
  const next = items.slice()
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

export function reorderArrayByIndex<T>(
  items: readonly T[],
  fromIndex: number,
  targetIndex: number,
  edge: WidgetDropEdge
): { items: T[]; indices: number[] } | null {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    targetIndex < 0 ||
    targetIndex >= items.length ||
    fromIndex === targetIndex
  ) {
    return null
  }
  const insertion = targetIndex + (edge === 'bottom' ? 1 : 0) - (fromIndex < targetIndex ? 1 : 0)
  if (fromIndex === insertion) return null
  const indices = items.map((_, i) => i)
  const [movedIdx] = indices.splice(fromIndex, 1)
  indices.splice(insertion, 0, movedIdx)
  return {
    indices,
    items: indices.map((idx) => items[idx])
  }
}

export function moveIndexToFront<T>(
  items: readonly T[],
  index: number
): { items: T[]; indices: number[] } | null {
  if (index <= 0 || index >= items.length) return null
  const indices = items.map((_, i) => i)
  const [movedIdx] = indices.splice(index, 1)
  indices.unshift(movedIdx)
  return {
    indices,
    items: indices.map((idx) => items[idx])
  }
}

export function moveIndexStep<T>(
  items: readonly T[],
  index: number,
  delta: -1 | 1
): { items: T[]; indices: number[] } | null {
  const to = index + delta
  if (index < 0 || index >= items.length || to < 0 || to >= items.length) return null
  const indices = items.map((_, i) => i)
  const [movedIdx] = indices.splice(index, 1)
  indices.splice(to, 0, movedIdx)
  return {
    indices,
    items: indices.map((idx) => items[idx])
  }
}
