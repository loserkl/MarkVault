import type { AppBackgroundConfig } from '@shared/types'

const BG_CACHE_KEY = 'mv:appBackgroundCache'
const VALID_BG_URL_RE = /^app-bg:\/\/custom\/custom-bg-[a-zA-Z0-9_%-]+\.(png|jpe?g|webp|gif|avif)$/i

const SURFACE_TOKEN_PAIRS = [
  ['--mv-bg-window', '--mv-surface-window'],
  ['--mv-bg-sidebar', '--mv-surface-sidebar'],
  ['--mv-bg-list', '--mv-surface-list'],
  ['--mv-bg-chrome', '--mv-surface-chrome'],
  ['--mv-bg-home', '--mv-surface-home'],
  ['--mv-bg-canvas', '--mv-surface-canvas'],
  ['--mv-bg-elevated', '--mv-surface-elevated']
] as const

export interface CustomBackgroundCssVars {
  homeAlphaPct: number
  windowAlphaPct: number
  paneAlphaPct: number
  chromeAlphaPct: number
  cardAlphaPct: number
  blurPx: number
  blurScale: string
}

export function isSafeCustomBackgroundUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && VALID_BG_URL_RE.test(url)
}

export function computeCustomBackgroundVars(
  bg: Pick<AppBackgroundConfig, 'opacity' | 'blur'>
): CustomBackgroundCssVars {
  const strength =
    typeof bg.opacity === 'number' && Number.isFinite(bg.opacity)
      ? Math.max(0.15, Math.min(1, bg.opacity))
      : 0.55
  const blurPx =
    typeof bg.blur === 'number' && Number.isFinite(bg.blur)
      ? Math.max(0, Math.min(20, Math.round(bg.blur)))
      : 0

  return {
    homeAlphaPct: Math.round((1 - strength * 0.82) * 100),
    windowAlphaPct: Math.round((1 - strength * 0.66) * 100),
    paneAlphaPct: Math.round((1 - strength * 0.58) * 100),
    chromeAlphaPct: Math.round((1 - strength * 0.52) * 100),
    cardAlphaPct: Math.round((1 - strength * 0.34) * 100),
    blurPx,
    blurScale: blurPx > 0 ? (1 + blurPx * 0.004).toFixed(3) : '1'
  }
}

export function readCachedAppBackground(): AppBackgroundConfig | null {
  try {
    const raw = localStorage.getItem(BG_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AppBackgroundConfig>
    if (!isSafeCustomBackgroundUrl(parsed.imageUrl)) return null
    return {
      imageUrl: parsed.imageUrl,
      opacity:
        typeof parsed.opacity === 'number' && Number.isFinite(parsed.opacity)
          ? Math.max(0.15, Math.min(1, parsed.opacity))
          : 0.55,
      blur:
        typeof parsed.blur === 'number' && Number.isFinite(parsed.blur)
          ? Math.max(0, Math.min(20, Math.round(parsed.blur)))
          : 0
    }
  } catch {
    return null
  }
}

export function writeCachedAppBackground(bg: AppBackgroundConfig | null | undefined): void {
  try {
    if (!bg || !isSafeCustomBackgroundUrl(bg.imageUrl)) {
      localStorage.removeItem(BG_CACHE_KEY)
      return
    }
    localStorage.setItem(
      BG_CACHE_KEY,
      JSON.stringify({
        imageUrl: bg.imageUrl,
        opacity: bg.opacity,
        blur: bg.blur
      })
    )
  } catch {
    // ignore storage quota / private mode failures
  }
}

export function syncCustomBackgroundSurfaceTokens(root: HTMLElement = document.documentElement): void {
  const styles = window.getComputedStyle(root)
  for (const [srcVar, dstVar] of SURFACE_TOKEN_PAIRS) {
    const val = styles.getPropertyValue(srcVar).trim()
    if (val) {
      root.style.setProperty(dstVar, val)
    }
  }
}

export function applyAppBackground(
  bg: AppBackgroundConfig | null | undefined,
  options?: { eligible?: boolean; persistCache?: boolean; root?: HTMLElement }
): void {
  const root = options?.root ?? document.documentElement
  const eligible = options?.eligible !== false
  if (options?.persistCache !== false) {
    writeCachedAppBackground(bg)
  }

  if (!eligible || !bg || !isSafeCustomBackgroundUrl(bg.imageUrl)) {
    delete root.dataset.customBg
    root.style.removeProperty('--mv-custom-bg-image')
    root.style.removeProperty('--mv-custom-bg-blur')
    root.style.removeProperty('--mv-custom-bg-scale')
    root.style.removeProperty('--mv-custom-bg-home-alpha')
    root.style.removeProperty('--mv-custom-bg-window-alpha')
    root.style.removeProperty('--mv-custom-bg-pane-alpha')
    root.style.removeProperty('--mv-custom-bg-chrome-alpha')
    root.style.removeProperty('--mv-custom-bg-card-alpha')
    return
  }

  syncCustomBackgroundSurfaceTokens(root)
  const vars = computeCustomBackgroundVars(bg)
  root.style.setProperty('--mv-custom-bg-image', `url("${bg.imageUrl}")`)
  root.style.setProperty('--mv-custom-bg-blur', `${vars.blurPx}px`)
  root.style.setProperty('--mv-custom-bg-scale', vars.blurScale)
  root.style.setProperty('--mv-custom-bg-home-alpha', `${vars.homeAlphaPct}%`)
  root.style.setProperty('--mv-custom-bg-window-alpha', `${vars.windowAlphaPct}%`)
  root.style.setProperty('--mv-custom-bg-pane-alpha', `${vars.paneAlphaPct}%`)
  root.style.setProperty('--mv-custom-bg-chrome-alpha', `${vars.chromeAlphaPct}%`)
  root.style.setProperty('--mv-custom-bg-card-alpha', `${vars.cardAlphaPct}%`)
  root.dataset.customBg = 'on'
}
