import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellRing,
  CalendarDays,
  Check,
  Clock,
  Flag,
  Pencil,
  PictureInPicture2,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import type { DailySummary, ReminderItem, ReminderRepeatRule } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { Button, SegmentedControl, Sheet } from '../ui'
import {
  formatFriendlyRemindTime,
  formatReminderCountdown,
  getReminderTickIntervalMs
} from './SmartTimePicker'
import { ReminderEditorSheet, type ReminderDraftSavePayload } from './ReminderEditorSheet'

interface DailyHubModalProps {
  open: boolean
  activeNoteId: string | null
  activeNoteTitle: string
  defaultLinkNote?: boolean
  onClose: () => void
  onOpenNote: (noteId: string) => void
  onOpenDailyNote: () => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

export const DailyHubModal: React.FC<DailyHubModalProps> = ({
  open,
  activeNoteId,
  activeNoteTitle,
  defaultLinkNote = false,
  onClose,
  onOpenNote,
  onOpenDailyNote,
  onToast
}) => {
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [summary, setSummary] = useState<DailySummary | null>(null)
  const [filter, setFilter] = useState<'pending' | 'done'>('pending')
  const [quickInput, setQuickInput] = useState('')
  const [ignoreNaturalTime, setIgnoreNaturalTime] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<ReminderItem | null>(null)
  const [prefillTitle, setPrefillTitle] = useState('')

  const refresh = useCallback(async () => {
    const [list, sum] = await Promise.all([
      window.api.listReminders({ includeDone: true }),
      window.api.getDailySummary()
    ])
    setReminders(list)
    setSummary(sum)
  }, [])

  useEffect(() => {
    if (!open) {
      setEditorOpen(false)
      setEditingItem(null)
      return
    }
    if (defaultLinkNote && activeNoteId) {
      setEditingItem(null)
      setPrefillTitle(`跟进《${activeNoteTitle || '当前笔记'}》`)
      setEditorOpen(true)
    }
    void refresh()
    return window.api.onRemindersChanged(() => void refresh())
  }, [open, defaultLinkNote, activeNoteId, activeNoteTitle, refresh])

  const filtered = useMemo(() => {
    return reminders.filter((r) => (filter === 'done' ? r.isDone : !r.isDone))
  }, [reminders, filter])

  const naturalParsed = useMemo(() => {
    if (ignoreNaturalTime || !quickInput.trim()) return null
    const parsed = parseNaturalReminderInput(quickInput)
    return parsed.remindAt ? parsed : null
  }, [quickInput, ignoreNaturalTime])

  const handleQuickAdd = async () => {
    const raw = quickInput.trim()
    if (!raw) return
    const parsed = ignoreNaturalTime ? null : parseNaturalReminderInput(raw)
    await window.api.createReminder({
      title: parsed?.remindAt ? parsed.cleanTitle : raw,
      remindAt: parsed?.remindAt ?? null,
      repeatRule: parsed?.remindAt ? parsed.repeatRule : 'none',
      priority: 0,
      noteId: null
    })
    setQuickInput('')
    setIgnoreNaturalTime(false)
    onToast(
      parsed?.remindAt
        ? `已设提醒 · ${formatFriendlyRemindTime(parsed.remindAt)}`
        : '已添加到日常待办',
      'success'
    )
  }

  const handleSaveFromEditor = async (payload: ReminderDraftSavePayload) => {
    if (editingItem) {
      await window.api.updateReminder(editingItem.id, {
        title: payload.title,
        detail: payload.detail,
        remindAt: payload.remindAt,
        repeatRule: payload.repeatRule,
        priority: payload.priority
      })
      onToast('提醒已更新', 'success')
    } else {
      await window.api.createReminder({
        title: payload.title,
        detail: payload.detail || undefined,
        remindAt: payload.remindAt,
        repeatRule: payload.repeatRule,
        priority: payload.priority,
        noteId: payload.noteId ?? null
      })
      setQuickInput('')
      onToast(
        payload.remindAt
          ? `已设提醒 · ${formatFriendlyRemindTime(payload.remindAt)}`
          : '已添加到日常待办',
        'success'
      )
    }
  }

  const [nowMs, setNowMs] = useState(() => Date.now())

  const reminderTickMs = useMemo(
    () => (open ? getReminderTickIntervalMs(reminders, nowMs) : null),
    [open, reminders, nowMs]
  )

  useEffect(() => {
    if (!reminderTickMs) return
    const id = setInterval(() => setNowMs(Date.now()), reminderTickMs)
    return () => clearInterval(id)
  }, [reminderTickMs])

  const now = nowMs

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title="日常待办与定时提醒"
        subtitle={
          summary ? `${summary.title} · 今日已完成 ${summary.completedTodayCount} 项` : undefined
        }
        icon={<Bell className="w-4 h-4" strokeWidth={1.75} />}
        widthClass="max-w-xl"
        headerExtra={
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              icon={<BellRing className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                void window.api.testNotification()
                onToast('已发送测试提醒（系统通知 + 桌面浮窗）', 'success')
              }}
            >
              测试提醒
            </Button>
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
          {/* Elevated Apple Capture Card */}
          <div className="rounded-2xl bg-elevated shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] focus-within:ring-2 focus-within:ring-accent/40 mv-sheen p-3 space-y-2 transition-all">
            <input
              value={quickInput}
              onChange={(e) => {
                setQuickInput(e.target.value)
                if (ignoreNaturalTime) setIgnoreNaturalTime(false)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  setEditingItem(null)
                  setPrefillTitle(quickInput.trim())
                  setEditorOpen(true)
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleQuickAdd()
                }
              }}
              placeholder="输入待办，支持「5分钟后 检查代码」「明早9点 开会」，回车直接创建…"
              className="w-full px-1 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none select-text"
            />

            {naturalParsed && naturalParsed.remindAt && (
              <div className="px-2.5 py-1 rounded-xl bg-accent-soft text-accent text-caption font-medium inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
                <span>自动识别：{formatFriendlyRemindTime(naturalParsed.remindAt)}</span>
                {naturalParsed.repeatRule !== 'none' && (
                  <span>· {REPEAT_LABELS[naturalParsed.repeatRule]}</span>
                )}
                <span className="text-secondary font-normal">（{naturalParsed.cleanTitle}）</span>
                <button
                  type="button"
                  aria-label="忽略自动识别的时间"
                  title="作为普通文本保存，不设置定时"
                  onClick={() => setIgnoreNaturalTime(true)}
                  className="ml-0.5 w-4 h-4 rounded-full hover:bg-accent/15 inline-flex items-center justify-center text-accent/80 hover:text-accent transition-colors"
                >
                  <X className="w-3 h-3" strokeWidth={2} />
                </button>
              </div>
            )}

            <div className="pt-2 border-t border-separator/60 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingItem(null)
                  setPrefillTitle(quickInput.trim())
                  setEditorOpen(true)
                }}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-list hover:bg-accent-soft border border-separator text-caption font-medium text-secondary hover:text-accent transition-all active:scale-95"
              >
                <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>弹窗设置时间、重复与关联笔记</span>
              </button>

              {quickInput.trim() ? (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                  onClick={() => void handleQuickAdd()}
                >
                  {naturalParsed ? '定时保存' : '添加'}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                  onClick={() => {
                    setEditingItem(null)
                    setPrefillTitle('')
                    setEditorOpen(true)
                  }}
                >
                  新建提醒
                </Button>
              )}
            </div>
          </div>

          {/* Filter Switcher */}
          <div className="flex items-center justify-between">
            <SegmentedControl<'pending' | 'done'>
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'pending', label: `待办 (${reminders.filter((r) => !r.isDone).length})` },
                { value: 'done', label: `已完成 (${reminders.filter((r) => r.isDone).length})` }
              ]}
            />
            <span className="text-caption text-tertiary">点击任意项可弹窗修改时间与详情</span>
          </div>

          {/* Reminders List */}
          <div className="space-y-2">
            {filtered.length === 0 ? (
              <div className="py-10 text-center text-footnote text-tertiary">
                {filter === 'pending'
                  ? '暂无待办提醒，输入内容回车或点「新建提醒」即可设定'
                  : '暂无已完成记录'}
              </div>
            ) : (
              filtered.map((item) => {
                const overdue = !item.isDone && item.remindAt !== null && item.remindAt <= now
                const countdown =
                  !item.isDone && item.remindAt !== null
                    ? formatReminderCountdown(item.remindAt, now)
                    : null
                return (
                  <div
                    key={item.id}
                    className={`group px-3.5 py-2.5 rounded-xl transition-all flex items-start gap-2.5 ${
                      overdue
                        ? 'bg-elevated border-l-[3px] border-l-danger shadow-card ring-1 ring-danger/20'
                        : 'bg-elevated shadow-card ring-1 ring-black/[0.045] dark:ring-white/[0.07] hover:ring-accent/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void window.api.toggleReminderDone(item.id)}
                      className={`mt-0.5 w-[18px] h-[18px] rounded-sm border-[1.5px] flex items-center justify-center shrink-0 transition-all active:scale-90 ${
                        item.isDone
                          ? 'bg-accent border-accent text-on-accent'
                          : overdue
                            ? 'border-danger hover:bg-danger-soft'
                            : 'border-separator-strong hover:border-accent'
                      }`}
                    >
                      {item.isDone && <Check className="w-3 h-3 mv-check-pop" strokeWidth={2} />}
                    </button>

                    <div
                      onClick={() => {
                        if (!item.isDone) {
                          setEditingItem(item)
                          setEditorOpen(true)
                        }
                      }}
                      className={`min-w-0 flex-1 space-y-1 ${item.isDone ? '' : 'cursor-pointer'}`}
                    >
                      <div className="flex items-start gap-1.5">
                        {item.priority === 1 && !item.isDone && (
                          <Flag
                            className="w-3.5 h-3.5 mt-0.5 text-warning fill-current shrink-0"
                            strokeWidth={2}
                          />
                        )}
                        <span
                          className={`text-body leading-snug ${
                            item.isDone ? 'line-through text-tertiary' : 'text-primary font-medium'
                          }`}
                        >
                          {item.title}
                        </span>
                      </div>
                      {item.detail && (
                        <div className="text-caption text-secondary leading-snug">
                          {item.detail}
                        </div>
                      )}
                      <div className="flex items-center flex-wrap gap-2 text-caption">
                        {item.remindAt && (
                          <span
                            className={`inline-flex items-center gap-1 tabular-nums ${
                              overdue ? 'text-danger font-medium' : 'text-tertiary'
                            }`}
                          >
                            <Clock className="w-3 h-3" strokeWidth={1.75} />
                            <span>{formatFriendlyRemindTime(item.remindAt, now)}</span>
                          </span>
                        )}
                        {countdown && (
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-[11px] leading-none tabular-nums ${
                              countdown.urgency === 'overdue'
                                ? 'bg-danger-soft text-danger font-medium'
                                : countdown.urgency === 'imminent'
                                  ? 'bg-warning-soft text-warning font-semibold'
                                  : countdown.urgency === 'soon'
                                    ? 'bg-accent-soft text-accent font-medium'
                                    : 'bg-subtle text-secondary'
                            }`}
                          >
                            {countdown.label}
                          </span>
                        )}
                        {item.repeatRule !== 'none' && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                            <Repeat className="w-2.5 h-2.5" strokeWidth={1.75} />
                            <span>{REPEAT_LABELS[item.repeatRule]}</span>
                          </span>
                        )}
                        {item.noteId && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onOpenNote(item.noteId!)
                              onClose()
                            }}
                            className="text-accent font-medium hover:underline"
                          >
                            打开关联笔记 →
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
                              void window.api.snoozeReminder(item.id, 5)
                              onToast('已延后 5 分钟再提醒', 'info')
                            }}
                            className="h-6 px-2 rounded-sm bg-list hover:bg-accent-soft border border-separator text-caption font-medium text-secondary hover:text-accent transition-all"
                          >
                            +5分
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void window.api.snoozeReminder(item.id, 15)
                              onToast('已延后 15 分钟再提醒', 'info')
                            }}
                            className="h-6 px-2 rounded-sm bg-list hover:bg-accent-soft border border-separator text-caption font-medium text-secondary hover:text-accent transition-all"
                          >
                            +15分
                          </button>
                        </>
                      )}
                      {!item.isDone && (
                        <button
                          type="button"
                          aria-label="编辑提醒"
                          onClick={() => {
                            setEditingItem(item)
                            setEditorOpen(true)
                          }}
                          className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-md flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle transition-all"
                        >
                          <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="删除提醒"
                        onClick={() => void window.api.deleteReminder(item.id)}
                        className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-md flex items-center justify-center text-tertiary hover:text-danger hover:bg-danger-soft transition-all"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </Sheet>

      <ReminderEditorSheet
        open={editorOpen}
        mode={editingItem ? 'edit' : 'create'}
        initialTitle={prefillTitle}
        initialRemindAt={defaultLinkNote && !editingItem ? Date.now() + 60 * 60_000 : null}
        editingItem={editingItem}
        activeNoteId={activeNoteId}
        activeNoteTitle={activeNoteTitle}
        defaultLinkNote={defaultLinkNote}
        onSave={handleSaveFromEditor}
        onClose={() => {
          setEditorOpen(false)
          setEditingItem(null)
        }}
      />
    </>
  )
}
