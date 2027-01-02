/**
 * 悬浮球左键快捷工作台面板：
 * - 统一展示「MarkVault」「待办提醒」（带到期角标）、已启用插件（置顶优先）与已添加的系统应用
 * - 拖动与鼠标移动绝不触发自动滚动，保持丝滑稳定；所有图标（含笔记软件与待办提醒）均支持自由拖动排序并持久化
 * - 顶部设置入口可加载/管理本机系统应用并为任意应用绑定全局快捷键；右键任意图标可快捷打开、置顶、移除或设置快捷键
 * - 8 方向自由缩放并记忆尺寸（双击右下角恢复默认正方形 380×380）
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AppWindow,
  ArrowLeft,
  Bell,
  Camera,
  Keyboard,
  ListPlus,
  Magnet,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Puzzle,
  Settings,
  Timer,
  Trash2
} from 'lucide-react'
import owlOrbUrl from '../../assets/owl-orb.png'
import {
  clampOrbOpacity,
  mergeOrbMenuOrder,
  ORB_CORE_ORDER_KEYS,
  type FloatingOrbStatus,
  type OrbCoreOrderKey,
  type OrbExternalApp,
  type OrbMenuAction,
  type OrbMenuData,
  type OrbMenuPluginItem,
  type OrbMenuResizeEdge
} from '@shared/floatingOrb'
import { PluginIcon } from '../PluginIcon'
import { CloseButton, formatShortcut, IconButton, Kbd, SearchField, useDelayedLoading } from '../../ui'
import { OrbMenuSettingsView } from './OrbMenuSettingsView'
import { OrbRenameModal, type OrbRenameModalTarget } from './OrbRenameModal'
import { OrbShortcutModal, type OrbShortcutModalTarget } from './OrbShortcutModal'

const DRAG_THRESHOLD_PX = 11
const DRAG_FAST_THRESHOLD_PX = 20
const DRAG_CONFIRM_MS = 28
const DRAG_CLICK_GUARD_MAX_PX = 18

type CoreGridItem = {
  kind: 'core'
  key: OrbCoreOrderKey
  id: 'main' | 'widget'
  name: string
  description: string
  action: 'main' | 'widget'
  keywords: string[]
  badgeCount?: number
  shortcut?: string
  orderIndex: number
}

type PluginGridItem = {
  kind: 'plugin'
  key: string
  plugin: OrbMenuPluginItem
  orderIndex: number
}

type ExternalGridItem = {
  kind: 'external'
  key: string
  app: OrbExternalApp
  orderIndex: number
}

type GridItem = CoreGridItem | PluginGridItem | ExternalGridItem

type DragState = {
  item: GridItem
  startX: number
  startY: number
  pointerId: number
  active: boolean
  dragExceedAt: number
  maxDist: number
  offsetX: number
  offsetY: number
  width: number
  height: number
  dropTargetKey: string | null
  dropPosition: 'before' | 'after' | null
}

type CachedTileRect = {
  key: string
  orderIndex: number
  rect: DOMRect
}

type ContextMenuState = {
  x: number
  y: number
  item: GridItem
}

function moveOrderKey(order: string[], fromKey: string, targetKey: string, position: 'before' | 'after'): string[] {
  const from = order.indexOf(fromKey)
  const target = order.indexOf(targetKey)
  if (from < 0 || target < 0 || from === target) return order
  const insertion = target + (position === 'after' ? 1 : 0) - (from < target ? 1 : 0)
  if (insertion === from) return order
  const next = order.slice()
  const [moved] = next.splice(from, 1)
  next.splice(insertion, 0, moved)
  return next
}

export function OrbPluginMenuWindow() {
  const [plugins, setPlugins] = useState<OrbMenuPluginItem[]>([])
  const [externalApps, setExternalApps] = useState<OrbExternalApp[]>([])
  const [itemOrder, setItemOrder] = useState<string[]>([])
  const [coreShortcuts, setCoreShortcuts] = useState<{ main?: string; widget?: string }>({})
  const [platform, setPlatform] = useState<string>('darwin')
  const [status, setStatus] = useState<FloatingOrbStatus | null>(null)
  const [loaded, setLoaded] = useState(false)
  const showColdLoading = useDelayedLoading(!loaded)
  const [view, setView] = useState<'grid' | 'settings'>('grid')
  const [settingsMounted, setSettingsMounted] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [kbNavActive, setKbNavActive] = useState(false)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [columnCount, setColumnCount] = useState(6)
  const [resizing, setResizing] = useState(false)
  const [windowDragging, setWindowDragging] = useState(false)
  const [suppressMotion, setSuppressMotion] = useState(true)
  const [appIcons, setAppIcons] = useState<Record<string, string>>({})
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [shortcutTarget, setShortcutTarget] = useState<OrbShortcutModalTarget | null>(null)
  const [renameTarget, setRenameTarget] = useState<OrbRenameModalTarget | null>(null)
  const [dragUI, setDragUI] = useState<{
    item: GridItem
    x: number
    y: number
    width: number
    height: number
    dropTargetKey: string | null
    dropPosition: 'before' | 'after' | null
  } | null>(null)

  const cardRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const tileRefs = useRef<Array<HTMLButtonElement | null>>([])
  const dragRef = useRef<DragState | null>(null)
  const cachedRectsRef = useRef<CachedTileRect[]>([])
  const ghostRef = useRef<HTMLDivElement | null>(null)
  const suppressClickRef = useRef(false)
  const suppressClickTimerRef = useRef<number | null>(null)
  const releaseMotionRafRef = useRef<number | null>(null)
  const scrollOnActiveRef = useRef(false)
  const resizingRef = useRef(false)
  const windowDraggingRef = useRef(false)
  const requestedIconsRef = useRef<Set<string>>(new Set())
  const fullOrderRef = useRef<string[]>([])
  const shortcutTargetRef = useRef<OrbShortcutModalTarget | null>(null)
  shortcutTargetRef.current = shortcutTarget
  const renameTargetRef = useRef<OrbRenameModalTarget | null>(null)
  renameTargetRef.current = renameTarget
  const viewRef = useRef<'grid' | 'settings'>(view)
  viewRef.current = view

  const isMac = platform === 'darwin'

  const requestAppIcon = useCallback((appPath: string) => {
    if (!appPath || requestedIconsRef.current.has(appPath)) return
    requestedIconsRef.current.add(appPath)
    void window.api
      .orbGetAppIcon(appPath)
      .then((dataUrl) => {
        if (!dataUrl) return
        setAppIcons((prev) => (prev[appPath] === dataUrl ? prev : { ...prev, [appPath]: dataUrl }))
      })
      .catch(() => {
        requestedIconsRef.current.delete(appPath)
      })
  }, [])

  const lockMotionBriefly = useCallback(() => {
    if (releaseMotionRafRef.current !== null) {
      window.cancelAnimationFrame(releaseMotionRafRef.current)
      releaseMotionRafRef.current = null
    }
    setSuppressMotion((prev) => (prev ? prev : true))
    releaseMotionRafRef.current = window.requestAnimationFrame(() => {
      releaseMotionRafRef.current = window.requestAnimationFrame(() => {
        releaseMotionRafRef.current = null
        setSuppressMotion(false)
      })
    })
  }, [])

  const resetTransientView = useCallback(
    (focusSearch = true) => {
      lockMotionBriefly()
      setView((prev) => (prev === 'grid' ? prev : 'grid'))
      setQuery((prev) => (prev === '' ? prev : ''))
      setActiveIndex((prev) => (prev === 0 ? prev : 0))
      setKbNavActive((prev) => (prev ? false : prev))
      setHoveredKey((prev) => (prev === null ? prev : null))
      setContextMenu((prev) => (prev === null ? prev : null))
      setShortcutTarget((prev) => (prev === null ? prev : null))
      setRenameTarget((prev) => (prev === null ? prev : null))
      if (listRef.current && listRef.current.scrollTop !== 0) listRef.current.scrollTop = 0
      if (focusSearch) {
        searchRef.current?.focus({ preventScroll: true })
      }
    },
    [lockMotionBriefly]
  )

  const applySnapshot = useCallback(
    (data: OrbMenuData, resetView: boolean) => {
      setPlugins(data.plugins)
      setExternalApps(data.externalApps ?? [])
      const dynamicDefaultKeys = [
        ...data.plugins.map((p) => `plugin:${p.id}`),
        ...(data.externalApps ?? []).map((a) => `app:${a.id}`)
      ]
      setItemOrder(
        data.itemOrder && data.itemOrder.length > 0
          ? mergeOrbMenuOrder(data.itemOrder, dynamicDefaultKeys)
          : [...ORB_CORE_ORDER_KEYS, ...dynamicDefaultKeys]
      )
      setCoreShortcuts(data.coreShortcuts ?? {})
      if (data.platform) setPlatform(data.platform)
      setStatus(data.status)
      setLoaded(true)
      const iconUpdates: Record<string, string> = {}
      let hasIconUpdate = false
      for (const app of data.externalApps ?? []) {
        if (app.iconDataUrl) {
          iconUpdates[app.path] = app.iconDataUrl
          requestedIconsRef.current.add(app.path)
          hasIconUpdate = true
        }
      }
      if (hasIconUpdate) {
        setAppIcons((prev) => {
          let changed = false
          for (const [k, v] of Object.entries(iconUpdates)) {
            if (prev[k] !== v) {
              changed = true
              break
            }
          }
          return changed ? { ...prev, ...iconUpdates } : prev
        })
      }
      if (resetView) {
        resetTransientView()
      }
    },
    [resetTransientView]
  )

  const refreshData = useCallback(() => {
    window.api
      .getOrbMenuData()
      .then((data) => applySnapshot(data, false))
      .catch(() => {
        setLoaded(true)
      })
  }, [applySnapshot])

  useEffect(() => {
    refreshData()
    const unsubStatus = window.api.onOrbStatusChanged((next) => {
      setStatus(next)
    })
    const unsubData = window.api.onOrbMenuData((data) => {
      applySnapshot(data, true)
    })
    const unsubReset = window.api.onOrbMenuReset(() => {
      resetTransientView(true)
    })
    const onFocus = () => {
      lockMotionBriefly()
      if (viewRef.current === 'grid' && !shortcutTargetRef.current && !renameTargetRef.current) {
        searchRef.current?.focus({ preventScroll: true })
      }
    }
    const onBlur = () => {
      lockMotionBriefly()
      setHoveredKey((prev) => (prev === null ? prev : null))
      setContextMenu((prev) => (prev === null ? prev : null))
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    const raf = window.requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true })
      lockMotionBriefly()
    })
    return () => {
      window.cancelAnimationFrame(raf)
      if (releaseMotionRafRef.current !== null) {
        window.cancelAnimationFrame(releaseMotionRafRef.current)
        releaseMotionRafRef.current = null
      }
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current)
        suppressClickTimerRef.current = null
      }
      unsubStatus()
      unsubData()
      unsubReset()
    }
  }, [applySnapshot, lockMotionBriefly, refreshData, resetTransientView])

  // Lazily populate missing icons for added system apps without blocking popup reveal.
  useEffect(() => {
    for (const app of externalApps) {
      if (!appIcons[app.path]) requestAppIcon(app.path)
    }
  }, [appIcons, externalApps, requestAppIcon])

  const dueCount = status?.dueCount ?? 0
  const pendingCount = status?.pendingCount ?? 0

  const coreEntries = useMemo<Array<Omit<CoreGridItem, 'orderIndex'>>>(() => {
    const reminderDesc =
      dueCount > 0
        ? `${dueCount} 项提醒已到期 · 点击打开桌面待办小工具`
        : pendingCount > 0
          ? `${pendingCount} 项待办 · 点击打开桌面待办小工具`
          : '打开桌面待办与提醒小工具'
    return [
      {
        kind: 'core',
        key: 'core:main',
        id: 'main',
        name: 'MarkVault',
        description: '打开 MarkVault 主窗口',
        action: 'main',
        keywords: ['markvault', '笔记', '主软件', '主窗口', 'note', 'main'],
        shortcut: coreShortcuts.main
      },
      {
        kind: 'core',
        key: 'core:reminders',
        id: 'widget',
        name: '待办提醒',
        description: reminderDesc,
        action: 'widget',
        keywords: ['提醒', '待办', '闹钟', '小工具', 'todo', 'reminder', 'widget'],
        badgeCount: dueCount,
        shortcut: coreShortcuts.widget
      }
    ]
  }, [coreShortcuts.main, coreShortcuts.widget, dueCount, pendingCount])

  const gridItems = useMemo<GridItem[]>(() => {
    const trimmed = query.trim().toLowerCase()
    const coreMap = new Map(coreEntries.map((c) => [c.key, c]))
    const pluginMap = new Map(plugins.map((p) => [`plugin:${p.id}`, p]))
    const appMap = new Map(externalApps.map((a) => [`app:${a.id}`, a]))
    const dynamicDefaultKeys = [
      ...plugins.map((p) => `plugin:${p.id}`),
      ...externalApps.map((a) => `app:${a.id}`)
    ]
    const fullOrder = mergeOrbMenuOrder(itemOrder, dynamicDefaultKeys)
    fullOrderRef.current = fullOrder

    const ordered: GridItem[] = []
    fullOrder.forEach((key, orderIndex) => {
      const core = coreMap.get(key as OrbCoreOrderKey)
      if (core) {
        if (
          !trimmed ||
          core.name.toLowerCase().includes(trimmed) ||
          core.description.toLowerCase().includes(trimmed) ||
          core.keywords.some((kw) => kw.includes(trimmed))
        ) {
          ordered.push({ ...core, orderIndex })
        }
        return
      }
      const plugin = pluginMap.get(key)
      if (plugin) {
        if (
          !trimmed ||
          plugin.name.toLowerCase().includes(trimmed) ||
          plugin.fullName.toLowerCase().includes(trimmed) ||
          plugin.description.toLowerCase().includes(trimmed) ||
          plugin.category.toLowerCase().includes(trimmed) ||
          plugin.id.toLowerCase().includes(trimmed)
        ) {
          ordered.push({ kind: 'plugin', key, plugin, orderIndex })
        }
        return
      }
      const app = appMap.get(key)
      if (app && (!trimmed || app.name.toLowerCase().includes(trimmed))) {
        ordered.push({ kind: 'external', key, app, orderIndex })
      }
    })
    return ordered
  }, [coreEntries, externalApps, itemOrder, plugins, query])

  const hasGrid = gridItems.length > 0

  // Track visual column count for accurate ArrowUp / ArrowDown navigation across window resizes
  // and whenever the grid remounts after an empty search result.
  useEffect(() => {
    const gridEl = gridRef.current
    if (!gridEl || view !== 'grid' || !hasGrid) return
    const measureColumns = () => {
      const cols = window.getComputedStyle(gridEl).gridTemplateColumns
      if (!cols || cols === 'none') return
      const count = cols.trim().split(/\s+/).length
      if (count > 0) setColumnCount(count)
    }
    measureColumns()
    const observer = new ResizeObserver(measureColumns)
    observer.observe(gridEl)
    return () => observer.disconnect()
  }, [loaded, view, hasGrid])

  const canDragReorder = view === 'grid' && query.trim().length === 0

  useEffect(() => {
    setActiveIndex(0)
    if (query.trim().length > 0) setKbNavActive(true)
  }, [query])

  useEffect(() => {
    if (activeIndex >= gridItems.length) {
      setActiveIndex(Math.max(0, gridItems.length - 1))
    }
  }, [activeIndex, gridItems.length])

  // Only scroll tile into view on explicit keyboard navigation — NEVER on mouse hover or drag.
  useEffect(() => {
    if (!scrollOnActiveRef.current) return
    scrollOnActiveRef.current = false
    const el = tileRefs.current[activeIndex]
    if (el) {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex])

  const handleAction = useCallback(
    (action: OrbMenuAction) => {
      if (
        action !== 'toggle-dock' &&
        action !== 'toggle-pin' &&
        action !== 'cycle-size' &&
        action !== 'cycle-opacity'
      ) {
        resetTransientView(false)
      }
      void window.api.orbMenuAction(action)
    },
    [resetTransientView]
  )

  const handleActivateItem = useCallback(
    (item: GridItem) => {
      resetTransientView(false)
      if (item.kind === 'core') {
        handleAction(item.action)
      } else if (item.kind === 'plugin') {
        void window.api.orbLaunchPlugin(item.plugin.id)
      } else {
        void window.api.orbLaunchExternalApp(item.app.id)
      }
    },
    [handleAction, resetTransientView]
  )

  const handleClose = useCallback(() => {
    resetTransientView(false)
    void window.api.closeOrbMenu()
  }, [resetTransientView])

  const snapshotTileRects = useCallback(() => {
    const gridEl = gridRef.current
    if (!gridEl) return
    const nodes = gridEl.querySelectorAll<HTMLButtonElement>('[data-drag-key]')
    const list: CachedTileRect[] = []
    nodes.forEach((node) => {
      const key = node.dataset.dragKey
      const idx = Number(node.dataset.dragIndex)
      if (!key || !Number.isFinite(idx)) return
      list.push({ key, orderIndex: idx, rect: node.getBoundingClientRect() })
    })
    cachedRectsRef.current = list
  }, [])

  const finishTileDrag = useCallback((commit: boolean) => {
    const st = dragRef.current
    dragRef.current = null
    cachedRectsRef.current = []
    setDragUI(null)
    if (!st || !st.active) return

    const shouldSuppressClick =
      !commit || Boolean(st.dropTargetKey && st.dropPosition) || st.maxDist >= DRAG_CLICK_GUARD_MAX_PX
    if (shouldSuppressClick) {
      suppressClickRef.current = true
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current)
      }
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressClickTimerRef.current = null
        suppressClickRef.current = false
      }, 0)
    }

    if (!commit || !st.dropTargetKey || !st.dropPosition) return
    const prevOrder = fullOrderRef.current
    const nextOrder = moveOrderKey(prevOrder, st.item.key, st.dropTargetKey, st.dropPosition)
    if (nextOrder === prevOrder) return
    fullOrderRef.current = nextOrder
    setItemOrder(nextOrder)
    void window.api
      .orbSetMenuOrder(nextOrder)
      .then((fresh) => applySnapshot(fresh, false))
      .catch(() => {
        fullOrderRef.current = prevOrder
        setItemOrder(prevOrder)
      })
  }, [applySnapshot])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || shortcutTarget || renameTarget) return
      if (dragRef.current?.active) {
        if (event.key === 'Escape') {
          event.preventDefault()
          finishTileDrag(false)
        }
        return
      }
      if (contextMenu) {
        if (event.key === 'Escape') {
          event.preventDefault()
          setContextMenu(null)
        } else if (event.key === 'Tab') {
          setContextMenu(null)
        }
        return
      }
      if (view === 'settings') {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          setView('grid')
        }
        return
      }
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return
        if (query.length > 0) {
          event.preventDefault()
          setQuery('')
          searchRef.current?.focus()
          return
        }
        event.preventDefault()
        handleClose()
        return
      }
      if (gridItems.length === 0) return
      if (event.key === 'Enter') {
        const target = event.target as HTMLElement | null
        if (target?.tagName === 'BUTTON' && target.dataset.compositeRow !== 'true') return
        const chosen = gridItems[activeIndex] ?? gridItems[0]
        if (chosen) {
          event.preventDefault()
          handleActivateItem(chosen)
        }
        return
      }
      const inFilledSearch = event.target === searchRef.current && query.length > 0
      if (event.key === 'ArrowRight') {
        if (inFilledSearch) return
        event.preventDefault()
        setKbNavActive(true)
        scrollOnActiveRef.current = true
        setActiveIndex((prev) => Math.min(gridItems.length - 1, prev + 1))
      } else if (event.key === 'ArrowLeft') {
        if (inFilledSearch) return
        event.preventDefault()
        setKbNavActive(true)
        scrollOnActiveRef.current = true
        setActiveIndex((prev) => Math.max(0, prev - 1))
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        setKbNavActive(true)
        scrollOnActiveRef.current = true
        setActiveIndex((prev) => Math.min(gridItems.length - 1, prev + columnCount))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setKbNavActive(true)
        scrollOnActiveRef.current = true
        setActiveIndex((prev) => Math.max(0, prev - columnCount))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeIndex,
    columnCount,
    contextMenu,
    finishTileDrag,
    gridItems,
    handleActivateItem,
    handleClose,
    query.length,
    renameTarget,
    shortcutTarget,
    view
  ])

  // Pointer-based drag-and-drop without auto-scrolling (silky 60/120fps GPU ghost).
  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const st = dragRef.current
      if (!st || st.pointerId !== event.pointerId) return
      if ((event.buttons & 1) === 0) {
        finishTileDrag(false)
        return
      }
      const dist = Math.hypot(event.clientX - st.startX, event.clientY - st.startY)
      if (dist > st.maxDist) st.maxDist = dist
      if (!st.active) {
        if (dist < DRAG_THRESHOLD_PX) {
          st.dragExceedAt = 0
          return
        }
        const now = performance.now()
        if (st.dragExceedAt === 0) {
          st.dragExceedAt = now
        }
        if (dist < DRAG_FAST_THRESHOLD_PX && now - st.dragExceedAt < DRAG_CONFIRM_MS) {
          return
        }
        st.active = true
        setContextMenu(null)
        snapshotTileRects()
        setDragUI({
          item: st.item,
          x: event.clientX - st.offsetX,
          y: event.clientY - st.offsetY,
          width: st.width,
          height: st.height,
          dropTargetKey: null,
          dropPosition: null
        })
      }

      if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${Math.round(event.clientX - st.offsetX)}px, ${Math.round(event.clientY - st.offsetY)}px, 0) scale(1.05)`
      }

      const viewport = listRef.current?.getBoundingClientRect()
      const inListViewport =
        !viewport ||
        (event.clientX >= viewport.left &&
          event.clientX <= viewport.right &&
          event.clientY >= viewport.top &&
          event.clientY <= viewport.bottom)

      let hit: CachedTileRect | null = null
      if (inListViewport) {
        for (const item of cachedRectsRef.current) {
          if (item.key === st.item.key) continue
          const r = item.rect
          if (
            event.clientX >= r.left &&
            event.clientX <= r.right &&
            event.clientY >= r.top &&
            event.clientY <= r.bottom
          ) {
            hit = item
            break
          }
        }
      }

      const nextTargetKey = hit ? hit.key : null
      const nextPos: 'before' | 'after' | null = hit
        ? event.clientX >= hit.rect.left + hit.rect.width / 2
          ? 'after'
          : 'before'
        : null

      let effectiveTarget = nextTargetKey
      let effectivePos = nextPos
      if (hit && nextPos) {
        const from = st.item.orderIndex
        const target = hit.orderIndex
        const insertion = target + (nextPos === 'after' ? 1 : 0) - (from < target ? 1 : 0)
        if (insertion === from) {
          effectiveTarget = null
          effectivePos = null
        }
      }

      if (effectiveTarget !== st.dropTargetKey || effectivePos !== st.dropPosition) {
        st.dropTargetKey = effectiveTarget
        st.dropPosition = effectivePos
        setDragUI((prev) =>
          prev
            ? {
                ...prev,
                x: event.clientX - st.offsetX,
                y: event.clientY - st.offsetY,
                dropTargetKey: effectiveTarget,
                dropPosition: effectivePos
              }
            : null
        )
      }
    }

    const onPointerUp = (event: PointerEvent) => {
      const st = dragRef.current
      if (!st || st.pointerId !== event.pointerId) return
      finishTileDrag(true)
    }

    const onCancelOrBlur = () => {
      if (dragRef.current) finishTileDrag(false)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onCancelOrBlur)
    window.addEventListener('blur', onCancelOrBlur)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onCancelOrBlur)
      window.removeEventListener('blur', onCancelOrBlur)
    }
  }, [finishTileDrag, snapshotTileRects])

  // Main-process driven window move & resize lifecycle
  const stopWindowDrag = useCallback(() => {
    if (!windowDraggingRef.current) return
    windowDraggingRef.current = false
    setWindowDragging(false)
    void window.api.orbMenuDragEnd()
  }, [])

  const stopResize = useCallback(() => {
    if (!resizingRef.current) return
    resizingRef.current = false
    setResizing(false)
    void window.api.orbMenuResizeEnd()
  }, [])

  useEffect(() => {
    const onRelease = () => {
      stopResize()
      stopWindowDrag()
    }
    const onMoveGuard = (event: PointerEvent) => {
      if ((event.buttons & 1) === 0) {
        stopResize()
        stopWindowDrag()
      }
    }
    window.addEventListener('pointermove', onMoveGuard)
    window.addEventListener('pointerup', onRelease)
    window.addEventListener('pointercancel', onRelease)
    window.addEventListener('mouseup', onRelease)
    window.addEventListener('blur', onRelease)
    return () => {
      window.removeEventListener('pointermove', onMoveGuard)
      window.removeEventListener('pointerup', onRelease)
      window.removeEventListener('pointercancel', onRelease)
      window.removeEventListener('mouseup', onRelease)
      window.removeEventListener('blur', onRelease)
    }
  }, [stopResize, stopWindowDrag])

  const beginWindowDrag = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, input')) return
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // non-key panel may reject capture; window listeners still release drag cleanly
    }
    setContextMenu(null)
    windowDraggingRef.current = true
    setWindowDragging(true)
    void window.api.orbMenuDragStart()
  }, [])

  const beginResize = useCallback(
    (edge: OrbMenuResizeEdge) => (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // non-key panel may reject capture; window listeners still release resize cleanly
      }
      setContextMenu(null)
      resizingRef.current = true
      setResizing(true)
      void window.api.orbMenuResizeStart(edge)
    },
    []
  )

  const handleTilePointerDown = useCallback(
    (entry: GridItem) =>
      (event: React.PointerEvent<HTMLButtonElement>) => {
        if (!canDragReorder || event.button !== 0) return
        if (fullOrderRef.current.length < 2) return
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // non-key panel may reject capture; window listeners still finish drag cleanly
        }
        const rect = event.currentTarget.getBoundingClientRect()
        dragRef.current = {
          item: entry,
          startX: event.clientX,
          startY: event.clientY,
          pointerId: event.pointerId,
          active: false,
          dragExceedAt: 0,
          maxDist: 0,
          offsetX: event.clientX - rect.left,
          offsetY: event.clientY - rect.top,
          width: rect.width,
          height: rect.height,
          dropTargetKey: null,
          dropPosition: null
        }
      },
    [canDragReorder]
  )

  const openTileContextMenu = useCallback(
    (item: GridItem) => (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const cardRect = cardRef.current?.getBoundingClientRect()
      if (!cardRect) return
      const menuWidth = 184
      const menuHeight =
        item.kind === 'core'
          ? 76
          : item.kind === 'plugin' && item.plugin.isWebTool
            ? 142
            : 112
      const rawX = event.clientX - cardRect.left
      const rawY = event.clientY - cardRect.top
      const x = Math.max(6, Math.min(rawX, cardRect.width - menuWidth - 6))
      const y = Math.max(6, Math.min(rawY, cardRect.height - menuHeight - 6))
      setContextMenu({ x, y, item })
    },
    []
  )

  const openShortcutForItem = useCallback((item: GridItem) => {
    setContextMenu(null)
    if (item.kind === 'core') {
      setShortcutTarget({
        kind: 'core',
        id: item.id,
        label: item.name,
        currentShortcut: item.shortcut
      })
    } else if (item.kind === 'plugin') {
      setShortcutTarget({
        kind: 'plugin',
        id: item.plugin.id,
        label: item.plugin.name,
        currentShortcut: item.plugin.shortcut
      })
    } else {
      setShortcutTarget({
        kind: 'external',
        id: item.app.id,
        label: item.app.name,
        currentShortcut: item.app.shortcut
      })
    }
  }, [])

  const focusRunning = Boolean(status?.focusActive && !status?.focusPaused)
  const isBusy = Boolean(dragUI || resizing || windowDragging || suppressMotion)
  const totalCount = plugins.length + externalApps.length
  const countTooltip =
    externalApps.length > 0
      ? `${plugins.length} 个插件 · ${externalApps.length} 个系统应用\n拖动顶栏可移动窗口 · 拖动任意图标可自由排序 · 右键设置快捷键`
      : `${plugins.length} 个插件\n拖动顶栏可移动窗口 · 拖动任意图标可自由排序 · 右键设置快捷键`

  return (
    <div
      className="relative h-full w-full p-2 bg-transparent select-none overflow-hidden"
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        ref={cardRef}
        data-busy={isBusy ? 'true' : undefined}
        onClick={() => {
          if (contextMenu) setContextMenu(null)
        }}
        className="mv-orb-menu-card relative h-full w-full rounded-xl border border-separator-strong/90 bg-elevated/95 flex flex-col overflow-hidden"
      >
        {/* Draggable Header */}
        <header
          onPointerDown={beginWindowDrag}
          title="按住空白处可拖动窗口"
          className="h-[34px] px-2.5 flex items-center justify-between gap-1.5 border-b border-separator/80 bg-chrome/70 shrink-0 cursor-grab active:cursor-grabbing"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {view === 'settings' ? (
              <>
                <IconButton
                  size="xs"
                  nativeTooltip
                  label="返回快捷工作台"
                  onClick={() => setView('grid')}
                >
                  <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <span className="text-footnote font-semibold text-primary truncate">
                  快捷面板设置
                </span>
              </>
            ) : (
              <>
                <img
                  src={owlOrbUrl}
                  alt=""
                  draggable={false}
                  className="w-4 h-4 rounded-full object-cover border border-separator shrink-0 pointer-events-none"
                />
                <span className="text-footnote font-semibold text-primary whitespace-nowrap">
                  快捷工作台
                </span>
                <span
                  title={countTooltip}
                  className="text-micro font-medium text-tertiary bg-subtle px-1.5 py-0.5 rounded-full tabular-nums shrink-0"
                >
                  {totalCount} 项
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <IconButton
              size="xs"
              nativeTooltip
              active={view === 'settings'}
              label={view === 'settings' ? '返回工作台' : '设置与系统应用'}
              onClick={() => {
                setContextMenu(null)
                setView((prev) => {
                  const next = prev === 'settings' ? 'grid' : 'settings'
                  if (next === 'settings') setSettingsMounted(true)
                  return next
                })
              }}
            >
              <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="xs"
              nativeTooltip
              label="插件中心"
              onClick={() => handleAction('plugin-center')}
            >
              <Puzzle className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <CloseButton size="xs" label="关闭面板" onClick={handleClose} />
          </div>
        </header>

        {settingsMounted && (
          <div className={view === 'settings' ? 'mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
            <OrbMenuSettingsView
              status={status}
              externalApps={externalApps}
              appIcons={appIcons}
              isMac={isMac}
              onRequestIcon={requestAppIcon}
              onDataUpdated={(fresh) => applySnapshot(fresh, false)}
              onOpenShortcut={setShortcutTarget}
            />
          </div>
        )}
        <div className={view === 'grid' ? 'mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
            {/* Search */}
            <div className="px-2.5 pt-1.5 pb-1 shrink-0">
              <SearchField
                ref={searchRef}
                controlSize="sm"
                value={query}
                onValueChange={setQuery}
                placeholder="搜索笔记、提醒、插件或应用…"
                aria-label="搜索快捷入口、插件或系统应用"
                className="h-7 text-caption"
              />
            </div>

            {/* Scrollable Responsive Tile Grid */}
            <div
              ref={listRef}
              onScroll={() => {
                if (contextMenu) setContextMenu(null)
              }}
              className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-2.5 pt-1 pb-2"
              role="listbox"
              aria-label="快捷入口、插件与系统应用列表"
            >
              {!loaded ? (
                showColdLoading ? (
                  <div className="h-full flex items-center justify-center text-caption text-tertiary">
                    正在加载…
                  </div>
                ) : (
                  <div className="h-full" aria-busy="true" />
                )
              ) : gridItems.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-1.5 text-center px-4">
                  <Puzzle className="w-5 h-5 text-tertiary" strokeWidth={1.75} />
                  <span className="text-caption text-secondary">未找到匹配的入口、插件或应用</span>
                </div>
              ) : (
                <div ref={gridRef} className="mv-orb-menu-grid grid gap-1">
                  {gridItems.map((entry, idx) => {
                    const isActive =
                      !dragUI &&
                      ((kbNavActive && idx === activeIndex) || hoveredKey === entry.key)

                    if (entry.kind === 'core') {
                      const isReminders = entry.key === 'core:reminders'
                      const badgeCount = entry.badgeCount ?? 0
                      const isDraggingThis = dragUI?.item.key === entry.key
                      const isDropBefore =
                        dragUI?.dropTargetKey === entry.key && dragUI.dropPosition === 'before'
                      const isDropAfter =
                        dragUI?.dropTargetKey === entry.key && dragUI.dropPosition === 'after'
                      const tip = `${entry.name}\n${entry.description}${entry.shortcut ? `\n快捷键：${formatShortcut(entry.shortcut, isMac)}` : ''}\n拖动可自由排序 · 右键可设置快捷键`
                      return (
                        <button
                          key={entry.key}
                          ref={(node) => {
                            tileRefs.current[idx] = node
                          }}
                          type="button"
                          data-composite-row="true"
                          data-drag-key={entry.key}
                          data-drag-index={entry.orderIndex}
                          role="option"
                          aria-selected={isActive}
                          title={tip}
                          onMouseEnter={() => {
                            if (!dragUI) {
                              setHoveredKey(entry.key)
                              setActiveIndex(idx)
                            }
                          }}
                          onMouseLeave={() => setHoveredKey(null)}
                          onPointerDown={handleTilePointerDown(entry)}
                          onContextMenu={openTileContextMenu(entry)}
                          onClick={() => {
                            if (suppressClickRef.current) return
                            handleActivateItem(entry)
                          }}
                          className={`group relative aspect-square w-full min-w-0 px-0.5 py-1 rounded-md border flex flex-col items-center justify-center gap-0.5 text-center cursor-pointer outline-none transition-[background-color,border-color,transform] duration-100 active:scale-95 ${
                            isDraggingThis
                              ? 'opacity-30 border-dashed border-accent/50 bg-subtle/60'
                              : isActive
                                ? 'bg-accent-soft/60 border-accent/40'
                                : 'bg-window/90 border-separator-strong/80 hover:bg-subtle/90 hover:border-separator-strong'
                          }`}
                        >
                          {isDropBefore && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-accent"
                            />
                          )}
                          {isDropAfter && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-accent"
                            />
                          )}
                          {isReminders && badgeCount > 0 && (
                            <span
                              aria-label={`${badgeCount} 项提醒已到期`}
                              className="absolute top-0.5 right-0.5 min-w-[13px] h-3 px-0.5 rounded-full bg-danger text-on-danger mv-orb-tile-label font-semibold leading-none flex items-center justify-center tabular-nums"
                            >
                              {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                          )}
                          <span
                            aria-hidden="true"
                            className={`w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden transition-[transform] duration-100 group-hover:scale-105 ${
                              isReminders
                                ? badgeCount > 0
                                  ? 'rounded-md bg-danger-soft text-danger border border-danger/20'
                                  : 'rounded-md bg-warning-soft text-warning border border-warning/20'
                                : 'rounded-full border border-separator bg-elevated'
                            }`}
                          >
                            {isReminders ? (
                              <Bell className="w-3 h-3" strokeWidth={1.75} />
                            ) : (
                              <img
                                src={owlOrbUrl}
                                alt=""
                                draggable={false}
                                className="w-full h-full object-cover scale-125 pointer-events-none"
                              />
                            )}
                          </span>
                          <span className="mv-orb-tile-label font-semibold text-primary line-clamp-2 w-full">
                            {entry.name}
                          </span>
                        </button>
                      )
                    }

                    if (entry.kind === 'external') {
                      const item = entry.app
                      const icon = appIcons[item.path]
                      const isDraggingThis = dragUI?.item.key === entry.key
                      const isDropBefore =
                        dragUI?.dropTargetKey === entry.key && dragUI.dropPosition === 'before'
                      const isDropAfter =
                        dragUI?.dropTargetKey === entry.key && dragUI.dropPosition === 'after'
                      const tip = `${item.name}（系统应用）${item.shortcut ? `\n快捷键：${formatShortcut(item.shortcut, isMac)}` : ''}\n拖动可自由排序 · 右键可设置快捷键或移除`
                      return (
                        <button
                          key={entry.key}
                          ref={(node) => {
                            tileRefs.current[idx] = node
                          }}
                          type="button"
                          data-composite-row="true"
                          data-drag-key={entry.key}
                          data-drag-index={entry.orderIndex}
                          role="option"
                          aria-selected={isActive}
                          title={tip}
                          onMouseEnter={() => {
                            if (!dragUI) {
                              setHoveredKey(entry.key)
                              setActiveIndex(idx)
                            }
                          }}
                          onMouseLeave={() => setHoveredKey(null)}
                          onPointerDown={handleTilePointerDown(entry)}
                          onContextMenu={openTileContextMenu(entry)}
                          onClick={() => {
                            if (suppressClickRef.current) return
                            handleActivateItem(entry)
                          }}
                          className={`group relative aspect-square w-full min-w-0 px-0.5 py-1 rounded-md border flex flex-col items-center justify-center gap-0.5 text-center cursor-pointer outline-none transition-[background-color,border-color,transform] duration-100 active:scale-95 ${
                            isDraggingThis
                              ? 'opacity-30 border-dashed border-accent/50 bg-subtle/60'
                              : isActive
                                ? 'bg-accent-soft/60 border-accent/40'
                                : 'bg-window/80 border-separator/80 hover:bg-subtle/90 hover:border-separator-strong'
                          }`}
                        >
                          {isDropBefore && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-accent"
                            />
                          )}
                          {isDropAfter && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-accent"
                            />
                          )}
                          {item.shortcut && (
                            <Keyboard
                              aria-hidden="true"
                              className="absolute top-0.5 right-0.5 w-2 h-2 text-accent/80"
                              strokeWidth={1.75}
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className="w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden transition-[transform] duration-100 group-hover:scale-105"
                          >
                            {icon ? (
                              <img src={icon} alt="" draggable={false} decoding="sync" className="w-5 h-5 object-contain pointer-events-none" />
                            ) : (
                              <AppWindow className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                            )}
                          </span>
                          <span className="mv-orb-tile-label font-medium text-primary line-clamp-2 w-full">
                            {item.name}
                          </span>
                        </button>
                      )
                    }

                    const item = entry.plugin
                    const isDraggingThis = dragUI?.item.key === entry.key
                    const isDropBefore =
                      dragUI?.dropTargetKey === entry.key && dragUI.dropPosition === 'before'
                    const isDropAfter =
                      dragUI?.dropTargetKey === entry.key && dragUI.dropPosition === 'after'
                    const tip = `${item.fullName}${item.description ? `\n${item.description}` : ''}${item.shortcut ? `\n快捷键：${formatShortcut(item.shortcut, isMac)}` : ''}\n拖动可自由排序 · 右键可${item.isWebTool ? '修改名称、' : ''}设置快捷键或置顶`

                    return (
                      <button
                        key={entry.key}
                        ref={(node) => {
                          tileRefs.current[idx] = node
                        }}
                        type="button"
                        data-composite-row="true"
                        data-drag-key={entry.key}
                        data-drag-index={entry.orderIndex}
                        role="option"
                        aria-selected={isActive}
                        title={tip}
                        onMouseEnter={() => {
                          if (!dragUI) {
                            setHoveredKey(entry.key)
                            setActiveIndex(idx)
                          }
                        }}
                        onMouseLeave={() => setHoveredKey(null)}
                        onPointerDown={handleTilePointerDown(entry)}
                        onContextMenu={openTileContextMenu(entry)}
                        onClick={() => {
                          if (suppressClickRef.current) return
                          handleActivateItem(entry)
                        }}
                        className={`group relative aspect-square w-full min-w-0 px-0.5 py-1 rounded-md border flex flex-col items-center justify-center gap-0.5 text-center cursor-pointer outline-none transition-[background-color,border-color,transform] duration-100 active:scale-95 ${
                          isDraggingThis
                            ? 'opacity-30 border-dashed border-accent/50 bg-subtle/60'
                            : isActive
                              ? 'bg-accent-soft/60 border-accent/40'
                              : 'bg-window/80 border-separator/80 hover:bg-subtle/90 hover:border-separator-strong'
                        }`}
                      >
                        {isDropBefore && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-accent"
                          />
                        )}
                        {isDropAfter && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-accent"
                          />
                        )}
                        {item.pinned && (
                          <Pin
                            aria-hidden="true"
                            className="absolute top-0.5 right-0.5 w-2 h-2 text-tertiary/80"
                            strokeWidth={1.75}
                          />
                        )}
                        <span
                          aria-hidden="true"
                          data-category={item.category}
                          className="mv-orb-plugin-icon w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-[transform] duration-100 group-hover:scale-105"
                        >
                          <PluginIcon icon={item.icon} className="w-3 h-3" colored={false} />
                        </span>
                        <span className="mv-orb-tile-label font-medium text-primary line-clamp-2 w-full">
                          {item.name}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Compact Utility Bar */}
            <footer className="h-[36px] px-2 flex items-center justify-between gap-1 border-t border-separator/80 bg-chrome/70 shrink-0">
              <div className="flex items-center gap-0.5">
                <IconButton
                  size="sm"
                  nativeTooltip
                  label="快速新建待办"
                  onClick={() => handleAction('quick-add')}
                >
                  <ListPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="sm"
                  nativeTooltip
                  label="立即截图"
                  onClick={() => handleAction('capture')}
                >
                  <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="sm"
                  nativeTooltip
                  active={focusRunning}
                  label={
                    focusRunning
                      ? '暂停专注计时'
                      : status?.focusActive
                        ? '继续专注计时'
                        : '开始 25 分钟专注'
                  }
                  onClick={() => handleAction('focus')}
                >
                  {focusRunning ? (
                    <Pause className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </IconButton>
              </div>

              <div className="flex items-center gap-0.5 pr-2">
                <button
                  type="button"
                  data-composite-row="true"
                  title="点击切换悬浮球大小"
                  aria-label={`悬浮球大小 ${status?.size ?? 40} 像素，点击切换`}
                  onClick={() => handleAction('cycle-size')}
                  className="h-6 px-1.5 rounded-md text-micro font-medium text-secondary hover:text-primary hover:bg-subtle tabular-nums cursor-pointer transition-[background-color,color] duration-100"
                >
                  {status?.size ?? 40}px
                </button>
                <button
                  type="button"
                  data-composite-row="true"
                  title="点击切换悬浮球透明度（右键悬浮球可调整或隐藏）"
                  aria-label={`悬浮球透明度 ${Math.round(clampOrbOpacity(status?.opacity) * 100)}%，点击切换`}
                  onClick={() => handleAction('cycle-opacity')}
                  className="h-6 px-1.5 rounded-md text-micro font-medium text-secondary hover:text-primary hover:bg-subtle tabular-nums cursor-pointer transition-[background-color,color] duration-100"
                >
                  {Math.round(clampOrbOpacity(status?.opacity) * 100)}%
                </button>
                <IconButton
                  size="sm"
                  nativeTooltip
                  active={Boolean(status?.autoDockEdge)}
                  aria-pressed={Boolean(status?.autoDockEdge)}
                  label={status?.autoDockEdge ? '关闭贴边自动隐藏' : '开启贴边自动隐藏'}
                  onClick={() => handleAction('toggle-dock')}
                >
                  <Magnet className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            </footer>
        </div>

        {/* Right-click tile context menu */}
        {contextMenu && (
          <div
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(event) => event.stopPropagation()}
            className="absolute z-30 w-[184px] rounded-lg border border-separator-strong bg-elevated shadow-card p-1 flex flex-col gap-0.5"
          >
            <button
              type="button"
              data-composite-row="true"
              role="menuitem"
              onClick={() => handleActivateItem(contextMenu.item)}
              className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
              <span>打开</span>
            </button>
            {contextMenu.item.kind === 'plugin' && contextMenu.item.plugin.isWebTool && (
              <button
                type="button"
                data-composite-row="true"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.item.kind === 'plugin' ? contextMenu.item.plugin : null
                  setContextMenu(null)
                  if (!target) return
                  setRenameTarget({
                    id: target.id,
                    fullName: target.fullName,
                    shortName: target.name
                  })
                }}
                className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                <span>修改名称…</span>
              </button>
            )}
            <button
              type="button"
              data-composite-row="true"
              role="menuitem"
              onClick={() => openShortcutForItem(contextMenu.item)}
              className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Keyboard className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                <span className="truncate">设置快捷键…</span>
              </span>
              {((contextMenu.item.kind === 'core' && contextMenu.item.shortcut) ||
                (contextMenu.item.kind === 'plugin' && contextMenu.item.plugin.shortcut) ||
                (contextMenu.item.kind === 'external' && contextMenu.item.app.shortcut)) && (
                <Kbd
                  keys={
                    contextMenu.item.kind === 'core'
                      ? contextMenu.item.shortcut!
                      : contextMenu.item.kind === 'plugin'
                        ? contextMenu.item.plugin.shortcut!
                        : contextMenu.item.app.shortcut!
                  }
                  isMac={isMac}
                />
              )}
            </button>
            {contextMenu.item.kind === 'plugin' && (
              <button
                type="button"
                data-composite-row="true"
                role="menuitem"
                onClick={() => {
                  const id = contextMenu.item.kind === 'plugin' ? contextMenu.item.plugin.id : ''
                  setContextMenu(null)
                  if (!id) return
                  void window.api
                    .orbTogglePluginPin(id)
                    .then((fresh) => applySnapshot(fresh, false))
                    .catch(() => refreshData())
                }}
                className="h-7 px-2 rounded-md text-caption text-primary hover:bg-subtle flex items-center gap-2 text-left cursor-pointer"
              >
                {contextMenu.item.plugin.pinned ? (
                  <>
                    <PinOff className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                    <span>取消置顶</span>
                  </>
                ) : (
                  <>
                    <Pin className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                    <span>置顶到前面</span>
                  </>
                )}
              </button>
            )}
            {contextMenu.item.kind === 'external' && (
              <button
                type="button"
                data-composite-row="true"
                role="menuitem"
                onClick={() => {
                  const id = contextMenu.item.kind === 'external' ? contextMenu.item.app.id : ''
                  setContextMenu(null)
                  if (!id) return
                  void window.api
                    .orbRemoveExternalApp(id)
                    .then((fresh) => applySnapshot(fresh, false))
                    .catch(() => refreshData())
                }}
                className="h-7 px-2 rounded-md text-caption text-danger hover:bg-danger-soft flex items-center gap-2 text-left cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>从面板移除</span>
              </button>
            )}
          </div>
        )}

        {/* Inline shortcut recorder modal */}
        {shortcutTarget && (
          <OrbShortcutModal
            target={shortcutTarget}
            isMac={isMac}
            onSaved={(fresh) => applySnapshot(fresh, false)}
            onClose={() => setShortcutTarget(null)}
          />
        )}

        {/* Inline web plugin rename modal */}
        {renameTarget && (
          <OrbRenameModal
            target={renameTarget}
            onSaved={(fresh) => applySnapshot(fresh, false)}
            onClose={() => setRenameTarget(null)}
          />
        )}

        {/* Subtle bottom-right resize grip indicator (double-click to reset to 380×380) */}
        <div
          aria-hidden="true"
          title="拖动调整窗口大小（双击恢复默认）"
          onPointerDown={beginResize('se')}
          onDoubleClick={() => void window.api.orbMenuResetSize()}
          className="mv-orb-resize-grip absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize z-20"
        />
      </div>

      {/* 8-direction invisible edge & corner resize hit zones hugging the visible card edge */}
      <div aria-hidden="true" onPointerDown={beginResize('n')} className="absolute top-1 left-4 right-4 h-2 cursor-ns-resize z-10" />
      <div aria-hidden="true" onPointerDown={beginResize('s')} className="absolute bottom-1 left-4 right-4 h-2 cursor-ns-resize z-10" />
      <div aria-hidden="true" onPointerDown={beginResize('w')} className="absolute left-1 top-4 bottom-4 w-2 cursor-ew-resize z-10" />
      <div aria-hidden="true" onPointerDown={beginResize('e')} className="absolute right-1 top-4 bottom-4 w-2 cursor-ew-resize z-10" />
      <div aria-hidden="true" onPointerDown={beginResize('nw')} className="absolute top-1 left-1 w-3.5 h-3.5 cursor-nwse-resize z-20" />
      <div aria-hidden="true" onPointerDown={beginResize('ne')} className="absolute top-1 right-1 w-3.5 h-3.5 cursor-nesw-resize z-20" />
      <div aria-hidden="true" onPointerDown={beginResize('sw')} className="absolute bottom-1 left-1 w-3.5 h-3.5 cursor-nesw-resize z-20" />
      <div
        aria-hidden="true"
        title="拖动调整窗口大小（双击恢复默认）"
        onPointerDown={beginResize('se')}
        onDoubleClick={() => void window.api.orbMenuResetSize()}
        className="absolute bottom-1 right-1 w-4 h-4 cursor-nwse-resize z-20"
      />

      {/* GPU-accelerated floating drag ghost */}
      {dragUI && (
        <div
          ref={ghostRef}
          aria-hidden="true"
          style={{
            width: dragUI.width,
            height: dragUI.height,
            transform: `translate3d(${Math.round(dragUI.x)}px, ${Math.round(dragUI.y)}px, 0) scale(1.05)`
          }}
          className="mv-orb-drag-ghost pointer-events-none fixed left-0 top-0 z-30 px-0.5 py-1 rounded-md border border-accent/60 bg-elevated/95 flex flex-col items-center justify-center gap-0.5 text-center"
        >
          {dragUI.item.kind === 'core' ? (
            <>
              {dragUI.item.key === 'core:reminders' && (dragUI.item.badgeCount ?? 0) > 0 && (
                <span className="absolute top-0.5 right-0.5 min-w-[13px] h-3 px-0.5 rounded-full bg-danger text-on-danger mv-orb-tile-label font-semibold leading-none flex items-center justify-center tabular-nums">
                  {(dragUI.item.badgeCount ?? 0) > 99 ? '99+' : dragUI.item.badgeCount}
                </span>
              )}
              <span
                className={`w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden ${
                  dragUI.item.key === 'core:reminders'
                    ? (dragUI.item.badgeCount ?? 0) > 0
                      ? 'rounded-md bg-danger-soft text-danger border border-danger/20'
                      : 'rounded-md bg-warning-soft text-warning border border-warning/20'
                    : 'rounded-full border border-separator bg-elevated'
                }`}
              >
                {dragUI.item.key === 'core:reminders' ? (
                  <Bell className="w-3 h-3" strokeWidth={1.75} />
                ) : (
                  <img
                    src={owlOrbUrl}
                    alt=""
                    draggable={false}
                    className="w-full h-full object-cover scale-125 pointer-events-none"
                  />
                )}
              </span>
              <span className="mv-orb-tile-label font-semibold text-primary line-clamp-2 w-full">
                {dragUI.item.name}
              </span>
            </>
          ) : dragUI.item.kind === 'plugin' ? (
            <>
              <span
                data-category={dragUI.item.plugin.category}
                className="mv-orb-plugin-icon w-6 h-6 rounded-md flex items-center justify-center shrink-0"
              >
                <PluginIcon icon={dragUI.item.plugin.icon} className="w-3 h-3" colored={false} />
              </span>
              <span className="mv-orb-tile-label font-medium text-primary line-clamp-2 w-full">
                {dragUI.item.plugin.name}
              </span>
            </>
          ) : (
            <>
              <span className="w-6 h-6 flex items-center justify-center shrink-0 overflow-hidden">
                {appIcons[dragUI.item.app.path] ? (
                  <img src={appIcons[dragUI.item.app.path]} alt="" className="w-5 h-5 object-contain" />
                ) : (
                  <AppWindow className="w-3.5 h-3.5 text-secondary" strokeWidth={1.75} />
                )}
              </span>
              <span className="mv-orb-tile-label font-medium text-primary line-clamp-2 w-full">
                {dragUI.item.app.name}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default OrbPluginMenuWindow
