import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Search,
  FileText,
  FilePlus2,
  Folder as FolderIcon,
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

const COMMAND_CATEGORIES = ['笔记与编辑', '日程与统计', '工具与插件', '仓库与设置'] as const

export interface PaletteCommandItem {
  id: string
  category: typeof COMMAND_CATEGORIES[number]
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
  onCreateNoteWithTitle?: (title: string) => void
  folderNameById?: Record<string, string>
  recentNotes?: RecentNoteRef[]
  commands?: PaletteCommandItem[]
}

type UnifiedRow =
  | { kind: 'command'; key: string; cmd: PaletteCommandItem }
  | { kind: 'recent'; key: string; note: RecentNoteRef }
  | { kind: 'search'; key: string; result: SearchResult }
  | { kind: 'create'; key: string; title: string }

function highlightTokens(text: string, query: string): React.ReactNode {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0)
  if (tokens.length === 0) return text
  const escaped = tokens
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .sort((a, b) => b.length - a.length)
  const re = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(re)
  if (parts.length <= 1) return text
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-accent-soft text-accent rounded-xs px-0.5 font-semibold">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  )
}

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  open,
  onClose,
  onSelectNote,
  onCreateNoteWithTitle,
  folderNameById = {},
  recentNotes = [],
  commands = []
}) => {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<{ query: string; results: SearchResult[]; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) {
      setQuery('')
      setSearch(null)
      setActiveIndex(0)
      return
    }
    const previous = document.activeElement as HTMLElement | null
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => {
      cancelAnimationFrame(frame)
      if (previous?.isConnected && (document.activeElement === document.body || panelRef.current?.contains(document.activeElement))) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [open])

  const trimmed = query.trim()
  const commandOnly = trimmed.startsWith('>')
  const effectiveQuery = commandOnly ? trimmed.slice(1).trim() : trimmed
  const currentSearch = !commandOnly && search?.query === effectiveQuery ? search : null
  const searching = Boolean(effectiveQuery && !commandOnly && !currentSearch)
  const searchFailed = currentSearch?.failed ?? false

  useEffect(() => {
    if (!open) return
    if (!effectiveQuery || commandOnly) {
      setSearch(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const res = await window.api.searchNotes(effectiveQuery)
        if (!cancelled) {
          setSearch({ query: effectiveQuery, results: res, failed: false })
        }
      } catch {
        if (!cancelled) setSearch({ query: effectiveQuery, results: [], failed: true })
      }
    }, 90)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [effectiveQuery, commandOnly, open, retry])

  const matchingCommands = useMemo(() => {
    if (!effectiveQuery) {
      return COMMAND_CATEGORIES.flatMap((category) => commands.filter((c) => c.category === category))
    }
    const lower = effectiveQuery.toLowerCase()
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(lower) ||
        c.category.includes(lower) ||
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
    for (const r of currentSearch?.results ?? []) {
      out.push({ kind: 'search', key: `res-${r.note.id}`, result: r })
    }
    // Offer quick "Create Note" when no exact title match exists
    if (
      onCreateNoteWithTitle &&
      effectiveQuery.length > 0 &&
      currentSearch && !currentSearch.failed &&
      !currentSearch.results.some((r) => r.note.title.trim().toLowerCase() === effectiveQuery.toLowerCase())
    ) {
      out.push({ kind: 'create', key: `create-${effectiveQuery}`, title: effectiveQuery })
    }
    return out
  }, [
    trimmed,
    commandOnly,
    recentNotes,
    matchingCommands,
    currentSearch,
    onCreateNoteWithTitle,
    effectiveQuery
  ])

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

  const { present } = usePresence(open, 190)

  if (!present) return null

  const closing = !open

  const executeRow = (row: UnifiedRow) => {
    onClose()
    if (row.kind === 'command') {
      row.cmd.run()
    } else if (row.kind === 'recent') {
      onSelectNote(row.note.id)
    } else if (row.kind === 'create') {
      onCreateNoteWithTitle?.(row.title)
    } else {
      onSelectNote(row.result.note.id)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCloseRef.current()
    } else if (e.key === 'Tab') {
      const controls = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('input, button:not(:disabled)') ?? [])
      const edge = e.shiftKey ? controls[0] : controls.at(-1)
      if (e.target === edge) {
        e.preventDefault()
        const next = e.shiftKey ? controls.at(-1) : controls[0]
        next?.focus({ preventScroll: true })
      }
    } else if (e.key === 'ArrowDown' && rows.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % rows.length)
    } else if (e.key === 'ArrowUp' && rows.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + rows.length) % rows.length)
    } else if (e.key === 'Enter' && e.target === inputRef.current && rows[activeIndex]) {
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
      inert={closing}
      aria-hidden={closing || undefined}
      onClick={onClose}
      className={`fixed inset-0 z-[75] bg-overlay backdrop-blur-md flex items-start justify-center pt-[12vh] px-4 ${
        closing ? 'mv-backdrop-out pointer-events-none' : 'mv-backdrop-in'
      }`}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className={`mv-dialog-surface w-full max-w-xl max-h-[calc(88vh-16px)] flex flex-col overflow-hidden ${
          closing ? 'mv-sheet-out' : 'mv-sheet-in'
        }`}
      >
        <div className="mv-palette-field h-[44px] shrink-0 flex items-center gap-2.5">
          {commandOnly ? (
            <Command className="w-4 h-4 text-accent shrink-0" strokeWidth={2} />
          ) : (
            <Search className="w-4 h-4 text-accent shrink-0" strokeWidth={2} />
          )}
          <input
            ref={inputRef}
            type="text"
            aria-label="检索笔记或命令"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            placeholder="搜索笔记、标签或命令…"
            className="flex-1 min-w-0 bg-transparent text-callout text-primary placeholder:text-tertiary focus:outline-none select-text"
          />
          {query && (
            <button
              type="button"
              aria-label="清空输入"
              onClick={() => {
                setQuery('')
                setActiveIndex(0)
                inputRef.current?.focus()
              }}
              className="px-1.5 py-0.5 rounded-md text-caption text-tertiary hover:text-primary hover:bg-subtle transition-colors"
            >
              清空
            </button>
          )}
          <IconButton label="关闭" shortcut="Esc" onClick={onClose}>
            <X className="w-4 h-4" strokeWidth={1.75} />
          </IconButton>
        </div>

        <div ref={listRef} className="mv-thin-scroll min-h-0 max-h-[420px] overflow-y-auto px-3 pb-3 pt-1 space-y-0.5">
          {searchFailed && (
            <div className="px-3 py-2 text-footnote text-danger" role="status">
              笔记搜索失败。{' '}
              <button type="button" className="underline" onClick={() => {
                setSearch(null)
                setRetry((value) => value + 1)
                inputRef.current?.focus()
              }}>重试</button>
            </div>
          )}
          {searching && rows.length === 0 ? (
            <div className="py-10 text-center text-footnote text-tertiary" role="status">正在检索全库笔记…</div>
          ) : rows.length === 0 && !searchFailed ? (
            <EmptyState
              compact
              icon={<FileText className="w-6 h-6" strokeWidth={1.6} />}
              title={commandOnly ? '未找到匹配命令' : '未找到匹配的笔记或命令'}
              description="换个关键词试试，或清空查看最近访问与快捷命令"
            />
          ) : (
            rows.map((row, idx) => {
              const active = idx === activeIndex
              const previousRow = rows[idx - 1]
              const startsCommandCategory = row.kind === 'command' && !effectiveQuery &&
                (previousRow?.kind !== 'command' || previousRow.cmd.category !== row.cmd.category)
              const sectionHeader =
                idx === firstRecentIdx ? (
                  <div className="px-3 pt-1.5 pb-1 text-caption font-medium text-tertiary flex items-center gap-1.5">
                    <Clock className="w-3 h-3" strokeWidth={1.75} />
                    <span>最近访问</span>
                  </div>
                ) : startsCommandCategory || idx === firstCmdIdx ? (
                  <div className="px-3 pt-2 pb-1 text-caption font-medium text-tertiary flex items-center gap-1.5">
                    <Command className="w-3 h-3" strokeWidth={1.75} />
                    <span>{startsCommandCategory && row.kind === 'command' ? row.cmd.category : '匹配命令'}</span>
                  </div>
                ) : idx === firstSearchIdx ? (
                  <div className="px-3 pt-2 pb-1 text-caption font-medium text-tertiary flex items-center gap-1.5">
                    <Search className="w-3 h-3" strokeWidth={1.75} />
                    <span>匹配笔记 ({currentSearch?.results.length ?? 0})</span>
                  </div>
                ) : null

              if (row.kind === 'command') {
                return (
                  <React.Fragment key={row.key}>
                    {sectionHeader}
                    <button
                      type="button"
                      data-row-idx={idx}
                      data-active={active}
                      onClick={() => executeRow(row)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="mv-palette-row w-full text-left px-3 py-2 rounded-lg flex items-center justify-between gap-3 transition-colors hover:bg-subtle"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                            active
                              ? 'bg-accent-soft text-accent'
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
                      data-active={active}
                      onClick={() => executeRow(row)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="mv-palette-row w-full text-left px-3 py-2 rounded-lg flex items-center justify-between gap-3 transition-colors hover:bg-subtle"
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

              if (row.kind === 'create') {
                return (
                  <button
                    key={row.key}
                    type="button"
                    data-row-idx={idx}
                    data-active={active}
                    onClick={() => executeRow(row)}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className="mv-palette-row w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 transition-colors mt-1 border-t border-separator hover:bg-subtle"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                          active ? 'bg-accent-soft text-accent' : 'bg-subtle text-secondary'
                        }`}
                      >
                        <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.85} />
                      </span>
                      <span className="text-body font-medium text-primary truncate">
                        新建笔记「{row.title}」
                      </span>
                    </div>
                    <span className="text-caption text-tertiary shrink-0">回车创建</span>
                  </button>
                )
              }

              const item = row.result
              const folderLabel = item.note.folderId ? folderNameById[item.note.folderId] : undefined
              return (
                <React.Fragment key={row.key}>
                  {sectionHeader}
                  <button
                    type="button"
                    data-row-idx={idx}
                    data-active={active}
                    onClick={() => executeRow(row)}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className="mv-palette-row relative w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors hover:bg-subtle"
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
                          {highlightTokens(item.note.title, effectiveQuery)}
                        </span>
                        <span className="text-caption text-tertiary shrink-0 tabular-nums">
                          {formatRelativeTime(item.note.updatedAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-footnote text-secondary line-clamp-2 leading-relaxed">
                        {item.snippet || '暂无预览'}
                      </p>
                      {(folderLabel || item.note.tags.length > 0) && (
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          {folderLabel && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-tertiary">
                              <FolderIcon className="w-3 h-3" strokeWidth={1.75} />
                              <span className="truncate max-w-[140px]">{folderLabel}</span>
                            </span>
                          )}
                          {item.note.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag.id}
                              className="px-1.5 py-0 rounded-sm bg-subtle border border-separator/60 text-[11px] text-secondary"
                            >
                              #{tag.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </button>
                </React.Fragment>
              )
            })
          )}
        </div>

        <div className="mv-dialog-footer h-9 shrink-0 px-4 border-t border-separator flex items-center justify-between text-caption text-secondary">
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
