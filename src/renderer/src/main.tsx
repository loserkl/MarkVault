import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider, ToastProvider } from './ui'

import { bindAppearancePreferences } from './utils/prefs'

bindAppearancePreferences()

const routeHash = window.location.hash
const isWidgetMode = routeHash === '#widget'
const isAlertMode = routeHash === '#alert'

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
        <Suspense fallback={<div className="h-full w-full bg-sidebar/80" />}>
          <DesktopWidget />
        </Suspense>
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
