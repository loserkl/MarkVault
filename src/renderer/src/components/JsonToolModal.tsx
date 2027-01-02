import { TabCloseButton } from '../ui'
import { Checkbox } from '../ui'
import React, { useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDownAZ,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crosshair,
  FilePlus2,
  FileText,
  Filter,
  Languages,
  Link2,
  Minimize2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Quote,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  WrapText,
  X
} from 'lucide-react'
import type { InstalledPluginRecord } from '@shared/types'
import type { PluginHandoffPayload } from '@shared/workbenchTypes'
import { formatJsonNodeExampleMarkdown } from '@shared/pluginCandidateHelpers'
import { Button, formatShortcut, hasOpenPortalMenu, IconButton, isPageGuideTourOpen, MenuItem, MenuSeparator, PortalMenu, SegmentedControl, PluginSheet, StandalonePluginContext } from '../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../hooks/useHotkeys'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'
import { sendWorkbenchTextToAi } from './workbench/WorkbenchLayout'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { JsonSourceEditor, type JsonSourceEditorHandle } from './JsonSourceEditor'
import {
  addChildAtPath,
  buildMonotonicScrollAnchors,
  buildVisibleTreeRows,
  closeJsonTab,
  closeOtherJsonTabs,
  closeRightJsonTabs,
  collectCollapsibleIdsByDepth,
  dedupeJsonArrays,
  createJsonTab,
  deleteNodeAtPath,
  duplicateJsonTab,
  escapeJsonString,
  findJsonPathAtOffset,
  findJsonTextMatches,
  formatByteSize,
  formatJson,
  getIndentString,
  getQuickJsonStatus,
  getJsonSourceKeyOrder,
  getJsonSourceRanges,
  getJsonTreeMatches,
  JsonTextMatchIndex,
  hydrateJsonTabs,
  mapScrollAnchorPosition,
  MAX_JSON_WORKBENCH_TABS,
  type JsonScrollAnchor,
  minifyJson,
  nextJsonTabTitle,
  openTextInJsonTabs,
  parseJsonWithDiagnostics,
  parseTypedInputValue,
  renameJsonTab,
  repairRelaxedJson,
  serializeJsonTabs,
  setValueAtPath,
  togglePinJsonTab,
  unescapeJsonString,
  unicodeDecodeJson,
  type JsonIndent,
  type JsonPathSegment,
  type JsonTextMatch,
  type JsonValueType,
  type JsonWorkbenchTab,
  type VisibleJsonTreeRow
} from '../utils/jsonTool'

type WorkbenchLayout = 'split' | 'tree' | 'code'

interface JsonToolModalProps {
  open: boolean
  initialText?: string | null
  handoff?: PluginHandoffPayload | null
  onConsumeHandoff?: (id: string) => void
  onReadyChange?: (ready: boolean) => void
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  activeNoteTitle?: string | null
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
  onCreateNoteWithJson?: (title: string, markdownBlock: string) => void | Promise<boolean | void>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const DRAFT_STORAGE_KEY = 'mv:jsonTool:draft'
const TABS_STORAGE_KEY = 'mv:jsonTool:tabs:v1'
const INDENT_STORAGE_KEY = 'mv:jsonTool:indent'
const LAYOUT_STORAGE_KEY = 'mv:jsonTool:layout'
const SPLIT_RATIO_STORAGE_KEY = 'mv:jsonTool:splitRatio'
const WRAP_STORAGE_KEY = 'mv:jsonTool:wrapLines'
const SYNC_SCROLL_STORAGE_KEY = 'mv:jsonTool:syncScroll'
const MAX_PERSIST_CHARS = 512 * 1024
const DISK_DRAFT_KEY = 'mv:jsonTool:diskDraft'
const TREE_RENDER_PAGE_SIZE = 400
const NO_TEXT_MATCHES = JsonTextMatchIndex.build('', '')

const SAMPLE_JSON = `{
  "code": 200,
  "message": "success",
  "requestId": "req_20261207_0127",
  "data": {
    "warehouse": "WH-SH-01",
    "syncEnabled": true,
    "total": 2,
    "records": [
      {
        "billNo": "IN20261207001",
        "billType": "83",
        "quantity": 120,
        "approved": true,
        "remark": null,
        "extraPayload": "{\\"source\\":\\"k3cloud\\",\\"retryCount\\":0}"
      },
      {
        "billNo": "IN20261207002",
        "billType": "84",
        "quantity": 45,
        "approved": false,
        "tags": ["紧急", "回传"]
      }
    ]
  }
}`

function highlightMatch(text: string, query: string, active = false, preview = false): React.ReactNode {
  const needle = query.trim()
  let content = text
  let before = ''
  let after = ''
  if (preview && text.length > 240) {
    const first = needle ? findJsonTextMatches(text, needle, false, 1)[0] : undefined
    const start = Math.max(0, (first?.from ?? 0) - 12)
    const end = Math.min(text.length, Math.max(start + 180, (first?.to ?? 0) + 60))
    content = text.slice(start, end)
    before = start > 0 ? '…' : ''
    after = end < text.length ? '…' : ''
  }
  const matches = findJsonTextMatches(content, needle)
  if (!matches.length) return `${before}${content}${after}`
  const fragments: React.ReactNode[] = [before]
  let offset = 0
  for (const match of matches) {
    fragments.push(content.slice(offset, match.from))
    fragments.push(<mark key={match.from} className={`mv-find-match${active ? ' mv-find-match-active' : ''}`}>{content.slice(match.from, match.to)}</mark>)
    offset = match.to
  }
  fragments.push(content.slice(offset), after)
  return fragments
}

function getTypeBadgeStyle(type: JsonValueType): { label: string; cls: string } {
  switch (type) {
    case 'object':
      return { label: 'Object', cls: 'bg-accent-soft text-accent' }
    case 'array':
      return {
        label: 'Array',
        cls: 'bg-important-soft text-important'
      }
    case 'string':
      return { label: 'String', cls: 'bg-success-soft text-success' }
    case 'number':
      return { label: 'Number', cls: 'bg-accent-soft text-accent' }
    case 'boolean':
      return { label: 'Boolean', cls: 'bg-warning-soft text-warning' }
    case 'null':
      return { label: 'Null', cls: 'bg-subtle text-tertiary' }
  }
}

type JsonTabState = ReturnType<typeof hydrateJsonTabs>

function readLocalDraft() {
  try {
    return {
      needsDisk: localStorage.getItem(DISK_DRAFT_KEY) === '1',
      state: hydrateJsonTabs(localStorage.getItem(TABS_STORAGE_KEY), localStorage.getItem(DRAFT_STORAGE_KEY))
    }
  } catch {
    return { needsDisk: false, state: hydrateJsonTabs(null, null) }
  }
}

export const JsonToolModal: React.FC<JsonToolModalProps> = (props) => {
  const [local] = useState(readLocalDraft)
  return <JsonWorkbench {...props} initialTabs={local.state} needsDiskDraft={local.needsDisk} />
}

const JsonWorkbench: React.FC<JsonToolModalProps & { initialTabs: JsonTabState; needsDiskDraft: boolean }> = ({
  open,
  initialText,
  handoff,
  onConsumeHandoff,
  onReadyChange,
  plugins,
  hasActiveNote = false,
  activeNoteTitle = null,
  canCreateNote,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onCreateNoteWithJson,
  onToast,
  initialTabs,
  needsDiskDraft
}) => {
  const standaloneCtx = useContext(StandalonePluginContext)
  const standalone = Boolean(standaloneCtx?.standalone)
  const [diskLoading, setDiskLoading] = useState(needsDiskDraft)
  const diskLoadingRef = useRef(needsDiskDraft)
  diskLoadingRef.current = diskLoading
  const [tabState, setTabState] = useState<JsonTabState>(initialTabs)
  const tabIds = useMemo(() => tabState.tabs.map((t) => t.id), [tabState.tabs])

  const { tabs, activeTabId } = tabState
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  )

  const rawText = activeTab.rawText
  const history = activeTab.history
  const treeSearch = activeTab.treeSearch
  const filterMatchesOnly = activeTab.filterMatchesOnly
  const collapsedIds = useMemo(() => new Set(activeTab.collapsedIds), [activeTab.collapsedIds])
  const selectedNodeId = activeTab.selectedNodeId

  const updateActiveTab = useCallback(
    (updater: (tab: JsonWorkbenchTab) => JsonWorkbenchTab) => {
      setTabState((prev) => ({
        ...prev,
        tabs: prev.tabs.map((t) => (t.id === prev.activeTabId ? updater(t) : t))
      }))
    },
    []
  )

  const [moreToolsOpen, setMoreToolsOpen] = useState(false)
  const moreToolsBtnRef = useRef<HTMLButtonElement | null>(null)

  const setRawText = useCallback(
    (next: string | ((prev: string) => string)) => {
      updateActiveTab((tab) => ({
        ...tab,
        rawText: typeof next === 'function' ? next(tab.rawText) : next
      }))
    },
    [updateActiveTab]
  )

  const setTreeSearch = useCallback(
    (next: string | ((prev: string) => string)) => {
      updateActiveTab((tab) => ({
        ...tab,
        treeSearch: typeof next === 'function' ? next(tab.treeSearch) : next
      }))
    },
    [updateActiveTab]
  )

  const setFilterMatchesOnly = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      updateActiveTab((tab) => ({
        ...tab,
        filterMatchesOnly: typeof next === 'function' ? next(tab.filterMatchesOnly) : next
      }))
    },
    [updateActiveTab]
  )

  const setCollapsedIds = useCallback(
    (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
      updateActiveTab((tab) => {
        const prevSet = new Set(tab.collapsedIds)
        const resolved = typeof next === 'function' ? next(prevSet) : next
        return {
          ...tab,
          collapsedIds: Array.from(resolved)
        }
      })
    },
    [updateActiveTab]
  )

  const setSelectedNodeId = useCallback(
    (next: string) => {
      updateActiveTab((tab) =>
        tab.selectedNodeId === next ? tab : { ...tab, selectedNodeId: next }
      )
    },
    [updateActiveTab]
  )

  const [indent, setIndent] = useState<JsonIndent>(() => {
    const saved = localStorage.getItem(INDENT_STORAGE_KEY)
    if (saved === '4') return 4
    if (saved === 'tab') return 'tab'
    return 2
  })
  const [layout, setLayout] = useState<WorkbenchLayout>(() => {
    const saved = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (saved === 'tree' || saved === 'code') return saved
    return 'split'
  })
  const [autoFormatOnPaste, setAutoFormatOnPaste] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('mv:jsonTool:autoFormatOnPaste')
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [wrapLines, setWrapLines] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WRAP_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [syncScroll, setSyncScroll] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SYNC_SCROLL_STORAGE_KEY)
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY))
      if (Number.isFinite(saved) && saved >= 24 && saved <= 76) return saved
    } catch {
      // ignore
    }
    return 46
  })
  const [draggingSplit, setDraggingSplit] = useState(false)
  const [sourceFindOpen, setSourceFindOpen] = useState(false)
  const [sourceFindQuery, setSourceFindQuery] = useState('')
  const [sourceFindIdx, setSourceFindIdx] = useState(-1)
  const [sourceCaseSensitive, setSourceCaseSensitive] = useState(false)
  const [treePageStart, setTreePageStart] = useState(0)
  const [treePageTarget, setTreePageTarget] = useState<string | null>(null)
  const [treeTargetId, setTreeTargetId] = useState<string | null>(null)
  const [searchCollapsedIds, setSearchCollapsedIds] = useState<Set<string>>(() => new Set())
  const [linkedSource, setLinkedSource] = useState<{ text: string; tabId: string; range: JsonTextMatch } | null>(null)
  const [sourceReveal, setSourceReveal] = useState<{ range: JsonTextMatch; focus: boolean } | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [renamingTab, setRenamingTab] = useState<{ id: string; draft: string } | null>(null)
  const [tabCtxMenu, setTabCtxMenu] = useState<{
    tab: JsonWorkbenchTab
    index: number
    point: { x: number; y: number }
  } | null>(null)

  // Inline tree editing / adding states
  const [editingNode, setEditingNode] = useState<{
    id: string
    path: JsonPathSegment[]
    draft: string
    originalType?: string
  } | null>(null)
  const [addingChild, setAddingChild] = useState<{
    parentId: string
    parentPath: JsonPathSegment[]
    isArray: boolean
    keyDraft: string
    valueDraft: string
  } | null>(null)

  const sourceEditorRef = useRef<JsonSourceEditorHandle | null>(null)
  const focusNewSourceTab = useRef(false)
  const splitContainerRef = useRef<HTMLDivElement | null>(null)
  const sourceFindInputRef = useRef<HTMLInputElement | null>(null)
  const treeFindInputRef = useRef<HTMLInputElement | null>(null)
  const treeScrollRef = useRef<HTMLDivElement | null>(null)
  const activeTabBtnRef = useRef<HTMLDivElement | null>(null)
  const lastInitialTextRef = useRef<string | null | undefined>(undefined)
  const lastHandledHandoffIdRef = useRef<string | null>(null)
  const [nodeExampleTarget, setNodeExampleTarget] = useState<{
    id: string
    jsonPath: string
    path: JsonPathSegment[]
    tabId: string
  } | null>(null)
  const [insertingNodeExample, setInsertingNodeExample] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const chevronHandledPressRef = useRef(false)
  const chevronResetTimerRef = useRef<number | null>(null)
  const chevronCleanupRef = useRef<(() => void) | null>(null)
  const tabStatusCacheRef = useRef<
    Map<string, { text: string; status: 'empty' | 'valid' | 'error' }>
  >(new Map())
  const tabStateRef = useRef(tabState)
  tabStateRef.current = tabState

  const clearChevronPressHandled = useCallback(() => {
    if (chevronResetTimerRef.current !== null) {
      window.clearTimeout(chevronResetTimerRef.current)
      chevronResetTimerRef.current = null
    }
    chevronCleanupRef.current?.()
    chevronCleanupRef.current = null
    chevronHandledPressRef.current = false
  }, [])

  const markChevronPressHandled = useCallback(() => {
    clearChevronPressHandled()
    chevronHandledPressRef.current = true
    const scheduleClear = () => {
      chevronCleanupRef.current?.()
      chevronCleanupRef.current = null
      if (chevronResetTimerRef.current !== null) {
        window.clearTimeout(chevronResetTimerRef.current)
      }
      chevronResetTimerRef.current = window.setTimeout(() => {
        chevronResetTimerRef.current = null
        chevronHandledPressRef.current = false
      }, 0)
    }
    window.addEventListener('mouseup', scheduleClear, { capture: true, once: true })
    window.addEventListener('blur', scheduleClear, { once: true })
    chevronCleanupRef.current = () => {
      window.removeEventListener('mouseup', scheduleClear, true)
      window.removeEventListener('blur', scheduleClear)
    }
  }, [clearChevronPressHandled])

  const notify = useCallback(
    (msg: string, kind: 'info' | 'success' | 'error' = 'info') => {
      onToast?.(msg, kind)
    },
    [onToast]
  )

  const flashCopied = useCallback((id: string) => {
    setCopiedId(id)
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1300)
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      clearChevronPressHandled()
    }
  }, [clearChevronPressHandled])

  // Auto-scroll active tab into view & keep editor line gutter aligned on tab switch
  useEffect(() => {
    if (!open) return
    activeTabBtnRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    if (focusNewSourceTab.current) {
      focusNewSourceTab.current = false
      sourceEditorRef.current?.focus()
    }
  }, [open, activeTabId, tabs.length])

  // Reset initialText tracker when modal closes so reopening the same code block works cleanly
  useEffect(() => {
    if (!open) {
      lastInitialTextRef.current = undefined
      setTabCtxMenu(null)
      setRenamingTab(null)
    }
  }, [open])

  // When opened with explicit initialText (e.g. from a JSON code block in a note),
  // reuse an existing matching tab, fill an empty active tab, or open a new tab without overwriting user work!
  useEffect(() => {
    if (!open || diskLoading) return
    if (initialText == null) {
      lastInitialTextRef.current = undefined
      return
    }
    if (initialText !== lastInitialTextRef.current) {
      lastInitialTextRef.current = initialText
      const formatted = formatJson(initialText, indent)
      const next = formatted.ok ? formatted.text : initialText
      let nextCollapsed: string[] = []
      if (formatted.ok) {
        const diag = parseJsonWithDiagnostics(next)
        if (diag.ok && diag.stats.nodeCount > 260) {
          nextCollapsed = Array.from(collectCollapsibleIdsByDepth(diag.value, 2))
        }
      }
      setTabState((prev) => {
        const res = openTextInJsonTabs(prev.tabs, prev.activeTabId, next, {
          titlePrefix: '笔记片段',
          collapsedIds: nextCollapsed
        })
        return { tabs: res.tabs, activeTabId: res.activeTabId }
      })
      setEditingNode(null)
      setAddingChild(null)
    }
  }, [open, diskLoading, initialText, indent])

  // Incoming API response handoff: always open in an independent new tab preserving all existing JSON drafts!
  useEffect(() => {
    if (!open || diskLoading) return
    if (!handoff || handoff.kind !== 'json-response-snippet') return
    if (handoff.id === lastHandledHandoffIdRef.current) return
    lastHandledHandoffIdRef.current = handoff.id
    onConsumeHandoff?.(handoff.id)
    const formatted = formatJson(handoff.jsonText, indent)
    const next = formatted.ok ? formatted.text : handoff.jsonText
    let nextCollapsed: string[] = []
    if (formatted.ok) {
      const diag = parseJsonWithDiagnostics(next)
      if (diag.ok && diag.stats.nodeCount > 260) {
        nextCollapsed = Array.from(collectCollapsibleIdsByDepth(diag.value, 2))
      }
    }
    const baseTitle = handoff.title?.trim() || 'API 响应'
    setTabState((prev) => {
      const title = nextJsonTabTitle(prev.tabs, baseTitle)
      const created = createJsonTab({
        title,
        rawText: next,
        collapsedIds: nextCollapsed
      })
      const base =
        prev.tabs.length >= MAX_JSON_WORKBENCH_TABS
          ? prev.tabs.slice(prev.tabs.length - MAX_JSON_WORKBENCH_TABS + 1)
          : prev.tabs
      return { tabs: [...base, created], activeTabId: created.id }
    })
    setEditingNode(null)
    setAddingChild(null)
    setNodeExampleTarget(null)
  }, [open, diskLoading, handoff, indent, onConsumeHandoff])

  // Debounced persist of all tabs to localStorage (+ immediate flush on close/unmount)
  const lastSaved = useRef(initialTabs)
  // Hydrate oversized disk draft inside the same PluginSheet so the shell never unmounts/remounts
  useEffect(() => {
    if (!needsDiskDraft) return
    let live = true
    void window.api
      .readJsonWorkbenchDraft()
      .then((saved) => {
        if (!live) return
        if (saved) {
          const hydrated = hydrateJsonTabs(saved)
          lastSaved.current = hydrated
          setTabState(hydrated)
        }
        diskLoadingRef.current = false
        setDiskLoading(false)
      })
      .catch(() => {
        if (!live) return
        diskLoadingRef.current = false
        setDiskLoading(false)
        notify('读取大型 JSON 草稿失败', 'error')
      })
    return () => {
      live = false
    }
  }, [needsDiskDraft, notify])

  const persistTabsNow = useCallback((state: JsonTabState) => {
    if (diskLoadingRef.current) return
    const previous = lastSaved.current
    if (previous.activeTabId === state.activeTabId && previous.tabs.length === state.tabs.length &&
      state.tabs.every((tab, i) => tab.id === previous.tabs[i].id && tab.title === previous.tabs[i].title &&
        tab.rawText === previous.tabs[i].rawText && Boolean(tab.pinned) === Boolean(previous.tabs[i].pinned))) return

    const useDisk = state.tabs.reduce((total, tab) => total + tab.rawText.length, 0) > MAX_PERSIST_CHARS
    try {
      if (useDisk) {
        localStorage.setItem(DISK_DRAFT_KEY, '1')
        void window.api.writeJsonWorkbenchDraft(serializeJsonTabs(state.tabs, state.activeTabId, Infinity))
          .catch(() => {
            if (lastSaved.current === state) lastSaved.current = previous
            notify('保存大型 JSON 草稿失败', 'error')
          })
      } else {
        localStorage.setItem(TABS_STORAGE_KEY, serializeJsonTabs(state.tabs, state.activeTabId, MAX_PERSIST_CHARS))
        if (localStorage.getItem(DISK_DRAFT_KEY) === '1') {
          localStorage.removeItem(DISK_DRAFT_KEY)
          void window.api.writeJsonWorkbenchDraft(null).catch(() => undefined)
        }
      }
      lastSaved.current = state
    } catch {
      notify('保存 JSON 草稿失败', 'error')
    }
  }, [notify])

  useEffect(() => {
    const timer = window.setTimeout(() => persistTabsNow(tabState), 180)
    return () => window.clearTimeout(timer)
  }, [tabState, persistTabsNow])

  const handleFormatRef = useRef<() => void>(() => undefined)
  const standaloneVisible = standaloneCtx?.visible ?? true
  useEffect(() => {
    if (!open || !standaloneVisible) {
      persistTabsNow(tabStateRef.current)
    }
  }, [open, standaloneVisible, persistTabsNow])

  useEffect(() => {
    return () => persistTabsNow(tabStateRef.current)
  }, [persistTabsNow])

  const splitRatioRef = useRef(splitRatio)
  splitRatioRef.current = splitRatio

  useEffect(() => {
    try {
      localStorage.setItem(INDENT_STORAGE_KEY, String(indent))
      localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
      localStorage.setItem(WRAP_STORAGE_KEY, wrapLines ? '1' : '0')
      localStorage.setItem(SYNC_SCROLL_STORAGE_KEY, syncScroll ? '1' : '0')
    } catch {
      // ignore
    }
  }, [indent, layout, wrapLines, syncScroll])

  // Smooth rAF-throttled draggable split divider; persist splitRatio once on mouseup (zero 120 Hz localStorage writes!)
  useEffect(() => {
    if (!draggingSplit) return
    const prevCursor = document.body.style.cursor
    document.body.style.cursor = 'col-resize'
    let rafId = 0
    let pendingClientX = 0
    const onMove = (e: MouseEvent) => {
      pendingClientX = e.clientX
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        const box = splitContainerRef.current?.getBoundingClientRect()
        if (!box || box.width <= 0) return
        const pct = ((pendingClientX - box.left) / box.width) * 100
        setSplitRatio(Math.max(24, Math.min(76, pct)))
      })
    }
    const onUp = () => {
      setDraggingSplit(false)
      try {
        localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(Math.round(splitRatioRef.current)))
      } catch {
        // ignore
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      document.body.style.cursor = prevCursor
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingSplit])

  const deferredRawText = useDeferredValue(rawText)
  // Parse normal-size JSON synchronously so paste/delete/open NEVER lag behind rawText or flash stale errors;
  // only defer huge payloads (>128 KB) so typing remains fluid.
  const parseInput = rawText.length <= 128_000 ? rawText : deferredRawText
  const readyForFirstPaint = !diskLoading && parseInput === rawText &&
    (initialText == null || lastInitialTextRef.current === initialText)
  useLayoutEffect(() => {
    onReadyChange?.(readyForFirstPaint)
  }, [onReadyChange, readyForFirstPaint])
  const isParseCurrent = parseInput === rawText
  const parsed = useMemo(() => parseJsonWithDiagnostics(parseInput), [parseInput])

  // Debounce error presentation while actively typing/deleting so mid-edit syntax doesn't jump the layout,
  // while clearing errors IMMEDIATELY (0ms) on valid/empty JSON AND showing errors immediately when switching
  // into a tab that already contains invalid JSON.
  const [errorDelayElapsed, setErrorDelayElapsed] = useState(false)
  const immediateErrorRef = useRef(false)
  const prevErrorTabRef = useRef(activeTabId)
  const hasSyntaxError = isParseCurrent && !parsed.ok && rawText.trim().length > 0
  useEffect(() => {
    const tabChanged = prevErrorTabRef.current !== activeTabId
    prevErrorTabRef.current = activeTabId
    if (!hasSyntaxError) {
      immediateErrorRef.current = false
      setErrorDelayElapsed(false)
      return
    }
    if (immediateErrorRef.current || tabChanged) {
      immediateErrorRef.current = false
      setErrorDelayElapsed(true)
      return
    }
    setErrorDelayElapsed(false)
    const timer = window.setTimeout(() => setErrorDelayElapsed(true), 320)
    return () => window.clearTimeout(timer)
  }, [hasSyntaxError, rawText, activeTabId])
  const showErrorDiagnostics = hasSyntaxError && errorDelayElapsed
  const isParsingLarge = !isParseCurrent && rawText.trim().length > 0

  // Keep the last valid parsed tree for this tab so the right pane stays gently dimmed instead of
  // wiping to "正在校验 JSON…" during the 320ms mid-edit/paste grace period.
  const lastValidRef = useRef<{ tabId: string; parsed: Extract<typeof parsed, { ok: true }> } | null>(null)
  if (!rawText.trim()) {
    if (lastValidRef.current?.tabId === activeTabId) lastValidRef.current = null
  } else if (isParseCurrent && parsed.ok) {
    lastValidRef.current = { tabId: activeTabId, parsed }
  }
  const staleValidParsed =
    !parsed.ok || isParsingLarge
      ? (isParsingLarge || (hasSyntaxError && !showErrorDiagnostics)) && lastValidRef.current?.tabId === activeTabId
        ? lastValidRef.current.parsed
        : null
      : null
  const treeParsed = isParseCurrent && parsed.ok ? parsed : staleValidParsed
  const isTreeStale = Boolean(staleValidParsed)
  const canInsertNodeExample = isParseCurrent && parsed.ok && !isTreeStale && !isParsingLarge

  useEffect(() => {
    setNodeExampleTarget((prev) => (prev && prev.tabId !== activeTabId ? null : prev))
  }, [activeTabId])

  const liveNodeExample = useMemo(() => {
    if (!nodeExampleTarget || nodeExampleTarget.tabId !== activeTabId) return null
    if (!canInsertNodeExample || !parsed.ok) {
      return {
        ready: false as const,
        reason: isParsingLarge || isTreeStale ? 'JSON 节点树正在更新，请稍候…' : '当前 JSON 存在语法错误，修正后才能插入示例'
      }
    }
    let cur: unknown = parsed.value
    for (const seg of nodeExampleTarget.path) {
      if (cur == null || typeof cur !== 'object') {
        return { ready: false as const, reason: `节点「${nodeExampleTarget.jsonPath}」在最新数据中已不存在` }
      }
      if (typeof seg === 'number') {
        if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
          return { ready: false as const, reason: `节点「${nodeExampleTarget.jsonPath}」在最新数据中已不存在` }
        }
        cur = cur[seg]
      } else {
        const rec = cur as Record<string, unknown>
        if (!Object.prototype.hasOwnProperty.call(rec, seg)) {
          return { ready: false as const, reason: `节点「${nodeExampleTarget.jsonPath}」在最新数据中已不存在` }
        }
        cur = rec[seg]
      }
    }
    const formatted = formatJsonNodeExampleMarkdown({
      tabTitle: activeTab.title,
      jsonPath: nodeExampleTarget.jsonPath,
      value: cur,
      indentStr: getIndentString(indent)
    })
    return {
      ready: true as const,
      serialized: formatted.serialized,
      markdown: formatted.markdown
    }
  }, [activeTab.title, activeTabId, canInsertNodeExample, indent, isParsingLarge, isTreeStale, nodeExampleTarget, parsed])

  const handleInsertNodeExample = useCallback(async () => {
    if (!onInsertToNote || !hasActiveNote || !liveNodeExample?.ready || insertingNodeExample) return
    setInsertingNodeExample(true)
    try {
      const ok = await onInsertToNote(liveNodeExample.markdown)
      if (ok !== false) {
        setNodeExampleTarget(null)
      }
    } finally {
      setInsertingNodeExample(false)
    }
  }, [hasActiveNote, insertingNodeExample, liveNodeExample, onInsertToNote])

  const deferredSourceQuery = useDeferredValue(sourceFindQuery)
  const sourceSearchReady = isParseCurrent && deferredSourceQuery === sourceFindQuery
  const sourceFindMatches = useMemo(() => {
    if (!sourceFindOpen || !sourceSearchReady || !sourceFindQuery) return NO_TEXT_MATCHES
    return JsonTextMatchIndex.build(rawText, sourceFindQuery, sourceCaseSensitive)
  }, [sourceFindOpen, sourceSearchReady, sourceFindQuery, sourceCaseSensitive, rawText])
  const sourceActiveMatch = useMemo(() => sourceFindMatches.at(sourceFindIdx) ?? null, [sourceFindMatches, sourceFindIdx])
  const sourceSearchKey = `${activeTabId}\u0000${sourceCaseSensitive}\u0000${sourceFindQuery}`
  const previousSourceSearch = useRef('')
  const sourceRangeIndex = useRef<{ text: string; ranges: ReturnType<typeof getJsonSourceRanges> } | null>(null)

  const scrollSyncRef = useRef<{
    driver: 'left' | 'right' | null
    releaseTimer: number | null
    rafId: number | null
    pendingDriver: 'left' | 'right' | null
    suppressUntil: number
    lastLeftWritten: number | null
    lastRightWritten: number | null
  }>({
    driver: null,
    releaseTimer: null,
    rafId: null,
    pendingDriver: null,
    suppressUntil: 0,
    lastLeftWritten: null,
    lastRightWritten: null
  })
  const scrollAnchorCacheRef = useRef<{
    leftMax: number
    rightMax: number
    anchors: JsonScrollAnchor[]
  } | null>(null)

  const suppressScrollSync = useCallback((durationMs = 260) => {
    const sync = scrollSyncRef.current
    sync.suppressUntil = Math.max(sync.suppressUntil, performance.now() + durationMs)
    sync.driver = null
    sync.pendingDriver = null
    if (sync.rafId !== null) {
      cancelAnimationFrame(sync.rafId)
      sync.rafId = null
    }
    if (sync.releaseTimer !== null) {
      window.clearTimeout(sync.releaseTimer)
      sync.releaseTimer = null
    }
  }, [])

  // Build the source position index only when the user navigates between the two panes.
  const readSourceRanges = useCallback(() => {
    if (!parsed.ok || !isParseCurrent) return null
    if (sourceRangeIndex.current?.text !== rawText) {
      sourceRangeIndex.current = { text: rawText, ranges: getJsonSourceRanges(rawText) }
    }
    return sourceRangeIndex.current.ranges
  }, [parsed.ok, isParseCurrent, rawText])

  useEffect(() => {
    if (sourceRangeIndex.current?.text !== rawText) {
      sourceRangeIndex.current = null
    }
    scrollAnchorCacheRef.current = null
    suppressScrollSync(180)
    setLinkedSource(null)
  }, [activeTabId, rawText, suppressScrollSync])

  const showTreeNode = useCallback((id: string) => {
    const ranges = readSourceRanges()
    if (!ranges?.has(id)) return
    setCollapsedIds((ids) => {
      const expanded = new Set(ids)
      for (let parentId = ranges.get(id)?.parentId; parentId; parentId = ranges.get(parentId)?.parentId) {
        expanded.delete(parentId)
      }
      return expanded
    })
    setSearchCollapsedIds((ids) => {
      if (ids.size === 0) return ids
      const expanded = new Set(ids)
      let changed = false
      for (let parentId = ranges.get(id)?.parentId; parentId; parentId = ranges.get(parentId)?.parentId) {
        if (expanded.delete(parentId)) changed = true
      }
      return changed ? expanded : ids
    })
    setSelectedNodeId(id)
    setTreePageTarget(id)
    setTreeTargetId(id)
  }, [readSourceRanges, setCollapsedIds, setSelectedNodeId])

  const locateTreeFromSource = useCallback((offset?: number) => {
    if (!parsed.ok || !isParseCurrent) {
      notify('请先修复 JSON 语法错误', 'info')
      return
    }
    const ranges = readSourceRanges()
    const position = offset ?? sourceEditorRef.current?.selection().from ?? 0
    const id = ranges ? findJsonPathAtOffset(ranges, position) : null
    if (!id) return
    if (layout === 'code') setLayout('split')
    setTreeSearch('')
    showTreeNode(id)
  }, [parsed.ok, isParseCurrent, layout, notify, readSourceRanges, setTreeSearch, showTreeNode])

  const jumpToSourceMatch = useCallback((index: number) => {
    if (!sourceFindMatches.length) return
    const wrapped = ((index % sourceFindMatches.length) + sourceFindMatches.length) % sourceFindMatches.length
    const match = sourceFindMatches.at(wrapped)!
    setSourceFindIdx(wrapped)
    setLinkedSource(null)
    setSourceReveal({ range: match, focus: false })
    if (layout === 'split' && !treeSearch.trim()) {
      const ranges = readSourceRanges()
      const id = ranges ? findJsonPathAtOffset(ranges, match.from) : null
      if (id) showTreeNode(id)
    }
  }, [sourceFindMatches, layout, treeSearch, readSourceRanges, showTreeNode])

  useEffect(() => {
    if (!sourceFindOpen) {
      previousSourceSearch.current = ''
      return
    }
    if (!sourceSearchReady) return
    if (previousSourceSearch.current !== sourceSearchKey) {
      previousSourceSearch.current = sourceSearchKey
      if (sourceFindMatches.length) jumpToSourceMatch(0)
      else setSourceFindIdx(-1)
      return
    }
    setSourceFindIdx((index) => sourceFindMatches.length ? Math.max(0, Math.min(index, sourceFindMatches.length - 1)) : -1)
  }, [sourceFindOpen, sourceSearchReady, sourceSearchKey, sourceFindMatches, jumpToSourceMatch])

  useEffect(() => {
    if (!sourceReveal || layout === 'tree') return
    suppressScrollSync(260)
    sourceEditorRef.current?.reveal(sourceReveal.range, sourceReveal.focus)
    setSourceReveal(null)
  }, [sourceReveal, layout, suppressScrollSync])

  useEffect(() => {
    if (sourceFindOpen && layout !== 'tree') sourceFindInputRef.current?.focus()
  }, [sourceFindOpen, layout])

  const previousWrapLines = useRef(wrapLines)
  useEffect(() => {
    const changed = previousWrapLines.current !== wrapLines
    previousWrapLines.current = wrapLines
    if (changed && sourceFindOpen && sourceActiveMatch && layout !== 'tree') {
      sourceEditorRef.current?.reveal(sourceActiveMatch)
    }
  }, [wrapLines, sourceFindOpen, sourceActiveMatch, layout])

  const openSourceFind = useCallback(() => {
    const selected = sourceEditorRef.current?.selection().text ?? ''
    if (selected && selected.length <= 256 && !selected.includes('\n') &&
      (!sourceFindOpen || document.activeElement?.closest('.mv-json-source-editor'))) {
      setSourceFindQuery(selected)
    }
    setSourceFindOpen(true)
    sourceFindInputRef.current?.focus()
    sourceFindInputRef.current?.select()
  }, [sourceFindOpen])

  const closeSourceFind = useCallback(() => {
    setSourceFindOpen(false)
    setLinkedSource(null)
    sourceEditorRef.current?.focus()
  }, [])

  // Cached per-tab validation status so typing in the active tab never re-parses inactive tabs
  const tabStatusById = useMemo(() => {
    const cache = tabStatusCacheRef.current
    const activeIds = new Set(tabs.map((t) => t.id))
    for (const cachedId of Array.from(cache.keys())) {
      if (!activeIds.has(cachedId)) cache.delete(cachedId)
    }
    const result = new Map<string, 'empty' | 'valid' | 'error'>()
    for (const tab of tabs) {
      if (tab.id === activeTab.id) {
        if (isParseCurrent) {
          const status: 'empty' | 'valid' | 'error' = !tab.rawText.trim()
            ? 'empty'
            : parsed.ok
              ? 'valid'
              : showErrorDiagnostics
                ? 'error'
                : (cache.get(tab.id)?.status ?? 'empty')
          if (status !== 'error' || showErrorDiagnostics) {
            cache.set(tab.id, { text: tab.rawText, status })
          }
          result.set(tab.id, status)
        } else {
          result.set(tab.id, cache.get(tab.id)?.status ?? 'empty')
        }
        continue
      }
      const cached = cache.get(tab.id)
      if (cached && cached.text === tab.rawText) {
        result.set(tab.id, cached.status)
      } else {
        const status = getQuickJsonStatus(tab.rawText)
        cache.set(tab.id, { text: tab.rawText, status })
        result.set(tab.id, status)
      }
    }
    return result
  }, [tabs, activeTab.id, isParseCurrent, parsed.ok, showErrorDiagnostics])

  useEffect(() => {
    setTreePageStart(0)
    setTreePageTarget(null)
    setTreeTargetId(null)
  }, [activeTabId])

  const handleSelectTab = useCallback((id: string) => {
    setTabState((prev) => (prev.activeTabId === id ? prev : { ...prev, activeTabId: id }))
    setEditingNode(null)
    setAddingChild(null)
    setTabCtxMenu(null)
  }, [])

  const handleCreateTab = useCallback(() => {
    if (tabStateRef.current.tabs.length >= MAX_JSON_WORKBENCH_TABS) {
      notify(`最多同时打开 ${MAX_JSON_WORKBENCH_TABS} 个 JSON 页签`, 'info')
      return
    }
    focusNewSourceTab.current = true
    setTabState((prev) => {
      const nextTab = createJsonTab({ title: nextJsonTabTitle(prev.tabs, 'JSON') })
      return {
        tabs: [...prev.tabs, nextTab],
        activeTabId: nextTab.id
      }
    })
    setEditingNode(null)
    setAddingChild(null)
    setRenamingTab(null)
  }, [notify])

  const handleTogglePinTab = useCallback((targetId: string) => {
    setTabState((prev) => ({
      ...prev,
      tabs: togglePinJsonTab(prev.tabs, targetId)
    }))
    setTabCtxMenu(null)
  }, [])

  const handleCloseTab = useCallback((targetId: string) => {
    const target = tabStateRef.current.tabs.find((t) => t.id === targetId)
    if (target?.pinned) {
      notify('当前页签已固定，取消固定后可关闭', 'info')
      setTabCtxMenu(null)
      return
    }
    setTabState((prev) => closeJsonTab(prev.tabs, prev.activeTabId, targetId))
    setEditingNode(null)
    setAddingChild(null)
    setRenamingTab((prev) => (prev?.id === targetId ? null : prev))
    setTabCtxMenu(null)
  }, [notify])

  const handleDuplicateTab = useCallback(
    (targetId: string) => {
      if (tabStateRef.current.tabs.length >= MAX_JSON_WORKBENCH_TABS) {
        notify(`最多同时打开 ${MAX_JSON_WORKBENCH_TABS} 个 JSON 页签`, 'info')
        return
      }
      setTabState((prev) => {
        const res = duplicateJsonTab(prev.tabs, targetId)
        return { tabs: res.tabs, activeTabId: res.activeTabId }
      })
      setEditingNode(null)
      setAddingChild(null)
      setTabCtxMenu(null)
    },
    [notify]
  )

  const handleCloseOtherTabs = useCallback((keepId: string) => {
    setTabState((prev) => closeOtherJsonTabs(prev.tabs, keepId))
    setEditingNode(null)
    setAddingChild(null)
    setTabCtxMenu(null)
  }, [])

  const handleCloseRightTabs = useCallback((pivotId: string) => {
    setTabState((prev) => closeRightJsonTabs(prev.tabs, prev.activeTabId, pivotId))
    setEditingNode(null)
    setAddingChild(null)
    setTabCtxMenu(null)
  }, [])

  const commitRenameTab = useCallback(() => {
    const curr = renamingTab
    setRenamingTab(null)
    if (!curr) return
    const nextName = curr.draft.trim()
    if (nextName) {
      setTabState((prev) => ({
        ...prev,
        tabs: renameJsonTab(prev.tabs, curr.id, nextName)
      }))
    }
  }, [renamingTab])

  // Modal-scoped multi-tab keyboard shortcuts (capture phase so ⌘W/⌘T never leak to note tabs underneath)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (isConfirmDialogOpen() || hasOpenPortalMenu() || isPageGuideTourOpen() || isHotkeyRecordingActive()) return
      const mod = e.metaKey || e.ctrlKey
      if (!mod || e.altKey) return
      const lower = e.key.toLowerCase()
      if (!e.shiftKey && lower === 't') {
        e.preventDefault()
        e.stopPropagation()
        handleCreateTab()
        return
      }
      if (e.shiftKey && lower === 'f') {
        e.preventDefault()
        e.stopPropagation()
        handleFormatRef.current()
        return
      }
      if (!e.shiftKey && lower === 'w') {
        e.preventDefault()
        e.stopPropagation()
        const curr = tabStateRef.current
        const active = curr.tabs.find((t) => t.id === curr.activeTabId)
        if (active?.pinned) {
          notify('当前页签已固定，取消固定后可关闭', 'info')
          return
        }
        if (curr.tabs.length > 1) {
          handleCloseTab(curr.activeTabId)
        } else {
          onClose()
        }
        return
      }
      if (e.shiftKey && (e.key === '[' || e.key === '{' || e.key === ']' || e.key === '}')) {
        const curr = tabStateRef.current
        if (curr.tabs.length < 2) return
        e.preventDefault()
        e.stopPropagation()
        const idx = curr.tabs.findIndex((t) => t.id === curr.activeTabId)
        if (idx < 0) return
        const delta = e.key === '[' || e.key === '{' ? -1 : 1
        const nextIdx = (idx + delta + curr.tabs.length) % curr.tabs.length
        handleSelectTab(curr.tabs[nextIdx].id)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, layout, handleCreateTab, handleCloseTab, handleSelectTab, onClose, notify])

  useEffect(() => {
    setSearchCollapsedIds((prev) => (prev.size === 0 ? prev : new Set()))
  }, [activeTabId, treeSearch])

  const deferredTreeSearch = useDeferredValue(treeSearch)
  const treeSearchReady = isParseCurrent && deferredTreeSearch === treeSearch
  // Preserve exact JSON source key order in the right tree (preventing JS Object.keys numeric-key hoisting
  // from breaking both visual correspondence and scroll alignment).
  const treeKeyOrder = useMemo(() => {
    if (layout === 'code' || !parsed.ok || !isParseCurrent || rawText.length > 512_000) return undefined
    return getJsonSourceKeyOrder(readSourceRanges())
  }, [layout, parsed.ok, isParseCurrent, rawText, readSourceRanges])
  const treeMatchIndex = useMemo(() => treeParsed && layout !== 'code'
    ? getJsonTreeMatches(treeParsed.value, deferredTreeSearch, treeKeyOrder)
    : undefined, [treeParsed, deferredTreeSearch, layout, treeKeyOrder])
  const treeMatchIds = useMemo(() => [...(treeMatchIndex?.matchIds ?? [])], [treeMatchIndex])
  const activeTreeMatchIndex = treeMatchIds.indexOf(selectedNodeId)
  const treeData = useMemo(() => {
    if (!treeParsed || layout === 'code') {
      return { rows: [] as VisibleJsonTreeRow[], totalMatches: 0, hasMore: false, hasPrevious: false, startIndex: 0 }
    }
    return buildVisibleTreeRows(treeParsed.value, collapsedIds, deferredTreeSearch, filterMatchesOnly,
      TREE_RENDER_PAGE_SIZE, treePageTarget ?? undefined, treePageStart, treeMatchIndex, searchCollapsedIds, treeKeyOrder)
  }, [treeParsed, collapsedIds, deferredTreeSearch, filterMatchesOnly, layout, treePageTarget, treePageStart, treeMatchIndex, searchCollapsedIds, treeKeyOrder])

  const selectedRow = useMemo(() => {
    if (treeData.rows.length === 0) return null
    return treeData.rows.find((r) => r.id === selectedNodeId) ?? null
  }, [treeData.rows, selectedNodeId])

  const revealSourceForNode = useCallback((id: string, enterSplit = false) => {
    if (layout === 'tree' && !enterSplit) return
    const ranges = readSourceRanges()
    const source = ranges?.get(id)
    if (!source) return
    const { from, to, keyFrom, keyTo } = source
    const container = rawText[from] === '{' || rawText[from] === '['
    const needle = treeSearch.trim()
    let range: JsonTextMatch = { from, to: container ? from + 1 : to }
    if (needle && !container) {
      const match = findJsonTextMatches(rawText.slice(from, to), needle, false, 1)[0]
      if (match) range = { from: from + match.from, to: from + match.to }
      else if (keyFrom !== undefined && keyTo !== undefined) range = { from: keyFrom, to: keyTo }
    } else if (keyFrom !== undefined && keyTo !== undefined) {
      range = { from: keyFrom, to: keyTo }
    }
    if (layout === 'tree') setLayout('split')
    setLinkedSource({ text: rawText, tabId: activeTabId, range })
    setSourceReveal({ range, focus: false })
  }, [layout, readSourceRanges, rawText, treeSearch, activeTabId])

  const jumpToTreeMatch = useCallback((index: number) => {
    if (!treeSearchReady || !treeMatchIds.length) return
    const wrapped = ((index % treeMatchIds.length) + treeMatchIds.length) % treeMatchIds.length
    const id = treeMatchIds[wrapped]
    setSearchCollapsedIds((prev) => {
      if (prev.size === 0) return prev
      const ranges = readSourceRanges()
      if (!ranges?.has(id)) return new Set()
      const next = new Set(prev)
      let changed = false
      for (let parentId = ranges.get(id)?.parentId; parentId; parentId = ranges.get(parentId)?.parentId) {
        if (next.delete(parentId)) changed = true
      }
      return changed ? next : prev
    })
    setSelectedNodeId(id)
    if (!treeData.rows.some((row) => row.id === id)) {
      setTreePageStart(treeData.startIndex)
      setTreePageTarget(id)
    }
    setTreeTargetId(id)
    revealSourceForNode(id)
  }, [treeSearchReady, treeMatchIds, readSourceRanges, setSelectedNodeId, revealSourceForNode, treeData.rows, treeData.startIndex])

  const previousTreeSearch = useRef('')
  useEffect(() => {
    if (!treeSearchReady || layout === 'code') return
    const key = `${activeTabId}\u0000${treeSearch}`
    if (previousTreeSearch.current === key) return
    previousTreeSearch.current = key
    if (treeMatchIds.length) jumpToTreeMatch(0)
  }, [activeTabId, treeSearch, treeSearchReady, treeMatchIds, layout, jumpToTreeMatch])

  useEffect(() => {
    if (!treeTargetId) return
    const scroller = treeScrollRef.current
    if (!scroller) return
    const row = Array.from(scroller.querySelectorAll<HTMLElement>('[data-json-node-id]'))
      .find((element) => element.dataset.jsonNodeId === treeTargetId)
    if (!row) return
    const frame = requestAnimationFrame(() => {
      const view = scroller.getBoundingClientRect()
      const bounds = row.getBoundingClientRect()
      if (bounds.top < view.top || bounds.bottom > view.bottom) {
        suppressScrollSync(260)
        scroller.scrollTop += bounds.top - view.top - (scroller.clientHeight - bounds.height) / 2
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [treeTargetId, treeData.rows, suppressScrollSync])

  // Invalidate cached scroll anchors whenever tree layout, wrapping, or pane width changes.
  useEffect(() => {
    scrollAnchorCacheRef.current = null
  }, [treeData.rows, wrapLines, layout, splitRatio, activeTabId])

  const getScrollAnchors = useCallback(
    (leftMax: number, rightMax: number): JsonScrollAnchor[] => {
      const cached = scrollAnchorCacheRef.current
      if (cached && cached.leftMax === leftMax && cached.rightMax === rightMax) {
        return cached.anchors
      }
      const editor = sourceEditorRef.current
      const scroller = treeScrollRef.current
      const ranges = readSourceRanges()
      const points: JsonScrollAnchor[] = []
      if (editor && scroller && ranges && treeData.rows.length > 0) {
        const scrollerRect = scroller.getBoundingClientRect()
        const scrollTop = scroller.scrollTop
        const rightPadTop = parseFloat(window.getComputedStyle(scroller).paddingTop) || 0
        const hasCr = rawText.includes('\r')
        let crCount = 0
        let crCursor = 0
        const toEditorOffset = (rawOffset: number): number => {
          if (!hasCr) return rawOffset
          if (rawOffset < crCursor) {
            crCount = 0
            crCursor = 0
          }
          while (crCursor < rawOffset && crCursor < rawText.length) {
            if (rawText.charCodeAt(crCursor) === 13) crCount++
            crCursor++
          }
          return rawOffset - crCount
        }
        const rowEls = scroller.querySelectorAll<HTMLElement>('[data-json-node-id]')
        for (let i = 0; i < rowEls.length; i++) {
          const el = rowEls[i]
          const nodeId = el.dataset.jsonNodeId
          if (!nodeId) continue
          const src = ranges.get(nodeId)
          if (!src) continue
          const leftTop = editor.getOffsetTop(toEditorOffset(src.keyFrom ?? src.from))
          if (leftTop === null) continue
          const rightTop = Math.max(0, el.getBoundingClientRect().top - scrollerRect.top + scrollTop - rightPadTop)
          points.push({ left: leftTop, right: rightTop })
        }
      }
      const anchors = buildMonotonicScrollAnchors(points, {
        includeStart: !treeData.hasPrevious,
        includeEnd: !treeData.hasMore,
        leftMax,
        rightMax
      })
      scrollAnchorCacheRef.current = { leftMax, rightMax, anchors }
      return anchors
    },
    [rawText, readSourceRanges, treeData.rows, treeData.hasPrevious, treeData.hasMore]
  )

  const runScrollSync = useCallback(
    (driver: 'left' | 'right') => {
      if (!syncScroll || layout !== 'split' || !parsed.ok || !isParseCurrent || treeSearch.trim()) return
      const editor = sourceEditorRef.current
      const rightEl = treeScrollRef.current
      if (!editor || !rightEl) return
      const leftMetrics = editor.getScrollMetrics()
      if (!leftMetrics) return

      const leftMax = Math.max(0, leftMetrics.scrollHeight - leftMetrics.clientHeight)
      const rightMax = Math.max(0, rightEl.scrollHeight - rightEl.clientHeight)
      if (leftMax <= 0 || rightMax <= 0) return

      const anchors = getScrollAnchors(leftMax, rightMax)
      if (anchors.length === 0) return

      const sync = scrollSyncRef.current
      if (driver === 'left') {
        const mapped = mapScrollAnchorPosition(anchors, 'left', leftMetrics.scrollTop)
        if (mapped === null) return
        const targetTop = Math.max(0, Math.min(rightMax, mapped))
        if (Math.abs(targetTop - rightEl.scrollTop) < 0.75) return
        rightEl.scrollTop = targetTop
        sync.lastRightWritten = rightEl.scrollTop
      } else {
        const mapped = mapScrollAnchorPosition(anchors, 'right', rightEl.scrollTop)
        if (mapped === null) return
        const targetTop = Math.max(0, Math.min(leftMax, mapped))
        if (Math.abs(targetTop - leftMetrics.scrollTop) < 0.75) return
        editor.setScrollTop(targetTop)
        const after = editor.getScrollMetrics()
        sync.lastLeftWritten = after ? after.scrollTop : targetTop
      }
    },
    [syncScroll, layout, parsed.ok, isParseCurrent, treeSearch, getScrollAnchors]
  )

  const markScrollDriverIntent = useCallback((side: 'left' | 'right', kind: 'wheel' | 'pointer') => {
    const sync = scrollSyncRef.current
    if (kind === 'wheel') sync.suppressUntil = 0
    if (sync.driver && sync.driver !== side) {
      sync.driver = null
      sync.pendingDriver = null
      if (sync.rafId !== null) {
        cancelAnimationFrame(sync.rafId)
        sync.rafId = null
      }
    }
    if (side === 'left') sync.lastLeftWritten = null
    else sync.lastRightWritten = null
  }, [])

  const scheduleScrollSync = useCallback(
    (side: 'left' | 'right') => {
      if (!syncScroll || layout !== 'split' || !parsed.ok || !isParseCurrent || treeSearch.trim()) return
      const sync = scrollSyncRef.current
      if (performance.now() < sync.suppressUntil) return
      if (sync.driver && sync.driver !== side) return

      if (side === 'left' && sync.lastLeftWritten !== null) {
        const cur = sourceEditorRef.current?.getScrollMetrics()?.scrollTop
        const written = sync.lastLeftWritten
        sync.lastLeftWritten = null
        if (cur !== undefined && Math.abs(cur - written) <= 1.5) return
      }
      if (side === 'right' && sync.lastRightWritten !== null) {
        const cur = treeScrollRef.current?.scrollTop
        const written = sync.lastRightWritten
        sync.lastRightWritten = null
        if (cur !== undefined && Math.abs(cur - written) <= 1.5) return
      }

      sync.driver = side
      if (sync.releaseTimer !== null) window.clearTimeout(sync.releaseTimer)
      sync.releaseTimer = window.setTimeout(() => {
        sync.driver = null
        sync.releaseTimer = null
        sync.lastLeftWritten = null
        sync.lastRightWritten = null
      }, 150)

      sync.pendingDriver = side
      if (sync.rafId !== null) return
      sync.rafId = requestAnimationFrame(() => {
        sync.rafId = null
        const activeDriver = sync.pendingDriver
        sync.pendingDriver = null
        if (activeDriver) runScrollSync(activeDriver)
      })
    },
    [syncScroll, layout, parsed.ok, isParseCurrent, treeSearch, runScrollSync]
  )

  const handleLeftScroll = useCallback(() => scheduleScrollSync('left'), [scheduleScrollSync])
  const handleLeftScrollIntent = useCallback(
    (kind: 'wheel' | 'pointer') => markScrollDriverIntent('left', kind),
    [markScrollDriverIntent]
  )
  const handleRightScroll = useCallback(() => scheduleScrollSync('right'), [scheduleScrollSync])
  const handleRightWheelIntent = useCallback(
    () => markScrollDriverIntent('right', 'wheel'),
    [markScrollDriverIntent]
  )
  const handleRightPointerIntent = useCallback(
    () => markScrollDriverIntent('right', 'pointer'),
    [markScrollDriverIntent]
  )

  useEffect(() => () => {
    const sync = scrollSyncRef.current
    if (sync.rafId !== null) cancelAnimationFrame(sync.rafId)
    if (sync.releaseTimer !== null) window.clearTimeout(sync.releaseTimer)
  }, [])

  const updateTreeSearch = useCallback((query: string) => {
    setTreePageStart(0)
    setTreePageTarget(null)
    setTreeTargetId(null)
    if (!treeSearch.trim() && query.trim()) setFilterMatchesOnly(true)
    setTreeSearch(query)
  }, [treeSearch, setFilterMatchesOnly, setTreeSearch])

  const changeTreePage = (direction: -1 | 1) => {
    suppressScrollSync(220)
    setTreePageTarget(null)
    setTreeTargetId(null)
    setTreePageStart(Math.max(0, treeData.startIndex + direction * TREE_RENDER_PAGE_SIZE))
    treeScrollRef.current?.scrollTo({ top: 0 })
  }

  useEffect(() => {
    if (!open) return
    const handleMatchKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return
      if (isConfirmDialogOpen() || hasOpenPortalMenu() || isPageGuideTourOpen() || isHotkeyRecordingActive()) return
      if (event.key === 'Escape' && sourceFindOpen &&
          (sourceFindInputRef.current === document.activeElement || document.activeElement?.closest('.mv-json-source-editor'))) {
        event.preventDefault()
        event.stopPropagation()
        closeSourceFind()
        return
      }
      const nextMatch = event.key === 'F3' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'g')
      const treeFocused = layout === 'tree' || treeFindInputRef.current === document.activeElement ||
        Boolean(treeScrollRef.current?.contains(document.activeElement))
      const openFind = (event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'f'
      if (openFind) {
        event.preventDefault()
        event.stopPropagation()
        if (treeFocused) {
          treeFindInputRef.current?.focus()
          treeFindInputRef.current?.select()
        } else {
          openSourceFind()
        }
        return
      }
      if (!nextMatch) return
      event.preventDefault()
      event.stopPropagation()
      const delta = event.shiftKey ? -1 : 1
      if (treeFocused) {
        if (treeMatchIds.length) jumpToTreeMatch(activeTreeMatchIndex < 0 ? (delta < 0 ? -1 : 0) : activeTreeMatchIndex + delta)
        else treeFindInputRef.current?.focus()
      } else if (sourceFindOpen) {
        jumpToSourceMatch(sourceFindIdx < 0 ? (delta < 0 ? -1 : 0) : sourceFindIdx + delta)
      } else {
        openSourceFind()
      }
    }
    window.addEventListener('keydown', handleMatchKey, true)
    return () => window.removeEventListener('keydown', handleMatchKey, true)
  }, [open, layout, sourceFindOpen, sourceFindIdx, activeTreeMatchIndex, treeMatchIds.length, jumpToTreeMatch, jumpToSourceMatch, openSourceFind, closeSourceFind])

  const lineCount = useMemo(() => {
    if (!rawText) return 1
    let count = 1
    for (let i = 0; i < rawText.length; i++) {
      if (rawText.charCodeAt(i) === 10) count++
    }
    return count
  }, [rawText])

  const pushAndSetText = useCallback(
    (next: string, collapseIfHuge = false) => {
      let autoCollapsed: string[] | null = null
      if (collapseIfHuge) {
        const diag = parseJsonWithDiagnostics(next)
        if (diag.ok && diag.stats.nodeCount > 260) {
          autoCollapsed = Array.from(collectCollapsibleIdsByDepth(diag.value, 2))
        }
      }
      updateActiveTab((tab) => {
        if (tab.rawText === next) {
          return autoCollapsed ? { ...tab, collapsedIds: autoCollapsed } : tab
        }
        // Cap per-tab undo history to both 24 entries AND 4 MB total chars so multi-tab sessions never bloat heap
        const nextHistory = [...tab.history.slice(-23), tab.rawText]
        let totalChars = 0
        let keepFrom = nextHistory.length - 1
        while (keepFrom >= 0) {
          totalChars += nextHistory[keepFrom].length
          if (keepFrom < nextHistory.length - 1 && totalChars > 4 * 1024 * 1024) {
            keepFrom++
            break
          }
          keepFrom--
        }
        const trimmedHistory = keepFrom > 0 ? nextHistory.slice(keepFrom) : nextHistory
        return {
          ...tab,
          rawText: next,
          history: trimmedHistory,
          collapsedIds: autoCollapsed ?? tab.collapsedIds
        }
      })
    },
    [updateActiveTab]
  )

  const handleUndo = useCallback(() => {
    updateActiveTab((tab) => {
      if (tab.history.length === 0) return tab
      const last = tab.history[tab.history.length - 1]
      return {
        ...tab,
        rawText: last,
        history: tab.history.slice(0, -1)
      }
    })
  }, [updateActiveTab])

  const handleFormat = useCallback(
    (opts?: { sortKeys?: boolean; indentOverride?: JsonIndent }) => {
      const targetIndent = opts?.indentOverride ?? indent
      const res = formatJson(rawText, targetIndent, { sortKeys: opts?.sortKeys })
      if (!res.ok) {
        setErrorDelayElapsed(true)
        notify(`JSON 语法错误（第 ${res.line} 行第 ${res.column} 列）：${res.error}`, 'error')
        return
      }
      pushAndSetText(res.text, true)
    },
    [rawText, indent, pushAndSetText, notify]
  )
  handleFormatRef.current = () => handleFormat()

  const handleMinify = useCallback(() => {
    const res = minifyJson(rawText)
    if (!res.ok) {
      setErrorDelayElapsed(true)
      notify(`无法压缩（第 ${res.line} 行第 ${res.column} 列）：${res.error}`, 'error')
      return
    }
    pushAndSetText(res.text)
  }, [rawText, pushAndSetText, notify])

  const handleRepair = useCallback(() => {
    const res = repairRelaxedJson(rawText, indent)
    if (!res.ok) {
      notify(`智能修复未通过：${res.error}`, 'error')
      return
    }
    pushAndSetText(res.text, true)
    const detail = res.fixes.length > 0 ? `（${res.fixes.join('、')}）` : ''
    notify(`已智能修复并格式化${detail}`, 'success')
  }, [rawText, indent, pushAndSetText, notify])

  const handleUnescape = useCallback(() => {
    const res = unescapeJsonString(rawText, indent)
    if (!res.ok) {
      notify(res.error, 'info')
      return
    }
    const diag = parseJsonWithDiagnostics(res.text)
    pushAndSetText(res.text, true)
    if (!diag.ok || diag.stats.nodeCount <= 260) {
      setCollapsedIds(new Set())
    }
  }, [rawText, indent, pushAndSetText, setCollapsedIds, notify])

  const handleEscape = useCallback(() => {
    if (!rawText.trim()) return
    // Minify valid JSON before escaping so the escaped string is clean and compact
    const min = minifyJson(rawText)
    const source = min.ok ? min.text : rawText
    pushAndSetText(escapeJsonString(source))
  }, [rawText, pushAndSetText])

  const handleUnicodeDecode = useCallback(() => {
    if (!rawText.trim()) return
    const decoded = unicodeDecodeJson(rawText)
    if (decoded === rawText) {
      notify('未发现 \\uXXXX Unicode 转义序列', 'info')
      return
    }
    pushAndSetText(decoded)
  }, [rawText, pushAndSetText, notify])

  const handleDedupeArrays = useCallback(() => {
    if (!rawText.trim()) return
    const res = dedupeJsonArrays(rawText, indent)
    if (!res.ok) {
      notify(res.error, 'error')
      return
    }
    if (res.removedCount === 0) {
      notify('未发现重复数组项', 'info')
      return
    }
    pushAndSetText(res.text, true)
    notify(`已移除 ${res.removedCount} 条重复数组项`, 'success')
  }, [rawText, indent, pushAndSetText, notify])

  const handlePasteFromClipboard = useCallback(async () => {
    try {
      const clip = await readTextFromClipboard()
      if (!clip.trim()) {
        notify('剪贴板为空', 'info')
        return
      }
      const formatted = formatJson(clip, indent)
      if (formatted.ok) {
        pushAndSetText(formatted.text, true)
        return
      }
      const repaired = repairRelaxedJson(clip, indent)
      if (repaired.ok) {
        pushAndSetText(repaired.text, true)
        notify('已粘贴并智能修复为标准 JSON', 'success')
        return
      }
      immediateErrorRef.current = true
      pushAndSetText(clip)
      notify('已粘贴内容（存在语法错误，请检查标红行）', 'info')
    } catch {
      notify(`读取剪贴板失败，请直接在左侧按 ${formatShortcut('Mod+V')} 粘贴`, 'error')
    }
  }, [indent, pushAndSetText, notify])

  const handleCopyText = useCallback(
    async (text: string, label: string, idKey?: string) => {
      try {
        const ok = await copyTextToClipboard(text)
        if (!ok) {
          notify('复制失败', 'error')
          return
        }
        if (idKey) {
          flashCopied(idKey)
        } else {
          notify(`已复制${label}`, 'success')
        }
      } catch {
        notify('复制失败', 'error')
      }
    },
    [flashCopied, notify]
  )

  const jumpToErrorLine = useCallback(() => {
    if (parsed.ok) return
    if (layout === 'tree') setLayout('split')
    const pos = Math.max(0, Math.min(parsed.offset, rawText.length))
    setSourceReveal({ range: { from: pos, to: Math.min(rawText.length, pos + 1) }, focus: true })
  }, [parsed, layout, rawText.length])

  const applyTreeMutation = useCallback(
    (nextRoot: unknown) => {
      if (!isParseCurrent) {
        notify('正在更新节点树，请稍后再编辑', 'info')
        return
      }
      const nextText = JSON.stringify(nextRoot, null, getIndentString(indent))
      pushAndSetText(nextText)
    },
    [indent, pushAndSetText, notify, isParseCurrent]
  )

  const toggleNodeCollapse = useCallback(
    (id: string, currentlyExpanded?: boolean) => {
      setTreeTargetId(null)
      setTreePageTarget(null)
      if (deferredTreeSearch.trim() && treeMatchIndex?.ancestorIds.has(id)) {
        setSearchCollapsedIds((prev) => {
          const next = new Set(prev)
          const shouldCollapse = currentlyExpanded ?? !next.has(id)
          if (shouldCollapse) next.add(id)
          else next.delete(id)
          return next
        })
        return
      }
      setCollapsedIds((prev) => {
        const next = new Set(prev)
        const shouldCollapse = currentlyExpanded ?? !next.has(id)
        if (shouldCollapse) next.add(id)
        else next.delete(id)
        return next
      })
    },
    [deferredTreeSearch, treeMatchIndex, setCollapsedIds]
  )

  const handleExpandDepth = useCallback(
    (maxDepth: number | 'all') => {
      if (!parsed.ok) return
      setTreeTargetId(null)
      setTreePageTarget(null)
      if (maxDepth === 'all') {
        setSearchCollapsedIds((prev) => (prev.size === 0 ? prev : new Set()))
        setCollapsedIds(new Set())
      } else {
        const next = collectCollapsibleIdsByDepth(parsed.value, maxDepth)
        setCollapsedIds(next)
        setSearchCollapsedIds(deferredTreeSearch.trim() ? new Set(next) : new Set())
      }
    },
    [parsed, deferredTreeSearch, setCollapsedIds]
  )

  const commitInlineEdit = useCallback(() => {
    if (!editingNode || !parsed.ok) return
    const nextVal =
      editingNode.originalType === 'string'
        ? editingNode.draft
        : parseTypedInputValue(editingNode.draft)
    const nextRoot = setValueAtPath(parsed.value, editingNode.path, nextVal)
    setEditingNode(null)
    applyTreeMutation(nextRoot)
  }, [editingNode, parsed, applyTreeMutation])

  const commitAddChild = useCallback(() => {
    if (!addingChild || !parsed.ok) return
    const parsedVal = parseTypedInputValue(addingChild.valueDraft)
    const nextRoot = addChildAtPath(
      parsed.value,
      addingChild.parentPath,
      addingChild.isArray ? null : addingChild.keyDraft,
      parsedVal
    )
    setCollapsedIds((prev) => {
      if (!prev.has(addingChild.parentId)) return prev
      const next = new Set(prev)
      next.delete(addingChild.parentId)
      return next
    })
    setAddingChild(null)
    applyTreeMutation(nextRoot)
  }, [addingChild, parsed, applyTreeMutation])

  const handleExpandNestedJsonNode = useCallback(
    (row: VisibleJsonTreeRow) => {
      if (!parsed.ok || typeof row.value !== 'string') return
      try {
        const inner = JSON.parse(row.value)
        const nextRoot = setValueAtPath(parsed.value, row.path, inner)
        setCollapsedIds((prev) => {
          const next = new Set(prev)
          next.delete(row.id)
          return next
        })
        applyTreeMutation(nextRoot)
      } catch {
        notify('内嵌 JSON 解析失败', 'error')
      }
    },
    [parsed, applyTreeMutation, notify]
  )

  const handleInsertIntoCurrentNote = useCallback(async () => {
    if (!onInsertToNote || !rawText.trim()) return
    const formatted = formatJson(rawText, indent)
    const body = formatted.ok ? formatted.text : rawText.trim()
    const ok = await onInsertToNote(`\n\`\`\`json\n${body}\n\`\`\`\n`)
    if (!standalone && ok !== false) onClose()
  }, [onInsertToNote, rawText, indent, onClose, standalone])

  const handleSaveAsNewNote = useCallback(async () => {
    if (!onCreateNoteWithJson || !rawText.trim()) return
    const formatted = formatJson(rawText, indent)
    const body = formatted.ok ? formatted.text : rawText.trim()
    const now = new Date()
    const stamp = `${now.getMonth() + 1}-${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const isDefaultTitle = /^JSON\s+\d+$/.test(activeTab.title.trim())
    const noteTitle = isDefaultTitle ? `JSON 片段 ${stamp}` : activeTab.title.trim()
    const ok = await onCreateNoteWithJson(noteTitle, `\`\`\`json\n${body}\n\`\`\`\n`)
    if (!standalone && ok !== false) onClose()
  }, [onCreateNoteWithJson, rawText, indent, activeTab.title, onClose, standalone])


  const headerExtra = (
    <div className="mv-json-heading-tools flex items-center gap-1.5 min-w-0">
      <PluginQuickSwitcher
        plugins={plugins}
        activeId="builtin.json-workbench"
        compact
        onSwitchPlugin={onSwitchPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
      />
      <SegmentedControl<WorkbenchLayout>
        size="sm"
        label="JSON 布局"
        value={layout}
        onChange={setLayout}
        options={[
          { value: 'split', label: '分栏' },
          { value: 'tree', label: '节点树' },
          { value: 'code', label: '源码' }
        ]}
      />
    </div>
  )

  return (
    <PluginSheet
      pluginId="builtin.json-workbench"
      onPrimary={() => handleFormat()}
      open={open}
      title="JSON 工具"
      icon={<Braces className="w-4 h-4 text-accent" strokeWidth={2} />}
      closeOnBackdrop={false}
      maximizable
      headerExtra={headerExtra}
      onClose={onClose}
    >
      {diskLoading ? (
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <p role="status" className="text-footnote text-secondary">正在读取大型 JSON 草稿…</p>
        </div>
      ) : (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        {/* Multi-Tab Workbench Strip */}
        <div className="shrink-0 min-h-[38px] px-3 border-b border-separator/70 bg-list/70 dark:bg-sidebar/60 flex items-center gap-1.5">
          <div className="min-w-0 flex-1 flex items-center gap-1">
            <div
              role="tablist"
              aria-label="JSON 页签"
              onWheel={(e) => {
                if (e.currentTarget.scrollWidth <= e.currentTarget.clientWidth) return
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.currentTarget.scrollLeft += e.deltaY
                }
              }}
              className="min-w-0 flex items-center gap-1 overflow-x-auto mv-thin-scroll py-1.5"
            >
              {tabs.map((tab, idx) => {
                const isActive = tab.id === activeTab.id
                const isRenaming = renamingTab?.id === tab.id
                const status = tabStatusById.get(tab.id) ?? 'empty'
                return (
                  <div
                    key={tab.id}
                    ref={isActive ? activeTabBtnRef : null}
                    role="tab"
                    tabIndex={0}
                    aria-selected={isActive}
                    onClick={() => handleSelectTab(tab.id)}
                    onDoubleClick={() => setRenamingTab({ id: tab.id, draft: tab.title })}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        e.preventDefault()
                        if (!tab.pinned) handleCloseTab(tab.id)
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setTabCtxMenu({ tab, index: idx, point: { x: e.clientX, y: e.clientY } })
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        handleSelectTab(tab.id)
                      }
                    }}
                    title={`${tab.title}${tab.pinned ? ' · 已固定' : ''}（双击重命名，右键更多操作）`}
                    className={`group shrink-0 max-w-[190px] h-7 pl-2.5 pr-1.5 rounded-md border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-window dark:bg-elevated border-separator/90 text-primary shadow-card font-medium'
                        : tab.pinned
                          ? 'bg-accent-soft/25 border-accent/25 text-primary hover:bg-accent-soft/40'
                          : 'bg-transparent border-transparent text-secondary hover:text-primary hover:bg-subtle/80'
                    }`}
                  >
                    {tab.pinned ? (
                      <Pin
                        aria-hidden="true"
                        className="w-2.5 h-2.5 shrink-0 text-accent fill-current"
                        strokeWidth={2}
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          status === 'valid'
                            ? 'bg-success'
                            : status === 'error'
                              ? 'bg-danger'
                              : 'bg-tertiary/50'
                        }`}
                      />
                    )}
                    {isRenaming ? (
                      <input
                        autoFocus
                        type="text"
                        value={renamingTab.draft}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          setRenamingTab((prev) =>
                            prev ? { ...prev, draft: e.target.value } : null
                          )
                        }
                        onBlur={commitRenameTab}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            e.stopPropagation()
                            commitRenameTab()
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            e.stopPropagation()
                            setRenamingTab(null)
                          }
                        }}
                        className="w-24 h-6 px-1.5 rounded-sm bg-window border border-accent text-footnote text-primary focus:outline-none select-text"
                      />
                    ) : (
                      <span className="truncate text-footnote">{tab.title}</span>
                    )}

                    {!isRenaming && (tab.pinned ? (
                      <IconButton
                        size="xs"
                        label={`取消固定页签 ${tab.title}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          handleTogglePinTab(tab.id)
                        }}
                        className="w-4 h-4 p-0 text-tertiary opacity-65 hover:opacity-100 hover:text-accent"
                      >
                        <PinOff className="w-3 h-3" strokeWidth={1.75} />
                      </IconButton>
                    ) : (tabs.length > 1 || tab.rawText.trim().length > 0) ? (
                      <TabCloseButton label={tabs.length > 1 ? `关闭页签 ${tab.title}` : '重置当前页签'} active={isActive} onClick={(event) => { event.stopPropagation(); handleCloseTab(tab.id) }} />
                    ) : null)}
                  </div>
                )
              })}
            </div>

            <Button variant="plain" size="sm"
              type="button"
              onClick={handleCreateTab}
              disabled={tabs.length >= MAX_JSON_WORKBENCH_TABS}
              title={`新建 JSON 页签 (${formatShortcut('Mod+T')})`}
              aria-label="新建 JSON 页签"
              className="shrink-0"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden sm:inline">新建</span>
            </Button>
          </div>

          {tabs.length > 1 && (
            <div className="shrink-0 pl-2 border-l border-separator/60 flex items-center gap-2 text-caption text-tertiary tabular-nums whitespace-nowrap">
              <span>{tabs.length} 个页签</span>
              <span className="mv-json-tab-shortcuts opacity-75">{formatShortcut('Mod+T')} 新建 · {formatShortcut('Mod+W')} 关闭</span>
            </div>
          )}
        </div>

        {/* Top Action Toolbar (Single-row crisp layout) */}
        <div className="mv-plugin-toolbar shrink-0 px-4 py-2 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button
              variant="primary"
              size="sm"
              data-guide-target="json-format"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={2} />}
              onClick={() => handleFormat()}
            >
              格式化
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleMinify}
            >
              压缩
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowDownAZ className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => handleFormat({ sortKeys: true })}
              title="按字段名递归字母排序（便于对比 Diff）"
            >
              排序
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleRepair}
              title="自动清理注释、尾逗号、单引号、未加引号的键名、代码围栏与转义字符串"
            >
              智能修复
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Filter className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={handleDedupeArrays}
              title="递归移除 JSON 数组中值完全相同的重复元素"
            >
              数组去重
            </Button>

            <Button
              ref={moreToolsBtnRef}
              variant="plain"
              size="sm"
              type="button"
              onClick={() => setMoreToolsOpen((v) => !v)}
              title="更多字符串转义与编码转换"
            >
              <span>更多转换</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-75" strokeWidth={1.75} />
            </Button>
            <PortalMenu
              open={moreToolsOpen}
              anchorEl={moreToolsBtnRef.current}
              align="left"
              widthClass="w-48"
              onClose={() => setMoreToolsOpen(false)}
            >
              <MenuItem
                icon={<Quote className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="去转义（还原 JSON）"
                onSelect={handleUnescape}
              />
              <MenuItem
                icon={<Quote className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="转义为字符串字面量"
                onSelect={handleEscape}
              />
              <MenuItem
                icon={<Languages className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="Unicode 解码（\uXXXX）"
                onSelect={handleUnicodeDecode}
              />
            </PortalMenu>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Indent Selector */}
            <div className="mv-control-track inline-flex items-center p-0.5 rounded-md text-caption">
              {([2, 4, 'tab'] as JsonIndent[]).map((opt) => (
                <Button variant="plain" size="sm"
                  key={String(opt)}
                  type="button"
                  onClick={() => {
                    setIndent(opt)
                    const formatted = formatJson(rawText, opt)
                    if (formatted.ok && formatted.text !== rawText) {
                      pushAndSetText(formatted.text)
                    }
                  }}
                  className={`h-6 px-2 rounded-sm font-medium transition-colors ${
                    indent === opt
                      ? 'bg-window dark:bg-elevated text-primary shadow-control'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  {opt === 'tab' ? 'Tab' : `${opt} 空格`}
                </Button>
              ))}
            </div>

            <IconButton label="撤销上一步操作" disabled={history.length === 0} onClick={handleUndo}>
              <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>

            <IconButton label="从剪贴板粘贴并格式化" onClick={() => void handlePasteFromClipboard()}>
              <ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>

            <IconButton
              label="复制 JSON"
              onClick={() => void handleCopyText(rawText, ' JSON', 'toolbar-copy')}
              disabled={!rawText.trim()}
            >
              {copiedId === 'toolbar-copy' ? (
                <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </IconButton>

            <Button
              variant="secondary"
              size="sm"
              disabled={!rawText.trim()}
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() =>
                void sendWorkbenchTextToAi({
                  sourcePluginId: 'builtin.json-workbench',
                  sourceLabel: `JSON · ${activeTab.title || '草稿'}`,
                  taskPreset: 'json-explain',
                  instruction:
                    '请解读下方 JSON 的数据结构与业务含义，以简洁表格说明核心字段用途，并指出可能的异常或缺失项。',
                  itemLabel: activeTab.title || 'JSON 内容',
                  text: rawText,
                  onToast
                })
              }
              title="将当前 JSON 送入 AI 助手分析结构或排查问题"
            >
              AI 解读
            </Button>


            {hasActiveNote && onInsertToNote && (
              <Button
                variant="secondary"
                size="sm"
                disabled={!rawText.trim()}
                icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={handleInsertIntoCurrentNote}
                title="以代码块形式插入到当前光标处"
              >
                插入笔记
              </Button>
            )}

            {(canCreateNote ?? hasActiveNote) && onCreateNoteWithJson && (
              <IconButton
                label="另存为新笔记"
                disabled={!rawText.trim()}
                onClick={handleSaveAsNewNote}
              >
                <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            )}

            <IconButton
              label="清空画布"
              danger
              disabled={!rawText.trim()}
              onClick={() => {
                pushAndSetText('')
                updateTreeSearch('')
                setEditingNode(null)
                setAddingChild(null)
              }}
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>

        {/* Contextual Smart Banner: Escaped JSON detection */}
        {isParseCurrent && parsed.ok && parsed.isEscapedJsonString && (
          <div className="shrink-0 px-4 py-2 border-b border-accent/20 bg-accent-soft/75 flex items-center justify-between gap-3 text-caption">
            <div className="flex items-center gap-2 text-primary">
              <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />
              <span>检测到转义 JSON，点击一键还原</span>
            </div>
            <Button variant="primary" size="sm" onClick={handleUnescape}>
              一键去转义
            </Button>
          </div>
        )}

        {/* Main Dual-Pane Workbench */}
        <div ref={splitContainerRef} className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Pane: Line-Numbered JSON Source Editor */}
          {layout !== 'tree' && (
            <div
              style={layout === 'split' ? { width: `${splitRatio}%` } : undefined}
              className={`mv-json-source-pane min-w-0 h-full flex flex-col bg-window ${
                layout === 'split' ? 'shrink-0' : 'flex-1'
              }`}
            >
              <div className="min-h-[49px] shrink-0 px-3 py-2 border-b border-separator/60 flex items-center justify-between gap-1.5 flex-wrap text-caption text-tertiary">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-secondary whitespace-nowrap shrink-0">JSON 源码</span>
                  {isParsingLarge ? (
                    <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-1.5 py-[1px] rounded-full bg-subtle text-secondary text-caption font-medium">
                      解析中…
                    </span>
                  ) : isParseCurrent && parsed.ok ? (
                    <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-1.5 py-[1px] rounded-full bg-success-soft text-success text-caption font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-success" />
                      有效
                    </span>
                  ) : showErrorDiagnostics ? (
                    <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-1.5 py-[1px] rounded-full bg-danger-soft text-danger text-caption font-medium">
                      语法错误
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <Button variant="plain" size="xs"
                    type="button"
                    onClick={sourceFindOpen ? closeSourceFind : openSourceFind}
                    title={`在源码中查找 (${formatShortcut('Mod+F')})`}
                    aria-label="在源码中查找"
                    aria-pressed={sourceFindOpen}
                    className={`px-1.5 rounded-md inline-flex items-center gap-1 text-caption transition-colors ${
                      sourceFindOpen
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-secondary hover:text-primary hover:bg-subtle'
                    }`}
                  >
                    <Search className="w-3 h-3" strokeWidth={2} />
                    <span className="mv-json-source-action-label">查找</span>
                  </Button>
                  <IconButton size="xs" label="定位到节点树" disabled={!parsed.ok || !isParseCurrent}
                    onClick={() => locateTreeFromSource()}>
                    <Crosshair className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                  <Button variant="plain" size="xs"
                    type="button"
                    onClick={() => setWrapLines((v) => !v)}
                    title={wrapLines ? '关闭自动换行' : '开启长行自动换行'}
                    aria-label={wrapLines ? '关闭自动换行' : '开启长行自动换行'}
                    className={`px-1.5 rounded-md inline-flex items-center gap-1 text-caption transition-colors ${
                      wrapLines
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-secondary hover:text-primary hover:bg-subtle'
                    }`}
                  >
                    <WrapText className="w-3 h-3" strokeWidth={2} />
                    <span className="mv-json-source-action-label">换行</span>
                  </Button>
                  {layout === 'split' && (
                    <Button variant="plain" size="xs"
                      type="button"
                      onClick={() => setSyncScroll((v) => !v)}
                      title={syncScroll ? '关闭左右联动滚动' : '开启左右联动滚动'}
                      aria-label={syncScroll ? '关闭左右联动滚动' : '开启左右联动滚动'}
                      aria-pressed={syncScroll}
                      className={`px-1.5 rounded-md inline-flex items-center gap-1 text-caption transition-colors ${
                        syncScroll
                          ? 'bg-accent-soft text-accent font-medium'
                          : 'text-secondary hover:text-primary hover:bg-subtle'
                      }`}
                    >
                      <Link2 className="w-3 h-3" strokeWidth={2} />
                      <span className="mv-json-source-action-label">联动</span>
                    </Button>
                  )}
                  <label className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 cursor-pointer text-caption text-secondary hover:text-primary">
                    <Checkbox

                      checked={autoFormatOnPaste}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setAutoFormatOnPaste(checked)
                        try {
                          localStorage.setItem('mv:jsonTool:autoFormatOnPaste', checked ? '1' : '0')
                        } catch {
                          // ignore
                        }
                      }}
                    />
                    <span>粘贴自动美化</span>
                  </label>
                  {!rawText.trim() && (
                    <Button variant="link" size="sm"
                      type="button"
                      onClick={() => pushAndSetText(SAMPLE_JSON)}
                    >
                      加载示例
                    </Button>
                  )}
                </div>
              </div>

              {/* Inline Source Quick Find Strip (⌘F) */}
              {sourceFindOpen && (
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-separator/60 bg-list/60 px-3 py-1.5 dark:bg-sidebar/50">
                  <div className="relative min-w-0 max-w-72 flex-[1_1_9rem]">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 w-3.5 h-3.5 -translate-y-1/2 text-tertiary"
                      strokeWidth={1.75} aria-hidden="true" />
                    <input
                      ref={sourceFindInputRef}
                      type="text"
                      aria-label="源码搜索"
                      value={sourceFindQuery}
                      onChange={(e) => setSourceFindQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          jumpToSourceMatch(sourceFindIdx < 0 ? (e.shiftKey ? -1 : 0) : sourceFindIdx + (e.shiftKey ? -1 : 1))
                        } else if (e.key === 'Escape') {
                          e.preventDefault()
                          e.stopPropagation()
                          closeSourceFind()
                        }
                      }}
                      placeholder="查找源码…"
                      className="block h-8 w-full rounded-md border border-separator/80 bg-window pl-7 pr-8 text-footnote text-primary placeholder:text-tertiary focus:border-accent focus:outline-none select-text"
                    />
                    <IconButton
                      size="xs"
                      label="关闭源码查找"
                      className="absolute right-1 top-1/2 -translate-y-1/2"
                      onClick={closeSourceFind}
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={2} />
                    </IconButton>
                  </div>
                  <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                    <Button variant="plain" size="xs" aria-label="区分大小写" pressed={sourceCaseSensitive}
                      title="区分大小写" onClick={() => { setSourceCaseSensitive((value) => !value); sourceFindInputRef.current?.focus() }}
                      className="px-1.5">
                      Aa
                    </Button>
                    <span role="status" aria-live="polite" className="min-w-7 shrink-0 whitespace-nowrap text-right font-mono text-caption text-tertiary tabular-nums">
                      {!sourceFindQuery ? '' : !sourceSearchReady ? '查找中…' : sourceFindMatches.length
                        ? `${Math.max(0, sourceFindIdx + 1)}/${sourceFindMatches.length}` : '无结果'}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <IconButton size="xs"
                        disabled={sourceFindMatches.length === 0}
                        onClick={() => { jumpToSourceMatch(sourceFindIdx < 0 ? -1 : sourceFindIdx - 1); sourceFindInputRef.current?.focus() }}
                        label="上一个源码匹配 (Shift+Enter)"
                      >
                        <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                      </IconButton>
                      <IconButton size="xs"
                        disabled={sourceFindMatches.length === 0}
                        onClick={() => { jumpToSourceMatch(sourceFindIdx + 1); sourceFindInputRef.current?.focus() }}
                        label="下一个源码匹配 (Enter)"
                      >
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                      </IconButton>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-0 relative flex flex-col overflow-hidden bg-[var(--mv-code-card-bg)]">
                <div className="flex-1 min-h-0 relative flex overflow-hidden">
                  <JsonSourceEditor
                    ref={sourceEditorRef}
                    tabId={activeTabId}
                    tabIds={tabIds}
                    value={rawText}
                    indent={indent}
                    wrapLines={wrapLines}
                    matches={sourceFindMatches}
                    activeMatch={sourceActiveMatch}
                    linkedRange={linkedSource?.tabId === activeTabId && linkedSource.text === rawText ? linkedSource.range : null}
                    errorLine={showErrorDiagnostics && !parsed.ok ? parsed.line : null}
                    onChange={setRawText}
                    onPasteAll={(text) => {
                      if (!autoFormatOnPaste) return false
                      const formatted = formatJson(text, indent)
                      if (formatted.ok) {
                        pushAndSetText(formatted.text, true)
                        return true
                      }
                      const repaired = repairRelaxedJson(text, indent)
                      if (repaired.ok) {
                        pushAndSetText(repaired.text, true)
                        notify('已粘贴并智能修复为标准 JSON', 'success')
                        return true
                      }
                      return false
                    }}
                    onFormat={handleFormat}
                    onScroll={handleLeftScroll}
                    onUserScrollIntent={handleLeftScrollIntent}
                  />
                </div>
                {showErrorDiagnostics && !parsed.ok && (
                  <div className="shrink-0 px-3 py-2 border-t border-danger/30 bg-danger-soft/80 flex items-center justify-between gap-2.5 text-caption">
                    <div className="flex items-center gap-2 min-w-0 text-primary">
                      <AlertCircle className="w-3.5 h-3.5 text-danger shrink-0" strokeWidth={2} />
                      <span className="font-semibold text-danger shrink-0 tabular-nums">
                        第 {parsed.line} 行，第 {parsed.column} 列
                      </span>
                      <span className="truncate text-secondary">{parsed.error}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button variant="secondary" size="xs" onClick={jumpToErrorLine}>
                        定位
                      </Button>
                      <Button variant="primary" size="xs" onClick={handleRepair}>
                        智能修复
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* Left Pane Live Status Strip */}
              <div className="mv-plugin-statusbar h-8 shrink-0 px-3 flex items-center justify-between gap-2 text-caption text-tertiary tabular-nums">
                {isParseCurrent && parsed.ok ? (
                  <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap">
                    <span>{parsed.stats.nodeCount.toLocaleString()} 个节点</span>
                    <div className="mv-json-source-details flex items-center gap-2.5">
                      <span className="opacity-45">·</span>
                      <span>最大深度 {parsed.stats.maxDepth} 层</span>
                      <span className="opacity-45">·</span>
                      <span>{lineCount.toLocaleString()} 行</span>
                      <span className="opacity-45">·</span>
                      <span>{formatByteSize(parsed.stats.byteSize)}</span>
                    </div>
                  </div>
                ) : (
                  <span>
                    {!rawText.trim()
                      ? '空白画布'
                      : isParsingLarge || !showErrorDiagnostics
                        ? '正在解析 JSON…'
                        : '等待修复语法错误…'}
                  </span>
                )}
                <span className="mv-json-source-shortcuts shrink-0 whitespace-nowrap opacity-75">{formatShortcut('Mod+F')} 查找 · {formatShortcut('Mod+Shift+F')} 格式化</span>
              </div>
            </div>
          )}

          {/* Draggable Split-Pane Divider */}
          {layout === 'split' && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动调整源码与节点树分栏宽度"
              title="拖动调整宽度（双击还原默认比例）"
              onMouseDown={(e) => {
                e.preventDefault()
                setDraggingSplit(true)
              }}
              onDoubleClick={() => {
                setSplitRatio(46)
                try {
                  localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '46')
                } catch {
                  // ignore
                }
              }}
              className="group relative w-[5px] -mx-[2px] shrink-0 cursor-col-resize z-sticky flex items-center justify-center"
            >
              <div
                className={`w-px h-full transition-colors ${
                  draggingSplit
                    ? 'w-[2px] bg-accent'
                    : 'bg-separator/75 group-hover:w-[2px] group-hover:bg-accent/70'
                }`}
              />
            </div>
          )}

          {/* Right Pane: Interactive Visual Node Tree */}
          {layout !== 'code' && (
            <div className="flex-1 min-w-0 h-full flex flex-col bg-window overflow-hidden">
              {/* Node Tree Controls Header */}
              <div className="flex shrink-0 flex-wrap items-start gap-x-3 gap-y-1.5 border-b border-separator/60 px-3 py-2">
                <div className="flex min-w-0 flex-[1_1_12rem] flex-wrap items-center gap-1.5">
                  <div className="relative min-w-0 max-w-56 flex-[1_1_10rem]">
                    <Search
                      className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      strokeWidth={1.75}
                    />
                    <input
                      ref={treeFindInputRef}
                      type="text"
                      aria-label="节点搜索"
                      value={treeSearch}
                      onChange={(e) => updateTreeSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          jumpToTreeMatch(activeTreeMatchIndex < 0 ? (e.shiftKey ? -1 : 0) : activeTreeMatchIndex + (e.shiftKey ? -1 : 1))
                        } else if (e.key === 'Escape' && treeSearch) {
                          e.preventDefault()
                          e.stopPropagation()
                          updateTreeSearch('')
                        }
                      }}
                      placeholder="搜索键、值或 $.路径…"
                      className="block h-8 w-full rounded-md border border-separator/70 bg-subtle/80 pl-7 pr-7 text-footnote text-primary placeholder:text-tertiary focus:border-accent/60 focus:bg-window focus:outline-none select-text transition-colors"
                    />
                    {treeSearch && (
                      <IconButton
                        size="xs"
                        label="清空节点搜索"
                        className="absolute right-1 top-1/2 -translate-y-1/2"
                        onClick={() => { updateTreeSearch(''); treeFindInputRef.current?.focus() }}
                      >
                        <X className="w-3 h-3" strokeWidth={2} />
                      </IconButton>
                    )}
                  </div>

                  {treeSearch.trim() && (
                    <div className="flex max-w-full flex-wrap items-center gap-1">
                      <span role="status" aria-live="polite" className="shrink-0 text-caption font-mono tabular-nums text-secondary whitespace-nowrap">
                        {!treeSearchReady ? '查找中…' : treeMatchIds.length ? `${activeTreeMatchIndex + 1}/${treeMatchIds.length}` : '无结果'}
                      </span>
                      <IconButton size="xs" label="上一个节点匹配 (Shift+Enter)" disabled={!treeSearchReady || !treeMatchIds.length}
                        onClick={() => { jumpToTreeMatch(activeTreeMatchIndex < 0 ? -1 : activeTreeMatchIndex - 1); treeFindInputRef.current?.focus() }}>
                        <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                      </IconButton>
                      <IconButton size="xs" label="下一个节点匹配 (Enter)" disabled={!treeSearchReady || !treeMatchIds.length}
                        onClick={() => { jumpToTreeMatch(activeTreeMatchIndex + 1); treeFindInputRef.current?.focus() }}>
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                      </IconButton>
                      <Button variant="secondary" size="xs" pressed={filterMatchesOnly}
                        onClick={() => { setTreePageStart(0); setFilterMatchesOnly((v) => !v) }}
                        title="仅显示匹配节点及其祖先路径"
                        className="transition-colors"
                      >
                        <Filter className="w-3 h-3" strokeWidth={2} />
                        <span>仅匹配</span>
                      </Button>
                    </div>
                  )}
                </div>

                <div role="group" aria-label="节点层级" className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
                  {/* Quick Depth Fold Pills */}
                  <div className="inline-flex items-center rounded-md bg-subtle/80 p-0.5 text-caption">
                    {[1, 2, 3].map((lvl) => (
                      <Button variant="plain" size="sm"
                        key={lvl}
                        type="button"
                        disabled={!parsed.ok}
                        onClick={() => handleExpandDepth(lvl)}
                        title={`展开到第 ${lvl} 级节点`}
                      >
                        {lvl}级
                      </Button>
                    ))}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton
                      label="展开全部节点"
                      disabled={!parsed.ok}
                      onClick={() => handleExpandDepth('all')}
                    >
                      <ChevronsUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton
                      label="折叠全部子节点"
                      disabled={!parsed.ok}
                      onClick={() => handleExpandDepth(1)}
                    >
                      <ChevronsDownUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                </div>
              </div>

              {/* Node-Level Example Insertion Preview & Confirmation Strip */}
              {nodeExampleTarget && nodeExampleTarget.tabId === activeTabId && (
                <div className="shrink-0 border-b border-accent/30 bg-accent-soft/40 px-3 py-2 space-y-1.5 font-sans text-caption">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-primary">把此节点作为示例插入</span>
                      <span className="px-1.5 py-0.5 rounded-sm bg-window border border-separator/70 text-secondary">
                        标签：{activeTab.title}
                      </span>
                      <code className="px-1.5 py-0.5 rounded-sm bg-window border border-separator/70 font-mono text-accent">
                        {nodeExampleTarget.jsonPath}
                      </code>
                    </div>
                    <IconButton size="xs" label="关闭示例预览" onClick={() => setNodeExampleTarget(null)}>
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                  {liveNodeExample?.ready ? (
                    <pre className="max-h-28 overflow-auto mv-thin-scroll rounded-md border border-separator/70 bg-window px-2.5 py-1.5 font-mono text-caption text-primary select-text">
                      {liveNodeExample.serialized}
                    </pre>
                  ) : (
                    <div className="rounded-md border border-warning/40 bg-warning-soft/60 px-2.5 py-1.5 text-warning">
                      {liveNodeExample?.reason || '节点树正在更新…'}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-tertiary truncate">
                      目标：{hasActiveNote ? (activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记') : '主窗口当前无解锁笔记（可先复制示例）'}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={!liveNodeExample?.ready}
                        icon={
                          copiedId === `example:${nodeExampleTarget.id}` ? (
                            <Check className="w-3 h-3 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3 h-3" strokeWidth={1.75} />
                          )
                        }
                        onClick={() => {
                          if (!liveNodeExample?.ready) return
                          void handleCopyText(liveNodeExample.markdown, '节点示例', `example:${nodeExampleTarget.id}`)
                        }}
                      >
                        {copiedId === `example:${nodeExampleTarget.id}` ? '已复制' : '复制示例'}
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={!hasActiveNote || !onInsertToNote || !liveNodeExample?.ready || insertingNodeExample}
                        title={
                          !liveNodeExample?.ready
                            ? liveNodeExample?.reason || '当前不可插入'
                            : hasActiveNote
                              ? `将 ${nodeExampleTarget.jsonPath} 作为示例插入${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`
                              : '请先在主窗口打开或解锁一篇笔记'
                        }
                        onClick={() => void handleInsertNodeExample()}
                      >
                        {insertingNodeExample
                          ? '插入中…'
                          : activeNoteTitle
                            ? `插入《${activeNoteTitle}》`
                            : '插入笔记'}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Scrollable Interactive Node Tree Canvas */}
              <div
                ref={treeScrollRef}
                onScroll={handleRightScroll}
                onWheel={handleRightWheelIntent}
                onPointerDown={handleRightPointerIntent}
                onTouchStart={handleRightWheelIntent}
                className="flex-1 min-h-0 overflow-auto mv-thin-scroll px-2.5 py-2 font-mono text-body"
                aria-label="JSON 节点列表"
              >
                {!rawText.trim() ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-3 font-sans">
                    <div className="w-11 h-11 rounded-xl bg-subtle flex items-center justify-center text-tertiary">
                      <Braces className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <div className="space-y-1">
                      <div className="text-body font-medium text-primary">等待 JSON 数据</div>
                      <div className="text-caption text-tertiary">
                        在左侧输入 JSON 生成节点树
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => void handlePasteFromClipboard()}
                      >
                        粘贴剪贴板
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => pushAndSetText(SAMPLE_JSON)}
                      >
                        加载示例
                      </Button>
                    </div>
                  </div>
                ) : !treeParsed && (isParsingLarge || (hasSyntaxError && !showErrorDiagnostics)) ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2 font-sans text-secondary">
                    <div className="text-body font-medium text-primary">
                      {isParsingLarge ? '正在解析大型 JSON…' : '正在校验 JSON…'}
                    </div>
                    <div className="text-caption text-tertiary">
                      {isParsingLarge ? '解析完成后自动更新节点树' : '继续输入或停顿片刻将自动更新'}
                    </div>
                  </div>
                ) : !treeParsed && !parsed.ok ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-3 font-sans">
                    <div className="w-11 h-11 rounded-xl bg-danger-soft flex items-center justify-center text-danger">
                      <AlertCircle className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <div className="space-y-1 max-w-md">
                      <div className="text-body font-medium text-primary">
                        JSON 解析失败（第 {parsed.line} 行，第 {parsed.column} 列）
                      </div>
                      <div className="text-caption text-secondary break-all">{parsed.error}</div>
                      {parsed.snippet && (
                        <code className="mt-2 block px-2.5 py-1.5 rounded-lg bg-subtle text-footnote font-mono text-danger truncate">
                          {parsed.snippet}
                        </code>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="primary" size="sm" onClick={handleRepair}>
                        尝试智能修复
                      </Button>
                      <Button variant="secondary" size="sm" onClick={jumpToErrorLine}>
                        定位到错误行
                      </Button>
                    </div>
                  </div>
                ) : treeData.rows.length === 0 && !treeData.hasPrevious ? (
                  <div className="py-12 text-center font-sans space-y-2">
                    <div className="text-footnote text-secondary">
                      未找到包含「{treeSearch}」的节点
                    </div>
                    <Button variant="link" size="xs"
                      type="button"
                      onClick={() => updateTreeSearch('')}
                    >
                      清除搜索条件
                    </Button>
                  </div>
                ) : (
                  <div className={`space-y-[1px] transition-opacity duration-150 ${isTreeStale ? 'opacity-60 pointer-events-none' : 'opacity-100'}`}>
                    {treeData.rows.map((row) => {
                      const isSelected = selectedRow?.id === row.id
                      const isEditing = editingNode?.id === row.id
                      const isAddingHere = addingChild?.parentId === row.id
                      const indentPx = row.depth * 18 + 6

                      return (
                        <React.Fragment key={row.id}>
                          <div
                            data-json-node-id={row.id}
                            data-json-node-match={row.isMatch || undefined}
                            data-json-node-active={isSelected || undefined}
                            onMouseDown={() => {
                              clearChevronPressHandled()
                            }}
                            onClick={() => {
                              if (chevronHandledPressRef.current) return
                              setSelectedNodeId(row.id)
                              setTreeTargetId(null)
                              revealSourceForNode(row.id)
                            }}
                            onDoubleClick={() => {
                              if (chevronHandledPressRef.current) return
                              if (row.isExpandable) {
                                toggleNodeCollapse(row.id, row.isExpanded)
                              } else if (row.type !== 'object' && row.type !== 'array') {
                                setEditingNode({
                                  id: row.id,
                                  path: row.path,
                                  originalType: row.type,
                                  draft:
                                    row.type === 'string'
                                      ? String(row.value)
                                      : JSON.stringify(row.value)
                                })
                              }
                            }}
                            style={{ paddingLeft: `${indentPx}px` }}
                            className={`mv-json-node group relative min-h-[28px] pr-2 py-[3px] rounded-md flex items-center gap-1.5 cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-accent-soft/90 ring-1 ring-accent/20'
                                : row.isMatch
                                  ? 'bg-subtle/60 hover:bg-subtle-hover'
                                  : 'hover:bg-subtle/75'
                            }`}
                          >
                            {/* Subtle depth tree indent guide */}
                            {row.depth > 0 && (
                              <span
                                aria-hidden="true"
                                style={{ left: `${indentPx - 10}px` }}
                                className="pointer-events-none absolute top-0 bottom-0 w-px bg-separator/60"
                              />
                            )}

                            {/* Expand / Collapse Chevron */}
                            {row.isExpandable ? (
                              <IconButton size="xs"
                                type="button"
                                nativeTooltip
                                aria-expanded={row.isExpanded}
                                label={row.isExpanded ? '折叠节点' : '展开节点'}
                                className="mv-json-chevron-btn w-7 h-7 -my-[2px] -mx-[2px]"
                                onMouseDown={(e) => {
                                  if (e.button !== 0) return
                                  if (!renamingTab) e.preventDefault()
                                  e.stopPropagation()
                                  markChevronPressHandled()
                                  toggleNodeCollapse(row.id, row.isExpanded)
                                }}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (chevronHandledPressRef.current) return
                                  toggleNodeCollapse(row.id, row.isExpanded)
                                }}
                                onDoubleClick={(e) => {
                                  e.stopPropagation()
                                }}
                              >
                                <ChevronRight
                                  data-open={row.isExpanded}
                                  className="w-3.5 h-3.5 mv-chevron"
                                  strokeWidth={2}
                                />
                              </IconButton>
                            ) : (
                              <span className="w-6 h-6 shrink-0 flex items-center justify-center">
                                <span className="w-1 h-1 rounded-full bg-separator-strong/80" />
                              </span>
                            )}

                            {/* Key or Array Index */}
                            {row.key === null ? (
                              <span className="text-caption font-sans font-semibold px-1.5 py-[1px] rounded-sm bg-subtle text-secondary shrink-0">
                                ROOT
                              </span>
                            ) : typeof row.key === 'number' ? (
                              <span className="text-caption text-tertiary px-1 rounded-sm bg-subtle/80 shrink-0 tabular-nums">
                                {highlightMatch(`[${row.key}]`, deferredTreeSearch, isSelected && row.isMatch)}
                              </span>
                            ) : (
                              <span title={row.key} className="text-primary font-medium shrink-0 max-w-[42%] truncate">
                                {highlightMatch(row.key, deferredTreeSearch, isSelected && row.isMatch, true)}
                                <span className="text-tertiary font-normal">:</span>
                              </span>
                            )}

                            {/* Value / Inline Editor / Container Badge */}
                            <div className={`flex-1 min-w-0 flex items-center gap-1.5 ${isEditing ? 'flex-wrap' : 'overflow-hidden'}`}>
                              {isEditing ? (
                                <div
                                  className="flex-1 min-w-[140px] flex flex-wrap items-center gap-1"
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    autoFocus
                                    type="text"
                                    value={editingNode.draft}
                                    onChange={(e) =>
                                      setEditingNode((prev) =>
                                        prev ? { ...prev, draft: e.target.value } : null
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                      if (e.key === 'Enter') {
                                        e.preventDefault()
                                        commitInlineEdit()
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        setEditingNode(null)
                                      }
                                    }}
                                    className="flex-1 min-w-0 h-6 px-2 rounded-md bg-window border border-accent text-footnote text-primary focus:outline-none select-text"
                                  />
                                  <Button variant="primary" size="xs"
                                    type="button"
                                    onClick={commitInlineEdit}
                                  >
                                    保存
                                  </Button>
                                  <Button variant="plain" size="xs"
                                    type="button"
                                    onClick={() => setEditingNode(null)}
                                  >
                                    取消
                                  </Button>
                                </div>
                              ) : row.type === 'object' ? (
                                <>
                                  <span className="text-caption text-accent/90 bg-accent-soft/75 px-1.5 py-[0.5px] rounded-sm shrink-0 tabular-nums">
                                    {`{${row.childCount}}`}
                                  </span>
                                  {row.previewText && (
                                    <span className="text-tertiary text-footnote truncate">
                                      {row.previewText}
                                    </span>
                                  )}
                                </>
                              ) : row.type === 'array' ? (
                                <>
                                  <span className="text-caption text-secondary bg-subtle px-1.5 py-[0.5px] rounded-sm shrink-0 tabular-nums">
                                    {`[${row.childCount}]`}
                                  </span>
                                  {row.previewText && (
                                    <span className="text-tertiary text-footnote truncate">
                                      {row.previewText}
                                    </span>
                                  )}
                                </>
                              ) : row.type === 'string' ? (
                                <>
                                  <span
                                    title={typeof row.value === 'string' && row.value.length <= 2000 ? row.value : '使用定位源码或复制节点值查看完整内容'}
                                    className="text-[var(--mv-hljs-string)] truncate select-text"
                                  >
                                    &quot;
                                    {highlightMatch(String(row.value), deferredTreeSearch, isSelected && row.isMatch, true)}
                                    &quot;
                                  </span>
                                  {row.hasNestedJsonString && (
                                    <Button variant="primary" size="xs"
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        handleExpandNestedJsonNode(row)
                                      }}
                                      onDoubleClick={(e) => e.stopPropagation()}
                                      title="此字符串内部是合法 JSON，点击原地解析为可展开节点"
                                      className="shrink-0"
                                    >
                                      解析 JSON
                                    </Button>
                                  )}
                                </>
                              ) : row.type === 'number' ? (
                                <span className="text-[var(--mv-hljs-number)] select-text">
                                  {highlightMatch(String(row.value), deferredTreeSearch, isSelected && row.isMatch)}
                                </span>
                              ) : row.type === 'boolean' ? (
                                <span className="text-[var(--mv-hljs-built-in)] font-semibold select-text">
                                  {highlightMatch(String(row.value), deferredTreeSearch, isSelected && row.isMatch)}
                                </span>
                              ) : (
                                <span className="text-tertiary italic select-text">{highlightMatch('null', deferredTreeSearch, isSelected && row.isMatch)}</span>
                              )}
                            </div>

                            {/* Hover Quick Node Actions */}
                            {!isEditing && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                                className="mv-json-node-actions absolute right-1 top-1/2 -translate-y-1/2 opacity-0 pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 flex items-center gap-0.5 font-sans transition-opacity"
                              >
                                <Button variant="plain" size="xs"
                                  type="button"
                                  title={`复制路径：${row.jsonPath}`}
                                  onClick={() =>
                                    void handleCopyText(row.jsonPath, ' JSONPath', `path:${row.id}`)
                                  }
                                  className="h-6 px-1.5 rounded-sm bg-window/90 dark:bg-elevated/90 border border-separator/70 text-caption text-secondary hover:text-accent hover:border-accent/40 transition-colors"
                                >
                                  {copiedId === `path:${row.id}` ? '已复制' : '路径'}
                                </Button>

                                <Button variant="secondary" size="xs"
                                  type="button"
                                  title="复制节点值"
                                  onClick={() => {
                                    const out =
                                      row.type === 'string'
                                        ? String(row.value)
                                        : JSON.stringify(row.value, null, getIndentString(indent))
                                    void handleCopyText(out, '节点值', `val:${row.id}`)
                                  }}
                                >
                                  {copiedId === `val:${row.id}` ? '已复制' : '复制'}
                                </Button>

                                <Button variant="secondary" size="xs"
                                  type="button"
                                  disabled={!canInsertNodeExample}
                                  title={
                                    canInsertNodeExample
                                      ? `把此节点（${row.jsonPath}）作为示例插入…`
                                      : 'JSON 存在语法错误或节点树更新中，暂不可用'
                                  }
                                  onClick={() =>
                                    setNodeExampleTarget({
                                      id: row.id,
                                      jsonPath: row.jsonPath,
                                      path: row.path,
                                      tabId: activeTab.id
                                    })
                                  }
                                >
                                  插为示例
                                </Button>

                                {(row.type === 'object' || row.type === 'array') && (
                                  <IconButton size="xs"
                                    type="button"
                                    nativeTooltip
                                    label={row.type === 'array' ? '追加数组项' : '新增字段'}
                                    onClick={() =>
                                      setAddingChild({
                                        parentId: row.id,
                                        parentPath: row.path,
                                        isArray: row.type === 'array',
                                        keyDraft: '',
                                        valueDraft: ''
                                      })
                                    }
                                  >
                                    <Plus className="w-3 h-3" strokeWidth={2} />
                                  </IconButton>
                                )}

                                {row.type !== 'object' && row.type !== 'array' && (
                                  <IconButton size="xs"
                                    type="button"
                                    nativeTooltip
                                    label="编辑节点值（或双击）"
                                    onClick={() =>
                                      setEditingNode({
                                        id: row.id,
                                        path: row.path,
                                        originalType: row.type,
                                        draft:
                                          row.type === 'string'
                                            ? String(row.value)
                                            : JSON.stringify(row.value)
                                      })
                                    }
                                  >
                                    <Pencil className="w-3 h-3" strokeWidth={2} />
                                  </IconButton>
                                )}

                                {row.path.length > 0 && (
                                  <Button variant="plain" size="xs"
                                    type="button"
                                    title="删除此节点"
                                    onClick={() => {
                                      if (!parsed.ok) return
                                      const nextRoot = deleteNodeAtPath(parsed.value, row.path)
                                      applyTreeMutation(nextRoot)
                                    }}
                                    className="!w-6 !h-6 !p-0 rounded-sm flex items-center justify-center text-tertiary hover:text-danger hover:bg-danger-soft transition-colors"
                                  >
                                    <Trash2 className="w-3 h-3" strokeWidth={2} />
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Inline Add Child Row */}
                          {isAddingHere && (
                            <div
                              style={{ paddingLeft: `${Math.min(indentPx + 22, 120)}px` }}
                              className="pr-2 py-1.5 flex flex-wrap items-center gap-1.5 font-sans bg-accent-soft/50 rounded-md"
                            >
                              {!addingChild.isArray && (
                                <input
                                  autoFocus
                                  type="text"
                                  placeholder="字段名 (Key)"
                                  value={addingChild.keyDraft}
                                  onChange={(e) =>
                                    setAddingChild((prev) =>
                                      prev ? { ...prev, keyDraft: e.target.value } : null
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                    if (e.key === 'Escape') {
                                      e.preventDefault()
                                      e.stopPropagation()
                                      setAddingChild(null)
                                    }
                                  }}
                                  className="w-28 min-w-[96px] h-6 px-2 rounded-md bg-window border border-separator-strong focus:border-accent text-caption font-mono text-primary focus:outline-none select-text"
                                />
                              )}
                              <input
                                autoFocus={addingChild.isArray}
                                type="text"
                                placeholder='输入值（自动识别类型）'
                                value={addingChild.valueDraft}
                                onChange={(e) =>
                                  setAddingChild((prev) =>
                                    prev ? { ...prev, valueDraft: e.target.value } : null
                                  )
                                }
                                onKeyDown={(e) => {
                                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    commitAddChild()
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    setAddingChild(null)
                                  }
                                }}
                                className="flex-1 min-w-[110px] h-6 px-2 rounded-md bg-window border border-separator-strong focus:border-accent text-caption font-mono text-primary focus:outline-none select-text"
                              />
                              <Button variant="primary" size="xs"
                                type="button"
                                onClick={commitAddChild}
                                className="shrink-0"
                              >
                                添加
                              </Button>
                              <Button variant="plain" size="xs"
                                type="button"
                                onClick={() => setAddingChild(null)}
                                className="shrink-0"
                              >
                                取消
                              </Button>
                            </div>
                          )}
                        </React.Fragment>
                      )
                    })}

                    {(treeData.hasMore || treeData.hasPrevious) && (
                      <div className="pt-2 pb-3 flex justify-center items-center gap-2 font-sans text-caption text-secondary">
                        <Button variant="secondary" size="sm" disabled={!treeData.hasPrevious} onClick={() => changeTreePage(-1)}>上一页</Button>
                        <span>节点 {treeData.startIndex + 1}–{treeData.startIndex + treeData.rows.length}</span>
                        <Button variant="secondary" size="sm" disabled={!treeData.hasMore} onClick={() => changeTreePage(1)}>下一页</Button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Selected Node Inspector Bar */}
              {selectedRow && (
                <div className="mv-plugin-statusbar h-8 shrink-0 px-3 flex items-center justify-between gap-2 text-caption">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-1.5 py-[1px] rounded-sm text-caption font-semibold shrink-0 ${
                        getTypeBadgeStyle(selectedRow.type).cls
                      }`}
                    >
                      {getTypeBadgeStyle(selectedRow.type).label}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(selectedRow.jsonPath, ' JSONPath', 'inspector-path')
                      }
                      title="点击复制 JSONPath"
                      className="font-mono text-footnote text-primary hover:text-accent truncate transition-colors inline-flex items-center gap-1.5 min-w-0"
                    >
                      <span className="truncate">
                        {highlightMatch(selectedRow.jsonPath, deferredTreeSearch, selectedRow.isMatch)}
                      </span>
                      {copiedId === 'inspector-path' && (
                        <span className="shrink-0 font-sans text-caption text-success font-medium">已复制</span>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <IconButton size="xs" label="定位到源码" onClick={() => revealSourceForNode(selectedRow.id, true)}>
                      <Crosshair className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                    <Button variant="plain" size="xs"
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          selectedRow.jsonPath,
                          ' JSONPath',
                          'inspector-path-btn'
                        )
                      }
                      className="h-6 px-2 rounded-md bg-window dark:bg-elevated border border-separator/75 text-caption text-secondary hover:text-primary transition-colors"
                    >
                      {copiedId === 'inspector-path-btn' ? '已复制 Path' : '复制 Path'}
                    </Button>
                    <Button variant="secondary" size="xs"
                      type="button"
                      onClick={() => {
                        const out =
                          selectedRow.type === 'string'
                            ? String(selectedRow.value)
                            : JSON.stringify(selectedRow.value, null, getIndentString(indent))
                        void handleCopyText(out, '节点值', 'inspector-val-btn')
                      }}
                    >
                      {copiedId === 'inspector-val-btn' ? '已复制值' : '复制节点值'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tab Right-Click Context Menu */}
        <PortalMenu
          open={Boolean(tabCtxMenu)}
          point={tabCtxMenu?.point ?? null}
          widthClass="w-44"
          onClose={() => setTabCtxMenu(null)}
        >
          {tabCtxMenu && (() => {
            const hasUnpinnedOther = tabs.some((t) => t.id !== tabCtxMenu.tab.id && !t.pinned)
            const hasUnpinnedRight = tabs.slice(tabCtxMenu.index + 1).some((t) => !t.pinned)
            return (
              <>
                <MenuItem
                  icon={
                    tabCtxMenu.tab.pinned
                      ? <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                      : <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                  }
                  label={tabCtxMenu.tab.pinned ? '取消固定页签' : '固定页签'}
                  onSelect={() => handleTogglePinTab(tabCtxMenu.tab.id)}
                />
                <MenuItem
                  icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="重命名页签"
                  onSelect={() => {
                    const target = tabCtxMenu.tab
                    setTabCtxMenu(null)
                    setRenamingTab({ id: target.id, draft: target.title })
                  }}
                />
                <MenuItem
                  icon={<CopyPlus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="复制页签"
                  disabled={tabs.length >= MAX_JSON_WORKBENCH_TABS}
                  onSelect={() => handleDuplicateTab(tabCtxMenu.tab.id)}
                />
                <MenuSeparator />
                <MenuItem
                  icon={<X className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label={
                    tabCtxMenu.tab.pinned
                      ? '已固定（取消固定后可关闭）'
                      : tabs.length > 1
                        ? '关闭当前页签'
                        : '清空并重置页签'
                  }
                  disabled={Boolean(tabCtxMenu.tab.pinned)}
                  shortcut={!tabCtxMenu.tab.pinned && tabs.length > 1 ? 'Mod+W' : undefined}
                  onSelect={() => handleCloseTab(tabCtxMenu.tab.id)}
                />
                {hasUnpinnedOther && (
                  <MenuItem
                    label="关闭其他页签"
                    onSelect={() => handleCloseOtherTabs(tabCtxMenu.tab.id)}
                  />
                )}
                {hasUnpinnedRight && (
                  <MenuItem
                    label="关闭右侧页签"
                    onSelect={() => handleCloseRightTabs(tabCtxMenu.tab.id)}
                  />
                )}
              </>
            )
          })()}
        </PortalMenu>
      </div>
      )}
    </PluginSheet>
  )
}
