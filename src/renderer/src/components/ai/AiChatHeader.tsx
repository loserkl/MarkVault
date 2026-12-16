import React, { useEffect, useRef, useState } from 'react'
import { History, Maximize2, Minimize2, PanelLeft, Plus, Sparkles } from 'lucide-react'
import { IconButton } from '../../ui'

interface AiChatHeaderProps {
  mode: 'dock' | 'studio'
  title: string
  streaming: boolean
  canRename: boolean
  historyOpen: boolean
  studioSidebarOpen?: boolean
  onRenameTitle: (nextTitle: string) => void
  onToggleHistory: (anchor: HTMLElement) => void
  onToggleStudioSidebar?: () => void
  onNewChat: () => void
  onToggleExpand: () => void
}

export const AiChatHeader: React.FC<AiChatHeaderProps> = React.memo(
  ({
    mode,
    title,
    streaming,
    canRename,
    historyOpen,
    studioSidebarOpen = false,
    onRenameTitle,
    onToggleHistory,
    onToggleStudioSidebar,
    onNewChat,
    onToggleExpand
  }) => {
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState('')
    const inputRef = useRef<HTMLInputElement | null>(null)

    useEffect(() => {
      if (editing) {
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }, [editing])

    const startRename = () => {
      if (!canRename) return
      setDraft(title)
      setEditing(true)
    }

    const commitRename = () => {
      setEditing(false)
      const trimmed = draft.trim()
      if (trimmed && trimmed !== title) {
        onRenameTitle(trimmed)
      }
    }

    const displayTitle = title.trim() || 'AI 助手'

    return (
      <header className="mv-ai-header shrink-0 flex items-center justify-between gap-2 px-3.5 select-none z-sticky">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {mode === 'studio' && onToggleStudioSidebar && (
            <IconButton
              size="xs"
              label={studioSidebarOpen ? '隐藏历史侧栏' : '显示历史侧栏'}
              active={studioSidebarOpen}
              onClick={onToggleStudioSidebar}
            >
              <PanelLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}

          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
              streaming
                ? 'bg-accent-soft text-accent'
                : 'bg-subtle/80 text-secondary'
            }`}
          >
            {streaming ? (
              <span className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot" />
            ) : (
              <Sparkles className="w-3 h-3" strokeWidth={1.75} />
            )}
          </span>

          {editing ? (
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitRename()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setEditing(false)
                }
              }}
              aria-label="重命名当前对话"
              className="min-w-0 flex-1 h-7 px-2 rounded-md bg-window border border-accent text-footnote font-medium text-primary focus:outline-none select-text"
            />
          ) : (
            <button
              type="button"
              data-composite-row
              disabled={!canRename}
              onClick={startRename}
              title={canRename ? `${displayTitle}（点击重命名）` : displayTitle}
              className={`min-w-0 truncate text-left text-footnote font-semibold tracking-[-0.01em] text-primary transition-colors ${
                canRename ? 'hover:text-accent cursor-text' : 'cursor-default'
              }`}
            >
              {displayTitle}
            </button>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {mode === 'dock' && (
            <IconButton
              size="xs"
              label="历史对话"
              active={historyOpen}
              onClick={(e) => onToggleHistory(e.currentTarget)}
            >
              <History className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton size="xs" label="新建对话" onClick={onNewChat}>
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            label={mode === 'dock' ? '展开宽屏工作室' : '收起到侧栏'}
            onClick={onToggleExpand}
          >
            {mode === 'dock' ? (
              <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
          </IconButton>
        </div>
      </header>
    )
  }
)
AiChatHeader.displayName = 'AiChatHeader'
