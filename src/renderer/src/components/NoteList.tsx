import React, { useRef, useState } from 'react'
import {
  SquarePen,
  Pin,
  Star,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Search,
  Sparkles,
  Upload,
  FolderInput,
  FolderArchive,
  Copy,
  ChevronDown,
  PanelLeft,
  ArrowUpDown,
  FileText
} from 'lucide-react'
import type { Folder, NoteSummary } from '@shared/types'
import type { NoteSortBy } from '../hooks/useVault'
import { formatRelativeTime } from '../utils/format'
import {
  Button,
  EmptyState,
  IconButton,
  Kbd,
  MenuItem,
  MenuSection,
  MenuSeparator,
  PortalMenu
} from '../ui'

interface NoteListProps {
  width: number
  isMac: boolean
  sidebarCollapsed: boolean
  title: string
  notes: NoteSummary[]
  folders: Folder[]
  selectedNoteId: string | null
  isTrashView: boolean
  filterText: string
  sortBy: NoteSortBy
  onExpandSidebar: () => void
  onOpenGlobalSearch: () => void
  onFilterTextChange: (val: string) => void
  onSortByChange: (val: NoteSortBy) => void
  onSelectNote: (id: string) => void
  onFocusEditor: () => void
  onCreateNote: () => void
  onOpenTemplates: () => void
  onImportAny: () => void
  onImportFolder: () => void
  onImportZipFolder?: () => void
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onDuplicateNote: (id: string) => void
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => void
  onDeleteNote: (note: NoteSummary) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
}

const SORT_LABELS: Record<NoteSortBy, string> = {
  updated_at: '按修改时间',
  created_at: '按创建时间',
  title: '按标题排序'
}

export const NoteList: React.FC<NoteListProps> = ({
  width,
  isMac,
  sidebarCollapsed,
  title,
  notes,
  folders,
  selectedNoteId,
  isTrashView,
  filterText,
  sortBy,
  onExpandSidebar,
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
  onTogglePin,
  onToggleFavorite,
  onDuplicateNote,
  onMoveNoteToFolder,
  onDeleteNote,
  onRestoreNote,
  onEmptyTrash
}) => {
  const [composeMenuOpen, setComposeMenuOpen] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [ctxMenu, setCtxMenu] = useState<{ note: NoteSummary; x: number; y: number } | null>(null)

  const composeBtnRef = useRef<HTMLButtonElement | null>(null)
  const sortBtnRef = useRef<HTMLButtonElement | null>(null)

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (notes.length === 0) return
    const idx = notes.findIndex((n) => n.id === selectedNoteId)

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const next = notes[Math.min(notes.length - 1, idx + 1)]
      if (next) onSelectNote(next.id)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prev = notes[Math.max(0, idx - 1)]
      if (prev) onSelectNote(prev.id)
    } else if (e.key === 'Enter' && selectedNoteId) {
      e.preventDefault()
      onFocusEditor()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNoteId && !isTrashView) {
      const curr = notes[idx]
      if (curr) {
        e.preventDefault()
        onDeleteNote(curr)
      }
    }
  }

  return (
    <section
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-list border-r border-separator relative"
    >
      {/* 52px Unified Apple Column Header */}
      <div
        className={`h-[52px] shrink-0 titlebar-drag flex items-center justify-between gap-2 border-b border-separator ${
          sidebarCollapsed && isMac ? 'pl-20 pr-3' : 'px-3'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 titlebar-no-drag">
          {sidebarCollapsed && (
            <IconButton label="展开侧边栏" onClick={onExpandSidebar}>
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
          )}
          <h2 className="text-headline text-primary truncate">{title}</h2>
          <span className="text-footnote text-secondary tabular-nums">{notes.length}</span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0 titlebar-no-drag">
          {isTrashView ? (
            notes.length > 0 && (
              <Button variant="plain" size="sm" className="text-danger" onClick={onEmptyTrash}>
                清空废纸篓
              </Button>
            )
          ) : (
            <>
              <IconButton label="新建笔记" shortcut="Mod+N" onClick={onCreateNote}>
                <SquarePen className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
              <IconButton
                ref={composeBtnRef}
                label="从模板新建或导入文件"
                active={composeMenuOpen}
                onClick={() => setComposeMenuOpen((v) => !v)}
              >
                <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
              </IconButton>
            </>
          )}
        </div>
      </div>

      {/* Search + Sort Bar */}
      <div className="px-3 py-2 flex items-center gap-2 border-b border-separator">
        <div className="relative flex-1">
          <Search
            className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={filterText}
            onChange={(e) => onFilterTextChange(e.target.value)}
            placeholder="搜索"
            className="w-full h-7 pl-8 pr-11 text-footnote rounded-md bg-subtle text-primary placeholder:text-tertiary focus:bg-window focus:ring-2 focus:ring-accent/30 focus:outline-none transition-colors select-text"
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

      {/* Scrollable Note List with Keyboard Navigation */}
      <div
        tabIndex={0}
        onKeyDown={handleListKeyDown}
        className="flex-1 overflow-y-auto px-2 py-2 space-y-1 focus:outline-none"
      >
        {notes.length === 0 ? (
          <EmptyState
            compact
            icon={<FileText className="w-8 h-8" strokeWidth={1.5} />}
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
                <>
                  <Button variant="primary" size="sm" onClick={onCreateNote}>
                    新建笔记
                  </Button>
                  <Button variant="secondary" size="sm" onClick={onOpenTemplates}>
                    从模板新建
                  </Button>
                </>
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
                className={`min-h-[64px] px-3 py-2.5 rounded-md cursor-pointer transition-colors select-none ${
                  isSelected ? 'bg-selected' : 'hover:bg-subtle'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {note.isPinned && (
                    <Pin
                      className="w-3.5 h-3.5 text-accent shrink-0 fill-current"
                      strokeWidth={1.75}
                    />
                  )}
                  {note.isConflictCopy && (
                    <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
                  )}
                  <h3 className="text-callout font-semibold text-primary truncate flex-1">
                    {note.title || '无标题笔记'}
                  </h3>
                  {note.isFavorite && (
                    <Star
                      className="w-3.5 h-3.5 text-warning fill-current shrink-0"
                      strokeWidth={1.75}
                    />
                  )}
                </div>

                <div className="mt-1 flex items-baseline gap-2 text-footnote">
                  <span className="shrink-0 tabular-nums text-caption text-secondary">
                    {formatRelativeTime(note.updatedAt)}
                  </span>
                  <span className="truncate text-secondary">
                    {note.summary || '没有其他文本'}
                  </span>
                </div>

                {note.tags.length > 0 && (
                  <div className="mt-1.5 flex items-center gap-1 overflow-hidden">
                    {note.tags.slice(0, 3).map((t) => (
                      <span
                        key={t.id}
                        className="text-caption px-1.5 py-0.5 rounded-sm truncate max-w-[80px] bg-subtle text-secondary"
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
        {onImportZipFolder && (
          <MenuItem
            icon={<FolderArchive className="w-4 h-4" strokeWidth={1.75} />}
            label="导入 ZIP 文件夹…"
            onSelect={onImportZipFolder}
          />
        )}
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

      {/* Portal: Right-Click Context Menu */}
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
                    onSelect={() => onMoveNoteToFolder(ctxMenu.note.id, null)}
                  />
                  {folders.map((f) => (
                    <MenuItem
                      key={f.id}
                      label={f.name}
                      onSelect={() => onMoveNoteToFolder(ctxMenu.note.id, f.id)}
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
    </section>
  )
}
