import React, { useRef, useState } from 'react'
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
  HardDrive,
  Settings,
  ArrowLeftRight,
  FileText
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
  onCreateNote: () => void
  onOpenTemplates: () => void
  onImportAny: () => void
  onImportFolder: () => void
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
  onSwitchVault: () => void
  onOpenVaultInOs: () => void
  onSyncNow: () => void
  onResumeSync: () => void
  onOpenSettings: (
    tab?: 'general' | 'appearance' | 'sync' | 'storage' | 'about',
    highlightIssue?: boolean
  ) => void
}

const SORT_LABELS: Record<NoteSortBy, string> = {
  updated_at: '按修改时间',
  created_at: '按创建时间',
  title: '按标题排序'
}

export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = ({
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
  onSwitchVault,
  onOpenVaultInOs,
  onSyncNow,
  onResumeSync,
  onOpenSettings
}) => {
  const confirm = useConfirm()

  const [foldersSectionOpen, setFoldersSectionOpen] = useState(true)
  const [tagsSectionOpen, setTagsSectionOpen] = useState(true)
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined)
  const [newFolderName, setNewFolderName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)

  const [composeMenuOpen, setComposeMenuOpen] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false)
  const [ctxMenu, setCtxMenu] = useState<{ note: NoteSummary; x: number; y: number } | null>(null)
  const [tagCtxMenu, setTagCtxMenu] = useState<{ tag: Tag; x: number; y: number } | null>(null)

  const composeBtnRef = useRef<HTMLButtonElement | null>(null)
  const sortBtnRef = useRef<HTMLButtonElement | null>(null)
  const vaultBtnRef = useRef<HTMLButtonElement | null>(null)
  const noteListRef = useRef<HTMLDivElement | null>(null)

  const isTrashView = selection.type === 'trash'
  const isFilteredBySubScope =
    selection.type === 'folder' || selection.type === 'tag' || selection.type === 'conflicts'

  const toggleFolderExpand = (id: string) => {
    setExpandedFolders((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }))
  }

  const submitCreateFolder = async () => {
    if (creatingParentId === undefined) return
    const trimmed = newFolderName.trim()
    if (trimmed) {
      await onCreateFolder(trimmed, creatingParentId)
      if (creatingParentId) {
        setExpandedFolders((prev) => ({ ...prev, [creatingParentId]: true }))
      }
      setFoldersSectionOpen(true)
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
    const draggedNoteId = e.dataTransfer.getData('application/x-markvault-note')
    if (draggedNoteId) {
      await onMoveNoteToFolder(draggedNoteId, folderId)
      return
    }
    const files = Array.from(e.dataTransfer.files)
    const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) {
      await onDropFilesToFolder(paths, folderId)
    }
  }

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (notes.length === 0) return
    const idx = notes.findIndex((n) => n.id === selectedNoteId)

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const nextIdx = Math.min(notes.length - 1, idx + 1)
      const next = notes[nextIdx]
      if (next) {
        onSelectNote(next.id)
        ;(noteListRef.current?.children[nextIdx] as HTMLElement | undefined)?.scrollIntoView({
          block: 'nearest'
        })
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prevIdx = Math.max(0, idx - 1)
      const prev = notes[prevIdx]
      if (prev) {
        onSelectNote(prev.id)
        ;(noteListRef.current?.children[prevIdx] as HTMLElement | undefined)?.scrollIntoView({
          block: 'nearest'
        })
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
      const curr = notes[idx]
      if (curr) {
        e.preventDefault()
        onDeleteNote(curr)
      }
    }
  }

  const renderFolderTree = (parentId: string | null, depth: number) => {
    const children = folders.filter((f) => f.parentId === parentId)
    return (
      <>
        {children.map((folder) => {
          const hasChildren = folders.some((f) => f.parentId === folder.id)
          const isExp = expandedFolders[folder.id] ?? true
          const isSelected = selection.type === 'folder' && selection.folderId === folder.id
          const isDragTarget = dragOverFolderId === folder.id

          return (
            <div key={folder.id}>
              {renamingId === folder.id ? (
                <div
                  className="flex items-center gap-1 py-0.5 pr-1"
                  style={{ paddingLeft: `${4 + depth * 12}px` }}
                >
                  <input
                    autoFocus
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') void submitRename()
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                    className="flex-1 min-w-0 h-6 text-footnote px-2 rounded-sm border border-accent bg-window text-primary focus:outline-none select-text"
                  />
                  <IconButton label="确认" onClick={() => void submitRename()}>
                    <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                  <IconButton label="取消" onClick={() => setRenamingId(null)}>
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              ) : (
                <div
                  onClick={() =>
                    onSelectNav(
                      isSelected ? { type: 'all' } : { type: 'folder', folderId: folder.id }
                    )
                  }
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragOverFolderId(folder.id)
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDragOverFolderId(null)
                    }
                  }}
                  onDrop={(e) => void handleFolderDrop(e, folder.id)}
                  style={{ paddingLeft: `${4 + depth * 12}px` }}
                  className={`group h-7 flex items-center gap-1.5 pr-2 rounded-md cursor-pointer text-footnote transition-colors select-none ${
                    isDragTarget
                      ? 'bg-accent-soft ring-1 ring-accent'
                      : isSelected
                        ? 'bg-active-nav text-on-accent font-medium'
                        : 'text-primary hover:bg-subtle'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={isExp ? '收起子文件夹' : '展开子文件夹'}
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleFolderExpand(folder.id)
                    }}
                    className={`w-3.5 h-3.5 flex items-center justify-center shrink-0 ${
                      hasChildren ? 'opacity-65 hover:opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    <ChevronRight
                      className="w-3 h-3 mv-chevron"
                      data-open={isExp}
                      strokeWidth={1.75}
                    />
                  </button>
                  {isSelected || isExp ? (
                    <FolderOpen
                      className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-on-accent' : 'text-secondary'}`}
                      strokeWidth={1.75}
                    />
                  ) : (
                    <FolderIcon
                      className="w-3.5 h-3.5 shrink-0 text-secondary"
                      strokeWidth={1.75}
                    />
                  )}
                  <span className="truncate flex-1">{folder.name}</span>

                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label="新建子文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        setCreatingParentId(folder.id)
                        setNewFolderName('')
                      }}
                      className="p-0.5 rounded-sm hover:bg-subtle-hover"
                    >
                      <FolderPlus className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      aria-label="重命名文件夹"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRenamingId(folder.id)
                        setRenameText(folder.name)
                      }}
                      className="p-0.5 rounded-sm hover:bg-subtle-hover"
                    >
                      <Pencil className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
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
                      className={`p-0.5 rounded-sm ${
                        isSelected
                          ? 'hover:bg-subtle-hover'
                          : 'hover:bg-danger-soft hover:text-danger'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  </div>

                  <span
                    className={`group-hover:hidden text-caption tabular-nums shrink-0 ${
                      isSelected ? 'opacity-80' : 'text-secondary'
                    }`}
                  >
                    {folder.noteCount || 0}
                  </span>
                </div>
              )}

              {creatingParentId === folder.id && (
                <div
                  className="flex items-center gap-1 py-1 pr-1"
                  style={{ paddingLeft: `${20 + depth * 12}px` }}
                >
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
                    className="flex-1 min-w-0 h-6 text-caption px-2 rounded-sm border border-accent bg-window text-primary focus:outline-none select-text"
                  />
                  <IconButton label="确认" onClick={() => void submitCreateFolder()}>
                    <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                </div>
              )}

              {hasChildren && (
                <div className="mv-accordion" data-open={isExp}>
                  <div className="mv-accordion-inner">{renderFolderTree(folder.id, depth + 1)}</div>
                </div>
              )}
            </div>
          )
        })}
      </>
    )
  }

  const vaultName = stats?.vaultPath
    ? stats.vaultPath.split(/[\\/]/).filter(Boolean).pop()
    : '笔记仓库'

  return (
    <aside
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-sidebar border-r border-separator select-none"
    >
      {/* 52px Unified macOS Header: Collapse · New Note · Templates/Import */}
      <div
        className={`h-[52px] shrink-0 titlebar-drag flex items-center justify-between gap-1 ${
          isMac ? 'pl-20 pr-2.5' : 'px-3'
        }`}
      >
        <div className="flex items-center gap-1 titlebar-no-drag">
          <IconButton label="收起侧边栏" shortcut="Mod+\\" onClick={onCollapseSidebar}>
            <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          {!isMac && <span className="text-body font-semibold text-primary ml-1">MarkVault</span>}
        </div>

        <div className="flex items-center gap-0.5 titlebar-no-drag">
          <IconButton label="新建笔记" shortcut="Mod+N" onClick={onCreateNote}>
            <SquarePen className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            ref={composeBtnRef}
            label="从模板新建或导入文件"
            active={composeMenuOpen}
            onClick={() => setComposeMenuOpen((v) => !v)}
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ${composeMenuOpen ? 'rotate-180' : ''}`}
              strokeWidth={1.75}
            />
          </IconButton>
        </div>
      </div>

      {/* Search + Sort Bar */}
      <div className="px-2.5 pb-2 flex items-center gap-1.5 shrink-0">
        <div className="relative flex-1">
          <Search
            className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={filterText}
            onChange={(e) => onFilterTextChange(e.target.value)}
            placeholder="搜索笔记"
            className="w-full h-7 pl-8 pr-11 text-footnote rounded-md bg-subtle border border-separator text-primary placeholder:text-tertiary focus:bg-window focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none transition-all select-text"
          />
          <button
            type="button"
            aria-label="打开全库搜索"
            onClick={onOpenGlobalSearch}
            className="absolute right-1.5 top-1/2 -translate-y-1/2"
          >
            <Kbd keys="Mod+K" isMac={isMac} />
          </button>
        </div>

        <IconButton
          ref={sortBtnRef}
          label={`排序：${SORT_LABELS[sortBy]}`}
          active={sortMenuOpen}
          onClick={() => setSortMenuOpen((v) => !v)}
        >
          <ArrowUpDown className="w-4 h-4" strokeWidth={1.75} />
        </IconButton>
      </div>

      {/* Unified Quick Scope Tabs (全部 · 收藏 · 废纸篓) with GPU Sliding Thumb */}
      <div className="px-2.5 pb-2 shrink-0 space-y-1.5">
        {(() => {
          const scopeIdx =
            selection.type === 'all'
              ? 0
              : selection.type === 'favorites'
                ? 1
                : selection.type === 'trash'
                  ? 2
                  : -1
          return (
            <div className="relative grid grid-cols-3 p-0.5 rounded-md bg-subtle border border-separator">
              <span
                aria-hidden="true"
                style={{
                  width: 'calc((100% - 4px) / 3)',
                  transform: `translateX(${Math.max(0, scopeIdx) * 100}%)`
                }}
                className={`mv-seg-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 rounded-sm bg-elevated shadow-sm mv-sheen ${
                  scopeIdx >= 0 ? 'opacity-100' : 'opacity-0'
                }`}
              />
              <button
                type="button"
                onClick={() => onSelectNav({ type: 'all' })}
                className={`relative z-[1] h-6 rounded-sm text-caption font-medium flex items-center justify-center gap-1 transition-colors duration-150 active:scale-[0.97] ${
                  selection.type === 'all'
                    ? 'text-primary'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <span>全部</span>
                <span className="tabular-nums opacity-75">{stats?.noteCount ?? 0}</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectNav({ type: 'favorites' })}
                className={`relative z-[1] h-6 rounded-sm text-caption font-medium flex items-center justify-center gap-1 transition-colors duration-150 active:scale-[0.97] ${
                  selection.type === 'favorites'
                    ? 'text-primary'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <Star
                  className={`w-3 h-3 transition-transform duration-200 ${
                    selection.type === 'favorites' ? 'text-warning fill-current scale-105' : ''
                  }`}
                  strokeWidth={1.75}
                />
                <span>收藏</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectNav({ type: 'trash' })}
                className={`relative z-[1] h-6 rounded-sm text-caption font-medium flex items-center justify-center gap-1 transition-colors duration-150 active:scale-[0.97] ${
                  selection.type === 'trash'
                    ? 'text-primary'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <span>废纸篓</span>
                {(stats?.trashCount ?? 0) > 0 && (
                  <span className="tabular-nums opacity-75">{stats?.trashCount}</span>
                )}
              </button>
            </div>
          )
        })()}

        {(stats?.conflictCount ?? 0) > 0 && (
          <button
            type="button"
            onClick={() => onSelectNav({ type: 'conflicts' })}
            className={`w-full h-7 px-2.5 rounded-md flex items-center gap-2 text-caption font-medium transition-colors ${
              selection.type === 'conflicts'
                ? 'bg-warning text-white'
                : 'bg-warning-soft text-primary hover:opacity-90'
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 shrink-0 ${selection.type === 'conflicts' ? 'text-white' : 'text-warning'}`}
              strokeWidth={1.75}
            />
            <span className="flex-1 text-left">同步冲突副本</span>
            <span className="tabular-nums font-semibold">{stats?.conflictCount}</span>
          </button>
        )}
      </div>

      {/* Compact Collapsible Folders & Tag Chips */}
      <div className="px-2.5 pb-2 border-b border-separator shrink-0 space-y-2 max-h-[34%] overflow-y-auto">
        {/* Folders */}
        <div>
          <div className="flex items-center justify-between px-1 mb-0.5">
            <button
              type="button"
              onClick={() => setFoldersSectionOpen((v) => !v)}
              className="flex items-center gap-1 text-caption font-semibold text-secondary hover:text-primary transition-colors"
            >
              <ChevronRight
                className="w-3 h-3 mv-chevron"
                data-open={foldersSectionOpen}
                strokeWidth={2}
              />
              <span>文件夹</span>
              {folders.length > 0 && (
                <span className="tabular-nums text-tertiary font-normal">{folders.length}</span>
              )}
            </button>

            <button
              type="button"
              aria-label="新建文件夹"
              onClick={() => {
                setFoldersSectionOpen(true)
                setCreatingParentId(null)
                setNewFolderName('')
              }}
              className="p-1 rounded-sm text-secondary hover:text-primary hover:bg-subtle transition-colors active:scale-90"
            >
              <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>

          <div className="mv-accordion" data-open={foldersSectionOpen}>
            <div className="mv-accordion-inner space-y-0.5">
              {creatingParentId === null && (
                <div className="flex items-center gap-1 px-1 py-0.5">
                  <input
                    autoFocus
                    placeholder="文件夹名称"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') void submitCreateFolder()
                      if (e.key === 'Escape') setCreatingParentId(undefined)
                    }}
                    className="flex-1 min-w-0 h-6 text-caption px-2 rounded-sm border border-accent bg-window text-primary focus:outline-none select-text"
                  />
                  <IconButton label="确认" onClick={() => void submitCreateFolder()}>
                    <Check className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                  </IconButton>
                </div>
              )}

              {renderFolderTree(null, 0)}

              {folders.length === 0 && creatingParentId === undefined && (
                <div className="px-2 py-0.5 text-caption text-tertiary">暂无文件夹</div>
              )}
            </div>
          </div>
        </div>

        {/* Compact Wrapping Tag Chips */}
        {tags.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setTagsSectionOpen((v) => !v)}
              className="flex items-center gap-1 px-1 mb-1 text-caption font-semibold text-secondary hover:text-primary transition-colors"
            >
              <ChevronRight
                className="w-3 h-3 mv-chevron"
                data-open={tagsSectionOpen}
                strokeWidth={2}
              />
              <span>标签</span>
              <span className="tabular-nums text-tertiary font-normal">{tags.length}</span>
            </button>

            <div className="mv-accordion" data-open={tagsSectionOpen}>
              <div className="mv-accordion-inner flex flex-wrap gap-1 px-1 pb-0.5">
                {tags.map((tag) => {
                  const isSelected = selection.type === 'tag' && selection.tagId === tag.id
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() =>
                        onSelectNav(isSelected ? { type: 'all' } : { type: 'tag', tagId: tag.id })
                      }
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setTagCtxMenu({ tag, x: e.clientX, y: e.clientY })
                      }}
                      className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full text-caption transition-all duration-150 active:scale-95 ${
                        isSelected
                          ? 'bg-active-nav text-on-accent font-medium shadow-sm'
                          : 'bg-subtle text-secondary hover:bg-subtle-hover hover:text-primary'
                      }`}
                    >
                      <span className="truncate">#{tag.name}</span>
                      <span className="tabular-nums opacity-70">{tag.noteCount ?? 0}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Active List Sub-header + Scrollable Note List */}
      <div className="px-3 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-caption font-semibold text-secondary truncate">{title}</span>
          <span className="text-caption text-tertiary tabular-nums">{notes.length}</span>
          {isFilteredBySubScope && (
            <button
              type="button"
              onClick={() => onSelectNav({ type: 'all' })}
              className="px-1.5 py-0.5 rounded-sm text-caption text-accent hover:bg-accent-soft"
            >
              全部
            </button>
          )}
        </div>

        {isTrashView && notes.length > 0 && (
          <button
            type="button"
            onClick={onEmptyTrash}
            className="text-caption text-danger hover:underline shrink-0"
          >
            清空废纸篓
          </button>
        )}
      </div>

      <div
        ref={noteListRef}
        tabIndex={0}
        onKeyDown={handleListKeyDown}
        className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-1 focus:outline-none"
      >
        {notes.length === 0 ? (
          <EmptyState
            compact
            icon={<FileText className="w-7 h-7" strokeWidth={1.5} />}
            title={
              filterText.trim()
                ? '没有匹配的笔记'
                : isTrashView
                  ? '废纸篓为空'
                  : '暂无笔记'
            }
            description={filterText.trim() ? '换个关键词试试' : undefined}
            actions={
              !isTrashView && !filterText.trim() ? (
                <Button variant="primary" size="sm" onClick={onCreateNote}>
                  新建笔记
                </Button>
              ) : undefined
            }
          />
        ) : (
          notes.map((note) => {
            const isSelected = note.id === selectedNoteId
            return (
              <div
                key={note.id}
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
                className={`relative px-2.5 py-2 rounded-lg cursor-pointer transition-all duration-150 active:scale-[0.99] select-none ${
                  isSelected
                    ? 'bg-selected ring-1 ring-accent/25 mv-sheen'
                    : 'hover:bg-subtle'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute left-0.5 top-2 bottom-2 w-[3px] rounded-full bg-accent transition-all duration-200 ${
                    isSelected ? 'opacity-100 scale-y-100' : 'opacity-0 scale-y-50'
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
                  <h3 className="text-body font-semibold text-primary truncate flex-1">
                    {note.title || '无标题笔记'}
                  </h3>
                  {note.isFavorite && (
                    <Star
                      className="w-3 h-3 text-warning fill-current shrink-0"
                      strokeWidth={1.75}
                    />
                  )}
                </div>

                <div className="mt-0.5 flex items-baseline gap-1.5 text-caption">
                  <span className="shrink-0 tabular-nums text-tertiary">
                    {formatRelativeTime(note.updatedAt)}
                  </span>
                  <span className="truncate text-secondary">
                    {note.summary || '没有其他文本'}
                  </span>
                </div>

                {note.tags.length > 0 && (
                  <div className="mt-1 flex items-center gap-1 overflow-hidden">
                    {note.tags.slice(0, 3).map((t) => (
                      <span
                        key={t.id}
                        className="text-caption px-1.5 rounded-sm truncate max-w-[76px] bg-subtle text-secondary"
                      >
                        #{t.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Minimal 3-Element Apple Footer: Vault Switcher · Sync Status Pill · Settings */}
      <div className="p-2 border-t border-separator space-y-1 shrink-0">
        <button
          ref={vaultBtnRef}
          type="button"
          onClick={() => setVaultMenuOpen((v) => !v)}
          className="w-full h-7 px-2 rounded-md flex items-center gap-2 text-footnote font-medium text-primary hover:bg-subtle transition-colors"
        >
          <HardDrive className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
          <span className="truncate flex-1 text-left">{vaultName}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-tertiary shrink-0 transition-transform duration-200 ${
              vaultMenuOpen ? 'rotate-180' : ''
            }`}
            strokeWidth={1.75}
          />
        </button>

        <div className="flex items-center gap-1">
          <SyncStatusPill
            status={syncStatus}
            onSyncNow={onSyncNow}
            onResumeSync={onResumeSync}
            onOpenSyncSettings={(highlightIssue) => onOpenSettings('sync', highlightIssue)}
            onOpenSyncLogs={() => onOpenSettings('sync', false)}
          />

          <IconButton
            label="偏好设置"
            shortcut="Mod+,"
            tooltipSide="top"
            onClick={() => onOpenSettings('general', false)}
          >
            <Settings className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {/* Portal: Compose / Template / Import Menu */}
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
          onSelect={onCreateNote}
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
                    onSelect={() => void onMoveNoteToFolder(ctxMenu.note.id, null)}
                  />
                  {folders.map((f) => (
                    <MenuItem
                      key={f.id}
                      label={f.name}
                      onSelect={() => void onMoveNoteToFolder(ctxMenu.note.id, f.id)}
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

      {/* Portal: Tag Right-Click Context Menu */}
      <PortalMenu
        open={Boolean(tagCtxMenu)}
        point={tagCtxMenu ? { x: tagCtxMenu.x, y: tagCtxMenu.y } : null}
        widthClass="w-40"
        onClose={() => setTagCtxMenu(null)}
      >
        {tagCtxMenu && (
          <MenuItem
            icon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
            label={`删除 #${tagCtxMenu.tag.name}`}
            danger
            onSelect={() => {
              const target = tagCtxMenu.tag
              void confirm({
                title: `删除标签「#${target.name}」？`,
                message: '仅移除该标签，不会删除相关笔记。',
                confirmText: '删除标签',
                destructive: true
              }).then((ok) => {
                if (ok) void onDeleteTag(target.id)
              })
            }}
          />
        )}
      </PortalMenu>
    </aside>
  )
}
