import { describe, expect, it } from 'vitest'
import { calendarProgress, dayNumber, dayString, gridCell, gridPeriod, lifeProgress } from '../src/shared/lifeProgress'

describe('calendar and life progress', () => {
  it('handles a leap birthday, zero age and lifespan boundaries', () => {
    const birth = '2000-02-29'
    expect(lifeProgress(birth, 80, birth)).toMatchObject({ age: 0, months: 0, days: 0, fraction: 0 })
    expect(lifeProgress(birth, 80, '2001-02-28')).toMatchObject({ age: 1, months: 12, days: 365 })
    expect(lifeProgress(birth, 80, '2004-02-28').age).toBe(3)
    expect(lifeProgress(birth, 80, '2004-02-29').age).toBe(4)
    expect(lifeProgress(birth, 80, '2081-02-28')).toMatchObject({ age: 81, fraction: 1, remainingDays: 0 })
  })
  it('tracks local calendar days, week starts and working hours', () => {
    const work = (hour: number) => calendarProgress(new Date(2024, 1, 29, hour), true, ['09:00', '18:00'])
    expect(work(8).daily).toBe(0)
    expect(work(12).daily).toBeCloseTo(1 / 3)
    expect(work(19).daily).toBe(1)
    expect(work(12).monthly).toBeCloseTo(28.5 / 29)
    expect(work(12).yearly).toBeCloseTo(59.5 / 366)
    expect(calendarProgress(new Date(2026, 0, 4), true).weekly).toBe(6 / 7)
    expect(calendarProgress(new Date(2026, 0, 4), false).weekly).toBe(0)
  })
  it('maps the first and final day of every cell back to the same grid index', () => {
    const birth = '2000-02-29'
    for (const columns of [12, 52] as const) {
      let next = birth
      for (let i = 0; i < columns * 5; i++) {
        const { from, to } = gridPeriod(birth, Math.floor(i / columns), i % columns, columns)
        expect(from).toBe(next)
        expect(gridCell(birth, from, columns)).toBe(i)
        expect(gridCell(birth, to, columns)).toBe(i)
        next = dayString(dayNumber(to) + 1)
      }
    }
  })
})
