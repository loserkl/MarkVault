import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { copyFilePathsToClipboard, readFilePathsFromClipboard } from '../core/fileClipboard'
import { clipboardFormat, concealedClipboardFormat } from '../../shared/clipboardEnhanced'

const execute = promisify(execFile)

export interface ClipboardHooks {
  source: (signal: AbortSignal) => Promise<string>
  readFiles: (signal: AbortSignal) => Promise<string[]>
  writeFiles: (paths: readonly string[]) => Promise<void>
}

// No long-running system observers. Resolve only the foreground process name,
// never window titles, and only after a new clipboard fingerprint is observed.
export const nativeClipboardHooks: ClipboardHooks = {
  readFiles: readFilePathsFromClipboard,
  writeFiles: copyFilePathsToClipboard,
  async source(signal) {
    const isWin = process.platform === 'win32'
    const options = { signal, windowsHide: true, timeout: isWin ? 5000 : 2000, maxBuffer: 4096 }
    try {
      if (process.platform === 'darwin') {
        const { stdout } = await execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
          'ObjC.import("AppKit"); ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.localizedName)'], options)
        return stdout.trim()
      }
      if (isWin) {
        const script = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -Name Active -Namespace MV -MemberDefinition '
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr w, out uint p);'
[uint32]$front=0
[void][MV.Active]::GetWindowThreadProcessId([MV.Active]::GetForegroundWindow(),[ref]$front)
(Get-Process -Id $front).ProcessName`
        const powershell = path.win32.join(
          process.env.SystemRoot || 'C:\\Windows',
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe'
        )
        const { stdout } = await execute(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64')], options)
        return stdout.trim()
      }
    } catch { /* privacy checks fail closed if an exclusion list is active */ }
    return ''
  }
}

export async function isConcealedClipboard(types: string[], entries: Electron.ClipboardItem[]) {
  if (types.some(concealedClipboardFormat)) return true
  for (const raw of types) {
    if (clipboardFormat(raw) !== 'canincludeinclipboardhistory') continue
    // DWORD is usually little-endian 0 or 1. Treat unreadable flags as private.
    try {
      const item = entries.find(entry => entry.types.includes(raw))
      const flag = await item?.getType(raw)
      if (!(flag instanceof Blob) || flag.size > 16 || !flag.size) return true
      const bytes = new Uint8Array(await flag.arrayBuffer())
      if (bytes[0] !== 1 && bytes[0] !== 49) return true
    } catch { return true }
  }
  return false
}
