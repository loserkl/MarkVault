import { TabCloseButton } from '../ui'
import type { NoteSummary } from '@shared/types'
import { NoteMenuItems, type NoteMenuContext } from './NoteMenu'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ClipboardCopy, Pin, FileText, Lock, PanelLeftOpen, Plus, Search, X } from 'lucide-react'
import { shortcut } from '../data/shortcuts'
import { usePref } from '../utils/prefs'
import { computeTabScrollLeft } from '../utils/scrollItemIntoView'
import { IconButton, MenuItem, MenuSeparator, Popover, PortalMenu, SearchField } from '../ui'

export interface OpenNoteTab {
  id: string
  title: string
  isLocked?: boolean
}

interface NoteTabsBarProps {
  tabs: OpenNoteTab[]
  activeNoteId: string | null
  dirty?: boolean
  onReorder: (source: string, target: string, after: boolean) => void
  onTogglePinned: (id: string) => void
  isMac?: boolean
  listVisible?: boolean
  onToggleList?: () => void
  onOpenGlobalSearch?: () => void
  canGoBack: boolean
  canGoForward: boolean
  onSelectTab: (noteId: string) => void
  onCloseTab: (noteId: string) => void
  onCloseOtherTabs?: (noteId: string) => void
  onCloseRightTabs?: (noteId: string) => void
  onCloseAllTabs?: () => void
  onCreateNote?: () => void
  rightSlot?: React.ReactNode
  getNoteMenu?: (id: string, anchor?: HTMLElement) => { note: NoteSummary; context: NoteMenuContext } | null
  onCopyNoteFile: (id: string) => Promise<void>
  onGoBack: () => void
  onGoForward: () => void
}

/**
 * Ultra-lightweight tab strip & Back/Forward history navigation.
 * Never duplicates editor instances — tabs hold only { id, title } metadata
 * and reuse the single active editor (0 MB extra DOM / ProseMirror RAM).
 */
export const NoteTabsBar: React.FC<NoteTabsBarProps> = React.memo(
  ({
    tabs,
    activeNoteId,
    dirty = false,
    onReorder,
    onTogglePinned,
    isMac = true,
    listVisible = true,
    onToggleList,
    onOpenGlobalSearch,
    canGoBack,
    canGoForward,
    onSelectTab,
    onCloseTab,
    onCloseOtherTabs,
    onCloseRightTabs,
    onCloseAllTabs,
    onCreateNote,
    rightSlot,
    getNoteMenu,
    onCopyNoteFile,
    onGoBack,
    onGoForward
  }) => {
    const [pinnedTabs] = usePref('pinnedTabs')
    const stripRef = useRef<HTMLDivElement>(null)
    const [overflow, setOverflow] = useState(false)
    const [overflowAnchor, setOverflowAnchor] = useState<HTMLButtonElement | null>(null)
    const [overflowQuery, setOverflowQuery] = useState('')
    const [dragged, setDragged] = useState<string | null>(null)
    const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)
    const dragIdRef = useRef<string | null>(null)
    const activeTabRef = useRef<HTMLDivElement | null>(null)
    const pendingRevealTabIdRef = useRef<string | null>(null)
    const lastScrolledTabIdRef = useRef<string | null>(null)
    const pendingFocusTabRef = useRef<{ closedId: string; targetId: string | null } | null>(null)
    const [ctxMenu, setCtxMenu] = useState<{
      tab: OpenNoteTab
      index: number
      anchor?: HTMLElement
      point: { x: number; y: number }
    } | null>(null)

    const closeTabWithKeyboardFocus = (tabId: string, idx: number) => {
      const nextTargetId = tabs[idx + 1]?.id ?? tabs[idx - 1]?.id ?? null
      pendingFocusTabRef.current = { closedId: tabId, targetId: nextTargetId }
      onCloseTab(tabId)
    }

    useEffect(() => {
      const pending = pendingFocusTabRef.current
      if (!pending) return
      // Wait until the closed tab is actually removed from the tab strip
      if (tabs.some((tab) => tab.id === pending.closedId)) return
      pendingFocusTabRef.current = null
      const strip = stripRef.current
      if (!strip || tabs.length === 0) return
      const targetEl =
        (pending.targetId
          ? strip.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${CSS.escape(pending.targetId)}"]`)
          : null) ??
        activeTabRef.current ??
        strip.querySelector<HTMLElement>('[role="tab"]')
      targetEl?.focus()
    }, [tabs, activeNoteId])

    const activeTabIndex = activeNoteId ? tabs.findIndex((tab) => tab.id === activeNoteId) : -1
    const activeTabTitle = activeTabIndex >= 0 ? tabs[activeTabIndex].title : ''

    const scrollActiveTabIntoView = useCallback((): boolean => {
      const strip = stripRef.current
      const tabEl = activeTabRef.current
      if (!strip || !tabEl || strip.clientWidth === 0) {
        return false
      }
      const stripRect = strip.getBoundingClientRect()
      const tabRect = tabEl.getBoundingClientRect()
      const nextScrollLeft = computeTabScrollLeft({
        scrollLeft: strip.scrollLeft,
        scrollWidth: strip.scrollWidth,
        clientWidth: strip.clientWidth,
        stripLeft: stripRect.left,
        stripRight: stripRect.right,
        tabLeft: tabRect.left,
        tabRight: tabRect.right
      })
      if (nextScrollLeft !== null && Math.abs(nextScrollLeft - strip.scrollLeft) > 0.5) {
        strip.scrollLeft = nextScrollLeft
      }
      const leftFade = strip.scrollLeft > 2
      const rightFade = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2
      strip.dataset.fadeLeft = leftFade ? 'true' : 'false'
      strip.dataset.fadeRight = rightFade ? 'true' : 'false'
      return true
    }, [])

    const scrollActiveTabRef = useRef(scrollActiveTabIntoView)
    scrollActiveTabRef.current = scrollActiveTabIntoView

    // Reveal newly created, opened, renamed, or overflow-clipped active tabs.
    // App.tsx appends a newly created note to `openTabs` in an effect after `activeNoteId`
    // changes, so this must also re-run once the new tab enters `tabs` (and after the
    // overflow chevron mounts and shrinks the strip width).
    useLayoutEffect(() => {
      if (!activeNoteId) {
        pendingRevealTabIdRef.current = null
        lastScrolledTabIdRef.current = null
        return
      }
      if (activeNoteId !== lastScrolledTabIdRef.current) {
        pendingRevealTabIdRef.current = activeNoteId
      }
      if (activeTabIndex < 0) return
      if (scrollActiveTabIntoView()) {
        lastScrolledTabIdRef.current = activeNoteId
      }
      const rafId = window.requestAnimationFrame(() => {
        if (scrollActiveTabIntoView()) {
          pendingRevealTabIdRef.current = null
        }
      })
      return () => {
        window.cancelAnimationFrame(rafId)
      }
    }, [activeNoteId, activeTabIndex, activeTabTitle, overflow, scrollActiveTabIntoView])

    useEffect(() => {
      const strip = stripRef.current
      if (!strip) {
        return
      }
      let scrollRaf: number | null = null
      let resizeRaf: number | null = null
      const updateFade = () => {
        const leftFade = strip.scrollLeft > 2
        const rightFade = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2
        strip.dataset.fadeLeft = leftFade ? 'true' : 'false'
        strip.dataset.fadeRight = rightFade ? 'true' : 'false'
      }
      const measureOverflow = () => {
        if (strip.clientWidth === 0) {
          return
        }
        const nextOverflow = strip.scrollWidth > strip.clientWidth + 1
        setOverflow((prev) => (prev === nextOverflow ? prev : nextOverflow))
        if (pendingRevealTabIdRef.current && scrollActiveTabRef.current()) {
          lastScrolledTabIdRef.current = pendingRevealTabIdRef.current
          pendingRevealTabIdRef.current = null
        }
        updateFade()
      }
      const scheduleMeasure = () => {
        if (resizeRaf !== null) {
          return
        }
        resizeRaf = window.requestAnimationFrame(() => {
          resizeRaf = null
          measureOverflow()
        })
      }
      const onScroll = () => {
        if (scrollRaf !== null) {
          return
        }
        scrollRaf = window.requestAnimationFrame(() => {
          scrollRaf = null
          updateFade()
        })
      }
      const onWheel = (e: WheelEvent) => {
        if (strip.scrollWidth <= strip.clientWidth) {
          return
        }
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault()
          strip.scrollLeft += e.deltaY
        }
      }
      const observer = new ResizeObserver(scheduleMeasure)
      observer.observe(strip)
      strip.addEventListener('scroll', onScroll, { passive: true })
      strip.addEventListener('wheel', onWheel, { passive: false })
      measureOverflow()
      return () => {
        if (scrollRaf !== null) {
          window.cancelAnimationFrame(scrollRaf)
        }
        if (resizeRaf !== null) {
          window.cancelAnimationFrame(resizeRaf)
        }
        observer.disconnect()
        strip.removeEventListener('scroll', onScroll)
        strip.removeEventListener('wheel', onWheel)
      }
    }, [])

    useEffect(() => {
      const strip = stripRef.current
      if (!strip) {
        return
      }
      const rafId = window.requestAnimationFrame(() => {
        if (strip.clientWidth === 0) {
          return
        }
        const nextOverflow = strip.scrollWidth > strip.clientWidth + 1
        setOverflow((prev) => (prev === nextOverflow ? prev : nextOverflow))
        const leftFade = strip.scrollLeft > 2
        const rightFade = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2
        strip.dataset.fadeLeft = leftFade ? 'true' : 'false'
        strip.dataset.fadeRight = rightFade ? 'true' : 'false'
      })
      return () => {
        window.cancelAnimationFrame(rafId)
      }
    }, [tabs, pinnedTabs])

    const noteMenu = ctxMenu ? getNoteMenu?.(ctxMenu.tab.id, ctxMenu.anchor) : null

    return (
      <div className={`mv-tabs titlebar-drag shrink-0 px-3 flex items-center gap-1.5 select-none overflow-hidden ${!listVisible && isMac ? 'mv-tabs-mac-collapsed' : ''}`}>
        {!listVisible && (
          <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
            <IconButton size="xs" label="展开侧边栏" shortcut={shortcut('list')} onClick={onToggleList}><PanelLeftOpen className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
            <IconButton size="xs" label="打开全库搜索" shortcut={shortcut('search')} onClick={onOpenGlobalSearch}><Search className="w-3.5 h-3.5" strokeWidth={1.75} /></IconButton>
          </div>
        )}
        {/* Clean Borderless Back / Forward Navigation */}
        <div className="flex items-center gap-0.5 pr-1.5 border-r border-separator shrink-0 titlebar-no-drag">
          <IconButton size="xs"
            type="button"
            disabled={!canGoBack}
            onClick={onGoBack}

            label="后退到上一篇笔记" shortcut={shortcut('back')}
          >
            <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton size="xs"
            type="button"
            disabled={!canGoForward}
            onClick={onGoForward}

            label="前进到下一篇笔记" shortcut={shortcut('forward')}
          >
            <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        </div>

        {/* Architectural Lightweight Tab Strip */}
        <div
          ref={stripRef}
          role="tablist"
          aria-label="已打开的笔记标签"
          className="mv-tab-strip titlebar-no-drag min-w-0 flex items-center gap-1 overflow-x-auto"
        >
          {tabs.map((t, idx) => {
            const active = t.id === activeNoteId
            const pinned = pinnedTabs.includes(t.id)
            return (
              <div
                key={t.id}
                ref={active ? activeTabRef : null}
                role="tab"
                data-tab-id={t.id}
                tabIndex={active || (!activeNoteId && idx === 0) ? 0 : -1}
                aria-selected={active}
                onClick={() => onSelectTab(t.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectTab(t.id) }
                  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault()
                    const target = (idx + (e.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
                    onSelectTab(tabs[target].id)
                    stripRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus()
                  } else if (e.key === 'Home' || e.key === 'End') {
                    e.preventDefault()
                    const target = e.key === 'Home' ? 0 : tabs.length - 1
                    onSelectTab(tabs[target].id)
                    stripRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus()
                  } else if (e.key === 'Delete') {
                    e.preventDefault()
                    closeTabWithKeyboardFocus(t.id, idx)
                  } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
                    if (window.getSelection()?.toString()) return
                    e.preventDefault()
                    void onCopyNoteFile(t.id)
                  }
                  else if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
                    e.preventDefault(); const bounds = e.currentTarget.getBoundingClientRect()
                    setCtxMenu({ tab: t, index: idx, anchor: e.currentTarget, point: {x:bounds.left, y:bounds.bottom} })
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setCtxMenu({ tab: t, index: idx, anchor: e.currentTarget, point: { x: e.clientX, y: e.clientY } })
                }}
                draggable
                data-pinned={pinned}
                data-dragging={dragged === t.id}
                data-drop={dropTarget?.id === t.id ? dropTarget.after ? 'after' : 'before' : undefined}
                aria-label={t.title || '无标题笔记'}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault()
                    onCloseTab(t.id)
                  }
                }}
                onMouseDown={(event) => { if (event.button === 1) event.preventDefault() }}
                onDragStart={(event) => {
                  if ((event.target as Element).closest('button')) { event.preventDefault(); return }
                  dragIdRef.current = t.id
                  setDragged(t.id)
                  event.dataTransfer.setData('application/x-markvault-tab', t.id)
                  event.dataTransfer.effectAllowed = 'move'
                }}
                onDragOver={(event) => {
                  const source = dragIdRef.current
                  if (!source || source === t.id || pinnedTabs.includes(source) !== pinned) return
                  event.preventDefault()
                  event.stopPropagation()
                  event.dataTransfer.dropEffect = 'move'
                  const rect = event.currentTarget.getBoundingClientRect()
                  const after = event.clientX >= rect.left + rect.width / 2
                  setDropTarget((prev) => (prev && prev.id === t.id && prev.after === after ? prev : { id: t.id, after }))
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDropTarget((prev) => (prev?.id === t.id ? null : prev))
                  }
                }}
                onDrop={(event) => {
                  const source = dragIdRef.current
                  if (!source) return
                  event.preventDefault()
                  event.stopPropagation()
                  if (pinnedTabs.includes(source) === pinned) {
                    const rect = event.currentTarget.getBoundingClientRect()
                    onReorder(source, t.id, event.clientX >= rect.left + rect.width / 2)
                  }
                  dragIdRef.current = null
                  setDragged(null)
                  setDropTarget(null)
                }}
                onDragEnd={() => {
                  dragIdRef.current = null
                  setDragged(null)
                  setDropTarget(null)
                }}
                title={pinned ? `${t.title || '无标题笔记'}（拖动排序 · 右键更多操作）` : undefined}
                className="mv-note-tab group relative h-7 pl-2.5 pr-1 flex items-center gap-1 max-w-[200px] shrink-0 cursor-pointer"
              >
                {t.isLocked ? (
                  <Lock
                    className="w-3.5 h-3.5 shrink-0 text-accent"
                    strokeWidth={2}
                  />
                ) : (
                  <FileText
                    className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                      active ? 'text-accent' : 'text-tertiary group-hover:text-secondary'
                    }`}
                    strokeWidth={1.75}
                  />
                )}
                {!pinned && (
                  <span
                    title={`${t.title || '无标题笔记'}（拖动排序 · 右键更多操作）`}
                    className="text-footnote truncate [font-weight:inherit]"
                  >
                    {t.title || '无标题笔记'}
                  </span>
                )}
                {!pinned && (
                  <TabCloseButton
                    label={`关闭标签 ${t.title || '无标题笔记'}`}
                    active={active}
                    dirty={active && dirty}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (event.detail === 0) {
                        closeTabWithKeyboardFocus(t.id, idx)
                      } else {
                        onCloseTab(t.id)
                      }
                    }}
                  />
                )}
                {pinned && active && dirty && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent"/>}
              </div>
            )
          })}
        </div>

        {overflow && (
          <IconButton size="xs" label="所有标签页" className="titlebar-no-drag" onClick={(event) => {
            setOverflowQuery('')
            setOverflowAnchor(overflowAnchor ? null : event.currentTarget)
          }}>
            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        )}
        {onCreateNote && (
          <IconButton size="xs" label="新建笔记" shortcut={shortcut('newNote')} className="titlebar-no-drag" onClick={() => onCreateNote()}>
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        )}
        <Popover label="所有标签页" open={!!overflowAnchor} anchorEl={overflowAnchor} onClose={() => setOverflowAnchor(null)} widthClass="w-60">
          {(() => {
            const q = overflowQuery.trim().toLowerCase()
            const filteredTabs = q
              ? tabs.filter((tab) => (tab.title || '无标题笔记').toLowerCase().includes(q))
              : tabs
            return (
              <div className="p-1">
                <SearchField
                  controlSize="sm"
                  className="mb-2 w-full"
                  aria-label="搜索已打开标签页"
                  placeholder="搜索标签页"
                  value={overflowQuery}
                  onValueChange={setOverflowQuery}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    if (event.key === 'Enter' && filteredTabs.length > 0) {
                      event.preventDefault()
                      setOverflowAnchor(null)
                      onSelectTab(filteredTabs[0].id)
                    } else if (event.key === 'ArrowDown') {
                      event.preventDefault()
                      const first = event.currentTarget.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>(
                        'button[role="menuitem"]:not(:disabled)'
                      )
                      first?.focus()
                    }
                  }}
                />
                {filteredTabs.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-caption text-tertiary">没有匹配的标签页</div>
                ) : (
                  <div className="max-h-72 overflow-y-auto mv-thin-scroll">
                    {filteredTabs.map((tab) => (
                      <MenuItem
                        key={tab.id}
                        label={tab.title || '无标题笔记'}
                        icon={pinnedTabs.includes(tab.id) ? <Pin size={14} strokeWidth={1.75} /> : <FileText size={14} strokeWidth={1.75} />}
                        checked={activeNoteId === tab.id}
                        onSelect={() => {
                          setOverflowAnchor(null)
                          onSelectTab(tab.id)
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            )
          })()}
        </Popover>

        <div className="min-w-8 flex-1 self-stretch" aria-hidden="true" />
        {rightSlot && (
          <div className="titlebar-no-drag flex shrink-0 items-center gap-1.5">
            {rightSlot}
          </div>
        )}
        {/* Tab Right-Click Context Menu */}
        <PortalMenu
          open={Boolean(ctxMenu)}
          point={ctxMenu?.point || null}
          widthClass="w-44"
          onClose={() => setCtxMenu(null)}
        >
          {ctxMenu && (
            <>
              <MenuItem label={pinnedTabs.includes(ctxMenu.tab.id) ? '取消固定标签页' : '固定标签页'} icon={<Pin size={14} strokeWidth={1.75} />} onSelect={() => onTogglePinned(ctxMenu.tab.id)}/>
              <MenuSeparator/>
              <MenuItem
                icon={<X className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="关闭当前标签"
                shortcut={shortcut('tabClose')}
                onSelect={() => onCloseTab(ctxMenu.tab.id)}
              />
              {onCloseOtherTabs && (
                <MenuItem
                  label="关闭其他标签"
                  disabled={!tabs.some((tab) => tab.id !== ctxMenu.tab.id && !pinnedTabs.includes(tab.id))}
                  onSelect={() => onCloseOtherTabs(ctxMenu.tab.id)}
                />
              )}
              {onCloseRightTabs && (
                <MenuItem
                  label="关闭右侧标签"
                  disabled={ctxMenu.index >= tabs.length - 1}
                  onSelect={() => onCloseRightTabs(ctxMenu.tab.id)}
                />
              )}
              {onCloseAllTabs && (
                <MenuItem
                  label="关闭全部标签"
                  onSelect={() => onCloseAllTabs()}
                />
              )}
              <MenuSeparator />
              {noteMenu ? <NoteMenuItems {...noteMenu} /> : (
                <MenuItem label="复制 MD 文件" icon={<ClipboardCopy size={14} strokeWidth={1.75} />} onSelect={() => void onCopyNoteFile(ctxMenu.tab.id)} />
              )}
            </>
          )}
        </PortalMenu>
      </div>
    )
  }
)
NoteTabsBar.displayName = 'NoteTabsBar'
