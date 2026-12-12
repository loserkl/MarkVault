import { spawn } from 'node:child_process'
import { opendir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { FOLDER_SEARCH_QUERY_LIMIT, type FolderSearchMatch, type FolderSearchResult } from '../../shared/workbenchTypes'

const MAX_RESULTS = 60
const MAX_INDEX_PATHS = 240
const MAX_INDEX_OUTPUT = 512 * 1024
const MAX_SCAN_DIRECTORIES = 256
const MAX_SCAN_ENTRIES = 5_000
const SCAN_BUDGET_MS = 1_500

interface PathResults {
  paths: string[]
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

export function buildWindowsFolderQuery(query: string): string {
  const field = /[/\\]/.test(query) ? 'System.ItemPathDisplay' : 'System.FileName'
  const literal = query.replaceAll('/', '\\').replace(/[%_\[]/g, (char) => `[${char}]`).replaceAll("'", "''")
  return `SELECT TOP ${MAX_INDEX_PATHS + 1} System.ItemPathDisplay FROM SYSTEMINDEX ` +
    `WHERE System.ItemType = 'Directory' AND ${field} LIKE '%${literal}%' ORDER BY System.ItemNameDisplay`
}

function isAbsoluteFolderPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32_767 && !value.includes('\0') && path.isAbsolute(value)
}

export async function requireFolderPath(value: string): Promise<string> {
  if (!isAbsoluteFolderPath(value) || !(await stat(value).catch(() => null))?.isDirectory()) {
    throw new Error('文件夹已移动或无法访问')
  }
  return value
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
    const paths: string[] = []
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
        if (end > 0) paths.push(pending.slice(0, end))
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
    args.push(`kMDItemContentType == "public.folder" && kMDItemFSName == "*${pattern}*"c`)
    return readIndexPaths('/usr/bin/mdfind', args, signal, 'Spotlight 查询失败，可以选择目录搜索')
  }
  if (process.platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const script = Buffer.from(WINDOWS_SEARCH_SCRIPT, 'utf16le').toString('base64')
    return readIndexPaths(
      powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script], signal,
      'Windows Search 暂不可用，可以选择目录搜索', buildWindowsFolderQuery(query)
    )
  }
  throw new Error('当前系统可以通过选择目录搜索文件夹')
}

async function scanFolderScope(
  directory: string,
  matches: (folderPath: string) => boolean,
  signal: AbortSignal
): Promise<PathResults> {
  const root = await requireFolderPath(directory)
  const queue = [root]
  const paths: string[] = []
  const deadline = performance.now() + SCAN_BUDGET_MS
  let entriesSeen = 0
  let limited = false

  // 逐目录读取。队列、访问条目、执行时间均有限，且不跟随符号链接。
  for (const current of queue) {
    signal.throwIfAborted()
    if (performance.now() >= deadline) return { paths, limited: true }
    const dir = await opendir(current).catch(() => null)
    if (!dir) {
      if (current === root) throw new Error('所选目录无法读取')
      continue
    }
    for await (const entry of dir) {
      signal.throwIfAborted()
      if (++entriesSeen > MAX_SCAN_ENTRIES || performance.now() >= deadline) return { paths, limited: true }
      if (!entry.isDirectory()) continue
      const folderPath = path.join(current, entry.name)
      if (matches(folderPath)) {
        if (paths.length >= MAX_INDEX_PATHS) return { paths, limited: true }
        paths.push(folderPath)
      }
      if (queue.length < MAX_SCAN_DIRECTORIES) queue.push(folderPath)
      else limited = true
    }
  }
  return { paths, limited }
}

export async function searchFolders(input: string, directory: string | null, signal: AbortSignal): Promise<FolderSearchResult> {
  signal.throwIfAborted()
  if (typeof input !== 'string' || input.length > FOLDER_SEARCH_QUERY_LIMIT || /[\u0000-\u001f]/.test(input)) {
    throw new Error('请输入有效的文件夹名称或路径')
  }
  let query = input.trim()
  if (!query) return { folders: [], limited: false }
  if (query === '~' || /^~[/\\]/.test(query)) query = path.join(homedir(), query.slice(2))

  const foldedQuery = foldPath(query).replace(/\/$/, '')
  const matchPath = foldedQuery.includes('/') || path.isAbsolute(query)
  const matches = (value: string) => (matchPath ? foldPath(value) : foldPath(path.basename(value))).includes(foldedQuery)
  if (directory === null && isAbsoluteFolderPath(query) && (await stat(query).catch(() => null))?.isDirectory()) {
    signal.throwIfAborted()
    return { folders: [{ path: query, name: path.basename(query) || query }], limited: false }
  }

  const found = directory === null ? await searchIndex(query, signal) : await scanFolderScope(directory, matches, signal)
  signal.throwIfAborted()
  const unique = new Map<string, FolderSearchMatch & { rank: number }>()
  for (const folderPath of found.paths) {
    if (!isAbsoluteFolderPath(folderPath) || !matches(folderPath)) continue
    const name = path.basename(folderPath) || folderPath
    const folded = foldPath(matchPath ? folderPath : name)
    const key = process.platform === 'win32' ? foldPath(folderPath) : folderPath
    if (!unique.has(key)) {
      unique.set(key, { name, path: folderPath, rank: folded === foldedQuery ? 0 : folded.startsWith(foldedQuery) ? 1 : 2 })
    }
  }
  const folders = [...unique.values()]
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
    .slice(0, MAX_RESULTS)
    .map(({ name, path }) => ({ name, path }))
  return { folders, limited: found.limited || unique.size > MAX_RESULTS }
}
