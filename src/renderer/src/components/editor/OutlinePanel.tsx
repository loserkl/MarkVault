import { Button, IconButton } from '../../ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Link2,
  Search,
  X
} from 'lucide-react'
import { readingMinutes as calculateReadingMinutes } from '../../utils/reading'
import type { NoteSummary } from '@shared/types'
import {
  buildOutlineTree,
  getVisibleOutlineNodes,
  resolveVisibleActiveIndex
} from '../../utils/outline'

export interface TocHeading {
  id: string
  level: number
  text: string
  line: number
}

interface OutlinePanelProps {
  noteId?: string
  noteTitle: string
  wordCount: number
  headings: TocHeading[]
  activeHeadingIndex?: number
  backlinks: NoteSummary[]
  onJumpHeading: (heading: TocHeading, index: number) => void
  onSelectNote: (noteId: string) => void
  hideBacklinks?: boolean
  onClose?: () => void
  onCopyWikiLink?: () => void
}

function highlightFilterTokens(text: string, query: string): React.ReactNode {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (tokens.length === 0) return text
  const escaped = tokens
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .sort((a, b) => b.length - a.length)
  const re = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(re)
  if (parts.length <= 1) return text
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-accent-soft text-accent rounded-xs px-0.5 font-medium">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  )
}

export const OutlinePanel: React.FC<OutlinePanelProps> = React.memo(
  ({
    noteId,
    noteTitle,
    wordCount,
    headings,
    activeHeadingIndex = -1,
    backlinks,
    onJumpHeading,
    onSelectNote,
    hideBacklinks = false,
    onClose,
    onCopyWikiLink
  }) => {
    const [collapsedIndices, setCollapsedIndices] = useState<Set<number>>(() => new Set())
    const [filterQuery, setFilterQuery] = useState('')
    const [manualSearchOpen, setManualSearchOpen] = useState(false)
    const [backlinksOpen, setBacklinksOpen] = useState(backlinks.length > 0)
    const listScrollRef = useRef<HTMLDivElement | null>(null)
    const activeItemRef = useRef<HTMLDivElement | null>(null)
    const searchInputRef = useRef<HTMLInputElement | null>(null)

    // Reset transient folds, filter & scroll position when switching notes
    useEffect(() => {
      setCollapsedIndices(new Set())
      setFilterQuery('')
      setManualSearchOpen(false)
      if (listScrollRef.current) listScrollRef.current.scrollTop = 0
    }, [noteId])

    // Auto-open backlinks dock when the note actually has backlinks, collapse when empty
    useEffect(() => {
      setBacklinksOpen(backlinks.length > 0)
    }, [noteId, backlinks.length])

    const treeNodes = useMemo(() => buildOutlineTree(headings), [headings])

    // Smart collapse targets: if there's a single root H1 wrapping multiple chapters, fold depth >= 1
    // so collapsing turns a 44-heading handbook into a clean top-level chapter overview instead of 1 line.
    const foldTargets = useMemo(() => {
      const allParents = treeNodes.filter((n) => n.hasChildren).map((n) => n.index)
      const roots = treeNodes.filter((n) => n.depth === 0)
      if (roots.length === 1) {
        const subParents = treeNodes
          .filter((n) => n.depth >= 1 && n.hasChildren)
          .map((n) => n.index)
        if (subParents.length > 0) return subParents
      }
      return allParents
    }, [treeNodes])

    const hasFoldable = foldTargets.length > 0
    const allFolded =
      hasFoldable && foldTargets.every((idx) => collapsedIndices.has(idx))

    const handleToggleFoldAll = () => {
      if (allFolded) {
        setCollapsedIndices(new Set())
      } else {
        setCollapsedIndices(new Set(foldTargets))
      }
    }

    const toggleNodeCollapse = (index: number) => {
      setCollapsedIndices((prev) => {
        const next = new Set(prev)
        if (next.has(index)) next.delete(index)
        else next.add(index)
        return next
      })
    }

    const isFiltering = filterQuery.trim().length > 0
    const showSearchBar = manualSearchOpen || isFiltering

    const visibleNodes = useMemo(
      () => getVisibleOutlineNodes(treeNodes, collapsedIndices, filterQuery),
      [treeNodes, collapsedIndices, filterQuery]
    )

    const visibleActiveIndex = useMemo(
      () =>
        isFiltering
          ? activeHeadingIndex
          : resolveVisibleActiveIndex(treeNodes, activeHeadingIndex, collapsedIndices),
      [treeNodes, activeHeadingIndex, collapsedIndices, isFiltering]
    )

    // Keep the currently active heading comfortably in view using container-local scrollTop only
    // (never calls native scrollIntoView which can accidentally scroll ancestor overflow-hidden drawers!)
    useEffect(() => {
      if (visibleActiveIndex < 0) return
      const container = listScrollRef.current
      const item = activeItemRef.current
      if (!container || !item) return
      const cRect = container.getBoundingClientRect()
      const iRect = item.getBoundingClientRect()
      if (iRect.top < cRect.top + 8) {
        container.scrollTop += iRect.top - cRect.top - 12
      } else if (iRect.bottom > cRect.bottom - 8) {
        container.scrollTop += iRect.bottom - cRect.bottom + 12
      }
    }, [visibleActiveIndex])

    const progressPct =
      headings.length > 0 && activeHeadingIndex >= 0
        ? Math.min(100, Math.round(((activeHeadingIndex + 1) / headings.length) * 100))
        : 0

    const readingMinutes = calculateReadingMinutes(wordCount)

    return (
      <aside className="mv-outline-panel w-full h-full flex flex-col border-l border-separator bg-window select-none overflow-hidden">
        {/* Minimal Borderless Outline Header */}
        <div className="shrink-0">
          <div className="mv-outline-header flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-body font-semibold text-primary truncate">
                大纲
              </span>
              {headings.length > 0 && (
                <span className="px-1.5 py-[1px] rounded-full bg-subtle text-caption font-mono tabular-nums text-tertiary shrink-0">
                  {activeHeadingIndex >= 0
                    ? `${activeHeadingIndex + 1}/${headings.length}`
                    : headings.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {headings.length >= 5 && (
                <Button variant="plain" size="sm"
                  type="button"
                  onClick={() => {
                    setManualSearchOpen((v) => {
                      const next = !v
                      if (next) {
                        requestAnimationFrame(() => searchInputRef.current?.focus())
                      } else {
                        setFilterQuery('')
                      }
                      return next
                    })
                  }}
                  aria-label="筛选大纲"
                  title="筛选大纲标题"
                  className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors ${
                    manualSearchOpen || isFiltering
                      ? 'bg-accent-soft text-accent'
                      : 'text-tertiary hover:text-primary hover:bg-subtle'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
                </Button>
              )}

              {hasFoldable && (
                <Button variant="plain" size="xs"
                  type="button"
                  onClick={handleToggleFoldAll}
                  aria-label={allFolded ? '展开全部大纲' : '折叠全部大纲'}
                  title={allFolded ? '展开全部大纲' : '一键折叠全部大纲'}
                >
                  {allFolded ? (
                    <ChevronsUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <ChevronsDownUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </Button>
              )}

              {onClose && (
                <IconButton size="xs"
                  type="button"
                  onClick={onClose}
                  label="收起大纲面板"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>
          </div>

          {/* On-Demand Compact Filter Capsule */}
          {showSearchBar && (
            <div className="px-3 pb-2 mv-slide-down">
              <div className="relative flex items-center">
                <Search
                  className="w-3.5 h-3.5 text-tertiary absolute left-2.5 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape') {
                      setFilterQuery('')
                      setManualSearchOpen(false)
                      e.currentTarget.blur()
                    } else if (e.key === 'Enter' && visibleNodes.length > 0) {
                      e.preventDefault()
                      onJumpHeading(visibleNodes[0].heading, visibleNodes[0].index)
                    }
                  }}
                  placeholder={`筛选 ${headings.length} 个标题…`}
                  className="w-full h-7 pl-7 pr-6 rounded-md bg-window/90 dark:bg-elevated/70 border border-separator/75 focus:border-accent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
                {filterQuery && (
                  <IconButton size="xs"
                    type="button"
                    label="清空大纲筛选"
                    onClick={() => setFilterQuery('')}
                    className="absolute right-1.5"
                  >
                    <X className="w-3 h-3" strokeWidth={2} />
                  </IconButton>
                )}
              </div>
            </div>
          )}

          {/* Hairline Reading Progress Indicator */}
          <div className="h-[1.5px] w-full bg-separator/50 overflow-hidden">
            <div
              className="h-full bg-accent/80 transition-[width] duration-[var(--mv-dur-base)] ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Scrollable Hierarchical Outline Tree */}
        <div ref={listScrollRef} className="mv-outline-list flex-1 min-h-0 overflow-y-auto mv-thin-scroll">
          {headings.length === 0 ? (
            <div className="px-2.5 py-6 text-center space-y-1">
              <div className="text-footnote text-tertiary">添加 ## 标题后，这里会生成大纲</div>
            </div>
          ) : visibleNodes.length === 0 ? (
            <div className="px-2.5 py-6 text-center space-y-1.5">
              <div className="text-footnote text-tertiary">未找到匹配「{filterQuery}」的章节</div>
              <Button variant="link" size="xs"
                type="button"
                onClick={() => setFilterQuery('')}
              >
                清除筛选
              </Button>
            </div>
          ) : (
            <div className="space-y-0.5">
              {visibleNodes.map((node) => {
                const isActive = node.index === visibleActiveIndex
                const isCollapsed = !isFiltering && collapsedIndices.has(node.index)
                const indentPx = isFiltering ? 3 : Math.min(node.depth, 4) * 12 + 3

                return (
                  <div
                    key={node.heading.id}
                    ref={isActive ? activeItemRef : null}
                    style={{ paddingLeft: `${indentPx}px` }}
                    data-active={isActive}
                    className="mv-outline-row group relative flex items-start gap-1"
                  >
                    {/* Subtle depth dot OR interactive disclosure triangle */}
                    {node.hasChildren && !isFiltering ? (
                      <Button variant="plain" size="xs"
                        type="button"
                        aria-label={isCollapsed ? '展开子章节' : '折叠子章节'}
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleNodeCollapse(node.index)
                        }}
                        className="!w-6 !h-6 !p-0 mt-[2px] rounded-sm shrink-0 flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle-hover transition-colors"
                      >
                        <ChevronRight
                          data-open={!isCollapsed}
                          className="w-3 h-3 mv-chevron"
                          strokeWidth={2}
                        />
                      </Button>
                    ) : (
                      <span className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}

                    {/* Main clickable heading label */}
                    <button
                      type="button"
                      title={node.heading.text}
                      onClick={() => onJumpHeading(node.heading, node.index)}
                      className="flex-1 min-w-0 text-left flex items-start gap-1.5"
                    >
                      {node.taskState !== 'none' && (
                        <span
                          aria-hidden="true"
                          className={`mt-[2.5px] w-3.5 h-3.5 rounded-sm border shrink-0 flex items-center justify-center ${
                            node.taskState === 'checked'
                              ? 'bg-success/15 border-success text-success'
                              : 'border-separator-strong bg-window/90'
                          }`}
                        >
                          {node.taskState === 'checked' && (
                            <Check className="w-2.5 h-2.5" strokeWidth={2} />
                          )}
                        </span>
                      )}

                      <span
                        className={`flex-1 min-w-0 line-clamp-2 leading-[1.38] break-words transition-colors ${isActive ? 'font-medium text-accent' : 'text-secondary'} ${
                          node.taskState === 'checked' && !isActive
                            ? 'line-through opacity-65'
                            : ''
                        } ${!isActive ? 'group-hover:text-primary' : ''}`}
                      >
                        {isFiltering
                          ? highlightFilterTokens(node.displayText, filterQuery)
                          : node.displayText}
                      </span>

                      {isCollapsed && node.descendantCount > 0 && (
                        <span className="mt-[2px] px-1 py-0 rounded-sm bg-subtle text-micro font-mono tabular-nums text-tertiary shrink-0">
                          +{node.descendantCount}
                        </span>
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          <div className="mv-outline-stats">
            字数 {wordCount.toLocaleString()} · 约 {readingMinutes} 分钟阅读
          </div>
        </div>

        {/* Quiet Borderless Backlinks Footer Dock */}
        {!hideBacklinks && <div className="shrink-0 border-t border-separator bg-transparent">
          <div className="h-8 px-3 flex items-center justify-between gap-1">
            <Button variant="plain" size="xs"
              type="button"
              onClick={() => setBacklinksOpen((v) => !v)}
              className="min-w-0"
            >
              <ChevronRight
                data-open={backlinksOpen}
                className="w-3 h-3 text-tertiary mv-chevron shrink-0"
                strokeWidth={2}
              />
              <Link2 className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
              <span className="truncate">反向链接</span>
              <span className="px-1.5 py-0 rounded-sm bg-subtle font-mono tabular-nums text-caption text-tertiary">
                {backlinks.length}
              </span>
            </Button>

            {onCopyWikiLink && (
              <Button variant="plain" size="xs"
                type="button"
                onClick={onCopyWikiLink}
                title={`复制双链 [[${noteTitle || '无标题笔记'}]]`}
                className="shrink-0"
              >
                <Copy className="w-3 h-3" strokeWidth={1.75} />
                <span>双链</span>
              </Button>
            )}
          </div>

          {backlinksOpen && (
            <div className="max-h-44 overflow-y-auto mv-thin-scroll px-2.5 pb-2.5 space-y-1.5">
              {backlinks.length === 0 ? (
                <div className="px-1.5 py-1 text-caption text-tertiary leading-relaxed">
                  在其他笔记中输入{' '}
                  <code className="px-1 py-0.5 rounded-sm bg-subtle border border-separator/70 text-secondary font-mono">
                    [[{noteTitle || '无标题笔记'}]]
                  </code>{' '}
                  即可建立双链关联
                </div>
              ) : (
                backlinks.map((bl) => (
                  <button
                    key={bl.id}
                    type="button"
                    onClick={() => onSelectNote(bl.id)}
                    className="w-full text-left px-2.5 py-2 rounded-lg mv-surface-card mv-card-interactive hover:border-accent/50"
                  >
                    <div className="text-caption font-medium text-primary truncate">{bl.title}</div>
                    <div className="text-caption text-secondary truncate mt-0.5">
                      {bl.summary || '点击跳转'}
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>}
      </aside>
    )
  }
)
OutlinePanel.displayName = 'OutlinePanel'
