import { FeatureBoundary } from './ui/FeatureBoundary'
import { BootSplashReady } from './utils/bootSplash'
import { copyTextToClipboard } from './utils/clipboardWrite'
import { isPageGuidePreparing } from './ui/PageGuide'
import { isWorkbenchPlugin } from '@shared/workbenchPlugins'
import type { PluginToAiHandoffPayload } from '@shared/workbenchTypes'
/**
 * MarkVault 渲染进程主工作区根组件：导航、笔记编辑、同步状态与插件工作台编排。
 * 作者：Xuesong Tang
 */
import React, { lazy, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Tags,
  House,
  Focus,
  Activity,
  Bell,
  BookOpen,
  BookmarkPlus,
  Braces,
  Calculator,
  CalendarDays,
  Camera,
  CheckSquare,
  CircleHelp,
  Code2,
  Database,
  Download,
  FilePlus2,
  FolderOpen,
  History,
  Lock,
  LockOpen,
  Maximize2,
  Moon,
  PenLine,
  PictureInPicture2,
  Puzzle,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2
} from 'lucide-react'
import type {
  AppConfig,
  ImportProgress,
  ImportResult,
  InstalledPluginRecord,
  Note,
  NoteLockStatus,
  NoteSummary,
  PluginBatchAction,
  PluginBatchActionResult,
  PluginMove,
  PluginRepeatShortcutBehavior
} from '@shared/types'
import { usesDarkPalette } from '@shared/theme'
import { UnifiedSidebar } from './components/UnifiedSidebar'
import {
  MarkdownEditor,
  preloadEditor,
  type EditorViewMode,
  type MarkdownEditorHandle
} from './components/MarkdownEditor'
import { ContentZoomControls } from './components/ContentZoomControls'
import { MainWindowMaximizeButton } from './components/MainWindowMaximizeButton'
import { NoteTabsBar, type OpenNoteTab } from './components/NoteTabsBar'
import { ImportProgressCard } from './components/ImportProgressCard'
import { QuickSearchModal, type PaletteCommandItem } from './components/QuickSearchModal'
import type { InsightsTab } from './components/VaultInsightsModal'
import { moveSibling } from './utils/blockOrder'
import { clearWikiPreviewCache } from './utils/wikiPreviewCache'
import { getPref, resolveInitialWorkspaceView, setPref, usePref } from './utils/prefs'
import { initializePageGuideAutoStart } from './utils/pageGuideSeen'
import { shortcut } from './data/shortcuts'
import {
  useHotkeys,
  isWorkspaceOverlayOpen,
  isConfirmDialogOpen,
  isHotkeyRecordingActive
} from './hooks/useHotkeys'
import { UndoStack, neighborAfterDelete } from './utils/undoStack'
import { SyncStatusPill } from './components/SyncStatusPill'
import { EncryptedHtmlExportDialog } from './components/EncryptedHtmlExportDialog'
import { HomeDashboard } from './components/home/HomeDashboard'
import type { NoteBatchAction } from './components/UnifiedSidebar'
import type { SettingsTab } from './components/SettingsModal'
import { NoteLockPasswordModal, type NoteLockModalMode } from './components/NoteLockModals'
import type { HelpTab } from './components/HelpGuideModal'
import type { NoteTemplate } from './data/templates'
import {
  resolvePostImportNav,
  resolveTargetFolderId,
  useVault,
  type NavSelection
} from './hooks/useVault'
import { useNoteAutosave } from './hooks/useNoteAutosave'
import { useSyncStatus } from './hooks/useSyncStatus'
import { getRendererCacheBreakdown, runMemoryTrimHandlers } from './utils/cacheRegistry'
import { commitFocusedNodeViewDraft } from './components/editor/nodeViewDraft'
import { buildFolderHierarchy } from './utils/folders'
import { buildSortedFolderOrderGroups } from './utils/treeNav'
import { formatShortcut, LaunchLoadingOverlay, LazyPresence, MenuItem, Popover, SearchField, useConfirm, useToast } from './ui'

// Lazy-load secondary screens & modals so initial startup bundle stays lean
const WelcomeScreen = lazy(() =>
  import('./components/WelcomeScreen').then((m) => ({ default: m.WelcomeScreen }))
)
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)
const TemplateModal = lazy(() =>
  import('./components/TemplateModal').then((m) => ({ default: m.TemplateModal }))
)
const HelpGuideModal = lazy(() =>
  import('./components/HelpGuideModal').then((m) => ({ default: m.HelpGuideModal }))
)
const VersionHistoryModal = lazy(() =>
  import('./components/VersionHistoryModal').then((m) => ({ default: m.VersionHistoryModal }))
)
const ConflictResolveSheet = lazy(() =>
  import('./components/ConflictResolveSheet').then((m) => ({ default: m.ConflictResolveSheet }))
)
const DailyHubModal = lazy(() =>
  import('./components/DailyHubModal').then((m) => ({ default: m.DailyHubModal }))
)
const VaultInsightsModal = lazy(() =>
  import('./components/VaultInsightsModal').then((m) => ({ default: m.VaultInsightsModal }))
)
const VisualManagementModal = lazy(() =>
  import('./components/VisualManagementModal').then((m) => ({ default: m.VisualManagementModal }))
)
const TagManagerSheet = lazy(() =>
  import('./components/TagManagerSheet').then((m) => ({ default: m.TagManagerSheet }))
)
const ShortcutSheet = lazy(() =>
  import('./components/ShortcutSheet').then((m) => ({ default: m.ShortcutSheet }))
)
const AiHubPage = lazy(() =>
  import('./components/ai/AiHubPage').then((m) => ({ default: m.AiHubPage }))
)
type AiHubTab = 'overview' | 'tokens' | 'conversations' | 'extensions'

export default function App() {
  const toast = useToast()
  const confirm = useConfirm()

  const [appConfig, setAppConfig] = useState<AppConfig | null>(null)
  const [configError, setConfigError] = useState<Error | null>(null)
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'))

  // Workspace layout
  const [focusMode, setFocusMode] = useState(false)
  const [mainView, setMainView] = usePref('mainView')
  const [aiHubOpen, setAiHubOpen] = useState(false)
  const [aiHubEverOpened, setAiHubEverOpened] = useState(false)
  const [aiHubTab, setAiHubTab] = useState<AiHubTab>('overview')
  const [aiHubTabSeq, setAiHubTabSeq] = useState(0)
  const startupView = useRef<'home' | 'editor'>(resolveInitialWorkspaceView(window.location.hash))
  const userNavigatedWorkspace = useRef(false)
  useLayoutEffect(() => setMainView(startupView.current), [setMainView])
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    const saved = getPref('editorSidebarOpen')
    if (saved === 'open') return window.innerWidth >= 860
    if (saved === 'closed') return false
    return window.innerWidth >= 860
  })
  const [homeSidebarOpen, setHomeSidebarOpen] = useState(
    () => window.innerWidth >= 860 && getPref('homeSidebarOpen')
  )
  const homeActive = mainView === 'home'
  const homeActiveRef = useRef(homeActive)
  homeActiveRef.current = homeActive
  const listVisible = aiHubOpen ? false : homeActive ? homeSidebarOpen : sidebarOpen
  const toggleSidebar = useCallback(() => {
    if (homeActive) {
      setHomeSidebarOpen((visible) => {
        const next = !visible
        setPref('homeSidebarOpen', next)
        return next
      })
    } else {
      setSidebarOpen((visible) => {
        const next = !visible
        setPref('editorSidebarOpen', next ? 'open' : 'closed')
        return next
      })
    }
  }, [homeActive])
  const [defaultView] = usePref('defaultView')
  const [viewMode, setViewModeState] = useState<EditorViewMode>(defaultView)
  const viewModeRef = useRef<EditorViewMode>(viewMode)
  viewModeRef.current = viewMode
  useEffect(() => {
    commitFocusedNodeViewDraft()
    startTransition(() => setViewModeState(defaultView))
  }, [defaultView])
  const setViewMode = useCallback((mode: EditorViewMode) => {
    // In split mode start CodeMirror and the preview together, before React
    // reaches the first lazy sibling. Keep the existing draft/scroll handoff.
    preloadEditor(mode)
    commitFocusedNodeViewDraft()
    startTransition(() => setViewModeState(mode))
  }, [])
  const switchViewMode = useCallback((mode: EditorViewMode) => {
    if (viewModeRef.current === mode) return
    editorHandleRef.current?.captureScrollRatio()
    setViewMode(mode)
  }, [setViewMode])
  const SIDEBAR_MIN_WIDTH = 160
  const SIDEBAR_MAX_WIDTH = 380
  const [sidebarWidth, setSidebarWidth] = useState<number>(
    () => Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Number(localStorage.getItem('mv:noteListW')) || 280))
  )
  const [sidebarNarrowWidth, setSidebarNarrowWidth] = useState<number>(
    () => Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Number(localStorage.getItem('mv:noteListNarrowW')) || 260))
  )
  const sidebarWidthsRef = useRef({ wide: sidebarWidth, narrow: sidebarNarrowWidth })
  sidebarWidthsRef.current = { wide: sidebarWidth, narrow: sidebarNarrowWidth }
  const [draggingSidebar, setDraggingSidebar] = useState(false)
  const beginSidebarResize = useCallback(() => setDraggingSidebar(true), [])
  const handleSidebarResizeStep = useCallback((delta: number): { width: number; boundary: 'min' | 'max' | null } => {
    const compact = window.innerWidth < 1100
    const railEdge = document.querySelector('.mv-nav-rail')?.getBoundingClientRect().right ?? 0
    const minW = SIDEBAR_MIN_WIDTH
    const maxW = Math.max(minW, Math.min(SIDEBAR_MAX_WIDTH, Math.round(window.innerWidth - railEdge - 480)))
    const current = sidebarWidthsRef.current[compact ? 'narrow' : 'wide']
    const raw = current + delta
    const next = Math.max(minW, Math.min(maxW, raw))
    const boundary: 'min' | 'max' | null = raw <= minW ? 'min' : raw >= maxW ? 'max' : null
    if (next !== current) {
      if (compact) setSidebarNarrowWidth(next)
      else setSidebarWidth(next)
      try {
        localStorage.setItem(compact ? 'mv:noteListNarrowW' : 'mv:noteListW', String(next))
      } catch {
        // ignore
      }
    }
    return { width: next, boundary }
  }, [])
  const [editorFocusTrigger, setEditorFocusTrigger] = useState(0)
  const [titleFocusTrigger, setTitleFocusTrigger] = useState(0)
  const [pendingHeadingJump, setPendingHeadingJump] = useState<{
    noteId: string
    heading: string
    citation?: boolean
    seq: number
  } | null>(null)
  const consumeHeadingJumpCb = useCallback(() => setPendingHeadingJump(null), [])
  const [requestedAiConversation, setRequestedAiConversation] = useState<{
    id: string
    seq: number
  } | null>(null)
  const requestedAiConvSeqRef = useRef(0)
  const consumeRequestedAiConvCb = useCallback(() => setRequestedAiConversation(null), [])

  // Sheets & Overlays
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [hasPendingUpdate, setHasPendingUpdate] = useState(false)
  const [inspectorOpen] = usePref('showInspector')
  const [inspectorTab] = usePref('inspectorTab')
  const aiPanelOpen = inspectorOpen && inspectorTab === 'ai'
  const [dailyHubOpen, setDailyHubOpen] = useState(false)
  const [dailyHubLinkCurrent, setDailyHubLinkCurrent] = useState(false)
  const [dailyHubPrefillTitle, setDailyHubPrefillTitle] = useState('')
  const [insightsOpen, setInsightsOpen] = useState(false)
  const [insightsTab, setInsightsTab] = useState<InsightsTab>('heatmap')
  const [plugins, setPlugins] = useState<InstalledPluginRecord[]>([])
  const [pluginsLoaded, setPluginsLoaded] = useState(false)
  const pluginsRef = useRef<InstalledPluginRecord[]>(plugins)
  pluginsRef.current = plugins
  const editorHandleRef = useRef<MarkdownEditorHandle | null>(null)
  const searchOpenRef = useRef(searchOpen)
  searchOpenRef.current = searchOpen
  const settingsOpenRef = useRef(settingsOpen)
  settingsOpenRef.current = settingsOpen
  const shortcutsOpenRef = useRef(false)
  const [openTabs, setOpenTabs] = useState<OpenNoteTab[]>([])
  const [, setPinnedTabs] = usePref('pinnedTabs')
  const [restoredTabVault, setRestoredTabVault] = useState<string | null>(null)
  const openTabsRef = useRef(openTabs)
  openTabsRef.current = openTabs
  const [navHistory, setNavHistory] = useState<{ stack: string[]; index: number }>({
    stack: [],
    index: -1
  })
  const navHistoryRef = useRef(navHistory)
  navHistoryRef.current = navHistory
  const undoStack = useRef(new UndoStack())
  const closedTabs = useRef<Array<{ tab: OpenNoteTab; index: number; pinned: boolean }>>([])
  const navigatingHistoryRef = useRef(false)
  const replaceTabTargetRef = useRef<{ oldId: string; newId: string } | null>(null)
  const [reminderBadge, setReminderBadge] = useState<{ pendingCount: number; dueCount: number }>({
    pendingCount: 0,
    dueCount: 0
  })
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('sync')
  const [highlightSyncIssue, setHighlightSyncIssue] = useState(false)
  const [expandSyncLogs, setExpandSyncLogs] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  shortcutsOpenRef.current = shortcutsOpen
  const [tagManagerOpen, setTagManagerOpen] = useState(false)
  const openTagManager = useCallback(() => setTagManagerOpen(true), [])
  const [helpTab, setHelpTab] = useState<HelpTab>('operations')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [encryptedExportOpen, setEncryptedExportOpen] = useState(false)
  const [encryptedExportBusy, setEncryptedExportBusy] = useState(false)
  const [conflictCopyId, setConflictCopyId] = useState<string | null>(null)
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null)
  const handleDismissImportProgress = useCallback(() => setImportProgress(null), [])
  const [movePicker, setMovePicker] = useState<{ note: NoteSummary; anchor: HTMLElement } | null>(null)
  const [locateNoteRequest, setLocateNoteRequest] = useState<{ noteId: string; seq: number } | null>(null)
  const lastMovePickerRef = useRef<{ note: NoteSummary; anchor: HTMLElement } | null>(null)
  if (movePicker) lastMovePickerRef.current = movePicker
  const activeMovePicker = movePicker ?? lastMovePickerRef.current
  const [moveQuery, setMoveQuery] = useState('')
  const openMovePicker = useCallback((note: NoteSummary, anchor: HTMLElement) => {
    setMoveQuery(''); setMovePicker({ note, anchor })
  }, [])
  const [emptyingTrash, setEmptyingTrash] = useState(false)
  const emptyingTrashRef = useRef(false)
  const [globalDragOver, setGlobalDragOver] = useState(false)
  const dragDepthRef = useRef(0)
  const [lockStatus, setLockStatus] = useState<NoteLockStatus>({
    hasPassword: false,
    hint: '',
    sessionUnlocked: false,
    lockedNoteCount: 0
  })
  const lockStatusRef = useRef(lockStatus)
  lockStatusRef.current = lockStatus
  const [lockModalState, setLockModalState] = useState<{
    open: boolean
    mode: NoteLockModalMode
    pendingNoteId?: string | null
  }>({ open: false, mode: 'setup', pendingNoteId: null })

  const vaultPath = appConfig?.currentVaultPath ?? null
  useEffect(() => {
    undoStack.current.clear()
    closedTabs.current = []
    setAiHubEverOpened(false)
  }, [vaultPath])

  const {
    folders,
    tags,
    notes,
    notesLoading,
    loadedSelection,
    loadedFilter,
    isScopePending,
    stats,
    selection,
    setSelection,
    filterText,
    setFilterText,
    commitFilterNow,
    sortBy,
    sortDir,
    setSortBy,
    activeListTitle,
    refreshMetadata,
    refreshNotesList,
    patchNoteFlags,
    patchNoteTitle
  } = useVault(vaultPath)

  const [visualCenterOpen, setVisualCenterOpen] = useState(false)
  const [visualCenterTab, setVisualCenterTab] = useState<'memory' | 'storage' | 'insights' | 'extensions'>('memory')
  const handleOpenVisualCenter = useCallback(
    (tab: 'memory' | 'storage' | 'insights' | 'extensions' = 'memory') => {
      setVisualCenterTab(tab)
      setVisualCenterOpen(true)
    },
    []
  )

  const openSettings = useCallback(
    (tab: SettingsTab = 'sync', highlightIssue = false, expandLogs = false) => {
      setSettingsTab(tab)
      setHighlightSyncIssue(highlightIssue)
      setExpandSyncLogs(expandLogs)
      setSettingsOpen(true)
    },
    []
  )
  const settingsTabRef = useRef(settingsTab)
  settingsTabRef.current = settingsTab
  const notifiedUpdateVersionRef = useRef<string | null>(null)

  useEffect(() => {
    const notifyIfUpdateAvailable = (status: {
      phase: string
      latestVersion?: string
    }) => {
      setHasPendingUpdate(
        status.phase === 'available-hot' ||
          status.phase === 'available-full' ||
          status.phase === 'ready-to-restart'
      )
      if (!status.latestVersion) return
      if (status.phase !== 'available-hot' && status.phase !== 'available-full') return
      if (notifiedUpdateVersionRef.current === status.latestVersion) return
      if (settingsOpenRef.current && settingsTabRef.current === 'about') return
      notifiedUpdateVersionRef.current = status.latestVersion
      toast({
        kind: 'info',
        message:
          status.phase === 'available-hot'
            ? `发现 MarkVault 新版本 v${status.latestVersion}（支持一键热更新）`
            : `发现 MarkVault 新版本 v${status.latestVersion}（需下载新版安装包）`,
        durationMs: 10_000,
        action: {
          label: status.phase === 'available-hot' ? '去更新' : '查看',
          onClick: () => openSettings('about')
        }
      })
    }

    void window.api.getUpdateStatus().then(notifyIfUpdateAvailable).catch(() => undefined)
    const unsubUpdate = window.api.onUpdateStatusChanged(notifyIfUpdateAvailable)
    const unsubOpenSettings = window.api.onOpenSettings((tab) => {
      const validTabs: SettingsTab[] = [
        'general', 'appearance', 'editor', 'ai', 'sync', 'notifications', 'shortcuts', 'storage', 'tools', 'about'
      ]
      openSettings(validTabs.includes(tab as SettingsTab) ? (tab as SettingsTab) : 'notifications')
    })
    return () => {
      unsubUpdate()
      unsubOpenSettings()
    }
  }, [openSettings, toast])
  const handleOpenSettings = useCallback(() => openSettings('general'), [openSettings])
  const handleOpenWorkbenchSettings = useCallback(
    (tab: 'shortcuts' | 'storage' = 'shortcuts') => openSettings(tab),
    [openSettings]
  )
  const handleOpenCreatePlugin = useCallback((mode: 'web-tool' | 'local-html') => {
    const directive = mode === 'web-tool' ? '__create_web_tool__' : '__create_local_html__'
    void window.api?.openPluginWindow?.('center', { initialText: directive })
  }, [])

  const handleOpenSyncLogs = useCallback(() => openSettings('sync', false, true), [openSettings])
  const openGuide = useCallback((tab: HelpTab) => {
    setHelpTab(tab)
    setHelpOpen(true)
  }, [])
  const handleOpenHelp = useCallback(() => openGuide('operations'), [openGuide])
  const handleOpenPluginGuide = useCallback(() => openGuide('plugins'), [openGuide])
  const handleOpenShortcutGuide = useCallback(() => openGuide('shortcuts'), [openGuide])
  const handleCloseHelp = useCallback(() => setHelpOpen(false), [])

  const moveFolderOptions = useMemo(() => buildFolderHierarchy(folders), [folders])
  const folderNameById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of moveFolderOptions) {
      map[item.folder.id] = item.pathLabel
    }
    return map
  }, [moveFolderOptions])

  const { syncStatus, refreshSyncStatus } = useSyncStatus(vaultPath, (errMsg) => {
    toast({
      kind: 'error',
      message: errMsg,
      action: { label: '去处理', onClick: () => openSettings('sync', true) },
      durationMs: 6000
    })
  })

  const refreshVaultLists = useCallback(async () => {
    await Promise.all([refreshMetadata(), refreshNotesList()])
    window.dispatchEvent(new Event('mv:notes-changed'))
  }, [refreshMetadata, refreshNotesList])

  const refreshListsRef = useRef(refreshVaultLists)
  refreshListsRef.current = refreshVaultLists

  const handleOpenConflictCopy = useCallback(
    (copyId: string) => {
      setSelection({ type: 'conflicts' })
      setConflictCopyId(copyId)
    },
    [setSelection]
  )

  const {
    activeNote,
    pendingNoteId,
    setActiveNote,
    backlinks,
    saving,
    saveFailed,
    markDirty,
    markClean,
    cancelPendingSelect,
    hasPendingSave,
    flushPendingSave,
    discardPendingForNote,
    selectNote: selectNoteInternal,
    handleChangeTitle,
    handleChangeContent,
    handleVaultReloaded
  } = useNoteAutosave({
    vaultPath,
    onAfterSave: refreshVaultLists,
    onNoteSaved: (saved) => {
      patchNoteTitle(saved)
    },
    onOpenConflictCopy: handleOpenConflictCopy
  })

  const handleHomeChanged = useCallback(async () => {
    await refreshVaultLists()
    await handleVaultReloaded()
    clearWikiPreviewCache()
  }, [handleVaultReloaded, refreshVaultLists])

  const [referenceNoteId, setReferenceNoteId] = useState<string | null>(null)
  const [fetchedReferenceNote, setFetchedReferenceNote] = useState<Note | null>(null)
  const referenceNoteIdRef = useRef<string | null>(null)
  referenceNoteIdRef.current = referenceNoteId

  const selectNote = useCallback(async (id: string) => {
    preloadEditor(viewModeRef.current)
    const selected = await selectNoteInternal(id, () => {
      setAiHubOpen(false)
      setMainView('editor')
    })
    return selected
  }, [selectNoteInternal, setMainView])

  const selectNoteInCurrentTab = useCallback(async (id: string) => {
    const previous = activeNoteRef.current?.id
    const currentTabs = openTabsRef.current
    const shouldReplaceInPlace = Boolean(
      previous &&
        previous !== id &&
        !getPref('pinnedTabs').includes(previous) &&
        !currentTabs.some((tab) => tab.id === id)
    )
    replaceTabTargetRef.current = shouldReplaceInPlace ? { oldId: previous!, newId: id } : null
    const ok = await selectNote(id)
    if (!ok) {
      if (replaceTabTargetRef.current?.newId === id) replaceTabTargetRef.current = null
      return false
    }
    return true
  }, [selectNote])

  const handleOpenHome = useCallback(() => {
    userNavigatedWorkspace.current = true
    cancelPendingSelect()
    commitFocusedNodeViewDraft()
    if (!hasPendingSave()) {
      setFocusMode(false)
      setAiHubOpen(false)
      setMainView('home')
      return
    }
    void flushPendingSave().then((saved) => {
      if (saved) {
        setFocusMode(false)
        setAiHubOpen(false)
        setMainView('home')
      }
    })
  }, [cancelPendingSelect, flushPendingSave, hasPendingSave, setMainView])

  // Stable sidebar navigation callback (defined early so sync/toast/create handlers can route cleanly)
  const handleSelectNav = useCallback(
    (sel: NavSelection) => {
      userNavigatedWorkspace.current = true
      setSelection(sel)
      setFilterText('')
      setSidebarOpen(true)
      if (window.innerWidth >= 860) setPref('editorSidebarOpen', 'open')
      setFocusMode(false)
      setAiHubOpen(false)
      setMainView('editor')
    },
    [setSelection, setFilterText, setMainView]
  )

  const focusHintShown = useRef(false)
  const [focusHint, setFocusHint] = useState(false)
  const toggleFocusMode = useCallback(() => {
    if (!activeNoteRef.current) return
    setAiHubOpen(false)
    setMainView('editor')
    setFocusMode((value) => !value)
  }, [setMainView])
  useEffect(() => {
    if (focusMode && !focusHintShown.current) {
      focusHintShown.current = true
      setFocusHint(true)
      const timer = window.setTimeout(() => setFocusHint(false), 2000)
      return () => { window.clearTimeout(timer); setFocusHint(false) }
    }
  }, [focusMode])

  useEffect(() => {
    if (mainView === 'home' || !activeNote) setFocusMode(false)
  }, [mainView, activeNote?.id])

  useEffect(() => {
    const workspace = document.querySelector<HTMLElement>('.mv-workspace')
    if (!focusMode || !workspace) return
    let shown = false
    let rafId: number | null = null
    let lastClientY = 999
    let lastTarget: Element | null = null
    const update = (event: MouseEvent) => {
      lastClientY = event.clientY
      lastTarget = event.target as Element | null
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        const reveal =
          lastClientY < 56 ||
          Boolean(lastTarget?.closest('.mv-focus-strip, .mv-toolbar, .mv-format-bar'))
        if (shown !== reveal) {
          shown = reveal
          workspace.dataset.focusControls = String(reveal)
        }
      })
    }
    window.addEventListener('mousemove', update, { passive: true })
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      window.removeEventListener('mousemove', update)
      delete workspace.dataset.focusControls
    }
  }, [focusMode])

  // Stable refs prevent callbacks & IPC listeners from churning on every keystroke/note edit
  const activeNoteRef = useRef<Note | null>(activeNote)
  activeNoteRef.current = activeNote
  const notesRef = useRef(notes)
  notesRef.current = notes
  const foldersRef = useRef(folders)
  foldersRef.current = folders
  const sortByRef = useRef(sortBy)
  sortByRef.current = sortBy
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const platformRef = useRef(appConfig?.platform)
  platformRef.current = appConfig?.platform
  const isDarkRef = useRef(isDark)
  isDarkRef.current = isDark
  const syncStateRef = useRef(syncStatus.state)
  syncStateRef.current = syncStatus.state

  const autoSelectedVault = useRef<string | null>(null)
  const [startupHydratedVault, setStartupHydratedVault] = useState<string | null>(null)
  useEffect(() => {
    if (!vaultPath) {
      if (autoSelectedVault.current) {
        startupView.current = resolveInitialWorkspaceView('')
      }
      autoSelectedVault.current = null
      userNavigatedWorkspace.current = false
      setStartupHydratedVault(null)
      return
    }
    if (autoSelectedVault.current === vaultPath || notesLoading) return
    if (activeNote) {
      autoSelectedVault.current = vaultPath
      setRestoredTabVault(vaultPath)
      setStartupHydratedVault(vaultPath)
      return
    }
    if (selection.type !== 'tree') {
      setStartupHydratedVault(vaultPath)
      return
    }
    autoSelectedVault.current = vaultPath
    const pinned = getPref('pinnedTabs')
    const order = getPref('tabOrder')
    const restored = order.map((id) => notes.find((item) => item.id === id))
      .filter((note): note is NoteSummary => !!note && !note.isDeleted)
      .map((note) => ({ id: note.id, title: note.title, isLocked: note.isLocked }))
      .sort((a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)))
    setOpenTabs(restored)
    setRestoredTabVault(vaultPath)
    if (userNavigatedWorkspace.current) {
      setStartupHydratedVault(vaultPath)
      return
    }
    if (startupView.current === 'home' || !notes.length) {
      setMainView('home')
      setStartupHydratedVault(vaultPath)
      return
    }
    const last = getPref('recentNotes').find((id) => notes.some((note) => note.id === id))
    void selectNote(last ?? notes[0].id).finally(() => {
      setStartupHydratedVault(vaultPath)
    })
  }, [vaultPath, activeNote, selection.type, notes, notesLoading, selectNote, setMainView])

  useEffect(() => {
    if (!activeNote?.id || activeNote.isDeleted) {
      return
    }
    const currentId = activeNote.id
    let flushed = false
    const flush = () => {
      if (flushed) {
        return
      }
      flushed = true
      const recent = getPref('recentNotes').filter((id) => id !== currentId)
      setPref('recentNotes', [currentId, ...recent].slice(0, 8))
    }
    const timer = window.setTimeout(flush, 160)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('beforeunload', flush)
    }
  }, [activeNote?.id, activeNote?.isDeleted])

  // Global dragend/drop cleanup so the file-drop overlay can NEVER stay stuck on screen
  useEffect(() => {
    const clearDrag = () => {
      dragDepthRef.current = 0
      setGlobalDragOver(false)
    }
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('drop', clearDrag)
    return () => {
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('drop', clearDrag)
    }
  }, [])

  // Native macOS inactive window state (.window-inactive dims sidebar/list selection)
  useEffect(() => {
    const onBlur = () => document.documentElement.classList.add('window-inactive')
    const onFocus = () => document.documentElement.classList.remove('window-inactive')
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 859px)')
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setSidebarOpen(false)
        setHomeSidebarOpen(false)
      } else {
        setSidebarOpen(getPref('editorSidebarOpen') !== 'closed')
        setHomeSidebarOpen(getPref('homeSidebarOpen'))
      }
    }
    narrow.addEventListener('change', onChange)
    return () => narrow.removeEventListener('change', onChange)
  }, [])

  // Resizable note list divider (direct DOM CSS-var mutation during drag -> 0 React renders at 60Hz, single commit on mouseup)
  useEffect(() => {
    if (!draggingSidebar) return
    let rafId: number | null = null
    const compact = window.innerWidth < 1100
    const cssVar = compact ? '--mv-list-narrow-width' : '--mv-list-width'
    const setWidth = compact ? setSidebarNarrowWidth : setSidebarWidth
    const shellEl = document.querySelector<HTMLElement>('.mv-note-list-shell')
    const railEdge = document.querySelector('.mv-nav-rail')?.getBoundingClientRect().right ?? 0
    let pendingWidth = sidebarWidthsRef.current[compact ? 'narrow' : 'wide']
    const onMove = (e: MouseEvent) => {
      const maxW = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(window.innerWidth - railEdge - 480)))
      pendingWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxW, Math.round(e.clientX - railEdge)))
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null
          shellEl?.style.setProperty(cssVar, `${pendingWidth}px`)
        })
      }
    }
    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      setWidth(pendingWidth)
      localStorage.setItem(compact ? 'mv:noteListNarrowW' : 'mv:noteListW', String(pendingWidth))
      setDraggingSidebar(false)
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mouseup', onUp)
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [draggingSidebar])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => setIsDark(usesDarkPalette(appConfig?.theme ?? 'system', mq.matches))
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [appConfig?.theme])

  useEffect(() => {
    let live = true
    void window.api.getAppConfig().then(
      (config) => {
        if (!live) return
        initializePageGuideAutoStart(config)
        setAppConfig(config)
      },
      (error: unknown) => { if (live) setConfigError(new Error(`工作区加载失败：${String(error)}`)) }
    )
    return () => { live = false }
  }, [])

  const getCurrentTargetFolderId = useCallback(
    () => resolveTargetFolderId(selectionRef.current, activeNoteRef.current),
    []
  )

  const isDescendantFolder = useCallback((targetFolderId: string, deletedRootId: string): boolean => {
    let cur: string | null = targetFolderId
    const visited = new Set<string>()
    const list = foldersRef.current
    while (cur && !visited.has(cur)) {
      if (cur === deletedRootId) return true
      visited.add(cur)
      cur = list.find((f) => f.id === cur)?.parentId ?? null
    }
    return false
  }, [])

  const tryCreateAndOpen = useCallback(async (options: { title?: string; contentMd?: string; folderId?: string | null; tags?: string[]; message?: string; copyId?: string; wikiTitle?: string; inheritLocked?: boolean; noteKind?: 'standard' | 'secret' }) => {
    preloadEditor(viewModeRef.current === 'preview' ? 'edit' : viewModeRef.current)
    if (!(await flushPendingSave())) return false
    const current = selectionRef.current
    const folderId = options.folderId !== undefined ? options.folderId : getPref('newNoteLocation') === 'root' ? null : getCurrentTargetFolderId()
    let createdNote = false
    try {
      const wiki = options.wikiTitle ? await window.api.openOrCreateNoteByTitle(options.wikiTitle, folderId) : null
      if (wiki && !wiki.created) {
        setActiveNote(wiki.note)
        setMainView('editor')
        if (wiki.targetHeading) {
          setPendingHeadingJump({
            noteId: wiki.note.id,
            heading: wiki.targetHeading,
            seq: Date.now()
          })
        }
        return true
      }
      const created = wiki?.note ?? (options.copyId
        ? await window.api.duplicateNote(options.copyId)
        : await window.api.createNote({
            folderId,
            title: options.title?.trim() || (options.noteKind === 'secret' ? '新建密码文档' : '无标题笔记'),
            contentMd: options.contentMd ?? '',
            noteKind: options.noteKind
          }))
      createdNote = true
      const tagNames = new Set(options.tags ?? [])
      if (current.type === 'tag') {
        const tag = (await window.api.listTags()).find((item) => item.id === current.tagId)
        if (tag) tagNames.add(tag.name)
      }
      for (const name of tagNames) {
        try { await window.api.createAndAttachTag(created.id, name) }
        catch (error) { toast({ kind: 'warning', message: `笔记已创建，添加标签失败：${String(error)}` }) }
      }
      let finalNote = tagNames.size ? await window.api.getNote(created.id) : created
      if (options.inheritLocked) {
        try {
          const lockedRes = await window.api.setNoteLocked(created.id, true)
          finalNote = lockedRes.note
        } catch {
          // If no vault lock password is set, keep created note without crashing
        }
      }
      if (current.type === 'trash' || current.type === 'conflicts') setSelection({ type: 'tree' })
      if (viewModeRef.current === 'preview') setViewMode('edit')
      setActiveNote(finalNote ?? created)
      setAiHubOpen(false)
      setMainView('editor')
      setTitleFocusTrigger((value) => value + 1)
      await refreshVaultLists()
      const location = created.folderId
      const hidden = current.type === 'favorites' || (current.type === 'folder' && current.folderId !== location)
      if (options.message || hidden) toast({ kind: 'success', message: options.message ?? `已创建「${created.title}」`, action: { label: '在目录中查看', onClick: () => { handleSelectNav({ type: 'tree' }); setLocateNoteRequest({ noteId: created.id, seq: Date.now() }) } } })
    } catch (error) {
      if (createdNote) toast({ kind: 'warning', message: `笔记已创建，加载失败：${String(error)}` })
      else toast({ kind: 'error', message: `新建笔记失败：${String(error)}，请重试` })
    }
    return createdNote
  }, [flushPendingSave, getCurrentTargetFolderId, setSelection, setViewMode, setActiveNote, setMainView, refreshVaultLists, handleSelectNav, toast])
  const createAndOpen = useCallback(async (options: Parameters<typeof tryCreateAndOpen>[0]) => {
    await tryCreateAndOpen(options)
  }, [tryCreateAndOpen])
  const handleCreateNote = useCallback(
    (folderId?: string | null) =>
      createAndOpen({
        folderId: typeof folderId === 'string' || folderId === null ? folderId : undefined
      }),
    [createAndOpen]
  )
  const handleCreateSecretNote = useCallback(
    (folderId?: string | null) =>
      createAndOpen({
        folderId: typeof folderId === 'string' || folderId === null ? folderId : undefined,
        title: '新建密码文档',
        noteKind: 'secret',
        message: '已创建专用密码文档，不会被 AI 识别'
      }),
    [createAndOpen]
  )
  const handleCreateNoteWithTitle = useCallback((title: string) => createAndOpen({ title }), [createAndOpen])
  const handleCreateFromTemplate = useCallback((tpl: NoteTemplate) => createAndOpen({ title: tpl.defaultTitle, contentMd: tpl.contentMd, tags: tpl.tags, message: `已从「${tpl.name}」创建笔记` }), [createAndOpen])

  const handleInsertTemplateToCurrent = useCallback(
    async (tpl: NoteTemplate) => {
      commitFocusedNodeViewDraft()
      const curr = activeNoteRef.current
      if (!curr || curr.isDeleted) return
      if (curr.isLocked && (curr.lockedContentRedacted || !lockStatusRef.current.sessionUnlocked)) {
        toast({ kind: 'info', message: '请先解锁当前笔记' })
        return
      }
      if (curr.noteKind === 'secret') {
        toast({ kind: 'info', message: '当前为专用密码文档，请直接在条目卡片中编辑' })
        return
      }
      const sep = curr.contentMd.trim().length > 0 ? '\n\n' : ''
      handleChangeContent(`${curr.contentMd.trimEnd()}${sep}${tpl.contentMd.trim()}\n`, curr.id)
      for (const tagName of tpl.tags) {
        try {
          await window.api.createAndAttachTag(curr.id, tagName)
        } catch {
          // ignore
        }
      }
      await refreshVaultLists()
      toast({ kind: 'success', message: `已将模板「${tpl.name}」追加到当前笔记末尾` })
    },
    [handleChangeContent, refreshVaultLists, toast]
  )

  const handleCreateNoteFromAi = useCallback(
    (title: string, contentMd: string) =>
      tryCreateAndOpen({
        title: title.trim() || '整理笔记',
        contentMd,
        inheritLocked: Boolean(activeNoteRef.current?.isLocked),
        message: activeNoteRef.current?.isLocked ? '已另存为受保护新笔记' : '已另存为新笔记'
      }),
    [tryCreateAndOpen]
  )

  const [pluginAiHandoff, setPluginAiHandoff] = useState<PluginToAiHandoffPayload | null>(null)
  const handleClearPluginAiHandoff = useCallback(() => {
    setPluginAiHandoff(null)
  }, [])

  const [aiConfigured, setAiConfigured] = useState(false)
  const [externalAiPromptRequest, setExternalAiPromptRequest] = useState<{
    id: number
    prompt: string
    label?: string
    enableKb?: boolean
    imageDataUrl?: string
    capabilityId?: string
  } | null>(null)
  const externalAiSeqRef = useRef(0)
  const handleClearExternalAiPromptRequest = useCallback(() => {
    setExternalAiPromptRequest(null)
  }, [])

  useEffect(() => {
    const checkCfg = (cfg: { model?: string; hasApiKey?: boolean; provider?: string; baseUrl?: string; profiles?: Array<{ model?: string; hasApiKey?: boolean; provider?: string; baseUrl?: string }> } | null | undefined) => {
      if (!cfg) return false
      const list = cfg.profiles?.length ? cfg.profiles : [cfg]
      return list.some(
        (p) =>
          Boolean(p.model?.trim()) &&
          Boolean(
            p.hasApiKey ||
              p.provider === 'ollama' ||
              p.provider === 'custom' ||
              /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|10\.|192\.168\.)/i.test(p.baseUrl || '')
          )
      )
    }
    let alive = true
    void window.api?.getAiConfig?.().then((cfg) => {
      if (alive) setAiConfigured(checkCfg(cfg))
    }).catch(() => undefined)
    const unsub = window.api?.onAiConfigChanged?.((cfg) => {
      if (alive) setAiConfigured(checkCfg(cfg))
    })
    return () => {
      alive = false
      unsub?.()
    }
  }, [])

  const handleOpenAiPanel = useCallback(
    (conversationId?: string) => {
      if (typeof conversationId === 'string' && conversationId.trim()) {
        requestedAiConvSeqRef.current += 1
        setRequestedAiConversation({
          id: conversationId.trim(),
          seq: requestedAiConvSeqRef.current
        })
      }
      setPref('inspectorTab', 'ai')
      setPref('showInspector', true)
      setAiHubOpen(false)
      setMainView('editor')
    },
    [setMainView]
  )

  const handleOpenAiHub = useCallback(
    (tab: AiHubTab = 'overview') => {
      userNavigatedWorkspace.current = true
      cancelPendingSelect()
      commitFocusedNodeViewDraft()
      const commitOpen = () => {
        setFocusMode(false)
        setAiHubTab(tab)
        setAiHubTabSeq((s) => s + 1)
        setAiHubEverOpened(true)
        setAiHubOpen(true)
      }
      if (!hasPendingSave()) {
        commitOpen()
        return
      }
      void flushPendingSave().then((saved) => {
        if (!saved) return
        commitOpen()
      })
    },
    [cancelPendingSelect, flushPendingSave, hasPendingSave]
  )

  const handleOpenNoteWithAi = useCallback(
    (noteId: string, conversationId?: string) => {
      if (typeof conversationId === 'string' && conversationId.trim()) {
        requestedAiConvSeqRef.current += 1
        setRequestedAiConversation({
          id: conversationId.trim(),
          seq: requestedAiConvSeqRef.current
        })
      }
      void selectNote(noteId).then((ok) => {
        if (!ok) return
        setPref('inspectorTab', 'ai')
        setPref('showInspector', true)
        setAiHubOpen(false)
        setMainView('editor')
      })
    },
    [selectNote, setMainView]
  )

  const handleExportPluginFromHub = useCallback(
    async (pluginId: string) => {
      try {
        const res = await window.api.exportPluginDialog(pluginId)
        if (res?.filePath) {
          toast({ kind: 'success', message: `已导出插件包：${res.filePath}` })
        }
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : '导出插件失败' })
      }
    },
    [toast]
  )

  const handleDispatchExternalAi = useCallback(
    (payload: {
      prompt: string
      label?: string
      enableKb?: boolean
      imageDataUrl?: string
      capabilityId?: string
    }) => {
      externalAiSeqRef.current += 1
      setExternalAiPromptRequest({ id: externalAiSeqRef.current, ...payload })
      handleOpenAiPanel()
    },
    [handleOpenAiPanel]
  )

  const handleAiDailySummary = useCallback(
    async (kind: 'review' | 'weekly') => {
      try {
        if (kind === 'review') {
          const [daily, reminders] = await Promise.all([
            window.api.getDailySummary?.().catch(() => null),
            window.api.listReminders?.({ includeDone: true, limit: 40 }).catch(() => [])
          ])
          const todayStart = new Date()
          todayStart.setHours(0, 0, 0, 0)
          const doneToday = (reminders ?? []).filter(
            (r) => r.isDone && r.doneAt && r.doneAt >= todayStart.getTime()
          )
          const pending = (reminders ?? []).filter((r) => !r.isDone).slice(0, 12)
          const memos = (daily?.memos ?? []).map((m) => `- ${m.text}`).join('\n')
          const prompt = [
            '请基于今日日记、已完成待办与待办清单生成一份温柔清晰的「今日回顾」（包含今日亮点、未完待续与明日优先 `- [ ]` 建议）：',
            memos ? `\n### 今日闪念与日记\n${memos}` : '',
            doneToday.length ? `\n### 今日已完成 (${doneToday.length})\n${doneToday.map((r) => `- [x] ${r.title}`).join('\n')}` : '',
            pending.length ? `\n### 尚未完成 (${pending.length})\n${pending.map((r) => `- [ ] ${r.title}`).join('\n')}` : ''
          ].join('\n')
          handleDispatchExternalAi({
            prompt,
            label: '生成今日回顾',
            capabilityId: 'daily.review'
          })
          return
        }
        const recent = await window.api.listNotes?.({ sortBy: 'updated_at' }).catch(() => [])
        const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
        const weekNotes = (recent ?? [])
          .filter((n) => !n.isLocked && !n.isDeleted && n.updatedAt >= weekAgo)
          .slice(0, 10)
        const lines: string[] = []
        for (const summary of weekNotes) {
          const full = await window.api.getNote(summary.id).catch(() => null)
          if (full && !full.isLocked && full.contentMd.trim()) {
            lines.push(`#### 《${full.title || '无标题'}》\n${full.contentMd.slice(0, 800)}`)
          }
        }
        const prompt =
          lines.length > 0
            ? `请基于我近 7 天的笔记与日记，生成一篇结构化的工作周报（含「本周完成」「推进中」「下周计划 - [ ]」）：\n\n${lines.join('\n\n')}`
            : '请帮我起草一份本周复盘周报模板（含本周完成、推进中、下周计划）。'
        handleDispatchExternalAi({
          prompt,
          label: '生成七日周报',
          capabilityId: 'daily.weekly'
        })
      } catch {
        toast({ kind: 'error', message: '收集日记数据失败' })
      }
    },
    [handleDispatchExternalAi, toast]
  )

  const handleOpenAiHubOverview = useCallback(() => handleOpenAiHub('overview'), [handleOpenAiHub])

  useEffect(() => {
    const onVisionAsk = (ev: Event) => {
      const detail = (ev as CustomEvent<{ imageDataUrl: string; prompt: string; label?: string; capabilityId?: string }>).detail
      if (!detail?.imageDataUrl) return
      handleDispatchExternalAi({
        prompt: detail.prompt || '请解读这张图片的核心内容',
        label: detail.label || 'AI 识图',
        imageDataUrl: detail.imageDataUrl,
        capabilityId: detail.capabilityId || 'vision.describe'
      })
    }
    window.addEventListener('mv:ai-vision-ask', onVisionAsk)
    return () => window.removeEventListener('mv:ai-vision-ask', onVisionAsk)
  }, [handleDispatchExternalAi])

  useEffect(() => {
    if (!window.api?.onAiPluginHandoff) return
    return window.api.onAiPluginHandoff((payload) => {
      setPluginAiHandoff(payload)
      handleOpenAiPanel()
    })
  }, [handleOpenAiPanel])
  const handleToggleAiPanel = useCallback(() => {
    if (getPref('showInspector') && getPref('inspectorTab') === 'ai') setPref('showInspector', false)
    else handleOpenAiPanel()
  }, [handleOpenAiPanel])

  // Smart Mod+J: when editor is actively focused, pop the inline AI bar at cursor; otherwise toggle AI sidebar
  const handleToggleAiSmart = useCallback(() => {
    const activeEl = document.activeElement
    const editorFocused = Boolean(
      !homeActiveRef.current &&
        activeNoteRef.current &&
        !activeNoteRef.current.isDeleted &&
        activeEl instanceof HTMLElement &&
        activeEl.closest('.mv-editor-body, .ProseMirror, .cm-editor')
    )
    if (editorFocused && editorHandleRef.current?.openInlineAi()) {
      return
    }
    handleToggleAiPanel()
  }, [handleToggleAiPanel])

  const handleOpenAiSettings = useCallback(() => {
    openSettings('ai', false)
  }, [openSettings])
  const handleOpenNotificationSettings = useCallback(() => {
    openSettings('notifications', false)
  }, [openSettings])

  const handleImportResult = useCallback(
    async (res: ImportResult | null, targetFolderId?: string) => {
      if (!res || (res.importedNotes.length === 0 && res.importedFolders === 0)) return
      const nextNav = resolvePostImportNav(
        selectionRef.current,
        targetFolderId,
        res.importedNotes.length > 0
      )
      if (nextNav) {
        handleSelectNav(nextNav)
      } else if (targetFolderId && selectionRef.current.type === 'tree') {
        setFilterText('')
      }
      await refreshVaultLists()
      if (res.importedNotes.length > 0) {
        await selectNote(res.importedNotes[0].id)
      }
    },
    [handleSelectNav, refreshVaultLists, selectNote, setFilterText]
  )

  const handleImportAny = useCallback(async (targetFolderId?: string | null) => {
    try {
      const resolvedFolderId = targetFolderId !== undefined ? targetFolderId : getCurrentTargetFolderId()
      const res = await window.api.importAnyDialog(resolvedFolderId)
      await handleImportResult(res, targetFolderId ?? undefined)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportFolder = useCallback(async (targetFolderId?: string | null) => {
    try {
      const resolvedFolderId = targetFolderId !== undefined ? targetFolderId : getCurrentTargetFolderId()
      const res = await window.api.importMdFolderDialog(resolvedFolderId, false)
      await handleImportResult(res, targetFolderId ?? undefined)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleImportZipFolder = useCallback(async () => {
    try {
      const res = await window.api.importZipFolderDialog(getCurrentTargetFolderId(), false)
      await handleImportResult(res)
    } catch {
      // ImportProgressCard displays the error state from main process
    }
  }, [getCurrentTargetFolderId, handleImportResult])

  const handleSyncNow = useCallback(async () => {
    if (!(await flushPendingSave())) return
    try {
      const res = await window.api.syncNow()
      await refreshVaultLists()
      await refreshSyncStatus()
      if (!res.ok) toast({ kind: 'error', message: res.message })
      else if (res.status === 'conflict_copies') toast({ kind: 'info', message: `有 ${res.mergeReport?.conflictCopiesCreated ?? 1} 篇笔记存在冲突`, action: { label: '查看', onClick: () => handleSelectNav({ type: 'conflicts' }) } })
      else toast({ kind: 'success', message: res.status === 'noop' ? '已是最新' : res.message })
      return { ok: res.ok, message: res.status === 'noop' ? '已是最新' : res.message }
    } catch (error) {
      const message = `同步失败：${String(error)}，请重试`
      toast({ kind: 'error', message })
      return { ok: false, message }
    }
  }, [flushPendingSave, refreshVaultLists, refreshSyncStatus, toast, handleSelectNav])

  const showUndo = useCallback((label: string, operation: () => Promise<void>) => {
    const entry = undoStack.current.push({ label, undo: operation, expiresAt: Date.now() + 120_000 })
    toast({ kind: 'info', message: label, durationMs: 5000, action: { label: '撤销', onClick: () => void undoStack.current.undo(entry).catch((error) => toast({ kind: 'error', message: `撤销失败：${String(error)}，请重试` })) } })
  }, [toast])
  const captureWorkspace = () => ({ tabs: openTabsRef.current.slice(), pinned: getPref('pinnedTabs'), history: { stack: navHistoryRef.current.stack.slice(), index: navHistoryRef.current.index }, activeId: activeNoteRef.current?.id, selection: selectionRef.current })
  const visibleOrder = () => Array.from(document.querySelectorAll<HTMLElement>('.mv-library-list [data-note-id]')).map((row) => row.dataset.noteId!).filter(Boolean)
  const removeFromWorkspace = async (removed: Set<string>, order: string[]) => {
    for (const id of removed) discardPendingForNote(id)
    if (referenceNoteIdRef.current && removed.has(referenceNoteIdRef.current)) {
      setReferenceNoteId(null)
    }
    setOpenTabs((tabs) => tabs.filter((tab) => !removed.has(tab.id)))
    setPref('recentNotes', getPref('recentNotes').filter((id) => !removed.has(id)))
    setPinnedTabs((ids) => ids.filter((id) => !removed.has(id)))
    setNavHistory((prev) => { const stack = prev.stack.filter((id) => !removed.has(id)); return { stack, index: Math.min(prev.index, stack.length - 1) } })
    const current = activeNoteRef.current?.id
    const wasCurrentRemoved = Boolean(current && removed.has(current))
    const next = wasCurrentRemoved && current ? neighborAfterDelete(order, current, removed) : null
    if (wasCurrentRemoved && !next) {
      setActiveNote(null)
    }
    await refreshVaultLists()
    if (wasCurrentRemoved && next && (!activeNoteRef.current || activeNoteRef.current.id === current)) {
      const loaded = await window.api.getNote(next)
      if (!activeNoteRef.current || activeNoteRef.current.id === current) {
        setActiveNote(loaded)
      }
    }
    document.querySelector<HTMLElement>('.mv-library-list')?.focus({ preventScroll: true })
  }
  const restoreWorkspace = async (snapshot: ReturnType<typeof captureWorkspace>) => {
    if (!(await flushPendingSave())) return
    setOpenTabs((current) => [...snapshot.tabs, ...current.filter((tab) => !snapshot.tabs.some((prior) => prior.id === tab.id))])
    setPinnedTabs(snapshot.pinned)
    setNavHistory(snapshot.history)
    setSelection(snapshot.selection)
    if (snapshot.activeId) {
      const restored = await window.api.getNote(snapshot.activeId)
      if (restored && !restored.isDeleted) { navigatingHistoryRef.current = true; setActiveNote(restored) }
    }
    await refreshVaultLists()
    document.querySelector<HTMLElement>('.mv-library-list')?.focus({ preventScroll: true })
  }

  const handleDeleteNoteWithUndo = useCallback(async (noteId: string) => {
    if (!(await flushPendingSave())) return
    const snapshot = captureWorkspace()
    const order = visibleOrder()
    try {
      if (!await window.api.deleteNote(noteId)) return
      await removeFromWorkspace(new Set([noteId]), order)
      showUndo('已移到废纸篓', async () => {
        if (!await window.api.restoreNote(noteId)) throw new Error('笔记已无法恢复')
        await restoreWorkspace(snapshot)
      })
    } catch (error) { toast({ kind: 'error', message: `删除笔记失败：${String(error)}，请重试` }) }
  }, [flushPendingSave, refreshVaultLists, setActiveNote, showUndo, toast])

  const runExportNote = useCallback(
    async (
      format: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv',
      extraOptions?: { password?: string; passwordHint?: string }
    ): Promise<boolean> => {
      const curr = activeNoteRef.current
      if (!curr) {
        toast({ kind: 'error', message: '请先选择一篇笔记' })
        return false
      }
      if (!(await flushPendingSave())) return false
      try {
        const latest = activeNoteRef.current ?? curr
        let mermaidImages: Record<string, string> | undefined
        if (
          (format === 'md' || format === 'md_zip' || format === 'docx' || format === 'html' || format === 'encrypted_html' || format === 'pdf') &&
          /\bmermaid\b/i.test(latest.contentMd)
        ) {
          const { renderNoteMermaidImagesToPngMap } = await import('./utils/mermaidExport')
          const rendered = await renderNoteMermaidImagesToPngMap(latest.contentMd, { scale: 2 })
          if (Object.keys(rendered).length > 0) {
            mermaidImages = rendered
          }
        }
        const callOptions =
          mermaidImages || extraOptions
            ? { ...(mermaidImages ? { mermaidImages } : {}), ...(extraOptions ?? {}) }
            : undefined
        const res = await window.api.exportNote(latest.id, format, callOptions)
        if (res) {
          const assetCount = res.assetCount ?? 0
          const message =
            format === 'encrypted_html'
              ? assetCount > 0
                ? `加密 HTML 导出完成（含 ${assetCount} 张内嵌图片，已口令保护）`
                : '加密 HTML 导出完成（已口令保护）'
              : assetCount > 0
                ? format === 'md'
                  ? `导出完成（已附带 ${assetCount} 张图片至同目录 assets/）`
                  : `导出完成（含 ${assetCount} 张图片）`
                : '导出完成'
          toast({
            kind: 'success',
            message,
            action: {
              label: platformRef.current === 'darwin' ? '在访达中显示' : '打开所在文件夹',
              onClick: () => void window.api.showItemInFolder(res.filePath)
            },
            durationMs: 5000
          })
          return true
        }
        return false
      } catch (err) {
        toast({
          kind: 'error',
          message: `导出失败：${err instanceof Error ? err.message : String(err)}`
        })
        return false
      }
    },
    [flushPendingSave, toast]
  )

  const handleExportNote = useCallback(
    async (format: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv') => {
      if (format === 'encrypted_html') {
        if (!activeNoteRef.current) {
          toast({ kind: 'error', message: '请先选择一篇笔记' })
          return
        }
        setEncryptedExportOpen(true)
        return
      }
      await runExportNote(format)
    },
    [runExportNote, toast]
  )

  const handleConfirmEncryptedExport = useCallback(
    async (params: { password: string; hint?: string }): Promise<boolean> => {
      setEncryptedExportBusy(true)
      try {
        return await runExportNote('encrypted_html', {
          password: params.password,
          passwordHint: params.hint
        })
      } finally {
        setEncryptedExportBusy(false)
      }
    },
    [runExportNote]
  )

  const handleExportVaultZip = useCallback(async (explicitFolderId?: string | null) => {
    if (!(await flushPendingSave())) return
    try {
      const folderId =
        explicitFolderId !== undefined
          ? explicitFolderId
          : selectionRef.current.type === 'folder'
            ? selectionRef.current.folderId
            : null
      const res = await window.api.exportVaultZip(folderId)
      if (res) {
        toast({
          kind: 'success',
          message:
            res.assetCount > 0
              ? `已导出 ${res.noteCount} 篇笔记（含 ${res.assetCount} 张图片）`
              : `已导出 ${res.noteCount} 篇笔记`,
          action: {
            label: platformRef.current === 'darwin' ? '在访达中显示' : '打开所在文件夹',
            onClick: () => void window.api.showItemInFolder(res.filePath)
          },
          durationMs: 5000
        })
      }
    } catch (err) {
      toast({
        kind: 'error',
        message: `导出失败：${err instanceof Error ? err.message : String(err)}`
      })
    }
  }, [flushPendingSave, toast])

  // Stable sidebar callbacks so React.memo(UnifiedSidebar) never re-renders while typing!
  const handleOpenGlobalSearch = useCallback(() => setSearchOpen(true), [])
  const handleSelectNoteCb = useCallback((id: string, headingPath?: string) => {
    void selectNote(id).then((selected) => {
      if (!selected || !headingPath) return
      setPendingHeadingJump({ noteId: id, heading: headingPath, citation: true, seq: Date.now() })
    })
  }, [selectNote])
  const handleSelectListNote = useCallback((id: string, reuseTab = false) => {
    void (reuseTab ? selectNoteInCurrentTab(id) : selectNote(id)).then((selected) => {
      if (selected && window.innerWidth < 860) setSidebarOpen(false)
    })
  }, [selectNote, selectNoteInCurrentTab])
  const handleFocusEditor = useCallback(() => setEditorFocusTrigger((c) => c + 1), [])
  const handleCreateNoteCb = useCallback(
    (folderId?: string | null) => void handleCreateNote(folderId),
    [handleCreateNote]
  )
  const handleCreateSecretNoteCb = useCallback(
    (folderId?: string | null) => void handleCreateSecretNote(folderId),
    [handleCreateSecretNote]
  )
  const handleOpenTemplates = useCallback(() => setTemplatesOpen(true), [])
  const handleImportAnyCb = useCallback((folderId?: string | null) => void handleImportAny(folderId), [handleImportAny])
  const handleImportFolderCb = useCallback((folderId?: string | null) => void handleImportFolder(folderId), [handleImportFolder])
  const handleImportZipFolderCb = useCallback(() => void handleImportZipFolder(), [handleImportZipFolder])
  const handleCreateFolder = useCallback(
    async (name: string, parentId: string | null) => {
      await window.api.createFolder(name, parentId)
      await refreshMetadata()
    },
    [refreshMetadata]
  )
  const handleRenameFolder = useCallback(
    async (id: string, name: string) => {
      await window.api.renameFolder(id, name)
      await refreshMetadata()
    },
    [refreshMetadata]
  )
  const handleMoveFolder = useCallback(
    async (id: string, parentId: string | null) => {
      const current = foldersRef.current.find((f) => f.id === id)
      if (!current || current.parentId === parentId) return
      if (parentId !== null && (parentId === id || isDescendantFolder(parentId, id))) {
        toast({ kind: 'warning', message: '不能将文件夹移动到自身或其子文件夹下' })
        return
      }
      const prevParentId = current.parentId
      const targetName = parentId ? foldersRef.current.find((f) => f.id === parentId)?.name || '目标文件夹' : '根目录'
      try {
        await window.api.moveFolder(id, parentId)
        await refreshMetadata()
        showUndo(`已移动文件夹「${current.name}」到「${targetName}」`, async () => {
          await window.api.moveFolder(id, prevParentId)
          await refreshMetadata()
        })
      } catch (error) {
        toast({ kind: 'error', message: `移动文件夹失败：${error instanceof Error ? error.message : String(error)}` })
      }
    },
    [isDescendantFolder, refreshMetadata, showUndo, toast]
  )
  const handleReorderFolders = useCallback(
    async (orderedIds: string[]) => {
      if (orderedIds.length < 2) return
      try {
        await window.api.reorderFolders(orderedIds)
        await refreshMetadata()
      } catch (error) {
        toast({ kind: 'error', message: `调整文件夹顺序失败：${error instanceof Error ? error.message : String(error)}` })
      }
    },
    [refreshMetadata, toast]
  )
  const handleSortFoldersByName = useCallback(async () => {
    const groups = buildSortedFolderOrderGroups(foldersRef.current)
    if (groups.length === 0) return
    try {
      for (const group of groups) {
        await window.api.reorderFolders(group.nextIds)
      }
      await refreshMetadata()
      showUndo('文件夹已按名称排序', async () => {
        for (const group of groups) {
          await window.api.reorderFolders(group.prevIds)
        }
        await refreshMetadata()
      })
    } catch (error) {
      toast({ kind: 'error', message: `文件夹排序失败：${error instanceof Error ? error.message : String(error)}` })
    }
  }, [refreshMetadata, showUndo, toast])
  const handleReorderNotes = useCallback(
    async (orderedIds: string[]) => {
      if (orderedIds.length < 2) return
      try {
        await window.api.reorderNotes(orderedIds)
        if (sortByRef.current !== 'manual') {
          setSortBy('manual', 'asc')
          toast({ kind: 'info', message: '已切换为手动排序（可在排序菜单切回）' })
        } else {
          await refreshNotesList()
        }
      } catch (error) {
        toast({ kind: 'error', message: `调整笔记顺序失败：${error instanceof Error ? error.message : String(error)}` })
      }
    },
    [refreshNotesList, setSortBy, toast]
  )
  const handleRenameNoteFromSidebar = useCallback(
    async (noteId: string, newTitle: string) => {
      const trimmed = newTitle.trim()
      if (!trimmed) return
      if (activeNoteRef.current?.id === noteId) {
        if (!(await flushPendingSave())) return
      }
      try {
        const updated = await window.api.updateNote(noteId, { title: trimmed })
        patchNoteTitle(updated)
        setActiveNote((curr) =>
          curr?.id === noteId
            ? {
                ...curr,
                title: updated.title,
                revision: updated.revision,
                contentHash: updated.contentHash,
                updatedAt: updated.updatedAt
              }
            : curr
        )
        setOpenTabs((prev) => prev.map((tab) => (tab.id === noteId ? { ...tab, title: updated.title } : tab)))
        await refreshVaultLists()
      } catch (error) {
        const detail = (error instanceof Error ? error.message : String(error)).replace(
          /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
          ''
        )
        toast({ kind: 'error', message: `重命名笔记失败：${detail}` })
      }
    },
    [flushPendingSave, patchNoteTitle, refreshVaultLists, setActiveNote, toast]
  )
  const handleLocateNoteInTree = useCallback(
    (noteId: string) => {
      handleSelectNav({ type: 'tree' })
      if (activeNoteRef.current?.id !== noteId) {
        void selectNote(noteId)
      }
      setLocateNoteRequest({ noteId, seq: Date.now() })
    },
    [handleSelectNav, selectNote]
  )
  const handleExportFolderZip = useCallback(
    (folderId: string) => {
      void handleExportVaultZip(folderId)
    },
    [handleExportVaultZip]
  )
  const handleDeleteFolder = useCallback(
    async (id: string) => {
      if (!(await flushPendingSave())) return
      const snapshot = captureWorkspace()
      const deletedFolders = buildFolderHierarchy(foldersRef.current).map(({ folder }) => folder).filter((folder) => isDescendantFolder(folder.id, id))
      const folderIds = new Set(deletedFolders.map((folder) => folder.id))
      const deletedNotes = (await window.api.listNotes({})).filter((note) => note.folderId && folderIds.has(note.folderId))
      const order = visibleOrder()
      await window.api.deleteFolder(id)
      const curSel = selectionRef.current
      if (curSel.type === 'folder' && isDescendantFolder(curSel.folderId, id)) {
        setSelection({ type: 'tree' })
      }
      await removeFromWorkspace(new Set(deletedNotes.map((note) => note.id)), order)
      const restoredFolders = new Map<string, string>()
      showUndo('已删除文件夹及其中笔记', async () => {
        for (const folder of deletedFolders) {
          if (restoredFolders.has(folder.id)) continue
          const parentId = folder.parentId ? (restoredFolders.get(folder.parentId) ?? folder.parentId) : null
          const restored = await window.api.createFolder(folder.name, parentId)
          restoredFolders.set(folder.id, restored.id)
        }
        for (const note of deletedNotes) {
          const restored = await window.api.restoreNote(note.id)
          if (!restored) throw new Error(`笔记「${note.title}」无法恢复`)
          await window.api.updateNote(note.id, { folderId: note.folderId ? restoredFolders.get(note.folderId) ?? null : null })
        }
        if (snapshot.selection.type === 'folder' && restoredFolders.has(snapshot.selection.folderId)) snapshot.selection = { type: 'folder', folderId: restoredFolders.get(snapshot.selection.folderId)! }
        await restoreWorkspace(snapshot)
      })
    },
    [flushPendingSave, isDescendantFolder, setSelection, refreshVaultLists, setActiveNote, showUndo]
  )
  const handleRenameTag = useCallback(
    async (tagId: string, newName: string, color?: string) => {
      const trimmed = newName.trim()
      if (!trimmed) return
      if (!(await flushPendingSave())) throw new Error('请先保存当前笔记')
      await window.api.renameTag(tagId, trimmed, color)
      await refreshVaultLists()
      const curNote = activeNoteRef.current
      if (curNote) {
        const fresh = await window.api.getNote(curNote.id)
        if (activeNoteRef.current?.id === curNote.id) setActiveNote(fresh)
      }
      if (!color) toast({ kind: 'success', message: `标签已重命名为 #${trimmed}` })
    },
    [flushPendingSave, refreshVaultLists, setActiveNote, toast]
  )
  const handleDeleteTags = useCallback(async (ids: string[]) => {
    if (!(await flushPendingSave())) throw new Error('请先保存当前笔记')
    const [currentTags, notes] = await Promise.all([window.api.listTags(), window.api.listNotes({})])
    const deleted = currentTags.filter((tag) => ids.includes(tag.id) && (ids.length === 1 || !tag.noteCount))
    const removed = [] as typeof deleted
    for (const tag of deleted) if (await window.api.deleteTag(tag.id)) removed.push(tag)
    const selected = selectionRef.current
    if (selected.type === 'tag' && removed.some((tag) => tag.id === selected.tagId)) setSelection({ type: 'tree' })
    await refreshListsRef.current()
    await handleVaultReloaded()
    if (removed.length) showUndo(removed.length === 1 ? '已删除标签' : `已删除 ${removed.length} 个标签`, async () => {
      for (const tag of removed) {
        const associated = notes.filter((note) => note.tags.some((item) => item.id === tag.id))
        if (associated.length) {
          for (const note of associated) await window.api.createAndAttachTag(note.id, tag.name, tag.color)
        } else {
          const available = (await window.api.listNotes({}))[0]
          if (!available) throw new Error('当前仓库没有可用于恢复标签的笔记')
          const created = await window.api.createAndAttachTag(available.id, tag.name, tag.color)
          await window.api.detachTag(available.id, created.id)
        }
      }
      await refreshListsRef.current(); await handleVaultReloaded()
    })
    if (removed.length < ids.length) throw new Error(`已删除 ${removed.length} 个标签，部分标签的状态已改变`)
  }, [flushPendingSave, handleVaultReloaded, setSelection, showUndo])
  const handleDeleteTag = useCallback(async (tagId: string) => {
    try {
      await handleDeleteTags([tagId])
    } catch (error) {
      toast({ kind: 'error', message: `删除标签失败：${error instanceof Error ? error.message : String(error)}，请重试` })
    }
  }, [handleDeleteTags, toast])
  const handleCopyWikiLink = useCallback(
    async (title: string) => {
      const link = `[[${title.trim() || '无标题笔记'}]]`
      try {
        const ok = await copyTextToClipboard(link)
        toast(ok ? { kind: 'success', message: `已复制双链 ${link}` } : { kind: 'error', message: '复制双链失败' })
      } catch {
        toast({ kind: 'error', message: '复制双链失败' })
      }
    },
    [toast]
  )
  const handleCopyWikiLinkFromSidebar = useCallback(
    (note: NoteSummary) => void handleCopyWikiLink(note.title),
    [handleCopyWikiLink]
  )
  const formatCopyFileError = (error: unknown) =>
    (error instanceof Error ? error.message : String(error)).replace(
      /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
      ''
    )
  const formatCopyFilesToast = (
    res?: { count: number; assetCount?: number; missingAssets?: number }
  ): { kind: 'success' | 'warning'; message: string } => {
    const count = res?.count ?? 1
    const assetCount = res?.assetCount ?? 0
    const missingAssets = res?.missingAssets ?? 0
    const prefix =
      count === 1 ? 'MD 文件已复制到剪贴板' : `已复制 ${count} 个 MD 文件`
    if (missingAssets > 0) {
      return {
        kind: 'warning',
        message:
          assetCount > 0
            ? `${prefix}（已内嵌 ${assetCount} 张图片，${missingAssets} 张缺失）`
            : `${prefix}（${missingAssets} 张图片缺失）`
      }
    }
    if (assetCount > 0) {
      return {
        kind: 'success',
        message: `${prefix}（已内嵌 ${assetCount} 张图片），可直接粘贴发送`
      }
    }
    return { kind: 'success', message: `${prefix}，可直接粘贴发送` }
  }
  const handleCopyNoteFile = useCallback(async (id: string) => {
    if (!(await flushPendingSave())) return
    try {
      const res = await window.api.copyNoteFile(id)
      toast(formatCopyFilesToast(res))
    } catch (error) {
      toast({ kind: 'error', message: `复制文件失败：${formatCopyFileError(error)}` })
    }
  }, [flushPendingSave, toast])
  const handleCopyNoteFiles = useCallback(async (ids: string[]) => {
    if (!ids.length) return
    if (!(await flushPendingSave())) return
    try {
      const res = await window.api.copyNoteFiles(ids)
      toast(formatCopyFilesToast(res))
    } catch (error) {
      toast({ kind: 'error', message: `复制文件失败：${formatCopyFileError(error)}` })
    }
  }, [flushPendingSave, toast])
  const handleCopyFolderFiles = useCallback(async (folderId: string) => {
    if (!(await flushPendingSave())) return
    try {
      const res = await window.api.copyFolderFiles(folderId)
      toast(formatCopyFilesToast(res))
    } catch (error) {
      toast({ kind: 'error', message: `复制文件失败：${formatCopyFileError(error)}` })
    }
  }, [flushPendingSave, toast])
  const handleSelectTagFromEditor = useCallback(
    (tagId: string) => handleSelectNav({ type: 'tag', tagId }),
    [handleSelectNav]
  )
  const flagWrites = useRef(new Set<string>())
  const toggleNoteFlag = useCallback(async (note: NoteSummary, field: 'isPinned' | 'isFavorite') => {
    if (flagWrites.current.has(note.id)) return
    flagWrites.current.add(note.id)
    try {
      if (!(await flushPendingSave())) return
      const change = { [field]: !note[field] }
      patchNoteFlags(note.id, change)
      setActiveNote((active) => active?.id === note.id ? { ...active, ...change } : active)
      await window.api.updateNote(note.id, change)
      await refreshListsRef.current()
      await handleVaultReloaded({ changedNoteIds: [note.id] })
    } catch (error) {
      patchNoteFlags(note.id, { [field]: note[field] })
      setActiveNote((active) => active?.id === note.id ? { ...active, [field]: note[field] } : active)
      toast({ kind: 'error', message: `更新笔记失败：${error instanceof Error ? error.message : String(error)}，请重试` })
    } finally {
      flagWrites.current.delete(note.id)
    }
  }, [flushPendingSave, handleVaultReloaded, patchNoteFlags, setActiveNote, toast])
  const handleTogglePin = useCallback((note: NoteSummary) => void toggleNoteFlag(note, 'isPinned'), [toggleNoteFlag])
  const handleToggleFavorite = useCallback((note: NoteSummary) => void toggleNoteFlag(note, 'isFavorite'), [toggleNoteFlag])

  useEffect(() => {
    if (!vaultPath) {
      setLockStatus({ hasPassword: false, hint: '', sessionUnlocked: false, lockedNoteCount: 0 })
      return
    }
    let alive = true
    void window.api
      .getLockStatus()
      .then((status) => {
        if (alive) setLockStatus(status)
      })
      .catch(() => undefined)
    const off = window.api.onLockStateChanged((status) => {
      setLockStatus(status)
      if (status.hasPassword && !status.sessionUnlocked && activeNoteRef.current?.isLocked) {
        const lockedId = activeNoteRef.current.id
        discardPendingForNote(lockedId)
        setActiveNote((curr) =>
          curr && curr.isLocked
            ? { ...curr, contentMd: '', summary: '', lockedContentRedacted: true }
            : curr
        )
        setHistoryOpen(false)
        setConflictCopyId(null)
      }
    })
    return () => {
      alive = false
      off()
    }
  }, [vaultPath, setActiveNote, discardPendingForNote])

  const handleUnlockNotes = useCallback(
    async (password: string): Promise<boolean> => {
      const res = await window.api.unlockNoteSession(password)
      setLockStatus(res.status)
      if (!res.ok) return false
      const curr = activeNoteRef.current
      if (curr?.isLocked) {
        const fresh = await window.api.getNote(curr.id)
        if (fresh && activeNoteRef.current?.id === curr.id) {
          setActiveNote(fresh)
        }
      }
      toast({ kind: 'success', message: '已解锁笔记' })
      return true
    },
    [setActiveNote, toast]
  )

  const handleRelockSession = useCallback(async () => {
    if (!(await flushPendingSave())) return
    const status = await window.api.relockNoteSession()
    setLockStatus(status)
    setActiveNote((curr) =>
      curr && curr.isLocked
        ? { ...curr, contentMd: '', summary: '', lockedContentRedacted: true }
        : curr
    )
    setHistoryOpen(false)
    setConflictCopyId(null)
    toast({ kind: 'info', message: '已重新上锁' })
  }, [flushPendingSave, setActiveNote, toast])

  const applyNoteLock = useCallback(
    async (noteId: string, locked: boolean) => {
      if (!(await flushPendingSave())) return
      const { note: updated, status } = await window.api.setNoteLocked(noteId, locked)
      setLockStatus(status)
      patchNoteFlags(noteId, { isLocked: locked })
      setActiveNote((curr) => (curr?.id === noteId ? updated : curr))
      setOpenTabs((prev) =>
        prev.map((t) => (t.id === noteId ? { ...t, isLocked: locked } : t))
      )
      if (locked && activeNoteRef.current?.id === noteId) {
        setHistoryOpen(false)
        setConflictCopyId(null)
      }
      await refreshListsRef.current()
      toast({ kind: 'success', message: locked ? '笔记已加锁' : '已取消加锁' })
    },
    [flushPendingSave, patchNoteFlags, setActiveNote, toast]
  )

  const handleToggleLock = useCallback(
    async (note: NoteSummary) => {
      if (!note.isLocked) {
        if (!lockStatusRef.current.hasPassword) {
          if (!(await flushPendingSave())) return
          setLockModalState({ open: true, mode: 'setup', pendingNoteId: note.id })
          return
        }
        try {
          await applyNoteLock(note.id, true)
        } catch (err) {
          toast({
            kind: 'error',
            message: err instanceof Error ? err.message : '加锁失败'
          })
        }
        return
      }
      if (!lockStatusRef.current.sessionUnlocked) {
        await selectNote(note.id)
        toast({ kind: 'info', message: '请先输入密码解锁后再取消加锁' })
        return
      }
      try {
        await applyNoteLock(note.id, false)
      } catch (err) {
        toast({
          kind: 'error',
          message: err instanceof Error ? err.message : '取消加锁失败'
        })
      }
    },
    [applyNoteLock, flushPendingSave, selectNote, toast]
  )

  const handleToggleLockCb = useCallback(
    (note: NoteSummary) => void handleToggleLock(note),
    [handleToggleLock]
  )
  const handleToggleSecret = useCallback(
    async (note: NoteSummary) => {
      const nextKind = note.noteKind === 'secret' ? 'standard' : 'secret'
      if (!(await flushPendingSave())) return
      try {
        const updated = await window.api.updateNote(note.id, { noteKind: nextKind })
        if (activeNoteRef.current?.id === note.id) {
          setActiveNote(updated)
        }
        await refreshVaultLists()
        toast({
          kind: 'success',
          message:
            nextKind === 'secret'
              ? '已转为专用密码文档，不会被 AI 识别'
              : '已转为普通笔记'
        })
      } catch (err) {
        toast({
          kind: 'error',
          message: err instanceof Error ? err.message : '切换文档类型失败'
        })
      }
    },
    [flushPendingSave, refreshVaultLists, setActiveNote, toast]
  )
  const handleToggleSecretCb = useCallback(
    (note: NoteSummary) => void handleToggleSecret(note),
    [handleToggleSecret]
  )
  const handleRelockSessionCb = useCallback(() => void handleRelockSession(), [handleRelockSession])
  const handleOpenLockModalCb = useCallback((mode: NoteLockModalMode) => {
    setLockModalState({ open: true, mode, pendingNoteId: null })
  }, [])

  const handleBatchNotes = useCallback(async (ids: string[], action: NoteBatchAction) => {
    const uniqueIds = Array.from(new Set(ids))
    if (!uniqueIds.length) return
    if (!(await flushPendingSave())) throw new Error('请先保存当前笔记')
    const snapshot = captureWorkspace()
    const order = visibleOrder()
    const previousFolders = action.type === 'move' ? new Map((await Promise.all(uniqueIds.map((id) => window.api.getNote(id)))).filter((note): note is Note => !!note).map((note) => [note.id, note.folderId])) : new Map<string, string | null>()
    const completed: string[] = []
    let lockedFailures = 0
    for (const id of uniqueIds) {
      try {
        if (action.type === 'delete') {
          if (!await window.api.deleteNote(id)) continue
        } else if (action.type === 'tag') {
          await window.api.createAndAttachTag(id, action.name)
        } else {
          const patch = action.type === 'move' ? { folderId: action.folderId }
            : action.type === 'pin' ? { isPinned: action.value } : { isFavorite: action.value }
          await window.api.updateNote(id, patch)
        }
        completed.push(id)
      } catch (error) {
        if (error instanceof Error && error.message.includes('已加锁')) lockedFailures++
        console.warn('批量处理笔记失败', id, error)
      }
    }

    if (action.type === 'delete' && completed.length) {
      await removeFromWorkspace(new Set(completed), order)
      showUndo(`已将 ${completed.length} 篇笔记移到废纸篓`, async () => {
        for (const id of completed) if (!await window.api.restoreNote(id)) throw new Error('部分笔记无法恢复')
        await restoreWorkspace(snapshot)
      })
    } else {
      await refreshListsRef.current()
      if (completed.length) await handleVaultReloaded({ changedNoteIds: completed })
      if (action.type === 'move' && completed.length) showUndo(`已移动 ${completed.length} 篇笔记`, async () => {
        for (const id of completed) await window.api.updateNote(id, { folderId: previousFolders.get(id) ?? null })
        await refreshVaultLists(); await handleVaultReloaded({ changedNoteIds: completed })
      })
      else if (completed.length && action.type === 'tag') toast({ kind: 'success', message: `已更新 ${completed.length} 篇笔记` })
    }
    const failures = uniqueIds.length - completed.length
    if (failures) {
      const lockedHint = lockedFailures > 0 ? `（含 ${lockedFailures} 篇已加锁笔记，请先解锁）` : '。请刷新后重试'
      toast({ kind: 'warning', message: `成功 ${completed.length} 篇，失败 ${failures} 篇${lockedHint}` })
    }
  }, [discardPendingForNote, flushPendingSave, handleVaultReloaded, setActiveNote, toast, showUndo, refreshVaultLists])

  const handleDuplicateNote = useCallback((id: string) => createAndOpen({ copyId: id, message: '已创建副本' }), [createAndOpen])
  const handleMoveNoteToFolder = useCallback(async (noteId: string, folderId: string | null) => {
    if (!(await flushPendingSave())) return
    try {
      const previous = await window.api.getNote(noteId)
      if (!previous || previous.folderId === folderId) return
      // Extract only primitive folderId before capturing in undo closure so full Note.contentMd is GC'd immediately!
      const prevFolderId = previous.folderId
      const updated = await window.api.updateNote(noteId, { folderId })
      if (activeNoteRef.current?.id === noteId) setActiveNote(updated)
      await refreshVaultLists()
      const name = foldersRef.current.find((f) => f.id === folderId)?.name || '根目录'
      showUndo(`已移动到「${name}」`, async () => {
        const restored = await window.api.updateNote(noteId, { folderId: prevFolderId })
        if (activeNoteRef.current?.id === noteId) setActiveNote(restored)
        await refreshVaultLists()
      })
    } catch (error) { toast({ kind: 'error', message: `移动笔记失败：${String(error)}，请重试` }) }
  }, [flushPendingSave, setActiveNote, refreshVaultLists, showUndo, toast])
  const handleDropFilesToFolder = useCallback(
    async (paths: string[], folderId: string | null) => {
      dragDepthRef.current = 0
      setGlobalDragOver(false)
      try {
        const res = await window.api.importDroppedPaths(paths, folderId)
        await handleImportResult(res, folderId ?? undefined)
      } catch {
        // ImportProgressCard displays the error state from main process
      }
    },
    [handleImportResult]
  )
  const handlePasteFilesToFolder = useCallback(
    async (
      folderId: string | null,
      hintedPaths?: string[],
      options?: { explicit?: boolean }
    ): Promise<boolean> => {
      try {
        const res = await window.api.importClipboardFiles(folderId, hintedPaths, options?.explicit)
        if (res.status === 'no-files') {
          if (options?.explicit) {
            toast({ kind: 'info', message: '剪贴板中没有可导入的文件（请先复制 .md 等文件）' })
          }
          return false
        }
        if (res.status === 'unsupported') {
          toast({
            kind: 'info',
            message: '剪贴板中的文件格式暂不支持导入（支持 .md、.txt、.docx、.pdf、.html、.zip 或文件夹）'
          })
          return true
        }
        await handleImportResult(res.result, folderId ?? undefined)
        const folderName = folderId
          ? foldersRef.current.find((f) => f.id === folderId)?.name || '所选文件夹'
          : '根目录'
        const noteCount = res.result.importedNotes.length
        if (noteCount === 1) {
          toast({
            kind: 'success',
            message: `已粘贴导入「${res.result.importedNotes[0].title || '无标题笔记'}」到「${folderName}」`
          })
        } else if (noteCount > 1) {
          toast({
            kind: 'success',
            message: `已粘贴导入 ${noteCount} 篇笔记到「${folderName}」`
          })
        } else if (res.result.importedFolders > 0) {
          toast({
            kind: 'success',
            message: `已粘贴导入 ${res.result.importedFolders} 个文件夹到「${folderName}」`
          })
        } else if (res.result.skippedDuplicates > 0) {
          toast({ kind: 'info', message: `「${folderName}」内已存在相同文件，已跳过重复导入` })
        }
        return true
      } catch (err) {
        toast({
          kind: 'error',
          message: `粘贴导入失败：${err instanceof Error ? err.message : String(err)}`
        })
        return true
      }
    },
    [handleImportResult, toast]
  )
  const handleDeleteNoteFromSidebar = useCallback(
    (note: NoteSummary) => void handleDeleteNoteWithUndo(note.id),
    [handleDeleteNoteWithUndo]
  )
  const handleRestoreNote = useCallback(
    async (id: string) => {
      if (!(await flushPendingSave())) return
      const restored = await window.api.restoreNote(id)
      if (restored) setActiveNote(restored)
      await refreshVaultLists()
      if (restored) toast({ kind: 'success', message: '笔记已放回原处' })
      else toast({ kind: 'info', message: '这篇笔记已不存在' })
    },
    [flushPendingSave, setActiveNote, refreshVaultLists, toast]
  )
  const handleEmptyTrash = useCallback(async () => {
    if (emptyingTrashRef.current) return
    const ok = await confirm({
      title: '清空废纸篓？',
      message: '将永久删除废纸篓中的所有笔记，包括筛选后未显示的笔记。此操作不可撤销。',
      confirmText: '清空废纸篓',
      destructive: true
    })
    if (!ok) return
    emptyingTrashRef.current = true
    setEmptyingTrash(true)
    try {
      if (!(await flushPendingSave())) return
      const purged = await window.api.emptyTrash()
      const remainingTrash = await window.api.listNotes({ trashOnly: true }).catch(() => [])
      const skippedLocked = remainingTrash.filter((n) => n.isLocked).length
      if (selectionRef.current.type === 'trash') setFilterText('')
      await refreshVaultLists()
      if (activeNoteRef.current?.isDeleted && !remainingTrash.some((n) => n.id === activeNoteRef.current?.id)) {
        setActiveNote(null)
      }
      if (skippedLocked > 0) {
        toast({
          kind: 'info',
          message:
            purged > 0
              ? `已永久清空 ${purged} 篇，另有 ${skippedLocked} 篇已加锁笔记未清空（请先解锁）`
              : `废纸篓中有 ${skippedLocked} 篇已加锁笔记未清空，请先解锁`
        })
      } else {
        toast({
          kind: 'success',
          message: purged > 0 ? `已永久清空 ${purged} 篇废纸篓笔记` : '废纸篓已清空'
        })
      }
    } catch (err) {
      toast({
        kind: 'error',
        message: `清空废纸篓失败：${err instanceof Error ? err.message : String(err)}`
      })
    } finally {
      emptyingTrashRef.current = false
      setEmptyingTrash(false)
    }
  }, [confirm, flushPendingSave, refreshVaultLists, setActiveNote, setFilterText, toast])
  const handleSwitchVault = useCallback(async () => {
    cancelPendingSelect()
    if (!(await flushPendingSave())) return
    clearWikiPreviewCache()
    runMemoryTrimHandlers()
    undoStack.current.clear()
    await window.api.closeVault()
    const fresh = await window.api.getAppConfig()
    setAppConfig(fresh)
    setActiveNote(null)
    setReferenceNoteId(null)
    setFetchedReferenceNote(null)
    setRestoredTabVault(null)
    setOpenTabs([])
    setNavHistory({ stack: [], index: -1 })
  }, [cancelPendingSelect, flushPendingSave, setActiveNote])
  const handleOpenVaultInOs = useCallback(() => void window.api.openVaultInOs(), [])
  const handleSyncNowCb = handleSyncNow
  const handleResumeSync = useCallback(() => void window.api.resumeSync(), [])
  const handleOpenDailyHub = useCallback(() => {
    setDailyHubLinkCurrent(false)
    setDailyHubOpen(true)
  }, [])
  const handleSetNoteReminder = useCallback((id: string) => {
    void selectNote(id).then((selected) => {
      if (selected) {
        setDailyHubLinkCurrent(true)
        setDailyHubPrefillTitle('')
        setDailyHubOpen(true)
      }
    })
  }, [selectNote])
  const handleOpenNoteReminder = useCallback((prefillTitle?: string) => {
    setDailyHubLinkCurrent(true)
    setDailyHubPrefillTitle(typeof prefillTitle === 'string' ? prefillTitle : '')
    setDailyHubOpen(true)
  }, [])
  const handleOpenInsights = useCallback((initial: InsightsTab = 'heatmap') => {
    setInsightsTab(initial)
    setInsightsOpen(true)
  }, [])
  const handleOpenInsightsDefault = useCallback(() => handleOpenInsights('heatmap'), [handleOpenInsights])
  const handleOpenTasks = useCallback(() => handleOpenInsights('tasks'), [handleOpenInsights])
  const handleOpenPluginCenter = useCallback(() => {
    void window.api
      .openPluginWindow('__plugin-center__')
      .catch((error) => toast({ kind: 'error', message: error instanceof Error ? error.message : String(error) }))
  }, [toast])

  // Keep the initial workspace bundle independent of the plugins' implementation.
  useEffect(() => {
    let generation = 0
    const loadPlugins = () => {
      const request = ++generation
      void window.api.listPlugins().then(list => {
        if (request === generation && Array.isArray(list)) setPlugins(list)
      }).catch(() => undefined).finally(() => {
        if (request === generation) setPluginsLoaded(true)
      })
    }
    const offPluginsChanged = window.api.onPluginsChanged(loadPlugins)
    loadPlugins()
    return () => {
      generation++
      offPluginsChanged()
    }
  }, [])

  const handleLaunchPluginFromHome = useCallback((pluginId: string, initialText?: string | null) => {
    const plugin = pluginsRef.current.find(item => item.manifest.id === pluginId)
    if (plugin && !plugin.enabled) {
      toast({ kind: 'info', message: '该插件已停用，请在插件中心启用' })
      return
    }
    void window.api.openPluginWindow(pluginId, initialText ? { initialText } : undefined).then(opened => {
      if (!opened) throw new Error('插件窗口未能打开')
      if (pluginId !== '__plugin-center__' && pluginId !== 'builtin.screenshot-pin') {
        localStorage.setItem('mv:lastToolPluginId', pluginId)
      }
    }).catch(error => toast({ kind: 'error', message: error instanceof Error ? error.message : String(error) }))
  }, [toast])
  const handleLaunchPluginFromHub = useCallback(
    (pluginId: string, threadId?: string) => {
      const directive = threadId
        ? threadId.startsWith('__ai_thread__:')
          ? threadId
          : `__ai_thread__:${threadId}`
        : undefined
      handleLaunchPluginFromHome(pluginId, directive)
    },
    [handleLaunchPluginFromHome]
  )
  const handleOpenStandalonePluginCenter = useCallback(() => {
    handleLaunchPluginFromHome('__plugin-center__')
  }, [handleLaunchPluginFromHome])

  const handleToastCb = useCallback(
    (message: string, kind: 'info' | 'success' | 'error' = 'info') => toast({ message, kind }),
    [toast]
  )

  const handleOpenPlugin = useCallback(
    (
      rawPluginId: string,
      opts?: {
        initialText?: string | null
        toggleIfOpen?: boolean
      }
    ) => {
      const pluginId =
        rawPluginId === '__last__'
          ? (() => {
              try {
                const saved = window.localStorage.getItem('mv:lastToolPluginId')
                if (saved && saved !== 'builtin.screenshot-pin') return saved
              } catch {
                // ignore storage errors
              }
              return 'builtin.json-workbench'
            })()
          : rawPluginId

      const rememberTool = (id: string) => {
        try {
          window.localStorage.setItem('mv:lastToolPluginId', id)
        } catch {
          // ignore
        }
      }

      const resolveInitialText = () => {
        if (opts && 'initialText' in opts) return opts.initialText || null
        const selectedText = editorHandleRef.current?.getSelectedText()
        return selectedText && selectedText.length <= 256 * 1024 ? selectedText : null
      }

      const openRecord = (rec: InstalledPluginRecord | undefined) => {
        if (rec && !rec.enabled) {
          toast({
            kind: 'info',
            message: `插件「${rec.manifest.name}」已停用，可在插件中心重新启用`,
            action: { label: '打开插件中心', onClick: () => handleOpenPluginCenter() }
          })
          return
        }
        if (pluginId === 'builtin.screenshot-pin') {
          void window.api
            .startInteractiveCapture({
              restoreMainAfter: false,
              delayMs: 0
            })
            .then((res) => {
              if (!res.started && res.error) {
                toast({ kind: 'error', message: res.error })
              }
            })
            .catch(() => undefined)
          return
        }
        // Launch EVERY plugin in its own independent standalone window so plugins stay isolated
        // from the note editor and from each other (never closing or replacing sibling plugins).
        if (pluginId !== '__plugin-center__') {
          rememberTool(pluginId)
        }
        void window.api
          .openPluginWindow(pluginId, {
            toggleIfOpen: opts?.toggleIfOpen,
            initialText: resolveInitialText()
          })
          .catch((error) => toast({ kind: 'error', message: error instanceof Error ? error.message : String(error) }))
      }

      const existing = pluginsRef.current.find((p) => p.manifest.id === pluginId)
      if (
        existing ||
        isWorkbenchPlugin(pluginId) ||
        pluginId === 'builtin.json-workbench' ||
        pluginId === 'builtin.sql-escape' ||
        pluginId === 'builtin.dev-toolbox' ||
        pluginId === 'builtin.screenshot-pin' ||
        pluginId === 'builtin.screenshot-pin:manager'
      ) {
        openRecord(existing)
        return
      }
      // Freshly recreated window (e.g. opened from macOS Tray menu) may not have hydrated plugins yet
      void window.api
        .listPlugins()
        .then((list) => {
          setPlugins(list)
          openRecord(list.find((p) => p.manifest.id === pluginId))
        })
        .catch(() => undefined)
    },
    [handleOpenPluginCenter, toast]
  )

  const handleTogglePluginEnabled = useCallback(
    async (pluginId: string, enabled: boolean) => {
      try {
        const next = await window.api.setPluginState(pluginId, { enabled })
        setPlugins(next)
        const target = next.find((p) => p.manifest.id === pluginId)
        toast({
          kind: 'info',
          message: `${enabled ? '已启用' : '已停用'}插件「${target?.manifest.name ?? pluginId}」`
        })
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
      }
    },
    [toast]
  )

  const handleTogglePluginPinned = useCallback(
    async (pluginId: string, pinned: boolean) => {
      try {
        const next = await window.api.setPluginState(pluginId, { pinned })
        setPlugins(next)
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
      }
    },
    [toast]
  )

  const handleMovePlugin = useCallback(async (move: PluginMove): Promise<boolean> => {
    try {
      setPlugins(await window.api.movePlugin(move))
      return true
    } catch (error) {
      toast({ kind: 'error', message: `无法调整插件顺序：${error instanceof Error ? error.message : String(error)}` })
      return false
    }
  }, [toast])

  const handleSetRepeatShortcutBehavior = useCallback(
    async (pluginId: string, repeatShortcutBehavior: PluginRepeatShortcutBehavior) => {
      try {
        const next = await window.api.setPluginState(pluginId, { repeatShortcutBehavior })
        setPlugins(next)
        toast({
          kind: 'info',
          message:
            repeatShortcutBehavior === 'minimize'
              ? '二次按快捷键将最小化该插件窗口'
              : '二次按快捷键将关闭该插件窗口'
        })
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
      }
    },
    [toast]
  )

  const handleSetPluginCustomCategories = useCallback(
    async (pluginId: string, categoryIds: string[]) => {
      try {
        const next = await window.api.setPluginCustomCategories(pluginId, categoryIds)
        setPlugins(next)
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
      }
    },
    [toast]
  )

  const cleanupUninstalledPluginStorage = (pluginId: string) => {
    try {
      localStorage.removeItem(`mv:pluginDraft:${pluginId}`)
      localStorage.removeItem(`mv:pluginMax:${pluginId}`)
      localStorage.removeItem(`mv:sheetSize:plugin:${pluginId}`)
      if (localStorage.getItem('mv:lastToolPluginId') === pluginId) {
        localStorage.removeItem('mv:lastToolPluginId')
      }
    } catch {
      // ignore storage cleanup errors
    }
  }

  const handleUninstallPlugin = useCallback(
    async (pluginId: string) => {
      const target = pluginsRef.current.find((p) => p.manifest.id === pluginId)
      const ok = await confirm({
        title: `卸载插件「${target?.manifest.name ?? pluginId}」？`,
        message: '卸载后将从本地插件目录移除该插件包（不会影响已有笔记内容）。',
        confirmText: '卸载',
        destructive: true
      })
      if (!ok) return
      try {
        const next = await window.api.uninstallPlugin(pluginId)
        setPlugins(next)
        cleanupUninstalledPluginStorage(pluginId)
        toast({ kind: 'success', message: `已卸载插件「${target?.manifest.name ?? pluginId}」` })
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : '卸载插件失败' })
      }
    },
    [confirm, toast]
  )

  const handleBatchPluginAction = useCallback(
    async (
      pluginIds: string[],
      action: PluginBatchAction
    ): Promise<PluginBatchActionResult | null> => {
      try {
        const res = await window.api.batchPluginAction(pluginIds, action)
        setPlugins(res.plugins)
        for (const id of res.uninstalledIds ?? []) {
          cleanupUninstalledPluginStorage(id)
        }
        return res
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : '批量操作失败' })
        return null
      }
    },
    [toast]
  )

  const pluginActions = useMemo(() => ({
    onMovePlugin: handleMovePlugin,
    onTogglePinned: handleTogglePluginPinned,
    onToggleEnabled: handleTogglePluginEnabled,
    onSetRepeatShortcutBehavior: handleSetRepeatShortcutBehavior,
    onSetPluginCustomCategories: handleSetPluginCustomCategories,
    onUninstallPlugin: handleUninstallPlugin,
    onBatchPluginAction: handleBatchPluginAction
  }), [
    handleMovePlugin,
    handleTogglePluginPinned,
    handleTogglePluginEnabled,
    handleSetRepeatShortcutBehavior,
    handleSetPluginCustomCategories,
    handleUninstallPlugin,
    handleBatchPluginAction
  ])

  const handleInstallPluginFromFile = useCallback(async () => {
    try {
      const res = await window.api.installPluginDialog()
      if (!res) return
      setPlugins(res.plugins)
      toast({ kind: 'success', message: `已安装插件「${res.installed.manifest.name}」` })
    } catch (err) {
      toast({
        kind: 'error',
        message: `安装插件失败：${err instanceof Error ? err.message : String(err)}`
      })
    }
  }, [toast])
  const handleInstallPluginFromFileCb = useCallback(
    () => void handleInstallPluginFromFile(),
    [handleInstallPluginFromFile]
  )

  useEffect(() => {
    const onOpenJson = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string }>).detail
      handleOpenPlugin('builtin.json-workbench', {
        initialText: typeof detail?.text === 'string' ? detail.text : null
      })
    }
    const onOpenSql = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string }>).detail
      const text = typeof detail?.text === 'string' ? detail.text : ''
      const sqlWorkbench = pluginsRef.current.find((p) => p.manifest.id === 'builtin.sql-workbench')
      if (!sqlWorkbench || sqlWorkbench.enabled) {
        void window.api
          .openPluginWindow('builtin.sql-workbench', {
            handoff: text
              ? {
                  id: crypto.randomUUID(),
                  sourcePluginId: 'workspace',
                  kind: 'text-transfer',
                  text,
                  createdAt: Date.now()
                }
              : undefined
          })
          .catch(() => {
            handleOpenPlugin('builtin.sql-escape', { initialText: text || null })
          })
        return
      }
      handleOpenPlugin('builtin.sql-escape', {
        initialText: text || null
      })
    }
    window.addEventListener('mv:open-json-tool', onOpenJson)
    window.addEventListener('mv:open-sql-tool', onOpenSql)
    return () => {
      window.removeEventListener('mv:open-json-tool', onOpenJson)
      window.removeEventListener('mv:open-sql-tool', onOpenSql)
    }
  }, [handleOpenPlugin])

  const handleExtractToNewNote = useCallback(
    async (params: { folderId: string | null; title: string; contentMd: string }): Promise<Note | null> => {
      try {
        const created = await window.api.createNote({
          folderId: params.folderId,
          title: params.title,
          contentMd: params.contentMd
        })
        await refreshVaultLists()
        return created
      } catch (err) {
        toast({
          kind: 'error',
          message: `拆分新笔记失败：${err instanceof Error ? err.message : String(err)}`
        })
        return null
      }
    },
    [refreshVaultLists, toast]
  )
  const handleToggleWidget = useCallback(() => void window.api.toggleWidget(), [])
  const handleSaveAsTemplate = useCallback(
    async (noteId: string) => {
      if (!(await flushPendingSave())) return
      try {
        const created = await window.api.saveNoteAsTemplate(noteId)
        await refreshVaultLists()
        toast({
          kind: 'success',
          message: `已保存为个人模板「${created.title}」（支持 Git 多端同步）`
        })
      } catch (err) {
        toast({ kind: 'error', message: err instanceof Error ? err.message : '保存模板失败' })
      }
    },
    [flushPendingSave, refreshVaultLists, toast]
  )
  const handleOpenDailyNote = useCallback(async () => {
    if (!(await flushPendingSave())) return
    const res = await window.api.openOrCreateDailyNote()
    setAiHubOpen(false)
    setActiveNote(res.note)
    setMainView('editor')
    if (res.created) {
      await refreshVaultLists()
      toast({ kind: 'success', message: `已创建今日日记「${res.note.title}」` })
    }
    setEditorFocusTrigger((c) => c + 1)
  }, [flushPendingSave, setActiveNote, refreshVaultLists, setMainView, toast])
  const handleOpenDailyNoteCb = useCallback(() => void handleOpenDailyNote(), [handleOpenDailyNote])

  useEffect(() => {
    if (!vaultPath || restoredTabVault !== vaultPath) {
      return
    }
    const nextOrder = openTabs.map((tab) => tab.id)
    let flushed = false
    const flush = () => {
      if (flushed) {
        return
      }
      flushed = true
      setPref('tabOrder', nextOrder)
    }
    const timer = window.setTimeout(flush, 160)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('beforeunload', flush)
    }
  }, [openTabs, restoredTabVault, vaultPath])

  const handleTogglePinnedTab = useCallback((id: string) => {
    const current = getPref('pinnedTabs')
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    setPinnedTabs(next)
    setOpenTabs((tabs) => [...tabs].sort((a, b) => Number(next.includes(b.id)) - Number(next.includes(a.id))))
  }, [setPinnedTabs])

  const handleReorderTabs = useCallback((source: string, target: string, after: boolean) => {
    setOpenTabs((tabs) => {
      const pinned = getPref('pinnedTabs')
      if (pinned.includes(source) !== pinned.includes(target)) return tabs
      return moveSibling(tabs, tabs.findIndex((tab) => tab.id === source), tabs.findIndex((tab) => tab.id === target), after)
    })
  }, [])

  // Sync lightweight Tabs, History Stack & Recent Notes whenever activeNote changes (0 extra editors!)
  useEffect(() => {
    if (!activeNote) return
    if (activeNote.isDeleted) {
      setOpenTabs((prev) => prev.filter((t) => t.id !== activeNote.id))
      return
    }
    setOpenTabs((prev) => {
      const replaceTarget =
        replaceTabTargetRef.current && replaceTabTargetRef.current.newId === activeNote.id
          ? replaceTabTargetRef.current
          : null
      if (replaceTarget) replaceTabTargetRef.current = null
      const idx = prev.findIndex((t) => t.id === activeNote.id)
      const entry = { id: activeNote.id, title: activeNote.title, isLocked: activeNote.isLocked }
      if (idx >= 0) {
        if (prev[idx].title === entry.title && Boolean(prev[idx].isLocked) === Boolean(entry.isLocked)) return prev
        const next = [...prev]
        next[idx] = entry
        return next
      }
      if (replaceTarget) {
        const oldIdx = prev.findIndex((t) => t.id === replaceTarget.oldId)
        if (oldIdx >= 0) {
          const next = [...prev]
          next[oldIdx] = entry
          return next
        }
      }
      const next = [...prev, entry]
      const pinned = getPref('pinnedTabs')
      return next.sort((a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)))
    })
    if (navigatingHistoryRef.current) {
      navigatingHistoryRef.current = false
    } else {
      setNavHistory((prev) => {
        if (prev.stack[prev.index] === activeNote.id) return prev
        const trimmed = prev.stack.slice(0, prev.index + 1)
        const nextStack = [...trimmed, activeNote.id].slice(-40)
        return { stack: nextStack, index: nextStack.length - 1 }
      })
    }
  }, [activeNote?.id, activeNote?.title, activeNote?.isDeleted, activeNote?.isLocked])

  const handleCloseTab = useCallback(
    async (noteId: string) => {
      const tabs = openTabsRef.current
      const idx = tabs.findIndex((tab) => tab.id === noteId)
      if (idx < 0) return
      if (activeNoteRef.current?.id === noteId) {
        const fallback = tabs[idx + 1] ?? tabs[idx - 1]
        if (fallback) {
          if (!(await selectNote(fallback.id))) return
        } else {
          if (!(await flushPendingSave())) return
          setActiveNote((current) => current?.id === noteId ? null : current)
        }
      }
      closedTabs.current = [...closedTabs.current, { tab: tabs[idx], index: idx, pinned: getPref('pinnedTabs').includes(noteId) }].slice(-10)
      setOpenTabs((prev) => prev.filter((tab) => tab.id !== noteId))
      setPinnedTabs((previous) => previous.filter((id) => id !== noteId))
    },
    [flushPendingSave, selectNote, setActiveNote, setPinnedTabs]
  )

  const handleReopenTab = useCallback(async () => {
    while (closedTabs.current.length) {
      const entry = closedTabs.current.pop()!
      const note = await window.api.getNote(entry.tab.id)
      if (!note || note.isDeleted) continue
      if (!(await selectNote(note.id))) { closedTabs.current.push(entry); return }
      setOpenTabs((tabs) => { const next = tabs.filter((tab) => tab.id !== note.id); next.splice(Math.min(entry.index, next.length), 0, { id: note.id, title: note.title, isLocked: note.isLocked }); return next })
      if (entry.pinned) setPinnedTabs((ids) => [...new Set([...ids, note.id])])
      return
    }
  }, [selectNote, setPinnedTabs])

  const handleCloseOtherTabs = useCallback(
    async (keepNoteId: string) => {
      if (activeNoteRef.current?.id !== keepNoteId && !(await selectNote(keepNoteId))) return
      const tabs = openTabsRef.current
      const removed = tabs.flatMap((tab, index) => tab.id !== keepNoteId && !getPref('pinnedTabs').includes(tab.id) ? [{tab, index, pinned:false}] : [])
      closedTabs.current = [...closedTabs.current, ...removed].slice(-10)
      setOpenTabs((prev) => prev.filter((t) => t.id === keepNoteId || getPref('pinnedTabs').includes(t.id)))
    },
    [selectNote]
  )

  const handleCloseRightTabs = useCallback(
    async (pivotNoteId: string) => {
      const tabs = openTabsRef.current
      const pivot = tabs.findIndex((tab) => tab.id === pivotNoteId)
      if (pivot < 0) return
      const activeId = activeNoteRef.current?.id
      if (tabs.findIndex((tab) => tab.id === activeId) > pivot && !(await selectNote(pivotNoteId))) return
      const removed = tabs.flatMap((tab, index) => index > pivot && !getPref('pinnedTabs').includes(tab.id) ? [{tab, index, pinned:false}] : [])
      closedTabs.current = [...closedTabs.current, ...removed].slice(-10)
      setOpenTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === pivotNoteId)
        return idx === -1 ? prev : prev.filter((tab, index) => index <= idx || getPref('pinnedTabs').includes(tab.id))
      })
    },
    [selectNote]
  )

  const handleCloseAllTabs = useCallback(async () => {
    if (!(await flushPendingSave())) return
    closedTabs.current = [...closedTabs.current, ...openTabsRef.current.map((tab, index) => ({tab, index, pinned: getPref('pinnedTabs').includes(tab.id)}))].slice(-10)
    setOpenTabs([])
    setPinnedTabs([])
    setActiveNote(null)
  }, [flushPendingSave, setActiveNote, setPinnedTabs])

  const handleNavBack = useCallback(() => {
    const prev = navHistoryRef.current
    if (prev.index <= 0) return
    const nextIdx = prev.index - 1
    const targetId = prev.stack[nextIdx]
    if (!targetId) return
    navigatingHistoryRef.current = true
    void selectNote(targetId).then((ok) => {
      if (ok) {
        setNavHistory((curr) => (curr.stack[nextIdx] === targetId ? { ...curr, index: nextIdx } : curr))
      } else {
        navigatingHistoryRef.current = false
      }
    })
  }, [selectNote])

  const handleNavForward = useCallback(() => {
    const prev = navHistoryRef.current
    if (prev.index < 0 || prev.index >= prev.stack.length - 1) return
    const nextIdx = prev.index + 1
    const targetId = prev.stack[nextIdx]
    if (!targetId) return
    navigatingHistoryRef.current = true
    void selectNote(targetId).then((ok) => {
      if (ok) {
        setNavHistory((curr) => (curr.stack[nextIdx] === targetId ? { ...curr, index: nextIdx } : curr))
      } else {
        navigatingHistoryRef.current = false
      }
    })
  }, [selectNote])

  const paletteCommands = useMemo<PaletteCommandItem[]>(() => {
    if (!searchOpen) return []
    const mac = appConfig?.platform === 'darwin'
    const items: PaletteCommandItem[] = [
      {
        id: 'new-note',
        category: '笔记与编辑',
        label: '新建笔记',
        description: '在当前目录创建空白 Markdown 笔记',
        keywords: 'new note create 新建 笔记 写作',
        shortcut: formatShortcut(shortcut('newNote'), mac),
        icon: <FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => void handleCreateNote()
      },
      {
        id: 'new-secret-note',
        category: '笔记与编辑',
        label: '新建密码文档',
        description: '专用密码文档 · 不会被 AI 识别，复制不入剪贴板历史',
        keywords: 'password secret vault 密码 账号 隐私 脱敏',
        icon: <ShieldCheck className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />,
        run: () => void handleCreateSecretNote()
      },
      {
        id: 'ai-assistant',
        category: '笔记与编辑',
        label: aiPanelOpen ? '关闭 AI 对话' : '打开 AI 对话',
        description: '结合当前笔记润色、总结或对话',
        keywords: 'ai assistant chat deepseek openai ollama 写作 助手 润色 总结 翻译',
        shortcut: formatShortcut(shortcut('ai'), mac),
        icon: <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: handleToggleAiPanel
      },
      ...(activeNote && !activeNote.isDeleted
        ? [
            {
              id: 'toggle-note-lock',
              category: '笔记与编辑' as const,
              label: activeNote.isLocked ? '取消当前笔记加锁' : '锁定当前笔记',
              description: activeNote.isLocked ? '移除当前笔记密码锁' : '使用密码保护当前笔记',
              keywords: 'lock unlock password 锁定 加锁 密码 隐私',
              icon: activeNote.isLocked ? (
                <LockOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
              ),
              run: () => void handleToggleLock(activeNote)
            }
          ]
        : []),
      ...(lockStatus.hasPassword && lockStatus.sessionUnlocked
        ? [
            {
              id: 'relock-notes',
              category: '笔记与编辑' as const,
              label: '立即重新上锁全部笔记',
              description: '锁定本次已解锁的私密笔记',
              keywords: 'relock lock all 上锁 重新锁定 密码',
              icon: <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />,
              run: () => void handleRelockSession()
            }
          ]
        : []),
      {
        id: 'daily-note',
        category: '日程与统计',
        label: '打开今日日记',
        description: '快速记录今天的工作日常与闪念',
        keywords: 'daily journal diary 今日 日记 每天',
        shortcut: formatShortcut(shortcut('daily'), mac),
        icon: <CalendarDays className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => void handleOpenDailyNote()
      },
      {
        id: 'visual-management-center',
        category: '日程与统计',
        label: '可视化管理中心',
        description: '查看仓库存储、写作统计、插件和同步状态',
        keywords: 'visual dashboard memory storage health plugins sync 可视化 管理 内存 存储 同步',
        icon: <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => handleOpenVisualCenter('storage')
      },
      {
        id: 'insights-heatmap',
        category: '日程与统计',
        label: '知识库看板 · 写作热力图',
        description: '查看连续写作天数、字数与近 16 周热力图',
        keywords: 'heatmap stats insights 统计 热力图 看板 数据',
        icon: <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => handleOpenInsights('heatmap')
      },
      {
        id: 'insights-tasks',
        category: '日程与统计',
        label: '跨笔记待办汇总',
        description: '集中查看并勾选全库未完成待办',
        keywords: 'todo tasks checklist 任务 待办 汇总 清单',
        icon: <CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => handleOpenInsights('tasks')
      },
      {
        id: 'open-ai-hub',
        category: '工具与插件',
        label: 'AI 中心 · Token 与对话总管',
        description: '集中查看 Token 账本、费用计算、跨平台 AI 对话与扩展生态',
        keywords: 'ai hub center token cost billing 对话 管理 中心 账单 统计',
        icon: <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => handleOpenAiHub('overview')
      },
      {
        id: 'open-ai-tokens',
        category: '工具与插件',
        label: 'Token 消耗与费用计算器',
        description: '估算任意文本/笔记 Token、对比多模型单日与月度成本',
        keywords: 'token calculator cost price usd cny 费用 估算 计算器 消耗',
        icon: <Calculator className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => handleOpenAiHub('tokens')
      },
      {
        id: 'plugin-center',
        category: '工具与插件',
        label: '插件中心',
        description: '管理已装工具、安装扩展或新建转换插件',
        keywords: 'plugin extension marketplace install 插件 扩展 安装 管理 工具',
        shortcut: formatShortcut(shortcut('plugins'), mac),
        icon: <Puzzle className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: handleOpenPluginCenter
      },
      ...plugins
        .filter((p) => p.enabled)
        .map<PaletteCommandItem>((p) => ({
          id: `plugin:${p.manifest.id}`,
          category: '工具与插件',
          label: `插件：${p.manifest.name}`,
          description: p.manifest.description,
          keywords: `plugin ${p.manifest.id} ${p.manifest.name} ${p.manifest.shortName ?? ''} ${p.manifest.description} 插件 json sql in 转义 格式化 节点`,
          shortcut: p.manifest.shortcut ? formatShortcut(p.manifest.shortcut, mac) : undefined,
          icon:
            p.manifest.icon === 'braces' ? (
              <Braces className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : p.manifest.icon === 'database' ? (
              <Database className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            ),
          run: () => handleOpenPlugin(p.manifest.id)
        })),
      {
        id: 'daily-hub',
        category: '日程与统计',
        label: '日程与定时提醒',
        description: '管理桌面提醒、重复习惯与关联笔记提醒',
        keywords: 'reminder alarm notification 提醒 日程 通知',
        shortcut: formatShortcut(shortcut('reminders'), mac),
        icon: <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: handleOpenDailyHub
      },
      {
        id: 'desktop-widget',
        category: '工具与插件',
        label: '呼出 / 收起桌面悬浮小工具',
        description: '随时悬浮记事、查看待办与专注计时',
        keywords: 'widget floating mini 小工具 悬浮 番茄 专注',
        shortcut: formatShortcut(shortcut('widget'), mac),
        icon: <PictureInPicture2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: handleToggleWidget
      },
      {
        id: 'desktop-floating-orb',
        category: '工具与插件',
        label: '打开 / 隐藏桌面悬浮球',
        description: '圆形置顶小图标，可自由拖动与贴边隐藏',
        keywords: 'orb ball floating 360 悬浮球 小图标 加速球 置顶',
        icon: <PictureInPicture2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => {
          void window.api.getOrbStatus().then((st) => {
            if (st.open) void window.api.closeOrb()
            else void window.api.openOrb()
          })
        }
      },
      {
        id: 'screenshot-capture-pin',
        category: '工具与插件',
        label: '区域截图与贴图',
        description: '框选截屏，支持标注、复制、插入笔记与屏幕贴图',
        keywords: 'screenshot snipaste pin capture 截图 贴图 固定 置顶 悬浮',
        shortcut: formatShortcut(shortcut('screenshotPin'), mac),
        icon: <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => void window.api.startInteractiveCapture({ restoreMainAfter: false })
      },
      {
        id: 'reopen-tab', category: '笔记与编辑', label: '重新打开已关闭标签页',
        description: '恢复最近关闭的笔记标签及位置', keywords: 'reopen tab 重新打开 恢复 标签页',
        shortcut: formatShortcut(shortcut('tabReopen'), mac), icon: <History size={14} strokeWidth={1.75} />,
        run: () => void handleReopenTab()
      },
      {
        id: 'templates',
        category: '笔记与编辑',
        label: '打开模板配方库',
        description: '预览、使用内置模板新建或插入到当前笔记',
        keywords: 'template 模板 模板配方库 新建模板 会议 周报 OKR 复盘',
        shortcut: formatShortcut(shortcut('templates'), mac),
        icon: <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: handleOpenTemplates
      },
      {
        id: 'view-edit',
        category: '笔记与编辑',
        label: '切换为写作视图',
        description: '所见即所得富文本 Markdown 编辑',
        keywords: 'view edit rich wysiwyg 写作 视图 编辑',
        shortcut: formatShortcut(shortcut('write'), mac),
        icon: <PenLine className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => switchViewMode('edit')
      },
      {
        id: 'view-split',
        category: '笔记与编辑',
        label: '切换为源码分栏视图',
        description: '左源码编辑 + 右实时预览',
        keywords: 'view split source markdown code 源码 双栏 分栏',
        shortcut: formatShortcut(shortcut('source'), mac),
        icon: <Code2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => switchViewMode('split')
      },
      {
        id: 'view-preview',
        category: '笔记与编辑',
        label: '切换为纯净阅读视图',
        description: '专注浏览排版效果与点击复选框',
        keywords: 'view preview read 阅读 预览',
        shortcut: formatShortcut(shortcut('read'), mac),
        icon: <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => switchViewMode('preview')
      },
      {
        id: 'toggle-focus',
        category: '笔记与编辑',
        label: listVisible ? '收起笔记列表' : '展开笔记列表',
        description: '切换左侧笔记列表的显示状态',
        keywords: 'sidebar 侧边栏 笔记列表',
        shortcut: formatShortcut('Mod+\\', mac),
        icon: <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: toggleSidebar
      },
      {
        id: 'toggle-theme',
        category: '仓库与设置',
        label: isDark ? '切换为浅色外观' : '切换为深色外观',
        description: '立即切换护眼浅色 / 深色主题',
        keywords: 'theme dark light 主题 深色 浅色 外观',
        icon: <Moon className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => {
          const next = isDark ? 'light' : 'dark'
          void window.api.setTheme(next).then(setAppConfig)
        }
      },
      {
        id: 'sync-now',
        category: '仓库与设置',
        label: '立即同步到远程 Git',
        description: '拉取远端变更并推送本地快照',
        keywords: 'git sync push pull 同步 推送 备份',
        shortcut: formatShortcut(shortcut('sync'), mac),
        icon: <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => void handleSyncNow()
      },
      {
        id: 'open-vault-os',
        category: '仓库与设置',
        label: mac ? '在访达中打开当前仓库' : '在文件夹中打开当前仓库',
        description: '查看本地 SQLite、附件与导出文件目录',
        keywords: 'finder explorer vault folder 仓库 目录 访达 文件夹',
        icon: <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: handleOpenVaultInOs
      },
      {
        id: 'help-guide',
        category: '仓库与设置',
        label: '打开操作指引',
        description: '查找插件、保存结果、导入文档及使用桌面小工具',
        keywords: 'help guide manual 使用指南 帮助 文档 指南 操作指引 快速上手',
        icon: <BookOpen size={15} strokeWidth={1.75} />,
        run: handleOpenHelp
      },
      {
        id: 'help-shortcuts',
        category: '仓库与设置',
        label: '快捷键速查',
        description: '查看全部快捷键速查表与 Markdown 语法示例',
        keywords: 'help shortcuts guide manual 帮助 快捷键 指南 文档',
        shortcut: formatShortcut(shortcut('shortcuts'), mac),
        icon: <CircleHelp className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => setShortcutsOpen(true)
      },
      {
        id: 'focus-mode',
        category: '笔记与编辑',
        label: focusMode ? '退出专注模式' : '进入专注模式',
        description: '沉浸式写作与番茄钟',
        keywords: 'focus zen 专注 沉浸',
        shortcut: formatShortcut(shortcut('focus'), mac),
        icon: <Focus size={15}/>,
        run: toggleFocusMode
      },
      {
        id: 'home',
        category: '笔记与编辑',
        label: '首页 · 今天',
        description: '查看闪念、提醒、待办和写作统计',
        keywords: 'home today 首页 今天',
        shortcut: formatShortcut(shortcut('home'), mac),
        icon: <House size={15}/>,
        run: handleOpenHome
      },
      {
        id: 'tag-manager',
        category: '仓库与设置',
        label: '管理标签',
        description: '调整标签名称、颜色和未使用标签',
        keywords: 'tags 标签 标签管理 管理标签 颜色 分类',
        icon: <Tags size={15} />,
        run: openTagManager
      },
      {
        id: 'release-memory',
        category: '仓库与设置',
        label: '清理缓存',
        description: '清理界面、数据库和网页缓存',
        keywords: 'memory gc ram cache release free 内存 释放 清理 缓存 优化 卡顿',
        icon: <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => {
          void window.api
            .clearMemoryCaches()
            .then(() => toast({ kind: 'success', message: '已清理缓存' }))
            .catch(() => {
              toast({ kind: 'error', message: '缓存清理失败' })
            })
        }
      },
      {
        id: 'settings',
        category: '仓库与设置',
        label: '打开设置',
        description: '管理仓库、外观、通知、AI 与 Git 同步',
        keywords: 'settings preferences config 设置 偏好 配置 通知',
        shortcut: formatShortcut(shortcut('settings'), mac),
        icon: <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />,
        run: () => openSettings('general')
      }
    ]

    if (activeNote && !activeNote.isDeleted) {
      items.push(
        {
          id: 'note-history',
          category: '笔记与编辑',
          label: '查看当前笔记历史版本',
          description: `浏览并对比《${activeNote.title}》的本地快照记录`,
          keywords: 'history version snapshot diff 历史 版本 快照 恢复',
          icon: <History className="w-3.5 h-3.5" strokeWidth={1.75} />,
          run: () => void flushPendingSave().then((saved) => { if (saved) setHistoryOpen(true) })
        },
        {
          id: 'save-as-template',
          category: '笔记与编辑',
          label: '将当前笔记存为我的模板',
          description: `保存《${activeNote.title}》到「我的模板」并随 Git 同步`,
          keywords: 'save template custom 存为 模板 自定义',
          icon: <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />,
          run: () => void handleSaveAsTemplate(activeNote.id)
        },
        {
          id: 'export-md-zip',
          category: '笔记与编辑',
          label: '导出当前笔记为 Markdown 打包 (含图片 .zip)',
          description: `将《${activeNote.title}》与关联图片一并打包导出`,
          keywords: 'export markdown zip image 导出 打包 图片',
          icon: <Download className="w-3.5 h-3.5" strokeWidth={1.75} />,
          run: () => void handleExportNote('md_zip')
        },
        {
          id: 'export-pdf',
          category: '笔记与编辑',
          label: '导出当前笔记为 PDF',
          description: `将《${activeNote.title}》排版导出为 PDF 文档`,
          keywords: 'export pdf print 导出 打印',
          icon: <Download className="w-3.5 h-3.5" strokeWidth={1.75} />,
          run: () => void handleExportNote('pdf')
        },
        {
          id: 'export-docx',
          category: '笔记与编辑',
          label: '导出当前笔记为 Word (.docx)',
          description: `将《${activeNote.title}》导出为 Word 文档`,
          keywords: 'export word docx 导出',
          icon: <Download className="w-3.5 h-3.5" strokeWidth={1.75} />,
          run: () => void handleExportNote('docx')
        }
      )
    }
    return items
  }, [
    searchOpen,
    appConfig?.platform,
    activeNote?.id,
    activeNote?.title,
    activeNote?.isDeleted,
    activeNote?.isLocked,
    lockStatus.hasPassword,
    lockStatus.sessionUnlocked,
    handleToggleLock,
    handleRelockSession,
    aiPanelOpen,
    listVisible,
    toggleSidebar,
    isDark,
    handleCreateNote,
    handleToggleAiPanel,
    handleOpenAiPanel,
    handleOpenDailyNote,
    handleOpenInsights,
    plugins,
    handleOpenPluginCenter,
    handleOpenPlugin,
    handleOpenDailyHub,
    handleToggleWidget,
    handleOpenTemplates,
    handleReopenTab,
    setViewMode,
    handleSyncNow,
    handleOpenVaultInOs,
    handleOpenHelp,
    focusMode,
    toggleFocusMode,
    handleOpenHome,
    openTagManager,
    openSettings,
    flushPendingSave,
    handleSaveAsTemplate,
    handleExportNote
  ])

  // Event-driven reminder badge sync (zero polling!)
  useEffect(() => {
    if (!vaultPath) {
      setReminderBadge({ pendingCount: 0, dueCount: 0 })
      return
    }
    let request = 0
    const refreshBadge = () => {
      const current = ++request
      void window.api.getReminderCounts().then(({ pendingCount, dueCount }) => {
        if (current === request) setReminderBadge({ pendingCount, dueCount })
      }).catch(() => undefined)
    }
    refreshBadge()
    const stop = window.api.onRemindersChanged(refreshBadge)
    return () => {
      request++
      stop()
    }
  }, [vaultPath])

  // IPC subscriptions (vault:reloaded & native menu bar actions) — stable deps, zero keystroke churn!
  const lastGlobalActionRef = useRef<{ action: string; at: number }>({ action: '', at: 0 })
  const claimGlobalAction = useCallback((action: string): boolean => {
    const now = performance.now()
    if (lastGlobalActionRef.current.action === action && now - lastGlobalActionRef.current.at < 150) {
      return false
    }
    lastGlobalActionRef.current = { action, at: now }
    return true
  }, [])

  useEffect(() => {
    const unsubReload = window.api.onVaultReloaded((payload) => {
      clearWikiPreviewCache()
      void refreshVaultLists()
      if (
        !(
          payload &&
          payload.changedNoteIds.length === 0 &&
          !payload.foldersChanged &&
          !payload.tagsChanged &&
          payload.noteOrderChanged
        )
      ) {
        void handleVaultReloaded(payload)
      }
      if (payload?.conflictCount && payload.conflictCount > 0) {
        toast({
          kind: 'info',
          message: `有 ${payload.conflictCount} 篇笔记存在冲突`,
          action: { label: '查看', onClick: () => handleSelectNav({ type: 'conflicts' }) },
          durationMs: 6000
        })
      } else if (
        payload &&
        (payload.changedNoteIds.length > 0 ||
          payload.foldersChanged ||
          payload.noteOrderChanged ||
          payload.tagsChanged ||
          payload.remindersChanged) &&
        !payload.localSource
      ) {
        toast({ kind: 'info', message: '已从其他设备同步更新' })
      }
    })

    const unsubOpenNote = window.api.onOpenNoteRequest((noteId) => {
      if (!vaultPath) return
      void selectNote(noteId)
    })

    const dismissNonConfirmModals = () => {
      setSettingsOpen(false)
      setShortcutsOpen(false)
      handleCloseHelp()
      setDailyHubOpen(false)
      setTemplatesOpen(false)
      setTagManagerOpen(false)
      setInsightsOpen(false)
      setHistoryOpen(false)
      setSearchOpen(false)
    }

    const unsubMenu = window.api.onMenuAction((rawAction) => {
      if (isConfirmDialogOpen() || isHotkeyRecordingActive()) return
      const fromGlobalShortcut = rawAction.startsWith('global:')
      const action = fromGlobalShortcut ? rawAction.slice('global:'.length) : rawAction
      if (!claimGlobalAction(action)) return
      if (fromGlobalShortcut && action === 'quick-search' && searchOpenRef.current && document.hasFocus()) {
        setSearchOpen(false)
        return
      }
      if (fromGlobalShortcut) {
        dismissNonConfirmModals()
      }
      const overlayOpen = fromGlobalShortcut ? false : isWorkspaceOverlayOpen()
      if (action === 'quick-search') {
        if (!vaultPath) return
        if (fromGlobalShortcut) {
          setSearchOpen(true)
        } else if (shortcutsOpenRef.current) {
          setShortcutsOpen(false)
          setSearchOpen(true)
        } else if (!overlayOpen || searchOpenRef.current) {
          setSearchOpen((v) => !v)
        }
        return
      }
      if (action === 'open-shortcuts') {
        if (shortcutsOpenRef.current) {
          setShortcutsOpen(false)
          return
        }
        if (!overlayOpen) {
          if (vaultPath) setShortcutsOpen(true)
          else handleOpenShortcutGuide()
        }
        return
      }
      if (action === 'open-settings') {
        if (!vaultPath) return
        if (settingsOpenRef.current) {
          setSettingsOpen(false)
          return
        }
        if (!overlayOpen) openSettings('general', false, false)
        return
      }
      const canSwitchPlugin = fromGlobalShortcut || !overlayOpen || shortcutsOpenRef.current
      if (action === 'open-home') {
        dismissNonConfirmModals()
        if (vaultPath) {
          void handleOpenHome()
        }
        return
      }
      if (action === 'open-plugin-center') {
        if (canSwitchPlugin) {
          if (shortcutsOpenRef.current) setShortcutsOpen(false)
          void window.api.openPluginWindow('__plugin-center__', { toggleIfOpen: true })
        }
        return
      }
      if (action.startsWith('open-plugin:')) {
        if (canSwitchPlugin) {
          if (shortcutsOpenRef.current) setShortcutsOpen(false)
          handleOpenPlugin(action.slice('open-plugin:'.length), { toggleIfOpen: true })
        }
        return
      }
      if (action === 'memory-cache-cleared' || action === 'memory-cache-clear-failed') {
        if (action === 'memory-cache-cleared') toast({ kind: 'success', message: '已清理缓存' })
        else toast({ kind: 'error', message: '缓存清理失败' })
        return
      }
      if (overlayOpen) return
      if (action === 'toggle-theme') {
        void window.api.setTheme(isDarkRef.current ? 'light' : 'dark').then(setAppConfig)
        return
      }
      if (action === 'open-help') {
        handleOpenHelp()
        return
      }
      if (action === 'install-plugin-file') {
        void handleInstallPluginFromFile()
        return
      }
      // Vault-scoped menu actions must do nothing while on WelcomeScreen
      if (!vaultPath) return

      if (action === 'new-note') void handleCreateNote()
      else if (action === 'open-daily-note') void handleOpenDailyNote()
      else if (action === 'open-daily-hub') setDailyHubOpen(true)
      else if (action === 'new-from-template') setTemplatesOpen(true)
      else if (action === 'open-sync-logs') openSettings('sync', false, true)
      else if (action === 'sync-now') void handleSyncNow()
      else if (action === 'toggle-sync-pause') {
        void (syncStateRef.current === 'paused' ? window.api.resumeSync() : window.api.pauseSync())
      } else if (action === 'import-any') void handleImportAny()
      else if (action === 'import-md-folder') void handleImportFolder()
      else if (action === 'import-zip-folder') void handleImportZipFolder()
      else if (action === 'export-md') void handleExportNote('md')
      else if (action === 'export-md-zip') void handleExportNote('md_zip')
      else if (action === 'export-pdf') void handleExportNote('pdf')
      else if (action === 'export-docx') void handleExportNote('docx')
      else if (action === 'toggle-zen') toggleSidebar()
      else if (action === 'toggle-ai') handleToggleAiSmart()
      else if (action === 'toggle-ai-sidebar') handleToggleAiPanel()
      else if (action === 'view-edit') switchViewMode('edit')
      else if (action === 'view-split') switchViewMode('split')
      else if (action === 'view-preview') switchViewMode('preview')
    })

    const unsubImportProgress = window.api.onImportProgress((progress) => {
      setImportProgress(progress)
    })

    const unsubMemoryTrim = window.api.onMemoryTrim((mode, meta) => {
      const t0 = performance.now()
      const beforeBreakdown = getRendererCacheBreakdown()
      const beforeEntries = beforeBreakdown.reduce((sum, item) => sum + item.entries, 0)
      const beforeApproxBytes = beforeBreakdown.reduce((sum, item) => sum + item.approxBytes, 0)
      let blinkCacheCleared = false
      let errorMsg: string | undefined
      try {
        runMemoryTrimHandlers(mode)
        undoStack.current.pruneExpired()
        setAiHubEverOpened((prev) => (prev && !aiHubOpenRef.current ? false : prev))
        // Preserve Blink decoded image cache on foreground visible windows during gentle trim
        const shouldClearBlink =
          meta?.clearBlinkCache ??
          (mode === 'deep' || document.visibilityState === 'hidden')
        if (shouldClearBlink) {
          blinkCacheCleared = Boolean(window.api.clearRendererBlinkCache?.())
        }
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err)
      }
      if (meta?.requestId) {
        const afterBreakdown = getRendererCacheBreakdown()
        const afterEntries = afterBreakdown.reduce((sum, item) => sum + item.entries, 0)
        const afterApproxBytes = afterBreakdown.reduce((sum, item) => sum + item.approxBytes, 0)
        window.api.ackMemoryTrim?.({
          requestId: meta.requestId,
          status: errorMsg ? 'error' : 'ok',
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          beforeEntries,
          afterEntries,
          beforeApproxBytes,
          afterApproxBytes,
          blinkCacheCleared,
          error: errorMsg
        })
      }
    })
    window.api.notifyMemoryTrimCapable?.()

    return () => {
      unsubReload()
      unsubOpenNote()
      unsubMenu()
      unsubImportProgress()
      unsubMemoryTrim()
    }
  }, [
    vaultPath,
    refreshVaultLists,
    handleVaultReloaded,
    toast,
    setSelection,
    selectNote,
    handleCreateNote,
    handleOpenDailyNote,
    openSettings,
    handleSyncNow,
    handleImportAny,
    handleImportFolder,
    handleImportZipFolder,
    handleOpenHelp,
    handleOpenShortcutGuide,
    handleCloseHelp,
    handleExportNote,
    setViewMode,
    toggleSidebar,
    claimGlobalAction
  ])

  const cycleTab = (step: number) => {
    const tabs = openTabsRef.current
    if (tabs.length < 2) return
    const index = tabs.findIndex((tab) => tab.id === activeNoteRef.current?.id)
    void selectNote(tabs[(Math.max(0, index) + step + tabs.length) % tabs.length].id)
  }
  // Run renderer hotkey matching on BOTH macOS and Windows (deduplicated via claimGlobalAction within 150ms)
  // so Chinese IMEs (e.g. Sogou Pinyin fullwidth punctuation) or macOS menu focus quirks never swallow shortcuts.
  const canSwitchPluginHotkey = () =>
    !isConfirmDialogOpen() &&
    (!isWorkspaceOverlayOpen() || shortcutsOpenRef.current)
  useHotkeys([
    { id: 'home', scope: 'global', run: handleOpenHome },
    { id: 'inspector', scope: 'editor', when: () => !homeActiveRef.current, run: () => setPref('showInspector', !getPref('showInspector')) },
    { id: 'focus', scope: 'editor', run: toggleFocusMode },
    { id: 'tabCycle', scope: 'tabs', run: () => cycleTab(1) },
    { id: 'tabCycleReverse', scope: 'tabs', run: () => cycleTab(-1) },
    { id: 'tabPrev', scope: 'tabs', run: () => cycleTab(-1) },
    { id: 'tabNext', scope: 'tabs', run: () => cycleTab(1) },
    { id: 'tabClose', scope: 'tabs', when: () => !!activeNoteRef.current && openTabsRef.current.length > 0, run: () => void handleCloseTab(activeNoteRef.current!.id) },
    { id: 'tabReopen', scope: 'tabs', run: () => void handleReopenTab() },
    { id: 'back', scope: 'tabs', run: handleNavBack },
    { id: 'forward', scope: 'tabs', run: handleNavForward },
    { id: 'listUndo', scope: 'list', when: () => !!document.activeElement?.closest('.mv-library-list') && !document.activeElement?.matches('input, textarea, [contenteditable]'), run: () => void undoStack.current.undo().catch((error) => toast({ kind: 'error', message: `撤销失败：${String(error)}` })) },
    { id: 'newNote', scope: 'global', run: () => { if (claimGlobalAction('new-note')) void handleCreateNote() } },
    {
      id: 'settings',
      scope: 'global',
      allowInOverlay: true,
      when: () => !isConfirmDialogOpen() && (!isWorkspaceOverlayOpen() || settingsOpenRef.current),
      run: () => {
        if (!claimGlobalAction('open-settings')) return
        if (settingsOpenRef.current) setSettingsOpen(false)
        else openSettings('general')
      }
    },
    {
      id: 'search',
      scope: 'global',
      allowInOverlay: true,
      when: () =>
        !isConfirmDialogOpen() &&
        (!isWorkspaceOverlayOpen() || searchOpenRef.current || shortcutsOpenRef.current),
      run: () => {
        if (!claimGlobalAction('quick-search')) return
        if (shortcutsOpenRef.current) {
          setShortcutsOpen(false)
          setSearchOpen(true)
        } else {
          setSearchOpen((v) => !v)
        }
      }
    },
    {
      id: 'plugins',
      scope: 'global',
      allowInOverlay: true,
      when: canSwitchPluginHotkey,
      run: () => {
        if (!claimGlobalAction('open-plugin-center')) return
        if (shortcutsOpenRef.current) setShortcutsOpen(false)
        void window.api.openPluginWindow('__plugin-center__', { toggleIfOpen: true })
      }
    },
    {
      id: 'json',
      scope: 'global',
      allowInOverlay: true,
      when: canSwitchPluginHotkey,
      run: () => {
        if (!claimGlobalAction('open-plugin:builtin.json-workbench')) return
        if (shortcutsOpenRef.current) setShortcutsOpen(false)
        handleOpenPlugin('builtin.json-workbench', { toggleIfOpen: true })
      }
    },
    {
      id: 'sql',
      scope: 'global',
      allowInOverlay: true,
      when: canSwitchPluginHotkey,
      run: () => {
        if (!claimGlobalAction('open-plugin:builtin.sql-escape')) return
        if (shortcutsOpenRef.current) setShortcutsOpen(false)
        handleOpenPlugin('builtin.sql-escape', { toggleIfOpen: true })
      }
    },
    {
      id: 'toolbox',
      scope: 'global',
      allowInOverlay: true,
      when: canSwitchPluginHotkey,
      run: () => {
        if (!claimGlobalAction('open-plugin:builtin.dev-toolbox')) return
        if (shortcutsOpenRef.current) setShortcutsOpen(false)
        handleOpenPlugin('builtin.dev-toolbox', { toggleIfOpen: true })
      }
    },
    {
      id: 'screenshot',
      scope: 'global',
      allowInOverlay: true,
      when: canSwitchPluginHotkey,
      run: () => {
        if (!claimGlobalAction('open-plugin:builtin.screenshot-pin')) return
        if (shortcutsOpenRef.current) setShortcutsOpen(false)
        handleOpenPlugin('builtin.screenshot-pin')
      }
    },
    { id: 'ai', scope: 'editor', run: () => { if (claimGlobalAction('toggle-ai')) handleToggleAiSmart() } },
    { id: 'aiSidebar', scope: 'global', run: () => { if (claimGlobalAction('toggle-ai-sidebar')) handleToggleAiPanel() } },
    { id: 'sync', scope: 'global', run: () => { if (claimGlobalAction('sync-now')) void handleSyncNow() } },
    { id: 'daily', scope: 'global', run: () => { if (claimGlobalAction('open-daily-note')) void handleOpenDailyNote() } },
    { id: 'reminders', scope: 'global', run: () => { if (claimGlobalAction('open-daily-hub')) setDailyHubOpen(true) } },
    { id: 'templates', scope: 'global', run: () => { if (claimGlobalAction('new-from-template')) handleOpenTemplates() } },
    { id: 'list', scope: 'global', run: () => { if (claimGlobalAction('toggle-zen')) toggleSidebar() } },
    { id: 'write', scope: 'editor', when: () => !homeActiveRef.current, run: () => { if (claimGlobalAction('view-edit')) switchViewMode('edit') } },
    { id: 'source', scope: 'editor', when: () => !homeActiveRef.current, run: () => { if (claimGlobalAction('view-split')) switchViewMode('split') } },
    { id: 'read', scope: 'editor', when: () => !homeActiveRef.current, run: () => { if (claimGlobalAction('view-preview')) switchViewMode('preview') } },
    {
      id: 'shortcuts',
      scope: 'global',
      allowInOverlay: true,
      when: () => !isConfirmDialogOpen() && (!isWorkspaceOverlayOpen() || shortcutsOpenRef.current),
      run: () => {
        if (!claimGlobalAction('open-shortcuts')) return
        setShortcutsOpen((v) => !v)
      }
    },
    {
      id: 'escapeFocus',
      scope: 'editor',
      when: () => focusMode && !document.activeElement?.matches('input, textarea'),
      run: () => {
        const sel = window.getSelection()
        if (sel && !sel.isCollapsed && document.activeElement?.closest('.mv-rich-prosemirror, .cm-content')) {
          sel.collapseToEnd()
          return
        }
        setFocusMode(false)
      }
    }
  ], !!vaultPath)

  const handleOpenPluginWithSelection = useCallback(
    (pluginId: string, text: string) => {
      if (pluginId === 'builtin.universal-box') {
        void window.api.openPluginWindow(pluginId, { handoff: {
          id: crypto.randomUUID(), sourcePluginId:'workspace', createdAt:Date.now(),
          kind:'universal-box-stash', itemKind:'text', text
        }}).then(ok => { if (!ok) toast({kind:'error', message:'请启用万能收纳盒'}) })
        return
      }
      handleOpenPlugin(pluginId, { initialText: text })
    },
    [handleOpenPlugin]
  )

  const handleInsertPluginOutputToNote = useCallback(
    (mdBlock: string, successMsg: string) => {
      const active = activeNoteRef.current
      if (!active || active.isDeleted) return false
      if (active.lockedContentRedacted || (active.isLocked && !lockStatusRef.current.sessionUnlocked)) {
        toast({ kind: 'info', message: '请先解锁当前笔记' })
        return false
      }
      if (active.noteKind === 'secret') {
        toast({ kind: 'info', message: '当前为专用密码文档，不能直接写入插件文本' })
        return false
      }
      if (editorHandleRef.current?.insertMarkdown(mdBlock)) {
        toast({ kind: 'success', message: successMsg })
        return true
      }
      commitFocusedNodeViewDraft()
      const curr = activeNoteRef.current
      if (!curr || curr.id !== active.id || curr.isDeleted || curr.lockedContentRedacted) return false
      const separator = curr.contentMd && !mdBlock.startsWith('\n') ? '\n\n' : ''
      handleChangeContent(`${curr.contentMd}${separator}${mdBlock}`)
      toast({ kind: 'success', message: successMsg })
      return true
    },
    [handleChangeContent, toast]
  )

  const pluginNoteId = activeNote && !activeNote.isDeleted && !activeNote.lockedContentRedacted &&
    activeNote.noteKind !== 'secret' &&
    (!activeNote.isLocked || lockStatus.sessionUnlocked) ? activeNote.id : null
  const pluginNoteTitle = pluginNoteId ? activeNote?.title : undefined
  const pluginNoteRevision = pluginNoteId ? activeNote?.revision : undefined
  const pluginNoteLocked = pluginNoteId ? Boolean(activeNote?.isLocked) : undefined
  useEffect(() => {
    window.api.setPluginNoteTarget(
      vaultPath,
      pluginNoteId,
      pluginNoteId
        ? { title: pluginNoteTitle, revision: pluginNoteRevision, isLocked: pluginNoteLocked }
        : undefined
    )
  }, [vaultPath, pluginNoteId, pluginNoteTitle, pluginNoteRevision, pluginNoteLocked])

  const appliedPluginInsertIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => window.api.onPluginNoteInsert((request) => {
    const {
      requestId,
      noteId,
      markdown,
      vaultPath: targetVault,
      expiresAt,
      mode,
      expectedRevision,
      expectedSelection,
      allowTargetFallback,
      sourceNoteTitle
    } = request
    const active = activeNoteRef.current
    if (appliedPluginInsertIdsRef.current.has(requestId)) {
      window.api.ackPluginNoteInsert(requestId, {
        status: 'duplicate',
        activeNoteId: active?.id ?? null,
        activeNoteTitle: active?.title ?? null,
        sourceNoteTitle: sourceNoteTitle ?? null
      })
      return
    }
    if (Date.now() >= expiresAt) {
      window.api.ackPluginNoteInsert(requestId, { status: 'unavailable' })
      return
    }
    if (!vaultPath || vaultPath !== targetVault) {
      window.api.ackPluginNoteInsert(requestId, {
        status: 'vault-changed',
        activeNoteId: active?.id ?? null,
        activeNoteTitle: active?.title ?? null,
        sourceNoteTitle: sourceNoteTitle ?? null
      })
      return
    }
    if (!active || active.isDeleted) {
      window.api.ackPluginNoteInsert(requestId, {
        status: 'no-note',
        sourceNoteTitle: sourceNoteTitle ?? null
      })
      return
    }
    if (active.lockedContentRedacted || (active.isLocked && !lockStatusRef.current.sessionUnlocked)) {
      window.api.ackPluginNoteInsert(requestId, {
        status: 'locked',
        activeNoteId: active.id,
        activeNoteTitle: active.title,
        sourceNoteTitle: sourceNoteTitle ?? null
      })
      return
    }
    if (active.id !== noteId) {
      window.api.ackPluginNoteInsert(requestId, {
        status: 'note-changed',
        activeNoteId: active.id,
        activeNoteTitle: active.title,
        sourceNoteTitle: sourceNoteTitle ?? null
      })
      return
    }
    if (!allowTargetFallback) {
      if (typeof expectedRevision === 'number' && active.revision !== expectedRevision) {
        window.api.ackPluginNoteInsert(requestId, {
          status: 'source-modified',
          activeNoteId: active.id,
          activeNoteTitle: active.title,
          sourceNoteTitle: sourceNoteTitle ?? null
        })
        return
      }
      if (mode === 'replace-selection' && typeof expectedSelection === 'string' && expectedSelection.length > 0) {
        const liveSelection = editorHandleRef.current?.getSelectedText() ?? ''
        if (liveSelection !== expectedSelection) {
          window.api.ackPluginNoteInsert(requestId, {
            status: 'source-modified',
            activeNoteId: active.id,
            activeNoteTitle: active.title,
            sourceNoteTitle: sourceNoteTitle ?? null
          })
          return
        }
      }
    }
    const successLabel = mode === 'replace-selection' && !allowTargetFallback ? '已替换所选内容' : '已插入当前笔记'
    const inserted = handleInsertPluginOutputToNote(markdown, successLabel)
    if (inserted) {
      appliedPluginInsertIdsRef.current.add(requestId)
      if (appliedPluginInsertIdsRef.current.size > 64) {
        const oldest = appliedPluginInsertIdsRef.current.values().next().value
        if (oldest !== undefined) appliedPluginInsertIdsRef.current.delete(oldest)
      }
    }
    window.api.ackPluginNoteInsert(requestId, {
      status: inserted ? 'inserted' : 'unavailable',
      activeNoteId: active.id,
      activeNoteTitle: active.title,
      sourceNoteTitle: sourceNoteTitle ?? null
    })
  }), [vaultPath, handleInsertPluginOutputToNote])

  useEffect(() => window.api.onScreenshotInsertMarkdown((md) => {
    const note = activeNoteRef.current
    if (!note || note.isDeleted) {
      toast({ kind: 'info', message: '请先打开一篇笔记后再插入' })
      return
    }
    if (note.lockedContentRedacted || (note.isLocked && !lockStatusRef.current.sessionUnlocked)) {
      toast({ kind: 'info', message: '请先解锁当前笔记' })
      return
    }
    handleInsertPluginOutputToNote(md, '已插入当前笔记')
  }), [handleInsertPluginOutputToNote, toast])

  useEffect(() => {
    if (!vaultPath || !referenceNoteId) {
      setFetchedReferenceNote(null)
      return
    }
    if (activeNote?.id === referenceNoteId) {
      return
    }
    let cancelled = false
    const syncRefNote = () => {
      void window.api
        .getNote(referenceNoteId)
        .then((loaded) => {
          if (cancelled) return
          if (!loaded || loaded.isDeleted || loaded.noteKind === 'secret') {
            setReferenceNoteId((cur) => (cur === referenceNoteId ? null : cur))
            setFetchedReferenceNote(null)
            return
          }
          setFetchedReferenceNote(loaded)
        })
        .catch(() => undefined)
    }
    syncRefNote()
    window.addEventListener('mv:notes-changed', syncRefNote)
    return () => {
      cancelled = true
      window.removeEventListener('mv:notes-changed', syncRefNote)
    }
  }, [vaultPath, referenceNoteId, activeNote?.id, lockStatus.sessionUnlocked])

  const effectiveReferenceNote = useMemo(() => {
    if (!referenceNoteId) return null
    if (activeNote && activeNote.id === referenceNoteId) return activeNote
    return fetchedReferenceNote && fetchedReferenceNote.id === referenceNoteId
      ? fetchedReferenceNote
      : null
  }, [referenceNoteId, activeNote, fetchedReferenceNote])

  const handleOpenNoteBeside = useCallback(
    (id: string) => {
      const summary =
        activeNoteRef.current?.id === id
          ? activeNoteRef.current
          : notesRef.current.find((n) => n.id === id)
      if (summary?.noteKind === 'secret') {
        toast({ kind: 'info', message: '专用密码文档不支持分屏对照' })
        return
      }
      if (summary?.isLocked && !lockStatusRef.current.sessionUnlocked) {
        toast({ kind: 'info', message: '该笔记已加锁，请先打开并解锁后再分屏对照' })
        return
      }
      if (!activeNoteRef.current || activeNoteRef.current.isDeleted) {
        void selectNote(id)
        return
      }
      preloadEditor(viewModeRef.current)
      setAiHubOpen(false)
      setMainView('editor')
      setReferenceNoteId(id)
    },
    [selectNote, setMainView, toast]
  )

  const handleCloseReferenceNote = useCallback(() => {
    setReferenceNoteId(null)
  }, [])

  const handleOpenReferenceInMain = useCallback(
    (id: string) => {
      setReferenceNoteId(null)
      void selectNote(id)
    },
    [selectNote]
  )

  const handleOpenSyncSettingsCb = useCallback((issue?: boolean) => openSettings('sync', Boolean(issue)), [openSettings])
  const handleOpenConflictsCb = useCallback(() => handleSelectNav({ type: 'conflicts' }), [handleSelectNav])
  const getNoteMenu = useCallback(
    (note: NoteSummary, anchor?: HTMLElement) => {
      const { id } = note
      return {
        note,
        context: {
          open: () => void selectNote(id),
          openBeside: note.noteKind !== 'secret' ? () => handleOpenNoteBeside(id) : undefined,
          createNote: () => void handleCreateNote(note.folderId ?? null),
          pin: () => handleTogglePin(note),
          favorite: () => handleToggleFavorite(note),
          toggleLock: () => handleToggleLockCb(note),
          toggleSecret: () => handleToggleSecretCb(note),
          relock: note.isLocked && lockStatusRef.current.sessionUnlocked ? handleRelockSessionCb : undefined,
          copyLink: () => void handleCopyWikiLink(note.title),
          copyFile: () => void handleCopyNoteFile(id),
          copyFileShortcut: 'Mod+C',
          pasteImport: () => void handlePasteFilesToFolder(note.folderId ?? null, undefined, { explicit: true }),
          locateInTree: () => handleLocateNoteInTree(id),
          duplicate: () => void handleDuplicateNote(id),
          saveTemplate: () => void handleSaveAsTemplate(id),
          move: anchor ? () => openMovePicker(note, anchor) : undefined,
          remind: () => handleSetNoteReminder(id),
          remove: () => void handleDeleteNoteWithUndo(id)
        }
      }
    },
    [
      selectNote,
      handleOpenNoteBeside,
      handleCreateNote,
      handleTogglePin,
      handleToggleFavorite,
      handleToggleLockCb,
      handleToggleSecretCb,
      handleRelockSessionCb,
      handleCopyWikiLink,
      handleCopyNoteFile,
      handlePasteFilesToFolder,
      handleLocateNoteInTree,
      handleDuplicateNote,
      handleSaveAsTemplate,
      openMovePicker,
      handleSetNoteReminder,
      handleDeleteNoteWithUndo
    ]
  )
  const getTabNoteMenuCb = useCallback(
    (id: string, anchor?: HTMLElement) => {
      const note = activeNoteRef.current?.id === id ? activeNoteRef.current : notesRef.current.find((item) => item.id === id)
      return note && !note.isDeleted ? getNoteMenu(note, anchor) : null
    },
    [getNoteMenu]
  )

  const statusControls = useMemo(
    () => (
      <div className="inline-flex min-w-0 items-center gap-1">
        <SyncStatusPill tooltipSide="bottom" status={syncStatus} onSyncNow={handleSyncNowCb} onResumeSync={handleResumeSync}
          onOpenSyncLogs={handleOpenSyncLogs} onOpenSyncSettings={handleOpenSyncSettingsCb}
          onOpenConflicts={handleOpenConflictsCb} />
      </div>
    ),
    [
      syncStatus,
      handleSyncNowCb,
      handleResumeSync,
      handleOpenSyncLogs,
      handleOpenSyncSettingsCb,
      handleOpenConflictsCb
    ]
  )

  const homeCurrentNote = useMemo(
    () =>
      activeNote && !activeNote.isDeleted
        ? { id: activeNote.id, title: activeNote.title }
        : null,
    [activeNote?.id, activeNote?.title, activeNote?.isDeleted]
  )

  const aiHubOpenRef = useRef(aiHubOpen)
  aiHubOpenRef.current = aiHubOpen

  const handleAskMyNotesFromHub = useCallback(
    (q: string) =>
      handleDispatchExternalAi({
        prompt: q,
        label: `问知识库：${q.slice(0, 24)}`,
        enableKb: true,
        capabilityId: 'kb.ask'
      }),
    [handleDispatchExternalAi]
  )
  const handleAiDailyReviewFromHub = useCallback(
    () => void handleAiDailySummary('review'),
    [handleAiDailySummary]
  )
  const handleAiWeeklyReportFromHub = useCallback(
    () => void handleAiDailySummary('weekly'),
    [handleAiDailySummary]
  )
  const handleEditPluginFromHub = useCallback(
    (id: string) =>
      void window.api.openPluginWindow('center', { initialText: `__ai_builder_edit__:${id}` }),
    []
  )
  const handleOpenAiBuilderFromHub = useCallback(
    (threadId?: string) =>
      void window.api.openPluginWindow('center', {
        initialText: threadId ? `__ai_builder_thread__:${threadId}` : '__ai_builder__'
      }),
    []
  )
  const handleExportPluginFromHubCb = useCallback(
    (id: string) => void handleExportPluginFromHub(id),
    [handleExportPluginFromHub]
  )

  const handleRetrySaveCb = useCallback(() => {
    void flushPendingSave()
  }, [flushPendingSave])

  const handleChangeActiveNoteFolderCb = useCallback(
    async (folderId: string | null) => {
      const curr = activeNoteRef.current
      if (curr) {
        await handleMoveNoteToFolder(curr.id, folderId)
      }
    },
    [handleMoveNoteToFolder]
  )

  const handleCopyWikiLinkCb = useCallback(
    (title: string) => {
      void handleCopyWikiLink(title)
    },
    [handleCopyWikiLink]
  )

  const handleAddTagFromEditorCb = useCallback(
    async (noteId: string, tagName: string) => {
      if (!(await flushPendingSave())) {
        return
      }
      await window.api.createAndAttachTag(noteId, tagName)
      const fresh = await window.api.getNote(noteId)
      if (fresh && activeNoteRef.current?.id === noteId) {
        setActiveNote(fresh)
      }
      await refreshVaultLists()
    },
    [flushPendingSave, setActiveNote, refreshVaultLists]
  )

  const handleRemoveTagFromEditorCb = useCallback(
    async (noteId: string, tagId: string) => {
      if (!(await flushPendingSave())) {
        return
      }
      await window.api.detachTag(noteId, tagId)
      const fresh = await window.api.getNote(noteId)
      if (fresh && activeNoteRef.current?.id === noteId) {
        setActiveNote(fresh)
      }
      await refreshVaultLists()
    },
    [flushPendingSave, setActiveNote, refreshVaultLists]
  )

  const handleOpenConflictCompareCb = useCallback((copyId: string) => {
    setConflictCopyId(copyId)
  }, [])

  const handleResolveConflictFromEditorCb = useCallback(
    async (noteId: string, action: 'keep_as_normal' | 'delete') => {
      if (!(await flushPendingSave())) {
        return
      }
      await window.api.resolveConflictCopy(noteId, action)
      await refreshVaultLists()
      if (action === 'delete') {
        setOpenTabs((prev) => prev.filter((t) => t.id !== noteId))
        setPinnedTabs((prev) => prev.filter((id) => id !== noteId))
        setNavHistory((prev) => {
          const stack = prev.stack.filter((id) => id !== noteId)
          return { stack, index: Math.min(prev.index, stack.length - 1) }
        })
        setPref('recentNotes', getPref('recentNotes').filter((id) => id !== noteId))
        if (activeNoteRef.current?.id === noteId) {
          setActiveNote(null)
        }
      } else {
        const fresh = await window.api.getNote(noteId)
        if (activeNoteRef.current?.id === noteId) {
          setActiveNote(fresh)
        }
      }
      toast({
        kind: 'success',
        message: action === 'delete' ? '已删除冲突副本' : '已保留为独立笔记'
      })
    },
    [flushPendingSave, refreshVaultLists, setActiveNote, toast]
  )

  const handleOpenWikiLinkFromEditorCb = useCallback(
    (title: string) =>
      createAndOpen({
        wikiTitle: title,
        folderId: activeNoteRef.current?.folderId ?? getCurrentTargetFolderId()
      }),
    [createAndOpen, getCurrentTargetFolderId]
  )

  const handleNavigateReferenceWikiLink = useCallback(
    (rawTarget: string, openInMain: boolean) => {
      if (openInMain) {
        void handleOpenWikiLinkFromEditorCb(rawTarget)
        return
      }
      const targetTitle = rawTarget.split('#')[0].split('|')[0].trim()
      if (!targetTitle) return
      const matched = notesRef.current.find(
        (n) =>
          !n.isDeleted &&
          n.noteKind !== 'secret' &&
          n.title.trim().toLowerCase() === targetTitle.toLowerCase()
      )
      if (matched) {
        handleOpenNoteBeside(matched.id)
      } else {
        void handleOpenWikiLinkFromEditorCb(rawTarget)
      }
    },
    [handleOpenNoteBeside, handleOpenWikiLinkFromEditorCb]
  )

  const handleOpenHistoryCb = useCallback(() => {
    void flushPendingSave().then((saved) => {
      if (saved) {
        setHistoryOpen(true)
      }
    })
  }, [flushPendingSave])

  const handleExportNoteCb = useCallback(
    (fmt: 'md' | 'md_zip' | 'docx' | 'html' | 'encrypted_html' | 'pdf' | 'txt' | 'csv') => {
      void handleExportNote(fmt)
    },
    [handleExportNote]
  )

  const handleExportVaultZipCb = useCallback(() => {
    void handleExportVaultZip()
  }, [handleExportVaultZip])

  const handleExportSqliteBackupCb = useCallback(async () => {
    if (!(await flushPendingSave())) {
      return
    }
    const res = await window.api.exportSqliteBackup()
    if (res) {
      toast({
        kind: 'success',
        message: 'SQLite 备份已导出',
        action: {
          label: platformRef.current === 'darwin' ? '在访达中显示' : '打开所在文件夹',
          onClick: () => void window.api.showItemInFolder(res.filePath)
        }
      })
    }
  }, [flushPendingSave, toast])

  const isMacPlatform = appConfig?.platform === 'darwin'
  const canGoBack = navHistory.index > 0
  const canGoForward = navHistory.index >= 0 && navHistory.index < navHistory.stack.length - 1
  const optimisticSelectedNoteId = pendingNoteId ?? activeNote?.id ?? null
  const activeTabNoteId = optimisticSelectedNoteId
  const tabsDirty = saving || saveFailed
  const showDocumentZoom = !focusMode && Boolean(
    activeNote && !(activeNote.isLocked && (activeNote.lockedContentRedacted || !lockStatus.sessionUnlocked))
  )

  const noteTabsBar = useMemo(
    () => (
      <NoteTabsBar
        tabs={openTabs}
        dirty={tabsDirty}
        onReorder={handleReorderTabs}
        onTogglePinned={handleTogglePinnedTab}
        activeNoteId={activeTabNoteId}
        isMac={isMacPlatform}
        listVisible={sidebarOpen}
        onToggleList={toggleSidebar}
        onOpenGlobalSearch={handleOpenGlobalSearch}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onSelectTab={handleSelectNoteCb}
        onCloseTab={handleCloseTab}
        onCloseOtherTabs={handleCloseOtherTabs}
        onCloseRightTabs={handleCloseRightTabs}
        onCloseAllTabs={handleCloseAllTabs}
        onCreateNote={handleCreateNoteCb}
        rightSlot={
          <>
            {statusControls}
            {showDocumentZoom && (
              <ContentZoomControls
                label="笔记内容缩放"
                preference="docZoom"
                onBeforeChange={() => editorHandleRef.current?.captureScrollRatio()}
              />
            )}
            <MainWindowMaximizeButton />
          </>
        }
        getNoteMenu={getTabNoteMenuCb}
        onCopyNoteFile={handleCopyNoteFile}
        onGoBack={handleNavBack}
        onGoForward={handleNavForward}
      />
    ),
    [
      openTabs,
      tabsDirty,
      handleReorderTabs,
      handleTogglePinnedTab,
      activeTabNoteId,
      isMacPlatform,
      sidebarOpen,
      toggleSidebar,
      handleOpenGlobalSearch,
      canGoBack,
      canGoForward,
      handleSelectNoteCb,
      handleCloseTab,
      handleCloseOtherTabs,
      handleCloseRightTabs,
      handleCloseAllTabs,
      handleCreateNoteCb,
      statusControls,
      showDocumentZoom,
      getTabNoteMenuCb,
      handleCopyNoteFile,
      handleNavBack,
      handleNavForward
    ]
  )

  if (configError) throw configError
  if (!appConfig) {
    return null
  }

  const isMac = appConfig.platform === 'darwin'

  const helpGuide = (
    <LazyPresence open={helpOpen}>
      <FeatureBoundary>
        <HelpGuideModal
          open={helpOpen}
          initialTab={helpTab}
          isMac={isMac}
          plugins={plugins}
          hasActiveNote={Boolean(
            activeNote &&
              !activeNote.isDeleted &&
              activeNote.noteKind !== 'secret' &&
              !(activeNote.isLocked && (activeNote.lockedContentRedacted || !lockStatus.sessionUnlocked))
          )}
          onClose={handleCloseHelp}
          onOpenPlugin={handleLaunchPluginFromHome}
          onOpenPluginCenter={handleOpenStandalonePluginCenter}
          onOpenCreatePlugin={handleOpenCreatePlugin}
          onOpenSettings={appConfig.currentVaultPath ? handleOpenWorkbenchSettings : undefined}
          onInsertExample={(snippet) => {
            commitFocusedNodeViewDraft()
            const curr = activeNoteRef.current
            if (!curr || curr.isDeleted) return
            if (curr.noteKind === 'secret') {
              toast({ kind: 'info', message: '当前为专用密码文档，不能插入 Markdown 示例' })
              return
            }
            if (curr.isLocked && (curr.lockedContentRedacted || !lockStatusRef.current.sessionUnlocked)) {
              toast({ kind: 'info', message: '请先解锁当前笔记' })
              return
            }
            handleChangeContent(`${curr.contentMd}${snippet}`)
            toast({ kind: 'success', message: '已插入语法示例' })
          }}
        />
      </FeatureBoundary>
    </LazyPresence>
  )

  if (!appConfig.currentVaultPath) {
    return (
      <FeatureBoundary fallback={<LaunchLoadingOverlay subtitle="正在加载欢迎页…" />}>
        <BootSplashReady ready={pluginsLoaded} isPreparing={isPageGuidePreparing} />
        <WelcomeScreen
          recentVaults={appConfig.recentVaults}
          plugins={plugins}
          pluginsLoading={!pluginsLoaded}
          pluginActions={pluginActions}
          onOpenPlugin={handleLaunchPluginFromHome}
          onOpenPluginCenter={handleOpenStandalonePluginCenter}
          onOpenGuide={handleOpenPluginGuide}
          onOpenShortcuts={handleOpenShortcutGuide}
          isMac={isMac}
          onVaultOpened={async () => {
            runMemoryTrimHandlers()
            const fresh = await window.api.getAppConfig()
            setAppConfig(fresh)
            setActiveNote(null)
            setSelection({ type: 'tree' })
          }}
        />
        {helpGuide}
      </FeatureBoundary>
    )
  }

  const handleGlobalDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setGlobalDragOver(false)
    if (e.dataTransfer.getData('application/x-markvault-note')) return
    const files = Array.from(e.dataTransfer.files).filter((f) => !f.type.startsWith('image/'))
    if (files.length === 0) return
    const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) {
      const bundlePaths = paths.filter((p) => /\.(?:mvext|mvplugin)\.json$/i.test(p))
      const notePaths = paths.filter((p) => !/\.(?:mvext|mvplugin)\.json$/i.test(p))
      for (const bp of bundlePaths) {
        try {
          const res = await window.api.installPluginFromFile(bp)
          setPlugins(res.plugins)
          toast({ kind: 'success', message: `已安装扩展「${res.installed.manifest.name}」` })
        } catch (err) {
          toast({
            kind: 'error',
            message: `插件包安装失败：${err instanceof Error ? err.message : String(err)}`
          })
        }
      }
      if (notePaths.length > 0) {
        try {
          const res = await window.api.importDroppedPaths(notePaths, getCurrentTargetFolderId())
          await handleImportResult(res)
        } catch {
          // ImportProgressCard displays the error state from main process
        }
      }
    }
  }

  const isHydratingStartup = Boolean(
    vaultPath &&
      startupHydratedVault !== vaultPath &&
      !userNavigatedWorkspace.current &&
      !activeNote &&
      startupView.current !== 'home'
  )
  const showAiHubLayer = aiHubOpen && !isHydratingStartup
  const showHomeLayer = !aiHubOpen && homeActive && !isHydratingStartup
  const showEditorLayer = !aiHubOpen && !homeActive

  return (
    <div
      onDragEnter={(e) => {
        if (
          Array.from(e.dataTransfer.items).some(
            (i) => i.kind === 'file' && !i.type.startsWith('image/')
          )
        ) {
          e.preventDefault()
          dragDepthRef.current++
          setGlobalDragOver(true)
        }
      }}
      onDragOver={(e) => {
        if (
          Array.from(e.dataTransfer.items).some(
            (i) => i.kind === 'file' && !i.type.startsWith('image/')
          )
        ) {
          e.preventDefault()
        }
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setGlobalDragOver(false)
      }}
      onDrop={(e) => void handleGlobalDrop(e)}
      data-focus={focusMode}
      data-home={homeActive && !aiHubOpen}
      className="mv-workspace h-full w-full flex flex-col relative overflow-hidden"
    >
      <div className="mv-workspace-body flex flex-1 min-h-0 min-w-0 relative overflow-hidden">
        <UnifiedSidebar
          width={sidebarWidth}
          narrowWidth={sidebarNarrowWidth}
          visible={listVisible}
          dragging={draggingSidebar}
          onToggleList={toggleSidebar}
          onOpenGlobalSearch={handleOpenGlobalSearch}
          onResizeStart={beginSidebarResize}
          onResizeStep={handleSidebarResizeStep}
          isMac={isMac}
          title={activeListTitle}
          folders={folders}
          tags={tags}
          notes={notes}
          homeActive={homeActive && !aiHubOpen}
          onOpenHome={handleOpenHome}
          aiHubActive={aiHubOpen}
          onOpenAiHub={handleOpenAiHubOverview}
          notesLoading={notesLoading}
          loadedSelection={loadedSelection}
          loadedFilter={loadedFilter}
          isScopePending={isScopePending}
          onBatchNotes={handleBatchNotes}
          onManageTags={openTagManager}
          stats={stats}
          selection={selection}
          selectedNoteId={optimisticSelectedNoteId}
          filterText={filterText}
          sortBy={sortBy}
          sortDir={sortDir}
          emptyingTrash={emptyingTrash}
          onSelectNav={handleSelectNav}
          onFilterTextChange={setFilterText}
          onCommitFilterNow={commitFilterNow}
          onSortByChange={setSortBy}
          onReorderNotes={handleReorderNotes}
          onReorderFolders={handleReorderFolders}
          onSortFoldersByName={handleSortFoldersByName}
          onSelectNote={handleSelectListNote}
          onOpenNoteBeside={handleOpenNoteBeside}
          onFocusEditor={handleFocusEditor}
          onCreateNote={handleCreateNoteCb}
          onCreateSecretNote={handleCreateSecretNoteCb}
          onOpenTemplates={handleOpenTemplates}
          onImportFiles={handleImportAnyCb}
          onImportFolder={handleImportFolderCb}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onMoveFolder={handleMoveFolder}
          onDeleteFolder={handleDeleteFolder}
          onExportFolderZip={handleExportFolderZip}
          onRenameNote={handleRenameNoteFromSidebar}
          onLocateNoteInTree={handleLocateNoteInTree}
          locateNoteRequest={locateNoteRequest}
          onRenameTag={handleRenameTag}
          onDeleteTag={handleDeleteTag}
          onTogglePin={handleTogglePin}
          onToggleFavorite={handleToggleFavorite}
          onToggleLock={handleToggleLockCb}
          onToggleSecret={handleToggleSecretCb}
          onDuplicateNote={handleDuplicateNote}
          onCopyNoteFile={handleCopyNoteFile}
          onCopyNoteFiles={handleCopyNoteFiles}
          onCopyFolderFiles={handleCopyFolderFiles}
          onCopyWikiLink={handleCopyWikiLinkFromSidebar}
          onSaveAsTemplate={handleSaveAsTemplate}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onMoveNotePicker={openMovePicker}
          onSetNoteReminder={handleSetNoteReminder}
          onDropFilesToFolder={handleDropFilesToFolder}
          onPasteFilesToFolder={handlePasteFilesToFolder}
          onDeleteNote={handleDeleteNoteFromSidebar}
          onRestoreNote={handleRestoreNote}
          onEmptyTrash={handleEmptyTrash}
          onSwitchVault={handleSwitchVault}
          onOpenVaultInOs={handleOpenVaultInOs}
          dueReminderCount={reminderBadge.dueCount}
          pendingReminderCount={reminderBadge.pendingCount}
          onOpenDailyNote={handleOpenDailyNoteCb}
          onOpenDailyHub={handleOpenDailyHub}
          plugins={plugins}
          onOpenPluginCenter={handleOpenPluginCenter}
          onOpenPlugin={handleOpenPlugin}
          onOpenSettings={handleOpenSettings}
        />

        {/* Keep both pages mounted so switching preserves their scroll positions. */}
        <div className="relative min-w-0 h-full flex-1 overflow-hidden bg-window">
          <div
            className="mv-stage-layer"
            data-active={showHomeLayer ? 'true' : 'false'}
            aria-hidden={!showHomeLayer}
            inert={!showHomeLayer}
          >
            <HomeDashboard
              key={vaultPath}
              active={showHomeLayer}
              vaultPath={vaultPath!}
              listVisible={listVisible}
              folders={folders}
              tags={tags}
              currentNote={homeCurrentNote}
              isMac={isMac}
              onToggleList={toggleSidebar}
              onSearch={handleOpenGlobalSearch}
              onCreateNote={handleCreateNoteCb}
              onOpenDaily={handleOpenDailyNoteCb}
              onOpenNote={handleSelectNoteCb}
              getNoteMenu={getNoteMenu}
              onNavigate={handleSelectNav}
              onManageTags={openTagManager}
              onOpenTemplates={handleOpenTemplates}
              onImportFiles={handleImportAnyCb}
              onImportFolder={handleImportFolderCb}
              onImportZip={handleImportZipFolderCb}
              onToggleWidget={handleToggleWidget}
              onTasks={handleOpenTasks}
              onInsights={handleOpenInsightsDefault}
              onReminders={handleOpenDailyHub}
              beforeWrite={flushPendingSave}
              onChanged={handleHomeChanged}
              onOpenAi={handleOpenAiPanel}
              plugins={plugins}
              pluginsLoading={!pluginsLoaded}
              pluginActions={pluginActions}
              onOpenPlugin={handleLaunchPluginFromHome}
              onOpenPluginCenter={handleOpenStandalonePluginCenter}
              onOpenGuide={handleOpenPluginGuide}
              onOpenShortcuts={handleOpenShortcutGuide}
              onOpenSettings={handleOpenWorkbenchSettings}
              statusControls={statusControls}
            />
          </div>
          <div
            className="mv-stage-layer"
            data-active={showAiHubLayer ? 'true' : 'false'}
            aria-hidden={!showAiHubLayer}
            inert={!showAiHubLayer}
          >
            {(aiHubOpen || aiHubEverOpened) && (
              <React.Suspense fallback={<LaunchLoadingOverlay title="正在打开 AI 中心" subtitle="" compact />}>
                <AiHubPage
                  active={showAiHubLayer}
                  initialTab={aiHubTab}
                  tabSeq={aiHubTabSeq}
                  isMac={isMac}
                  plugins={plugins}
                  onOpenNoteWithAi={handleOpenNoteWithAi}
                  onOpenAiSidebar={handleOpenAiPanel}
                  onAskMyNotes={handleAskMyNotesFromHub}
                  onAiDailyReview={handleAiDailyReviewFromHub}
                  onAiWeeklyReport={handleAiWeeklyReportFromHub}
                  onOpenPlugin={handleLaunchPluginFromHub}
                  onEditPlugin={handleEditPluginFromHub}
                  onOpenAiBuilder={handleOpenAiBuilderFromHub}
                  onOpenAiSettings={handleOpenAiSettings}
                  onExportPlugin={handleExportPluginFromHubCb}
                  onToast={handleToastCb}
                />
              </React.Suspense>
            )}
          </div>
          <div
            className="mv-stage-layer"
            data-active={showEditorLayer ? 'true' : 'false'}
            aria-hidden={!showEditorLayer}
            inert={!showEditorLayer}
          >
        <MarkdownEditor
          workspaceVisible={showEditorLayer}
          emptyView={isHydratingStartup ? <LaunchLoadingOverlay title="正在打开笔记" subtitle="" compact /> : undefined}
          focusMode={focusMode}
          onToggleFocus={toggleFocusMode}
          syncControl={statusControls}
          note={activeNote}
          folders={folders}
          allTags={tags}
          backlinks={backlinks}
          saving={saving}
          saveFailed={saveFailed}
          onRetrySave={handleRetrySaveCb}
          isDark={isDark}
          sidebarCollapsed={!sidebarOpen}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onToggleSidebar={toggleSidebar}
          onDirty={markDirty}
          onClean={markClean}
          onChangeTitle={handleChangeTitle}
          onChangeContent={handleChangeContent}
          onChangeFolder={handleChangeActiveNoteFolderCb}
          onMoveNotePicker={openMovePicker}
          onTogglePin={handleTogglePin}
          onToggleFavorite={handleToggleFavorite}
          lockStatus={lockStatus}
          onUnlockNotes={handleUnlockNotes}
          onToggleLock={handleToggleLockCb}
          onToggleSecret={handleToggleSecretCb}
          onRelockSession={handleRelockSessionCb}
          onDuplicateNote={handleDuplicateNote}
          onSaveAsTemplate={handleSaveAsTemplate}
          onExtractToNewNote={handleExtractToNewNote}
          onOpenNoteReminder={handleOpenNoteReminder}
          onDeleteNote={handleDeleteNoteWithUndo}
          onSelectTag={handleSelectTagFromEditor}
          onCopyWikiLink={handleCopyWikiLinkCb}
          onCopyNoteFile={handleCopyNoteFile}
          onLocateNoteInTree={handleLocateNoteInTree}
          tabsBar={noteTabsBar}
          onAddTag={handleAddTagFromEditorCb}
          onRemoveTag={handleRemoveTagFromEditorCb}
          onOpenConflictCompare={handleOpenConflictCompareCb}
          onResolveConflict={handleResolveConflictFromEditorCb}
          onRestoreNote={handleRestoreNote}
          onOpenWikiLink={handleOpenWikiLinkFromEditorCb}
          onOpenHistory={handleOpenHistoryCb}
          onCreateNote={handleCreateNoteCb}
          onOpenTemplates={handleOpenTemplates}
          onExportNote={handleExportNoteCb}
          onExportVaultZip={handleExportVaultZipCb}
          onExportSqliteBackup={handleExportSqliteBackupCb}
          onSelectNote={handleSelectNoteCb}
          onToast={handleToastCb}
          showAiPanel={aiPanelOpen}
          onToggleAiPanel={handleToggleAiPanel}
          plugins={plugins}
          onOpenPlugin={handleOpenPlugin}
          onOpenPluginWithSelection={handleOpenPluginWithSelection}
          onOpenPluginCenter={handleOpenPluginCenter}
          onInstallPluginFromFile={handleInstallPluginFromFileCb}
          editorHandleRef={editorHandleRef}
          onOpenAiPanel={handleOpenAiPanel}
          onOpenAiSettings={handleOpenAiSettings}
          onOpenNotificationSettings={handleOpenNotificationSettings}
          onCreateNoteFromAi={handleCreateNoteFromAi}
          requestedAiConversation={requestedAiConversation}
          onConsumeRequestedAiConversation={consumeRequestedAiConvCb}
          pluginAiHandoff={pluginAiHandoff}
          onClearPluginAiHandoff={handleClearPluginAiHandoff}
          externalAiPromptRequest={externalAiPromptRequest}
          onClearExternalAiPromptRequest={handleClearExternalAiPromptRequest}
          focusTrigger={editorFocusTrigger}
          titleFocusTrigger={titleFocusTrigger}
          pendingHeadingJump={pendingHeadingJump}
          onConsumeHeadingJump={consumeHeadingJumpCb}
          referenceNote={effectiveReferenceNote}
          onCloseReferenceNote={handleCloseReferenceNote}
          onOpenReferenceInMain={handleOpenReferenceInMain}
          onNavigateReferenceWikiLink={handleNavigateReferenceWikiLink}
        />
          </div>
        </div>
      </div>

      {focusMode && focusHint && <div role="status" className="pointer-events-none fixed top-20 left-1/2 -translate-x-1/2 z-toast rounded-lg bg-hud px-3 py-2 text-footnote text-hud-text shadow-popover mv-animate-in">已进入专注模式 · Esc 退出 · 鼠标移到顶部显示工具栏</div>}
      <Popover label="移动到文件夹" open={!!movePicker} anchorEl={movePicker?.anchor} widthClass="w-60" onClose={() => setMovePicker(null)}>
        {activeMovePicker && (() => {
          const q = moveQuery.trim().toLowerCase()
          const showRoot = !q || '根目录'.includes(q)
          const matchedFolders = q
            ? moveFolderOptions.filter(({ pathLabel }) => pathLabel.toLowerCase().includes(q))
            : moveFolderOptions
          return (
            <>
              <div className="p-1">
                <SearchField
                  aria-label="搜索文件夹"
                  placeholder="搜索文件夹"
                  value={moveQuery}
                  onValueChange={setMoveQuery}
                  controlSize="sm"
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      if (showRoot) {
                        e.preventDefault()
                        setMovePicker(null)
                        void handleMoveNoteToFolder(activeMovePicker.note.id, null)
                      } else if (matchedFolders.length > 0) {
                        e.preventDefault()
                        setMovePicker(null)
                        void handleMoveNoteToFolder(activeMovePicker.note.id, matchedFolders[0].folder.id)
                      }
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      const first = e.currentTarget.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>(
                        'button[role="menuitem"]:not(:disabled)'
                      )
                      first?.focus()
                    }
                  }}
                />
              </div>
              {showRoot && (
                <MenuItem
                  label="根目录"
                  checked={!activeMovePicker.note.folderId}
                  onSelect={() => {
                    void handleMoveNoteToFolder(activeMovePicker.note.id, null)
                  }}
                />
              )}
              {matchedFolders.map(({ folder, pathLabel }) => (
                <MenuItem
                  key={folder.id}
                  label={pathLabel}
                  checked={activeMovePicker.note.folderId === folder.id}
                  onSelect={() => {
                    void handleMoveNoteToFolder(activeMovePicker.note.id, folder.id)
                  }}
                />
              ))}
              {!showRoot && matchedFolders.length === 0 && (
                <div className="px-2.5 py-3 text-center text-caption text-tertiary">没有匹配的文件夹</div>
              )}
            </>
          )
        })()}
      </Popover>

      <LazyPresence open={searchOpen}>
        <QuickSearchModal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          folders={folders}
          tags={tags}
          onSelectTag={handleSelectTagFromEditor}
          onSelectFolder={(id) => handleSelectNav({ type: 'folder', folderId: id })}
          folderNameById={folderNameById}
          commands={paletteCommands}
          onCreateNoteWithTitle={(title) => void handleCreateNoteWithTitle(title)}
          onAskAi={aiConfigured ? (question) =>
            handleDispatchExternalAi({
              prompt: question,
              label: `问知识库：${question.slice(0, 24)}`,
              enableKb: true,
              capabilityId: 'kb.ask'
            })
          : undefined}
          onSelectNote={(id, newTab) => {
            if (selectionRef.current.type === 'trash' || selectionRef.current.type === 'conflicts') {
              setSelection({ type: 'tree' })
            }
            setFilterText('')
            void (newTab ? selectNote(id) : selectNoteInCurrentTab(id)).then(() => {
              handleFocusEditor()
            })
          }}
        />
      </LazyPresence>

      <LazyPresence open={templatesOpen}>
        <FeatureBoundary>
          <TemplateModal
            open={templatesOpen}
            onClose={() => setTemplatesOpen(false)}
            onSelectTemplate={(tpl) => void handleCreateFromTemplate(tpl)}
            canInsertToCurrent={Boolean(activeNote && !activeNote.isDeleted)}
            onInsertTemplate={(tpl) => void handleInsertTemplateToCurrent(tpl)}
          />
        </FeatureBoundary>
      </LazyPresence>

      <LazyPresence open={tagManagerOpen}>
        <FeatureBoundary>
          <TagManagerSheet open={tagManagerOpen} tags={tags} onClose={() => setTagManagerOpen(false)}
            onSelect={(id) => {
              setTagManagerOpen(false)
              handleSelectTagFromEditor(id)
            }} onRename={handleRenameTag} onDelete={handleDeleteTags} />
        </FeatureBoundary>
      </LazyPresence>
      <LazyPresence open={shortcutsOpen}>
        <FeatureBoundary>
          <ShortcutSheet
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
            onHelp={() => {
              setShortcutsOpen(false)
              handleOpenHelp()
            }}
            onOpenSettings={
              vaultPath
                ? () => {
                    setShortcutsOpen(false)
                    openSettings('shortcuts', false, false)
                  }
                : undefined
            }
          />
        </FeatureBoundary>
      </LazyPresence>
      {helpGuide}

      <LazyPresence open={historyOpen}>
        <FeatureBoundary>
          <VersionHistoryModal
            open={historyOpen}
            noteId={activeNote?.id ?? null}
            noteTitle={activeNote?.title ?? ''}
            currentContentMd={activeNote?.contentMd ?? ''}
            onBeforeSnapshot={flushPendingSave}
            onClose={() => setHistoryOpen(false)}
            onRestored={async (nid) => {
              const loaded = await window.api.getNote(nid)
              if (activeNoteRef.current?.id === nid) setActiveNote(loaded)
              await refreshVaultLists()
            }}
            onToast={handleToastCb}
          />
        </FeatureBoundary>
      </LazyPresence>

      <LazyPresence open={Boolean(conflictCopyId)}>
        <FeatureBoundary>
          <ConflictResolveSheet
            open={Boolean(conflictCopyId)}
            copyId={conflictCopyId}
            onClose={() => setConflictCopyId(null)}
            onResolved={async (nextNote, resolution) => {
              const removedCopyId = resolution === 'keep_original' || resolution === 'use_copy' ? conflictCopyId : null
              if (removedCopyId) {
                setOpenTabs((prev) => prev.filter((t) => t.id !== removedCopyId))
                setPinnedTabs((prev) => prev.filter((id) => id !== removedCopyId))
                setNavHistory((prev) => {
                  const stack = prev.stack.filter((id) => id !== removedCopyId)
                  return { stack, index: Math.min(prev.index, stack.length - 1) }
                })
                setPref('recentNotes', getPref('recentNotes').filter((id) => id !== removedCopyId))
              }
              setActiveNote(nextNote)
              await refreshVaultLists()
              const label =
                resolution === 'keep_original'
                  ? '已保留原笔记'
                  : resolution === 'use_copy'
                    ? '已用冲突副本更新原笔记'
                    : '已保留两份笔记'
              toast({ kind: 'success', message: label })
            }}
          />
        </FeatureBoundary>
      </LazyPresence>

      <EncryptedHtmlExportDialog
        open={encryptedExportOpen}
        noteTitle={activeNote?.title ?? ''}
        submitting={encryptedExportBusy}
        onClose={() => setEncryptedExportOpen(false)}
        onConfirm={handleConfirmEncryptedExport}
      />

      <LazyPresence open={dailyHubOpen}>
        <FeatureBoundary>
          <DailyHubModal
            open={dailyHubOpen}
            activeNoteId={activeNote?.id ?? null}
            activeNoteTitle={activeNote?.title ?? ''}
            defaultLinkNote={dailyHubLinkCurrent}
            initialTitle={dailyHubPrefillTitle}
            onClose={() => {
              setDailyHubOpen(false)
              setDailyHubLinkCurrent(false)
              setDailyHubPrefillTitle('')
            }}
            onOpenNote={handleSelectNoteCb}
            onOpenDailyNote={handleOpenDailyNoteCb}
            aiConfigured={aiConfigured}
            onAiDailyReview={() => void handleAiDailySummary('review')}
            onAiWeeklyReport={() => void handleAiDailySummary('weekly')}
            onToast={handleToastCb}
          />
        </FeatureBoundary>
      </LazyPresence>

      <LazyPresence open={visualCenterOpen}>
        <FeatureBoundary>
          <VisualManagementModal
            open={visualCenterOpen}
            initialTab={visualCenterTab}
            isMac={isMac}
            folders={folders}
            tags={tags}
            notes={notes}
            plugins={plugins}
            syncStatus={syncStatus}
            onClose={() => setVisualCenterOpen(false)}
            onOpenNote={(id) => {
              if (
                selectionRef.current.type === 'trash' ||
                selectionRef.current.type === 'conflicts'
              ) {
                setSelection({ type: 'tree' })
              }
              void selectNote(id)
            }}
            onSelectFolder={(folderId) => {
              handleSelectNav(folderId ? { type: 'folder', folderId } : { type: 'tree' })
            }}
            onSelectTag={(tagId) => {
              handleSelectNav({ type: 'tag', tagId })
            }}
            onOpenPlugin={handleOpenPlugin}
            onTogglePluginEnabled={handleTogglePluginEnabled}
            onTogglePluginPinned={handleTogglePluginPinned}
            onOpenPluginCenter={handleOpenPluginCenter}
            onSyncNow={handleSyncNow}
            onPauseSync={async () => {
              await window.api.pauseSync()
              toast({ kind: 'info', message: '同步已暂停' })
            }}
            onResumeSync={async () => {
              await window.api.resumeSync()
              toast({ kind: 'info', message: '同步已恢复' })
            }}
            onOpenSettings={openSettings}
            onOpenVaultInOs={handleOpenVaultInOs}
            onStatsRefresh={refreshMetadata}
            onToast={handleToastCb}
          />
        </FeatureBoundary>
      </LazyPresence>

      <LazyPresence open={insightsOpen}>
        <FeatureBoundary>
          <VaultInsightsModal
            open={insightsOpen}
            initialTab={insightsTab}
            onClose={() => setInsightsOpen(false)}
            onOpenNote={(id) => {
              if (
                selectionRef.current.type === 'trash' ||
                selectionRef.current.type === 'conflicts'
              ) {
                setSelection({ type: 'tree' })
              }
              void selectNote(id)
            }}
            onSelectTag={(tagId) => handleSelectNav({ type: 'tag', tagId })}
            onToast={handleToastCb}
          />
        </FeatureBoundary>
      </LazyPresence>

      <LazyPresence open={settingsOpen}>
        <FeatureBoundary>
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsTab}
            hasPendingUpdate={hasPendingUpdate}
            toolActions={{
              openManagement: () => handleOpenVisualCenter('storage'),
              capture: plugins.some((plugin) => plugin.enabled && plugin.manifest.id === 'builtin.screenshot-pin')
                ? () => handleOpenPlugin('builtin.screenshot-pin') : undefined,
              openCaptures: () => handleOpenPlugin('builtin.screenshot-pin:manager'),
              openRecentPlugin: () => handleOpenPlugin('__last__'),
              toggleWidget: handleToggleWidget,
              openTasks: handleOpenTasks,
              openInsights: handleOpenInsightsDefault,
              openTemplates: handleOpenTemplates,
              importFiles: handleImportAnyCb,
              importFolder: handleImportFolderCb,
              importZip: handleImportZipFolderCb,
              openHelp: handleOpenHelp
            }}
            highlightSyncIssue={highlightSyncIssue}
            expandSyncLogs={expandSyncLogs}
            appConfig={appConfig}
            syncStatus={syncStatus}
            lockStatus={lockStatus}
            onOpenLockModal={handleOpenLockModalCb}
            onRelockSession={handleRelockSessionCb}
            onOpenAiHub={handleOpenAiHub}
            onClose={() => {
              setSettingsOpen(false)
              setHighlightSyncIssue(false)
              setExpandSyncLogs(false)
            }}
            onAppConfigUpdated={setAppConfig}
            onSyncNow={handleSyncNow}
            onPauseSync={async () => {
              await window.api.pauseSync()
              toast({ kind: 'info', message: '同步已暂停' })
            }}
            onResumeSync={async () => {
              await window.api.resumeSync()
              toast({ kind: 'info', message: '同步已恢复' })
            }}
            onStatsRefresh={refreshMetadata}
            onToast={handleToastCb}
          />
        </FeatureBoundary>
      </LazyPresence>

      <ImportProgressCard
        progress={importProgress}
        onDismiss={handleDismissImportProgress}
      />

      <LazyPresence open={lockModalState.open}>
        <NoteLockPasswordModal
          open={lockModalState.open}
          mode={lockModalState.mode}
          currentHint={lockStatus.hint}
          lockedNoteCount={lockStatus.lockedNoteCount}
          onClose={() => setLockModalState((s) => ({ ...s, open: false, pendingNoteId: null }))}
          onSetup={async (password, hint) => {
            const status = await window.api.setupLockPassword(password, hint)
            setLockStatus(status)
            const targetId = lockModalState.pendingNoteId
            if (targetId) {
              await applyNoteLock(targetId, true)
            } else {
              toast({ kind: 'success', message: '已设置笔记锁密码' })
            }
          }}
          onChange={async (oldPassword, newPassword, hint) => {
            const res = await window.api.changeLockPassword(oldPassword, newPassword, hint)
            setLockStatus(res.status)
            if (res.ok) toast({ kind: 'success', message: '锁密码已更新' })
            return res.ok
          }}
          onClear={async (password) => {
            if (!(await flushPendingSave())) return false
            const res = await window.api.clearLockPassword(password)
            setLockStatus(res.status)
            if (res.ok) {
              setOpenTabs((prev) => prev.map((t) => ({ ...t, isLocked: false })))
              await refreshVaultLists()
              const curr = activeNoteRef.current
              if (curr) {
                const fresh = await window.api.getNote(curr.id)
                if (fresh && activeNoteRef.current?.id === curr.id) setActiveNote(fresh)
              }
              toast({
                kind: 'success',
                message: res.unlockedNotes > 0 ? `已关闭笔记锁并解锁 ${res.unlockedNotes} 篇笔记` : '已关闭笔记锁'
              })
            }
            return res.ok
          }}
        />
      </LazyPresence>

      {globalDragOver && (
        <div className="fixed inset-0 z-confirm bg-overlay flex items-center justify-center p-6 pointer-events-none mv-backdrop-in">
          <div className="w-full max-w-sm p-1.5 rounded-xl mv-glass border border-accent/40 shadow-modal mv-sheet-in">
            <div className="px-8 py-7 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft/40 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-xl bg-accent/15 text-accent border border-accent/25 mx-auto flex items-center justify-center shadow-card">
                <Upload className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <div className="text-callout font-semibold text-primary">
                松开导入到当前目录
              </div>
              <p className="text-caption text-secondary">
                文档、表格、SQL、文件夹、ZIP 或插件包 (.mvext.json)
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
