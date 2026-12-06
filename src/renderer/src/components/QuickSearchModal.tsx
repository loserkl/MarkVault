import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, FileText, X, CornerDownLeft } from 'lucide-react'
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
  const listRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResults([])
      setActiveIndex(0)
      return
    }
    const onWinKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onWinKey, true)
    return () => window.removeEventListener('keydown', onWinKey, true)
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

  useEffect(() => {
    if (!open || !listRef.current) return
    const item = listRef.current.children[activeIndex] as HTMLElement | undefined
    item?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, results.length])

  if (!open) return null

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => Math.min(results.length - 1, prev + 1))
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => Math.max(0, prev - 1))
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault()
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
      className="fixed inset-0 z-[75] bg-overlay backdrop-blur-sm flex items-start justify-center pt-[13vh] px-4 mv-backdrop-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl bg-elevated rounded-2xl shadow-modal border border-separator-strong overflow-hidden mv-sheet-in"
      >
        <div className="h-[52px] flex items-center gap-3 px-4 border-b border-separator">
          <Search className="w-4 h-4 text-accent shrink-0" strokeWidth={2} />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索笔记标题、正文或标签…"
            className="flex-1 bg-transparent text-callout text-primary placeholder:text-tertiary focus:outline-none select-text"
          />
          {query && (
            <button
              type="button"
              aria-label="清空输入"
              onClick={() => setQuery('')}
              className="px-1.5 py-0.5 rounded-md text-caption text-tertiary hover:text-primary hover:bg-subtle transition-colors"
            >
              清空
            </button>
          )}
          <IconButton label="关闭" shortcut="Esc" onClick={onClose}>
            <X className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>

        <div ref={listRef} className="mv-thin-scroll max-h-[380px] overflow-y-auto p-1.5 space-y-0.5">
          {!query.trim() ? (
            <EmptyState
              compact
              icon={<Search className="w-6 h-6" strokeWidth={1.6} />}
              title="全库毫秒搜索"
              description="支持中英文标题、正文与标签模糊检索"
            />
          ) : results.length === 0 ? (
            <EmptyState
              compact
              icon={<FileText className="w-6 h-6" strokeWidth={1.6} />}
              title="未找到匹配的笔记"
              description="换个关键词试试"
            />
          ) : (
            results.map((item, idx) => {
              const active = idx === activeIndex
              return (
                <button
                  key={item.note.id}
                  type="button"
                  onClick={() => {
                    onSelectNote(item.note.id)
                    onClose()
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`relative w-full text-left px-3 py-2.5 rounded-xl flex items-start gap-3 transition-colors ${
                    active ? 'bg-selected' : 'hover:bg-subtle'
                  }`}
                >
                  <FileText
                    className={`w-4 h-4 mt-0.5 shrink-0 transition-colors ${
                      active ? 'text-accent' : 'text-tertiary'
                    }`}
                    strokeWidth={1.75}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body font-semibold text-primary truncate">
                        {item.note.title}
                      </span>
                      <span className="text-caption text-tertiary shrink-0 tabular-nums">
                        {formatRelativeTime(item.note.updatedAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-footnote text-secondary line-clamp-2 leading-relaxed">
                      {item.snippet || item.note.summary}
                    </p>
                  </div>
                  {active && (
                    <span className="mt-0.5 px-1.5 py-0.5 rounded-sm bg-elevated border border-separator text-caption text-secondary shrink-0 inline-flex items-center">
                      <CornerDownLeft className="w-3 h-3" strokeWidth={1.85} />
                    </span>
                  )}
                </button>
              )
            })
          )}
        </div>

        <div className="h-9 px-4 border-t border-separator bg-list/75 flex items-center justify-between text-caption text-tertiary select-none">
          <div className="flex items-center gap-3">
            <span>↑↓ 选择</span>
            <span>↵ 打开</span>
            <span>Esc 关闭</span>
          </div>
          {query.trim() && (
            <span className="tabular-nums">共 {results.length} 条结果</span>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
