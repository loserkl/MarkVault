import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { redactSensitiveForAi } from '../../shared/ai/hosts'
import type {
  PluginSdkFolderPickResult,
  PluginSdkFolderReadResult,
  PluginSdkFolderSearchMatch,
  PluginSdkFolderSearchResult
} from '../../shared/types'

export type PluginSdkRateAction =
  | 'pickFolder'
  | 'searchFolder'
  | 'readFolderFile'
  | 'captureRegion'
  | 'ocrImage'
  | 'readClipboardImage'

const RATE_LIMITS: Record<PluginSdkRateAction, { max: number; windowMs: number }> = {
  pickFolder: { max: 4, windowMs: 30_000 },
  searchFolder: { max: 15, windowMs: 10_000 },
  readFolderFile: { max: 30, windowMs: 10_000 },
  captureRegion: { max: 4, windowMs: 30_000 },
  ocrImage: { max: 8, windowMs: 30_000 },
  readClipboardImage: { max: 10, windowMs: 15_000 }
}

const SCOPE_TTL_MS = 30 * 60_000
const MAX_SCOPES_PER_OWNER = 6
const MAX_WALK_DEPTH = 8
const MAX_WALK_ENTRIES = 1_500
const MAX_SEARCH_BUDGET_MS = 4_000
const MAX_CONTENT_SCAN_FILES = 400
const MAX_CONTENT_SCAN_FILE_BYTES = 512 * 1024
const MAX_READ_FILE_BYTES = 256 * 1024
const DEFAULT_READ_CHARS = 32_000
const MAX_READ_CHARS = 64_000
const MIN_READ_CHARS = 256

const SKIP_DIR_NAMES = new Set([
  '.git',
  '.svn',
  '.hg',
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.npm',
  '.pnpm-store',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'venv',
  '.venv',
  '__pycache__',
  'pods',
  'deriveddata',
  'target',
  'vendor',
  '.trash',
  'keychains'
])

const BLOCKED_EXACT_FILES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.ds_store',
  'known_hosts',
  'authorized_keys',
  'credentials.json'
])

const BLOCKED_FILE_PATTERNS: readonly RegExp[] = [
  /^\.env(?:\..+)?$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ovpn)$/i,
  /^id_(?:rsa|ed25519|ecdsa|dsa)(?:\..*)?$/i,
  /^secrets\..+$/i,
  /^service-account.*\.json$/i,
  /^.*secret.*\.json$/i,
  /^.*token.*\.json$/i
]

function normalizePluginId(pluginId: string): string {
  const clean = typeof pluginId === 'string' ? pluginId.trim().slice(0, 80) : ''
  return clean || 'offline-app'
}

export function isBlockedSdkFilename(name: string): boolean {
  const lower = name.trim().toLowerCase()
  if (!lower) return true
  if (BLOCKED_EXACT_FILES.has(lower)) return true
  return BLOCKED_FILE_PATTERNS.some((re) => re.test(lower))
}

export function isSensitiveRootDir(realDir: string, homeDir = os.homedir()): boolean {
  const resolved = path.resolve(realDir)
  const root = path.parse(resolved).root
  if (resolved === root) return true

  let realHome = ''
  try {
    realHome = fs.realpathSync(homeDir)
  } catch {
    realHome = path.resolve(homeDir)
  }
  const normalizedTarget = process.platform === 'win32' ? resolved.toLowerCase() : resolved
  const normalizedHome = process.platform === 'win32' ? realHome.toLowerCase() : realHome

  if (normalizedTarget === normalizedHome) return true

  const sensitiveUnderHome = [
    path.join(realHome, '.ssh'),
    path.join(realHome, '.aws'),
    path.join(realHome, '.gnupg'),
    path.join(realHome, '.kube'),
    path.join(realHome, 'Library'),
    path.join(realHome, 'AppData')
  ]
  const dynamicWinDirs = [
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
    process.env.ProgramData,
    process.env.SystemRoot,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)']
  ].filter((v): v is string => Boolean(v && v.trim()))
  const sensitiveSystemDirs = [
    '/etc',
    '/private/etc',
    '/System',
    '/usr',
    '/bin',
    '/sbin',
    'C:\\Windows',
    'C:\\Program Files',
    'C:\\Program Files (x86)',
    'C:\\ProgramData',
    ...dynamicWinDirs
  ]
  for (const s of [...sensitiveUnderHome, ...sensitiveSystemDirs]) {
    let realS = path.resolve(s)
    try {
      realS = fs.realpathSync(s)
    } catch {
      // path may not exist on this OS; still compare normalized resolved path
    }
    const ns = process.platform === 'win32' ? realS.toLowerCase() : realS
    if (normalizedTarget === ns || normalizedTarget.startsWith(ns + path.sep)) {
      return true
    }
  }
  return false
}

function isInsideDir(candidateReal: string, rootReal: string): boolean {
  const a = process.platform === 'win32' ? candidateReal.toLowerCase() : candidateReal
  const b = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  return a === b || a.startsWith(b + path.sep)
}

function isBinaryBuffer(buf: Buffer, checkLen: number): boolean {
  const len = Math.min(buf.length, checkLen)
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

function toPosixRelative(rootReal: string, targetReal: string): string {
  const rel = path.relative(rootReal, targetReal)
  return rel.split(path.sep).join('/')
}

/**
 * Sliding-window per-(owner, plugin, action) rate limiter preventing runaway scripts.
 */
export class PluginSdkRateLimiter {
  private readonly buckets = new Map<string, number[]>()

  public check(ownerId: number, pluginId: string, action: PluginSdkRateAction, now = Date.now()): {
    allowed: boolean
    retryAfterMs?: number
  } {
    const rule = RATE_LIMITS[action]
    const key = `${ownerId}:${normalizePluginId(pluginId)}:${action}`
    const cutoff = now - rule.windowMs
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff)
    if (timestamps.length >= rule.max) {
      this.buckets.set(key, timestamps)
      const oldest = timestamps[0]
      return {
        allowed: false,
        retryAfterMs: Math.max(100, oldest + rule.windowMs - now)
      }
    }
    timestamps.push(now)
    this.buckets.set(key, timestamps)
    return { allowed: true }
  }

  public revokeOwner(ownerId: number): void {
    const prefix = `${ownerId}:`
    for (const key of Array.from(this.buckets.keys())) {
      if (key.startsWith(prefix)) this.buckets.delete(key)
    }
  }

  public clear(): void {
    this.buckets.clear()
  }
}

interface FolderScopeEntry {
  scopeId: string
  ownerId: number
  pluginId: string
  realRoot: string
  folderName: string
  createdAt: number
  lastUsedAt: number
}

/**
 * Token-isolated read-only folder jail for AI-generated plugins.
 * Plugins never supply or receive raw OS paths — only opaque `scopeId` tokens & POSIX relative paths.
 */
export class PluginSdkFolderScopeManager {
  private readonly scopes = new Map<string, FolderScopeEntry>()
  private realHomeNormalized: string

  constructor(
    private readonly rateLimiter: PluginSdkRateLimiter,
    private readonly homeDir = os.homedir()
  ) {
    try {
      this.realHomeNormalized = path.resolve(fs.realpathSync(this.homeDir))
    } catch {
      this.realHomeNormalized = path.resolve(this.homeDir)
    }
    if (process.platform === 'win32') {
      this.realHomeNormalized = this.realHomeNormalized.toLowerCase()
    }
  }

  public registerScope(
    ownerId: number,
    pluginId: string,
    rawDir: string,
    now = Date.now()
  ): PluginSdkFolderPickResult {
    const pid = normalizePluginId(pluginId)
    let realRoot = ''
    try {
      realRoot = fs.realpathSync(rawDir)
      const st = fs.statSync(realRoot)
      if (!st.isDirectory()) {
        return { ok: false, error: '所选路径不是有效目录' }
      }
    } catch {
      return { ok: false, error: '无法访问所选目录' }
    }

    if (isSensitiveRootDir(realRoot, this.homeDir)) {
      return {
        ok: false,
        error: '出于安全限制，不允许对系统根目录、用户主目录或敏感凭据目录授权'
      }
    }

    this.pruneExpired(now)

    const ownerScopes = Array.from(this.scopes.values())
      .filter((s) => s.ownerId === ownerId)
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
    while (ownerScopes.length >= MAX_SCOPES_PER_OWNER) {
      const oldest = ownerScopes.shift()
      if (oldest) this.scopes.delete(oldest.scopeId)
    }

    const scopeId = `mvf_${crypto.randomBytes(16).toString('hex')}`
    const folderName = path.basename(realRoot) || '已授权目录'
    this.scopes.set(scopeId, {
      scopeId,
      ownerId,
      pluginId: pid,
      realRoot,
      folderName,
      createdAt: now,
      lastUsedAt: now
    })

    return { ok: true, scopeId, folderName }
  }

  public revokeOwner(ownerId: number): void {
    for (const [id, entry] of Array.from(this.scopes.entries())) {
      if (entry.ownerId === ownerId) this.scopes.delete(id)
    }
  }

  public clear(): void {
    this.scopes.clear()
  }

  public getActiveScopeCount(): number {
    return this.scopes.size
  }

  private pruneExpired(now: number): void {
    for (const [id, entry] of Array.from(this.scopes.entries())) {
      if (now - entry.lastUsedAt > SCOPE_TTL_MS) {
        this.scopes.delete(id)
      }
    }
  }

  private resolveScope(
    ownerId: number,
    pluginId: string,
    scopeId: string,
    now = Date.now()
  ): { scope: FolderScopeEntry } | { error: string } {
    this.pruneExpired(now)
    const id = typeof scopeId === 'string' ? scopeId.trim() : ''
    if (!id) return { error: '请先选择授权目录' }
    const entry = this.scopes.get(id)
    if (!entry) return { error: '目录授权已过期或无效，请重新选择目录' }
    const pid = normalizePluginId(pluginId)
    if (entry.ownerId !== ownerId || entry.pluginId !== pid) {
      return { error: '无权访问该目录授权令牌' }
    }
    entry.lastUsedAt = now
    return { scope: entry }
  }

  private isBlockedDirName(name: string, currentDirReal: string): boolean {
    const lower = name.trim().toLowerCase()
    if (!lower) return true
    if (SKIP_DIR_NAMES.has(lower)) return true
    if (lower === 'library' || lower === 'appdata') {
      const parentNorm =
        process.platform === 'win32'
          ? path.dirname(currentDirReal).toLowerCase()
          : path.dirname(currentDirReal)
      if (parentNorm === this.realHomeNormalized) return true
    }
    return false
  }

  private isBlockedResolvedRelative(scopeRootReal: string, targetReal: string, isDir: boolean): boolean {
    const rel = toPosixRelative(scopeRootReal, targetReal)
    if (!rel) return false
    const parts = rel.split('/').filter(Boolean)
    const dirParts = isDir ? parts : parts.slice(0, -1)
    let acc = scopeRootReal
    for (const seg of dirParts) {
      acc = path.join(acc, seg)
      if (this.isBlockedDirName(seg, acc)) return true
    }
    if (!isDir && parts.length > 0 && isBlockedSdkFilename(parts[parts.length - 1])) {
      return true
    }
    return false
  }

  public async searchFolder(
    ownerId: number,
    pluginId: string,
    scopeId: string,
    options?: {
      query?: string
      mode?: 'name' | 'content'
      extensions?: string[]
      maxResults?: number
    },
    now = Date.now()
  ): Promise<PluginSdkFolderSearchResult> {
    const pid = normalizePluginId(pluginId)
    const scopeRes = this.resolveScope(ownerId, pid, scopeId, now)
    if ('error' in scopeRes) {
      return { ok: false, items: [], truncated: false, scannedFiles: 0, error: scopeRes.error }
    }
    const rate = this.rateLimiter.check(ownerId, pid, 'searchFolder', now)
    if (!rate.allowed) {
      return {
        ok: false,
        items: [],
        truncated: false,
        scannedFiles: 0,
        error: '目录搜索过于频繁，请稍候再试'
      }
    }

    const { scope } = scopeRes
    const queryRaw = typeof options?.query === 'string' ? options.query.trim().slice(0, 120) : ''
    const queryLower = queryRaw.toLowerCase()
    const mode: 'name' | 'content' = options?.mode === 'content' ? 'content' : 'name'
    const maxResults = Math.max(1, Math.min(80, Math.round(Number(options?.maxResults) || 40)))
    const extFilter = new Set<string>(
      Array.isArray(options?.extensions)
        ? options.extensions
            .slice(0, 12)
            .map((e) => String(e ?? '').trim().toLowerCase())
            .filter(Boolean)
            .map((e) => (e.startsWith('.') ? e : `.${e}`))
        : []
    )

    if (mode === 'content' && !queryLower) {
      return {
        ok: false,
        folderName: scope.folderName,
        items: [],
        truncated: false,
        scannedFiles: 0,
        error: '全文检索需要提供搜索关键词'
      }
    }

    const deadline = Date.now() + MAX_SEARCH_BUDGET_MS
    const items: PluginSdkFolderSearchMatch[] = []
    const visitedDirs = new Set<string>([scope.realRoot])
    const visitedFiles = new Set<string>()
    let visitedEntries = 0
    let scannedFiles = 0
    let contentScanned = 0
    let truncated = false

    const queue: Array<{ dirReal: string; depth: number }> = [{ dirReal: scope.realRoot, depth: 0 }]

    while (queue.length > 0) {
      if (Date.now() > deadline || items.length >= maxResults) {
        truncated = true
        break
      }
      const current = queue.shift()!
      let dirents: fs.Dirent[]
      try {
        dirents = await fsp.readdir(current.dirReal, { withFileTypes: true })
      } catch {
        continue
      }

      for (const dirent of dirents) {
        if (Date.now() > deadline || items.length >= maxResults || visitedEntries >= MAX_WALK_ENTRIES) {
          truncated = true
          break
        }
        visitedEntries++
        const candidatePath = path.join(current.dirReal, dirent.name)

        let targetReal = ''
        let st: fs.Stats
        try {
          targetReal = await fsp.realpath(candidatePath)
          if (!isInsideDir(targetReal, scope.realRoot)) continue
          st = await fsp.stat(targetReal)
        } catch {
          continue
        }

        if (st.isDirectory()) {
          if (
            current.depth < MAX_WALK_DEPTH &&
            !visitedDirs.has(targetReal) &&
            !this.isBlockedDirName(dirent.name, targetReal) &&
            !this.isBlockedResolvedRelative(scope.realRoot, targetReal, true)
          ) {
            visitedDirs.add(targetReal)
            queue.push({ dirReal: targetReal, depth: current.depth + 1 })
          }
          continue
        }

        if (!st.isFile()) continue
        if (visitedFiles.has(targetReal)) continue
        const realName = path.basename(targetReal)
        if (
          isBlockedSdkFilename(dirent.name) ||
          isBlockedSdkFilename(realName) ||
          this.isBlockedResolvedRelative(scope.realRoot, targetReal, false)
        ) {
          continue
        }
        visitedFiles.add(targetReal)

        scannedFiles++
        const ext = path.extname(realName).toLowerCase()
        if (extFilter.size > 0 && !extFilter.has(ext)) continue

        const relativePath = toPosixRelative(scope.realRoot, targetReal)
        if (!relativePath) continue

        if (mode === 'name') {
          if (!queryLower || relativePath.toLowerCase().includes(queryLower)) {
            items.push({
              relativePath,
              name: realName,
              size: st.size,
              ext,
              modifiedAt: Math.round(st.mtimeMs)
            })
          }
          continue
        }

        // Content search mode
        if (contentScanned >= MAX_CONTENT_SCAN_FILES) {
          truncated = true
          break
        }
        if (st.size > MAX_CONTENT_SCAN_FILE_BYTES) continue
        contentScanned++

        try {
          const fh = await fsp.open(targetReal, 'r')
          let buf: Buffer
          try {
            const readLen = Math.min(st.size, MAX_CONTENT_SCAN_FILE_BYTES)
            buf = Buffer.alloc(readLen)
            const res = await fh.read(buf, 0, readLen, 0)
            buf = buf.subarray(0, res.bytesRead)
          } finally {
            await fh.close()
          }
          if (isBinaryBuffer(buf, 1024)) continue
          const text = buf.toString('utf8')
          const idx = text.toLowerCase().indexOf(queryLower)
          if (idx === -1) continue

          // Compute matched 1-based line number & single-line excerpt
          const before = text.slice(0, idx)
          const lineNum = before.split('\n').length
          const lineStart = before.lastIndexOf('\n') + 1
          const nextNl = text.indexOf('\n', idx)
          const lineEnd = nextNl === -1 ? text.length : nextNl
          const rawLine = text.slice(lineStart, Math.min(lineEnd, lineStart + 220)).trim()
          const safeSnippet = redactSensitiveForAi(rawLine.slice(0, 200)).text

          items.push({
            relativePath,
            name: realName,
            size: st.size,
            ext,
            modifiedAt: Math.round(st.mtimeMs),
            line: lineNum,
            snippet: safeSnippet
          })
        } catch {
          // ignore unreadable file
        }
      }
    }

    return {
      ok: true,
      folderName: scope.folderName,
      items,
      truncated,
      scannedFiles
    }
  }

  public async readFolderFile(
    ownerId: number,
    pluginId: string,
    scopeId: string,
    relativePath: string,
    maxChars?: number,
    now = Date.now()
  ): Promise<PluginSdkFolderReadResult> {
    const pid = normalizePluginId(pluginId)
    const scopeRes = this.resolveScope(ownerId, pid, scopeId, now)
    if ('error' in scopeRes) {
      return { ok: false, error: scopeRes.error }
    }
    const rate = this.rateLimiter.check(ownerId, pid, 'readFolderFile', now)
    if (!rate.allowed) {
      return { ok: false, error: '文件读取过于频繁，请稍候再试' }
    }

    const rawRel = typeof relativePath === 'string' ? relativePath.trim() : ''
    if (
      !rawRel ||
      rawRel.includes('\0') ||
      path.isAbsolute(rawRel) ||
      /^[A-Za-z]:/.test(rawRel)
    ) {
      return { ok: false, error: '非法文件路径' }
    }

    const segments = rawRel.replace(/\\/g, '/').split('/').filter(Boolean)
    if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
      return { ok: false, error: '禁止越出授权目录范围' }
    }
    const fileName = segments[segments.length - 1]
    if (isBlockedSdkFilename(fileName)) {
      return { ok: false, error: '出于安全策略，不允许读取敏感配置文件或密钥文件' }
    }
    for (let i = 0; i < segments.length - 1; i++) {
      if (SKIP_DIR_NAMES.has(segments[i].toLowerCase())) {
        return { ok: false, error: '该目录位于安全忽略列表内，不支持读取' }
      }
    }

    const { scope } = scopeRes
    const joined = path.resolve(scope.realRoot, ...segments)
    if (!isInsideDir(joined, scope.realRoot)) {
      return { ok: false, error: '禁止越出授权目录范围' }
    }

    let targetReal = ''
    let st: fs.Stats
    try {
      targetReal = await fsp.realpath(joined)
      if (!isInsideDir(targetReal, scope.realRoot)) {
        return { ok: false, error: '禁止通过符号链接访问授权目录外的文件' }
      }
      st = await fsp.stat(targetReal)
    } catch {
      return { ok: false, error: '目标文件不存在或无法访问' }
    }

    if (!st.isFile()) {
      return { ok: false, error: '只能读取普通文件' }
    }
    if (this.isBlockedResolvedRelative(scope.realRoot, targetReal, false)) {
      return { ok: false, error: '出于安全策略，不允许通过符号链接读取敏感文件或受限目录' }
    }
    if (st.size > MAX_READ_FILE_BYTES) {
      return { ok: false, error: '文件超过 256 KB 只读上限，请用文本/日志截取方式查看' }
    }

    try {
      const buf = await fsp.readFile(targetReal)
      if (isBinaryBuffer(buf, 2048)) {
        return { ok: false, error: '检测到二进制文件，暂不支持文本读取' }
      }
      const charBudget = Math.max(
        MIN_READ_CHARS,
        Math.min(MAX_READ_CHARS, Math.round(Number(maxChars) || DEFAULT_READ_CHARS))
      )
      const fullText = buf.toString('utf8')
      const clipped = fullText.length > charBudget ? fullText.slice(0, charBudget) : fullText
      const safeText = redactSensitiveForAi(clipped).text
      return {
        ok: true,
        relativePath: toPosixRelative(scope.realRoot, targetReal),
        content: safeText,
        truncated: fullText.length > charBudget,
        size: st.size
      }
    } catch {
      return { ok: false, error: '读取文件失败' }
    }
  }
}

export class PluginSdkBridgeService {
  public readonly rateLimiter = new PluginSdkRateLimiter()
  public readonly folders = new PluginSdkFolderScopeManager(this.rateLimiter)

  public checkRate(
    ownerId: number,
    pluginId: string,
    action: PluginSdkRateAction,
    now = Date.now()
  ): { allowed: boolean; retryAfterMs?: number } {
    return this.rateLimiter.check(ownerId, pluginId, action, now)
  }

  public revokeOwner(ownerId: number): void {
    this.folders.revokeOwner(ownerId)
    this.rateLimiter.revokeOwner(ownerId)
  }

  public clear(): void {
    this.folders.clear()
    this.rateLimiter.clear()
  }
}
