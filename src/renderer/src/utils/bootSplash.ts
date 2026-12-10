import { useEffect } from 'react'

declare global {
  interface Window {
    __mvSplashShownAt?: number
    __mvDismissBootSplash?: () => void
  }
}

let dismissed = false

/**
 * Smoothly cross-fades out the Frame-0 HTML boot splash once React has rendered its first real frame.
 * Enforces a tiny minimum poise (180ms) only if the splash was actually visible, preventing a harsh 16ms blink.
 */
export function dismissBootSplash(minVisibleMs = 180): void {
  if (dismissed) return
  dismissed = true
  const el = document.getElementById('mv-boot-splash')
  if (!el || el.style.display === 'none') {
    el?.remove()
    return
  }
  const shownAt = typeof window.__mvSplashShownAt === 'number' ? window.__mvSplashShownAt : 0
  const elapsed = Math.max(0, performance.now() - shownAt)
  const waitMs = Math.max(0, minVisibleMs - elapsed)

  const finish = () => {
    if (typeof window.__mvDismissBootSplash === 'function') {
      window.__mvDismissBootSplash()
      return
    }
    el.classList.add('is-leaving')
    window.setTimeout(() => el.remove(), 260)
  }

  if (waitMs > 16) {
    window.setTimeout(finish, waitMs)
  } else {
    finish()
  }
}

export function BootSplashReady({ ready = true }: { ready?: boolean }) {
  useEffect(() => {
    if (!ready || dismissed || !document.getElementById('mv-boot-splash')) return
    let paintFrame = 0
    const frame = requestAnimationFrame(() => {
      paintFrame = requestAnimationFrame(() => dismissBootSplash())
    })
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(paintFrame)
    }
  }, [ready])
  return null
}
