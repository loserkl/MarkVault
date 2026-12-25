import crypto from 'node:crypto'
import fs from 'node:fs'

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(ms: number): void {
  try {
    Atomics.wait(WAIT_BUFFER, 0, 0, ms)
  } catch {
    // Atomics.wait may be unavailable in restricted contexts; proceed without blocking sleep.
  }
}

/**
 * Retries synchronous `fs.renameSync` briefly on transient Windows file-sharing locks
 * (Defender, Search Indexer, SQLite handle release) without altering POSIX behavior.
 */
export function renameSyncWithRetry(
  src: string,
  dest: string,
  options?: { maxAttempts?: number; baseDelayMs?: number }
): void {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? (process.platform === 'win32' ? 6 : 2))
  const baseDelayMs = Math.max(1, options?.baseDelayMs ?? 25)
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      fs.renameSync(src, dest)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (!code || !RETRYABLE_FS_CODES.has(code) || attempt + 1 >= maxAttempts) {
        throw err
      }
      sleepSync(Math.min(240, baseDelayMs * Math.pow(2, attempt)))
    }
  }
}

/**
 * Atomically replaces an existing directory by moving the previous copy aside first,
 * rolling it back automatically if the swap fails (prevents wiping the live bundle on Windows).
 */
export function replaceDirectorySyncWithRollback(stageDir: string, finalDir: string): void {
  if (!fs.existsSync(finalDir)) {
    renameSyncWithRetry(stageDir, finalDir)
    return
  }
  const backupDir = `${finalDir}.bak-${crypto.randomUUID().slice(0, 8)}`
  renameSyncWithRetry(finalDir, backupDir)
  try {
    renameSyncWithRetry(stageDir, finalDir)
  } catch (err) {
    try {
      if (fs.existsSync(backupDir) && !fs.existsSync(finalDir)) {
        renameSyncWithRetry(backupDir, finalDir)
      }
    } catch {
      // Preserve backupDir on disk for recovery.
    }
    throw err
  }
  try {
    fs.rmSync(backupDir, { recursive: true, force: true })
  } catch {
    // Best-effort cleanup; next healthy boot prunes stale backup dirs.
  }
}
