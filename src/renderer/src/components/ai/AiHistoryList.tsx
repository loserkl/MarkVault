import React, { useState } from 'react'
import { Check, MessageSquare, Pencil, Pin, PinOff, Plus, Trash2, X } from 'lucide-react'
import type { AiConversationSummary } from '@shared/types'
import { formatRelativeTime } from '../../utils/format'
import { Button, EmptyState, IconButton, SearchField, SegmentedControl } from '../../ui'

interface AiHistoryListProps {
  conversations: AiConversationSummary[]
  activeConversationId: string | null
  currentNoteId: string | null
  scope: 'note' | 'all'
  search: string
  compact?: boolean
  onScopeChange: (scope: 'note' | 'all') => void
  onSearchChange: (value: string) => void
  onSelect: (id: string) => void
  onNewChat: () => void
  onTogglePin: (id: string, pinned: boolean) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
}

export const AiHistoryList: React.FC<AiHistoryListProps> = React.memo(
  ({
    conversations,
    activeConversationId,
    currentNoteId,
    scope,
    search,
    compact = false,
    onScopeChange,
    onSearchChange,
    onSelect,
    onNewChat,
    onTogglePin,
    onRename,
    onDelete
  }) => {
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editTitle, setEditTitle] = useState('')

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

    return (
      <div className="flex flex-col h-full min-h-0 select-none">
        <div className={`${compact ? 'px-3 py-2.5' : 'px-3 py-3'} border-b border-separator/70 space-y-2 shrink-0`}>
          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <SearchField
                value={search}
                onValueChange={onSearchChange}
                placeholder="搜索历史对话…"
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

        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2 space-y-1">
          {conversations.length === 0 ? (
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
          ) : (
            conversations.map((item) => {
              const isActive = item.id === activeConversationId
              const isEditing = editingId === item.id
              return (
                <div
                  key={item.id}
                  className={`group rounded-lg border transition-[color,background-color,border-color] ${
                    isActive
                      ? 'bg-accent-soft/70 border-accent/40'
                      : 'bg-transparent border-transparent hover:bg-subtle'
                  }`}
                >
                  {isEditing ? (
                    <form
                      className="p-2 flex items-center gap-1"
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
                    <div className="flex items-start gap-1 px-2.5 py-2">
                      <button
                        type="button"
                        data-composite-row
                        onClick={() => onSelect(item.id)}
                        className="min-w-0 flex-1 text-left space-y-0.5 focus:outline-none"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {item.pinned && (
                            <Pin className="w-3 h-3 text-accent shrink-0" strokeWidth={2} />
                          )}
                          <span
                            className={`text-footnote truncate ${
                              isActive ? 'font-semibold text-primary' : 'font-medium text-primary/90'
                            }`}
                          >
                            {item.title}
                          </span>
                        </div>
                        {item.preview && (
                          <div className="text-caption text-tertiary truncate">
                            {item.preview}
                          </div>
                        )}
                        <div className="flex items-center gap-1.5 text-caption text-tertiary tabular-nums">
                          {scope === 'all' && item.noteTitle && (
                            <>
                              <span className="truncate max-w-[120px] text-secondary">
                                《{item.noteTitle}》
                              </span>
                              <span>·</span>
                            </>
                          )}
                          <span>{item.messageCount} 条</span>
                          <span>·</span>
                          <span>{formatRelativeTime(item.updatedAt)}</span>
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-[opacity]">
                        <IconButton
                          size="xs"
                          label={item.pinned ? '取消置顶' : '置顶对话'}
                          onClick={() => onTogglePin(item.id, !item.pinned)}
                        >
                          {item.pinned ? (
                            <PinOff className="w-3 h-3 text-accent" strokeWidth={1.75} />
                          ) : (
                            <Pin className="w-3 h-3" strokeWidth={1.75} />
                          )}
                        </IconButton>
                        <IconButton
                          size="xs"
                          label="重命名对话"
                          onClick={() => startRename(item)}
                        >
                          <Pencil className="w-3 h-3" strokeWidth={1.75} />
                        </IconButton>
                        <IconButton
                          size="xs"
                          label="删除对话"
                          onClick={() => onDelete(item.id)}
                        >
                          <Trash2 className="w-3 h-3 text-danger" strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }
)
AiHistoryList.displayName = 'AiHistoryList'
