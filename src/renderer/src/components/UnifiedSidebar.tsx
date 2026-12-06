import React, { useMemo, useRef, useState } from 'react'
import {
  SquarePen,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  Search,
  ArrowUpDown,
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
  Activity
} from 'lucide-react'
import type { Folder, NoteSummary, SyncStatus, Tag, VaultStats } from '@shared/types'
import type { NavSelection, NoteSortBy } from '../hooks/useVault'
import { formatRelativeTime } from '../utils/format'
import {
  Button,
  EmptyState,
  IconButton,
  Kbd,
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
  onDeleteTag: (tagId: string) => Promise<void>
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onDuplicateNote: (id: string) => void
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
    onDeleteTag,
    onTogglePin,
    onToggleFavorite,
    onDuplicateNote,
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
    dueReminderCount = 0,
    pendingReminderCount = 0,
    onOpenDailyNote,
    onOpenDailyHub,
    onOpenInsights,
    onToggleWidget,
    onOpenSettings
  }) => {
    const confirm = useConfirm()

    const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
    const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined)
    const [newFolderName, setNewFolderName] = useState('')
    const [renamingId, setRenamingId] = useState<string | null>(null)
    const [renameText, setRenameText] = useState('')
    const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
    const [dragOverRoot, setDragOverRoot] = useState(false)

    const [composeMenuOpen, setComposeMenuOpen] = useState(false)
    const [tagMenuOpen, setTagMenuOpen] = useState(false)
    const [sortMenuOpen, setSortMenuOpen] = useState(false)
    const [vaultMenuOpen, setVaultMenuOpen] = useState(false)
    const [ctxMenu, setCtxMenu] = useState<{ note: NoteSummary; x: number; y: number } | null>(null)

    const composeBtnRef = useRef<HTMLButtonElement | null>(null)
    const tagBtnRef = useRef<HTMLButtonElement | null>(null)
    const sortBtnRef = useRef<HTMLButtonElement | null>(null)
    const vaultBtnRef = useRef<HTMLButtonElement | null>(null)
    const scrollAreaRef = useRef<HTMLDivElement | null>(null)

    const isTrashView = selection.type === 'trash'
    const isTreeView = selection.type === 'tree' && !filterText.trim()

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

    const expandFolder = (id: string) => {
      setExpandedFolders((prev) => (prev[id] === true ? prev : { ...prev, [id]: true }))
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
          className={`mv-tree-item group relative h-8 pl-2.5 pr-2 rounded-lg flex items-center gap-2 cursor-pointer transition-colors duration-150 active:scale-[0.99] select-none ${
            isSelected
              ? 'bg-selected text-primary font-medium'
              : 'text-primary/90 hover:bg-subtle'
          }`}
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-0.5 top-2 bottom-2 w-[2.5px] rounded-full bg-accent transition-opacity duration-150 ${
              isSelected ? 'opacity-100' : 'opacity-0'
            }`}
          />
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
                    className={`group h-8 px-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer text-footnote transition-colors duration-150 select-none ${
                      isDragTarget
                        ? 'bg-accent-soft ring-1 ring-accent/60 text-primary'
                        : 'text-primary hover:bg-subtle'
                    }`}
                  >
                    <span className="w-4 h-4 flex items-center justify-center shrink-0 text-tertiary group-hover:text-secondary">
                      <ChevronRight
                        className="w-3.5 h-3.5 mv-chevron"
                        data-open={isExp}
                        strokeWidth={1.85}
                      />
                    </span>

                    {isExp ? (
                      <FolderOpen
                        className="w-4 h-4 shrink-0 text-secondary"
                        strokeWidth={1.65}
                      />
                    ) : (
                      <FolderIcon
                        className="w-4 h-4 shrink-0 text-secondary"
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
                        title="新建子文件夹"
                        aria-label="新建子文件夹"
                        onClick={(e) => {
                          e.stopPropagation()
                          expandFolder(folder.id)
                          setCreatingParentId(folder.id)
                          setNewFolderName('')
                        }}
                        className="p-1 rounded-sm text-secondary hover:text-primary hover:bg-subtle-hover transition-colors"
                      >
                        <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        title="重命名文件夹"
                        aria-label="重命名文件夹"
                        onClick={(e) => {
                          e.stopPropagation()
                          setRenamingId(folder.id)
                          setRenameText(folder.name)
                        }}
                        className="p-1 rounded-sm text-secondary hover:text-primary hover:bg-subtle-hover transition-colors"
                      >
                        <Pencil className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        title="删除文件夹"
                        aria-label="删除文件夹"
                        onClick={(e) => {
                          e.stopPropagation()
                          void confirm({
                            title: `删除文件夹「${folder.name}」？`,
                            message: '此文件夹下的笔记将移到废纸篓，之后可在废纸篓中恢复。',
                            confirmText: '删除文件夹',
                            destructive: true
                          }).then((ok) => {
                            if (ok) void onDeleteFolder(folder.id)
                          })
                        }}
                        className="p-1 rounded-sm text-secondary hover:bg-danger-soft hover:text-danger transition-colors"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    </div>

                    <span className="group-hover:hidden text-caption tabular-nums text-tertiary pr-1 shrink-0">
                      {totalCount}
                    </span>
                  </div>
                )}

                <div className="mv-accordion" data-open={isExp}>
                  <div className="mv-accordion-inner">
                    <div className="ml-3 pl-2 border-l border-separator/70 space-y-0.5 py-0.5">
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
        className="shrink-0 h-full flex flex-col bg-sidebar border-r border-separator select-none"
      >
        {/* Zone 1: Integrated 48px Apple Titlebar (Vault Switcher + Compose + More + Collapse) */}
        <div
          className={`h-12 shrink-0 titlebar-drag flex items-center justify-between gap-1 ${
            isMac ? 'pl-[78px] pr-2' : 'px-3'
          }`}
        >
          <button
            ref={vaultBtnRef}
            type="button"
            onClick={() => setVaultMenuOpen((v) => !v)}
            className="titlebar-no-drag min-w-0 h-7 px-2 -ml-1 rounded-md flex items-center gap-1 text-footnote font-semibold text-primary hover:bg-subtle transition-colors active:scale-[0.98]"
          >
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

        {/* Zone 2: Ultra-Compact Control Strip (Search + Tag Filter + Sort + 4-Tab Sliding Pill) */}
        <div className="px-2.5 pb-2 space-y-2 shrink-0">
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
                placeholder="搜索笔记…"
                className="w-full h-8 pl-7 pr-9 text-footnote rounded-lg bg-subtle border border-transparent text-primary placeholder:text-tertiary hover:bg-subtle-hover/70 focus:bg-window focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none transition-colors select-text"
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
              label={`排序：${SORT_LABELS[sortBy]}`}
              active={sortMenuOpen}
              onClick={() => setSortMenuOpen((v) => !v)}
            >
              <ArrowUpDown className="w-3.5 h-3.5" strokeWidth={1.85} />
            </IconButton>
          </div>

          {/* Quiet Architectural Quick Workspace Row (flat, borderless, zero pill noise) */}
          {(onOpenDailyNote || onOpenDailyHub || onOpenInsights) && (
            <div className="grid grid-cols-3 gap-0.5 py-0.5 border-y border-separator/75">
              {onOpenDailyNote && (
                <button
                  type="button"
                  title="打开今日日记 (⌘⇧D)"
                  onClick={onOpenDailyNote}
                  className="group h-7 px-1.5 rounded-md hover:bg-subtle flex items-center justify-center gap-1.5 text-caption font-medium text-secondary hover:text-primary transition-colors duration-150 active:scale-[0.98]"
                >
                  <CalendarDays
                    className="w-3.5 h-3.5 text-tertiary group-hover:text-accent shrink-0 transition-colors"
                    strokeWidth={1.8}
                  />
                  <span className="truncate">日记</span>
                </button>
              )}

              {onOpenDailyHub && (
                <button
                  type="button"
                  title={
                    dueReminderCount > 0
                      ? `日程与提醒（${dueReminderCount} 条到期 · ⌘⇧T）`
                      : pendingReminderCount > 0
                        ? `日程与提醒（${pendingReminderCount} 条待办 · ⌘⇧T）`
                        : '日程与提醒 (⌘⇧T)'
                  }
                  onClick={onOpenDailyHub}
                  className={`group h-7 px-1.5 rounded-md flex items-center justify-center gap-1 text-caption font-medium transition-colors duration-150 active:scale-[0.98] ${
                    dueReminderCount > 0
                      ? 'text-danger hover:bg-danger-soft/70'
                      : 'text-secondary hover:bg-subtle hover:text-primary'
                  }`}
                >
                  <Bell
                    className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                      dueReminderCount > 0 ? 'text-danger' : 'text-tertiary group-hover:text-warning'
                    }`}
                    strokeWidth={1.8}
                  />
                  <span className="truncate">提醒</span>
                  {(dueReminderCount > 0 || pendingReminderCount > 0) && (
                    <span
                      className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                        dueReminderCount > 0 ? 'text-danger' : 'text-accent'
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
                  className="group h-7 px-1.5 rounded-md hover:bg-subtle flex items-center justify-center gap-1.5 text-caption font-medium text-secondary hover:text-primary transition-colors duration-150 active:scale-[0.98]"
                >
                  <Activity
                    className="w-3.5 h-3.5 text-tertiary group-hover:text-success shrink-0 transition-colors"
                    strokeWidth={1.8}
                  />
                  <span className="truncate">看板</span>
                </button>
              )}
            </div>
          )}

          {/* 4-Tab GPU Sliding Switcher: 目录 · 全部 · 收藏 · 废纸篓 */}
          <div className="relative grid grid-cols-4 p-0.5 rounded-lg bg-subtle border border-separator/80">
            <span
              aria-hidden="true"
              style={{
                width: 'calc((100% - 4px) / 4)',
                transform: `translateX(${Math.max(0, tabIdx) * 100}%)`
              }}
              className={`mv-seg-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 rounded-md bg-elevated shadow-card ring-1 ring-black/[0.04] dark:ring-white/[0.07] mv-sheen ${
                tabIdx >= 0 ? 'opacity-100' : 'opacity-0'
              }`}
            />

            <button
              type="button"
              onClick={() => onSelectNav({ type: 'tree' })}
              className={`relative z-[1] h-6 rounded-md text-caption font-medium flex items-center justify-center transition-colors duration-150 active:scale-[0.97] ${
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
              className={`relative z-[1] h-6 rounded-md text-caption font-medium flex items-center justify-center gap-0.5 transition-colors duration-150 active:scale-[0.97] ${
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
              className={`relative z-[1] h-6 rounded-md text-caption font-medium flex items-center justify-center transition-colors duration-150 active:scale-[0.97] ${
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
              className={`relative z-[1] h-6 rounded-md text-caption font-medium flex items-center justify-center gap-0.5 transition-colors duration-150 active:scale-[0.97] ${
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

          {isTrashView && notes.length > 0 && (
            <div className="flex items-center justify-between px-2 py-1 rounded-md bg-subtle text-caption mv-slide-down">
              <span className="text-secondary tabular-nums">共 {notes.length} 篇已删除笔记</span>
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
                      className={`relative pl-3 pr-2.5 py-2.5 rounded-lg cursor-pointer transition-colors duration-150 active:scale-[0.99] select-none ${
                        isSelected ? 'bg-selected' : 'hover:bg-subtle'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute left-0.5 top-2.5 bottom-2.5 w-[2.5px] rounded-full bg-accent transition-opacity duration-150 ${
                          isSelected ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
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

        {/* Zone 4: Airy Single-Row Minimal Footer (36px, aligned flush with EditorFooter) */}
        <div className="h-9 px-2 border-t border-separator bg-sidebar/80 flex items-center gap-1 shrink-0">
          <SyncStatusPill
            status={syncStatus}
            onSyncNow={onSyncNow}
            onResumeSync={onResumeSync}
            onOpenSyncSettings={(highlightIssue) => onOpenSettings('sync', highlightIssue)}
            onOpenSyncLogs={() => onOpenSettings('sync', false)}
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

        {/* Portal: Tag Filter Popover (cleanly separates active vs unused 0-count tags) */}
        <PortalMenu
          open={tagMenuOpen}
          anchorEl={tagBtnRef.current}
          align="right"
          widthClass="w-52"
          onClose={() => setTagMenuOpen(false)}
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
                    return (
                      <div
                        key={tag.id}
                        className="group flex items-center gap-1 pr-1 rounded-md hover:bg-subtle"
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
                        <button
                          type="button"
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

        {/* Portal: Sort Menu */}
        <PortalMenu
          open={sortMenuOpen}
          anchorEl={sortBtnRef.current}
          align="right"
          widthClass="w-36"
          onClose={() => setSortMenuOpen(false)}
        >
          {(['updated_at', 'created_at', 'title'] as const).map((key) => (
            <MenuItem
              key={key}
              label={SORT_LABELS[key]}
              checked={sortBy === key}
              onSelect={() => onSortByChange(key)}
            />
          ))}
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
          widthClass="w-48"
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
                <MenuItem
                  icon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
                  label="创建副本"
                  onSelect={() => onDuplicateNote(ctxMenu.note.id)}
                />
                {folders.length > 0 && (
                  <>
                    <MenuSeparator />
                    <MenuSection title="移动到文件夹" />
                    <MenuItem
                      label="根目录"
                      checked={!ctxMenu.note.folderId}
                      onSelect={() => void onMoveNoteToFolder(ctxMenu.note.id, null)}
                    />
                    {folders.map((f) => (
                      <MenuItem
                        key={f.id}
                        label={f.name}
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
      </aside>
    )
  }
)

UnifiedSidebar.displayName = 'UnifiedSidebar'
