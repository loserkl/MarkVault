import { useCallback, useEffect, useRef, useState } from 'react'
import { Coffee, Pause, Play, RotateCcw, Timer } from 'lucide-react'
import type { FocusTimerState } from '@shared/types'
import { Button, Popover, SegmentedControl, Tooltip, useToast } from '../../ui'
import { usePref } from '../../utils/prefs'

export function FocusTimerPill() {
  const [state, setState] = useState<FocusTimerState | null>(null)
  const [clock, setClock] = useState(Date.now())
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [work, setWork] = usePref('focusWorkMinutes')
  const [rest, setRest] = usePref('focusBreakMinutes')
  const [completed, setCompleted] = useState(0)
  const [pending, setPending] = useState(false)
  const generation = useRef(0)
  const toast = useToast()

  const refreshCompleted = useCallback(async () => {
    try {
      const summary = await window.api.getDailySummary()
      setCompleted(summary?.memos.filter((memo) => /^完成 \d+ 分钟专注/.test(memo.text) && !memo.text.includes('：休息')).length ?? 0)
    } catch {
      // Timer controls remain available even if the diary cannot be read.
    }
  }, [])

  useEffect(() => {
    let current = true
    const initial = generation.current
    const stop = window.api.onFocusStateChanged((value) => {
      generation.current++
      setState(value)
      setClock(Date.now())
    })
    void window.api.getFocusState().then((value) => {
      if (current && initial === generation.current) setState(value)
    }).catch(() => undefined)
    return () => { current = false; stop() }
  }, [])

  // Only query daily focus completion count while the popover is actually open
  useEffect(() => {
    if (!anchor) return
    void refreshCompleted()
    const stopReminders = window.api.onRemindersChanged(() => void refreshCompleted())
    return () => stopReminders()
  }, [anchor, refreshCompleted])

  useEffect(() => {
    if (!state?.running) return
    const refresh = () => { if (!document.hidden) setClock(Date.now()) }
    refresh()
    const interval = window.setInterval(refresh, 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [state?.running])

  const execute = async (operation: () => Promise<FocusTimerState>) => {
    if (pending) return
    setPending(true)
    try {
      setState(await operation())
      setClock(Date.now())
    } catch (error) {
      toast({ kind: 'error', message: `计时器操作失败：${String(error)}，请重试` })
    } finally {
      setPending(false)
    }
  }
  const seconds = state?.running && state.endAt ? Math.max(0, Math.ceil((state.endAt - clock) / 1000)) : state?.remainingSeconds ?? work * 60
  const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  const resting = state?.kind === 'break'
  const paused = !!state && state.remainingSeconds < state.presetMinutes * 60
  const preset = work === 25 && rest === 5 ? '25' : work === 50 && rest === 10 ? '50' : 'custom'
  const [custom, setCustom] = useState(false)

  return <>
    <Tooltip label={resting ? '休息计时' : '专注计时'} side="top">
      <Button variant="plain" size="xs" type="button" className={`mv-keyboard-focus flex shrink-0 items-center gap-1 rounded-sm px-2 text-caption ${state?.running ? resting ? 'bg-success-soft text-success' : 'hover:bg-subtle bg-accent-soft text-accent' : 'hover:bg-subtle'}`}
        aria-label="专注计时器" aria-expanded={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        {resting ? <Coffee size={13}/> : <Timer size={13}/>}
        <span className="tabular-nums">{state?.running || paused ? time : '开始专注'}</span>
      </Button>
    </Tooltip>
    <Popover label="专注计时" open={!!anchor} anchorEl={anchor} align="right" widthClass="w-[300px]" onClose={() => setAnchor(null)}>
      <div className="space-y-3 p-3">
        <div className="flex items-center justify-between text-body font-semibold">
          <span>{resting ? '休息计时' : '专注计时'}</span><span className="text-caption font-normal text-tertiary">今天完成 {completed} 轮</span>
        </div>
        <div className="py-2 text-center text-doc-title font-semibold tabular-nums tracking-tight text-primary">{time}</div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" loading={pending} disabled={!state} icon={state?.running ? <Pause size={15}/> : <Play size={15}/>} onClick={() => void execute(() =>
            state?.running ? window.api.pauseFocusTimer() : paused ? window.api.startFocusTimer() : window.api.startFocusTimer({ kind: 'focus', presetMinutes: work, label: '专注' }))}>{state?.running ? '暂停' : paused ? '继续' : '开始'}</Button>
          <Button disabled={pending || !state} icon={<RotateCcw size={15}/>} onClick={() => void execute(async () => {
            await window.api.pauseFocusTimer()
            await window.api.resetFocusTimer(work)
            return window.api.updateFocusConfig({ kind: 'focus', presetMinutes: work, label: '专注' })
          })}>重置</Button>
        </div>
        <Button className="w-full" disabled={pending || !!state?.running} icon={<Coffee size={15}/>} onClick={() => void execute(() => window.api.startFocusTimer({ kind: 'break', presetMinutes: rest, label: '休息' }))}>开始休息 · {rest} 分钟</Button>
        <div className="border-t border-separator pt-3">
          <SegmentedControl label="番茄钟时长" fullWidth value={custom ? 'custom' : preset} options={[{value:'25',label:'25 / 5'},{value:'50',label:'50 / 10'},{value:'custom',label:'自定义'}]}
            onChange={(value) => {
              if (value === 'custom') { setCustom(true); return }
              setCustom(false)
              const minutes = Number(value)
              setWork(minutes); setRest(minutes === 25 ? 5 : 10)
              if (!state?.running) void execute(() => window.api.updateFocusConfig({ kind: 'focus', presetMinutes: minutes, label: '专注', logToDaily: true }))
            }}/>
          {(custom || preset === 'custom') && <div className="mt-2 grid grid-cols-2 gap-2 text-caption text-secondary">
            <label>专注（分钟）<input type="number" aria-label="专注时长" min={1} max={180} className="mv-pref-input mt-1" value={work} onChange={(event) => {
              const value = Number(event.target.value)
              if (Number.isInteger(value) && value >= 1 && value <= 180) {
                setWork(value)
                if (!state?.running) void execute(() => window.api.updateFocusConfig({ kind: 'focus', presetMinutes: value, label: '专注', logToDaily: true }))
              }
            }}/></label>
            <label>休息（分钟）<input type="number" aria-label="休息时长" min={1} max={60} className="mv-pref-input mt-1" value={rest} onChange={(event) => {
              const value = Number(event.target.value); if (Number.isInteger(value) && value >= 1 && value <= 60) setRest(value)
            }}/></label>
          </div>}
        </div>
      </div>
    </Popover>
  </>
}
