import { useContext, useSyncExternalStore } from 'react'
import { StandalonePluginContext } from '../../ui'

function subscribe(change: () => void) {
  document.addEventListener('visibilitychange', change)
  return () => document.removeEventListener('visibilitychange', change)
}

export function useToolVisible(): boolean {
  const context = useContext(StandalonePluginContext)
  const visible = useSyncExternalStore(subscribe, () => document.visibilityState === 'visible')
  return visible && context?.visible !== false
}
