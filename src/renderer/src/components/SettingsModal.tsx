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
  ShieldCheck
} from 'lucide-react'
import type {
  AppConfig,
  GitAuthType,
  GitConfig,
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
      const [g, s, l] = await Promise.all([
        window.api.getGitConfig(),
        window.api.getVaultStats(),
        window.api.listSyncLogs()
      ])
      setGitCfg(g)
      setStats(s)
      setLogs(l)
    } catch {
      // ignore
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
      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
        tab === id
          ? 'bg-blue-600 text-white'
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
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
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
                <div className="p-3 rounded-xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/60 text-xs text-blue-800 dark:text-blue-200 leading-relaxed">
                  每次同步前会自动通过 SQLite <code>VACUUM INTO</code> 生成事务级一致快照{' '}
                  <code>data/notes.sqlite</code> 并随 <code>assets/</code> 图片一起提交推送至
                  Gitee / GitHub；多电脑并发修改时内置<strong>行级自动合并引擎</strong>防止丢笔记。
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
                    <input
                      type="checkbox"
                      checked={gitCfg.autoSyncEnabled}
                      onChange={(e) =>
                        setGitCfg({ ...gitCfg, autoSyncEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-600"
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
                    <input
                      type="checkbox"
                      checked={gitCfg.syncOnQuit}
                      onChange={(e) => setGitCfg({ ...gitCfg, syncOnQuit: e.target.checked })}
                      className="w-4 h-4 accent-blue-600"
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
                    <input
                      type="checkbox"
                      checked={gitCfg.mirrorExportsMd}
                      onChange={(e) =>
                        setGitCfg({ ...gitCfg, mirrorExportsMd: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-600"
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

                <div className="space-y-3 pt-2">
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
  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
    <div className="text-[11px] text-slate-400">{label}</div>
    <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
      {value}
    </div>
  </div>
)
