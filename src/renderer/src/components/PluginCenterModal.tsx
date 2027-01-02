import { PLUGIN_CENTER_GUIDES } from '../data/pageGuides'
import React, { useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronDown,
  Download,
  FileCode2,
  FolderOpen,
  Globe,
  House,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Puzzle,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import type {
  InstalledPluginRecord,
  LocalHtmlTargetResolution,
  PluginBatchAction,
  PluginCustomCategory,
  PluginIconName,
  PluginManifest,
  PluginRegistrySource,
  PluginTransformStep,
  PluginUsageSnapshot
} from '@shared/types'
import { formatLocalHtmlDisplayPath, isLocalHtmlFileUrl } from '@shared/localHtmlUrl'
import {
  Button,
  Checkbox,
  EmptyState,
  FilterChip,
  hasOpenPortalMenu,
  IconButton,
  isPageGuideTourOpen,
  Kbd,
  MenuItem,
  MenuSeparator,
  PluginSheet,
  PortalMenu,
  SatinCollapse,
  SearchField,
  SegmentedControl,
  Select,
  StandalonePluginContext,
  Switch
} from '../ui'
import { OFFICIAL_PLUGIN_CATALOG, OPTIONAL_WORKBENCH_CATALOG } from '../utils/officialPluginCatalog'
import { registerMemoryCache } from '../utils/cacheRegistry'
import { usePluginCustomCategories } from '../hooks/usePluginCustomCategories'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../hooks/useHotkeys'
import { useRunningWebTools } from '../hooks/useRunningWebTools'
import { PluginBatchActionBar } from './PluginBatchActionBar'
import { PluginCategoryManagerDialog } from './PluginCategoryManagerDialog'
import { usePluginCardInteractions, type PluginCardActions } from './PluginCardInteractions'
import { PluginIcon } from './PluginIcon'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { SplitPane } from './workbench/SplitPane'

const AiPluginBuilderPanel = React.lazy(() =>
  import('./ai/AiPluginBuilderPanel').then((m) => ({ default: m.AiPluginBuilderPanel }))
)

type CenterTab = 'installed' | 'catalog' | 'create'
type InstalledFilter =
  | 'all'
  | 'pinned'
  | 'developer'
  | 'data'
  | 'text'
  | 'format'
  | 'external'
  | `custom:${string}`
type CatalogFilter = 'all' | 'ai' | 'developer' | 'data' | 'text' | 'format' | 'web' | 'remote'
type CreateMode = 'ai-builder' | 'transform' | 'web-tool' | 'local-html'

interface PluginCenterModalProps extends PluginCardActions {
  open: boolean
  isMac: boolean
  plugins: InstalledPluginRecord[]
  initialCustomCategories?: PluginCustomCategory[]
  onClose: () => void
  onOpenHome?: () => void
  onOpenPlugin: (pluginId: string) => void
  onInstallFromFile: () => Promise<void>
  onInstallFromUrl: (url: string) => Promise<boolean>
  onInstallManifest: (manifest: PluginManifest) => Promise<boolean | void>
  onInstallAiHtmlApp?: (manifest: PluginManifest, htmlSource: string) => Promise<boolean | void>
  initialBuilderDirective?: string | null
  onConsumeBuilderDirective?: () => void
  onResolveOfficialUpdate?: (
    pluginId: string,
    choice: 'keep-custom' | 'install-copy' | 'replace-official'
  ) => Promise<void>
  onUninstallPlugin: (pluginId: string) => Promise<void>
  onExportPlugin: (pluginId: string) => Promise<void>
  onOpenPluginsDir: () => Promise<void>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

export function renderPluginIcon(icon: PluginIconName, className = 'w-4 h-4'): React.ReactNode {
  return <PluginIcon icon={icon} className={className} colored={false} />
}

function getKindBadge(rec: PluginManifest, builtin = false): { label: string; cls: string } {
  if (builtin) return { label: '核心内置', cls: 'bg-subtle text-secondary' }
  if (rec.kind === 'builtin-ui') return { label: '官方工具', cls: 'bg-subtle text-secondary' }
  if (rec.kind === 'ai-tool') return { label: 'AI 扩展', cls: 'bg-accent-soft text-accent' }
  if (rec.kind === 'web-tool') {
    if (rec.aiAppGenerated) {
      return { label: 'AI 扩展', cls: 'bg-accent-soft text-accent' }
    }
    return isLocalHtmlFileUrl(rec.webUrl)
      ? { label: '本地 HTML', cls: 'bg-accent-soft text-accent' }
      : { label: '在线 Web 插件', cls: 'bg-warning-soft text-warning' }
  }
  if (rec.kind === 'script') {
    return {
      label: 'Boop / JS 沙箱',
      cls: 'bg-important-soft text-important'
    }
  }
  return { label: '流水线插件', cls: 'bg-success-soft text-success' }
}

const DEFAULT_CUSTOM_STEPS = JSON.stringify(
  [
    { op: 'trimLines' },
    { op: 'filterEmptyLines' },
    { op: 'dedupeLines' },
    { op: 'sqlEscapeQuotes', style: 'double' },
    { op: 'wrapEachLine', prefix: "'", suffix: "'" },
    { op: 'joinLines', separator: ', ', chunkPrefix: '(', chunkSuffix: ')' }
  ],
  null,
  2
)

const CUSTOM_TEMPLATES: Array<{
  label: string
  name: string
  shortName: string
  desc: string
  sample: string
  outputLang: string
  steps: PluginTransformStep[]
}> = [
  {
    label: 'Excel 列转 SQL IN',
    name: '自定义 SQL IN 模板',
    shortName: '自定义IN',
    desc: '去重、转义单引号并拼接为 SQL IN (...)',
    sample: "SO001\nSO002\nO'Brien\nSO001",
    outputLang: 'sql',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'dedupeLines' },
      { op: 'sqlEscapeQuotes', style: 'double' },
      { op: 'wrapEachLine', prefix: "'", suffix: "'" },
      { op: 'joinLines', separator: ', ', chunkPrefix: '(', chunkSuffix: ')' }
    ]
  },
  {
    label: '正则批量替换',
    name: '正则批量清洗',
    shortName: '正则清洗',
    desc: '按正则提取或替换文本内容',
    sample: 'ORDER:2026001\nORDER:2026002',
    outputLang: 'text',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'regexReplace', pattern: '^ORDER:', flags: 'gm', replacement: 'SO-' }
    ]
  },
  {
    label: 'SQL 模糊 OR 拼接',
    name: '多单号 LIKE OR 拼接',
    shortName: 'LIKE OR',
    desc: '把多行关键词转为 bill_no LIKE ... OR ...',
    sample: 'K3_001\nK3_002\nK3_003',
    outputLang: 'sql',
    steps: [
      { op: 'trimLines' },
      { op: 'filterEmptyLines' },
      { op: 'dedupeLines' },
      { op: 'sqlEscapeQuotes', style: 'double' },
      { op: 'wrapEachLine', prefix: "bill_no LIKE '%", suffix: "%'" },
      { op: 'joinLines', separator: '\n  OR ', chunkPrefix: 'WHERE (\n  ', chunkSuffix: '\n)' }
    ]
  }
]

type RemotePluginEntry = { sourceName: string; manifest: PluginManifest }
const REGISTRY_CACHE_TTL_MS = 5 * 60_000
let cachedRemoteRegistriesKey = ''
let cachedRemoteRegistriesAt = 0
let cachedRemotePlugins: RemotePluginEntry[] = []

registerMemoryCache({
  id: 'plugin-registry',
  label: '远程插件市场缓存',
  getStats: () => ({
    entries: cachedRemotePlugins.length,
    approxBytes: cachedRemotePlugins.length * 1024
  }),
  trim: (mode) => {
    if (mode === 'deep' || Date.now() - cachedRemoteRegistriesAt >= REGISTRY_CACHE_TTL_MS) {
      cachedRemoteRegistriesKey = ''
      cachedRemoteRegistriesAt = 0
      cachedRemotePlugins = []
    }
  }
})

export const PluginCenterModal: React.FC<PluginCenterModalProps> = ({
  open,
  isMac,
  plugins,
  initialCustomCategories,
  onClose,
  onOpenHome,
  onOpenPlugin,
  onToggleEnabled,
  onTogglePinned,
  onSetRepeatShortcutBehavior,
  onSetPluginCustomCategories,
  onMovePlugin,
  onInstallFromFile,
  onInstallFromUrl,
  onInstallManifest,
  onInstallAiHtmlApp,
  initialBuilderDirective,
  onConsumeBuilderDirective,
  onResolveOfficialUpdate,
  onUninstallPlugin,
  onBatchPluginAction,
  onExportPlugin,
  onOpenPluginsDir,
  onToast
}) => {
  const [tab, setTab] = useState<CenterTab>('installed')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [installedSearch, setInstalledSearch] = useState('')
  const [installedFilter, setInstalledFilter] = useState<InstalledFilter>('all')
  const [openCounts, setOpenCounts] = useState<PluginUsageSnapshot['openCounts']>({})
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false)
  const [categoryManagerPluginId, setCategoryManagerPluginId] = useState<string | null>(null)
  const [categoryManagerCatId, setCategoryManagerCatId] = useState<string | null>(null)
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [urlInstallerOpen, setUrlInstallerOpen] = useState(false)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const toolbarScrolledRef = useRef(false)
  const updateToolbarScrolled = useCallback((scrollTop: number) => {
    const next = scrollTop > 4
    if (toolbarScrolledRef.current === next) return
    toolbarScrolledRef.current = next
    const el = toolbarRef.current
    if (!el) return
    if (next) el.dataset.scrolled = 'true'
    else delete el.dataset.scrolled
  }, [])
  useEffect(() => {
    toolbarScrolledRef.current = false
    if (toolbarRef.current) delete toolbarRef.current.dataset.scrolled
  }, [tab])
  const [customPreview, setCustomPreview] = useState<
    { ok: true; output: string; stepCount: number } | { ok: false; error: string }
  >({ ok: true, output: '', stepCount: 0 })
  const lastClickedIdRef = useRef<string | null>(null)
  const installedSearchRef = useRef<HTMLInputElement>(null)
  const standaloneCtx = useContext(StandalonePluginContext)
  const { customCategories } = usePluginCustomCategories(
    open && (standaloneCtx?.visible ?? true),
    initialCustomCategories
  )
  const openPluginFromCenter = (pluginId: string) => {
    if (!standaloneCtx?.standalone) onClose()
    onOpenPlugin(pluginId)
  }
  useEffect(() => {
    if (!open) return
    let live = true
    let receivedUpdate = false
    const unsubscribe = window.api.onPluginUsageChanged((usage) => {
      receivedUpdate = true
      setOpenCounts(usage.openCounts)
    })
    void window.api.getPluginUsage().then((usage) => {
      if (live && !receivedUpdate) setOpenCounts(usage.openCounts)
    }).catch(() => undefined)
    return () => {
      live = false
      unsubscribe()
    }
  }, [open])

  // Online Market & Registry state
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all')
  const [directUrl, setDirectUrl] = useState('')
  const [installingUrl, setInstallingUrl] = useState(false)
  const [registries, setRegistries] = useState<PluginRegistrySource[]>([])
  const [registryName, setRegistryName] = useState('')
  const [registryUrl, setRegistryUrl] = useState('')
  const [remotePlugins, setRemotePlugins] = useState<
    Array<{ sourceName: string; manifest: PluginManifest }>
  >([])
  const [loadingRegistries, setLoadingRegistries] = useState(false)

  // Custom Plugin Builder state
  const [createMode, setCreateMode] = useState<CreateMode>('ai-builder')
  const [aiBuilderEditing, setAiBuilderEditing] = useState<{
    manifest: PluginManifest
    htmlSource?: string | null
  } | null>(null)
  const [aiBuilderThreadId, setAiBuilderThreadId] = useState<string | null>(null)
  const [customName, setCustomName] = useState('')
  const [customShortName, setCustomShortName] = useState('')
  const [customDesc, setCustomDesc] = useState('')
  const [customOutputLang, setCustomOutputLang] = useState('sql')
  const [customSample, setCustomSample] = useState("SO2026001\nSO2026002\nO'Brien-003")
  const [customStepsText, setCustomStepsText] = useState(DEFAULT_CUSTOM_STEPS)
  const [debouncedStepsText, setDebouncedStepsText] = useState(DEFAULT_CUSTOM_STEPS)
  const [debouncedSample, setDebouncedSample] = useState("SO2026001\nSO2026002\nO'Brien-003")
  const [customWebUrl, setCustomWebUrl] = useState('')
  const [customLocalHtmlPath, setCustomLocalHtmlPath] = useState('')
  const [localHtmlDragging, setLocalHtmlDragging] = useState(false)
  const [editingWebEntry, setEditingWebEntry] = useState<{
    id: string
    name: string
    shortName: string
    webUrl: string
    origName: string
    origUrl: string
    isLocalHtml: boolean
  } | null>(null)
  const [cardMoreMenu, setCardMoreMenu] = useState<{
    record: InstalledPluginRecord
    anchor: HTMLElement
  } | null>(null)
  const [savingWebEntry, setSavingWebEntry] = useState(false)
  const catalogSearchRef = useRef<HTMLInputElement>(null)

  const installedById = useMemo(
    () => new Map(plugins.map((p) => [p.manifest.id, p] as const)),
    [plugins]
  )

  const openAiBuilderForPlugin = async (manifest: PluginManifest) => {
    let htmlSource: string | null = null
    if (manifest.kind === 'web-tool' && manifest.aiAppGenerated) {
      try {
        htmlSource = await window.api.readAiHtmlAppSource(manifest.id)
      } catch {
        htmlSource = null
      }
    }
    setAiBuilderEditing({ manifest, htmlSource })
    setCreateMode('ai-builder')
    setTab('create')
  }

  useEffect(() => {
    if (!open || !initialBuilderDirective) return
    if (initialBuilderDirective === '__ai_builder__') {
      setAiBuilderEditing(null)
      setAiBuilderThreadId(null)
      setCreateMode('ai-builder')
      setTab('create')
      onConsumeBuilderDirective?.()
      return
    }
    if (initialBuilderDirective === '__create_web_tool__') {
      setAiBuilderEditing(null)
      setAiBuilderThreadId(null)
      setCreateMode('web-tool')
      setTab('create')
      onConsumeBuilderDirective?.()
      return
    }
    if (initialBuilderDirective === '__create_local_html__') {
      setAiBuilderEditing(null)
      setAiBuilderThreadId(null)
      setCreateMode('local-html')
      setTab('create')
      onConsumeBuilderDirective?.()
      return
    }
    if (initialBuilderDirective.startsWith('__ai_builder_thread__:')) {
      const targetThreadId = initialBuilderDirective.slice('__ai_builder_thread__:'.length).trim()
      setAiBuilderEditing(null)
      setAiBuilderThreadId(targetThreadId || null)
      setCreateMode('ai-builder')
      setTab('create')
      onConsumeBuilderDirective?.()
      return
    }
    if (initialBuilderDirective.startsWith('__ai_builder_edit__:')) {
      const targetId = initialBuilderDirective.slice('__ai_builder_edit__:'.length).trim()
      const rec = installedById.get(targetId)
      if (rec) {
        void openAiBuilderForPlugin(rec.manifest)
      } else {
        setCreateMode('ai-builder')
        setTab('create')
      }
      onConsumeBuilderDirective?.()
      return
    }
    if (initialBuilderDirective.startsWith('__ai_builder_html__:')) {
      const rawHtml = initialBuilderDirective.slice('__ai_builder_html__:'.length).trim()
      if (rawHtml) {
        const titleMatch = rawHtml.match(/<title[^>]*>([^<]{1,40})<\/title>/i)
        const name = titleMatch?.[1]?.trim() || 'AI 扩展工具'
        setAiBuilderEditing({
          manifest: {
            id: `ext.app-chat-${Date.now().toString(36)}`,
            name,
            shortName: name.slice(0, 6),
            version: '1.0.0',
            author: 'AI 扩展插件',
            description: '从 AI 对话一键转化的扩展插件',
            icon: 'sparkles',
            category: 'developer',
            kind: 'web-tool',
            compatibility: 'web-app',
            aiAppGenerated: true
          },
          htmlSource: rawHtml
        })
      } else {
        setAiBuilderEditing(null)
      }
      setCreateMode('ai-builder')
      setTab('create')
      onConsumeBuilderDirective?.()
    }
  }, [initialBuilderDirective, installedById, onConsumeBuilderDirective, open])
  useEffect(() => {
    if (!installedFilter.startsWith('custom:')) return
    const catId = installedFilter.slice('custom:'.length)
    if (!customCategories.some((c) => c.id === catId)) {
      setInstalledFilter('all')
    }
  }, [installedFilter, customCategories])

  const deferredInstalledSearch = useDeferredValue(installedSearch)
  const deferredCatalogSearch = useDeferredValue(catalogSearch)

  const installedCounts = useMemo(() => {
    let enabled = 0
    let pinned = 0
    let developer = 0
    let data = 0
    let text = 0
    let format = 0
    let external = 0
    const custom = new Map<string, number>()
    for (const p of plugins) {
      if (p.enabled) enabled++
      if (p.pinned) pinned++
      if (!p.builtin) external++
      if (p.manifest.category === 'developer') developer++
      else if (p.manifest.category === 'data') data++
      else if (p.manifest.category === 'text') text++
      else if (p.manifest.category === 'format') format++
      if (p.customCategories) {
        for (const catId of p.customCategories) {
          custom.set(catId, (custom.get(catId) ?? 0) + 1)
        }
      }
    }
    return { enabled, pinned, developer, data, text, format, external, custom }
  }, [plugins])

  const installedFilterChips = useMemo(
    () =>
      [
        { id: 'all', label: '全部', count: plugins.length },
        { id: 'pinned', label: '已固定', count: installedCounts.pinned },
        { id: 'developer', label: '开发', count: installedCounts.developer },
        { id: 'data', label: '数据', count: installedCounts.data },
        { id: 'text', label: '文本', count: installedCounts.text },
        { id: 'format', label: '效率', count: installedCounts.format },
        ...(installedCounts.external > 0
          ? [{ id: 'external' as const, label: '扩展', count: installedCounts.external }]
          : []),
        ...customCategories.map((cat) => ({
          id: `custom:${cat.id}` as const,
          label: cat.name,
          count: installedCounts.custom.get(cat.id) ?? 0
        }))
      ] as Array<{ id: InstalledFilter; label: string; count: number }>,
    [plugins.length, installedCounts, customCategories]
  )

  const filteredInstalled = useMemo(() => {
    const q = deferredInstalledSearch.trim().toLowerCase()
    return plugins.filter((rec) => {
      if (installedFilter === 'pinned' && !rec.pinned) return false
      if (installedFilter === 'external' && rec.builtin) return false
      if (installedFilter.startsWith('custom:')) {
        const catId = installedFilter.slice('custom:'.length)
        if (!rec.customCategories?.includes(catId)) return false
      } else if (
        installedFilter !== 'all' &&
        installedFilter !== 'pinned' &&
        installedFilter !== 'external' &&
        rec.manifest.category !== installedFilter
      ) {
        return false
      }
      if (!q) return true
      return (
        rec.manifest.name.toLowerCase().includes(q) ||
        (rec.manifest.shortName?.toLowerCase().includes(q) ?? false) ||
        rec.manifest.description.toLowerCase().includes(q) ||
        rec.manifest.id.toLowerCase().includes(q)
      )
    })
  }, [plugins, deferredInstalledSearch, installedFilter])
  const activeInstalledCustomCategory = useMemo(() => {
    if (!installedFilter.startsWith('custom:')) return null
    const catId = installedFilter.slice('custom:'.length)
    return customCategories.find((c) => c.id === catId) ?? null
  }, [installedFilter, customCategories])

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedPluginRecords = useMemo(
    () => plugins.filter((p) => selectedIdSet.has(p.manifest.id)),
    [plugins, selectedIdSet]
  )
  const allVisibleSelected =
    filteredInstalled.length > 0 &&
    filteredInstalled.every((p) => selectedIdSet.has(p.manifest.id))

  useEffect(() => {
    if (!open || tab !== 'installed') {
      setBatchMode(false)
      setSelectedIds([])
      lastClickedIdRef.current = null
    }
  }, [open, tab])

  useEffect(() => {
    const installedSet = new Set(plugins.map((p) => p.manifest.id))
    setSelectedIds((prev) => {
      const pruned = prev.filter((id) => installedSet.has(id))
      return pruned.length === prev.length ? prev : pruned
    })
  }, [plugins])

  useEffect(() => {
    if (!batchMode) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.key !== 'Escape') return
      if (
        editingWebEntry ||
        categoryManagerOpen ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setBatchMode(false)
      setSelectedIds([])
      lastClickedIdRef.current = null
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [batchMode, editingWebEntry, categoryManagerOpen])

  // Auto-focus primary search input when opening Plugin Center or switching to Market/Installed tab
  useEffect(() => {
    if (!open || !(standaloneCtx?.visible ?? true)) return
    if (tab === 'catalog') {
      const raf = requestAnimationFrame(() => {
        catalogSearchRef.current?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(raf)
    }
    if (tab === 'installed' && !editingWebEntry && !batchMode) {
      const raf = requestAnimationFrame(() => {
        installedSearchRef.current?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(raf)
    }
    return undefined
  }, [open, standaloneCtx?.visible, standaloneCtx?.revealSeq, tab])

  const exitBatchMode = () => {
    setBatchMode(false)
    setSelectedIds([])
    lastClickedIdRef.current = null
  }

  const toggleSelectPlugin = (pluginId: string, shiftKey: boolean) => {
    const orderedIds = filteredInstalled.map((p) => p.manifest.id)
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
    const visibleIds = filteredInstalled.map((p) => p.manifest.id)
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
      const res = onBatchPluginAction
        ? await onBatchPluginAction(selectedIds, action)
        : await window.api.batchPluginAction(selectedIds, action)
      if (!res) return
      if (action.type === 'uninstall') {
        setSelectedIds([])
      }
      if (res.affected === 0) {
        onToast?.(
          action.type === 'uninstall' ? '所选插件均为内置插件，无法卸载' : '所选插件无需变更',
          'info'
        )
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
      onToast?.(messageMap[action.type], 'success')
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : '批量操作失败', 'error')
    } finally {
      setBatchBusy(false)
    }
  }

  const runningWebToolIds = useRunningWebTools(open && (standaloneCtx?.visible ?? true))
  const handleDestroyWebTool = async (id: string, name: string) => {
    try {
      const closed = await window.api?.destroyWebTool?.(id)
      if (closed) onToast?.(`已关闭「${name}」并释放内存`, 'success')
    } catch {
      onToast?.('关闭网页失败', 'error')
    }
  }
  const { cardProps, closeMenu, menu } = usePluginCardInteractions<HTMLDivElement>({
    plugins: filteredInstalled, active: open && tab === 'installed' && (standaloneCtx?.visible ?? true) && !batchMode,
    canDrag: !batchMode && filteredInstalled.length > 1, onOpenPlugin: openPluginFromCenter,
    onToggleEnabled, onTogglePinned, onMovePlugin,
    onSetRepeatShortcutBehavior, onSetPluginCustomCategories, onUninstallPlugin,
    customCategories,
    onManageCategories: (pluginId) => {
      setCategoryManagerPluginId(pluginId ?? null)
      setCategoryManagerCatId(
        installedFilter.startsWith('custom:') ? installedFilter.slice('custom:'.length) : null
      )
      setCategoryManagerOpen(true)
    },
    runningWebToolIds,
    onDestroyWebTool: handleDestroyWebTool
  })
  const registryFetchSeqRef = useRef(0)

  useEffect(() => {
    if (catalogFilter === 'remote' && remotePlugins.length === 0) {
      setCatalogFilter('all')
    }
  }, [catalogFilter, remotePlugins.length])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedStepsText(customStepsText)
      setDebouncedSample(customSample)
    }, 200)
    return () => window.clearTimeout(timer)
  }, [customStepsText, customSample])

  const loadAllRegistries = async (list: PluginRegistrySource[], force = false) => {
    const seq = ++registryFetchSeqRef.current
    if (list.length === 0) {
      cachedRemoteRegistriesKey = ''
      cachedRemotePlugins = []
      setRemotePlugins([])
      setLoadingRegistries(false)
      return
    }
    const cacheKey = list.map((r) => r.url).sort().join('|')
    if (
      !force &&
      cachedRemoteRegistriesKey === cacheKey &&
      Date.now() - cachedRemoteRegistriesAt < REGISTRY_CACHE_TTL_MS
    ) {
      setRemotePlugins(cachedRemotePlugins)
      setLoadingRegistries(false)
      return
    }
    setLoadingRegistries(true)
    const settled = await Promise.allSettled(
      list.map(async (reg) => {
        const res = await window.api.fetchRemotePluginRegistry(reg.url)
        return res.plugins.map((m) => ({
          sourceName: res.registryName || reg.name,
          manifest: m
        }))
      })
    )
    if (seq !== registryFetchSeqRef.current) return
    const collected: RemotePluginEntry[] = []
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        collected.push(...item.value)
      }
    }
    cachedRemoteRegistriesKey = cacheKey
    cachedRemoteRegistriesAt = Date.now()
    cachedRemotePlugins = collected
    setRemotePlugins(collected)
    setLoadingRegistries(false)
  }

  useEffect(() => {
    if (!open || tab !== 'catalog') return
    let cancelled = false
    void window.api
      ?.listPluginRegistries?.()
      .then((list) => {
        if (cancelled || !Array.isArray(list)) return
        setRegistries(list)
        if (list.length > 0 && remotePlugins.length === 0) {
          void loadAllRegistries(list)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      registryFetchSeqRef.current++
      setLoadingRegistries(false)
    }
  }, [open, tab])

  const filteredCatalog = useMemo(() => {
    const q = deferredCatalogSearch.trim().toLowerCase()
    const officialItems = [...OPTIONAL_WORKBENCH_CATALOG, ...OFFICIAL_PLUGIN_CATALOG].map((manifest) => ({
      sourceName: '',
      manifest,
      isRemote: false
    }))
    const remoteItems = remotePlugins.map((r) => ({
      sourceName: r.sourceName,
      manifest: r.manifest,
      isRemote: true
    }))
    const all = catalogFilter === 'remote' ? remoteItems : [...remoteItems, ...officialItems]

    return all.filter(({ manifest, isRemote }) => {
      if (catalogFilter === 'ai' && manifest.kind !== 'ai-tool') return false
      if (catalogFilter === 'data' && manifest.category !== 'data') return false
      if (catalogFilter === 'developer' && manifest.category !== 'developer') return false
      if (catalogFilter === 'text' && manifest.category !== 'text') return false
      if (catalogFilter === 'format' && manifest.category !== 'format') return false
      if (catalogFilter === 'web' && manifest.kind !== 'web-tool') return false
      if (catalogFilter === 'remote' && !isRemote) return false
      if (!q) return true
      return (
        manifest.name.toLowerCase().includes(q) ||
        manifest.description.toLowerCase().includes(q) ||
        manifest.id.toLowerCase().includes(q)
      )
    })
  }, [deferredCatalogSearch, catalogFilter, remotePlugins])

  useEffect(() => {
    if (tab !== 'create' || createMode !== 'transform') {
      setCustomPreview({ ok: true, output: '', stepCount: 0 })
      return
    }
    let alive = true
    void import('../utils/pluginRuntime')
      .then(({ executeTransformPlugin }) => {
        if (!alive) return
        try {
          const steps = JSON.parse(debouncedStepsText) as PluginTransformStep[]
          if (!Array.isArray(steps) || steps.length === 0) {
            setCustomPreview({ ok: false, error: 'steps 必须是至少包含 1 个步骤的 JSON 数组' })
            return
          }
          const dummyManifest: PluginManifest = {
            id: 'custom.preview',
            name: '预览',
            version: '1.0.0',
            author: '自定义',
            description: '',
            icon: 'wand',
            category: 'text',
            kind: 'transform',
            steps
          }
          setCustomPreview(executeTransformPlugin(dummyManifest, debouncedSample))
        } catch (err) {
          setCustomPreview({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        }
      })
      .catch((err) => {
        if (alive) {
          setCustomPreview({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        }
      })
    return () => {
      alive = false
    }
  }, [tab, createMode, debouncedStepsText, debouncedSample])

  const handleInstallDirectUrl = async () => {
    const url = directUrl.trim()
    if (!url) return
    setInstallingUrl(true)
    try {
      const ok = await onInstallFromUrl(url)
      if (ok) setDirectUrl('')
    } finally {
      setInstallingUrl(false)
    }
  }

  const handleAddRegistry = async () => {
    const url = registryUrl.trim()
    if (!url) {
      onToast?.('请输入线上插件源的 JSON 地址', 'error')
      return
    }
    // Supersede any in-flight registry batch load so it cannot overwrite the newly added source
    registryFetchSeqRef.current++
    setLoadingRegistries(true)
    try {
      const prevRegsKey = registries.map((r) => r.url).sort().join('|')
      const hadCompletePriorCache =
        registries.length === 0 ||
        (cachedRemoteRegistriesKey === prevRegsKey &&
          Date.now() - cachedRemoteRegistriesAt < REGISTRY_CACHE_TTL_MS)
      // Validate by fetching first so user gets immediate feedback if URL is unreachable
      const fetched = await window.api.fetchRemotePluginRegistry(url)
      const label = registryName.trim() || fetched.registryName || url
      const nextRegs = await window.api.addPluginRegistry(
        registryName.trim() || fetched.registryName || '',
        url
      )
      setRegistries(nextRegs)
      setRegistryName('')
      setRegistryUrl('')
      const addedEntries: RemotePluginEntry[] = fetched.plugins.map((m) => ({
        sourceName: label,
        manifest: m
      }))
      const baseList = hadCompletePriorCache ? cachedRemotePlugins : remotePlugins
      const merged = [
        ...baseList.filter((r) => r.manifest.sourceUrl !== fetched.sourceUrl),
        ...addedEntries
      ]
      if (hadCompletePriorCache) {
        cachedRemoteRegistriesKey = nextRegs.map((r) => r.url).sort().join('|')
        cachedRemoteRegistriesAt = Date.now()
        cachedRemotePlugins = merged
      } else {
        // Prior registries weren't in cache (e.g., cleared by MemoryManager): invalidate key so refresh reloads all
        cachedRemoteRegistriesKey = ''
        cachedRemoteRegistriesAt = 0
        cachedRemotePlugins = []
      }
      setRemotePlugins(merged)
      setLoadingRegistries(false)
      onToast?.(`已订阅线上源，拉取到 ${fetched.plugins.length} 个插件`, 'success')
    } catch (err) {
      onToast?.(
        `订阅线上源失败：${err instanceof Error ? err.message : String(err)}`,
        'error'
      )
      setLoadingRegistries(false)
    }
  }

  const applyLocalHtmlResolution = (
    res: LocalHtmlTargetResolution | null,
    target: 'create' | 'edit'
  ) => {
    if (!res) return
    if (!res.ok) {
      onToast?.(res.error, 'error')
      return
    }
    if (target === 'create') {
      setCustomLocalHtmlPath(res.displayPath)
      if (!customName.trim()) {
        setCustomName(res.suggestedName)
      }
      if (!customShortName.trim()) {
        setCustomShortName(res.suggestedName.slice(0, 6))
      }
      return
    }
    setEditingWebEntry((prev) => (prev ? { ...prev, webUrl: res.displayPath } : null))
  }

  const handlePickLocalHtmlFile = async (target: 'create' | 'edit') => {
    try {
      const defaultPath = target === 'edit' ? editingWebEntry?.webUrl : customLocalHtmlPath
      const res = await window.api?.pickLocalHtmlFile?.(defaultPath)
      applyLocalHtmlResolution(res ?? null, target)
    } catch (err) {
      onToast?.(
        `选择本地 HTML 文件失败：${err instanceof Error ? err.message : String(err)}`,
        'error'
      )
    }
  }

  const handleDropLocalHtml = async (
    event: React.DragEvent<HTMLElement>,
    target: 'create' | 'edit'
  ) => {
    event.preventDefault()
    event.stopPropagation()
    setLocalHtmlDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    const droppedPath = window.api?.getPathForFile?.(file) || ''
    if (!droppedPath) {
      onToast?.('无法读取拖入的文件路径，请点击「选择文件」', 'error')
      return
    }
    try {
      const res = await window.api?.resolveLocalHtmlTarget?.(droppedPath)
      applyLocalHtmlResolution(res ?? null, target)
    } catch (err) {
      onToast?.(
        `读取拖入文件失败：${err instanceof Error ? err.message : String(err)}`,
        'error'
      )
    }
  }

  const handleInstallCustom = async (openAfter = true) => {
    let manifest: PluginManifest
    if (createMode === 'local-html') {
      const rawPath = customLocalHtmlPath.trim()
      if (!rawPath) {
        onToast?.('请先选择或输入本地 HTML 文件路径', 'error')
        return
      }
      setBusyId('custom-create')
      try {
        const resolved = await window.api?.resolveLocalHtmlTarget?.(rawPath)
        if (!resolved || !resolved.ok) {
          onToast?.(resolved?.error || '无法识别该本地 HTML 文件路径', 'error')
          return
        }
        const finalName = customName.trim() || resolved.suggestedName
        const slug =
          finalName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || `html-${Date.now().toString(36)}`
        const id = `local-html.${slug.slice(0, 40)}-${Date.now().toString(36).slice(-4)}`
        manifest = {
          id,
          name: finalName.slice(0, 48),
          shortName: customShortName.trim() || finalName.slice(0, 6),
          version: '1.0.0',
          author: '我的本地网页',
          description: customDesc.trim() || `本地 HTML 文件：${resolved.displayPath}`,
          icon: 'code',
          category: 'developer',
          kind: 'web-tool',
          compatibility: 'web-app',
          webUrl: resolved.fileUrl
        }
        const installed = await onInstallManifest(manifest)
        if (installed === false) return
        setCustomName('')
        setCustomShortName('')
        setCustomDesc('')
        setCustomLocalHtmlPath('')
        if (openAfter) {
          openPluginFromCenter(manifest.id)
        } else {
          setTab('installed')
        }
      } finally {
        setBusyId(null)
      }
      return
    }

    const name = customName.trim()
    if (!name) {
      onToast?.('请先填写插件名称', 'error')
      return
    }

    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `tool-${Date.now().toString(36)}`
    const id = `custom.${slug}-${Date.now().toString(36).slice(-4)}`

    if (createMode === 'web-tool') {
      const rawUrl = customWebUrl.trim()
      if (/^file:/i.test(rawUrl) || /^(?:\/|~[\\/]|[a-zA-Z]:[\\/])/.test(rawUrl)) {
        onToast?.('检测到本地文件路径，请切换到「接入本地 HTML 文件」接入', 'info')
        return
      }
      const candidate = /^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(rawUrl)
        ? `http://${rawUrl}`
        : rawUrl
      let parsedUrl: URL
      try {
        parsedUrl = new URL(candidate)
      } catch {
        onToast?.('请输入完整的 https:// 或 http:// 在线工具地址', 'error')
        return
      }
      if (
        (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') ||
        !parsedUrl.hostname
      ) {
        onToast?.('仅支持 http:// 或 https:// 协议的有效网址', 'error')
        return
      }
      const webUrl = parsedUrl.toString()
      manifest = {
        id,
        name,
        shortName: customShortName.trim() || name.slice(0, 6),
        version: '1.0.0',
        author: '我的在线工具',
        description: customDesc.trim() || `网页工具 · ${parsedUrl.host}`,
        icon: 'sparkles',
        category: 'developer',
        kind: 'web-tool',
        compatibility: 'web-app',
        webUrl
      }
    } else {
      let steps: PluginTransformStep[]
      try {
        const parsed = JSON.parse(customStepsText)
        if (!Array.isArray(parsed) || parsed.length === 0) {
          onToast?.('steps 必须包含至少 1 个步骤', 'error')
          return
        }
        steps = parsed as PluginTransformStep[]
      } catch {
        onToast?.('处理步骤 JSON 格式有误，请检查', 'error')
        return
      }
      manifest = {
        id,
        name,
        shortName: customShortName.trim() || name.slice(0, 6),
        version: '1.0.0',
        author: '我的插件',
        description: customDesc.trim() || '自定义文本转换插件',
        icon: 'wand',
        category: 'data',
        kind: 'transform',
        compatibility: 'markvault',
        sampleInput: customSample,
        outputLanguage: customOutputLang,
        steps
      }
    }

    setBusyId('custom-create')
    try {
      const installed = await onInstallManifest(manifest)
      if (installed === false) return
      setCustomName('')
      setCustomShortName('')
      setCustomDesc('')
      if (createMode === 'web-tool') setCustomWebUrl('')
      if (openAfter) {
        openPluginFromCenter(manifest.id)
      } else {
        setTab('installed')
      }
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveCustomWebEntry = async (manifest: PluginManifest) => {
    if (!editingWebEntry || editingWebEntry.id !== manifest.id || savingWebEntry) return
    const nextName = editingWebEntry.name.trim()
    if (!nextName) {
      onToast?.('请输入插件显示名称', 'error')
      return
    }
    const rawUrl = editingWebEntry.webUrl.trim()
    setSavingWebEntry(true)
    try {
      let nextUrl = ''
      let nextDesc = manifest.description
      if (editingWebEntry.isLocalHtml) {
        const resolved = await window.api?.resolveLocalHtmlTarget?.(rawUrl)
        if (!resolved || !resolved.ok) {
          onToast?.(resolved?.error || '请输入有效的本地 HTML 文件路径', 'error')
          return
        }
        nextUrl = resolved.fileUrl
        nextDesc =
          manifest.description && manifest.description.startsWith('本地 HTML 文件：')
            ? `本地 HTML 文件：${resolved.displayPath}`
            : manifest.description || `本地 HTML 文件：${resolved.displayPath}`
      } else {
        const candidate = /^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(rawUrl)
          ? `http://${rawUrl}`
          : rawUrl
        let parsedUrl: URL
        try {
          parsedUrl = new URL(candidate)
        } catch {
          onToast?.('请输入完整的 https:// 或 http:// 在线工具地址', 'error')
          return
        }
        if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || !parsedUrl.hostname) {
          onToast?.('仅支持 http:// 或 https:// 协议的有效网址', 'error')
          return
        }
        nextUrl = parsedUrl.toString()
        nextDesc =
          manifest.description &&
          (manifest.description.startsWith('内嵌在线工具：') ||
            manifest.description.startsWith('网页工具 · '))
            ? `网页工具 · ${parsedUrl.host}`
            : manifest.description || `网页工具 · ${parsedUrl.host}`
      }
      const nextShortName = editingWebEntry.shortName.trim() || nextName.slice(0, 6)
      const updated = await onInstallManifest({
        ...manifest,
        name: nextName,
        shortName: nextShortName,
        customNamed: true,
        webUrl: nextUrl,
        description: nextDesc
      })
      if (updated !== false) {
        setEditingWebEntry(null)
        onToast?.(`已保存「${nextName}」`, 'success')
      }
    } finally {
      setSavingWebEntry(false)
    }
  }

  const headerExtra = (
    <PluginQuickSwitcher
      plugins={plugins}
      activeId="plugin-center"
      onSwitchPlugin={onOpenPlugin}
    />
  )

  return (
    <PluginSheet
      pluginId="center"
      pageGuide={PLUGIN_CENTER_GUIDES[tab]}
      onPrimary={() => {
        if (tab === 'create') {
          if (createMode === 'ai-builder') return
          if (busyId === 'custom-create') return
          if (createMode === 'transform' && !customPreview.ok) return
          void handleInstallCustom(true)
        } else if (tab === 'catalog') {
          if (!loadingRegistries && registries.length > 0) {
            void loadAllRegistries(registries, true)
          }
        } else {
          setTab('catalog')
        }
      }}
      onFind={() => {
        if (tab === 'create') return
        if (tab === 'installed') {
          requestAnimationFrame(() => installedSearchRef.current?.focus())
          return
        }
        requestAnimationFrame(() => catalogSearchRef.current?.focus())
      }}
      open={open}
      title="插件中心"
      icon={<Puzzle className="w-4 h-4" strokeWidth={1.75} />}
      closeOnBackdrop={false}
      maximizable
      headerExtra={headerExtra}
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        <div
          ref={toolbarRef}
          className="mv-plugin-toolbar shrink-0 px-5 py-2.5 flex items-center justify-between gap-3 flex-wrap"
        >
          <div className="flex items-center gap-3 min-w-0">
            <SegmentedControl<CenterTab>
              size="sm"
              label="插件中心导航"
              value={tab}
              onChange={(next) => {
                setTab(next)
                if (next === 'create' && !aiBuilderEditing) {
                  setCreateMode('ai-builder')
                }
              }}
              options={[
                { value: 'installed', label: `已安装 (${plugins.length})` },
                { value: 'catalog', label: '插件市场' },
                { value: 'create', label: '制作工具' }
              ]}
            />
            <span className="hidden md:inline text-caption text-tertiary tabular-nums">
              已启用 <span className="font-semibold text-primary">{installedCounts.enabled}</span> / {plugins.length}
            </span>
            {tab === 'installed' && (
              <span className="hidden lg:inline text-caption text-tertiary">拖动排序 · 右键管理</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="plain"
              size="sm"
              data-plugin-center-home
              icon={<House className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => (onOpenHome ? onOpenHome() : void window.api?.openHomeWindow?.())}
            >
              回到首页
            </Button>
            <Button
              variant="plain"
              size="sm"
              icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void onOpenPluginsDir()}
            >
              插件目录
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-guide-target="local-plugin-install"
              icon={<Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => void onInstallFromFile()}
            >
              本地安装
            </Button>
          </div>
        </div>
        {/* Tab 1: Installed Plugins */}
        {tab === 'installed' && (
          <div className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-2.5 border-b border-separator/70 bg-window flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                {installedFilterChips.map((f) => (
                  <FilterChip
                    key={f.id}
                    active={installedFilter === f.id}
                    count={f.count}
                    onClick={() => setInstalledFilter(f.id)}
                  >
                    {f.label}
                  </FilterChip>
                ))}
                <Button
                  variant="plain"
                  size="sm"
                  icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    setCategoryManagerPluginId(null)
                    setCategoryManagerCatId(
                      installedFilter.startsWith('custom:') ? installedFilter.slice('custom:'.length) : null
                    )
                    setCategoryManagerOpen(true)
                  }}
                >
                  {customCategories.length > 0 ? '管理分类' : '自定义分类'}
                </Button>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="w-[210px] sm:w-[230px]">
                  <SearchField
                    ref={installedSearchRef}
                    data-initial-focus={tab === 'installed' ? '' : undefined}
                    controlSize="sm"
                    value={installedSearch}
                    onValueChange={setInstalledSearch}
                    placeholder="搜索插件…"
                  />
                </div>
                <Button
                  size="sm"
                  variant={batchMode ? 'primary' : 'secondary'}
                  icon={<CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => {
                    if (batchMode) exitBatchMode()
                    else {
                      closeMenu()
                      setEditingWebEntry(null)
                      setBatchMode(true)
                    }
                  }}
                >
                  {batchMode ? `批量 (${selectedIds.length})` : '批量管理'}
                </Button>
              </div>
            </div>

            <SatinCollapse open={batchMode} className="shrink-0">
              <div className="shrink-0 px-5 py-2 border-b border-separator/70 bg-window">
                <PluginBatchActionBar
                  selectedPlugins={selectedPluginRecords}
                  totalVisibleCount={filteredInstalled.length}
                  allVisibleSelected={allVisibleSelected}
                  customCategories={customCategories}
                  activeCustomCategory={activeInstalledCustomCategory}
                  showEnableAction
                  busy={batchBusy}
                  onToggleSelectAll={toggleSelectAllVisible}
                  onBatchAction={runBatchAction}
                  onManageCategories={() => {
                    setCategoryManagerPluginId(null)
                    setCategoryManagerCatId(activeInstalledCustomCategory?.id ?? null)
                    setCategoryManagerOpen(true)
                  }}
                  onExit={exitBatchMode}
                />
              </div>
            </SatinCollapse>

            <div
              onScroll={(e) => updateToolbarScrolled(e.currentTarget.scrollTop)}
              className="mv-plugin-canvas flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 sm:p-5"
            >
              {filteredInstalled.length === 0 ? (
                <EmptyState
                  icon={<Puzzle className="w-5 h-5" strokeWidth={1.75} />}
                  title="没有匹配的已安装插件"
                  actions={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {installedSearch.trim() && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setCatalogSearch(installedSearch.trim())
                            setCatalogFilter('all')
                            setTab('catalog')
                          }}
                        >
                          在插件市场搜索「{installedSearch.trim()}」
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setInstalledSearch('')
                          setInstalledFilter('all')
                        }}
                      >
                        重置筛选
                      </Button>
                    </div>
                  }
                />
              ) : (
                <div className="mv-plugin-center-grid gap-3">
                  {filteredInstalled.map((record) => {
                    const { manifest } = record
                    const badge = getKindBadge(manifest, record.builtin)
                    const openCount = Object.hasOwn(openCounts, manifest.id) ? openCounts[manifest.id] : 0
                    const isBatchSelected = batchMode && selectedIdSet.has(manifest.id)
                    return (
                      <div
                        key={manifest.id}
                        {...cardProps(manifest.id)}
                        tabIndex={-1}
                        data-plugin-category={manifest.category}
                        data-batch-selected={isBatchSelected ? 'true' : undefined}
                        onClick={(event) => {
                          closeMenu()
                          if (batchMode || event.metaKey || event.ctrlKey) {
                            if (!batchMode) {
                              setEditingWebEntry(null)
                              setBatchMode(true)
                            }
                            toggleSelectPlugin(manifest.id, event.shiftKey)
                            return
                          }
                          if (record.enabled) {
                            openPluginFromCenter(manifest.id)
                          }
                        }}
                        className={`group mv-plugin-card overflow-hidden p-3 flex flex-col justify-between gap-2 ${
                          isBatchSelected
                            ? 'cursor-pointer border-accent bg-accent-soft/40'
                            : batchMode || record.enabled
                              ? 'cursor-pointer'
                              : 'mv-plugin-card-disabled'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          {batchMode && (
                            <span
                              className="pt-1.5 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Checkbox
                                checked={isBatchSelected}
                                aria-label={`选择插件 ${manifest.name}`}
                                onChange={() => toggleSelectPlugin(manifest.id, false)}
                              />
                            </span>
                          )}
                          <div
                            data-plugin-category={manifest.category}
                            className={`mv-plugin-badge w-9 h-9 shrink-0 ${record.enabled ? '' : 'opacity-60'}`}
                          >
                            {renderPluginIcon(manifest.icon, 'w-[18px] h-[18px]')}
                          </div>

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <h3
                                className="text-body font-semibold tracking-[-0.01em] text-primary truncate"
                                title={`${manifest.name} · v${manifest.version}`}
                              >
                                {manifest.name}
                              </h3>
                              {!record.builtin && (
                                <span
                                  className={`shrink-0 px-1.5 py-[1px] rounded-sm text-caption font-medium ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                              )}
                              {manifest.shortcut && (
                                <Kbd keys={manifest.shortcut} isMac={isMac} className="shrink-0" />
                              )}
                            </div>
                            <p
                              className="mv-plugin-description text-caption text-secondary leading-snug line-clamp-1"
                              title={manifest.description}
                            >
                              {manifest.description}
                            </p>
                          </div>
                        </div>

                        <div
                          className={`flex items-center justify-between gap-2 -mx-3 ${
                            (editingWebEntry && editingWebEntry.id === manifest.id) ||
                            (record.officialUpdate && onResolveOfficialUpdate)
                              ? ''
                              : '-mb-3'
                          } px-3 py-2 bg-chrome border-t border-hairline`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="shrink-0 whitespace-nowrap text-caption text-tertiary"
                              title={`版本 v${manifest.version}`}
                            >
                              {record.builtin ? '内置' : manifest.kind === 'builtin-ui' ? '官方' : badge.label}
                            </span>
                            {openCount > 0 && (
                              <span className="text-caption text-tertiary tabular-nums whitespace-nowrap">
                                打开 {openCount} 次
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              variant="secondary"
                              size="xs"
                              disabled={!record.enabled}
                              className="group-hover:border-separator-strong group-hover:text-primary"
                              onClick={() => {
                                openPluginFromCenter(manifest.id)
                              }}
                            >
                              <span>打开</span>
                              <ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />
                            </Button>

                            <IconButton
                              size="xs"
                              label={record.pinned ? '从侧边栏取消固定' : '固定到侧边栏快捷区'}
                              active={record.pinned && record.enabled}
                              disabled={!record.enabled}
                              onClick={() => void onTogglePinned(manifest.id, !record.pinned)}
                            >
                              <Pin
                                className={`w-3.5 h-3.5 ${record.pinned ? 'fill-current' : ''}`}
                                strokeWidth={1.75}
                              />
                            </IconButton>

                            {!record.builtin && (
                              <IconButton
                                size="xs"
                                label={`更多操作 ${manifest.name}`}
                                active={cardMoreMenu?.record.manifest.id === manifest.id}
                                onClick={(event) => {
                                  const anchor = event.currentTarget
                                  setCardMoreMenu((prev) =>
                                    prev?.record.manifest.id === manifest.id
                                      ? null
                                      : { record, anchor }
                                  )
                                }}
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                              </IconButton>
                            )}

                            <Switch
                              checked={record.enabled}
                              onChange={(next) => void onToggleEnabled(manifest.id, next)}
                              aria-label={`启用或停用 ${manifest.name}`}
                            />
                          </div>
                        </div>
                        {editingWebEntry && editingWebEntry.id === manifest.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1 pt-2.5 border-t border-separator/70 space-y-2 text-caption"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-primary">
                                {editingWebEntry.isLocalHtml ? '查看 / 编辑本地 HTML 入口' : '查看 / 编辑网页入口'}
                              </span>
                              <span className="font-mono text-tertiary truncate">ID: {manifest.id}</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <label className="flex flex-col gap-1">
                                <span className="text-secondary">显示名称（原：{editingWebEntry.origName}）</span>
                                <input
                                  type="text"
                                  value={editingWebEntry.name}
                                  onChange={(e) =>
                                    setEditingWebEntry((prev) => (prev ? { ...prev, name: e.target.value } : null))
                                  }
                                  className="mv-field h-7 px-2 rounded-md border border-separator-strong/90 bg-window text-primary focus:outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/15 select-text"
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="text-secondary">简称（侧栏显示）</span>
                                <input
                                  type="text"
                                  value={editingWebEntry.shortName}
                                  onChange={(e) =>
                                    setEditingWebEntry((prev) => (prev ? { ...prev, shortName: e.target.value } : null))
                                  }
                                  className="mv-field h-7 px-2 rounded-md border border-separator-strong/90 bg-window text-primary focus:outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/15 select-text"
                                />
                              </label>
                            </div>
                            <label className="flex flex-col gap-1">
                              <span className="text-secondary truncate" title={editingWebEntry.origUrl}>
                                {editingWebEntry.isLocalHtml
                                  ? `本地 HTML 路径（原：${editingWebEntry.origUrl}）`
                                  : `入口地址（原：${editingWebEntry.origUrl}）`}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingWebEntry.webUrl}
                                  onChange={(e) =>
                                    setEditingWebEntry((prev) => (prev ? { ...prev, webUrl: e.target.value } : null))
                                  }
                                  className="mv-field flex-1 min-w-0 h-7 px-2 rounded-md border border-separator-strong/90 bg-window font-mono text-primary focus:outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/15 select-text"
                                />
                                {editingWebEntry.isLocalHtml && (
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    type="button"
                                    icon={<FolderOpen className="w-3 h-3" strokeWidth={1.75} />}
                                    onClick={() => void handlePickLocalHtmlFile('edit')}
                                  >
                                    选择文件
                                  </Button>
                                )}
                              </div>
                            </label>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <span className="text-tertiary">
                                保存会保留原 ID、排序与当前{record.enabled ? '启用' : '停用'}状态
                              </span>
                              <div className="flex items-center gap-1.5">
                                {!record.enabled && (
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    onClick={() => void onToggleEnabled(manifest.id, true)}
                                  >
                                    启用
                                  </Button>
                                )}
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  disabled={savingWebEntry}
                                  onClick={() => setEditingWebEntry(null)}
                                >
                                  取消
                                </Button>
                                <Button
                                  size="xs"
                                  variant="primary"
                                  disabled={savingWebEntry}
                                  onClick={() => void handleSaveCustomWebEntry(manifest)}
                                >
                                  {savingWebEntry ? '保存中…' : '保存入口'}
                                </Button>
                              </div>
                            </div>
                          </div>
                        )}
                        {record.officialUpdate && onResolveOfficialUpdate && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1 pt-2 border-t border-separator/60 flex flex-wrap items-center justify-between gap-2 text-caption"
                          >
                            <span className="text-warning font-medium">
                              官方已发布 v{record.officialUpdate.version}（已保留自定义脚本）
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => void onResolveOfficialUpdate(manifest.id, 'keep-custom')}
                              >
                                保留自定义版
                              </Button>
                              <Button
                                size="xs"
                                variant="primary"
                                onClick={() => void onResolveOfficialUpdate(manifest.id, 'install-copy')}
                              >
                                另装官方新版
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
        {menu}
        <PluginCategoryManagerDialog
          open={categoryManagerOpen}
          categories={customCategories}
          plugins={plugins}
          initialCategoryId={categoryManagerCatId}
          focusPluginId={categoryManagerPluginId}
          onClose={() => setCategoryManagerOpen(false)}
          onSelectCategory={(catId) => setInstalledFilter(`custom:${catId}`)}
        />

        {/* Tab 2: Online Plugin Market — Search First, URL/Registry Install Collapsible */}
        {tab === 'catalog' && (
          <div
            onScroll={(e) => updateToolbarScrolled(e.currentTarget.scrollTop)}
            className="mv-fade-in mv-plugin-canvas flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 sm:p-5 space-y-4"
          >
            {/* Primary Hero Search Row (default auto-focused cursor) */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex-1 min-w-[240px]" data-catalog-primary-search>
                <SearchField
                  ref={catalogSearchRef}
                  data-initial-focus={tab === 'catalog' ? '' : undefined}
                  controlSize="sm"
                  value={catalogSearch}
                  onValueChange={setCatalogSearch}
                  placeholder="搜索插件名称、功能或关键词…"
                />
              </div>
              <Button
                variant={urlInstallerOpen ? 'primary' : 'secondary'}
                size="sm"
                type="button"
                data-guide-target="catalog-url-toggle"
                aria-expanded={urlInstallerOpen}
                icon={<Globe className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setUrlInstallerOpen((v) => !v)}
              >
                <span>链接安装 / 订阅源{registries.length > 0 ? ` (${registries.length})` : ''}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-[var(--mv-dur-fast)] ${
                    urlInstallerOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.75}
                />
              </Button>
            </div>

            {/* Collapsible Direct URL Installer & Remote Registry Subscriptions */}
            {urlInstallerOpen && (
              <div className="p-3.5 rounded-xl border border-separator/80 bg-list/50 dark:bg-sidebar/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-footnote font-semibold text-primary">
                    <Globe className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                    <span>链接安装（支持 .mvplugin.json 与 Boop .js 脚本）</span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      variant="link"
                      size="xs"
                      type="button"
                      onClick={() => {
                        setCreateMode('web-tool')
                        setTab('create')
                      }}
                    >
                      + 接入在线 Web 工具
                    </Button>
                    <span className="text-tertiary text-caption" aria-hidden="true">·</span>
                    <Button
                      variant="link"
                      size="xs"
                      type="button"
                      onClick={() => {
                        setCreateMode('local-html')
                        setTab('create')
                      }}
                    >
                      + 接入本地 HTML 文件
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={directUrl}
                    onChange={(e) => setDirectUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') void handleInstallDirectUrl()
                    }}
                    placeholder="插件链接 (.json / .js)"
                    className="mv-field flex-1 min-w-0 h-7 px-2.5 rounded-md bg-window border border-separator-strong/90 focus:border-accent text-footnote font-mono text-primary placeholder:text-tertiary focus:outline-none select-text"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!directUrl.trim() || installingUrl}
                    icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleInstallDirectUrl()}
                  >
                    {installingUrl ? '拉取安装中…' : 'URL 安装'}
                  </Button>
                </div>

                {/* Remote Registry Subscriptions */}
                <div className="pt-2 border-t border-separator/50 flex items-center gap-2 flex-wrap">
                  <span className="text-caption font-medium text-tertiary shrink-0">订阅线上插件源:</span>
                  <input
                    type="text"
                    value={registryName}
                    onChange={(e) => setRegistryName(e.target.value)}
                    placeholder="源名称"
                    className="mv-field w-28 h-7 px-2 rounded-md bg-window border border-separator-strong/90 text-caption text-primary focus:outline-none focus:border-accent select-text"
                  />
                  <input
                    type="text"
                    value={registryUrl}
                    onChange={(e) => setRegistryUrl(e.target.value)}
                    placeholder="插件源地址"
                    className="mv-field flex-1 min-w-[200px] h-7 px-2.5 rounded-md bg-window border border-separator-strong/90 font-mono text-caption text-primary focus:outline-none focus:border-accent select-text"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!registryUrl.trim() || loadingRegistries}
                    onClick={() => void handleAddRegistry()}
                  >
                    添加源
                  </Button>
                  {registries.length > 0 && (
                    <IconButton
                      label="刷新已订阅的线上插件源"
                      onClick={() => void loadAllRegistries(registries, true)}
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingRegistries ? 'animate-spin' : ''}`}
                        strokeWidth={1.75}
                      />
                    </IconButton>
                  )}
                </div>

                {registries.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {registries.map((reg) => (
                      <span
                        key={reg.id}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-window border border-separator/75 text-caption text-secondary"
                      >
                        <Globe className="w-3 h-3 shrink-0 text-accent" strokeWidth={1.75} />
                        <span className="max-w-[160px] truncate">{reg.name}</span>
                        <IconButton
                          size="xs"
                          danger
                          type="button"
                          label="移除此插件源"
                          className="w-4 h-4 -mr-0.5"
                          onClick={async () => {
                            try {
                              const next = await window.api.removePluginRegistry(reg.id)
                              setRegistries(next)
                              await loadAllRegistries(next, true)
                            } catch (err) {
                              onToast?.(
                                `移除插件源失败：${err instanceof Error ? err.message : String(err)}`,
                                'error'
                              )
                            }
                          }}
                        >
                          <X className="w-3 h-3" strokeWidth={2} />
                        </IconButton>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Category Filter & Quick-Add Row */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    {
                      id: 'all',
                      label: '全部',
                      count: OPTIONAL_WORKBENCH_CATALOG.length + OFFICIAL_PLUGIN_CATALOG.length + remotePlugins.length
                    },
                    { id: 'developer', label: '开发' },
                    { id: 'data', label: '数据 / SQL' },
                    { id: 'text', label: '文本' },
                    { id: 'format', label: '图片 / 效率' },
                    { id: 'web', label: '在线 Web' },
                    ...(remotePlugins.length > 0
                      ? [{ id: 'remote' as const, label: '线上订阅', count: remotePlugins.length }]
                      : [])
                  ] as Array<{ id: CatalogFilter; label: string; count?: number }>
                ).map((f) => (
                  <FilterChip
                    key={f.id}
                    active={catalogFilter === f.id}
                    count={f.count}
                    onClick={() => setCatalogFilter(f.id)}
                  >
                    {f.label}
                  </FilterChip>
                ))}
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <Button
                  variant="link"
                  size="xs"
                  type="button"
                  onClick={() => {
                    setCreateMode('web-tool')
                    setTab('create')
                  }}
                >
                  + 在线 Web
                </Button>
                <span className="text-tertiary text-caption" aria-hidden="true">·</span>
                <Button
                  variant="link"
                  size="xs"
                  type="button"
                  onClick={() => {
                    setCreateMode('local-html')
                    setTab('create')
                  }}
                >
                  + 本地 HTML
                </Button>
              </div>
            </div>

            {/* Catalog Cards */}
            {filteredCatalog.length === 0 ? (
              <EmptyState
                icon={<Puzzle className="w-5 h-5" strokeWidth={1.75} />}
                title="没有匹配的插件"
                actions={
                  (catalogSearch || catalogFilter !== 'all') && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setCatalogSearch('')
                        setCatalogFilter('all')
                      }}
                    >
                      重置筛选
                    </Button>
                  )
                }
              />
            ) : (
            <div className="mv-plugin-center-grid gap-3">
              {filteredCatalog.map(({ manifest: item, isRemote }) => {
                const installedRecord = installedById.get(item.id)
                const installing = busyId === item.id
                const badge = getKindBadge(item, false)
                return (
                  <div
                    key={item.id}
                    data-plugin-category={item.category}
                    className="mv-plugin-card overflow-hidden p-3 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div
                        data-plugin-category={item.category}
                        className="mv-plugin-badge w-9 h-9 shrink-0"
                      >
                        {renderPluginIcon(item.icon, 'w-[18px] h-[18px]')}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <h4 className="text-body font-semibold tracking-[-0.01em] text-primary truncate">
                            {item.name}
                          </h4>
                          <span
                            className={`shrink-0 px-1.5 py-[1px] rounded-sm text-caption font-medium ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="mv-plugin-description text-caption text-secondary leading-snug line-clamp-2">
                          {item.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 -mx-3 -mb-3 px-3 py-2 bg-chrome border-t border-hairline">
                      <span className="text-caption text-tertiary tabular-nums truncate">
                        v{item.version}
                      </span>

                      {installedRecord ? (
                        installedRecord.enabled ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isRemote && installedRecord.manifest.version !== item.version ? (
                              <Button
                                variant="primary"
                                size="xs"
                                disabled={installing}
                                onClick={async () => {
                                  setBusyId(item.id)
                                  try {
                                    if (item.bundledHtmlSource && onInstallAiHtmlApp) {
                                      await onInstallAiHtmlApp(item, item.bundledHtmlSource)
                                    } else {
                                      await onInstallManifest(item)
                                    }
                                  } finally {
                                    setBusyId(null)
                                  }
                                }}
                              >
                                {installing ? '更新中…' : `更新 v${item.version}`}
                              </Button>
                            ) : (
                              <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 text-caption text-success font-medium">
                                <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                已安装
                              </span>
                            )}
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => {
                                openPluginFromCenter(item.id)
                              }}
                            >
                              打开
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 text-caption text-warning font-medium">
                              已停用
                            </span>
                            <Button
                              variant="primary"
                              size="xs"
                              disabled={installing}
                              onClick={async () => {
                                setBusyId(item.id)
                                try {
                                  await onToggleEnabled(item.id, true)
                                } finally {
                                  setBusyId(null)
                                }
                              }}
                            >
                              {installing ? '启用中…' : '启用'}
                            </Button>
                          </div>
                        )
                      ) : (
                        <Button
                          variant="primary"
                          size="xs"
                          disabled={installing}
                          icon={<Plus className="w-3 h-3" strokeWidth={2} />}
                          onClick={async () => {
                            setBusyId(item.id)
                            try {
                              if (item.bundledHtmlSource && onInstallAiHtmlApp) {
                                await onInstallAiHtmlApp(item, item.bundledHtmlSource)
                              } else {
                                await onInstallManifest(item)
                              }
                            } finally {
                              setBusyId(null)
                            }
                          }}
                        >
                          {installing ? '安装中…' : '安装'}
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            )}
          </div>
        )}

        {/* Tab 3: AI Offline Plugin Builder + Manual Creation Modes */}
        {tab === 'create' && (
          <div className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden">
            {createMode !== 'ai-builder' && (
              <div className="shrink-0 px-5 py-2 border-b border-separator/60 bg-list/40 dark:bg-sidebar/30 flex flex-wrap items-center justify-between gap-2">
                <div data-guide-target="plugin-create-types" className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
                    onClick={() => setCreateMode('ai-builder')}
                    className="h-7 px-3 text-caption bg-window text-secondary hover:text-primary"
                  >
                    对话制作工具
                  </Button>
                  <Button
                    variant={createMode === 'transform' ? 'primary' : 'secondary'}
                    size="sm"
                    type="button"
                    onClick={() => setCreateMode('transform')}
                    className={`h-7 px-3 text-caption ${
                      createMode === 'transform' ? '' : 'bg-window text-secondary hover:text-primary'
                    }`}
                  >
                    自定义文本转换
                  </Button>
                  <Button
                    variant={createMode === 'web-tool' ? 'primary' : 'secondary'}
                    size="sm"
                    type="button"
                    icon={<Globe className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => setCreateMode('web-tool')}
                    className={`h-7 px-3 text-caption ${
                      createMode === 'web-tool' ? '' : 'bg-window text-secondary hover:text-primary'
                    }`}
                  >
                    在线 Web 网址
                  </Button>
                  <Button
                    variant={createMode === 'local-html' ? 'primary' : 'secondary'}
                    size="sm"
                    type="button"
                    icon={<FileCode2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => setCreateMode('local-html')}
                    className={`h-7 px-3 text-caption ${
                      createMode === 'local-html' ? '' : 'bg-window text-secondary hover:text-primary'
                    }`}
                  >
                    本地 HTML 文件
                  </Button>
                </div>
                <span className="min-w-0 truncate text-caption text-tertiary">
                  创建后自动保存并固定到快捷区
                </span>
              </div>
            )}

            {createMode === 'ai-builder' ? (
              <React.Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
                    正在加载工具制作面板…
                  </div>
                }
              >
                <AiPluginBuilderPanel
                  editingManifest={aiBuilderEditing?.manifest ?? null}
                  editingHtmlSource={aiBuilderEditing?.htmlSource ?? null}
                  initialThreadId={aiBuilderThreadId}
                  onConsumeInitialThreadId={() => setAiBuilderThreadId(null)}
                  installedPlugins={plugins}
                  onSelectExistingPlugin={(manifest) => void openAiBuilderForPlugin(manifest)}
                  onExportPlugin={onExportPlugin}
                  onClearEditing={() => setAiBuilderEditing(null)}
                  onSwitchManualMode={(mode) => setCreateMode(mode)}
                  onInstallManifest={onInstallManifest}
                  onInstallAiHtmlApp={onInstallAiHtmlApp}
                  onOpenPlugin={openPluginFromCenter}
                  onToast={onToast}
                />
              </React.Suspense>
            ) : createMode === 'local-html' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                  if (!localHtmlDragging) setLocalHtmlDragging(true)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setLocalHtmlDragging(false)
                  }
                }}
                onDrop={(e) => void handleDropLocalHtml(e, 'create')}
                className="flex-1 overflow-y-auto mv-thin-scroll p-6 max-w-2xl space-y-4"
              >
                <p className="text-caption text-secondary leading-relaxed">
                  将本机 HTML 工具、离线文档、交互式报表或静态单页封装为插件，在应用内独立访问（离线可用，自动支持同目录 CSS / JS / 图片与子页面）
                </p>
                <div
                  className={`rounded-xl border p-3.5 space-y-2 transition-colors duration-[var(--mv-dur-fast)] ${
                    localHtmlDragging
                      ? 'border-accent bg-accent-soft/40'
                      : 'border-separator/80 bg-list/40 dark:bg-sidebar/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-caption font-medium text-secondary">
                      本地 HTML 文件路径（.html / .htm，或含 index.html 的文件夹） *
                    </span>
                    <Button
                      variant="secondary"
                      size="xs"
                      type="button"
                      icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handlePickLocalHtmlFile('create')}
                    >
                      选择 HTML 文件…
                    </Button>
                  </div>
                  <input
                    type="text"
                    data-guide-target="plugin-create-form"
                    value={customLocalHtmlPath}
                    onChange={(e) => setCustomLocalHtmlPath(e.target.value)}
                    placeholder={isMac ? '/Users/you/tools/dashboard/index.html' : 'C:\\Tools\\dashboard\\index.html'}
                    className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 font-mono text-footnote text-primary focus:outline-none select-text"
                  />
                  <p className="text-caption text-tertiary">
                    可直接拖拽 .html 文件或静态网页文件夹到此区域，也可粘贴绝对路径或 file:// 地址；仅允许访问该文件所在目录及子目录，与在线网页会话隔离。
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-caption text-secondary">插件名称（留空自动取页面标题）</span>
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="如：本地数据看板"
                      className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-caption text-secondary">快捷简称</span>
                    <input
                      type="text"
                      value={customShortName}
                      onChange={(e) => setCustomShortName(e.target.value)}
                      placeholder="如：数据看板"
                      className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-caption text-secondary">简短描述</span>
                  <input
                    type="text"
                    value={customDesc}
                    onChange={(e) => setCustomDesc(e.target.value)}
                    placeholder="简短描述"
                    className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                  />
                </label>
                <div className="flex items-center gap-2 pt-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busyId === 'custom-create'}
                    icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                    onClick={() => void handleInstallCustom(true)}
                  >
                    安装并立即打开
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === 'custom-create'}
                    onClick={() => void handleInstallCustom(false)}
                  >
                    仅安装
                  </Button>
                </div>
              </div>
            ) : createMode === 'web-tool' ? (
              <div className="flex-1 overflow-y-auto mv-thin-scroll p-6 max-w-2xl space-y-4">
                <p className="text-caption text-secondary leading-relaxed">
                  将常用网页封装为插件，在应用内直接打开
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-caption text-secondary">插件名称 *</span>
                    <input
                      type="text"
                      data-guide-target="plugin-create-form"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="如：CyberChef 编解码"
                      className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-caption text-secondary">快捷简称</span>
                    <input
                      type="text"
                      value={customShortName}
                      onChange={(e) => setCustomShortName(e.target.value)}
                      placeholder="如：CyberChef"
                      className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-caption text-secondary">工具网址（HTTP 或 HTTPS） *</span>
                  <input
                    type="text"
                    value={customWebUrl}
                    onChange={(e) => setCustomWebUrl(e.target.value)}
                    placeholder="https://transform.tools/"
                    className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 font-mono text-footnote text-primary focus:outline-none select-text"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-caption text-secondary">简短描述</span>
                  <input
                    type="text"
                    value={customDesc}
                    onChange={(e) => setCustomDesc(e.target.value)}
                    placeholder="简短描述"
                    className="mv-field w-full h-7 px-2.5 rounded-md bg-window dark:bg-elevated border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                  />
                </label>
                <div className="flex items-center gap-2 pt-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busyId === 'custom-create'}
                    icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                    onClick={() => void handleInstallCustom(true)}
                  >
                    安装并立即打开
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === 'custom-create'}
                    onClick={() => void handleInstallCustom(false)}
                  >
                    仅安装
                  </Button>
                </div>
              </div>
            ) : (
              <SplitPane
                storageKey="mv:split:plugin-create"
                defaultRatio={54}
                minFirstPx={280}
                minSecondPx={220}
                stackBelowPx={640}
                first={
                  <div className="flex-1 min-w-0 h-full overflow-y-auto mv-thin-scroll p-5 space-y-3.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-caption font-semibold text-secondary">快速套用模板</span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {CUSTOM_TEMPLATES.map((tpl) => (
                          <Button variant="plain" size="xs"
                            key={tpl.label}
                            type="button"
                            onClick={() => {
                              setCustomName(tpl.name)
                              setCustomShortName(tpl.shortName)
                              setCustomDesc(tpl.desc)
                              const formatted = JSON.stringify(tpl.steps, null, 2)
                              setCustomSample(tpl.sample)
                              setDebouncedSample(tpl.sample)
                              setCustomOutputLang(tpl.outputLang)
                              setCustomStepsText(formatted)
                              setDebouncedStepsText(formatted)
                            }}
                          >
                            {tpl.label}
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="space-y-1 min-w-0">
                        <span className="text-caption text-secondary">插件名称 *</span>
                        <input
                          type="text"
                          data-guide-target="plugin-create-form"
                          value={customName}
                          onChange={(e) => setCustomName(e.target.value)}
                          placeholder="如：ERP 单号转 SQL"
                          className="mv-field w-full h-7 px-2.5 rounded-md bg-window border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                        />
                      </label>
                      <label className="space-y-1 min-w-0">
                        <span className="text-caption text-secondary">侧边栏简称</span>
                        <input
                          type="text"
                          value={customShortName}
                          onChange={(e) => setCustomShortName(e.target.value)}
                          placeholder="如：单号SQL"
                          className="mv-field w-full h-7 px-2.5 rounded-md bg-window border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-end gap-2.5">
                      <label className="flex-1 min-w-[160px] space-y-1">
                        <span className="text-caption text-secondary">功能说明</span>
                        <input
                          type="text"
                          value={customDesc}
                          onChange={(e) => setCustomDesc(e.target.value)}
                          placeholder="简短描述"
                          className="mv-field w-full h-7 px-2.5 rounded-md bg-window border border-separator-strong/90 focus:border-accent focus:ring-[3px] focus:ring-accent/15 text-footnote text-primary focus:outline-none select-text"
                        />
                      </label>
                      <label className="w-[120px] shrink-0 space-y-1">
                        <span className="text-caption text-secondary">输出语言</span>
                        <Select controlSize="sm"
                          value={customOutputLang}
                          onChange={(e) => setCustomOutputLang(e.target.value)}
                        >
                          <option value="sql">SQL</option>
                          <option value="json">JSON</option>
                          <option value="text">纯文本</option>
                          <option value="markdown">Markdown</option>
                        </Select>
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-caption text-secondary">转换流水线步骤 (JSON steps)</span>
                      <textarea
                        value={customStepsText}
                        onChange={(e) => setCustomStepsText(e.target.value)}
                        spellCheck={false}
                        rows={9}
                        className="mv-field w-full p-2.5 rounded-lg bg-[var(--mv-code-card-bg)] border border-separator-strong/80 focus:border-accent focus:ring-[3px] focus:ring-accent/15 font-mono text-footnote leading-[19px] text-primary focus:outline-none select-text mv-thin-scroll"
                      />
                    </label>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === 'custom-create' || !customPreview.ok}
                        onClick={() => void handleInstallCustom(false)}
                      >
                        仅安装
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busyId === 'custom-create' || !customPreview.ok}
                        icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                        onClick={() => void handleInstallCustom(true)}
                      >
                        安装并立即使用
                      </Button>
                    </div>
                  </div>
                }
                second={
                  <div className="flex-1 min-w-0 h-full overflow-y-auto mv-thin-scroll flex flex-col p-5 space-y-3 bg-list/30 dark:bg-sidebar/20">
                    <div className="text-caption font-semibold text-secondary shrink-0">实时试运行预览</div>
                    <label className="flex-1 min-h-[120px] flex flex-col space-y-1">
                      <span className="text-caption text-tertiary shrink-0">测试输入</span>
                      <textarea
                        value={customSample}
                        onChange={(e) => setCustomSample(e.target.value)}
                        spellCheck={false}
                        className="mv-field flex-1 min-h-[96px] w-full p-2.5 rounded-lg bg-window border border-separator-strong/80 font-mono text-footnote leading-[19px] text-primary resize-none focus:outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/15 select-text mv-thin-scroll"
                      />
                    </label>

                    <div className="flex-1 min-h-[120px] flex flex-col space-y-1">
                      <span className="text-caption text-tertiary shrink-0">实时输出</span>
                      <div
                        className={`flex-1 min-h-[96px] p-2.5 rounded-lg border font-mono text-footnote leading-[19px] overflow-auto mv-thin-scroll whitespace-pre-wrap select-text ${
                          customPreview.ok
                            ? 'bg-[var(--mv-code-card-bg)] border-separator/80 text-primary'
                            : 'bg-danger-soft/50 border-danger/40 text-danger'
                        }`}
                      >
                        {customPreview.ok ? customPreview.output : `语法或执行错误：${customPreview.error}`}
                      </div>
                    </div>
                  </div>
                }
              />
            )}
          </div>
        )}
      </div>
      <PortalMenu
        open={Boolean(cardMoreMenu)}
        anchorEl={cardMoreMenu?.anchor ?? null}
        align="right"
        widthClass="w-44"
        onClose={() => setCardMoreMenu(null)}
      >
        {cardMoreMenu && (() => {
          const rec = cardMoreMenu.record
          const m = rec.manifest
          const localHtml = m.kind === 'web-tool' && isLocalHtmlFileUrl(m.webUrl)
          const canIterateWithAi =
            m.kind === 'ai-tool' || m.kind === 'script' || Boolean(m.aiAppGenerated)
          return (
            <>
              {canIterateWithAi && (
                <MenuItem
                  icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
                  label="AI 对话改造…"
                  onSelect={() => void openAiBuilderForPlugin(m)}
                />
              )}
              {m.kind === 'web-tool' && !m.aiAppGenerated && (
                <MenuItem
                  icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label={localHtml ? '编辑本地 HTML 入口' : '编辑网页入口'}
                  onSelect={() => {
                    const displayAddr = localHtml
                      ? formatLocalHtmlDisplayPath(m.webUrl || '')
                      : m.webUrl || ''
                    setEditingWebEntry({
                      id: m.id,
                      name: m.name,
                      shortName: m.shortName || '',
                      webUrl: displayAddr,
                      origName: m.name,
                      origUrl: displayAddr,
                      isLocalHtml: localHtml
                    })
                  }}
                />
              )}
              {m.kind !== 'builtin-ui' && (
                <MenuItem
                  icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="导出 .mvplugin.json"
                  onSelect={() => void onExportPlugin(m.id)}
                />
              )}
              {(m.kind === 'web-tool' || m.kind !== 'builtin-ui') && <MenuSeparator />}
              <MenuItem
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="卸载插件"
                danger
                onSelect={() => void onUninstallPlugin(m.id)}
              />
            </>
          )
        })()}
      </PortalMenu>
    </PluginSheet>
  )
}
