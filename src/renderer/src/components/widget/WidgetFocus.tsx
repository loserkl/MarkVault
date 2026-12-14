// 时长和记录选项由专注页编辑，倒计时显示使用共享状态。
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react'
import { Button, Card, Icon, SegmentedControl, Switch, TextField } from '../../ui'
import { usePref } from '../../utils/prefs'
import { formatFocusCountdown, useFocusCountdown, type WidgetController } from './useWidget'
import type { FocusTimerState } from '@shared/types'

function FocusClock({ focus, paused, visible, sessions }: {
  focus: FocusTimerState
  paused: boolean
  visible: boolean
  sessions: number
}) {
  const seconds = useFocusCountdown(focus, visible)
  const progress = Math.max(0, Math.min(100, (seconds / Math.max(1, focus.presetMinutes * 60)) * 100))
  const status = paused
    ? '已暂停'
    : focus.running
      ? focus.kind === 'break' ? '休息中' : `专注中 · 第 ${sessions + 1} 个番茄`
      : focus.kind === 'break' ? '准备休息' : '准备就绪'
  return (
    <div className="flex justify-center py-1">
      <div
        className="mv-widget-focus-ring"
        role="progressbar"
        aria-label="专注计时进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress)}
        style={{ background: `conic-gradient(var(--mv-fill-accent) ${progress}%, var(--mv-fill-accent-soft) 0)` }}
      >
        <div className="flex h-full w-full flex-col items-center justify-center rounded-full bg-window">
          <span className="text-display tabular-nums font-semibold tracking-tight">{formatFocusCountdown(seconds)}</span>
          <span className="max-w-[116px] truncate px-1 text-center text-caption text-tertiary mt-1" title={status}>{status}</span>
        </div>
      </div>
    </div>
  )
}

export function WidgetFocus({ controller }: { controller: WidgetController }) {
  const { focus, paused, startPause, updateFocus, summary, state } = controller
  const [work, setWork] = usePref('focusWorkMinutes')
  const [rest, setRest] = usePref('focusBreakMinutes')
  const [custom, setCustom] = useState(false)
  const [workInput, setWorkInput] = useState(String(work))
  const [restInput, setRestInput] = useState(String(rest))
  const [topic, setTopic] = useState(focus.label)
  const [confirmReset, setConfirmReset] = useState(false)
  const resetTimer = useRef<number | null>(null)
  useEffect(() => setTopic(focus.label), [focus.label])
  useEffect(() => setWorkInput(String(work)), [work])
  useEffect(() => setRestInput(String(rest)), [rest])
  useEffect(
    () => () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current)
    },
    []
  )
  const preset = work === 25 && rest === 5 ? '25' : work === 50 && rest === 10 ? '50' : 'custom'
  const { minutes, sessions } = useMemo(() => {
    let minutes = 0
    let sessions = 0
    for (const memo of summary?.memos ?? []) {
      const match = /^完成 (\d+) 分钟专注/.exec(memo.text)
      if (!match) continue
      minutes += Number(match[1])
      sessions++
    }
    return { minutes, sessions }
  }, [summary?.memos])
  const commitMinutes = (kind: FocusTimerState['kind'], raw: string) => {
    const isWork = kind === 'focus'
    const previous = isWork ? work : rest
    const number = Number(raw)
    const value = Number.isInteger(number) && number >= 1 && number <= (isWork ? 180 : 60) ? number : previous
    if (isWork) {
      setWorkInput(String(value))
      setWork(value)
    } else {
      setRestInput(String(value))
      setRest(value)
    }
    if (value !== previous && !focus.running && focus.kind === kind)
      void updateFocus(() => window.api.updateFocusConfig({ presetMinutes: value }))
  }
  const reset = () => {
    if (focus.running && !confirmReset) {
      setConfirmReset(true)
      resetTimer.current = window.setTimeout(() => {
        resetTimer.current = null
        setConfirmReset(false)
      }, 2500)
      return
    }
    setConfirmReset(false)
    if (resetTimer.current !== null) {
      window.clearTimeout(resetTimer.current)
      resetTimer.current = null
    }
    void updateFocus(() => window.api.resetFocusTimer(focus.presetMinutes))
  }
  const skip = () => {
    const kind = focus.kind === 'focus' ? 'break' : 'focus'
    void updateFocus(() => window.api.updateFocusConfig({ kind, presetMinutes: kind === 'break' ? rest : work, reset: true }))
  }
  return (
    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-3 space-y-3">
      <FocusClock focus={focus} paused={paused} visible={state?.open ?? true} sessions={sessions} />
      <div className="flex items-center gap-2">
        <Button variant={confirmReset ? 'danger' : 'secondary'} size="md" onClick={reset} title={confirmReset ? '再次点击确认重置' : '重置计时器'} icon={<Icon as={RotateCcw} size="sm" />}>
          {confirmReset ? '确认' : '重置'}
        </Button>
        <Button
          variant="primary"
          size="md"
          className="flex-1"
          onClick={() => void startPause()}
          icon={<Icon as={focus.running ? Pause : Play} size="sm" />}
        >
          {focus.running ? '暂停' : paused ? '继续' : focus.kind === 'break' ? '开始休息' : '开始专注'}
        </Button>
        <Button variant="secondary" size="md" onClick={skip} icon={<Icon as={SkipForward} size="sm" />}>
          跳过
        </Button>
      </div>
      <SegmentedControl
        fullWidth
        size="sm"
        label="专注时长预设"
        value={custom ? 'custom' : preset}
        options={[
          { value: '25', label: '25 分钟' },
          { value: '50', label: '50 分钟' },
          { value: 'custom', label: '自定义' }
        ]}
        onChange={(value) => {
          if (value === 'custom') {
            setCustom(true)
            return
          }
          setCustom(false)
          const minutes = Number(value)
          setWork(minutes)
          const breakMinutes = minutes === 25 ? 5 : 10
          setRest(breakMinutes)
          if (!focus.running)
            void updateFocus(() => window.api.updateFocusConfig({ presetMinutes: focus.kind === 'focus' ? minutes : breakMinutes }))
        }}
      />
      {(custom || preset === 'custom') && (
        <div className="grid grid-cols-2 gap-2">
          <TextField
            label="专注（分钟）"
            type="number"
            min={1}
            max={180}
            value={workInput}
            onChange={(event) => setWorkInput(event.target.value)}
            onBlur={(event) => commitMinutes('focus', event.currentTarget.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
          />
          <TextField
            label="休息（分钟）"
            type="number"
            min={1}
            max={60}
            value={restInput}
            onChange={(event) => setRestInput(event.target.value)}
            onBlur={(event) => commitMinutes('break', event.currentTarget.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
          />
        </div>
      )}
      <TextField
        aria-label="专注主题"
        placeholder="专注主题（选填）"
        maxLength={60}
        value={topic}
        onChange={(event) => setTopic(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== 'Enter') return
          event.preventDefault()
          event.currentTarget.blur()
        }}
        onBlur={() => {
          if (topic !== focus.label) void updateFocus(() => window.api.updateFocusConfig({ label: topic }))
        }}
      />
      <Card className="mv-widget-capture space-y-2">
        <div className="flex items-center justify-between gap-2 text-footnote">
          <span className="font-medium">今日专注</span>
          <span className="text-secondary tabular-nums">{minutes} 分钟 · {sessions} 次</span>
        </div>
        <label className="flex items-center justify-between gap-2 text-footnote border-t border-separator pt-2 cursor-pointer select-none">
          <span>结束后写入今日日记</span>
          <Switch
            ariaLabel="结束后写入今日日记"
            checked={focus.logToDaily}
            onChange={(value) => void updateFocus(() => window.api.updateFocusConfig({ logToDaily: value }))}
          />
        </label>
      </Card>
    </div>
  )
}
