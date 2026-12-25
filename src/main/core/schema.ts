import type Database from 'better-sqlite3'

export const CURRENT_SCHEMA_VERSION = 1

export class SchemaVersionIncompatibleError extends Error {
  public readonly foundVersion: number
  public readonly supportedVersion: number
  public readonly sourceLabel: string

  constructor(foundVersion: number, supportedVersion: number, sourceLabel = '笔记库') {
    super(
      `${sourceLabel}数据库架构版本 (v${foundVersion}) 高于当前 MarkVault 支持的最高版本 (v${supportedVersion})，请先升级软件后再打开或同步，以免丢失新版本数据`
    )
    this.name = 'SchemaVersionIncompatibleError'
    this.foundVersion = foundVersion
    this.supportedVersion = supportedVersion
    this.sourceLabel = sourceLabel
  }
}

export interface SchemaMigration {
  version: number
  name: string
  up: (db: Database.Database) => void
}

function hasSqliteTable(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
    .get(tableName)
  return row !== undefined
}

/**
 * Read the declared schema_version from app_meta without mutating the database.
 * Brand-new or legacy databases lacking app_meta/schema_version default to v1.
 */
export function readSchemaVersion(db: Database.Database): number {
  if (!hasSqliteTable(db, 'app_meta')) return 1
  const row = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'schema_version'`)
    .get() as { value: string } | undefined
  if (!row) return 1
  const parsed = Number.parseInt(String(row.value).trim(), 10)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
}

/**
 * Abort before mutating or merging if the database was created/migrated by a newer MarkVault release.
 */
export function assertSchemaVersionCompatible(
  db: Database.Database,
  sourceLabel = '笔记库'
): number {
  const found = readSchemaVersion(db)
  if (found > CURRENT_SCHEMA_VERSION) {
    throw new SchemaVersionIncompatibleError(found, CURRENT_SCHEMA_VERSION, sourceLabel)
  }
  return found
}

function ensureV1BaselineColumns(db: Database.Database): void {
  const noteCols = db.prepare(`PRAGMA table_info(notes)`).all() as Array<{ name: string }>
  if (noteCols.length > 0) {
    if (!noteCols.some((c) => c.name === 'is_locked')) {
      db.exec(`ALTER TABLE notes ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0`)
    }
    if (!noteCols.some((c) => c.name === 'note_kind')) {
      db.exec(`ALTER TABLE notes ADD COLUMN note_kind TEXT NOT NULL DEFAULT 'standard'`)
    }
    if (!noteCols.some((c) => c.name === 'sort_order')) {
      db.exec(`ALTER TABLE notes ADD COLUMN sort_order INTEGER NULL`)
    }
  }

  const remCols = new Set(
    (db.prepare(`PRAGMA table_info(reminders)`).all() as Array<{ name: string }>).map((c) => c.name)
  )
  if (remCols.size > 0) {
    const addRemCol = (name: string, ddl: string): boolean => {
      if (remCols.has(name)) return false
      db.exec(`ALTER TABLE reminders ADD COLUMN ${ddl}`)
      remCols.add(name)
      return true
    }
    const addedMode = addRemCol('mode', `mode TEXT NOT NULL DEFAULT 'todo'`)
    addRemCol('interval_minutes', `interval_minutes INTEGER NULL`)
    addRemCol('interval_days', `interval_days TEXT NOT NULL DEFAULT 'daily'`)
    addRemCol('window_start_min', `window_start_min INTEGER NULL`)
    addRemCol('window_end_min', `window_end_min INTEGER NULL`)
    addRemCol('anchor_at', `anchor_at INTEGER NULL`)
    addRemCol('is_paused', `is_paused INTEGER NOT NULL DEFAULT 0`)
    addRemCol('snooze_until', `snooze_until INTEGER NULL`)
    addRemCol('snooze_for_occurrence', `snooze_for_occurrence INTEGER NULL`)
    addRemCol('schedule_version', `schedule_version INTEGER NOT NULL DEFAULT 1`)
    addRemCol('last_fired_occurrence', `last_fired_occurrence INTEGER NULL`)
    addRemCol('sort_order', `sort_order INTEGER NULL`)
    if (addedMode) {
      db.exec(
        `UPDATE reminders SET mode = 'scheduled' WHERE remind_at IS NOT NULL AND mode = 'todo'`
      )
    }
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_reminders_snooze ON reminders(is_deleted, is_done, is_paused, snooze_until)`
    )
  }
}

/**
 * Ordered registry of forward schema migrations (append v2, v3, ... here as schema evolves).
 */
export const SCHEMA_MIGRATIONS: readonly SchemaMigration[] = []

/**
 * Verify schema compatibility, reconcile v1 legacy columns, and execute any pending forward migrations
 * sequentially inside a single transaction.
 */
export function runSchemaMigrations(db: Database.Database, sourceLabel = '笔记库'): number {
  const current = assertSchemaVersionCompatible(db, sourceLabel)
  ensureV1BaselineColumns(db)

  const pending = SCHEMA_MIGRATIONS.filter((m) => m.version > current && m.version <= CURRENT_SCHEMA_VERSION)
    .sort((a, b) => a.version - b.version)

  if (pending.length > 0) {
    const now = Date.now()
    const upsertVersion = db.prepare(
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('schema_version', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    db.transaction(() => {
      for (const migration of pending) {
        migration.up(db)
        upsertVersion.run(String(migration.version), now)
      }
    })()
    return pending[pending.length - 1].version
  }

  return Math.max(current, CURRENT_SCHEMA_VERSION)
}

// Permanently cleared notes keep a tombstone for Git synchronization.
export function isPurgedNote(note: { is_deleted: number; deleted_at: number | null }): boolean {
  return note.is_deleted === 1 && note.deleted_at === null
}

export const MAIN_DB_SCHEMA_SQL = `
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
  note_kind TEXT NOT NULL DEFAULT 'standard',
  sort_order INTEGER NULL,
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

CREATE INDEX IF NOT EXISTS idx_notes_title_nocase ON notes(is_deleted, title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_notes_trash ON notes(is_deleted, deleted_at);
CREATE INDEX IF NOT EXISTS idx_notes_favorite ON notes(is_deleted, is_favorite, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(is_deleted, is_done, remind_at);
`

export const SEARCH_DB_SCHEMA_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  note_id UNINDEXED,
  title,
  content_md,
  tags_text,
  tokenize = 'trigram'
);

CREATE TABLE IF NOT EXISTS note_fts_map (
  note_id TEXT PRIMARY KEY,
  fts_rowid INTEGER NOT NULL
);
`

export const HISTORY_DB_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL,
  commit_hash TEXT NULL,
  changed_notes INTEGER NOT NULL DEFAULT 0,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_time ON sync_logs(synced_at DESC);

CREATE TABLE IF NOT EXISTS note_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id TEXT NOT NULL,
  title TEXT NOT NULL,
  content_md TEXT NOT NULL,
  word_count INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'auto',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_note_versions_note ON note_versions(note_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_note_versions_created ON note_versions(created_at DESC);
`

export const VAULT_GITIGNORE_CONTENT = `# MarkVault local runtime files (never commit to Git)
.local/
*.sqlite-wal
*.sqlite-shm
*.sqlite-journal
*.tmp
.DS_Store
Thumbs.db
desktop.ini
`
