import { FeatureBoundary } from './ui/FeatureBoundary'
import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider } from './ui/ConfirmDialog'
import { ToastProvider } from './ui/Toast'
import { getRendererCacheBreakdown, runMemoryTrimHandlers } from './utils/cacheRegistry'
import { bindAppearancePreferences } from './utils/prefs'
import { normalizeThemeMode, usesDarkPalette } from '@shared/theme'
import { prefetchPluginInitState, preloadPluginChunk } from './components/pluginPreload'

bindAppearancePreferences()

const [routeHash, routeParameters = ''] = window.location.hash.split('?', 2)
const isWidgetMode = routeHash === '#widget'
const isAlertMode = routeHash === '#alert'
const isPinMode = routeHash === '#pin'
const isCaptureMode = routeHash === '#capture'
const isPluginMode = routeHash === '#plugin'
const routeOptions = new URLSearchParams(routeParameters)
const root = document.documentElement
const colorScheme = window.matchMedia('(prefers-color-scheme: dark)')
let theme = normalizeThemeMode(routeOptions.get('theme'))
const applyTheme = () => {
  root.dataset.theme = theme
  root.classList.toggle('dark', usesDarkPalette(theme, colorScheme.matches))
}
applyTheme()
colorScheme.addEventListener('change', applyTheme)
let configIsCurrent = true
const unsubscribeTheme = window.api.onThemeChanged((next) => {
  configIsCurrent = false
  theme = next
  applyTheme()
})
// Unified multi-window memory trim listener: every auxiliary renderer window (Standalone Plugin,
// Desktop Widget, Alert, Screen Pin, Capture Overlay) reclaims registered JS LRU caches + Blink decoded images!
const isAuxiliaryRenderer = isWidgetMode || isAlertMode || isPinMode || isCaptureMode || isPluginMode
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
  if (!configIsCurrent || config.theme === theme) return
  theme = config.theme
  applyTheme()
}).catch(() => undefined)
window.addEventListener('pagehide', () => {
  configIsCurrent = false
  colorScheme.removeEventListener('change', applyTheme)
  unsubscribeTheme()
  unsubscribeAuxMemoryTrim?.()
}, { once: true })

if (isWidgetMode) {
  root.dataset.widget = 'true'
  root.dataset.widgetCompact = routeOptions.get('compact') ?? 'false'
} else if (isAlertMode) {
  root.dataset.alert = 'true'
} else if (isPinMode) {
  root.dataset.pin = 'true'
} else if (isCaptureMode) {
  root.dataset.capture = 'true'
} else if (isPluginMode) {
  root.dataset.plugin = 'true'
}

// Strict lazy entry split: Standalone Plugin, Desktop Widget, Floating Alert, Pinned Screenshot & Capture Overlay NEVER load Tiptap / CodeMirror / Mermaid / KaTeX!
const MainApp = React.lazy(() => import('./App'))
const DesktopWidget = React.lazy(() => import('./components/widget/WidgetShell'))
const FloatingAlertBanner = React.lazy(() => import('./components/FloatingAlertBanner'))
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
  // 并行拉取宿主模块、initState IPC 与目标插件代码块，打破冷启动串行瀑布。
  prefetchPluginInitState()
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
    isAlertMode ? (
      <FeatureBoundary fallback={<div className="h-full w-full" />}>
        <FloatingAlertBanner />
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
