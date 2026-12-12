import type { MemoryReleaseMode, RendererCacheBreakdownItem } from '@shared/types'

export interface ManagedRendererCache {
  id: string
  label: string
  getStats: () => { entries: number; approxBytes: number }
  trim: (mode: MemoryReleaseMode) => void
}

// 回收事件通过注册表清理已加载的缓存，避免提前加载编辑器和插件模块。
const managedCaches = new Map<string, ManagedRendererCache>()

export function registerMemoryCache(descriptor: ManagedRendererCache): () => void {
  managedCaches.set(descriptor.id, descriptor)
  return () => {
    if (managedCaches.get(descriptor.id) === descriptor) {
      managedCaches.delete(descriptor.id)
    }
  }
}

export function getRendererCacheBreakdown(): RendererCacheBreakdownItem[] {
  const items: RendererCacheBreakdownItem[] = []
  for (const cache of managedCaches.values()) {
    try {
      const st = cache.getStats()
      items.push({
        id: cache.id,
        label: cache.label,
        entries: Math.max(0, st.entries),
        approxBytes: Math.max(0, Math.round(st.approxBytes))
      })
    } catch {
      // ignore individual stats error
    }
  }
  items.sort((a, b) => b.approxBytes - a.approxBytes || b.entries - a.entries)
  return items
}

export function runMemoryTrimHandlers(mode: MemoryReleaseMode = 'deep'): void {
  for (const cache of managedCaches.values()) {
    try {
      cache.trim(mode)
    } catch {
      // ignore individual cache trim errors
    }
  }
}
