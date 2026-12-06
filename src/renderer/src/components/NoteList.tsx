import React from 'react'
import {
  Plus,
  Pin,
  Star,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Search,
  FilePlus2,
  Sparkles
} from 'lucide-react'
import type { NoteSummary } from '@shared/types'
import { formatRelativeTime } from '../utils/format'

interface NoteListProps {
  width: number
  title: string
  notes: NoteSummary[]
  selectedNoteId: string | null
  isTrashView: boolean
  filterText: string
  sortBy: 'updated_at' | 'created_at' | 'title'
  onFilterTextChange: (val: string) => void
  onSortByChange: (val: 'updated_at' | 'created_at' | 'title') => void
  onSelectNote: (id: string) => void
  onCreateNote: () => void
  onOpenTemplates: () => void
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onDeleteNote: (id: string) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
}

export const NoteList: React.FC<NoteListProps> = ({
  width,
  title,
  notes,
  selectedNoteId,
  isTrashView,
  filterText,
  sortBy,
  onFilterTextChange,
  onSortByChange,
  onSelectNote,
  onCreateNote,
  onOpenTemplates,
  onTogglePin,
  onToggleFavorite,
  onDeleteNote,
  onRestoreNote,
  onEmptyTrash
}) => {
  return (
    <section
      style={{ width: `${width}px` }}
      className="shrink-0 h-full flex flex-col bg-[#fbfbfc] dark:bg-[#0f131b] border-r border-slate-200/80 dark:border-slate-800/80"
    >
      {/* Header */}
      <div className="px-3.5 pt-3.5 pb-2.5 border-b border-slate-200/60 dark:border-slate-800/70 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
            {title}
            <span className="ml-1.5 text-xs font-normal text-slate-400 tabular-nums">
              {notes.length}
            </span>
          </h2>
          {isTrashView ? (
            notes.length > 0 && (
              <button
                onClick={onEmptyTrash}
                className="text-xs px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-medium transition-colors"
              >
                清空
              </button>
            )
          ) : (
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={onOpenTemplates}
                title="从模板新建（会议纪要/周报/技术方案等）"
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 text-xs font-medium transition-colors"
              >
                <Sparkles className="w-3 h-3 text-indigo-500" />
                模板
              </button>
              <button
                onClick={onCreateNote}
                title="新建空白笔记 (Cmd/Ctrl + N)"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shadow-sm shadow-indigo-600/20 transition-all active:scale-[0.98]"
              >
                <Plus className="w-3.5 h-3.5" />
                新建
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => onFilterTextChange(e.target.value)}
              placeholder="筛选笔记..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-slate-200/55 dark:bg-slate-800/70 border border-transparent focus:border-indigo-500/60 focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition-colors select-text"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => onSortByChange(e.target.value as 'updated_at' | 'created_at' | 'title')}
            title="排序方式"
            className="text-[11px] px-2 py-1.5 rounded-lg bg-slate-200/55 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border border-transparent focus:border-indigo-500/60 focus:outline-none cursor-pointer"
          >
            <option value="updated_at">按修改</option>
            <option value="created_at">按创建</option>
            <option value="title">按标题</option>
          </select>
        </div>
      </div>

      {/* Note List Cards (Bear / Apple Notes Floating Pill Style) */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {notes.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
            <FilePlus2 className="w-8 h-8 mb-2.5 opacity-35" />
            <p className="text-xs">{isTrashView ? '回收站空空如也' : '还没有笔记'}</p>
            {!isTrashView && (
              <button
                onClick={onCreateNote}
                className="mt-3 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                + 创建第一篇笔记
              </button>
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
                className={`group relative px-3.5 py-2.5 rounded-xl cursor-pointer transition-all overflow-hidden ${
                  isSelected
                    ? 'bg-white dark:bg-[#1a2030] shadow-[0_2px_10px_rgba(79,70,229,0.08)] ring-1 ring-indigo-500/25 dark:ring-indigo-400/30'
                    : 'hover:bg-white/80 dark:hover:bg-slate-800/45'
                }`}
              >
                {isSelected && (
                  <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-indigo-500" />
                )}
                <div className="flex items-center gap-1.5 min-w-0 pr-1">
                  {note.isPinned && (
                    <Pin className="w-3 h-3 text-indigo-500 shrink-0 fill-indigo-500" />
                  )}
                  {note.isConflictCopy && (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  )}
                  <h3
                    className={`text-[13.5px] font-semibold truncate ${
                      isSelected
                        ? 'text-indigo-950 dark:text-white'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {note.title || '无标题笔记'}
                  </h3>
                </div>

                {/* Floating Gradient Hover Actions — ZERO title layout shift/jitter! */}
                <div
                  className={`absolute top-2 right-2 pl-5 pr-0.5 py-0.5 flex items-center gap-0.5 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity ${
                    isSelected
                      ? 'bg-gradient-to-l from-white via-white to-transparent dark:from-[#1a2030] dark:via-[#1a2030]'
                      : 'bg-gradient-to-l from-white via-white to-transparent dark:from-[#161c28] dark:via-[#161c28]'
                  }`}
                >
                  {isTrashView ? (
                    <button
                      title="恢复笔记"
                      onClick={(e) => {
                        e.stopPropagation()
                        onRestoreNote(note.id)
                      }}
                      className="p-1 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-600"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <>
                      <button
                        title={note.isPinned ? '取消置顶' : '置顶'}
                        onClick={(e) => {
                          e.stopPropagation()
                          onTogglePin(note)
                        }}
                        className={`p-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-700 ${
                          note.isPinned ? 'text-indigo-500' : 'text-slate-400'
                        }`}
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                      <button
                        title={note.isFavorite ? '取消收藏' : '收藏'}
                        onClick={(e) => {
                          e.stopPropagation()
                          onToggleFavorite(note)
                        }}
                        className={`p-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-700 ${
                          note.isFavorite ? 'text-amber-500' : 'text-slate-400'
                        }`}
                      >
                        <Star className={`w-3 h-3 ${note.isFavorite ? 'fill-amber-500' : ''}`} />
                      </button>
                      <button
                        title="移入回收站"
                        onClick={(e) => {
                          e.stopPropagation()
                          onDeleteNote(note.id)
                        }}
                        className="p-1 rounded-md hover:bg-rose-100 dark:hover:bg-rose-900/50 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>

                <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed min-h-[1rem]">
                  {note.summary || '空白笔记'}
                </p>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                    <span className="shrink-0 tabular-nums">
                      {formatRelativeTime(note.updatedAt)}
                    </span>
                    {note.tags.slice(0, 2).map((t) => (
                      <span
                        key={t.id}
                        className="px-1.5 py-0.5 rounded-md bg-slate-200/60 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 truncate max-w-[74px]"
                      >
                        #{t.name}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {note.wordCount > 0 && (
                      <span className="text-[10.5px] opacity-70 tabular-nums">
                        {note.wordCount}字
                      </span>
                    )}
                    {note.isFavorite && (
                      <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
