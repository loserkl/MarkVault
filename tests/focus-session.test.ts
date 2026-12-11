// 休息阶段与未启用记录的计时不会产生专注记录。
import { describe, expect, it } from 'vitest'
import { focusSessionOutcome } from '../src/shared/focusSession'

describe('focus session kind', () => {
  it('logs a five-minute focus session', () => {
    expect(focusSessionOutcome('focus', 5, '', true).memo).toBe('完成 5 分钟专注')
  })
  it('never logs a five-minute break as work', () => {
    const outcome = focusSessionOutcome('break', 5, '', true)
    expect(outcome.memo).toBeNull()
    expect(outcome.message).toContain('休息结束')
  })
  it('logs a normal focus session only when logging is enabled', () => {
    expect(focusSessionOutcome('focus', 25, '整理笔记', true).memo).toBe('完成 25 分钟专注：整理笔记')
    expect(focusSessionOutcome('focus', 25, '', false).memo).toBeNull()
  })
})
