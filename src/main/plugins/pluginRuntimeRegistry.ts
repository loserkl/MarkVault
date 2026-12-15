export interface PluginRuntimeStats {
  active: boolean
  windowCount: number
  approxBytes: number
}

export interface PluginRuntimeHooks {
  onEnable?: () => void | Promise<void>
  onDisable: () => void | Promise<void>
  onUninstall?: () => void | Promise<void>
  onBeforeQuit?: () => void | Promise<void>
  isActive?: () => boolean
  trimMemory?: (mode: 'gentle' | 'deep') => number
  getMemoryStats?: () => PluginRuntimeStats
}

interface Runtime {
  hooks: PluginRuntimeHooks
  state: 'registered' | 'enabled' | 'disabled' | 'uninstalled'
  stopping?: Promise<void>
}

/** The registry never instantiates services or opens their data stores. */
export class PluginRuntimeRegistry {
  private readonly entries = new Map<string, Runtime>()
  private readonly ids: Set<string>

  constructor(knownIds: readonly string[] = [], private countStandalone?: (id: string) => number) {
    this.ids = new Set(knownIds)
  }

  hasRuntime(pluginId: string): boolean {
    return this.entries.has(pluginId)
  }

  register(pluginId: string, hooks: PluginRuntimeHooks): void {
    this.ids.add(pluginId)
    this.entries.set(pluginId, { hooks, state: 'registered' })
  }

  async notifyEnabled(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId)
    if (!entry || entry.state === 'enabled') return
    entry.state = 'enabled'
    if (entry.stopping) await entry.stopping
    if (this.entries.get(pluginId) !== entry || entry.state !== 'enabled') return
    try {
      await entry.hooks.onEnable?.()
    } catch (error) {
      entry.state = 'registered'
      throw error
    }
  }

  async notifyDisabled(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId)
    if (!entry || entry.state === 'disabled' || entry.state === 'uninstalled') return entry?.stopping
    entry.state = 'disabled'
    // Run the synchronous portion immediately (before the next IPC dispatch).
    const pending = entry.hooks.onDisable()
    if (pending) {
      entry.stopping = pending
      try {
        await pending
      } finally {
        if (entry.stopping === pending) entry.stopping = undefined
      }
    }
  }

  async notifyUninstalled(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId)
    if (!entry || entry.state === 'uninstalled') return
    const disabled = this.notifyDisabled(pluginId)
    entry.state = 'uninstalled'
    try {
      await disabled
    } finally {
      if (this.entries.get(pluginId) === entry && entry.state === 'uninstalled') {
        await entry.hooks.onUninstall?.()
      }
    }
  }

  async shutdownAll(): Promise<void> {
    // Invoke *all* hooks before yielding. Electron may exit on the next tick.
    await Promise.all([...this.entries].map(async ([id, entry]) => {
      if (entry.state === 'disabled' || entry.state === 'uninstalled') return entry.stopping
      if (!entry.hooks.onBeforeQuit) return this.notifyDisabled(id)
      entry.state = 'disabled'
      await entry.hooks.onBeforeQuit()
    }))
  }

  trimAll(mode: 'gentle' | 'deep'): number {
    let released = 0
    for (const { hooks, state } of this.entries.values()) {
      if (state === 'disabled' || state === 'uninstalled') continue
      const bytes = hooks.trimMemory?.(mode) ?? 0
      if (Number.isFinite(bytes) && bytes > 0) released += bytes
    }
    return released
  }

  getSnapshot(): Record<string, PluginRuntimeStats> {
    return Object.fromEntries([...this.ids].map((id) => {
      const entry = this.entries.get(id)
      const stats = entry?.hooks.getMemoryStats?.() ?? {
        active: entry?.hooks.isActive?.() ?? false, windowCount: 0, approxBytes: 0
      }
      const windows = this.countStandalone?.(id) ?? 0
      return [id, { ...stats, active: stats.active || windows > 0, windowCount: stats.windowCount + windows }]
    }))
  }
}
