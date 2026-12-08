import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react'
import { Button, Card, Icon, SegmentedControl, Switch, TextField } from '../../ui'
import { usePref } from '../../utils/prefs'
import type { WidgetController } from './useWidget'

export function WidgetFocus({ controller }: { controller: WidgetController }) {
  const { focus, time, seconds, paused, startPause, updateFocus, summary } = controller
  const [work, setWork] = usePref('focusWorkMinutes')
  const [rest, setRest] = usePref('focusBreakMinutes')
  const [custom, setCustom] = useState(false)
  const [topic, setTopic] = useState(focus.label)
  const [confirmReset, setConfirmReset] = useState(false)
  const resetTimer = useRef<number | null>(null)
  useEffect(() => setTopic(focus.label), [focus.label])
  useEffect(
    () => () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current)
    },
    []
  )
  const preset = work === 25 && rest === 5 ? '25' : work === 50 && rest === 10 ? '50' : 'custom'
  const logs = (summary?.memos ?? [])
    .map((item) => /^完成 (\d+) 分钟专注/.exec(item.text))
    .filter((match): match is RegExpExecArray => !!match)
  const minutes = logs.reduce((sum, match) => sum + Number(match[1]), 0)
  const progress = Math.max(0, Math.min(100, (seconds / Math.max(1, focus.presetMinutes * 60)) * 100))
  const status = paused
    ? '已暂停'
    : focus.running
    ? focus.kind === 'break'
      ? '休息中'
      : `专注中 · 第 ${logs.length + 1} 个番茄`
    : focus.kind === 'break'
    ? '准备休息'
    : '准备就绪'
  const reset = () => {
    if (focus.running && !confirmReset) {
      setConfirmReset(true)
      resetTimer.current = window.setTimeout(() => setConfirmReset(false), 2000)
      return
    }
    setConfirmReset(false)
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current)
    void updateFocus(() => window.api.resetFocusTimer(focus.presetMinutes))
  }
  const skip = () =>
    void updateFocus(async () => {
      await window.api.pauseFocusTimer()
      const kind = focus.kind === 'focus' ? 'break' : 'focus'
      return window.api.updateFocusConfig({ kind, presetMinutes: kind === 'break' ? rest : work })
    })
  return (
    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-3 py-3 space-y-3">
      <div className="flex justify-center py-1">
        <div
          className="mv-widget-focus-ring"
          role="progressbar"
          aria-label="专注计时进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
          style={{
            background: `conic-gradient(var(--mv-fill-accent) ${progress}%, var(--mv-fill-accent-soft) 0)`
          }}
        >
          <div className="flex h-full w-full flex-col items-center justify-center rounded-full bg-window">
            <span className="text-display tabular-nums font-semibold tracking-tight">{time}</span>
            <span className="text-footnote text-tertiary mt-1">{status}</span>
          </div>
        </div>
      </div>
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
          setRest(minutes === 25 ? 5 : 10)
          if (!focus.running)
            void updateFocus(() => window.api.updateFocusConfig({ kind: 'focus', presetMinutes: minutes }))
        }}
      />
      {(custom || preset === 'custom') && (
        <div className="grid grid-cols-2 gap-2">
          <TextField
            label="专注（分钟）"
            type="number"
            min={1}
            max={180}
            value={work}
            onChange={(event) => {
              const value = Number(event.target.value)
              if (value >= 1 && value <= 180) {
                setWork(value)
                if (!focus.running)
                  void updateFocus(() =>
                    window.api.updateFocusConfig({ kind: 'focus', presetMinutes: value })
                  )
              }
            }}
          />
          <TextField
            label="休息（分钟）"
            type="number"
            min={1}
            max={60}
            value={rest}
            onChange={(event) => {
              const value = Number(event.target.value)
              if (value >= 1 && value <= 60) setRest(value)
            }}
          />
        </div>
      )}
      <TextField
        aria-label="专注主题"
        placeholder="专注主题（选填）"
        value={topic}
        onChange={(event) => setTopic(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== 'Enter') return
          event.preventDefault()
          if (topic !== focus.label) void updateFocus(() => window.api.updateFocusConfig({ label: topic }))
          event.currentTarget.blur()
        }}
        onBlur={() => {
          if (topic !== focus.label) void updateFocus(() => window.api.updateFocusConfig({ label: topic }))
        }}
      />
      <Card className="mv-widget-capture space-y-2">
        <div className="flex items-center justify-between gap-2 text-footnote">
          <span className="font-medium">今日专注</span>
          <span className="text-secondary tabular-nums">{minutes} 分钟 · {logs.length} 次</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-footnote border-t border-separator pt-2">
          <span>结束后写入今日日记</span>
          <Switch
            ariaLabel="结束后写入今日日记"
            checked={focus.logToDaily}
            onChange={(value) => void updateFocus(() => window.api.updateFocusConfig({ logToDaily: value }))}
          />
        </div>
      </Card>
    </div>
  )
}
