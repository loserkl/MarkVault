import React, { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, Link2, Plus, X } from 'lucide-react'
import { formatShortcut, MenuItem, MenuSeparator, PortalMenu } from '../ui'

export interface OpenNoteTab {
  id: string
  title: string
}

interface NoteTabsBarProps {
  tabs: OpenNoteTab[]
  activeNoteId: string | null
  isMac?: boolean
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
    isMac = true,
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
    const activeTabRef = useRef<HTMLDivElement | null>(null)
    const [ctxMenu, setCtxMenu] = useState<{
      tab: OpenNoteTab
      index: number
      point: { x: number; y: number }
    } | null>(null)

    useEffect(() => {
      activeTabRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }, [activeNoteId, tabs.length])

    if (tabs.length === 0 && !canGoBack && !canGoForward) return null

    const backShortcut = formatShortcut('Mod+[', isMac)
    const forwardShortcut = formatShortcut('Mod+]', isMac)
    const newNoteShortcut = formatShortcut('Mod+N', isMac)

    return (
      <div className="h-[34px] shrink-0 px-3 bg-transparent border-b border-separator/50 flex items-center gap-1.5 select-none overflow-hidden mv-slide-down">
        {/* Clean Borderless Back / Forward Navigation */}
        <div className="flex items-center gap-0.5 pr-1.5 border-r border-separator/60 shrink-0">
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
          role="tablist"
          aria-label="已打开的笔记标签"
          className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto mv-thin-scroll"
        >
          {tabs.map((t, idx) => {
            const active = t.id === activeNoteId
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
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    onCloseTab(t.id)
                  }
                }}
                title={`${t.title || '无标题笔记'}（右键查看更多标签操作）`}
                className={`mv-tab-in group relative h-6 pl-2 pr-1.5 rounded-[7px] flex items-center gap-1.5 max-w-[180px] shrink-0 cursor-pointer transition-all duration-150 ${
                  active
                    ? 'bg-subtle text-primary font-medium ring-1 ring-separator/80'
                    : 'text-secondary hover:bg-subtle/70 hover:text-primary'
                }`}
              >
                <FileText
                  className={`w-3 h-3 shrink-0 transition-colors ${
                    active ? 'text-accent' : 'text-tertiary group-hover:text-secondary'
                  }`}
                  strokeWidth={1.8}
                />
                <span className="text-caption truncate">{t.title || '无标题笔记'}</span>
                <button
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
                  <X className="w-2.5 h-2.5" strokeWidth={2.2} />
                </button>
              </div>
            )
          })}

          {onCreateNote && (
            <button
              type="button"
              onClick={onCreateNote}
              title={`新建笔记 (${newNoteShortcut})`}
              aria-label="新建笔记"
              className="w-6 h-6 rounded-md flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary shrink-0 transition-colors active:scale-90"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          )}
        </div>

        {/* Tab Right-Click Context Menu */}
        <PortalMenu
          open={Boolean(ctxMenu)}
          point={ctxMenu?.point || null}
          widthClass="w-44"
          onClose={() => setCtxMenu(null)}
        >
          {ctxMenu && (
            <>
              <MenuItem
                icon={<X className="w-3.5 h-3.5" strokeWidth={1.85} />}
                label="关闭当前标签"
                shortcut="Mod+W"
                onSelect={() => onCloseTab(ctxMenu.tab.id)}
              />
              {onCloseOtherTabs && (
                <MenuItem
                  label="关闭其他标签"
                  disabled={tabs.length <= 1}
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
