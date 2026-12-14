import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BellRing,
  CalendarDays,
  Clock,
  Flag,
  PictureInPicture2,
  Plus,
  Repeat,
  RotateCcw,
  Trash2
} from 'lucide-react'
import type { DailySummary, ReminderItem, ReminderMode } from '@shared/types'
import { formatReminderRuleBadge } from '@shared/reminderSchedule'
import { Button, Checkbox, formatShortcut, IconButton, SegmentedControl, Sheet } from '../ui'
import {
  formatFriendlyRemindTime,
  formatReminderCountdown,
  getReminderTickIntervalMs
} from './SmartTimePicker'
import {
  UnifiedReminderEditor,
  type ReminderDraftSavePayload
} from './UnifiedReminderEditor'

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

/**
 * Single-modal master-detail workbench for daily todos & scheduled/interval reminders.
 * Left pane lists pending/completed items; right pane keeps the unified create/edit form
 * permanently docked — eliminating nested popups and extra click hops.
 */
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
  const [editingItem, setEditingItem] = useState<ReminderItem | null>(null)
  const [prefillTitle, setPrefillTitle] = useState(() =>
    open && defaultLinkNote && activeNoteId ? `跟进《${activeNoteTitle || '当前笔记'}》` : ''
  )
  const [prefillRemindAt, setPrefillRemindAt] = useState<number | null>(() =>
    open && defaultLinkNote && activeNoteId ? Date.now() + 60 * 60_000 : null
  )
  const [linkCurrentOnCreate, setLinkCurrentOnCreate] = useState(() =>
    Boolean(open && defaultLinkNote && activeNoteId)
  )
  const [createResetKey, setCreateResetKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [canSubmit, setCanSubmit] = useState(false)
  const [activeMode, setActiveMode] = useState<ReminderMode>('todo')
  const [editorDirty, setEditorDirty] = useState(false)

  const editorControlsRef = useRef<{
    submit: () => void
    calendarOpen: boolean
    closeCalendar: () => void
  }>({
    submit: () => undefined,
    calendarOpen: false,
    closeCalendar: () => undefined
  })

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
      setEditingItem(null)
      setPrefillTitle('')
      setPrefillRemindAt(null)
      setLinkCurrentOnCreate(false)
      return
    }
    setEditingItem(null)
    if (defaultLinkNote && activeNoteId) {
      setPrefillTitle(`跟进《${activeNoteTitle || '当前笔记'}》`)
      setPrefillRemindAt(Date.now() + 60 * 60_000)
      setLinkCurrentOnCreate(true)
    } else {
      setPrefillTitle('')
      setPrefillRemindAt(null)
      setLinkCurrentOnCreate(false)
    }
    setCreateResetKey((k) => k + 1)
  }, [open, defaultLinkNote, activeNoteId, activeNoteTitle])

  useEffect(() => {
    if (!open) return
    void refresh()
    return window.api.onRemindersChanged(() => void refresh())
  }, [open, refresh])

  // Clear edit selection cleanly if the selected item is deleted or marked completed
  useEffect(() => {
    if (!editingItem) return
    const latest = reminders.find((r) => r.id === editingItem.id)
    if (!latest || latest.isDone) {
      setEditingItem(null)
      setCreateResetKey((k) => k + 1)
    } else if (latest.updatedAt !== editingItem.updatedAt) {
      setEditingItem(latest)
    }
  }, [reminders, editingItem])

  const pendingCount = useMemo(() => reminders.filter((r) => !r.isDone).length, [reminders])
  const doneCount = useMemo(() => reminders.filter((r) => r.isDone).length, [reminders])

  const filtered = useMemo(() => {
    return reminders.filter((r) => (filter === 'done' ? r.isDone : !r.isDone))
  }, [reminders, filter])

  const switchToCreate = useCallback(() => {
    setEditingItem(null)
    setPrefillTitle('')
    setPrefillRemindAt(null)
    setLinkCurrentOnCreate(false)
    setCreateResetKey((k) => k + 1)
  }, [])

  const handleEditorStateChange = useCallback(
    (state: {
      canSubmit: boolean
      mode: ReminderMode
      dirty: boolean
      submit: () => void
      calendarOpen: boolean
      closeCalendar: () => void
    }) => {
      setCanSubmit(state.canSubmit)
      setActiveMode(state.mode)
      setEditorDirty(state.dirty)
      editorControlsRef.current = {
        submit: state.submit,
        calendarOpen: state.calendarOpen,
        closeCalendar: state.closeCalendar
      }
    },
    []
  )

  const handleSaveFromEditor = useCallback(
    async (payload: ReminderDraftSavePayload) => {
      setSaving(true)
      try {
        if (editingItem) {
          await window.api.updateReminder(editingItem.id, payload)
          onToast('提醒已更新', 'success')
          setEditingItem(null)
          setPrefillTitle('')
          setPrefillRemindAt(null)
          setLinkCurrentOnCreate(false)
          setCreateResetKey((k) => k + 1)
        } else {
          await window.api.createReminder({
            ...payload,
            detail: payload.detail || undefined,
            noteId: payload.noteId ?? null
          })
          setFilter('pending')
          setPrefillTitle('')
          setPrefillRemindAt(null)
          setLinkCurrentOnCreate(false)
          setCreateResetKey((k) => k + 1)
          onToast(
            payload.mode === 'interval' && payload.intervalMinutes
              ? `已设间隔提醒 · 每隔 ${payload.intervalMinutes} 分钟`
              : payload.remindAt
                ? `已设提醒 · ${formatFriendlyRemindTime(payload.remindAt)}`
                : '已添加到日常待办',
            'success'
          )
        }
      } catch (error) {
        onToast(
          `保存提醒失败：${error instanceof Error ? error.message : String(error)}，请重试`,
          'error'
        )
      } finally {
        setSaving(false)
      }
    },
    [editingItem, onToast]
  )

  const handleRequestClose = useCallback(() => {
    if (editorControlsRef.current.calendarOpen) {
      editorControlsRef.current.closeCalendar()
      return
    }
    onClose()
  }, [onClose])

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

  const submitLabel = editingItem
    ? '保存修改'
    : activeMode === 'interval'
      ? '保存间隔提醒'
      : activeMode === 'scheduled'
        ? '保存定时提醒'
        : '添加待办'

  return (
    <Sheet
      open={open}
      onClose={handleRequestClose}
      title="日常待办与定时提醒"
      pageGuide={PAGE_GUIDES.reminders}
      subtitle={
        summary ? `${summary.title} · 今日已完成 ${summary.completedTodayCount} 项` : undefined
      }
      icon={<Bell className="w-4 h-4" strokeWidth={1.75} />}
      size="xl"
      widthClass="max-w-[860px]"
      heightClass="h-[min(650px,86vh)]"
      minWidth={680}
      minHeight={460}
      resizeStorageKey="mv:sheetSize:dailyHub"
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
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Pane: Pending / Completed List */}
        <div className="w-[45%] min-w-[270px] flex flex-col min-h-0 border-r border-separator bg-list/60">
          <div className="shrink-0 h-11 px-3.5 border-b border-separator/70 flex items-center justify-between gap-2 bg-chrome/40">
            <SegmentedControl<'pending' | 'done'>
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'pending', label: `待办 (${pendingCount})` },
                { value: 'done', label: `已完成 (${doneCount})` }
              ]}
            />
            {editingItem && (
              <Button
                variant="secondary"
                size="xs"
                icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={switchToCreate}
              >
                新建
              </Button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-2">
            {!loaded && filtered.length === 0 ? (
              <div className="py-12 text-center text-footnote text-tertiary">正在加载提醒…</div>
            ) : filtered.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-1.5">
                <div className="text-footnote text-secondary">
                  {filter === 'pending' ? '暂无待办事项' : '暂无已完成记录'}
                </div>
                <div className="text-caption text-tertiary">
                  {filter === 'pending'
                    ? '直接在右侧输入事项并回车，即可快速创建'
                    : '勾选完成后的待办会归档在这里'}
                </div>
              </div>
            ) : (
              filtered.map((item) => {
                const overdue = !item.isDone && item.remindAt !== null && item.remindAt <= now
                const selected = !item.isDone && editingItem?.id === item.id
                const countdown =
                  !item.isDone && item.remindAt !== null
                    ? formatReminderCountdown(item.remindAt, now)
                    : null
                return (
                  <div
                    key={item.id}
                    className={`group relative px-3 py-2.5 rounded-xl transition-[color,background-color,border-color,box-shadow] flex items-start gap-2.5 ${
                      selected
                        ? 'bg-elevated border border-accent ring-1 ring-accent/25 shadow-card'
                        : overdue
                          ? 'bg-elevated border border-danger/30 border-l-[3px] border-l-danger shadow-card'
                          : 'bg-elevated border border-separator hover:border-accent/40 shadow-card'
                    }`}
                  >
                    <Checkbox
                      aria-label={item.isDone ? '标为未完成' : '标为已完成'}
                      checked={item.isDone}
                      onChange={() => void window.api.toggleReminderDone(item.id)}
                      className="mt-0.5 shrink-0"
                    />

                    <div
                      onClick={() => {
                        if (!item.isDone) {
                          setEditingItem(item)
                        }
                      }}
                      className={`min-w-0 flex-1 space-y-1 ${item.isDone ? '' : 'cursor-pointer'}`}
                    >
                      <div className="flex items-start gap-1.5 pr-6">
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
                        <div className="text-caption text-secondary leading-snug break-words line-clamp-2">
                          {item.detail}
                        </div>
                      )}
                      <div className="flex items-center flex-wrap gap-1.5 text-caption">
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
                          <Button
                            variant="link"
                            size="sm"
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
                          <div
                            className="inline-flex items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Button
                              variant="secondary"
                              size="xs"
                              type="button"
                              onClick={() => {
                                void window.api.snoozeReminder(item.id, 5)
                                onToast('已延后 5 分钟再提醒', 'info')
                              }}
                            >
                              +5分
                            </Button>
                            <Button
                              variant="secondary"
                              size="xs"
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
                      <IconButton
                        size="xs"
                        danger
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

        {/* Right Pane: Always-Ready Inline Create / Edit Panel (Zero Nested Popups) */}
        <div
          data-guide-target="new-reminder"
          aria-label={editingItem ? '编辑提醒' : '新建提醒'}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
              e.preventDefault()
              editorControlsRef.current.submit()
            }
          }}
          className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden bg-window"
        >
          <div className="shrink-0 h-11 px-4 border-b border-separator/70 flex items-center justify-between gap-2 bg-chrome/40">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-footnote font-semibold text-primary shrink-0">
                {editingItem ? '编辑提醒' : '新建提醒'}
              </span>
              <span className="text-caption text-tertiary truncate">
                {editingItem ? editingItem.title : '支持自然语言，回车直接创建'}
              </span>
            </div>
            {editingItem ? (
              <Button
                variant="plain"
                size="xs"
                icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                onClick={switchToCreate}
              >
                切回新建
              </Button>
            ) : editorDirty ? (
              <Button
                variant="plain"
                size="xs"
                icon={<RotateCcw className="w-3 h-3" strokeWidth={1.75} />}
                onClick={switchToCreate}
              >
                重置
              </Button>
            ) : null}
          </div>

          <UnifiedReminderEditor
            open={open}
            layout="modal"
            resetKey={createResetKey}
            mode={editingItem ? 'edit' : 'create'}
            initialTitle={editingItem ? '' : prefillTitle}
            initialRemindAt={editingItem ? null : prefillRemindAt}
            editingItem={editingItem}
            activeNoteId={activeNoteId}
            activeNoteTitle={activeNoteTitle}
            defaultLinkNote={editingItem ? false : linkCurrentOnCreate}
            saving={saving}
            onStateChange={handleEditorStateChange}
            onSave={handleSaveFromEditor}
          />

          <div className="shrink-0 px-4 py-2.5 border-t border-separator/70 bg-chrome/30 flex items-center justify-between gap-2">
            <span className="text-caption text-tertiary tabular-nums">
              {formatShortcut('Mod+Enter')} 快速保存
            </span>
            <div className="flex items-center gap-2">
              {editingItem && (
                <Button size="sm" onClick={switchToCreate}>
                  取消编辑
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                loading={saving}
                disabled={!canSubmit}
                onClick={() => editorControlsRef.current.submit()}
              >
                {submitLabel}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Sheet>
  )
}
