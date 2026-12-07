import { CloseButton } from '../ui'
import React, { useEffect, useRef, useState } from 'react'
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
  X
} from 'lucide-react'
import type {
  AiConfig,
  AiModelOption,
  AiProviderPreset,
  AppConfig,
  AppMemoryStats,
  GitAuthType,
  GitConfig,
  HealthCheckReport,
  LocalBackupInfo,
  NotificationPreferences,
  SyncLog,
  SyncStatus,
  ThemeMode,
  VaultStats
} from '@shared/types'
import { AI_PROVIDER_PRESETS, getAiProviderPreset, parseAiPasteInput } from '@shared/aiPresets'
import { AppearancePreferences, EditorPreferences, GeneralPreferences } from './WorkspacePreferences'
import { MemoryMonitorCard } from './MemoryMonitorCard'
import { ShortcutList } from './ShortcutSheet'
import { formatBytes, formatDateTime } from '../utils/format'
import {
  Button,
  IconButton,
  DropdownSelect,
  SatinCollapse,
  SegmentedControl,
  Select,
  Sheet,
  Switch,
  TextField,
  Tooltip,
  useConfirm
} from '../ui'

export type SettingsTab = 'general' | 'appearance' | 'editor' | 'ai' | 'sync' | 'notifications' | 'shortcuts' | 'storage' | 'about'

interface SettingsModalProps {
  open: boolean
  initialTab?: SettingsTab
  highlightSyncIssue?: boolean
  expandSyncLogs?: boolean
  appConfig: AppConfig
  syncStatus: SyncStatus
  onClose: () => void
  onAppConfigUpdated: (cfg: AppConfig) => void
  onSyncNow: () => Promise<unknown>
  onPauseSync: () => Promise<void>
  onResumeSync: () => Promise<void>
  onStatsRefresh: () => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const COMPACT_SUGGEST_BYTES = 300 * 1024 * 1024

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'sync',
  highlightSyncIssue = false,
  expandSyncLogs = false,
  appConfig,
  syncStatus,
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
  const contentScrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (contentScrollRef.current) {
      contentScrollRef.current.scrollTop = 0
    }
  }, [tab])
  const [gitCfg, setGitCfg] = useState<GitConfig | null>(null)
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [testing, setTesting] = useState(false)
  const [savingGit, setSavingGit] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const [stats, setStats] = useState<VaultStats | null>(null)
  const [logs, setLogs] = useState<SyncLog[]>([])
  const [health, setHealth] = useState<HealthCheckReport | null>(null)
  const [backups, setBackups] = useState<LocalBackupInfo[]>([])
  const [memoryStats, setMemoryStats] = useState<AppMemoryStats | null>(null)
  const [maintaining, setMaintaining] = useState(false)
  const [deviceName, setDeviceName] = useState(appConfig.deviceName)

  // AI Assistant Configuration State
  const [aiCfg, setAiCfg] = useState<AiConfig | null>(null)
  const [aiKeyInput, setAiKeyInput] = useState('')
  const [clearAiKey, setClearAiKey] = useState(false)
  const [testingAi, setTestingAi] = useState(false)
  const [savingAi, setSavingAi] = useState(false)
  const [fetchingAiModels, setFetchingAiModels] = useState(false)
  const [aiModels, setAiModels] = useState<AiModelOption[]>([])
  const [aiModelsNote, setAiModelsNote] = useState<{ ok: boolean; msg: string } | null>(null)
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; msg: string } | null>(null)

  const loadAll = async () => {
    const [g, s, l, b, ai, np, mem] = await Promise.all([
      window.api.getGitConfig(),
      window.api.getVaultStats(),
      window.api.listSyncLogs(),
      window.api.listLocalBackups(),
      window.api.getAiConfig(),
      window.api.getNotificationPrefs().catch(() => null),
      window.api.getMemoryStats().catch(() => null)
    ])
    setGitCfg(g)
    setStats(s)
    setLogs(l)
    setBackups(b)
    setAiCfg(ai)
    if (np) setNotifPrefs(np)
    if (mem) setMemoryStats(mem)
    setTokenInput('')
    setClearToken(false)
    setAiKeyInput('')
    setClearAiKey(false)
  }

  useEffect(() => {
    if (open) {
      setTab(initialTab)
      if (expandSyncLogs) setAdvancedOpen(true)
      setTestResult(null)
      setAiTestResult(null)
      setAiModels([])
      setAiModelsNote(null)
      void loadAll()
    }
  }, [open, initialTab, expandSyncLogs])

  const patchNotifPrefs = async (patch: Partial<NotificationPreferences>) => {
    if (!notifPrefs) return
    const next = { ...notifPrefs, ...patch }
    setNotifPrefs(next)
    try {
      const saved = await window.api.updateNotificationPrefs(patch)
      setNotifPrefs(saved)
    } catch (err) {
      onToast(`保存通知设置失败：${err instanceof Error ? err.message : String(err)}`, 'error')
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
    const next = { ...gitCfg, ...patch }
    setGitCfg(next)
    try {
      const updated = await window.api.updateGitConfig(patch)
      setGitCfg(updated)
    } catch (err) {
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
      await loadAll()
      await onStatsRefresh()
    } finally {
      setMaintaining(false)
    }
  }

  const handleCleanupOrphans = async () => {
    setMaintaining(true)
    try {
      const res = await window.api.cleanupOrphanAttachments()
      onToast(`已清理 ${res.removedFiles} 张未引用图片，释放 ${formatBytes(res.freedBytes)}`, 'success')
      await loadAll()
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
      await loadAll()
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
        await loadAll()
        await onStatsRefresh()
      }
    } catch (err) {
      onToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setMaintaining(false)
    }
  }

  const handleThemeChange = async (theme: ThemeMode) => {
    const updated = await window.api.setTheme(theme)
    onAppConfigUpdated(updated)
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
      setAiCfg(updated)
      setAiKeyInput('')
      setClearAiKey(false)
      onToast('AI 模型配置已安全保存', 'success')
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSavingAi(false)
    }
  }

  const navItems: Array<{
    id: SettingsTab
    label: string
    icon: React.FC<{ className?: string; strokeWidth?: number }>
  }> = [
    { id: 'general', label: '通用', icon: SlidersHorizontal },
    { id: 'appearance', label: '外观', icon: Palette },
    { id: 'editor', label: '编辑器', icon: PenLine },
    { id: 'ai', label: 'AI 模型', icon: Sparkles },
    { id: 'sync', label: '同步', icon: GitBranch },
    { id: 'notifications', label: '提醒与通知', icon: Bell },
    { id: 'shortcuts', label: '快捷键', icon: Keyboard },
    { id: 'storage', label: '数据与备份', icon: Database },
    { id: 'about', label: '关于', icon: Info }
  ]

  const isAuthIssue = highlightSyncIssue && syncStatus.errorKind === 'auth'
  const isUrlIssue = highlightSyncIssue && syncStatus.errorKind === 'not_found'
  const suggestCompact = Boolean(stats && stats.gitBytes > COMPACT_SUGGEST_BYTES)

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
      title="偏好设置"
      hideHeader
      size="xl"
      heightClass="h-[620px] max-h-[90vh]"
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Apple Settings Sidebar */}
        <div className="w-12 sm:w-[200px] shrink-0 bg-sidebar border-r border-separator p-1.5 sm:p-3 flex flex-col justify-between overflow-y-auto">
          <div className="space-y-1">
            <div className="hidden sm:block px-2.5 pt-1.5 pb-2.5 text-headline text-primary tracking-tight">偏好设置</div>
            {navItems.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <Tooltip key={item.id} label={item.label} side="right">
                  <button data-composite-row
                    type="button"
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setTab(item.id)
                      if (item.id === 'sync' || item.id === 'storage' || item.id === 'ai') {
                        void loadAll()
                      }
                    }}
                    className={`mv-keyboard-focus w-full h-8 px-0 sm:px-2.5 rounded-lg flex items-center justify-center sm:justify-start gap-2.5 text-body transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] select-none ${
                      active
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-secondary hover:bg-subtle hover:text-primary'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${active ? 'text-accent' : 'text-tertiary'}`}
                      strokeWidth={1.75}
                    />
                    <span className="hidden sm:inline truncate">{item.label}</span>
                  </button>
                </Tooltip>
              )
            })}
          </div>

          <p className="hidden sm:block px-2.5 py-2 text-caption text-tertiary">更改会立即生效</p>
        </div>

        {/* Right Panel */}
        <div className="flex-1 min-w-0 flex flex-col bg-window">
          <div className="h-[52px] shrink-0 px-5 border-b border-separator bg-window/90 backdrop-blur-sm flex items-center justify-between">
            <h3 className="text-headline text-primary">
              {navItems.find((n) => n.id === tab)?.label}
            </h3>
            <CloseButton label="关闭偏好设置" onClick={onClose} />
          </div>

          <div ref={contentScrollRef} className="flex-1 overflow-y-auto mv-thin-scroll px-4 py-5 md:px-8 bg-window">
            <div key={tab} className="space-y-5 mv-view-enter">
            {/* 1. General */}
            {tab === 'general' && (
              <>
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
              </>
            )}
            {tab === 'notifications' && (
              <>
                {notifPrefs && (
                  <SettingsGroup title="提醒与通知">
                    <SettingsRow
                      label="系统级通知"
                      description="待办到期或专注结束时通过操作系统发送推送"
                      control={
                        <Switch
                          checked={notifPrefs.systemNotification}
                          onChange={(v) => void patchNotifPrefs({ systemNotification: v })}
                          ariaLabel="系统级通知"
                        />
                      }
                    />
                    <SettingsRow
                      label="窗口顶部浮动提醒"
                      description="在应用与桌面浮窗顶部弹出免打扰横幅"
                      control={
                        <Switch
                          checked={notifPrefs.floatingPopup}
                          onChange={(v) => void patchNotifPrefs({ floatingPopup: v })}
                          ariaLabel="窗口顶部浮动提醒"
                        />
                      }
                    />
                    <SettingsRow
                      label="提示音效"
                      description="到期提醒时播放轻柔提示音"
                      control={
                        <Switch
                          checked={notifPrefs.soundEnabled}
                          onChange={(v) => void patchNotifPrefs({ soundEnabled: v })}
                          ariaLabel="提示音效"
                        />
                      }
                    />
                    <SettingsRow
                      label="测试与系统权限"
                      description="验证通知通道是否正常"
                      control={
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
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
            {tab === 'appearance' && (
              <>
              <SettingsGroup title="界面主题">
                <div className="p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-body font-medium text-primary">外观风格</div>
                      <div className="text-caption text-tertiary mt-0.5">
                        切换浅色、深色或跟随系统自动切换
                      </div>
                    </div>
                    <SegmentedControl<ThemeMode>
                      label="外观风格"
                      value={appConfig.theme}
                      onChange={(m) => void handleThemeChange(m)}
                      options={[
                        { value: 'system', label: '跟随系统' },
                        { value: 'light', label: '浅色' },
                        { value: 'dark', label: '深色' }
                      ]}
                    />
                  </div>

                  {/* Interactive macOS Theme Preview Swatches */}
                  <div className="grid grid-cols-3 gap-3 pt-1">
                    {(
                      [
                        { id: 'system' as ThemeMode, label: '跟随系统', desc: '自动日夜切换' },
                        { id: 'light' as ThemeMode, label: '浅色纸感', desc: '清爽护眼白' },
                        { id: 'dark' as ThemeMode, label: '深空灰雅', desc: '柔和护眼深灰' }
                      ]
                    ).map((opt) => {
                      const active = appConfig.theme === opt.id
                      return (
                        <button data-composite-row
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => void handleThemeChange(opt.id)}
                          className={`mv-keyboard-focus group text-left p-2.5 rounded-xl border transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] ${
                            active
                              ? 'border-accent bg-accent-soft/50 ring-2 ring-accent/20 shadow-card'
                              : 'border-separator bg-list/60 hover:border-separator-strong hover:bg-subtle/50'
                          }`}
                        >
                          <div className="h-14 rounded-lg overflow-hidden border border-separator-strong/80 flex mb-2 shadow-sm">
                            {opt.id === 'system' ? (
                              <>
                                <div className="w-1/2 h-full bg-preview-light-sidebar p-1.5 flex flex-col gap-1">
                                  <div className="flex gap-0.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-preview-red" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-preview-yellow" />
                                  </div>
                                  <div className="h-1.5 w-3/4 rounded-xs bg-preview-light-text/20" />
                                  <div className="h-1.5 w-1/2 rounded-xs bg-preview-light-accent/60" />
                                </div>
                                <div className="w-1/2 h-full bg-preview-dark-window p-1.5 flex flex-col gap-1">
                                  <div className="h-1.5 w-4/5 rounded-xs bg-preview-dark-text/30 mt-2" />
                                  <div className="h-1.5 w-2/3 rounded-xs bg-preview-dark-accent/80" />
                                  <div className="h-1.5 w-1/2 rounded-xs bg-preview-dark-text/20" />
                                </div>
                              </>
                            ) : opt.id === 'light' ? (
                              <>
                                <div className="w-1/3 h-full bg-preview-light-sidebar border-r border-black/[0.06] p-1.5 space-y-1">
                                  <div className="flex gap-0.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-preview-red" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-preview-yellow" />
                                  </div>
                                  <div className="h-1.5 w-full rounded-xs bg-preview-light-accent/70" />
                                  <div className="h-1.5 w-4/5 rounded-xs bg-black/15" />
                                </div>
                                <div className="flex-1 h-full bg-white p-2 space-y-1.5">
                                  <div className="h-2 w-2/3 rounded-xs bg-preview-light-text/75" />
                                  <div className="h-1.5 w-full rounded-xs bg-black/10" />
                                  <div className="h-1.5 w-4/5 rounded-xs bg-black/10" />
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="w-1/3 h-full bg-preview-dark-sidebar border-r border-white/[0.1] p-1.5 space-y-1">
                                  <div className="flex gap-0.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-preview-red" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-preview-yellow" />
                                  </div>
                                  <div className="h-1.5 w-full rounded-xs bg-preview-dark-accent/80" />
                                  <div className="h-1.5 w-4/5 rounded-xs bg-preview-dark-text/25" />
                                </div>
                                <div className="flex-1 h-full bg-preview-dark-window p-2 space-y-1.5">
                                  <div className="h-2 w-2/3 rounded-xs bg-preview-dark-text/80" />
                                  <div className="h-1.5 w-full rounded-xs bg-preview-dark-text/25" />
                                  <div className="h-1.5 w-4/5 rounded-xs bg-preview-dark-text/15" />
                                </div>
                              </>
                            )}
                          </div>
                          <div className="text-footnote font-medium text-primary">{opt.label}</div>
                          <div className="text-caption text-tertiary">{opt.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </SettingsGroup>
              <SettingsGroup title="颜色与布局"><AppearancePreferences /></SettingsGroup>
              </>
            )}

            {tab === 'editor' && <SettingsGroup title="编辑器偏好"><EditorPreferences /></SettingsGroup>}
            {tab === 'shortcuts' && <ShortcutList searchable onToast={onToast} />}

            {/* 3. Sync (B7 4-card Apple grouped layout) */}
            {tab === 'sync' && gitCfg && (
              <form onSubmit={(e) => void handleSaveGit(e)} className="space-y-5">
                {/* Card 1: Remote Repo */}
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
                            variant="plain"
                            size="sm"
                            className="text-danger"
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
                        className={`px-3 py-2 rounded-md text-footnote flex items-center gap-2 ${
                          testResult.ok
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

                {/* Card 2: Automatic Schedule */}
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
                  <SettingsRow
                    label="暂停同步"
                    description="临时停止所有后台同步任务"
                    control={
                      syncStatus.state === 'paused' ? (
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
                          暂停同步
                        </Button>
                      )
                    }
                  />
                </SettingsGroup>

                {/* Card 3: Status */}
                <SettingsGroup title="同步状态">
                  <SettingsRow
                    label="当前状态"
                    description={syncStatus.lastError || undefined}
                    control={
                      <span
                        className={`text-body font-medium ${
                          syncStatus.state === 'blocked' || syncStatus.state === 'error'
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
                        onClick={() => void onSyncNow().then(loadAll)}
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

                  <SatinCollapse open={advancedOpen}>
                    <div className="border-t border-separator divide-y divide-separator">
                      <SettingsRow
                        label="同步可读 Markdown 镜像"
                        description="额外导出到 exports/ 目录便于在线浏览"
                        control={
                          <Switch
                            checked={gitCfg.mirrorExportsMd}
                            onChange={(v) => void patchGitOption({ mirrorExportsMd: v })}
                            ariaLabel="同步 Markdown 镜像"
                          />
                        }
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

                <SettingsGroup title="完整性检查与备份">
                  <SettingsRow
                    label="数据库与附件体检"
                    description={
                      health
                        ? health.ok
                          ? 'SQLite 完整性与图片引用均正常'
                          : `发现异常：缺失图片 ${health.missingAssetPaths.length} 个`
                        : '校验工作库、快照库与图片引用'
                    }
                    control={
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={maintaining}
                        icon={<ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => void handleRunHealthCheck()}
                      >
                        立即体检
                      </Button>
                    }
                  />
                  <SettingsRow
                    label="本地快照备份"
                    description={`当前保留 ${backups.length} 份滚动备份（最多 12 份）`}
                    control={
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={maintaining}
                          onClick={() => void handleCreateBackup()}
                        >
                          创建备份
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={async () => {
                            const res = await window.api.exportSqliteBackup()
                            if (res) onToast('SQLite 备份已导出', 'success')
                          }}
                        >
                          导出
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => void handleRestoreBackup()}
                        >
                          恢复
                        </Button>
                      </div>
                    }
                  />
                  {backups.length > 0 && (
                    <div className="p-3 space-y-1 max-h-36 overflow-y-auto">
                      {backups.map((b) => (
                        <div
                          key={b.fileName}
                          className="h-7 px-2 rounded-sm hover:bg-subtle flex items-center justify-between gap-2 text-caption"
                        >
                          <span className="font-mono text-primary truncate">{b.fileName}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-secondary tabular-nums">
                              {formatBytes(b.sizeBytes)}
                            </span>
                            <Button variant="link" size="sm"
                              type="button"
                              disabled={maintaining}
                              onClick={() => void handleRestoreBackup(b.fullPath, b.fileName)}
                            >
                              <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                              <span>恢复</span>
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </SettingsGroup>

                <SettingsGroup title="空间清理">
                  <SettingsRow
                    label="清理未引用图片"
                    description={`检测到 ${stats.orphanAttachmentCount} 个孤儿附件（${formatBytes(stats.orphanAttachmentBytes)}）`}
                    control={
                      <Button
                        variant="secondary"
                        size="sm"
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

                <SettingsGroup title="内存可视化监控与释放">
                  <MemoryMonitorCard
                    livePolling={open && tab === 'storage'}
                    initialStats={memoryStats}
                    onStatsChange={setMemoryStats}
                    onToast={onToast}
                  />
                </SettingsGroup>
              </div>
            )}

            {/* 2.5 AI Assistant */}
            {tab === 'ai' && aiCfg && (
              <form onSubmit={(e) => void handleSaveAiConfig(e)} className="space-y-5">
                <SettingsGroup title="选择 AI 服务商（OpenAI 协议通用）">
                  <div className="p-3.5 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {AI_PROVIDER_PRESETS.map((preset) => {
                        const selected = aiCfg.provider === preset.id
                        return (
                          <button data-composite-row
                            key={preset.id}
                            type="button"
                            onClick={() => handleSelectAiProvider(preset.id)}
                            className={`text-left px-3 py-2.5 rounded-xl border transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-fast)] active:scale-[0.97] ${
                              selected
                                ? 'bg-ink text-on-ink border-ink shadow-xs'
                                : 'bg-window hover:bg-subtle border-separator text-primary'
                            }`}
                          >
                            <div className="text-footnote font-semibold truncate">
                              {preset.label}
                            </div>
                            <div
                              className={`text-caption truncate mt-0.5 ${
                                selected ? 'opacity-75' : 'text-tertiary'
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

                <SettingsGroup title="接口与密钥（本机直连 · 零中转）">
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
                                // Let React apply the pasted value, then auto-discover available models
                                setTimeout(() => {
                                  void handleFetchAiModels({ urlOverride: url, silent: true })
                                }, 50)
                              }
                            }}
                            placeholder="粘贴任意地址（支持同时粘贴「地址 密钥」自动拆分）"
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
                        粘贴地址会自动补全路径并尝试拉取模型；支持 OpenAI 兼容中转站与本机/局域网 Ollama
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
                            ? '上方可直接选择，也可在此手动输入或微调模型 ID'
                            : '点击上方「获取模型」自动填充，或手动输入模型名'
                        }
                      />

                      {aiModelsNote && (
                        <div
                          className={`px-2.5 py-1.5 rounded-md text-caption flex items-center gap-1.5 mv-slide-down ${
                            aiModelsNote.ok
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
                            ? 'API Key（选填，若接口无需鉴权可留空）'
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
                            ? '本地 Ollama 通常无需填写 API Key'
                            : aiCfg.provider === 'custom'
                              ? aiCfg.hasApiKey && !clearAiKey
                                ? '••••••••••••••••（已加密保存，留空保持不变）'
                                : '若朋友未提供 Key 可留空；需要鉴权时填入后再点「获取模型」'
                              : aiCfg.hasApiKey && !clearAiKey
                                ? '••••••••••••••••（已通过系统钥匙串加密保存，留空保持不变）'
                                : '粘贴你的 API Key（sk-...）'
                        }
                      />

                      {aiCfg.hasApiKey && (
                        <div className="flex items-center justify-between text-caption px-0.5">
                          <span
                            className={`inline-flex items-center gap-1 ${
                              clearAiKey ? 'text-warning' : 'text-success'
                            }`}
                          >
                            <KeyRound className="w-3 h-3" strokeWidth={1.75} />
                            <span>
                              {clearAiKey
                                ? '将在保存后清除已存 API Key'
                                : 'API Key 已通过系统钥匙串安全加密保存'}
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
                        className={`px-3 py-2 rounded-lg text-caption flex items-center gap-2 ${
                          aiTestResult.ok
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
                    description="本地优先、跨平台（macOS & Windows）Markdown 知识库与效率工作台"
                    control={<span className="text-body font-medium text-primary tabular-nums">v0.2.0</span>}
                  />
                  <SettingsRow
                    label="运行平台"
                    control={
                      <span className="text-body text-secondary">
                        {appConfig.platform === 'darwin'
                          ? 'macOS (Apple Silicon / Intel)'
                          : appConfig.platform === 'win32'
                            ? 'Windows (x64)'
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

                <SettingsGroup title="核心技术栈">
                  <SettingsRow
                    label="桌面运行时与进程隔离"
                    description="Electron 45 · Sandbox + ContextIsolation + Preload 白名单 IPC · 多入口按需懒加载（主窗口 / 小工具 / 截图遮罩 / 贴图独立解耦）"
                    control={<span className="text-caption font-mono text-secondary">Electron 45</span>}
                  />
                  <SettingsRow
                    label="界面框架与双引擎编辑器"
                    description="React 19 + TypeScript 5 + Tailwind CSS · 写作视图采用 Tiptap 3 (ProseMirror)，源码视图采用 CodeMirror 6，内置 KaTeX 公式、Mermaid 图表与 highlight.js 高亮"
                    control={<span className="text-caption font-mono text-secondary">React 19 / PM</span>}
                  />
                  <SettingsRow
                    label="本地存储与全文检索"
                    description="better-sqlite3 (WAL 日志模式 + 独立 FTS5 中文分词搜索库) · 自定义安全协议 vault-asset:// 隔离渲染本地图片，支持 12 份滚动快照备份"
                    control={<span className="text-caption font-mono text-secondary">SQLite + FTS5</span>}
                  />
                  <SettingsRow
                    label="多格式离线转换"
                    description="内置 Markdown / Word (.docx/.doc) / Excel (.xlsx) / PDF / HTML / ZIP 双向解析与导出，AI 写作助手兼容全系 OpenAI 流式协议"
                    control={<span className="text-caption font-mono text-secondary">Offline I/O</span>}
                  />
                </SettingsGroup>

                <SettingsGroup title="关键系统架构">
                  <div className="p-4 space-y-3">
                    {[
                      {
                        title: '1. 三路行级 SQLite + Git 无阻塞同步架构',
                        detail:
                          '通过 SyncWorker 子线程执行 VACUUM INTO 原子快照与 3-Way 行级合并；WriteGate 写门控与二阶段合并防止编辑期竞态，支持冲突副本保留、Push 冲突自动拉取重试与指数退避恢复。'
                      },
                      {
                        title: '2. 跨平台原级截图与置顶贴图引擎',
                        detail:
                          'macOS 基于 screencapture + 非抢焦 panel 面板 + CoreGraphics 窗口识别实现零抖动直出；Windows 基于 desktopCapturer + PerMonitorV2 DPI 换算 + DwmGetWindowAttribute，配合零拷贝放大镜取色、元素检测、马赛克/模糊打码与多贴图协同。'
                      },
                      {
                        title: '3. 内存可视化监控与 6 层主动回收机制',
                        detail:
                          'MemoryManager 实时汇总主进程 / 渲染进程 / GPU 工作集并维护 24 点趋势曲线；支持托盘空闲自动回收、高水位保护与一键深度释放（SQLite shrink_memory、空闲辅助进程销毁、渲染器缓存清空与 Chromium 会话缓存回收）。'
                      },
                      {
                        title: '4. 零明文凭证与沙箱安全边界',
                        detail:
                          'Git Token 与 AI API Key 经系统原生 safeStorage（macOS Keychain / Windows DPAPI）加密存储；自定义插件脚本运行于隔离 Worker 沙箱并带超时强制终止；所有路径均做越权与 Windows 保留设备名校验。'
                      },
                      {
                        title: '5. 双端一致体验与自动化质量防线',
                        detail:
                          '统一 CmdOrCtrl 快捷键与双端文案适配、Windows 单例锁与托盘常驻、子进程 windowsHide 零闪黑框，并由 43 组自动化测试持续守护核心存储、同步竞态、内存回收与 UI 规范。'
                      }
                    ].map((item) => (
                      <div
                        key={item.title}
                        className="p-3 rounded-lg bg-subtle/60 border border-separator/70 space-y-1"
                      >
                        <div className="text-footnote font-semibold text-primary">{item.title}</div>
                        <p className="text-caption text-secondary leading-relaxed">{item.detail}</p>
                      </div>
                    ))}
                  </div>
                </SettingsGroup>
              </div>
            )}
            </div>
          </div>
        </div>
      </div>
    </Sheet>
  )
}

const SettingsGroup: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children
}) => (
  <div className="space-y-2">
    <div className="px-1.5 text-caption font-semibold text-secondary tracking-wide">{title}</div>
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
  <div className="min-h-[48px] px-4 py-3 flex items-center justify-between gap-4">
    <div className="min-w-0">
      <div className="text-body font-medium text-primary">{label}</div>
      {description && <div className="text-caption text-tertiary mt-0.5">{description}</div>}
    </div>
    <div className="shrink-0">{control}</div>
  </div>
)

const StatTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="p-3.5 rounded-xl mv-surface-card">
    <div className="text-caption text-secondary">{label}</div>
    <div className="mt-1 text-headline text-primary tabular-nums">{value}</div>
  </div>
)
