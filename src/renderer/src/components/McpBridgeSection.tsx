import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FolderOpen,
  KeyRound,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal
} from 'lucide-react'
import {
  buildProjectArchiveRule,
  DEFAULT_MCP_BRIDGE_PORT,
  type McpBridgeClientSnippets,
  type McpBridgePermissionMode,
  type McpBridgeStatus,
  type McpClientTargetId
} from '@shared/mcpBridge'
import type { Folder } from '@shared/types'
import { Button, DropdownSelect, SegmentedControl, Switch, TextField } from '../ui'
import { copyTextToClipboard } from '../utils/clipboardWrite'

interface McpBridgeSectionProps {
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

type SnippetTab = 'json' | 'claude' | 'codex' | 'http' | 'prompt'

const PERMISSION_DESCRIPTIONS: Record<McpBridgePermissionMode, string> = {
  'read-only': '仅允许外部 AI 查看目录、检索与读取非加锁笔记，不能新建或修改任何内容。',
  'safe-write': '推荐：允许读取、新建笔记、追加内容、写入今日日记与创建待办；禁止覆盖旧文与删除笔记。',
  'read-write': '允许完整读写与覆写已有非加锁笔记（仍禁止删除笔记，密码文档与加锁笔记始终硬隔离）。'
}

const QUICK_DIALOG_EXAMPLES: ReadonlyArray<{ id: string; label: string; prompt: string }> = [
  {
    id: 'ex-folder',
    label: '总结到指定目录',
    prompt:
      '把我们这次对话的核心结论与改动总结一下，写入 MarkVault 的「目标目录」目录（当天已有总结就直接追加）。'
  },
  {
    id: 'ex-search',
    label: '先查历史笔记',
    prompt: '先去 MarkVault 搜一下我之前记的相关规范和排查记录，参考里面的约定继续处理。'
  },
  {
    id: 'ex-daily',
    label: '写今日日记 + 待办',
    prompt: '把这次的收尾总结写入 MarkVault 今日日记，顺手把后续要跟进的事项记成待办提醒。'
  }
]

function formatIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}

function formatShortTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function shortenPath(rawPath: string): string {
  return rawPath
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~')
}

function buildSortedFolderPaths(folders: Folder[]): string[] {
  const byId = new Map<string, Folder>()
  for (const f of folders) byId.set(f.id, f)
  const paths: string[] = []
  for (const f of folders) {
    const segs: string[] = []
    const seen = new Set<string>()
    let cur: Folder | undefined = f
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      segs.unshift(cur.name)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    if (segs.length > 0) paths.push(segs.join('/'))
  }
  return paths.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export const McpBridgeSection: React.FC<McpBridgeSectionProps> = ({ onToast }) => {
  const [status, setStatus] = useState<McpBridgeStatus | null>(null)
  const [snippets, setSnippets] = useState<McpBridgeClientSnippets | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [installingId, setInstallingId] = useState<McpClientTargetId | null>(null)
  const [portDraft, setPortDraft] = useState(String(DEFAULT_MCP_BRIDGE_PORT))
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('json')
  const [selectedRuleFolder, setSelectedRuleFolder] = useState('')
  const [folderPaths, setFolderPaths] = useState<string[]>([])
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const loadAll = useCallback(async () => {
    try {
      const [nextStatus, nextSnippets, folders] = await Promise.all([
        window.api.getMcpBridgeStatus(),
        window.api.getMcpBridgeSnippets(),
        window.api.listFolders().catch(() => [] as Folder[])
      ])
      setStatus(nextStatus)
      setSnippets(nextSnippets)
      setFolderPaths(buildSortedFolderPaths(folders))
      setPortDraft(String(nextStatus.preferredPort || DEFAULT_MCP_BRIDGE_PORT))
    } catch (err) {
      onToast(`加载 MCP 通道状态失败：${formatIpcError(err)}`, 'error')
    } finally {
      setLoading(false)
    }
  }, [onToast])

  const folderDropdownOptions = useMemo(
    () => [
      { value: '', label: '自由沟通指定目录（通用对话指令）' },
      ...folderPaths.map((p) => ({ value: p, label: p }))
    ],
    [folderPaths]
  )

  useEffect(() => {
    let active = true
    void loadAll()
    const unsub = window.api.onMcpBridgeStatusChanged((next) => {
      if (!active) return
      setStatus(next)
      setPortDraft(String(next.preferredPort || DEFAULT_MCP_BRIDGE_PORT))
      void window.api
        .getMcpBridgeSnippets()
        .then((s) => {
          if (active) setSnippets(s)
        })
        .catch(() => undefined)
    })
    return () => {
      active = false
      unsub()
    }
  }, [loadAll])

  const handleUpdateConfig = useCallback(
    async (
      patch: Partial<{
        enabled: boolean
        permissionMode: McpBridgePermissionMode
        autoTagAiNotes: boolean
        preferredPort: number
      }>,
      successMsg?: string
    ) => {
      setBusy(true)
      try {
        const next = await window.api.updateMcpBridgeConfig(patch)
        setStatus(next)
        const nextSnippets = await window.api.getMcpBridgeSnippets()
        setSnippets(nextSnippets)
        if (next.lastError) {
          onToast(`MCP 通道启动异常：${next.lastError}`, 'error')
        } else if (successMsg) {
          onToast(successMsg, 'success')
        }
      } catch (err) {
        onToast(formatIpcError(err), 'error')
      } finally {
        setBusy(false)
      }
    },
    [onToast]
  )

  const handleRotateToken = useCallback(async () => {
    setBusy(true)
    try {
      const next = await window.api.rotateMcpBridgeToken()
      setStatus(next)
      const nextSnippets = await window.api.getMcpBridgeSnippets()
      setSnippets(nextSnippets)
      onToast('已刷新本机 MCP 访问密钥（stdio 客户端自动无感续期）', 'success')
    } catch (err) {
      onToast(formatIpcError(err), 'error')
    } finally {
      setBusy(false)
    }
  }, [onToast])

  const handleInstallClient = useCallback(
    async (targetId: McpClientTargetId, clientName: string) => {
      setInstallingId(targetId)
      try {
        const res = await window.api.installMcpBridgeClient(targetId)
        setStatus(res.status)
        if (!res.status.enabled) {
          const started = await window.api.updateMcpBridgeConfig({ enabled: true })
          setStatus(started)
          const nextSnippets = await window.api.getMcpBridgeSnippets()
          setSnippets(nextSnippets)
        }
        onToast(
          `已写入 ${clientName} 配置（${shortenPath(res.configPath)}），重启客户端即可直连`,
          'success'
        )
      } catch (err) {
        onToast(`写入 ${clientName} 失败：${formatIpcError(err)}`, 'error')
      } finally {
        setInstallingId(null)
      }
    },
    [onToast]
  )

  const handleApplyPort = useCallback(async () => {
    const parsed = Number(portDraft.trim())
    if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 65535) {
      onToast('端口范围需在 1024 到 65535 之间', 'error')
      return
    }
    await handleUpdateConfig({ preferredPort: Math.floor(parsed) }, `已更新首选端口为 ${Math.floor(parsed)}`)
  }, [handleUpdateConfig, onToast, portDraft])

  const handleCopy = useCallback(
    async (key: string, text: string, label: string) => {
      const ok = await copyTextToClipboard(text)
      if (ok) {
        setCopiedKey(key)
        onToast(`已复制${label}`, 'success')
        setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev))
        }, 1800)
      } else {
        onToast('复制失败，请手动选中复制', 'error')
      }
    },
    [onToast]
  )

  if (loading || !status) {
    return (
      <div className="mv-settings-group px-4 py-6 text-footnote text-tertiary">
        正在读取本地 MCP 通道状态…
      </div>
    )
  }

  const parsedDraftPort = Number(portDraft.trim())
  const portDirty =
    Number.isFinite(parsedDraftPort) && Math.floor(parsedDraftPort) !== status.preferredPort

  const activeSnippet = (() => {
    if (!snippets) return { text: '', label: '', hint: '' }
    switch (snippetTab) {
      case 'json':
        return {
          text: snippets.genericJson,
          label: '通用 MCP JSON 配置',
          hint: '适用于 Antigravity、Cursor、Claude Desktop、Windsurf 等标准 stdio MCP 客户端。'
        }
      case 'claude':
        return {
          text: snippets.claudeCodeCommand,
          label: 'Claude Code 注册命令',
          hint: '在终端粘贴执行一次即可全局注册，或直接点击上方「一键接入」。'
        }
      case 'codex':
        return {
          text: snippets.codexToml,
          label: 'Codex CLI TOML 配置',
          hint: '写入 ~/.codex/config.toml 后重启 Codex CLI 即可使用 MarkVault 工具。'
        }
      case 'http':
        return {
          text: `Endpoint: ${snippets.httpEndpointUrl}\n\nHeaders:\n${snippets.httpHeadersJson}`,
          label: 'HTTP 直连配置',
          hint: '仅限本机客户端使用，需携带 Authorization Bearer 密钥；刷新密钥后 HTTP 客户端需同步更新。'
        }
      case 'prompt':
        return selectedRuleFolder
          ? {
              text: buildProjectArchiveRule(selectedRuleFolder),
              label: `「${selectedRuleFolder}」项目归档规则`,
              hint: '粘贴到项目的 AGENTS.md / CLAUDE.md 后，对话说「总结今天」默认写入该目录；临时口头指定其他目录依然随时优先生效。'
            }
          : {
              text: snippets.organizerPrompt,
              label: 'AI 每日笔记整理指令',
              hint: '可直接发给外部 AI；如需为某个代码项目固定默认目录，在下方选一个目录即可生成项目归档规则。'
            }
    }
  })()

  const installedClientCount = status.clients.filter((c) => c.installed).length
  const onboardingSteps = [
    {
      num: '1',
      title: '开启通道',
      done: status.running,
      badge: status.running ? '已开启' : '待开启',
      desc: '打开下方总开关，仅监听本机回环，隐私与密码文档自动隔离。'
    },
    {
      num: '2',
      title: '一键接入 AI',
      done: installedClientCount > 0,
      badge: installedClientCount > 0 ? `已接入 ${installedClientCount} 个` : '待接入',
      desc: '点下方对应工具的「一键接入」，只追加 MarkVault，不覆盖原有配置。'
    },
    {
      num: '3',
      title: '重启客户端开用',
      done: false,
      badge: '随时对话',
      desc: '重启 AI 工具并保持 MarkVault 运行，对话直接指定目录读写笔记。'
    }
  ]

  return (
    <div className="space-y-6">
      {/* 0. Quick 3-Step Onboarding Guide */}
      <div className="space-y-2">
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-semibold text-secondary tracking-wide">
            3 步快速接入
          </span>
          <span className="text-micro text-tertiary">
            macOS / Windows 通用 · 无需安装 Node.js · 热更新与刷新密钥自动生效
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {onboardingSteps.map((step) => (
            <div
              key={step.num}
              className="p-3 rounded-xl border border-separator bg-chrome flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-micro font-semibold shrink-0 ${
                      step.done
                        ? 'bg-success/15 text-success'
                        : 'bg-accent-soft text-accent'
                    }`}
                  >
                    {step.done ? <Check className="w-3 h-3" strokeWidth={2} /> : step.num}
                  </span>
                  <span className="text-body font-medium text-primary truncate">{step.title}</span>
                </div>
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-medium shrink-0 ${
                    step.done
                      ? 'bg-success/10 text-success'
                      : 'bg-subtle text-tertiary'
                  }`}
                >
                  {step.badge}
                </span>
              </div>
              <p className="text-caption text-secondary leading-relaxed">{step.desc}</p>
            </div>
          ))}
        </div>
        <div className="mv-settings-group px-3.5 py-2.5 flex flex-wrap items-center gap-2">
          <span className="text-caption font-medium text-secondary shrink-0">
            常用对话示例（点击复制）：
          </span>
          {QUICK_DIALOG_EXAMPLES.map((ex) => (
            <Button
              key={ex.id}
              size="xs"
              variant="secondary"
              icon={
                copiedKey === ex.id ? (
                  <Check className="w-3 h-3 text-success" strokeWidth={1.75} />
                ) : (
                  <Copy className="w-3 h-3" strokeWidth={1.75} />
                )
              }
              onClick={() => void handleCopy(ex.id, ex.prompt, `示例「${ex.label}」`)}
            >
              {ex.label}
            </Button>
          ))}
        </div>
      </div>

      {/* 1. Bridge Status & Security Policy */}
      <div className="space-y-2">
        <div className="px-1 text-caption font-semibold text-secondary tracking-wide">
          本地 MCP 通道
        </div>
        <div className="mv-settings-group overflow-hidden divide-y divide-separator/70">
          <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    status.running ? 'bg-success' : status.lastError ? 'bg-danger' : 'bg-tertiary/60'
                  }`}
                />
                <span className="text-body font-medium text-primary">启用本地 AI MCP 通道</span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-micro font-medium ${
                    status.running
                      ? 'bg-success/10 text-success'
                      : 'bg-subtle text-tertiary'
                  }`}
                >
                  {status.running && status.port ? `运行中 · 127.0.0.1:${status.port}` : '未开启'}
                </span>
              </div>
              <div className="text-footnote text-tertiary mt-1">
                打通 Antigravity、Claude Code、Cursor、Codex 等外部 AI 工具，直接读写笔记、日记与待办；随热更新自动升级，无需安装系统 Node.js。
              </div>
            </div>
            <Switch
              ariaLabel="启用本地 AI MCP 通道"
              checked={status.enabled}
              disabled={busy}
              onChange={(enabled) =>
                void handleUpdateConfig(
                  { enabled },
                  enabled ? '已开启本地 MCP 通道' : '已关闭本地 MCP 通道'
                )
              }
            />
          </div>

          {status.lastError && (
            <div className="px-4 py-3 bg-danger/10 text-danger text-footnote flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 flex-1">{status.lastError}</span>
            </div>
          )}

          <div className="px-4 py-3 bg-accent-soft/40 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" strokeWidth={1.75} />
            <div className="text-caption text-secondary leading-relaxed">
              <span className="font-medium text-primary">隐私硬隔离保障：</span>
              仅监听本机回环地址并校验随机 256-bit 密钥与请求来源；所有「密码文档」和「已加锁笔记」在底层彻底排除，且不暴露任何删除接口。
            </div>
          </div>

          <div className="px-4 py-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
            <div className="min-w-0 flex-1 basis-[220px]">
              <div className="text-body font-medium text-primary">外部 AI 写入权限</div>
              <div className="text-footnote text-tertiary mt-0.5">
                {PERMISSION_DESCRIPTIONS[status.permissionMode]}
              </div>
            </div>
            <div className="shrink-0">
              <SegmentedControl<McpBridgePermissionMode>
                label="外部 AI 写入权限"
                size="sm"
                value={status.permissionMode}
                onChange={(permissionMode) =>
                  void handleUpdateConfig({ permissionMode }, '已更新 MCP 写入权限')
                }
                options={[
                  { value: 'read-only', label: '只读' },
                  { value: 'safe-write', label: '安全写入' },
                  { value: 'read-write', label: '完整读写' }
                ]}
              />
            </div>
          </div>

          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-primary">AI 新建笔记自动标记 #AI整理</div>
              <div className="text-footnote text-tertiary mt-0.5">
                方便在标签栏集中回顾外部 AI 沉淀的知识笔记，随时二次编辑或归档。
              </div>
            </div>
            <Switch
              ariaLabel="AI 新建笔记自动标记"
              checked={status.autoTagAiNotes}
              disabled={busy}
              onChange={(autoTagAiNotes) => void handleUpdateConfig({ autoTagAiNotes })}
            />
          </div>

          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-primary">本机端口与访问密钥</div>
              <div className="text-footnote text-tertiary mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1 font-mono text-caption text-secondary">
                  <KeyRound className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                  {status.tokenPreview || '开启通道后自动生成'}
                </span>
                <span>端口被占用时自动顺延分配</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-[96px]">
                <TextField
                  aria-label="MCP 首选端口"
                  type="number"
                  min={1024}
                  max={65535}
                  value={portDraft}
                  onChange={(e) => setPortDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && portDirty) void handleApplyPort()
                  }}
                />
              </div>
              {portDirty && (
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleApplyPort()}>
                  应用
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !status.running}
                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                onClick={() => void handleRotateToken()}
              >
                刷新密钥
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* 2. One-click Local Client Auto-Connect */}
      <div className="space-y-2">
        <div data-guide-section="一键接入本机 AI 工具" className="px-1 text-caption font-semibold text-secondary tracking-wide">
          一键接入本机 AI 工具
        </div>
        <div className="mv-settings-group overflow-hidden">
          <div className="px-4 py-3 border-b border-separator/70 text-footnote text-secondary">
            点击即可将 MarkVault 安全合并到对应 AI 工具的配置文件（不覆盖已有服务）；如果通道尚未开启，会自动为你启动。
          </div>
          <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5" data-guide-target="mcp-clients-grid">
            {status.clients.map((client) => {
              const isInstalling = installingId === client.id
              return (
                <div
                  key={client.id}
                  className="p-3 rounded-lg border border-separator/80 bg-chrome flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body font-medium text-primary truncate">{client.name}</span>
                      {client.installed ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-micro font-medium bg-success/10 text-success shrink-0">
                          <CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />
                          已接入
                        </span>
                      ) : client.detected ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-medium bg-accent-soft text-accent shrink-0">
                          已检测到
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-medium bg-subtle text-tertiary shrink-0">
                          未检测到
                        </span>
                      )}
                    </div>
                    <div className="text-micro font-mono text-tertiary truncate" title={client.configPath}>
                      {shortenPath(client.configPath)}
                    </div>
                  </div>
                  <div className="flex items-center justify-end">
                    <Button
                      size="xs"
                      variant={client.installed ? 'secondary' : 'primary'}
                      loading={isInstalling}
                      disabled={installingId !== null}
                      icon={<Plug className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handleInstallClient(client.id, client.name)}
                    >
                      {client.installed ? '更新配置' : '一键接入'}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* 3. Manual Config Snippets & Daily Organizer Prompt */}
      <div className="space-y-2" data-guide-target="mcp-snippets">
        <div className="px-1 text-caption font-semibold text-secondary tracking-wide">
          手动配置与整理提示词
        </div>
        <div className="mv-settings-group overflow-hidden">
          <div className="px-4 py-3 border-b border-separator/70 flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl<SnippetTab>
              label="配置片段类型"
              size="sm"
              value={snippetTab}
              onChange={setSnippetTab}
              options={[
                { value: 'json', label: '通用 JSON' },
                { value: 'claude', label: 'Claude Code' },
                { value: 'codex', label: 'Codex' },
                { value: 'http', label: 'HTTP 直连' },
                { value: 'prompt', label: '整理提示词' }
              ]}
            />
            <Button
              size="xs"
              variant="secondary"
              disabled={!activeSnippet.text}
              icon={
                copiedKey === snippetTab ? (
                  <Check className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />
                ) : (
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              onClick={() => void handleCopy(snippetTab, activeSnippet.text, activeSnippet.label)}
            >
              {copiedKey === snippetTab ? '已复制' : '复制'}
            </Button>
          </div>
          <div className="p-4 space-y-2.5">
            {snippetTab === 'prompt' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <span className="text-caption font-medium text-secondary">
                  按项目目录生成规则（仍可随时口头指定其他目录）
                </span>
                <div className="w-[260px] max-w-full">
                  <DropdownSelect
                    ariaLabel="选择目标归档目录"
                    size="sm"
                    searchable
                    searchPlaceholder="搜索笔记目录…"
                    leadingIcon={<FolderOpen className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />}
                    value={selectedRuleFolder}
                    options={folderDropdownOptions}
                    onChange={setSelectedRuleFolder}
                  />
                </div>
              </div>
            )}
            <div className="text-caption text-secondary flex items-center gap-1.5">
              {snippetTab === 'prompt' ? (
                <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
              ) : (
                <Terminal className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} />
              )}
              <span>{activeSnippet.hint}</span>
            </div>
            <pre className="p-3 rounded-lg bg-subtle/70 border border-separator/70 text-caption font-mono text-primary overflow-x-auto whitespace-pre-wrap break-all leading-relaxed select-text">
              {activeSnippet.text || '正在生成配置…'}
            </pre>
            <div className="text-micro text-tertiary">
              桥接脚本位置：<span className="font-mono">{shortenPath(status.scriptPath)}</span>（每次热更新或启动会自动同步最新协议版本）
            </div>
          </div>
        </div>
      </div>

      {/* 4. Recent External AI Activity */}
      <div className="space-y-2">
        <div data-guide-section="最近外部 AI 调用" className="px-1 text-caption font-semibold text-secondary tracking-wide">
          最近外部 AI 调用
        </div>
        <div className="mv-settings-group overflow-hidden">
          {status.recentActivity.length === 0 ? (
            <div className="px-4 py-4 text-footnote text-tertiary">
              本次运行尚无外部 AI 调用记录。接入后，你可以直接在对话中说：「帮我把今天的排查过程整理一篇笔记存进 MarkVault」。
            </div>
          ) : (
            <div className="divide-y divide-separator/70">
              {status.recentActivity.map((item) => (
                <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 flex items-center gap-2">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-mono font-medium shrink-0 ${
                        item.ok ? 'bg-accent-soft text-accent' : 'bg-danger/10 text-danger'
                      }`}
                    >
                      {item.tool}
                    </span>
                    <span className="text-footnote text-primary truncate">{item.summary}</span>
                  </div>
                  <span className="text-micro font-mono text-tertiary tabular-nums shrink-0">
                    {formatShortTime(item.at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
