import React from 'react'
import { ChevronLeft, ChevronRight, FileText, X } from 'lucide-react'

export interface OpenNoteTab {
  id: string
  title: string
}

interface NoteTabsBarProps {
  tabs: OpenNoteTab[]
  activeNoteId: string | null
  canGoBack: boolean
  canGoForward: boolean
  onSelectTab: (noteId: string) => void
  onCloseTab: (noteId: string) => void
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
    canGoBack,
    canGoForward,
    onSelectTab,
    onCloseTab,
    onGoBack,
    onGoForward
  }) => {
    if (tabs.length < 2 && !canGoBack && !canGoForward) return null

    return (
      <div className="h-[34px] shrink-0 px-2.5 bg-list/80 border-b border-separator flex items-center gap-1.5 select-none overflow-hidden mv-slide-down">
        {/* Clean Borderless Back / Forward Navigation */}
        <div className="flex items-center gap-0.5 pr-1.5 border-r border-separator/80 shrink-0">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={onGoBack}
            title="后退到上一篇笔记 (⌘[)"
            aria-label="后退到上一篇笔记"
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary disabled:opacity-30 disabled:pointer-events-none transition-colors active:scale-90"
          >
            <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={onGoForward}
            title="前进到下一篇笔记 (⌘])"
            aria-label="前进到下一篇笔记"
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary disabled:opacity-30 disabled:pointer-events-none transition-colors active:scale-90"
          >
            <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        </div>

        {/* Architectural Lightweight Tab Strip */}
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto mv-thin-scroll">
          {tabs.map((t) => {
            const active = t.id === activeNoteId
            return (
              <div
                key={t.id}
                role="tab"
                aria-selected={active}
                onClick={() => onSelectTab(t.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    onCloseTab(t.id)
                  }
                }}
                title={t.title}
                className={`mv-tab-in group relative h-6 pl-2 pr-1.5 rounded-md flex items-center gap-1.5 max-w-[180px] shrink-0 cursor-pointer transition-colors duration-150 ${
                  active
                    ? 'bg-window text-primary font-medium border border-separator-strong/75 shadow-card'
                    : 'text-secondary hover:bg-subtle hover:text-primary border border-transparent'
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
                      : 'opacity-0 group-hover:opacity-75 hover:opacity-100 hover:bg-subtle-hover text-secondary hover:text-primary'
                  }`}
                >
                  <X className="w-2.5 h-2.5" strokeWidth={2.2} />
                </button>
              </div>
            )
          })}
        </div>
      </div>
    )
  }
)
NoteTabsBar.displayName = 'NoteTabsBar'
