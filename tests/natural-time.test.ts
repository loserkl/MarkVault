import { describe, expect, it } from 'vitest'
import { parseNaturalReminderInput } from '../src/shared/naturalTime'
import { formatDateDisplay, parseDateInput, parseTimeInput } from '../src/shared/reminderSchedule'

// Fixed local baseline: Sunday, 2026-12-06 17:50:00
const BASE = new Date(2026, 11, 6, 17, 50, 0, 0).getTime()

describe('Natural Chinese/English Reminder Time Parser', () => {
  it('parses the exact user sentence "5分钟以后开始检查金蝶、易仓的代码" cleanly', () => {
    const res = parseNaturalReminderInput('5分钟以后开始检查金蝶、易仓的代码', BASE)
    expect(res.cleanTitle).toBe('检查金蝶、易仓的代码')
    expect(res.mode).toBe('scheduled')
    expect(res.remindAt).toBe(BASE + 5 * 60_000)
    expect(res.repeatRule).toBe('none')
    expect(res.intervalMinutes).toBeNull()
  })

  it('strictly distinguishes interval phrases ("每隔45分钟喝水") from relative offsets ("30分钟后开会")', () => {
    const interval1 = parseNaturalReminderInput('每隔45分钟起身活动', BASE)
    expect(interval1.mode).toBe('interval')
    expect(interval1.intervalMinutes).toBe(45)
    expect(interval1.cleanTitle).toBe('起身活动')
    expect(interval1.remindAt).toBe(BASE + 45 * 60_000)

    const interval2 = parseNaturalReminderInput('每 2 小时喝水', BASE)
    expect(interval2.mode).toBe('interval')
    expect(interval2.intervalMinutes).toBe(120)
    expect(interval2.cleanTitle).toBe('喝水')

    const interval3 = parseNaturalReminderInput('每半小时看远方', BASE)
    expect(interval3.mode).toBe('interval')
    expect(interval3.intervalMinutes).toBe(30)
    expect(interval3.cleanTitle).toBe('看远方')

    const relative = parseNaturalReminderInput('30分钟后开会', BASE)
    expect(relative.mode).toBe('scheduled')
    expect(relative.intervalMinutes).toBeNull()
    expect(relative.cleanTitle).toBe('开会')
    expect(relative.remindAt).toBe(BASE + 30 * 60_000)
  })

  it('parses relative Chinese/English offsets like 半小时后, 2小时后, 15m后', () => {
    const a = parseNaturalReminderInput('半小时后提醒我测接口', BASE)
    expect(a.cleanTitle).toBe('测接口')
    expect(a.mode).toBe('scheduled')
    expect(a.remindAt).toBe(BASE + 30 * 60_000)

    const b = parseNaturalReminderInput('两小时后发版上线', BASE)
    expect(b.cleanTitle).toBe('发版上线')
    expect(b.remindAt).toBe(BASE + 120 * 60_000)
  })

  it('parses day + period + clock expressions like 明天早上9点半开周会 and 今晚8点半看文档', () => {
    const a = parseNaturalReminderInput('明天早上9点半开周会', BASE)
    expect(a.cleanTitle).toBe('开周会')
    expect(a.remindAt).toBe(new Date(2026, 11, 7, 9, 30, 0, 0).getTime())

    const b = parseNaturalReminderInput('今晚8点半看文档', BASE)
    expect(b.cleanTitle).toBe('看文档')
    expect(b.remindAt).toBe(new Date(2026, 11, 6, 20, 30, 0, 0).getTime())

    const c = parseNaturalReminderInput('检查代码 18:30', BASE)
    expect(c.cleanTitle).toBe('检查代码')
    expect(c.remindAt).toBe(new Date(2026, 11, 6, 18, 30, 0, 0).getTime())
  })

  it('parses recurring rules like 每天9点喝水 and 每个工作日18点写日报', () => {
    const daily = parseNaturalReminderInput('每天9点喝水', BASE)
    expect(daily.cleanTitle).toBe('喝水')
    expect(daily.repeatRule).toBe('daily')
    // 09:00 already passed at 17:50 -> rolls to tomorrow 09:00
    expect(daily.remindAt).toBe(new Date(2026, 11, 7, 9, 0, 0, 0).getTime())

    const wd = parseNaturalReminderInput('每个工作日18点写日报', BASE)
    expect(wd.cleanTitle).toBe('写日报')
    expect(wd.repeatRule).toBe('weekdays')
    // 2026-12-06 is Sunday -> next weekday is Monday 2026-12-07 18:00
    expect(wd.remindAt).toBe(new Date(2026, 11, 7, 18, 0, 0, 0).getTime())
  })

  it('leaves plain or ambiguous tasks untouched without inventing a schedule', () => {
    for (const text of ['整理金蝶字段映射清单', '每天都要保持好心情', '每逢佳节倍思亲']) {
      const plain = parseNaturalReminderInput(text, BASE)
      expect(plain.cleanTitle).toBe(text)
      expect(plain.mode).toBe('todo')
      expect(plain.remindAt).toBeNull()
      expect(plain.repeatRule).toBe('none')
      expect(plain.intervalMinutes).toBeNull()
    }
  })

  it('parses flexible clock inputs (930, 1430, 09:30) and strictly validates leap/month-end dates', () => {
    expect(parseTimeInput('930')).toEqual({ hour: 9, minute: 30 })
    expect(parseTimeInput('0930')).toEqual({ hour: 9, minute: 30 })
    expect(parseTimeInput('1430')).toEqual({ hour: 14, minute: 30 })
    expect(parseTimeInput('9:30')).toEqual({ hour: 9, minute: 30 })
    expect(parseTimeInput('14：30')).toEqual({ hour: 14, minute: 30 })
    expect(parseTimeInput('25:00')).toBeNull()
    expect(parseTimeInput('12:75')).toBeNull()

    expect(parseDateInput('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
    expect(parseDateInput('2026-02-29')).toBeNull()
    expect(parseDateInput('2026-04-31')).toBeNull()
    expect(parseDateInput('2026-12-31')).toEqual({ year: 2026, month: 12, day: 31 })

    // Cross-year display explicitly includes year
    const nextYearTs = new Date(2027, 0, 5, 9, 0, 0, 0).getTime()
    expect(formatDateDisplay(nextYearTs, BASE)).toContain('2027')
  })
})
