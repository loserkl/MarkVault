import { copyTextToClipboard } from '../../utils/clipboardWrite'
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent
} from 'react'
import {
  ArrowLeftRight,
  CheckSquare,
  Copy,
  ExternalLink,
  Eye,
  File,
  FileDiff,
  Folder,
  FolderOpen,
  FolderSearch,
  GitCompareArrows,
  Keyboard,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  RotateCcw,
  ScanText,
  Search,
  X
} from 'lucide-react'
import {
  computeRelativeSearchPath,
  describeSearchEntryActions,
  getParentDirLabel,
  getSearchPreviewKind,
  isAttachableSearchEntry,
  isComparableDataPath,
  isComparableDocumentPath,
  isOcrImagePath
} from '@shared/folderSearchActions'
import { WORKBENCH_PLUGIN_MANIFESTS } from '@shared/workbenchPlugins'
import {
  PATH_SEARCH_QUERY_LIMIT,
  type DocumentDiffHandoffFile,
  type FolderSearchOpenMode,
  type FolderSearchPreviewResult,
  type PathSearchMatch,
  type PathSearchResult
} from '@shared/workbenchTypes'
import {
  Button,
  Checkbox,
  IconButton,
  MenuItem,
  MenuSeparator,
  PluginSheet,
  PortalMenu,
  SearchField,
  StandalonePluginContext
} from '../../ui'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { scrollItemIntoView } from '../../utils/scrollItemIntoView'
import { formatByteCount, type WorkbenchToolProps } from './WorkbenchLayout'

const PluginShortcutDialog = lazy(() => import('../PluginShortcutDialog'))
const DOC_DIFF_PLUGIN_ID = 'builtin.document-diff'
const DATA_COMPARE_PLUGIN_ID = 'builtin.data-compare'
const OCR_PLUGIN_ID = 'builtin.ocr-tool'

interface MenuAnchorState {
  entry: PathSearchMatch
  anchorEl: HTMLElement | null
  anchorPoint: { x: number; y: number } | null
}

interface CompareConfirmState {
  targetKind: 'document-diff' | 'data-compare'
  files: [DocumentDiffHandoffFile, DocumentDiffHandoffFile]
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

export default function FolderSearchTool(tool: WorkbenchToolProps) {
  const standalone = useContext(StandalonePluginContext)
  const visible = standalone?.visible ?? true
  const isMac = tool.isMac ?? (typeof navigator !== 'undefined' && /mac/i.test(navigator.platform))

  const [query, setQuery] = useState('')
  const [directory, setDirectory] = useState<string | null>(null)
  const [previousDirectory, setPreviousDirectory] = useState<string | null | undefined>(undefined)
  const [result, setResult] = useState<PathSearchResult | null>(null)
  const [resultQueryKey, setResultQueryKey] = useState('')
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [composing, setComposing] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [refreshSeq, setRefreshSeq] = useState(0)
  const [rehydrateSeq, setRehydrateSeq] = useState(0)
  const [resultsEvicted, setResultsEvicted] = useState(false)
  const [shortcutOpen, setShortcutOpen] = useState(false)

  // Multi-select & cross-plugin handoff state (Document Diff + Data Compare + OCR)
  const [multiSelect, setMultiSelect] = useState(false)
  const [selectedEntries, setSelectedEntries] = useState<PathSearchMatch[]>([])
  const [compareConfirm, setCompareConfirm] = useState<CompareConfirmState | null>(null)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [installingTargetId, setInstallingTargetId] = useState<string | null>(null)

  // Inline Preview state (strictly single-file, on-demand, zero stale render on cancel)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewEntry, setPreviewEntry] = useState<PathSearchMatch | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewData, setPreviewData] = useState<FolderSearchPreviewResult | null>(null)
  const [previewError, setPreviewError] = useState('')
  const previewSeqRef = useRef(0)

  // Attachment confirmation & dedupe state
  const [attachConfirmEntry, setAttachConfirmEntry] = useState<PathSearchMatch | null>(null)
  const [attaching, setAttaching] = useState(false)
  const attachRequestIdRef = useRef<string | null>(null)

  // Context / More menu & responsive width
  const [menuState, setMenuState] = useState<MenuAnchorState | null>(null)
  const [isNarrow, setIsNarrow] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const resultRef = useRef(result)
  resultRef.current = result
  const composingRef = useRef(composing)
  composingRef.current = composing
  const queryRef = useRef(query)
  queryRef.current = query
  const resultsEvictedRef = useRef(resultsEvicted)
  resultsEvictedRef.current = resultsEvicted
  const activePathRef = useRef<string | null>(null)
  const savedScrollTopRef = useRef<number | null>(null)
  const savedSelectedPathsRef = useRef<string[]>([])

  const listId = useId()
  const items = result?.items ?? []
  const selected = items[activeIndex]
  activePathRef.current = selected?.path ?? null

  const currentQueryKey = `${directory ?? ''}::${query.trim()}`
  const hasQuery = Boolean(query.trim())
  const queryPending =
    visible && !composing && !resultsEvicted && hasQuery && !error && (result === null || resultQueryKey !== currentQueryKey)
  const resultStale = hasQuery && resultQueryKey !== currentQueryKey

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
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => setIsNarrow(el.clientWidth < 540)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const closePreview = useCallback((restoreRowFocus = false) => {
    previewSeqRef.current += 1
    setPreviewOpen(false)
    setPreviewLoading(false)
    setPreviewData(null)
    setPreviewError('')
    setPreviewEntry(null)
    void window.api.cancelWorkbenchJob?.().catch(() => undefined)
    if (restoreRowFocus) {
      requestAnimationFrame(() => {
        const rowEl = document.getElementById(`${listId}-${activeIndex}`)
        rowEl?.focus({ preventScroll: true })
      })
    }
  }, [activeIndex, listId])

  const openPreview = useCallback(async (entry: PathSearchMatch) => {
    if (!getSearchPreviewKind(entry)) return
    const seq = ++previewSeqRef.current
    setMenuState(null)
    setPreviewEntry(entry)
    setPreviewOpen(true)
    setPreviewLoading(true)
    setPreviewError('')
    setPreviewData(null)
    try {
      const data = await window.api.previewWorkbenchSearchResult(entry.path)
      if (previewSeqRef.current !== seq) return
      setPreviewData(data)
    } catch (failure) {
      if (previewSeqRef.current !== seq) return
      setPreviewError(messageFor(failure, '无法预览该文件'))
    } finally {
      if (previewSeqRef.current === seq) {
        setPreviewLoading(false)
      }
    }
  }, [])

  // Layered Escape: capture phase so preview closes and returns focus to the same row before Sheet closes
  useEffect(() => {
    if (!previewOpen) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closePreview(true)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [closePreview, previewOpen])

  const clearResult = useCallback(() => {
    setResult(null)
    setResultQueryKey('')
    setError('')
    setActionError('')
    setActiveIndex(0)
    setResultsEvicted(false)
  }, [])

  const resetSearch = useCallback(() => {
    setQuery('')
    setComposing(false)
    setMultiSelect(false)
    setSelectedEntries([])
    setCompareConfirm(null)
    setAttachConfirmEntry(null)
    setMenuState(null)
    closePreview(false)
    clearResult()
  }, [clearResult, closePreview])

  useEffect(() => {
    if (!visible) {
      resetSearch()
      setShortcutOpen(false)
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
      if (resultsEvictedRef.current && !composingRef.current && queryRef.current.trim()) {
        setResultsEvicted(false)
        setRehydrateSeq((n) => n + 1)
      }
    }
    window.addEventListener('focus', rehydrateOnFocus)
    return () => window.removeEventListener('focus', rehydrateOnFocus)
  }, [resultsEvicted, visible])

  useEffect(() => {
    const text = query.trim()
    if (!visible || composing || resultsEvicted || !text) return
    let current = true
    let running = false
    const forceRefresh = refreshSeq > 0
    const delayMs = forceRefresh ? 0 : 80
    const reqKey = `${directory ?? ''}::${text}`
    const timer = window.setTimeout(() => {
      running = true
      void window.api
        .searchWorkbenchPaths(text, directory, forceRefresh)
        .then((next) => {
          if (!current) return
          setError('')
          setResult(next)
          setResultQueryKey(reqKey)
          const nextByPath = new Map(next.items.map((item) => [item.path, item]))
          if (savedSelectedPathsRef.current.length > 0 && rehydrateSeq > 0) {
            const kept = savedSelectedPathsRef.current
              .map((p) => nextByPath.get(p))
              .filter((entry): entry is PathSearchMatch => Boolean(entry))
            if (kept.length > 0) setSelectedEntries(kept)
          }
          const prevActivePath = activePathRef.current
          const restoredIdx = prevActivePath ? next.items.findIndex((item) => item.path === prevActivePath) : -1
          setActiveIndex(restoredIdx >= 0 ? restoredIdx : 0)
          if (savedScrollTopRef.current !== null) {
            const targetScroll = savedScrollTopRef.current
            savedScrollTopRef.current = null
            requestAnimationFrame(() => {
              if (listRef.current) listRef.current.scrollTop = targetScroll
            })
          }
        })
        .catch((failure) => {
          if (current) setError(messageFor(failure, '搜索失败'))
        })
        .finally(() => {
          running = false
          if (current && forceRefresh) setRefreshSeq(0)
        })
    }, delayMs)
    return () => {
      current = false
      window.clearTimeout(timer)
      if (running) void window.api.cancelWorkbenchJob().catch(() => undefined)
    }
  }, [composing, directory, query, refreshSeq, rehydrateSeq, resultsEvicted, visible])

  const changeQuery = (value: string) => {
    if (value === query) return
    setActionError('')
    setError('')
    setMenuState(null)
    if (previewOpen) closePreview(false)
    if (!value.trim()) {
      clearResult()
      setQuery(value)
      return
    }
    setResultsEvicted(false)
    setQuery(value)
  }

  const applyDirectoryScope = useCallback(
    (nextDir: string | null, savePrevious = true) => {
      if (nextDir === directory) return
      if (savePrevious) setPreviousDirectory(directory)
      else setPreviousDirectory(undefined)
      setMenuState(null)
      setActionError('')
      setError('')
      if (previewOpen) closePreview(false)
      setResultsEvicted(false)
      setResultQueryKey('')
      setDirectory(nextDir)
      inputRef.current?.focus({ preventScroll: true })
    },
    [closePreview, directory, previewOpen]
  )

  const chooseDirectory = async () => {
    if (choosing) return
    setChoosing(true)
    try {
      const picked = await window.api.chooseFolderSearchDirectory()
      if (picked && picked !== directory) {
        applyDirectoryScope(picked, true)
      }
    } catch (failure) {
      tool.onToast(messageFor(failure, '无法选择目录'), 'error')
    } finally {
      setChoosing(false)
      inputRef.current?.focus({ preventScroll: true })
    }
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

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) {
          tool.onToast(`复制${label}失败`, 'error')
          return
        }
        tool.onToast(`已复制${label}`, 'success')
      } catch {
        tool.onToast(`复制${label}失败`, 'error')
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
    if (!attachConfirmEntry || attaching) return
    setAttaching(true)
    setActionError('')
    const requestId =
      attachRequestIdRef.current ?? `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    attachRequestIdRef.current = requestId
    try {
      const res = await window.api.insertWorkbenchSearchAttachment(attachConfirmEntry.path, requestId)
      if (res.ok) {
        const noteName = tool.activeNoteTitle?.trim() ? `《${tool.activeNoteTitle.trim()}》` : '当前笔记'
        tool.onToast(`已将「${attachConfirmEntry.name}」复制到笔记库并插入${noteName}`, 'success')
        setAttachConfirmEntry(null)
        attachRequestIdRef.current = null
      } else {
        const msg = res.error || '插入附件失败（已清理未引用附件）'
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
  }, [attachConfirmEntry, attaching, tool])

  const toggleSelection = useCallback((entry: PathSearchMatch) => {
    setActionError('')
    setCompareConfirm(null)
    setSelectedEntries((prev) => {
      const exists = prev.some((item) => item.path === entry.path)
      if (exists) return prev.filter((item) => item.path !== entry.path)
      return [...prev, entry]
    })
  }, [])

  const exitMultiSelect = useCallback(() => {
    setMultiSelect(false)
    setSelectedEntries([])
    setCompareConfirm(null)
  }, [])

  const openEntryMenu = useCallback(
    (entry: PathSearchMatch, anchorEl: HTMLElement | null, anchorPoint: { x: number; y: number } | null) => {
      // Never read file contents when opening the context/More menu
      setMenuState({ entry, anchorEl, anchorPoint })
    },
    []
  )

  const handleRowContextMenu = (event: MouseEvent<HTMLElement>, entry: PathSearchMatch, index: number) => {
    event.preventDefault()
    setActiveIndex(index)
    openEntryMenu(entry, null, { x: event.clientX, y: event.clientY })
  }

  const handleQueryKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && multiSelect) {
      event.preventDefault()
      event.stopPropagation()
      exitMultiSelect()
      return
    }
    if (!selected || resultStale) return
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault()
      const rowEl = document.getElementById(`${listId}-${activeIndex}`)
      openEntryMenu(selected, rowEl ?? moreBtnRef.current, null)
      return
    }
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      if (!event.repeat) void runOpenAction(selected, 'default')
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    const next = (activeIndex + step + items.length) % items.length
    setActiveIndex(next)
    const item = document.getElementById(`${listId}-${next}`)
    if (listRef.current && item) scrollItemIntoView(listRef.current, item)
  }

  const handleRowKeyDown = (event: KeyboardEvent<HTMLElement>, item: PathSearchMatch, index: number) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && multiSelect) {
      event.preventDefault()
      event.stopPropagation()
      exitMultiSelect()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = (index + step + items.length) % items.length
      setActiveIndex(next)
      const nextEl = document.getElementById(`${listId}-${next}`)
      if (nextEl) {
        if (listRef.current) scrollItemIntoView(listRef.current, nextEl)
        nextEl.focus({ preventScroll: true })
      }
      return
    }
    if (event.key === ' ') {
      if (multiSelect) {
        event.preventDefault()
        toggleSelection(item)
        return
      }
      if (!resultStale && getSearchPreviewKind(item)) {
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
    if (event.key === 'Enter' && !event.repeat && !resultStale) {
      event.preventDefault()
      void runOpenAction(item, 'default')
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
  const menuRelativePath = menuEntry ? computeRelativeSearchPath(menuEntry.path, directory) : null
  const menuPreviewable = Boolean(getSearchPreviewKind(menuEntry))
  const menuOcrImage = Boolean(menuEntry && menuEntry.kind === 'file' && isOcrImagePath(menuEntry.path))
  const menuAttachable = isAttachableSearchEntry(menuEntry, isMac)
  const attachMenuLabel = tool.activeNoteTitle?.trim()
    ? `作为附件插入《${tool.activeNoteTitle.trim()}》…`
    : '作为附件插入当前笔记…'

  return (
    <PluginSheet
      open
      pluginId={tool.pluginId}
      title="文件搜索"
      icon={<FolderSearch size={16} strokeWidth={1.75} />}
      onClose={tool.onClose}
      onPrimary={() => {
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
        if (selected) void runOpenAction(selected, 'default')
      }}
      onFind={() => inputRef.current?.focus({ preventScroll: true })}
      headerExtra={
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant={multiSelect ? 'primary' : 'secondary'}
            icon={<CheckSquare size={13} strokeWidth={1.75} />}
            onClick={() => {
              if (multiSelect) exitMultiSelect()
              else setMultiSelect(true)
            }}
          >
            {multiSelect ? `多选 (${selectedEntries.length})` : '多选'}
          </Button>
          {plugin && (
            <IconButton size="xs" label="设置文件搜索快捷键" onClick={() => setShortcutOpen(true)}>
              <Keyboard size={15} strokeWidth={1.75} />
            </IconButton>
          )}
        </div>
      }
    >
      <div ref={containerRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="mv-plugin-toolbar shrink-0 space-y-2 px-4 py-3">
          <SearchField
            ref={inputRef}
            data-initial-focus
            aria-label="搜索文件和文件夹"
            role="combobox"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={items.length > 0}
            aria-activedescendant={selected ? `${listId}-${activeIndex}` : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={PATH_SEARCH_QUERY_LIMIT}
            placeholder="文件名、路径或空格分隔关键词（如 合同 docx）"
            value={query}
            onValueChange={changeQuery}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(event) => {
              setComposing(false)
              changeQuery(event.currentTarget.value)
            }}
            onKeyDown={handleQueryKey}
          />
          <div className="flex items-center gap-2">
            <FolderOpen size={15} strokeWidth={1.75} className="shrink-0 text-tertiary" aria-hidden="true" />
            <span
              className="min-w-0 flex-1 truncate text-footnote text-secondary"
              title={directory ?? '全系统（系统索引 + 全盘并行深度扫描）'}
            >
              {directory ?? '全系统'}
            </span>
            {previousDirectory !== undefined && (
              <Button
                size="xs"
                variant="plain"
                icon={<RotateCcw size={12} strokeWidth={1.75} />}
                onClick={() => applyDirectoryScope(previousDirectory, false)}
                title={previousDirectory ? `恢复到 ${previousDirectory}` : '恢复全系统搜索'}
              >
                恢复范围
              </Button>
            )}
            {directory && (
              <IconButton size="xs" label="恢复全系统搜索" onClick={() => applyDirectoryScope(null, false)}>
                <X size={14} strokeWidth={1.75} />
              </IconButton>
            )}
            <IconButton
              size="xs"
              label="刷新目录索引"
              disabled={queryPending || !query.trim()}
              onClick={() => {
                setActionError('')
                setError('')
                setRefreshSeq((n) => n + 1)
              }}
            >
              <RefreshCw size={14} strokeWidth={1.75} className={queryPending && refreshSeq > 0 ? 'animate-spin' : ''} />
            </IconButton>
            <Button
              data-guide-target="folder-search-scope"
              variant="secondary"
              size="xs"
              disabled={choosing}
              onClick={() => void chooseDirectory()}
            >
              选择目录
            </Button>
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

        {/* Main Body: Results List + Optional On-Demand Inline Preview Drawer */}
        <div className="relative min-h-0 flex-1 flex bg-window overflow-hidden">
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="搜索结果"
            aria-multiselectable={multiSelect}
            aria-busy={queryPending}
            className={`min-w-0 flex-1 h-full overflow-y-auto overflow-x-hidden mv-thin-scroll px-2 py-1.5 transition-opacity ${
              resultStale && items.length > 0 ? 'opacity-60' : ''
            }`}
          >
            {items.map((item, index) => {
              const isFile = item.kind === 'file'
              const ItemIcon = isFile ? File : Folder
              const checked = selectedPathSet.has(item.path)
              const parentPath = getParentDirLabel(item.path) || item.path
              return (
                <div
                  key={item.path}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-label={`${isFile ? '文件' : '文件夹'} ${item.path}`}
                  aria-selected={multiSelect ? checked : index === activeIndex}
                  tabIndex={index === activeIndex ? 0 : -1}
                  className={`mv-keyboard-focus flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left ${
                    index === activeIndex
                      ? 'bg-accent-soft'
                      : checked
                        ? 'bg-accent-soft/50'
                        : 'hover:bg-subtle'
                  }`}
                  onFocus={() => setActiveIndex(index)}
                  onClick={(event) => {
                    setActiveIndex(index)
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
                    if (!resultStale && !multiSelect) void runOpenAction(item, 'default')
                  }}
                  onContextMenu={(event) => handleRowContextMenu(event, item, index)}
                  onKeyDown={(event) => handleRowKeyDown(event, item, index)}
                >
                  {multiSelect && (
                    <span onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center">
                      <Checkbox
                        aria-label={`勾选 ${item.name}`}
                        checked={checked}
                        onChange={() => toggleSelection(item)}
                      />
                    </span>
                  )}
                  <ItemIcon
                    size={17}
                    strokeWidth={1.75}
                    className={`shrink-0 ${isFile ? 'text-secondary' : 'text-accent'}`}
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-body font-medium text-primary">{item.name}</span>
                    <span className="truncate text-caption text-secondary" title={item.path}>
                      {parentPath}
                    </span>
                  </span>
                </div>
              )
            })}
          </div>

          {previewOpen && previewEntry && (
            <div className="w-[46%] min-w-[230px] max-w-[420px] shrink-0 border-l border-separator bg-list/40 dark:bg-sidebar/30 flex flex-col overflow-hidden">
              <div className="h-9 shrink-0 px-3 border-b border-separator/70 flex items-center justify-between gap-2 text-caption">
                <span className="font-semibold text-primary truncate" title={previewEntry.path}>
                  预览 · {previewEntry.name}
                </span>
                <IconButton size="xs" label="关闭预览 (Esc)" onClick={() => closePreview(true)}>
                  <X size={14} strokeWidth={1.75} />
                </IconButton>
              </div>
              <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll p-3">
                {previewLoading ? (
                  <div className="h-full flex items-center justify-center text-caption text-secondary">
                    正在读取预览…
                  </div>
                ) : previewError ? (
                  <div className="space-y-2 text-caption text-secondary">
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
                ) : previewData?.kind === 'image' ? (
                  <div className="space-y-2">
                    <div className="rounded-lg border border-separator/70 bg-window p-1.5 flex items-center justify-center">
                      <img
                        src={previewData.dataUrl}
                        alt={previewData.name}
                        className="max-w-full max-h-[300px] object-contain rounded-sm"
                      />
                    </div>
                    <div className="text-caption text-tertiary tabular-nums">
                      {previewData.width} × {previewData.height} · {formatByteCount(previewData.bytes)}
                      {previewData.truncated ? '（已缩放缩略图）' : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="primary"
                        icon={<ScanText size={13} strokeWidth={1.75} />}
                        onClick={() => void handleSendImageToOcr(previewEntry)}
                      >
                        {pluginButtonLabel(OCR_PLUGIN_ID, 'OCR', '识别文字')}
                      </Button>
                      <Button size="xs" variant="secondary" onClick={() => void runOpenAction(previewEntry, 'open')}>
                        打开文件
                      </Button>
                    </div>
                  </div>
                ) : previewData?.kind === 'text' ? (
                  <div className="space-y-2">
                    <div className="text-caption text-tertiary tabular-nums">
                      {formatByteCount(previewData.bytes)}
                      {previewData.truncated ? ' · 仅显示前 16 KB 片段' : ''}
                    </div>
                    <pre className="p-2.5 rounded-lg border border-separator/70 bg-window font-mono text-caption text-primary whitespace-pre-wrap break-words select-text leading-relaxed">
                      {previewData.text || '（文件内容为空）'}
                    </pre>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {!items.length && (
            <div
              className={`${
                error ? 'select-text' : 'pointer-events-none'
              } absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-footnote text-secondary`}
            >
              {error ? (
                <p role="alert" className="text-danger max-w-md break-words">
                  {error}
                </p>
              ) : queryPending ? (
                <p>正在索引并搜索…</p>
              ) : result ? (
                <>
                  <p>
                    {result.limited
                      ? '当前范围索引未覆盖全部系统目录，可选择目录缩小范围再试'
                      : '没有匹配结果'}
                  </p>
                  {!directory && (
                    <p className="text-caption text-tertiary">
                      支持空格分隔多关键词；如需查找系统底层目录，可点击「选择目录」。
                    </p>
                  )}
                </>
              ) : (
                <p className="text-caption text-tertiary">
                  输入文件名或关键词开始快速检索，支持空格分隔多个条件
                </p>
              )}
            </div>
          )}
        </div>

        {/* Attachment Insert Confirmation Strip */}
        {attachConfirmEntry && (
          <div className="shrink-0 border-t border-separator bg-list/60 dark:bg-sidebar/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-caption">
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-primary truncate">
                将「{attachConfirmEntry.name}」复制到当前笔记库并插入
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
                  setAttachConfirmEntry(null)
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
                {attaching ? '正在复制并插入…' : tool.hasActiveNote ? '确认作为附件插入' : '请先在主窗口打开可编辑笔记'}
              </Button>
            </div>
          </div>
        )}

        {/* Left/Right Version Confirmation Bar (Document Diff OR Data Compare) */}
        {compareConfirm && (
          <div className="shrink-0 border-t border-separator bg-list/60 dark:bg-sidebar/50 px-3.5 py-2.5 space-y-2">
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
            <span className="min-w-[64px]">
              {queryPending
                ? '搜索中…'
                : result
                  ? `${items.length} 项${result.limited ? ' · 部分结果' : ''}`
                  : ''}
            </span>
            {multiSelect ? (
              <span>
                已选 {selectedEntries.length} 项
                {selectedEntries.length === 2 && !comparableDocPair && !comparableDataPair
                  ? '（需同为两份文档或两份数据表才可对比）'
                  : ' · 空格勾选 · Esc 退出'}
              </span>
            ) : (
              selected && (
                <span>
                  ↑ ↓ 选择 · Enter {actionMeta.enterHint}
                  {getSearchPreviewKind(selected) ? ' · 空格预览' : ''}
                </span>
              )
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {multiSelect ? (
              <>
                <Button size="sm" variant="secondary" onClick={exitMultiSelect}>
                  退出多选
                </Button>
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
            ) : (
              <>
                {!isNarrow && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!selected || resultStale}
                    icon={<Copy size={14} strokeWidth={1.75} />}
                    onClick={() => {
                      if (selected) void copyText(selected.path, '路径')
                    }}
                  >
                    复制路径
                  </Button>
                )}
                {actionMeta.canOpenFile && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!selected || resultStale}
                    onClick={() => {
                      if (selected) void runOpenAction(selected, 'reveal')
                    }}
                  >
                    定位
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!selected || resultStale}
                  onClick={() => {
                    if (!selected) return
                    const mode: FolderSearchOpenMode = actionMeta.canOpenFile || actionMeta.isNormalFolder ? 'open' : 'reveal'
                    void runOpenAction(selected, mode)
                  }}
                >
                  {actionMeta.primaryLabel}
                </Button>
                <Button
                  ref={moreBtnRef}
                  size="sm"
                  variant="secondary"
                  disabled={!selected || resultStale}
                  aria-label="更多文件操作"
                  icon={<MoreHorizontal size={14} strokeWidth={1.75} />}
                  onClick={() => {
                    if (!selected) return
                    setMenuState((prev) =>
                      prev?.entry.path === selected.path ? null : { entry: selected, anchorEl: moreBtnRef.current, anchorPoint: null }
                    )
                  }}
                >
                  更多
                </Button>
              </>
            )}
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
                  label="打开目录"
                  onSelect={() => void runOpenAction(menuEntry, 'open')}
                />
                <MenuItem
                  icon={<Search size={14} strokeWidth={1.75} />}
                  label="设为搜索范围"
                  onSelect={() => applyDirectoryScope(menuEntry.path, true)}
                />
              </>
            )}
            <MenuItem
              icon={<FolderSearch size={14} strokeWidth={1.75} />}
              label={menuMeta.revealLabel}
              onSelect={() => void runOpenAction(menuEntry, 'reveal')}
            />
            {menuAttachable && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<Paperclip size={14} strokeWidth={1.75} />}
                  label={attachMenuLabel}
                  onSelect={() => {
                    attachRequestIdRef.current = null
                    setAttachConfirmEntry(menuEntry)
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

      {shortcutOpen && plugin && (
        <Suspense fallback={null}>
          <PluginShortcutDialog plugin={plugin} onClose={() => setShortcutOpen(false)} />
        </Suspense>
      )}
    </PluginSheet>
  )
}
