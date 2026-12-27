import { FeatureBoundary } from './ui/FeatureBoundary'
import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider } from './ui/ConfirmDialog'
import { ToastProvider } from './ui/Toast'
import { getRendererCacheBreakdown, runMemoryTrimHandlers } from './utils/cacheRegistry'
import { bindAppearancePreferences } from './utils/prefs'
import {
  applyAppBackground,
  readCachedAppBackground,
  syncCustomBackgroundSurfaceTokens
} from './utils/appBackground'
import { normalizeThemeMode, usesDarkPalette } from '@shared/theme'
import { preloadPluginChunk } from './components/pluginPreload'

bindAppearancePreferences()

const [routeHash, routeParameters = ''] = window.location.hash.split('?', 2)
const isWidgetMode = routeHash === '#widget'
const isAlertMode = routeHash === '#alert'
const isOrbMode = routeHash === '#orb'
const isOrbMenuMode = routeHash === '#orb-menu'
const isPinMode = routeHash === '#pin'
const isCaptureMode = routeHash === '#capture'
const isStickyMode = routeHash === '#sticky'
const isShelfMode = routeHash === '#shelf'
const isRulerMode = routeHash === '#ruler'
const isPluginMode = routeHash === '#plugin'
const routeOptions = new URLSearchParams(routeParameters)
const root = document.documentElement
const colorScheme = window.matchMedia('(prefers-color-scheme: dark)')
let theme = normalizeThemeMode(routeOptions.get('theme'))
const supportsCustomBackground =
  !isWidgetMode &&
  !isAlertMode &&
  !isOrbMode &&
  !isOrbMenuMode &&
  !isPinMode &&
  !isCaptureMode &&
  !isStickyMode &&
  !isShelfMode &&
  !isRulerMode

const applyTheme = () => {
  root.dataset.theme = theme
  root.classList.toggle('dark', usesDarkPalette(theme, colorScheme.matches))
  if (root.dataset.customBg === 'on') {
    syncCustomBackgroundSurfaceTokens(root)
  }
}
applyTheme()
if (supportsCustomBackground) {
  applyAppBackground(readCachedAppBackground(), {
    eligible: true,
    persistCache: false,
    root
  })
}
colorScheme.addEventListener('change', applyTheme)
let configIsCurrent = true
let bgIsCurrent = true
const unsubscribeTheme = window.api.onThemeChanged((next) => {
  configIsCurrent = false
  theme = next
  applyTheme()
})
const unsubscribeBackground = supportsCustomBackground
  ? window.api.onBackgroundChanged((nextBg) => {
      bgIsCurrent = false
      applyAppBackground(nextBg, { eligible: true, root })
    })
  : null
// Unified multi-window memory trim listener: every auxiliary renderer window (Standalone Plugin,
// Desktop Widget, Alert, Screen Pin, Capture Overlay) reclaims registered JS LRU caches + Blink decoded images!
const isAuxiliaryRenderer = isRulerMode || isShelfMode || isStickyMode || isWidgetMode || isAlertMode || isOrbMode || isOrbMenuMode || isPinMode || isCaptureMode || isPluginMode
const unsubscribeAuxMemoryTrim =
  isAuxiliaryRenderer && window.api.onMemoryTrim
    ? (() => {
        const unsub = window.api.onMemoryTrim((mode, meta) => {
          const t0 = performance.now()
          const beforeBreakdown = getRendererCacheBreakdown()
          const beforeEntries = beforeBreakdown.reduce((sum, item) => sum + item.entries, 0)
          const beforeApproxBytes = beforeBreakdown.reduce((sum, item) => sum + item.approxBytes, 0)
          let blinkCacheCleared = false
          let errorMsg: string | undefined
          try {
            runMemoryTrimHandlers(mode)
            const shouldClearBlink =
              meta?.clearBlinkCache ??
              (mode === 'deep' || document.visibilityState === 'hidden')
            if (shouldClearBlink) {
              blinkCacheCleared = Boolean(window.api.clearRendererBlinkCache?.())
            }
          } catch (err) {
            errorMsg = err instanceof Error ? err.message : String(err)
          }
          if (meta?.requestId) {
            const afterBreakdown = getRendererCacheBreakdown()
            const afterEntries = afterBreakdown.reduce((sum, item) => sum + item.entries, 0)
            const afterApproxBytes = afterBreakdown.reduce((sum, item) => sum + item.approxBytes, 0)
            window.api.ackMemoryTrim?.({
              requestId: meta.requestId,
              status: errorMsg ? 'error' : 'ok',
              durationMs: Math.round((performance.now() - t0) * 100) / 100,
              beforeEntries,
              afterEntries,
              beforeApproxBytes,
              afterApproxBytes,
              blinkCacheCleared,
              error: errorMsg
            })
          }
        })
        window.api.notifyMemoryTrimCapable?.()
        return unsub
      })()
    : null
void window.api.getAppConfig().then((config) => {
  if (configIsCurrent && config.theme !== theme) {
    theme = config.theme
    applyTheme()
  }
  if (bgIsCurrent && supportsCustomBackground) {
    applyAppBackground(config.background ?? null, { eligible: true, root })
  }
}).catch(() => undefined)
window.addEventListener('pagehide', () => {
  configIsCurrent = false
  bgIsCurrent = false
  colorScheme.removeEventListener('change', applyTheme)
  unsubscribeTheme()
  unsubscribeBackground?.()
  unsubscribeAuxMemoryTrim?.()
}, { once: true })

if (isWidgetMode) {
  root.dataset.widget = 'true'
  root.dataset.widgetCompact = routeOptions.get('compact') ?? 'false'
} else if (isAlertMode) {
  root.dataset.alert = 'true'
} else if (isOrbMode) {
  root.dataset.orb = 'true'
} else if (isOrbMenuMode) {
  root.dataset.orbMenu = 'true'
} else if (isPinMode) {
  root.dataset.pin = 'true'
} else if (isCaptureMode || isRulerMode) {
  root.dataset.capture = 'true'
} else if (isPluginMode) {
  root.dataset.plugin = 'true'
}

// Strict lazy entry split: Standalone Plugin, Desktop Widget, Floating Alert, Pinned Screenshot & Capture Overlay NEVER load Tiptap / CodeMirror / Mermaid / KaTeX!
const StickyNoteWindow = React.lazy(() => import('./components/sticky/StickyNoteWindow'))
const ShelfWindow = React.lazy(() => import('./components/shelf/ShelfWindow'))
const ScreenRulerOverlay = React.lazy(() => import('./components/ruler/ScreenRulerOverlay'))
const MainApp = React.lazy(() => import('./App'))
const DesktopWidget = React.lazy(() => import('./components/widget/WidgetShell'))
const FloatingAlertBanner = React.lazy(() => import('./components/FloatingAlertBanner'))
const FloatingOrbWindow = React.lazy(() => import('./components/orb/FloatingOrbWindow'))
const OrbPluginMenuWindow = React.lazy(() => import('./components/orb/OrbPluginMenuWindow'))
const PinnedScreenshotWindow = React.lazy(() => import('./components/PinnedScreenshotWindow'))
const ScreenCaptureOverlay = React.lazy(() => import('./components/ScreenCaptureOverlay'))

function reportWindowRenderError(detail: string): void {
  if (isPluginMode) {
    window.api.notifyPluginWindowLoadError(detail)
  } else if (isWidgetMode || isAlertMode) {
    const notify = isWidgetMode ? window.api.notifyWidgetReady : window.api.notifyAlertReady
    requestAnimationFrame(() => requestAnimationFrame(notify))
  }
}

const reactRoot = ReactDOM.createRoot(document.getElementById('root')!)

function renderWindow(content: React.ReactNode): void {
  reactRoot.render(
    <React.StrictMode>
      <ErrorBoundary onError={reportWindowRenderError}>{content}</ErrorBoundary>
    </React.StrictMode>
  )
}

if (isPluginMode) {
  // 并行加载工具与宿主。初始化会消费一次性输入，必须等宿主订阅窗口事件后再请求。
  const initialPluginId = routeOptions.get('id')
  const initialPluginKind = routeOptions.get('kind')
  if (initialPluginId && initialPluginId !== '__warm-standby__') {
    preloadPluginChunk(initialPluginId, initialPluginKind)
  }
  void import('./components/StandalonePluginHost')
    .then(({ default: StandalonePluginHost }) => {
      renderWindow(
        <ToastProvider compact placement="top-center">
          <ConfirmProvider>
            <StandalonePluginHost />
          </ConfirmProvider>
        </ToastProvider>
      )
    })
    .catch((error) => reportWindowRenderError(error instanceof Error ? error.message : String(error)))
} else {
  renderWindow(
    isStickyMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <StickyNoteWindow />
      </FeatureBoundary>
    ) : isShelfMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <ShelfWindow />
      </FeatureBoundary>
    ) : isRulerMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <ScreenRulerOverlay />
      </FeatureBoundary>
    ) : isAlertMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <FloatingAlertBanner />
      </FeatureBoundary>
    ) : isOrbMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <FloatingOrbWindow />
      </FeatureBoundary>
    ) : isOrbMenuMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <OrbPluginMenuWindow />
      </FeatureBoundary>
    ) : isCaptureMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <ScreenCaptureOverlay />
      </FeatureBoundary>
    ) : isPinMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <PinnedScreenshotWindow />
      </FeatureBoundary>
    ) : isWidgetMode ? (
      <ToastProvider compact>
        <ConfirmProvider>
          <FeatureBoundary fallback={<div className="h-full w-full" />}>
            <DesktopWidget />
          </FeatureBoundary>
        </ConfirmProvider>
      </ToastProvider>
    ) : (
      <ToastProvider>
        <ConfirmProvider>
          <FeatureBoundary>
            <MainApp />
          </FeatureBoundary>
        </ConfirmProvider>
      </ToastProvider>
    )
  )
}
