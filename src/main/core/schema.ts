export const CURRENT_SCHEMA_VERSION = 1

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
