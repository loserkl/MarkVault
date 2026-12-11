// 提取标签、目录和状态条件，剩余文本交给全文搜索。
import type { Folder, NoteSummary } from '@shared/types'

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
