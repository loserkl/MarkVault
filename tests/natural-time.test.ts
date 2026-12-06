import { describe, expect, it } from 'vitest'
import { parseNaturalReminderInput } from '../src/shared/naturalTime'

// Fixed local baseline: Sunday, 2026-12-06 17:50:00
const BASE = new Date(2026, 11, 6, 17, 50, 0, 0).getTime()

describe('Natural Chinese/English Reminder Time Parser', () => {
  it('parses the exact user sentence "5分钟以后开始检查金蝶、易仓的代码" cleanly', () => {
    const res = parseNaturalReminderInput('5分钟以后开始检查金蝶、易仓的代码', BASE)
    expect(res.cleanTitle).toBe('检查金蝶、易仓的代码')
    expect(res.remindAt).toBe(BASE + 5 * 60_000)
    expect(res.repeatRule).toBe('none')
  })

  it('parses relative Chinese/English offsets like 半小时后, 2小时后, 15m后', () => {
    const a = parseNaturalReminderInput('半小时后提醒我测接口', BASE)
    expect(a.cleanTitle).toBe('测接口')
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

  it('leaves plain tasks untouched with remindAt = null', () => {
    const plain = parseNaturalReminderInput('整理金蝶字段映射清单', BASE)
    expect(plain.cleanTitle).toBe('整理金蝶字段映射清单')
    expect(plain.remindAt).toBeNull()
    expect(plain.repeatRule).toBe('none')
  })
})
