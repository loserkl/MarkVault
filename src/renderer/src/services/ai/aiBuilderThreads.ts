import type { AiGeneratedExtensionDraft } from '@shared/ai/aiPluginRuntime'

export type BuilderGoalMode = 'offline' | 'ai'

export interface BuilderTurn {
  id: string
  role: 'user' | 'assistant'
  text: string
  rawContent: string
  reasoning?: string
  thinkingMs?: number
  elapsedMs?: number
  imageCount?: number
  parsedDraft?: AiGeneratedExtensionDraft
  parseError?: string
  truncated?: boolean
}

export interface BuilderThread {
  id: string
  title: string
  customTitle?: boolean
  mode: BuilderGoalMode
  pinned?: boolean
  updatedAt: number
  turns: BuilderTurn[]
  draft: AiGeneratedExtensionDraft | null
}

export const BUILDER_THREADS_KEY = 'mv:ai-builder-threads:v1'
export const LAST_BUILDER_THREAD_KEY = 'mv:ai-builder-last-thread:v1'
export const MAX_BUILDER_THREADS = 20
export const MAX_STORED_RAW_CONTENT_CHARS = 8000

type KeyValueStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function resolveStorage(storage?: KeyValueStorageLike): KeyValueStorageLike | null {
  if (storage) return storage
  if (typeof localStorage !== 'undefined') return localStorage
  return null
}

/** Read the last active AI Extension Builder thread ID from storage. */
export function readLastBuilderThreadId(storage?: KeyValueStorageLike): string | null {
  try {
    const store = resolveStorage(storage)
    return store?.getItem(LAST_BUILDER_THREAD_KEY) || null
  } catch {
    return null
  }
}

/** Persist or clear the last active AI Extension Builder thread ID. */
export function writeLastBuilderThreadId(
  threadId: string | null,
  storage?: KeyValueStorageLike
): void {
  try {
    const store = resolveStorage(storage)
    if (!store) return
    if (threadId) {
      store.setItem(LAST_BUILDER_THREAD_KEY, threadId)
    } else {
      store.removeItem(LAST_BUILDER_THREAD_KEY)
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Strip duplicate HTML payloads from historical turns (preserving full `thread.draft`)
 * and truncate oversized raw outputs on older assistant turns to avoid quota overflow.
 */
export function compactBuilderThreadForStorage(thread: BuilderThread): BuilderThread {
  const recentAssistantIds = new Set(
    thread.turns
      .filter((t) => t.role === 'assistant')
      .slice(-2)
      .map((t) => t.id)
  )
  return {
    ...thread,
    turns: thread.turns.map((turn) => {
      const compactDraft = turn.parsedDraft
        ? { ...turn.parsedDraft, htmlSource: undefined }
        : undefined
      const keepFullRaw = turn.role !== 'assistant' || recentAssistantIds.has(turn.id)
      const compactRaw =
        keepFullRaw || turn.rawContent.length <= MAX_STORED_RAW_CONTENT_CHARS
          ? turn.rawContent
          : `${turn.rawContent.slice(0, MAX_STORED_RAW_CONTENT_CHARS)}\n…(已压缩早期输出)`
      return {
        ...turn,
        rawContent: compactRaw,
        ...(compactDraft ? { parsedDraft: compactDraft } : {})
      }
    })
  }
}

/** Sort builder threads with pinned threads first, then most recently updated. */
export function sortBuilderThreads(list: BuilderThread[]): BuilderThread[] {
  return [...list].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1
    }
    return b.updatedAt - a.updatedAt
  })
}

/** Load saved AI Extension Builder threads from storage cleanly. */
export function loadBuilderThreads(storage?: KeyValueStorageLike): BuilderThread[] {
  try {
    const store = resolveStorage(storage)
    const raw = store?.getItem(BUILDER_THREADS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid = parsed.filter(
      (t): t is BuilderThread => Boolean(t && typeof t.id === 'string' && Array.isArray(t.turns))
    )
    return sortBuilderThreads(valid).slice(0, MAX_BUILDER_THREADS)
  } catch {
    return []
  }
}

/**
 * Save AI Extension Builder threads to storage after compaction, dropping oldest
 * non-pinned threads progressively if storage quota is exceeded.
 */
export function saveBuilderThreads(
  list: BuilderThread[],
  storage?: KeyValueStorageLike
): void {
  const store = resolveStorage(storage)
  if (!store) return
  const compacted = sortBuilderThreads(list)
    .slice(0, MAX_BUILDER_THREADS)
    .map(compactBuilderThreadForStorage)
  const dropOrderIndices = [
    ...compacted
      .map((t, i) => ({ t, i }))
      .filter((x) => !x.t.pinned)
      .reverse()
      .map((x) => x.i),
    ...compacted
      .map((t, i) => ({ t, i }))
      .filter((x) => x.t.pinned)
      .reverse()
      .map((x) => x.i)
  ]
  for (let dropCount = 0; dropCount <= dropOrderIndices.length; dropCount++) {
    const dropSet = new Set(dropOrderIndices.slice(0, dropCount))
    const candidate = compacted.filter((_, idx) => !dropSet.has(idx))
    try {
      store.setItem(BUILDER_THREADS_KEY, JSON.stringify(candidate))
      return
    } catch {
      // Retry by dropping oldest non-pinned threads until within quota
    }
  }
}

