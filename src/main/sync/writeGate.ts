/**
 * Async Reader-Writer Exclusive WriteGate for working.sqlite.
 *
 * - Normal IPC writes call `runWrite(fn)`: when no exclusive sync integration is waiting/active,
 *   writes execute immediately with near-zero overhead.
 * - During sync database swap (`withExclusive(fn)`), new writes queue in FIFO order while in-flight
 *   writes drain, guaranteeing zero errors and zero lost writes during atomic working.sqlite swap.
 */
export class WriteGate {
  private activeWrites = 0
  private exclusiveActive = false
  private exclusiveQueue: Array<() => void> = []
  private writeQueue: Array<() => void> = []
  private drainResolvers: Array<() => void> = []

  public isExclusive(): boolean {
    return this.exclusiveActive || this.exclusiveQueue.length > 0
  }

  public getPendingWriteCount(): number {
    return this.writeQueue.length
  }

  public async runWrite<T>(fn: () => Promise<T> | T): Promise<T> {
    if (this.exclusiveActive || this.exclusiveQueue.length > 0) {
      await new Promise<void>((resolve) => {
        this.writeQueue.push(resolve)
      })
    }
    this.activeWrites++
    try {
      return await fn()
    } finally {
      this.activeWrites--
      this.maybeNotifyDrain()
    }
  }

  public async withExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    if (this.exclusiveActive) {
      await new Promise<void>((resolve) => {
        this.exclusiveQueue.push(resolve)
      })
    } else {
      this.exclusiveActive = true
    }

    // Wait for any already-running writes to finish before swapping the database file
    if (this.activeWrites > 0) {
      await new Promise<void>((resolve) => {
        this.drainResolvers.push(resolve)
      })
    }

    try {
      return await fn()
    } finally {
      if (this.exclusiveQueue.length > 0) {
        const nextExclusive = this.exclusiveQueue.shift()!
        nextExclusive()
      } else {
        this.exclusiveActive = false
        // Resume all queued writes in FIFO order
        const pending = this.writeQueue.splice(0, this.writeQueue.length)
        for (const resume of pending) {
          resume()
        }
      }
    }
  }

  private maybeNotifyDrain(): void {
    if (this.activeWrites === 0 && this.drainResolvers.length > 0) {
      const resolvers = this.drainResolvers.splice(0, this.drainResolvers.length)
      for (const r of resolvers) r()
    }
  }
}
