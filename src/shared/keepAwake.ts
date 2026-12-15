export type AwakeMode = 'prevent-display-sleep' | 'prevent-app-suspension'
export interface AwakeRequest {
  mode: AwakeMode
  duration: number | 'continuous' | string
}
export interface AwakeState {
  active: boolean
  mode: AwakeMode
  until: number | null
  stopOnBattery: boolean
}

export function deadline(duration: AwakeRequest['duration'], now = new Date()): number | null {
  if (duration === 'continuous') return null
  if (typeof duration === 'number' && Number.isInteger(duration) && duration >= 1 && duration <= 720) {
    return now.getTime() + duration * 60_000
  }
  if (typeof duration !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(duration)) {
    throw new Error('请输入 1–720 分钟或有效的截止时间')
  }
  const date = new Date(now)
  date.setHours(Number(duration.slice(0, 2)), Number(duration.slice(3)), 0, 0)
  if (date <= now) date.setDate(date.getDate() + 1)
  return date.getTime()
}

export function remainingSeconds(until: number, now = Date.now()) {
  return Math.max(0, Math.ceil((until - now) / 1000))
}
export function awakeLabel(until: number | null, now = Date.now()) {
  if (until === null) return '持续开启'
  const seconds = remainingSeconds(until, now)
  const pad = (n: number) => String(n).padStart(2, '0')
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(':')
}
