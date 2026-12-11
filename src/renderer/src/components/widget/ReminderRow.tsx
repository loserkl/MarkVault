// 单条待办的完成、编辑和跳转操作由列表传入。
import React from 'react'
import { Pencil, Trash2, Link2, Repeat, Flag } from 'lucide-react'
import type { ReminderItem } from '@shared/types'
import { Button, Checkbox, Icon, IconButton } from '../../ui'
import { formatFriendlyRemindTime } from '../SmartTimePicker'

interface ReminderRowProps {
  item: ReminderItem
  now: number
  busy?: boolean
  onToggle: (item: ReminderItem) => void
  onEdit: (item: ReminderItem) => void
  onDelete: (item: ReminderItem) => void
  onSnooze: (item: ReminderItem, minutes: number) => void
  onOpenNote: (id: string) => void
}
export const ReminderRow = React.memo(function ReminderRow({
  item,
  now,
  busy,
  onToggle,
  onEdit,
  onDelete,
  onSnooze,
  onOpenNote
}: ReminderRowProps) {
  const overdue = !item.isDone && item.remindAt !== null && item.remindAt <= now
  const soon =
    !item.isDone && item.remindAt !== null && item.remindAt > now && item.remindAt - now <= 5 * 60_000
  return (
    <div
      className={`group mv-widget-reminder flex min-w-0 items-start gap-2 rounded-md border px-2.5 py-2 ${
        overdue ? 'border-danger/25 bg-elevated' : 'border-separator bg-window hover:bg-subtle'
      }`}
    >
      <Checkbox
        className="mt-1"
        aria-label={`${item.isDone ? '恢复' : '完成'}提醒 ${item.title}`}
        checked={item.isDone}
        disabled={busy}
        onChange={() => onToggle(item)}
      />
      <div className="min-w-0 flex-1">
        <Button
          variant="link"
          className={`mv-widget-reminder-title w-full !justify-start text-left text-primary ${
            item.isDone ? 'line-through text-tertiary' : ''
          }`}
          title={item.title}
          disabled={busy}
          onClick={() => onEdit(item)}
        >
          <span className="min-w-0 line-clamp-2 break-words text-body font-medium">{item.title}</span>
        </Button>
        {item.detail && (
          <p className="text-caption text-tertiary line-clamp-2 mt-0.5 break-words">{item.detail}</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-caption text-tertiary">
          {item.remindAt !== null && (
            <span
              className={`rounded-sm ${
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
                ? `还剩 ${Math.max(1, Math.ceil((item.remindAt - now) / 60000))} 分钟`
                : formatFriendlyRemindTime(item.remindAt, now)}
            </span>
          )}
          {item.priority === 1 && <Icon as={Flag} size="xs" className="text-warning" />}
          {item.repeatRule !== 'none' && <Icon as={Repeat} size="xs" />}
          {item.noteId && (
            <Button size="xs" variant="link" onClick={() => onOpenNote(item.noteId!)}>
              <Icon as={Link2} size="xs" />
              关联笔记
            </Button>
          )}
          {overdue && (
            <div className="inline-flex items-center gap-1">
              <Button size="xs" variant="secondary" disabled={busy} onClick={() => onSnooze(item, 15)}>
                15分后
              </Button>
              <Button size="xs" variant="secondary" disabled={busy} onClick={() => onSnooze(item, 60)}>
                1小时后
              </Button>
            </div>
          )}
          {!item.isDone && !overdue && (
            <Button
              size="xs"
              variant="plain"
              className="px-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-[var(--mv-dur-fast)]"
              title="改为 15 分钟后提醒"
              disabled={busy}
              onClick={() => onSnooze(item, 15)}
            >
              15分后
            </Button>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-[var(--mv-dur-fast)]">
        <IconButton size="xs" label="编辑提醒" disabled={busy} onClick={() => onEdit(item)}>
          <Icon as={Pencil} size="sm" />
        </IconButton>
        <IconButton size="xs" label="删除提醒" danger disabled={busy} onClick={() => onDelete(item)}>
          <Icon as={Trash2} size="sm" />
        </IconButton>
      </div>
    </div>
  )
})
