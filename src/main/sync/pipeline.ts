import fs from 'fs'
import path from 'path'
import os from 'os'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import Database from 'better-sqlite3'
import type {
  CloneVaultParams,
  GitAuthType,
  GitConfig,
  MergeReport,
  RendererFlushResult,
  SyncPhase,
  SyncResult,
  VaultReloadPayload
} from '../../shared/types'
import { VaultDatabase, verifySqliteFile } from '../core/database'
import { renameSyncWithRetry } from '../core/fsRetry'
import { validateGitRemoteUrl } from '../core/configStore'
import { isRemoteGitUrl, networkGuard } from '../core/networkGuard'
import { mergeSqliteDatabases, recoverLegacyReminderOrder } from '../core/sqliteMerger'
import { VAULT_GITIGNORE_CONTENT } from '../core/schema'
import { WriteGate } from './writeGate'
import {
  classifySyncError,
  sanitizeSecretText,
  SyncIntegrityError
} from './errors'

const execFileAsync = promisify(execFile)

export function resolveGitNullHooksPath(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'NUL' : '/dev/null'
}

const gitSafetyArgs = [
  '-c',
  `core.hooksPath=${resolveGitNullHooksPath()}`,
  '-c',
  'core.fsmonitor=false',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'core.longpaths=true',
  '-c',
  'core.autocrlf=false'
]
const gitAuthHeaderEnv = 'MARKVAULT_GIT_AUTH_HEADER'

export interface GitExecOptions {
  cwd: string
  gitBin?: string
  remoteUrl?: string
  authType?: GitAuthType
  username?: string
  token?: string
  timeoutMs?: number
}

export async function runGit(
  args: string[],
  opts: GitExecOptions,
  includeAuth = false
): Promise<string> {
  const gitBin = opts.gitBin?.trim() || 'git'
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
  const finalArgs = [...gitSafetyArgs]
  const remoteUrl = includeAuth ? validateGitRemoteUrl(opts.remoteUrl ?? '') : ''

  const subcmd = (args[0] || '').toLowerCase()
  const isNetworkGitSubcmd =
    subcmd === 'fetch' ||
    subcmd === 'push' ||
    subcmd === 'pull' ||
    subcmd === 'clone' ||
    subcmd === 'ls-remote'
  const networkTargetUrl = isNetworkGitSubcmd
    ? (opts.remoteUrl && isRemoteGitUrl(opts.remoteUrl)
        ? opts.remoteUrl
        : args.slice(1).find((a) => isRemoteGitUrl(a)) || '')
    : ''
  if (networkTargetUrl) {
    networkGuard.assertAllowed({
      source: 'git-sync',
      method: `GIT ${subcmd.toUpperCase()}`,
      url: networkTargetUrl
    })
  }

  if (opts.authType === 'https_token' && opts.token && /^https?:\/\//i.test(remoteUrl)) {
    const remote = new URL(remoteUrl)
    if (remote.protocol !== 'https:') throw new Error('使用 Git 令牌时，远程仓库地址必须使用 HTTPS')
    const user = opts.username?.trim() || 'oauth2'
    const basic = Buffer.from(`${user}:${opts.token}`, 'utf8').toString('base64')
    env[gitAuthHeaderEnv] = `Authorization: Basic ${basic}`
    const scope = `${remote.origin}${remote.pathname.replace(/\/$/, '')}/`
    finalArgs.push('-c', 'credential.helper=', '-c', 'http.followRedirects=false',
      `--config-env=http.${scope}.extraHeader=${gitAuthHeaderEnv}`)
  }

  try {
    const { stdout } = await execFileAsync(gitBin, [...finalArgs, ...args], {
      cwd: opts.cwd,
      timeout: opts.timeoutMs ?? 60000,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
      env
    })
    if (networkTargetUrl) {
      networkGuard.record({
        source: 'git-sync',
        method: `GIT ${subcmd.toUpperCase()}`,
        url: networkTargetUrl,
        outcome: 'allowed'
      })
    }
    return stdout
  } catch (err) {
    const killed =
      err && typeof err === 'object' && 'killed' in err
        ? Boolean((err as { killed: unknown }).killed)
        : false
    const raw =
      err &&
      typeof err === 'object' &&
      'stderr' in err &&
      typeof (err as { stderr: unknown }).stderr === 'string'
        ? (err as { stderr: string }).stderr.trim() ||
          (err instanceof Error ? err.message : String(err))
        : err instanceof Error
          ? err.message
          : String(err)
    const message = killed ? `Git 命令执行超时 (timed out): ${raw}` : raw
    const sanitized = sanitizeSecretText(message, opts.token)
    if (networkTargetUrl) {
      networkGuard.record({
        source: 'git-sync',
        method: `GIT ${subcmd.toUpperCase()}`,
        url: networkTargetUrl,
        outcome: 'error',
        detail: sanitized
      })
    }
    throw new Error(sanitized)
  }
}

export type GitBlobExtractResult =
  | { status: 'present'; bytesWritten: number }
  | { status: 'missing' }
  | { status: 'error'; message: string; cause?: unknown }

/**
 * Streams `git show <refPath>` directly to a file on disk (~64 KB pipe buffer)
 * instead of loading the entire data/notes.sqlite blob (up to 256 MB) into Node heap.
 * Never swallows timeouts, write failures, or non-zero Git exits as "missing".
 */
async function streamGitStdoutToFile(
  args: string[],
  outPath: string,
  opts: GitExecOptions
): Promise<{ ok: true; bytesWritten: number } | { ok: false; message: string; cause?: unknown }> {
  const gitBin = opts.gitBin?.trim() || 'git'
  return new Promise((resolve) => {
    const child = spawn(gitBin, [...gitSafetyArgs, ...args], {
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        LC_ALL: 'C'
      }
    })
    let bytesWritten = 0
    let stderrText = ''
    let settled = false
    let outClosed = false
    let childExitCode: number | null = null
    let childSignal: NodeJS.Signals | null = null

    const out = fs.createWriteStream(outPath)

    const cleanupAndResolve = (
      result: { ok: true; bytesWritten: number } | { ok: false; message: string; cause?: unknown }
    ) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      const finalize = () => {
        if (!result.ok) {
          try {
            if (fs.existsSync(outPath)) fs.unlinkSync(outPath)
          } catch {
            // ignore
          }
        }
        resolve(result)
      }
      if (outClosed || out.closed) {
        finalize()
      } else {
        out.once('close', finalize)
        if (!result.ok) {
          child.stdout.unpipe(out)
          out.destroy()
        }
      }
    }

    const fail = (message: string, cause?: unknown) => {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      cleanupAndResolve({
        ok: false,
        message: sanitizeSecretText(message, opts.token),
        cause
      })
    }

    const timeoutMs = opts.timeoutMs ?? 30000
    const timeout = setTimeout(() => {
      fail(`Git 快照提取超时 (timed out after ${timeoutMs}ms)`)
    }, timeoutMs)

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 8192) {
        stderrText += chunk.toString('utf8')
      }
    })
    child.stdout.on('data', (chunk: Buffer) => {
      bytesWritten += chunk.length
    })
    child.stdout.pipe(out)
    child.on('error', (err) => {
      fail(`启动 Git 读取快照失败: ${err.message}`, err)
    })
    out.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      fail(`写入临时快照文件失败${code ? ` (${code})` : ''}: ${err.message}`, err)
    })

    const tryComplete = () => {
      if (settled) return
      if (childExitCode !== null && (outClosed || out.closed)) {
        if (childExitCode === 0 && bytesWritten > 0) {
          cleanupAndResolve({ ok: true, bytesWritten })
        } else if (childExitCode !== 0) {
          const detail =
            stderrText.trim() || (childSignal ? `signal ${childSignal}` : `exit code ${childExitCode}`)
          cleanupAndResolve({
            ok: false,
            message: sanitizeSecretText(`Git 读取快照失败: ${detail}`, opts.token)
          })
        } else {
          cleanupAndResolve({
            ok: false,
            message: 'Git 快照内容为空 (0 bytes)'
          })
        }
      }
    }
    child.on('close', (code, signal) => {
      childExitCode = code ?? (signal ? 1 : 0)
      childSignal = signal
      tryComplete()
    })
    out.on('close', () => {
      outClosed = true
      tryComplete()
    })
  })
}

export async function extractGitBlobFromCommit(
  commit: string,
  relPath: string,
  outPath: string,
  opts: GitExecOptions
): Promise<GitBlobExtractResult> {
  let treeOutput: string
  try {
    treeOutput = await runGit(['ls-tree', '-z', commit, '--', relPath], opts)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      status: 'error',
      message: `检查 Git 快照对象失败 (${commit}:${relPath}): ${message}`,
      cause: err
    }
  }

  const entries = treeOutput.split('\0').filter(Boolean)
  if (entries.length === 0) {
    return { status: 'missing' }
  }

  const tabIndex = entries[0].indexOf('\t')
  const header = tabIndex >= 0 ? entries[0].slice(0, tabIndex) : entries[0]
  const [mode, objType] = header.split(/\s+/)
  if (objType !== 'blob' || !/^100[67]/.test(mode || '')) {
    return {
      status: 'error',
      message: `Git 快照路径不是有效文件 (${commit}:${relPath}, mode=${mode || 'unknown'}, type=${objType || 'unknown'})`
    }
  }

  const streamRes = await streamGitStdoutToFile(['show', `${commit}:${relPath}`], outPath, opts)
  if (!streamRes.ok) {
    return { status: 'error', message: streamRes.message, cause: streamRes.cause }
  }
  return { status: 'present', bytesWritten: streamRes.bytesWritten }
}

async function findMergeBase(
  leftCommit: string,
  rightCommit: string,
  opts: GitExecOptions
): Promise<{ status: 'found'; commit: string } | { status: 'none' }> {
  const gitBin = opts.gitBin?.trim() || 'git'
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
  try {
    const { stdout } = await execFileAsync(
      gitBin,
      [...gitSafetyArgs, 'merge-base', leftCommit, rightCommit],
      {
        cwd: opts.cwd,
        timeout: opts.timeoutMs ?? 60000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        env
      }
    )
    const commit = stdout.trim()
    return commit ? { status: 'found', commit } : { status: 'none' }
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? (err as { code: unknown }).code : undefined
    const killed =
      err && typeof err === 'object' && 'killed' in err
        ? Boolean((err as { killed: unknown }).killed)
        : false
    const stderr =
      err &&
      typeof err === 'object' &&
      'stderr' in err &&
      typeof (err as { stderr: unknown }).stderr === 'string'
        ? (err as { stderr: string }).stderr.trim()
        : ''
    if (code === 1 && !killed && stderr === '') {
      return { status: 'none' }
    }
    const detail = stderr || (err instanceof Error ? err.message : String(err))
    const prefix = killed ? '计算共同祖先 (merge-base) 超时 (timed out)' : '计算共同祖先 (merge-base) 失败'
    throw new Error(sanitizeSecretText(`${prefix}: ${detail}`, opts.token))
  }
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
      ['ls-remote', '--heads', '--', params.remoteUrl.trim()],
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
          ? `连接成功，检测到远端分支：${branches.join(', ')}`
          : '连接成功（空仓库，首次同步将自动创建分支）',
      branches
    }
  } catch (err) {
    const classified = classifySyncError(err, { token: params.token })
    return {
      ok: false,
      message: classified.userMessage,
      branches: []
    }
  }
}

export async function cloneVaultFromGit(params: CloneVaultParams): Promise<{ vaultPath: string }> {
  const remoteUrl = validateGitRemoteUrl(params.remoteUrl)
  const targetDir = path.resolve(params.targetDir)
  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir).filter((n) => n !== '.DS_Store')
    if (entries.length > 0) {
      throw new Error('目标文件夹不为空，请选择一个空文件夹')
    }
  } else {
    fs.mkdirSync(targetDir, { recursive: true })
  }

  const parentDir = path.dirname(targetDir)
  const opts: GitExecOptions = {
    cwd: parentDir,
    gitBin: params.gitBinaryPath,
    remoteUrl,
    authType: params.authType,
    username: params.username,
    token: params.token,
    timeoutMs: 120000
  }

  const branch = params.branch.trim() || 'main'
  const cloneArgs = ['clone', '--no-checkout', '--no-local']
  const cloneTarget = ['--', remoteUrl, targetDir]
  try {
    await runGit([...cloneArgs, '--branch', branch, ...cloneTarget], opts, true)
  } catch {
    await runGit([...cloneArgs, ...cloneTarget], opts, true)
  }

  const checkoutOpts = { ...opts, cwd: targetDir }
  const head = (await runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], checkoutOpts).catch(() => '')).trim()
  if (head) {
    await assertSafeVaultTree(head, checkoutOpts)
    await runGit(['reset', '--hard', head], checkoutOpts)
  }

  return { vaultPath: targetDir }
}

function portableGitName(name: string): string {
  return name.toLowerCase().replace(/[. ]+$/, '')
}

function assertGitPath(safe: boolean, relative: string): void {
  if (!safe) throw new SyncIntegrityError(`Git 包含不安全的仓库路径: ${relative}`)
}

async function assertSafeVaultTree(commit: string, opts: GitExecOptions): Promise<void> {
  const list = async (tree: string) => {
    const output = await runGit(['ls-tree', '-z', tree], opts)
    return output.split('\0').filter(Boolean).map((entry) => ({
      mode: entry.slice(0, 6),
      name: entry.slice(entry.indexOf('\t') + 1)
    }))
  }
  const root = await list(commit)
  for (const { name, mode } of root) {
    const key = portableGitName(name)
    assertGitPath(key !== '.local', '.local')
    if (key === 'data' || key === 'assets' || key === 'exports') {
      assertGitPath(name === key && mode === '040000', key)
    } else if (key === '.gitignore') {
      assertGitPath(name === key && /^100[67]/.test(mode), key)
    }
  }
  if (root.some(({ name }) => name === 'data')) {
    for (const { name, mode } of await list(`${commit}:data`)) {
      const key = portableGitName(name)
      if (key === 'notes.sqlite') assertGitPath(name === key && /^100[67]/.test(mode), `data/${key}`)
      assertGitPath(!/^notes\.sqlite-(?:wal|shm|journal)$/.test(key), `data/${key}`)
    }
  }
}

export interface SyncPipelineRunResult extends SyncResult {
  ahead: number
  behind: number
  changedNoteIds?: string[]
  errorKind?: import('../../shared/types').SyncErrorKind
}

export interface SyncPipelineHooks {
  beforeIntegrate?: () => Promise<void> | void
  beforePush?: () => Promise<void> | void
}

export interface SyncPipelineDeps {
  db: VaultDatabase
  writeGate: WriteGate
  getConfig: () => GitConfig
  getToken: () => string
  onProgress?: (phase: SyncPhase, detail: string) => void
  onDatabaseReloaded?: (payload: VaultReloadPayload) => void
  requestRendererFlush?: () => Promise<RendererFlushResult | void>
  isOnline?: () => boolean
  staleLockMs?: number
  gitTimeoutMs?: number
  offloadSnapshot?: (workingDbPath: string, targetPath: string) => Promise<void>
  offloadMerge?: (params: {
    localDbPath: string
    remoteDbPath: string
    baseDbPath: string | null
    outputDbPath: string
  }) => Promise<MergeReport>
  hooks?: SyncPipelineHooks
}

const DEFAULT_STALE_LOCK_MS = 10 * 60 * 1000
const MAX_PUSH_ATTEMPTS = 3

/**
 * Git + SQLite 双向同步核心流水线（预检、快照、拉取合并、原子落盘与推送重试）。
 * 作者：Xuesong Tang
 */
export class SyncPipeline {
  private readonly deps: SyncPipelineDeps

  constructor(deps: SyncPipelineDeps) {
    this.deps = deps
  }

  private gitOpts(cfg: GitConfig, token: string): GitExecOptions {
    return {
      cwd: this.deps.db.paths.root,
      gitBin: cfg.gitBinaryPath,
      remoteUrl: cfg.remoteUrl.trim(),
      authType: cfg.authType,
      username: cfg.username,
      token,
      timeoutMs: this.deps.gitTimeoutMs ?? 90000
    }
  }

  /**
   * Preflight cleanup (B3/B6):
   * - Abort any half-finished merge (`MERGE_HEAD`)
   * - Remove stale `.git/index.lock` older than `staleLockMs` (default 10m)
   * - Ensure repo initialized, user.name/email, .gitignore, origin remote
   */
  private preflightCacheKey: string | null = null
  private cachedBranchName: string | null = null

  public async preflight(cfg: GitConfig, token: string): Promise<string> {
    this.deps.db.assertSafeVaultLayout()
    const remoteUrl = validateGitRemoteUrl(cfg.remoteUrl)
    const opts = this.gitOpts(cfg, token)
    const gitDir = path.join(this.deps.db.paths.root, '.git')
    const branch = cfg.branch.trim() || 'main'

    const gitExists = fs.existsSync(gitDir)
    if (!gitExists) {
      this.preflightCacheKey = null
      this.cachedBranchName = null
      await runGit(['init', '-b', branch], opts)
    } else {
      // Remove stale index.lock left behind by a killed git process
      const lockPath = path.join(gitDir, 'index.lock')
      if (fs.existsSync(lockPath)) {
        try {
          const stat = fs.statSync(lockPath)
          const ageMs = Date.now() - stat.mtimeMs
          const threshold = this.deps.staleLockMs ?? DEFAULT_STALE_LOCK_MS
          if (ageMs >= threshold) {
            fs.unlinkSync(lockPath)
          }
        } catch {
          // ignore
        }
      }

      // Abort any residual incomplete merge (e.g. crash/quit during merge)
      const mergeHead = path.join(gitDir, 'MERGE_HEAD')
      if (fs.existsSync(mergeHead)) {
        this.preflightCacheKey = null
        await runGit(['merge', '--abort'], opts).catch(async () => {
          await runGit(['reset', '--merge'], opts).catch(() => {})
        })
      }
    }

    const statSig = (p: string) => {
      const s = fs.statSync(p, { throwIfNoEntry: false })
      return s ? `${s.mtimeMs}:${s.size}` : '0:0'
    }
    const cacheKey = `${remoteUrl}\0${branch}\0${cfg.gitBinaryPath ?? ''}\0${statSig(path.join(gitDir, 'index'))}\0${statSig(path.join(gitDir, 'HEAD'))}\0${statSig(path.join(gitDir, 'config'))}`
    if (gitExists && this.preflightCacheKey === cacheKey && this.cachedBranchName) {
      if (!fs.existsSync(this.deps.db.paths.gitignore)) {
        fs.writeFileSync(this.deps.db.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')
      }
      return this.cachedBranchName
    }

    const tracked = await runGit(['ls-files', '-z'], opts)
    assertGitPath(!tracked.split('\0').some((file) => portableGitName(file.split('/')[0]) === '.local'), '.local')

    const hasName = await runGit(['config', 'user.name'], opts).catch(() => '')
    if (!hasName.trim()) {
      await runGit(['config', 'user.name', this.deps.db.deviceName || 'MarkVault'], opts)
    }
    const hasEmail = await runGit(['config', 'user.email'], opts).catch(() => '')
    if (!hasEmail.trim()) {
      await runGit(['config', 'user.email', 'markvault@local.note'], opts)
    }

    if (!fs.existsSync(this.deps.db.paths.gitignore)) {
      fs.writeFileSync(this.deps.db.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')
    }

    if (remoteUrl) {
      const currentRemote = await runGit(['remote', 'get-url', 'origin'], opts).catch(() => '')
      if (!currentRemote.trim()) {
        await runGit(['remote', 'add', '--', 'origin', remoteUrl], opts)
      } else if (currentRemote.trim() !== remoteUrl) {
        await runGit(['remote', 'set-url', '--', 'origin', remoteUrl], opts)
      }
    }

    const resolvedBranch = await this.getCurrentBranchName(opts, branch)
    this.preflightCacheKey = `${remoteUrl}\0${branch}\0${cfg.gitBinaryPath ?? ''}\0${statSig(path.join(gitDir, 'index'))}\0${statSig(path.join(gitDir, 'HEAD'))}\0${statSig(path.join(gitDir, 'config'))}`
    this.cachedBranchName = resolvedBranch
    return resolvedBranch
  }

  public async getAheadBehind(cfg: GitConfig, token: string): Promise<{ ahead: number; behind: number }> {
    const gitDir = path.join(this.deps.db.paths.root, '.git')
    if (!fs.existsSync(gitDir) || !cfg.remoteUrl.trim()) {
      return { ahead: 0, behind: 0 }
    }
    const opts = this.gitOpts(cfg, token)
    const branch = await this.getCurrentBranchName(opts, cfg.branch.trim() || 'main')
    try {
      const countsRaw = (
        await runGit(['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], opts)
      ).trim()
      const [aheadStr, behindStr] = countsRaw.split(/\s+/)
      return {
        ahead: parseInt(aheadStr || '0', 10) || 0,
        behind: parseInt(behindStr || '0', 10) || 0
      }
    } catch {
      return { ahead: 0, behind: 0 }
    }
  }

  private async getCurrentHeadHash(opts: GitExecOptions): Promise<string | null> {
    try {
      return (await runGit(['rev-parse', '--short', 'HEAD'], opts)).trim() || null
    } catch {
      return null
    }
  }

  private async getFullHeadHash(opts: GitExecOptions): Promise<string | null> {
    try {
      return (await runGit(['rev-parse', 'HEAD'], opts)).trim() || null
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

  private async createVerifiedSnapshot(targetPath: string): Promise<void> {
    this.deps.db.checkpointWal()
    if (this.deps.offloadSnapshot) {
      await this.deps.offloadSnapshot(this.deps.db.paths.workingDb, targetPath)
      return
    }
    this.deps.db.vacuumWorkingInto(targetPath)
    const check = verifySqliteFile(targetPath, true, true)
    if (!check.ok) {
      throw new SyncIntegrityError(`快照完整性校验失败: ${check.detail}`)
    }
  }

  private async runMerge(params: {
    localDbPath: string
    remoteDbPath: string
    baseDbPath: string | null
    outputDbPath: string
  }): Promise<MergeReport> {
    if (this.deps.offloadMerge) {
      return await this.deps.offloadMerge(params)
    }
    const report = mergeSqliteDatabases(params)
    const check = verifySqliteFile(params.outputDbPath, true, true)
    if (!check.ok) {
      throw new SyncIntegrityError(`合并数据库完整性校验失败: ${check.detail}`)
    }
    return report
  }

  private async ensureSnapshotUpToDate(
    cfg: GitConfig,
    force = false
  ): Promise<{ created: boolean; snapVersion: number }> {
    const db = this.deps.db
    const dataVer = db.getDataVersion()
    const lastSnapVer = parseInt(db.getMeta('last_snapshot_version') || '0', 10)

    if (!force && fs.existsSync(db.paths.snapshotDb) && dataVer <= lastSnapVer) {
      return { created: false, snapVersion: dataVer }
    }

    fs.mkdirSync(db.paths.dataDir, { recursive: true })
    const tmpPath = path.join(db.paths.dataDir, `notes.sqlite.${Date.now()}.tmp`)
    let capturedVersion = dataVer
    try {
      await this.createVerifiedSnapshot(tmpPath)
      capturedVersion = readSqliteDataVersion(tmpPath) ?? dataVer
      // Replace in place with retry so transient Windows sharing locks preserve the previous snapshot.
      renameSyncWithRetry(tmpPath, db.paths.snapshotDb)
      // Record exact snapshotted version so any concurrent edit (data_version > capturedVersion) stays pending
      db.setMeta('last_snapshot_version', String(capturedVersion))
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

    if (cfg.mirrorExportsMd) {
      db.exportMirrorMarkdown()
    }
    return { created: true, snapVersion: capturedVersion }
  }

  private async stageAndCommitLocal(
    cfg: GitConfig,
    token: string,
    commitMsg: string
  ): Promise<boolean> {
    const opts = this.gitOpts(cfg, token)
    const pathsToAdd = ['data/notes.sqlite', '.gitignore']
    if (fs.existsSync(this.deps.db.paths.assetsDir)) {
      pathsToAdd.push('assets')
    }
    if (cfg.mirrorExportsMd && fs.existsSync(this.deps.db.paths.exportsDir)) {
      pathsToAdd.push('exports')
    }

    await runGit(['add', '-A', '--', ...pathsToAdd], opts)
    const staged = (await runGit(['diff', '--cached', '--name-only', '-z', '--no-renames'], opts))
      .split('\0').filter(Boolean)
    if (!staged.length) {
      return false
    }
    if (staged.some((file) => !pathsToAdd.some((managed) => file === managed || file.startsWith(`${managed}/`)))) {
      throw new Error('Git 暂存区包含其他文件，请先处理这些文件再同步笔记')
    }
    await runGit(['commit', '-m', commitMsg], opts)
    return true
  }

  private async flushRendererWithTimeout(): Promise<RendererFlushResult> {
    if (!this.deps.requestRendererFlush) return { status: 'ok', pendingCount: 0 }
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      const flushPromise = this.deps
        .requestRendererFlush()
        .then((res): RendererFlushResult => res ?? { status: 'ok', pendingCount: 0 })
        .catch((err): RendererFlushResult => ({
          status: 'failed',
          error: err instanceof Error ? err.message : String(err)
        }))
      const timeoutPromise = new Promise<RendererFlushResult>((resolve) => {
        timer = setTimeout(() => resolve({ status: 'timeout' }), 1500)
      })
      return await Promise.race([flushPromise, timeoutPromise])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async extractGitBlob(
    commit: string,
    relPath: string,
    outPath: string,
    opts: GitExecOptions
  ): Promise<GitBlobExtractResult> {
    return extractGitBlobFromCommit(commit, relPath, outPath, opts)
  }

  private async runOnce(
    trigger: 'manual' | 'scheduled' | 'debounced' | 'quit' | 'resume' | 'online' | 'focus'
  ): Promise<SyncPipelineRunResult> {
    const db = this.deps.db
    const cfg = this.deps.getConfig()
    const token = this.deps.getToken()
    const opts = this.gitOpts(cfg, token)
    const startedAt = Date.now()

    // 1. Preflight
    this.deps.onProgress?.('preflight', '正在检查仓库状态…')
    const branch = await this.preflight(cfg, token)

    // 2. Flush pending renderer edits before snapshotting on quit/manual/scheduled sync
    if (trigger === 'quit' || trigger === 'manual' || trigger === 'scheduled') {
      await this.flushRendererWithTimeout()
    }

    // 3. Snapshot
    this.deps.onProgress?.('snapshot', '正在生成数据库快照…')
    let { snapVersion } = await this.ensureSnapshotUpToDate(cfg, false)

    // 3. Local commit
    this.deps.onProgress?.('commit', '正在提交本地更改…')
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
    const committedLocal = await this.stageAndCommitLocal(
      cfg,
      token,
      `sync(${db.deviceName}): ${stamp}`
    )

    // Local-only mode when no remote is configured
    if (!cfg.remoteUrl.trim()) {
      const hash = await this.getCurrentHeadHash(opts)
      const message = committedLocal
        ? '已保存本地快照（未配置远程仓库）'
        : '本地无新增更改（未配置远程仓库）'
      if (committedLocal || trigger === 'manual') {
        db.addSyncLog({
          status: committedLocal ? 'success' : 'noop',
          commitHash: hash,
          message,
          durationMs: Date.now() - startedAt
        })
      }
      return {
        ok: true,
        status: committedLocal ? 'success' : 'noop',
        message,
        commitHash: hash ?? undefined,
        ahead: 0,
        behind: 0
      }
    }

    // Fast offline check before running remote git operations
    if (this.deps.isOnline && !this.deps.isOnline()) {
      throw new Error('Network is unreachable (offline)')
    }

    // 4. Fetch -> Integrate -> Push loop (retries up to 3x on non-fast-forward rejection)
    for (let pushAttempt = 0; pushAttempt < MAX_PUSH_ATTEMPTS; pushAttempt++) {
      this.deps.onProgress?.('fetch', '正在连接远程仓库…')

      let remoteHasBranch = true
      try {
        await runGit(['fetch', 'origin', branch], opts, true)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (/couldn't find remote ref|remote ref .* does not exist/i.test(msg)) {
          remoteHasBranch = false
        } else {
          throw err
        }
      }

      // Brand-new empty remote repo -> push initial branch
      if (!remoteHasBranch) {
        const hasHead = await this.getCurrentHeadHash(opts)
        if (!hasHead) {
          const forced = await this.ensureSnapshotUpToDate(cfg, true)
          snapVersion = forced.snapVersion
          await this.stageAndCommitLocal(cfg, token, `init(${db.deviceName}): initial vault`)
        }
        this.deps.onProgress?.('push', '正在上传初始仓库…')
        await this.deps.hooks?.beforePush?.()
        await runGit(['push', '-u', 'origin', branch], opts, true)
        const hash = await this.getCurrentHeadHash(opts)
        const message = `首次同步完成，已创建远端分支 ${branch}`
        db.addSyncLog({
          status: 'success',
          commitHash: hash,
          message,
          durationMs: Date.now() - startedAt
        })
        return {
          ok: true,
          status: 'success',
          message,
          commitHash: hash ?? undefined,
          ahead: 0,
          behind: 0
        }
      }

      const remoteCommit = (await runGit(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], opts)).trim()
      await assertSafeVaultTree(remoteCommit, opts)
      const countsRaw = (
        await runGit(['rev-list', '--left-right', '--count', `HEAD...${remoteCommit}`], opts)
      ).trim()
      const [aheadStr, behindStr] = countsRaw.split(/\s+/)
      const ahead = parseInt(aheadStr || '0', 10) || 0
      const behind = parseInt(behindStr || '0', 10) || 0

      // Up to date
      if (ahead === 0 && behind === 0) {
        const hash = await this.getCurrentHeadHash(opts)
        const message = '已是最新状态'
        if (trigger === 'manual') {
          db.addSyncLog({
            status: 'noop',
            commitHash: hash,
            message,
            durationMs: Date.now() - startedAt
          })
        }
        return {
          ok: true,
          status: 'noop',
          message,
          commitHash: hash ?? undefined,
          ahead: 0,
          behind: 0
        }
      }

      // Local ahead only -> push directly (loop back to fetch on non-fast-forward rejection)
      if (ahead > 0 && behind === 0) {
        this.deps.onProgress?.('push', '正在上传本地更改…')
        await this.deps.hooks?.beforePush?.()
        try {
          await runGit(['push', 'origin', branch], opts, true)
          const hash = await this.getCurrentHeadHash(opts)
          const message = `已上传 ${ahead} 次提交到远程仓库`
          db.addSyncLog({
            status: 'success',
            commitHash: hash,
            changedNotes: ahead,
            message,
            durationMs: Date.now() - startedAt
          })
          return {
            ok: true,
            status: 'success',
            message,
            commitHash: hash ?? undefined,
            ahead: 0,
            behind: 0
          }
        } catch (err) {
          const classified = classifySyncError(err, { token })
          if (classified.kind === 'rejected' && pushAttempt < MAX_PUSH_ATTEMPTS - 1) {
            continue
          }
          throw err
        }
      }

      // Remote has new commits (behind > 0): Safe integration with WriteGate + 2nd-stage merge!
      await this.deps.hooks?.beforeIntegrate?.()
      this.deps.onProgress?.('integrate', '正在整合远端更新…')

      const integration = await this.integrateRemoteChanges({
        remoteCommit,
        ahead,
        behind,
        snapVersion,
        cfg,
        token,
        opts
      })

      snapVersion = integration.newSnapVersion

      const report = integration.mergeReport
      const changedCount = report
        ? report.insertedNotes + report.updatedNotes
        : integration.changedNoteIds.length

      // Notify renderer & ReminderScheduler immediately after working.sqlite has been swapped,
      // even if only folders/tags/reminders changed or if a subsequent git push fails/retries!
      if (integration.hasAnyChange) {
        this.deps.onDatabaseReloaded?.({
          changedNoteIds: integration.changedNoteIds,
          mergedCount: changedCount,
          conflictCount: report?.conflictCopiesCreated ?? 0,
          foldersChanged: integration.foldersChanged,
          noteOrderChanged: integration.noteOrderChanged,
          tagsChanged: integration.tagsChanged,
          remindersChanged: integration.remindersChanged
        })
      }

      if (integration.needsPush) {
        this.deps.onProgress?.('push', '正在上传合并结果…')
        await this.deps.hooks?.beforePush?.()
        try {
          await runGit(['push', 'origin', branch], opts, true)
        } catch (err) {
          const classified = classifySyncError(err, { token })
          if (classified.kind === 'rejected' && pushAttempt < MAX_PUSH_ATTEMPTS - 1) {
            continue
          }
          throw err
        }
      }

      const hash = await this.getCurrentHeadHash(opts)
      const hasConflicts = (report?.conflictCopiesCreated ?? 0) > 0
      const didMerge = Boolean(report)
      const status = hasConflicts ? 'conflict_copies' : didMerge ? 'merged' : 'success'
      const message = hasConflicts
        ? `已合并远端更新，有 ${report!.conflictCopiesCreated} 篇笔记产生冲突副本`
        : didMerge
          ? `已无损合并多端更改（新增 ${report!.insertedNotes} 篇，更新 ${report!.updatedNotes} 篇）`
          : `已同步来自远端的更新（${behind} 次提交）`

      db.addSyncLog({
        status,
        commitHash: hash,
        changedNotes: changedCount,
        conflictCount: report?.conflictCopiesCreated ?? 0,
        message,
        durationMs: Date.now() - startedAt
      })

      return {
        ok: true,
        status,
        message,
        commitHash: hash ?? undefined,
        mergeReport: report ?? undefined,
        changedNoteIds: integration.changedNoteIds,
        ahead: 0,
        behind: 0
      }
    }

    throw new Error('远端持续有并发提交，推送重试次数已用尽')
  }

  /**
   * Race-free integration (B4):
   * 1. Prepare remote / 1st-stage merged DB in temp dir.
   * 2. Request renderer flush (1500ms budget).
   * 3. Acquire WriteGate exclusive lock.
   * 4. Check if live working.sqlite received edits AFTER `snapVersion`:
   *    - If YES: snapshot live working.sqlite & run 2nd-stage 3-way merge against base snapshot!
   * 5. Verify integrity of final DB BEFORE touching working.sqlite or committing Git.
   * 6. Atomically swap working.sqlite (with pre-sync backup + incremental FTS update).
   * 7. Release WriteGate, finalize Git merge/commit.
   */
  private async integrateRemoteChanges(params: {
    remoteCommit: string
    ahead: number
    behind: number
    snapVersion: number
    cfg: GitConfig
    token: string
    opts: GitExecOptions
  }): Promise<{
    needsPush: boolean
    changedNoteIds: string[]
    foldersChanged: boolean
    noteOrderChanged: boolean
    tagsChanged: boolean
    remindersChanged: boolean
    hasAnyChange: boolean
    mergeReport: MergeReport | null
    newSnapVersion: number
  }> {
    const { remoteCommit, ahead, cfg, token, opts } = params
    const db = this.deps.db
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markvault-integrate-'))
    const preMergeTmp = path.join(tmpDir, 'pre-merge.sqlite')
    const remoteTmp = path.join(tmpDir, 'remote.sqlite')
    const baseTmp = path.join(tmpDir, 'base.sqlite')
    const stage1Tmp = path.join(tmpDir, 'stage1.sqlite')
    const freshLocalTmp = path.join(tmpDir, 'fresh-local.sqlite')
    const finalTmp = path.join(tmpDir, 'final.sqlite')

    const preMergeHead = await this.getFullHeadHash(opts)
    let gitMutated: 'none' | 'ff' | 'merge' = 'none'

    try {
      // Extract HEAD:data/notes.sqlite & origin/<branch>:data/notes.sqlite from Git object store.
      // Distinguish present / confirmed-missing / read-error so failures NEVER silently fall back!
      let hasPreMerge = false
      if (preMergeHead) {
        const preMergeRes = await this.extractGitBlob(
          preMergeHead,
          'data/notes.sqlite',
          preMergeTmp,
          opts
        )
        if (preMergeRes.status === 'error') {
          throw new Error(`提取本地数据库快照失败，已终止同步以保护本地修改: ${preMergeRes.message}`)
        }
        hasPreMerge = preMergeRes.status === 'present'
        if (hasPreMerge) {
          const preMergeCheck = verifySqliteFile(preMergeTmp, true, true)
          if (!preMergeCheck.ok) {
            throw new SyncIntegrityError(`本地数据库快照完整性校验失败: ${preMergeCheck.detail}`)
          }
        }
      }

      const remoteRes = await this.extractGitBlob(
        remoteCommit,
        'data/notes.sqlite',
        remoteTmp,
        opts
      )
      if (remoteRes.status === 'error') {
        throw new Error(`提取远端数据库快照失败，已终止同步: ${remoteRes.message}`)
      }
      const hasRemote = remoteRes.status === 'present'

      let stage1Report: MergeReport | null = null
      let stage1DbPath: string | null = null
      let needsSnapshotCommit = false

      if (!hasRemote) {
        // Remote branch confirmed to have no data/notes.sqlite yet (e.g. Gitee repo initialized with README only)
        stage1DbPath = hasPreMerge ? preMergeTmp : null
      } else {
        const remoteCheck = verifySqliteFile(remoteTmp, true, true)
        if (!remoteCheck.ok) {
          throw new SyncIntegrityError(`远端数据库完整性校验失败: ${remoteCheck.detail}`)
        }

        if (hasPreMerge) {
          needsSnapshotCommit = await recoverLegacyReminderOrder(remoteTmp, async () => {
            // MarkVault merges the published branch as the second parent. A third
            // device's pre-merge HEAD can have an older order than that branch.
            const merge = await runGit(
              ['rev-list', '--parents', '--merges', '-1', `${preMergeHead}..${remoteCommit}`], opts
            )
            const published = merge.trim().split(/\s+/)[2]
            if (!published || published === preMergeHead) return ahead === 0 ? preMergeTmp : null
            const source = path.join(tmpDir, 'published.sqlite')
            const result = await this.extractGitBlob(published, 'data/notes.sqlite', source, opts)
            if (result.status === 'error') throw new SyncIntegrityError(`提取排序来源快照失败: ${result.message}`)
            if (result.status !== 'present') return null
            const check = verifySqliteFile(source, true, true)
            if (!check.ok) throw new SyncIntegrityError(`排序来源快照完整性校验失败: ${check.detail}`)
            return source
          })
        }

        if (ahead === 0 || !hasPreMerge) {
          stage1DbPath = remoteTmp
        } else {
          // Diverged (ahead > 0 && behind > 0): 1st-stage 3-way merge of HEAD vs origin/<branch>
          let hasBase = false
          const baseLookup = await findMergeBase('HEAD', remoteCommit, opts)
          if (baseLookup.status === 'found') {
            const baseExtract = await this.extractGitBlob(
              baseLookup.commit,
              'data/notes.sqlite',
              baseTmp,
              opts
            )
            if (baseExtract.status === 'error') {
              throw new Error(
                `提取共同祖先数据库快照失败，已终止同步以保护数据: ${baseExtract.message}`
              )
            }
            hasBase = baseExtract.status === 'present'
            if (hasBase) {
              const baseCheck = verifySqliteFile(baseTmp, true, true)
              if (!baseCheck.ok) {
                throw new SyncIntegrityError(
                  `共同祖先数据库快照完整性校验失败: ${baseCheck.detail}`
                )
              }
            }
          }

          stage1Report = await this.runMerge({
            localDbPath: preMergeTmp,
            remoteDbPath: remoteTmp,
            baseDbPath: hasBase ? baseTmp : null,
            outputDbPath: stage1Tmp
          })
          stage1DbPath = stage1Tmp
        }
      }

      // Ask renderer to flush any debounced edits into working.sqlite before closing the WriteGate
      await this.flushRendererWithTimeout()

      let changedNoteIds: string[] = []
      let foldersChanged = false
      let noteOrderChanged = false
      let tagsChanged = false
      let remindersChanged = false
      let hasAnyChange = false
      let combinedReport: MergeReport | null = stage1Report
      let chosenFinalPath: string | null = stage1DbPath
      let swappedVersion = params.snapVersion

      // Enter exclusive WriteGate for the brief atomic integration window
      await this.deps.writeGate.withExclusive(async () => {
        const liveDataVer = db.getDataVersion()
        const hadInFlightEdits = liveDataVer > params.snapVersion

        if (hadInFlightEdits && stage1DbPath) {
          // User edited working.sqlite AFTER the initial snapshot!
          // Perform 2nd-stage 3-way merge: local = live working.sqlite, remote = stage1, base = preMerge snapshot
          await this.createVerifiedSnapshot(freshLocalTmp)
          const stage2Report = await this.runMerge({
            localDbPath: freshLocalTmp,
            remoteDbPath: stage1DbPath,
            baseDbPath: hasPreMerge ? preMergeTmp : null,
            outputDbPath: finalTmp
          })
          chosenFinalPath = finalTmp
          needsSnapshotCommit = true
          combinedReport = combineMergeReports(stage1Report, stage2Report)
        } else if (hadInFlightEdits && !stage1DbPath) {
          await this.createVerifiedSnapshot(finalTmp)
          chosenFinalPath = finalTmp
          needsSnapshotCommit = true
        }

        if (chosenFinalPath) {
          const finalCheck = verifySqliteFile(chosenFinalPath, true, true)
          if (!finalCheck.ok) {
            throw new SyncIntegrityError(`最终合并结果完整性校验失败: ${finalCheck.detail}`)
          }
          const swapRes = db.swapWorkingDatabaseFromFile(chosenFinalPath, 'pre-sync', {
            skipVerify: true,
            preserveLocalDelivery: true
          })
          changedNoteIds = swapRes.changedNoteIds
          foldersChanged = swapRes.foldersChanged
          noteOrderChanged = swapRes.noteOrderChanged
          tagsChanged = swapRes.tagsChanged
          remindersChanged = swapRes.remindersChanged
          hasAnyChange = swapRes.hasAnyChange
          swappedVersion = db.getDataVersion()
          // Mark snapshot DIRTY until Git tree + data/notes.sqlite are finalized below.
          // If any later Git step fails, the next sync will safely regenerate the snapshot from working.sqlite.
          db.setMeta('last_snapshot_version', '0')
        }
      })

      const markFinalized = (): void => {
        if (chosenFinalPath) {
          db.setMeta('last_snapshot_version', String(swappedVersion))
        }
      }

      // WriteGate is now open; apply Git tree update & commit
      if (ahead === 0 && !needsSnapshotCommit && hasRemote) {
        await runGit(['merge', '--ff-only', remoteCommit], opts)
        gitMutated = 'ff'
        markFinalized()
        if (cfg.mirrorExportsMd) {
          db.exportMirrorMarkdown()
        }
        return {
          needsPush: false,
          changedNoteIds,
          foldersChanged,
          noteOrderChanged,
          tagsChanged,
          remindersChanged,
          hasAnyChange,
          mergeReport: combinedReport,
          newSnapVersion: swappedVersion
        }
      }

      if (ahead === 0 && needsSnapshotCommit && hasRemote) {
        // Fast-forward to remote (brings in remote assets/), then layer final merged snapshot on top
        await runGit(['merge', '--ff-only', remoteCommit], opts)
        gitMutated = 'ff'
        fs.mkdirSync(db.paths.dataDir, { recursive: true })
        fs.copyFileSync(chosenFinalPath!, db.paths.snapshotDb)
        fs.writeFileSync(db.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')
        if (cfg.mirrorExportsMd) {
          db.exportMirrorMarkdown()
        }
        const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
        await this.stageAndCommitLocal(cfg, token, `sync(${db.deviceName}): merged edits during pull ${stamp}`)
        markFinalized()
        return {
          needsPush: true,
          changedNoteIds,
          foldersChanged,
          noteOrderChanged,
          tagsChanged,
          remindersChanged,
          hasAnyChange,
          mergeReport: combinedReport,
          newSnapVersion: swappedVersion
        }
      }

      // Diverged (ahead > 0) or remote had no notes.sqlite -> Git merge commit bringing in remote assets/
      try {
        await runGit(['merge', '--no-commit', '--no-ff', remoteCommit], opts)
      } catch {
        // Expected when data/notes.sqlite or mirror files conflict at Git blob level
      }
      gitMutated = 'merge'

      fs.writeFileSync(db.paths.gitignore, VAULT_GITIGNORE_CONTENT, 'utf8')
      if (chosenFinalPath) {
        fs.mkdirSync(db.paths.dataDir, { recursive: true })
        fs.copyFileSync(chosenFinalPath, db.paths.snapshotDb)
      }
      if (cfg.mirrorExportsMd) {
        db.exportMirrorMarkdown()
      }

      const pathsToAdd = ['data/notes.sqlite', '.gitignore']
      if (fs.existsSync(db.paths.assetsDir)) pathsToAdd.push('assets')
      if (cfg.mirrorExportsMd && fs.existsSync(db.paths.exportsDir)) pathsToAdd.push('exports')

      await runGit(['add', '-A', '--', ...pathsToAdd], opts)
      const r = combinedReport
      await runGit(
        [
          'commit',
          '-m',
          `merge(${db.deviceName}): auto-merged notes.sqlite (+${r?.insertedNotes ?? 0} ~${r?.updatedNotes ?? 0} conflicts:${r?.conflictCopiesCreated ?? 0})`
        ],
        opts
      )
      markFinalized()

      return {
        needsPush: true,
        changedNoteIds,
        foldersChanged,
        noteOrderChanged,
        tagsChanged,
        remindersChanged,
        hasAnyChange,
        mergeReport: combinedReport,
        newSnapVersion: swappedVersion
      }
    } catch (err) {
      // Roll back dirty Git state if anything failed mid-integration
      if (gitMutated === 'merge') {
        await runGit(['merge', '--abort'], opts).catch(() => {})
      } else if (gitMutated === 'ff' && preMergeHead) {
        await runGit(['reset', '--hard', preMergeHead], opts).catch(() => {})
      }
      throw err
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // ignore
      }
    }
  }

  public async run(
    trigger: 'manual' | 'scheduled' | 'debounced' | 'quit' | 'resume' | 'online' | 'focus' = 'manual'
  ): Promise<SyncPipelineRunResult> {
    const cfg = this.deps.getConfig()
    const token = this.deps.getToken()
    const startedAt = Date.now()
    let retriedLock = false

    while (true) {
      try {
        return await this.runOnce(trigger)
      } catch (err) {
        const classified = classifySyncError(err, {
          isOnline: this.deps.isOnline ? this.deps.isOnline() : undefined,
          token
        })

        // Retry once after cleaning a stale index.lock when a lock error is encountered
        if (classified.kind === 'lock' && !retriedLock) {
          retriedLock = true
          const lockPath = path.join(this.deps.db.paths.root, '.git', 'index.lock')
          if (fs.existsSync(lockPath)) {
            try {
              const stat = fs.statSync(lockPath)
              const staleMs = this.deps.staleLockMs ?? DEFAULT_STALE_LOCK_MS
              if (Date.now() - stat.mtimeMs >= staleMs) {
                fs.unlinkSync(lockPath)
                continue
              }
            } catch {
              // ignore
            }
          }
        }

        const counts = await this.getAheadBehind(cfg, token)
        if (!this.deps.db.isClosed()) {
          this.deps.db.addSyncLog({
            status: 'error',
            message: classified.userMessage,
            durationMs: Date.now() - startedAt
          })
        }

        return {
          ok: false,
          status: 'error',
          message: classified.userMessage,
          errorKind: classified.kind,
          ahead: counts.ahead,
          behind: counts.behind
        }
      }
    }
  }

  public async compressGitHistory(): Promise<{ ok: boolean; message: string; savedBytes: number }> {
    const db = this.deps.db
    const cfg = this.deps.getConfig()
    const token = this.deps.getToken()
    const opts = this.gitOpts(cfg, token)

    let origBranch: string | null = null
    let tempBranch: string | null = null
    let switchedToTemp = false

    try {
      const beforeBytes = await db.getGitStorageBytes()
      const branch = await this.preflight(cfg, token)
      origBranch = branch

      await this.ensureSnapshotUpToDate(cfg, true)
      if (cfg.mirrorExportsMd) {
        db.exportMirrorMarkdown()
      }

      tempBranch = `compact-${Date.now()}`
      await runGit(['checkout', '--orphan', tempBranch], opts)
      switchedToTemp = true
      const pathsToAdd = ['data/notes.sqlite', '.gitignore']
      if (fs.existsSync(db.paths.assetsDir)) pathsToAdd.push('assets')
      if (cfg.mirrorExportsMd && fs.existsSync(db.paths.exportsDir)) pathsToAdd.push('exports')

      await runGit(['add', '-A', '--', ...pathsToAdd], opts)
      await runGit(
        ['commit', '-m', `chore(${db.deviceName}): compact sqlite history snapshot`],
        opts
      )
      await runGit(['branch', '-M', tempBranch, branch], opts)
      switchedToTemp = false
      await runGit(['gc', '--prune=now', '--aggressive'], opts)

      if (cfg.remoteUrl.trim()) {
        await runGit(['push', '--force-with-lease', 'origin', branch], opts, true)
      }

      const afterBytes = await db.getGitStorageBytes()
      const savedBytes = Math.max(0, beforeBytes - afterBytes)
      const msg = `同步历史压缩完成，释放约 ${(savedBytes / 1024 / 1024).toFixed(2)} MB`
      db.addSyncLog({
        status: 'success',
        commitHash: await this.getCurrentHeadHash(opts),
        message: msg,
        durationMs: 0
      })
      return { ok: true, message: msg, savedBytes }
    } catch (err) {
      // Roll back orphan checkout so HEAD is never stranded on a compact-* branch
      if (switchedToTemp && origBranch) {
        try {
          await runGit(['checkout', '-f', origBranch], opts)
        } catch {
          // ignore rollback error
        }
        if (tempBranch) {
          try {
            await runGit(['branch', '-D', tempBranch], opts)
          } catch {
            // ignore rollback error
          }
        }
      }
      const classified = classifySyncError(err, { token })
      return { ok: false, message: `压缩失败：${classified.userMessage}`, savedBytes: 0 }
    }
  }
}

function readSqliteDataVersion(dbPath: string): number | null {
  let conn: Database.Database | null = null
  try {
    conn = new Database(dbPath, { readonly: true, fileMustExist: true })
    const row = conn
      .prepare(`SELECT value FROM app_meta WHERE key = 'data_version'`)
      .get() as { value: string } | undefined
    return row ? parseInt(row.value, 10) : null
  } catch {
    return null
  } finally {
    try {
      conn?.close()
    } catch {
      // ignore
    }
  }
}

function combineMergeReports(a: MergeReport | null, b: MergeReport): MergeReport {
  if (!a) return b
  return {
    insertedNotes: a.insertedNotes + b.insertedNotes,
    updatedNotes: a.updatedNotes + b.updatedNotes,
    conflictCopiesCreated: a.conflictCopiesCreated + b.conflictCopiesCreated,
    mergedFolders: a.mergedFolders + b.mergedFolders,
    mergedTags: a.mergedTags + b.mergedTags,
    mergedAttachments: a.mergedAttachments + b.mergedAttachments,
    conflictNoteTitles: [...a.conflictNoteTitles, ...b.conflictNoteTitles]
  }
}
