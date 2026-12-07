import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider, Skeleton, ToastProvider } from './ui'

import { bindAppearancePreferences } from './utils/prefs'

bindAppearancePreferences()

const [routeHash, widgetParameters = ''] = window.location.hash.split('?', 2)
const isWidgetMode = routeHash === '#widget'
const isAlertMode = routeHash === '#alert'
if (isWidgetMode) {
  document.documentElement.dataset.widget = 'true'
  document.documentElement.dataset.widgetCompact = new URLSearchParams(widgetParameters).get('compact') ?? 'false'
  document.documentElement.classList.toggle('dark', new URLSearchParams(widgetParameters).get('theme') === 'dark')
}

// Strict lazy entry split: Desktop Widget & Floating Alert NEVER load Tiptap / CodeMirror / Mermaid / KaTeX!
const MainApp = React.lazy(() => import('./App'))
const DesktopWidget = React.lazy(() => import('./components/DesktopWidget'))
const FloatingAlertBanner = React.lazy(() => import('./components/FloatingAlertBanner'))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isAlertMode ? (
        <Suspense fallback={<div className="h-full w-full" />}>
          <FloatingAlertBanner />
        </Suspense>
      ) : isWidgetMode ? (
        <ToastProvider><ConfirmProvider>
          <Suspense fallback={<div className="h-full w-full rounded-xl bg-window p-3 space-y-3"><Skeleton className="h-7"/><Skeleton className="h-14"/><Skeleton className="h-12"/></div>}>
            <DesktopWidget />
          </Suspense>
        </ConfirmProvider></ToastProvider>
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
