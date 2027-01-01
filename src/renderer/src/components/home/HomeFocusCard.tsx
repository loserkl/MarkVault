// 首页专注卡与桌面小工具共用主进程的计时状态。
import { Pause, Play, Timer } from 'lucide-react'
import { useFocusTimer } from '../../hooks/useFocusTimer'
import { Button, Card } from '../../ui'
import { usePref } from '../../utils/prefs'

interface HomeFocusCardProps {
  embedded?: boolean
}

export function HomeFocusCard({ embedded = false }: HomeFocusCardProps) {
  const [workMinutes] = usePref('focusWorkMinutes')
  const { state, failed, pending, paused, seconds, time, reload, startPause } = useFocusTimer(workMinutes)
  const running = state?.running ?? false
  const duration = paused || running ? (state?.presetMinutes ?? workMinutes) * 60 : workMinutes * 60
  const elapsed = Math.max(0, Math.min(duration, duration - seconds))
  const progressPct = duration > 0 ? Math.round((elapsed / duration) * 100) : 0
  const activeStatus = state?.kind === 'break' ? '休息中' : '专注中'
  const status = failed ? '无法读取' : running ? activeStatus : paused ? '已暂停' : '待开始'
  const buttonLabel = running ? '暂停' : paused ? '继续' : '开始专注'

  if (embedded) {
    return (
      <div className="mv-home-focus-strip">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`mv-home-focus-dot ${
                running ? 'is-running' : paused ? 'is-paused' : ''
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  role="timer"
                  className="font-mono text-headline font-semibold tabular-nums tracking-tight text-primary"
                  aria-label="剩余时间"
                >
                  {state ? time : '—:—'}
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-caption font-medium ${
                    running
                      ? 'bg-accent-soft text-accent'
                      : paused
                        ? 'bg-warning-soft text-warning'
                        : 'bg-subtle text-tertiary'
                  }`}
                >
                  {status}
                </span>
              </div>
              {(running || paused) && (
                <div className="mv-home-focus-track mt-1.5" role="progressbar" aria-label="专注进度" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="mv-home-focus-fill" style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }} />
                </div>
              )}
            </div>
          </div>

          {failed ? (
            <Button variant="secondary" size="sm" onClick={() => void reload()}>
              重试
            </Button>
          ) : (
            <Button
              variant={running ? 'secondary' : 'primary'}
              size="sm"
              loading={pending}
              disabled={!state}
              icon={running ? <Pause size={13} strokeWidth={2} /> : <Play size={13} strokeWidth={2} />}
              onClick={startPause}
            >
              {buttonLabel}
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <Card
      title={<span className="mv-home-panel-title"><Timer size={15} strokeWidth={1.75} aria-hidden="true" />专注计时</span>}
      action={<span className="text-footnote text-secondary">{status}</span>}
      className="mv-home-bento-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="timer" className="text-display tabular-nums tracking-tight" aria-label="剩余时间">{state ? time : '—:—'}</span>
        {failed ? (
          <Button size="sm" onClick={() => void reload()}>重试</Button>
        ) : (
          <Button
            variant={running ? 'secondary' : 'primary'}
            size="sm"
            loading={pending}
            disabled={!state}
            icon={running ? <Pause size={14} strokeWidth={1.75} /> : <Play size={14} strokeWidth={1.75} />}
            onClick={startPause}
          >
            {buttonLabel}
          </Button>
        )}
      </div>
      <div className="mv-home-focus-track mt-2.5" role="progressbar" aria-label="专注进度" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
        <div className="mv-home-focus-fill" style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }} />
      </div>
    </Card>
  )
}
