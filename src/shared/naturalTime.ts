import type { IntervalDaysRule, ReminderMode, ReminderRepeatRule } from './types'
import { computeNextIntervalOccurrence } from './reminderSchedule'

export interface ParsedNaturalReminder {
  cleanTitle: string
  mode: ReminderMode
  remindAt: number | null
  repeatRule: ReminderRepeatRule
  intervalMinutes: number | null
  matchedText: string | null
  rolledToTomorrow?: boolean
  /** Optional explicit anchor timestamp when a delayed/clock start precedes an interval rule. */
  anchorAt?: number | null
  /** Optional explicit weekday/daily rule extracted for interval reminders (e.g. "工作日每隔45分钟"). */
  intervalDays?: IntervalDaysRule
  /** Optional active time window start (minutes from 00:00, e.g. 540 = 09:00). */
  windowStartMin?: number | null
  /** Optional active time window end (minutes from 00:00, e.g. 1080 = 18:00). */
  windowEndMin?: number | null
  /** Optional concise start prefix for UI badge (e.g. "5分钟后起", "明天 09:00 起"). */
  startLabel?: string
}

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  俩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10
}

function parseCnOrAsciiNumber(raw: string): number | null {
  const s = raw.trim()
  if (!s) return null
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  if (s === '半') return 0.5
  if (s.length === 1 && CN_DIGIT_MAP[s] !== undefined) return CN_DIGIT_MAP[s]
  if (s === '十') return 10
  if (s.startsWith('十') && s.length === 2 && CN_DIGIT_MAP[s[1]] !== undefined) {
    return 10 + CN_DIGIT_MAP[s[1]]
  }
  if (s.endsWith('十') && s.length === 2 && CN_DIGIT_MAP[s[0]] !== undefined) {
    return CN_DIGIT_MAP[s[0]] * 10
  }
  if (
    s.length === 3 &&
    s[1] === '十' &&
    CN_DIGIT_MAP[s[0]] !== undefined &&
    CN_DIGIT_MAP[s[2]] !== undefined
  ) {
    return CN_DIGIT_MAP[s[0]] * 10 + CN_DIGIT_MAP[s[2]]
  }
  return null
}

function parseWeekdayChar(ch: string): number | null {
  const map: Record<string, number> = {
    日: 0,
    天: 0,
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6
  }
  return map[ch] ?? null
}

function stripConnectorTail(raw: string): string {
  return raw
    .replace(/^[\s,，:：\-—·]+/, '')
    .replace(/^(?:准时|记得|别忘了|不要忘了|帮我|请|开始|提醒我|提醒|去|要)+/, '')
    .replace(/^[\s,，:：\-—·]+/, '')
    .trim()
}

function stripLeadingFillers(raw: string): string {
  return raw
    .replace(/^[\s,，:：\-—·]+/, '')
    .replace(/^(?:请|帮我|记得|别忘了|不要忘了|提醒我|提醒)+/, '')
    .replace(/^[\s,，:：\-—·]+/, '')
    .replace(/(?:请|帮我|记得|别忘了|提醒我|提醒|从|在|于|开始)+$/, '')
    .replace(/[\s,，:：\-—·]+$/, '')
    .trim()
}

function cleanupRanges(input: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return input.trim()
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const [s, e] of sorted) {
    if (merged.length === 0 || s > merged[merged.length - 1][1]) {
      merged.push([s, e])
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e)
    }
  }
  const parts: string[] = []
  let cursor = 0
  for (let i = 0; i < merged.length; i++) {
    const [s, e] = merged[i]
    const rawSeg = input.slice(cursor, s)
    const cleaned = i === 0 ? stripLeadingFillers(rawSeg) : stripConnectorTail(stripLeadingFillers(rawSeg))
    if (cleaned) parts.push(cleaned)
    cursor = e
  }
  const tail = stripConnectorTail(input.slice(cursor))
  if (tail) parts.push(tail)
  return parts.join(' ').trim() || input.trim()
}

function cleanupRemainder(input: string, start: number, end: number): string {
  return cleanupRanges(input, [[start, end]])
}

function parseClockMinutes(
  periodToken: string,
  colonHourStr: string | undefined,
  colonMinStr: string | undefined,
  cnHourStr: string | undefined,
  cnSuffix: string | undefined,
  cnMinStr: string | undefined
): { hour: number; minute: number } | null {
  let hour = 9
  let minute = 0
  if (colonHourStr !== undefined && colonMinStr !== undefined) {
    hour = Number.parseInt(colonHourStr, 10)
    minute = Number.parseInt(colonMinStr, 10)
  } else if (cnHourStr !== undefined) {
    const parsedH = parseCnOrAsciiNumber(cnHourStr)
    if (parsedH === null) return null
    hour = Math.floor(parsedH)
    if (cnSuffix === '半') {
      minute = 30
    } else if (cnSuffix === '一刻' || cnSuffix === '1刻') {
      minute = 15
    } else if (cnSuffix === '三刻' || cnSuffix === '3刻') {
      minute = 45
    } else if (cnMinStr) {
      const parsedM = parseCnOrAsciiNumber(cnMinStr)
      if (parsedM === null) return null
      minute = Math.floor(parsedM)
    }
  } else {
    return null
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null

  const isAfternoonOrEvening =
    periodToken === '下午' ||
    periodToken === '午后' ||
    periodToken === '傍晚' ||
    periodToken === '晚上' ||
    periodToken === '晚' ||
    periodToken === '今晚' ||
    periodToken === '明晚'

  if (isAfternoonOrEvening && hour >= 1 && hour <= 11) {
    hour += 12
  } else if (periodToken === '中午' && hour >= 1 && hour <= 5) {
    hour += 12
  } else if (periodToken === '凌晨' && hour === 12) {
    hour = 0
  }
  return { hour, minute }
}

function formatHm(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function formatDurationLabel(mins: number): string {
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60}小时`
  if (mins > 60) return `${Math.floor(mins / 60)}小时${mins % 60}分钟`
  return `${mins}分钟`
}

interface RelativeOffsetMatch {
  start: number
  end: number
  offsetMs: number
  label: string
  daysOnly?: number
}

/**
 * Matches rich relative offsets:
 * - "1小时30分钟后" / "1小时半后" / "1个半小时后" / "2个半小时以后"
 * - "一刻钟后" / "三刻钟后" / "半小时后"
 * - "5分钟以后" / "5分钟后" / "2小时后" / "15m后" / "1h后"
 * - "3天后" / "两天后"
 */
function matchRelativeOffset(input: string): RelativeOffsetMatch | null {
  // Compound "1小时30分钟后" / "1小时半后"
  const compoundHrMin =
    /(?:过\s*)?(\d+|[一二两俩三四五六七八九十]{1,2})\s*(?:个)?\s*(?:小时|钟头|h)\s*(半|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*(?:分钟|分|min|m)?)\s*(?:以后|之后|后)/i
  const mComp = compoundHrMin.exec(input)
  if (mComp) {
    const hrs = parseCnOrAsciiNumber(mComp[1])
    const mins = mComp[2] === '半' ? 30 : parseCnOrAsciiNumber(mComp[3] || '')
    if (hrs !== null && mins !== null && hrs > 0 && mins >= 0 && mins < 60) {
      const totalMins = Math.round(hrs * 60 + mins)
      if (totalMins >= 1 && totalMins <= 1440) {
        return {
          start: mComp.index,
          end: mComp.index + mComp[0].length,
          offsetMs: totalMins * 60_000,
          label: `${formatDurationLabel(totalMins)}后`
        }
      }
    }
  }

  // "1个半小时后" / "两个半小时后"
  const halfHrRe = /(?:过\s*)?(\d+|[一二两俩三四五六七八九十]{1,2})\s*个半\s*(?:小时|钟头)\s*(?:以后|之后|后)/i
  const mHalf = halfHrRe.exec(input)
  if (mHalf) {
    const hrs = parseCnOrAsciiNumber(mHalf[1])
    if (hrs !== null && hrs > 0 && hrs <= 23) {
      const totalMins = Math.round((hrs + 0.5) * 60)
      return {
        start: mHalf.index,
        end: mHalf.index + mHalf[0].length,
        offsetMs: totalMins * 60_000,
        label: `${formatDurationLabel(totalMins)}后`
      }
    }
  }

  // "一刻钟后" / "三刻钟后"
  const quarterRe = /(?:过\s*)?(一|1|三|3)\s*刻钟?\s*(?:以后|之后|后)/
  const mQuarter = quarterRe.exec(input)
  if (mQuarter) {
    const mins = mQuarter[1] === '三' || mQuarter[1] === '3' ? 45 : 15
    return {
      start: mQuarter.index,
      end: mQuarter.index + mQuarter[0].length,
      offsetMs: mins * 60_000,
      label: `${mins}分钟后`
    }
  }

  // Simple relative minutes/hours: "5分钟以后", "半小时后", "2小时后", "15m后", "1h后"
  const relRegex =
    /(?:过\s*)?(\d+(?:\.\d+)?|[一二两俩三四五六七八九十半]{1,3})\s*(?:个)?\s*(分钟|分|小时|钟头|min|m|h)\s*(?:以后|之后|后)/i
  const relMatch = relRegex.exec(input)
  if (relMatch) {
    const qty = parseCnOrAsciiNumber(relMatch[1])
    const unit = relMatch[2].toLowerCase()
    if (qty !== null && qty > 0 && qty <= 1440) {
      const isHour = unit === '小时' || unit === '钟头' || unit === 'h'
      const totalMins = Math.round(qty * (isHour ? 60 : 1))
      if (totalMins >= 1 && totalMins <= 1440) {
        return {
          start: relMatch.index,
          end: relMatch.index + relMatch[0].length,
          offsetMs: totalMins * 60_000,
          label: `${formatDurationLabel(totalMins)}后`
        }
      }
    }
  }

  // Relative days: "3天后", "两天后"
  const dayRelRe = /(?:过\s*)?(\d{1,2}|[一二两俩三四五六七八九十]{1,2})\s*天\s*(?:以后|之后|后)/
  const mDay = dayRelRe.exec(input)
  if (mDay) {
    const days = parseCnOrAsciiNumber(mDay[1])
    if (days !== null && Number.isInteger(days) && days >= 1 && days <= 90) {
      return {
        start: mDay.index,
        end: mDay.index + mDay[0].length,
        offsetMs: days * 86_400_000,
        label: `${days}天后`,
        daysOnly: days
      }
    }
  }

  return null
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const probe = new Date(year, month - 1, day, 12, 0, 0, 0)
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day
}

/**
 * Matches a single-point calendar/clock expression (e.g. "明天早上9点半", "12月20号10点", "下午2点", "14:30").
 * Used both for standalone scheduled reminders AND as the start-time prefix for interval reminders
 * (e.g. "明天9点起每隔1小时喝水").
 */
function matchClockOrDatePoint(
  input: string,
  nowMs: number,
  allowBareClockOnly = true
): {
  start: number
  end: number
  remindAt: number
  repeatRule: ReminderRepeatRule
  matchedText: string
  rolledToTomorrow: boolean
} | null {
  const now = new Date(nowMs)

  // A. Explicit month/day or 本月/下月 calendar date + optional period + optional clock:
  //    e.g. "12月20号10点", "12月20日下午3点半", "本月25日9点", "下月1号", "12-20 14:30"
  const calRe =
    /(?:(?:(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]|(本月|这个月|下个月|下月)\s*(\d{1,2})\s*[日号]|(\d{1,2})-(\d{1,2})(?=\s+(?:\d{1,2}\s*[:：]|凌晨|早|上午|中午|下午|晚|\d{1,2}\s*[点时])))\s*)(?:(凌晨|早上|早晨|上午|早|中午|下午|午后|傍晚|晚上|晚)\s*)?(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时]\s*(半|一刻|三刻|1刻|3刻|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*分?)?)?/g
  let calMatch: RegExpExecArray | null
  while ((calMatch = calRe.exec(input)) !== null) {
    const full = calMatch[0]
    let year = now.getFullYear()
    let month = now.getMonth() + 1
    let day = 1
    if (calMatch[1] && calMatch[2]) {
      month = Number.parseInt(calMatch[1], 10)
      day = Number.parseInt(calMatch[2], 10)
    } else if (calMatch[3] && calMatch[4]) {
      day = Number.parseInt(calMatch[4], 10)
      if (calMatch[3].startsWith('下')) {
        month += 1
        if (month > 12) {
          month = 1
          year += 1
        }
      }
    } else if (calMatch[5] && calMatch[6]) {
      month = Number.parseInt(calMatch[5], 10)
      day = Number.parseInt(calMatch[6], 10)
    } else {
      continue
    }
    if (!isValidCalendarDate(year, month, day)) continue

    const period = calMatch[7] || ''
    const parsedClock = parseClockMinutes(period, calMatch[8], calMatch[9], calMatch[10], calMatch[11], calMatch[12])
    let hour = 9
    let minute = 0
    if (parsedClock) {
      hour = parsedClock.hour
      minute = parsedClock.minute
    } else if (period === '中午') hour = 12
    else if (period === '下午' || period === '午后') hour = 14
    else if (period === '傍晚') hour = 18
    else if (period === '晚上' || period === '晚') hour = 20

    let target = new Date(year, month - 1, day, hour, minute, 0, 0)
    // For explicit month+day without year, roll to next year if date already passed
    if ((calMatch[1] || calMatch[5]) && target.getTime() <= nowMs) {
      const nextYear = year + 1
      if (isValidCalendarDate(nextYear, month, day)) {
        target = new Date(nextYear, month - 1, day, hour, minute, 0, 0)
      }
    }
    return {
      start: calMatch.index,
      end: calMatch.index + full.length,
      remindAt: target.getTime(),
      repeatRule: 'none',
      matchedText: full.trim(),
      rolledToTomorrow: false
    }
  }

  // B. Repeat + Day + Period + Clock expressions
  // Examples: "每天早上9点半", "每个工作日18:00", "每周五17点", "明天下午3点", "大后天10点", "这周三15:00", "今晚8点三刻", "18:30"
  const exprRegex =
    /(?:(每天|每日|每个工作日|工作日|每(?:个)?(?:周|星期)([一二三四五六日天])?)\s*)?(?:(今天|今日|今晚|今早|明天|明日|明早|明晚|后天|大后天|(?:下|这|本)?(?:周|星期)([一二三四五六日天]))\s*)?(?:(凌晨|早上|早晨|上午|早|中午|下午|午后|傍晚|晚上|晚)\s*)?(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时]\s*(半|一刻|三刻|1刻|3刻|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*分?)?)?/g

  let match: RegExpExecArray | null
  while ((match = exprRegex.exec(input)) !== null) {
    const full = match[0]
    if (!full.trim()) {
      exprRegex.lastIndex++
      continue
    }

    const repeatToken = match[1] || ''
    const repeatDowChar = match[2] || ''
    const dayToken = match[3] || ''
    const dayDowChar = match[4] || ''
    const periodToken = match[5] || ''
    const colonHourStr = match[6]
    const colonMinStr = match[7]
    const cnHourStr = match[8]
    const cnHalfOrMin = match[9]
    const cnMinStr = match[10]

    const hasClock = Boolean(colonHourStr !== undefined || cnHourStr !== undefined)
    const hasDay = Boolean(dayToken)
    const hasRepeat = Boolean(repeatToken)

    const hasSmartDefaultSlot =
      dayToken === '明早' ||
      dayToken === '明晚' ||
      dayToken === '今晚' ||
      dayToken === '今早' ||
      dayToken === '大后天' ||
      (hasDay && Boolean(periodToken)) ||
      (hasRepeat && Boolean(periodToken))

    if (!hasClock && !hasSmartDefaultSlot) continue
    if (!allowBareClockOnly && !hasDay && !hasRepeat && !periodToken && !hasClock) continue

    let repeatRule: ReminderRepeatRule = 'none'
    if (repeatToken.includes('工作日')) repeatRule = 'weekdays'
    else if (repeatToken.startsWith('每天') || repeatToken.startsWith('每日')) repeatRule = 'daily'
    else if (repeatToken.startsWith('每')) repeatRule = 'weekly'

    let hour = 9
    let minute = 0
    if (hasClock) {
      const parsedClock = parseClockMinutes(
        periodToken || (dayToken === '今晚' || dayToken === '明晚' ? dayToken : ''),
        colonHourStr,
        colonMinStr,
        cnHourStr,
        cnHalfOrMin,
        cnMinStr
      )
      if (!parsedClock) continue
      hour = parsedClock.hour
      minute = parsedClock.minute
    } else {
      if (dayToken === '明早' || dayToken === '今早' || periodToken.includes('早') || periodToken === '上午') {
        hour = 9
      } else if (periodToken === '中午') {
        hour = 12
      } else if (periodToken === '下午' || periodToken === '午后') {
        hour = 14
      } else if (periodToken === '傍晚') {
        hour = 18
      } else if (dayToken === '大后天' && !periodToken) {
        hour = 9
      } else {
        hour = 20
      }
    }

    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0)
    let rolledToTomorrow = false

    const targetDowChar = dayDowChar || repeatDowChar
    if (dayToken === '明天' || dayToken === '明日' || dayToken === '明早' || dayToken === '明晚') {
      target.setDate(target.getDate() + 1)
    } else if (dayToken === '后天') {
      target.setDate(target.getDate() + 2)
    } else if (dayToken === '大后天') {
      target.setDate(target.getDate() + 3)
    } else if (targetDowChar) {
      const wantedDow = parseWeekdayChar(targetDowChar)
      if (wantedDow !== null) {
        const currentDow = now.getDay()
        let delta = (wantedDow - currentDow + 7) % 7
        if (dayToken.startsWith('下')) {
          delta = delta === 0 ? 7 : delta + 7
        } else if (delta === 0 && target.getTime() <= nowMs) {
          delta = 7
        }
        target.setDate(target.getDate() + delta)
      }
    } else {
      if (target.getTime() <= nowMs) {
        if (repeatRule === 'weekdays') {
          do {
            target.setDate(target.getDate() + 1)
          } while (target.getDay() === 0 || target.getDay() === 6)
        } else {
          target.setDate(target.getDate() + 1)
        }
        rolledToTomorrow = true
      } else if (repeatRule === 'weekdays') {
        while (target.getDay() === 0 || target.getDay() === 6) {
          target.setDate(target.getDate() + 1)
        }
      }
    }

    return {
      start: match.index,
      end: match.index + full.length,
      remindAt: target.getTime(),
      repeatRule,
      matchedText: full.trim(),
      rolledToTomorrow
    }
  }

  return null
}

/**
 * Parses an optional active time window like "9点到18点", "09:30-18:00", "上午9点至下午6点".
 */
function matchTimeWindow(input: string): {
  start: number
  end: number
  windowStartMin: number
  windowEndMin: number
} | null {
  const re =
    /(?:从\s*)?(?:(凌晨|早上|早晨|上午|早|中午|下午|午后|傍晚|晚上|晚)\s*)?(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时]\s*(半|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*分?)?)\s*(?:到|至|-|—|~|～)\s*(?:(凌晨|早上|早晨|上午|早|中午|下午|午后|傍晚|晚上|晚)\s*)?(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时]\s*(半|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*分?)?)/
  const m = re.exec(input)
  if (!m) return null
  const startClock = parseClockMinutes(m[1] || '', m[2], m[3], m[4], m[5], m[6])
  const endClock = parseClockMinutes(m[7] || '', m[8], m[9], m[10], m[11], m[12])
  if (!startClock || !endClock) return null
  let startMin = startClock.hour * 60 + startClock.minute
  let endMin = endClock.hour * 60 + endClock.minute
  // If user writes "9点到6点" without "下午", infer 18:00 when end <= start and end <= 11:59
  if (endMin <= startMin && !m[7] && endClock.hour >= 1 && endClock.hour <= 11) {
    endMin += 12 * 60
  }
  if (endMin <= startMin || endMin > 24 * 60) return null
  return {
    start: m.index,
    end: m.index + m[0].length,
    windowStartMin: startMin,
    windowEndMin: endMin
  }
}

/**
 * Zero-dependency offline natural-language Chinese/English reminder parser (< 0.1ms).
 * Supports single-shot, recurring, compound relative offsets, calendar dates, and smart interval compositions:
 * - "5分钟以后开始检查金蝶、易仓的代码" -> +5m, title: "检查金蝶、易仓的代码"
 * - "5分钟后每隔1小时喝水" -> delayed interval: first at +5m, then every 60m, title: "喝水"
 * - "明天9点起每隔45分钟起身活动" -> clock-anchored interval: starts tomorrow 09:00, every 45m
 * - "工作日9点到18点每隔45分钟喝水" -> weekdays 09:00–18:00 window, every 45m
 * - "1个半小时后复盘" / "1小时30分钟后开会" / "一刻钟后回电话" / "3天后下午3点评审"
 * - "12月20号10点开会" / "本月25日9点交房租" / "下周三下午3点半汇报"
 */
export function parseNaturalReminderInput(
  rawInput: string,
  nowMs = Date.now()
): ParsedNaturalReminder {
  const input = rawInput.trim()
  if (!input) {
    return {
      cleanTitle: '',
      mode: 'todo',
      remindAt: null,
      repeatRule: 'none',
      intervalMinutes: null,
      matchedText: null
    }
  }

  // 0. Recurring interval expressions (including delayed start, clock start, weekday rule & time window!)
  //    Examples:
  //    - "每隔45分钟喝水" / "每2小时起身" / "每半小时看远方" / "每小时喝水" / "每1小时喝水"
  //    - "5分钟后每隔1小时喝水" / "半小时后每30分钟提醒活动"
  //    - "明天9点起每隔1小时喝水" / "下午2点开始每隔45分钟休息"
  //    - "工作日9点到18点每隔45分钟喝水" / "工作日每隔1小时起身"
  const intervalRegex =
    /(?:每隔|每\s*隔|每)\s*(?:(\d+(?:\.\d+)?|[一二两俩三四五六七八九十半]{1,3})\s*(?:个)?\s*(分钟|分|小时|钟头|min|m|h)|(小时|钟头))(?!\s*(?:以后|之后|后))/i
  const intervalMatch = intervalRegex.exec(input)
  if (intervalMatch) {
    const qty = intervalMatch[3] ? 1 : parseCnOrAsciiNumber(intervalMatch[1] || '')
    const unit = (intervalMatch[3] || intervalMatch[2] || '').toLowerCase()
    if (qty !== null && qty > 0) {
      const isHour = unit === '小时' || unit === '钟头' || unit === 'h'
      const mins = Math.round(qty * (isHour ? 60 : 1))
      if (mins >= 1 && mins <= 1440) {
        const iStart = intervalMatch.index
        const iEnd = iStart + intervalMatch[0].length
        const consumedRanges: Array<[number, number]> = [[iStart, iEnd]]

        // Inspect text outside the interval phrase for optional weekday/daily rule, time window, or start time
        const beforeInterval = input.slice(0, iStart)
        let intervalDays: IntervalDaysRule | undefined
        let windowStartMin: number | null | undefined
        let windowEndMin: number | null | undefined
        let explicitStartAt: number | null = null
        let startLabel: string | undefined

        // 0a. Weekday / daily modifier (e.g. "工作日", "周一到周五", "每天")
        const daysRuleRe = /(每个工作日|工作日|周一[到至\-—]周五|每天|每日)/
        const daysMatch = daysRuleRe.exec(beforeInterval)
        if (daysMatch) {
          intervalDays = daysMatch[1].includes('工作') || daysMatch[1].includes('周五') ? 'weekdays' : 'daily'
          consumedRanges.push([daysMatch.index, daysMatch.index + daysMatch[0].length])
        }

        // 0b. Active time window (e.g. "9点到18点", "09:30-18:00")
        const winMatch = matchTimeWindow(beforeInterval)
        if (winMatch) {
          windowStartMin = winMatch.windowStartMin
          windowEndMin = winMatch.windowEndMin
          consumedRanges.push([winMatch.start, winMatch.end])
        }

        // 0c. Delayed relative start before interval: "5分钟后每隔1小时喝水"
        if (!winMatch) {
          const relStart = matchRelativeOffset(beforeInterval)
          if (relStart && !relStart.daysOnly) {
            explicitStartAt = nowMs + relStart.offsetMs
            startLabel = `${relStart.label}起`
            // Also consume optional connector "开始"/"起" right after relative start
            let endIdx = relStart.end
            const afterRel = beforeInterval.slice(endIdx)
            const conn = /^\s*(?:开始|起|提醒我?|之后|以后)/.exec(afterRel)
            if (conn) endIdx += conn[0].length
            consumedRanges.push([relStart.start, endIdx])
          } else {
            // 0d. Explicit clock/day start before interval: "明天9点起每隔1小时喝水", "14:00开始每30分钟..."
            const maskedBefore = beforeInterval.replace(daysRuleRe, (s) => ' '.repeat(s.length))
            const clockStart = matchClockOrDatePoint(maskedBefore, nowMs)
            if (clockStart) {
              explicitStartAt = clockStart.remindAt
              const d = new Date(clockStart.remindAt)
              const nowD = new Date(nowMs)
              const sameDay =
                d.getFullYear() === nowD.getFullYear() &&
                d.getMonth() === nowD.getMonth() &&
                d.getDate() === nowD.getDate()
              const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
              startLabel = sameDay ? `今天 ${hm} 起` : `${d.getMonth() + 1}/${d.getDate()} ${hm} 起`
              let endIdx = clockStart.end
              const afterClock = beforeInterval.slice(endIdx)
              const conn = /^\s*(?:开始|起)/.exec(afterClock)
              if (conn) endIdx += conn[0].length
              consumedRanges.push([clockStart.start, endIdx])
            }
          }
        }

        const anchorAt = explicitStartAt ?? nowMs + mins * 60_000
        let remindAt = anchorAt
        if (intervalDays !== undefined || windowStartMin !== undefined) {
          const computed = computeNextIntervalOccurrence(
            {
              intervalMinutes: mins,
              daysRule: intervalDays ?? 'daily',
              windowStartMin: windowStartMin ?? null,
              windowEndMin: windowEndMin ?? null,
              anchorAt
            },
            explicitStartAt ?? nowMs,
            { inclusive: Boolean(explicitStartAt) }
          )
          if (computed !== null) remindAt = computed
        }

        return {
          cleanTitle: cleanupRanges(input, consumedRanges),
          mode: 'interval',
          remindAt,
          anchorAt,
          repeatRule: 'none',
          intervalMinutes: mins,
          intervalDays,
          windowStartMin,
          windowEndMin,
          startLabel,
          matchedText: intervalMatch[0].trim()
        }
      }
    }
  }

  // 1. Relative offset expressions (compound & simple):
  //    "1小时30分钟后", "1个半小时后", "一刻钟后", "5分钟以后", "半小时后", "3天后下午3点"
  const relMatch = matchRelativeOffset(input)
  if (relMatch) {
    if (relMatch.daysOnly) {
      // Allow optional clock right after "3天后" (e.g. "3天后下午3点评审")
      const afterDay = input.slice(relMatch.end)
      const clockAfter = matchClockOrDatePoint(afterDay, nowMs)
      const target = new Date(nowMs)
      target.setDate(target.getDate() + relMatch.daysOnly)
      if (clockAfter && clockAfter.start <= 2) {
        const cd = new Date(clockAfter.remindAt)
        target.setHours(cd.getHours(), cd.getMinutes(), 0, 0)
        return {
          cleanTitle: cleanupRanges(input, [[relMatch.start, relMatch.end + clockAfter.end]]),
          mode: 'scheduled',
          remindAt: target.getTime(),
          repeatRule: 'none',
          intervalMinutes: null,
          matchedText: input.slice(relMatch.start, relMatch.end + clockAfter.end).trim()
        }
      }
      target.setHours(9, 0, 0, 0)
      return {
        cleanTitle: cleanupRemainder(input, relMatch.start, relMatch.end),
        mode: 'scheduled',
        remindAt: target.getTime(),
        repeatRule: 'none',
        intervalMinutes: null,
        matchedText: relMatch.label
      }
    }
    return {
      cleanTitle: cleanupRemainder(input, relMatch.start, relMatch.end),
      mode: 'scheduled',
      remindAt: nowMs + relMatch.offsetMs,
      repeatRule: 'none',
      intervalMinutes: null,
      matchedText: input.slice(relMatch.start, relMatch.end).trim()
    }
  }

  // 2. Explicit calendar date OR Repeat + Day + Period + Clock expressions
  const point = matchClockOrDatePoint(input, nowMs)
  if (point) {
    return {
      cleanTitle: cleanupRemainder(input, point.start, point.end),
      mode: 'scheduled',
      remindAt: point.remindAt,
      repeatRule: point.repeatRule,
      intervalMinutes: null,
      matchedText: point.matchedText,
      rolledToTomorrow: point.rolledToTomorrow
    }
  }

  return {
    cleanTitle: input,
    mode: 'todo',
    remindAt: null,
    repeatRule: 'none',
    intervalMinutes: null,
    matchedText: null
  }
}

/**
 * Formats a concise, human-friendly preview pill label for a parsed natural-language interval reminder.
 */
export function formatNaturalIntervalSummary(parsed: ParsedNaturalReminder): string {
  if (parsed.mode !== 'interval' || !parsed.intervalMinutes) return ''
  const parts: string[] = []
  if (parsed.startLabel) parts.push(parsed.startLabel)
  if (parsed.intervalDays === 'weekdays') parts.push('工作日')
  else if (parsed.intervalDays === 'daily') parts.push('每天')
  if (
    parsed.windowStartMin !== undefined &&
    parsed.windowStartMin !== null &&
    parsed.windowEndMin !== undefined &&
    parsed.windowEndMin !== null
  ) {
    parts.push(`${formatHm(parsed.windowStartMin)}–${formatHm(parsed.windowEndMin)}`)
  }
  parts.push(`每隔 ${formatDurationLabel(parsed.intervalMinutes)}`)
  return parts.join(' · ')
}
