import type { ReminderMode, ReminderRepeatRule } from './types'

export interface ParsedNaturalReminder {
  cleanTitle: string
  mode: ReminderMode
  remindAt: number | null
  repeatRule: ReminderRepeatRule
  intervalMinutes: number | null
  matchedText: string | null
  rolledToTomorrow?: boolean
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
    .replace(/^(?:准时|记得|别忘了|开始|提醒我|提醒|去|要)+/, '')
    .replace(/^[\s,，:：\-—·]+/, '')
    .trim()
}

function cleanupRemainder(input: string, start: number, end: number): string {
  const before = input.slice(0, start).replace(/[\s,，:：\-—]+$/, '')
  const after = stripConnectorTail(input.slice(end))
  const combined = before && after ? `${before} ${after}` : before || after
  return combined.trim() || input.trim()
}

/**
 * Zero-dependency offline natural-language Chinese/English reminder parser (< 0.05ms).
 * Handles inputs like:
 * - "5分钟以后开始检查金蝶、易仓的代码" -> +5m, title: "检查金蝶、易仓的代码"
 * - "半小时后提醒我测接口" -> +30m, title: "测接口"
 * - "明天早上9点半开周会" -> tomorrow 09:30, title: "开周会"
 * - "每天9点喝水" -> daily 09:00, title: "喝水"
 * - "每个工作日18点写日报" -> weekdays 18:00, title: "写日报"
 * - "检查代码 18:30" -> 18:30, title: "检查代码"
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

  const now = new Date(nowMs)

  // 0. Recurring interval expressions (matched BEFORE relative offsets to strictly separate
  //    "每隔 45 分钟喝水" from "45 分钟后开会"):
  //    e.g. "每隔45分钟喝水", "每 2 小时起身活动", "每半小时休息一下", "每15分钟看远方"
  const intervalRegex =
    /(?:每隔|每\s*隔|每)\s*(\d+(?:\.\d+)?|[一二两俩三四五六七八九十半]{1,3})\s*(?:个)?\s*(分钟|分|小时|钟头|min|m|h)(?!\s*(?:以后|之后|后))/i
  const intervalMatch = intervalRegex.exec(input)
  if (intervalMatch) {
    const qty = parseCnOrAsciiNumber(intervalMatch[1])
    const unit = intervalMatch[2].toLowerCase()
    if (qty !== null && qty > 0) {
      const isHour = unit === '小时' || unit === '钟头' || unit === 'h'
      const mins = Math.round(qty * (isHour ? 60 : 1))
      if (mins >= 1 && mins <= 1440) {
        const matchedEnd = intervalMatch.index + intervalMatch[0].length
        return {
          cleanTitle: cleanupRemainder(input, intervalMatch.index, matchedEnd),
          mode: 'interval',
          remindAt: nowMs + mins * 60_000,
          repeatRule: 'none',
          intervalMinutes: mins,
          matchedText: intervalMatch[0].trim()
        }
      }
    }
  }

  // 1. Relative offset expressions: "5分钟以后", "5分钟后", "半小时后", "2小时后", "15m后", "1h后"
  const relRegex =
    /(?:过\s*)?(\d+(?:\.\d+)?|[一二两俩三四五六七八九十半]{1,3})\s*(?:个)?\s*(分钟|分|小时|钟头|min|m|h)\s*(?:以后|之后|后)/i
  const relMatch = relRegex.exec(input)
  if (relMatch) {
    const qty = parseCnOrAsciiNumber(relMatch[1])
    const unit = relMatch[2].toLowerCase()
    if (qty !== null && qty > 0 && qty <= 1440) {
      const isHour = unit === '小时' || unit === '钟头' || unit === 'h'
      const offsetMs = Math.round(qty * (isHour ? 3_600_000 : 60_000))
      const matchedEnd = relMatch.index + relMatch[0].length
      return {
        cleanTitle: cleanupRemainder(input, relMatch.index, matchedEnd),
        mode: 'scheduled',
        remindAt: nowMs + offsetMs,
        repeatRule: 'none',
        intervalMinutes: null,
        matchedText: relMatch[0].trim()
      }
    }
  }

  // 2. Repeat + Day + Period + Clock expressions
  // Examples: "每天早上9点半", "每个工作日18:00", "每周五17点", "明天下午3点", "今晚8点半", "18:30", "下午4点15分"
  const exprRegex =
    /(?:(每天|每日|每个工作日|工作日|每(?:个)?(?:周|星期)([一二三四五六日天])?)\s*)?(?:(今天|今日|今晚|今早|明天|明日|明早|明晚|后天|下?(?:周|星期)([一二三四五六日天]))\s*)?(?:(凌晨|早上|早晨|上午|早|中午|下午|午后|傍晚|晚上|晚)\s*)?(?:(\d{1,2})\s*[:：]\s*(\d{2})|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时]\s*(半|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*分?)?)?/g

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

    // Require at least a clock OR a specific day-period combo like "明早"/"今晚"/"明晚"/"明天下午"
    const hasSmartDefaultSlot =
      dayToken === '明早' ||
      dayToken === '明晚' ||
      dayToken === '今晚' ||
      dayToken === '今早' ||
      (hasDay && Boolean(periodToken)) ||
      (hasRepeat && Boolean(periodToken))

    if (!hasClock && !hasSmartDefaultSlot) {
      continue
    }

    // Determine repeat rule
    let repeatRule: ReminderRepeatRule = 'none'
    if (repeatToken.includes('工作日')) repeatRule = 'weekdays'
    else if (repeatToken.startsWith('每天') || repeatToken.startsWith('每日')) repeatRule = 'daily'
    else if (repeatToken.startsWith('每')) repeatRule = 'weekly'

    // Determine hour & minute
    let hour = 9
    let minute = 0
    if (colonHourStr !== undefined && colonMinStr !== undefined) {
      hour = Number.parseInt(colonHourStr, 10)
      minute = Number.parseInt(colonMinStr, 10)
    } else if (cnHourStr !== undefined) {
      const parsedH = parseCnOrAsciiNumber(cnHourStr)
      if (parsedH === null) continue
      hour = Math.floor(parsedH)
      if (cnHalfOrMin === '半') {
        minute = 30
      } else if (cnMinStr) {
        const parsedM = parseCnOrAsciiNumber(cnMinStr)
        if (parsedM === null) continue
        minute = Math.floor(parsedM)
      }
    } else {
      // Smart default slot time when only period is given
      if (dayToken === '明早' || dayToken === '今早' || periodToken.includes('早') || periodToken === '上午') {
        hour = 9
      } else if (periodToken === '中午') {
        hour = 12
      } else if (periodToken === '下午' || periodToken === '午后') {
        hour = 14
      } else if (periodToken === '傍晚') {
        hour = 18
      } else {
        hour = 20
      }
    }

    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      continue
    }

    // Apply AM/PM period adjustment cleanly
    const isAfternoonOrEvening =
      dayToken === '今晚' ||
      dayToken === '明晚' ||
      periodToken === '下午' ||
      periodToken === '午后' ||
      periodToken === '傍晚' ||
      periodToken === '晚上' ||
      periodToken === '晚'

    if (isAfternoonOrEvening && hour >= 1 && hour <= 11) {
      hour += 12
    } else if (periodToken === '中午' && hour >= 1 && hour <= 5) {
      hour += 12
    } else if (periodToken === '凌晨' && hour === 12) {
      hour = 0
    }

    // Compute target date
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0)
    let rolledToTomorrow = false

    const targetDowChar = dayDowChar || repeatDowChar
    if (dayToken === '明天' || dayToken === '明日' || dayToken === '明早' || dayToken === '明晚') {
      target.setDate(target.getDate() + 1)
    } else if (dayToken === '后天') {
      target.setDate(target.getDate() + 2)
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
      // Today or repeat without explicit day: roll forward if clock already passed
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

    const matchedEnd = match.index + full.length
    return {
      cleanTitle: cleanupRemainder(input, match.index, matchedEnd),
      mode: 'scheduled',
      remindAt: target.getTime(),
      repeatRule,
      intervalMinutes: null,
      matchedText: full.trim(),
      rolledToTomorrow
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
