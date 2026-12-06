import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ConfirmProvider, ToastProvider } from './ui'

const isWidgetMode = window.location.hash === '#widget'

// Strict lazy entry split: Desktop Floating Widget NEVER loads Tiptap / CodeMirror / Mermaid / KaTeX!
const MainApp = React.lazy(() => import('./App'))
const DesktopWidget = React.lazy(() => import('./components/DesktopWidget'))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isWidgetMode ? (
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
