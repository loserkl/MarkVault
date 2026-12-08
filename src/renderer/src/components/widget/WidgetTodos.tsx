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
  detail?: string
  remindAt?: number | null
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

export function WidgetTodos({ controller, openDraft, inputRef, quickDraft, setQuickDraft, saving, setSaving }: Props) {
  const { reminders, now, summary, vaultPath, reload, report, toast, run } = controller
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
      }, vaultPath ?? undefined)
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
        await window.api.toggleReminderDone(item.id, !item.isDone, vaultPath ?? undefined)
      }),
    [mutate, vaultPath]
  )
  const snooze = useCallback(
    (item: ReminderItem, minutes: number) =>
      void mutate(item, '稍后提醒', async () => {
        await window.api.snoozeReminder(item.id, minutes, vaultPath ?? undefined)
        toast({ kind: 'success', message: `将在 ${minutes} 分钟后提醒` })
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
    const completed: ReminderItem[] = []
    const historical: ReminderItem[] = []
    for (const item of reminders) {
      if (item.isDone) {
        const bucket = item.doneAt !== null && item.doneAt >= dayStartMs && item.doneAt < tomorrowMs
          ? completed : historical
        bucket.push(item)
      } else if (item.remindAt !== null && item.remindAt <= now) due.push(item)
      else if (item.remindAt === null || item.remindAt < tomorrowMs) today.push(item)
      else if (item.remindAt < afterTomorrowMs) nextDay.push(item)
      else later.push(item)
    }
    return {
      pending: due.length + today.length + nextDay.length + later.length,
      groups: [
        { label: '已到期', items: due },
        { label: '今天', items: today },
        { label: '明天', items: nextDay },
        { label: '以后', items: later }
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
                if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== 'Enter') return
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
        {!pending && (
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
            <span>{pending} 项待处理</span>
          </div>
        )}
      </footer>
    </div>
  )
}
