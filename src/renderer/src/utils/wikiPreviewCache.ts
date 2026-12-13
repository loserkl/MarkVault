// 悬停预览短时缓存结果，同一标题的并发请求共享查询。
import type { Folder, WikiLinkPreview } from '@shared/types'
import { registerMemoryCache } from './cacheRegistry'

const cache = new Map<string, { data: WikiLinkPreview | null; fetchedAt: number }>()
const TTL = 15_000
const MAX_CACHE_ENTRIES = 200
let generation = 0

let cachedFolders: { data: Folder[]; fetchedAt: number } | null = null
const FOLDERS_TTL = 30_000

export function clearWikiPreviewCache() {
  cache.clear()
  cachedFolders = null
  generation++
}

registerMemoryCache({
  id: 'wiki-preview',
  label: '双链与目录预览缓存',
  getStats: () => {
    const folderBytes = cachedFolders ? cachedFolders.data.length * 160 : 0
    return {
      entries: cache.size + (cachedFolders ? 1 : 0),
      approxBytes: cache.size * 512 + folderBytes
    }
  },
  trim: (mode) => {
    if (mode === 'gentle') {
      const now = Date.now()
      for (const [k, v] of cache) {
        if (now - v.fetchedAt >= TTL) cache.delete(k)
      }
      while (cache.size > 40) {
        const oldest = cache.keys().next().value
        if (oldest === undefined) break
        cache.delete(oldest)
      }
      if (cachedFolders && now - cachedFolders.fetchedAt >= FOLDERS_TTL) {
        cachedFolders = null
      }
    } else {
      clearWikiPreviewCache()
    }
  }
})

export async function fetchCachedFolders(): Promise<Folder[]> {
  if (cachedFolders && Date.now() - cachedFolders.fetchedAt < FOLDERS_TTL) {
    return cachedFolders.data
  }
  const started = generation
  const data = await window.api.listFolders()
  if (started === generation) {
    cachedFolders = { data, fetchedAt: Date.now() }
  }
  return data
}

export async function fetchWikiPreview(title: string): Promise<WikiLinkPreview | null> {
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
