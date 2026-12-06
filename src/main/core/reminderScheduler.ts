import type { ReminderItem } from '../../shared/types'

export interface ReminderSchedulerDb {
  getNextDueReminderAt(): number | null
  claimDueReminders(nowMs: number): ReminderItem[]
}

const MAX_TIMEOUT_MS = 2_147_483_647 // Max signed 32-bit Node timer (~24.8 days)

/**
 * Zero-polling, single-timer Reminder Scheduler:
 * - Never runs a background setInterval loop when idle.
 * - Uses ONE B-tree indexed MIN(remind_at) query and arms a single setTimeout to the exact due ms.
 * - Re-arms automatically on reminder mutations, Git sync reload, and OS wake from sleep.
 */
export class ReminderScheduler {
  private readonly db: ReminderSchedulerDb
  private readonly onDue: (items: ReminderItem[]) => void
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(params: {
    db: ReminderSchedulerDb
    onDue: (items: ReminderItem[]) => void
  }) {
    this.db = params.db
    this.onDue = params.onDue
  }

  public start(): void {
    this.stopped = false
    this.rearm()
  }

  public stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  public notifySystemResume(): void {
    if (this.stopped) return
    this.rearm()
  }

  public rearm(): void {
    if (this.stopped) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }

    let nextAt: number | null = null
    try {
      nextAt = this.db.getNextDueReminderAt()
    } catch {
      return
    }
    if (nextAt === null) return

    const delay = nextAt - Date.now()
    if (delay <= 0) {
      // Fire synchronously on next microtask/turn so startup stays non-blocking
      this.timer = setTimeout(() => {
        this.timer = null
        this.flushDue()
      }, 10)
      return
    }

    const clamped = Math.min(delay, MAX_TIMEOUT_MS)
    this.timer = setTimeout(() => {
      this.timer = null
      this.flushDue()
    }, clamped)
  }

  public flushDue(): ReminderItem[] {
    if (this.stopped) return []
    let due: ReminderItem[] = []
    try {
      due = this.db.claimDueReminders(Date.now())
    } catch {
      return []
    }
    if (due.length > 0) {
      try {
        this.onDue(due)
      } catch (err) {
        console.error('[MarkVault ReminderScheduler onDue error]', err)
      }
    }
    this.rearm()
    return due
  }
}
