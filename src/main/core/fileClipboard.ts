import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { fileClipboardFormat } from '../../shared/clipboardEnhanced'
import { resolveWindowsPowerShellPath } from './winPowerShell'

const run = promisify(execFile)
const stagingRoot = path.join(os.tmpdir(), 'markvault-file-clipboard')
const stagingMaxAgeMs = 24 * 60 * 60 * 1000
const macReadyMarker = 'READY'
const macWriteMaxAttempts = 2
const macWriteTimeoutMs = 5000
let pendingWrite = Promise.resolve()

const macCopyScript = `
ObjC.import('AppKit')
ObjC.import('Foundation')
function run(args) {
  const board = $.NSPasteboard.generalPasteboard
  if (board.isNil()) throw new Error('System pasteboard is unavailable')
  const files = $.NSMutableArray.alloc.init
  for (const p of args) files.addObject($.NSURL.fileURLWithPath(p))
  board.clearContents
  if (!board.writeObjects(files)) throw new Error('Could not write file to pasteboard')
  const out = $.NSFileHandle.fileHandleWithStandardOutput
  out.writeData($('${macReadyMarker}\\n').dataUsingEncoding($.NSUTF8StringEncoding))
  // Keep this process alive until the parent verifies pboard committed public.file-url;
  // exiting immediately lets pboard's async SecTaskLoadEntitlements/sandbox check hit ESRCH
  // and silently reject the newly written file reference after clearing the pasteboard.
  $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
}
`

const windowsCopyScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$files = New-Object System.Collections.Specialized.StringCollection
foreach ($file in ($env:MARKVAULT_CLIPBOARD_FILES | ConvertFrom-Json)) {
  [void]$files.Add([string]$file)
}
$lastErr = $null
for ($attempt = 0; $attempt -lt 6; $attempt++) {
  try {
    [System.Windows.Forms.Clipboard]::SetFileDropList($files)
    $lastErr = $null
    break
  } catch {
    $lastErr = $_
    Start-Sleep -Milliseconds 60
  }
}
if ($null -ne $lastErr) { throw $lastErr }
`

const macReadScript = `
ObjC.import('AppKit')
function resolveUrlPath(url) {
  if (!url || url.isNil() || !url.isFileURL) return null
  const filePathUrl = url.filePathURL
  const target = filePathUrl && !filePathUrl.isNil() ? filePathUrl : url
  const p = target.path
  return p && !p.isNil() ? ObjC.unwrap(p) : null
}
function run() {
  const board = $.NSPasteboard.generalPasteboard
  const items = board.pasteboardItems
  const paths = []
  for (let i = 0; i < Math.min(items.count, 50); i++) {
    const item = items.objectAtIndex(i)
    const value = item.stringForType('public.file-url')
    if (value.isNil()) continue
    const resolved = resolveUrlPath($.NSURL.URLWithString(value))
    if (resolved) paths.push(resolved)
  }
  if (!paths.length) {
    const legacy = board.propertyListForType('NSFilenamesPboardType')
    if (!legacy.isNil()) return JSON.stringify(ObjC.deepUnwrap(legacy).slice(0, 50))
    const resolved = resolveUrlPath($.NSURL.URLFromPasteboard(board))
    if (resolved) paths.push(resolved)
  }
  return JSON.stringify(paths)
}
`

const windowsReadScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$files = @()
for ($attempt = 0; $attempt -lt 3; $attempt++) {
  try {
    $files = @([System.Windows.Forms.Clipboard]::GetFileDropList() | Select-Object -First 50)
    break
  } catch {
    Start-Sleep -Milliseconds 50
  }
}
ConvertTo-Json -Compress -InputObject $files
`

const IMPORTABLE_CLIPBOARD_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.json',
  '.sql',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.csv',
  '.tsv',
  '.pdf',
  '.html',
  '.htm',
  '.rtf',
  '.zip'
])

export function isLocalClipboardPath(value: unknown): value is string {
  return typeof value === 'string' && path.isAbsolute(value) &&
    !value.includes('\0') && !/^[\\/]{2}/.test(value)
}

export function isImportableClipboardPath(filePath: string): boolean {
  if (!isLocalClipboardPath(filePath)) return false
  if (/\.(?:mvext|mvplugin)\.json$/i.test(filePath)) return false
  try {
    const stat = fs.statSync(filePath)
    if (stat.isDirectory()) return true
    if (!stat.isFile()) return false
    return IMPORTABLE_CLIPBOARD_EXTS.has(path.extname(filePath).toLowerCase())
  } catch {
    return false
  }
}

export async function hasClipboardFileCandidate(clipboardApi: {
  availableFormats?: () => string[]
  read?: () => Promise<Array<{ types: string[] }>>
  has?: (format: string) => boolean | Promise<boolean>
  readText?: () => string | Promise<string>
}): Promise<boolean> {
  try {
    const legacyFormats =
      typeof clipboardApi.availableFormats === 'function' ? clipboardApi.availableFormats() : []
    if (Array.isArray(legacyFormats) && legacyFormats.some(fileClipboardFormat)) {
      return true
    }

    let itemTypes: string[] = []
    if (typeof clipboardApi.read === 'function') {
      try {
        const items = await clipboardApi.read()
        if (Array.isArray(items)) {
          itemTypes = items.flatMap((it) => (Array.isArray(it?.types) ? it.types : []))
          if (itemTypes.some(fileClipboardFormat)) return true
        }
      } catch {
        // fallback to has() checks below
      }
    }

    const hasOsFormat = async (rawFormat: string): Promise<boolean> => {
      if (typeof clipboardApi.has !== 'function') return false
      try {
        if (await clipboardApi.has(`electron application/osclipboard;format="${rawFormat}"`)) {
          return true
        }
      } catch {
        // ignore format probe errors
      }
      try {
        return Boolean(await clipboardApi.has(rawFormat))
      } catch {
        return false
      }
    }

    if (process.platform === 'darwin') {
      return (await hasOsFormat('public.file-url')) || (await hasOsFormat('NSFilenamesPboardType'))
    }
    if (process.platform === 'win32') {
      if (
        (await hasOsFormat('FileNameW')) ||
        (await hasOsFormat('FileName')) ||
        (await hasOsFormat('Shell IDList Array')) ||
        (await hasOsFormat('CF_HDROP'))
      ) {
        return true
      }
      // Some legacy Win32 tools place CF_HDROP without exposing standard types in clipboard.read()
      if (legacyFormats.length === 0 && itemTypes.length === 0) {
        const text =
          typeof clipboardApi.readText === 'function' ? await clipboardApi.readText() : ''
        if (!text) return true
      }
    }
    return false
  } catch {
    return false
  }
}

/** Only request file references after detecting a changed file clipboard. */
export async function readFilePathsFromClipboard(
  signal?: AbortSignal,
  timeoutOverrideMs?: number
): Promise<string[]> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return []
  try {
    const isWin = process.platform === 'win32'
    const timeout = timeoutOverrideMs ?? (isWin ? 5000 : 2000)
    const options = { timeout, windowsHide: true, maxBuffer: 256 * 1024, signal }
    const powershell = resolveWindowsPowerShellPath()
    const { stdout } = process.platform === 'darwin'
      ? await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macReadScript], options)
      : await run(powershell, [
        '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
        Buffer.from(windowsReadScript, 'utf16le').toString('base64')
      ], options)
    const values: unknown = JSON.parse(stdout.trim())
    return Array.isArray(values) ? [...new Set(values.filter(isLocalClipboardPath))].slice(0, 50) : []
  } catch {
    return []
  }
}

function normalizeClipboardPath(filePath: string): string {
  let resolved = path.resolve(filePath)
  try {
    resolved = fs.realpathSync(resolved)
  } catch {
    // Keep lexical resolution when path cannot be realpath'd
  }
  return process.platform === 'darwin' ? resolved.normalize('NFC') : resolved
}

function matchesExpectedFilePaths(actual: readonly string[], expected: readonly string[]): boolean {
  const target = expected.slice(0, 50)
  if (actual.length !== target.length) return false
  return target.every((p, i) => normalizeClipboardPath(actual[i]) === normalizeClipboardPath(p))
}

async function writeMacFileReferencesOnce(paths: readonly string[]): Promise<boolean> {
  const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macCopyScript, ...paths], {
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let stdout = ''
  let stderr = ''
  let settled = false
  let readyTimer: NodeJS.Timeout | null = null
  let exitTimer: NodeJS.Timeout | null = null

  let closedDone = false
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>((resolve) => {
    const finish = (result: { code: number | null; signal: NodeJS.Signals | null; error?: Error }) => {
      if (closedDone) return
      closedDone = true
      if (exitTimer) {
        clearTimeout(exitTimer)
        exitTimer = null
      }
      resolve(result)
    }
    child.once('error', (error) => finish({ code: null, signal: null, error }))
    child.once('close', (code, signal) => finish({ code, signal }))
  })

  child.stdin?.on('error', () => undefined)
  child.stderr?.on('data', (chunk: Buffer | string) => {
    if (stderr.length < 4096) stderr += String(chunk)
  })

  const releaseWriter = async () => {
    if (readyTimer) {
      clearTimeout(readyTimer)
      readyTimer = null
    }
    try {
      child.stdin?.end()
    } catch {
      // ignore closed pipe
    }
    if (closedDone) return closed
    if (!exitTimer) {
      exitTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore already exited child
        }
      }, 1000)
      exitTimer.unref?.()
    }
    return closed
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const done = (err?: Error) => {
        if (settled) return
        settled = true
        if (readyTimer) {
          clearTimeout(readyTimer)
          readyTimer = null
        }
        if (err) reject(err)
        else resolve()
      }
      readyTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
        done(new Error('osascript timed out waiting for pasteboard commit'))
      }, macWriteTimeoutMs)
      readyTimer.unref?.()

      child.stdout?.on('data', (chunk: Buffer | string) => {
        stdout += String(chunk)
        if (stdout.split(/\r?\n/).includes(macReadyMarker)) {
          done()
        }
      })
      void closed.then((result) => {
        if (result.error) {
          done(result.error)
        } else {
          done(new Error(stderr.trim() || `osascript exited early with code ${result.code}`))
        }
      })
    })

    // Cross-process readback forces pboard to validate the writer PID while it is still alive
    // and materialize public.file-url before we allow the writer to exit.
    const committed = await readFilePathsFromClipboard(undefined, 4500)
    const verified = matchesExpectedFilePaths(committed, paths)
    const exitResult = await releaseWriter()
    if (exitResult.error) throw exitResult.error
    if (exitResult.code !== 0) {
      throw new Error(stderr.trim() || `osascript exited with code ${exitResult.code}`)
    }
    return verified
  } catch (err) {
    await releaseWriter()
    throw err
  }
}

async function writeFileReferences(paths: readonly string[]): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    throw new Error('当前系统不支持复制文件')
  }
  if (!paths.length || paths.some((p) => !isLocalClipboardPath(p) || !fs.existsSync(p))) {
    throw new Error('本地文件不存在或路径无效')
  }
  try {
    if (process.platform === 'darwin') {
      for (let attempt = 0; attempt < macWriteMaxAttempts; attempt++) {
        if (await writeMacFileReferencesOnce(paths)) return
        if (attempt + 1 < macWriteMaxAttempts) {
          await new Promise((r) => setTimeout(r, 80))
        }
      }
      throw new Error('Pasteboard did not commit file references')
    } else {
      await run(resolveWindowsPowerShellPath(), [
        '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
        Buffer.from(windowsCopyScript, 'utf16le').toString('base64')
      ], {
        env: { ...process.env, MARKVAULT_CLIPBOARD_FILES: JSON.stringify(paths) },
        timeout: 8000,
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

async function removeExpiredCopies(skipDirName?: string): Promise<void> {
  const cutoff = Date.now() - stagingMaxAgeMs
  const entries = await fs.promises.readdir(stagingRoot, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('copy-')) continue
    if (skipDirName && entry.name === skipDirName) continue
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

export interface CopyFilesOptions {
  runWrite?: <T>(fn: () => Promise<T>) => Promise<T>
}

export async function copyFilesToClipboard(
  entries: readonly StagedClipboardFile[],
  options?: CopyFilesOptions
): Promise<void> {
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
    const write = () => copyFilePathsToClipboard(filePaths)
    await (options?.runWrite ? options.runWrite(write) : write())
  } catch (error) {
    await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  // The pasteboard holds file references, so keep the current copy even after MarkVault closes.
  void removeExpiredCopies(path.basename(directory)).catch(() => undefined)
}

export async function copyFileToClipboard(fileName: string, writeFile: (filePath: string) => void): Promise<void> {
  await copyFilesToClipboard([{ fileName, writeFile }])
}
