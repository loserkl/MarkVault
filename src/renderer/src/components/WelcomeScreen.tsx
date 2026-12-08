import React, { useState } from 'react'
import {
  FolderOpen,
  GitBranch,
  CheckCircle2,
  AlertCircle,
  Clock,
  ArrowRight,
  HardDrive,
  NotebookPen
} from 'lucide-react'
import type { GitAuthType } from '@shared/types'
import { Button, Select, TextField } from '../ui'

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
    const picked = await window.api.pickFolder('选择或新建本地仓库文件夹')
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
      setFeedback({
        ok: false,
        msg: `打开失败：${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  const handlePickCloneTarget = async () => {
    const picked = await window.api.pickFolder('选择一个空文件夹存放恢复的仓库')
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
      setFeedback({ ok: false, msg: '请填写仓库地址并选择本地空文件夹' })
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
    <div className="h-full w-full flex flex-col bg-shell mv-ambient-hero">
      <div
        className={`h-12 shrink-0 titlebar-drag flex items-center ${isMac ? 'pl-[84px]' : 'pl-4'} pr-4`}
      >
        <span className="text-footnote font-medium text-secondary">MarkVault</span>
      </div>

      <div className="flex-1 overflow-y-auto mv-thin-scroll flex items-center justify-center p-6">
        <div className="w-full max-w-2xl mv-view-enter">
          <div className="text-center mb-9">
            <div aria-hidden="true" className="mv-brand-mark inline-flex items-center justify-center w-16 h-16 rounded-xl mb-4">
              <NotebookPen className="w-7 h-7" strokeWidth={1.75} />
            </div>
            <h1 className="text-doc-title tracking-tight text-primary">欢迎使用 MarkVault</h1>
            <p className="mt-2 text-body text-secondary">
              本地优先的 Markdown 笔记，可通过 Git 在多台电脑间同步
            </p>
          </div>

          {feedback && (
            <div
              className={`mb-5 px-4 py-3 rounded-lg text-footnote flex items-start gap-2 border ${
                feedback.ok
                  ? 'bg-success-soft border-separator text-primary'
                  : 'bg-danger-soft border-separator text-danger'
              }`}
            >
              {feedback.ok ? (
                <CheckCircle2 className="w-4 h-4 text-success mt-0.5 shrink-0" strokeWidth={1.75} />
              ) : (
                <AlertCircle className="w-4 h-4 text-danger mt-0.5 shrink-0" strokeWidth={1.75} />
              )}
              <span className="break-all select-text">{feedback.msg}</span>
            </div>
          )}

          {mode === 'choice' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mv-stagger">
                <button
                  type="button"
                  data-composite-row
                  onClick={() => void handleOpenOrCreateLocal()}
                  className="mv-keyboard-focus group text-left p-5 rounded-xl mv-surface-card mv-card-interactive hover:border-accent/60"
                >
                  <div className="w-10 h-10 rounded-xl bg-subtle text-primary border border-separator group-hover:bg-accent-soft group-hover:text-accent group-hover:border-accent/20 flex items-center justify-center mb-3.5 transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-base)] group-hover:scale-105">
                    <FolderOpen className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div className="text-callout font-semibold text-primary flex items-center justify-between">
                    <span>创建或打开本地仓库</span>
                    <ArrowRight
                      className="w-4 h-4 text-tertiary group-hover:text-accent group-hover:translate-x-0.5 transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                      strokeWidth={1.75}
                    />
                  </div>
                  <p className="mt-1.5 text-footnote text-secondary leading-relaxed">
                    选择一个本地文件夹保存笔记与图片，之后可在设置中绑定远程仓库。
                  </p>
                </button>

                <button
                  type="button"
                  data-composite-row
                  onClick={() => {
                    setFeedback(null)
                    setMode('clone')
                  }}
                  className="mv-keyboard-focus group text-left p-5 rounded-xl mv-surface-card mv-card-interactive hover:border-accent/60"
                >
                  <div className="w-10 h-10 rounded-xl bg-subtle text-primary border border-separator group-hover:bg-accent-soft group-hover:text-accent group-hover:border-accent/20 flex items-center justify-center mb-3.5 transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-[var(--mv-dur-base)] group-hover:scale-105">
                    <GitBranch className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div className="text-callout font-semibold text-primary flex items-center justify-between">
                    <span>从 Git 仓库恢复</span>
                    <ArrowRight
                      className="w-4 h-4 text-tertiary group-hover:text-accent group-hover:translate-x-0.5 transition-[color,background-color,border-color,box-shadow,transform,opacity]"
                      strokeWidth={1.75}
                    />
                  </div>
                  <p className="mt-1.5 text-footnote text-secondary leading-relaxed">
                    从已有的 Gitee 或 GitHub 仓库拉取全部笔记与图片到这台电脑。
                  </p>
                </button>
              </div>

              {recentVaults.length > 0 && (
                <div className="p-4 rounded-xl bg-elevated border border-separator shadow-card">
                  <div className="px-2 text-caption font-medium text-secondary flex items-center gap-1.5 mb-2">
                    <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>最近打开的仓库</span>
                  </div>
                  <div className="space-y-1">
                    {recentVaults.map((vp) => {
                      const folderLabel = vp.split(/[\\/]/).filter(Boolean).pop() || vp
                      return (
                        <button data-composite-row
                          key={vp}
                          type="button"
                          onClick={() => void handleOpenRecent(vp)}
                          className="group w-full text-left px-2.5 py-2 rounded-lg hover:bg-subtle flex items-center gap-2.5 transition-colors"
                        >
                          <HardDrive className="w-4 h-4 text-secondary shrink-0" strokeWidth={1.75} />
                          <div className="min-w-0 flex-1">
                            <div className="text-body font-medium text-primary truncate">
                              {folderLabel}
                            </div>
                            <div className="text-caption text-tertiary truncate">{vp}</div>
                          </div>
                          <ArrowRight
                            className="w-3.5 h-3.5 text-tertiary group-hover:text-accent group-hover:translate-x-0.5 transition-[color,background-color,border-color,box-shadow,transform,opacity] shrink-0"
                            strokeWidth={1.75}
                          />
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleClone}
              className="p-6 rounded-xl bg-elevated border border-separator-strong space-y-4"
            >
              <div className="flex items-center justify-between border-b border-separator pb-3">
                <div className="text-headline text-primary flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-secondary" strokeWidth={1.75} />
                  <span>从远程 Git 仓库恢复</span>
                </div>
                <Button
                  variant="plain"
                  size="sm"
                  onClick={() => {
                    setMode('choice')
                    setFeedback(null)
                  }}
                >
                  返回
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <TextField
                    label="远程仓库地址"
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://gitee.com/yourname/my-notes.git"
                  />
                </div>
                <TextField
                  label="分支"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Select
                  label="认证方式"
                  value={authType}
                  onChange={(e) => setAuthType(e.target.value as GitAuthType)}
                >
                  <option value="https_token">HTTPS 私人令牌</option>
                  <option value="ssh">本机 SSH Key</option>
                  <option value="none">无认证</option>
                </Select>

                {authType === 'https_token' && (
                  <>
                    <TextField
                      label="用户名"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Gitee / GitHub 用户名"
                    />
                    <TextField
                      label="私人令牌"
                      type="password"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder="保存在系统钥匙串"
                    />
                  </>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-footnote font-medium text-secondary">
                  本地存放文件夹（空目录）
                </label>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <TextField
                      value={targetDir}
                      onChange={(e) => setTargetDir(e.target.value)}
                      placeholder="选择目标文件夹…"
                    />
                  </div>
                  <Button variant="secondary" size="md" onClick={() => void handlePickCloneTarget()}>
                    选择文件夹
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <Button
                  variant="secondary"
                  loading={testing}
                  disabled={!remoteUrl.trim()}
                  onClick={() => void handleTestConnection()}
                >
                  测试连接
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  loading={cloning}
                  disabled={!remoteUrl.trim() || !targetDir.trim()}
                >
                  {cloning ? '正在恢复…' : '拉取并恢复'}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
