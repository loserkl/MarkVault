import type { Folder } from '@shared/types'

export interface FolderHierarchyItem {
  folder: Folder
  depth: number
  pathLabel: string
}

/**
 * Builds a deterministic depth-first list of folders with human-readable hierarchical path labels
 * (e.g. "工作 / 2026 / 周报") so nested folders with duplicate names are always unambiguous.
 */
export function buildFolderHierarchy(folders: Folder[]): FolderHierarchyItem[] {
  const byId = new Map<string, Folder>()
  const childrenMap = new Map<string | null, Folder[]>()

  for (const f of folders) byId.set(f.id, f)
  for (const f of folders) {
    const pid = f.parentId && byId.has(f.parentId) ? f.parentId : null
    const list = childrenMap.get(pid)
    if (list) list.push(f)
    else childrenMap.set(pid, [f])
  }

  const result: FolderHierarchyItem[] = []
  const visited = new Set<string>()

  const walk = (parentId: string | null, depth: number, prefix: string) => {
    for (const folder of childrenMap.get(parentId) ?? []) {
      if (visited.has(folder.id)) continue
      visited.add(folder.id)
      const pathLabel = prefix ? `${prefix} / ${folder.name}` : folder.name
      result.push({ folder, depth, pathLabel })
      walk(folder.id, depth + 1, pathLabel)
    }
  }

  walk(null, 0, '')
  return result
}

/**
 * Returns all ancestor folder IDs from root down to the given folderId (inclusive).
 */
export function getFolderAncestorIds(folders: Folder[], folderId: string | null): string[] {
  if (!folderId) return []
  const byId = new Map<string, Folder>()
  for (const f of folders) byId.set(f.id, f)
  const out: string[] = []
  const visited = new Set<string>()
  let cur: string | null = folderId
  while (cur && !visited.has(cur)) {
    const f = byId.get(cur)
    if (!f) break
    visited.add(cur)
    out.push(cur)
    cur = f.parentId && byId.has(f.parentId) ? f.parentId : null
  }
  return out
}
