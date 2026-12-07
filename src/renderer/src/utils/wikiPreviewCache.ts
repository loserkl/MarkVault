import type { NoteSummary } from '@shared/types'

const cache = new Map<string, { data: NoteSummary | null; fetchedAt: number }>()
const TTL = 15_000
const MAX_CACHE_ENTRIES = 200
let generation = 0

export function clearWikiPreviewCache() {
  cache.clear()
  generation++
}

export async function fetchWikiPreview(title: string): Promise<NoteSummary | null> {
  const key = title.trim().toLowerCase()
  if (!key) return null
  const cached = cache.get(key)
  if (cached && Date.now() - cached.fetchedAt < TTL) return cached.data
  const started = generation
  const data = await window.api.previewNoteByTitle(title)
  if (started === generation) {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value
      if (oldestKey !== undefined) cache.delete(oldestKey)
    }
    cache.set(key, { data, fetchedAt: Date.now() })
  }
  return data
}
