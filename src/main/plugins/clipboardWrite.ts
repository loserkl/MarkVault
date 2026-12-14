import { clipboard } from 'electron'

const MAX_VERIFY_TEXT_CHARS = 250_000

export interface ClipboardWriteOptions {
  platform?: NodeJS.Platform
  maxAttempts?: number
  verify?: boolean
  baseDelayMs?: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function normalizeLineEndings(value: string): string {
  return value.includes('\r') ? value.replace(/\r\n?/g, '\n') : value
}

/**
 * Resiliently write plain text to the system clipboard across macOS/Windows/Linux.
 * On Windows (`win32`), `OpenClipboard()` is an OS-wide exclusive mutex that transiently fails
 * whenever another app (Excel, Chrome, WeChat, RDP, Windows Clipboard History) holds the lock.
 * Retries with short exponential backoff and verifies the written value landed on `win32`.
 */
export async function writeSystemClipboardText(
  text: string,
  options?: ClipboardWriteOptions
): Promise<boolean> {
  const platform = options?.platform ?? process.platform
  const isWin = platform === 'win32'
  const maxAttempts = Math.max(1, options?.maxAttempts ?? (isWin ? 5 : 3))
  const shouldVerify = options?.verify ?? isWin
  const baseDelayMs = options?.baseDelayMs ?? (isWin ? 20 : 12)
  const expectedNormalized =
    shouldVerify && text.length <= MAX_VERIFY_TEXT_CHARS ? normalizeLineEndings(text) : null

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await clipboard.writeText(text)
      if (expectedNormalized === null) {
        return true
      }
      try {
        const readBack = await clipboard.readText()
        if (normalizeLineEndings(readBack) === expectedNormalized) {
          return true
        }
      } catch {
        // Transient Win32 OpenClipboard lock during verification read-back — retry write
      }
    } catch {
      // Transient OS clipboard lock (e.g., Win32 OpenClipboard ERROR_ACCESS_DENIED)
    }
    if (attempt + 1 < maxAttempts) {
      await sleep(Math.min(180, baseDelayMs * Math.pow(2, attempt)))
    }
  }
  return false
}

/**
 * Resiliently write rich/image ClipboardItems with Win32 lock-contention retries.
 */
export async function writeSystemClipboardItems(
  createItems: () => Electron.ClipboardItem[],
  options?: Pick<ClipboardWriteOptions, 'platform' | 'maxAttempts' | 'baseDelayMs'>
): Promise<boolean> {
  const platform = options?.platform ?? process.platform
  const isWin = platform === 'win32'
  const maxAttempts = Math.max(1, options?.maxAttempts ?? (isWin ? 5 : 3))
  const baseDelayMs = options?.baseDelayMs ?? (isWin ? 22 : 12)

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await clipboard.write(createItems())
      return true
    } catch {
      // Transient OS clipboard lock
    }
    if (attempt + 1 < maxAttempts) {
      await sleep(Math.min(180, baseDelayMs * Math.pow(2, attempt)))
    }
  }
  return false
}

/**
 * Resiliently read plain text from the system clipboard with Win32 lock-contention retries.
 */
export async function readSystemClipboardTextWithRetry(
  options?: Pick<ClipboardWriteOptions, 'platform' | 'maxAttempts' | 'baseDelayMs'>
): Promise<string> {
  const platform = options?.platform ?? process.platform
  const isWin = platform === 'win32'
  const maxAttempts = Math.max(1, options?.maxAttempts ?? (isWin ? 4 : 2))
  const baseDelayMs = options?.baseDelayMs ?? (isWin ? 20 : 10)
  let lastErr: unknown = null

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await clipboard.readText()
    } catch (err) {
      lastErr = err
      if (attempt + 1 < maxAttempts) {
        await sleep(Math.min(140, baseDelayMs * Math.pow(2, attempt)))
      }
    }
  }
  throw lastErr ?? new Error('读取系统剪贴板失败')
}
