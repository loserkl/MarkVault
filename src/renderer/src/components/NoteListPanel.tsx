import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  Upload,
  FolderInput,
  Copy,
  FileText,
  MoreHorizontal,
  Plus,
  FilePlus2,
  FileSymlink,
  BookmarkPlus,
  Crosshair,
  ChevronsDownUp,
  ChevronsUpDown,
  PanelLeftClose,
  SlidersHorizontal
} from 'lucide-react'
import type {
  Folder,
  NoteSummary,
} from '@shared/types'
import type { NoteSortBy } from '../hooks/useVault'
import { formatRelativeTime } from '../utils/format'
import { groupNotesByDate } from '../utils/noteGroups'
import { buildFolderHierarchy, getFolderAncestorIds } from '../utils/folders'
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

import type { UnifiedSidebarProps } from './UnifiedSidebar'

const SORT_LABELS: Record<NoteSortBy, string> = {
  updated_at: '按修改时间',
  created_at: '按创建时间',
  title: '按标题排序'
}

type NoteListPanelProps = Omit<UnifiedSidebarProps, 'dragging' | 'onResizeStart' | 'syncStatus' |
  'onSwitchVault' | 'onOpenVaultInOs' | 'onSyncNow' | 'onResumeSync' | 'onOpenSyncLogs' |
  'onOpenHelp' | 'onOpenDailyNote' | 'onOpenDailyHub' | 'onOpenInsights' | 'onOpenTasks' |
  'pinnedPlugins' | 'onOpenPluginCenter' | 'onOpenPlugin' | 'onToggleWidget' |
  'onOpenSettings' | 'dueReminderCount' | 'pendingReminderCount' | 'onRenameTag' | 'onDeleteTag'>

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
    onImportAny,
    onImportFolder,
    onImportZipFolder,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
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
    const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
    const [dragOverRoot, setDragOverRoot] = useState(false)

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

    const showQuickFilters = selection.type !== 'tree' && selection.type !== 'trash' && selection.type !== 'conflicts'
    const [quickFilter, setQuickFilter] = useState('all')
    const [groupDate, setGroupDate] = useState(() => new Date().setHours(0, 0, 0, 0))
    useEffect(() => setQuickFilter('all'), [selection])
    useEffect(() => {
      if (!visible) return
      const update = () => setGroupDate(new Date().setHours(0, 0, 0, 0))
      update()
      const timer = window.setInterval(update, 60_000)
      window.addEventListener('focus', update)
      return () => {
        window.clearInterval(timer)
        window.removeEventListener('focus', update)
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
        for (const group of groupedNotes) ordered.push(...group.notes)
      }

      return {
        childrenByParent: childMap,
        notesByFolder: noteMap,
        folderNameById: nameMap,
        subtreeNoteCounts: counts,
        visibleOrderedNotes: ordered
      }
    }, [folders, notes, expandedFolders, isTreeView, groupedNotes])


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
                <span className="mv-list-count"> · {displayedNotes.length}</span>
              </h2>
              <IconButton label="收起侧边栏" shortcut="Mod+\\" className="titlebar-no-drag" onClick={onToggleList}>
                <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
              <IconButton ref={sortBtnRef} label="筛选与排序" className="titlebar-no-drag" active={sortMenuOpen} onClick={() => setSortMenuOpen(v => !v)}>
                <SlidersHorizontal className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
              <button ref={composeBtnRef} type="button" aria-label="新建笔记" title="新建笔记（右键查看更多）" className="mv-list-new mv-keyboard-focus titlebar-no-drag" onClick={() => onCreateNote()} onContextMenu={e => { e.preventDefault(); setComposeMenuOpen(v => !v) }}>
                <Plus className="w-4 h-4" strokeWidth={2} />
              </button>
            </div>
            <div className="mv-list-search-wrap">
              <div className="mv-sidebar-search relative flex-1 min-w-0 rounded-lg">
                <Search className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} />
                <input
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
                      onSelectNote(visibleOrderedNotes[0].id)
                      scrollAreaRef.current?.focus()
                    } else if (e.key === 'Enter' && visibleOrderedNotes.length > 0) {
                      e.preventDefault()
                      onSelectNote(visibleOrderedNotes[0].id)
                      onFocusEditor()
                    }
                  }}
                  placeholder="搜索笔记、标签…"
                  className="mv-list-search-input"
                />
                <div className="mv-list-search-actions">
                  {filterText && <button type="button" aria-label="清除搜索" onClick={() => onFilterTextChange('')} className="p-0.5 rounded-sm text-tertiary hover:text-primary"><X className="w-3.5 h-3.5" /></button>}
                  <button type="button" aria-label="打开全库搜索" onClick={onOpenGlobalSearch} className="mv-keyboard-focus rounded-sm"><Kbd keys="Mod+K" isMac={isMac} /></button>
                </div>
              </div>
            </div>
            {showQuickFilters && (
              <div className="mv-list-filters mv-thin-scroll" role="group" aria-label="快速筛选">
                {[{ id: 'all', label: '全部' }, { id: 'pinned', label: '已固定' }, ...quickTags.map(tag => ({ id: `tag:${tag.id}`, label: tag.name }))].map(filter => (
                  <button key={filter.id} type="button" aria-pressed={effectiveQuickFilter === filter.id} className="mv-list-filter mv-keyboard-focus" onClick={() => setQuickFilter(filter.id)}>
                    {filter.label}
                  </button>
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
            ) : displayedNotes.length === 0 ? (
              <EmptyState
                compact
                icon={<FileText className="w-7 h-7" strokeWidth={1.5} />}
                title={
                  filterText.trim() || effectiveQuickFilter !== 'all'
                    ? '没有匹配的笔记'
                    : isTrashView
                      ? '废纸篓为空'
                      : selection.type === 'favorites'
                        ? '暂无收藏笔记'
                        : '暂无笔记'
                }
                description={filterText.trim() || effectiveQuickFilter !== 'all' ? '调整筛选条件试试' : undefined}
                actions={
                  !isTrashView && !filterText.trim() && effectiveQuickFilter === 'all' ? (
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
                {groupedNotes.map(group => (
                  <section key={group.id} className="mv-note-group" aria-label={group.label || '笔记列表'}>
                    {group.label && <h3 className="mv-note-group-heading">{group.id === 'pinned' && <Pin className="w-3 h-3 text-accent" />} {group.label}</h3>}
                    {group.notes.map(note => {
                      const isSelected = note.id === selectedNoteId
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
                            className="mv-sidebar-note mv-note-card relative cursor-pointer select-none"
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
                              {note.isFavorite && (
                                <Star
                                  className="w-3 h-3 text-warning fill-current shrink-0"
                                  strokeWidth={1.75}
                                />
                              )}
                              <span className="shrink-0 tabular-nums text-[11px] text-tertiary">
                                {formatRelativeTime(sortBy === 'created_at' ? note.createdAt : note.updatedAt)}
                              </span>
                            </div>

                            {hasSummary && (
                              <p className="mv-note-card-summary truncate">
                                {note.summary}
                              </p>
                            )}

                            {hasSummary && (folderName || note.tags.length > 0) && (
                              <div className="mv-note-card-meta flex items-center gap-1.5 overflow-hidden text-caption">
                                {folderName && (
                                  <span className="mv-note-card-chip inline-flex items-center gap-1 truncate max-w-[112px]">
                                    <FolderIcon className="w-3 h-3 shrink-0" strokeWidth={1.65} />
                                    <span className="truncate">{folderName}</span>
                                  </span>
                                )}
                                {note.tags.slice(0, 2).map((t) => (
                                  <span
                                    key={t.id}
                                    className="mv-note-card-chip truncate max-w-[92px]"
                                  >
                                    #{t.name}
                                  </span>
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
      </section>
    )
  }
)

NoteListPanel.displayName = 'NoteListPanel'
