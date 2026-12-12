// 提取标签、目录和状态条件，剩余文本交给全文搜索。
import type { Folder, NoteQueryFilter, NoteSummary, Tag } from '@shared/types'

export type PaletteFlag = 'pinned' | 'fav' | 'task'
export interface ParsedPaletteQuery {
  text: string
  tags: string[]
  folder: string | null
  flags: Set<PaletteFlag>
  commandOnly: boolean
}

const recognizedFlags: readonly PaletteFlag[] = ['pinned', 'fav', 'task']

export function parsePaletteQuery(raw: string): ParsedPaletteQuery {
  const input = raw.trim()
  const commandOnly = input.startsWith('>')
  const tags: string[] = []
  const flags = new Set<PaletteFlag>()
  let folder: string | null = null
  const words: string[] = []
  const tokens = (commandOnly ? input.slice(1) : input).match(/(?:[#/]"[^"]+"|"[^"]+"|\S+)/g) ?? []
  for (const token of tokens) {
    const value = token.slice(1).replace(/^"|"$/g, '').trim()
    if (!commandOnly && token.startsWith('#') && value) tags.push(value)
    else if (!commandOnly && token.startsWith('/') && value) folder = value
    else if (!commandOnly && token.startsWith('is:') && recognizedFlags.includes(token.slice(3).toLowerCase() as PaletteFlag)) {
      flags.add(token.slice(3).toLowerCase() as PaletteFlag)
    } else words.push(token.replace(/^"|"$/g, ''))
  }
  return { text: words.join(' '), tags: [...new Set(tags)], folder, flags, commandOnly }
}

export function matchNoteFilters(note: NoteSummary, parsed: ParsedPaletteQuery, folders: readonly Folder[], taskNoteIds: ReadonlySet<string> = new Set()): boolean {
  if (note.isDeleted || parsed.commandOnly) return false
  if (!parsed.tags.every((name) => note.tags.some((tag) => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase()))) return false
  if (parsed.flags.has('pinned') && !note.isPinned || parsed.flags.has('fav') && !note.isFavorite || parsed.flags.has('task') && !taskNoteIds.has(note.id)) return false
  if (!parsed.folder) return true
  const query = parsed.folder.toLocaleLowerCase()
  const visited = new Set<string>()
  let folderId = note.folderId
  while (folderId && !visited.has(folderId)) {
    visited.add(folderId)
    const folder = folders.find((item) => item.id === folderId)
    if (!folder) return false
    if (folder.name.toLocaleLowerCase().includes(query)) return true
    folderId = folder.parentId
  }
  return false
}

/**
 * Translates parsed command-palette filters (#tag, /folder, is:pinned, is:fav, is:task)
 * into a database-level NoteQueryFilter so scoping happens BEFORE SQLite LIMIT truncation.
 * Returns `null` when a filter references a non-existent tag/folder or empty task set.
 */
export function buildPaletteSearchFilter(
  parsed: ParsedPaletteQuery,
  folders: readonly Folder[],
  tags: readonly Tag[],
  taskNoteIds?: readonly string[]
): NoteQueryFilter | null {
  if (parsed.commandOnly) return null
  const filter: NoteQueryFilter = {}

  if (parsed.tags.length > 0) {
    const tagIds: string[] = []
    for (const name of parsed.tags) {
      const lower = name.toLocaleLowerCase()
      const matched = tags.find((t) => !t.isDeleted && t.name.toLocaleLowerCase() === lower)
      if (!matched) return null
      tagIds.push(matched.id)
    }
    filter.tagIds = tagIds
  }

  if (parsed.folder) {
    const query = parsed.folder.toLocaleLowerCase()
    const matchedFolderIds = folders
      .filter((f) => !f.isDeleted && f.name.toLocaleLowerCase().includes(query))
      .map((f) => f.id)
    if (matchedFolderIds.length === 0) return null
    filter.folderIds = matchedFolderIds
  }

  if (parsed.flags.has('pinned')) filter.pinnedOnly = true
  if (parsed.flags.has('fav')) filter.favoritesOnly = true
  if (parsed.flags.has('task')) {
    if (!taskNoteIds || taskNoteIds.length === 0) return null
    filter.noteIds = [...taskNoteIds]
  }

  return filter
}
