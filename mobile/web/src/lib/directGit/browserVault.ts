import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js'
import { scrypt } from '@noble/hashes/scrypt.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { ulid } from 'ulid'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import {
  computeIntervalSnoozeTarget,
  computeNextIntervalOccurrence,
  inferReminderMode
} from '@shared/reminderSchedule'
import { parseWikiLinkRaw } from '@shared/wikiLinks'
import type {
  DailyMemoEntry,
  DailySummary,
  Folder,
  Note,
  NoteLockStatus,
  NoteSummary,
  ReminderCreateInput,
  ReminderItem,
  ReminderSnoozeResult,
  SearchResult,
  SyncLog,
  SyncResult,
  SyncStatus,
  Tag,
  VaultStats
} from '@shared/types'
import {
  base64ToBytes,
  DirectGitClient,
  GitRemoteConflictError,
  type DirectGitConfig
} from './gitProvider'
import {
  ensureBrowserSchemaCompatible,
  mergeBrowserSqlite,
  verifyBrowserSqliteIntegrity
} from './browserSqliteMerge'

const DIRECT_CFG_KEY = 'mv_direct_git_config_v1'
const DIRECT_IDB_NAME = 'mv_direct_git_vault_v1'
const DIRECT_IDB_VERSION = 1
const DEVICE_NAME = 'MarkVault-iPhone'

interface CachedAssetRecord {
  relPath: string
  bytes: Uint8Array
  mimeType: string
  pendingUpload: boolean
}

interface DirectPersistedState {
  remoteSha: string | null
  dirty: boolean
  lastSyncedAt: number | null
  assetShaByPath: Record<string, string>
  syncLogs: SyncLog[]
}

function openVaultIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DIRECT_IDB_NAME, DIRECT_IDB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'relPath' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  const db = await openVaultIdb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly')
    const req = tx.objectStore(store).get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

async function idbPut(store: string, value: unknown, key?: string): Promise<void> {
  const db = await openVaultIdb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    const os = tx.objectStore(store)
    const req = key !== undefined ? os.put(value, key) : os.put(value)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

async function idbGetAll<T>(store: string): Promise<T[]> {
  const db = await openVaultIdb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly')
    const req = tx.objectStore(store).getAll()
    req.onsuccess = () => resolve((req.result as T[]) || [])
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
  })
}

async function idbClearAll(): Promise<void> {
  const db = await openVaultIdb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['blobs', 'assets'], 'readwrite')
    tx.objectStore('blobs').clear()
    tx.objectStore('assets').clear()
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

function sha256Hex(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input
  return bytesToHex(sha256(bytes))
}

function verifyDesktopScryptHash(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, salt, expectedHex] = parts
  if (!salt || !expectedHex) return false
  try {
    const dkLen = Math.floor(expectedHex.length / 2)
    const derived = scrypt(password, salt, { N: 16384, r: 8, p: 1, dkLen })
    const actualHex = bytesToHex(derived)
    if (actualHex.length !== expectedHex.length) return false
    let diff = 0
    for (let i = 0; i < actualHex.length; i++) {
      diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i)
    }
    return diff === 0
  } catch {
    return false
  }
}

function computeSummaryAndWords(md: string): { summary: string; wordCount: number } {
  const cleaned = md
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cjk = (cleaned.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length
  const latin = (cleaned.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length
  return {
    summary: cleaned.slice(0, 180),
    wordCount: cjk + latin
  }
}

function formatDateKey(ts = Date.now()): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function extForMime(mime: string): string {
  const m = mime.toLowerCase()
  if (m === 'image/png') return 'png'
  if (m === 'image/webp') return 'webp'
  if (m === 'image/gif') return 'gif'
  return 'jpg'
}

function mimeForPath(relPath: string): string {
  const lower = relPath.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  return 'image/jpeg'
}

type SqlRow = Record<string, string | number | null>

export function loadDirectGitConfig(): DirectGitConfig | null {
  try {
    const raw = localStorage.getItem(DIRECT_CFG_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DirectGitConfig>
    if (!parsed.remoteUrl) return null
    return {
      remoteUrl: String(parsed.remoteUrl),
      branch: String(parsed.branch || 'main'),
      token: String(parsed.token || ''),
      username: parsed.username ? String(parsed.username) : '',
      autoSyncEnabled: parsed.autoSyncEnabled !== false,
      syncIntervalMinutes: Math.max(1, Math.min(180, Number(parsed.syncIntervalMinutes) || 5)),
      barkUrl: parsed.barkUrl ? String(parsed.barkUrl) : ''
    }
  } catch {
    return null
  }
}

export function saveDirectGitConfig(cfg: DirectGitConfig | null): void {
  try {
    if (!cfg) {
      localStorage.removeItem(DIRECT_CFG_KEY)
    } else {
      localStorage.setItem(DIRECT_CFG_KEY, JSON.stringify(cfg))
    }
  } catch {
    // ignore
  }
}

class BrowserDirectVault {
  private sqlPromise: Promise<SqlJsStatic> | null = null
  private SQL: SqlJsStatic | null = null
  private db: SqlJsDatabase | null = null
  private state: DirectPersistedState = {
    remoteSha: null,
    dirty: false,
    lastSyncedAt: null,
    assetShaByPath: {},
    syncLogs: []
  }
  private noteLockUnlockedUntil = 0
  private syncRunning = false
  private syncDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private periodicTimer: ReturnType<typeof setInterval> | null = null
  private reminderTimer: ReturnType<typeof setInterval> | null = null
  private assetObjectUrls = new Map<string, string>()
  private statusListeners = new Set<(status: SyncStatus) => void>()
  private reloadListeners = new Set<() => void>()
  private dueListeners = new Set<(items: ReminderItem[]) => void>()
  private lastError: string | null = null
  private nextSyncAt: number | null = null

  private async getSql(): Promise<SqlJsStatic> {
    if (this.SQL) return this.SQL
    if (!this.sqlPromise) {
      this.sqlPromise = initSqlJs({
        locateFile: (file: string) => `./wasm/${file}`
      }).then((mod) => {
        this.SQL = mod
        return mod
      })
    }
    return this.sqlPromise
  }

  public async ensureOpen(): Promise<SqlJsDatabase> {
    if (this.db) return this.db
    const SQL = await this.getSql()
    const savedBytes = await idbGet<Uint8Array>('blobs', 'working_db')
    const savedState = await idbGet<DirectPersistedState>('blobs', 'meta_state')
    if (savedState) {
      this.state = {
        remoteSha: savedState.remoteSha ?? null,
        dirty: Boolean(savedState.dirty),
        lastSyncedAt: savedState.lastSyncedAt ?? null,
        assetShaByPath: savedState.assetShaByPath || {},
        syncLogs: Array.isArray(savedState.syncLogs) ? savedState.syncLogs : []
      }
    }
    if (savedBytes && savedBytes.byteLength > 0) {
      const candidate = new SQL.Database(savedBytes)
      ensureBrowserSchemaCompatible(candidate)
      this.db = candidate
    } else {
      const fresh = new SQL.Database()
      ensureBrowserSchemaCompatible(fresh)
      this.db = fresh
      await this.persistWorking(false)
    }
    this.startSchedulers()
    return this.db
  }

  public onSyncStatus(fn: (s: SyncStatus) => void): () => void {
    this.statusListeners.add(fn)
    return () => this.statusListeners.delete(fn)
  }

  public onReload(fn: () => void): () => void {
    this.reloadListeners.add(fn)
    return () => this.reloadListeners.delete(fn)
  }

  public onRemindersDue(fn: (items: ReminderItem[]) => void): () => void {
    this.dueListeners.add(fn)
    return () => this.dueListeners.delete(fn)
  }

  private emitStatus(): void {
    const s = this.getSyncStatus()
    for (const fn of this.statusListeners) fn(s)
  }

  private emitReload(): void {
    for (const fn of this.reloadListeners) fn()
  }

  private startSchedulers(): void {
    if (this.periodicTimer) clearInterval(this.periodicTimer)
    if (this.reminderTimer) clearInterval(this.reminderTimer)

    const cfg = loadDirectGitConfig()
    if (cfg?.autoSyncEnabled) {
      const intervalMs = Math.max(60_000, (cfg.syncIntervalMinutes || 5) * 60_000)
      this.nextSyncAt = Date.now() + intervalMs
      this.periodicTimer = setInterval(() => {
        if (navigator.onLine && document.visibilityState === 'visible') {
          this.syncNow().catch(() => {})
        }
        this.nextSyncAt = Date.now() + intervalMs
      }, intervalMs)
    } else {
      this.nextSyncAt = null
    }

    // Check due reminders every 15s while app is open
    this.reminderTimer = setInterval(() => {
      this.checkDueRemindersInForeground().catch(() => {})
    }, 15_000)
  }

  public reconfigureSchedulers(): void {
    this.startSchedulers()
    this.emitStatus()
  }

  private scheduleDebouncedSync(): void {
    const cfg = loadDirectGitConfig()
    if (!cfg?.remoteUrl || !cfg.autoSyncEnabled) return
    if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer)
    this.syncDebounceTimer = setTimeout(() => {
      this.syncDebounceTimer = null
      if (navigator.onLine) {
        this.syncNow().catch(() => {})
      }
    }, 8_000)
  }

  private async persistWorking(markDirty = true): Promise<void> {
    if (!this.db) return
    const bytes = this.db.export()
    if (markDirty) this.state.dirty = true
    await idbPut('blobs', bytes, 'working_db')
    await idbPut('blobs', this.state, 'meta_state')
    if (markDirty) {
      this.emitStatus()
      this.scheduleDebouncedSync()
    }
  }

  private queryAll(db: SqlJsDatabase, sql: string, params: unknown[] = []): SqlRow[] {
    const stmt = db.prepare(sql)
    if (params.length > 0) stmt.bind(params as (string | number | null | Uint8Array)[])
    const rows: SqlRow[] = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as SqlRow)
    }
    stmt.free()
    return rows
  }

  private queryOne(db: SqlJsDatabase, sql: string, params: unknown[] = []): SqlRow | null {
    const rows = this.queryAll(db, sql, params)
    return rows[0] ?? null
  }

  private isNoteLockUnlocked(): boolean {
    if (this.noteLockUnlockedUntil < Date.now()) return false
    this.noteLockUnlockedUntil = Date.now() + 30 * 60_000
    return true
  }

  private loadTagsByNoteMap(db: SqlJsDatabase): Map<string, Tag[]> {
    const rows = this.queryAll(
      db,
      `SELECT nt.note_id, t.id, t.name, t.color, t.is_deleted, t.updated_at
       FROM note_tags nt
       JOIN tags t ON t.id = nt.tag_id
       WHERE nt.is_deleted = 0 AND t.is_deleted = 0`
    )
    const map = new Map<string, Tag[]>()
    for (const r of rows) {
      const nid = String(r.note_id)
      const list = map.get(nid) || []
      list.push({
        id: String(r.id),
        name: String(r.name),
        color: String(r.color || '#3b82f6'),
        isDeleted: false,
        updatedAt: Number(r.updated_at || 0)
      })
      map.set(nid, list)
    }
    return map
  }

  private rowToNoteSummary(r: SqlRow, tagsMap: Map<string, Tag[]>): NoteSummary {
    const isLocked = Boolean(r.is_locked)
    const unlocked = this.isNoteLockUnlocked()
    return {
      id: String(r.id),
      folderId: r.folder_id ? String(r.folder_id) : null,
      title: String(r.title || ''),
      summary: isLocked && !unlocked ? '🔒 已加锁笔记，解锁后查看内容' : String(r.summary || ''),
      wordCount: Number(r.word_count || 0),
      isPinned: Boolean(r.is_pinned),
      isFavorite: Boolean(r.is_favorite),
      isLocked,
      isConflictCopy: Boolean(r.is_conflict_copy),
      conflictSourceId: r.conflict_source_id ? String(r.conflict_source_id) : null,
      isDeleted: Boolean(r.is_deleted),
      deletedAt: r.deleted_at ? Number(r.deleted_at) : null,
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
      updatedBy: String(r.updated_by || ''),
      tags: tagsMap.get(String(r.id)) || []
    }
  }

  private rowToNote(r: SqlRow, tagsMap: Map<string, Tag[]>): Note {
    const summary = this.rowToNoteSummary(r, tagsMap)
    const unlocked = this.isNoteLockUnlocked()
    if (summary.isLocked && !unlocked) {
      return {
        ...summary,
        contentMd: '',
        contentHash: String(r.content_hash || ''),
        revision: Number(r.revision || 1),
        lockedContentRedacted: true
      }
    }
    return {
      ...summary,
      contentMd: String(r.content_md || ''),
      contentHash: String(r.content_hash || ''),
      revision: Number(r.revision || 1)
    }
  }

  private rowToReminder(r: SqlRow): ReminderItem {
    const remindAt = r.remind_at !== null && r.remind_at !== undefined ? Number(r.remind_at) : null
    const intervalMinutes =
      r.interval_minutes !== null && r.interval_minutes !== undefined ? Number(r.interval_minutes) : null
    const mode = inferReminderMode({
      mode: r.mode ? String(r.mode) : undefined,
      remindAt,
      intervalMinutes
    })
    return {
      id: String(r.id),
      title: String(r.title || ''),
      detail: String(r.detail || ''),
      noteId: r.note_id ? String(r.note_id) : null,
      mode,
      remindAt,
      repeatRule: (String(r.repeat_rule || 'none') as ReminderItem['repeatRule']) || 'none',
      intervalMinutes,
      intervalDays: (String(r.interval_days || 'daily') as ReminderItem['intervalDays']) || 'daily',
      windowStartMin:
        r.window_start_min !== null && r.window_start_min !== undefined
          ? Number(r.window_start_min)
          : null,
      windowEndMin:
        r.window_end_min !== null && r.window_end_min !== undefined
          ? Number(r.window_end_min)
          : null,
      anchorAt: r.anchor_at !== null && r.anchor_at !== undefined ? Number(r.anchor_at) : null,
      isPaused: Boolean(r.is_paused),
      snoozeUntil: r.snooze_until !== null && r.snooze_until !== undefined ? Number(r.snooze_until) : null,
      snoozeForOccurrence:
        r.snooze_for_occurrence !== null && r.snooze_for_occurrence !== undefined
          ? Number(r.snooze_for_occurrence)
          : null,
      scheduleVersion: Number(r.schedule_version || 1),
      lastFiredOccurrence:
        r.last_fired_occurrence !== null && r.last_fired_occurrence !== undefined
          ? Number(r.last_fired_occurrence)
          : null,
      priority: Number(r.priority) === 1 ? 1 : 0,
      sortOrder: r.sort_order !== null && r.sort_order !== undefined ? Number(r.sort_order) : null,
      isDone: Boolean(r.is_done),
      doneAt: r.done_at ? Number(r.done_at) : null,
      notifiedAt: r.notified_at ? Number(r.notified_at) : null,
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
      updatedBy: String(r.updated_by || '')
    }
  }

  public getSyncStatus(): SyncStatus {
    const cfg = loadDirectGitConfig()
    const conflicts = this.db
      ? Number(
          this.queryOne(
            this.db,
            `SELECT COUNT(*) AS cnt FROM notes WHERE is_deleted = 0 AND is_conflict_copy = 1`
          )?.cnt || 0
        )
      : 0
    return {
      state: !cfg?.remoteUrl
        ? 'unconfigured'
        : this.syncRunning
          ? 'syncing'
          : !navigator.onLine
            ? 'offline'
            : this.lastError
              ? 'error'
              : this.state.dirty
                ? 'pending'
                : 'synced',
      lastSyncedAt: this.state.lastSyncedAt,
      lastAttemptAt: this.state.syncLogs[0]?.syncedAt ?? null,
      nextSyncAt: this.nextSyncAt,
      nextRetryAt: null,
      retryAttempt: 0,
      ahead: this.state.dirty ? 1 : 0,
      behind: 0,
      pendingChanges: this.state.dirty,
      lastError: this.lastError,
      conflictCount: conflicts,
      currentBranch: cfg?.branch || 'main'
    }
  }

  public getSyncLogs(): SyncLog[] {
    return this.state.syncLogs
  }

  private pushLog(entry: Omit<SyncLog, 'id'>): void {
    const next: SyncLog = {
      id: Date.now(),
      ...entry
    }
    this.state.syncLogs = [next, ...this.state.syncLogs].slice(0, 25)
  }

  public async listFolders(): Promise<Folder[]> {
    const db = await this.ensureOpen()
    const rows = this.queryAll(
      db,
      `SELECT f.*, (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.is_deleted = 0) AS note_count
       FROM folders f WHERE f.is_deleted = 0 ORDER BY f.sort_order ASC, f.name COLLATE NOCASE ASC`
    )
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      parentId: r.parent_id ? String(r.parent_id) : null,
      sortOrder: Number(r.sort_order || 0),
      isDeleted: false,
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
      updatedBy: String(r.updated_by || ''),
      noteCount: Number(r.note_count || 0)
    }))
  }

  public async listTags(): Promise<Tag[]> {
    const db = await this.ensureOpen()
    const rows = this.queryAll(
      db,
      `SELECT t.*, (SELECT COUNT(*) FROM note_tags nt JOIN notes n ON n.id = nt.note_id WHERE nt.tag_id = t.id AND nt.is_deleted = 0 AND n.is_deleted = 0) AS note_count
       FROM tags t WHERE t.is_deleted = 0 ORDER BY t.name COLLATE NOCASE ASC`
    )
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      color: String(r.color || '#3b82f6'),
      isDeleted: false,
      updatedAt: Number(r.updated_at || 0),
      noteCount: Number(r.note_count || 0)
    }))
  }

  public async getStats(): Promise<VaultStats> {
    const db = await this.ensureOpen()
    const noteCount = Number(this.queryOne(db, `SELECT COUNT(*) AS c FROM notes WHERE is_deleted = 0`)?.c || 0)
    const folderCount = Number(this.queryOne(db, `SELECT COUNT(*) AS c FROM folders WHERE is_deleted = 0`)?.c || 0)
    const tagCount = Number(this.queryOne(db, `SELECT COUNT(*) AS c FROM tags WHERE is_deleted = 0`)?.c || 0)
    const attachmentCount = Number(this.queryOne(db, `SELECT COUNT(*) AS c FROM attachments WHERE is_deleted = 0`)?.c || 0)
    const conflictCount = Number(
      this.queryOne(db, `SELECT COUNT(*) AS c FROM notes WHERE is_deleted = 0 AND is_conflict_copy = 1`)?.c || 0
    )
    const trashCount = Number(
      this.queryOne(db, `SELECT COUNT(*) AS c FROM notes WHERE is_deleted = 1 AND deleted_at IS NOT NULL`)?.c || 0
    )
    return {
      vaultPath: loadDirectGitConfig()?.remoteUrl || '直连 Git 仓库',
      noteCount,
      folderCount,
      tagCount,
      attachmentCount,
      conflictCount,
      trashCount,
      snapshotDbBytes: 0,
      workingDbBytes: 0,
      assetsBytes: 0,
      gitBytes: 0,
      orphanAttachmentCount: 0,
      orphanAttachmentBytes: 0
    }
  }

  public async getLockStatus(): Promise<NoteLockStatus> {
    const db = await this.ensureOpen()
    const hashRow = this.queryOne(db, `SELECT value FROM app_meta WHERE key = 'note_lock_hash'`)
    const hintRow = this.queryOne(db, `SELECT value FROM app_meta WHERE key = 'note_lock_hint'`)
    const lockedCount = Number(
      this.queryOne(db, `SELECT COUNT(*) AS c FROM notes WHERE is_deleted = 0 AND is_locked = 1`)?.c || 0
    )
    const hasPassword = Boolean(hashRow?.value && String(hashRow.value).startsWith('scrypt$'))
    return {
      hasPassword,
      hint: hintRow?.value ? String(hintRow.value) : '',
      sessionUnlocked: hasPassword ? this.isNoteLockUnlocked() : false,
      lockedNoteCount: lockedCount
    }
  }

  public async unlockNotes(password: string): Promise<NoteLockStatus> {
    const db = await this.ensureOpen()
    const hashRow = this.queryOne(db, `SELECT value FROM app_meta WHERE key = 'note_lock_hash'`)
    const stored = hashRow?.value ? String(hashRow.value) : ''
    if (stored && stored.startsWith('scrypt$') && !verifyDesktopScryptHash(password, stored)) {
      throw new Error('笔记解锁密码错误')
    }
    this.noteLockUnlockedUntil = Date.now() + 30 * 60_000
    return this.getLockStatus()
  }

  public async lockNotes(): Promise<NoteLockStatus> {
    this.noteLockUnlockedUntil = 0
    return this.getLockStatus()
  }

  public async listNotes(params: {
    search?: string
    folderId?: string | null
    tagId?: string | null
    pinnedOnly?: boolean
    favoritesOnly?: boolean
    conflictsOnly?: boolean
    limit?: number
  }): Promise<{ mode: 'list'; notes: NoteSummary[] } | { mode: 'search'; results: SearchResult[] }> {
    const db = await this.ensureOpen()
    const tagsMap = this.loadTagsByNoteMap(db)
    const where = ['is_deleted = 0']
    const args: unknown[] = []

    if (params.folderId === '__uncategorized__') {
      where.push('folder_id IS NULL')
    } else if (params.folderId) {
      where.push('folder_id = ?')
      args.push(params.folderId)
    }
    if (params.pinnedOnly) where.push('is_pinned = 1')
    if (params.favoritesOnly) where.push('is_favorite = 1')
    if (params.conflictsOnly) where.push('is_conflict_copy = 1')
    if (params.tagId) {
      where.push(`id IN (SELECT note_id FROM note_tags WHERE tag_id = ? AND is_deleted = 0)`)
      args.push(params.tagId)
    }

    const limit = Math.max(1, Math.min(500, params.limit || 250))
    const q = (params.search || '').trim().toLowerCase()
    const summaryCols =
      `id, folder_id, title, summary, word_count, is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id, is_deleted, deleted_at, created_at, updated_at, updated_by`

    if (!q) {
      const rows = this.queryAll(
        db,
        `SELECT ${summaryCols} FROM notes WHERE ${where.join(' AND ')} ORDER BY is_pinned DESC, updated_at DESC LIMIT ${limit}`,
        args
      )
      return {
        mode: 'list',
        notes: rows.map((r) => this.rowToNoteSummary(r, tagsMap))
      }
    }

    const terms = q.split(/\s+/).filter(Boolean)
    const firstTerm = terms[0]
    const searchWhere = [...where]
    const searchArgs = [...args]
    if (firstTerm) {
      searchWhere.push(
        `(instr(lower(title), ?) > 0 OR (is_locked = 0 AND instr(lower(content_md), ?) > 0) OR id IN (SELECT nt.note_id FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.is_deleted = 0 AND t.is_deleted = 0 AND instr(lower(t.name), ?) > 0))`
      )
      searchArgs.push(firstTerm, firstTerm, firstTerm)
    }

    const rows = this.queryAll(
      db,
      `SELECT ${summaryCols}, content_md FROM notes WHERE ${searchWhere.join(' AND ')} ORDER BY is_pinned DESC, updated_at DESC LIMIT ${limit}`,
      searchArgs
    )

    const unlocked = this.isNoteLockUnlocked()
    const results: SearchResult[] = []

    for (const r of rows) {
      const summary = this.rowToNoteSummary(r, tagsMap)
      const searchableBody = summary.isLocked && !unlocked ? '' : String(r.content_md || '')
      const haystack = `${summary.title}\n${searchableBody}\n${summary.tags.map((t) => t.name).join(' ')}`.toLowerCase()
      if (!terms.every((t) => haystack.includes(t))) continue

      let snippet = summary.summary
      if (!summary.isLocked || unlocked) {
        const idx = searchableBody.toLowerCase().indexOf(terms[0])
        if (idx >= 0) {
          const start = Math.max(0, idx - 36)
          const end = Math.min(searchableBody.length, idx + 120)
          snippet = (start > 0 ? '…' : '') + searchableBody.slice(start, end).replace(/\s+/g, ' ') + (end < searchableBody.length ? '…' : '')
        }
      }
      results.push({ note: summary, snippet })
      if (results.length >= limit) break
    }

    return { mode: 'search', results }
  }

  public async getNote(id: string): Promise<{ note: Note; backlinks: NoteSummary[] }> {
    const db = await this.ensureOpen()
    const row = this.queryOne(db, `SELECT * FROM notes WHERE id = ? LIMIT 1`, [id])
    if (!row) throw new Error('笔记不存在')
    const tagsMap = this.loadTagsByNoteMap(db)
    const note = this.rowToNote(row, tagsMap)

    const backlinks: NoteSummary[] = []
    if (note.title.trim()) {
      const titleLower = note.title.trim().toLowerCase()
      const candidates = this.queryAll(
        db,
        `SELECT id, folder_id, title, summary, word_count, is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id, is_deleted, deleted_at, created_at, updated_at, updated_by, content_md
         FROM notes WHERE is_deleted = 0 AND id != ? AND instr(content_md, '[[') > 0 AND instr(lower(content_md), ?) > 0`,
        [id, titleLower]
      )
      for (const c of candidates) {
        const md = String(c.content_md || '')
        const regex = /\[\[([^\]\n]+)\]\]/g
        let m: RegExpExecArray | null
        let matched = false
        while ((m = regex.exec(md))) {
          const parsed = parseWikiLinkRaw(m[1])
          if (parsed.noteTitle.trim().toLowerCase() === titleLower) {
            matched = true
            break
          }
        }
        if (matched) backlinks.push(this.rowToNoteSummary(c, tagsMap))
      }
    }

    return { note, backlinks }
  }

  public async resolveWiki(target: string): Promise<{ found: boolean; noteId: string | null; title: string | null; heading: string | null }> {
    const db = await this.ensureOpen()
    const parsed = parseWikiLinkRaw(target)
    const row = this.queryOne(
      db,
      `SELECT id, title FROM notes WHERE is_deleted = 0 AND lower(trim(title)) = lower(trim(?)) LIMIT 1`,
      [parsed.noteTitle]
    )
    return {
      found: Boolean(row),
      noteId: row ? String(row.id) : null,
      title: row ? String(row.title) : null,
      heading: parsed.heading
    }
  }

  public async createNote(input: {
    title: string
    contentMd: string
    folderId?: string | null
  }): Promise<Note> {
    const db = await this.ensureOpen()
    const now = Date.now()
    const id = ulid()
    const title = input.title.trim() || '未命名笔记'
    const contentMd = input.contentMd || ''
    const { summary, wordCount } = computeSummaryAndWords(contentMd)
    const contentHash = sha256Hex(`${title}\n${contentMd}`)

    db.run(
      `INSERT INTO notes (
        id, folder_id, title, content_md, summary, content_hash, revision, word_count,
        is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id,
        is_deleted, deleted_at, created_at, updated_at, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, 0, 0, 0, NULL, 0, NULL, ?, ?, ?)`,
      [id, input.folderId ?? null, title, contentMd, summary, contentHash, wordCount, now, now, DEVICE_NAME]
    )
    db.run(`INSERT OR REPLACE INTO fts_pending_updates (note_id, updated_at) VALUES (?, ?)`, [id, now])
    await this.persistWorking(true)
    return (await this.getNote(id)).note
  }

  public async updateNote(
    id: string,
    patch: {
      title?: string
      contentMd?: string
      folderId?: string | null
      isPinned?: boolean
      isFavorite?: boolean
    }
  ): Promise<{ status: 'ok'; note: Note }> {
    const db = await this.ensureOpen()
    const row = this.queryOne(db, `SELECT * FROM notes WHERE id = ? LIMIT 1`, [id])
    if (!row) throw new Error('笔记不存在')
    if (Boolean(row.is_locked) && !this.isNoteLockUnlocked()) {
      throw new Error('请先解锁私密笔记再编辑')
    }

    const now = Date.now()
    const title = patch.title !== undefined ? patch.title.trim() || '未命名笔记' : String(row.title || '')
    const contentMd = patch.contentMd !== undefined ? patch.contentMd : String(row.content_md || '')
    const folderId = patch.folderId !== undefined ? patch.folderId : (row.folder_id ? String(row.folder_id) : null)
    const isPinned = patch.isPinned !== undefined ? (patch.isPinned ? 1 : 0) : Number(row.is_pinned || 0)
    const isFavorite = patch.isFavorite !== undefined ? (patch.isFavorite ? 1 : 0) : Number(row.is_favorite || 0)
    const { summary, wordCount } = computeSummaryAndWords(contentMd)
    const contentHash = sha256Hex(`${title}\n${contentMd}`)
    const nextRevision = Number(row.revision || 1) + 1

    db.run(
      `UPDATE notes SET
        folder_id = ?, title = ?, content_md = ?, summary = ?, content_hash = ?,
        revision = ?, word_count = ?, is_pinned = ?, is_favorite = ?,
        updated_at = ?, updated_by = ?
       WHERE id = ?`,
      [folderId, title, contentMd, summary, contentHash, nextRevision, wordCount, isPinned, isFavorite, now, DEVICE_NAME, id]
    )
    db.run(`INSERT OR REPLACE INTO fts_pending_updates (note_id, updated_at) VALUES (?, ?)`, [id, now])
    await this.persistWorking(true)
    return { status: 'ok', note: (await this.getNote(id)).note }
  }

  public async toggleNoteTaskLine(noteId: string, lineIndex: number): Promise<Note> {
    const db = await this.ensureOpen()
    const row = this.queryOne(db, `SELECT * FROM notes WHERE id = ? LIMIT 1`, [noteId])
    if (!row) throw new Error('笔记不存在')
    if (Boolean(row.is_locked) && !this.isNoteLockUnlocked()) {
      throw new Error('请先解锁私密笔记')
    }
    const lines = String(row.content_md || '').split(/\r?\n/)
    if (lineIndex < 0 || lineIndex >= lines.length) throw new Error('任务行号无效')
    const line = lines[lineIndex]
    const toggled = line.replace(/^(\s*[-*+]\s+\[)([ xX])(\]\s+)/, (_m, p1: string, state: string, p3: string) => {
      return `${p1}${state.toLowerCase() === 'x' ? ' ' : 'x'}${p3}`
    })
    if (toggled === line) throw new Error('未匹配到可勾选的任务行')
    lines[lineIndex] = toggled
    const res = await this.updateNote(noteId, { contentMd: lines.join('\n') })
    return res.note
  }

  public async deleteNote(id: string): Promise<void> {
    const db = await this.ensureOpen()
    const now = Date.now()
    db.run(`UPDATE notes SET is_deleted = 1, deleted_at = ?, updated_at = ?, updated_by = ? WHERE id = ?`, [
      now,
      now,
      DEVICE_NAME,
      id
    ])
    await this.persistWorking(true)
  }

  public async saveAttachmentFromDataUrl(
    dataUrl: string,
    fileName: string
  ): Promise<{ relPath: string; markdown: string }> {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl.trim())
    if (!match) throw new Error('无效的图片格式')
    const mimeType = match[1].toLowerCase()
    const bytes = base64ToBytes(match[2])
    const hash = sha256Hex(bytes)
    const ext = extForMime(mimeType)
    const now = Date.now()
    const d = new Date(now)
    const ym = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`
    const relPath = `assets/${ym}/${hash}.${ext}`

    const db = await this.ensureOpen()
    const existing = this.queryOne(db, `SELECT rel_path FROM attachments WHERE sha256 = ? LIMIT 1`, [hash])
    const finalRelPath = existing?.rel_path ? String(existing.rel_path) : relPath

    if (!existing) {
      db.run(
        `INSERT INTO attachments (id, rel_path, original_name, sha256, mime_type, size_bytes, is_deleted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [ulid(), finalRelPath, fileName || `photo.${ext}`, hash, mimeType, bytes.byteLength, now, now]
      )
    } else {
      db.run(`UPDATE attachments SET is_deleted = 0, updated_at = ? WHERE sha256 = ?`, [now, hash])
    }

    const record: CachedAssetRecord = {
      relPath: finalRelPath,
      bytes,
      mimeType,
      pendingUpload: true
    }
    await idbPut('assets', record)
    await this.persistWorking(true)

    return {
      relPath: finalRelPath,
      markdown: `![${fileName || '图片'}](${finalRelPath})`
    }
  }

  public async resolveAssetUrl(relPath: string): Promise<string | null> {
    const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '')
    const cachedUrl = this.assetObjectUrls.get(normalized)
    if (cachedUrl) return cachedUrl

    await this.ensureOpen()
    const cachedRecord = await idbGet<CachedAssetRecord>('assets', normalized)
    if (cachedRecord?.bytes) {
      const blob = new Blob([new Uint8Array(cachedRecord.bytes)], { type: cachedRecord.mimeType || mimeForPath(normalized) })
      const url = URL.createObjectURL(blob)
      this.assetObjectUrls.set(normalized, url)
      return url
    }

    const cfg = loadDirectGitConfig()
    const sha = this.state.assetShaByPath[normalized]
    if (!cfg?.remoteUrl || !sha || !navigator.onLine) return null

    try {
      const client = new DirectGitClient(cfg)
      const bytes = await client.downloadBlob(sha)
      const mimeType = mimeForPath(normalized)
      await idbPut('assets', {
        relPath: normalized,
        bytes,
        mimeType,
        pendingUpload: false
      } satisfies CachedAssetRecord)
      const blob = new Blob([new Uint8Array(bytes)], { type: mimeType })
      const url = URL.createObjectURL(blob)
      this.assetObjectUrls.set(normalized, url)
      return url
    } catch {
      return null
    }
  }

  public async getDailySummary(dateKey = formatDateKey()): Promise<DailySummary> {
    const db = await this.ensureOpen()
    const row = this.queryOne(
      db,
      `SELECT id, title, content_md, is_locked FROM notes WHERE is_deleted = 0 AND title = ? LIMIT 1`,
      [dateKey]
    )
    const memos: DailyMemoEntry[] = []
    if (row && (!Boolean(row.is_locked) || this.isNoteLockUnlocked())) {
      const lines = String(row.content_md || '').split(/\r?\n/)
      for (const line of lines) {
        const m = /^-\s+\*\*(\d{2}:\d{2})\*\*\s+(.+)$/.exec(line.trim())
        if (m) memos.push({ time: m[1], text: m[2] })
      }
    }
    const badges = await this.getReminderBadgeCounts()
    return {
      dateKey,
      title: dateKey,
      noteId: row ? String(row.id) : null,
      memos,
      pendingCount: badges.pendingCount,
      dueCount: badges.dueCount + badges.overdueCount,
      completedTodayCount: 0
    }
  }

  public async appendDailyMemo(input: {
    text: string
    imageDataUrl?: string
    imageName?: string
  }): Promise<{ note: Note; summary: DailySummary }> {
    const db = await this.ensureOpen()
    let text = input.text.trim()
    if (input.imageDataUrl) {
      const att = await this.saveAttachmentFromDataUrl(
        input.imageDataUrl,
        input.imageName || `capture-${Date.now()}.jpg`
      )
      text = text ? `${text}\n${att.markdown}` : att.markdown
    }
    if (!text) throw new Error('请输入速记内容或选择一张图片')

    const dateKey = formatDateKey()
    let row = this.queryOne(
      db,
      `SELECT id, content_md FROM notes WHERE is_deleted = 0 AND title = ? LIMIT 1`,
      [dateKey]
    )

    if (!row) {
      let folderRow = this.queryOne(
        db,
        `SELECT id FROM folders WHERE is_deleted = 0 AND name = '日记' LIMIT 1`
      )
      let folderId = folderRow ? String(folderRow.id) : null
      if (!folderId) {
        folderId = ulid()
        const now = Date.now()
        db.run(
          `INSERT INTO folders (id, name, parent_id, sort_order, is_deleted, created_at, updated_at, updated_by)
           VALUES (?, '日记', NULL, 0, 0, ?, ?, ?)`,
          [folderId, now, now, DEVICE_NAME]
        )
      }
      const created = await this.createNote({
        title: dateKey,
        contentMd: `# ${dateKey}\n\n## 今日速记\n`,
        folderId
      })
      row = { id: created.id, content_md: created.contentMd }
    }

    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`
    const line = `- **${time}** ${text.replace(/\r?\n/g, '\n  ')}`
    const existingMd = String(row.content_md || '')
    const nextMd = existingMd.includes('## 今日速记')
      ? existingMd.replace(/(## 今日速记[^\n]*\n)/, `$1${line}\n`)
      : `${existingMd.trimEnd()}\n\n## 今日速记\n${line}\n`

    const updated = await this.updateNote(String(row.id), { contentMd: nextMd })
    return {
      note: updated.note,
      summary: await this.getDailySummary(dateKey)
    }
  }

  public async listReminders(includeDone = true): Promise<ReminderItem[]> {
    const db = await this.ensureOpen()
    const where = includeDone ? 'is_deleted = 0' : 'is_deleted = 0 AND is_done = 0'
    const rows = this.queryAll(
      db,
      `SELECT * FROM reminders WHERE ${where} ORDER BY is_done ASC, remind_at IS NULL ASC, remind_at ASC, created_at DESC`
    )
    return rows.map((r) => this.rowToReminder(r))
  }

  public async getReminderBadgeCounts(): Promise<{
    pendingCount: number
    dueCount: number
    overdueCount: number
    dueTodayCount: number
  }> {
    const items = await this.listReminders(false)
    const now = Date.now()
    const endOfToday = new Date()
    endOfToday.setHours(23, 59, 59, 999)
    let dueCount = 0
    let overdueCount = 0
    let dueTodayCount = 0
    for (const r of items) {
      if (r.isPaused || !r.remindAt) continue
      const eff = r.snoozeUntil && r.snoozeUntil > r.remindAt ? r.snoozeUntil : r.remindAt
      if (eff <= now) overdueCount++
      else if (eff <= now + 5 * 60_000) dueCount++
      if (eff <= endOfToday.getTime()) dueTodayCount++
    }
    return { pendingCount: items.length, dueCount, overdueCount, dueTodayCount }
  }

  public async createReminder(input: ReminderCreateInput & { naturalText?: string }): Promise<ReminderItem> {
    const db = await this.ensureOpen()
    const now = Date.now()
    const parsed = input.naturalText && !input.title ? parseNaturalReminderInput(input.naturalText) : null
    const id = ulid()
    const title = (parsed?.cleanTitle || input.title || input.naturalText || '').trim()
    if (!title) throw new Error('提醒内容不能为空')
    const mode =
      parsed?.mode ||
      input.mode ||
      inferReminderMode({
        remindAt: input.remindAt ?? null,
        intervalMinutes: input.intervalMinutes ?? null
      })
    const remindAt = parsed ? parsed.remindAt : (input.remindAt ?? null)
    const repeatRule = parsed?.repeatRule || input.repeatRule || 'none'
    const intervalMinutes = parsed?.intervalMinutes ?? input.intervalMinutes ?? null
    const intervalDays = parsed?.intervalDays || input.intervalDays || 'daily'
    const windowStartMin = parsed?.windowStartMin ?? input.windowStartMin ?? null
    const windowEndMin = parsed?.windowEndMin ?? input.windowEndMin ?? null
    const anchorAt = parsed?.anchorAt ?? input.anchorAt ?? (mode === 'interval' ? now : null)

    db.run(
      `INSERT INTO reminders (
        id, title, detail, note_id, mode, remind_at, repeat_rule,
        interval_minutes, interval_days, window_start_min, window_end_min, anchor_at,
        is_paused, snooze_until, snooze_for_occurrence, schedule_version, last_fired_occurrence,
        priority, sort_order, is_done, done_at, notified_at, is_deleted,
        created_at, updated_at, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 1, NULL, ?, NULL, 0, NULL, NULL, 0, ?, ?, ?)`,
      [
        id,
        title,
        input.detail || '',
        input.noteId ?? null,
        mode,
        remindAt,
        repeatRule,
        intervalMinutes,
        intervalDays,
        windowStartMin,
        windowEndMin,
        anchorAt,
        input.priority ?? 0,
        now,
        now,
        DEVICE_NAME
      ]
    )
    await this.persistWorking(true)
    const row = this.queryOne(db, `SELECT * FROM reminders WHERE id = ?`, [id])
    return this.rowToReminder(row!)
  }

  public async toggleReminder(id: string): Promise<ReminderItem> {
    const db = await this.ensureOpen()
    const row = this.queryOne(db, `SELECT * FROM reminders WHERE id = ? LIMIT 1`, [id])
    if (!row) throw new Error('未找到提醒事项')
    const item = this.rowToReminder(row)
    const now = Date.now()

    if (item.mode === 'interval' && !item.isDone && item.intervalMinutes) {
      const nextAt = computeNextIntervalOccurrence(
        {
          intervalMinutes: item.intervalMinutes,
          daysRule: item.intervalDays,
          windowStartMin: item.windowStartMin,
          windowEndMin: item.windowEndMin,
          anchorAt: item.anchorAt || now
        },
        now
      )
      db.run(
        `UPDATE reminders SET remind_at = ?, snooze_until = NULL, notified_at = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
        [nextAt, now, now, DEVICE_NAME, id]
      )
    } else {
      const nextDone = item.isDone ? 0 : 1
      db.run(
        `UPDATE reminders SET is_done = ?, done_at = ?, snooze_until = NULL, updated_at = ?, updated_by = ? WHERE id = ?`,
        [nextDone, nextDone ? now : null, now, DEVICE_NAME, id]
      )
    }
    await this.persistWorking(true)
    return this.rowToReminder(this.queryOne(db, `SELECT * FROM reminders WHERE id = ?`, [id])!)
  }

  public async snoozeReminder(id: string, minutes: number): Promise<ReminderSnoozeResult> {
    const db = await this.ensureOpen()
    const row = this.queryOne(db, `SELECT * FROM reminders WHERE id = ? LIMIT 1`, [id])
    if (!row) throw new Error('未找到提醒事项')
    const item = this.rowToReminder(row)
    const now = Date.now()
    const target = now + Math.max(1, minutes) * 60_000

    let effectiveAt: number | null = target
    let mergedIntoNext = false
    if (item.mode === 'interval' && item.intervalMinutes) {
      const res = computeIntervalSnoozeTarget(
        {
          remindAt: item.remindAt,
          intervalMinutes: item.intervalMinutes,
          intervalDays: item.intervalDays,
          windowStartMin: item.windowStartMin,
          windowEndMin: item.windowEndMin,
          anchorAt: item.anchorAt || now
        },
        minutes,
        now
      )
      effectiveAt = res.effectiveAt
      mergedIntoNext = res.mergedIntoNext
    }

    db.run(
      `UPDATE reminders SET snooze_until = ?, remind_at = COALESCE(remind_at, ?), updated_at = ?, updated_by = ? WHERE id = ?`,
      [effectiveAt, effectiveAt, now, DEVICE_NAME, id]
    )
    await this.persistWorking(true)
    const updated = this.rowToReminder(this.queryOne(db, `SELECT * FROM reminders WHERE id = ?`, [id])!)
    return {
      item: updated,
      mergedIntoNext,
      effectiveAt,
      message: `已推迟 ${minutes} 分钟再提醒`
    }
  }

  public async pauseReminder(id: string, paused: boolean): Promise<ReminderItem> {
    const db = await this.ensureOpen()
    const now = Date.now()
    db.run(`UPDATE reminders SET is_paused = ?, updated_at = ?, updated_by = ? WHERE id = ?`, [
      paused ? 1 : 0,
      now,
      DEVICE_NAME,
      id
    ])
    await this.persistWorking(true)
    return this.rowToReminder(this.queryOne(db, `SELECT * FROM reminders WHERE id = ?`, [id])!)
  }

  public async deleteReminder(id: string): Promise<void> {
    const db = await this.ensureOpen()
    const now = Date.now()
    db.run(`UPDATE reminders SET is_deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?`, [
      now,
      DEVICE_NAME,
      id
    ])
    await this.persistWorking(true)
  }

  private async checkDueRemindersInForeground(): Promise<void> {
    if (!this.db) return
    const items = await this.listReminders(false)
    const now = Date.now()
    const due: ReminderItem[] = []
    for (const r of items) {
      if (r.isPaused || !r.remindAt) continue
      const eff = r.snoozeUntil && r.snoozeUntil > r.remindAt ? r.snoozeUntil : r.remindAt
      if (eff <= now && (!r.notifiedAt || r.notifiedAt < eff)) {
        due.push(r)
        this.db.run(`UPDATE reminders SET notified_at = ? WHERE id = ?`, [now, r.id])
      }
    }
    if (due.length > 0) {
      await this.persistWorking(true)
      for (const fn of this.dueListeners) fn(due)
      // Optional Bark push from browser if configured
      const bark = loadDirectGitConfig()?.barkUrl?.trim()
      if (bark) {
        for (const item of due) {
          fetch(bark, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: `⏰ ${item.title}`,
              body: item.detail || 'MarkVault 到期提醒',
              group: 'MarkVault'
            })
          }).catch(() => {})
        }
      }
    }
  }

  /**
   * Bidirectional Git + 3-Way SQLite Sync directly between iPhone Browser and Gitee/GitHub!
   */
  public async syncNow(overrideCfg?: DirectGitConfig, forceFreshPull = false): Promise<SyncResult> {
    if (this.syncRunning) {
      return { ok: true, status: 'noop', message: '正在同步中，请稍候' }
    }
    const cfg = overrideCfg || loadDirectGitConfig()
    if (!cfg?.remoteUrl) {
      return { ok: false, status: 'error', message: '尚未配置 Gitee / GitHub 笔记仓库' }
    }
    if (!navigator.onLine) {
      return { ok: false, status: 'error', message: '当前处于离线状态' }
    }

    const startedAt = Date.now()
    this.syncRunning = true
    this.lastError = null
    this.emitStatus()

    try {
      const SQL = await this.getSql()
      const db = await this.ensureOpen()
      const client = new DirectGitClient(cfg)

      for (let attempt = 1; attempt <= 3; attempt++) {
        const index = await client.fetchVaultIndex()
        this.state.assetShaByPath = index.assetShaByPath

        // Upload any pending local camera/photo assets first
        const allCachedAssets = await idbGetAll<CachedAssetRecord>('assets')
        const pendingAssets = allCachedAssets.filter((a) => a.pendingUpload)
        for (const asset of pendingAssets) {
          if (!index.assetShaByPath[asset.relPath]) {
            const uploaded = await client.putFile({
              relPath: asset.relPath,
              bytes: new Uint8Array(asset.bytes),
              message: `chore(mobile): upload ${asset.relPath}`
            })
            if (uploaded.newSha) {
              this.state.assetShaByPath[asset.relPath] = uploaded.newSha
            }
          }
          await idbPut('assets', { ...asset, pendingUpload: false })
        }

        const remoteSha = index.sqliteBlobSha
        const localDirty = forceFreshPull ? false : this.state.dirty

        // Case 1: Already in sync
        if (remoteSha && remoteSha === this.state.remoteSha && !localDirty) {
          this.state.lastSyncedAt = Date.now()
          await idbPut('blobs', this.state, 'meta_state')
          this.pushLog({
            status: 'noop',
            commitHash: index.branchSha || null,
            changedNotes: 0,
            conflictCount: 0,
            message: '已是最新版本',
            durationMs: Date.now() - startedAt,
            syncedAt: Date.now()
          })
          return { ok: true, status: 'noop', message: '已是最新版本' }
        }

        // Case 2: Remote has changes, local has NO edits (or initial fresh pull) -> Fast-forward pull!
        if (remoteSha && (!localDirty || forceFreshPull)) {
          const remoteBytes = await client.downloadBlob(remoteSha)
          const probe = new SQL.Database(remoteBytes)
          const integrity = verifyBrowserSqliteIntegrity(probe)
          if (!integrity.ok) {
            probe.close()
            throw new Error(`远端数据库完整性校验失败：${integrity.detail}`)
          }
          ensureBrowserSchemaCompatible(probe)
          const cleanBytes = probe.export()
          this.db?.close()
          this.db = probe

          this.state.remoteSha = remoteSha
          this.state.dirty = false
          this.state.lastSyncedAt = Date.now()
          await idbPut('blobs', cleanBytes, 'working_db')
          await idbPut('blobs', cleanBytes, 'base_db')
          await idbPut('blobs', this.state, 'meta_state')

          const msg = forceFreshPull ? '已拉取最新远程笔记库' : '已同步远程最新变更'
          this.pushLog({
            status: 'success',
            commitHash: index.branchSha || null,
            changedNotes: 0,
            conflictCount: 0,
            message: msg,
            durationMs: Date.now() - startedAt,
            syncedAt: Date.now()
          })
          this.emitReload()
          return { ok: true, status: 'success', message: msg }
        }

        // Case 3: Local has edits; merge if remote also changed!
        let bytesToPush = db.export()
        let mergeStatus: SyncResult['status'] = 'success'
        let conflictCount = 0
        let mergedNoteCount = 0

        if (remoteSha && remoteSha !== this.state.remoteSha) {
          const remoteBytes = await client.downloadBlob(remoteSha)
          const baseBytes = (await idbGet<Uint8Array>('blobs', 'base_db')) || null
          const merged = mergeBrowserSqlite(SQL, {
            localBytes: bytesToPush,
            remoteBytes,
            baseBytes,
            deviceName: DEVICE_NAME
          })
          bytesToPush = merged.mergedBytes
          conflictCount = merged.report.conflictCopiesCreated
          mergedNoteCount = merged.report.insertedNotes + merged.report.updatedNotes
          mergeStatus = conflictCount > 0 ? 'conflict_copies' : 'merged'

          const nextDb = new SQL.Database(bytesToPush)
          ensureBrowserSchemaCompatible(nextDb)
          this.db?.close()
          this.db = nextDb
        }

        try {
          const pushed = await client.putFile({
            relPath: 'data/notes.sqlite',
            bytes: bytesToPush,
            existingSha: remoteSha,
            message: `sync(mobile): update notes.sqlite (${new Date().toISOString()})`
          })

          this.state.remoteSha = pushed.newSha || remoteSha
          this.state.dirty = false
          this.state.lastSyncedAt = Date.now()
          await idbPut('blobs', bytesToPush, 'working_db')
          await idbPut('blobs', bytesToPush, 'base_db')
          await idbPut('blobs', this.state, 'meta_state')

          const msg =
            conflictCount > 0
              ? `已合并并推送（保留 ${conflictCount} 份冲突副本）`
              : mergeStatus === 'merged'
                ? `已三方合并并推送（同步 ${mergedNoteCount} 篇远程更新）`
                : '已将手机端修改推送到远程仓库'

          this.pushLog({
            status: mergeStatus,
            commitHash: pushed.commitSha,
            changedNotes: mergedNoteCount,
            conflictCount,
            message: msg,
            durationMs: Date.now() - startedAt,
            syncedAt: Date.now()
          })
          this.emitReload()
          return { ok: true, status: mergeStatus, message: msg }
        } catch (pushErr) {
          if (pushErr instanceof GitRemoteConflictError && attempt < 3) {
            continue
          }
          throw pushErr
        }
      }

      throw new Error('同步冲突重试次数超出上限，请稍后手动重试')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.lastError = msg
      this.pushLog({
        status: 'error',
        commitHash: null,
        changedNotes: 0,
        conflictCount: 0,
        message: msg,
        durationMs: Date.now() - startedAt,
        syncedAt: Date.now()
      })
      await idbPut('blobs', this.state, 'meta_state').catch(() => {})
      return { ok: false, status: 'error', message: msg }
    } finally {
      this.syncRunning = false
      this.emitStatus()
    }
  }

  public async resetAndDisconnect(): Promise<void> {
    if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer)
    if (this.periodicTimer) clearInterval(this.periodicTimer)
    if (this.reminderTimer) clearInterval(this.reminderTimer)
    for (const url of this.assetObjectUrls.values()) URL.revokeObjectURL(url)
    this.assetObjectUrls.clear()
    this.db?.close()
    this.db = null
    this.state = {
      remoteSha: null,
      dirty: false,
      lastSyncedAt: null,
      assetShaByPath: {},
      syncLogs: []
    }
    this.lastError = null
    saveDirectGitConfig(null)
    await idbClearAll()
  }
}

export const browserDirectVault = new BrowserDirectVault()
