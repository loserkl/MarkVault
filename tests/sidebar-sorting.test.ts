import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultDatabase } from '../src/main/core/database'
import { CURRENT_SCHEMA_VERSION } from '../src/main/core/schema'
import { mergeSqliteDatabases } from '../src/main/core/sqliteMerger'
import {
  buildSortedFolderOrderGroups,
  computeSwappedSiblingIds,
  getSiblingMoveBounds
} from '../src/renderer/src/utils/treeNav'
import { defaultSortDirFor, readStoredNoteSort } from '../src/renderer/src/hooks/useVault'

const cleanup: Array<() => void> = []
afterEach(() => {
  vi.unstubAllGlobals()
  while (cleanup.length) cleanup.pop()!()
})

function makeTempDir(prefix = 'mv-sort-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function openVault(root: string, name: string, snapshot?: string) {
  const dir = path.join(root, name)
  if (snapshot) {
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true })
    fs.copyFileSync(snapshot, path.join(dir, 'data', 'notes.sqlite'))
  }
  const db = new VaultDatabase(dir, name, { deferStartupBackup: true })
  cleanup.push(() => {
    if (!db.isClosed()) db.close()
  })
  return db
}

describe('VaultDatabase folder & note sorting', () => {
  it('reorders folders without touching updated_at/updated_by and persists across reopen', () => {
    const root = makeTempDir()
    const db = openVault(root, 'a')
    const welcome = db.listFolders()[0]
    const f1 = db.createFolder('JAVA', null)
    const f2 = db.createFolder('运维', null)
    const f3 = db.createFolder('架构', null)
    db.createSnapshot(true)
    const verBefore = db.getDataVersion()

    const changed = db.reorderFolders([f3.id, f1.id, f2.id, welcome.id])
    expect(changed).toBe(4)
    expect(db.getDataVersion()).toBe(verBefore + 1)
    expect(db.hasUnsnapshottedChanges()).toBe(true)

    const listed = db.listFolders()
    expect(listed.map((f) => f.id)).toEqual([f3.id, f1.id, f2.id, welcome.id])
    expect(listed.map((f) => f.sortOrder)).toEqual([10, 20, 30, 40])
    expect(listed.find((f) => f.id === f1.id)?.updatedAt).toBe(f1.updatedAt)
    expect(listed.find((f) => f.id === f2.id)?.updatedAt).toBe(f2.updatedAt)

    // Idempotent no-op
    expect(db.reorderFolders([f3.id, f1.id, f2.id, welcome.id])).toBe(0)
    expect(db.getDataVersion()).toBe(verBefore + 1)

    // Persists after close & reopen
    db.close()
    const reopened = openVault(root, 'a')
    expect(reopened.listFolders().map((f) => f.name)).toEqual(['架构', 'JAVA', '运维', welcome.name])
  })

  it('reorders notes in manual mode, keeps pinned on top, leaves new NULL notes at end, and preserves clocks/revision', () => {
    const root = makeTempDir()
    const db = openVault(root, 'a')
    const folder = db.createFolder('软件设计', null)
    const n1 = db.createNote({ folderId: folder.id, title: 'MavltBackup' })
    const n2 = db.createNote({ folderId: folder.id, title: '单向拉取' })
    const n3 = db.createNote({ folderId: folder.id, title: 'SSH 密钥' })
    const pinned = db.createNote({ folderId: folder.id, title: '置顶索引', isPinned: true })

    db.createSnapshot(true)
    const verBefore = db.getDataVersion()

    // Reorder unpinned siblings
    const changed = db.reorderNotes([n3.id, n1.id, n2.id])
    expect(changed).toBe(3)
    expect(db.getDataVersion()).toBe(verBefore + 1)
    expect(db.hasUnsnapshottedChanges()).toBe(true)

    const manual = db.listNotes({ folderId: folder.id, sortBy: 'manual', sortDir: 'asc' })
    expect(manual.map((n) => n.id)).toEqual([pinned.id, n3.id, n1.id, n2.id])
    expect(manual.find((n) => n.id === n1.id)?.updatedAt).toBe(n1.updatedAt)
    expect(manual.find((n) => n.id === n1.id)?.sortOrder).toBe(20)
    expect(db.getNote(n1.id)?.revision).toBe(n1.revision)

    // Newly created note has sort_order = NULL and stays after explicitly ordered siblings
    const n4 = db.createNote({ folderId: folder.id, title: 'MarkVault' })
    expect(
      db.listNotes({ folderId: folder.id, sortBy: 'manual', sortDir: 'asc' }).map((n) => n.id)
    ).toEqual([pinned.id, n3.id, n1.id, n2.id, n4.id])

    // Re-applying same order is a no-op
    expect(db.reorderNotes([n3.id, n1.id, n2.id])).toBe(0)

    // Rollback on data_version trigger failure
    const raw = new Database(db.paths.workingDb)
    try {
      raw.exec(
        "CREATE TRIGGER rejectNoteOrderVer BEFORE UPDATE OF value ON app_meta WHEN NEW.key='data_version' BEGIN SELECT RAISE(ABORT,'fail ver'); END"
      )
      expect(() => db.reorderNotes([n2.id, n1.id, n3.id])).toThrow('fail ver')
      raw.exec('DROP TRIGGER rejectNoteOrderVer')
    } finally {
      raw.close()
    }
    expect(
      db.listNotes({ folderId: folder.id, sortBy: 'manual', sortDir: 'asc' }).map((n) => n.id)
    ).toEqual([pinned.id, n3.id, n1.id, n2.id, n4.id])
  })

  it('upgrades legacy databases missing notes.sort_order without bumping CURRENT_SCHEMA_VERSION', () => {
    const dir = makeTempDir('mv-legacy-note-sort-')
    const dataDir = path.join(dir, 'data')
    fs.mkdirSync(dataDir, { recursive: true })
    const snapPath = path.join(dataDir, 'notes.sqlite')
    const legacy = new Database(snapPath)
    try {
      legacy.exec(`
        CREATE TABLE folders (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE notes (
          id TEXT PRIMARY KEY, folder_id TEXT NULL, title TEXT NOT NULL,
          content_md TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
          content_hash TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
          word_count INTEGER NOT NULL DEFAULT 0, is_pinned INTEGER NOT NULL DEFAULT 0,
          is_favorite INTEGER NOT NULL DEFAULT 0, is_conflict_copy INTEGER NOT NULL DEFAULT 0,
          conflict_source_id TEXT NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
          deleted_at INTEGER NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          updated_by TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
        INSERT INTO app_meta VALUES ('schema_version', '1', 1000);
        INSERT INTO notes VALUES ('n1', NULL, 'Legacy', 'hi', 'hi', 'abc', 1, 2, 0, 0, 0, NULL, 0, NULL, 1000, 1000, 'old');
      `)
    } finally {
      legacy.close()
    }

    const upgraded = new VaultDatabase(dir, 'Mac', { deferStartupBackup: true })
    try {
      expect(upgraded.getMeta('schema_version')).toBe(String(CURRENT_SCHEMA_VERSION))
      expect(CURRENT_SCHEMA_VERSION).toBe(1)
      expect(upgraded.getNote('n1')?.sortOrder).toBeNull()
      expect(upgraded.reorderNotes(['n1'])).toBe(1)
      expect(upgraded.getNote('n1')?.sortOrder).toBe(10)
    } finally {
      upgraded.close()
    }
  })
})

describe('sqliteMerger 3-way merge for folder and note ordering', () => {
  it('preserves concurrent folder rename and folder reorder independently', () => {
    const root = makeTempDir('mv-merge-folder-')
    const baseDb = openVault(root, 'base')
    const parent = baseDb.createFolder('软件设计', null)
    const f1 = baseDb.createFolder('JAVA', parent.id)
    const f2 = baseDb.createFolder('运维', parent.id)
    baseDb.createSnapshot(true)

    const a = openVault(root, 'devA', baseDb.paths.snapshotDb)
    const b = openVault(root, 'devB', baseDb.paths.snapshotDb)

    a.renameFolder(f1.id, 'Java 核心')
    b.reorderFolders([f2.id, f1.id])

    const outPath = path.join(root, 'merged.sqlite')
    mergeSqliteDatabases({
      localDbPath: a.paths.workingDb,
      remoteDbPath: b.paths.workingDb,
      baseDbPath: baseDb.paths.workingDb,
      outputDbPath: outPath
    })

    const merged = new Database(outPath, { readonly: true })
    try {
      const rows = merged
        .prepare('SELECT id, name, sort_order FROM folders WHERE parent_id = ? ORDER BY sort_order ASC')
        .all(parent.id) as Array<{ id: string; name: string; sort_order: number }>
      expect(rows.map((r) => r.id)).toEqual([f2.id, f1.id])
      expect(rows.find((r) => r.id === f1.id)?.name).toBe('Java 核心')
    } finally {
      merged.close()
    }
  })

  it('resolves incompatible concurrent folder reorders commutatively to a single permutation', () => {
    const root = makeTempDir('mv-merge-folder-conflict-')
    const baseDb = openVault(root, 'base')
    const parent = baseDb.createFolder('软件设计', null)
    const f1 = baseDb.createFolder('A', parent.id)
    const f2 = baseDb.createFolder('B', parent.id)
    const f3 = baseDb.createFolder('C', parent.id)
    baseDb.createSnapshot(true)

    const a = openVault(root, 'devA', baseDb.paths.snapshotDb)
    const b = openVault(root, 'devB', baseDb.paths.snapshotDb)
    a.reorderFolders([f2.id, f1.id, f3.id])
    b.reorderFolders([f3.id, f2.id, f1.id])

    const outAB = path.join(root, 'ab.sqlite')
    const outBA = path.join(root, 'ba.sqlite')
    mergeSqliteDatabases({
      localDbPath: a.paths.workingDb,
      remoteDbPath: b.paths.workingDb,
      baseDbPath: baseDb.paths.workingDb,
      outputDbPath: outAB
    })
    mergeSqliteDatabases({
      localDbPath: b.paths.workingDb,
      remoteDbPath: a.paths.workingDb,
      baseDbPath: baseDb.paths.workingDb,
      outputDbPath: outBA
    })

    const readOrder = (p: string) => {
      const d = new Database(p, { readonly: true })
      try {
        return (
          d
            .prepare('SELECT id, sort_order FROM folders WHERE parent_id = ? ORDER BY sort_order ASC')
            .all(parent.id) as Array<{
            id: string
            sort_order: number
          }>
        ).map((r) => r.id)
      } finally {
        d.close()
      }
    }
    const orderAB = readOrder(outAB)
    const orderBA = readOrder(outBA)
    expect(orderAB).toEqual(orderBA)
    expect([
      [f2.id, f1.id, f3.id],
      [f3.id, f2.id, f1.id]
    ]).toContainEqual(orderAB)
  })

  it('merges concurrent note edits with reorders, keeps disjoint folder reorders, and preserves ranks from legacy DBs', () => {
    const root = makeTempDir('mv-merge-note-')
    const baseDb = openVault(root, 'base')
    const fa = baseDb.createFolder('FA', null)
    const fb = baseDb.createFolder('FB', null)
    const a1 = baseDb.createNote({ folderId: fa.id, title: 'A1', contentMd: 'v1' })
    const a2 = baseDb.createNote({ folderId: fa.id, title: 'A2', contentMd: 'v1' })
    const b1 = baseDb.createNote({ folderId: fb.id, title: 'B1', contentMd: 'v1' })
    const b2 = baseDb.createNote({ folderId: fb.id, title: 'B2', contentMd: 'v1' })
    baseDb.createSnapshot(true)

    const devA = openVault(root, 'devA', baseDb.paths.snapshotDb)
    const devB = openVault(root, 'devB', baseDb.paths.snapshotDb)

    // devA edits a1 content AND reorders FA; devB reorders FB only
    const edited = devA.updateNote(a1.id, { contentMd: 'v2-from-A' })
    devA.reorderNotes([a2.id, a1.id])
    devB.reorderNotes([b2.id, b1.id])

    const outPath = path.join(root, 'merged.sqlite')
    mergeSqliteDatabases({
      localDbPath: devA.paths.workingDb,
      remoteDbPath: devB.paths.workingDb,
      baseDbPath: baseDb.paths.workingDb,
      outputDbPath: outPath
    })
    const merged = new Database(outPath, { readonly: true })
    try {
      const rows = merged
        .prepare('SELECT id, folder_id, content_md, sort_order, updated_at, revision FROM notes')
        .all() as Array<{
        id: string
        folder_id: string
        content_md: string
        sort_order: number | null
        updated_at: number
        revision: number
      }>
      const byId = new Map(rows.map((r) => [r.id, r]))
      expect(byId.get(a1.id)?.content_md).toBe('v2-from-A')
      expect(byId.get(a1.id)?.updated_at).toBe(edited.updatedAt)
      expect(byId.get(a2.id)?.sort_order).toBe(10)
      expect(byId.get(a1.id)?.sort_order).toBe(20)
      expect(byId.get(b2.id)?.sort_order).toBe(10)
      expect(byId.get(b1.id)?.sort_order).toBe(20)
      // Pure reorder in FB never bumps updated_at or revision
      expect(byId.get(b1.id)?.updated_at).toBe(b1.updatedAt)
      expect(byId.get(b1.id)?.revision).toBe(b1.revision)
    } finally {
      merged.close()
    }

    // Legacy DB lacking notes.sort_order does not wipe out existing sort_order values
    const legacyCopy = path.join(root, 'legacy-remote.sqlite')
    fs.copyFileSync(devB.paths.workingDb, legacyCopy)
    const raw = new Database(legacyCopy)
    try {
      raw.exec('ALTER TABLE notes DROP COLUMN sort_order')
    } finally {
      raw.close()
    }
    const outLegacy = path.join(root, 'merged-legacy.sqlite')
    mergeSqliteDatabases({
      localDbPath: outPath,
      remoteDbPath: legacyCopy,
      baseDbPath: baseDb.paths.workingDb,
      outputDbPath: outLegacy
    })
    const checkLegacy = new Database(outLegacy, { readonly: true })
    try {
      const a2Row = checkLegacy
        .prepare('SELECT sort_order FROM notes WHERE id = ?')
        .get(a2.id) as { sort_order: number | null }
      const b2Row = checkLegacy
        .prepare('SELECT sort_order FROM notes WHERE id = ?')
        .get(b2.id) as { sort_order: number | null }
      expect(a2Row.sort_order).toBe(10)
      expect(b2Row.sort_order).toBe(10)
    } finally {
      checkLegacy.close()
    }
  })

  it('tracks pure note sort_order changes as noteOrderChanged without marking notes changed for FTS', () => {
    const root = makeTempDir('mv-swap-order-')
    const a = openVault(root, 'a')
    const n1 = a.createNote({ title: 'First' })
    const n2 = a.createNote({ title: 'Second' })
    a.createSnapshot(true)

    const b = openVault(root, 'b', a.paths.snapshotDb)
    b.reorderNotes([n2.id, n1.id])
    const staged = path.join(root, 'staged.sqlite')
    b.vacuumWorkingInto(staged)

    const res = a.swapWorkingDatabaseFromFile(staged, null, { skipVerify: true })
    expect(res.noteOrderChanged).toBe(true)
    expect(res.changedNoteIds).toEqual([])
    expect(res.hasAnyChange).toBe(true)
  })
})

describe('Tree reorder helpers, persisted sort prefs & NoteMenu actions', () => {
  it('computes sibling bounds, swaps adjacent items, and sorts folder groups by name', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(getSiblingMoveBounds(items, 'a')).toEqual({ canMoveUp: false, canMoveDown: true })
    expect(getSiblingMoveBounds(items, 'b')).toEqual({ canMoveUp: true, canMoveDown: true })
    expect(getSiblingMoveBounds(items, 'c')).toEqual({ canMoveUp: true, canMoveDown: false })
    expect(getSiblingMoveBounds(items, 'x')).toBeNull()

    expect(computeSwappedSiblingIds(items, 'a', 'up')).toBeNull()
    expect(computeSwappedSiblingIds(items, 'c', 'down')).toBeNull()
    expect(computeSwappedSiblingIds(items, 'b', 'up')).toEqual(['b', 'a', 'c'])
    expect(computeSwappedSiblingIds(items, 'b', 'down')).toEqual(['a', 'c', 'b'])

    const groups = buildSortedFolderOrderGroups([
      { id: 'f1', parentId: null, name: 'JAVA' },
      { id: 'f2', parentId: null, name: '运维' },
      { id: 'f3', parentId: 'f1', name: '第2章' },
      { id: 'f4', parentId: 'f1', name: '第1章' },
      { id: 'f5', parentId: 'f2', name: '唯一子目录' }
    ])
    // In zh-CN ICU collation, Chinese precedes Latin and numeric collation orders 第1章 < 第2章.
    expect(groups).toEqual([
      { parentId: null, prevIds: ['f1', 'f2'], nextIds: ['f2', 'f1'] },
      { parentId: 'f1', prevIds: ['f3', 'f4'], nextIds: ['f4', 'f3'] }
    ])
  })

  it('persists and validates stored sort prefs with manual mode forced ascending', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v)
    })

    expect(defaultSortDirFor('manual')).toBe('asc')
    expect(defaultSortDirFor('title')).toBe('asc')
    expect(defaultSortDirFor('updated_at')).toBe('desc')
    expect(readStoredNoteSort()).toEqual({ sortBy: 'updated_at', sortDir: 'desc' })

    store.set('mv:sortBy', 'manual')
    store.set('mv:sortDir', 'desc')
    expect(readStoredNoteSort()).toEqual({ sortBy: 'manual', sortDir: 'asc' })

    store.set('mv:sortBy', 'created_at')
    store.set('mv:sortDir', 'asc')
    expect(readStoredNoteSort()).toEqual({ sortBy: 'created_at', sortDir: 'asc' })

    store.set('mv:sortBy', 'bogus')
    store.set('mv:sortDir', 'bogus')
    expect(readStoredNoteSort()).toEqual({ sortBy: 'updated_at', sortDir: 'desc' })
  })

  it('wires sort menu and right-click move up/down across NoteMenu, NoteListPanel, App, IPC, and preload', () => {
    const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    const noteMenu = read('src/renderer/src/components/NoteMenu.tsx')
    const noteList = read('src/renderer/src/components/NoteListPanel.tsx')
    const app = read('src/renderer/src/App.tsx')
    const main = read('src/main/index.ts')
    const preload = read('src/preload/index.ts')

    expect(noteMenu).toContain("label: '上移'")
    expect(noteMenu).toContain("label: '下移'")
    expect(noteMenu).toContain('disabled={disabled}')
    expect(noteMenu.indexOf("label: '上移'")).toBeLessThan(noteMenu.indexOf("label: '移动到…'"))

    expect(noteList).toContain('排序方式')
    expect(noteList).toContain('手动排序')
    expect(noteList).toContain('文件夹按名称排序')
    expect(noteList).toContain('label="上移"')
    expect(noteList).toContain('label="下移"')
    expect(noteList).toContain("sortBy === 'title' || sortBy === 'manual'")

    expect(app).toContain('handleReorderNotes')
    expect(app).toContain('handleReorderFolders')
    expect(app).toContain('handleSortFoldersByName')
    expect(main).toContain("handle('folders:reorder'")
    expect(main).toContain("handle('notes:reorder'")
    expect(preload).toContain("ipcRenderer.invoke('folders:reorder'")
    expect(preload).toContain("ipcRenderer.invoke('notes:reorder'")
  })
})
