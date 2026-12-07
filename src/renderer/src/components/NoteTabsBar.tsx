import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Pin, FileText, Link2, PanelLeft, Plus, Search, X } from 'lucide-react'
import { shortcut } from '../data/shortcuts'
import { usePref } from '../utils/prefs'
import { formatShortcut, IconButton, MenuItem, MenuSeparator, Popover, PortalMenu } from '../ui'

export interface OpenNoteTab {
  id: string
  title: string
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
  onCopyWikiLink?: (title: string) => void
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
    onCopyWikiLink,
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
    const [ctxMenu, setCtxMenu] = useState<{
      tab: OpenNoteTab
      index: number
      point: { x: number; y: number }
    } | null>(null)

    useEffect(() => {
      activeTabRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }, [activeNoteId, tabs, pinnedTabs])
    useEffect(() => {
      const strip = stripRef.current
      if (!strip) return
      const update = () => setOverflow(strip.scrollWidth > strip.clientWidth + 1)
      const observer = new ResizeObserver(update)
      observer.observe(strip)
      for (const child of Array.from(strip.children)) observer.observe(child)
      update()
      return () => observer.disconnect()
    }, [tabs, pinnedTabs])

    const backShortcut = formatShortcut(shortcut('back'), isMac)
    const forwardShortcut = formatShortcut(shortcut('forward'), isMac)
    const newNoteShortcut = formatShortcut(shortcut('newNote'), isMac)

    return (
      <div className={`mv-tabs titlebar-drag shrink-0 px-3 flex items-center gap-2 select-none overflow-hidden ${!listVisible && isMac ? 'mv-tabs-mac-collapsed' : ''}`}>
        {!listVisible && (
          <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
            <IconButton label="展开侧边栏" shortcut={shortcut('list')} onClick={onToggleList}><PanelLeft className="w-4 h-4" strokeWidth={1.75} /></IconButton>
            <IconButton label="打开全库搜索" shortcut={shortcut('search')} onClick={onOpenGlobalSearch}><Search className="w-4 h-4" strokeWidth={1.75} /></IconButton>
          </div>
        )}
        {/* Clean Borderless Back / Forward Navigation */}
        <div className="flex items-center gap-0.5 pr-1.5 border-r border-separator shrink-0 titlebar-no-drag">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={onGoBack}
            title={`后退到上一篇笔记 (${backShortcut})`}
            aria-label="后退到上一篇笔记"
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary disabled:opacity-30 disabled:pointer-events-none transition-colors active:scale-90"
          >
            <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={onGoForward}
            title={`前进到下一篇笔记 (${forwardShortcut})`}
            aria-label="前进到下一篇笔记"
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary disabled:opacity-30 disabled:pointer-events-none transition-colors active:scale-90"
          >
            <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        </div>

        {/* Architectural Lightweight Tab Strip */}
        <div
          ref={stripRef}
          role="tablist"
          aria-label="已打开的笔记标签"
          className="mv-tab-strip titlebar-no-drag mv-thin-scroll min-w-0 flex items-end gap-1 overflow-x-auto"
        >
          {tabs.map((t, idx) => {
            const active = t.id === activeNoteId
            const pinned = pinnedTabs.includes(t.id)
            return (
              <div
                key={t.id}
                ref={active ? activeTabRef : null}
                role="tab"
                tabIndex={0}
                aria-selected={active}
                onClick={() => onSelectTab(t.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
                  e.preventDefault()
                  onSelectTab(t.id)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setCtxMenu({ tab: t, index: idx, point: { x: e.clientX, y: e.clientY } })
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
                  const rect = event.currentTarget.getBoundingClientRect()
                  setDropTarget({ id: t.id, after: event.clientX >= rect.left + rect.width / 2 })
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
                title={`${t.title || '无标题笔记'}（右键查看更多标签操作）`}
                className="mv-note-tab mv-tab-in group relative h-7 pl-2.5 pr-2 flex items-center gap-1.5 max-w-[200px] shrink-0 cursor-pointer transition-colors duration-150"
              >
                <FileText
                  className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                    active ? 'text-accent' : 'text-tertiary group-hover:text-secondary'
                  }`}
                  strokeWidth={1.8}
                />
                {!pinned && <span className="text-footnote truncate [font-weight:inherit]">{t.title || '无标题笔记'}</span>}
                {!pinned && <button
                  type="button"
                  aria-label={`关闭标签 ${t.title}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onCloseTab(t.id)
                  }}
                  className={`w-4 h-4 rounded-[4px] flex items-center justify-center shrink-0 transition-all duration-150 ${
                    active
                      ? 'opacity-65 hover:opacity-100 hover:bg-subtle text-secondary hover:text-primary'
                      : 'opacity-0 group-hover:opacity-75 focus-visible:opacity-100 hover:opacity-100 hover:bg-subtle-hover text-secondary hover:text-primary'
                  }`}
                >
                  {active && dirty && <span className="mv-tab-dirty h-1.5 w-1.5 rounded-full bg-accent"/>}
                  <X className={`w-2.5 h-2.5 ${active && dirty ? 'mv-tab-dirty-close' : ''}`} strokeWidth={2.2} />
                </button>}
                {pinned && active && dirty && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent"/>}
              </div>
            )
          })}
        </div>

        {overflow && <IconButton label="所有标签页" className="titlebar-no-drag" onClick={(event) => {
          setOverflowQuery('')
          setOverflowAnchor(overflowAnchor ? null : event.currentTarget)
        }}><ChevronDown size={15}/></IconButton>}
        <Popover label="所有标签页" open={!!overflowAnchor} anchorEl={overflowAnchor} onClose={() => setOverflowAnchor(null)} widthClass="w-60">
          <div className="p-1">
            <input className="mv-pref-input mb-2 w-full" aria-label="搜索已打开标签页" placeholder="搜索标签页" value={overflowQuery} onChange={(event) => setOverflowQuery(event.target.value)} />
            {tabs.filter((tab) => tab.title.toLowerCase().includes(overflowQuery.trim().toLowerCase())).map((tab) =>
              <MenuItem key={tab.id} label={tab.title || '无标题笔记'} icon={pinnedTabs.includes(tab.id) ? <Pin size={14}/> : <FileText size={14}/>} checked={activeNoteId === tab.id} onSelect={() => { setOverflowAnchor(null); onSelectTab(tab.id) }} />)}
          </div>
        </Popover>

        {onCreateNote && (
          <button
            type="button"
            onClick={() => onCreateNote()}
            title={`新建笔记 (${newNoteShortcut})`}
            aria-label="新建笔记"
            className="mv-keyboard-focus titlebar-no-drag w-6 h-6 rounded-md flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary shrink-0 transition-colors active:scale-90"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        )}

        <div className="titlebar-no-drag min-w-6 flex-1 self-stretch" onDoubleClick={onCreateNote} aria-hidden="true" />
        {/* Tab Right-Click Context Menu */}
        <PortalMenu
          open={Boolean(ctxMenu)}
          point={ctxMenu?.point || null}
          widthClass="w-44"
          onClose={() => setCtxMenu(null)}
        >
          {ctxMenu && (
            <>
              <MenuItem label={pinnedTabs.includes(ctxMenu.tab.id) ? '取消固定标签页' : '固定标签页'} icon={<Pin size={14}/>} onSelect={() => onTogglePinned(ctxMenu.tab.id)}/>
              <MenuSeparator/>
              <MenuItem
                icon={<X className="w-3.5 h-3.5" strokeWidth={1.85} />}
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
              {onCopyWikiLink && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<Link2 className="w-3.5 h-3.5" strokeWidth={1.85} />}
                    label="复制双链 [[标题]]"
                    onSelect={() => onCopyWikiLink(ctxMenu.tab.title || '无标题笔记')}
                  />
                </>
              )}
            </>
          )}
        </PortalMenu>
      </div>
    )
  }
)
NoteTabsBar.displayName = 'NoteTabsBar'
