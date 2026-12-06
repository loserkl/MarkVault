import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpToLine,
  Bell,
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  ExternalLink,
  Flag,
  GripVertical,
  Maximize2,
  Minimize2,
  Pause,
  Pin,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Send,
  Sparkles,
  Timer,
  Trash2,
  X
} from 'lucide-react'
import type { DailySummary, ReminderItem, ReminderRepeatRule } from '@shared/types'

type WidgetTab = 'tasks' | 'memo' | 'focus'
type TimePreset = 'none' | '10m' | '1h' | 'today18' | 'tomorrow9' | 'custom'

const REPEAT_CYCLE: ReminderRepeatRule[] = ['none', 'daily', 'weekdays', 'weekly']
const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function computePresetTimestamp(preset: TimePreset, customVal: string): number | null {
  const now = new Date()
  if (preset === 'none') return null
  if (preset === '10m') return now.getTime() + 10 * 60_000
  if (preset === '1h') return now.getTime() + 60 * 60_000
  if (preset === 'today18') {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0)
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1)
    return t.getTime()
  }
  if (preset === 'tomorrow9') {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0)
    return t.getTime()
  }
  if (preset === 'custom' && customVal) {
    const parsed = new Date(customVal).getTime()
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function formatRemindLabel(ts: number): { text: string; overdue: boolean } {
  const now = new Date()
  const target = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(target.getHours())}:${pad(target.getMinutes())}`
  const overdue = ts <= now.getTime()

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (sameDay(target, now)) return { text: `今天 ${hm}`, overdue }
  if (sameDay(target, tomorrow)) return { text: `明天 ${hm}`, overdue }
  return { text: `${target.getMonth() + 1}/${target.getDate()} ${hm}`, overdue }
}

function defaultCustomInputValue(): string {
  const d = new Date(Date.now() + 30 * 60_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const DesktopWidget: React.FC = () => {
  const [tab, setTab] = useState<WidgetTab>('tasks')
  const [pinned, setPinned] = useState(true)
  const [compact, setCompact] = useState(false)
  const [anchoredToTray, setAnchoredToTray] = useState(false)
  const [hasVault, setHasVault] = useState(true)
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [summary, setSummary] = useState<DailySummary | null>(null)
  const [showCompleted, setShowCompleted] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  // Quick Task Composer
  const [taskTitle, setTaskTitle] = useState('')
  const [timePreset, setTimePreset] = useState<TimePreset>('none')
  const [customTime, setCustomTime] = useState(defaultCustomInputValue)
  const [repeatRule, setRepeatRule] = useState<ReminderRepeatRule>('none')
  const [highPriority, setHighPriority] = useState(false)

  // Quick Memo Composer
  const [memoText, setMemoText] = useState('')
  const [savingMemo, setSavingMemo] = useState(false)
  const memoInputRef = useRef<HTMLTextAreaElement | null>(null)
  const pendingFocusMemoRef = useRef(false)

  // Zero-Idle Focus Pomodoro Timer (only runs interval when actively counting down!)
  const [focusPresetMin, setFocusPresetMin] = useState(25)
  const [focusRemainingSec, setFocusRemainingSec] = useState(25 * 60)
  const [focusRunning, setFocusRunning] = useState(false)
  const [logFocusToDaily, setLogFocusToDaily] = useState(true)
  const focusEndAtRef = useRef<number | null>(null)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flash = useCallback((msg: string) => {
    setFeedback(msg)
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 2000)
  }, [])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  // Theme & widget window state sync with main process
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
    return () => {
      mq.removeEventListener('change', apply)
      unsubTheme()
      unsubWidget()
    }
  }, [])

  // Auto-focus memo composer when expanding straight from compact capsule's Quick Memo button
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

  // Escape closes unpinned widget cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pinned && !e.isComposing) {
        void window.api.closeWidget()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pinned])

  // Active Focus Countdown (0 timers when paused/idle!)
  useEffect(() => {
    if (!focusRunning || !focusEndAtRef.current) {
      void window.api.setTrayFocusBadge('')
      return
    }
    const pushBadge = (secs: number) => {
      const mm = String(Math.floor(secs / 60)).padStart(2, '0')
      const ss = String(secs % 60).padStart(2, '0')
      void window.api.setTrayFocusBadge(`${mm}:${ss}`)
    }
    pushBadge(Math.max(0, Math.ceil((focusEndAtRef.current - Date.now()) / 1000)))
    const id = setInterval(() => {
      const endAt = focusEndAtRef.current
      if (!endAt) return
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000))
      setFocusRemainingSec(left)
      if (left <= 0) {
        clearInterval(id)
        focusEndAtRef.current = null
        setFocusRunning(false)
        void window.api.setTrayFocusBadge('')
        const label = focusPresetMin === 5 ? '短暂休息结束，准备继续吧' : `已完成 ${focusPresetMin} 分钟专注！`
        void window.api.sendOsNotification('MarkVault 专注计时', label)
        if (logFocusToDaily && focusPresetMin >= 10 && hasVault) {
          void window.api.appendDailyMemo(`完成 ${focusPresetMin} 分钟专注`).catch(() => undefined)
        }
        flash(label)
        setFocusRemainingSec(focusPresetMin * 60)
      } else {
        pushBadge(left)
      }
    }, 1000)
    return () => {
      clearInterval(id)
    }
  }, [focusRunning, focusPresetMin, logFocusToDaily, hasVault, flash])

  // Ensure top menu bar focus badge clears cleanly on unmount
  useEffect(() => {
    return () => {
      void window.api.setTrayFocusBadge('')
    }
  }, [])

  const { overdueList, activeList, completedList } = useMemo(() => {
    const now = Date.now()
    const overdue: ReminderItem[] = []
    const active: ReminderItem[] = []
    const done: ReminderItem[] = []
    for (const r of reminders) {
      if (r.isDone) done.push(r)
      else if (r.remindAt !== null && r.remindAt <= now) overdue.push(r)
      else active.push(r)
    }
    return { overdueList: overdue, activeList: active, completedList: done }
  }, [reminders])

  const handleAddTask = async () => {
    const title = taskTitle.trim()
    if (!title || !hasVault) return
    const remindAt = computePresetTimestamp(timePreset, customTime)
    await window.api.createReminder({
      title,
      remindAt,
      repeatRule: remindAt ? repeatRule : 'none',
      priority: highPriority ? 1 : 0
    })
    setTaskTitle('')
    setTimePreset('none')
    setRepeatRule('none')
    setHighPriority(false)
    flash(remindAt ? '已添加定时提醒' : '已添加待办')
  }

  const handleAddMemo = async () => {
    const text = memoText.trim()
    if (!text || !hasVault || savingMemo) return
    setSavingMemo(true)
    try {
      await window.api.appendDailyMemo(text)
      setMemoText('')
      flash('已记入今日日记')
    } finally {
      setSavingMemo(false)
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
    setCompact(next)
    await window.api.setWidgetCompact(next)
  }

  const handleDockToTray = async () => {
    const st = await window.api.dockWidgetToTray()
    setAnchoredToTray(st.anchoredToTray)
    flash('已贴靠到顶部栏下方')
  }

  const handleStartPauseFocus = () => {
    if (focusRunning) {
      setFocusRunning(false)
      focusEndAtRef.current = null
    } else {
      const secs = focusRemainingSec > 0 ? focusRemainingSec : focusPresetMin * 60
      focusEndAtRef.current = Date.now() + secs * 1000
      setFocusRunning(true)
    }
  }

  const handleSelectFocusPreset = (mins: number) => {
    setFocusRunning(false)
    focusEndAtRef.current = null
    setFocusPresetMin(mins)
    setFocusRemainingSec(mins * 60)
  }

  const nowDate = new Date()
  const dateHeader = `${nowDate.getMonth() + 1}月${nowDate.getDate()}日 · ${WEEKDAYS_ZH[nowDate.getDay()]}`
  const tabIdx = tab === 'tasks' ? 0 : tab === 'memo' ? 1 : 2

  const focusTotalSec = focusPresetMin * 60
  const focusProgress = Math.max(0, Math.min(1, 1 - focusRemainingSec / Math.max(1, focusTotalSec)))
  const focusMinsStr = String(Math.floor(focusRemainingSec / 60)).padStart(2, '0')
  const focusSecsStr = String(focusRemainingSec % 60).padStart(2, '0')
  const ringCircumference = 2 * Math.PI * 64
  const dueCount = summary?.dueCount ?? 0
  const pendingCount = summary?.pendingCount ?? 0

  // Compact Mini Floating Capsule Mode (276×44px, draggable Apple pill)
  if (compact) {
    return (
      <div className="h-full w-full pl-2 pr-2 flex items-center justify-between gap-2 bg-sidebar/92 backdrop-blur-2xl text-primary border border-separator-strong/85 rounded-xl overflow-hidden select-none titlebar-drag">
        {/* Generous left drag handle + live status indicator */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1 h-full">
          <GripVertical className="w-3.5 h-3.5 text-tertiary/75 shrink-0" strokeWidth={1.75} />
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              focusRunning
                ? 'bg-accent animate-pulse'
                : dueCount > 0
                  ? 'bg-danger'
                  : pendingCount > 0
                    ? 'bg-accent'
                    : 'bg-success'
            }`}
          />
          {focusRunning ? (
            <span className="text-footnote font-mono font-semibold tabular-nums text-accent truncate">
              专注 {focusMinsStr}:{focusSecsStr}
            </span>
          ) : dueCount > 0 ? (
            <span className="text-footnote font-semibold text-danger tabular-nums truncate">
              {dueCount} 条到期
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
          {focusRunning && (
            <button
              type="button"
              title="暂停专注计时"
              aria-label="暂停专注计时"
              onClick={handleStartPauseFocus}
              className="w-6 h-6 rounded-md flex items-center justify-center text-accent hover:bg-accent-soft transition-all active:scale-90"
            >
              <Pause className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            title="快速记一条闪念"
            aria-label="快速记一条闪念"
            onClick={() => void handleToggleCompact(false, 'memo')}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary transition-all active:scale-90"
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title="展开完整小工具"
            aria-label="展开完整小工具"
            onClick={() => void handleToggleCompact(false)}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary transition-all active:scale-90"
          >
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title="收起到顶部栏（随时点击顶栏图标呼出）"
            aria-label="收起到顶部栏"
            onClick={() => void window.api.closeWidget()}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary transition-all active:scale-90"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full w-full flex flex-col bg-sidebar/90 backdrop-blur-2xl text-primary border border-separator-strong/80 rounded-xl overflow-hidden select-none">
      {/* Draggable Native Glass Header */}
      <header className="h-11 px-3 titlebar-drag border-b border-separator flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-accent shrink-0" />
          <span className="text-footnote font-semibold text-primary truncate">{dateHeader}</span>
          {dueCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-danger-soft text-danger text-caption font-semibold tabular-nums shrink-0">
              {dueCount}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 titlebar-no-drag shrink-0">
          <button
            type="button"
            title="缩小为迷你悬浮胶囊"
            aria-label="缩小为迷你悬浮胶囊"
            onClick={() => void handleToggleCompact(true)}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary transition-all active:scale-90"
          >
            <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title={anchoredToTray ? '已贴靠顶部栏下方' : '贴靠到顶部栏小图标下方'}
            aria-label="贴靠到顶部栏下方"
            onClick={() => void handleDockToTray()}
            className={`w-6 h-6 rounded-md flex items-center justify-center transition-all active:scale-90 ${
              anchoredToTray
                ? 'bg-accent-soft text-accent'
                : 'text-secondary hover:bg-subtle hover:text-primary'
            }`}
          >
            <ArrowUpToLine className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title={pinned ? '取消置顶' : '窗口置顶'}
            aria-label={pinned ? '取消置顶' : '窗口置顶'}
            onClick={() => void handleTogglePin()}
            className={`w-6 h-6 rounded-md flex items-center justify-center transition-all active:scale-90 ${
              pinned
                ? 'bg-accent-soft text-accent'
                : 'text-secondary hover:bg-subtle hover:text-primary'
            }`}
          >
            <Pin className={`w-3.5 h-3.5 ${pinned ? 'fill-current' : ''}`} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title="打开今日日记"
            aria-label="打开今日日记"
            onClick={() => void handleOpenTodayNote()}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary transition-all active:scale-90"
          >
            <CalendarDays className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title="回到主窗口"
            aria-label="回到主窗口"
            onClick={() => void window.api.showMainWindow()}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-subtle hover:text-primary transition-all active:scale-90"
          >
            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            title="收起到顶部栏（释放内存，点击顶栏图标随时呼出）"
            aria-label="收起到顶部栏"
            onClick={() => void window.api.closeWidget()}
            className="w-6 h-6 rounded-md flex items-center justify-center text-secondary hover:bg-danger-soft hover:text-danger transition-all active:scale-90"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>
        </div>
      </header>

      {/* 3-Tab Fluid Sliding Switcher */}
      <div className="px-3 pt-2.5 pb-2 shrink-0">
        <div className="relative grid grid-cols-3 p-0.5 rounded-lg bg-subtle border border-separator/80">
          <span
            aria-hidden="true"
            style={{
              width: 'calc((100% - 4px) / 3)',
              transform: `translateX(${tabIdx * 100}%)`
            }}
            className="mv-seg-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 rounded-md bg-elevated shadow-sm mv-sheen"
          />
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`relative z-[1] h-7 rounded-md text-caption font-medium flex items-center justify-center gap-1 transition-colors ${
              tab === 'tasks' ? 'text-primary' : 'text-secondary hover:text-primary'
            }`}
          >
            <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>待办提醒</span>
            {(summary?.pendingCount ?? 0) > 0 && (
              <span className="tabular-nums opacity-65">{summary?.pendingCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('memo')}
            className={`relative z-[1] h-7 rounded-md text-caption font-medium flex items-center justify-center gap-1 transition-colors ${
              tab === 'memo' ? 'text-primary' : 'text-secondary hover:text-primary'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>闪念速记</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('focus')}
            className={`relative z-[1] h-7 rounded-md text-caption font-medium flex items-center justify-center gap-1 transition-colors ${
              tab === 'focus' ? 'text-primary' : 'text-secondary hover:text-primary'
            }`}
          >
            <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>{focusRunning ? `${focusMinsStr}:${focusSecsStr}` : '专注'}</span>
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
            className="px-3.5 py-1.5 rounded-lg bg-accent text-on-accent text-footnote font-medium"
          >
            打开主窗口
          </button>
        </div>
      ) : tab === 'tasks' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Quick Add Task + Time Preset Chips */}
          <div className="px-3 pb-2.5 space-y-2 border-b border-separator shrink-0">
            <div className="flex items-center gap-1.5">
              <input
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') void handleAddTask()
                }}
                placeholder="新增日常待办或定时提醒…"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-window border border-separator-strong text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:border-accent select-text"
              />
              <button
                type="button"
                disabled={!taskTitle.trim()}
                onClick={() => void handleAddTask()}
                aria-label="添加待办"
                className="h-8 w-8 rounded-lg bg-accent text-on-accent flex items-center justify-center disabled:opacity-40 active:scale-95 transition-all shrink-0"
              >
                <Plus className="w-4 h-4" strokeWidth={2.2} />
              </button>
            </div>

            <div className="flex items-center flex-wrap gap-1">
              {(
                [
                  ['none', '无提醒'],
                  ['10m', '10分后'],
                  ['1h', '1小时'],
                  ['today18', '18:00'],
                  ['tomorrow9', '明早9点'],
                  ['custom', '自定义']
                ] as Array<[TimePreset, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTimePreset(key)}
                  className={`px-2 py-0.5 rounded-md text-caption transition-colors ${
                    timePreset === key
                      ? 'bg-accent text-on-accent font-medium'
                      : 'bg-subtle text-secondary hover:text-primary'
                  }`}
                >
                  {label}
                </button>
              ))}

              {timePreset !== 'none' && (
                <button
                  type="button"
                  title="切换重复周期"
                  onClick={() =>
                    setRepeatRule((r) => REPEAT_CYCLE[(REPEAT_CYCLE.indexOf(r) + 1) % REPEAT_CYCLE.length])
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-caption transition-colors ${
                    repeatRule !== 'none'
                      ? 'bg-accent-soft text-accent font-medium'
                      : 'bg-subtle text-secondary hover:text-primary'
                  }`}
                >
                  <Repeat className="w-3 h-3" strokeWidth={1.75} />
                  <span>{REPEAT_LABELS[repeatRule]}</span>
                </button>
              )}

              <button
                type="button"
                title="标记重要"
                onClick={() => setHighPriority((v) => !v)}
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-caption transition-colors ${
                  highPriority
                    ? 'bg-warning-soft text-warning font-medium'
                    : 'bg-subtle text-secondary hover:text-primary'
                }`}
              >
                <Flag className="w-3 h-3" strokeWidth={1.75} />
              </button>
            </div>

            {timePreset === 'custom' && (
              <input
                type="datetime-local"
                value={customTime}
                onChange={(e) => setCustomTime(e.target.value)}
                className="w-full h-7 px-2 rounded-md bg-window border border-separator-strong text-caption text-primary focus:outline-none focus:border-accent mv-slide-down select-text"
              />
            )}
          </div>

          {/* Tasks & Reminders Scroll Area */}
          <div className="mv-thin-scroll flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2">
            {overdueList.length === 0 && activeList.length === 0 && completedList.length === 0 ? (
              <div className="py-12 text-center space-y-1.5">
                <Bell className="w-7 h-7 text-tertiary mx-auto opacity-60" strokeWidth={1.5} />
                <div className="text-footnote font-medium text-secondary">今日一切清净</div>
                <div className="text-caption text-tertiary">输入事项并选择提醒时间，到期将弹出系统通知</div>
              </div>
            ) : (
              <>
                {overdueList.length > 0 && (
                  <div className="space-y-1">
                    <div className="px-1 text-caption font-semibold text-danger">
                      已到期 · {overdueList.length}
                    </div>
                    {overdueList.map((item) => (
                      <ReminderCardRow
                        key={item.id}
                        item={item}
                        overdue
                        onToggle={() => void window.api.toggleReminderDone(item.id)}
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
                  <div className="space-y-1">
                    {overdueList.length > 0 && (
                      <div className="px-1 pt-1 text-caption font-semibold text-secondary">
                        待办计划 · {activeList.length}
                      </div>
                    )}
                    {activeList.map((item) => (
                      <ReminderCardRow
                        key={item.id}
                        item={item}
                        overdue={false}
                        onToggle={() => void window.api.toggleReminderDone(item.id)}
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
                      <div className="mv-accordion-inner space-y-1 pt-1">
                        {completedList.slice(0, 20).map((item) => (
                          <ReminderCardRow
                            key={item.id}
                            item={item}
                            overdue={false}
                            onToggle={() => void window.api.toggleReminderDone(item.id)}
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
          <div className="px-3 pb-2.5 border-b border-separator space-y-2 shrink-0">
            <textarea
              ref={memoInputRef}
              rows={3}
              value={memoText}
              onChange={(e) => setMemoText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void handleAddMemo()
                }
              }}
              placeholder="随手记一条日常、灵感或会议要点… (⌘↵ 写入今日日记)"
              className="w-full px-2.5 py-2 rounded-lg bg-window border border-separator-strong text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:border-accent resize-none select-text leading-relaxed"
            />
            <div className="flex items-center justify-between">
              <span className="text-caption text-tertiary">自动归档至「日常日记 / {summary?.dateKey || '今日'}」</span>
              <button
                type="button"
                disabled={!memoText.trim() || savingMemo}
                onClick={() => void handleAddMemo()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-accent text-on-accent text-caption font-medium disabled:opacity-40 active:scale-95 transition-all"
              >
                <Send className="w-3 h-3" strokeWidth={2} />
                <span>记入日记</span>
              </button>
            </div>
          </div>

          <div className="mv-thin-scroll flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2">
            {!summary || summary.memos.length === 0 ? (
              <div className="py-10 text-center space-y-1">
                <Sparkles className="w-6 h-6 text-tertiary mx-auto opacity-60" strokeWidth={1.5} />
                <div className="text-footnote text-secondary">今天还没有闪念记录</div>
                <div className="text-caption text-tertiary">每条速记都会带时间戳同步到你的 SQLite & Git 仓库</div>
              </div>
            ) : (
              summary.memos.map((m, i) => (
                <div
                  key={`${m.time}-${i}`}
                  className="p-2.5 rounded-lg bg-elevated/85 border border-separator/80 space-y-1"
                >
                  <div className="text-caption font-mono tabular-nums text-accent">{m.time}</div>
                  <div className="text-footnote text-primary leading-relaxed break-words select-text">
                    {m.text}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-3 py-2 border-t border-separator shrink-0 flex items-center justify-between">
            <span className="text-caption text-tertiary tabular-nums">
              今日已记 {summary?.memos.length ?? 0} 条
            </span>
            <button
              type="button"
              onClick={() => void handleOpenTodayNote()}
              className="text-caption font-medium text-accent hover:underline"
            >
              在主窗口编辑完整日记 →
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-between p-5">
          <div className="flex items-center gap-1.5">
            {[
              { mins: 25, label: '25 分专注' },
              { mins: 15, label: '15 分冲刺' },
              { mins: 5, label: '5 分休息' }
            ].map((p) => (
              <button
                key={p.mins}
                type="button"
                onClick={() => handleSelectFocusPreset(p.mins)}
                className={`px-2.5 py-1 rounded-lg text-caption font-medium transition-colors ${
                  focusPresetMin === p.mins
                    ? 'bg-accent text-on-accent'
                    : 'bg-subtle text-secondary hover:text-primary'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Clean Circular Progress Ring */}
          <div className="relative w-40 h-40 flex items-center justify-center">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 144 144">
              <circle
                cx="72"
                cy="72"
                r="64"
                fill="none"
                stroke="currentColor"
                strokeWidth="6"
                className="text-separator"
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
                className="text-accent transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-doc-title font-mono tabular-nums text-primary tracking-tight">
                {focusMinsStr}:{focusSecsStr}
              </span>
              <span className="text-caption text-tertiary mt-0.5">
                {focusRunning ? '专注中…' : '准备就绪'}
              </span>
            </div>
          </div>

          <div className="w-full space-y-3">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleStartPauseFocus}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-accent text-on-accent text-footnote font-medium shadow-sm active:scale-95 transition-all"
              >
                {focusRunning ? (
                  <>
                    <Pause className="w-4 h-4" strokeWidth={2} />
                    <span>暂停</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" strokeWidth={2} />
                    <span>{focusRemainingSec < focusTotalSec ? '继续' : '开始专注'}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                title="重置计时"
                onClick={() => handleSelectFocusPreset(focusPresetMin)}
                className="w-9 h-9 rounded-xl bg-subtle hover:bg-subtle-hover text-secondary hover:text-primary flex items-center justify-center active:scale-95 transition-all"
              >
                <RotateCcw className="w-4 h-4" strokeWidth={1.85} />
              </button>
            </div>

            <label className="flex items-center justify-center gap-1.5 text-caption text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={logFocusToDaily}
                onChange={(e) => setLogFocusToDaily(e.target.checked)}
                className="accent-accent rounded-sm"
              />
              <span>完成后自动记录到今日日记并发送系统通知</span>
            </label>
          </div>
        </div>
      )}

      {/* Subtle Bottom Feedback / Top-Bar Shortcut Hint */}
      {feedback ? (
        <div className="px-3 py-1.5 border-t border-separator bg-accent-soft text-accent text-caption font-medium text-center mv-slide-down shrink-0">
          {feedback}
        </div>
      ) : (
        <div className="px-3 py-1.5 border-t border-separator/80 flex items-center justify-between text-caption text-tertiary shrink-0">
          <span>顶部栏图标左键随时呼出 · 右键菜单</span>
          <span className="font-mono opacity-80">⌥⇧Space</span>
        </div>
      )}
    </div>
  )
}

interface ReminderCardRowProps {
  item: ReminderItem
  overdue: boolean
  onToggle: () => void
  onSnooze: (mins: number) => void
  onOpenNote: (noteId: string) => void
  onDelete: () => void
}

const ReminderCardRow: React.FC<ReminderCardRowProps> = ({
  item,
  overdue,
  onToggle,
  onSnooze,
  onOpenNote,
  onDelete
}) => {
  const clockInfo = item.remindAt ? formatRemindLabel(item.remindAt) : null
  return (
    <div
      className={`group px-2.5 py-2 rounded-lg border transition-colors flex items-start gap-2 ${
        overdue
          ? 'bg-danger-soft/50 border-danger/30'
          : item.isDone
            ? 'bg-subtle/50 border-transparent opacity-65'
            : 'bg-elevated/80 border-separator/80 hover:border-separator-strong'
      }`}
    >
      <button
        type="button"
        aria-label={item.isDone ? '标为未完成' : '标为已完成'}
        onClick={onToggle}
        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-all active:scale-90 ${
          item.isDone
            ? 'bg-accent border-accent text-on-accent'
            : overdue
              ? 'border-danger hover:bg-danger-soft'
              : 'border-separator-strong hover:border-accent'
        }`}
      >
        {item.isDone && <Check className="w-2.5 h-2.5 mv-check-pop" strokeWidth={3} />}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {item.priority === 1 && !item.isDone && (
            <Flag className="w-3 h-3 text-warning fill-current shrink-0" strokeWidth={1.75} />
          )}
          <span
            className={`text-footnote leading-snug break-words ${
              item.isDone ? 'line-through text-tertiary' : 'text-primary font-medium'
            }`}
          >
            {item.title}
          </span>
        </div>

        {(clockInfo || item.repeatRule !== 'none' || item.noteId) && (
          <div className="mt-1 flex items-center flex-wrap gap-1.5 text-caption">
            {clockInfo && (
              <span
                className={`inline-flex items-center gap-1 tabular-nums ${
                  overdue && !item.isDone ? 'text-danger font-medium' : 'text-secondary'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                <span>{clockInfo.text}</span>
              </span>
            )}
            {item.repeatRule !== 'none' && (
              <span className="inline-flex items-center gap-0.5 px-1.5 rounded-sm bg-subtle text-secondary">
                <Repeat className="w-2.5 h-2.5" strokeWidth={1.75} />
                <span>{REPEAT_LABELS[item.repeatRule]}</span>
              </span>
            )}
            {item.noteId && (
              <button
                type="button"
                onClick={() => onOpenNote(item.noteId!)}
                className="text-accent hover:underline"
              >
                查看关联笔记
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        {overdue && !item.isDone && (
          <button
            type="button"
            title="10 分钟后再提醒"
            onClick={() => onSnooze(10)}
            className="px-1.5 py-0.5 rounded-md bg-elevated border border-separator-strong text-caption text-secondary hover:text-primary"
          >
            +10m
          </button>
        )}
        <button
          type="button"
          aria-label="删除提醒"
          onClick={onDelete}
          className="opacity-0 group-hover:opacity-100 p-1 rounded-sm text-tertiary hover:text-danger hover:bg-danger-soft transition-all"
        >
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}

export default DesktopWidget
