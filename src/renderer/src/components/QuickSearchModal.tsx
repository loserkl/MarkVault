import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Search,
  FileText,
  X,
  CornerDownLeft,
  Clock,
  Command,
  ArrowRight
} from 'lucide-react'
import type { SearchResult } from '@shared/types'
import { usePresence } from '../hooks/usePresence'
import { formatRelativeTime } from '../utils/format'
import { EmptyState, IconButton } from '../ui'

export interface PaletteCommandItem {
  id: string
  label: string
  description?: string
  keywords: string
  shortcut?: string
  icon: React.ReactNode
  run: () => void
}

export interface RecentNoteRef {
  id: string
  title: string
  updatedAt: number
}

interface QuickSearchModalProps {
  open: boolean
  onClose: () => void
  onSelectNote: (noteId: string) => void
  recentNotes?: RecentNoteRef[]
  commands?: PaletteCommandItem[]
}

type UnifiedRow =
  | { kind: 'command'; key: string; cmd: PaletteCommandItem }
  | { kind: 'recent'; key: string; note: RecentNoteRef }
  | { kind: 'search'; key: string; result: SearchResult }

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  open,
  onClose,
  onSelectNote,
  recentNotes = [],
  commands = []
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

  const trimmed = query.trim()
  const commandOnly = trimmed.startsWith('>')
  const effectiveQuery = commandOnly ? trimmed.slice(1).trim() : trimmed

  useEffect(() => {
    if (!open) return
    if (!effectiveQuery || commandOnly) {
      setResults([])
      setActiveIndex(0)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const res = await window.api.searchNotes(effectiveQuery)
        if (!cancelled) {
          setResults(res)
          setActiveIndex(0)
        }
      } catch {
        // ignore
      }
    }, 90)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [effectiveQuery, commandOnly, open])

  const matchingCommands = useMemo(() => {
    if (!effectiveQuery) return commands.slice(0, 8)
    const lower = effectiveQuery.toLowerCase()
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(lower) ||
        c.keywords.toLowerCase().includes(lower) ||
        (c.description && c.description.toLowerCase().includes(lower))
    )
  }, [commands, effectiveQuery])

  const rows = useMemo<UnifiedRow[]>(() => {
    const out: UnifiedRow[] = []
    if (!trimmed) {
      for (const n of recentNotes.slice(0, 5)) {
        out.push({ kind: 'recent', key: `rec-${n.id}`, note: n })
      }
      for (const c of matchingCommands) {
        out.push({ kind: 'command', key: `cmd-${c.id}`, cmd: c })
      }
      return out
    }
    if (commandOnly) {
      for (const c of matchingCommands) {
        out.push({ kind: 'command', key: `cmd-${c.id}`, cmd: c })
      }
      return out
    }
    // Mix top 3 matching commands + all matching notes seamlessly
    for (const c of matchingCommands.slice(0, 3)) {
      out.push({ kind: 'command', key: `cmd-${c.id}`, cmd: c })
    }
    for (const r of results) {
      out.push({ kind: 'search', key: `res-${r.note.id}`, result: r })
    }
    return out
  }, [trimmed, commandOnly, recentNotes, matchingCommands, results])

  useEffect(() => {
    setActiveIndex((prev) => (rows.length === 0 ? 0 : Math.min(prev, rows.length - 1)))
  }, [rows.length])

  useEffect(() => {
    if (!open || !listRef.current) return
    const item = listRef.current.querySelector(`[data-row-idx="${activeIndex}"]`) as
      | HTMLElement
      | null
    item?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, rows.length])

  const { present, phase } = usePresence(open, 190)

  if (!present) return null

  const closing = phase === 'closing'

  const executeRow = (row: UnifiedRow) => {
    onClose()
    if (row.kind === 'command') {
      row.cmd.run()
    } else if (row.kind === 'recent') {
      onSelectNote(row.note.id)
    } else {
      onSelectNote(row.result.note.id)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown' && rows.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % rows.length)
    } else if (e.key === 'ArrowUp' && rows.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + rows.length) % rows.length)
    } else if (e.key === 'Enter' && rows[activeIndex]) {
      e.preventDefault()
      executeRow(rows[activeIndex])
    }
  }

  const firstRecentIdx = rows.findIndex((r) => r.kind === 'recent')
  const firstCmdIdx = rows.findIndex((r) => r.kind === 'command')
  const firstSearchIdx = rows.findIndex((r) => r.kind === 'search')

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="命令面板与全库搜索"
      onClick={onClose}
      className={`fixed inset-0 z-[75] bg-overlay backdrop-blur-md flex items-start justify-center pt-[12vh] px-4 ${
        closing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className={`w-full max-w-xl bg-elevated rounded-2xl shadow-modal border border-separator-strong overflow-hidden ${
          closing ? 'mv-sheet-out' : 'mv-sheet-in'
        }`}
      >
        <div className="h-[52px] flex items-center gap-3 px-4 border-b border-separator">
          {commandOnly ? (
            <Command className="w-4 h-4 text-accent shrink-0" strokeWidth={2} />
          ) : (
            <Search className="w-4 h-4 text-accent shrink-0" strokeWidth={2} />
          )}
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索笔记、标签或输入命令（如「日记」「热力图」「>」仅看命令）…"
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

        <div ref={listRef} className="mv-thin-scroll max-h-[400px] overflow-y-auto p-1.5 space-y-0.5">
          {rows.length === 0 ? (
            <EmptyState
              compact
              icon={<FileText className="w-6 h-6" strokeWidth={1.6} />}
              title={commandOnly ? '未找到匹配命令' : '未找到匹配的笔记或命令'}
              description="换个关键词试试，或清空查看最近访问与快捷命令"
            />
          ) : (
            rows.map((row, idx) => {
              const active = idx === activeIndex
              const sectionHeader =
                idx === firstRecentIdx ? (
                  <div className="px-3 pt-1.5 pb-1 text-caption font-medium text-tertiary flex items-center gap-1.5">
                    <Clock className="w-3 h-3" strokeWidth={1.75} />
                    <span>最近访问</span>
                  </div>
                ) : idx === firstCmdIdx ? (
                  <div className="px-3 pt-2 pb-1 text-caption font-medium text-tertiary flex items-center gap-1.5">
                    <Command className="w-3 h-3" strokeWidth={1.75} />
                    <span>快捷命令</span>
                  </div>
                ) : idx === firstSearchIdx ? (
                  <div className="px-3 pt-2 pb-1 text-caption font-medium text-tertiary flex items-center gap-1.5">
                    <Search className="w-3 h-3" strokeWidth={1.75} />
                    <span>匹配笔记 ({results.length})</span>
                  </div>
                ) : null

              if (row.kind === 'command') {
                return (
                  <React.Fragment key={row.key}>
                    {sectionHeader}
                    <button
                      type="button"
                      data-row-idx={idx}
                      onClick={() => executeRow(row)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                        active ? 'bg-selected' : 'hover:bg-subtle'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-accent text-on-accent'
                              : 'bg-subtle text-secondary'
                          }`}
                        >
                          {row.cmd.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="text-body font-medium text-primary truncate">
                            {row.cmd.label}
                          </div>
                          {row.cmd.description && (
                            <div className="text-caption text-tertiary truncate">
                              {row.cmd.description}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {row.cmd.shortcut && (
                          <kbd className="px-1.5 py-0.5 rounded-md bg-subtle border border-separator text-caption font-mono text-tertiary">
                            {row.cmd.shortcut}
                          </kbd>
                        )}
                        <ArrowRight
                          className={`w-3.5 h-3.5 transition-opacity ${
                            active ? 'opacity-80 text-accent' : 'opacity-0'
                          }`}
                          strokeWidth={1.75}
                        />
                      </div>
                    </button>
                  </React.Fragment>
                )
              }

              if (row.kind === 'recent') {
                return (
                  <React.Fragment key={row.key}>
                    {sectionHeader}
                    <button
                      type="button"
                      data-row-idx={idx}
                      onClick={() => executeRow(row)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                        active ? 'bg-selected' : 'hover:bg-subtle'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText
                          className={`w-4 h-4 shrink-0 ${active ? 'text-accent' : 'text-tertiary'}`}
                          strokeWidth={1.75}
                        />
                        <span className="text-body font-medium text-primary truncate">
                          {row.note.title}
                        </span>
                      </div>
                      <span className="text-caption text-tertiary shrink-0 tabular-nums">
                        {formatRelativeTime(row.note.updatedAt)}
                      </span>
                    </button>
                  </React.Fragment>
                )
              }

              const item = row.result
              return (
                <React.Fragment key={row.key}>
                  {sectionHeader}
                  <button
                    type="button"
                    data-row-idx={idx}
                    onClick={() => executeRow(row)}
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
                        {item.snippet || '暂无预览'}
                      </p>
                    </div>
                  </button>
                </React.Fragment>
              )
            })
          )}
        </div>

        <div className="h-9 px-4 border-t border-separator bg-sidebar/50 flex items-center justify-between text-caption text-tertiary">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded-sm bg-elevated border border-separator font-sans">
                ↑↓
              </kbd>
              选择
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded-sm bg-elevated border border-separator font-sans inline-flex items-center">
                <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
              </kbd>
              执行 / 打开
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded-sm bg-elevated border border-separator font-mono">
                &gt;
              </kbd>
              仅搜命令
            </span>
          </div>
          <span className="tabular-nums">共 {rows.length} 项</span>
        </div>
      </div>
    </div>,
    document.body
  )
}
