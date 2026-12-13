// 专注、倒计时和秒表分别计时，当日专注记录独立保存。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, BellOff, Check, Clock, Pause, Play, Plus, RotateCcw, Sparkles, Timer, Trash2 } from 'lucide-react'
import {
  buildFocusReviewMarkdown,
  formatPomodoroClock,
  type FocusSessionRecord
} from '@shared/newPlugins'
import { Button, IconButton, SegmentedControl, TextField } from '../../ui'
import { SplitPane } from './SplitPane'
import { PaneHeader, TextResultActions, WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'

type TimerMode = 'pomodoro' | 'countdown' | 'stopwatch'
type PomodoroPhase = 'focus' | 'short-break' | 'long-break'

const STORAGE_KEY = 'mv:pomodoro-focus:v1'
const MAX_FOCUS_SESSIONS = 200
const MAX_STOPWATCH_LAPS = 500

const PHASE_PRESETS: Record<PomodoroPhase, { label: string; minutes: number }> = {
  focus: { label: '专注', minutes: 25 },
  'short-break': { label: '短休', minutes: 5 },
  'long-break': { label: '长休', minutes: 15 }
}

const COUNTDOWN_PRESETS = [3, 5, 10, 15, 25, 45, 60]

function todayKey(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function nowTimeLabel(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function createManagedChimePlayer() {
  let activeCtx: AudioContext | null = null
  let closeTimer: number | null = null

  const dispose = () => {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer)
      closeTimer = null
    }
    if (activeCtx) {
      const ctx = activeCtx
      activeCtx = null
      void ctx.close().catch(() => undefined)
    }
  }

  const play = () => {
    try {
      dispose()
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) {
        return
      }
      const ctx = new AudioCtx()
      activeCtx = ctx
      const notes = [523.25, 659.25, 783.99]
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.value = freq
        const start = ctx.currentTime + idx * 0.16
        gain.gain.setValueAtTime(0.0001, start)
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.03)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(start)
        osc.stop(start + 0.48)
      })
      closeTimer = window.setTimeout(dispose, 1200)
    } catch {
      dispose()
    }
  }

  return { play, dispose }
}

export default function PomodoroFocusTool(props: WorkbenchToolProps) {
  const [mode, setMode] = useState<TimerMode>('pomodoro')
  const [phase, setPhase] = useState<PomodoroPhase>('focus')
  const [customMinutes, setCustomMinutes] = useState(25)
  const [remainingSec, setRemainingSec] = useState(25 * 60)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [running, setRunning] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [currentTask, setCurrentTask] = useState('')
  const [laps, setLaps] = useState<string[]>([])
  const [clearedBackup, setClearedBackup] = useState<FocusSessionRecord[] | null>(null)
  const [sessions, setSessions] = useState<FocusSessionRecord[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw) as { date?: string; sessions?: FocusSessionRecord[] }
      if (parsed.date === todayKey() && Array.isArray(parsed.sessions)) {
        return parsed.sessions
      }
      return []
    } catch {
      return []
    }
  })

  const totalSec = useMemo(() => {
    if (mode === 'pomodoro') return PHASE_PRESETS[phase].minutes * 60
    if (mode === 'countdown') return Math.max(1, customMinutes) * 60
    return 0
  }, [mode, phase, customMinutes])

  const currentTaskRef = useRef(currentTask)
  currentTaskRef.current = currentTask
  const soundRef = useRef(soundEnabled)
  soundRef.current = soundEnabled
  const onToastRef = useRef(props.onToast)
  onToastRef.current = props.onToast
  const chimeRef = useRef<ReturnType<typeof createManagedChimePlayer> | null>(null)
  const backupTimerRef = useRef<number | null>(null)

  if (!chimeRef.current) {
    chimeRef.current = createManagedChimePlayer()
  }

  useEffect(() => {
    return () => {
      chimeRef.current?.dispose()
      if (backupTimerRef.current !== null) {
        window.clearTimeout(backupTimerRef.current)
        backupTimerRef.current = null
      }
    }
  }, [])

  const toggleRunning = useCallback(() => {
    setRunning((prev) => {
      if (!prev && mode !== 'stopwatch') {
        setRemainingSec((sec) => (sec <= 0 ? totalSec : sec))
      }
      return !prev
    })
  }, [mode, totalSec])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: todayKey(), sessions }))
    } catch {
      // ignore quota
    }
  }, [sessions])

  const remainingSecRef = useRef(remainingSec)
  remainingSecRef.current = remainingSec
  const elapsedSecRef = useRef(elapsedSec)
  elapsedSecRef.current = elapsedSec
  const deadlineMsRef = useRef<number | null>(null)
  const stopwatchBaseMsRef = useRef<number | null>(null)

  useEffect(() => {
    if (!running) {
      deadlineMsRef.current = null
      stopwatchBaseMsRef.current = null
      return
    }
    const now = Date.now()
    if (mode === 'stopwatch') {
      stopwatchBaseMsRef.current = now - elapsedSecRef.current * 1000
      deadlineMsRef.current = null
    } else {
      const startSec = remainingSecRef.current > 0 ? remainingSecRef.current : totalSec
      deadlineMsRef.current = now + startSec * 1000
      stopwatchBaseMsRef.current = null
    }

    let completed = false
    const syncTick = () => {
      if (completed) return
      const currentNow = Date.now()
      if (mode === 'stopwatch') {
        const base = stopwatchBaseMsRef.current ?? currentNow
        const nextElapsed = Math.max(0, Math.floor((currentNow - base) / 1000))
        setElapsedSec((prev) => (prev === nextElapsed ? prev : nextElapsed))
        return
      }
      const deadline = deadlineMsRef.current ?? currentNow
      const nextRemaining = Math.max(0, Math.ceil((deadline - currentNow) / 1000))
      if (nextRemaining <= 0) {
        completed = true
        setRemainingSec(0)
        setRunning(false)
        if (soundRef.current) {
          chimeRef.current?.play()
        }
        if (mode === 'pomodoro' && phase === 'focus') {
          const mins = PHASE_PRESETS.focus.minutes
          const record: FocusSessionRecord = {
            id: `focus-${Date.now()}`,
            task: currentTaskRef.current.trim() || '深度专注',
            minutes: mins,
            finishedAt: nowTimeLabel()
          }
          setClearedBackup(null)
          setSessions((list) => [record, ...list].slice(0, MAX_FOCUS_SESSIONS))
          onToastRef.current(`完成 1 个番茄专注（${mins} 分钟），休息一下吧！`, 'success')
        } else {
          onToastRef.current('计时结束！', 'success')
        }
        return
      }
      setRemainingSec((prev) => (prev === nextRemaining ? prev : nextRemaining))
    }

    const timer = window.setInterval(syncTick, 250)
    const onVisibility = () => {
      if (!document.hidden) syncTick()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [running, mode, phase, totalSec])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || (e.target as HTMLElement | null)?.isContentEditable) return
      e.preventDefault()
      toggleRunning()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleRunning])

  const switchMode = useCallback((nextMode: TimerMode) => {
    setRunning(false)
    setMode(nextMode)
    if (nextMode === 'pomodoro') {
      setRemainingSec(PHASE_PRESETS[phase].minutes * 60)
    } else if (nextMode === 'countdown') {
      setRemainingSec(Math.max(1, customMinutes) * 60)
    } else {
      setElapsedSec(0)
    }
  }, [phase, customMinutes])

  const switchPhase = useCallback((nextPhase: PomodoroPhase) => {
    setRunning(false)
    setPhase(nextPhase)
    setRemainingSec(PHASE_PRESETS[nextPhase].minutes * 60)
  }, [])

  const applyCountdownMinutes = useCallback((mins: number) => {
    const safe = Math.max(1, Math.min(240, Math.round(mins)))
    setRunning(false)
    setCustomMinutes(safe)
    setRemainingSec(safe * 60)
  }, [])

  const resetTimer = useCallback(() => {
    setRunning(false)
    if (mode === 'stopwatch') {
      setElapsedSec(0)
      setLaps([])
    } else if (mode === 'pomodoro') {
      setRemainingSec(PHASE_PRESETS[phase].minutes * 60)
    } else {
      setRemainingSec(Math.max(1, customMinutes) * 60)
    }
  }, [mode, phase, customMinutes])

  const addManualSession = useCallback(() => {
    const mins = mode === 'pomodoro' ? PHASE_PRESETS.focus.minutes : Math.max(1, customMinutes)
    const record: FocusSessionRecord = {
      id: `focus-${Date.now()}`,
      task: currentTask.trim() || '自由专注',
      minutes: mins,
      finishedAt: nowTimeLabel()
    }
    setClearedBackup(null)
    setSessions((list) => [record, ...list].slice(0, MAX_FOCUS_SESSIONS))
    props.onToast(`已记录「${record.task}」${mins} 分钟`, 'success')
  }, [mode, customMinutes, currentTask, props])

  const progressPct = useMemo(() => {
    if (mode === 'stopwatch' || totalSec <= 0) return 0
    return Math.min(100, Math.max(0, Math.round(((totalSec - remainingSec) / totalSec) * 100)))
  }, [mode, totalSec, remainingSec])

  const totalFocusMinutes = useMemo(
    () => sessions.reduce((sum, item) => sum + item.minutes, 0),
    [sessions]
  )

  const reviewMarkdown = useMemo(
    () => buildFocusReviewMarkdown(sessions, todayKey()),
    [sessions]
  )

  return (
    <WorkbenchLayout
      flush
      pluginId={props.pluginId}
      title="番茄专注与计时"
      subtitle="番茄钟、倒计时与秒表，支持生成专注复盘"
      icon={<Timer className="w-4 h-4 text-accent" strokeWidth={1.75} />}
      plugins={props.plugins}
      onClose={props.onClose}
      onSwitchPlugin={props.onSwitchPlugin}
      onOpenPluginCenter={props.onOpenPluginCenter}
      onPrimary={toggleRunning}
      toolbar={
        <>
          <SegmentedControl
            size="sm"
            value={mode}
            onChange={(v) => switchMode(v as TimerMode)}
            options={[
              { value: 'pomodoro', label: '番茄钟' },
              { value: 'countdown', label: '倒计时' },
              { value: 'stopwatch', label: '秒表' }
            ]}
          />
          {mode === 'pomodoro' && (
            <SegmentedControl
              size="sm"
              value={phase}
              onChange={(v) => switchPhase(v as PomodoroPhase)}
              options={[
                { value: 'focus', label: '专注 25m' },
                { value: 'short-break', label: '短休 5m' },
                { value: 'long-break', label: '长休 15m' }
              ]}
            />
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              size="sm"
              variant="plain"
              icon={
                soundEnabled ? (
                  <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <BellOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={() => setSoundEnabled((v) => !v)}
            >
              {soundEnabled ? '提示音已开' : '已静音'}
            </Button>
          </div>
        </>
      }
      statusBar={
        <span className="truncate">
          今日完成 {sessions.length} 次专注 · 累计 {totalFocusMinutes} 分钟 · 空格或 Cmd/Ctrl+Enter 开始/暂停
        </span>
      }
      actions={
        <TextResultActions
          text={reviewMarkdown}
          title={`专注复盘 ${todayKey()}`}
          tool={props}
          language=""
          compact
          copyLabel="复制今日复盘"
          disabled={sessions.length === 0}
        />
      }
    >
      <SplitPane
        storageKey="mv:split:pomodoro-focus"
        defaultRatio={58}
        minFirstPx={260}
        minSecondPx={220}
        stackBelowPx={600}
        first={
          <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-5 flex flex-col items-center justify-between gap-4 bg-window">
            <div className="w-full max-w-md flex items-center gap-2">
              <TextField
                value={currentTask}
                onChange={(e) => setCurrentTask(e.target.value)}
                placeholder="写下此刻要专注的一件事（例如：完成接口联调与文档整理）"
                className="flex-1"
              />
            </div>

            <div className="flex flex-col items-center justify-center py-4 gap-3 w-full">
              <div className="inline-flex items-center gap-2 text-caption font-medium text-secondary">
                {running && <span className="mv-pulse-dot inline-block w-2 h-2 rounded-full bg-accent" aria-hidden="true" />}
                <span>
                  {mode === 'pomodoro'
                    ? `${PHASE_PRESETS[phase].label}阶段 · 进度 ${progressPct}%`
                    : mode === 'countdown'
                      ? `倒计时 · 进度 ${progressPct}%`
                      : '正向秒表计时'}
                </span>
              </div>
              <div className="text-5xl font-mono font-semibold tracking-tight text-primary tabular-nums select-none">
                {mode === 'stopwatch'
                  ? formatPomodoroClock(elapsedSec)
                  : formatPomodoroClock(remainingSec)}
              </div>
              {mode !== 'stopwatch' && (
                <div className="w-full max-w-xs h-1.5 rounded-full bg-subtle overflow-hidden">
                  <div
                    className="h-full bg-accent transition-[width] duration-700 ease-out"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
            </div>

            {mode === 'countdown' && (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {COUNTDOWN_PRESETS.map((mins) => (
                  <Button
                    key={mins}
                    size="xs"
                    variant={customMinutes === mins ? 'primary' : 'secondary'}
                    onClick={() => applyCountdownMinutes(mins)}
                  >
                    {mins} 分钟
                  </Button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                size="md"
                variant="primary"
                icon={
                  running ? (
                    <Pause className="w-4 h-4" strokeWidth={1.75} />
                  ) : (
                    <Play className="w-4 h-4" strokeWidth={1.75} />
                  )
                }
                onClick={toggleRunning}
              >
                {running ? '暂停' : '开始专注'}
              </Button>
              <Button
                size="md"
                variant="secondary"
                icon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
                onClick={resetTimer}
              >
                重置
              </Button>
              {mode === 'stopwatch' ? (
                <Button
                  size="md"
                  variant="secondary"
                  icon={<Clock className="w-4 h-4" strokeWidth={1.75} />}
                  onClick={() =>
                    setLaps((prev) =>
                      [`#${prev.length + 1}  ${formatPomodoroClock(elapsedSec)}`, ...prev].slice(0, MAX_STOPWATCH_LAPS)
                    )
                  }
                >
                  计次
                </Button>
              ) : (
                <Button
                  size="md"
                  variant="plain"
                  icon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
                  onClick={addManualSession}
                >
                  手动记 1 次
                </Button>
              )}
            </div>
          </div>
        }
        second={
          <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
            <PaneHeader
              title={mode === 'stopwatch' && laps.length > 0 ? `计次记录 (${laps.length})` : `今日专注记录 (${sessions.length})`}
              actions={
                <>
                  {clearedBackup && clearedBackup.length > 0 && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => {
                        setSessions(clearedBackup)
                        setClearedBackup(null)
                        if (backupTimerRef.current !== null) {
                          window.clearTimeout(backupTimerRef.current)
                          backupTimerRef.current = null
                        }
                        props.onToast('已恢复今日专注记录', 'success')
                      }}
                    >
                      撤销清空
                    </Button>
                  )}
                  {sessions.length > 0 && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => {
                        setClearedBackup(sessions)
                        setSessions([])
                        if (backupTimerRef.current !== null) {
                          window.clearTimeout(backupTimerRef.current)
                        }
                        backupTimerRef.current = window.setTimeout(() => {
                          setClearedBackup(null)
                          backupTimerRef.current = null
                        }, 15_000)
                        props.onToast('已清空今日专注记录（15 秒内可撤销恢复）', 'info')
                      }}
                    >
                      清空
                    </Button>
                  )}
                </>
              }
            />
            <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-3 flex flex-col gap-2">
              {mode === 'stopwatch' && laps.length > 0 ? (
                laps.map((lap, idx) => (
                  <div
                    key={`${lap}-${idx}`}
                    className="px-3 py-2 rounded-lg bg-subtle/70 border border-separator/60 text-footnote font-mono text-primary flex items-center justify-between"
                  >
                    <span>{lap}</span>
                  </div>
                ))
              ) : sessions.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-8 gap-2 text-tertiary">
                  <Sparkles className="w-5 h-5 opacity-60" strokeWidth={1.75} />
                  <div className="text-footnote text-secondary">今日暂无专注记录</div>
                </div>
              ) : (
                sessions.map((item) => (
                  <div
                    key={item.id}
                    className="px-3 py-2 rounded-lg bg-subtle/70 border border-separator flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                      <div className="min-w-0">
                        <div className="text-footnote text-primary truncate">{item.task}</div>
                        <div className="text-caption text-tertiary tabular-nums">
                          {item.finishedAt} · {item.minutes} 分钟
                        </div>
                      </div>
                    </div>
                    <IconButton
                      size="xs"
                      label="删除此条记录"
                      onClick={() => setSessions((list) => list.filter((x) => x.id !== item.id))}
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                ))
              )}
            </div>
          </div>
        }
      />
    </WorkbenchLayout>
  )
}
