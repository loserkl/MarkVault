export class ViewStateCache<T> {
  private entries = new Map<string, T>()
  constructor(private readonly capacity = 50) {}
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
  clear() {
    this.entries.clear()
  }
}
