import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  SquarePen,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  Search,
  ArrowUpDown,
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
  Upload,
  FolderInput,
  Copy,
  Settings,
  ArrowLeftRight,
  FileText,
  Hash,
  MoreHorizontal,
  Plus,
  FilePlus2,
  CalendarDays,
  Bell,
  PictureInPicture2,
  Activity,
  FileSymlink,
  BookmarkPlus,
  Crosshair,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleHelp
} from 'lucide-react'
import type { Folder, NoteSummary, SyncStatus, Tag, VaultStats } from '@shared/types'
import type { NavSelection, NoteSortBy, NoteSortDir } from '../hooks/useVault'
import { formatRelativeTime } from '../utils/format'
import { buildFolderHierarchy, getFolderAncestorIds } from '../utils/folders'
import {
  Button,
  EmptyState,
  IconButton,
  Kbd,
  formatShortcut,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu,
  useConfirm
} from '../ui'
import { SyncStatusPill } from './SyncStatusPill'

interface UnifiedSidebarProps {
  width: number
  isMac: boolean
  title: string
  folders: Folder[]
  tags: Tag[]
  notes: NoteSummary[]
  stats: VaultStats | null
  syncStatus: SyncStatus
  selection: NavSelection
  selectedNoteId: string | null
  filterText: string
  sortBy: NoteSortBy
  sortDir?: NoteSortDir
  onSelectNav: (sel: NavSelection) => void
  onCollapseSidebar: () => void
  onOpenGlobalSearch: () => void
  onFilterTextChange: (val: string) => void
  onSortByChange: (val: NoteSortBy) => void
  onSelectNote: (id: string) => void
  onFocusEditor: () => void
  onCreateNote: (folderId?: string | null) => void
  onOpenTemplates: () => void
  onImportAny: () => void
  onImportFolder: () => void
  onImportZipFolder?: () => void
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>
  onRenameFolder: (id: string, name: string) => Promise<void>
  onDeleteFolder: (id: string) => Promise<void>
  onRenameTag?: (tagId: string, newName: string) => Promise<void>
  onDeleteTag: (tagId: string) => Promise<void>
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onDuplicateNote: (id: string) => void
  onCopyWikiLink?: (note: NoteSummary) => void
  onSaveAsTemplate?: (noteId: string) => void
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => Promise<void>
  onDropFilesToFolder: (paths: string[], folderId: string | null) => Promise<void>
  onDeleteNote: (note: NoteSummary) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
  emptyingTrash?: boolean
  onSwitchVault: () => void
  onOpenVaultInOs: () => void
  onSyncNow: () => void
  onResumeSync: () => void
  onOpenSyncLogs?: () => void
  onOpenHelp?: () => void
  dueReminderCount?: number
  pendingReminderCount?: number
  onOpenDailyNote?: () => void
  onOpenDailyHub?: () => void
  onOpenInsights?: () => void
  onToggleWidget?: () => void
  onOpenSettings: (
    tab?: 'general' | 'appearance' | 'ai' | 'sync' | 'storage' | 'about',
    highlightIssue?: boolean
  ) => void
}

const SORT_LABELS: Record<NoteSortBy, string> = {
  updated_at: '按修改时间',
  created_at: '按创建时间',
  title: '按标题排序'
}

export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = React.memo(
  ({
    width,
    isMac,
    title,
    folders,
    tags,
    notes,
    stats,
    syncStatus,
    selection,
    selectedNoteId,
    filterText,
    sortBy,
    sortDir = 'desc',
    onSelectNav,
    onCollapseSidebar,
    onOpenGlobalSearch,
    onFilterTextChange,
    onSortByChange,
    onSelectNote,
    onFocusEditor,
    onCreateNote,
    onOpenTemplates,
    onImportAny,
    onImportFolder,
    onImportZipFolder,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onRenameTag,
    onDeleteTag,
    onTogglePin,
    onToggleFavorite,
    onDuplicateNote,
    onCopyWikiLink,
    onSaveAsTemplate,
    onMoveNoteToFolder,
    onDropFilesToFolder,
    onDeleteNote,
    onRestoreNote,
    onEmptyTrash,
    emptyingTrash = false,
    onSwitchVault,
    onOpenVaultInOs,
    onSyncNow,
    onResumeSync,
    onOpenSyncLogs,
    onOpenHelp,
    dueReminderCount = 0,
    pendingReminderCount = 0,
    onOpenDailyNote,
    onOpenDailyHub,
    onOpenInsights,
    onToggleWidget,
    onOpenSettings
  }) => {
    const confirm = useConfirm()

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
    const [renamingTagId, setRenamingTagId] = useState<string | null>(null)
    const [renameTagText, setRenameTagText] = useState('')
    const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
    const [dragOverRoot, setDragOverRoot] = useState(false)

    const [composeMenuOpen, setComposeMenuOpen] = useState(false)
    const [tagMenuOpen, setTagMenuOpen] = useState(false)
    const [sortMenuOpen, setSortMenuOpen] = useState(false)
    const [vaultMenuOpen, setVaultMenuOpen] = useState(false)
    const [ctxMenu, setCtxMenu] = useState<{ note: NoteSummary; x: number; y: number } | null>(null)
    const [folderCtxMenu, setFolderCtxMenu] = useState<{
      folder: Folder
      x: number
      y: number
    } | null>(null)

    const composeBtnRef = useRef<HTMLButtonElement | null>(null)
    const tagBtnRef = useRef<HTMLButtonElement | null>(null)
    const sortBtnRef = useRef<HTMLButtonElement | null>(null)
    const vaultBtnRef = useRef<HTMLButtonElement | null>(null)
    const scrollAreaRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
      try {
        localStorage.setItem('mv:expandedFolders', JSON.stringify(expandedFolders))
      } catch {
        // ignore storage quota errors
      }
    }, [expandedFolders])

    const isTrashView = selection.type === 'trash'
    const isTreeView = selection.type === 'tree' && !filterText.trim()

    const folderHierarchy = useMemo(() => buildFolderHierarchy(folders), [folders])

    // O(N) indexed tree data structures (always consistent, zero extra IPC)
    const {
      childrenByParent,
      notesByFolder,
      folderNameById,
      subtreeNoteCounts,
      visibleOrderedNotes
    } = useMemo(() => {
      const folderIdSet = new Set(folders.map((f) => f.id))
      const nameMap = new Map<string, string>()
      const childMap = new Map<string | null, Folder[]>()

      for (const f of folders) {
        nameMap.set(f.id, f.name)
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
      if (isTreeView) {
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
      } else {
        ordered.push(...notes)
      }

      return {
        childrenByParent: childMap,
        notesByFolder: noteMap,
        folderNameById: nameMap,
        subtreeNoteCounts: counts,
        visibleOrderedNotes: ordered
      }
    }, [folders, notes, expandedFolders, isTreeView])

    const activeTags = useMemo(() => tags.filter((t) => (t.noteCount ?? 0) > 0), [tags])
    const unusedTags = useMemo(() => tags.filter((t) => (t.noteCount ?? 0) === 0), [tags])

    const toggleFolderExpand = (id: string) => {
      setExpandedFolders((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }))
    }

    const expandFolder = useCallback((id: string) => {
      setExpandedFolders((prev) => (prev[id] === true ? prev : { ...prev, [id]: true }))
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

    const locateActiveNote = () => {
      if (!selectedNoteId) return
      const activeSummary = notes.find((n) => n.id === selectedNoteId)
      if (activeSummary?.folderId) {
        const ancestors = getFolderAncestorIds(folders, activeSummary.folderId)
        if (ancestors.length > 0) {
          setExpandedFolders((prev) => {
            const next = { ...prev }
            for (const aid of ancestors) next[aid] = true
            return next
          })
        }
      }
      requestAnimationFrame(() => {
        scrollAreaRef.current
          ?.querySelector<HTMLElement>(`[data-note-id="${selectedNoteId}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
    }

    // Auto-expand ancestor folders when selecting a note in directory tree view
    useEffect(() => {
      if (!isTreeView || !selectedNoteId) return
      const activeSummary = notes.find((n) => n.id === selectedNoteId)
      if (!activeSummary?.folderId) return
      const ancestors = getFolderAncestorIds(folders, activeSummary.folderId)
      if (ancestors.length === 0) return
      setExpandedFolders((prev) => {
        const needsUpdate = ancestors.some((aid) => (prev[aid] ?? true) === false)
        if (!needsUpdate) return prev
        const next = { ...prev }
        for (const aid of ancestors) next[aid] = true
        return next
      })
    }, [isTreeView, selectedNoteId, notes, folders])

    const submitRenameTag = async () => {
      if (!renamingTagId || !onRenameTag) {
        setRenamingTagId(null)
        return
      }
      const trimmed = renameTagText.trim()
      if (trimmed) {
        await onRenameTag(renamingTagId, trimmed)
      }
      setRenamingTagId(null)
      setRenameTagText('')
    }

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

    const handleFolderDrop = async (e: React.DragEvent, folderId: string | null) => {
      e.preventDefault()
      e.stopPropagation()
      setDragOverFolderId(null)
      setDragOverRoot(false)
      const draggedNoteId = e.dataTransfer.getData('application/x-markvault-note')
      if (draggedNoteId) {
        await onMoveNoteToFolder(draggedNoteId, folderId)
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

    const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (visibleOrderedNotes.length === 0) return
      const idx = visibleOrderedNotes.findIndex((n) => n.id === selectedNoteId)

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        const nextIdx = Math.min(visibleOrderedNotes.length - 1, idx + 1)
        const next = visibleOrderedNotes[nextIdx]
        if (next) {
          onSelectNote(next.id)
          scrollAreaRef.current
            ?.querySelector<HTMLElement>(`[data-note-id="${next.id}"]`)
            ?.scrollIntoView({ block: 'nearest' })
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        const prevIdx = Math.max(0, idx - 1)
        const prev = visibleOrderedNotes[prevIdx]
        if (prev) {
          onSelectNote(prev.id)
          scrollAreaRef.current
            ?.querySelector<HTMLElement>(`[data-note-id="${prev.id}"]`)
            ?.scrollIntoView({ block: 'nearest' })
        }
      } else if (e.key === 'Enter' && selectedNoteId) {
        e.preventDefault()
        onFocusEditor()
      } else if (
        (e.metaKey || e.ctrlKey) &&
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedNoteId &&
        !isTrashView
      ) {
        const curr = visibleOrderedNotes[idx]
        if (curr) {
          e.preventDefault()
          onDeleteNote(curr)
        }
      }
    }

    // Crisp Notion / Craft single-row note item inside unified Directory Tree
    const renderTreeNoteRow = (note: NoteSummary) => {
      const isSelected = note.id === selectedNoteId
      return (
        <div
          key={note.id}
          data-note-id={note.id}
          draggable={!isTrashView}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-markvault-note', note.id)
            e.dataTransfer.effectAllowed = 'move'
          }}
          onClick={() => onSelectNote(note.id)}
          onDoubleClick={() => onFocusEditor()}
          onContextMenu={(e) => {
            e.preventDefault()
            setCtxMenu({ note, x: e.clientX, y: e.clientY })
          }}
          className={`mv-tree-item group relative h-[34px] px-2.5 rounded-[9px] flex items-center gap-2 cursor-pointer transition-all duration-150 active:scale-[0.99] select-none ${
            isSelected
              ? 'bg-window dark:bg-elevated text-primary font-medium shadow-[0_1px_3px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.05] dark:ring-white/[0.08]'
              : 'text-primary/85 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-primary'
          }`}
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
                isSelected ? 'text-accent' : 'text-tertiary/85 group-hover:text-secondary'
              }`}
              strokeWidth={1.65}
            />
          )}

          <span className="text-footnote truncate flex-1">{note.title || '无标题笔记'}</span>

          {note.isFavorite && (
            <Star
              className="w-3 h-3 text-warning fill-current shrink-0"
              strokeWidth={1.75}
            />
          )}

          <span className="hidden group-hover:inline text-caption tabular-nums text-tertiary shrink-0">
            {formatRelativeTime(note.updatedAt)}
          </span>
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
                    onClick={() => toggleFolderExpand(folder.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setFolderCtxMenu({ folder, x: e.clientX, y: e.clientY })
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragOverFolderId(folder.id)
                      setDragOverRoot(false)
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDragOverFolderId(null)
                      }
                    }}
                    onDrop={(e) => void handleFolderDrop(e, folder.id)}
                    className={`group h-[34px] px-2 rounded-[9px] flex items-center gap-1.5 cursor-pointer text-footnote transition-colors duration-150 select-none ${
                      isDragTarget
                        ? 'bg-accent-soft ring-1 ring-accent/60 text-primary'
                        : 'text-primary/90 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="w-4 h-4 flex items-center justify-center shrink-0 text-tertiary/80 group-hover:text-secondary">
                      <ChevronRight
                        className="w-3.5 h-3.5 mv-chevron"
                        data-open={isExp}
                        strokeWidth={1.85}
                      />
                    </span>

                    {isExp ? (
                      <FolderOpen
                        className="w-4 h-4 shrink-0 text-accent/80"
                        strokeWidth={1.65}
                      />
                    ) : (
                      <FolderIcon
                        className="w-4 h-4 shrink-0 text-secondary/85"
                        strokeWidth={1.65}
                      />
                    )}

                    <span className="truncate flex-1 font-medium">{folder.name}</span>

                    <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="在此文件夹新建笔记"
                        aria-label="在此文件夹新建笔记"
                        onClick={(e) => {
                          e.stopPropagation()
                          expandFolder(folder.id)
                          onCreateNote(folder.id)
                        }}
                        className="p-1 rounded-sm text-secondary hover:text-primary hover:bg-subtle-hover transition-colors"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        title="更多文件夹操作（或右键点击）"
                        aria-label="更多文件夹操作"
                        onClick={(e) => {
                          e.stopPropagation()
                          const rect = e.currentTarget.getBoundingClientRect()
                          setFolderCtxMenu({ folder, x: rect.left, y: rect.bottom + 4 })
                        }}
                        className="p-1 rounded-sm text-secondary hover:text-primary hover:bg-subtle-hover transition-colors"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>

                    <span className="group-hover:hidden text-caption tabular-nums text-tertiary pr-1 shrink-0">
                      {totalCount}
                    </span>
                  </div>
                )}

                <div className="mv-accordion" data-open={isExp}>
                  <div className="mv-accordion-inner">
                    <div className="ml-3.5 pl-2.5 border-l border-separator/55 space-y-0.5 py-0.5">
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
                              if (e.key === 'Escape') setCreatingParentId(undefined)
                            }}
                            className="flex-1 min-w-0 h-7 text-caption px-2 rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                          />
                          <IconButton label="确认" onClick={() => void submitCreateFolder()}>
                            <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                          </IconButton>
                        </div>
                      )}

                      {renderTreeBranch(folder.id)}

                      {folderNotes.map((n) => renderTreeNoteRow(n))}

                      {isEmptyFolder && (
                        <button
                          type="button"
                          onClick={() => onCreateNote(folder.id)}
                          className="w-full h-7 px-2 rounded-md flex items-center gap-1.5 text-caption text-tertiary hover:text-accent hover:bg-subtle/60 transition-colors"
                        >
                          <Plus className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                          <span>新建笔记</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </>
      )
    }

    const vaultName = stats?.vaultPath
      ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop()
      : '笔记仓库'

    const rootNotes = notesByFolder.get(null) ?? []
    const rootFolders = childrenByParent.get(null) ?? []

    // 4-tab sliding indicator index: 目录(0) · 全部(1) · 收藏(2) · 废纸篓(3)
    const tabIdx =
      selection.type === 'tree'
        ? 0
        : selection.type === 'all'
          ? 1
          : selection.type === 'favorites'
            ? 2
            : selection.type === 'trash'
              ? 3
              : -1

    return (
      <aside
        style={{ width: `${width}px` }}
        className="shrink-0 h-full flex flex-col bg-shell select-none"
      >
        {/* Zone 1: Integrated 48px Spatial macOS Titlebar (Vault Switcher + Compose + More + Collapse) */}
        <div
          className={`h-12 shrink-0 titlebar-drag flex items-center justify-between gap-1 ${
            isMac ? 'pl-[78px] pr-2.5' : 'px-3'
          }`}
        >
          <button
            ref={vaultBtnRef}
            type="button"
            onClick={() => setVaultMenuOpen((v) => !v)}
            className="titlebar-no-drag min-w-0 h-7 px-2 -ml-1 rounded-[8px] flex items-center gap-1.5 text-footnote font-semibold text-primary hover:bg-black/[0.045] dark:hover:bg-white/[0.06] transition-colors active:scale-[0.98]"
          >
            <span className="w-4 h-4 rounded-[5px] bg-accent/15 text-accent text-[10px] font-bold flex items-center justify-center shrink-0 uppercase">
              {(vaultName || 'M').slice(0, 1)}
            </span>
            <span className="truncate">{vaultName}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-tertiary shrink-0 transition-transform duration-200 ${
                vaultMenuOpen ? 'rotate-180 text-primary' : ''
              }`}
              strokeWidth={1.85}
            />
          </button>

          <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
            <IconButton label="新建笔记" shortcut="Mod+N" onClick={() => onCreateNote()}>
              <SquarePen className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              ref={composeBtnRef}
              label="新建文件夹、模板或导入"
              active={composeMenuOpen}
              onClick={() => setComposeMenuOpen((v) => !v)}
            >
              <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
            <IconButton label="收起侧边栏" shortcut="Mod+\\" onClick={onCollapseSidebar}>
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>

        {/* Zone 2: Modern Airy Control Stack (Elevated Search Capsule + Bento Quick Pills + Borderless Pill Tabs) */}
        <div className="px-3 pb-2.5 space-y-2.5 shrink-0">
          <div className="flex items-center gap-1">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={filterText}
                onChange={(e) => onFilterTextChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    if (filterText) onFilterTextChange('')
                    else e.currentTarget.blur()
                  } else if (e.key === 'ArrowDown' && visibleOrderedNotes.length > 0) {
                    e.preventDefault()
                    onSelectNote(visibleOrderedNotes[0].id)
                    scrollAreaRef.current?.focus()
                  } else if (e.key === 'Enter' && visibleOrderedNotes.length > 0) {
                    e.preventDefault()
                    onSelectNote(visibleOrderedNotes[0].id)
                    onFocusEditor()
                  }
                }}
                placeholder="搜索笔记…"
                className="w-full h-8 pl-8 pr-9 text-footnote rounded-[10px] bg-window/85 dark:bg-elevated/75 border border-separator/75 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-primary placeholder:text-tertiary hover:bg-window dark:hover:bg-elevated focus:bg-window dark:focus:bg-elevated focus:border-accent/55 focus:ring-2 focus:ring-accent/18 focus:outline-none transition-all select-text"
              />
              {filterText ? (
                <button
                  type="button"
                  aria-label="清除搜索"
                  onClick={() => onFilterTextChange('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-sm text-tertiary hover:text-primary"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="打开全库搜索"
                  onClick={onOpenGlobalSearch}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2"
                >
                  <Kbd keys="Mod+K" isMac={isMac} />
                </button>
              )}
            </div>

            <IconButton
              ref={tagBtnRef}
              label="按标签筛选"
              active={selection.type === 'tag' || tagMenuOpen}
              onClick={() => setTagMenuOpen((v) => !v)}
            >
              <Hash className="w-3.5 h-3.5" strokeWidth={1.85} />
            </IconButton>

            <IconButton
              ref={sortBtnRef}
              label={`排序：${SORT_LABELS[sortBy]}（${sortDir === 'asc' ? '升序' : '降序'}）`}
              active={sortMenuOpen}
              onClick={() => setSortMenuOpen((v) => !v)}
            >
              <ArrowUpDown className="w-3.5 h-3.5" strokeWidth={1.85} />
            </IconButton>
          </div>

          {/* Soft Bento Quick Workspace Pills (no harsh horizontal borders) */}
          {(onOpenDailyNote || onOpenDailyHub || onOpenInsights) && (
            <div className="grid grid-cols-3 gap-1.5">
              {onOpenDailyNote && (
                <button
                  type="button"
                  title={`打开今日日记 (${formatShortcut('Mod+Shift+D', isMac)})`}
                  onClick={onOpenDailyNote}
                  className="group h-[30px] px-2 rounded-[9px] bg-window/70 dark:bg-elevated/55 hover:bg-window dark:hover:bg-elevated border border-separator/55 shadow-[0_1px_1.5px_rgba(15,23,42,0.025)] flex items-center justify-center gap-1.5 text-caption font-medium text-secondary hover:text-primary transition-all duration-150 active:scale-[0.97]"
                >
                  <CalendarDays
                    className="w-3.5 h-3.5 text-accent/80 group-hover:text-accent shrink-0 transition-colors"
                    strokeWidth={1.85}
                  />
                  <span className="truncate">日记</span>
                </button>
              )}

              {onOpenDailyHub && (
                <button
                  type="button"
                  title={
                    dueReminderCount > 0
                      ? `日程与提醒（${dueReminderCount} 条到期 · ${formatShortcut('Mod+Shift+T', isMac)}）`
                      : pendingReminderCount > 0
                        ? `日程与提醒（${pendingReminderCount} 条待办 · ${formatShortcut('Mod+Shift+T', isMac)}）`
                        : `日程与提醒 (${formatShortcut('Mod+Shift+T', isMac)})`
                  }
                  onClick={onOpenDailyHub}
                  className={`group h-[30px] px-2 rounded-[9px] border shadow-[0_1px_1.5px_rgba(15,23,42,0.025)] flex items-center justify-center gap-1 text-caption font-medium transition-all duration-150 active:scale-[0.97] ${
                    dueReminderCount > 0
                      ? 'bg-danger-soft/75 border-danger/20 text-danger hover:bg-danger-soft'
                      : 'bg-window/70 dark:bg-elevated/55 hover:bg-window dark:hover:bg-elevated border-separator/55 text-secondary hover:text-primary'
                  }`}
                >
                  <Bell
                    className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                      dueReminderCount > 0 ? 'text-danger' : 'text-warning/85 group-hover:text-warning'
                    }`}
                    strokeWidth={1.85}
                  />
                  <span className="truncate">提醒</span>
                  {(dueReminderCount > 0 || pendingReminderCount > 0) && (
                    <span
                      className={`px-1 min-w-[16px] h-[16px] rounded-full inline-flex items-center justify-center text-[10px] font-semibold tabular-nums shrink-0 ${
                        dueReminderCount > 0
                          ? 'bg-danger/15 text-danger'
                          : 'bg-accent/12 text-accent'
                      }`}
                    >
                      {dueReminderCount > 0
                        ? dueReminderCount > 99
                          ? '99+'
                          : dueReminderCount
                        : pendingReminderCount > 99
                          ? '99+'
                          : pendingReminderCount}
                    </span>
                  )}
                </button>
              )}

              {onOpenInsights && (
                <button
                  type="button"
                  title="知识库看板与任务汇总"
                  onClick={onOpenInsights}
                  className="group h-[30px] px-2 rounded-[9px] bg-window/70 dark:bg-elevated/55 hover:bg-window dark:hover:bg-elevated border border-separator/55 shadow-[0_1px_1.5px_rgba(15,23,42,0.025)] flex items-center justify-center gap-1.5 text-caption font-medium text-secondary hover:text-primary transition-all duration-150 active:scale-[0.97]"
                >
                  <Activity
                    className="w-3.5 h-3.5 text-success/80 group-hover:text-success shrink-0 transition-colors"
                    strokeWidth={1.85}
                  />
                  <span className="truncate">看板</span>
                </button>
              )}
            </div>
          )}

          {/* Borderless Soft-Track 4-Tab GPU Sliding Switcher: 目录 · 全部 · 收藏 · 废纸篓 */}
          <div className="relative grid grid-cols-4 p-[3px] rounded-[10px] bg-black/[0.045] dark:bg-white/[0.055]">
            <span
              aria-hidden="true"
              style={{
                width: 'calc((100% - 6px) / 4)',
                transform: `translateX(${Math.max(0, tabIdx) * 100}%)`
              }}
              className={`mv-seg-thumb pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-[7px] bg-window dark:bg-elevated shadow-[0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-black/[0.04] dark:ring-white/[0.08] ${
                tabIdx >= 0 ? 'opacity-100' : 'opacity-0'
              }`}
            />

            <button
              type="button"
              onClick={() => onSelectNav({ type: 'tree' })}
              className={`relative z-[1] h-[25px] rounded-[7px] text-caption font-medium flex items-center justify-center transition-colors duration-150 active:scale-[0.97] ${
                selection.type === 'tree'
                  ? 'text-primary'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              目录
            </button>

            <button
              type="button"
              onClick={() => onSelectNav({ type: 'all' })}
              className={`relative z-[1] h-[25px] rounded-[7px] text-caption font-medium flex items-center justify-center gap-0.5 transition-colors duration-150 active:scale-[0.97] ${
                selection.type === 'all'
                  ? 'text-primary'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <span>全部</span>
              {(stats?.noteCount ?? 0) > 0 && (
                <span className="tabular-nums text-[10px] opacity-60">
                  {(stats?.noteCount ?? 0) > 99 ? '99+' : stats?.noteCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectNav({ type: 'favorites' })}
              className={`relative z-[1] h-[25px] rounded-[7px] text-caption font-medium flex items-center justify-center transition-colors duration-150 active:scale-[0.97] ${
                selection.type === 'favorites'
                  ? 'text-primary'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              收藏
            </button>

            <button
              type="button"
              onClick={() => onSelectNav({ type: 'trash' })}
              className={`relative z-[1] h-[25px] rounded-[7px] text-caption font-medium flex items-center justify-center gap-0.5 transition-colors duration-150 active:scale-[0.97] ${
                selection.type === 'trash'
                  ? 'text-primary'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <span>废纸篓</span>
              {(stats?.trashCount ?? 0) > 0 && (
                <span className="tabular-nums text-[10px] opacity-60">
                  {(stats?.trashCount ?? 0) > 99 ? '99+' : stats?.trashCount}
                </span>
              )}
            </button>
          </div>

          {/* Contextual Slim Bar (ONLY shown when filtering by tag, in Trash, or when conflicts exist) */}
          {selection.type === 'tag' && (
            <div className="flex items-center justify-between px-2 py-1 rounded-md bg-accent-soft text-caption mv-slide-down">
              <div className="flex items-center gap-1.5 min-w-0 text-accent font-medium">
                <Hash className="w-3 h-3 shrink-0" strokeWidth={2} />
                <span className="truncate">{title.replace(/^#/, '')}</span>
                <span className="tabular-nums opacity-75">{notes.length}</span>
              </div>
              <button
                type="button"
                onClick={() => onSelectNav({ type: 'tree' })}
                className="text-caption text-secondary hover:text-primary px-1 rounded-sm shrink-0"
              >
                清除
              </button>
            </div>
          )}

          {isTrashView && (notes.length > 0 || (stats?.trashCount ?? 0) > 0) && (
            <div className="flex items-center justify-between px-2 py-1 rounded-md bg-subtle text-caption mv-slide-down">
              <span className="text-secondary tabular-nums">
                共 {Math.max(notes.length, stats?.trashCount ?? 0)} 篇已删除笔记
              </span>
              <button
                type="button"
                disabled={emptyingTrash}
                onClick={onEmptyTrash}
                className="text-danger font-medium hover:underline disabled:opacity-50 shrink-0"
              >
                {emptyingTrash ? '清空中…' : '清空废纸篓'}
              </button>
            </div>
          )}

          {(stats?.conflictCount ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => onSelectNav({ type: 'conflicts' })}
              className={`w-full h-7 px-2.5 rounded-lg flex items-center gap-2 text-caption font-medium transition-colors ${
                selection.type === 'conflicts'
                  ? 'bg-warning text-white'
                  : 'bg-warning-soft text-primary hover:opacity-90'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 shrink-0 ${
                  selection.type === 'conflicts' ? 'text-white' : 'text-warning'
                }`}
                strokeWidth={1.75}
              />
              <span className="flex-1 text-left">同步冲突副本</span>
              <span className="tabular-nums font-semibold">{stats?.conflictCount}</span>
            </button>
          )}
        </div>

        {/* Zone 3: Full-Height Scrollable Workspace (Unified Tree OR Flat Apple Stream) */}
        <div
          ref={scrollAreaRef}
          tabIndex={0}
          onKeyDown={handleListKeyDown}
          className="mv-thin-scroll flex-1 min-h-0 overflow-y-auto px-2 pb-3 focus:outline-none"
        >
          {isTreeView ? (
            rootFolders.length === 0 &&
            rootNotes.length === 0 &&
            creatingParentId === undefined ? (
              <EmptyState
                compact
                icon={<FileText className="w-7 h-7" strokeWidth={1.5} />}
                title="暂无笔记"
                description="新建笔记或创建文件夹来组织知识"
                actions={
                  <Button variant="primary" size="sm" onClick={() => onCreateNote()}>
                    新建笔记
                  </Button>
                }
              />
            ) : (
              <div key="tree-view" className="space-y-0.5 pt-0.5 mv-view-enter">
                {/* Quiet Directory Tree Action Strip (only when folders exist) */}
                {folders.length > 0 && (
                  <div className="flex items-center justify-between px-2 pb-1 text-caption text-tertiary">
                    <span className="font-medium">
                      文件夹 · {folders.length}
                    </span>
                    <div className="flex items-center gap-0.5">
                      {selectedNoteId && (
                        <button
                          type="button"
                          title="定位当前笔记"
                          aria-label="定位当前笔记"
                          onClick={locateActiveNote}
                          className="p-1 rounded-sm text-tertiary hover:text-primary hover:bg-subtle transition-colors"
                        >
                          <Crosshair className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      )}
                      <button
                        type="button"
                        title={allFoldersCollapsed ? '展开全部文件夹' : '折叠全部文件夹'}
                        aria-label={allFoldersCollapsed ? '展开全部文件夹' : '折叠全部文件夹'}
                        onClick={toggleAllFolders}
                        className="p-1 rounded-sm text-tertiary hover:text-primary hover:bg-subtle transition-colors"
                      >
                        {allFoldersCollapsed ? (
                          <ChevronsUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                        ) : (
                          <ChevronsDownUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                      </button>
                      <button
                        type="button"
                        title="新建文件夹"
                        aria-label="新建文件夹"
                        onClick={() => {
                          setCreatingParentId(null)
                          setNewFolderName('')
                        }}
                        className="p-1 rounded-sm text-tertiary hover:text-primary hover:bg-subtle transition-colors"
                      >
                        <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                )}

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
                        if (e.key === 'Escape') setCreatingParentId(undefined)
                      }}
                      className="flex-1 min-w-0 h-7 text-footnote px-2 rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                    />
                    <IconButton label="确认" onClick={() => void submitCreateFolder()}>
                      <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton label="取消" onClick={() => setCreatingParentId(undefined)}>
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
                    rootFolders.length > 0 ? 'mt-2.5 pt-2 border-t border-separator/70' : ''
                  } ${dragOverRoot ? 'bg-accent-soft/70 ring-1 ring-accent/50' : ''}`}
                >
                  {rootFolders.length > 0 && (
                    <div className="group flex items-center justify-between px-2 pb-1 text-caption text-tertiary">
                      <span className="font-medium">
                        根目录{rootNotes.length > 0 ? ` · ${rootNotes.length}` : ''}
                      </span>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          title="新建根文件夹"
                          aria-label="新建根文件夹"
                          onClick={() => {
                            setCreatingParentId(null)
                            setNewFolderName('')
                          }}
                          className="p-0.5 rounded-sm text-secondary hover:text-primary hover:bg-subtle"
                        >
                          <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          title="新建根目录笔记"
                          aria-label="新建根目录笔记"
                          onClick={() => onCreateNote(null)}
                          className="p-0.5 rounded-sm text-secondary hover:text-primary hover:bg-subtle"
                        >
                          <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-0.5">
                    {rootNotes.map((n) => renderTreeNoteRow(n))}
                  </div>
                </div>

                {/* Quiet Ghost Trigger to Create Folder */}
                {creatingParentId === undefined && (
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingParentId(null)
                      setNewFolderName('')
                    }}
                    className="mt-2 w-full h-7 px-2 rounded-lg flex items-center gap-1.5 text-caption text-tertiary hover:text-secondary hover:bg-subtle/70 transition-colors"
                  >
                    <FolderPlus className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} />
                    <span>新建文件夹</span>
                  </button>
                )}
              </div>
            )
          ) : notes.length === 0 ? (
            <EmptyState
              compact
              icon={<FileText className="w-7 h-7" strokeWidth={1.5} />}
              title={
                filterText.trim()
                  ? '没有匹配的笔记'
                  : isTrashView
                    ? '废纸篓为空'
                    : selection.type === 'favorites'
                      ? '暂无收藏笔记'
                      : '暂无笔记'
              }
              description={filterText.trim() ? '换个关键词试试' : undefined}
              actions={
                !isTrashView && !filterText.trim() ? (
                  <Button variant="primary" size="sm" onClick={() => onCreateNote()}>
                    新建笔记
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div
              key={selection.type === 'tag' ? `tag-${selection.tagId}` : selection.type}
              className="pt-0.5 mv-view-enter"
            >
              {notes.map((note, idx) => {
                const isSelected = note.id === selectedNoteId
                const nextSelected = notes[idx + 1]?.id === selectedNoteId
                const folderName = note.folderId ? folderNameById.get(note.folderId) : null
                const hasSummary = Boolean(note.summary && note.summary.trim())

                return (
                  <div key={note.id} className="mv-note-item">
                    <div
                      data-note-id={note.id}
                      draggable={!isTrashView}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-markvault-note', note.id)
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onClick={() => onSelectNote(note.id)}
                      onDoubleClick={() => onFocusEditor()}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setCtxMenu({ note, x: e.clientX, y: e.clientY })
                      }}
                      className={`relative px-3 py-2.5 rounded-[10px] cursor-pointer transition-all duration-150 active:scale-[0.99] select-none ${
                        isSelected
                          ? 'bg-window dark:bg-elevated shadow-[0_1px_3px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.05] dark:ring-white/[0.08]'
                          : 'hover:bg-black/[0.038] dark:hover:bg-white/[0.045]'
                      }`}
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
                        <h3 className="text-footnote font-semibold text-primary truncate flex-1">
                          {note.title || '无标题笔记'}
                        </h3>
                        {note.isFavorite && (
                          <Star
                            className="w-3 h-3 text-warning fill-current shrink-0"
                            strokeWidth={1.75}
                          />
                        )}
                        <span className="shrink-0 tabular-nums text-[11px] text-tertiary">
                          {formatRelativeTime(note.updatedAt)}
                        </span>
                      </div>

                      {hasSummary && (
                        <p className="mt-1 text-caption text-secondary/90 truncate leading-relaxed">
                          {note.summary}
                        </p>
                      )}

                      {(folderName || note.tags.length > 0) && (
                        <div className="mt-1.5 flex items-center gap-1.5 overflow-hidden text-caption">
                          {folderName && (
                            <span className="inline-flex items-center gap-1 text-tertiary truncate max-w-[96px]">
                              <FolderIcon className="w-3 h-3 shrink-0" strokeWidth={1.65} />
                              <span className="truncate">{folderName}</span>
                            </span>
                          )}
                          {note.tags.slice(0, 2).map((t) => (
                            <span
                              key={t.id}
                              className="px-1.5 py-[1px] rounded-sm truncate max-w-[76px] bg-subtle border border-separator/60 text-secondary"
                            >
                              #{t.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {!isSelected && !nextSelected && idx < notes.length - 1 && (
                      <div className="mx-2.5 h-px bg-separator/60" />
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Zone 4: Quiet Borderless Spatial Footer Dock */}
        <div className="h-10 px-2.5 pb-1 bg-transparent flex items-center gap-0.5 shrink-0">
          <SyncStatusPill
            status={syncStatus}
            onSyncNow={onSyncNow}
            onResumeSync={onResumeSync}
            onOpenSyncSettings={(highlightIssue) => onOpenSettings('sync', highlightIssue)}
            onOpenSyncLogs={() => (onOpenSyncLogs ? onOpenSyncLogs() : onOpenSettings('sync', false))}
          />

          {onToggleWidget && (
            <IconButton
              label="桌面悬浮小工具"
              shortcut="Alt+Shift+Space"
              tooltipSide="top"
              onClick={onToggleWidget}
            >
              <PictureInPicture2 className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          )}

          {onOpenHelp && (
            <IconButton
              label="使用指南与快捷键"
              shortcut="Mod+/"
              tooltipSide="top"
              onClick={onOpenHelp}
            >
              <CircleHelp className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          )}

          <IconButton
            label="偏好设置"
            shortcut="Mod+,"
            tooltipSide="top"
            onClick={() => onOpenSettings('general', false)}
          >
            <Settings className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>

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
            onSelect={() => {
              onSelectNav({ type: 'tree' })
              setCreatingParentId(null)
              setNewFolderName('')
            }}
          />
          <MenuItem
            icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
            label="从模板新建…"
            onSelect={onOpenTemplates}
          />
          <MenuSeparator />
          <MenuItem
            icon={<Upload className="w-4 h-4" strokeWidth={1.75} />}
            label="导入文件…"
            onSelect={onImportAny}
          />
          <MenuItem
            icon={<FolderInput className="w-4 h-4" strokeWidth={1.75} />}
            label="导入 Markdown 文件夹…"
            onSelect={onImportFolder}
          />
          {onImportZipFolder && (
            <MenuItem
              icon={<Upload className="w-4 h-4" strokeWidth={1.75} />}
              label="导入 ZIP 压缩包…"
              onSelect={onImportZipFolder}
            />
          )}
        </PortalMenu>

        {/* Portal: Tag Filter Popover (cleanly separates active vs unused 0-count tags + inline rename) */}
        <PortalMenu
          open={tagMenuOpen}
          anchorEl={tagBtnRef.current}
          align="right"
          widthClass="w-56"
          onClose={() => {
            setTagMenuOpen(false)
            setRenamingTagId(null)
          }}
        >
          <div className="max-h-64 overflow-y-auto mv-thin-scroll">
          {tags.length === 0 ? (
            <div className="px-3 py-3 text-center text-caption text-tertiary">
              暂无标签，可在笔记顶部添加
            </div>
          ) : (
            <>
              {selection.type === 'tag' && (
                <>
                  <MenuItem
                    label="清除标签筛选"
                    onSelect={() => onSelectNav({ type: 'tree' })}
                  />
                  <MenuSeparator />
                </>
              )}
              {activeTags.length > 0 && (
                <>
                  <MenuSection title="按标签筛选" />
                  {activeTags.map((tag) => {
                    const isSelected = selection.type === 'tag' && selection.tagId === tag.id
                    if (renamingTagId === tag.id) {
                      return (
                        <div key={tag.id} className="flex items-center gap-1 px-1 py-0.5">
                          <input
                            autoFocus
                            value={renameTagText}
                            onChange={(e) => setRenameTagText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                void submitRenameTag()
                              } else if (e.key === 'Escape') {
                                e.preventDefault()
                                e.stopPropagation()
                                setRenamingTagId(null)
                              }
                            }}
                            className="flex-1 min-w-0 h-7 px-2 text-footnote rounded-md border border-accent bg-window text-primary focus:outline-none select-text"
                          />
                          <button
                            type="button"
                            aria-label="确认重命名"
                            onClick={() => void submitRenameTag()}
                            className="p-1 rounded-sm text-accent hover:bg-accent-soft"
                          >
                            <Check className="w-3.5 h-3.5" strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            aria-label="取消重命名"
                            onClick={() => setRenamingTagId(null)}
                            className="p-1 rounded-sm text-tertiary hover:bg-subtle hover:text-primary"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={2} />
                          </button>
                        </div>
                      )
                    }
                    return (
                      <div
                        key={tag.id}
                        className="group flex items-center gap-0.5 pr-1 rounded-md hover:bg-subtle"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectNav(
                              isSelected ? { type: 'tree' } : { type: 'tag', tagId: tag.id }
                            )
                            setTagMenuOpen(false)
                          }}
                          className="flex-1 min-w-0 h-7 px-2 flex items-center gap-1.5 text-footnote text-left text-primary"
                        >
                          <Hash className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                          <span className="truncate flex-1">{tag.name}</span>
                          <span className="text-caption tabular-nums text-tertiary">
                            {tag.noteCount ?? 0}
                          </span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2.2} />
                          )}
                        </button>
                        {onRenameTag && (
                          <button
                            type="button"
                            title="重命名标签"
                            aria-label={`重命名标签 ${tag.name}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setRenamingTagId(tag.id)
                              setRenameTagText(tag.name)
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded-sm text-tertiary hover:text-primary hover:bg-subtle-hover transition-all"
                          >
                            <Pencil className="w-3 h-3" strokeWidth={1.75} />
                          </button>
                        )}
                        <button
                          type="button"
                          title="删除标签"
                          aria-label={`删除标签 ${tag.name}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setTagMenuOpen(false)
                            void confirm({
                              title: `删除标签「#${tag.name}」？`,
                              message: '将从所有关联笔记中移除此标签，笔记正文不会受影响。',
                              confirmText: '删除标签',
                              destructive: true
                            }).then((ok) => {
                              if (ok) void onDeleteTag(tag.id)
                            })
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-sm text-tertiary hover:text-danger hover:bg-danger-soft transition-all"
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                      </div>
                    )
                  })}
                </>
              )}

              {unusedTags.length > 0 && (
                <>
                  {activeTags.length > 0 && <MenuSeparator />}
                  <MenuSection title="未使用标签" />
                  {unusedTags.map((tag) => (
                    <div
                      key={tag.id}
                      className="group flex items-center gap-1 pr-1 rounded-md hover:bg-subtle"
                    >
                      <span className="flex-1 min-w-0 h-7 px-2 flex items-center gap-1.5 text-caption text-tertiary">
                        <Hash className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                        <span className="truncate flex-1">{tag.name}</span>
                      </span>
                      <button
                        type="button"
                        aria-label={`删除未使用标签 ${tag.name}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void onDeleteTag(tag.id)
                        }}
                        className="p-1 rounded-sm text-tertiary hover:text-danger hover:bg-danger-soft transition-colors"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
          </div>
        </PortalMenu>

        {/* Portal: Sort Menu (supports Asc/Desc toggling on re-click) */}
        <PortalMenu
          open={sortMenuOpen}
          anchorEl={sortBtnRef.current}
          align="right"
          widthClass="w-44"
          onClose={() => setSortMenuOpen(false)}
        >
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
                className={`w-full h-[30px] px-2.5 rounded-lg text-left flex items-center gap-2 transition-colors select-none ${
                  active
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-primary hover:bg-subtle'
                }`}
              >
                <span className="flex-1 truncate text-body">{SORT_LABELS[key]}</span>
                {active && (
                  <span className="inline-flex items-center gap-0.5 text-caption shrink-0">
                    {sortDir === 'asc' ? (
                      <>
                        <ArrowUp className="w-3 h-3" strokeWidth={2.2} />
                        <span>升序</span>
                      </>
                    ) : (
                      <>
                        <ArrowDown className="w-3 h-3" strokeWidth={2.2} />
                        <span>降序</span>
                      </>
                    )}
                  </span>
                )}
              </button>
            )
          })}
        </PortalMenu>

        {/* Portal: Vault Menu */}
        <PortalMenu
          open={vaultMenuOpen}
          anchorEl={vaultBtnRef.current}
          align="left"
          widthClass="w-52"
          onClose={() => setVaultMenuOpen(false)}
        >
          <MenuItem
            icon={<FolderOpen className="w-4 h-4" strokeWidth={1.75} />}
            label={isMac ? '在访达中显示仓库' : '在资源管理器中显示'}
            onSelect={onOpenVaultInOs}
          />
          <MenuSeparator />
          <MenuItem
            icon={<ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />}
            label="切换或恢复仓库…"
            onSelect={onSwitchVault}
          />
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
            ) : (
              <>
                <MenuItem
                  icon={<Pin className="w-4 h-4" strokeWidth={1.75} />}
                  label={ctxMenu.note.isPinned ? '取消置顶' : '置顶笔记'}
                  onSelect={() => onTogglePin(ctxMenu.note)}
                />
                <MenuItem
                  icon={<Star className="w-4 h-4" strokeWidth={1.75} />}
                  label={ctxMenu.note.isFavorite ? '取消收藏' : '加入收藏夹'}
                  onSelect={() => onToggleFavorite(ctxMenu.note)}
                />
                {onCopyWikiLink && (
                  <MenuItem
                    icon={<FileSymlink className="w-4 h-4" strokeWidth={1.75} />}
                    label="复制双链 [[标题]]"
                    onSelect={() => onCopyWikiLink(ctxMenu.note)}
                  />
                )}
                <MenuItem
                  icon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
                  label="创建副本"
                  onSelect={() => onDuplicateNote(ctxMenu.note.id)}
                />
                {onSaveAsTemplate && (
                  <MenuItem
                    icon={<BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />}
                    label="存为我的模板"
                    onSelect={() => onSaveAsTemplate(ctxMenu.note.id)}
                  />
                )}
                {folderHierarchy.length > 0 && (
                  <>
                    <MenuSeparator />
                    <MenuSection title="移动到文件夹" />
                    <MenuItem
                      label="根目录"
                      checked={!ctxMenu.note.folderId}
                      onSelect={() => void onMoveNoteToFolder(ctxMenu.note.id, null)}
                    />
                    {folderHierarchy.map(({ folder: f, pathLabel }) => (
                      <MenuItem
                        key={f.id}
                        label={pathLabel}
                        checked={ctxMenu.note.folderId === f.id}
                        onSelect={() => {
                          expandFolder(f.id)
                          void onMoveNoteToFolder(ctxMenu.note.id, f.id)
                        }}
                      />
                    ))}
                  </>
                )}
                <MenuSeparator />
                <MenuItem
                  icon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
                  label="移到废纸篓"
                  danger
                  onSelect={() => onDeleteNote(ctxMenu.note)}
                />
              </>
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
      </aside>
    )
  }
)

UnifiedSidebar.displayName = 'UnifiedSidebar'
