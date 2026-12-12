import { spawn } from 'node:child_process'
import { opendir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { PATH_SEARCH_QUERY_LIMIT, type PathSearchMatch, type PathSearchResult } from '../../shared/workbenchTypes'

const MAX_RESULTS = 60
const MAX_INDEX_PATHS = 240
const MAX_INDEX_OUTPUT = 512 * 1024
const INDEX_STAT_BATCH = 12
const SCAN_BUFFER_SIZE = 128
const SCAN_BUDGET_MS = 4_500
const MAC_PACKAGE_SUFFIX = /\.(app|bundle|framework|pkg|plugin|prefpane|workflow)$/i

type PathKind = PathSearchMatch['kind']

interface SearchCandidate {
  path: string
  kind?: PathKind
}

interface PathResults {
  paths: SearchCandidate[]
  limited: boolean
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

function readIndexPaths(
  executable: string,
  args: string[],
  signal: AbortSignal,
  unavailableMessage: string,
  input?: string
): Promise<PathResults> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const paths: SearchCandidate[] = []
    let pending = ''
    let outputLength = 0
    let limited = false

    // 按 NUL 分隔读取路径，保留空格和换行，并在达到上限时终止进程。
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (limited) return
      outputLength += chunk.length
      pending += chunk
      let end = pending.indexOf('\0')
      while (end !== -1 && paths.length < MAX_INDEX_PATHS) {
        if (end > 0) paths.push({ path: pending.slice(0, end) })
        pending = pending.slice(end + 1)
        end = pending.indexOf('\0')
      }
      if (end !== -1 || outputLength >= MAX_INDEX_OUTPUT) {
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

function searchIndex(query: string, signal: AbortSignal): Promise<PathResults> {
  if (process.platform === 'darwin') {
    const args = ['-0', '-literal']
    // 查路径时先用末段查索引，再按完整路径筛选，避免依赖未索引的 kMDItemPath。
    const leaf = path.posix.basename(query)
    const pattern = leaf.replace(/["*?\\\[\]]/g, '*')
    if (path.posix.isAbsolute(query)) args.push('-onlyin', path.posix.dirname(query))
    args.push(`kMDItemFSName == "*${pattern}*"c`)
    return readIndexPaths('/usr/bin/mdfind', args, signal, 'Spotlight 查询失败，可以选择目录搜索')
  }
  if (process.platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const script = Buffer.from(WINDOWS_SEARCH_SCRIPT, 'utf16le').toString('base64')
    return readIndexPaths(
      powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script], signal,
      'Windows Search 暂不可用，可以选择目录搜索', buildWindowsPathQuery(query)
    )
  }
  throw new Error('当前系统可以通过选择目录搜索')
}

async function scanFolderScope(
  directory: string,
  foldedQuery: string,
  matchPath: boolean,
  signal: AbortSignal
): Promise<PathResults> {
  if (await getSearchPathKind(directory) !== 'folder') throw new Error('所选目录无法读取')
  const paths: SearchCandidate[] = []
  const deadline = performance.now() + SCAN_BUDGET_MS
  const packages: string[] = []
  let level = [directory]

  // 按层遍历，随读随释放已访问路径。macOS 应用包内部排在普通目录之后。
  while (level.length > 0) {
    const nextLevel: string[] = []
    level.reverse()
    while (level.length > 0) {
      signal.throwIfAborted()
      if (performance.now() >= deadline) return { paths, limited: true }
      const current = level.pop()!
      const dir = await opendir(current, { bufferSize: SCAN_BUFFER_SIZE }).catch(() => null)
      if (!dir) {
        if (current === directory) throw new Error('所选目录无法读取')
        continue
      }

      for await (const entry of dir) {
        signal.throwIfAborted()
        if (performance.now() >= deadline) return { paths, limited: true }
        const kind = getPathKind(entry)
        if (!kind) continue

        const text = matchPath ? path.join(current, entry.name) : entry.name
        const matched = foldPath(text).includes(foldedQuery)
        if (!matched && kind !== 'folder') continue

        const entryPath = matchPath ? text : path.join(current, entry.name)
        if (matched) {
          if (paths.length >= MAX_INDEX_PATHS) return { paths, limited: true }
          paths.push({ path: entryPath, kind })
        }
        if (kind === 'folder') {
          const children = process.platform === 'darwin' && MAC_PACKAGE_SUFFIX.test(entry.name) ? packages : nextLevel
          children.push(entryPath)
        }
      }
    }
    level = nextLevel.length > 0 ? nextLevel : packages.splice(0)
  }
  return { paths, limited: false }
}

export async function searchPaths(input: string, directory: string | null, signal: AbortSignal): Promise<PathSearchResult> {
  signal.throwIfAborted()
  if (typeof input !== 'string' || input.length > PATH_SEARCH_QUERY_LIMIT || /[\u0000-\u001f]/.test(input)) {
    throw new Error('请输入有效的名称或路径')
  }
  let query = input.trim()
  if (!query) return { items: [], limited: false }
  if (query === '~' || /^~[/\\]/.test(query)) query = path.join(homedir(), query.slice(2))

  const foldedQuery = foldPath(query).replace(/\/$/, '')
  const matchPath = foldedQuery.includes('/') || path.isAbsolute(query)
  const matchText = (value: string) => foldPath(matchPath ? value : path.basename(value))
  if (directory === null && path.isAbsolute(query)) {
    const kind = await getSearchPathKind(query)
    signal.throwIfAborted()
    if (kind) return { items: [{ path: query, name: path.basename(query) || query, kind }], limited: false }
  }

  const found = directory === null
    ? await searchIndex(query, signal)
    : await scanFolderScope(directory, foldedQuery, matchPath, signal)
  signal.throwIfAborted()
  const unique = new Map<string, SearchCandidate & { name: string; rank: number }>()
  for (const candidate of found.paths) {
    if (!isAbsoluteSearchPath(candidate.path)) continue
    const folded = matchText(candidate.path)
    if (!folded.includes(foldedQuery)) continue
    const key = process.platform === 'win32' ? foldPath(candidate.path) : candidate.path
    if (!unique.has(key)) {
      unique.set(key, {
        ...candidate,
        name: path.basename(candidate.path) || candidate.path,
        rank: folded === foldedQuery ? 0 : folded.startsWith(foldedQuery) ? 1 : 2
      })
    }
  }
  const ranked = [...unique.values()]
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
  const items: PathSearchMatch[] = []
  // 扫描结果已有类型。索引结果分批确认类型，跳过已失效的路径。
  for (let index = 0; index < ranked.length && items.length <= MAX_RESULTS; index += INDEX_STAT_BATCH) {
    const batch = ranked.slice(index, index + INDEX_STAT_BATCH)
    const classified = await Promise.all(batch.map(async ({ path, name, kind }) => {
      const actualKind = kind ?? await getSearchPathKind(path)
      return actualKind ? { path, name, kind: actualKind } : null
    }))
    signal.throwIfAborted()
    for (const item of classified) {
      if (item) items.push(item)
    }
  }
  return { items: items.slice(0, MAX_RESULTS), limited: found.limited || items.length > MAX_RESULTS }
}
