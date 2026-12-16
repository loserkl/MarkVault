// 未选笔记库时仍可使用插件，也可打开本地目录或从 Git 恢复。
import { WORKSPACE_GUIDES } from '../data/pageGuides'
import { PageGuide } from '../ui/PageGuide'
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
import type { GitAuthType, InstalledPluginRecord } from '@shared/types'
import { Button, Select, TextField } from '../ui'
import { HomePluginBoard } from './home/HomePluginBoard'
import type { PluginCardActions } from './PluginCardInteractions'

interface WelcomeScreenProps {
  recentVaults: string[]
  plugins: InstalledPluginRecord[]
  pluginsLoading: boolean
  pluginActions: PluginCardActions
  onOpenPlugin: (id: string) => void
  onOpenPluginCenter: () => void
  onOpenGuide: () => void
  onOpenShortcuts: () => void
  isMac: boolean
  onVaultOpened: (vaultPath: string) => void
}

function cleanIpcErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  recentVaults,
  plugins,
  pluginsLoading,
  pluginActions,
  onOpenPlugin,
  onOpenPluginCenter,
  onOpenGuide,
  onOpenShortcuts,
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
    const picked = await window.api.pickFolder('选择或新建本地仓库文件夹（建议单独建文件夹，勿选软件安装目录）')
    if (!picked) return
    setFeedback(null)
    try {
      const res = await window.api.openVault(picked)
      onVaultOpened(res.vaultPath)
    } catch (err) {
      setFeedback({ ok: false, msg: cleanIpcErrorMessage(err) })
    }
  }

  const handleOpenRecommendedDefault = async () => {
    setFeedback(null)
    try {
      const defaultPath = await window.api.getRecommendedVaultPath()
      const res = await window.api.openVault(defaultPath)
      onVaultOpened(res.vaultPath)
    } catch (err) {
      setFeedback({ ok: false, msg: cleanIpcErrorMessage(err) })
    }
  }

  const handleOpenRecent = async (vaultPath: string) => {
    setFeedback(null)
    try {
      const res = await window.api.openVault(vaultPath)
      onVaultOpened(res.vaultPath)
    } catch (err) {
      setFeedback({
        ok: false,
        msg: `打开失败：${cleanIpcErrorMessage(err)}`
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
      setFeedback({ ok: false, msg: cleanIpcErrorMessage(err) })
    } finally {
      setCloning(false)
    }
  }

  return (
    <div className="h-full w-full flex flex-col bg-window" data-page-guide-surface>
      <div
        className={`h-[var(--mv-tab-height)] shrink-0 titlebar-drag flex items-center border-b border-separator bg-chrome ${isMac ? 'pl-[84px]' : 'pl-4'} pr-4`}
      >
        <span className="text-footnote font-medium text-secondary">MarkVault</span>
        <div className="ml-auto"><PageGuide guide={mode === 'clone' ? WORKSPACE_GUIDES.vaultClone : WORKSPACE_GUIDES.welcome} /></div>
      </div>

      <div className="flex-1 overflow-y-auto mv-thin-scroll p-5 sm:p-7">
        <div className={`w-full mx-auto ${mode === 'choice' ? 'max-w-5xl' : 'max-w-2xl'}`}>
          <header className="mb-5 flex items-center gap-3">
            <div aria-hidden="true" className="mv-brand-mark flex shrink-0 items-center justify-center w-10 h-10 rounded-lg">
              <NotebookPen className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <h1 className="text-title font-semibold tracking-tight text-primary">欢迎使用 MarkVault</h1>
          </header>

          {mode === 'choice' && (
            <div className="mb-6">
              <HomePluginBoard plugins={plugins} loading={pluginsLoading} isMac={isMac} pluginActions={pluginActions}
                onOpenPlugin={onOpenPlugin} onOpenPluginCenter={onOpenPluginCenter} onOpenGuide={onOpenGuide} onOpenShortcuts={onOpenShortcuts} />
              <h2 className="mt-5 text-headline font-semibold text-primary">笔记仓库</h2>
            </div>
          )}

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
              <div className="flex-1 min-w-0 space-y-2">
                <span className="block break-words whitespace-pre-line select-text">{feedback.msg}</span>
                {!feedback.ok && mode === 'choice' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => void handleOpenRecommendedDefault()}
                    >
                      使用推荐默认目录（{isMac ? '文稿/MarkVault' : '文档\\MarkVault'}）
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleOpenOrCreateLocal()}
                    >
                      重新选择目录
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}

          {mode === 'choice' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  data-composite-row
                  data-guide-target="open-vault"
                  onClick={() => void handleOpenOrCreateLocal()}
                  className="mv-keyboard-focus group text-left px-4 py-3.5 rounded-xl bg-elevated border border-separator hover:border-separator-strong hover:bg-subtle transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-subtle text-primary border border-separator group-hover:text-accent flex items-center justify-center mb-2.5 transition-colors">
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
                    笔记与附件存放在所选目录（建议单独新建文件夹，勿选软件安装目录）
                  </p>
                </button>

                <button
                  type="button"
                  data-composite-row
                  data-guide-target="clone-vault"
                  onClick={() => {
                    setFeedback(null)
                    setMode('clone')
                  }}
                  className="mv-keyboard-focus group text-left px-4 py-3.5 rounded-xl bg-elevated border border-separator hover:border-separator-strong hover:bg-subtle transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-subtle text-primary border border-separator group-hover:text-accent flex items-center justify-center mb-2.5 transition-colors">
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
                    下载已有笔记与附件
                  </p>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-sidebar border border-separator text-caption text-secondary">
                <span>不确定把仓库放哪里？推荐直接使用个人文档目录下的默认位置，避免系统权限拦截。</span>
                <Button
                  size="xs"
                  variant="secondary"
                  className="shrink-0"
                  onClick={() => void handleOpenRecommendedDefault()}
                >
                  一键使用默认目录
                </Button>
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
                    data-guide-target="vault-url"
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
                  <Button variant="secondary" size="md" data-guide-target="vault-destination" onClick={() => void handlePickCloneTarget()}>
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
