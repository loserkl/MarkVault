import type { AiChatMessage, AiContentPart, AiTokenUsage } from '@shared/types'

export interface AiPluginAttachedNote {
  id: string
  title: string
  content: string
}

export interface AiPluginTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  modelContent?: string
  reasoning?: string
  thinkingMs?: number
  elapsedMs?: number
  usage?: AiTokenUsage
  model?: string
  createdAt: number
  noteTitles?: string[]
  imageCount?: number
}

export interface AiPluginThread {
  id: string
  pluginId: string
  title: string
  pinned?: boolean
  updatedAt: number
  input: string
  fieldValues: Record<string, string | boolean>
  turns: AiPluginTurn[]
  model?: string
}

const MAX_THREADS_PER_PLUGIN = 24
const MAX_TURNS_PER_THREAD = 30

export function createThreadId(prefix = 'th'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

export function getPluginThreadsStorageKey(pluginId: string): string {
  return `mv:aiPluginThreads:v1:${pluginId}`
}

export function derivePluginThreadTitle(
  input: string,
  firstUserText: string,
  fallbackName: string
): string {
  for (const raw of [input, firstUserText]) {
    if (!raw) continue
    const firstLine = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .find(Boolean)
    if (firstLine) {
      return firstLine.length > 26 ? `${firstLine.slice(0, 26)}…` : firstLine
    }
  }
  const fallback = fallbackName?.trim()
  return fallback || '新对话'
}

function sortThreads<T extends { pinned?: boolean; updatedAt: number }>(threads: T[]): T[] {
  return [...threads].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1
    }
    return b.updatedAt - a.updatedAt
  })
}

function getSafeStorage(explicit?: Pick<Storage, 'getItem' | 'setItem'> | null): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (explicit !== undefined) return explicit
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage
  }
  return null
}

function isValidTurn(item: unknown): item is AiPluginTurn {
  if (!item || typeof item !== 'object') return false
  const t = item as Partial<AiPluginTurn>
  return (
    typeof t.id === 'string' &&
    (t.role === 'user' || t.role === 'assistant') &&
    typeof t.content === 'string' &&
    typeof t.createdAt === 'number'
  )
}

function isValidThread(item: unknown): item is AiPluginThread {
  if (!item || typeof item !== 'object') return false
  const th = item as Partial<AiPluginThread>
  return (
    typeof th.id === 'string' &&
    typeof th.pluginId === 'string' &&
    typeof th.title === 'string' &&
    typeof th.updatedAt === 'number' &&
    typeof th.input === 'string' &&
    Array.isArray(th.turns)
  )
}

export function loadAiPluginThreads(
  pluginId: string,
  storage?: Pick<Storage, 'getItem'> | null
): AiPluginThread[] {
  const store = storage !== undefined ? storage : getSafeStorage()
  if (!store || !pluginId) return []
  try {
    const raw = store.getItem(getPluginThreadsStorageKey(pluginId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid = parsed
      .filter(isValidThread)
      .map((th) => ({
        ...th,
        fieldValues: th.fieldValues && typeof th.fieldValues === 'object' ? th.fieldValues : {},
        turns: th.turns.filter(isValidTurn).slice(-MAX_TURNS_PER_THREAD)
      }))
    return sortThreads(valid).slice(0, MAX_THREADS_PER_PLUGIN)
  } catch {
    return []
  }
}

export function saveAiPluginThreads(
  pluginId: string,
  threads: AiPluginThread[],
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store = storage !== undefined ? storage : getSafeStorage()
  if (!store || !pluginId) return
  const normalized = sortThreads(threads)
    .slice(0, MAX_THREADS_PER_PLUGIN)
    .map((th) => ({
      ...th,
      turns: th.turns.slice(-MAX_TURNS_PER_THREAD)
    }))
  const key = getPluginThreadsStorageKey(pluginId)
  try {
    store.setItem(key, JSON.stringify(normalized))
  } catch {
    // Quota exceeded: trim to most recent half with compact turns
    try {
      const compact = normalized.slice(0, Math.max(4, Math.floor(MAX_THREADS_PER_PLUGIN / 2))).map((th) => ({
        ...th,
        turns: th.turns.slice(-10)
      }))
      store.setItem(key, JSON.stringify(compact))
    } catch {
      // Ignore storage quota failure cleanly
    }
  }
}

export function upsertAiPluginThread(
  threads: AiPluginThread[],
  next: AiPluginThread
): AiPluginThread[] {
  const existing = threads.find((t) => t.id === next.id)
  const merged: AiPluginThread = {
    ...next,
    pinned: next.pinned !== undefined ? next.pinned : existing?.pinned,
    turns: next.turns.slice(-MAX_TURNS_PER_THREAD)
  }
  const rest = threads.filter((t) => t.id !== next.id)
  return sortThreads([merged, ...rest]).slice(0, MAX_THREADS_PER_PLUGIN)
}

export function togglePinAiPluginThread(
  threads: AiPluginThread[],
  threadId: string
): AiPluginThread[] {
  const updated = threads.map((t) => (t.id === threadId ? { ...t, pinned: !t.pinned } : t))
  return sortThreads(updated)
}

export function renameAiPluginThread(
  threads: AiPluginThread[],
  threadId: string,
  title: string
): AiPluginThread[] {
  const trimmed = title.trim()
  if (!trimmed) return threads
  return threads.map((t) => (t.id === threadId ? { ...t, title: trimmed } : t))
}

export function deleteAiPluginThread(
  threads: AiPluginThread[],
  threadId: string
): AiPluginThread[] {
  return threads.filter((t) => t.id !== threadId)
}

export function filterPluginThreads<
  T extends { title: string; updatedAt: number; pinned?: boolean }
>(threads: T[], query: string, extraText?: (t: T) => string): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return threads
  return threads.filter((item) => {
    if (item.title.toLowerCase().includes(q)) return true
    if (extraText) {
      return extraText(item).toLowerCase().includes(q)
    }
    return false
  })
}

export function buildPluginApiMessages(
  systemPrompt: string,
  turns: AiPluginTurn[],
  latestImages?: Array<Extract<AiContentPart, { type: 'image' }>>
): AiChatMessage[] {
  const messages: AiChatMessage[] = [{ role: 'system', content: systemPrompt }]
  let lastUserIdx = -1
  for (let i = 0; i < turns.length; i++) {
    if (turns[i].role === 'user') lastUserIdx = i
  }

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]
    const text = turn.modelContent ?? turn.content
    if (i === lastUserIdx && latestImages && latestImages.length > 0) {
      messages.push({
        role: 'user',
        content: [{ type: 'text', text }, ...latestImages]
      })
    } else {
      messages.push({
        role: turn.role,
        content: text
      })
    }
  }
  return messages
}

export function formatPluginConversationMarkdown(
  pluginName: string,
  threadTitle: string,
  turns: AiPluginTurn[]
): string {
  const header = `# ${pluginName || 'AI 扩展'} · ${threadTitle || '对话记录'}`
  if (turns.length === 0) return header
  const sections = turns.map((turn) => {
    const roleHeading = turn.role === 'user' ? '## 提问' : '## 回复'
    const metaParts: string[] = []
    if (turn.noteTitles && turn.noteTitles.length > 0) {
      metaParts.push(`> 引用笔记：${turn.noteTitles.map((n) => `《${n}》`).join('、')}`)
    }
    if (turn.imageCount && turn.imageCount > 0) {
      metaParts.push(`> 附图：${turn.imageCount} 张`)
    }
    if (turn.role === 'assistant' && turn.model) {
      metaParts.push(`> 模型：${turn.model}`)
    }
    const meta = metaParts.length > 0 ? `${metaParts.join('\n')}\n\n` : ''
    return `${roleHeading}\n\n${meta}${turn.content.trim()}`
  })
  return `${header}\n\n${sections.join('\n\n---\n\n')}\n`
}
