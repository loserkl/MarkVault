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

const HISTORY_CACHE = new Map<
  string,
  { mtimeMs: number; size: number; records: AiConversationRecord[] }
>()
const MAX_CACHED_STORES = 6

function getCachedOrReadConversations(storeDir: string): AiConversationRecord[] {
  const filePath = getHistoryFilePath(storeDir)
  let stat: fs.Stats
  try {
    stat = fs.statSync(filePath)
  } catch {
    HISTORY_CACHE.delete(filePath)
    return []
  }
  const cached = HISTORY_CACHE.get(filePath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.records
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as { conversations?: unknown }
    const records = Array.isArray(parsed?.conversations)
      ? parsed.conversations
          .map(sanitizeConversation)
          .filter((c): c is AiConversationRecord => c !== null)
      : []
    HISTORY_CACHE.delete(filePath)
    HISTORY_CACHE.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, records })
    while (HISTORY_CACHE.size > MAX_CACHED_STORES) {
      const oldest = HISTORY_CACHE.keys().next().value
      if (oldest !== undefined) HISTORY_CACHE.delete(oldest)
      else break
    }
    return records
  } catch {
    return []
  }
}

function readAllConversations(storeDir: string): AiConversationRecord[] {
  return getCachedOrReadConversations(storeDir)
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
    HISTORY_CACHE.delete(targetPath)
    try {
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath)
    } catch {
      // ignore cleanup error
    }
    return
  }

  const tmpPath = `${targetPath}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmpPath, JSON.stringify({ version: 1, conversations: bounded }), 'utf8')
    fs.renameSync(tmpPath, targetPath)
    try {
      const st = fs.statSync(targetPath)
      HISTORY_CACHE.delete(targetPath)
      HISTORY_CACHE.set(targetPath, { mtimeMs: st.mtimeMs, size: st.size, records: bounded })
    } catch {
      HISTORY_CACHE.delete(targetPath)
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
  const existing = readAllConversations(storeDir)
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
  const all = [...readAllConversations(storeDir)]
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
  const all = readAllConversations(storeDir)
  const next = all.filter((c) => c.id !== id)
  if (next.length === all.length) return false
  writeAllConversationsAtomic(storeDir, next)
  return true
}

export function clearAiConversations(storeDir: string, noteId?: string | null): number {
  const all = readAllConversations(storeDir)
  if (!noteId) {
    writeAllConversationsAtomic(storeDir, [])
    return all.length
  }
  const next = all.filter((c) => c.noteId !== noteId)
  const removed = all.length - next.length
  if (removed > 0) writeAllConversationsAtomic(storeDir, next)
  return removed
}
