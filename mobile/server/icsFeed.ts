import type { ReminderItem } from '@shared/types'

function escapeIcsText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

function formatIcsUtcDate(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  )
}

function rruleForReminder(item: ReminderItem): string | null {
  if (item.mode === 'interval') return null
  if (item.repeatRule === 'daily') return 'RRULE:FREQ=DAILY'
  if (item.repeatRule === 'weekdays') return 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'
  if (item.repeatRule === 'weekly') return 'RRULE:FREQ=WEEKLY'
  return null
}

/**
 * Generates an RFC 5545 iCalendar feed so iPhone users can optionally subscribe
 * inside the native iOS Calendar app for OS-level reminder alerts.
 */
export function buildRemindersIcsFeed(reminders: ReminderItem[]): string {
  const nowStamp = formatIcsUtcDate(Date.now())
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MarkVault//Mobile Companion//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:MarkVault 提醒',
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M'
  ]

  for (const item of reminders) {
    if (item.isDone || item.isPaused || !item.remindAt) continue
    const startTs = item.snoozeUntil && item.snoozeUntil > item.remindAt ? item.snoozeUntil : item.remindAt
    const endTs = startTs + 15 * 60 * 1000
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:markvault-reminder-${item.id}@markvault.local`)
    lines.push(`DTSTAMP:${nowStamp}`)
    lines.push(`DTSTART:${formatIcsUtcDate(startTs)}`)
    lines.push(`DTEND:${formatIcsUtcDate(endTs)}`)
    lines.push(`SUMMARY:${escapeIcsText(item.title)}`)
    if (item.detail?.trim()) {
      lines.push(`DESCRIPTION:${escapeIcsText(item.detail.trim())}`)
    }
    const rrule = rruleForReminder(item)
    if (rrule) lines.push(rrule)
    lines.push('BEGIN:VALARM')
    lines.push('ACTION:DISPLAY')
    lines.push(`DESCRIPTION:${escapeIcsText(item.title)}`)
    lines.push('TRIGGER:PT0M')
    lines.push('END:VALARM')
    lines.push('END:VEVENT')
  }

  lines.push('END:VCALENDAR')
  return `${lines.join('\r\n')}\r\n`
}
