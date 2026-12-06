import { useCallback, useEffect, useState } from 'react'
import type { Folder, NoteSummary, Tag, VaultStats } from '@shared/types'

export type NavSelection =
  | { type: 'all' }
  | { type: 'favorites' }
  | { type: 'conflicts' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string }
  | { type: 'tag'; tagId: string }

export type NoteSortBy = 'updated_at' | 'created_at' | 'title'

export function useVault(vaultPath: string | null) {
  const [folders, setFolders] = useState<Folder[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [stats, setStats] = useState<VaultStats | null>(null)
  const [selection, setSelection] = useState<NavSelection>({ type: 'all' })
  const [filterText, setFilterText] = useState('')
  const [sortBy, setSortBy] = useState<NoteSortBy>('updated_at')

  const refreshMetadata = useCallback(async () => {
    if (!vaultPath) return
    const [fList, tList, vStats] = await Promise.all([
      window.api.listFolders(),
      window.api.listTags(),
      window.api.getVaultStats()
    ])
    setFolders(fList)
    setTags(tList)
    setStats(vStats)
  }, [vaultPath])

  const refreshNotesList = useCallback(async (): Promise<NoteSummary[]> => {
    if (!vaultPath) return []
    const list = await window.api.listNotes({
      folderId: selection.type === 'folder' ? selection.folderId : undefined,
      tagId: selection.type === 'tag' ? selection.tagId : undefined,
      favoritesOnly: selection.type === 'favorites',
      conflictsOnly: selection.type === 'conflicts',
      trashOnly: selection.type === 'trash',
      search: filterText.trim() || undefined,
      sortBy
    })
    setNotes(list)
    return list
  }, [vaultPath, selection, filterText, sortBy])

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

  const activeListTitle = (() => {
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
  })()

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
    refreshNotesList
  }
}
