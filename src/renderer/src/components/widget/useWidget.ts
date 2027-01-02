// 订阅主进程状态，使用请求版本号防止旧响应覆盖新状态。
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DailyMemoEntry,
  FocusTimerState,
  NotificationPreferences,
  ReminderItem,
  WidgetData,
  WidgetNoteTaskScope,
  WidgetState
} from '@shared/types'
import { useToast } from '../../ui'
import { usePref } from '../../utils/prefs'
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
  const [noteTaskScope, setNoteTaskScope] = usePref('widgetNoteTaskScope')
  const [mutedTaskNoteIds, setMutedTaskNoteIds] = usePref('widgetMutedTaskNoteIds')
  const noteTaskScopeRef = useRef<WidgetNoteTaskScope>(noteTaskScope)
  noteTaskScopeRef.current = noteTaskScope
  const mutedTaskNoteIdsRef = useRef<string[]>(mutedTaskNoteIds)
  mutedTaskNoteIdsRef.current = mutedTaskNoteIds
  const [state, setState] = useState<WidgetState | null>(null)
  const [focus, setFocus] = useState(initialFocus)
  const [prefs, setPrefs] = useState<NotificationPreferences>({
    systemNotification: true,
    floatingPopup: true,
    soundEnabled: true,
    floatingAutoCloseSeconds: 5
  })
  const [data, setData] = useState<WidgetData>({
    vaultPath: null,
    reminders: [],
    noteTasks: [],
    summary: null
  })
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [resizing, setResizing] = useState(false)
  const resizeLock = useRef(false)
  const focusAction = useRef(false)
  const isOpen = useRef(true)
  const generation = useRef(0)
  const stateVersion = useRef(0)
  const focusVersion = useRef(0)
  const pendingRefresh = useRef<{ timer: number; promise: Promise<void>; finish: () => void } | null>(null)
  const open = state?.open ?? true

  const cancelRefresh = useCallback(() => {
    const pending = pendingRefresh.current
    if (!pending) return
    window.clearTimeout(pending.timer)
    pendingRefresh.current = null
    pending.finish()
  }, [])

  const applyOptimisticReminders = useCallback(
    (updater: (previous: ReminderItem[]) => ReminderItem[]) => {
      generation.current++
      cancelRefresh()
      setData((prev) => ({
        ...prev,
        reminders: updater(prev.reminders)
      }))
    },
    [cancelRefresh]
  )

  const applyOptimisticMemos = useCallback(
    (updater: (previous: DailyMemoEntry[]) => DailyMemoEntry[]) => {
      generation.current++
      cancelRefresh()
      setData((prev) =>
        prev.summary
          ? {
              ...prev,
              summary: {
                ...prev.summary,
                memos: updater(prev.summary.memos)
              }
            }
          : prev
      )
    },
    [cancelRefresh]
  )

  const readData = useCallback(async () => {
    if (!isOpen.current) return
    const sequence = ++generation.current
    try {
      const next = await window.api.getWidgetData({
        noteTaskScope: noteTaskScopeRef.current,
        excludeNoteIds: mutedTaskNoteIdsRef.current
      })
      if (sequence !== generation.current) return
      setData(next)
      setNow(Date.now())
      setFailed(false)
    } catch {
      if (sequence === generation.current) setFailed(true)
    } finally {
      if (sequence === generation.current) setLoading(false)
    }
  }, [])

  const reload = useCallback((delay = 50): Promise<void> => {
    if (!isOpen.current) return Promise.resolve()
    if (pendingRefresh.current) return pendingRefresh.current.promise
    let finish = () => {}
    const promise = new Promise<void>((resolve) => { finish = resolve })
    const timer = window.setTimeout(() => {
      pendingRefresh.current = null
      void readData().finally(finish)
    }, delay)
    pendingRefresh.current = { timer, promise, finish }
    return promise
  }, [readData])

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
    const stopWidget = window.api.onWidgetStateChanged((next) => {
      stateVersion.current++
      isOpen.current = next.open
      setState(next)
    })
    const stopFocus = window.api.onFocusStateChanged((next) => {
      focusVersion.current++
      setFocus(next)
    })
    const stopPrefs = window.api.onNotificationPrefsChanged(setPrefs)
    void window.api
      .getWidgetState()
      .then((next) => {
        if (live && initialStateVersion === stateVersion.current) {
          isOpen.current = next.open
          setState(next)
        }
      })
      .catch((error) => {
        if (live) report('读取小工具状态', error)
      })
    void window.api
      .getFocusState()
      .then((next) => {
        if (live && initialFocusVersion === focusVersion.current) setFocus(next)
      })
      .catch((error) => { if (live) report('读取计时器状态', error) })
    void window.api
      .getNotificationPrefs()
      .then((next) => {
        if (live) setPrefs(next)
      })
      .catch((error) => { if (live) report('读取通知设置', error) })
    return () => {
      live = false
      stopWidget()
      stopFocus()
      stopPrefs()
    }
  }, [report])

  useEffect(() => {
    if (!open) return
    void reload(0)
    const onChanged = () => void reload(160)
    const stopReminders = window.api.onRemindersChanged(onChanged)
    const stopVault = window.api.onVaultReloaded(onChanged)
    const stopLock = window.api.onLockStateChanged(onChanged)
    return () => {
      generation.current++
      cancelRefresh()
      stopReminders()
      stopVault()
      stopLock()
    }
  }, [cancelRefresh, open, reload])

  useEffect(() => {
    if (!open) return
    void reload(0)
  }, [open, noteTaskScope, mutedTaskNoteIds, reload])

  const muteTaskNote = useCallback(
    (noteId: string) => {
      setMutedTaskNoteIds((prev) => (prev.includes(noteId) ? prev : [...prev, noteId]))
    },
    [setMutedTaskNoteIds]
  )

  const unmuteTaskNote = useCallback(
    (noteId: string) => {
      setMutedTaskNoteIds((prev) => prev.filter((id) => id !== noteId))
    },
    [setMutedTaskNoteIds]
  )

  const clearMutedTaskNotes = useCallback(() => {
    setMutedTaskNoteIds([])
  }, [setMutedTaskNoteIds])

  const { vaultPath, reminders, noteTasks, summary } = data
  const hasVault = vaultPath !== null
  const paused = !focus.running && focus.remainingSeconds < focus.presetMinutes * 60

  useEffect(() => {
    if (!open) return
    let timer: number | undefined
    const refreshClock = () => {
      if (document.hidden) return
      const current = Date.now()
      setNow(current)
      if (new Date(now).toDateString() !== new Date(current).toDateString()) void reload()
    }
    if (!document.hidden) {
      const current = Date.now()
      const date = new Date(current)
      const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
      const evening = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 20).getTime()
      let next = evening > current ? evening : midnight
      for (const item of reminders) {
        if (item.isDone || item.remindAt === null || item.remindAt <= current) continue
        const remaining = item.remindAt - current
        const threshold = remaining > 300_000 ? 300_000 : (Math.ceil(remaining / 60_000) - 1) * 60_000
        next = Math.min(next, item.remindAt - threshold)
      }
      timer = window.setTimeout(refreshClock, next - current)
    }
    const onVisibility = () => {
      window.clearTimeout(timer)
      refreshClock()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [now, open, reminders, reload])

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
  const updateFocus = useCallback(
    async (action: () => Promise<FocusTimerState>) => {
      const version = focusVersion.current
      const updated = await run('更新专注计时器', action)
      if (updated && focusVersion.current === version) setFocus(updated)
    },
    [run]
  )
  const startPause = useCallback(async () => {
    if (focusAction.current) return
    focusAction.current = true
    try {
      await updateFocus(() => focus.running ? window.api.pauseFocusTimer() : window.api.startFocusTimer())
    } finally {
      focusAction.current = false
    }
  }, [focus.running, updateFocus])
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
      if (vaultPath === null) return window.api.showMainWindow()
      const { note } = await window.api.openOrCreateDailyNote(undefined, vaultPath)
      return window.api.showMainWindow(note.id)
    })
  }, [vaultPath, run])

  return {
    state,
    focus,
    prefs,
    hasVault,
    vaultPath,
    reminders,
    noteTasks,
    summary,
    loading,
    failed,
    now,
    paused,
    compact,
    resizing,
    reload,
    applyOptimisticReminders,
    applyOptimisticMemos,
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
    toast,
    noteTaskScope,
    setNoteTaskScope,
    mutedTaskNoteIds,
    muteTaskNote,
    unmuteTaskNote,
    clearMutedTaskNotes
  }
}
export type WidgetController = ReturnType<typeof useWidget>

export function useFocusCountdown(focus: FocusTimerState, visible: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => setNow(Date.now()), [focus.endAt, visible])
  useVisibilityInterval(() => setNow(Date.now()), visible && focus.running ? 1000 : null)
  return focus.running && focus.endAt !== null
    ? Math.min(focus.remainingSeconds, Math.max(0, Math.ceil((focus.endAt - now) / 1000)))
    : focus.remainingSeconds
}

export function formatFocusCountdown(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}
