import { useEffect, useRef } from 'react'

/**
 * Visibility-aware interval hook: completely stops the interval timer when `document.hidden === true`
 * (minimized / tray / hidden window) so Chromium never wakes V8 unnecessarily, then immediately
 * resumes (and optionally ticks once) when the window becomes visible again.
 */
export function useVisibilityInterval(
  callback: () => void,
  delayMs: number | null,
  options?: { immediateOnVisible?: boolean }
): void {
  const cbRef = useRef(callback)
  cbRef.current = callback
  const immediate = options?.immediateOnVisible ?? true

  useEffect(() => {
    if (delayMs === null || delayMs <= 0) return
    let timer: number | null = null

    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }

    const sync = (isResume: boolean) => {
      stop()
      if (document.hidden) return
      if (isResume && immediate) {
        cbRef.current()
      }
      timer = window.setInterval(() => cbRef.current(), delayMs)
    }

    const onVisibility = () => sync(true)
    sync(false)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [delayMs, immediate])
}
