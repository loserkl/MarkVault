import { SETTINGS_GUIDES } from '../data/pageGuides'
import {
  searchSettingsIndex,
  type SettingsSearchItem,
  type SettingsTab
} from '../data/settingsSearchIndex'
import { PageGuide } from '../ui/PageGuide'
import { CloseButton } from '../ui'
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  GitBranch,
  Database,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Info,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Trash2,
  Archive,
  ShieldCheck,
  RotateCcw,
  Copy,
  ChevronRight,
  Pause,
  Play,
  Download,
  Upload,
  KeyRound,
  PlugZap,
  Bell,
  BellRing,
  FolderOpen,
  PenLine,
  Keyboard,
  Wrench,
  ExternalLink,
  WifiOff
} from 'lucide-react'
import type {
  AiConfig,
  AiModelOption,
  AiProviderPreset,
  AppConfig,
  GitAuthType,
  GitConfig,
  HealthCheckReport,
  LocalBackupInfo,
  NoteLockStatus,
  NotificationPreferences,
  SyncLog,
  SyncStatus,
  ThemeMode,
  VaultStats
} from '@shared/types'
import type { AppUpdateStatus, UpdatePreferences } from '@shared/updateTypes'
import {
  NETWORK_SOURCE_LABELS,
  type NetworkAuditSnapshot
} from '@shared/networkAuditTypes'
import { AI_PROVIDER_PRESETS, getAiProviderPreset, parseAiPasteInput } from '@shared/aiPresets'
import { MARKVAULT_AUTHOR } from '@shared/appInfo'
import {
  CORE_THEME_MODES,
  EXTRA_DARK_THEME_MODES,
  EXTRA_LIGHT_THEME_MODES,
  THEME_PALETTES,
  type FixedThemeMode
} from '@shared/theme'
import { AppearancePreferences, EditorPreferences, GeneralPreferences } from './WorkspacePreferences'
import { useGlobalShortcuts } from './GlobalShortcutsPanel'
import type { NoteLockModalMode } from './NoteLockModals'
import { usePref } from '../utils/prefs'
import { formatBytes, formatDateTime } from '../utils/format'

const MemoryMonitorCard = lazy(() =>
  import('./MemoryMonitorCard').then((m) => ({ default: m.MemoryMonitorCard }))
)
const ShortcutList = lazy(() =>
  import('./ShortcutSheet').then((m) => ({ default: m.ShortcutList }))
)
import {
  Button,
  DropdownSelect,
  SatinCollapse,
  SearchField,
  SegmentedControl,
  Select,
  Sheet,
  Switch,
  TextField,
  useConfirm
} from '../ui'

export type { SettingsTab }

interface SettingsModalProps {
  open: boolean
  initialTab?: SettingsTab
  hasPendingUpdate?: boolean
  highlightSyncIssue?: boolean
  expandSyncLogs?: boolean
  appConfig: AppConfig
  syncStatus: SyncStatus
  toolActions: {
    openManagement: () => void
    capture?: () => void
    openCaptures: () => void
    openRecentPlugin: () => void
    toggleWidget: () => void
    openTasks: () => void
    openInsights: () => void
    openTemplates: () => void
    importFiles: () => void
    importFolder: () => void
    importZip: () => void
    openHelp: () => void
  }
  lockStatus?: NoteLockStatus
  onOpenLockModal?: (mode: NoteLockModalMode) => void
  onRelockSession?: () => void
  onClose: () => void
  onAppConfigUpdated: (cfg: AppConfig) => void
  onSyncNow: () => Promise<unknown>
  onPauseSync: () => Promise<void>
  onResumeSync: () => Promise<void>
  onStatsRefresh: () => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const COMPACT_SUGGEST_BYTES = 300 * 1024 * 1024

const DEFAULT_INTERVAL_OPTIONS = [
  { value: '15', label: '15 分钟' },
  { value: '30', label: '30 分钟' },
  { value: '45', label: '45 分钟' },
  { value: '60', label: '60 分钟' },
  { value: '90', label: '90 分钟' },
  { value: '120', label: '120 分钟' }
]

const DEFAULT_SNOOZE_OPTIONS = [
  { value: '5', label: '5 分钟' },
  { value: '10', label: '10 分钟' },
  { value: '15', label: '15 分钟' },
  { value: '30', label: '30 分钟' }
]

function formatMinutesClock(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)))
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0')
  const mm = String(clamped % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

function buildHalfHourTimeOptions(extraMinutes?: number | null): Array<{ value: string; label: string }> {
  const values = new Set<number>()
  for (let m = 0; m <= 23 * 60 + 30; m += 30) values.add(m)
  if (typeof extraMinutes === 'number' && Number.isFinite(extraMinutes)) {
    values.add(Math.max(0, Math.min(23 * 60 + 59, Math.round(extraMinutes))))
  }
  return Array.from(values)
    .sort((a, b) => a - b)
    .map((m) => ({ value: String(m), label: formatMinutesClock(m) }))
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'sync',
  hasPendingUpdate: externalPendingUpdate = false,
  highlightSyncIssue = false,
  expandSyncLogs = false,
  appConfig,
  syncStatus,
  toolActions,
  lockStatus,
  onOpenLockModal,
  onRelockSession,
  onClose,
  onAppConfigUpdated,
  onSyncNow,
  onPauseSync,
  onResumeSync,
  onStatsRefresh,
  onToast
}) => {
  const confirm = useConfirm()
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [globalShortcuts, setGlobalShortcuts] = useGlobalShortcuts(open && tab === 'shortcuts')
  const [editorFontSize] = usePref('fontSize')
  const [defaultEditorView] = usePref('defaultView')
  const sheetBodyRef = useRef<HTMLDivElement | null>(null)
  const [sheetWidth, setSheetWidth] = useState<number>(0)
  const contentScrollRef = useRef<HTMLDivElement | null>(null)
  const searchContainerRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  useLayoutEffect(() => {
    if (contentScrollRef.current) {
      contentScrollRef.current.scrollTop = 0
    }
  }, [tab])
  useEffect(() => {
    if (!open) return
    const el = sheetBodyRef.current
    if (!el) return
    const updateWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width)
      if (next > 0) setSheetWidth(next)
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [open])

  const [gitCfg, setGitCfg] = useState<GitConfig | null>(null)
  const [savedGitCfg, setSavedGitCfg] = useState<GitConfig | null>(null)
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences | null>(null)
  const [notifSaveError, setNotifSaveError] = useState<string | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [testing, setTesting] = useState(false)
  const [savingGit, setSavingGit] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [techDetailsOpen, setTechDetailsOpen] = useState(false)
  const [moreLightOpen, setMoreLightOpen] = useState(() =>
    (EXTRA_LIGHT_THEME_MODES as readonly string[]).includes(appConfig.theme)
  )
  const [moreDarkOpen, setMoreDarkOpen] = useState(() =>
    (EXTRA_DARK_THEME_MODES as readonly string[]).includes(appConfig.theme)
  )
  const [settingsSearch, setSettingsSearch] = useState('')
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false)
  const [searchActiveIdx, setSearchActiveIdx] = useState(0)
  const [pendingFocusTarget, setPendingFocusTarget] = useState<{
    tab: SettingsTab
    sectionTitle: string
    controlSelector?: string
    issuedAt: number
  } | null>(null)
  const [tabLoadErrors, setTabLoadErrors] = useState<Partial<Record<SettingsTab, string>>>({})

  const [stats, setStats] = useState<VaultStats | null>(null)
  const [logs, setLogs] = useState<SyncLog[]>([])
  const [health, setHealth] = useState<HealthCheckReport | null>(null)
  const [backups, setBackups] = useState<LocalBackupInfo[]>([])
  const [maintaining, setMaintaining] = useState(false)
  const [deviceName, setDeviceName] = useState(appConfig.deviceName)

  // AI Assistant Configuration State
  const [aiCfg, setAiCfg] = useState<AiConfig | null>(null)
  const [savedAiCfg, setSavedAiCfg] = useState<AiConfig | null>(null)
  const [aiKeyInput, setAiKeyInput] = useState('')
  const [clearAiKey, setClearAiKey] = useState(false)
  const [testingAi, setTestingAi] = useState(false)
  const [savingAi, setSavingAi] = useState(false)
  const [fetchingAiModels, setFetchingAiModels] = useState(false)
  const [aiModels, setAiModels] = useState<AiModelOption[]>([])
  const [aiModelsNote, setAiModelsNote] = useState<{ ok: boolean; msg: string } | null>(null)
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null)
  const [updatePrefs, setUpdatePrefs] = useState<UpdatePreferences>({
    autoCheckEnabled: true,
    customFeedUrl: ''
  })
  const [customFeedInput, setCustomFeedInput] = useState('')
  const [savingFeedUrl, setSavingFeedUrl] = useState(false)
  const [showCustomFeed, setShowCustomFeed] = useState(false)
  const [networkAudit, setNetworkAudit] = useState<NetworkAuditSnapshot | null>(null)
  const [togglingOffline, setTogglingOffline] = useState(false)

  const isGitDirty = Boolean(
    gitCfg &&
    savedGitCfg &&
    (gitCfg.remoteUrl !== savedGitCfg.remoteUrl ||
      gitCfg.branch !== savedGitCfg.branch ||
      gitCfg.authType !== savedGitCfg.authType ||
      gitCfg.username !== savedGitCfg.username ||
      gitCfg.gitBinaryPath !== savedGitCfg.gitBinaryPath ||
      tokenInput.length > 0 ||
      clearToken)
  )
  const isAiDirty = Boolean(
    aiCfg &&
    savedAiCfg &&
    (aiCfg.provider !== savedAiCfg.provider ||
      aiCfg.baseUrl !== savedAiCfg.baseUrl ||
      aiCfg.model !== savedAiCfg.model ||
      aiCfg.temperature !== savedAiCfg.temperature ||
      aiCfg.systemPrompt !== savedAiCfg.systemPrompt ||
      aiKeyInput.length > 0 ||
      clearAiKey)
  )
  const isGitDirtyRef = useRef(isGitDirty)
  isGitDirtyRef.current = isGitDirty
  const isAiDirtyRef = useRef(isAiDirty)
  isAiDirtyRef.current = isAiDirty

  const sessionIdRef = useRef(0)
  const domainSeqRef = useRef({
    notifications: 0,
    sync: 0,
    syncLogs: 0,
    ai: 0,
    storage: 0,
    about: 0
  })
  const loadedDomainsRef = useRef(new Set<string>())
  const inFlightDomainsRef = useRef(new Map<string, Promise<void>>())

  const clearTabError = useCallback((target: SettingsTab) => {
    setTabLoadErrors((prev) => {
      if (!prev[target]) return prev
      const next = { ...prev }
      delete next[target]
      return next
    })
  }, [])

  const setTabError = useCallback((target: SettingsTab, err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    setTabLoadErrors((prev) => ({ ...prev, [target]: message }))
  }, [])

  const runDomainLoad = useCallback(
    (
      domain: keyof typeof domainSeqRef.current,
      targetTab: SettingsTab,
      force: boolean,
      loader: (isCurrent: () => boolean) => Promise<void>
    ): Promise<void> => {
      if (!force && loadedDomainsRef.current.has(domain)) {
        return Promise.resolve()
      }
      if (!force) {
        const existing = inFlightDomainsRef.current.get(domain)
        if (existing) return existing
      }
      const sessionId = sessionIdRef.current
      const seq = ++domainSeqRef.current[domain]
      const isCurrent = () =>
        sessionIdRef.current === sessionId && domainSeqRef.current[domain] === seq
      clearTabError(targetTab)
      const promise = loader(isCurrent)
        .then(() => {
          if (isCurrent()) {
            loadedDomainsRef.current.add(domain)
          }
        })
        .catch((err) => {
          if (isCurrent()) {
            setTabError(targetTab, err)
          }
        })
        .finally(() => {
          if (inFlightDomainsRef.current.get(domain) === promise) {
            inFlightDomainsRef.current.delete(domain)
          }
        })
      inFlightDomainsRef.current.set(domain, promise)
      return promise
    },
    [clearTabError, setTabError]
  )

  const loadNotificationsTab = useCallback(
    (force = false) =>
      runDomainLoad('notifications', 'notifications', force, async (isCurrent) => {
        const np = await window.api.getNotificationPrefs()
        if (isCurrent()) setNotifPrefs(np)
      }),
    [runDomainLoad]
  )

  const loadSyncTab = useCallback(
    (force = false, forceResetDraft = false) =>
      runDomainLoad('sync', 'sync', force, async (isCurrent) => {
        const g = await window.api.getGitConfig()
        if (!isCurrent()) return
        setSavedGitCfg(g)
        if (forceResetDraft || !isGitDirtyRef.current) {
          setGitCfg(g)
          setTokenInput('')
          setClearToken(false)
        }
      }),
    [runDomainLoad]
  )

  const loadSyncLogs = useCallback(
    (force = false) =>
      runDomainLoad('syncLogs', 'sync', force, async (isCurrent) => {
        const [s, l] = await Promise.all([
          window.api.getVaultStats().catch(() => null),
          window.api.listSyncLogs().catch(() => [])
        ])
        if (!isCurrent()) return
        if (s) setStats(s)
        if (l) setLogs(l)
      }),
    [runDomainLoad]
  )

  const loadAiTab = useCallback(
    (force = false, forceResetDraft = false) =>
      runDomainLoad('ai', 'ai', force, async (isCurrent) => {
        const ai = await window.api.getAiConfig()
        if (!isCurrent()) return
        setSavedAiCfg(ai)
        if (forceResetDraft || !isAiDirtyRef.current) {
          setAiCfg(ai)
          setAiKeyInput('')
          setClearAiKey(false)
        }
      }),
    [runDomainLoad]
  )

  const loadStorageTab = useCallback(
    (force = false) =>
      runDomainLoad('storage', 'storage', force, async (isCurrent) => {
        const [s, b] = await Promise.all([
          window.api.getVaultStats(),
          window.api.listLocalBackups()
        ])
        if (!isCurrent()) return
        setStats(s)
        setBackups(b)
      }),
    [runDomainLoad]
  )

  const loadAboutTab = useCallback(
    (force = false) =>
      runDomainLoad('about', 'about', force, async (isCurrent) => {
        const [updStatus, updPrefs, netAudit] = await Promise.all([
          window.api.getUpdateStatus().catch(() => null),
          window.api.getUpdatePrefs().catch(() => null),
          window.api.getNetworkAudit().catch(() => null)
        ])
        if (!isCurrent()) return
        if (updStatus) setUpdateStatus(updStatus)
        if (updPrefs) {
          setUpdatePrefs(updPrefs)
          setCustomFeedInput(updPrefs.customFeedUrl)
        }
        if (netAudit) setNetworkAudit(netAudit)
      }),
    [runDomainLoad]
  )

  const ensureTabLoaded = useCallback(
    (targetTab: SettingsTab, opts?: { force?: boolean; forceResetDraft?: boolean }) => {
      const force = Boolean(opts?.force)
      const forceResetDraft = Boolean(opts?.forceResetDraft)
      if (targetTab === 'notifications') return loadNotificationsTab(force)
      if (targetTab === 'sync') return loadSyncTab(force, forceResetDraft)
      if (targetTab === 'ai') return loadAiTab(force, forceResetDraft)
      if (targetTab === 'storage') return loadStorageTab(force)
      if (targetTab === 'about') return loadAboutTab(force)
      return Promise.resolve()
    },
    [loadNotificationsTab, loadSyncTab, loadAiTab, loadStorageTab, loadAboutTab]
  )

  useLayoutEffect(() => {
    if (!open) return
    setTab(initialTab)
    setAdvancedOpen(expandSyncLogs)
    setTestResult(null)
    setAiTestResult(null)
    setAiModels([])
    setAiModelsNote(null)
    if ((EXTRA_LIGHT_THEME_MODES as readonly string[]).includes(appConfig.theme)) {
      setMoreLightOpen(true)
    }
    if ((EXTRA_DARK_THEME_MODES as readonly string[]).includes(appConfig.theme)) {
      setMoreDarkOpen(true)
    }
  }, [open, initialTab, expandSyncLogs, appConfig.theme])

  useEffect(() => {
    if (!open) {
      sessionIdRef.current++
      loadedDomainsRef.current.clear()
      inFlightDomainsRef.current.clear()
      setTabLoadErrors({})
      setSettingsSearch('')
      setSearchDropdownOpen(false)
      setSearchActiveIdx(0)
      setPendingFocusTarget(null)
      setTokenInput('')
      setAiKeyInput('')
      setClearToken(false)
      setClearAiKey(false)
      return
    }
    sessionIdRef.current++
    loadedDomainsRef.current.clear()
    inFlightDomainsRef.current.clear()
  }, [open])

  // Load ONLY the active tab's data on demand (zero unrelated IPCs on general / appearance / editor)
  useEffect(() => {
    if (!open) return
    void ensureTabLoaded(tab)
  }, [open, tab, ensureTabLoaded])

  // Load sync logs & repo size ONLY when the Advanced + Sync Logs section is actually expanded
  useEffect(() => {
    if (!open || tab !== 'sync' || !advancedOpen) return
    void loadSyncLogs(false)
  }, [open, tab, advancedOpen, loadSyncLogs])

  // Scoped IPC event subscriptions: subscribe ONLY while the owning tab is active
  useEffect(() => {
    if (!open || tab !== 'notifications') return
    return window.api.onNotificationPrefsChanged((nextPrefs) => {
      setNotifPrefs(nextPrefs)
    })
  }, [open, tab])

  useEffect(() => {
    if (!open || tab !== 'about') return
    const unsubUpdate = window.api.onUpdateStatusChanged((nextStatus) => {
      setUpdateStatus(nextStatus)
    })
    const unsubNetwork = window.api.onNetworkAuditChanged((snapshot) => {
      setNetworkAudit(snapshot)
    })
    return () => {
      unsubUpdate()
      unsubNetwork()
    }
  }, [open, tab])

  // Dismiss search dropdown on outside click
  useEffect(() => {
    if (!searchDropdownOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setSearchDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [searchDropdownOpen])

  // Wait for async content or collapsible reveal, then scroll, highlight, and focus actual control
  useEffect(() => {
    if (!open || !pendingFocusTarget || pendingFocusTarget.tab !== tab) return
    let cancelled = false
    let attempts = 0
    let timerId = 0

    const tryFocus = () => {
      if (cancelled) return
      const root = contentScrollRef.current
      const controlEl =
        pendingFocusTarget.controlSelector && root
          ? root.querySelector<HTMLElement>(pendingFocusTarget.controlSelector)
          : null
      const sectionEl = root?.querySelector<HTMLElement>(
        `[data-guide-section="${CSS.escape(pendingFocusTarget.sectionTitle)}"]`
      )

      const targetReady = pendingFocusTarget.controlSelector ? Boolean(controlEl) : Boolean(sectionEl)
      if (!targetReady && attempts < 24) {
        attempts++
        timerId = window.setTimeout(tryFocus, 60)
        return
      }

      const highlightHost =
        controlEl?.closest<HTMLElement>('.mv-card, .mv-surface-card') ??
        sectionEl?.parentElement ??
        controlEl
      const scrollTarget = controlEl ?? sectionEl
      scrollTarget?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      if (highlightHost) {
        highlightHost.classList.add('ring-2', 'ring-accent/40', 'rounded-xl')
        window.setTimeout(() => {
          highlightHost.classList.remove('ring-2', 'ring-accent/40', 'rounded-xl')
        }, 1600)
      }
      if (controlEl) {
        const focusTarget =
          controlEl.matches(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
            ? controlEl
            : controlEl.querySelector<HTMLElement>(
                'button[aria-checked="true"]:not([disabled]), button[aria-pressed="true"]:not([disabled]), input:not([disabled]), button:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
              ) ?? controlEl
        focusTarget.focus({ preventScroll: true })
        window.setTimeout(() => {
          if (focusTarget.isConnected && !focusTarget.closest('[inert]')) {
            focusTarget.focus({ preventScroll: true })
          }
        }, 90)
      }
      setPendingFocusTarget(null)
    }

    timerId = window.setTimeout(tryFocus, 45)
    return () => {
      cancelled = true
      window.clearTimeout(timerId)
    }
  }, [
    open,
    pendingFocusTarget,
    tab,
    gitCfg,
    aiCfg,
    notifPrefs,
    stats,
    logs,
    backups,
    updateStatus,
    globalShortcuts,
    advancedOpen,
    moreLightOpen,
    moreDarkOpen
  ])

  const jumpToSettingTarget = useCallback(
    (target: {
      tab: SettingsTab
      sectionTitle: string
      controlSelector?: string
      expandKey?: SettingsSearchItem['expandKey']
    }) => {
      setTab(target.tab)
      if (target.expandKey === 'advancedSync') setAdvancedOpen(true)
      if (target.expandKey === 'customFeed') setShowCustomFeed(true)
      if (target.expandKey === 'moreLightThemes') setMoreLightOpen(true)
      if (target.expandKey === 'moreDarkThemes') setMoreDarkOpen(true)
      if (target.expandKey === 'techDetails') setTechDetailsOpen(true)
      setPendingFocusTarget({
        tab: target.tab,
        sectionTitle: target.sectionTitle,
        controlSelector: target.controlSelector,
        issuedAt: Date.now()
      })
    },
    []
  )

  const handleSelectSearchResult = (item: SettingsSearchItem) => {
    setSettingsSearch('')
    setSearchDropdownOpen(false)
    setSearchActiveIdx(0)
    jumpToSettingTarget(item)
  }

  const handleDiscardGitDraft = () => {
    if (savedGitCfg) setGitCfg(savedGitCfg)
    setTokenInput('')
    setClearToken(false)
    setTestResult(null)
    onToast('已放弃未保存的同步修改', 'info')
  }

  const handleDiscardAiDraft = () => {
    if (savedAiCfg) setAiCfg(savedAiCfg)
    setAiKeyInput('')
    setClearAiKey(false)
    setAiTestResult(null)
    onToast('已放弃未保存的 AI 配置修改', 'info')
  }

  const handleRequestClose = async () => {
    if (isGitDirty || isAiDirty) {
      const dirtyNames = [isGitDirty ? '同步' : null, isAiDirty ? 'AI 模型' : null].filter(Boolean).join('、')
      const discard = await confirm({
        title: '有未保存的连接配置修改',
        message: `「${dirtyNames}」中还有未保存的更改。离开后将丢失这些输入（含未保存的密钥草稿）。`,
        confirmText: '放弃修改并关闭',
        cancelText: '返回编辑',
        destructive: true
      })
      if (!discard) {
        if (tab !== 'sync' && tab !== 'ai') {
          setTab(isGitDirty ? 'sync' : 'ai')
        }
        return
      }
    }
    setTokenInput('')
    setAiKeyInput('')
    onClose()
  }

  const handleToggleStrictOffline = async (enabled: boolean) => {
    setTogglingOffline(true)
    try {
      const next = await window.api.setStrictOfflineMode(enabled)
      setNetworkAudit(next)
      onToast(
        enabled
          ? '已开启严格离线模式：应用底层将拦截所有外部网络请求'
          : '已关闭严格离线模式：已恢复正常网络访问',
        'success'
      )
    } catch (err) {
      onToast(`切换离线模式失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setTogglingOffline(false)
    }
  }

  const handleClearNetworkAudit = async () => {
    try {
      const next = await window.api.clearNetworkAudit()
      setNetworkAudit(next)
      onToast('已清空本次会话网络日志', 'success')
    } catch (err) {
      onToast(`清空失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleCopyNetworkAuditReport = async () => {
    if (!networkAudit) return
    const lines = [
      `MarkVault 网络行为自查报告`,
      `统计起点：${formatDateTime(networkAudit.sessionStartedAt)}`,
      `严格离线模式：${networkAudit.strictOfflineMode ? '已开启（拦截全部外网请求）' : '未开启'}`,
      `统计摘要：已放行 ${networkAudit.totalAllowed} 次 / 已离线拦截 ${networkAudit.totalBlocked} 次 / 失败 ${networkAudit.totalErrors} 次`,
      `访问过的域名：${networkAudit.uniqueHosts.length > 0 ? networkAudit.uniqueHosts.join(', ') : '无（全程零外网请求）'}`,
      '',
      '请求明细（最新在前）：',
      ...(networkAudit.entries.length === 0
        ? ['（无外部网络请求记录）']
        : networkAudit.entries.map((e) => {
          const time = new Date(e.timestamp).toLocaleTimeString('zh-CN', { hour12: false })
          const tag =
            e.outcome === 'blocked-offline'
              ? '已离线拦截'
              : e.outcome === 'error'
                ? `失败${e.detail ? `: ${e.detail}` : ''}`
                : e.statusCode
                  ? `HTTP ${e.statusCode}`
                  : 'OK'
          return `[${time}] [${NETWORK_SOURCE_LABELS[e.source]}] ${e.method} ${e.host}${e.path} -> ${tag}`
        }))
    ]
    await navigator.clipboard.writeText(lines.join('\n'))
    onToast('网络自查报告已复制到剪贴板', 'success')
  }

  const handleCheckUpdates = async () => {
    try {
      const res = await window.api.checkForUpdates()
      setUpdateStatus(res)
      if (res.phase === 'up-to-date') {
        onToast(`当前已是最新版本 v${res.currentVersion}`, 'success')
      } else if (res.phase === 'available-hot' && res.latestVersion) {
        onToast(`发现新版本 v${res.latestVersion}，可一键热更新`, 'info')
      } else if (res.phase === 'available-full' && res.latestVersion) {
        onToast(`发现新版本 v${res.latestVersion}（需下载新版安装包）`, 'info')
      } else if (res.phase === 'error' && res.error) {
        onToast(`检查更新失败：${res.error}`, 'error')
      }
    } catch (err) {
      onToast(`检查更新失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleOneClickHotUpdate = async () => {
    try {
      const res = await window.api.installHotUpdate()
      setUpdateStatus(res)
      if (res.phase === 'ready-to-restart') {
        onToast(`新版本 v${res.latestVersion || ''} 已安装就绪，正在重启生效…`, 'success')
        await window.api.restartToApplyUpdate()
      } else if (res.phase === 'error' && res.error) {
        onToast(`更新失败：${res.error}`, 'error')
      }
    } catch (err) {
      onToast(`更新失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleRestartToApply = async () => {
    try {
      await window.api.restartToApplyUpdate()
    } catch (err) {
      onToast(`重启失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleRollbackHotUpdate = async () => {
    const builtinVer = updateStatus?.builtinVersion || '0.2.0'
    const ok = await confirm({
      title: `回退到内置版本 v${builtinVer}？`,
      message: '将停用当前热更新包并立即重启应用，你的所有笔记、设置和附件均不受影响。',
      confirmText: '确认回退并重启',
      cancelText: '取消'
    })
    if (!ok) return
    try {
      await window.api.rollbackHotUpdate()
    } catch (err) {
      onToast(`回退失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleToggleAutoCheck = async (enabled: boolean) => {
    setUpdatePrefs((prev) => ({ ...prev, autoCheckEnabled: enabled }))
    try {
      const saved = await window.api.setUpdatePrefs({ autoCheckEnabled: enabled })
      setUpdatePrefs(saved)
    } catch (err) {
      onToast(`保存更新设置失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleSaveCustomFeed = async (nextUrl: string) => {
    setSavingFeedUrl(true)
    try {
      const saved = await window.api.setUpdatePrefs({ customFeedUrl: nextUrl.trim() })
      setUpdatePrefs(saved)
      setCustomFeedInput(saved.customFeedUrl)
      onToast(saved.customFeedUrl ? '已保存自定义更新源' : '已恢复默认 Gitee 更新源', 'success')
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSavingFeedUrl(false)
    }
  }

  const patchNotifPrefs = async (patch: Partial<NotificationPreferences>) => {
    if (!notifPrefs) return
    const prev = notifPrefs
    const next = { ...notifPrefs, ...patch }
    const winStart = next.defaultIntervalWindowStart ?? 540
    const winEnd = next.defaultIntervalWindowEnd ?? 1080
    if (winEnd <= winStart) {
      onToast('生效时段结束时间需要晚于开始时间', 'error')
      return
    }
    setNotifSaveError(null)
    setNotifPrefs(next)
    try {
      const saved = await window.api.updateNotificationPrefs(patch)
      setNotifPrefs(saved)
    } catch (err) {
      setNotifPrefs(prev)
      const msg = err instanceof Error ? err.message : String(err)
      setNotifSaveError(`保存失败：${msg}`)
      onToast(`保存通知设置失败：${msg}`, 'error')
    }
  }

  useEffect(() => {
    setDeviceName(appConfig.deviceName)
  }, [appConfig.deviceName])

  const patchGitOption = async (
    patch: Partial<{
      autoSyncEnabled: boolean
      syncIntervalMinutes: number
      debounceSeconds: number
      syncOnQuit: boolean
      mirrorExportsMd: boolean
      gitBinaryPath: string
    }>
  ) => {
    if (!gitCfg) return
    const prev = gitCfg
    setGitCfg({ ...gitCfg, ...patch })
    try {
      const updated = await window.api.updateGitConfig(patch)
      setSavedGitCfg(updated)
      // Preserve unsaved connection draft fields while applying the persisted toggle update
      setGitCfg((cur) => (cur ? { ...cur, ...patch } : updated))
    } catch (err) {
      setGitCfg(prev)
      onToast(`保存设置失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleTest = async () => {
    if (!gitCfg) return
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.api.testGitConnection({
        remoteUrl: gitCfg.remoteUrl,
        authType: gitCfg.authType,
        username: gitCfg.username,
        token: tokenInput || undefined,
        gitBinaryPath: gitCfg.gitBinaryPath
      })
      setTestResult({ ok: res.ok, msg: res.message })
      if (res.ok && res.branches.length > 0 && !res.branches.includes(gitCfg.branch)) {
        setGitCfg({ ...gitCfg, branch: res.branches[0] })
      }
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleSaveGit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!gitCfg) return
    setSavingGit(true)
    try {
      const updated = await window.api.updateGitConfig({
        remoteUrl: gitCfg.remoteUrl,
        branch: gitCfg.branch,
        authType: gitCfg.authType,
        username: gitCfg.username,
        token: tokenInput || undefined,
        clearToken,
        autoSyncEnabled: gitCfg.autoSyncEnabled,
        syncIntervalMinutes: gitCfg.syncIntervalMinutes,
        debounceSeconds: gitCfg.debounceSeconds,
        syncOnQuit: gitCfg.syncOnQuit,
        mirrorExportsMd: gitCfg.mirrorExportsMd,
        gitBinaryPath: gitCfg.gitBinaryPath
      })
      setSavedGitCfg(updated)
      setGitCfg(updated)
      setTokenInput('')
      setClearToken(false)
      onToast('同步设置已保存', 'success')
    } catch (err) {
      onToast(`保存同步设置失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSavingGit(false)
    }
  }

  const handleCopyDiagnostics = async () => {
    const summary = {
      platform: appConfig.platform,
      deviceName: appConfig.deviceName,
      syncStatus,
      vaultStats: stats
        ? {
          noteCount: stats.noteCount,
          snapshotDbBytes: stats.snapshotDbBytes,
          workingDbBytes: stats.workingDbBytes,
          gitBytes: stats.gitBytes
        }
        : null,
      recentLogs: logs.slice(0, 10)
    }
    await navigator.clipboard.writeText(JSON.stringify(summary, null, 2))
    onToast('诊断信息已复制', 'success')
  }

  const handleCompressHistory = async () => {
    const ok = await confirm({
      title: '压缩同步历史？',
      message:
        '会将历史提交合并为单个最新快照并强制推送到远程仓库（force-with-lease）。所有当前笔记和图片保持不变。',
      confirmText: '压缩历史',
      destructive: true
    })
    if (!ok) return
    setMaintaining(true)
    try {
      const res = await window.api.compressGitHistory()
      onToast(res.message, res.ok ? 'success' : 'error')
      await loadSyncLogs(true)
      await onStatsRefresh()
    } finally {
      setMaintaining(false)
    }
  }

  const handleCleanupOrphans = async () => {
    if (!stats || stats.orphanAttachmentCount === 0) return
    const ok = await confirm({
      title: `清理 ${stats.orphanAttachmentCount} 张未引用图片？`,
      message: `将永久删除当前笔记库 assets/ 中未被任何笔记引用的 ${stats.orphanAttachmentCount} 个图片文件（预计释放 ${formatBytes(stats.orphanAttachmentBytes)}）。正文仍引用的图片不受影响。`,
      confirmText: '确认清理',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    setMaintaining(true)
    try {
      const res = await window.api.cleanupOrphanAttachments()
      onToast(`已清理 ${res.removedFiles} 张未引用图片，释放 ${formatBytes(res.freedBytes)}`, 'success')
      await loadStorageTab(true)
      await onStatsRefresh()
    } finally {
      setMaintaining(false)
    }
  }

  const handleRunHealthCheck = async () => {
    setMaintaining(true)
    try {
      const report = await window.api.runHealthCheck()
      setHealth(report)
      onToast(
        report.ok ? '数据库与图片校验全部通过' : '发现异常项，请查看检测详情',
        report.ok ? 'success' : 'error'
      )
    } finally {
      setMaintaining(false)
    }
  }

  const handleCreateBackup = async () => {
    setMaintaining(true)
    try {
      const info = await window.api.createLocalBackup()
      onToast(`已创建本地备份（${formatBytes(info.sizeBytes)}）`, 'success')
      await loadStorageTab(true)
    } finally {
      setMaintaining(false)
    }
  }

  const handleRestoreBackup = async (specificPath?: string, label?: string) => {
    const ok = await confirm({
      title: label ? `恢复备份「${label}」？` : '从外部备份恢复？',
      message: '恢复前会自动将当前数据库另存为备份，可随时回退。',
      confirmText: '恢复备份',
      destructive: true
    })
    if (!ok) return
    setMaintaining(true)
    try {
      const res = await window.api.restoreSqliteBackup(specificPath)
      if (res) {
        onToast('数据库已恢复', 'success')
        await loadStorageTab(true)
        await onStatsRefresh()
      }
    } catch (err) {
      onToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setMaintaining(false)
    }
  }

  const handleThemeChange = async (theme: ThemeMode) => {
    try {
      const updated = await window.api.setTheme(theme)
      onAppConfigUpdated(updated)
    } catch (error) {
      onToast(`切换主题失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }

  const handleSaveDeviceName = async () => {
    if (deviceName.trim() === appConfig.deviceName) return
    try {
      const updated = await window.api.setDeviceName(deviceName)
      onAppConfigUpdated(updated)
    } catch (err) {
      setDeviceName(appConfig.deviceName)
      onToast(`更新设备名称失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const handleSelectAiProvider = (provider: AiProviderPreset) => {
    if (!aiCfg) return
    const meta = getAiProviderPreset(provider)
    setAiTestResult(null)
    setAiModels([])
    setAiModelsNote(null)
    setAiCfg({
      ...aiCfg,
      provider,
      baseUrl: provider === 'custom' ? aiCfg.baseUrl : meta.baseUrl,
      model: provider === 'custom' ? aiCfg.model : meta.defaultModel
    })
  }

  const handleFetchAiModels = async (opts?: {
    urlOverride?: string
    apiKeyOverride?: string
    silent?: boolean
  }) => {
    const targetUrl = (opts?.urlOverride ?? aiCfg?.baseUrl ?? '').trim()
    if (!targetUrl) {
      if (!opts?.silent) setAiModelsNote({ ok: false, msg: '请先填写接口地址 (Base URL)' })
      return
    }
    const effectiveKey =
      opts?.apiKeyOverride !== undefined
        ? opts.apiKeyOverride.trim()
        : clearAiKey
          ? ''
          : aiKeyInput.trim() || undefined
    const effectiveClearKey = opts?.apiKeyOverride !== undefined ? false : clearAiKey
    setFetchingAiModels(true)
    if (!opts?.silent) setAiModelsNote(null)
    try {
      const res = await window.api.fetchAiModels({
        baseUrl: targetUrl,
        apiKey: effectiveKey,
        clearApiKey: effectiveClearKey
      })
      if (res.ok && res.models.length > 0) {
        setAiModels(res.models)
        setAiModelsNote({ ok: true, msg: res.message })
        setAiCfg((prev) => {
          if (!prev) return prev
          const nextBaseUrl = res.resolvedBaseUrl || prev.baseUrl
          const hasCurrentModel = res.models.some((m) => m.id === prev.model.trim())
          const nextModel = !prev.model.trim() || !hasCurrentModel ? res.models[0].id : prev.model
          return {
            ...prev,
            baseUrl: nextBaseUrl,
            model: nextModel
          }
        })
      } else {
        setAiModels([])
        setAiModelsNote({ ok: false, msg: res.message })
      }
    } catch (err) {
      setAiModels([])
      setAiModelsNote({
        ok: false,
        msg: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setFetchingAiModels(false)
    }
  }

  const handleAiBaseUrlChange = (nextUrl: string) => {
    setAiTestResult(null)
    setAiCfg((prev) => {
      if (!prev) return prev
      // Auto-switch preset to 'custom' when pasting an external non-matching URL
      let nextProvider = prev.provider
      const trimmed = nextUrl.trim()
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        const matched = AI_PROVIDER_PRESETS.find(
          (p) => p.baseUrl && trimmed.toLowerCase().startsWith(p.baseUrl.toLowerCase())
        )
        nextProvider = matched ? matched.id : 'custom'
      }
      return { ...prev, provider: nextProvider, baseUrl: nextUrl }
    })
  }

  const handleTestAi = async () => {
    if (!aiCfg) return
    setTestingAi(true)
    setAiTestResult(null)
    try {
      const res = await window.api.testAiConnection({
        baseUrl: aiCfg.baseUrl,
        apiKey: clearAiKey ? '' : aiKeyInput.trim() || undefined,
        clearApiKey: clearAiKey,
        model: aiCfg.model
      })
      setAiTestResult({
        ok: res.ok,
        msg: res.message
      })
    } catch (err) {
      setAiTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setTestingAi(false)
    }
  }

  const handleSaveAiConfig = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!aiCfg) return
    setSavingAi(true)
    try {
      const updated = await window.api.updateAiConfig({
        provider: aiCfg.provider,
        baseUrl: aiCfg.baseUrl.trim(),
        model: aiCfg.model.trim(),
        apiKey: aiKeyInput.trim() || undefined,
        clearApiKey: clearAiKey && !aiKeyInput.trim(),
        temperature: aiCfg.temperature,
        systemPrompt: aiCfg.systemPrompt.trim()
      })
      setSavedAiCfg(updated)
      setAiCfg(updated)
      setAiKeyInput('')
      setClearAiKey(false)
      onToast('已保存模型设置', 'success')
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSavingAi(false)
    }
  }

  type NavItem = {
    id: SettingsTab
    label: string
    group: string
    icon: React.FC<{ className?: string; strokeWidth?: number }>
  }

  const navGroups: Array<{ title: string; items: NavItem[] }> = [
    {
      title: '工作台',
      items: [
        { id: 'general', label: '通用', group: '工作台', icon: SlidersHorizontal },
        { id: 'appearance', label: '外观', group: '工作台', icon: Palette },
        { id: 'editor', label: '编辑器', group: '工作台', icon: PenLine },
        { id: 'shortcuts', label: '快捷键', group: '工作台', icon: Keyboard },
        { id: 'notifications', label: '提醒与通知', group: '工作台', icon: Bell }
      ]
    },
    {
      title: '连接',
      items: [
        { id: 'sync', label: '同步', group: '连接', icon: GitBranch },
        { id: 'ai', label: 'AI 模型', group: '连接', icon: Sparkles }
      ]
    },
    {
      title: '维护',
      items: [
        { id: 'storage', label: '数据与备份', group: '维护', icon: Database },
        { id: 'tools', label: '工具与导入', group: '维护', icon: Wrench },
        { id: 'about', label: '关于与隐私', group: '维护', icon: Info }
      ]
    }
  ]

  const navItems: NavItem[] = navGroups.flatMap((g) => g.items)
  const searchHits = settingsSearch.trim() ? searchSettingsIndex(settingsSearch) : []
  const activeTabIsDirty = (tab === 'sync' && isGitDirty) || (tab === 'ai' && isAiDirty)
  const activeTabIsInstant = tab !== 'sync' && tab !== 'ai' && tab !== 'tools'
  const isNarrow = sheetWidth > 0 && sheetWidth < 720
  const activeThemeLabel =
    appConfig.theme === 'system' ? '跟随系统' : THEME_PALETTES[appConfig.theme].label
  const defaultEditorViewLabel =
    defaultEditorView === 'split' ? '源码' : defaultEditorView === 'preview' ? '阅读' : '写作'

  const handleSelectNavTab = (nextTab: SettingsTab) => {
    setTab(nextTab)
  }

  const toolGroups = [
    {
      title: '工具与统计',
      actions: [
        { label: '可视化管理', run: toolActions.openManagement },
        ...(toolActions.capture ? [
          { label: '区域截图', run: toolActions.capture },
          { label: '截图与贴图管理', run: toolActions.openCaptures }
        ] : []),
        { label: '上次使用的插件', run: toolActions.openRecentPlugin },
        { label: '桌面小工具', run: toolActions.toggleWidget },
        { label: '跨笔记待办', run: toolActions.openTasks },
        { label: '写作统计', run: toolActions.openInsights }
      ]
    },
    {
      title: '模板与导入',
      actions: [
        { label: '笔记模板', run: toolActions.openTemplates },
        { label: '导入文件', run: toolActions.importFiles },
        { label: '导入文件夹', run: toolActions.importFolder },
        { label: '导入 ZIP', run: toolActions.importZip }
      ]
    },
    { title: '帮助', actions: [{ label: '使用指南与快捷键', run: toolActions.openHelp }] }
  ]

  const isAuthIssue = highlightSyncIssue && syncStatus.errorKind === 'auth'
  const isUrlIssue = highlightSyncIssue && syncStatus.errorKind === 'not_found'
  const suggestCompact = Boolean(stats && stats.gitBytes > COMPACT_SUGGEST_BYTES)
  const hasPendingUpdate =
    externalPendingUpdate ||
    updateStatus?.phase === 'available-hot' ||
    updateStatus?.phase === 'available-full' ||
    updateStatus?.phase === 'ready-to-restart'
  const updateBusy =
    updateStatus?.phase === 'checking' ||
    updateStatus?.phase === 'downloading' ||
    updateStatus?.phase === 'verifying' ||
    updateStatus?.phase === 'installing'

  const syncStateLabel: Record<SyncStatus['state'], string> = {
    unconfigured: '未配置',
    idle: '已就绪',
    pending: '有未同步的更改',
    syncing: '正在同步…',
    synced: '已同步',
    offline: '离线',
    backoff: '等待重试',
    blocked: '需要处理',
    paused: '已暂停',
    error: '同步失败'
  }

  return (
    <Sheet
      open={open}
      title="设置"
      hideHeader
      size="xl"
      heightClass="h-[min(660px,84vh)]"
      onClose={() => void handleRequestClose()}
    >
      <div ref={sheetBodyRef} className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Settings Sidebar (wide container only) */}
        {!isNarrow && (
          <div className="w-[192px] shrink-0 bg-sidebar border-r border-separator p-3 flex flex-col overflow-y-auto overscroll-y-contain mv-thin-scroll">
            <div className="px-2.5 pt-1 pb-2.5 text-headline text-primary tracking-tight select-none">设置</div>
            <nav aria-label="设置分类" className="space-y-3.5">
              {navGroups.map((group) => (
                <div key={group.title} className="space-y-0.5">
                  <div className="px-2.5 pb-1 text-caption font-medium text-tertiary select-none">
                    {group.title}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const active = tab === item.id
                    const showDirtyDot =
                      (item.id === 'sync' && isGitDirty) || (item.id === 'ai' && isAiDirty)
                    const showUpdateDot = item.id === 'about' && hasPendingUpdate
                    return (
                      <button
                        key={item.id}
                        data-composite-row
                        type="button"
                        aria-label={item.label}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => handleSelectNavTab(item.id)}
                        className={`mv-keyboard-focus w-full h-8 px-2.5 rounded-lg flex items-center justify-start gap-2.5 text-body transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.98] select-none ${active
                          ? 'bg-accent-soft text-accent font-medium'
                          : 'text-secondary hover:bg-subtle hover:text-primary'
                          }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${active ? 'text-accent' : 'text-tertiary'}`}
                          strokeWidth={1.75}
                        />
                        <span className="truncate">{item.label}</span>
                        {showDirtyDot && (
                          <span
                            aria-label="有未保存修改"
                            title="有未保存修改"
                            className="w-1.5 h-1.5 rounded-full bg-warning shrink-0 ml-auto"
                          />
                        )}
                        {!showDirtyDot && showUpdateDot && (
                          <span
                            aria-label="有可用更新"
                            className="w-2 h-2 rounded-full bg-accent shrink-0 ml-auto"
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              ))}
            </nav>
          </div>
        )}

        {/* Right Panel with Shared Header (Title/Category + Shared Search + Actions) */}
        <div className="flex-1 min-h-0 min-w-0 flex flex-col bg-window">
          <div className="min-h-[52px] shrink-0 px-3.5 sm:px-5 py-2 border-b border-separator bg-chrome flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0 shrink-0">
              {isNarrow ? (
                <div className="w-32 sm:w-36">
                  <DropdownSelect
                    ariaLabel="切换设置分类"
                    value={tab}
                    options={navItems.map((n) => ({
                      value: n.id,
                      label: n.label,
                      hint: n.group
                    }))}
                    onChange={(v) => handleSelectNavTab(v as SettingsTab)}
                  />
                </div>
              ) : (
                <h3 className="text-headline text-primary truncate">
                  {navItems.find((n) => n.id === tab)?.label}
                </h3>
              )}
            </div>

            {/* Shared Search Box visible in BOTH wide & narrow layouts */}
            <div ref={searchContainerRef} className="relative flex-1 min-w-[140px] max-w-[260px]">
              <SearchField
                ref={searchInputRef}
                value={settingsSearch}
                onValueChange={(next) => {
                  setSettingsSearch(next)
                  setSearchActiveIdx(0)
                  setSearchDropdownOpen(next.trim().length > 0)
                }}
                onFocus={() => {
                  if (settingsSearch.trim()) setSearchDropdownOpen(true)
                }}
                placeholder="搜索设置（字号、打字机…）"
                aria-label="搜索设置"
                aria-expanded={searchDropdownOpen && settingsSearch.trim().length > 0}
                aria-controls="mv-settings-search-results"
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'ArrowDown') {
                    if (searchHits.length > 0) {
                      e.preventDefault()
                      setSearchDropdownOpen(true)
                      setSearchActiveIdx((idx) => (idx + 1) % searchHits.length)
                    }
                  } else if (e.key === 'ArrowUp') {
                    if (searchHits.length > 0) {
                      e.preventDefault()
                      setSearchDropdownOpen(true)
                      setSearchActiveIdx((idx) => (idx - 1 + searchHits.length) % searchHits.length)
                    }
                  } else if (e.key === 'Enter' && searchHits.length > 0) {
                    e.preventDefault()
                    const chosen = searchHits[Math.min(searchActiveIdx, searchHits.length - 1)]
                    if (chosen) handleSelectSearchResult(chosen)
                  } else if (e.key === 'Escape') {
                    if (searchDropdownOpen) {
                      e.preventDefault()
                      e.stopPropagation()
                      setSearchDropdownOpen(false)
                    } else if (settingsSearch) {
                      e.preventDefault()
                      e.stopPropagation()
                      setSettingsSearch('')
                    }
                  }
                }}
              />

              {searchDropdownOpen && settingsSearch.trim() && (
                <div
                  id="mv-settings-search-results"
                  role="listbox"
                  aria-label="设置搜索结果"
                  className="absolute right-0 left-0 sm:left-auto sm:w-[320px] top-[calc(100%+6px)] z-30 rounded-xl bg-popover border border-separator-strong shadow-popover p-1.5 max-h-[320px] overflow-y-auto mv-thin-scroll"
                >
                  {searchHits.length === 0 ? (
                    <div className="px-3 py-4 text-center text-caption text-tertiary">
                      未找到匹配的设置项
                    </div>
                  ) : (
                    searchHits.map((hit, idx) => {
                      const isSelected = idx === searchActiveIdx
                      return (
                        <button
                          key={hit.id}
                          type="button"
                          data-composite-row
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setSearchActiveIdx(idx)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectSearchResult(hit)}
                          className={`mv-keyboard-focus w-full px-2.5 py-2 rounded-lg text-left transition-colors ${isSelected ? 'bg-accent-soft text-accent' : 'hover:bg-subtle text-primary'
                            }`}
                        >
                          <div className="flex items-center gap-1.5 text-footnote font-medium truncate">
                            <span className={isSelected ? 'text-accent' : 'text-secondary'}>
                              {hit.tabLabel}
                            </span>
                            <span className="text-tertiary" aria-hidden="true">›</span>
                            <span className="truncate text-primary">{hit.label}</span>
                          </div>
                        </button>
                      )
                    })
                  )}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {activeTabIsDirty ? (
                <span className="text-caption font-medium text-warning select-none whitespace-nowrap">
                  有未保存修改
                </span>
              ) : activeTabIsInstant && !isNarrow ? (
                <span className="text-caption text-tertiary select-none whitespace-nowrap">
                  更改即保存
                </span>
              ) : null}
              <PageGuide guide={SETTINGS_GUIDES[tab]} active={open && (tab !== 'shortcuts' || globalShortcuts !== undefined)} />
              <CloseButton label="关闭设置" onClick={() => void handleRequestClose()} />
            </div>
          </div>

          <div ref={contentScrollRef} className="mv-settings-scroll flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-4 py-5 md:px-8 bg-window">
            <div key={tab} className="space-y-5">
              {tabLoadErrors[tab] && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-danger-soft border border-danger/20 flex items-center justify-between gap-3 text-footnote text-danger"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">加载配置失败：{tabLoadErrors[tab]}</span>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => void ensureTabLoaded(tab, { force: true })}
                  >
                    重试
                  </Button>
                </div>
              )}
              {/* 1. General */}
              {tab === 'general' && (
                <>
                  <SettingsGroup title="常用设置">
                    <div className={`grid gap-2 p-3 ${isNarrow ? 'grid-cols-1' : 'grid-cols-3'}`}>
                      <button
                        type="button"
                        data-composite-row
                        data-settings-quick="theme"
                        onClick={() =>
                          jumpToSettingTarget({
                            tab: 'appearance',
                            sectionTitle: '界面主题',
                            controlSelector: '[aria-label="界面主题"] button[aria-pressed="true"], [aria-label="界面主题"] button'
                          })
                        }
                        className="mv-keyboard-focus px-3 py-2.5 rounded-lg border border-separator bg-list/60 hover:bg-subtle hover:border-separator-strong text-left flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-caption text-tertiary">当前主题</div>
                          <div className="text-body font-medium text-primary truncate mt-0.5">
                            {activeThemeLabel}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-tertiary shrink-0" strokeWidth={1.75} />
                      </button>

                      <button
                        type="button"
                        data-composite-row
                        data-settings-quick="fontSize"
                        onClick={() =>
                          jumpToSettingTarget({
                            tab: 'editor',
                            sectionTitle: '编辑器偏好',
                            controlSelector: 'input[aria-label="正文字号"]'
                          })
                        }
                        className="mv-keyboard-focus px-3 py-2.5 rounded-lg border border-separator bg-list/60 hover:bg-subtle hover:border-separator-strong text-left flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-caption text-tertiary">正文字号</div>
                          <div className="text-body font-medium text-primary tabular-nums truncate mt-0.5">
                            {editorFontSize}px
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-tertiary shrink-0" strokeWidth={1.75} />
                      </button>

                      <button
                        type="button"
                        data-composite-row
                        data-settings-quick="defaultView"
                        onClick={() =>
                          jumpToSettingTarget({
                            tab: 'editor',
                            sectionTitle: '编辑器偏好',
                            controlSelector: '[aria-label="默认视图"] button[aria-pressed="true"], [aria-label="默认视图"] button'
                          })
                        }
                        className="mv-keyboard-focus px-3 py-2.5 rounded-lg border border-separator bg-list/60 hover:bg-subtle hover:border-separator-strong text-left flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-caption text-tertiary">默认编辑模式</div>
                          <div className="text-body font-medium text-primary truncate mt-0.5">
                            {defaultEditorViewLabel}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-tertiary shrink-0" strokeWidth={1.75} />
                      </button>
                    </div>
                  </SettingsGroup>
                  <SettingsGroup title="工作台"><GeneralPreferences /></SettingsGroup>
                  <SettingsGroup title="本机标识">
                    <SettingsRow
                      label="设备名称"
                      description="用于同步提交记录与冲突副本标记"
                      control={
                        <div className="flex items-center gap-2 w-40 sm:w-52">
                          <div className="flex-1">
                            <TextField
                              aria-label="设备名称"
                              value={deviceName}
                              onBlur={() => void handleSaveDeviceName()}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur()
                              }}
                              onChange={(e) => setDeviceName(e.target.value)}
                              placeholder="MacBook Pro"
                            />
                          </div>
                        </div>
                      }
                    />
                    <SettingsRow
                      label="运行平台"
                      control={
                        <span className="text-body text-secondary">
                          {appConfig.platform === 'darwin'
                            ? 'macOS'
                            : appConfig.platform === 'win32'
                              ? 'Windows'
                              : appConfig.platform}
                        </span>
                      }
                    />
                  </SettingsGroup>
                  {lockStatus && onOpenLockModal && (
                    <SettingsGroup title="笔记安全">
                      <SettingsRow
                        label="笔记密码锁"
                        description={
                          lockStatus.hasPassword
                            ? `已启用 · ${lockStatus.lockedNoteCount} 篇已加锁${lockStatus.sessionUnlocked ? '（本次已解锁）' : ''}`
                            : '为私密笔记设置统一锁密码'
                        }
                        control={
                          <div data-guide-target="note-lock-actions" className="flex items-center gap-1.5 flex-wrap">
                            {!lockStatus.hasPassword ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => onOpenLockModal('setup')}
                              >
                                设置密码
                              </Button>
                            ) : (
                              <>
                                {lockStatus.sessionUnlocked && onRelockSession && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={onRelockSession}
                                  >
                                    立即上锁
                                  </Button>
                                )}
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => onOpenLockModal('change')}
                                >
                                  修改密码
                                </Button>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  onClick={() => onOpenLockModal('clear')}
                                >
                                  关闭锁
                                </Button>
                              </>
                            )}
                          </div>
                        }
                      />
                    </SettingsGroup>
                  )}
                </>
              )}
              {tab === 'notifications' && (
                <>
                  {notifPrefs && (
                    <SettingsGroup title="提醒与通知">
                      <SettingsRow
                        label="系统通知"
                        control={
                          <Switch
                            checked={notifPrefs.systemNotification}
                            onChange={(v) => void patchNotifPrefs({ systemNotification: v })}
                            ariaLabel="系统通知"
                          />
                        }
                      />
                      <SettingsRow
                        label="顶部横幅"
                        description="显示在应用和桌面小工具顶部"
                        control={
                          <Switch
                            checked={notifPrefs.floatingPopup}
                            onChange={(v) => void patchNotifPrefs({ floatingPopup: v })}
                            ariaLabel="顶部横幅"
                          />
                        }
                      />
                      <SettingsRow
                        label="提示音"
                        control={
                          <Switch
                            checked={notifPrefs.soundEnabled}
                            onChange={(v) => void patchNotifPrefs({ soundEnabled: v })}
                            ariaLabel="提示音"
                          />
                        }
                      />
                      <SettingsRow
                        label="测试与系统权限"
                        control={
                          <div className="flex items-center gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              data-guide-target="test-notification"
                              icon={<BellRing className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => {
                                void window.api.testNotification()
                                onToast('已发送测试提醒', 'success')
                              }}
                            >
                              测试通知
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<Bell className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void window.api.openOsNotificationSettings()}
                            >
                              系统通知设置
                            </Button>
                          </div>
                        }
                      />
                    </SettingsGroup>
                  )}
                </>
              )}

              {/* 2. Appearance */}
              {tab === 'appearance' && (() => {
                const renderThemeCard = (theme: ThemeMode) => {
                  const active = appConfig.theme === theme
                  const label = theme === 'system' ? '跟随系统' : THEME_PALETTES[theme].label
                  return (
                    <button
                      key={theme}
                      type="button"
                      data-composite-row
                      data-theme-option={theme}
                      aria-pressed={active}
                      onClick={() => void handleThemeChange(theme)}
                      className={`mv-keyboard-focus min-w-0 rounded-lg border p-2 text-left transition-colors duration-[var(--mv-dur-fast)] ${active
                          ? 'border-accent bg-accent-soft shadow-xs'
                          : 'border-separator bg-list/60 hover:border-separator-strong hover:bg-subtle/50'
                        }`}
                    >
                      <ThemePreview theme={theme} />
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-footnote font-medium text-primary truncate">{label}</span>
                        {active && (
                          <span className="text-caption text-accent font-medium shrink-0">当前</span>
                        )}
                      </div>
                    </button>
                  )
                }

                const activeExtraLight = (EXTRA_LIGHT_THEME_MODES as readonly ThemeMode[]).includes(appConfig.theme)
                  ? (appConfig.theme as FixedThemeMode)
                  : null
                const activeExtraDark = (EXTRA_DARK_THEME_MODES as readonly ThemeMode[]).includes(appConfig.theme)
                  ? (appConfig.theme as FixedThemeMode)
                  : null
                const themeGridCols = isNarrow ? 'grid-cols-2' : 'grid-cols-4'

                return (
                  <>
                    <SettingsGroup title="界面主题">
                      <div role="group" aria-label="界面主题" className="divide-y divide-separator">
                        {/* Primary 4 core modes: always visible without scrolling */}
                        <div className={`grid ${themeGridCols} gap-2.5 p-4`}>
                          {CORE_THEME_MODES.map(renderThemeCard)}
                        </div>

                        {/* Collapsible extra light themes */}
                        <div data-theme-group="light">
                          <Button
                            type="button"
                            variant="plain"
                            size="sm"
                            aria-expanded={moreLightOpen}
                            onClick={() => setMoreLightOpen((v) => !v)}
                            className="w-full h-10 px-4 flex items-center !justify-between text-footnote font-medium text-secondary hover:text-primary hover:bg-subtle/60"
                          >
                            <span className="flex items-center gap-2">
                              <span>更多浅色主题</span>
                              <span className="text-caption text-tertiary tabular-nums">
                                {EXTRA_LIGHT_THEME_MODES.length} 款
                              </span>
                            </span>
                            <ChevronRight
                              className="w-4 h-4 text-tertiary mv-chevron"
                              data-open={moreLightOpen}
                              strokeWidth={1.75}
                            />
                          </Button>
                          {!moreLightOpen && activeExtraLight && (
                            <div className={`grid ${themeGridCols} gap-2.5 px-4 pb-3.5`}>
                              {renderThemeCard(activeExtraLight)}
                            </div>
                          )}
                          <SatinCollapse open={moreLightOpen}>
                            {moreLightOpen && (
                              <div className={`grid ${themeGridCols} gap-2.5 px-4 pb-4 pt-1`}>
                                {EXTRA_LIGHT_THEME_MODES.map(renderThemeCard)}
                              </div>
                            )}
                          </SatinCollapse>
                        </div>

                        {/* Collapsible extra dark themes */}
                        <div data-theme-group="dark">
                          <Button
                            type="button"
                            variant="plain"
                            size="sm"
                            aria-expanded={moreDarkOpen}
                            onClick={() => setMoreDarkOpen((v) => !v)}
                            className="w-full h-10 px-4 flex items-center !justify-between text-footnote font-medium text-secondary hover:text-primary hover:bg-subtle/60"
                          >
                            <span className="flex items-center gap-2">
                              <span>更多深色主题</span>
                              <span className="text-caption text-tertiary tabular-nums">
                                {EXTRA_DARK_THEME_MODES.length} 款
                              </span>
                            </span>
                            <ChevronRight
                              className="w-4 h-4 text-tertiary mv-chevron"
                              data-open={moreDarkOpen}
                              strokeWidth={1.75}
                            />
                          </Button>
                          {!moreDarkOpen && activeExtraDark && (
                            <div className={`grid ${themeGridCols} gap-2.5 px-4 pb-3.5`}>
                              {renderThemeCard(activeExtraDark)}
                            </div>
                          )}
                          <SatinCollapse open={moreDarkOpen}>
                            {moreDarkOpen && (
                              <div className={`grid ${themeGridCols} gap-2.5 px-4 pb-4 pt-1`}>
                                {EXTRA_DARK_THEME_MODES.map(renderThemeCard)}
                              </div>
                            )}
                          </SatinCollapse>
                        </div>
                      </div>
                    </SettingsGroup>
                    <SettingsGroup title="颜色与布局"><AppearancePreferences showAccents={appConfig.theme !== 'monochrome'} /></SettingsGroup>
                  </>
                )
              })()}

              {tab === 'editor' && <SettingsGroup title="编辑器偏好"><EditorPreferences /></SettingsGroup>}
              {tab === 'shortcuts' && (
                <Suspense fallback={<p role="status" className="py-2 text-footnote text-tertiary">正在读取快捷键…</p>}>
                  <ShortcutList
                    searchable
                    globalShortcuts={globalShortcuts}
                    onGlobalShortcutsChange={setGlobalShortcuts}
                    onToast={onToast}
                  />
                </Suspense>
              )}

              {/* 3. Sync (B7 4-card Apple grouped layout) */}
              {tab === 'sync' && gitCfg && (
                <form onSubmit={(e) => void handleSaveGit(e)} className="space-y-5">
                  {/* Card 1: Status (always visible at top) */}
                  <SettingsGroup title="同步状态">
                    <SettingsRow
                      label="当前状态"
                      description={syncStatus.lastError || undefined}
                      control={
                        <span
                          className={`text-body font-medium ${syncStatus.state === 'blocked' || syncStatus.state === 'error'
                              ? 'text-danger'
                              : syncStatus.state === 'synced'
                                ? 'text-success'
                                : 'text-primary'
                            }`}
                        >
                          {syncStateLabel[syncStatus.state]}
                        </span>
                      }
                    />
                    <SettingsRow
                      label="上次成功"
                      control={
                        <span className="text-footnote text-secondary tabular-nums">
                          {syncStatus.lastSyncedAt ? formatDateTime(syncStatus.lastSyncedAt) : '尚未同步'}
                        </span>
                      }
                    />
                    <SettingsRow
                      label="下次计划同步"
                      control={
                        <span className="text-footnote text-secondary tabular-nums">
                          {syncStatus.nextSyncAt ? formatDateTime(syncStatus.nextSyncAt) : '—'}
                        </span>
                      }
                    />
                    <SettingsRow
                      label="提交差异"
                      description={`本地待推送 ${syncStatus.ahead} · 远端新增 ${syncStatus.behind}`}
                      control={
                        <div className="flex items-center gap-2">
                          {syncStatus.state === 'paused' ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<Play className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void onResumeSync()}
                            >
                              恢复同步
                            </Button>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<Pause className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void onPauseSync()}
                            >
                              暂停
                            </Button>
                          )}
                          <Button
                            variant="primary"
                            size="sm"
                            data-guide-target="sync-now-btn"
                            loading={syncStatus.state === 'syncing'}
                            icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={() =>
                              void onSyncNow().then(() => {
                                void loadSyncTab(true, false)
                                if (advancedOpen) void loadSyncLogs(true)
                              })
                            }
                          >
                            立即同步
                          </Button>
                        </div>
                      }
                    />
                  </SettingsGroup>

                  {/* Card 2: Remote Repo */}
                  <SettingsGroup title="远程仓库">
                    <div className="p-4 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2">
                          <TextField
                            label="仓库地址"
                            value={gitCfg.remoteUrl}
                            onChange={(e) => setGitCfg({ ...gitCfg, remoteUrl: e.target.value })}
                            placeholder="https://gitee.com/username/my-notes.git"
                            error={isUrlIssue ? '请检查远程仓库地址是否正确' : undefined}
                          />
                        </div>
                        <TextField
                          label="分支"
                          value={gitCfg.branch}
                          onChange={(e) => setGitCfg({ ...gitCfg, branch: e.target.value })}
                          placeholder="main"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <Select
                          label="认证方式"
                          value={gitCfg.authType}
                          onChange={(e) =>
                            setGitCfg({ ...gitCfg, authType: e.target.value as GitAuthType })
                          }
                        >
                          <option value="https_token">HTTPS 私人令牌</option>
                          <option value="ssh">SSH Key</option>
                          <option value="none">无认证</option>
                        </Select>

                        {gitCfg.authType === 'https_token' && (
                          <>
                            <TextField
                              label="用户名"
                              value={gitCfg.username}
                              onChange={(e) => setGitCfg({ ...gitCfg, username: e.target.value })}
                              placeholder="Gitee / GitHub 用户名"
                            />
                            <TextField
                              label={gitCfg.hasToken && !clearToken ? '私人令牌（已保存在钥匙串）' : '私人令牌'}
                              type="password"
                              value={tokenInput}
                              onChange={(e) => {
                                setTokenInput(e.target.value)
                                setClearToken(false)
                              }}
                              placeholder={gitCfg.hasToken && !clearToken ? '留空保持原令牌' : '输入私人令牌'}
                              error={isAuthIssue ? '令牌无效或已过期，请更新' : undefined}
                            />
                          </>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={testing}
                            disabled={!gitCfg.remoteUrl.trim()}
                            onClick={() => void handleTest()}
                          >
                            测试连接
                          </Button>
                          {gitCfg.hasToken && !clearToken && (
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => setClearToken(true)}
                            >
                              清除令牌
                            </Button>
                          )}
                        </div>

                        <Button type="submit" variant="primary" size="sm" loading={savingGit}>
                          保存配置
                        </Button>
                      </div>

                      {testResult && (
                        <div
                          className={`px-3 py-2 rounded-md text-footnote flex items-center gap-2 ${testResult.ok
                            ? 'bg-success-soft text-primary'
                            : 'bg-danger-soft text-danger'
                            }`}
                        >
                          {testResult.ok ? (
                            <CheckCircle2 className="w-4 h-4 text-success shrink-0" strokeWidth={1.75} />
                          ) : (
                            <AlertCircle className="w-4 h-4 text-danger shrink-0" strokeWidth={1.75} />
                          )}
                          <span className="break-all select-text">{testResult.msg}</span>
                        </div>
                      )}
                    </div>
                  </SettingsGroup>
                )}
                </>
              )}
              {tab === 'notifications' && (
                <>
                  {notifPrefs && (
                    <>
                      <SettingsGroup title="通知方式">
                        <SettingsRow
                          label="系统通知"
                          description="显示在系统通知中心"
                          control={
                            <Switch
                              checked={notifPrefs.systemNotification}
                              onChange={(v) => void patchNotifPrefs({ systemNotification: v })}
                              ariaLabel="系统通知"
                            />
                          }
                        />
                        <SettingsRow
                          label="桌面悬浮提醒"
                          description="在其他应用上方显示，不抢输入焦点"
                          control={
                            <Switch
                              checked={notifPrefs.floatingPopup}
                              onChange={(v) => void patchNotifPrefs({ floatingPopup: v })}
                              ariaLabel="桌面悬浮提醒"
                            />
                          }
                        />
                        <SettingsRow
                          label="提示音"
                          description="同一次提醒只播放一次"
                          control={
                            <Switch
                              checked={notifPrefs.soundEnabled}
                              onChange={(v) => void patchNotifPrefs({ soundEnabled: v })}
                              ariaLabel="提示音"
                            />
                          }
                        />
                        {!notifPrefs.systemNotification && !notifPrefs.floatingPopup && (
                        <div className="px-4 py-2.5 bg-warning-soft text-footnote text-primary flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-warning shrink-0" strokeWidth={1.75} />
                          <span>两种提醒弹窗均已关闭，到期提醒仍可在待办列表和桌面小工具中查看。</span>
                        )
                      )}
                      {notifSaveError && (
                        <div className="px-4 py-2.5 bg-danger-soft text-footnote text-danger flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                          <span>{notifSaveError}</span>
                        </div>
                      )}
                      <div className="px-4 py-3 flex flex-wrap items-center gap-3">
                        <Button
                          variant="secondary"
                          size="sm"
                          data-guide-target="test-notification"
                          icon={<BellRing className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => {
                            void window.api.testNotification()
                            onToast('已发送测试请求', 'info')
                          }}
                        >
                          测试通知
                        </Button>
                        <Button
                          variant="link"
                          size="sm"
                          icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => void window.api.openOsNotificationSettings()}
                        >
                          系统通知设置
                        </Button>
                      </div>
                    </SettingsGroup>

                    <SettingsGroup title="新建提醒的默认值">
                      <SettingsRow
                        label="默认间隔"
                        description="选择间隔提醒时使用"
                        control={
                          <div className="w-32">
                            <DropdownSelect
                              ariaLabel="默认间隔"
                              value={String(notifPrefs.defaultIntervalMinutes ?? 45)}
                              options={DEFAULT_INTERVAL_OPTIONS}
                              onChange={(v) => void patchNotifPrefs({ defaultIntervalMinutes: Number(v) })}
                            />
                          </div>
                        }
                      />
                      <SettingsRow
                        label="稍后提醒"
                        description="只延后这一次，不打乱后续间隔节奏"
                        control={
                          <div className="w-32">
                            <DropdownSelect
                              ariaLabel="稍后提醒时长"
                              value={String(notifPrefs.defaultSnoozeMinutes ?? 5)}
                              options={DEFAULT_SNOOZE_OPTIONS}
                              onChange={(v) => void patchNotifPrefs({ defaultSnoozeMinutes: Number(v) })}
                            />
                          </div>
                        }
                      />
                      <SettingsRow
                        label="仅周一至周五"
                        description="仅用于新建的间隔提醒"
                        control={
                          <Switch
                            checked={(notifPrefs.defaultIntervalDays ?? 'weekdays') === 'weekdays'}
                            onChange={(v) =>
                              void patchNotifPrefs({ defaultIntervalDays: v ? 'weekdays' : 'daily' })
                            }
                            ariaLabel="仅周一至周五"
                          />
                        }
                      />
                      <SettingsRow
                        label="默认生效时段"
                        description="超出时段自动顺延至下一个生效窗口"
                        control={
                          <div className="flex items-center gap-1.5">
                            <div className="w-24">
                              <DropdownSelect
                                ariaLabel="默认生效开始时间"
                                value={String(notifPrefs.defaultIntervalWindowStart ?? 540)}
                                options={buildHalfHourTimeOptions(notifPrefs.defaultIntervalWindowStart)}
                                onChange={(v) =>
                                  void patchNotifPrefs({ defaultIntervalWindowStart: Number(v) })
                                }
                              />
                            </div>
                            <span className="text-caption text-tertiary">–</span>
                            <div className="w-24">
                              <DropdownSelect
                                ariaLabel="默认生效结束时间"
                                value={String(notifPrefs.defaultIntervalWindowEnd ?? 1080)}
                                options={buildHalfHourTimeOptions(notifPrefs.defaultIntervalWindowEnd)}
                                onChange={(v) =>
                                  void patchNotifPrefs({ defaultIntervalWindowEnd: Number(v) })
                                }
                              />
                            </div>
                          </div>
                        }
                      />
                      <div className="px-4 py-3 space-y-2.5">
                        <div className="px-3 py-2 rounded-lg bg-accent-soft text-footnote text-accent">
                          更改默认值只影响新建提醒。每条提醒创建或编辑时均可单独调整。
                        </div>
                        <Button
                          variant="link"
                          size="sm"
                          onClick={() => {
                            void window.api.openWidget()
                            void handleRequestClose()
                          }}
                        >
                          按默认值新建间隔提醒 →
                        </Button>
                      </div>
                    </SettingsGroup>
                  </>

                      {/* Card 3: Status */}
                      <SettingsGroup title="同步状态">
                        <SettingsRow
                          label="当前状态"
                          description={syncStatus.lastError || undefined}
                          control={
                            <span
                              className={`text-body font-medium ${syncStatus.state === 'blocked' || syncStatus.state === 'error'
                                ? 'text-danger'
                                : syncStatus.state === 'synced'
                                  ? 'text-success'
                                  : 'text-primary'
                                }`}
                            >
                              {syncStateLabel[syncStatus.state]}
                            </span>
                          }
                        />
                        <SettingsRow
                          label="上次成功"
                          control={
                            <span className="text-footnote text-secondary tabular-nums">
                              {syncStatus.lastSyncedAt ? formatDateTime(syncStatus.lastSyncedAt) : '尚未同步'}
                            </span>
                          }
                        />
                        <SettingsRow
                          label="下次计划同步"
                          control={
                            <span className="text-footnote text-secondary tabular-nums">
                              {syncStatus.nextSyncAt ? formatDateTime(syncStatus.nextSyncAt) : '—'}
                            </span>
                          }
                        />
                        <SettingsRow
                          label="提交差异"
                          description={`本地待推送 ${syncStatus.ahead} · 远端新增 ${syncStatus.behind}`}
                          control={
                            <Button
                              variant="primary"
                              size="sm"
                              loading={syncStatus.state === 'syncing'}
                              icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void onSyncNow().then(() => loadAll())}
                            >
                              立即同步
                            </Button>
                          }
                        />
                      </SettingsGroup>

                      {/* Card 4: Collapsible Advanced + Sync Logs */}
                      <div className="rounded-xl mv-surface-card overflow-hidden">
                        <Button variant="plain" size="sm"
                          type="button"
                          onClick={() => setAdvancedOpen((v) => !v)}
                          className="w-full h-11 px-4 flex items-center !justify-between text-body font-medium text-primary hover:bg-subtle transition-colors"
                        >
                          <span>高级与同步日志</span>
                          <ChevronRight
                            className="w-4 h-4 text-secondary mv-chevron"
                            data-open={advancedOpen}
                            strokeWidth={1.75}
                          />
                        </Button>

                        {/* 3. Sync (Status first -> Remote Repo -> Auto Schedule -> Advanced -> Unified Bottom Bar) */}
                        {tab === 'sync' && gitCfg && (
                          <form onSubmit={(e) => void handleSaveGit(e)} className="space-y-5">
                            {/* Card 1: Status (always visible at top) */}
                            <SettingsGroup title="同步状态">
                              <SettingsRow
                                label="当前状态"
                                description={syncStatus.lastError || undefined}
                                control={
                                  <span
                                    className={`text-body font-medium ${syncStatus.state === 'blocked' || syncStatus.state === 'error'
                                      ? 'text-danger'
                                      : syncStatus.state === 'synced'
                                        ? 'text-success'
                                        : 'text-primary'
                                      }`}
                                  >
                                    {syncStateLabel[syncStatus.state]}
                                  </span>
                                }
                              />
                              <SettingsRow
                                label="上次成功"
                                control={
                                  <span className="text-footnote text-secondary tabular-nums">
                                    {syncStatus.lastSyncedAt ? formatDateTime(syncStatus.lastSyncedAt) : '尚未同步'}
                                  </span>
                                }
                              />
                              <SettingsRow
                                label="下次计划同步"
                                control={
                                  <span className="text-footnote text-secondary tabular-nums">
                                    {syncStatus.nextSyncAt ? formatDateTime(syncStatus.nextSyncAt) : '—'}
                                  </span>
                                }
                              />
                              <SettingsRow
                                label="提交差异"
                                description={`本地待推送 ${syncStatus.ahead} · 远端新增 ${syncStatus.behind}`}
                                control={
                                  <div className="flex items-center gap-2">
                                    {syncStatus.state === 'paused' ? (
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        icon={<Play className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                        onClick={() => void onResumeSync()}
                                      >
                                        恢复同步
                                      </Button>
                                    ) : (
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        icon={<Pause className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                        onClick={() => void onPauseSync()}
                                      >
                                        暂停
                                      </Button>
                                    )}
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      loading={syncStatus.state === 'syncing'}
                                      icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                      onClick={() => void onSyncNow().then(() => loadAll('sync', false))}
                                    >
                                      立即同步
                                    </Button>
                                  </div>
                                }
                              />
                            </SettingsGroup>

                            {/* Card 2: Remote Repo */}
                            <SettingsGroup title="远程仓库">
                              <div className="p-4 space-y-3">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                  <div className="sm:col-span-2">
                                    <TextField
                                      label="仓库地址"
                                      value={gitCfg.remoteUrl}
                                      onChange={(e) => setGitCfg({ ...gitCfg, remoteUrl: e.target.value })}
                                      placeholder="https://gitee.com/username/my-notes.git"
                                      error={isUrlIssue ? '请检查远程仓库地址是否正确' : undefined}
                                    />
                                    <SettingsRow
                                      label="Git 可执行文件路径"
                                      description="留空自动使用系统 git"
                                      control={
                                        <div className="w-56">
                                          <TextField
                                            value={gitCfg.gitBinaryPath}
                                            onChange={(e) => setGitCfg({ ...gitCfg, gitBinaryPath: e.target.value })}
                                            onBlur={() =>
                                              void patchGitOption({ gitBinaryPath: gitCfg.gitBinaryPath })
                                            }
                                            placeholder="自动检测"
                                          />
                                        </div>
                                      }
                                    />
                                    <SettingsRow
                                      label="压缩同步历史"
                                      description={
                                        stats
                                          ? `当前 .git 占用 ${formatBytes(stats.gitBytes)}${suggestCompact ? '（建议压缩）' : ''}`
                                          : '合并历史二进制快照以释放空间'
                                      }
                                      control={
                                        <Button
                                          variant="secondary"
                                          size="sm"
                                          loading={maintaining}
                                          icon={<Archive className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                          onClick={() => void handleCompressHistory()}
                                        >
                                          压缩历史
                                        </Button>
                                      }
                                    />

                                    <div className="p-4 space-y-2">
                                      <div className="flex items-center justify-between">
                                        <span className="text-footnote font-medium text-secondary">
                                          同步日志（最近 50 条）
                                        </span>
                                        <Button
                                          variant="plain"
                                          size="sm"
                                          icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                          onClick={() => void handleCopyDiagnostics()}
                                        >
                                          复制诊断信息
                                        </Button>
                                      </div>

                                      {logs.length === 0 ? (
                                        <div className="py-4 text-center text-caption text-tertiary">暂无同步记录</div>
                                      ) : (
                                        <div className="max-h-48 overflow-y-auto rounded-md border border-separator">
                                          <table className="w-full text-caption border-collapse">
                                            <thead>
                                              <tr className="bg-sidebar text-secondary text-left border-b border-separator">
                                                <th className="py-1.5 px-2 font-medium">时间</th>
                                                <th className="py-1.5 px-2 font-medium">结果</th>
                                                <th className="py-1.5 px-2 font-medium">摘要</th>
                                                <th className="py-1.5 px-2 font-medium text-right">耗时</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-separator">
                                              {logs.map((log) => (
                                                <tr key={log.id} className="text-primary">
                                                  <td className="py-1.5 px-2 text-secondary tabular-nums whitespace-nowrap">
                                                    {formatDateTime(log.syncedAt).slice(5)}
                                                  </td>
                                                  <td className="py-1.5 px-2 whitespace-nowrap">
                                                    <span
                                                      className={
                                                        log.status === 'error'
                                                          ? 'text-danger'
                                                          : log.status === 'conflict_copies'
                                                            ? 'text-warning'
                                                            : 'text-success'
                                                      }
                                                    >
                                                      {log.status === 'error'
                                                        ? '失败'
                                                        : log.status === 'conflict_copies'
                                                          ? '含冲突'
                                                          : log.status === 'merged'
                                                            ? '已合并'
                                                            : log.status === 'noop'
                                                              ? '无变化'
                                                              : '成功'}
                                                    </span>
                                                  </td>
                                                  <td
                                                    title={log.message}
                                                    className="py-1.5 px-2 truncate max-w-[240px]"
                                                  >
                                                    {log.message}
                                                  </td>
                                                  <td className="py-1.5 px-2 text-right text-secondary tabular-nums whitespace-nowrap">
                                                    {log.durationMs}ms
                                                  </td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </SatinCollapse>
                              </div>
                          </form>
                        )}

                        {/* 4. Data & Backup */}
                        {tab === 'storage' && stats && (
                          <div className="space-y-5">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                              <StatTile label="笔记" value={String(stats.noteCount)} />
                              <StatTile
                                label="数据库快照"
                                value={formatBytes(stats.snapshotDbBytes || stats.workingDbBytes)}
                              />
                              <StatTile label="图片附件" value={formatBytes(stats.assetsBytes)} />
                              <StatTile label="Git 历史" value={formatBytes(stats.gitBytes)} />
                            </div>

                            {gitCfg.authType === 'https_token' && (
                              <>
                                <TextField
                                  label="用户名"
                                  value={gitCfg.username}
                                  onChange={(e) => setGitCfg({ ...gitCfg, username: e.target.value })}
                                  placeholder="Gitee / GitHub 用户名"
                                />
                                <TextField
                                  label={gitCfg.hasToken && !clearToken ? '私人令牌（已保存在钥匙串）' : '私人令牌'}
                                  type="password"
                                  value={tokenInput}
                                  onChange={(e) => {
                                    setTokenInput(e.target.value)
                                    setClearToken(false)
                                  }}
                                  placeholder={gitCfg.hasToken && !clearToken ? '留空保持原令牌' : '输入私人令牌'}
                                  error={isAuthIssue ? '令牌无效或已过期，请更新' : undefined}
                                />
                              </>
                            )}
                          </div>

                    {gitCfg.hasToken && (
                          <div className="flex items-center justify-between text-caption px-0.5">
                            <span className={clearToken ? 'text-warning' : 'text-success'}>
                              {clearToken ? '保存后清除已存私人令牌' : '私人令牌已加密保存于钥匙串'}
                            </span>
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              data-guide-target="sync-logs-copy"
                              onClick={() => {
                                setClearToken((v) => !v)
                                setTokenInput('')
                              }}
                            >
                              {clearToken ? '取消清除' : '清除令牌'}
                            </Button>
                          </div>
                        )}

                        {testResult && (
                          <div
                            className={`px-3 py-2 rounded-md text-footnote flex items-center gap-2 ${testResult.ok
                              ? 'bg-success-soft text-primary'
                              : 'bg-danger-soft text-danger'
                              }`}
                          >
                            {testResult.ok ? (
                              <CheckCircle2 className="w-4 h-4 text-success shrink-0" strokeWidth={1.75} />
                            ) : (
                              <AlertCircle className="w-4 h-4 text-danger shrink-0" strokeWidth={1.75} />
                            )}
                            <span className="break-all select-text">{testResult.msg}</span>
                          </div>
                        )}
                      </SettingsGroup>

                      {/* Card 3: Automatic Schedule */}
                      <SettingsGroup title="自动同步">
                        <SettingsRow
                          label="启用定时同步"
                          description="后台定时同步数据库快照与图片"
                          control={
                            <Switch
                              checked={gitCfg.autoSyncEnabled}
                              onChange={(v) => void patchGitOption({ autoSyncEnabled: v })}
                              ariaLabel="启用定时同步"
                            />
                          }
                        />
                        <SettingsRow
                          label="同步频率"
                          control={
                            <SegmentedControl<string>
                              value={String(
                                [5, 15, 30, 60].includes(gitCfg.syncIntervalMinutes)
                                  ? gitCfg.syncIntervalMinutes
                                  : 15
                              )}
                              onChange={(v) => void patchGitOption({ syncIntervalMinutes: Number(v) })}
                              options={[
                                { value: '5', label: '5 分钟' },
                                { value: '15', label: '15 分钟' },
                                { value: '30', label: '30 分钟' },
                                { value: '60', label: '60 分钟' }
                              ]}
                            />
                          }
                        />
                        <SettingsRow
                          label="编辑后等待"
                          description="停止输入达到此时长后触发同步"
                          control={
                            <SegmentedControl<string>
                              value={String(
                                [30, 60, 180, 300].includes(gitCfg.debounceSeconds)
                                  ? gitCfg.debounceSeconds
                                  : 60
                              )}
                              onChange={(v) => void patchGitOption({ debounceSeconds: Number(v) })}
                              options={[
                                { value: '30', label: '30 秒' },
                                { value: '60', label: '1 分钟' },
                                { value: '180', label: '3 分钟' },
                                { value: '300', label: '5 分钟' }
                              ]}
                            />
                          }
                        />
                        <SettingsRow
                          label="退出时同步"
                          description="有未同步更改时在关闭前自动提交上传"
                          control={
                            <Switch
                              checked={gitCfg.syncOnQuit}
                              onChange={(v) => void patchGitOption({ syncOnQuit: v })}
                              ariaLabel="退出时同步"
                            />
                          }
                        />
                      </SettingsGroup>
              )}

                      {/* Card 4: Collapsible Advanced + Sync Logs */}
                      <div className="rounded-xl mv-surface-card overflow-hidden">
                        <Button
                          variant="plain"
                          size="sm"
                          type="button"
                          data-guide-section="高级与同步日志"
                          onClick={() => setAdvancedOpen((v) => !v)}
                          className="w-full h-11 px-4 flex items-center !justify-between text-body font-medium text-primary hover:bg-subtle transition-colors"
                        >
                          <span>高级与同步日志</span>
                          <ChevronRight
                            className="w-4 h-4 text-secondary mv-chevron"
                            data-open={advancedOpen}
                            strokeWidth={1.75}
                          />
                        </Button>

                        <SettingsGroup title="接口与密钥">
                          <div className="p-4 space-y-3.5">
                            <div className="space-y-1">
                              <label className="block text-footnote font-medium text-secondary">
                                接口地址 (Base URL)
                              </label>
                              <div className="flex items-center gap-2">
                                <div className="flex-1 min-w-0">
                                  <TextField
                                    value={gitCfg.gitBinaryPath}
                                    onChange={(e) => setGitCfg({ ...gitCfg, gitBinaryPath: e.target.value })}
                                    placeholder="自动检测"
                                  />
                                </div>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="md"
                                  loading={fetchingAiModels}
                                  icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                  onClick={() => void handleFetchAiModels()}
                                >
                                  获取模型
                                </Button>
                              </div>
                              <p className="text-caption text-tertiary">
                                自动补全路径并拉取模型，兼容 Ollama
                              </p>
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <label className="block text-footnote font-medium text-secondary">
                                  模型名称 (Model)
                                </label>
                                {aiModels.length > 0 && (
                                  <span className="text-caption text-success tabular-nums">
                                    已发现 {aiModels.length} 个模型
                                  </span>
                                )}
                              </div>

                              {aiModels.length > 0 && (
                                <DropdownSelect
                                  ariaLabel="从已获取的模型列表中选择"
                                  searchable
                                  searchPlaceholder="搜索模型名称…"
                                  value={aiCfg.model}
                                  options={aiModels.map((m) => ({
                                    value: m.id,
                                    label: m.id,
                                    hint: m.ownedBy
                                  }))}
                                  placeholder="点击从自动获取的列表中选择模型…"
                                  menuWidthClass="w-80"
                                  onChange={(val) => setAiCfg({ ...aiCfg, model: val })}
                                />
                              )}

                              <TextField
                                value={aiCfg.model}
                                onChange={(e) => setAiCfg({ ...aiCfg, model: e.target.value })}
                                placeholder={
                                  aiModels.length > 0
                                    ? '或手动输入模型 ID'
                                    : '输入模型名，或点「获取模型」'
                                }
                              />

                              {aiModelsNote && (
                                <div
                                  className={`px-2.5 py-1.5 rounded-md text-caption flex items-center gap-1.5 mv-slide-down ${aiModelsNote.ok
                                    ? 'bg-success-soft text-success'
                                    : 'bg-warning-soft text-primary'
                                    }`}
                                >
                                  {aiModelsNote.ok ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                                  ) : (
                                    <AlertCircle className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
                                  )}
                                  <span className="break-all">{aiModelsNote.msg}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </SatinCollapse>
                      </div>

                      {/* Unified Sticky Bottom Action Bar for Git Connection Form */}
                      <div className="sticky bottom-0 z-10 -mx-4 md:-mx-8 px-4 md:px-8 py-3 bg-chrome/95 border-t border-separator flex flex-wrap items-center justify-between gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          data-guide-target="storage-health-btn"
                          loading={testing}
                          disabled={!gitCfg.remoteUrl.trim()}
                          icon={<PlugZap className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => void handleTest()}
                        >
                          测试连接
                        </Button>
                        <div className="flex items-center gap-2">
                          {isGitDirty && (
                            <Button
                              type="button"
                              variant="plain"
                              size="sm"
                              disabled={savingGit}
                              onClick={handleDiscardGitDraft}
                            >
                              放弃修改
                            </Button>
                          )}
                          <Button type="submit" variant="primary" size="sm" loading={savingGit}>
                            保存修改
                          </Button>
                        </div>
                      </div>
                    </form>
            )}

                  {/* 4. Data & Backup */}
                  {tab === 'storage' && stats && (
                    <div className="space-y-5">
                      {appConfig.currentVaultPath && (
                        <SettingsGroup title="笔记库位置">
                          <SettingsRow
                            label="当前目录"
                            description={appConfig.currentVaultPath}
                            control={
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(appConfig.currentVaultPath || '')
                                    onToast('仓库路径已复制', 'success')
                                  }}
                                >
                                  复制
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                  onClick={() => void window.api.openVaultInOs()}
                                >
                                  {appConfig.platform === 'darwin' ? '在访达中打开' : '打开目录'}
                                </Button>
                              </div>
                            }
                          />
                        </SettingsGroup>
                      )}

                      <SettingsGroup title="空间清理">
                        <SettingsRow
                          label="清理未引用图片"
                          description={`检测到 ${stats.orphanAttachmentCount} 个孤儿附件（${formatBytes(stats.orphanAttachmentBytes)}）`}
                          control={
                            <Button
                              variant="secondary"
                              size="sm"
                              data-guide-target="storage-clean-btn"
                              loading={maintaining}
                              disabled={stats.orphanAttachmentCount === 0}
                              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void handleCleanupOrphans()}
                            >
                              清理附件
                            </Button>
                          }
                        />
                      </SettingsGroup>
                    </div>

              {tab === 'storage' && (
                    <SettingsGroup title="内存管理">
                      <Suspense fallback={<div className="p-4 text-footnote text-tertiary">正在加载内存管理…</div>}>
                        <MemoryMonitorCard active={open && tab === 'storage'} onToast={onToast} />
                      </Suspense>
                    </SettingsGroup>
                  )}

                  {tab === 'tools' && toolGroups.map(({ title, actions }) => (
                    <SettingsGroup key={title} title={title}>
                      {actions.map(({ label, run }) => (
                        <Button
                          key={label}
                          variant="plain"
                          className="h-auto min-h-[42px] w-full justify-between gap-3 px-4 py-2 text-left text-body focus-visible:-outline-offset-2"
                          onClick={() => {
                            onClose()
                            run()
                          }}
                        >
                          <span className="text-primary">{label}</span>
                          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-tertiary" strokeWidth={1.75} />
                        </Button>
                      ))}
                    </SettingsGroup>
                  ))}

                  {/* 2.5 AI Assistant */}
                  {tab === 'ai' && aiCfg && (
                    <form onSubmit={(e) => void handleSaveAiConfig(e)} className="space-y-5">
                      <SettingsGroup title="AI 服务商">
                        <div className="p-3.5 space-y-2.5">
                          <div data-guide-target="ai-provider-grid" className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {AI_PROVIDER_PRESETS.map((preset) => {
                              const selected = aiCfg.provider === preset.id
                              return (
                                <button
                                  data-composite-row
                                  key={preset.id}
                                  type="button"
                                  onClick={() => handleSelectAiProvider(preset.id)}
                                  className={`text-left px-3 py-2.5 rounded-xl border transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] ${selected
                                      ? 'bg-ink text-on-ink border-ink shadow-xs'
                                      : 'bg-window hover:bg-subtle border-separator text-primary'
                                    }`}
                                >
                                  <div className="text-footnote font-semibold truncate">
                                    {preset.label}
                                  </div>
                                  <div
                                    className={`text-caption truncate mt-0.5 ${selected ? 'opacity-75' : 'text-tertiary'
                                      }`}
                                  >
                                    {preset.defaultModel || '自定义模型'}
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                          <p className="text-caption text-secondary px-0.5">
                            {getAiProviderPreset(aiCfg.provider).hint}
                          </p>
                        </div>
                      </SettingsGroup>

                      <SettingsGroup title="接口与密钥">
                        <div className="p-4 space-y-3.5">
                          <div className="space-y-1">
                            <label className="block text-footnote font-medium text-secondary">
                              接口地址 (Base URL)
                            </label>
                            <div className="flex items-center gap-2">
                              <div className="flex-1 min-w-0">
                                <TextField
                                  value={aiCfg.baseUrl}
                                  onChange={(e) => handleAiBaseUrlChange(e.target.value)}
                                  onPaste={(e) => {
                                    const pasted = e.clipboardData.getData('text').trim()
                                    const { url, apiKey } = parseAiPasteInput(pasted)
                                    if (url && apiKey) {
                                      e.preventDefault()
                                      handleAiBaseUrlChange(url)
                                      setAiKeyInput(apiKey)
                                      setClearAiKey(false)
                                      setTimeout(() => {
                                        void handleFetchAiModels({
                                          urlOverride: url,
                                          apiKeyOverride: apiKey,
                                          silent: true
                                        })
                                      }, 30)
                                    } else if (url) {
                                      setTimeout(() => {
                                        void handleFetchAiModels({ urlOverride: url, silent: true })
                                      }, 50)
                                    }
                                  }}
                                  placeholder="粘贴接口地址，支持同贴密钥"
                                />
                              </div>
                              <Button
                                type="button"
                                variant="secondary"
                                size="md"
                                loading={fetchingAiModels}
                                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                onClick={() => void handleFetchAiModels()}
                              >
                                获取模型
                              </Button>
                            </div>
                            <p className="text-caption text-tertiary">
                              自动补全路径并拉取模型，兼容 Ollama
                            </p>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <label className="block text-footnote font-medium text-secondary">
                                模型名称 (Model)
                              </label>
                              {aiModels.length > 0 && (
                                <span className="text-caption text-success tabular-nums">
                                  已发现 {aiModels.length} 个模型
                                </span>
                              )}
                            </div>

                            {aiModels.length > 0 && (
                              <DropdownSelect
                                ariaLabel="从已获取的模型列表中选择"
                                searchable
                                searchPlaceholder="搜索模型名称…"
                                value={aiCfg.model}
                                options={aiModels.map((m) => ({
                                  value: m.id,
                                  label: m.id,
                                  hint: m.ownedBy
                                }))}
                                placeholder="点击从自动获取的列表中选择模型…"
                                menuWidthClass="w-80"
                                onChange={(val) => setAiCfg({ ...aiCfg, model: val })}
                              />
                            )}

                            <TextField
                              value={aiCfg.model}
                              onChange={(e) => setAiCfg({ ...aiCfg, model: e.target.value })}
                              placeholder={
                                aiModels.length > 0
                                  ? '或手动输入模型 ID'
                                  : '输入模型名，或点「获取模型」'
                              }
                            />

                            {aiModelsNote && (
                              <div
                                className={`px-2.5 py-1.5 rounded-md text-caption flex items-center gap-1.5 mv-slide-down ${aiModelsNote.ok
                                    ? 'bg-success-soft text-success'
                                    : 'bg-warning-soft text-primary'
                                  }`}
                              >
                                {aiModelsNote.ok ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                                ) : (
                                  <AlertCircle className="w-3.5 h-3.5 text-warning shrink-0" strokeWidth={1.75} />
                                )}
                                <span className="break-all">{aiModelsNote.msg}</span>
                              </div>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <TextField
                              label={
                                aiCfg.provider === 'custom' || aiCfg.provider === 'ollama'
                                  ? 'API Key（选填）'
                                  : 'API Key'
                              }
                              type="password"
                              value={aiKeyInput}
                              onChange={(e) => {
                                setAiKeyInput(e.target.value)
                                if (e.target.value) setClearAiKey(false)
                              }}
                              onPaste={(e) => {
                                const pasted = e.clipboardData.getData('text').trim()
                                const { url, apiKey } = parseAiPasteInput(pasted)
                                if (url && apiKey) {
                                  e.preventDefault()
                                  handleAiBaseUrlChange(url)
                                  setAiKeyInput(apiKey)
                                  setClearAiKey(false)
                                  setTimeout(() => {
                                    void handleFetchAiModels({
                                      urlOverride: url,
                                      apiKeyOverride: apiKey,
                                      silent: true
                                    })
                                  }, 30)
                                } else if (pasted && aiCfg.baseUrl.trim() && aiModels.length === 0) {
                                  setTimeout(() => {
                                    void handleFetchAiModels({
                                      apiKeyOverride: pasted,
                                      silent: true
                                    })
                                  }, 50)
                                }
                              }}
                              placeholder={
                                aiCfg.provider === 'ollama'
                                  ? '本地 Ollama 通常留空'
                                  : aiCfg.provider === 'custom'
                                    ? aiCfg.hasApiKey && !clearAiKey
                                      ? '已保存，留空不变'
                                      : '无需鉴权可留空'
                                    : aiCfg.hasApiKey && !clearAiKey
                                      ? '已加密保存，留空不变'
                                      : '粘贴 API Key（sk-...）'
                              }
                            />

                            {aiCfg.hasApiKey && (
                              <div className="flex items-center justify-between text-caption px-0.5">
                                <span
                                  className={`inline-flex items-center gap-1 ${clearAiKey ? 'text-warning' : 'text-success'
                                    }`}
                                >
                                  <KeyRound className="w-3 h-3" strokeWidth={1.75} />
                                  <span>
                                    {clearAiKey
                                      ? '保存后清除已存密钥'
                                      : '密钥已加密保存于钥匙串'}
                                  </span>
                                </span>
                                <Button variant="danger" size="sm"
                                  type="button"
                                  onClick={() => {
                                    setClearAiKey((v) => !v)
                                    setAiKeyInput('')
                                  }}
                                >
                                  {clearAiKey ? '取消清除' : '清除密钥'}
                                </Button>
                              </div>
                            )}
                          </div>

                          <div className="pt-1 flex items-center gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              loading={testingAi}
                              data-guide-target="ai-test-connection"
                              icon={<PlugZap className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void handleTestAi()}
                            >
                              测试连接
                            </Button>
                            <Button type="submit" variant="primary" size="sm" loading={savingAi}>
                              保存配置
                            </Button>
                          </div>

                          {aiTestResult && (
                            <div
                              className={`px-3 py-2 rounded-lg text-caption flex items-center gap-2 ${aiTestResult.ok
                                ? 'bg-success-soft text-success'
                                : 'bg-danger-soft text-danger'
                                }`}
                            >
                              {aiTestResult.ok ? (
                                <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                              ) : (
                                <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                              )}
                              <span className="break-all select-text">{aiTestResult.msg}</span>
                            </div>
                          )}
                        </div>
                      </SettingsGroup>

                      <SettingsGroup title="写作风格与人格">
                        <SettingsRow
                          label="创造力温度"
                          description="严谨适合校对与总结，灵动适合续写与构思"
                          control={
                            <SegmentedControl<string>
                              value={
                                aiCfg.temperature <= 0.45
                                  ? '0.3'
                                  : aiCfg.temperature >= 0.9
                                    ? '1.0'
                                    : '0.7'
                              }
                              onChange={(v) => setAiCfg({ ...aiCfg, temperature: Number(v) })}
                              options={[
                                { value: '0.3', label: '严谨 0.3' },
                                { value: '0.7', label: '均衡 0.7' },
                                { value: '1.0', label: '灵动 1.0' }
                              ]}
                            />
                          }
                        />
                        <div className="px-4 py-3 space-y-2.5">
                          <div className="text-body font-medium text-primary">系统提示词 (System Prompt)</div>
                          <textarea
                            rows={3}
                            value={aiCfg.systemPrompt}
                            onChange={(e) => setAiCfg({ ...aiCfg, systemPrompt: e.target.value })}
                            placeholder="设定 AI 写作助手的语言风格与回答准则…"
                            className="w-full px-3 py-2 rounded-lg bg-window border border-separator text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/15 resize-none leading-relaxed select-text"
                          />
                          <div className="flex items-center justify-end">
                            <Button type="submit" variant="primary" size="sm" loading={savingAi}>
                              保存全部 AI 配置
                            </Button>
                          </div>
                        </div>
                      </SettingsGroup>
                    </form>
                  )}

                  {/* 5. About */}
                  {tab === 'about' && (
                    <div className="space-y-5">
                      <SettingsGroup title="关于 MarkVault">
                        <SettingsRow
                          label="版本"
                          description={
                            updateStatus?.runningHotBundle
                              ? `热更新生效中（内置底座 v${updateStatus.builtinVersion}）`
                              : 'Markdown 笔记应用'
                          }
                          control={
                    <div className="flex items-center gap-2">
                      <span className="text-body font-medium text-primary tabular-nums">
                        v{updateStatus?.currentVersion || '0.2.0'}
                      </span>
                      {updateStatus?.runningHotBundle && (
                        <span className="px-1.5 py-0.5 rounded-md text-caption font-medium bg-accent/15 text-accent">
                          热更新
                        </span>
                      }
                    />
                    <SettingsRow
                      label="当前仓库路径"
                      description={appConfig.currentVaultPath || '未打开'}
                      control={
                        appConfig.currentVaultPath ? (
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={async () => {
                                await navigator.clipboard.writeText(appConfig.currentVaultPath || '')
                                onToast('仓库路径已复制', 'success')
                              }}
                            >
                              复制
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                              onClick={() => void window.api.openVaultInOs()}
                            >
                              {appConfig.platform === 'darwin' ? '在访达中打开' : '打开目录'}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-caption text-tertiary">未打开</span>
                        )
                      }
                    />
                  </SettingsGroup>

                  <SettingsGroup title="软件更新">
                    <SettingsRow
                      label="检查更新"
                      description={
                        updateStatus?.phase === 'checking'
                          ? '正在连接更新服务器检查新版本…'
                          : updateStatus?.phase === 'downloading'
                            ? `正在下载热更新包 (${updateStatus.downloadPercent ?? 0}%)…`
                            : updateStatus?.phase === 'verifying'
                              ? '正在校验 Ed25519 数字签名与 SHA-256 哈希…'
                              : updateStatus?.phase === 'installing'
                                ? '正在原子解压并安装新版本…'
                                : updateStatus?.phase === 'ready-to-restart'
                                  ? `新版本 v${updateStatus.latestVersion || ''} 已安装就绪，重启后生效`
                                  : updateStatus?.phase === 'available-hot'
                                    ? `发现新版本 v${updateStatus.latestVersion || ''}，支持约 ${formatBytes(updateStatus.bundleSizeBytes || 0)} 秒级热更新`
                                    : updateStatus?.phase === 'available-full'
                                      ? `发现新版本 v${updateStatus.latestVersion || ''}（需下载新版安装包）`
                                      : updateStatus?.phase === 'up-to-date'
                                        ? `已是最新版本${updateStatus.lastCheckedAt ? ` · 上次检查 ${formatDateTime(updateStatus.lastCheckedAt)}` : ''}`
                                        : updateStatus?.phase === 'error'
                                          ? '检查或下载更新失败'
                                          : '支持约 4 MB 签名热更新，无需重复下载完整安装包'
                      }
                      control={
                        updateStatus?.phase === 'ready-to-restart' ? (
                          <Button
                            variant="primary"
                            size="sm"
                            icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={() => void handleRestartToApply()}
                          >
                            立即重启生效
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            data-guide-target="check-updates-btn"
                            loading={updateBusy}
                            icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={() => void handleCheckUpdates()}
                          >
                            {updateStatus?.phase === 'checking'
                              ? '检查中…'
                              : updateStatus?.phase === 'downloading'
                                ? `下载中 ${updateStatus.downloadPercent ?? 0}%`
                                : updateStatus?.phase === 'verifying'
                                  ? '校验中…'
                                  : updateStatus?.phase === 'installing'
                                    ? '安装中…'
                                    : '检查更新'}
                          </Button>
                        )
                      }
                    />

                    {updateStatus?.phase === 'available-hot' && (
                      <div className="px-4 py-3.5 bg-accent/5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-body font-semibold text-primary">
                              新版本 v{updateStatus.latestVersion}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-caption font-medium bg-accent/15 text-accent">
                              热更新 · {formatBytes(updateStatus.bundleSizeBytes || 0)}
                            </span>
                          </div>
                          <span className="text-caption text-tertiary">
                            Ed25519 签名校验 · 自动防崩溃回退
                          </span>
                        </div>
                        {updateStatus.releaseNotes && (
                          <div className="text-footnote text-secondary whitespace-pre-wrap leading-relaxed bg-window/80 border border-separator rounded-lg px-3 py-2.5 max-h-40 overflow-y-auto mv-thin-scroll select-text">
                            {updateStatus.releaseNotes}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={() => void handleOneClickHotUpdate()}
                          >
                            一键更新并重启
                          </Button>
                          <Button
                            variant="plain"
                            size="sm"
                            icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                            onClick={() => void window.api.openUpdateDownload(updateStatus.releasePageUrl)}
                          >
                            查看发布页
                          </Button>
                        </div>
                      </div>
                    )}

                    {(updateStatus?.phase === 'downloading' ||
                      updateStatus?.phase === 'verifying' ||
                      updateStatus?.phase === 'installing') && (
                        <div className="px-4 py-3 space-y-2 bg-subtle/40">
                          <div className="flex items-center justify-between text-caption text-secondary tabular-nums">
                            <span>
                              {updateStatus.phase === 'downloading'
                                ? '正在下载增量更新包…'
                                : updateStatus.phase === 'verifying'
                                  ? '正在验证数字签名与文件完整性…'
                                  : '正在写入更新包…'}
                            </span>
                            <span>
                              {updateStatus.totalBytes
                                ? `${formatBytes(updateStatus.downloadedBytes || 0)} / ${formatBytes(updateStatus.totalBytes)}`
                                : `${updateStatus.downloadPercent ?? 0}%`}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-separator overflow-hidden">
                            <div
                              className="h-full rounded-full bg-accent transition-[width] duration-150"
                              style={{ width: `${Math.min(100, Math.max(4, updateStatus.downloadPercent ?? 0))}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                          }
                        />
                        <SettingsRow
                          label="作者"
                          control={<span className="text-body text-secondary">{MARKVAULT_AUTHOR}</span>}
                        />
                        <SettingsRow
                          label="运行平台"
                          control={
                            <span className="text-body text-secondary">
                              {appConfig.platform === 'darwin'
                                ? 'macOS (Apple Silicon / Intel)'
                                : appConfig.platform === 'win32'
                                  ? 'Windows (x64 / ARM64)'
                                  : appConfig.platform}
                            </span>
                          }
                        />
                        <SettingsRow
                          label="当前仓库路径"
                          description={appConfig.currentVaultPath || '未打开'}
                          control={
                            appConfig.currentVaultPath ? (
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(appConfig.currentVaultPath || '')
                                    onToast('仓库路径已复制', 'success')
                                  }}
                                >
                                  复制
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon={<FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                  onClick={() => void window.api.openVaultInOs()}
                                >
                                  {appConfig.platform === 'darwin' ? '在访达中打开' : '打开目录'}
                                </Button>
                              </div>
                            ) : (
                              <span className="text-caption text-tertiary">未打开</span>
                            )
                          }
                        />
                      </SettingsGroup>

                      <SettingsGroup title="软件更新">
                        <SettingsRow
                          label="检查更新"
                          description={
                            updateStatus?.phase === 'checking'
                              ? '正在连接更新服务器检查新版本…'
                              : updateStatus?.phase === 'downloading'
                                ? `正在下载热更新包 (${updateStatus.downloadPercent ?? 0}%)…`
                                : updateStatus?.phase === 'verifying'
                                  ? '正在校验 Ed25519 数字签名与 SHA-256 哈希…'
                                  : updateStatus?.phase === 'installing'
                                    ? '正在原子解压并安装新版本…'
                                    : updateStatus?.phase === 'ready-to-restart'
                                      ? `新版本 v${updateStatus.latestVersion || ''} 已安装就绪，重启后生效`
                                      : updateStatus?.phase === 'available-hot'
                                        ? `发现新版本 v${updateStatus.latestVersion || ''}，支持约 ${formatBytes(updateStatus.bundleSizeBytes || 0)} 秒级热更新`
                                        : updateStatus?.phase === 'available-full'
                                          ? `发现新版本 v${updateStatus.latestVersion || ''}（需下载新版安装包）`
                                          : updateStatus?.phase === 'up-to-date'
                                            ? `已是最新版本${updateStatus.lastCheckedAt ? ` · 上次检查 ${formatDateTime(updateStatus.lastCheckedAt)}` : ''}`
                                            : updateStatus?.phase === 'error'
                                              ? '检查或下载更新失败'
                                              : '支持约 4 MB 签名热更新，无需重复下载完整安装包'
                          }
                          control={
                            updateStatus?.phase === 'ready-to-restart' ? (
                              <Button
                                variant="primary"
                                size="sm"
                                icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                                onClick={() => void handleRestartToApply()}
                              >
                                立即重启生效
                              </Button>
                        </div>
                  )}
                </div>

              {aiTestResult && (
                <div
                  className={`px-3 py-2 rounded-lg text-caption flex items-center gap-2 ${aiTestResult.ok
                    ? 'bg-success-soft text-success'
                    : 'bg-danger-soft text-danger'
                    }`}
                >
                  {aiTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={updateBusy}
                      icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handleCheckUpdates()}
                    >
                      {updateStatus?.phase === 'checking'
                        ? '检查中…'
                        : updateStatus?.phase === 'downloading'
                          ? `下载中 ${updateStatus.downloadPercent ?? 0}%`
                          : updateStatus?.phase === 'verifying'
                            ? '校验中…'
                            : updateStatus?.phase === 'installing'
                              ? '安装中…'
                              : '检查更新'}
                    </Button>
                  )
                  }
                    />
                </div>
                </SettingsGroup>

            {/* Unified Sticky Bottom Action Bar for AI Form */}
            <div className="sticky bottom-0 z-10 -mx-4 md:-mx-8 px-4 md:px-8 py-3 bg-chrome/95 border-t border-separator flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={testingAi}
                data-guide-target="ai-test-connection"
                icon={<PlugZap className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handleTestAi()}
              >
                测试连接
              </Button>
              <div className="flex items-center gap-2">
                {isAiDirty && (
                  <Button
                    type="button"
                    variant="plain"
                    size="sm"
                    disabled={savingAi}
                    onClick={handleDiscardAiDraft}
                  >
                    放弃修改
                  </Button>
                )}
                <Button type="submit" variant="primary" size="sm" loading={savingAi}>
                  保存修改
                </Button>
              </div>
            </div>
          </form>
          )
}

          {
            updateStatus?.phase === 'available-hot' && (
              <div className="px-4 py-3.5 bg-accent/5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-body font-semibold text-primary">
                      新版本 v{updateStatus.latestVersion}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-caption font-medium bg-accent/15 text-accent">
                      热更新 · {formatBytes(updateStatus.bundleSizeBytes || 0)}
                    </span>
                  </div>
                  <span className="text-caption text-tertiary">
                    Ed25519 签名校验 · 自动防崩溃回退
                  </span>
                </div>
                {updateStatus.releaseNotes && (
                  <div className="text-footnote text-secondary whitespace-pre-wrap leading-relaxed bg-window/80 border border-separator rounded-lg px-3 py-2.5 max-h-40 overflow-y-auto mv-thin-scroll select-text">
                    {updateStatus.releaseNotes}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleOneClickHotUpdate()}
                  >
                    一键更新并重启
                  </Button>
                  <Button
                    variant="plain"
                    size="sm"
                    icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void window.api.openUpdateDownload(updateStatus.releasePageUrl)}
                  >
                    查看发布页
                  </Button>
                </div>
              </div>
            )
          }

          {
            (updateStatus?.phase === 'downloading' ||
              updateStatus?.phase === 'verifying' ||
              updateStatus?.phase === 'installing') && (
              <div className="px-4 py-3 space-y-2 bg-subtle/40">
                <div className="flex items-center justify-between text-caption text-secondary tabular-nums">
                  <span>
                    {updateStatus.phase === 'downloading'
                      ? '正在下载增量更新包…'
                      : updateStatus.phase === 'verifying'
                        ? '正在验证数字签名与文件完整性…'
                        : '正在写入更新包…'}
                  </span>
                  <span>
                    {updateStatus.totalBytes
                      ? `${formatBytes(updateStatus.downloadedBytes || 0)} / ${formatBytes(updateStatus.totalBytes)}`
                      : `${updateStatus.downloadPercent ?? 0}%`}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-separator overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-150"
                    style={{ width: `${Math.min(100, Math.max(4, updateStatus.downloadPercent ?? 0))}%` }}
                  />
                </div>
              </div>
            )
          }

          {
            updateStatus?.phase === 'ready-to-restart' && (
              <div className="px-4 py-3 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-footnote text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>
                    v{updateStatus.latestVersion} 已校验并安装完成，重启后即可使用新版本。
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void handleRestartToApply()}
                >
                  立即重启生效
                </Button>
              </div>
            )
          }

          {
            updateStatus?.phase === 'available-full' && (
              <div className="px-4 py-3.5 bg-amber-500/10 space-y-2.5">
                <div className="text-body font-semibold text-primary">
                  发现大版本更新 v{updateStatus.latestVersion}
                </div>
                <p className="text-footnote text-secondary leading-relaxed">
                  此版本包含底层运行环境（Electron / SQLite 原生模块）升级，无法热更新，请下载新版安装包直接覆盖安装，笔记数据将自动保留。
                </p>
                {updateStatus.releaseNotes && (
                  <div className="text-footnote text-secondary whitespace-pre-wrap leading-relaxed bg-window/80 border border-separator rounded-lg px-3 py-2 max-h-36 overflow-y-auto mv-thin-scroll select-text">
                    {updateStatus.releaseNotes}
                  </div>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void window.api.openUpdateDownload()}
                >
                  前往下载新版安装包
                </Button>
              </div>
            )
          }

          {
            updateStatus?.phase === 'error' && updateStatus.error && (
              <div className="px-4 py-3 bg-danger/10 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-footnote text-danger min-w-0 flex-1">
                  <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span className="break-all">{updateStatus.error}</span>
                </div>
                <Button
                  variant="plain"
                  size="sm"
                  icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void window.api.openUpdateDownload(updateStatus.releasePageUrl)}
                >
                  打开发布页
                </Button>
              </div>
            )
          }

          <SettingsRow
            label="启动时自动检查更新"
            description="联网启动后在后台静默检查新版本，发现可用更新时轻提示"
            control={
              <Switch
                checked={updatePrefs.autoCheckEnabled}
                onChange={(checked) => void handleToggleAutoCheck(checked)}
                ariaLabel="启动时自动检查更新"
              />
            }
          />

          {
            updateStatus?.runningHotBundle && (
              <SettingsRow
                label="回退至内置版本"
                description={`当前运行热更新 v${updateStatus.currentVersion}，如遇异常可随时恢复安装包内置版本 v${updateStatus.builtinVersion}`}
                control={
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleRollbackHotUpdate()}
                  >
                    回退至 v{updateStatus.builtinVersion}
                  </Button>
                }
              />
            )
          }

          <SettingsRow
            label="更新源"
            description={
              updatePrefs.customFeedUrl
                ? `自定义：${updatePrefs.customFeedUrl}`
                : '默认使用 Gitee Releases（国内高速直连）'
            }
            control={
              <Button
                variant="plain"
                size="sm"
                onClick={() => setShowCustomFeed((v) => !v)}
              >
                {showCustomFeed ? '收起' : '自定义'}
              </Button>
            }
          />

          {
            showCustomFeed && (
              <div className="px-4 py-3 bg-subtle/40 space-y-2.5">
                <TextField
                  value={customFeedInput}
                  onChange={(e) => setCustomFeedInput(e.target.value)}
                  placeholder="留空默认 Gitee Releases，或填入自托管 markvault-update.json 地址"
                />
                <div className="flex items-center justify-end gap-2">
                  {updatePrefs.customFeedUrl && (
                    <Button
                      variant="plain"
                      size="sm"
                      disabled={savingFeedUrl}
                      onClick={() => void handleSaveCustomFeed('')}
                    >
                      恢复默认
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={savingFeedUrl}
                    onClick={() => void handleSaveCustomFeed(customFeedInput)}
                  >
                    保存更新源
                  </Button>
                </div>
              </div>
            )
          }
        </SettingsGroup >

        <SettingsGroup title="隐私与网络透明">
          <SettingsRow
            label="严格离线模式（完全断网）"
            description={
              networkAudit?.strictOfflineMode
                ? '已生效：底层已拦截全部外网请求（含更新检查、Git 同步、AI、网页工具与页面外链），笔记与本地工具完全不受影响'
                : '开启后将在应用底层拦截一切外部网络连接，可彻底断网安心使用，需要同步或更新时再临时关闭'
            }
            control={
              <div className="flex items-center gap-2.5">
                {networkAudit?.strictOfflineMode && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-caption font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    <WifiOff className="w-3 h-3" strokeWidth={2} />
                    已断网保护
                  </span>
                )}
                <Switch
                  checked={Boolean(networkAudit?.strictOfflineMode)}
                  disabled={togglingOffline}
                  onChange={(checked) => void handleToggleStrictOffline(checked)}
                  ariaLabel="严格离线模式"
                />
              </div>
            }
          />

          <div className="px-4 py-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-body font-medium text-primary">本次会话外网请求自查</div>
                <div className="text-caption text-tertiary mt-0.5 tabular-nums">
                  {networkAudit
                    ? `自 ${formatDateTime(networkAudit.sessionStartedAt)} 启动以来 · 已放行 ${networkAudit.totalAllowed} 次 · 已离线拦截 ${networkAudit.totalBlocked} 次${networkAudit.totalErrors > 0 ? ` · 失败 ${networkAudit.totalErrors} 次` : ''}`
                    : '正在加载会话审计数据…'}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void handleCopyNetworkAuditReport()}
                  disabled={!networkAudit}
                >
                  复制报告
                </Button>
                {networkAudit && networkAudit.entries.length > 0 && (
                  <Button
                    variant="plain"
                    size="sm"
                    icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleClearNetworkAudit()}
                  >
                    清空
                  </Button>
                )}
              </div>
            </div>

            {networkAudit && networkAudit.uniqueHosts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-caption">
                <span className="text-tertiary">本次触达域名：</span>
                {networkAudit.uniqueHosts.map((host) => (
                  <span
                    key={host}
                    className="px-2 py-0.5 rounded-md bg-subtle border border-separator font-mono text-secondary"
                  >
                    {host}
                  </span>
                ))}
              </div>
            )}

            {!networkAudit || networkAudit.entries.length === 0 ? (
              <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-start gap-2.5">
                <ShieldCheck
                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                  strokeWidth={1.75}
                />
                <div className="space-y-1">
                  <div className="text-footnote font-medium text-emerald-800 dark:text-emerald-200">
                    本次运行至今 0 次外部网络请求
                  </div>
                  <p className="text-caption text-secondary leading-relaxed">
                    MarkVault 无账号、无埋点、无后台上报；仅在你主动检查更新、Git 同步、调用 AI 或打开网页工具时才发起联网，并实时记录在此处供随时核验。
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-separator bg-window overflow-hidden">
                <div className="max-h-60 overflow-y-auto mv-thin-scroll divide-y divide-separator/70">
                  {networkAudit.entries.map((entry) => {
                    const timeLabel = new Date(entry.timestamp).toLocaleTimeString('zh-CN', {
                      hour12: false
                    })
                    return (
                      <div
                        key={entry.id}
                        className="px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption hover:bg-subtle/40"
                      >
                        <span className="font-mono text-tertiary tabular-nums shrink-0">
                          {timeLabel}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-subtle text-secondary shrink-0">
                          {NETWORK_SOURCE_LABELS[entry.source]}
                        </span>
                        <span className="font-mono text-tertiary shrink-0">{entry.method}</span>
                        <span
                          className="font-mono text-primary truncate min-w-0 flex-1 select-text"
                          title={`${entry.host}${entry.path}${entry.detail ? ` — ${entry.detail}` : ''}`}
                        >
                          {entry.host}
                          <span className="text-tertiary">{entry.path}</span>
                        </span>
                        {entry.outcome === 'blocked-offline' ? (
                          <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium shrink-0">
                            已离线拦截
                          </span>
                        ) : entry.outcome === 'error' ? (
                          <span
                            className="px-1.5 py-0.5 rounded-full bg-danger/15 text-danger font-medium shrink-0"
                            title={entry.detail}
                          >
                            失败
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono shrink-0">
                            {entry.statusCode ? `HTTP ${entry.statusCode}` : 'OK'}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <p className="text-caption text-tertiary leading-relaxed">
              注：审计记录仅保存在当前内存会话中（退出即清空），URL 查询参数与令牌已自动脱敏；macOS 屏幕录制/辅助功能权限可完全拒绝，不影响核心写作功能。
            </p>
          </div>
        </SettingsGroup>

        <div className="rounded-xl mv-surface-card overflow-hidden">
          <Button
            variant="plain"
            size="sm"
            type="button"
            data-guide-section="核心技术"
            onClick={() => setTechDetailsOpen((v) => !v)}
            className="w-full h-11 px-4 flex items-center !justify-between text-body font-medium text-primary hover:bg-subtle transition-colors"
          >
            <span>技术架构与完整功能说明</span>
            <ChevronRight
              className="w-4 h-4 text-secondary mv-chevron"
              data-open={techDetailsOpen}
              strokeWidth={1.75}
            />
          </Button>

          <SatinCollapse open={techDetailsOpen}>
            <div className="border-t border-separator divide-y divide-separator">
              <SettingsRow
                label="桌面运行时"
                description="沙箱隔离与多窗口按需加载"
                control={<span className="text-caption font-mono text-secondary">Electron 45</span>}
              />
              <SettingsRow
                label="编辑器引擎"
                description="双引擎编辑，内置公式与图表"
                control={<span className="text-caption font-mono text-secondary">React 19 / PM</span>}
              />
              <SettingsRow
                label="本地存储"
                description="SQLite 持久化、全文检索与自动备份"
                control={<span className="text-caption font-mono text-secondary">SQLite + FTS5</span>}
              />
              <SettingsRow
                label="格式与扩展"
                description="多格式离线导入导出与 AI 写作"
                control={<span className="text-caption font-mono text-secondary">Offline I/O</span>}
              />
              <div className="p-4 space-y-2.5">
                {[
                  {
                    title: '后台同步',
                    detail: '在后台生成快照和合并笔记。两端同时修改一篇笔记时会保留冲突副本。'
                  },
                  {
                    title: '截图与贴图',
                    detail: '可按窗口截图、放大取色、打码和标注。截图也可以置顶显示。'
                  },
                  {
                    title: '内存管理',
                    detail: '可在「数据与备份」切换内存策略和手动清理缓存。'
                  },
                  {
                    title: '凭据与笔记锁定',
                    detail: '凭据由系统加密存储。可以锁定笔记，插件在沙箱中运行。'
                  },
                  {
                    title: '快捷键与托盘',
                    detail: 'macOS 和 Windows 都支持全局快捷键和托盘菜单。'
                  }
                ].map((item) => (
                  <div
                    key={item.title}
                    className="p-3 rounded-lg bg-subtle/60 border border-separator/70 space-y-1"
                  >
                    <div className="text-body font-semibold text-primary">{item.title}</div>
                    <p className="text-footnote text-secondary leading-relaxed">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </SatinCollapse>
        </div>
      </div >
            )}
    </div >
          </div >
        </div >
      </div >
    </Sheet >
  )
}

function ThemePreview({ theme }: { theme: ThemeMode }) {
  const palettes = theme === 'system' ? [THEME_PALETTES.light, THEME_PALETTES.dark] : [THEME_PALETTES[theme]]
  return (
    <div aria-hidden="true" className="mb-2 flex h-12 overflow-hidden rounded-md border border-separator-strong">
      {palettes.map((palette) => (
        <div
          key={palette.label}
          className="flex min-w-0 flex-1"
          style={{ backgroundColor: palette.window, color: palette.text }}
        >
          <div className="w-1/3 space-y-1 p-1.5" style={{ backgroundColor: palette.sidebar }}>
            <div className="h-1 w-1 rounded-full" style={{ backgroundColor: palette.accent }} />
            <div className="h-1 w-full rounded-xs bg-current opacity-30" />
            <div className="h-1 w-3/4 rounded-xs" style={{ backgroundColor: palette.accent }} />
          </div>
          <div className="flex-1 space-y-1.5 p-2">
            <div className="h-1.5 w-2/3 rounded-xs bg-current opacity-90" />
            <div className="h-1 w-full rounded-xs bg-current opacity-40" />
            <div className="h-1 w-4/5 rounded-xs bg-current opacity-25" />
          </div>
        </div>
      ))}
    </div>
  )
}

const SettingsGroup: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children
}) => (
  <div className="space-y-2">
    <div data-guide-section={title} className="px-1.5 text-footnote font-semibold text-secondary tracking-wide">{title}</div>
    <div className="mv-card divide-y divide-separator overflow-hidden">
      {children}
    </div>
  </div>
)

const SettingsRow: React.FC<{
  label: string
  description?: string
  control: React.ReactNode
}> = ({ label, description, control }) => (
  <div className="min-h-[48px] px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div className="min-w-0 flex-1 basis-[200px]">
      <div className="text-body font-medium text-primary">{label}</div>
      {description && <div className="text-footnote text-tertiary mt-0.5">{description}</div>}
    </div>
    <div className="shrink-0">{control}</div>
  </div>
)

const StatTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="p-3.5 rounded-xl mv-surface-card">
    <div className="text-footnote text-secondary">{label}</div>
    <div className="mt-1 text-headline text-primary tabular-nums">{value}</div>
  </div>
)
