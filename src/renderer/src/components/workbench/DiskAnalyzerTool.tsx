import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  File,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Info,
  Layers,
  Lock,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import {
  buildDiskReportMarkdown,
  collectDiskScopedAnalytics,
  dedupeStagedPaths,
  hasSignificantSparseGap,
  matchRemovedDiskPaths,
  DISK_CATEGORY_META,
  formatBytes,
  formatPercent,
  getDiskSectorColor,
  getNodeSize,
  isProtectedSystemPath,
  pruneDeletedPathsFromScan,
  type DiskDeleteMode,
  type DiskFileCategory,
  type DiskOpenItemMode,
  type DiskQuickLocation,
  type DiskScanProgress,
  type DiskScanResult,
  type DiskSizeMetric,
  type DiskStagedItem,
  type DiskTopFile,
  type DiskTreeNode,
  type DiskVolumeInfo
} from '@shared/diskAnalyzer'
import { DISK_ANALYZER_PLUGIN_ID } from '@shared/workbenchPlugins'
import { useStoredChoice } from '../../utils/prefs'
import {
  Button,
  Checkbox,
  DropdownSelect,
  EmptyState,
  FilterChip,
  hasOpenPortalMenu,
  IconButton,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  SearchField,
  SegmentedControl,
  StandalonePluginContext,
  useConfirm
} from '../../ui'
import { isConfirmDialogOpen } from '../../hooks/useHotkeys'
import { isPageGuideTourOpen } from '../../ui/PageGuide'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { scrollItemIntoView } from '../../utils/scrollItemIntoView'
import { SplitPane } from './SplitPane'
import { WorkbenchLayout, type WorkbenchToolProps } from './WorkbenchLayout'
import { DiskCategoryView } from './disk/DiskCategoryView'
import { DiskCollectorDrawer } from './disk/DiskCollectorDrawer'
import { DiskHomeOverview, type RecentDiskScan } from './disk/DiskHomeOverview'
import { DiskSunburstChart } from './disk/DiskSunburstChart'
import { DiskTreemapChart } from './disk/DiskTreemapChart'

type ViewMode = 'sunburst' | 'treemap' | 'categories' | 'top-files'
type TypeFilter = 'all' | 'dir' | 'file'
type SortKey = 'size' | 'name' | 'count' | 'mtime'

const RECENT_STORAGE_KEY = 'mv:disk-analyzer:recent'
const MAX_RECENT_SCANS = 6
const LIST_PAGE_STEP = 150

function readRecentScans(): RecentDiskScan[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is RecentDiskScan =>
          item &&
          typeof item.path === 'string' &&
          typeof item.name === 'string' &&
          typeof item.sizeBytes === 'number' &&
          typeof item.scannedAt === 'number'
      )
      .slice(0, MAX_RECENT_SCANS)
  } catch {
    return []
  }
}

function saveRecentScan(entry: RecentDiskScan): RecentDiskScan[] {
  const prev = readRecentScans().filter((r) => r.path !== entry.path)
  const next = [entry, ...prev].slice(0, MAX_RECENT_SCANS)
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage quota errors
  }
  return next
}

function normalizeDiskComparePath(rawPath: string): string {
  if (!rawPath) return ''
  const isWin = /^[a-zA-Z]:/.test(rawPath) || rawPath.startsWith('\\\\')
  const unified = (isWin ? rawPath.replaceAll('\\', '/') : rawPath).replace(/\/{2,}/g, '/')
  if (/^[a-zA-Z]:\/?$/.test(unified)) return `${unified[0].toLowerCase()}:/`
  const stripped = unified.length > 1 ? unified.replace(/\/+$/, '') : unified
  return isWin ? stripped.toLowerCase() : stripped
}

function isSameDiskPath(a: string, b: string): boolean {
  return normalizeDiskComparePath(a) === normalizeDiskComparePath(b)
}

function isStrictDescendantDiskPath(candidatePath: string, dirPath: string): boolean {
  const c = normalizeDiskComparePath(candidatePath)
  const d = normalizeDiskComparePath(dirPath)
  if (!c || !d || c === d) return false
  const prefix = d.endsWith('/') ? d : `${d}/`
  return c.startsWith(prefix)
}

function findNodeByPath(root: DiskTreeNode | null, targetPath: string): DiskTreeNode | null {
  if (!root) return null
  if (isSameDiskPath(root.path, targetPath)) return root
  if (!root.children) return null
  for (const child of root.children) {
    if (child.kind === 'other-bucket') continue
    if (isSameDiskPath(child.path, targetPath)) return child
    if (child.kind === 'dir' && child.children && isStrictDescendantDiskPath(targetPath, child.path)) {
      const hit = findNodeByPath(child, targetPath)
      if (hit) return hit
    }
  }
  return null
}

function buildBreadcrumbs(root: DiskTreeNode, targetPath: string): DiskTreeNode[] {
  if (isSameDiskPath(root.path, targetPath)) return [root]
  const trail: DiskTreeNode[] = [root]
  let current: DiskTreeNode = root
  while (current.children) {
    const next = current.children.find(
      (c) =>
        c.kind === 'dir' &&
        (isSameDiskPath(c.path, targetPath) || isStrictDescendantDiskPath(targetPath, c.path))
    )
    if (!next) break
    trail.push(next)
    if (isSameDiskPath(next.path, targetPath)) break
    current = next
  }
  return trail
}

function truncateMiddle(text: string, maxLen = 68): string {
  if (!text || text.length <= maxLen) return text
  const keep = Math.floor((maxLen - 1) / 2)
  return `${text.slice(0, keep)}…${text.slice(text.length - keep)}`
}

export default function DiskAnalyzerTool(tool: WorkbenchToolProps) {
  const confirm = useConfirm()
  const visible = useContext(StandalonePluginContext)?.visible ?? true
  const { onToast } = tool
  const isMac = tool.isMac ?? (typeof navigator !== 'undefined' && /mac/i.test(navigator.platform))

  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  )
  useEffect(() => {
    const root = document.documentElement
    const update = () => setIsDark(root.classList.contains('dark'))
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const [screen, setScreen] = useState<'overview' | 'workspace'>('overview')
  const [volumes, setVolumes] = useState<DiskVolumeInfo[]>([])
  const [quickLocations, setQuickLocations] = useState<DiskQuickLocation[]>([])
  const [recentScans, setRecentScans] = useState<RecentDiskScan[]>(() => readRecentScans())
  const [loadingMeta, setLoadingMeta] = useState(visible)
  const [overviewRevision, setOverviewRevision] = useState(0)
  const refreshOverview = useCallback(() => setOverviewRevision((revision) => revision + 1), [])

  const [scanning, setScanning] = useState(false)
  const [scanningPath, setScanningPath] = useState<string>('')
  const [progress, setProgress] = useState<DiskScanProgress | null>(null)
  const [scanResult, setScanResult] = useState<DiskScanResult | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)

  const [navHistory, setNavHistory] = useState<string[]>([])
  const [navIndex, setNavIndex] = useState(-1)
  const [viewMode, setViewMode] = useStoredChoice<ViewMode>(
    'mv:diskAnalyzer:viewMode',
    ['sunburst', 'treemap', 'categories', 'top-files'] as const,
    'sunburst'
  )
  // Default to actual allocated disk usage so sparse/VM/iCloud files (e.g. Docker.raw) never inflate totals past physical disk capacity.
  const [metric, setMetric] = useStoredChoice<DiskSizeMetric>(
    'mv:diskAnalyzer:metric',
    ['allocated', 'logical'] as const,
    'allocated'
  )
  const [workspaceDragOver, setWorkspaceDragOver] = useState(false)
  const [hoveredPath, setHoveredPath] = useState<string | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [checkedItems, setCheckedItems] = useState<Map<string, DiskStagedItem>>(() => new Map())
  const [stagedItems, setStagedItems] = useState<DiskStagedItem[]>([])
  const [deleting, setDeleting] = useState(false)
  const [removedSize, setRemovedSize] = useState({ size: 0, diskSize: 0 })
  const removedBytes = getNodeSize(removedSize, metric)

  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [sortKey, setSortKey] = useState<SortKey>('size')
  const [categoryFilter, setCategoryFilter] = useState<DiskFileCategory | null>(null)
  const [listLimit, setListLimit] = useState(LIST_PAGE_STEP)
  const [skippedBannerDismissed, setSkippedBannerDismissed] = useState(false)

  const [contextMenu, setContextMenu] = useState<{
    node: DiskTreeNode | null
    topFile?: DiskTopFile
    x: number
    y: number
  } | null>(null)
  const [reportMenuOpen, setReportMenuOpen] = useState(false)
  const reportBtnRef = useRef<HTMLButtonElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const listContainerRef = useRef<HTMLDivElement | null>(null)
  const scanningRef = useRef(false)
  scanningRef.current = scanning
  const scanResultRef = useRef<DiskScanResult | null>(null)
  scanResultRef.current = scanResult
  const scanSeqRef = useRef(0)
  const activeScanIdRef = useRef<string | null>(null)

  const homeDir = useMemo(
    () => quickLocations.find((l) => l.kind === 'home')?.path ?? '',
    [quickLocations]
  )
  const vaultDir = useMemo(
    () => quickLocations.find((l) => l.kind === 'vault')?.path ?? null,
    [quickLocations]
  )

  const inferPlatform = useCallback(
    (samplePath: string): NodeJS.Platform => {
      if (isMac) return 'darwin'
      if (/^[A-Za-z]:[\\/]/.test(samplePath) || samplePath.startsWith('\\\\')) return 'win32'
      return typeof navigator !== 'undefined' && /win/i.test(navigator.platform) ? 'win32' : 'linux'
    },
    [isMac]
  )

  const checkProtected = useCallback(
    (targetPath: string) => {
      if (!targetPath) return { blocked: true, reason: '路径无效' }
      return isProtectedSystemPath(targetPath, inferPlatform(targetPath), homeDir, vaultDir)
    },
    [homeDir, inferPlatform, vaultDir]
  )

  useEffect(() => {
    if (!visible) {
      setLoadingMeta(false)
      return
    }
    let current = true
    setLoadingMeta(true)
    void Promise.all([
      window.api.diskListVolumes(),
      window.api.diskListQuickLocations()
    ]).then(([vols, locs]) => {
      if (!current) return
      setVolumes(vols)
      setQuickLocations(locs)
    }).catch((err) => {
      if (current) onToast(err instanceof Error ? err.message : '读取磁盘信息失败', 'error')
    }).finally(() => {
      if (current) setLoadingMeta(false)
    })
    return () => { current = false }
  }, [visible, overviewRevision, onToast])

  useEffect(() => {
    const off = window.api.onDiskScanProgress((next) => {
      if (!activeScanIdRef.current || next.scanId !== activeScanIdRef.current) return
      setProgress(next)
    })
    return () => {
      off()
      if (scanningRef.current) {
        void window.api.diskCancelScan(activeScanIdRef.current ?? undefined)
      }
    }
  }, [])

  const startScan = useCallback(
    async (targetPath: string) => {
      const normalizedTarget = targetPath.trim()
      if (!normalizedTarget) return
      const seq = ++scanSeqRef.current
      const scanId = `scan-${Date.now()}-${seq}`
      const prevScanId = activeScanIdRef.current
      activeScanIdRef.current = scanId
      if (prevScanId && scanningRef.current) {
        void window.api.diskCancelScan(prevScanId).catch(() => undefined)
      }
      // Every scan starts completely fresh and clears previous workspace/navigation/filter/basket history.
      setScreen('workspace')
      setScanning(true)
      setScanningPath(normalizedTarget)
      setProgress(null)
      setScanError(null)
      setScanResult(null)
      setNavHistory([])
      setNavIndex(-1)
      setRemovedSize({ size: 0, diskSize: 0 })
      setStagedItems([])
      setSkippedBannerDismissed(false)
      setHoveredPath(null)
      setSelectedPath(null)
      setCheckedItems(new Map())
      setSearchQuery('')
      setTypeFilter('all')
      setSortKey('size')
      setCategoryFilter(null)
      setListLimit(LIST_PAGE_STEP)
      setContextMenu(null)
      setReportMenuOpen(false)

      try {
        const result = await window.api.diskScanDirectory(normalizedTarget, scanId)
        if (scanSeqRef.current !== seq) return
        activeScanIdRef.current = null
        setScanning(false)
        setProgress(null)
        if (result.cancelled) {
          onToast('已取消磁盘扫描', 'info')
          setScreen('overview')
          return
        }
        setScanResult(result)
        setNavHistory([result.root.path])
        setNavIndex(0)
        setRecentScans(
          saveRecentScan({
            path: result.rootPath,
            name: result.root.name || result.rootPath,
            sizeBytes: result.root.size,
            diskSizeBytes: result.root.diskSize,
            scannedAt: Date.now()
          })
        )
      } catch (err) {
        if (scanSeqRef.current !== seq) return
        activeScanIdRef.current = null
        setScanning(false)
        setProgress(null)
        const msg = err instanceof Error ? err.message : '磁盘扫描失败'
        setScanError(msg)
        onToast(msg, 'error')
      }
    },
    [onToast]
  )

  const handleCancelScan = useCallback(async () => {
    try {
      await window.api.diskCancelScan(activeScanIdRef.current ?? progress?.scanId)
    } catch {
      // ignore
    }
  }, [progress?.scanId])

  const handleChooseDirectory = useCallback(async () => {
    try {
      const picked = await window.api.diskChooseDirectory()
      if (picked) {
        void startScan(picked)
      }
    } catch (err) {
      tool.onToast(err instanceof Error ? err.message : '打开目录选择器失败', 'error')
    }
  }, [startScan, tool])

  const activeFocusPath = navIndex >= 0 ? navHistory[navIndex] : scanResult?.root.path ?? ''

  const focusNode = useMemo<DiskTreeNode | null>(() => {
    if (!scanResult) return null
    return findNodeByPath(scanResult.root, activeFocusPath) ?? scanResult.root
  }, [activeFocusPath, scanResult])

  const breadcrumbs = useMemo<DiskTreeNode[]>(() => {
    if (!scanResult || !focusNode) return []
    return buildBreadcrumbs(scanResult.root, focusNode.path)
  }, [focusNode, scanResult])

  const canGoBack = navIndex > 0
  const canGoForward = navIndex >= 0 && navIndex < navHistory.length - 1
  const canGoUp = breadcrumbs.length > 1

  const navigateToPath = useCallback(
    (targetPath: string) => {
      if (!scanResult) return
      if (targetPath === activeFocusPath) return
      const truncated = navHistory.slice(0, navIndex + 1)
      truncated.push(targetPath)
      setNavHistory(truncated)
      setNavIndex(truncated.length - 1)
      setHoveredPath(null)
      setSelectedPath(null)
      setCheckedItems(new Map())
      setListLimit(LIST_PAGE_STEP)
    },
    [activeFocusPath, navHistory, navIndex, scanResult]
  )

  const handleGoBack = useCallback(() => {
    if (!canGoBack) return
    setNavIndex((i) => i - 1)
    setHoveredPath(null)
    setSelectedPath(null)
    setCheckedItems(new Map())
    setListLimit(LIST_PAGE_STEP)
  }, [canGoBack])

  const handleGoForward = useCallback(() => {
    if (!canGoForward) return
    setNavIndex((i) => i + 1)
    setHoveredPath(null)
    setSelectedPath(null)
    setCheckedItems(new Map())
    setListLimit(LIST_PAGE_STEP)
  }, [canGoForward])

  const handleGoUp = useCallback(() => {
    if (breadcrumbs.length <= 1) return
    const parent = breadcrumbs[breadcrumbs.length - 2]
    navigateToPath(parent.path)
  }, [breadcrumbs, navigateToPath])

  const stagedPathSet = useMemo(() => new Set(stagedItems.map((i) => i.path)), [stagedItems])

  const addItemsToStage = useCallback(
    (candidates: DiskStagedItem[]) => {
      const allowed: DiskStagedItem[] = []
      let blockedReason: string | null = null
      for (const item of candidates) {
        const guard = checkProtected(item.path)
        if (guard.blocked) {
          blockedReason = guard.reason || '受保护的系统路径无法加入清理篮'
        } else {
          allowed.push(item)
        }
      }
      if (allowed.length === 0) {
        if (blockedReason) tool.onToast(blockedReason, 'error')
        return
      }
      setStagedItems((prev) => dedupeStagedPaths([...prev, ...allowed]))
      if (blockedReason) {
        tool.onToast(`已加入 ${allowed.length} 项（已跳过受保护路径）`, 'info')
      }
    },
    [checkProtected, tool]
  )

  const toggleStageItem = useCallback(
    (item: DiskStagedItem) => {
      if (stagedPathSet.has(item.path)) {
        setStagedItems((prev) => prev.filter((p) => p.path !== item.path))
      } else {
        addItemsToStage([item])
      }
    },
    [addItemsToStage, stagedPathSet]
  )

  const executeDelete = useCallback(
    async (items: DiskStagedItem[], mode: DiskDeleteMode) => {
      const deduped = dedupeStagedPaths(items)
      if (deduped.length === 0 || deleting) return

      for (const item of deduped) {
        const guard = checkProtected(item.path)
        if (guard.blocked) {
          tool.onToast(`${guard.reason || '受保护路径'}：${item.name}`, 'error')
          return
        }
      }

      const expectedBytes = deduped.reduce(
        (sum, item) => sum + (metric === 'allocated' ? item.diskSize : item.size),
        0
      )
      const previewLines = deduped
        .slice(0, 5)
        .map((i) => `• ${i.name}（${formatBytes(metric === 'allocated' ? i.diskSize : i.size)}）`)
      if (deduped.length > 5) {
        previewLines.push(`• …以及其余 ${deduped.length - 5} 项`)
      }

      const trashWord = isMac ? '废纸篓' : '回收站'
      const confirmed = await confirm({
        title:
          mode === 'trash'
            ? `移至${trashWord}（${deduped.length} 项）？`
            : `永久删除 ${deduped.length} 项？`,
        message:
          mode === 'trash'
            ? `将把以下项目（共 ${formatBytes(expectedBytes)}）移至${trashWord}。清空${trashWord}后才会释放空间：\n\n${previewLines.join('\n')}`
            : `这些项目共 ${formatBytes(expectedBytes)}，删除后无法从${trashWord}恢复：\n\n${previewLines.join('\n')}`,
        confirmText: mode === 'trash' ? `移至${trashWord}` : '永久删除',
        cancelText: '取消',
        destructive: mode === 'permanent'
      })
      if (!confirmed) return

      setDeleting(true)
      try {
        const res = await window.api.diskDeleteItems(
          deduped.map((d) => d.path),
          mode
        )
        const deletedOk = new Set(res.results.filter((r) => r.ok).map((r) => r.path))
        if (deletedOk.size > 0) {
          const wasRemoved = matchRemovedDiskPaths(deletedOk)
          const rootFallback = scanResultRef.current?.root.path
          setScanResult((prev) => (prev ? pruneDeletedPathsFromScan(prev, deletedOk) : prev))
          setNavHistory((prev) => {
            const filtered = prev.filter((p) => !wasRemoved(p))
            const next = filtered.length > 0 ? filtered : rootFallback ? [rootFallback] : []
            setNavIndex((idx) => Math.max(0, Math.min(idx, next.length - 1)))
            return next
          })
          setSelectedPath((prev) => (prev && wasRemoved(prev) ? null : prev))
          setHoveredPath((prev) => (prev && wasRemoved(prev) ? null : prev))
          setStagedItems((prev) => prev.filter((item) => !wasRemoved(item.path)))
          setCheckedItems((prev) => new Map([...prev].filter(([itemPath]) => !wasRemoved(itemPath))))
          setRemovedSize((prev) => ({
            size: prev.size + res.totalFreedBytes,
            diskSize: prev.diskSize + res.totalFreedDiskBytes
          }))
          refreshOverview()
        }

        if (res.failedCount === 0) {
          const freed = metric === 'allocated' ? res.totalFreedDiskBytes : res.totalFreedBytes
          tool.onToast(
            `${mode === 'trash' ? `已移至${trashWord}` : '已彻底删除'} ${res.succeededCount} 项，共 ${formatBytes(freed)}`,
            'success'
          )
        } else {
          const firstErr = res.results.find((r) => !r.ok)?.error || '部分项目权限不足或被占用'
          tool.onToast(
            `成功 ${res.succeededCount} 项，失败 ${res.failedCount} 项：${firstErr}`,
            res.succeededCount > 0 ? 'info' : 'error'
          )
        }
      } catch (err) {
        tool.onToast(err instanceof Error ? err.message : '删除操作失败', 'error')
      } finally {
        setDeleting(false)
      }
    },
    [checkProtected, confirm, deleting, isMac, refreshOverview, metric, tool]
  )

  const handleOpenItem = useCallback(
    async (targetPath: string, mode: DiskOpenItemMode) => {
      try {
        await window.api.diskOpenItem(targetPath, mode)
      } catch (err) {
        tool.onToast(err instanceof Error ? err.message : '打开失败', 'error')
      }
    },
    [tool]
  )

  const handleCopyPath = useCallback(
    async (targetPath: string) => {
      const ok = await copyTextToClipboard(targetPath)
      if (ok) tool.onToast('已复制完整路径', 'success')
    },
    [tool]
  )

  const showTopFilesList =
    viewMode === 'top-files' || (viewMode === 'categories' && categoryFilter !== null)

  const scopedAnalytics = useMemo(
    () => (scanResult && focusNode ? collectDiskScopedAnalytics(scanResult, focusNode, metric) : null),
    [focusNode, metric, scanResult]
  )

  // Map top-level child paths of focusNode to their sector color so list dots match Sunburst & Treemap 1:1
  const sectorColorByPath = useMemo(() => {
    const map = new Map<string, string>()
    if (!focusNode?.children) return map
    const positiveRegular = focusNode.children
      .filter((c) => c.kind !== 'other-bucket' && getNodeSize(c, metric) > 0)
      .sort((a, b) => getNodeSize(b, metric) - getNodeSize(a, metric))
    positiveRegular.forEach((child, idx) => {
      map.set(child.path || child.id, getDiskSectorColor(idx, 0, isDark, false))
    })
    for (const child of focusNode.children) {
      const key = child.path || child.id
      if (!map.has(key)) {
        map.set(key, getDiskSectorColor(0, 0, isDark, true))
      }
    }
    return map
  }, [focusNode?.children, isDark, metric])

  const filteredChildren = useMemo<DiskTreeNode[]>(() => {
    if (!focusNode?.children || showTopFilesList) return []
    const q = searchQuery.trim().toLowerCase()
    const list = focusNode.children.filter((child) => {
      if (typeFilter === 'dir' && child.kind !== 'dir') return false
      if (typeFilter === 'file' && child.kind !== 'file') return false
      if (q && !child.name.toLowerCase().includes(q) && !child.path.toLowerCase().includes(q)) {
        return false
      }
      return true
    })

    const sorted = [...list]
    sorted.sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name, 'zh-CN')
      if (sortKey === 'count') {
        return b.fileCount + b.dirCount - (a.fileCount + a.dirCount)
      }
      if (sortKey === 'mtime') return b.mtimeMs - a.mtimeMs
      return getNodeSize(b, metric) - getNodeSize(a, metric)
    })
    return sorted
  }, [focusNode?.children, metric, searchQuery, showTopFilesList, sortKey, typeFilter])

  const filteredTopFiles = useMemo<DiskTopFile[]>(() => {
    if (!scopedAnalytics || !showTopFilesList) return []
    const source = categoryFilter
      ? (scopedAnalytics.categoryTopFiles[categoryFilter] ?? [])
      : scopedAnalytics.topFiles
    const q = searchQuery.trim().toLowerCase()
    const list = q
      ? source.filter(
          (file) => file.name.toLowerCase().includes(q) || file.path.toLowerCase().includes(q)
        )
      : source
    const sorted = [...list]
    sorted.sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name, 'zh-CN')
      if (sortKey === 'mtime') return b.mtimeMs - a.mtimeMs
      const sa = metric === 'allocated' ? a.diskSize : a.size
      const sb = metric === 'allocated' ? b.diskSize : b.size
      return sb - sa || b.size - a.size
    })
    return sorted
  }, [categoryFilter, metric, scopedAnalytics, searchQuery, showTopFilesList, sortKey])

  const visibleRowsCount = showTopFilesList ? filteredTopFiles.length : filteredChildren.length
  const visibleChildren = useMemo(
    () => filteredChildren.slice(0, listLimit),
    [filteredChildren, listLimit]
  )
  const visibleTopFiles = useMemo(
    () => filteredTopFiles.slice(0, listLimit),
    [filteredTopFiles, listLimit]
  )

  const checkableVisibleRows = useMemo(() => {
    const rows: readonly (DiskTreeNode | DiskTopFile)[] = showTopFilesList ? visibleTopFiles : visibleChildren
    return rows.filter((row) => !('kind' in row && row.kind === 'other-bucket') && !checkProtected(row.path).blocked)
  }, [checkProtected, showTopFilesList, visibleChildren, visibleTopFiles])

  const allVisibleChecked =
    checkableVisibleRows.length > 0 && checkableVisibleRows.every((row) => checkedItems.has(row.path))

  function setRowsChecked(rows: readonly (DiskTreeNode | DiskTopFile)[], checked: boolean) {
    setCheckedItems((prev) => {
      const next = new Map(prev)
      for (const row of rows) {
        if (checked) {
          const kind = 'kind' in row ? row.kind : 'file'
          if (kind === 'other-bucket') continue
          const { path, name, size, diskSize } = row
          next.set(path, { path, name, size, diskSize, kind })
        } else {
          next.delete(row.path)
        }
      }
      return next
    })
  }

  function handleStageChecked() {
    addItemsToStage([...checkedItems.values()])
    setCheckedItems(new Map())
  }

  // Keyboard navigation in workspace
  useEffect(() => {
    if (screen !== 'workspace' || !scanResult) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen()
      ) {
        return
      }
      const target = e.target as HTMLElement | null
      const inEditable = Boolean(
        target && (target.matches('input, textarea, select') || target.isContentEditable)
      )

      if (e.key === 'Escape' && !inEditable && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (checkedItems.size > 0) {
          e.preventDefault()
          e.stopPropagation()
          setCheckedItems(new Map())
          return
        }
        if (categoryFilter) {
          e.preventDefault()
          e.stopPropagation()
          setCategoryFilter(null)
          return
        }
        if (selectedPath) {
          e.preventDefault()
          e.stopPropagation()
          setSelectedPath(null)
          setHoveredPath(null)
          return
        }
      }

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        if (!scanning && scanResult.rootPath) void startScan(scanResult.rootPath)
        return
      }

      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          handleGoBack()
          return
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          handleGoForward()
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          handleGoUp()
          return
        }
      }

      if (inEditable || target?.closest('button, a, [role="button"]')) return

      if (e.key === 'Backspace' && !e.metaKey && !e.ctrlKey) {
        if (canGoUp) {
          e.preventDefault()
          handleGoUp()
        }
        return
      }

      const rowPaths = showTopFilesList
        ? visibleTopFiles.map((f) => f.path)
        : visibleChildren.filter((c) => c.kind !== 'other-bucket').map((c) => c.path)

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (rowPaths.length === 0) return
        e.preventDefault()
        const curIdx = selectedPath ? rowPaths.indexOf(selectedPath) : -1
        const nextIdx =
          e.key === 'ArrowDown'
            ? curIdx < rowPaths.length - 1
              ? curIdx + 1
              : 0
            : curIdx > 0
              ? curIdx - 1
              : rowPaths.length - 1
        const nextPath = rowPaths[nextIdx]
        setSelectedPath(nextPath)
        setHoveredPath(nextPath)
        const rowEl = listContainerRef.current?.querySelector<HTMLElement>(
          `[data-disk-row="${CSS.escape(nextPath)}"]`
        )
        if (listContainerRef.current && rowEl) {
          scrollItemIntoView(listContainerRef.current, rowEl)
        }
        return
      }

      if (!selectedPath) return

      if (e.key === 'Enter' && !showTopFilesList) {
        const hit = visibleChildren.find((c) => c.path === selectedPath)
        if (hit && hit.kind === 'dir') {
          e.preventDefault()
          navigateToPath(hit.path)
        }
        return
      }

      if (e.key === ' ') {
        e.preventDefault()
        if (showTopFilesList) {
          const hit = visibleTopFiles.find((f) => f.path === selectedPath)
          if (hit) {
            toggleStageItem({
              path: hit.path,
              name: hit.name,
              kind: 'file',
              size: hit.size,
              diskSize: hit.diskSize
            })
          }
        } else {
          const hit = visibleChildren.find((c) => c.path === selectedPath)
          if (hit && hit.kind !== 'other-bucket') {
            toggleStageItem({
              path: hit.path,
              name: hit.name,
              kind: hit.kind === 'dir' ? 'dir' : 'file',
              size: hit.size,
              diskSize: hit.diskSize
            })
          }
        }
        return
      }

      if ((e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) && !deleting) {
        e.preventDefault()
        if (showTopFilesList) {
          const hit = visibleTopFiles.find((f) => f.path === selectedPath)
          if (hit) {
            void executeDelete(
              [{ path: hit.path, name: hit.name, kind: 'file', size: hit.size, diskSize: hit.diskSize }],
              'trash'
            )
          }
        } else {
          const hit = visibleChildren.find((c) => c.path === selectedPath)
          if (hit && hit.kind !== 'other-bucket') {
            void executeDelete(
              [
                {
                  path: hit.path,
                  name: hit.name,
                  kind: hit.kind === 'dir' ? 'dir' : 'file',
                  size: hit.size,
                  diskSize: hit.diskSize
                }
              ],
              'trash'
            )
          }
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown, false)
    return () => document.removeEventListener('keydown', handleKeyDown, false)
  }, [
    canGoUp,
    categoryFilter,
    checkedItems.size,
    deleting,
    executeDelete,
    handleGoBack,
    handleGoForward,
    handleGoUp,
    navigateToPath,
    scanResult,
    scanning,
    screen,
    selectedPath,
    showTopFilesList,
    startScan,
    toggleStageItem,
    visibleChildren,
    visibleTopFiles
  ])

  const handleExportReport = useCallback(
    async (action: 'copy' | 'insert' | 'create') => {
      if (!scanResult || !focusNode) return
      const md = buildDiskReportMarkdown(scanResult, focusNode, metric, removedBytes)
      if (action === 'copy') {
        const ok = await copyTextToClipboard(md)
        if (ok) tool.onToast('已复制 Markdown 空间分析报告', 'success')
      } else if (action === 'insert') {
        await tool.onInsertToNote(md)
      } else {
        const title = `磁盘空间报告 · ${focusNode.name || scanResult.rootPath}`
        await tool.onCreateNoteWithText(title, md)
      }
    },
    [focusNode, metric, removedBytes, scanResult, tool]
  )

  const focusTotalSize = focusNode ? getNodeSize(focusNode, metric) : 0
  const rootTotalSize = scanResult ? getNodeSize(scanResult.root, metric) : 0
  const trashLabel = isMac ? '在访达中显示' : '在资源管理器中显示'
  const trashName = isMac ? '废纸篓' : '回收站'

  return (
    <WorkbenchLayout
      pluginId={DISK_ANALYZER_PLUGIN_ID}
      title="磁盘空间分析"
      subtitle="可视化定位大文件与安全清理"
      icon={<HardDrive className="w-4 h-4" strokeWidth={1.75} />}
      plugins={tool.plugins}
      onClose={tool.onClose}
      onSwitchPlugin={tool.onSwitchPlugin}
      onOpenPluginCenter={tool.onOpenPluginCenter}
      onFind={() => searchInputRef.current?.focus()}
      flush
      headerActions={
        <div className="flex items-center gap-1.5 shrink-0">
          {screen === 'workspace' ? (
            <Button
              size="xs"
              variant="secondary"
              icon={<HardDrive className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setScreen('overview')}
            >
              磁盘概览
            </Button>
          ) : (scanning || scanResult) ? (
            <Button
              size="xs"
              variant="secondary"
              icon={
                scanning ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <HardDrive className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={() => setScreen('workspace')}
            >
              {scanning ? '查看进度' : '返回分析'}
            </Button>
          ) : null}
          <SegmentedControl<DiskSizeMetric>
            label="大小统计口径"
            size="sm"
            value={metric}
            options={[
              { value: 'allocated', label: '磁盘占用' },
              { value: 'logical', label: '逻辑大小' }
            ]}
            onChange={setMetric}
          />
          {screen === 'workspace' && (scanning || scanResult) && (
            <Button
              size="xs"
              variant="secondary"
              icon={
                <RefreshCw
                  className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`}
                  strokeWidth={1.75}
                />
              }
              onClick={() => {
                if (scanning) void handleCancelScan()
                else if (scanResult) void startScan(scanResult.rootPath)
              }}
            >
              {scanning ? '停止' : '重新扫描'}
            </Button>
          )}
          {screen === 'workspace' && scanResult && (
            <>
              <Button
                ref={reportBtnRef}
                size="xs"
                variant="plain"
                icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => setReportMenuOpen((v) => !v)}
              >
                报告
                <ChevronDown className="w-3 h-3 opacity-70" strokeWidth={1.75} />
              </Button>
              <PortalMenu
                open={reportMenuOpen}
                anchorEl={reportBtnRef.current}
                align="right"
                onClose={() => setReportMenuOpen(false)}
              >
                <MenuItem
                  icon={<Copy className="w-3.5 h-3.5" />}
                  label="复制 Markdown 报告"
                  onSelect={() => void handleExportReport('copy')}
                />
                {tool.hasActiveNote && (
                  <MenuItem
                    icon={<FileText className="w-3.5 h-3.5" />}
                    label="插入到当前笔记"
                    onSelect={() => void handleExportReport('insert')}
                  />
                )}
                {tool.canCreateNote && (
                  <MenuItem
                    icon={<FilePlus2 className="w-3.5 h-3.5" />}
                    label="存为新笔记"
                    onSelect={() => void handleExportReport('create')}
                  />
                )}
              </PortalMenu>
            </>
          )}
        </div>
      }
      toolbar={
        screen === 'workspace' ? (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-0.5 shrink-0">
                <IconButton
                  size="xs"
                  label="后退"
                  shortcut="Alt+←"
                  disabled={!canGoBack}
                  onClick={handleGoBack}
                >
                  <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  label="前进"
                  shortcut="Alt+→"
                  disabled={!canGoForward}
                  onClick={handleGoForward}
                >
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  label="上级目录"
                  shortcut="Alt+↑"
                  disabled={!canGoUp}
                  onClick={handleGoUp}
                >
                  <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>

              {/* Clickable Breadcrumb */}
              <div className="flex items-center gap-0.5 min-w-0 flex-1 overflow-x-auto mv-thin-scroll py-0.5">
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1
                  return (
                    <React.Fragment key={crumb.path}>
                      {idx > 0 && (
                        <ChevronRight className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
                      )}
                      <button
                        type="button"
                        data-composite-row
                        onClick={() => navigateToPath(crumb.path)}
                        title={crumb.path}
                        className={`px-2 py-0.5 rounded-md text-caption truncate max-w-[160px] shrink-0 transition-colors ${
                          isLast
                            ? 'bg-subtle font-semibold text-primary'
                            : 'text-secondary hover:text-primary hover:bg-subtle/70'
                        }`}
                      >
                        {crumb.name || crumb.path}
                      </button>
                    </React.Fragment>
                  )
                })}
                {breadcrumbs.length === 0 && scanningPath && (
                  <span className="px-2 text-caption text-secondary font-mono truncate">
                    {scanningPath}
                  </span>
                )}
              </div>
            </div>

            <div data-guide-target="disk-view-switcher" className="shrink-0">
              <SegmentedControl<ViewMode>
                label="空间分析视图"
                size="sm"
                value={viewMode}
                options={[
                  { value: 'sunburst', label: '旭日图' },
                  { value: 'treemap', label: '矩形树图' },
                  { value: 'categories', label: '文件分类' },
                  { value: 'top-files', label: '大文件排行' }
                ]}
                onChange={(next) => {
                  setViewMode(next)
                  if (next !== 'categories') setCategoryFilter(null)
                  setListLimit(LIST_PAGE_STEP)
                }}
              />
            </div>
          </div>
        ) : undefined
      }
      statusBar={
        screen === 'workspace' && scanResult && focusNode ? (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-caption text-tertiary tabular-nums truncate">
              <span className="text-secondary font-medium">
                当前目录 {formatBytes(focusTotalSize)}
              </span>
              <span>·</span>
              <span>{focusNode.fileCount.toLocaleString()} 文件</span>
              <span>·</span>
              <span>{focusNode.dirCount.toLocaleString()} 目录</span>
              <span>·</span>
              <span>{metric === 'allocated' ? '实际磁盘占用' : '逻辑大小'}</span>
              <span>·</span>
              <span>扫描耗时 {(scanResult.elapsedMs / 1000).toFixed(2)}s</span>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 tabular-nums text-caption">
              {removedBytes > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-success-soft text-success font-medium">
                  已处理 {formatBytes(removedBytes)}
                </span>
              )}
              {stagedItems.length > 0 && (
                <span className="text-accent font-medium">
                  清理篮 {stagedItems.length} 项
                </span>
              )}
            </div>
          </div>
        ) : (
          <span>本地离线扫描 · 支持拖入目录 · 系统关键目录默认受保护</span>
        )
      }
    >
      {screen === 'overview' ? (
        <DiskHomeOverview
          volumes={volumes}
          quickLocations={quickLocations}
          recentScans={recentScans}
          metric={metric}
          isMac={isMac}
          loading={visible && loadingMeta}
          activeWorkspace={
            scanning || scanResult
              ? {
                  path: scanning ? scanningPath : scanResult!.rootPath,
                  scanning,
                  progress
                }
              : null
          }
          onReturnToWorkspace={() => setScreen('workspace')}
          onCancelScan={() => void handleCancelScan()}
          onScanPath={(p) => void startScan(p)}
          onChooseDirectory={() => void handleChooseDirectory()}
          onRefresh={refreshOverview}
          onClearRecent={() => {
            try {
              localStorage.removeItem(RECENT_STORAGE_KEY)
            } catch {
              // ignore
            }
            setRecentScans([])
          }}
        />
      ) : (
        <div
          className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window relative"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault()
              if (!workspaceDragOver) setWorkspaceDragOver(true)
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setWorkspaceDragOver(false)
            }
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setWorkspaceDragOver(false)
            const files = Array.from(e.dataTransfer.files ?? [])
            if (files.length === 0) return
            const firstPath = window.api?.getPathForFile?.(files[0])
            if (firstPath) void startScan(firstPath)
          }}
        >
          {workspaceDragOver && (
            <div className="absolute inset-3 z-30 rounded-xl border-2 border-dashed border-accent bg-accent-soft/95 flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload className="w-8 h-8 text-accent" strokeWidth={1.75} />
              <div className="text-headline text-primary">释放以扫描新目录</div>
              <div className="text-caption text-secondary">支持任意本地磁盘或文件夹</div>
            </div>
          )}

          {/* Scanning progress bar */}
          {scanning && (
            <div className="shrink-0 px-4 py-2.5 bg-accent-soft/60 border-b border-separator flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 text-footnote text-primary font-medium">
                  <RefreshCw className="w-3.5 h-3.5 text-accent animate-spin shrink-0" strokeWidth={2} />
                  <span>
                    {progress?.phase === 'finalizing' ? '正在整理目录树…' : '正在高速扫描目录…'}
                  </span>
                  {progress && (
                    <span className="text-accent tabular-nums">
                      {formatBytes(
                        metric === 'allocated' ? progress.scannedDiskBytes : progress.scannedBytes
                      )}
                    </span>
                  )}
                  {progress && (
                    <span className="text-caption text-secondary tabular-nums">
                      ({progress.scannedFiles.toLocaleString()} 文件 ·{' '}
                      {progress.scannedDirs.toLocaleString()} 目录
                      {progress.elapsedMs > 200
                        ? ` · ${Math.round(
                            ((progress.scannedFiles + progress.scannedDirs) / progress.elapsedMs) *
                              1000
                          ).toLocaleString()} 项/秒`
                        : ''}
                      )
                    </span>
                  )}
                </div>
                <div className="text-caption text-tertiary font-mono truncate">
                  {truncateMiddle(progress?.currentPath || scanningPath, 88)}
                </div>
              </div>
              <Button size="xs" variant="secondary" onClick={() => void handleCancelScan()}>
                取消扫描
              </Button>
            </div>
          )}

          {/* Rescan error banner when keeping previous snapshot */}
          {!scanning && scanError && scanResult && (
            <div className="shrink-0 px-4 py-2 bg-danger-soft text-danger border-b border-separator flex items-center justify-between gap-3 text-caption">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">重新扫描失败：{scanError}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button size="xs" variant="secondary" onClick={() => void startScan(scanningPath || scanResult.rootPath)}>
                  重试
                </Button>
                <IconButton size="xs" label="关闭错误提示" onClick={() => setScanError(null)}>
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            </div>
          )}

          {/* Sparse / cloud placeholder notice when user manually switches to logical metric */}
          {!scanning &&
            metric === 'logical' &&
            focusNode &&
            hasSignificantSparseGap(focusNode.size, focusNode.diskSize) && (
              <div className="shrink-0 px-4 py-1.5 bg-subtle border-b border-separator flex items-center justify-between gap-3 text-caption text-secondary">
                <div className="flex items-center gap-2 min-w-0">
                  <Info className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                  <span className="truncate">
                    当前「逻辑大小」包含稀疏镜像（如 Docker.raw）、云盘占位或 APFS 压缩文件，实际占盘仅{' '}
                    <strong className="text-primary tabular-nums">{formatBytes(focusNode.diskSize)}</strong>
                  </span>
                </div>
                <Button size="xs" variant="secondary" onClick={() => setMetric('allocated')}>
                  切回磁盘占用
                </Button>
              </div>
            )}

          {/* Skipped OS permissions info banner */}
          {!scanning &&
            scanResult &&
            scanResult.skippedCount > 0 &&
            !skippedBannerDismissed && (
              <div className="shrink-0 px-4 py-2 bg-warning-soft/70 border-b border-separator flex items-center justify-between gap-3 text-caption text-secondary">
                <div className="flex items-center gap-2 min-w-0">
                  <Info className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
                  <span className="truncate">
                    已跳过 {scanResult.skippedCount} 个系统虚拟卷、跨卷挂载或无访问权限目录
                    {isMac ? '（如需扫描受保护目录，可在系统设置 → 隐私与安全性 → 完全磁盘访问权限中授权 MarkVault）' : ''}
                  </span>
                </div>
                <IconButton
                  size="xs"
                  label="关闭提示"
                  onClick={() => setSkippedBannerDismissed(true)}
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
            )}

          {/* Workspace body */}
          {scanning && !scanResult ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="w-12 h-12 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
                <HardDrive className="w-6 h-6 animate-pulse" strokeWidth={1.75} />
              </div>
              <div className="text-headline text-primary">正在扫描 {scanningPath}</div>
              <div className="text-body text-secondary tabular-nums max-w-md">
                {progress
                  ? `已发现 ${progress.scannedFiles.toLocaleString()} 个文件，累计 ${formatBytes(
                      metric === 'allocated' ? progress.scannedDiskBytes : progress.scannedBytes
                    )}`
                  : '正在初始化高并发离线扫描线程…'}
              </div>
            </div>
          ) : scanError && !scanResult ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <EmptyState
                icon={<AlertTriangle className="w-7 h-7 text-danger" strokeWidth={1.75} />}
                title="无法完成磁盘扫描"
                description={scanError}
                actions={
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setScreen('overview')}>
                      返回概览
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => void startScan(scanningPath)}>
                      重试
                    </Button>
                  </div>
                }
              />
            </div>
          ) : scanResult && focusNode ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <SplitPane
                storageKey="mv:disk-analyzer:split"
                defaultRatio={50}
                minRatio={30}
                maxRatio={70}
                minFirstPx={320}
                minSecondPx={340}
                stackBelowPx={760}
                className="flex-1 min-h-0"
                firstClassName="min-h-0 flex flex-col bg-window"
                secondClassName="min-h-0 flex flex-col bg-window"
                first={
                  <div key={viewMode} className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden">
                  {viewMode === 'sunburst' ? (
                    <DiskSunburstChart
                      focusNode={focusNode}
                      rootTotalSize={rootTotalSize}
                      metric={metric}
                      isDark={isDark}
                      canGoUp={canGoUp}
                      hoveredPath={hoveredPath}
                      selectedPath={selectedPath}
                      onHoverPath={setHoveredPath}
                      onSelectNode={(node) => setSelectedPath(node.path)}
                      onDrillDown={(node) => navigateToPath(node.path)}
                      onGoUp={handleGoUp}
                      onRescanFocus={() => void startScan(focusNode.path)}
                      onContextMenu={(node, x, y) => setContextMenu({ node, x, y })}
                    />
                  ) : viewMode === 'treemap' ? (
                    <DiskTreemapChart
                      focusNode={focusNode}
                      metric={metric}
                      isDark={isDark}
                      hoveredPath={hoveredPath}
                      selectedPath={selectedPath}
                      onHoverPath={setHoveredPath}
                      onSelectNode={(node) => setSelectedPath(node.path)}
                      onDrillDown={(node) => navigateToPath(node.path)}
                      onRescanFocus={() => void startScan(focusNode.path)}
                      onContextMenu={(node, x, y) => setContextMenu({ node, x, y })}
                    />
                  ) : viewMode === 'categories' ? (
                    <DiskCategoryView
                      categories={scopedAnalytics?.categories ?? []}
                      metric={metric}
                      isDark={isDark}
                      activeCategory={categoryFilter}
                      scopeLabel={
                        scopedAnalytics && !scopedAnalytics.isRootScope
                          ? focusNode.name || focusNode.path
                          : undefined
                      }
                      isPartialSubtree={scopedAnalytics?.isPartialSubtree}
                      onRescanScope={() => void startScan(focusNode.path)}
                      onSelectCategory={(cat) => {
                        setCategoryFilter(cat)
                        setListLimit(LIST_PAGE_STEP)
                      }}
                    />
                  ) : (() => {
                    const topPool = scopedAnalytics?.topFiles ?? []
                    const topTotal = topPool.reduce(
                      (s, f) => s + (metric === 'allocated' ? f.diskSize : f.size),
                      0
                    )
                    const topMax = topPool[0]
                      ? metric === 'allocated'
                        ? topPool[0].diskSize
                        : topPool[0].size
                      : 0
                    const catList = scopedAnalytics?.categories ?? []

                    return (
                      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
                        <div className="rounded-xl border border-separator bg-elevated p-4 space-y-2">
                          <div className="text-callout text-primary truncate">
                            {scopedAnalytics && !scopedAnalytics.isRootScope
                              ? `目录大文件排行 · ${focusNode.name}（Top ${topPool.length}）`
                              : `全盘大文件排行（Top ${topPool.length}）`}
                          </div>
                          <div className="text-caption text-secondary">
                            按当前「{metric === 'allocated' ? '实际磁盘占用' : '逻辑大小'}」自动捕获最大单文件，快速定位镜像、安装包、视频与日志归档。
                          </div>
                          {scopedAnalytics?.isPartialSubtree && (
                            <div className="rounded-lg bg-subtle px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption text-secondary">
                              <span>当前子目录含折叠项，深入扫描可检索全量单文件</span>
                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => void startScan(focusNode.path)}
                              >
                                深入扫描
                              </Button>
                            </div>
                          )}
                          <div className="pt-2 grid grid-cols-2 gap-2.5 tabular-nums">
                            <div className="rounded-lg bg-subtle p-2.5">
                              <div className="text-caption text-tertiary">Top 文件合计</div>
                              <div className="text-headline text-primary mt-0.5">
                                {formatBytes(topTotal)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-subtle p-2.5">
                              <div className="text-caption text-tertiary">最大单文件</div>
                              <div className="text-headline text-primary mt-0.5">
                                {formatBytes(topMax)}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="rounded-xl border border-separator bg-elevated p-4 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-callout text-primary">按类型快速筛选</span>
                            {categoryFilter && (
                              <Button
                                variant="link"
                                size="xs"
                                className="h-auto px-0"
                                onClick={() => setCategoryFilter(null)}
                              >
                                显示全部
                              </Button>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {catList.map((cat) => {
                              const meta = DISK_CATEGORY_META[cat.category]
                              const active = categoryFilter === cat.category
                              const availCount = scopedAnalytics?.categoryTopFiles[cat.category]?.length ?? 0
                              if (availCount === 0 && !active) return null
                              return (
                                <FilterChip
                                  key={cat.category}
                                  active={active}
                                  count={availCount}
                                  title={`${meta.label}：展示前 ${availCount} 大文件（共 ${cat.count.toLocaleString()} 个文件）`}
                                  onClick={() => {
                                    setCategoryFilter(active ? null : cat.category)
                                    setListLimit(LIST_PAGE_STEP)
                                  }}
                                >
                                  {meta.label}
                                </FilterChip>
                              )
                            })}
                          </div>
                        </div>
                      </div>
                    )
                  })()}
                  </div>
                }
                second={
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {/* Right pane header controls */}
                    <div className="shrink-0 px-3.5 py-2.5 border-b border-separator space-y-2">
                      <div className="flex items-center gap-2">
                        <SearchField
                          ref={searchInputRef}
                          value={searchQuery}
                          onValueChange={(v) => {
                            setSearchQuery(v)
                            setListLimit(LIST_PAGE_STEP)
                          }}
                          placeholder={
                            showTopFilesList ? '筛选大文件名或路径…' : '筛选当前目录名称或路径…'
                          }
                          shortcut={isMac ? '⌘F' : 'Ctrl+F'}
                          className="flex-1 h-7 text-footnote"
                        />
                        <DropdownSelect
                          ariaLabel="排序方式"
                          size="sm"
                          variant="pill"
                          align="right"
                          menuWidthClass="w-36"
                          value={sortKey}
                          options={[
                            { value: 'size', label: '大小降序' },
                            { value: 'name', label: '名称排序' },
                            ...(showTopFilesList ? [] : [{ value: 'count', label: '项目数' }]),
                            { value: 'mtime', label: '修改时间' }
                          ]}
                          onChange={(v) => setSortKey(v as SortKey)}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Checkbox
                            aria-label="全选当前可见项目"
                            checked={allVisibleChecked}
                            disabled={checkableVisibleRows.length === 0}
                            onChange={() => setRowsChecked(checkableVisibleRows, !allVisibleChecked)}
                          />
                          {!showTopFilesList && (
                            <div className="flex items-center gap-1 ml-1">
                              <FilterChip
                                active={typeFilter === 'all'}
                                onClick={() => setTypeFilter('all')}
                              >
                                全部
                              </FilterChip>
                              <FilterChip
                                active={typeFilter === 'dir'}
                                onClick={() => setTypeFilter('dir')}
                              >
                                文件夹
                              </FilterChip>
                              <FilterChip
                                active={typeFilter === 'file'}
                                onClick={() => setTypeFilter('file')}
                              >
                                文件
                              </FilterChip>
                            </div>
                          )}
                          {showTopFilesList && categoryFilter && (
                            <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent text-caption inline-flex items-center gap-1">
                              <span>{DISK_CATEGORY_META[categoryFilter].label}</span>
                              <IconButton
                                size="xs"
                                nativeTooltip
                                label="清除分类筛选"
                                className="w-4 h-4 text-accent hover:text-primary hover:bg-transparent"
                                onClick={() => setCategoryFilter(null)}
                              >
                                <X className="w-3 h-3" strokeWidth={1.75} />
                              </IconButton>
                            </span>
                          )}
                        </div>

                        {checkedItems.size > 0 && (
                          <Button
                            size="xs"
                            variant="primary"
                            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={handleStageChecked}
                          >
                            已选 {checkedItems.size} 项加入清理篮
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Truncated tree notice */}
                    {!showTopFilesList && focusNode.truncatedChildren && (
                      <div className="shrink-0 px-3.5 py-2 bg-subtle border-b border-separator flex items-center justify-between gap-2">
                        <span className="text-caption text-secondary">
                          为控制内存占用，此深层子目录已折叠明细（总大小统计仍完整准确）
                        </span>
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => void startScan(focusNode.path)}
                        >
                          深入扫描此目录
                        </Button>
                      </div>
                    )}

                    {/* List Body */}
                    <div
                      ref={listContainerRef}
                      className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll divide-y divide-separator"
                      onMouseLeave={() => setHoveredPath(null)}
                    >
                      {showTopFilesList ? (
                        visibleTopFiles.length === 0 ? (
                          <div className="p-8 text-center text-caption text-tertiary">
                            没有符合条件的大文件
                          </div>
                        ) : (
                          visibleTopFiles.map((file) => {
                            const sz = metric === 'allocated' ? file.diskSize : file.size
                            const scopeBase = scopedAnalytics && !scopedAnalytics.isRootScope ? focusTotalSize : rootTotalSize
                            const ratio = scopeBase > 0 ? sz / scopeBase : 0
                            const guard = checkProtected(file.path)
                            const isChecked = checkedItems.has(file.path)
                            const isStaged = stagedPathSet.has(file.path)
                            const isSelected = selectedPath === file.path
                            const catMeta = DISK_CATEGORY_META[file.category]
                            const catColor = isDark ? catMeta.darkColor : catMeta.lightColor
                            const sparseGap = hasSignificantSparseGap(file.size, file.diskSize)

                            return (
                              <div
                                key={file.path}
                                data-disk-row={file.path}
                                onMouseEnter={() => setHoveredPath(file.path)}
                                onClick={() => setSelectedPath(file.path)}
                                onContextMenu={(e) => {
                                  e.preventDefault()
                                  setContextMenu({ node: null, topFile: file, x: e.clientX, y: e.clientY })
                                }}
                                className={`group relative px-3.5 py-2 flex items-center gap-2.5 transition-colors cursor-default ${
                                  isSelected ? 'bg-selected' : 'hover:bg-subtle/80'
                                }`}
                              >
                                <Checkbox
                                  aria-label={`选择 ${file.name}`}
                                  disabled={guard.blocked}
                                  checked={isChecked}
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                  onChange={(e) => {
                                    e.stopPropagation()
                                    setRowsChecked([file], e.target.checked)
                                  }}
                                />
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: catColor }}
                                />
                                <File className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-body text-primary font-medium truncate" title={file.name}>
                                      {file.name}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-micro text-tertiary shrink-0">
                                      {catMeta.label}
                                    </span>
                                    {sparseGap && (
                                      <span
                                        title={`稀疏/云端占位或压缩文件：逻辑大小 ${formatBytes(file.size)}，实际占盘 ${formatBytes(file.diskSize)}`}
                                        className={`px-1.5 py-0.5 rounded-sm text-micro tabular-nums shrink-0 ${
                                          metric === 'logical'
                                            ? 'bg-warning-soft text-warning'
                                            : 'bg-subtle text-tertiary'
                                        }`}
                                      >
                                        {metric === 'logical'
                                          ? `实占 ${formatBytes(file.diskSize)}`
                                          : `逻辑 ${formatBytes(file.size)}`}
                                      </span>
                                    )}
                                    {guard.blocked && (
                                      <span
                                        title={guard.reason}
                                        className="px-1.5 py-0.5 rounded-sm bg-warning-soft text-micro text-warning inline-flex items-center gap-0.5 shrink-0"
                                      >
                                        <Lock className="w-2.5 h-2.5" />
                                        受保护
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="text-caption text-tertiary font-mono truncate"
                                    title={file.path}
                                  >
                                    {file.parentPath}
                                  </div>
                                </div>

                                <div className="w-24 shrink-0 text-right tabular-nums group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">
                                  <div className="text-footnote font-semibold text-primary">
                                    {formatBytes(sz)}
                                  </div>
                                  <div className="mt-1 h-1 w-full rounded-full bg-subtle overflow-hidden">
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: `${Math.min(100, Math.max(2, ratio * 100)).toFixed(1)}%`,
                                        backgroundColor: catColor
                                      }}
                                    />
                                  </div>
                                </div>

                                <div
                                  data-custom-bg-solid="true"
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-elevated border border-separator shadow-xs opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity"
                                >
                                  <IconButton
                                    size="xs"
                                    label={trashLabel}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleOpenItem(file.path, 'reveal')
                                    }}
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  </IconButton>
                                  {!guard.blocked && (
                                    <>
                                      <IconButton
                                        size="xs"
                                        label={isStaged ? '移出清理篮' : '加入清理篮'}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          toggleStageItem({
                                            path: file.path,
                                            name: file.name,
                                            kind: 'file',
                                            size: file.size,
                                            diskSize: file.diskSize
                                          })
                                        }}
                                      >
                                        {isStaged ? (
                                          <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                                        ) : (
                                          <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                                        )}
                                      </IconButton>
                                      <IconButton
                                        size="xs"
                                        danger
                                        label={`移至${trashName}`}
                                        disabled={deleting}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          void executeDelete(
                                            [
                                              {
                                                path: file.path,
                                                name: file.name,
                                                kind: 'file',
                                                size: file.size,
                                                diskSize: file.diskSize
                                              }
                                            ],
                                            'trash'
                                          )
                                        }}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      </IconButton>
                                    </>
                                  )}
                                </div>
                              </div>
                            )
                          })
                        )
                      ) : visibleChildren.length === 0 ? (
                        focusNode.truncatedChildren && !searchQuery ? (
                          <div className="p-8 text-center space-y-2.5">
                            <div className="text-body font-medium text-primary">
                              此深层目录明细已折叠（共 {formatBytes(focusTotalSize)}）
                            </div>
                            <div className="text-caption text-tertiary">
                              包含 {focusNode.fileCount.toLocaleString()} 个文件 · {focusNode.dirCount.toLocaleString()} 个子目录，未加载子项列表以节省内存
                            </div>
                            <Button
                              size="xs"
                              variant="primary"
                              icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void startScan(focusNode.path)}
                            >
                              深入扫描此目录
                            </Button>
                          </div>
                        ) : (
                          <div className="p-8 text-center text-caption text-tertiary">
                            {searchQuery ? '没有匹配的条目' : '此目录为空'}
                          </div>
                        )
                      ) : (
                        visibleChildren.map((node) => {
                          const sz = getNodeSize(node, metric)
                          const ratio = focusTotalSize > 0 ? sz / focusTotalSize : 0
                          const isOther = node.kind === 'other-bucket'
                          const guard = isOther ? { blocked: true, reason: '折叠汇总项' } : checkProtected(node.path)
                          const isChecked = !isOther && checkedItems.has(node.path)
                          const isStaged = !isOther && stagedPathSet.has(node.path)
                          const isHovered = !isOther && hoveredPath === node.path
                          const isSelected = !isOther && selectedPath === node.path
                          const dotColor =
                            sectorColorByPath.get(node.path || node.id) ??
                            (isDark ? DISK_CATEGORY_META.other.darkColor : DISK_CATEGORY_META.other.lightColor)
                          const sparseGap = !isOther && hasSignificantSparseGap(node.size, node.diskSize)

                          return (
                            <div
                              key={node.id}
                              data-disk-row={isOther ? undefined : node.path}
                              onMouseEnter={() => {
                                if (!isOther) setHoveredPath(node.path)
                              }}
                              onClick={() => {
                                if (!isOther) setSelectedPath(node.path)
                              }}
                              onDoubleClick={() => {
                                if (node.kind === 'dir') navigateToPath(node.path)
                              }}
                              onContextMenu={(e) => {
                                if (isOther) return
                                e.preventDefault()
                                setContextMenu({ node, x: e.clientX, y: e.clientY })
                              }}
                              className={`group relative px-3.5 py-2 flex items-center gap-2.5 transition-colors cursor-default ${
                                isSelected
                                  ? 'bg-selected'
                                  : isHovered
                                    ? 'bg-subtle'
                                    : 'hover:bg-subtle/70'
                              }`}
                            >
                              <Checkbox
                                aria-label={`选择 ${node.name}`}
                                disabled={isOther || guard.blocked}
                                checked={isChecked}
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  e.stopPropagation()
                                  setRowsChecked([node], e.target.checked)
                                }}
                              />
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: dotColor }}
                              />
                              {node.kind === 'dir' ? (
                                <Folder className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} />
                              ) : isOther ? (
                                <Layers className="w-4 h-4 text-tertiary shrink-0" strokeWidth={1.75} />
                              ) : (
                                <File className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
                              )}

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`text-body truncate ${
                                      isOther ? 'text-tertiary italic' : 'text-primary font-medium'
                                    }`}
                                    title={node.name}
                                  >
                                    {node.name}
                                  </span>
                                  {node.kind === 'dir' && (
                                    <span className="text-micro text-tertiary tabular-nums shrink-0">
                                      {(node.fileCount + node.dirCount).toLocaleString()} 项
                                    </span>
                                  )}
                                  {sparseGap && (
                                    <span
                                      title={`含稀疏/云端占位或压缩文件：逻辑大小 ${formatBytes(node.size)}，实际占盘 ${formatBytes(node.diskSize)}`}
                                      className={`px-1.5 py-0.5 rounded-sm text-micro tabular-nums shrink-0 ${
                                        metric === 'logical'
                                          ? 'bg-warning-soft text-warning'
                                          : 'bg-subtle text-tertiary'
                                      }`}
                                    >
                                      {metric === 'logical'
                                        ? `实占 ${formatBytes(node.diskSize)}`
                                        : `逻辑 ${formatBytes(node.size)}`}
                                    </span>
                                  )}
                                  {node.hasPermissionErrors && (
                                    <span
                                      title="包含部分受限或无法访问的子项"
                                      className="px-1 py-0.5 rounded-sm bg-warning-soft text-micro text-warning shrink-0"
                                    >
                                      部分受限
                                    </span>
                                  )}
                                  {!isOther && guard.blocked && (
                                    <span
                                      title={guard.reason}
                                      className="px-1.5 py-0.5 rounded-sm bg-warning-soft text-micro text-warning inline-flex items-center gap-0.5 shrink-0"
                                    >
                                      <Lock className="w-2.5 h-2.5" />
                                      系统保护
                                    </span>
                                  )}
                                  {node.truncatedChildren && (
                                    <Button
                                      size="xs"
                                      variant="secondary"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void startScan(node.path)
                                      }}
                                      className="h-5 px-1.5 text-micro"
                                    >
                                      可深入扫描
                                    </Button>
                                  )}
                                </div>
                              </div>

                              {/* Inline bar + percentage + size */}
                              <div
                                className={`w-32 shrink-0 flex items-center justify-end gap-2 tabular-nums transition-opacity ${
                                  !isOther ? 'group-hover:opacity-0 group-focus-within:opacity-0' : ''
                                }`}
                              >
                                <div className="w-14 h-1.5 rounded-full bg-subtle overflow-hidden hidden min-[960px]:block">
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${Math.min(100, Math.max(2, ratio * 100)).toFixed(1)}%`,
                                      backgroundColor: dotColor
                                    }}
                                  />
                                </div>
                                <div className="text-right min-w-[68px]">
                                  <div className="text-footnote font-semibold text-primary">
                                    {formatBytes(sz)}
                                  </div>
                                  <div className="text-micro text-tertiary">
                                    {formatPercent(sz, focusTotalSize)}
                                  </div>
                                </div>
                              </div>

                              {/* Hover quick actions */}
                              {!isOther && (
                                <div
                                  data-custom-bg-solid="true"
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-elevated border border-separator shadow-xs opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity"
                                >
                                  {node.kind === 'dir' && (
                                    <IconButton
                                      size="xs"
                                      label="进入文件夹"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        navigateToPath(node.path)
                                      }}
                                    >
                                      <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                                    </IconButton>
                                  )}
                                  <IconButton
                                    size="xs"
                                    label={trashLabel}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleOpenItem(node.path, 'reveal')
                                    }}
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  </IconButton>
                                  {!guard.blocked && (
                                    <>
                                      <IconButton
                                        size="xs"
                                        label={isStaged ? '移出清理篮' : '加入清理篮'}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          toggleStageItem({
                                            path: node.path,
                                            name: node.name,
                                            kind: node.kind === 'dir' ? 'dir' : 'file',
                                            size: node.size,
                                            diskSize: node.diskSize
                                          })
                                        }}
                                      >
                                        {isStaged ? (
                                          <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
                                        ) : (
                                          <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                                        )}
                                      </IconButton>
                                      <IconButton
                                        size="xs"
                                        danger
                                        label={`移至${trashName}`}
                                        disabled={deleting}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          void executeDelete(
                                            [
                                              {
                                                path: node.path,
                                                name: node.name,
                                                kind: node.kind === 'dir' ? 'dir' : 'file',
                                                size: node.size,
                                                diskSize: node.diskSize
                                              }
                                            ],
                                            'trash'
                                          )
                                        }}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      </IconButton>
                                    </>
                                  )}
                                  <IconButton
                                    size="xs"
                                    label="更多操作"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setContextMenu({ node, x: e.clientX, y: e.clientY })
                                    }}
                                  >
                                    <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  </IconButton>
                                </div>
                              )}
                            </div>
                          )
                        })
                      )}

                      {visibleRowsCount > listLimit && (
                        <div className="p-3 text-center">
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => setListLimit((n) => n + LIST_PAGE_STEP)}
                          >
                            显示更多（还有 {visibleRowsCount - listLimit} 项）
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                }
              />

              {/* Bottom DaisyDisk-style Collector Drawer */}
              <DiskCollectorDrawer
                trashLabel={isMac ? '废纸篓' : '回收站'}
                items={stagedItems}
                metric={metric}
                busy={deleting}
                onRemoveItem={(p) => setStagedItems((prev) => prev.filter((item) => item.path !== p))}
                onClear={() => setStagedItems([])}
                onTrashAll={() => void executeDelete(stagedItems, 'trash')}
                onPermanentDeleteAll={() => void executeDelete(stagedItems, 'permanent')}
              />
            </div>
          ) : null}
        </div>
      )}

      {/* Right-click context menu */}
      <PortalMenu
        open={Boolean(contextMenu)}
        point={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        onClose={() => setContextMenu(null)}
      >
        {contextMenu && (() => {
          const itemPath = contextMenu.node?.path ?? contextMenu.topFile?.path ?? ''
          const itemName = contextMenu.node?.name ?? contextMenu.topFile?.name ?? ''
          const itemKind: 'dir' | 'file' =
            contextMenu.node?.kind === 'dir' ? 'dir' : 'file'
          const itemSize = contextMenu.node?.size ?? contextMenu.topFile?.size ?? 0
          const itemDiskSize = contextMenu.node?.diskSize ?? contextMenu.topFile?.diskSize ?? 0
          const guard = checkProtected(itemPath)
          const isStaged = stagedPathSet.has(itemPath)

          return (
            <>
              {contextMenu.node?.kind === 'dir' && (
                <>
                  <MenuItem
                    icon={<ChevronRight className="w-3.5 h-3.5" />}
                    label="进入此文件夹"
                    onSelect={() => navigateToPath(itemPath)}
                  />
                  {contextMenu.node.truncatedChildren && (
                    <MenuItem
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      label="以此目录为根重新扫描"
                      onSelect={() => void startScan(itemPath)}
                    />
                  )}
                  <MenuSeparator />
                </>
              )}
              <MenuItem
                icon={<FolderOpen className="w-3.5 h-3.5" />}
                label={trashLabel}
                onSelect={() => void handleOpenItem(itemPath, 'reveal')}
              />
              <MenuItem
                icon={<ExternalLink className="w-3.5 h-3.5" />}
                label="使用默认应用打开"
                onSelect={() => void handleOpenItem(itemPath, 'open')}
              />
              <MenuItem
                icon={<Terminal className="w-3.5 h-3.5" />}
                label="在终端中打开"
                onSelect={() => void handleOpenItem(itemPath, 'terminal')}
              />
              <MenuItem
                icon={<Copy className="w-3.5 h-3.5" />}
                label="复制完整路径"
                onSelect={() => void handleCopyPath(itemPath)}
              />
              <MenuSeparator />
              <MenuItem
                icon={isStaged ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                label={isStaged ? '从清理篮移除' : '加入清理篮'}
                disabled={guard.blocked}
                onSelect={() =>
                  toggleStageItem({
                    path: itemPath,
                    name: itemName,
                    kind: itemKind,
                    size: itemSize,
                    diskSize: itemDiskSize
                  })
                }
              />
              <MenuItem
                icon={<Trash2 className="w-3.5 h-3.5" />}
                label={`移至${trashName}`}
                disabled={guard.blocked || deleting}
                onSelect={() =>
                  void executeDelete(
                    [
                      {
                        path: itemPath,
                        name: itemName,
                        kind: itemKind,
                        size: itemSize,
                        diskSize: itemDiskSize
                      }
                    ],
                    'trash'
                  )
                }
              />
              <MenuItem
                icon={<ShieldAlert className="w-3.5 h-3.5" />}
                label="彻底永久删除…"
                danger
                disabled={guard.blocked || deleting}
                onSelect={() =>
                  void executeDelete(
                    [
                      {
                        path: itemPath,
                        name: itemName,
                        kind: itemKind,
                        size: itemSize,
                        diskSize: itemDiskSize
                      }
                    ],
                    'permanent'
                  )
                }
              />
            </>
          )
        })()}
      </PortalMenu>
    </WorkbenchLayout>
  )
}
