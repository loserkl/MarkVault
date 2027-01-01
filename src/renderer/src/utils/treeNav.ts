// 根据展开状态生成可见行顺序，方向键按同一顺序导航。
export type VisibleTreeItem =
  | {
      kind: 'folder'
      id: string
      parentId: string | null
      expanded: boolean
      hasChildren: boolean
    }
  | {
      kind: 'note'
      id: string
      folderId: string | null
    }

export interface TreeNavCursor {
  kind: 'folder' | 'note'
  id: string
}

export function buildVisibleTreeItems<
  F extends { id: string; parentId: string | null },
  N extends { id: string; folderId: string | null }
>(
  childrenByParent: Map<string | null, F[]>,
  notesByFolder: Map<string | null, N[]>,
  expandedFolders: Record<string, boolean>
): VisibleTreeItem[] {
  const items: VisibleTreeItem[] = []
  const walk = (parentId: string | null) => {
    for (const folder of childrenByParent.get(parentId) ?? []) {
      const subFolders = childrenByParent.get(folder.id) ?? []
      const folderNotes = notesByFolder.get(folder.id) ?? []
      const expanded = expandedFolders[folder.id] ?? true
      const hasChildren = subFolders.length > 0 || folderNotes.length > 0
      items.push({
        kind: 'folder',
        id: folder.id,
        parentId,
        expanded,
        hasChildren
      })
      if (expanded) {
        walk(folder.id)
        for (const note of folderNotes) {
          items.push({ kind: 'note', id: note.id, folderId: folder.id })
        }
      }
    }
  }
  walk(null)
  for (const note of notesByFolder.get(null) ?? []) {
    items.push({ kind: 'note', id: note.id, folderId: null })
  }
  return items
}

export type TreeNavAction =
  | { type: 'move'; target: TreeNavCursor }
  | { type: 'expand'; folderId: string }
  | { type: 'collapse'; folderId: string }
  | { type: 'none' }

export function resolveTreeKeyAction(
  items: VisibleTreeItem[],
  current: TreeNavCursor | null,
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
): TreeNavAction {
  if (items.length === 0) return { type: 'none' }
  const idx = current
    ? items.findIndex((item) => item.kind === current.kind && item.id === current.id)
    : -1

  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const step = key === 'ArrowDown' ? 1 : -1
    const nextIdx =
      idx < 0
        ? key === 'ArrowDown'
          ? 0
          : items.length - 1
        : Math.max(0, Math.min(items.length - 1, idx + step))
    const target = items[nextIdx]
    return { type: 'move', target: { kind: target.kind, id: target.id } }
  }

  const active = idx >= 0 ? items[idx] : items[0]
  if (!active) return { type: 'none' }

  if (key === 'ArrowRight') {
    if (active.kind === 'folder') {
      if (!active.expanded) return { type: 'expand', folderId: active.id }
      const next = items[idx + 1]
      if (
        next &&
        ((next.kind === 'folder' && next.parentId === active.id) ||
          (next.kind === 'note' && next.folderId === active.id))
      ) {
        return { type: 'move', target: { kind: next.kind, id: next.id } }
      }
    }
    return { type: 'none' }
  }

  // ArrowLeft
  if (active.kind === 'folder') {
    if (active.expanded) return { type: 'collapse', folderId: active.id }
    if (active.parentId) return { type: 'move', target: { kind: 'folder', id: active.parentId } }
    return { type: 'none' }
  }

  if (active.folderId) {
    return { type: 'move', target: { kind: 'folder', id: active.folderId } }
  }
  return { type: 'none' }
}

export type DropPosition = 'before' | 'after'
export type FolderDropPosition = 'before' | 'inside' | 'after'

export function resolveDropPosition(
  offsetY: number,
  height: number,
  allowInside: boolean
): FolderDropPosition {
  if (height <= 0) return allowInside ? 'inside' : 'after'
  if (!allowInside) return offsetY < height * 0.5 ? 'before' : 'after'
  const ratio = offsetY / height
  if (ratio < 0.25) return 'before'
  if (ratio > 0.75) return 'after'
  return 'inside'
}

export function computeReorderedSiblingIds(
  siblings: ReadonlyArray<{ id: string }>,
  draggedIds: readonly string[],
  targetId: string,
  position: DropPosition
): string[] | null {
  if (!siblings.some((item) => item.id === targetId)) return null
  const uniqueDragged: string[] = []
  const draggedSet = new Set<string>()
  for (const id of draggedIds) {
    if (!id || id === targetId || draggedSet.has(id)) continue
    draggedSet.add(id)
    uniqueDragged.push(id)
  }
  if (uniqueDragged.length === 0) return null

  // Preserve relative order of dragged siblings when already present in this list;
  // append cross-parent dragged IDs in caller order.
  const orderedDragged = [
    ...siblings.filter((item) => draggedSet.has(item.id)).map((item) => item.id),
    ...uniqueDragged.filter((id) => !siblings.some((item) => item.id === id))
  ]

  const remaining = siblings.map((item) => item.id).filter((id) => !draggedSet.has(id))
  const targetIdx = remaining.indexOf(targetId)
  if (targetIdx < 0) return null

  const insertIdx = position === 'before' ? targetIdx : targetIdx + 1
  const nextIds = [
    ...remaining.slice(0, insertIdx),
    ...orderedDragged,
    ...remaining.slice(insertIdx)
  ]

  if (
    nextIds.length === siblings.length &&
    nextIds.every((id, index) => id === siblings[index].id)
  ) {
    return null
  }
  return nextIds
}

export function getSiblingMoveBounds(
  siblings: ReadonlyArray<{ id: string }>,
  targetId: string
): { canMoveUp: boolean; canMoveDown: boolean } | null {
  const idx = siblings.findIndex((item) => item.id === targetId)
  if (idx < 0) return null
  return {
    canMoveUp: idx > 0,
    canMoveDown: idx < siblings.length - 1
  }
}

export function computeSwappedSiblingIds(
  siblings: ReadonlyArray<{ id: string }>,
  targetId: string,
  direction: 'up' | 'down'
): string[] | null {
  const idx = siblings.findIndex((item) => item.id === targetId)
  if (idx < 0) return null
  const nextIdx = direction === 'up' ? idx - 1 : idx + 1
  if (nextIdx < 0 || nextIdx >= siblings.length) return null
  const orderedIds = siblings.map((item) => item.id)
  ;[orderedIds[idx], orderedIds[nextIdx]] = [orderedIds[nextIdx], orderedIds[idx]]
  return orderedIds
}

export function buildSortedFolderOrderGroups<
  F extends { id: string; parentId: string | null; name: string }
>(
  folders: readonly F[]
): Array<{ parentId: string | null; prevIds: string[]; nextIds: string[] }> {
  const idSet = new Set(folders.map((f) => f.id))
  const byParent = new Map<string | null, F[]>()
  for (const folder of folders) {
    const pid = folder.parentId && idSet.has(folder.parentId) ? folder.parentId : null
    const list = byParent.get(pid)
    if (list) list.push(folder)
    else byParent.set(pid, [folder])
  }

  const groups: Array<{ parentId: string | null; prevIds: string[]; nextIds: string[] }> = []
  for (const [parentId, siblings] of byParent) {
    if (siblings.length < 2) continue
    const prevIds = siblings.map((f) => f.id)
    const nextIds = [...siblings]
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }))
      .map((f) => f.id)
    if (prevIds.some((id, index) => id !== nextIds[index])) {
      groups.push({ parentId, prevIds, nextIds })
    }
  }
  return groups
}
