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
 *
 * 作者：Xuesong Tang
 */
export class ReminderScheduler {
  private readonly db: ReminderSchedulerDb
  private readonly onDue: (items: ReminderItem[]) => void
  private readonly isWriteLocked?: () => boolean
  private readonly nowFn: () => number
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(params: {
    db: ReminderSchedulerDb
    onDue: (items: ReminderItem[]) => void
    isWriteLocked?: () => boolean
    nowFn?: () => number
  }) {
    this.db = params.db
    this.onDue = params.onDue
    this.isWriteLocked = params.isWriteLocked
    this.nowFn = params.nowFn ?? (() => Date.now())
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

    const delay = nextAt - this.nowFn()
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
    if (this.isWriteLocked?.()) {
      // Defer claiming reminders while SyncPipeline holds WriteGate.withExclusive()
      // so notified_at updates are never overwritten by a concurrent working.sqlite swap.
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null
          this.flushDue()
        }, 150)
      }
      return []
    }
    let due: ReminderItem[] = []
    try {
      due = this.db.claimDueReminders(this.nowFn())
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
