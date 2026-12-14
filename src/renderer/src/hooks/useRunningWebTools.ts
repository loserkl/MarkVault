import { useEffect, useState } from 'react'

const EMPTY_SET: ReadonlySet<string> = new Set<string>()

export function useRunningWebTools(active = true): ReadonlySet<string> {
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(EMPTY_SET)

  useEffect(() => {
    if (!active) return
    let mounted = true
    const apply = (ids: string[]) => {
      if (!mounted) return
      setRunningIds(ids.length > 0 ? new Set(ids) : EMPTY_SET)
    }
    void window.api?.getRunningWebTools?.().then(apply).catch(() => {})
    const unsubscribe = window.api?.onRunningWebToolsChanged?.(apply)
    return () => {
      mounted = false
      unsubscribe?.()
    }
  }, [active])

  return runningIds
}
