import { useCallback, useEffect, useState } from 'react'
import { Coffee, Pause, Play, RotateCcw, Timer } from 'lucide-react'
import { Button, Popover, SegmentedControl, Tooltip } from '../../ui'
import { usePref } from '../../utils/prefs'
import { useFocusTimer } from '../../hooks/useFocusTimer'

export function FocusTimerPill() {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [work, setWork] = usePref('focusWorkMinutes')
  const [rest, setRest] = usePref('focusBreakMinutes')
  const [completed, setCompleted] = useState(0)
  const { state, pending, paused, time, execute, startPause } = useFocusTimer(work)

  const refreshCompleted = useCallback(async () => {
    try {
      const summary = await window.api.getDailySummary()
      setCompleted(summary?.memos.filter((memo) => /^完成 \d+ 分钟专注/.test(memo.text) && !memo.text.includes('：休息')).length ?? 0)
    } catch {
      // Timer controls remain available even if the diary cannot be read.
    }
  }, [])

  // Only query daily focus completion count while the popover is actually open
  useEffect(() => {
    if (!anchor) return
    void refreshCompleted()
    const stopReminders = window.api.onRemindersChanged(() => void refreshCompleted())
    return () => stopReminders()
  }, [anchor, refreshCompleted])

  const resting = state?.kind === 'break'
  const preset = work === 25 && rest === 5 ? '25' : work === 50 && rest === 10 ? '50' : 'custom'
  const [custom, setCustom] = useState(false)

  return <>
    <Tooltip label={resting ? '休息计时' : '专注计时'} side="top">
      <Button
        variant="plain"
        size="xs"
        type="button"
        pressed={Boolean(state?.running && !resting)}
        className={
          state?.running && resting
            ? 'bg-success-soft text-success hover:bg-success/20 hover:text-success'
            : undefined
        }
        aria-label="专注计时器"
        aria-expanded={!!anchor}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        {resting ? <Coffee className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />}
        <span className="tabular-nums">{state?.running || paused ? time : '开始专注'}</span>
      </Button>
    </Tooltip>
    <Popover label="专注计时" open={!!anchor} anchorEl={anchor} align="right" widthClass="w-[300px]" onClose={() => setAnchor(null)}>
      <div className="space-y-3 p-3">
        <div className="flex items-center justify-between text-body font-semibold">
          <span>{resting ? '休息计时' : '专注计时'}</span><span className="text-caption font-normal text-tertiary tabular-nums">今天完成 {completed} 轮</span>
        </div>
        <div className="py-2 text-center text-doc-title font-semibold tabular-nums tracking-tight text-primary">{time}</div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" loading={pending} disabled={!state} icon={state?.running ? <Pause size={14} strokeWidth={1.75} /> : <Play size={14} strokeWidth={1.75} />} onClick={startPause}>{state?.running ? '暂停' : paused ? '继续' : '开始'}</Button>
          <Button disabled={pending || !state} icon={<RotateCcw size={14} strokeWidth={1.75} />} onClick={() => void execute(async () => {
            await window.api.pauseFocusTimer()
            await window.api.resetFocusTimer(work)
            return window.api.updateFocusConfig({ kind: 'focus', presetMinutes: work, label: '专注' })
          })}>重置</Button>
        </div>
        <Button className="w-full" disabled={pending || !!state?.running} icon={<Coffee size={14} strokeWidth={1.75} />} onClick={() => void execute(() => window.api.startFocusTimer({ kind: 'break', presetMinutes: rest, label: '休息' }))}>开始休息 · {rest} 分钟</Button>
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
