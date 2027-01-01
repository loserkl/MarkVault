import path from 'node:path'

/**
 * Resolve Windows PowerShell using `%SystemRoot%` so spawned helpers never fail
 * with ENOENT when a user's PATH omits System32\WindowsPowerShell\v1.0.
 */
export function resolveWindowsPowerShellPath(): string {
  return path.win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
}
