export interface UndoEntry {
  label: string
  expiresAt: number
  undo: () => Promise<void>
}

export class UndoStack {
  private entries: UndoEntry[] = []
  private running = false

  push(entry: UndoEntry): UndoEntry {
    this.entries = [...this.entries.filter((item) => item.expiresAt > Date.now()), entry].slice(-20)
    return entry
  }

  clear() {
    this.entries = []
  }

  async undo(entry?: UndoEntry): Promise<boolean> {
    if (this.running) return false
    this.entries = this.entries.filter((item) => item.expiresAt > Date.now())
    const target = entry ?? this.entries.at(-1)
    if (!target || !this.entries.includes(target)) return false
    this.running = true
    try {
      await target.undo()
      this.entries = this.entries.filter((item) => item !== target)
      return true
    } finally {
      this.running = false
    }
  }
}

export function neighborAfterDelete(
  order: string[],
  current: string,
  removed: ReadonlySet<string>
): string | undefined {
  const index = order.indexOf(current)
  if (index < 0) return order.find((id) => !removed.has(id))
  return (
    order.slice(index + 1).find((id) => !removed.has(id)) ??
    order
      .slice(0, index)
      .reverse()
      .find((id) => !removed.has(id))
  )
}
