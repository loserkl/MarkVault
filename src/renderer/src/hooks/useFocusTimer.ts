// 按结束时间推算倒计时，主进程推送优先于较早的异步响应。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FocusTimerState } from '@shared/types'
import { useToast } from '../ui'
import { useVisibilityInterval } from './useVisibilityInterval'

export function useFocusTimer(workMinutes: number) {
  const [state, setState] = useState<FocusTimerState | null>(null)
  const [clock, setClock] = useState(Date.now)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const busy = useRef(false)
  const toast = useToast()

  const applyState = useCallback((next: FocusTimerState) => {
    setState(next)
    setClock(Date.now())
    setFailed(false)
  }, [])

  const reload = useCallback(async () => {
    const request = ++generation.current
    try {
      const next = await window.api.getFocusState()
      if (request === generation.current) applyState(next)
    } catch {
      if (request === generation.current) setFailed(true)
    }
  }, [applyState])

  useEffect(() => {
    const stop = window.api.onFocusStateChanged((next) => {
      generation.current++
      applyState(next)
    })
    void reload()
    return () => {
      generation.current++
      stop()
    }
  }, [applyState, reload])

  const running = state?.running ?? false
  useEffect(() => {
    if (running && !document.hidden) setClock(Date.now())
  }, [running])
  useVisibilityInterval(() => setClock(Date.now()), running ? 1000 : null)

  const execute = async (operation: () => Promise<FocusTimerState>) => {
    if (busy.current) return
    busy.current = true
    setPending(true)
    const request = ++generation.current
    try {
      const next = await operation()
      if (request === generation.current) applyState(next)
    } catch (error) {
      toast({ kind: 'error', message: `计时器操作失败：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const paused = !!state && !state.running && state.remainingSeconds < state.presetMinutes * 60
  const seconds = state?.running && state.endAt !== null
    ? Math.max(0, Math.ceil((state.endAt - clock) / 1000))
    : state && (state.kind === 'break' || paused)
      ? state.remainingSeconds
      : workMinutes * 60
  const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  const startPause = () => {
    if (!state) return
    void execute(() => {
      if (state.running) return window.api.pauseFocusTimer()
      if (paused) return window.api.startFocusTimer()
      return window.api.startFocusTimer({ kind: 'focus', presetMinutes: workMinutes, label: '专注' })
    })
  }

  return { state, pending, failed, paused, seconds, time, reload, execute, startPause }
}
