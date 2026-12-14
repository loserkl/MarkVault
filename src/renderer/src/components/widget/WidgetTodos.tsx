// 快速添加支持自然语言与「时间 / 每隔…」直达，列表按到期与周期状态分组。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, BellPlus, ChevronDown, EyeOff, FileText, Plus, X, CalendarClock, Repeat } from 'lucide-react'
import type { NoteTaskItem, ReminderItem, ReminderMode, ReminderRepeatRule } from '@shared/types'
import { formatNaturalIntervalSummary, parseNaturalReminderInput } from '@shared/naturalTime'
import {
  DEFAULT_INTERVAL_DAYS,
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_INTERVAL_WINDOW_END,
  DEFAULT_INTERVAL_WINDOW_START
} from '@shared/reminderSchedule'
import { Button, Card, Checkbox, EmptyState, FilterChip, Icon, IconButton, TextField } from '../../ui'
import { usePref } from '../../utils/prefs'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { ReminderRow } from './ReminderRow'
import type { WidgetController } from './useWidget'

export interface ReminderDraft {
  item?: ReminderItem
  title?: string
  detail?: string
  noteId?: string | null
  mode?: ReminderMode
  remindAt?: number | null
  repeatRule?: ReminderRepeatRule
  intervalMinutes?: number | null
  fromQuick?: boolean
}
export interface QuickReminderInput {
  text: string
  ignoreNatural: boolean
  pickedTime: number | null
}
export const emptyQuickReminder: QuickReminderInput = { text: '', ignoreNatural: false, pickedTime: null }
interface Props {
  controller: WidgetController
  openDraft: (draft: ReminderDraft) => void
  inputRef: React.RefObject<HTMLInputElement | null>
  quickDraft: QuickReminderInput
  setQuickDraft: React.Dispatch<React.SetStateAction<QuickReminderInput>>
  saving: boolean
  setSaving: (saving: boolean) => void
}

export function WidgetTodos({ controller, openDraft, inputRef, quickDraft, setQuickDraft, saving, setSaving }: Props) {
  const {
    reminders,
    noteTasks,
    now,
    summary,
    prefs,
    vaultPath,
    reload,
    report,
    toast,
    run,
    noteTaskScope,
    muteTaskNote,
    unmuteTaskNote
  } = controller
  const { text: quick, ignoreNatural: ignored, pickedTime } = quickDraft
  const refocusAfterSave = useRef(false)
  const savingRef = useRef(false)
  const compositionEndAtRef = useRef(0)
  useEffect(() => {
    if (!saving && refocusAfterSave.current) {
      refocusAfterSave.current = false
      inputRef.current?.focus()
    }
  }, [saving, inputRef])
  const setPickedTime = (value: number | null) => setQuickDraft((previous) => ({ ...previous, pickedTime: value }))
  const [completedOpen, setCompletedOpen] = usePref('widgetCompletedOpen')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [noteTasksOpen, setNoteTasksOpen] = usePref('widgetNoteTasksOpen')
  const busyRef = useRef(new Set<string>())
  const [busy, setBusy] = useState(new Set<string>())
  const busyTaskRef = useRef(new Set<string>())
  const [busyTasks, setBusyTasks] = useState(new Set<string>())
  const natural = useMemo(
    () => (ignored || !quick.trim() ? null : parseNaturalReminderInput(quick, now)),
    [ignored, quick, now]
  )
  const suggestedTime = pickedTime ?? natural?.remindAt ?? null
  const isNaturalInterval = Boolean(!pickedTime && natural?.mode === 'interval' && natural.intervalMinutes)

  const pickQuickPreset = (kind: '15m' | '30m' | '1h' | 'tomorrow') => {
    const d = new Date()
    if (kind === '15m') setPickedTime(Date.now() + 15 * 60_000)
    else if (kind === '30m') setPickedTime(Date.now() + 30 * 60_000)
    else if (kind === '1h') setPickedTime(Date.now() + 60 * 60_000)
    else {
      d.setDate(d.getDate() + 1)
      d.setHours(9, 0, 0, 0)
      setPickedTime(d.getTime())
    }
    inputRef.current?.focus()
  }

  const openTimeEditor = () => {
    openDraft({
      title: natural?.matchedText ? natural.cleanTitle || quick : quick,
      mode: isNaturalInterval ? 'interval' : 'scheduled',
      remindAt: suggestedTime,
      repeatRule: natural?.repeatRule,
      intervalMinutes: isNaturalInterval ? natural?.intervalMinutes ?? null : null,
      fromQuick: true
    })
  }

  const openIntervalEditor = () => {
    openDraft({
      title: natural?.matchedText ? natural.cleanTitle || quick : quick,
      mode: 'interval',
      intervalMinutes: isNaturalInterval
        ? natural?.intervalMinutes ?? prefs.defaultIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES
        : prefs.defaultIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
      fromQuick: true
    })
  }

  const save = async () => {
    if (!quick.trim() || saving || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      if (isNaturalInterval && natural?.intervalMinutes) {
        const useExplicitWindow = natural.windowStartMin !== undefined && natural.windowEndMin !== undefined
        const explicitStartNoWindow = Boolean(natural.startLabel) && !useExplicitWindow
        const winStart = useExplicitWindow
          ? natural.windowStartMin ?? null
          : explicitStartNoWindow
            ? null
            : prefs.defaultIntervalWindowStart !== undefined
              ? prefs.defaultIntervalWindowStart
              : DEFAULT_INTERVAL_WINDOW_START
        const winEnd = useExplicitWindow
          ? natural.windowEndMin ?? null
          : explicitStartNoWindow
            ? null
            : prefs.defaultIntervalWindowEnd !== undefined
              ? prefs.defaultIntervalWindowEnd
              : DEFAULT_INTERVAL_WINDOW_END
        await window.api.createReminder(
          {
            title: natural.cleanTitle || quick.trim(),
            mode: 'interval',
            remindAt: natural.remindAt,
            anchorAt: natural.anchorAt ?? natural.remindAt,
            intervalMinutes: natural.intervalMinutes,
            intervalDays: natural.intervalDays ?? prefs.defaultIntervalDays ?? DEFAULT_INTERVAL_DAYS,
            windowStartMin: winStart,
            windowEndMin: winEnd,
            priority: 0
          },
          vaultPath ?? undefined
        )
        toast({ kind: 'success', message: `已设提醒 · ${formatNaturalIntervalSummary(natural)}` })
      } else {
        await window.api.createReminder(
          {
            title: natural?.remindAt ? natural.cleanTitle || quick.trim() : quick.trim(),
            mode: suggestedTime !== null ? 'scheduled' : 'todo',
            remindAt: suggestedTime,
            repeatRule: suggestedTime ? natural?.repeatRule ?? 'none' : 'none',
            priority: 0
          },
          vaultPath ?? undefined
        )
        toast({ kind: 'success', message: suggestedTime !== null ? '已添加提醒' : '已添加待办' })
      }
      setQuickDraft(emptyQuickReminder)
      await reload()
      refocusAfterSave.current = true
    } catch (error) {
      report('添加提醒', error)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const mutate = useCallback(
    async (item: ReminderItem, operation: string, action: () => Promise<void>) => {
      if (busyRef.current.has(item.id)) return
      busyRef.current.add(item.id)
      setBusy(new Set(busyRef.current))
      try {
        await action()
        await reload()
      } catch (error) {
        report(operation, error)
      } finally {
        busyRef.current.delete(item.id)
        setBusy(new Set(busyRef.current))
      }
    },
    [reload, report]
  )

  const toggle = useCallback(
    (item: ReminderItem) =>
      void mutate(item, '更新提醒', async () => {
        await window.api.toggleReminderDone(item.id, !item.isDone, vaultPath ?? undefined)
        if (item.mode === 'interval' && !item.isDone) {
          toast({ kind: 'success', message: '本次已完成，后续间隔提醒将继续' })
        }
      }),
    [mutate, toast, vaultPath]
  )

  const togglePause = useCallback(
    (item: ReminderItem) =>
      void mutate(item, item.isPaused ? '恢复提醒' : '暂停提醒', async () => {
        await window.api.setReminderPaused(item.id, !item.isPaused, vaultPath ?? undefined)
        toast({ kind: 'info', message: item.isPaused ? '已恢复间隔提醒' : '已暂停间隔提醒' })
      }),
    [mutate, toast, vaultPath]
  )

  const snooze = useCallback(
    (item: ReminderItem, minutes: number) =>
      void mutate(item, '稍后提醒', async () => {
        const res = await window.api.snoozeReminderWithResult(item.id, minutes, {
          vaultPath: vaultPath ?? undefined,
          scheduleVersion: item.scheduleVersion
        })
        toast({ kind: 'success', message: res.message })
      }),
    [mutate, toast, vaultPath]
  )

  const remove = useCallback(
    (item: ReminderItem) =>
      void mutate(item, '删除提醒', async () => {
        if (!(await window.api.deleteReminder(item.id, vaultPath ?? undefined))) return
        toast({
          kind: 'info',
          message: '已删除提醒',
          action: {
            label: '撤销',
            onClick: () =>
              void run(
                '恢复提醒',
                async () => {
                  if (!(await window.api.restoreReminder(item.id, vaultPath ?? undefined))) {
                    throw new Error('提醒已经恢复或已不存在')
                  }
                  await reload()
                },
                '已恢复提醒'
              )
          }
        })
      }),
    [mutate, reload, toast, run, vaultPath]
  )

  const edit = useCallback((item: ReminderItem) => openDraft({ item }), [openDraft])
  const openNote = useCallback(
    (id: string) => void run('打开笔记', () => window.api.showMainWindow(id)),
    [run]
  )
  const toggleNoteTask = useCallback(
    async (task: NoteTaskItem) => {
      const key = `${task.noteId}:${task.lineIndex}`
      if (busyTaskRef.current.has(key)) return
      busyTaskRef.current.add(key)
      setBusyTasks(new Set(busyTaskRef.current))
      try {
        const updated = await window.api.toggleNoteTaskLine(task.noteId, task.lineIndex)
        if (!updated) {
          toast({ kind: 'info', message: '该行内容已变更，已同步最新列表' })
        } else {
          toast({ kind: 'success', message: '已完成并同步写回原笔记' })
        }
        await reload(0)
      } catch (error) {
        report('完成笔记待办', error)
      } finally {
        busyTaskRef.current.delete(key)
        setBusyTasks(new Set(busyTaskRef.current))
      }
    },
    [reload, report, toast]
  )

  const { pending, groups, completed, historical, dayStartMs } = useMemo(() => {
    const dayStart = new Date(now)
    dayStart.setHours(0, 0, 0, 0)
    const tomorrow = new Date(dayStart)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const afterTomorrow = new Date(tomorrow)
    afterTomorrow.setDate(afterTomorrow.getDate() + 1)
    const tomorrowMs = tomorrow.getTime()
    const afterTomorrowMs = afterTomorrow.getTime()
    const dayStartMs = dayStart.getTime()
    const due: ReminderItem[] = []
    const today: ReminderItem[] = []
    const nextDay: ReminderItem[] = []
    const later: ReminderItem[] = []
    const paused: ReminderItem[] = []
    const completed: ReminderItem[] = []
    const historical: ReminderItem[] = []
    for (const item of reminders) {
      if (item.isDone) {
        const bucket =
          item.doneAt !== null && item.doneAt >= dayStartMs && item.doneAt < tomorrowMs
            ? completed
            : historical
        bucket.push(item)
      } else if (item.isPaused) {
        paused.push(item)
      } else if (item.remindAt !== null && item.remindAt <= now) {
        due.push(item)
      } else if (item.remindAt === null || item.remindAt < tomorrowMs) {
        today.push(item)
      } else if (item.remindAt < afterTomorrowMs) {
        nextDay.push(item)
      } else {
        later.push(item)
      }
    }
    return {
      pending: due.length + today.length + nextDay.length + later.length + paused.length,
      groups: [
        { label: '已到期', items: due },
        { label: '今天', items: today },
        { label: '明天', items: nextDay },
        { label: '以后', items: later },
        { label: '已暂停', items: paused }
      ],
      completed,
      historical,
      dayStartMs
    }
  }, [reminders, now])

  const done = summary?.completedTodayCount ?? completed.length
  const total = done + groups[0].items.length + groups[1].items.length
  const progress = total ? Math.round((done / total) * 100) : 0
  const row = (item: ReminderItem) => (
    <ReminderRow
      key={item.id}
      item={item}
      now={
        !item.isDone && item.remindAt !== null && item.remindAt - now <= 300_000
          ? Math.min(item.remindAt, now)
          : dayStartMs
      }
      busy={busy.has(item.id)}
      onToggle={toggle}
      onTogglePause={togglePause}
      onEdit={edit}
      onDelete={remove}
      onSnooze={snooze}
      onOpenNote={openNote}
    />
  )

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 px-3 pt-3 pb-2 border-b border-separator">
        <Card className="mv-widget-capture">
          <div className="flex items-center gap-1.5">
            <TextField
              ref={inputRef}
              aria-label="快速添加待办"
              placeholder="添加待办，如：明早9点开会"
              className="min-w-0 flex-1"
              value={quick}
              disabled={saving}
              onChange={(event) => {
                const text = event.target.value
                setQuickDraft((previous) => ({ ...previous, text, ignoreNatural: false }))
              }}
              onCompositionEnd={() => {
                compositionEndAtRef.current = performance.now()
              }}
              onKeyDown={(event) => {
                if (
                  event.repeat ||
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229 ||
                  performance.now() - compositionEndAtRef.current < 90 ||
                  event.key !== 'Enter'
                ) {
                  return
                }
                event.preventDefault()
                event.metaKey || event.ctrlKey ? openTimeEditor() : void save()
              }}
            />
            <Button
              size="md"
              variant="primary"
              icon={<Icon as={Plus} size="sm" />}
              loading={saving}
              disabled={!quick.trim()}
              onClick={() => void save()}
            >
              添加
            </Button>
          </div>

          <div className="flex items-center gap-1 mt-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <FilterChip className="shrink-0" disabled={saving} onClick={openTimeEditor}>
              <CalendarClock size={12} strokeWidth={1.75} className="inline mr-1" />
              时间
            </FilterChip>
            <FilterChip className="shrink-0" disabled={saving} onClick={openIntervalEditor}>
              <Repeat size={12} strokeWidth={1.75} className="inline mr-1" />
              每隔…
            </FilterChip>
            <span className="h-3.5 w-px shrink-0 bg-separator mx-0.5" aria-hidden="true" />
            <FilterChip className="shrink-0" disabled={saving} onClick={() => pickQuickPreset('15m')}>
              15分后
            </FilterChip>
            <FilterChip className="shrink-0" disabled={saving} onClick={() => pickQuickPreset('30m')}>
              30分后
            </FilterChip>
            <FilterChip className="shrink-0" disabled={saving} onClick={() => pickQuickPreset('1h')}>
              1小时后
            </FilterChip>
            <FilterChip className="shrink-0" disabled={saving} onClick={() => pickQuickPreset('tomorrow')}>
              明早9点
            </FilterChip>
          </div>

          {(suggestedTime !== null || isNaturalInterval) && (
            <div className="flex min-w-0 items-center gap-1 mt-1.5">
              <Button
                variant="plain"
                size="xs"
                disabled={saving}
                pressed
                icon={<Icon as={isNaturalInterval ? Repeat : CalendarClock} size="xs" />}
                onClick={isNaturalInterval ? openIntervalEditor : openTimeEditor}
              >
                {isNaturalInterval && natural
                  ? formatNaturalIntervalSummary(natural)
                  : formatFriendlyRemindTime(suggestedTime!, now)}
              </Button>
              <IconButton
                label="清除提醒时间"
                size="xs"
                disabled={saving}
                onClick={() => setQuickDraft((previous) => ({ ...previous, pickedTime: null, ignoreNatural: true }))}
              >
                <Icon as={X} size="sm" />
              </IconButton>
            </div>
          )}
        </Card>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-3 space-y-3">
        {!pending && noteTasks.length === 0 && (
          <EmptyState
            compact
            icon={<Icon as={Bell} size="lg" />}
            title="暂无待办"
            description="输入内容回车添加，支持如「5分钟后每小时喝水」"
            actions={
              <Button
                variant="primary"
                size="lg"
                onClick={() => inputRef.current?.focus()}
                icon={<Icon as={Plus} size="sm" />}
              >
                新建待办
              </Button>
            }
          />
        )}
        {groups
          .filter((group) => group.items.length)
          .map((group) => (
            <section key={group.label} className="space-y-1">
              <h3 className="text-caption font-semibold text-tertiary px-1">
                {group.label} · {group.items.length}
              </h3>
              {group.items.map(row)}
            </section>
          ))}
        {noteTasks.length > 0 && (
          <section className="space-y-1">
            <Button
              variant="plain"
              size="xs"
              className="w-full justify-start"
              onClick={() => setNoteTasksOpen((value) => !value)}
            >
              <Icon as={ChevronDown} size="xs" className={noteTasksOpen ? '' : '-rotate-90'} />
              {noteTaskScope === 'today' ? '今日日记待办' : '笔记中的待办'}（{noteTasks.length}）
            </Button>
            {noteTasksOpen && (
              <div className="space-y-1">
                {noteTasks.map((task) => {
                  const key = `${task.noteId}:${task.lineIndex}`
                  const isBusy = busyTasks.has(key)
                  const titleLabel = task.noteTitle || '未命名笔记'
                  return (
                    <div
                      key={key}
                      className="group flex items-start gap-2 rounded-md border border-separator bg-window px-2.5 py-2 transition-colors hover:border-separator-strong"
                    >
                      <Checkbox
                        aria-label={`完成笔记待办 ${task.text}`}
                        checked={false}
                        disabled={isBusy}
                        onChange={() => void toggleNoteTask(task)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-body text-primary break-words leading-snug">{task.text}</p>
                        <Button
                          variant="link"
                          size="xs"
                          className="!px-0 !h-auto text-caption text-tertiary hover:text-accent max-w-full"
                          icon={<Icon as={FileText} size="xs" />}
                          onClick={() => openNote(task.noteId)}
                        >
                          <span className="truncate">{titleLabel}</span>
                        </Button>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <IconButton
                          size="xs"
                          label="设为定时提醒"
                          onClick={() =>
                            openDraft({
                              title: task.text.slice(0, 80),
                              detail: `来自笔记《${titleLabel}》`,
                              noteId: task.noteId,
                              remindAt: Date.now() + 30 * 60_000
                            })
                          }
                        >
                          <Icon as={BellPlus} size="sm" />
                        </IconButton>
                        <IconButton
                          size="xs"
                          label={`屏蔽《${titleLabel}》的待办`}
                          onClick={() => {
                            muteTaskNote(task.noteId)
                            toast({
                              kind: 'info',
                              message: `已隐藏《${titleLabel}》的待办`,
                              action: {
                                label: '撤销',
                                onClick: () => unmuteTaskNote(task.noteId)
                              }
                            })
                          }}
                        >
                          <Icon as={EyeOff} size="sm" />
                        </IconButton>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )}
        {(completed.length > 0 || historical.length > 0) && (
          <section className="space-y-1">
            <Button
              variant="plain"
              size="xs"
              className="w-full justify-start"
              onClick={() => setCompletedOpen((value) => !value)}
            >
              <Icon as={ChevronDown} size="xs" className={completedOpen ? '' : '-rotate-90'} />
              已完成（{completed.length}）
            </Button>
            {completedOpen && completed.map(row)}
            {completedOpen && historical.length > 0 && (
              <Button variant="link" onClick={() => setHistoryOpen((value) => !value)}>
                {historyOpen ? '收起历史记录' : '查看全部历史记录'}
              </Button>
            )}
            {completedOpen && historyOpen && historical.map(row)}
          </section>
        )}
      </div>

      <footer className="shrink-0 border-t border-separator px-4 py-2.5">
        {total > 0 ? (
          <>
            <div className="flex items-center justify-between text-footnote font-medium mb-1.5">
              <span>今日完成 {done}/{total}</span>
              <span className="tabular-nums text-secondary">{progress}%</span>
            </div>
            <div
              className="h-1 rounded-full bg-subtle overflow-hidden"
              role="progressbar"
              aria-label="今日待办进度"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full rounded-full bg-accent" style={{ width: `${progress}%` }} />
            </div>
          </>
        ) : (
          <div className="flex justify-between text-footnote text-tertiary">
            <span>今天暂无待办</span>
            <span>{pending} 项待处理</span>
          </div>
        )}
      </footer>
    </div>
  )
}
