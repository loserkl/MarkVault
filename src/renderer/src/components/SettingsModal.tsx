import React, { useEffect, useState } from 'react'
import {
  X,
  GitBranch,
  Database,
  History,
  Palette,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FolderOpen,
  Trash2,
  Minimize2,
  RefreshCw,
  ShieldCheck,
  Download,
  Upload,
  RotateCcw,
  Activity
} from 'lucide-react'
import type {
  AppConfig,
  GitAuthType,
  GitConfig,
  HealthCheckReport,
  LocalBackupInfo,
  SyncLog,
  ThemeMode,
  VaultStats
} from '@shared/types'
import { formatBytes, formatDateTime } from '../utils/format'

export type SettingsTab = 'git' | 'storage' | 'logs' | 'general'

interface SettingsModalProps {
  open: boolean
  initialTab?: SettingsTab
  appConfig: AppConfig
  onClose: () => void
  onAppConfigUpdated: (cfg: AppConfig) => void
  onSyncNow: () => Promise<void>
  onStatsRefresh: () => Promise<void>
  onToast: (msg: string) => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'git',
  appConfig,
  onClose,
  onAppConfigUpdated,
  onSyncNow,
  onStatsRefresh,
  onToast
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [gitCfg, setGitCfg] = useState<GitConfig | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [stats, setStats] = useState<VaultStats | null>(null)
  const [logs, setLogs] = useState<SyncLog[]>([])
  const [backups, setBackups] = useState<LocalBackupInfo[]>([])
  const [health, setHealth] = useState<HealthCheckReport | null>(null)
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [deviceName, setDeviceName] = useState(appConfig.deviceName)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [maintaining, setMaintaining] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)

  useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setDeviceName(appConfig.deviceName)
    setTestResult(null)
    setTokenInput('')
    void loadAll()
  }, [open, initialTab])

  const loadAll = async () => {
    try {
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
    } catch {
      // ignore
    }
  }

  const handleRunHealthCheck = async () => {
    setCheckingHealth(true)
    try {
      const rep = await window.api.runHealthCheck()
      setHealth(rep)
      onToast(rep.ok ? '体检完成：SQLite 数据库与附件 100% 健康' : '体检发现异常，请查看下方详情')
    } catch (err) {
      onToast(`体检失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCheckingHealth(false)
    }
  }

  const handleCreateBackup = async () => {
    setMaintaining(true)
    try {
      const b = await window.api.createLocalBackup()
      onToast(`已创建本地安全备份: ${b.fileName}`)
      await loadAll()
    } catch (err) {
      onToast(`备份失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMaintaining(false)
    }
  }

  const handleExportSqliteBackup = async () => {
    setMaintaining(true)
    try {
      const res = await window.api.exportSqliteBackup()
      if (res) {
        onToast(`已导出完整 SQLite 备份 (${formatBytes(res.sizeBytes)}): ${res.filePath}`)
      }
    } catch (err) {
      onToast(`导出失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMaintaining(false)
    }
  }

  const handleRestoreBackup = async (specificPath?: string, label?: string) => {
    if (
      !window.confirm(
        `确定要恢复${label ? `备份「${label}」` : '所选 SQLite 备份文件'}吗？\n\n系统会先校验备份文件完整性，并在覆盖前自动备份当前数据库，确保可随时回退。`
      )
    ) {
      return
    }
    setMaintaining(true)
    try {
      const res = await window.api.restoreSqliteBackup(specificPath)
      if (res) {
        onToast('数据库已安全恢复并刷新索引！')
        await loadAll()
        await onStatsRefresh()
      }
    } catch (err) {
      onToast(`恢复失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMaintaining(false)
    }
  }

  if (!open || !gitCfg) return null

  const handleSaveGit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await window.api.updateGitConfig({
        remoteUrl: gitCfg.remoteUrl,
        branch: gitCfg.branch,
        authType: gitCfg.authType,
        username: gitCfg.username,
        token: tokenInput.trim() || undefined,
        autoSyncEnabled: gitCfg.autoSyncEnabled,
        syncIntervalMinutes: gitCfg.syncIntervalMinutes,
        debounceSeconds: gitCfg.debounceSeconds,
        syncOnQuit: gitCfg.syncOnQuit,
        mirrorExportsMd: gitCfg.mirrorExportsMd,
        gitBinaryPath: gitCfg.gitBinaryPath
      })
      setGitCfg(updated)
      setTokenInput('')
      onToast('Git 定时同步设置已保存')
    } catch (err) {
      onToast(`保存失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const handleTestGit = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.api.testGitConnection({
        remoteUrl: gitCfg.remoteUrl,
        authType: gitCfg.authType,
        username: gitCfg.username,
        token: tokenInput.trim() || undefined,
        gitBinaryPath: gitCfg.gitBinaryPath
      })
      setTestResult({ ok: res.ok, msg: res.message })
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleCleanupOrphans = async () => {
    setMaintaining(true)
    try {
      const res = await window.api.cleanupOrphanAttachments()
      onToast(`已清理 ${res.removedFiles} 张孤儿图片，释放 ${formatBytes(res.freedBytes)}`)
      await loadAll()
      await onStatsRefresh()
    } catch (err) {
      onToast(`清理失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMaintaining(false)
    }
  }

  const handleCompressHistory = async () => {
    if (
      !window.confirm(
        '确定要压缩 Git 历史体积吗？\n\n这会将当前最新的 data/notes.sqlite 与全部图片保留为单一干净提交，并清理早期二进制历史快照（若已绑定远程仓库，会使用 --force-with-lease 更新远端）。'
      )
    ) {
      return
    }
    setMaintaining(true)
    try {
      const res = await window.api.compressGitHistory()
      onToast(res.message)
      await loadAll()
      await onStatsRefresh()
    } catch (err) {
      onToast(`压缩失败: ${err instanceof Error ? err.message : String(err)}`)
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
    onToast('设备名称已更新')
  }

  const tabBtn = (id: SettingsTab, label: string, Icon: React.FC<{ className?: string }>) => (
    <button
      onClick={() => {
        setTab(id)
        if (id === 'logs' || id === 'storage') void loadAll()
      }}
      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all ${
        tab === id
          ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20'
          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
      }`}
    >
      <Icon className="w-4 h-4 shrink-0" />
      <span>{label}</span>
    </button>
  )

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[620px] max-h-[88vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex overflow-hidden"
      >
        {/* Left Navigation */}
        <div className="w-44 shrink-0 bg-slate-50 dark:bg-slate-950/60 border-r border-slate-200 dark:border-slate-800 p-3 flex flex-col justify-between">
          <div className="space-y-1">
            <div className="px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100">
              设置
            </div>
            {tabBtn('git', 'Git 定时同步', GitBranch)}
            {tabBtn('storage', 'SQLite 与仓库维护', Database)}
            {tabBtn('logs', '同步历史日志', History)}
            {tabBtn('general', '外观与通用', Palette)}
          </div>

          <div className="px-3 py-2 text-[11px] text-slate-400">
            MarkVault v0.1.0
            <br />
            {appConfig.platform === 'darwin' ? 'macOS' : appConfig.platform === 'win32' ? 'Windows' : appConfig.platform}
          </div>
        </div>

        {/* Right Panel */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {tab === 'git' && 'Git 定时同步（SQLite 主库直同步）'}
              {tab === 'storage' && 'SQLite 数据库与仓库维护'}
              {tab === 'logs' && 'Git 同步历史日志'}
              {tab === 'general' && '外观与通用设置'}
            </h3>
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {tab === 'git' && (
              <form onSubmit={handleSaveGit} className="space-y-4 text-sm">
                <div className="p-3 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/60 text-xs text-indigo-800 dark:text-indigo-200 leading-relaxed space-y-1.5">
                  <div>
                    每次同步前会自动通过 SQLite <code>VACUUM INTO</code> 生成并校验事务一致快照{' '}
                    <code>data/notes.sqlite</code>，随 <code>assets/</code> 图片一起推送至 Gitee / GitHub。
                  </div>
                  <details className="text-[11px] text-indigo-700 dark:text-indigo-300">
                    <summary className="cursor-pointer font-semibold select-none">
                      新手指引：30 秒获取 Gitee / GitHub 私人令牌（点击展开）
                    </summary>
                    <ol className="list-decimal pl-4 mt-1.5 space-y-1">
                      <li>在 Gitee 新建一个<strong>私有仓库</strong>（例如 <code>my-notes</code>），复制仓库 HTTPS 地址填到下方。</li>
                      <li>打开 Gitee 右上角头像 → 设置 → 安全设置 → <strong>私人令牌</strong> → 生成新令牌（勾选 <code>projects</code> 权限）并复制。</li>
                      <li>下方认证方式选「HTTPS + 私人令牌」，填你的 Gitee 账号名和刚才复制的令牌，点「测试连接」通过后保存即可！</li>
                    </ol>
                  </details>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      远程仓库 URL (Gitee / GitHub / GitLab)
                    </label>
                    <input
                      type="text"
                      value={gitCfg.remoteUrl}
                      onChange={(e) => setGitCfg({ ...gitCfg, remoteUrl: e.target.value })}
                      placeholder="https://gitee.com/username/my-notes.git"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      分支名
                    </label>
                    <input
                      type="text"
                      value={gitCfg.branch}
                      onChange={(e) => setGitCfg({ ...gitCfg, branch: e.target.value })}
                      placeholder="main"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      认证方式
                    </label>
                    <select
                      value={gitCfg.authType}
                      onChange={(e) =>
                        setGitCfg({ ...gitCfg, authType: e.target.value as GitAuthType })
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="https_token">HTTPS + 私人令牌 (推荐)</option>
                      <option value="ssh">本机 SSH Key</option>
                      <option value="none">无认证 (本地/免密)</option>
                    </select>
                  </div>

                  {gitCfg.authType === 'https_token' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          用户名 (Gitee 填账号)
                        </label>
                        <input
                          type="text"
                          value={gitCfg.username}
                          onChange={(e) => setGitCfg({ ...gitCfg, username: e.target.value })}
                          placeholder="username"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1">
                          <span>私人令牌 (PAT)</span>
                          {gitCfg.hasToken && (
                            <span className="text-emerald-600 flex items-center gap-0.5">
                              <ShieldCheck className="w-3 h-3" /> 已加密存储
                            </span>
                          )}
                        </label>
                        <input
                          type="password"
                          value={tokenInput}
                          onChange={(e) => setTokenInput(e.target.value)}
                          placeholder={gitCfg.hasToken ? '留空保持原令牌不变' : '粘贴私人令牌'}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                        />
                      </div>
                    </>
                  )}
                </div>

                {testResult && (
                  <div
                    className={`px-3 py-2 rounded-lg text-xs flex items-start gap-2 border ${
                      testResult.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span className="break-all select-text">{testResult.msg}</span>
                  </div>
                )}

                <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        开启定时自动同步
                      </div>
                      <div className="text-[11px] text-slate-400">
                        后台按固定周期 + 停止编辑后自动提交并推送（无改动不产生空提交）
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={gitCfg.autoSyncEnabled}
                      onChange={(checked) => setGitCfg({ ...gitCfg, autoSyncEnabled: checked })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        定时同步间隔
                      </label>
                      <select
                        value={gitCfg.syncIntervalMinutes}
                        onChange={(e) =>
                          setGitCfg({
                            ...gitCfg,
                            syncIntervalMinutes: parseInt(e.target.value, 10)
                          })
                        }
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value={5}>每 5 分钟</option>
                        <option value={10}>每 10 分钟</option>
                        <option value={15}>每 15 分钟</option>
                        <option value={30}>每 30 分钟</option>
                        <option value={60}>每 60 分钟</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        编辑停止后防抖同步 (秒)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={600}
                        value={gitCfg.debounceSeconds}
                        onChange={(e) =>
                          setGitCfg({
                            ...gitCfg,
                            debounceSeconds: Math.max(10, parseInt(e.target.value || '60', 10))
                          })
                        }
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 select-text"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        退出软件前自动同步未保存的更改
                      </div>
                      <div className="text-[11px] text-slate-400">
                        关闭客户端前若检测到新修改，快速提交并推送（6 秒超时保护）
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={gitCfg.syncOnQuit}
                      onChange={(checked) => setGitCfg({ ...gitCfg, syncOnQuit: checked })}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        同步时额外镜像导出可读 .md 到 exports/ 目录
                      </div>
                      <div className="text-[11px] text-slate-400">
                        开启后除 data/notes.sqlite 外，还会同步纯文本 Markdown，方便在 Gitee/GitHub 网页直接阅读
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={gitCfg.mirrorExportsMd}
                      onChange={(checked) => setGitCfg({ ...gitCfg, mirrorExportsMd: checked })}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      自定义 Git 可执行文件路径（留空默认调用系统 git）
                    </label>
                    <input
                      type="text"
                      value={gitCfg.gitBinaryPath}
                      onChange={(e) => setGitCfg({ ...gitCfg, gitBinaryPath: e.target.value })}
                      placeholder={
                        appConfig.platform === 'win32'
                          ? '例如 C:\\Program Files\\Git\\bin\\git.exe'
                          : '留空即可，默认 /usr/bin/git'
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 select-text"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestGit}
                      disabled={testing || !gitCfg.remoteUrl.trim()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      测试连接
                    </button>
                    <button
                      type="button"
                      onClick={() => void onSyncNow().then(loadAll)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      立即同步
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50"
                  >
                    {saving ? '保存中...' : '保存设置'}
                  </button>
                </div>
              </form>
            )}

            {tab === 'storage' && stats && (
              <div className="space-y-5">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-400">当前笔记仓库路径（整个目录即 Git 仓库）</div>
                    <div className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate select-text mt-0.5">
                      {stats.vaultPath}
                    </div>
                  </div>
                  <button
                    onClick={() => void window.api.openVaultInOs()}
                    className="shrink-0 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    打开目录
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <StatCard label="笔记总数" value={`${stats.noteCount} 篇`} />
                  <StatCard label="SQLite 同步快照" value={formatBytes(stats.snapshotDbBytes)} />
                  <StatCard label="图片附件 (assets)" value={formatBytes(stats.assetsBytes)} />
                  <StatCard label=".git 历史体积" value={formatBytes(stats.gitBytes)} />
                </div>

                {/* Data Integrity & Backup Protection Panel */}
                <div className="p-4 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" />
                        数据安全与完整性体检（防损坏保障）
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        自动执行 SQLite <code>PRAGMA integrity_check</code> 校验工作库、同步快照、索引库及图片断链
                      </div>
                    </div>
                    <button
                      disabled={checkingHealth}
                      onClick={() => void handleRunHealthCheck()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 flex items-center gap-1.5 shrink-0 shadow-sm"
                    >
                      {checkingHealth ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Activity className="w-3.5 h-3.5" />
                      )}
                      立即体检
                    </button>
                  </div>

                  {health && (
                    <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[11.5px] space-y-1.5">
                      <div className="flex justify-between">
                        <span>工作数据库 (working.sqlite)</span>
                        <span className={health.workingDbOk ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                          {health.workingDbOk ? '✓ 健康 (ok)' : `✗ 异常: ${health.workingDbDetail}`}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Git 同步快照 (data/notes.sqlite)</span>
                        <span className={health.snapshotDbOk ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                          {health.snapshotDbOk ? `✓ ${health.snapshotDbDetail}` : `✗ 异常: ${health.snapshotDbDetail}`}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>全文搜索库 (search_fts.sqlite)</span>
                        <span className={health.searchDbOk ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                          {health.searchDbOk ? '✓ 健康 (ok)' : `✗ 异常: ${health.searchDbDetail}`}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>图片附件引用检查</span>
                        <span className={health.missingAssetPaths.length === 0 ? 'text-emerald-600 font-medium' : 'text-amber-600 font-medium'}>
                          {health.missingAssetPaths.length === 0
                            ? '✓ 全部完整，无断链'
                            : `发现 ${health.missingAssetPaths.length} 个缺失图片文件`}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center flex-wrap gap-2 pt-1">
                    <button
                      disabled={maintaining}
                      onClick={() => void handleCreateBackup()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                    >
                      <Database className="w-3.5 h-3.5 text-indigo-500" />
                      立即创建本地快照备份
                    </button>
                    <button
                      disabled={maintaining}
                      onClick={() => void handleExportSqliteBackup()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-500" />
                      导出独立 .sqlite 备份
                    </button>
                    <button
                      disabled={maintaining}
                      onClick={() => void handleRestoreBackup()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5 text-amber-500" />
                      从外部 .sqlite 恢复
                    </button>
                  </div>

                  {backups.length > 0 && (
                    <div className="pt-1 space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-500">
                        本地自动滚动安全备份（保留最近 12 份，位于 .local/backups/）：
                      </div>
                      <div className="max-h-32 overflow-y-auto space-y-1">
                        {backups.map((b) => (
                          <div
                            key={b.fileName}
                            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="font-mono text-slate-600 dark:text-slate-300 truncate">
                              {b.fileName}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-slate-400 tabular-nums">
                                {formatBytes(b.sizeBytes)}
                              </span>
                              <button
                                disabled={maintaining}
                                onClick={() => void handleRestoreBackup(b.fullPath, b.fileName)}
                                className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 flex items-center gap-1 font-medium"
                              >
                                <RotateCcw className="w-3 h-3" />
                                恢复
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-3 pt-1">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        清理未引用的孤儿图片
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        当前检测到 {stats.orphanAttachmentCount} 个孤儿附件（可释放{' '}
                        {formatBytes(stats.orphanAttachmentBytes)}）
                      </div>
                    </div>
                    <button
                      disabled={maintaining || stats.orphanAttachmentCount === 0}
                      onClick={handleCleanupOrphans}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-600 disabled:opacity-40 flex items-center gap-1.5 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      一键清理
                    </button>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        压缩 Git 二进制历史体积
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        当长期同步 SQLite 导致 .git 超过 100MB 时，保留最新完整数据并清理旧历史快照以释放远端额度
                      </div>
                    </div>
                    <button
                      disabled={maintaining}
                      onClick={handleCompressHistory}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 disabled:opacity-40 flex items-center gap-1.5 shrink-0"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      压缩历史
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'logs' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">最近 50 条本地与远程 Git 同步记录</span>
                  <button
                    onClick={() => void loadAll()}
                    className="text-xs text-blue-600 hover:underline flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    刷新
                  </button>
                </div>

                {logs.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">暂无同步记录</div>
                ) : (
                  <div className="space-y-2">
                    {logs.map((log) => (
                      <div
                        key={log.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium text-[10px] ${
                                log.status === 'error'
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                  : log.status === 'conflict_copies'
                                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                    : log.status === 'merged'
                                      ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300'
                                      : log.status === 'noop'
                                        ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              }`}
                            >
                              {log.status === 'success' && '成功'}
                              {log.status === 'merged' && '自动合并'}
                              {log.status === 'conflict_copies' && '含冲突副本'}
                              {log.status === 'error' && '失败'}
                              {log.status === 'noop' && '无变更'}
                            </span>
                            {log.commitHash && (
                              <span className="font-mono text-[11px] text-slate-400">
                                #{log.commitHash}
                              </span>
                            )}
                            <span className="text-[11px] text-slate-400">{log.durationMs}ms</span>
                          </div>
                          <span className="text-[11px] text-slate-400">
                            {formatDateTime(log.syncedAt)}
                          </span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 break-all select-text">
                          {log.message}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'general' && (
              <div className="space-y-5 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-2">
                    主题外观
                  </label>
                  <div className="grid grid-cols-3 gap-2.5 max-w-sm">
                    {(['system', 'light', 'dark'] as ThemeMode[]).map((t) => (
                      <button
                        key={t}
                        onClick={() => void handleThemeChange(t)}
                        className={`py-2 px-3 rounded-xl border text-center font-medium transition-colors ${
                          appConfig.theme === t
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {t === 'system' ? '跟随系统' : t === 'light' ? '浅色模式' : '深色模式'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    本机设备名称（用于 Git 提交信息与冲突副本标识）
                  </label>
                  <div className="flex gap-2 max-w-sm">
                    <input
                      type="text"
                      value={deviceName}
                      onChange={(e) => setDeviceName(e.target.value)}
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 select-text"
                    />
                    <button
                      onClick={() => void handleSaveDeviceName()}
                      className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    >
                      保存
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1.5 text-slate-600 dark:text-slate-400">
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mb-2">
                    常用快捷键
                  </div>
                  <div className="flex justify-between">
                    <span>新建笔记</span>
                    <kbd className="font-mono">Cmd / Ctrl + N</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>全文快速搜索 (FTS5)</span>
                    <kbd className="font-mono">Cmd / Ctrl + K</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>文内查找与替换</span>
                    <kbd className="font-mono">Cmd / Ctrl + F</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>专注 / 禅模式</span>
                    <kbd className="font-mono">Cmd / Ctrl + \</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>斜杠命令菜单（标题/公式/图表）</span>
                    <kbd className="font-mono">输入 /</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>加粗 / 斜体 / 行内代码 / 高亮</span>
                    <kbd className="font-mono">Cmd/Ctrl + B / I / E / Shift+H</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>立即同步到 Git</span>
                    <kbd className="font-mono">Cmd / Ctrl + Shift + S</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>粘贴截图并自动存图</span>
                    <kbd className="font-mono">Cmd / Ctrl + V</kbd>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

const StatCard: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
    <div className="text-[11px] text-slate-400">{label}</div>
    <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
      {value}
    </div>
  </div>
)

const ToggleSwitch: React.FC<{ checked: boolean; onChange: (checked: boolean) => void }> = ({
  checked,
  onChange
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
      checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
    }`}
  >
    <span
      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
)
