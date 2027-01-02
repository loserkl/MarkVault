import { FilterChip } from '../ui'
import { NoteMenuItems } from './NoteMenu'
import { ViewStateCache } from '../utils/noteViewState'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Search,
  Folder as FolderIcon,
  FolderInput,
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
  FileText,
  MoreHorizontal,
  Plus,
  FilePlus2,
  Crosshair,
  ChevronsDownUp,
  ChevronsUpDown,
  PanelLeftClose,
  Hash,
  Lock,
  ShieldCheck,
  Upload,
  ClipboardCopy,
  ClipboardPaste,
  FileArchive
} from 'lucide-react'
import type {
  Folder,
  NoteSummary,
} from '@shared/types'
import { shortcut } from '../data/shortcuts'
import { isWorkspaceOverlayOpen } from '../hooks/useHotkeys'
import * as multi from '../utils/multiSelect'
import { groupNotesByDate } from '../utils/noteGroups'
import { formatRelativeTime } from '../utils/format'
import { buildFolderHierarchy, getFolderAncestorIds } from '../utils/folders'
import {
  buildSortedFolderOrderGroups,
  buildVisibleTreeItems,
  computeReorderedSiblingIds,
  computeSwappedSiblingIds,
  getSiblingMoveBounds,
  resolveDropPosition,
  resolveTreeKeyAction,
  type DropPosition,
  type FolderDropPosition,
  type TreeNavCursor
} from '../utils/treeNav'
import { SearchEnterGuard } from '../utils/searchCommitGuard'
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
  useDelayedLoading,
  useToast,
  useConfirm
} from '../ui'

import type { NoteBatchAction, UnifiedSidebarProps } from './UnifiedSidebar'

type NoteListPanelProps = Omit<UnifiedSidebarProps, 'width' | 'narrowWidth' | 'dragging' | 'onResizeStart' | 'onResizeStep' |
  'onSwitchVault' | 'onOpenVaultInOs' |
  'onOpenDailyNote' | 'onOpenDailyHub' | 'plugins' | 'onOpenPluginCenter' | 'onOpenPlugin' |
  'onOpenSettings' | 'dueReminderCount' | 'pendingReminderCount' | 'onRenameTag' | 'onDeleteTag' |
  'onManageTags' | 'homeActive' | 'onOpenHome'>

const NARROW_NOTE_LIST_BREAKPOINT = 280
const COMPACT_NOTE_LIST_BREAKPOINT = 215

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
    onCommitFilterNow,
    onSortByChange,
    onReorderNotes,
    onReorderFolders,
    onSortFoldersByName,
    onSelectNote,
    onOpenNoteBeside,
    onFocusEditor,
    onCreateNote,
    onCreateSecretNote,
    onOpenTemplates,
    onImportFiles,
    onImportFolder,
    onCreateFolder,
    onRenameFolder,
    onMoveFolder,
    onDeleteFolder,
    onExportFolderZip,
    onRenameNote,
    onLocateNoteInTree,
    locateNoteRequest,
    onTogglePin,
    onToggleFavorite,
    onToggleLock,
    onToggleSecret,
    onDuplicateNote,
    onCopyNoteFile,
    onCopyNoteFiles,
    onCopyFolderFiles,
    onCopyWikiLink,
    onSaveAsTemplate,
    onMoveNoteToFolder,
    onMoveNotePicker,
    onSetNoteReminder,
    onDropFilesToFolder,
    onPasteFilesToFolder,
    onDeleteNote,
    onRestoreNote,
    onEmptyTrash,
    emptyingTrash = false,
  }) => {
    const confirm = useConfirm()
    const toast = useToast()
    const showSkeleton = useDelayedLoading(notesLoading && !loadedSelection)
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
    const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null)
    const [renameNoteText, setRenameNoteText] = useState('')
    const renameNoteSubmittingRef = useRef(false)
    type SidebarDropTarget =
      | { kind: 'folder'; id: string; position: FolderDropPosition }
      | { kind: 'note'; id: string; position: DropPosition }
      | { kind: 'root' }
    const [dropTarget, setDropTarget] = useState<SidebarDropTarget | null>(null)
    const [draggingItemIds, setDraggingItemIds] = useState<ReadonlySet<string>>(() => new Set())
    const draggingFolderIdRef = useRef<string | null>(null)
    const draggingNoteIdsRef = useRef<string[]>([])
    const dragExpandTimer = useRef<number | null>(null)
    const dragFolder = useRef<string | null>(null)
    const cancelDragExpand = useCallback(() => {
      if (dragExpandTimer.current !== null) {
        window.clearTimeout(dragExpandTimer.current)
        dragExpandTimer.current = null
      }
      dragFolder.current = null
    }, [])
    const setDropTargetIfChanged = useCallback((next: SidebarDropTarget | null) => {
      setDropTarget((prev) => {
        if (prev === next) return prev
        if (!prev || !next || prev.kind !== next.kind) return next
        if (prev.kind === 'root' && next.kind === 'root') return prev
        if (
          prev.kind !== 'root' &&
          next.kind !== 'root' &&
          prev.id === next.id &&
          prev.position === next.position
        ) {
          return prev
        }
        return next
      })
    }, [])
    const clearDropTargetFor = useCallback(
      (match?: { kind: 'folder' | 'note'; id: string } | { kind: 'root' }) => {
        setDropTarget((prev) => {
          if (!prev) return prev
          if (!match) return null
          if (match.kind === 'root') return prev.kind === 'root' ? null : prev
          return prev.kind === match.kind && prev.id === match.id ? null : prev
        })
        if (!match || match.kind === 'folder') {
          if (!match || dragFolder.current === match.id) cancelDragExpand()
        }
      },
      [cancelDragExpand]
    )
    const clearDragState = useCallback(() => {
      cancelDragExpand()
      draggingFolderIdRef.current = null
      draggingNoteIdsRef.current = []
      setDropTarget(null)
      setDraggingItemIds((prev) => (prev.size === 0 ? prev : new Set()))
    }, [cancelDragExpand])
    useEffect(() => {
      window.addEventListener('dragend', clearDragState)
      return () => {
        window.removeEventListener('dragend', clearDragState)
        if (dragExpandTimer.current !== null) window.clearTimeout(dragExpandTimer.current)
      }
    }, [clearDragState])

    const [ctxMenu, setCtxMenu] = useState<{ note: NoteSummary; x: number; y: number } | null>(null)
    const [folderCtxMenu, setFolderCtxMenu] = useState<{
      folder: Folder
      x: number
      y: number
    } | null>(null)
    const [emptyCtxMenu, setEmptyCtxMenu] = useState<{ x: number; y: number } | null>(null)
    const [sortMenuAnchor, setSortMenuAnchor] = useState<HTMLButtonElement | null>(null)

    const browserRef = useRef<HTMLElement | null>(null)
    const [isNarrowList, setIsNarrowList] = useState(true)
    const [isCompactList, setIsCompactList] = useState(false)
    useLayoutEffect(() => {
      const el = browserRef.current
      if (!el) return
      const update = (width: number) => {
        if (width <= 0) return
        const next = width <= NARROW_NOTE_LIST_BREAKPOINT
        setIsNarrowList((prev) => (prev === next ? prev : next))
        const nextCompact = width <= COMPACT_NOTE_LIST_BREAKPOINT
        setIsCompactList((prev) => (prev === nextCompact ? prev : nextCompact))
      }
      update(el.clientWidth)
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0]
        if (entry) update(entry.contentRect.width)
      })
      observer.observe(el)
      return () => observer.disconnect()
    }, [])

    const filterInputRef = useRef<HTMLInputElement | null>(null)
    const filterEnterGuardRef = useRef(new SearchEnterGuard<void>())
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
      let flushed = false
      const flush = () => {
        if (flushed) {
          return
        }
        flushed = true
        try {
          localStorage.setItem('mv:expandedFolders', JSON.stringify(expandedFolders))
        } catch {
          // ignore storage quota errors
        }
      }
      const timer = window.setTimeout(flush, 180)
      window.addEventListener('beforeunload', flush)
      return () => {
        window.clearTimeout(timer)
        window.removeEventListener('beforeunload', flush)
      }
    }, [expandedFolders])

    const displaySelection = isScopePending && loadedSelection ? loadedSelection : selection
    const displayFilter = loadedFilter !== undefined ? loadedFilter : filterText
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
    const groupedNotes = useMemo(() => sortBy === 'title' || sortBy === 'manual'
      ? [{ id: 'all', label: '', notes: displayedNotes }]
      : groupNotesByDate(displayedNotes, groupDate, sortBy), [displayedNotes, groupDate, sortBy])

    const folderHierarchy = useMemo(() => buildFolderHierarchy(folders), [folders])

    // O(N) indexed tree data structures (skips full tree map & subtree recursion in flat-list views!)
    const {
      folderIdSet,
      childrenByParent,
      notesByFolder,
      subtreeNoteCounts,
      visibleOrderedNotes,
      visibleTreeItems
    } = useMemo(() => {
      if (!isTreeView) {
        const ordered: NoteSummary[] = []
        for (const group of groupedNotes) ordered.push(...group.notes)
        return {
          folderIdSet: new Set<string>(),
          childrenByParent: new Map<string | null, Folder[]>(),
          notesByFolder: new Map<string | null, NoteSummary[]>(),
          subtreeNoteCounts: new Map<string, number>(),
          visibleOrderedNotes: ordered,
          visibleTreeItems: [] as ReturnType<typeof buildVisibleTreeItems>
        }
      }

      const fIdSet = new Set(folders.map((f) => f.id))
      const childMap = new Map<string | null, Folder[]>()

      for (const f of folders) {
        const pid = f.parentId && fIdSet.has(f.parentId) ? f.parentId : null
        const arr = childMap.get(pid)
        if (arr) arr.push(f)
        else childMap.set(pid, [f])
      }

      const noteMap = new Map<string | null, NoteSummary[]>()
      for (const n of notes) {
        const fid = n.folderId && fIdSet.has(n.folderId) ? n.folderId : null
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
        folderIdSet: fIdSet,
        childrenByParent: childMap,
        notesByFolder: noteMap,
        subtreeNoteCounts: counts,
        visibleOrderedNotes: ordered,
        visibleTreeItems: treeItems
      }
    }, [folders, notes, expandedFolders, isTreeView, groupedNotes])

    const getNoteSiblings = (note: NoteSummary): NoteSummary[] => {
      const fid = note.folderId && folderIdSet.has(note.folderId) ? note.folderId : null
      return (notesByFolder.get(fid) ?? []).filter((n) => n.isPinned === note.isPinned)
    }

    const getFolderSiblings = (folder: Folder): Folder[] => {
      const pid = folder.parentId && folderIdSet.has(folder.parentId) ? folder.parentId : null
      return childrenByParent.get(pid) ?? []
    }

    const hasSortableFolderGroup = useMemo(
      () => buildSortedFolderOrderGroups(folders).length > 0,
      [folders]
    )

    const sortLabel =
      sortBy === 'manual'
        ? '手动排序'
        : sortBy === 'created_at'
          ? '创建时间'
          : sortBy === 'title'
            ? '标题'
            : '更新时间'
    const sortAriaLabel =
      sortBy === 'manual'
        ? '排序方式：手动排序'
        : `排序方式：${sortLabel}（${sortDir === 'asc' ? '升序' : '降序'}）`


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

    const revealRowInScrollArea = useCallback((selector: string) => {
      const container = scrollAreaRef.current
      if (!container) {
        return
      }
      const target = container.querySelector<HTMLElement>(selector)
      if (!target) {
        return
      }
      const containerRect = container.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const topDelta = targetRect.top - containerRect.top
      const bottomDelta = targetRect.bottom - containerRect.bottom
      if (topDelta < 6) {
        container.scrollTop = Math.max(0, container.scrollTop + topDelta - 8)
      } else if (bottomDelta > -6) {
        container.scrollTop += bottomDelta + 8
      }
    }, [])

    const prevRevealKeyRef = useRef('')

    // Reveal notes opened from global search, tabs, links, or the explicit locate action
    // without firing delayed scrollIntoView yanks during user scrolling or autosave refreshes.
    useEffect(() => {
      if (!visible || !isTreeView || !selectedNoteId || !selectedInList) {
        return
      }
      const externalSeq =
        locateNoteRequest && locateNoteRequest.noteId === selectedNoteId ? locateNoteRequest.seq : 0
      const revealKey = `${selectedNoteId}:${locateRequest}:${externalSeq}`
      if (prevRevealKeyRef.current === revealKey) {
        return
      }
      prevRevealKeyRef.current = revealKey

      if (selectedFolderId) {
        const ancestors = getFolderAncestorIds(foldersRef.current, selectedFolderId)
        setExpandedFolders((prev) => {
          if (!ancestors.some((id) => prev[id] === false)) {
            return prev
          }
          const next = { ...prev }
          for (const id of ancestors) {
            next[id] = true
          }
          return next
        })
      }
      const rafId = window.requestAnimationFrame(() => {
        revealRowInScrollArea(`[data-note-id="${CSS.escape(selectedNoteId)}"]`)
      })
      return () => {
        window.cancelAnimationFrame(rafId)
      }
    }, [visible, isTreeView, selectedNoteId, selectedFolderId, selectedInList, locateRequest, locateNoteRequest, revealRowInScrollArea])

    const folderCreateSubmittingRef = useRef(false)
    const folderRenameSubmittingRef = useRef(false)

    const submitCreateFolder = async () => {
      if (creatingParentId === undefined || folderCreateSubmittingRef.current) return
      folderCreateSubmittingRef.current = true
      const targetParentId = creatingParentId
      const trimmed = newFolderName.trim()
      setCreatingParentId(undefined)
      setNewFolderName('')
      try {
        if (trimmed) {
          await onCreateFolder(trimmed, targetParentId)
          if (targetParentId) expandFolder(targetParentId)
        }
      } catch (err) {
        toast({ kind: 'error', message: `新建文件夹失败：${err instanceof Error ? err.message : String(err)}` })
      } finally {
        folderCreateSubmittingRef.current = false
      }
    }

    const submitRename = async () => {
      if (!renamingId || folderRenameSubmittingRef.current) return
      folderRenameSubmittingRef.current = true
      const targetId = renamingId
      const trimmed = renameText.trim()
      setRenamingId(null)
      setRenameText('')
      try {
        if (trimmed) {
          await onRenameFolder(targetId, trimmed)
        }
      } catch (err) {
        toast({ kind: 'error', message: `重命名文件夹失败：${err instanceof Error ? err.message : String(err)}` })
      } finally {
        folderRenameSubmittingRef.current = false
      }
    }

    const beginRenameNote = (note: NoteSummary) => {
      if (!onRenameNote || note.isLocked || note.isDeleted) return
      renameNoteSubmittingRef.current = false
      setRenamingId(null)
      setRenamingNoteId(note.id)
      setRenameNoteText(note.title || '')
    }

    const submitRenameNote = async () => {
      if (!renamingNoteId || renameNoteSubmittingRef.current) return
      renameNoteSubmittingRef.current = true
      const targetId = renamingNoteId
      const trimmed = renameNoteText.trim()
      const currentTitle = notes.find((n) => n.id === targetId)?.title?.trim() ?? ''
      setRenamingNoteId(null)
      setRenameNoteText('')
      try {
        if (trimmed && trimmed !== currentTitle && onRenameNote) {
          await onRenameNote(targetId, trimmed)
        }
      } finally {
        renameNoteSubmittingRef.current = false
      }
    }

    const visibleIds = useMemo(() => visibleOrderedNotes.map((note) => note.id), [visibleOrderedNotes])
    const selectedRows = visibleOrderedNotes.filter((note) => multiSelection.ids.has(note.id))
    const hasMultiSelection = selectedRows.length > 0
    const [keyboardNoteId, setKeyboardNoteId] = useState<string | null>(null)
    const [keyboardFolderId, setKeyboardFolderId] = useState<string | null>(null)
    const [kbNav, setKbNav] = useState(false)
    // Progressive rendering cap for large flat note lists (500-2000+ notes) to avoid multi-thousand DOM dumps
    const [flatVisibleLimit, setFlatVisibleLimit] = useState(120)
    useEffect(() => {
      setFlatVisibleLimit(120)
    }, [selection, filterText, effectiveQuickFilter, sortBy])
    useEffect(() => {
      const targetId = keyboardNoteId ?? selectedNoteId
      if (!targetId || isTreeView) return
      const idx = visibleIds.indexOf(targetId)
      if (idx >= flatVisibleLimit - 12) {
        setFlatVisibleLimit((prev) => Math.max(prev, idx + 80))
      }
    }, [keyboardNoteId, selectedNoteId, isTreeView, visibleIds, flatVisibleLimit])
    const visibleGroupedNotes = useMemo(() => {
      if (displayedNotes.length <= flatVisibleLimit) return groupedNotes
      let remaining = flatVisibleLimit
      const sliced: typeof groupedNotes = []
      for (const group of groupedNotes) {
        if (remaining <= 0) break
        if (group.notes.length <= remaining) {
          sliced.push(group)
          remaining -= group.notes.length
        } else {
          sliced.push({ ...group, notes: group.notes.slice(0, remaining) })
          remaining = 0
        }
      }
      return sliced
    }, [groupedNotes, displayedNotes.length, flatVisibleLimit])
    const setFolderCursor = (id: string) => {
      setKeyboardFolderId(id)
      setKeyboardNoteId(null)
    }
    useEffect(() => {
      setKeyboardNoteId(null)
      setKeyboardFolderId(null)
    }, [selection])

    // When the active note changes from outside the folder tree (tabs, search, backlinks),
    // clear any stale keyboardFolderId so Cmd/Ctrl+C never copies the wrong old folder.
    useEffect(() => {
      if (!selectedNoteId) return
      const activeEl = document.activeElement
      if (activeEl instanceof Element && activeEl.closest('[data-folder-id]')) return
      setKeyboardFolderId(null)
    }, [selectedNoteId])

    const runCopyFiles = async (ids: string[]) => {
      if (!ids.length || !onCopyNoteFiles || batchLock.current) return
      batchLock.current = true
      try {
        setBatchPopup(null)
        setBatchBusy(true)
        await onCopyNoteFiles(ids)
      } finally {
        batchLock.current = false
        setBatchBusy(false)
      }
    }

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
      // Clear stale non-editable DOM selections (e.g. from editor prose) so Cmd/Ctrl+C copies the note file.
      const domSel = window.getSelection?.()
      if (domSel && !domSel.isCollapsed) {
        const anchor = domSel.anchorNode
        const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement
        if (!anchorEl?.closest('input, textarea, [contenteditable="true"]')) {
          domSel.removeAllRanges()
        }
      }
      scrollAreaRef.current?.focus({ preventScroll: true })
      setKeyboardFolderId(null)
      setKeyboardNoteId(id)
      if (!isTrashView && !event.altKey && (event.metaKey || event.ctrlKey)) {
        setMultiSelection((previous) => multi.toggleFromActive(previous, visibleIds, id, selectedNoteId))
      } else if (!isTrashView && event.shiftKey) {
        setMultiSelection((previous) => multi.rangeFromActive(previous, visibleIds, id, selectedNoteId))
      } else {
        setMultiSelection({ ...multi.clear(), anchor: id })
        onSelectNote(id)
      }
    }

    const resolveDraggedNoteIds = (e: React.DragEvent): string[] => {
      if (draggingNoteIdsRef.current.length > 0) return draggingNoteIdsRef.current
      const rawList = e.dataTransfer.getData('application/x-markvault-notes')
      if (rawList) {
        try {
          const parsed = JSON.parse(rawList)
          if (Array.isArray(parsed)) {
            const ids = parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)
            if (ids.length > 0) return ids
          }
        } catch {
          // ignore malformed drag payload
        }
      }
      const single = e.dataTransfer.getData('application/x-markvault-note')
      return single ? [single] : []
    }

    const getNoteFolderKey = (folderId: string | null): string | null =>
      folderId && folderIdSet.has(folderId) ? folderId : null

    const getFolderParentKey = (parentId: string | null): string | null =>
      parentId && folderIdSet.has(parentId) ? parentId : null

    const handleFolderDragOver = (e: React.DragEvent<HTMLDivElement>, folder: Folder) => {
      const draggedFolderId = draggingFolderIdRef.current
      if (draggedFolderId) {
        // Reject self and descendant drops cleanly without calling preventDefault.
        if (
          draggedFolderId === folder.id ||
          getFolderAncestorIds(folders, folder.id).includes(draggedFolderId)
        ) {
          cancelDragExpand()
          clearDropTargetFor({ kind: 'folder', id: folder.id })
          return
        }
        const rect = e.currentTarget.getBoundingClientRect()
        const rawPos = resolveDropPosition(e.clientY - rect.top, rect.height, Boolean(onMoveFolder))
        const pos: FolderDropPosition = !onReorderFolders && rawPos !== 'inside' ? 'inside' : rawPos
        if (pos !== 'inside') {
          const draggedFolder = folders.find((f) => f.id === draggedFolderId)
          const sameParent =
            draggedFolder &&
            getFolderParentKey(draggedFolder.parentId) === getFolderParentKey(folder.parentId)
          if (
            sameParent &&
            computeReorderedSiblingIds(getFolderSiblings(folder), [draggedFolderId], folder.id, pos) === null
          ) {
            e.preventDefault()
            e.stopPropagation()
            cancelDragExpand()
            clearDropTargetFor({ kind: 'folder', id: folder.id })
            return
          }
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'move'
          cancelDragExpand()
          setDropTargetIfChanged({ kind: 'folder', id: folder.id, position: pos })
          return
        }
      }
      e.preventDefault()
      e.stopPropagation()
      setDropTargetIfChanged({ kind: 'folder', id: folder.id, position: 'inside' })
      if (dragFolder.current !== folder.id) {
        cancelDragExpand()
        dragFolder.current = folder.id
        dragExpandTimer.current = window.setTimeout(() => expandFolder(folder.id), 600)
      }
    }

    const handleFolderDrop = async (
      e: React.DragEvent,
      folderId: string | null,
      explicitPosition?: FolderDropPosition
    ) => {
      e.preventDefault()
      e.stopPropagation()
      const draggedFolderId =
        draggingFolderIdRef.current || e.dataTransfer.getData('application/x-markvault-folder')
      const draggedNoteIds = resolveDraggedNoteIds(e)
      const primaryNoteId = draggedNoteIds[0] || e.dataTransfer.getData('application/x-markvault-note')
      const files = Array.from(e.dataTransfer.files)
      let effectivePosition: FolderDropPosition =
        explicitPosition ??
        (dropTarget?.kind === 'folder' && dropTarget.id === folderId ? dropTarget.position : 'inside')
      if (
        !explicitPosition &&
        folderId &&
        files.length === 0 &&
        (draggedFolderId || draggedNoteIds.length > 0 || primaryNoteId) &&
        e.currentTarget instanceof HTMLElement
      ) {
        const rect = e.currentTarget.getBoundingClientRect()
        if (rect.height > 0) {
          effectivePosition = resolveDropPosition(
            e.clientY - rect.top,
            rect.height,
            Boolean(onMoveFolder)
          )
        }
      }
      clearDragState()

      if (draggedFolderId) {
        if (folderId && effectivePosition !== 'inside') {
          const targetFolder = folders.find((f) => f.id === folderId)
          const draggedFolder = folders.find((f) => f.id === draggedFolderId)
          if (
            !targetFolder ||
            !draggedFolder ||
            draggedFolderId === folderId ||
            getFolderAncestorIds(folders, targetFolder.id).includes(draggedFolderId)
          ) {
            return
          }
          const targetParentId = getFolderParentKey(targetFolder.parentId)
          const ordered = computeReorderedSiblingIds(
            getFolderSiblings(targetFolder),
            [draggedFolderId],
            targetFolder.id,
            effectivePosition
          )
          if (getFolderParentKey(draggedFolder.parentId) !== targetParentId) {
            if (!onMoveFolder) return
            await onMoveFolder(draggedFolderId, targetParentId)
            if (ordered && onReorderFolders) await onReorderFolders(ordered)
            if (targetParentId) expandFolder(targetParentId)
          } else if (ordered && onReorderFolders) {
            await onReorderFolders(ordered)
          }
          return
        }
        if (onMoveFolder && draggedFolderId !== folderId) {
          await onMoveFolder(draggedFolderId, folderId)
          if (folderId) expandFolder(folderId)
        }
        return
      }
      if (primaryNoteId) {
        if (selectedRows.length > 1 && multiSelection.ids.has(primaryNoteId)) {
          await runBatch({ type: 'move', folderId })
        } else {
          await onMoveNoteToFolder(primaryNoteId, folderId)
        }
        if (folderId) expandFolder(folderId)
        return
      }
      const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
      if (paths.length > 0) {
        await onDropFilesToFolder(paths, folderId)
        if (folderId) expandFolder(folderId)
      }
    }

    const canReorderFlatNotes =
      !isTreeView &&
      Boolean(onReorderNotes) &&
      !isTrashView &&
      displaySelection.type !== 'conflicts' &&
      !displayFilter.trim() &&
      effectiveQuickFilter === 'all'

    const handleNoteDragOver = (e: React.DragEvent<HTMLDivElement>, targetNote: NoteSummary) => {
      if (draggingFolderIdRef.current) return
      const draggedIds = draggingNoteIdsRef.current
      if (draggedIds.length === 0 || draggedIds.includes(targetNote.id)) return
      if (!(isTreeView ? Boolean(onReorderNotes) : canReorderFlatNotes)) return

      const notesById = new Map(notes.map((n) => [n.id, n]))
      const targetFolderId = getNoteFolderKey(targetNote.folderId)
      const allSameFolder =
        !isTreeView ||
        draggedIds.every((id) => {
          const item = notesById.get(id)
          return item ? getNoteFolderKey(item.folderId) === targetFolderId : false
        })
      const hasPinnedMismatch = draggedIds.some((id) => {
        const item = notesById.get(id)
        return item ? item.isPinned !== targetNote.isPinned : true
      })
      if (allSameFolder && hasPinnedMismatch) return

      const rect = e.currentTarget.getBoundingClientRect()
      const pos = resolveDropPosition(e.clientY - rect.top, rect.height, false) as DropPosition
      const siblings = isTreeView
        ? getNoteSiblings(targetNote)
        : visibleOrderedNotes.filter((n) => n.isPinned === targetNote.isPinned)
      if (allSameFolder && computeReorderedSiblingIds(siblings, draggedIds, targetNote.id, pos) === null) {
        e.preventDefault()
        e.stopPropagation()
        clearDropTargetFor({ kind: 'note', id: targetNote.id })
        return
      }
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setDropTargetIfChanged({ kind: 'note', id: targetNote.id, position: pos })
    }

    const handleNoteDrop = async (e: React.DragEvent<HTMLDivElement>, targetNote: NoteSummary) => {
      if (draggingFolderIdRef.current) return
      const draggedIds = resolveDraggedNoteIds(e)
      if (draggedIds.length === 0 || draggedIds.includes(targetNote.id)) return
      if (!(isTreeView ? Boolean(onReorderNotes) : canReorderFlatNotes)) return

      e.preventDefault()
      e.stopPropagation()
      const rect = e.currentTarget.getBoundingClientRect()
      const pos = resolveDropPosition(e.clientY - rect.top, rect.height, false) as DropPosition
      clearDragState()

      const notesById = new Map(notes.map((n) => [n.id, n]))
      if (isTreeView) {
        const targetFolderId = getNoteFolderKey(targetNote.folderId)
        const notesToMove = draggedIds
          .map((id) => notesById.get(id))
          .filter((item): item is NoteSummary => Boolean(item && getNoteFolderKey(item.folderId) !== targetFolderId))
        if (notesToMove.length > 0) {
          if (notesToMove.length > 1) {
            await runBatch({ type: 'move', folderId: targetFolderId }, notesToMove)
          } else {
            await onMoveNoteToFolder(notesToMove[0].id, targetFolderId)
          }
          if (targetFolderId) expandFolder(targetFolderId)
        }
        const reorderableIds = draggedIds.filter((id) => notesById.get(id)?.isPinned === targetNote.isPinned)
        if (reorderableIds.length > 0 && onReorderNotes) {
          const ordered = computeReorderedSiblingIds(
            getNoteSiblings(targetNote),
            reorderableIds,
            targetNote.id,
            pos
          )
          if (ordered) await onReorderNotes(ordered)
        }
        return
      }

      if (draggedIds.some((id) => notesById.get(id)?.isPinned !== targetNote.isPinned)) return
      const ordered = computeReorderedSiblingIds(
        visibleOrderedNotes.filter((n) => n.isPinned === targetNote.isPinned),
        draggedIds,
        targetNote.id,
        pos
      )
      if (ordered && onReorderNotes) await onReorderNotes(ordered)
    }

    const copyLockRef = useRef(false)
    const lastCopyTriggerAtRef = useRef(0)
    const pasteImportLockRef = useRef(false)
    const lastPasteTriggerAtRef = useRef(0)
    const pendingPasteFallbackTimerRef = useRef<number | null>(null)
    useEffect(
      () => () => {
        if (pendingPasteFallbackTimerRef.current !== null) {
          window.clearTimeout(pendingPasteFallbackTimerRef.current)
          pendingPasteFallbackTimerRef.current = null
        }
      },
      []
    )

    const hasLocalTextSelection = useCallback((): boolean => {
      const sel = window.getSelection?.()
      if (!sel || sel.isCollapsed || !sel.toString()) return false
      const anchor = sel.anchorNode
      const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement
      // Only let selections inside the sidebar browser suppress copying note/folder files.
      return Boolean(anchorEl && browserRef.current?.contains(anchorEl))
    }, [])

    const triggerCopySelection = useCallback(
      (targetEl: Element | null): boolean => {
        if (isTrashView || hasLocalTextSelection()) return false
        const now = Date.now()
        if (copyLockRef.current || now - lastCopyTriggerAtRef.current < 350) return false
        const focusedNoteId = targetEl?.closest('[data-note-id]')?.getAttribute('data-note-id') ?? null
        const focusedFolderId = targetEl?.closest('[data-folder-id]')?.getAttribute('data-folder-id') ?? null
        const runLocked = (fn: () => Promise<void>) => {
          copyLockRef.current = true
          lastCopyTriggerAtRef.current = now
          void fn().finally(() => {
            copyLockRef.current = false
          })
        }
        if (selectedRows.length > 1 && onCopyNoteFiles && (!focusedNoteId || multiSelection.ids.has(focusedNoteId))) {
          const ids = selectedRows.map((note) => note.id)
          runLocked(() => runCopyFiles(ids))
          return true
        }
        const copyFolderId = focusedFolderId ?? (focusedNoteId ? null : keyboardFolderId)
        if (copyFolderId && onCopyFolderFiles) {
          runLocked(() => onCopyFolderFiles(copyFolderId))
          return true
        }
        const activeId = focusedNoteId ?? keyboardNoteId ?? selectedNoteId
        if (activeId && (visibleIds.includes(activeId) || notes.some((n) => n.id === activeId))) {
          runLocked(() => onCopyNoteFile(activeId))
          return true
        }
        return false
      },
      [
        hasLocalTextSelection,
        isTrashView,
        keyboardFolderId,
        keyboardNoteId,
        multiSelection.ids,
        notes,
        onCopyFolderFiles,
        onCopyNoteFile,
        onCopyNoteFiles,
        runCopyFiles,
        selectedNoteId,
        selectedRows,
        visibleIds
      ]
    )

    const resolvePasteTargetFolderId = useCallback(
      (targetEl: Element | null): string | null => {
        const explicitFolderId = targetEl?.closest('[data-folder-id]')?.getAttribute('data-folder-id')
        if (explicitFolderId) return explicitFolderId
        if (targetEl?.closest('[data-root-section]')) return null
        if (keyboardFolderId) return keyboardFolderId
        if (displaySelection.type === 'folder') return displaySelection.folderId
        const focusedNoteId = targetEl?.closest('[data-note-id]')?.getAttribute('data-note-id') ?? null
        const refNoteId = focusedNoteId ?? keyboardNoteId ?? selectedNoteId
        if (refNoteId) {
          const matched = notes.find((n) => n.id === refNoteId)
          if (matched) return matched.folderId ?? null
        }
        return null
      },
      [displaySelection, keyboardFolderId, keyboardNoteId, notes, selectedNoteId]
    )

    const triggerPasteImport = useCallback(
      async (
        targetEl: Element | null,
        hintedPaths?: string[],
        explicitFolderId?: string | null
      ): Promise<boolean> => {
        if (!onPasteFilesToFolder || isTrashView || displaySelection.type === 'conflicts') {
          return false
        }
        const now = Date.now()
        if (pasteImportLockRef.current) return false
        if (explicitFolderId === undefined && now - lastPasteTriggerAtRef.current < 400) {
          return false
        }
        pasteImportLockRef.current = true
        lastPasteTriggerAtRef.current = now
        try {
          const folderId =
            explicitFolderId !== undefined ? explicitFolderId : resolvePasteTargetFolderId(targetEl)
          const handled = await onPasteFilesToFolder(folderId, hintedPaths, {
            explicit: explicitFolderId !== undefined
          })
          if (handled && folderId) {
            expandFolder(folderId)
          }
          return handled
        } finally {
          pasteImportLockRef.current = false
        }
      },
      [displaySelection.type, expandFolder, isTrashView, onPasteFilesToFolder, resolvePasteTargetFolderId]
    )

    const extractClipboardFilePaths = useCallback((clipboardData: DataTransfer | null | undefined): string[] => {
      if (!clipboardData?.files?.length) return []
      return Array.from(clipboardData.files)
        .map((f) => window.api.getPathForFile(f))
        .filter((p): p is string => Boolean(p))
    }, [])

    const handleListCopy = useCallback(
      (event: React.ClipboardEvent<HTMLElement>) => {
        if (event.defaultPrevented || isTrashView) return
        const targetEl = event.target instanceof Element ? event.target : null
        if (targetEl?.closest('input, textarea, [contenteditable="true"]')) return
        if (triggerCopySelection(targetEl)) {
          event.preventDefault()
        }
      },
      [isTrashView, triggerCopySelection]
    )

    const handleListPaste = useCallback(
      (event: React.ClipboardEvent<HTMLElement>) => {
        if (pendingPasteFallbackTimerRef.current !== null) {
          window.clearTimeout(pendingPasteFallbackTimerRef.current)
          pendingPasteFallbackTimerRef.current = null
        }
        if (event.defaultPrevented || isTrashView || displaySelection.type === 'conflicts') return
        const targetEl = event.target instanceof Element ? event.target : null
        if (targetEl?.closest('input, textarea, [contenteditable="true"], .cm-editor, .ProseMirror')) {
          return
        }
        const hintedPaths = extractClipboardFilePaths(event.clipboardData)
        event.preventDefault()
        void triggerPasteImport(targetEl, hintedPaths)
      },
      [displaySelection.type, extractClipboardFilePaths, isTrashView, triggerPasteImport]
    )

    // Allow Cmd/Ctrl+V when the user switched to Finder/Explorer to copy .md files
    // and returned to MarkVault with document.body focused (never interferes with editors/inputs/modals).
    useEffect(() => {
      if (!visible || !onPasteFilesToFolder || isTrashView || displaySelection.type === 'conflicts') {
        return
      }
      const onWindowPaste = (event: ClipboardEvent) => {
        if (pendingPasteFallbackTimerRef.current !== null) {
          window.clearTimeout(pendingPasteFallbackTimerRef.current)
          pendingPasteFallbackTimerRef.current = null
        }
        if (event.defaultPrevented) return
        const activeEl = document.activeElement
        if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
          return
        }
        if (isWorkspaceOverlayOpen()) return
        const hintedPaths = extractClipboardFilePaths(event.clipboardData)
        event.preventDefault()
        void triggerPasteImport(null, hintedPaths)
      }
      window.addEventListener('paste', onWindowPaste)
      return () => window.removeEventListener('paste', onWindowPaste)
    }, [
      displaySelection.type,
      extractClipboardFilePaths,
      isTrashView,
      onPasteFilesToFolder,
      triggerPasteImport,
      visible
    ])

    const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      const arrowKey =
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight'
          ? event.key
          : null
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      const isCopyShortcut = !isTrashView && mod && !event.shiftKey && !event.altKey && key === 'c'
      const isPasteShortcut =
        !isTrashView &&
        displaySelection.type !== 'conflicts' &&
        mod &&
        !event.shiftKey &&
        !event.altKey &&
        key === 'v'
      const targetEl = event.target instanceof Element ? event.target : null
      if (targetEl) {
        if (targetEl.closest('input, textarea, [contenteditable="true"]')) return
        const btn = targetEl.closest('button, [role=button]')
        const allowBtnCopy = Boolean(isCopyShortcut && btn?.closest('[data-note-id], [data-folder-id]'))
        const allowBtnPaste = Boolean(
          isPasteShortcut && btn?.closest('[data-note-id], [data-folder-id], [data-root-section]')
        )
        if (btn && !allowBtnCopy && !allowBtnPaste && !(arrowKey && btn.hasAttribute('data-folder-toggle'))) {
          return
        }
      }
      if (isPasteShortcut && onPasteFilesToFolder) {
        // Do NOT preventDefault synchronously so Chromium still fires the native `paste` event
        // carrying `clipboardData.files`; fall back cleanly if no paste event arrives within 40ms.
        if (pendingPasteFallbackTimerRef.current !== null) {
          window.clearTimeout(pendingPasteFallbackTimerRef.current)
        }
        const targetSnapshot = targetEl
        pendingPasteFallbackTimerRef.current = window.setTimeout(() => {
          pendingPasteFallbackTimerRef.current = null
          void triggerPasteImport(targetSnapshot)
        }, 40)
        return
      }
      if (!isTrashView && mod && key === 'a') {
        event.preventDefault()
        setKeyboardFolderId(null)
        if (visibleIds[0]) setKeyboardNoteId(visibleIds[0])
        setMultiSelection(multi.selectAll(visibleIds))
        return
      }
      if (!isTrashView && (key === 'backspace' || key === 'delete') && selectedRows.length > 0) {
        event.preventDefault()
        if (selectedRows.length > 1) {
          void runBatch({ type: 'delete' })
        } else {
          const target = selectedRows[0]
          setMultiSelection(multi.clear())
          onDeleteNote(target)
        }
        return
      }
      if (isCopyShortcut) {
        if (triggerCopySelection(targetEl)) {
          event.preventDefault()
        }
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
              setFolderCursor(action.target.id)
              revealRowInScrollArea(`[data-folder-id="${CSS.escape(action.target.id)}"]`)
            } else {
              setKeyboardFolderId(null)
              setKeyboardNoteId(action.target.id)
              revealRowInScrollArea(`[data-note-id="${CSS.escape(action.target.id)}"]`)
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
          } else if (key === 'f2') {
            event.preventDefault()
            setRenamingNoteId(null)
            setRenamingId(folder.id)
            setRenameText(folder.name)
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
      if (!isTrashView && key === 'f2' && onRenameNote && !current.isLocked) {
        event.preventDefault()
        beginRenameNote(current)
      } else if ((event.shiftKey && key === 'f10') || key === 'contextmenu') {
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
        if (!selectedRows.length) {
          onSelectNote(next.id)
        }
        revealRowInScrollArea(`[data-note-id="${CSS.escape(next.id)}"]`)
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

    const startNoteDrag = (event: React.DragEvent, noteId: string) => {
      event.dataTransfer.setData('application/x-markvault-note', noteId)
      const draggedIds =
        selectedRows.length >= 2 && multiSelection.ids.has(noteId)
          ? selectedRows.map((r) => r.id)
          : [noteId]
      draggingFolderIdRef.current = null
      draggingNoteIdsRef.current = draggedIds
      setDraggingItemIds(new Set(draggedIds))
      event.dataTransfer.setData('application/x-markvault-notes', JSON.stringify(draggedIds))
      event.dataTransfer.effectAllowed = 'copyMove'
      if (selectedRows.length < 2 || !multiSelection.ids.has(noteId)) return
      const image = document.createElement('div')
      image.className = 'mv-drag-count'
      image.textContent = `${selectedRows.length} 篇笔记`
      document.body.append(image)
      event.dataTransfer.setDragImage(image, 20, 16)
      requestAnimationFrame(() => image.remove())
    }

    const startFolderDrag = (event: React.DragEvent, folder: Folder) => {
      draggingFolderIdRef.current = folder.id
      draggingNoteIdsRef.current = []
      setDraggingItemIds(new Set([folder.id]))
      event.dataTransfer.setData('application/x-markvault-folder', folder.id)
      event.dataTransfer.effectAllowed = 'move'
    }

    const renderNoteRenameRow = (noteId: string) => (
      <div key={noteId} data-note-id={noteId} className="flex items-center gap-1 py-0.5 px-1">
        <input
          autoFocus
          aria-label="重命名笔记"
          value={renameNoteText}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setRenameNoteText(e.target.value)}
          onBlur={() => void submitRenameNote()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              void submitRenameNote()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              renameNoteSubmittingRef.current = true
              setRenamingNoteId(null)
              setRenameNoteText('')
              setTimeout(() => { renameNoteSubmittingRef.current = false }, 0)
            }
          }}
          className="flex-1 min-w-0 h-7 text-footnote px-2 rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
        />
        <IconButton
          label="确认"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void submitRenameNote()}
        >
          <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
        </IconButton>
        <IconButton
          label="取消"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            renameNoteSubmittingRef.current = true
            setRenamingNoteId(null)
            setRenameNoteText('')
            setTimeout(() => { renameNoteSubmittingRef.current = false }, 0)
          }}
        >
          <X className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
        </IconButton>
      </div>
    )

    const renderTreeNoteRow = (note: NoteSummary) => {
      if (renamingNoteId === note.id) return renderNoteRenameRow(note.id)
      const isSelected = note.id === selectedNoteId
      const isRowSelected = hasMultiSelection ? multiSelection.ids.has(note.id) : isSelected
      return (
        <div
          key={note.id}
          id={`mv-note-option-${note.id}`}
          role="option"
          aria-selected={isRowSelected}
          data-kb-cursor={(!keyboardFolderId && (keyboardNoteId ?? selectedNoteId) === note.id) || undefined}
          data-note-id={note.id}
          data-selected={isRowSelected}
          data-multi-selected={multiSelection.ids.has(note.id) || undefined}
          data-menu-open={ctxMenu?.note.id === note.id || undefined}
          data-dragging={draggingItemIds.has(note.id) || undefined}
          data-drop={dropTarget?.kind === 'note' && dropTarget.id === note.id ? dropTarget.position : undefined}
          title={`${note.title || '无标题笔记'}${isTrashView ? '（右键恢复或删除）' : '（右键更多 · 可拖动）'}`}
          draggable={!isTrashView}
          onDragStart={(event) => startNoteDrag(event, note.id)}
          onDragEnd={clearDragState}
          onDragOver={(event) => handleNoteDragOver(event, note)}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              clearDropTargetFor({ kind: 'note', id: note.id })
            }
          }}
          onDrop={(event) => void handleNoteDrop(event, note)}
          onClick={(event) => selectRow(event, note.id)}
          onDoubleClick={() => onFocusEditor()}
          onContextMenu={(e) => {
            e.preventDefault()
            setCtxMenu({ note, x: e.clientX, y: e.clientY })
          }}
          className="mv-tree-item mv-sidebar-note group relative min-h-[var(--mv-row-h)] py-0.5 pl-2.5 pr-1.5 rounded-md flex items-center gap-1.5 cursor-pointer select-none"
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
                isRowSelected ? 'text-accent' : 'text-tertiary group-hover:text-secondary'
              }`}
              strokeWidth={1.75}
            />
          )}

          <span className="text-body font-medium truncate min-w-0 flex-1">
            {note.title || '无标题笔记'}
          </span>

          {note.noteKind === 'secret' && (
            <span title="密码文档 · 不会被 AI 识别" className="inline-flex shrink-0">
              <ShieldCheck className="w-3 h-3 text-success" strokeWidth={2} />
            </span>
          )}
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
          <div className="mv-note-row-actions" onClick={(event) => event.stopPropagation()}>
            <IconButton
              size="xs"
              type="button"
              nativeTooltip
              label={`更多操作 ${note.title || '无标题笔记'}`}
              onClick={(e) => {
                e.stopPropagation()
                const rect = e.currentTarget.getBoundingClientRect()
                setCtxMenu({ note, x: rect.right, y: rect.bottom + 4 })
              }}
            >
              <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>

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
            const folderDropPosition =
              dropTarget?.kind === 'folder' && dropTarget.id === folder.id ? dropTarget.position : null
            const isDragTarget = folderDropPosition === 'inside'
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
                      onFocus={(e) => e.currentTarget.select()}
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
                    data-dragging={draggingItemIds.has(folder.id) || undefined}
                    data-drop={
                      folderDropPosition === 'before' || folderDropPosition === 'after'
                        ? folderDropPosition
                        : undefined
                    }
                    draggable={Boolean(onMoveFolder || onReorderFolders)}
                    onDragStart={(e) => startFolderDrag(e, folder)}
                    onDragEnd={clearDragState}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setFolderCtxMenu({ folder, x: e.clientX, y: e.clientY })
                    }}
                    onDragOver={(e) => handleFolderDragOver(e, folder)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        clearDropTargetFor({ kind: 'folder', id: folder.id })
                      }
                    }}
                    onDrop={(e) => void handleFolderDrop(e, folder.id, folderDropPosition ?? undefined)}
                    className={`mv-sidebar-folder group relative grid min-h-[var(--mv-row-h)] grid-cols-[minmax(0,1fr)_auto] rounded-md text-footnote select-none transition-colors duration-[var(--mv-dur-fast)] ${
                      isDragTarget
                        ? 'bg-accent-soft outline outline-1 outline-dashed outline-accent text-primary'
                        : keyboardFolderId === folder.id
                          ? 'bg-accent-soft/60 text-primary'
                          : 'text-primary/90 hover:bg-subtle'
                    }`}
                  >
                    <button data-composite-row data-folder-toggle
                      type="button"
                      title={`${folder.name}（右键更多 · 可拖动排序或移动）`}
                      aria-label={folder.name}
                      aria-expanded={isExp}
                      onFocus={() => setFolderCursor(folder.id)}
                      onKeyDown={(event) => {
                        if (!(event.shiftKey && event.key === 'F10') && event.key !== 'ContextMenu') return
                        event.preventDefault(); event.stopPropagation()
                        const bounds = event.currentTarget.getBoundingClientRect()
                        setFolderCtxMenu({ folder, x: bounds.left, y: bounds.bottom })
                      }}
                      onClick={() => {
                        const domSel = window.getSelection?.()
                        if (domSel && !domSel.isCollapsed) {
                          const anchor = domSel.anchorNode
                          const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement
                          if (!anchorEl?.closest('input, textarea, [contenteditable="true"]')) {
                            domSel.removeAllRanges()
                          }
                        }
                        setKbNav(false)
                        scrollAreaRef.current?.focus({ preventScroll: true })
                        setFolderCursor(folder.id)
                        toggleFolderExpand(folder.id)
                      }}
                      className="mv-keyboard-focus col-span-full row-start-1 grid grid-cols-subgrid min-w-0 items-center rounded-md text-left cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 px-2">
                        <ChevronRight className="w-3.5 h-3.5 mv-chevron text-tertiary shrink-0" data-open={isExp} strokeWidth={1.75} />
                        {isExp ? (
                          <FolderOpen className="w-4 h-4 shrink-0 text-accent" strokeWidth={1.75} />
                        ) : (
                          <FolderIcon className="w-4 h-4 shrink-0 text-secondary" strokeWidth={1.75} />
                        )}
                        <span className="truncate font-medium">{folder.name}</span>
                      </span>
                      <span className="col-start-2 px-2 text-caption tabular-nums text-tertiary transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                        {totalCount}
                      </span>
                    </button>

                    <div
                      data-custom-bg-solid="true"
                      className="absolute right-1 top-1/2 -translate-y-1/2 z-10 flex items-center gap-0.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto rounded-md bg-elevated border border-separator shadow-xs p-0.5 transition-opacity duration-[var(--mv-dur-fast)]"
                    >
                      <IconButton
                        size="xs"
                        type="button"
                        nativeTooltip
                        label="新建笔记"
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
                  </div>
                )}

                {(isExp || creatingParentId === folder.id) && (
                  <div className="ml-3.5 pl-2.5 border-l border-separator space-y-0.5 py-0.5">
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

    // If Enter was pressed while list filtering was debouncing or querying, open the first
    // settled row ONLY once results matching that exact query have arrived.
    useEffect(() => {
      const trimmed = filterText.trim()
      if (isScopePending || notesLoading) return
      if (loadedFilter !== undefined && loadedFilter !== trimmed) return
      const armed = filterEnterGuardRef.current.consumeIfSettled(trimmed)
      if (!armed) return
      if (visibleOrderedNotes.length > 0) {
        onSelectNote(visibleOrderedNotes[0].id)
        onFocusEditor()
      }
    }, [filterText, isScopePending, notesLoading, loadedFilter, visibleOrderedNotes, onSelectNote, onFocusEditor])

    const rootNotes = notesByFolder.get(null) ?? []
    const rootFolders = childrenByParent.get(null) ?? []

    const beginCreateFolder = () => {
      onSelectNav({ type: 'tree' })
      setCreatingParentId(null)
      setNewFolderName('')
    }

    return (
        <section
          ref={browserRef}
          onCopy={handleListCopy}
          onPaste={handleListPaste}
          data-narrow={isNarrowList ? 'true' : 'false'}
          data-compact={isCompactList ? 'true' : 'false'}
          className="mv-library-browser min-w-0 flex-1 h-full flex flex-col"
          aria-label="笔记浏览器"
          data-page-guide-surface
        >
          <div className="mv-library-header shrink-0">
            <div className={`mv-list-titlebar titlebar-drag ${isMac ? 'is-mac' : ''}`}>
              <h2 className="mv-library-title min-w-0 flex-1 truncate" title={title}>
                {title}
                <span className="mv-list-count"> {displayedNotes.length}</span>
              </h2>
              <IconButton label="收起侧边栏" shortcut={shortcut('list')} className="titlebar-no-drag" onClick={onToggleList}>
                <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
            </div>
            <div className="mv-list-search-wrap">
              <div className="mv-sidebar-search relative flex-1 min-w-0 rounded-md">
                <Search className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                <input
                  ref={filterInputRef}
                  type="text"
                  aria-label="搜索当前列表"
                  value={filterText}
                  onChange={(e) => {
                    filterEnterGuardRef.current.cancel()
                    onFilterTextChange(e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) {
                      return
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      filterEnterGuardRef.current.cancel()
                      if (filterText) {
                        onFilterTextChange('')
                      } else {
                        e.currentTarget.blur()
                      }
                    } else if (e.key === 'ArrowDown' && visibleOrderedNotes.length > 0) {
                      e.preventDefault()
                      filterEnterGuardRef.current.cancel()
                      setKbNav(true)
                      setKeyboardFolderId(null)
                      setKeyboardNoteId(visibleOrderedNotes[0].id)
                      scrollAreaRef.current?.focus({ preventScroll: true })
                      revealRowInScrollArea(`[data-note-id="${CSS.escape(visibleOrderedNotes[0].id)}"]`)
                    } else if (e.key === 'Enter') {
                      e.preventDefault()
                      const committed = filterText.trim()
                      const isSettled =
                        !isScopePending &&
                        !notesLoading &&
                        (loadedFilter === undefined || loadedFilter === committed)
                      if (isSettled) {
                        if (visibleOrderedNotes.length > 0) {
                          onSelectNote(visibleOrderedNotes[0].id)
                          onFocusEditor()
                        }
                      } else {
                        filterEnterGuardRef.current.arm(committed, undefined)
                        onCommitFilterNow?.()
                      }
                    }
                  }}
                  placeholder="在当前列表筛选…"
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
              <div className="mv-list-filters" role="group" aria-label="快速筛选">
                {[{ id: 'all', label: '全部' }, { id: 'pinned', label: '已固定' }, ...quickTags.map(tag => ({ id: `tag:${tag.id}`, label: tag.name }))].map(filter => (
                  <FilterChip key={filter.id} active={effectiveQuickFilter === filter.id} className="max-w-[140px]" title={filter.label} onClick={() => setQuickFilter(filter.id)}>
                    <span className="truncate">{filter.label}</span>
                  </FilterChip>
                ))}
              </div>
            )}
            {!isTrashView && (
              <div className="mv-list-tree-actions">
                <Button
                  type="button"
                  variant="plain"
                  size="xs"
                  icon={<ArrowUpDown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
                  aria-label={sortAriaLabel}
                  aria-haspopup="menu"
                  aria-expanded={Boolean(sortMenuAnchor)}
                  title={sortAriaLabel}
                  onClick={(e) => setSortMenuAnchor((prev) => (prev ? null : e.currentTarget))}
                  className="mv-keyboard-focus px-1.5 rounded-md transition-colors max-w-[140px] min-w-0 cursor-pointer"
                >
                  <span className="truncate">{sortLabel}</span>
                  {sortBy === 'manual' ? (
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" strokeWidth={1.75} />
                  ) : sortDir === 'asc' ? (
                    <ArrowUp className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.75} />
                  ) : (
                    <ArrowDown className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.75} />
                  )}
                </Button>
                {isTreeView && (
                  <div className={`flex items-center shrink-0 ${isCompactList ? 'gap-0.5' : 'gap-1'}`}>
                    <IconButton size="xs" label="定位当前笔记" disabled={!selectedNoteId} onClick={locateActiveNote}><Crosshair className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
                    <IconButton size="xs" label="新建文件夹" onClick={beginCreateFolder}><FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
                    <IconButton size="xs" label={allFoldersCollapsed ? '展开全部文件夹' : '折叠全部文件夹'} disabled={!folders.length} onClick={toggleAllFolders}>
                      {allFoldersCollapsed ? <ChevronsUpDown className="w-3.5 h-3.5" strokeWidth={1.75} /> : <ChevronsDownUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    </IconButton>
                  </div>
                )}
              </div>
            )}
            {isTrashView && (notes.length > 0 || (stats?.trashCount ?? 0) > 0) && (
              <div className="mt-0.5 flex items-center justify-between gap-1 px-3 pb-2 text-caption">
                <span className="text-secondary tabular-nums">共 {Math.max(notes.length, stats?.trashCount ?? 0)} 篇已删除笔记</span>
                <Button variant="danger" size="xs" type="button" data-guide-target="empty-trash" disabled={emptyingTrash} onClick={onEmptyTrash} className="shrink-0">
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
            onClick={(e) => {
              if (
                multiSelection.ids.size > 0 &&
                e.target instanceof Element &&
                !e.target.closest('[data-note-id], [data-folder-id], button, input, a')
              ) {
                setMultiSelection(multi.clear())
              }
            }}
            onContextMenu={(e) => {
              if (
                isTreeView &&
                e.target instanceof Element &&
                !e.target.closest('[data-note-id], [data-folder-id], input, textarea')
              ) {
                e.preventDefault()
                setEmptyCtxMenu({ x: e.clientX, y: e.clientY })
              }
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKbNav(false)
            }}
            onDragOver={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect()
              if (event.clientY < bounds.top + 40) event.currentTarget.scrollTop -= 12
              else if (event.clientY > bounds.bottom - 40) event.currentTarget.scrollTop += 12
            }}
            onKeyDown={handleListKeyDown}
            onScroll={(e) => {
              if (isTreeView || flatVisibleLimit >= displayedNotes.length) return
              const el = e.currentTarget
              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 240) {
                setFlatVisibleLimit((prev) => Math.min(displayedNotes.length, prev + 120))
              }
            }}
            aria-busy={notesLoading}
            className="mv-thin-scroll mv-library-list flex-1 min-h-0 overflow-y-auto px-2 pb-3 focus:outline-none"
          >
            {showSkeleton ? (
              <div className="space-y-2 px-2 pt-2" aria-label="正在加载笔记" aria-busy="true">
                {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-[var(--mv-row-h)]" />)}
              </div>
            ) : notesLoading && !loadedSelection ? null : isTreeView ? (
              rootFolders.length === 0 &&
              rootNotes.length === 0 &&
              creatingParentId === undefined ? (
                <EmptyState
                  compact
                  icon={<FileText className="w-7 h-7" strokeWidth={1.75} />}
                  title="暂无笔记"
                  description="新建笔记或创建文件夹来组织知识"
                  actions={
                    <>
                      <Button variant="primary" size="sm" onClick={() => onCreateNote()}>
                        新建笔记
                      </Button>
                      <Button size="sm" onClick={onOpenTemplates}>
                        从模板创建
                      </Button>
                    </>
                  }
                />
              ) : (
                <div key="tree-view" className="space-y-0.5 pt-0.5">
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
                    data-root-section
                    onDragOver={(e) => {
                      e.preventDefault()
                      cancelDragExpand()
                      setDropTargetIfChanged({ kind: 'root' })
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        clearDropTargetFor({ kind: 'root' })
                      }
                    }}
                    onDrop={(e) => void handleFolderDrop(e, null, 'inside')}
                    className={`rounded-lg transition-colors ${
                      rootFolders.length > 0 ? 'mt-2.5 pt-2 border-t border-separator' : ''
                    } ${dropTarget?.kind === 'root' ? 'bg-accent-soft/70 ring-1 ring-accent/50' : ''}`}
                  >
                    {rootFolders.length > 0 && (
                      <div
                        onClick={() => {
                          setKeyboardFolderId(null)
                          setKeyboardNoteId(null)
                          scrollAreaRef.current?.focus({ preventScroll: true })
                        }}
                        className="mv-sidebar-section group flex items-center justify-between px-2 pb-1 text-caption cursor-pointer"
                      >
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
                title={filterText.trim() || effectiveQuickFilter !== 'all' ? '没有匹配的笔记'
                  : isTrashView ? '废纸篓为空'
                  : selection.type === 'favorites' ? '暂无收藏'
                  : selection.type === 'conflicts' ? '没有同步冲突'
                  : '暂无笔记'}
                actions={filterText.trim() ? (
                  <Button size="sm" onClick={onOpenGlobalSearch}>全库搜索 <Kbd keys={shortcut('search')} /></Button>
                ) : undefined}
              />
            ) : (
              <div className="pt-0.5">
                {visibleGroupedNotes.map(group => (
                  <section key={group.id} className="mv-note-group" aria-label={group.label || '笔记列表'}>
                    {group.label && <h3 className="mv-note-group-heading">{group.id === 'pinned' && <Pin className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />}{group.label}</h3>}
                    {group.notes.map(note => {
                      if (renamingNoteId === note.id) {
                        return <div key={note.id} className="mv-note-item px-1 py-1">{renderNoteRenameRow(note.id)}</div>
                      }
                      const isSelected = note.id === selectedNoteId
                      const isRowSelected = hasMultiSelection ? multiSelection.ids.has(note.id) : isSelected

                      return (
                        <div key={note.id} className="mv-note-item">
                          <div
                            id={`mv-note-option-${note.id}`}
                            role="option"
                            aria-selected={isRowSelected}
                            data-kb-cursor={(!keyboardFolderId && (keyboardNoteId ?? selectedNoteId) === note.id) || undefined}
                            data-note-id={note.id}
                            data-selected={isRowSelected}
                            data-multi-selected={multiSelection.ids.has(note.id) || undefined}
                            data-menu-open={ctxMenu?.note.id === note.id || undefined}
                            data-dragging={draggingItemIds.has(note.id) || undefined}
                            data-drop={dropTarget?.kind === 'note' && dropTarget.id === note.id ? dropTarget.position : undefined}
                            draggable={!isTrashView}
                            onDragStart={(event) => startNoteDrag(event, note.id)}
                            onDragEnd={clearDragState}
                            onDragOver={(event) => handleNoteDragOver(event, note)}
                            onDragLeave={(event) => {
                              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                                clearDropTargetFor({ kind: 'note', id: note.id })
                              }
                            }}
                            onDrop={(event) => void handleNoteDrop(event, note)}
                            onClick={(event) => selectRow(event, note.id)}
                            onDoubleClick={() => onFocusEditor()}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              setCtxMenu({ note, x: e.clientX, y: e.clientY })
                            }}
                            className="mv-sidebar-note mv-note-card relative cursor-pointer select-none"
                            title={`${note.title || '无标题笔记'}${isTrashView ? '（右键恢复或删除）' : '（右键更多 · 可拖动）'}`}
                          >
                            <div className="flex flex-1 flex-col min-w-0">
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
                                <h3 className="mv-note-card-title truncate min-w-0 flex-1">
                                  {note.title || '无标题笔记'}
                                </h3>
                                {note.noteKind === 'secret' && (
                                  <span title="密码文档 · 不会被 AI 识别" className="inline-flex shrink-0">
                                    <ShieldCheck className="w-3 h-3 text-success" strokeWidth={2} />
                                  </span>
                                )}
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
                              </div>
                              <div className="mv-note-card-meta items-center gap-1.5 min-w-0 text-caption text-tertiary">
                                <span className="shrink-0 tabular-nums">{formatRelativeTime(note.updatedAt)}</span>
                                {!note.isLocked && note.summary && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate">{note.summary}</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="mv-note-row-actions" onClick={(event) => event.stopPropagation()}>
                              {isTrashView ? (
                                <IconButton size="xs" nativeTooltip label="放回原处" onClick={() => onRestoreNote(note.id)}><RotateCcw size={14} strokeWidth={1.75} /></IconButton>
                              ) : isNarrowList ? (
                                <IconButton size="xs" nativeTooltip label="更多笔记操作" onClick={(event) => {
                                  const rect = event.currentTarget.getBoundingClientRect()
                                  setCtxMenu({ note, x: rect.left, y: rect.bottom + 4 })
                                }}><MoreHorizontal size={14} strokeWidth={1.75} /></IconButton>
                              ) : (
                                <>
                                  <IconButton size="xs" nativeTooltip label={note.isPinned ? '取消固定' : '固定笔记'} active={note.isPinned} onClick={() => onTogglePin(note)}><Pin size={14} strokeWidth={1.75} /></IconButton>
                                  <IconButton size="xs" nativeTooltip label={note.isFavorite ? '取消收藏' : '收藏笔记'} active={note.isFavorite} onClick={() => onToggleFavorite(note)}><Star size={14} strokeWidth={1.75} /></IconButton>
                                  <IconButton size="xs" nativeTooltip label="更多笔记操作" onClick={(event) => {
                                    const rect = event.currentTarget.getBoundingClientRect()
                                    setCtxMenu({ note, x: rect.left, y: rect.bottom + 4 })
                                  }}><MoreHorizontal size={14} strokeWidth={1.75} /></IconButton>
                                </>
                              )}
                            </div>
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
          <div className="mv-batch-bar mv-slide-down" role="toolbar" aria-label="批量操作" aria-busy={batchBusy}>
            <span className="min-w-0 flex-1 truncate text-caption tabular-nums">{batchBusy ? '处理中…' : `已选 ${selectedRows.length} 篇`}</span>
            {onCopyNoteFiles && (
              <IconButton size="xs" label="复制 MD 文件" disabled={batchBusy} onClick={() => void runCopyFiles(selectedRows.map((note) => note.id))}><ClipboardCopy size={15} strokeWidth={1.75} /></IconButton>
            )}
            <IconButton size="xs" label="批量移动" disabled={batchBusy} onClick={(event) => setBatchPopup({ type: 'move', anchor: event.currentTarget })}><FolderIcon size={15} strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="批量加标签" disabled={batchBusy} onClick={(event) => {
              setBatchTag('')
              setBatchPopup({ type: 'tag', anchor: event.currentTarget })
            }}><Hash size={15} strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="批量固定" disabled={batchBusy} onClick={() => void runBatch({ type: 'pin', value: selectedRows.some((note) => !note.isPinned) })}><Pin size={15} strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="批量收藏" disabled={batchBusy} onClick={() => void runBatch({ type: 'favorite', value: selectedRows.some((note) => !note.isFavorite) })}><Star size={15} strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="批量删除" danger disabled={batchBusy} onClick={() => void runBatch({ type: 'delete' })}><Trash2 size={15} strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="取消多选" disabled={batchBusy} onClick={() => setMultiSelection(multi.clear())}><X size={15} strokeWidth={1.75} /></IconButton>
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
            <input
              className="mv-pref-input w-full"
              list="mv-batch-tags"
              value={batchTag}
              aria-label="标签名称"
              placeholder="选取或新建标签"
              onChange={(event) => setBatchTag(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  if (batchTag) setBatchTag('')
                  else setBatchPopup(null)
                }
              }}
            />
            <datalist id="mv-batch-tags">{tags.map((tag) => <option key={tag.id} value={tag.name} />)}</datalist>
            <Button type="submit" variant="primary" size="sm" disabled={!batchTag.trim()}>添加标签</Button>
          </form>
        </Popover>

        {/* Portal: Sidebar Sort Menu */}
        <PortalMenu
          open={Boolean(sortMenuAnchor)}
          anchorEl={sortMenuAnchor}
          widthClass="w-48"
          onClose={() => setSortMenuAnchor(null)}
        >
          <MenuSection title="排序方式" />
          <MenuItem
            label="手动排序"
            checked={sortBy === 'manual'}
            onSelect={() => onSortByChange('manual', 'asc')}
          />
          <MenuItem
            label="更新时间"
            checked={sortBy === 'updated_at'}
            onSelect={() => onSortByChange('updated_at', sortBy === 'updated_at' ? sortDir : 'desc')}
          />
          <MenuItem
            label="创建时间"
            checked={sortBy === 'created_at'}
            onSelect={() => onSortByChange('created_at', sortBy === 'created_at' ? sortDir : 'desc')}
          />
          <MenuItem
            label="标题"
            checked={sortBy === 'title'}
            onSelect={() => onSortByChange('title', sortBy === 'title' ? sortDir : 'asc')}
          />
          {sortBy !== 'manual' && (
            <>
              <MenuSeparator />
              <MenuSection title="排序方向" />
              <MenuItem
                icon={<ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label={sortBy === 'title' ? 'Z → A（降序）' : '从新到旧（降序）'}
                checked={sortDir === 'desc'}
                onSelect={() => onSortByChange(sortBy, 'desc')}
              />
              <MenuItem
                icon={<ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label={sortBy === 'title' ? 'A → Z（升序）' : '从旧到新（升序）'}
                checked={sortDir === 'asc'}
                onSelect={() => onSortByChange(sortBy, 'asc')}
              />
            </>
          )}
          {isTreeView && folders.length > 1 && onSortFoldersByName && (
            <>
              <MenuSeparator />
              <MenuItem
                icon={<ArrowDownAZ className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="文件夹按名称排序"
                disabled={!hasSortableFolderGroup}
                onSelect={() => void onSortFoldersByName()}
              />
            </>
          )}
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
                {onCopyNoteFiles && (
                  <>
                    <MenuItem
                      icon={<ClipboardCopy className="w-4 h-4" strokeWidth={1.75} />}
                      label="复制 MD 文件"
                      onSelect={() => void runCopyFiles(selectedRows.map((note) => note.id))}
                    />
                    <MenuSeparator />
                  </>
                )}
                <MenuItem icon={<FolderIcon className="w-4 h-4" strokeWidth={1.75} />} label="批量移动" onSelect={() => { const anchor = document.querySelector<HTMLButtonElement>('.mv-batch-bar button[aria-label="批量移动"]'); if (anchor) setBatchPopup({type:'move', anchor}) }} />
                <MenuItem icon={<Hash className="w-4 h-4" strokeWidth={1.75} />} label="批量加标签" onSelect={() => { const anchor = document.querySelector<HTMLButtonElement>('.mv-batch-bar button[aria-label="批量加标签"]'); if (anchor) { setBatchTag(''); setBatchPopup({type:'tag', anchor}) } }} />
                <MenuItem icon={<Pin className="w-4 h-4" strokeWidth={1.75} />} label="批量固定" onSelect={() => void runBatch({ type:'pin', value:selectedRows.some((note) => !note.isPinned) })} />
                <MenuItem icon={<Star className="w-4 h-4" strokeWidth={1.75} />} label="批量收藏" onSelect={() => void runBatch({ type:'favorite', value:selectedRows.some((note) => !note.isFavorite) })} />
                <MenuSeparator />
                <MenuItem icon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />} label="批量删除" danger onSelect={() => void runBatch({type:'delete'})} />
              </>
            ) : (() => {
              const targetNote = ctxMenu.note
              const siblings = isTreeView && onReorderNotes ? getNoteSiblings(targetNote) : null
              const bounds = siblings ? getSiblingMoveBounds(siblings, targetNote.id) : null
              return (
              <NoteMenuItems note={targetNote} context={{
                open: () => onSelectNote(targetNote.id, true),
                openInTab: () => onSelectNote(targetNote.id),
                openBeside:
                  onOpenNoteBeside && targetNote.noteKind !== 'secret'
                    ? () => onOpenNoteBeside(targetNote.id)
                    : undefined,
                createNote: () => {
                  if (targetNote.folderId) expandFolder(targetNote.folderId)
                  onCreateNote(targetNote.folderId ?? null)
                },
                locateInTree: !isTreeView && onLocateNoteInTree ? () => onLocateNoteInTree(targetNote.id) : undefined,
                rename: onRenameNote && !targetNote.isLocked ? () => beginRenameNote(targetNote) : undefined,
                pin: () => onTogglePin(targetNote),
                favorite: () => onToggleFavorite(targetNote),
                toggleLock: onToggleLock ? () => onToggleLock(targetNote) : undefined,
                toggleSecret: onToggleSecret ? () => onToggleSecret(targetNote) : undefined,
                copyLink: onCopyWikiLink ? () => onCopyWikiLink(targetNote) : undefined,
                copyFile: () => void onCopyNoteFile(targetNote.id),
                copyFileShortcut: 'Mod+C',
                pasteImport: onPasteFilesToFolder
                  ? () => void triggerPasteImport(null, undefined, targetNote.folderId ?? null)
                  : undefined,
                duplicate: () => onDuplicateNote(targetNote.id),
                saveTemplate: onSaveAsTemplate ? () => onSaveAsTemplate(targetNote.id) : undefined,
                moveUp: siblings && bounds && onReorderNotes ? () => {
                  const ordered = computeSwappedSiblingIds(siblings, targetNote.id, 'up')
                  if (ordered) void onReorderNotes(ordered)
                } : undefined,
                moveUpDisabled: bounds ? !bounds.canMoveUp : true,
                moveDown: siblings && bounds && onReorderNotes ? () => {
                  const ordered = computeSwappedSiblingIds(siblings, targetNote.id, 'down')
                  if (ordered) void onReorderNotes(ordered)
                } : undefined,
                moveDownDisabled: bounds ? !bounds.canMoveDown : true,
                move: onMoveNotePicker ? () => {
                  const row = scrollAreaRef.current?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(targetNote.id)}"]`)
                  if (row) onMoveNotePicker(targetNote, row)
                } : undefined,
                remind: onSetNoteReminder ? () => onSetNoteReminder(targetNote.id) : undefined,
                remove: () => {
                  setMultiSelection(multi.clear())
                  onDeleteNote(targetNote)
                }
              }} />
              )
            })())}
        </PortalMenu>

        {/* Portal: Folder Right-Click / More Context Menu */}
        <PortalMenu
          open={Boolean(folderCtxMenu)}
          point={folderCtxMenu ? { x: folderCtxMenu.x, y: folderCtxMenu.y } : null}
          widthClass="w-48"
          onClose={() => setFolderCtxMenu(null)}
        >
          {folderCtxMenu && (() => {
            const targetFolder = folderCtxMenu.folder
            const fSiblings = onReorderFolders ? getFolderSiblings(targetFolder) : null
            const fBounds = fSiblings ? getSiblingMoveBounds(fSiblings, targetFolder.id) : null
            return (
            <>
              <MenuItem
                icon={<FilePlus2 className="w-4 h-4" strokeWidth={1.75} />}
                label="新建笔记"
                onSelect={() => {
                  expandFolder(targetFolder.id)
                  onCreateNote(targetFolder.id)
                }}
              />
              {onCreateSecretNote && (
                <MenuItem
                  icon={<ShieldCheck className="w-4 h-4 text-success" strokeWidth={1.75} />}
                  label="新建密码文档（AI 不可见）"
                  onSelect={() => {
                    expandFolder(targetFolder.id)
                    onCreateSecretNote(targetFolder.id)
                  }}
                />
              )}
              <MenuItem
                icon={<FolderPlus className="w-4 h-4" strokeWidth={1.75} />}
                label="新建子文件夹"
                onSelect={() => {
                  expandFolder(targetFolder.id)
                  setCreatingParentId(targetFolder.id)
                  setNewFolderName('')
                }}
              />
              <MenuItem
                icon={<Pencil className="w-4 h-4" strokeWidth={1.75} />}
                label="重命名文件夹"
                onSelect={() => {
                  setRenamingId(targetFolder.id)
                  setRenameText(targetFolder.name)
                }}
              />
              {onCopyFolderFiles && (
                <MenuItem
                  icon={<ClipboardCopy className="w-4 h-4" strokeWidth={1.75} />}
                  label="复制 MD 文件"
                  onSelect={() => void onCopyFolderFiles(targetFolder.id)}
                />
              )}
              {onExportFolderZip && (
                <MenuItem
                  icon={<FileArchive className="w-4 h-4" strokeWidth={1.75} />}
                  label="导出文件夹 (.zip)"
                  onSelect={() => onExportFolderZip(targetFolder.id)}
                />
              )}
              {fSiblings && fBounds && onReorderFolders && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<ArrowUp className="w-4 h-4" strokeWidth={1.75} />}
                    label="上移"
                    disabled={!fBounds.canMoveUp}
                    onSelect={() => {
                      const ordered = computeSwappedSiblingIds(fSiblings, targetFolder.id, 'up')
                      if (ordered) void onReorderFolders(ordered)
                    }}
                  />
                  <MenuItem
                    icon={<ArrowDown className="w-4 h-4" strokeWidth={1.75} />}
                    label="下移"
                    disabled={!fBounds.canMoveDown}
                    onSelect={() => {
                      const ordered = computeSwappedSiblingIds(fSiblings, targetFolder.id, 'down')
                      if (ordered) void onReorderFolders(ordered)
                    }}
                  />
                </>
              )}
              <MenuSeparator />
              {onPasteFilesToFolder && (
                <MenuItem
                  icon={<ClipboardPaste className="w-4 h-4" strokeWidth={1.75} />}
                  label="粘贴导入文件"
                  onSelect={() => void triggerPasteImport(null, undefined, targetFolder.id)}
                />
              )}
              <MenuItem
                icon={<Upload size={16} strokeWidth={1.75} />}
                label="导入文件"
                onSelect={() => {
                  expandFolder(targetFolder.id)
                  onImportFiles(targetFolder.id)
                }}
              />
              <MenuItem
                icon={<FolderInput size={16} strokeWidth={1.75} />}
                label="导入文件夹"
                onSelect={() => {
                  expandFolder(targetFolder.id)
                  onImportFolder(targetFolder.id)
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
                  void confirm({
                    title: `删除文件夹「${targetFolder.name}」？`,
                    message: '文件夹内的笔记会移到废纸篓，可恢复。',
                    confirmText: '删除文件夹',
                    destructive: true
                  }).then((ok) => {
                    if (ok) void onDeleteFolder(targetFolder.id)
                  })
                }}
              />
            </>
            )
          })()}
        </PortalMenu>
        {/* Portal: Empty Tree Area / Root Context Menu */}
        <PortalMenu
          open={Boolean(emptyCtxMenu)}
          point={emptyCtxMenu ? { x: emptyCtxMenu.x, y: emptyCtxMenu.y } : null}
          widthClass="w-48"
          onClose={() => setEmptyCtxMenu(null)}
        >
          {emptyCtxMenu && (
            <>
              <MenuItem
                icon={<FilePlus2 className="w-4 h-4" strokeWidth={1.75} />}
                label="新建根目录笔记"
                onSelect={() => onCreateNote(null)}
              />
              {onCreateSecretNote && (
                <MenuItem
                  icon={<ShieldCheck className="w-4 h-4 text-success" strokeWidth={1.75} />}
                  label="新建密码文档（AI 不可见）"
                  onSelect={() => onCreateSecretNote(null)}
                />
              )}
              <MenuItem
                icon={<FolderPlus className="w-4 h-4" strokeWidth={1.75} />}
                label="新建文件夹"
                onSelect={() => {
                  setCreatingParentId(null)
                  setNewFolderName('')
                }}
              />
              <MenuSeparator />
              {onPasteFilesToFolder && (
                <MenuItem
                  icon={<ClipboardPaste className="w-4 h-4" strokeWidth={1.75} />}
                  label="粘贴导入到根目录"
                  onSelect={() => void triggerPasteImport(null, undefined, null)}
                />
              )}
              <MenuItem
                icon={<Upload size={16} strokeWidth={1.75} />}
                label="导入文件到根目录"
                onSelect={() => onImportFiles(null)}
              />
              <MenuItem
                icon={<FolderInput size={16} strokeWidth={1.75} />}
                label="导入文件夹到根目录"
                onSelect={() => onImportFolder(null)}
              />
              {folders.length > 0 && (
                <>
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
                </>
              )}
            </>
          )}
        </PortalMenu>
      </section>
    )
  }
)

NoteListPanel.displayName = 'NoteListPanel'
