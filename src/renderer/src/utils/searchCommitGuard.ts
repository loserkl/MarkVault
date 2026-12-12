export interface PendingEnterCommit<TPayload = undefined> {
  queryKey: string
  seq: number
  payload: TPayload
}

/**
 * Sequence-matched Enter guard for debounced / async search inputs.
 * Prevents pressing Enter mid-debounce or mid-IPC from opening stale pre-query rows:
 * an armed Enter fires ONLY when results matching that exact `queryKey` settle,
 * and is cancelled immediately by subsequent typing, filter changes, Escape, or close.
 */
export class SearchEnterGuard<TPayload = undefined> {
  private pending: PendingEnterCommit<TPayload> | null = null
  private nextSeq = 0

  public arm(queryKey: string, payload: TPayload): number {
    const seq = ++this.nextSeq
    this.pending = { queryKey, seq, payload }
    return seq
  }

  public cancel(): void {
    this.pending = null
  }

  public isArmedFor(queryKey: string): boolean {
    return this.pending !== null && this.pending.queryKey === queryKey
  }

  public consumeIfSettled(settledQueryKey: string): PendingEnterCommit<TPayload> | null {
    if (!this.pending || this.pending.queryKey !== settledQueryKey) {
      return null
    }
    const match = this.pending
    this.pending = null
    return match
  }
}
