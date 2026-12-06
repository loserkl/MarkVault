import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  CalendarDays,
  Check,
  Clock,
  Flag,
  Link2,
  PictureInPicture2,
  Plus,
  Repeat,
  Trash2
} from 'lucide-react'
import type { DailySummary, ReminderItem, ReminderRepeatRule } from '@shared/types'
import { Button, Sheet } from '../ui'

interface DailyHubModalProps {
  open: boolean
  activeNoteId: string | null
  activeNoteTitle: string
  onClose: () => void
  onOpenNote: (noteId: string) => void
  onOpenDailyNote: () => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

type PresetKey = 'none' | '10m' | '1h' | 'today18' | 'tomorrow9' | 'custom'
const REPEAT_LIST: ReminderRepeatRule[] = ['none', 'daily', 'weekdays', 'weekly']
const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

function buildPresetTs(preset: PresetKey, customVal: string): number | null {
  const now = new Date()
  if (preset === 'none') return null
  if (preset === '10m') return now.getTime() + 10 * 60_000
  if (preset === '1h') return now.getTime() + 60 * 60_000
  if (preset === 'today18') {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0)
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1)
    return t.getTime()
  }
  if (preset === 'tomorrow9') {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0)
    return t.getTime()
  }
  if (preset === 'custom' && customVal) {
    const parsed = new Date(customVal).getTime()
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function formatClock(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `今天 ${hm}`
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}

export const DailyHubModal: React.FC<DailyHubModalProps> = ({
  open,
  activeNoteId,
  activeNoteTitle,
  onClose,
  onOpenNote,
  onOpenDailyNote,
  onToast
}) => {
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [summary, setSummary] = useState<DailySummary | null>(null)
  const [filter, setFilter] = useState<'pending' | 'done'>('pending')

  const [title, setTitle] = useState('')
  const [preset, setPreset] = useState<PresetKey>('none')
  const [customDt, setCustomDt] = useState(() => {
    const d = new Date(Date.now() + 30 * 60_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  })
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>('none')
  const [highPriority, setHighPriority] = useState(false)
  const [linkCurrentNote, setLinkCurrentNote] = useState(false)

  const refresh = useCallback(async () => {
    const [list, sum] = await Promise.all([
      window.api.listReminders({ includeDone: true }),
      window.api.getDailySummary()
    ])
    setReminders(list)
    setSummary(sum)
  }, [])

  useEffect(() => {
    if (!open) return
    void refresh()
    return window.api.onRemindersChanged(() => void refresh())
  }, [open, refresh])

  const filtered = useMemo(() => {
    return reminders.filter((r) => (filter === 'done' ? r.isDone : !r.isDone))
  }, [reminders, filter])

  const handleAdd = async () => {
    const trimmed = title.trim()
    if (!trimmed) return
    const remindAt = buildPresetTs(preset, customDt)
    await window.api.createReminder({
      title: trimmed,
      remindAt,
      repeatRule: remindAt ? repeatRule : 'none',
      priority: highPriority ? 1 : 0,
      noteId: linkCurrentNote && activeNoteId ? activeNoteId : null
    })
    setTitle('')
    setPreset('none')
    setRepeatRule('none')
    setHighPriority(false)
    setLinkCurrentNote(false)
    onToast(remindAt ? '已创建定时提醒（到期将发送系统通知）' : '已添加到日常待办', 'success')
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="日常待办与定时提醒"
      subtitle={summary ? `${summary.title} · 今日已完成 ${summary.completedTodayCount} 项` : undefined}
      icon={<Bell className="w-4 h-4" strokeWidth={1.75} />}
      widthClass="max-w-xl"
      headerExtra={
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            icon={<CalendarDays className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              onClose()
              onOpenDailyNote()
            }}
          >
            今日日记
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<PictureInPicture2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => {
              void window.api.openWidget()
              onClose()
            }}
          >
            桌面小工具
          </Button>
        </div>
      }
    >
      <div className="p-5 space-y-4 overflow-y-auto mv-thin-scroll flex-1">
        {/* Composer Card */}
        <div className="p-3.5 rounded-xl bg-list border border-separator space-y-2.5">
          <div className="flex items-center gap-2">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') void handleAdd()
              }}
              placeholder="输入待办事项或需要定时通知的内容…"
              className="flex-1 h-8 px-3 rounded-lg bg-window border border-separator-strong text-body text-primary placeholder:text-tertiary focus:outline-none focus:border-accent select-text"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!title.trim()}
              icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
              onClick={() => void handleAdd()}
            >
              添加
            </Button>
          </div>

          <div className="flex items-center flex-wrap gap-1.5">
            {(
              [
                ['none', '无定时'],
                ['10m', '10 分钟后'],
                ['1h', '1 小时后'],
                ['today18', '今天 18:00'],
                ['tomorrow9', '明天 09:00'],
                ['custom', '自定义时间']
              ] as Array<[PresetKey, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPreset(k)}
                className={`px-2 py-0.5 rounded-md text-caption transition-colors ${
                  preset === k
                    ? 'bg-accent text-on-accent font-medium'
                    : 'bg-subtle text-secondary hover:text-primary'
                }`}
              >
                {label}
              </button>
            ))}

            {preset !== 'none' && (
              <button
                type="button"
                onClick={() =>
                  setRepeatRule((r) => REPEAT_LIST[(REPEAT_LIST.indexOf(r) + 1) % REPEAT_LIST.length])
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption transition-colors ${
                  repeatRule !== 'none'
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'bg-subtle text-secondary hover:text-primary'
                }`}
              >
                <Repeat className="w-3 h-3" strokeWidth={1.75} />
                <span>{REPEAT_LABELS[repeatRule]}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setHighPriority((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption transition-colors ${
                highPriority
                  ? 'bg-warning-soft text-warning font-medium'
                  : 'bg-subtle text-secondary hover:text-primary'
              }`}
            >
              <Flag className="w-3 h-3" strokeWidth={1.75} />
              <span>重要</span>
            </button>

            {activeNoteId && (
              <button
                type="button"
                onClick={() => setLinkCurrentNote((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption max-w-[180px] transition-colors ${
                  linkCurrentNote
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'bg-subtle text-secondary hover:text-primary'
                }`}
              >
                <Link2 className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                <span className="truncate">关联「{activeNoteTitle || '当前笔记'}」</span>
              </button>
            )}
          </div>

          {preset === 'custom' && (
            <input
              type="datetime-local"
              value={customDt}
              onChange={(e) => setCustomDt(e.target.value)}
              className="h-8 px-2.5 rounded-lg bg-window border border-separator-strong text-footnote text-primary focus:outline-none focus:border-accent mv-slide-down select-text"
            />
          )}
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-subtle border border-separator">
            <button
              type="button"
              onClick={() => setFilter('pending')}
              className={`px-3 py-1 rounded-md text-caption font-medium transition-colors ${
                filter === 'pending'
                  ? 'bg-elevated text-primary shadow-sm'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              待办 ({reminders.filter((r) => !r.isDone).length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('done')}
              className={`px-3 py-1 rounded-md text-caption font-medium transition-colors ${
                filter === 'done'
                  ? 'bg-elevated text-primary shadow-sm'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              已完成 ({reminders.filter((r) => r.isDone).length})
            </button>
          </div>
          <span className="text-caption text-tertiary">全局呼出桌面浮窗：⌥⇧Space</span>
        </div>

        {/* Reminder List */}
        {filtered.length === 0 ? (
          <div className="py-10 text-center text-footnote text-tertiary">
            {filter === 'pending' ? '当前没有待办或提醒，享受专注时光' : '暂无已完成事项'}
          </div>
        ) : (
          <div className="space-y-1.5">
            {filtered.map((item) => {
              const overdue = !item.isDone && item.remindAt !== null && item.remindAt <= Date.now()
              return (
                <div
                  key={item.id}
                  className={`group flex items-start gap-2.5 px-3 py-2.5 rounded-xl border transition-colors ${
                    overdue
                      ? 'bg-danger-soft/50 border-danger/30'
                      : 'bg-elevated border-separator hover:border-separator-strong'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={item.isDone ? '取消完成' : '完成'}
                    onClick={() => void window.api.toggleReminderDone(item.id)}
                    className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-all active:scale-90 ${
                      item.isDone
                        ? 'bg-accent border-accent text-on-accent'
                        : overdue
                          ? 'border-danger hover:bg-danger-soft'
                          : 'border-separator-strong hover:border-accent'
                    }`}
                  >
                    {item.isDone && <Check className="w-2.5 h-2.5 mv-check-pop" strokeWidth={3} />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {item.priority === 1 && !item.isDone && (
                        <Flag className="w-3.5 h-3.5 text-warning fill-current shrink-0" strokeWidth={1.75} />
                      )}
                      <span
                        className={`text-body ${
                          item.isDone ? 'line-through text-tertiary' : 'text-primary font-medium'
                        }`}
                      >
                        {item.title}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center flex-wrap gap-2 text-caption text-secondary">
                      {item.remindAt && (
                        <span
                          className={`inline-flex items-center gap-1 tabular-nums ${
                            overdue ? 'text-danger font-medium' : ''
                          }`}
                        >
                          <Clock className="w-3 h-3" strokeWidth={1.75} />
                          <span>{formatClock(item.remindAt)}</span>
                        </span>
                      )}
                      {item.repeatRule !== 'none' && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 rounded-sm bg-subtle">
                          <Repeat className="w-3 h-3" strokeWidth={1.75} />
                          <span>{REPEAT_LABELS[item.repeatRule]}</span>
                        </span>
                      )}
                      {item.noteId && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose()
                            onOpenNote(item.noteId!)
                          }}
                          className="text-accent hover:underline"
                        >
                          打开关联笔记
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {overdue && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void window.api.snoozeReminder(item.id, 10)
                            onToast('已延后 10 分钟提醒', 'info')
                          }}
                          className="px-2 py-0.5 rounded-md bg-window border border-separator-strong text-caption text-secondary hover:text-primary"
                        >
                          +10分
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void window.api.snoozeReminder(item.id, 60)
                            onToast('已延后 1 小时提醒', 'info')
                          }}
                          className="px-2 py-0.5 rounded-md bg-window border border-separator-strong text-caption text-secondary hover:text-primary"
                        >
                          +1时
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label="删除"
                      onClick={() => void window.api.deleteReminder(item.id)}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-tertiary hover:text-danger hover:bg-danger-soft transition-all"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Sheet>
  )
}

export default DailyHubModal
