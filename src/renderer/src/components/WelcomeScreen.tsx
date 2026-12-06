import React, { useState } from 'react'
import {
  FolderOpen,
  GitBranch,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Clock,
  ArrowRight,
  HardDrive
} from 'lucide-react'
import type { GitAuthType } from '@shared/types'

interface WelcomeScreenProps {
  recentVaults: string[]
  isMac: boolean
  onVaultOpened: (vaultPath: string) => void
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  recentVaults,
  isMac,
  onVaultOpened
}) => {
  const [mode, setMode] = useState<'choice' | 'clone'>('choice')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [branch, setBranch] = useState('main')
  const [authType, setAuthType] = useState<GitAuthType>('https_token')
  const [username, setUsername] = useState('')
  const [token, setToken] = useState('')
  const [targetDir, setTargetDir] = useState('')
  const [testing, setTesting] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null)

  const handleOpenOrCreateLocal = async () => {
    const picked = await window.api.pickFolder('选择或新建本地笔记仓库文件夹')
    if (!picked) return
    try {
      const res = await window.api.openVault(picked)
      onVaultOpened(res.vaultPath)
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleOpenRecent = async (vaultPath: string) => {
    try {
      const res = await window.api.openVault(vaultPath)
      onVaultOpened(res.vaultPath)
    } catch (err) {
      setFeedback({ ok: false, msg: `打开失败: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  const handlePickCloneTarget = async () => {
    const picked = await window.api.pickFolder('选择一个空文件夹用于存放拉取的笔记仓库')
    if (picked) setTargetDir(picked)
  }

  const handleTestConnection = async () => {
    setTesting(true)
    setFeedback(null)
    try {
      const res = await window.api.testGitConnection({
        remoteUrl,
        authType,
        username,
        token
      })
      setFeedback({ ok: res.ok, msg: res.message })
      if (res.ok && res.branches.length > 0 && !res.branches.includes(branch)) {
        setBranch(res.branches[0])
      }
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!remoteUrl.trim() || !targetDir.trim()) {
      setFeedback({ ok: false, msg: '请填写 Git 仓库地址并选择本地空文件夹' })
      return
    }
    setCloning(true)
    setFeedback(null)
    try {
      const res = await window.api.cloneVaultFromGit({
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || 'main',
        authType,
        username: username.trim(),
        token: token.trim(),
        targetDir: targetDir.trim()
      })
      onVaultOpened(res.vaultPath)
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setCloning(false)
    }
  }

  return (
    <div className="h-full w-full flex flex-col bg-[#f5f5f7] dark:bg-[#161618]">
      {/* Draggable Titlebar */}
      <div className={`h-[52px] shrink-0 titlebar-drag flex items-center ${isMac ? 'pl-20' : 'pl-4'} pr-4`}>
        <span className="text-[12px] font-medium text-[#86868b]">MarkVault · 本地优先 Markdown 笔记</span>
      </div>

      <div className="flex-1 overflow-y-auto flex items-center justify-center p-6">
        <div className="w-full max-w-2xl">
          <div className="text-center mb-8">
            <div className="inline-flex flex-col items-center justify-start w-16 h-16 rounded-[18px] bg-white dark:bg-[#2c2c2e] shadow-[0_10px_28px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_30px_rgba(0,0,0,0.5)] mb-4 overflow-hidden ring-1 ring-black/[0.08] dark:ring-white/[0.12]">
              <div className="w-full h-4 bg-gradient-to-b from-[#0A84FF] to-[#0066D6]" />
              <div className="flex-1 flex items-center justify-center">
                <span className="text-[24px] font-extrabold tracking-tight text-[#1d1d1f] dark:text-white leading-none">
                  M
                </span>
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1d1d1f] dark:text-white">
              欢迎使用 MarkVault
            </h1>
            <p className="mt-2 text-[13.5px] text-[#6e6e73] dark:text-[#98989d]">
              极致轻量 · 本地 SQLite 随 Git 定时同步 · 跨 macOS & Windows 无痛换机
            </p>
          </div>

          {feedback && (
            <div
              className={`mb-5 px-4 py-3 rounded-xl text-sm flex items-start gap-2.5 border ${
                feedback.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              }`}
            >
              {feedback.ok ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              )}
              <span className="break-all select-text">{feedback.msg}</span>
            </div>
          )}

          {mode === 'choice' ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  onClick={handleOpenOrCreateLocal}
                  className="group text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 hover:shadow-md transition-all"
                >
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                    <FolderOpen className="w-5 h-5" />
                  </div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                    <span>创建 / 打开本地仓库</span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    选择一个本地文件夹自动初始化 SQLite 数据库（data/notes.sqlite）与附件目录，随时可在设置中绑定 Gitee / GitHub。
                  </p>
                </button>

                <button
                  onClick={() => {
                    setFeedback(null)
                    setMode('clone')
                  }}
                  className="group text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 hover:shadow-md transition-all"
                >
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                    <GitBranch className="w-5 h-5" />
                  </div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between">
                    <span>从 Git 仓库恢复（换电脑）</span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-500 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    填入你的 Gitee / GitHub 笔记仓库与令牌，自动克隆 SQLite 数据库与所有图片到本地并秒级重建中文全文检索。
                  </p>
                </button>
              </div>

              {recentVaults.length > 0 && (
                <div className="p-4 rounded-2xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-2.5">
                    <Clock className="w-3.5 h-3.5" />
                    最近打开的仓库
                  </div>
                  <div className="space-y-1.5">
                    {recentVaults.map((vp) => (
                      <button
                        key={vp}
                        onClick={() => handleOpenRecent(vp)}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                      >
                        <HardDrive className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="text-sm text-slate-700 dark:text-slate-200 truncate flex-1">
                          {vp}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleClone}
              className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-emerald-500" />
                  从远程 Git 仓库恢复笔记
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMode('choice')
                    setFeedback(null)
                  }}
                  className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  返回
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Git 仓库地址 (Gitee / GitHub / GitLab)
                  </label>
                  <input
                    type="text"
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://gitee.com/yourname/my-notes.git"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    分支名称
                  </label>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main / master"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    认证方式
                  </label>
                  <select
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as GitAuthType)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="https_token">HTTPS + 私人令牌 (推荐)</option>
                    <option value="ssh">本机 SSH Key</option>
                    <option value="none">无认证 (公开/本地仓库)</option>
                  </select>
                </div>

                {authType === 'https_token' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        用户名 (Gitee 必填)
                      </label>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Gitee/GitHub 用户名"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        私人令牌 (PAT)
                      </label>
                      <input
                        type="password"
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        placeholder="将加密存入系统钥匙串"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                      />
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  本地存放文件夹（请选空目录）
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={targetDir}
                    onChange={(e) => setTargetDir(e.target.value)}
                    placeholder="点击右侧选择本地目标文件夹..."
                    className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 select-text"
                  />
                  <button
                    type="button"
                    onClick={handlePickCloneTarget}
                    className="px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    选择目录
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing || !remoteUrl.trim()}
                  className="px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  测试连接
                </button>

                <button
                  type="submit"
                  disabled={cloning || !remoteUrl.trim() || !targetDir.trim()}
                  className="px-5 py-2 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 flex items-center gap-1.5 shadow-sm"
                >
                  {cloning && <Loader2 className="w-4 h-4 animate-spin" />}
                  {cloning ? '正在拉取并恢复...' : '拉取并恢复全部笔记'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
