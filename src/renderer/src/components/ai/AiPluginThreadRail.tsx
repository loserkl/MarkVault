import React, { useMemo, useState } from 'react'
import {
  Check,
  Copy,
  FileDown,
  Files,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X
} from 'lucide-react'
import { filterPluginThreads } from '../../services/ai/aiPluginThreads'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { formatCompactRelativeTime, formatRelativeTime } from '../../utils/format'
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
    const [searchOpen, setSearchOpen] = useState(false)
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
      liveActive && !activeIsSaved && (liveActive.streaming || liveActive.turnCount > 0)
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
      const hasActions = Boolean(onTogglePin || onRename || onDelete || onCopyThread || onExportThread || onDuplicateThread)
      const tooltipDetail = `${item.title}${item.badge ? ` · ${item.badge}` : ''} · ${item.turnCount} 条 · ${formatRelativeTime(item.updatedAt)}`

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
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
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
            <div className="h-8 px-2 flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                data-composite-row
                disabled={disabledSwitch && !isActive}
                onClick={() => onSelect(item.id)}
                title={tooltipDetail}
                className="min-w-0 flex-1 flex items-center gap-1.5 text-left focus:outline-none disabled:opacity-60"
              >
                {isLiveStreaming && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                  />
                )}
                <span
                  className={`min-w-0 flex-1 truncate text-caption ${
                    isActive
                      ? 'font-medium text-primary'
                      : 'text-secondary group-hover:text-primary'
                  }`}
                >
                  {item.title}
                </span>
                <span
                  className={`shrink-0 text-micro tabular-nums ${
                    isLiveStreaming ? 'text-accent font-medium' : 'text-tertiary'
                  } ${hasActions ? 'group-hover:hidden group-focus-within:hidden' : ''}`}
                >
                  {isLiveStreaming ? '生成中' : formatCompactRelativeTime(item.updatedAt)}
                </span>
              </button>

              {hasActions && (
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
              )}
            </div>
          )}
        </div>
      )
    }

    return (
      <aside
        aria-label={title}
        className="w-[196px] shrink-0 border-r border-hairline bg-sidebar/40 flex flex-col min-h-0 select-none"
      >
        <div className="shrink-0 px-2.5 pt-2.5 pb-2 border-b border-hairline space-y-2">
          <div className="flex items-center justify-between gap-1 px-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-caption font-semibold text-primary truncate">{title}</span>
              <span className="px-1.5 py-px rounded-full bg-subtle text-micro text-tertiary tabular-nums shrink-0">
                {items.length}
              </span>
            </div>
            {(items.length >= 2 || searchOpen || search.length > 0) && (
              <IconButton
                size="xs"
                label={searchOpen ? '收起搜索' : '搜索对话'}
                onClick={() => {
                  if (searchOpen && search) setSearch('')
                  setSearchOpen((v) => !v)
                }}
              >
                <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}
          </div>
          <Button
            size="xs"
            variant="secondary"
            disabled={disabledSwitch}
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            className="w-full justify-start h-7 bg-window"
            onClick={onNew}
          >
            {newButtonLabel}
          </Button>
          {(searchOpen || search.length > 0) && (
            <SearchField
              value={search}
              onValueChange={setSearch}
              placeholder="搜索对话…"
              aria-label="搜索对话"
              className="h-7 text-caption"
            />
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-1.5 py-2 space-y-2">
          {showLiveCard && liveActive && (
            <div className="space-y-0.5">
              <div className="px-2 pt-0.5 pb-0.5 text-micro font-medium text-tertiary">当前对话</div>
              <button
                type="button"
                data-composite-row
                onClick={() => onSelect(activeId)}
                className="w-full h-8 px-2 rounded-lg bg-elevated border border-separator/80 shadow-xs flex items-center justify-between gap-1.5 text-left transition-[color,background-color]"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      liveActive.streaming ? 'bg-accent mv-pulse-dot' : 'bg-ink'
                    }`}
                  />
                  <span className="text-caption font-medium text-primary truncate">
                    {liveActive.title || '新对话'}
                  </span>
                </span>
                <span
                  className={`text-micro font-medium shrink-0 ${
                    liveActive.streaming ? 'text-accent' : 'text-tertiary'
                  }`}
                >
                  {liveActive.streaming ? '生成中' : '当前'}
                </span>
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
                  <div className="px-2 pt-1 pb-0.5 text-micro font-medium text-tertiary">置顶</div>
                  {pinnedItems.map(renderRow)}
                </div>
              )}
              {regularItems.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 pt-1 pb-0.5 text-micro font-medium text-tertiary">
                    历史对话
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
