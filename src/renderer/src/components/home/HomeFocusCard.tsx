import { Pause, Play, Timer } from 'lucide-react'
import { useFocusTimer } from '../../hooks/useFocusTimer'
import { Button, Card } from '../../ui'
import { usePref } from '../../utils/prefs'

export function HomeFocusCard() {
  const [workMinutes] = usePref('focusWorkMinutes')
  const { state, failed, pending, paused, seconds, time, reload, startPause } = useFocusTimer(workMinutes)
  const running = state?.running ?? false
  const duration = paused || running ? (state?.presetMinutes ?? workMinutes) * 60 : workMinutes * 60
  const elapsed = Math.max(0, Math.min(duration, duration - seconds))
  const activeStatus = state?.kind === 'break' ? '休息中' : '专注中'
  const status = failed ? '无法读取计时器' : running ? activeStatus : paused ? '已暂停' : '待开始'
  const buttonLabel = running ? '暂停' : paused ? '继续' : '开始专注'

  return (
    <Card
      title={<span className="mv-home-panel-title"><Timer size={15} strokeWidth={1.75} aria-hidden="true" />专注计时</span>}
      action={<span className="text-footnote text-secondary">{status}</span>}
      className="mv-home-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="timer" className="text-display tabular-nums tracking-tight" aria-label="剩余时间">{state ? time : '—:—'}</span>
        {failed ? (
          <Button size="md" onClick={() => void reload()}>重试</Button>
        ) : (
          <Button
            variant={running ? 'secondary' : 'primary'}
            size="md"
            loading={pending}
            disabled={!state}
            icon={running ? <Pause size={15} /> : <Play size={15} />}
            onClick={startPause}
          >
            {buttonLabel}
          </Button>
        )}
      </div>
      <progress className="mv-home-focus-progress mt-2" aria-label="专注进度" max={duration} value={elapsed} />
    </Card>
  )
}
