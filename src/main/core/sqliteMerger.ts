/**
 * SQLite 数据库行级三方合并（3-Way Merge）与冲突检测核心引擎。
 * 作者：Xuesong Tang
 */
import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { ulid } from 'ulid'
import type { MergeReport } from '../../shared/types'
import { CURRENT_SCHEMA_VERSION, isPurgedNote, MAIN_DB_SCHEMA_SQL } from './schema'
import { sha256String } from './pathUtils'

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
  remind_at: number | null
  repeat_rule: string
  priority: number
  is_done: number
  done_at: number | null
  notified_at: number | null
  is_deleted: number
  created_at: number
  updated_at: number
  updated_by: string
}

function formatConflictStamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function readAll<T>(db: Database.Database | null, sql: string): T[] {
  if (!db) return []
  try {
    return db.prepare(sql).all() as T[]
  } catch {
    return []
  }
}

function readDataVersion(db: Database.Database | null): number {
  if (!db) return 1
  try {
    const row = db.prepare(`SELECT value FROM app_meta WHERE key = 'data_version'`).get() as
      | { value: string }
      | undefined
    return row ? parseInt(row.value, 10) || 1 : 1
  } catch {
    return 1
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

  fs.mkdirSync(path.dirname(outputDbPath), { recursive: true })
  if (fs.existsSync(outputDbPath)) {
    fs.unlinkSync(outputDbPath)
  }
  const outDb = new Database(outputDbPath)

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

    // 1. Merge folders (LWW by updated_at)
    const localFolders = new Map(
      readAll<RawFolder>(localDb, `SELECT * FROM folders`).map((r) => [r.id, r])
    )
    const remoteFolders = new Map(
      readAll<RawFolder>(remoteDb, `SELECT * FROM folders`).map((r) => [r.id, r])
    )
    const allFolderIds = new Set([...localFolders.keys(), ...remoteFolders.keys()])
    const mergedFolders: RawFolder[] = []
    for (const id of allFolderIds) {
      const l = localFolders.get(id)
      const r = remoteFolders.get(id)
      if (l && !r) {
        mergedFolders.push(l)
      } else if (!l && r) {
        mergedFolders.push(r)
        report.mergedFolders++
      } else if (l && r) {
        mergedFolders.push(r.updated_at >= l.updated_at ? r : l)
        if (r.updated_at > l.updated_at) report.mergedFolders++
      }
    }

    // 2. Merge tags (by id + deduplicate identical case-insensitive names created offline)
    const localTags = new Map(readAll<RawTag>(localDb, `SELECT * FROM tags`).map((r) => [r.id, r]))
    const remoteTags = new Map(readAll<RawTag>(remoteDb, `SELECT * FROM tags`).map((r) => [r.id, r]))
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
    const localAtts = readAll<RawAttachment>(localDb, `SELECT * FROM attachments`)
    const remoteAtts = readAll<RawAttachment>(remoteDb, `SELECT * FROM attachments`)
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

    // 4. Merge notes (3-way conflict detection + conflict copy preservation!)
    // Read only lightweight metadata columns during diff so full content_md blobs are NEVER
    // loaded into 3-4 simultaneous JS Maps (streams winning rows 1-by-1 in writeTx below).
    interface NoteMergeMeta {
      id: string
      title: string
      content_hash: string
      revision: number
      is_deleted: number
      deleted_at: number | null
      updated_at: number
      updated_by: string
    }
    interface BaseNoteMeta {
      id: string
      content_hash: string
      is_deleted: number
    }
    type NoteWritePlan =
      | { kind: 'copy'; source: 'local' | 'remote'; id: string; overrideRevision?: number; overrideUpdatedAt?: number }
      | {
          kind: 'conflict_copy'
          source: 'local' | 'remote'
          sourceId: string
          conflictId: string
          conflictTitle: string
          winnerId: string
        }

    const META_SQL = `SELECT id, title, content_hash, revision, is_deleted, deleted_at, updated_at, updated_by FROM notes`
    const localNotes = new Map(readAll<NoteMergeMeta>(localDb, META_SQL).map((r) => [r.id, r]))
    const remoteNotes = new Map(readAll<NoteMergeMeta>(remoteDb, META_SQL).map((r) => [r.id, r]))
    const baseNotes = new Map(
      readAll<BaseNoteMeta>(baseDb, `SELECT id, content_hash, is_deleted FROM notes`).map((r) => [r.id, r])
    )

    const noteWritePlans: NoteWritePlan[] = []
    // Track conflict copy cloning so we can copy note_tags & note_attachments too
    const conflictCopySourceMap = new Map<string, string>() // newConflictId -> originalNoteId

    for (const id of new Set([...localNotes.keys(), ...remoteNotes.keys()])) {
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

      const sameContent = l.content_hash === r.content_hash
      const sameDeleted = l.is_deleted === r.is_deleted

      if (sameContent && sameDeleted) {
        // Metadata-only or identical: LWW by updated_at
        noteWritePlans.push({ kind: 'copy', source: r.updated_at >= l.updated_at ? 'remote' : 'local', id })
        continue
      }

      if (b) {
        const localChangedContent = l.content_hash !== b.content_hash || l.is_deleted !== b.is_deleted
        const remoteChangedContent = r.content_hash !== b.content_hash || r.is_deleted !== b.is_deleted

        if (!localChangedContent && remoteChangedContent) {
          noteWritePlans.push({ kind: 'copy', source: 'remote', id })
          report.updatedNotes++
          continue
        }
        if (localChangedContent && !remoteChangedContent) {
          noteWritePlans.push({ kind: 'copy', source: 'local', id })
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
          overrideRevision: Math.max(l.revision, r.revision) + 1,
          overrideUpdatedAt: Math.max(l.updated_at, r.updated_at, now)
        })
        if (l.is_deleted) report.updatedNotes++
        continue
      }

      // Both sides deleted -> keep newer tombstone
      if (l.is_deleted && r.is_deleted) {
        noteWritePlans.push({ kind: 'copy', source: r.updated_at >= l.updated_at ? 'remote' : 'local', id })
        continue
      }

      // Both sides actively edited content differently -> keep newest in-place + create conflict copy for the other!
      const localWins = l.updated_at >= r.updated_at
      const winner = localWins ? l : r
      const loser = localWins ? r : l

      noteWritePlans.push({
        kind: 'copy',
        source: localWins ? 'local' : 'remote',
        id: winner.id,
        overrideRevision: Math.max(l.revision, r.revision) + 1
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
        winnerId: winner.id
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
    for (const nt of readAll<RawNoteTag>(localDb, `SELECT * FROM note_tags`)) upsertNoteTag(nt)
    for (const nt of readAll<RawNoteTag>(remoteDb, `SELECT * FROM note_tags`)) upsertNoteTag(nt)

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
    for (const na of readAll<RawNoteAttachment>(localDb, `SELECT * FROM note_attachments`)) {
      upsertNoteAtt(na)
    }
    for (const na of readAll<RawNoteAttachment>(remoteDb, `SELECT * FROM note_attachments`)) {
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
    const nextVersion = Math.max(readDataVersion(localDb), readDataVersion(remoteDb)) + 1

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
          word_count, is_pinned, is_favorite, is_locked, is_conflict_copy, conflict_source_id,
          is_deleted, deleted_at, created_at, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const plan of noteWritePlans) {
        const stmt = plan.source === 'local' ? selLocalNote : selRemoteNote
        if (plan.kind === 'copy') {
          const n = stmt.get(plan.id) as RawNote | undefined
          if (!n) continue
          insNote.run(
            n.id,
            n.folder_id,
            n.title,
            n.content_md,
            n.summary,
            n.content_hash,
            plan.overrideRevision ?? n.revision,
            n.word_count,
            n.is_pinned,
            n.is_favorite,
            n.is_locked ?? 0,
            n.is_conflict_copy,
            n.conflict_source_id,
            n.is_deleted,
            n.deleted_at,
            n.created_at,
            plan.overrideUpdatedAt ?? n.updated_at,
            n.updated_by
          )
        } else {
          const loser = stmt.get(plan.sourceId) as RawNote | undefined
          if (!loser) continue
          insNote.run(
            plan.conflictId,
            loser.folder_id,
            plan.conflictTitle,
            loser.content_md,
            loser.summary,
            sha256String(`${plan.conflictTitle}\n${loser.content_md}`),
            1,
            loser.word_count,
            0,
            loser.is_favorite,
            loser.is_locked ?? 0,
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

      // 7. Merge reminders (LWW by updated_at; backward-compatible if older DB has no reminders table)
      const localReminders = new Map(
        readAll<RawReminder>(localDb, `SELECT * FROM reminders`).map((r) => [r.id, r])
      )
      const remoteReminders = new Map(
        readAll<RawReminder>(remoteDb, `SELECT * FROM reminders`).map((r) => [r.id, r])
      )
      const allReminderIds = new Set([...localReminders.keys(), ...remoteReminders.keys()])
      const insReminder = outDb.prepare(
        `INSERT INTO reminders (
          id, title, detail, note_id, remind_at, repeat_rule, priority,
          is_done, done_at, notified_at, is_deleted, created_at, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const id of allReminderIds) {
        const l = localReminders.get(id)
        const r = remoteReminders.get(id)
        const chosen =
          l && !r ? l : !l && r ? r : l && r ? (r.updated_at > l.updated_at ? r : l) : null
        if (!chosen) continue
        insReminder.run(
          chosen.id,
          chosen.title,
          chosen.detail ?? '',
          chosen.note_id ?? null,
          chosen.remind_at ?? null,
          chosen.repeat_rule || 'none',
          chosen.priority ?? 0,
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
      outDb.close()
    } catch {
      // ignore
    }
  }
}
