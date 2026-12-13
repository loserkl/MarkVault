import { PAGE_GUIDES } from '../data/pageGuides'
import { Checkbox } from '../ui'
import { IconButton } from '../ui'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellRing,
  CalendarDays,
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
import {
  DEFAULT_INTERVAL_DAYS,
  DEFAULT_INTERVAL_WINDOW_END,
  DEFAULT_INTERVAL_WINDOW_START,
  formatReminderRuleBadge
} from '@shared/reminderSchedule'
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
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<'pending' | 'done'>('pending')
  const [quickInput, setQuickInput] = useState('')
  const [ignoreNaturalTime, setIgnoreNaturalTime] = useState(false)
  const [editorOpen, setEditorOpen] = useState(() => Boolean(open && defaultLinkNote && activeNoteId))
  const [editingItem, setEditingItem] = useState<ReminderItem | null>(null)
  const [prefillTitle, setPrefillTitle] = useState(() =>
    open && defaultLinkNote && activeNoteId ? `跟进《${activeNoteTitle || '当前笔记'}》` : ''
  )

  const refresh = useCallback(async () => {
    const [list, sum] = await Promise.all([
      window.api.listReminders({ includeDone: true }),
      window.api.getDailySummary()
    ])
    setReminders(list)
    setSummary(sum)
    setLoaded(true)
  }, [])

  useLayoutEffect(() => {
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
  }, [open, defaultLinkNote, activeNoteId, activeNoteTitle])

  useEffect(() => {
    if (!open) return
    void refresh()
    return window.api.onRemindersChanged(() => void refresh())
  }, [open, refresh])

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
    if (parsed?.mode === 'interval' && parsed.intervalMinutes) {
      const prefs = await window.api.getNotificationPrefs().catch(() => null)
      await window.api.createReminder({
        title: parsed.cleanTitle,
        mode: 'interval',
        remindAt: parsed.remindAt,
        anchorAt: parsed.remindAt,
        intervalMinutes: parsed.intervalMinutes,
        intervalDays: prefs?.defaultIntervalDays ?? DEFAULT_INTERVAL_DAYS,
        windowStartMin:
          prefs?.defaultIntervalWindowStart !== undefined
            ? prefs.defaultIntervalWindowStart
            : DEFAULT_INTERVAL_WINDOW_START,
        windowEndMin:
          prefs?.defaultIntervalWindowEnd !== undefined
            ? prefs.defaultIntervalWindowEnd
            : DEFAULT_INTERVAL_WINDOW_END,
        priority: 0,
        noteId: null
      })
      setQuickInput('')
      setIgnoreNaturalTime(false)
      onToast(`已设间隔提醒 · 每隔 ${parsed.intervalMinutes} 分钟`, 'success')
      return
    }
    await window.api.createReminder({
      title: parsed?.remindAt ? parsed.cleanTitle : raw,
      mode: parsed?.remindAt ? 'scheduled' : 'todo',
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
      await window.api.updateReminder(editingItem.id, payload)
      onToast('提醒已更新', 'success')
    } else {
      await window.api.createReminder({
        ...payload,
        detail: payload.detail || undefined,
        noteId: payload.noteId ?? null
      })
      setQuickInput('')
      onToast(
        payload.mode === 'interval' && payload.intervalMinutes
          ? `已设间隔提醒 · 每隔 ${payload.intervalMinutes} 分钟`
          : payload.remindAt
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
        pageGuide={PAGE_GUIDES.reminders}
        subtitle={
          summary ? `${summary.title} · 今日已完成 ${summary.completedTodayCount} 项` : undefined
        }
        icon={<Bell className="w-4 h-4" strokeWidth={1.75} />}
        size="lg"
        heightClass="h-[min(660px,84vh)]"
        headerExtra={
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="xs"
              title="发送测试提醒通知"
              icon={<BellRing className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                void window.api.testNotification()
                onToast('已发送测试请求', 'info')
              }}
            >
              <span className="mv-header-extra-label">测试提醒</span>
            </Button>
            <Button
              variant="secondary"
              size="xs"
              title="打开今日日记"
              icon={<CalendarDays className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                onClose()
                onOpenDailyNote()
              }}
            >
              <span className="mv-header-extra-label">今日日记</span>
            </Button>
            <Button
              variant="primary"
              size="xs"
              title="打开桌面小工具"
              icon={<PictureInPicture2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => {
                void window.api.openWidget()
                onClose()
              }}
            >
              <span className="mv-header-extra-label">桌面小工具</span>
            </Button>
          </div>
        }
      >
        <div className="p-5 space-y-4 overflow-y-auto mv-thin-scroll flex-1 bg-list/60">
          {/* Elevated Apple Capture Card */}
          <div className="rounded-xl bg-elevated shadow-card border border-separator focus-within:border-accent p-3 space-y-2 transition-[border-color,box-shadow]">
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
              placeholder="添加待办，如「明早9点 开会」「每隔45分钟 喝水」…"
              className="w-full px-1 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none select-text"
            />

            {naturalParsed && (naturalParsed.remindAt || naturalParsed.mode === 'interval') && (
              <div className="px-2.5 py-1 rounded-xl bg-accent-soft text-accent text-caption font-medium inline-flex flex-wrap max-w-full items-center gap-x-1.5 gap-y-0.5">
                <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                {naturalParsed.mode === 'interval' && naturalParsed.intervalMinutes ? (
                  <span>
                    自动识别：每隔 {naturalParsed.intervalMinutes} 分钟
                    {naturalParsed.remindAt
                      ? ` · 首次 ${formatFriendlyRemindTime(naturalParsed.remindAt)}`
                      : ''}
                  </span>
                ) : (
                  <>
                    <span>
                      自动识别：
                      {naturalParsed.remindAt
                        ? formatFriendlyRemindTime(naturalParsed.remindAt)
                        : ''}
                    </span>
                    {naturalParsed.repeatRule !== 'none' && (
                      <span>· {REPEAT_LABELS[naturalParsed.repeatRule]}</span>
                    )}
                  </>
                )}
                <span className="text-secondary font-normal break-words">（{naturalParsed.cleanTitle}）</span>
                <IconButton size="xs"
                  type="button"
                  label="忽略自动识别的时间"

                  onClick={() => setIgnoreNaturalTime(true)}
                  className="ml-0.5"
                >
                  <X className="w-3 h-3" strokeWidth={2} />
                </IconButton>
              </div>
            )}

            <div className="pt-2 border-t border-separator/60 flex items-center justify-between gap-2">
              <Button variant="secondary" size="sm"
                type="button"
                data-guide-target="new-reminder"
                onClick={() => {
                  setEditingItem(null)
                  setPrefillTitle(quickInput.trim())
                  setEditorOpen(true)
                }}
              >
                <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>设置时间与详情</span>
              </Button>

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
            <span className="text-caption text-tertiary">点击条目编辑详情</span>
          </div>

          {/* Reminders List */}
          <div className="space-y-2 min-h-[280px]">
            {!loaded && filtered.length === 0 ? (
              <div className="py-10 text-center text-footnote text-tertiary">正在加载提醒…</div>
            ) : filtered.length === 0 ? (
              <div className="py-10 text-center text-footnote text-tertiary">
                {filter === 'pending'
                  ? '暂无待办，在上方输入即可添加'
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
                    className={`group relative px-3.5 py-2.5 rounded-xl transition-[color,background-color,border-color,box-shadow,transform,opacity] flex items-start gap-2.5 ${
                      overdue
                        ? 'bg-elevated border border-danger/30 border-l-[3px] border-l-danger shadow-card'
                        : 'bg-elevated border border-separator hover:border-accent/40 shadow-card'
                    }`}
                  >
                    <Checkbox aria-label={item.isDone ? '标为未完成' : '标为已完成'} checked={item.isDone} onChange={() => void window.api.toggleReminderDone(item.id)} className="mt-0.5 shrink-0" />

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
                          className={`text-body leading-snug break-words ${
                            item.isDone ? 'line-through text-tertiary' : 'text-primary font-medium'
                          }`}
                        >
                          {item.title}
                        </span>
                      </div>
                      {item.detail && (
                        <div className="text-caption text-secondary leading-snug break-words">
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
                            className={`inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-caption leading-none tabular-nums ${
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
                        {(item.mode === 'interval' || item.repeatRule !== 'none') && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                            <Repeat className="w-2.5 h-2.5" strokeWidth={1.75} />
                            <span>{formatReminderRuleBadge(item)}</span>
                          </span>
                        )}
                        {item.noteId && (
                          <Button variant="link" size="sm"
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onOpenNote(item.noteId!)
                              onClose()
                            }}
                          >
                            打开关联笔记 →
                          </Button>
                        )}
                        {overdue && (
                          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <Button variant="secondary" size="xs"
                              type="button"
                              onClick={() => {
                                void window.api.snoozeReminder(item.id, 5)
                                onToast('已延后 5 分钟再提醒', 'info')
                              }}
                            >
                              +5分
                            </Button>
                            <Button variant="secondary" size="xs"
                              type="button"
                              onClick={() => {
                                void window.api.snoozeReminder(item.id, 15)
                                onToast('已延后 15 分钟再提醒', 'info')
                              }}
                            >
                              +15分
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-md bg-elevated/95 border border-separator/80 shadow-xs p-0.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity">
                      {!item.isDone && (
                        <IconButton size="xs"
                          type="button"
                          label="编辑提醒"
                          onClick={() => {
                            setEditingItem(item)
                            setEditorOpen(true)
                          }}
                        >
                          <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      )}
                      <IconButton size="xs" danger
                        type="button"
                        label="删除提醒"
                        onClick={() => void window.api.deleteReminder(item.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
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
