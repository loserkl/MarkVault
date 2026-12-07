import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpToLine,
  Bell,
  BellRing,
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Flag,
  GripVertical,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Send,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Trash2,
  Volume2,
  X
} from 'lucide-react'
import type {
  DailySummary,
  FocusTimerState,
  NotificationPreferences,
  ReminderItem,
  ReminderRepeatRule
} from '@shared/types'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { formatShortcut, SatinCollapse } from '../ui'
import {
  formatFriendlyRemindTime,
  formatReminderCountdown,
  getReminderTickIntervalMs
} from './SmartTimePicker'
import { ReminderEditorSheet, type ReminderDraftSavePayload } from './ReminderEditorSheet'

type WidgetTab = 'tasks' | 'memo' | 'focus'

const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const MEMO_PREFIX_CHIPS = [
  { label: '灵感', prefix: '💡 ' },
  { label: '会议', prefix: '📝 会议：' },
  { label: '进展', prefix: '✅ 进展：' },
  { label: '备忘', prefix: '📌 ' }
]

interface SheetDraftState {
  open: boolean
  mode: 'create' | 'edit'
  initialTitle: string
  initialRemindAt: number | null
  initialRepeatRule: ReminderRepeatRule
  editingItem: ReminderItem | null
}

const CLOSED_SHEET: SheetDraftState = {
  open: false,
  mode: 'create',
  initialTitle: '',
  initialRemindAt: null,
  initialRepeatRule: 'none',
  editingItem: null
}

export const DesktopWidget: React.FC = () => {
  const [tab, setTab] = useState<WidgetTab>('tasks')
  const [pinned, setPinned] = useState(true)
  const [compact, setCompact] = useState(false)
  const [anchoredToTray, setAnchoredToTray] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [closingWidget, setClosingWidget] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusLabelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isMac = useMemo(() => navigator.platform.toLowerCase().includes('mac'), [])
  const [hasVault, setHasVault] = useState(true)
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [summary, setSummary] = useState<DailySummary | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [showCompleted, setShowCompleted] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>({
    systemNotification: true,
    floatingPopup: true,
    soundEnabled: true
  })

  // Ultra-clean Quick Capture Input + Popup Reminder Editor Sheet
  const [quickInput, setQuickInput] = useState('')
  const [ignoreNatural, setIgnoreNatural] = useState(false)
  const [sheet, setSheet] = useState<SheetDraftState>(CLOSED_SHEET)
  const quickInputRef = useRef<HTMLInputElement | null>(null)

  // Quick Memo Composer
  const [memoText, setMemoText] = useState('')
  const [savingMemo, setSavingMemo] = useState(false)
  const memoInputRef = useRef<HTMLTextAreaElement | null>(null)
  const pendingFocusMemoRef = useRef(false)

  // Main-Process Backed Focus Timer State (survives closing widget!)
  const [focusState, setFocusState] = useState<FocusTimerState>({
    running: false,
    presetMinutes: 25,
    remainingSeconds: 25 * 60,
    endAt: null,
    label: '',
    logToDaily: true
  })
  const [displayFocusSec, setDisplayFocusSec] = useState(25 * 60)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flash = useCallback((msg: string) => {
    setFeedback(msg)
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 2600)
  }, [])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  // Theme, widget state, notification prefs & focus timer sync
  useEffect(() => {
    let activeTheme: 'system' | 'light' | 'dark' = 'system'
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = activeTheme === 'dark' || (activeTheme === 'system' && mq.matches)
      document.documentElement.classList.toggle('dark', dark)
    }

    void window.api.getAppConfig().then((cfg) => {
      activeTheme = cfg.theme
      setHasVault(Boolean(cfg.currentVaultPath))
      apply()
    })
    void window.api.getWidgetState().then((st) => {
      setPinned(st.alwaysOnTop)
      setCompact(st.compact)
      setAnchoredToTray(st.anchoredToTray)
    })
    void window.api.getNotificationPrefs().then(setNotifPrefs)
    void window.api.getFocusState().then((fs) => {
      setFocusState(fs)
      setDisplayFocusSec(fs.remainingSeconds)
    })

    mq.addEventListener('change', apply)
    const unsubTheme = window.api.onThemeChanged((next) => {
      activeTheme = next
      apply()
    })
    const unsubWidget = window.api.onWidgetStateChanged((st) => {
      setPinned(st.alwaysOnTop)
      setCompact(st.compact)
      setAnchoredToTray(st.anchoredToTray)
    })
    const unsubFocus = window.api.onFocusStateChanged((fs) => {
      setFocusState(fs)
      setDisplayFocusSec(fs.remainingSeconds)
    })
    const unsubPrefs = window.api.onNotificationPrefsChanged(setNotifPrefs)

    return () => {
      mq.removeEventListener('change', apply)
      unsubTheme()
      unsubWidget()
      unsubFocus()
      unsubPrefs()
    }
  }, [])

  // Smooth 1s UI repaint ONLY while Focus Timer is actively counting down
  useEffect(() => {
    if (!focusState.running || !focusState.endAt) {
      setDisplayFocusSec(focusState.remainingSeconds)
      return
    }
    const update = () => {
      if (!focusState.endAt) return
      setDisplayFocusSec(Math.max(0, Math.ceil((focusState.endAt - Date.now()) / 1000)))
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [focusState.running, focusState.endAt, focusState.remainingSeconds])

  useEffect(() => {
    if (!compact && tab === 'memo' && pendingFocusMemoRef.current) {
      pendingFocusMemoRef.current = false
      requestAnimationFrame(() => memoInputRef.current?.focus())
    }
  }, [compact, tab])

  const loadData = useCallback(async () => {
    try {
      const cfg = await window.api.getAppConfig()
      if (!cfg.currentVaultPath) {
        setHasVault(false)
        setReminders([])
        setSummary(null)
        return
      }
      setHasVault(true)
      const [list, sum] = await Promise.all([
        window.api.listReminders({ includeDone: true }),
        window.api.getDailySummary()
      ])
      setNowMs(Date.now())
      setReminders(list)
      setSummary(sum)
    } catch {
      // ignore transient reload error
    }
  }, [])

  useEffect(() => {
    void loadData()
    const unsubRem = window.api.onRemindersChanged(() => void loadData())
    const unsubVault = window.api.onVaultReloaded(() => void loadData())
    return () => {
      unsubRem()
      unsubVault()
    }
  }, [loadData])

  const handleCloseWidget = useCallback(() => {
    if (closingWidget) return
    setClosingWidget(true)
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      void window.api.closeWidget().finally(() => setClosingWidget(false))
    }, 155)
  }, [closingWidget])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      if (focusLabelTimerRef.current) clearTimeout(focusLabelTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const mod = isMac ? e.metaKey : e.ctrlKey
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === '1') {
          e.preventDefault()
          setTab('tasks')
          return
        }
        if (e.key === '2') {
          e.preventDefault()
          setTab('memo')
          return
        }
        if (e.key === '3') {
          e.preventDefault()
          setTab('focus')
          return
        }
      }
      if (e.key === 'Escape') {
        if (sheet.open) return
        if (settingsOpen) {
          setSettingsOpen(false)
          return
        }
        const activeEl = document.activeElement as HTMLElement | null
        if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
          activeEl.blur()
          return
        }
        handleCloseWidget()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isMac, settingsOpen, sheet.open, handleCloseWidget])

  useEffect(() => {
    if (!compact && tab === 'tasks' && hasVault && !settingsOpen && !sheet.open) {
      const id = requestAnimationFrame(() => quickInputRef.current?.focus())
      return () => cancelAnimationFrame(id)
    }
    return undefined
  }, [compact, tab, hasVault, settingsOpen, sheet.open])

  const { overdueList, activeList, completedList, nextUpcomingReminder } = useMemo(() => {
    const overdue: ReminderItem[] = []
    const active: ReminderItem[] = []
    const done: ReminderItem[] = []
    let nearest: ReminderItem | null = null
    for (const r of reminders) {
      if (r.isDone) done.push(r)
      else if (r.remindAt !== null && r.remindAt <= nowMs) overdue.push(r)
      else {
        active.push(r)
        if (
          r.remindAt !== null &&
          r.remindAt > nowMs &&
          (!nearest || r.remindAt < (nearest.remindAt ?? Infinity))
        ) {
          nearest = r
        }
      }
    }
    return {
      overdueList: overdue,
      activeList: active,
      completedList: done,
      nextUpcomingReminder: nearest
    }
  }, [reminders, nowMs])

  // Adaptive live countdown ticker for timed reminders (1s when <24h, 60s when >=24h, 0 CPU when none)
  const reminderTickMs = useMemo(
    () => (hasVault ? getReminderTickIntervalMs(reminders, nowMs) : null),
    [hasVault, reminders, nowMs]
  )

  useEffect(() => {
    if (!reminderTickMs) return
    const id = setInterval(() => setNowMs(Date.now()), reminderTickMs)
    return () => clearInterval(id)
  }, [reminderTickMs])

  const naturalParsed = useMemo(() => {
    if (ignoreNatural || !quickInput.trim()) return null
    const p = parseNaturalReminderInput(quickInput)
    return p.remindAt ? p : null
  }, [quickInput, ignoreNatural])

  const openCreateSheet = (prefillTitle = quickInput.trim()) => {
    setSheet({
      open: true,
      mode: 'create',
      initialTitle: prefillTitle,
      initialRemindAt: null,
      initialRepeatRule: 'none',
      editingItem: null
    })
  }

  const openEditSheet = (item: ReminderItem) => {
    setSheet({
      open: true,
      mode: 'edit',
      initialTitle: item.title,
      initialRemindAt: item.remindAt,
      initialRepeatRule: item.repeatRule,
      editingItem: item
    })
  }

  const handleQuickEnterSave = async () => {
    const raw = quickInput.trim()
    if (!raw || !hasVault) return
    let finalTitle = raw
    let remindAt: number | null = null
    let repeatRule: ReminderRepeatRule = 'none'
    if (!ignoreNatural) {
      const p = parseNaturalReminderInput(raw)
      if (p.remindAt) {
        finalTitle = p.cleanTitle
        remindAt = p.remindAt
        repeatRule = p.repeatRule
      }
    }
    await window.api.createReminder({
      title: finalTitle,
      remindAt,
      repeatRule: remindAt ? repeatRule : 'none',
      priority: 0
    })
    setQuickInput('')
    setIgnoreNatural(false)
    flash(remindAt ? `已设提醒 · ${formatFriendlyRemindTime(remindAt)}` : '已添加到待办')
  }

  const handleSheetSave = async (payload: ReminderDraftSavePayload) => {
    if (sheet.mode === 'edit' && sheet.editingItem) {
      await window.api.updateReminder(sheet.editingItem.id, {
        title: payload.title,
        detail: payload.detail,
        remindAt: payload.remindAt,
        repeatRule: payload.repeatRule,
        priority: payload.priority
      })
      flash('提醒已更新')
    } else {
      await window.api.createReminder({
        title: payload.title,
        detail: payload.detail || undefined,
        remindAt: payload.remindAt,
        repeatRule: payload.repeatRule,
        priority: payload.priority
      })
      setQuickInput('')
      setIgnoreNatural(false)
      flash(
        payload.remindAt
          ? `已创建提醒 · ${formatFriendlyRemindTime(payload.remindAt)}`
          : '已添加到待办'
      )
    }
  }

  const handleToggleReminderDone = async (item: ReminderItem) => {
    const updated = await window.api.toggleReminderDone(item.id)
    if (!item.isDone && item.repeatRule !== 'none' && !updated.isDone && updated.remindAt) {
      flash(`今日已完成，下次提醒：${formatFriendlyRemindTime(updated.remindAt)}`)
    } else if (!item.isDone) {
      flash('已标记完成')
    }
  }

  const handleAddMemo = async () => {
    const text = memoText.trim()
    if (!text || !hasVault || savingMemo) return
    setSavingMemo(true)
    try {
      await window.api.appendDailyMemo(text)
      setMemoText('')
      flash('已带时间戳写入今日日记')
    } finally {
      setSavingMemo(false)
    }
  }

  const handleMemoToReminder = (text: string) => {
    setTab('tasks')
    setSheet({
      open: true,
      mode: 'create',
      initialTitle: text.slice(0, 80),
      initialRemindAt: Date.now() + 30 * 60_000,
      initialRepeatRule: 'none',
      editingItem: null
    })
  }

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      flash('已复制到剪贴板')
    } catch {
      flash('复制失败')
    }
  }

  const handleOpenTodayNote = async () => {
    if (!hasVault) {
      await window.api.showMainWindow()
      return
    }
    const { note } = await window.api.openOrCreateDailyNote()
    await window.api.showMainWindow(note.id)
  }

  const handleTogglePin = async () => {
    const next = !pinned
    setPinned(next)
    await window.api.setWidgetPinned(next)
    flash(next ? '已窗口置顶' : '已取消置顶')
  }

  const handleToggleCompact = async (nextCompact?: boolean, targetTab?: WidgetTab) => {
    const next = nextCompact !== undefined ? nextCompact : !compact
    if (!next && targetTab) {
      setTab(targetTab)
      if (targetTab === 'memo') pendingFocusMemoRef.current = true
    }
    setSettingsOpen(false)
    setSheet(CLOSED_SHEET)
    setCompact(next)
    await window.api.setWidgetCompact(next)
  }

  const handleDockToTray = async () => {
    const st = await window.api.dockWidgetToTray()
    setAnchoredToTray(st.anchoredToTray)
    setSettingsOpen(false)
    flash('已贴靠到顶部栏图标下方')
  }

  const handleToggleNotifPref = async (key: keyof NotificationPreferences) => {
    const next = await window.api.updateNotificationPrefs({ [key]: !notifPrefs[key] })
    setNotifPrefs(next)
  }

  const handleTestNotification = async () => {
    await window.api.testNotification()
    flash('已发出测试提醒，请查看屏幕右上角')
  }

  const handleStartPauseFocus = async () => {
    if (focusState.running) {
      await window.api.pauseFocusTimer()
    } else {
      await window.api.startFocusTimer({
        label: focusState.label,
        logToDaily: focusState.logToDaily
      })
    }
  }

  const handleSelectFocusPreset = async (mins: number) => {
    const clamped = Math.max(1, Math.min(180, mins))
    await window.api.resetFocusTimer(clamped)
  }

  const nowDate = new Date()
  const dateTitle = `${nowDate.getMonth() + 1}月${nowDate.getDate()}日`
  const weekdayLabel = WEEKDAYS_ZH[nowDate.getDay()]
  const tabIdx = tab === 'tasks' ? 0 : tab === 'memo' ? 1 : 2

  const focusTotalSec = focusState.presetMinutes * 60
  const focusProgress = Math.max(0, Math.min(1, 1 - displayFocusSec / Math.max(1, focusTotalSec)))
  const focusMinsStr = String(Math.floor(displayFocusSec / 60)).padStart(2, '0')
  const focusSecsStr = String(displayFocusSec % 60).padStart(2, '0')
  const ringCircumference = 2 * Math.PI * 64
  const dueCount = overdueList.length
  const pendingCount = overdueList.length + activeList.length
  const completedTodayCount = summary?.completedTodayCount ?? 0
  const todayTotalCount = pendingCount + completedTodayCount
  const todayProgressPct =
    todayTotalCount > 0 ? Math.round((completedTodayCount / todayTotalCount) * 100) : 0

  const nextCountdown =
    nextUpcomingReminder && nextUpcomingReminder.remindAt !== null
      ? formatReminderCountdown(nextUpcomingReminder.remindAt, nowMs)
      : null

  // Compact Mini Floating Bar Mode (284×46px, crisp micro-rounded-sm bar)
  if (compact) {
    return (
      <div
        className={`h-full w-full px-2.5 flex items-center justify-between gap-2 mv-glass text-primary border border-separator-strong/80 rounded-xl overflow-hidden select-none titlebar-drag ${
          closingWidget ? 'mv-widget-exit' : 'mv-animate-in'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 h-full">
          <GripVertical className="w-3.5 h-3.5 text-tertiary/70 shrink-0" strokeWidth={1.75} />
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              focusState.running
                ? 'bg-accent animate-pulse'
                : dueCount > 0
                  ? 'bg-danger'
                  : nextCountdown?.urgency === 'imminent'
                    ? 'bg-warning mv-pulse-dot'
                    : pendingCount > 0
                      ? 'bg-accent'
                      : 'bg-success'
            }`}
          />
          {focusState.running ? (
            <span className="text-footnote font-mono font-semibold tabular-nums text-accent truncate">
              专注 {focusMinsStr}:{focusSecsStr}
            </span>
          ) : dueCount > 0 ? (
            <span className="text-footnote font-semibold text-danger tabular-nums truncate">
              {dueCount} 条提醒到期
            </span>
          ) : nextUpcomingReminder && nextCountdown ? (
            <span className="flex items-center gap-1.5 min-w-0 text-footnote">
              <span
                className={`font-mono font-semibold tabular-nums shrink-0 ${
                  nextCountdown.urgency === 'imminent'
                    ? 'text-warning'
                    : nextCountdown.urgency === 'soon'
                      ? 'text-accent'
                      : 'text-primary'
                }`}
              >
                {nextCountdown.shortLabel}
              </span>
              <span className="text-secondary truncate">{nextUpcomingReminder.title}</span>
            </span>
          ) : pendingCount > 0 ? (
            <span className="text-footnote font-medium text-primary tabular-nums truncate">
              {pendingCount} 条待办
            </span>
          ) : (
            <span className="text-footnote font-medium text-secondary truncate">今日清净</span>
          )}
        </div>

        <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
          {focusState.running && (
            <button
              type="button"
              title="暂停专注计时"
              aria-label="暂停专注计时"
              onClick={() => void handleStartPauseFocus()}
              className="w-7 h-7 rounded-md flex items-center justify-center text-accent hover:bg-accent-soft transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92]"
            >
              <Pause className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            title="快速记闪念"
            aria-label="快速记闪念"
            onClick={() => void handleToggleCompact(false, 'memo')}
            className="w-7 h-7 rounded-md flex items-center justify-center text-secondary hover:bg-elevated hover:text-primary hover:shadow-card transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92]"
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="展开小工具"
            aria-label="展开小工具"
            onClick={() => void handleToggleCompact(false)}
            className="w-7 h-7 rounded-md flex items-center justify-center text-secondary hover:bg-elevated hover:text-primary hover:shadow-card transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92]"
          >
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="收起到顶部栏"
            aria-label="收起到顶部栏"
            onClick={handleCloseWidget}
            className="w-7 h-7 rounded-md flex items-center justify-center text-secondary hover:bg-elevated hover:text-primary hover:shadow-card transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92]"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`relative h-full w-full flex flex-col bg-sidebar/95 mv-ambient-hero backdrop-blur-2xl text-primary border border-separator-strong/80 rounded-xl overflow-hidden select-none ${
        closingWidget ? 'mv-widget-exit' : 'mv-sheet-in'
      }`}
    >
      {/* Apple-Craft Minimal Header (no harsh bottom divider) */}
      <header className="h-12 px-4 pt-1 titlebar-drag flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-headline font-semibold tracking-tight text-primary">
            {dateTitle}
          </span>
          <span className="text-footnote text-tertiary font-medium">{weekdayLabel}</span>
          {dueCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger text-caption font-semibold tabular-nums shrink-0">
              {dueCount} 到期
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
          <button
            type="button"
            title={pinned ? '取消窗口置顶' : '窗口置顶'}
            aria-label={pinned ? '取消窗口置顶' : '窗口置顶'}
            onClick={() => void handleTogglePin()}
            className={`w-7 h-7 rounded-md flex items-center justify-center transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92] ${
              pinned
                ? 'bg-accent-soft text-accent'
                : 'text-tertiary hover:bg-elevated hover:text-primary hover:shadow-card'
            }`}
          >
            <Pin className={`w-3.5 h-3.5 ${pinned ? 'fill-current' : ''}`} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="提醒通知设置与更多"
            aria-label="提醒通知设置与更多"
            onClick={() => setSettingsOpen((v) => !v)}
            className={`w-7 h-7 rounded-md flex items-center justify-center transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92] ${
              settingsOpen
                ? 'bg-accent-soft text-accent'
                : 'text-tertiary hover:bg-elevated hover:text-primary hover:shadow-card'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="缩小为迷你悬浮条"
            aria-label="缩小为迷你悬浮条"
            onClick={() => void handleToggleCompact(true)}
            className="w-7 h-7 rounded-md flex items-center justify-center text-tertiary hover:bg-elevated hover:text-primary hover:shadow-card transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92]"
          >
            <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="收起到顶部栏（不会弹出主窗口）"
            aria-label="收起到顶部栏"
            onClick={handleCloseWidget}
            className="w-7 h-7 rounded-md flex items-center justify-center text-tertiary hover:bg-danger-soft hover:text-danger transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92]"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Expandable Floating Settings Card (bidirectional SatinCollapse) */}
      <SatinCollapse open={settingsOpen} unmountOnExit className="shrink-0">
        <div className="px-3.5 pb-2">
          <div className="p-3 rounded-xl bg-elevated border border-separator shadow-popover mv-sheen space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-caption font-semibold text-primary flex items-center gap-1.5">
                <BellRing className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                <span>提醒通知与窗口控制</span>
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="text-caption font-medium text-accent hover:underline"
              >
                收起
              </button>
            </div>

            <div className="space-y-1.5">
              <NotifToggleRow
                label="苹果 / 系统通知中心"
                desc="调用系统原生横幅与通知中心"
                checked={notifPrefs.systemNotification}
                onToggle={() => void handleToggleNotifPref('systemNotification')}
              />
              <NotifToggleRow
                label="桌面强提醒浮窗（推荐）"
                desc="屏幕右上角弹窗、不抢焦点，支持直接完成或延后"
                checked={notifPrefs.floatingPopup}
                onToggle={() => void handleToggleNotifPref('floatingPopup')}
              />
              <NotifToggleRow
                label="柔和提示音"
                desc="到期或专注完成时轻声提醒"
                checked={notifPrefs.soundEnabled}
                onToggle={() => void handleToggleNotifPref('soundEnabled')}
                icon={<Volume2 className="w-3 h-3 text-tertiary" strokeWidth={1.75} />}
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => void handleTestNotification()}
                className="h-7 px-3 rounded-lg bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium mv-btn-primary flex items-center justify-center gap-1 active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
              >
                <BellRing className="w-3 h-3" strokeWidth={2} />
                <span>发送测试提醒</span>
              </button>
              <button
                type="button"
                onClick={() => void window.api.openOsNotificationSettings()}
                className="h-7 px-3 rounded-lg bg-transparent hover:bg-subtle border border-separator text-secondary hover:text-primary text-caption font-medium flex items-center justify-center gap-1 transition-colors"
              >
                <Settings2 className="w-3 h-3" strokeWidth={1.75} />
                <span>系统通知权限</span>
              </button>
            </div>

            <div className="pt-2 border-t border-separator/70 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => void handleDockToTray()}
                className={`h-7 px-2 rounded-lg text-caption flex items-center justify-center gap-1 transition-colors ${
                  anchoredToTray
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'bg-list border border-separator/70 text-secondary hover:text-primary'
                }`}
              >
                <ArrowUpToLine className="w-3 h-3" strokeWidth={1.75} />
                <span>贴靠顶栏</span>
              </button>
              <button
                type="button"
                onClick={() => void handleOpenTodayNote()}
                className="h-7 px-2 rounded-lg bg-list border border-separator/70 text-secondary hover:text-primary text-caption flex items-center justify-center gap-1 transition-colors"
              >
                <CalendarDays className="w-3 h-3" strokeWidth={1.75} />
                <span>今日日记</span>
              </button>
              <button
                type="button"
                onClick={() => void window.api.showMainWindow()}
                className="h-7 px-2 rounded-lg bg-list border border-separator/70 text-secondary hover:text-primary text-caption flex items-center justify-center gap-1 transition-colors"
              >
                <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                <span>主窗口</span>
              </button>
            </div>
          </div>
        </div>
      </SatinCollapse>

      {/* Tactile Pill Segmented Switcher */}
      <div className="px-3.5 pt-1 pb-2.5 shrink-0">
        <div className="relative grid grid-cols-3 p-1 rounded-xl bg-subtle/90 ring-1 ring-black/[0.03] dark:ring-white/[0.05]">
          <span
            aria-hidden="true"
            style={{
              width: 'calc((100% - 8px) / 3)',
              transform: `translateX(${tabIdx * 100}%)`
            }}
            className="mv-seg-thumb pointer-events-none absolute top-1 bottom-1 left-1 rounded-lg bg-elevated shadow-card ring-1 ring-black/[0.045] dark:ring-white/[0.08] mv-sheen"
          />
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`relative z-sticky h-7 rounded-lg text-caption font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'tasks' ? 'text-primary' : 'text-secondary hover:text-primary'
            }`}
          >
            <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>待办</span>
            {pendingCount > 0 && (
              <span className="tabular-nums text-tertiary font-normal">{pendingCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('memo')}
            className={`relative z-sticky h-7 rounded-lg text-caption font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'memo' ? 'text-primary' : 'text-secondary hover:text-primary'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>闪念</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('focus')}
            className={`relative z-sticky h-7 rounded-lg text-caption font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'focus' ? 'text-primary' : 'text-secondary hover:text-primary'
            }`}
          >
            <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span className="tabular-nums">
              {focusState.running ? `${focusMinsStr}:${focusSecsStr}` : '专注'}
            </span>
          </button>
        </div>
      </div>

      {/* Main Content Body */}
      {!hasVault ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
          <p className="text-footnote text-secondary">请先在主窗口打开或创建一个笔记仓库</p>
          <button
            type="button"
            onClick={() => void window.api.showMainWindow()}
            className="h-8 px-4 rounded-md bg-ink hover:bg-ink-hover text-on-ink text-footnote font-medium mv-btn-primary active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
          >
            打开主窗口
          </button>
        </div>
      ) : tab === 'tasks' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Things 3 / Apple Unified Elevated Capture Card */}
          <div className="px-3.5 pb-2.5 shrink-0">
            <div className="rounded-xl bg-elevated shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] focus-within:ring-2 focus-within:ring-accent/40 mv-sheen p-2.5 space-y-2 transition-[color,background-color,border-color,box-shadow,transform,opacity]">
              <input
                ref={quickInputRef}
                value={quickInput}
                onChange={(e) => {
                  setQuickInput(e.target.value)
                  if (ignoreNatural) setIgnoreNatural(false)
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    openCreateSheet(quickInput.trim())
                  } else if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleQuickEnterSave()
                  }
                }}
                placeholder="记一条待办，或输入「5分钟后 检查代码」回车…"
                className="w-full px-1 py-0.5 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none select-text"
              />

              {/* Live Natural Time Detection Pill */}
              {naturalParsed && naturalParsed.remindAt && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-accent-soft text-accent text-caption font-medium mv-slide-down">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3 h-3 shrink-0" strokeWidth={2} />
                    <span className="tabular-nums shrink-0">
                      {formatFriendlyRemindTime(naturalParsed.remindAt)}
                    </span>
                    {naturalParsed.repeatRule !== 'none' && (
                      <span className="px-1 rounded-sm bg-elevated/80 shrink-0">
                        {REPEAT_LABELS[naturalParsed.repeatRule]}
                      </span>
                    )}
                    <span className="text-secondary font-normal truncate">
                      · {naturalParsed.cleanTitle}
                    </span>
                  </span>
                  <button
                    type="button"
                    title="忽略自动识别"
                    onClick={() => setIgnoreNatural(true)}
                    className="text-tertiary hover:text-primary shrink-0"
                  >
                    <X className="w-3 h-3" strokeWidth={2} />
                  </button>
                </div>
              )}

              {/* Clean Tactile Action Footer Inside Card */}
              <div className="pt-1.5 border-t border-separator/60 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openCreateSheet(quickInput.trim())}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-transparent hover:bg-subtle border border-separator text-caption font-medium text-secondary hover:text-primary transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.97]"
                >
                  <Clock className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                  <span>弹窗设时间与详情</span>
                </button>

                {quickInput.trim() ? (
                  <button
                    type="button"
                    onClick={() => void handleQuickEnterSave()}
                    className="inline-flex items-center gap-1 h-7 px-3 rounded-lg bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium mv-btn-primary active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>{naturalParsed ? '定时保存' : '快速添加'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openCreateSheet('')}
                    className="inline-flex items-center gap-1 h-7 px-3 rounded-lg bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium mv-btn-primary active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>新建提醒</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Next-Up Live Countdown Spotlight (ticks every second when <24h) */}
          {nextUpcomingReminder && nextCountdown && nextUpcomingReminder.remindAt && (
            <div className="px-3.5 pb-2 shrink-0">
              <button
                type="button"
                onClick={() => openEditSheet(nextUpcomingReminder)}
                title="点击编辑该提醒"
                className={`w-full px-3 py-2 rounded-lg border shadow-card flex items-center justify-between gap-2.5 text-left transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-150 active:scale-[0.97] ${
                  nextCountdown.urgency === 'imminent'
                    ? 'bg-warning-soft/60 border-warning/40 hover:border-warning/60'
                    : 'bg-elevated border-separator hover:border-accent/50'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                      nextCountdown.urgency === 'imminent'
                        ? 'bg-warning/15 text-warning'
                        : 'bg-accent-soft text-accent'
                    }`}
                  >
                    <Timer className="w-3.5 h-3.5" strokeWidth={2} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-caption text-tertiary leading-none">
                      <span>距离下次提醒</span>
                      <span className="tabular-nums opacity-80">
                        · {formatFriendlyRemindTime(nextUpcomingReminder.remindAt, nowMs)}
                      </span>
                    </div>
                    <div className="text-footnote font-medium text-primary truncate mt-0.5 leading-snug">
                      {nextUpcomingReminder.title}
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-1 rounded-sm font-mono text-body font-semibold tabular-nums shrink-0 ${
                    nextCountdown.urgency === 'imminent'
                      ? 'bg-warning text-on-accent'
                      : nextCountdown.urgency === 'soon'
                        ? 'bg-accent-soft text-accent'
                        : 'bg-subtle text-primary'
                  }`}
                >
                  {nextCountdown.shortLabel}
                </span>
              </button>
            </div>
          )}

          {/* Whisper-Quiet Progress Strip */}
          {todayTotalCount > 0 && (
            <div className="px-4 pb-2 flex items-center gap-2.5 shrink-0">
              <span className="text-caption text-tertiary tabular-nums shrink-0">
                今日进度 {completedTodayCount}/{todayTotalCount}
              </span>
              <div className="flex-1 h-1.5 rounded-full bg-subtle overflow-hidden">
                <div
                  style={{ width: `${todayProgressPct}%` }}
                  className="h-full rounded-full bg-accent transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-300"
                />
              </div>
              <span className="text-caption text-tertiary tabular-nums shrink-0">
                {todayProgressPct}%
              </span>
            </div>
          )}

          {/* Spacious Elevated Task List */}
          <div className="mv-thin-scroll flex-1 min-h-0 overflow-y-auto px-3.5 pb-3 space-y-2.5">
            {overdueList.length === 0 && activeList.length === 0 && completedList.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-elevated shadow-card ring-1 ring-black/[0.045] dark:ring-white/[0.08] flex items-center justify-center mx-auto text-accent">
                  <Bell className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="space-y-1">
                  <div className="text-body font-semibold text-primary">今日一切清净</div>
                  <div className="text-caption text-tertiary leading-relaxed">
                    直接输入「5分钟后 检查代码」回车，或点击下方新建弹窗轻松选时间
                  </div>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openCreateSheet('')}
                    className="h-8 px-3.5 rounded-lg bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium mv-btn-primary active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                  >
                    + 新建定时提醒
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestNotification()}
                    className="h-8 px-3.5 rounded-lg bg-transparent hover:bg-subtle border border-separator text-caption font-medium text-secondary hover:text-primary active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                  >
                    测试弹窗通知
                  </button>
                </div>
              </div>
            ) : (
              <>
                {overdueList.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="px-1 text-caption font-semibold text-danger">
                      已到期 · {overdueList.length}
                    </div>
                    {overdueList.map((item) => (
                      <ReminderCardRow
                        key={item.id}
                        item={item}
                        nowMs={nowMs}
                        overdue
                        onToggle={() => void handleToggleReminderDone(item)}
                        onEdit={() => openEditSheet(item)}
                        onSnooze={(mins) => {
                          void window.api.snoozeReminder(item.id, mins)
                          flash(`已延后 ${mins} 分钟提醒`)
                        }}
                        onOpenNote={(nid) => void window.api.showMainWindow(nid)}
                        onDelete={() => void window.api.deleteReminder(item.id)}
                      />
                    ))}
                  </div>
                )}

                {activeList.length > 0 && (
                  <div className="space-y-1.5">
                    {overdueList.length > 0 && (
                      <div className="px-1 pt-1 text-caption font-semibold text-secondary">
                        待办计划 · {activeList.length}
                      </div>
                    )}
                    {activeList.map((item) => (
                      <ReminderCardRow
                        key={item.id}
                        item={item}
                        nowMs={nowMs}
                        overdue={false}
                        onToggle={() => void handleToggleReminderDone(item)}
                        onEdit={() => openEditSheet(item)}
                        onSnooze={(mins) => {
                          void window.api.snoozeReminder(item.id, mins)
                          flash(`已延后 ${mins} 分钟提醒`)
                        }}
                        onOpenNote={(nid) => void window.api.showMainWindow(nid)}
                        onDelete={() => void window.api.deleteReminder(item.id)}
                      />
                    ))}
                  </div>
                )}

                {completedList.length > 0 && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowCompleted((v) => !v)}
                      className="flex items-center gap-1 px-1 py-1 text-caption text-tertiary hover:text-secondary transition-colors"
                    >
                      <ChevronRight
                        className="w-3 h-3 mv-chevron"
                        data-open={showCompleted}
                        strokeWidth={2}
                      />
                      <span>已完成 ({completedList.length})</span>
                    </button>
                    <div className="mv-accordion" data-open={showCompleted}>
                      <div className="mv-accordion-inner space-y-1.5 pt-1">
                        {completedList.slice(0, 20).map((item) => (
                          <ReminderCardRow
                            key={item.id}
                            item={item}
                            nowMs={nowMs}
                            overdue={false}
                            onToggle={() => void handleToggleReminderDone(item)}
                            onEdit={() => openEditSheet(item)}
                            onSnooze={() => {}}
                            onOpenNote={(nid) => void window.api.showMainWindow(nid)}
                            onDelete={() => void window.api.deleteReminder(item.id)}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : tab === 'memo' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Elevated Memo Capture Card */}
          <div className="px-3.5 pb-2.5 shrink-0">
            <div className="rounded-xl bg-elevated shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] focus-within:ring-2 focus-within:ring-accent/40 mv-sheen p-2.5 space-y-2 transition-[color,background-color,border-color,box-shadow,transform,opacity]">
              <textarea
                ref={memoInputRef}
                rows={2}
                value={memoText}
                onChange={(e) => setMemoText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleAddMemo()
                  }
                }}
                placeholder="随手记一条日常、灵感或进展…（回车直存，⇧↵ 换行）"
                className="w-full px-1 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none resize-none select-text leading-relaxed"
              />
              <div className="pt-1.5 border-t border-separator/60 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {MEMO_PREFIX_CHIPS.map((c) => (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => {
                        setMemoText((prev) => (prev.trim() ? `${prev}\n${c.prefix}` : c.prefix))
                        memoInputRef.current?.focus()
                      }}
                      className="h-6 px-2 rounded-sm bg-list hover:bg-subtle border border-separator/70 text-caption text-secondary hover:text-primary transition-colors"
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!memoText.trim() || savingMemo}
                  onClick={() => void handleAddMemo()}
                  className={`inline-flex items-center gap-1 h-7 px-3 rounded-lg text-caption font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.97] shrink-0 ${
                    memoText.trim() && !savingMemo
                      ? 'bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary'
                      : 'bg-subtle text-tertiary pointer-events-none'
                  }`}
                >
                  <Send className="w-3 h-3" strokeWidth={2} />
                  <span>记录</span>
                </button>
              </div>
            </div>
          </div>

          <div className="mv-thin-scroll flex-1 min-h-0 overflow-y-auto px-3.5 pb-3 space-y-2">
            {!summary || summary.memos.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <div className="w-10 h-10 rounded-xl bg-elevated shadow-card flex items-center justify-center mx-auto text-accent">
                  <Sparkles className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="text-body font-medium text-primary">今天还没有闪念记录</div>
                <div className="text-caption text-tertiary">
                  每条速记自动加时间戳写入今日日记，并随 Git 同步
                </div>
              </div>
            ) : (
              summary.memos.map((m, i) => (
                <div
                  key={`${m.time}-${i}`}
                  className="group p-3 rounded-xl bg-elevated shadow-card ring-1 ring-black/[0.045] dark:ring-white/[0.07] space-y-1 transition-[color,background-color,border-color,box-shadow,transform,opacity] hover:ring-accent/30"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-caption font-mono font-medium tabular-nums text-accent">
                      {m.time}
                    </span>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleMemoToReminder(m.text)}
                        className="px-2 py-0.5 rounded-sm bg-accent-soft text-accent text-caption font-medium hover:brightness-95 transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                      >
                        设提醒
                      </button>
                      <button
                        type="button"
                        title="复制内容"
                        onClick={() => void handleCopyText(m.text)}
                        className="w-6 h-6 rounded-md flex items-center justify-center text-tertiary hover:bg-subtle hover:text-primary transition-colors"
                      >
                        <Copy className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                  <div className="text-footnote text-primary leading-relaxed break-words select-text">
                    {m.text}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-4 py-2 border-t border-separator/60 shrink-0 flex items-center justify-between">
            <span className="text-caption text-tertiary tabular-nums">
              今日已记 {summary?.memos.length ?? 0} 条
            </span>
            <button
              type="button"
              onClick={() => void handleOpenTodayNote()}
              className="text-caption font-medium text-accent hover:underline"
            >
              打开完整今日日记 →
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll flex flex-col items-center justify-between px-4 py-3 gap-3">
          <div className="w-full space-y-2.5">
            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-subtle/80">
              {[
                { mins: 5, label: '5分休息' },
                { mins: 15, label: '15分' },
                { mins: 25, label: '25分' },
                { mins: 45, label: '45分' }
              ].map((p) => (
                <button
                  key={p.mins}
                  type="button"
                  disabled={focusState.running}
                  onClick={() => void handleSelectFocusPreset(p.mins)}
                  className={`h-7 rounded-lg text-caption font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] disabled:opacity-40 ${
                    focusState.presetMinutes === p.mins
                      ? 'bg-elevated text-primary shadow-card mv-sheen'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <input
              value={focusState.label}
              onChange={(e) => {
                const val = e.target.value
                setFocusState((prev) => ({ ...prev, label: val }))
                if (focusLabelTimerRef.current) clearTimeout(focusLabelTimerRef.current)
                focusLabelTimerRef.current = setTimeout(() => {
                  focusLabelTimerRef.current = null
                  void window.api.updateFocusConfig({ label: val })
                }, 300)
              }}
              onBlur={(e) => {
                if (focusLabelTimerRef.current) {
                  clearTimeout(focusLabelTimerRef.current)
                  focusLabelTimerRef.current = null
                  void window.api.updateFocusConfig({ label: e.target.value })
                }
              }}
              placeholder="本次专注做什么？（选填，结束后记入日记）"
              className="w-full h-9 px-3 rounded-xl bg-elevated shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] text-caption text-primary placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-accent/40 select-text text-center"
            />
          </div>

          <div className="flex items-center gap-4">
            {!focusState.running && (
              <button
                type="button"
                title="减少 5 分钟"
                aria-label="减少 5 分钟"
                onClick={() =>
                  void handleSelectFocusPreset(Math.max(5, focusState.presetMinutes - 5))
                }
                className="w-8 h-8 rounded-md bg-elevated hover:bg-subtle shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] text-secondary hover:text-primary flex items-center justify-center active:scale-[0.92] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
              >
                <Minus className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            )}

            <div className="relative w-40 h-40 rounded-full bg-elevated/80 shadow-card flex items-center justify-center">
              <svg className="w-full h-full -rotate-90 p-1.5" viewBox="0 0 144 144">
                <circle
                  cx="72"
                  cy="72"
                  r="64"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="6"
                  className="text-subtle"
                />
                <circle
                  cx="72"
                  cy="72"
                  r="64"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringCircumference * (1 - focusProgress)}
                  className="text-accent transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-500"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-doc-title font-mono font-semibold tabular-nums text-primary tracking-tight">
                  {focusMinsStr}:{focusSecsStr}
                </span>
                <span className="text-caption text-tertiary mt-0.5">
                  {focusState.running ? '顶部栏同步计时中' : '准备就绪'}
                </span>
              </div>
            </div>

            {!focusState.running && (
              <button
                type="button"
                title="增加 5 分钟"
                aria-label="增加 5 分钟"
                onClick={() =>
                  void handleSelectFocusPreset(Math.min(120, focusState.presetMinutes + 5))
                }
                className="w-8 h-8 rounded-md bg-elevated hover:bg-subtle shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] text-secondary hover:text-primary flex items-center justify-center active:scale-[0.92] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            )}
          </div>

          <div className="w-full space-y-2.5 pb-1">
            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleStartPauseFocus()}
                className="inline-flex items-center gap-1.5 h-9 px-5 rounded-lg bg-ink hover:bg-ink-hover text-on-ink text-body font-medium mv-btn-primary active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
              >
                {focusState.running ? (
                  <>
                    <Pause className="w-4 h-4" strokeWidth={2} />
                    <span>暂停</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" strokeWidth={2} />
                    <span>{displayFocusSec < focusTotalSec ? '继续专注' : '开始专注'}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                title="重置计时"
                onClick={() => void handleSelectFocusPreset(focusState.presetMinutes)}
                className="w-9 h-9 rounded-md bg-elevated hover:bg-subtle shadow-card ring-1 ring-black/[0.05] dark:ring-white/[0.08] text-secondary hover:text-primary flex items-center justify-center active:scale-[0.97] transition-[color,background-color,border-color,box-shadow,transform,opacity]"
              >
                <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <label className="flex items-center justify-center gap-1.5 text-caption text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={focusState.logToDaily}
                onChange={(e) => {
                  const checked = e.target.checked
                  setFocusState((prev) => ({ ...prev, logToDaily: checked }))
                  void window.api.updateFocusConfig({ logToDaily: checked })
                }}
                className="accent-accent rounded-sm"
              />
              <span>结束后弹窗提醒并自动记录到今日日记</span>
            </label>
          </div>
        </div>
      )}

      {/* Crisp Floating Notification Bar */}
      {feedback && (
        <div className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-md bg-hud text-hud-text text-caption font-medium shadow-popover whitespace-nowrap mv-toast-in">
          {feedback}
        </div>
      )}

      {/* Clean Bottom Shortcut Strip */}
      <div className="px-4 py-1.5 border-t border-separator/60 flex items-center justify-between text-caption text-tertiary shrink-0">
        <span>顶部栏左键随时呼出 · {formatShortcut('Mod+1', isMac)}/2/3 切页</span>
        <span className="font-mono opacity-80">{formatShortcut('Alt+Shift+Space', isMac)}</span>
      </div>

      {/* Focused Apple Popup Dialog for Creating / Editing Reminders */}
      <ReminderEditorSheet
        open={sheet.open}
        mode={sheet.mode}
        initialTitle={sheet.initialTitle}
        initialRemindAt={sheet.initialRemindAt}
        initialRepeatRule={sheet.initialRepeatRule}
        editingItem={sheet.editingItem}
        onSave={handleSheetSave}
        onClose={() => setSheet(CLOSED_SHEET)}
      />
    </div>
  )
}

interface NotifToggleRowProps {
  label: string
  desc: string
  checked: boolean
  onToggle: () => void
  icon?: React.ReactNode
}

const NotifToggleRow: React.FC<NotifToggleRowProps> = ({
  label,
  desc,
  checked,
  onToggle,
  icon
}) => (
  <button
    type="button"
    onClick={onToggle}
    className="w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-xl bg-list hover:bg-subtle text-left transition-colors"
  >
    <div className="min-w-0 flex-1">
      <div className="text-caption font-medium text-primary flex items-center gap-1">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-caption text-tertiary leading-tight mt-0.5">{desc}</div>
    </div>
    <span
      className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
        checked ? 'bg-accent justify-end' : 'bg-separator-strong justify-start'
      }`}
    >
      <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
    </span>
  </button>
)

interface ReminderCardRowProps {
  item: ReminderItem
  nowMs: number
  overdue: boolean
  onToggle: () => void
  onEdit: () => void
  onSnooze: (mins: number) => void
  onOpenNote: (noteId: string) => void
  onDelete: () => void
}

const ReminderCardRow: React.FC<ReminderCardRowProps> = ({
  item,
  nowMs,
  overdue,
  onToggle,
  onEdit,
  onSnooze,
  onOpenNote,
  onDelete
}) => {
  const clockText = item.remindAt ? formatFriendlyRemindTime(item.remindAt, nowMs) : null
  const countdown =
    item.remindAt && !item.isDone ? formatReminderCountdown(item.remindAt, nowMs) : null
  return (
    <div
      className={`group px-3 py-2.5 rounded-xl transition-[color,background-color,border-color,box-shadow,transform,opacity] flex items-start gap-2.5 ${
        overdue
          ? 'bg-elevated border-l-[3px] border-l-danger shadow-card ring-1 ring-danger/20'
          : item.isDone
            ? 'bg-elevated/60 ring-1 ring-separator/60 opacity-60'
            : 'bg-elevated shadow-card ring-1 ring-black/[0.045] dark:ring-white/[0.07] hover:ring-accent/40 hover:shadow-card-hover'
      }`}
    >
      <button
        type="button"
        aria-label={item.isDone ? '标为未完成' : '标为已完成'}
        onClick={onToggle}
        className={`mt-0.5 w-[18px] h-[18px] rounded-sm border-[1.5px] flex items-center justify-center shrink-0 transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.92] ${
          item.isDone
            ? 'bg-accent border-accent text-on-accent'
            : overdue
              ? 'border-danger hover:bg-danger-soft'
              : 'border-separator-strong hover:border-accent'
        }`}
      >
        {item.isDone && <Check className="w-3 h-3 mv-check-pop" strokeWidth={2} />}
      </button>

      <div className="min-w-0 flex-1 space-y-1">
        <div
          onClick={() => {
            if (!item.isDone) onEdit()
          }}
          title={item.isDone ? undefined : '点击弹窗编辑此提醒'}
          className={`flex items-start gap-1.5 ${item.isDone ? '' : 'cursor-pointer'}`}
        >
          {item.priority === 1 && !item.isDone && (
            <Flag className="w-3 h-3 mt-1 text-warning fill-current shrink-0" strokeWidth={2} />
          )}
          <span
            className={`text-body leading-snug break-words flex-1 ${
              item.isDone ? 'line-through text-tertiary' : 'text-primary font-medium'
            }`}
          >
            {item.title}
          </span>
        </div>

        {item.detail && (
          <div className="text-caption text-secondary leading-snug break-words">{item.detail}</div>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center flex-wrap gap-1.5 text-caption min-w-0">
            {clockText && (
              <span
                className={`inline-flex items-center gap-1 tabular-nums ${
                  overdue && !item.isDone ? 'text-danger font-medium' : 'text-tertiary'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                <span>{clockText}</span>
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
            {item.repeatRule !== 'none' && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm bg-subtle text-secondary">
                <Repeat className="w-2.5 h-2.5" strokeWidth={1.75} />
                <span>{REPEAT_LABELS[item.repeatRule]}</span>
              </span>
            )}
            {item.noteId && (
              <button
                type="button"
                onClick={() => onOpenNote(item.noteId!)}
                className="text-accent font-medium hover:underline"
              >
                关联笔记
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {overdue && !item.isDone && (
              <>
                <button
                  type="button"
                  title="5 分钟后再提醒"
                  onClick={() => onSnooze(5)}
                  className="h-6 px-2 rounded-sm bg-list hover:bg-accent-soft border border-separator hover:border-accent/30 text-caption font-medium text-secondary hover:text-accent transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.97]"
                >
                  +5分
                </button>
                <button
                  type="button"
                  title="15 分钟后再提醒"
                  onClick={() => onSnooze(15)}
                  className="h-6 px-2 rounded-sm bg-list hover:bg-accent-soft border border-separator hover:border-accent/30 text-caption font-medium text-secondary hover:text-accent transition-[color,background-color,border-color,box-shadow,transform,opacity] active:scale-[0.97]"
                >
                  +15分
                </button>
              </>
            )}
            {!item.isDone && (
              <button
                type="button"
                title="编辑提醒"
                aria-label="编辑提醒"
                onClick={onEdit}
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded-md flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle transition-[color,background-color,border-color,box-shadow,transform,opacity]"
              >
                <Pencil className="w-3 h-3" strokeWidth={1.75} />
              </button>
            )}
            <button
              type="button"
              title="删除提醒"
              aria-label="删除提醒"
              onClick={onDelete}
              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded-md flex items-center justify-center text-tertiary hover:text-danger hover:bg-danger-soft transition-[color,background-color,border-color,box-shadow,transform,opacity]"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default DesktopWidget
