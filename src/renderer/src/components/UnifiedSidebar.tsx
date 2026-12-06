import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  SquarePen,
  ChevronDown,
  ChevronRight,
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
  CheckSquare,
  LibraryBig,
  FolderTree,
  Tags,
  FileSymlink,
  BookmarkPlus,
  Crosshair,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleHelp,
  Braces,
  Database,
  Puzzle,
  Wand2,
  Code,
  Terminal,
  Clock,
  Table as TableIcon
} from 'lucide-react'
import type {
  Folder,
  InstalledPluginRecord,
  NoteSummary,
  PluginIconName,
  SyncStatus,
  Tag,
  VaultStats
} from '@shared/types'
import type { NavSelection, NoteSortBy, NoteSortDir } from '../hooks/useVault'
import { formatRelativeTime } from '../utils/format'
import { buildFolderHierarchy, getFolderAncestorIds } from '../utils/folders'
import {
  Button,
  EmptyState,
  IconButton,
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
  visible: boolean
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
  onOpenTasks?: () => void
  pinnedPlugins?: InstalledPluginRecord[]
  onOpenPluginCenter?: () => void
  onOpenPlugin?: (pluginId: string) => void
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

function renderSidebarPluginIcon(icon: PluginIconName): React.ReactNode {
  const cls = 'w-3 h-3 shrink-0'
  switch (icon) {
    case 'braces':
      return <Braces className={`${cls} text-[var(--mv-fill-important)]`} strokeWidth={2} />
    case 'database':
      return <Database className={`${cls} text-accent`} strokeWidth={2} />
    case 'code':
      return <Code className={`${cls} text-accent`} strokeWidth={2} />
    case 'hash':
      return <Hash className={`${cls} text-warning`} strokeWidth={2} />
    case 'clock':
      return <Clock className={`${cls} text-secondary`} strokeWidth={2} />
    case 'table':
      return <TableIcon className={`${cls} text-success`} strokeWidth={2} />
    case 'terminal':
      return <Terminal className={`${cls} text-secondary`} strokeWidth={2} />
    case 'file-text':
      return <FileText className={`${cls} text-secondary`} strokeWidth={2} />
    case 'sparkles':
      return <Sparkles className={`${cls} text-accent`} strokeWidth={2} />
    default:
      return <Wand2 className={`${cls} text-[var(--mv-fill-important)]`} strokeWidth={2} />
  }
}

interface NavigationItemProps {
  icon: React.ReactNode
  label: string
  active?: boolean
  count?: number
  danger?: boolean
  title?: string
  expanded?: boolean
  onClick: () => void
}

const NavigationItem = React.forwardRef<HTMLButtonElement, NavigationItemProps>(
  ({ icon, label, active, count, danger, title, expanded, onClick }, ref) => (
    <button
      ref={ref}
      type="button"
      title={title || label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      aria-expanded={expanded}
      data-selected={Boolean(active)}
      className="mv-navigation-item mv-keyboard-focus"
      onClick={onClick}
    >
      <span className="mv-navigation-icon" aria-hidden="true">{icon}</span>
      <span className="truncate flex-1 text-left">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="mv-navigation-count" data-danger={Boolean(danger)}>
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  )
)
NavigationItem.displayName = 'NavigationItem'

export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = React.memo(
  ({
    width,
    visible,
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
    onOpenTasks,
    pinnedPlugins = [],
    onOpenPluginCenter,
    onOpenPlugin,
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
    const [locateRequest, setLocateRequest] = useState(0)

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

    const selectedSummary = notes.find((n) => n.id === selectedNoteId)
    const selectedFolderId = selectedSummary?.folderId
    const selectedInList = Boolean(selectedSummary)

    const locateActiveNote = () => {
      if (!isTreeView) onSelectNav({ type: 'tree' })
      setLocateRequest((request) => request + 1)
    }

    // Reveal notes opened from global search, tabs, links, or the explicit locate action.
    useEffect(() => {
      if (!visible || !isTreeView || !selectedNoteId || !selectedInList) return
      if (selectedFolderId) {
        const ancestors = getFolderAncestorIds(folders, selectedFolderId)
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
    }, [visible, isTreeView, selectedNoteId, selectedFolderId, selectedInList, folders, locateRequest])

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
      if (e.target instanceof Element && e.target.closest('input, textarea, button, [role=button]')) return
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
          data-selected={isSelected}
          title={note.title || '无标题笔记'}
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
          className="mv-tree-item mv-sidebar-note group relative h-8 px-2.5 rounded-lg flex items-center gap-2 cursor-pointer transition-colors duration-150 select-none"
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

          <span className={`text-footnote truncate flex-1 ${isSelected ? 'font-semibold' : ''}`}>
            {note.title || '无标题笔记'}
          </span>

          {note.isFavorite && (
            <Star
              className="w-3 h-3 text-warning fill-current shrink-0"
              strokeWidth={1.75}
            />
          )}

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
                    <button
                      type="button"
                      title={folder.name}
                      aria-label={folder.name}
                      aria-expanded={isExp}
                      onClick={() => toggleFolderExpand(folder.id)}
                      className="mv-keyboard-focus flex items-center flex-1 min-w-0 gap-1.5 h-full rounded-md text-left"
                    >
                      <ChevronRight className="w-3.5 h-3.5 mv-chevron text-tertiary shrink-0" data-open={isExp} strokeWidth={1.85} />
                      {isExp ? (
                        <FolderOpen className="w-4 h-4 shrink-0 text-accent" strokeWidth={1.65} />
                      ) : (
                        <FolderIcon className="w-4 h-4 shrink-0 text-secondary" strokeWidth={1.65} />
                      )}
                      <span className="truncate flex-1 font-medium">{folder.name}</span>
                    </button>

                    <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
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

                    <span className="group-hover:hidden group-focus-within:hidden text-caption tabular-nums text-tertiary pr-1 shrink-0">
                      {totalCount}
                    </span>
                  </div>
                )}

                <div className="mv-accordion" data-open={isExp} inert={!isExp}>
                  <div className="mv-accordion-inner">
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

    const beginCreateFolder = () => {
      onSelectNav({ type: 'tree' })
      setCreatingParentId(null)
      setNewFolderName('')
    }

    return (
      <aside className="mv-library-layout h-full flex select-none" style={{ width: `min(${width}px, 43vw)` }}>
        <nav className="mv-primary-navigation flex flex-col min-h-0 shrink-0" aria-label="工作台导航">
          <div className="px-2.5 pt-3 pb-2.5 shrink-0">
            <button
              ref={vaultBtnRef}
              type="button"
              aria-label="切换笔记仓库"
              aria-expanded={vaultMenuOpen}
              onClick={() => setVaultMenuOpen((v) => !v)}
              className="mv-vault-switch mv-keyboard-focus w-full flex items-center gap-2 text-left min-w-0"
            >
              <span className="mv-vault-mark w-7 h-7 text-footnote font-bold flex items-center justify-center shrink-0 uppercase">
                {(vaultName || 'M').slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-caption text-tertiary">当前仓库</span>
                <span className="block truncate text-body font-semibold text-primary">{vaultName}</span>
              </span>
              <ChevronDown className="w-3 h-3 text-tertiary shrink-0" strokeWidth={2} />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-2 pb-2">
            <section className="mv-navigation-group" aria-label="笔记管理">
              <h2>笔记管理</h2>
              <NavigationItem icon={<LibraryBig />} label="全部笔记" active={selection.type === 'all'} count={stats?.noteCount} onClick={() => onSelectNav({ type: 'all' })} />
              <NavigationItem icon={<FolderTree />} label="文件目录" active={selection.type === 'tree' || selection.type === 'folder'} onClick={() => onSelectNav({ type: 'tree' })} />
              <NavigationItem icon={<Star />} label="收藏夹" active={selection.type === 'favorites'} onClick={() => onSelectNav({ type: 'favorites' })} />
              <NavigationItem ref={tagBtnRef} icon={<Tags />} label="标签筛选" active={selection.type === 'tag'} expanded={tagMenuOpen} onClick={() => setTagMenuOpen((v) => !v)} />
              <NavigationItem icon={<Trash2 />} label="废纸篓" active={isTrashView} count={stats?.trashCount} onClick={() => onSelectNav({ type: 'trash' })} />
              {(stats?.conflictCount ?? 0) > 0 && (
                <NavigationItem icon={<AlertTriangle />} label="同步冲突" active={selection.type === 'conflicts'} count={stats?.conflictCount} danger onClick={() => onSelectNav({ type: 'conflicts' })} />
              )}
            </section>
            {(onOpenDailyNote || onOpenDailyHub || onOpenTasks || onOpenInsights) && (
              <section className="mv-navigation-group" aria-label="日程与统计">
                <h2>日程与统计</h2>
                {onOpenDailyNote && <NavigationItem icon={<CalendarDays />} label="今日日记" title={`今日日记 (${formatShortcut('Mod+Shift+D', isMac)})`} onClick={onOpenDailyNote} />}
                {onOpenDailyHub && <NavigationItem icon={<Bell />} label="日程提醒" count={dueReminderCount || pendingReminderCount} danger={dueReminderCount > 0} onClick={onOpenDailyHub} />}
                {onOpenTasks && <NavigationItem icon={<CheckSquare />} label="笔记待办" onClick={onOpenTasks} />}
                {onOpenInsights && <NavigationItem icon={<Activity />} label="写作统计" onClick={onOpenInsights} />}
              </section>
            )}
            <section className="mv-navigation-group" aria-label="工具">
              <h2>工具</h2>
              {onOpenPluginCenter && <NavigationItem icon={<Puzzle />} label="插件中心" onClick={onOpenPluginCenter} />}
              <NavigationItem icon={<BookmarkPlus />} label="笔记模板" onClick={onOpenTemplates} />
              <NavigationItem icon={<Upload />} label="导入文件" onClick={onImportAny} />
              {onToggleWidget && <NavigationItem icon={<PictureInPicture2 />} label="桌面小工具" onClick={onToggleWidget} />}
            </section>
            {onOpenPlugin && pinnedPlugins.length > 0 && (
              <section className="mv-navigation-group" aria-label="常用插件">
                <h2>常用插件</h2>
                {pinnedPlugins.map((rec) => (
                  <NavigationItem
                    key={rec.manifest.id}
                    icon={renderSidebarPluginIcon(rec.manifest.icon)}
                    label={rec.manifest.shortName || rec.manifest.name}
                    title={rec.manifest.name}
                    onClick={() => onOpenPlugin(rec.manifest.id)}
                  />
                ))}
              </section>
            )}
          </div>
          <div className="mv-navigation-footer px-2 py-2 shrink-0">
            <NavigationItem icon={<Settings />} label="偏好设置" onClick={() => onOpenSettings('general', false)} />
            {onOpenHelp && <NavigationItem icon={<CircleHelp />} label="使用指南" onClick={onOpenHelp} />}
            <div className="flex px-0.5 pt-1">
              <SyncStatusPill
                status={syncStatus}
                onSyncNow={onSyncNow}
                onResumeSync={onResumeSync}
                onOpenSyncSettings={(highlightIssue) => onOpenSettings('sync', highlightIssue)}
                onOpenSyncLogs={() => (onOpenSyncLogs ? onOpenSyncLogs() : onOpenSettings('sync', false))}
              />
            </div>
          </div>
        </nav>

        <section className="mv-library-browser min-w-0 flex-1 h-full flex flex-col" aria-label="笔记浏览器">
          <div className="mv-library-header shrink-0">
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <h2 className="mv-library-title truncate" title={title}>{selection.type === 'tree' ? '文件目录' : title}</h2>
                <p className="text-caption text-tertiary tabular-nums">{notes.length} 篇笔记{filterText.trim() ? ' · 筛选结果' : ''}</p>
              </div>
              {selectedNoteId && (
                <IconButton label="定位当前笔记" onClick={locateActiveNote}>
                  <Crosshair className="w-4 h-4" strokeWidth={1.75} />
                </IconButton>
              )}
              {selection.type === 'tree' && (
                <IconButton label="新建文件夹" onClick={beginCreateFolder}>
                  <FolderPlus className="w-4 h-4" strokeWidth={1.75} />
                </IconButton>
              )}
              <IconButton
                ref={composeBtnRef}
                label="新建文件夹、模板或导入"
                active={composeMenuOpen}
                onClick={() => setComposeMenuOpen((v) => !v)}
              >
                <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
            </div>
            <div className="flex items-center gap-1.5 mt-3">
              <div className="mv-sidebar-search relative flex-1 min-w-0 rounded-lg">
                <Search className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                <input
                  type="text"
                  aria-label="筛选当前列表"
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
                  placeholder="筛选当前列表…"
                  className="w-full h-8 pl-8 pr-7 text-footnote bg-transparent text-primary placeholder:text-tertiary select-text"
                />
                {filterText && (
                  <button type="button" aria-label="清除搜索" onClick={() => onFilterTextChange('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-sm text-tertiary hover:text-primary">
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
              </div>
              <IconButton ref={sortBtnRef} label={`排序：${SORT_LABELS[sortBy]}（${sortDir === 'asc' ? '升序' : '降序'}）`} active={sortMenuOpen} onClick={() => setSortMenuOpen((v) => !v)}>
                <ArrowUpDown className="w-3.5 h-3.5" strokeWidth={1.85} />
              </IconButton>
            </div>
            {isTrashView && (notes.length > 0 || (stats?.trashCount ?? 0) > 0) && (
              <div className="mt-2.5 flex items-center justify-between gap-1 px-1 text-caption">
                <span className="text-secondary tabular-nums">共 {Math.max(notes.length, stats?.trashCount ?? 0)} 篇已删除笔记</span>
                <button type="button" disabled={emptyingTrash} onClick={onEmptyTrash} className="text-danger font-medium hover:underline disabled:opacity-50 shrink-0">
                  {emptyingTrash ? '清空中…' : '清空废纸篓'}
                </button>
              </div>
            )}
          </div>

          {/* Folder tree or filtered note list */}
          <div
            ref={scrollAreaRef}
            tabIndex={0}
            onKeyDown={handleListKeyDown}
            className="mv-thin-scroll mv-library-list flex-1 min-h-0 overflow-y-auto px-2 pb-3 focus:outline-none"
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
                  <div className="mv-sidebar-section flex items-center justify-between px-2 pt-1 pb-1 text-caption">
                    <span className="font-medium">文件夹 · {folders.length}</span>
                    {folders.length > 0 && (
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
                    )}
                  </div>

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
                      rootFolders.length > 0 ? 'mt-2.5 pt-2 border-t border-separator' : ''
                    } ${dragOverRoot ? 'bg-accent-soft/70 ring-1 ring-accent/50' : ''}`}
                  >
                    {rootFolders.length > 0 && (
                      <div className="mv-sidebar-section group flex items-center justify-between px-2 pb-1 text-caption">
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
                        data-selected={isSelected}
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
                        className="mv-sidebar-note relative px-2.5 py-2 rounded-lg cursor-pointer transition-colors duration-150 select-none"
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
                          <h3 className="text-footnote font-semibold truncate flex-1">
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
                          <p className="mt-1 text-caption text-secondary truncate leading-relaxed">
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

        </section>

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
