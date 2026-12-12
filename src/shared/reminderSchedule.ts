import type {
  IntervalDaysRule,
  IntervalScheduleConfig,
  ReminderItem,
  ReminderMode,
  ReminderRepeatRule
} from './types'

export const MIN_INTERVAL_MINUTES = 1
export const MAX_INTERVAL_MINUTES = 1440 // 24 hours
export const DEFAULT_INTERVAL_MINUTES = 45
export const DEFAULT_INTERVAL_DAYS: IntervalDaysRule = 'weekdays'
export const DEFAULT_INTERVAL_WINDOW_START = 9 * 60 // 09:00
export const DEFAULT_INTERVAL_WINDOW_END = 18 * 60 // 18:00
export const DEFAULT_SNOOZE_MINUTES = 5

const MAX_WINDOW_SEARCH_STEPS = 400
const MINUTE_MS = 60_000

export function clampIntervalMinutes(raw: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const rounded = Math.round(raw)
  if (rounded < MIN_INTERVAL_MINUTES || rounded > MAX_INTERVAL_MINUTES) return null
  return rounded
}

export function normalizeWindowBounds(
  startMin: number | null | undefined,
  endMin: number | null | undefined
): { windowStartMin: number | null; windowEndMin: number | null } {
  if (startMin === null || startMin === undefined || endMin === null || endMin === undefined) {
    return { windowStartMin: null, windowEndMin: null }
  }
  const s = Math.floor(startMin)
  const e = Math.floor(endMin)
  if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || s >= 1440 || e <= s || e > 1440) {
    return { windowStartMin: null, windowEndMin: null }
  }
  return { windowStartMin: s, windowEndMin: e }
}

export function isValidWindowBounds(startMin: number | null, endMin: number | null): boolean {
  if (startMin === null && endMin === null) return true
  if (startMin === null || endMin === null) return false
  return Number.isInteger(startMin) && Number.isInteger(endMin) && startMin >= 0 && startMin < 1440 && endMin > startMin && endMin <= 1440
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.floor(totalMinutes)))
  const hh = Math.floor(clamped / 60)
  const mm = clamped % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function formatClockFromDate(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Parses flexible clock text entered by the user:
 * "930" -> 09:30, "0930" -> 09:30, "1430" -> 14:30, "9:30" -> 09:30,
 * "14：30" -> 14:30, "9" -> 09:00. Returns null for invalid values (e.g. 25:00, 12:75).
 */
export function parseTimeInput(raw: string): { hour: number; minute: number } | null {
  const clean = raw.trim().replace(/：/g, ':')
  if (!clean) return null

  const colonMatch = /^(\d{1,2}):(\d{1,2})$/.exec(clean)
  if (colonMatch) {
    const hour = Number.parseInt(colonMatch[1], 10)
    const minute = Number.parseInt(colonMatch[2], 10)
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute }
    }
    return null
  }

  if (/^\d{1,4}$/.test(clean)) {
    let hour = 0
    let minute = 0
    if (clean.length <= 2) {
      hour = Number.parseInt(clean, 10)
      minute = 0
    } else if (clean.length === 3) {
      hour = Number.parseInt(clean.slice(0, 1), 10)
      minute = Number.parseInt(clean.slice(1), 10)
    } else {
      hour = Number.parseInt(clean.slice(0, 2), 10)
      minute = Number.parseInt(clean.slice(2), 10)
    }
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute }
    }
  }
  return null
}

/**
 * Strictly validates YYYY-MM-DD calendar date (rejects Feb 29 on non-leap years, Apr 31, etc.).
 */
export function parseDateInput(raw: string): { year: number; month: number; day: number } | null {
  const clean = raw.trim()
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(clean)
  if (!match) return null
  const year = Number.parseInt(match[1], 10)
  const month = Number.parseInt(match[2], 10)
  const day = Number.parseInt(match[3], 10)
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const probe = new Date(year, month - 1, day, 12, 0, 0, 0)
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) {
    return null
  }
  return { year, month, day }
}

export function formatIsoDate(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function formatDateDisplay(ts: number, nowMs = Date.now()): string {
  const target = new Date(ts)
  const now = new Date(nowMs)
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()
  const diffDays = Math.round((startTarget - startToday) / 86_400_000)

  const monthDay = `${target.getMonth() + 1} 月 ${target.getDate()} 日`
  if (diffDays === 0) return `今天 · ${monthDay}`
  if (diffDays === 1) return `明天 · ${monthDay}`
  if (diffDays === 2) return `后天 · ${monthDay}`
  if (target.getFullYear() !== now.getFullYear()) {
    return `${target.getFullYear()} 年 ${monthDay}`
  }
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `${monthDay} · ${weekdays[target.getDay()]}`
}

export function formatOccurrencePreviewRow(ts: number, nowMs = Date.now()): { dateLabel: string; timeLabel: string } {
  const d = new Date(ts)
  const now = new Date(nowMs)
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const yearPrefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()} 年 ` : ''
  return {
    dateLabel: `${yearPrefix}${d.getMonth() + 1} 月 ${d.getDate()} 日  ${weekdays[d.getDay()]}`,
    timeLabel: formatClockFromDate(d)
  }
}

export function formatIntervalDuration(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    return `${minutes / 60} 小时`
  }
  return `${minutes} 分钟`
}

/**
 * Checks whether a timestamp falls on an allowed local day-of-week and within [windowStartMin, windowEndMin).
 */
export function isAllowedIntervalInstant(
  ts: number,
  daysRule: IntervalDaysRule,
  windowStartMin: number | null,
  windowEndMin: number | null
): boolean {
  const d = new Date(ts)
  const dow = d.getDay()
  if (daysRule === 'weekdays' && (dow === 0 || dow === 6)) {
    return false
  }
  if (windowStartMin !== null && windowEndMin !== null) {
    const minOfDay = d.getHours() * 60 + d.getMinutes()
    if (minOfDay < windowStartMin || minOfDay >= windowEndMin) {
      return false
    }
  }
  return true
}

/**
 * Returns the earliest timestamp >= `ts` that marks the beginning of an allowed day+window slot.
 */
function advanceToNextAllowedWindowStart(
  ts: number,
  daysRule: IntervalDaysRule,
  windowStartMin: number | null,
  windowEndMin: number | null
): number {
  const d = new Date(ts)
  const startH = windowStartMin !== null ? Math.floor(windowStartMin / 60) : 0
  const startM = windowStartMin !== null ? windowStartMin % 60 : 0

  for (let guard = 0; guard < 14; guard++) {
    const dow = d.getDay()
    const isAllowedDay = daysRule === 'daily' || (dow >= 1 && dow <= 5)
    if (!isAllowedDay) {
      d.setDate(d.getDate() + 1)
      d.setHours(startH, startM, 0, 0)
      continue
    }
    if (windowStartMin !== null && windowEndMin !== null) {
      const minOfDay = d.getHours() * 60 + d.getMinutes()
      if (minOfDay < windowStartMin) {
        d.setHours(startH, startM, 0, 0)
        return d.getTime()
      }
      if (minOfDay >= windowEndMin) {
        d.setDate(d.getDate() + 1)
        d.setHours(startH, startM, 0, 0)
        continue
      }
    }
    return d.getTime()
  }
  return d.getTime()
}

/**
 * Computes the next valid occurrence on the fixed grid `T + k * Δ` (k >= 0) without drifting.
 * - Uses O(1) mathematical jump (`Math.ceil((target - T) / Δ)`) so weeks of laptop downtime
 *   never iterate minute-by-minute.
 * - When a candidate falls outside allowed weekdays or `[windowStartMin, windowEndMin)`, jumps
 *   directly to the next valid window start and snaps to the smallest grid point `T + k * Δ` >= windowStart.
 */
export function computeNextIntervalOccurrence(
  config: IntervalScheduleConfig,
  refMs: number,
  options?: { inclusive?: boolean }
): number | null {
  const intervalMins = clampIntervalMinutes(config.intervalMinutes)
  if (!intervalMins) return null
  if (!Number.isFinite(config.anchorAt) || !Number.isFinite(refMs)) return null
  if (!isValidWindowBounds(config.windowStartMin, config.windowEndMin)) return null

  const deltaMs = intervalMins * MINUTE_MS
  const T = Math.floor(config.anchorAt)
  const inclusive = options?.inclusive ?? false
  const minTarget = inclusive ? refMs : refMs + 1

  let k = minTarget <= T ? 0 : Math.ceil((minTarget - T) / deltaMs)

  for (let step = 0; step < MAX_WINDOW_SEARCH_STEPS; step++) {
    const candidate = T + k * deltaMs
    if (isAllowedIntervalInstant(candidate, config.daysRule, config.windowStartMin, config.windowEndMin)) {
      return candidate
    }
    const nextWindowStart = advanceToNextAllowedWindowStart(
      candidate,
      config.daysRule,
      config.windowStartMin,
      config.windowEndMin
    )
    const nextK = Math.ceil((nextWindowStart - T) / deltaMs)
    k = nextK > k ? nextK : k + 1
  }

  return null
}

/**
 * Previews the next `count` upcoming valid occurrences (used identically by editor & scheduler).
 */
export function previewNextOccurrences(
  config: IntervalScheduleConfig,
  nowMs: number,
  count = 3
): number[] {
  const results: number[] = []
  let cursor = nowMs
  for (let i = 0; i < count; i++) {
    const next = computeNextIntervalOccurrence(config, cursor, { inclusive: i === 0 })
    if (next === null) break
    results.push(next)
    cursor = next
  }
  return results
}

/**
 * Sleep / restart catch-up computation for an interval reminder whose stored `remindAt <= nowMs`:
 * - Returns at most ONE `fireOccurrence` (the latest valid grid occurrence in `[storedRemindAt, nowMs]`),
 *   and ONLY when `nowMs` itself is still inside an allowed day+window (never fires out-of-window after sleep).
 * - Always returns `nextRemindAt` strictly > `nowMs` on the fixed `T + kΔ` grid.
 */
export function evaluateIntervalDueState(
  config: IntervalScheduleConfig,
  storedRemindAt: number,
  nowMs: number
): { fireOccurrence: number | null; nextRemindAt: number | null } {
  const nextRemindAt = computeNextIntervalOccurrence(config, nowMs, { inclusive: false })
  if (storedRemindAt > nowMs) {
    return { fireOccurrence: null, nextRemindAt: storedRemindAt }
  }

  // If the device woke up outside the active window, skip stale catch-up and wait for next valid window!
  if (!isAllowedIntervalInstant(nowMs, config.daysRule, config.windowStartMin, config.windowEndMin)) {
    return { fireOccurrence: null, nextRemindAt }
  }

  const intervalMins = clampIntervalMinutes(config.intervalMinutes)
  if (!intervalMins) return { fireOccurrence: null, nextRemindAt: null }
  const deltaMs = intervalMins * MINUTE_MS
  const T = Math.floor(config.anchorAt)

  // Jump straight to the latest k with T + kΔ <= nowMs and verify it belongs to the current active day/window
  const maxK = nowMs >= T ? Math.floor((nowMs - T) / deltaMs) : -1
  const nowDate = new Date(nowMs)
  for (let probe = 0; probe < 8 && maxK - probe >= 0; probe++) {
    const candidate = T + (maxK - probe) * deltaMs
    if (candidate < storedRemindAt) break
    if (!isAllowedIntervalInstant(candidate, config.daysRule, config.windowStartMin, config.windowEndMin)) {
      continue
    }
    const cd = new Date(candidate)
    const sameLocalDay =
      cd.getFullYear() === nowDate.getFullYear() &&
      cd.getMonth() === nowDate.getMonth() &&
      cd.getDate() === nowDate.getDate()
    if (sameLocalDay) {
      return { fireOccurrence: candidate, nextRemindAt }
    }
    break
  }

  // Fallback: if storedRemindAt itself is on the same day & valid window, fire it once
  if (isAllowedIntervalInstant(storedRemindAt, config.daysRule, config.windowStartMin, config.windowEndMin)) {
    const sd = new Date(storedRemindAt)
    if (
      sd.getFullYear() === nowDate.getFullYear() &&
      sd.getMonth() === nowDate.getMonth() &&
      sd.getDate() === nowDate.getDate()
    ) {
      return { fireOccurrence: storedRemindAt, nextRemindAt }
    }
  }

  return { fireOccurrence: null, nextRemindAt }
}

/**
 * Evaluates a one-off snooze for an interval reminder:
 * - Does NOT alter `anchorAt` or `remindAt`.
 * - If the snooze target falls outside the allowed day/window OR reaches/passes the next scheduled `remindAt`,
 *   merges cleanly into `remindAt` with an explanatory message.
 */
export function computeIntervalSnoozeTarget(
  item: Pick<
    ReminderItem,
    'remindAt' | 'intervalMinutes' | 'intervalDays' | 'windowStartMin' | 'windowEndMin' | 'anchorAt'
  >,
  snoozeMinutes: number,
  nowMs = Date.now()
): { snoozeUntil: number | null; mergedIntoNext: boolean; effectiveAt: number | null; message: string } {
  const mins = Math.max(1, Math.min(60 * 24, Math.round(snoozeMinutes)))
  const rawTarget = nowMs + mins * MINUTE_MS
  const nextRegular = item.remindAt

  if (nextRegular !== null && rawTarget >= nextRegular) {
    const d = new Date(nextRegular)
    return {
      snoozeUntil: null,
      mergedIntoNext: true,
      effectiveAt: nextRegular,
      message: `稍后时间已接近下一次提醒，已合并至 ${formatClockFromDate(d)}`
    }
  }

  if (!isAllowedIntervalInstant(rawTarget, item.intervalDays, item.windowStartMin, item.windowEndMin)) {
    const nextValid =
      nextRegular ??
      (item.intervalMinutes && item.anchorAt !== null
        ? computeNextIntervalOccurrence(
            {
              intervalMinutes: item.intervalMinutes,
              daysRule: item.intervalDays,
              windowStartMin: item.windowStartMin,
              windowEndMin: item.windowEndMin,
              anchorAt: item.anchorAt
            },
            nowMs,
            { inclusive: false }
          )
        : null)
    return {
      snoozeUntil: null,
      mergedIntoNext: true,
      effectiveAt: nextValid,
      message: nextValid
        ? `稍后时间超出提醒时段，已顺延至下次有效提醒 ${formatDateDisplay(nextValid, nowMs)} ${formatClockFromDate(new Date(nextValid))}`
        : '稍后时间超出当前提醒时段'
    }
  }

  return {
    snoozeUntil: rawTarget,
    mergedIntoNext: false,
    effectiveAt: rawTarget,
    message: `将在 ${mins} 分钟后补充提醒一次（后续节奏不变）`
  }
}

export function getEffectiveNextTrigger(item: ReminderItem): number | null {
  if (item.isDone || item.isPaused) return null
  if (item.mode === 'todo') return null
  if (item.mode === 'interval') {
    if (item.snoozeUntil !== null && item.remindAt !== null) {
      return Math.min(item.snoozeUntil, item.remindAt)
    }
    return item.snoozeUntil ?? item.remindAt
  }
  return item.remindAt
}

export function inferReminderMode(item: {
  mode?: string | null
  remindAt: number | null
  intervalMinutes?: number | null
}): ReminderMode {
  if (item.mode === 'interval' && item.intervalMinutes && item.intervalMinutes > 0) return 'interval'
  if (item.mode === 'scheduled' && item.remindAt !== null) return 'scheduled'
  if (item.mode === 'todo') return 'todo'
  return item.remindAt !== null ? 'scheduled' : 'todo'
}

const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周'
}

/**
 * Shared human-readable schedule summary across Home, Widget, DailyHub, Insights, and VisualManagement
 * so interval reminders never mislabel as "不重复".
 */
export function formatReminderRuleBadge(
  item: Pick<
    ReminderItem,
    'mode' | 'repeatRule' | 'intervalMinutes' | 'intervalDays' | 'windowStartMin' | 'windowEndMin' | 'isPaused'
  >
): string {
  if (item.mode === 'interval' && item.intervalMinutes) {
    const parts: string[] = [`每隔 ${formatIntervalDuration(item.intervalMinutes)}`]
    if (item.intervalDays === 'weekdays') parts.push('工作日')
    if (item.windowStartMin !== null && item.windowEndMin !== null) {
      parts.push(`${formatMinutesAsClock(item.windowStartMin)}–${formatMinutesAsClock(item.windowEndMin)}`)
    }
    const summary = parts.join(' · ')
    return item.isPaused ? `已暂停 · ${summary}` : summary
  }
  return REPEAT_LABELS[item.repeatRule] ?? '不重复'
}

export function formatReminderDraftSummary(params: {
  mode: ReminderMode
  remindAt: number | null
  repeatRule: ReminderRepeatRule
  intervalMinutes: number | null
  intervalDays: IntervalDaysRule
  windowStartMin: number | null
  windowEndMin: number | null
  nowMs?: number
}): string {
  const nowMs = params.nowMs ?? Date.now()
  if (params.mode === 'todo') {
    return '仅记录为待办，不发送通知'
  }
  if (params.mode === 'interval') {
    if (!params.remindAt || !params.intervalMinutes) return '请设置间隔与首次提醒时间'
    const firstDate = formatDateDisplay(params.remindAt, nowMs)
    const firstClock = formatClockFromDate(new Date(params.remindAt))
    const parts = [`${firstDate} ${firstClock} 首次提醒`, `每隔 ${formatIntervalDuration(params.intervalMinutes)}`]
    if (params.intervalDays === 'weekdays') parts.push('周一至周五')
    if (params.windowStartMin !== null && params.windowEndMin !== null) {
      parts.push(`${formatMinutesAsClock(params.windowStartMin)}–${formatMinutesAsClock(params.windowEndMin)}`)
    }
    return parts.join(' · ')
  }
  if (!params.remindAt) return '请选择提醒日期和时间'
  const dateStr = formatDateDisplay(params.remindAt, nowMs)
  const clockStr = formatClockFromDate(new Date(params.remindAt))
  const repeatStr = params.repeatRule !== 'none' ? ` · ${REPEAT_LABELS[params.repeatRule]}重复` : ''
  return `${dateStr} ${clockStr} 提醒${repeatStr}`
}
