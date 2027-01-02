import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AppWindow,
  Braces,
  Check,
  ChevronDown,
  CircleHelp,
  Clipboard,
  Code2,
  Copy,
  CornerDownLeft,
  Download,
  Ellipsis,
  Files,
  ExternalLink,
  FilePlus2,
  FileText,
  Image as ImageIcon,
  Keyboard,
  Link2,
  Palette,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { BackgroundClipboardEntry, BackgroundClipboardState, ClipboardPrivacyConfig } from '@shared/workbenchTypes'
import {
  CLIPBOARD_MERGE_SEPARATOR_OPTIONS,
  defaultClipboardPrivacy,
  getClipboardMergeSeparatorOption,
  normalizeClipboardMergeSeparator,
  searchClipboard,
  type ClipboardMergeSeparatorKey
} from '@shared/clipboardEnhanced'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { ClipboardItemActions, ClipboardMergeBar, ClipboardPrivacyPanel } from './ClipboardActions'
import {
  Button,
  DropdownSelect,
  FilterChip,
  hasOpenPortalMenu,
  IconButton,
  isPageGuideTourOpen,
  Kbd,
  MenuItem,
  MenuSection,
  MenuSeparator,
  Popover,
  PortalMenu,
  SearchField,
  SegmentedControl,
  StandalonePluginContext,
  Switch,
  TextField,
  triggerPageGuide
} from '../../ui'
import { isConfirmDialogOpen, isHotkeyRecordingActive } from '../../hooks/useHotkeys'
import { imageUrlToBlob } from './imageUtils'
import { registerMemoryCache } from '../../utils/cacheRegistry'
import { SplitPane } from './SplitPane'
import {
  downloadLocalFile,
  formatByteCount,
  formatWorkbenchError,
  PaneHeader,
  WorkbenchErrorBanner,
  WorkbenchLayout,
  workbenchFlushEditorClass,
  type WorkbenchToolProps
} from './WorkbenchLayout'

type SmartKind = 'file' | 'image' | 'url' | 'color' | 'json' | 'code' | 'text'
type FilterMode = 'file' | 'tag' | 'all' | 'pinned' | 'text' | 'image' | 'url' | 'color' | 'json'
type ViewStyle = 'winv' | 'split'

const AUTO_CLOSE_KEY = 'mv:clipboard:autoCloseOnCopy'
const AUTO_PASTE_KEY = 'mv:clipboard:autoPasteOnCopy'
const VIEW_STYLE_KEY = 'mv:clipboard:viewStyle'
const MERGE_SEPARATOR_KEY = 'mv:clipboard:mergeSeparator'
const MERGE_CUSTOM_SEPARATOR_KEY = 'mv:clipboard:mergeCustomSeparator'
const MERGE_DEDUPE_KEY = 'mv:clipboard:mergeDedupe'
const COMPACT_HEADER_BREAKPOINT_PX = 380
const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const PASTE_HOTKEY_LABEL = IS_MAC ? '⌘V' : 'Ctrl+V'
const RECOMMENDED_CLIPBOARD_ACCEL = IS_MAC ? 'Command+Shift+V' : 'Control+Shift+V'
const RECOMMENDED_CLIPBOARD_LABEL = IS_MAC ? '⌘⇧V' : 'Ctrl+Shift+V'
const COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([^)]+\)|hsla?\([^)]+\))$/i
const URL_RE = /^https?:\/\/[^\s]+$/i

function classifyItem(item: BackgroundClipboardEntry): SmartKind {
  if (item.kind !== 'text') return item.kind
  const t = item.value.trim()
  if (!t) return 'text'
  if (URL_RE.test(t)) return 'url'
  if (COLOR_RE.test(t)) return 'color'
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      JSON.parse(t)
      return 'json'
    } catch {
      // fall through
    }
  }
  if (t.includes('\n') && /[{}();=>]|^\s*(?:import|export|const|function|SELECT|def|class)\b/m.test(t)) {
    return 'code'
  }
  return 'text'
}

function smartKindLabel(kind: SmartKind): string {
  switch (kind) {
    case 'file':
      return '文件'
    case 'image':
      return '图片'
    case 'url':
      return '链接'
    case 'color':
      return '颜色'
    case 'json':
      return 'JSON'
    case 'code':
      return '代码'
    default:
      return '文本'
  }
}

function smartKindIcon(kind: SmartKind): React.ReactNode {
  switch (kind) {
    case 'file':
      return <Files size={15} className="text-accent" />
    case 'image':
      return <ImageIcon className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
    case 'url':
      return <Link2 className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
    case 'color':
      return <Palette className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
    case 'json':
      return <Braces className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
    case 'code':
      return <Code2 className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
    default:
      return <Type className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
  }
}

function formatRelativeTime(ts: number, now: number): string {
  const diff = Math.max(0, Math.floor((now - ts) / 1000))
  if (diff < 15) return '刚刚'
  if (diff < 60) return `${diff} 秒前`
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
}

function formatClipFileDir(filePath: string): string {
  const dir = filePath.replace(/[\\/][^\\/]+$/, '')
  return dir.replace(/^\/Users\/[^/]+/, '~').replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~')
}

export default function ClipboardHistoryTool(tool: WorkbenchToolProps) {
  const { onContentReady } = tool
  const standaloneCtx = useContext(StandalonePluginContext)
  const isStandalone = Boolean(standaloneCtx?.standalone)
  const revealSeq = standaloneCtx?.revealSeq ?? 0

  const [privacy, setPrivacy] = useState(defaultClipboardPrivacy)
  const [queue, setQueue] = useState<string[] | null>(null)
  const [context, setContext] = useState<{ item: BackgroundClipboardEntry; x: number; y: number } | null>(null)
  const paused = Boolean(privacy.pauseUntil)
  const [monitoring, setMonitoring] = useState(true)
  const [items, setItems] = useState<BackgroundClipboardEntry[]>([])
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [viewStyle, setViewStyle] = useState<ViewStyle>(() => {
    try {
      const saved = localStorage.getItem(VIEW_STYLE_KEY) as ViewStyle | null
      return saved === 'winv' || saved === 'split' ? saved : 'winv'
    } catch {
      return 'winv'
    }
  })
  const [autoCloseOnCopy, setAutoCloseOnCopy] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_CLOSE_KEY)
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [autoPasteOnCopy, setAutoPasteOnCopy] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_PASTE_KEY)
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [mergeSeparator, setMergeSeparator] = useState<ClipboardMergeSeparatorKey>(() => {
    try {
      return normalizeClipboardMergeSeparator(localStorage.getItem(MERGE_SEPARATOR_KEY))
    } catch {
      return '\n\n'
    }
  })
  const [mergeCustomSeparator, setMergeCustomSeparator] = useState<string>(() => {
    try {
      return localStorage.getItem(MERGE_CUSTOM_SEPARATOR_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [mergeDedupe, setMergeDedupe] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(MERGE_DEDUPE_KEY)
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [needsAccessibilityHint, setNeedsAccessibilityHint] = useState(false)
  const [clipboardShortcut, setClipboardShortcut] = useState<string>(
    IS_MAC ? 'Alt+Shift+C' : 'Control+Alt+C'
  )

  const [query, setQuery] = useState('')
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [aiClipBusy, setAiClipBusy] = useState<string | null>(null)
  const [aiClipResult, setAiClipResult] = useState<{ label: string; text: string } | null>(null)
  const aiClipAbortRef = useRef<(() => void) | null>(null)
  const runClipboardAi = useCallback(
    async (kind: 'translate' | 'summary' | 'rewrite') => {
      const sourceText = draft.trim()
      if (!sourceText) return
      aiClipAbortRef.current?.()
      const map = {
        translate: {
          cap: 'plugin.clipboard-translate',
          label: 'AI 翻译',
          prompt: '请将下方剪贴板文本翻译为自然流畅的目标语言（中译英 / 外译中），只输出可直接复制的译文：'
        },
        summary: {
          cap: 'plugin.clipboard-summary',
          label: 'AI 总结',
          prompt: '请用 2–4 条精炼要点总结下方剪贴板内容的核心信息：'
        },
        rewrite: {
          cap: 'plugin.clipboard-rewrite',
          label: 'AI 改写',
          prompt: '请润色并改写下方剪贴板文本，使其更简洁得体，只输出可直接复制的改写结果：'
        }
      }[kind]
      setAiClipBusy(kind)
      setAiClipResult({ label: map.label, text: '' })
      try {
        const { aiClient } = await import('../../services/ai/aiClient')
        const handle = aiClient.runStream({
          messages: [{ role: 'user', content: `${map.prompt}\n\n${sourceText.slice(0, 6000)}` }],
          capability: map.cap,
          surface: 'plugin:builtin.clipboard-history',
          tier: 'fast',
          handlers: {
            onDelta: (_d, full) => setAiClipResult({ label: map.label, text: full }),
            onDone: ({ fullText }) => {
              aiClipAbortRef.current = null
              setAiClipBusy(null)
              setAiClipResult({ label: map.label, text: fullText })
            },
            onError: (err) => {
              aiClipAbortRef.current = null
              setAiClipBusy(null)
              setAiClipResult(null)
              tool.onToast(err || 'AI 处理失败，请检查模型配置', 'error')
            }
          }
        })
        aiClipAbortRef.current = handle.abort
      } catch (err) {
        setAiClipBusy(null)
        setAiClipResult(null)
        tool.onToast(err instanceof Error ? err.message : 'AI 处理失败', 'error')
      }
    },
    [draft, tool]
  )
  useEffect(() => {
    setAiClipResult(null)
    aiClipAbortRef.current?.()
    aiClipAbortRef.current = null
    setAiClipBusy(null)
  }, [chosenId])
  const [imgZoom100, setImgZoom100] = useState(false)
  const [fullImages, setFullImages] = useState<Record<string, string>>({})
  const [failedFullImageIds, setFailedFullImageIds] = useState<Set<string>>(() => new Set())
  const [insertingImage, setInsertingImage] = useState(false)
  const [docVisible, setDocVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  )
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mergeConfigOpen, setMergeConfigOpen] = useState(false)
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [containerWidth, setContainerWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 400
  )

  const bodyContainerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const mergeConfigBtnRef = useRef<HTMLButtonElement>(null)
  const viewMenuBtnRef = useRef<HTMLButtonElement>(null)
  const listContainerRef = useRef<HTMLDivElement>(null)
  const copyFlashTimerRef = useRef<number | null>(null)
  const pastingRef = useRef(false)
  const batchEnteredViaCheckboxRef = useRef(false)
  const pendingRevealSelectFirstRef = useRef(false)
  const pendingRevealFocusRef = useRef(true)
  const fullImagesRef = useRef(fullImages)
  fullImagesRef.current = fullImages
  const fullImageFetchSeqRef = useRef(0)

  const pluginVisible = standaloneCtx?.visible ?? true
  const isWindowVisible = pluginVisible && docVisible
  const isWindowVisibleRef = useRef(isWindowVisible)
  isWindowVisibleRef.current = isWindowVisible

  useEffect(() => {
    if (typeof document === 'undefined') return
    const handleVisibility = () => {
      const nextVisible = document.visibilityState !== 'hidden'
      setDocVisible(nextVisible)
      if (!nextVisible) {
        fullImageFetchSeqRef.current += 1
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  useEffect(() => {
    if (!isWindowVisible) {
      // Cancel/ignore any in-flight full-image IPC result and AI stream once window hides
      fullImageFetchSeqRef.current += 1
      aiClipAbortRef.current?.()
      aiClipAbortRef.current = null
      setAiClipBusy(null)
    }
    return () => {
      aiClipAbortRef.current?.()
      aiClipAbortRef.current = null
    }
  }, [isWindowVisible])

  useEffect(() => {
    if (!isWindowVisible) return
    setNowTick(Date.now())
    const timer = window.setInterval(() => {
      if (!document.hidden) setNowTick(Date.now())
    }, 30_000)
    return () => {
      window.clearInterval(timer)
    }
  }, [isWindowVisible])

  useEffect(() => {
    return () => {
      if (copyFlashTimerRef.current !== null) window.clearTimeout(copyFlashTimerRef.current)
    }
  }, [])

  const focusSearchInput = useCallback(() => {
    if (hasOpenPortalMenu() || isPageGuideTourOpen()) return
    const input = searchRef.current
    if (!input || !input.isConnected || input.disabled) return
    if (document.activeElement !== input) {
      input.focus({ preventScroll: true })
    }
  }, [])

  // Reset the view before revealing a cached window and re-arm search focus for OS window activation.
  useLayoutEffect(() => {
    if (revealSeq === 0) return
    pastingRef.current = false
    pendingRevealSelectFirstRef.current = true
    pendingRevealFocusRef.current = true
    setSettingsOpen(false)
    setMergeConfigOpen(false)
    setContext(null)
    setQueue(null)
    batchEnteredViaCheckboxRef.current = false
    setViewMenuOpen(false)
    setError('')
    setQuery('')
    setFilterMode('all')
    setNowTick(Date.now())
    setCopiedId(null)
    if (listContainerRef.current) {
      listContainerRef.current.scrollTop = 0
    }
    if (items[0]) {
      setChosenId(items[0].id)
      setDraft(items[0].kind === 'text' ? items[0].value : '')
    } else {
      setChosenId(null)
      setDraft('')
    }
  }, [revealSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep cursor in the search input on open, warm reveal, view/filter switch, and OS focus arrival.
  useLayoutEffect(() => {
    if (!isWindowVisible) {
      pendingRevealFocusRef.current = true
      return
    }
    focusSearchInput()
  }, [isWindowVisible, revealSeq, viewStyle, filterMode, focusSearchInput])

  useEffect(() => {
    if (!isWindowVisible) return
    const raf = window.requestAnimationFrame(() => {
      if (pendingRevealFocusRef.current) {
        focusSearchInput()
        if (document.hasFocus()) {
          pendingRevealFocusRef.current = false
        }
        return
      }
      const active = document.activeElement
      const hasFocusedField =
        active instanceof HTMLElement &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      if (!hasFocusedField) {
        focusSearchInput()
      }
    })
    const handleWindowFocus = () => {
      if (pendingRevealFocusRef.current) {
        pendingRevealFocusRef.current = false
        focusSearchInput()
        return
      }
      const active = document.activeElement
      const hasFocusedField =
        active instanceof HTMLElement &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      if (!hasFocusedField) {
        focusSearchInput()
      }
    }
    window.addEventListener('focus', handleWindowFocus)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('focus', handleWindowFocus)
    }
  }, [isWindowVisible, revealSeq, viewStyle, filterMode, focusSearchInput])

  const persistedPrefsRef = useRef({
    viewStyle,
    autoCloseOnCopy,
    autoPasteOnCopy,
    mergeSeparator,
    mergeCustomSeparator,
    mergeDedupe
  })
  useEffect(() => {
    const prev = persistedPrefsRef.current
    try {
      if (prev.viewStyle !== viewStyle) {
        localStorage.setItem(VIEW_STYLE_KEY, viewStyle)
        prev.viewStyle = viewStyle
      }
      if (prev.autoCloseOnCopy !== autoCloseOnCopy) {
        localStorage.setItem(AUTO_CLOSE_KEY, autoCloseOnCopy ? '1' : '0')
        prev.autoCloseOnCopy = autoCloseOnCopy
      }
      if (prev.autoPasteOnCopy !== autoPasteOnCopy) {
        localStorage.setItem(AUTO_PASTE_KEY, autoPasteOnCopy ? '1' : '0')
        prev.autoPasteOnCopy = autoPasteOnCopy
      }
      if (prev.mergeSeparator !== mergeSeparator) {
        localStorage.setItem(MERGE_SEPARATOR_KEY, mergeSeparator)
        prev.mergeSeparator = mergeSeparator
      }
      if (prev.mergeCustomSeparator !== mergeCustomSeparator) {
        localStorage.setItem(MERGE_CUSTOM_SEPARATOR_KEY, mergeCustomSeparator)
        prev.mergeCustomSeparator = mergeCustomSeparator
      }
      if (prev.mergeDedupe !== mergeDedupe) {
        localStorage.setItem(MERGE_DEDUPE_KEY, mergeDedupe ? '1' : '0')
        prev.mergeDedupe = mergeDedupe
      }
    } catch {
      // ignore
    }
  }, [viewStyle, autoCloseOnCopy, autoPasteOnCopy, mergeSeparator, mergeCustomSeparator, mergeDedupe])

  const lastShortcutSyncAtRef = useRef(0)
  useEffect(() => {
    if (!isWindowVisible) return
    let live = true
    const syncShortcutAndAccessibility = (force = false) => {
      const now = Date.now()
      if (!force && now - lastShortcutSyncAtRef.current < 250) return
      lastShortcutSyncAtRef.current = now
      void window.api
        .getGlobalShortcuts?.()
        .then((state) => {
          if (!live || !state) return
          const found = state.items.find((i) => i.id === 'openClipboardHistory')
          if (found?.accelerator) setClipboardShortcut(found.accelerator)
          if (IS_MAC && typeof state.accessibilityTrusted === 'boolean') {
            setNeedsAccessibilityHint(
              !state.accessibilityTrusted && isStandalone && autoCloseOnCopy && autoPasteOnCopy
            )
          }
        })
        .catch(() => undefined)
    }
    syncShortcutAndAccessibility(true)
    const onFocus = () => syncShortcutAndAccessibility(false)
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      window.removeEventListener('focus', onFocus)
    }
  }, [isWindowVisible, revealSeq, isStandalone, autoCloseOnCopy, autoPasteOnCopy])

  const hasInitialSyncRef = useRef(false)
  // Sync live with always-on main-process ClipboardHistoryService only while visible (zero hidden IPC churn),
  // while still hydrating once on mount so prewarmed windows reach Frame-0 ready immediately.
  useEffect(() => {
    if (!isWindowVisible && hasInitialSyncRef.current) return
    hasInitialSyncRef.current = true
    let live = true
    let receivedUpdate = false
    const applyState = (state: BackgroundClipboardState) => {
      if (!live) return
      setMonitoring(state.monitoring)
      setPrivacy(state.privacy ?? defaultClipboardPrivacy)
      setQueue((current) => {
        if (!current) return null
        const next = current.filter((id) => state.items.some((i) => i.id === id))
        if (next.length === 0 && batchEnteredViaCheckboxRef.current) {
          batchEnteredViaCheckboxRef.current = false
          return null
        }
        return next
      })
      setItems(state.items)
      const selectFirst = pendingRevealSelectFirstRef.current
      pendingRevealSelectFirstRef.current = false
      setChosenId((prev) => {
        if (!selectFirst && prev && state.items.some((i) => i.id === prev)) return prev
        const first = state.items[0] ?? null
        if (first?.kind === 'text') setDraft(first.value)
        return first?.id ?? null
      })
      onContentReady?.()
    }
    const off = isWindowVisible
      ? window.api.onClipboardHistoryChanged((state) => {
          receivedUpdate = true
          applyState(state)
        })
      : undefined
    void window.api
      .getClipboardHistoryState()
      .then((state) => { if (!receivedUpdate) applyState(state) })
      .catch((err) => {
        if (!live || receivedUpdate) return
        setError(formatWorkbenchError(err, '加载剪贴板历史失败'))
        onContentReady?.()
      })
    return () => {
      live = false
      off?.()
    }
  }, [isWindowVisible, revealSeq, onContentReady])

  const smartKindCacheRef = useRef<Map<string, SmartKind>>(new Map())
  const classified = useMemo(() => {
    const cache = smartKindCacheRef.current
    const nextCache = new Map<string, SmartKind>()
    const list = items.map((item) => {
      const key = `${item.id}:${item.savedAt}:${item.value.length}`
      let smartKind = cache.get(key)
      if (!smartKind) {
        smartKind = classifyItem(item)
      }
      nextCache.set(key, smartKind)
      return { item, smartKind }
    })
    smartKindCacheRef.current = nextCache
    return list
  }, [items])

  const filterChipDefs = useMemo(() => {
    let pinned = 0
    let text = 0
    let image = 0
    let url = 0
    let color = 0
    let json = 0
    let file = 0
    let tag = 0
    for (const { item, smartKind } of classified) {
      if (item.pinned) pinned++
      if (item.kind === 'text') text++
      else if (item.kind === 'file') file++
      else image++
      if (item.tags?.length) tag++
      if (smartKind === 'url') url++
      else if (smartKind === 'color') color++
      else if (smartKind === 'json') json++
    }
    return (
      [
        ['all', '全部', items.length],
        ['pinned', '置顶', pinned],
        ['text', '文本', text],
        ['image', '图片', image],
        ['file', '文件', file],
        ['tag', '标签', tag],
        ['url', '链接', url],
        ['color', '颜色', color],
        ['json', 'JSON', json]
      ] as const
    ).filter(([mode, , cnt]) => mode === 'all' || mode === 'pinned' || mode === 'text' || mode === 'image' || cnt > 0)
  }, [classified, items.length])

  const visible = useMemo(() => {
    const kw = query.trim().toLowerCase()
    return classified.filter(({ item, smartKind }) => {
      if (filterMode === 'pinned' && !item.pinned) return false
      if (filterMode === 'file' && item.kind !== 'file') return false
      if (filterMode === 'tag' && !item.tags?.length) return false
      if (filterMode === 'image' && item.kind !== 'image') return false
      if (filterMode === 'text' && item.kind !== 'text') return false
      if (filterMode === 'url' && smartKind !== 'url') return false
      if (filterMode === 'color' && smartKind !== 'color') return false
      if (filterMode === 'json' && smartKind !== 'json') return false
      if (!kw) return true
      return searchClipboard(item, kw) || smartKindLabel(smartKind).toLowerCase().includes(kw)
    })
  }, [classified, filterMode, query])

  // Always derive active selection from `visible` so typing a filter and pressing Enter NEVER copies a hidden item
  const selected = useMemo(() => {
    const inVisible = visible.find((v) => v.item.id === chosenId)?.item
    return inVisible ?? visible[0]?.item ?? null
  }, [visible, chosenId])
  const effectiveChosenId = selected?.id ?? null
  const selectedSmartKind = useMemo(() => (selected ? classifyItem(selected) : null), [selected])
  const selectedImageId = viewStyle === 'split' && selected?.kind === 'image' ? selected.id : null
  const selectedImageIdRef = useRef(selectedImageId)
  selectedImageIdRef.current = selectedImageId
  const cachedSelectedFullImage = selectedImageId ? fullImages[selectedImageId] : undefined
  const selectedPreviewImageSrc =
    selected?.kind === 'image' ? (fullImages[selected.id] ?? selected.value) : ''

  useEffect(() => {
    return registerMemoryCache({
      id: 'clipboard-split-full-images',
      label: '剪贴板分栏原图预览缓存',
      getStats: () => {
        const entries = Object.values(fullImagesRef.current)
        return {
          entries: entries.length,
          approxBytes: entries.reduce((sum, v) => sum + v.length, 0)
        }
      },
      trim: () => {
        if (isWindowVisibleRef.current && selectedImageIdRef.current) {
          // Visible window: retain the currently viewed full image and evict cold entries only
          const keepId = selectedImageIdRef.current
          setFullImages((prev) => {
            const kept = prev[keepId]
            if (!kept) return Object.keys(prev).length === 0 ? prev : {}
            if (Object.keys(prev).length === 1 && prev[keepId] === kept) return prev
            return { [keepId]: kept }
          })
          return
        }
        // Hidden window: cancel/ignore in-flight fetches and evict all cached full images;
        // reload lazily only after the window is shown again.
        fullImageFetchSeqRef.current += 1
        setFullImages((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      }
    })
  }, [])

  const retryFetchFullImage = useCallback(async (id: string): Promise<string | null> => {
    setFailedFullImageIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    try {
      const fullDataUrl = await window.api.getClipboardHistoryImage?.(id)
      if (!fullDataUrl) {
        setFailedFullImageIds((prev) => new Set(prev).add(id))
        return null
      }
      setFullImages((prev) => {
        const nextEntries = Object.entries(prev).slice(-3)
        nextEntries.push([id, fullDataUrl])
        return Object.fromEntries(nextEntries)
      })
      return fullDataUrl
    } catch {
      setFailedFullImageIds((prev) => new Set(prev).add(id))
      return null
    }
  }, [])

  useEffect(() => {
    if (!isWindowVisible || !selectedImageId || cachedSelectedFullImage) {
      return
    }
    let active = true
    const seq = ++fullImageFetchSeqRef.current
    void window.api
      .getClipboardHistoryImage?.(selectedImageId)
      .then((fullDataUrl) => {
        if (!active || seq !== fullImageFetchSeqRef.current || !isWindowVisibleRef.current) {
          return
        }
        if (!fullDataUrl) {
          setFailedFullImageIds((prev) => new Set(prev).add(selectedImageId))
          return
        }
        setFailedFullImageIds((prev) => {
          if (!prev.has(selectedImageId)) return prev
          const next = new Set(prev)
          next.delete(selectedImageId)
          return next
        })
        setFullImages((prev) => {
          if (prev[selectedImageId] === fullDataUrl) {
            return prev
          }
          const nextEntries = Object.entries(prev).slice(-3)
          nextEntries.push([selectedImageId, fullDataUrl])
          return Object.fromEntries(nextEntries)
        })
      })
      .catch(() => {
        if (active && seq === fullImageFetchSeqRef.current) {
          setFailedFullImageIds((prev) => new Set(prev).add(selectedImageId))
        }
      })
    return () => {
      active = false
    }
  }, [isWindowVisible, selectedImageId, cachedSelectedFullImage])

  const handleDownloadSelectedImage = useCallback(async (item: BackgroundClipboardEntry) => {
    try {
      const fullSrc = fullImages[item.id] ?? (await retryFetchFullImage(item.id))
      if (!fullSrc) {
        setError('原始图片暂未能读回（为防止质量下降，不会把缩略图当原图保存），请点击「重新读取原图」重试')
        return
      }
      const ext = fullSrc.startsWith('data:image/jpeg') ? 'jpg' : 'png'
      downloadLocalFile(imageUrlToBlob(fullSrc), `clipboard-${item.savedAt}.${ext}`)
    } catch (err) {
      setError(formatWorkbenchError(err, '保存图片失败'))
    }
  }, [fullImages, retryFetchFullImage])

  const handleInsertSelectedImageToNote = useCallback(async (item: BackgroundClipboardEntry) => {
    if (!tool.hasActiveNote || insertingImage) return
    setInsertingImage(true)
    setError('')
    try {
      const fullSrc = fullImages[item.id] ?? (await retryFetchFullImage(item.id))
      if (!fullSrc) {
        setError('原始图片暂未能读回（不会用缩略图替代原图写入笔记），请重试或选择其他条目')
        return
      }
      const mimeMatch = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(fullSrc)
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/png'
      const ext = mimeType.includes('jpeg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png'
      const res = await window.api.insertPluginWithAttachments({
        requestId: `clip-img-${item.id}-${Date.now()}`,
        markdownTemplate: `\n![剪贴板图片]({{CLIP_IMG}})\n`,
        attachments: [
          {
            placeholder: '{{CLIP_IMG}}',
            dataBase64: fullSrc.replace(/^data:[^;]+;base64,/, ''),
            fileName: `clipboard-${item.savedAt}.${ext}`,
            mimeType
          }
        ]
      })
      if (!res.ok) {
        setError(res.error || '插入图片失败')
        return
      }
      tool.onToast(`已将原图插入${tool.activeNoteTitle ? `《${tool.activeNoteTitle}》` : '当前笔记'}`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '插入图片失败'))
    } finally {
      setInsertingImage(false)
    }
  }, [fullImages, insertingImage, retryFetchFullImage, tool])

  const selectEntry = useCallback((item: BackgroundClipboardEntry | null) => {
    setChosenId(item?.id ?? null)
    setDraft(item?.kind === 'text' ? item.value : '')
    setImgZoom100(false)
    setError('')
  }, [])

  // Keep draft synced when filtering auto-switches active visible selection
  useEffect(() => {
    if (selected && selected.id !== chosenId) {
      setChosenId(selected.id)
      setDraft(selected.kind === 'text' ? selected.value : '')
    }
  }, [selected, chosenId])

  const copyEntry = useCallback(
    async (
      item: BackgroundClipboardEntry,
      overrideText?: string,
      forceKeepOpen = false,
      forceAutoPaste = false
    ) => {
      if (pastingRef.current) return
      try {
        const shouldClose = !forceKeepOpen && (autoCloseOnCopy || forceAutoPaste) && isStandalone
        const shouldAutoPaste = shouldClose && (forceAutoPaste || autoPasteOnCopy)
        if (copyFlashTimerRef.current !== null) window.clearTimeout(copyFlashTimerRef.current)
        if (shouldClose) {
          pastingRef.current = true
          if (shouldAutoPaste && typeof window.api.pasteClipboardHistoryItem === 'function') {
            // Fire IPC immediately BEFORE any React state updates so the window hides and pastes at t=0ms
            void window.api
              .pasteClipboardHistoryItem(item.id, overrideText, {
                closeWindow: true,
                autoPaste: true
              })
              .then((res) => {
                if (!res.ok) {
                  setError('写入剪贴板失败')
                  return
                }
                if (res.needsAccessibility) {
                  setNeedsAccessibilityHint(true)
                  setCopiedId(item.id)
                  tool.onToast(`已复制到剪贴板；授予「辅助功能」权限后即可自动 ${PASTE_HOTKEY_LABEL} 上屏`, 'info')
                  copyFlashTimerRef.current = window.setTimeout(() => setCopiedId(null), 1400)
                } else {
                  setNeedsAccessibilityHint(false)
                }
              })
              .catch((err) => {
                setError(formatWorkbenchError(err, '自动粘贴失败'))
              })
              .finally(() => {
                pastingRef.current = false
              })
            return
          }
          const ok = await window.api.copyClipboardHistoryItem(item.id, overrideText, true)
          pastingRef.current = false
          if (!ok) {
            throw new Error('写入剪贴板失败')
          }
          return
        }
        setCopiedId(item.id)
        const ok = await window.api.copyClipboardHistoryItem(item.id, overrideText, false)
        if (!ok) throw new Error('写入剪贴板失败')
        setError('')
        tool.onToast(`已复制到剪贴板，按 ${PASTE_HOTKEY_LABEL} 即可粘贴`, 'success')
        copyFlashTimerRef.current = window.setTimeout(() => setCopiedId(null), 1200)
      } catch (err) {
        pastingRef.current = false
        setCopiedId(null)
        setError(formatWorkbenchError(err, '复制失败'))
      }
    },
    [autoCloseOnCopy, autoPasteOnCopy, isStandalone, tool]
  )

  const bindRecommendedShortcut = useCallback(async () => {
    try {
      const next = await window.api.updateGlobalShortcut('openClipboardHistory', {
        accelerator: RECOMMENDED_CLIPBOARD_ACCEL,
        enabled: true
      })
      const found = next.items.find((i) => i.id === 'openClipboardHistory')
      if (found?.accelerator) setClipboardShortcut(found.accelerator)
      tool.onToast(`已将呼出快捷键设为 ${RECOMMENDED_CLIPBOARD_LABEL}`, 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, `设置 ${RECOMMENDED_CLIPBOARD_LABEL} 失败`))
    }
  }, [tool])

  const changePrivacy = (config: ClipboardPrivacyConfig) => {
    void window.api.setClipboardPrivacy(config).then(state => setPrivacy(state.privacy ?? defaultClipboardPrivacy))
      .catch(err => setError(formatWorkbenchError(err, '修改隐私设置失败')))
  }
  const pause = (minutes: number) => changePrivacy({
    ...privacy, pauseUntil: minutes ? Date.now() + minutes * 60000 : null
  })
  const finishQueue = useCallback(() => {
    batchEnteredViaCheckboxRef.current = false
    setQueue(null)
    searchRef.current?.focus()
  }, [])
  const startExplicitQueue = useCallback((initialIds: string[] = []) => {
    batchEnteredViaCheckboxRef.current = false
    setQueue(initialIds)
  }, [])
  const choose = useCallback((item: BackgroundClipboardEntry, viaCheckbox = false) => {
    if (item.kind !== 'text') return
    setQueue((prev) => {
      if (prev === null) {
        batchEnteredViaCheckboxRef.current = viaCheckbox
        return [item.id]
      }
      if (prev.includes(item.id)) {
        const next = prev.filter((id) => id !== item.id)
        if (next.length === 0 && batchEnteredViaCheckboxRef.current) {
          batchEnteredViaCheckboxRef.current = false
          return null
        }
        return next
      }
      return [...prev, item.id]
    })
  }, [])
  const visibleTextIds = useMemo(
    () => visible.filter((entry) => entry.item.kind === 'text').map((entry) => entry.item.id),
    [visible]
  )
  const toggleSelectAllVisible = useCallback(() => {
    if (!visibleTextIds.length) return
    setQueue((prev) => {
      const current = prev ?? []
      const allSelected = visibleTextIds.every((id) => current.includes(id))
      if (allSelected) {
        const remaining = current.filter((id) => !visibleTextIds.includes(id))
        if (remaining.length === 0) {
          batchEnteredViaCheckboxRef.current = false
          return null
        }
        return remaining
      }
      if (prev === null) {
        batchEnteredViaCheckboxRef.current = true
      }
      const next = [...current]
      for (const id of visibleTextIds) {
        if (!next.includes(id)) next.push(id)
      }
      return next
    })
  }, [visibleTextIds])
  const pasteMergedText = useCallback(
    async (anchorId: string, mergedText: string): Promise<boolean> => {
      if (pastingRef.current) return false
      if (!isStandalone || typeof window.api.pasteClipboardHistoryItem !== 'function') {
        const ok = await window.api.copyClipboardSelection(mergedText)
        if (!ok) throw new Error('合并复制失败')
        tool.onToast('已合并复制', 'success')
        return true
      }
      pastingRef.current = true
      try {
        const res = await window.api.pasteClipboardHistoryItem(anchorId, mergedText, {
          closeWindow: true,
          autoPaste: true
        })
        if (!res.ok) {
          setError('写入剪贴板失败')
          return false
        }
        if (res.needsAccessibility) {
          setNeedsAccessibilityHint(true)
          tool.onToast(`已合并复制到剪贴板；授予「辅助功能」权限后即可自动 ${PASTE_HOTKEY_LABEL} 上屏`, 'info')
          return false
        }
        setNeedsAccessibilityHint(false)
        return true
      } finally {
        pastingRef.current = false
      }
    },
    [isStandalone, tool]
  )

  const toggleMonitoring = async () => {
    try {
      const next = await window.api.setClipboardHistoryMonitoring(!monitoring)
      setMonitoring(next.monitoring)
      setItems(next.items)
      tool.onToast(next.monitoring ? '已开启后台自动记录剪贴板' : '已暂停后台剪贴板记录', 'info')
    } catch (err) {
      setError(formatWorkbenchError(err, '切换监听状态失败'))
    }
  }

  const togglePin = async (id: string) => {
    try {
      const next = await window.api.toggleClipboardHistoryPin(id)
      setItems(next.items)
    } catch (err) {
      setError(formatWorkbenchError(err, '切换置顶失败'))
    }
  }

  const removeEntry = async (id: string) => {
    try {
      const next = await window.api.deleteClipboardHistoryItem(id)
      setItems(next.items)
      if (chosenId === id) selectEntry(next.items[0] ?? null)
    } catch (err) {
      setError(formatWorkbenchError(err, '删除失败'))
    }
  }

  const clearUnpinned = async () => {
    try {
      const next = await window.api.clearClipboardHistoryUnpinned()
      setItems(next.items)
      if (selected && !selected.pinned) selectEntry(next.items[0] ?? null)
      tool.onToast('已保留置顶和带标签的条目', 'info')
    } catch (err) {
      setError(formatWorkbenchError(err, '清空失败'))
    }
  }

  const captureNow = async () => {
    try {
      const next = await window.api.captureClipboardHistoryNow()
      setItems(next.items)
      if (next.items[0]) selectEntry(next.items[0])
      tool.onToast('已同步当前系统剪贴板', 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '读取剪贴板失败'))
    }
  }

  const saveDraftEdit = async () => {
    if (!selected || selected.kind !== 'text' || !draft) return
    try {
      const next = await window.api.updateClipboardHistoryText(selected.id, draft)
      setItems(next.items)
      tool.onToast('已保存文本修改', 'success')
    } catch (err) {
      setError(formatWorkbenchError(err, '保存修改失败'))
    }
  }

  // Windows Win+V / Maccy keyboard-first navigation:
  // ↑/↓ move selection, Enter instant copy (+ auto-close), ⇧Enter insert to note, ⌘1–⌘9 instant pick
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        isConfirmDialogOpen() ||
        hasOpenPortalMenu() ||
        isPageGuideTourOpen() ||
        isHotkeyRecordingActive()
      ) {
        return
      }
      const target = e.target as HTMLElement | null
      if (target?.tagName === 'INPUT' && target !== searchRef.current) return
      const inTextarea = target?.tagName === 'TEXTAREA'
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        if (queue) finishQueue()
        else startExplicitQueue([])
        return
      }
      if (queue && !inTextarea) {
        if (e.key === 'Escape') {
          e.preventDefault()
          finishQueue()
          return
        }
        if (e.key === 'Enter' && selected && !target?.closest('button, a')) {
          e.preventDefault()
          choose(selected)
          return
        }
        if (mod) return
      }
      if (mod && !e.shiftKey && !e.altKey && e.key >= '1' && e.key <= '9') {
        const hit = visible[Number(e.key) - 1]
        if (hit) {
          e.preventDefault()
          if (!(autoCloseOnCopy && isStandalone)) {
            selectEntry(hit.item)
          }
          void copyEntry(hit.item)
        }
        return
      }
      const inInput = target?.tagName === 'INPUT' || inTextarea
      // Allow pressing ⌘V / Ctrl+V when not editing text to immediately copy + paste selected item into previous app
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v' && !inInput && selected) {
        e.preventDefault()
        void copyEntry(selected, selected.kind === 'text' ? draft : undefined, false, true)
        return
      }
      if (inTextarea) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!visible.length) return
        e.preventDefault()
        const curIdx = visible.findIndex((v) => v.item.id === effectiveChosenId)
        const nextIdx =
          curIdx < 0
            ? 0
            : (curIdx + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length
        const nextItem = visible[nextIdx].item
        selectEntry(nextItem)
        requestAnimationFrame(() => {
          listContainerRef.current
            ?.querySelector<HTMLElement>(`[data-clip-id="${CSS.escape(nextItem.id)}"]`)
            ?.scrollIntoView({ block: 'nearest' })
        })
      } else if (e.key === 'Enter' && selected) {
        if (target?.closest('button, a, select')) return
        e.preventDefault()
        if (e.shiftKey && selected.kind === 'text' && tool.hasActiveNote) {
          const effectiveText = selected.id === chosenId && draft !== selected.value ? draft : selected.value
          tool.onInsertToNote(effectiveText)
        } else {
          const overrideText =
            selected.kind === 'text' && selected.id === chosenId && draft !== selected.value ? draft : undefined
          void copyEntry(selected, overrideText)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, effectiveChosenId, selected, draft, selectEntry, copyEntry, tool, queue, choose, finishQueue, startExplicitQueue])

  const applyTransform = (fn: (text: string) => string, label: string) => {
    if (!selected || selected.kind !== 'text') return
    try {
      setDraft(fn(draft))
      tool.onToast(`已${label}`, 'info')
    } catch (err) {
      setError(formatWorkbenchError(err, `${label}失败`))
    }
  }

  useEffect(() => {
    const el = bodyContainerRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      const onResize = () => {
        if (typeof window !== 'undefined') setContainerWidth(window.innerWidth)
      }
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }
    const updateWidth = () => {
      const w = Math.round(el.getBoundingClientRect().width)
      if (w > 0) setContainerWidth((prev) => (prev === w ? prev : w))
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const isCompactHeader = containerWidth < COMPACT_HEADER_BREAKPOINT_PX
  const isStackedSplit = containerWidth < 520
  const chipsScrollRef = useRef<HTMLDivElement>(null)
  const [chipsOverflow, setChipsOverflow] = useState({ left: false, right: false })

  const updateChipsOverflow = useCallback(() => {
    const el = chipsScrollRef.current
    if (!el) return
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setChipsOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  useEffect(() => {
    updateChipsOverflow()
  }, [containerWidth, filterChipDefs, updateChipsOverflow])

  useEffect(() => {
    if (!isCompactHeader) setViewMenuOpen(false)
  }, [isCompactHeader])

  const useCompactWinvFooter = isStandalone && viewStyle === 'winv' && !queue
  const activeSeparatorOption = getClipboardMergeSeparatorOption(mergeSeparator)
  const activeSeparatorLabel =
    mergeSeparator === 'custom' && mergeCustomSeparator.trim().length > 0 && mergeCustomSeparator.trim().length <= 4
      ? mergeCustomSeparator.trim()
      : activeSeparatorOption.shortLabel
  const checkedCount = queue?.length ?? 0
  const allVisibleTextChecked =
    visibleTextIds.length > 0 && Boolean(queue?.length) && visibleTextIds.every((id) => queue!.includes(id))

  const filterBar = (
    <div className="shrink-0 px-2.5 pt-2 pb-1.5 border-b border-hairline bg-window space-y-1.5">
      <div className="flex items-center gap-1.5">
        <SearchField
          ref={searchRef}
          data-initial-focus=""
          controlSize="sm"
          className="flex-1 min-w-0 transition-none"
          aria-label="搜索剪贴板"
          placeholder="搜索剪贴板历史…"
          value={query}
          onValueChange={setQuery}
        />
        <Button
          ref={mergeConfigBtnRef}
          size="sm"
          variant="secondary"
          data-clipboard-merge-config=""
          aria-label={`批量勾选拼接分隔符：${activeSeparatorOption.label}，点击配置`}
          aria-haspopup="dialog"
          aria-expanded={mergeConfigOpen}
          title={`勾选结果拼接分隔符：${activeSeparatorOption.label}（点击配置）`}
          className={`shrink-0 px-2 gap-1 ${
            checkedCount > 0 ? 'border-accent/50 text-accent bg-accent-soft/50' : ''
          }`}
          onMouseDown={(e) => {
            if (e.button === 0) e.preventDefault()
          }}
          onClick={() => setMergeConfigOpen((v) => !v)}
        >
          <CornerDownLeft className="w-3 h-3 opacity-80 shrink-0" strokeWidth={1.75} />
          {!isCompactHeader && <span className="text-caption whitespace-nowrap">{activeSeparatorLabel}</span>}
          {checkedCount > 0 && (
            <span className="inline-flex min-w-[16px] h-4 px-1 items-center justify-center rounded-full bg-accent text-on-accent text-micro font-semibold tabular-nums leading-none">
              {checkedCount}
            </span>
          )}
          <ChevronDown
            className={`w-3 h-3 opacity-75 shrink-0 transition-transform duration-[var(--mv-dur-fast)] ${mergeConfigOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
          />
        </Button>
        <Popover
          open={mergeConfigOpen}
          anchorEl={mergeConfigBtnRef.current}
          align="right"
          widthClass="w-56"
          label="批量勾选拼接配置"
          onClose={() => setMergeConfigOpen(false)}
        >
          <div className="w-full space-y-1">
            <MenuSection title="勾选拼接分隔符" />
            <div className="space-y-0.5">
              {CLIPBOARD_MERGE_SEPARATOR_OPTIONS.map((opt) => {
                const isSelected = mergeSeparator === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-composite-row
                    aria-pressed={isSelected}
                    onClick={() => {
                      setMergeSeparator(opt.value)
                      if (opt.value !== 'custom') setMergeConfigOpen(false)
                    }}
                    className={`mv-menu-row w-full text-left flex items-center justify-between gap-2 select-none ${
                      isSelected
                        ? 'text-accent font-medium bg-accent-soft/40 hover:bg-accent-soft/60'
                        : 'text-primary hover:bg-subtle'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      <span className="block truncate text-micro text-tertiary font-normal">{opt.description}</span>
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-accent" strokeWidth={2} />}
                  </button>
                )
              })}
            </div>
            {mergeSeparator === 'custom' && (
              <div className="px-2 pt-1 pb-0.5">
                <TextField
                  autoFocus
                  controlSize="sm"
                  aria-label="自定义拼接分隔符"
                  placeholder="支持 \n 换行、\t 制表符"
                  value={mergeCustomSeparator}
                  maxLength={50}
                  onChange={(e) => setMergeCustomSeparator(e.target.value)}
                />
              </div>
            )}
            <MenuSeparator />
            <label className="px-2 py-1.5 rounded-md hover:bg-subtle flex items-center justify-between gap-2 text-footnote text-primary cursor-pointer select-none">
              <span>合并时自动去重</span>
              <Switch checked={mergeDedupe} onChange={setMergeDedupe} ariaLabel="合并时自动去重" />
            </label>
            <MenuSeparator />
            <MenuItem
              disabled={visibleTextIds.length === 0}
              label={allVisibleTextChecked ? '取消全选当前文本' : `全选当前文本（${visibleTextIds.length}）`}
              onSelect={toggleSelectAllVisible}
            />
            {checkedCount > 0 && (
              <MenuItem
                danger
                label={`清空已勾选（${checkedCount} 条）`}
                onSelect={finishQueue}
              />
            )}
          </div>
        </Popover>
        {isCompactHeader && (
          <>
            <Button
              ref={viewMenuBtnRef}
              size="sm"
              variant="secondary"
              data-clipboard-view-menu=""
              data-view-style={viewStyle}
              aria-label={`当前视图：${viewStyle === 'winv' ? '速贴' : '编辑'}，点击切换视图`}
              aria-haspopup="menu"
              aria-expanded={viewMenuOpen}
              className="shrink-0 px-2 gap-1"
              onClick={() => setViewMenuOpen((v) => !v)}
            >
              <span>{viewStyle === 'winv' ? '速贴' : '编辑'}</span>
              <ChevronDown
                className={`w-3 h-3 opacity-75 transition-transform duration-[var(--mv-dur-fast)] ${viewMenuOpen ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
              />
            </Button>
            <PortalMenu
              open={viewMenuOpen}
              anchorEl={viewMenuBtnRef.current}
              align="right"
              widthClass="w-36"
              onClose={() => setViewMenuOpen(false)}
            >
              <MenuItem
                label="速贴视图"
                checked={viewStyle === 'winv'}
                onSelect={() => setViewStyle('winv')}
              />
              <MenuItem
                label="编辑视图"
                checked={viewStyle === 'split'}
                onSelect={() => setViewStyle('split')}
              />
            </PortalMenu>
          </>
        )}
      </div>
      <div
        ref={chipsScrollRef}
        onScroll={updateChipsOverflow}
        data-fade-left={chipsOverflow.left ? 'true' : undefined}
        data-fade-right={chipsOverflow.right ? 'true' : undefined}
        className="mv-clip-chips flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {filterChipDefs.map(([mode, label, cnt]) => (
          <FilterChip
            key={mode}
            active={filterMode === mode}
            count={cnt}
            className="h-[26px] px-2 text-micro"
            onMouseDown={(e) => {
              if (e.button === 0) e.preventDefault()
            }}
            onClick={() => {
              setFilterMode(mode)
              focusSearchInput()
            }}
          >
            {label}
          </FilterChip>
        ))}
      </div>
    </div>
  )

  const renderCardList = (clickCopiesImmediately: boolean) => (
    <div ref={listContainerRef} className="mv-plugin-canvas mv-clip-list flex-1 min-h-0 overflow-y-auto mv-thin-scroll py-2 pl-2.5 pr-px space-y-1.5">
      {visible.length === 0 ? (
        <div className="py-16 px-4 text-center text-caption text-tertiary space-y-2">
          <div className="w-11 h-11 mx-auto rounded-xl bg-subtle border border-separator/70 flex items-center justify-center">
            <Clipboard className="w-5 h-5 opacity-50" strokeWidth={1.75} />
          </div>
          <p className="text-footnote font-medium text-secondary">
            {items.length ? '没有匹配的剪贴板条目' : paused || !monitoring ? '已暂停记录' : '后台已自动监听系统剪贴板'}
          </p>
          {monitoring && !paused && <p>复制文字、文件或截图，自动归档到这里</p>}
        </div>
      ) : (
        visible.map(({ item, smartKind }, index) => {
          const active = effectiveChosenId === item.id
          const justCopied = copiedId === item.id
          const checkedIndex = queue ? queue.indexOf(item.id) : -1
          const isChecked = checkedIndex >= 0
          return (
            <div
              key={item.id}
              data-clip-id={item.id}
              data-kind={item.kind}
              data-composite-row
              data-active={active ? 'true' : undefined}
              data-checked={isChecked ? 'true' : undefined}
              data-copied={justCopied ? 'true' : undefined}
              onContextMenu={e => {
                e.preventDefault()
                if (!queue) setContext({ item, x: e.clientX, y: e.clientY })
              }}
              aria-disabled={!!queue && clickCopiesImmediately && item.kind !== 'text'}
              title={queue && item.kind !== 'text' ? '仅支持合并文本' : undefined}
              onClick={() => {
                if (queue && clickCopiesImmediately) {
                  choose(item, true)
                  return
                }
                if (clickCopiesImmediately) {
                  if (!(autoCloseOnCopy && isStandalone)) {
                    selectEntry(item)
                  }
                  void copyEntry(item)
                } else {
                  selectEntry(item)
                }
              }}
              onDoubleClick={() => {
                if (!queue && !clickCopiesImmediately) void copyEntry(item)
              }}
              className={`mv-clip-card group flex flex-col cursor-pointer overflow-hidden ${queue && item.kind !== 'text' ? 'opacity-50' : ''}`}
            >
              <div className="mv-clip-body flex items-start gap-2 pl-2 pr-2.5 pt-2.5 pb-2">
                {item.kind === 'text' ? (
                  <button
                    type="button"
                    data-composite-row
                    data-clip-checkbox=""
                    data-checked={isChecked ? 'true' : undefined}
                    role="checkbox"
                    aria-checked={isChecked}
                    aria-label={isChecked ? `取消勾选第 ${checkedIndex + 1} 项` : '勾选以批量合并'}
                    title={isChecked ? `已勾选（第 ${checkedIndex + 1} 条），点击取消` : '勾选以批量合并'}
                    onMouseDown={(e) => {
                      e.stopPropagation()
                      if (e.button === 0) e.preventDefault()
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      choose(item, true)
                    }}
                    className="mv-clip-check-slot mv-keyboard-focus"
                  >
                    <span className="mv-clip-check-box" aria-hidden="true">
                      {isChecked ? checkedIndex + 1 : null}
                    </span>
                  </button>
                ) : (
                  <span
                    className="mv-clip-check-spacer"
                    aria-hidden="true"
                    title="图片和文件暂不参与文本合并"
                  />
                )}
                {item.kind === 'image' ? (
                  <div className="mv-clip-thumb mv-thumb-checker relative h-16 w-24 rounded-lg border border-separator/70 overflow-hidden shrink-0 flex items-center justify-center shadow-xs">
                    <img
                      src={item.value}
                      alt="剪贴板图片"
                      className="max-h-full max-w-full object-contain"
                      loading="lazy"
                    />
                    {item.width && item.height && (
                      <span className="absolute bottom-1 right-1 px-1 py-[1px] rounded-xs bg-hud/80 text-hud-text text-micro font-mono tabular-nums leading-none">
                        {item.width}×{item.height}
                      </span>
                    )}
                  </div>
                ) : smartKind === 'color' ? (
                  <span
                    className="w-7 h-7 rounded-md border border-separator-strong shrink-0 mt-0.5 shadow-card ring-1 ring-window"
                    style={{ backgroundColor: item.value.trim() }}
                  />
                ) : (
                  <span className="mv-clip-kind-icon mt-0.5" aria-hidden="true">
                    {smartKindIcon(smartKind)}
                  </span>
                )}

                <div className="min-w-0 flex-1 space-y-1">
                  <div
                    className={`text-primary line-clamp-3 whitespace-pre-wrap ${
                      smartKind === 'code' || smartKind === 'json' || smartKind === 'color'
                        ? 'text-micro font-mono leading-[1.5] break-all'
                        : 'text-caption leading-[1.48] tracking-[-0.005em] break-words'
                    }`}
                  >
                    {item.kind === 'image'
                      ? `图片截图${item.width && item.height ? ` · ${item.width} × ${item.height}` : ''}`
                      : item.value.trim().slice(0, 260) || '(空白文本)'}
                  </div>
                  {item.kind === 'file' && item.filePaths && (
                    <p
                      className="truncate text-micro leading-snug text-tertiary"
                      title={item.filePaths.join('\n')}
                    >
                      {item.filePaths.length} 项 · {formatClipFileDir(item.filePaths[0])}
                    </p>
                  )}
                  {(item.alias || (item.tags && item.tags.length > 0)) && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {item.alias && (
                        <span className="inline-flex items-center px-1.5 py-[1px] rounded-sm bg-accent-soft text-accent text-micro font-medium max-w-full truncate">
                          {item.alias}
                        </span>
                      )}
                      {item.tags?.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center px-1.5 py-[1px] rounded-sm bg-subtle text-tertiary text-micro max-w-full truncate"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mv-clip-meta">
                <div className="min-w-0 flex items-center gap-1.5">
                  {item.pinned && (
                    <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-0.5 px-1.5 py-[1px] rounded-sm bg-accent-soft text-accent font-medium">
                      <Pin className="w-2.5 h-2.5 shrink-0 fill-current" strokeWidth={2} />
                      置顶
                    </span>
                  )}
                  <span className="shrink-0 whitespace-nowrap">{smartKindLabel(smartKind)}</span>
                  <span aria-hidden="true" className="shrink-0 opacity-60">·</span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums">{formatRelativeTime(item.savedAt, nowTick)}</span>
                  {item.kind === 'text' && (
                    <span className="mv-clip-char-count shrink-0 whitespace-nowrap tabular-nums">
                      <span aria-hidden="true" className="mr-1.5 opacity-60">·</span>
                      {item.value.length} 字
                    </span>
                  )}
                  {justCopied && (
                    <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-0.5 px-1.5 py-[1px] rounded-sm bg-success text-on-ink font-medium">
                      <Check className="w-3 h-3 shrink-0" strokeWidth={2} />
                      已复制
                    </span>
                  )}
                </div>

                <div className="ml-auto min-w-0 flex items-center gap-1.5 pl-1">
                  {item.sourceApp && (
                    <span className="mv-clip-source" title={`来源应用：${item.sourceApp}`}>
                      <AppWindow className="w-2.5 h-2.5 shrink-0 opacity-75" strokeWidth={1.75} />
                      <span className="truncate">{item.sourceApp}</span>
                    </span>
                  )}
                  {!queue && index < 9 && (
                    <span className="shrink-0 opacity-85 transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-0 group-focus-within:opacity-0">
                      <Kbd keys={`${IS_MAC ? '⌘' : 'Ctrl+'}${index + 1}`} isMac={IS_MAC} />
                    </span>
                  )}
                </div>
              </div>

              {!queue && <div data-custom-bg-solid="true" className="pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-md border border-separator/80 bg-elevated p-0.5 shadow-card opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-[var(--mv-dur-fast)]">
                <IconButton
                  size="xs"
                  label="仅复制（保持窗口打开）"
                  onClick={(e) => {
                    e.stopPropagation()
                    selectEntry(item)
                    void copyEntry(item, undefined, true)
                  }}
                >
                  {justCopied ? (
                    <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </IconButton>
                <IconButton
                  size="xs"
                  active={item.pinned}
                  label={item.pinned ? '取消置顶' : '置顶（清空时不删除）'}
                  onClick={(e) => {
                    e.stopPropagation()
                    void togglePin(item.id)
                  }}
                >
                  <Pin className={`w-3.5 h-3.5 ${item.pinned ? 'fill-current' : ''}`} strokeWidth={1.75} />
                </IconButton>
                <IconButton label="更多操作" size="xs" onClick={e => {
                  e.stopPropagation()
                  const bounds = e.currentTarget.getBoundingClientRect()
                  setContext({ item, x: bounds.left, y: bounds.bottom })
                }}><Ellipsis size={14} /></IconButton>
                <IconButton
                  size="xs"
                  danger
                  label="删除"
                  onClick={(e) => {
                    e.stopPropagation()
                    void removeEntry(item.id)
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>}
            </div>
          )
        })
      )}
    </div>
  )

  const rightInspectorPane = (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <PaneHeader
        title={
          selected ? (
            <span className="inline-flex items-center gap-1.5">
              {selectedSmartKind && smartKindIcon(selectedSmartKind)}
              <span>{selectedSmartKind ? smartKindLabel(selectedSmartKind) : ''}详情编辑</span>
            </span>
          ) : (
            '详情与文本处理'
          )
        }
        badge={
          selected ? (
            <span className="text-caption text-tertiary font-normal tabular-nums">
              {selected.kind === 'file' ? `${selected.filePaths?.length} 项` : selected.kind === 'text'
                ? `${draft.length} 字 · ${draft.split('\n').length} 行`
                : selected.width && selected.height
                  ? `${selected.width} × ${selected.height}`
                  : formatByteCount(Math.round((selected.value.length * 3) / 4))}
            </span>
          ) : null
        }
      />

      {!selected ? (
        <div key="empty" className="mv-fade-in flex-1 flex items-center justify-center text-caption text-tertiary">
          选择左侧条目即可编辑、格式化或保存
        </div>
      ) : selected.kind === 'file' ? (
        <div key={selected.id} className="mv-fade-in mv-thin-scroll space-y-1 overflow-y-auto p-2">
          {selected.filePaths?.map(p => <Button key={p} variant="plain" className="w-full justify-start" title={p}
            icon={<Files size={14} />} onClick={() => void window.api.showItemInFolder(p)}><span className="truncate">{p}</span></Button>)}
        </div>
      ) : selected.kind === 'image' ? (
        <div key={selected.id} className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              icon={imgZoom100 ? <ZoomOut className="w-3 h-3" strokeWidth={1.75} /> : <ZoomIn className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => setImgZoom100((v) => !v)}
            >
              {imgZoom100 ? '适应窗口' : '100% 原图'}
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={<Download className="w-3 h-3" strokeWidth={1.75} />}
              onClick={() => {
                void handleDownloadSelectedImage(selected)
              }}
            >
              保存原图
            </Button>
            {failedFullImageIds.has(selected.id) && (
              <Button
                size="xs"
                variant="secondary"
                icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => void retryFetchFullImage(selected.id)}
              >
                重新读取原图
              </Button>
            )}
          </div>
          {failedFullImageIds.has(selected.id) && (
            <div className="shrink-0 px-3 py-1.5 border-b border-warning/40 bg-warning-soft/60 text-caption text-warning flex items-center justify-between gap-2">
              <span>原始图片暂未能读回，当前仅展示缩略图（不会将缩略图当原图保存）</span>
              <Button size="xs" variant="secondary" onClick={() => void retryFetchFullImage(selected.id)}>
                重取此条
              </Button>
            </div>
          )}
          <div
            className={`flex-1 min-h-0 overflow-auto mv-thin-scroll p-4 bg-subtle/50 flex ${
              imgZoom100 ? '' : 'items-center justify-center'
            }`}
          >
            <img
              src={selectedPreviewImageSrc}
              alt="剪贴板图片"
              className={
                imgZoom100
                  ? 'm-auto max-w-none rounded-md shadow-card'
                  : 'max-w-full max-h-full object-contain rounded-md shadow-card'
              }
            />
          </div>
        </div>
      ) : (
        <div key={selected.id} className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="shrink-0 px-3 py-1.5 border-b border-separator/60 bg-list/30 flex items-center gap-1 flex-wrap">
            <Button size="xs" variant="plain" onClick={() => applyTransform((t) => t.trim(), '去除空白')}>
              去首尾空白
            </Button>
            <Button size="xs" variant="plain" onClick={() => applyTransform((t) => t.replace(/\s*\r?\n\s*/g, ' ').trim(), '合并单行')}>
              合并单行
            </Button>
            <Button size="xs" variant="plain" onClick={() => applyTransform((t) => JSON.stringify(JSON.parse(t), null, 2), '格式化 JSON')}>
              格式化 JSON
            </Button>
            <Button size="xs" variant="plain" onClick={() => applyTransform((t) => t.toUpperCase(), '转大写')}>
              大写
            </Button>
            <Button size="xs" variant="plain" onClick={() => applyTransform((t) => t.toLowerCase(), '转小写')}>
              小写
            </Button>
            <span className="h-3.5 w-px bg-separator mx-0.5 shrink-0" aria-hidden="true" />
            <Button
              size="xs"
              variant="plain"
              disabled={!draft.trim() || Boolean(aiClipBusy)}
              loading={aiClipBusy === 'translate'}
              icon={<Sparkles className="w-3 h-3 text-accent" strokeWidth={1.75} />}
              onClick={() => void runClipboardAi('translate')}
            >
              翻译
            </Button>
            <Button
              size="xs"
              variant="plain"
              disabled={!draft.trim() || Boolean(aiClipBusy)}
              loading={aiClipBusy === 'summary'}
              onClick={() => void runClipboardAi('summary')}
            >
              总结
            </Button>
            <Button
              size="xs"
              variant="plain"
              disabled={!draft.trim() || Boolean(aiClipBusy)}
              loading={aiClipBusy === 'rewrite'}
              onClick={() => void runClipboardAi('rewrite')}
            >
              改写
            </Button>
            {URL_RE.test(draft.trim()) && (
              <Button
                size="xs"
                variant="secondary"
                icon={<ExternalLink className="w-3 h-3" strokeWidth={1.75} />}
                onClick={() => window.open(draft.trim(), '_blank', 'noopener,noreferrer')}
              >
                打开链接
              </Button>
            )}
          </div>
          <textarea
            aria-label="剪贴板文本编辑"
            className={workbenchFlushEditorClass}
            value={draft}
            maxLength={250_000}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
          />
          {aiClipResult && (
            <div className="shrink-0 max-h-40 overflow-y-auto mv-thin-scroll px-3 py-2 border-t border-separator bg-sidebar/70 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-caption">
                <span className="inline-flex items-center gap-1 font-semibold text-accent">
                  <Sparkles className="w-3 h-3" strokeWidth={1.75} />
                  <span>{aiClipResult.label}{aiClipBusy ? '中…' : ''}</span>
                </span>
                <div className="flex items-center gap-1">
                  {aiClipResult.text.trim() && (
                    <>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          void copyTextToClipboard(aiClipResult.text.trim()).then((ok) => {
                            if (ok) tool.onToast('已复制 AI 处理结果', 'success')
                          })
                        }}
                      >
                        复制结果
                      </Button>
                      <Button
                        size="xs"
                        variant="plain"
                        onClick={() => {
                          setDraft(aiClipResult.text.trim())
                          setAiClipResult(null)
                        }}
                      >
                        填入编辑区
                      </Button>
                    </>
                  )}
                  <Button
                    size="xs"
                    variant="plain"
                    onClick={() => {
                      aiClipAbortRef.current?.()
                      setAiClipBusy(null)
                      setAiClipResult(null)
                    }}
                  >
                    关闭
                  </Button>
                </div>
              </div>
              <div className="text-caption text-primary whitespace-pre-wrap leading-relaxed select-text">
                {aiClipResult.text || '正在生成…'}
              </div>
            </div>
          )}
          {draft !== selected.value && (
            <div className="shrink-0 px-3 py-1.5 border-t border-separator/70 bg-list/40 flex items-center justify-between gap-2">
              <span className="text-caption text-warning">文本已修改</span>
              <div className="flex items-center gap-1.5">
                <Button size="xs" variant="plain" onClick={() => setDraft(selected.value)}>
                  还原
                </Button>
                <Button size="xs" variant="primary" disabled={!draft} onClick={() => void saveDraftEdit()}>
                  保存修改
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )

  return (
    <WorkbenchLayout
      {...tool}
      flush
      hideSwitcher
      hideHeaderPageGuide={isCompactHeader}
      title="剪贴板"
      icon={<Clipboard size={16} strokeWidth={1.75} />}
      subtitle={isStandalone ? undefined : '后台自动记录 · 快捷键随时呼出'}
      onPrimary={() => !queue && !hasOpenPortalMenu() && selected && void copyEntry(selected, selected.kind === 'text' ? draft : undefined)}
      onFind={() => searchRef.current?.focus()}
      headerActions={
        <div className="flex items-center gap-1 shrink-0">
          {!isCompactHeader && (
            <SegmentedControl<ViewStyle>
              size="sm"
              value={viewStyle}
              onChange={setViewStyle}
              options={[
                { value: 'winv', label: '速贴' },
                { value: 'split', label: '编辑' }
              ]}
            />
          )}
          <IconButton
            ref={settingsBtnRef}
            size="sm"
            active={settingsOpen}
            label="剪贴板偏好与操作"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
          <Popover
            open={settingsOpen}
            anchorEl={settingsBtnRef.current}
            align="right"
            label="剪贴板偏好与操作"
            onClose={() => setSettingsOpen(false)}
          >
            <div className="w-full space-y-0.5">
              <label className="px-2 py-1.5 rounded-md hover:bg-subtle flex items-center justify-between gap-2 text-footnote text-primary cursor-pointer select-none">
                <span>自动记录</span>
                <Switch checked={monitoring} onChange={() => void toggleMonitoring()} ariaLabel="自动记录剪贴板" />
              </label>
              {isStandalone && (
                <>
                  <label className="px-2 py-1.5 rounded-md hover:bg-subtle flex items-center justify-between gap-2 text-footnote text-primary cursor-pointer select-none">
                    <span>选后回原应用</span>
                    <Switch checked={autoCloseOnCopy} onChange={setAutoCloseOnCopy} ariaLabel="选后自动隐藏回原应用" />
                  </label>
                  {autoCloseOnCopy && (
                    <>
                      <label className="px-2 py-1.5 rounded-md hover:bg-subtle flex items-center justify-between gap-2 text-footnote text-primary cursor-pointer select-none">
                        <span>自动 {PASTE_HOTKEY_LABEL} 粘贴</span>
                        <Switch
                          checked={autoPasteOnCopy}
                          onChange={setAutoPasteOnCopy}
                          ariaLabel={`自动模拟 ${PASTE_HOTKEY_LABEL} 粘贴到原应用`}
                        />
                      </label>
                      {IS_MAC && autoPasteOnCopy && needsAccessibilityHint && (
                        <div className="mx-1.5 mb-1 px-2 py-1.5 rounded-md bg-warning-soft/70 border border-warning/30 text-caption text-primary space-y-1">
                          <div className="text-warning font-medium">尚未获得 macOS「辅助功能」权限</div>
                          <div className="text-secondary leading-snug">
                            授权后即可自动 {PASTE_HOTKEY_LABEL} 粘贴；若列表已有 MarkVault，请先点「-」移除再重新添加。
                          </div>
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => {
                              setSettingsOpen(false)
                              void window.api.requestAccessibilityPermission()
                            }}
                          >
                            前往系统设置授权
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
              <div className="px-2 py-1.5 rounded-md space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-footnote text-primary">
                  <span className="shrink-0">勾选拼接分隔符</span>
                  <DropdownSelect
                    size="xs"
                    className="w-24 shrink-0"
                    menuWidthClass="w-40"
                    ariaLabel="勾选拼接分隔符"
                    value={mergeSeparator}
                    onChange={(next) => setMergeSeparator(next as ClipboardMergeSeparatorKey)}
                    options={CLIPBOARD_MERGE_SEPARATOR_OPTIONS.map((opt) => ({
                      label: opt.shortLabel,
                      value: opt.value
                    }))}
                  />
                </div>
                {mergeSeparator === 'custom' && (
                  <TextField
                    controlSize="sm"
                    className="h-6 px-2 text-caption"
                    aria-label="自定义拼接分隔符"
                    placeholder="支持 \n 换行、\t 制表符"
                    value={mergeCustomSeparator}
                    maxLength={50}
                    onChange={(e) => setMergeCustomSeparator(e.target.value)}
                  />
                )}
              </div>
              <ClipboardPrivacyPanel privacy={privacy} change={changePrivacy} />
              <MenuSeparator />
              {paused ? <MenuItem label="结束隐私暂停" onSelect={() => pause(0)} /> : <>
                <MenuItem label="隐私暂停 5 分钟" onSelect={() => pause(5)} />
                <MenuItem label="隐私暂停 15 分钟" onSelect={() => pause(15)} />
              </>}
              <MenuItem label={queue ? '退出多选' : '多选合并'} shortcut="CommandOrControl+Shift+M"
                onSelect={() => queue ? finishQueue() : startExplicitQueue([])} />
              <MenuItem
                disabled={paused}
                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="立即同步剪贴板"
                onSelect={() => void captureNow()}
              />
              {clipboardShortcut.toLowerCase() !== RECOMMENDED_CLIPBOARD_ACCEL.toLowerCase() && (
                <MenuItem
                  icon={<Keyboard className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label={`呼出改为 ${RECOMMENDED_CLIPBOARD_LABEL}`}
                  onSelect={() => void bindRecommendedShortcut()}
                />
              )}
              {isCompactHeader && (
                <MenuItem
                  icon={<CircleHelp className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  label="操作指引"
                  onSelect={() => {
                    setSettingsOpen(false)
                    triggerPageGuide('plugin.builtin.clipboard-history')
                  }}
                />
              )}
              <MenuItem
                icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="清空未置顶且无标签条目"
                danger
                disabled={!items.some((i) => !i.pinned && !i.tags?.length)}
                onSelect={() => void clearUnpinned()}
              />
            </div>
          </Popover>
        </div>
      }
      statusBar={
        queue || useCompactWinvFooter ? null : (
          <span>
            {viewStyle === 'winv'
              ? IS_MAC
                ? '单击卡片 / Enter / ⌘1–9 即刻复制'
                : '单击卡片 / Enter / Ctrl+1–9 即刻复制'
              : isStackedSplit
                ? IS_MAC
                  ? '双击上方条目秒复制 · ⇧Enter 插入笔记'
                  : '双击上方条目秒复制 · Shift+Enter 插入笔记'
                : IS_MAC
                  ? '双击左侧条目秒复制 · ⇧Enter 插入笔记'
                  : '双击左侧条目秒复制 · Shift+Enter 插入笔记'}
          </span>
        )
      }
      actions={
        queue || useCompactWinvFooter ? null : (
          <>
            {tool.hasActiveNote && (
              <Button
                size="sm"
                variant="secondary"
                disabled={!selected || insertingImage || (selected.kind === 'text' && !draft)}
                icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() =>
                  selected?.kind === 'image'
                    ? void handleInsertSelectedImageToNote(selected)
                    : tool.onInsertToNote(selected?.filePaths?.join('\n') || draft)
                }
              >
                <span className="max-w-[110px] truncate">{tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '插入笔记'}</span>
              </Button>
            )}
            {(tool.canCreateNote ?? tool.hasActiveNote) && (
              <Button
                size="sm"
                variant="secondary"
                disabled={selected?.kind !== 'text' || !draft}
                icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => tool.onCreateNoteWithText('剪贴板摘录', draft)}
              >
                另存笔记
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={!selected || (selected.kind === 'text' && !draft)}
              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => selected && void copyEntry(selected, selected.kind === 'text' ? draft : undefined, true)}
            >
              仅复制
            </Button>
            {isStandalone && (
              <Button
                size="sm"
                variant="primary"
                disabled={!selected || (selected.kind === 'text' && !draft)}
                onClick={() => selected && void copyEntry(selected, selected.kind === 'text' ? draft : undefined, false, true)}
              >
                粘贴回原应用
              </Button>
            )}
          </>
        )
      }
    >
      <div ref={bodyContainerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <WorkbenchErrorBanner error={error} onDismiss={() => setError('')} />
        {needsAccessibilityHint && IS_MAC && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-warning-soft/60 text-primary px-3.5 py-2 text-caption border-b border-warning/30">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-medium text-primary">
                需要 macOS「辅助功能」权限才可自动 {PASTE_HOTKEY_LABEL} 上屏（当前仅复制）
              </div>
              <div className="text-secondary">
                若系统列表里已有 MarkVault，请先点「-」移除再点「+」重新添加。
              </div>
            </div>
            <Button
              size="xs"
              variant="primary"
              onClick={() => {
                void window.api.requestAccessibilityPermission()
              }}
            >
              前往授权
            </Button>
          </div>
        )}

        {context && <ClipboardItemActions item={context.item} point={context} tool={tool} close={() => setContext(null)}
          startQueue={() => startExplicitQueue([context.item.id])} />}
        <SplitPane
          storageKey="mv:split:clipboard"
          mode={viewStyle === 'winv' ? 'first' : 'split'}
          defaultRatio={isStackedSplit ? 54 : 45}
          minFirstPx={220}
          minSecondPx={220}
          stackBelowPx={520}
          first={
            <div
              className={`flex-1 min-h-0 flex flex-col overflow-hidden transition-colors duration-[var(--mv-dur-fast)] ${
                viewStyle === 'winv' ? 'bg-window' : 'bg-sidebar/50'
              }`}
            >
              {filterBar}
              {renderCardList(viewStyle === 'winv')}
              {queue && (
                <ClipboardMergeBar
                  ids={queue}
                  items={items}
                  visibleTextIds={visibleTextIds}
                  separator={mergeSeparator}
                  onSeparatorChange={setMergeSeparator}
                  customSeparator={mergeCustomSeparator}
                  onCustomSeparatorChange={setMergeCustomSeparator}
                  dedupe={mergeDedupe}
                  onDedupeChange={setMergeDedupe}
                  isStandalone={isStandalone}
                  onPasteMerged={pasteMergedText}
                  onToggleSelectAllVisible={toggleSelectAllVisible}
                  tool={tool}
                  finish={finishQueue}
                />
              )}
              {useCompactWinvFooter && (
                <div className="mv-plugin-statusbar mv-clip-footer shrink-0 h-10 px-2.5 flex items-center justify-between gap-2">
                  <Button
                    variant="plain"
                    size="xs"
                    onClick={() => paused ? pause(0) : void toggleMonitoring()}
                    className="h-6 px-1.5 -ml-1 shrink-0 whitespace-nowrap text-caption text-tertiary hover:text-primary inline-flex items-center gap-1.5"
                    title="点击切换后台自动记录状态"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${monitoring && !paused ? 'bg-success' : 'bg-tertiary/50'}`}
                      aria-hidden="true"
                    />
                    <span className="mv-clip-status-label">{paused ? '隐私暂停' : monitoring ? '记录中' : '已暂停'}</span>
                  </Button>
                  {selected && (
                    <div
                      data-guide-target="workbench-actions"
                      className="ml-auto flex items-center gap-1.5 shrink-0"
                    >
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={selected.kind === 'text' && !draft}
                        icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => void copyEntry(selected, selected.kind === 'text' ? draft : undefined, true)}
                      >
                        仅复制
                      </Button>
                      {tool.hasActiveNote && (
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={insertingImage || (selected.kind === 'text' && !draft)}
                          icon={<FileText className="w-3 h-3" strokeWidth={1.75} />}
                          title={tool.activeNoteTitle ? `插入《${tool.activeNoteTitle}》` : '插入当前笔记'}
                          onClick={() =>
                            selected.kind === 'image'
                              ? void handleInsertSelectedImageToNote(selected)
                              : tool.onInsertToNote(selected.filePaths?.join('\n') || draft || selected.value)
                          }
                        >
                          插入笔记
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={selected.kind === 'text' && !draft}
                        onClick={() => void copyEntry(selected, selected.kind === 'text' ? draft : undefined, false, true)}
                      >
                        粘贴回原应用
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          }
          second={rightInspectorPane}
        />
      </div>
    </WorkbenchLayout>
  )
}
