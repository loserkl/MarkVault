import { spawn } from 'node:child_process'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import {
  isPreviewTextPath,
  matchesSearchCategory,
  parseAdvancedSearchTokens,
  type ParsedAdvancedSearchQuery
} from '../../shared/folderSearchActions'
import {
  PATH_SEARCH_QUERY_LIMIT,
  type FolderSearchCategory,
  type FolderSearchOptions,
  type FolderSearchSort,
  type PathSearchMatch,
  type PathSearchResult
} from '../../shared/workbenchTypes'

const MAX_RESULTS = 60
const MAX_INDEX_PATHS = 280
const MAX_STAT_FOR_SORT = 160
const CONTENT_SCAN_CONCURRENCY = 16
const CONTENT_SCAN_BUDGET_MS = 7_500
const MAX_CONTENT_SCAN_FILES = 4_000
const MAX_CONTENT_FILE_BYTES = 2 * 1024 * 1024
const MAX_INDEX_OUTPUT = 4 * 1024 * 1024
const INDEX_STAT_BATCH = 16
const SCAN_CONCURRENCY = 32
const FOLDER_SCAN_BUDGET_MS = 6_000
const SYSTEM_SCAN_BUDGET_MS = 8_500
const MAX_CACHE_ENTRIES = 800_000
const MIN_CACHE_ENTRIES = 1_000
const MAX_CACHED_SCOPES = 2
const CACHE_TTL_MS = 180_000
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
  'System Volume Information'
])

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

interface CompactScopeIndex {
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

const SYSTEM_SCOPE_KEY = '__MARKVAULT_SYSTEM__'
const scopeCache = new Map<string, CompactScopeIndex>()
const inFlightBuilds = new Map<string, InFlightBuild>()
const scopeGenerations = new Map<string, number>()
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
    if (scopeCache.size > 0) scheduleCacheSweep()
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
  systemIndexEmptyAt = 0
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

export function buildWindowsPathQuery(query: string): string {
  const field = /[/\\]/.test(query) ? 'System.ItemPathDisplay' : 'System.FileName'
  const literal = query.replaceAll('/', '\\').replace(/[%_\[]/g, (char) => `[${char}]`).replaceAll("'", "''")
  return `SELECT TOP ${MAX_INDEX_PATHS + 1} System.ItemPathDisplay FROM SYSTEMINDEX ` +
    `WHERE ${field} LIKE '%${literal}%' ORDER BY System.ItemNameDisplay`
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

interface ParsedQuery {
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

function parseSearchQuery(rawQuery: string, category: FolderSearchCategory = 'all'): ParsedQuery {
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

function searchIndex(parsed: ParsedQuery, signal: AbortSignal): Promise<PathResults> {
  const accept = (candidatePath: string) => scoreCandidate(candidatePath, parsed) >= 0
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
    if (query && path.posix.isAbsolute(query)) args.push('-onlyin', path.posix.dirname(query.replace(/\/+$/, '')))
    args.push(`kMDItemFSName == "*${pattern}*"c`)
    return readIndexPaths('/usr/bin/mdfind', args, signal, 'Spotlight 查询失败，可以选择目录搜索', undefined, accept)
  }
  if (process.platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const script = Buffer.from(WINDOWS_SEARCH_SCRIPT, 'utf16le').toString('base64')
    const winQuery = parsed.hasFilterOnly
      ? parsed.extensions[0]
        ? `.${parsed.extensions[0]}`
        : ''
      : parsed.matchPath || parsed.tokens.length <= 1
        ? parsed.raw
        : parsed.tokens.reduce((a, b) => (b.length > a.length ? b : a), parsed.raw)
    if (!winQuery) return Promise.resolve({ paths: [], limited: false })
    return readIndexPaths(
      powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script], signal,
      'Windows Search 暂不可用，可以选择目录搜索', buildWindowsPathQuery(winQuery), accept
    )
  }
  throw new Error('当前系统可以通过选择目录搜索')
}

async function resolveSystemScanRoots(): Promise<string[]> {
  if (process.platform !== 'win32') return ['/']
  const candidates: string[] = []
  const home = homedir()
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'
  const checks = await Promise.all(
    Array.from(letters).map(async (ch) => {
      const root = `${ch}:\\`
      const ok = await stat(root).then((s) => s.isDirectory()).catch(() => false)
      return ok ? root : null
    })
  )
  for (const r of checks) {
    if (r) candidates.push(r)
  }
  return candidates.length > 0 ? candidates : [home]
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

function queryCompactIndex(index: CompactScopeIndex, parsed: ParsedQuery): PathResults {
  const candidates: Array<SearchCandidate & { name: string; rank: number; depth: number }> = []
  const { names, foldedNames, kinds, depths } = index
  const total = names.length
  const singleNameOnly = !parsed.hasFilterOnly && !parsed.matchPath && parsed.tokens.length <= 1
  const longestToken = parsed.tokens.reduce((a, b) => (b.length > a.length ? b : a), parsed.folded)

  // Quick lower-bound pass: skip roots (parents[i] < 0)
  for (let i = 0; i < total; i++) {
    if (index.parents[i] < 0) continue
    const kind: PathKind = kinds[i] === 1 ? 'folder' : 'file'
    if (parsed.kindFilter && kind !== parsed.kindFilter) continue
    const fn = foldedNames[i]
    if (parsed.extensions.length > 0) {
      if (kind === 'folder') continue
      if (!parsed.extensions.some((ext) => fn.endsWith(`.${ext}`))) continue
    }
    if (parsed.category !== 'all' && !matchesSearchCategory({ path: names[i], kind }, parsed.category)) {
      continue
    }

    if (parsed.hasFilterOnly) {
      const fullPath = materializePath(index, i)
      if (parsed.excludes.length > 0) {
        const foldedFull = foldPath(fullPath)
        if (parsed.excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      candidates.push({
        path: fullPath,
        name: names[i],
        kind,
        rank: 2,
        depth: depths[i]
      })
      continue
    }

    if (singleNameOnly) {
      if (!fn.includes(parsed.folded)) continue
      const fullPath = materializePath(index, i)
      if (parsed.excludes.length > 0) {
        const foldedFull = foldPath(fullPath)
        if (parsed.excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      const rank = fn === parsed.folded ? 0 : stripExtension(fn) === parsed.folded ? 0.5 : fn.startsWith(parsed.folded) ? 1 : 2
      candidates.push({
        path: fullPath,
        name: names[i],
        kind,
        rank,
        depth: depths[i]
      })
      continue
    }

    if (parsed.matchPath) {
      // Fast filter: basename must contain the trailing segment when present
      if (parsed.leafToken && !fn.includes(parsed.leafToken)) continue
      const fullPath = materializePath(index, i)
      const rank = scoreCandidate(fullPath, parsed, fn, kind)
      if (rank < 0) continue
      candidates.push({
        path: fullPath,
        name: names[i],
        kind,
        rank,
        depth: depths[i]
      })
      continue
    }

    // Multi-keyword query: check basename first; if any token appears in basename, check full path
    const matchesInName = parsed.tokens.every((t) => fn.includes(t))
    if (matchesInName) {
      const fullPath = materializePath(index, i)
      if (parsed.excludes.length > 0) {
        const foldedFull = foldPath(fullPath)
        if (parsed.excludes.some((ex) => foldedFull.includes(ex))) continue
      }
      const rank = fn === parsed.folded ? 0 : fn.startsWith(parsed.folded) ? 1 : fn.includes(parsed.folded) ? 2 : 3
      candidates.push({
        path: fullPath,
        name: names[i],
        kind,
        rank,
        depth: depths[i]
      })
    } else if (fn.includes(longestToken) || parsed.tokens.some((t) => fn.includes(t))) {
      const fullPath = materializePath(index, i)
      const rank = scoreCandidate(fullPath, parsed, fn, kind)
      if (rank < 0) continue
      candidates.push({
        path: fullPath,
        name: names[i],
        kind,
        rank,
        depth: depths[i]
      })
    }
  }

  candidates.sort(
    (a, b) => a.rank - b.rank || a.depth - b.depth || a.name.length - b.name.length || a.name.localeCompare(b.name) || a.path.localeCompare(b.path)
  )
  const limited = !index.complete || candidates.length > MAX_INDEX_PATHS
  return {
    paths: candidates.slice(0, MAX_INDEX_PATHS),
    limited
  }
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

  const deadline = performance.now() + budgetMs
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
        if (!tier1Resolved) {
          tier1Resolved = true
          // Snapshot pure Tier 1 so whole-system searches can return immediately while Tier 2/3 continue in background
          if (!cancelled && isSystemScope && (head2 < tier2.length || head3 < tier3.length)) {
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
              // Strict tier inheritance: descendants of Tier 2 / Tier 3 stay in their tier (never leak back into Tier 1!)
              let nextTier: 1 | 2 | 3 = currentTier
              if (tier3Abs?.has(full)) {
                nextTier = 3
              } else if (
                nextTier < 2 &&
                ((isSystemScope && process.platform === 'darwin' && MAC_TIER2_ABS.has(full)) ||
                  DEFERRED_DIR_NAMES.has(name) ||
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

async function scanFolderScope(
  directory: string,
  parsed: ParsedQuery,
  signal: AbortSignal,
  forceRefresh: boolean
): Promise<PathResults> {
  if (await getSearchPathKind(directory) !== 'folder') throw new Error('所选目录无法读取')
  signal.throwIfAborted()
  const scopeKey = path.resolve(directory)
  const { cached, inFlight } = getOrStartScopeBuild(scopeKey, [scopeKey], false, forceRefresh)
  const index = inFlight ? await awaitWithAbort(inFlight.fullPromise, signal) : cached!
  signal.throwIfAborted()
  return queryCompactIndex(index, parsed)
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
    return queryCompactIndex(cached, parsed)
  }

  // Stage 1: return as soon as pure Tier 1 (all normal user/project dirs, unlimited depth) finishes if matches found!
  const tier1Index = cached ?? await awaitWithAbort(inFlight!.tier1Promise, signal)
  signal.throwIfAborted()
  const tier1Res = queryCompactIndex(tier1Index, parsed)
  if (tier1Res.paths.length > 0) {
    return tier1Res
  }

  // Stage 2: no Tier 1 hit (e.g. searching hidden dotfiles, node_modules, .app bundles, /opt, Library) -> await full Tier 2+3!
  const fullIndex = await awaitWithAbort(inFlight!.fullPromise, signal)
  signal.throwIfAborted()
  return queryCompactIndex(fullIndex, parsed)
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
  if ((await getSearchPathKind(directory)) !== 'folder') {
    throw new Error('所选目录无法读取')
  }
  signal.throwIfAborted()
  const terms = parsed.tokens
  if (terms.length === 0) {
    throw new Error('搜内容模式请输入要查找的关键词')
  }
  const rootDir = path.resolve(directory)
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
          if (DEFERRED_DIR_NAMES.has(entry.name) || entry.name.startsWith('.')) continue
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
      try {
        indexResult = await searchIndex(parsed, signal)
      } catch (err) {
        if (signal.aborted) throw err
        indexResult = null
      }
      signal.throwIfAborted()

      // Fallback to high-speed whole-system parallel scan when Spotlight / Windows Search is disabled,
      // unavailable, or returns 0 hits (e.g. unindexed volumes, /Applications/data, hidden dotfiles).
      if (!indexResult || (indexResult.paths.length === 0 && !indexResult.limited)) {
        if (!indexResult || indexResult.paths.length === 0) {
          systemIndexEmptyAt = Date.now()
        }
        found = await scanSystemFallback(parsed, signal, forceRefresh)
      } else {
        found = indexResult
      }
    }
  }

  signal.throwIfAborted()
  const unique = new Map<string, SearchCandidate & { name: string; rank: number; depth: number }>()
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
        depth
      })
    }
  }

  const ranked = [...unique.values()].sort(
    (a, b) => a.rank - b.rank || a.depth - b.depth || a.name.length - b.name.length || a.name.localeCompare(b.name) || a.path.localeCompare(b.path)
  )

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
