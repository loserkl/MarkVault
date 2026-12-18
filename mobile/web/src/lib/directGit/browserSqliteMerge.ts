import type { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js'
import { ulid } from 'ulid'
import type { MergeReport } from '@shared/types'

export const MOBILE_MAIN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id, is_deleted);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  folder_id TEXT NULL,
  title TEXT NOT NULL,
  content_md TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  word_count INTEGER NOT NULL DEFAULT 0,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0,
  is_conflict_copy INTEGER NOT NULL DEFAULT 0,
  conflict_source_id TEXT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes(folder_id, is_deleted);
CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(is_deleted, is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_conflict ON notes(is_conflict_copy, is_deleted);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name, is_deleted);

CREATE TABLE IF NOT EXISTS note_tags (
  note_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (note_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag_id, is_deleted);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  rel_path TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS note_attachments (
  note_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (note_id, attachment_id)
);
CREATE INDEX IF NOT EXISTS idx_note_attachments_att ON note_attachments(attachment_id, is_deleted);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  note_id TEXT NULL,
  mode TEXT NOT NULL DEFAULT 'todo',
  remind_at INTEGER NULL,
  repeat_rule TEXT NOT NULL DEFAULT 'none',
  interval_minutes INTEGER NULL,
  interval_days TEXT NOT NULL DEFAULT 'daily',
  window_start_min INTEGER NULL,
  window_end_min INTEGER NULL,
  anchor_at INTEGER NULL,
  is_paused INTEGER NOT NULL DEFAULT 0,
  snooze_until INTEGER NULL,
  snooze_for_occurrence INTEGER NULL,
  schedule_version INTEGER NOT NULL DEFAULT 1,
  last_fired_occurrence INTEGER NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NULL,
  is_done INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER NULL,
  notified_at INTEGER NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS fts_pending_updates (
  note_id TEXT PRIMARY KEY,
  updated_at INTEGER NOT NULL
);
`

type RowDict = Record<string, string | number | null>

function queryAllRows(db: SqlJsDatabase, sql: string): RowDict[] {
  try {
    const stmt = db.prepare(sql)
    const rows: RowDict[] = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as RowDict)
    }
    stmt.free()
    return rows
  } catch {
    return []
  }
}

function hasTable(db: SqlJsDatabase, tableName: string): boolean {
  const rows = queryAllRows(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${tableName}' LIMIT 1`
  )
  return rows.length > 0
}

export function ensureBrowserSchemaCompatible(db: SqlJsDatabase): void {
  db.run(MOBILE_MAIN_SCHEMA_SQL)
  // Backfill v1 columns if reading an older snapshot
  const noteCols = new Set(queryAllRows(db, `PRAGMA table_info(notes)`).map((r) => String(r.name)))
  if (!noteCols.has('is_locked')) {
    db.run(`ALTER TABLE notes ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0`)
  }
  const remCols = new Set(queryAllRows(db, `PRAGMA table_info(reminders)`).map((r) => String(r.name)))
  const addRem = (col: string, ddl: string) => {
    if (!remCols.has(col)) db.run(`ALTER TABLE reminders ADD COLUMN ${ddl}`)
  }
  addRem('mode', `mode TEXT NOT NULL DEFAULT 'todo'`)
  addRem('interval_minutes', `interval_minutes INTEGER NULL`)
  addRem('interval_days', `interval_days TEXT NOT NULL DEFAULT 'daily'`)
  addRem('window_start_min', `window_start_min INTEGER NULL`)
  addRem('window_end_min', `window_end_min INTEGER NULL`)
  addRem('anchor_at', `anchor_at INTEGER NULL`)
  addRem('is_paused', `is_paused INTEGER NOT NULL DEFAULT 0`)
  addRem('snooze_until', `snooze_until INTEGER NULL`)
  addRem('snooze_for_occurrence', `snooze_for_occurrence INTEGER NULL`)
  addRem('schedule_version', `schedule_version INTEGER NOT NULL DEFAULT 1`)
  addRem('last_fired_occurrence', `last_fired_occurrence INTEGER NULL`)
  addRem('sort_order', `sort_order INTEGER NULL`)
}

export function verifyBrowserSqliteIntegrity(db: SqlJsDatabase): { ok: boolean; detail: string } {
  try {
    const rows = queryAllRows(db, `PRAGMA quick_check`)
    const vals = rows.map((r) => String(Object.values(r)[0] ?? ''))
    if (vals.length === 0 || vals.some((v) => v !== 'ok')) {
      return { ok: false, detail: vals.join('; ') || 'quick_check failed' }
    }
    if (!hasTable(db, 'notes') || !hasTable(db, 'folders')) {
      return { ok: false, detail: '缺少 MarkVault 核心表 (notes/folders)' }
    }
    return { ok: true, detail: 'ok' }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) }
  }
}

function lwwPick(local: RowDict | undefined, remote: RowDict | undefined): RowDict {
  if (!local) return remote!
  if (!remote) return local
  const lu = Number(local.updated_at || 0)
  const ru = Number(remote.updated_at || 0)
  return ru > lu ? remote : local
}

function formatConflictStamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Pure WebAssembly 3-Way Row-Level SQLite Merger compatible with Desktop MarkVault (`sqliteMerger.ts`).
 * Guarantees zero silent overwrites on concurrent edits between Desktop and iPhone.
 */
export function mergeBrowserSqlite(
  SQL: SqlJsStatic,
  params: {
    localBytes: Uint8Array
    remoteBytes: Uint8Array
    baseBytes: Uint8Array | null
    deviceName?: string
  }
): { mergedBytes: Uint8Array; report: MergeReport; changedNoteIds: string[] } {
  const localDb = new SQL.Database(params.localBytes)
  const remoteDb = new SQL.Database(params.remoteBytes)
  const baseDb = params.baseBytes ? new SQL.Database(params.baseBytes) : null
  const outDb = new SQL.Database()

  const report: MergeReport = {
    insertedNotes: 0,
    updatedNotes: 0,
    conflictCopiesCreated: 0,
    mergedFolders: 0,
    mergedTags: 0,
    mergedAttachments: 0,
    conflictNoteTitles: []
  }
  const changedNoteIds: string[] = []

  try {
    ensureBrowserSchemaCompatible(localDb)
    ensureBrowserSchemaCompatible(remoteDb)
    if (baseDb) ensureBrowserSchemaCompatible(baseDb)
    ensureBrowserSchemaCompatible(outDb)

    const now = Date.now()
    const deviceLabel = params.deviceName || 'MarkVault-iPhone'

    // 1. Folders (LWW)
    const localFolders = new Map(queryAllRows(localDb, `SELECT * FROM folders`).map((r) => [String(r.id), r]))
    const remoteFolders = new Map(queryAllRows(remoteDb, `SELECT * FROM folders`).map((r) => [String(r.id), r]))
    const folderIds = new Set([...localFolders.keys(), ...remoteFolders.keys()])
    const insFolder = outDb.prepare(
      `INSERT INTO folders (id, name, parent_id, sort_order, is_deleted, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const id of folderIds) {
      const f = lwwPick(localFolders.get(id), remoteFolders.get(id))
      insFolder.run([
        f.id,
        f.name,
        f.parent_id ?? null,
        Number(f.sort_order ?? 0),
        Number(f.is_deleted ?? 0),
        Number(f.created_at ?? now),
        Number(f.updated_at ?? now),
        String(f.updated_by ?? '')
      ])
      report.mergedFolders++
    }
    insFolder.free()

    // 2. Notes (True 3-Way Merge with conflict copy preservation!)
    const localNotes = new Map(queryAllRows(localDb, `SELECT * FROM notes`).map((r) => [String(r.id), r]))
    const remoteNotes = new Map(queryAllRows(remoteDb, `SELECT * FROM notes`).map((r) => [String(r.id), r]))
    const baseNotes = baseDb
      ? new Map(queryAllRows(baseDb, `SELECT * FROM notes`).map((r) => [String(r.id), r]))
      : new Map<string, RowDict>()
    const noteIds = new Set([...localNotes.keys(), ...remoteNotes.keys()])

    const insNote = outDb.prepare(
      `INSERT INTO notes (
        id, folder_id, title, content_md, summary, content_hash, revision, word_count,
        is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id,
        is_deleted, deleted_at, created_at, updated_at, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const writeNoteRow = (n: RowDict) => {
      insNote.run([
        n.id,
        n.folder_id ?? null,
        String(n.title ?? ''),
        String(n.content_md ?? ''),
        String(n.summary ?? ''),
        String(n.content_hash ?? ''),
        Number(n.revision ?? 1),
        Number(n.word_count ?? 0),
        Number(n.is_pinned ?? 0),
        Number(n.is_favorite ?? 0),
        Number(n.is_locked ?? 0),
        Number(n.is_conflict_copy ?? 0),
        n.conflict_source_id ?? null,
        Number(n.is_deleted ?? 0),
        n.deleted_at ?? null,
        Number(n.created_at ?? now),
        Number(n.updated_at ?? now),
        String(n.updated_by ?? '')
      ])
    }

    for (const id of noteIds) {
      const l = localNotes.get(id)
      const r = remoteNotes.get(id)
      const b = baseNotes.get(id)

      if (l && !r) {
        writeNoteRow(l)
        continue
      }
      if (!l && r) {
        writeNoteRow(r)
        report.insertedNotes++
        changedNoteIds.push(id)
        continue
      }
      if (!l || !r) continue

      const sameContent =
        String(l.content_hash || '') === String(r.content_hash || '') &&
        String(l.title || '') === String(r.title || '')

      if (sameContent) {
        const winner = lwwPick(l, r)
        writeNoteRow({
          ...winner,
          revision: Math.max(Number(l.revision || 1), Number(r.revision || 1))
        })
        continue
      }

      const localMatchesBase =
        b &&
        String(l.content_hash || '') === String(b.content_hash || '') &&
        String(l.title || '') === String(b.title || '') &&
        Number(l.is_deleted || 0) === Number(b.is_deleted || 0)
      const remoteMatchesBase =
        b &&
        String(r.content_hash || '') === String(b.content_hash || '') &&
        String(r.title || '') === String(b.title || '') &&
        Number(r.is_deleted || 0) === Number(b.is_deleted || 0)

      if (localMatchesBase && !remoteMatchesBase) {
        writeNoteRow(r)
        report.updatedNotes++
        changedNoteIds.push(id)
        continue
      }
      if (remoteMatchesBase && !localMatchesBase) {
        writeNoteRow(l)
        changedNoteIds.push(id)
        continue
      }

      // True concurrent edit -> preserve BOTH!
      const localNewer = Number(l.updated_at || 0) >= Number(r.updated_at || 0)
      const winner = localNewer ? l : r
      const loser = localNewer ? r : l

      writeNoteRow({
        ...winner,
        revision: Math.max(Number(l.revision || 1), Number(r.revision || 1)) + 1
      })
      changedNoteIds.push(id)

      // Only create conflict copy when loser actually has non-deleted distinct content
      if (Number(loser.is_deleted || 0) === 0) {
        const copyId = ulid()
        const baseTitle = String(loser.title || '未命名笔记').replace(/\s*\[冲突副本[^\]]*\]\s*$/u, '').trim()
        const copyTitle = `${baseTitle} [冲突副本 - ${deviceLabel} ${formatConflictStamp(now)}]`
        writeNoteRow({
          ...loser,
          id: copyId,
          title: copyTitle,
          is_conflict_copy: 1,
          conflict_source_id: id,
          is_deleted: 0,
          deleted_at: null,
          updated_at: now,
          updated_by: deviceLabel
        })
        report.conflictCopiesCreated++
        report.conflictNoteTitles.push(baseTitle)
        changedNoteIds.push(copyId)
      }
    }
    insNote.free()

    // 3. Tags (LWW)
    const localTags = new Map(queryAllRows(localDb, `SELECT * FROM tags`).map((r) => [String(r.id), r]))
    const remoteTags = new Map(queryAllRows(remoteDb, `SELECT * FROM tags`).map((r) => [String(r.id), r]))
    const insTag = outDb.prepare(
      `INSERT INTO tags (id, name, color, is_deleted, updated_at) VALUES (?, ?, ?, ?, ?)`
    )
    for (const id of new Set([...localTags.keys(), ...remoteTags.keys()])) {
      const t = lwwPick(localTags.get(id), remoteTags.get(id))
      insTag.run([t.id, String(t.name ?? ''), String(t.color ?? '#3b82f6'), Number(t.is_deleted ?? 0), Number(t.updated_at ?? now)])
      report.mergedTags++
    }
    insTag.free()

    // 4. Note Tags (LWW)
    const localNT = new Map(
      queryAllRows(localDb, `SELECT * FROM note_tags`).map((r) => [`${r.note_id}::${r.tag_id}`, r])
    )
    const remoteNT = new Map(
      queryAllRows(remoteDb, `SELECT * FROM note_tags`).map((r) => [`${r.note_id}::${r.tag_id}`, r])
    )
    const insNT = outDb.prepare(
      `INSERT INTO note_tags (note_id, tag_id, is_deleted, updated_at) VALUES (?, ?, ?, ?)`
    )
    for (const k of new Set([...localNT.keys(), ...remoteNT.keys()])) {
      const nt = lwwPick(localNT.get(k), remoteNT.get(k))
      insNT.run([nt.note_id, nt.tag_id, Number(nt.is_deleted ?? 0), Number(nt.updated_at ?? now)])
    }
    insNT.free()

    // 5. Attachments (dedup by sha256/rel_path, LWW)
    const localAtts = queryAllRows(localDb, `SELECT * FROM attachments`)
    const remoteAtts = queryAllRows(remoteDb, `SELECT * FROM attachments`)
    const attById = new Map<string, RowDict>()
    const seenSha = new Set<string>()
    const seenPath = new Set<string>()
    for (const a of [...remoteAtts, ...localAtts].sort((x, y) => Number(y.updated_at || 0) - Number(x.updated_at || 0))) {
      const id = String(a.id)
      const sha = String(a.sha256 || '')
      const rel = String(a.rel_path || '')
      if (attById.has(id) || (sha && seenSha.has(sha)) || (rel && seenPath.has(rel))) continue
      attById.set(id, a)
      if (sha) seenSha.add(sha)
      if (rel) seenPath.add(rel)
    }
    const insAtt = outDb.prepare(
      `INSERT INTO attachments (id, rel_path, original_name, sha256, mime_type, size_bytes, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const a of attById.values()) {
      insAtt.run([
        a.id,
        String(a.rel_path ?? ''),
        String(a.original_name ?? ''),
        String(a.sha256 ?? ''),
        String(a.mime_type ?? 'application/octet-stream'),
        Number(a.size_bytes ?? 0),
        Number(a.is_deleted ?? 0),
        Number(a.created_at ?? now),
        Number(a.updated_at ?? now)
      ])
      report.mergedAttachments++
    }
    insAtt.free()

    // 6. Note Attachments (LWW)
    const localNA = new Map(
      queryAllRows(localDb, `SELECT * FROM note_attachments`).map((r) => [
        `${r.note_id}::${r.attachment_id}`,
        r
      ])
    )
    const remoteNA = new Map(
      queryAllRows(remoteDb, `SELECT * FROM note_attachments`).map((r) => [
        `${r.note_id}::${r.attachment_id}`,
        r
      ])
    )
    const insNA = outDb.prepare(
      `INSERT INTO note_attachments (note_id, attachment_id, is_deleted, updated_at) VALUES (?, ?, ?, ?)`
    )
    for (const k of new Set([...localNA.keys(), ...remoteNA.keys()])) {
      const na = lwwPick(localNA.get(k), remoteNA.get(k))
      if (!attById.has(String(na.attachment_id))) continue
      insNA.run([na.note_id, na.attachment_id, Number(na.is_deleted ?? 0), Number(na.updated_at ?? now)])
    }
    insNA.free()

    // 7. App Meta (LWW; preserves schema_version & note_lock_hash!)
    const localMeta = new Map(queryAllRows(localDb, `SELECT * FROM app_meta`).map((r) => [String(r.key), r]))
    const remoteMeta = new Map(queryAllRows(remoteDb, `SELECT * FROM app_meta`).map((r) => [String(r.key), r]))
    const insMeta = outDb.prepare(
      `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)`
    )
    for (const k of new Set([...localMeta.keys(), ...remoteMeta.keys()])) {
      const m = lwwPick(localMeta.get(k), remoteMeta.get(k))
      insMeta.run([m.key, String(m.value ?? ''), Number(m.updated_at ?? now)])
    }
    insMeta.free()

    // 8. Reminders (LWW)
    const localRems = new Map(queryAllRows(localDb, `SELECT * FROM reminders`).map((r) => [String(r.id), r]))
    const remoteRems = new Map(queryAllRows(remoteDb, `SELECT * FROM reminders`).map((r) => [String(r.id), r]))
    const insRem = outDb.prepare(
      `INSERT INTO reminders (
        id, title, detail, note_id, mode, remind_at, repeat_rule,
        interval_minutes, interval_days, window_start_min, window_end_min, anchor_at,
        is_paused, snooze_until, snooze_for_occurrence, schedule_version, last_fired_occurrence,
        priority, sort_order, is_done, done_at, notified_at, is_deleted,
        created_at, updated_at, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const id of new Set([...localRems.keys(), ...remoteRems.keys()])) {
      const r = lwwPick(localRems.get(id), remoteRems.get(id))
      insRem.run([
        r.id,
        String(r.title ?? ''),
        String(r.detail ?? ''),
        r.note_id ?? null,
        String(r.mode ?? 'todo'),
        r.remind_at ?? null,
        String(r.repeat_rule ?? 'none'),
        r.interval_minutes ?? null,
        String(r.interval_days ?? 'daily'),
        r.window_start_min ?? null,
        r.window_end_min ?? null,
        r.anchor_at ?? null,
        Number(r.is_paused ?? 0),
        r.snooze_until ?? null,
        r.snooze_for_occurrence ?? null,
        Number(r.schedule_version ?? 1),
        r.last_fired_occurrence ?? null,
        Number(r.priority ?? 0),
        r.sort_order ?? null,
        Number(r.is_done ?? 0),
        r.done_at ?? null,
        r.notified_at ?? null,
        Number(r.is_deleted ?? 0),
        Number(r.created_at ?? now),
        Number(r.updated_at ?? now),
        String(r.updated_by ?? '')
      ])
    }
    insRem.free()

    // 9. Mark changed notes in fts_pending_updates so Desktop MarkVault re-indexes FTS5 automatically!
    const insFts = outDb.prepare(
      `INSERT OR REPLACE INTO fts_pending_updates (note_id, updated_at) VALUES (?, ?)`
    )
    for (const nid of new Set(changedNoteIds)) {
      insFts.run([nid, now])
    }
    insFts.free()

    const check = verifyBrowserSqliteIntegrity(outDb)
    if (!check.ok) {
      throw new Error(`合并后数据库完整性校验失败：${check.detail}`)
    }

    const mergedBytes = outDb.export()
    return { mergedBytes, report, changedNoteIds }
  } finally {
    localDb.close()
    remoteDb.close()
    baseDb?.close()
    outDb.close()
  }
}
