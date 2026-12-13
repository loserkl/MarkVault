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
  File,
  FileDiff,
  Folder,
  FolderOpen,
  FolderSearch,
  Keyboard,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Search,
  X
} from 'lucide-react'
import {
  computeRelativeSearchPath,
  describeSearchEntryActions,
  getParentDirLabel,
  isComparableDocumentPath
} from '@shared/folderSearchActions'
import { WORKBENCH_PLUGIN_MANIFESTS } from '@shared/workbenchPlugins'
import {
  PATH_SEARCH_QUERY_LIMIT,
  type DocumentDiffHandoffFile,
  type FolderSearchOpenMode,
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
import type { WorkbenchToolProps } from './WorkbenchLayout'

const PluginShortcutDialog = lazy(() => import('../PluginShortcutDialog'))
const DOC_DIFF_PLUGIN_ID = 'builtin.document-diff'

interface MenuAnchorState {
  entry: PathSearchMatch
  anchorEl: HTMLElement | null
  anchorPoint: { x: number; y: number } | null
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

  // Multi-select & Document Diff handoff state
  const [multiSelect, setMultiSelect] = useState(false)
  const [selectedEntries, setSelectedEntries] = useState<PathSearchMatch[]>([])
  const [diffConfirmOrder, setDiffConfirmOrder] = useState<[DocumentDiffHandoffFile, DocumentDiffHandoffFile] | null>(null)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [installingDiff, setInstallingDiff] = useState(false)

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
  const docDiffRecord = useMemo(
    () => tool.plugins.find(({ manifest }) => manifest.id === DOC_DIFF_PLUGIN_ID) ?? null,
    [tool.plugins]
  )
  const docDiffManifest = useMemo(
    () => WORKBENCH_PLUGIN_MANIFESTS.find((m) => m.id === DOC_DIFF_PLUGIN_ID) ?? null,
    []
  )

  const selectedPathSet = useMemo(() => new Set(selectedEntries.map((entry) => entry.path)), [selectedEntries])
  const actionMeta = useMemo(() => describeSearchEntryActions(selected, isMac), [selected, isMac])

  const comparablePair: [PathSearchMatch, PathSearchMatch] | null = useMemo(() => {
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

  // Track width for narrow-window button collapsing into "更多"
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => setIsNarrow(el.clientWidth < 540)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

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
    setDiffConfirmOrder(null)
    setMenuState(null)
    clearResult()
  }, [clearResult])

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
        // Never wipe user's query or active IME composition; on unfocused deep trim release only re-queryable results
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
          // Preserve active item & still-present selections cleanly across rehydration/refreshes
          const nextByPath = new Map(next.items.map((item) => [item.path, item]))
          if (savedSelectedPathsRef.current.length > 0) {
            const kept = savedSelectedPathsRef.current
              .map((p) => nextByPath.get(p))
              .filter((entry): entry is PathSearchMatch => Boolean(entry))
            if (kept.length > 0 && rehydrateSeq > 0) {
              setSelectedEntries(kept)
            }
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
    if (!value.trim()) {
      clearResult()
      setQuery(value)
      return
    }
    // Keep previous results rendered while typing to prevent blank-frame flicker; actions remain guarded until fresh results settle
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
      setResultsEvicted(false)
      setResultQueryKey('')
      setDirectory(nextDir)
      inputRef.current?.focus({ preventScroll: true })
    },
    [directory]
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
        await navigator.clipboard.writeText(text)
        tool.onToast(`已复制${label}`, 'success')
      } catch {
        tool.onToast(`复制${label}失败`, 'error')
      }
    },
    [tool]
  )

  const toggleSelection = useCallback((entry: PathSearchMatch) => {
    setActionError('')
    setDiffConfirmOrder(null)
    setSelectedEntries((prev) => {
      const exists = prev.some((item) => item.path === entry.path)
      if (exists) return prev.filter((item) => item.path !== entry.path)
      return [...prev, entry]
    })
  }, [])

  const exitMultiSelect = useCallback(() => {
    setMultiSelect(false)
    setSelectedEntries([])
    setDiffConfirmOrder(null)
  }, [])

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

  const handleTriggerDiffFlow = useCallback(async () => {
    if (!comparablePair || installingDiff) return
    setActionError('')
    // Ensure Document Diff plugin is installed & enabled before confirming left/right
    if (!docDiffRecord) {
      if (!docDiffManifest || !tool.onInstallManifest) {
        tool.onToast('请在插件中心安装「文档对比」插件', 'info')
        tool.onOpenPluginCenter()
        return
      }
      setInstallingDiff(true)
      try {
        const ok = await tool.onInstallManifest(docDiffManifest)
        if (!ok) return
        setDiffConfirmOrder([toHandoffFile(comparablePair[0]), toHandoffFile(comparablePair[1])])
      } finally {
        setInstallingDiff(false)
      }
      return
    }
    if (!docDiffRecord.enabled) {
      if (!tool.onTogglePluginEnabled) {
        tool.onToast('请在插件中心启用「文档对比」插件', 'info')
        tool.onOpenPluginCenter()
        return
      }
      setInstallingDiff(true)
      try {
        await tool.onTogglePluginEnabled(DOC_DIFF_PLUGIN_ID, true)
        setDiffConfirmOrder([toHandoffFile(comparablePair[0]), toHandoffFile(comparablePair[1])])
      } finally {
        setInstallingDiff(false)
      }
      return
    }
    setDiffConfirmOrder([toHandoffFile(comparablePair[0]), toHandoffFile(comparablePair[1])])
  }, [comparablePair, docDiffManifest, docDiffRecord, installingDiff, tool])

  const handleConfirmDiffHandoff = useCallback(async () => {
    if (!diffConfirmOrder || handoffBusy) return
    setHandoffBusy(true)
    setActionError('')
    try {
      const checks = await window.api.checkWorkbenchPathsExist([
        diffConfirmOrder[0].path,
        diffConfirmOrder[1].path
      ])
      const missing = checks.filter((c) => !c.exists || c.kind !== 'file')
      if (missing.length > 0) {
        const missingPaths = new Set(missing.map((m) => m.path))
        const missingNames = diffConfirmOrder
          .filter((f) => missingPaths.has(f.path))
          .map((f) => `「${f.name}」（${f.parentDir}）`)
        const msg = `失效项已移动或不可读取：${missingNames.join('、')}；其余勾选项已保留`
        setActionError(msg)
        tool.onToast(msg, 'error')
        // Keep the remaining valid item selected while clearing the broken confirmation strip
        setSelectedEntries((prev) => prev.filter((item) => !missingPaths.has(item.path)))
        setDiffConfirmOrder(null)
        return
      }
      const payload = {
        id: `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: 'document-diff-files' as const,
        sourcePluginId: tool.pluginId,
        files: diffConfirmOrder,
        createdAt: Date.now()
      }
      if (tool.onOpenPluginWithHandoff) {
        const opened = await tool.onOpenPluginWithHandoff(DOC_DIFF_PLUGIN_ID, payload)
        if (opened) setDiffConfirmOrder(null)
      } else {
        await window.api.openPluginWindow(DOC_DIFF_PLUGIN_ID, { handoff: payload })
        setDiffConfirmOrder(null)
      }
    } catch (failure) {
      const msg = messageFor(failure, '发送至文档对比失败')
      setActionError(msg)
      tool.onToast(msg, 'error')
    } finally {
      setHandoffBusy(false)
    }
  }, [diffConfirmOrder, handoffBusy, tool])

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
    if (event.key === ' ' && multiSelect) {
      event.preventDefault()
      toggleSelection(item)
      return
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

  const diffActionLabel = !docDiffRecord
    ? installingDiff
      ? '正在安装文档对比…'
      : '安装文档对比…'
    : !docDiffRecord.enabled
      ? installingDiff
        ? '正在启用文档对比…'
        : '启用文档对比…'
      : '对比这两份文档'

  const menuEntry = menuState?.entry
  const menuMeta = menuEntry ? describeSearchEntryActions(menuEntry, isMac) : null
  const menuRelativePath = menuEntry ? computeRelativeSearchPath(menuEntry.path, directory) : null

  return (
    <PluginSheet
      open
      pluginId={tool.pluginId}
      title="文件搜索"
      icon={<FolderSearch size={16} strokeWidth={1.75} />}
      onClose={tool.onClose}
      onPrimary={() => {
        if (resultStale) return
        if (diffConfirmOrder) {
          void handleConfirmDiffHandoff()
          return
        }
        if (multiSelect && comparablePair) {
          void handleTriggerDiffFlow()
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
            onCompositionStart={() => {
              setComposing(true)
            }}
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

        <div className="relative min-h-0 flex-1 bg-window">
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="搜索结果"
            aria-multiselectable={multiSelect}
            aria-busy={queryPending}
            className={`h-full overflow-y-auto overflow-x-hidden mv-thin-scroll px-2 py-1.5 transition-opacity ${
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

        {/* Left/Right version confirmation bar before sending to Document Diff */}
        {diffConfirmOrder && (
          <div className="shrink-0 border-t border-separator bg-list/60 dark:bg-sidebar/50 px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-caption">
              <span className="font-semibold text-primary">确认文档对比版本（左旧右新）</span>
              <Button
                size="xs"
                variant="secondary"
                icon={<ArrowLeftRight size={13} strokeWidth={1.75} />}
                onClick={() => setDiffConfirmOrder((prev) => (prev ? [prev[1], prev[0]] : null))}
              >
                交换左右
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 text-caption">
                  <span className="px-1.5 py-0.5 rounded-sm bg-danger-soft text-danger font-medium shrink-0">旧版</span>
                  <span className="font-medium text-primary truncate">{diffConfirmOrder[0].name}</span>
                </div>
                <div className="truncate text-caption text-tertiary mt-0.5" title={diffConfirmOrder[0].parentDir}>
                  {diffConfirmOrder[0].parentDir}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-separator/80 bg-window px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 text-caption">
                  <span className="px-1.5 py-0.5 rounded-sm bg-success-soft text-success font-medium shrink-0">新版</span>
                  <span className="font-medium text-primary truncate">{diffConfirmOrder[1].name}</span>
                </div>
                <div className="truncate text-caption text-tertiary mt-0.5" title={diffConfirmOrder[1].parentDir}>
                  {diffConfirmOrder[1].parentDir}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <Button size="xs" variant="secondary" disabled={handoffBusy} onClick={() => setDiffConfirmOrder(null)}>
                取消
              </Button>
              <Button
                size="xs"
                variant="primary"
                disabled={handoffBusy}
                icon={<FileDiff size={13} strokeWidth={1.75} />}
                onClick={() => void handleConfirmDiffHandoff()}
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
                {selectedEntries.length === 2 && !comparablePair ? '（需两份 MD / TXT / DOCX 文档才可对比）' : ' · 空格勾选 · Esc 退出'}
              </span>
            ) : (
              selected && <span>↑ ↓ 选择 · Enter {actionMeta.enterHint}</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {multiSelect ? (
              <>
                <Button size="sm" variant="secondary" onClick={exitMultiSelect}>
                  退出多选
                </Button>
                {comparablePair && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={installingDiff || handoffBusy}
                    icon={<FileDiff size={14} strokeWidth={1.75} />}
                    onClick={() => void handleTriggerDiffFlow()}
                  >
                    {diffActionLabel}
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
        widthClass="w-52"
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
