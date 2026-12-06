import React, { useMemo, useState } from 'react'
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Minus,
  Plus,
  Repeat,
  Sun,
  Zap
} from 'lucide-react'
import type { ReminderRepeatRule } from '@shared/types'
import { SatinCollapse } from '../ui/SatinMotion'

const WEEKDAYS_SHORT = ['日', '一', '二', '三', '四', '五', '六']
const REPEAT_OPTIONS: Array<{ value: ReminderRepeatRule; label: string }> = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '工作日' },
  { value: 'weekly', label: '每周' }
]
const QUICK_CLOCKS = [
  { h: 9, m: 0, label: '09:00' },
  { h: 10, m: 30, label: '10:30' },
  { h: 14, m: 0, label: '14:00' },
  { h: 16, m: 0, label: '16:00' },
  { h: 18, m: 0, label: '18:00' },
  { h: 20, m: 30, label: '20:30' }
]

export function formatFriendlyRemindTime(ts: number, nowMs = Date.now()): string {
  const now = new Date(nowMs)
  const target = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(target.getHours())}:${pad(target.getMinutes())}`

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const dayAfter = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2)
  if (sameDay(target, now)) return `今天 ${hm}`
  if (sameDay(target, tomorrow)) return `明天 ${hm}`
  if (sameDay(target, dayAfter)) return `后天 ${hm}`
  return `${target.getMonth() + 1}月${target.getDate()}日 ${hm}`
}

export interface ReminderCountdownInfo {
  label: string
  shortLabel: string
  urgency: 'overdue' | 'imminent' | 'soon' | 'later'
}

export function formatReminderCountdown(
  remindAt: number,
  nowMs = Date.now()
): ReminderCountdownInfo {
  const diffMs = remindAt - nowMs
  if (diffMs <= 0) {
    const overSec = Math.floor(-diffMs / 1000)
    if (overSec < 60) {
      return { label: '刚刚到期', shortLabel: '已到期', urgency: 'overdue' }
    }
    if (overSec < 3600) {
      const m = Math.floor(overSec / 60)
      return { label: `已超时 ${m} 分钟`, shortLabel: `超时 ${m}分`, urgency: 'overdue' }
    }
    if (overSec < 86400) {
      const h = Math.floor(overSec / 3600)
      const m = Math.floor((overSec % 3600) / 60)
      return {
        label: m > 0 ? `已超时 ${h}小时${m}分` : `已超时 ${h}小时`,
        shortLabel: `超时 ${h}时`,
        urgency: 'overdue'
      }
    }
    const d = Math.floor(overSec / 86400)
    return { label: `已超时 ${d} 天`, shortLabel: `超时 ${d}天`, urgency: 'overdue' }
  }

  const totalSec = Math.ceil(diffMs / 1000)
  if (totalSec < 3600) {
    const mins = Math.floor(totalSec / 60)
    const secs = totalSec % 60
    const mmss = `${pad2(mins)}:${pad2(secs)}`
    return {
      label: `剩 ${mmss}`,
      shortLabel: mmss,
      urgency: totalSec <= 300 ? 'imminent' : 'soon'
    }
  }
  if (totalSec < 86400) {
    const hrs = Math.floor(totalSec / 3600)
    const mins = Math.floor((totalSec % 3600) / 60)
    const secs = totalSec % 60
    const hhmmss = `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`
    return {
      label: `剩 ${hhmmss}`,
      shortLabel: hhmmss,
      urgency: 'later'
    }
  }
  const days = Math.floor(totalSec / 86400)
  const hrs = Math.floor((totalSec % 86400) / 3600)
  return {
    label: hrs > 0 ? `剩 ${days}天${hrs}小时` : `剩 ${days}天`,
    shortLabel: hrs > 0 ? `${days}天${hrs}时` : `${days}天`,
    urgency: 'later'
  }
}

export function getReminderTickIntervalMs(
  reminders: ReadonlyArray<{ isDone: boolean; remindAt: number | null }>,
  nowMs: number
): number | null {
  let hasAnyTimed = false
  for (const r of reminders) {
    if (r.isDone || r.remindAt === null) continue
    hasAnyTimed = true
    const diffMs = r.remindAt - nowMs
    // Tick every 1s whenever any timed reminder is within 24h (or recently overdue)
    if (diffMs <= 86_400_000) {
      return 1000
    }
  }
  return hasAnyTimed ? 60_000 : null
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

interface SmartTimePickerProps {
  value: number | null
  repeatRule: ReminderRepeatRule
  onApply: (nextTs: number | null, nextRepeat: ReminderRepeatRule) => void
  onClose?: () => void
  compactLayout?: boolean
  /** When embedded inside ReminderEditorSheet, every tap immediately syncs live (no duplicate confirm button!) */
  embedded?: boolean
}

/**
 * Apple-inspired tactile date & time picker (zero ugly browser inputs, zero typing required).
 * Supports 1-click quick jump tiles, 5-day strip + expandable mini month calendar,
 * 1-click popular clocks, and trackpad/wheel-scrollable Hour/Minute dial.
 */
export const SmartTimePicker: React.FC<SmartTimePickerProps> = ({
  value,
  repeatRule,
  onApply,
  onClose,
  compactLayout = false,
  embedded = false
}) => {
  const now = useMemo(() => new Date(), [])
  const initialDate = useMemo(() => {
    if (value && value > Date.now() - 60_000) return new Date(value)
    // Round up neatly to next 5-minute mark + 15m
    const d = new Date(Date.now() + 15 * 60_000)
    const roundedM = Math.ceil(d.getMinutes() / 5) * 5
    d.setMinutes(roundedM, 0, 0)
    return d
  }, [value])

  const [selectedDay, setSelectedDay] = useState<Date>(() => startOfDay(initialDate))
  const [hour, setHour] = useState<number>(() => initialDate.getHours())
  const [minute, setMinute] = useState<number>(() => initialDate.getMinutes())
  const [repeat, setRepeat] = useState<ReminderRepeatRule>(repeatRule)
  const [showCalendar, setShowCalendar] = useState(false)
  const [calMonth, setCalMonth] = useState<Date>(
    () => new Date(initialDate.getFullYear(), initialDate.getMonth(), 1)
  )

  const today = useMemo(() => startOfDay(now), [now])

  // 4 instant 1-click jump tiles with live target clocks
  const quickTiles = useMemo(() => {
    const t10 = new Date(Date.now() + 10 * 60_000)
    const t30 = new Date(Date.now() + 30 * 60_000)
    const t60 = new Date(Date.now() + 60 * 60_000)
    const tom9 = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 9, 0, 0)
    return [
      {
        label: '10 分钟后',
        sub: `${pad2(t10.getHours())}:${pad2(t10.getMinutes())}`,
        ts: t10.getTime(),
        icon: <Zap className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
      },
      {
        label: '30 分钟后',
        sub: `${pad2(t30.getHours())}:${pad2(t30.getMinutes())}`,
        ts: t30.getTime(),
        icon: <Clock className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
      },
      {
        label: '1 小时后',
        sub: `${pad2(t60.getHours())}:${pad2(t60.getMinutes())}`,
        ts: t60.getTime(),
        icon: <Clock className="w-3.5 h-3.5 text-secondary" strokeWidth={2} />
      },
      {
        label: '明天早上',
        sub: '09:00',
        ts: tom9.getTime(),
        icon: <Sun className="w-3.5 h-3.5 text-warning" strokeWidth={2} />
      }
    ]
  }, [today])

  // 5-day horizontal quick pill strip
  const upcomingDays = useMemo(() => {
    const labels = ['今天', '明天', '后天']
    return Array.from({ length: 5 }, (_, idx) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + idx)
      return {
        date: d,
        top: idx < 3 ? labels[idx] : `周${WEEKDAYS_SHORT[d.getDay()]}`,
        num: `${d.getDate()}日`
      }
    })
  }, [today])

  // Mini month calendar cells
  const calendarCells = useMemo(() => {
    if (!showCalendar) return []
    const year = calMonth.getFullYear()
    const month = calMonth.getMonth()
    const firstDow = new Date(year, month, 1).getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const cells: Array<Date | null> = []
    for (let i = 0; i < firstDow; i++) cells.push(null)
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push(new Date(year, month, day))
    }
    return cells
  }, [showCalendar, calMonth])

  const computedTarget = useMemo(() => {
    const d = new Date(
      selectedDay.getFullYear(),
      selectedDay.getMonth(),
      selectedDay.getDate(),
      hour,
      minute,
      0,
      0
    )
    let rolled = false
    if (sameCalendarDay(selectedDay, today) && d.getTime() <= Date.now()) {
      d.setDate(d.getDate() + 1)
      rolled = true
    }
    return { ts: d.getTime(), rolled }
  }, [selectedDay, hour, minute, today])

  const emitSelection = (
    nextDay: Date,
    nextHour: number,
    nextMinute: number,
    nextRepeat: ReminderRepeatRule
  ) => {
    if (!embedded) return
    const d = new Date(
      nextDay.getFullYear(),
      nextDay.getMonth(),
      nextDay.getDate(),
      nextHour,
      nextMinute,
      0,
      0
    )
    if (sameCalendarDay(nextDay, today) && d.getTime() <= Date.now()) {
      d.setDate(d.getDate() + 1)
    }
    onApply(d.getTime(), nextRepeat)
  }

  const stepHour = (delta: number) => {
    const nextH = (hour + delta + 24) % 24
    setHour(nextH)
    emitSelection(selectedDay, nextH, minute, repeat)
  }
  const stepMinute = (delta: number) => {
    let nextH = hour
    let nextM = minute + delta
    if (nextM >= 60) {
      nextH = (hour + 1) % 24
      nextM -= 60
    } else if (nextM < 0) {
      nextH = (hour + 23) % 24
      nextM += 60
    }
    setHour(nextH)
    setMinute(nextM)
    emitSelection(selectedDay, nextH, nextM, repeat)
  }

  return (
    <div
      className={
        embedded
          ? `rounded-lg bg-elevated border border-separator shadow-card mv-sheen ${
              compactLayout ? 'p-2.5 space-y-2.5' : 'p-3.5 space-y-3'
            }`
          : compactLayout
            ? 'p-3 space-y-3 bg-elevated'
            : 'p-3.5 space-y-3.5 bg-elevated'
      }
    >
      {/* 1. Quick Presets (1-click instant apply) */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-tertiary px-0.5">快捷预设（点击即选）</div>
        <div className="grid grid-cols-2 gap-1.5">
          {quickTiles.map((tile) => (
            <button
              key={tile.label}
              type="button"
              onClick={() => {
                const dt = new Date(tile.ts)
                setSelectedDay(startOfDay(dt))
                setHour(dt.getHours())
                setMinute(dt.getMinutes())
                setCalMonth(new Date(dt.getFullYear(), dt.getMonth(), 1))
                onApply(tile.ts, repeat)
                if (!embedded) onClose?.()
              }}
              className="group flex items-center justify-between gap-2 px-2.5 h-8 rounded-md bg-list hover:bg-accent-soft border border-separator hover:border-accent/35 transition-all active:scale-[0.98] text-left"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="shrink-0">{tile.icon}</span>
                <span className="text-caption font-medium text-primary group-hover:text-accent truncate">
                  {tile.label}
                </span>
              </div>
              <span className="text-caption font-mono tabular-nums text-tertiary group-hover:text-accent shrink-0">
                {tile.sub}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 2. Custom Date & Time Block */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-medium text-tertiary">自定义日期与时间</span>
          <span className="text-[11px] font-mono tabular-nums text-secondary">
            {formatFriendlyRemindTime(computedTarget.ts)}
          </span>
        </div>

        <div className="p-2.5 rounded-lg bg-list/80 border border-separator space-y-2.5">
          {/* Date Row + Calendar Toggle */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <div className="grid grid-cols-5 gap-1 flex-1 min-w-0">
                {upcomingDays.map((item) => {
                  const active = sameCalendarDay(item.date, selectedDay)
                  return (
                    <button
                      key={item.date.getTime()}
                      type="button"
                      onClick={() => {
                        setSelectedDay(item.date)
                        setCalMonth(new Date(item.date.getFullYear(), item.date.getMonth(), 1))
                        emitSelection(item.date, hour, minute, repeat)
                      }}
                      className={`h-7 rounded-md text-caption font-medium transition-all active:scale-95 ${
                        active
                          ? 'bg-ink text-on-ink shadow-sm'
                          : 'bg-elevated hover:bg-subtle border border-separator/80 text-secondary hover:text-primary'
                      }`}
                    >
                      {item.top}
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                title="展开月历选择任意日期"
                onClick={() => setShowCalendar((v) => !v)}
                className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                  showCalendar
                    ? 'bg-accent-soft text-accent ring-1 ring-accent/30'
                    : 'bg-elevated border border-separator/80 text-secondary hover:text-primary'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" strokeWidth={1.85} />
              </button>
            </div>

            <SatinCollapse open={showCalendar} unmountOnExit>
              <div className="p-2.5 rounded-md bg-elevated border border-separator space-y-2">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    aria-label="上个月"
                    onClick={() =>
                      setCalMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))
                    }
                    className="w-6 h-6 rounded-sm hover:bg-subtle flex items-center justify-center text-secondary hover:text-primary"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                  <span className="text-caption font-semibold text-primary tabular-nums">
                    {calMonth.getFullYear()} 年 {calMonth.getMonth() + 1} 月
                  </span>
                  <button
                    type="button"
                    aria-label="下个月"
                    onClick={() =>
                      setCalMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))
                    }
                    className="w-6 h-6 rounded-sm hover:bg-subtle flex items-center justify-center text-secondary hover:text-primary"
                  >
                    <ChevronRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-0.5 text-center">
                  {WEEKDAYS_SHORT.map((w) => (
                    <div key={w} className="text-caption text-tertiary py-0.5">
                      {w}
                    </div>
                  ))}
                  {calendarCells.map((cell, i) => {
                    if (!cell) return <div key={`empty-${i}`} />
                    const isPast = cell.getTime() < today.getTime()
                    const isSel = sameCalendarDay(cell, selectedDay)
                    const isToday = sameCalendarDay(cell, today)
                    return (
                      <button
                        key={cell.getTime()}
                        type="button"
                        disabled={isPast}
                        onClick={() => {
                          setSelectedDay(cell)
                          setShowCalendar(false)
                          emitSelection(cell, hour, minute, repeat)
                        }}
                        className={`h-6 rounded-sm text-caption tabular-nums transition-colors ${
                          isSel
                            ? 'bg-ink text-on-ink font-semibold'
                            : isToday
                              ? 'bg-accent-soft text-accent font-semibold'
                              : isPast
                                ? 'text-tertiary/35 pointer-events-none'
                                : 'text-primary hover:bg-subtle'
                        }`}
                      >
                        {cell.getDate()}
                      </button>
                    )
                  })}
                </div>
              </div>
            </SatinCollapse>
          </div>

          {/* Stepper Clock Dial (supports trackpad/wheel scroll!) */}
          <div className="flex items-center justify-center gap-2.5 py-2 px-3 rounded-md bg-elevated border border-separator/80">
            <div
              onWheel={(e) => {
                e.preventDefault()
                stepHour(e.deltaY < 0 ? 1 : -1)
              }}
              title="点击 ± 或滚轮调节小时"
              className="flex items-center gap-1.5 select-none"
            >
              <button
                type="button"
                aria-label="减少一小时"
                onClick={() => stepHour(-1)}
                className="w-6 h-6 rounded-sm bg-list hover:bg-subtle border border-separator flex items-center justify-center text-secondary hover:text-primary active:scale-90 transition-all"
              >
                <Minus className="w-3 h-3" strokeWidth={2.2} />
              </button>
              <span className="w-8 text-center text-headline text-[19px] font-mono font-semibold tabular-nums text-primary">
                {pad2(hour)}
              </span>
              <button
                type="button"
                aria-label="增加一小时"
                onClick={() => stepHour(1)}
                className="w-6 h-6 rounded-sm bg-list hover:bg-subtle border border-separator flex items-center justify-center text-secondary hover:text-primary active:scale-90 transition-all"
              >
                <Plus className="w-3 h-3" strokeWidth={2.2} />
              </button>
            </div>

            <span className="text-headline text-[18px] font-mono font-semibold text-tertiary">:</span>

            <div
              onWheel={(e) => {
                e.preventDefault()
                stepMinute(e.deltaY < 0 ? 5 : -5)
              }}
              title="点击 ± 或滚轮调节分钟（按住 Shift 精确调 1 分钟）"
              className="flex items-center gap-1.5 select-none"
            >
              <button
                type="button"
                aria-label="减少分钟"
                onClick={(e) => stepMinute(e.shiftKey ? -1 : -5)}
                className="w-6 h-6 rounded-sm bg-list hover:bg-subtle border border-separator flex items-center justify-center text-secondary hover:text-primary active:scale-90 transition-all"
              >
                <Minus className="w-3 h-3" strokeWidth={2.2} />
              </button>
              <span className="w-8 text-center text-headline text-[19px] font-mono font-semibold tabular-nums text-primary">
                {pad2(minute)}
              </span>
              <button
                type="button"
                aria-label="增加分钟"
                onClick={(e) => stepMinute(e.shiftKey ? 1 : 5)}
                className="w-6 h-6 rounded-sm bg-list hover:bg-subtle border border-separator flex items-center justify-center text-secondary hover:text-primary active:scale-90 transition-all"
              >
                <Plus className="w-3 h-3" strokeWidth={2.2} />
              </button>
            </div>
          </div>

          {/* 1-Click Popular Clock Slots */}
          <div className="grid grid-cols-6 gap-1">
            {QUICK_CLOCKS.map((slot) => {
              const active = hour === slot.h && minute === slot.m
              return (
                <button
                  key={slot.label}
                  type="button"
                  onClick={() => {
                    setHour(slot.h)
                    setMinute(slot.m)
                    emitSelection(selectedDay, slot.h, slot.m, repeat)
                  }}
                  className={`h-6 rounded-sm text-caption font-mono tabular-nums transition-all ${
                    active
                      ? 'bg-accent-soft text-accent font-semibold ring-1 ring-accent/40'
                      : 'bg-elevated hover:bg-subtle text-secondary hover:text-primary border border-separator/70'
                  }`}
                >
                  {slot.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* 3. Repeat Cycle Strip */}
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-tertiary shrink-0">
          <Repeat className="w-3 h-3" strokeWidth={1.9} />
          <span>重复</span>
        </span>
        <div className="flex-1 grid grid-cols-4 gap-0.5 p-0.5 rounded-md bg-subtle">
          {REPEAT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setRepeat(opt.value)
                emitSelection(selectedDay, hour, minute, opt.value)
              }}
              className={`h-6 rounded-sm text-caption transition-all ${
                repeat === opt.value
                  ? 'bg-elevated text-primary font-medium shadow-card mv-sheen'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4. Clean Popup Action Footer */}
      {!embedded && (
        <div className="pt-2.5 border-t border-separator/80 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onApply(null, 'none')
              onClose?.()
            }}
            className="px-2.5 h-7 rounded-md text-caption font-medium text-tertiary hover:text-danger hover:bg-danger-soft transition-colors"
          >
            清除定时
          </button>

          <button
            type="button"
            onClick={() => {
              onApply(computedTarget.ts, repeat)
              onClose?.()
            }}
            className="h-7 px-3.5 rounded-md bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium mv-btn-primary active:scale-95 transition-all tabular-nums"
          >
            确定 · {formatFriendlyRemindTime(computedTarget.ts)}
          </button>
        </div>
      )}
    </div>
  )
}
