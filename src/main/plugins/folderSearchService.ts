import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Stats } from 'node:fs'
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import {
  getParentDirectoryPath,
  isPreviewTextPath,
  isWindowsDriveRootPath,
  matchesSearchCategory,
  parseAdvancedSearchTokens,
  parseDirectPathInput,
  type ParsedAdvancedSearchQuery
} from '../../shared/folderSearchActions'
import {
  PATH_SEARCH_QUERY_LIMIT,
  type FolderDirectoryListOptions,
  type FolderPathResolveResult,
  type FolderSearchCategory,
  type FolderSearchOptions,
  type FolderSearchQuickScope,
  type FolderSearchSort,
  type PathSearchMatch,
  type PathSearchResult
} from '../../shared/workbenchTypes'

const MAX_RESULTS = 60
const MAX_INDEX_PATHS = 280
const MAX_STAT_FOR_SORT = 160
const DEFAULT_DIRECT_LIST_LIMIT = 5_000
const DEFAULT_RECURSIVE_LIST_LIMIT = 2_000
const MAX_DIRECTORY_LIST_LIMIT = 5_000
const RECURSIVE_LIST_BUDGET_MS = 5_000
const LIST_STAT_BATCH = 64
const OS_HIDDEN_JUNK_LOWER = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])
const CONTENT_SCAN_CONCURRENCY = 16
const CONTENT_SCAN_BUDGET_MS = 7_500
const MAX_CONTENT_SCAN_FILES = 4_000
const MAX_CONTENT_FILE_BYTES = 2 * 1024 * 1024
const MAX_INDEX_OUTPUT = 4 * 1024 * 1024
const INDEX_STAT_BATCH = 64
const SCAN_CONCURRENCY = process.platform === 'win32' ? 64 : 48
const FOLDER_SCAN_BUDGET_MS = 6_000
const SYSTEM_SCAN_BUDGET_MS = 8_500
const MAX_CACHE_ENTRIES = 800_000
const MIN_CACHE_ENTRIES = 1_000
const MAX_CACHED_SCOPES = 4
const CACHE_TTL_MS = 180_000
const INDEX_QUERY_CACHE_TTL_MS = 15_000
const INDEX_QUERY_CACHE_MAX = 32
const PREFIX_INDEX_CACHE_MAX = 16
const WINDOWS_WORKER_IDLE_MS = 45_000
const WINDOWS_DRIVE_CACHE_TTL_MS = 60_000
const LARGE_FOLDER_TIER1_ELAPSED_MS = 350
const LARGE_FOLDER_TIER1_MIN_ENTRIES = 5_000
const LARGE_FOLDER_TIER1_MIN_DEFERRED = 64
const MAC_PACKAGE_SUFFIX =
  /\.(app|bundle|framework|pkg|plugin|prefpane|workflow|photoslibrary|musiclibrary|tvlibrary|kext|xpc|appex)$/i

const DEFERRED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'Pods',
  'DerivedData',
  'venv',
  '.venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  'Caches',
  'Cache',
  'CachedData',
  'Code Cache',
  'GPUCache',
  'Service Worker',
  'IndexedDB',
  'Local Storage',
  'Logs',
  '.cache',
  '.npm',
  '.pnpm-store',
  '.yarn',
  '.gradle',
  '.m2',
  '.cargo',
  'bower_components',
  'coverage',
  '.Trash',
  'Trash',
  'site-packages',
  '$Recycle.Bin',
  'System Volume Information',
  '.vs',
  '__MACOSX'
])

const DEFERRED_DIR_NAMES_LOWER = new Set(Array.from(DEFERRED_DIR_NAMES, (n) => n.toLowerCase()))

const WIN_DRIVE_ROOT_SKIP = new Set([
  '$recycle.bin',
  'system volume information',
  '$windows.~bt',
  '$windows.~ws',
  '$winreagent',
  'recovery',
  'config.msi',
  'msocache',
  'perflogs',
  'documents and settings',
  'onedrivetemp',
  'found.000',
  'boot',
  'efi'
])

const WIN_DRIVE_ROOT_TIER3 = new Set([
  'windows',
  'windows.old',
  'program files',
  'program files (x86)',
  'programdata'
])

const WIN_WINDOWS_SUBDIR_SKIP = new Set([
  'winsxs',
  'servicing',
  'installer',
  'softwaredistribution',
  'assembly',
  'temp',
  'logs',
  'prefetch',
  'csc',
  'catroot',
  'catroot2',
  'system32\\driverstore',
  'system32\\config',
  'syswow64\\config'
])

const WIN_HOME_LEGACY_JUNCTIONS = new Set([
  'application data',
  'cookies',
  'local settings',
  'my documents',
  'nethood',
  'printhood',
  'recent',
  'sendto',
  'start menu',
  'templates'
])

function normalizeWinComparablePath(p: string): string {
  return p.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
}

/**
 * Classifies Windows OS / NTFS system directories so whole-disk & folder fallback scans
 * skip noisy/inaccessible OS internals (WinSxS, $Recycle.Bin, legacy NTFS junctions) and
 * defer Program Files / Windows / AppData to Tier 3 without touching user project folders.
 */
export function classifyWindowsSystemDir(
  fullPath: string,
  name: string,
  homeDir: string,
  isSystemScope = true
): 'skip' | 3 | 2 | null {
  const norm = normalizeWinComparablePath(fullPath)
  const lowerName = name.toLowerCase()

  // Drive-root match: e.g. c:\windows, d:\$recycle.bin
  const driveMatch = /^[a-z]:\\(.+)$/.exec(norm)
  if (driveMatch) {
    const rel = driveMatch[1]
    if (!rel.includes('\\')) {
      if (WIN_DRIVE_ROOT_SKIP.has(rel)) return 'skip'
      if (isSystemScope && WIN_DRIVE_ROOT_TIER3.has(rel)) return 3
    } else if (rel.startsWith('windows\\')) {
      const winSub = rel.slice('windows\\'.length)
      if (WIN_WINDOWS_SUBDIR_SKIP.has(winSub)) return 'skip'
    }
  }

  // Legacy NTFS junctions directly under %USERPROFILE% and AppData\Local\Temp
  const normHome = normalizeWinComparablePath(homeDir)
  if (normHome && norm.startsWith(`${normHome}\\`)) {
    const relHome = norm.slice(normHome.length + 1)
    if (!relHome.includes('\\')) {
      if (WIN_HOME_LEGACY_JUNCTIONS.has(relHome)) return 'skip'
      if (isSystemScope && relHome === 'appdata') return 3
    } else if (
      relHome === 'appdata\\local\\temp' ||
      relHome === 'appdata\\local\\application data' ||
      relHome === 'appdata\\local\\history' ||
      relHome === 'appdata\\local\\temporary internet files' ||
      relHome === 'appdata\\local\\microsoft\\windows\\inetcache' ||
      relHome === 'appdata\\local\\microsoft\\windows\\webcache'
    ) {
      return 'skip'
    }
  }

  if (lowerName === '$recycle.bin' || lowerName === 'system volume information') {
    return 'skip'
  }
  return null
}

const MAC_SKIP_ABS = new Set([
  '/dev',
  '/System/Volumes/Data',
  '/System/Volumes/Preboot',
  '/System/Volumes/VM',
  '/System/Volumes/Update',
  '/System/Volumes/Hardware',
  '/System/Volumes/xarts',
  '/System/Volumes/iSCPreboot',
  '/cores',
  '/net',
  '/home',
  '/private/var/vm',
  '/private/var/folders'
])

const LINUX_SKIP_ABS = new Set(['/proc', '/sys', '/dev', '/run'])

const MAC_TIER2_ABS = new Set(['/opt'])

function getMacTier3Abs(): Set<string> {
  const home = homedir()
  return new Set([
    '/System',
    '/usr',
    '/bin',
    '/sbin',
    '/private',
    '/Library',
    path.join(home, 'Library'),
    path.join(home, '.Trash')
  ])
}

type PathKind = PathSearchMatch['kind']

interface SearchCandidate {
  path: string
  kind?: PathKind
  depth?: number
}

interface PathResults {
  paths: SearchCandidate[]
  limited: boolean
}

export interface CompactScopeIndex {
  scopeKey: string
  roots: string[]
  names: string[]
  foldedNames: string[]
  parents: Int32Array
  kinds: Uint8Array
  depths: Uint8Array
  complete: boolean
  builtAt: number
}

interface InFlightBuild {
  tier1Promise: Promise<CompactScopeIndex>
  fullPromise: Promise<CompactScopeIndex>
  startedAt: number
  generation: number
  cancel: () => void
}

interface PrefixIndexCacheEntry {
  platform: NodeJS.Platform
  scopeNorm: string
  token: string
  paths: SearchCandidate[]
  cachedAt: number
}

const SYSTEM_SCOPE_KEY = '__MARKVAULT_SYSTEM__'
const scopeCache = new Map<string, CompactScopeIndex>()
const inFlightBuilds = new Map<string, InFlightBuild>()
const scopeGenerations = new Map<string, number>()
const indexQueryCache = new Map<string, { res: PathResults; cachedAt: number }>()
const prefixIndexCache: PrefixIndexCacheEntry[] = []
let cachedWindowsRoots: { roots: string[]; cachedAt: number } | null = null
let systemIndexEmptyAt = 0
let cacheSweepTimer: ReturnType<typeof setTimeout> | null = null

function scheduleCacheSweep(): void {
  if (cacheSweepTimer) return
  cacheSweepTimer = setTimeout(() => {
    cacheSweepTimer = null
    const now = Date.now()
    for (const [key, entry] of scopeCache) {
      if (now - entry.builtAt >= CACHE_TTL_MS) {
        scopeCache.delete(key)
      }
    }
    for (const [key, entry] of indexQueryCache) {
      if (now - entry.cachedAt >= INDEX_QUERY_CACHE_TTL_MS) {
        indexQueryCache.delete(key)
      }
    }
    for (let i = prefixIndexCache.length - 1; i >= 0; i--) {
      if (now - prefixIndexCache[i].cachedAt >= INDEX_QUERY_CACHE_TTL_MS) {
        prefixIndexCache.splice(i, 1)
      }
    }
    if (scopeCache.size > 0 || indexQueryCache.size > 0 || prefixIndexCache.length > 0) scheduleCacheSweep()
  }, CACHE_TTL_MS)
  cacheSweepTimer.unref()
}

export function clearFolderSearchCache(): number {
  const evicted = scopeCache.size
  for (const build of inFlightBuilds.values()) {
    build.cancel()
  }
  scopeCache.clear()
  inFlightBuilds.clear()
  scopeGenerations.clear()
  indexQueryCache.clear()
  prefixIndexCache.length = 0
  cachedWindowsRoots = null
  systemIndexEmptyAt = 0
  disposeWindowsSearchWorker()
  if (cacheSweepTimer) {
    clearTimeout(cacheSweepTimer)
    cacheSweepTimer = null
  }
  return evicted
}

// Windows Search 查询通过 stdin 传入。PowerShell 命令本身与查询内容无关。
const WINDOWS_SEARCH_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$connection = [System.Data.OleDb.OleDbConnection]::new('Provider=Search.CollatorDSO.1;Extended Properties="Application=Windows";')
try {
  $connection.Open()
  $command = $connection.CreateCommand()
  $command.CommandText = [Console]::In.ReadToEnd()
  $command.CommandTimeout = 4
  $reader = $command.ExecuteReader()
  try {
    while ($reader.Read()) {
      if (!$reader.IsDBNull(0)) {
        [Console]::Write($reader.GetString(0))
        [Console]::Write([char]0)
      }
    }
  } finally {
    $reader.Dispose()
  }
} finally {
  $connection.Dispose()
}
`

// 持久复用的 Windows Search PowerShell OLEDB Worker：避免每次按键重复冷启动 powershell.exe + CLR (~500-900ms)，空闲 45s 自动退出释放内存。
const WINDOWS_PERSISTENT_WORKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$connection = [System.Data.OleDb.OleDbConnection]::new('Provider=Search.CollatorDSO.1;Extended Properties="Application=Windows";')
$connection.Open()
try {
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line -or $line -eq '__EXIT__') { break }
    $sep = $line.IndexOf('|')
    if ($sep -le 0) { continue }
    $reqId = $line.Substring(0, $sep)
    $sqlB64 = $line.Substring($sep + 1)
    try {
      if ($connection.State -ne [System.Data.ConnectionState]::Open) { $connection.Open() }
      $sql = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($sqlB64))
      $command = $connection.CreateCommand()
      $command.CommandText = $sql
      $command.CommandTimeout = 4
      $reader = $command.ExecuteReader()
      try {
        [Console]::Write("__MV_BEGIN__:$reqId" + [char]0)
        while ($reader.Read()) {
          if (!$reader.IsDBNull(0)) {
            [Console]::Write($reader.GetString(0))
            [Console]::Write([char]0)
          }
        }
        [Console]::Write("__MV_END__:$reqId" + [char]0)
        [Console]::Out.Flush()
      } finally {
        $reader.Dispose()
        $command.Dispose()
      }
    } catch {
      $msg = ($_.Exception.Message -replace '[\\r\\n\\0]+', ' ')
      [Console]::Write("__MV_ERR__:$reqId:$msg" + [char]0)
      [Console]::Out.Flush()
    }
  }
} finally {
  $connection.Dispose()
}
`

class WinSearchQueryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WinSearchQueryError'
  }
}

interface PendingWinQuery {
  id: string
  sql: string
  signal: AbortSignal
  acceptCandidate?: (candidatePath: string) => boolean
  paths: SearchCandidate[]
  limited: boolean
  started: boolean
  resolve: (res: PathResults) => void
  reject: (err: unknown) => void
  cleanupAbort: () => void
}

type WinWorkerProcess = ChildProcessByStdio<Writable, Readable, null>

let winWorkerProc: WinWorkerProcess | null = null
let winWorkerIdleTimer: ReturnType<typeof setTimeout> | null = null
let winWorkerPendingBuf = ''
let winWorkerActive: PendingWinQuery | null = null
const winWorkerQueue: PendingWinQuery[] = []
let winWorkerSeq = 0
let winWorkerUnavailableUntil = 0

function clearWinWorkerIdleTimer(): void {
  if (winWorkerIdleTimer) {
    clearTimeout(winWorkerIdleTimer)
    winWorkerIdleTimer = null
  }
}

function scheduleWinWorkerIdleTimer(): void {
  clearWinWorkerIdleTimer()
  if (!winWorkerProc || winWorkerActive || winWorkerQueue.length > 0) return
  winWorkerIdleTimer = setTimeout(() => {
    winWorkerIdleTimer = null
    disposeWindowsSearchWorker()
  }, WINDOWS_WORKER_IDLE_MS)
  winWorkerIdleTimer.unref()
}

export function disposeWindowsSearchWorker(): void {
  clearWinWorkerIdleTimer()
  const proc = winWorkerProc
  winWorkerProc = null
  winWorkerPendingBuf = ''
  if (proc) {
    try {
      proc.stdin.end('__EXIT__\n')
    } catch {
      // ignore
    }
    try {
      proc.kill()
    } catch {
      // ignore
    }
  }
  const err = new Error('Windows Search 工作进程已重置')
  if (winWorkerActive) {
    const cur = winWorkerActive
    winWorkerActive = null
    cur.cleanupAbort()
    cur.reject(cur.signal.aborted ? cur.signal.reason : err)
  }
  while (winWorkerQueue.length > 0) {
    const queued = winWorkerQueue.shift()!
    queued.cleanupAbort()
    queued.reject(queued.signal.aborted ? queued.signal.reason : err)
  }
}

function pumpWinWorkerQueue(): void {
  if (winWorkerActive || winWorkerQueue.length === 0) {
    scheduleWinWorkerIdleTimer()
    return
  }
  const proc = ensureWindowsSearchWorker()
  if (!proc) {
    const err = new Error('Windows Search 暂不可用，可以选择目录搜索')
    while (winWorkerQueue.length > 0) {
      const q = winWorkerQueue.shift()!
      q.cleanupAbort()
      q.reject(q.signal.aborted ? q.signal.reason : err)
    }
    return
  }
  while (winWorkerQueue.length > 0) {
    const next = winWorkerQueue.shift()!
    if (next.signal.aborted) {
      next.cleanupAbort()
      next.reject(next.signal.reason)
      continue
    }
    clearWinWorkerIdleTimer()
    winWorkerActive = next
    const payload = `${next.id}|${Buffer.from(next.sql, 'utf8').toString('base64')}\n`
    try {
      proc.stdin.write(payload)
    } catch (writeErr) {
      winWorkerActive = null
      next.cleanupAbort()
      next.reject(writeErr)
      disposeWindowsSearchWorker()
    }
    return
  }
  scheduleWinWorkerIdleTimer()
}

function ensureWindowsSearchWorker(): WinWorkerProcess | null {
  if (process.platform !== 'win32' || process.env.VITEST) return null
  if (Date.now() < winWorkerUnavailableUntil) return null
  if (winWorkerProc && !winWorkerProc.killed && winWorkerProc.exitCode === null) {
    return winWorkerProc
  }
  try {
    const powershell = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    const script = Buffer.from(WINDOWS_PERSISTENT_WORKER_SCRIPT, 'utf16le').toString('base64')
    const child = spawn(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
    )
    winWorkerProc = child
    winWorkerPendingBuf = ''

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (winWorkerProc !== child) return
      winWorkerPendingBuf += chunk
      let nul = winWorkerPendingBuf.indexOf('\0')
      while (nul !== -1) {
        const token = winWorkerPendingBuf.slice(0, nul)
        winWorkerPendingBuf = winWorkerPendingBuf.slice(nul + 1)
        const active = winWorkerActive
        if (active) {
          if (token === `__MV_BEGIN__:${active.id}`) {
            active.started = true
          } else if (token === `__MV_END__:${active.id}`) {
            winWorkerActive = null
            active.cleanupAbort()
            if (active.signal.aborted) {
              active.reject(active.signal.reason)
            } else {
              active.resolve({ paths: active.paths, limited: active.limited })
            }
            pumpWinWorkerQueue()
          } else if (token.startsWith(`__MV_ERR__:${active.id}:`)) {
            const msg = token.slice(`__MV_ERR__:${active.id}:`.length) || 'Windows Search 查询失败'
            winWorkerActive = null
            active.cleanupAbort()
            active.reject(active.signal.aborted ? active.signal.reason : new WinSearchQueryError(msg))
            pumpWinWorkerQueue()
          } else if (active.started && token.length > 0 && !active.signal.aborted) {
            if (active.paths.length < MAX_INDEX_PATHS) {
              if (!active.acceptCandidate || active.acceptCandidate(token)) {
                active.paths.push({ path: token })
              }
            } else {
              active.limited = true
            }
          }
        }
        nul = winWorkerPendingBuf.indexOf('\0')
      }
    })

    const handleDown = () => {
      if (winWorkerProc !== child) return
      winWorkerProc = null
      winWorkerPendingBuf = ''
      clearWinWorkerIdleTimer()
      if (winWorkerActive) {
        const cur = winWorkerActive
        winWorkerActive = null
        cur.cleanupAbort()
        cur.reject(cur.signal.aborted ? cur.signal.reason : new Error('Windows Search 暂不可用，可以选择目录搜索'))
      }
      if (winWorkerQueue.length > 0 || (child.exitCode !== null && child.exitCode !== 0)) {
        winWorkerUnavailableUntil = Date.now() + 30_000
        if (winWorkerQueue.length > 0) pumpWinWorkerQueue()
      }
    }
    child.once('error', () => {
      winWorkerUnavailableUntil = Date.now() + 30_000
      handleDown()
    })
    child.once('close', handleDown)
    child.stdin.on('error', () => undefined)
    scheduleWinWorkerIdleTimer()
    return child
  } catch {
    winWorkerUnavailableUntil = Date.now() + 30_000
    return null
  }
}

function queryWindowsSearchViaWorker(
  sql: string,
  signal: AbortSignal,
  acceptCandidate?: (candidatePath: string) => boolean
): Promise<PathResults> {
  signal.throwIfAborted()
  return new Promise<PathResults>((resolve, reject) => {
    const id = `q${++winWorkerSeq}`
    const onAbort = () => {
      const idx = winWorkerQueue.indexOf(req)
      if (idx >= 0) {
        winWorkerQueue.splice(idx, 1)
        req.cleanupAbort()
        reject(signal.reason)
        return
      }
      // If active, reject caller immediately; worker drains current fast query cleanly
      if (winWorkerActive === req) {
        req.cleanupAbort()
        reject(signal.reason)
      }
    }
    const req: PendingWinQuery = {
      id,
      sql,
      signal,
      acceptCandidate,
      paths: [],
      limited: false,
      started: false,
      resolve,
      reject,
      cleanupAbort: () => signal.removeEventListener('abort', onAbort)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    winWorkerQueue.push(req)
    pumpWinWorkerQueue()
  })
}

function normalizeDirScopeArg(dirPath: string): string {
  const trimmed = dirPath.trim()
  if (/^[a-zA-Z]:$/.test(trimmed)) return `${trimmed}\\`
  return trimmed
}

function normalizeScopeCompare(scopeDir: string): string {
  const trimmed = scopeDir.trim().replaceAll('\\', '/')
  if (/^[a-zA-Z]:\/?$/.test(trimmed)) return `${trimmed[0].toLowerCase()}:/`
  const stripped = trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed
  return /^[a-zA-Z]:/.test(stripped) ? stripped.toLowerCase() : stripped
}

export function isPathWithinScope(candidatePath: string, scopeDir: string): boolean {
  const scope = normalizeScopeCompare(scopeDir)
  if (!scope) return true
  const raw = candidatePath.trim().replaceAll('\\', '/')
  const cmp = /^[a-zA-Z]:/.test(raw) ? raw.toLowerCase() : raw
  if (scope === '/') return cmp.startsWith('/')
  if (scope.endsWith('/')) return cmp.startsWith(scope)
  return cmp === scope || cmp.startsWith(`${scope}/`)
}

export function isDriveRootScope(dirPath: string): boolean {
  const trimmed = dirPath.trim()
  if (!trimmed) return false
  return trimmed === '/' || isWindowsDriveRootPath(trimmed)
}

export function buildWindowsPathQuery(query: string, scopeDir?: string | null): string {
  const field = /[/\\]/.test(query) ? 'System.ItemPathDisplay' : 'System.FileName'
  const literal = query.replaceAll('/', '\\').replace(/[%_\[]/g, (char) => `[${char}]`).replaceAll("'", "''")
  let scopeClause = ''
  if (scopeDir && scopeDir.trim()) {
    const normalizedScope = scopeDir.trim().replaceAll('\\', '/').replace(/\/+$/, '')
    const cleanScope = `${normalizedScope}/`.replaceAll("'", "''")
    scopeClause = ` AND SCOPE='file:${cleanScope}'`
  }
  return `SELECT TOP ${MAX_INDEX_PATHS + 1} System.ItemPathDisplay FROM SYSTEMINDEX ` +
    `WHERE ${field} LIKE '%${literal}%'${scopeClause}`
}

export function buildWindowsPathDisplayScopeQuery(query: string, scopeDir: string): string {
  const field = /[/\\]/.test(query) ? 'System.ItemPathDisplay' : 'System.FileName'
  const literal = query.replaceAll('/', '\\').replace(/[%_\[]/g, (char) => `[${char}]`).replaceAll("'", "''")
  const normalizedScope = scopeDir.trim().replaceAll('/', '\\').replace(/\\+$/, '')
  const withSep = `${normalizedScope}\\`
  const escapedScope = withSep.replace(/[%_\[]/g, (char) => `[${char}]`).replaceAll("'", "''")
  return `SELECT TOP ${MAX_INDEX_PATHS + 1} System.ItemPathDisplay FROM SYSTEMINDEX ` +
    `WHERE ${field} LIKE '%${literal}%' AND System.ItemPathDisplay LIKE '${escapedScope}%'`
}

function isAbsoluteSearchPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32_767 && !value.includes('\0') && path.isAbsolute(value)
}

function getPathKind(entry: { isDirectory(): boolean; isFile(): boolean } | null): PathKind | null {
  if (entry?.isDirectory()) return 'folder'
  if (entry?.isFile()) return 'file'
  return null
}

export async function getSearchPathKind(value: unknown): Promise<PathKind | null> {
  return isAbsoluteSearchPath(value) ? getPathKind(await stat(value).catch(() => null)) : null
}

function foldPath(value: string): string {
  const portable = process.platform === 'win32' ? value.replaceAll('\\', '/') : value
  return portable.normalize('NFC').toLowerCase()
}

export interface ParsedQuery {
  raw: string
  folded: string
  matchPath: boolean
  tokens: string[]
  leafToken: string
  extensions: string[]
  excludes: string[]
  kindFilter: 'file' | 'folder' | null
  category: FolderSearchCategory
  hasFilterOnly: boolean
}

export function parseSearchQuery(rawQuery: string, category: FolderSearchCategory = 'all'): ParsedQuery {
  const adv: ParsedAdvancedSearchQuery = parseAdvancedSearchTokens(rawQuery)
  const textRaw = adv.text
  const folded = foldPath(textRaw).replace(/\/+$/, '')
  const matchPath = folded.includes('/') || path.isAbsolute(textRaw)
  const tokens = folded.split(/\s+/).filter(Boolean)
  const leafSegment = matchPath ? folded.slice(folded.lastIndexOf('/') + 1) : folded
  const leafToken = leafSegment || tokens[tokens.length - 1] || folded
  const hasFilterOnly =
    tokens.length === 0 && (adv.extensions.length > 0 || adv.kindFilter !== null || adv.excludes.length > 0)
  return {
    raw: textRaw,
    folded,
    matchPath,
    tokens,
    leafToken,
    extensions: adv.extensions,
    excludes: adv.excludes,
    kindFilter: adv.kindFilter,
    category,
    hasFilterOnly
  }
}

function matchesParsedConstraints(
  candidatePath: string,
  foldedName: string,
  kind: PathKind | undefined,
  parsed: ParsedQuery
): boolean {
  if (parsed.kindFilter && kind && kind !== parsed.kindFilter) return false
  if (parsed.extensions.length > 0) {
    if (kind === 'folder') return false
    const matchedExt = parsed.extensions.some((ext) => foldedName.endsWith(`.${ext}`))
    if (!matchedExt) return false
  }
  if (parsed.category !== 'all' && kind) {
    if (!matchesSearchCategory({ path: candidatePath, kind }, parsed.category)) return false
  }
  if (parsed.excludes.length > 0) {
    const foldedFull = foldPath(candidatePath)
    if (parsed.excludes.some((ex) => foldedFull.includes(ex))) return false
  }
  return true
}

function stripExtension(foldedName: string): string {
  const dot = foldedName.lastIndexOf('.')
  return dot > 0 ? foldedName.slice(0, dot) : foldedName
}

function scoreCandidate(
  candidatePath: string,
  parsed: ParsedQuery,
  cachedFoldedName?: string,
  kind?: PathKind
): number {
  const basename = path.basename(candidatePath) || candidatePath
  const foldedName = cachedFoldedName ?? foldPath(basename)
  if (!matchesParsedConstraints(candidatePath, foldedName, kind, parsed)) return -1

  if (parsed.hasFilterOnly) {
    return 2
  }

  if (!parsed.matchPath && parsed.tokens.length <= 1) {
    if (foldedName === parsed.folded) return 0
    if (stripExtension(foldedName) === parsed.folded) return 0.5
    if (foldedName.startsWith(parsed.folded)) return 1
    if (foldedName.includes(parsed.folded)) return 2
    return -1
  }

  if (parsed.matchPath) {
    const foldedFull = foldPath(candidatePath)
    if (foldedFull.includes(parsed.folded)) {
      if (foldedName === parsed.leafToken) return 0
      if (stripExtension(foldedName) === parsed.leafToken) return 0.5
      if (foldedName.startsWith(parsed.leafToken)) return 1
      return 2
    }
    if (parsed.tokens.length > 1 && parsed.tokens.every((t) => foldedFull.includes(t))) {
      return 4
    }
    return -1
  }

  // Multi-keyword query without path separator (e.g. "baison pom.xml" or "报告 1")
  if (foldedName === parsed.folded) return 0
  if (stripExtension(foldedName) === parsed.folded) return 0.5
  if (foldedName.startsWith(parsed.folded)) return 1
  if (foldedName.includes(parsed.folded)) return 2
  if (parsed.tokens.every((t) => foldedName.includes(t))) return 3
  const foldedFull = foldPath(candidatePath)
  if (parsed.tokens.every((t) => foldedFull.includes(t))) return 4
  return -1
}

function readIndexPaths(
  executable: string,
  args: string[],
  signal: AbortSignal,
  unavailableMessage: string,
  input?: string,
  acceptCandidate?: (candidatePath: string) => boolean
): Promise<PathResults> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const paths: SearchCandidate[] = []
    let pending = ''
    let outputLength = 0
    let limited = false

    // 按 NUL 分隔读取路径，保留空格和换行，仅将命中项计入上限以免路径过滤提前截断。
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (limited) return
      outputLength += chunk.length
      pending += chunk
      let end = pending.indexOf('\0')
      while (end !== -1 && paths.length < MAX_INDEX_PATHS) {
        if (end > 0) {
          const itemPath = pending.slice(0, end)
          if (!acceptCandidate || acceptCandidate(itemPath)) {
            paths.push({ path: itemPath })
          }
        }
        pending = pending.slice(end + 1)
        end = pending.indexOf('\0')
      }
      if (paths.length >= MAX_INDEX_PATHS && end !== -1) {
        limited = true
        child.kill()
      } else if (outputLength >= MAX_INDEX_OUTPUT) {
        limited = true
        child.kill()
      }
    })
    child.once('error', (error) => {
      reject(signal.aborted ? signal.reason : new Error(unavailableMessage, { cause: error }))
    })
    child.once('close', (code) => {
      if (signal.aborted) reject(signal.reason)
      else if (code === 0 || limited) resolve({ paths, limited })
      else reject(new Error(unavailableMessage))
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })
}

function lookupPrefixIndexCache(
  scopeNorm: string,
  parsed: ParsedQuery,
  accept: (candidatePath: string) => boolean
): PathResults | null {
  if (parsed.hasFilterOnly || parsed.matchPath || parsed.tokens.length !== 1) return null
  const token = parsed.tokens[0]
  if (!token) return null
  const now = Date.now()
  for (let i = prefixIndexCache.length - 1; i >= 0; i--) {
    const entry = prefixIndexCache[i]
    if (now - entry.cachedAt >= INDEX_QUERY_CACHE_TTL_MS) {
      prefixIndexCache.splice(i, 1)
      continue
    }
    if (entry.platform !== process.platform || entry.scopeNorm !== scopeNorm) continue
    if (token.includes(entry.token)) {
      const matched = entry.paths.filter((item) => accept(item.path))
      return { paths: matched, limited: false }
    }
  }
  return null
}

function storePrefixIndexCache(scopeNorm: string, parsed: ParsedQuery, res: PathResults): void {
  if (
    res.limited ||
    res.paths.length === 0 ||
    parsed.hasFilterOnly ||
    parsed.matchPath ||
    parsed.tokens.length !== 1 ||
    parsed.kindFilter !== null ||
    parsed.extensions.length > 0 ||
    parsed.excludes.length > 0 ||
    parsed.category !== 'all'
  ) {
    return
  }
  const token = parsed.tokens[0]
  if (!token) return
  const existingIdx = prefixIndexCache.findIndex(
    (entry) => entry.platform === process.platform && entry.scopeNorm === scopeNorm && entry.token === token
  )
  if (existingIdx >= 0) prefixIndexCache.splice(existingIdx, 1)
  prefixIndexCache.push({
    platform: process.platform,
    scopeNorm,
    token,
    paths: res.paths.slice(),
    cachedAt: Date.now()
  })
  while (prefixIndexCache.length > PREFIX_INDEX_CACHE_MAX) {
    prefixIndexCache.shift()
  }
  scheduleCacheSweep()
}

function searchIndex(
  parsed: ParsedQuery,
  signal: AbortSignal,
  forceRefresh = false,
  scopeDir?: string | null
): Promise<PathResults> {
  const cleanScopeDir = scopeDir && scopeDir.trim() ? normalizeDirScopeArg(scopeDir) : null
  const scopeNorm = cleanScopeDir ? normalizeScopeCompare(cleanScopeDir) : ''
  const accept = (candidatePath: string) =>
    (!cleanScopeDir || isPathWithinScope(candidatePath, cleanScopeDir)) && scoreCandidate(candidatePath, parsed) >= 0

  if (!forceRefresh) {
    const prefixHit = lookupPrefixIndexCache(scopeNorm, parsed, accept)
    if (prefixHit) return Promise.resolve(prefixHit)
  }

  const rememberIndexResult = (cacheKey: string, res: PathResults): PathResults => {
    if (res.paths.length > 0) {
      indexQueryCache.delete(cacheKey)
      indexQueryCache.set(cacheKey, { res: { paths: res.paths.slice(), limited: res.limited }, cachedAt: Date.now() })
      while (indexQueryCache.size > INDEX_QUERY_CACHE_MAX) {
        const oldest = indexQueryCache.keys().next().value
        if (oldest !== undefined) indexQueryCache.delete(oldest)
        else break
      }
      storePrefixIndexCache(scopeNorm, parsed, res)
      scheduleCacheSweep()
    }
    return res
  }

  if (process.platform === 'darwin') {
    const args = ['-0', '-literal']
    // 查路径或多词时先用末段/最长词查索引，再按完整路径或全部关键词筛选。
    const query = parsed.raw
    const leaf = parsed.hasFilterOnly
      ? parsed.extensions[0]
        ? `.${parsed.extensions[0]}`
        : ''
      : parsed.matchPath
        ? path.posix.basename(query.replace(/\/+$/, ''))
        : parsed.tokens.reduce((a, b) => (b.length > a.length ? b : a), parsed.folded)
    if (!leaf && parsed.hasFilterOnly) {
      return Promise.resolve({ paths: [], limited: false })
    }
    const pattern = (leaf || query).replace(/["*?\\\[\]]/g, '*')
    const onlyIn =
      query && path.posix.isAbsolute(query)
        ? path.posix.dirname(query.replace(/\/+$/, ''))
        : cleanScopeDir
    if (onlyIn) {
      args.push('-onlyin', onlyIn)
    }
    args.push(`kMDItemFSName == "*${pattern}*"c`)
    const cacheKey = `darwin\0${scopeNorm}\0${onlyIn ?? ''}\0${pattern}\0${parsed.folded}\0${parsed.category}\0${parsed.kindFilter ?? ''}\0${parsed.extensions.join(',')}\0${parsed.excludes.join(',')}`
    if (!forceRefresh) {
      const hit = indexQueryCache.get(cacheKey)
      if (hit && Date.now() - hit.cachedAt < INDEX_QUERY_CACHE_TTL_MS) {
        return Promise.resolve({ paths: hit.res.paths.slice(), limited: hit.res.limited })
      }
    }
    return readIndexPaths('/usr/bin/mdfind', args, signal, 'Spotlight 查询失败，可以选择目录搜索', undefined, accept).then(
      (res) => rememberIndexResult(cacheKey, res)
    )
  }
  if (process.platform === 'win32') {
    const winQuery = parsed.hasFilterOnly
      ? parsed.extensions[0]
        ? `.${parsed.extensions[0]}`
        : ''
      : parsed.matchPath || parsed.tokens.length <= 1
        ? parsed.raw
        : parsed.tokens.reduce((a, b) => (b.length > a.length ? b : a), parsed.raw)
    if (!winQuery) return Promise.resolve({ paths: [], limited: false })
    const sql = buildWindowsPathQuery(winQuery, cleanScopeDir)
    const fallbackSql = cleanScopeDir ? buildWindowsPathDisplayScopeQuery(winQuery, cleanScopeDir) : null
    const cacheKey = `win32\0${sql}\0${parsed.folded}\0${parsed.category}\0${parsed.kindFilter ?? ''}\0${parsed.extensions.join(',')}\0${parsed.excludes.join(',')}`
    if (!forceRefresh) {
      const hit = indexQueryCache.get(cacheKey)
      if (hit && Date.now() - hit.cachedAt < INDEX_QUERY_CACHE_TTL_MS) {
        return Promise.resolve({ paths: hit.res.paths.slice(), limited: hit.res.limited })
      }
    }

    const runDirectSql = (querySql: string): Promise<PathResults> => {
      const powershell = path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      )
      const script = Buffer.from(WINDOWS_SEARCH_SCRIPT, 'utf16le').toString('base64')
      return readIndexPaths(
        powershell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script],
        signal,
        'Windows Search 暂不可用，可以选择目录搜索',
        querySql,
        accept
      )
    }

    const executeSqlWithScopeFallback = async (
      execSql: (querySql: string) => Promise<PathResults>
    ): Promise<PathResults> => {
      let primary: PathResults | null = null
      let primaryErr: unknown = null
      try {
        primary = await execSql(sql)
      } catch (err) {
        if (signal.aborted) throw err
        primaryErr = err
      }
      if (primary && (primary.paths.length > 0 || primary.limited)) {
        return primary
      }
      // On Windows, SCOPE='file:D:/' can return 0 or fail on certain drive/URI formats even when
      // SYSTEMINDEX has matching items under D:\; retry once via System.ItemPathDisplay LIKE 'D:\%'.
      if (fallbackSql) {
        if (primaryErr && !(primaryErr instanceof WinSearchQueryError)) {
          throw primaryErr
        }
        return execSql(fallbackSql)
      }
      if (primaryErr) throw primaryErr
      return primary ?? { paths: [], limited: false }
    }

    // Use persistent OLEDB PowerShell worker in production Windows (eliminating 500-900ms CLR cold starts);
    // keep direct spawn path in unit tests so mocked spawn assertions stay deterministic.
    if (!process.env.VITEST && Date.now() >= winWorkerUnavailableUntil) {
      return executeSqlWithScopeFallback((querySql) => queryWindowsSearchViaWorker(querySql, signal, accept))
        .then((res) => rememberIndexResult(cacheKey, res))
        .catch((err) => {
          if (signal.aborted) throw err
          // Only cold-spawn PowerShell when the persistent worker process itself failed/crashed;
          // avoid paying a ~700ms cold start just to re-run a failing SQL clause.
          if (err instanceof WinSearchQueryError) throw err
          return executeSqlWithScopeFallback(runDirectSql).then((res) => rememberIndexResult(cacheKey, res))
        })
    }

    return executeSqlWithScopeFallback(runDirectSql).then((res) => rememberIndexResult(cacheKey, res))
  }
  throw new Error('当前系统可以通过选择目录搜索')
}

async function probeWindowsDriveRoots(
  checkDir: (root: string) => Promise<boolean> = (root) =>
    stat(root)
      .then((s) => s.isDirectory())
      .catch(() => false),
  systemDriveLetter?: string
): Promise<string[]> {
  const sysLetter = (systemDriveLetter || (process.env.SystemDrive || 'C:')[0] || 'C').toUpperCase()
  const baseOrder = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'
  const orderedLetters = sysLetter + baseOrder.replace(sysLetter, '')
  const checks = await Promise.all(
    Array.from(orderedLetters).map(async (ch) => {
      const root = `${ch}:\\`
      return (await checkDir(root)) ? root : null
    })
  )
  return checks.filter((root): root is string => root !== null)
}

export async function listFolderSearchVolumeScopes(options?: {
  platform?: NodeJS.Platform
  checkWinDrive?: (root: string) => Promise<boolean>
  systemDriveLetter?: string
  readMacVolumes?: () => Promise<Array<{ name: string; path: string }>>
}): Promise<FolderSearchQuickScope[]> {
  const platform = options?.platform ?? process.platform
  if (platform === 'win32') {
    const useCache = !options?.checkWinDrive && !options?.platform && !options?.systemDriveLetter
    let roots: string[]
    if (useCache && cachedWindowsRoots && Date.now() - cachedWindowsRoots.cachedAt < WINDOWS_DRIVE_CACHE_TTL_MS) {
      roots = cachedWindowsRoots.roots
    } else {
      roots = await probeWindowsDriveRoots(options?.checkWinDrive, options?.systemDriveLetter)
      if (useCache && roots.length > 0) {
        cachedWindowsRoots = { roots, cachedAt: Date.now() }
      }
    }
    return roots
      .filter((root) => /^[a-zA-Z]:\\$/.test(root))
      .map((root) => {
        const letter = root[0].toUpperCase()
        return {
          id: `drive:${letter}` as const,
          label: `${letter}盘`,
          path: `${letter}:\\`,
          kind: 'drive' as const
        }
      })
  }
  if (platform === 'darwin') {
    if (options?.readMacVolumes) {
      const volumes = await options.readMacVolumes()
      return volumes.map((vol) => ({
        id: `volume:${vol.name}` as const,
        label: vol.name,
        path: vol.path,
        kind: 'drive' as const
      }))
    }
    const scopes: FolderSearchQuickScope[] = []
    const seenReal = new Set<string>(['/'])
    try {
      const entries = await readdir('/Volumes', { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.name || entry.name.startsWith('.')) continue
        const volPath = path.join('/Volumes', entry.name)
        try {
          const real = await realpath(volPath)
          if (seenReal.has(real) || real === '/System/Volumes/Data' || real.startsWith('/System/Volumes/')) continue
          seenReal.add(real)
          const st = await lstat(real)
          if (!st.isDirectory()) continue
          scopes.push({
            id: `volume:${entry.name}`,
            label: entry.name,
            path: volPath,
            kind: 'drive'
          })
        } catch {
          // ignore inaccessible or unmounted volume
        }
      }
    } catch {
      // ignore missing /Volumes
    }
    return scopes
  }
  return []
}

async function resolveSystemScanRoots(): Promise<string[]> {
  if (process.platform !== 'win32') return ['/']
  if (cachedWindowsRoots && Date.now() - cachedWindowsRoots.cachedAt < WINDOWS_DRIVE_CACHE_TTL_MS) {
    return cachedWindowsRoots.roots
  }
  const candidates = await probeWindowsDriveRoots()
  const roots = candidates.length > 0 ? candidates : [homedir()]
  cachedWindowsRoots = { roots, cachedAt: Date.now() }
  return roots
}

function joinChildPath(parentPath: string, name: string): string {
  if (parentPath === '/' || parentPath.endsWith(path.sep)) return parentPath + name
  return parentPath + path.sep + name
}

function materializePath(index: CompactScopeIndex, entryIdx: number): string {
  const parts: string[] = []
  let cur = entryIdx
  while (cur >= 0) {
    const parent = index.parents[cur]
    if (parent < 0) {
      const root = index.names[cur]
      if (parts.length === 0) return root
      parts.reverse()
      return root === '/' || root.endsWith(path.sep)
        ? root + parts.join(path.sep)
        : root + path.sep + parts.join(path.sep)
    }
    parts.push(index.names[cur])
    cur = parent
  }
  return ''
}

interface IndexedCandidate {
  entryIdx: number
  name: string
  kind: PathKind
  rank: number
  depth: number
  path: string | null
}

export interface ComparableSearchCandidate {
  rank: number
  depth: number
  name: string
  path: string
  orderIndex?: number
}

export function compareSearchCandidates(
  a: ComparableSearchCandidate,
  b: ComparableSearchCandidate
): number {
  return (
    a.rank - b.rank ||
    a.depth - b.depth ||
    a.name.length - b.name.length ||
    a.name.localeCompare(b.name) ||
    a.path.localeCompare(b.path) ||
    (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
  )
}

function ensureCandidatePath(index: CompactScopeIndex, item: IndexedCandidate): string {
  if (item.path === null) {
    item.path = materializePath(index, item.entryIdx)
  }
  return item.path
}

function compareIndexedCandidates(
  a: IndexedCandidate,
  b: IndexedCandidate,
  index: CompactScopeIndex
): number {
  const dRank = a.rank - b.rank
  if (dRank !== 0) return dRank
  const dDepth = a.depth - b.depth
  if (dDepth !== 0) return dDepth
  const dLen = a.name.length - b.name.length
  if (dLen !== 0) return dLen
  const dName = a.name.localeCompare(b.name)
  if (dName !== 0) return dName
  const dPath = ensureCandidatePath(index, a).localeCompare(ensureCandidatePath(index, b))
  if (dPath !== 0) return dPath
  return a.entryIdx - b.entryIdx
}

// Max-heap ordered by compareIndexedCandidates so heap[0] is always the WORST item in the top-K shortlist.
function heapSiftUp(heap: IndexedCandidate[], idx: number, index: CompactScopeIndex): void {
  let i = idx
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (compareIndexedCandidates(heap[i], heap[parent], index) > 0) {
      const tmp = heap[i]
      heap[i] = heap[parent]
      heap[parent] = tmp
      i = parent
    } else {
      break
    }
  }
}

function heapSiftDown(heap: IndexedCandidate[], idx: number, index: CompactScopeIndex): void {
  const len = heap.length
  let i = idx
  while (true) {
    const left = (i << 1) + 1
    if (left >= len) break
    let largest = left
    const right = left + 1
    if (right < len && compareIndexedCandidates(heap[right], heap[left], index) > 0) {
      largest = right
    }
    if (compareIndexedCandidates(heap[largest], heap[i], index) > 0) {
      const tmp = heap[i]
      heap[i] = heap[largest]
      heap[largest] = tmp
      i = largest
    } else {
      break
    }
  }
}

interface CompactQueryState {
  index: CompactScopeIndex
  parsed: ParsedQuery
  singleNameOnly: boolean
  longestToken: string
  hasExcludes: boolean
  hasExtensions: boolean
  hasCategory: boolean
  heap: IndexedCandidate[]
  matchedCount: number
}

function createCompactQueryState(index: CompactScopeIndex, parsed: ParsedQuery): CompactQueryState {
  return {
    index,
    parsed,
    singleNameOnly: !parsed.hasFilterOnly && !parsed.matchPath && parsed.tokens.length <= 1,
    longestToken: parsed.tokens.reduce((a, b) => (b.length > a.length ? b : a), parsed.folded),
    hasExcludes: parsed.excludes.length > 0,
    hasExtensions: parsed.extensions.length > 0,
    hasCategory: parsed.category !== 'all',
    heap: [],
    matchedCount: 0
  }
}

function considerCompactMatch(
  state: CompactQueryState,
  entryIdx: number,
  name: string,
  kind: PathKind,
  rank: number,
  depth: number,
  materializedPath: string | null
): void {
  state.matchedCount++
  const { heap, index } = state
  if (heap.length < MAX_INDEX_PATHS) {
    heap.push({ entryIdx, name, kind, rank, depth, path: materializedPath })
    heapSiftUp(heap, heap.length - 1, index)
    return
  }

  // Zero-allocation fast rejection against current worst candidate at heap[0].
  const worst = heap[0]
  const dRank = rank - worst.rank
  if (dRank > 0) return
  let resolvedPath = materializedPath
  if (dRank === 0) {
    const dDepth = depth - worst.depth
    if (dDepth > 0) return
    if (dDepth === 0) {
      const dLen = name.length - worst.name.length
      if (dLen > 0) return
      if (dLen === 0) {
        const dName = name.localeCompare(worst.name)
        if (dName > 0) return
        if (dName === 0) {
          if (resolvedPath === null) resolvedPath = materializePath(index, entryIdx)
          const worstPath = ensureCandidatePath(index, worst)
          const dPath = resolvedPath.localeCompare(worstPath)
          if (dPath > 0) return
          if (dPath === 0 && entryIdx >= worst.entryIdx) return
        }
      }
    }
  }

  // Incoming candidate is strictly better than worst: replace heap[0] in place and sift down.
  worst.entryIdx = entryIdx
  worst.name = name
  worst.kind = kind
  worst.rank = rank
  worst.depth = depth
  worst.path = resolvedPath
  heapSiftDown(heap, 0, index)
}

function scanCompactIndexRange(state: CompactQueryState, start: number, end: number): void {
  const { index, parsed, singleNameOnly, longestToken, hasExcludes, hasExtensions, hasCategory } = state
  const { names, foldedNames, parents, kinds, depths } = index
  const { kindFilter, extensions, excludes, category, folded, tokens, leafToken, hasFilterOnly, matchPath } = parsed

  for (let i = start; i < end; i++) {
    if (parents[i] < 0) continue
    const kind: PathKind = kinds[i] === 1 ? 'folder' : 'file'
    if (kindFilter && kind !== kindFilter) continue
    const fn = foldedNames[i]
    if (hasExtensions) {
      if (kind === 'folder') continue
      let extOk = false
      for (let e = 0; e < extensions.length; e++) {
        if (fn.endsWith(`.${extensions[e]}`)) {
          extOk = true
          break
        }
      }
      if (!extOk) continue
    }
    const name = names[i]
    if (hasCategory && !matchesSearchCategory({ path: name, kind }, category)) {
      continue
    }

    if (hasFilterOnly) {
      let fullPath: string | null = null
      if (hasExcludes) {
        fullPath = materializePath(index, i)
        const foldedFull = foldPath(fullPath)
        if (excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      considerCompactMatch(state, i, name, kind, 2, depths[i], fullPath)
      continue
    }

    if (singleNameOnly) {
      if (!fn.includes(folded)) continue
      let fullPath: string | null = null
      if (hasExcludes) {
        fullPath = materializePath(index, i)
        const foldedFull = foldPath(fullPath)
        if (excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      const rank =
        fn === folded
          ? 0
          : stripExtension(fn) === folded
            ? 0.5
            : fn.startsWith(folded)
              ? 1
              : 2
      considerCompactMatch(state, i, name, kind, rank, depths[i], fullPath)
      continue
    }

    if (matchPath) {
      // Fast filter: basename must contain the trailing segment when present
      if (leafToken && !fn.includes(leafToken)) continue
      const fullPath = materializePath(index, i)
      const rank = scoreCandidate(fullPath, parsed, fn, kind)
      if (rank < 0) continue
      considerCompactMatch(state, i, name, kind, rank, depths[i], fullPath)
      continue
    }

    // Multi-keyword query: check basename first; if any token appears in basename, check full path
    const matchesInName = tokens.every((t) => fn.includes(t))
    if (matchesInName) {
      let fullPath: string | null = null
      if (hasExcludes) {
        fullPath = materializePath(index, i)
        const foldedFull = foldPath(fullPath)
        if (excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      const rank = fn === folded ? 0 : fn.startsWith(folded) ? 1 : fn.includes(folded) ? 2 : 3
      considerCompactMatch(state, i, name, kind, rank, depths[i], fullPath)
    } else if (fn.includes(longestToken) || tokens.some((t) => fn.includes(t))) {
      const fullPath = materializePath(index, i)
      const rank = scoreCandidate(fullPath, parsed, fn, kind)
      if (rank < 0) continue
      considerCompactMatch(state, i, name, kind, rank, depths[i], fullPath)
    }
  }
}

function finalizeCompactQueryState(state: CompactQueryState): PathResults {
  const { heap, index, matchedCount } = state
  heap.sort((a, b) => compareIndexedCandidates(a, b, index))
  const paths: Array<SearchCandidate & { name: string; rank: number; depth: number }> = new Array(heap.length)
  for (let i = 0; i < heap.length; i++) {
    const item = heap[i]
    paths[i] = {
      path: ensureCandidatePath(index, item),
      name: item.name,
      kind: item.kind,
      rank: item.rank,
      depth: item.depth
    }
  }
  return {
    paths,
    limited: !index.complete || matchedCount > MAX_INDEX_PATHS
  }
}

export function queryCompactIndex(index: CompactScopeIndex, parsed: ParsedQuery): PathResults {
  const state = createCompactQueryState(index, parsed)
  scanCompactIndexRange(state, 0, index.names.length)
  return finalizeCompactQueryState(state)
}

const ASYNC_QUERY_SYNC_THRESHOLD = 25_000
const ASYNC_QUERY_SLICE_ENTRIES = 4_096
const ASYNC_QUERY_BUDGET_MS = 5

async function queryCompactIndexCancellable(
  index: CompactScopeIndex,
  parsed: ParsedQuery,
  signal: AbortSignal
): Promise<PathResults> {
  signal.throwIfAborted()
  const total = index.names.length
  if (total <= ASYNC_QUERY_SYNC_THRESHOLD) {
    return queryCompactIndex(index, parsed)
  }
  const state = createCompactQueryState(index, parsed)
  let cursor = 0
  let sliceStart = performance.now()
  while (cursor < total) {
    const nextEnd = Math.min(total, cursor + ASYNC_QUERY_SLICE_ENTRIES)
    scanCompactIndexRange(state, cursor, nextEnd)
    cursor = nextEnd
    if (cursor < total && performance.now() - sliceStart >= ASYNC_QUERY_BUDGET_MS) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      signal.throwIfAborted()
      sliceStart = performance.now()
    }
  }
  return finalizeCompactQueryState(state)
}

interface BuildIndexHandles {
  tier1Promise: Promise<CompactScopeIndex>
  fullPromise: Promise<CompactScopeIndex>
  cancel: () => void
}

function startScopeIndexBuild(
  scopeKey: string,
  roots: string[],
  isSystemScope: boolean,
  budgetMs: number,
  isStale: () => boolean = () => false
): BuildIndexHandles {
  const names: string[] = []
  const foldedNames: string[] = []
  const parentList: number[] = []
  const kindList: number[] = []
  const depthList: number[] = []

  const tier1: number[] = []
  const tier2: number[] = []
  const tier3: number[] = []
  const homeDir = homedir()
  const tier3Abs = isSystemScope && process.platform === 'darwin' ? getMacTier3Abs() : null
  const skipAbs = isSystemScope
    ? process.platform === 'darwin'
      ? MAC_SKIP_ABS
      : process.platform === 'linux'
        ? LINUX_SKIP_ABS
        : null
    : null

  for (const root of roots) {
    const idx = names.length
    names.push(root)
    const folded = foldPath(root)
    foldedNames.push(folded === root ? root : folded)
    parentList.push(-1)
    kindList.push(1)
    depthList.push(0)
    tier1.push(idx)
  }

  const startedAt = performance.now()
  const deadline = startedAt + budgetMs
  let complete = true
  let active1 = 0
  let active2 = 0
  let active3 = 0
  let head1 = 0
  let head2 = 0
  let head3 = 0
  let tier1Resolved = false
  let resolveTier1!: (index: CompactScopeIndex) => void
  let resolveFull!: (index: CompactScopeIndex) => void

  const tier1Promise = new Promise<CompactScopeIndex>((resolve) => {
    resolveTier1 = resolve
  })
  const fullPromise = new Promise<CompactScopeIndex>((resolve) => {
    resolveFull = resolve
  })

  function snapshot(isComplete: boolean): CompactScopeIndex {
    return {
      scopeKey,
      roots,
      names: names.slice(),
      foldedNames: foldedNames.slice(),
      parents: Int32Array.from(parentList),
      kinds: Uint8Array.from(kindList),
      depths: Uint8Array.from(depthList),
      complete: isComplete,
      builtAt: Date.now()
    }
  }

  function hasQueuedDirs(): boolean {
    return head1 < tier1.length || head2 < tier2.length || head3 < tier3.length
  }

  // Reconstruct a single directory's full path during build
  function buildDirPath(dirIdx: number): string {
    const parts: string[] = []
    let cur = dirIdx
    while (cur >= 0) {
      const p = parentList[cur]
      if (p < 0) {
        const root = names[cur]
        if (parts.length === 0) return root
        parts.reverse()
        return root === '/' || root.endsWith(path.sep)
          ? root + parts.join(path.sep)
          : root + path.sep + parts.join(path.sep)
      }
      parts.push(names[cur])
      cur = p
    }
    return ''
  }

  let finished = false
  let cancelled = false
  const finishFull = () => {
    if (finished) return
    finished = true
    const finalIndex: CompactScopeIndex = {
      scopeKey,
      roots,
      names,
      foldedNames,
      parents: Int32Array.from(parentList),
      kinds: Uint8Array.from(kindList),
      depths: Uint8Array.from(depthList),
      complete: cancelled ? false : complete,
      builtAt: Date.now()
    }
    if (!tier1Resolved) {
      tier1Resolved = true
      resolveTier1(finalIndex)
    }
    resolveFull(finalIndex)
  }

  const cancel = () => {
    if (cancelled) return
    cancelled = true
    complete = false
    finishFull()
  }

  const pump = () => {
    if (finished || cancelled) return
    while (active1 + active2 + active3 < SCAN_CONCURRENCY) {
      if (cancelled || performance.now() >= deadline || names.length >= MAX_CACHE_ENTRIES) {
        if (hasQueuedDirs()) complete = false
        break
      }

      // Strict tier gating: finish 100% of Tier 1 before opening Tier 2, and Tier 2 before Tier 3,
      // so OS/system/node_modules directories NEVER starve or crowd out deep user project folders.
      let dirIdx = -1
      let currentTier: 1 | 2 | 3 = 1
      if (head1 < tier1.length) {
        dirIdx = tier1[head1++]
        currentTier = 1
        active1++
      } else if (active1 === 0) {
        if (!tier1Resolved && !cancelled && (head2 < tier2.length || head3 < tier3.length)) {
          const isLargeFolder =
            !isSystemScope &&
            performance.now() - startedAt >= LARGE_FOLDER_TIER1_ELAPSED_MS &&
            (names.length >= LARGE_FOLDER_TIER1_MIN_ENTRIES ||
              tier2.length + tier3.length >= LARGE_FOLDER_TIER1_MIN_DEFERRED)
          if (isSystemScope || isLargeFolder) {
            tier1Resolved = true
            // Snapshot pure Tier 1 so whole-system & huge-folder searches return immediately while Tier 2/3 continue in background
            const t1Snap = snapshot(false)
            if (!isStale()) storeCachedScope(t1Snap)
            resolveTier1(t1Snap)
          }
        }
        if (head2 < tier2.length) {
          dirIdx = tier2[head2++]
          currentTier = 2
          active2++
        } else if (active2 === 0 && head3 < tier3.length) {
          dirIdx = tier3[head3++]
          currentTier = 3
          active3++
        } else {
          break
        }
      } else {
        break
      }

      const dirPath = buildDirPath(dirIdx)
      const nextDepth = Math.min(255, depthList[dirIdx] + 1)
      readdir(dirPath, { withFileTypes: true })
        .then((entries) => {
          if (finished) return
          for (const entry of entries) {
            const kind = getPathKind(entry)
            if (!kind) continue
            if (names.length >= MAX_CACHE_ENTRIES) {
              complete = false
              break
            }
            const name = entry.name
            const folded = foldPath(name)
            const entryIdx = names.length
            names.push(name)
            foldedNames.push(folded === name ? name : folded)
            parentList.push(dirIdx)
            kindList.push(kind === 'folder' ? 1 : 0)
            depthList.push(nextDepth)

            if (kind === 'folder') {
              const full = joinChildPath(dirPath, name)
              if (skipAbs?.has(full)) continue
              let winClass: 'skip' | 3 | 2 | null = null
              if (process.platform === 'win32') {
                winClass = classifyWindowsSystemDir(full, name, homeDir, isSystemScope)
                if (winClass === 'skip') continue
              }
              // Strict tier inheritance: descendants of Tier 2 / Tier 3 stay in their tier (never leak back into Tier 1!)
              let nextTier: 1 | 2 | 3 = currentTier
              if (tier3Abs?.has(full) || winClass === 3) {
                nextTier = 3
              } else if (
                nextTier < 2 &&
                (winClass === 2 ||
                  (isSystemScope && process.platform === 'darwin' && MAC_TIER2_ABS.has(full)) ||
                  (process.platform === 'win32'
                    ? DEFERRED_DIR_NAMES_LOWER.has(folded)
                    : DEFERRED_DIR_NAMES.has(name)) ||
                  name.startsWith('.') ||
                  (process.platform === 'darwin' && MAC_PACKAGE_SUFFIX.test(name)))
              ) {
                nextTier = 2
              }
              if (nextTier === 1) tier1.push(entryIdx)
              else if (nextTier === 2) tier2.push(entryIdx)
              else tier3.push(entryIdx)
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (currentTier === 1) active1--
          else if (currentTier === 2) active2--
          else active3--
          if (finished) return
          if (performance.now() < deadline && names.length < MAX_CACHE_ENTRIES && hasQueuedDirs()) {
            pump()
          } else {
            if (hasQueuedDirs()) complete = false
            if (active1 + active2 + active3 === 0) finishFull()
          }
        })
    }
    if (active1 + active2 + active3 === 0) finishFull()
  }

  pump()
  return { tier1Promise, fullPromise, cancel }
}

function storeCachedScope(index: CompactScopeIndex): void {
  if (index.names.length < MIN_CACHE_ENTRIES) return
  scopeCache.delete(index.scopeKey)
  scopeCache.set(index.scopeKey, index)
  while (scopeCache.size > MAX_CACHED_SCOPES) {
    const oldestKey = scopeCache.keys().next().value
    if (oldestKey !== undefined) scopeCache.delete(oldestKey)
    else break
  }
  scheduleCacheSweep()
}

function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

function getOrStartScopeBuild(
  scopeKey: string,
  roots: string[],
  isSystemScope: boolean,
  forceRefresh: boolean
): { cached?: CompactScopeIndex; inFlight?: InFlightBuild } {
  if (forceRefresh) {
    scopeCache.delete(scopeKey)
    const prev = inFlightBuilds.get(scopeKey)
    if (prev) {
      prev.cancel()
      inFlightBuilds.delete(scopeKey)
    }
    scopeGenerations.set(scopeKey, (scopeGenerations.get(scopeKey) ?? 0) + 1)
  }

  const existing = inFlightBuilds.get(scopeKey)
  if (existing) {
    const cached = scopeCache.get(scopeKey)
    return { cached, inFlight: existing }
  }

  const cached = scopeCache.get(scopeKey)
  if (cached && Date.now() - cached.builtAt < CACHE_TTL_MS) {
    scopeCache.delete(scopeKey)
    scopeCache.set(scopeKey, cached)
    return { cached }
  }

  const generation = (scopeGenerations.get(scopeKey) ?? 0) + 1
  scopeGenerations.set(scopeKey, generation)
  const isStale = () => scopeGenerations.get(scopeKey) !== generation
  const budgetMs = isSystemScope ? SYSTEM_SCAN_BUDGET_MS : FOLDER_SCAN_BUDGET_MS
  const handles = startScopeIndexBuild(scopeKey, roots, isSystemScope, budgetMs, isStale)
  const fullPromise = handles.fullPromise
    .then((index) => {
      if (!isStale()) {
        storeCachedScope(index)
      }
      return index
    })
    .finally(() => {
      if (inFlightBuilds.get(scopeKey)?.fullPromise === fullPromise) {
        inFlightBuilds.delete(scopeKey)
      }
    })

  const build: InFlightBuild = {
    tier1Promise: handles.tier1Promise,
    fullPromise,
    startedAt: Date.now(),
    generation,
    cancel: handles.cancel
  }
  inFlightBuilds.set(scopeKey, build)
  return { inFlight: build }
}

function queryCompactIndexForScope(
  index: CompactScopeIndex,
  scopeDir: string,
  parsed: ParsedQuery
): PathResults {
  const scopeNorm = normalizeScopeCompare(scopeDir)
  const rootMatchIndices = new Set<number>()
  for (let i = 0; i < index.names.length; i++) {
    if (index.parents[i] < 0) {
      if (isPathWithinScope(index.names[i], scopeDir)) {
        rootMatchIndices.add(i)
      }
      continue
    }
    const parent = index.parents[i]
    if (rootMatchIndices.has(parent)) {
      rootMatchIndices.add(i)
    }
  }
  // If no whole-root matched (e.g. searching a subdirectory inside a cached root), fall back to prefix test
  const useSubtreeSet = rootMatchIndices.size > 0
  const state = createCompactQueryState(index, parsed)
  const { names, foldedNames, parents, kinds, depths } = index
  for (let i = 0; i < names.length; i++) {
    if (parents[i] < 0) continue
    if (useSubtreeSet && !rootMatchIndices.has(i)) continue
    const kind: PathKind = kinds[i] === 1 ? 'folder' : 'file'
    if (parsed.kindFilter && kind !== parsed.kindFilter) continue
    const fn = foldedNames[i]
    if (parsed.extensions.length > 0 && (kind === 'folder' || !parsed.extensions.some((e) => fn.endsWith(`.${e}`)))) {
      continue
    }
    if (parsed.category !== 'all' && !matchesSearchCategory({ path: names[i], kind }, parsed.category)) {
      continue
    }
    if (!parsed.hasFilterOnly && !parsed.matchPath && parsed.tokens.length <= 1 && !fn.includes(parsed.folded)) {
      continue
    }
    if (parsed.matchPath && parsed.leafToken && !fn.includes(parsed.leafToken)) {
      continue
    }
    const fullPath = materializePath(index, i)
    if (!useSubtreeSet && normalizeScopeCompare(fullPath) !== scopeNorm && !isPathWithinScope(fullPath, scopeDir)) {
      continue
    }
    const rank = scoreCandidate(fullPath, parsed, fn, kind)
    if (rank < 0) continue
    considerCompactMatch(state, i, names[i], kind, rank, depths[i], fullPath)
  }
  return finalizeCompactQueryState(state)
}

async function scanFolderScope(
  directory: string,
  parsed: ParsedQuery,
  signal: AbortSignal,
  forceRefresh: boolean
): Promise<PathResults> {
  const normalizedDir = process.platform === 'win32' ? normalizeDirScopeArg(directory) : directory
  if (await getSearchPathKind(normalizedDir) !== 'folder') throw new Error('所选目录无法读取')
  signal.throwIfAborted()
  const scopeKey = path.resolve(normalizedDir)
  const isDriveRoot = isDriveRootScope(scopeKey)
  if (process.platform === 'win32' && isDriveRoot) {
    let indexResult: PathResults | null = null
    try {
      indexResult = await searchIndex(parsed, signal, forceRefresh, scopeKey)
    } catch (err) {
      if (signal.aborted) throw err
      indexResult = null
    }
    signal.throwIfAborted()
    if (indexResult && (indexResult.paths.length > 0 || indexResult.limited)) {
      return indexResult
    }
    // Reuse already-warm whole-system fallback cache before re-walking the drive from scratch
    if (!forceRefresh) {
      const sysCached = scopeCache.get(SYSTEM_SCOPE_KEY)
      if (sysCached && Date.now() - sysCached.builtAt < CACHE_TTL_MS) {
        const fromSys = queryCompactIndexForScope(sysCached, scopeKey, parsed)
        if (fromSys.paths.length > 0 || sysCached.complete) {
          return fromSys
        }
      }
    }
  }
  const { cached, inFlight } = getOrStartScopeBuild(scopeKey, [scopeKey], isDriveRoot, forceRefresh)
  if (!inFlight && cached) {
    return queryCompactIndexCancellable(cached, parsed, signal)
  }
  const tier1Index = cached ?? (await awaitWithAbort(inFlight!.tier1Promise, signal))
  signal.throwIfAborted()
  const tier1Res = await queryCompactIndexCancellable(tier1Index, parsed, signal)
  if (tier1Index.complete || tier1Res.paths.length > 0) {
    return tier1Res
  }
  const fullIndex = await awaitWithAbort(inFlight!.fullPromise, signal)
  signal.throwIfAborted()
  return queryCompactIndexCancellable(fullIndex, parsed, signal)
}

/**
 * Background pre-warmer invoked when the user opens File Search or selects/restores a directory,
 * so the compact scope index (and persistent Windows Search OLEDB worker) is warm before first keystroke.
 */
export async function prewarmFolderSearchScope(directory: string | null): Promise<boolean> {
  if (directory === null) {
    if (process.platform === 'win32' && !process.env.VITEST) {
      ensureWindowsSearchWorker()
      return true
    }
    return false
  }
  const normalizedDir = process.platform === 'win32' ? normalizeDirScopeArg(directory) : directory
  if ((await getSearchPathKind(normalizedDir)) !== 'folder') return false
  const scopeKey = path.resolve(normalizedDir)
  const isDriveRoot = isDriveRootScope(scopeKey)
  if (process.platform === 'win32' && isDriveRoot && !process.env.VITEST) {
    ensureWindowsSearchWorker()
  }
  getOrStartScopeBuild(scopeKey, [scopeKey], isDriveRoot, false)
  return true
}

async function scanSystemFallback(
  parsed: ParsedQuery,
  signal: AbortSignal,
  forceRefresh: boolean
): Promise<PathResults> {
  const roots = await resolveSystemScanRoots()
  signal.throwIfAborted()
  const { cached, inFlight } = getOrStartScopeBuild(SYSTEM_SCOPE_KEY, roots, true, forceRefresh)

  if (!inFlight && cached) {
    return queryCompactIndexCancellable(cached, parsed, signal)
  }

  // Stage 1: return as soon as pure Tier 1 (all normal user/project dirs, unlimited depth) finishes if matches found!
  const tier1Index = cached ?? await awaitWithAbort(inFlight!.tier1Promise, signal)
  signal.throwIfAborted()
  const tier1Res = await queryCompactIndexCancellable(tier1Index, parsed, signal)
  if (tier1Res.paths.length > 0) {
    return tier1Res
  }

  // Stage 2: no Tier 1 hit (e.g. searching hidden dotfiles, node_modules, .app bundles, /opt, Library) -> await full Tier 2+3!
  const fullIndex = await awaitWithAbort(inFlight!.fullPromise, signal)
  signal.throwIfAborted()
  return queryCompactIndexCancellable(fullIndex, parsed, signal)
}

function buildContentSnippet(lineText: string, terms: string[]): string {
  const compact = lineText.replace(/\r$/, '').replace(/\t/g, '  ')
  const trimmed = compact.trim()
  if (trimmed.length <= 160) return trimmed
  const lower = trimmed.toLowerCase()
  let hitIdx = -1
  for (const term of terms) {
    const idx = lower.indexOf(term)
    if (idx >= 0 && (hitIdx < 0 || idx < hitIdx)) hitIdx = idx
  }
  const start = Math.max(0, (hitIdx >= 0 ? hitIdx : 0) - 48)
  const end = Math.min(trimmed.length, start + 156)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < trimmed.length ? '…' : ''
  return `${prefix}${trimmed.slice(start, end)}${suffix}`
}

async function inspectTextFileMatch(
  filePath: string,
  terms: string[],
  signal: AbortSignal
): Promise<{ sizeBytes: number; mtimeMs: number; matchLine: number; matchSnippet: string } | null> {
  if (signal.aborted) return null
  const st = await stat(filePath).catch(() => null)
  if (!st || !st.isFile() || st.size === 0 || st.size > MAX_CONTENT_FILE_BYTES) return null
  const fh = await open(filePath, 'r').catch(() => null)
  if (!fh) return null
  try {
    const buf = Buffer.allocUnsafe(st.size)
    const { bytesRead } = await fh.read(buf, 0, st.size, 0)
    if (signal.aborted || bytesRead === 0) return null
    const sampleLen = Math.min(bytesRead, 512)
    for (let i = 0; i < sampleLen; i++) {
      if (buf[i] === 0) return null // Binary file
    }
    const text = buf.subarray(0, bytesRead).toString('utf8')
    const lower = text.toLowerCase()
    for (const term of terms) {
      if (!lower.includes(term)) return null
    }
    const lines = text.split('\n')
    let fallbackLine = -1
    for (let idx = 0; idx < lines.length; idx++) {
      const lowLine = lines[idx].toLowerCase()
      if (terms.every((t) => lowLine.includes(t))) {
        return {
          sizeBytes: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          matchLine: idx + 1,
          matchSnippet: buildContentSnippet(lines[idx], terms)
        }
      }
      if (fallbackLine < 0 && terms.some((t) => lowLine.includes(t))) {
        fallbackLine = idx
      }
    }
    const chosen = fallbackLine >= 0 ? fallbackLine : 0
    return {
      sizeBytes: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      matchLine: chosen + 1,
      matchSnippet: buildContentSnippet(lines[chosen] ?? '', terms)
    }
  } finally {
    await fh.close().catch(() => undefined)
  }
}

function sortSearchMatches(items: PathSearchMatch[], sortBy: FolderSearchSort): PathSearchMatch[] {
  if (sortBy === 'relevance') return items
  const copy = items.slice()
  if (sortBy === 'mtime') {
    copy.sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || a.name.localeCompare(b.name))
  } else if (sortBy === 'size') {
    copy.sort((a, b) => {
      const aSize = a.kind === 'file' ? (a.sizeBytes ?? -1) : -2
      const bSize = b.kind === 'file' ? (b.sizeBytes ?? -1) : -2
      return bSize - aSize || a.name.localeCompare(b.name)
    })
  } else if (sortBy === 'name') {
    copy.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
  }
  return copy
}

async function searchDirectoryContents(
  directory: string,
  parsed: ParsedQuery,
  sortBy: FolderSearchSort,
  signal: AbortSignal
): Promise<PathSearchResult> {
  const normalizedDir = process.platform === 'win32' ? normalizeDirScopeArg(directory) : directory
  if ((await getSearchPathKind(normalizedDir)) !== 'folder') {
    throw new Error('所选目录无法读取')
  }
  signal.throwIfAborted()
  const terms = parsed.tokens
  if (terms.length === 0) {
    throw new Error('搜内容模式请输入要查找的关键词')
  }
  const rootDir = path.resolve(normalizedDir)
  const isDriveRoot = isDriveRootScope(rootDir)
  const homeDir = homedir()
  const queue: string[] = [rootDir]
  const filePaths: string[] = []
  const deadline = performance.now() + CONTENT_SCAN_BUDGET_MS
  let limited = false

  // BFS collect candidate text/code files under selected directory (skipping heavy vendor/build dirs)
  while (queue.length > 0 && filePaths.length < MAX_CONTENT_SCAN_FILES && performance.now() < deadline) {
    signal.throwIfAborted()
    const batchDirs = queue.splice(0, SCAN_CONCURRENCY)
    const dirListings = await Promise.all(
      batchDirs.map(async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
        return { dir, entries }
      })
    )
    for (const { dir, entries } of dirListings) {
      for (const entry of entries) {
        const kind = getPathKind(entry)
        if (!kind) continue
        const full = joinChildPath(dir, entry.name)
        const foldedFull = foldPath(full)
        if (parsed.excludes.length > 0 && parsed.excludes.some((ex) => foldedFull.includes(ex))) {
          continue
        }
        if (kind === 'folder') {
          const winClass =
            process.platform === 'win32' ? classifyWindowsSystemDir(full, entry.name, homeDir, isDriveRoot) : null
          if (
            (process.platform === 'win32'
              ? DEFERRED_DIR_NAMES_LOWER.has(entry.name.toLowerCase()) ||
                winClass === 'skip' ||
                (isDriveRoot && winClass === 3)
              : DEFERRED_DIR_NAMES.has(entry.name)) ||
            entry.name.startsWith('.')
          ) {
            continue
          }
          if (process.platform === 'darwin' && MAC_PACKAGE_SUFFIX.test(entry.name)) continue
          queue.push(full)
        } else {
          if (parsed.kindFilter === 'folder') continue
          const foldedName = foldPath(entry.name)
          if (parsed.extensions.length > 0) {
            if (!parsed.extensions.some((ext) => foldedName.endsWith(`.${ext}`))) continue
          } else if (!isPreviewTextPath(full)) {
            continue
          }
          if (parsed.category !== 'all' && !matchesSearchCategory({ path: full, kind: 'file' }, parsed.category)) {
            continue
          }
          filePaths.push(full)
          if (filePaths.length >= MAX_CONTENT_SCAN_FILES) {
            limited = true
            break
          }
        }
      }
      if (filePaths.length >= MAX_CONTENT_SCAN_FILES) break
    }
  }
  if (queue.length > 0) limited = true

  const matches: PathSearchMatch[] = []
  let scannedFiles = 0
  let cursor = 0

  const worker = async () => {
    while (cursor < filePaths.length && matches.length < MAX_RESULTS && performance.now() < deadline) {
      if (signal.aborted) return
      const idx = cursor++
      const filePath = filePaths[idx]
      scannedFiles++
      const hit = await inspectTextFileMatch(filePath, terms, signal)
      if (hit && matches.length < MAX_RESULTS) {
        matches.push({
          path: filePath,
          name: path.basename(filePath) || filePath,
          kind: 'file',
          sizeBytes: hit.sizeBytes,
          mtimeMs: hit.mtimeMs,
          matchLine: hit.matchLine,
          matchSnippet: hit.matchSnippet
        })
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONTENT_SCAN_CONCURRENCY, Math.max(1, filePaths.length)) }, worker))
  signal.throwIfAborted()
  if (cursor < filePaths.length || matches.length >= MAX_RESULTS) limited = true

  const ordered = sortSearchMatches(matches, sortBy)
  return {
    items: ordered.slice(0, MAX_RESULTS),
    limited,
    mode: 'content',
    scannedFiles
  }
}

export async function searchPaths(
  input: string,
  directory: string | null,
  signal: AbortSignal,
  options?: FolderSearchOptions
): Promise<PathSearchResult> {
  signal.throwIfAborted()
  if (typeof input !== 'string' || input.length > PATH_SEARCH_QUERY_LIMIT || /[\u0000-\u001f]/.test(input)) {
    throw new Error('请输入有效的名称或路径')
  }
  const forceRefresh = Boolean(options?.forceRefresh)
  const mode = options?.mode ?? 'name'
  const category: FolderSearchCategory = options?.category ?? 'all'
  const sortBy: FolderSearchSort = options?.sortBy ?? 'relevance'

  if (forceRefresh && directory === null) {
    systemIndexEmptyAt = 0
  }

  let query = input.trim()
  if (!query) return { items: [], limited: false, mode }
  if (query === '~' || /^~[/\\]/.test(query)) query = path.join(homedir(), query.slice(2))

  const parsed = parseSearchQuery(query, category)
  if (mode === 'content') {
    if (!directory) {
      throw new Error('搜内容需要先选择一个目录（可在上方快捷选择当前笔记库或任意文件夹）')
    }
    return searchDirectoryContents(directory, parsed, sortBy, signal)
  }

  if (directory === null && parsed.raw && path.isAbsolute(parsed.raw) && !parsed.hasFilterOnly) {
    const st = await stat(parsed.raw).catch(() => null)
    const kind = getPathKind(st)
    signal.throwIfAborted()
    if (kind && st) {
      return {
        items: [
          {
            path: parsed.raw,
            name: path.basename(parsed.raw) || parsed.raw,
            kind,
            sizeBytes: kind === 'file' ? st.size : undefined,
            mtimeMs: Math.round(st.mtimeMs)
          }
        ],
        limited: false,
        mode: 'name'
      }
    }
  }

  let found: PathResults
  if (directory !== null) {
    found = await scanFolderScope(directory, parsed, signal, forceRefresh)
  } else {
    const skipSystemIndex =
      !forceRefresh &&
      systemIndexEmptyAt > 0 &&
      Date.now() - systemIndexEmptyAt < CACHE_TTL_MS &&
      scopeCache.has(SYSTEM_SCOPE_KEY)

    if (skipSystemIndex) {
      found = await scanSystemFallback(parsed, signal, false)
    } else {
      let indexResult: PathResults | null = null
      let indexFailed = false
      try {
        indexResult = await searchIndex(parsed, signal, forceRefresh)
      } catch (err) {
        if (signal.aborted) throw err
        indexResult = null
        indexFailed = true
      }
      signal.throwIfAborted()

      // Fallback to high-speed whole-system parallel scan when Spotlight / Windows Search is disabled,
      // unavailable, or returns 0 hits (e.g. unindexed volumes, /Applications/data, hidden dotfiles).
      // Only cache the skip-index marker when the system search index itself failed/is unavailable,
      // so a single typo/0-hit query never disables Spotlight / Windows Search for 3 minutes.
      if (!indexResult || (indexResult.paths.length === 0 && !indexResult.limited)) {
        if (indexFailed) {
          systemIndexEmptyAt = Date.now()
        }
        found = await scanSystemFallback(parsed, signal, forceRefresh)
      } else {
        systemIndexEmptyAt = 0
        found = indexResult
      }
    }
  }

  signal.throwIfAborted()
  const unique = new Map<string, SearchCandidate & { name: string; rank: number; depth: number; orderIndex: number }>()
  let orderIndex = 0
  for (const candidate of found.paths) {
    if (!isAbsoluteSearchPath(candidate.path)) continue
    const rank = scoreCandidate(candidate.path, parsed, undefined, candidate.kind)
    if (rank < 0) continue
    const key = process.platform === 'win32' ? foldPath(candidate.path) : candidate.path
    if (!unique.has(key)) {
      const name = path.basename(candidate.path) || candidate.path
      const depth = candidate.depth ?? candidate.path.split(/[/\\]/).length
      unique.set(key, {
        ...candidate,
        name,
        rank,
        depth,
        orderIndex: orderIndex++
      })
    }
  }

  const ranked = [...unique.values()].sort(compareSearchCandidates)

  const needsStatSort = sortBy === 'mtime' || sortBy === 'size'
  const statCap = needsStatSort ? MAX_STAT_FOR_SORT : MAX_RESULTS + 1
  const items: PathSearchMatch[] = []
  // 批量 stat 补齐文件大小与修改时间，同时确认索引条目有效并应用分类/类型过滤
  for (let index = 0; index < ranked.length && items.length < statCap; index += INDEX_STAT_BATCH) {
    const batch = ranked.slice(index, index + INDEX_STAT_BATCH)
    const classified = await Promise.all(
      batch.map(async ({ path: itemPath, name, kind }) => {
        const st = await stat(itemPath).catch(() => null)
        const actualKind = getPathKind(st) ?? kind ?? null
        if (!actualKind) return null
        if (parsed.kindFilter && actualKind !== parsed.kindFilter) return null
        if (parsed.extensions.length > 0 && actualKind === 'folder') return null
        if (parsed.category !== 'all' && !matchesSearchCategory({ path: itemPath, kind: actualKind }, parsed.category)) {
          return null
        }
        const entry: PathSearchMatch = {
          path: itemPath,
          name,
          kind: actualKind,
          ...(actualKind === 'file' && st ? { sizeBytes: st.size } : {}),
          ...(st ? { mtimeMs: Math.round(st.mtimeMs) } : {})
        }
        return entry
      })
    )
    signal.throwIfAborted()
    for (const item of classified) {
      if (item) items.push(item)
    }
  }

  const sorted = sortSearchMatches(items, sortBy)
  return {
    items: sorted.slice(0, MAX_RESULTS),
    limited: found.limited || sorted.length > MAX_RESULTS,
    mode: 'name'
  }
}

function compareNaturalNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

function isHiddenEntryName(name: string): boolean {
  return name.startsWith('.') || OS_HIDDEN_JUNK_LOWER.has(name.toLowerCase())
}

function expandUserPathCandidate(rawCandidate: string): string {
  let text = rawCandidate.trim()
  if (!text) return ''
  if (text === '~') {
    text = homedir()
  } else if (/^~[/\\]/.test(text)) {
    text = path.join(homedir(), text.slice(2))
  } else if (process.platform === 'win32' && /^[a-zA-Z]:$/.test(text)) {
    text = `${text}\\`
  }
  if (!path.isAbsolute(text)) return ''
  return path.resolve(text)
}

function unescapePosixShellPath(raw: string): string {
  return raw.replace(/\\([ ()'"&;,\[\]])/g, '$1')
}

async function statPathWithFallback(
  rawCandidate: string
): Promise<{ resolvedPath: string; stats: Stats } | null> {
  const normalized = expandUserPathCandidate(rawCandidate)
  if (!normalized || !isAbsoluteSearchPath(normalized)) return null
  const direct = await stat(normalized).catch(() => null)
  if (direct) return { resolvedPath: normalized, stats: direct }
  if (process.platform !== 'win32' && /\\[ ()'"&;,\[\]]/.test(rawCandidate)) {
    const unescaped = expandUserPathCandidate(unescapePosixShellPath(rawCandidate))
    if (unescaped && unescaped !== normalized && isAbsoluteSearchPath(unescaped)) {
      const alt = await stat(unescaped).catch(() => null)
      if (alt) return { resolvedPath: unescaped, stats: alt }
    }
  }
  return null
}

function sortDirectoryMatches(
  items: PathSearchMatch[],
  sortBy: FolderSearchSort,
  options?: { foldersFirstOnDefault?: boolean; rankMap?: Map<string, { rank: number; depth: number }> }
): PathSearchMatch[] {
  const copy = items.slice()
  if (sortBy === 'mtime') {
    copy.sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || compareNaturalNames(a.name, b.name))
    return copy
  }
  if (sortBy === 'size') {
    copy.sort((a, b) => {
      const aSize = a.kind === 'file' ? (a.sizeBytes ?? -1) : -2
      const bSize = b.kind === 'file' ? (b.sizeBytes ?? -1) : -2
      return bSize - aSize || compareNaturalNames(a.name, b.name)
    })
    return copy
  }
  if (sortBy === 'name') {
    copy.sort((a, b) => compareNaturalNames(a.name, b.name) || a.path.localeCompare(b.path))
    return copy
  }
  // 'relevance': rank (when filtering) -> depth (when recursive) -> folders first -> natural name
  const rankMap = options?.rankMap
  const foldersFirst = options?.foldersFirstOnDefault !== false
  copy.sort((a, b) => {
    if (rankMap) {
      const ra = rankMap.get(a.path)
      const rb = rankMap.get(b.path)
      if (ra && rb) {
        if (ra.rank !== rb.rank) return ra.rank - rb.rank
        if (ra.depth !== rb.depth) return ra.depth - rb.depth
      }
    }
    if (foldersFirst && a.kind !== b.kind) {
      return a.kind === 'folder' ? -1 : 1
    }
    return compareNaturalNames(a.name, b.name) || a.path.localeCompare(b.path)
  })
  return copy
}

/**
 * Resolves a user-entered path (supporting `~`, quoted paths, `file://` URIs, and shell-escaped spaces)
 * to verify whether it exists as a directory or file.
 */
export async function resolveDirectPath(rawInput: string): Promise<FolderPathResolveResult> {
  if (typeof rawInput !== 'string' || rawInput.length > PATH_SEARCH_QUERY_LIMIT || /[\u0000-\u001f]/.test(rawInput)) {
    return {
      exists: false,
      kind: null,
      resolvedPath: '',
      directory: null,
      parentDirectory: null,
      error: '请输入有效的目录或文件路径'
    }
  }
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return {
      exists: false,
      kind: null,
      resolvedPath: '',
      directory: null,
      parentDirectory: null,
      error: '请输入要访问的路径'
    }
  }
  const parsed = parseDirectPathInput(trimmed)
  // If user pasted a bare path (e.g. from path address bar), allow even when no operators peeled
  let candidate = parsed ? parsed.pathCandidate : trimmed.replace(/^(['"])(.*)\1$/, '$2').trim()
  if (parsed?.filterSuffix) {
    // In explicit path resolution, check whether the full unquoted string itself is a real path first
    const fullCheck = await statPathWithFallback(trimmed.replace(/^(['"])(.*)\1$/, '$2').trim())
    if (fullCheck) {
      const kind = getPathKind(fullCheck.stats)
      if (kind) {
        const directory = kind === 'folder' ? fullCheck.resolvedPath : path.dirname(fullCheck.resolvedPath)
        return {
          exists: true,
          kind,
          resolvedPath: fullCheck.resolvedPath,
          directory,
          parentDirectory: getParentDirectoryPath(directory)
        }
      }
    }
  }
  if (!candidate) {
    return {
      exists: false,
      kind: null,
      resolvedPath: '',
      directory: null,
      parentDirectory: null,
      error: '请输入有效的目录或文件路径'
    }
  }

  const found = await statPathWithFallback(candidate)
  if (!found) {
    const expanded = expandUserPathCandidate(candidate)
    if (!expanded) {
      return {
        exists: false,
        kind: null,
        resolvedPath: candidate,
        directory: null,
        parentDirectory: null,
        error:
          process.platform === 'win32'
            ? '请输入完整路径（如 C:\\Users\\... 或 D:\\）'
            : '请输入完整路径（如 /Users/... 或 ~/Downloads）'
      }
    }
    return {
      exists: false,
      kind: null,
      resolvedPath: expanded,
      directory: null,
      parentDirectory: null,
      error: `路径不存在或无法访问：${expanded}`
    }
  }
  const kind = getPathKind(found.stats)
  if (!kind) {
    return {
      exists: false,
      kind: null,
      resolvedPath: found.resolvedPath,
      directory: null,
      parentDirectory: null,
      error: `不支持访问该路径类型：${found.resolvedPath}`
    }
  }
  const directory = kind === 'folder' ? found.resolvedPath : path.dirname(found.resolvedPath)
  return {
    exists: true,
    kind,
    resolvedPath: found.resolvedPath,
    directory,
    parentDirectory: getParentDirectoryPath(directory)
  }
}

function mapReadDirError(err: unknown): Error {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  if (code === 'EACCES' || code === 'EPERM') {
    return new Error('没有权限读取该目录（可在系统设置中授权）')
  }
  if (code === 'ENOENT') {
    return new Error('该目录不存在或已移动')
  }
  return new Error('所选目录无法读取')
}

/**
 * Directly accesses a specified directory or file path and lists all matching files & folders.
 * Supports:
 * - Exact directory listing (all direct children, up to 5,000 entries — not capped at 60)
 * - Optional recursive listing (`recursive: true`) with 2-tier BFS so user files precede heavy build/vendor dirs
 * - Partial path completion (`allowPartialPath: true`, e.g. `/Users/alice/Down` -> filters `/Users/alice` by `Down`)
 * - Inline search operators (`*.ext`, `ext:...`, `type:file|dir`, `-exclude`) and `~` / quoted / `file://` paths
 */
export async function listDirectoryEntries(
  rawTarget: string,
  signal: AbortSignal,
  options?: FolderDirectoryListOptions
): Promise<PathSearchResult> {
  signal.throwIfAborted()
  if (typeof rawTarget !== 'string' || rawTarget.length > PATH_SEARCH_QUERY_LIMIT || /[\u0000-\u001f]/.test(rawTarget)) {
    throw new Error('请输入有效的目录或文件路径')
  }
  const trimmed = rawTarget.trim()
  if (!trimmed) {
    return { items: [], limited: false, mode: 'name', totalCount: 0, hiddenCount: 0 }
  }

  const category: FolderSearchCategory = options?.category ?? 'all'
  const sortBy: FolderSearchSort = options?.sortBy ?? 'relevance'
  const allowPartialPath = Boolean(options?.allowPartialPath)

  const parsedDirect = parseDirectPathInput(trimmed)
  let pathCandidate = parsedDirect ? parsedDirect.pathCandidate : trimmed
  let filterText = [parsedDirect?.filterSuffix ?? '', options?.filterQuery ?? ''].filter(Boolean).join(' ').trim()

  let targetDir: string | null = null
  let partialPathFilter = ''

  // Step 1: Check if candidate itself exists on disk (file or folder)
  let directHit = await statPathWithFallback(pathCandidate)
  if (!directHit && parsedDirect?.filterSuffix) {
    // Handle rare directory names containing space + `-something`
    const unquoted = trimmed.replace(/^(['"])(.*)\1$/, '$2').trim()
    const fullHit = await statPathWithFallback(unquoted)
    if (fullHit) {
      directHit = fullHit
      pathCandidate = unquoted
      filterText = (options?.filterQuery ?? '').trim()
    }
  }
  signal.throwIfAborted()

  if (directHit) {
    const kind = getPathKind(directHit.stats)
    if (kind === 'file') {
      const parentDir = path.dirname(directHit.resolvedPath)
      const fileItem: PathSearchMatch = {
        path: directHit.resolvedPath,
        name: path.basename(directHit.resolvedPath) || directHit.resolvedPath,
        kind: 'file',
        sizeBytes: directHit.stats.size,
        mtimeMs: Math.round(directHit.stats.mtimeMs)
      }
      return {
        items: [fileItem],
        limited: false,
        mode: 'name',
        resolvedDirectory: parentDir,
        parentDirectory: getParentDirectoryPath(parentDir),
        totalCount: 1,
        hiddenCount: 0,
        recursive: false,
        matchedFilePath: directHit.resolvedPath
      }
    }
    if (kind === 'folder') {
      targetDir = directHit.resolvedPath
    }
  }

  // Step 2: If exact path doesn't exist and partial path completion is enabled, check:
  // (a) existing directory prefix before whitespace (e.g. `/Applications/data/markdown readme`)
  // (b) existing parent directory + trailing leaf filter (e.g. `/Applications/data/mark`)
  if (!targetDir && allowPartialPath) {
    if (/\s/.test(pathCandidate)) {
      let splitIdx = pathCandidate.lastIndexOf(' ')
      while (splitIdx > 0) {
        const prefix = pathCandidate.slice(0, splitIdx).trim()
        const suffix = pathCandidate.slice(splitIdx + 1).trim()
        if (prefix && suffix) {
          const prefixHit = await statPathWithFallback(prefix)
          signal.throwIfAborted()
          if (prefixHit && prefixHit.stats.isDirectory()) {
            targetDir = prefixHit.resolvedPath
            partialPathFilter = suffix
            break
          }
        }
        splitIdx = pathCandidate.lastIndexOf(' ', splitIdx - 1)
      }
    }

    if (!targetDir && !/[\\/]$/.test(pathCandidate)) {
      const normalizedAttempt = expandUserPathCandidate(pathCandidate)
      const parentAttempt = getParentDirectoryPath(normalizedAttempt)
      const leaf = path.basename(normalizedAttempt)
      if (parentAttempt && leaf) {
        const parentHit = await statPathWithFallback(parentAttempt)
        signal.throwIfAborted()
        if (parentHit && parentHit.stats.isDirectory()) {
          targetDir = parentHit.resolvedPath
          partialPathFilter = leaf
        }
      }
    }
  }

  if (!targetDir) {
    const attempted = expandUserPathCandidate(pathCandidate) || pathCandidate
    return {
      items: [],
      limited: false,
      mode: 'name',
      totalCount: 0,
      hiddenCount: 0,
      recursive: Boolean(options?.recursive),
      pathNotFound: attempted
    }
  }

  const combinedFilter = [partialPathFilter, filterText].filter(Boolean).join(' ').trim()
  const parsedFilter = combinedFilter ? parseSearchQuery(combinedFilter, category) : null
  const wantsHiddenByFilter = Boolean(
    partialPathFilter.startsWith('.') || parsedFilter?.tokens.some((token) => token.startsWith('.'))
  )
  const includeHidden = Boolean(options?.includeHidden) || wantsHiddenByFilter
  // Keep partial-path typing focused on the parent directory for crisp completion
  const recursive = Boolean(options?.recursive) && !partialPathFilter
  const limit = Math.max(
    1,
    Math.min(
      MAX_DIRECTORY_LIST_LIMIT,
      options?.limit ?? (recursive ? DEFAULT_RECURSIVE_LIST_LIMIT : DEFAULT_DIRECT_LIST_LIMIT)
    )
  )

  const parentDirectory = getParentDirectoryPath(targetDir)

  if (!recursive) {
    let dirents
    try {
      dirents = await readdir(targetDir, { withFileTypes: true })
    } catch (err) {
      throw mapReadDirError(err)
    }
    signal.throwIfAborted()

    let hiddenCount = 0
    interface DirectCandidate {
      name: string
      fullPath: string
      kind: PathKind
      rank: number
      stats?: Stats | null
    }
    const rawEntries: Array<{ name: string; fullPath: string; kind: PathKind | null; isSymlink: boolean }> = []
    for (const entry of dirents) {
      const name = entry.name
      if (!includeHidden && isHiddenEntryName(name)) {
        hiddenCount++
        continue
      }
      const kind = getPathKind(entry)
      const isSymlink = !kind && entry.isSymbolicLink()
      if (!kind && !isSymlink) continue
      rawEntries.push({
        name,
        fullPath: joinChildPath(targetDir, name),
        kind,
        isSymlink
      })
    }

    // Resolve symlinks in parallel batches so symlinked folders/files (e.g. /tmp, /Volumes) appear accurately
    const resolvedCandidates: DirectCandidate[] = []
    const symlinks = rawEntries.filter((e) => e.isSymlink)
    const symlinkStats = new Map<string, Stats | null>()
    for (let i = 0; i < symlinks.length; i += LIST_STAT_BATCH) {
      const batch = symlinks.slice(i, i + LIST_STAT_BATCH)
      const res = await Promise.all(batch.map(async (item) => ({ path: item.fullPath, st: await stat(item.fullPath).catch(() => null) })))
      signal.throwIfAborted()
      for (const item of res) symlinkStats.set(item.path, item.st)
    }

    for (const entry of rawEntries) {
      let kind = entry.kind
      let preStats: Stats | null | undefined = undefined
      if (!kind && entry.isSymlink) {
        const st = symlinkStats.get(entry.fullPath) ?? null
        kind = getPathKind(st)
        if (!kind) continue
        preStats = st
      }
      if (!kind) continue

      let rank = 2
      if (parsedFilter) {
        rank = scoreCandidate(entry.fullPath, parsedFilter, foldPath(entry.name), kind)
        if (rank < 0) continue
      } else if (category !== 'all' && !matchesSearchCategory({ path: entry.fullPath, kind }, category)) {
        continue
      }
      resolvedCandidates.push({
        name: entry.name,
        fullPath: entry.fullPath,
        kind,
        rank,
        stats: preStats
      })
    }

    const totalCount = resolvedCandidates.length
    const needsStatSort = sortBy === 'mtime' || sortBy === 'size'
    let toStat = resolvedCandidates
    if (!needsStatSort && resolvedCandidates.length > limit) {
      // Pre-sort before statting so huge flat directories only stat up to `limit`
      resolvedCandidates.sort((a, b) => {
        if (sortBy === 'relevance') {
          if (parsedFilter && !parsedFilter.hasFilterOnly && a.rank !== b.rank) return a.rank - b.rank
          if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
        }
        return compareNaturalNames(a.name, b.name) || a.fullPath.localeCompare(b.fullPath)
      })
      toStat = resolvedCandidates.slice(0, limit)
    } else if (needsStatSort && resolvedCandidates.length > MAX_DIRECTORY_LIST_LIMIT) {
      toStat = resolvedCandidates.slice(0, MAX_DIRECTORY_LIST_LIMIT)
    }

    const items: PathSearchMatch[] = []
    const rankMap = parsedFilter && !parsedFilter.hasFilterOnly
      ? new Map<string, { rank: number; depth: number }>()
      : undefined

    for (let i = 0; i < toStat.length; i += LIST_STAT_BATCH) {
      const batch = toStat.slice(i, i + LIST_STAT_BATCH)
      const built = await Promise.all(
        batch.map(async (entry) => {
          const st = entry.stats !== undefined ? entry.stats : await stat(entry.fullPath).catch(() => null)
          const item: PathSearchMatch = {
            path: entry.fullPath,
            name: entry.name,
            kind: entry.kind,
            ...(entry.kind === 'file' && st ? { sizeBytes: st.size } : {}),
            ...(st ? { mtimeMs: Math.round(st.mtimeMs) } : {})
          }
          return { item, rank: entry.rank }
        })
      )
      signal.throwIfAborted()
      for (const { item, rank } of built) {
        items.push(item)
        if (rankMap) rankMap.set(item.path, { rank, depth: 1 })
      }
    }

    const sorted = sortDirectoryMatches(items, sortBy, {
      foldersFirstOnDefault: true,
      rankMap
    })

    return {
      items: sorted.slice(0, limit),
      limited: totalCount > limit,
      mode: 'name',
      resolvedDirectory: targetDir,
      parentDirectory,
      totalCount,
      hiddenCount,
      recursive: false,
      ...(partialPathFilter ? { partialPathFilter } : {})
    }
  }

  // Recursive directory listing (2-tier BFS so normal project files precede heavy build/vendor dirs)
  let rootDirents
  try {
    rootDirents = await readdir(targetDir, { withFileTypes: true })
  } catch (err) {
    throw mapReadDirError(err)
  }
  signal.throwIfAborted()

  const isDriveRoot = isDriveRootScope(targetDir)
  const homeDir = homedir()
  const skipAbs =
    process.platform === 'darwin'
      ? MAC_SKIP_ABS
      : process.platform === 'linux'
        ? LINUX_SKIP_ABS
        : null

  interface RecursiveCandidate {
    name: string
    fullPath: string
    kind: PathKind
    rank: number
    depth: number
  }
  const collected: RecursiveCandidate[] = []
  const collectCap =
    sortBy === 'mtime' || sortBy === 'size'
      ? Math.min(MAX_DIRECTORY_LIST_LIMIT, Math.max(limit, 3_000))
      : limit
  const deadline = performance.now() + RECURSIVE_LIST_BUDGET_MS
  let hiddenCount = 0
  let truncated = false

  const normalQueue: Array<{ dir: string; depth: number }> = []
  const deferredQueue: Array<{ dir: string; depth: number }> = []

  const processDirEntries = (dir: string, depth: number, entries: typeof rootDirents) => {
    for (const entry of entries) {
      const name = entry.name
      const isHidden = isHiddenEntryName(name)
      if (!includeHidden && isHidden) {
        hiddenCount++
        continue
      }
      const kind = getPathKind(entry)
      if (!kind) continue
      const fullPath = joinChildPath(dir, name)
      if (skipAbs?.has(fullPath)) continue
      if (parsedFilter && parsedFilter.excludes.length > 0) {
        const foldedFull = foldPath(fullPath)
        if (parsedFilter.excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      let winClass: 'skip' | 3 | 2 | null = null
      if (process.platform === 'win32') {
        winClass = classifyWindowsSystemDir(fullPath, name, homeDir, isDriveRoot)
        if (winClass === 'skip') continue
      }

      if (kind === 'folder') {
        const isMacPkg = process.platform === 'darwin' && MAC_PACKAGE_SUFFIX.test(name)
        if (!isMacPkg) {
          const isDeferred =
            winClass === 3 ||
            winClass === 2 ||
            (process.platform === 'win32'
              ? DEFERRED_DIR_NAMES_LOWER.has(name.toLowerCase())
              : DEFERRED_DIR_NAMES.has(name)) ||
            isHidden
          if (isDeferred) {
            if (includeHidden || (!isHidden && !isDriveRoot)) {
              deferredQueue.push({ dir: fullPath, depth: depth + 1 })
            }
          } else {
            normalQueue.push({ dir: fullPath, depth: depth + 1 })
          }
        }
      }

      let rank = 2
      if (parsedFilter) {
        rank = scoreCandidate(fullPath, parsedFilter, foldPath(name), kind)
        if (rank < 0) continue
      } else if (category !== 'all' && !matchesSearchCategory({ path: fullPath, kind }, category)) {
        continue
      }

      if (collected.length < collectCap) {
        collected.push({ name, fullPath, kind, rank, depth })
      } else {
        truncated = true
        break
      }
    }
  }

  processDirEntries(targetDir, 1, rootDirents)

  while ((normalQueue.length > 0 || deferredQueue.length > 0) && collected.length < collectCap) {
    if (performance.now() >= deadline) {
      truncated = true
      break
    }
    signal.throwIfAborted()
    const source = normalQueue.length > 0 ? normalQueue : deferredQueue
    const batch = source.splice(0, SCAN_CONCURRENCY)
    const listings = await Promise.all(
      batch.map(async (item) => ({
        dir: item.dir,
        depth: item.depth,
        entries: await readdir(item.dir, { withFileTypes: true }).catch(() => [])
      }))
    )
    signal.throwIfAborted()
    for (const listing of listings) {
      if (collected.length >= collectCap) {
        truncated = true
        break
      }
      processDirEntries(listing.dir, listing.depth, listing.entries)
    }
  }

  if (normalQueue.length > 0 || deferredQueue.length > 0) {
    truncated = true
  }

  const items: PathSearchMatch[] = []
  const rankMap = new Map<string, { rank: number; depth: number }>()
  for (let i = 0; i < collected.length; i += LIST_STAT_BATCH) {
    const batch = collected.slice(i, i + LIST_STAT_BATCH)
    const built = await Promise.all(
      batch.map(async (entry) => {
        const st = await stat(entry.fullPath).catch(() => null)
        const item: PathSearchMatch = {
          path: entry.fullPath,
          name: entry.name,
          kind: entry.kind,
          ...(entry.kind === 'file' && st ? { sizeBytes: st.size } : {}),
          ...(st ? { mtimeMs: Math.round(st.mtimeMs) } : {})
        }
        return { item, rank: entry.rank, depth: entry.depth }
      })
    )
    signal.throwIfAborted()
    for (const { item, rank, depth } of built) {
      items.push(item)
      rankMap.set(item.path, { rank, depth })
    }
  }

  const sorted = sortDirectoryMatches(items, sortBy, {
    foldersFirstOnDefault: !parsedFilter || parsedFilter.hasFilterOnly,
    rankMap
  })

  return {
    items: sorted.slice(0, limit),
    limited: truncated || sorted.length > limit,
    mode: 'name',
    resolvedDirectory: targetDir,
    parentDirectory,
    totalCount: sorted.length,
    hiddenCount,
    recursive: true
  }
}
