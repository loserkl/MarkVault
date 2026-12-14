import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type {
  AiConversationRecord,
  AiConversationSummary,
  AiStoredMessage
} from '../../shared/types'
import { deriveConversationTitle } from '../../shared/aiTextDiff'

const AI_HISTORY_FILE = 'ai-conversations.json'
const MAX_CONVERSATIONS = 80
const MAX_MESSAGES_PER_CONVERSATION = 60
const MAX_EXCERPT_CHARS = 8000

function getHistoryFilePath(storeDir: string): string {
  return path.join(storeDir, AI_HISTORY_FILE)
}

function sanitizeStoredMessage(raw: unknown): AiStoredMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id.trim()) return null
  if (rec.role !== 'user' && rec.role !== 'assistant') return null
  if (typeof rec.content !== 'string') return null

  const msg: AiStoredMessage = {
    id: rec.id,
    role: rec.role,
    content: rec.content,
    createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now()
  }
  if (typeof rec.reasoning === 'string' && rec.reasoning) msg.reasoning = rec.reasoning
  if (typeof rec.error === 'boolean') msg.error = rec.error
  if (typeof rec.promptLabel === 'string') msg.promptLabel = rec.promptLabel
  if (typeof rec.rawPrompt === 'string') msg.rawPrompt = rec.rawPrompt
  if (typeof rec.taskKind === 'string') msg.taskKind = rec.taskKind
  if (typeof rec.model === 'string') msg.model = rec.model
  if (typeof rec.elapsedMs === 'number' && Number.isFinite(rec.elapsedMs)) msg.elapsedMs = rec.elapsedMs
  if (rec.usage && typeof rec.usage === 'object') {
    const u = rec.usage as Record<string, unknown>
    msg.usage = {
      promptTokens: typeof u.promptTokens === 'number' ? u.promptTokens : undefined,
      completionTokens: typeof u.completionTokens === 'number' ? u.completionTokens : undefined,
      totalTokens: typeof u.totalTokens === 'number' ? u.totalTokens : undefined
    }
  }
  if (typeof rec.selectionText === 'string') msg.selectionText = rec.selectionText.slice(0, MAX_EXCERPT_CHARS)
  if (rec.usedMaterial && typeof rec.usedMaterial === 'object') {
    const m = rec.usedMaterial as Record<string, unknown>
    if (typeof m.sourceLabel === 'string' && typeof m.scopeLabel === 'string') {
      msg.usedMaterial = {
        sourceLabel: m.sourceLabel,
        scopeLabel: m.scopeLabel,
        charCount: typeof m.charCount === 'number' ? m.charCount : 0,
        endpointLabel: typeof m.endpointLabel === 'string' ? m.endpointLabel : '',
        excerpt: typeof m.excerpt === 'string' ? m.excerpt.slice(0, MAX_EXCERPT_CHARS) : '',
        historyCount: typeof m.historyCount === 'number' ? m.historyCount : 0,
        truncatedNote: typeof m.truncatedNote === 'string' ? m.truncatedNote : undefined
      }
    }
  }
  if (typeof rec.applied === 'boolean') msg.applied = rec.applied
  if (typeof rec.sourceNoteId === 'string' || rec.sourceNoteId === null) {
    msg.sourceNoteId = rec.sourceNoteId
  }
  return msg
}

function sanitizeConversation(raw: unknown): AiConversationRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id.trim()) return null
  if (!Array.isArray(rec.messages)) return null

  const messages = rec.messages
    .map(sanitizeStoredMessage)
    .filter((m): m is AiStoredMessage => m !== null)
    .slice(-MAX_MESSAGES_PER_CONVERSATION)

  const firstUser = messages.find((m) => m.role === 'user')
  const title =
    typeof rec.title === 'string' && rec.title.trim()
      ? rec.title.trim().slice(0, 80)
      : deriveConversationTitle(firstUser?.content ?? '', '新对话')

  const now = Date.now()
  return {
    id: rec.id.trim(),
    title,
    noteId: typeof rec.noteId === 'string' && rec.noteId.trim() ? rec.noteId.trim() : null,
    noteTitle: typeof rec.noteTitle === 'string' && rec.noteTitle.trim() ? rec.noteTitle.trim() : null,
    pinned: Boolean(rec.pinned),
    model: typeof rec.model === 'string' && rec.model.trim() ? rec.model.trim() : undefined,
    profileId: typeof rec.profileId === 'string' && rec.profileId.trim() ? rec.profileId.trim() : undefined,
    createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : now,
    updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : now,
    messages
  }
}

export function toAiConversationSummary(conv: AiConversationRecord): AiConversationSummary {
  const lastContent = [...conv.messages]
    .reverse()
    .find((m) => m.content.trim().length > 0)?.content ?? ''
  const preview = lastContent.replace(/\s+/g, ' ').trim().slice(0, 90)
  return {
    id: conv.id,
    title: conv.title,
    noteId: conv.noteId,
    noteTitle: conv.noteTitle,
    pinned: conv.pinned,
    model: conv.model,
    messageCount: conv.messages.length,
    preview,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt
  }
}

interface HistoryCacheEntry {
  mtimeMs: number
  size: number
  approxBytes: number
  records: AiConversationRecord[]
}

const HISTORY_CACHE = new Map<string, HistoryCacheEntry>()
export const DEFAULT_MAX_CACHED_AI_STORES = 6
export const DEFAULT_MAX_AI_HISTORY_CACHE_BYTES = 16 * 1024 * 1024 // 16 MiB serialized UTF-8 estimate

let maxCachedStores = DEFAULT_MAX_CACHED_AI_STORES
let maxCacheApproxBytes = DEFAULT_MAX_AI_HISTORY_CACHE_BYTES
let cachedApproxBytes = 0

function deleteCacheEntry(filePath: string): boolean {
  const prev = HISTORY_CACHE.get(filePath)
  if (!prev) return false
  HISTORY_CACHE.delete(filePath)
  cachedApproxBytes = Math.max(0, cachedApproxBytes - prev.approxBytes)
  return true
}

function touchCacheEntry(filePath: string, entry: HistoryCacheEntry): void {
  HISTORY_CACHE.delete(filePath)
  HISTORY_CACHE.set(filePath, entry)
}

function evictCacheToLimits(): void {
  while (HISTORY_CACHE.size > maxCachedStores || cachedApproxBytes > maxCacheApproxBytes) {
    const oldest = HISTORY_CACHE.keys().next().value
    if (oldest === undefined) break
    deleteCacheEntry(oldest)
  }
}

function putCacheEntry(
  filePath: string,
  mtimeMs: number,
  size: number,
  records: AiConversationRecord[],
  approxBytes = size
): void {
  // Always deduct any prior footprint for the same path before re-inserting at LRU tail.
  deleteCacheEntry(filePath)
  const safeBytes = Number.isFinite(approxBytes) && approxBytes > 0 ? Math.floor(approxBytes) : 0
  // Stores larger than the total cache budget still read/write normally on disk; only caching is skipped.
  if (maxCachedStores <= 0 || safeBytes > maxCacheApproxBytes) {
    return
  }
  HISTORY_CACHE.set(filePath, { mtimeMs, size, approxBytes: safeBytes, records })
  cachedApproxBytes += safeBytes
  evictCacheToLimits()
}

export function getAiHistoryCacheStats(): {
  entries: number
  approxBytes: number
  maxEntries: number
  maxApproxBytes: number
} {
  return {
    entries: HISTORY_CACHE.size,
    approxBytes: cachedApproxBytes,
    maxEntries: maxCachedStores,
    maxApproxBytes: maxCacheApproxBytes
  }
}

export function clearAiHistoryCache(): number {
  const freedBytes = cachedApproxBytes
  HISTORY_CACHE.clear()
  cachedApproxBytes = 0
  return freedBytes
}

export function configureAiHistoryCacheLimits(limits?: {
  maxStores?: number
  maxApproxBytes?: number
}): void {
  maxCachedStores =
    limits?.maxStores !== undefined && Number.isFinite(limits.maxStores)
      ? Math.max(0, Math.floor(limits.maxStores))
      : DEFAULT_MAX_CACHED_AI_STORES
  maxCacheApproxBytes =
    limits?.maxApproxBytes !== undefined && Number.isFinite(limits.maxApproxBytes)
      ? Math.max(0, Math.floor(limits.maxApproxBytes))
      : DEFAULT_MAX_AI_HISTORY_CACHE_BYTES
  evictCacheToLimits()
}

function isEnoentError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as NodeJS.ErrnoException).code === 'ENOENT')
}

function getCachedOrReadConversations(storeDir: string, throwOnReadError = false): AiConversationRecord[] {
  const filePath = getHistoryFilePath(storeDir)
  let stat: fs.Stats
  try {
    stat = fs.statSync(filePath)
  } catch (err) {
    deleteCacheEntry(filePath)
    if (!isEnoentError(err) && throwOnReadError) {
      throw err
    }
    return []
  }
  const cached = HISTORY_CACHE.get(filePath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    touchCacheEntry(filePath, cached)
    return cached.records
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      !Array.isArray((parsed as { conversations?: unknown }).conversations)
    ) {
      throw new SyntaxError('Invalid AI conversation history format')
    }
    const records = (parsed as { conversations: unknown[] }).conversations
      .map(sanitizeConversation)
      .filter((c): c is AiConversationRecord => c !== null)
    putCacheEntry(filePath, stat.mtimeMs, stat.size, records, stat.size)
    return records
  } catch (err) {
    deleteCacheEntry(filePath)
    if (throwOnReadError) {
      throw err
    }
    return []
  }
}

function readAllConversations(storeDir: string, throwOnReadError = false): AiConversationRecord[] {
  return getCachedOrReadConversations(storeDir, throwOnReadError)
}

function sortConversations(list: AiConversationRecord[]): AiConversationRecord[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.updatedAt - a.updatedAt
  })
}

function writeAllConversationsAtomic(storeDir: string, conversations: AiConversationRecord[]): void {
  fs.mkdirSync(storeDir, { recursive: true })
  const targetPath = getHistoryFilePath(storeDir)
  const bounded = sortConversations(conversations).slice(0, MAX_CONVERSATIONS)
  if (bounded.length === 0) {
    try {
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath)
    } catch {
      // ignore cleanup error
    }
    deleteCacheEntry(targetPath)
    return
  }

  const serialized = JSON.stringify({ version: 1, conversations: bounded })
  const serializedBytes = Buffer.byteLength(serialized, 'utf8')
  const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8')
    fs.renameSync(tmpPath, targetPath)
    try {
      const st = fs.statSync(targetPath)
      putCacheEntry(targetPath, st.mtimeMs, st.size, bounded, serializedBytes)
    } catch {
      deleteCacheEntry(targetPath)
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      // ignore temp cleanup error
    }
  }
}

export function listAiConversations(
  storeDir: string,
  options?: { noteId?: string | null; query?: string }
): AiConversationSummary[] {
  const all = sortConversations(readAllConversations(storeDir))
  const noteId = options?.noteId?.trim() || null
  const q = options?.query?.trim().toLowerCase() || ''

  return all
    .filter((c) => {
      if (noteId && c.noteId !== noteId) return false
      if (!q) return true
      if (c.title.toLowerCase().includes(q)) return true
      if (c.noteTitle?.toLowerCase().includes(q)) return true
      return c.messages.some((m) => m.content.toLowerCase().includes(q))
    })
    .map(toAiConversationSummary)
}

export function getAiConversation(storeDir: string, id: string): AiConversationRecord | null {
  if (!id?.trim()) return null
  const all = readAllConversations(storeDir)
  return all.find((c) => c.id === id.trim()) ?? null
}

export function saveAiConversation(
  storeDir: string,
  input: AiConversationRecord
): AiConversationSummary | null {
  const clean = sanitizeConversation(input)
  if (!clean || clean.messages.length === 0) return null
  const existing = readAllConversations(storeDir, true)
  const map = new Map(existing.map((c) => [c.id, c]))
  const prev = map.get(clean.id)
  const merged: AiConversationRecord = {
    ...clean,
    pinned: prev ? prev.pinned : clean.pinned,
    createdAt: prev ? Math.min(prev.createdAt, clean.createdAt) : clean.createdAt,
    updatedAt: Math.max(clean.updatedAt, Date.now())
  }
  map.set(merged.id, merged)
  writeAllConversationsAtomic(storeDir, Array.from(map.values()))
  return toAiConversationSummary(merged)
}

export function updateAiConversationMeta(
  storeDir: string,
  id: string,
  patch: { title?: string; pinned?: boolean }
): AiConversationSummary | null {
  const all = [...readAllConversations(storeDir, true)]
  const idx = all.findIndex((c) => c.id === id)
  if (idx < 0) return null
  const prev = all[idx]
  const next: AiConversationRecord = {
    ...prev,
    title:
      patch.title !== undefined && patch.title.trim()
        ? patch.title.trim().slice(0, 80)
        : prev.title,
    pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : prev.pinned
  }
  all[idx] = next
  writeAllConversationsAtomic(storeDir, all)
  return toAiConversationSummary(next)
}

export function deleteAiConversation(storeDir: string, id: string): boolean {
  const all = readAllConversations(storeDir, true)
  const next = all.filter((c) => c.id !== id)
  if (next.length === all.length) return false
  writeAllConversationsAtomic(storeDir, next)
  return true
}

export function clearAiConversations(storeDir: string, noteId?: string | null): number {
  if (!noteId) {
    const all = readAllConversations(storeDir, false)
    writeAllConversationsAtomic(storeDir, [])
    return all.length
  }
  const all = readAllConversations(storeDir, true)
  const next = all.filter((c) => c.noteId !== noteId)
  const removed = all.length - next.length
  if (removed > 0) writeAllConversationsAtomic(storeDir, next)
  return removed
}
