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
