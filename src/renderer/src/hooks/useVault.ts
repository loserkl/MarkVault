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
export type NoteSortDir = 'asc' | 'desc'

export function defaultSortDirFor(sortBy: NoteSortBy): NoteSortDir {
  return sortBy === 'title' ? 'asc' : 'desc'
}

function compareNotes(
  a: NoteSummary,
  b: NoteSummary,
  sortBy: NoteSortBy,
  sortDir: NoteSortDir
): number {
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
  const dir = sortDir === 'asc' ? 1 : -1
  if (sortBy === 'created_at') return (a.createdAt - b.createdAt) * dir
  if (sortBy === 'title') {
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) * dir
  }
  return (a.updatedAt - b.updatedAt) * dir
}

export function useVault(vaultPath: string | null) {
  const [folders, setFolders] = useState<Folder[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [notesLoading, setNotesLoading] = useState(true)
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [stats, setStats] = useState<VaultStats | null>(null)
  const [selection, setSelection] = useState<NavSelection>({ type: 'all' })
  const [filterText, setFilterText] = useState('')
  const [debouncedFilter, setDebouncedFilter] = useState('')
  const [loadedScope, setLoadedScope] = useState<{
    key: string
    selection: NavSelection
    filter: string
  }>({ key: '', selection: { type: 'all' }, filter: '' })
  const [sortBy, setSortByState] = useState<NoteSortBy>(() => {
    const saved = localStorage.getItem('mv:sortBy')
    return saved === 'created_at' || saved === 'title' || saved === 'updated_at'
      ? saved
      : 'updated_at'
  })
  const [sortDir, setSortDirState] = useState<NoteSortDir>(() => {
    const savedDir = localStorage.getItem('mv:sortDir')
    if (savedDir === 'asc' || savedDir === 'desc') return savedDir
    const savedBy = localStorage.getItem('mv:sortBy')
    return savedBy === 'title' ? 'asc' : 'desc'
  })

  const listSeqRef = useRef(0)
  const metaSeqRef = useRef(0)
  const loadedScopeKeyRef = useRef('')
  const sortByRef = useRef(sortBy)
  sortByRef.current = sortBy
  const sortDirRef = useRef(sortDir)
  sortDirRef.current = sortDir

  const setSortBy = useCallback((next: NoteSortBy) => {
    if (next === sortByRef.current) {
      const toggled: NoteSortDir = sortDirRef.current === 'asc' ? 'desc' : 'asc'
      setSortDirState(toggled)
      localStorage.setItem('mv:sortDir', toggled)
    } else {
      const nextDir = defaultSortDirFor(next)
      setSortByState(next)
      setSortDirState(nextDir)
      localStorage.setItem('mv:sortBy', next)
      localStorage.setItem('mv:sortDir', nextDir)
    }
  }, [])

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
    const seq = ++metaSeqRef.current
    const [fList, tList, vStats] = await Promise.all([
      window.api.listFolders(),
      window.api.listTags(),
      window.api.getVaultLightStats()
    ])
    if (metaSeqRef.current !== seq) return
    setFolders(fList)
    setTags(tList)
    setStats(vStats)
  }, [vaultPath])

  const currentScopeKey = vaultPath
    ? `${vaultPath}|${JSON.stringify(selection)}|${debouncedFilter}`
    : ''

  const refreshNotesList = useCallback(async (): Promise<NoteSummary[]> => {
    if (!vaultPath) return []
    const seq = ++listSeqRef.current
    const scopeKey = `${vaultPath}|${JSON.stringify(selection)}|${debouncedFilter}`
    const isScopeChange = loadedScopeKeyRef.current !== scopeKey
    if (isScopeChange) {
      setNotesLoading(true)
    }
    try {
      const list = await window.api.listNotes({
        folderId: selection.type === 'folder' ? selection.folderId : undefined,
        tagId: selection.type === 'tag' ? selection.tagId : undefined,
        favoritesOnly: selection.type === 'favorites',
        conflictsOnly: selection.type === 'conflicts',
        trashOnly: selection.type === 'trash',
        search: debouncedFilter || undefined,
        sortBy,
        sortDir
      })
      if (listSeqRef.current === seq) {
        loadedScopeKeyRef.current = scopeKey
        setLoadedScope({ key: scopeKey, selection, filter: debouncedFilter })
        setNotes(list)
      }
      return list
    } finally {
      if (listSeqRef.current === seq) setNotesLoading(false)
    }
  }, [vaultPath, selection, debouncedFilter, sortBy, sortDir])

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
      const currentDir = sortDirRef.current
      if (currentSort === 'updated_at' || currentSort === 'title') {
        next.sort((a, b) => compareNotes(a, b, currentSort, currentDir))
      }
      return next
    })
  }, [])

  const patchNoteFlags = useCallback((id: string, flags: Partial<Pick<NoteSummary, 'isPinned' | 'isFavorite' | 'isLocked'>>) => {
    setNotes((previous) => previous.map((note) => note.id === id ? { ...note, ...flags, ...(flags.isLocked ? { summary: '' } : {}) } : note)
      .sort((a, b) => compareNotes(a, b, sortByRef.current, sortDirRef.current)))
  }, [])

  useEffect(() => {
    if (!vaultPath) {
      listSeqRef.current++
      metaSeqRef.current++
      loadedScopeKeyRef.current = ''
      setLoadedScope({ key: '', selection: { type: 'all' }, filter: '' })
      setNotesLoading(true)
      setFolders([])
      setTags([])
      setNotes([])
      setStats(null)
      return
    }
    void refreshMetadata()
    return () => { metaSeqRef.current++ }
  }, [vaultPath, refreshMetadata])

  useEffect(() => {
    if (!vaultPath) return
    void refreshNotesList()
    return () => { listSeqRef.current++ }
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

  const isScopePending = Boolean(vaultPath && loadedScope.key !== currentScopeKey)
  const effectiveNotesLoading = notesLoading || isScopePending

  return {
    folders,
    tags,
    notes,
    notesLoading: effectiveNotesLoading,
    loadedSelection: loadedScope.key ? loadedScope.selection : selection,
    loadedFilter: loadedScope.key ? loadedScope.filter : debouncedFilter,
    isScopePending,
    stats,
    selection,
    setSelection,
    filterText,
    setFilterText,
    sortBy,
    sortDir,
    setSortBy,
    activeListTitle,
    refreshMetadata,
    refreshNotesList,
    patchNoteInList,
    patchNoteFlags
  }
}
