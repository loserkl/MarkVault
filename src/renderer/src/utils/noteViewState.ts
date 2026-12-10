/**
 * 笔记滚动位置与编辑器视口状态 LRU 缓存类。
 * 作者：Xuesong Tang
 */
export class ViewStateCache<T> {
  private entries = new Map<string, T>()
  constructor(private readonly capacity = 50) {}
  get size(): number {
    return this.entries.size
  }
  get(key: string): T | undefined {
    const value = this.entries.get(key)
    if (value !== undefined) {
      this.entries.delete(key)
      this.entries.set(key, value)
    }
    return value
  }
  set(key: string, value: T) {
    this.entries.delete(key)
    this.entries.set(key, value)
    while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!)
  }
  trimTo(maxEntries: number) {
    const keep = Math.max(0, maxEntries)
    while (this.entries.size > keep) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.entries.delete(oldest.value)
    }
  }
  clear() {
    this.entries.clear()
  }
}
