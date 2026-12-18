import React, { useEffect, useState } from 'react'
import {
  Bell,
  Calendar,
  CheckCircle2,
  Copy,
  FolderDown,
  GitBranch,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  Send,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  Zap
} from 'lucide-react'
import type { GitAuthType, SyncLog, SyncStatus, VaultStats } from '@shared/types'
import { api, buildClientIcsText, isDirectMode, type PublicConfigPayload } from '../lib/api'
import { browserDirectVault } from '../lib/directGit/browserVault'
import { offlineDb } from '../lib/offlineDb'
import {
  getCurrentPushSubscription,
  isIosDevice,
  isStandalonePwa,
  subscribeBrowserPush,
  unsubscribeBrowserPush
} from '../lib/push'

interface SettingsTabProps {
  config: PublicConfigPayload | null
  syncStatus: SyncStatus | null
  stats: VaultStats | null
  theme: 'auto' | 'light' | 'dark'
  onThemeChange: (t: 'auto' | 'light' | 'dark') => void
  onRefreshAll: () => Promise<void>
  onTriggerSync: () => Promise<void>
  syncingNow: boolean
  onLogout: () => Promise<void>
  onToast: (msg: string) => void
}

function formatTime(ts: number | null | undefined): string {
  if (!ts) return '尚未同步'
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  })
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  config,
  syncStatus,
  stats,
  theme,
  onThemeChange,
  onRefreshAll,
  onTriggerSync,
  syncingNow,
  onLogout,
  onToast
}) => {
  // Git config form
  const [remoteUrl, setRemoteUrl] = useState(config?.git.remoteUrl || '')
  const [branch, setBranch] = useState(config?.git.branch || 'main')
  const [authType, setAuthType] = useState<GitAuthType>(config?.git.authType || 'https_token')
  const [username, setUsername] = useState(config?.git.username || '')
  const [token, setToken] = useState('')
  const [autoSync, setAutoSync] = useState(config?.git.autoSyncEnabled ?? true)
  const [syncInterval, setSyncInterval] = useState(config?.git.syncIntervalMinutes ?? 5)
  const [gitBusy, setGitBusy] = useState(false)

  // Local desktop vault import
  const [localPath, setLocalPath] = useState(config?.localSourceVaultPath || '')
  const [importingLocal, setImportingLocal] = useState(false)

  // Sync logs
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([])
  const [showLogs, setShowLogs] = useState(false)

  // Push notifications
  const [browserSubscribed, setBrowserSubscribed] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [barkUrl, setBarkUrl] = useState('')
  const [testingPush, setTestingPush] = useState(false)

  // Shortcuts & Security
  const [shortcutsToken, setShortcutsToken] = useState<string | null>(null)
  const [newPin, setNewPin] = useState('')
  const [cachedNotesCount, setCachedNotesCount] = useState(0)

  const directMode = isDirectMode()
  const iosNotStandalone = isIosDevice() && !isStandalonePwa()

  const handleDownloadDirectIcs = async () => {
    try {
      const rems = await browserDirectVault.listReminders(false)
      const ics = buildClientIcsText(rems)
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'markvault-reminders.ics'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      onToast('已导出日历提醒文件 (.ics)，点开即可一键加入 iPhone 日历')
    } catch {
      onToast('导出日历文件失败')
    }
  }

  useEffect(() => {
    if (!config) return
    setRemoteUrl(config.git.remoteUrl)
    setBranch(config.git.branch || 'main')
    setAuthType(config.git.authType || 'https_token')
    setUsername(config.git.username || '')
    setAutoSync(config.git.autoSyncEnabled)
    setSyncInterval(config.git.syncIntervalMinutes || 5)
    if (config.localSourceVaultPath) setLocalPath(config.localSourceVaultPath)
  }, [config])

  useEffect(() => {
    getCurrentPushSubscription()
      .then((sub) => setBrowserSubscribed(Boolean(sub)))
      .catch(() => {})
    offlineDb.countCachedNotes().then(setCachedNotesCount).catch(() => {})
    api
      .getSyncStatus()
      .then((res) => setSyncLogs(res.logs))
      .catch(() => {})
  }, [syncStatus?.lastSyncedAt])

  const handleSaveSyncPolicy = async (nextAuto: boolean, nextMin: number) => {
    setAutoSync(nextAuto)
    setSyncInterval(nextMin)
    try {
      await api.updateSyncConfig({
        autoSyncEnabled: nextAuto,
        syncIntervalMinutes: nextMin
      })
      onToast(nextAuto ? `已开启每 ${nextMin} 分钟定时同步` : '已暂停自动定时同步')
      await onRefreshAll()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新同步策略失败')
    }
  }

  const handleTestGit = async () => {
    if (!remoteUrl.trim()) {
      onToast('请先填写 Git 仓库地址')
      return
    }
    setGitBusy(true)
    try {
      const res = await api.testGit({
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || 'main',
        authType,
        username: username.trim(),
        token: token.trim() || undefined
      })
      onToast(res.ok ? `连接成功：${res.message}` : `连接失败：${res.message}`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '连接测试失败')
    } finally {
      setGitBusy(false)
    }
  }

  const handleSaveGitConfig = async () => {
    setGitBusy(true)
    try {
      await api.updateSyncConfig({
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || 'main',
        authType,
        username: username.trim(),
        token: token.trim() || undefined,
        autoSyncEnabled: autoSync,
        syncIntervalMinutes: syncInterval
      })
      setToken('')
      await onRefreshAll()
      onToast('Git 配置已保存')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败')
    } finally {
      setGitBusy(false)
    }
  }

  const handleCloneAndBind = async () => {
    if (!remoteUrl.trim()) {
      onToast('请先填写 Git 仓库地址')
      return
    }
    if (!window.confirm('将从该远程仓库完整拉取 MarkVault 笔记库并替换当前伴侣库缓存，确定继续吗？')) {
      return
    }
    setGitBusy(true)
    try {
      const res = await api.cloneGit({
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || 'main',
        authType,
        username: username.trim(),
        token: token.trim() || undefined,
        autoSyncEnabled: autoSync,
        syncIntervalMinutes: syncInterval
      })
      setToken('')
      await onRefreshAll()
      onToast(res.message)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '拉取仓库失败')
    } finally {
      setGitBusy(false)
    }
  }

  const handleImportLocal = async () => {
    if (!localPath.trim()) {
      onToast('请输入电脑端 MarkVault 笔记库文件夹路径')
      return
    }
    setImportingLocal(true)
    try {
      const res = await api.importLocalVault(localPath.trim())
      await onRefreshAll()
      onToast(`已安全合并本地快照（共 ${res.noteCount} 篇笔记，新增 ${res.copiedAssets} 张附件）`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导入本地库失败')
    } finally {
      setImportingLocal(false)
    }
  }

  const handleToggleWebPush = async () => {
    if (!config) return
    setPushBusy(true)
    try {
      if (browserSubscribed) {
        const endpoint = await unsubscribeBrowserPush()
        if (endpoint) await api.unsubscribePush(endpoint)
        setBrowserSubscribed(false)
        await onRefreshAll()
        onToast('已关闭本机 Web Push 推送')
      } else {
        const sub = await subscribeBrowserPush(config.notifications.vapidPublicKey)
        const label = isIosDevice() ? 'iPhone 主屏 PWA' : '浏览器设备'
        await api.subscribePush(sub, label)
        setBrowserSubscribed(true)
        await onRefreshAll()
        onToast('已开启 iPhone 锁屏推送通知！')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '推送设置失败')
    } finally {
      setPushBusy(false)
    }
  }

  const handleSaveBark = async () => {
    try {
      await api.updatePushSettings({ barkUrl: barkUrl.trim() })
      setBarkUrl('')
      await onRefreshAll()
      onToast('Bark 推送地址已保存')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存 Bark 失败')
    }
  }

  const handleTestPush = async () => {
    setTestingPush(true)
    try {
      const res = await api.testPush()
      const parts: string[] = []
      if (res.summary.webPushAttempted > 0) {
        parts.push(`WebPush ${res.summary.webPushSent}/${res.summary.webPushAttempted}`)
      }
      if (res.summary.barkAttempted) {
        parts.push(`Bark ${res.summary.barkOk ? '成功' : '失败'}`)
      }
      if (parts.length === 0) {
        onToast('尚未开启 Web Push 或配置 Bark 地址')
      } else if (res.summary.errors.length > 0) {
        onToast(`${parts.join(' · ')}（${res.summary.errors[0]}）`)
      } else {
        onToast(`测试推送已发出：${parts.join(' · ')}`)
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '测试推送失败')
    } finally {
      setTestingPush(false)
    }
  }

  const copyText = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val)
      onToast(`已复制${label}`)
    } catch {
      onToast('复制失败，请长按文本复制')
    }
  }

  const icsUrl = config
    ? `${window.location.origin}/api/calendar/${config.notifications.icsToken}.ics`
    : ''
  const shortcutsUrl = `${window.location.origin}/api/shortcuts/capture`

  return (
    <>
      <header className="mv-topbar">
        <div className="mv-topbar-row">
          <h1 className="mv-title">设置与同步</h1>
          <button
            type="button"
            className="mv-btn mv-btn-secondary"
            style={{ minHeight: 32, padding: '0 10px', fontSize: 13 }}
            onClick={onTriggerSync}
            disabled={syncingNow}
          >
            <RefreshCw size={14} className={syncingNow ? 'mv-spin' : ''} />
            立即同步
          </button>
        </div>
      </header>

      <main className="mv-scroll">
        {/* 1. Sync Status & Schedule */}
        <div className="mv-section-label">
          {directMode ? '零服务器直连 Git 同步（Mac 关机可用）' : '定时同步状态'}
        </div>
        <div className="mv-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 15.5, fontWeight: 700 }}>
                {syncStatus?.state === 'syncing'
                  ? '正在同步...'
                  : syncStatus?.state === 'unconfigured'
                    ? '未绑定远程 Git 仓库'
                    : syncStatus?.state === 'error' || syncStatus?.state === 'blocked'
                      ? '同步异常'
                      : '同步运行正常'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--mv-text-muted)', marginTop: 2 }}>
                上次同步：{formatTime(syncStatus?.lastSyncedAt)}
              </div>
              {syncStatus?.nextSyncAt && (
                <div style={{ fontSize: 12.5, color: 'var(--mv-text-muted)' }}>
                  下次定时：{formatTime(syncStatus.nextSyncAt)}
                </div>
              )}
            </div>
            {stats && (
              <div style={{ textAlign: 'right', fontSize: 12.5, color: 'var(--mv-text-secondary)' }}>
                <div>{stats.noteCount} 篇笔记</div>
                <div>{stats.attachmentCount} 个附件</div>
              </div>
            )}
          </div>

          {syncStatus?.lastError && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'var(--mv-danger-soft)',
                color: 'var(--mv-danger)',
                fontSize: 12.5,
                marginBottom: 10
              }}
            >
              {syncStatus.lastError}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: 10,
              borderTop: '1px solid var(--mv-border)'
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 600 }}>后台定时同步频率</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <select
                className="mv-select"
                style={{ width: 'auto', padding: '5px 10px', fontSize: 13 }}
                value={autoSync ? String(syncInterval) : 'off'}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === 'off') handleSaveSyncPolicy(false, syncInterval)
                  else handleSaveSyncPolicy(true, Number(v))
                }}
              >
                <option value="off">已关闭</option>
                <option value="1">每 1 分钟</option>
                <option value="3">每 3 分钟</option>
                <option value="5">每 5 分钟（推荐）</option>
                <option value="10">每 10 分钟</option>
                <option value="30">每 30 分钟</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            className="mv-list-row"
            style={{ marginTop: 6, padding: '6px 4px', minHeight: 34, fontSize: 13, color: 'var(--mv-accent)' }}
            onClick={() => setShowLogs((v) => !v)}
          >
            <span>{showLogs ? '收起同步日志' : `查看最近同步日志 (${syncLogs.length})`}</span>
          </button>

          {showLogs && (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--mv-text-secondary)' }}>
              {syncLogs.length === 0 ? (
                <div>暂无同步记录</div>
              ) : (
                syncLogs.slice(0, 8).map((log) => (
                  <div
                    key={log.id}
                    style={{
                      padding: '6px 0',
                      borderTop: '1px solid var(--mv-border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <span style={{ color: log.status === 'error' ? 'var(--mv-danger)' : 'var(--mv-text)' }}>
                      [{log.status}] {log.message}
                    </span>
                    <span style={{ whiteSpace: 'nowrap', color: 'var(--mv-text-muted)' }}>
                      {formatTime(log.syncedAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* 2. iPhone Push Notifications */}
        <div className="mv-section-label">iPhone 提醒通知</div>
        <div className="mv-card">
          {!directMode && iosNotStandalone && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--mv-accent-soft)',
                color: 'var(--mv-accent)',
                fontSize: 13,
                lineHeight: 1.55,
                marginBottom: 12
              }}
            >
              <Smartphone size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              开启 iPhone 锁屏推送需先在 Safari 点底部「分享 → 添加到主屏幕」，然后从桌面图标打开再点下方按钮。
            </div>
          )}

          {!directMode ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Bell size={16} style={{ color: 'var(--mv-accent)' }} />
                  PWA 锁屏推送（Web Push）
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--mv-text-muted)', marginTop: 2 }}>
                  已绑定 {config?.notifications.subscriptionCount ?? 0} 台设备 · 免开发者账号
                </div>
              </div>
              <button
                type="button"
                className={`mv-btn ${browserSubscribed ? 'mv-btn-secondary' : 'mv-btn-primary'}`}
                style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                onClick={handleToggleWebPush}
                disabled={pushBusy}
              >
                {pushBusy ? '处理中...' : browserSubscribed ? '已开启' : '开启推送'}
              </button>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--mv-text-secondary)', lineHeight: 1.6 }}>
              <strong style={{ color: 'var(--mv-text)' }}>零服务器模式提醒说明：</strong>
              打开 App 时自动检测到期提醒并触发 Bark；如需在 <strong>Mac 与手机均熄屏时</strong> 准时锁屏提醒，推荐点击下方「导入 iPhone 日历 (.ics)」或使用仓库内置的免费 GitHub Actions 定时 Bark 推送脚本。
            </div>
          )}

          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--mv-border)' }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 6 }}>
              Bark 推送通道（App Store 免费原生 APNs）
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--mv-text-muted)', marginBottom: 8 }}>
              {config?.notifications.barkConfigured
                ? `当前已配置：${config.notifications.barkUrlMasked}`
                : '装了 Bark 的话填入推送地址，通知直达 iPhone 锁屏'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="url"
                className="mv-input"
                placeholder="https://api.day.app/你的Key"
                value={barkUrl}
                onChange={(e) => setBarkUrl(e.target.value)}
                style={{ flex: 1, fontSize: 13.5, padding: '8px 10px' }}
              />
              <button
                type="button"
                className="mv-btn mv-btn-secondary"
                onClick={handleSaveBark}
                disabled={!barkUrl.trim()}
              >
                保存
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mv-btn mv-btn-primary"
              style={{ flex: 1, minHeight: 36, fontSize: 13.5 }}
              onClick={handleTestPush}
              disabled={testingPush}
            >
              <Send size={14} /> {testingPush ? '发送中...' : '发送测试通知'}
            </button>
            {directMode ? (
              <button
                type="button"
                className="mv-btn mv-btn-secondary"
                style={{ flex: 1, minHeight: 36, fontSize: 13.5 }}
                onClick={handleDownloadDirectIcs}
              >
                <Calendar size={14} /> 导出到 iPhone 日历
              </button>
            ) : (
              <button
                type="button"
                className="mv-btn mv-btn-secondary"
                style={{ flex: 1, minHeight: 36, fontSize: 13.5 }}
                onClick={() => copyText(icsUrl, '日历 .ics 订阅链接')}
                disabled={!icsUrl}
              >
                <Calendar size={14} /> 复制日历订阅 (.ics)
              </button>
            )}
          </div>
        </div>

        {/* 3. Connect Desktop MarkVault Repository */}
        <div className="mv-section-label">绑定桌面端 MarkVault 笔记库</div>
        <div className="mv-card">
          <div style={{ fontSize: 14.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <GitBranch size={16} style={{ color: 'var(--mv-accent)' }} />
            Git 仓库同步（与桌面端共用同一仓库）
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input
              type="url"
              className="mv-input"
              placeholder="仓库地址（Gitee / GitHub HTTPS .git）"
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                type="text"
                className="mv-input"
                placeholder="分支 (main)"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              />
              <select
                className="mv-select"
                value={authType}
                onChange={(e) => setAuthType(e.target.value as GitAuthType)}
              >
                <option value="https_token">HTTPS + Token</option>
                <option value="ssh">SSH 密钥</option>
                <option value="none">免认证</option>
              </select>
            </div>
            {authType === 'https_token' && (
              <>
                <input
                  type="text"
                  className="mv-input"
                  placeholder="Git 用户名（Gitee/GitHub 账号名）"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
                <input
                  type="password"
                  className="mv-input"
                  placeholder={config?.git.hasToken ? '已保存令牌（留空则保持不变）' : '个人访问令牌 (PAT)'}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="mv-btn mv-btn-secondary"
              style={{ flex: 1, fontSize: 13 }}
              onClick={handleTestGit}
              disabled={gitBusy}
            >
              测试连接
            </button>
            <button
              type="button"
              className="mv-btn mv-btn-secondary"
              style={{ flex: 1, fontSize: 13 }}
              onClick={handleSaveGitConfig}
              disabled={gitBusy}
            >
              仅保存
            </button>
            <button
              type="button"
              className="mv-btn mv-btn-primary"
              style={{ width: '100%', fontSize: 13.5 }}
              onClick={handleCloneAndBind}
              disabled={gitBusy}
            >
              <CheckCircle2 size={15} /> {gitBusy ? '正在连接仓库...' : '克隆并绑定远程仓库'}
            </button>
          </div>

          {!directMode && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--mv-border)' }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <FolderDown size={15} /> 本机桌面库快速导入（无需 Git 也能先试用）
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="mv-input"
                  placeholder="如 /Users/你的名字/Documents/MarkVault"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  style={{ flex: 1, fontSize: 13.5, padding: '8px 10px' }}
                />
                <button
                  type="button"
                  className="mv-btn mv-btn-secondary"
                  onClick={handleImportLocal}
                  disabled={importingLocal || !localPath.trim()}
                >
                  {importingLocal ? '导入中' : '导入'}
                </button>
              </div>
            </div>
          )}
        </div>

        {!directMode && (
          <>
            {/* 4. iPhone Shortcuts Webhook */}
            <div className="mv-section-label">iPhone 快捷指令（一键速记/提醒）</div>
            <div className="mv-card">
              <div style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <Zap size={15} style={{ color: 'var(--mv-accent)' }} />
                绑定侧边按钮 / 轻点背面两下
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--mv-text-secondary)', lineHeight: 1.6 }}>
                在 iPhone「快捷指令」中新建指令，添加「获取 URL 内容」→ 方法 <code>POST</code> → Header
                加 <code>X-MarkVault-Token</code>，JSON 传 <code>{'{"mode":"memo","text":"内容"}'}</code>（mode
                可选 <code>memo</code> / <code>reminder</code> / <code>note</code>）。
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mv-btn mv-btn-secondary"
                  style={{ flex: 1, fontSize: 13 }}
                  onClick={() => copyText(shortcutsUrl, '快捷指令 Webhook 地址')}
                >
                  <Copy size={14} /> 复制接口地址
                </button>
                <button
                  type="button"
                  className="mv-btn mv-btn-secondary"
                  style={{ flex: 1, fontSize: 13 }}
                  onClick={async () => {
                    try {
                      const info = await api.getShortcutsInfo()
                      setShortcutsToken(info.apiToken)
                      await copyText(info.apiToken, '快捷指令 Token')
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : '获取令牌失败')
                    }
                  }}
                >
                  <KeyRound size={14} /> 复制 API 令牌
                </button>
              </div>
              {shortcutsToken && (
                <div
                  style={{
                    marginTop: 8,
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: 'var(--mv-surface-2)',
                    fontSize: 11.5,
                    fontFamily: 'var(--mv-font-mono)',
                    wordBreak: 'break-all'
                  }}
                >
                  {shortcutsToken}
                </div>
              )}
            </div>
          </>
        )}

        {/* 5. Appearance, Offline Cache & Security */}
        <div className="mv-section-label">外观、缓存与安全</div>
        <div className="mv-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>界面主题</span>
            <div style={{ display: 'flex', gap: 6 }}>
              {(
                [
                  ['auto', '自动', Smartphone],
                  ['light', '浅色', Sun],
                  ['dark', '深色', Moon]
                ] as const
              ).map(([val, label, Icon]) => (
                <button
                  key={val}
                  type="button"
                  className={`mv-chip ${theme === val ? 'active' : ''}`}
                  onClick={() => onThemeChange(val)}
                >
                  <Icon size={13} /> {label}
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '10px 0',
              borderTop: '1px solid var(--mv-border)',
              borderBottom: '1px solid var(--mv-border)'
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>本地离线缓存</div>
              <div style={{ fontSize: 12.5, color: 'var(--mv-text-muted)' }}>
                已缓存 {cachedNotesCount} 篇完整笔记（无网也可阅读）
              </div>
            </div>
            <button
              type="button"
              className="mv-btn mv-btn-secondary"
              style={{ minHeight: 32, padding: '0 10px', fontSize: 13 }}
              onClick={async () => {
                await offlineDb.clearAll()
                setCachedNotesCount(0)
                onToast('已清理本地离线缓存')
              }}
            >
              <Trash2 size={14} /> 清理
            </button>
          </div>

          {!directMode && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <Shield size={15} /> 修改访问口令
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="password"
                  className="mv-input"
                  placeholder="输入新访问口令（至少 4 位）"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  style={{ flex: 1, fontSize: 13.5, padding: '8px 10px' }}
                />
                <button
                  type="button"
                  className="mv-btn mv-btn-secondary"
                  disabled={newPin.trim().length < 4}
                  onClick={async () => {
                    try {
                      await api.updatePin(newPin.trim())
                      setNewPin('')
                      onToast('访问口令已更新，请重新登录')
                      await onLogout()
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : '修改失败')
                    }
                  }}
                >
                  修改
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            className="mv-btn mv-btn-danger"
            style={{ width: '100%', marginTop: 14 }}
            onClick={onLogout}
          >
            <LogOut size={15} /> {directMode ? '断开仓库并清除本机令牌' : '锁定并退出登录'}
          </button>
        </div>
      </main>
    </>
  )
}
