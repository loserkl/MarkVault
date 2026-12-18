import React, { useEffect, useState } from 'react'
import { Cloud, GitBranch, Lock, Server, Share, ShieldCheck, Smartphone } from 'lucide-react'
import { api, probeCompanionServerAvailable } from '../lib/api'
import { isIosDevice, isStandalonePwa } from '../lib/push'

interface LockGateProps {
  onSuccess: () => void
}

export const LockGate: React.FC<LockGateProps> = ({ onSuccess }) => {
  const [hasCompanionServer, setHasCompanionServer] = useState(false)
  const [activeMode, setActiveMode] = useState<'direct' | 'server'>('direct')

  // Direct Git form
  const [remoteUrl, setRemoteUrl] = useState('')
  const [branch, setBranch] = useState('main')
  const [gitToken, setGitToken] = useState('')

  // Companion server PIN form
  const [pin, setPin] = useState('')

  const [loading, setLoading] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [error, setError] = useState('')

  const showIosInstallHint = isIosDevice() && !isStandalonePwa()

  useEffect(() => {
    probeCompanionServerAvailable().then((avail) => {
      setHasCompanionServer(avail)
    })
  }, [])

  const handleDirectConnect = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!remoteUrl.trim() || loading) return
    setLoading(true)
    setError('')
    setStatusText('正在验证仓库并拉取 notes.sqlite...')
    try {
      await api.connectDirectGit({
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || 'main',
        token: gitToken.trim(),
        autoSyncEnabled: true,
        syncIntervalMinutes: 5
      })
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : '连接远程仓库失败')
    } finally {
      setLoading(false)
      setStatusText('')
    }
  }

  const handleServerLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pin.trim() || loading) return
    setLoading(true)
    setError('')
    try {
      await api.login(pin.trim())
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="mv-shell"
      style={{
        justifyContent: 'center',
        padding: '20px 18px calc(var(--mv-safe-bottom) + 20px)',
        overflowY: 'auto'
      }}
    >
      <div className="mv-card" style={{ padding: 22 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
          <img
            src="./icons/icon-192.png"
            alt="MarkVault"
            style={{
              width: 60,
              height: 60,
              borderRadius: 15,
              marginBottom: 12,
              boxShadow: 'var(--mv-shadow-sm)'
            }}
          />
          <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>MarkVault 手机版</h1>
          <p style={{ margin: '5px 0 0', fontSize: 13, color: 'var(--mv-text-secondary)' }}>
            零服务器直连 Gitee / GitHub · Mac 关机也能随时 5G 用
          </p>
        </div>

        {hasCompanionServer && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 16 }}>
            <button
              type="button"
              className={`mv-btn ${activeMode === 'direct' ? 'mv-btn-primary' : 'mv-btn-secondary'}`}
              style={{ minHeight: 34, fontSize: 13 }}
              onClick={() => {
                setActiveMode('direct')
                setError('')
              }}
            >
              <Cloud size={14} /> 零服务器直连
            </button>
            <button
              type="button"
              className={`mv-btn ${activeMode === 'server' ? 'mv-btn-primary' : 'mv-btn-secondary'}`}
              style={{ minHeight: 34, fontSize: 13 }}
              onClick={() => {
                setActiveMode('server')
                setError('')
              }}
            >
              <Server size={14} /> 伴侣服务端
            </button>
          </div>
        )}

        {activeMode === 'direct' ? (
          <form onSubmit={handleDirectConnect} style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--mv-text-secondary)', marginBottom: 5 }}>
                  Gitee / GitHub 笔记仓库地址
                </label>
                <input
                  type="url"
                  className="mv-input"
                  placeholder="https://gitee.com/你的账号/仓库名.git"
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--mv-text-secondary)', marginBottom: 5 }}>
                  分支名
                </label>
                <input
                  type="text"
                  className="mv-input"
                  placeholder="main"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--mv-text-secondary)', marginBottom: 5 }}>
                  个人访问令牌（私有令牌 PAT）
                </label>
                <input
                  type="password"
                  className="mv-input"
                  placeholder="粘贴你在桌面端使用的 Gitee/GitHub 令牌"
                  value={gitToken}
                  onChange={(e) => setGitToken(e.target.value)}
                />
              </div>
            </div>

            <div
              style={{
                marginTop: 10,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 6,
                fontSize: 12,
                color: 'var(--mv-text-muted)',
                lineHeight: 1.5
              }}
            >
              <ShieldCheck size={15} style={{ color: 'var(--mv-success)', flexShrink: 0, marginTop: 1 }} />
              <span>令牌仅存在你 iPhone 浏览器本地，直接 HTTPS 通信 Gitee/GitHub，绝不经过任何中转服务器。</span>
            </div>

            {statusText && (
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--mv-accent)' }}>{statusText}</div>
            )}
            {error && (
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--mv-danger)' }}>{error}</div>
            )}

            <button
              type="submit"
              className="mv-btn mv-btn-primary"
              disabled={loading || !remoteUrl.trim()}
              style={{ width: '100%', marginTop: 14, minHeight: 44 }}
            >
              <GitBranch size={16} />
              {loading ? '正在拉取笔记库...' : '连接并同步笔记库'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleServerLogin} style={{ marginTop: 18 }}>
            <label
              style={{
                display: 'block',
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--mv-text-secondary)',
                marginBottom: 8
              }}
            >
              伴侣服务访问口令
            </label>
            <input
              type="password"
              className="mv-input"
              placeholder="请输入伴侣服务端 6 位访问口令"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
            />
            {error && (
              <div style={{ marginTop: 8, fontSize: 13, color: 'var(--mv-danger)' }}>{error}</div>
            )}
            <button
              type="submit"
              className="mv-btn mv-btn-primary"
              disabled={loading || !pin.trim()}
              style={{ width: '100%', marginTop: 14, minHeight: 44 }}
            >
              <Lock size={16} />
              {loading ? '正在验证...' : '解锁进入笔记库'}
            </button>
          </form>
        )}
      </div>

      {showIosInstallHint && (
        <div
          className="mv-card"
          style={{
            marginTop: 12,
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
            background: 'var(--mv-surface-2)'
          }}
        >
          <Smartphone size={18} style={{ color: 'var(--mv-accent)', flexShrink: 0, marginTop: 2 }} />
          <div style={{ fontSize: 12.5, color: 'var(--mv-text-secondary)', lineHeight: 1.55 }}>
            <strong style={{ color: 'var(--mv-text)' }}>添加到 iPhone 主屏幕：</strong>
            点 Safari 底部 <Share size={13} style={{ verticalAlign: '-2px' }} /> 分享 → 「添加到主屏幕」，即可全屏像原生 App 一样 5G/离线随时用。
          </div>
        </div>
      )}
    </div>
  )
}
