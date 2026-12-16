import type { RecoveryDraftEntry } from '@shared/types'

export const RECOVERY_DRAFT_STORAGE_KEY = 'markvault.recovery-drafts.v1'
const MAX_LOCAL_DRAFTS = 24
/**
 * 单条 localStorage 草稿上限（约 512 KB 字符 / ~1 MB UTF-16）。
 * 超过此体积的超大笔记（如粘贴 10,000 行数据库数据）交由主进程磁盘 recovery-drafts.json 异步兜底，
 * 避免同步 JSON.stringify + localStorage.setItem 阻塞主线程或撑爆 5 MB localStorage 配额。
 */
export const MAX_LOCAL_DRAFT_CHARS = 512_000

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    // ignore inaccessible storage
  }
  return null
}

function isValidDraft(item: unknown): item is RecoveryDraftEntry {
  if (!item || typeof item !== 'object') return false
  const rec = item as Record<string, unknown>
  return (
    typeof rec.noteId === 'string' &&
    rec.noteId.length > 0 &&
    typeof rec.title === 'string' &&
    typeof rec.contentMd === 'string' &&
    typeof rec.baseRevision === 'number' &&
    Number.isFinite(rec.baseRevision) &&
    typeof rec.editSeq === 'number' &&
    Number.isFinite(rec.editSeq) &&
    typeof rec.savedAt === 'number' &&
    Number.isFinite(rec.savedAt)
  )
}

/**
 * Preserves the `[冲突副本 - ...]` suffix when newer in-flight edits are transferred
 * onto a newly created conflict copy note.
 */
export function buildTransferredConflictTitle(
  conflictCopyTitle: string,
  sentTitle: string,
  latestTitle: string
): string {
  if (latestTitle === sentTitle) {
    return conflictCopyTitle
  }
  const suffixMatch = conflictCopyTitle.match(/(\s*\[冲突副本[^\]]*\])$/)
  const suffix = suffixMatch ? suffixMatch[1] : ' [冲突副本]'
  const cleanLatest = latestTitle.trim() || '无标题笔记'
  return `${cleanLatest}${suffix}`
}

export class LocalRecoveryDraftStore {
  private readonly storage: StorageLike | null
  private readonly storageKey: string

  constructor(storage?: StorageLike | null, storageKey = RECOVERY_DRAFT_STORAGE_KEY) {
    this.storage = storage === undefined ? getDefaultStorage() : storage
    this.storageKey = storageKey
  }

  private readMap(): Map<string, RecoveryDraftEntry> {
    if (!this.storage) return new Map()
    try {
      const raw = this.storage.getItem(this.storageKey)
      if (!raw) return new Map()
      const parsed = JSON.parse(raw) as { drafts?: unknown }
      if (!Array.isArray(parsed?.drafts)) return new Map()
      const map = new Map<string, RecoveryDraftEntry>()
      for (const item of parsed.drafts) {
        if (isValidDraft(item)) {
          map.set(item.noteId, item)
        }
      }
      return map
    } catch {
      return new Map()
    }
  }

  private writeMap(map: Map<string, RecoveryDraftEntry>): void {
    if (!this.storage) return
    try {
      if (map.size === 0) {
        this.storage.removeItem(this.storageKey)
        return
      }
      const trimmed = Array.from(map.values())
        .sort((a, b) => b.savedAt - a.savedAt)
        .slice(0, MAX_LOCAL_DRAFTS)
      this.storage.setItem(this.storageKey, JSON.stringify({ version: 1, drafts: trimmed }))
    } catch {
      // Ignore storage quota / private mode failures so typing is never blocked
    }
  }

  public save(entry: RecoveryDraftEntry): void {
    const map = this.readMap()
    if (entry.contentMd.length > MAX_LOCAL_DRAFT_CHARS) {
      if (map.delete(entry.noteId)) {
        this.writeMap(map)
      }
      return
    }
    map.set(entry.noteId, entry)
    this.writeMap(map)
  }

  public saveMany(entries: Iterable<RecoveryDraftEntry>): void {
    const map = this.readMap()
    let touched = false
    for (const entry of entries) {
      if (entry.contentMd.length > MAX_LOCAL_DRAFT_CHARS) {
        if (map.delete(entry.noteId)) {
          touched = true
        }
        continue
      }
      map.set(entry.noteId, entry)
      touched = true
    }
    if (touched) {
      this.writeMap(map)
    }
  }

  public remove(noteId: string): void {
    const map = this.readMap()
    if (map.delete(noteId)) {
      this.writeMap(map)
    }
  }

  public transfer(fromNoteId: string, nextEntry: RecoveryDraftEntry): void {
    const map = this.readMap()
    map.delete(fromNoteId)
    if (nextEntry.contentMd.length <= MAX_LOCAL_DRAFT_CHARS) {
      map.set(nextEntry.noteId, nextEntry)
    }
    this.writeMap(map)
  }

  public get(noteId: string): RecoveryDraftEntry | null {
    return this.readMap().get(noteId) ?? null
  }

  public list(): RecoveryDraftEntry[] {
    return Array.from(this.readMap().values()).sort((a, b) => b.savedAt - a.savedAt)
  }

  public clearAll(): void {
    if (!this.storage) return
    try {
      this.storage.removeItem(this.storageKey)
    } catch {
      // ignore
    }
  }
}
