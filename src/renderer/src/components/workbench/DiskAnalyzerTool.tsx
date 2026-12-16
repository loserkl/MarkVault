import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  X
} from 'lucide-react'
import {
  buildDiskReportMarkdown,
  dedupeStagedPaths,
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
import {
  Button,
  Checkbox,
  DropdownSelect,
  EmptyState,
  FilterChip,
  IconButton,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  SearchField,
  SegmentedControl,
  useConfirm
} from '../../ui'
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

function findNodeByPath(root: DiskTreeNode | null, targetPath: string): DiskTreeNode | null {
  if (!root) return null
  if (root.path === targetPath) return root
  if (!root.children) return null
  for (const child of root.children) {
    if (child.kind === 'other-bucket') continue
    if (child.path === targetPath) return child
    if (child.kind === 'dir' && child.children) {
      const prefix = child.path.endsWith('/') || child.path.endsWith('\\') ? child.path : `${child.path}`
      if (targetPath.startsWith(prefix)) {
        const hit = findNodeByPath(child, targetPath)
        if (hit) return hit
      }
    }
  }
  return null
}

function buildBreadcrumbs(root: DiskTreeNode, targetPath: string): DiskTreeNode[] {
  if (root.path === targetPath) return [root]
  const trail: DiskTreeNode[] = [root]
  let current: DiskTreeNode = root
  while (current.children) {
    const next = current.children.find((c) => {
      if (c.kind !== 'dir') return false
      if (c.path === targetPath) return true
      const sep = c.path.includes('\\') && !c.path.startsWith('/') ? '\\' : '/'
      const prefix = c.path.endsWith(sep) ? c.path : `${c.path}${sep}`
      return targetPath.startsWith(prefix)
    })
    if (!next) break
    trail.push(next)
    if (next.path === targetPath) break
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
  const isMac = tool.isMac ?? true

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
  const [loadingMeta, setLoadingMeta] = useState(true)

  const [scanning, setScanning] = useState(false)
  const [scanningPath, setScanningPath] = useState<string>('')
  const [progress, setProgress] = useState<DiskScanProgress | null>(null)
  const [scanResult, setScanResult] = useState<DiskScanResult | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)

  const [navHistory, setNavHistory] = useState<string[]>([])
  const [navIndex, setNavIndex] = useState(-1)
  const [viewMode, setViewMode] = useState<ViewMode>('sunburst')
  const [metric, setMetric] = useState<DiskSizeMetric>('logical')
  const [hoveredPath, setHoveredPath] = useState<string | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(() => new Set())
  const [stagedItems, setStagedItems] = useState<DiskStagedItem[]>([])
  const [deleting, setDeleting] = useState(false)
  const [reclaimedBytes, setReclaimedBytes] = useState(0)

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
  const scanSeqRef = useRef(0)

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
      if (/^[A-Za-z]:\\/.test(samplePath)) return 'win32'
      return 'linux'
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

  const loadOverviewMeta = useCallback(async () => {
    setLoadingMeta(true)
    try {
      const [vols, locs] = await Promise.all([
        window.api.diskListVolumes(),
        window.api.diskListQuickLocations()
      ])
      setVolumes(vols)
      setQuickLocations(locs)
    } catch (err) {
      tool.onToast(err instanceof Error ? err.message : '读取磁盘信息失败', 'error')
    } finally {
      setLoadingMeta(false)
    }
  }, [tool])

  useEffect(() => {
    void loadOverviewMeta()
  }, [loadOverviewMeta])

  useEffect(() => {
    const off = window.api.onDiskScanProgress((next) => {
      setProgress(next)
    })
    return () => {
      off()
      if (scanningRef.current) {
        void window.api.diskCancelScan()
      }
    }
  }, [])

  const startScan = useCallback(
    async (targetPath: string) => {
      const clean = targetPath.trim()
      if (!clean) return
      const seq = ++scanSeqRef.current
      setScreen('workspace')
      setScanning(true)
      setScanningPath(clean)
      setProgress(null)
      setScanError(null)
      setSkippedBannerDismissed(false)
      setHoveredPath(null)
      setSelectedPath(null)
      setCheckedPaths(new Set())
      setCategoryFilter(null)
      setListLimit(LIST_PAGE_STEP)

      try {
        const result = await window.api.diskScanDirectory(clean)
        if (scanSeqRef.current !== seq) return
        setScanning(false)
        setProgress(null)
        if (result.cancelled) {
          tool.onToast('已取消磁盘扫描', 'info')
          if (!scanResult) setScreen('overview')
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
            scannedAt: Date.now()
          })
        )
      } catch (err) {
        if (scanSeqRef.current !== seq) return
        setScanning(false)
        setProgress(null)
        const msg = err instanceof Error ? err.message : '磁盘扫描失败'
        setScanError(msg)
        tool.onToast(msg, 'error')
      }
    },
    [scanResult, tool]
  )

  const handleCancelScan = useCallback(async () => {
    try {
      await window.api.diskCancelScan(progress?.scanId)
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
      setCheckedPaths(new Set())
      setListLimit(LIST_PAGE_STEP)
    },
    [activeFocusPath, navHistory, navIndex, scanResult]
  )

  const handleGoBack = useCallback(() => {
    if (!canGoBack) return
    setNavIndex((i) => i - 1)
    setHoveredPath(null)
    setSelectedPath(null)
    setCheckedPaths(new Set())
    setListLimit(LIST_PAGE_STEP)
  }, [canGoBack])

  const handleGoForward = useCallback(() => {
    if (!canGoForward) return
    setNavIndex((i) => i + 1)
    setHoveredPath(null)
    setSelectedPath(null)
    setCheckedPaths(new Set())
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
            ? `将把以下项目移至系统${trashWord}（可随时在${trashWord}中恢复），预计释放 ${formatBytes(expectedBytes)}：\n\n${previewLines.join('\n')}`
            : `⚠️ 警告：彻底删除不可恢复，文件不会进入${trashWord}！\n预计立即释放 ${formatBytes(expectedBytes)}：\n\n${previewLines.join('\n')}`,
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
          setScanResult((prev) => (prev ? pruneDeletedPathsFromScan(prev, deletedOk) : prev))
          setStagedItems((prev) => prev.filter((item) => !deletedOk.has(item.path)))
          setCheckedPaths((prev) => {
            const next = new Set(prev)
            for (const p of deletedOk) next.delete(p)
            return next
          })
          const freed = metric === 'allocated' ? res.totalFreedDiskBytes : res.totalFreedBytes
          setReclaimedBytes((prev) => prev + freed)
          void loadOverviewMeta()
        }

        if (res.failedCount === 0) {
          const freed = metric === 'allocated' ? res.totalFreedDiskBytes : res.totalFreedBytes
          tool.onToast(
            `${mode === 'trash' ? `已移至${trashWord}` : '已彻底删除'} ${res.succeededCount} 项，释放 ${formatBytes(freed)}`,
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
    [checkProtected, confirm, deleting, isMac, loadOverviewMeta, metric, tool]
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

  // Map top-level child paths of focusNode to their sector color so list dots match Sunburst & Treemap
  const sectorColorByPath = useMemo(() => {
    const map = new Map<string, string>()
    if (!focusNode?.children) return map
    const sorted = [...focusNode.children].sort(
      (a, b) => getNodeSize(b, metric) - getNodeSize(a, metric)
    )
    sorted.forEach((child, idx) => {
      map.set(
        child.path || child.id,
        getDiskSectorColor(idx, 0, isDark, child.kind === 'other-bucket')
      )
    })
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
    if (!scanResult || !showTopFilesList) return []
    const q = searchQuery.trim().toLowerCase()
    const list = scanResult.topFiles.filter((file) => {
      if (categoryFilter && file.category !== categoryFilter) return false
      if (q && !file.name.toLowerCase().includes(q) && !file.path.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
    const sorted = [...list]
    sorted.sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name, 'zh-CN')
      if (sortKey === 'mtime') return b.mtimeMs - a.mtimeMs
      const sa = metric === 'allocated' ? a.diskSize : a.size
      const sb = metric === 'allocated' ? b.diskSize : b.size
      return sb - sa
    })
    return sorted
  }, [categoryFilter, metric, scanResult, searchQuery, showTopFilesList, sortKey])

  const visibleRowsCount = showTopFilesList ? filteredTopFiles.length : filteredChildren.length
  const visibleChildren = useMemo(
    () => filteredChildren.slice(0, listLimit),
    [filteredChildren, listLimit]
  )
  const visibleTopFiles = useMemo(
    () => filteredTopFiles.slice(0, listLimit),
    [filteredTopFiles, listLimit]
  )

  const checkableVisiblePaths = useMemo(() => {
    if (showTopFilesList) {
      return visibleTopFiles
        .filter((f) => !checkProtected(f.path).blocked)
        .map((f) => f.path)
    }
    return visibleChildren
      .filter((c) => c.kind !== 'other-bucket' && !checkProtected(c.path).blocked)
      .map((c) => c.path)
  }, [checkProtected, showTopFilesList, visibleChildren, visibleTopFiles])

  const allVisibleChecked =
    checkableVisiblePaths.length > 0 &&
    checkableVisiblePaths.every((p) => checkedPaths.has(p))

  const handleToggleSelectAll = useCallback(() => {
    if (allVisibleChecked) {
      setCheckedPaths(new Set())
    } else {
      setCheckedPaths(new Set(checkableVisiblePaths))
    }
  }, [allVisibleChecked, checkableVisiblePaths])

  const handleStageChecked = useCallback(() => {
    if (checkedPaths.size === 0) return
    const items: DiskStagedItem[] = []
    if (showTopFilesList) {
      for (const f of filteredTopFiles) {
        if (checkedPaths.has(f.path)) {
          items.push({ path: f.path, name: f.name, kind: 'file', size: f.size, diskSize: f.diskSize })
        }
      }
    } else {
      for (const c of filteredChildren) {
        if (c.kind !== 'other-bucket' && checkedPaths.has(c.path)) {
          items.push({
            path: c.path,
            name: c.name,
            kind: c.kind === 'dir' ? 'dir' : 'file',
            size: c.size,
            diskSize: c.diskSize
          })
        }
      }
    }
    addItemsToStage(items)
    setCheckedPaths(new Set())
  }, [addItemsToStage, checkedPaths, filteredChildren, filteredTopFiles, showTopFilesList])

  // Keyboard navigation in workspace
  useEffect(() => {
    if (screen !== 'workspace' || !scanResult) return
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inEditable = Boolean(
        target && (target.matches('input, textarea, select') || target.isContentEditable)
      )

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

      if (inEditable) return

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

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    canGoUp,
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
      const md = buildDiskReportMarkdown(scanResult, focusNode, metric, reclaimedBytes)
      if (action === 'copy') {
        const ok = await copyTextToClipboard(md)
        if (ok) tool.onToast('已复制 Markdown 空间分析报告', 'success')
      } else if (action === 'insert') {
        await tool.onInsertToNote(md)
        tool.onToast('已插入当前笔记', 'success')
      } else {
        const title = `磁盘空间报告 · ${focusNode.name || scanResult.rootPath}`
        tool.onCreateNoteWithText(title, md)
        tool.onToast('已创建空间分析笔记', 'success')
      }
    },
    [focusNode, metric, reclaimedBytes, scanResult, tool]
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
          {screen === 'workspace' && (
            <Button
              size="xs"
              variant="secondary"
              icon={<HardDrive className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => setScreen('overview')}
            >
              磁盘概览
            </Button>
          )}
          <SegmentedControl<DiskSizeMetric>
            label="大小统计口径"
            size="sm"
            value={metric}
            options={[
              { value: 'logical', label: '逻辑大小' },
              { value: 'allocated', label: '磁盘占用' }
            ]}
            onChange={setMetric}
          />
          {scanResult && (
            <>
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
                  else void startScan(scanResult.rootPath)
                }}
              >
                {scanning ? '停止' : '重新扫描'}
              </Button>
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
              {reclaimedBytes > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-success-soft text-success font-medium">
                  本次已释放 {formatBytes(reclaimedBytes)}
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
          loading={loadingMeta}
          onScanPath={(p) => void startScan(p)}
          onChooseDirectory={() => void handleChooseDirectory()}
          onRefresh={() => void loadOverviewMeta()}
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
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-window">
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

          {/* Skipped OS permissions info banner */}
          {!scanning &&
            scanResult &&
            scanResult.skippedCount > 0 &&
            !skippedBannerDismissed && (
              <div className="shrink-0 px-4 py-2 bg-warning-soft/70 border-b border-separator flex items-center justify-between gap-3 text-caption text-secondary">
                <div className="flex items-center gap-2 min-w-0">
                  <Info className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
                  <span className="truncate">
                    已跳过 {scanResult.skippedCount} 个系统虚拟卷或无访问权限目录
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
                  viewMode === 'sunburst' ? (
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
                      onContextMenu={(node, x, y) => setContextMenu({ node, x, y })}
                    />
                  ) : viewMode === 'categories' ? (
                    <DiskCategoryView
                      categories={scanResult.categories}
                      metric={metric}
                      isDark={isDark}
                      activeCategory={categoryFilter}
                      onSelectCategory={(cat) => {
                        setCategoryFilter(cat)
                        setListLimit(LIST_PAGE_STEP)
                      }}
                    />
                  ) : (
                    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4">
                      <div className="rounded-xl border border-separator bg-elevated p-4 space-y-2">
                        <div className="text-callout text-primary">
                          全盘大文件排行（Top {scanResult.topFiles.length}）
                        </div>
                        <div className="text-caption text-secondary">
                          自动捕获当前扫描范围内占用最大的单文件，快速揪出遗忘的镜像、安装包、视频与日志归档。
                        </div>
                        <div className="pt-2 grid grid-cols-2 gap-2.5 tabular-nums">
                          <div className="rounded-lg bg-subtle p-2.5">
                            <div className="text-caption text-tertiary">Top 文件合计</div>
                            <div className="text-headline text-primary mt-0.5">
                              {formatBytes(
                                scanResult.topFiles.reduce(
                                  (s, f) => s + (metric === 'allocated' ? f.diskSize : f.size),
                                  0
                                )
                              )}
                            </div>
                          </div>
                          <div className="rounded-lg bg-subtle p-2.5">
                            <div className="text-caption text-tertiary">最大单文件</div>
                            <div className="text-headline text-primary mt-0.5">
                              {scanResult.topFiles[0]
                                ? formatBytes(
                                    metric === 'allocated'
                                      ? scanResult.topFiles[0].diskSize
                                      : scanResult.topFiles[0].size
                                  )
                                : '0 B'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl border border-separator bg-elevated p-4 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-callout text-primary">按类型快速筛选</span>
                          {categoryFilter && (
                            <button
                              type="button"
                              onClick={() => setCategoryFilter(null)}
                              className="text-caption text-accent hover:underline"
                            >
                              显示全部
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {scanResult.categories.map((cat) => {
                            const meta = DISK_CATEGORY_META[cat.category]
                            const active = categoryFilter === cat.category
                            return (
                              <FilterChip
                                key={cat.category}
                                active={active}
                                count={cat.count}
                                onClick={() =>
                                  setCategoryFilter(active ? null : cat.category)
                                }
                              >
                                {meta.label}
                              </FilterChip>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )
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
                          shortcut="⌘F"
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
                            disabled={checkableVisiblePaths.length === 0}
                            onChange={handleToggleSelectAll}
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
                              <button
                                type="button"
                                onClick={() => setCategoryFilter(null)}
                                className="hover:text-primary"
                                aria-label="清除分类筛选"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          )}
                        </div>

                        {checkedPaths.size > 0 && (
                          <Button
                            size="xs"
                            variant="primary"
                            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={handleStageChecked}
                          >
                            已选 {checkedPaths.size} 项加入清理篮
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
                            const ratio = rootTotalSize > 0 ? sz / rootTotalSize : 0
                            const guard = checkProtected(file.path)
                            const isChecked = checkedPaths.has(file.path)
                            const isStaged = stagedPathSet.has(file.path)
                            const isSelected = selectedPath === file.path
                            const catMeta = DISK_CATEGORY_META[file.category]
                            const catColor = isDark ? catMeta.darkColor : catMeta.lightColor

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
                                className={`group px-3.5 py-2 flex items-center gap-2.5 transition-colors cursor-default ${
                                  isSelected ? 'bg-selected' : 'hover:bg-subtle/80'
                                }`}
                              >
                                <Checkbox
                                  aria-label={`选择 ${file.name}`}
                                  disabled={guard.blocked}
                                  checked={isChecked}
                                  onChange={(e) => {
                                    e.stopPropagation()
                                    setCheckedPaths((prev) => {
                                      const next = new Set(prev)
                                      if (e.target.checked) next.add(file.path)
                                      else next.delete(file.path)
                                      return next
                                    })
                                  }}
                                />
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: catColor }}
                                />
                                <File className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-body text-primary font-medium truncate">
                                      {file.name}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded-sm bg-subtle text-micro text-tertiary shrink-0">
                                      {catMeta.label}
                                    </span>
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

                                <div className="w-24 shrink-0 text-right tabular-nums">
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

                                <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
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
                        <div className="p-8 text-center text-caption text-tertiary">
                          {searchQuery ? '没有匹配的条目' : '此目录为空'}
                        </div>
                      ) : (
                        visibleChildren.map((node) => {
                          const sz = getNodeSize(node, metric)
                          const ratio = focusTotalSize > 0 ? sz / focusTotalSize : 0
                          const isOther = node.kind === 'other-bucket'
                          const guard = isOther ? { blocked: true, reason: '折叠汇总项' } : checkProtected(node.path)
                          const isChecked = !isOther && checkedPaths.has(node.path)
                          const isStaged = !isOther && stagedPathSet.has(node.path)
                          const isHovered = !isOther && hoveredPath === node.path
                          const isSelected = !isOther && selectedPath === node.path
                          const dotColor =
                            sectorColorByPath.get(node.path || node.id) ??
                            (isDark ? DISK_CATEGORY_META.other.darkColor : DISK_CATEGORY_META.other.lightColor)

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
                              className={`group px-3.5 py-2 flex items-center gap-2.5 transition-colors cursor-default ${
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
                                onChange={(e) => {
                                  e.stopPropagation()
                                  setCheckedPaths((prev) => {
                                    const next = new Set(prev)
                                    if (e.target.checked) next.add(node.path)
                                    else next.delete(node.path)
                                    return next
                                  })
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
                              <div className="w-32 shrink-0 flex items-center justify-end gap-2 tabular-nums">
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
                              <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                {!isOther && (
                                  <>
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
                                  </>
                                )}
                              </div>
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
