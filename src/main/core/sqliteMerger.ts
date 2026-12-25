/**
 * SQLite 数据库行级三方合并（3-Way Merge）与冲突检测核心引擎。
 * 作者：Xuesong Tang
 */
import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { ulid } from 'ulid'
import type { MergeReport } from '../../shared/types'
import {
  assertSchemaVersionCompatible,
  CURRENT_SCHEMA_VERSION,
  isPurgedNote,
  MAIN_DB_SCHEMA_SQL,
  runSchemaMigrations
} from './schema'
import { sha256String } from './pathUtils'
import { SyncIntegrityError } from '../sync/errors'

interface RawFolder {
  id: string
  name: string
  parent_id: string | null
  sort_order: number
  is_deleted: number
  created_at: number
  updated_at: number
  updated_by: string
}

interface RawNote {
  id: string
  folder_id: string | null
  title: string
  content_md: string
  summary: string
  content_hash: string
  revision: number
  word_count: number
  is_pinned: number
  is_favorite: number
  is_locked?: number
  note_kind?: string
  sort_order?: number | null
  is_conflict_copy: number
  conflict_source_id: string | null
  is_deleted: number
  deleted_at: number | null
  created_at: number
  updated_at: number
  updated_by: string
}

interface RawTag {
  id: string
  name: string
  color: string
  is_deleted: number
  updated_at: number
}

interface RawNoteTag {
  note_id: string
  tag_id: string
  is_deleted: number
  updated_at: number
}

interface RawAttachment {
  id: string
  rel_path: string
  original_name: string
  sha256: string
  mime_type: string
  size_bytes: number
  is_deleted: number
  created_at: number
  updated_at: number
}

interface RawNoteAttachment {
  note_id: string
  attachment_id: string
  is_deleted: number
  updated_at: number
}

interface RawReminder {
  id: string
  title: string
  detail: string
  note_id: string | null
  mode?: string | null
  remind_at: number | null
  repeat_rule: string
  interval_minutes?: number | null
  interval_days?: string | null
  window_start_min?: number | null
  window_end_min?: number | null
  anchor_at?: number | null
  is_paused?: number | null
  snooze_until?: number | null
  snooze_for_occurrence?: number | null
  schedule_version?: number | null
  last_fired_occurrence?: number | null
  priority: number
  sort_order?: number | null
  is_done: number
  done_at: number | null
  notified_at: number | null
  is_deleted: number
  created_at: number
  updated_at: number
  updated_by: string
}

function reminderPlanEquals(a: RawReminder, b: RawReminder): boolean {
  // Interval delivery moves remind_at locally. The anchor and schedule version
  // describe the actual plan; snoozes and notification receipts are per device.
  return a.title === b.title && a.detail === b.detail && a.note_id === b.note_id &&
    a.priority === b.priority && a.is_deleted === b.is_deleted &&
    a.is_done === b.is_done && a.done_at === b.done_at &&
    a.mode === b.mode && (a.mode === 'interval' || a.remind_at === b.remind_at) &&
    a.repeat_rule === b.repeat_rule && a.interval_minutes === b.interval_minutes &&
    a.interval_days === b.interval_days && a.window_start_min === b.window_start_min &&
    a.window_end_min === b.window_end_min && a.anchor_at === b.anchor_at &&
    a.is_paused === b.is_paused && a.schedule_version === b.schedule_version
}

function chooseReminderPlan(l: RawReminder, r: RawReminder, base?: RawReminder): RawReminder {
  // Earlier builds stamped a reorder as a business edit. A known sort-only
  // change must not defeat the other side's actual change, even with clock skew.
  if (base) {
    const moved = (item: RawReminder) => item.sort_order != null && item.sort_order !== base.sort_order
    if (moved(l) && reminderPlanEquals(l, base) && !reminderPlanEquals(r, base)) return r
    if (moved(r) && reminderPlanEquals(r, base) && !reminderPlanEquals(l, base)) return l
  }
  if (l.updated_at !== r.updated_at) return r.updated_at > l.updated_at ? r : l
  return (r.schedule_version ?? 1) > (l.schedule_version ?? 1) ? r : l
}

// Concurrent incompatible moves must pick one permutation for the whole list.
// Break ties by the first conflicting ID, independent of merge direction.
function conflictingOrderWinner<T extends { sort_order?: number | null }>(
  local: Map<string, T>,
  remote: Map<string, T>,
  base: Map<string, T>,
  ids?: Iterable<string>
): 'local' | 'remote' | undefined {
  let firstId: string | undefined
  let winner: 'local' | 'remote' | undefined
  const iter = ids ?? local.keys()
  for (const id of iter) {
    const l = local.get(id)?.sort_order
    const r = remote.get(id)?.sort_order
    const b = base.get(id)?.sort_order
    if (l == null || r == null || l === r || l === b || r === b) continue
    if (firstId === undefined || id < firstId) {
      firstId = id
      winner = l < r ? 'local' : 'remote'
    }
  }
  return winner
}

function formatConflictStamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function hasTable(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
    .get(tableName)
  return row !== undefined
}

function hasColumn(db: Database.Database, tableName: string, columnName: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>
  return cols.some((c) => c.name === columnName)
}

/**
 * A v0.2.3 merge rebuilds reminders without sort_order. Recover only the lost
 * column from a verified ancestor, only on the extracted temporary snapshot.
 */
export async function recoverLegacyReminderOrder(
  incomingTmp: string,
  findSource: () => Promise<string | null>
): Promise<boolean> {
  const incoming = new Database(incomingTmp, { fileMustExist: true })
  try {
    incoming.pragma('trusted_schema = OFF')
    assertSchemaVersionCompatible(incoming, '远端数据库')
    if (!hasTable(incoming, 'reminders') || hasColumn(incoming, 'reminders', 'sort_order')) return false
    if (!hasTable(incoming, 'app_meta')) return false
    const sourcePath = await findSource()
    if (!sourcePath) return false
    const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
    try {
      source.pragma('trusted_schema = OFF')
      assertSchemaVersionCompatible(source, '历史数据库')
      if (!hasColumn(source, 'reminders', 'sort_order')) return false
      const ranks = source.prepare('SELECT id, sort_order FROM reminders WHERE sort_order IS NOT NULL')
        .all() as Array<{ id: string; sort_order: number }>
      if (!ranks.length) return false
      const existing = incoming.prepare('SELECT 1 FROM reminders WHERE id = ?')
      if (!ranks.some(row => existing.get(row.id))) return false
      return incoming.transaction(() => {
        runSchemaMigrations(incoming, '远端临时副本')
        const update = incoming.prepare('UPDATE reminders SET sort_order = ? WHERE id = ?')
        for (const row of ranks) update.run(row.sort_order, row.id)
        const version = Math.max(readDataVersion(source, 'ancestor'), readDataVersion(incoming, 'remote')) + 1
        incoming.prepare(
          "UPDATE app_meta SET value = ?, updated_at = ? WHERE key IN ('data_version', 'last_snapshot_version')"
        ).run(String(version), Date.now())
        return true
      })()
    } finally {
      source.close()
    }
  } finally {
    incoming.close()
  }
}

function buildNoteMetaSql(db: Database.Database): string {
  const hasLocked = hasColumn(db, 'notes', 'is_locked')
  const hasNoteKind = hasColumn(db, 'notes', 'note_kind')
  const hasSortOrder = hasColumn(db, 'notes', 'sort_order')
  return `SELECT id, folder_id, title, content_hash, revision, is_pinned, is_favorite, ${
    hasLocked ? 'is_locked' : '0 AS is_locked'
  }, ${hasNoteKind ? `COALESCE(note_kind, 'standard') AS note_kind` : `'standard' AS note_kind`}, ${
    hasSortOrder ? 'sort_order' : 'NULL AS sort_order'
  }, is_deleted, deleted_at, updated_at, updated_by FROM notes`
}

function mergeField3Way<T>(
  localVal: T,
  remoteVal: T,
  baseVal: T | undefined,
  hasBase: boolean,
  preferRemote: boolean
): T {
  if (localVal === remoteVal) return localVal
  if (hasBase) {
    const localChanged = localVal !== baseVal
    const remoteChanged = remoteVal !== baseVal
    if (localChanged && !remoteChanged) return localVal
    if (!localChanged && remoteChanged) return remoteVal
  }
  return preferRemote ? remoteVal : localVal
}

function readRequiredAll<T>(db: Database.Database, sql: string, label: string): T[] {
  try {
    return db.prepare(sql).all() as T[]
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new SyncIntegrityError(`读取合并源数据失败 (${label}): ${detail}`)
  }
}

function readOptionalTableAll<T>(
  db: Database.Database,
  tableName: string,
  sql: string,
  label: string
): T[] {
  try {
    if (!hasTable(db, tableName)) return []
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new SyncIntegrityError(`检查合并源表结构失败 (${label}): ${detail}`)
  }
  return readRequiredAll<T>(db, sql, label)
}

function readDataVersion(db: Database.Database, label: string): number {
  try {
    if (!hasTable(db, 'app_meta')) return 1
    const row = db.prepare(`SELECT value FROM app_meta WHERE key = 'data_version'`).get() as
      | { value: string }
      | undefined
    return row ? parseInt(row.value, 10) || 1 : 1
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new SyncIntegrityError(`读取合并源版本号失败 (${label}): ${detail}`)
  }
}

/**
 * Application-level 3-way row-level SQLite merger for MarkVault.
 * Solves Git's binary merge conflict on data/notes.sqlite with ZERO data loss:
 * - Edits to different notes across two computers merge cleanly and automatically.
 * - Concurrent edits to the same note keep the newest version in-place and preserve
 *   the competing edit as a conflict copy note tagged with device name & timestamp.
 */
export function mergeSqliteDatabases(params: {
  localDbPath: string
  remoteDbPath: string
  baseDbPath?: string | null
  outputDbPath: string
}): MergeReport {
  const { localDbPath, remoteDbPath, baseDbPath, outputDbPath } = params

  const localDb = new Database(localDbPath, { readonly: true })
  const remoteDb = new Database(remoteDbPath, { readonly: true })
  const baseDb =
    baseDbPath && fs.existsSync(baseDbPath)
      ? new Database(baseDbPath, { readonly: true })
      : null

  let outDbToClose: Database.Database | null = null
  const report: MergeReport = {
    insertedNotes: 0,
    updatedNotes: 0,
    conflictCopiesCreated: 0,
    mergedFolders: 0,
    mergedTags: 0,
    mergedAttachments: 0,
    conflictNoteTitles: []
  }

  try {
    // Reject higher-version databases BEFORE mutating/merging so newer fields & tables are never silently dropped
    assertSchemaVersionCompatible(localDb, '本地数据库')
    assertSchemaVersionCompatible(remoteDb, '远端数据库')
    if (baseDb) {
      assertSchemaVersionCompatible(baseDb, '基线数据库')
    }

    fs.mkdirSync(path.dirname(outputDbPath), { recursive: true })
    if (fs.existsSync(outputDbPath)) {
      fs.unlinkSync(outputDbPath)
    }
    const outDb = new Database(outputDbPath)
    outDbToClose = outDb

    // Cap SQLite page caches during merge & disable fsync on disposable temp output DB
    localDb.pragma('cache_size = -4000')
    remoteDb.pragma('cache_size = -4000')
    baseDb?.pragma('cache_size = -2000')
    outDb.pragma('journal_mode = DELETE') // Keep output file single-file clean for Git
    outDb.pragma('synchronous = OFF')
    outDb.pragma('cache_size = -4000')
    outDb.pragma('temp_store = FILE')
    outDb.pragma('foreign_keys = OFF')
    outDb.exec(MAIN_DB_SCHEMA_SQL)

    const now = Date.now()

    // 1. Merge folders (field-level 3-way merge; sort_order conflicts resolved per parent group)
    const localFolders = new Map(
      readRequiredAll<RawFolder>(localDb, `SELECT * FROM folders`, 'local.folders').map((r) => [r.id, r])
    )
    const remoteFolders = new Map(
      readRequiredAll<RawFolder>(remoteDb, `SELECT * FROM folders`, 'remote.folders').map((r) => [r.id, r])
    )
    const baseFolders = new Map(
      baseDb
        ? readRequiredAll<RawFolder>(baseDb, `SELECT * FROM folders`, 'base.folders').map((r) => [r.id, r])
        : []
    )
    const allFolderIds = new Set([...localFolders.keys(), ...remoteFolders.keys()])
    const folderMergedParent = new Map<string, string | null>()
    const folderIdsByParent = new Map<string, string[]>()
    for (const id of allFolderIds) {
      const l = localFolders.get(id)
      const r = remoteFolders.get(id)
      if (!l || !r) continue
      const b = baseFolders.get(id)
      const preferRemote = r.updated_at >= l.updated_at
      const mergedParentId = mergeField3Way(l.parent_id, r.parent_id, b?.parent_id, Boolean(b), preferRemote)
      folderMergedParent.set(id, mergedParentId)
      const key = mergedParentId ?? '\u0000root'
      const group = folderIdsByParent.get(key)
      if (group) group.push(id)
      else folderIdsByParent.set(key, [id])
    }
    const folderOrderWinnerByParent = new Map<string, 'local' | 'remote' | undefined>()
    for (const [key, ids] of folderIdsByParent) {
      folderOrderWinnerByParent.set(key, conflictingOrderWinner(localFolders, remoteFolders, baseFolders, ids))
    }

    const mergedFolders: RawFolder[] = []
    for (const id of allFolderIds) {
      const l = localFolders.get(id)
      const r = remoteFolders.get(id)
      const b = baseFolders.get(id)
      if (l && !r) {
        mergedFolders.push(l)
      } else if (!l && r) {
        mergedFolders.push(r)
        report.mergedFolders++
      } else if (l && r) {
        const hasBase = Boolean(b)
        const preferRemote = r.updated_at >= l.updated_at
        const mergedParentId = folderMergedParent.get(id) ?? null
        const mergedName = mergeField3Way(l.name, r.name, b?.name, hasBase, preferRemote)
        const mergedIsDeleted = mergeField3Way(l.is_deleted, r.is_deleted, b?.is_deleted, hasBase, preferRemote)
        const orderWinner = folderOrderWinnerByParent.get(mergedParentId ?? '\u0000root')
        const mergedSortOrder = orderWinner
          ? (orderWinner === 'local' ? l.sort_order : r.sort_order)
          : mergeField3Way(l.sort_order, r.sort_order, b?.sort_order, hasBase, preferRemote)
        const mergedUpdatedAt = Math.max(l.updated_at, r.updated_at)
        const mergedUpdatedBy = preferRemote ? r.updated_by : l.updated_by
        const mergedCreatedAt = Math.min(l.created_at, r.created_at)
        mergedFolders.push({
          id,
          name: mergedName,
          parent_id: mergedParentId,
          sort_order: mergedSortOrder,
          is_deleted: mergedIsDeleted,
          created_at: mergedCreatedAt,
          updated_at: mergedUpdatedAt,
          updated_by: mergedUpdatedBy
        })
        if (
          mergedName !== l.name ||
          mergedParentId !== l.parent_id ||
          mergedSortOrder !== l.sort_order ||
          mergedIsDeleted !== l.is_deleted ||
          mergedUpdatedAt > l.updated_at
        ) {
          report.mergedFolders++
        }
      }
    }

    // 2. Merge tags (by id + deduplicate identical case-insensitive names created offline)
    const localTags = new Map(
      readRequiredAll<RawTag>(localDb, `SELECT * FROM tags`, 'local.tags').map((r) => [r.id, r])
    )
    const remoteTags = new Map(
      readRequiredAll<RawTag>(remoteDb, `SELECT * FROM tags`, 'remote.tags').map((r) => [r.id, r])
    )
    const rawMergedTags = new Map<string, RawTag>()
    for (const id of new Set([...localTags.keys(), ...remoteTags.keys()])) {
      const l = localTags.get(id)
      const r = remoteTags.get(id)
      if (l && !r) rawMergedTags.set(id, l)
      else if (!l && r) {
        rawMergedTags.set(id, r)
        report.mergedTags++
      } else if (l && r) {
        rawMergedTags.set(id, r.updated_at >= l.updated_at ? r : l)
      }
    }

    // Deduplicate active tags with the same lowercase name
    const tagIdRemap = new Map<string, string>()
    const canonicalByName = new Map<string, RawTag>()
    const finalTags: RawTag[] = []
    const sortedTagList = Array.from(rawMergedTags.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    )
    for (const tag of sortedTagList) {
      if (tag.is_deleted) {
        finalTags.push(tag)
        continue
      }
      const key = tag.name.trim().toLowerCase()
      const existing = canonicalByName.get(key)
      if (!existing) {
        canonicalByName.set(key, tag)
        finalTags.push(tag)
      } else {
        tagIdRemap.set(tag.id, existing.id)
      }
    }

    // 3. Merge attachments (deduplicate by sha256 & rel_path so UNIQUE never fails)
    const localAtts = readRequiredAll<RawAttachment>(localDb, `SELECT * FROM attachments`, 'local.attachments')
    const remoteAtts = readRequiredAll<RawAttachment>(remoteDb, `SELECT * FROM attachments`, 'remote.attachments')
    const attIdRemap = new Map<string, string>()
    const attBySha = new Map<string, RawAttachment>()
    const attByPath = new Map<string, RawAttachment>()

    const considerAttachment = (att: RawAttachment, isRemote: boolean): void => {
      const bySha = attBySha.get(att.sha256)
      const byPath = attByPath.get(att.rel_path)
      const existing = bySha || byPath
      if (!existing) {
        attBySha.set(att.sha256, att)
        attByPath.set(att.rel_path, att)
        if (isRemote) report.mergedAttachments++
      } else {
        // Keep the canonical id; prefer non-deleted if one side resurrected it
        if (att.id !== existing.id) {
          attIdRemap.set(att.id, existing.id)
        }
        if (att.updated_at > existing.updated_at) {
          const updated: RawAttachment = {
            ...existing,
            is_deleted: att.is_deleted,
            updated_at: att.updated_at
          }
          attBySha.set(existing.sha256, updated)
          attByPath.set(existing.rel_path, updated)
        }
      }
    }

    for (const att of localAtts) considerAttachment(att, false)
    for (const att of remoteAtts) considerAttachment(att, true)
    const finalAttachments = Array.from(attBySha.values())

    // 4. Merge notes (field-level 3-way merge + conservative lock preservation + conflict copy preservation!)
    // Read only lightweight metadata columns during diff so full content_md blobs are NEVER
    // loaded into 3-4 simultaneous JS Maps (fetches content_md on-demand only on true 2-sided content edits).
    interface NoteMergeMeta {
      id: string
      folder_id: string | null
      title: string
      content_hash: string
      revision: number
      is_pinned: number
      is_favorite: number
      is_locked: number
      note_kind: string
      sort_order: number | null
      is_deleted: number
      deleted_at: number | null
      updated_at: number
      updated_by: string
    }
    interface NoteFieldOverrides {
      folderId?: string | null
      title?: string
      contentHash?: string
      isPinned?: number
      isFavorite?: number
      isLocked?: number
      noteKind?: string
      sortOrder?: number | null
      revision?: number
      updatedAt?: number
    }
    type NoteWritePlan =
      | {
          kind: 'copy'
          source: 'local' | 'remote'
          id: string
          overrides?: NoteFieldOverrides
        }
      | {
          kind: 'conflict_copy'
          source: 'local' | 'remote'
          sourceId: string
          conflictId: string
          conflictTitle: string
          winnerId: string
          overrideFolderId?: string | null
          overrideIsFavorite?: number
          overrideIsLocked?: number
          overrideNoteKind?: string
        }

    const mergeNoteKind3Way = (
      l: NoteMergeMeta,
      r: NoteMergeMeta,
      b: NoteMergeMeta | undefined
    ): 'standard' | 'secret' => {
      const lSecret = l.note_kind === 'secret'
      const rSecret = r.note_kind === 'secret'
      if (lSecret === rSecret) return lSecret ? 'secret' : 'standard'
      if (b) {
        const bSecret = b.note_kind === 'secret'
        // Conservative security merge: once marked secret on either side, preserve secret.
        if (!bSecret) return 'secret'
        const secretSide = lSecret ? l : r
        if (secretSide.content_hash !== b.content_hash || secretSide.title !== b.title) {
          return 'secret'
        }
        return 'standard'
      }
      return 'secret'
    }

    const mergeLocked3Way = (
      l: NoteMergeMeta,
      r: NoteMergeMeta,
      b: NoteMergeMeta | undefined
    ): number => {
      const lLocked = l.is_locked ? 1 : 0
      const rLocked = r.is_locked ? 1 : 0
      if (lLocked === rLocked) return lLocked
      if (b) {
        const bLocked = b.is_locked ? 1 : 0
        // If base was unlocked and either side added a lock, ALWAYS preserve the lock.
        if (bLocked === 0) return 1
        // Base was locked and one side unlocked it: stay conservative (keep locked) if the still-locked
        // side concurrently edited the note's title or content, preventing unintended plaintext exposure.
        const lockedSide = lLocked === 1 ? l : r
        if (lockedSide.content_hash !== b.content_hash || lockedSide.title !== b.title) {
          return 1
        }
        return 0
      }
      // Without a common base (2-way merge), prefer staying locked (vault-wide clearLockPassword
      // still unlocks all notes via the winningLockHash invariant at the end of writeTx).
      return 1
    }

    const localNotes = new Map(
      readRequiredAll<NoteMergeMeta>(localDb, buildNoteMetaSql(localDb), 'local.notes').map((r) => [
        r.id,
        r
      ])
    )
    const remoteNotes = new Map(
      readRequiredAll<NoteMergeMeta>(remoteDb, buildNoteMetaSql(remoteDb), 'remote.notes').map(
        (r) => [r.id, r]
      )
    )
    const baseNotes = new Map(
      baseDb
        ? readRequiredAll<NoteMergeMeta>(baseDb, buildNoteMetaSql(baseDb), 'base.notes').map(
            (r) => [r.id, r]
          )
        : []
    )

    const selLocalBody = localDb.prepare(`SELECT content_md FROM notes WHERE id = ?`)
    const selRemoteBody = remoteDb.prepare(`SELECT content_md FROM notes WHERE id = ?`)
    const selBaseBody = baseDb ? baseDb.prepare(`SELECT content_md FROM notes WHERE id = ?`) : null

    const noteWritePlans: NoteWritePlan[] = []
    // Track conflict copy cloning so we can copy note_tags & note_attachments too
    const conflictCopySourceMap = new Map<string, string>() // newConflictId -> originalNoteId

    const allNoteIds = new Set([...localNotes.keys(), ...remoteNotes.keys()])
    const noteMergedFolder = new Map<string, string | null>()
    const noteIdsByFolder = new Map<string, string[]>()
    for (const id of allNoteIds) {
      const l = localNotes.get(id)
      const r = remoteNotes.get(id)
      if (!l || !r) continue
      const b = baseNotes.get(id)
      const preferRemote = r.updated_at >= l.updated_at
      const mergedFolderId = mergeField3Way(l.folder_id, r.folder_id, b?.folder_id, Boolean(b), preferRemote)
      noteMergedFolder.set(id, mergedFolderId)
      const key = mergedFolderId ?? '\u0000root'
      const group = noteIdsByFolder.get(key)
      if (group) group.push(id)
      else noteIdsByFolder.set(key, [id])
    }
    const noteOrderWinnerByFolder = new Map<string, 'local' | 'remote' | undefined>()
    for (const [key, ids] of noteIdsByFolder) {
      noteOrderWinnerByFolder.set(key, conflictingOrderWinner(localNotes, remoteNotes, baseNotes, ids))
    }

    for (const id of allNoteIds) {
      const l = localNotes.get(id)
      const r = remoteNotes.get(id)
      const b = baseNotes.get(id)

      if (l && !r) {
        noteWritePlans.push({ kind: 'copy', source: 'local', id })
        continue
      }
      if (!l && r) {
        noteWritePlans.push({ kind: 'copy', source: 'remote', id })
        if (!r.is_deleted) report.insertedNotes++
        continue
      }
      if (!l || !r) continue

      if (l.is_deleted && r.is_deleted && isPurgedNote(l) !== isPurgedNote(r)) {
        // A newer trash timestamp must not bring a permanently cleared note back into the trash.
        noteWritePlans.push({ kind: 'copy', source: isPurgedNote(l) ? 'local' : 'remote', id })
        if (!isPurgedNote(l)) report.updatedNotes++
        continue
      }

      const preferRemote = r.updated_at >= l.updated_at
      const hasBase = Boolean(b)
      const mergedFolderId = noteMergedFolder.get(id) ?? null
      const mergedIsPinned = mergeField3Way(
        l.is_pinned,
        r.is_pinned,
        b?.is_pinned,
        hasBase,
        preferRemote
      )
      const mergedIsFavorite = mergeField3Way(
        l.is_favorite,
        r.is_favorite,
        b?.is_favorite,
        hasBase,
        preferRemote
      )
      const mergedIsLocked = mergeLocked3Way(l, r, b)
      const mergedNoteKind = mergeNoteKind3Way(l, r, b)
      const localRank = l.sort_order ?? null
      const remoteRank = r.sort_order ?? null
      const noteOrderWinner = noteOrderWinnerByFolder.get(mergedFolderId ?? '\u0000root')
      // Legacy clients lack sort_order; absence is never an explicit reset.
      const mergedSortOrder =
        localRank == null || remoteRank == null
          ? localRank ?? remoteRank ?? b?.sort_order ?? null
          : noteOrderWinner
            ? noteOrderWinner === 'local'
              ? localRank
              : remoteRank
            : mergeField3Way(localRank, remoteRank, b?.sort_order ?? undefined, hasBase, false)

      const metaOverrides: NoteFieldOverrides = {
        folderId: mergedFolderId,
        isPinned: mergedIsPinned,
        isFavorite: mergedIsFavorite,
        isLocked: mergedIsLocked,
        noteKind: mergedNoteKind,
        sortOrder: mergedSortOrder
      }

      const metaDiffersFrom = (row: NoteMergeMeta): boolean =>
        row.folder_id !== mergedFolderId ||
        row.is_pinned !== mergedIsPinned ||
        row.is_favorite !== mergedIsFavorite ||
        (row.is_locked ? 1 : 0) !== mergedIsLocked ||
        (row.note_kind === 'secret' ? 'secret' : 'standard') !== mergedNoteKind
      const sortOrderDiffersFrom = (row: NoteMergeMeta): boolean =>
        (row.sort_order ?? null) !== (mergedSortOrder ?? null)

      const sameContent = l.content_hash === r.content_hash
      const sameDeleted = l.is_deleted === r.is_deleted

      if (sameContent && sameDeleted) {
        const source: 'local' | 'remote' = preferRemote ? 'remote' : 'local'
        const localChanged = metaDiffersFrom(l)
        const remoteChanged = metaDiffersFrom(r)
        noteWritePlans.push({
          kind: 'copy',
          source,
          id,
          overrides: {
            ...metaOverrides,
            updatedAt: localChanged || remoteChanged ? Math.max(l.updated_at, r.updated_at) : undefined
          }
        })
        if (localChanged || sortOrderDiffersFrom(l)) report.updatedNotes++
        continue
      }

      if (b) {
        const localChangedContent = l.content_hash !== b.content_hash || l.is_deleted !== b.is_deleted
        const remoteChangedContent = r.content_hash !== b.content_hash || r.is_deleted !== b.is_deleted

        if (!localChangedContent && remoteChangedContent) {
          const mergedExtraFromLocal = metaDiffersFrom(r)
          noteWritePlans.push({
            kind: 'copy',
            source: 'remote',
            id,
            overrides: {
              ...metaOverrides,
              ...(mergedExtraFromLocal
                ? {
                    revision: Math.max(l.revision, r.revision) + 1,
                    updatedAt: Math.max(l.updated_at, r.updated_at)
                  }
                : {})
            }
          })
          report.updatedNotes++
          continue
        }
        if (localChangedContent && !remoteChangedContent) {
          const mergedExtraFromRemote = metaDiffersFrom(l)
          noteWritePlans.push({
            kind: 'copy',
            source: 'local',
            id,
            overrides: {
              ...metaOverrides,
              ...(mergedExtraFromRemote
                ? {
                    revision: Math.max(l.revision, r.revision) + 1,
                    updatedAt: Math.max(l.updated_at, r.updated_at)
                  }
                : {})
            }
          })
          if (mergedExtraFromRemote) report.updatedNotes++
          continue
        }
      }

      // True concurrent conflict between local and remote!
      // Special case: one side deleted while the other side edited -> preserve the live edited note!
      if (l.is_deleted !== r.is_deleted) {
        noteWritePlans.push({
          kind: 'copy',
          source: l.is_deleted ? 'remote' : 'local',
          id,
          overrides: {
            ...metaOverrides,
            revision: Math.max(l.revision, r.revision) + 1,
            updatedAt: Math.max(l.updated_at, r.updated_at, now)
          }
        })
        if (l.is_deleted) report.updatedNotes++
        continue
      }

      // Both sides deleted -> keep newer tombstone with merged metadata
      if (l.is_deleted && r.is_deleted) {
        noteWritePlans.push({
          kind: 'copy',
          source: preferRemote ? 'remote' : 'local',
          id,
          overrides: {
            ...metaOverrides,
            updatedAt: Math.max(l.updated_at, r.updated_at)
          }
        })
        continue
      }

      // Both sides actively edited title/content: check if title and body edits are disjoint in 3-way merge
      if (b && selBaseBody) {
        const lBodyRow = selLocalBody.get(id) as { content_md: string } | undefined
        const rBodyRow = selRemoteBody.get(id) as { content_md: string } | undefined
        const bBodyRow = selBaseBody.get(id) as { content_md: string } | undefined
        if (lBodyRow && rBodyRow && bBodyRow) {
          const localChangedTitle = l.title !== b.title
          const remoteChangedTitle = r.title !== b.title
          const localChangedBody = lBodyRow.content_md !== bBodyRow.content_md
          const remoteChangedBody = rBodyRow.content_md !== bBodyRow.content_md

          if (localChangedTitle && !localChangedBody && !remoteChangedTitle && remoteChangedBody) {
            const mergedTitle = l.title
            noteWritePlans.push({
              kind: 'copy',
              source: 'remote',
              id,
              overrides: {
                ...metaOverrides,
                title: mergedTitle,
                contentHash: sha256String(`${mergedTitle}\n${rBodyRow.content_md}`),
                revision: Math.max(l.revision, r.revision) + 1,
                updatedAt: Math.max(l.updated_at, r.updated_at)
              }
            })
            report.updatedNotes++
            continue
          }
          if (!localChangedTitle && localChangedBody && remoteChangedTitle && !remoteChangedBody) {
            const mergedTitle = r.title
            noteWritePlans.push({
              kind: 'copy',
              source: 'local',
              id,
              overrides: {
                ...metaOverrides,
                title: mergedTitle,
                contentHash: sha256String(`${mergedTitle}\n${lBodyRow.content_md}`),
                revision: Math.max(l.revision, r.revision) + 1,
                updatedAt: Math.max(l.updated_at, r.updated_at)
              }
            })
            report.updatedNotes++
            continue
          }
          if (!localChangedBody && !remoteChangedBody) {
            const winningTitle = preferRemote ? r.title : l.title
            const source: 'local' | 'remote' = preferRemote ? 'remote' : 'local'
            noteWritePlans.push({
              kind: 'copy',
              source,
              id,
              overrides: {
                ...metaOverrides,
                title: winningTitle,
                contentHash: sha256String(`${winningTitle}\n${lBodyRow.content_md}`),
                revision: Math.max(l.revision, r.revision) + 1,
                updatedAt: Math.max(l.updated_at, r.updated_at)
              }
            })
            if (winningTitle !== l.title || metaDiffersFrom(l)) {
              report.updatedNotes++
            }
            continue
          }
        }
      }

      // Both sides actively edited body differently -> keep newest in-place + create conflict copy for the other!
      const localWins = l.updated_at >= r.updated_at
      const winner = localWins ? l : r
      const loser = localWins ? r : l

      noteWritePlans.push({
        kind: 'copy',
        source: localWins ? 'local' : 'remote',
        id: winner.id,
        overrides: {
          ...metaOverrides,
          revision: Math.max(l.revision, r.revision) + 1,
          updatedAt: Math.max(l.updated_at, r.updated_at)
        }
      })

      const conflictId = ulid()
      const deviceTag = loser.updated_by ? loser.updated_by : localWins ? '远端' : '本机'
      const conflictTitle = `${loser.title} [冲突副本 - ${deviceTag} ${formatConflictStamp(loser.updated_at)}]`
      noteWritePlans.push({
        kind: 'conflict_copy',
        source: localWins ? 'remote' : 'local',
        sourceId: loser.id,
        conflictId,
        conflictTitle,
        winnerId: winner.id,
        overrideFolderId: mergedFolderId,
        overrideIsFavorite: mergedIsFavorite,
        overrideIsLocked: mergedIsLocked,
        overrideNoteKind: mergedNoteKind
      })
      conflictCopySourceMap.set(conflictId, winner.id)
      report.conflictCopiesCreated++
      report.conflictNoteTitles.push(conflictTitle)
    }
    localNotes.clear()
    remoteNotes.clear()
    baseNotes.clear()

    // 5. Merge note_tags (remapped tag_id, LWW by updated_at)
    const noteTagsMap = new Map<string, RawNoteTag>()
    const upsertNoteTag = (nt: RawNoteTag): void => {
      const mappedTagId = tagIdRemap.get(nt.tag_id) || nt.tag_id
      const key = `${nt.note_id}::${mappedTagId}`
      const existing = noteTagsMap.get(key)
      if (!existing || nt.updated_at >= existing.updated_at) {
        noteTagsMap.set(key, { ...nt, tag_id: mappedTagId })
      }
    }
    for (const nt of readRequiredAll<RawNoteTag>(localDb, `SELECT * FROM note_tags`, 'local.note_tags')) {
      upsertNoteTag(nt)
    }
    for (const nt of readRequiredAll<RawNoteTag>(remoteDb, `SELECT * FROM note_tags`, 'remote.note_tags')) {
      upsertNoteTag(nt)
    }

    // Clone active tags to conflict copies
    for (const [conflictId, sourceId] of conflictCopySourceMap.entries()) {
      for (const nt of Array.from(noteTagsMap.values())) {
        if (nt.note_id === sourceId && !nt.is_deleted) {
          noteTagsMap.set(`${conflictId}::${nt.tag_id}`, {
            note_id: conflictId,
            tag_id: nt.tag_id,
            is_deleted: 0,
            updated_at: now
          })
        }
      }
    }

    // 6. Merge note_attachments (remapped attachment_id, LWW by updated_at)
    const noteAttsMap = new Map<string, RawNoteAttachment>()
    const upsertNoteAtt = (na: RawNoteAttachment): void => {
      const mappedAttId = attIdRemap.get(na.attachment_id) || na.attachment_id
      const key = `${na.note_id}::${mappedAttId}`
      const existing = noteAttsMap.get(key)
      if (!existing || na.updated_at >= existing.updated_at) {
        noteAttsMap.set(key, { ...na, attachment_id: mappedAttId })
      }
    }
    for (const na of readRequiredAll<RawNoteAttachment>(
      localDb,
      `SELECT * FROM note_attachments`,
      'local.note_attachments'
    )) {
      upsertNoteAtt(na)
    }
    for (const na of readRequiredAll<RawNoteAttachment>(
      remoteDb,
      `SELECT * FROM note_attachments`,
      'remote.note_attachments'
    )) {
      upsertNoteAtt(na)
    }

    for (const [conflictId, sourceId] of conflictCopySourceMap.entries()) {
      for (const na of Array.from(noteAttsMap.values())) {
        if (na.note_id === sourceId && !na.is_deleted) {
          noteAttsMap.set(`${conflictId}::${na.attachment_id}`, {
            note_id: conflictId,
            attachment_id: na.attachment_id,
            is_deleted: 0,
            updated_at: now
          })
        }
      }
    }

    // 7. Write all merged rows in a single atomic transaction
    const nextVersion = Math.max(
      readDataVersion(localDb, 'local.app_meta'),
      readDataVersion(remoteDb, 'remote.app_meta')
    ) + 1

    const writeTx = outDb.transaction(() => {
      const insFolder = outDb.prepare(
        `INSERT INTO folders (id, name, parent_id, sort_order, is_deleted, created_at, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const f of mergedFolders) {
        insFolder.run(
          f.id,
          f.name,
          f.parent_id,
          f.sort_order,
          f.is_deleted,
          f.created_at,
          f.updated_at,
          f.updated_by
        )
      }

      const insTag = outDb.prepare(
        `INSERT INTO tags (id, name, color, is_deleted, updated_at) VALUES (?, ?, ?, ?, ?)`
      )
      for (const t of finalTags) {
        insTag.run(t.id, t.name, t.color, t.is_deleted, t.updated_at)
      }

      const insAtt = outDb.prepare(
        `INSERT INTO attachments (id, rel_path, original_name, sha256, mime_type, size_bytes, is_deleted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const a of finalAttachments) {
        insAtt.run(
          a.id,
          a.rel_path,
          a.original_name,
          a.sha256,
          a.mime_type,
          a.size_bytes,
          a.is_deleted,
          a.created_at,
          a.updated_at
        )
      }

      const selLocalNote = localDb.prepare(`SELECT * FROM notes WHERE id = ?`)
      const selRemoteNote = remoteDb.prepare(`SELECT * FROM notes WHERE id = ?`)
      const insNote = outDb.prepare(
        `INSERT INTO notes (
          id, folder_id, title, content_md, summary, content_hash, revision,
          word_count, is_pinned, is_favorite, is_locked, note_kind, sort_order, is_conflict_copy, conflict_source_id,
          is_deleted, deleted_at, created_at, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const plan of noteWritePlans) {
        const stmt = plan.source === 'local' ? selLocalNote : selRemoteNote
        if (plan.kind === 'copy') {
          const n = stmt.get(plan.id) as RawNote | undefined
          if (!n) {
            throw new SyncIntegrityError(`合并写入时缺少笔记记录 (${plan.source}:${plan.id})`)
          }
          const ov = plan.overrides
          insNote.run(
            n.id,
            ov?.folderId !== undefined ? ov.folderId : n.folder_id,
            ov?.title !== undefined ? ov.title : n.title,
            n.content_md,
            n.summary,
            ov?.contentHash !== undefined ? ov.contentHash : n.content_hash,
            ov?.revision ?? n.revision,
            n.word_count,
            ov?.isPinned !== undefined ? ov.isPinned : n.is_pinned,
            ov?.isFavorite !== undefined ? ov.isFavorite : n.is_favorite,
            ov?.isLocked !== undefined ? ov.isLocked : (n.is_locked ?? 0),
            ov?.noteKind ?? (n.note_kind === 'secret' ? 'secret' : 'standard'),
            ov?.sortOrder !== undefined ? ov.sortOrder : (n.sort_order ?? null),
            n.is_conflict_copy,
            n.conflict_source_id,
            n.is_deleted,
            n.deleted_at,
            n.created_at,
            ov?.updatedAt ?? n.updated_at,
            n.updated_by
          )
        } else {
          const loser = stmt.get(plan.sourceId) as RawNote | undefined
          if (!loser) {
            throw new SyncIntegrityError(`生成冲突副本时缺少笔记记录 (${plan.source}:${plan.sourceId})`)
          }
          insNote.run(
            plan.conflictId,
            plan.overrideFolderId !== undefined ? plan.overrideFolderId : loser.folder_id,
            plan.conflictTitle,
            loser.content_md,
            loser.summary,
            sha256String(`${plan.conflictTitle}\n${loser.content_md}`),
            1,
            loser.word_count,
            0,
            plan.overrideIsFavorite !== undefined ? plan.overrideIsFavorite : loser.is_favorite,
            plan.overrideIsLocked !== undefined ? plan.overrideIsLocked : (loser.is_locked ?? 0),
            plan.overrideNoteKind ?? (loser.note_kind === 'secret' ? 'secret' : 'standard'),
            null,
            1,
            plan.winnerId,
            0,
            null,
            loser.created_at,
            now,
            loser.updated_by
          )
        }
      }

      const insNT = outDb.prepare(
        `INSERT INTO note_tags (note_id, tag_id, is_deleted, updated_at) VALUES (?, ?, ?, ?)`
      )
      for (const nt of noteTagsMap.values()) {
        insNT.run(nt.note_id, nt.tag_id, nt.is_deleted, nt.updated_at)
      }

      const insNA = outDb.prepare(
        `INSERT INTO note_attachments (note_id, attachment_id, is_deleted, updated_at) VALUES (?, ?, ?, ?)`
      )
      for (const na of noteAttsMap.values()) {
        insNA.run(na.note_id, na.attachment_id, na.is_deleted, na.updated_at)
      }

      // 7. Merge reminders (plan-first LWW by updated_at & schedule_version; preserves interval config & backward-compat)
      const localReminders = new Map(
        readOptionalTableAll<RawReminder>(
          localDb,
          'reminders',
          `SELECT * FROM reminders`,
          'local.reminders'
        ).map((r) => [r.id, r])
      )
      const remoteReminders = new Map(
        readOptionalTableAll<RawReminder>(
          remoteDb,
          'reminders',
          `SELECT * FROM reminders`,
          'remote.reminders'
        ).map((r) => [r.id, r])
      )
      const baseReminders = new Map(
        baseDb
          ? readOptionalTableAll<RawReminder>(baseDb, 'reminders', 'SELECT * FROM reminders', 'base.reminders')
              .map((row) => [row.id, row] as const)
          : []
      )
      const orderWinner = conflictingOrderWinner(localReminders, remoteReminders, baseReminders)
      const allReminderIds = new Set([...localReminders.keys(), ...remoteReminders.keys()])
      const insReminder = outDb.prepare(
        `INSERT INTO reminders (
          id, title, detail, note_id, mode, remind_at, repeat_rule,
          interval_minutes, interval_days, window_start_min, window_end_min, anchor_at,
          is_paused, snooze_until, snooze_for_occurrence, schedule_version, last_fired_occurrence,
          priority, sort_order, is_done, done_at, notified_at, is_deleted, created_at, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const id of allReminderIds) {
        const l = localReminders.get(id)
        const r = remoteReminders.get(id)
        const base = baseReminders.get(id)
        const chosen = l && r ? chooseReminderPlan(l, r, base) : l ?? r
        if (!chosen) continue
        // Legacy clients lack the column; absence is not an explicit reset.
        const localRank = l?.sort_order
        const remoteRank = r?.sort_order
        const sortOrder = localRank == null || remoteRank == null
          ? localRank ?? remoteRank ?? base?.sort_order ?? null
          : orderWinner
            ? (orderWinner === 'local' ? localRank : remoteRank)
            : mergeField3Way(localRank, remoteRank, base?.sort_order ?? undefined, !!base, false)
        const inferredMode =
          chosen.mode === 'interval' && chosen.interval_minutes && chosen.interval_minutes > 0
            ? 'interval'
            : chosen.mode === 'scheduled' || chosen.remind_at !== null
              ? 'scheduled'
              : 'todo'
        // Preserve local device's transient delivery/snooze state only when winning plan matches local plan
        const keepLocalDelivery =
          Boolean(l) &&
          chosen === l &&
          inferredMode === 'interval'
        insReminder.run(
          chosen.id,
          chosen.title,
          chosen.detail ?? '',
          chosen.note_id ?? null,
          inferredMode,
          chosen.remind_at ?? null,
          inferredMode === 'scheduled' ? chosen.repeat_rule || 'none' : 'none',
          inferredMode === 'interval' ? chosen.interval_minutes ?? null : null,
          chosen.interval_days === 'weekdays' ? 'weekdays' : 'daily',
          inferredMode === 'interval' ? chosen.window_start_min ?? null : null,
          inferredMode === 'interval' ? chosen.window_end_min ?? null : null,
          inferredMode === 'interval' ? chosen.anchor_at ?? null : null,
          inferredMode === 'interval' ? (chosen.is_paused ?? 0) : 0,
          keepLocalDelivery ? (l!.snooze_until ?? null) : null,
          keepLocalDelivery ? (l!.snooze_for_occurrence ?? null) : null,
          chosen.schedule_version ?? 1,
          keepLocalDelivery ? (l!.last_fired_occurrence ?? null) : null,
          chosen.priority ?? 0,
          sortOrder,
          chosen.is_done ?? 0,
          chosen.done_at ?? null,
          chosen.notified_at ?? null,
          chosen.is_deleted ?? 0,
          chosen.created_at ?? now,
          chosen.updated_at ?? now,
          chosen.updated_by ?? ''
        )
      }

      const insMeta = outDb.prepare(
        `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)`
      )
      insMeta.run('schema_version', String(CURRENT_SCHEMA_VERSION), now)
      insMeta.run('data_version', String(nextVersion), now)
      insMeta.run('last_snapshot_version', String(nextVersion), now)

      // Preserve synced vault-level metadata keys (e.g. note lock hash & hint) by LWW updated_at
      const syncedMetaKeys = ['note_lock_hash', 'note_lock_hint']
      const selLocalMeta = localDb.prepare(`SELECT value, updated_at FROM app_meta WHERE key = ?`)
      const selRemoteMeta = remoteDb.prepare(`SELECT value, updated_at FROM app_meta WHERE key = ?`)
      let winningLockHash = ''
      for (const key of syncedMetaKeys) {
        const lRow = selLocalMeta.get(key) as { value: string; updated_at: number } | undefined
        const rRow = selRemoteMeta.get(key) as { value: string; updated_at: number } | undefined
        const chosen =
          lRow && !rRow
            ? lRow
            : !lRow && rRow
              ? rRow
              : lRow && rRow
                ? rRow.updated_at >= lRow.updated_at
                  ? rRow
                  : lRow
                : null
        if (chosen) {
          insMeta.run(key, chosen.value, chosen.updated_at)
          if (key === 'note_lock_hash') winningLockHash = chosen.value
        }
      }
      // Invariant: if vault lock password was cleared (empty/missing hash), unlock any concurrently locked notes
      // so no note can ever become permanently locked without a password to unlock it.
      if (!winningLockHash.startsWith('scrypt$')) {
        outDb.prepare(`UPDATE notes SET is_locked = 0 WHERE is_locked = 1`).run()
      }
    })

    writeTx()
    // outDb was created brand new and populated in a single atomic transaction — no fragmentation to VACUUM.
    return report
  } finally {
    try {
      localDb.close()
    } catch {
      // ignore
    }
    try {
      remoteDb.close()
    } catch {
      // ignore
    }
    try {
      baseDb?.close()
    } catch {
      // ignore
    }
    try {
      outDbToClose?.close()
    } catch {
      // ignore
    }
  }
}
