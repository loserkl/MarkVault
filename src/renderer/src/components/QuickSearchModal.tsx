import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, FileText, X } from 'lucide-react'
import type { SearchResult } from '@shared/types'
import { formatRelativeTime } from '../utils/format'
import { EmptyState, IconButton } from '../ui'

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
      e.preventDefault()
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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全库搜索"
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-overlay backdrop-blur-sm flex items-start justify-center pt-24 px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl bg-elevated rounded-xl shadow-modal border border-separator-strong overflow-hidden mv-animate-in"
      >
        <div className="h-12 flex items-center gap-3 px-4 border-b border-separator">
          <Search className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索笔记标题、正文或标签…"
            className="flex-1 bg-transparent text-callout text-primary placeholder:text-tertiary focus:outline-none select-text"
          />
          <IconButton label="关闭" shortcut="Esc" onClick={onClose}>
            <X className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-separator">
          {!query.trim() ? (
            <EmptyState
              compact
              icon={<Search className="w-7 h-7" strokeWidth={1.5} />}
              title="搜索全部笔记"
              description="使用 ↑↓ 选择，回车跳转"
            />
          ) : results.length === 0 ? (
            <EmptyState
              compact
              icon={<FileText className="w-7 h-7" strokeWidth={1.5} />}
              title="未找到匹配的笔记"
              description="换个关键词试试"
            />
          ) : (
            results.map((item, idx) => (
              <button
                key={item.note.id}
                type="button"
                onClick={() => {
                  onSelectNote(item.note.id)
                  onClose()
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors ${
                  idx === activeIndex ? 'bg-selected' : 'hover:bg-subtle'
                }`}
              >
                <FileText className="w-4 h-4 text-secondary mt-0.5 shrink-0" strokeWidth={1.75} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-callout font-medium text-primary truncate">
                      {item.note.title}
                    </span>
                    <span className="text-caption text-secondary shrink-0 tabular-nums">
                      {formatRelativeTime(item.note.updatedAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-footnote text-secondary line-clamp-2">
                    {item.snippet || item.note.summary}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
