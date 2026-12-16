import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  CaseSensitive,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileInput,
  List,
  Loader2,
  RefreshCw,
  Regex,
  Search,
  Tags,
  WholeWord,
  X
} from 'lucide-react'
import type { WebToolFindMatchItem, WebToolFindResult } from '@shared/workbenchTypes'
import { Button, IconButton } from '../ui'

const TERM_MARK_CLASSES = [
  'bg-warning-soft text-primary font-medium rounded-xs px-0.5',
  'bg-accent-soft text-primary font-medium rounded-xs px-0.5',
  'bg-success-soft text-primary font-medium rounded-xs px-0.5',
  'bg-important-soft text-primary font-medium rounded-xs px-0.5',
  'bg-danger-soft text-primary font-medium rounded-xs px-0.5'
] as const

const TERM_DOT_CLASSES = [
  'bg-warning',
  'bg-accent',
  'bg-success',
  'bg-important',
  'bg-danger'
] as const

const TERM_PILL_ACTIVE_CLASSES = [
  'border-warning/60 bg-warning-soft text-warning',
  'border-accent/60 bg-accent-soft text-accent',
  'border-success/60 bg-success-soft text-success',
  'border-important/60 bg-important-soft text-important',
  'border-danger/60 bg-danger-soft text-danger'
] as const

export interface WebToolFindBarProps {
  query: string
  matchCase: boolean
  wholeWord: boolean
  useRegex: boolean
  multiTerm: boolean
  termFilter: number | null
  listOpen: boolean
  searching: boolean
  result: WebToolFindResult | null
  history: string[]
  focusSeq: number
  hasActiveNote: boolean
  activeNoteTitle: string | null
  canInsertToNote: boolean
  copiedFeedback: boolean
  onQueryChange: (value: string) => void
  onToggleMatchCase: () => void
  onToggleWholeWord: () => void
  onToggleRegex: () => void
  onToggleMultiTerm: () => void
  onSelectTermFilter: (termIndex: number | null) => void
  onStep: (delta: -1 | 1) => void
  onRescan: () => void
  onToggleList: () => void
  onCopyMatches: () => void
  onInsertMatches: () => void
  onPickHistory: (value: string) => void
  onClearHistory: () => void
  onClose: () => void
}

export const WebToolFindBar: React.FC<WebToolFindBarProps> = ({
  query,
  matchCase,
  wholeWord,
  useRegex,
  multiTerm,
  termFilter,
  listOpen,
  searching,
  result,
  history,
  focusSeq,
  hasActiveNote,
  activeNoteTitle,
  canInsertToNote,
  copiedFeedback,
  onQueryChange,
  onToggleMatchCase,
  onToggleWholeWord,
  onToggleRegex,
  onToggleMultiTerm,
  onSelectTermFilter,
  onStep,
  onRescan,
  onToggleList,
  onCopyMatches,
  onInsertMatches,
  onPickHistory,
  onClearHistory,
  onClose
}) => {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    if (input.value) {
      input.select()
    }
  }, [focusSeq])

  const total = result?.total ?? 0
  const activeIndex = result?.activeIndex ?? -1
  const hasQuery = query.trim().length > 0
  const hasError = Boolean(result?.error)
  const hasMatches = total > 0 && !hasError
  const termStats = result?.termStats ?? []
  const showTermPills = !hasError && termStats.length > 1
  const showHistoryRow = !hasQuery && history.length > 0
  const showNativeHint = !hasError && result?.engine === 'native' && total > 0

  const countLabel = (() => {
    if (!hasQuery || hasError) return ''
    if (searching && !result) return '搜索中…'
    if (total === 0) return '无结果'
    const current = activeIndex >= 0 ? activeIndex + 1 : 0
    return `${current} / ${total}${result?.truncated ? '+' : ''}`
  })()

  return (
    <div
      data-web-tool-find-bar
      className="shrink-0 border-b border-separator bg-list/80 dark:bg-sidebar/70 px-3 py-1.5 space-y-1.5 text-caption"
    >
      <div className="flex items-center gap-1.5 flex-wrap">
        <div
          className={`flex-1 min-w-48 max-w-md h-7 px-2 rounded-md border bg-window flex items-center gap-1.5 transition-colors ${
            hasError
              ? 'border-danger/70'
              : 'border-separator focus-within:border-accent'
          }`}
        >
          <Search className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                onClose()
                return
              }
              if (e.key === 'Enter') {
                e.preventDefault()
                e.stopPropagation()
                if (hasQuery) onStep(e.shiftKey ? -1 : 1)
              }
            }}
            placeholder={
              multiTerm && !useRegex
                ? '空格分多词彩色高亮（引号括短语），回车跳转…'
                : useRegex
                  ? '输入正则表达式，如 ERR-\\d+ 或 timeout|504…'
                  : '页内搜索…（支持多词高亮、正则，回车跳下一处）'
            }
            aria-label="页内搜索关键词"
            data-web-tool-find-input
            className="flex-1 min-w-0 bg-transparent text-primary placeholder:text-tertiary focus:outline-none select-text"
          />
          {searching && (
            <Loader2 className="w-3 h-3 text-accent animate-spin shrink-0" strokeWidth={2} />
          )}
          {countLabel && (
            <span
              data-web-tool-find-count
              className={`shrink-0 font-mono text-micro tabular-nums ${
                total === 0 ? 'text-danger' : 'text-secondary'
              }`}
            >
              {countLabel}
            </span>
          )}
          {query && (
            <IconButton
              size="xs"
              label="清空搜索词"
              onClick={() => {
                onQueryChange('')
                inputRef.current?.focus({ preventScroll: true })
              }}
            >
              <X className="w-3 h-3" strokeWidth={1.75} />
            </IconButton>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <IconButton
            size="xs"
            active={matchCase}
            aria-pressed={matchCase}
            label="区分大小写 (Aa)"
            data-web-tool-find-case
            onClick={onToggleMatchCase}
          >
            <CaseSensitive className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            active={wholeWord}
            aria-pressed={wholeWord}
            disabled={useRegex}
            label={useRegex ? '正则模式下不可用全词匹配' : '全词匹配（不匹配词中子串）'}
            data-web-tool-find-word
            onClick={onToggleWholeWord}
          >
            <WholeWord className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            active={useRegex}
            aria-pressed={useRegex}
            label="正则表达式 (.*)"
            data-web-tool-find-regex
            onClick={onToggleRegex}
          >
            <Regex className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            active={multiTerm && !useRegex}
            aria-pressed={multiTerm && !useRegex}
            disabled={useRegex}
            label={
              useRegex
                ? '关闭正则后可开启多词彩色高亮'
                : '多词彩色高亮（空格分多词，最多 5 色同时高亮）'
            }
            data-web-tool-find-multi
            onClick={onToggleMultiTerm}
          >
            <Tags className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </div>

        <span className="h-3.5 w-px bg-separator/80 shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-0.5 shrink-0">
          <IconButton
            size="xs"
            disabled={!hasMatches}
            label="上一处命中 (Shift+Enter)"
            data-web-tool-find-prev
            onClick={() => onStep(-1)}
          >
            <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            disabled={!hasMatches}
            label="下一处命中 (Enter)"
            data-web-tool-find-next
            onClick={() => onStep(1)}
          >
            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            disabled={!hasQuery}
            label="重新扫描当前页面（适用于动态加载/异步表格）"
            onClick={onRescan}
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </div>

        <span className="h-3.5 w-px bg-separator/80 shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-1 shrink-0">
          <Button
            size="xs"
            variant={listOpen ? 'primary' : 'secondary'}
            disabled={!hasMatches || result?.engine === 'native'}
            icon={<List className="w-3 h-3" strokeWidth={1.75} />}
            data-web-tool-find-list-toggle
            onClick={onToggleList}
          >
            结果列表
          </Button>
          <IconButton
            size="xs"
            disabled={!hasMatches || (result?.items?.length ?? 0) === 0}
            label="复制全部命中所在行"
            onClick={onCopyMatches}
          >
            {copiedFeedback ? (
              <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
            ) : (
              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </IconButton>
          {canInsertToNote && (
            <IconButton
              size="xs"
              disabled={!hasActiveNote || !hasMatches || (result?.items?.length ?? 0) === 0}
              label={
                hasActiveNote
                  ? `将命中摘录插入${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`
                  : '请先在主窗口打开或解锁一篇笔记'
              }
              onClick={onInsertMatches}
            >
              <FileInput className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton
            size="xs"
            label="关闭搜索并清除高亮 (Esc)"
            data-web-tool-find-close
            onClick={onClose}
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>

      {hasError && result?.error && (
        <div className="text-micro text-danger px-0.5">{result.error}</div>
      )}

      {showTermPills && (
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          <span className="text-micro text-tertiary">多词分布：</span>
          <Button
            size="xs"
            variant={termFilter === null ? 'primary' : 'plain'}
            onClick={() => onSelectTermFilter(null)}
          >
            全部 {total}
          </Button>
          {termStats.map((stat) => {
            const slot = stat.termIndex % 5
            const isSelected = termFilter === stat.termIndex
            return (
              <button
                key={`${stat.termIndex}-${stat.term}`}
                type="button"
                data-composite-row
                aria-pressed={isSelected}
                onClick={() => onSelectTermFilter(isSelected ? null : stat.termIndex)}
                className={`inline-flex items-center gap-1.5 h-5 px-2 rounded-full border text-micro transition-colors ${
                  isSelected
                    ? TERM_PILL_ACTIVE_CLASSES[slot]
                    : 'border-separator/80 bg-window text-secondary hover:text-primary hover:border-separator-strong'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${TERM_DOT_CLASSES[slot]}`} />
                <span className="max-w-28 truncate">{stat.term}</span>
                <span className="font-mono tabular-nums opacity-80">{stat.count}</span>
              </button>
            )
          })}
        </div>
      )}

      {showHistoryRow && (
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          <span className="inline-flex items-center gap-1 text-micro text-tertiary shrink-0">
            <Clock className="w-3 h-3" strokeWidth={1.75} />
            最近：
          </span>
          {history.map((item) => (
            <button
              key={item}
              type="button"
              data-composite-row
              onClick={() => onPickHistory(item)}
              className="h-5 max-w-36 truncate px-2 rounded-full border border-separator/80 bg-window text-micro text-secondary hover:text-primary hover:border-accent/60 transition-colors"
            >
              {item}
            </button>
          ))}
          <Button size="xs" variant="plain" onClick={onClearHistory}>
            清空
          </Button>
        </div>
      )}

      {showNativeHint && (
        <div className="text-micro text-tertiary px-0.5">
          当前命中位于跨域框架或内嵌文档中，已自动切换浏览器底层查找定位
        </div>
      )}
    </div>
  )
}

export interface WebToolFindListPanelProps {
  result: WebToolFindResult
  termFilter: number | null
  hasActiveNote: boolean
  activeNoteTitle: string | null
  canInsertToNote: boolean
  copiedFeedback: boolean
  onJumpToMatch: (index: number) => void
  onCopyItems: (items: WebToolFindMatchItem[]) => void
  onInsertItems: (items: WebToolFindMatchItem[]) => void
  onClose: () => void
}

export const WebToolFindListPanel: React.FC<WebToolFindListPanelProps> = ({
  result,
  termFilter,
  hasActiveNote,
  activeNoteTitle,
  canInsertToNote,
  copiedFeedback,
  onJumpToMatch,
  onCopyItems,
  onInsertItems,
  onClose
}) => {
  const [subFilter, setSubFilter] = useState('')
  const activeRowRef = useRef<HTMLButtonElement>(null)

  const filteredItems = useMemo(() => {
    const keyword = subFilter.trim().toLowerCase()
    return result.items.filter((item) => {
      if (termFilter !== null && item.termIndex !== termFilter) return false
      if (!keyword) return true
      const haystack = `${item.heading ?? ''} ${item.lineText} ${item.beforeText}${item.matchedText}${item.afterText}`.toLowerCase()
      return haystack.includes(keyword)
    })
  }, [result.items, termFilter, subFilter])

  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [result.activeIndex])

  return (
    <aside
      data-web-tool-find-list
      aria-label="页内搜索命中列表"
      className="w-72 sm:w-80 shrink-0 border-l border-separator bg-list/70 dark:bg-sidebar/60 flex flex-col min-h-0 text-caption"
    >
      <div className="shrink-0 px-2.5 py-2 border-b border-separator/80 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-semibold text-primary truncate">命中列表</span>
            <span className="font-mono text-micro text-tertiary tabular-nums shrink-0">
              {filteredItems.length}
              {result.total > result.items.length ? ` / ${result.total}` : ''}
            </span>
          </div>
          <IconButton size="xs" label="收起命中列表" onClick={onClose}>
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </div>

        {result.items.length > 6 && (
          <div className="h-6 px-2 rounded-md border border-separator bg-window flex items-center gap-1.5 focus-within:border-accent transition-colors">
            <Search className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
            <input
              type="text"
              value={subFilter}
              onChange={(e) => setSubFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  if (subFilter) setSubFilter('')
                  else onClose()
                }
              }}
              placeholder="在命中结果中二次筛选…"
              aria-label="在命中结果中二次筛选"
              data-web-tool-find-subfilter
              className="flex-1 min-w-0 bg-transparent text-micro text-primary placeholder:text-tertiary focus:outline-none select-text"
            />
            {subFilter && (
              <IconButton size="xs" label="清空二次筛选" onClick={() => setSubFilter('')}>
                <X className="w-3 h-3" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
        )}
      </div>

      <div
        role="listbox"
        aria-label="搜索结果项"
        className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1"
      >
        {filteredItems.length === 0 ? (
          <div className="py-8 px-3 text-center text-micro text-tertiary">
            没有符合当前筛选条件的命中结果
          </div>
        ) : (
          filteredItems.map((item) => {
            const isActive = item.index === result.activeIndex
            const markClass = TERM_MARK_CLASSES[item.termIndex % 5]
            return (
              <button
                key={item.index}
                ref={isActive ? activeRowRef : undefined}
                type="button"
                role="option"
                aria-selected={isActive}
                data-composite-row
                onClick={() => onJumpToMatch(item.index)}
                className={`w-full text-left rounded-md border px-2 py-1.5 space-y-1 transition-colors ${
                  isActive
                    ? 'border-accent/60 bg-accent-soft/60 text-primary'
                    : 'border-separator/60 bg-window/80 text-secondary hover:border-separator-strong hover:bg-window hover:text-primary'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 text-micro">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-tertiary tabular-nums shrink-0">
                      #{item.index + 1}
                    </span>
                    {item.heading && (
                      <span className="truncate text-tertiary" title={item.heading}>
                        {item.heading}
                      </span>
                    )}
                  </div>
                  {item.isInputValue && (
                    <span className="shrink-0 px-1 py-0.5 rounded-xs bg-subtle text-tertiary">
                      输入框
                    </span>
                  )}
                </div>
                <div className="text-micro leading-relaxed break-words line-clamp-3 text-primary/90">
                  <span className="text-secondary">{item.beforeText}</span>
                  <mark className={markClass}>{item.matchedText}</mark>
                  <span className="text-secondary">{item.afterText}</span>
                </div>
              </button>
            )
          })
        )}
        {result.total > result.items.length && (
          <div className="py-2 px-2 text-center text-micro text-tertiary">
            列表展示前 {result.items.length} 条，全部 {result.total} 处均已高亮并可用回车逐一跳转
          </div>
        )}
      </div>

      <div className="shrink-0 px-2.5 py-2 border-t border-separator/80 flex items-center justify-between gap-1.5">
        <Button
          size="xs"
          variant="secondary"
          disabled={filteredItems.length === 0}
          icon={
            copiedFeedback ? (
              <Check className="w-3 h-3 text-success" strokeWidth={2} />
            ) : (
              <Copy className="w-3 h-3" strokeWidth={1.75} />
            )
          }
          onClick={() => onCopyItems(filteredItems)}
        >
          {copiedFeedback ? '已复制' : '复制命中行'}
        </Button>
        {canInsertToNote && (
          <Button
            size="xs"
            variant="primary"
            disabled={!hasActiveNote || filteredItems.length === 0}
            title={
              hasActiveNote
                ? `摘录到${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`
                : '请先在主窗口打开或解锁一篇笔记'
            }
            icon={<FileInput className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => onInsertItems(filteredItems)}
          >
            摘录到笔记
          </Button>
        )}
      </div>
    </aside>
  )
}
