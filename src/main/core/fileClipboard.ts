import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const stagingRoot = path.join(os.tmpdir(), 'markvault-file-clipboard')
const stagingMaxAgeMs = 24 * 60 * 60 * 1000
let pendingWrite = Promise.resolve()

const macCopyScript = `
ObjC.import('AppKit')
function run(args) {
  const board = $.NSPasteboard.generalPasteboard
  if (board.isNil()) throw new Error('System pasteboard is unavailable')
  const files = $.NSMutableArray.alloc.init
  for (const p of args) files.addObject($.NSURL.fileURLWithPath(p))
  board.clearContents
  if (!board.writeObjects(files)) throw new Error('Could not write file to pasteboard')
}
`

const windowsCopyScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$files = New-Object System.Collections.Specialized.StringCollection
foreach ($file in ($env:MARKVAULT_CLIPBOARD_FILES | ConvertFrom-Json)) {
  [void]$files.Add([string]$file)
}
[System.Windows.Forms.Clipboard]::SetFileDropList($files)
`

const macReadScript = `
ObjC.import('AppKit')
function run() {
  const board = $.NSPasteboard.generalPasteboard
  const items = board.pasteboardItems
  const paths = []
  for (let i = 0; i < Math.min(items.count, 50); i++) {
    const item = items.objectAtIndex(i)
    const value = item.stringForType('public.file-url')
    if (value.isNil()) continue
    const url = $.NSURL.URLWithString(value)
    if (!url.isNil() && url.isFileURL) paths.push(ObjC.unwrap(url.path))
  }
  if (!paths.length) {
    const legacy = board.propertyListForType('NSFilenamesPboardType')
    if (!legacy.isNil()) return JSON.stringify(ObjC.deepUnwrap(legacy).slice(0, 50))
    const url = $.NSURL.URLFromPasteboard(board)
    if (!url.isNil() && url.isFileURL) paths.push(ObjC.unwrap(url.path))
  }
  return JSON.stringify(paths)
}
`

const windowsReadScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$files = @([System.Windows.Forms.Clipboard]::GetFileDropList() | Select-Object -First 50)
ConvertTo-Json -Compress -InputObject $files
`

function isLocalPath(value: unknown): value is string {
  return typeof value === 'string' && path.isAbsolute(value) &&
    !value.includes('\0') && !/^[\\/]{2}/.test(value)
}

/** Only request file references after detecting a changed file clipboard. */
export async function readFilePathsFromClipboard(signal?: AbortSignal): Promise<string[]> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return []
  try {
    const options = { timeout: 2000, windowsHide: true, maxBuffer: 256 * 1024, signal }
    const { stdout } = process.platform === 'darwin'
      ? await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macReadScript], options)
      : await run('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
        Buffer.from(windowsReadScript, 'utf16le').toString('base64')
      ], options)
    const values: unknown = JSON.parse(stdout.trim())
    return Array.isArray(values) ? [...new Set(values.filter(isLocalPath))].slice(0, 50) : []
  } catch {
    return []
  }
}

async function writeFileReferences(paths: readonly string[]): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    throw new Error('当前系统不支持复制文件')
  }
  if (!paths.length || paths.some((p) => !isLocalPath(p) || !fs.existsSync(p))) {
    throw new Error('本地文件不存在或路径无效')
  }
  try {
    if (process.platform === 'darwin') {
      await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macCopyScript, ...paths], { timeout: 5000 })
    } else {
      await run('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
        Buffer.from(windowsCopyScript, 'utf16le').toString('base64')
      ], {
        env: { ...process.env, MARKVAULT_CLIPBOARD_FILES: JSON.stringify(paths) },
        timeout: 5000,
        windowsHide: true
      })
    }
  } catch (cause) {
    throw new Error('无法写入系统剪贴板', { cause })
  }
}

export function copyFilePathsToClipboard(filePaths: readonly string[]): Promise<void> {
  const paths = [...new Set(filePaths)]
  const write = pendingWrite.then(() => writeFileReferences(paths))
  pendingWrite = write.catch(() => undefined)
  return write
}

async function removeExpiredCopies(): Promise<void> {
  const cutoff = Date.now() - stagingMaxAgeMs
  const entries = await fs.promises.readdir(stagingRoot, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('copy-')) continue
    const directory = path.join(stagingRoot, entry.name)
    const stat = await fs.promises.lstat(directory).catch(() => null)
    if (stat && stat.mtimeMs < cutoff) {
      await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

export interface StagedClipboardFile {
  fileName: string
  writeFile: (filePath: string) => void
}

function trimToUtf8Bytes(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input
  let out = ''
  let bytes = 0
  for (const ch of input) {
    const chBytes = Buffer.byteLength(ch, 'utf8')
    if (bytes + chBytes > maxBytes) break
    out += ch
    bytes += chBytes
  }
  return out.replace(/[. ]+$/, '') || 'note'
}

/**
 * Build collision-free, cross-platform safe `.md` filenames (case-insensitive deduplication
 * for APFS/NTFS, strips duplicate `.md` suffix, clamps UTF-8 bytes under the 255-byte limit).
 */
export function buildUniqueMarkdownFileNames(
  titles: readonly string[],
  sanitize: (raw: string, fallback?: string) => string
): string[] {
  const used = new Set<string>()
  const names: string[] = []
  for (const rawTitle of titles) {
    const trimmed = (rawTitle ?? '').trim()
    const withoutExt = trimmed.replace(/\.md$/i, '').trim()
    const safeTitle = sanitize(withoutExt || trimmed, '无标题笔记')
    const baseName = trimToUtf8Bytes(safeTitle, 230)
    let candidate = `${baseName}.md`
    let suffix = 2
    while (used.has(candidate.toLowerCase())) {
      candidate = `${baseName}-${suffix++}.md`
    }
    used.add(candidate.toLowerCase())
    names.push(candidate)
  }
  return names
}

export async function copyFilesToClipboard(entries: readonly StagedClipboardFile[]): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    throw new Error('当前系统不支持复制文件')
  }
  if (entries.length === 0) {
    throw new Error('没有可复制的文件')
  }

  fs.mkdirSync(stagingRoot, { recursive: true, mode: 0o700 })
  const directory = fs.mkdtempSync(path.join(stagingRoot, 'copy-'))
  const filePaths: string[] = []
  try {
    for (const entry of entries) {
      const safeName = path.basename(entry.fileName)
      if (!safeName || safeName !== entry.fileName || safeName === '.' || safeName === '..') {
        throw new Error('文件名无效')
      }
      const filePath = path.join(directory, safeName)
      entry.writeFile(filePath)
      filePaths.push(filePath)
    }
    await copyFilePathsToClipboard(filePaths)
  } catch (error) {
    await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  // The pasteboard holds file references, so keep the current copy even after MarkVault closes.
  void removeExpiredCopies().catch(() => undefined)
}

export async function copyFileToClipboard(fileName: string, writeFile: (filePath: string) => void): Promise<void> {
  await copyFilesToClipboard([{ fileName, writeFile }])
}
