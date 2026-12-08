import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DailySummary,
  FocusTimerState,
  NotificationPreferences,
  ReminderItem,
  WidgetState
} from '@shared/types'
import { useToast } from '../../ui'
import { useVisibilityInterval } from '../../hooks/useVisibilityInterval'

export type WidgetTab = 'tasks' | 'memo' | 'focus'
export const initialFocus: FocusTimerState = {
  kind: 'focus',
  running: false,
  presetMinutes: 25,
  remainingSeconds: 1500,
  endAt: null,
  label: '',
  logToDaily: true
}

export function useWidget() {
  const toast = useToast()
  const [state, setState] = useState<WidgetState | null>(null)
  const [focus, setFocus] = useState(initialFocus)
  const [prefs, setPrefs] = useState<NotificationPreferences>({
    systemNotification: true,
    floatingPopup: true,
    soundEnabled: true
  })
  const [hasVault, setHasVault] = useState(false)
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [summary, setSummary] = useState<DailySummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [resizing, setResizing] = useState(false)
  const resizeLock = useRef(false)
  const generation = useRef(0)
  const stateVersion = useRef(0)
  const focusVersion = useRef(0)

  const reload = useCallback(async () => {
    const sequence = ++generation.current
    setFailed(false)
    try {
      const config = await window.api.getAppConfig()
      const opened = !!config.currentVaultPath
      const [list, daily] = opened
        ? await Promise.all([window.api.listReminders({ includeDone: true }), window.api.getDailySummary()])
        : ([[], null] as [ReminderItem[], DailySummary | null])
      if (sequence !== generation.current) return
      setHasVault(opened)
      setReminders(list)
      setSummary(daily)
      setNow(Date.now())
    } catch {
      if (sequence === generation.current) setFailed(true)
    } finally {
      if (sequence === generation.current) setLoading(false)
    }
  }, [])

  const report = useCallback(
    (operation: string, error: unknown) =>
      toast({
        kind: 'error',
        message: `${operation}失败：${error instanceof Error ? error.message : String(error)}，请重试`
      }),
    [toast]
  )
  const run = useCallback(
    async <T>(operation: string, action: () => Promise<T>, success?: string): Promise<T | undefined> => {
      try {
        const value = await action()
        if (success) toast({ kind: 'success', message: success })
        return value
      } catch (error) {
        report(operation, error)
        return undefined
      }
    },
    [report, toast]
  )

  useEffect(() => {
    let live = true
    const initialStateVersion = stateVersion.current
    const initialFocusVersion = focusVersion.current
    let theme: 'system' | 'dark' | 'light' =
      new URLSearchParams(location.hash.split('?', 2)[1] ?? '').get('theme') === 'dark' ? 'dark' : 'light'
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () =>
      document.documentElement.classList.toggle(
        'dark',
        theme === 'dark' || (theme === 'system' && media.matches)
      )
    const stopTheme = window.api.onThemeChanged((next) => {
      theme = next
      apply()
    })
    const stopWidget = window.api.onWidgetStateChanged((next) => {
      stateVersion.current++
      setState(next)
      if (next.open) setNow(Date.now())
    })
    const stopFocus = window.api.onFocusStateChanged((next) => {
      focusVersion.current++
      setFocus(next)
      setNow(Date.now())
    })
    const stopPrefs = window.api.onNotificationPrefsChanged(setPrefs)
    media.addEventListener('change', apply)
    void window.api
      .getAppConfig()
      .then((config) => {
        if (live) {
          theme = config.theme
          apply()
        }
      })
      .catch((error) => report('读取主题', error))
    void window.api
      .getWidgetState()
      .then((next) => {
        if (live && initialStateVersion === stateVersion.current) setState(next)
      })
      .catch((error) => {
        if (live) report('读取小工具状态', error)
      })
    // Kick off initial data fetch immediately in parallel with getWidgetState() to eliminate the 2-step waterfall
    void reload()
    void window.api
      .getFocusState()
      .then((next) => {
        if (live && initialFocusVersion === focusVersion.current) setFocus(next)
      })
      .catch((error) => report('读取计时器状态', error))
    void window.api
      .getNotificationPrefs()
      .then((next) => {
        if (live) setPrefs(next)
      })
      .catch((error) => report('读取通知设置', error))
    return () => {
      live = false
      generation.current++
      media.removeEventListener('change', apply)
      stopTheme()
      stopWidget()
      stopFocus()
      stopPrefs()
    }
  }, [report, reload])

  useEffect(() => {
    if (!state?.open) return
    void reload()
    let timer: number | undefined
    const schedule = () => {
      if (timer !== undefined) return
      timer = window.setTimeout(() => {
        timer = undefined
        void reload()
      }, 150)
    }
    const stopReminders = window.api.onRemindersChanged(schedule)
    const stopVault = window.api.onVaultReloaded(schedule)
    return () => {
      generation.current++
      if (timer !== undefined) window.clearTimeout(timer)
      stopReminders()
      stopVault()
    }
  }, [state?.open, reload])

  const nearReminder = reminders.some(
    (item) =>
      !item.isDone && item.remindAt !== null && item.remindAt > now && item.remindAt - now <= 86_400_000
  )
  const widgetTickMs = state?.open
    ? focus.running
      ? 1000
      : nearReminder
        ? 15_000
        : 60_000
    : null
  useVisibilityInterval(() => setNow(Date.now()), widgetTickMs)

  const seconds =
    focus.running && focus.endAt !== null
      ? Math.max(0, Math.ceil((focus.endAt - now) / 1000))
      : focus.remainingSeconds
  const paused = !focus.running && seconds < focus.presetMinutes * 60
  const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  const compact = state?.compact ?? new URLSearchParams(location.hash.split('?', 2)[1] ?? '').get('compact') === 'true'

  const setCompact = useCallback(
    async (next: boolean) => {
      if (resizeLock.current) return
      resizeLock.current = true
      setResizing(true)
      try {
        const updated = await window.api.setWidgetCompact(next)
        setState(updated)
      } catch (error) {
        report('切换小工具布局', error)
      } finally {
        resizeLock.current = false
        setResizing(false)
      }
    },
    [report]
  )
  const togglePinned = useCallback(async () => {
    const updated = await run('窗口固定', () => window.api.setWidgetPinned(!state?.alwaysOnTop))
    if (updated) setState(updated)
  }, [state?.alwaysOnTop, run])
  const close = useCallback(() => void run('隐藏小工具', () => window.api.closeWidget()), [run])
  const startPause = useCallback(async () => {
    const updated = await run('操作专注计时器', () =>
      focus.running ? window.api.pauseFocusTimer() : window.api.startFocusTimer()
    )
    if (updated) {
      setFocus(updated)
      setNow(Date.now())
    }
  }, [focus.running, run])
  const updateFocus = useCallback(
    async (action: () => Promise<FocusTimerState>) => {
      const updated = await run('更新专注计时器', action)
      if (updated) {
        setFocus(updated)
        setNow(Date.now())
      }
    },
    [run]
  )
  const updatePrefs = useCallback(
    async (patch: Partial<NotificationPreferences>) => {
      const updated = await run('保存通知设置', () => window.api.updateNotificationPrefs(patch))
      if (updated) setPrefs(updated)
    },
    [run]
  )
  const updateWidget = useCallback(
    async (patch: { shortcut?: string; autoHide?: boolean }) => {
      const updated = await run('保存小工具设置', () => window.api.updateWidgetPreferences(patch))
      if (updated) setState(updated)
    },
    [run]
  )
  const openToday = useCallback(async () => {
    await run('打开今日日记', async () => {
      if (!hasVault) return window.api.showMainWindow()
      const { note } = await window.api.openOrCreateDailyNote()
      return window.api.showMainWindow(note.id)
    })
  }, [hasVault, run])

  return {
    state,
    focus,
    prefs,
    hasVault,
    reminders,
    summary,
    loading,
    failed,
    now,
    seconds,
    time,
    paused,
    compact,
    resizing,
    reload,
    report,
    run,
    setCompact,
    togglePinned,
    close,
    startPause,
    updateFocus,
    updatePrefs,
    updateWidget,
    openToday,
    toast
  }
}
export type WidgetController = ReturnType<typeof useWidget>
