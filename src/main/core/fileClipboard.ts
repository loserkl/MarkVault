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
  const files = $.NSArray.arrayWithObject($.NSURL.fileURLWithPath(args[0]))
  board.clearContents
  if (!board.writeObjects(files)) throw new Error('Could not write file to pasteboard')
}
`

const windowsCopyScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$files = New-Object System.Collections.Specialized.StringCollection
[void]$files.Add($env:MARKVAULT_CLIPBOARD_FILE)
[System.Windows.Forms.Clipboard]::SetFileDropList($files)
`

async function writeFileReference(filePath: string): Promise<void> {
  try {
    if (process.platform === 'darwin') {
      await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macCopyScript, filePath], { timeout: 5000 })
    } else {
      await run('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
        Buffer.from(windowsCopyScript, 'utf16le').toString('base64')
      ], {
        env: { ...process.env, MARKVAULT_CLIPBOARD_FILE: filePath },
        timeout: 5000,
        windowsHide: true
      })
    }
  } catch (cause) {
    throw new Error('无法写入系统剪贴板', { cause })
  }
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

export async function copyFileToClipboard(fileName: string, writeFile: (filePath: string) => void): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    throw new Error('当前系统不支持复制文件')
  }

  fs.mkdirSync(stagingRoot, { recursive: true, mode: 0o700 })
  const directory = fs.mkdtempSync(path.join(stagingRoot, 'copy-'))
  const filePath = path.join(directory, fileName)
  try {
    writeFile(filePath)
    const write = pendingWrite.then(() => writeFileReference(filePath))
    pendingWrite = write.catch(() => undefined)
    await write
  } catch (error) {
    await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  // The pasteboard holds a file reference, so keep the current copy even after MarkVault closes.
  void removeExpiredCopies().catch(() => undefined)
}
