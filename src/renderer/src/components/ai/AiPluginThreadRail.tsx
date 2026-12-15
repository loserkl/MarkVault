import React, { useMemo, useState } from 'react'
import {
  Check,
  Copy,
  FileDown,
  Files,
  FileText,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X
} from 'lucide-react'
import { filterPluginThreads } from '../../services/ai/aiPluginThreads'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { formatRelativeTime } from '../../utils/format'
import { Button, EmptyState, IconButton, MenuItem, MenuSeparator, PortalMenu, SearchField } from '../../ui'

export interface AiPluginThreadRailItem {
  id: string
  title: string
  preview?: string
  badge?: string
  turnCount: number
  updatedAt: number
  pinned?: boolean
}

export interface AiPluginThreadRailProps {
  title?: string
  items: AiPluginThreadRailItem[]
  activeId: string
  liveActive?: {
    title: string
    streaming: boolean
    turnCount: number
    badge?: string
  } | null
  disabledSwitch?: boolean
  emptyHint?: string
  newButtonLabel?: string
  onNew: () => void
  onSelect: (id: string) => void
  onTogglePin?: (id: string) => void
  onRename?: (id: string, title: string) => void
  onDelete?: (id: string) => void
  onCopyThread?: (id: string) => void
  onExportThread?: (id: string) => void
  onDuplicateThread?: (id: string) => void
  onClearAll?: () => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

export const AiPluginThreadRail: React.FC<AiPluginThreadRailProps> = React.memo(
  ({
    title = '对话列表',
    items,
    activeId,
    liveActive,
    disabledSwitch = false,
    emptyHint = '每次提问或生成后将自动保留对话记录，可随时切换继续追问',
    newButtonLabel = '新对话',
    onNew,
    onSelect,
    onTogglePin,
    onRename,
    onDelete,
    onCopyThread,
    onExportThread,
    onDuplicateThread,
    onClearAll,
    onToast
  }) => {
    const [search, setSearch] = useState('')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editTitle, setEditTitle] = useState('')
    const [ctxMenu, setCtxMenu] = useState<{
      item: AiPluginThreadRailItem
      point: { x: number; y: number }
    } | null>(null)

    const filteredItems = useMemo(
      () =>
        filterPluginThreads(
          items,
          search,
          (item) => `${item.preview ?? ''} ${item.badge ?? ''}`
        ),
      [items, search]
    )

    const pinnedItems = useMemo(() => filteredItems.filter((i) => i.pinned), [filteredItems])
    const regularItems = useMemo(() => filteredItems.filter((i) => !i.pinned), [filteredItems])

    const activeIsSaved = useMemo(() => items.some((i) => i.id === activeId), [items, activeId])
    const showLiveCard = Boolean(
      liveActive && (liveActive.streaming || (liveActive.turnCount > 0 && !activeIsSaved))
    )

    const startRename = (item: AiPluginThreadRailItem) => {
      setEditingId(item.id)
      setEditTitle(item.title)
    }

    const commitRename = () => {
      if (!editingId) return
      const trimmed = editTitle.trim()
      if (trimmed) onRename?.(editingId, trimmed)
      setEditingId(null)
      setEditTitle('')
    }

    const renderRow = (item: AiPluginThreadRailItem) => {
      const isActive = item.id === activeId
      const isLiveStreaming = Boolean(liveActive?.streaming && isActive)
      const isEditing = editingId === item.id
      const hasActions = Boolean(onTogglePin || onRename || onDelete)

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
              : 'border-transparent bg-transparent hover:bg-subtle/60'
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
                className="min-w-0 flex-1 h-6 px-2 rounded-md bg-window border border-accent text-caption text-primary focus:outline-none select-text"
              />
              <IconButton size="xs" type="submit" label="保存标题">
                <Check className="w-3 h-3 text-success" strokeWidth={2} />
              </IconButton>
              <IconButton
                size="xs"
                type="button"
                label="取消重命名"
                onClick={() => setEditingId(null)}
              >
                <X className="w-3 h-3" strokeWidth={1.75} />
              </IconButton>
            </form>
          ) : (
            <div className="flex items-start gap-1 px-2 py-1.5">
              <button
                type="button"
                data-composite-row
                disabled={disabledSwitch && !isActive}
                onClick={() => onSelect(item.id)}
                className="min-w-0 flex-1 text-left space-y-0.5 focus:outline-none disabled:opacity-60"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {isLiveStreaming ? (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                    />
                  ) : item.pinned ? (
                    <Pin className="w-3 h-3 text-accent shrink-0" strokeWidth={2} />
                  ) : isActive ? (
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-ink shrink-0"
                    />
                  ) : null}
                  <span
                    className={`text-caption truncate ${
                      isActive ? 'font-semibold text-primary' : 'font-medium text-primary/90'
                    }`}
                  >
                    {item.title}
                  </span>
                </div>
                {item.preview && (
                  <div className="text-micro text-tertiary truncate">{item.preview}</div>
                )}
                <div className="flex items-center gap-1 text-micro text-tertiary tabular-nums min-w-0">
                  {isLiveStreaming ? (
                    <span className="text-accent font-medium shrink-0">正在生成</span>
                  ) : item.badge ? (
                    <span className="truncate max-w-[82px] text-secondary">{item.badge}</span>
                  ) : null}
                  {(isLiveStreaming || item.badge) && <span aria-hidden="true">·</span>}
                  <span className="shrink-0">{item.turnCount} 条</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{formatRelativeTime(item.updatedAt)}</span>
                </div>
              </button>

              {hasActions && (
                <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  {onTogglePin && (
                    <IconButton
                      size="xs"
                      label={item.pinned ? '取消置顶' : '置顶对话'}
                      onClick={() => onTogglePin(item.id)}
                    >
                      {item.pinned ? (
                        <PinOff className="w-3 h-3 text-accent" strokeWidth={1.75} />
                      ) : (
                        <Pin className="w-3 h-3" strokeWidth={1.75} />
                      )}
                    </IconButton>
                  )}
                  {onRename && (
                    <IconButton size="xs" label="重命名对话" onClick={() => startRename(item)}>
                      <Pencil className="w-3 h-3" strokeWidth={1.75} />
                    </IconButton>
                  )}
                  {onDelete && (
                    <IconButton
                      size="xs"
                      label="删除对话"
                      disabled={disabledSwitch && isActive}
                      onClick={() => onDelete(item.id)}
                    >
                      <Trash2 className="w-3 h-3 text-danger" strokeWidth={1.75} />
                    </IconButton>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )
    }

    return (
      <aside
        aria-label={title}
        className="w-[228px] shrink-0 border-r border-hairline bg-window flex flex-col min-h-0 select-none"
      >
        <div className="shrink-0 px-3 py-2 border-b border-hairline flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-caption font-semibold text-primary truncate">{title}</span>
            <span className="text-micro text-tertiary tabular-nums shrink-0">{items.length}</span>
          </div>
          <Button
            size="xs"
            variant="secondary"
            disabled={disabledSwitch}
            icon={<Plus className="w-3 h-3" strokeWidth={2} />}
            onClick={onNew}
          >
            {newButtonLabel}
          </Button>
        </div>

        {(items.length >= 2 || search.length > 0) && (
          <div className="shrink-0 px-2.5 pt-2 pb-1">
            <SearchField
              value={search}
              onValueChange={setSearch}
              placeholder="搜索对话…"
              aria-label="搜索对话"
              className="h-7 text-caption"
            />
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-2 py-2 space-y-2.5">
          {showLiveCard && liveActive && (
            <div className="space-y-1">
              <div className="px-2 text-micro font-medium text-tertiary">正在对话</div>
              <button
                type="button"
                data-composite-row
                onClick={() => onSelect(activeId)}
                className="w-full rounded-lg bg-subtle/80 hover:bg-subtle px-2.5 py-2 text-left transition-[color,background-color] space-y-0.5"
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        liveActive.streaming ? 'bg-accent mv-pulse-dot' : 'bg-ink'
                      }`}
                    />
                    <span className="text-caption font-semibold text-primary truncate">
                      {liveActive.title || '新对话'}
                    </span>
                  </span>
                  <span
                    className={`px-1.5 py-px rounded-sm text-micro font-medium shrink-0 ${
                      liveActive.streaming
                        ? 'bg-accent-soft text-accent'
                        : 'bg-window text-secondary'
                    }`}
                  >
                    {liveActive.streaming ? '正在生成' : '当前'}
                  </span>
                </div>
                <div className="text-micro text-tertiary tabular-nums truncate">
                  {liveActive.badge ? `${liveActive.badge} · ` : ''}
                  {liveActive.streaming ? '正在生成…' : `当前 · ${liveActive.turnCount} 条`}
                </div>
              </button>
            </div>
          )}

          {filteredItems.length === 0 ? (
            !showLiveCard && (
              <div className="pt-4">
                <EmptyState
                  compact
                  icon={<MessageSquare className="w-5 h-5" strokeWidth={1.75} />}
                  title={search.trim() ? '未找到匹配对话' : '暂无历史对话'}
                  description={search.trim() ? '换个关键词试试' : emptyHint}
                />
              </div>
            )
          ) : (
            <>
              {pinnedItems.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-micro font-medium text-tertiary">置顶对话</div>
                  {pinnedItems.map(renderRow)}
                </div>
              )}
              {regularItems.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-micro font-medium text-tertiary">
                    {pinnedItems.length > 0 ? '历史对话' : '历史对话'}
                  </div>
                  {regularItems.map(renderRow)}
                </div>
              )}
            </>
          )}
        </div>

        <PortalMenu
          open={Boolean(ctxMenu)}
          point={ctxMenu?.point}
          dialogLabel="对话操作菜单"
          onClose={() => setCtxMenu(null)}
        >
          {ctxMenu && (
            <>
              <MenuItem
                icon={<MessageSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="打开对话"
                disabled={disabledSwitch && ctxMenu.item.id !== activeId}
                onSelect={() => onSelect(ctxMenu.item.id)}
              />
              {onTogglePin && (
                <MenuItem
                  icon={
                    ctxMenu.item.pinned ? (
                      <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )
                  }
                  label={ctxMenu.item.pinned ? '取消置顶' : '置顶对话'}
                  onSelect={() => onTogglePin(ctxMenu.item.id)}
                />
              )}
              {onRename && (
                <MenuItem
                  icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="重命名对话"
                  onSelect={() => startRename(ctxMenu.item)}
                />
              )}
              <MenuItem
                icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="复制标题"
                onSelect={() => {
                  void copyTextToClipboard(ctxMenu.item.title).then((ok) => {
                    if (ok) onToast?.('已复制对话标题', 'success')
                  })
                }}
              />
              {onCopyThread && (
                <MenuItem
                  icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="复制完整对话"
                  onSelect={() => onCopyThread(ctxMenu.item.id)}
                />
              )}
              {onExportThread && (
                <MenuItem
                  icon={<FileDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="导出 Markdown (.md)"
                  onSelect={() => onExportThread(ctxMenu.item.id)}
                />
              )}
              {onDuplicateThread && (
                <MenuItem
                  icon={<Files className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="复制为新会话"
                  disabled={disabledSwitch}
                  onSelect={() => onDuplicateThread(ctxMenu.item.id)}
                />
              )}
              {(onDelete || (onClearAll && items.length > 1)) && <MenuSeparator />}
              {onDelete && (
                <MenuItem
                  danger
                  icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="删除此对话"
                  disabled={disabledSwitch && ctxMenu.item.id === activeId}
                  onSelect={() => onDelete(ctxMenu.item.id)}
                />
              )}
              {onClearAll && items.length > 1 && (
                <MenuItem
                  danger
                  icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="清空全部历史对话"
                  disabled={disabledSwitch}
                  onSelect={onClearAll}
                />
              )}
            </>
          )}
        </PortalMenu>
      </aside>
    )
  }
)
AiPluginThreadRail.displayName = 'AiPluginThreadRail'
