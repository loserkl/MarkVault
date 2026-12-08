import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider, ToastProvider } from './ui'

import { bindAppearancePreferences } from './utils/prefs'

bindAppearancePreferences()

const [routeHash, routeParameters = ''] = window.location.hash.split('?', 2)
const isWidgetMode = routeHash === '#widget'
const isAlertMode = routeHash === '#alert'
const isPinMode = routeHash === '#pin'
const isCaptureMode = routeHash === '#capture'
const isPluginMode = routeHash === '#plugin'
if (isWidgetMode) {
  document.documentElement.dataset.widget = 'true'
  document.documentElement.dataset.widgetCompact = new URLSearchParams(routeParameters).get('compact') ?? 'false'
  document.documentElement.classList.toggle('dark', new URLSearchParams(routeParameters).get('theme') === 'dark')
} else if (isAlertMode) {
  document.documentElement.dataset.alert = 'true'
  document.documentElement.classList.toggle('dark', new URLSearchParams(routeParameters).get('theme') === 'dark')
} else if (isPinMode) {
  document.documentElement.dataset.pin = 'true'
  document.documentElement.classList.toggle('dark', new URLSearchParams(routeParameters).get('theme') === 'dark')
} else if (isCaptureMode) {
  document.documentElement.dataset.capture = 'true'
  document.documentElement.classList.toggle('dark', new URLSearchParams(routeParameters).get('theme') === 'dark')
} else if (isPluginMode) {
  document.documentElement.dataset.plugin = 'true'
  document.documentElement.classList.toggle('dark', new URLSearchParams(routeParameters).get('theme') === 'dark')
} else {
  // Synchronously match nativeTheme.themeSource before first paint so dark-mode startup never flashes white
  document.documentElement.classList.toggle(
    'dark',
    Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  )
}

// Strict lazy entry split: Standalone Plugin, Desktop Widget, Floating Alert, Pinned Screenshot & Capture Overlay NEVER load Tiptap / CodeMirror / Mermaid / KaTeX!
const MainApp = React.lazy(() => import('./App'))
const DesktopWidget = React.lazy(() => import('./components/widget/WidgetShell'))
const FloatingAlertBanner = React.lazy(() => import('./components/FloatingAlertBanner'))
const PinnedScreenshotWindow = React.lazy(() => import('./components/PinnedScreenshotWindow'))
const ScreenCaptureOverlay = React.lazy(() => import('./components/ScreenCaptureOverlay'))
const StandalonePluginHost = React.lazy(() => import('./components/StandalonePluginHost'))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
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
            <Suspense fallback={<div className="h-full w-full bg-window" />}>
              <StandalonePluginHost />
            </Suspense>
          </ConfirmProvider>
        </ToastProvider>
      ) : (
        <ToastProvider>
          <ConfirmProvider>
            <Suspense fallback={<div className="h-full w-full bg-window" />}>
              <MainApp />
            </Suspense>
          </ConfirmProvider>
        </ToastProvider>
      )}
    </ErrorBoundary>
  </React.StrictMode>
)
