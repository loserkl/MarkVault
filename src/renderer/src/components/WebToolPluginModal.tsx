import { getPluginPageGuide } from '../data/pageGuides'
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Power,
  RotateCw,
  Scissors,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  X,
  Zap,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { InstalledPluginRecord, PluginManifest } from '@shared/types'
import type {
  PluginHandoffPayload,
  WebToolBookmarkItem,
  WebToolContextAction,
  WebToolCredentialPrompt,
  WebToolCredentialSummary,
  WebToolFindMatchItem,
  WebToolFindOptions,
  WebToolFindResult,
  WebToolPageState,
  WebToolTabSummary
} from '@shared/workbenchTypes'
import { formatLocalHtmlDisplayPath, isHttpWebUrl, isLocalHtmlFileUrl } from '@shared/localHtmlUrl'
import { formatWebDocLinkMarkdown, isSameAsHomepageUrl } from '@shared/pluginCandidateHelpers'
import { getWebToolActionMeta } from '@shared/webToolActions'
import {
  formatSelectionExcerptMarkdown,
  formatZoomPercent,
  isSameBookmarkUrl,
  normalizeBookmarkTitle
} from '@shared/webToolEnhancements'
import {
  formatFindMatchesAsMarkdown,
  formatFindMatchesAsPlainText,
  pushFindHistory
} from '@shared/webToolFind'
import {
  Button,
  hasOpenPortalMenu,
  IconButton,
  isPageGuideTourOpen,
  PluginSheet,
  StandalonePluginContext,
  Switch
} from '../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../hooks/useHotkeys'
import { copyTextToClipboard } from '../utils/clipboardWrite'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { WebToolActionDrawer } from './WebToolActionDrawer'
import { WebToolBookmarkBar } from './WebToolBookmarkBar'
import { WebToolClipPanel, type WebToolSaveTab } from './WebToolClipPanel'
import { WebToolFindBar, WebToolFindListPanel } from './WebToolFindBar'

interface WebToolPluginModalProps {
  open: boolean
  plugin: PluginManifest | null
  loadPage?: boolean
  initialText?: string | null
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  activeNoteTitle?: string | null
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginWithHandoff?: (targetId: string, payload: PluginHandoffPayload) => Promise<boolean>
  onOpenPluginCenter?: () => void
  onInsertToNote?: (markdown: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, contentMd: string) => void | Promise<boolean | void>
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

export const WebToolPluginModal: React.FC<WebToolPluginModalProps> = ({
  open,
  plugin,
  loadPage = true,
  initialText,
  plugins,
  hasActiveNote = false,
  activeNoteTitle = null,
  canCreateNote = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginWithHandoff,
  onOpenPluginCenter,
  onInsertToNote,
  onCreateNoteWithText,
  onToast
}) => {
  const visible = useContext(StandalonePluginContext)?.visible ?? open
  const [pageState, setPageState] = useState<WebToolPageState>({ status: 'loading' })
  const [tabs, setTabs] = useState<WebToolTabSummary[]>([])
  const tabsRef = useRef<WebToolTabSummary[]>(tabs)
  tabsRef.current = tabs
  const [slow, setSlow] = useState(false)
  const [reloadAttempt, setReloadAttempt] = useState(0)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveTab, setSaveTab] = useState<WebToolSaveTab>('clip')
  const [clipMode, setClipMode] = useState<'article' | 'selection'>('article')
  const [clipTitle, setClipTitle] = useState('')
  const [clipMarkdown, setClipMarkdown] = useState('')
  const [clipCharCount, setClipCharCount] = useState(0)
  const [clipTruncated, setClipTruncated] = useState(false)
  const [clipLoading, setClipLoading] = useState(false)
  const [clipError, setClipError] = useState('')
  const [zoomFactor, setZoomFactor] = useState(1.0)
  const [zoomControlsOpen, setZoomControlsOpen] = useState(false)
  const [addressEditing, setAddressEditing] = useState(false)
  const [addressDraft, setAddressDraft] = useState('')
  const [bookmarks, setBookmarks] = useState<WebToolBookmarkItem[]>([])
  const [bookmarkEditorOpen, setBookmarkEditorOpen] = useState(false)
  const [bookmarkEditingId, setBookmarkEditingId] = useState<string | null>(null)
  const [bookmarkDraftTitle, setBookmarkDraftTitle] = useState('')
  const [bookmarkDraftUrl, setBookmarkDraftUrl] = useState('')
  const [bookmarkDraftError, setBookmarkDraftError] = useState('')
  const [actionDrawerOpen, setActionDrawerOpen] = useState(false)
  const [drawerSnapshot, setDrawerSnapshot] = useState<{ url: string; title: string }>({ url: '', title: '' })
  const [saveTitle, setSaveTitle] = useState('')
  const [saveUrl, setSaveUrl] = useState('')
  const [saveVersion, setSaveVersion] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [keepAlive, setKeepAlive] = useState(false)
  const [credOpen, setCredOpen] = useState(false)
  const [savedCredentials, setSavedCredentials] = useState<WebToolCredentialSummary[]>([])
  const [credentialPrompt, setCredentialPrompt] = useState<WebToolCredentialPrompt | null>(null)
  const [credEditingId, setCredEditingId] = useState<string | null>(null)
  const [credCapturedOrigin, setCredCapturedOrigin] = useState('')
  const [credUsername, setCredUsername] = useState('')
  const [credPassword, setCredPassword] = useState('')
  const [credLabel, setCredLabel] = useState('')
  const [credAutoFill, setCredAutoFill] = useState(true)
  const [credShowPwd, setCredShowPwd] = useState(false)
  const [credSaving, setCredSaving] = useState(false)
  const [credError, setCredError] = useState('')
  const [findOpen, setFindOpen] = useState(false)
  const [findListOpen, setFindListOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatchCase, setFindMatchCase] = useState(false)
  const [findWholeWord, setFindWholeWord] = useState(false)
  const [findUseRegex, setFindUseRegex] = useState(false)
  const [findMultiTerm, setFindMultiTerm] = useState(false)
  const [findTermFilter, setFindTermFilter] = useState<number | null>(null)
  const [findSearching, setFindSearching] = useState(false)
  const [findResult, setFindResult] = useState<WebToolFindResult | null>(null)
  const [findFocusSeq, setFindFocusSeq] = useState(0)
  const [findCopied, setFindCopied] = useState(false)
  const [findHistory, setFindHistory] = useState<string[]>([])
  const viewportRef = useRef<HTMLDivElement>(null)
  const addressInputRef = useRef<HTMLInputElement>(null)
  const copyTimerRef = useRef<number | null>(null)
  const findCopyTimerRef = useRef<number | null>(null)
  const findDebounceTimerRef = useRef<number | null>(null)
  const findHistoryTimerRef = useRef<number | null>(null)
  const findRequestSeqRef = useRef(0)
  const findCommittedKeyRef = useRef('')
  const lastPluginRef = useRef<PluginManifest | null>(plugin)
  if (plugin && plugin.webUrl) lastPluginRef.current = plugin
  const displayPlugin = plugin?.webUrl ? plugin : lastPluginRef.current

  const findHistoryStorageKey = displayPlugin?.id
    ? `mv:webToolFindHistory:${displayPlugin.id}`
    : ''

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    if (findCopyTimerRef.current !== null) window.clearTimeout(findCopyTimerRef.current)
    if (findDebounceTimerRef.current !== null) window.clearTimeout(findDebounceTimerRef.current)
    if (findHistoryTimerRef.current !== null) window.clearTimeout(findHistoryTimerRef.current)
  }, [])

  useEffect(() => {
    if (!findHistoryStorageKey) {
      setFindHistory([])
      return
    }
    try {
      const raw = localStorage.getItem(findHistoryStorageKey)
      const parsed = raw ? JSON.parse(raw) : []
      setFindHistory(
        Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 8)
          : []
      )
    } catch {
      setFindHistory([])
    }
  }, [findHistoryStorageKey])

  const recordFindHistory = (queryValue: string) => {
    const cleaned = queryValue.trim()
    if (!cleaned) return
    setFindHistory((prev) => {
      const next = pushFindHistory(prev, cleaned)
      if (findHistoryStorageKey) {
        try {
          localStorage.setItem(findHistoryStorageKey, JSON.stringify(next))
        } catch {
          // ignore
        }
      }
      return next
    })
  }

  const clearFindHistory = () => {
    setFindHistory([])
    if (findHistoryStorageKey) {
      try {
        localStorage.removeItem(findHistoryStorageKey)
      } catch {
        // ignore
      }
    }
  }

  const buildFindKey = (opts: WebToolFindOptions) =>
    `${opts.query}\0${opts.matchCase ? 1 : 0}${opts.wholeWord ? 1 : 0}${opts.useRegex ? 1 : 0}${opts.multiTerm ? 1 : 0}`

  const executeFindNow = async (override?: Partial<WebToolFindOptions>) => {
    const opts: WebToolFindOptions = {
      query: override?.query ?? findQuery,
      matchCase: override?.matchCase ?? findMatchCase,
      wholeWord: override?.wholeWord ?? findWholeWord,
      useRegex: override?.useRegex ?? findUseRegex,
      multiTerm: override?.multiTerm ?? findMultiTerm,
      silent: override?.silent
    }
    if (findDebounceTimerRef.current !== null) {
      window.clearTimeout(findDebounceTimerRef.current)
      findDebounceTimerRef.current = null
    }
    if (findHistoryTimerRef.current !== null) {
      window.clearTimeout(findHistoryTimerRef.current)
      findHistoryTimerRef.current = null
    }
    const seq = ++findRequestSeqRef.current
    const key = buildFindKey(opts)
    if (!opts.query.trim()) {
      findCommittedKeyRef.current = ''
      setFindSearching(false)
      setFindResult(null)
      setFindTermFilter(null)
      setFindListOpen(false)
      void window.api?.clearWebToolFind?.()
      return null
    }
    setFindSearching(true)
    try {
      const res = await window.api?.findInWebTool?.(opts)
      if (seq !== findRequestSeqRef.current) return null
      findCommittedKeyRef.current = key
      setFindSearching(false)
      if (res) {
        setFindResult(res)
        if (res.total === 0 || res.error || res.engine === 'native') {
          setFindListOpen(false)
        }
        if (res.total > 0 && !res.error) {
          findHistoryTimerRef.current = window.setTimeout(() => {
            findHistoryTimerRef.current = null
            recordFindHistory(opts.query)
          }, 1100)
        }
        return res
      }
      return null
    } catch {
      if (seq === findRequestSeqRef.current) {
        setFindSearching(false)
      }
      return null
    }
  }

  const closeFind = () => {
    if (findDebounceTimerRef.current !== null) {
      window.clearTimeout(findDebounceTimerRef.current)
      findDebounceTimerRef.current = null
    }
    if (findHistoryTimerRef.current !== null) {
      window.clearTimeout(findHistoryTimerRef.current)
      findHistoryTimerRef.current = null
    }
    findRequestSeqRef.current += 1
    findCommittedKeyRef.current = ''
    setFindOpen(false)
    setFindListOpen(false)
    setFindTermFilter(null)
    setFindSearching(false)
    setFindResult(null)
    void window.api?.clearWebToolFind?.()
    void window.api?.focusWebToolPage?.()
  }

  const openFind = (initialQuery?: string) => {
    setFindOpen(true)
    setFindFocusSeq((seq) => seq + 1)
    if (typeof initialQuery === 'string' && initialQuery.trim()) {
      const nextQuery = initialQuery.trim()
      setFindQuery(nextQuery)
      setFindTermFilter(null)
      void executeFindNow({ query: nextQuery })
    } else if (findQuery.trim() && !findResult) {
      void executeFindNow({ query: findQuery })
    }
  }

  const openFindFromHost = async () => {
    setFindOpen(true)
    setFindFocusSeq((seq) => seq + 1)
    try {
      const sel = await window.api?.readWebToolSelection?.()
      if (typeof sel === 'string' && sel.trim() && sel.trim() !== findQuery.trim()) {
        const nextQuery = sel.trim()
        setFindQuery(nextQuery)
        setFindTermFilter(null)
        setFindFocusSeq((seq) => seq + 1)
        void executeFindNow({ query: nextQuery })
        return
      }
    } catch {
      // ignore
    }
    if (findQuery.trim() && !findResult) {
      void executeFindNow({ query: findQuery })
    }
  }

  const stepFind = async (delta: -1 | 1) => {
    if (!findQuery.trim()) return
    const currentKey = buildFindKey({
      query: findQuery,
      matchCase: findMatchCase,
      wholeWord: findWholeWord,
      useRegex: findUseRegex,
      multiTerm: findMultiTerm
    })
    recordFindHistory(findQuery)
    if (findCommittedKeyRef.current !== currentKey || !findResult || findResult.total <= 0) {
      await executeFindNow()
      return
    }
    if (findResult.error) return
    try {
      const res = await window.api?.jumpWebToolFind?.({
        mode: 'step',
        delta,
        termFilter: findTermFilter
      })
      if (!res) return
      if (res.rescanned) {
        setFindResult(res.rescanned)
        return
      }
      setFindResult((prev) =>
        prev
          ? {
              ...prev,
              activeIndex: res.activeIndex,
              total: res.total
            }
          : prev
      )
    } catch {
      // ignore
    }
  }

  const jumpFindToIndex = async (index: number) => {
    if (!findResult || findResult.total <= 0) return
    recordFindHistory(findQuery)
    try {
      const res = await window.api?.jumpWebToolFind?.({
        mode: 'index',
        index
      })
      if (!res) return
      if (res.rescanned) {
        setFindResult(res.rescanned)
        return
      }
      setFindResult((prev) =>
        prev
          ? {
              ...prev,
              activeIndex: res.activeIndex,
              total: res.total
            }
          : prev
      )
    } catch {
      // ignore
    }
  }

  const findActionsRef = useRef({
    findOpen,
    findQuery,
    openFind,
    closeFind,
    stepFind,
    executeFindNow
  })
  findActionsRef.current = {
    findOpen,
    findQuery,
    openFind,
    closeFind,
    stepFind,
    executeFindNow
  }

  useEffect(() => {
    return window.api?.onWebToolFindCommand?.((command) => {
      if (command.action === 'open') {
        findActionsRef.current.openFind(command.initialQuery)
      } else if (command.action === 'next') {
        void findActionsRef.current.stepFind(1)
      } else if (command.action === 'prev') {
        void findActionsRef.current.stepFind(-1)
      } else if (command.action === 'page-changed') {
        if (findActionsRef.current.findOpen && findActionsRef.current.findQuery.trim()) {
          // Rescan silently on dynamic route/query changes so the webpage is never scrolled or squeezed upward.
          void findActionsRef.current.executeFindNow({ silent: true })
        }
      } else if (command.action === 'results-updated') {
        if (
          findActionsRef.current.findOpen &&
          command.result &&
          command.result.query === findActionsRef.current.findQuery
        ) {
          setFindResult(command.result)
          if (command.result.total === 0 || command.result.error || command.result.engine === 'native') {
            setFindListOpen(false)
          }
        }
      }
    })
  }, [])

  // Debounced live search whenever query or search modes change while Find bar is open
  useEffect(() => {
    if (!findOpen) return
    const opts: WebToolFindOptions = {
      query: findQuery,
      matchCase: findMatchCase,
      wholeWord: findWholeWord,
      useRegex: findUseRegex,
      multiTerm: findMultiTerm
    }
    const key = buildFindKey(opts)
    if (key === findCommittedKeyRef.current) return
    if (findDebounceTimerRef.current !== null) {
      window.clearTimeout(findDebounceTimerRef.current)
    }
    if (!findQuery.trim()) {
      void executeFindNow(opts)
      return
    }
    findDebounceTimerRef.current = window.setTimeout(() => {
      findDebounceTimerRef.current = null
      void executeFindNow(opts)
    }, 110)
    return () => {
      if (findDebounceTimerRef.current !== null) {
        window.clearTimeout(findDebounceTimerRef.current)
        findDebounceTimerRef.current = null
      }
    }
  }, [findOpen, findQuery, findMatchCase, findWholeWord, findUseRegex, findMultiTerm])

  useEffect(() => {
    setFindOpen(false)
    setFindListOpen(false)
    setFindQuery('')
    setFindResult(null)
    setFindTermFilter(null)
    findCommittedKeyRef.current = ''
  }, [displayPlugin?.id])

  useLayoutEffect(() => window.api.onWebToolState(setPageState), [])

  useEffect(() => {
    const offTabs = window.api?.onWebToolTabs?.((nextTabs) => {
      if (Array.isArray(nextTabs)) setTabs(nextTabs)
    })
    if (open && visible) {
      void window.api?.listWebToolTabs?.().then((list) => {
        if (Array.isArray(list)) setTabs(list)
      }).catch(() => undefined)
    }
    return () => {
      offTabs?.()
    }
  }, [open, visible, displayPlugin?.id])

  useEffect(() => {
    return window.api?.onWebToolCredentialPrompt?.((prompt) => {
      setCredentialPrompt(prompt)
    })
  }, [])

  const currentHttpOrigin = (() => {
    const candidate = pageState.url ?? displayPlugin?.webUrl ?? ''
    if (!isHttpWebUrl(candidate)) return ''
    try {
      return new URL(candidate).origin.toLowerCase()
    } catch {
      return ''
    }
  })()

  useEffect(() => {
    const id = displayPlugin?.id
    if (!id || !currentHttpOrigin) {
      setSavedCredentials([])
      return
    }
    let active = true
    void window.api
      ?.listWebToolCredentials?.(id, currentHttpOrigin)
      .then((list) => {
        if (active && Array.isArray(list)) setSavedCredentials(list)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [displayPlugin?.id, currentHttpOrigin])

  useEffect(() => {
    const id = displayPlugin?.id
    if (!id) return
    let active = true
    void window.api?.getWebToolKeepAlive?.(id)
      .then((value) => {
        if (active) setKeepAlive(Boolean(value))
      })
      .catch(() => {})
    void window.api?.getWebToolZoom?.(id)
      .then((factor) => {
        if (active && typeof factor === 'number' && Number.isFinite(factor)) {
          setZoomFactor(factor)
        }
      })
      .catch(() => {})
    void window.api?.listWebToolBookmarks?.(id)
      .then((list) => {
        if (active && Array.isArray(list)) setBookmarks(list)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [displayPlugin?.id])

  useEffect(() => {
    if (typeof pageState.zoomFactor === 'number' && Number.isFinite(pageState.zoomFactor)) {
      setZoomFactor(pageState.zoomFactor)
    }
  }, [pageState.zoomFactor])

  useEffect(() => {
    setAddressEditing(false)
    setBookmarkEditorOpen(false)
    setZoomControlsOpen(false)
    setCredOpen(false)
    setCredentialPrompt(null)
    setCredEditingId(null)
    setCredCapturedOrigin('')
    setCredUsername('')
    setCredPassword('')
    setCredLabel('')
    setCredAutoFill(true)
    setCredShowPwd(false)
    setCredError('')
  }, [displayPlugin?.id])

  useEffect(() => {
    if (!addressEditing) return
    const input = addressInputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
  }, [addressEditing])

  const contextActionHandlerRef = useRef<(action: WebToolContextAction) => void>(() => {})

  useEffect(() => {
    return window.api?.onWebToolContextAction?.((action) => {
      contextActionHandlerRef.current(action)
    })
  }, [])

  const hostEnhancementRef = useRef({
    isLocalHtml: false,
    address: '',
    addressEditing: false,
    bookmarkEditorOpen: false,
    credOpen: false,
    cancelAddressEdit: () => {},
    startAddressEdit: () => {},
    closeBookmarkEditor: () => {},
    closeCredentialPanel: () => {},
    createTab: (_url?: string) => {},
    closeTab: (_tabId: string) => {},
    cycleTab: (_delta: -1 | 1) => {}
  })

  useEffect(() => {
    if (!open || !visible) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      const mod = (event.metaKey && !event.ctrlKey) || (event.ctrlKey && !event.metaKey)
      if (mod && event.shiftKey && !event.altKey && event.code === 'KeyW') {
        event.preventDefault()
        event.stopPropagation()
        void window.api?.destroyWebTool?.()
        return
      }
      if (mod && !event.altKey) {
        if (!hostEnhancementRef.current.isLocalHtml) {
          if (!event.shiftKey && event.code === 'KeyT') {
            event.preventDefault()
            event.stopPropagation()
            hostEnhancementRef.current.createTab()
            return
          }
          if (!event.shiftKey && event.code === 'KeyW' && tabsRef.current.length > 1) {
            event.preventDefault()
            event.stopPropagation()
            const activeTab = tabsRef.current.find((t) => t.active)
            if (activeTab) hostEnhancementRef.current.closeTab(activeTab.id)
            return
          }
        }
        if (event.code === 'Equal' || event.code === 'NumpadAdd' || event.key === '+') {
          event.preventDefault()
          event.stopPropagation()
          void window.api?.stepWebToolZoom?.('in').then((next) => {
            if (typeof next === 'number') setZoomFactor(next)
          })
          return
        }
        if (event.code === 'Minus' || event.code === 'NumpadSubtract' || event.key === '-') {
          event.preventDefault()
          event.stopPropagation()
          void window.api?.stepWebToolZoom?.('out').then((next) => {
            if (typeof next === 'number') setZoomFactor(next)
          })
          return
        }
        if (!event.shiftKey && (event.code === 'Digit0' || event.code === 'Numpad0')) {
          event.preventDefault()
          event.stopPropagation()
          void window.api?.stepWebToolZoom?.('reset').then((next) => {
            if (typeof next === 'number') setZoomFactor(next)
          })
          return
        }
        if (!event.shiftKey && event.code === 'KeyL' && !hostEnhancementRef.current.isLocalHtml) {
          event.preventDefault()
          event.stopPropagation()
          hostEnhancementRef.current.startAddressEdit()
          return
        }
      }
      if (!hostEnhancementRef.current.isLocalHtml && event.ctrlKey && !event.metaKey && !event.altKey && event.code === 'Tab' && tabsRef.current.length > 1) {
        event.preventDefault()
        event.stopPropagation()
        hostEnhancementRef.current.cycleTab(event.shiftKey ? -1 : 1)
        return
      }
      if (event.key === 'Escape') {
        if (document.body.querySelector('[data-page-guide], .mv-portal-menu, [role="alertdialog"]')) return
        if (hostEnhancementRef.current.addressEditing) {
          event.preventDefault()
          event.stopPropagation()
          hostEnhancementRef.current.cancelAddressEdit()
          return
        }
        if (hostEnhancementRef.current.bookmarkEditorOpen) {
          event.preventDefault()
          event.stopPropagation()
          hostEnhancementRef.current.closeBookmarkEditor()
          return
        }
        if (hostEnhancementRef.current.credOpen) {
          event.preventDefault()
          event.stopPropagation()
          hostEnhancementRef.current.closeCredentialPanel()
          return
        }
        if (findActionsRef.current.findOpen) {
          const activeEl = document.activeElement
          if (activeEl instanceof HTMLElement && activeEl.hasAttribute('data-web-tool-find-subfilter')) return
          event.preventDefault()
          event.stopPropagation()
          findActionsRef.current.closeFind()
          return
        }
      }
      if (!findActionsRef.current.findOpen) return
      if ((mod && !event.altKey && event.code === 'KeyG') || (!mod && !event.altKey && event.code === 'F3')) {
        event.preventDefault()
        event.stopPropagation()
        void findActionsRef.current.stepFind(event.shiftKey ? -1 : 1)
      }
    }
    // Use capture phase so Escape closes inner docked editors/Find bar before Sheet closes the window.
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [open, visible])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!open || !loadPage || !visible || !viewport) return
    let frame = 0
    let previousLayout = ''
    const update = () => {
      frame = 0
      const { x, y, width, height } = viewport.getBoundingClientRect()
      if (width <= 0 || height <= 0) return
      // 原生网页区域位于 DOM 上方，打开指引、菜单或弹窗时让出该区域。
      // 独立窗口在首帧显屏前已隐藏且会在 win.show() 前移除 #mv-boot-splash，因此无需因 splash 推迟首帧显示网页。
      const uncovered = !document.body.querySelector('[data-page-guide], .mv-portal-menu, [aria-modal="true"]')
      const layout = `${x},${y},${width},${height},${uncovered}`
      if (layout === previousLayout) return
      previousLayout = layout
      window.api.setWebToolLayout({ x, y, width, height }, uncovered)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(viewport)
    const overlays = new MutationObserver(schedule)
    overlays.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    update()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      resize.disconnect()
      overlays.disconnect()
      window.removeEventListener('resize', schedule)
      window.api.setWebToolLayout(null, false)
    }
  }, [open, loadPage, visible])

  useEffect(() => {
    setSlow(false)
    if (!open || !visible || !loadPage || pageState.status !== 'loading') return
    // Title updates and redirects can arrive while the same page is still loading.
    const timer = window.setTimeout(() => setSlow(true), 6000)
    return () => window.clearTimeout(timer)
  }, [open, visible, loadPage, pageState.status, reloadAttempt])

  if (!displayPlugin || !displayPlugin.webUrl) return null
  const isLocalHtml = isLocalHtmlFileUrl(displayPlugin.webUrl)
  const address = pageState.url ?? displayPlugin.webUrl
  const displayAddress = isLocalHtml ? formatLocalHtmlDisplayPath(address) : address
  const isDevDocs = displayPlugin.id === 'web.devdocs'
  const dedicatedAction = getWebToolActionMeta(displayPlugin.id)
  const isHomepage = !isLocalHtml && isSameAsHomepageUrl(saveUrl || address, displayPlugin.webUrl)
  const saveActionLabel = isDevDocs ? '剪藏 / 保存' : isLocalHtml ? '剪藏 / 引用' : '剪藏 / 保存'
  const activeBookmark = !isLocalHtml ? bookmarks.find((b) => isSameBookmarkUrl(b.url, address)) ?? null : null
  const isZoomed = Math.abs(zoomFactor - 1) > 0.005

  const startAddressEdit = () => {
    if (isLocalHtml) return
    if (findOpen) closeFind()
    setAddressDraft(address)
    setAddressEditing(true)
  }

  const cancelAddressEdit = () => {
    setAddressEditing(false)
    void window.api?.focusWebToolPage?.()
  }

  const commitAddressEdit = async () => {
    if (isLocalHtml) return
    const res = await window.api?.navigateWebTool?.(addressDraft)
    if (!res?.ok) {
      onToast?.(res?.error || '网址格式不正确', 'error')
      return
    }
    setAddressEditing(false)
    void window.api?.focusWebToolPage?.()
  }

  const stepZoom = async (direction: 'in' | 'out' | 'reset') => {
    try {
      const next = await window.api?.stepWebToolZoom?.(direction)
      if (typeof next === 'number' && Number.isFinite(next)) {
        setZoomFactor(next)
      }
    } catch {
      // ignore
    }
  }

  const openBookmarkEditorFor = (params: { id?: string | null; title: string; url: string }) => {
    if (isLocalHtml) return
    setBookmarkEditingId(params.id ?? null)
    setBookmarkDraftTitle(normalizeBookmarkTitle(params.title, params.url))
    setBookmarkDraftUrl(params.url)
    setBookmarkDraftError('')
    setBookmarkEditorOpen(true)
  }

  const handleToggleCurrentBookmark = async () => {
    if (isLocalHtml) return
    let liveUrl = address
    let liveTitle = pageState.title?.trim() || displayPlugin.name
    try {
      const info = await window.api.getWebToolPageInfo?.()
      if (info?.url) liveUrl = info.url
      if (info?.title?.trim()) liveTitle = info.title.trim()
    } catch {
      // fallback
    }
    const existing = bookmarks.find((b) => isSameBookmarkUrl(b.url, liveUrl))
    openBookmarkEditorFor({
      id: existing?.id ?? null,
      title: existing?.title ?? liveTitle,
      url: existing?.url ?? liveUrl
    })
  }

  const handleSaveBookmarkDraft = async () => {
    if (!displayPlugin?.id) return
    setBookmarkDraftError('')
    try {
      const next = await window.api.saveWebToolBookmark(displayPlugin.id, {
        id: bookmarkEditingId ?? undefined,
        title: bookmarkDraftTitle,
        url: bookmarkDraftUrl
      })
      setBookmarks(next)
      setBookmarkEditorOpen(false)
      onToast?.(bookmarkEditingId ? '已更新子书签' : '已收藏到子书签', 'success')
    } catch (err) {
      setBookmarkDraftError(err instanceof Error ? err.message : '保存书签失败')
    }
  }

  const handleDeleteBookmark = async (bookmarkId: string) => {
    if (!displayPlugin?.id) return
    try {
      const next = await window.api.deleteWebToolBookmark(displayPlugin.id, bookmarkId)
      setBookmarks(next)
      onToast?.('已移除子书签', 'info')
    } catch {
      onToast?.('移除子书签失败', 'error')
    }
  }

  const handleNavigateBookmark = async (targetUrl: string) => {
    const res = await window.api?.navigateWebTool?.(targetUrl)
    if (res && !res.ok) {
      onToast?.(res.error || '打开书签失败', 'error')
    }
  }

  const handleCreateTab = async (url?: string) => {
    if (isLocalHtml) return
    try {
      const res = await window.api?.createWebToolTab?.(url)
      if (res && !res.ok) {
        onToast?.(res.error || '新建标签页失败', 'info')
        return
      }
      if (res?.tabs) setTabs(res.tabs)
      setFindListOpen(false)
      setFindResult(null)
    } catch {
      onToast?.('新建标签页失败', 'error')
    }
  }

  const handleSwitchTab = async (tabId: string) => {
    try {
      const nextTabs = await window.api?.switchWebToolTab?.(tabId)
      if (Array.isArray(nextTabs)) setTabs(nextTabs)
      setFindListOpen(false)
      setFindResult(null)
    } catch {
      // ignore
    }
  }

  const handleCloseTab = async (tabId: string) => {
    try {
      const nextTabs = await window.api?.closeWebToolTab?.(tabId)
      if (Array.isArray(nextTabs)) setTabs(nextTabs)
      setFindListOpen(false)
      setFindResult(null)
    } catch {
      // ignore
    }
  }

  const handleCycleTab = async (delta: -1 | 1) => {
    const list = tabsRef.current
    if (list.length <= 1) return
    const curIdx = Math.max(0, list.findIndex((t) => t.active))
    const nextIdx = (curIdx + delta + list.length) % list.length
    const target = list[nextIdx]
    if (target) await handleSwitchTab(target.id)
  }

  const runClipExtract = async (mode: 'article' | 'selection') => {
    setClipMode(mode)
    setClipLoading(true)
    setClipError('')
    try {
      const res = await window.api?.clipWebToolMarkdown?.(mode)
      if (!res || !res.ok) {
        setClipMarkdown('')
        setClipCharCount(0)
        setClipTruncated(false)
        setClipError(res?.error || '提取网页正文失败')
        return
      }
      setClipTitle(res.title || pageState.title?.trim() || displayPlugin.name)
      setClipMarkdown(res.markdown)
      setClipCharCount(res.charCount)
      setClipTruncated(Boolean(res.truncated))
    } catch {
      setClipMarkdown('')
      setClipCharCount(0)
      setClipError('提取网页正文失败，请重试')
    } finally {
      setClipLoading(false)
    }
  }

  const openSavePanel = async (
    initialTab: WebToolSaveTab = isDevDocs ? 'link' : 'clip',
    initialClipMode: 'article' | 'selection' = 'article'
  ) => {
    setActionDrawerOpen(false)
    setCredOpen(false)
    resetCredentialDraft()
    setSaveError('')
    let liveUrl = address
    let liveTitle = pageState.title?.trim() || displayPlugin.name
    try {
      const info = await window.api.getWebToolPageInfo?.()
      if (info?.url) liveUrl = info.url
      if (info?.title?.trim()) liveTitle = info.title.trim()
    } catch {
      // fall back to latest pageState
    }
    setSaveUrl(liveUrl)
    setSaveTitle(liveTitle)
    setSaveVersion('')
    setClipTitle(liveTitle)
    setSaveTab(initialTab)
    setSaveOpen(true)
    if (initialTab === 'clip') {
      void runClipExtract(initialClipMode)
    }
  }

  const handleCopyClipMarkdown = async () => {
    if (!clipMarkdown.trim()) return
    const ok = await copyTextToClipboard(clipMarkdown)
    onToast?.(ok ? '已复制剪藏 Markdown' : '复制失败', ok ? 'success' : 'error')
  }

  const handleInsertClipMarkdown = async () => {
    if (!onInsertToNote || !hasActiveNote || saving || !clipMarkdown.trim()) return
    setSaving(true)
    try {
      const ok = await onInsertToNote(clipMarkdown)
      if (ok !== false) {
        setSaveOpen(false)
        onToast?.(`已剪藏到${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`, 'success')
      }
    } finally {
      setSaving(false)
    }
  }

  const handleCreateNoteWithClip = async () => {
    if (!onCreateNoteWithText || !canCreateNote || saving || !clipMarkdown.trim()) return
    setSaving(true)
    try {
      const noteTitle = clipTitle.trim() || displayPlugin.name
      const body = `# ${noteTitle}\n\n${clipMarkdown}`
      const ok = await onCreateNoteWithText(noteTitle, body)
      if (ok !== false) {
        setSaveOpen(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const resetCredentialDraft = () => {
    setCredEditingId(null)
    setCredCapturedOrigin('')
    setCredUsername('')
    setCredPassword('')
    setCredLabel('')
    setCredAutoFill(true)
    setCredShowPwd(false)
    setCredError('')
  }

  const closeCredentialPanel = () => {
    setCredOpen(false)
    resetCredentialDraft()
    void window.api?.focusWebToolPage?.()
  }

  hostEnhancementRef.current = {
    isLocalHtml,
    address,
    addressEditing,
    bookmarkEditorOpen,
    credOpen,
    cancelAddressEdit,
    startAddressEdit,
    closeBookmarkEditor: () => setBookmarkEditorOpen(false),
    closeCredentialPanel,
    createTab: (url) => { void handleCreateTab(url) },
    closeTab: (tabId) => { void handleCloseTab(tabId) },
    cycleTab: (delta) => { void handleCycleTab(delta) }
  }

  contextActionHandlerRef.current = (action) => {
    if (action.action === 'insert-selection') {
      const md = formatSelectionExcerptMarkdown({
        text: action.text,
        pageTitle: action.title || displayPlugin.name,
        pageUrl: action.url || address
      })
      if (!md) return
      if (hasActiveNote && onInsertToNote) {
        void Promise.resolve(onInsertToNote(md)).then((ok) => {
          if (ok !== false) {
            onToast?.(`已摘录到${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`, 'success')
          }
        })
      } else {
        void copyTextToClipboard(md).then((ok) => {
          onToast?.(
            ok ? '主窗口暂无解锁笔记，已复制带出处的摘录到剪贴板' : '复制摘录失败',
            ok ? 'info' : 'error'
          )
        })
      }
      return
    }
    if (action.action === 'send-to-ai') {
      void window.api
        ?.sendPluginMaterialToAi?.({
          id: `web-ai-${Date.now()}`,
          sourcePluginId: displayPlugin.id,
          sourceLabel: displayPlugin.name,
          taskPreset: 'file-analyze',
          instruction: '请结合以下来自在线网页的摘录内容，简明扼要地解释核心含义并整理要点。',
          items: [
            {
              id: 'web-selection',
              label: action.title || action.url || displayPlugin.name,
              text: action.text
            }
          ],
          createdAt: Date.now()
        })
        .then(() => onToast?.('已发送选中内容到 AI 助手', 'success'))
        .catch((err) => onToast?.(err instanceof Error ? err.message : '发送到 AI 助手失败', 'error'))
      return
    }
    if (action.action === 'send-to-plugin') {
      if (!onOpenPluginWithHandoff) return
      const createdAt = Date.now()
      const id = `web-handoff-${createdAt}`
      const payload: PluginHandoffPayload =
        action.targetPluginId === 'builtin.json-workbench'
          ? {
              id,
              kind: 'json-response-snippet',
              sourcePluginId: displayPlugin.id,
              title: action.title || displayPlugin.name,
              jsonText: action.text,
              sourcePath: action.url,
              createdAt
            }
          : {
              id,
              kind: 'text-transfer',
              sourcePluginId: displayPlugin.id,
              label: action.title || displayPlugin.name,
              text: action.text,
              createdAt
            }
      void onOpenPluginWithHandoff(action.targetPluginId, payload)
      return
    }
    if (action.action === 'ocr-image') {
      if (!onOpenPluginWithHandoff) return
      void onOpenPluginWithHandoff('builtin.ocr-tool', {
        id: `web-ocr-${Date.now()}`,
        kind: 'ocr-image-data',
        sourcePluginId: displayPlugin.id,
        dataUrl: action.dataUrl,
        createdAt: Date.now()
      })
      return
    }
    if (action.action === 'clip-page') {
      void openSavePanel('clip', action.mode)
      return
    }
    if (action.action === 'add-bookmark') {
      const existing = bookmarks.find((b) => isSameBookmarkUrl(b.url, action.url))
      openBookmarkEditorFor({
        id: existing?.id ?? null,
        title: existing?.title ?? action.title,
        url: action.url
      })
    }
  }

  const openDedicatedDrawer = async () => {
    setSaveOpen(false)
    setCredOpen(false)
    resetCredentialDraft()
    let liveUrl = address
    let liveTitle = pageState.title?.trim() || displayPlugin.name
    try {
      const info = await window.api.getWebToolPageInfo?.()
      if (info?.url) liveUrl = info.url
      if (info?.title?.trim()) liveTitle = info.title.trim()
    } catch {
      // fallback
    }
    setDrawerSnapshot({ url: liveUrl, title: liveTitle })
    setActionDrawerOpen(true)
  }

  const buildSaveResult = () =>
    formatWebDocLinkMarkdown({
      title: saveTitle,
      url: saveUrl,
      version: isDevDocs ? saveVersion : '',
      isHomepageSource: isHomepage
    })

  const handleCopyDocLink = async () => {
    const res = buildSaveResult()
    if (!res.ok) {
      setSaveError(res.error)
      return
    }
    setSaveError('')
    try {
      const ok = await copyTextToClipboard(res.markdown)
      if (!ok) {
        setSaveError('复制链接失败')
        return
      }
      onToast?.('已复制 Markdown 链接', 'success')
    } catch {
      setSaveError('复制链接失败')
    }
  }

  const handleInsertDocLink = async () => {
    if (!onInsertToNote || !hasActiveNote || saving) return
    const res = buildSaveResult()
    if (!res.ok) {
      setSaveError(res.error)
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      const ok = await onInsertToNote(res.markdown)
      if (ok !== false) {
        setSaveOpen(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleCreateNoteWithDocLink = async () => {
    if (!onCreateNoteWithText || !canCreateNote || saving) return
    const res = buildSaveResult()
    if (!res.ok) {
      setSaveError(res.error)
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      const noteTitle = saveTitle.trim() || displayPlugin.name
      const body = `# ${noteTitle}\n\n${res.markdown}\n`
      const ok = await onCreateNoteWithText(noteTitle, body)
      if (ok !== false) {
        setSaveOpen(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const reload = () => {
    setReloadAttempt((attempt) => attempt + 1)
    void window.api.reloadWebTool().catch(() =>
      setPageState({ status: 'error', message: '网页视图不可用，请重新打开插件' })
    )
  }
  const goBack = () => {
    void window.api?.goBackWebTool?.().catch(() => undefined)
  }
  const goForward = () => {
    void window.api?.goForwardWebTool?.().catch(() => undefined)
  }
  const openExternal = async () => {
    if (window.api?.openWebToolExternal) {
      try {
        const opened = await window.api.openWebToolExternal()
        if (!opened && isLocalHtml) {
          onToast?.('找不到本地 HTML 文件，无法在外部打开', 'error')
        }
        return
      } catch {
        if (isLocalHtml) {
          onToast?.('外部打开本地 HTML 文件失败', 'error')
          return
        }
      }
    }
    try {
      const parsed = new URL(address)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer')
      }
    } catch {
      // ignore invalid url
    }
  }
  const handleRevealLocalFile = async () => {
    try {
      const ok = await window.api?.revealWebToolLocalFile?.()
      if (!ok) {
        onToast?.('找不到该本地文件或其所在目录', 'error')
      }
    } catch {
      onToast?.('定位本地文件失败', 'error')
    }
  }
  const copyUrl = () => {
    void copyTextToClipboard(displayAddress).then((ok) => {
      if (!ok) return
      setCopiedUrl(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedUrl(false), 1400)
    })
  }

  const toggleKeepAlive = async () => {
    if (!displayPlugin?.id) return
    try {
      const next = await window.api.setWebToolKeepAlive(displayPlugin.id, !keepAlive)
      setKeepAlive(next)
      onToast?.(
        next ? '已开启后台保活，点 × 仅隐藏' : '已关闭后台保活，点 × 立即释放内存',
        'info'
      )
    } catch {
      onToast?.('更新保活设置失败', 'error')
    }
  }

  const destroyCurrentWebTool = () => {
    void window.api?.destroyWebTool?.()
  }

  const refreshCredentials = async () => {
    if (!displayPlugin?.id || !currentHttpOrigin) return
    try {
      const list = await window.api?.listWebToolCredentials?.(displayPlugin.id, currentHttpOrigin)
      if (Array.isArray(list)) setSavedCredentials(list)
    } catch {
      // ignore
    }
  }

  const toggleCredentialPanel = () => {
    if (credOpen) {
      closeCredentialPanel()
      return
    }
    setSaveOpen(false)
    setActionDrawerOpen(false)
    resetCredentialDraft()
    setCredOpen(true)
    void refreshCredentials()
  }

  const startEditCredential = (cred: WebToolCredentialSummary) => {
    setCredEditingId(cred.id)
    setCredCapturedOrigin(cred.origin)
    setCredUsername(cred.username)
    setCredPassword('')
    setCredLabel(cred.label ?? '')
    setCredAutoFill(cred.autoFill)
    setCredShowPwd(false)
    setCredError('')
  }

  const handleCaptureLiveForm = async () => {
    setCredError('')
    try {
      const live = await window.api?.captureWebToolFormCredential?.()
      if (!live || (!live.username && !live.password)) {
        setCredError('未在当前页面检测到已填写的登录表单，可手动输入后保存')
        return
      }
      if (live.origin) setCredCapturedOrigin(live.origin)
      if (live.username) setCredUsername(live.username)
      if (live.password) setCredPassword(live.password)
      onToast?.('已读取当前页面的登录表单内容，核对后点击保存即可', 'info')
    } catch {
      setCredError('读取页面表单失败，请手动输入账号密码')
    }
  }

  const handleSaveCredential = async () => {
    const targetOrigin = credCapturedOrigin || currentHttpOrigin
    if (!displayPlugin?.id || !targetOrigin || credSaving) return
    const username = credUsername.trim()
    if (!credEditingId && !credPassword) {
      setCredError('请输入登录密码')
      return
    }
    setCredError('')
    setCredSaving(true)
    try {
      const res = await window.api.saveWebToolCredential({
        id: credEditingId ?? undefined,
        pluginId: displayPlugin.id,
        origin: targetOrigin,
        label: credLabel.trim(),
        username,
        password: credPassword || undefined,
        autoFill: credAutoFill
      })
      setSavedCredentials(res.credentials)
      const wasEditing = Boolean(credEditingId)
      const willAutoFill = credAutoFill
      resetCredentialDraft()
      onToast?.(
        wasEditing
          ? `已更新${username ? `账号「${username}」` : '登录密码'}${willAutoFill ? '（自动填充已开启）' : ''}`
          : `已加密保存${username ? `账号「${username}」` : '登录密码'}${willAutoFill ? '（下次打开自动填充）' : ''}`,
        'success'
      )
    } catch (err) {
      setCredError(err instanceof Error ? err.message : '保存账号密码失败')
    } finally {
      setCredSaving(false)
    }
  }

  const handleFillCredential = async (cred: WebToolCredentialSummary) => {
    try {
      const res = await window.api?.fillWebToolCredential?.(cred.id)
      const ok = typeof res === 'boolean' ? res : Boolean(res?.ok)
      if (ok) {
        onToast?.(
          cred.username ? `已自动填入账号「${cred.username}」` : '已自动填入登录密码',
          'success'
        )
        closeCredentialPanel()
      } else {
        const errMsg = typeof res === 'object' && res?.error ? res.error : '当前页面未找到可填入的登录密码框'
        const isDecryptErr = typeof res === 'object' && (res?.reason === 'decrypt-failed' || res?.reason === 'crypto-unavailable')
        if (isDecryptErr) setCredError(errMsg)
        onToast?.(errMsg, isDecryptErr ? 'error' : 'info')
      }
    } catch {
      onToast?.('填入账号密码失败', 'error')
    }
  }

  const handleToggleCredAutoFill = async (cred: WebToolCredentialSummary, nextAutoFill: boolean) => {
    if (!displayPlugin?.id || !currentHttpOrigin) return
    try {
      const res = await window.api.saveWebToolCredential({
        id: cred.id,
        pluginId: displayPlugin.id,
        origin: cred.origin,
        username: cred.username,
        autoFill: nextAutoFill
      })
      setSavedCredentials(res.credentials)
      if (credEditingId === cred.id) {
        setCredAutoFill(nextAutoFill)
      }
    } catch {
      onToast?.('更新自动填充设置失败', 'error')
    }
  }

  const handleDeleteCredential = async (cred: WebToolCredentialSummary) => {
    if (!displayPlugin?.id) return
    try {
      const next = await window.api.deleteWebToolCredential(
        cred.id,
        displayPlugin.id,
        currentHttpOrigin || undefined
      )
      setSavedCredentials(next)
      if (credEditingId === cred.id) {
        resetCredentialDraft()
      }
      onToast?.(`已移除已存账号「${cred.username}」`, 'info')
    } catch {
      onToast?.('删除已存账号失败', 'error')
    }
  }

  const handleConfirmPendingCredential = async () => {
    try {
      const res = await window.api?.confirmPendingWebToolCredential?.()
      setCredentialPrompt(null)
      if (res?.ok) {
        const targetOrigin = res.origin || currentHttpOrigin
        if (displayPlugin?.id && targetOrigin) {
          const list = await window.api?.listWebToolCredentials?.(displayPlugin.id, targetOrigin).catch(() => null)
          if (Array.isArray(list)) setSavedCredentials(list)
        } else {
          await refreshCredentials()
        }
        onToast?.(
          res.username
            ? `已加密记住账号「${res.username}」（仅当前站点自动填充）`
            : '已加密记住此站点登录密码（下次打开自动填充）',
          'success'
        )
      } else if (res?.error) {
        onToast?.(res.error, 'error')
      }
    } catch {
      setCredentialPrompt(null)
      onToast?.('保存账号密码失败', 'error')
    }
  }

  const handleDismissPendingCredential = () => {
    setCredentialPrompt(null)
    void window.api?.dismissPendingWebToolCredential?.()
  }

  const getExportFindItems = (overrideItems?: WebToolFindMatchItem[]): WebToolFindMatchItem[] => {
    if (overrideItems) return overrideItems
    const raw = findResult?.items ?? []
    if (findTermFilter === null) return raw
    return raw.filter((item) => item.termIndex === findTermFilter)
  }

  const handleCopyFindMatches = async (overrideItems?: WebToolFindMatchItem[]) => {
    const items = getExportFindItems(overrideItems)
    const text = formatFindMatchesAsPlainText(items)
    if (!text) return
    recordFindHistory(findQuery)
    const ok = await copyTextToClipboard(text)
    if (!ok) {
      onToast?.('复制命中结果失败', 'error')
      return
    }
    setFindCopied(true)
    if (findCopyTimerRef.current !== null) window.clearTimeout(findCopyTimerRef.current)
    findCopyTimerRef.current = window.setTimeout(() => setFindCopied(false), 1400)
    const lineCount = text.split('\n').length
    onToast?.(`已复制 ${lineCount} 条命中所在行`, 'success')
  }

  const handleInsertFindMatches = async (overrideItems?: WebToolFindMatchItem[]) => {
    if (!onInsertToNote || !hasActiveNote) return
    const items = getExportFindItems(overrideItems)
    if (items.length === 0) return
    recordFindHistory(findQuery)
    let liveUrl = address
    let liveTitle = pageState.title?.trim() || displayPlugin.name
    try {
      const info = await window.api.getWebToolPageInfo?.()
      if (info?.url) liveUrl = info.url
      if (info?.title?.trim()) liveTitle = info.title.trim()
    } catch {
      // fallback to state
    }
    const markdown = formatFindMatchesAsMarkdown({
      pageTitle: liveTitle,
      pageUrl: liveUrl,
      query: findQuery,
      total: findTermFilter === null ? (findResult?.total ?? items.length) : items.length,
      items
    })
    const ok = await onInsertToNote(markdown)
    if (ok !== false) {
      onToast?.(
        `已将搜索摘录插入${activeNoteTitle ? `《${activeNoteTitle}》` : '当前笔记'}`,
        'success'
      )
    }
  }

  return (
    <PluginSheet
      pluginId={displayPlugin.id}
      pageGuide={getPluginPageGuide(displayPlugin.id, displayPlugin.name, displayPlugin)}
      open={open}
      title={displayPlugin.name}
      icon={
        isLocalHtml ? (
          <FileCode2 className="w-4 h-4 text-accent" strokeWidth={2} />
        ) : (
          <Globe className="w-4 h-4 text-accent" strokeWidth={2} />
        )
      }
      closeOnBackdrop={false}
      maximizable
      closeLabel={keepAlive ? '隐藏到后台（保活中）' : '关闭并释放内存'}
      onFind={() => void openFindFromHost()}
      headerExtra={
        <PluginQuickSwitcher
          plugins={plugins}
          activeId={displayPlugin.id}
          onSwitchPlugin={onSwitchPlugin}
          onOpenPluginCenter={onOpenPluginCenter}
        />
      }
      onClose={onClose}
    >
      <div className="relative flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        {!isLocalHtml && tabs.length > 1 && (
          <div
            data-web-tool-tabs
            role="tablist"
            aria-label="网页标签页"
            className="h-8 shrink-0 px-2 border-b border-separator/70 bg-list/70 dark:bg-sidebar/60 flex items-center gap-1 overflow-x-auto mv-thin-scroll"
          >
            {tabs.map((tab) => (
              <div
                key={tab.id}
                role="tab"
                aria-selected={tab.active}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    void handleCloseTab(tab.id)
                  }
                }}
                className={`group inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md border text-caption max-w-48 shrink-0 transition-colors ${
                  tab.active
                    ? 'border-accent/60 bg-window text-primary font-medium'
                    : 'border-transparent bg-transparent text-secondary hover:bg-subtle hover:text-primary'
                }`}
              >
                <button
                  type="button"
                  data-composite-row
                  title={`${tab.title}\n${tab.url}`}
                  onClick={() => {
                    if (!tab.active) void handleSwitchTab(tab.id)
                  }}
                  className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-left focus:outline-none"
                >
                  {tab.status === 'loading' ? (
                    <Loader2 className="w-3 h-3 shrink-0 animate-spin text-accent" strokeWidth={1.75} />
                  ) : (
                    <Globe
                      className={`w-3 h-3 shrink-0 ${tab.active ? 'text-accent' : 'text-tertiary'}`}
                      strokeWidth={1.75}
                    />
                  )}
                  <span className="truncate">{tab.title}</span>
                </button>
                <button
                  type="button"
                  data-composite-row
                  aria-label={`关闭标签页 ${tab.title}`}
                  title="关闭标签页"
                  onClick={() => void handleCloseTab(tab.id)}
                  className="w-4 h-4 shrink-0 inline-flex items-center justify-center rounded-sm text-tertiary hover:bg-subtle hover:text-primary"
                >
                  <X className="w-3 h-3" strokeWidth={1.75} />
                </button>
              </div>
            ))}
            <IconButton
              size="xs"
              label="新建标签页 (⌘T / Ctrl+T)"
              onClick={() => void handleCreateTab()}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        )}
        <div data-guide-target="web-tool-navigation" className="h-9 shrink-0 px-3 border-b border-separator/70 bg-list/50 dark:bg-sidebar/40 flex items-center gap-1.5">
          {pageState.canGoBack && (
            <IconButton size="xs" label="返回上一页" onClick={goBack}>
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          {pageState.canGoForward && (
            <IconButton size="xs" label="前进下一页" onClick={goForward}>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton size="xs" label={isLocalHtml ? '重新加载本地 HTML' : '重新加载网页'} onClick={reload}>
            <RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          {findOpen ? (
            <WebToolFindBar
              query={findQuery}
              matchCase={findMatchCase}
              wholeWord={findWholeWord}
              useRegex={findUseRegex}
              multiTerm={findMultiTerm}
              termFilter={findTermFilter}
              listOpen={findListOpen}
              searching={findSearching}
              result={findResult}
              history={findHistory}
              focusSeq={findFocusSeq}
              hasActiveNote={hasActiveNote}
              activeNoteTitle={activeNoteTitle}
              canInsertToNote={Boolean(onInsertToNote)}
              copiedFeedback={findCopied}
              onQueryChange={(next) => {
                setFindQuery(next)
                setFindTermFilter(null)
              }}
              onToggleMatchCase={() => setFindMatchCase((v) => !v)}
              onToggleWholeWord={() => setFindWholeWord((v) => !v)}
              onToggleRegex={() => {
                setFindUseRegex((v) => !v)
                setFindTermFilter(null)
              }}
              onToggleMultiTerm={() => {
                setFindMultiTerm((v) => !v)
                setFindTermFilter(null)
              }}
              onSelectTermFilter={(termIdx) => {
                setFindTermFilter(termIdx)
                if (termIdx !== null && findResult?.items?.length) {
                  const firstOfTerm = findResult.items.find((item) => item.termIndex === termIdx)
                  if (firstOfTerm) void jumpFindToIndex(firstOfTerm.index)
                }
              }}
              onStep={(delta) => void stepFind(delta)}
              onRescan={() => void executeFindNow()}
              onToggleList={() => setFindListOpen((v) => !v)}
              onCopyMatches={() => void handleCopyFindMatches()}
              onInsertMatches={() => void handleInsertFindMatches()}
              onPickHistory={(val) => {
                setFindQuery(val)
                setFindTermFilter(null)
                setFindFocusSeq((seq) => seq + 1)
                void executeFindNow({ query: val })
              }}
              onClearHistory={clearFindHistory}
              onClose={closeFind}
            />
          ) : (
            <>
              <div
                className={`flex-1 min-w-0 h-6 px-2 rounded-md border bg-window flex items-center gap-1.5 text-caption font-mono text-secondary transition-colors ${
                  addressEditing ? 'border-accent' : 'border-separator/70'
                }`}
              >
                {isLocalHtml ? (
                  <FileCode2 className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
                ) : (
                  <Globe className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                )}
                {addressEditing && !isLocalHtml ? (
                  <input
                    ref={addressInputRef}
                    type="text"
                    value={addressDraft}
                    data-web-tool-address-input
                    aria-label="编辑网页地址并回车跳转"
                    onChange={(e) => setAddressDraft(e.target.value)}
                    onBlur={() => setAddressEditing(false)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.stopPropagation()
                        void commitAddressEdit()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        cancelAddressEdit()
                      }
                    }}
                    placeholder="输入网址或 /路径，回车跳转…"
                    className="flex-1 min-w-0 bg-transparent text-primary focus:outline-none select-text"
                  />
                ) : (
                  <button
                    type="button"
                    data-composite-row
                    disabled={isLocalHtml}
                    onClick={startAddressEdit}
                    title={isLocalHtml ? displayAddress : `${displayAddress}\n点击编辑网址（⌘L / Ctrl+L）`}
                    className={`flex-1 min-w-0 text-left truncate focus:outline-none ${
                      isLocalHtml ? 'cursor-default select-text' : 'cursor-text hover:text-primary'
                    }`}
                  >
                    {displayAddress}
                  </button>
                )}
                {!isLocalHtml && !addressEditing && (
                  <IconButton
                    size="xs"
                    nativeTooltip
                    data-web-tool-bookmark-trigger
                    label={activeBookmark ? `已收藏：${activeBookmark.title}（点击编辑或移除）` : '收藏当前页为常用子书签'}
                    aria-label={activeBookmark ? '编辑当前页子书签' : '收藏当前页为子书签'}
                    onClick={() => void handleToggleCurrentBookmark()}
                    className={`w-5 h-5 hover:bg-transparent ${
                      activeBookmark ? 'text-warning hover:text-warning' : 'text-tertiary hover:text-primary'
                    }`}
                  >
                    <Star
                      className={`w-3 h-3 ${activeBookmark ? 'fill-current' : ''}`}
                      strokeWidth={1.75}
                    />
                  </IconButton>
                )}
              </div>
              <IconButton size="xs" label={isLocalHtml ? '复制本地文件路径' : '复制网址'} onClick={copyUrl}>
                {copiedUrl ? (
                  <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
              </IconButton>
              {zoomControlsOpen || isZoomed ? (
                <div
                  data-web-tool-zoom-controls
                  className="inline-flex items-center gap-0.5 h-6 px-1 rounded-md border border-separator/80 bg-window shrink-0"
                >
                  <IconButton size="xs" label="缩小网页 (⌘- / Ctrl+-)" onClick={() => void stepZoom('out')}>
                    <ZoomOut className="w-3 h-3" strokeWidth={1.75} />
                  </IconButton>
                  <button
                    type="button"
                    data-composite-row
                    title="点击重置缩放为 100% (⌘0 / Ctrl+0)"
                    onClick={() => {
                      if (isZoomed) void stepZoom('reset')
                      else setZoomControlsOpen(false)
                    }}
                    className="px-1 font-mono text-micro tabular-nums text-secondary hover:text-primary"
                  >
                    {formatZoomPercent(zoomFactor)}
                  </button>
                  <IconButton size="xs" label="放大网页 (⌘+ / Ctrl++)" onClick={() => void stepZoom('in')}>
                    <ZoomIn className="w-3 h-3" strokeWidth={1.75} />
                  </IconButton>
                </div>
              ) : (
                <IconButton
                  size="xs"
                  data-web-tool-zoom-trigger
                  label="网页缩放（⌘/Ctrl + / - / 0，按站点记忆）"
                  onClick={() => setZoomControlsOpen(true)}
                >
                  <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              <IconButton
                size="xs"
                active={findOpen}
                aria-pressed={findOpen}
                shortcut="Mod+F"
                data-web-tool-find-trigger
                label="页内搜索（多词高亮 / 正则 / 动态自动更新）"
                onClick={() => (findOpen ? closeFind() : void openFindFromHost())}
              >
                <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              {isLocalHtml && (
                <IconButton size="xs" label="在文件夹中显示本地 HTML" onClick={() => void handleRevealLocalFile()}>
                  <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {!isLocalHtml && currentHttpOrigin && (
                <IconButton
                  size="xs"
                  active={credOpen || savedCredentials.length > 0}
                  data-web-tool-credentials
                  label={
                    savedCredentials.length > 0
                      ? `账号密码记忆（已存 ${savedCredentials.length} 个账号，系统钥匙串加密）`
                      : '记忆并自动填充登录账号密码（系统钥匙串加密）'
                  }
                  onClick={toggleCredentialPanel}
                >
                  <KeyRound className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
              {dedicatedAction && (
                <Button
                  size="xs"
                  variant={actionDrawerOpen ? 'primary' : 'secondary'}
                  icon={<BookmarkPlus className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() => (actionDrawerOpen ? setActionDrawerOpen(false) : void openDedicatedDrawer())}
                >
                  {dedicatedAction.actionLabel}
                </Button>
              )}
              <Button
                size="xs"
                variant={saveOpen ? 'primary' : 'secondary'}
                icon={<Scissors className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => (saveOpen ? setSaveOpen(false) : void openSavePanel())}
              >
                {saveActionLabel}
              </Button>
              <Button
                size="xs"
                variant="secondary"
                icon={<ArrowUpRight className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => void openExternal()}
              >
                浏览器打开
              </Button>
            </>
          )}
          {!isLocalHtml && !findOpen && tabs.length <= 1 && (
            <IconButton
              size="xs"
              data-web-tool-new-tab
              label="新建标签页 (⌘T / Ctrl+T)"
              onClick={() => void handleCreateTab()}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
          <span className="h-3.5 w-px bg-separator/80 mx-0.5 shrink-0" aria-hidden="true" />
          <IconButton
            size="xs"
            active={keepAlive}
            label={keepAlive ? '后台保活：开（点 × 仅隐藏，下次秒开）' : '后台保活：关（点 × 立即释放内存）'}
            aria-pressed={keepAlive}
            data-web-tool-keep-alive={keepAlive ? 'on' : 'off'}
            onClick={() => void toggleKeepAlive()}
          >
            <Zap className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          {keepAlive && (
            <IconButton
              size="xs"
              danger
              label="彻底关闭并释放内存"
              shortcut="Mod+Shift+W"
              data-web-tool-force-close
              onClick={destroyCurrentWebTool}
            >
              <Power className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          )}
        </div>

        {!isLocalHtml && (
          <WebToolBookmarkBar
            bookmarks={bookmarks}
            currentUrl={address}
            editorOpen={bookmarkEditorOpen}
            editingId={bookmarkEditingId}
            draftTitle={bookmarkDraftTitle}
            draftUrl={bookmarkDraftUrl}
            draftError={bookmarkDraftError}
            onDraftTitleChange={(val) => {
              setBookmarkDraftTitle(val)
              setBookmarkDraftError('')
            }}
            onDraftUrlChange={(val) => {
              setBookmarkDraftUrl(val)
              setBookmarkDraftError('')
            }}
            onSaveDraft={() => void handleSaveBookmarkDraft()}
            onDeleteBookmark={(id) => void handleDeleteBookmark(id)}
            onNavigateBookmark={(url) => void handleNavigateBookmark(url)}
            onOpenBookmarkInNewTab={(url) => void handleCreateTab(url)}
            onEditBookmark={(bm) =>
              openBookmarkEditorFor({ id: bm.id, title: bm.title, url: bm.url })
            }
            onCloseEditor={() => setBookmarkEditorOpen(false)}
          />
        )}

        {!isLocalHtml && credentialPrompt && (
          <div
            data-web-tool-credential-prompt
            className="shrink-0 border-b border-accent/30 bg-accent-soft/50 px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-caption"
          >
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
              <span className="text-primary truncate">
                {credentialPrompt.isUpdate
                  ? credentialPrompt.username
                    ? `是否更新 ${credentialPrompt.origin} 账号「${credentialPrompt.username}」的已存密码？`
                    : `是否更新 ${credentialPrompt.origin} 的已存登录密码？`
                  : credentialPrompt.username
                    ? `是否记住 ${credentialPrompt.origin} 的账号「${credentialPrompt.username}」？`
                    : `是否记住 ${credentialPrompt.origin} 的登录密码？`}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="xs" variant="plain" onClick={handleDismissPendingCredential}>
                暂不
              </Button>
              <Button
                size="xs"
                variant="primary"
                onClick={() => void handleConfirmPendingCredential()}
              >
                {credentialPrompt.isUpdate ? '更新密码' : '记住账号密码'}
              </Button>
            </div>
          </div>
        )}

        {!isLocalHtml && credOpen && currentHttpOrigin && (
          <div className="shrink-0 border-b border-separator bg-list/70 dark:bg-sidebar/60 px-3 py-2.5 space-y-2.5 text-caption">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-primary">账号密码记忆</span>
                <span className="font-mono text-tertiary truncate">{currentHttpOrigin}</span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-success-soft text-success">
                  <ShieldCheck className="w-3 h-3" strokeWidth={2} />
                  系统钥匙串加密
                </span>
              </div>
              <IconButton size="xs" label="关闭账号密码面板" onClick={closeCredentialPanel}>
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>

            {savedCredentials.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto mv-thin-scroll pr-0.5">
                {savedCredentials.map((cred) => {
                  const isEditing = credEditingId === cred.id
                  return (
                    <div
                      key={cred.id}
                      className={`flex items-center justify-between gap-2 rounded-md border bg-window px-2.5 py-1.5 transition-colors ${
                        isEditing ? 'border-accent/70 ring-1 ring-accent/20' : 'border-separator/80'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-medium text-primary truncate">
                          {cred.username || '仅密码登录'}
                        </span>
                        {cred.label && (
                          <span className="px-1.5 py-[1px] rounded-sm bg-subtle text-tertiary shrink-0">
                            {cred.label}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
                          <span>自动填充</span>
                          <Switch
                            checked={cred.autoFill}
                            onChange={(next) => void handleToggleCredAutoFill(cred, next)}
                            aria-label={`为账号 ${cred.username} 开启或关闭自动填充`}
                          />
                        </label>
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => void handleFillCredential(cred)}
                        >
                          立即填入
                        </Button>
                        <IconButton
                          size="xs"
                          active={isEditing}
                          label={`编辑已存账号 ${cred.username}`}
                          onClick={() => (isEditing ? resetCredentialDraft() : startEditCredential(cred))}
                        >
                          <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                        <IconButton
                          size="xs"
                          danger
                          label={`删除已存账号 ${cred.username}`}
                          onClick={() => void handleDeleteCredential(cred)}
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </IconButton>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {credError && (
              <div className="rounded-md border border-danger/40 bg-danger-soft/60 px-2.5 py-1.5 text-danger">
                {credError}
              </div>
            )}

            <form
              className="space-y-2 pt-0.5"
              onSubmit={(e) => {
                e.preventDefault()
                void handleSaveCredential()
              }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-secondary">账号 / 用户名（仅密码登录可留空）</span>
                  <input
                    type="text"
                    value={credUsername}
                    onChange={(e) => {
                      setCredUsername(e.target.value)
                      setCredError('')
                    }}
                    placeholder="输入账号，或留空仅记密码"
                    className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent select-text"
                  />
                </label>
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-secondary">{credEditingId ? '新密码（留空不改）' : '密码 *'}</span>
                  <div className="relative flex items-center">
                    <input
                      type={credShowPwd ? 'text' : 'password'}
                      value={credPassword}
                      onChange={(e) => {
                        setCredPassword(e.target.value)
                        setCredError('')
                      }}
                      placeholder={credEditingId ? '留空则保留当前已加密密码' : '输入登录密码'}
                      className="w-full h-7 pl-2 pr-7 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent select-text"
                    />
                    <IconButton
                      size="xs"
                      nativeTooltip
                      label={credShowPwd ? '隐藏密码' : '显示密码'}
                      onClick={() => setCredShowPwd((v) => !v)}
                      className="absolute right-1 w-5 h-5 text-tertiary hover:text-primary hover:bg-transparent"
                    >
                      {credShowPwd ? <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    </IconButton>
                  </div>
                </label>
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-secondary">备注（可选）</span>
                  <input
                    type="text"
                    value={credLabel}
                    maxLength={40}
                    onChange={(e) => setCredLabel(e.target.value)}
                    placeholder="如：生产账号 / 测试"
                    className="h-7 px-2 rounded-md border border-separator bg-window text-primary focus:outline-none focus:border-accent select-text"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
                  <Switch
                    checked={credAutoFill}
                    onChange={setCredAutoFill}
                    aria-label="打开此站点时自动填充"
                  />
                  <span>打开此站点时自动填充</span>
                </label>
                <div className="flex items-center gap-1.5">
                  {credEditingId && (
                    <Button
                      type="button"
                      size="xs"
                      variant="plain"
                      onClick={resetCredentialDraft}
                    >
                      取消编辑
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => void handleCaptureLiveForm()}
                  >
                    从当前页表单读取
                  </Button>
                  <Button
                    type="submit"
                    size="xs"
                    variant="primary"
                    disabled={credSaving}
                  >
                    {credSaving ? '保存中…' : credEditingId ? '保存修改' : '加密保存'}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        )}

        {actionDrawerOpen && dedicatedAction && (
          <WebToolActionDrawer
            pluginId={displayPlugin.id}
            pluginName={displayPlugin.name}
            homepageUrl={displayPlugin.webUrl}
            currentUrl={drawerSnapshot.url || address}
            currentTitle={drawerSnapshot.title || pageState.title || displayPlugin.name}
            initialText={initialText}
            hasActiveNote={hasActiveNote}
            activeNoteTitle={activeNoteTitle}
            canCreateNote={canCreateNote}
            onClose={() => setActionDrawerOpen(false)}
            onInsertToNote={onInsertToNote}
            onCreateNoteWithText={onCreateNoteWithText}
            onSwitchPlugin={onSwitchPlugin}
            onOpenPluginWithHandoff={onOpenPluginWithHandoff}
            onToast={onToast}
          />
        )}

        {saveOpen && (
          <WebToolClipPanel
            tab={saveTab}
            isLocalHtml={isLocalHtml}
            isDevDocs={isDevDocs}
            isHomepage={isHomepage}
            hasActiveNote={hasActiveNote}
            activeNoteTitle={activeNoteTitle}
            canCreateNote={Boolean(canCreateNote && onCreateNoteWithText)}
            saving={saving}
            saveTitle={saveTitle}
            saveUrl={saveUrl}
            saveVersion={saveVersion}
            saveError={saveError}
            clipMode={clipMode}
            clipTitle={clipTitle}
            clipMarkdown={clipMarkdown}
            clipCharCount={clipCharCount}
            clipTruncated={clipTruncated}
            clipLoading={clipLoading}
            clipError={clipError}
            onTabChange={(nextTab) => {
              setSaveTab(nextTab)
              if (nextTab === 'clip' && !clipMarkdown && !clipLoading) {
                void runClipExtract(clipMode)
              }
            }}
            onSaveTitleChange={setSaveTitle}
            onSaveUrlChange={(val) => {
              setSaveUrl(val)
              setSaveError('')
            }}
            onSaveVersionChange={setSaveVersion}
            onCopyLink={() => void handleCopyDocLink()}
            onInsertLink={() => void handleInsertDocLink()}
            onCreateNoteWithLink={() => void handleCreateNoteWithDocLink()}
            onClipModeChange={(nextMode) => void runClipExtract(nextMode)}
            onClipTitleChange={setClipTitle}
            onClipMarkdownChange={(val) => {
              setClipMarkdown(val)
              setClipCharCount(val.length)
            }}
            onReclip={() => void runClipExtract(clipMode)}
            onCopyClip={() => void handleCopyClipMarkdown()}
            onInsertClip={() => void handleInsertClipMarkdown()}
            onCreateNoteWithClip={() => void handleCreateNoteWithClip()}
            onClose={() => setSaveOpen(false)}
          />
        )}

        <div className="relative flex-1 min-h-0 flex flex-row overflow-hidden">
          <div ref={viewportRef} data-native-web-viewport className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
            {pageState.status === 'loading' && (
              <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 px-4 text-center text-footnote text-secondary">
                <Loader2 className="w-4 h-4 shrink-0 animate-spin text-accent" strokeWidth={2} />
                <span>
                  {slow
                    ? isLocalHtml
                      ? '本地页面加载较慢，可尝试重新加载或在浏览器中打开'
                      : '网页响应较慢，可尝试重新加载或在浏览器中打开'
                    : (isLocalHtml ? '正在加载本地 HTML：' : '正在加载 ') + displayPlugin.name + '…'}
                </span>
              </div>
            )}
            {pageState.status === 'error' && (
              <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
                <AlertCircle className="w-5 h-5 text-warning" strokeWidth={1.75} />
                <p className="text-body font-medium text-primary">
                  {isLocalHtml ? '本地 HTML 加载失败' : '网页加载失败'}
                </p>
                <p className="text-caption text-secondary max-w-md break-all">{pageState.message}</p>
                <div className="flex items-center gap-2 pt-1">
                  <Button size="sm" variant="secondary" onClick={reload}>重试</Button>
                  {isLocalHtml && (
                    <Button
                      size="sm"
                      variant="plain"
                      icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handleRevealLocalFile()}
                    >
                      定位文件目录
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
          {findOpen && findListOpen && findResult && findResult.total > 0 && findResult.engine !== 'native' && (
            <WebToolFindListPanel
              result={findResult}
              termFilter={findTermFilter}
              hasActiveNote={hasActiveNote}
              activeNoteTitle={activeNoteTitle}
              canInsertToNote={Boolean(onInsertToNote)}
              copiedFeedback={findCopied}
              onSelectTermFilter={(termIdx) => {
                setFindTermFilter(termIdx)
                if (termIdx !== null && findResult?.items?.length) {
                  const firstOfTerm = findResult.items.find((item) => item.termIndex === termIdx)
                  if (firstOfTerm) void jumpFindToIndex(firstOfTerm.index)
                }
              }}
              onJumpToMatch={(idx) => void jumpFindToIndex(idx)}
              onCopyItems={(items) => void handleCopyFindMatches(items)}
              onInsertItems={(items) => void handleInsertFindMatches(items)}
              onClose={() => setFindListOpen(false)}
            />
          )}
        </div>
      </div>
    </PluginSheet>
  )
}
