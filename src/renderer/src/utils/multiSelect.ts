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

function resolveEffectiveAnchor(
  selection: MultiSelection,
  order: readonly string[],
  activeId: string | null
): string | null {
  if (selection.ids.size > 0 && selection.anchor && order.includes(selection.anchor)) {
    return selection.anchor
  }
  if (activeId && order.includes(activeId)) {
    return activeId
  }
  if (selection.anchor && order.includes(selection.anchor)) {
    return selection.anchor
  }
  return null
}

/**
 * Handles Cmd/Ctrl+Click selection starting from the active note when no multi-selection exists yet,
 * preventing the active highlighted row from being silently excluded from batch operations.
 */
export function toggleFromActive(
  selection: MultiSelection,
  order: readonly string[],
  id: string,
  activeId: string | null
): MultiSelection {
  if (!order.includes(id)) return selection
  const anchor = resolveEffectiveAnchor(selection, order, activeId)
  const initial =
    selection.ids.size > 0 || !anchor || anchor === id
      ? selection
      : { ids: new Set([anchor]), anchor }
  const next = toggle(initial, id)
  if (next.ids.size === 0) {
    return clear()
  }
  if (!next.ids.has(id)) {
    const remainingAnchor =
      selection.anchor && next.ids.has(selection.anchor)
        ? selection.anchor
        : Array.from(next.ids)[next.ids.size - 1] ?? null
    return { ids: next.ids, anchor: remainingAnchor }
  }
  return next
}

/**
 * Handles Shift+Click range selection, falling back to the currently active visible note
 * when no multi-selection is active or when a previous anchor was deleted/filtered out.
 */
export function rangeFromActive(
  selection: MultiSelection,
  order: readonly string[],
  id: string,
  activeId: string | null
): MultiSelection {
  const anchor = resolveEffectiveAnchor(selection, order, activeId)
  return range({ ...selection, anchor }, order, id)
}
