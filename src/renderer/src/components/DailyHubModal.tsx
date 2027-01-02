import { PAGE_GUIDES } from '../data/pageGuides'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BellRing,
  CalendarDays,
  Check,
  CheckSquare,
  Clock,
  Flag,
  Link2,
  Pause,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Sparkles,
  Trash2
} from 'lucide-react'
import type { DailySummary, ReminderItem, ReminderMode } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { formatReminderRuleBadge } from '@shared/reminderSchedule'
import {
  Button,
  Checkbox,
  formatShortcut,
  IconButton,
  MenuItem,
  useDelayedLoading,
  MenuSeparator,
  PortalMenu,
  SegmentedControl,
  Sheet
} from '../ui'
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
  initialTitle?: string
  onClose: () => void
  onOpenNote: (noteId: string) => void
  onOpenDailyNote: () => void
  aiConfigured?: boolean
  onAiDailyReview?: () => void
  onAiWeeklyReport?: () => void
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
  initialTitle = '',
  onClose,
  onOpenNote,
  onOpenDailyNote,
  aiConfigured = false,
  onAiDailyReview,
  onAiWeeklyReport,
  onToast
}) => {
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [summary, setSummary] = useState<DailySummary | null>(null)
  const [loaded, setLoaded] = useState(false)
  const showInitialLoading = useDelayedLoading(!loaded)
  const [filter, setFilter] = useState<'pending' | 'done'>('pending')
  const [editingItem, setEditingItem] = useState<ReminderItem | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const lastSelectedIdRef = useRef<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    item: ReminderItem
    anchor: HTMLElement
    point: { x: number; y: number }
  } | null>(null)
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

  const refreshSeqRef = useRef(0)
  const savingRef = useRef(false)

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current
    try {
      const [list, sum] = await Promise.all([
        window.api.listReminders({ includeDone: true }),
        window.api.getDailySummary()
      ])
      if (refreshSeqRef.current !== seq) return
      setReminders(list)
      setSummary(sum)
      setLoaded(true)
    } catch (error) {
      if (refreshSeqRef.current !== seq) return
      setLoaded(true)
      onToast(
        `加载日常提醒失败：${error instanceof Error ? error.message : String(error)}`,
        'error'
      )
    }
  }, [onToast])

  useLayoutEffect(() => {
    if (!open) {
      setEditingItem(null)
      setPrefillTitle('')
      setPrefillRemindAt(null)
      setLinkCurrentOnCreate(false)
      return
    }
    setEditingItem(null)
    const customTitle = initialTitle.trim()
    if (customTitle) {
      const hasNaturalTime = Boolean(parseNaturalReminderInput(customTitle, Date.now())?.matchedText)
      setPrefillTitle(customTitle)
      setPrefillRemindAt(hasNaturalTime ? null : Date.now() + 60 * 60_000)
      setLinkCurrentOnCreate(Boolean(defaultLinkNote && activeNoteId))
    } else if (defaultLinkNote && activeNoteId) {
      setPrefillTitle(`跟进《${activeNoteTitle || '当前笔记'}》`)
      setPrefillRemindAt(Date.now() + 60 * 60_000)
      setLinkCurrentOnCreate(true)
    } else {
      setPrefillTitle('')
      setPrefillRemindAt(null)
      setLinkCurrentOnCreate(false)
    }
    setCreateResetKey((k) => k + 1)
  }, [open, defaultLinkNote, initialTitle, activeNoteId, activeNoteTitle])

  useEffect(() => {
    if (!open) {
      refreshSeqRef.current += 1
      return
    }
    void refresh()
    const off = window.api.onRemindersChanged(() => void refresh())
    return () => {
      refreshSeqRef.current += 1
      off()
    }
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

  const exitSelectMode = useCallback(() => {
    setSelectMode(false)
    setSelectedIds(new Set())
    lastSelectedIdRef.current = null
  }, [])

  const enterSelectWith = useCallback((id?: string) => {
    setSelectMode(true)
    if (id) {
      setSelectedIds(new Set([id]))
      lastSelectedIdRef.current = id
    } else {
      setSelectedIds(new Set())
      lastSelectedIdRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!open) {
      exitSelectMode()
      setContextMenu(null)
    }
  }, [exitSelectMode, open])

  useEffect(() => {
    if (!selectMode) return
    const valid = new Set(filtered.map((r) => r.id))
    setSelectedIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (valid.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [filtered, selectMode])

  const toggleSelectItem = useCallback(
    (item: ReminderItem, shiftKey: boolean) => {
      setSelectMode(true)
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (shiftKey && lastSelectedIdRef.current) {
          const fromIdx = filtered.findIndex((r) => r.id === lastSelectedIdRef.current)
          const toIdx = filtered.findIndex((r) => r.id === item.id)
          if (fromIdx >= 0 && toIdx >= 0) {
            const [lo, hi] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
            for (let i = lo; i <= hi; i++) next.add(filtered[i].id)
            return next
          }
        }
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      })
      lastSelectedIdRef.current = item.id
    },
    [filtered]
  )

  const handleBatchDelete = useCallback(async () => {
    if (batchBusy || selectedIds.size === 0) return
    const ids = [...selectedIds]
    setBatchBusy(true)
    try {
      let deleted = 0
      for (const id of ids) {
        if (await window.api.deleteReminder(id)) deleted++
      }
      exitSelectMode()
      await refresh()
      if (deleted > 0) onToast(`已删除 ${deleted} 条待办`, 'info')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '批量删除失败', 'error')
    } finally {
      setBatchBusy(false)
    }
  }, [batchBusy, exitSelectMode, onToast, refresh, selectedIds])

  const handleBatchComplete = useCallback(async () => {
    if (batchBusy || selectedIds.size === 0) return
    const ids = [...selectedIds]
    setBatchBusy(true)
    try {
      for (const id of ids) {
        await window.api.toggleReminderDone(id, filter !== 'done')
      }
      exitSelectMode()
      await refresh()
      onToast(filter === 'done' ? `已恢复 ${ids.length} 条待办` : `已完成 ${ids.length} 条待办`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '批量更新失败', 'error')
    } finally {
      setBatchBusy(false)
    }
  }, [batchBusy, exitSelectMode, filter, onToast, refresh, selectedIds])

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
      if (savingRef.current) return
      savingRef.current = true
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
        savingRef.current = false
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
        summary
          ? `${summary.title} · 今日已完成 ${summary.completedTodayCount} 项`
          : '管理今日待办、定时与重复提醒'
      }
      icon={<Bell className="w-4 h-4" strokeWidth={1.75} />}
      size="xl"
      widthClass="max-w-[860px]"
      heightClass="h-[min(650px,86vh)]"
      minWidth={680}
      minHeight={460}
      resizeStorageKey="mv:sheetSize:dailyHub"
      headerExtra={
        <div className="flex items-center gap-1.5">
          {aiConfigured && onAiDailyReview && (
            <Button
              variant="secondary"
              size="sm"
              title="让 AI 汇总今日日记与待办生成回顾"
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={() => {
                onClose()
                onAiDailyReview()
              }}
            >
              <span className="mv-header-extra-label">今日回顾</span>
            </Button>
          )}
          {aiConfigured && onAiWeeklyReport && (
            <Button
              variant="secondary"
              size="sm"
              title="汇总近 7 天笔记与日记生成周报"
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={() => {
                onClose()
                onAiWeeklyReport()
              }}
            >
              <span className="mv-header-extra-label">七日周报</span>
            </Button>
          )}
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
        <div className="w-[45%] min-w-[270px] flex flex-col min-h-0 border-r border-separator bg-sidebar">
          <div className="shrink-0 h-11 px-4 border-b border-hairline flex items-center justify-between gap-2 bg-chrome">
            <SegmentedControl<'pending' | 'done'>
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'pending', label: `待办 (${pendingCount})` },
                { value: 'done', label: `已完成 (${doneCount})` }
              ]}
            />
            <div className="flex items-center gap-1 shrink-0">
              {filtered.length >= 2 && (
                <Button
                  variant={selectMode ? 'secondary' : 'plain'}
                  size="xs"
                  onClick={() => (selectMode ? exitSelectMode() : enterSelectWith())}
                >
                  {selectMode ? '取消多选' : '多选'}
                </Button>
              )}
              {editingItem && !selectMode && (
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
          </div>

          <div key={filter} className="mv-fade-in flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 space-y-2">
            {!loaded && filtered.length === 0 ? (
              showInitialLoading ? (
                <div className="py-12 text-center text-footnote text-tertiary">正在加载提醒…</div>
              ) : (
                <div className="py-12 min-h-[80px]" aria-busy="true" />
              )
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
                const selected = selectMode ? selectedIds.has(item.id) : !item.isDone && editingItem?.id === item.id
                const countdown =
                  !item.isDone && item.remindAt !== null
                    ? formatReminderCountdown(item.remindAt, now)
                    : null
                return (
                  <div
                    key={item.id}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      setContextMenu({
                        item,
                        anchor: event.currentTarget,
                        point: { x: event.clientX, y: event.clientY }
                      })
                    }}
                    onClick={(event) => {
                      if (selectMode || event.metaKey || event.ctrlKey || event.shiftKey) {
                        event.preventDefault()
                        toggleSelectItem(item, event.shiftKey)
                      }
                    }}
                    className={`group relative px-3 py-2.5 rounded-xl transition-[color,background-color,border-color,box-shadow] flex items-start gap-2.5 ${
                      selectMode ? 'cursor-pointer select-none' : ''
                    } ${
                      selected
                        ? selectMode
                          ? 'bg-accent-soft/50 border border-accent/60 shadow-card'
                          : 'bg-elevated border border-accent ring-1 ring-accent/25 shadow-card'
                        : overdue
                          ? 'bg-elevated border border-danger/30 border-l-[3px] border-l-danger shadow-card'
                          : 'bg-elevated border border-separator hover:border-accent/40 shadow-card'
                    }`}
                  >
                    <div
                      className="mt-0.5 shrink-0"
                      onClick={(event) => {
                        if (selectMode) event.stopPropagation()
                      }}
                    >
                      <Checkbox
                        aria-label={
                          selectMode
                            ? `${selected ? '取消选择' : '选择'}提醒 ${item.title}`
                            : item.isDone
                              ? '标为未完成'
                              : '标为已完成'
                        }
                        checked={selectMode ? selected : item.isDone}
                        disabled={batchBusy}
                        onChange={() => {
                          if (selectMode) toggleSelectItem(item, false)
                          else void window.api.toggleReminderDone(item.id)
                        }}
                      />
                    </div>

                    <div
                      onClick={(event) => {
                        if (selectMode || event.metaKey || event.ctrlKey || event.shiftKey) return
                        if (!item.isDone) {
                          setEditingItem(item)
                        }
                      }}
                      className={`min-w-0 flex-1 space-y-1 ${selectMode || !item.isDone ? 'cursor-pointer' : ''}`}
                    >
                      <div className={`flex items-start gap-1.5 ${selectMode ? '' : 'pr-8'}`}>
                        {item.priority === 1 && !item.isDone && (
                          <Flag
                            className="w-3.5 h-3.5 mt-0.5 text-warning fill-current shrink-0"
                            strokeWidth={2}
                          />
                        )}
                        <span
                          className={`text-body leading-snug break-words line-clamp-2 ${
                            item.isDone ? 'line-through text-tertiary' : 'text-primary font-medium'
                          }`}
                        >
                          {item.title}
                        </span>
                      </div>
                      {item.detail && (
                        <div
                          className={`text-caption text-secondary leading-snug whitespace-pre-line break-words line-clamp-3 ${
                            selectMode ? '' : 'pr-8'
                          }`}
                        >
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

                    {!selectMode && (
                      <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-md bg-elevated/95 border border-separator/80 shadow-xs p-0.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity">
                        <IconButton
                          size="xs"
                          danger
                          type="button"
                          label="删除提醒"
                          onClick={(event) => {
                            event.stopPropagation()
                            void window.api.deleteReminder(item.id)
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>

          {selectMode && (
            <div className="shrink-0 px-3.5 py-2.5 border-t border-separator/80 bg-chrome/60 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Button
                  variant="plain"
                  size="xs"
                  onClick={() => {
                    const allSelected = filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id))
                    setSelectedIds(allSelected ? new Set() : new Set(filtered.map((r) => r.id)))
                  }}
                >
                  {filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id)) ? '全不选' : '全选'}
                </Button>
                <span className="text-caption text-secondary tabular-nums">已选 {selectedIds.size}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={batchBusy || selectedIds.size === 0}
                  onClick={() => void handleBatchComplete()}
                >
                  {filter === 'done' ? '恢复' : '完成'}
                </Button>
                <Button
                  variant="danger"
                  size="xs"
                  loading={batchBusy}
                  disabled={selectedIds.size === 0}
                  icon={<Trash2 className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => void handleBatchDelete()}
                >
                  删除{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
                </Button>
              </div>
            </div>
          )}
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
          <div className="shrink-0 h-11 px-4 border-b border-hairline flex items-center justify-between gap-2 bg-chrome">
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

      <PortalMenu
        open={Boolean(contextMenu)}
        anchorEl={contextMenu?.anchor ?? null}
        point={contextMenu?.point}
        widthClass="w-44"
        onClose={() => setContextMenu(null)}
      >
        {contextMenu && (() => {
          const item = contextMenu.item
          const isInterval = item.mode === 'interval'
          return (
            <>
              <MenuItem
                icon={item.isDone ? <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Check className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label={item.isDone ? '恢复未完成' : isInterval ? '本次完成' : '标为已完成'}
                onSelect={() => void window.api.toggleReminderDone(item.id, !item.isDone)}
              />
              {!item.isDone && (
                <MenuItem
                  icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="编辑"
                  onSelect={() => setEditingItem(item)}
                />
              )}
              {!item.isDone && !item.isPaused && (
                <>
                  <MenuItem
                    icon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    label="15 分钟后提醒"
                    onSelect={() => {
                      void window.api.snoozeReminder(item.id, 15)
                      onToast('已延后 15 分钟提醒', 'info')
                    }}
                  />
                  <MenuItem
                    icon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    label="1 小时后提醒"
                    onSelect={() => {
                      void window.api.snoozeReminder(item.id, 60)
                      onToast('已延后 1 小时提醒', 'info')
                    }}
                  />
                </>
              )}
              {isInterval && !item.isDone && (
                <MenuItem
                  icon={item.isPaused ? <Play className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Pause className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label={item.isPaused ? '恢复间隔提醒' : '暂停间隔提醒'}
                  onSelect={() => void window.api.setReminderPaused(item.id, !item.isPaused)}
                />
              )}
              {item.noteId && (
                <MenuItem
                  icon={<Link2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="打开关联笔记"
                  onSelect={() => {
                    onOpenNote(item.noteId!)
                    onClose()
                  }}
                />
              )}
              <MenuItem
                icon={<CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="多选管理"
                onSelect={() => enterSelectWith(item.id)}
              />
              <MenuSeparator />
              <MenuItem
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="删除"
                danger
                onSelect={() => void window.api.deleteReminder(item.id)}
              />
            </>
          )
        })()}
      </PortalMenu>
    </Sheet>
  )
}
