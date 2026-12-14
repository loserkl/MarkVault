/**
 * Reliable cross-platform clipboard text read/write helper for the renderer.
 *
 * On Windows, Chromium's `navigator.clipboard.writeText()` can fail intermittently when:
 * 1) DOM focus shifts briefly (e.g. clicking toolbar controls, closing popovers, standalone windows);
 * 2) Win32 `OpenClipboard()` is transiently locked by another app or MarkVault's background poller;
 * 3) Called synchronously inside a `paste` event handler while Chromium still holds the clipboard.
 *
 * Preferring main-process IPC (`window.api.writeClipboardText`) coordinates with
 * `ClipboardHistoryService`'s write lock, retries transient Win32 locks with backoff, and verifies
 * the written text actually landed in the system clipboard.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof text !== 'string') return false

  // 1. Primary path: Electron main-process clipboard (focus-independent, write-locked, Win32-retried & verified)
  if (typeof window !== 'undefined' && typeof window.api?.writeClipboardText === 'function') {
    try {
      const ok = await window.api.writeClipboardText(text)
      if (ok) return true
    } catch {
      // fall through to renderer Clipboard API
    }
  }

  // 2. Fallback path: Web Clipboard API (with brief retry for transient lock/focus hiccups)
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)))
        }
      }
    }
  }

  // 3. Last-resort fallback: hidden textarea + execCommand('copy')
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      const el = document.createElement('textarea')
      el.value = text
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.top = '-9999px'
      el.style.left = '-9999px'
      el.style.opacity = '0'
      document.body.appendChild(el)
      const prevActive = document.activeElement as HTMLElement | null
      el.focus({ preventScroll: true })
      el.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(el)
      prevActive?.focus?.({ preventScroll: true })
      if (ok) return true
    } catch {
      // ignore
    }
  }

  return false
}

export async function readTextFromClipboard(): Promise<string> {
  if (typeof window !== 'undefined' && typeof window.api?.readClipboardText === 'function') {
    try {
      return await window.api.readClipboardText()
    } catch {
      // fall through to navigator.clipboard.readText
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function') {
    return navigator.clipboard.readText()
  }
  throw new Error('剪贴板不可用')
}
