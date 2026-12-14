import { useCallback, useEffect, useState } from 'react'
import type { PluginCustomCategory } from '@shared/types'

export function usePluginCustomCategories(
  active = true,
  initial?: PluginCustomCategory[]
) {
  const [customCategories, setCustomCategories] = useState<PluginCustomCategory[]>(
    () => initial ?? []
  )

  const refresh = useCallback(async () => {
    try {
      const list = await window.api?.listPluginCustomCategories?.()
      if (Array.isArray(list)) setCustomCategories(list)
    } catch {
      // ignore transient load failure
    }
  }, [])

  useEffect(() => {
    if (initial && initial.length > 0) {
      setCustomCategories(initial)
    }
  }, [initial])

  useEffect(() => {
    if (!active) return
    let live = true
    const load = () => {
      void window.api?.listPluginCustomCategories?.().then((list) => {
        if (live && Array.isArray(list)) setCustomCategories(list)
      }).catch(() => undefined)
    }
    load()
    const unsub = window.api?.onPluginsChanged?.(() => load())
    return () => {
      live = false
      unsub?.()
    }
  }, [active])

  return {
    customCategories,
    setCustomCategories,
    refreshCustomCategories: refresh
  }
}

