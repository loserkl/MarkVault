// 首页插件工作台：默认两行紧凑展示，固定优先且保留用户排序；支持分类筛选、就地搜索与键盘导航。
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowUpRight,
  Braces,
  Calculator,
  Camera,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Code2,
  Database,
  FileCheck2,
  FileCode2,
  FileDiff,
  FileSearch,
  FileText,
  GitCompare,
  Globe2,
  Hash,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Network,
  Palette,
  Pin,
  Plus,
  Power,
  Puzzle,
  QrCode,
  ScanText,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Table2,
  Terminal,
  Wand2,
  Workflow,
  type LucideIcon
} from 'lucide-react'
import type {
  InstalledPluginRecord,
  PluginBatchAction,
  PluginCategory,
  PluginMove
} from '@shared/types'
import { buildPluginWorkbenchGuide, PLUGIN_WORKBENCH_GUIDE } from '../../data/pageGuides'
import { Button, IconButton, Kbd, SearchField, Skeleton, useDelayedLoading, useToast } from '../../ui'
import { PageGuide, type PageGuideStepAction } from '../../ui/PageGuide'
import { usePluginCustomCategories } from '../../hooks/usePluginCustomCategories'
import { useRunningWebTools } from '../../hooks/useRunningWebTools'
import { usePref } from '../../utils/prefs'
import { PluginBatchActionBar } from '../PluginBatchActionBar'
import { PluginCategoryManagerDialog } from '../PluginCategoryManagerDialog'
import {
  PLUGIN_DRAG_TYPE,
  usePluginCardInteractions,
  usePluginPrewarm,
  type PluginCardActions
} from '../PluginCardInteractions'
import { PluginIcon } from '../PluginIcon'
import './HomePluginBoard.css'

type Category = 'all' | 'pinned' | PluginCategory | `custom:${string}`

const defaultCategories: { value: 'all' | 'pinned' | PluginCategory; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'pinned', label: '已固定' },
  { value: 'developer', label: '开发' },
  { value: 'data', label: '数据' },
  { value: 'text', label: '文本' },
  { value: 'format', label: '效率' }
]

const icons: Record<string, LucideIcon> = {
  'builtin.json-workbench': Braces,
  'builtin.sql-escape': Database,
  'builtin.dev-toolbox': Terminal,
  'builtin.screenshot-pin': Camera,
  'builtin.api-client': Globe2,
  'builtin.sql-workbench': Database,
  'builtin.log-analyzer': FileSearch,
  'builtin.clipboard-history': ClipboardList,
  'builtin.data-converter': Table2,
  'builtin.data-compare': FileDiff,
  'builtin.cron-tool': CalendarClock,
  'builtin.ocr-tool': ScanText,
  'builtin.qr-tool': QrCode,
  'builtin.diagram-tool': Workflow,
  'builtin.command-library': Terminal,
  'builtin.document-diff': FileText,
  'builtin.password-crypto': ShieldCheck,
  'builtin.color-studio': Palette,
  'builtin.text-studio': Wand2,
  'builtin.calc-converter': Calculator,
  'builtin.code-gen': Code2,
  'builtin.image-studio': ImageIcon,
  'builtin.regex-lab': Sparkles,
  'builtin.net-url-studio': Network,
  'builtin.json-extract': Braces,
  'builtin.table-paste': Table2,
  'builtin.image-stitch': Layers,
  'builtin.rich-paste': FileCode2,
  'builtin.text-redact': ShieldAlert,
  'builtin.scratch-note': StickyNote,
  'builtin.text-count': Hash,
  'builtin.list-reconcile': GitCompare,
  'builtin.amount-tax': Calculator,
  'builtin.file-hash': FileCheck2
}

const PAGE_SIZE = 36

function columnsForWidth(width: number): number {
  if (width >= 1320) return 8
  if (width >= 960) return 6
  if (width >= 760) return 5
  if (width >= 580) return 4
  if (width >= 440) return 3
  return 2
}

interface HomePluginBoardProps {
  plugins: InstalledPluginRecord[]
  loading?: boolean
  active?: boolean
  isMac?: boolean
  pluginActions: PluginCardActions
  onOpenPlugin: (pluginId: string) => void
  onOpenPluginCenter: () => void
  onOpenGuide: () => void
  onOpenShortcuts: () => void
  onOpenSettings?: (tab?: 'shortcuts' | 'storage') => void
}

export const HomePluginBoard = memo(function HomePluginBoard({
  plugins,
  loading = false,
  active = true,
  isMac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac'),
  pluginActions,
  onOpenPlugin,
  onOpenPluginCenter,
  onOpenShortcuts,
  onOpenSettings
}: HomePluginBoardProps) {
  const [category, setCategory] = useState<Category>('all')
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [showAll, setShowAll] = usePref('homePluginsExpanded')
  const [closingWebTools, setClosingWebTools] = useState(false)
  const [clearingCaches, setClearingCaches] = useState(false)
  const [page, setPage] = useState(0)
  const [columns, setColumns] = useState(6)
  const [focusPluginId, setFocusPluginId] = useState<string | null>(null)
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false)
  const [categoryManagerTargetId, setCategoryManagerTargetId] = useState<string | null>(null)
  const [categoryManagerFocusPluginId, setCategoryManagerFocusPluginId] = useState<string | null>(null)
  const [dropCategoryId, setDropCategoryId] = useState<string | null>(null)
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const lastClickedIdRef = useRef<string | null>(null)
  const toast = useToast()
  const { customCategories } = usePluginCustomCategories(active)
  const runningWebToolIds = useRunningWebTools(active)
  const searchId = useId()
  const resultsId = useId()
  const sectionRef = useRef<HTMLElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const showSkeleton = useDelayedLoading(loading)
  const { schedulePrewarm, prewarmNow, cancelPrewarm } = usePluginPrewarm(active)
  const workbenchGuide = useMemo(
    () => (isMac ? PLUGIN_WORKBENCH_GUIDE : buildPluginWorkbenchGuide(false)),
    [isMac]
  )

  useEffect(() => {
    const el = sectionRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = (width: number) => {
      if (width > 0) setColumns(columnsForWidth(width))
    }
    update(el.clientWidth)
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) update(entry.contentRect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!searchOpen) return
    const input = document.getElementById(searchId) as HTMLInputElement | null
    input?.focus()
  }, [searchOpen, searchId])

  // Enabled plugins: pinned first, strictly preserving user custom order inside each tier
  const enabled = useMemo(() => {
    const activeList = plugins.filter((plugin) => plugin.enabled)
    const pinnedList = activeList.filter((plugin) => plugin.pinned)
    const unpinnedList = activeList.filter((plugin) => !plugin.pinned)
    return [...pinnedList, ...unpinnedList]
  }, [plugins])

  useEffect(() => {
    if (!category.startsWith('custom:')) return
    const catId = category.slice('custom:'.length)
    if (!customCategories.some((c) => c.id === catId)) {
      setCategory('all')
    }
  }, [category, customCategories])

  const activeCustomCategory = useMemo(() => {
    if (!category.startsWith('custom:')) return null
    const catId = category.slice('custom:'.length)
    return customCategories.find((c) => c.id === catId) ?? null
  }, [category, customCategories])

  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    return enabled.filter(({ manifest, pinned, customCategories: pluginCats }) => {
      if (category === 'pinned' && !pinned) return false
      if (category.startsWith('custom:')) {
        const catId = category.slice('custom:'.length)
        if (!pluginCats?.includes(catId)) return false
      } else if (category !== 'all' && category !== 'pinned' && manifest.category !== category) {
        return false
      }
      return (
        !search ||
        [manifest.name, manifest.shortName, manifest.description, manifest.id].some((value) =>
          value?.toLowerCase().includes(search)
        )
      )
    })
  }, [enabled, category, query])

  const isDefaultCollapsedView = category === 'all' && !query.trim() && !showAll
  const maxCollapsedCount = columns * 2
  const canExpand = isDefaultCollapsedView && filtered.length > maxCollapsedCount
  const canCollapse = category === 'all' && !query.trim() && showAll && filtered.length > maxCollapsedCount

  const effectiveItems = useMemo(
    () => (canExpand ? filtered.slice(0, maxCollapsedCount) : filtered),
    [canExpand, filtered, maxCollapsedCount]
  )

  const pages = Math.max(1, Math.ceil(effectiveItems.length / PAGE_SIZE))
  const visiblePage = Math.min(page, pages - 1)
  const visiblePlugins = effectiveItems.slice(visiblePage * PAGE_SIZE, (visiblePage + 1) * PAGE_SIZE)
  const hasResults = !loading && visiblePlugins.length > 0
  const canOpenFromSearch = hasResults && (Boolean(query.trim()) || visiblePlugins.length === 1)

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedPluginRecords = useMemo(
    () => enabled.filter((p) => selectedIdSet.has(p.manifest.id)),
    [enabled, selectedIdSet]
  )
  const allVisibleSelected =
    visiblePlugins.length > 0 && visiblePlugins.every((p) => selectedIdSet.has(p.manifest.id))

  useEffect(() => {
    if (!active && batchMode) {
      setBatchMode(false)
      setSelectedIds([])
      lastClickedIdRef.current = null
    }
  }, [active, batchMode])

  useEffect(() => {
    const enabledSet = new Set(enabled.map((p) => p.manifest.id))
    setSelectedIds((prev) => {
      const pruned = prev.filter((id) => enabledSet.has(id))
      return pruned.length === prev.length ? prev : pruned
    })
  }, [enabled])

  useEffect(() => {
    if (!batchMode) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [data-portal-menu="true"]')) return
      if (event.key === 'Escape') {
        setBatchMode(false)
        setSelectedIds([])
        lastClickedIdRef.current = null
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [batchMode])

  const exitBatchMode = () => {
    setBatchMode(false)
    setSelectedIds([])
    lastClickedIdRef.current = null
  }

  const toggleSelectPlugin = (pluginId: string, shiftKey: boolean) => {
    const orderedIds = visiblePlugins.map((p) => p.manifest.id)
    if (shiftKey && lastClickedIdRef.current && orderedIds.includes(lastClickedIdRef.current)) {
      const start = orderedIds.indexOf(lastClickedIdRef.current)
      const end = orderedIds.indexOf(pluginId)
      if (start >= 0 && end >= 0) {
        const [lo, hi] = start < end ? [start, end] : [end, start]
        const range = orderedIds.slice(lo, hi + 1)
        setSelectedIds((prev) => Array.from(new Set([...prev, ...range])))
        lastClickedIdRef.current = pluginId
        return
      }
    }
    setSelectedIds((prev) =>
      prev.includes(pluginId) ? prev.filter((id) => id !== pluginId) : [...prev, pluginId]
    )
    lastClickedIdRef.current = pluginId
  }

  const toggleSelectAllVisible = () => {
    const visibleIds = visiblePlugins.map((p) => p.manifest.id)
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds)
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)))
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])))
    }
  }

  const runBatchAction = async (action: PluginBatchAction) => {
    if (selectedIds.length === 0 || batchBusy) return
    setBatchBusy(true)
    try {
      const res = pluginActions.onBatchPluginAction
        ? await pluginActions.onBatchPluginAction(selectedIds, action)
        : await window.api.batchPluginAction(selectedIds, action)
      if (!res) return
      if (action.type === 'disable' || action.type === 'uninstall') {
        setSelectedIds([])
      }
      if (res.affected === 0) {
        toast({
          kind: 'info',
          message:
            action.type === 'uninstall' ? '所选插件均为内置插件，无法卸载' : '所选插件无需变更'
        })
        return
      }
      const messageMap: Record<PluginBatchAction['type'], string> = {
        pin: `已批量固定 ${res.affected} 个插件`,
        unpin: `已批量取消固定 ${res.affected} 个插件`,
        enable: `已批量启用 ${res.affected} 个插件`,
        disable: `已批量停用 ${res.affected} 个插件`,
        uninstall: `已批量卸载 ${res.affected} 个插件${res.skipped > 0 ? `（跳过 ${res.skipped} 个内置插件）` : ''}`,
        'set-repeat-behavior':
          action.type === 'set-repeat-behavior'
            ? `已将 ${res.affected} 个插件设为二次按快捷键${action.behavior === 'minimize' ? '最小化窗口' : '关闭插件'}`
            : '',
        'add-category': `已将 ${res.affected} 个插件加入所选分类`,
        'remove-category': `已将 ${res.affected} 个插件移出所选分类`
      }
      toast({ kind: 'success', message: messageMap[action.type] })
    } catch (err) {
      toast({ kind: 'error', message: err instanceof Error ? err.message : '批量操作失败' })
    } finally {
      setBatchBusy(false)
    }
  }

  const movePlugin = async (move: PluginMove) => {
    const moved = await pluginActions.onMovePlugin(move)
    if (moved) setFocusPluginId(move.id)
    return moved
  }
  const handleDestroyWebTool = async (id: string, name: string) => {
    try {
      const closed = await window.api?.destroyWebTool?.(id)
      if (closed) {
        toast({ kind: 'success', message: `已关闭「${name}」并释放内存` })
      }
    } catch {
      toast({ kind: 'error', message: '关闭网页失败' })
    }
  }

  const handleOpenCreatePlugin = (mode: 'web-tool' | 'local-html') => {
    const directive = mode === 'web-tool' ? '__create_web_tool__' : '__create_local_html__'
    void window.api?.openPluginWindow?.('center', { initialText: directive })
  }

  const handleCloseAllWebTools = async () => {
    if (closingWebTools) return
    setClosingWebTools(true)
    try {
      const closed = (await window.api?.destroyAllWebTools?.()) ?? 0
      if (closed > 0) {
        toast({ kind: 'success', message: `已关闭 ${closed} 个后台在线 Web 并释放内存` })
      } else {
        toast({ kind: 'info', message: '当前没有后台运行中的在线 Web' })
      }
    } catch {
      toast({ kind: 'error', message: '关闭在线 Web 失败' })
    } finally {
      setClosingWebTools(false)
    }
  }

  const handleClearIdleCaches = async () => {
    if (clearingCaches) return
    setClearingCaches(true)
    try {
      await window.api?.clearMemoryCaches?.()
      toast({ kind: 'success', message: '已回收后台空闲插件进程与缓存' })
    } catch {
      toast({ kind: 'error', message: '回收后台缓存失败' })
    } finally {
      setClearingCaches(false)
    }
  }

  const workbenchGuideActions: Readonly<Partial<Record<number, readonly PageGuideStepAction[]>>> = {
    ...(onOpenSettings
      ? {
          0: [
            {
              label: '去快捷键设置',
              icon: <Keyboard size={12} strokeWidth={1.75} />,
              onClick: () => onOpenSettings('shortcuts')
            }
          ],
          1: [
            {
              label: '全局热键设置',
              icon: <Keyboard size={12} strokeWidth={1.75} />,
              onClick: () => onOpenSettings('shortcuts')
            }
          ]
        }
      : {}),
    2: [
      {
        label: '立即接入在线 Web',
        icon: <Globe2 size={12} strokeWidth={1.75} />,
        onClick: () => handleOpenCreatePlugin('web-tool')
      }
    ],
    3: [
      {
        label: '立即接入本地 HTML',
        icon: <FileCode2 size={12} strokeWidth={1.75} />,
        onClick: () => handleOpenCreatePlugin('local-html')
      }
    ],
    4: [
      ...(runningWebToolIds.size > 0
        ? [
            {
              label: `关闭后台在线 Web（${runningWebToolIds.size}）`,
              icon: <Power size={12} strokeWidth={1.75} />,
              variant: 'danger' as const,
              loading: closingWebTools,
              disabled: clearingCaches,
              closeOnClick: false,
              onClick: () => void handleCloseAllWebTools()
            }
          ]
        : []),
      {
        label: '回收空闲后台进程',
        loading: clearingCaches,
        disabled: closingWebTools,
        closeOnClick: false,
        onClick: () => void handleClearIdleCaches()
      },
      ...(onOpenSettings
        ? [
            {
              label: '去内存管理设置',
              onClick: () => onOpenSettings('storage')
            }
          ]
        : [])
    ]
  }

  const handleOpenCategoryManager = (pluginId?: string, catId?: string | null) => {
    setCategoryManagerFocusPluginId(pluginId ?? null)
    setCategoryManagerTargetId(catId ?? activeCustomCategory?.id ?? null)
    setCategoryManagerOpen(true)
  }

  const handleDropPluginOnCustomCategory = async (
    event: React.DragEvent<HTMLButtonElement>,
    catId: string,
    catName: string
  ) => {
    event.preventDefault()
    event.stopPropagation()
    setDropCategoryId(null)
    const pluginId = event.dataTransfer.getData(PLUGIN_DRAG_TYPE)
    if (!pluginId) return
    const target = plugins.find((p) => p.manifest.id === pluginId)
    if (!target) return
    if (target.customCategories?.includes(catId)) {
      toast({ kind: 'info', message: `「${target.manifest.shortName || target.manifest.name}」已在「${catName}」中` })
      return
    }
    const nextCats = [...new Set([...(target.customCategories ?? []), catId])]
    if (pluginActions.onSetPluginCustomCategories) {
      await pluginActions.onSetPluginCustomCategories(pluginId, nextCats)
    } else {
      await window.api.setPluginCustomCategories(pluginId, nextCats)
    }
    toast({
      kind: 'success',
      message: `已将「${target.manifest.shortName || target.manifest.name}」加入「${catName}」`
    })
  }

  const { cardProps, closeMenu, menu } = usePluginCardInteractions<HTMLButtonElement>({
    ...pluginActions,
    plugins: filtered,
    active: active && hasResults && !batchMode,
    canDrag: !batchMode && visiblePlugins.length > 1,
    onOpenPlugin,
    onMovePlugin: movePlugin,
    customCategories,
    onManageCategories: (pluginId) => handleOpenCategoryManager(pluginId),
    runningWebToolIds,
    onDestroyWebTool: handleDestroyWebTool
  })

  useLayoutEffect(() => {
    if (!focusPluginId) return
    const index = filtered.findIndex(({ manifest }) => manifest.id === focusPluginId)
    if (active && index >= 0 && canExpand && index >= maxCollapsedCount) {
      setShowAll(true)
      return
    }
    const targetPage = Math.floor(index / PAGE_SIZE)
    if (active && index >= 0 && targetPage !== visiblePage) {
      setPage(targetPage)
      return
    }
    if (active && index >= 0) {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-plugin-id="${CSS.escape(focusPluginId)}"]`)?.focus()
    }
    setFocusPluginId(null)
  }, [active, filtered, focusPluginId, visiblePage, canExpand, maxCollapsedCount])

  const searchKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (query.trim()) {
        setQuery('')
        setPage(0)
      } else {
        setSearchOpen(false)
        requestAnimationFrame(() => searchToggleRef.current?.focus())
      }
      return
    }
    if (!hasResults) return
    if (event.key === 'Enter' && canOpenFromSearch) {
      event.preventDefault()
      onOpenPlugin(visiblePlugins[0].manifest.id)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const buttons = gridRef.current?.querySelectorAll('button')
      if (buttons) buttons[event.key === 'ArrowDown' ? 0 : buttons.length - 1]?.focus()
    }
  }

  const gridKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const grid = event.currentTarget
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (searchOpen) {
        document.getElementById(searchId)?.focus()
      } else {
        searchToggleRef.current?.focus()
      }
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(grid.querySelectorAll('button'))
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return
    event.preventDefault()
    const computedCols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length)
    const offsets: Record<string, number> = {
      ArrowUp: -computedCols,
      ArrowDown: computedCols,
      ArrowLeft: -1,
      ArrowRight: 1,
      Home: -current,
      End: buttons.length - 1 - current
    }
    const next = current + offsets[event.key]
    if (next >= 0 && next < buttons.length) buttons[next].focus()
    else if (event.key === 'ArrowUp' && searchOpen) document.getElementById(searchId)?.focus()
  }

  return (
    <section ref={sectionRef} className="mv-home-plugins" aria-label="插件工作台">
      <div className="mv-home-plugins-top">
        <div className="mv-home-plugins-brand">
          <Puzzle size={16} strokeWidth={1.75} className="text-secondary shrink-0" aria-hidden="true" />
          <h2 className="mv-home-plugins-title">插件工作台</h2>
        </div>

        <div className="mv-home-plugin-actions">
          {searchOpen ? (
            <div
              className="mv-home-plugin-search"
              data-key-hint={hasResults ? (canOpenFromSearch ? 'open' : 'browse') : undefined}
              data-has-query={Boolean(query)}
            >
              <SearchField
                id={searchId}
                value={query}
                aria-label="搜索插件"
                aria-controls={hasResults ? resultsId : undefined}
                aria-describedby={`${searchId}-hint`}
                placeholder="找工具…"
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                onValueChange={(value) => {
                  setQuery(value)
                  setPage(0)
                }}
                onKeyDown={searchKeys}
              />
              <p id={`${searchId}-hint`} className="sr-only">
                按向下键浏览，搜索后按回车打开第一项，按 Esc 清空并关闭。
              </p>
              {hasResults && (
                <span className="mv-home-plugin-search-keys" aria-hidden="true">
                  <Kbd keys={canOpenFromSearch ? 'Enter' : '↓'} />
                </span>
              )}
            </div>
          ) : (
            <Button
              ref={searchToggleRef}
              variant="plain"
              size="sm"
              aria-label="搜索插件"
              icon={<Search size={14} strokeWidth={1.75} />}
              onClick={() => setSearchOpen(true)}
            >
              找工具
            </Button>
          )}
          {enabled.length > 0 && (
            <Button
              variant={batchMode ? 'primary' : 'plain'}
              size="sm"
              aria-label="批量管理插件"
              aria-pressed={batchMode}
              icon={<CheckSquare size={14} strokeWidth={1.75} />}
              onClick={() => {
                if (batchMode) exitBatchMode()
                else {
                  closeMenu()
                  setBatchMode(true)
                }
              }}
            >
              <span>{batchMode ? `批量 (${selectedIds.length})` : '批量'}</span>
            </Button>
          )}
          <Button
            variant="plain"
            size="sm"
            title="快捷键"
            aria-label="快捷键"
            className="mv-home-plugin-help"
            icon={<Keyboard size={14} strokeWidth={1.75} />}
            data-guide-target="home-shortcuts"
            onClick={onOpenShortcuts}
          >
            <span>快捷键</span>
          </Button>
          <PageGuide
            guide={workbenchGuide}
            stepActions={workbenchGuideActions}
            active={active}
            size="sm"
            text="操作指引"
            className="mv-home-plugin-help"
          />
          <Button
            variant="plain"
            size="sm"
            className="mv-home-plugin-help"
            data-guide-target="home-plugin-create"
            icon={<Sparkles size={14} strokeWidth={1.75} className="text-accent" aria-hidden="true" />}
            onClick={() => {
              void window.api?.openPluginWindow?.('center', { initialText: '__ai_builder__' })
            }}
          >
            <span>制作工具</span>
          </Button>
          <Button
            variant="link"
            size="sm"
            className="mv-home-plugin-center h-7 px-1.5 -mr-1.5 gap-1"
            data-guide-target="home-plugin-center"
            onClick={onOpenPluginCenter}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') {
                schedulePrewarm('__plugin-center__')
              }
            }}
            onPointerDown={(event) => {
              if (event.button === 0) {
                prewarmNow('__plugin-center__')
              }
            }}
            onPointerLeave={cancelPrewarm}
          >
            插件中心 <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {enabled.length > 0 && (
        <div className="mv-home-plugins-controls">
          <div
            data-guide-target="home-plugin-categories"
            className="mv-home-plugins-categories"
            role="group"
            aria-label="插件分类"
          >
            {defaultCategories.map((item) => (
              <button
                type="button"
                key={item.value}
                data-composite-row
                className="mv-home-plugin-filter mv-keyboard-focus"
                aria-pressed={category === item.value}
                onClick={() => {
                  setCategory(item.value)
                  setPage(0)
                }}
              >
                <span>{item.label}</span>
              </button>
            ))}
            {customCategories.map((cat) => {
              const value = `custom:${cat.id}` as const
              return (
                <button
                  type="button"
                  key={cat.id}
                  data-composite-row
                  data-custom-category-id={cat.id}
                  data-category-drop={dropCategoryId === cat.id ? 'true' : undefined}
                  title={`自定义分类「${cat.name}」（可拖入插件卡片归类，右键管理）`}
                  className="mv-home-plugin-filter mv-keyboard-focus"
                  aria-pressed={category === value}
                  onClick={() => {
                    setCategory(value)
                    setPage(0)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    handleOpenCategoryManager(undefined, cat.id)
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(PLUGIN_DRAG_TYPE)) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'copy'
                    if (dropCategoryId !== cat.id) setDropCategoryId(cat.id)
                  }}
                  onDragLeave={() => {
                    if (dropCategoryId === cat.id) setDropCategoryId(null)
                  }}
                  onDrop={(e) => void handleDropPluginOnCustomCategory(e, cat.id, cat.name)}
                >
                  <span>{cat.name}</span>
                </button>
              )
            })}
            <button
              type="button"
              className="mv-home-plugin-filter-manage mv-keyboard-focus"
              aria-label="管理自定义分类"
              title="新建或管理自定义分类"
              onClick={() => handleOpenCategoryManager()}
            >
              <Plus size={12} strokeWidth={2} aria-hidden="true" />
              <span>{customCategories.length > 0 ? '管理' : '自定义分类'}</span>
            </button>
          </div>
          {!loading && (
            query.trim() || category !== 'all' ? (
              <output className="mv-home-plugin-count" aria-live="polite">
                {filtered.length} 个工具
              </output>
            ) : (
              <span className="mv-home-plugin-count hidden sm:inline">拖动排序 · 右键管理</span>
            )
          )}
        </div>
      )}

      {batchMode && enabled.length > 0 && (
        <PluginBatchActionBar
          className="mb-2.5"
          selectedPlugins={selectedPluginRecords}
          totalVisibleCount={visiblePlugins.length}
          allVisibleSelected={allVisibleSelected}
          customCategories={customCategories}
          activeCustomCategory={activeCustomCategory}
          busy={batchBusy}
          onToggleSelectAll={toggleSelectAllVisible}
          onBatchAction={runBatchAction}
          onManageCategories={() => handleOpenCategoryManager()}
          onExit={exitBatchMode}
        />
      )}

      {loading ? (
        showSkeleton ? (
          <div className="mv-home-plugin-grid" aria-busy="true">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="mv-home-plugin-card">
                <Skeleton className="h-7 w-7 shrink-0 rounded-md" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </div>
        ) : (
          <div className="mv-home-plugin-grid min-h-[120px]" aria-busy="true" />
        )
      ) : visiblePlugins.length > 0 ? (
        <>
          <div
            id={resultsId}
            ref={gridRef}
            className="mv-home-plugin-grid"
            onKeyDown={gridKeys}
          >
            {visiblePlugins.map(({ manifest, pinned }) => {
              const Icon = icons[manifest.id]
              const displayName = manifest.shortName || manifest.name
              const isWebRunning = manifest.kind === 'web-tool' && runningWebToolIds.has(manifest.id)
              const isSelected = batchMode && selectedIdSet.has(manifest.id)
              const actionHint = batchMode
                ? '点击勾选或取消勾选（支持 Shift 连选）'
                : isWebRunning
                  ? '运行中 · 右键可彻底关闭释放内存'
                  : '拖动排序 · 右键固定或设快捷键 · Cmd/Ctrl+点击批量选择'
              return (
                <button
                  type="button"
                  key={manifest.id}
                  data-composite-row
                  data-web-running={isWebRunning ? 'true' : undefined}
                  data-batch-selected={isSelected ? 'true' : undefined}
                  className="mv-home-plugin-card mv-keyboard-focus group"
                  {...cardProps(manifest.id)}
                  data-plugin-category={manifest.category}
                  title={
                    manifest.description
                      ? `${manifest.name}\n${manifest.description}\n${actionHint}`
                      : `${manifest.name}\n${actionHint}`
                  }
                  aria-label={batchMode ? `${isSelected ? '取消选择' : '选择'}插件 ${manifest.name}` : `打开插件 ${manifest.name}`}
                  aria-pressed={batchMode ? isSelected : undefined}
                  onClick={(event) => {
                    closeMenu()
                    if (batchMode || event.metaKey || event.ctrlKey) {
                      if (!batchMode) setBatchMode(true)
                      toggleSelectPlugin(manifest.id, event.shiftKey)
                      return
                    }
                    onOpenPlugin(manifest.id)
                  }}
                >
                  {batchMode && (
                    <span className="mv-home-plugin-batch-check" aria-hidden="true">
                      {isSelected && <Check size={11} strokeWidth={2} />}
                    </span>
                  )}
                  <span className="mv-home-plugin-icon" data-category={manifest.category} aria-hidden="true">
                    {Icon ? (
                      <Icon size={16} strokeWidth={1.75} />
                    ) : (
                      <PluginIcon icon={manifest.icon} className="w-4 h-4" colored={false} />
                    )}
                  </span>
                  <span className="mv-home-plugin-name">{displayName}</span>
                  {isWebRunning && (
                    <span
                      className="mv-home-plugin-running-dot"
                      title="后台运行中（右键可彻底关闭释放内存）"
                      aria-label="后台运行中"
                    />
                  )}
                  {pinned && (
                    <Pin size={11} strokeWidth={1.75} className="mv-home-plugin-pin" aria-hidden="true" />
                  )}
                </button>
              )
            })}
          </div>

          {(canExpand || canCollapse) && (
            <div className="mv-home-plugins-expand-row">
              <Button
                variant="plain"
                size="xs"
                onClick={() => {
                  setShowAll((v) => !v)
                  setPage(0)
                }}
              >
                {canExpand ? `展开全部（${filtered.length}）` : '收起'}
                <ChevronDown
                  size={13}
                  strokeWidth={1.75}
                  className={`transition-transform duration-[var(--mv-dur-fast)] ${canCollapse ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </Button>
            </div>
          )}
        </>
      ) : enabled.length === 0 ? (
        <div className="mv-home-plugins-empty-bar">
          <span className="text-footnote text-tertiary">还没有启用工具</span>
          <Button variant="link" size="sm" className="h-7 px-1.5 -ml-1.5 gap-1" onClick={onOpenPluginCenter}>
            打开插件中心
          </Button>
        </div>
      ) : (
        <div className="mv-home-plugins-empty">
          <Puzzle size={18} strokeWidth={1.75} aria-hidden="true" />
          <p>
            {activeCustomCategory && !query.trim()
              ? `分类「${activeCustomCategory.name}」还没有工具`
              : category === 'pinned' && !query.trim()
                ? '暂无已固定的工具'
                : '没有匹配的工具'}
          </p>
          {activeCustomCategory && !query.trim() && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleOpenCategoryManager(undefined, activeCustomCategory.id)}
            >
              添加工具到此分类
            </Button>
          )}
          <Button
            variant="plain"
            size="sm"
            onClick={() => {
              setQuery('')
              setCategory('all')
              setPage(0)
            }}
          >
            显示全部
          </Button>
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-end gap-1.5 text-caption text-secondary mt-2 tabular-nums">
          <span className="mr-0.5">
            {visiblePage + 1}/{pages}
          </span>
          <IconButton
            size="xs"
            label="上一页插件"
            disabled={visiblePage === 0}
            onClick={() => setPage(visiblePage - 1)}
          >
            <ChevronLeft size={14} strokeWidth={1.75} />
          </IconButton>
          <IconButton
            size="xs"
            label="下一页插件"
            disabled={visiblePage === pages - 1}
            onClick={() => setPage(visiblePage + 1)}
          >
            <ChevronRight size={14} strokeWidth={1.75} />
          </IconButton>
        </div>
      )}

      {menu}
      <PluginCategoryManagerDialog
        open={categoryManagerOpen}
        categories={customCategories}
        plugins={plugins}
        initialCategoryId={categoryManagerTargetId}
        focusPluginId={categoryManagerFocusPluginId}
        onClose={() => setCategoryManagerOpen(false)}
        onSelectCategory={(catId) => {
          setCategory(`custom:${catId}`)
          setPage(0)
        }}
      />
    </section>
  )
})
