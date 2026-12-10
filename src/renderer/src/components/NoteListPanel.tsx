import { FilterChip } from '../ui'
import { NoteMenuItems } from './NoteMenu'
import { ViewStateCache } from '../utils/noteViewState'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  SquarePen,
  ChevronRight,
  Search,
  ArrowUp,
  ArrowDown,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2,
  Check,
  X,
  Pin,
  Star,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  FileText,
  MoreHorizontal,
  Plus,
  FilePlus2,
  Crosshair,
  ChevronsDownUp,
  ChevronsUpDown,
  PanelLeftClose,
  SlidersHorizontal,
  Hash,
  Lock
} from 'lucide-react'
import type {
  Folder,
  NoteSummary,
} from '@shared/types'
import type { NoteSortBy } from '../hooks/useVault'
import { formatRelativeTime } from '../utils/format'
import { usePref } from '../utils/prefs'
import { shortcut } from '../data/shortcuts'
import { resolveTagColor } from '../utils/tagColor'
import * as multi from '../utils/multiSelect'
import { groupNotesByDate } from '../utils/noteGroups'
import { buildFolderHierarchy, getFolderAncestorIds } from '../utils/folders'
import { buildVisibleTreeItems, resolveTreeKeyAction, type TreeNavCursor } from '../utils/treeNav'
import {
  Button,
  EmptyState,
  IconButton,
  Kbd,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu,
  Popover,
  Skeleton,
  TagPill,
  useDelayedLoading,
  useToast,
  useConfirm
} from '../ui'

import type { NoteBatchAction, UnifiedSidebarProps } from './UnifiedSidebar'

const SORT_LABELS: Record<NoteSortBy, string> = {
  updated_at: '按修改时间',
  created_at: '按创建时间',
  title: '按标题排序'
}

type NoteListPanelProps = Omit<UnifiedSidebarProps, 'width' | 'narrowWidth' | 'dragging' | 'onResizeStart' |
  'onSwitchVault' | 'onOpenVaultInOs' |
  'onOpenHelp' | 'onOpenDailyNote' | 'onOpenDailyHub' | 'onOpenVisualCenter' | 'onOpenInsights' | 'onOpenTasks' |
  'pinnedPlugins' | 'onOpenPluginCenter' | 'onOpenPlugin' | 'onToggleWidget' |
  'onOpenSettings' | 'dueReminderCount' | 'pendingReminderCount' | 'onRenameTag' | 'onDeleteTag' |
  'onImportAny' | 'onImportFolder' | 'onImportZipFolder' | 'onManageTags' | 'homeActive' | 'onOpenHome'>

export const NoteListPanel: React.FC<NoteListPanelProps> = React.memo(
  ({
    visible,
    onToggleList,
    onOpenGlobalSearch,
    isMac,
    title,
    folders,
    tags,
    notes,
    notesLoading,
    loadedSelection,
    loadedFilter,
    isScopePending = false,
    onBatchNotes,
    stats,
    selection,
    selectedNoteId,
    filterText,
    sortBy,
    sortDir = 'desc',
    onSelectNav,
    onFilterTextChange,
    onSortByChange,
    onSelectNote,
    onFocusEditor,
    onCreateNote,
    onOpenTemplates,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onTogglePin,
    onToggleFavorite,
    onToggleLock,
    onDuplicateNote,
    onCopyWikiLink,
    onSaveAsTemplate,
    onMoveNoteToFolder,
    onMoveNotePicker,
    onSetNoteReminder,
    onDropFilesToFolder,
    onDeleteNote,
    onRestoreNote,
    onEmptyTrash,
    emptyingTrash = false,
  }) => {
    const confirm = useConfirm()
    const toast = useToast()
    const showSkeleton = useDelayedLoading(notesLoading)
    const [listMode, setListMode] = usePref('listMode')
    const [multiSelection, setMultiSelection] = useState(multi.clear)
    const [batchBusy, setBatchBusy] = useState(false)
    const batchLock = useRef(false)
    const [batchPopup, setBatchPopup] = useState<{ type: 'move' | 'tag'; anchor: HTMLButtonElement } | null>(null)
    const [batchTag, setBatchTag] = useState('')
    useEffect(() => {
      setMultiSelection(multi.clear())
      setBatchPopup(null)
    }, [selection, filterText])

    const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>(() => {
      try {
        const raw = localStorage.getItem('mv:expandedFolders')
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>
        }
      } catch {
        // ignore storage errors
      }
      return {}
    })
    const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined)
    const [newFolderName, setNewFolderName] = useState('')
    const [renamingId, setRenamingId] = useState<string | null>(null)
    const [renameText, setRenameText] = useState('')
    const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
    const [dragOverRoot, setDragOverRoot] = useState(false)
    const dragExpandTimer = useRef<number | null>(null)
    const dragFolder = useRef<string | null>(null)
    const clearDrag = useCallback(() => { if (dragExpandTimer.current !== null) window.clearTimeout(dragExpandTimer.current); dragExpandTimer.current = null; dragFolder.current = null; setDragOverFolderId(null); setDragOverRoot(false) }, [])
    useEffect(() => { window.addEventListener('dragend', clearDrag); return () => { window.removeEventListener('dragend', clearDrag); if (dragExpandTimer.current !== null) window.clearTimeout(dragExpandTimer.current) } }, [clearDrag])

    const [composeMenuOpen, setComposeMenuOpen] = useState(false)
    const [sortMenuOpen, setSortMenuOpen] = useState(false)
    const [ctxMenu, setCtxMenu] = useState<{ note: NoteSummary; x: number; y: number } | null>(null)
    const [folderCtxMenu, setFolderCtxMenu] = useState<{
      folder: Folder
      x: number
      y: number
    } | null>(null)

    const composeBtnRef = useRef<HTMLButtonElement | null>(null)
    const sortBtnRef = useRef<HTMLButtonElement | null>(null)
    const filterInputRef = useRef<HTMLInputElement | null>(null)
    const scrollAreaRef = useRef<HTMLDivElement | null>(null)
    const scrollStates = useRef(new ViewStateCache<number>())
    const listViewKey = useMemo(() => JSON.stringify(selection), [selection])
    const listViewKeyRef = useRef(listViewKey)
    listViewKeyRef.current = listViewKey
    const notesLoadingRef = useRef(notesLoading)
    notesLoadingRef.current = notesLoading
    useLayoutEffect(() => {
      if (!notesLoading && scrollAreaRef.current) scrollAreaRef.current.scrollTop = scrollStates.current.get(listViewKey) ?? 0
    }, [listViewKey, notesLoading])
    useEffect(() => {
      const el = scrollAreaRef.current
      if (!el) return
      let rafId: number | null = null
      const onScroll = () => {
        if (notesLoadingRef.current || rafId !== null) return
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          if (!notesLoadingRef.current && scrollAreaRef.current) {
            scrollStates.current.set(listViewKeyRef.current, scrollAreaRef.current.scrollTop)
          }
        })
      }
      el.addEventListener('scroll', onScroll, { passive: true })
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId)
        el.removeEventListener('scroll', onScroll)
      }
    }, [])
    const [locateRequest, setLocateRequest] = useState(0)

    useEffect(() => {
      try {
        localStorage.setItem('mv:expandedFolders', JSON.stringify(expandedFolders))
      } catch {
        // ignore storage quota errors
      }
    }, [expandedFolders])

    const displaySelection = isScopePending && loadedSelection ? loadedSelection : selection
    const displayFilter = loadedFilter !== undefined ? loadedFilter : filterText
    const scopeAnimKey = `${displaySelection.type}:${'folderId' in displaySelection ? displaySelection.folderId : 'tagId' in displaySelection ? displaySelection.tagId : ''}`
    const prevScopeAnimKeyRef = useRef(scopeAnimKey)
    const scopeAnimParityRef = useRef<'a' | 'b' | undefined>(undefined)
    if (prevScopeAnimKeyRef.current !== scopeAnimKey) {
      scopeAnimParityRef.current = scopeAnimParityRef.current === 'a' ? 'b' : 'a'
      prevScopeAnimKeyRef.current = scopeAnimKey
    }
    const isTrashView = displaySelection.type === 'trash'
    const isTreeView = displaySelection.type === 'tree' && !displayFilter.trim()

    const showQuickFilters = selection.type !== 'tree' && selection.type !== 'trash' && selection.type !== 'conflicts'
    const [quickFilter, setQuickFilter] = useState('all')
    const [groupDate, setGroupDate] = useState(() => new Date().setHours(0, 0, 0, 0))
    useEffect(() => setQuickFilter('all'), [selection])
    useEffect(() => setMultiSelection(multi.clear()), [quickFilter])
    useEffect(() => {
      if (!visible) return
      let timer: number | null = null
      const update = () => {
        if (!document.hidden) setGroupDate(new Date().setHours(0, 0, 0, 0))
      }
      const syncTimer = () => {
        if (timer !== null) {
          window.clearInterval(timer)
          timer = null
        }
        if (document.hidden) return
        update()
        timer = window.setInterval(update, 60_000)
      }
      syncTimer()
      window.addEventListener('focus', update)
      document.addEventListener('visibilitychange', syncTimer)
      return () => {
        if (timer !== null) window.clearInterval(timer)
        window.removeEventListener('focus', update)
        document.removeEventListener('visibilitychange', syncTimer)
      }
    }, [visible])

    const quickTags = useMemo(() => tags
      .filter(tag => (tag.noteCount ?? 0) > 0)
      .sort((a, b) => (b.noteCount ?? 0) - (a.noteCount ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 3), [tags])
    const effectiveQuickFilter = showQuickFilters && (quickFilter === 'pinned' || quickTags.some(tag => `tag:${tag.id}` === quickFilter)) ? quickFilter : 'all'
    const displayedNotes = useMemo(() => {
      if (effectiveQuickFilter === 'all') return notes
      if (effectiveQuickFilter === 'pinned') return notes.filter(note => note.isPinned)
      return notes.filter(note => note.tags.some(tag => `tag:${tag.id}` === effectiveQuickFilter))
    }, [notes, effectiveQuickFilter])
    const groupedNotes = useMemo(() => sortBy === 'title'
      ? [{ id: 'all', label: '', notes: displayedNotes }]
      : groupNotesByDate(displayedNotes, groupDate, sortBy), [displayedNotes, groupDate, sortBy])

    const folderHierarchy = useMemo(() => buildFolderHierarchy(folders), [folders])

    // O(N) indexed tree data structures (skips full tree map & subtree recursion in flat-list views!)
    const {
      childrenByParent,
      notesByFolder,
      folderNameById,
      subtreeNoteCounts,
      visibleOrderedNotes,
      visibleTreeItems
    } = useMemo(() => {
      const nameMap = new Map<string, string>()
      for (const f of folders) nameMap.set(f.id, f.name)

      if (!isTreeView) {
        const ordered: NoteSummary[] = []
        for (const group of groupedNotes) ordered.push(...group.notes)
        return {
          childrenByParent: new Map<string | null, Folder[]>(),
          notesByFolder: new Map<string | null, NoteSummary[]>(),
          folderNameById: nameMap,
          subtreeNoteCounts: new Map<string, number>(),
          visibleOrderedNotes: ordered,
          visibleTreeItems: [] as ReturnType<typeof buildVisibleTreeItems>
        }
      }

      const folderIdSet = new Set(folders.map((f) => f.id))
      const childMap = new Map<string | null, Folder[]>()

      for (const f of folders) {
        const pid = f.parentId && folderIdSet.has(f.parentId) ? f.parentId : null
        const arr = childMap.get(pid)
        if (arr) arr.push(f)
        else childMap.set(pid, [f])
      }

      const noteMap = new Map<string | null, NoteSummary[]>()
      for (const n of notes) {
        const fid = n.folderId && folderIdSet.has(n.folderId) ? n.folderId : null
        const arr = noteMap.get(fid)
        if (arr) arr.push(n)
        else noteMap.set(fid, [n])
      }

      const counts = new Map<string, number>()
      const computeCount = (fid: string): number => {
        const cached = counts.get(fid)
        if (cached !== undefined) return cached
        let total = noteMap.get(fid)?.length ?? 0
        for (const child of childMap.get(fid) ?? []) {
          total += computeCount(child.id)
        }
        counts.set(fid, total)
        return total
      }
      for (const f of folders) computeCount(f.id)

      // Exact top-to-bottom visible note order for keyboard ArrowUp/ArrowDown navigation
      const ordered: NoteSummary[] = []
      const walk = (parentId: string | null) => {
        for (const folder of childMap.get(parentId) ?? []) {
          const isExp = expandedFolders[folder.id] ?? true
          if (isExp) {
            walk(folder.id)
            for (const n of noteMap.get(folder.id) ?? []) {
              ordered.push(n)
            }
          }
        }
      }
      walk(null)
      for (const n of noteMap.get(null) ?? []) {
        ordered.push(n)
      }

      const treeItems = buildVisibleTreeItems(childMap, noteMap, expandedFolders)

      return {
        childrenByParent: childMap,
        notesByFolder: noteMap,
        folderNameById: nameMap,
        subtreeNoteCounts: counts,
        visibleOrderedNotes: ordered,
        visibleTreeItems: treeItems
      }
    }, [folders, notes, expandedFolders, isTreeView, groupedNotes])


    const toggleFolderExpand = (id: string) => {
      setExpandedFolders((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }))
    }

    const expandFolder = useCallback((id: string) => {
      setExpandedFolders((prev) => (prev[id] === true ? prev : { ...prev, [id]: true }))
    }, [])

    const collapseFolder = useCallback((id: string) => {
      setExpandedFolders((prev) => (prev[id] === false ? prev : { ...prev, [id]: false }))
    }, [])

    const allFoldersCollapsed = useMemo(
      () => folders.length > 0 && folders.every((f) => (expandedFolders[f.id] ?? true) === false),
      [folders, expandedFolders]
    )

    const toggleAllFolders = () => {
      const nextExpanded = allFoldersCollapsed
      const next: Record<string, boolean> = {}
      for (const f of folders) next[f.id] = nextExpanded
      setExpandedFolders(next)
    }

    const selectedSummary = notes.find((n) => n.id === selectedNoteId)
    const selectedFolderId = selectedSummary?.folderId
    const selectedInList = Boolean(selectedSummary)

    const locateActiveNote = () => {
      if (!isTreeView) onSelectNav({ type: 'tree' })
      setLocateRequest((request) => request + 1)
    }

    const foldersRef = useRef(folders)
    foldersRef.current = folders

    // Reveal notes opened from global search, tabs, links, or the explicit locate action.
    useEffect(() => {
      if (!visible || !isTreeView || !selectedNoteId || !selectedInList) return
      if (selectedFolderId) {
        const ancestors = getFolderAncestorIds(foldersRef.current, selectedFolderId)
        setExpandedFolders((prev) => {
          if (!ancestors.some((id) => prev[id] === false)) return prev
          const next = { ...prev }
          for (const id of ancestors) next[id] = true
          return next
        })
      }
      const timer = window.setTimeout(() => {
        scrollAreaRef.current
          ?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(selectedNoteId)}"]`)
          ?.scrollIntoView({ block: 'nearest' })
      }, 240)
      return () => window.clearTimeout(timer)
    }, [visible, isTreeView, selectedNoteId, selectedFolderId, selectedInList, locateRequest])

    const submitCreateFolder = async () => {
      if (creatingParentId === undefined) return
      const trimmed = newFolderName.trim()
      if (trimmed) {
        await onCreateFolder(trimmed, creatingParentId)
        if (creatingParentId) expandFolder(creatingParentId)
      }
      setCreatingParentId(undefined)
      setNewFolderName('')
    }

    const submitRename = async () => {
      if (!renamingId) return
      const trimmed = renameText.trim()
      if (trimmed) {
        await onRenameFolder(renamingId, trimmed)
      }
      setRenamingId(null)
      setRenameText('')
    }

    const visibleIds = useMemo(() => visibleOrderedNotes.map((note) => note.id), [visibleOrderedNotes])
    const selectedRows = visibleOrderedNotes.filter((note) => multiSelection.ids.has(note.id))
    const [keyboardNoteId, setKeyboardNoteId] = useState<string | null>(null)
    const [keyboardFolderId, setKeyboardFolderId] = useState<string | null>(null)
    const [kbNav, setKbNav] = useState(false)
    useEffect(() => {
      setKeyboardNoteId(null)
      setKeyboardFolderId(null)
    }, [selection])

    const runBatch = async (action: NoteBatchAction, rows = selectedRows) => {
      if (!rows.length || batchLock.current) return
      batchLock.current = true
      try {
        setBatchPopup(null)
        setBatchBusy(true)
        await onBatchNotes(rows.map((note) => note.id), action)
        setMultiSelection(multi.clear())
      } catch (error) {
        toast({ kind: 'error', message: `批量操作失败：${error instanceof Error ? error.message : String(error)}，请重试` })
      } finally {
        batchLock.current = false
        setBatchBusy(false)
      }
    }

    const selectRow = (event: React.MouseEvent, id: string) => {
      scrollAreaRef.current?.focus({ preventScroll: true })
      setKeyboardFolderId(null)
      setKeyboardNoteId(id)
      if (!isTrashView && !event.altKey && (event.metaKey || event.ctrlKey)) {
        setMultiSelection((previous) => {
          const anchor = previous.anchor
          const initial = previous.ids.size || !anchor || anchor === id || !visibleIds.includes(anchor)
            ? previous
            : { ...previous, ids: new Set([anchor]) }
          return multi.toggle(initial, id)
        })
      } else if (!isTrashView && event.shiftKey) {
        setMultiSelection((previous) => multi.range({ ...previous, anchor: previous.anchor ?? selectedNoteId }, visibleIds, id))
      } else {
        setMultiSelection({ ...multi.clear(), anchor: id })
        onSelectNote(id)
      }
    }

    const handleFolderDrop = async (e: React.DragEvent, folderId: string | null) => {
      e.preventDefault()
      e.stopPropagation()
      clearDrag()
      const draggedNoteId = e.dataTransfer.getData('application/x-markvault-note')
      if (draggedNoteId) {
        if (selectedRows.length > 1 && multiSelection.ids.has(draggedNoteId)) {
          await runBatch({ type: 'move', folderId })
        } else {
          await onMoveNoteToFolder(draggedNoteId, folderId)
        }
        if (folderId) expandFolder(folderId)
        return
      }
      const files = Array.from(e.dataTransfer.files)
      const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
      if (paths.length > 0) {
        await onDropFilesToFolder(paths, folderId)
        if (folderId) expandFolder(folderId)
      }
    }

    const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      const arrowKey =
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight'
          ? event.key
          : null
      if (event.target instanceof Element) {
        if (event.target.closest('input, textarea')) return
        const btn = event.target.closest('button, [role=button]')
        if (btn && !(arrowKey && btn.hasAttribute('data-folder-toggle'))) return
      }
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (!isTrashView && mod && key === 'a') {
        event.preventDefault()
        setMultiSelection(multi.selectAll(visibleIds))
        return
      }
      if (key === 'escape' && multiSelection.ids.size) {
        event.preventDefault()
        setMultiSelection(multi.clear())
        return
      }
      if (isTreeView && visibleTreeItems.length > 0) {
        if (arrowKey) {
          setKbNav(true)
          const currentCursor: TreeNavCursor | null = keyboardFolderId
            ? { kind: 'folder', id: keyboardFolderId }
            : (keyboardNoteId ?? selectedNoteId)
              ? { kind: 'note', id: (keyboardNoteId ?? selectedNoteId)! }
              : null
          const action = resolveTreeKeyAction(visibleTreeItems, currentCursor, arrowKey)
          if (action.type !== 'none') {
            event.preventDefault()
            if (document.activeElement !== scrollAreaRef.current) {
              scrollAreaRef.current?.focus({ preventScroll: true })
            }
            if (action.type === 'expand') {
              expandFolder(action.folderId)
            } else if (action.type === 'collapse') {
              collapseFolder(action.folderId)
            } else if (action.target.kind === 'folder') {
              setKeyboardFolderId(action.target.id)
              setKeyboardNoteId(null)
              scrollAreaRef.current
                ?.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(action.target.id)}"]`)
                ?.scrollIntoView({ block: 'nearest' })
            } else {
              setKeyboardFolderId(null)
              setKeyboardNoteId(action.target.id)
              scrollAreaRef.current
                ?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(action.target.id)}"]`)
                ?.scrollIntoView({ block: 'nearest' })
            }
          }
          return
        }
        if (keyboardFolderId) {
          const folder = folders.find((f) => f.id === keyboardFolderId)
          if (!folder) return
          if (key === 'enter' || key === ' ') {
            event.preventDefault()
            toggleFolderExpand(folder.id)
          } else if ((event.shiftKey && key === 'f10') || key === 'contextmenu') {
            event.preventDefault()
            const row = scrollAreaRef.current?.querySelector<HTMLElement>(
              `[data-folder-id="${CSS.escape(folder.id)}"]`
            )
            const bounds = row?.getBoundingClientRect()
            if (bounds) setFolderCtxMenu({ folder, x: bounds.left + 12, y: bounds.bottom })
          }
          return
        }
      }
      const index = visibleIds.indexOf(keyboardNoteId ?? selectedNoteId ?? '')
      const current = visibleOrderedNotes[Math.max(index, 0)]
      if (!current) return
      if ((event.shiftKey && key === 'f10') || key === 'contextmenu') {
        event.preventDefault()
        const row = scrollAreaRef.current?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(current.id)}"]`)
        const bounds = row?.getBoundingClientRect()
        if (bounds) setCtxMenu({ note: current, x: bounds.left + 12, y: bounds.bottom })
      } else if (key === 'arrowdown' || key === 'arrowup') {
        event.preventDefault()
        setKbNav(true)
        const step = key === 'arrowdown' ? 1 : -1
        const next = visibleOrderedNotes[Math.max(0, Math.min(visibleIds.length - 1, index + step))]
        setKeyboardNoteId(next.id)
        if (!selectedRows.length) onSelectNote(next.id)
        scrollAreaRef.current
          ?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(next.id)}"]`)
          ?.scrollIntoView({ block: 'nearest' })
      } else if (key === 'enter' || key === ' ') {
        event.preventDefault()
        setMultiSelection(multi.clear())
        onSelectNote(current.id, key === 'enter' && !mod)
        if (key === 'enter') onFocusEditor()
      } else if (!isTrashView && (key === 'backspace' || key === 'delete')) {
        event.preventDefault()
        if (selectedRows.length > 1) void runBatch({ type: 'delete' })
        else onDeleteNote(current)
      } else if (!isTrashView && !mod && key === 'p') {
        event.preventDefault()
        onTogglePin(current)
      } else if (!isTrashView && !mod && key === 's') {
        event.preventDefault()
        onToggleFavorite(current)
      }
    }

    // Crisp Notion / Craft single-row note item inside unified Directory Tree
    const renderTreeNoteRow = (note: NoteSummary) => {
      const isSelected = note.id === selectedNoteId
      return (
        <div
          key={note.id}
          id={`mv-note-option-${note.id}`}
          role="option"
          aria-selected={isSelected || multiSelection.ids.has(note.id)}
          data-kb-cursor={(!keyboardFolderId && (keyboardNoteId ?? selectedNoteId) === note.id) || undefined}
          data-note-id={note.id}
          data-selected={isSelected || multiSelection.ids.has(note.id)}
          data-multi-selected={multiSelection.ids.has(note.id) || undefined}
          title={note.title || '无标题笔记'}
          draggable={!isTrashView}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-markvault-note', note.id)
            e.dataTransfer.effectAllowed = 'move'
            if (selectedRows.length > 1 && multiSelection.ids.has(note.id)) { const image = document.createElement('div'); image.className = 'mv-drag-count'; image.textContent = `${selectedRows.length} 篇笔记`; document.body.append(image); e.dataTransfer.setDragImage(image, 20, 16); requestAnimationFrame(() => image.remove()) }
          }}
          onClick={(event) => selectRow(event, note.id)}
          onDoubleClick={() => onFocusEditor()}
          onContextMenu={(e) => {
            e.preventDefault()
            setCtxMenu({ note, x: e.clientX, y: e.clientY })
          }}
          className="mv-tree-item mv-sidebar-note group relative min-h-[var(--mv-row-h)] py-0.5 px-2.5 rounded-md flex items-center gap-2 cursor-pointer select-none"
        >
          {note.isPinned ? (
            <Pin
              className="w-3.5 h-3.5 text-accent shrink-0 fill-current"
              strokeWidth={1.75}
            />
          ) : note.isConflictCopy ? (
            <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
          ) : (
            <FileText
              className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                isSelected ? 'text-accent' : 'text-tertiary group-hover:text-secondary'
              }`}
              strokeWidth={1.75}
            />
          )}

          <span className={`text-footnote truncate flex-1 ${isSelected ? 'font-semibold' : ''}`}>
            {note.title || '无标题笔记'}
          </span>

          {note.isLocked && (
            <Lock
              className="w-3 h-3 text-accent shrink-0"
              strokeWidth={2}
            />
          )}
          {note.isFavorite && (
            <Star
              className="w-3 h-3 text-warning fill-current shrink-0"
              strokeWidth={1.75}
            />
          )}
          <IconButton
            size="xs"
            type="button"
            label={`更多操作 ${note.title || '无标题笔记'}`}
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 shrink-0 transition-opacity duration-[var(--mv-dur-fast)]"
            onClick={(e) => {
              e.stopPropagation()
              const rect = e.currentTarget.getBoundingClientRect()
              setCtxMenu({ note, x: rect.right, y: rect.bottom + 4 })
            }}
          >
            <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>

        </div>
      )
    }

    // Recursive unified Folder + Note tree branch
    const renderTreeBranch = (parentId: string | null) => {
      const childFolders = childrenByParent.get(parentId) ?? []
      return (
        <>
          {childFolders.map((folder) => {
            const subFolders = childrenByParent.get(folder.id) ?? []
            const folderNotes = notesByFolder.get(folder.id) ?? []
            const totalCount = subtreeNoteCounts.get(folder.id) ?? 0
            const isExp = expandedFolders[folder.id] ?? true
            const isDragTarget = dragOverFolderId === folder.id
            const isEmptyFolder =
              subFolders.length === 0 &&
              folderNotes.length === 0 &&
              creatingParentId !== folder.id

            return (
              <div key={folder.id} className="space-y-0.5">
                {renamingId === folder.id ? (
                  <div className="flex items-center gap-1 py-0.5 px-1">
                    <input
                      autoFocus
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={() => void submitRename()}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') void submitRename()
                        if (e.key === 'Escape') setRenamingId(null)
                      }}
                      className="flex-1 min-w-0 h-7 text-footnote px-2 rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                    />
                    <IconButton
                      label="确认"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void submitRename()}
                    >
                      <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton
                      label="取消"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setRenamingId(null)}
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                ) : (
                  <div
                    data-folder-id={folder.id}
                    data-kb-cursor={keyboardFolderId === folder.id || undefined}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setFolderCtxMenu({ folder, x: e.clientX, y: e.clientY })
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragOverFolderId(folder.id)
                      setDragOverRoot(false)
                      if (dragFolder.current !== folder.id) {
                        if (dragExpandTimer.current !== null) window.clearTimeout(dragExpandTimer.current)
                        dragFolder.current = folder.id
                        dragExpandTimer.current = window.setTimeout(() => expandFolder(folder.id), 600)
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        clearDrag()
                      }
                    }}
                    onDrop={(e) => void handleFolderDrop(e, folder.id)}
                    className={`group relative min-h-[var(--mv-row-h)] py-0.5 px-2 rounded-md flex items-center gap-1.5 cursor-pointer text-footnote select-none transition-colors duration-[var(--mv-dur-fast)] ${
                      isDragTarget
                        ? 'bg-accent-soft outline outline-1 outline-dashed outline-accent text-primary'
                        : 'text-primary/90 hover:bg-subtle'
                    }`}
                  >
                    <button data-composite-row data-folder-toggle
                      type="button"
                      title={folder.name}
                      aria-label={folder.name}
                      aria-expanded={isExp}
                      onKeyDown={(event) => {
                        if (!(event.shiftKey && event.key === 'F10') && event.key !== 'ContextMenu') return
                        event.preventDefault(); event.stopPropagation()
                        const bounds = event.currentTarget.getBoundingClientRect()
                        setFolderCtxMenu({ folder, x: bounds.left, y: bounds.bottom })
                      }}
                      onClick={() => {
                        setKbNav(false)
                        scrollAreaRef.current?.focus({ preventScroll: true })
                        setKeyboardFolderId(folder.id)
                        setKeyboardNoteId(null)
                        toggleFolderExpand(folder.id)
                      }}
                      className="mv-keyboard-focus flex items-center flex-1 min-w-0 gap-1.5 h-full rounded-md text-left"
                    >
                      <ChevronRight className="w-3.5 h-3.5 mv-chevron text-tertiary shrink-0" data-open={isExp} strokeWidth={1.75} />
                      {isExp ? (
                        <FolderOpen className="w-4 h-4 shrink-0 text-accent" strokeWidth={1.75} />
                      ) : (
                        <FolderIcon className="w-4 h-4 shrink-0 text-secondary" strokeWidth={1.75} />
                      )}
                      <span className="truncate flex-1 font-medium">{folder.name}</span>
                    </button>

                    <div className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto flex items-center gap-0.5 rounded-md bg-elevated border border-separator shadow-xs p-0.5 shrink-0">
                      <IconButton
                        size="xs"
                        type="button"
                        nativeTooltip
                        label="在此文件夹新建笔记"
                        onClick={(e) => {
                          e.stopPropagation()
                          expandFolder(folder.id)
                          onCreateNote(folder.id)
                        }}
                      >
                        <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        type="button"
                        nativeTooltip
                        label="更多文件夹操作"
                        onClick={(e) => {
                          e.stopPropagation()
                          const rect = e.currentTarget.getBoundingClientRect()
                          setFolderCtxMenu({ folder, x: rect.left, y: rect.bottom + 4 })
                        }}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>

                    <span className="group-hover:opacity-0 group-focus-within:opacity-0 text-caption tabular-nums text-tertiary pr-1 shrink-0">
                      {totalCount}
                    </span>
                  </div>
                )}

                {(isExp || creatingParentId === folder.id) && (
                  <div className="ml-3.5 pl-2.5 border-l border-separator space-y-0.5 py-0.5 mv-tree-branch-in">
                        {creatingParentId === folder.id && (
                          <div className="flex items-center gap-1 py-0.5">
                            <input
                              autoFocus
                              placeholder="子文件夹名称"
                              value={newFolderName}
                              onChange={(e) => setNewFolderName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                if (e.key === 'Enter') void submitCreateFolder()
                                if (e.key === 'Escape') {
                                  setCreatingParentId(undefined)
                                  setNewFolderName('')
                                }
                              }}
                              onBlur={(e) => {
                                if (e.relatedTarget && e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) return
                                if (newFolderName.trim()) void submitCreateFolder()
                                else setCreatingParentId(undefined)
                              }}
                              className="flex-1 min-w-0 h-7 text-caption px-2 rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                            />
                            <IconButton label="确认" onMouseDown={(e) => e.preventDefault()} onClick={() => void submitCreateFolder()}>
                              <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                            </IconButton>
                            <IconButton
                              label="取消"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setCreatingParentId(undefined)
                                setNewFolderName('')
                              }}
                            >
                              <X className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                            </IconButton>
                          </div>
                        )}

                        {isExp && renderTreeBranch(folder.id)}

                        {isExp && folderNotes.map((n) => renderTreeNoteRow(n))}

                        {isExp && isEmptyFolder && (
                          <Button variant="plain" size="sm"
                            type="button"
                            onClick={() => onCreateNote(folder.id)}
                            className="w-full"
                          >
                            <Plus className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                            <span>新建笔记</span>
                          </Button>
                        )}
                  </div>
                )}
              </div>
            )
          })}
        </>
      )
    }

    const rootNotes = notesByFolder.get(null) ?? []
    const rootFolders = childrenByParent.get(null) ?? []

    const beginCreateFolder = () => {
      onSelectNav({ type: 'tree' })
      setCreatingParentId(null)
      setNewFolderName('')
    }

    return (
        <section className="mv-library-browser min-w-0 flex-1 h-full flex flex-col" aria-label="笔记浏览器">
          <div className="mv-library-header shrink-0">
            <div className={`mv-list-titlebar titlebar-drag ${isMac ? 'is-mac' : ''}`}>
              <h2 className="mv-library-title min-w-0 flex-1 truncate" title={title}>
                {selection.type === 'tree' ? '文件目录' : title}
                <span className="mv-list-count"> {displayedNotes.length}</span>
              </h2>
              <IconButton label="收起侧边栏" shortcut={shortcut('list')} className="titlebar-no-drag" onClick={onToggleList}>
                <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
              <IconButton ref={sortBtnRef} label="筛选与排序" className="titlebar-no-drag" active={sortMenuOpen} onClick={() => setSortMenuOpen(v => !v)}>
                <SlidersHorizontal className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
              <IconButton shortcut={shortcut('newNote')} ref={composeBtnRef} label="新建笔记" className="titlebar-no-drag" onClick={() => onCreateNote()} onContextMenu={e => { e.preventDefault(); setComposeMenuOpen(v => !v) }}>
                <Plus strokeWidth={1.75} />
              </IconButton>
            </div>
            <div className="mv-list-search-wrap">
              <div className="mv-sidebar-search relative flex-1 min-w-0 rounded-md">
                <Search className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                <input
                  ref={filterInputRef}
                  type="text"
                  aria-label="筛选当前列表"
                  value={filterText}
                  onChange={e => onFilterTextChange(e.target.value)}
                  onKeyDown={e => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      if (filterText) onFilterTextChange('')
                      else e.currentTarget.blur()
                    } else if (e.key === 'ArrowDown' && visibleOrderedNotes.length > 0) {
                      e.preventDefault()
                      setKbNav(true)
                      setKeyboardFolderId(null)
                      setKeyboardNoteId(visibleOrderedNotes[0].id)
                      scrollAreaRef.current?.focus({ preventScroll: true })
                      scrollAreaRef.current
                        ?.querySelector<HTMLElement>(
                          `[data-note-id="${CSS.escape(visibleOrderedNotes[0].id)}"]`
                        )
                        ?.scrollIntoView({ block: 'nearest' })
                    } else if (e.key === 'Enter' && visibleOrderedNotes.length > 0) {
                      e.preventDefault()
                      onSelectNote(visibleOrderedNotes[0].id)
                      onFocusEditor()
                    }
                  }}
                  placeholder="筛选当前列表…"
                  className="mv-list-search-input"
                />
                <div className="mv-list-search-actions">
                  {filterText && (
                    <IconButton
                      size="xs"
                      type="button"
                      label="清除搜索"
                      onClick={() => {
                        onFilterTextChange('')
                        filterInputRef.current?.focus()
                      }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </IconButton>
                  )}
                  <IconButton size="xs" type="button" label="打开全库搜索" className="mv-list-global-search" onClick={onOpenGlobalSearch}><Kbd keys={shortcut('search')} isMac={isMac} /></IconButton>
                </div>
              </div>
            </div>
            {showQuickFilters && (
              <div className="mv-list-filters mv-thin-scroll" role="group" aria-label="快速筛选">
                {[{ id: 'all', label: '全部' }, { id: 'pinned', label: '已固定' }, ...quickTags.map(tag => ({ id: `tag:${tag.id}`, label: tag.name }))].map(filter => (
                  <FilterChip key={filter.id} active={effectiveQuickFilter === filter.id} onClick={() => setQuickFilter(filter.id)}>
                    {filter.label}
                  </FilterChip>
                ))}
              </div>
            )}
            {isTreeView && (
              <div className="mv-list-tree-actions">
                <span className="text-caption text-tertiary">文件夹 · {folders.length}</span>
                <div className="flex items-center gap-1">
                  <IconButton label="定位当前笔记" disabled={!selectedNoteId} onClick={locateActiveNote}><Crosshair className="w-3.5 h-3.5" /></IconButton>
                  <IconButton label="新建文件夹" onClick={beginCreateFolder}><FolderPlus className="w-3.5 h-3.5" /></IconButton>
                  <IconButton label={allFoldersCollapsed ? '展开全部文件夹' : '折叠全部文件夹'} disabled={!folders.length} onClick={toggleAllFolders}>
                    {allFoldersCollapsed ? <ChevronsUpDown className="w-3.5 h-3.5" /> : <ChevronsDownUp className="w-3.5 h-3.5" />}
                  </IconButton>
                </div>
              </div>
            )}
            {isTrashView && (notes.length > 0 || (stats?.trashCount ?? 0) > 0) && (
              <div className="mt-2.5 flex items-center justify-between gap-1 px-3 pb-2 text-caption">
                <span className="text-secondary tabular-nums">共 {Math.max(notes.length, stats?.trashCount ?? 0)} 篇已删除笔记</span>
                <Button variant="danger" size="xs" type="button" disabled={emptyingTrash} onClick={onEmptyTrash} className="shrink-0">
                  {emptyingTrash ? '清空中…' : '清空废纸篓'}
                </Button>
              </div>
            )}
          </div>

          {/* Folder tree or filtered note list */}
          <div
            ref={scrollAreaRef}
            tabIndex={0}
            role="listbox"
            aria-label="笔记列表"
            aria-multiselectable={!isTrashView}
            data-kb-nav={kbNav || undefined}
            aria-activedescendant={keyboardNoteId && visibleIds.includes(keyboardNoteId) ? `mv-note-option-${keyboardNoteId}` : selectedNoteId && visibleIds.includes(selectedNoteId) ? `mv-note-option-${selectedNoteId}` : undefined}
            onPointerDown={() => { if (kbNav) setKbNav(false) }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKbNav(false)
            }}
            onDragOver={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect()
              if (event.clientY < bounds.top + 40) event.currentTarget.scrollTop -= 12
              else if (event.clientY > bounds.bottom - 40) event.currentTarget.scrollTop += 12
            }}
            onKeyDown={handleListKeyDown}
            className={`mv-thin-scroll mv-library-list flex-1 min-h-0 overflow-y-auto px-2 pb-3 focus:outline-none transition-opacity duration-150 ${
              isScopePending ? 'opacity-65' : 'opacity-100'
            }`}
          >
            {showSkeleton ? (
              <div className="space-y-2 px-2 pt-2" aria-label="正在加载笔记" aria-busy="true">
                {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-12" />)}
              </div>
            ) : notesLoading && !notes.length ? null : isTreeView ? (
              rootFolders.length === 0 &&
              rootNotes.length === 0 &&
              creatingParentId === undefined ? (
                <EmptyState
                  compact
                  icon={<FileText className="w-7 h-7" strokeWidth={1.75} />}
                  title="暂无笔记"
                  description="新建笔记或创建文件夹来组织知识"
                  actions={
                    <Button variant="primary" size="sm" onClick={() => onCreateNote()}>
                      新建笔记
                    </Button>
                  }
                />
              ) : (
                <div key="tree-view" data-scope-anim={scopeAnimParityRef.current} className="mv-scope-stage space-y-0.5 pt-0.5">
                  {creatingParentId === null && (
                    <div className="flex items-center gap-1 py-0.5 px-1">
                      <input
                        autoFocus
                        placeholder="新文件夹名称"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === 'Enter') void submitCreateFolder()
                          if (e.key === 'Escape') {
                            setCreatingParentId(undefined)
                            setNewFolderName('')
                          }
                        }}
                        onBlur={(e) => {
                          if (e.relatedTarget && e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) return
                          if (newFolderName.trim()) void submitCreateFolder()
                          else {
                            setCreatingParentId(undefined)
                            setNewFolderName('')
                          }
                        }}
                        className="flex-1 min-w-0 h-7 text-footnote px-2 rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                      />
                      <IconButton label="确认" onMouseDown={(e) => e.preventDefault()} onClick={() => void submitCreateFolder()}>
                        <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        label="取消"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setCreatingParentId(undefined)
                          setNewFolderName('')
                        }}
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    </div>
                  )}

                  {/* Unified Folder Branches (expand directly to show subfolders & contained notes) */}
                  {renderTreeBranch(null)}

                  {/* Root Notes Section (also drop target to move notes out of folders back to root) */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragOverFolderId(null)
                      setDragOverRoot(true)
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDragOverRoot(false)
                      }
                    }}
                    onDrop={(e) => void handleFolderDrop(e, null)}
                    className={`rounded-lg transition-colors ${
                      rootFolders.length > 0 ? 'mt-2.5 pt-2 border-t border-separator' : ''
                    } ${dragOverRoot ? 'bg-accent-soft/70 ring-1 ring-accent/50' : ''}`}
                  >
                    {rootFolders.length > 0 && (
                      <div className="mv-sidebar-section group flex items-center justify-between px-2 pb-1 text-caption">
                        <span className="font-medium">
                          根目录{rootNotes.length > 0 ? ` · ${rootNotes.length}` : ''}
                        </span>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity">
                          <IconButton size="xs"
                            type="button"

                            label="新建根文件夹"
                            onClick={() => {
                              setCreatingParentId(null)
                              setNewFolderName('')
                            }}
                          >
                            <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </IconButton>
                          <IconButton size="xs"
                            type="button"

                            label="新建根目录笔记"
                            onClick={() => onCreateNote(null)}
                          >
                            <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </IconButton>
                        </div>
                      </div>
                    )}

                    <div className="space-y-0.5">
                      {rootNotes.map((n) => renderTreeNoteRow(n))}
                    </div>
                  </div>

                </div>
              )
            ) : displayedNotes.length === 0 ? (
              <EmptyState
                compact
                icon={<FileText className="w-7 h-7" strokeWidth={1.75} />}
                title={filterText.trim() ? `没有找到「${filterText.trim()}」`
                  : effectiveQuickFilter !== 'all' ? '没有匹配的笔记'
                  : isTrashView ? '废纸篓是空的'
                  : selection.type === 'favorites' ? '收藏的笔记会出现在这里'
                  : selection.type === 'tag' ? `没有带 ${title} 标签的笔记`
                  : selection.type === 'conflicts' ? '没有同步冲突'
                  : '还没有笔记'}
                actions={filterText.trim() ? (
                  <Button size="sm" onClick={onOpenGlobalSearch}>在全库搜索 <Kbd keys={shortcut('search')} /></Button>
                ) : selection.type === 'all' && effectiveQuickFilter === 'all' ? (
                  <>
                    <Button variant="primary" size="sm" onClick={() => onCreateNote()}>新建笔记</Button>
                    <Button size="sm" onClick={onOpenTemplates}>从模板创建</Button>
                  </>
                ) : undefined}
              />
            ) : (
              <div data-scope-anim={scopeAnimParityRef.current} className="mv-scope-stage pt-0.5">
                {groupedNotes.map(group => (
                  <section key={group.id} className="mv-note-group" aria-label={group.label || '笔记列表'}>
                    {group.label && <h3 className="mv-note-group-heading">{group.id === 'pinned' && <Pin className="w-3 h-3 text-accent" />} {group.label}</h3>}
                    {group.notes.map(note => {
                      const isSelected = note.id === selectedNoteId
                      const folderName = note.folderId ? folderNameById.get(note.folderId) : null
                      const hasSummary = Boolean(note.summary && note.summary.trim())

                      return (
                        <div key={note.id} className="mv-note-item" data-mode={listMode}>
                          <div
                            id={`mv-note-option-${note.id}`}
          role="option"
          aria-selected={isSelected || multiSelection.ids.has(note.id)}
          data-kb-cursor={(!keyboardFolderId && (keyboardNoteId ?? selectedNoteId) === note.id) || undefined}
          data-note-id={note.id}
                            data-selected={isSelected || multiSelection.ids.has(note.id)}
                            data-multi-selected={multiSelection.ids.has(note.id) || undefined}
                            draggable={!isTrashView}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-markvault-note', note.id)
                              e.dataTransfer.effectAllowed = 'move'
            if (selectedRows.length > 1 && multiSelection.ids.has(note.id)) { const image = document.createElement('div'); image.className = 'mv-drag-count'; image.textContent = `${selectedRows.length} 篇笔记`; document.body.append(image); e.dataTransfer.setDragImage(image, 20, 16); requestAnimationFrame(() => image.remove()) }
                            }}
                            onClick={(event) => selectRow(event, note.id)}
                            onDoubleClick={() => onFocusEditor()}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              setCtxMenu({ note, x: e.clientX, y: e.clientY })
                            }}
                            className="mv-sidebar-note mv-note-card relative cursor-pointer select-none"
                            data-mode={listMode}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {note.isPinned && (
                                <Pin
                                  className="w-3 h-3 text-accent shrink-0 fill-current"
                                  strokeWidth={1.75}
                                />
                              )}
                              {note.isConflictCopy && (
                                <AlertTriangle
                                  className="w-3 h-3 text-warning shrink-0"
                                  strokeWidth={1.75}
                                />
                              )}
                              <h3 className="mv-note-card-title truncate flex-1">
                                {note.title || '无标题笔记'}
                              </h3>
                              {note.isLocked && (
                                <Lock
                                  className="w-3 h-3 text-accent shrink-0"
                                  strokeWidth={2}
                                />
                              )}
                              {note.isFavorite && (
                                <Star
                                  className="w-3 h-3 text-warning fill-current shrink-0"
                                  strokeWidth={1.75}
                                />
                              )}
                              <span className="mv-note-card-time shrink-0 tabular-nums text-caption text-tertiary">
                                {isTrashView ? `${formatRelativeTime(note.deletedAt)}删除` : formatRelativeTime(sortBy === 'created_at' ? note.createdAt : note.updatedAt)}
                              </span>
                            </div>

                            <div className="mv-note-row-actions" onClick={(event) => event.stopPropagation()}>
                              {isTrashView ? (
                                <IconButton size="xs" nativeTooltip label="放回原处" onClick={() => onRestoreNote(note.id)}><RotateCcw size={14} /></IconButton>
                              ) : (
                                <>
                                  <IconButton size="xs" nativeTooltip label={note.isPinned ? '取消固定' : '固定笔记'} active={note.isPinned} onClick={() => onTogglePin(note)}><Pin size={14} /></IconButton>
                                  <IconButton size="xs" nativeTooltip label={note.isFavorite ? '取消收藏' : '收藏笔记'} active={note.isFavorite} onClick={() => onToggleFavorite(note)}><Star size={14} /></IconButton>
                                  <IconButton size="xs" nativeTooltip label="更多笔记操作" onClick={(event) => {
                                    const rect = event.currentTarget.getBoundingClientRect()
                                    setCtxMenu({ note, x: rect.left, y: rect.bottom + 4 })
                                  }}><MoreHorizontal size={14} /></IconButton>
                                </>
                              )}
                            </div>
                            {listMode === 'compact' && (note.isLocked || hasSummary || folderName || note.tags.length > 0) && (
                              <div className="mt-1 flex min-w-0 items-center gap-1.5 text-caption text-tertiary">
                                <span className="min-w-0 flex-1 truncate">{note.isLocked ? '内容已锁定' : note.summary || folderName}</span>
                                {note.tags.slice(0, 3).map((tag) => <span key={tag.id} className="mv-tag-dot" aria-label={tag.name} style={{ background: resolveTagColor(tag) }} />)}
                              </div>
                            )}
                            {listMode === 'card' && (note.isLocked || hasSummary) && (
                              <p className="mv-note-card-summary truncate">
                                {note.isLocked ? '内容已锁定' : note.summary}
                              </p>
                            )}

                            {listMode === 'card' && (folderName || note.tags.length > 0) && (
                              <div className="mv-note-card-meta flex items-center gap-1.5 overflow-hidden text-caption">
                                {folderName && (
                                  <span className="mv-note-card-chip inline-flex items-center gap-1 truncate max-w-[112px]">
                                    <FolderIcon className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                                    <span className="truncate">{folderName}</span>
                                  </span>
                                )}
                                {note.tags.slice(0, 2).map((t) => (
                                  <TagPill key={t.id} tag={t} />
                                ))}
                              </div>
                            )}
                          </div>

                        </div>
                      )
                    })}
                  </section>
                ))}
              </div>
            )}
          </div>

        {selectedRows.length >= 2 && !isTrashView && (
          <div className="mv-batch-bar" role="toolbar" aria-label="批量操作" aria-busy={batchBusy}>
            <span className="min-w-0 flex-1 truncate text-caption">{batchBusy ? '处理中…' : `已选 ${selectedRows.length} 篇`}</span>
            <IconButton size="xs" label="批量移动" disabled={batchBusy} onClick={(event) => setBatchPopup({ type: 'move', anchor: event.currentTarget })}><FolderIcon size={15} /></IconButton>
            <IconButton size="xs" label="批量加标签" disabled={batchBusy} onClick={(event) => {
              setBatchTag('')
              setBatchPopup({ type: 'tag', anchor: event.currentTarget })
            }}><Hash size={15} /></IconButton>
            <IconButton size="xs" label="批量固定" disabled={batchBusy} onClick={() => void runBatch({ type: 'pin', value: selectedRows.some((note) => !note.isPinned) })}><Pin size={15} /></IconButton>
            <IconButton size="xs" label="批量收藏" disabled={batchBusy} onClick={() => void runBatch({ type: 'favorite', value: selectedRows.some((note) => !note.isFavorite) })}><Star size={15} /></IconButton>
            <IconButton size="xs" label="批量删除" danger disabled={batchBusy} onClick={() => void runBatch({ type: 'delete' })}><Trash2 size={15} /></IconButton>
            <IconButton size="xs" label="取消多选" disabled={batchBusy} onClick={() => setMultiSelection(multi.clear())}><X size={15} /></IconButton>
          </div>
        )}
        <PortalMenu open={batchPopup?.type === 'move'} anchorEl={batchPopup?.anchor} onClose={() => setBatchPopup(null)}>
          <MenuSection title="移动到文件夹" />
          <MenuItem label="根目录" onSelect={() => void runBatch({ type: 'move', folderId: null })} />
          {folderHierarchy.map(({ folder, pathLabel }) => <MenuItem key={folder.id} label={pathLabel} onSelect={() => void runBatch({ type: 'move', folderId: folder.id })} />)}
        </PortalMenu>
        <Popover label="为所选笔记添加标签" open={batchPopup?.type === 'tag'} anchorEl={batchPopup?.anchor} onClose={() => setBatchPopup(null)}>
          <form className="flex flex-col gap-2 p-1" onSubmit={(event) => {
            event.preventDefault()
            if (batchTag.trim()) void runBatch({ type: 'tag', name: batchTag.trim() })
          }}>
            <input className="mv-pref-input w-full" list="mv-batch-tags" value={batchTag} aria-label="标签名称" placeholder="选取或新建标签" onChange={(event) => setBatchTag(event.target.value)} />
            <datalist id="mv-batch-tags">{tags.map((tag) => <option key={tag.id} value={tag.name} />)}</datalist>
            <Button type="submit" variant="primary" size="sm" disabled={!batchTag.trim()}>添加标签</Button>
          </form>
        </Popover>

        {/* Portal: Compose / Folder / Template / Import Menu */}
        <PortalMenu
          open={composeMenuOpen}
          anchorEl={composeBtnRef.current}
          align="right"
          widthClass="w-56"
          onClose={() => setComposeMenuOpen(false)}
        >
          <MenuItem
            icon={<SquarePen className="w-4 h-4" strokeWidth={1.75} />}
            label="新建空白笔记"
            shortcut="Mod+N"
            onSelect={() => onCreateNote()}
          />
          <MenuItem
            icon={<FolderPlus className="w-4 h-4" strokeWidth={1.75} />}
            label="新建文件夹"
            onSelect={beginCreateFolder}
          />
          <MenuItem
            icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
            label="从模板新建…"
            onSelect={onOpenTemplates}
          />
        </PortalMenu>

        {/* Portal: Sort Menu (supports Asc/Desc toggling on re-click) */}
        <PortalMenu
          open={sortMenuOpen}
          anchorEl={sortBtnRef.current}
          align="right"
          widthClass="w-44"
          onClose={() => setSortMenuOpen(false)}
        >
          <MenuItem icon={<Crosshair className="w-4 h-4" />} label="定位当前笔记" disabled={!selectedNoteId} onSelect={locateActiveNote} />
          <MenuSeparator />
          <MenuSection title="列表显示" />
          {([{ id: 'card', label: '卡片' }, { id: 'compact', label: '紧凑' }, { id: 'title', label: '仅标题' }] as const).map(({ id, label }) => (
            <MenuItem key={id} label={label} checked={listMode === id} onSelect={() => setListMode(id)} />
          ))}
          <MenuSeparator />
          <MenuSection title="排序方式（再点切换升降序）" />
          {(['updated_at', 'created_at', 'title'] as const).map((key) => {
            const active = sortBy === key
            return (
              <button
                key={key}
                type="button"
                role="menuitem"
                onClick={() => {
                  onSortByChange(key)
                  setSortMenuOpen(false)
                }}
                className={`mv-menu-row w-full text-left flex items-center gap-2 select-none ${
                  active
                    ? 'bg-accent-soft text-accent font-medium focus-visible:bg-accent-soft'
                    : 'text-primary hover:bg-subtle focus-visible:bg-subtle'
                }`}
              >
                <span className="flex-1 truncate text-footnote">{SORT_LABELS[key]}</span>
                {active && (
                  <span className="inline-flex items-center gap-0.5 text-caption shrink-0">
                    {sortDir === 'asc' ? (
                      <>
                        <ArrowUp className="w-3 h-3" strokeWidth={2} />
                        <span>升序</span>
                      </>
                    ) : (
                      <>
                        <ArrowDown className="w-3 h-3" strokeWidth={2} />
                        <span>降序</span>
                      </>
                    )}
                  </span>
                )}
              </button>
            )
          })}
        </PortalMenu>

        {/* Portal: Note Right-Click Context Menu */}
        <PortalMenu
          open={Boolean(ctxMenu)}
          point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
          widthClass="w-52"
          onClose={() => setCtxMenu(null)}
        >
          {ctxMenu &&
            (isTrashView ? (
              <MenuItem
                icon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
                label="放回原处"
                onSelect={() => onRestoreNote(ctxMenu.note.id)}
              />
            ) : selectedRows.length > 1 && multiSelection.ids.has(ctxMenu.note.id) ? (
              <>
                <MenuSection title={`已选 ${selectedRows.length} 篇`} />
                <MenuItem label="批量移动" onSelect={() => { const anchor = document.querySelector<HTMLButtonElement>('.mv-batch-bar button[aria-label="批量移动"]'); if (anchor) setBatchPopup({type:'move', anchor}) }} />
                <MenuItem label="批量加标签" onSelect={() => { const anchor = document.querySelector<HTMLButtonElement>('.mv-batch-bar button[aria-label="批量加标签"]'); if (anchor) { setBatchTag(''); setBatchPopup({type:'tag', anchor}) } }} />
                <MenuItem label="批量固定" onSelect={() => void runBatch({ type:'pin', value:selectedRows.some((note) => !note.isPinned) })} />
                <MenuItem label="批量收藏" onSelect={() => void runBatch({ type:'favorite', value:selectedRows.some((note) => !note.isFavorite) })} />
                <MenuSeparator />
                <MenuItem label="批量删除" danger onSelect={() => void runBatch({type:'delete'})} />
              </>
            ) : (
              <NoteMenuItems note={ctxMenu.note} context={{
                open: () => onSelectNote(ctxMenu.note.id, true),
                openInTab: () => onSelectNote(ctxMenu.note.id),
                pin: () => onTogglePin(ctxMenu.note),
                favorite: () => onToggleFavorite(ctxMenu.note),
                toggleLock: onToggleLock ? () => onToggleLock(ctxMenu.note) : undefined,
                copyLink: onCopyWikiLink ? () => onCopyWikiLink(ctxMenu.note) : undefined,
                duplicate: () => onDuplicateNote(ctxMenu.note.id),
                saveTemplate: onSaveAsTemplate ? () => onSaveAsTemplate(ctxMenu.note.id) : undefined,
                move: onMoveNotePicker ? () => {
                  const row = scrollAreaRef.current?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(ctxMenu.note.id)}"]`)
                  if (row) onMoveNotePicker(ctxMenu.note, row)
                } : undefined,
                remind: onSetNoteReminder ? () => onSetNoteReminder(ctxMenu.note.id) : undefined,
                remove: () => onDeleteNote(ctxMenu.note)
              }} />
            ))}
        </PortalMenu>

        {/* Portal: Folder Right-Click / More Context Menu */}
        <PortalMenu
          open={Boolean(folderCtxMenu)}
          point={folderCtxMenu ? { x: folderCtxMenu.x, y: folderCtxMenu.y } : null}
          widthClass="w-48"
          onClose={() => setFolderCtxMenu(null)}
        >
          {folderCtxMenu && (
            <>
              <MenuItem
                icon={<FilePlus2 className="w-4 h-4" strokeWidth={1.75} />}
                label="在此新建笔记"
                onSelect={() => {
                  expandFolder(folderCtxMenu.folder.id)
                  onCreateNote(folderCtxMenu.folder.id)
                }}
              />
              <MenuItem
                icon={<FolderPlus className="w-4 h-4" strokeWidth={1.75} />}
                label="新建子文件夹"
                onSelect={() => {
                  expandFolder(folderCtxMenu.folder.id)
                  setCreatingParentId(folderCtxMenu.folder.id)
                  setNewFolderName('')
                }}
              />
              <MenuItem
                icon={<Pencil className="w-4 h-4" strokeWidth={1.75} />}
                label="重命名文件夹"
                onSelect={() => {
                  setRenamingId(folderCtxMenu.folder.id)
                  setRenameText(folderCtxMenu.folder.name)
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={
                  allFoldersCollapsed ? (
                    <ChevronsUpDown className="w-4 h-4" strokeWidth={1.75} />
                  ) : (
                    <ChevronsDownUp className="w-4 h-4" strokeWidth={1.75} />
                  )
                }
                label={allFoldersCollapsed ? '展开全部文件夹' : '折叠全部文件夹'}
                onSelect={toggleAllFolders}
              />
              <MenuSeparator />
              <MenuItem
                icon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
                label="删除文件夹"
                danger
                onSelect={() => {
                  const target = folderCtxMenu.folder
                  void confirm({
                    title: `删除文件夹「${target.name}」？`,
                    message: '此文件夹下的笔记将移到废纸篓，之后可在废纸篓中恢复。',
                    confirmText: '删除文件夹',
                    destructive: true
                  }).then((ok) => {
                    if (ok) void onDeleteFolder(target.id)
                  })
                }}
              />
            </>
          )}
        </PortalMenu>
      </section>
    )
  }
)

NoteListPanel.displayName = 'NoteListPanel'
