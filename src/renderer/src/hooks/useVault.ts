import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Note, NoteSummary, Tag, VaultStats } from '@shared/types'

export type NavSelection =
  | { type: 'tree' }
  | { type: 'all' }
  | { type: 'favorites' }
  | { type: 'conflicts' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string }
  | { type: 'tag'; tagId: string }

export type NoteSortBy = 'updated_at' | 'created_at' | 'title'

function compareNotes(a: NoteSummary, b: NoteSummary, sortBy: NoteSortBy): number {
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
  if (sortBy === 'created_at') return b.createdAt - a.createdAt
  if (sortBy === 'title') {
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  }
  return b.updatedAt - a.updatedAt
}

export function useVault(vaultPath: string | null) {
  const [folders, setFolders] = useState<Folder[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [stats, setStats] = useState<VaultStats | null>(null)
  const [selection, setSelection] = useState<NavSelection>({ type: 'tree' })
  const [filterText, setFilterText] = useState('')
  const [debouncedFilter, setDebouncedFilter] = useState('')
  const [sortBy, setSortBy] = useState<NoteSortBy>('updated_at')

  const listSeqRef = useRef(0)
  const sortByRef = useRef(sortBy)
  sortByRef.current = sortBy

  useEffect(() => {
    const trimmed = filterText.trim()
    if (!trimmed) {
      setDebouncedFilter('')
      return
    }
    const timer = setTimeout(() => setDebouncedFilter(trimmed), 150)
    return () => clearTimeout(timer)
  }, [filterText])

  const refreshMetadata = useCallback(async () => {
    if (!vaultPath) return
    const [fList, tList, vStats] = await Promise.all([
      window.api.listFolders(),
      window.api.listTags(),
      window.api.getVaultLightStats()
    ])
    setFolders(fList)
    setTags(tList)
    setStats(vStats)
  }, [vaultPath])

  const refreshNotesList = useCallback(async (): Promise<NoteSummary[]> => {
    if (!vaultPath) return []
    const seq = ++listSeqRef.current
    const list = await window.api.listNotes({
      folderId: selection.type === 'folder' ? selection.folderId : undefined,
      tagId: selection.type === 'tag' ? selection.tagId : undefined,
      favoritesOnly: selection.type === 'favorites',
      conflictsOnly: selection.type === 'conflicts',
      trashOnly: selection.type === 'trash',
      search: debouncedFilter || undefined,
      sortBy
    })
    if (listSeqRef.current !== seq) return list
    setNotes(list)
    return list
  }, [vaultPath, selection, debouncedFilter, sortBy])

  /**
   * Fast in-memory patch for normal title/content autosaves — avoids 4 redundant IPC + SQLite
   * round-trips (listFolders / listTags / getStats / listNotes) on every 400ms save pause!
   */
  const patchNoteInList = useCallback((saved: Note) => {
    setNotes((prev) => {
      const idx = prev.findIndex((n) => n.id === saved.id)
      if (idx === -1) return prev
      const old = prev[idx]
      if (
        old.title === saved.title &&
        old.summary === saved.summary &&
        old.wordCount === saved.wordCount &&
        old.updatedAt === saved.updatedAt
      ) {
        return prev
      }
      const nextItem: NoteSummary = {
        ...old,
        title: saved.title,
        summary: saved.summary,
        wordCount: saved.wordCount,
        updatedAt: saved.updatedAt,
        updatedBy: saved.updatedBy
      }
      const next = prev.slice()
      next[idx] = nextItem
      const currentSort = sortByRef.current
      if (currentSort === 'updated_at' || currentSort === 'title') {
        next.sort((a, b) => compareNotes(a, b, currentSort))
      }
      return next
    })
  }, [])

  useEffect(() => {
    if (!vaultPath) {
      setFolders([])
      setTags([])
      setNotes([])
      setStats(null)
      return
    }
    void refreshMetadata()
  }, [vaultPath, refreshMetadata])

  useEffect(() => {
    if (!vaultPath) return
    void refreshNotesList()
  }, [vaultPath, refreshNotesList])

  const activeListTitle = useMemo(() => {
    if (selection.type === 'tree') return '目录'
    if (selection.type === 'all') return '全部笔记'
    if (selection.type === 'favorites') return '收藏夹'
    if (selection.type === 'conflicts') return '冲突副本'
    if (selection.type === 'trash') return '废纸篓'
    if (selection.type === 'folder') {
      return folders.find((f) => f.id === selection.folderId)?.name || '文件夹'
    }
    if (selection.type === 'tag') {
      return `#${tags.find((t) => t.id === selection.tagId)?.name || '标签'}`
    }
    return '全部笔记'
  }, [selection, folders, tags])

  return {
    folders,
    tags,
    notes,
    stats,
    selection,
    setSelection,
    filterText,
    setFilterText,
    sortBy,
    setSortBy,
    activeListTitle,
    refreshMetadata,
    refreshNotesList,
    patchNoteInList
  }
}
