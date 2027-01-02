// 单条待办与间隔提醒行：共享规则文案，支持拖拽排序、一键移到最前、本次完成、暂停恢复、稍后提醒与跳转关联笔记。
import React from 'react'
import { ArrowUpToLine, GripVertical, Pencil, Trash2, Link2, Repeat, Flag, Pause, Play } from 'lucide-react'
import type { ReminderItem } from '@shared/types'
import { formatReminderRuleBadge } from '@shared/reminderSchedule'
import { Button, Checkbox, Icon, IconButton } from '../../ui'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import type { WidgetDropEdge } from './widgetOrder'

interface ReminderRowProps {
  item: ReminderItem
  now: number
  busy?: boolean
  selectionMode?: boolean
  selected?: boolean
  canDrag?: boolean
  isDragging?: boolean
  dropEdge?: WidgetDropEdge | null
  canMoveUp?: boolean
  onMoveToFront?: (item: ReminderItem) => void
  onDragStart?: (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => void
  onDragOver?: (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => void
  onDragLeave?: (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => void
  onDrop?: (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => void
  onDragEnd?: () => void
  onToggleSelect?: (item: ReminderItem, shiftKey: boolean) => void
  onContextMenu?: (item: ReminderItem, event: React.MouseEvent<HTMLDivElement>) => void
  onToggle: (item: ReminderItem) => void
  onTogglePause?: (item: ReminderItem) => void
  onEdit: (item: ReminderItem) => void
  onDelete: (item: ReminderItem) => void
  onSnooze: (item: ReminderItem, minutes: number) => void
  onOpenNote: (id: string) => void
}
export const ReminderRow = React.memo(function ReminderRow({
  item,
  now,
  busy,
  selectionMode = false,
  selected = false,
  canDrag = false,
  isDragging = false,
  dropEdge = null,
  canMoveUp = false,
  onMoveToFront,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onToggleSelect,
  onContextMenu,
  onToggle,
  onTogglePause,
  onEdit,
  onDelete,
  onSnooze,
  onOpenNote
}: ReminderRowProps) {
  const isInterval = item.mode === 'interval'
  const effectiveNext = item.snoozeUntil ?? item.remindAt
  const overdue = !item.isDone && !item.isPaused && effectiveNext !== null && effectiveNext <= now
  const soon =
    !item.isDone &&
    !item.isPaused &&
    effectiveNext !== null &&
    effectiveNext > now &&
    effectiveNext - now <= 5 * 60_000
  const showRuleBadge = isInterval || item.repeatRule !== 'none'
  const ruleBadge = showRuleBadge ? formatReminderRuleBadge(item) : ''
  const hasMetaRow = Boolean(
    (effectiveNext !== null && !item.isPaused) ||
      showRuleBadge ||
      item.priority === 1 ||
      item.noteId ||
      overdue
  )
  const draggableEnabled = canDrag && !selectionMode && !busy
  const showMoveUp = !selectionMode && canMoveUp && Boolean(onMoveToFront)

  return (
    <div
      data-reminder-id={item.id}
      data-selected={selectionMode && selected ? 'true' : undefined}
      data-widget-drag-item={canDrag && !selectionMode ? 'true' : undefined}
      data-widget-dragging={isDragging ? 'true' : undefined}
      data-widget-drop-edge={dropEdge ?? undefined}
      draggable={draggableEnabled}
      onDragStart={
        draggableEnabled && onDragStart
          ? (event) => {
              const pressedNoDrag = document
                .elementFromPoint(event.clientX, event.clientY)
                ?.closest('[data-no-drag="true"], input, textarea')
              if (pressedNoDrag && event.currentTarget.contains(pressedNoDrag)) {
                event.preventDefault()
                return
              }
              onDragStart(item, event)
            }
          : undefined
      }
      onDragOver={
        canDrag && !selectionMode && onDragOver
          ? (event) => onDragOver(item, event)
          : undefined
      }
      onDragLeave={
        canDrag && !selectionMode && onDragLeave
          ? (event) => onDragLeave(item, event)
          : undefined
      }
      onDrop={
        canDrag && !selectionMode && onDrop
          ? (event) => onDrop(item, event)
          : undefined
      }
      onDragEnd={onDragEnd}
      onContextMenu={
        onContextMenu
          ? (event) => {
              event.preventDefault()
              onContextMenu(item, event)
            }
          : undefined
      }
      onClick={(event) => {
        if (!onToggleSelect) return
        if (selectionMode || event.metaKey || event.ctrlKey || event.shiftKey) {
          event.preventDefault()
          onToggleSelect(item, event.shiftKey)
        }
      }}
      className={`group relative mv-widget-reminder flex min-w-0 items-start gap-2 rounded-md border py-2 transition-colors ${
        canDrag && !selectionMode ? 'pl-2' : 'pl-2.5'
      } ${showMoveUp ? 'pr-2' : 'pr-2.5'} ${
        selectionMode ? 'cursor-pointer select-none' : ''
      } ${
        selectionMode && selected
          ? 'border-accent/60 bg-accent-soft/50'
          : overdue
            ? 'border-danger/25 bg-elevated'
            : item.isPaused
              ? 'border-separator/70 bg-subtle/40 opacity-85'
              : 'border-separator bg-window hover:bg-subtle'
      }`}
    >
      {canDrag && !selectionMode && (
        <span
          className="flex h-6 w-3.5 -ml-0.5 -mr-0.5 shrink-0 items-center justify-center text-tertiary/30 group-hover:text-secondary transition-colors"
          aria-hidden="true"
          title="拖动调整顺序"
        >
          <GripVertical size={13} strokeWidth={1.75} />
        </span>
      )}
      <div
        data-no-drag="true"
        className="flex h-6 shrink-0 items-center"
        onClick={(event) => {
          if (selectionMode) event.stopPropagation()
        }}
      >
        <Checkbox
          aria-label={
            selectionMode
              ? `${selected ? '取消选择' : '选择'}待办 ${item.title}`
              : isInterval && !item.isDone
                ? `本次完成提醒 ${item.title}`
                : `${item.isDone ? '恢复' : '完成'}提醒 ${item.title}`
          }
          checked={selectionMode ? selected : item.isDone}
          disabled={busy}
          onChange={() => {
            if (selectionMode) onToggleSelect?.(item, false)
            else onToggle(item)
          }}
        />
      </div>
      <div className={`min-w-0 flex-1 ${showMoveUp ? 'pr-7' : ''}`}>
        {selectionMode ? (
          <div
            className={`min-h-6 flex items-center text-left text-primary ${
              item.isDone ? 'line-through text-tertiary' : ''
            }`}
            title={item.title}
          >
            <span className="min-w-0 line-clamp-2 break-words text-body font-medium leading-snug">{item.title}</span>
          </div>
        ) : (
          <Button
            variant="link"
            className={`mv-widget-reminder-title w-full min-h-6 !justify-start text-left text-primary ${
              item.isDone ? 'line-through text-tertiary' : ''
            }`}
            title={canDrag ? `${item.title}（拖动排序 · 右键更多操作）` : `${item.title}（右键更多操作）`}
            disabled={busy}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return
              onEdit(item)
            }}
          >
            <span className="min-w-0 line-clamp-2 break-words text-body font-medium leading-snug">{item.title}</span>
          </Button>
        )}
        {item.detail && (
          <p className="text-caption text-tertiary whitespace-pre-line line-clamp-3 mt-0.5 break-words">{item.detail}</p>
        )}
        {hasMetaRow && (
          <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-caption text-tertiary">
            {effectiveNext !== null && !item.isPaused && (
              <span
                className={`rounded-sm tabular-nums ${
                  overdue
                    ? 'bg-danger-soft text-danger px-2 py-0.5'
                    : soon
                      ? 'bg-warning-soft text-warning px-2 py-0.5'
                      : ''
                }`}
              >
                {overdue
                  ? '已到期'
                  : soon
                    ? `还剩 ${Math.max(1, Math.ceil((effectiveNext - now) / 60000))} 分钟`
                    : item.snoozeUntil !== null
                      ? `稍后 ${formatFriendlyRemindTime(item.snoozeUntil, now)}`
                      : formatFriendlyRemindTime(effectiveNext, now)}
              </span>
            )}
            {showRuleBadge && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                <Repeat size={11} strokeWidth={1.75} aria-hidden="true" />
                <span>{ruleBadge}</span>
              </span>
            )}
            {item.priority === 1 && <Icon as={Flag} size="xs" className="text-warning" />}
            {item.noteId && (
              <Button data-no-drag="true" size="xs" variant="link" onClick={() => onOpenNote(item.noteId!)}>
                <Icon as={Link2} size="xs" />
                关联笔记
              </Button>
            )}
            {overdue && (
              <div data-no-drag="true" className="inline-flex items-center gap-1">
                <Button size="xs" variant="secondary" disabled={busy} onClick={() => onSnooze(item, 5)}>
                  5分后
                </Button>
                <Button size="xs" variant="secondary" disabled={busy} onClick={() => onSnooze(item, 15)}>
                  15分后
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      {!selectionMode && (
        <div
          data-no-drag="true"
          data-custom-bg-solid="true"
          className={`absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-md p-0.5 pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto transition-[background-color,box-shadow,opacity] duration-[var(--mv-dur-fast)] ${
            showMoveUp
              ? 'bg-transparent ring-1 ring-transparent group-hover:bg-window group-hover:ring-separator/80 group-hover:shadow-xs group-focus-within:bg-window group-focus-within:ring-separator/80 group-focus-within:shadow-xs'
              : 'bg-window ring-1 ring-separator/80 shadow-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
        >
          <div
            className={`flex items-center gap-0.5 transition-opacity duration-[var(--mv-dur-fast)] ${
              showMoveUp
                ? 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
                : ''
            }`}
          >
            {!item.isDone && !overdue && !item.isPaused && (
              <Button
                size="xs"
                variant="plain"
                className="px-1.5"
                title="改为 15 分钟后提醒"
                disabled={busy}
                onClick={() => onSnooze(item, 15)}
              >
                15分后
              </Button>
            )}
            {isInterval && !item.isDone && onTogglePause && (
              <IconButton
                size="xs"
                label={item.isPaused ? '恢复间隔提醒' : '暂停间隔提醒'}
                disabled={busy}
                onClick={() => onTogglePause(item)}
              >
                <Icon as={item.isPaused ? Play : Pause} size="sm" />
              </IconButton>
            )}
            <IconButton size="xs" label="编辑提醒" disabled={busy} onClick={() => onEdit(item)}>
              <Icon as={Pencil} size="sm" />
            </IconButton>
            <IconButton size="xs" label="删除提醒" danger disabled={busy} onClick={() => onDelete(item)}>
              <Icon as={Trash2} size="sm" />
            </IconButton>
          </div>
          {showMoveUp && (
            <>
              <span
                className="h-3.5 w-px bg-separator/80 mx-0.5 opacity-0 transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-100 group-focus-within:opacity-100"
                aria-hidden="true"
              />
              <IconButton
                size="xs"
                label="移到最前"
                disabled={busy}
                className="mv-widget-move-top pointer-events-auto transition-colors"
                onClick={(event) => {
                  event.stopPropagation()
                  onMoveToFront?.(item)
                }}
              >
                <Icon as={ArrowUpToLine} size="sm" />
              </IconButton>
            </>
          )}
        </div>
      )}
    </div>
  )
})
