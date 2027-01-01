import { useCallback, useState, useSyncExternalStore } from 'react'

export const ACCENTS = ['ice', 'indigo', 'ocean', 'forest', 'amber', 'rose', 'graphite'] as const
export const DENSITIES = ['comfortable', 'standard', 'compact'] as const
export const DOC_WIDTHS = ['narrow', 'standard', 'wide', 'full'] as const
export const LINE_HEIGHTS = ['1.45', '1.6', '1.75', '1.9', '2.1'] as const
export const PARA_SPACINGS = ['compact', 'standard', 'loose'] as const
export const CONTENT_ZOOM = { min: 70, max: 160, step: 10, normal: 100 } as const
export const INSPECTOR_TABS = ['outline', 'links', 'info', 'ai'] as const
export const WIDGET_NOTE_TASK_SCOPES = ['off', 'today', 'all'] as const

const choices = <T extends string>(values: readonly T[], fallback: T) =>
  (raw: string | null): T => values.find((value) => value === raw) ?? fallback
const number = (min: number, max: number, fallback: number) => (raw: string | null) => {
  const value = raw ? Number(raw) : NaN
  return Number.isFinite(value) && value >= min && value <= max ? value : fallback
}
const enabled = (raw: string | null) => raw === '1'
const defaultOn = (raw: string | null) => raw !== '0'
const text = (raw: string | null) => raw ?? ''
const strings = (raw: string | null): string[] => {
  try {
    const values: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(values) ? values.filter((value): value is string => typeof value === 'string') : []
  } catch {
    return []
  }
}

const readers = {
  accent: choices(ACCENTS, 'ice'),
  density: choices(DENSITIES, 'standard'),
  docWidth: choices(DOC_WIDTHS, 'wide'),
  docZoom: number(CONTENT_ZOOM.min, CONTENT_ZOOM.max, CONTENT_ZOOM.normal),
  homeZoom: number(CONTENT_ZOOM.min, CONTENT_ZOOM.max, CONTENT_ZOOM.normal),
  lineHeight: choices(LINE_HEIGHTS, '1.75'),
  paraSpacing: choices(PARA_SPACINGS, 'standard'),
  firstLineIndent: enabled,
  nickname: text,
  mainView: choices(['editor', 'home'] as const, 'home'),
  startupView: choices(['editor', 'home'] as const, 'home'),
  welcomeGuideSeen: enabled,
  inspectorWidth: number(220, 600, 260),
  inspectorTab: choices(INSPECTOR_TABS, 'outline'),
  showInspector: enabled,
  recentNotes: strings,
  recentCommands: strings,
  recentSlash: strings,
  tabOrder: strings,
  pinnedTabs: strings,
  railLabels: defaultOn,
  fontSize: number(13, 20, 15),
  fontStyle: choices(['sans', 'serif', 'mono'] as const, 'sans'),
  formatBar: defaultOn,
  defaultView: choices(['edit', 'split', 'preview'] as const, 'edit'),
  newNoteLocation: choices(['current', 'root'] as const, 'current'),
  spellcheck: enabled,
  tabIndent: choices(['2', '4'] as const, '2'),
  autoPair: defaultOn,
  pasteTypography: enabled,
  compressLargeImages: enabled,
  typewriterMode: enabled,
  paragraphFocus: enabled,
  widgetDefaultTab: choices(['tasks', 'memo', 'focus'] as const, 'tasks'),
  widgetNoteTaskScope: choices(WIDGET_NOTE_TASK_SCOPES, 'today'),
  widgetMutedTaskNoteIds: strings,
  widgetNoteTasksOpen: defaultOn,
  widgetCompletedOpen: enabled,
  homePluginsExpanded: enabled,
  homeNotesTab: choices(['recent', 'pinned'] as const, 'recent'),
  homeSidebarOpen: enabled,
  editorSidebarOpen: choices(['auto', 'open', 'closed'] as const, 'auto'),
  aiWideSidebarOpen: defaultOn,
  transformSplitMode: choices(['split', 'first', 'second'] as const, 'split'),
  transformWrap: defaultOn,
  transformOutputView: choices(['highlight', 'raw'] as const, 'highlight'),
  focusWorkMinutes: number(1, 180, 25),
  focusBreakMinutes: number(1, 60, 5),
  toastVerbosity: choices(['standard', 'quiet'] as const, 'standard')
}

type PrefKey = keyof typeof readers | `goal:${string}` | `goalReached:${string}`
type PrefValue<K extends PrefKey> = K extends keyof typeof readers ? ReturnType<(typeof readers)[K]> : K extends `goalReached:${string}` ? boolean : number
const cache = new Map<PrefKey, { raw: string | null; value: unknown }>()
const listeners = new Map<PrefKey, Set<() => void>>()
const goalReader = number(1, Number.MAX_SAFE_INTEGER, 0)
let lastStorageRef: Storage | null = null

function syncStorageCache(): void {
  if (lastStorageRef !== localStorage) {
    cache.clear()
    lastStorageRef = localStorage
  }
}

export function getPref<K extends PrefKey>(key: K): PrefValue<K> {
  syncStorageCache()
  const cached = cache.get(key)
  if (cached !== undefined) return cached.value as PrefValue<K>
  const raw = localStorage.getItem(`mv:${key}`) ??
    (key === 'showInspector' ? localStorage.getItem('mv:showOutline') : null)
  const value = (Object.hasOwn(readers, key) ? readers[key as keyof typeof readers] : key.startsWith('goalReached:') ? enabled : goalReader)(raw)
  if (Object.hasOwn(readers, key) || cache.size < 256) {
    cache.set(key, { raw, value })
  }
  return value as PrefValue<K>
}

export function setPref<K extends PrefKey>(key: K, value: PrefValue<K>): void {
  syncStorageCache()
  const raw = Array.isArray(value) ? JSON.stringify(value) : typeof value === 'boolean' ? String(Number(value)) : String(value)
  const cached = cache.get(key)
  if (cached && cached.raw === raw) return
  if (!cached && localStorage.getItem(`mv:${key}`) === raw) {
    if (Object.hasOwn(readers, key) || cache.size < 256) {
      const parsed = (Object.hasOwn(readers, key) ? readers[key as keyof typeof readers] : key.startsWith('goalReached:') ? enabled : goalReader)(raw)
      cache.set(key, { raw, value: parsed })
    }
    return
  }
  localStorage.setItem(`mv:${key}`, raw)
  const parsed = (Object.hasOwn(readers, key) ? readers[key as keyof typeof readers] : key.startsWith('goalReached:') ? enabled : goalReader)(raw)
  if (Object.hasOwn(readers, key) || cache.size < 256) {
    cache.set(key, { raw, value: parsed })
  }
  listeners.get(key)?.forEach((listener) => listener())
}

export function usePref<K extends PrefKey>(key: K) {
  const subscribe = useCallback((listener: () => void) => {
    const subscribers = listeners.get(key) ?? new Set()
    listeners.set(key, subscribers)
    subscribers.add(listener)
    return () => {
      subscribers.delete(listener)
      if (!subscribers.size) listeners.delete(key)
    }
  }, [key])
  const value = useSyncExternalStore(subscribe, () => getPref(key))
  const update = useCallback((next: PrefValue<K> | ((previous: PrefValue<K>) => PrefValue<K>)) => {
    setPref(key, typeof next === 'function' ? next(getPref(key)) : next)
  }, [key])
  return [value, update] as const
}

export function rememberPrefItem(key: 'recentNotes' | 'recentCommands' | 'recentSlash', id: string, limit: number) {
  setPref(key, [id, ...getPref(key).filter((entry) => entry !== id)].slice(0, limit))
}

export function useStoredBool(storageKey: string, fallback: boolean) {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw === '1') return true
      if (raw === '0') return false
    } catch {
      // ignore storage errors
    }
    return fallback
  })
  const update = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next
        if (resolved !== prev) {
          try {
            localStorage.setItem(storageKey, resolved ? '1' : '0')
          } catch {
            // ignore storage errors
          }
        }
        return resolved
      })
    },
    [storageKey]
  )
  return [value, update] as const
}

export function useStoredChoice<T extends string>(storageKey: string, allowed: readonly T[], fallback: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw && (allowed as readonly string[]).includes(raw)) return raw as T
    } catch {
      // ignore storage errors
    }
    return fallback
  })
  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next
        if (resolved !== prev) {
          try {
            localStorage.setItem(storageKey, resolved)
          } catch {
            // ignore storage errors
          }
        }
        return resolved
      })
    },
    [storageKey]
  )
  return [value, update] as const
}

/**
 * Resolves the initial workspace view on window boot:
 * - Cold app launch (no `resume=1`): `'home'` opens homepage; `'editor'` ("上次的页面") restores `mainView`.
 * - Window recreated while background process stayed alive (`resume=1`): keeps last active view (`mainView`).
 */
export function resolveInitialWorkspaceView(hash: string): 'home' | 'editor' {
  const query = hash.split('?', 2)[1] ?? ''
  if (new URLSearchParams(query).get('resume') === '1') {
    return getPref('mainView')
  }
  return getPref('startupView') === 'editor' ? getPref('mainView') : 'home'
}

export function bindAppearancePreferences() {
  window.addEventListener('storage', (event) => {
    if (!event.key) {
      cache.clear()
      return
    }
    if (event.key.startsWith('mv:')) {
      const prefKey = event.key.slice(3) as PrefKey
      cache.delete(prefKey)
      listeners.get(prefKey)?.forEach((listener) => listener())
    }
  })
  const root = document.documentElement
  for (const key of ['accent', 'density', 'docWidth', 'lineHeight', 'paraSpacing', 'firstLineIndent', 'railLabels'] as const) {
    const sync = () => {
      root.dataset[key] = String(getPref(key))
    }
    sync()
    const subscribers = listeners.get(key) ?? new Set()
    listeners.set(key, subscribers)
    subscribers.add(sync)
  }
}
