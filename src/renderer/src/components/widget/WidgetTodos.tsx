// 快速添加支持自然语言与「时间 / 每隔…」直达，列表按到期与周期状态分组。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Bell,
  BellPlus,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  EyeOff,
  FileText,
  Link2,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react'
import type { NoteTaskItem, ReminderItem, ReminderMode, ReminderRepeatRule } from '@shared/types'
import { formatNaturalIntervalSummary, parseNaturalReminderInput } from '@shared/naturalTime'
import {
  DEFAULT_INTERVAL_DAYS,
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_INTERVAL_WINDOW_END,
  DEFAULT_INTERVAL_WINDOW_START
} from '@shared/reminderSchedule'
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  FilterChip,
  hasOpenPortalMenu,
  Icon,
  IconButton,
  isPageGuideTourOpen,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  TextField
} from '../../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../../hooks/useHotkeys'
import { usePref } from '../../utils/prefs'
import { formatFriendlyRemindTime } from '../SmartTimePicker'
import { ReminderRow } from './ReminderRow'
import {
  dropEdgeAtPointerY,
  moveItemStepById,
  moveItemToFrontById,
  reorderArrayById,
  type WidgetDropEdge
} from './widgetOrder'
import type { WidgetController } from './useWidget'

const REMINDER_DRAG_MIME = 'application/x-markvault-widget-reminder'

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
    applyOptimisticReminders,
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
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const lastSelectedIdRef = useRef<string | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const dragStateRef = useRef<{ id: string; groupLabel: string } | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; edge: WidgetDropEdge } | null>(null)
  const recentlyDraggedAtRef = useRef(0)
  const reorderChainRef = useRef<Promise<void>>(Promise.resolve())
  const reorderSeqRef = useRef(0)
  const [contextMenu, setContextMenu] = useState<{
    item: ReminderItem
    anchor: HTMLElement
    point: { x: number; y: number }
  } | null>(null)
  const [noteTaskMenu, setNoteTaskMenu] = useState<{
    task: NoteTaskItem
    anchor: HTMLElement
    point: { x: number; y: number }
  } | null>(null)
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
        const created = await window.api.createReminder(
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
        setQuickDraft(emptyQuickReminder)
        await reload()
        window.requestAnimationFrame(() => {
          listScrollRef.current
            ?.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(created.id)}"]`)
            ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        })
      } else {
        const created = await window.api.createReminder(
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
        setQuickDraft(emptyQuickReminder)
        await reload()
        window.requestAnimationFrame(() => {
          listScrollRef.current
            ?.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(created.id)}"]`)
            ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        })
      }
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

  const edit = useCallback(
    (item: ReminderItem) => {
      if (performance.now() - recentlyDraggedAtRef.current < 180) return
      openDraft({ item })
    },
    [openDraft]
  )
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

  const visibleReminders = useMemo(() => {
    const out: ReminderItem[] = []
    for (const group of groups) out.push(...group.items)
    if (completedOpen) {
      out.push(...completed)
      if (historyOpen) out.push(...historical)
    }
    return out
  }, [groups, completed, historical, completedOpen, historyOpen])

  useEffect(() => {
    if (!selectionMode) return
    const validIds = new Set(reminders.map((r) => r.id))
    setSelectedIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [reminders, selectionMode])

  useEffect(() => {
    if (!selectionMode) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      const target = event.target as HTMLElement | null
      const inInput = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable))
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        setSelectionMode(false)
        setSelectedIds(new Set())
        lastSelectedIdRef.current = null
      } else if (!inInput && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        setSelectedIds(new Set(visibleReminders.map((r) => r.id)))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [selectionMode, visibleReminders])

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false)
    setSelectedIds(new Set())
    lastSelectedIdRef.current = null
  }, [])

  const enterSelectionWith = useCallback((id?: string) => {
    setSelectionMode(true)
    if (id) {
      setSelectedIds(new Set([id]))
      lastSelectedIdRef.current = id
    } else {
      setSelectedIds(new Set())
      lastSelectedIdRef.current = null
    }
  }, [])

  const handleToggleSelect = useCallback(
    (item: ReminderItem, shiftKey: boolean) => {
      setSelectionMode(true)
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (shiftKey && lastSelectedIdRef.current) {
          const fromIdx = visibleReminders.findIndex((r) => r.id === lastSelectedIdRef.current)
          const toIdx = visibleReminders.findIndex((r) => r.id === item.id)
          if (fromIdx >= 0 && toIdx >= 0) {
            const [lo, hi] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
            for (let i = lo; i <= hi; i++) next.add(visibleReminders[i].id)
            return next
          }
        }
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      })
      lastSelectedIdRef.current = item.id
    },
    [visibleReminders]
  )

  const selectedItems = useMemo(
    () => reminders.filter((r) => selectedIds.has(r.id)),
    [reminders, selectedIds]
  )
  const selectedActiveItems = useMemo(
    () => selectedItems.filter((r) => !r.isDone),
    [selectedItems]
  )
  const allVisibleSelected =
    visibleReminders.length > 0 && visibleReminders.every((r) => selectedIds.has(r.id))

  const handleBatchDelete = useCallback(async () => {
    if (batchBusy || selectedItems.length === 0) return
    const idsToDelete = selectedItems.map((r) => r.id)
    setBatchBusy(true)
    try {
      const deletedIds: string[] = []
      for (const id of idsToDelete) {
        if (await window.api.deleteReminder(id, vaultPath ?? undefined)) {
          deletedIds.push(id)
        }
      }
      exitSelectionMode()
      await reload()
      if (deletedIds.length > 0) {
        toast({
          kind: 'info',
          message: `已删除 ${deletedIds.length} 条待办`,
          action: {
            label: '撤销',
            onClick: () =>
              void run(
                '恢复待办',
                async () => {
                  for (const id of deletedIds) {
                    await window.api.restoreReminder(id, vaultPath ?? undefined)
                  }
                  await reload()
                },
                `已恢复 ${deletedIds.length} 条待办`
              )
          }
        })
      }
    } catch (error) {
      report('批量删除待办', error)
    } finally {
      setBatchBusy(false)
    }
  }, [batchBusy, exitSelectionMode, reload, report, run, selectedItems, toast, vaultPath])

  const handleBatchComplete = useCallback(async () => {
    if (batchBusy || selectedActiveItems.length === 0) return
    setBatchBusy(true)
    try {
      for (const item of selectedActiveItems) {
        await window.api.toggleReminderDone(item.id, true, vaultPath ?? undefined)
      }
      const count = selectedActiveItems.length
      exitSelectionMode()
      await reload()
      toast({ kind: 'success', message: `已完成 ${count} 条待办` })
    } catch (error) {
      report('批量完成待办', error)
    } finally {
      setBatchBusy(false)
    }
  }, [batchBusy, exitSelectionMode, reload, report, selectedActiveItems, toast, vaultPath])

  const handleRowContextMenu = useCallback((item: ReminderItem, event: React.MouseEvent<HTMLDivElement>) => {
    setContextMenu({
      item,
      anchor: event.currentTarget,
      point: { x: event.clientX, y: event.clientY }
    })
  }, [])

  const groupsRef = useRef(groups)
  groupsRef.current = groups

  const clearDrag = useCallback(() => {
    dragStateRef.current = null
    setDraggedId(null)
    setDropTarget(null)
  }, [])

  useEffect(() => {
    if (selectionMode) clearDrag()
  }, [selectionMode, clearDrag])

  const findItemGroup = useCallback((id: string) => {
    for (const group of groupsRef.current) {
      const index = group.items.findIndex((item) => item.id === id)
      if (index >= 0) return { group, index }
    }
    return null
  }, [])

  const commitGroupOrder = useCallback(
    (groupLabel: string, nextGroupItems: ReminderItem[], focusItemId?: string) => {
      const nextGroups = groupsRef.current.map((group) =>
        group.label === groupLabel ? { ...group, items: nextGroupItems } : group
      )
      groupsRef.current = nextGroups
      const nextActive = nextGroups.flatMap((group) => group.items)
      const orderedActiveIds = nextActive.map((item) => item.id)
      const optimisticActive = nextActive.map((item, idx) => ({
        ...item,
        sortOrder: (idx + 1) * 10
      }))
      const activeIdSet = new Set(orderedActiveIds)
      applyOptimisticReminders((previous) => [
        ...optimisticActive,
        ...previous.filter((item) => !activeIdSet.has(item.id))
      ])

      if (focusItemId) {
        window.requestAnimationFrame(() => {
          listScrollRef.current
            ?.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(focusItemId)}"]`)
            ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        })
      }

      const seq = ++reorderSeqRef.current
      reorderChainRef.current = reorderChainRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            await window.api.reorderReminders(orderedActiveIds, vaultPath ?? undefined)
            if (seq === reorderSeqRef.current) {
              await reload(0)
            }
          } catch (error) {
            report('调整待办顺序', error)
            await reload(0)
          }
        })
    },
    [applyOptimisticReminders, reload, report, vaultPath]
  )

  const handleMoveToFront = useCallback(
    (item: ReminderItem) => {
      const hit = findItemGroup(item.id)
      if (!hit) return
      const next = moveItemToFrontById(hit.group.items, item.id)
      if (next) commitGroupOrder(hit.group.label, next, item.id)
    },
    [commitGroupOrder, findItemGroup]
  )

  const handleMoveStep = useCallback(
    (item: ReminderItem, delta: -1 | 1) => {
      const hit = findItemGroup(item.id)
      if (!hit) return
      const next = moveItemStepById(hit.group.items, item.id, delta)
      if (next) commitGroupOrder(hit.group.label, next, item.id)
    },
    [commitGroupOrder, findItemGroup]
  )

  const handleRowDragStart = useCallback(
    (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => {
      const hit = findItemGroup(item.id)
      if (!hit || hit.group.items.length < 2) {
        event.preventDefault()
        return
      }
      event.dataTransfer.setData(REMINDER_DRAG_MIME, item.id)
      event.dataTransfer.effectAllowed = 'move'
      dragStateRef.current = { id: item.id, groupLabel: hit.group.label }
      setDraggedId(item.id)
      setContextMenu(null)
    },
    [findItemGroup]
  )

  const handleRowDragOver = useCallback(
    (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current
      if (!drag || drag.id === item.id) return
      const hit = findItemGroup(item.id)
      if (!hit || hit.group.label !== drag.groupLabel) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      const edge = dropEdgeAtPointerY(event.currentTarget.getBoundingClientRect(), event.clientY)
      setDropTarget((prev) => (prev?.id === item.id && prev.edge === edge ? prev : { id: item.id, edge }))
    },
    [findItemGroup]
  )

  const handleRowDragLeave = useCallback((item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => {
    if (!dragStateRef.current || event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDropTarget((prev) => (prev?.id === item.id ? null : prev))
  }, [])

  const handleRowDrop = useCallback(
    (item: ReminderItem, event: React.DragEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current
      if (!drag || event.dataTransfer.getData(REMINDER_DRAG_MIME) !== drag.id) return
      event.preventDefault()
      event.stopPropagation()
      const hit = findItemGroup(item.id)
      const edge = dropEdgeAtPointerY(event.currentTarget.getBoundingClientRect(), event.clientY)
      recentlyDraggedAtRef.current = performance.now()
      clearDrag()
      if (!hit || hit.group.label !== drag.groupLabel) return
      const next = reorderArrayById(hit.group.items, drag.id, item.id, edge)
      if (next) commitGroupOrder(hit.group.label, next)
    },
    [clearDrag, commitGroupOrder, findItemGroup]
  )

  const handleRowDragEnd = useCallback(() => {
    recentlyDraggedAtRef.current = performance.now()
    clearDrag()
  }, [clearDrag])

  const row = (item: ReminderItem, options?: { canDrag?: boolean; canMoveUp?: boolean }) => (
    <ReminderRow
      key={item.id}
      item={item}
      now={
        !item.isDone && item.remindAt !== null && item.remindAt - now <= 300_000
          ? Math.min(item.remindAt, now)
          : dayStartMs
      }
      busy={busy.has(item.id) || batchBusy}
      selectionMode={selectionMode}
      selected={selectedIds.has(item.id)}
      canDrag={options?.canDrag ?? false}
      isDragging={draggedId === item.id}
      dropEdge={dropTarget?.id === item.id ? dropTarget.edge : null}
      canMoveUp={options?.canMoveUp ?? false}
      onMoveToFront={handleMoveToFront}
      onDragStart={handleRowDragStart}
      onDragOver={handleRowDragOver}
      onDragLeave={handleRowDragLeave}
      onDrop={handleRowDrop}
      onDragEnd={handleRowDragEnd}
      onToggleSelect={handleToggleSelect}
      onContextMenu={handleRowContextMenu}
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
              controlSize="sm"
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
              size="sm"
              variant="primary"
              icon={<Icon as={Plus} size="sm" />}
              loading={saving}
              disabled={!quick.trim()}
              onClick={() => void save()}
            >
              添加
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1 mt-2">
            <FilterChip className="!h-6 !px-2 shrink-0" disabled={saving} onClick={openTimeEditor}>
              <CalendarClock size={11} strokeWidth={1.75} className="shrink-0" />
              时间
            </FilterChip>
            <FilterChip className="!h-6 !px-2 shrink-0" disabled={saving} onClick={openIntervalEditor}>
              <Repeat size={11} strokeWidth={1.75} className="shrink-0" />
              每隔…
            </FilterChip>
            <span className="h-3 w-px shrink-0 bg-separator mx-0.5" aria-hidden="true" />
            <FilterChip className="!h-6 !px-2 shrink-0" disabled={saving} onClick={() => pickQuickPreset('15m')}>
              15分
            </FilterChip>
            <FilterChip className="!h-6 !px-2 shrink-0" disabled={saving} onClick={() => pickQuickPreset('30m')}>
              30分
            </FilterChip>
            <FilterChip className="!h-6 !px-2 shrink-0" disabled={saving} onClick={() => pickQuickPreset('1h')}>
              1小时
            </FilterChip>
            <FilterChip className="!h-6 !px-2 shrink-0" disabled={saving} onClick={() => pickQuickPreset('tomorrow')}>
              明早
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

      <div ref={listScrollRef} className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll ![scrollbar-gutter:auto] px-3 py-3 space-y-3">
        {!pending && noteTasks.length === 0 && (
          <EmptyState
            compact
            icon={<Icon as={Bell} size="lg" />}
            title="暂无待办"
            description="输入内容回车添加，支持如「5分钟后每小时喝水」"
            actions={
              <Button
                variant="primary"
                size="sm"
                onClick={() => inputRef.current?.focus()}
                icon={<Icon as={Plus} size="sm" />}
              >
                新建待办
              </Button>
            }
          />
        )}
        {(() => {
          const nonEmptyGroups = groups.filter((group) => group.items.length > 0)
          return nonEmptyGroups.map((group, idx) => (
            <section key={group.label} className="space-y-1">
              <div className="flex items-center justify-between gap-2 px-1">
                <h3 className="text-caption font-semibold text-tertiary">
                  {group.label} · {group.items.length}
                </h3>
                {idx === 0 && !selectionMode && visibleReminders.length >= 2 && (
                  <Button
                    variant="plain"
                    size="xs"
                    className="!h-5 !px-1.5 text-caption text-tertiary hover:text-primary"
                    onClick={() => enterSelectionWith()}
                  >
                    多选
                  </Button>
                )}
              </div>
              {group.items.map((item, itemIdx) =>
                row(item, {
                  canDrag: group.items.length >= 2,
                  canMoveUp: itemIdx > 0
                })
              )}
            </section>
          ))
        })()}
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
                      onContextMenu={(event) => {
                        event.preventDefault()
                        setNoteTaskMenu({
                          task,
                          anchor: event.currentTarget,
                          point: { x: event.clientX, y: event.clientY }
                        })
                      }}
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
            {completedOpen && completed.map((item) => row(item))}
            {completedOpen && historical.length > 0 && (
              <Button variant="link" onClick={() => setHistoryOpen((value) => !value)}>
                {historyOpen ? '收起历史记录' : '查看全部历史记录'}
              </Button>
            )}
            {completedOpen && historyOpen && historical.map((item) => row(item))}
          </section>
        )}
      </div>

      <footer className="shrink-0 border-t border-separator px-3.5 py-2.5">
        {selectionMode ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Button
                variant="plain"
                size="xs"
                onClick={() =>
                  setSelectedIds(
                    allVisibleSelected ? new Set() : new Set(visibleReminders.map((r) => r.id))
                  )
                }
              >
                {allVisibleSelected ? '全不选' : '全选'}
              </Button>
              <span className="text-caption text-secondary tabular-nums truncate">
                已选 {selectedItems.length}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button variant="plain" size="xs" disabled={batchBusy} onClick={exitSelectionMode}>
                取消
              </Button>
              {selectedActiveItems.length > 0 && (
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={batchBusy}
                  onClick={() => void handleBatchComplete()}
                >
                  完成
                </Button>
              )}
              <Button
                variant="danger"
                size="xs"
                loading={batchBusy}
                disabled={selectedItems.length === 0}
                icon={<Trash2 size={12} strokeWidth={1.75} />}
                onClick={() => void handleBatchDelete()}
              >
                删除{selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
              </Button>
            </div>
          </div>
        ) : total > 0 ? (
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

      {/* Reminder Right-Click Context Menu */}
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
          const orderHit = !item.isDone ? findItemGroup(item.id) : null
          const canReorderMenu = Boolean(orderHit && orderHit.group.items.length >= 2)
          return (
            <>
              <MenuItem
                icon={item.isDone ? <RotateCcw size={14} strokeWidth={1.75} /> : <Check size={14} strokeWidth={1.75} />}
                label={item.isDone ? '恢复未完成' : isInterval ? '本次完成' : '标为已完成'}
                onSelect={() => toggle(item)}
              />
              <MenuItem
                icon={<Pencil size={14} strokeWidth={1.75} />}
                label="编辑"
                onSelect={() => edit(item)}
              />
              {canReorderMenu && orderHit && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<ArrowUpToLine size={14} strokeWidth={1.75} />}
                    label="移到最前"
                    disabled={orderHit.index === 0}
                    onSelect={() => handleMoveToFront(item)}
                  />
                  <MenuItem
                    icon={<ArrowUp size={14} strokeWidth={1.75} />}
                    label="上移一位"
                    disabled={orderHit.index === 0}
                    onSelect={() => handleMoveStep(item, -1)}
                  />
                  <MenuItem
                    icon={<ArrowDown size={14} strokeWidth={1.75} />}
                    label="下移一位"
                    disabled={orderHit.index >= orderHit.group.items.length - 1}
                    onSelect={() => handleMoveStep(item, 1)}
                  />
                  <MenuSeparator />
                </>
              )}
              {!item.isDone && !item.isPaused && (
                <>
                  <MenuItem
                    icon={<Clock size={14} strokeWidth={1.75} />}
                    label="15 分钟后提醒"
                    onSelect={() => snooze(item, 15)}
                  />
                  <MenuItem
                    icon={<Clock size={14} strokeWidth={1.75} />}
                    label="1 小时后提醒"
                    onSelect={() => snooze(item, 60)}
                  />
                </>
              )}
              {isInterval && !item.isDone && (
                <MenuItem
                  icon={item.isPaused ? <Play size={14} strokeWidth={1.75} /> : <Pause size={14} strokeWidth={1.75} />}
                  label={item.isPaused ? '恢复间隔提醒' : '暂停间隔提醒'}
                  onSelect={() => togglePause(item)}
                />
              )}
              {item.noteId && (
                <MenuItem
                  icon={<Link2 size={14} strokeWidth={1.75} />}
                  label="打开关联笔记"
                  onSelect={() => openNote(item.noteId!)}
                />
              )}
              <MenuItem
                icon={<CheckSquare size={14} strokeWidth={1.75} />}
                label="多选管理"
                onSelect={() => enterSelectionWith(item.id)}
              />
              <MenuSeparator />
              <MenuItem
                icon={<Trash2 size={14} strokeWidth={1.75} />}
                label="删除"
                danger
                onSelect={() => remove(item)}
              />
            </>
          )
        })()}
      </PortalMenu>

      {/* Note Task Right-Click Context Menu */}
      <PortalMenu
        open={Boolean(noteTaskMenu)}
        anchorEl={noteTaskMenu?.anchor ?? null}
        point={noteTaskMenu?.point}
        widthClass="w-48"
        onClose={() => setNoteTaskMenu(null)}
      >
        {noteTaskMenu && (() => {
          const task = noteTaskMenu.task
          const titleLabel = task.noteTitle || '未命名笔记'
          return (
            <>
              <MenuItem
                icon={<Check size={14} strokeWidth={1.75} />}
                label="标记已完成"
                onSelect={() => void toggleNoteTask(task)}
              />
              <MenuItem
                icon={<FileText size={14} strokeWidth={1.75} />}
                label="打开原笔记"
                onSelect={() => openNote(task.noteId)}
              />
              <MenuItem
                icon={<BellPlus size={14} strokeWidth={1.75} />}
                label="设为定时提醒"
                onSelect={() =>
                  openDraft({
                    title: task.text.slice(0, 80),
                    detail: `来自笔记《${titleLabel}》`,
                    noteId: task.noteId,
                    remindAt: Date.now() + 30 * 60_000
                  })
                }
              />
              <MenuSeparator />
              <MenuItem
                icon={<EyeOff size={14} strokeWidth={1.75} />}
                label={`屏蔽《${titleLabel.slice(0, 10)}${titleLabel.length > 10 ? '…' : ''}》`}
                onSelect={() => {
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
              />
            </>
          )
        })()}
      </PortalMenu>
    </div>
  )
}
