// Calendar math uses local civil dates projected onto UTC day numbers. DST does not
// turn the day before an anniversary into a fractional day.
const MS_DAY = 86400000
export function civilDate(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n, index) => String(n).padStart(index === 0 ? 4 : 2, '0')).join('-')
}
export function dayNumber(date: string): number {
  const day = Date.parse(date + 'T00:00:00Z')
  if (!Number.isFinite(day) || dayString(day / MS_DAY) !== date) throw new Error('日期无效')
  return day / MS_DAY
}
export function dayString(day: number): string {
  return new Date(day * MS_DAY).toISOString().slice(0, 10)
}
export function shiftMonths(date: string, count: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const end = new Date(Date.UTC(year, month + count, 0)).getUTCDate()
  return dayString(Date.UTC(year, month + count - 1, Math.min(end, day)) / MS_DAY)
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))
export function calendarProgress(now: Date, monday: boolean, work?: [string, string]) {
  const year = now.getFullYear()
  const month = now.getMonth()
  const elapsed = (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86400
  const day = (m: number) => Date.UTC(year, m, 1) / MS_DAY
  const today = dayNumber(civilDate(now)) + elapsed
  const fraction = (from: number, to: number) => clamp((today - day(from)) / (day(to) - day(from)))
  let daily = elapsed
  if (work) {
    const [from, to] = work.map((value) => {
      const [h, m] = value.split(':').map(Number)
      return h * 60 + m
    })
    if (to <= from || !Number.isFinite(to - from)) throw new Error('请填写有效的工作时段')
    daily = clamp((elapsed * 1440 - from) / (to - from))
  }
  return {
    daily, weekly: ((now.getDay() + (monday ? 6 : 0)) % 7 + elapsed) / 7,
    monthly: fraction(month, month + 1), yearly: fraction(0, 12)
  }
}

export function lifeProgress(birth: string, lifespan: number, today: string) {
  const start = dayNumber(birth)
  const end = dayNumber(shiftMonths(birth, lifespan * 12))
  const current = dayNumber(today)
  const days = Math.max(0, current - start)
  const remainingDays = Math.max(0, end - current)
  const [year, month] = today.split('-').map(Number)
  const [bYear, bMonth] = birth.split('-').map(Number)
  let months = (year - bYear) * 12 + month - bMonth
  if (shiftMonths(birth, months) > today) months--
  months = Math.max(0, months)
  return {
    fraction: clamp(days / (end - start)), age: Math.floor(months / 12), months, days,
    weeks: Math.floor(days / 7), remainingDays, remainingWeeks: Math.ceil(remainingDays / 7)
  }
}

export type GridColumns = 12 | 52
export interface Milestone { id: string; title: string; date: string }

export function gridPeriod(birth: string, age: number, col: number, columns: GridColumns) {
  const start = dayNumber(shiftMonths(birth, age * 12))
  const end = dayNumber(shiftMonths(birth, (age + 1) * 12))
  // A year has 52 weeks plus one or two days. Keep every birthday at column zero.
  const boundary = (i: number) => columns === 12
    ? dayNumber(shiftMonths(birth, age * 12 + i))
    : start + Math.floor((end - start) * i / columns)
  return { from: dayString(boundary(col)), to: dayString(boundary(col + 1) - 1) }
}

export function gridCell(birth: string, date: string, columns: GridColumns) {
  if (date < birth) return -1
  const { age, months } = lifeProgress(birth, 120, date)
  if (columns === 12) return months
  const start = dayNumber(shiftMonths(birth, age * 12))
  const end = dayNumber(shiftMonths(birth, (age + 1) * 12))
  const col = Math.ceil((dayNumber(date) - start + 1) * columns / (end - start)) - 1
  return age * columns + col
}
