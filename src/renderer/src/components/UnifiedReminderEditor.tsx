import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Link2,
  Minus,
  Plus,
  Sparkles
} from 'lucide-react'
import type {
  IntervalDaysRule,
  NotificationPreferences,
  ReminderItem,
  ReminderMode,
  ReminderRepeatRule
} from '@shared/types'
import { formatNaturalIntervalSummary, parseNaturalReminderInput } from '@shared/naturalTime'
import {
  clampIntervalMinutes,
  computeNextIntervalOccurrence,
  DEFAULT_INTERVAL_DAYS,
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_INTERVAL_WINDOW_END,
  DEFAULT_INTERVAL_WINDOW_START,
  formatClockFromDate,
  formatDateDisplay,
  formatIsoDate,
  formatMinutesAsClock,
  formatOccurrencePreviewRow,
  formatReminderDraftSummary,
  inferReminderMode,
  isAllowedIntervalInstant,
  isValidWindowBounds,
  parseDateInput,
  parseTimeInput,
  previewNextOccurrences
} from '@shared/reminderSchedule'
import { Button, DropdownSelect, FilterChip, IconButton, SegmentedControl, Switch, TextArea, TextField } from '../ui'

export interface ReminderDraftSavePayload {
  title: string
  detail: string
  mode: ReminderMode
  remindAt: number | null
  repeatRule: ReminderRepeatRule
  intervalMinutes?: number | null
  intervalDays?: IntervalDaysRule
  windowStartMin?: number | null
  windowEndMin?: number | null
  anchorAt?: number | null
  priority: 0 | 1
  noteId?: string | null
}

export interface UnifiedReminderEditorProps {
  /** Whether the editor is currently visible/open */
  open?: boolean
  /** 'modal' pins the title & mode tabs and uses spacious 2-col controls; 'widget' stays compact 1-col */
  layout?: 'modal' | 'widget'
  /** Increment to force-reset create mode draft cleanly after consecutive saves in an inline pane */
  resetKey?: number
  mode?: 'create' | 'edit'
  initialTitle?: string
  initialDetail?: string
  initialMode?: ReminderMode
  initialRemindAt?: number | null
  initialRepeatRule?: ReminderRepeatRule
  initialIntervalMinutes?: number | null
  editingItem?: ReminderItem | null
  activeNoteId?: string | null
  activeNoteTitle?: string
  defaultLinkNote?: boolean
  saving?: boolean
  errorMessage?: string
  /** Called whenever validity or submit readiness changes (for external sticky header/footer Save buttons) */
  onStateChange?: (state: {
    canSubmit: boolean
    mode: ReminderMode
    dirty: boolean
    submit: () => void
    calendarOpen: boolean
    closeCalendar: () => void
  }) => void
  onSave: (payload: ReminderDraftSavePayload) => Promise<void> | void
}

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日']

const INTERVAL_PRESETS = [
  { label: '15 分钟', minutes: 15 },
  { label: '30 分钟', minutes: 30 },
  { label: '45 分钟', minutes: 45 },
  { label: '1 小时', minutes: 60 }
]

const REPEAT_OPTIONS: Array<{ value: ReminderRepeatRule; label: string }> = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '工作日' },
  { value: 'weekly', label: '每周' }
]

type WindowPreset = 'all-day' | 'work-hours' | 'custom'

function buildCalendarDays(year: number, monthIndex: number): Array<{ date: Date; inMonth: boolean }> {
  const firstOfMonth = new Date(year, monthIndex, 1, 12, 0, 0, 0)
  // Monday = 0 ... Sunday = 6
  const startDow = (firstOfMonth.getDay() + 6) % 7
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const cells: Array<{ date: Date; inMonth: boolean }> = []
  for (let i = 0; i < startDow; i++) {
    cells.push({ date: new Date(year, monthIndex, 1 - (startDow - i), 12, 0, 0, 0), inMonth: false })
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ date: new Date(year, monthIndex, day, 12, 0, 0, 0), inMonth: true })
  }
  while (cells.length % 7 !== 0) {
    const nextDay = cells.length - startDow - daysInMonth + 1
    cells.push({ date: new Date(year, monthIndex + 1, nextDay, 12, 0, 0, 0), inMonth: false })
  }
  return cells
}

function getNextMondayAt(hour: number, minute: number, nowMs: number): number {
  const d = new Date(nowMs)
  const dow = d.getDay()
  const daysUntilMon = dow === 0 ? 1 : 8 - dow
  d.setDate(d.getDate() + daysUntilMon)
  d.setHours(hour, minute, 0, 0)
  return d.getTime()
}

function defaultScheduledTime(nowMs: number): number {
  const d = new Date(nowMs + 30 * 60_000)
  d.setSeconds(0, 0)
  return d.getTime()
}

export const UnifiedReminderEditor: React.FC<UnifiedReminderEditorProps> = ({
  open = true,
  layout = 'widget',
  resetKey = 0,
  initialTitle = '',
  initialDetail = '',
  initialMode,
  initialRemindAt = null,
  initialRepeatRule = 'none',
  initialIntervalMinutes = null,
  editingItem = null,
  activeNoteId = null,
  activeNoteTitle = '',
  defaultLinkNote = false,
  saving = false,
  errorMessage = '',
  onStateChange,
  onSave
}) => {
  const [defaults, setDefaults] = useState<{
    intervalMinutes: number
    intervalDays: IntervalDaysRule
    windowStartMin: number | null
    windowEndMin: number | null
  }>({
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    intervalDays: DEFAULT_INTERVAL_DAYS,
    windowStartMin: DEFAULT_INTERVAL_WINDOW_START,
    windowEndMin: DEFAULT_INTERVAL_WINDOW_END
  })

  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [detailOpen, setDetailOpen] = useState(false)
  const [reminderMode, setReminderMode] = useState<ReminderMode>('todo')
  const [remindAt, setRemindAt] = useState<number | null>(null)
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>('none')
  const [priority, setPriority] = useState<0 | 1>(0)
  const [linkNote, setLinkNote] = useState(false)

  // Interval draft state
  const [intervalValue, setIntervalValue] = useState('45')
  const [intervalUnit, setIntervalUnit] = useState<'minutes' | 'hours'>('minutes')
  const [intervalDays, setIntervalDays] = useState<IntervalDaysRule>(DEFAULT_INTERVAL_DAYS)
  const [windowPreset, setWindowPreset] = useState<WindowPreset>('work-hours')
  const [customStartText, setCustomStartText] = useState('09:00')
  const [customEndText, setCustomEndText] = useState('18:00')

  // Inline Date & Time controls
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [morePresetsOpen, setMorePresetsOpen] = useState(false)
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth())
  const [isoDateInput, setIsoDateInput] = useState('')
  const [isoDateError, setIsoDateError] = useState('')
  const [timeInputText, setTimeInputText] = useState('09:00')
  const [timeInputError, setTimeInputError] = useState('')
  const [timeFocused, setTimeFocused] = useState(false)
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const [aiParsing, setAiParsing] = useState(false)
  const [aiParseError, setAiParseError] = useState('')
  const [nowTick, setNowTick] = useState(() => Date.now())

  const titleInputRef = useRef<HTMLInputElement | null>(null)
  const dateTriggerRef = useRef<HTMLButtonElement | null>(null)
  const manualTimeAdjustedRef = useRef(false)
  const naturalSuppressedRef = useRef(false)
  const initializedKeyRef = useRef<string>('')

  // Load persisted notification defaults cleanly
  useEffect(() => {
    if (!open) return
    let active = true
    void window.api
      .getNotificationPrefs()
      .then((prefs: NotificationPreferences) => {
        if (!active || !prefs) return
        const nextDefaults = {
          intervalMinutes: prefs.defaultIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
          intervalDays: prefs.defaultIntervalDays ?? DEFAULT_INTERVAL_DAYS,
          windowStartMin:
            prefs.defaultIntervalWindowStart !== undefined
              ? prefs.defaultIntervalWindowStart
              : DEFAULT_INTERVAL_WINDOW_START,
          windowEndMin:
            prefs.defaultIntervalWindowEnd !== undefined
              ? prefs.defaultIntervalWindowEnd
              : DEFAULT_INTERVAL_WINDOW_END
        }
        setDefaults(nextDefaults)
        // Apply freshly loaded user defaults to an untouched create draft (which hydrated synchronously before IPC resolved)
        if (!editingItem && !dirtyRef.current && !initialIntervalMinutes) {
          const mins = nextDefaults.intervalMinutes
          if (mins >= 60 && mins % 60 === 0) {
            setIntervalValue(String(mins / 60))
            setIntervalUnit('hours')
          } else {
            setIntervalValue(String(mins))
            setIntervalUnit('minutes')
          }
          setIntervalDays(nextDefaults.intervalDays)
          if (nextDefaults.windowStartMin === null || nextDefaults.windowEndMin === null) {
            setWindowPreset('all-day')
          } else if (nextDefaults.windowStartMin === 540 && nextDefaults.windowEndMin === 1080) {
            setWindowPreset('work-hours')
          } else {
            setWindowPreset('custom')
            setCustomStartText(formatMinutesAsClock(nextDefaults.windowStartMin))
            setCustomEndText(formatMinutesAsClock(nextDefaults.windowEndMin))
          }
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [open])

  // Refresh clock every 30s while open so past-time warnings stay accurate
  useEffect(() => {
    if (!open) return
    setNowTick(Date.now())
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [open])

  // Hydrate draft on open / target change
  useEffect(() => {
    if (!open) {
      initializedKeyRef.current = ''
      setCalendarOpen(false)
      setMorePresetsOpen(false)
      return
    }
    const initKey = editingItem
      ? `edit:${editingItem.id}:${editingItem.updatedAt}`
      : `create:${resetKey}:${initialMode ?? ''}:${initialTitle}:${initialRemindAt ?? ''}:${initialIntervalMinutes ?? ''}`
    if (initializedKeyRef.current === initKey) return
    initializedKeyRef.current = initKey

    const nowMs = Date.now()
    setNowTick(nowMs)
    setCalendarOpen(false)
    setMorePresetsOpen(false)
    setIsoDateError('')
    setTimeInputError('')
    setDirty(false)
    naturalSuppressedRef.current = false

    const applyWindowState = (startMin: number | null, endMin: number | null) => {
      if (startMin === null || endMin === null) {
        setWindowPreset('all-day')
        setCustomStartText('09:00')
        setCustomEndText('18:00')
      } else if (startMin === 540 && endMin === 1080) {
        setWindowPreset('work-hours')
        setCustomStartText('09:00')
        setCustomEndText('18:00')
      } else {
        setWindowPreset('custom')
        setCustomStartText(formatMinutesAsClock(startMin))
        setCustomEndText(formatMinutesAsClock(endMin))
      }
    }

    const syncDateTimeInputs = (ts: number) => {
      const d = new Date(ts)
      setViewYear(d.getFullYear())
      setViewMonth(d.getMonth())
      setIsoDateInput(formatIsoDate(ts))
      setTimeInputText(formatClockFromDate(d))
    }

    if (editingItem) {
      const resolvedMode = inferReminderMode(editingItem)
      setTitle(editingItem.title)
      setDetail(editingItem.detail || '')
      setDetailOpen(Boolean(editingItem.detail?.trim()))
      setReminderMode(resolvedMode)
      const ts = editingItem.remindAt ?? defaultScheduledTime(nowMs)
      setRemindAt(resolvedMode === 'todo' ? null : ts)
      syncDateTimeInputs(ts)
      setRepeatRule(editingItem.repeatRule)
      setPriority(editingItem.priority)
      setLinkNote(Boolean(editingItem.noteId))
      const mins = editingItem.intervalMinutes ?? defaults.intervalMinutes
      if (mins >= 60 && mins % 60 === 0) {
        setIntervalValue(String(mins / 60))
        setIntervalUnit('hours')
      } else {
        setIntervalValue(String(mins))
        setIntervalUnit('minutes')
      }
      setIntervalDays(editingItem.intervalDays)
      applyWindowState(editingItem.windowStartMin, editingItem.windowEndMin)
      manualTimeAdjustedRef.current = true
    } else {
      const parsed = initialTitle.trim() ? parseNaturalReminderInput(initialTitle, nowMs) : null
      let nextMode: ReminderMode = initialMode ?? 'todo'
      let nextTitle = initialTitle
      let nextRemindAt: number | null = initialRemindAt
      let nextRepeat: ReminderRepeatRule = initialRepeatRule
      let nextIntervalMins = initialIntervalMinutes ?? defaults.intervalMinutes

      if (!initialMode && parsed?.matchedText && initialRemindAt === null && !initialIntervalMinutes) {
        nextTitle = parsed.cleanTitle
        nextMode = parsed.mode
        nextRemindAt = parsed.remindAt
        nextRepeat = parsed.repeatRule
        if (parsed.intervalMinutes) nextIntervalMins = parsed.intervalMinutes
      } else if (!initialMode) {
        if (initialIntervalMinutes) nextMode = 'interval'
        else if (initialRemindAt !== null) nextMode = 'scheduled'
      }

      if (nextMode === 'interval' && nextRemindAt === null) {
        nextRemindAt = nowMs + nextIntervalMins * 60_000
      } else if (nextMode === 'scheduled' && nextRemindAt === null) {
        nextRemindAt = defaultScheduledTime(nowMs)
      }

      setTitle(nextTitle)
      setDetail(initialDetail)
      setDetailOpen(Boolean(initialDetail.trim()))
      setReminderMode(nextMode)
      setRemindAt(nextMode === 'todo' ? null : nextRemindAt)
      syncDateTimeInputs(nextRemindAt ?? defaultScheduledTime(nowMs))
      setRepeatRule(nextMode === 'scheduled' ? nextRepeat : 'none')
      setPriority(0)
      setLinkNote(Boolean(defaultLinkNote && activeNoteId))

      if (nextIntervalMins >= 60 && nextIntervalMins % 60 === 0) {
        setIntervalValue(String(nextIntervalMins / 60))
        setIntervalUnit('hours')
      } else {
        setIntervalValue(String(nextIntervalMins))
        setIntervalUnit('minutes')
      }
      const parsedIntervalApplied =
        !initialMode && parsed?.matchedText && initialRemindAt === null && !initialIntervalMinutes && parsed.mode === 'interval'
      setIntervalDays(parsedIntervalApplied && parsed.intervalDays ? parsed.intervalDays : defaults.intervalDays)
      if (parsedIntervalApplied && parsed.windowStartMin !== undefined && parsed.windowEndMin !== undefined) {
        applyWindowState(parsed.windowStartMin, parsed.windowEndMin)
      } else if (parsedIntervalApplied && parsed.startLabel) {
        applyWindowState(null, null)
      } else {
        applyWindowState(defaults.windowStartMin, defaults.windowEndMin)
      }
      manualTimeAdjustedRef.current = Boolean(initialRemindAt !== null)
    }

    const focusTimer = window.setTimeout(() => titleInputRef.current?.focus(), 20)
    return () => window.clearTimeout(focusTimer)
  }, [
    open,
    resetKey,
    editingItem,
    initialTitle,
    initialDetail,
    initialMode,
    initialRemindAt,
    initialRepeatRule,
    initialIntervalMinutes,
    defaultLinkNote,
    activeNoteId,
    defaults.intervalMinutes,
    defaults.intervalDays,
    defaults.windowStartMin,
    defaults.windowEndMin
  ])

  const parsedIntervalMinutes = useMemo(() => {
    if (!/^\d+$/.test(intervalValue.trim())) return null
    const raw = Number.parseInt(intervalValue.trim(), 10)
    if (!Number.isFinite(raw) || raw <= 0) return null
    const total = intervalUnit === 'hours' ? raw * 60 : raw
    return clampIntervalMinutes(total)
  }, [intervalValue, intervalUnit])

  const resolvedWindow = useMemo((): {
    valid: boolean
    startMin: number | null
    endMin: number | null
    error: string
  } => {
    if (windowPreset === 'all-day') return { valid: true, startMin: null, endMin: null, error: '' }
    if (windowPreset === 'work-hours') return { valid: true, startMin: 540, endMin: 1080, error: '' }
    const s = parseTimeInput(customStartText)
    const e = parseTimeInput(customEndText)
    if (!s || !e) return { valid: false, startMin: null, endMin: null, error: '请输入有效起止时间（如 09:00）' }
    const startMin = s.hour * 60 + s.minute
    const endMin = e.hour * 60 + e.minute
    if (!isValidWindowBounds(startMin, endMin)) {
      return {
        valid: false,
        startMin: null,
        endMin: null,
        error: '结束时间须晚于开始时间（暂不支持跨午夜时段）'
      }
    }
    return { valid: true, startMin, endMin, error: '' }
  }, [windowPreset, customStartText, customEndText])

  const setSelectedTimestamp = (nextTs: number, markManual = true) => {
    const clean = new Date(nextTs)
    clean.setSeconds(0, 0)
    const ts = clean.getTime()
    setRemindAt(ts)
    setViewYear(clean.getFullYear())
    setViewMonth(clean.getMonth())
    setIsoDateInput(formatIsoDate(ts))
    setTimeInputText(formatClockFromDate(clean))
    setIsoDateError('')
    setTimeInputError('')
    setDirty(true)
    if (markManual) manualTimeAdjustedRef.current = true
  }

  const handleModeSwitch = (nextMode: ReminderMode) => {
    setReminderMode(nextMode)
    setDirty(true)
    setCalendarOpen(false)
    if (nextMode === 'todo') {
      naturalSuppressedRef.current = true
      return
    }
    const nowMs = Date.now()
    if (nextMode === 'interval') {
      const mins = parsedIntervalMinutes ?? defaults.intervalMinutes
      if (remindAt === null || !manualTimeAdjustedRef.current) {
        setSelectedTimestamp(nowMs + mins * 60_000, false)
      }
    } else if (nextMode === 'scheduled') {
      if (remindAt === null) {
        setSelectedTimestamp(defaultScheduledTime(nowMs), false)
      }
    }
  }

  const applyIntervalChange = (nextVal: string, nextUnit: 'minutes' | 'hours') => {
    setIntervalValue(nextVal)
    setIntervalUnit(nextUnit)
    setDirty(true)
    if (!manualTimeAdjustedRef.current && /^\d+$/.test(nextVal.trim())) {
      const n = Number.parseInt(nextVal.trim(), 10)
      const mins = clampIntervalMinutes(nextUnit === 'hours' ? n * 60 : n)
      if (mins) {
        setSelectedTimestamp(Date.now() + mins * 60_000, false)
      }
    }
  }

  const applyQuickTimePreset = (kind: '10m' | '15m' | '30m' | '1h' | 'tonight' | 'tomorrow9') => {
    const nowMs = Date.now()
    const d = new Date(nowMs)
    if (kind === '10m') {
      setSelectedTimestamp(nowMs + 10 * 60_000, true)
    } else if (kind === '15m') {
      setSelectedTimestamp(nowMs + 15 * 60_000, true)
    } else if (kind === '30m') {
      setSelectedTimestamp(nowMs + 30 * 60_000, true)
    } else if (kind === '1h') {
      setSelectedTimestamp(nowMs + 60 * 60_000, true)
    } else if (kind === 'tonight') {
      d.setHours(20, 0, 0, 0)
      if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1)
      setSelectedTimestamp(d.getTime(), true)
    } else {
      d.setDate(d.getDate() + 1)
      d.setHours(9, 0, 0, 0)
      setSelectedTimestamp(d.getTime(), true)
    }
  }

  const selectCalendarDay = (dayDate: Date) => {
    const base = new Date(remindAt ?? defaultScheduledTime(Date.now()))
    const next = new Date(
      dayDate.getFullYear(),
      dayDate.getMonth(),
      dayDate.getDate(),
      base.getHours(),
      base.getMinutes(),
      0,
      0
    )
    setSelectedTimestamp(next.getTime(), true)
    setCalendarOpen(false)
    requestAnimationFrame(() => dateTriggerRef.current?.focus())
  }

  const adjustTimeByMinutes = (deltaMinutes: number) => {
    const base = remindAt ?? defaultScheduledTime(Date.now())
    setSelectedTimestamp(base + deltaMinutes * 60_000, true)
  }

  const commitTimeText = (raw: string) => {
    const parsed = parseTimeInput(raw)
    if (!parsed) {
      setTimeInputError('时间格式无效（支持 930、1430、09:30）')
      return
    }
    const base = new Date(remindAt ?? defaultScheduledTime(Date.now()))
    base.setHours(parsed.hour, parsed.minute, 0, 0)
    setSelectedTimestamp(base.getTime(), true)
  }

  const commitIsoDateText = (raw: string) => {
    const parsed = parseDateInput(raw)
    if (!parsed) {
      setIsoDateError('请输入有效日期 YYYY-MM-DD')
      return
    }
    const base = new Date(remindAt ?? defaultScheduledTime(Date.now()))
    const next = new Date(parsed.year, parsed.month - 1, parsed.day, base.getHours(), base.getMinutes(), 0, 0)
    setSelectedTimestamp(next.getTime(), true)
  }

  // Live natural-language hint only when in 'todo' mode and user didn't suppress it
  const naturalHint = useMemo(() => {
    if (editingItem || reminderMode !== 'todo' || naturalSuppressedRef.current || !title.trim()) return null
    const parsed = parseNaturalReminderInput(title, nowTick)
    return parsed.matchedText && parsed.mode !== 'todo' ? parsed : null
  }, [editingItem, reminderMode, title, nowTick])

  const effectiveRemindAt = remindAt ?? defaultScheduledTime(nowTick)

  const pastTimeWarning = useMemo(() => {
    if (reminderMode === 'todo' || remindAt === null) return null
    if (remindAt > nowTick) return null
    const d = new Date(remindAt)
    const clock = formatClockFromDate(d)
    const tomorrow = new Date(nowTick)
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(d.getHours(), d.getMinutes(), 0, 0)
    return {
      label: `${formatDateDisplay(remindAt, nowTick)} ${clock} 已过`,
      suggestedTs: tomorrow.getTime(),
      suggestedLabel: `改为明天 ${clock}`
    }
  }, [reminderMode, remindAt, nowTick])

  const intervalWindowConflict = useMemo(() => {
    if (reminderMode !== 'interval' || !parsedIntervalMinutes || !resolvedWindow.valid || remindAt === null) {
      return null
    }
    if (isAllowedIntervalInstant(remindAt, intervalDays, resolvedWindow.startMin, resolvedWindow.endMin)) {
      return null
    }
    const nextValid = computeNextIntervalOccurrence(
      {
        intervalMinutes: parsedIntervalMinutes,
        daysRule: intervalDays,
        windowStartMin: resolvedWindow.startMin,
        windowEndMin: resolvedWindow.endMin,
        anchorAt: remindAt
      },
      Math.max(nowTick, remindAt),
      { inclusive: true }
    )
    return { nextValid }
  }, [reminderMode, parsedIntervalMinutes, resolvedWindow, remindAt, intervalDays, nowTick])

  const nextThreePreview = useMemo(() => {
    if (reminderMode !== 'interval' || !parsedIntervalMinutes || !resolvedWindow.valid || remindAt === null) {
      return []
    }
    return previewNextOccurrences(
      {
        intervalMinutes: parsedIntervalMinutes,
        daysRule: intervalDays,
        windowStartMin: resolvedWindow.startMin,
        windowEndMin: resolvedWindow.endMin,
        anchorAt: remindAt
      },
      Math.max(nowTick, remindAt),
      3
    )
  }, [reminderMode, parsedIntervalMinutes, resolvedWindow, remindAt, intervalDays, nowTick])

  const intervalError =
    reminderMode === 'interval' && !parsedIntervalMinutes
      ? intervalUnit === 'hours'
        ? '请输入 1–24 的正整数小时'
        : '请输入 1–1440 的正整数分钟'
      : ''

  const canSubmit = Boolean(
    title.trim() &&
      !saving &&
      !timeInputError &&
      !isoDateError &&
      (reminderMode !== 'interval' || (Boolean(parsedIntervalMinutes) && resolvedWindow.valid && nextThreePreview.length > 0))
  )

  const handleSubmit = async () => {
    if (!canSubmit) return
    const trimmed = title.trim()
    const currentNow = Date.now()
    let finalTitle = trimmed
    let finalMode = reminderMode
    let finalRemindAt = reminderMode === 'todo' ? null : effectiveRemindAt
    // Synchronously validate & apply any uncommitted date/time text typed right before Mod+Enter
    if (finalMode === 'scheduled' || finalMode === 'interval') {
      const base = new Date(finalRemindAt ?? defaultScheduledTime(currentNow))
      if (isoDateInput.trim() && isoDateInput.trim() !== formatIsoDate(base.getTime())) {
        const parsedDate = parseDateInput(isoDateInput)
        if (!parsedDate) {
          setIsoDateError('请输入有效日期 YYYY-MM-DD')
          return
        }
        base.setFullYear(parsedDate.year, parsedDate.month - 1, parsedDate.day)
      }
      if (timeInputText.trim() && timeInputText.trim() !== formatClockFromDate(base)) {
        const parsedTime = parseTimeInput(timeInputText)
        if (!parsedTime) {
          setTimeInputError('时间格式无效（支持 930、1430、09:30）')
          return
        }
        base.setHours(parsedTime.hour, parsedTime.minute, 0, 0)
      }
      base.setSeconds(0, 0)
      finalRemindAt = base.getTime()
    }
    let finalRepeat: ReminderRepeatRule = reminderMode === 'scheduled' ? repeatRule : 'none'
    let finalIntervalMins = reminderMode === 'interval' ? parsedIntervalMinutes : null
    let finalIntervalDays = intervalDays
    let finalWinStart = resolvedWindow.startMin
    let finalWinEnd = resolvedWindow.endMin
    let finalAnchorAt = finalRemindAt

    // If user typed a natural-language phrase in todo mode without suppressing it, apply cleanly
    if (!editingItem && finalMode === 'todo' && !naturalSuppressedRef.current) {
      const parsed = parseNaturalReminderInput(trimmed, currentNow)
      if (parsed.matchedText && parsed.mode !== 'todo') {
        finalTitle = parsed.cleanTitle
        finalMode = parsed.mode
        finalRemindAt = parsed.remindAt
        finalAnchorAt = parsed.anchorAt ?? parsed.remindAt
        finalRepeat = parsed.mode === 'scheduled' ? parsed.repeatRule : 'none'
        finalIntervalMins = parsed.mode === 'interval' ? parsed.intervalMinutes : null
        if (parsed.mode === 'interval') {
          if (parsed.intervalDays) finalIntervalDays = parsed.intervalDays
          if (parsed.windowStartMin !== undefined && parsed.windowEndMin !== undefined) {
            finalWinStart = parsed.windowStartMin
            finalWinEnd = parsed.windowEndMin
          } else if (parsed.startLabel) {
            finalWinStart = null
            finalWinEnd = null
          }
        }
      }
    }

    await onSave({
      title: finalTitle,
      detail: detail.trim(),
      mode: finalMode,
      remindAt: finalMode === 'todo' ? null : finalRemindAt,
      repeatRule: finalMode === 'scheduled' && finalRemindAt ? finalRepeat : 'none',
      intervalMinutes: finalMode === 'interval' ? finalIntervalMins : null,
      intervalDays: finalMode === 'interval' ? finalIntervalDays : 'daily',
      windowStartMin: finalMode === 'interval' ? finalWinStart : null,
      windowEndMin: finalMode === 'interval' ? finalWinEnd : null,
      anchorAt: finalMode === 'interval' ? finalAnchorAt : null,
      priority,
      noteId: editingItem ? editingItem.noteId : linkNote && activeNoteId ? activeNoteId : null
    })
  }

  const submitRef = useRef(handleSubmit)
  submitRef.current = handleSubmit

  useEffect(() => {
    onStateChange?.({
      canSubmit,
      mode: reminderMode,
      dirty,
      submit: () => void submitRef.current(),
      calendarOpen,
      closeCalendar: () => {
        setCalendarOpen(false)
        requestAnimationFrame(() => dateTriggerRef.current?.focus())
      }
    })
  }, [canSubmit, reminderMode, dirty, calendarOpen, onStateChange])

  const calendarCells = useMemo(() => buildCalendarDays(viewYear, viewMonth), [viewYear, viewMonth])
  const todayIso = formatIsoDate(nowTick)
  const selectedIso = formatIsoDate(effectiveRemindAt)

  const summaryText = formatReminderDraftSummary({
    mode: reminderMode,
    remindAt: reminderMode === 'todo' ? null : effectiveRemindAt,
    repeatRule,
    intervalMinutes: parsedIntervalMinutes,
    intervalDays,
    windowStartMin: resolvedWindow.startMin,
    windowEndMin: resolvedWindow.endMin,
    nowMs: nowTick
  })

  const tonightLabel = new Date(nowTick).getHours() >= 20 ? '明晚 20 点' : '今晚 20 点'
  const isModalLayout = layout === 'modal'

  const headerControls = (
    <>
      {errorMessage && (
        <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-footnote text-danger flex items-center gap-2">
          <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* 1. Title Input */}
      <div className="space-y-2">
        <TextField
          ref={titleInputRef}
          aria-label="提醒标题"
          value={title}
          disabled={saving}
          placeholder={
            reminderMode === 'interval'
              ? '如：起身活动、喝水'
              : '提醒事项，如：明早 9 点开会 / 每隔 45 分钟喝水'
          }
          className="font-medium"
          onChange={(e) => {
            setTitle(e.target.value)
            setDirty(true)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !detailOpen || reminderMode === 'todo')) {
              e.preventDefault()
              void handleSubmit()
            }
          }}
        />

        {!naturalHint && !editingItem && reminderMode === 'todo' && title.trim().length >= 4 && (
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="plain"
              size="xs"
              type="button"
              loading={aiParsing}
              icon={<Sparkles size={12} strokeWidth={1.75} className="text-accent" />}
              onClick={async () => {
                setAiParsing(true)
                setAiParseError('')
                try {
                  const nowStr = new Date().toLocaleString('zh-CN', { hour12: false })
                  const res = await window.api?.runAiJob?.<{
                    title?: string
                    dueAt?: string | null
                    repeat?: 'none' | 'daily' | 'weekly' | 'monthly'
                    note?: string
                  }>({
                    capability: 'daily.parse-reminder',
                    surface: 'reminder-editor',
                    tier: 'fast',
                    userPrompt: `请将自然语言提醒解析为严格 JSON 对象 {"title":"事项","dueAt":"YYYY-MM-DD HH:mm 或 null","repeat":"none"|"daily"|"weekly"|"monthly","note":""}。当前时间：${nowStr}\n用户输入：${title.trim()}`
                  })
                  if (!res || !res.ok) {
                    setAiParseError(res?.error || 'AI 未配置或解析失败')
                    return
                  }
                  if (res.data.title?.trim()) setTitle(res.data.title.trim())
                  if (res.data.note?.trim()) {
                    setDetail(res.data.note.trim())
                    setDetailOpen(true)
                  }
                  if (res.data.dueAt && res.data.dueAt !== 'null') {
                    const ts = Date.parse(res.data.dueAt.replace(' ', 'T'))
                    if (Number.isFinite(ts)) {
                      setReminderMode('scheduled')
                      setSelectedTimestamp(ts, true)
                      if (res.data.repeat && (res.data.repeat === 'none' || res.data.repeat === 'daily' || res.data.repeat === 'weekly')) {
                        setRepeatRule(res.data.repeat)
                      }
                    }
                  }
                  setDirty(true)
                } finally {
                  setAiParsing(false)
                }
              }}
            >
              规则未命中？让 AI 解析时间（确认后创建）
            </Button>
            {aiParseError && <span className="text-caption text-danger truncate">{aiParseError}</span>}
          </div>
        )}

        {naturalHint && (
          <Button
            variant="plain"
            size="xs"
            type="button"
            pressed
            onClick={() => {
              setTitle(naturalHint.cleanTitle)
              setReminderMode(naturalHint.mode)
              if (naturalHint.remindAt) setSelectedTimestamp(naturalHint.remindAt, true)
              if (naturalHint.mode === 'scheduled') setRepeatRule(naturalHint.repeatRule)
              if (naturalHint.mode === 'interval' && naturalHint.intervalMinutes) {
                if (naturalHint.intervalMinutes >= 60 && naturalHint.intervalMinutes % 60 === 0) {
                  setIntervalValue(String(naturalHint.intervalMinutes / 60))
                  setIntervalUnit('hours')
                } else {
                  setIntervalValue(String(naturalHint.intervalMinutes))
                  setIntervalUnit('minutes')
                }
                if (naturalHint.intervalDays) {
                  setIntervalDays(naturalHint.intervalDays)
                }
                if (naturalHint.windowStartMin !== undefined && naturalHint.windowEndMin !== undefined) {
                  if (naturalHint.windowStartMin === null || naturalHint.windowEndMin === null) {
                    setWindowPreset('all-day')
                  } else if (naturalHint.windowStartMin === 540 && naturalHint.windowEndMin === 1080) {
                    setWindowPreset('work-hours')
                  } else {
                    setWindowPreset('custom')
                    setCustomStartText(formatMinutesAsClock(naturalHint.windowStartMin))
                    setCustomEndText(formatMinutesAsClock(naturalHint.windowEndMin))
                  }
                } else if (naturalHint.startLabel) {
                  setWindowPreset('all-day')
                }
              }
              setDirty(true)
            }}
            className="w-full justify-between"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Sparkles size={13} strokeWidth={1.75} className="shrink-0" />
              <span className="truncate">
                {naturalHint.mode === 'interval'
                  ? `识别到间隔：${formatNaturalIntervalSummary(naturalHint)}`
                  : `识别到时间：${naturalHint.remindAt ? `${formatDateDisplay(naturalHint.remindAt, nowTick)} ${formatClockFromDate(new Date(naturalHint.remindAt))}` : ''}`}
              </span>
            </span>
            <span className="shrink-0 underline">应用</span>
          </Button>
        )}
      </div>

      {/* 2. Three Explicit Reminder Modes */}
      <SegmentedControl
        fullWidth
        size="sm"
        label="提醒模式"
        value={reminderMode}
        options={[
          { value: 'todo', label: '仅待办' },
          { value: 'scheduled', label: '定时提醒' },
          { value: 'interval', label: '间隔提醒' }
        ]}
        onChange={handleModeSwitch}
      />
    </>
  )

  const bodyControls = (
    <>
      {/* 2b. Todo-only clean inline notes & priority card in modal layout (avoids empty void in fixed-height dialog) */}
      {isModalLayout && reminderMode === 'todo' && (
        <div className="space-y-3">
          <div className="rounded-lg bg-subtle/60 px-3 py-2 text-caption text-secondary">
            {summaryText}
          </div>

          <div className="space-y-1.5">
            <span className="block text-footnote font-medium text-secondary">备注（可选）</span>
            <TextArea
              rows={5}
              aria-label="备注（可选）"
              placeholder="添加备注（选填）…"
              disabled={saving}
              value={detail}
              onChange={(e) => {
                setDetail(e.target.value)
                setDirty(true)
              }}
            />
          </div>

          <div className="rounded-lg border border-separator/80 bg-subtle/30 px-3 py-2.5 space-y-2.5">
            <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
              <div className="flex items-center gap-2 min-w-0">
                <Flag size={14} strokeWidth={1.75} className={priority === 1 ? 'text-warning shrink-0' : 'text-tertiary shrink-0'} />
                <div className="min-w-0">
                  <div className="text-caption font-medium text-primary leading-snug">标记为重要</div>
                  <div className="text-caption text-tertiary leading-tight">在待办列表中高亮突出显示</div>
                </div>
              </div>
              <Switch
                checked={priority === 1}
                ariaLabel="标记为重要"
                disabled={saving}
                onChange={(checked) => {
                  setPriority(checked ? 1 : 0)
                  setDirty(true)
                }}
              />
            </label>

            {!editingItem && activeNoteId && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-separator/60">
                <div className="flex items-center gap-2 min-w-0">
                  <Link2 size={14} strokeWidth={1.75} className={linkNote ? 'text-accent shrink-0' : 'text-tertiary shrink-0'} />
                  <div className="min-w-0">
                    <div className="text-caption font-medium text-primary leading-snug">关联当前笔记</div>
                    {activeNoteTitle && (
                      <div className="text-caption text-tertiary truncate leading-tight">《{activeNoteTitle}》</div>
                    )}
                  </div>
                </div>
                <Switch
                  checked={linkNote}
                  ariaLabel="关联当前笔记"
                  onChange={(checked) => {
                    setLinkNote(checked)
                    setDirty(true)
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. Interval Configuration (Only in Interval Mode) */}
      {reminderMode === 'interval' && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="text-footnote text-secondary shrink-0">每隔</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="间隔数值"
              value={intervalValue}
              disabled={saving}
              onChange={(e) => applyIntervalChange(e.target.value, intervalUnit)}
              className="w-16 h-8 px-2.5 rounded-md border border-separator bg-window text-body text-primary text-center tabular-nums focus:outline-none focus:border-accent"
            />
            <DropdownSelect
              size="sm"
              ariaLabel="间隔单位"
              className="!w-24 shrink-0"
              value={intervalUnit}
              options={[
                { value: 'minutes', label: '分钟' },
                { value: 'hours', label: '小时' }
              ]}
              onChange={(val) => {
                const nextUnit = val === 'hours' ? 'hours' : 'minutes'
                const curMins = parsedIntervalMinutes ?? defaults.intervalMinutes
                const nextVal =
                  nextUnit === 'hours'
                    ? String(Math.max(1, Math.min(24, Math.round(curMins / 60))))
                    : String(Math.max(1, Math.min(1440, curMins)))
                applyIntervalChange(nextVal, nextUnit)
              }}
            />
            <span className="text-footnote text-secondary shrink-0">提醒一次</span>
          </div>

          {intervalError && <p className="text-caption text-danger">{intervalError}</p>}

          <div className="flex flex-wrap gap-1.5">
            {INTERVAL_PRESETS.map((preset) => {
              const active = parsedIntervalMinutes === preset.minutes
              return (
                <FilterChip
                  key={preset.minutes}
                  active={active}
                  disabled={saving}
                  onClick={() => {
                    if (preset.minutes >= 60 && preset.minutes % 60 === 0) {
                      applyIntervalChange(String(preset.minutes / 60), 'hours')
                    } else {
                      applyIntervalChange(String(preset.minutes), 'minutes')
                    }
                  }}
                >
                  {preset.label}
                </FilterChip>
              )
            })}
          </div>
        </div>
      )}

      {/* 4. Unified Date & Time Picker (Scheduled & Interval Modes) */}
      {reminderMode !== 'todo' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-footnote font-medium text-primary">
              {reminderMode === 'interval' ? '首次提醒' : '提醒时间'}
            </span>
            <Button
              size="xs"
              variant="plain"
              onClick={() => setMorePresetsOpen((v) => !v)}
            >
              {morePresetsOpen ? '收起快捷' : '更多快捷'}
            </Button>
          </div>

          {/* Primary 4 Quick Presets */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: '15m', label: '15 分后' },
                { key: '30m', label: '30 分后' },
                { key: '1h', label: '1 小时后' },
                { key: 'tomorrow9', label: '明早 9 点' }
              ] as const
            ).map((preset) => (
              <FilterChip
                key={preset.key}
                disabled={saving}
                onClick={() => applyQuickTimePreset(preset.key)}
              >
                {preset.label}
              </FilterChip>
            ))}
            {morePresetsOpen && (
              <>
                <FilterChip disabled={saving} onClick={() => applyQuickTimePreset('10m')}>
                  10 分后
                </FilterChip>
                <FilterChip disabled={saving} onClick={() => applyQuickTimePreset('tonight')}>
                  {tonightLabel}
                </FilterChip>
              </>
            )}
          </div>

          {/* Single-Line Date Button + Direct-Editable Time Input */}
          <div className="flex items-center gap-2">
            <Button
              ref={dateTriggerRef}
              type="button"
              variant="secondary"
              size="md"
              pressed={calendarOpen}
              disabled={saving}
              aria-expanded={calendarOpen}
              aria-label="选择提醒日期"
              onClick={() => setCalendarOpen((v) => !v)}
              className="flex-1 min-w-0 justify-center"
              icon={<CalendarDays size={14} strokeWidth={1.75} />}
            >
              <span className="truncate tabular-nums">{formatDateDisplay(effectiveRemindAt, nowTick)}</span>
            </Button>

            <div className="flex items-center gap-1 shrink-0">
              <div className="relative">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="提醒时刻"
                  value={timeInputText}
                  disabled={saving}
                  onFocus={() => setTimeFocused(true)}
                  onBlur={() => {
                    setTimeFocused(false)
                    commitTimeText(timeInputText)
                  }}
                  onChange={(e) => {
                    setTimeInputText(e.target.value)
                    setTimeInputError('')
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      adjustTimeByMinutes(1)
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      adjustTimeByMinutes(-1)
                    } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault()
                      e.stopPropagation()
                      commitTimeText(timeInputText)
                    }
                  }}
                  className={`w-[78px] h-8 px-2.5 rounded-lg border bg-window text-footnote font-medium text-primary text-center tabular-nums focus:outline-none ${
                    timeInputError ? 'border-danger' : 'border-separator focus:border-accent'
                  }`}
                />
              </div>
              {timeFocused && (
                <div className="flex items-center gap-0.5">
                  <IconButton
                    size="sm"
                    label="减 5 分钟"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => adjustTimeByMinutes(-5)}
                  >
                    <Minus size={12} strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label="加 5 分钟"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => adjustTimeByMinutes(5)}
                  >
                    <Plus size={12} strokeWidth={1.75} />
                  </IconButton>
                </div>
              )}
            </div>
          </div>

          {timeInputError && <p className="text-caption text-danger">{timeInputError}</p>}

          {/* Inline Month Calendar (Monday-first, zero nested popups) */}
          {calendarOpen && (
            <div
              role="dialog"
              aria-label="选择日期"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setCalendarOpen(false)
                  requestAnimationFrame(() => dateTriggerRef.current?.focus())
                }
              }}
              className="rounded-lg border border-separator bg-window p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <IconButton
                  size="sm"
                  label="上个月"
                  onClick={() => {
                    if (viewMonth === 0) {
                      setViewYear((y) => y - 1)
                      setViewMonth(11)
                    } else {
                      setViewMonth((m) => m - 1)
                    }
                  }}
                >
                  <ChevronLeft size={15} strokeWidth={1.75} />
                </IconButton>
                <Button
                  variant="plain"
                  size="xs"
                  type="button"
                  onClick={() => {
                    const today = new Date(nowTick)
                    setViewYear(today.getFullYear())
                    setViewMonth(today.getMonth())
                  }}
                  title="回到本月"
                  className="font-semibold text-primary tabular-nums"
                >
                  {viewYear} 年 {viewMonth + 1} 月
                </Button>
                <IconButton
                  size="sm"
                  label="下个月"
                  onClick={() => {
                    if (viewMonth === 11) {
                      setViewYear((y) => y + 1)
                      setViewMonth(0)
                    } else {
                      setViewMonth((m) => m + 1)
                    }
                  }}
                >
                  <ChevronRight size={15} strokeWidth={1.75} />
                </IconButton>
              </div>

              <div className="grid grid-cols-7 gap-0.5 text-center">
                {WEEKDAY_HEADERS.map((w) => (
                  <span key={w} className="h-6 leading-6 text-caption text-tertiary">
                    {w}
                  </span>
                ))}
                {calendarCells.map(({ date, inMonth }) => {
                  const iso = formatIsoDate(date.getTime())
                  const isToday = iso === todayIso
                  const isSelected = iso === selectedIso
                  return (
                    <button
                      key={iso}
                      type="button"
                      data-composite-row
                      onClick={() => selectCalendarDay(date)}
                      className={`h-8 rounded-md text-caption tabular-nums transition-colors ${
                        isSelected
                          ? 'bg-accent-soft text-accent font-semibold'
                          : isToday
                            ? 'ring-1 ring-accent/50 text-accent font-medium hover:bg-subtle'
                            : inMonth
                              ? 'text-primary hover:bg-subtle'
                              : 'text-tertiary/60 hover:bg-subtle'
                      }`}
                    >
                      {date.getDate()}
                    </button>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-separator/70">
                {(
                  [
                    { label: '今天', offset: 0 },
                    { label: '明天', offset: 1 },
                    { label: '后天', offset: 2 }
                  ] as const
                ).map((item) => (
                  <FilterChip
                    key={item.label}
                    onClick={() => {
                      const d = new Date(nowTick)
                      d.setDate(d.getDate() + item.offset)
                      selectCalendarDay(d)
                    }}
                  >
                    {item.label}
                  </FilterChip>
                ))}
                <FilterChip
                  onClick={() => {
                    const base = new Date(effectiveRemindAt)
                    const nextMon = new Date(getNextMondayAt(base.getHours(), base.getMinutes(), nowTick))
                    selectCalendarDay(nextMon)
                  }}
                >
                  下周一
                </FilterChip>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  aria-label="直接输入日期 YYYY-MM-DD"
                  placeholder="YYYY-MM-DD"
                  value={isoDateInput}
                  onChange={(e) => {
                    setIsoDateInput(e.target.value)
                    setIsoDateError('')
                  }}
                  onBlur={() => commitIsoDateText(isoDateInput)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault()
                      e.stopPropagation()
                      commitIsoDateText(isoDateInput)
                    }
                  }}
                  className="flex-1 h-7 px-2 rounded-md border border-separator bg-subtle/40 text-caption font-mono text-primary focus:outline-none focus:border-accent"
                />
                {isoDateError && <span className="text-caption text-danger">{isoDateError}</span>}
              </div>
            </div>
          )}

          {/* Explicit Past-Time Guard (Never silently mutates user date) */}
          {pastTimeWarning && (
            <div className="rounded-lg border border-warning/30 bg-warning-soft px-2.5 py-2 flex items-center justify-between gap-2 text-caption text-warning">
              <span className="truncate">{pastTimeWarning.label}</span>
              <button
                type="button"
                onClick={() => setSelectedTimestamp(pastTimeWarning.suggestedTs, true)}
                className="shrink-0 font-medium underline hover:opacity-80"
              >
                {pastTimeWarning.suggestedLabel}
              </button>
            </div>
          )}

          {/* Interval Window Conflict Actionable Hint */}
          {intervalWindowConflict && (
            <div className="rounded-lg border border-warning/30 bg-warning-soft px-2.5 py-2 flex items-center justify-between gap-2 text-caption text-warning">
              <span className="truncate">首次时间不在生效时段内</span>
              {intervalWindowConflict.nextValid && (
                <button
                  type="button"
                  onClick={() => setSelectedTimestamp(intervalWindowConflict.nextValid!, true)}
                  className="shrink-0 font-medium underline hover:opacity-80"
                >
                  改到 {formatDateDisplay(intervalWindowConflict.nextValid, nowTick)}{' '}
                  {formatClockFromDate(new Date(intervalWindowConflict.nextValid))}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 5. Repeat Rule (Scheduled Mode) OR Active Days & Time Window (Interval Mode) */}
      {reminderMode === 'scheduled' && (
        <div className="flex items-center justify-between gap-3 pt-1" data-guide-target="widget-reminder-repeat">
          <span className="text-footnote text-secondary shrink-0">重复</span>
          <SegmentedControl
            size="sm"
            aria-label="重复周期"
            value={repeatRule}
            options={REPEAT_OPTIONS}
            onChange={(val) => {
              setRepeatRule(val)
              setDirty(true)
            }}
          />
        </div>
      )}

      {reminderMode === 'interval' && (
        <div className="space-y-2 pt-0.5" data-guide-target="widget-reminder-repeat">
          {isModalLayout ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <span className="block text-caption text-secondary">生效日期</span>
                <DropdownSelect
                  size="sm"
                  ariaLabel="生效日期"
                  className="w-full"
                  value={intervalDays}
                  options={[
                    { value: 'daily', label: '每天' },
                    { value: 'weekdays', label: '周一至周五' }
                  ]}
                  onChange={(val) => {
                    setIntervalDays(val === 'weekdays' ? 'weekdays' : 'daily')
                    setDirty(true)
                  }}
                />
              </div>

              <div className="space-y-1">
                <span className="block text-caption text-secondary">提醒时段</span>
                <DropdownSelect
                  size="sm"
                  ariaLabel="提醒时段"
                  className="w-full"
                  align="right"
                  value={windowPreset}
                  options={[
                    { value: 'all-day', label: '全天' },
                    { value: 'work-hours', label: '09:00 – 18:00' },
                    { value: 'custom', label: '自定义时段' }
                  ]}
                  onChange={(val) => {
                    setWindowPreset(val as WindowPreset)
                    setDirty(true)
                  }}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-footnote text-secondary shrink-0">生效日期</span>
                <DropdownSelect
                  size="sm"
                  ariaLabel="生效日期"
                  className="!w-36 shrink-0"
                  align="right"
                  value={intervalDays}
                  options={[
                    { value: 'daily', label: '每天' },
                    { value: 'weekdays', label: '周一至周五' }
                  ]}
                  onChange={(val) => {
                    setIntervalDays(val === 'weekdays' ? 'weekdays' : 'daily')
                    setDirty(true)
                  }}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-footnote text-secondary shrink-0">提醒时段</span>
                <DropdownSelect
                  size="sm"
                  ariaLabel="提醒时段"
                  className="!w-36 shrink-0"
                  align="right"
                  value={windowPreset}
                  options={[
                    { value: 'all-day', label: '全天' },
                    { value: 'work-hours', label: '09:00 – 18:00' },
                    { value: 'custom', label: '自定义时段' }
                  ]}
                  onChange={(val) => {
                    setWindowPreset(val as WindowPreset)
                    setDirty(true)
                  }}
                />
              </div>
            </>
          )}

          {windowPreset === 'custom' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-end gap-2">
                <input
                  type="text"
                  aria-label="开始时段"
                  value={customStartText}
                  onChange={(e) => {
                    setCustomStartText(e.target.value)
                    setDirty(true)
                  }}
                  onBlur={() => {
                    const p = parseTimeInput(customStartText)
                    if (p) setCustomStartText(formatMinutesAsClock(p.hour * 60 + p.minute))
                  }}
                  className="w-20 h-7 px-2 rounded-md border border-separator bg-window text-caption text-center font-mono tabular-nums focus:outline-none focus:border-accent"
                />
                <span className="text-caption text-tertiary">至</span>
                <input
                  type="text"
                  aria-label="结束时段"
                  value={customEndText}
                  onChange={(e) => {
                    setCustomEndText(e.target.value)
                    setDirty(true)
                  }}
                  onBlur={() => {
                    const p = parseTimeInput(customEndText)
                    if (p) setCustomEndText(formatMinutesAsClock(p.hour * 60 + p.minute))
                  }}
                  className="w-20 h-7 px-2 rounded-md border border-separator bg-window text-caption text-center font-mono tabular-nums focus:outline-none focus:border-accent"
                />
              </div>
              {!resolvedWindow.valid && (
                <p className="text-caption text-danger text-right">{resolvedWindow.error}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* 6. Live Summary Strip & Next-3 Preview */}
      {reminderMode === 'scheduled' && (
        <div className="rounded-lg bg-accent-soft px-3 py-2 text-caption font-medium text-accent tabular-nums">
          {summaryText}
        </div>
      )}

      {reminderMode === 'interval' && isModalLayout && (
        <div className="rounded-lg border border-separator/80 bg-subtle/40 px-3 py-2 space-y-2">
          <div className="text-caption font-medium text-accent tabular-nums leading-snug">
            {summaryText}
          </div>
          {nextThreePreview.length > 0 && (
            <div className="grid grid-cols-3 gap-1.5">
              {nextThreePreview.map((ts, index) => {
                const row = formatOccurrencePreviewRow(ts, nowTick)
                return (
                  <div
                    key={`${ts}-${index}`}
                    className="rounded-md bg-window/90 border border-separator/70 px-2 py-1 flex items-center justify-between gap-1 text-caption tabular-nums"
                  >
                    <span className="text-tertiary truncate">{row.dateLabel.replace(/\s*周[一二三四五六日]$/, '')}</span>
                    <span className="font-mono font-semibold text-accent shrink-0">{row.timeLabel}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {reminderMode === 'interval' && !isModalLayout && (
        <>
          <div className="rounded-lg bg-accent-soft px-3 py-2 text-caption font-medium text-accent tabular-nums">
            {summaryText}
          </div>
          {nextThreePreview.length > 0 && (
            <div className="rounded-lg border border-separator bg-subtle/40 px-3 py-2 space-y-1.5">
              <div className="flex items-center gap-1.5 text-caption font-medium text-secondary">
                <Clock size={12} strokeWidth={1.75} />
                <span>接下来三次提醒</span>
              </div>
              <div className="divide-y divide-separator/60">
                {nextThreePreview.map((ts, index) => {
                  const row = formatOccurrencePreviewRow(ts, nowTick)
                  return (
                    <div key={`${ts}-${index}`} className="py-1 flex items-center justify-between gap-2 text-caption tabular-nums">
                      <span className="text-secondary">{row.dateLabel}</span>
                      <span className="font-mono font-medium text-accent">{row.timeLabel}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* 7. Low-Emphasis Metadata Footer (+ 备注, 重要, 关联笔记) */}
      {(!isModalLayout || reminderMode !== 'todo') && (
        <div className="pt-1 border-t border-separator/70 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="plain"
              size="xs"
              type="button"
              onClick={() => setDetailOpen((v) => !v)}
            >
              {detailOpen ? '收起备注' : '+ 备注'}
            </Button>
            <Button
              variant="plain"
              size="xs"
              type="button"
              pressed={priority === 1}
              disabled={saving}
              icon={<Flag size={13} strokeWidth={1.75} className={priority === 1 ? 'text-warning' : ''} />}
              onClick={() => {
                setPriority((p) => (p === 1 ? 0 : 1))
                setDirty(true)
              }}
            >
              重要
            </Button>
          </div>

          {detailOpen && (
            <TextArea
              rows={2}
              autoGrow
              aria-label="备注（可选）"
              placeholder="补充细节或说明（可选）…"
              disabled={saving}
              value={detail}
              onChange={(e) => {
                setDetail(e.target.value)
                setDirty(true)
              }}
            />
          )}

          {!editingItem && activeNoteId && (
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 size={14} strokeWidth={1.75} className={linkNote ? 'text-accent shrink-0' : 'text-tertiary shrink-0'} />
                <div className="min-w-0">
                  <div className="text-caption font-medium text-primary leading-snug">关联当前笔记</div>
                  {activeNoteTitle && (
                    <div className="text-caption text-tertiary truncate leading-tight">《{activeNoteTitle}》</div>
                  )}
                </div>
              </div>
              <Switch
                checked={linkNote}
                ariaLabel="关联当前笔记"
                onChange={(checked) => {
                  setLinkNote(checked)
                  setDirty(true)
                }}
              />
            </div>
          )}
        </div>
      )}
    </>
  )

  if (isModalLayout) {
    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 pt-3.5 pb-3 border-b border-separator/60 space-y-2.5">
          {headerControls}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-4 py-3 space-y-2.5">
          {bodyControls}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {headerControls}
      {bodyControls}
    </div>
  )
}
