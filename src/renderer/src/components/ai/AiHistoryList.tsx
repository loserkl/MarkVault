import React, { useState } from 'react'
import {
  Check,
  Copy,
  FileDown,
  FilePlus2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X
} from 'lucide-react'
import type { AiConversationSummary } from '@shared/types'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { formatCompactRelativeTime, formatRelativeTime } from '../../utils/format'
import {
  Button,
  EmptyState,
  IconButton,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  SearchField,
  SegmentedControl
} from '../../ui'

export interface AiLiveThreadInfo {
  id: string | null
  title: string
  streaming: boolean
  messageCount: number
  model?: string
}

interface AiHistoryListProps {
  conversations: AiConversationSummary[]
  activeConversationId: string | null
  liveThread?: AiLiveThreadInfo | null
  currentNoteId: string | null
  scope: 'note' | 'all'
  search: string
  compact?: boolean
  onScopeChange: (scope: 'note' | 'all') => void
  onSearchChange: (value: string) => void
  onSelect: (id: string) => void
  onReturnLive?: () => void
  onNewChat: () => void
  onTogglePin: (id: string, pinned: boolean) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
  onExport?: (id: string) => void
  onSaveAsNote?: (id: string) => void
  onClearAll?: () => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

export const AiHistoryList: React.FC<AiHistoryListProps> = React.memo(
  ({
    conversations,
    activeConversationId,
    liveThread,
    currentNoteId,
    scope,
    search,
    compact = false,
    onScopeChange,
    onSearchChange,
    onSelect,
    onReturnLive,
    onNewChat,
    onTogglePin,
    onRename,
    onDelete,
    onExport,
    onSaveAsNote,
    onClearAll,
    onToast
  }) => {
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editTitle, setEditTitle] = useState('')
    const [ctxMenu, setCtxMenu] = useState<{
      item: AiConversationSummary
      point: { x: number; y: number }
    } | null>(null)

    const startRename = (item: AiConversationSummary) => {
      setEditingId(item.id)
      setEditTitle(item.title)
    }

    const commitRename = () => {
      if (!editingId) return
      const trimmed = editTitle.trim()
      if (trimmed) onRename(editingId, trimmed)
      setEditingId(null)
      setEditTitle('')
    }

    const pinnedConversations = conversations.filter((c) => c.pinned)
    const regularConversations = conversations.filter((c) => !c.pinned)
    const showLiveSection = Boolean(
      liveThread && (liveThread.streaming || liveThread.messageCount > 0)
    )

    const renderConversationRow = (item: AiConversationSummary) => {
      const isActive = item.id === activeConversationId
      const isLiveStreaming = Boolean(liveThread?.streaming && isActive)
      const isEditing = editingId === item.id
      const tooltipDetail = `${item.title}${scope === 'all' && item.noteTitle ? ` · 《${item.noteTitle}》` : ''} · ${item.messageCount} 条 · ${formatRelativeTime(item.updatedAt)}`
      return (
        <div
          key={item.id}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setCtxMenu({ item, point: { x: e.clientX, y: e.clientY } })
          }}
          className={`group rounded-lg border transition-[color,background-color,border-color,box-shadow] ${
            isActive
              ? 'bg-elevated border-separator/80 shadow-xs'
              : 'border-transparent bg-transparent hover:bg-subtle/70'
          }`}
        >
          {isEditing ? (
            <form
              className="p-1.5 flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                commitRename()
              }}
            >
              <input
                autoFocus
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setEditingId(null)
                  }
                }}
                aria-label="重命名对话"
                className="min-w-0 flex-1 h-7 px-2 rounded-md bg-window border border-accent text-caption text-primary focus:outline-none select-text"
              />
              <IconButton size="xs" type="submit" label="保存标题">
                <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
              </IconButton>
              <IconButton
                size="xs"
                type="button"
                label="取消重命名"
                onClick={() => setEditingId(null)}
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </form>
          ) : (
            <div className="h-8 px-2 flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                data-composite-row
                onClick={() => onSelect(item.id)}
                title={tooltipDetail}
                className="min-w-0 flex-1 flex items-center gap-1.5 text-left focus:outline-none"
              >
                {isLiveStreaming && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                  />
                )}
                <span
                  className={`min-w-0 flex-1 truncate text-caption ${
                    isActive ? 'font-medium text-primary' : 'text-secondary group-hover:text-primary'
                  }`}
                >
                  {item.title}
                </span>
                <span className="shrink-0 text-micro text-tertiary tabular-nums group-hover:hidden group-focus-within:hidden">
                  {isLiveStreaming ? '回复中' : formatCompactRelativeTime(item.updatedAt)}
                </span>
              </button>

              <div className="hidden group-hover:flex group-focus-within:flex items-center shrink-0">
                <IconButton
                  size="xs"
                  label="对话操作"
                  onClick={(e) => {
                    e.stopPropagation()
                    const rect = e.currentTarget.getBoundingClientRect()
                    setCtxMenu({ item, point: { x: rect.right, y: rect.bottom + 4 } })
                  }}
                >
                  <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            </div>
          )}
        </div>
      )
    }

    return (
      <div className="flex flex-col h-full min-h-0 select-none">
        <div
          className={`${compact ? 'px-3 py-2.5' : 'px-3 py-3'} border-b border-hairline space-y-2 shrink-0`}
        >
          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <SearchField
                value={search}
                onValueChange={onSearchChange}
                placeholder="搜索对话…"
                aria-label="搜索历史对话"
                className="h-7 text-caption"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onNewChat}
              icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              新对话
            </Button>
          </div>
          {currentNoteId && (
            <SegmentedControl<'note' | 'all'>
              size="sm"
              fullWidth
              label="历史对话筛选"
              value={scope}
              onChange={onScopeChange}
              options={[
                { value: 'note', label: '当前笔记' },
                { value: 'all', label: '全部会话' }
              ]}
            />
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-1.5 py-2 space-y-2">
          {showLiveSection && liveThread && (
            <div className="space-y-0.5">
              <div className="px-2 text-micro font-medium text-tertiary">正在对话</div>
              <button
                type="button"
                data-composite-row
                onClick={() => onReturnLive?.()}
                className="w-full h-8 px-2 rounded-lg bg-elevated border border-separator/80 shadow-xs flex items-center justify-between gap-1.5 text-left transition-colors"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      liveThread.streaming ? 'bg-accent mv-pulse-dot' : 'bg-ink'
                    }`}
                  />
                  <span className="text-caption font-medium text-primary truncate">
                    {liveThread.title || '新对话'}
                  </span>
                </span>
                <span
                  className={`text-micro font-medium shrink-0 ${
                    liveThread.streaming ? 'text-accent' : 'text-tertiary'
                  }`}
                >
                  {liveThread.streaming ? '生成中' : '当前'}
                </span>
              </button>
            </div>
          )}

          {conversations.length === 0 ? (
            !showLiveSection && (
              <EmptyState
                compact
                icon={<MessageSquare className="w-6 h-6" strokeWidth={1.75} />}
                title={search.trim() ? '未找到匹配对话' : '暂无历史对话'}
                description={
                  scope === 'note' && currentNoteId
                    ? '该笔记下还没有保存的对话，提问后将自动留存（加锁笔记默认无痕不保存）'
                    : '发送提问后会自动保存于本机，不同步到云端仓库'
                }
              />
            )
          ) : (
            <>
              {pinnedConversations.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 pt-0.5 pb-0.5 text-micro font-medium text-tertiary">置顶</div>
                  {pinnedConversations.map(renderConversationRow)}
                </div>
              )}
              {regularConversations.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 pt-0.5 pb-0.5 text-micro font-medium text-tertiary">
                    {pinnedConversations.length > 0 ? '最近对话' : '全部对话'}
                  </div>
                  {regularConversations.map(renderConversationRow)}
                </div>
              )}
            </>
          )}
        </div>

        <PortalMenu
          open={Boolean(ctxMenu)}
          point={ctxMenu?.point}
          dialogLabel="历史对话操作菜单"
          onClose={() => setCtxMenu(null)}
        >
          {ctxMenu && (
            <>
              <MenuItem
                icon={<MessageSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="切换到此对话"
                onSelect={() => onSelect(ctxMenu.item.id)}
              />
              <MenuItem
                icon={
                  ctxMenu.item.pinned ? (
                    <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )
                }
                label={ctxMenu.item.pinned ? '取消置顶' : '置顶对话'}
                onSelect={() => onTogglePin(ctxMenu.item.id, !ctxMenu.item.pinned)}
              />
              <MenuItem
                icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="重命名对话"
                onSelect={() => startRename(ctxMenu.item)}
              />
              <MenuItem
                icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="复制标题"
                onSelect={() => {
                  void copyTextToClipboard(ctxMenu.item.title).then((ok) => {
                    if (ok) onToast?.('已复制对话标题', 'success')
                  })
                }}
              />
              {onExport && (
                <MenuItem
                  icon={<FileDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="导出 Markdown (.md)"
                  onSelect={() => onExport(ctxMenu.item.id)}
                />
              )}
              {onSaveAsNote && (
                <MenuItem
                  icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="另存为新笔记"
                  onSelect={() => onSaveAsNote(ctxMenu.item.id)}
                />
              )}
              <MenuSeparator />
              <MenuItem
                danger
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="删除此对话"
                onSelect={() => onDelete(ctxMenu.item.id)}
              />
              {onClearAll && conversations.length > 1 && (
                <MenuItem
                  danger
                  icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="清空当前列表对话"
                  onSelect={onClearAll}
                />
              )}
            </>
          )}
        </PortalMenu>
      </div>
    )
  }
)
AiHistoryList.displayName = 'AiHistoryList'
