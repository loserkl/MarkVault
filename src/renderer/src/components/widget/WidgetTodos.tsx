import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, ChevronDown, Plus, X, CalendarClock } from 'lucide-react'
import type { ReminderItem, ReminderRepeatRule } from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { Button, Card, EmptyState, FilterChip, Icon, IconButton, TextField } from '../../ui'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { ReminderRow } from './ReminderRow'
import type { WidgetController } from './useWidget'

export interface ReminderDraft {
  item?: ReminderItem
  title?: string
  remindAt?: number | null
  ignoreNatural?: boolean
  repeatRule?: ReminderRepeatRule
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

function sameDay(left: number, right: number) {
  return new Date(left).toDateString() === new Date(right).toDateString()
}
export function WidgetTodos({ controller, openDraft, inputRef, quickDraft, setQuickDraft, saving, setSaving }: Props) {
  const { reminders, now, summary, reload, report, toast, run } = controller
  const { text: quick, ignoreNatural: ignored, pickedTime } = quickDraft
  const refocusAfterSave = useRef(false)
  useEffect(() => {
    if (!saving && refocusAfterSave.current) {
      refocusAfterSave.current = false
      inputRef.current?.focus()
    }
  }, [saving, inputRef])
  const setPickedTime = (value: number | null) => setQuickDraft((previous) => ({ ...previous, pickedTime: value }))
  const [completedOpen, setCompletedOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const busyRef = useRef(new Set<string>())
  const [busy, setBusy] = useState(new Set<string>())
  const natural = useMemo(
    () => (ignored || !quick.trim() ? null : parseNaturalReminderInput(quick)),
    [ignored, quick]
  )
  const suggestedTime = pickedTime ?? natural?.remindAt ?? null
  const pickQuickPreset = (kind: '15m' | '1h' | 'tonight' | 'tomorrow') => {
    const d = new Date()
    if (kind === '15m') setPickedTime(Date.now() + 15 * 60_000)
    else if (kind === '1h') setPickedTime(Date.now() + 60 * 60_000)
    else if (kind === 'tonight') {
      d.setHours(20, 0, 0, 0)
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
      setPickedTime(d.getTime())
    } else {
      d.setDate(d.getDate() + 1)
      d.setHours(9, 0, 0, 0)
      setPickedTime(d.getTime())
    }
    inputRef.current?.focus()
  }
  const details = () => {
    openDraft({
      title: natural?.remindAt ? natural.cleanTitle || quick : quick,
      remindAt: suggestedTime,
      repeatRule: natural?.repeatRule,
      ignoreNatural: ignored,
      fromQuick: true
    })
  }
  const save = async () => {
    if (!quick.trim() || saving) return
    setSaving(true)
    try {
      await window.api.createReminder({
        title: natural?.remindAt ? natural.cleanTitle || quick.trim() : quick.trim(),
        remindAt: suggestedTime,
        repeatRule: suggestedTime ? natural?.repeatRule ?? 'none' : 'none',
        priority: 0
      })
      setQuickDraft(emptyQuickReminder)
      await reload()
      toast({ kind: 'success', message: '已添加待办' })
      refocusAfterSave.current = true
    } catch (error) {
      report('添加提醒', error)
    } finally {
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
        await window.api.toggleReminderDone(item.id, !item.isDone)
      }),
    [mutate]
  )
  const snooze = useCallback(
    (item: ReminderItem, minutes: number) =>
      void mutate(item, '稍后提醒', async () => {
        await window.api.snoozeReminder(item.id, minutes)
        toast({ kind: 'success', message: `将在 ${minutes} 分钟后提醒` })
      }),
    [mutate, toast]
  )
  const remove = useCallback(
    (item: ReminderItem) =>
      void mutate(item, '删除提醒', async () => {
        if (!(await window.api.deleteReminder(item.id))) return
        toast({
          kind: 'info',
          message: '已删除提醒',
          action: {
            label: '撤销',
            onClick: () =>
              void run(
                '恢复提醒',
                async () => {
                  const restored = await window.api.createReminder({
                    title: item.title,
                    detail: item.detail,
                    remindAt: item.remindAt,
                    repeatRule: item.repeatRule,
                    priority: item.priority,
                    noteId: item.noteId
                  })
                  if (item.isDone) await window.api.updateReminder(restored.id, { isDone: true })
                  await reload()
                },
                '已恢复提醒'
              )
          }
        })
      }),
    [mutate, reload, toast, run]
  )
  const edit = useCallback((item: ReminderItem) => openDraft({ item }), [openDraft])
  const openNote = useCallback(
    (id: string) => void run('打开笔记', () => window.api.showMainWindow(id)),
    [run]
  )
  // Quantize reminder buckets to 15s so 1s focus countdown ticks don't re-sort or re-render every ReminderRow
  const nowBucket = Math.floor(now / 15_000) * 15_000
  const minuteBucket = Math.floor(now / 60_000) * 60_000
  const { active, groups, completed, historical } = useMemo(() => {
    const dayStart = new Date(nowBucket)
    dayStart.setHours(0, 0, 0, 0)
    const tomorrow = new Date(dayStart)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const afterTomorrow = new Date(tomorrow)
    afterTomorrow.setDate(afterTomorrow.getDate() + 1)
    const tomorrowMs = tomorrow.getTime()
    const afterTomorrowMs = afterTomorrow.getTime()
    const active = reminders
      .filter((item) => !item.isDone)
      .sort((a, b) => (a.remindAt ?? Infinity) - (b.remindAt ?? Infinity))
    return {
      active,
      groups: [
        { label: '已到期', items: active.filter((item) => item.remindAt !== null && item.remindAt <= nowBucket) },
        {
          label: '今天',
          items: active.filter(
            (item) => item.remindAt === null || (item.remindAt > nowBucket && item.remindAt < tomorrowMs)
          )
        },
        {
          label: '明天',
          items: active.filter(
            (item) =>
              item.remindAt !== null &&
              item.remindAt >= tomorrowMs &&
              item.remindAt < afterTomorrowMs
          )
        },
        {
          label: '以后',
          items: active.filter((item) => item.remindAt !== null && item.remindAt >= afterTomorrowMs)
        }
      ],
      completed: reminders.filter((item) => item.isDone && item.doneAt && sameDay(item.doneAt, nowBucket)),
      historical: reminders.filter((item) => item.isDone && (!item.doneAt || !sameDay(item.doneAt, nowBucket)))
    }
  }, [reminders, nowBucket])
  const done = summary?.completedTodayCount ?? completed.length
  const total = done + groups[0].items.length + groups[1].items.length
  const progress = total ? Math.round((done / total) * 100) : 0
  const row = (item: ReminderItem) => (
    <ReminderRow
      key={item.id}
      item={item}
      now={
        item.remindAt && !item.isDone && item.remindAt > nowBucket && item.remindAt - nowBucket < 86_400_000
          ? nowBucket
          : minuteBucket
      }
      busy={busy.has(item.id)}
      onToggle={toggle}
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
          <div className="flex items-center gap-2">
            <TextField
              ref={inputRef}
              aria-label="快速添加待办"
              placeholder="输入待办，例如明天9点开会"
              className="min-w-0 flex-1"
              value={quick}
              disabled={saving}
              onChange={(event) => {
                const text = event.target.value
                setQuickDraft((previous) => ({ ...previous, text, ignoreNatural: false }))
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.key !== 'Enter') return
                event.preventDefault()
                event.metaKey || event.ctrlKey ? details() : void save()
              }}
            />
            <Button size="md" variant="primary" icon={<Icon as={Plus} size="sm" />} loading={saving} disabled={!quick.trim()} onClick={() => void save()}>
              添加
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1 mt-2">
            {suggestedTime !== null ? (
              <div className="flex min-w-0 items-center gap-1">
                <Button
                  variant="plain"
                  size="xs"
                  disabled={saving}
                  pressed
                  icon={<Icon as={CalendarClock} size="xs" />}
                  onClick={details}
                >
                  {formatFriendlyRemindTime(suggestedTime, now)}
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
            ) : (
              <>
                <Icon as={CalendarClock} size="xs" className="text-tertiary shrink-0" />
                <FilterChip disabled={saving} onClick={() => pickQuickPreset('15m')}>15分钟</FilterChip>
                <FilterChip disabled={saving} onClick={() => pickQuickPreset('1h')}>1小时</FilterChip>
                <FilterChip disabled={saving} onClick={() => pickQuickPreset('tonight')}>{new Date(now).getHours() >= 20 ? '明晚' : '今晚'}</FilterChip>
                <FilterChip disabled={saving} onClick={() => pickQuickPreset('tomorrow')}>明早</FilterChip>
              </>
            )}
            <Button variant="plain" size="xs" className="ml-auto" disabled={saving} onClick={details}>
              详情
            </Button>
          </div>
        </Card>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-3 space-y-3">
        {!active.length && (
          <EmptyState
            compact
            icon={<Icon as={Bell} size="lg" />}
            title="暂无待办"
            description="在上方输入内容后直接添加"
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
            <span>{active.length} 项待处理</span>
          </div>
        )}
      </footer>
    </div>
  )
}
