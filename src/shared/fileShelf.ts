export interface ShelfItem {
  id: string
  path: string
  name: string
  parentDir: string
  /** Files dropped together belong to a stack. */
  group: string
  size: number
  isDirectory: boolean
  exists: boolean
  temporary: boolean
  createdAt: number
  icon?: string
}
export interface ShelfState { items: ShelfItem[]; undoUntil: number | null }

export const SHELF_ZIP_BYTES = 200 * 1024 * 1024
export const SHELF_ZIP_COUNT = 1024
export const SHELF_STAGE_TTL = 24 * 60 * 60 * 1000
export const SHELF_UNDO_MS = 5000

export function uniqueShelfPaths(paths: readonly string[], windows = false): string[] {
  const result = new Map<string, string>()
  for (const path of paths) {
    const key = windows ? path.replace(/\//g, '\\').toLowerCase() : path
    if (!result.has(key)) result.set(key, path)
  }
  return [...result.values()]
}

export function groupShelfItems(items: readonly ShelfItem[]) {
  const groups = new Map<string, ShelfItem[]>()
  for (const item of items) {
    const group = groups.get(item.group)
    if (group) group.push(item)
    else groups.set(item.group, [item])
  }
  return groups
}

export function shelfSummary(items: readonly ShelfItem[]) {
  let files = 0, folders = 0, bytes = 0, missing = 0
  for (const item of items) {
    if (!item.exists) missing++
    else if (item.isDirectory) folders++
    else { files++; bytes += item.size }
  }
  return { files, folders, bytes, missing }
}

export function checkShelfZip(count: number, bytes: number) {
  if (!Number.isInteger(count) || count > SHELF_ZIP_COUNT || count < 0) {
    throw new Error('压缩包最多包含 1024 项，请分批打包')
  }
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > SHELF_ZIP_BYTES) {
    throw new Error('打包总量不能超过 200 MiB')
  }
}
