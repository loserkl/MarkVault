import React, { useEffect, useState } from 'react'
import {
  GitBranch,
  Database,
  Palette,
  SlidersHorizontal,
  Info,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Trash2,
  Archive,
  ShieldCheck,
  RotateCcw,
  Copy,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  Download,
  Upload
} from 'lucide-react'
import type {
  AppConfig,
  GitAuthType,
  GitConfig,
  HealthCheckReport,
  LocalBackupInfo,
  SyncLog,
  SyncStatus,
  ThemeMode,
  VaultStats
} from '@shared/types'
import { formatBytes, formatDateTime } from '../utils/format'
import {
  Button,
  SegmentedControl,
  Select,
  Sheet,
  Switch,
  TextField,
  useConfirm
} from '../ui'

export type SettingsTab = 'general' | 'appearance' | 'sync' | 'storage' | 'about'

interface SettingsModalProps {
  open: boolean
  initialTab?: SettingsTab
  highlightSyncIssue?: boolean
  appConfig: AppConfig
  syncStatus: SyncStatus
  onClose: () => void
  onAppConfigUpdated: (cfg: AppConfig) => void
  onSyncNow: () => Promise<void>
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
  const [gitCfg, setGitCfg] = useState<GitConfig | null>(null)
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
  const [maintaining, setMaintaining] = useState(false)
  const [deviceName, setDeviceName] = useState(appConfig.deviceName)

  const loadAll = async () => {
    const [g, s, l, b] = await Promise.all([
      window.api.getGitConfig(),
      window.api.getVaultStats(),
      window.api.listSyncLogs(),
      window.api.listLocalBackups()
    ])
    setGitCfg(g)
    setStats(s)
    setLogs(l)
    setBackups(b)
    setTokenInput('')
    setClearToken(false)
  }

  useEffect(() => {
    if (open) {
      setTab(initialTab)
      setTestResult(null)
      void loadAll()
    }
  }, [open, initialTab])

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
    const updated = await window.api.setDeviceName(deviceName)
    onAppConfigUpdated(updated)
    onToast('设备名称已更新', 'success')
  }

  const navItems: Array<{
    id: SettingsTab
    label: string
    icon: React.FC<{ className?: string; strokeWidth?: number }>
  }> = [
    { id: 'general', label: '通用', icon: SlidersHorizontal },
    { id: 'appearance', label: '外观', icon: Palette },
    { id: 'sync', label: '同步', icon: GitBranch },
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
      hideHeader
      widthClass="max-w-3xl"
      heightClass="h-[620px] max-h-[86vh]"
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Apple Settings Sidebar */}
        <div className="w-44 shrink-0 bg-sidebar border-r border-separator p-3 flex flex-col justify-between">
          <div className="space-y-1">
            <div className="px-2 py-2 text-headline text-primary">设置</div>
            {navItems.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id)
                    if (item.id === 'sync' || item.id === 'storage') void loadAll()
                  }}
                  className={`w-full h-8 px-2.5 rounded-md flex items-center gap-2 text-body transition-colors select-none ${
                    active
                      ? 'bg-accent text-white font-medium'
                      : 'text-primary hover:bg-subtle'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-secondary'}`}
                    strokeWidth={1.75}
                  />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>

          <div className="px-2 py-1 text-caption text-secondary">
            MarkVault 0.2
          </div>
        </div>

        {/* Right Panel */}
        <div className="flex-1 min-w-0 flex flex-col bg-window">
          <div className="h-12 shrink-0 px-5 border-b border-separator flex items-center justify-between">
            <h3 className="text-headline text-primary">
              {navItems.find((n) => n.id === tab)?.label}
            </h3>
            <Button variant="plain" size="sm" onClick={onClose}>
              完成
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-list">
            {/* 1. General */}
            {tab === 'general' && (
              <SettingsGroup title="本机标识">
                <SettingsRow
                  label="设备名称"
                  description="用于同步提交记录与冲突副本标记"
                  control={
                    <div className="flex items-center gap-2 w-60">
                      <div className="flex-1">
                        <TextField
                          value={deviceName}
                          onChange={(e) => setDeviceName(e.target.value)}
                          placeholder="MacBook Pro"
                        />
                      </div>
                      <Button variant="secondary" size="sm" onClick={() => void handleSaveDeviceName()}>
                        保存
                      </Button>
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
            )}

            {/* 2. Appearance */}
            {tab === 'appearance' && (
              <SettingsGroup title="界面主题">
                <SettingsRow
                  label="外观"
                  description="切换浅色、深色或跟随系统自动切换"
                  control={
                    <SegmentedControl<ThemeMode>
                      value={appConfig.theme}
                      onChange={(m) => void handleThemeChange(m)}
                      options={[
                        { value: 'system', label: '跟随系统' },
                        { value: 'light', label: '浅色' },
                        { value: 'dark', label: '深色' }
                      ]}
                    />
                  }
                />
              </SettingsGroup>
            )}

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
                <div className="rounded-lg bg-elevated border border-separator overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setAdvancedOpen((v) => !v)}
                    className="w-full h-11 px-4 flex items-center justify-between text-body font-medium text-primary hover:bg-subtle transition-colors"
                  >
                    <span>高级与同步日志</span>
                    {advancedOpen ? (
                      <ChevronDown className="w-4 h-4 text-secondary" strokeWidth={1.75} />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-secondary" strokeWidth={1.75} />
                    )}
                  </button>

                  {advancedOpen && (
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
                                    <td className="py-1.5 px-2 truncate max-w-[240px]">{log.message}</td>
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
                  )}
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
                            <button
                              type="button"
                              disabled={maintaining}
                              onClick={() => void handleRestoreBackup(b.fullPath, b.fileName)}
                              className="text-accent hover:underline flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                              <span>恢复</span>
                            </button>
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
              </div>
            )}

            {/* 5. About */}
            {tab === 'about' && (
              <SettingsGroup title="关于 MarkVault">
                <SettingsRow label="版本" control={<span className="text-body text-secondary">0.2.0</span>} />
                <SettingsRow
                  label="存储架构"
                  control={<span className="text-body text-secondary">本地 SQLite (WAL) + Git 快照同步</span>}
                />
                <SettingsRow
                  label="当前仓库路径"
                  control={
                    <span className="text-caption font-mono text-secondary truncate max-w-[300px] select-text">
                      {appConfig.currentVaultPath || '未打开'}
                    </span>
                  }
                />
              </SettingsGroup>
            )}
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
  <div className="space-y-1.5">
    <div className="px-1 text-caption font-semibold text-secondary">{title}</div>
    <div className="rounded-lg bg-elevated border border-separator divide-y divide-separator overflow-hidden">
      {children}
    </div>
  </div>
)

const SettingsRow: React.FC<{
  label: string
  description?: string
  control: React.ReactNode
}> = ({ label, description, control }) => (
  <div className="min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-4">
    <div className="min-w-0">
      <div className="text-body text-primary">{label}</div>
      {description && <div className="text-caption text-secondary mt-0.5">{description}</div>}
    </div>
    <div className="shrink-0">{control}</div>
  </div>
)

const StatTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="p-3 rounded-lg bg-elevated border border-separator">
    <div className="text-caption text-secondary">{label}</div>
    <div className="mt-1 text-headline text-primary tabular-nums">{value}</div>
  </div>
)
