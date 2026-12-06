import fs from 'fs'
import path from 'path'
import os from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'
import type {
  CloneVaultParams,
  GitAuthType,
  GitConfig,
  MergeReport,
  SyncResult,
  SyncStatus
} from '../../shared/types'
import { VaultDatabase } from './database'
import { mergeSqliteDatabases } from './sqliteMerger'
import { VAULT_GITIGNORE_CONTENT } from './schema'

const execFileAsync = promisify(execFile)

interface GitExecOptions {
  cwd: string
  gitBin?: string
  remoteUrl?: string
  authType?: GitAuthType
  username?: string
  token?: string
  timeoutMs?: number
}

function buildAuthGitArgs(opts: GitExecOptions): string[] {
  const args: string[] = []
  if (
    opts.authType === 'https_token' &&
    opts.token &&
    opts.remoteUrl &&
    /^https?:\/\//i.test(opts.remoteUrl)
  ) {
    const user = opts.username?.trim() || 'oauth2'
    const basic = Buffer.from(`${user}:${opts.token}`, 'utf8').toString('base64')
    args.push('-c', 'credential.helper=', '-c', `http.extraheader=Authorization: Basic ${basic}`)
  }
  return args
}

function sanitizeGitError(err: unknown, token?: string): string {
  const raw =
    err && typeof err === 'object' && 'stderr' in err && typeof (err as { stderr: unknown }).stderr === 'string'
      ? (err as { stderr: string }).stderr.trim() || (err instanceof Error ? err.message : String(err))
      : err instanceof Error
        ? err.message
        : String(err)

  let safe = raw.replace(/Authorization:\s*Basic\s+[A-Za-z0-9+/=]+/gi, 'Authorization: Basic ***')
  if (token && token.length > 0) {
    safe = safe.split(token).join('***')
  }
  return safe
}

async function runGit(args: string[], opts: GitExecOptions, includeAuth = false): Promise<string> {
  const gitBin = opts.gitBin?.trim() || 'git'
  const finalArgs = includeAuth ? [...buildAuthGitArgs(opts), ...args] : args

  try {
    const { stdout } = await execFileAsync(gitBin, finalArgs, {
      cwd: opts.cwd,
      timeout: opts.timeoutMs ?? 60000,
      maxBuffer: 20 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        LC_ALL: 'C'
      }
    })
    return stdout
  } catch (err) {
    throw new Error(sanitizeGitError(err, opts.token))
  }
}

async function runGitBuffer(args: string[], opts: GitExecOptions): Promise<Buffer> {
  const gitBin = opts.gitBin?.trim() || 'git'
  const { stdout } = await execFileAsync(gitBin, args, {
    cwd: opts.cwd,
    timeout: opts.timeoutMs ?? 30000,
    maxBuffer: 256 * 1024 * 1024,
    encoding: 'buffer',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C'
    }
  })
  return stdout as unknown as Buffer
}

export async function testRemoteGitConnection(params: {
  remoteUrl: string
  authType: GitAuthType
  username?: string
  token?: string
  gitBinaryPath?: string
}): Promise<{ ok: boolean; message: string; branches: string[] }> {
  if (!params.remoteUrl.trim()) {
    return { ok: false, message: '请输入 Git 远程仓库地址', branches: [] }
  }
  const tmpDir = os.tmpdir()
  try {
    const out = await runGit(
      ['ls-remote', '--heads', params.remoteUrl.trim()],
      {
        cwd: tmpDir,
        gitBin: params.gitBinaryPath,
        remoteUrl: params.remoteUrl.trim(),
        authType: params.authType,
        username: params.username,
        token: params.token,
        timeoutMs: 20000
      },
      true
    )
    const branches = out
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split('\t')[1]?.replace('refs/heads/', '') || '')
      .filter(Boolean)

    return {
      ok: true,
      message:
        branches.length > 0
          ? `连接成功！检测到远端分支: ${branches.join(', ')}`
          : '连接成功！（这是一个全新的空仓库，首次同步将自动推送分支）',
      branches
    }
  } catch (err) {
    return {
      ok: false,
      message: `连接失败: ${err instanceof Error ? err.message : String(err)}`,
      branches: []
    }
  }
}

/**
 * Clone an existing MarkVault Git repository on a new Mac or Windows machine.
 */
export async function cloneVaultFromGit(params: CloneVaultParams): Promise<{ vaultPath: string }> {
  const targetDir = path.resolve(params.targetDir)
  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir).filter((n) => n !== '.DS_Store')
    if (entries.length > 0) {
      throw new Error('目标文件夹不为空，请选择一个空文件夹来恢复笔记仓库')
    }
  } else {
    fs.mkdirSync(targetDir, { recursive: true })
  }

  const parentDir = path.dirname(targetDir)
  const opts: GitExecOptions = {
    cwd: parentDir,
    gitBin: params.gitBinaryPath,
    remoteUrl: params.remoteUrl.trim(),
    authType: params.authType,
    username: params.username,
    token: params.token,
    timeoutMs: 120000
  }

  const branch = params.branch.trim() || 'main'
  try {
    await runGit(['clone', '--branch', branch, params.remoteUrl.trim(), targetDir], opts, true)
  } catch {
    // Fallback if specified branch doesn't exist yet (e.g. empty repo or master branch)
    await runGit(['clone', params.remoteUrl.trim(), targetDir], opts, true)
  }

  return { vaultPath: targetDir }
}

export class GitSyncService {
  private readonly db: VaultDatabase
  private getConfig: () => GitConfig
  private getToken: () => string
  private onStatusChange?: (status: SyncStatus) => void
  private onDatabaseReloaded?: () => void

  private syncing = false
  private intervalTimer: NodeJS.Timeout | null = null
  private debounceTimer: NodeJS.Timeout | null = null
  private lastSyncedAt: number | null = null
  private lastError: string | null = null

  constructor(params: {
    db: VaultDatabase
    getConfig: () => GitConfig
    getToken: () => string
    onStatusChange?: (status: SyncStatus) => void
    onDatabaseReloaded?: () => void
  }) {
    this.db = params.db
    this.getConfig = params.getConfig
    this.getToken = params.getToken
    this.onStatusChange = params.onStatusChange
    this.onDatabaseReloaded = params.onDatabaseReloaded

    // Initialize lastSyncedAt from local sync_logs if available
    const logs = this.db.listSyncLogs(1)
    if (logs.length > 0 && logs[0].status !== 'error') {
      this.lastSyncedAt = logs[0].syncedAt
    }
  }

  public startScheduler(): void {
    this.stopScheduler()
    const cfg = this.getConfig()
    if (!cfg.autoSyncEnabled) {
      this.emitStatus()
      return
    }
    const intervalMs = Math.max(1, cfg.syncIntervalMinutes) * 60 * 1000
    this.intervalTimer = setInterval(() => {
      void this.syncNow('scheduled')
    }, intervalMs)
    this.emitStatus()
  }

  public stopScheduler(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  /**
   * Called whenever notes/folders/tags/attachments are modified in the UI.
   * Schedules a debounced background sync if auto-sync is enabled.
   */
  public notifyLocalChange(): void {
    const cfg = this.getConfig()
    this.emitStatus()
    if (!cfg.autoSyncEnabled || !cfg.remoteUrl.trim()) return

    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    const delayMs = Math.max(10, cfg.debounceSeconds) * 1000
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.syncNow('debounced')
    }, delayMs)
  }

  public getStatus(): SyncStatus {
    const cfg = this.getConfig()
    const stats = this.db.getStats()
    const pendingChanges = this.db.hasUnsnapshottedChanges()

    if (this.syncing) {
      return {
        state: 'syncing',
        lastSyncedAt: this.lastSyncedAt,
        lastError: null,
        pendingChanges,
        conflictCount: stats.conflictCount,
        currentBranch: cfg.branch || 'main'
      }
    }
    if (!cfg.remoteUrl.trim()) {
      return {
        state: 'unconfigured',
        lastSyncedAt: this.lastSyncedAt,
        lastError: this.lastError,
        pendingChanges,
        conflictCount: stats.conflictCount,
        currentBranch: cfg.branch || 'main'
      }
    }
    if (this.lastError) {
      return {
        state: 'error',
        lastSyncedAt: this.lastSyncedAt,
        lastError: this.lastError,
        pendingChanges,
        conflictCount: stats.conflictCount,
        currentBranch: cfg.branch || 'main'
      }
    }
    if (pendingChanges) {
      return {
        state: 'pending',
        lastSyncedAt: this.lastSyncedAt,
        lastError: null,
        pendingChanges: true,
        conflictCount: stats.conflictCount,
        currentBranch: cfg.branch || 'main'
      }
    }
    return {
      state: this.lastSyncedAt ? 'synced' : 'idle',
      lastSyncedAt: this.lastSyncedAt,
      lastError: null,
      pendingChanges: false,
      conflictCount: stats.conflictCount,
      currentBranch: cfg.branch || 'main'
    }
  }

  private emitStatus(message?: string): void {
    if (!this.onStatusChange) return
    this.onStatusChange({ ...this.getStatus(), message })
  }

  private gitOpts(cfg: GitConfig, token: string): GitExecOptions {
    return {
      cwd: this.db.paths.root,
      gitBin: cfg.gitBinaryPath,
      remoteUrl: cfg.remoteUrl.trim(),
      authType: cfg.authType,
      username: cfg.username,
      token,
      timeoutMs: 90000
    }
  }

  private async ensureGitRepoInitialized(cfg: GitConfig, token: string): Promise<void> {
    const opts = this.gitOpts(cfg, token)
    const gitDir = path.join(this.db.paths.root, '.git')
    const branch = cfg.branch.trim() || 'main'

    if (!fs.existsSync(gitDir)) {
      await runGit(['init', '-b', branch], opts)
    }

    // Ensure repo-local user.name & user.email exist so commit never fails on a brand new computer
    const hasName = await runGit(['config', 'user.name'], opts).catch(() => '')
    if (!hasName.trim()) {
      await runGit(['config', 'user.name', this.db.deviceName || 'MarkVault'], opts)
    }
    const hasEmail = await runGit(['config', 'user.email'], opts).catch(() => '')
    if (!hasEmail.trim()) {
      await runGit(['config', 'user.email', 'markvault@local.note'], opts)
    }

    // Ensure .gitignore exists and excludes .local/
    if (!fs.existsSync(this.db.paths.gitignore)) {
      fs.writeFileSync(this.db.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')
    }

    // Sync origin remote URL if configured
    if (cfg.remoteUrl.trim()) {
      const currentRemote = await runGit(['remote', 'get-url', 'origin'], opts).catch(() => '')
      if (!currentRemote.trim()) {
        await runGit(['remote', 'add', 'origin', cfg.remoteUrl.trim()], opts)
      } else if (currentRemote.trim() !== cfg.remoteUrl.trim()) {
        await runGit(['remote', 'set-url', 'origin', cfg.remoteUrl.trim()], opts)
      }
    }
  }

  private async stageAndCommitLocal(cfg: GitConfig, token: string, commitMsg: string): Promise<boolean> {
    const opts = this.gitOpts(cfg, token)
    const pathsToAdd = ['data/notes.sqlite', '.gitignore']
    if (fs.existsSync(this.db.paths.assetsDir)) {
      pathsToAdd.push('assets')
    }
    if (cfg.mirrorExportsMd && fs.existsSync(this.db.paths.exportsDir)) {
      pathsToAdd.push('exports')
    }

    await runGit(['add', '-A', '--', ...pathsToAdd], opts)
    const status = await runGit(['status', '--porcelain'], opts)
    if (!status.trim()) {
      return false
    }
    await runGit(['commit', '-m', commitMsg], opts)
    return true
  }

  private async getCurrentHeadHash(opts: GitExecOptions): Promise<string | null> {
    try {
      return (await runGit(['rev-parse', '--short', 'HEAD'], opts)).trim() || null
    } catch {
      return null
    }
  }

  private async getCurrentBranchName(opts: GitExecOptions, fallback: string): Promise<string> {
    try {
      const b = (await runGit(['symbolic-ref', '--short', 'HEAD'], opts)).trim()
      return b || fallback
    } catch {
      return fallback
    }
  }

  /**
   * Core sync routine:
   * 1. Generates atomic VACUUM INTO snapshot of working.sqlite -> data/notes.sqlite
   * 2. Optionally mirrors readable Markdown to exports/
   * 3. Commits local changes
   * 4. Fetches remote; fast-forwards if behind, pushes if ahead, or runs 3-way SQLite Row-Level Auto-Merger if diverged!
   */
  public async syncNow(trigger: 'manual' | 'scheduled' | 'debounced' | 'quit' = 'manual'): Promise<SyncResult> {
    if (this.syncing) {
      return { ok: false, status: 'noop', message: '正在同步中，请稍候...' }
    }

    const cfg = this.getConfig()
    const token = this.getToken()
    const opts = this.gitOpts(cfg, token)
    const startedAt = Date.now()

    this.syncing = true
    this.lastError = null
    this.emitStatus('正在生成数据库快照并同步...')

    try {
      await this.ensureGitRepoInitialized(cfg, token)
      const branch = await this.getCurrentBranchName(opts, cfg.branch.trim() || 'main')

      // 1. Atomic VACUUM INTO snapshot only when data_version advanced (or file missing)
      const snap = this.db.createSnapshot(false)
      if (cfg.mirrorExportsMd && (snap.created || !fs.existsSync(this.db.paths.exportsDir))) {
        this.db.exportMirrorMarkdown()
      }

      // 2. Commit local changes if any
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
      const committedLocal = await this.stageAndCommitLocal(
        cfg,
        token,
        `sync(${this.db.deviceName}): ${stamp}`
      )

      // 3. If no remote configured yet, finish with local Git commit
      if (!cfg.remoteUrl.trim()) {
        const hash = await this.getCurrentHeadHash(opts)
        const durationMs = Date.now() - startedAt
        const message = committedLocal
          ? '已生成 SQLite 一致性快照并提交到本地 Git（未配置远程仓库）'
          : '本地无新增改动（未配置远程仓库）'
        if (committedLocal || trigger === 'manual') {
          this.db.addSyncLog({
            status: committedLocal ? 'success' : 'noop',
            commitHash: hash,
            message,
            durationMs
          })
        }
        this.lastSyncedAt = Date.now()
        this.syncing = false
        this.emitStatus(message)
        return { ok: true, status: committedLocal ? 'success' : 'noop', message, commitHash: hash ?? undefined }
      }

      // 4. Fetch remote branch
      let remoteHasBranch = true
      try {
        await runGit(['fetch', 'origin', branch], opts, true)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (/couldn't find remote ref|not found|does not appear/i.test(msg)) {
          remoteHasBranch = false
        } else {
          throw err
        }
      }

      // If remote branch doesn't exist yet (brand new Gitee/GitHub repo), push HEAD directly!
      if (!remoteHasBranch) {
        // Ensure at least one commit exists
        const hasHead = await this.getCurrentHeadHash(opts)
        if (!hasHead) {
          this.db.createSnapshot(true)
          await this.stageAndCommitLocal(cfg, token, `init(${this.db.deviceName}): initial vault`)
        }
        await runGit(['push', '-u', 'origin', branch], opts, true)
        const hash = await this.getCurrentHeadHash(opts)
        const message = `首次推送成功，已创建远端分支 ${branch}`
        this.db.addSyncLog({
          status: 'success',
          commitHash: hash,
          message,
          durationMs: Date.now() - startedAt
        })
        this.lastSyncedAt = Date.now()
        this.syncing = false
        this.emitStatus(message)
        return { ok: true, status: 'success', message, commitHash: hash ?? undefined }
      }

      // 5. Compare HEAD vs origin/<branch>
      const countsRaw = (
        await runGit(['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], opts)
      ).trim()
      const [aheadStr, behindStr] = countsRaw.split(/\s+/)
      const ahead = parseInt(aheadStr || '0', 10)
      const behind = parseInt(behindStr || '0', 10)

      if (ahead === 0 && behind === 0) {
        const hash = await this.getCurrentHeadHash(opts)
        const message = '已是最新状态，无需同步'
        if (trigger === 'manual') {
          this.db.addSyncLog({
            status: 'noop',
            commitHash: hash,
            message,
            durationMs: Date.now() - startedAt
          })
        }
        this.lastSyncedAt = Date.now()
        this.syncing = false
        this.emitStatus(message)
        return { ok: true, status: 'noop', message, commitHash: hash ?? undefined }
      }

      if (ahead > 0 && behind === 0) {
        // Only local has new commits -> clean push!
        await runGit(['push', 'origin', branch], opts, true)
        const hash = await this.getCurrentHeadHash(opts)
        const message = `已同步上传至远程仓库 (${ahead} 次提交)`
        this.db.addSyncLog({
          status: 'success',
          commitHash: hash,
          changedNotes: ahead,
          message,
          durationMs: Date.now() - startedAt
        })
        this.lastSyncedAt = Date.now()
        this.syncing = false
        this.emitStatus(message)
        return { ok: true, status: 'success', message, commitHash: hash ?? undefined }
      }

      if (ahead === 0 && behind > 0) {
        // Only remote has new commits -> fast-forward pull & reload working DB!
        await runGit(['merge', '--ff-only', `origin/${branch}`], opts)
        this.db.reloadFromSnapshot()
        this.onDatabaseReloaded?.()
        const hash = await this.getCurrentHeadHash(opts)
        const message = `已拉取远端最新笔记 (${behind} 次提交)`
        this.db.addSyncLog({
          status: 'success',
          commitHash: hash,
          changedNotes: behind,
          message,
          durationMs: Date.now() - startedAt
        })
        this.lastSyncedAt = Date.now()
        this.syncing = false
        this.emitStatus(message)
        return { ok: true, status: 'success', message, commitHash: hash ?? undefined }
      }

      // 6. DIVERGED (ahead > 0 && behind > 0): Perform 3-way SQLite Row-Level Auto-Merge!
      const mergeReport = await this.resolveDivergedSqliteAndPush(branch, cfg, token)
      const hash = await this.getCurrentHeadHash(opts)
      const hasConflicts = mergeReport.conflictCopiesCreated > 0
      const status = hasConflicts ? 'conflict_copies' : 'merged'
      const message = hasConflicts
        ? `多端并发修改已自动合并：合入 ${mergeReport.insertedNotes + mergeReport.updatedNotes} 篇笔记，保留 ${mergeReport.conflictCopiesCreated} 份冲突副本`
        : `多端并发修改已自动无损合并（新增 ${mergeReport.insertedNotes} / 更新 ${mergeReport.updatedNotes} 篇笔记）并推送`

      this.db.addSyncLog({
        status,
        commitHash: hash,
        changedNotes: mergeReport.insertedNotes + mergeReport.updatedNotes,
        conflictCount: mergeReport.conflictCopiesCreated,
        message,
        durationMs: Date.now() - startedAt
      })
      this.lastSyncedAt = Date.now()
      this.syncing = false
      this.emitStatus(message)
      return { ok: true, status, message, commitHash: hash ?? undefined, mergeReport }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err)
      this.lastError = errorMsg
      this.db.addSyncLog({
        status: 'error',
        message: errorMsg,
        durationMs: Date.now() - startedAt
      })
      this.syncing = false
      this.emitStatus(`同步失败: ${errorMsg}`)
      return { ok: false, status: 'error', message: errorMsg }
    }
  }

  private async resolveDivergedSqliteAndPush(
    branch: string,
    cfg: GitConfig,
    token: string
  ): Promise<MergeReport> {
    const opts = this.gitOpts(cfg, token)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-merge-'))
    const localTmp = path.join(tmpDir, 'local.sqlite')
    const remoteTmp = path.join(tmpDir, 'remote.sqlite')
    const baseTmp = path.join(tmpDir, 'base.sqlite')
    const mergedTmp = path.join(tmpDir, 'merged.sqlite')

    try {
      // Extract local, remote, and common ancestor snapshots from Git object store
      const localBuf = await runGitBuffer(['show', 'HEAD:data/notes.sqlite'], opts)
      fs.writeFileSync(localTmp, localBuf)

      const remoteBuf = await runGitBuffer(['show', `origin/${branch}:data/notes.sqlite`], opts)
      fs.writeFileSync(remoteTmp, remoteBuf)

      let hasBase = false
      try {
        const baseCommit = (await runGit(['merge-base', 'HEAD', `origin/${branch}`], opts)).trim()
        if (baseCommit) {
          const baseBuf = await runGitBuffer(['show', `${baseCommit}:data/notes.sqlite`], opts)
          fs.writeFileSync(baseTmp, baseBuf)
          hasBase = true
        }
      } catch {
        hasBase = false
      }

      // Run 3-way row-level SQLite merge into mergedTmp
      const report = mergeSqliteDatabases({
        localDbPath: localTmp,
        remoteDbPath: remoteTmp,
        baseDbPath: hasBase ? baseTmp : null,
        outputDbPath: mergedTmp
      })

      // Merge Git history (bringing in all remote assets/ files automatically)
      try {
        await runGit(['merge', '--no-commit', '--no-ff', `origin/${branch}`], opts)
      } catch {
        // Expected when data/notes.sqlite (or mirror files) have merge conflicts
      }

      // Resolve .gitignore cleanly if conflicted
      fs.writeFileSync(this.db.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')

      // Replace data/notes.sqlite with the clean row-level merged database
      fs.mkdirSync(this.db.paths.dataDir, { recursive: true })
      fs.copyFileSync(mergedTmp, this.db.paths.snapshotDb)

      // Reload live working DB + FTS5 search index
      this.db.reloadFromSnapshot()
      if (cfg.mirrorExportsMd) {
        this.db.exportMirrorMarkdown()
      }
      this.onDatabaseReloaded?.()

      // Stage resolved snapshot + merged assets (+ exports if enabled)
      const pathsToAdd = ['data/notes.sqlite', '.gitignore']
      if (fs.existsSync(this.db.paths.assetsDir)) pathsToAdd.push('assets')
      if (cfg.mirrorExportsMd && fs.existsSync(this.db.paths.exportsDir)) pathsToAdd.push('exports')

      await runGit(['add', '-A', '--', ...pathsToAdd], opts)
      await runGit(
        [
          'commit',
          '-m',
          `merge(${this.db.deviceName}): auto-merged notes.sqlite (+${report.insertedNotes} ~${report.updatedNotes} conflicts:${report.conflictCopiesCreated})`
        ],
        opts
      )
      await runGit(['push', 'origin', branch], opts, true)
      return report
    } catch (err) {
      // Abort incomplete merge so repo is never left in a dirty broken state
      await runGit(['merge', '--abort'], opts).catch(() => {})
      throw err
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    }
  }

  /**
   * Compact .git binary snapshot history into a single clean latest commit to reclaim disk & remote quota.
   */
  public async compressGitHistory(): Promise<{ ok: boolean; message: string; savedBytes: number }> {
    if (this.syncing) {
      return { ok: false, message: '正在同步中，请稍后再试', savedBytes: 0 }
    }
    const cfg = this.getConfig()
    const token = this.getToken()
    const opts = this.gitOpts(cfg, token)

    this.syncing = true
    try {
      const beforeBytes = this.db.getStats().gitBytes
      await this.ensureGitRepoInitialized(cfg, token)
      const branch = await this.getCurrentBranchName(opts, cfg.branch.trim() || 'main')

      // Make sure latest snapshot is fresh
      this.db.createSnapshot(true)
      if (cfg.mirrorExportsMd) {
        this.db.exportMirrorMarkdown()
      }

      const tempBranch = `compact-${Date.now()}`
      await runGit(['checkout', '--orphan', tempBranch], opts)
      const pathsToAdd = ['data/notes.sqlite', '.gitignore']
      if (fs.existsSync(this.db.paths.assetsDir)) pathsToAdd.push('assets')
      if (cfg.mirrorExportsMd && fs.existsSync(this.db.paths.exportsDir)) pathsToAdd.push('exports')

      await runGit(['add', '-A', '--', ...pathsToAdd], opts)
      await runGit(
        ['commit', '-m', `chore(${this.db.deviceName}): compact sqlite history snapshot`],
        opts
      )
      await runGit(['branch', '-M', tempBranch, branch], opts)
      await runGit(['gc', '--prune=now', '--aggressive'], opts)

      if (cfg.remoteUrl.trim()) {
        await runGit(['push', '--force-with-lease', 'origin', branch], opts, true)
      }

      const afterBytes = this.db.getStats().gitBytes
      const savedBytes = Math.max(0, beforeBytes - afterBytes)
      const msg = `Git 历史压缩完成，释放约 ${(savedBytes / 1024 / 1024).toFixed(2)} MB 空间`
      this.db.addSyncLog({
        status: 'success',
        commitHash: await this.getCurrentHeadHash(opts),
        message: msg,
        durationMs: 0
      })
      this.syncing = false
      this.emitStatus(msg)
      return { ok: true, message: msg, savedBytes }
    } catch (err) {
      const msg = `压缩失败: ${err instanceof Error ? err.message : String(err)}`
      this.syncing = false
      this.emitStatus(msg)
      return { ok: false, message: msg, savedBytes: 0 }
    }
  }
}
