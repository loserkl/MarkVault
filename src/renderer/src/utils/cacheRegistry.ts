import type { MemoryReleaseMode, RendererCacheBreakdownItem } from '@shared/types'

export interface ManagedRendererCache {
  id: string
  label: string
  getStats: () => { entries: number; approxBytes: number }
  trim: (mode: MemoryReleaseMode) => void
}

/**
 * Zero-dependency renderer cache registry so App.tsx and MemoryMonitorCard can inspect and
 * reclaim memory from lazily loaded modules (Tiptap highlight spans, Mermaid SVGs, markdown
 * hljs/KaTeX caches, Wiki previews, remote plugin registries) WITHOUT statically importing them!
 */
const trimHandlers = new Set<(mode: MemoryReleaseMode) => void>()
const managedCaches = new Map<string, ManagedRendererCache>()

export function registerMemoryTrimHandler(handler: (mode: MemoryReleaseMode) => void): () => void {
  trimHandlers.add(handler)
  return () => {
    trimHandlers.delete(handler)
  }
}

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
  for (const fn of trimHandlers) {
    try {
      fn(mode)
    } catch {
      // ignore individual cache clear errors
    }
  }
}
