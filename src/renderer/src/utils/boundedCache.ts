/**
 * LRU cache with both entry and approximate retained-byte limits, plus tiered trim & stats.
 * 作者：Xuesong Tang
 */
export class BoundedCache<K, V> {
  private readonly entries = new Map<K, { value: V; bytes: number }>()
  private bytes = 0

  constructor(private readonly maxEntries: number, private readonly maxBytes: number) {}

  get(key: K): V | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key: K, value: V, bytes: number): void {
    this.delete(key)
    if (!Number.isFinite(bytes) || bytes < 0 || bytes > this.maxBytes) return
    this.entries.set(key, { value, bytes })
    this.bytes += bytes
    this.evictTo(this.maxEntries, this.maxBytes)
  }

  delete(key: K): void {
    const entry = this.entries.get(key)
    if (!entry) return
    this.bytes -= entry.bytes
    this.entries.delete(key)
  }

  /** Evict oldest entries down to target limits while preserving hottest working-set items. */
  trimTo(targetMaxEntries: number, targetMaxBytes = this.maxBytes): number {
    return this.evictTo(Math.max(0, targetMaxEntries), Math.max(0, targetMaxBytes))
  }

  getStats(): { entries: number; bytes: number; maxEntries: number; maxBytes: number } {
    return {
      entries: this.entries.size,
      bytes: this.bytes,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes
    }
  }

  clear(): void {
    this.entries.clear()
    this.bytes = 0
  }

  private evictTo(maxEntries: number, maxBytes: number): number {
    let evicted = 0
    while (this.entries.size > maxEntries || this.bytes > maxBytes) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.delete(oldest.value)
      evicted++
    }
    return evicted
  }
}
