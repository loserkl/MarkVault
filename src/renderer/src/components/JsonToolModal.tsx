import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  FilePlus2,
  FileText,
  Filter,
  Languages,
  Maximize2,
  Minimize2,
  Pencil,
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
import { Button, IconButton, MenuItem, MenuSeparator, PortalMenu, SegmentedControl, Sheet } from '../ui'
import { PLUGIN_SHEET_MAX_KEY, PluginQuickSwitcher } from './PluginQuickSwitcher'
import {
  addChildAtPath,
  buildVisibleTreeRows,
  closeJsonTab,
  closeOtherJsonTabs,
  closeRightJsonTabs,
  collectCollapsibleIdsByDepth,
  createJsonTab,
  deleteNodeAtPath,
  duplicateJsonTab,
  escapeJsonString,
  formatByteSize,
  formatJson,
  getIndentString,
  getQuickJsonStatus,
  hydrateJsonTabs,
  MAX_JSON_WORKBENCH_TABS,
  minifyJson,
  nextJsonTabTitle,
  openTextInJsonTabs,
  parseJsonWithDiagnostics,
  parseTypedInputValue,
  renameJsonTab,
  repairRelaxedJson,
  serializeJsonTabs,
  setValueAtPath,
  unescapeJsonString,
  unicodeDecodeJson,
  type JsonIndent,
  type JsonPathSegment,
  type JsonValueType,
  type JsonWorkbenchTab,
  type VisibleJsonTreeRow
} from '../utils/jsonTool'

type WorkbenchLayout = 'split' | 'tree' | 'code'

interface JsonToolModalProps {
  open: boolean
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdownBlock: string) => void
  onCreateNoteWithJson?: (title: string, markdownBlock: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

const DRAFT_STORAGE_KEY = 'mv:jsonTool:draft'
const TABS_STORAGE_KEY = 'mv:jsonTool:tabs:v1'
const INDENT_STORAGE_KEY = 'mv:jsonTool:indent'
const LAYOUT_STORAGE_KEY = 'mv:jsonTool:layout'
const SPLIT_RATIO_STORAGE_KEY = 'mv:jsonTool:splitRatio'
const WRAP_STORAGE_KEY = 'mv:jsonTool:wrapLines'
const MAX_PERSIST_CHARS = 512 * 1024
const TREE_RENDER_PAGE_SIZE = 400
const MAX_GUTTER_LINES = 20000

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

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim()
  if (!q) return text
  const lower = text.toLowerCase()
  const needle = q.toLowerCase()
  const idx = lower.indexOf(needle)
  if (idx < 0) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-warning-soft text-primary rounded-[3px] px-0.5 font-medium">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  )
}

function getTypeBadgeStyle(type: JsonValueType): { label: string; cls: string } {
  switch (type) {
    case 'object':
      return { label: 'Object', cls: 'bg-accent-soft text-accent' }
    case 'array':
      return {
        label: 'Array',
        cls: 'bg-[var(--mv-fill-important-soft)] text-[var(--mv-fill-important)]'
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

export const JsonToolModal: React.FC<JsonToolModalProps> = ({
  open,
  initialText,
  plugins,
  hasActiveNote = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onInsertToNote,
  onCreateNoteWithJson,
  onToast
}) => {
  const [tabState, setTabState] = useState<{
    tabs: JsonWorkbenchTab[]
    activeTabId: string
  }>(() => {
    try {
      return hydrateJsonTabs(
        localStorage.getItem(TABS_STORAGE_KEY),
        localStorage.getItem(DRAFT_STORAGE_KEY)
      )
    } catch {
      return hydrateJsonTabs(null, null)
    }
  })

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
  const [autoFormatOnPaste, setAutoFormatOnPaste] = useState(true)
  const [wrapLines, setWrapLines] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WRAP_STORAGE_KEY) === '1'
    } catch {
      return false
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
  const [sourceFindIdx, setSourceFindIdx] = useState(0)
  const [renderLimit, setRenderLimit] = useState<number>(TREE_RENDER_PAGE_SIZE)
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
  } | null>(null)
  const [addingChild, setAddingChild] = useState<{
    parentId: string
    parentPath: JsonPathSegment[]
    isArray: boolean
    keyDraft: string
    valueDraft: string
  } | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const gutterRef = useRef<HTMLDivElement | null>(null)
  const splitContainerRef = useRef<HTMLDivElement | null>(null)
  const sourceFindInputRef = useRef<HTMLInputElement | null>(null)
  const activeTabBtnRef = useRef<HTMLDivElement | null>(null)
  const lastInitialTextRef = useRef<string | null | undefined>(undefined)
  const copyTimerRef = useRef<number | null>(null)
  const tabStatusCacheRef = useRef<
    Map<string, { text: string; status: 'empty' | 'valid' | 'error' }>
  >(new Map())
  const tabStateRef = useRef(tabState)
  tabStateRef.current = tabState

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
    }
  }, [])

  // Auto-scroll active tab into view & keep editor line gutter aligned on tab switch
  useEffect(() => {
    if (!open) return
    activeTabBtnRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    if (textareaRef.current) textareaRef.current.scrollTop = 0
    if (gutterRef.current) gutterRef.current.scrollTop = 0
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
    if (!open) return
    if (typeof initialText === 'string' && initialText !== lastInitialTextRef.current) {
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
  }, [open, initialText, indent])

  // Debounced persist of all tabs to localStorage (+ immediate flush on close/unmount)
  const persistTabsNow = useCallback((state: { tabs: JsonWorkbenchTab[]; activeTabId: string }) => {
    try {
      const serialized = serializeJsonTabs(state.tabs, state.activeTabId, MAX_PERSIST_CHARS)
      localStorage.setItem(TABS_STORAGE_KEY, serialized)
    } catch {
      // ignore storage quota errors
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => persistTabsNow(tabState), 180)
    return () => window.clearTimeout(timer)
  }, [tabState, persistTabsNow])

  useEffect(() => {
    if (!open) {
      persistTabsNow(tabStateRef.current)
    }
  }, [open, persistTabsNow])

  useEffect(() => {
    return () => persistTabsNow(tabStateRef.current)
  }, [persistTabsNow])

  useEffect(() => {
    try {
      localStorage.setItem(INDENT_STORAGE_KEY, String(indent))
      localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
      localStorage.setItem(WRAP_STORAGE_KEY, wrapLines ? '1' : '0')
      localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(Math.round(splitRatio)))
    } catch {
      // ignore
    }
  }, [indent, layout, wrapLines, splitRatio])

  // Smooth draggable split divider between JSON Source and Visual Node Tree
  useEffect(() => {
    if (!draggingSplit) return
    const prevCursor = document.body.style.cursor
    document.body.style.cursor = 'col-resize'
    const onMove = (e: MouseEvent) => {
      const box = splitContainerRef.current?.getBoundingClientRect()
      if (!box || box.width <= 0) return
      const pct = ((e.clientX - box.left) / box.width) * 100
      setSplitRatio(Math.max(24, Math.min(76, pct)))
    }
    const onUp = () => setDraggingSplit(false)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      document.body.style.cursor = prevCursor
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingSplit])

  // Source-pane case-insensitive match offsets for ⌘F quick search
  const sourceFindMatches = useMemo(() => {
    const q = sourceFindQuery.trim()
    if (!sourceFindOpen || !q || !rawText) return [] as number[]
    const hay = rawText.toLowerCase()
    const needle = q.toLowerCase()
    const offsets: number[] = []
    let pos = 0
    while (offsets.length < 2000) {
      const idx = hay.indexOf(needle, pos)
      if (idx < 0) break
      offsets.push(idx)
      pos = idx + Math.max(1, needle.length)
    }
    return offsets
  }, [sourceFindOpen, sourceFindQuery, rawText])

  const jumpToSourceMatch = useCallback(
    (index: number, keepFindFocus = true) => {
      if (sourceFindMatches.length === 0) return
      const wrapped = ((index % sourceFindMatches.length) + sourceFindMatches.length) % sourceFindMatches.length
      setSourceFindIdx(wrapped)
      const offset = sourceFindMatches[wrapped]
      const len = sourceFindQuery.trim().length
      requestAnimationFrame(() => {
        const el = textareaRef.current
        if (!el) return
        el.focus({ preventScroll: true })
        el.setSelectionRange(offset, offset + len)
        let linesBefore = 0
        for (let i = 0; i < offset; i++) {
          if (rawText.charCodeAt(i) === 10) linesBefore++
        }
        el.scrollTop = Math.max(0, (linesBefore - 4) * 22)
        if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop
        if (keepFindFocus) {
          sourceFindInputRef.current?.focus({ preventScroll: true })
        }
      })
    },
    [sourceFindMatches, sourceFindQuery, rawText]
  )

  useEffect(() => {
    setSourceFindIdx(0)
  }, [sourceFindQuery, activeTabId])

  const parsed = useMemo(() => parseJsonWithDiagnostics(rawText), [rawText])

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
        const status: 'empty' | 'valid' | 'error' = !tab.rawText.trim()
          ? 'empty'
          : parsed.ok
            ? 'valid'
            : 'error'
        cache.set(tab.id, { text: tab.rawText, status })
        result.set(tab.id, status)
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
  }, [tabs, activeTab.id, parsed.ok])

  // Reset pagination when switching tabs, searching, or parsed root changes significantly
  useEffect(() => {
    setRenderLimit(TREE_RENDER_PAGE_SIZE)
  }, [activeTabId, treeSearch, filterMatchesOnly, rawText.length])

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
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [notify])

  const handleCloseTab = useCallback((targetId: string) => {
    setTabState((prev) => closeJsonTab(prev.tabs, prev.activeTabId, targetId))
    setEditingNode(null)
    setAddingChild(null)
    setRenamingTab((prev) => (prev?.id === targetId ? null : prev))
    setTabCtxMenu(null)
  }, [])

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
      notify('已复制当前 JSON 页签', 'success')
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
    setRenamingTab((curr) => {
      if (!curr) return null
      const nextName = curr.draft.trim()
      if (nextName) {
        setTabState((prev) => ({
          ...prev,
          tabs: renameJsonTab(prev.tabs, curr.id, nextName)
        }))
      }
      return null
    })
  }, [])

  // Modal-scoped multi-tab keyboard shortcuts (capture phase so ⌘W/⌘T never leak to note tabs underneath)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const mod = e.metaKey || e.ctrlKey
      if (!mod || e.altKey) return
      const lower = e.key.toLowerCase()
      if (!e.shiftKey && lower === 'f') {
        e.preventDefault()
        e.stopPropagation()
        if (layout === 'tree') setLayout('split')
        setSourceFindOpen(true)
        requestAnimationFrame(() => {
          sourceFindInputRef.current?.focus()
          sourceFindInputRef.current?.select()
        })
        return
      }
      if (!e.shiftKey && lower === 't') {
        e.preventDefault()
        e.stopPropagation()
        handleCreateTab()
        return
      }
      if (!e.shiftKey && lower === 'w') {
        e.preventDefault()
        e.stopPropagation()
        const curr = tabStateRef.current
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
  }, [open, layout, handleCreateTab, handleCloseTab, handleSelectTab, onClose])

  const treeData = useMemo(() => {
    if (!parsed.ok) {
      return { rows: [] as VisibleJsonTreeRow[], matchIds: new Set<string>(), totalMatches: 0 }
    }
    return buildVisibleTreeRows(parsed.value, collapsedIds, treeSearch, filterMatchesOnly)
  }, [parsed, collapsedIds, treeSearch, filterMatchesOnly])

  const selectedRow = useMemo(() => {
    if (treeData.rows.length === 0) return null
    return treeData.rows.find((r) => r.id === selectedNodeId) ?? treeData.rows[0]
  }, [treeData.rows, selectedNodeId])

  const lineCount = useMemo(() => {
    if (!rawText) return 1
    let count = 1
    for (let i = 0; i < rawText.length; i++) {
      if (rawText.charCodeAt(i) === 10) count++
    }
    return count
  }, [rawText])

  // Single-node memoized line number text (avoids mounting thousands of <div> elements per keystroke!)
  const gutterLineCount = Math.min(lineCount, MAX_GUTTER_LINES)
  const gutterNumbersText = useMemo(() => {
    const arr = new Array<string>(gutterLineCount)
    for (let i = 0; i < gutterLineCount; i++) arr[i] = String(i + 1)
    return arr.join('\n')
  }, [gutterLineCount])

  const pushAndSetText = useCallback(
    (next: string, collapseIfHuge = false) => {
      let autoCollapsed: string[] | null = null
      if (collapseIfHuge) {
        const diag = parseJsonWithDiagnostics(next)
        if (diag.ok && diag.stats.nodeCount > 260) {
          autoCollapsed = Array.from(collectCollapsibleIdsByDepth(diag.value, 2))
        }
      }
      updateActiveTab((tab) => ({
        ...tab,
        rawText: next,
        history: tab.rawText !== next ? [...tab.history.slice(-24), tab.rawText] : tab.history,
        collapsedIds: autoCollapsed ?? tab.collapsedIds
      }))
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
        notify(`JSON 语法错误（第 ${res.line} 行第 ${res.column} 列）：${res.error}`, 'error')
        return
      }
      pushAndSetText(res.text, true)
      notify(opts?.sortKeys ? '已格式化并按 Key 升序排列' : 'JSON 已格式化', 'success')
    },
    [rawText, indent, pushAndSetText, notify]
  )

  const handleMinify = useCallback(() => {
    const res = minifyJson(rawText)
    if (!res.ok) {
      notify(`无法压缩（第 ${res.line} 行第 ${res.column} 列）：${res.error}`, 'error')
      return
    }
    pushAndSetText(res.text)
    notify('已压缩为单行 JSON', 'success')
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
    pushAndSetText(res.text, true)
    setCollapsedIds(new Set())
    notify('已去除转义并解析为结构化 JSON', 'success')
  }, [rawText, indent, pushAndSetText, notify])

  const handleEscape = useCallback(() => {
    if (!rawText.trim()) return
    // Minify valid JSON before escaping so the escaped string is clean and compact
    const min = minifyJson(rawText)
    const source = min.ok ? min.text : rawText
    pushAndSetText(escapeJsonString(source))
    notify('已转换为转义 JSON 字符串', 'success')
  }, [rawText, pushAndSetText, notify])

  const handleUnicodeDecode = useCallback(() => {
    if (!rawText.trim()) return
    const decoded = unicodeDecodeJson(rawText)
    if (decoded === rawText) {
      notify('未发现 \\uXXXX Unicode 转义序列', 'info')
      return
    }
    pushAndSetText(decoded)
    notify('已将 Unicode 转义解码为可读文本', 'success')
  }, [rawText, pushAndSetText, notify])

  const handlePasteFromClipboard = useCallback(async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (!clip.trim()) {
        notify('剪贴板为空', 'info')
        return
      }
      const formatted = formatJson(clip, indent)
      if (formatted.ok) {
        pushAndSetText(formatted.text, true)
        notify('已粘贴并自动格式化', 'success')
        return
      }
      const repaired = repairRelaxedJson(clip, indent)
      if (repaired.ok) {
        pushAndSetText(repaired.text, true)
        notify('已粘贴并智能修复为标准 JSON', 'success')
        return
      }
      pushAndSetText(clip)
      notify('已粘贴内容（存在语法错误，请检查标红行）', 'info')
    } catch {
      notify('读取剪贴板失败，请直接在左侧按 ⌘V 粘贴', 'error')
    }
  }, [indent, pushAndSetText, notify])

  const handleCopyText = useCallback(
    async (text: string, label: string, idKey?: string) => {
      try {
        await navigator.clipboard.writeText(text)
        if (idKey) flashCopied(idKey)
        notify(`已复制${label}`, 'success')
      } catch {
        notify('复制失败', 'error')
      }
    },
    [flashCopied, notify]
  )

  const jumpToErrorLine = useCallback(() => {
    if (parsed.ok) return
    if (layout === 'tree') setLayout('split')
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      const pos = Math.max(0, Math.min(parsed.offset, rawText.length))
      el.setSelectionRange(pos, Math.min(rawText.length, pos + 1))
      const approxLineHeight = 22
      el.scrollTop = Math.max(0, (parsed.line - 4) * approxLineHeight)
    })
  }, [parsed, layout, rawText.length])

  const applyTreeMutation = useCallback(
    (nextRoot: unknown, toastMsg: string) => {
      const nextText = JSON.stringify(nextRoot, null, getIndentString(indent))
      pushAndSetText(nextText)
      notify(toastMsg, 'success')
    },
    [indent, pushAndSetText, notify]
  )

  const toggleNodeCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleExpandDepth = useCallback(
    (maxDepth: number | 'all') => {
      if (!parsed.ok) return
      if (maxDepth === 'all') {
        setCollapsedIds(new Set())
      } else {
        setCollapsedIds(collectCollapsibleIdsByDepth(parsed.value, maxDepth))
      }
    },
    [parsed]
  )

  const commitInlineEdit = useCallback(() => {
    if (!editingNode || !parsed.ok) return
    const nextVal = parseTypedInputValue(editingNode.draft)
    const nextRoot = setValueAtPath(parsed.value, editingNode.path, nextVal)
    setEditingNode(null)
    applyTreeMutation(nextRoot, '已更新节点值')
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
    applyTreeMutation(nextRoot, '已添加子节点')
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
        applyTreeMutation(nextRoot, `已解析内嵌 JSON 节点 ${row.jsonPath}`)
      } catch {
        notify('内嵌 JSON 解析失败', 'error')
      }
    },
    [parsed, applyTreeMutation, notify]
  )

  const handleInsertIntoCurrentNote = useCallback(() => {
    if (!onInsertToNote || !rawText.trim()) return
    const formatted = formatJson(rawText, indent)
    const body = formatted.ok ? formatted.text : rawText.trim()
    onInsertToNote(`\n\`\`\`json\n${body}\n\`\`\`\n`)
    onClose()
  }, [onInsertToNote, rawText, indent, onClose])

  const handleSaveAsNewNote = useCallback(() => {
    if (!onCreateNoteWithJson || !rawText.trim()) return
    const formatted = formatJson(rawText, indent)
    const body = formatted.ok ? formatted.text : rawText.trim()
    const now = new Date()
    const stamp = `${now.getMonth() + 1}-${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const isDefaultTitle = /^JSON\s+\d+$/.test(activeTab.title.trim())
    const noteTitle = isDefaultTitle ? `JSON 片段 ${stamp}` : activeTab.title.trim()
    onCreateNoteWithJson(noteTitle, `\`\`\`json\n${body}\n\`\`\`\n`)
    onClose()
  }, [onCreateNoteWithJson, rawText, indent, activeTab.title, onClose])

  const visibleSlicedRows = useMemo(
    () => treeData.rows.slice(0, renderLimit),
    [treeData.rows, renderLimit]
  )

  const headerExtra = (
    <div className="flex items-center gap-2">
      <PluginQuickSwitcher
        plugins={plugins}
        activeId="builtin.json-workbench"
        onSwitchPlugin={onSwitchPlugin}
        onOpenPluginCenter={onOpenPluginCenter}
      />
      <SegmentedControl<WorkbenchLayout>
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
    <Sheet
      open={open}
      title="JSON 工具"
      subtitle="实时格式化、智能修复、去转义与交互式节点树"
      icon={<Braces className="w-4 h-4 text-accent" strokeWidth={2} />}
      widthClass="max-w-[1180px] w-[92vw]"
      heightClass="h-[84vh]"
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      maximizeStorageKey={PLUGIN_SHEET_MAX_KEY}
      headerExtra={headerExtra}
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
        {/* Multi-Tab Workbench Strip */}
        <div className="shrink-0 h-[38px] px-3 border-b border-separator/70 bg-list/65 dark:bg-sidebar/55 flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label="JSON 页签"
            className="min-w-0 flex-1 flex items-center gap-1 overflow-x-auto mv-thin-scroll py-1"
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
                      handleCloseTab(tab.id)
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
                  title={`${tab.title}（双击重命名，右键更多操作）`}
                  className={`group shrink-0 max-w-[190px] h-[27px] pl-2.5 pr-1.5 rounded-[8px] border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-window dark:bg-elevated border-separator/85 text-primary shadow-card font-medium'
                      : 'bg-transparent border-transparent text-secondary hover:text-primary hover:bg-subtle/80'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      status === 'valid'
                        ? 'bg-success'
                        : status === 'error'
                          ? 'bg-danger'
                          : 'bg-tertiary/45'
                    }`}
                  />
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
                      className="w-24 h-5 px-1 rounded bg-window border border-accent text-[11.5px] text-primary focus:outline-none select-text"
                    />
                  ) : (
                    <span className="truncate text-[12px] leading-none">{tab.title}</span>
                  )}

                  {(tabs.length > 1 || tab.rawText.trim().length > 0) && !isRenaming && (
                    <button
                      type="button"
                      aria-label={tabs.length > 1 ? `关闭页签 ${tab.title}` : '重置当前页签'}
                      title={tabs.length > 1 ? '关闭页签 (⌘W)' : '清空并重置页签'}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleCloseTab(tab.id)
                      }}
                      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 transition-opacity ${
                        isActive
                          ? 'opacity-65 hover:opacity-100 hover:bg-subtle text-secondary hover:text-primary'
                          : 'opacity-0 group-hover:opacity-75 hover:!opacity-100 hover:bg-subtle-hover text-tertiary hover:text-primary'
                      }`}
                    >
                      <X className="w-3 h-3" strokeWidth={2} />
                    </button>
                  )}
                </div>
              )
            })}

            <button
              type="button"
              onClick={handleCreateTab}
              disabled={tabs.length >= MAX_JSON_WORKBENCH_TABS}
              title="新建 JSON 页签 (⌘T)"
              aria-label="新建 JSON 页签"
              className="shrink-0 h-[27px] px-2 rounded-[8px] inline-flex items-center gap-1 text-[11.5px] font-medium text-secondary hover:text-primary hover:bg-subtle/90 disabled:opacity-35 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.1} />
              <span className="hidden sm:inline">新建</span>
            </button>
          </div>

          {tabs.length > 1 && (
            <div className="shrink-0 pl-2 border-l border-separator/60 flex items-center gap-2 text-[11px] text-tertiary tabular-nums">
              <span>{tabs.length} 个页签</span>
              <span className="hidden md:inline opacity-75">⌘T 新建 · ⌘W 关闭</span>
            </div>
          )}
        </div>

        {/* Top Action Toolbar */}
        <div className="shrink-0 px-4 py-2.5 border-b border-separator/70 bg-list/40 dark:bg-sidebar/30 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button
              variant="primary"
              size="sm"
              icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.9} />}
              onClick={() => handleFormat()}
            >
              格式化
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Minimize2 className="w-3.5 h-3.5" strokeWidth={1.85} />}
              onClick={handleMinify}
            >
              压缩
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowDownAZ className="w-3.5 h-3.5" strokeWidth={1.85} />}
              onClick={() => handleFormat({ sortKeys: true })}
              title="按字段名递归字母排序（便于对比 Diff）"
            >
              排序 Key
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Wand2 className="w-3.5 h-3.5" strokeWidth={1.85} />}
              onClick={handleRepair}
              title="自动清理注释、尾逗号、单引号、未加引号的键名、代码围栏与转义字符串"
            >
              智能修复
            </Button>

            <div className="w-px h-4 bg-separator mx-0.5" />

            <button
              type="button"
              onClick={handleUnescape}
              title="将转义 JSON 字符串（如 {\&quot;a\&quot;:1}）还原为标准 JSON"
              className="h-7 px-2.5 rounded-[8px] text-caption font-medium text-secondary hover:text-primary hover:bg-subtle transition-colors inline-flex items-center gap-1"
            >
              <Quote className="w-3.5 h-3.5" strokeWidth={1.8} />
              <span>去转义</span>
            </button>
            <button
              type="button"
              onClick={handleEscape}
              title="将当前 JSON 转义为单行字符串字面量"
              className="h-7 px-2 rounded-[8px] text-caption font-medium text-secondary hover:text-primary hover:bg-subtle transition-colors"
            >
              转义
            </button>
            <button
              type="button"
              onClick={handleUnicodeDecode}
              title="将 \\uXXXX 转义解码为中文等可读字符"
              className="h-7 px-2 rounded-[8px] text-caption font-medium text-secondary hover:text-primary hover:bg-subtle transition-colors inline-flex items-center gap-1"
            >
              <Languages className="w-3.5 h-3.5" strokeWidth={1.8} />
              <span>Unicode 解码</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Indent Selector */}
            <div className="inline-flex items-center p-0.5 rounded-[8px] bg-black/[0.045] dark:bg-white/[0.06] text-[11px]">
              {([2, 4, 'tab'] as JsonIndent[]).map((opt) => (
                <button
                  key={String(opt)}
                  type="button"
                  onClick={() => {
                    setIndent(opt)
                    if (parsed.ok) {
                      const next = JSON.stringify(parsed.value, null, getIndentString(opt))
                      if (next !== rawText) pushAndSetText(next)
                    }
                  }}
                  className={`h-6 px-2 rounded-[6px] font-medium transition-colors ${
                    indent === opt
                      ? 'bg-window dark:bg-elevated text-primary shadow-card'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  {opt === 'tab' ? 'Tab' : `${opt} 空格`}
                </button>
              ))}
            </div>

            {history.length > 0 && (
              <IconButton label="撤销上一步操作" onClick={handleUndo}>
                <Undo2 className="w-3.5 h-3.5" strokeWidth={1.85} />
              </IconButton>
            )}

            <IconButton label="从剪贴板粘贴并格式化" onClick={() => void handlePasteFromClipboard()}>
              <ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.85} />
            </IconButton>

            <IconButton
              label="复制 JSON"
              onClick={() => void handleCopyText(rawText, ' JSON', 'toolbar-copy')}
              disabled={!rawText.trim()}
            >
              {copiedId === 'toolbar-copy' ? (
                <Check className="w-3.5 h-3.5 text-success" strokeWidth={2.2} />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.85} />
              )}
            </IconButton>

            {hasActiveNote && onInsertToNote && (
              <Button
                variant="secondary"
                size="sm"
                disabled={!rawText.trim()}
                icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.8} />}
                onClick={handleInsertIntoCurrentNote}
                title="以代码块形式插入到当前笔记"
              >
                插入笔记
              </Button>
            )}

            {onCreateNoteWithJson && (
              <IconButton
                label="另存为新笔记"
                disabled={!rawText.trim()}
                onClick={handleSaveAsNewNote}
              >
                <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.85} />
              </IconButton>
            )}

            {rawText.trim() && (
              <IconButton
                label="清空画布"
                danger
                onClick={() => {
                  pushAndSetText('')
                  setTreeSearch('')
                  setEditingNode(null)
                  setAddingChild(null)
                }}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.85} />
              </IconButton>
            )}
          </div>
        </div>

        {/* Contextual Smart Banner: Escaped JSON detection OR Error Diagnostics */}
        {parsed.ok && parsed.isEscapedJsonString && (
          <div className="shrink-0 px-4 py-2 border-b border-accent/20 bg-accent-soft/75 flex items-center justify-between gap-3 text-caption">
            <div className="flex items-center gap-2 text-primary">
              <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.9} />
              <span>检测到外层是一个转义的 JSON 字符串，点击可一键去除转义并在右侧展开节点树</span>
            </div>
            <Button variant="primary" size="sm" onClick={handleUnescape}>
              一键去转义
            </Button>
          </div>
        )}

        {!parsed.ok && rawText.trim().length > 0 && (
          <div className="shrink-0 px-4 py-2 border-b border-danger/25 bg-danger-soft/75 flex items-center justify-between gap-3 text-caption">
            <div className="flex items-center gap-2 min-w-0 text-primary">
              <AlertCircle className="w-4 h-4 text-danger shrink-0" strokeWidth={1.9} />
              <span className="font-semibold text-danger shrink-0 tabular-nums">
                第 {parsed.line} 行，第 {parsed.column} 列
              </span>
              <span className="truncate text-secondary">{parsed.error}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button variant="secondary" size="sm" onClick={jumpToErrorLine}>
                定位错误
              </Button>
              <Button variant="primary" size="sm" onClick={handleRepair}>
                智能修复
              </Button>
            </div>
          </div>
        )}

        {/* Main Dual-Pane Workbench */}
        <div ref={splitContainerRef} className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Pane: Line-Numbered JSON Source Editor */}
          {layout !== 'tree' && (
            <div
              style={layout === 'split' ? { width: `${splitRatio}%` } : undefined}
              className={`min-w-0 h-full flex flex-col bg-window ${
                layout === 'split' ? 'shrink-0' : 'flex-1'
              }`}
            >
              <div className="h-9 shrink-0 px-3.5 border-b border-separator/55 flex items-center justify-between gap-2 text-caption text-tertiary">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-secondary">JSON 源码</span>
                  {parsed.ok ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-success-soft text-success text-[10.5px] font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-success" />
                      有效
                    </span>
                  ) : rawText.trim() ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-danger-soft text-danger text-[10.5px] font-medium">
                      语法错误
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSourceFindOpen((v) => {
                        const next = !v
                        if (next) {
                          requestAnimationFrame(() => sourceFindInputRef.current?.focus())
                        }
                        return next
                      })
                    }}
                    title="在源码中查找 (⌘F)"
                    className={`h-6 px-1.5 rounded-md inline-flex items-center gap-1 text-[11px] transition-colors ${
                      sourceFindOpen
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-secondary hover:text-primary hover:bg-subtle'
                    }`}
                  >
                    <Search className="w-3 h-3" strokeWidth={1.9} />
                    <span className="hidden lg:inline">查找</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWrapLines((v) => !v)}
                    title={wrapLines ? '关闭自动换行（恢复行号对齐）' : '开启长行自动换行'}
                    className={`h-6 px-1.5 rounded-md inline-flex items-center gap-1 text-[11px] transition-colors ${
                      wrapLines
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-secondary hover:text-primary hover:bg-subtle'
                    }`}
                  >
                    <WrapText className="w-3 h-3" strokeWidth={1.9} />
                    <span className="hidden lg:inline">换行</span>
                  </button>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-secondary hover:text-primary">
                    <input
                      type="checkbox"
                      checked={autoFormatOnPaste}
                      onChange={(e) => setAutoFormatOnPaste(e.target.checked)}
                      className="rounded border-separator-strong accent-[var(--mv-fill-accent)]"
                    />
                    <span>粘贴自动美化</span>
                  </label>
                  {!rawText.trim() && (
                    <button
                      type="button"
                      onClick={() => pushAndSetText(SAMPLE_JSON)}
                      className="text-accent hover:underline font-medium"
                    >
                      加载示例
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Source Quick Find Strip (⌘F) */}
              {sourceFindOpen && (
                <div className="shrink-0 px-3 py-1.5 border-b border-separator/55 bg-list/55 dark:bg-sidebar/45 flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.85} />
                  <input
                    ref={sourceFindInputRef}
                    type="text"
                    value={sourceFindQuery}
                    onChange={(e) => setSourceFindQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        jumpToSourceMatch(sourceFindIdx + (e.shiftKey ? -1 : 1))
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        setSourceFindOpen(false)
                        textareaRef.current?.focus()
                      }
                    }}
                    placeholder="在 JSON 源码中查找… (Enter 下一个 / Shift+Enter 上一个)"
                    className="flex-1 min-w-0 h-6 px-2 rounded-md bg-window border border-separator/80 focus:border-accent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-tertiary shrink-0 min-w-[46px] text-right">
                    {sourceFindQuery.trim()
                      ? sourceFindMatches.length > 0
                        ? `${Math.min(sourceFindIdx + 1, sourceFindMatches.length)}/${sourceFindMatches.length}`
                        : '0/0'
                      : ''}
                  </span>
                  <button
                    type="button"
                    disabled={sourceFindMatches.length === 0}
                    onClick={() => jumpToSourceMatch(sourceFindIdx - 1)}
                    title="上一个匹配 (Shift+Enter)"
                    className="w-6 h-6 rounded flex items-center justify-center text-secondary hover:text-primary hover:bg-subtle disabled:opacity-30"
                  >
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    disabled={sourceFindMatches.length === 0}
                    onClick={() => jumpToSourceMatch(sourceFindIdx + 1)}
                    title="下一个匹配 (Enter)"
                    className="w-6 h-6 rounded flex items-center justify-center text-secondary hover:text-primary hover:bg-subtle disabled:opacity-30"
                  >
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    aria-label="关闭源码查找"
                    onClick={() => {
                      setSourceFindOpen(false)
                      textareaRef.current?.focus()
                    }}
                    className="w-6 h-6 rounded flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>
              )}

              <div className="flex-1 min-h-0 relative flex overflow-hidden bg-[var(--mv-code-card-bg)]">
                {/* Zero-Lag Memoized Line Gutter (hidden when soft line-wrap is enabled) */}
                {!wrapLines && (
                  <div
                    ref={gutterRef}
                    aria-hidden="true"
                    className="w-11 shrink-0 relative py-3 pr-2.5 pl-1.5 bg-[var(--mv-code-card-gutter-bg)] border-r border-separator/50 text-right font-mono text-[12px] leading-[22px] text-tertiary/80 overflow-hidden select-none tabular-nums"
                  >
                    {!parsed.ok &&
                      rawText.trim().length > 0 &&
                      parsed.line >= 1 &&
                      parsed.line <= gutterLineCount && (
                        <div
                          style={{ top: `${12 + (parsed.line - 1) * 22}px` }}
                          className="absolute left-0 right-0 h-[22px] bg-danger-soft/90 text-danger font-bold pr-2.5 pointer-events-none"
                        >
                          {parsed.line}
                        </div>
                      )}
                    <pre className="m-0 font-mono text-[12px] leading-[22px] whitespace-pre">
                      {gutterNumbersText}
                    </pre>
                  </div>
                )}

                {/* Source Textarea */}
                <textarea
                  ref={textareaRef}
                  value={rawText}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder={'粘贴或输入 JSON 内容…\n\n支持：\n• 自动美化与缩进切换 (⌘⇧F)\n• 源码查找 (⌘F) 与自动换行\n• 智能修复注释、单引号、尾逗号与转义字符串\n• 右侧交互式节点树检索、编辑与 JSONPath 复制'}
                  onScroll={(e) => {
                    if (gutterRef.current) {
                      gutterRef.current.scrollTop = e.currentTarget.scrollTop
                    }
                  }}
                  onChange={(e) => setRawText(e.target.value)}
                  onPaste={(e) => {
                    if (!autoFormatOnPaste) return
                    const pasted = e.clipboardData?.getData('text')
                    if (!pasted) return
                    // Auto-format when pasting into an empty editor or replacing entire selection
                    const el = e.currentTarget
                    const replacingAll =
                      el.selectionStart === 0 && el.selectionEnd === rawText.length
                    if (!rawText.trim() || replacingAll) {
                      const formatted = formatJson(pasted, indent)
                      if (formatted.ok) {
                        e.preventDefault()
                        pushAndSetText(formatted.text, true)
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
                      e.preventDefault()
                      handleFormat()
                      return
                    }
                    if (e.key === 'Tab') {
                      e.preventDefault()
                      const el = e.currentTarget
                      const start = el.selectionStart
                      const end = el.selectionEnd
                      const tabStr = getIndentString(indent)
                      const next = rawText.slice(0, start) + tabStr + rawText.slice(end)
                      setRawText(next)
                      requestAnimationFrame(() => {
                        el.selectionStart = el.selectionEnd = start + tabStr.length
                      })
                    }
                  }}
                  className={`flex-1 min-w-0 h-full py-3 px-3.5 bg-transparent font-mono text-[13px] leading-[22px] text-primary placeholder:text-tertiary/65 resize-none focus:outline-none overflow-auto mv-thin-scroll select-text ${
                    wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                  }`}
                />
              </div>

              {/* Left Pane Live Status Strip */}
              <div className="h-8 shrink-0 px-3.5 border-t border-separator/55 bg-window flex items-center justify-between text-[11px] text-tertiary tabular-nums">
                {parsed.ok ? (
                  <div className="flex items-center gap-2.5 truncate">
                    <span>{parsed.stats.nodeCount.toLocaleString()} 个节点</span>
                    <span className="opacity-45">·</span>
                    <span>最大深度 {parsed.stats.maxDepth} 层</span>
                    <span className="opacity-45">·</span>
                    <span>{lineCount.toLocaleString()} 行</span>
                    <span className="opacity-45">·</span>
                    <span>{formatByteSize(parsed.stats.byteSize)}</span>
                  </div>
                ) : (
                  <span>{rawText.trim() ? '等待修复语法错误…' : '空白画布'}</span>
                )}
                <span className="hidden sm:inline opacity-75">⌘F 查找 · ⌘⇧F 格式化</span>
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
              onDoubleClick={() => setSplitRatio(46)}
              className="group relative w-[5px] -mx-[2px] shrink-0 cursor-col-resize z-10 flex items-center justify-center"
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
              <div className="shrink-0 px-3.5 py-2 border-b border-separator/55 flex items-center justify-between gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[180px] max-w-[320px]">
                  <Search
                    className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.8}
                  />
                  <input
                    type="text"
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Escape' && treeSearch) {
                        e.preventDefault()
                        e.stopPropagation()
                        setTreeSearch('')
                      }
                    }}
                    placeholder="搜索 Key / Value / 路径…"
                    className="w-full h-7 pl-7 pr-14 rounded-[8px] bg-subtle/80 border border-separator/65 focus:bg-window focus:border-accent/60 text-caption text-primary placeholder:text-tertiary focus:outline-none select-text transition-colors"
                  />
                  {treeSearch && (
                    <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                      <span className="text-[10.5px] font-mono tabular-nums text-accent font-medium">
                        {treeData.totalMatches}
                      </span>
                      <button
                        type="button"
                        aria-label="清空节点搜索"
                        onClick={() => setTreeSearch('')}
                        className="p-0.5 text-tertiary hover:text-primary"
                      >
                        <X className="w-3 h-3" strokeWidth={2} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {treeSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => setFilterMatchesOnly((v) => !v)}
                      title="仅显示匹配节点及其祖先路径"
                      className={`h-6 px-2 rounded-[7px] inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${
                        filterMatchesOnly
                          ? 'bg-accent-soft text-accent'
                          : 'text-secondary hover:bg-subtle hover:text-primary'
                      }`}
                    >
                      <Filter className="w-3 h-3" strokeWidth={1.9} />
                      <span>仅匹配</span>
                    </button>
                  )}

                  {/* Quick Depth Fold Pills */}
                  <div className="inline-flex items-center rounded-[7px] bg-subtle/80 p-0.5 text-[11px]">
                    {[1, 2, 3].map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        disabled={!parsed.ok}
                        onClick={() => handleExpandDepth(lvl)}
                        title={`展开到第 ${lvl} 级节点`}
                        className="h-5 px-1.5 rounded-[5px] text-secondary hover:text-primary hover:bg-window dark:hover:bg-elevated disabled:opacity-40 transition-colors"
                      >
                        {lvl}级
                      </button>
                    ))}
                  </div>

                  <IconButton
                    label="展开全部节点"
                    disabled={!parsed.ok}
                    onClick={() => handleExpandDepth('all')}
                  >
                    <ChevronsUpDown className="w-3.5 h-3.5" strokeWidth={1.85} />
                  </IconButton>
                  <IconButton
                    label="折叠全部子节点"
                    disabled={!parsed.ok}
                    onClick={() => handleExpandDepth(1)}
                  >
                    <ChevronsDownUp className="w-3.5 h-3.5" strokeWidth={1.85} />
                  </IconButton>
                </div>
              </div>

              {/* Scrollable Interactive Node Tree Canvas */}
              <div className="flex-1 min-h-0 overflow-auto mv-thin-scroll px-2.5 py-2 font-mono text-[12.5px]">
                {!rawText.trim() ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-3 font-sans">
                    <div className="w-11 h-11 rounded-2xl bg-subtle flex items-center justify-center text-tertiary">
                      <Braces className="w-5 h-5" strokeWidth={1.7} />
                    </div>
                    <div className="space-y-1">
                      <div className="text-body font-medium text-primary">等待 JSON 数据</div>
                      <div className="text-caption text-tertiary">
                        在左侧粘贴或输入 JSON，这里将实时生成可折叠、可搜索、可编辑的节点树
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.85} />}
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
                ) : !parsed.ok ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-3 font-sans">
                    <div className="w-11 h-11 rounded-2xl bg-danger-soft flex items-center justify-center text-danger">
                      <AlertCircle className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <div className="space-y-1 max-w-md">
                      <div className="text-body font-medium text-primary">
                        JSON 解析失败（第 {parsed.line} 行，第 {parsed.column} 列）
                      </div>
                      <div className="text-caption text-secondary break-all">{parsed.error}</div>
                      {parsed.snippet && (
                        <code className="mt-2 block px-2.5 py-1.5 rounded-lg bg-subtle text-[11.5px] font-mono text-danger truncate">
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
                ) : treeData.rows.length === 0 ? (
                  <div className="py-12 text-center font-sans space-y-2">
                    <div className="text-footnote text-secondary">
                      未找到包含「{treeSearch}」的节点
                    </div>
                    <button
                      type="button"
                      onClick={() => setTreeSearch('')}
                      className="text-caption text-accent hover:underline"
                    >
                      清除搜索条件
                    </button>
                  </div>
                ) : (
                  <div className="space-y-[1px]">
                    {visibleSlicedRows.map((row) => {
                      const isSelected = selectedRow?.id === row.id
                      const isEditing = editingNode?.id === row.id
                      const isAddingHere = addingChild?.parentId === row.id
                      const indentPx = row.depth * 18 + 6

                      return (
                        <React.Fragment key={row.id}>
                          <div
                            onClick={() => setSelectedNodeId(row.id)}
                            onDoubleClick={() => {
                              if (row.isExpandable) {
                                toggleNodeCollapse(row.id)
                              } else if (row.type !== 'object' && row.type !== 'array') {
                                setEditingNode({
                                  id: row.id,
                                  path: row.path,
                                  draft:
                                    row.type === 'string'
                                      ? String(row.value)
                                      : JSON.stringify(row.value)
                                })
                              }
                            }}
                            style={{ paddingLeft: `${indentPx}px` }}
                            className={`group relative min-h-[28px] pr-2 py-[3px] rounded-[7px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-accent-soft/85 ring-1 ring-accent/20'
                                : row.isMatch
                                  ? 'bg-warning-soft/45 hover:bg-warning-soft/65'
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
                              <button
                                type="button"
                                aria-label={row.isExpanded ? '折叠节点' : '展开节点'}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  toggleNodeCollapse(row.id)
                                }}
                                className="w-4 h-4 rounded-sm shrink-0 flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle-hover transition-colors"
                              >
                                <ChevronRight
                                  data-open={row.isExpanded}
                                  className="w-3.5 h-3.5 mv-chevron"
                                  strokeWidth={2}
                                />
                              </button>
                            ) : (
                              <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                                <span className="w-1 h-1 rounded-full bg-separator-strong/80" />
                              </span>
                            )}

                            {/* Key or Array Index */}
                            {row.key === null ? (
                              <span className="text-[11px] font-sans font-semibold px-1.5 py-[1px] rounded bg-subtle text-secondary shrink-0">
                                ROOT
                              </span>
                            ) : typeof row.key === 'number' ? (
                              <span className="text-[11px] text-tertiary px-1 rounded bg-subtle/80 shrink-0 tabular-nums">
                                [{row.key}]
                              </span>
                            ) : (
                              <span className="text-primary font-medium shrink-0">
                                {treeSearch ? highlightMatch(row.key, treeSearch) : row.key}
                                <span className="text-tertiary font-normal">:</span>
                              </span>
                            )}

                            {/* Value / Inline Editor / Container Badge */}
                            <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-hidden">
                              {isEditing ? (
                                <div
                                  className="flex-1 min-w-0 flex items-center gap-1"
                                  onClick={(e) => e.stopPropagation()}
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
                                    className="flex-1 min-w-0 h-6 px-2 rounded-md bg-window border border-accent text-[12px] text-primary focus:outline-none select-text"
                                  />
                                  <button
                                    type="button"
                                    onClick={commitInlineEdit}
                                    className="h-6 px-1.5 rounded-md bg-accent text-on-accent text-[11px] font-sans font-medium"
                                  >
                                    保存
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingNode(null)}
                                    className="h-6 px-1.5 rounded-md bg-subtle text-secondary text-[11px] font-sans"
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : row.type === 'object' ? (
                                <>
                                  <span className="text-[11px] text-accent/90 bg-accent-soft/75 px-1.5 py-[0.5px] rounded shrink-0 tabular-nums">
                                    {`{${row.childCount}}`}
                                  </span>
                                  {row.previewText && (
                                    <span className="text-tertiary text-[11.5px] truncate">
                                      {row.previewText}
                                    </span>
                                  )}
                                </>
                              ) : row.type === 'array' ? (
                                <>
                                  <span className="text-[11px] text-secondary bg-subtle px-1.5 py-[0.5px] rounded shrink-0 tabular-nums">
                                    {`[${row.childCount}]`}
                                  </span>
                                  {row.previewText && (
                                    <span className="text-tertiary text-[11.5px] truncate">
                                      {row.previewText}
                                    </span>
                                  )}
                                </>
                              ) : row.type === 'string' ? (
                                <>
                                  <span
                                    title={String(row.value)}
                                    className="text-[var(--mv-hljs-string)] truncate select-text"
                                  >
                                    &quot;
                                    {treeSearch
                                      ? highlightMatch(String(row.value), treeSearch)
                                      : String(row.value)}
                                    &quot;
                                  </span>
                                  {row.hasNestedJsonString && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        handleExpandNestedJsonNode(row)
                                      }}
                                      title="此字符串内部是合法 JSON，点击原地解析为可展开节点"
                                      className="shrink-0 font-sans px-1.5 py-[1px] rounded-full bg-accent-soft text-accent hover:bg-accent hover:text-on-accent text-[10.5px] font-medium transition-colors"
                                    >
                                      解析 JSON
                                    </button>
                                  )}
                                </>
                              ) : row.type === 'number' ? (
                                <span className="text-[var(--mv-hljs-number)] select-text">
                                  {treeSearch
                                    ? highlightMatch(String(row.value), treeSearch)
                                    : String(row.value)}
                                </span>
                              ) : row.type === 'boolean' ? (
                                <span className="text-[var(--mv-hljs-built-in)] font-semibold select-text">
                                  {String(row.value)}
                                </span>
                              ) : (
                                <span className="text-tertiary italic select-text">null</span>
                              )}
                            </div>

                            {/* Hover Quick Node Actions */}
                            {!isEditing && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0 font-sans transition-opacity"
                              >
                                <button
                                  type="button"
                                  title={`复制路径：${row.jsonPath}`}
                                  onClick={() =>
                                    void handleCopyText(row.jsonPath, ' JSONPath', `path:${row.id}`)
                                  }
                                  className="h-5 px-1.5 rounded bg-window/90 dark:bg-elevated/90 border border-separator/70 text-[10.5px] text-secondary hover:text-accent hover:border-accent/40 transition-colors"
                                >
                                  {copiedId === `path:${row.id}` ? '已复制' : '路径'}
                                </button>

                                <button
                                  type="button"
                                  title="复制节点值"
                                  onClick={() => {
                                    const out =
                                      row.type === 'string'
                                        ? String(row.value)
                                        : JSON.stringify(row.value, null, getIndentString(indent))
                                    void handleCopyText(out, '节点值', `val:${row.id}`)
                                  }}
                                  className="h-5 px-1.5 rounded bg-window/90 dark:bg-elevated/90 border border-separator/70 text-[10.5px] text-secondary hover:text-primary transition-colors"
                                >
                                  {copiedId === `val:${row.id}` ? '已复制' : '复制'}
                                </button>

                                {(row.type === 'object' || row.type === 'array') && (
                                  <button
                                    type="button"
                                    title={row.type === 'array' ? '追加数组项' : '新增字段'}
                                    onClick={() =>
                                      setAddingChild({
                                        parentId: row.id,
                                        parentPath: row.path,
                                        isArray: row.type === 'array',
                                        keyDraft: '',
                                        valueDraft: ''
                                      })
                                    }
                                    className="w-5 h-5 rounded flex items-center justify-center text-tertiary hover:text-accent hover:bg-subtle-hover transition-colors"
                                  >
                                    <Plus className="w-3 h-3" strokeWidth={2.2} />
                                  </button>
                                )}

                                {row.type !== 'object' && row.type !== 'array' && (
                                  <button
                                    type="button"
                                    title="编辑节点值（或双击）"
                                    onClick={() =>
                                      setEditingNode({
                                        id: row.id,
                                        path: row.path,
                                        draft:
                                          row.type === 'string'
                                            ? String(row.value)
                                            : JSON.stringify(row.value)
                                      })
                                    }
                                    className="w-5 h-5 rounded flex items-center justify-center text-tertiary hover:text-primary hover:bg-subtle-hover transition-colors"
                                  >
                                    <Pencil className="w-3 h-3" strokeWidth={2} />
                                  </button>
                                )}

                                {row.path.length > 0 && (
                                  <button
                                    type="button"
                                    title="删除此节点"
                                    onClick={() => {
                                      if (!parsed.ok) return
                                      const nextRoot = deleteNodeAtPath(parsed.value, row.path)
                                      applyTreeMutation(nextRoot, `已删除节点 ${row.jsonPath}`)
                                    }}
                                    className="w-5 h-5 rounded flex items-center justify-center text-tertiary hover:text-danger hover:bg-danger-soft transition-colors"
                                  >
                                    <Trash2 className="w-3 h-3" strokeWidth={2} />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Inline Add Child Row */}
                          {isAddingHere && (
                            <div
                              style={{ paddingLeft: `${indentPx + 22}px` }}
                              className="pr-2 py-1.5 flex items-center gap-1.5 font-sans bg-accent-soft/45 rounded-[7px]"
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
                                  className="w-36 h-6 px-2 rounded-md bg-window border border-separator-strong focus:border-accent text-caption font-mono text-primary focus:outline-none select-text"
                                />
                              )}
                              <input
                                autoFocus={addingChild.isArray}
                                type="text"
                                placeholder='值（自动识别数字/布尔/null/JSON，如 123 或 {"a":1}）'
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
                                className="flex-1 min-w-0 h-6 px-2 rounded-md bg-window border border-separator-strong focus:border-accent text-caption font-mono text-primary focus:outline-none select-text"
                              />
                              <button
                                type="button"
                                onClick={commitAddChild}
                                className="h-6 px-2 rounded-md bg-accent text-on-accent text-[11px] font-medium shrink-0"
                              >
                                添加
                              </button>
                              <button
                                type="button"
                                onClick={() => setAddingChild(null)}
                                className="h-6 px-1.5 rounded-md bg-subtle text-secondary text-[11px] shrink-0"
                              >
                                取消
                              </button>
                            </div>
                          )}
                        </React.Fragment>
                      )
                    })}

                    {treeData.rows.length > renderLimit && (
                      <div className="pt-2 pb-3 flex justify-center font-sans">
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Maximize2 className="w-3.5 h-3.5" strokeWidth={1.8} />}
                          onClick={() => setRenderLimit((n) => n + TREE_RENDER_PAGE_SIZE)}
                        >
                          加载更多节点（已显示 {renderLimit} / {treeData.rows.length}）
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Selected Node Inspector Bar */}
              {selectedRow && (
                <div className="h-9 shrink-0 px-3.5 border-t border-separator/60 bg-list/50 dark:bg-sidebar/35 flex items-center justify-between gap-2 text-caption">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-1.5 py-[1px] rounded text-[10.5px] font-semibold shrink-0 ${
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
                      className="font-mono text-[11.5px] text-primary hover:text-accent truncate transition-colors"
                    >
                      {selectedRow.jsonPath}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          selectedRow.jsonPath,
                          ' JSONPath',
                          'inspector-path-btn'
                        )
                      }
                      className="h-6 px-2 rounded-md bg-window dark:bg-elevated border border-separator/75 text-[11px] text-secondary hover:text-primary transition-colors"
                    >
                      {copiedId === 'inspector-path-btn' ? '已复制 Path' : '复制 Path'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const out =
                          selectedRow.type === 'string'
                            ? String(selectedRow.value)
                            : JSON.stringify(selectedRow.value, null, getIndentString(indent))
                        void handleCopyText(out, '节点值', 'inspector-val-btn')
                      }}
                      className="h-6 px-2 rounded-md bg-window dark:bg-elevated border border-separator/75 text-[11px] text-secondary hover:text-primary transition-colors"
                    >
                      {copiedId === 'inspector-val-btn' ? '已复制值' : '复制节点值'}
                    </button>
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
          {tabCtxMenu && (
            <>
              <MenuItem
                icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.85} />}
                label="重命名页签"
                onSelect={() => {
                  const target = tabCtxMenu.tab
                  setTabCtxMenu(null)
                  setRenamingTab({ id: target.id, draft: target.title })
                }}
              />
              <MenuItem
                icon={<CopyPlus className="w-3.5 h-3.5" strokeWidth={1.85} />}
                label="复制页签"
                disabled={tabs.length >= MAX_JSON_WORKBENCH_TABS}
                onSelect={() => handleDuplicateTab(tabCtxMenu.tab.id)}
              />
              <MenuSeparator />
              <MenuItem
                icon={<X className="w-3.5 h-3.5" strokeWidth={1.85} />}
                label={tabs.length > 1 ? '关闭当前页签' : '清空并重置页签'}
                shortcut={tabs.length > 1 ? 'Mod+W' : undefined}
                onSelect={() => handleCloseTab(tabCtxMenu.tab.id)}
              />
              {tabs.length > 1 && (
                <MenuItem
                  label="关闭其他页签"
                  onSelect={() => handleCloseOtherTabs(tabCtxMenu.tab.id)}
                />
              )}
              {tabCtxMenu.index < tabs.length - 1 && (
                <MenuItem
                  label="关闭右侧页签"
                  onSelect={() => handleCloseRightTabs(tabCtxMenu.tab.id)}
                />
              )}
            </>
          )}
        </PortalMenu>
      </div>
    </Sheet>
  )
}
