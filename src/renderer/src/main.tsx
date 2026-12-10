import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider } from './ui/ConfirmDialog'
import { ToastProvider } from './ui/Toast'
import { runMemoryTrimHandlers } from './utils/cacheRegistry'
import { bindAppearancePreferences } from './utils/prefs'
import { normalizeThemeMode, usesDarkPalette } from '@shared/theme'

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
    ? window.api.onMemoryTrim((mode) => {
        runMemoryTrimHandlers(mode)
        window.api.clearRendererBlinkCache?.()
      })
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
const StandalonePluginHost = React.lazy(() => import('./components/StandalonePluginHost'))

function reportWindowRenderError(detail: string): void {
  if (isPluginMode) {
    window.api.notifyPluginWindowLoadError(detail)
  } else if (isWidgetMode || isAlertMode) {
    const notify = isWidgetMode ? window.api.notifyWidgetReady : window.api.notifyAlertReady
    requestAnimationFrame(() => requestAnimationFrame(notify))
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary onError={reportWindowRenderError}>
      {isAlertMode ? (
        <Suspense fallback={<div className="h-full w-full" />}>
          <FloatingAlertBanner />
        </Suspense>
      ) : isCaptureMode ? (
        <Suspense fallback={<div className="h-full w-full" />}>
          <ScreenCaptureOverlay />
        </Suspense>
      ) : isPinMode ? (
        <Suspense fallback={<div className="h-full w-full" />}>
          <PinnedScreenshotWindow />
        </Suspense>
      ) : isWidgetMode ? (
        <ToastProvider compact><ConfirmProvider>
          <Suspense fallback={<div className="h-full w-full" />}>
            <DesktopWidget />
          </Suspense>
        </ConfirmProvider></ToastProvider>
      ) : isPluginMode ? (
        <ToastProvider>
          <ConfirmProvider>
            <Suspense fallback={null}>
              <StandalonePluginHost />
            </Suspense>
          </ConfirmProvider>
        </ToastProvider>
      ) : (
        <ToastProvider>
          <ConfirmProvider>
            <Suspense fallback={null}>
              <MainApp />
            </Suspense>
          </ConfirmProvider>
        </ToastProvider>
      )}
    </ErrorBoundary>
  </React.StrictMode>
)
