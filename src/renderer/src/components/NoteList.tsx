import React, { useEffect, useState } from 'react'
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
  Copy,
  ChevronDown,
  PanelLeft,
  ArrowUpDown,
  FileText
} from 'lucide-react'
import type { Folder, NoteSummary } from '@shared/types'
import { formatRelativeTime } from '../utils/format'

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
  sortBy: 'updated_at' | 'created_at' | 'title'
  onExpandSidebar: () => void
  onOpenGlobalSearch: () => void
  onFilterTextChange: (val: string) => void
  onSortByChange: (val: 'updated_at' | 'created_at' | 'title') => void
  onSelectNote: (id: string) => void
  onCreateNote: () => void
  onOpenTemplates: () => void
  onImportAny: () => void
  onImportFolder: () => void
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onDuplicateNote: (id: string) => void
  onMoveNoteToFolder: (noteId: string, folderId: string | null) => void
  onDeleteNote: (id: string) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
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
  onCreateNote,
  onOpenTemplates,
  onImportAny,
  onImportFolder,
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

  useEffect(() => {
    const closeAll = () => {
      setComposeMenuOpen(false)
      setSortMenuOpen(false)
      setCtxMenu(null)
    }
    window.addEventListener('click', closeAll)
    return () => window.removeEventListener('click', closeAll)
  }, [])

  const sortLabels: Record<'updated_at' | 'created_at' | 'title', string> = {
    updated_at: '按修改时间',
    created_at: '按创建时间',
    title: '按标题排序'
  }

  return (
    <section
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-[#fafafa] dark:bg-[#161618] border-r border-black/[0.08] dark:border-white/[0.08] relative"
    >
      {/* Unified 52px Apple Column Header */}
      <div
        className={`relative z-30 h-[52px] shrink-0 titlebar-drag flex items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.06] ${
          sidebarCollapsed && isMac ? 'pl-[80px] pr-3' : 'px-3.5'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 titlebar-no-drag">
          {sidebarCollapsed && (
            <button
              title="展开侧边栏"
              onClick={onExpandSidebar}
              className="p-1.5 -ml-1 rounded-lg text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          )}
          <h2 className="text-[14.5px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white truncate">
            {title}
          </h2>
          <span className="text-[12px] text-[#86868b] tabular-nums">{notes.length}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0 titlebar-no-drag">
          {isTrashView ? (
            notes.length > 0 && (
              <button
                onClick={onEmptyTrash}
                className="text-[12px] px-2.5 py-1 rounded-lg text-[#FF3B30] hover:bg-[#FF3B30]/10 font-medium transition-colors"
              >
                清倒废纸篓
              </button>
            )
          ) : (
            <>
              <button
                onClick={onCreateNote}
                title="新建笔记 (Cmd/Ctrl + N)"
                className="p-1.5 rounded-lg text-[#1d1d1f] dark:text-[#e5e5ea] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
              >
                <SquarePen className="w-[16px] h-[16px]" />
              </button>

              <div className="relative">
                <button
                  title="从模板新建或导入外部文档"
                  onClick={(e) => {
                    e.stopPropagation()
                    setComposeMenuOpen((v) => !v)
                    setSortMenuOpen(false)
                  }}
                  className="p-1 rounded-lg text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                {composeMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 top-full mt-1.5 w-56 rounded-xl bg-white dark:bg-[#2c2c2e] shadow-[0_12px_32px_rgba(0,0,0,0.16)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.6)] ring-1 ring-black/[0.08] dark:ring-white/[0.12] p-1 z-50 text-[12.5px]"
                  >
                    <button
                      onClick={() => {
                        setComposeMenuOpen(false)
                        onCreateNote()
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2 transition-colors"
                    >
                      <SquarePen className="w-3.5 h-3.5" />
                      <span>新建空白笔记</span>
                    </button>
                    <button
                      onClick={() => {
                        setComposeMenuOpen(false)
                        onOpenTemplates()
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>从模板新建...</span>
                    </button>
                    <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                    <button
                      onClick={() => {
                        setComposeMenuOpen(false)
                        onImportAny()
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>导入文档 (Word/Excel/PDF...)</span>
                    </button>
                    <button
                      onClick={() => {
                        setComposeMenuOpen(false)
                        onImportFolder()
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2 transition-colors"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                      <span>导入 Markdown 文件夹...</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Apple-Style Compact Search + Sort Row */}
      <div className="relative z-20 px-3 py-2 flex items-center gap-1.5 border-b border-black/[0.05] dark:border-white/[0.06]">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[#86868b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => onFilterTextChange(e.target.value)}
            placeholder="搜索"
            className="w-full pl-8 pr-11 py-[5px] text-[12.5px] rounded-[8px] bg-black/[0.05] dark:bg-white/[0.07] text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] focus:bg-white dark:focus:bg-[#2c2c2e] focus:ring-2 focus:ring-[#007AFF]/40 focus:outline-none transition-all select-text"
          />
          <button
            type="button"
            onClick={onOpenGlobalSearch}
            title="打开全库极速检索 (Cmd/Ctrl + K)"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.1] text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white font-mono"
          >
            {isMac ? '⌘K' : '^K'}
          </button>
        </div>

        <div className="relative">
          <button
            title={`排序：${sortLabels[sortBy]}`}
            onClick={(e) => {
              e.stopPropagation()
              setSortMenuOpen((v) => !v)
              setComposeMenuOpen(false)
            }}
            className="p-1.5 rounded-[8px] text-[#6e6e73] dark:text-[#98989d] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
          </button>
          {sortMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-full mt-1 w-32 rounded-xl bg-white dark:bg-[#2c2c2e] shadow-[0_12px_32px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.08] dark:ring-white/[0.12] p-1 z-50 text-[12px]"
            >
              {(['updated_at', 'created_at', 'title'] as const).map((key) => (
                <button
                  key={key}
                  onClick={() => {
                    onSortByChange(key)
                    setSortMenuOpen(false)
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                    sortBy === key
                      ? 'bg-[#007AFF] text-white font-medium'
                      : 'text-[#1d1d1f] dark:text-[#e5e5ea] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  {sortLabels[key]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Note List — Calm Apple Notes Typography & Clean Cards */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
        {notes.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center text-[#86868b]">
            <FileText className="w-8 h-8 mb-2.5 opacity-30" />
            <p className="text-[13px]">{isTrashView ? '废纸篓是空的' : '暂无笔记'}</p>
            {!isTrashView && (
              <div className="mt-3 flex items-center gap-2">
                <button
                  onClick={onCreateNote}
                  className="text-[12px] font-medium text-[#007AFF] hover:underline"
                >
                  新建笔记
                </button>
                <span className="opacity-30">·</span>
                <button
                  onClick={onOpenTemplates}
                  className="text-[12px] font-medium text-[#007AFF] hover:underline"
                >
                  从模板创建
                </button>
              </div>
            )}
          </div>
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
                onContextMenu={(e) => {
                  e.preventDefault()
                  const x = Math.min(e.clientX, window.innerWidth - 200)
                  const y = Math.min(e.clientY, window.innerHeight - 260)
                  setCtxMenu({ note, x, y })
                }}
                className={`group relative px-3.5 py-2.5 rounded-[10px] cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-[#007AFF]/[0.12] dark:bg-[#0A84FF]/[0.24]'
                    : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.045]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {note.isPinned && (
                    <Pin className="w-3 h-3 text-[#007AFF] dark:text-[#0A84FF] shrink-0 fill-current" />
                  )}
                  {note.isConflictCopy && (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
                  )}
                  <h3
                    className={`text-[13.5px] font-semibold truncate flex-1 ${
                      isSelected
                        ? 'text-[#004085] dark:text-white'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                    }`}
                  >
                    {note.title || '无标题笔记'}
                  </h3>
                  {note.isFavorite && (
                    <Star className="w-3 h-3 text-[#FF9F0A] fill-[#FF9F0A] shrink-0" />
                  )}
                </div>

                <div className="mt-1 flex items-baseline gap-2 text-[12px]">
                  <span
                    className={`shrink-0 tabular-nums text-[11.5px] ${
                      isSelected ? 'text-[#0066cc]/80 dark:text-white/75' : 'text-[#86868b]'
                    }`}
                  >
                    {formatRelativeTime(note.updatedAt)}
                  </span>
                  <span
                    className={`truncate ${
                      isSelected ? 'text-[#1d1d1f]/70 dark:text-white/65' : 'text-[#86868b]'
                    }`}
                  >
                    {note.summary || '没有其他文本'}
                  </span>
                </div>

                {note.tags.length > 0 && (
                  <div className="mt-1.5 flex items-center gap-1.5 overflow-hidden">
                    {note.tags.slice(0, 3).map((t) => (
                      <span
                        key={t.id}
                        className={`text-[10.5px] px-1.5 py-[1px] rounded-md truncate max-w-[80px] ${
                          isSelected
                            ? 'bg-[#007AFF]/15 text-[#0055b3] dark:bg-white/15 dark:text-white/90'
                            : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#6e6e73] dark:text-[#aeaeb2]'
                        }`}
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

      {/* macOS-Style Right-Click Context Menu */}
      {ctxMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
          className="fixed z-[65] w-48 rounded-xl bg-white/95 dark:bg-[#2c2c2e]/95 backdrop-blur-xl shadow-[0_14px_38px_rgba(0,0,0,0.2)] ring-1 ring-black/[0.1] dark:ring-white/[0.14] p-1 text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7]"
        >
          {isTrashView ? (
            <button
              onClick={() => {
                onRestoreNote(ctxMenu.note.id)
                setCtxMenu(null)
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>放回原处</span>
            </button>
          ) : (
            <>
              <button
                onClick={() => {
                  onTogglePin(ctxMenu.note)
                  setCtxMenu(null)
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2"
              >
                <Pin className="w-3.5 h-3.5" />
                <span>{ctxMenu.note.isPinned ? '取消置顶' : '置顶笔记'}</span>
              </button>
              <button
                onClick={() => {
                  onToggleFavorite(ctxMenu.note)
                  setCtxMenu(null)
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2"
              >
                <Star className="w-3.5 h-3.5" />
                <span>{ctxMenu.note.isFavorite ? '取消收藏' : '加入收藏夹'}</span>
              </button>
              <button
                onClick={() => {
                  onDuplicateNote(ctxMenu.note.id)
                  setCtxMenu(null)
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#007AFF] hover:text-white flex items-center gap-2"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>创建副本</span>
              </button>

              {folders.length > 0 && (
                <>
                  <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                  <div className="px-2.5 py-1 text-[10.5px] font-medium text-[#86868b]">
                    移动到文件夹
                  </div>
                  <div className="max-h-28 overflow-y-auto">
                    <button
                      onClick={() => {
                        onMoveNoteToFolder(ctxMenu.note.id, null)
                        setCtxMenu(null)
                      }}
                      className="w-full px-2.5 py-1 rounded-lg text-left hover:bg-[#007AFF] hover:text-white truncate text-[12px]"
                    >
                      根目录
                    </button>
                    {folders.map((f) => (
                      <button
                        key={f.id}
                        onClick={() => {
                          onMoveNoteToFolder(ctxMenu.note.id, f.id)
                          setCtxMenu(null)
                        }}
                        className="w-full px-2.5 py-1 rounded-lg text-left hover:bg-[#007AFF] hover:text-white truncate text-[12px]"
                      >
                        {f.name}
                      </button>
                    ))}
                  </div>
                </>
              )}

              <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
              <button
                onClick={() => {
                  onDeleteNote(ctxMenu.note.id)
                  setCtxMenu(null)
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left text-[#FF3B30] hover:bg-[#FF3B30] hover:text-white flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>移到废纸篓</span>
              </button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
