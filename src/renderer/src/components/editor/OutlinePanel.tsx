import { Button, EmptyState, IconButton, MenuItem, PortalMenu, SearchField } from '../../ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Eraser,
  FileOutput,
  FileSymlink,
  ListOrdered,
  ListTree,
  MoreHorizontal,
  Search
} from 'lucide-react'
import { hasAnyNumberedHeading, type HeadingNumberingMode } from '@shared/headingNumbering'
import { readingMinutes as calculateReadingMinutes } from '../../utils/reading'
import {
  buildOutlineTree,
  getVisibleOutlineNodes,
  resolveVisibleActiveIndex
} from '../../utils/outline'
import {
  computeSectionMoveAvailability,
  type SectionMoveDirection
} from '../../utils/sectionMove'

import type { TocHeading } from '../../utils/markdownLight'

export type { TocHeading }

interface OutlinePanelProps {
  noteId?: string
  wordCount: number
  headings: TocHeading[]
  activeHeadingIndex?: number
  canMoveSections?: boolean
  embedded?: boolean
  onJumpHeading: (heading: TocHeading, index: number) => void
  onMoveSection?: (headingIndex: number, direction: SectionMoveDirection) => void
  onCopySectionContent?: (headingIndex: number, heading: TocHeading) => void
  onCopySectionLink?: (heading: TocHeading) => void
  onExtractSectionToNote?: (headingIndex: number, heading: TocHeading) => void
  onNumberHeadings?: (mode: HeadingNumberingMode) => void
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
    wordCount,
    headings,
    activeHeadingIndex = -1,
    canMoveSections = false,
    embedded = false,
    onJumpHeading,
    onMoveSection,
    onCopySectionContent,
    onCopySectionLink,
    onExtractSectionToNote,
    onNumberHeadings
  }) => {
    const [collapsedIndices, setCollapsedIndices] = useState<Set<number>>(() => new Set())
    const [filterQuery, setFilterQuery] = useState('')
    const [manualSearchOpen, setManualSearchOpen] = useState(false)
    const [numberMenuAnchor, setNumberMenuAnchor] = useState<HTMLElement | null>(null)
    const [actionMenu, setActionMenu] = useState<{
      index: number
      anchorEl?: HTMLElement | null
      point?: { x: number; y: number } | null
    } | null>(null)
    const listScrollRef = useRef<HTMLDivElement | null>(null)
    const activeItemRef = useRef<HTMLDivElement | null>(null)
    const searchInputRef = useRef<HTMLInputElement | null>(null)

    // Reset transient folds, filter & scroll position when switching notes
    useEffect(() => {
      setCollapsedIndices(new Set())
      setFilterQuery('')
      setManualSearchOpen(false)
      setNumberMenuAnchor(null)
      setActionMenu(null)
      if (listScrollRef.current) listScrollRef.current.scrollTop = 0
    }, [noteId])

    const treeNodes = useMemo(() => buildOutlineTree(headings), [headings])
    const moveAvailability = useMemo(
      () => computeSectionMoveAvailability(treeNodes),
      [treeNodes]
    )
    const sectionActionsEnabled = Boolean(canMoveSections && onMoveSection)
    const headingNumberingEnabled = Boolean(canMoveSections && onNumberHeadings && headings.length > 0)
    const hasNumberedHeadings = useMemo(() => hasAnyNumberedHeading(headings), [headings])
    const hasHeadingMenu = Boolean(sectionActionsEnabled || onCopySectionContent || onCopySectionLink)

    useEffect(() => {
      if (!sectionActionsEnabled) setActionMenu(null)
      if (!headingNumberingEnabled) setNumberMenuAnchor(null)
    }, [sectionActionsEnabled, headingNumberingEnabled])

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
      <aside
        data-embedded={embedded ? 'true' : undefined}
        className={`mv-outline-panel w-full h-full flex flex-col bg-window select-none overflow-hidden ${embedded ? '' : 'border-l border-separator'}`}
      >
        {/* Minimal Borderless Outline Header */}
        <div className="shrink-0">
          {(!embedded || headings.length > 0) && (
            <div className="mv-outline-header flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                {!embedded ? (
                  <span className="text-body font-semibold text-primary truncate">
                    大纲
                  </span>
                ) : (
                  <span className="text-caption font-medium text-tertiary truncate">
                    章节目录
                  </span>
                )}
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
                  <IconButton
                    size="xs"
                    type="button"
                    active={manualSearchOpen || isFiltering}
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
                    label="筛选大纲标题"
                  >
                    <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}

                {headingNumberingEnabled && (
                  <IconButton
                    size="xs"
                    type="button"
                    active={Boolean(numberMenuAnchor)}
                    onClick={(e) => {
                      const el = e.currentTarget
                      setNumberMenuAnchor((prev) => (prev ? null : el))
                    }}
                    label="章节自动编号"
                  >
                    <ListOrdered className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                )}

                {hasFoldable && (
                  <IconButton
                    size="xs"
                    type="button"
                    onClick={handleToggleFoldAll}
                    label={allFolded ? '展开全部大纲' : '折叠全部大纲'}
                  >
                    {allFolded ? (
                      <ChevronsUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <ChevronsDownUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </IconButton>
                )}
              </div>
            </div>
          )}

          {/* On-Demand Compact Filter Capsule */}
          {showSearchBar && (
            <div className="pb-2 mv-slide-down">
              <SearchField
                ref={searchInputRef}
                controlSize="sm"
                aria-label="筛选大纲标题"
                value={filterQuery}
                onValueChange={setFilterQuery}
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
              />
            </div>
          )}

          {/* Hairline Reading Progress Indicator (GPU transform: scaleX, zero layout width thrash) */}
          {headings.length > 0 && (
            <div className="h-[1.5px] w-full bg-separator/50 overflow-hidden">
              <div
                className="h-full w-full origin-left bg-accent/80 transition-transform duration-[var(--mv-dur-fast)] ease-out"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
              />
            </div>
          )}
        </div>

        {/* Scrollable Hierarchical Outline Tree */}
        <div ref={listScrollRef} className="mv-outline-list flex-1 min-h-0 overflow-y-auto mv-thin-scroll">
          {headings.length === 0 ? (
            <EmptyState
              compact
              icon={<ListTree size={24} strokeWidth={1.75} />}
              title="暂无章节大纲"
              description="添加 ## 标题后将自动生成大纲"
            />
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
                    onContextMenu={
                      hasHeadingMenu
                        ? (e) => {
                            e.preventDefault()
                            setActionMenu({
                              index: node.index,
                              point: { x: e.clientX, y: e.clientY }
                            })
                          }
                        : undefined
                    }
                    className="mv-outline-row group relative flex items-start gap-1"
                  >
                    {/* Interactive 24×24 disclosure toggle OR aligned 24×24 spacer for zero zigzag */}
                    {node.hasChildren && !isFiltering ? (
                      <Button
                        variant="plain"
                        size="xs"
                        type="button"
                        data-outline-fold
                        aria-expanded={!isCollapsed}
                        aria-label={`${isCollapsed ? '展开' : '折叠'}「${node.displayText}」`}
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleNodeCollapse(node.index)
                        }}
                        className="w-6 h-6 px-0 rounded-sm shrink-0 flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle-hover transition-colors"
                      >
                        <ChevronRight
                          data-open={!isCollapsed}
                          className="w-3 h-3 mv-chevron"
                          strokeWidth={2}
                        />
                      </Button>
                    ) : hasFoldable && !isFiltering ? (
                      <span className="w-6 h-6 shrink-0" aria-hidden="true" />
                    ) : null}

                    {/* Main clickable heading label */}
                    <button
                      type="button"
                      data-composite-row
                      title={
                        hasHeadingMenu
                          ? `${node.heading.text}（右键章节操作）`
                          : node.heading.text
                      }
                      onClick={() => onJumpHeading(node.heading, node.index)}
                      className="mv-keyboard-focus rounded-sm flex-1 min-w-0 min-h-[26px] py-[3px] text-left flex items-center gap-1.5"
                    >
                      {node.taskState !== 'none' && (
                        <span
                          aria-hidden="true"
                          className={`w-3.5 h-3.5 rounded-sm border shrink-0 flex items-center justify-center ${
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
                        <span className="px-1 py-0 rounded-sm bg-subtle text-caption font-mono tabular-nums text-tertiary shrink-0">
                          +{node.descendantCount}
                        </span>
                      )}
                    </button>

                    {hasHeadingMenu && (
                      <div
                        data-custom-bg-solid="true"
                        className={`absolute right-1 top-1/2 -translate-y-1/2 rounded-md bg-window border border-separator/70 shadow-xs transition-opacity ${
                          actionMenu?.index === node.index
                            ? 'opacity-100 pointer-events-auto'
                            : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
                        }`}
                      >
                        <IconButton
                          size="xs"
                          type="button"
                          label={`「${node.displayText}」章节操作`}
                          active={actionMenu?.index === node.index}
                          onClick={(e) => {
                            e.stopPropagation()
                            const anchorEl = e.currentTarget
                            setActionMenu((prev) =>
                              prev?.index === node.index ? null : { index: node.index, anchorEl }
                            )
                          }}
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          <div className="mv-outline-stats tabular-nums">
            字数 {wordCount.toLocaleString()} · 约 {readingMinutes} 分钟阅读
          </div>
        </div>

        <PortalMenu
          open={Boolean(hasHeadingMenu && actionMenu && headings[actionMenu.index])}
          anchorEl={actionMenu?.anchorEl}
          point={actionMenu?.point}
          align="right"
          widthClass="w-44"
          onClose={() => setActionMenu(null)}
        >
          {actionMenu && headings[actionMenu.index] && (
            <>
              {onCopySectionContent && (
                <MenuItem
                  icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="复制本节全部内容"
                  onSelect={() => onCopySectionContent(actionMenu.index, headings[actionMenu.index])}
                />
              )}
              {onCopySectionLink && (
                <MenuItem
                  icon={<FileSymlink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="复制章节双链"
                  onSelect={() => onCopySectionLink(headings[actionMenu.index])}
                />
              )}
              {canMoveSections && onExtractSectionToNote && (
                <MenuItem
                  icon={<FileOutput className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="提取为新笔记"
                  onSelect={() => onExtractSectionToNote(actionMenu.index, headings[actionMenu.index])}
                />
              )}
              {sectionActionsEnabled && moveAvailability[actionMenu.index] && (
                <>
                  <MenuItem
                    icon={<ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    label="上移一节"
                    disabled={!moveAvailability[actionMenu.index].canMoveUp}
                    onSelect={() => onMoveSection?.(actionMenu.index, 'up')}
                  />
                  <MenuItem
                    icon={<ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    label="下移一节"
                    disabled={!moveAvailability[actionMenu.index].canMoveDown}
                    onSelect={() => onMoveSection?.(actionMenu.index, 'down')}
                  />
                </>
              )}
            </>
          )}
        </PortalMenu>

        <PortalMenu
          open={Boolean(headingNumberingEnabled && numberMenuAnchor)}
          anchorEl={numberMenuAnchor}
          align="right"
          widthClass="w-44"
          onClose={() => setNumberMenuAnchor(null)}
        >
          <MenuItem
            icon={<ListOrdered className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="自动编号（1. / 1.1）"
            onSelect={() => {
              setNumberMenuAnchor(null)
              onNumberHeadings?.('apply')
            }}
          />
          <MenuItem
            icon={<Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />}
            label="清除标题编号"
            disabled={!hasNumberedHeadings}
            onSelect={() => {
              setNumberMenuAnchor(null)
              onNumberHeadings?.('strip')
            }}
          />
        </PortalMenu>
      </aside>
    )
  }
)
OutlinePanel.displayName = 'OutlinePanel'
