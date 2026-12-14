import { Suspense, useDeferredValue, type ReactNode } from 'react'

/**
 * Keep the initial placeholder in the normal tree. React 19 can then reveal the
 * lazy subtree as soon as its import resolves, without the ~300 ms minimum
 * between Suspense fallbacks. Defer only the first mount, never live props,
 * typing or close requests. Paint/ready signals belong inside this boundary.
 */
export function FeatureBoundary({ children, fallback = null }: {
  children: ReactNode
  fallback?: ReactNode
}) {
  const mount = useDeferredValue(true, false)
  return <Suspense fallback={fallback}>{mount ? children : fallback}</Suspense>
}
