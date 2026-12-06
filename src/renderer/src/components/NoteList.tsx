import React from 'react'
import {
  Plus,
  Pin,
  Star,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Search,
  FilePlus2
} from 'lucide-react'
import type { NoteSummary } from '@shared/types'
import { formatRelativeTime } from '../utils/format'

interface NoteListProps {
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
  onTogglePin: (note: NoteSummary) => void
  onToggleFavorite: (note: NoteSummary) => void
  onDeleteNote: (id: string) => void
  onRestoreNote: (id: string) => void
  onEmptyTrash: () => void
}

export const NoteList: React.FC<NoteListProps> = ({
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
  onTogglePin,
  onToggleFavorite,
  onDeleteNote,
  onRestoreNote,
  onEmptyTrash
}) => {
  return (
    <section className="w-72 shrink-0 h-full flex flex-col bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800">
      {/* Header */}
      <div className="px-3.5 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800/80 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
            {title}
            <span className="ml-1.5 text-xs font-normal text-slate-400">({notes.length})</span>
          </h2>
          {isTrashView ? (
            notes.length > 0 && (
              <button
                onClick={onEmptyTrash}
                className="text-xs px-2 py-1 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
              >
                清空
              </button>
            )
          ) : (
            <button
              onClick={onCreateNote}
              title="新建笔记 (Cmd/Ctrl + N)"
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shadow-sm transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新建
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => onFilterTextChange(e.target.value)}
              placeholder="筛选当前列表..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-blue-500 focus:bg-white dark:focus:bg-slate-950 focus:outline-none select-text"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => onSortByChange(e.target.value as 'updated_at' | 'created_at' | 'title')}
            title="排序方式"
            className="text-[11px] px-1.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-transparent focus:border-blue-500 focus:outline-none"
          >
            <option value="updated_at">按修改</option>
            <option value="created_at">按创建</option>
            <option value="title">按标题</option>
          </select>
        </div>
      </div>

      {/* Note List Items */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-900">
        {notes.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
            <FilePlus2 className="w-8 h-8 mb-2 opacity-40" />
            <p className="text-xs">{isTrashView ? '回收站是空的' : '暂无笔记'}</p>
            {!isTrashView && (
              <button
                onClick={onCreateNote}
                className="mt-3 text-xs text-blue-600 dark:text-blue-400 hover:underline"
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
                onClick={() => onSelectNote(note.id)}
                className={`group relative px-3.5 py-3 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-blue-50/90 dark:bg-blue-950/40 border-l-2 border-l-blue-600'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-900/70 border-l-2 border-l-transparent'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    {note.isPinned && <Pin className="w-3 h-3 text-blue-500 shrink-0 fill-blue-500" />}
                    {note.isConflictCopy && (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    )}
                    <h3
                      className={`text-[13.5px] font-medium truncate ${
                        isSelected
                          ? 'text-blue-900 dark:text-blue-200'
                          : 'text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {note.title || '无标题笔记'}
                    </h3>
                  </div>

                  {/* Quick Hover Actions */}
                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    {isTrashView ? (
                      <button
                        title="恢复笔记"
                        onClick={(e) => {
                          e.stopPropagation()
                          onRestoreNote(note.id)
                        }}
                        className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-600"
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
                          className={`p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 ${
                            note.isPinned ? 'text-blue-500' : 'text-slate-400'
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
                          className={`p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 ${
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
                          className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed min-h-[1rem]">
                  {note.summary || '空白笔记'}
                </p>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                    <span className="shrink-0">{formatRelativeTime(note.updatedAt)}</span>
                    {note.tags.slice(0, 2).map((t) => (
                      <span
                        key={t.id}
                        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 truncate max-w-[70px]"
                      >
                        #{t.name}
                      </span>
                    ))}
                  </div>
                  {note.isFavorite && (
                    <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
