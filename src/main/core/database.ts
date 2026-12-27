import fs from 'fs'
import path from 'path'
import os from 'os'
import crypto from 'crypto'
import Database from 'better-sqlite3'
import { renameSyncWithRetry } from './fsRetry'
import {
  isSerializedSecretDocument,
  parseSecretDocument,
  serializeSecretDocument,
  summarizeSecretDocument
} from '../../shared/secretDocument'
import { scanTextForSensitiveRisks } from '../../shared/sensitiveRedaction'
import { ulid } from 'ulid'
import type {
  Attachment,
  ConflictPair,
  ConflictResolution,
  DailyMemoEntry,
  DailySummary,
  Folder,
  HealthCheckReport,
  HeatmapDay,
  HeatmapDayNoteRef,
  IntervalDaysRule,
  LocalBackupInfo,
  Note,
  NoteHeadingsResponse,
  NoteKind,
  NoteLockStatus,
  NoteQueryFilter,
  NoteSummary,
  NoteTaskItem,
  NoteUpdatePatch,
  NoteVersion,
  OrphanCleanupResult,
  ReminderActionContext,
  ReminderCreateInput,
  ReminderItem,
  ReminderListOptions,
  ReminderMode,
  ReminderRepeatRule,
  ReminderSnoozeResult,
  ReminderUpdatePatch,
  SearchResult,
  SyncLog,
  SyncLogStatus,
  Tag,
  UpdateNoteResult,
  VaultInsights,
  VaultStats,
  WikiLinkPreview
} from '../../shared/types'
import {
  clampIntervalMinutes,
  computeIntervalSnoozeTarget,
  computeNextIntervalOccurrence,
  evaluateIntervalDueState,
  inferReminderMode,
  isValidWindowBounds,
  normalizeWindowBounds
} from '../../shared/reminderSchedule'
import {
  assertSchemaVersionCompatible,
  CURRENT_SCHEMA_VERSION,
  HISTORY_DB_SCHEMA_SQL,
  isPurgedNote,
  MAIN_DB_SCHEMA_SQL,
  runSchemaMigrations,
  SEARCH_DB_SCHEMA_SQL,
  VAULT_GITIGNORE_CONTENT
} from './schema'
import {
  areImportedNotesDuplicate,
  type ImportDedupSession,
  type ImportSourceFormat,
  extFromMimeType,
  extractAssetRefsFromMarkdown,
  extractSummaryAndWordCount,
  mimeTypeFromExt,
  normalizeVaultAssetRef,
  resolveInsideVault,
  resolveVaultAssetPath,
  rewriteMarkdownImages,
  sanitizeFileName,
  sha256Buffer,
  sha256String,
  toPosixPath
} from './pathUtils'
import {
  extractHeadingIndex,
  extractSectionSnippet,
  markdownReferencesWikiTitle,
  parseWikiLinkRaw,
  rewriteWikiLinksInMarkdown
} from '../../shared/wikiLinks'
import { stripTableLayoutComments } from '../../shared/tableLayout'

export interface VaultPaths {
  root: string
  dataDir: string
  snapshotDb: string
  assetsDir: string
  exportsDir: string
  localDir: string
  backupsDir: string
  workingDb: string
  searchDb: string
  historyDb: string
  gitignore: string
}

export function getVaultPaths(vaultRoot: string): VaultPaths {
  const root = path.resolve(vaultRoot)
  const dataDir = path.join(root, 'data')
  const localDir = path.join(root, '.local')
  return {
    root,
    dataDir,
    snapshotDb: path.join(dataDir, 'notes.sqlite'),
    assetsDir: path.join(root, 'assets'),
    exportsDir: path.join(root, 'exports'),
    localDir,
    backupsDir: path.join(localDir, 'backups'),
    workingDb: path.join(localDir, 'working.sqlite'),
    searchDb: path.join(localDir, 'search_fts.sqlite'),
    historyDb: path.join(localDir, 'history.sqlite'),
    gitignore: path.join(root, '.gitignore')
  }
}

/**
 * Strip a trailing "[冲突副本 - device time]" suffix from a note title.
 */
export function stripConflictSuffix(title: string): string {
  return title.replace(/\s*\[冲突副本[^\]]*\]\s*$/u, '').trim()
}

/**
 * Safely verify a SQLite file's structural integrity without mutating it.
 */
export function verifySqliteFile(
  dbPath: string,
  fullCheck = false,
  requireCoreTables = false
): { ok: boolean; detail: string } {
  if (!fs.existsSync(dbPath)) {
    return { ok: false, detail: '文件不存在' }
  }
  let testDb: Database.Database | null = null
  try {
    testDb = new Database(dbPath, { readonly: true, fileMustExist: true })
    testDb.pragma('trusted_schema = OFF')
    const rows = testDb.pragma(fullCheck ? 'integrity_check' : 'quick_check') as Array<
      Record<string, string>
    >
    const values = rows.map((r) => Object.values(r)[0])
    if (values.length === 0 || values.some((v) => v !== 'ok')) {
      return { ok: false, detail: values.join('; ') || '完整性校验失败' }
    }
    if (requireCoreTables) {
      const tables = testDb
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
        .all() as Array<{ name: string }>
      const names = new Set(tables.map((t) => t.name))
      if (!names.has('notes') || !names.has('folders')) {
        return { ok: false, detail: '缺少核心业务表 (notes/folders)，不是有效的 MarkVault 数据库' }
      }
      assertSchemaVersionCompatible(testDb, '数据库')
    }
    return { ok: true, detail: 'ok' }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) }
  } finally {
    try {
      testDb?.close()
    } catch {
      // ignore
    }
  }
}

interface NoteSummaryRow {
  id: string
  folder_id: string | null
  title: string
  summary: string
  word_count: number
  is_pinned: number
  is_favorite: number
  is_locked: number
  note_kind?: string
  sort_order: number | null
  is_conflict_copy: number
  conflict_source_id: string | null
  is_deleted: number
  deleted_at: number | null
  created_at: number
  updated_at: number
  updated_by: string
}

interface NoteRow extends NoteSummaryRow {
  content_md: string
  content_hash: string
  revision: number
}

const NOTE_SUMMARY_COLUMNS = `
  n.id, n.folder_id, n.title, n.summary, n.word_count,
  n.is_pinned, n.is_favorite, n.is_locked, COALESCE(n.note_kind, 'standard') AS note_kind, n.sort_order, n.is_conflict_copy, n.conflict_source_id,
  n.is_deleted, n.deleted_at, n.created_at, n.updated_at, n.updated_by
`

interface FolderRow {
  id: string
  name: string
  parent_id: string | null
  sort_order: number
  is_deleted: number
  created_at: number
  updated_at: number
  updated_by: string
  note_count?: number
}

interface TagRow {
  id: string
  name: string
  color: string
  is_deleted: number
  updated_at: number
  note_count?: number
}

/**
 * MarkVault 核心 SQLite 数据库与全文检索（FTS5）存储引擎。
 * 作者：Xuesong Tang
 */
export class VaultDatabase {
  public readonly paths: VaultPaths
  public readonly deviceName: string
  private db!: Database.Database
  private searchDb!: Database.Database
  private historyDb!: Database.Database
  private static readonly MAX_STMT_CACHE_SIZE = 96
  /** Cap synchronous FTS5 trigram body indexing per note at 256 KB to prevent 5-15s main-process stalls on 100k-row data notes; oversized notes are seamlessly unioned via `getOversizedFtsNoteIds()`. */
  private static readonly MAX_FTS_INDEX_CHARS = 256_000
  private static readonly LARGE_NOTE_VERSION_THRESHOLD_CHARS = 500_000
  private stmtCache = new Map<string, Database.Statement>()
  private searchStmtCache = new Map<string, Database.Statement>()
  private historyStmtCache = new Map<string, Database.Statement>()
  private oversizedFtsIdsCache: { version: number; ids: string[] } | null = null
  private closed = false
  private periodicBackupPending = false
  private pendingFtsRetryTimer: ReturnType<typeof setTimeout> | null = null
  private pendingFtsDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private cleanShutdownSentinel: {
    working?: { mtimeMs: number; size: number }
    history?: { mtimeMs: number; size: number }
    search?: { mtimeMs: number; size: number }
  } | null = null

  private prep(sql: string): Database.Statement {
    const cached = this.stmtCache.get(sql)
    if (cached) {
      return cached
    }
    if (this.stmtCache.size >= VaultDatabase.MAX_STMT_CACHE_SIZE) {
      const oldestKey = this.stmtCache.keys().next().value
      if (oldestKey !== undefined) {
        this.stmtCache.delete(oldestKey)
      }
    }
    const stmt = this.db.prepare(sql)
    this.stmtCache.set(sql, stmt)
    return stmt
  }

  private prepSearch(sql: string): Database.Statement {
    const cached = this.searchStmtCache.get(sql)
    if (cached) {
      return cached
    }
    if (this.searchStmtCache.size >= VaultDatabase.MAX_STMT_CACHE_SIZE) {
      const oldestKey = this.searchStmtCache.keys().next().value
      if (oldestKey !== undefined) {
        this.searchStmtCache.delete(oldestKey)
      }
    }
    const stmt = this.searchDb.prepare(sql)
    this.searchStmtCache.set(sql, stmt)
    return stmt
  }

  private prepHistory(sql: string): Database.Statement {
    const cached = this.historyStmtCache.get(sql)
    if (cached) {
      return cached
    }
    if (this.historyStmtCache.size >= VaultDatabase.MAX_STMT_CACHE_SIZE) {
      const oldestKey = this.historyStmtCache.keys().next().value
      if (oldestKey !== undefined) {
        this.historyStmtCache.delete(oldestKey)
      }
    }
    const stmt = this.historyDb.prepare(sql)
    this.historyStmtCache.set(sql, stmt)
    return stmt
  }

  constructor(
    vaultRoot: string,
    deviceName?: string,
    options?: { deferStartupBackup?: boolean }
  ) {
    this.paths = getVaultPaths(vaultRoot)
    this.deviceName = deviceName || os.hostname() || 'Mac'
    this.ensureVaultLayout()
    this.openDatabases(Boolean(options?.deferStartupBackup))
  }

  private getCleanShutdownPath(): string {
    return path.join(this.paths.localDir, '.clean-shutdown.json')
  }

  private consumeCleanShutdownSentinel(): void {
    this.cleanShutdownSentinel = null
    const sentinelPath = this.getCleanShutdownPath()
    if (!fs.existsSync(sentinelPath)) return
    try {
      const raw = fs.readFileSync(sentinelPath, 'utf8')
      const parsed = JSON.parse(raw) as typeof this.cleanShutdownSentinel
      if (parsed && typeof parsed === 'object') {
        this.cleanShutdownSentinel = parsed
      }
    } catch {
      this.cleanShutdownSentinel = null
    } finally {
      // Consume immediately so a crash/power-loss before clean close always triggers full quick_check on next launch
      try {
        fs.unlinkSync(sentinelPath)
      } catch {
        // ignore
      }
    }
  }

  private isVerifiedCleanDb(
    filePath: string,
    recorded?: { mtimeMs: number; size: number }
  ): boolean {
    if (!recorded || !Number.isFinite(recorded.mtimeMs) || !Number.isFinite(recorded.size)) {
      return false
    }
    try {
      const st = fs.statSync(filePath)
      if (st.mtimeMs !== recorded.mtimeMs || st.size !== recorded.size) {
        return false
      }
      // If a non-empty WAL exists, run full quick_check to ensure clean recovery
      const walPath = `${filePath}-wal`
      if (fs.existsSync(walPath) && fs.statSync(walPath).size > 0) {
        return false
      }
      return true
    } catch {
      return false
    }
  }

  private writeCleanShutdownSentinel(): void {
    try {
      const snap = (filePath: string): { mtimeMs: number; size: number } | undefined => {
        try {
          if (!fs.existsSync(filePath)) return undefined
          const walPath = `${filePath}-wal`
          if (fs.existsSync(walPath) && fs.statSync(walPath).size > 0) return undefined
          const st = fs.statSync(filePath)
          return { mtimeMs: st.mtimeMs, size: st.size }
        } catch {
          return undefined
        }
      }
      const payload = {
        working: snap(this.paths.workingDb),
        history: snap(this.paths.historyDb),
        search: snap(this.paths.searchDb)
      }
      fs.mkdirSync(this.paths.localDir, { recursive: true })
      fs.writeFileSync(this.getCleanShutdownPath(), JSON.stringify(payload), 'utf8')
    } catch {
      // best effort
    }
  }

  private ensureVaultLayout(): void {
    this.assertSafeVaultLayout()
    fs.mkdirSync(this.paths.root, { recursive: true })
    fs.mkdirSync(this.paths.dataDir, { recursive: true })
    fs.mkdirSync(this.paths.assetsDir, { recursive: true })
    fs.mkdirSync(this.paths.localDir, { recursive: true })
    fs.mkdirSync(this.paths.backupsDir, { recursive: true })

    if (!fs.existsSync(this.paths.gitignore)) {
      fs.writeFileSync(this.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')
    }

    this.consumeCleanShutdownSentinel()

    // Self-healing guard: if working.sqlite exists and was not cleanly closed (or changed externally),
    // run SQLite quick_check; if corrupted, quarantine safely (never delete!) and auto-recover.
    if (
      fs.existsSync(this.paths.workingDb) &&
      !this.isVerifiedCleanDb(this.paths.workingDb, this.cleanShutdownSentinel?.working)
    ) {
      const check = verifySqliteFile(this.paths.workingDb, false)
      if (!check.ok) {
        const quarantine = path.join(
          this.paths.localDir,
          `working.corrupted-${Date.now()}.sqlite`
        )
        try {
          fs.renameSync(this.paths.workingDb, quarantine)
        } catch {
          // ignore
        }
        for (const suffix of ['-wal', '-shm']) {
          const p = this.paths.workingDb + suffix
          if (fs.existsSync(p)) {
            try {
              fs.unlinkSync(p)
            } catch {
              // ignore
            }
          }
        }
      }
    }

    // Bootstrap working DB from verified snapshot or newest healthy local backup
    if (!fs.existsSync(this.paths.workingDb)) {
      if (fs.existsSync(this.paths.snapshotDb) && verifySqliteFile(this.paths.snapshotDb, false).ok) {
        fs.copyFileSync(this.paths.snapshotDb, this.paths.workingDb)
      } else {
        const backups = this.scanBackupFiles()
        for (const b of backups) {
          if (verifySqliteFile(b.fullPath, false, true).ok) {
            fs.copyFileSync(b.fullPath, this.paths.workingDb)
            break
          }
        }
      }
    }
  }

  public assertSafeVaultLayout(): void {
    const { root, dataDir, assetsDir, exportsDir, localDir, backupsDir, snapshotDb, workingDb, searchDb, historyDb, gitignore } = this.paths
    resolveInsideVault(root, '.git')
    for (const dir of [dataDir, assetsDir, exportsDir, localDir, backupsDir]) {
      const fullPath = resolveInsideVault(root, path.relative(root, dir))
      const entry = fs.lstatSync(fullPath, { throwIfNoEntry: false })
      if (entry && !entry.isDirectory()) throw new Error(`笔记仓库目录无效: ${path.relative(root, dir)}`)
    }
    const dbFiles = [snapshotDb, workingDb, searchDb, historyDb].flatMap((dbPath) =>
      ['', '-wal', '-shm', '-journal'].map((suffix) => dbPath + suffix)
    )
    for (const file of [gitignore, ...dbFiles]) {
      const relative = path.relative(root, file)
      const fullPath = resolveInsideVault(root, relative)
      const entry = fs.lstatSync(fullPath, { throwIfNoEntry: false })
      if (entry && (!entry.isFile() || entry.nlink > 1)) {
        throw new Error(`笔记仓库文件无效: ${relative}`)
      }
    }
  }

  private openDatabases(deferStartupBackup = false): void {
    this.stmtCache.clear()
    this.searchStmtCache.clear()
    this.historyStmtCache.clear()
    this.oversizedFtsIdsCache = null
    this.db = new Database(this.paths.workingDb)
    try {
      this.db.pragma('trusted_schema = OFF')
      assertSchemaVersionCompatible(this.db, '工作数据库')
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('synchronous = NORMAL')
      this.db.pragma('foreign_keys = OFF') // Allow flexible row-level merging without strict FK ordering failures
      this.db.pragma('busy_timeout = 5000')
      this.db.pragma('cache_size = -8000') // Cap SQLite page cache at 8MB to keep memory footprint lean
      this.db.pragma('mmap_size = 0')
      this.db.pragma('temp_store = FILE')
      this.db.pragma('wal_autocheckpoint = 1000')
      this.db.exec(MAIN_DB_SCHEMA_SQL)
      this.ensureSchemaMigrations()
    } catch (err) {
      try {
        this.db.close()
      } catch {
        // ignore
      }
      throw err
    }

    const now = Date.now()
    const initMeta = this.db.prepare(
      `INSERT OR IGNORE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)`
    )
    initMeta.run('schema_version', String(CURRENT_SCHEMA_VERSION), now)
    initMeta.run('data_version', '1', now)
    initMeta.run('last_snapshot_version', '0', now)

    // Dedicated local history DB for non-rebuildable note_versions and sync_logs (isolated from FTS cache self-heal)
    try {
      if (
        fs.existsSync(this.paths.historyDb) &&
        !this.isVerifiedCleanDb(this.paths.historyDb, this.cleanShutdownSentinel?.history) &&
        !verifySqliteFile(this.paths.historyDb, false).ok
      ) {
        const stamp = Date.now()
        for (const suffix of ['', '-wal', '-shm']) {
          const p = this.paths.historyDb + suffix
          if (fs.existsSync(p)) {
            try {
              fs.renameSync(p, `${this.paths.historyDb}.corrupt-${stamp}${suffix}`)
            } catch {
              try {
                fs.unlinkSync(p)
              } catch {
                // ignore
              }
            }
          }
        }
      }

      this.historyDb = new Database(this.paths.historyDb)
      this.historyDb.pragma('trusted_schema = OFF')
      this.historyDb.pragma('journal_mode = WAL')
      this.historyDb.pragma('synchronous = NORMAL')
      this.historyDb.pragma('busy_timeout = 5000')
      this.historyDb.pragma('cache_size = -2000')
      this.historyDb.pragma('mmap_size = 0')
      this.historyDb.pragma('temp_store = FILE')
      this.historyDb.exec(HISTORY_DB_SCHEMA_SQL)

      // Self-heal search_fts.sqlite if ever corrupted (pure derived FTS index; never touches history.sqlite)
      if (
        fs.existsSync(this.paths.searchDb) &&
        !this.isVerifiedCleanDb(this.paths.searchDb, this.cleanShutdownSentinel?.search) &&
        !verifySqliteFile(this.paths.searchDb, false).ok
      ) {
        for (const suffix of ['', '-wal', '-shm']) {
          const p = this.paths.searchDb + suffix
          if (fs.existsSync(p)) {
            try {
              fs.unlinkSync(p)
            } catch {
              // ignore
            }
          }
        }
      }

      this.searchDb = new Database(this.paths.searchDb)
      this.searchDb.pragma('trusted_schema = OFF')
      this.searchDb.pragma('journal_mode = WAL')
      this.searchDb.pragma('synchronous = NORMAL')
      this.searchDb.pragma('busy_timeout = 5000')
      this.searchDb.pragma('cache_size = -4000') // Cap FTS5 search DB page cache at 4MB
      this.searchDb.pragma('mmap_size = 0')
      this.searchDb.pragma('temp_store = FILE')
      this.searchDb.exec(SEARCH_DB_SCHEMA_SQL)
      this.migrateLegacyHistoryFromSearchDb()
    } catch (err) {
      try {
        this.searchDb?.close()
      } catch {
        // ignore
      }
      try {
        this.historyDb?.close()
      } catch {
        // ignore
      }
      try {
        this.db?.close()
      } catch {
        // ignore
      }
      throw err
    }

    // Ensure FTS5 index is populated if empty while working DB has notes
    const noteCountRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM notes WHERE is_deleted = 0`)
      .get() as { cnt: number }
    const ftsCountRow = this.searchDb
      .prepare(`SELECT COUNT(*) AS cnt FROM notes_fts`)
      .get() as { cnt: number }

    if (noteCountRow.cnt > 0 && ftsCountRow.cnt === 0) {
      try {
        this.rebuildFtsIndex()
      } catch (err) {
        console.warn('[MarkVault] Startup FTS rebuild failed; notes remain intact in working DB:', err)
      }
    } else if (ftsCountRow.cnt > 0) {
      // One-time lightweight backfill of note_fts_map for O(log N) rowid deletes on legacy vaults
      const mapCount = (
        this.searchDb.prepare(`SELECT COUNT(*) AS cnt FROM note_fts_map`).get() as { cnt: number }
      ).cnt
      if (mapCount === 0) {
        this.searchDb
          .prepare(`INSERT OR IGNORE INTO note_fts_map (note_id, fts_rowid) SELECT note_id, rowid FROM notes_fts`)
          .run()
      }
    }
    this.flushPendingFtsUpdates()

    // Seed a welcome note only for brand new empty vaults (no snapshot and no notes/folders at all)
    const totalNotes = (this.db.prepare(`SELECT COUNT(*) AS cnt FROM notes`).get() as { cnt: number }).cnt
    const totalFolders = (this.db.prepare(`SELECT COUNT(*) AS cnt FROM folders`).get() as { cnt: number }).cnt
    if (totalNotes === 0 && totalFolders === 0 && !fs.existsSync(this.paths.snapshotDb)) {
      this.seedWelcomeContent()
    }

    // Maintain automatic rolling verified backups (at most once per hour on open)
    if (!deferStartupBackup) {
      this.ensurePeriodicLocalBackup()
    }
  }

  private seedWelcomeContent(): void {
    const folder = this.createFolder('快速开始', null)
    const tag = this.createOrGetTag('指南', '#3b82f6')
    const welcomeMd = `# 欢迎使用 MarkVault

> [!TIP]
> **本地优先 · 极致轻量 · SQLite 随 Git 定时同步** — 所有笔记数据与图片统一存放在当前文件夹，换电脑只需克隆 Git 仓库即可 100% 恢复。

## 核心能力一览

| 特性 | 说明 |
| :--- | :--- |
| **SQLite 同步至 Git** | 同步前通过 \`VACUUM INTO\` 生成事务一致性快照，内置三路**行级自动合并引擎**，双机并发编辑不丢字 |
| **Word / Markdown 互通** | 直接拖入 \`.docx\` / \`.doc\` / \`.md\` 文件，自动提取图片至 \`assets/\`；支持导出 MD / Word / PDF / HTML |
| **高阶 Markdown 语法** | 支持 ==高亮标记==、数学公式、Mermaid 流程图、Callout 提示框、\`[[双链笔记]]\`、可勾选任务清单 |
| **写作效率工具** | 输入 \`/\` 呼出斜杠命令菜单，\`Cmd/Ctrl + K\` 毫秒级中英文检索，\`Cmd/Ctrl + \\\` 进入专注模式 |

## 数学公式与 Mermaid 图表示例

欧拉恒等式：$e^{i\\pi} + 1 = 0$，以及块级公式：

$$
\\text{SyncSafety} = \\text{VACUUM INTO} + \\text{RowLevelMerge}(L, R, B)
$$

\`\`\`mermaid
flowchart LR
    Edit["本地编辑 (WAL)"] --> Snap["VACUUM INTO 快照"]
    Snap --> Git["Gitee / GitHub"]
    Git --> Merge["行级三路自动合并"]
    Merge --> Multi["macOS & Windows 无缝同步"]
\`\`\`

## 开始清单

- [x] 初始化单一文件夹本地笔记仓库
- [ ] 在右上角 **设置** 中绑定 Gitee / GitHub 开启定时自动同步
- [ ] 拖入一份 \`.docx\` 或 \`.md\` 文档体验无损导入
- [ ] 尝试在编辑器中输入 \`/\` 体验斜杠命令，或按 \`Cmd/Ctrl + V\` 粘贴截图
`
    const note = this.createNote({
      folderId: folder.id,
      title: '欢迎使用 MarkVault',
      contentMd: welcomeMd
    })
    this.addTagToNote(note.id, tag.id)
    // Generate initial snapshot right away so the vault folder is immediately Git-ready
    this.createSnapshot(true)
  }

  private migrateLegacyHistoryFromSearchDb(): void {
    try {
      const legacyTables = new Set(
        (
          this.searchDb
            .prepare(
              `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('note_versions', 'sync_logs')`
            )
            .all() as Array<{ name: string }>
        ).map((r) => r.name)
      )
      if (legacyTables.size === 0) return

      if (legacyTables.has('note_versions')) {
        const legacyVersions = this.searchDb
          .prepare(
            `SELECT id, note_id, title, content_md, word_count, reason, created_at FROM note_versions ORDER BY id ASC`
          )
          .all() as Array<{
          id: number
          note_id: string
          title: string
          content_md: string
          word_count: number
          reason: string
          created_at: number
        }>
        if (legacyVersions.length > 0) {
          const existingCount = (
            this.historyDb.prepare(`SELECT COUNT(*) AS cnt FROM note_versions`).get() as {
              cnt: number
            }
          ).cnt
          const insertWithId = this.historyDb.prepare(
            `INSERT OR IGNORE INTO note_versions (id, note_id, title, content_md, word_count, reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          const insertAutoId = this.historyDb.prepare(
            `INSERT INTO note_versions (note_id, title, content_md, word_count, reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          this.historyDb.transaction(() => {
            for (const v of legacyVersions) {
              if (existingCount === 0) {
                insertWithId.run(
                  v.id,
                  v.note_id,
                  v.title,
                  v.content_md,
                  v.word_count,
                  v.reason,
                  v.created_at
                )
              } else {
                insertAutoId.run(
                  v.note_id,
                  v.title,
                  v.content_md,
                  v.word_count,
                  v.reason,
                  v.created_at
                )
              }
            }
          })()
        }
        this.searchDb.exec(`DROP TABLE IF EXISTS note_versions`)
      }

      if (legacyTables.has('sync_logs')) {
        const legacyLogs = this.searchDb
          .prepare(
            `SELECT id, status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at FROM sync_logs ORDER BY id ASC`
          )
          .all() as Array<{
          id: number
          status: string
          commit_hash: string | null
          changed_notes: number
          conflict_count: number
          message: string
          duration_ms: number
          synced_at: number
        }>
        if (legacyLogs.length > 0) {
          const existingCount = (
            this.historyDb.prepare(`SELECT COUNT(*) AS cnt FROM sync_logs`).get() as {
              cnt: number
            }
          ).cnt
          const insertWithId = this.historyDb.prepare(
            `INSERT OR IGNORE INTO sync_logs (id, status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          const insertAutoId = this.historyDb.prepare(
            `INSERT INTO sync_logs (status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          this.historyDb.transaction(() => {
            for (const l of legacyLogs) {
              if (existingCount === 0) {
                insertWithId.run(
                  l.id,
                  l.status,
                  l.commit_hash,
                  l.changed_notes,
                  l.conflict_count,
                  l.message,
                  l.duration_ms,
                  l.synced_at
                )
              } else {
                insertAutoId.run(
                  l.status,
                  l.commit_hash,
                  l.changed_notes,
                  l.conflict_count,
                  l.message,
                  l.duration_ms,
                  l.synced_at
                )
              }
            }
          })()
        }
        this.searchDb.exec(`DROP TABLE IF EXISTS sync_logs`)
      }
    } catch (err) {
      console.warn('[MarkVault] Legacy history migration from search_fts.sqlite skipped:', err)
    }
  }

  public isClosed(): boolean {
    return this.closed
  }

  public close(): void {
    if (this.closed) return
    if (this.pendingFtsDebounceTimer) {
      clearTimeout(this.pendingFtsDebounceTimer)
      this.pendingFtsDebounceTimer = null
      try {
        this.flushPendingFtsUpdates()
      } catch {
        // best effort flush before close
      }
    }
    this.closed = true
    if (this.pendingFtsRetryTimer) {
      clearTimeout(this.pendingFtsRetryTimer)
      this.pendingFtsRetryTimer = null
    }
    this.stmtCache.clear()
    this.searchStmtCache.clear()
    this.historyStmtCache.clear()
    let allClosedCleanly = true
    try {
      this.db?.close()
    } catch {
      allClosedCleanly = false
    }
    try {
      this.searchDb?.close()
    } catch {
      allClosedCleanly = false
    }
    try {
      this.historyDb?.close()
    } catch {
      allClosedCleanly = false
    }
    if (allClosedCleanly) {
      this.writeCleanShutdownSentinel()
    }
  }

  /**
   * Flush WAL frames passively so external read-only connections (e.g. SyncWorker) see latest pages.
   */
  public checkpointWal(): void {
    try {
      this.db.pragma('wal_checkpoint(PASSIVE)')
    } catch {
      // ignore
    }
  }

  /**
   * Lightweight fingerprint of every note row (including tombstones) used to compute
   * exactly which notes changed after loading a synced database.
   */
  public getNoteFingerprints(): Map<string, string> {
    const rows = this.db
      .prepare(
        `SELECT id, content_hash, is_deleted, updated_at, revision, folder_id, title, is_pinned, is_favorite, is_locked, COALESCE(note_kind, 'standard') AS note_kind FROM notes`
      )
      .all() as Array<{
      id: string
      content_hash: string
      is_deleted: number
      updated_at: number
      revision: number
      folder_id: string | null
      title: string
      is_pinned: number
      is_favorite: number
      is_locked: number
      note_kind: string
    }>
    const map = new Map<string, string>()
    for (const r of rows) {
      map.set(
        r.id,
        `${r.content_hash}|${r.is_deleted}|${r.revision}|${r.updated_at}|${r.folder_id ?? ''}|${r.title}|${r.is_pinned}|${r.is_favorite}|${r.is_locked}|${r.note_kind}`
      )
    }
    return map
  }

  private getEntityChangeSnapshot(): {
    notes: Map<string, string>
    noteOrders: Map<string, string>
    folders: Map<string, string>
    tags: Map<string, string>
    tagSearchTokens: Map<string, string>
    noteTags: Map<string, { noteId: string; tagId: string; fp: string }>
    reminders: Map<string, string>
  } {
    const notes = this.getNoteFingerprints()
    const noteOrders = new Map<string, string>()
    for (const r of this.db.prepare(`SELECT id, sort_order FROM notes`).all() as Array<{
      id: string
      sort_order: number | null
    }>) {
      noteOrders.set(r.id, r.sort_order == null ? '' : String(r.sort_order))
    }
    const folders = new Map<string, string>()
    for (const r of this.db
      .prepare(`SELECT id, name, parent_id, sort_order, is_deleted, updated_at FROM folders`)
      .all() as Array<{
      id: string
      name: string
      parent_id: string | null
      sort_order: number
      is_deleted: number
      updated_at: number
    }>) {
      folders.set(
        r.id,
        `${r.name}|${r.parent_id ?? ''}|${r.sort_order}|${r.is_deleted}|${r.updated_at}`
      )
    }

    const tags = new Map<string, string>()
    const tagSearchTokens = new Map<string, string>()
    for (const r of this.db
      .prepare(`SELECT id, name, color, is_deleted, updated_at FROM tags`)
      .all() as Array<{
      id: string
      name: string
      color: string
      is_deleted: number
      updated_at: number
    }>) {
      tags.set(r.id, `${r.name}|${r.color}|${r.is_deleted}|${r.updated_at}`)
      tagSearchTokens.set(r.id, `${r.name}|${r.is_deleted}`)
    }

    const noteTags = new Map<string, { noteId: string; tagId: string; fp: string }>()
    for (const r of this.db
      .prepare(`SELECT note_id, tag_id, is_deleted, updated_at FROM note_tags`)
      .all() as Array<{
      note_id: string
      tag_id: string
      is_deleted: number
      updated_at: number
    }>) {
      noteTags.set(`${r.note_id}\u0000${r.tag_id}`, {
        noteId: r.note_id,
        tagId: r.tag_id,
        fp: `${r.is_deleted}|${r.updated_at}`
      })
    }

    const reminders = new Map<string, string>()
    for (const r of this.db
      .prepare(
        `SELECT id, title, detail, note_id, mode, remind_at, repeat_rule, interval_minutes, interval_days,
                window_start_min, window_end_min, anchor_at, is_paused, snooze_until, snooze_for_occurrence,
                schedule_version, last_fired_occurrence, priority, sort_order, is_done, done_at, is_deleted, updated_at
         FROM reminders`
      )
      .all() as Array<Record<string, unknown>>) {
      const id = String(r.id)
      reminders.set(
        id,
        `${r.title}|${r.detail}|${r.note_id ?? ''}|${r.mode ?? ''}|${r.remind_at ?? ''}|${r.repeat_rule}|${r.interval_minutes ?? ''}|${r.interval_days ?? ''}|${r.window_start_min ?? ''}|${r.window_end_min ?? ''}|${r.anchor_at ?? ''}|${r.is_paused ?? 0}|${r.snooze_until ?? ''}|${r.snooze_for_occurrence ?? ''}|${r.schedule_version ?? 1}|${r.last_fired_occurrence ?? ''}|${r.priority}|${r.sort_order ?? ''}|${r.is_done}|${r.done_at ?? ''}|${r.is_deleted}|${r.updated_at}`
      )
    }

    return { notes, noteOrders, folders, tags, tagSearchTokens, noteTags, reminders }
  }

  private mapsDiffer(a: Map<string, string>, b: Map<string, string>): boolean {
    if (a.size !== b.size) return true
    for (const [k, v] of a) {
      if (b.get(k) !== v) return true
    }
    return false
  }

  /**
   * Write a transactionally consistent copy of the live working database to `targetPath`
   * WITHOUT touching last_snapshot_version (used for the second-stage sync merge).
   */
  public vacuumWorkingInto(targetPath: string): void {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath)
    const escaped = targetPath.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
  }

  // Delivery ticks and snoozes do not bump data_version. A remote reorder can
  // fast-forward past them. Keep the live device's receipts on the working
  // copy only, and only while the same reminder plan is still active.
  private preserveReminderDelivery(stagedPath: string): void {
    const local = this.db.prepare(
      `SELECT * FROM reminders WHERE is_deleted = 0 AND is_done = 0 AND is_paused = 0
       AND (mode = 'interval' OR (mode = 'scheduled' AND notified_at IS NOT NULL))`
    ).all() as ReminderRow[]
    if (!local.length) return
    const staged = new Database(stagedPath, { fileMustExist: true })
    try {
      staged.pragma('trusted_schema = OFF')
      const columns = new Set((staged.pragma('table_info(reminders)') as { name: string }[]).map(c => c.name))
      if (!columns.has('last_fired_occurrence') || !columns.has('schedule_version')) return
      const scheduled = staged.prepare(`
        UPDATE reminders SET notified_at = @notified_at
        WHERE id = @id AND mode = 'scheduled' AND is_deleted = 0 AND is_done = 0 AND is_paused = 0
          AND notified_at IS NULL AND remind_at = @remind_at AND repeat_rule = @repeat_rule
          AND schedule_version = @schedule_version AND done_at IS @done_at
      `)
      const interval = staged.prepare(`
        UPDATE reminders SET remind_at = @remind_at, notified_at = @notified_at,
          snooze_until = @snooze_until, snooze_for_occurrence = @snooze_for_occurrence,
          last_fired_occurrence = @last_fired_occurrence
        WHERE id = @id AND mode = 'interval' AND is_deleted = 0 AND is_done = 0 AND is_paused = 0
          AND schedule_version = @schedule_version AND done_at IS @done_at
          AND anchor_at IS @anchor_at AND interval_minutes IS @interval_minutes
          AND interval_days IS @interval_days AND window_start_min IS @window_start_min
          AND window_end_min IS @window_end_min
          AND (remind_at IS NOT @remind_at OR notified_at IS NOT @notified_at
            OR snooze_until IS NOT @snooze_until OR snooze_for_occurrence IS NOT @snooze_for_occurrence
            OR last_fired_occurrence IS NOT @last_fired_occurrence)
      `)
      staged.transaction(() => {
        for (const item of local) {
          const stmt = item.mode === 'interval' ? interval : scheduled
          stmt.run(item)
        }
      })()
    } finally {
      staged.close()
    }
  }

  /**
   * Atomically replace working.sqlite with a verified SQLite file produced by sync integration or restore.
   * - Pins & verifies full integrity BEFORE creating any rollback backup or touching the live database.
   * - Saves a mandatory rolling backup into `.local/backups/` (aborting if backup creation fails).
   * - Replaces working.sqlite via same-volume rename WITHOUT unlinking the live DB first.
   * - Incrementally refreshes FTS5 only for changed notes (or full rebuild for > 200 changes / restore).
   * - Prunes expired rolling backups ONLY AFTER replacement succeeds.
   * Callers MUST hold the WriteGate exclusive lock.
   */
  public swapWorkingDatabaseFromFile(
    sourcePath: string,
    backupTag: string | null = 'pre-sync',
    options?: {
      skipVerify?: boolean
      preserveLocalDelivery?: boolean
      rebuildFts?: boolean
      deferPrune?: boolean
      verifyErrorPrefix?: string
    }
  ): {
    changedNoteIds: string[]
    rollbackPath: string | null
    foldersChanged: boolean
    noteOrderChanged: boolean
    tagsChanged: boolean
    remindersChanged: boolean
    hasAnyChange: boolean
  } {
    if (this.closed) {
      throw new Error('VaultDatabase is closed')
    }
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`替换数据库失败：源文件不存在 (${sourcePath})`)
    }

    // 1. Pin & stage replacement next to working.sqlite FIRST so external cleanup/rotation can never delete it
    fs.mkdirSync(this.paths.localDir, { recursive: true })
    const stagedPath = `${this.paths.workingDb}.swap-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.tmp`
    try {
      fs.copyFileSync(sourcePath, stagedPath)

      if (!options?.skipVerify) {
        const check = verifySqliteFile(stagedPath, true, true)
        if (!check.ok) {
          // Preserve typed SchemaVersionIncompatibleError if the failure was a higher schema version
          let probe: Database.Database | null = null
          try {
            probe = new Database(stagedPath, { readonly: true, fileMustExist: true })
            probe.pragma('trusted_schema = OFF')
            assertSchemaVersionCompatible(probe, '替换数据库')
          } catch (schemaErr) {
            if (schemaErr instanceof Error && schemaErr.name === 'SchemaVersionIncompatibleError') {
              throw schemaErr
            }
          } finally {
            try {
              probe?.close()
            } catch {
              // ignore
            }
          }
          const prefix =
            options?.verifyErrorPrefix ?? '同步结果完整性校验未通过，已保留本地数据库不变'
          throw new Error(`${prefix}: ${check.detail}`)
        }
      } else {
        // Always guard schema version compatibility even when caller already ran structural integrity_check
        const probe = new Database(stagedPath, { readonly: true, fileMustExist: true })
        try {
          probe.pragma('trusted_schema = OFF')
          assertSchemaVersionCompatible(probe, '替换数据库')
        } finally {
          probe.close()
        }
      }

      if (options?.preserveLocalDelivery) this.preserveReminderDelivery(stagedPath)
      const beforeSnap = this.getEntityChangeSnapshot()

      // 2. Save a mandatory verified rollback backup BEFORE touching working.sqlite (defer pruning!)
      let rollbackPath: string | null = null
      if (backupTag !== null) {
        try {
          const info = this.createLocalBackup(backupTag, { prune: false })
          rollbackPath = info.fullPath
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err)
          throw new Error(`创建保护性回退备份失败，已中止替换以保护当前数据: ${detail}`)
        }
      }

      // 3. Flush WAL and close current working DB, then atomically replace WITHOUT unlinking working.sqlite first
      try {
        this.db.pragma('wal_checkpoint(TRUNCATE)')
      } catch {
        // best effort flush before closing
      }
      try {
        this.db.close()
      } catch {
        // ignore
      }

      let renamed = false
      try {
        for (const suffix of ['-wal', '-shm']) {
          const target = this.paths.workingDb + suffix
          if (fs.existsSync(target)) fs.unlinkSync(target)
        }
        renameSyncWithRetry(stagedPath, this.paths.workingDb)
        renamed = true
        this.reopenWorkingConnection()
      } catch (err) {
        this.removeLocalBackupTempFile(stagedPath)
        if (
          (renamed || !fs.existsSync(this.paths.workingDb)) &&
          rollbackPath &&
          fs.existsSync(rollbackPath)
        ) {
          const recoverTmp = `${this.paths.workingDb}.rollback-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.tmp`
          try {
            fs.copyFileSync(rollbackPath, recoverTmp)
            for (const suffix of ['-wal', '-shm']) {
              const target = this.paths.workingDb + suffix
              if (fs.existsSync(target)) fs.unlinkSync(target)
            }
            renameSyncWithRetry(recoverTmp, this.paths.workingDb)
          } finally {
            this.removeLocalBackupTempFile(recoverTmp)
          }
        }
        if (!this.closed) {
          this.reopenWorkingConnection()
        }
        throw err
      }

      const currentVer = this.getDataVersion()
      this.setMeta('last_snapshot_version', String(currentVer))

      const afterSnap = this.getEntityChangeSnapshot()
      const changedNoteIdSet = new Set<string>()
      for (const id of new Set([...beforeSnap.notes.keys(), ...afterSnap.notes.keys()])) {
        if (beforeSnap.notes.get(id) !== afterSnap.notes.get(id)) {
          changedNoteIdSet.add(id)
        }
      }

      const foldersChanged = this.mapsDiffer(beforeSnap.folders, afterSnap.folders)
      const noteOrderChanged = this.mapsDiffer(beforeSnap.noteOrders, afterSnap.noteOrders)
      const remindersChanged = this.mapsDiffer(beforeSnap.reminders, afterSnap.reminders)
      let tagsChanged = this.mapsDiffer(beforeSnap.tags, afterSnap.tags)

      // Track tags whose searchable name/deleted status changed so every linked note refreshes FTS tags_text
      const searchChangedTagIds = new Set<string>()
      for (const tagId of new Set([
        ...beforeSnap.tagSearchTokens.keys(),
        ...afterSnap.tagSearchTokens.keys()
      ])) {
        if (beforeSnap.tagSearchTokens.get(tagId) !== afterSnap.tagSearchTokens.get(tagId)) {
          searchChangedTagIds.add(tagId)
        }
      }
      for (const key of new Set([...beforeSnap.noteTags.keys(), ...afterSnap.noteTags.keys()])) {
        const b = beforeSnap.noteTags.get(key)
        const a = afterSnap.noteTags.get(key)
        if (b?.fp !== a?.fp) {
          tagsChanged = true
          const noteId = a?.noteId ?? b?.noteId
          if (noteId) changedNoteIdSet.add(noteId)
        } else if (a && searchChangedTagIds.has(a.tagId)) {
          changedNoteIdSet.add(a.noteId)
        }
      }

      const changedNoteIds = Array.from(changedNoteIdSet)
      const hasAnyChange =
        changedNoteIds.length > 0 || foldersChanged || noteOrderChanged || tagsChanged || remindersChanged

      const runFullFtsRebuildSafe = (): void => {
        try {
          this.rebuildFtsIndex()
        } catch (err) {
          console.warn('[MarkVault] Post-swap FTS rebuild failed; enqueueing notes for retry:', err)
          const now = Date.now()
          const ids = (this.prep(`SELECT id FROM notes`).all() as Array<{ id: string }>).map(
            (r) => r.id
          )
          this.db.transaction(() => {
            this.enqueuePendingFtsInTx(ids, now)
          })()
          this.schedulePendingFtsRetry()
        }
      }

      if (options?.rebuildFts) {
        runFullFtsRebuildSafe()
      } else {
        if (changedNoteIds.length > 200 || beforeSnap.notes.size === 0) {
          runFullFtsRebuildSafe()
        } else if (changedNoteIds.length > 0) {
          const now = Date.now()
          this.db.transaction(() => {
            this.enqueuePendingFtsInTx(changedNoteIds, now)
          })()
          this.syncPendingFtsAfterCommit(
            changedNoteIds.map((noteId) => ({ noteId, updatedAt: now }))
          )
        }
        this.flushPendingFtsUpdates()
      }

      // 4. Prune stale rolling backups ONLY AFTER replacement has completely succeeded
      if (rollbackPath && !options?.deferPrune) {
        this.pruneLocalBackups()
      }

      return {
        changedNoteIds,
        rollbackPath,
        foldersChanged,
        noteOrderChanged,
        tagsChanged,
        remindersChanged,
        hasAnyChange
      }
    } finally {
      this.removeLocalBackupTempFile(stagedPath)
    }
  }

  private reopenWorkingConnection(): void {
    if (this.closed) {
      throw new Error('VaultDatabase is closed')
    }
    this.stmtCache.clear()
    this.oversizedFtsIdsCache = null
    this.db = new Database(this.paths.workingDb)
    try {
      this.db.pragma('trusted_schema = OFF')
      assertSchemaVersionCompatible(this.db, '工作数据库')
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('synchronous = NORMAL')
      this.db.pragma('foreign_keys = OFF')
      this.db.pragma('busy_timeout = 5000')
      this.db.pragma('cache_size = -8000')
      this.db.pragma('mmap_size = 0')
      this.db.pragma('temp_store = FILE')
      this.db.pragma('wal_autocheckpoint = 1000')
      this.db.exec(MAIN_DB_SCHEMA_SQL)
      this.ensureSchemaMigrations()
    } catch (err) {
      try {
        this.db.close()
      } catch {
        // ignore
      }
      throw err
    }
  }

  private ensureSchemaMigrations(): void {
    runSchemaMigrations(this.db, '工作数据库')
  }

  /**
   * Atomically reload the working database from data/notes.sqlite after a Git pull or merge.
   */
  public reloadFromSnapshot(): void {
    if (this.closed) {
      throw new Error('VaultDatabase is closed')
    }
    if (!fs.existsSync(this.paths.snapshotDb)) {
      throw new Error('Snapshot database data/notes.sqlite not found')
    }
    this.swapWorkingDatabaseFromFile(this.paths.snapshotDb, null, {
      rebuildFts: true
    })
  }

  // ==================== Meta & Version Tracking ====================

  public getMeta(key: string): string | null {
    const row = this.prep(`SELECT value FROM app_meta WHERE key = ?`).get(key) as
      | { value: string }
      | undefined
    return row ? row.value : null
  }

  public setMeta(key: string, value: string): void {
    const now = Date.now()
    this.prep(
      `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(key, value, now)
  }

  public getDataVersion(): number {
    return parseInt(this.getMeta('data_version') || '1', 10)
  }

  public bumpDataVersion(): number {
    const next = this.getDataVersion() + 1
    this.setMeta('data_version', String(next))
    this.oversizedFtsIdsCache = null
    return next
  }

  private clipFtsBody(contentMd: string): string {
    return contentMd.length <= VaultDatabase.MAX_FTS_INDEX_CHARS
      ? contentMd
      : contentMd.slice(0, VaultDatabase.MAX_FTS_INDEX_CHARS)
  }

  private getOversizedFtsNoteIds(): string[] {
    const ver = this.getDataVersion()
    if (this.oversizedFtsIdsCache && this.oversizedFtsIdsCache.version === ver) {
      return this.oversizedFtsIdsCache.ids
    }
    const rows = this.prep(
      `SELECT id FROM notes WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard' AND LENGTH(content_md) > ?`
    ).all(VaultDatabase.MAX_FTS_INDEX_CHARS) as Array<{ id: string }>
    const ids = rows.map((r) => r.id)
    this.oversizedFtsIdsCache = { version: ver, ids }
    return ids
  }

  private queryOversizedMatchingIds(
    tokens: string[],
    scope?: { conditions: string[]; params: unknown[] },
    limit?: number
  ): string[] {
    const oversizedIds = this.getOversizedFtsNoteIds()
    if (oversizedIds.length === 0) return []
    const tokenWhere = this.buildTokenMatchWhere(tokens, true)
    const whereParts: string[] = [
      ...(scope ? scope.conditions : ['n.is_deleted = 0']),
      `n.id IN (SELECT value FROM json_each(?))`,
      ...tokenWhere.conditions
    ]
    const params: unknown[] = [
      ...(scope ? scope.params : []),
      JSON.stringify(oversizedIds),
      ...tokenWhere.params
    ]
    const limitSql = limit !== undefined ? ' LIMIT ?' : ''
    if (limit !== undefined) params.push(limit)
    const rows = this.db
      .prepare(
        `SELECT n.id FROM notes n WHERE ${whereParts.join(' AND ')} ORDER BY n.updated_at DESC${limitSql}`
      )
      .all(...params) as Array<{ id: string }>
    return rows.map((r) => r.id)
  }

  public hasUnsnapshottedChanges(): boolean {
    if (!fs.existsSync(this.paths.snapshotDb)) return true
    const dataVer = this.getDataVersion()
    const snapVer = parseInt(this.getMeta('last_snapshot_version') || '0', 10)
    return dataVer > snapVer
  }

  /**
   * Generate a transactionally consistent, compacted, single-file SQLite snapshot at data/notes.sqlite
   * using SQLite's native VACUUM INTO. Safe to run while UI is active and ideal for Git commits.
   */
  public createSnapshot(force = false): { created: boolean; path: string; sizeBytes: number } {
    const dataVer = this.getDataVersion()
    const snapVer = parseInt(this.getMeta('last_snapshot_version') || '0', 10)
    if (!force && fs.existsSync(this.paths.snapshotDb) && dataVer <= snapVer) {
      return {
        created: false,
        path: this.paths.snapshotDb,
        sizeBytes: fs.statSync(this.paths.snapshotDb).size
      }
    }

    fs.mkdirSync(this.paths.dataDir, { recursive: true })
    const tmpPath = path.join(this.paths.dataDir, `notes.sqlite.${Date.now()}.tmp`)
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath)
    }

    // Update last_snapshot_version before VACUUM INTO so snapshot records its own version
    this.setMeta('last_snapshot_version', String(dataVer))

    // SQLite VACUUM INTO requires single-quoted path with escaped single quotes
    const escapedTmp = tmpPath.replace(/'/g, "''")
    try {
      this.db.exec(`VACUUM INTO '${escapedTmp}'`)
      // CRITICAL SAFETY GUARD: verify full SQLite integrity BEFORE replacing data/notes.sqlite!
      const integrity = verifySqliteFile(tmpPath, true, true)
      if (!integrity.ok) {
        throw new Error(`快照完整性校验未通过，已中止覆盖以保护原数据: ${integrity.detail}`)
      }
      // Replace in place so a failed rename leaves the previous snapshot intact.
      renameSyncWithRetry(tmpPath, this.paths.snapshotDb)
    } catch (err) {
      try {
        if (!this.closed) {
          this.setMeta('last_snapshot_version', String(snapVer))
        }
      } catch {
        // ignore rollback failure
      }
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath)
        } catch {
          // ignore
        }
      }
      throw err
    }

    const sizeBytes = fs.statSync(this.paths.snapshotDb).size
    return { created: true, path: this.paths.snapshotDb, sizeBytes }
  }

  /**
   * Optional feature: mirror all non-deleted notes into Vault/exports/ as plain Markdown files
   * with YAML frontmatter so users can also browse notes directly on Gitee/GitHub web UI.
   */
  public exportMirrorMarkdown(): number {
    if (fs.existsSync(this.paths.exportsDir)) {
      fs.rmSync(this.paths.exportsDir, { recursive: true, force: true })
    }
    fs.mkdirSync(this.paths.exportsDir, { recursive: true })

    const folders = this.listFolders()
    const folderMap = new Map<string, Folder>()
    for (const f of folders) folderMap.set(f.id, f)

    const getFolderSegments = (folderId: string | null): string[] => {
      const segs: string[] = []
      const visited = new Set<string>()
      let curr = folderId
      while (curr && !visited.has(curr)) {
        visited.add(curr)
        const f = folderMap.get(curr)
        if (!f) break
        segs.unshift(sanitizeFileName(f.name, 'folder'))
        curr = f.parentId
      }
      return segs
    }

    const rows = this.db
      .prepare(`SELECT * FROM notes WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard' ORDER BY created_at ASC`)
      .all() as NoteRow[]
    const tagsByNote = this.getTagsMapForNotes(rows.map((row) => row.id))

    const createdDirs = new Set([this.paths.exportsDir])
    const usedPaths = new Set<string>()
    let count = 0

    for (const row of rows) {
      const segs = getFolderSegments(row.folder_id)
      const targetDir = path.join(this.paths.exportsDir, ...segs)
      if (!createdDirs.has(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true })
        createdDirs.add(targetDir)
      }

      const baseName = sanitizeFileName(row.title || '无标题笔记', 'note')
      let fileName = `${baseName}.md`
      let fullPath = path.join(targetDir, fileName)
      let suffix = 2
      while (usedPaths.has(fullPath.toLowerCase())) {
        fileName = `${baseName}-${suffix++}.md`
        fullPath = path.join(targetDir, fileName)
      }
      usedPaths.add(fullPath.toLowerCase())

      const tags = tagsByNote.get(row.id) ?? []
      const depth = segs.length + 1 // exports/ + folder segments
      const relPrefix = '../'.repeat(depth)
      const rewrittenContent = rewriteMarkdownImages(row.content_md, (img) => {
        const assetRel = normalizeVaultAssetRef(img.src)
        return assetRel ? `${relPrefix}${assetRel}` : null
      })

      const escapeYaml = (str: string) => str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')
      const frontmatter = [
        '---',
        `id: "${row.id}"`,
        `title: "${escapeYaml(row.title || '')}"`,
        `tags: [${tags.map((t) => `"${escapeYaml(t.name)}"`).join(', ')}]`,
        `pinned: ${row.is_pinned ? 'true' : 'false'}`,
        `favorite: ${row.is_favorite ? 'true' : 'false'}`,
        `created_at: "${new Date(row.created_at).toISOString()}"`,
        `updated_at: "${new Date(row.updated_at).toISOString()}"`,
        '---',
        ''
      ].join('\n')

      fs.writeFileSync(fullPath, `${frontmatter}\n${rewrittenContent}`, 'utf8')
      count++
    }
    return count
  }

  // ==================== Folders ====================

  public listFolders(): Folder[] {
    const rows = this.prep(
      `SELECT f.*,
              (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.is_deleted = 0) AS note_count
       FROM folders f
       WHERE f.is_deleted = 0
       ORDER BY f.sort_order ASC, f.created_at ASC`
    ).all() as FolderRow[]

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      parentId: r.parent_id,
      sortOrder: r.sort_order,
      isDeleted: Boolean(r.is_deleted),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      updatedBy: r.updated_by,
      noteCount: r.note_count ?? 0
    }))
  }

  public createFolder(name: string, parentId: string | null = null): Folder {
    const trimmed = name.trim() || '新建文件夹'
    const id = ulid()
    const now = Date.now()
    const sortOrder = this.db.transaction(() => {
      const maxOrder = this.db
        .prepare(
          `SELECT COALESCE(MAX(sort_order), 0) AS m FROM folders WHERE parent_id IS ? AND is_deleted = 0`
        )
        .get(parentId) as { m: number }

      const nextOrder = maxOrder.m + 1
      this.db
        .prepare(
          `INSERT INTO folders (id, name, parent_id, sort_order, is_deleted, created_at, updated_at, updated_by)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(id, trimmed, parentId, nextOrder, now, now, this.deviceName)

      this.bumpDataVersion()
      return nextOrder
    })()

    return {
      id,
      name: trimmed,
      parentId,
      sortOrder,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
      updatedBy: this.deviceName,
      noteCount: 0
    }
  }

  public findOrCreateFolderPath(
    segments: string[],
    rootParentId: string | null = null,
    onCreated?: () => void
  ): string | null {
    let parentId = rootParentId
    for (const rawSeg of segments) {
      const name = rawSeg.trim()
      if (!name) continue
      const existing = this.db
        .prepare(
          `SELECT id FROM folders WHERE name = ? AND parent_id IS ? AND is_deleted = 0 LIMIT 1`
        )
        .get(name, parentId) as { id: string } | undefined
      if (existing) {
        parentId = existing.id
      } else {
        const created = this.createFolder(name, parentId)
        parentId = created.id
        onCreated?.()
      }
    }
    return parentId
  }

  public renameFolder(id: string, name: string): Folder {
    const trimmed = name.trim() || '未命名文件夹'
    const now = Date.now()
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE folders SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?`)
        .run(trimmed, now, this.deviceName, id)
      this.bumpDataVersion()
    })()
    const row = this.db.prepare(`SELECT * FROM folders WHERE id = ?`).get(id) as FolderRow | undefined
    if (!row) throw new Error('文件夹不存在')
    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      sortOrder: row.sort_order,
      isDeleted: Boolean(row.is_deleted),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by
    }
  }

  public moveFolder(id: string, parentId: string | null): Folder {
    const existing = this.db
      .prepare(`SELECT * FROM folders WHERE id = ? AND is_deleted = 0`)
      .get(id) as FolderRow | undefined
    if (!existing) throw new Error('文件夹不存在')

    if (parentId !== null) {
      const targetParent = this.db
        .prepare(`SELECT id FROM folders WHERE id = ? AND is_deleted = 0`)
        .get(parentId) as { id: string } | undefined
      if (!targetParent) throw new Error('目标文件夹不存在')
      if (parentId === id || this.getFolderDescendantIds(id).includes(parentId)) {
        throw new Error('不能将文件夹移动到自身或其子文件夹下')
      }
    }

    if (existing.parent_id !== parentId) {
      const now = Date.now()
      this.db.transaction(() => {
        this.db
          .prepare(`UPDATE folders SET parent_id = ?, updated_at = ?, updated_by = ? WHERE id = ?`)
          .run(parentId, now, this.deviceName, id)
        this.bumpDataVersion()
      })()
    }

    const row = this.db.prepare(`SELECT * FROM folders WHERE id = ?`).get(id) as FolderRow | undefined
    if (!row) throw new Error('文件夹不存在')
    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      sortOrder: row.sort_order,
      isDeleted: Boolean(row.is_deleted),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by
    }
  }

  public reorderFolders(orderedIds: string[]): number {
    const uniqueIds: string[] = []
    const seen = new Set<string>()
    for (const raw of orderedIds) {
      if (typeof raw !== 'string') continue
      const id = raw.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      uniqueIds.push(id)
    }
    if (uniqueIds.length === 0) return 0

    // updated_at/updated_by resolve business edits (rename/move/delete);
    // reordering must never advance those clocks.
    const updateStmt = this.db.prepare(
      `UPDATE folders SET sort_order = ?
       WHERE id = ? AND is_deleted = 0 AND sort_order IS NOT ?`
    )
    return this.db.transaction(() => {
      let changed = 0
      for (let i = 0; i < uniqueIds.length; i++) {
        const nextOrder = (i + 1) * 10
        changed += updateStmt.run(nextOrder, uniqueIds[i], nextOrder).changes
      }
      if (changed > 0) this.bumpDataVersion()
      return changed
    })()
  }

  public folderHasLockedNotes(id: string): boolean {
    return this.prep(
      `WITH RECURSIVE descendant_folders(id) AS (
         VALUES (?)
         UNION
         SELECT f.id FROM folders f
         JOIN descendant_folders parent ON f.parent_id = parent.id
         WHERE f.is_deleted = 0
       )
       SELECT 1 FROM descendant_folders folder
       JOIN notes n ON n.folder_id = folder.id
       WHERE n.is_deleted = 0 AND n.is_locked = 1
       LIMIT 1`
    ).get(id) !== undefined
  }

  public deleteFolder(id: string): void {
    const now = Date.now()
    // Collect folder and all descendant folders
    const allFolders = this.db
      .prepare(`SELECT id, parent_id FROM folders WHERE is_deleted = 0`)
      .all() as Array<{ id: string; parent_id: string | null }>

    const toDelete = new Set<string>([id])
    let added = true
    while (added) {
      added = false
      for (const f of allFolders) {
        if (f.parent_id && toDelete.has(f.parent_id) && !toDelete.has(f.id)) {
          toDelete.add(f.id)
          added = true
        }
      }
    }

    const affectedNotes = this.db.transaction(() => {
      const delFolder = this.db.prepare(
        `UPDATE folders SET is_deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?`
      )
      const moveNotesToTrash = this.db.prepare(
        `UPDATE notes SET is_deleted = 1, deleted_at = ?, updated_at = ?, updated_by = ?
         WHERE folder_id = ? AND is_deleted = 0`
      )
      const affected: string[] = []
      for (const fid of toDelete) {
        const rows = this.db
          .prepare(`SELECT id FROM notes WHERE folder_id = ? AND is_deleted = 0`)
          .all(fid) as Array<{ id: string }>
        for (const r of rows) affected.push(r.id)
        moveNotesToTrash.run(now, now, this.deviceName, fid)
        delFolder.run(now, this.deviceName, fid)
      }
      if (affected.length > 0) {
        this.enqueuePendingFtsInTx(affected, now)
      }
      this.bumpDataVersion()
      return affected
    })()

    if (affectedNotes.length > 0) {
      this.syncPendingFtsAfterCommit(affectedNotes.map((noteId) => ({ noteId, updatedAt: now })))
    }
  }

  // ==================== Notes ====================

  private getTagsForNote(noteId: string): Tag[] {
    const rows = this.prep(
      `SELECT t.* FROM tags t
       INNER JOIN note_tags nt ON nt.tag_id = t.id
       WHERE nt.note_id = ? AND nt.is_deleted = 0 AND t.is_deleted = 0
       ORDER BY t.name ASC`
    ).all(noteId) as TagRow[]
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      isDeleted: Boolean(t.is_deleted),
      updatedAt: t.updated_at
    }))
  }

  private getTagsMapForNotes(noteIds: string[]): Map<string, Tag[]> {
    const map = new Map<string, Tag[]>()
    if (noteIds.length === 0) return map
    const CHUNK = 500
    for (let offset = 0; offset < noteIds.length; offset += CHUNK) {
      const batch = noteIds.length > CHUNK ? noteIds.slice(offset, offset + CHUNK) : noteIds
      const placeholders = batch.map(() => '?').join(',')
      const rows = this.db
        .prepare(
          `SELECT nt.note_id, t.* FROM tags t
           INNER JOIN note_tags nt ON nt.tag_id = t.id
           WHERE nt.note_id IN (${placeholders}) AND nt.is_deleted = 0 AND t.is_deleted = 0
           ORDER BY t.name ASC`
        )
        .all(...batch) as Array<TagRow & { note_id: string }>

      for (const r of rows) {
        let list = map.get(r.note_id)
        if (!list) {
          list = []
          map.set(r.note_id, list)
        }
        list.push({
          id: r.id,
          name: r.name,
          color: r.color,
          isDeleted: Boolean(r.is_deleted),
          updatedAt: r.updated_at
        })
      }
    }
    return map
  }

  private mapNoteSummary(row: NoteSummaryRow, tags: Tag[]): NoteSummary {
    const isLocked = Boolean(row.is_locked)
    const noteKind: NoteKind = row.note_kind === 'secret' ? 'secret' : 'standard'
    const safeSummary = isLocked
      ? ''
      : noteKind === 'secret'
        ? (row.summary.startsWith('密码文档') || row.summary.startsWith('专用密码文档')
            ? row.summary
            : '专用密码文档 · 不会被 AI 识别')
        : row.summary.replace(/<! markvault:table \{[^}]*(?:\} *|$)/g, '').trim()
    return {
      id: row.id,
      folderId: row.folder_id,
      title: row.title,
      summary: safeSummary,
      wordCount: row.word_count,
      isPinned: Boolean(row.is_pinned),
      isFavorite: Boolean(row.is_favorite),
      isLocked,
      noteKind,
      sortOrder:
        typeof row.sort_order === 'number' && Number.isFinite(row.sort_order)
          ? row.sort_order
          : null,
      isConflictCopy: Boolean(row.is_conflict_copy),
      conflictSourceId: row.conflict_source_id,
      isDeleted: Boolean(row.is_deleted),
      deletedAt: row.deleted_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
      tags
    }
  }

  private mapNote(row: NoteRow, tags: Tag[]): Note {
    return {
      ...this.mapNoteSummary(row, tags),
      contentMd: row.content_md,
      contentHash: row.content_hash,
      revision: row.revision
    }
  }

  private buildNoteScopeWhere(filter: NoteQueryFilter = {}): {
    conditions: string[]
    params: unknown[]
    emptyResult?: boolean
  } {
    const conditions: string[] = []
    const params: unknown[] = []

    if (filter.trashOnly) {
      conditions.push(`n.is_deleted = 1 AND n.deleted_at IS NOT NULL`)
    } else {
      conditions.push(`n.is_deleted = 0`)
    }

    if (filter.folderId) {
      // Include notes in this folder and all sub-folders
      const descendantIds = this.getFolderDescendantIds(filter.folderId)
      const ph = descendantIds.map(() => '?').join(',')
      conditions.push(`n.folder_id IN (${ph})`)
      params.push(...descendantIds)
    }

    if (filter.folderIds !== undefined) {
      const expanded = new Set<string>()
      for (const fid of filter.folderIds) {
        for (const desc of this.getFolderDescendantIds(fid)) {
          expanded.add(desc)
        }
      }
      if (expanded.size === 0) {
        return { conditions, params, emptyResult: true }
      }
      conditions.push(`n.folder_id IN (SELECT value FROM json_each(?))`)
      params.push(JSON.stringify(Array.from(expanded)))
    }

    if (filter.favoritesOnly) {
      conditions.push(`n.is_favorite = 1`)
    }

    if (filter.lockedOnly) {
      conditions.push(`n.is_locked = 1`)
    }

    if (filter.pinnedOnly) {
      conditions.push(`n.is_pinned = 1`)
    }

    if (filter.conflictsOnly) {
      conditions.push(`n.is_conflict_copy = 1`)
    }

    if (filter.tagId) {
      conditions.push(
        `EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = n.id AND nt.tag_id = ? AND nt.is_deleted = 0)`
      )
      params.push(filter.tagId)
    }

    if (filter.tagIds !== undefined) {
      if (filter.tagIds.length === 0) {
        return { conditions, params, emptyResult: true }
      }
      for (const tid of filter.tagIds) {
        conditions.push(
          `EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = n.id AND nt.tag_id = ? AND nt.is_deleted = 0)`
        )
        params.push(tid)
      }
    }

    if (filter.noteIds !== undefined) {
      if (filter.noteIds.length === 0) {
        return { conditions, params, emptyResult: true }
      }
      conditions.push(`n.id IN (SELECT value FROM json_each(?))`)
      params.push(JSON.stringify(filter.noteIds))
    }

    return { conditions, params }
  }

  private buildTokenMatchWhere(tokens: string[], includeTags = true): {
    conditions: string[]
    params: string[]
  } {
    const conditions: string[] = []
    const params: string[] = []
    for (const tok of tokens) {
      if (includeTags) {
        conditions.push(
          `(instr(lower(n.title), lower(?)) > 0 OR (n.is_locked = 0 AND COALESCE(n.note_kind, 'standard') = 'standard' AND instr(lower(n.content_md), lower(?)) > 0) OR EXISTS (
            SELECT 1 FROM note_tags nt
            INNER JOIN tags t ON t.id = nt.tag_id
            WHERE nt.note_id = n.id AND nt.is_deleted = 0 AND t.is_deleted = 0
              AND instr(lower(t.name), lower(?)) > 0
          ))`
        )
        params.push(tok, tok, tok)
      } else {
        conditions.push(
          `(instr(lower(n.title), lower(?)) > 0 OR (n.is_locked = 0 AND COALESCE(n.note_kind, 'standard') = 'standard' AND instr(lower(n.content_md), lower(?)) > 0))`
        )
        params.push(tok, tok)
      }
    }
    return { conditions, params }
  }

  public listNotes(filter: NoteQueryFilter = {}): NoteSummary[] {
    const scope = this.buildNoteScopeWhere(filter)
    if (scope.emptyResult) return []
    const conditions = [...scope.conditions]
    const params = [...scope.params]

    const query = filter.search?.trim()
    if (query) {
      const tokens = query.split(/\s+/).filter(Boolean).slice(0, 6)
      if (filter.trashOnly) {
        // Deleted notes are intentionally absent from the full-text search index.
        const tokenWhere = this.buildTokenMatchWhere(tokens, false)
        conditions.push(...tokenWhere.conditions)
        params.push(...tokenWhere.params)
      } else {
        const canUseFts = tokens.every((tok) => Array.from(tok).length >= 3)
        const ftsIds = canUseFts ? this.queryAllFtsNoteIds(tokens) : null
        if (ftsIds !== null) {
          if (ftsIds.length === 0) return []
          // Intersect full FTS hit set with scope filters BEFORE sorting & limiting so scoped
          // folders/tags/favorites never suffer premature global 100-row truncation.
          conditions.push(`n.id IN (SELECT value FROM json_each(?))`)
          params.push(JSON.stringify(ftsIds))
        } else {
          // 1-2 char short token or degraded FTS: apply scope + token matching in a single query
          const tokenWhere = this.buildTokenMatchWhere(tokens, true)
          conditions.push(...tokenWhere.conditions)
          params.push(...tokenWhere.params)
        }
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const sortDir = filter.sortDir === 'asc' ? 'ASC' : 'DESC'
    const pinnedOrder = filter.prioritizePinned === false ? '' : 'n.is_pinned DESC, '
    const orderByClause =
      filter.sortBy === 'manual'
        ? `${pinnedOrder}CASE WHEN n.sort_order IS NULL THEN 1 ELSE 0 END ASC, n.sort_order ASC, n.updated_at DESC`
        : `${pinnedOrder}${
            filter.sortBy === 'created_at'
              ? 'n.created_at'
              : filter.sortBy === 'title'
                ? 'n.title COLLATE NOCASE'
                : 'n.updated_at'
          } ${sortDir}`
    const limit = Number.isInteger(filter.limit) && filter.limit! > 0 ? filter.limit : undefined
    if (limit !== undefined) params.push(limit)

    const rows = this.db
      .prepare(
        `SELECT ${NOTE_SUMMARY_COLUMNS} FROM notes n
         ${whereClause}
         ORDER BY ${orderByClause}${limit === undefined ? '' : ' LIMIT ?'}`
      )
      .all(...params) as NoteSummaryRow[]

    const tagsMap = this.getTagsMapForNotes(rows.map((r) => r.id))
    return rows.map((r) => this.mapNoteSummary(r, tagsMap.get(r.id) || []))
  }

  private getFolderDescendantIds(folderId: string): string[] {
    const rows = this.prep(
      `WITH RECURSIVE descendant_folders(id) AS (
         VALUES (?)
         UNION
         SELECT f.id FROM folders f
         JOIN descendant_folders parent ON f.parent_id = parent.id
         WHERE f.is_deleted = 0
       )
       SELECT id FROM descendant_folders`
    ).all(folderId) as Array<{ id: string }>
    return rows.map((r) => r.id)
  }

  public getNote(id: string): Note | null {
    const row = this.prep(`SELECT * FROM notes WHERE id = ?`).get(id) as NoteRow | undefined
    if (!row || isPurgedNote(row)) return null
    return this.mapNote(row, this.getTagsForNote(id))
  }

  /** Keep AI index enumeration in listNotes() order without loading summaries, tags or bodies. */
  public listUnlockedNoteIds(): string[] {
    return this.prep(
      `SELECT id FROM notes WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard'
       ORDER BY is_pinned DESC, updated_at DESC`
    ).pluck().all() as string[]
  }

  public countUnlockedNotes(): number {
    const row = this.prep(
      `SELECT COUNT(*) AS cnt FROM notes WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard'`
    ).get() as { cnt: number }
    return row.cnt
  }

  /** Recheck access at read time in case a queued note was locked, marked secret, or deleted after enumeration. */
  public getUnlockedNoteContent(id: string): Pick<Note, 'id' | 'title' | 'contentMd'> | null {
    const row = this.prep(
      `SELECT id, title, content_md AS contentMd FROM notes
       WHERE id = ? AND is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard'`
    ).get(id) as Pick<Note, 'id' | 'title' | 'contentMd'> | undefined
    return row ?? null
  }

  /** Pure local scan for ordinary notes that appear to contain plaintext credentials (returns masked snippets only). */
  public scanSensitiveStandardNotes(): Array<{
    id: string
    title: string
    totalCount: number
    labels: string[]
    preview: string
  }> {
    const rows = this.prep(
      `SELECT id, title, content_md FROM notes
       WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard'
       ORDER BY updated_at DESC`
    ).all() as Array<{ id: string; title: string; content_md: string }>
    const findings: Array<{ id: string; title: string; totalCount: number; labels: string[]; preview: string }> = []
    for (const row of rows) {
      const hit = scanTextForSensitiveRisks(row.content_md)
      if (!hit) continue
      findings.push({
        id: row.id,
        title: row.title || '无标题笔记',
        totalCount: hit.totalCount,
        labels: hit.labels,
        preview: hit.preview
      })
    }
    return findings
  }

  /** Lightweight metadata-only lookup for plugin writeback tracking (zero content_md or tag join). */
  public getNoteTargetMeta(id: string): {
    id: string
    title: string
    revision: number
    isDeleted: boolean
    isLocked: boolean
  } | null {
    const row = this.prep(
      `SELECT id, title, revision, is_deleted, deleted_at, is_locked FROM notes WHERE id = ?`
    ).get(id) as
      | {
          id: string
          title: string
          revision: number
          is_deleted: number
          deleted_at: number | null
          is_locked: number
        }
      | undefined
    if (!row || (row.is_deleted === 1 && row.deleted_at === null)) return null
    return {
      id: row.id,
      title: row.title,
      revision: row.revision,
      isDeleted: row.is_deleted === 1,
      isLocked: row.is_locked === 1
    }
  }

  private findDuplicateImportedNote(
    title: string | undefined,
    contentMd: string | undefined,
    options?: {
      sourceFormat?: ImportSourceFormat
      hasCrossFormatCompanion?: boolean
      session?: ImportDedupSession
    }
  ): { id: string; incomingHasRicherImages: boolean; isSameSession: boolean } | null {
    const normalizedTitle = (title ?? '').normalize('NFC').trim() || '无标题笔记'
    const titleNfd = normalizedTitle.normalize('NFD')
    const rawContent = (contentMd ?? '').normalize('NFC')

    const candidates = this.prep(
      `SELECT id, title, content_md FROM notes
       WHERE is_deleted = 0
         AND (trim(title) = ? COLLATE NOCASE OR trim(title) = ? COLLATE NOCASE)`
    ).all(normalizedTitle, titleNfd) as Array<{ id: string; title: string; content_md: string }>

    let upgradeFallback: { id: string; incomingHasRicherImages: boolean; isSameSession: boolean } | null =
      null

    for (const row of candidates) {
      const sessionFormat = options?.session?.createdNotes.get(row.id)
      const isSameSession = sessionFormat !== undefined
      const isCrossFormatSessionPair = Boolean(
        sessionFormat && options?.sourceFormat && sessionFormat !== options.sourceFormat
      )
      const isLossyIncoming =
        options?.sourceFormat === 'word' ||
        options?.sourceFormat === 'html' ||
        options?.sourceFormat === 'rtf' ||
        options?.sourceFormat === 'pdf'
      const allowCrossFormatFuzzy =
        isCrossFormatSessionPair || Boolean(options?.hasCrossFormatCompanion) || isLossyIncoming
      const isCrossFormatPair = isCrossFormatSessionPair || Boolean(options?.hasCrossFormatCompanion)

      const match = areImportedNotesDuplicate(
        { title: row.title, contentMd: row.content_md },
        { title: normalizedTitle, contentMd: rawContent },
        { allowCrossFormatFuzzy, isCrossFormatPair }
      )
      if (!match.isDuplicate) continue

      // Prefer an already-complete duplicate over one needing an image upgrade
      if (!match.incomingHasRicherImages) {
        return { id: row.id, incomingHasRicherImages: false, isSameSession }
      }
      if (!upgradeFallback || (isSameSession && !upgradeFallback.isSameSession)) {
        upgradeFallback = { id: row.id, incomingHasRicherImages: true, isSameSession }
      }
    }
    return upgradeFallback
  }

  public hasDuplicateImportedNote(
    title: string | undefined,
    contentMd: string | undefined,
    options?: {
      sourceFormat?: ImportSourceFormat
      hasCrossFormatCompanion?: boolean
      session?: ImportDedupSession
    }
  ): boolean {
    return this.findDuplicateImportedNote(title, contentMd, options) !== null
  }

  public hasRegisteredAttachmentPath(relPath: string): boolean {
    const normalized = normalizeVaultAssetRef(relPath)
    if (!normalized) return false
    const row = this.prep(
      `SELECT 1 FROM attachments WHERE rel_path = ? AND is_deleted = 0 LIMIT 1`
    ).get(normalized)
    if (!row) return false
    try {
      const fullPath = resolveVaultAssetPath(this.paths.root, normalized)
      return Boolean(fs.lstatSync(fullPath, { throwIfNoEntry: false })?.isFile())
    } catch {
      return false
    }
  }

  public createImportedNote(
    input: Parameters<VaultDatabase['createNote']>[0] & {
      resolveFolderId?: () => string | null
      sourceFormat?: ImportSourceFormat
      hasCrossFormatCompanion?: boolean
      dedupSession?: ImportDedupSession
      onUpgradedNote?: (note: Note) => void
    }
  ): Note | null {
    const title = (input.title ?? '').normalize('NFC').trim() || '无标题笔记'
    const contentMd = (input.contentMd ?? '').normalize('NFC')
    const duplicate = this.findDuplicateImportedNote(title, contentMd, {
      sourceFormat: input.sourceFormat,
      hasCrossFormatCompanion: input.hasCrossFormatCompanion,
      session: input.dedupSession
    })
    if (duplicate) {
      if (duplicate.incomingHasRicherImages && duplicate.isSameSession) {
        const upgraded = this.updateNote(duplicate.id, { contentMd })
        if (input.sourceFormat) {
          input.dedupSession?.createdNotes.set(upgraded.id, input.sourceFormat)
        }
        input.onUpgradedNote?.(upgraded)
      }
      return null
    }
    const folderId = input.resolveFolderId ? input.resolveFolderId() : (input.folderId ?? null)
    const created = this.createNote({
      folderId,
      title,
      contentMd,
      isPinned: input.isPinned,
      isFavorite: input.isFavorite,
      isLocked: input.isLocked,
      noteKind: input.noteKind,
      createdAt: input.createdAt
    })
    if (input.sourceFormat) {
      input.dedupSession?.createdNotes.set(created.id, input.sourceFormat)
    }
    return created
  }

  public createNote(input: {
    folderId?: string | null
    title?: string
    contentMd?: string
    isPinned?: boolean
    isFavorite?: boolean
    isLocked?: boolean
    noteKind?: NoteKind
    createdAt?: number
  }): Note {
    const id = ulid()
    const now = Date.now()
    const createdAt = input.createdAt ?? now
    const title = (input.title ?? '无标题笔记').trim() || '无标题笔记'
    const noteKind: NoteKind = input.noteKind === 'secret' ? 'secret' : 'standard'
    const rawContentMd = input.contentMd ?? ''
    const contentMd =
      noteKind === 'secret'
        ? isSerializedSecretDocument(rawContentMd)
          ? rawContentMd
          : serializeSecretDocument(parseSecretDocument(rawContentMd))
        : rawContentMd
    const computed =
      noteKind === 'secret'
        ? { summary: summarizeSecretDocument(contentMd), wordCount: 0 }
        : extractSummaryAndWordCount(contentMd)
    const { summary, wordCount } = computed
    const contentHash = sha256String(`${title}\n${contentMd}`)

    const writeTx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO notes (
            id, folder_id, title, content_md, summary, content_hash, revision,
            word_count, is_pinned, is_favorite, is_locked, note_kind, is_conflict_copy, conflict_source_id,
            is_deleted, deleted_at, created_at, updated_at, updated_by
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 0, NULL, 0, NULL, ?, ?, ?)`
        )
        .run(
          id,
          input.folderId ?? null,
          title,
          contentMd,
          summary,
          contentHash,
          wordCount,
          input.isPinned ? 1 : 0,
          input.isFavorite ? 1 : 0,
          input.isLocked ? 1 : 0,
          noteKind,
          createdAt,
          now,
          this.deviceName
        )

      this.syncNoteAttachmentRefs(id, contentMd, now)
      this.enqueuePendingFtsInTx(id, now)
      this.bumpDataVersion()
    })
    writeTx()

    this.syncPendingFtsAfterCommit([{ noteId: id, updatedAt: now }])
    this.recordNoteVersion(id, title, contentMd, wordCount, '创建笔记', true)

    return this.getNote(id)!
  }

  private lastUpdatedWikiLinkNoteIds: string[] = []

  public updateNote(id: string, patch: NoteUpdatePatch): Note
  public updateNote(id: string, patch: NoteUpdatePatch, baseRevision: number): UpdateNoteResult
  public updateNote(
    id: string,
    patch: NoteUpdatePatch,
    baseRevision?: number
  ): Note | UpdateNoteResult {
    this.lastUpdatedWikiLinkNoteIds = []
    const existing = this.prep(`SELECT * FROM notes WHERE id = ?`).get(id) as
      | NoteRow
      | undefined
    if (!existing || isPurgedNote(existing)) {
      throw new Error(`Note not found: ${id}`)
    }

    const now = Date.now()
    const title = patch.title !== undefined ? patch.title : existing.title
    const existingKind: NoteKind = existing.note_kind === 'secret' ? 'secret' : 'standard'
    const noteKind: NoteKind =
      patch.noteKind === 'secret' || patch.noteKind === 'standard' ? patch.noteKind : existingKind
    const kindChanged = noteKind !== existingKind
    const rawContentMd = patch.contentMd !== undefined ? patch.contentMd : existing.content_md
    const contentMd =
      noteKind === 'secret' && !isSerializedSecretDocument(rawContentMd)
        ? serializeSecretDocument(parseSecretDocument(rawContentMd))
        : rawContentMd
    const folderId = patch.folderId !== undefined ? patch.folderId : existing.folder_id
    const isPinned = patch.isPinned !== undefined ? (patch.isPinned ? 1 : 0) : existing.is_pinned
    const isFavorite =
      patch.isFavorite !== undefined ? (patch.isFavorite ? 1 : 0) : existing.is_favorite
    const isLocked =
      patch.isLocked !== undefined ? (patch.isLocked ? 1 : 0) : existing.is_locked

    const textPatched = patch.title !== undefined || patch.contentMd !== undefined || kindChanged
    let summary = existing.summary
    let wordCount = existing.word_count
    let contentHash = existing.content_hash
    let contentChanged = false
    if (textPatched) {
      if (noteKind === 'secret') {
        summary = summarizeSecretDocument(contentMd)
        wordCount = 0
      } else if (patch.contentMd !== undefined || kindChanged) {
        const computed = extractSummaryAndWordCount(contentMd)
        summary = computed.summary
        wordCount = computed.wordCount
      }
      contentHash = sha256String(`${title}\n${contentMd}`)
      contentChanged = contentHash !== existing.content_hash
    }
    const lockChanged = isLocked !== existing.is_locked
    const metaChanged =
      folderId !== existing.folder_id ||
      isPinned !== existing.is_pinned ||
      isFavorite !== existing.is_favorite ||
      lockChanged ||
      kindChanged

    // Optimistic concurrency guard (B5):
    // When baseRevision is supplied and stale with differing content, NEVER overwrite the newer note;
    // preserve the incoming edit as a conflict copy linked to the original note.
    if (baseRevision !== undefined && baseRevision !== existing.revision && contentChanged) {
      const d = new Date(now)
      const pad = (n: number) => String(n).padStart(2, '0')
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
      const conflictId = ulid()
      const conflictTitle = `${title || existing.title || '无标题笔记'} [冲突副本 - ${this.deviceName} ${stamp}]`
      const conflictHash = sha256String(`${conflictTitle}\n${contentMd}`)

      const conflictTx = this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO notes (
              id, folder_id, title, content_md, summary, content_hash, revision,
              word_count, is_pinned, is_favorite, is_locked, note_kind, is_conflict_copy, conflict_source_id,
              is_deleted, deleted_at, created_at, updated_at, updated_by
            ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?, 1, ?, 0, NULL, ?, ?, ?)`
          )
          .run(
            conflictId,
            folderId,
            conflictTitle,
            contentMd,
            summary,
            conflictHash,
            wordCount,
            isFavorite,
            isLocked,
            noteKind,
            existing.id,
            now,
            now,
            this.deviceName
          )

        // Clone active tags to the conflict copy atomically inside the same main-DB transaction
        const existingTags = this.getTagsForNote(existing.id)
        const insTag = this.prep(
          `INSERT INTO note_tags (note_id, tag_id, is_deleted, updated_at) VALUES (?, ?, 0, ?)
           ON CONFLICT(note_id, tag_id) DO UPDATE SET is_deleted = 0, updated_at = excluded.updated_at`
        )
        for (const tag of existingTags) {
          insTag.run(conflictId, tag.id, now)
        }
        this.syncNoteAttachmentRefs(conflictId, contentMd, now)
        this.enqueuePendingFtsInTx(conflictId, now)
        this.bumpDataVersion()
      })
      conflictTx()

      this.syncPendingFtsAfterCommit([{ noteId: conflictId, updatedAt: now }])
      this.recordNoteVersion(conflictId, conflictTitle, contentMd, wordCount, '并发保存冲突副本', true)

      const latest = this.getNote(id)!
      const conflictCopy = this.getNote(conflictId)!
      return {
        status: 'conflict',
        note: latest,
        conflictCopyId: conflictId,
        conflictCopy
      }
    }

    if (!contentChanged && !metaChanged) {
      const current = this.getNote(id)!
      return baseRevision !== undefined ? { status: 'ok', note: current } : current
    }

    const nextRevision = contentChanged ? existing.revision + 1 : existing.revision
    let updatedWikiLinkNoteIds: string[] = []
    const shouldPropagateRename =
      !existing.is_deleted &&
      patch.title !== undefined &&
      existing.title.trim().toLowerCase() !== title.trim().toLowerCase()
    const ftsReadyForRename = shouldPropagateRename ? this.isFtsIndexReady() : false

    const writeTx = this.db.transaction(() => {
      this.prep(
        `UPDATE notes
         SET folder_id = ?, title = ?, content_md = ?, summary = ?, content_hash = ?,
             revision = ?, word_count = ?, is_pinned = ?, is_favorite = ?, is_locked = ?, note_kind = ?,
             updated_at = ?, updated_by = ?
         WHERE id = ?`
      ).run(
        folderId,
        title,
        contentMd,
        summary,
        contentHash,
        nextRevision,
        wordCount,
        isPinned,
        isFavorite,
        isLocked,
        noteKind,
        now,
        this.deviceName,
        id
      )

      if (contentChanged) {
        this.syncNoteAttachmentRefs(id, contentMd, now)
      }

      if (shouldPropagateRename) {
        updatedWikiLinkNoteIds = this.propagateWikiLinkRenameInTx(
          id,
          existing.title,
          title,
          now,
          ftsReadyForRename
        )
      }

      if (contentChanged || lockChanged || kindChanged) {
        this.enqueuePendingFtsInTx(id, now)
      }
      if (updatedWikiLinkNoteIds.length > 0) {
        this.enqueuePendingFtsInTx(updatedWikiLinkNoteIds, now)
      }

      this.bumpDataVersion()
    })
    writeTx()

    const tags = this.getTagsForNote(id)
    if (contentChanged) {
      this.recordNoteVersion(id, title, contentMd, wordCount, '自动快照', false)
    }
    const ftsEntries: Array<{
      noteId: string
      updatedAt: number
      preloaded?: {
        title: string
        contentMd: string
        isDeleted: boolean
        isLocked?: boolean
        tagsText: string
      }
    }> = []
    if (contentChanged || lockChanged || kindChanged) {
      ftsEntries.push({
        noteId: id,
        updatedAt: now,
        preloaded: {
          title,
          contentMd,
          isDeleted: Boolean(existing.is_deleted),
          isLocked: Boolean(isLocked) || noteKind === 'secret',
          tagsText: tags.map((t) => t.name).join(' ')
        }
      })
    }
    for (const linkedNoteId of updatedWikiLinkNoteIds) {
      ftsEntries.push({ noteId: linkedNoteId, updatedAt: now })
    }
    if (ftsEntries.length > 0) {
      // Debounce heavy FTS5 trigram rebuilds during rapid typing in large notes (>12KB);
      // searchNoteIds() and close() always flush pending rows synchronously so search is never stale.
      if (
        contentMd.length > 12_000 &&
        !lockChanged &&
        !kindChanged &&
        updatedWikiLinkNoteIds.length === 0
      ) {
        this.scheduleDebouncedFtsFlush(1200)
      } else {
        this.syncPendingFtsAfterCommit(ftsEntries)
      }
    }

    const updated: Note = {
      id: existing.id,
      folderId,
      title,
      summary: isLocked ? '' : summary,
      wordCount,
      isPinned: Boolean(isPinned),
      isFavorite: Boolean(isFavorite),
      isLocked: Boolean(isLocked),
      noteKind,
      sortOrder:
        typeof existing.sort_order === 'number' && Number.isFinite(existing.sort_order)
          ? existing.sort_order
          : null,
      isConflictCopy: Boolean(existing.is_conflict_copy),
      conflictSourceId: existing.conflict_source_id,
      isDeleted: Boolean(existing.is_deleted),
      deletedAt: existing.deleted_at,
      createdAt: existing.created_at,
      updatedAt: now,
      updatedBy: this.deviceName,
      tags,
      contentMd,
      contentHash,
      revision: nextRevision
    }
    this.lastUpdatedWikiLinkNoteIds = updatedWikiLinkNoteIds
    if (baseRevision !== undefined) {
      return updatedWikiLinkNoteIds.length > 0
        ? { status: 'ok', note: updated, updatedWikiLinkNoteIds }
        : { status: 'ok', note: updated }
    }
    return updated
  }

  public reorderNotes(orderedIds: string[]): number {
    const uniqueIds: string[] = []
    const seen = new Set<string>()
    for (const raw of orderedIds) {
      if (typeof raw !== 'string') continue
      const id = raw.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      uniqueIds.push(id)
    }
    if (uniqueIds.length === 0) return 0

    // Never touch updated_at, updated_by, revision, or FTS on pure ordering edits.
    const updateStmt = this.db.prepare(
      `UPDATE notes SET sort_order = ?
       WHERE id = ? AND is_deleted = 0 AND sort_order IS NOT ?`
    )
    return this.db.transaction(() => {
      let changed = 0
      for (let i = 0; i < uniqueIds.length; i++) {
        const nextOrder = (i + 1) * 10
        changed += updateStmt.run(nextOrder, uniqueIds[i], nextOrder).changes
      }
      if (changed > 0) this.bumpDataVersion()
      return changed
    })()
  }

  public softDeleteNote(id: string): void {
    const now = Date.now()
    const changed = this.db.transaction(() => {
      const result = this.db
        .prepare(
          `UPDATE notes SET is_deleted = 1, deleted_at = ?, updated_at = ?, updated_by = ?
           WHERE id = ? AND is_deleted = 0`
        )
        .run(now, now, this.deviceName, id)
      if (result.changes === 0) return false
      this.enqueuePendingFtsInTx(id, now)
      this.bumpDataVersion()
      return true
    })()
    if (!changed) return
    this.syncPendingFtsAfterCommit([{ noteId: id, updatedAt: now }])
  }

  public restoreNote(id: string): Note | null {
    const now = Date.now()
    const restored = this.db.transaction(() => {
      const row = this.db.prepare(`SELECT * FROM notes WHERE id = ?`).get(id) as NoteRow | undefined
      if (!row || isPurgedNote(row)) return 'missing' as const
      if (!row.is_deleted) return 'already_live' as const

      // If parent folder was deleted, restore note to root (folder_id = null)
      let folderId = row.folder_id
      if (folderId) {
        const f = this.db
          .prepare(`SELECT is_deleted FROM folders WHERE id = ?`)
          .get(folderId) as { is_deleted: number } | undefined
        if (!f || f.is_deleted) {
          folderId = null
        }
      }

      this.db
        .prepare(
          `UPDATE notes SET is_deleted = 0, deleted_at = NULL, folder_id = ?, updated_at = ?, updated_by = ? WHERE id = ?`
        )
        .run(folderId, now, this.deviceName, id)
      this.enqueuePendingFtsInTx(id, now)
      this.bumpDataVersion()
      return 'restored' as const
    })()

    if (restored === 'missing') return null
    if (restored === 'restored') {
      this.syncPendingFtsAfterCommit([{ noteId: id, updatedAt: now }])
    }
    return this.getNote(id)
  }

  public emptyTrash(options?: { skipLocked?: boolean }): number {
    const now = Date.now()
    const skipLocked = Boolean(options?.skipLocked)
    const clearedNotes = this.db.transaction(() => {
      const rows = this.db
        .prepare(
          `UPDATE notes
           SET content_md = '', summary = '', content_hash = '', word_count = 0,
               deleted_at = NULL, updated_at = ?, updated_by = ?
           WHERE is_deleted = 1 AND deleted_at IS NOT NULL${skipLocked ? ' AND is_locked = 0' : ''}
           RETURNING id`
        )
        .all(now, this.deviceName) as Array<{ id: string }>
      if (rows.length > 0) this.bumpDataVersion()
      return rows
    })()

    if (clearedNotes.length > 0) {
      try {
        this.historyDb.transaction(() => {
          const removeVersions = this.historyDb.prepare(`DELETE FROM note_versions WHERE note_id = ?`)
          for (const { id } of clearedNotes) removeVersions.run(id)
        })()
      } catch (err) {
        console.warn('[MarkVault] Failed to remove local versions of cleared notes:', err)
      }
    }

    return clearedNotes.length
  }

  public resolveConflictCopy(conflictNoteId: string, action: 'keep_as_normal' | 'delete'): void {
    if (action === 'delete') {
      this.softDeleteNote(conflictNoteId)
      return
    }
    const now = Date.now()
    const titleChanged = this.db.transaction(() => {
      const row = this.db.prepare(`SELECT * FROM notes WHERE id = ?`).get(conflictNoteId) as
        | NoteRow
        | undefined
      const cleanTitle = row ? stripConflictSuffix(row.title) : null
      if (row && cleanTitle && cleanTitle !== row.title) {
        this.db
          .prepare(
            `UPDATE notes
             SET is_conflict_copy = 0, conflict_source_id = NULL, title = ?, content_hash = ?, updated_at = ?, updated_by = ?
             WHERE id = ?`
          )
          .run(
            cleanTitle,
            sha256String(`${cleanTitle}\n${row.content_md}`),
            now,
            this.deviceName,
            conflictNoteId
          )
        this.enqueuePendingFtsInTx(conflictNoteId, now)
        this.bumpDataVersion()
        return true
      }
      this.db
        .prepare(
          `UPDATE notes
           SET is_conflict_copy = 0, conflict_source_id = NULL, updated_at = ?, updated_by = ?
           WHERE id = ?`
        )
        .run(now, this.deviceName, conflictNoteId)
      this.bumpDataVersion()
      return false
    })()
    if (titleChanged) {
      this.syncPendingFtsAfterCommit([{ noteId: conflictNoteId, updatedAt: now }])
    }
  }

  // ==================== Optimistic Concurrency & Conflict Center ====================

  /**
   * Revision-checked note update (optimistic concurrency).
   * Delegates to `updateNote(id, patch, baseRevision)` so there is one single source of truth.
   */
  public updateNoteChecked(
    id: string,
    patch: NoteUpdatePatch,
    baseRevision?: number
  ): UpdateNoteResult {
    if (typeof baseRevision === 'number') {
      return this.updateNote(id, patch, baseRevision)
    }
    const note = this.updateNote(id, patch)
    return this.lastUpdatedWikiLinkNoteIds.length > 0
      ? { status: 'ok', note, updatedWikiLinkNoteIds: [...this.lastUpdatedWikiLinkNoteIds] }
      : { status: 'ok', note }
  }

  public getConflictPair(copyId: string): ConflictPair | null {
    const copy = this.getNote(copyId)
    if (!copy) return null
    const row = this.db
      .prepare(`SELECT conflict_source_id FROM notes WHERE id = ?`)
      .get(copyId) as { conflict_source_id: string | null } | undefined
    const original = row?.conflict_source_id ? this.getNote(row.conflict_source_id) : null
    return { copy, original: original && !original.isDeleted ? original : original }
  }

  /**
   * Resolve a conflict copy against its original note. Every destructive path records a
   * note version first so the user can always roll back via the history time machine.
   */
  public resolveConflictPair(copyId: string, resolution: ConflictResolution): Note | null {
    const pair = this.getConflictPair(copyId)
    if (!pair) throw new Error(`Conflict copy not found: ${copyId}`)
    const { copy, original } = pair

    if (resolution === 'keep_both' || !original) {
      this.resolveConflictCopy(copyId, 'keep_as_normal')
      return this.getNote(copyId)
    }

    if (resolution === 'keep_original') {
      this.recordNoteVersion(copy.id, copy.title, copy.contentMd, copy.wordCount, '冲突处理前备份', true)
      this.softDeleteNote(copyId)
      return this.getNote(original.id)
    }

    // use_copy: protect original first, then write copy content into original
    this.recordNoteVersion(
      original.id,
      original.title,
      original.contentMd,
      original.wordCount,
      '冲突处理前备份',
      true
    )
    const updated = this.updateNote(original.id, {
      title: stripConflictSuffix(copy.title) || original.title,
      contentMd: copy.contentMd
    })
    this.softDeleteNote(copyId)
    return updated
  }

  public duplicateNote(id: string): Note {
    const src = this.getNote(id)
    if (!src) throw new Error(`Note not found: ${id}`)
    const copy = this.createNote({
      folderId: src.folderId,
      title: `${src.title} (副本)`,
      contentMd: src.contentMd,
      isFavorite: src.isFavorite,
      isLocked: src.isLocked,
      noteKind: src.noteKind
    })
    for (const tag of src.tags) {
      this.addTagToNote(copy.id, tag.id)
    }
    return this.getNote(copy.id)!
  }

  /**
   * Find all active notes that link to this note via [[Note Title]], [[Note Title|Alias]],
   * or [[Note Title#Section]] WikiLinks (strictly ignoring code blocks & inline code).
   */
  public getBacklinks(noteId: string): NoteSummary[] {
    const target = this.prep(`SELECT title FROM notes WHERE id = ?`).get(noteId) as
      | { title: string }
      | undefined
    const trimmedTitle = target?.title?.trim()
    if (!trimmedTitle) {
      return []
    }

    const wikiPrefix = `[[${trimmedTitle}`
    const escapedLike = wikiPrefix.replace(/[\\%_]/g, '\\$&')
    const pattern = `%${escapedLike}%`

    // Fast path: use FTS5 trigram index to narrow candidate IDs instead of full-scanning every content_md blob
    let candidateIds: string[] | null = null
    if (wikiPrefix.length >= 3 && this.isFtsIndexReady()) {
      try {
        const escaped = `"${wikiPrefix.replace(/"/g, '""')}"`
        const ftsRows = this.prepSearch(
          `SELECT note_id FROM notes_fts WHERE content_md MATCH ? LIMIT 200`
        ).all(escaped) as Array<{ note_id: string }>
        candidateIds = ftsRows.map((r) => r.note_id).filter((id) => id !== noteId)
        for (const bigId of this.getOversizedFtsNoteIds()) {
          if (bigId !== noteId && !candidateIds.includes(bigId)) {
            candidateIds.push(bigId)
          }
        }
      } catch {
        candidateIds = null
      }
    }

    let rawRows: Array<NoteSummaryRow & { content_md: string }>
    if (candidateIds !== null) {
      if (candidateIds.length === 0) return []
      const ph = candidateIds.map(() => '?').join(',')
      rawRows = this.db
        .prepare(
          `SELECT ${NOTE_SUMMARY_COLUMNS}, n.content_md FROM notes n
           WHERE n.is_deleted = 0 AND n.is_locked = 0 AND COALESCE(n.note_kind, 'standard') = 'standard'
             AND n.id IN (${ph}) AND n.content_md LIKE ? ESCAPE '\\'
           ORDER BY n.updated_at DESC LIMIT 100`
        )
        .all(...candidateIds, pattern) as Array<NoteSummaryRow & { content_md: string }>
    } else {
      rawRows = this.db
        .prepare(
          `SELECT ${NOTE_SUMMARY_COLUMNS}, n.content_md FROM notes n
           WHERE n.is_deleted = 0 AND n.is_locked = 0 AND COALESCE(n.note_kind, 'standard') = 'standard'
             AND n.id != ? AND n.content_md LIKE ? ESCAPE '\\'
           ORDER BY n.updated_at DESC LIMIT 100`
        )
        .all(noteId, pattern) as Array<NoteSummaryRow & { content_md: string }>
    }

    const rows = rawRows
      .filter((row) => markdownReferencesWikiTitle(row.content_md || '', trimmedTitle))
      .slice(0, 50)
    const tagsMap = this.getTagsMapForNotes(rows.map((r) => r.id))
    return rows.map((r) => this.mapNoteSummary(r, tagsMap.get(r.id) || []))
  }

  public findNoteByTitle(title: string): Note | null {
    const trimmed = title.trim()
    if (!trimmed) return null
    const row = this.prep(
      `SELECT * FROM notes WHERE is_deleted = 0 AND title = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1`
    ).get(trimmed) as NoteRow | undefined
    if (!row) return null
    return this.mapNote(row, this.getTagsForNote(row.id))
  }

  /**
   * Resolve a WikiLink target (`Note` or `Note#Section`).
   * Honors exact existing note titles containing `#` first; otherwise splits `#Section`
   * so callers never create bogus notes literally titled `Note#Section`.
   */
  public resolveWikiLinkNote(rawTarget: string): {
    note: Note | null
    resolvedTitle: string
    targetHeading: string | null
  } {
    const parsed = parseWikiLinkRaw(rawTarget)
    if (!parsed.rawTarget) {
      return { note: null, resolvedTitle: '', targetHeading: null }
    }
    const exact = this.findNoteByTitle(parsed.rawTarget)
    if (exact) {
      return { note: exact, resolvedTitle: exact.title, targetHeading: null }
    }
    if (parsed.heading && parsed.noteTitle) {
      const byNote = this.findNoteByTitle(parsed.noteTitle)
      return {
        note: byNote,
        resolvedTitle: byNote ? byNote.title : parsed.noteTitle,
        targetHeading: parsed.heading
      }
    }
    return { note: null, resolvedTitle: parsed.rawTarget, targetHeading: null }
  }

  /**
   * List headings for a note by exact title (used for `[[Note#` section autocomplete).
   * Respects privacy lock so locked note structure is never exposed while locked.
   */
  public getNoteHeadingsByTitle(
    title: string,
    options?: { sessionUnlocked?: boolean }
  ): NoteHeadingsResponse | null {
    const trimmed = title.trim()
    if (!trimmed) return null
    const row = this.prep(
      `SELECT id, title, content_md, is_locked FROM notes
       WHERE is_deleted = 0 AND title = ? COLLATE NOCASE
       ORDER BY updated_at DESC LIMIT 1`
    ).get(trimmed) as { id: string; title: string; content_md: string; is_locked: number } | undefined
    if (!row) return null
    const isLocked = Boolean(row.is_locked)
    if (isLocked && !options?.sessionUnlocked) {
      return { noteId: row.id, title: row.title, isLocked: true, headings: [] }
    }
    return {
      noteId: row.id,
      title: row.title,
      isLocked,
      headings: extractHeadingIndex(row.content_md || '')
    }
  }

  /**
   * Lightweight hover-preview lookup for WikiLink chips (supports both `[[Note]]` and `[[Note#Section]]`
   * while respecting note privacy lock and legacy titles containing `#`).
   */
  public previewNoteByTitle(
    title: string,
    options?: { sessionUnlocked?: boolean }
  ): WikiLinkPreview | null {
    const parsed = parseWikiLinkRaw(title)
    if (!parsed.rawTarget) return null

    // 1. Exact title match first (fast summary query, preserves legacy titles with `#`)
    const exactRow = this.prep(
      `SELECT ${NOTE_SUMMARY_COLUMNS} FROM notes n
       WHERE n.is_deleted = 0 AND n.title = ? COLLATE NOCASE
       ORDER BY n.updated_at DESC LIMIT 1`
    ).get(parsed.rawTarget) as NoteSummaryRow | undefined
    if (exactRow) {
      return this.mapNoteSummary(exactRow, this.getTagsForNote(exactRow.id))
    }

    // 2. Section link `Note#Heading`
    if (!parsed.heading || !parsed.noteTitle) return null
    const fullRow = this.prep(
      `SELECT ${NOTE_SUMMARY_COLUMNS}, n.content_md FROM notes n
       WHERE n.is_deleted = 0 AND n.title = ? COLLATE NOCASE
       ORDER BY n.updated_at DESC LIMIT 1`
    ).get(parsed.noteTitle) as (NoteSummaryRow & { content_md: string }) | undefined
    if (!fullRow) return null

    const summary = this.mapNoteSummary(fullRow, this.getTagsForNote(fullRow.id))
    if (summary.isLocked && !options?.sessionUnlocked) {
      return {
        ...summary,
        sectionQuery: parsed.heading
      }
    }

    const { heading, snippet } = extractSectionSnippet(fullRow.content_md || '', parsed.heading)
    return {
      ...summary,
      sectionQuery: parsed.heading,
      sectionHeading: heading?.text,
      sectionPath: heading?.path,
      sectionSnippet: snippet,
      sectionFound: Boolean(heading)
    }
  }

  /**
   * Automatically propagate `[[Old Title]]` -> `[[New Title]]` across active notes
   * when a note is renamed, skipping duplicate title owners, fenced code blocks, and inline code.
   * Must be called inside a write transaction; caller updates FTS5 for returned IDs.
   */
  private propagateWikiLinkRenameInTx(
    renamedNoteId: string,
    oldTitle: string,
    newTitle: string,
    now: number,
    ftsReady = false
  ): string[] {
    const cleanOld = oldTitle.trim()
    const cleanNew = newTitle.trim()
    if (
      !cleanOld ||
      !cleanNew ||
      cleanOld === '无标题笔记' ||
      cleanOld.toLowerCase() === cleanNew.toLowerCase()
    ) {
      return []
    }

    // If another active note still owns the exact old title, leave existing [[oldTitle]] links pointing to it
    const duplicateOwner = this.prep(
      `SELECT 1 FROM notes WHERE is_deleted = 0 AND id != ? AND title = ? COLLATE NOCASE LIMIT 1`
    ).get(renamedNoteId, cleanOld)
    if (duplicateOwner) return []

    const escapedOld = cleanOld.replace(/[\\%_]/g, '\\$&')
    const pattern = `%[[%${escapedOld}%]]%`

    // Narrow candidates via FTS5 trigram index when title has >= 3 chars (avoids full content_md scan!)
    let candidateIds: string[] | null = null
    if (ftsReady && Array.from(cleanOld).length >= 3) {
      try {
        const ftsToken = `"${cleanOld.replace(/"/g, '""')}"`
        const ftsRows = this.searchDb
          .prepare(`SELECT note_id FROM notes_fts WHERE content_md MATCH ? LIMIT 500`)
          .all(ftsToken) as Array<{ note_id: string }>
        if (ftsRows.length < 500) {
          candidateIds = ftsRows.map((r) => r.note_id).filter((id) => id !== renamedNoteId)
          for (const bigId of this.getOversizedFtsNoteIds()) {
            if (bigId !== renamedNoteId && !candidateIds.includes(bigId)) {
              candidateIds.push(bigId)
            }
          }
        }
      } catch {
        candidateIds = null
      }
    }

    let candidates: Array<{
      id: string
      title: string
      content_md: string
      revision: number
    }>
    if (candidateIds !== null) {
      if (candidateIds.length === 0) return []
      const ph = candidateIds.map(() => '?').join(',')
      candidates = this.db
        .prepare(
          `SELECT id, title, content_md, revision FROM notes
           WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard'
             AND id IN (${ph}) AND LOWER(content_md) LIKE LOWER(?) ESCAPE '\\'`
        )
        .all(...candidateIds, pattern) as Array<{
        id: string
        title: string
        content_md: string
        revision: number
      }>
    } else {
      candidates = this.db
        .prepare(
          `SELECT id, title, content_md, revision FROM notes
           WHERE is_deleted = 0 AND is_locked = 0 AND COALESCE(note_kind, 'standard') = 'standard'
             AND id != ? AND LOWER(content_md) LIKE LOWER(?) ESCAPE '\\'`
        )
        .all(renamedNoteId, pattern) as Array<{
        id: string
        title: string
        content_md: string
        revision: number
      }>
    }

    if (candidates.length === 0) return []

    const updateStmt = this.db.prepare(
      `UPDATE notes
       SET content_md = ?, summary = ?, content_hash = ?, word_count = ?,
           revision = ?, updated_at = ?, updated_by = ?
       WHERE id = ?`
    )

    const updatedIds: string[] = []
    for (const row of candidates) {
      const rewritten = rewriteWikiLinksInMarkdown(row.content_md, cleanOld, cleanNew)
      if (rewritten.replacements === 0) continue
      const { summary, wordCount } = extractSummaryAndWordCount(rewritten.content)
      const contentHash = sha256String(`${row.title}\n${rewritten.content}`)
      updateStmt.run(
        rewritten.content,
        summary,
        contentHash,
        wordCount,
        row.revision + 1,
        now,
        this.deviceName,
        row.id
      )
      updatedIds.push(row.id)
    }

    return updatedIds
  }

  // ==================== Tags ====================

  public listTags(): Tag[] {
    const rows = this.prep(
      `SELECT t.*,
              (SELECT COUNT(*)
               FROM note_tags nt
               INNER JOIN notes n ON n.id = nt.note_id
               WHERE nt.tag_id = t.id AND nt.is_deleted = 0 AND n.is_deleted = 0) AS note_count
       FROM tags t
       WHERE t.is_deleted = 0
       ORDER BY note_count DESC, t.name ASC`
    ).all() as TagRow[]
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      isDeleted: Boolean(t.is_deleted),
      updatedAt: t.updated_at,
      noteCount: t.note_count ?? 0
    }))
  }

  public createOrGetTag(name: string, color = '#3b82f6'): Tag {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Tag name cannot be empty')
    const existing = this.db
      .prepare(`SELECT * FROM tags WHERE LOWER(name) = LOWER(?) LIMIT 1`)
      .get(trimmed) as TagRow | undefined

    const now = Date.now()
    if (existing) {
      if (existing.is_deleted) {
        this.db.transaction(() => {
          this.db
            .prepare(`UPDATE tags SET is_deleted = 0, name = ?, updated_at = ? WHERE id = ?`)
            .run(trimmed, now, existing.id)
          this.bumpDataVersion()
        })()
      }
      return {
        id: existing.id,
        name: trimmed,
        color: existing.color,
        isDeleted: false,
        updatedAt: now
      }
    }

    const id = ulid()
    this.db.transaction(() => {
      this.db
        .prepare(`INSERT INTO tags (id, name, color, is_deleted, updated_at) VALUES (?, ?, ?, 0, ?)`)
        .run(id, trimmed, color, now)
      this.bumpDataVersion()
    })()
    return { id, name: trimmed, color, isDeleted: false, updatedAt: now }
  }

  public addTagToNote(noteId: string, tagId: string): void {
    const now = Date.now()
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO note_tags (note_id, tag_id, is_deleted, updated_at) VALUES (?, ?, 0, ?)
           ON CONFLICT(note_id, tag_id) DO UPDATE SET is_deleted = 0, updated_at = excluded.updated_at`
        )
        .run(noteId, tagId, now)
      this.enqueuePendingFtsInTx(noteId, now)
      this.bumpDataVersion()
    })()
    this.syncPendingFtsAfterCommit([{ noteId, updatedAt: now }])
  }

  public removeTagFromNote(noteId: string, tagId: string): void {
    const now = Date.now()
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE note_tags SET is_deleted = 1, updated_at = ? WHERE note_id = ? AND tag_id = ?`)
        .run(now, noteId, tagId)
      this.enqueuePendingFtsInTx(noteId, now)
      this.bumpDataVersion()
    })()
    this.syncPendingFtsAfterCommit([{ noteId, updatedAt: now }])
  }

  public deleteTag(tagId: string): void {
    const now = Date.now()
    const affectedIds = this.db.transaction(() => {
      const affected = this.db
        .prepare(`SELECT note_id FROM note_tags WHERE tag_id = ? AND is_deleted = 0`)
        .all(tagId) as Array<{ note_id: string }>
      const ids = affected.map((row) => row.note_id)
      this.db.prepare(`UPDATE tags SET is_deleted = 1, updated_at = ? WHERE id = ?`).run(now, tagId)
      this.db
        .prepare(`UPDATE note_tags SET is_deleted = 1, updated_at = ? WHERE tag_id = ?`)
        .run(now, tagId)
      if (ids.length > 0) {
        this.enqueuePendingFtsInTx(ids, now)
      }
      this.bumpDataVersion()
      return ids
    })()
    if (affectedIds.length > 0) {
      this.syncPendingFtsAfterCommit(affectedIds.map((noteId) => ({ noteId, updatedAt: now })))
    }
  }

  public renameTag(tagId: string, newName: string, color?: string): Tag {
    const trimmed = newName.trim()
    if (!trimmed) throw new Error('标签名不能为空')
    const now = Date.now()
    const affectedIds = this.db.transaction(() => {
      const existing = this.db
        .prepare(`SELECT id FROM tags WHERE id = ? AND is_deleted = 0`)
        .get(tagId) as { id: string } | undefined
      if (!existing) throw new Error('标签不存在')
      const dup = this.db
        .prepare(`SELECT id FROM tags WHERE is_deleted = 0 AND id != ? AND LOWER(name) = LOWER(?) LIMIT 1`)
        .get(tagId, trimmed) as { id: string } | undefined
      if (dup) throw new Error('已存在同名标签')
      const affected = this.db
        .prepare(`SELECT note_id FROM note_tags WHERE tag_id = ? AND is_deleted = 0`)
        .all(tagId) as Array<{ note_id: string }>
      const ids = affected.map((row) => row.note_id)
      if (color) {
        this.db
          .prepare(`UPDATE tags SET name = ?, color = ?, updated_at = ? WHERE id = ?`)
          .run(trimmed, color, now, tagId)
      } else {
        this.db
          .prepare(`UPDATE tags SET name = ?, updated_at = ? WHERE id = ?`)
          .run(trimmed, now, tagId)
      }
      if (ids.length > 0) {
        this.enqueuePendingFtsInTx(ids, now)
      }
      this.bumpDataVersion()
      return ids
    })()
    if (affectedIds.length > 0) {
      this.syncPendingFtsAfterCommit(affectedIds.map((noteId) => ({ noteId, updatedAt: now })))
    }
    const row = this.db.prepare(`SELECT * FROM tags WHERE id = ?`).get(tagId) as TagRow | undefined
    if (!row) throw new Error('标签不存在')
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      isDeleted: Boolean(row.is_deleted),
      updatedAt: row.updated_at
    }
  }

  // ==================== Attachments ====================

  /**
   * Save an attachment buffer deduplicated by SHA-256 into Vault/assets/YYYY/MM/<sha256>.<ext>.
   * Always returns a POSIX relative path (macOS & Windows compatible).
   */
  public saveAttachmentBuffer(
    buffer: Buffer,
    originalName: string,
    mimeType?: string
  ): Attachment {
    const sha256 = sha256Buffer(buffer)
    const now = Date.now()

    const existing = this.db
      .prepare(`SELECT * FROM attachments WHERE sha256 = ? LIMIT 1`)
      .get(sha256) as
      | {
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
      | undefined

    if (existing) {
      const fullPath = resolveVaultAssetPath(this.paths.root, existing.rel_path)
      if (!fs.existsSync(fullPath)) {
        fs.mkdirSync(path.dirname(fullPath), { recursive: true })
        fs.writeFileSync(fullPath, buffer, { flag: 'wx' })
      }
      if (existing.is_deleted) {
        this.db
          .prepare(`UPDATE attachments SET is_deleted = 0, updated_at = ? WHERE id = ?`)
          .run(now, existing.id)
        this.bumpDataVersion()
      }
      return {
        id: existing.id,
        relPath: existing.rel_path,
        originalName: existing.original_name,
        sha256: existing.sha256,
        mimeType: existing.mime_type,
        sizeBytes: existing.size_bytes,
        isDeleted: false,
        createdAt: existing.created_at,
        updatedAt: now
      }
    }

    const rawExt = path.extname(originalName).replace(/^\./, '').toLowerCase()
    const resolvedMime = mimeType || (rawExt ? mimeTypeFromExt(rawExt) : 'application/octet-stream')
    const ext = rawExt || extFromMimeType(resolvedMime)

    const d = new Date(now)
    const yyyy = String(d.getFullYear())
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const relPath = toPosixPath(`assets/${yyyy}/${mm}/${sha256.slice(0, 16)}.${ext}`)
    const fullPath = resolveVaultAssetPath(this.paths.root, relPath)

    fs.mkdirSync(path.dirname(fullPath), { recursive: true })
    try {
      fs.writeFileSync(fullPath, buffer, { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' ||
          !fs.lstatSync(fullPath).isFile() || !fs.readFileSync(fullPath).equals(buffer)) throw err
    }

    const id = ulid()
    this.db
      .prepare(
        `INSERT INTO attachments (id, rel_path, original_name, sha256, mime_type, size_bytes, is_deleted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(id, relPath, originalName || `image.${ext}`, sha256, resolvedMime, buffer.length, now, now)

    this.bumpDataVersion()
    return {
      id,
      relPath,
      originalName: originalName || `image.${ext}`,
      sha256,
      mimeType: resolvedMime,
      sizeBytes: buffer.length,
      isDeleted: false,
      createdAt: now,
      updatedAt: now
    }
  }

  public findAttachmentBySha256(
    sha256: string
  ): { id: string; relPath: string; isDeleted: boolean } | null {
    const row = this.prep(
      `SELECT id, rel_path, is_deleted FROM attachments WHERE sha256 = ? LIMIT 1`
    ).get(sha256) as { id: string; rel_path: string; is_deleted: number } | undefined
    if (!row) return null
    return { id: row.id, relPath: row.rel_path, isDeleted: Boolean(row.is_deleted) }
  }

  /**
   * Safely rolls back a newly-created attachment ONLY if zero active notes reference it.
   * Never removes attachments referenced by any note or shared with another live attachment row.
   */
  public deleteAttachmentIfUnreferenced(attachmentId: string): boolean {
    const now = Date.now()
    const relPathToRemove = this.db.transaction(() => {
      const ref = this.prep(
        `SELECT 1 FROM note_attachments na
         INNER JOIN notes n ON n.id = na.note_id
         WHERE na.attachment_id = ? AND na.is_deleted = 0 AND n.is_deleted = 0
         LIMIT 1`
      ).get(attachmentId)
      if (ref !== undefined) return null

      const row = this.prep(
        `SELECT rel_path, is_deleted FROM attachments WHERE id = ? LIMIT 1`
      ).get(attachmentId) as { rel_path: string; is_deleted: number } | undefined
      if (!row || row.is_deleted) return null

      this.prep(`UPDATE attachments SET is_deleted = 1, updated_at = ? WHERE id = ?`).run(
        now,
        attachmentId
      )
      this.bumpDataVersion()

      const shared = this.prep(
        `SELECT 1 FROM attachments WHERE rel_path = ? AND is_deleted = 0 LIMIT 1`
      ).get(row.rel_path)
      return shared === undefined ? row.rel_path : null
    })()

    if (relPathToRemove) {
      try {
        const fullPath = resolveVaultAssetPath(this.paths.root, relPathToRemove)
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath)
      } catch {
        // best effort file cleanup
      }
      return true
    }
    return false
  }

  private syncNoteAttachmentRefs(noteId: string, contentMd: string, now: number): void {
    const hasAssetText = /assets(?:[\\/]|%5c|%2f)/i.test(contentMd)
    if (!hasAssetText) {
      const hasExisting = this.prep(
        `SELECT 1 FROM note_attachments WHERE note_id = ? AND is_deleted = 0 LIMIT 1`
      ).get(noteId)
      if (!hasExisting) {
        return
      }
    }

    const refs = hasAssetText ? extractAssetRefsFromMarkdown(contentMd) : []
    const activeAttIds = new Set<string>()

    if (refs.length > 0) {
      const findAtt = this.prep(`SELECT id FROM attachments WHERE rel_path = ? LIMIT 1`)
      const upsertLink = this.prep(
        `INSERT INTO note_attachments (note_id, attachment_id, is_deleted, updated_at)
         VALUES (?, ?, 0, ?)
         ON CONFLICT(note_id, attachment_id) DO UPDATE SET is_deleted = 0, updated_at = excluded.updated_at`
      )

      for (const relPath of refs) {
        const att = findAtt.get(relPath) as { id: string } | undefined
        if (att) {
          activeAttIds.add(att.id)
          upsertLink.run(noteId, att.id, now)
        }
      }
    }

    // Soft-unlink attachments removed from this note
    const existingLinks = this.prep(
      `SELECT attachment_id FROM note_attachments WHERE note_id = ? AND is_deleted = 0`
    ).all(noteId) as Array<{ attachment_id: string }>
    if (existingLinks.length === 0) {
      return
    }
    const softUnlink = this.prep(
      `UPDATE note_attachments SET is_deleted = 1, updated_at = ? WHERE note_id = ? AND attachment_id = ?`
    )
    for (const link of existingLinks) {
      if (!activeAttIds.has(link.attachment_id)) {
        softUnlink.run(now, noteId, link.attachment_id)
      }
    }
  }

  public findOrphanAttachments(): Attachment[] {
    // Re-verify against active notes that reference assets (including Windows `assets\` and `%2F` paths) via streaming cursor
    const referencedPaths = new Set<string>()
    const stmt = this.prep(`SELECT content_md FROM notes WHERE is_deleted = 0 AND instr(lower(content_md), 'assets') > 0`)
    for (const n of stmt.iterate() as Iterable<{ content_md: string }>) {
      for (const ref of extractAssetRefsFromMarkdown(n.content_md)) {
        referencedPaths.add(ref)
      }
    }

    const allAtts = this.db
      .prepare(`SELECT * FROM attachments WHERE is_deleted = 0`)
      .all() as Array<{
      id: string
      rel_path: string
      original_name: string
      sha256: string
      mime_type: string
      size_bytes: number
      is_deleted: number
      created_at: number
      updated_at: number
    }>

    return allAtts
      .filter((a) => !referencedPaths.has(a.rel_path))
      .map((a) => ({
        id: a.id,
        relPath: a.rel_path,
        originalName: a.original_name,
        sha256: a.sha256,
        mimeType: a.mime_type,
        sizeBytes: a.size_bytes,
        isDeleted: false,
        createdAt: a.created_at,
        updatedAt: a.updated_at
      }))
  }

  public cleanupOrphanAttachments(): OrphanCleanupResult {
    const orphans = this.findOrphanAttachments()
    const now = Date.now()
    let removedFiles = 0
    let freedBytes = 0

    const markDeleted = this.db.prepare(
      `UPDATE attachments SET is_deleted = 1, updated_at = ? WHERE id = ?`
    )

    for (const att of orphans) {
      try {
        const fullPath = resolveVaultAssetPath(this.paths.root, att.relPath)
        const stat = fs.lstatSync(fullPath, { throwIfNoEntry: false })
        if (stat) {
          fs.unlinkSync(fullPath)
          freedBytes += stat.size
          removedFiles++
        }
        markDeleted.run(now, att.id)
      } catch {
        // skip individual file failure
      }
    }

    if (orphans.length > 0) {
      this.bumpDataVersion()
    }
    return { removedFiles, freedBytes }
  }

  // ==================== FTS5 Full-Text Search (Chinese + English) ====================

  private enqueuePendingFtsInTx(noteIds: string | Iterable<string>, now = Date.now()): void {
    const stmt = this.prep(
      `INSERT OR REPLACE INTO fts_pending_updates (note_id, updated_at) VALUES (?, ?)`
    )
    if (typeof noteIds === 'string') {
      stmt.run(noteIds, now)
      return
    }
    for (const noteId of noteIds) {
      stmt.run(noteId, now)
    }
  }

  private clearPendingFts(noteId: string, updatedAt?: number): void {
    if (this.closed) return
    if (updatedAt !== undefined) {
      this.prep(`DELETE FROM fts_pending_updates WHERE note_id = ? AND updated_at <= ?`).run(
        noteId,
        updatedAt
      )
    } else {
      this.prep(`DELETE FROM fts_pending_updates WHERE note_id = ?`).run(noteId)
    }
  }

  private schedulePendingFtsRetry(delayMs = 500): void {
    if (this.closed || this.pendingFtsRetryTimer) return
    this.pendingFtsRetryTimer = setTimeout(() => {
      this.pendingFtsRetryTimer = null
      if (!this.closed) {
        this.flushPendingFtsUpdates()
      }
    }, delayMs)
    this.pendingFtsRetryTimer.unref?.()
  }

  private scheduleDebouncedFtsFlush(delayMs = 1200): void {
    if (this.closed) return
    if (this.pendingFtsDebounceTimer) {
      clearTimeout(this.pendingFtsDebounceTimer)
    }
    this.pendingFtsDebounceTimer = setTimeout(() => {
      this.pendingFtsDebounceTimer = null
      if (!this.closed) {
        this.flushPendingFtsUpdates()
      }
    }, delayMs)
    this.pendingFtsDebounceTimer.unref?.()
  }

  private syncPendingFtsAfterCommit(
    entries: Array<{
      noteId: string
      updatedAt: number
      preloaded?: {
        title: string
        contentMd: string
        isDeleted: boolean
        isLocked?: boolean
        tagsText: string
      }
    }>
  ): void {
    if (this.closed || entries.length === 0) return
    let failed = false
    for (const entry of entries) {
      try {
        this.upsertNoteFts(entry.noteId, entry.preloaded)
        this.clearPendingFts(entry.noteId, entry.updatedAt)
      } catch (err) {
        failed = true
        console.warn(`[MarkVault] Post-commit FTS update failed for note ${entry.noteId}:`, err)
      }
    }
    if (failed) {
      this.schedulePendingFtsRetry()
    }
  }

  public listPendingFtsNoteIds(): string[] {
    if (this.closed) return []
    const rows = this.prep(
      `SELECT note_id FROM fts_pending_updates ORDER BY updated_at ASC`
    ).all() as Array<{ note_id: string }>
    return rows.map((r) => r.note_id)
  }

  public flushPendingFtsUpdates(): { flushed: number; remaining: number } {
    if (this.closed) return { flushed: 0, remaining: 0 }
    const rows = this.prep(
      `SELECT note_id, updated_at FROM fts_pending_updates ORDER BY updated_at ASC`
    ).all() as Array<{ note_id: string; updated_at: number }>
    if (rows.length === 0) {
      return { flushed: 0, remaining: 0 }
    }
    let flushed = 0
    let remaining = 0
    for (const row of rows) {
      try {
        this.upsertNoteFts(row.note_id)
        this.clearPendingFts(row.note_id, row.updated_at)
        flushed++
      } catch (err) {
        remaining++
        console.warn(`[MarkVault] Deferred FTS update failed for note ${row.note_id}:`, err)
      }
    }
    if (remaining > 0) {
      this.schedulePendingFtsRetry()
    }
    return { flushed, remaining }
  }

  private deleteFtsRowInTx(noteId: string): void {
    const mapped = this.prepSearch(`SELECT fts_rowid FROM note_fts_map WHERE note_id = ?`).get(
      noteId
    ) as { fts_rowid: number } | undefined
    if (mapped) {
      // O(log N) rowid B-tree delete instead of O(N) linear FTS5 scan
      this.prepSearch(`DELETE FROM notes_fts WHERE rowid = ?`).run(mapped.fts_rowid)
      this.prepSearch(`DELETE FROM note_fts_map WHERE note_id = ?`).run(noteId)
    } else {
      this.prepSearch(`DELETE FROM notes_fts WHERE note_id = ?`).run(noteId)
    }
  }

  public rebuildFtsIndex(): void {
    const idRows = this.prep(`SELECT id FROM notes WHERE is_deleted = 0`).all() as Array<{ id: string }>
    const tagsMap = this.getTagsMapForNotes(idRows.map((n) => n.id))
    const noteStream = this.prep(`SELECT id, title, content_md, is_locked, COALESCE(note_kind, 'standard') AS note_kind FROM notes WHERE is_deleted = 0`)
    const tx = this.searchDb.transaction(() => {
      this.searchDb.prepare(`DELETE FROM notes_fts`).run()
      this.searchDb.prepare(`DELETE FROM note_fts_map`).run()
      const ins = this.searchDb.prepare(
        `INSERT INTO notes_fts (note_id, title, content_md, tags_text) VALUES (?, ?, ?, ?)`
      )
      const insMap = this.searchDb.prepare(
        `INSERT OR REPLACE INTO note_fts_map (note_id, fts_rowid) VALUES (?, ?)`
      )
      for (const n of noteStream.iterate() as Iterable<{
        id: string
        title: string
        content_md: string
        is_locked: number
        note_kind: string
      }>) {
        const tagsText = (tagsMap.get(n.id) || []).map((t) => t.name).join(' ')
        // Locked & secret notes index only title & tags so secret content never leaks in search
        const indexedBody = n.is_locked || n.note_kind === 'secret' ? '' : this.clipFtsBody(n.content_md)
        const info = ins.run(n.id, n.title, indexedBody, tagsText)
        insMap.run(n.id, Number(info.lastInsertRowid))
      }
    })
    tx()
    this.oversizedFtsIdsCache = null
    this.prep(`DELETE FROM fts_pending_updates`).run()
  }

  public upsertNoteFts(
    noteId: string,
    preloaded?: { title: string; contentMd: string; isDeleted: boolean; isLocked?: boolean; tagsText: string }
  ): void {
    let title: string
    let contentMd: string
    let isDeleted: boolean
    let isLocked: boolean
    let tagsText: string

    if (preloaded) {
      title = preloaded.title
      contentMd = preloaded.contentMd
      isDeleted = preloaded.isDeleted
      isLocked = Boolean(preloaded.isLocked)
      tagsText = preloaded.tagsText
    } else {
      const row = this.prep(
        `SELECT id, title, content_md, is_deleted, is_locked, COALESCE(note_kind, 'standard') AS note_kind FROM notes WHERE id = ?`
      ).get(noteId) as
        | { id: string; title: string; content_md: string; is_deleted: number; is_locked: number; note_kind: string }
        | undefined
      if (!row || row.is_deleted) {
        this.deleteNoteFromFts(noteId)
        return
      }
      title = row.title
      contentMd = row.content_md
      isDeleted = false
      isLocked = Boolean(row.is_locked) || row.note_kind === 'secret'
      tagsText = this.getTagsForNote(noteId)
        .map((t) => t.name)
        .join(' ')
    }

    const tx = this.searchDb.transaction(() => {
      this.deleteFtsRowInTx(noteId)
      if (!isDeleted) {
        const info = this.prepSearch(
          `INSERT INTO notes_fts (note_id, title, content_md, tags_text) VALUES (?, ?, ?, ?)`
        ).run(noteId, title, isLocked ? '' : this.clipFtsBody(contentMd), tagsText)
        this.prepSearch(`INSERT OR REPLACE INTO note_fts_map (note_id, fts_rowid) VALUES (?, ?)`).run(
          noteId,
          Number(info.lastInsertRowid)
        )
      }
    })
    tx()
  }

  private deleteNoteFromFts(noteId: string): void {
    const tx = this.searchDb.transaction(() => {
      this.deleteFtsRowInTx(noteId)
    })
    tx()
  }

  private isFtsIndexReady(): boolean {
    if (this.listPendingFtsNoteIds().length === 0) return true
    const flushRes = this.flushPendingFtsUpdates()
    return flushRes.remaining === 0
  }

  private queryAllFtsNoteIds(tokens: string[]): string[] | null {
    if (!this.isFtsIndexReady()) return null
    const ftsQuery = tokens.map((tok) => `"${tok.replace(/"/g, '""')}"`).join(' AND ')
    try {
      const rows = this.searchDb
        .prepare(`SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?`)
        .all(ftsQuery) as Array<{ note_id: string }>
      const ids = rows.map((r) => r.note_id)
      const extraOversized = this.queryOversizedMatchingIds(tokens)
      if (extraOversized.length > 0) {
        const seen = new Set(ids)
        for (const id of extraOversized) {
          if (!seen.has(id)) {
            seen.add(id)
            ids.push(id)
          }
        }
      }
      return ids
    } catch {
      return null
    }
  }

  private searchNoteIds(query: string, filter?: NoteQueryFilter): string[] {
    const trimmed = query.trim()
    if (!trimmed) return []

    const scope = this.buildNoteScopeWhere({ ...filter, trashOnly: false })
    if (scope.emptyResult) return []

    const maxResults =
      Number.isInteger(filter?.limit) && filter!.limit! > 0 ? filter!.limit! : 100
    const tokens = trimmed.split(/\s+/).filter(Boolean).slice(0, 6)
    const canUseFts = tokens.every((tok) => Array.from(tok).length >= 3)

    if (canUseFts && this.isFtsIndexReady()) {
      const ftsQuery = tokens.map((tok) => `"${tok.replace(/"/g, '""')}"`).join(' AND ')
      try {
        const hasExtraScope = scope.conditions.length > 1
        const batchSize = hasExtraScope ? Math.max(maxResults * 2, 200) : maxResults
        const batchStmt = this.searchDb.prepare(
          `SELECT note_id FROM notes_fts WHERE notes_fts MATCH ? ORDER BY bm25(notes_fts), rowid ASC LIMIT ? OFFSET ?`
        )
        const scopeCheckStmt = this.db.prepare(
          `SELECT n.id FROM notes n WHERE ${scope.conditions.join(' AND ')} AND n.id IN (SELECT value FROM json_each(?))`
        )

        const collected: string[] = []
        const seen = new Set<string>()
        let offset = 0
        while (collected.length < maxResults) {
          const batch = batchStmt.all(ftsQuery, batchSize, offset) as Array<{ note_id: string }>
          if (batch.length === 0) break
          const candidateIds = batch.map((r) => r.note_id)
          const allowedRows = scopeCheckStmt.all(
            ...scope.params,
            JSON.stringify(candidateIds)
          ) as Array<{ id: string }>
          const allowedSet = new Set(allowedRows.map((r) => r.id))
          for (const id of candidateIds) {
            if (allowedSet.has(id) && !seen.has(id)) {
              seen.add(id)
              collected.push(id)
              if (collected.length >= maxResults) break
            }
          }
          if (batch.length < batchSize) break
          offset += batch.length
        }
        if (collected.length < maxResults) {
          const extraOversized = this.queryOversizedMatchingIds(
            tokens,
            scope,
            maxResults - collected.length
          )
          for (const id of extraOversized) {
            if (!seen.has(id)) {
              seen.add(id)
              collected.push(id)
              if (collected.length >= maxResults) break
            }
          }
        }
        return collected
      } catch {
        // Fall through to safe main-DB instr search across title, content, and tags
      }
    }

    // FTS5 trigram needs at least 3 chars per token; apply scope filters BEFORE LIMIT!
    const tokenWhere = this.buildTokenMatchWhere(tokens, true)
    const whereParts = [...scope.conditions, ...tokenWhere.conditions]
    const params = [...scope.params, ...tokenWhere.params, maxResults]

    const rows = this.db
      .prepare(
        `SELECT n.id FROM notes n
         WHERE ${whereParts.join(' AND ')}
         ORDER BY n.updated_at DESC LIMIT ?`
      )
      .all(...params) as Array<{ id: string }>
    return rows.map((r) => r.id)
  }

  public searchNotes(query: string, filter?: NoteQueryFilter): SearchResult[] {
    const trimmed = query.trim()
    if (!trimmed) return []

    const tokens = trimmed.split(/\s+/).filter(Boolean).slice(0, 6)
    const ids = this.searchNoteIds(trimmed, filter)
    if (ids.length === 0) return []

    const placeholders = ids.map(() => '?').join(',')
    const activeTokens = tokens.length > 0 ? tokens : [trimmed]
    // Find first matching token position across ALL query tokens in SQLite (works uniformly for
    // FTS5 trigram and 1-2 char fallback without 26-char trigram truncation or full content_md materialization)
    const posExpr =
      activeTokens.length === 1
        ? 'instr(lower(n.content_md), lower(?))'
        : `COALESCE(${activeTokens.map(() => 'NULLIF(instr(lower(n.content_md), lower(?)), 0)').join(', ')}, 0)`
    const rows = this.db
      .prepare(
        `WITH matched AS (
           SELECT ${NOTE_SUMMARY_COLUMNS},
             (${posExpr}) AS match_pos,
             length(n.content_md) AS content_len,
             n.content_md AS _content_md
           FROM notes n
           WHERE n.id IN (${placeholders}) AND n.is_deleted = 0
         )
         SELECT id, title, folder_id, summary, word_count, is_pinned, is_favorite, is_locked, note_kind,
                is_conflict_copy, is_deleted, deleted_at, conflict_source_id, created_at, updated_at,
                updated_by, match_pos, content_len,
                CASE
                  WHEN is_locked = 0 AND note_kind = 'standard' AND match_pos > 0 THEN substr(_content_md, max(1, match_pos - 40), 180)
                  ELSE ''
                END AS raw_snippet
         FROM matched`
      )
      .all(...activeTokens, ...ids) as Array<
      NoteSummaryRow & { raw_snippet: string; match_pos: number; content_len: number }
    >

    const byId = new Map<
      string,
      NoteSummaryRow & { raw_snippet: string; match_pos: number; content_len: number }
    >()
    for (const r of rows) byId.set(r.id, r)
    const tagsMap = this.getTagsMapForNotes(ids)

    const results: SearchResult[] = []
    for (const id of ids) {
      const row = byId.get(id)
      if (!row) continue
      const note = this.mapNoteSummary(row, tagsMap.get(id) || [])
      let snippet = note.isLocked ? '' : note.summary
      if (!note.isLocked && row.match_pos > 0 && row.raw_snippet) {
        const cleaned = stripTableLayoutComments(row.raw_snippet).replace(/\s+/g, ' ').trim()
        if (cleaned) {
          const prefix = row.match_pos > 41 ? '...' : ''
          const suffix = row.match_pos + 140 < row.content_len ? '...' : ''
          snippet = `${prefix}${cleaned}${suffix}`
        }
      }
      results.push({ note, snippet })
    }
    return results
  }

  // ==================== Sync Logs (stored in dedicated local history.sqlite) ====================

  public addSyncLog(entry: {
    status: SyncLogStatus
    commitHash?: string | null
    changedNotes?: number
    conflictCount?: number
    message: string
    durationMs: number
  }): SyncLog {
    const now = Date.now()
    const info = this.prepHistory(
      `INSERT INTO sync_logs (status, commit_hash, changed_notes, conflict_count, message, duration_ms, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entry.status,
      entry.commitHash ?? null,
      entry.changedNotes ?? 0,
      entry.conflictCount ?? 0,
      entry.message,
      entry.durationMs,
      now
    )
    // Keep sync_logs bounded to latest 200 entries so local history.sqlite never grows indefinitely
    this.prepHistory(
      `DELETE FROM sync_logs WHERE id NOT IN (SELECT id FROM sync_logs ORDER BY id DESC LIMIT 200)`
    ).run()
    return {
      id: Number(info.lastInsertRowid),
      status: entry.status,
      commitHash: entry.commitHash ?? null,
      changedNotes: entry.changedNotes ?? 0,
      conflictCount: entry.conflictCount ?? 0,
      message: entry.message,
      durationMs: entry.durationMs,
      syncedAt: now
    }
  }

  public listSyncLogs(limit = 50): SyncLog[] {
    const rows = this.historyDb
      .prepare(`SELECT * FROM sync_logs ORDER BY synced_at DESC LIMIT ?`)
      .all(limit) as Array<{
      id: number
      status: SyncLogStatus
      commit_hash: string | null
      changed_notes: number
      conflict_count: number
      message: string
      duration_ms: number
      synced_at: number
    }>
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      commitHash: r.commit_hash,
      changedNotes: r.changed_notes,
      conflictCount: r.conflict_count,
      message: r.message,
      durationMs: r.duration_ms,
      syncedAt: r.synced_at
    }))
  }

  // ==================== Note Revision History (Time Machine) ====================

  private recordNoteVersion(
    noteId: string,
    title: string,
    contentMd: string,
    wordCount: number,
    reason: string,
    force: boolean
  ): void {
    try {
      const now = Date.now()
      if (!force) {
        // Lightweight metadata check first to avoid loading large content_md blobs during throttled autosaves
        const latestMeta = this.prepHistory(
          `SELECT id, title, LENGTH(content_md) AS content_len, created_at
           FROM note_versions WHERE note_id = ? ORDER BY created_at DESC LIMIT 1`
        ).get(noteId) as
          | { id: number; title: string; content_len: number; created_at: number }
          | undefined

        if (latestMeta) {
          const elapsedMs = now - latestMeta.created_at
          const charDelta = Math.abs(contentMd.length - latestMeta.content_len)
          const isLargeNote = contentMd.length > VaultDatabase.LARGE_NOTE_VERSION_THRESHOLD_CHARS
          const minIntervalMs = isLargeNote ? 300_000 : 90_000
          const minCharDelta = isLargeNote ? 4_000 : 80
          // Throttle automatic versions: normal notes 90s / 80 chars; >500KB mega-notes 5min / 4,000 chars
          if (elapsedMs < minIntervalMs && charDelta < minCharDelta) {
            return
          }
          if (latestMeta.title === title && latestMeta.content_len === contentMd.length) {
            const full = this.prepHistory(`SELECT content_md FROM note_versions WHERE id = ?`).get(
              latestMeta.id
            ) as { content_md: string } | undefined
            if (full && full.content_md === contentMd) {
              return
            }
          }
        }
      }

      this.prepHistory(
        `INSERT INTO note_versions (note_id, title, content_md, word_count, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(noteId, title, contentMd, wordCount, reason, now)

      // Keep latest 50 versions for normal notes, or latest 15 for >500KB mega-notes to prevent history.sqlite bloat
      const keepLimit =
        contentMd.length > VaultDatabase.LARGE_NOTE_VERSION_THRESHOLD_CHARS ? 15 : 50
      this.prepHistory(
        `DELETE FROM note_versions
         WHERE note_id = ? AND id NOT IN (
           SELECT id FROM note_versions WHERE note_id = ? ORDER BY created_at DESC LIMIT ?
         )`
      ).run(noteId, noteId, keepLimit)
    } catch {
      // Never block note editing if local history logging fails
    }
  }

  public listNoteVersions(noteId: string, limit = 50): NoteVersion[] {
    const exists = this.prep(
      `SELECT 1 FROM notes WHERE id = ? AND NOT (is_deleted = 1 AND deleted_at IS NULL)`
    ).get(noteId)
    if (!exists) return []
    const rows = this.prepHistory(
      `SELECT * FROM note_versions WHERE note_id = ? ORDER BY created_at DESC LIMIT ?`
    ).all(noteId, limit) as Array<{
      id: number
      note_id: string
      title: string
      content_md: string
      word_count: number
      reason: string
      created_at: number
    }>
    return rows.map((r) => ({
      id: r.id,
      noteId: r.note_id,
      title: r.title,
      contentMd: r.content_md,
      wordCount: r.word_count,
      reason: r.reason,
      createdAt: r.created_at
    }))
  }

  /** Lightweight version metadata list (omits content_md blobs so modal opens with <10 KB IPC instead of 10+ MB). */
  public listNoteVersionsMeta(
    noteId: string,
    limit = 50
  ): Array<Omit<NoteVersion, 'contentMd'> & { contentMd?: string }> {
    const exists = this.prep(
      `SELECT 1 FROM notes WHERE id = ? AND NOT (is_deleted = 1 AND deleted_at IS NULL)`
    ).get(noteId)
    if (!exists) return []
    const rows = this.prepHistory(
      `SELECT id, note_id, title, word_count, reason, created_at FROM note_versions WHERE note_id = ? ORDER BY created_at DESC LIMIT ?`
    ).all(noteId, limit) as Array<{
      id: number
      note_id: string
      title: string
      word_count: number
      reason: string
      created_at: number
    }>
    return rows.map((r) => ({
      id: r.id,
      noteId: r.note_id,
      title: r.title,
      wordCount: r.word_count,
      reason: r.reason,
      createdAt: r.created_at
    }))
  }

  /** Fetch a single snapshot's full content on demand when selected in VersionHistoryModal. */
  public getNoteVersion(versionId: number): NoteVersion | null {
    const row = this.prepHistory(`SELECT * FROM note_versions WHERE id = ?`).get(versionId) as
      | {
          id: number
          note_id: string
          title: string
          content_md: string
          word_count: number
          reason: string
          created_at: number
        }
      | undefined
    if (!row) return null
    return {
      id: row.id,
      noteId: row.note_id,
      title: row.title,
      contentMd: row.content_md,
      wordCount: row.word_count,
      reason: row.reason,
      createdAt: row.created_at
    }
  }

  public saveManualNoteVersion(noteId: string, reason = '手动保存快照'): NoteVersion {
    const note = this.getNote(noteId)
    if (!note) throw new Error('笔记不存在')
    this.recordNoteVersion(note.id, note.title, note.contentMd, note.wordCount, reason, true)
    return this.listNoteVersions(noteId, 1)[0]
  }

  public restoreNoteVersion(noteId: string, versionId: number): Note {
    const current = this.getNote(noteId)
    if (!current) throw new Error('笔记不存在')
    const ver = this.historyDb
      .prepare(`SELECT * FROM note_versions WHERE id = ? AND note_id = ?`)
      .get(versionId, noteId) as
      | { id: number; title: string; content_md: string; word_count: number }
      | undefined
    if (!ver) throw new Error('历史版本不存在')

    // Always snapshot current version right before restoring so restore is 100% reversible!
    this.recordNoteVersion(
      current.id,
      current.title,
      current.contentMd,
      current.wordCount,
      '恢复前自动保护',
      true
    )
    const updated = this.updateNote(noteId, {
      title: ver.title,
      contentMd: ver.content_md
    })
    this.recordNoteVersion(
      updated.id,
      updated.title,
      updated.contentMd,
      updated.wordCount,
      '已恢复历史版本',
      true
    )
    return updated
  }

  // ==================== Rolling Local Backups & Data Safety Health Check ====================

  private scanBackupFiles(): LocalBackupInfo[] {
    if (!fs.existsSync(this.paths.backupsDir)) return []
    const files = fs
      .readdirSync(this.paths.backupsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sqlite'))
      .map(({ name: fileName }) => {
        const fullPath = path.join(this.paths.backupsDir, fileName)
        const stat = fs.statSync(fullPath)
        return {
          fileName,
          fullPath,
          sizeBytes: stat.size,
          createdAt: stat.mtimeMs
        }
      })
      .sort((a, b) => b.createdAt - a.createdAt || b.fileName.localeCompare(a.fileName))
    return files
  }

  public listLocalBackups(): LocalBackupInfo[] {
    return this.scanBackupFiles()
  }

  private isPeriodicLocalBackupDue(): boolean {
    const newest = this.scanBackupFiles()[0]
    return !newest || Date.now() - newest.createdAt >= 60 * 60 * 1000
  }

  public ensurePeriodicLocalBackup(): void {
    try {
      if (!this.closed && !this.periodicBackupPending && this.isPeriodicLocalBackupDue()) {
        this.createLocalBackup('auto')
      }
    } catch {
      // ignore startup backup failure
    }
  }

  public async ensurePeriodicLocalBackupAsync(
    snapshot?: (workingDbPath: string, targetPath: string) => Promise<void>
  ): Promise<void> {
    if (!snapshot) {
      this.ensurePeriodicLocalBackup()
      return
    }
    if (this.closed || this.periodicBackupPending || !this.isPeriodicLocalBackupDue()) return

    const { targetPath, tmpPath } = this.prepareLocalBackupPaths('auto')
    this.periodicBackupPending = true
    try {
      // The worker opens its own WAL reader and verifies the resulting database before returning.
      await snapshot(this.paths.workingDb, tmpPath)
      if (!this.closed) this.publishLocalBackup(tmpPath, targetPath)
    } finally {
      this.periodicBackupPending = false
      this.removeLocalBackupTempFile(tmpPath)
    }
  }

  private prepareLocalBackupPaths(tag: string): { targetPath: string; tmpPath: string } {
    fs.mkdirSync(this.paths.backupsDir, { recursive: true })
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
    let targetPath = path.join(this.paths.backupsDir, `backup-${stamp}-${tag}.sqlite`)
    if (fs.existsSync(targetPath)) {
      let seq = 1
      while (fs.existsSync(targetPath)) {
        targetPath = path.join(this.paths.backupsDir, `backup-${stamp}-${seq}-${tag}.sqlite`)
        seq++
      }
    }
    return { targetPath, tmpPath: `${targetPath}.${crypto.randomUUID()}.tmp` }
  }

  private removeLocalBackupTempFile(tmpPath: string): void {
    try {
      fs.rmSync(tmpPath, { force: true })
    } catch {
      // best effort cleanup
    }
  }

  private pruneLocalBackups(keepCount = 12): void {
    const all = this.scanBackupFiles()
    for (const stale of all.slice(keepCount)) {
      try {
        fs.unlinkSync(stale.fullPath)
      } catch {
        // ignore
      }
    }
  }

  private publishLocalBackup(
    tmpPath: string,
    targetPath: string,
    options?: { prune?: boolean }
  ): LocalBackupInfo {
    renameSyncWithRetry(tmpPath, targetPath)
    if (options?.prune !== false) {
      // Retain the latest 12 rolling backups so disk stays clean & lightweight
      this.pruneLocalBackups(12)
    }

    const stat = fs.statSync(targetPath)
    return {
      fileName: path.basename(targetPath),
      fullPath: targetPath,
      sizeBytes: stat.size,
      createdAt: stat.mtimeMs
    }
  }

  public createLocalBackup(tag = 'manual', options?: { prune?: boolean }): LocalBackupInfo {
    const { targetPath, tmpPath } = this.prepareLocalBackupPaths(tag)
    try {
      this.vacuumWorkingInto(tmpPath)
      const check = verifySqliteFile(tmpPath, true, true)
      if (!check.ok) {
        throw new Error(`备份完整性校验失败: ${check.detail}`)
      }
      return this.publishLocalBackup(tmpPath, targetPath, options)
    } finally {
      this.removeLocalBackupTempFile(tmpPath)
    }
  }

  public exportDatabaseBackup(outputPath: string): { filePath: string; sizeBytes: number } {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    const tmpPath = `${outputPath}.${Date.now()}.tmp`
    const escaped = tmpPath.replace(/'/g, "''")
    try {
      this.db.exec(`VACUUM INTO '${escaped}'`)
      const check = verifySqliteFile(tmpPath, true, true)
      if (!check.ok) {
        throw new Error(`导出的备份完整性校验未通过: ${check.detail}`)
      }
      renameSyncWithRetry(tmpPath, outputPath)
      return { filePath: outputPath, sizeBytes: fs.statSync(outputPath).size }
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath)
        } catch {
          // ignore
        }
      }
      throw err
    }
  }

  public restoreFromSqliteBackup(backupFilePath: string): void {
    if (this.closed) {
      throw new Error('VaultDatabase is closed')
    }
    if (!fs.existsSync(backupFilePath)) {
      throw new Error('拒绝恢复：指定的备份文件不存在')
    }

    // 1. Pin & verify target backup into a private staged file BEFORE creating rollback backup or pruning!
    fs.mkdirSync(this.paths.localDir, { recursive: true })
    const pinnedPath = `${this.paths.workingDb}.restore-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.tmp`
    try {
      fs.copyFileSync(backupFilePath, pinnedPath)
      const check = verifySqliteFile(pinnedPath, true, true)
      if (!check.ok) {
        throw new Error(`拒绝恢复：该备份文件未通过 SQLite 完整性校验 (${check.detail})`)
      }

      // 2. Mandatory pre-restore backup (deferred pruning) + verified atomic swap of working.sqlite
      this.swapWorkingDatabaseFromFile(pinnedPath, 'pre-restore', {
        skipVerify: true,
        rebuildFts: true,
        deferPrune: true
      })

      // 3. Advance data_version & atomically publish updated data/notes.sqlite snapshot
      this.bumpDataVersion()
      this.createSnapshot(true)

      // 4. Prune expired rolling backups ONLY AFTER restore & snapshot succeed
      this.pruneLocalBackups(12)
    } finally {
      this.removeLocalBackupTempFile(pinnedPath)
    }
  }

  public runHealthCheck(): HealthCheckReport {
    const checkedAt = Date.now()
    // Flush WAL into main pages before verifying working DB
    try {
      this.db.pragma('wal_checkpoint(PASSIVE)')
    } catch {
      // ignore
    }

    const workingCheck = verifySqliteFile(this.paths.workingDb, true, true)
    const snapshotCheck = fs.existsSync(this.paths.snapshotDb)
      ? verifySqliteFile(this.paths.snapshotDb, true, true)
      : { ok: true, detail: '尚未生成快照（下次同步时自动生成）' }
    const searchCheck = verifySqliteFile(this.paths.searchDb, true, false)
    const historyCheck = verifySqliteFile(this.paths.historyDb, true, false)

    // Verify every asset referenced by active notes actually exists on disk
    const activeNotes = this.db
      .prepare(`SELECT content_md FROM notes WHERE is_deleted = 0`)
      .all() as Array<{ content_md: string }>
    const missingSet = new Set<string>()
    for (const n of activeNotes) {
      for (const rel of extractAssetRefsFromMarkdown(n.content_md)) {
        try {
          const full = resolveVaultAssetPath(this.paths.root, rel)
          if (!fs.existsSync(full)) missingSet.add(rel)
        } catch {
          missingSet.add(rel)
        }
      }
    }

    const backups = this.scanBackupFiles()
    return {
      ok:
        workingCheck.ok &&
        snapshotCheck.ok &&
        searchCheck.ok &&
        historyCheck.ok &&
        missingSet.size === 0,
      checkedAt,
      workingDbOk: workingCheck.ok,
      workingDbDetail: workingCheck.detail,
      snapshotDbOk: snapshotCheck.ok,
      snapshotDbDetail: snapshotCheck.detail,
      searchDbOk: searchCheck.ok,
      searchDbDetail: searchCheck.detail,
      historyDbOk: historyCheck.ok,
      historyDbDetail: historyCheck.detail,
      missingAssetPaths: Array.from(missingSet),
      backupCount: backups.length
    }
  }

  /**
   * Read lightweight SQLite page-cache & WAL memory footprint without acquiring write locks.
   */
  public getMemoryStats(): { dbCount: number; pageCacheBytes: number; walBytes: number } {
    let dbCount = 0
    let pageCacheBytes = 0
    let walBytes = 0
    const pairs: Array<{ conn: Database.Database | null; walPath: string }> = [
      { conn: this.db, walPath: `${this.paths.workingDb}-wal` },
      { conn: this.searchDb, walPath: `${this.paths.searchDb}-wal` },
      { conn: this.historyDb, walPath: `${this.paths.historyDb}-wal` }
    ]
    for (const { conn, walPath } of pairs) {
      if (!conn || !conn.open) continue
      dbCount += 1
      try {
        const pageSize = Number(conn.pragma('page_size', { simple: true }) ?? 4096)
        const pageCount = Number(conn.pragma('page_count', { simple: true }) ?? 0)
        const rawCache = Number(conn.pragma('cache_size', { simple: true }) ?? -2000)
        const cacheCapBytes =
          rawCache < 0 ? Math.abs(rawCache) * 1024 : rawCache * Math.max(1024, pageSize)
        const dbBytes = Math.max(0, pageCount * pageSize)
        pageCacheBytes += Math.min(cacheCapBytes, dbBytes)
      } catch {
        // ignore transient busy state
      }
      try {
        if (fs.existsSync(walPath)) {
          walBytes += fs.statSync(walPath).size
        }
      } catch {
        // ignore missing WAL
      }
    }
    return { dbCount, pageCacheBytes, walBytes }
  }

  /**
   * Reclaim unused SQLite page cache memory from both working & FTS5 search databases
   * and run a WAL checkpoint (`PASSIVE` on gentle trim, `TRUNCATE` on deep trim).
   */
  public reclaimMemory(mode: 'gentle' | 'deep' = 'deep'): number {
    let shrunk = 0
    for (const conn of [this.db, this.searchDb, this.historyDb]) {
      try {
        if (!conn || !conn.open) continue
        if (mode === 'deep') {
          // Drop busy_timeout to 0 around TRUNCATE so main thread never blocks 5s if SyncWorker holds a read snapshot
          try {
            conn.pragma('busy_timeout = 0')
            try {
              conn.pragma('wal_checkpoint(TRUNCATE)')
            } catch {
              conn.pragma('wal_checkpoint(PASSIVE)')
            }
          } finally {
            conn.pragma('busy_timeout = 5000')
          }
        } else {
          conn.pragma('wal_checkpoint(PASSIVE)')
        }
        conn.pragma('shrink_memory')
        shrunk += 1
      } catch {
        // ignore transient busy state
      }
    }
    if (mode === 'deep') {
      this.stmtCache.clear()
      this.searchStmtCache.clear()
      this.historyStmtCache.clear()
    }
    return shrunk
  }

  // ==================== Vault Stats ====================

  /** Ultra-fast indexed conflict count used by SyncScheduler status updates (zero disk or content scan). */
  public getConflictCount(): number {
    return (
      this.prep(`SELECT COUNT(*) AS c FROM notes WHERE is_deleted = 0 AND is_conflict_copy = 1`).get() as {
        c: number
      }
    ).c
  }

  /**
   * Lightweight counts-only stats for the Sidebar (single SQL query, <0.2ms, zero disk/git traversal).
   * Full disk/orphan measurements remain in `getStats()` for Settings -> Storage.
   */
  public getLightStats(): VaultStats {
    const counts = this.prep(
      `SELECT
        (SELECT COUNT(*) FROM notes WHERE is_deleted = 0) AS noteCount,
        (SELECT COUNT(*) FROM folders WHERE is_deleted = 0) AS folderCount,
        (SELECT COUNT(*) FROM tags WHERE is_deleted = 0) AS tagCount,
        (SELECT COUNT(*) FROM attachments WHERE is_deleted = 0) AS attachmentCount,
        (SELECT COUNT(*) FROM notes WHERE is_deleted = 0 AND is_conflict_copy = 1) AS conflictCount,
        (SELECT COUNT(*) FROM notes WHERE is_deleted = 1 AND deleted_at IS NOT NULL) AS trashCount`
    ).get() as {
      noteCount: number
      folderCount: number
      tagCount: number
      attachmentCount: number
      conflictCount: number
      trashCount: number
    }

    return {
      vaultPath: this.paths.root,
      noteCount: counts.noteCount,
      folderCount: counts.folderCount,
      tagCount: counts.tagCount,
      attachmentCount: counts.attachmentCount,
      conflictCount: counts.conflictCount,
      trashCount: counts.trashCount,
      snapshotDbBytes: 0,
      workingDbBytes: 0,
      assetsBytes: 0,
      gitBytes: 0,
      orphanAttachmentCount: 0,
      orphanAttachmentBytes: 0
    }
  }

  public getGitStorageBytes(): Promise<number> {
    return dirSizeBytes(path.join(this.paths.root, '.git'))
  }

  public async getStats(): Promise<VaultStats> {
    const light = this.getLightStats()
    const orphans = light.attachmentCount > 0 ? this.findOrphanAttachments() : []
    const orphanAttachmentBytes = orphans.reduce((sum, a) => sum + a.sizeBytes, 0)
    const [snapshotDbBytes, workingDbBytes, assetsBytes, gitBytes] = await Promise.all([
      safeFileSize(this.paths.snapshotDb),
      safeFileSize(this.paths.workingDb),
      dirSizeBytes(this.paths.assetsDir),
      this.getGitStorageBytes()
    ])

    return {
      ...light,
      snapshotDbBytes,
      workingDbBytes,
      assetsBytes,
      gitBytes,
      orphanAttachmentCount: orphans.length,
      orphanAttachmentBytes
    }
  }

  // ==================== Reminders & Daily Journal / Quick Memos ====================

  private mapReminderRow(row: ReminderRow): ReminderItem {
    const validRepeat: ReminderRepeatRule =
      row.repeat_rule === 'daily' ||
      row.repeat_rule === 'weekdays' ||
      row.repeat_rule === 'weekly'
        ? row.repeat_rule
        : 'none'
    const intervalMinutes =
      typeof row.interval_minutes === 'number' && row.interval_minutes > 0
        ? row.interval_minutes
        : null
    const mode: ReminderMode = inferReminderMode({
      mode: row.mode,
      remindAt: row.remind_at ?? null,
      intervalMinutes
    })
    const intervalDays: IntervalDaysRule = row.interval_days === 'weekdays' ? 'weekdays' : 'daily'
    return {
      id: row.id,
      title: row.title,
      detail: row.detail || '',
      noteId: row.note_id ?? null,
      mode,
      remindAt: row.remind_at ?? null,
      repeatRule: mode === 'scheduled' ? validRepeat : 'none',
      intervalMinutes: mode === 'interval' ? intervalMinutes : null,
      intervalDays,
      windowStartMin: row.window_start_min ?? null,
      windowEndMin: row.window_end_min ?? null,
      anchorAt: row.anchor_at ?? null,
      isPaused: row.is_paused === 1,
      snoozeUntil: row.snooze_until ?? null,
      snoozeForOccurrence: row.snooze_for_occurrence ?? null,
      scheduleVersion:
        typeof row.schedule_version === 'number' && row.schedule_version >= 1
          ? row.schedule_version
          : 1,
      lastFiredOccurrence: row.last_fired_occurrence ?? null,
      priority: row.priority === 1 ? 1 : 0,
      sortOrder:
        typeof row.sort_order === 'number' && Number.isFinite(row.sort_order)
          ? row.sort_order
          : null,
      isDone: row.is_done === 1,
      doneAt: row.done_at ?? null,
      notifiedAt: row.notified_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by || ''
    }
  }

  public listReminders(options?: ReminderListOptions): ReminderItem[] {
    const includeDone = options?.includeDone ?? true
    const scheduledOnly = options?.scheduledOnly ?? false
    const includeUnscheduled = options?.includeUnscheduled ?? false
    const excludePaused = options?.excludePaused ?? false
    const dueBefore =
      typeof options?.dueBefore === 'number' && Number.isFinite(options.dueBefore)
        ? Math.floor(options.dueBefore)
        : null
    const limit = Math.max(1, Math.min(500, Math.floor(options?.limit ?? 500)))
    const clauses: string[] = ['is_deleted = 0']
    const params: unknown[] = []
    if (!includeDone) clauses.push('is_done = 0')
    if (excludePaused) clauses.push('is_paused = 0')
    if (scheduledOnly) {
      clauses.push('remind_at IS NOT NULL')
      if (dueBefore !== null) {
        clauses.push('remind_at < ?')
        params.push(dueBefore)
      }
    } else if (dueBefore !== null) {
      if (includeUnscheduled) {
        clauses.push('(remind_at IS NULL OR remind_at < ?)')
      } else {
        clauses.push('remind_at IS NOT NULL AND remind_at < ?')
      }
      params.push(dueBefore)
    }
    params.push(limit)
    const rows = this.prep(
      `SELECT * FROM reminders
       WHERE ${clauses.join(' AND ')}
       ORDER BY
         is_done ASC,
         is_paused ASC,
         CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC,
         sort_order ASC,
         CASE WHEN remind_at IS NULL THEN 1 ELSE 0 END ASC,
         remind_at ASC,
         priority DESC,
         created_at DESC
       LIMIT ?`
    ).all(...params) as ReminderRow[]
    return rows.map((r) => this.mapReminderRow(r))
  }

  public getReminder(id: string): ReminderItem | null {
    const row = this.db
      .prepare(`SELECT * FROM reminders WHERE id = ? AND is_deleted = 0`)
      .get(id) as ReminderRow | undefined
    return row ? this.mapReminderRow(row) : null
  }

  public createReminder(input: ReminderCreateInput, nowMs = Date.now()): ReminderItem {
    const title = input.title.trim()
    if (!title) throw new Error('提醒标题不能为空')
    const id = ulid()
    const now = Math.floor(nowMs)
    const priority = input.priority === 1 ? 1 : 0
    const rawRemindAt =
      typeof input.remindAt === 'number' && Number.isFinite(input.remindAt)
        ? Math.floor(input.remindAt)
        : null

    let mode: ReminderMode = input.mode ?? (input.intervalMinutes ? 'interval' : rawRemindAt !== null ? 'scheduled' : 'todo')
    let remindAt: number | null = rawRemindAt
    let repeatRule: ReminderRepeatRule = 'none'
    let intervalMinutes: number | null = null
    let intervalDays: IntervalDaysRule = 'daily'
    let windowStartMin: number | null = null
    let windowEndMin: number | null = null
    let anchorAt: number | null = null

    if (mode === 'todo') {
      remindAt = null
    } else if (mode === 'scheduled') {
      if (remindAt === null) {
        mode = 'todo'
      } else {
        repeatRule = input.repeatRule || 'none'
      }
    } else if (mode === 'interval') {
      const validInterval = clampIntervalMinutes(input.intervalMinutes)
      if (!validInterval) throw new Error('间隔时间须为 1–1440 分钟的正整数')
      intervalMinutes = validInterval
      intervalDays = input.intervalDays === 'weekdays' ? 'weekdays' : 'daily'
      const rawStart = input.windowStartMin ?? null
      const rawEnd = input.windowEndMin ?? null
      if (!isValidWindowBounds(rawStart, rawEnd)) {
        throw new Error('提醒时段无效，结束时间必须晚于开始时间')
      }
      const norm = normalizeWindowBounds(rawStart, rawEnd)
      windowStartMin = norm.windowStartMin
      windowEndMin = norm.windowEndMin
      const rawAnchor =
        typeof input.anchorAt === 'number' && Number.isFinite(input.anchorAt)
          ? Math.floor(input.anchorAt)
          : remindAt ?? now + validInterval * 60_000
      const computedFirst = computeNextIntervalOccurrence(
        {
          intervalMinutes: validInterval,
          daysRule: intervalDays,
          windowStartMin,
          windowEndMin,
          anchorAt: rawAnchor
        },
        rawAnchor,
        { inclusive: true }
      )
      if (computedFirst === null) {
        throw new Error('当前间隔规则无法找到有效提醒时间，请调整时段或生效日期')
      }
      anchorAt = rawAnchor
      remindAt = computedFirst
    }

    this.db
      .prepare(
        `INSERT INTO reminders (
          id, title, detail, note_id, mode, remind_at, repeat_rule,
          interval_minutes, interval_days, window_start_min, window_end_min, anchor_at,
          is_paused, snooze_until, snooze_for_occurrence, schedule_version, last_fired_occurrence,
          priority, is_done, done_at, notified_at, is_deleted, created_at, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 1, NULL, ?, 0, NULL, NULL, 0, ?, ?, ?)`
      )
      .run(
        id,
        title,
        (input.detail || '').trim(),
        input.noteId ?? null,
        mode,
        remindAt,
        repeatRule,
        intervalMinutes,
        intervalDays,
        windowStartMin,
        windowEndMin,
        anchorAt,
        priority,
        now,
        now,
        this.deviceName
      )

    this.bumpDataVersion()
    return this.getReminder(id)!
  }

  public updateReminder(id: string, patch: ReminderUpdatePatch, nowMs = Date.now()): ReminderItem {
    const existing = this.db
      .prepare(`SELECT * FROM reminders WHERE id = ? AND is_deleted = 0`)
      .get(id) as ReminderRow | undefined
    if (!existing) throw new Error('未找到该提醒事项')

    const now = Math.floor(nowMs)
    const existingMode = inferReminderMode({
      mode: existing.mode,
      remindAt: existing.remind_at,
      intervalMinutes: existing.interval_minutes
    })

    const title = patch.title !== undefined ? patch.title.trim() || existing.title : existing.title
    const detail = patch.detail !== undefined ? patch.detail.trim() : existing.detail
    const noteId = patch.noteId !== undefined ? patch.noteId : existing.note_id
    const priority = patch.priority !== undefined ? (patch.priority === 1 ? 1 : 0) : existing.priority

    let nextMode: ReminderMode = patch.mode ?? existingMode
    let remindAt: number | null =
      patch.remindAt !== undefined ? patch.remindAt : existing.remind_at
    let repeatRule: ReminderRepeatRule =
      (patch.repeatRule !== undefined ? patch.repeatRule : (existing.repeat_rule as ReminderRepeatRule)) || 'none'
    let intervalMinutes: number | null =
      patch.intervalMinutes !== undefined ? patch.intervalMinutes : existing.interval_minutes
    let intervalDays: IntervalDaysRule =
      patch.intervalDays !== undefined
        ? patch.intervalDays
        : existing.interval_days === 'weekdays'
          ? 'weekdays'
          : 'daily'
    let windowStartMin: number | null =
      patch.windowStartMin !== undefined ? patch.windowStartMin : existing.window_start_min
    let windowEndMin: number | null =
      patch.windowEndMin !== undefined ? patch.windowEndMin : existing.window_end_min
    let anchorAt: number | null =
      patch.anchorAt !== undefined ? patch.anchorAt : existing.anchor_at
    let isPaused: number =
      patch.isPaused !== undefined ? (patch.isPaused ? 1 : 0) : existing.is_paused

    // Mode-specific cleanup & schedule normalization
    const scheduleFieldsTouched =
      patch.mode !== undefined ||
      patch.remindAt !== undefined ||
      patch.repeatRule !== undefined ||
      patch.intervalMinutes !== undefined ||
      patch.intervalDays !== undefined ||
      patch.windowStartMin !== undefined ||
      patch.windowEndMin !== undefined ||
      patch.anchorAt !== undefined ||
      patch.isPaused !== undefined

    if (nextMode === 'todo') {
      remindAt = null
      repeatRule = 'none'
      intervalMinutes = null
      windowStartMin = null
      windowEndMin = null
      anchorAt = null
      isPaused = 0
    } else if (nextMode === 'scheduled') {
      if (remindAt === null) {
        nextMode = 'todo'
        repeatRule = 'none'
      }
      intervalMinutes = null
      windowStartMin = null
      windowEndMin = null
      anchorAt = null
      isPaused = 0
    } else if (nextMode === 'interval') {
      repeatRule = 'none'
      const validInterval = clampIntervalMinutes(intervalMinutes)
      if (!validInterval) throw new Error('间隔时间须为 1–1440 分钟的正整数')
      intervalMinutes = validInterval
      if (!isValidWindowBounds(windowStartMin, windowEndMin)) {
        throw new Error('提醒时段无效，结束时间必须晚于开始时间')
      }
      const norm = normalizeWindowBounds(windowStartMin, windowEndMin)
      windowStartMin = norm.windowStartMin
      windowEndMin = norm.windowEndMin
      const baseAnchor =
        patch.anchorAt !== undefined && patch.anchorAt !== null
          ? Math.floor(patch.anchorAt)
          : patch.remindAt !== undefined && patch.remindAt !== null
            ? Math.floor(patch.remindAt)
            : anchorAt ?? remindAt ?? now + validInterval * 60_000
      anchorAt = baseAnchor
      if (scheduleFieldsTouched) {
        const refStart =
          patch.remindAt !== undefined && patch.remindAt !== null
            ? Math.floor(patch.remindAt)
            : Math.max(now, baseAnchor)
        const nextValid = computeNextIntervalOccurrence(
          {
            intervalMinutes: validInterval,
            daysRule: intervalDays,
            windowStartMin,
            windowEndMin,
            anchorAt: baseAnchor
          },
          refStart,
          { inclusive: true }
        )
        if (nextValid === null) {
          throw new Error('当前间隔规则无法找到有效提醒时间，请调整时段或生效日期')
        }
        remindAt = nextValid
      }
    }

    const isDone = patch.isDone !== undefined ? (patch.isDone ? 1 : 0) : existing.is_done
    const doneAt =
      patch.isDone !== undefined ? (patch.isDone ? now : null) : existing.done_at
    const notifiedAt =
      scheduleFieldsTouched || (patch.remindAt !== undefined && patch.remindAt !== existing.remind_at)
        ? null
        : existing.notified_at
    const snoozeUntil = scheduleFieldsTouched || isPaused === 1 || isDone === 1 ? null : existing.snooze_until
    const snoozeForOccurrence = snoozeUntil === null ? null : existing.snooze_for_occurrence
    const scheduleVersion =
      (existing.schedule_version || 1) + (scheduleFieldsTouched ? 1 : 0)

    this.db
      .prepare(
        `UPDATE reminders
         SET title = ?, detail = ?, note_id = ?, mode = ?, remind_at = ?, repeat_rule = ?,
             interval_minutes = ?, interval_days = ?, window_start_min = ?, window_end_min = ?, anchor_at = ?,
             is_paused = ?, snooze_until = ?, snooze_for_occurrence = ?, schedule_version = ?,
             priority = ?, is_done = ?, done_at = ?, notified_at = ?,
             updated_at = ?, updated_by = ?
         WHERE id = ?`
      )
      .run(
        title,
        detail,
        noteId,
        nextMode,
        remindAt,
        repeatRule,
        intervalMinutes,
        intervalDays,
        windowStartMin,
        windowEndMin,
        anchorAt,
        isPaused,
        snoozeUntil,
        snoozeForOccurrence,
        scheduleVersion,
        priority,
        isDone,
        doneAt,
        notifiedAt,
        now,
        this.deviceName,
        id
      )

    this.bumpDataVersion()
    return this.getReminder(id)!
  }

  public toggleReminderDone(id: string, done?: boolean, nowMs = Date.now()): ReminderItem {
    const existing = this.db
      .prepare(`SELECT * FROM reminders WHERE id = ? AND is_deleted = 0`)
      .get(id) as ReminderRow | undefined
    if (!existing) throw new Error('未找到该提醒事项')

    const now = Math.floor(nowMs)
    const nextDone = done !== undefined ? done : existing.is_done === 0
    const mode = inferReminderMode({
      mode: existing.mode,
      remindAt: existing.remind_at,
      intervalMinutes: existing.interval_minutes
    })

    // Interval reminders: checking off acknowledges the current occurrence and keeps future repeats running!
    if (nextDone && mode === 'interval' && existing.interval_minutes) {
      const anchor = existing.anchor_at ?? existing.remind_at ?? now
      const nextRemindAt =
        existing.remind_at !== null && existing.remind_at > now
          ? existing.remind_at
          : computeNextIntervalOccurrence(
              {
                intervalMinutes: existing.interval_minutes,
                daysRule: existing.interval_days === 'weekdays' ? 'weekdays' : 'daily',
                windowStartMin: existing.window_start_min,
                windowEndMin: existing.window_end_min,
                anchorAt: anchor
              },
              now,
              { inclusive: false }
            )
      this.db
        .prepare(
          `UPDATE reminders
           SET remind_at = ?, is_done = 0, done_at = ?, snooze_until = NULL, snooze_for_occurrence = NULL,
               notified_at = NULL, updated_at = ?, updated_by = ?
           WHERE id = ?`
        )
        .run(nextRemindAt, now, now, this.deviceName, id)
      this.bumpDataVersion()
      return this.getReminder(id)!
    }

    // Calendar recurring reminders roll forward cleanly to their next due timestamp
    if (
      nextDone &&
      existing.remind_at !== null &&
      (existing.repeat_rule === 'daily' ||
        existing.repeat_rule === 'weekdays' ||
        existing.repeat_rule === 'weekly')
    ) {
      const nextRemindAt = computeNextRemindAt(existing.remind_at, existing.repeat_rule, now)
      this.db
        .prepare(
          `UPDATE reminders
           SET remind_at = ?, is_done = 0, done_at = ?, notified_at = NULL,
               updated_at = ?, updated_by = ?
           WHERE id = ?`
        )
        .run(nextRemindAt, now, now, this.deviceName, id)
      this.bumpDataVersion()
      return this.getReminder(id)!
    }

    this.db
      .prepare(
        `UPDATE reminders
         SET is_done = ?, done_at = ?,
             notified_at = CASE WHEN ? = 0 THEN NULL ELSE notified_at END,
             snooze_until = CASE WHEN ? = 1 THEN NULL ELSE snooze_until END,
             snooze_for_occurrence = CASE WHEN ? = 1 THEN NULL ELSE snooze_for_occurrence END,
             updated_at = ?, updated_by = ?
         WHERE id = ?`
      )
      .run(
        nextDone ? 1 : 0,
        nextDone ? now : null,
        nextDone ? 1 : 0,
        nextDone ? 1 : 0,
        nextDone ? 1 : 0,
        now,
        this.deviceName,
        id
      )

    this.bumpDataVersion()
    return this.getReminder(id)!
  }

  /**
   * Acknowledges an occurrence from a floating alert or system notification,
   * rejecting stale clicks whose scheduleVersion or occurrenceAt no longer matches.
   */
  public completeReminderOccurrence(
    id: string,
    ctx?: ReminderActionContext,
    nowMs = Date.now()
  ): { applied: boolean; staleReason?: string; item: ReminderItem | null } {
    const existing = this.getReminder(id)
    if (!existing) return { applied: false, staleReason: '该提醒已删除或不存在', item: null }
    if (ctx?.scheduleVersion !== undefined && existing.scheduleVersion !== ctx.scheduleVersion) {
      return { applied: false, staleReason: '提醒计划已被修改，本次旧通知操作已忽略', item: existing }
    }
    if (
      existing.mode === 'interval' &&
      ctx?.occurrenceAt !== undefined &&
      existing.lastFiredOccurrence !== null &&
      ctx.occurrenceAt < existing.lastFiredOccurrence
    ) {
      return { applied: false, staleReason: '该通知已过期，已进入新一轮提醒周期', item: existing }
    }
    const updated = this.toggleReminderDone(id, true, nowMs)
    return { applied: true, item: updated }
  }

  public setReminderPaused(id: string, paused: boolean, nowMs = Date.now()): ReminderItem {
    const existing = this.getReminder(id)
    if (!existing) throw new Error('未找到该提醒事项')
    if (existing.mode !== 'interval') {
      throw new Error('仅间隔提醒支持暂停与恢复')
    }
    const now = Math.floor(nowMs)
    if (paused) {
      return this.updateReminder(id, { isPaused: true }, now)
    }
    const anchor = existing.anchorAt ?? existing.remindAt ?? now
    const nextAt = existing.intervalMinutes
      ? computeNextIntervalOccurrence(
          {
            intervalMinutes: existing.intervalMinutes,
            daysRule: existing.intervalDays,
            windowStartMin: existing.windowStartMin,
            windowEndMin: existing.windowEndMin,
            anchorAt: anchor
          },
          now,
          { inclusive: false }
        )
      : null
    if (nextAt === null) {
      throw new Error('无法计算下次有效提醒时间，请检查间隔与提醒时段设置')
    }
    return this.updateReminder(id, { isPaused: false, remindAt: nextAt, anchorAt: anchor }, now)
  }

  public stopIntervalReminder(id: string, nowMs = Date.now()): ReminderItem {
    const existing = this.getReminder(id)
    if (!existing) throw new Error('未找到该提醒事项')
    const now = Math.floor(nowMs)
    this.db
      .prepare(
        `UPDATE reminders
         SET is_done = 1, done_at = ?, is_paused = 0, snooze_until = NULL, snooze_for_occurrence = NULL,
             schedule_version = schedule_version + 1, updated_at = ?, updated_by = ?
         WHERE id = ?`
      )
      .run(now, now, this.deviceName, id)
    this.bumpDataVersion()
    return this.getReminder(id)!
  }

  public snoozeReminderWithResult(
    id: string,
    minutes: number,
    ctx?: ReminderActionContext,
    nowMs = Date.now()
  ): ReminderSnoozeResult {
    const existing = this.getReminder(id)
    if (!existing) throw new Error('未找到该提醒事项')
    if (ctx?.scheduleVersion !== undefined && existing.scheduleVersion !== ctx.scheduleVersion) {
      return {
        item: existing,
        mergedIntoNext: true,
        effectiveAt: existing.remindAt,
        message: '提醒计划已更新，本次旧通知延后已忽略'
      }
    }
    if (
      existing.mode === 'interval' &&
      ctx?.occurrenceAt !== undefined &&
      existing.lastFiredOccurrence !== null &&
      ctx.occurrenceAt < existing.lastFiredOccurrence
    ) {
      return {
        item: existing,
        mergedIntoNext: true,
        effectiveAt: existing.remindAt,
        message: '该通知已过期，请直接关注新一轮提醒'
      }
    }

    const now = Math.floor(nowMs)
    if (existing.mode === 'interval') {
      const target = computeIntervalSnoozeTarget(existing, minutes, now)
      this.db
        .prepare(
          `UPDATE reminders
           SET snooze_until = ?, snooze_for_occurrence = ?, is_done = 0, is_paused = 0
           WHERE id = ?`
        )
        .run(
          target.snoozeUntil,
          target.snoozeUntil !== null ? (ctx?.occurrenceAt ?? existing.lastFiredOccurrence ?? now) : null,
          id
        )
      return {
        item: this.getReminder(id)!,
        mergedIntoNext: target.mergedIntoNext,
        effectiveAt: target.effectiveAt,
        message: target.message
      }
    }

    const mins = Math.max(1, Math.min(60 * 24 * 30, Math.round(minutes)))
    const nextAt = now + mins * 60_000
    const updated = this.updateReminder(id, { remindAt: nextAt, isDone: false }, now)
    return {
      item: updated,
      mergedIntoNext: false,
      effectiveAt: nextAt,
      message: `将在 ${mins} 分钟后提醒`
    }
  }

  public snoozeReminder(id: string, minutes: number, nowMs = Date.now()): ReminderItem {
    return this.snoozeReminderWithResult(id, minutes, undefined, nowMs).item
  }

  public deleteReminder(id: string): boolean {
    return this.setReminderDeleted(id, true)
  }

  public restoreReminder(id: string): boolean {
    return this.setReminderDeleted(id, false)
  }

  public reorderReminders(orderedIds: string[], _nowMs?: number): number {
    const uniqueIds: string[] = []
    const seen = new Set<string>()
    for (const raw of orderedIds) {
      if (typeof raw !== 'string') continue
      const id = raw.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      uniqueIds.push(id)
    }
    if (uniqueIds.length === 0) return 0

    // updated_at/updated_by resolve business edits, including deletion, on older clients.
    // Moving a row must never advance those clocks.
    const updateStmt = this.db.prepare(
      `UPDATE reminders SET sort_order = ?
       WHERE id = ? AND is_deleted = 0 AND sort_order IS NOT ?`
    )
    return this.db.transaction(() => {
      let changed = 0
      for (let i = 0; i < uniqueIds.length; i++) {
        const nextOrder = (i + 1) * 10
        changed += updateStmt.run(nextOrder, uniqueIds[i], nextOrder).changes
      }
      if (changed > 0) this.bumpDataVersion()
      return changed
    })()
  }

  private setReminderDeleted(id: string, deleted: boolean): boolean {
    const now = Date.now()
    const info = this.prep(
      `UPDATE reminders SET is_deleted = ?, updated_at = ?, updated_by = ? WHERE id = ? AND is_deleted = ?`
    ).run(deleted ? 1 : 0, now, this.deviceName, id, deleted ? 0 : 1)
    if (info.changes > 0) {
      this.bumpDataVersion()
      return true
    }
    return false
  }

  public getNextDueReminderAt(): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(trigger_at) AS next_at FROM (
           SELECT remind_at AS trigger_at
           FROM reminders
           WHERE is_deleted = 0 AND is_done = 0 AND is_paused = 0 AND remind_at IS NOT NULL
             AND (mode = 'interval' OR notified_at IS NULL)
           UNION ALL
           SELECT snooze_until AS trigger_at
           FROM reminders
           WHERE is_deleted = 0 AND is_done = 0 AND is_paused = 0 AND snooze_until IS NOT NULL
         )`
      )
      .get() as { next_at: number | null } | undefined
    return row?.next_at ?? null
  }

  public claimDueReminders(nowMs: number): ReminderItem[] {
    const now = Math.floor(nowMs)

    // 1. Standard non-interval scheduled reminders (unchanged semantics)
    const standardRows = this.db
      .prepare(
        `SELECT * FROM reminders
         WHERE is_deleted = 0 AND is_done = 0 AND is_paused = 0
           AND mode != 'interval' AND remind_at IS NOT NULL
           AND remind_at <= ? AND notified_at IS NULL
         ORDER BY remind_at ASC
         LIMIT 20`
      )
      .all(now) as ReminderRow[]

    // 2. Active interval reminders with due regular slot OR due one-off snooze
    const intervalRows = this.db
      .prepare(
        `SELECT * FROM reminders
         WHERE is_deleted = 0 AND is_done = 0 AND is_paused = 0
           AND mode = 'interval' AND interval_minutes IS NOT NULL
           AND (
             (snooze_until IS NOT NULL AND snooze_until <= ?)
             OR (remind_at IS NOT NULL AND remind_at <= ?)
           )
         ORDER BY COALESCE(MIN(snooze_until, remind_at), snooze_until, remind_at) ASC
         LIMIT 20`
      )
      .all(now, now) as ReminderRow[]

    if (standardRows.length === 0 && intervalRows.length === 0) return []

    const firedSnapshots: ReminderItem[] = []

    const tx = this.db.transaction(() => {
      if (standardRows.length > 0) {
        const stmtStd = this.db.prepare(
          `UPDATE reminders SET notified_at = ?, updated_at = ? WHERE id = ?`
        )
        for (const r of standardRows) {
          stmtStd.run(now, now, r.id)
          firedSnapshots.push(this.mapReminderRow({ ...r, notified_at: now, updated_at: now }))
        }
      }

      if (intervalRows.length > 0) {
        // Notice: delivery advancement does NOT overwrite updated_at or schedule_version,
        // so local timer ticks never clobber another device's concurrent plan edits during Git sync!
        const stmtAdvance = this.db.prepare(
          `UPDATE reminders
           SET remind_at = ?, snooze_until = ?, snooze_for_occurrence = ?,
               notified_at = ?, last_fired_occurrence = ?
           WHERE id = ?`
        )

        for (const r of intervalRows) {
          const intervalMinutes = r.interval_minutes!
          const intervalDays: IntervalDaysRule = r.interval_days === 'weekdays' ? 'weekdays' : 'daily'
          const anchorAt = r.anchor_at ?? r.remind_at ?? now
          const snoozeDue = r.snooze_until !== null && r.snooze_until <= now
          const regularDue = r.remind_at !== null && r.remind_at <= now

          let nextRemindAt = r.remind_at
          let nextSnoozeUntil = r.snooze_until
          let nextSnoozeFor = r.snooze_for_occurrence
          let nextLastFired = r.last_fired_occurrence
          let firedOccurrence: number | null = null

          if (regularDue && r.remind_at !== null) {
            const evalRes = evaluateIntervalDueState(
              {
                intervalMinutes,
                daysRule: intervalDays,
                windowStartMin: r.window_start_min,
                windowEndMin: r.window_end_min,
                anchorAt
              },
              r.remind_at,
              now
            )
            nextRemindAt = evalRes.nextRemindAt
            if (evalRes.fireOccurrence !== null && evalRes.fireOccurrence !== r.last_fired_occurrence) {
              firedOccurrence = evalRes.fireOccurrence
              nextLastFired = evalRes.fireOccurrence
            }
            // If a regular slot fired, discard any stale snooze from an earlier occurrence
            if (snoozeDue) {
              nextSnoozeUntil = null
              nextSnoozeFor = null
            }
          } else if (snoozeDue && r.snooze_until !== null) {
            // One-off snooze fires WITHOUT altering remind_at or anchor_at!
            firedOccurrence = r.snooze_for_occurrence ?? r.snooze_until
            nextSnoozeUntil = null
            nextSnoozeFor = null
          }

          stmtAdvance.run(
            nextRemindAt,
            nextSnoozeUntil,
            nextSnoozeFor,
            firedOccurrence !== null ? now : r.notified_at,
            nextLastFired,
            r.id
          )

          if (firedOccurrence !== null) {
            firedSnapshots.push(
              this.mapReminderRow({
                ...r,
                remind_at: firedOccurrence,
                notified_at: now,
                last_fired_occurrence: nextLastFired,
                snooze_until: nextSnoozeUntil,
                snooze_for_occurrence: nextSnoozeFor
              })
            )
          }
        }
      }
    })

    tx()
    return firedSnapshots
  }

  public getReminderBadgeCounts(nowMs = Date.now()): {
    pendingCount: number
    dueCount: number
    completedTodayCount: number
  } {
    const d = new Date(nowMs)
    const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const startOfTomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()

    const row = this.prep(
        `SELECT
           SUM(CASE WHEN is_done = 0 THEN 1 ELSE 0 END) AS pending_count,
           SUM(CASE WHEN is_done = 0 AND is_paused = 0 AND remind_at IS NOT NULL AND remind_at <= ? THEN 1 ELSE 0 END) AS due_count,
           SUM(CASE WHEN done_at IS NOT NULL AND done_at >= ? AND done_at < ? THEN 1 ELSE 0 END) AS done_today
         FROM reminders
         WHERE is_deleted = 0`
      )
      .get(nowMs, startOfDay, startOfTomorrow) as
      | { pending_count: number | null; due_count: number | null; done_today: number | null }
      | undefined

    return {
      pendingCount: row?.pending_count ?? 0,
      dueCount: row?.due_count ?? 0,
      completedTodayCount: row?.done_today ?? 0
    }
  }

  private ensureDailyFolder(): Folder {
    const existing = this.db
      .prepare(
        `SELECT * FROM folders WHERE name = '日常日记' AND parent_id IS NULL AND is_deleted = 0 LIMIT 1`
      )
      .get() as FolderRow | undefined
    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        parentId: existing.parent_id,
        sortOrder: existing.sort_order,
        isDeleted: existing.is_deleted === 1,
        createdAt: existing.created_at,
        updatedAt: existing.updated_at,
        updatedBy: existing.updated_by
      }
    }
    return this.createFolder('日常日记', null)
  }

  private findDailyNoteRow(dateKey: string): NoteRow | undefined {
    const standardTitle = formatDailyNoteTitle(dateKey)
    // Prefer notes explicitly inside the 日常日记 folder or tagged 日记 so unrelated docs like
    // "2026-12-14 上线记录" never hijack today's diary or pollute Widget memos.
    const taggedOrFolderRow = this.db
      .prepare(
        `SELECT n.* FROM notes n
         LEFT JOIN folders f ON f.id = n.folder_id AND f.is_deleted = 0
         WHERE n.is_deleted = 0
           AND (n.title = ? OR n.title = ? OR n.title LIKE ?)
           AND (
             f.name = '日常日记'
             OR EXISTS (
               SELECT 1 FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.is_deleted = 0
               WHERE nt.note_id = n.id AND nt.is_deleted = 0 AND t.name = '日记'
             )
           )
         ORDER BY
           CASE WHEN n.title = ? OR n.title = ? THEN 0 ELSE 1 END ASC,
           n.updated_at DESC
         LIMIT 1`
      )
      .get(dateKey, standardTitle, `${dateKey} %`, standardTitle, dateKey) as NoteRow | undefined
    if (taggedOrFolderRow) return taggedOrFolderRow

    // Fallback: match exact daily note title even if the user moved it out of 日常日记
    return this.db
      .prepare(
        `SELECT * FROM notes
         WHERE is_deleted = 0 AND (title = ? OR title = ?)
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .get(standardTitle, dateKey) as NoteRow | undefined
  }

  public openOrCreateDailyNote(dateKey?: string): { note: Note; created: boolean } {
    const targetKey = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : formatLocalDateKey(Date.now())
    const existingRow = this.findDailyNoteRow(targetKey)
    if (existingRow) {
      return { note: this.getNote(existingRow.id)!, created: false }
    }

    const folder = this.ensureDailyFolder()
    const title = formatDailyNoteTitle(targetKey)
    const template = [
      '## 今日计划',
      '',
      '- [ ] ',
      '',
      '## 闪念记录',
      '',
      '',
      '## 日终小结',
      '',
      ''
    ].join('\n')

    const created = this.createNote({
      folderId: folder.id,
      title,
      contentMd: template
    })
    try {
      const tag = this.createOrGetTag('日记')
      this.addTagToNote(created.id, tag.id)
    } catch {
      // ignore tag error
    }
    return { note: this.getNote(created.id)!, created: true }
  }

  public appendDailyMemo(
    text: string,
    dateKey?: string
  ): { note: Note; memo: DailyMemoEntry; createdNote: boolean } {
    const cleaned = text.trim()
    if (!cleaned) throw new Error('速记内容不能为空')

    const { note, created } = this.openOrCreateDailyNote(dateKey)
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`
    const formattedLine = `- **${time}** ${cleaned.replace(/\r?\n/g, '\n  ')}`

    const nextContent = insertMemoIntoDailyMarkdown(note.contentMd, formattedLine)
    const updated = this.updateNote(note.id, { contentMd: nextContent })
    return {
      note: updated,
      memo: { time, text: cleaned },
      createdNote: created
    }
  }

  public reorderDailyMemos(
    orderedDisplayIndices: number[],
    dateKey?: string,
    expected?: DailySummary['memoSource']
  ): { note: Note; memos: DailyMemoEntry[]; changed: boolean } | null {
    const targetKey =
      dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : formatLocalDateKey(Date.now())
    const row = this.findDailyNoteRow(targetKey)
    if (expected && (
      !row || row.id !== expected.id || row.content_hash !== expected.contentHash ||
      sha256String(`${row.title}\n${row.content_md}`) !== expected.contentHash
    )) {
      throw new Error('日记内容已变化，请刷新后再调整闪念顺序')
    }
    if (!row) return null
    const rewritten = reorderDailyMemosInMarkdown(row.content_md || '', orderedDisplayIndices)
    if (!rewritten.changed) {
      const existing = this.getNote(row.id)
      if (!existing) return null
      return {
        note: existing,
        memos: parseDailyMemos(existing.contentMd),
        changed: false
      }
    }
    const updated = this.updateNote(row.id, { contentMd: rewritten.content })
    return {
      note: updated,
      memos: parseDailyMemos(updated.contentMd),
      changed: true
    }
  }

  public findDailyNoteId(dateKey?: string): string | null {
    const targetKey = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : formatLocalDateKey(Date.now())
    return this.findDailyNoteRow(targetKey)?.id ?? null
  }

  public getDailySummary(dateKey?: string, includeLockedMemos = false): DailySummary {
    const targetKey = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : formatLocalDateKey(Date.now())
    const title = formatDailyNoteTitle(targetKey)
    const row = this.findDailyNoteRow(targetKey)
    const memos = row && (!row.is_locked || includeLockedMemos) ? parseDailyMemos(row.content_md) : []
    const counts = this.getReminderBadgeCounts()

    return {
      dateKey: targetKey,
      title: row?.title || title,
      noteId: row?.id ?? null,
      memoSource: row && memos.length > 0 ? { id: row.id, contentHash: row.content_hash } : undefined,
      memos,
      ...counts
    }
  }

  // ==================== Writing Insights, Cross-Note Tasks & Custom Templates ====================

  public getWritingInsights(days = 112): VaultInsights {
    const clampedDays = Math.max(28, Math.min(365, Math.round(days)))
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const windowStart = todayStart - (clampedDays - 1) * 86_400_000
    const weekStart = todayStart - 6 * 86_400_000

    const noteRows = this.db
      .prepare(
        `SELECT id, title, word_count, created_at, updated_at, folder_id
         FROM notes
         WHERE is_deleted = 0`
      )
      .all() as Array<{
      id: string
      title: string
      word_count: number
      created_at: number
      updated_at: number
      folder_id: string | null
    }>

    const dayBuckets = new Map<
      string,
      { count: number; words: number; noteMap: Map<string, HeatmapDayNoteRef> }
    >()
    const ensureBucket = (key: string) => {
      let b = dayBuckets.get(key)
      if (!b) {
        b = { count: 0, words: 0, noteMap: new Map() }
        dayBuckets.set(key, b)
      }
      return b
    }

    let totalWords = 0
    let wordsThisWeek = 0
    let notesThisWeek = 0
    let uncategorizedCount = 0
    const noteLookup = new Map<string, { title: string; wordCount: number }>()

    for (const r of noteRows) {
      totalWords += r.word_count || 0
      if (!r.folder_id) uncategorizedCount++
      noteLookup.set(r.id, { title: r.title, wordCount: r.word_count || 0 })

      if (r.updated_at >= weekStart) {
        notesThisWeek++
        wordsThisWeek += r.word_count || 0
      }

      if (r.updated_at >= windowStart) {
        const key = formatLocalDateKey(r.updated_at)
        const b = ensureBucket(key)
        b.count++
        b.words += r.word_count || 0
        if (!b.noteMap.has(r.id) && b.noteMap.size < 8) {
          b.noteMap.set(r.id, { id: r.id, title: r.title, wordCount: r.word_count || 0 })
        }
      }
      if (r.created_at >= windowStart) {
        const createdKey = formatLocalDateKey(r.created_at)
        const updatedKey = formatLocalDateKey(r.updated_at)
        if (createdKey !== updatedKey) {
          const b = ensureBucket(createdKey)
          b.count++
          if (!b.noteMap.has(r.id) && b.noteMap.size < 8) {
            b.noteMap.set(r.id, { id: r.id, title: r.title, wordCount: r.word_count || 0 })
          }
        }
      }
    }

    // Also include historical version snapshots within window (stored in local historyDb)
    const versionRows = this.historyDb
      .prepare(
        `SELECT note_id, created_at FROM note_versions WHERE created_at >= ? ORDER BY created_at DESC LIMIT 2000`
      )
      .all(windowStart) as Array<{ note_id: string; created_at: number }>

    for (const v of versionRows) {
      const info = noteLookup.get(v.note_id)
      if (!info) continue
      const key = formatLocalDateKey(v.created_at)
      const b = ensureBucket(key)
      if (!b.noteMap.has(v.note_id)) {
        b.count++
        if (b.noteMap.size < 8) {
          b.noteMap.set(v.note_id, {
            id: v.note_id,
            title: info.title,
            wordCount: info.wordCount
          })
        }
      }
    }

    const heatmap: HeatmapDay[] = []
    let activeDays = 0
    let longestStreak = 0
    let runningStreak = 0

    for (let i = 0; i < clampedDays; i++) {
      const ts = windowStart + i * 86_400_000
      const dateKey = formatLocalDateKey(ts)
      const b = dayBuckets.get(dateKey)
      const count = b?.count ?? 0
      if (count > 0) {
        activeDays++
        runningStreak++
        if (runningStreak > longestStreak) longestStreak = runningStreak
      } else {
        runningStreak = 0
      }
      heatmap.push({
        dateKey,
        count,
        words: b?.words ?? 0,
        notes: b ? Array.from(b.noteMap.values()) : []
      })
    }

    // Current streak counts backward from today (or yesterday if user hasn't written yet today)
    let currentStreak = 0
    let idx = heatmap.length - 1
    if (idx >= 0 && heatmap[idx].count === 0) {
      idx--
    }
    while (idx >= 0 && heatmap[idx].count > 0) {
      currentStreak++
      idx--
    }

    const topTags = this.listTags()
      .filter((t) => (t.noteCount ?? 0) > 0)
      .sort((a, b) => (b.noteCount ?? 0) - (a.noteCount ?? 0))
      .slice(0, 12)
      .map((t) => ({ id: t.id, name: t.name, count: t.noteCount ?? 0 }))

    return {
      totalNotes: noteRows.length,
      totalWords,
      activeDays,
      currentStreak,
      longestStreak,
      wordsThisWeek,
      notesThisWeek,
      uncategorizedCount,
      heatmap,
      topTags
    }
  }

  public listNoteTasks(options?: {
    includeDone?: boolean
    limit?: number
    scope?: 'all' | 'today-daily'
    excludeNoteIds?: string[]
  }): NoteTaskItem[] {
    const includeDone = options?.includeDone ?? false
    const limit = Math.max(1, Math.min(500, options?.limit ?? 300))
    const scope = options?.scope ?? 'all'
    const excludedIds = new Set(
      (options?.excludeNoteIds ?? []).filter((id): id is string => typeof id === 'string' && id.length > 0)
    )

    const collectFromNote = (
      row: { id: string; title: string; folder_id: string | null; content_md: string; updated_at: number },
      tasks: NoteTaskItem[]
    ): boolean => {
      if (excludedIds.has(row.id)) return false
      const lines = (row.content_md || '').split('\n')
      let fenceChar: '`' | '~' | null = null
      let fenceLen = 0
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim()
        const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
        if (fenceMatch) {
          const ch = fenceMatch[1][0] as '`' | '~'
          const len = fenceMatch[1].length
          const rest = fenceMatch[2].trim()
          if (fenceChar === null) {
            fenceChar = ch
            fenceLen = len
            continue
          }
          if (ch === fenceChar && len >= fenceLen && rest === '') {
            fenceChar = null
            fenceLen = 0
            continue
          }
        }
        if (fenceChar !== null) continue
        const m = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed)
        if (!m) continue
        const checked = m[1].toLowerCase() === 'x'
        if (!includeDone && checked) continue
        tasks.push({
          noteId: row.id,
          noteTitle: row.title,
          folderId: row.folder_id,
          lineIndex: i,
          text: m[2].trim(),
          checked,
          updatedAt: row.updated_at
        })
        if (tasks.length >= limit) return true
      }
      return false
    }

    const tasks: NoteTaskItem[] = []

    if (scope === 'today-daily') {
      const todayRow = this.findDailyNoteRow(formatLocalDateKey(Date.now()))
      if (!todayRow || todayRow.is_locked) return []
      collectFromNote(todayRow, tasks)
      return tasks
    }

    // Automatically exclude custom templates (我的模板 / #模板) and seeded welcome guide note
    // so instructional/template checkboxes never leak into active todo lists.
    const sql = includeDone
      ? `SELECT n.id, n.title, n.folder_id, n.content_md, n.updated_at FROM notes n
         LEFT JOIN folders f ON f.id = n.folder_id AND f.is_deleted = 0
         WHERE n.is_deleted = 0 AND n.is_locked = 0
           AND COALESCE(f.name, '') != '我的模板'
           AND NOT (n.title = '欢迎使用 MarkVault' AND COALESCE(f.name, '') = '快速开始')
           AND NOT EXISTS (
             SELECT 1 FROM note_tags nt
             JOIN tags t ON t.id = nt.tag_id AND t.is_deleted = 0
             WHERE nt.note_id = n.id AND nt.is_deleted = 0 AND t.name = '模板'
           )
           AND (n.content_md LIKE '%- [ ] %' OR n.content_md LIKE '%- [x] %' OR n.content_md LIKE '%- [X] %' OR n.content_md LIKE '%* [ ] %' OR n.content_md LIKE '%* [x] %')
         ORDER BY n.updated_at DESC LIMIT 200`
      : `SELECT n.id, n.title, n.folder_id, n.content_md, n.updated_at FROM notes n
         LEFT JOIN folders f ON f.id = n.folder_id AND f.is_deleted = 0
         WHERE n.is_deleted = 0 AND n.is_locked = 0
           AND COALESCE(f.name, '') != '我的模板'
           AND NOT (n.title = '欢迎使用 MarkVault' AND COALESCE(f.name, '') = '快速开始')
           AND NOT EXISTS (
             SELECT 1 FROM note_tags nt
             JOIN tags t ON t.id = nt.tag_id AND t.is_deleted = 0
             WHERE nt.note_id = n.id AND nt.is_deleted = 0 AND t.name = '模板'
           )
           AND (n.content_md LIKE '%- [ ] %' OR n.content_md LIKE '%* [ ] %')
         ORDER BY n.updated_at DESC LIMIT 200`

    // Stream row-by-row via iterate() and stop immediately once `limit` tasks are collected
    for (const row of this.prep(sql).iterate() as Iterable<{
      id: string
      title: string
      folder_id: string | null
      content_md: string
      updated_at: number
    }>) {
      if (collectFromNote(row, tasks)) return tasks
    }
    return tasks
  }

  /**
   * Returns IDs of active notes containing at least one real (non-fenced) unfinished Markdown checkbox.
   * Replaces renderer-side full-vault getNote() IPC loops for QuickSearch `is:task`.
   */
  public listNoteIdsWithUnfinishedTasks(): string[] {
    const sql = `SELECT id, content_md FROM notes
       WHERE is_deleted = 0 AND is_locked = 0
         AND instr(content_md, '[ ]') > 0
       ORDER BY updated_at DESC`
    const matchedIds: string[] = []
    for (const row of this.prep(sql).iterate() as Iterable<{ id: string; content_md: string }>) {
      const lines = (row.content_md || '').split('\n')
      let inFence = false
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim()
        if (/^(`{3,}|~{3,})/.test(trimmed)) {
          inFence = !inFence
          continue
        }
        if (inFence) continue
        if (/^(?:[-*+]|\d+\.)\s+\[ \](?:\s+|$)/.test(trimmed)) {
          matchedIds.push(row.id)
          break
        }
      }
    }
    return matchedIds
  }

  public toggleNoteTaskLine(noteId: string, lineIndex: number): Note | null {
    const note = this.getNote(noteId)
    if (!note || note.isDeleted) return null
    const lines = note.contentMd.split('\n')
    if (lineIndex < 0 || lineIndex >= lines.length) return null
    const target = lines[lineIndex]
    const replaced = target.replace(/^(\s*[-*]\s+\[)([ xX])(\]\s+)/, (_m, p1, box, p3) => {
      const nextBox = box.toLowerCase() === 'x' ? ' ' : 'x'
      return `${p1}${nextBox}${p3}`
    })
    if (replaced === target) return null
    lines[lineIndex] = replaced
    return this.updateNote(noteId, { contentMd: lines.join('\n') })
  }

  public listCustomTemplates(): Note[] {
    const rows = this.prep(
      `SELECT DISTINCT n.*
       FROM notes n
       LEFT JOIN note_tags nt ON nt.note_id = n.id AND nt.is_deleted = 0
       LEFT JOIN tags t ON t.id = nt.tag_id AND t.is_deleted = 0
       LEFT JOIN folders f ON f.id = n.folder_id AND f.is_deleted = 0
       WHERE n.is_deleted = 0 AND n.is_locked = 0 AND COALESCE(n.note_kind, 'standard') = 'standard'
         AND (t.name = '模板' OR f.name = '我的模板')
       ORDER BY n.updated_at DESC
       LIMIT 30`
    ).all() as NoteRow[]

    if (rows.length === 0) return []
    const tagsMap = this.getTagsMapForNotes(rows.map((r) => r.id))
    return rows.map((row) => this.mapNote(row, tagsMap.get(row.id) || []))
  }

  public saveNoteAsTemplate(noteId: string): Note {
    const source = this.getNote(noteId)
    if (!source) {
      throw new Error('源笔记不存在，无法保存为模板')
    }
    if (source.isLocked || source.noteKind === 'secret') {
      throw new Error('密码文档与已加锁笔记的正文受隐私保护，不能存为普通模板')
    }
    return this.saveSnippetAsTemplate(
      source.title.replace(/^\[模板\]\s*/, '').trim() || '自定义模板',
      source.contentMd
    )
  }

  public saveSnippetAsTemplate(name: string, contentMd: string, sourceNoteId?: string): Note {
    if (sourceNoteId) {
      const row = this.prep(`SELECT is_locked, COALESCE(note_kind, 'standard') AS note_kind FROM notes WHERE id = ?`).get(sourceNoteId) as
        | { is_locked: number; note_kind: string }
        | undefined
      if (row && (row.is_locked || row.note_kind === 'secret')) {
        throw new Error('密码文档与已加锁笔记的正文受隐私保护，不能存为普通片段')
      }
    }
    const cleanBody = contentMd.trim()
    if (!cleanBody) {
      throw new Error('片段内容为空，无法保存')
    }
    let folder = this.listFolders().find((f) => f.name === '我的模板' && f.parentId === null)
    if (!folder) {
      folder = this.createFolder('我的模板', null)
    }
    const cleanTitle = name.replace(/^\[模板\]\s*/, '').trim() || '常用片段'
    const created = this.createNote({
      title: cleanTitle,
      contentMd: cleanBody,
      folderId: folder.id
    })
    const tplTag = this.createOrGetTag('模板')
    this.addTagToNote(created.id, tplTag.id)
    return this.getNote(created.id) || created
  }

  // ==================== Note Privacy Lock (Apple-Notes style) ====================

  public getNoteLockFlag(noteId: string): boolean {
    const row = this.prep(`SELECT is_locked FROM notes WHERE id = ?`).get(noteId) as
      | { is_locked: number }
      | undefined
    return Boolean(row?.is_locked)
  }

  public hasLockPassword(): boolean {
    const stored = this.getMeta('note_lock_hash')
    return Boolean(stored && stored.startsWith('scrypt$'))
  }

  public getLockStatus(sessionUnlocked: boolean): NoteLockStatus {
    const hasPassword = this.hasLockPassword()
    const hint = (this.getMeta('note_lock_hint') || '').trim()
    const row = this.prep(
      `SELECT COUNT(*) AS cnt FROM notes WHERE is_deleted = 0 AND is_locked = 1`
    ).get() as { cnt: number }
    return {
      hasPassword,
      hint,
      sessionUnlocked: hasPassword ? sessionUnlocked : false,
      lockedNoteCount: row?.cnt ?? 0
    }
  }

  public verifyLockPassword(password: string): boolean {
    const stored = this.getMeta('note_lock_hash')
    if (!stored) return false
    return verifyStoredLockPassword(password, stored)
  }

  public setLockPassword(password: string, hint = ''): void {
    const clean = password
    if (clean.length < 4) {
      throw new Error('密码至少需要 4 位字符')
    }
    const hash = hashLockPassword(clean)
    const tx = this.db.transaction(() => {
      this.setMeta('note_lock_hash', hash)
      this.setMeta('note_lock_hint', hint.trim().slice(0, 40))
      this.bumpDataVersion()
    })
    tx()
  }

  public changeLockPassword(oldPassword: string, newPassword: string, hint?: string): boolean {
    if (!this.verifyLockPassword(oldPassword)) return false
    if (newPassword.length < 4) {
      throw new Error('新密码至少需要 4 位字符')
    }
    const nextHash = hashLockPassword(newPassword)
    const tx = this.db.transaction(() => {
      this.setMeta('note_lock_hash', nextHash)
      if (hint !== undefined) {
        this.setMeta('note_lock_hint', hint.trim().slice(0, 40))
      }
      this.bumpDataVersion()
    })
    tx()
    return true
  }

  public clearLockPassword(password: string): { ok: boolean; unlockedNotes: number } {
    if (!this.verifyLockPassword(password)) {
      return { ok: false, unlockedNotes: 0 }
    }
    const now = Date.now()
    const lockedIds = (
      this.db.prepare(`SELECT id FROM notes WHERE is_locked = 1`).all() as Array<{ id: string }>
    ).map((r) => r.id)

    const tx = this.db.transaction(() => {
      if (lockedIds.length > 0) {
        this.db
          .prepare(`UPDATE notes SET is_locked = 0, updated_at = ?, updated_by = ? WHERE is_locked = 1`)
          .run(now, this.deviceName)
        this.enqueuePendingFtsInTx(lockedIds, now)
      }
      // Write empty tombstones with fresh updated_at so Git sync propagates password removal
      this.setMeta('note_lock_hash', '')
      this.setMeta('note_lock_hint', '')
      this.bumpDataVersion()
    })
    tx()

    if (lockedIds.length > 0) {
      this.syncPendingFtsAfterCommit(lockedIds.map((noteId) => ({ noteId, updatedAt: now })))
    }
    return { ok: true, unlockedNotes: lockedIds.length }
  }

  public setNoteLocked(noteId: string, locked: boolean): Note {
    if (locked && !this.hasLockPassword()) {
      throw new Error('请先设置笔记锁密码')
    }
    return this.updateNote(noteId, { isLocked: locked })
  }
}

function hashLockPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${derived}`
}

function verifyStoredLockPassword(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, salt, expectedHex] = parts
  if (!salt || !expectedHex) return false
  try {
    const expected = Buffer.from(expectedHex, 'hex')
    const actual = crypto.scryptSync(password, salt, expected.length)
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

interface ReminderRow {
  id: string
  title: string
  detail: string
  note_id: string | null
  mode: string
  remind_at: number | null
  repeat_rule: string
  interval_minutes: number | null
  interval_days: string
  window_start_min: number | null
  window_end_min: number | null
  anchor_at: number | null
  is_paused: number
  snooze_until: number | null
  snooze_for_occurrence: number | null
  schedule_version: number
  last_fired_occurrence: number | null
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

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function formatLocalDateKey(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function formatDailyNoteTitle(dateKey: string): string {
  const [y, m, day] = dateKey.split('-').map(Number)
  const d = new Date(y, (m || 1) - 1, day || 1)
  return `${dateKey} ${WEEKDAY_ZH[d.getDay()]}`
}

function computeNextRemindAt(
  baseMs: number,
  rule: 'daily' | 'weekdays' | 'weekly',
  nowMs: number
): number {
  const d = new Date(baseMs)
  const stepDays = rule === 'weekly' ? 7 : 1
  let guard = 0
  while (guard < 400) {
    d.setDate(d.getDate() + stepDays)
    guard++
    if (rule === 'weekdays') {
      const dow = d.getDay()
      if (dow === 0 || dow === 6) continue
    }
    if (d.getTime() > nowMs) {
      return d.getTime()
    }
  }
  return nowMs + 24 * 60 * 60 * 1000
}

function insertMemoIntoDailyMarkdown(md: string, bulletLine: string): string {
  const lines = md.split('\n')
  const headingIdx = lines.findIndex((l) => /^##\s+闪念记录\s*$/.test(l.trim()))
  if (headingIdx === -1) {
    const base = md.trimEnd()
    return base ? `${base}\n\n## 闪念记录\n\n${bulletLine}\n` : `## 闪念记录\n\n${bulletLine}\n`
  }

  let insertIdx = headingIdx + 1
  while (insertIdx < lines.length && !/^##\s+/.test(lines[insertIdx])) {
    insertIdx++
  }

  // Trim trailing blank lines inside the section before appending cleanly
  let pos = insertIdx
  while (pos > headingIdx + 1 && lines[pos - 1].trim() === '') {
    pos--
  }
  if (pos === headingIdx + 1) {
    lines.splice(pos, 0, '', bulletLine)
  } else {
    lines.splice(pos, 0, bulletLine)
  }
  return lines.join('\n')
}

interface ParsedDailyMemoBlock {
  time: string
  text: string
  start: number
  end: number
}

function memoFenceAfterLine(fence: string | null, trimmed: string): string | null {
  const match = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
  if (!match) return fence
  const [, marker, rest] = match
  if (fence) return marker.startsWith(fence) && !rest.trim() ? null : fence
  return marker[0] === '`' && rest.includes('`') ? null : marker
}

function parseDailyMemoBlocks(md: string): { blocks: ParsedDailyMemoBlock[]; incompleteFence: boolean } {
  // Preserve source offsets. Only the blocks themselves move, never the separators between them.
  const rawLines = md.split(/(?<=\n)/)
  const blocks: ParsedDailyMemoBlock[] = []
  let current: { time: string; lines: string[]; start: number; end: number } | undefined
  let hasMemoHeading = false
  let inMemoSection = true
  let outsideFence: string | null = null
  let memoFence: string | null = null
  let incompleteFence = false

  const flush = () => {
    if (current) {
      if (memoFence) incompleteFence = true
      memoFence = null
      blocks.push({
        time: current.time,
        text: current.lines.join('\n'),
        start: current.start,
        end: current.end
      })
      current = undefined
    }
  }

  let offset = 0
  for (const raw of rawLines) {
    const start = offset
    offset += raw.length
    const line = raw.replace(/\r?\n$/, '')
    const end = start + line.length
    const trimmed = line.trim()
    // appendDailyMemo indents every continuation by two spaces, including headings and fences.
    if (current && (line.startsWith('  ') || (memoFence && !trimmed))) {
      current.lines.push(line.slice(2))
      current.end = end
      memoFence = memoFenceAfterLine(memoFence, trimmed)
      continue
    }
    flush()
    const inFence = outsideFence !== null
    outsideFence = memoFenceAfterLine(outsideFence, trimmed)
    if (inFence || outsideFence) continue

    if (/^##\s+/.test(trimmed)) {
      const isMemoHeading = /^##\s+闪念记录\s*$/.test(trimmed)
      // Older diaries use bold timestamps without a section. Only a real heading supersedes them.
      if (isMemoHeading && !hasMemoHeading) {
        hasMemoHeading = true
        blocks.length = 0
        incompleteFence = false
      }
      inMemoSection = !hasMemoHeading || isMemoHeading
      continue
    }
    if (!inMemoSection) continue

    const re = hasMemoHeading
      ? /^[-*]\s+(?:\*\*)?(\d{2}:\d{2})(?:\*\*)?\s+(.+)$/
      : /^[-*]\s+\*\*(\d{2}:\d{2})\*\*\s+(.+)$/
    const m = re.exec(trimmed)
    if (m) {
      current = { time: m[1], lines: [m[2]], start, end }
      memoFence = memoFenceAfterLine(null, m[2])
    }
  }
  flush()
  return { blocks, incompleteFence }
}

function parseDailyMemos(md: string): DailyMemoEntry[] {
  return parseDailyMemoBlocks(md)
    .blocks.reverse()
    .map(({ time, text }) => ({ time, text }))
}

function reorderDailyMemosInMarkdown(
  md: string,
  orderedDisplayIndices: number[]
): { content: string; changed: boolean } {
  const { blocks, incompleteFence } = parseDailyMemoBlocks(md)
  const n = blocks.length
  if (n < 2 || orderedDisplayIndices.length !== n) {
    return { content: md, changed: false }
  }
  const seen = new Set<number>()
  let isIdentity = true
  for (let i = 0; i < n; i++) {
    const idx = orderedDisplayIndices[i]
    if (!Number.isInteger(idx) || idx < 0 || idx >= n || seen.has(idx)) {
      return { content: md, changed: false }
    }
    seen.add(idx)
    if (idx !== i) isIdentity = false
  }
  if (isIdentity) {
    return { content: md, changed: false }
  }
  if (incompleteFence) {
    throw new Error('闪念中的代码块不完整，请先在日记中检查缩进与结束标记')
  }

  const out: string[] = []
  let cursor = 0
  for (let r = 0; r < n; r++) {
    out.push(md.slice(cursor, blocks[r].start))
    const desiredDisplayIdx = orderedDisplayIndices[n - 1 - r]
    const desired = blocks[n - 1 - desiredDisplayIdx]
    out.push(md.slice(desired.start, desired.end))
    cursor = blocks[r].end
  }
  out.push(md.slice(cursor))
  const next = out.join('')
  return { content: next, changed: next !== md }
}

async function safeFileSize(filePath: string): Promise<number> {
  try {
    return (await fs.promises.stat(filePath)).size
  } catch {
    return 0
  }
}

async function dirSizeBytes(dirPath: string): Promise<number> {
  let total = 0
  const stack = [dirPath]
  const batchSize = 32
  while (stack.length > 0) {
    const current = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (let offset = 0; offset < entries.length; offset += batchSize) {
      const fileSizes = entries.slice(offset, offset + batchSize).flatMap((entry) => {
        const full = path.join(current, entry.name)
        if (entry.isDirectory()) stack.push(full)
        if (entry.isFile()) return [safeFileSize(full)]
        return []
      })
      if (fileSizes.length > 0) {
        for (const bytes of await Promise.all(fileSizes)) {
          total += bytes
        }
      }
    }
  }
  return total
}
