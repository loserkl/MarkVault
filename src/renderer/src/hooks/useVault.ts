import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Note, NoteSummary, Tag, VaultStats } from '@shared/types'

export type NavSelection =
  | { type: 'tree' }
  | { type: 'favorites' }
  | { type: 'conflicts' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string }
  | { type: 'tag'; tagId: string }

/**
 * Decide whether sidebar navigation should change after an import completes.
 * Returns `null` when the user should stay in their current view (in particular,
 * importing into a folder from the File Directory tree MUST stay in `tree` view
 * instead of jumping out to a flat folder/all-notes list).
 */
export function resolvePostImportNav(
  current: NavSelection,
  targetFolderId: string | undefined,
  hasImportedNotes: boolean
): NavSelection | null {
  if (targetFolderId) {
    if (current.type === 'tree') return null
    if (current.type === 'folder' && current.folderId === targetFolderId) return null
    return { type: 'tree' }
  }
  if (hasImportedNotes && (current.type === 'trash' || current.type === 'conflicts')) {
    return { type: 'tree' }
  }
  return null
}

/**
 * Resolve the implicit target folder for "New Note / Import / Template" when
 * `newNoteLocation` is set to "current folder":
 * - Single-folder view: that folder
 * - File Directory tree view: the active non-deleted note's folder (if any)
 * - Other views (Favorites, Tags, Conflicts, Trash): root (`null`)
 */
export function resolveTargetFolderId(
  selection: NavSelection,
  activeNote: { folderId: string | null; isDeleted?: boolean } | null
): string | null {
  if (selection.type === 'folder') return selection.folderId
  if (selection.type === 'tree' && activeNote && !activeNote.isDeleted) {
    return activeNote.folderId
  }
  return null
}

export type NoteSortBy = 'manual' | 'updated_at' | 'created_at' | 'title'
export type NoteSortDir = 'asc' | 'desc'

export function defaultSortDirFor(sortBy: NoteSortBy): NoteSortDir {
  return sortBy === 'title' || sortBy === 'manual' ? 'asc' : 'desc'
}

export function readStoredNoteSort(): { sortBy: NoteSortBy; sortDir: NoteSortDir } {
  try {
    const rawBy = localStorage.getItem('mv:sortBy')
    const rawDir = localStorage.getItem('mv:sortDir')
    const sortBy: NoteSortBy =
      rawBy === 'manual' || rawBy === 'updated_at' || rawBy === 'created_at' || rawBy === 'title'
        ? rawBy
        : 'updated_at'
    if (sortBy === 'manual') return { sortBy: 'manual', sortDir: 'asc' }
    const sortDir: NoteSortDir =
      rawDir === 'asc' || rawDir === 'desc' ? rawDir : defaultSortDirFor(sortBy)
    return { sortBy, sortDir }
  } catch {
    return { sortBy: 'updated_at', sortDir: 'desc' }
  }
}

function compareNotes(
  a: NoteSummary,
  b: NoteSummary,
  sortBy: NoteSortBy,
  sortDir: NoteSortDir
): number {
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
  if (sortBy === 'manual') {
    const aHas = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder)
    const bHas = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder)
    if (aHas && bHas && a.sortOrder !== b.sortOrder) return a.sortOrder! - b.sortOrder!
    if (aHas !== bHas) return aHas ? -1 : 1
    return b.updatedAt - a.updatedAt
  }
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
  const [selection, setSelection] = useState<NavSelection>({ type: 'tree' })
  const [filterText, setFilterText] = useState('')
  const [debouncedFilter, setDebouncedFilter] = useState('')
  const [loadedScope, setLoadedScope] = useState<{
    key: string
    selection: NavSelection
    filter: string
  }>({ key: '', selection: { type: 'tree' }, filter: '' })
  const [sortBy, setSortByState] = useState<NoteSortBy>(() => readStoredNoteSort().sortBy)
  const [sortDir, setSortDirState] = useState<NoteSortDir>(() => readStoredNoteSort().sortDir)

  const listSeqRef = useRef(0)
  const metaSeqRef = useRef(0)
  const loadedScopeKeyRef = useRef('')
  const filterDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const filterTextRef = useRef(filterText)
  filterTextRef.current = filterText
  const sortByRef = useRef(sortBy)
  sortByRef.current = sortBy
  const sortDirRef = useRef(sortDir)
  sortDirRef.current = sortDir

  const setSortBy = useCallback((next: NoteSortBy, explicitDir?: NoteSortDir) => {
    if (next === 'manual') {
      sortByRef.current = 'manual'
      sortDirRef.current = 'asc'
      setSortByState('manual')
      setSortDirState('asc')
      try {
        localStorage.setItem('mv:sortBy', 'manual')
        localStorage.setItem('mv:sortDir', 'asc')
      } catch {
        // ignore storage errors
      }
      return
    }
    if (explicitDir) {
      sortByRef.current = next
      sortDirRef.current = explicitDir
      setSortByState(next)
      setSortDirState(explicitDir)
      try {
        localStorage.setItem('mv:sortBy', next)
        localStorage.setItem('mv:sortDir', explicitDir)
      } catch {
        // ignore storage errors
      }
      return
    }
    if (next === sortByRef.current) {
      const toggled: NoteSortDir = sortDirRef.current === 'asc' ? 'desc' : 'asc'
      sortDirRef.current = toggled
      setSortDirState(toggled)
      try {
        localStorage.setItem('mv:sortDir', toggled)
      } catch {
        // ignore storage errors
      }
    } else {
      const nextDir = defaultSortDirFor(next)
      sortByRef.current = next
      sortDirRef.current = nextDir
      setSortByState(next)
      setSortDirState(nextDir)
      try {
        localStorage.setItem('mv:sortBy', next)
        localStorage.setItem('mv:sortDir', nextDir)
      } catch {
        // ignore storage errors
      }
    }
  }, [])

  useEffect(() => {
    if (filterDebounceTimerRef.current) {
      clearTimeout(filterDebounceTimerRef.current)
      filterDebounceTimerRef.current = null
    }
    const trimmed = filterText.trim()
    if (!trimmed) {
      setDebouncedFilter('')
      return
    }
    filterDebounceTimerRef.current = setTimeout(() => {
      filterDebounceTimerRef.current = null
      setDebouncedFilter(trimmed)
    }, 150)
    return () => {
      if (filterDebounceTimerRef.current) {
        clearTimeout(filterDebounceTimerRef.current)
        filterDebounceTimerRef.current = null
      }
    }
  }, [filterText])

  const commitFilterNow = useCallback((explicitFilter?: string) => {
    if (filterDebounceTimerRef.current) {
      clearTimeout(filterDebounceTimerRef.current)
      filterDebounceTimerRef.current = null
    }
    const trimmed = (explicitFilter !== undefined ? explicitFilter : filterTextRef.current).trim()
    setDebouncedFilter(trimmed)
  }, [])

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

  const trimmedFilter = filterText.trim()
  const currentScopeKey = vaultPath
    ? `${vaultPath}|${JSON.stringify(selection)}|${trimmedFilter}`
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
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.includes('尚未打开笔记仓库')) {
        return []
      }
      throw error
    } finally {
      if (listSeqRef.current === seq) setNotesLoading(false)
    }
  }, [vaultPath, selection, debouncedFilter, sortBy, sortDir])

  // The sidebar uses the last loaded order until the next list query.
  const patchNoteTitle = useCallback(({ id, title }: Pick<Note, 'id' | 'title'>) => {
    setNotes((prev) => {
      const index = prev.findIndex((note) => note.id === id)
      if (index === -1 || prev[index].title === title) return prev
      const next = prev.slice()
      next[index] = { ...prev[index], title }
      if (sortByRef.current === 'title') {
        next.sort((a, b) => compareNotes(a, b, 'title', sortDirRef.current))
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
      if (filterDebounceTimerRef.current !== null) {
        window.clearTimeout(filterDebounceTimerRef.current)
        filterDebounceTimerRef.current = null
      }
      loadedScopeKeyRef.current = ''
      setLoadedScope({ key: '', selection: { type: 'tree' }, filter: '' })
      setFilterText('')
      setDebouncedFilter('')
      setSelection({ type: 'tree' })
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
    if (selection.type === 'tree') return '笔记目录'
    if (selection.type === 'favorites') return '收藏夹'
    if (selection.type === 'conflicts') return '冲突副本'
    if (selection.type === 'trash') return '废纸篓'
    if (selection.type === 'folder') {
      return folders.find((f) => f.id === selection.folderId)?.name || '文件夹'
    }
    if (selection.type === 'tag') {
      return `#${tags.find((t) => t.id === selection.tagId)?.name || '标签'}`
    }
    return '笔记目录'
  }, [selection, folders, tags])

  const isScopePending = Boolean(vaultPath && loadedScope.key !== currentScopeKey)
  const effectiveNotesLoading = notesLoading || isScopePending

  return {
    folders,
    tags,
    notes,
    notesLoading: effectiveNotesLoading,
    loadedSelection: loadedScope.key ? loadedScope.selection : undefined,
    loadedFilter: loadedScope.key ? loadedScope.filter : debouncedFilter,
    isScopePending,
    stats,
    selection,
    setSelection,
    filterText,
    setFilterText,
    commitFilterNow,
    sortBy,
    sortDir,
    setSortBy,
    activeListTitle,
    refreshMetadata,
    refreshNotesList,
    patchNoteTitle,
    patchNoteFlags
  }
}
