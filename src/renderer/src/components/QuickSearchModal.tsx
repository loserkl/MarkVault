import React, { useEffect, useState } from 'react'
import { Search, FileText, X } from 'lucide-react'
import type { SearchResult } from '@shared/types'
import { formatRelativeTime } from '../utils/format'

interface QuickSearchModalProps {
  open: boolean
  onClose: () => void
  onSelectNote: (noteId: string) => void
}

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  open,
  onClose,
  onSelectNote
}) => {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResults([])
      setActiveIndex(0)
      return
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (!q) {
      setResults([])
      setActiveIndex(0)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const res = await window.api.searchNotes(q)
        if (!cancelled) {
          setResults(res)
          setActiveIndex(0)
        }
      } catch {
        // ignore
      }
    }, 100)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, open])

  if (!open) return null

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => Math.min(results.length - 1, prev + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => Math.max(0, prev - 1))
    } else if (e.key === 'Enter' && results[activeIndex]) {
      onSelectNote(results[activeIndex].note.id)
      onClose()
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/45 backdrop-blur-[3px] flex items-start justify-center pt-[12vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-100 dark:border-slate-800">
          <Search className="w-4 h-4 text-blue-500 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="全文检索笔记标题、正文、标签 (SQLite FTS5)..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none select-text"
          />
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {!query.trim() ? (
            <div className="p-8 text-center text-xs text-slate-400">
              输入关键词进行中英文全文毫秒级检索 · 使用 ↑↓ 选择，回车跳转
            </div>
          ) : results.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">未找到匹配的笔记</div>
          ) : (
            results.map((item, idx) => (
              <button
                key={item.note.id}
                onClick={() => {
                  onSelectNote(item.note.id)
                  onClose()
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors ${
                  idx === activeIndex ? 'bg-blue-50 dark:bg-blue-950/50' : ''
                }`}
              >
                <FileText className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.note.title}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {formatRelativeTime(item.note.updatedAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {item.snippet || item.note.summary}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
