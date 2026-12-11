// 范围选择沿用可见行顺序，并保留本次选择的起点。
export interface MultiSelection {
  ids: ReadonlySet<string>
  anchor: string | null
}

export function clear(): MultiSelection {
  return { ids: new Set(), anchor: null }
}

export function toggle(selection: MultiSelection, id: string): MultiSelection {
  const ids = new Set(selection.ids)
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  return { ids, anchor: id }
}

export function range(selection: MultiSelection, order: readonly string[], id: string): MultiSelection {
  const index = order.indexOf(id)
  if (index === -1) return selection
  const anchor = selection.anchor ?? id
  const anchorIndex = order.indexOf(anchor)
  const start = anchorIndex === -1 ? index : anchorIndex
  return { ids: new Set(order.slice(Math.min(start, index), Math.max(start, index) + 1)), anchor: order[start] }
}

export function selectAll(order: readonly string[]): MultiSelection {
  return { ids: new Set(order), anchor: order[0] ?? null }
}
