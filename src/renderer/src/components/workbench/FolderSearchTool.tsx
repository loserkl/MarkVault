import { FeatureBoundary } from '../../ui/FeatureBoundary'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { useStoredChoice } from '../../utils/prefs'
import {
  lazy,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode
} from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileCode2,
  FileDiff,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderSearch,
  GitCompareArrows,
  HardDrive,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  ScanText,
  Search,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import {
  classifySearchEntryCategory,
  computeRelativeSearchPath,
  createDirectoryHistory,
  describeSearchEntryActions,
  getParentDirectoryPath,
  getParentDirLabel,
  getSearchPreviewKind,
  isAttachableSearchEntry,
  isComparableDataPath,
  isComparableDocumentPath,
  isMacPackagePath,
  isOcrImagePath,
  isSameSearchPath,
  isWindowsDriveRootPath,
  joinSearchPathWithTrailingSep,
  looksLikeDirectPathInput,
  parseAdvancedSearchTokens,
  parseDirectPathInput,
  pushDirectoryHistory,
  resolveSearchEntryToolHandoff,
  splitPathBreadcrumbs,
  stepDirectoryHistory,
  type DirectoryHistoryState,
  type SearchEntryToolHandoff
} from '@shared/folderSearchActions'
import { WORKBENCH_PLUGIN_MANIFESTS } from '@shared/workbenchPlugins'
import {
  PATH_SEARCH_QUERY_LIMIT,
  type DocumentDiffHandoffFile,
  type FolderSearchCategory,
  type FolderSearchMode,
  type FolderSearchOpenMode,
  type FolderSearchPreviewResult,
  type FolderSearchQuickScope,
  type FolderSearchSort,
  type PathSearchMatch,
  type PathSearchResult
} from '@shared/workbenchTypes'
import {
  Button,
  Checkbox,
  DropdownSelect,
  FilterChip,
  hasOpenPortalMenu,
  IconButton,
  isPageGuideTourOpen,
  MenuItem,
  MenuSeparator,
  PluginSheet,
  PortalMenu,
  SatinCollapse,
  SearchField,
  SegmentedControl,
  StandalonePluginContext,
  Switch,
  useDelayedLoading
} from '../../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../../hooks/useHotkeys'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { formatRelativeTime } from '../../utils/format'
import { scrollItemIntoView } from '../../utils/scrollItemIntoView'
import { formatByteCount, sendWorkbenchTextToAi, type WorkbenchToolProps } from './WorkbenchLayout'

const PluginShortcutDialog = lazy(() => import('../PluginShortcutDialog'))
const DOC_DIFF_PLUGIN_ID = 'builtin.document-diff'
const DATA_COMPARE_PLUGIN_ID = 'builtin.data-compare'
const OCR_PLUGIN_ID = 'builtin.ocr-tool'

const HISTORY_STORAGE_KEY = 'mv:folderSearchHistory'
const RECENT_DIRS_STORAGE_KEY = 'mv:folderSearchRecentDirs'
const PINNED_DIRS_STORAGE_KEY = 'mv:folderSearchPinnedDirs'
const LAST_DIR_STORAGE_KEY = 'mv:folderSearch:lastDir'
const REMEMBER_LAST_DIR_STORAGE_KEY = 'mv:folderSearch:rememberLastDir'
const SHOW_FILE_SIZE_STORAGE_KEY = 'mv:folderSearch:showFileSize'
const SHOW_HIDDEN_STORAGE_KEY = 'mv:folderSearch:showHidden'
const LIST_RENDER_STEP = 200
const MAX_HISTORY_ITEMS = 8
const MAX_RECENT_DIRS = 5

function readBoolPref(key: string, defaultValue: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return defaultValue
    return raw !== '0' && raw !== 'false'
  } catch {
    return defaultValue
  }
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    // ignore storage errors
  }
}

function readStoredLastDir(): string | null {
  try {
    if (!readBoolPref(REMEMBER_LAST_DIR_STORAGE_KEY, true)) return null
    const raw = localStorage.getItem(LAST_DIR_STORAGE_KEY)
    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

function writeStoredLastDir(dirPath: string | null): void {
  try {
    if (dirPath && dirPath.trim()) {
      localStorage.setItem(LAST_DIR_STORAGE_KEY, dirPath.trim())
    } else {
      localStorage.removeItem(LAST_DIR_STORAGE_KEY)
    }
  } catch {
    // ignore storage errors
  }
}

const CATEGORY_OPTIONS: Array<{ value: FolderSearchCategory; label: string }> = [
  { value: 'all', label: '全部类型' },
  { value: 'file', label: '仅文件' },
  { value: 'folder', label: '仅文件夹' },
  { value: 'doc', label: '文档' },
  { value: 'data', label: '数据表' },
  { value: 'image', label: '图片' },
  { value: 'code', label: '代码' }
]

const SORT_OPTIONS: Array<{ value: FolderSearchSort; label: string }> = [
  { value: 'relevance', label: '按相关度' },
  { value: 'mtime', label: '最近修改' },
  { value: 'size', label: '文件大小' },
  { value: 'name', label: '名称 A-Z' }
]

const SYNTAX_HINTS = [
  { label: '~/', tip: '直接访问主目录并列出所有文件' },
  { label: '*.md', tip: '仅查 Markdown 文件' },
  { label: '*.sql', tip: '仅查 SQL 文件' },
  { label: '*.pdf', tip: '仅查 PDF 文件' },
  { label: '-node_modules', tip: '排除 node_modules' },
  { label: 'type:dir', tip: '只查文件夹' }
]

interface MenuAnchorState {
  entry: PathSearchMatch
  anchorEl: HTMLElement | null
  anchorPoint: { x: number; y: number } | null
}

interface CompareConfirmState {
  targetKind: 'document-diff' | 'data-compare'
  files: [DocumentDiffHandoffFile, DocumentDiffHandoffFile]
}

function readStringListPref(key: string, max: number): string[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, max)
  } catch {
    return []
  }
}

function writeStringListPref(key: string, items: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items))
  } catch {
    // ignore storage errors
  }
}

function shortDirLabel(dirPath: string): string {
  const cleaned = dirPath.replace(/[\\/]+$/, '')
  if (!cleaned) return '/'
  if (isWindowsDriveRootPath(cleaned)) return `${cleaned[0].toUpperCase()}盘`
  const parts = cleaned.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || cleaned
}

function formatCompactDirPath(dirPath: string, homeDir: string | null): string {
  let display = dirPath
  if (homeDir) {
    const cleanHome = homeDir.replace(/[\\/]+$/, '')
    const isWin = /^[a-zA-Z]:/.test(cleanHome)
    const cmpPath = isWin ? display.toLowerCase() : display
    const cmpHome = isWin ? cleanHome.toLowerCase() : cleanHome
    if (cmpPath === cmpHome) {
      display = '~'
    } else if (
      cmpPath.startsWith(cmpHome) &&
      (display[cleanHome.length] === '/' || display[cleanHome.length] === '\\')
    ) {
      display = `~${display.slice(cleanHome.length)}`
    }
  }
  if (display.length <= 36) return display
  const sep = display.includes('\\') && !display.includes('/') ? '\\' : '/'
  const isRootPosix = display.startsWith('/')
  const segs = display.split(/[\\/]+/).filter(Boolean)
  if (segs.length <= 3) return display
  const head = isRootPosix ? `/${segs[0]}` : segs[0]
  const tail = `${segs[segs.length - 2]}${sep}${segs[segs.length - 1]}`
  const compact = `${head}${sep}…${sep}${tail}`
  return compact.length < display.length ? compact : display
}

function messageFor(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  return error.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') || fallback
}

function toHandoffFile(item: PathSearchMatch): DocumentDiffHandoffFile {
  return {
    path: item.path,
    name: item.name,
    parentDir: getParentDirLabel(item.path)
  }
}

function highlightMatchText(text: string, terms: string[]): ReactNode {
  if (!text || terms.length === 0) return text
  const escaped = terms
    .filter((t) => t.length > 0)
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (escaped.length === 0) return text
  const re = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(re)
  if (parts.length <= 1) return text
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="rounded-xs bg-accent-soft px-0.5 text-accent font-medium">
        {part}
      </mark>
    ) : (
      part
    )
  )
}

function renderEntryIcon(entry: PathSearchMatch): ReactNode {
  if (entry.kind === 'folder') {
    return <Folder size={16} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
  }
  const cat = classifySearchEntryCategory(entry)
  if (cat === 'image') {
    return <ImageIcon size={16} strokeWidth={1.75} className="shrink-0 text-success" aria-hidden="true" />
  }
  if (cat === 'data') {
    return <FileSpreadsheet size={16} strokeWidth={1.75} className="shrink-0 text-warning" aria-hidden="true" />
  }
  if (cat === 'code') {
    return <FileCode2 size={16} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
  }
  if (cat === 'doc') {
    return <FileText size={16} strokeWidth={1.75} className="shrink-0 text-secondary" aria-hidden="true" />
  }
  return <File size={16} strokeWidth={1.75} className="shrink-0 text-secondary" aria-hidden="true" />
}

export default function FolderSearchTool(tool: WorkbenchToolProps) {
  const standalone = useContext(StandalonePluginContext)
  const visible = standalone?.visible ?? true
  const isMac = tool.isMac ?? (typeof navigator !== 'undefined' && /mac/i.test(navigator.platform))

  const [query, setQuery] = useState('')
  const [rememberLastDir, setRememberLastDir] = useState<boolean>(() =>
    readBoolPref(REMEMBER_LAST_DIR_STORAGE_KEY, true)
  )
  const [showFileSize, setShowFileSize] = useState<boolean>(() =>
    readBoolPref(SHOW_FILE_SIZE_STORAGE_KEY, true)
  )
  const [showHidden, setShowHidden] = useState<boolean>(() =>
    readBoolPref(SHOW_HIDDEN_STORAGE_KEY, false)
  )
  const [listRecursive, setListRecursive] = useState(false)
  const [directory, setDirectory] = useState<string | null>(() => readStoredLastDir())
  const [dirHistory, setDirHistory] = useState<DirectoryHistoryState>(() =>
    createDirectoryHistory(readStoredLastDir())
  )
  const dirHistoryRef = useRef(dirHistory)
  dirHistoryRef.current = dirHistory
  const canGoBack = dirHistory.index > 0
  const canGoForward = dirHistory.index < dirHistory.entries.length - 1
  const prevHistoryDir = canGoBack ? dirHistory.entries[dirHistory.index - 1] : undefined
  const nextHistoryDir = canGoForward ? dirHistory.entries[dirHistory.index + 1] : undefined
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pathEditorOpen, setPathEditorOpen] = useState(false)
  const [pathInput, setPathInput] = useState('')
  const [pathInputError, setPathInputError] = useState('')
  const [pathSubmitting, setPathSubmitting] = useState(false)
  const [forceKeywordQuery, setForceKeywordQuery] = useState<string | null>(null)
  const [visibleLimit, setVisibleLimit] = useState(LIST_RENDER_STEP)
  const [searchMode, setSearchMode] = useState<FolderSearchMode>('name')
  const [category, setCategory] = useState<FolderSearchCategory>('all')
  const [sortBy, setSortBy] = useStoredChoice<FolderSearchSort>(
    'mv:folderSearch:sortBy',
    ['relevance', 'mtime', 'size', 'name'] as const,
    'relevance'
  )
  const [quickScopes, setQuickScopes] = useState<FolderSearchQuickScope[]>([{ id: 'system', label: '全系统', path: null }])
  const [searchHistory, setSearchHistory] = useState<string[]>(() => readStringListPref(HISTORY_STORAGE_KEY, MAX_HISTORY_ITEMS))
  const [recentDirs, setRecentDirs] = useState<string[]>(() => readStringListPref(RECENT_DIRS_STORAGE_KEY, MAX_RECENT_DIRS))
  const [pinnedDirs, setPinnedDirs] = useState<string[]>(() => readStringListPref(PINNED_DIRS_STORAGE_KEY, MAX_RECENT_DIRS))

  const [result, setResult] = useState<PathSearchResult | null>(null)
  const [resultQueryKey, setResultQueryKey] = useState('')
  const [showLoading, setShowLoading] = useState(false)
  const [resultSurfaceKey, setResultSurfaceKey] = useState('idle')
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [composing, setComposing] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [refreshSeq, setRefreshSeq] = useState(0)
  const [rehydrateSeq, setRehydrateSeq] = useState(0)
  const [resultsEvicted, setResultsEvicted] = useState(false)
  const [shortcutOpen, setShortcutOpen] = useState(false)

  // Multi-select & cross-plugin handoff state (Document Diff + Data Compare + OCR + Batch)
  const [multiSelect, setMultiSelect] = useState(false)
  const [selectedEntries, setSelectedEntries] = useState<PathSearchMatch[]>([])
  const [compareConfirm, setCompareConfirm] = useState<CompareConfirmState | null>(null)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [installingTargetId, setInstallingTargetId] = useState<string | null>(null)

  // Inline Preview state (live QuickLook-style, single-file, zero stale render on cancel)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewEntry, setPreviewEntry] = useState<PathSearchMatch | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const showPreviewLoading = useDelayedLoading(previewLoading)
  const [previewData, setPreviewData] = useState<FolderSearchPreviewResult | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [previewCopied, setPreviewCopied] = useState(false)
  const previewSeqRef = useRef(0)
  const previewCopyTimerRef = useRef<number | null>(null)
  const previewEntryRef = useRef<PathSearchMatch | null>(null)
  previewEntryRef.current = previewEntry
  const previewLoadingRef = useRef(previewLoading)
  previewLoadingRef.current = previewLoading
  const previewDrawerRef = useRef<HTMLDivElement>(null)
  const selectionAnchorIndexRef = useRef<number | null>(null)

  // Attachment confirmation & batch attach state
  const [attachConfirmEntries, setAttachConfirmEntries] = useState<PathSearchMatch[]>([])
  const [attaching, setAttaching] = useState(false)
  const attachRequestIdRef = useRef<string | null>(null)

  // Context / More menu & responsive width
  const [menuState, setMenuState] = useState<MenuAnchorState | null>(null)
  const [isNarrow, setIsNarrow] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const pathInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const breadcrumbScrollRef = useRef<HTMLDivElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const verifiedRestoredDirRef = useRef<string | null>(null)
  const pendingHighlightPathRef = useRef<string | null>(null)
  const lastBrowseDirRef = useRef<string | null>(null)
  const resultRef = useRef(result)
  resultRef.current = result
  const lastSearchScopeRef = useRef<string | null | undefined>(undefined)
  const lastHandledRefreshSeqRef = useRef(0)
  const composingRef = useRef(composing)
  composingRef.current = composing
  const queryRef = useRef(query)
  queryRef.current = query
  const directoryRef = useRef(directory)
  directoryRef.current = directory
  const resultsEvictedRef = useRef(resultsEvicted)
  resultsEvictedRef.current = resultsEvicted
  const activePathRef = useRef<string | null>(null)
  const savedScrollTopRef = useRef<number | null>(null)
  const savedSelectedPathsRef = useRef<string[]>([])

  const listId = useId()
  const items = result?.items ?? []
  const visibleItems = useMemo(
    () => (items.length > visibleLimit ? items.slice(0, visibleLimit) : items),
    [items, visibleLimit]
  )
  const selected = items[activeIndex]
  activePathRef.current = selected?.path ?? null

  const parsedAdv = useMemo(() => parseAdvancedSearchTokens(query), [query])
  const trimmedQuery = query.trim()
  const isDirectPathQuery =
    searchMode === 'name' &&
    trimmedQuery.length > 0 &&
    forceKeywordQuery !== trimmedQuery &&
    looksLikeDirectPathInput(trimmedQuery)
  const isDirectoryBrowse = searchMode === 'name' && !trimmedQuery && directory !== null
  const isListingMode = isDirectPathQuery || isDirectoryBrowse
  const hasActiveFetch = Boolean(trimmedQuery) || isDirectoryBrowse
  const currentQueryKey = isListingMode
    ? `list::${isDirectPathQuery ? trimmedQuery : (directory ?? '')}::${listRecursive ? 1 : 0}::${showHidden ? 1 : 0}::${category}::${sortBy}`
    : `search::${directory ?? ''}::${searchMode}::${category}::${sortBy}::${trimmedQuery}`
  const queryPending =
    visible && !composing && !resultsEvicted && hasActiveFetch && !error && (result === null || resultQueryKey !== currentQueryKey)
  const resultStale = hasActiveFetch && resultQueryKey !== currentQueryKey
  const loadingLabel = isListingMode
    ? listRecursive
      ? '正在扫描目录…'
      : '正在读取目录…'
    : searchMode === 'content'
      ? '正在检索内容…'
      : '正在搜索…'
  const highlightTerms = useMemo(() => {
    if (!isDirectPathQuery) return parsedAdv.highlightTerms
    const direct = parseDirectPathInput(query)
    const suffixTerms = direct?.filterSuffix ? parseAdvancedSearchTokens(direct.filterSuffix).highlightTerms : []
    const partialTerms = result?.partialPathFilter
      ? parseAdvancedSearchTokens(result.partialPathFilter).highlightTerms
      : []
    return [...partialTerms, ...suffixTerms]
  }, [isDirectPathQuery, parsedAdv.highlightTerms, query, result?.partialPathFilter])
  const activeBrowseDir = useMemo(() => {
    if (!isListingMode) return null
    if (result?.resolvedDirectory) return result.resolvedDirectory
    if (isDirectoryBrowse) return directory
    return null
  }, [directory, isDirectoryBrowse, isListingMode, result?.resolvedDirectory])
  const activeParentDir = useMemo(() => {
    if (!activeBrowseDir) return null
    if (result?.resolvedDirectory === activeBrowseDir && result.parentDirectory !== undefined) {
      return result.parentDirectory
    }
    return getParentDirectoryPath(activeBrowseDir)
  }, [activeBrowseDir, result?.parentDirectory, result?.resolvedDirectory])
  if (activeBrowseDir) lastBrowseDirRef.current = activeBrowseDir
  const renderedBrowseDir = activeBrowseDir ?? lastBrowseDirRef.current
  const renderedParentDir = activeBrowseDir
    ? activeParentDir
    : renderedBrowseDir
      ? getParentDirectoryPath(renderedBrowseDir)
      : null

  const plugin = tool.plugins.find(({ manifest }) => manifest.id === tool.pluginId)?.manifest
  const pluginById = useMemo(
    () => new Map(tool.plugins.map((rec) => [rec.manifest.id, rec] as const)),
    [tool.plugins]
  )
  const manifestById = useMemo(
    () => new Map(WORKBENCH_PLUGIN_MANIFESTS.map((m) => [m.id, m] as const)),
    []
  )

  const selectedPathSet = useMemo(() => new Set(selectedEntries.map((entry) => entry.path)), [selectedEntries])
  const actionMeta = useMemo(() => describeSearchEntryActions(selected, isMac), [selected, isMac])
  const attachableSelectedEntries = useMemo(
    () => selectedEntries.filter((entry) => isAttachableSearchEntry(entry, isMac)),
    [selectedEntries, isMac]
  )

  const comparableDocPair: [PathSearchMatch, PathSearchMatch] | null = useMemo(() => {
    if (selectedEntries.length !== 2) return null
    const [first, second] = selectedEntries
    if (
      first.kind === 'file' &&
      second.kind === 'file' &&
      isComparableDocumentPath(first.path) &&
      isComparableDocumentPath(second.path)
    ) {
      return [first, second]
    }
    return null
  }, [selectedEntries])

  const comparableDataPair: [PathSearchMatch, PathSearchMatch] | null = useMemo(() => {
    if (selectedEntries.length !== 2) return null
    const [first, second] = selectedEntries
    if (
      first.kind === 'file' &&
      second.kind === 'file' &&
      isComparableDataPath(first.path) &&
      isComparableDataPath(second.path)
    ) {
      return [first, second]
    }
    return null
  }, [selectedEntries])

  useEffect(() => {
    if (!visible) return
    let alive = true
    void window.api
      .getFolderSearchQuickScopes?.()
      .then((scopes) => {
        if (alive && Array.isArray(scopes) && scopes.length > 0) setQuickScopes(scopes)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [visible])

  // Verify remembered directory still exists and pre-warm search scope / Windows worker in background
  useEffect(() => {
    if (!visible) return
    if (!directory) {
      void window.api.prewarmFolderSearchScope?.(null).catch(() => undefined)
      return
    }
    let alive = true
    const targetDir = directory
    if (verifiedRestoredDirRef.current === targetDir) {
      void window.api.prewarmFolderSearchScope?.(targetDir).catch(() => undefined)
      return
    }
    void window.api
      .checkWorkbenchPathsExist?.([targetDir])
      .then((checks) => {
        if (!alive) return
        const first = checks?.[0]
        if (first && (!first.exists || first.kind !== 'folder')) {
          verifiedRestoredDirRef.current = null
          writeStoredLastDir(null)
          setDirectory(null)
          const resetHistory = createDirectoryHistory(null)
          dirHistoryRef.current = resetHistory
          setDirHistory(resetHistory)
          setResultQueryKey('')
          return
        }
        verifiedRestoredDirRef.current = targetDir
        void window.api.prewarmFolderSearchScope?.(targetDir).catch(() => undefined)
      })
      .catch(() => {
        if (alive) {
          void window.api.prewarmFolderSearchScope?.(targetDir).catch(() => undefined)
        }
      })
    return () => {
      alive = false
    }
  }, [directory, visible])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => setIsNarrow(el.clientWidth < 560)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      if (previewCopyTimerRef.current !== null) window.clearTimeout(previewCopyTimerRef.current)
    }
  }, [])

  const recordHistoryQuery = useCallback((rawText: string) => {
    const trimmed = rawText.trim()
    if (trimmed.length < 2) return
    setSearchHistory((prev) => {
      const lowered = trimmed.toLowerCase()
      const filtered = prev.filter((q, idx) => {
        const ql = q.toLowerCase()
        if (ql === lowered) return false
        if (idx === 0 && (lowered.startsWith(ql) || ql.startsWith(lowered))) return false
        return true
      })
      const next = [trimmed, ...filtered].slice(0, MAX_HISTORY_ITEMS)
      writeStringListPref(HISTORY_STORAGE_KEY, next)
      return next
    })
  }, [])

  const removeHistoryQuery = useCallback((target: string) => {
    setSearchHistory((prev) => {
      const next = prev.filter((q) => q !== target)
      writeStringListPref(HISTORY_STORAGE_KEY, next)
      return next
    })
  }, [])

  const recordRecentDir = useCallback((dirPath: string) => {
    const trimmed = dirPath.trim()
    if (!trimmed) return
    setRecentDirs((prev) => {
      const next = [trimmed, ...prev.filter((d) => d !== trimmed)].slice(0, MAX_RECENT_DIRS)
      writeStringListPref(RECENT_DIRS_STORAGE_KEY, next)
      return next
    })
  }, [])

  const isDirPinned = useCallback(
    (dirPath: string | null | undefined) =>
      Boolean(dirPath && pinnedDirs.some((d) => isSameSearchPath(d, dirPath))),
    [pinnedDirs]
  )

  const togglePinDir = useCallback((dirPath: string) => {
    setPinnedDirs((prev) => {
      const exists = prev.some((d) => isSameSearchPath(d, dirPath))
      const next = exists
        ? prev.filter((d) => !isSameSearchPath(d, dirPath))
        : [dirPath, ...prev].slice(0, MAX_RECENT_DIRS)
      writeStringListPref(PINNED_DIRS_STORAGE_KEY, next)
      return next
    })
  }, [])

  const closePreview = useCallback((restoreRowFocus = false) => {
    const wasLoading = previewLoadingRef.current
    previewSeqRef.current += 1
    previewEntryRef.current = null
    setPreviewOpen(false)
    setPreviewLoading(false)
    setPreviewData(null)
    setPreviewError('')
    setPreviewEntry(null)
    setPreviewCopied(false)
    if (wasLoading) {
      void window.api.cancelWorkbenchJob?.().catch(() => undefined)
    }
    if (restoreRowFocus) {
      requestAnimationFrame(() => {
        const rowEl = document.getElementById(`${listId}-${activeIndex}`)
        rowEl?.focus({ preventScroll: true })
      })
    }
  }, [activeIndex, listId])

  const openPreview = useCallback(async (entry: PathSearchMatch) => {
    setMenuState(null)
    previewEntryRef.current = entry
    setPreviewEntry(entry)
    setPreviewOpen(true)
    setPreviewCopied(false)
    if (!getSearchPreviewKind(entry)) {
      previewSeqRef.current += 1
      setPreviewLoading(false)
      setPreviewError('')
      setPreviewData(null)
      return
    }
    const seq = ++previewSeqRef.current
    setPreviewLoading(true)
    setPreviewError('')
    try {
      const data = await window.api.previewWorkbenchSearchResult(entry.path, entry.matchLine)
      if (previewSeqRef.current !== seq) return
      setPreviewData(data)
    } catch (failure) {
      if (previewSeqRef.current !== seq) return
      setPreviewData(null)
      setPreviewError(messageFor(failure, '无法预览该文件'))
    } finally {
      if (previewSeqRef.current === seq) {
        setPreviewLoading(false)
      }
    }
  }, [])

  // Live QuickLook sync: when preview is open, smoothly follow selection changes (debounced 90ms)
  useEffect(() => {
    if (!previewOpen) return
    if (multiSelect || (!resultStale && !selected)) {
      closePreview(false)
      return
    }
    if (resultStale || !selected) return
    if (previewEntryRef.current?.path === selected.path) return
    const timer = window.setTimeout(() => {
      void openPreview(selected)
    }, 90)
    return () => window.clearTimeout(timer)
  }, [closePreview, multiSelect, openPreview, previewOpen, resultStale, selected])

  const clearResult = useCallback(() => {
    setResult(null)
    setResultQueryKey('')
    setResultSurfaceKey('idle')
    setShowLoading(false)
    setError('')
    setActionError('')
    setActiveIndex(0)
    selectionAnchorIndexRef.current = null
    setVisibleLimit(LIST_RENDER_STEP)
    setResultsEvicted(false)
  }, [])

  const resetSearch = useCallback(() => {
    setQuery('')
    setForceKeywordQuery(null)
    setPathEditorOpen(false)
    setPathInputError('')
    setComposing(false)
    setMultiSelect(false)
    setSelectedEntries([])
    setCompareConfirm(null)
    setAttachConfirmEntries([])
    setMenuState(null)
    closePreview(false)
    clearResult()
  }, [clearResult, closePreview])

  useEffect(() => {
    if (!visible) {
      resetSearch()
      setShortcutOpen(false)
      setSettingsOpen(false)
      return
    }
    return registerMemoryCache({
      id: 'folder-search-results',
      label: '文件搜索结果',
      getStats: () => {
        const current = resultRef.current?.items ?? []
        return {
          entries: current.length,
          approxBytes: current.reduce((bytes, item) => bytes + 2 * (item.name.length + item.path.length), 0)
        }
      },
      trim: (mode) => {
        if (mode === 'deep' && !document.hasFocus() && !composingRef.current) {
          if (resultRef.current) {
            savedScrollTopRef.current = listRef.current?.scrollTop ?? null
            setResult(null)
            setResultQueryKey('')
            setResultsEvicted(true)
          }
        }
      }
    })
  }, [resetSearch, visible])

  useEffect(() => {
    savedSelectedPathsRef.current = selectedEntries.map((entry) => entry.path)
  }, [selectedEntries])

  useEffect(() => {
    if (!visible || !resultsEvicted) return
    const rehydrateOnFocus = () => {
      if (
        resultsEvictedRef.current &&
        !composingRef.current &&
        (queryRef.current.trim() || directoryRef.current !== null)
      ) {
        setResultsEvicted(false)
        setRehydrateSeq((n) => n + 1)
      }
    }
    window.addEventListener('focus', rehydrateOnFocus)
    return () => window.removeEventListener('focus', rehydrateOnFocus)
  }, [resultsEvicted, visible])

  // Delay loading indicators slightly so fast switches stay calm instead of flashing
  useEffect(() => {
    if (!queryPending) {
      setShowLoading(false)
      return
    }
    const timer = window.setTimeout(() => setShowLoading(true), 120)
    return () => window.clearTimeout(timer)
  }, [queryPending])

  useEffect(() => {
    const text = query.trim()
    const directPath =
      searchMode === 'name' &&
      text.length > 0 &&
      forceKeywordQuery !== text &&
      looksLikeDirectPathInput(text)
    const dirBrowse = searchMode === 'name' && !text && directory !== null
    if (!visible || composing || resultsEvicted || (!text && !dirBrowse)) return
    let current = true
    let running = false
    const forceRefresh = refreshSeq > 0 && refreshSeq !== lastHandledRefreshSeqRef.current
    if (forceRefresh) lastHandledRefreshSeqRef.current = refreshSeq
    const scopeChanged = lastSearchScopeRef.current !== directory
    lastSearchScopeRef.current = directory
    const delayMs = forceRefresh || dirBrowse || scopeChanged ? 0 : searchMode === 'content' ? 220 : 80
    const reqKey =
      directPath || dirBrowse
        ? `list::${directPath ? text : (directory ?? '')}::${listRecursive ? 1 : 0}::${showHidden ? 1 : 0}::${category}::${sortBy}`
        : `search::${directory ?? ''}::${searchMode}::${category}::${sortBy}::${text}`
    const timer = window.setTimeout(() => {
      running = true
      const request =
        directPath || dirBrowse
          ? window.api.listWorkbenchDirectory(directPath ? text : directory!, {
              recursive: listRecursive,
              includeHidden: showHidden,
              category,
              sortBy,
              forceRefresh,
              allowPartialPath: directPath
            })
          : window.api.searchWorkbenchPaths(text, directory, {
              forceRefresh,
              mode: searchMode,
              category,
              sortBy
            })
      void request
        .then((next) => {
          if (!current) return
          if (dirBrowse && next.pathNotFound && directory && verifiedRestoredDirRef.current !== directory) {
            verifiedRestoredDirRef.current = null
            writeStoredLastDir(null)
            setDirectory(null)
            const resetHistory = createDirectoryHistory(null)
            dirHistoryRef.current = resetHistory
            setDirHistory(resetHistory)
            setResult(null)
            setResultQueryKey('')
            return
          }
          setError('')
          setResult(next)
          setResultQueryKey(reqKey)
          selectionAnchorIndexRef.current = null
          const nextScopeTag = directPath ? (next.resolvedDirectory ?? text) : (directory ?? 'system')
          setResultSurfaceKey(
            `${nextScopeTag}::${searchMode}::${category}::${sortBy}::${next.items.length > 0 ? 'items' : 'empty'}`
          )
          if (!directPath && !dirBrowse && next.items.length > 0) recordHistoryQuery(text)
          const nextByPath = new Map(next.items.map((item) => [item.path, item]))
          if (savedSelectedPathsRef.current.length > 0 && rehydrateSeq > 0) {
            const kept = savedSelectedPathsRef.current
              .map((p) => nextByPath.get(p))
              .filter((entry): entry is PathSearchMatch => Boolean(entry))
            if (kept.length > 0) setSelectedEntries(kept)
          }
          const targetHighlight = pendingHighlightPathRef.current
          if (targetHighlight) {
            pendingHighlightPathRef.current = null
            const hitIdx = next.items.findIndex((item) => isSameSearchPath(item.path, targetHighlight))
            if (hitIdx >= 0) {
              setVisibleLimit(Math.max(LIST_RENDER_STEP, hitIdx + 40))
              setActiveIndex(hitIdx)
              requestAnimationFrame(() => {
                const rowEl = document.getElementById(`${listId}-${hitIdx}`)
                if (listRef.current && rowEl) scrollItemIntoView(listRef.current, rowEl)
              })
              return
            }
          }
          const prevActivePath = activePathRef.current
          const restoredIdx = prevActivePath ? next.items.findIndex((item) => item.path === prevActivePath) : -1
          const nextIdx = restoredIdx >= 0 ? restoredIdx : 0
          setVisibleLimit((prev) =>
            restoredIdx >= 0 ? Math.max(prev, restoredIdx + 20) : LIST_RENDER_STEP
          )
          setActiveIndex(nextIdx)
          if (savedScrollTopRef.current !== null) {
            const targetScroll = savedScrollTopRef.current
            savedScrollTopRef.current = null
            requestAnimationFrame(() => {
              if (listRef.current) listRef.current.scrollTop = targetScroll
            })
          } else if (restoredIdx < 0 && listRef.current) {
            listRef.current.scrollTop = 0
          }
        })
        .catch((failure) => {
          if (current) setError(messageFor(failure, directPath || dirBrowse ? '无法读取该目录' : '搜索失败'))
        })
        .finally(() => {
          running = false
        })
    }, delayMs)
    return () => {
      current = false
      window.clearTimeout(timer)
      if (running) void window.api.cancelWorkbenchJob().catch(() => undefined)
    }
  }, [
    category,
    composing,
    directory,
    forceKeywordQuery,
    listId,
    listRecursive,
    query,
    recordHistoryQuery,
    refreshSeq,
    rehydrateSeq,
    resultsEvicted,
    searchMode,
    showHidden,
    sortBy,
    visible
  ])

  const changeQuery = useCallback(
    (value: string) => {
      if (value === queryRef.current) return
      setActionError('')
      setError('')
      setMenuState(null)
      setForceKeywordQuery(null)
      if (previewOpen) closePreview(false)
      if (!value.trim()) {
        if (directoryRef.current !== null && searchMode === 'name') {
          setError('')
          setActiveIndex(0)
          selectionAnchorIndexRef.current = null
          setVisibleLimit(LIST_RENDER_STEP)
          setResultsEvicted(false)
          setResultQueryKey('')
          setQuery(value)
          return
        }
        clearResult()
        setQuery(value)
        return
      }
      setResultsEvicted(false)
      setQuery(value)
    },
    [clearResult, closePreview, previewOpen, searchMode]
  )

  const applyDirectoryScope = useCallback(
    (nextDir: string | null, recordHistory = true) => {
      const currentDirectPath = looksLikeDirectPathInput(queryRef.current.trim())
      if (isSameSearchPath(nextDir, directory)) {
        if (!currentDirectPath) return
        setMenuState(null)
        setActionError('')
        setError('')
        setForceKeywordQuery(null)
        if (previewOpen) closePreview(false)
        setQuery('')
        setResultsEvicted(false)
        setResultQueryKey('')
        setActiveIndex(0)
        selectionAnchorIndexRef.current = null
        setVisibleLimit(LIST_RENDER_STEP)
        if (nextDir === null) setResult(null)
        inputRef.current?.focus({ preventScroll: true })
        return
      }
      if (recordHistory) {
        const pushed = pushDirectoryHistory(dirHistoryRef.current, nextDir)
        dirHistoryRef.current = pushed
        setDirHistory(pushed)
      }
      setMenuState(null)
      setActionError('')
      setError('')
      setForceKeywordQuery(null)
      if (previewOpen) closePreview(false)
      if (currentDirectPath) {
        setQuery('')
      }
      setResultsEvicted(false)
      setResultQueryKey('')
      setActiveIndex(0)
      selectionAnchorIndexRef.current = null
      setVisibleLimit(LIST_RENDER_STEP)
      if (!nextDir || nextDir === '/' || isWindowsDriveRootPath(nextDir)) {
        setListRecursive(false)
      }
      if (nextDir === null && (currentDirectPath || !queryRef.current.trim())) {
        setResult(null)
        setResultSurfaceKey('idle')
      }
      verifiedRestoredDirRef.current = nextDir
      setDirectory(nextDir)
      if (rememberLastDir) {
        writeStoredLastDir(nextDir)
      }
      if (nextDir) {
        recordRecentDir(nextDir)
      } else if (searchMode === 'content') {
        setSearchMode('name')
      }
      void window.api.prewarmFolderSearchScope?.(nextDir).catch(() => undefined)
      inputRef.current?.focus({ preventScroll: true })
    },
    [closePreview, directory, previewOpen, recordRecentDir, rememberLastDir, searchMode]
  )

  const navigateDirectoryHistory = useCallback(
    (delta: -1 | 1) => {
      const stepped = stepDirectoryHistory(dirHistoryRef.current, delta)
      if (!stepped) return
      dirHistoryRef.current = stepped.state
      setDirHistory(stepped.state)
      applyDirectoryScope(stepped.target, false)
    },
    [applyDirectoryScope]
  )

  const openPathEditor = useCallback(
    (initialPath?: string) => {
      setMenuState(null)
      setPathInputError('')
      setPathInput(initialPath ?? activeBrowseDir ?? directory ?? '')
      setPathEditorOpen(true)
      requestAnimationFrame(() => {
        pathInputRef.current?.focus({ preventScroll: true })
        pathInputRef.current?.select()
      })
    },
    [activeBrowseDir, directory]
  )

  const closePathEditor = useCallback((restoreSearchFocus = true) => {
    setPathEditorOpen(false)
    setPathInputError('')
    if (restoreSearchFocus) {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [])

  const navigateBrowseDirectory = useCallback(
    (targetDir: string) => {
      setActionError('')
      setError('')
      setMenuState(null)
      setForceKeywordQuery(null)
      if (previewOpen) closePreview(false)
      if (isDirectPathQuery) {
        setQuery(targetDir)
        setResultsEvicted(false)
        setResultQueryKey('')
        setActiveIndex(0)
        setVisibleLimit(LIST_RENDER_STEP)
        inputRef.current?.focus({ preventScroll: true })
        return
      }
      if (searchMode === 'content') setSearchMode('name')
      setQuery('')
      if (isSameSearchPath(targetDir, directory)) {
        setResultQueryKey('')
        setRefreshSeq((n) => n + 1)
        inputRef.current?.focus({ preventScroll: true })
      } else {
        applyDirectoryScope(targetDir, true)
      }
    },
    [applyDirectoryScope, closePreview, directory, isDirectPathQuery, previewOpen, searchMode]
  )

  const lockDirectPathAsScope = useCallback(
    (targetDir: string) => {
      const parsed = parseDirectPathInput(query)
      const nextQuery = parsed?.filterSuffix ?? ''
      setForceKeywordQuery(null)
      setQuery(nextQuery)
      if (isSameSearchPath(targetDir, directory)) {
        setResultQueryKey('')
        setRefreshSeq((n) => n + 1)
        inputRef.current?.focus({ preventScroll: true })
      } else {
        applyDirectoryScope(targetDir, true)
      }
    },
    [applyDirectoryScope, directory, query]
  )

  const handleSubmitPathInput = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault()
      if (pathSubmitting) return
      const trimmed = pathInput.trim()
      if (!trimmed) {
        setPathInputError('请输入要访问的路径')
        pathInputRef.current?.focus({ preventScroll: true })
        return
      }
      setPathSubmitting(true)
      setPathInputError('')
      try {
        const resolved = await window.api.resolveWorkbenchPath(trimmed)
        if (!resolved.exists || !resolved.directory) {
          setPathInputError(resolved.error || '路径不存在或无法访问')
          pathInputRef.current?.focus({ preventScroll: true })
          return
        }
        if (resolved.kind === 'file') {
          pendingHighlightPathRef.current = resolved.resolvedPath
        }
        if (searchMode === 'content') setSearchMode('name')
        setForceKeywordQuery(null)
        setQuery('')
        setPathEditorOpen(false)
        setPathInputError('')
        if (isSameSearchPath(resolved.directory, directory)) {
          verifiedRestoredDirRef.current = resolved.directory
          recordRecentDir(resolved.directory)
          setResultQueryKey('')
          setRefreshSeq((n) => n + 1)
          inputRef.current?.focus({ preventScroll: true })
        } else {
          applyDirectoryScope(resolved.directory, true)
        }
      } catch (failure) {
        setPathInputError(messageFor(failure, '无法访问该路径'))
        pathInputRef.current?.focus({ preventScroll: true })
      } finally {
        setPathSubmitting(false)
      }
    },
    [applyDirectoryScope, directory, pathInput, pathSubmitting, recordRecentDir, searchMode]
  )

  // Global keyboard shortcuts inside File Search: Cmd+Shift+G / Cmd+L (go to path) & Cmd+Up / Alt+Up (parent dir)
  useEffect(() => {
    if (!visible || shortcutOpen) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const k = event.key.toLowerCase()
        if ((event.shiftKey && k === 'g') || (!event.shiftKey && k === 'l')) {
          event.preventDefault()
          event.stopPropagation()
          openPathEditor()
          return
        }
      }
      const parentShortcut = isMac
        ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === 'ArrowUp'
        : event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === 'ArrowUp'
      if (parentShortcut && activeParentDir && !pathEditorOpen && !previewOpen) {
        event.preventDefault()
        event.stopPropagation()
        navigateBrowseDirectory(activeParentDir)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeParentDir, isMac, navigateBrowseDirectory, openPathEditor, pathEditorOpen, previewOpen, shortcutOpen, visible])

  // Keep current directory breadcrumb segment scrolled into view
  useEffect(() => {
    const el = breadcrumbScrollRef.current
    if (!el) return
    el.scrollLeft = el.scrollWidth
  }, [activeBrowseDir])

  const chooseDirectory = async () => {
    if (choosing) return
    setChoosing(true)
    try {
      const picked = await window.api.chooseFolderSearchDirectory()
      if (picked && picked !== directory) {
        applyDirectoryScope(picked, true)
      }
      return picked
    } catch (failure) {
      tool.onToast(messageFor(failure, '无法选择目录'), 'error')
      return null
    } finally {
      setChoosing(false)
      inputRef.current?.focus({ preventScroll: true })
    }
  }

  const handleModeChange = async (nextMode: FolderSearchMode) => {
    if (nextMode === searchMode) return
    setActionError('')
    setError('')
    if (nextMode === 'content' && category === 'folder') {
      setCategory('all')
    }
    if (nextMode === 'content' && !directory) {
      const vaultScope = quickScopes.find((s) => s.id === 'vault' && s.path)
      if (vaultScope?.path) {
        applyDirectoryScope(vaultScope.path, true)
        if (!queryRef.current.trim()) setResult(null)
        setSearchMode('content')
        return
      }
      const picked = await chooseDirectory()
      if (!picked) return
    }
    if (nextMode === 'content' && !queryRef.current.trim()) {
      setResult(null)
      setResultSurfaceKey('idle')
    }
    setResultQueryKey('')
    setSearchMode(nextMode)
    inputRef.current?.focus({ preventScroll: true })
  }

  const runOpenAction = useCallback(
    async (entry: PathSearchMatch, mode: FolderSearchOpenMode) => {
      setActionError('')
      try {
        await window.api.openWorkbenchSearchResult(entry.path, mode)
      } catch (failure) {
        const msg = messageFor(failure, mode === 'open' ? '无法打开所选项目' : '无法定位所选路径')
        setActionError(`${entry.name}：${msg}`)
        tool.onToast(`${entry.name}：${msg}`, 'error')
      }
    },
    [tool]
  )

  const openInTerminal = useCallback(
    async (entry: PathSearchMatch) => {
      setActionError('')
      try {
        await window.api.openWorkbenchSearchTerminal(entry.path)
      } catch (failure) {
        const msg = messageFor(failure, '无法在终端中打开该路径')
        setActionError(`${entry.name}：${msg}`)
        tool.onToast(`${entry.name}：${msg}`, 'error')
      }
    },
    [tool]
  )

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) {
          tool.onToast(`复制${label}失败`, 'error')
          return false
        }
        tool.onToast(`已复制${label}`, 'success')
        return true
      } catch {
        tool.onToast(`复制${label}失败`, 'error')
        return false
      }
    },
    [tool]
  )

  const ensurePluginReady = useCallback(
    async (targetPluginId: string, label: string): Promise<boolean> => {
      const rec = pluginById.get(targetPluginId)
      if (!rec) {
        const manifest = manifestById.get(targetPluginId)
        if (!manifest || !tool.onInstallManifest) {
          tool.onToast(`请在插件中心安装「${label}」插件`, 'info')
          tool.onOpenPluginCenter()
          return false
        }
        setInstallingTargetId(targetPluginId)
        try {
          return await tool.onInstallManifest(manifest)
        } finally {
          setInstallingTargetId(null)
        }
      }
      if (!rec.enabled) {
        if (!tool.onTogglePluginEnabled) {
          tool.onToast(`请在插件中心启用「${label}」插件`, 'info')
          tool.onOpenPluginCenter()
          return false
        }
        setInstallingTargetId(targetPluginId)
        try {
          await tool.onTogglePluginEnabled(targetPluginId, true)
          return true
        } finally {
          setInstallingTargetId(null)
        }
      }
      return true
    },
    [manifestById, pluginById, tool]
  )

  const handleOpenInSmartTool = useCallback(
    async (entry: PathSearchMatch, target: SearchEntryToolHandoff) => {
      if (handoffBusy || installingTargetId) return
      setMenuState(null)
      setActionError('')
      const ready = await ensurePluginReady(target.pluginId, target.pluginName)
      if (!ready) return
      setHandoffBusy(true)
      try {
        const loaded = await window.api.readWorkbenchSearchTextFile(entry.path)
        const payload =
          target.handoffKind === 'json'
            ? {
                id: `fs-json-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                kind: 'json-response-snippet' as const,
                sourcePluginId: tool.pluginId,
                title: loaded.name,
                jsonText: loaded.content,
                sourcePath: entry.path,
                createdAt: Date.now()
              }
            : {
                id: `fs-text-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                kind: 'text-transfer' as const,
                sourcePluginId: tool.pluginId,
                text: loaded.content,
                label: loaded.name,
                createdAt: Date.now()
              }
        if (tool.onOpenPluginWithHandoff) {
          await tool.onOpenPluginWithHandoff(target.pluginId, payload)
        } else {
          await window.api.openPluginWindow(target.pluginId, { handoff: payload })
        }
      } catch (failure) {
        const msg = messageFor(failure, `发送到${target.pluginName}失败`)
        setActionError(msg)
        tool.onToast(msg, 'error')
      } finally {
        setHandoffBusy(false)
      }
    },
    [ensurePluginReady, handoffBusy, installingTargetId, tool]
  )

  const handleTriggerCompareFlow = useCallback(
    async (kind: 'document-diff' | 'data-compare', pair: [PathSearchMatch, PathSearchMatch]) => {
      if (installingTargetId) return
      setActionError('')
      const targetId = kind === 'document-diff' ? DOC_DIFF_PLUGIN_ID : DATA_COMPARE_PLUGIN_ID
      const label = kind === 'document-diff' ? '文档对比' : '数据比对'
      const ready = await ensurePluginReady(targetId, label)
      if (!ready) return
      setCompareConfirm({
        targetKind: kind,
        files: [toHandoffFile(pair[0]), toHandoffFile(pair[1])]
      })
    },
    [ensurePluginReady, installingTargetId]
  )

  const handleConfirmCompareHandoff = useCallback(async () => {
    if (!compareConfirm || handoffBusy) return
    setHandoffBusy(true)
    setActionError('')
    try {
      const checks = await window.api.checkWorkbenchPathsExist([
        compareConfirm.files[0].path,
        compareConfirm.files[1].path
      ])
      const missing = checks.filter((c) => !c.exists || c.kind !== 'file')
      if (missing.length > 0) {
        const missingPaths = new Set(missing.map((m) => m.path))
        const missingNames = compareConfirm.files
          .filter((f) => missingPaths.has(f.path))
          .map((f) => `「${f.name}」（${f.parentDir}）`)
        const msg = `失效项已移动或不可读取：${missingNames.join('、')}；其余勾选项已保留`
        setActionError(msg)
        tool.onToast(msg, 'error')
        setSelectedEntries((prev) => prev.filter((item) => !missingPaths.has(item.path)))
        setCompareConfirm(null)
        return
      }
      const targetPluginId =
        compareConfirm.targetKind === 'document-diff' ? DOC_DIFF_PLUGIN_ID : DATA_COMPARE_PLUGIN_ID
      const payload = {
        id: `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind:
          compareConfirm.targetKind === 'document-diff'
            ? ('document-diff-files' as const)
            : ('data-compare-files' as const),
        sourcePluginId: tool.pluginId,
        files: compareConfirm.files,
        createdAt: Date.now()
      }
      if (tool.onOpenPluginWithHandoff) {
        const opened = await tool.onOpenPluginWithHandoff(targetPluginId, payload)
        if (opened) setCompareConfirm(null)
      } else {
        await window.api.openPluginWindow(targetPluginId, { handoff: payload })
        setCompareConfirm(null)
      }
    } catch (failure) {
      const msg = messageFor(failure, '发送至对比工具失败')
      setActionError(msg)
      tool.onToast(msg, 'error')
    } finally {
      setHandoffBusy(false)
    }
  }, [compareConfirm, handoffBusy, tool])

  const handleSendImageToOcr = useCallback(
    async (entry: PathSearchMatch) => {
      if (!isOcrImagePath(entry.path) || handoffBusy || installingTargetId) return
      setMenuState(null)
      setActionError('')
      const ready = await ensurePluginReady(OCR_PLUGIN_ID, 'OCR 文字识别')
      if (!ready) return
      setHandoffBusy(true)
      try {
        const [check] = await window.api.checkWorkbenchPathsExist([entry.path])
        if (!check?.exists || check.kind !== 'file') {
          const msg = `图片「${entry.name}」已移动或无法访问`
          setActionError(msg)
          tool.onToast(msg, 'error')
          return
        }
        const payload = {
          id: `ocr-handoff-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind: 'ocr-image-file' as const,
          sourcePluginId: tool.pluginId,
          file: toHandoffFile(entry),
          createdAt: Date.now()
        }
        if (tool.onOpenPluginWithHandoff) {
          await tool.onOpenPluginWithHandoff(OCR_PLUGIN_ID, payload)
        } else {
          await window.api.openPluginWindow(OCR_PLUGIN_ID, { handoff: payload })
        }
      } catch (failure) {
        const msg = messageFor(failure, '发送到 OCR 文字识别失败')
        setActionError(msg)
        tool.onToast(msg, 'error')
      } finally {
        setHandoffBusy(false)
      }
    },
    [ensurePluginReady, handoffBusy, installingTargetId, tool]
  )

  const handleConfirmAttachToNote = useCallback(async () => {
    if (attachConfirmEntries.length === 0 || attaching) return
    setAttaching(true)
    setActionError('')
    const baseReqId =
      attachRequestIdRef.current ?? `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    attachRequestIdRef.current = baseReqId
    try {
      let succeeded = 0
      const failures: string[] = []
      for (let i = 0; i < attachConfirmEntries.length; i++) {
        const entry = attachConfirmEntries[i]
        const reqId = attachConfirmEntries.length === 1 ? baseReqId : `${baseReqId}-${i}`
        const res = await window.api.insertWorkbenchSearchAttachment(entry.path, reqId)
        if (res.ok) succeeded++
        else failures.push(`${entry.name}（${res.error || '写入失败'}）`)
      }
      const noteName = tool.activeNoteTitle?.trim() ? `《${tool.activeNoteTitle.trim()}》` : '当前笔记'
      if (succeeded > 0 && failures.length === 0) {
        const msg =
          attachConfirmEntries.length === 1
            ? `已将「${attachConfirmEntries[0].name}」复制到笔记库并插入${noteName}`
            : `已将 ${succeeded} 个文件作为附件插入${noteName}`
        tool.onToast(msg, 'success')
        setAttachConfirmEntries([])
        attachRequestIdRef.current = null
      } else if (succeeded > 0) {
        const msg = `已插入 ${succeeded} 个附件，失败 ${failures.length} 个：${failures.join('、')}`
        setActionError(msg)
        tool.onToast(msg, 'error')
        setAttachConfirmEntries([])
        attachRequestIdRef.current = null
      } else {
        const msg = failures[0] || '插入附件失败（已清理未引用附件）'
        setActionError(msg)
        tool.onToast(msg, 'error')
      }
    } catch (failure) {
      const msg = messageFor(failure, '插入附件失败')
      setActionError(msg)
      tool.onToast(msg, 'error')
    } finally {
      setAttaching(false)
    }
  }, [attachConfirmEntries, attaching, tool])

  const toggleSelection = useCallback((entry: PathSearchMatch) => {
    setActionError('')
    setCompareConfirm(null)
    setSelectedEntries((prev) => {
      const exists = prev.some((item) => item.path === entry.path)
      if (exists) return prev.filter((item) => item.path !== entry.path)
      return [...prev, entry]
    })
  }, [])

  const selectRange = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (items.length === 0) return
      const start = Math.max(0, Math.min(fromIndex, toIndex))
      const end = Math.min(items.length - 1, Math.max(fromIndex, toIndex))
      const rangeItems = items.slice(start, end + 1)
      setActionError('')
      setCompareConfirm(null)
      setSelectedEntries((prev) => {
        const existing = new Set(prev.map((entry) => entry.path))
        const additions = rangeItems.filter((entry) => !existing.has(entry.path))
        return additions.length > 0 ? [...prev, ...additions] : prev
      })
    },
    [items]
  )

  const allVisibleSelected = useMemo(
    () => visibleItems.length > 0 && visibleItems.every((entry) => selectedPathSet.has(entry.path)),
    [selectedPathSet, visibleItems]
  )

  const selectAllVisible = useCallback(() => {
    if (visibleItems.length === 0) return
    setActionError('')
    setCompareConfirm(null)
    setSelectedEntries((prev) => {
      const existing = new Set(prev.map((entry) => entry.path))
      const additions = visibleItems.filter((entry) => !existing.has(entry.path))
      return additions.length > 0 ? [...prev, ...additions] : prev
    })
  }, [visibleItems])

  const clearSelectedEntries = useCallback(() => {
    setActionError('')
    setSelectedEntries([])
    setCompareConfirm(null)
    setAttachConfirmEntries([])
    attachRequestIdRef.current = null
    selectionAnchorIndexRef.current = null
  }, [])

  const exitMultiSelect = useCallback(() => {
    setMultiSelect(false)
    setSelectedEntries([])
    setCompareConfirm(null)
    setAttachConfirmEntries([])
    attachRequestIdRef.current = null
    selectionAnchorIndexRef.current = null
  }, [])

  // Layered Escape: menu/settings -> preview -> path editor -> confirm bars -> multi-select -> non-empty query -> Sheet close
  useEffect(() => {
    if (!visible || shortcutOpen) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (event.isComposing || event.keyCode === 229) return
      if (isConfirmDialogOpen() || isPageGuideTourOpen() || document.querySelector('[data-hotkey-recording="true"]')) return

      if (menuState) {
        event.preventDefault()
        event.stopPropagation()
        setMenuState(null)
        return
      }
      if (settingsOpen) {
        event.preventDefault()
        event.stopPropagation()
        setSettingsOpen(false)
        settingsBtnRef.current?.focus({ preventScroll: true })
        return
      }
      if (hasOpenPortalMenu()) return
      if (previewOpen) {
        event.preventDefault()
        event.stopPropagation()
        const focusInPreview = Boolean(previewDrawerRef.current?.contains(document.activeElement))
        closePreview(focusInPreview)
        return
      }
      if (pathEditorOpen) {
        event.preventDefault()
        event.stopPropagation()
        closePathEditor(true)
        return
      }
      if (compareConfirm) {
        event.preventDefault()
        event.stopPropagation()
        setCompareConfirm(null)
        return
      }
      if (attachConfirmEntries.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        setAttachConfirmEntries([])
        attachRequestIdRef.current = null
        return
      }
      if (multiSelect) {
        event.preventDefault()
        event.stopPropagation()
        exitMultiSelect()
        return
      }
      if (queryRef.current.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        changeQuery('')
        inputRef.current?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    attachConfirmEntries.length,
    changeQuery,
    closePathEditor,
    closePreview,
    compareConfirm,
    exitMultiSelect,
    menuState,
    multiSelect,
    pathEditorOpen,
    previewOpen,
    settingsOpen,
    shortcutOpen,
    visible
  ])

  // Pro keyboard shortcuts: path copy (Cmd/Ctrl+Shift+C), QuickLook toggle (Cmd/Ctrl+P), directory Back/Forward (Alt+Left/Right, Cmd+[/])
  useEffect(() => {
    if (!visible || shortcutOpen) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if (isConfirmDialogOpen() || isPageGuideTourOpen() || document.querySelector('[data-hotkey-recording="true"]')) return
      if (pathEditorOpen || menuState || settingsOpen || hasOpenPortalMenu()) return

      const mod = event.metaKey || event.ctrlKey
      const keyLower = event.key.toLowerCase()

      if (mod && event.shiftKey && !event.altKey && keyLower === 'c') {
        if (multiSelect && selectedEntries.length > 0) {
          event.preventDefault()
          event.stopPropagation()
          void copyText(
            selectedEntries.map((entry) => entry.path).join('\n'),
            `${selectedEntries.length} 条路径`
          )
          return
        }
        if (selected && !resultStale) {
          event.preventDefault()
          event.stopPropagation()
          void copyText(selected.path, '路径')
          return
        }
      }

      if (mod && !event.shiftKey && !event.altKey && keyLower === 'p') {
        event.preventDefault()
        event.stopPropagation()
        if (previewOpen) {
          const focusInPreview = Boolean(previewDrawerRef.current?.contains(document.activeElement))
          closePreview(focusInPreview)
        } else if (!multiSelect && selected && !resultStale) {
          void openPreview(selected)
        }
        return
      }

      const macBack =
        isMac &&
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === '[' || event.code === 'BracketLeft')
      const macForward =
        isMac &&
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === ']' || event.code === 'BracketRight')
      const altArrow = event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey
      const allowAltNav = !(isMac && document.activeElement === inputRef.current && queryRef.current.length > 0)
      const backShortcut = macBack || (altArrow && allowAltNav && event.key === 'ArrowLeft')
      const forwardShortcut = macForward || (altArrow && allowAltNav && event.key === 'ArrowRight')

      if (backShortcut) {
        if (canGoBack) {
          event.preventDefault()
          event.stopPropagation()
          navigateDirectoryHistory(-1)
        }
        return
      }
      if (forwardShortcut) {
        if (canGoForward) {
          event.preventDefault()
          event.stopPropagation()
          navigateDirectoryHistory(1)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    canGoBack,
    canGoForward,
    closePreview,
    copyText,
    isMac,
    menuState,
    multiSelect,
    navigateDirectoryHistory,
    openPreview,
    pathEditorOpen,
    previewOpen,
    resultStale,
    selected,
    selectedEntries,
    settingsOpen,
    shortcutOpen,
    visible
  ])

  const openEntryMenu = useCallback(
    (entry: PathSearchMatch, anchorEl: HTMLElement | null, anchorPoint: { x: number; y: number } | null) => {
      setMenuState({ entry, anchorEl, anchorPoint })
    },
    []
  )

  const handleRowContextMenu = (event: MouseEvent<HTMLElement>, entry: PathSearchMatch, index: number) => {
    event.preventDefault()
    setActiveIndex(index)
    openEntryMenu(entry, null, { x: event.clientX, y: event.clientY })
  }

  const handleActivateEntry = useCallback(
    (entry: PathSearchMatch) => {
      if (isListingMode && entry.kind === 'folder' && !isMacPackagePath(entry.path, isMac)) {
        navigateBrowseDirectory(entry.path)
        return
      }
      void runOpenAction(entry, 'default')
    },
    [isListingMode, isMac, navigateBrowseDirectory, runOpenAction]
  )

  const moveActiveIndex = useCallback(
    (next: number, focusRow = false) => {
      if (items.length === 0) return
      const wrapped = ((next % items.length) + items.length) % items.length
      if (wrapped >= visibleLimit - 10) {
        setVisibleLimit((prev) => Math.max(prev, Math.min(items.length, wrapped + LIST_RENDER_STEP)))
      }
      setActiveIndex(wrapped)
      requestAnimationFrame(() => {
        const nextEl = document.getElementById(`${listId}-${wrapped}`)
        if (nextEl) {
          if (listRef.current) scrollItemIntoView(listRef.current, nextEl)
          if (focusRow) nextEl.focus({ preventScroll: true })
        }
      })
    },
    [items.length, listId, visibleLimit]
  )

  const handleQueryKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (!selected || resultStale) return
    if (
      event.key === 'Tab' &&
      !event.shiftKey &&
      isDirectPathQuery &&
      result?.partialPathFilter &&
      selected.kind === 'folder' &&
      !isMacPackagePath(selected.path, isMac)
    ) {
      event.preventDefault()
      changeQuery(joinSearchPathWithTrailingSep(selected.path))
      return
    }
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault()
      const rowEl = document.getElementById(`${listId}-${activeIndex}`)
      openEntryMenu(selected, rowEl ?? moreBtnRef.current, null)
      return
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      (event.metaKey || event.ctrlKey || event.altKey) &&
      !compareConfirm &&
      !pathEditorOpen
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) void runOpenAction(selected, 'reveal')
      return
    }
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      if (!event.repeat) handleActivateEntry(selected)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    moveActiveIndex(activeIndex + step, false)
  }

  const handleRowKeyDown = (event: KeyboardEvent<HTMLElement>, item: PathSearchMatch, index: number) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      moveActiveIndex(index + step, true)
      return
    }
    if (event.key === 'ArrowRight' && item.kind === 'folder' && !isMacPackagePath(item.path, isMac) && !resultStale) {
      event.preventDefault()
      navigateBrowseDirectory(item.path)
      return
    }
    if (event.key === 'Backspace' && activeParentDir && !resultStale) {
      event.preventDefault()
      navigateBrowseDirectory(activeParentDir)
      return
    }
    if (event.key === ' ') {
      if (multiSelect) {
        event.preventDefault()
        selectionAnchorIndexRef.current = index
        toggleSelection(item)
        return
      }
      if (!resultStale && (previewOpen || getSearchPreviewKind(item))) {
        event.preventDefault()
        if (previewOpen && previewEntry?.path === item.path) closePreview(true)
        else void openPreview(item)
        return
      }
    }
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault()
      openEntryMenu(item, event.currentTarget, null)
      return
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      (event.metaKey || event.ctrlKey || event.altKey) &&
      !resultStale &&
      !compareConfirm
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) void runOpenAction(item, 'reveal')
      return
    }
    if (event.key === 'Enter' && !event.repeat && !resultStale) {
      event.preventDefault()
      handleActivateEntry(item)
    }
  }

  const pluginButtonLabel = (targetId: string, name: string, actionVerb: string) => {
    const rec = pluginById.get(targetId)
    if (!rec) return installingTargetId === targetId ? `正在安装${name}…` : `安装${name}…`
    if (!rec.enabled) return installingTargetId === targetId ? `正在启用${name}…` : `启用${name}…`
    return actionVerb
  }

  const menuEntry = menuState?.entry
  const menuMeta = menuEntry ? describeSearchEntryActions(menuEntry, isMac) : null
  const menuRelativePath = menuEntry ? computeRelativeSearchPath(menuEntry.path, activeBrowseDir ?? directory) : null
  const menuPreviewable = Boolean(getSearchPreviewKind(menuEntry))
  const menuOcrImage = Boolean(menuEntry && menuEntry.kind === 'file' && isOcrImagePath(menuEntry.path))
  const menuSmartTool = resolveSearchEntryToolHandoff(menuEntry)
  const menuAttachable = isAttachableSearchEntry(menuEntry, isMac)
  const attachMenuLabel = tool.activeNoteTitle?.trim()
    ? `作为附件插入《${tool.activeNoteTitle.trim()}》…`
    : '作为附件插入当前笔记…'

  const previewSmartTool = resolveSearchEntryToolHandoff(previewEntry ?? undefined)
  const previewOcrImage = Boolean(previewEntry && previewEntry.kind === 'file' && isOcrImagePath(previewEntry.path))
  const previewKind = getSearchPreviewKind(previewEntry ?? undefined)
  const previewActionMeta = useMemo(
    () => (previewEntry ? describeSearchEntryActions(previewEntry, isMac) : null),
    [previewEntry, isMac]
  )
  const isRenderedBrowseDirPinned = isDirPinned(renderedBrowseDir)
  const isQuickScopePath = useCallback(
    (dirPath: string | null) => Boolean(dirPath && quickScopes.some((s) => isSameSearchPath(s.path, dirPath))),
    [quickScopes]
  )
  const { folderScopes, driveScopes } = useMemo(() => {
    const folders: FolderSearchQuickScope[] = []
    const drives: FolderSearchQuickScope[] = []
    for (const s of quickScopes) {
      if (s.kind === 'drive' || s.id.startsWith('drive:') || s.id.startsWith('volume:')) {
        drives.push(s)
      } else {
        folders.push(s)
      }
    }
    return { folderScopes: folders, driveScopes: drives }
  }, [quickScopes])
  const savedDirs = useMemo(() => {
    const seen = new Set<string>()
    const merged: Array<{ path: string; pinned: boolean }> = []
    for (const d of pinnedDirs) {
      if (!seen.has(d)) {
        seen.add(d)
        merged.push({ path: d, pinned: true })
      }
    }
    for (const d of recentDirs) {
      if (!seen.has(d)) {
        seen.add(d)
        merged.push({ path: d, pinned: false })
      }
    }
    return merged.slice(0, 6)
  }, [pinnedDirs, recentDirs])
  const homeDirPrefix = useMemo(() => {
    const sample = quickScopes.find((s) => s.id === 'desktop' || s.id === 'documents' || s.id === 'downloads')?.path
    return sample ? getParentDirLabel(sample) || null : null
  }, [quickScopes])
  const breadcrumbs = useMemo(
    () => (renderedBrowseDir ? splitPathBreadcrumbs(renderedBrowseDir, homeDirPrefix) : []),
    [renderedBrowseDir, homeDirPrefix]
  )
  const activeScopeLabel = useMemo(() => {
    if (!directory) return '全系统'
    const matched = quickScopes.find((s) => isSameSearchPath(s.path, directory))
    return matched ? matched.label : shortDirLabel(directory)
  }, [directory, quickScopes])
  const categoryOptions = useMemo(
    () => CATEGORY_OPTIONS.filter((opt) => !(searchMode === 'content' && opt.value === 'folder')),
    [searchMode]
  )

  return (
    <PluginSheet
      open
      pluginId={tool.pluginId}
      title="文件搜索"
      icon={<FolderSearch size={16} strokeWidth={1.75} />}
      minWidth={620}
      onClose={tool.onClose}
      onPrimary={() => {
        if (pathEditorOpen) {
          void handleSubmitPathInput()
          return
        }
        if (resultStale) return
        if (compareConfirm) {
          void handleConfirmCompareHandoff()
          return
        }
        if (multiSelect && comparableDocPair) {
          void handleTriggerCompareFlow('document-diff', comparableDocPair)
          return
        }
        if (multiSelect && comparableDataPair) {
          void handleTriggerCompareFlow('data-compare', comparableDataPair)
          return
        }
        if (selected) handleActivateEntry(selected)
      }}
      onFind={() => inputRef.current?.focus({ preventScroll: true })}
      headerExtra={
        <div className="flex items-center gap-1">
          <DropdownSelect
            size="xs"
            variant="ghost"
            align="right"
            menuWidthClass="w-36"
            ariaLabel="按文件类型筛选"
            className={`w-auto rounded-sm ${category !== 'all' ? 'text-accent hover:text-accent' : ''}`}
            value={category}
            options={categoryOptions}
            onChange={(next) => {
              setCategory(next as FolderSearchCategory)
              setResultQueryKey('')
            }}
          />
          <DropdownSelect
            size="xs"
            variant="ghost"
            align="right"
            menuWidthClass="w-36"
            ariaLabel="结果排序方式"
            className="w-auto rounded-sm"
            value={sortBy}
            options={SORT_OPTIONS}
            onChange={(next) => {
              setSortBy(next as FolderSearchSort)
              setResultQueryKey('')
            }}
          />
          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-separator/80" />
          {multiSelect ? (
            <Button
              size="xs"
              variant="primary"
              icon={<CheckSquare size={13} strokeWidth={1.75} />}
              onClick={exitMultiSelect}
            >
              {selectedEntries.length > 0 ? `多选 (${selectedEntries.length})` : '多选'}
            </Button>
          ) : (
            <IconButton
              size="xs"
              label="多选文件（批量复制路径、插附件或对比）"
              onClick={() => setMultiSelect(true)}
            >
              <CheckSquare size={14} strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton
            ref={settingsBtnRef}
            size="xs"
            label="搜索显示与记忆设置"
            active={settingsOpen}
            onClick={() => setSettingsOpen((prev) => !prev)}
          >
            <SlidersHorizontal size={14} strokeWidth={1.75} />
          </IconButton>
          {plugin && (
            <IconButton size="xs" label="设置文件搜索快捷键" onClick={() => setShortcutOpen(true)}>
              <Keyboard size={15} strokeWidth={1.75} />
            </IconButton>
          )}
        </div>
      }
    >
      <div ref={containerRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Clean 2-Row Search Header: Unified 32px Search Bar + 28px Scope Rail */}
        <div className="mv-plugin-toolbar shrink-0 space-y-2 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <SearchField
              ref={inputRef}
              controlSize="md"
              data-initial-focus
              className="flex-1 min-w-[180px]"
              aria-label="搜索文件和文件夹"
              role="combobox"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded={items.length > 0}
              aria-activedescendant={selected ? `${listId}-${activeIndex}` : undefined}
              autoComplete="off"
              spellCheck={false}
              maxLength={PATH_SEARCH_QUERY_LIMIT}
              placeholder={
                searchMode === 'content'
                  ? '搜目录内文本内容…'
                  : directory
                    ? '在当前目录搜索，或输入新路径访问…'
                    : '搜文件名，或输入路径直接访问（如 ~/Downloads）…'
              }
              value={query}
              onValueChange={changeQuery}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={(event) => {
                setComposing(false)
                changeQuery(event.currentTarget.value)
              }}
              onKeyDown={handleQueryKey}
            />
            <SegmentedControl<FolderSearchMode>
              size="md"
              label="搜索模式"
              value={searchMode}
              onChange={(next) => void handleModeChange(next)}
              options={[
                { value: 'name', label: '文件名' },
                { value: 'content', label: '搜内容' }
              ]}
            />
            <Button
              variant={pathEditorOpen ? 'primary' : 'secondary'}
              size="md"
              className="px-2.5 text-footnote gap-1.5"
              title={`输入指定路径直接访问 (${isMac ? '⌘⇧G / ⌘L' : 'Ctrl+L'})`}
              icon={<FolderInput size={14} strokeWidth={1.75} />}
              onClick={() => (pathEditorOpen ? closePathEditor(true) : openPathEditor())}
            >
              指定路径
            </Button>
            <Button
              data-guide-target="folder-search-scope"
              variant="secondary"
              size="md"
              className="px-3 text-footnote gap-1.5"
              disabled={choosing}
              icon={<FolderOpen size={14} strokeWidth={1.75} />}
              onClick={() => void chooseDirectory()}
            >
              选目录
            </Button>
          </div>

          <SatinCollapse open={pathEditorOpen} unmountOnExit>
            <form onSubmit={(event) => void handleSubmitPathInput(event)} className="space-y-1">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <FolderInput
                    size={14}
                    strokeWidth={1.75}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-tertiary"
                    aria-hidden="true"
                  />
                  <input
                    ref={pathInputRef}
                    type="text"
                    aria-label="输入指定路径访问"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={PATH_SEARCH_QUERY_LIMIT}
                    value={pathInput}
                    onChange={(event) => {
                      setPathInput(event.currentTarget.value)
                      if (pathInputError) setPathInputError('')
                    }}
                    placeholder={
                      isMac
                        ? '输入或粘贴目录/文件路径，如 /Applications/data 或 ~/Downloads'
                        : '输入或粘贴目录/文件路径，如 C:\\Users\\... 或 D:\\'
                    }
                    className="h-8 w-full rounded-md border border-separator-strong bg-window pl-8 pr-2.5 font-mono text-caption text-primary placeholder:text-tertiary focus:border-accent focus:outline-none"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={pathSubmitting || !pathInput.trim()}
                >
                  {pathSubmitting ? '访问中…' : '访问'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={pathSubmitting}
                  onClick={() => closePathEditor(true)}
                >
                  取消
                </Button>
              </div>
              {pathInputError && (
                <p role="alert" className="px-0.5 text-caption text-danger break-words">
                  {pathInputError}
                </p>
              )}
            </form>
          </SatinCollapse>

          {/* Scope Rail */}
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {folderScopes.map((scope) => {
              const active = isDirectPathQuery
                ? Boolean(activeBrowseDir && scope.path && isSameSearchPath(activeBrowseDir, scope.path))
                : isSameSearchPath(directory, scope.path)
              const disabledInContent = searchMode === 'content' && scope.path === null
              return (
                <FilterChip
                  key={scope.id}
                  active={active}
                  disabled={disabledInContent}
                  title={disabledInContent ? '搜内容模式需先指定目录' : scope.path ?? '全系统（索引 + 并行扫描）'}
                  onClick={() => applyDirectoryScope(scope.path, true)}
                >
                  {scope.label}
                </FilterChip>
              )
            })}
            {driveScopes.length > 0 && (
              <>
                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-separator" />
                {driveScopes.map((scope) => {
                  const active = isDirectPathQuery
                    ? Boolean(activeBrowseDir && scope.path && isSameSearchPath(activeBrowseDir, scope.path))
                    : isSameSearchPath(directory, scope.path)
                  return (
                    <FilterChip
                      key={scope.id}
                      active={active}
                      title={scope.path ? `${scope.path}（按此磁盘搜索）` : scope.label}
                      onClick={() => applyDirectoryScope(scope.path, true)}
                    >
                      <HardDrive size={11} strokeWidth={1.75} className="shrink-0 opacity-75" />
                      {scope.label}
                    </FilterChip>
                  )
                })}
              </>
            )}
            {directory && !isQuickScopePath(directory) && (
              <span
                className="inline-flex h-6 max-w-[260px] shrink-0 items-center gap-1 rounded-full border border-accent/40 bg-accent-soft px-2 text-caption font-medium text-accent"
                title={directory}
              >
                <FolderOpen size={11} strokeWidth={1.75} className="shrink-0" />
                <span className="truncate">{shortDirLabel(directory)}</span>
                <IconButton
                  size="xs"
                  label={isDirPinned(directory) ? '取消固定目录' : '固定常用目录'}
                  active={isDirPinned(directory)}
                  onClick={() => togglePinDir(directory)}
                >
                  <Pin size={11} strokeWidth={2} className={isDirPinned(directory) ? 'fill-current' : ''} />
                </IconButton>
                <IconButton
                  size="xs"
                  label="清除目录范围"
                  onClick={() => applyDirectoryScope(null, true)}
                >
                  <X size={11} strokeWidth={2} />
                </IconButton>
              </span>
            )}
            {!activeBrowseDir && (canGoBack || canGoForward) && (
              <span className="inline-flex shrink-0 items-center gap-0.5">
                <IconButton
                  size="xs"
                  label={
                    prevHistoryDir !== undefined
                      ? `后退到 ${prevHistoryDir ? shortDirLabel(prevHistoryDir) : '全系统'} (${isMac ? '⌘[' : 'Alt+←'})`
                      : `后退 (${isMac ? '⌘[' : 'Alt+←'})`
                  }
                  disabled={!canGoBack}
                  onClick={() => navigateDirectoryHistory(-1)}
                >
                  <ArrowLeft size={13} strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  label={
                    nextHistoryDir !== undefined
                      ? `前进到 ${nextHistoryDir ? shortDirLabel(nextHistoryDir) : '全系统'} (${isMac ? '⌘]' : 'Alt+→'})`
                      : `前进 (${isMac ? '⌘]' : 'Alt+→'})`
                  }
                  disabled={!canGoForward}
                  onClick={() => navigateDirectoryHistory(1)}
                >
                  <ArrowRight size={13} strokeWidth={1.75} />
                </IconButton>
              </span>
            )}
          </div>

          {actionError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-danger/30 bg-danger-soft/70 px-2.5 py-1.5 text-caption text-danger"
            >
              <span className="min-w-0 break-words">{actionError}</span>
              <IconButton size="xs" label="关闭提示" onClick={() => setActionError('')}>
                <X size={13} strokeWidth={2} />
              </IconButton>
            </div>
          )}
        </div>

        {/* Directory Browse & Breadcrumb Bar (smooth glide when switching scopes) */}
        <SatinCollapse open={Boolean(activeBrowseDir)} unmountOnExit className="shrink-0">
          {renderedBrowseDir && (
            <div className="border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 px-3 py-1 flex items-center justify-between gap-2 min-h-[34px]">
              <div className="flex items-center gap-1 min-w-0 flex-1">
                <IconButton
                  size="xs"
                  label={
                    prevHistoryDir !== undefined
                      ? `后退到 ${prevHistoryDir ? shortDirLabel(prevHistoryDir) : '全系统'} (${isMac ? '⌘[' : 'Alt+←'})`
                      : `后退 (${isMac ? '⌘[' : 'Alt+←'})`
                  }
                  disabled={!canGoBack}
                  onClick={() => navigateDirectoryHistory(-1)}
                >
                  <ArrowLeft size={13} strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  label={
                    nextHistoryDir !== undefined
                      ? `前进到 ${nextHistoryDir ? shortDirLabel(nextHistoryDir) : '全系统'} (${isMac ? '⌘]' : 'Alt+→'})`
                      : `前进 (${isMac ? '⌘]' : 'Alt+→'})`
                  }
                  disabled={!canGoForward}
                  onClick={() => navigateDirectoryHistory(1)}
                >
                  <ArrowRight size={13} strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  size="xs"
                  label={renderedParentDir ? `返回上级目录 (${isMac ? '⌘↑' : 'Alt+↑'})` : '已在根目录'}
                  disabled={!renderedParentDir}
                  onClick={() => {
                    if (renderedParentDir) navigateBrowseDirectory(renderedParentDir)
                  }}
                >
                  <ArrowUp size={13} strokeWidth={1.75} />
                </IconButton>
                <div
                  ref={breadcrumbScrollRef}
                  aria-label="当前访问路径"
                  className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  title={renderedBrowseDir}
                >
                  {breadcrumbs.map((seg, idx) => {
                    const isLast = idx === breadcrumbs.length - 1
                    return (
                      <span key={seg.path} className="inline-flex items-center gap-0.5 shrink-0">
                        {idx > 0 && (
                          <ChevronRight size={11} strokeWidth={1.75} className="text-tertiary shrink-0" aria-hidden="true" />
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="plain"
                          onClick={() => navigateBrowseDirectory(seg.path)}
                          title={seg.path}
                          className={`h-6 px-1.5 text-caption ${
                            isLast ? 'font-medium text-primary' : 'text-secondary hover:text-primary'
                          }`}
                        >
                          {seg.label}
                        </Button>
                      </span>
                    )
                  })}
                </div>
                <IconButton
                  size="xs"
                  label={`编辑访问路径 (${isMac ? '⌘⇧G' : 'Ctrl+L'})`}
                  onClick={() => openPathEditor(renderedBrowseDir)}
                >
                  <Pencil size={12} strokeWidth={1.75} />
                </IconButton>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {result?.matchedFilePath && (
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      pendingHighlightPathRef.current = result.matchedFilePath ?? null
                      navigateBrowseDirectory(renderedBrowseDir)
                    }}
                  >
                    列出所在目录
                  </Button>
                )}
                {isDirectPathQuery && !isSameSearchPath(renderedBrowseDir, directory) && (
                  <Button
                    size="xs"
                    variant="secondary"
                    title="将此路径设为当前搜索目录范围，并清空搜索框以便输入关键词筛选"
                    onClick={() => lockDirectPathAsScope(renderedBrowseDir)}
                  >
                    设为范围
                  </Button>
                )}
                {!result?.matchedFilePath && !result?.partialPathFilter && (
                  <FilterChip
                    active={listRecursive}
                    title="切换仅列出当前目录或递归列出所有子目录文件"
                    onClick={() => {
                      setListRecursive((prev) => !prev)
                      setResultQueryKey('')
                    }}
                  >
                    <Layers size={11} strokeWidth={1.75} className="shrink-0 opacity-80" />
                    含子目录
                  </FilterChip>
                )}
                {!result?.matchedFilePath && (
                  <FilterChip
                    active={showHidden}
                    title={showHidden ? '隐藏以 . 开头的隐藏文件' : '显示隐藏文件与文件夹'}
                    onClick={() => {
                      setShowHidden((prev) => {
                        const next = !prev
                        writeBoolPref(SHOW_HIDDEN_STORAGE_KEY, next)
                        return next
                      })
                      setResultQueryKey('')
                    }}
                  >
                    {showHidden ? (
                      <Eye size={11} strokeWidth={1.75} className="shrink-0 opacity-80" />
                    ) : (
                      <EyeOff size={11} strokeWidth={1.75} className="shrink-0 opacity-75" />
                    )}
                    {!showHidden && (result?.hiddenCount ?? 0) > 0 ? `隐藏 +${result!.hiddenCount}` : '隐藏'}
                  </FilterChip>
                )}
                <IconButton
                  size="xs"
                  label={isRenderedBrowseDirPinned ? '取消固定此目录' : '固定为常用目录'}
                  active={isRenderedBrowseDirPinned}
                  onClick={() => togglePinDir(renderedBrowseDir)}
                >
                  <Pin size={12} strokeWidth={1.75} className={isRenderedBrowseDirPinned ? 'fill-current' : ''} />
                </IconButton>
                <IconButton
                  size="xs"
                  label={isMac ? '在 Finder 中打开当前目录' : '在资源管理器中打开当前目录'}
                  onClick={() =>
                    void runOpenAction(
                      { path: renderedBrowseDir, name: shortDirLabel(renderedBrowseDir), kind: 'folder' },
                      'open'
                    )
                  }
                >
                  <ExternalLink size={12} strokeWidth={1.75} />
                </IconButton>
              </div>
            </div>
          )}
        </SatinCollapse>

        {/* Main Body: Results List + Optional On-Demand Inline Preview Drawer */}
        <div className="relative min-h-0 flex-1 flex bg-window overflow-hidden">
          <div className="relative min-w-0 flex-1 h-full overflow-hidden">
            {/* Subtle top hairline progress indicator (zero layout height shift) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden bg-separator/50 transition-opacity duration-150 ${
                showLoading ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {showLoading && <div className="h-full rounded-full bg-accent mv-progress-indeterminate" />}
            </div>

            <div
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={isListingMode ? '目录文件列表' : '搜索结果'}
              aria-multiselectable={multiSelect}
              aria-busy={queryPending}
              onScroll={(event) => {
                if (items.length <= visibleLimit) return
                const el = event.currentTarget
                if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) {
                  setVisibleLimit((prev) => Math.min(items.length, prev + LIST_RENDER_STEP))
                }
              }}
              className={`h-full overflow-y-auto overflow-x-hidden mv-thin-scroll px-2 py-1.5 transition-opacity duration-150 ${
                showLoading && items.length > 0 ? 'opacity-50 pointer-events-none' : 'opacity-100'
              }`}
            >
              <div key={resultSurfaceKey} className="mv-fade-in">
                {visibleItems.map((item, index) => {
              const isFile = item.kind === 'file'
              const isNormalFolder = item.kind === 'folder' && !isMacPackagePath(item.path, isMac)
              const checked = selectedPathSet.has(item.path)
              const parentPath = getParentDirLabel(item.path) || item.path
              const baseScopeDir = activeBrowseDir ?? directory
              const relParent = baseScopeDir ? computeRelativeSearchPath(parentPath, baseScopeDir) : null
              const isDirectChildOfBrowse = Boolean(
                activeBrowseDir && isSameSearchPath(parentPath, activeBrowseDir)
              )
              const displayDir = relParent
                ? `./${relParent}`
                : isDirectChildOfBrowse
                  ? isFile
                    ? '当前目录'
                    : '子文件夹'
                  : parentPath
              return (
                <div
                  key={item.path}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-label={`${isFile ? '文件' : '文件夹'} ${item.path}`}
                  aria-selected={multiSelect ? checked : index === activeIndex}
                  tabIndex={index === activeIndex ? 0 : -1}
                  className={`mv-keyboard-focus group flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left ${
                    index === activeIndex
                      ? 'bg-accent-soft'
                      : checked
                        ? 'bg-accent-soft/50'
                        : 'hover:bg-subtle'
                  }`}
                  onFocus={() => setActiveIndex(index)}
                  onClick={(event) => {
                    if (event.shiftKey) {
                      event.preventDefault()
                      const anchor = selectionAnchorIndexRef.current ?? activeIndex
                      if (selectionAnchorIndexRef.current === null) selectionAnchorIndexRef.current = anchor
                      if (!multiSelect) setMultiSelect(true)
                      selectRange(anchor, index)
                      setActiveIndex(index)
                      return
                    }
                    setActiveIndex(index)
                    selectionAnchorIndexRef.current = index
                    if (event.metaKey || event.ctrlKey) {
                      if (!multiSelect) setMultiSelect(true)
                      toggleSelection(item)
                      return
                    }
                    if (multiSelect) {
                      toggleSelection(item)
                    }
                  }}
                  onDoubleClick={() => {
                    if (!resultStale && !multiSelect) handleActivateEntry(item)
                  }}
                  onContextMenu={(event) => handleRowContextMenu(event, item, index)}
                  onKeyDown={(event) => handleRowKeyDown(event, item, index)}
                >
                  {multiSelect && (
                    <span onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center">
                      <Checkbox
                        aria-label={`勾选 ${item.name}`}
                        checked={checked}
                        onChange={() => {
                          selectionAnchorIndexRef.current = index
                          toggleSelection(item)
                        }}
                      />
                    </span>
                  )}
                  {renderEntryIcon(item)}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center justify-between gap-2">
                      <span className="truncate text-body font-medium text-primary">
                        {highlightMatchText(item.name, highlightTerms)}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-caption tabular-nums text-tertiary">
                        {showFileSize && typeof item.sizeBytes === 'number' && (
                          <span>{formatByteCount(item.sizeBytes)}</span>
                        )}
                        {typeof item.mtimeMs === 'number' && <span>{formatRelativeTime(item.mtimeMs)}</span>}
                      </span>
                    </span>
                    <span className="truncate text-caption text-secondary" title={item.path}>
                      {highlightMatchText(displayDir, highlightTerms)}
                    </span>
                    {item.matchSnippet && (
                      <span className="flex items-center gap-1.5 truncate font-mono text-caption text-secondary">
                        {item.matchLine && (
                          <span className="shrink-0 rounded-xs bg-subtle px-1 py-0 text-tertiary tabular-nums">
                            L{item.matchLine}
                          </span>
                        )}
                        <span className="truncate">
                          {highlightMatchText(item.matchSnippet, highlightTerms)}
                        </span>
                      </span>
                    )}
                  </span>
                  {!multiSelect && (
                    <span className="hidden group-hover:flex group-focus-within:flex shrink-0 items-center gap-0.5 mv-fade-in">
                      {isNormalFolder && (
                        <IconButton
                          size="xs"
                          label="进入目录并列出文件"
                          onClick={(e) => {
                            e.stopPropagation()
                            navigateBrowseDirectory(item.path)
                          }}
                        >
                          <ChevronRight size={14} strokeWidth={1.75} />
                        </IconButton>
                      )}
                      {getSearchPreviewKind(item) && (
                        <IconButton
                          size="xs"
                          label="快速预览 (空格)"
                          onClick={(e) => {
                            e.stopPropagation()
                            setActiveIndex(index)
                            void openPreview(item)
                          }}
                        >
                          <Eye size={13} strokeWidth={1.75} />
                        </IconButton>
                      )}
                      <IconButton
                        size="xs"
                        label={isMac ? '在 Finder 中定位' : '在资源管理器中定位'}
                        onClick={(e) => {
                          e.stopPropagation()
                          void runOpenAction(item, 'reveal')
                        }}
                      >
                        <FolderSearch size={13} strokeWidth={1.75} />
                      </IconButton>
                      <IconButton
                        size="xs"
                        label="复制路径"
                        onClick={(e) => {
                          e.stopPropagation()
                          void copyText(item.path, '路径')
                        }}
                      >
                        <Copy size={13} strokeWidth={1.75} />
                      </IconButton>
                    </span>
                  )}
                </div>
              )
            })}
            {items.length > visibleItems.length && (
              <div className="flex items-center justify-center gap-2 py-2.5 text-caption text-tertiary tabular-nums">
                <span>
                  已展示 {visibleItems.length} / {items.length} 项
                </span>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => setVisibleLimit((prev) => Math.min(items.length, prev + LIST_RENDER_STEP))}
                >
                  加载更多
                </Button>
                  <Button
                    size="xs"
                    variant="plain"
                    onClick={() => setVisibleLimit(items.length)}
                  >
                    全部显示
                  </Button>
                </div>
              )}
              </div>
            </div>

            {/* Centered floating loading pill when updating existing results */}
            {showLoading && items.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
              >
                <div className="inline-flex items-center gap-2 rounded-full border border-separator bg-elevated/95 px-3.5 py-1.5 text-caption font-medium text-secondary shadow-card mv-launch-fade-in">
                  <Loader2 size={13} strokeWidth={2} className="animate-spin text-accent" aria-hidden="true" />
                  <span>{loadingLabel}</span>
                </div>
              </div>
            )}

            {/* Empty / Loading / Error / History State */}
            {!items.length && (
              <div
                className={`${
                  error || !hasActiveFetch || Boolean(result) ? '' : 'pointer-events-none'
                } absolute inset-0 overflow-y-auto mv-thin-scroll flex flex-col ${
                  !hasActiveFetch && !error && !queryPending && !result
                    ? 'justify-start p-4'
                    : 'items-center justify-center px-6 text-center'
                } gap-3 text-footnote text-secondary`}
              >
                {error ? (
                  <p role="alert" className="text-danger max-w-md break-words select-text">
                    {error}
                  </p>
                ) : queryPending && showLoading ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-2 text-footnote text-secondary mv-launch-fade-in"
                  >
                    <Loader2 size={15} strokeWidth={2} className="animate-spin text-accent" aria-hidden="true" />
                    <span>{loadingLabel}</span>
                  </div>
                ) : queryPending && !result ? null : result?.pathNotFound ? (
                  <div key={resultSurfaceKey} className="flex flex-col items-center gap-3 mv-launch-fade-in">
                    <p className="max-w-md break-all">
                      路径不存在或无法访问：<span className="font-mono text-primary">{result.pathNotFound}</span>
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {isDirectPathQuery && (
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            setForceKeywordQuery(trimmedQuery)
                            setResultQueryKey('')
                          }}
                        >
                          按路径片段搜索
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => openPathEditor(isDirectPathQuery ? trimmedQuery : result.pathNotFound)}
                      >
                        修改路径
                      </Button>
                      {isDirectoryBrowse && (
                        <Button size="xs" variant="secondary" onClick={() => applyDirectoryScope(null, false)}>
                          切换到全系统
                        </Button>
                      )}
                    </div>
                  </div>
                ) : result ? (
                  <div key={resultSurfaceKey} className="flex flex-col items-center gap-3 mv-launch-fade-in">
                    <p>
                      {isListingMode
                        ? category !== 'all'
                          ? '当前目录下没有该类型的文件'
                          : !showHidden && (result.hiddenCount ?? 0) > 0
                            ? `当前目录仅有 ${result.hiddenCount} 个隐藏项`
                            : result.partialPathFilter
                              ? `未找到匹配「${result.partialPathFilter}」的项目`
                              : '该目录为空'
                        : result.limited
                          ? '当前范围索引未覆盖全部目录，可切换目录或缩小范围再试'
                          : '没有匹配结果'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {category !== 'all' && (
                        <Button size="xs" variant="secondary" onClick={() => setCategory('all')}>
                          重置为「全部」类型
                        </Button>
                      )}
                      {isListingMode && !showHidden && (result.hiddenCount ?? 0) > 0 && (
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            setShowHidden(true)
                            writeBoolPref(SHOW_HIDDEN_STORAGE_KEY, true)
                            setResultQueryKey('')
                          }}
                        >
                          显示 {result.hiddenCount} 个隐藏项
                        </Button>
                      )}
                      {isListingMode && activeParentDir && (
                        <Button size="xs" variant="secondary" onClick={() => navigateBrowseDirectory(activeParentDir)}>
                          返回上级目录
                        </Button>
                      )}
                      {!isListingMode && !directory && (
                        <Button size="xs" variant="secondary" onClick={() => void chooseDirectory()}>
                          选择具体目录
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="w-full max-w-2xl mx-auto px-1 py-2 space-y-6 mv-launch-fade-in">
                    {/* Recent Search History */}
                    {searchHistory.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-caption font-medium text-tertiary">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock size={13} strokeWidth={1.75} />
                            <span>最近搜索</span>
                          </span>
                          <Button
                            size="xs"
                            variant="plain"
                            icon={<Trash2 size={12} strokeWidth={1.75} />}
                            onClick={() => {
                              setSearchHistory([])
                              writeStringListPref(HISTORY_STORAGE_KEY, [])
                            }}
                          >
                            清空
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {searchHistory.map((item) => (
                            <span
                              key={item}
                              className="group inline-flex max-w-[240px] items-center rounded-md border border-separator/80 bg-subtle/60 hover:bg-subtle px-0.5 transition-colors"
                            >
                              <Button
                                size="xs"
                                variant="plain"
                                className="min-w-0 max-w-[204px] px-1.5 text-caption text-primary"
                                onClick={() => {
                                  changeQuery(item)
                                  inputRef.current?.focus({ preventScroll: true })
                                }}
                              >
                                <span className="truncate">{item}</span>
                              </Button>
                              <IconButton
                                size="xs"
                                label={`移除历史「${item}」`}
                                className="shrink-0 opacity-60 hover:opacity-100 transition-opacity"
                                onClick={() => removeHistoryQuery(item)}
                              >
                                <X size={11} strokeWidth={2} />
                              </IconButton>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Pinned & Recent Directories */}
                    {savedDirs.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-caption font-medium text-tertiary">
                          <FolderOpen size={13} strokeWidth={1.75} />
                          <span>常用目录</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {savedDirs.map(({ path: dirPath, pinned }) => (
                            <div
                              key={dirPath}
                              className="group flex items-center justify-between gap-2 rounded-lg border border-separator/70 bg-list/40 hover:bg-subtle/70 px-3 py-2 transition-colors"
                            >
                              <button
                                type="button"
                                className="min-w-0 flex-1 text-left"
                                title={dirPath}
                                onClick={() => applyDirectoryScope(dirPath, true)}
                              >
                                <div className="truncate text-footnote font-medium text-primary">
                                  {shortDirLabel(dirPath)}
                                </div>
                                <div className="truncate text-caption text-tertiary">
                                  {formatCompactDirPath(dirPath, homeDirPrefix)}
                                </div>
                              </button>
                              <IconButton
                                size="xs"
                                label={pinned ? '取消固定目录' : '固定常用目录'}
                                active={pinned}
                                className={
                                  pinned
                                    ? 'shrink-0'
                                    : 'shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity'
                                }
                                onClick={() => togglePinDir(dirPath)}
                              >
                                <Pin size={12} strokeWidth={1.75} className={pinned ? 'fill-current' : ''} />
                              </IconButton>
                            </div>
                          ))}
                          {savedDirs.length % 2 === 1 && (
                            <button
                              type="button"
                              data-composite-row
                              disabled={choosing}
                              onClick={() => void chooseDirectory()}
                              className="mv-keyboard-focus hidden sm:flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-separator-strong/70 hover:border-accent/50 hover:bg-subtle/50 px-3 py-2 text-caption font-medium text-tertiary hover:text-primary transition-colors disabled:opacity-40"
                            >
                              <Plus size={13} strokeWidth={1.75} />
                              <span>添加常用目录…</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Subtle Inline Syntax Strip */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-separator/60 text-caption text-tertiary">
                      <span className="shrink-0 mr-0.5">快捷语法</span>
                      {SYNTAX_HINTS.map((hint) => (
                        <Button
                          key={hint.label}
                          type="button"
                          size="xs"
                          variant="plain"
                          title={hint.tip}
                          className="font-mono"
                          onClick={() => {
                            const next = query.trim() ? `${query.trim()} ${hint.label}` : hint.label
                            changeQuery(next)
                            inputRef.current?.focus({ preventScroll: true })
                          }}
                        >
                          {hint.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {previewOpen && previewEntry && (
            <div
              ref={previewDrawerRef}
              className="w-[46%] min-w-[240px] max-w-[440px] shrink-0 border-l border-separator bg-list/40 dark:bg-sidebar/30 flex flex-col overflow-hidden mv-fade-in"
            >
              <div className="h-9 shrink-0 px-3 border-b border-separator/70 flex items-center justify-between gap-1.5 text-caption">
                <span className="font-semibold text-primary truncate" title={previewEntry.path}>
                  预览 · {previewEntry.name}
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <IconButton
                    size="xs"
                    label={
                      previewActionMeta?.canOpenFile
                        ? '打开文件'
                        : previewActionMeta?.isNormalFolder
                          ? '打开目录'
                          : '不支持直接打开此项目'
                    }
                    disabled={!previewActionMeta?.canOpenFile && !previewActionMeta?.isNormalFolder}
                    onClick={() => void runOpenAction(previewEntry, 'open')}
                  >
                    <ExternalLink size={13} strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label={previewActionMeta?.revealLabel ?? '定位'}
                    onClick={() => void runOpenAction(previewEntry, 'reveal')}
                  >
                    <FolderSearch size={13} strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label={`复制路径 (${isMac ? '⌘⇧C' : 'Ctrl+Shift+C'})`}
                    onClick={() => void copyText(previewEntry.path, '路径')}
                  >
                    <Copy size={13} strokeWidth={1.75} />
                  </IconButton>
                  <IconButton size="xs" label="关闭预览 (Esc)" onClick={() => closePreview(true)}>
                    <X size={14} strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>
              <div className="relative flex-1 min-h-0 overflow-hidden">
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden bg-separator/50 transition-opacity duration-150 ${
                    showPreviewLoading ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  {showPreviewLoading && <div className="h-full rounded-full bg-accent mv-progress-indeterminate" />}
                </div>
                <div className="h-full overflow-auto mv-thin-scroll p-3">
                  {!previewKind ? (
                    <div className="h-full flex flex-col items-center justify-center gap-2.5 px-4 text-center text-caption text-tertiary mv-fade-in">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-subtle/70">
                        {renderEntryIcon(previewEntry)}
                      </span>
                      <div className="max-w-full space-y-1">
                        <div className="truncate text-footnote font-medium text-primary" title={previewEntry.path}>
                          {previewEntry.name}
                        </div>
                        <div>
                          {previewEntry.kind === 'folder'
                            ? '文件夹不支持直接预览'
                            : '此文件类型暂不支持快速预览'}
                        </div>
                        {(typeof previewEntry.sizeBytes === 'number' || typeof previewEntry.mtimeMs === 'number') && (
                          <div className="tabular-nums text-tertiary">
                            {typeof previewEntry.sizeBytes === 'number' ? formatByteCount(previewEntry.sizeBytes) : ''}
                            {typeof previewEntry.sizeBytes === 'number' && typeof previewEntry.mtimeMs === 'number'
                              ? ' · '
                              : ''}
                            {typeof previewEntry.mtimeMs === 'number' ? formatRelativeTime(previewEntry.mtimeMs) : ''}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                        {previewActionMeta?.isNormalFolder && (
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => navigateBrowseDirectory(previewEntry.path)}
                          >
                            进入目录
                          </Button>
                        )}
                        {(previewActionMeta?.canOpenFile || previewActionMeta?.isNormalFolder) && (
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => void runOpenAction(previewEntry, 'open')}
                          >
                            {previewActionMeta.isNormalFolder ? '打开目录' : '打开文件'}
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => void runOpenAction(previewEntry, 'reveal')}
                        >
                          定位
                        </Button>
                      </div>
                    </div>
                  ) : previewError && !previewLoading ? (
                    <div className="space-y-2 text-caption text-secondary mv-fade-in">
                      <p role="alert" className="text-danger">{previewError}</p>
                      <div className="flex items-center gap-1.5">
                        <Button size="xs" variant="secondary" onClick={() => void runOpenAction(previewEntry, 'reveal')}>
                          定位
                        </Button>
                        <Button size="xs" variant="primary" onClick={() => void runOpenAction(previewEntry, 'open')}>
                          打开文件
                        </Button>
                      </div>
                    </div>
                  ) : !previewData && previewLoading ? (
                    showPreviewLoading ? (
                      <div className="h-full flex items-center justify-center gap-2 text-caption text-secondary mv-fade-in">
                        <Loader2 size={13} strokeWidth={2} className="animate-spin text-accent" aria-hidden="true" />
                        <span>正在读取预览…</span>
                      </div>
                    ) : null
                  ) : previewData ? (
                    <div
                      className={`transition-opacity duration-150 ${
                        previewLoading ? 'opacity-55 pointer-events-none' : 'opacity-100'
                      }`}
                    >
                      {previewData.kind === 'image' ? (
                        <div className="space-y-2">
                          <div className="rounded-lg border border-separator/70 bg-window p-1.5 flex items-center justify-center">
                            <img
                              src={previewData.dataUrl}
                              alt={previewData.name}
                              className="max-w-full max-h-[300px] object-contain rounded-sm"
                            />
                          </div>
                          <div className="text-caption text-tertiary tabular-nums">
                            {previewData.width > 0 ? `${previewData.width} × ${previewData.height} · ` : ''}
                            {formatByteCount(previewData.bytes)}
                            {previewData.truncated ? '（已缩放缩略图）' : ''}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {previewOcrImage && (
                              <Button
                                size="xs"
                                variant="primary"
                                icon={<ScanText size={13} strokeWidth={1.75} />}
                                onClick={() => void handleSendImageToOcr(previewEntry)}
                              >
                                {pluginButtonLabel(OCR_PLUGIN_ID, 'OCR', '识别文字')}
                              </Button>
                            )}
                            <Button size="xs" variant="secondary" onClick={() => void runOpenAction(previewEntry, 'open')}>
                              打开文件
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 text-caption text-tertiary tabular-nums">
                            <span>
                              {formatByteCount(previewData.bytes)}
                              {previewData.truncated ? ' · 片段预览' : ''}
                              {previewData.focusLine ? ` · 命中第 ${previewData.focusLine} 行` : ''}
                            </span>
                            <div className="flex items-center gap-1">
                              <Button
                                size="xs"
                                variant="plain"
                                icon={
                                  previewCopied ? (
                                    <Check size={12} strokeWidth={2} className="text-success" />
                                  ) : (
                                    <Copy size={12} strokeWidth={1.75} />
                                  )
                                }
                                onClick={() => {
                                  void copyTextToClipboard(previewData.text).then((ok) => {
                                    if (!ok) {
                                      tool.onToast('复制预览内容失败', 'error')
                                      return
                                    }
                                    setPreviewCopied(true)
                                    if (previewCopyTimerRef.current !== null) window.clearTimeout(previewCopyTimerRef.current)
                                    previewCopyTimerRef.current = window.setTimeout(() => setPreviewCopied(false), 1400)
                                  })
                                }}
                              >
                                {previewCopied ? '已复制' : '复制内容'}
                              </Button>
                              {previewSmartTool && (
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  icon={<Wrench size={12} strokeWidth={1.75} />}
                                  onClick={() => void handleOpenInSmartTool(previewEntry, previewSmartTool)}
                                >
                                  {previewSmartTool.pluginName}
                                </Button>
                              )}
                              <Button
                                size="xs"
                                variant="secondary"
                                icon={<Sparkles size={12} strokeWidth={1.75} />}
                                disabled={!previewData.text.trim()}
                                onClick={() =>
                                  void sendWorkbenchTextToAi({
                                    sourcePluginId: tool.pluginId,
                                    sourceLabel: `文件片段 · ${previewEntry.name}`,
                                    localSourceDetail: previewEntry.name,
                                    taskPreset: 'file-analyze',
                                    instruction:
                                      '请总结下方文件内容的核心要点、关键逻辑或潜在问题，给出简明结论。',
                                    itemLabel: previewEntry.name,
                                    text: previewData.text,
                                    onToast: tool.onToast
                                  })
                                }
                              >
                                问 AI
                              </Button>
                              <Button
                                size="xs"
                                variant="plain"
                                icon={<Terminal size={12} strokeWidth={1.75} />}
                                onClick={() => void openInTerminal(previewEntry)}
                              >
                                终端
                              </Button>
                            </div>
                          </div>
                          {previewData.focusLine ? (
                            <div className="rounded-lg border border-separator/70 bg-window font-mono text-caption text-primary select-text overflow-x-auto">
                              {(previewData.text || '').split('\n').map((line, i) => {
                                const lineNo = (previewData.startLine ?? 1) + i
                                const isHit = lineNo === previewData.focusLine
                                return (
                                  <div
                                    key={lineNo}
                                    className={`flex gap-2 px-2 py-0.5 leading-relaxed ${
                                      isHit ? 'bg-accent-soft/80 text-primary font-medium' : ''
                                    }`}
                                  >
                                    <span className="w-8 shrink-0 select-none text-right text-tertiary tabular-nums">
                                      {lineNo}
                                    </span>
                                    <span className="whitespace-pre-wrap break-words min-w-0 flex-1">
                                      {isHit ? highlightMatchText(line, parsedAdv.highlightTerms) : line || ' '}
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          ) : (
                            <pre className="p-2.5 rounded-lg border border-separator/70 bg-window font-mono text-caption text-primary whitespace-pre-wrap break-words select-text leading-relaxed">
                              {previewData.text || '（文件内容为空）'}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Attachment Insert Confirmation Strip (Single OR Batch) */}
        {attachConfirmEntries.length > 0 && (
          <div className="shrink-0 border-t border-separator bg-list/60 dark:bg-sidebar/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-caption mv-fade-in">
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-primary truncate">
                {attachConfirmEntries.length === 1
                  ? `将「${attachConfirmEntries[0].name}」复制到当前笔记库并插入`
                  : `将 ${attachConfirmEntries.length} 个文件复制到当前笔记库并插入`}
                {tool.activeNoteTitle?.trim() ? `《${tool.activeNoteTitle.trim()}》` : '当前笔记'}
              </div>
              <div className="text-tertiary">
                这会复制文件为独立笔记附件（与「复制本机路径」不同）；若写入失败将自动清理新建文件。
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="xs"
                variant="secondary"
                disabled={attaching}
                onClick={() => {
                  setAttachConfirmEntries([])
                  attachRequestIdRef.current = null
                }}
              >
                取消
              </Button>
              <Button
                size="xs"
                variant="primary"
                disabled={attaching || !tool.hasActiveNote}
                icon={<Paperclip size={13} strokeWidth={1.75} />}
                onClick={() => void handleConfirmAttachToNote()}
              >
                {attaching
                  ? '正在复制并插入…'
                  : tool.hasActiveNote
                    ? attachConfirmEntries.length === 1
                      ? '确认作为附件插入'
                      : `确认插入 ${attachConfirmEntries.length} 个附件`
                    : '请先在主窗口打开可编辑笔记'}
              </Button>
            </div>
          </div>
        )}

        {/* Left/Right Version Confirmation Bar (Document Diff OR Data Compare) */}
        {compareConfirm && (
          <div className="shrink-0 border-t border-separator bg-list/60 dark:bg-sidebar/50 px-3.5 py-2.5 space-y-2 mv-fade-in">
            <div className="flex items-center justify-between gap-2 text-caption">
              <span className="font-semibold text-primary">
                {compareConfirm.targetKind === 'document-diff'
                  ? '确认文档对比版本（左旧右新）'
                  : '确认数据比对来源（左旧右新）'}
              </span>
              <Button
                size="xs"
                variant="secondary"
                icon={<ArrowLeftRight size={13} strokeWidth={1.75} />}
                onClick={() =>
                  setCompareConfirm((prev) =>
                    prev ? { ...prev, files: [prev.files[1], prev.files[0]] } : null
                  )
                }
              >
                交换左右
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 text-caption">
                  <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger font-medium shrink-0">旧版</span>
                  <span className="font-medium text-primary truncate">{compareConfirm.files[0].name}</span>
                </div>
                <div className="truncate text-caption text-tertiary mt-0.5" title={compareConfirm.files[0].parentDir}>
                  {compareConfirm.files[0].parentDir}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 text-caption">
                  <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success font-medium shrink-0">新版</span>
                  <span className="font-medium text-primary truncate">{compareConfirm.files[1].name}</span>
                </div>
                <div className="truncate text-caption text-tertiary mt-0.5" title={compareConfirm.files[1].parentDir}>
                  {compareConfirm.files[1].parentDir}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <Button size="xs" variant="secondary" disabled={handoffBusy} onClick={() => setCompareConfirm(null)}>
                取消
              </Button>
              <Button
                size="xs"
                variant="primary"
                disabled={handoffBusy}
                icon={
                  compareConfirm.targetKind === 'document-diff' ? (
                    <FileDiff size={13} strokeWidth={1.75} />
                  ) : (
                    <GitCompareArrows size={13} strokeWidth={1.75} />
                  )
                }
                onClick={() => void handleConfirmCompareHandoff()}
              >
                {handoffBusy ? '正在校验文件…' : '开始对比'}
              </Button>
            </div>
          </div>
        )}

        {/* Equal-height Bottom Action Bar */}
        <div className="mv-plugin-statusbar flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 text-caption text-secondary tabular-nums" aria-live="polite">
            {(showLoading || result) && (
              <span>
                {showLoading ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 size={12} strokeWidth={2} className="animate-spin text-accent shrink-0" aria-hidden="true" />
                    <span>{isListingMode ? '读取中…' : '搜索中…'}</span>
                  </span>
                ) : result ? (
                  `${
                    isListingMode && typeof result.totalCount === 'number' && result.totalCount > items.length
                      ? `显示 ${items.length} / ${result.totalCount} 项`
                      : `${items.length} 项`
                  }${result.recursive ? ' · 含子目录' : ''}${
                    result.mode === 'content' && result.scannedFiles ? `（扫 ${result.scannedFiles} 文件）` : ''
                  }${result.limited ? (isListingMode ? ' · 已达上限' : ' · 部分结果') : ''}`
                ) : null}
              </span>
            )}
            {multiSelect ? (
              <span>
                已选 {selectedEntries.length} 项 · 空格勾选 · Shift 连选 · Esc 退出
              </span>
            ) : selected ? (
              <span>
                ↑↓ 选择 · Enter {isListingMode && actionMeta.isNormalFolder ? '进入目录' : actionMeta.enterHint}
                {isDirectPathQuery && result?.partialPathFilter && actionMeta.isNormalFolder ? ' · Tab 补全' : ''}
                {getSearchPreviewKind(selected) ? ' · 空格预览' : ''} · 右键更多
              </span>
            ) : searchMode === 'content' && !directory ? (
              <span className="text-tertiary">请先选定目录以检索正文</span>
            ) : (
              <span className="text-tertiary">当前范围：{activeScopeLabel}</span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {multiSelect ? (
              <>
                <Button
                  size="sm"
                  variant="plain"
                  disabled={visibleItems.length === 0 || allVisibleSelected}
                  onClick={selectAllVisible}
                >
                  全选当前
                </Button>
                {selectedEntries.length > 0 && (
                  <Button size="sm" variant="plain" onClick={clearSelectedEntries}>
                    清空已选
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={exitMultiSelect}>
                  退出多选
                </Button>
                {selectedEntries.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy size={13} strokeWidth={1.75} />}
                    onClick={() => {
                      const text = selectedEntries.map((e) => e.path).join('\n')
                      void copyText(text, `${selectedEntries.length} 条路径`)
                    }}
                  >
                    复制路径 ({selectedEntries.length})
                  </Button>
                )}
                {attachableSelectedEntries.length > 0 && !comparableDocPair && !comparableDataPair && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={attaching}
                    icon={<Paperclip size={13} strokeWidth={1.75} />}
                    onClick={() => {
                      attachRequestIdRef.current = null
                      setAttachConfirmEntries(attachableSelectedEntries)
                    }}
                  >
                    批量插附件 ({attachableSelectedEntries.length})
                  </Button>
                )}
                {comparableDocPair && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={Boolean(installingTargetId) || handoffBusy}
                    icon={<FileDiff size={14} strokeWidth={1.75} />}
                    onClick={() => void handleTriggerCompareFlow('document-diff', comparableDocPair)}
                  >
                    {pluginButtonLabel(DOC_DIFF_PLUGIN_ID, '文档对比', '对比这两份文档')}
                  </Button>
                )}
                {comparableDataPair && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={Boolean(installingTargetId) || handoffBusy}
                    icon={<GitCompareArrows size={14} strokeWidth={1.75} />}
                    onClick={() => void handleTriggerCompareFlow('data-compare', comparableDataPair)}
                  >
                    {pluginButtonLabel(DATA_COMPARE_PLUGIN_ID, '数据比对', '对比这两份数据')}
                  </Button>
                )}
              </>
            ) : selected ? (
              <>
                {!isNarrow && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={showLoading}
                    icon={<Copy size={14} strokeWidth={1.75} />}
                    onClick={() => {
                      if (resultStale) return
                      void copyText(selected.path, '路径')
                    }}
                  >
                    复制路径
                  </Button>
                )}
                {actionMeta.canOpenFile && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={showLoading}
                    onClick={() => {
                      if (resultStale) return
                      void runOpenAction(selected, 'reveal')
                    }}
                  >
                    定位
                  </Button>
                )}
                {isListingMode && actionMeta.isNormalFolder ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={showLoading}
                      onClick={() => {
                        if (resultStale) return
                        void runOpenAction(selected, 'open')
                      }}
                    >
                      打开目录
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={showLoading}
                      onClick={() => {
                        if (resultStale) return
                        navigateBrowseDirectory(selected.path)
                      }}
                    >
                      进入目录
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={showLoading}
                    onClick={() => {
                      if (resultStale) return
                      const mode: FolderSearchOpenMode = actionMeta.canOpenFile || actionMeta.isNormalFolder ? 'open' : 'reveal'
                      void runOpenAction(selected, mode)
                    }}
                  >
                    {actionMeta.primaryLabel}
                  </Button>
                )}
                <Button
                  ref={moreBtnRef}
                  size="sm"
                  variant="secondary"
                  disabled={showLoading}
                  aria-label="更多文件操作"
                  icon={<MoreHorizontal size={14} strokeWidth={1.75} />}
                  onClick={() => {
                    if (resultStale) return
                    setMenuState((prev) =>
                      prev?.entry.path === selected.path ? null : { entry: selected, anchorEl: moreBtnRef.current, anchorPoint: null }
                    )
                  }}
                >
                  更多
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* Unified Result Action Menu (More button, right-click, Shift+F10) */}
      <PortalMenu
        open={Boolean(menuState && menuEntry && menuMeta)}
        anchorEl={menuState?.anchorEl ?? null}
        point={menuState?.anchorPoint ?? null}
        align="right"
        widthClass="w-56"
        onClose={() => setMenuState(null)}
      >
        {menuEntry && menuMeta && (
          <>
            {isNarrow && (
              <>
                <MenuItem
                  icon={<Copy size={14} strokeWidth={1.75} />}
                  label="复制绝对路径"
                  onSelect={() => void copyText(menuEntry.path, '绝对路径')}
                />
                <MenuSeparator />
              </>
            )}
            {menuPreviewable && (
              <MenuItem
                icon={<Eye size={14} strokeWidth={1.75} />}
                label="预览"
                onSelect={() => void openPreview(menuEntry)}
              />
            )}
            {menuOcrImage && (
              <MenuItem
                icon={<ScanText size={14} strokeWidth={1.75} />}
                label={pluginButtonLabel(OCR_PLUGIN_ID, 'OCR 文字识别', '识别文字 (OCR)')}
                onSelect={() => void handleSendImageToOcr(menuEntry)}
              />
            )}
            {menuSmartTool && (
              <MenuItem
                icon={<Wrench size={14} strokeWidth={1.75} />}
                label={pluginButtonLabel(menuSmartTool.pluginId, menuSmartTool.pluginName, menuSmartTool.label)}
                onSelect={() => void handleOpenInSmartTool(menuEntry, menuSmartTool)}
              />
            )}
            {menuMeta.canOpenFile && (
              <MenuItem
                icon={<ExternalLink size={14} strokeWidth={1.75} />}
                label="打开文件"
                onSelect={() => void runOpenAction(menuEntry, 'open')}
              />
            )}
            {menuMeta.isNormalFolder && (
              <>
                <MenuItem
                  icon={<FolderOpen size={14} strokeWidth={1.75} />}
                  label="进入目录（列出文件）"
                  onSelect={() => navigateBrowseDirectory(menuEntry.path)}
                />
                <MenuItem
                  icon={<ExternalLink size={14} strokeWidth={1.75} />}
                  label="打开目录"
                  onSelect={() => void runOpenAction(menuEntry, 'open')}
                />
                <MenuItem
                  icon={<Search size={14} strokeWidth={1.75} />}
                  label="设为搜索范围"
                  onSelect={() => lockDirectPathAsScope(menuEntry.path)}
                />
              </>
            )}
            <MenuItem
              icon={<FolderSearch size={14} strokeWidth={1.75} />}
              label={menuMeta.revealLabel}
              onSelect={() => void runOpenAction(menuEntry, 'reveal')}
            />
            <MenuItem
              icon={<Terminal size={14} strokeWidth={1.75} />}
              label="在终端中打开所在目录"
              onSelect={() => void openInTerminal(menuEntry)}
            />
            {menuAttachable && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<Paperclip size={14} strokeWidth={1.75} />}
                  label={attachMenuLabel}
                  onSelect={() => {
                    attachRequestIdRef.current = null
                    setAttachConfirmEntries([menuEntry])
                  }}
                />
              </>
            )}
            <MenuSeparator />
            {!isNarrow && (
              <MenuItem
                icon={<Copy size={14} strokeWidth={1.75} />}
                label="复制绝对路径"
                onSelect={() => void copyText(menuEntry.path, '绝对路径')}
              />
            )}
            {menuRelativePath && (
              <MenuItem
                icon={<Copy size={14} strokeWidth={1.75} />}
                label="复制相对路径"
                onSelect={() => void copyText(menuRelativePath, '相对路径')}
              />
            )}
            <MenuItem
              icon={<Copy size={14} strokeWidth={1.75} />}
              label={menuMeta.isNormalFolder ? '复制文件夹名' : '复制文件名'}
              onSelect={() => void copyText(menuEntry.name, menuMeta.isNormalFolder ? '文件夹名' : '文件名')}
            />
          </>
        )}
      </PortalMenu>

      <PortalMenu
        open={settingsOpen}
        anchorEl={settingsBtnRef.current}
        align="right"
        widthClass="w-64"
        dialogLabel="文件搜索设置"
        onClose={() => setSettingsOpen(false)}
      >
        <div className="p-2 space-y-2.5">
          <div className="text-caption font-semibold text-tertiary px-0.5">显示与行为</div>
          <div className="flex items-center justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <div className="text-footnote font-medium text-primary">显示文件大小</div>
              <div className="text-caption text-tertiary">在搜索结果行右侧显示体积</div>
            </div>
            <Switch
              checked={showFileSize}
              ariaLabel="显示文件大小"
              onChange={(next) => {
                setShowFileSize(next)
                writeBoolPref(SHOW_FILE_SIZE_STORAGE_KEY, next)
              }}
            />
          </div>
          <div className="flex items-center justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <div className="text-footnote font-medium text-primary">显示隐藏文件</div>
              <div className="text-caption text-tertiary">列出目录时包含以 . 开头的隐藏项</div>
            </div>
            <Switch
              checked={showHidden}
              ariaLabel="显示隐藏文件"
              onChange={(next) => {
                setShowHidden(next)
                writeBoolPref(SHOW_HIDDEN_STORAGE_KEY, next)
                setResultQueryKey('')
              }}
            />
          </div>
          <div className="flex items-center justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <div className="text-footnote font-medium text-primary">记忆上次文件夹</div>
              <div className="text-caption text-tertiary">下次打开自动恢复上次搜索目录</div>
            </div>
            <Switch
              checked={rememberLastDir}
              ariaLabel="记忆上次文件夹"
              onChange={(next) => {
                setRememberLastDir(next)
                writeBoolPref(REMEMBER_LAST_DIR_STORAGE_KEY, next)
                if (next) writeStoredLastDir(directory)
                else writeStoredLastDir(null)
              }}
            />
          </div>
        </div>
      </PortalMenu>

      {shortcutOpen && plugin && (
        <FeatureBoundary>
          <PluginShortcutDialog plugin={plugin} onClose={() => setShortcutOpen(false)} />
        </FeatureBoundary>
      )}
    </PluginSheet>
  )
}
