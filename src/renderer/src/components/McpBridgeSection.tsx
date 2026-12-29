import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FolderOpen,
  KeyRound,
  Plug,
  RefreshCw,
  ShieldCheck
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

const PERMISSION_HINTS: Record<McpBridgePermissionMode, string> = {
  'read-only': '仅查看目录、搜索与读取非加锁笔记',
  'safe-write': '可读取、新建、追加、写每日总结与待办（不可覆盖旧文）',
  'read-write': '允许完整读写与覆写非加锁笔记（仍禁止删除）'
}

const QUICK_DIALOG_EXAMPLES: ReadonlyArray<{ id: string; label: string; prompt: string }> = [
  {
    id: 'ex-folder',
    label: '写到指定目录',
    prompt:
      '把本次对话的核心结论与改动总结一下，写入 MarkVault 的「目标目录」目录（当天已有总结就直接追加）。'
  },
  {
    id: 'ex-search',
    label: '查历史笔记',
    prompt: '先去 MarkVault 搜一下我之前记的相关规范和排查记录，参考后再继续处理。'
  },
  {
    id: 'ex-daily',
    label: '写日记 + 待办',
    prompt: '把这次的收尾总结写入 MarkVault 今日日记，并把后续跟进事项记成待办提醒。'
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
  const [showAllClients, setShowAllClients] = useState(false)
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
      onToast(`加载 MCP 通道失败：${formatIpcError(err)}`, 'error')
    } finally {
      setLoading(false)
    }
  }, [onToast])

  const folderDropdownOptions = useMemo(
    () => [
      { value: '', label: '不固定目录（对话里随时指定）' },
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
          onToast(`MCP 启动异常：${next.lastError}`, 'error')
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
      onToast('已刷新密钥（已接入的 stdio 客户端自动无感续期）', 'success')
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
        onToast(`已接入 ${clientName}，重启对应工具即可生效`, 'success')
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
      onToast('端口范围需在 1024 - 65535', 'error')
      return
    }
    await handleUpdateConfig({ preferredPort: Math.floor(parsed) }, `端口已更新为 ${Math.floor(parsed)}`)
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
        onToast('复制失败，请手动复制', 'error')
      }
    },
    [onToast]
  )

  if (loading || !status) {
    return (
      <div className="mv-settings-group px-4 py-5 text-footnote text-tertiary">
        正在加载 MCP 通道…
      </div>
    )
  }

  const parsedDraftPort = Number(portDraft.trim())
  const portDirty =
    Number.isFinite(parsedDraftPort) && Math.floor(parsedDraftPort) !== status.preferredPort

  const installedCount = status.clients.filter((c) => c.installed).length
  const sortedClients = [...status.clients].sort((a, b) => {
    const score = (c: typeof a) => (c.installed ? 2 : c.detected ? 1 : 0)
    return score(b) - score(a)
  })
  const detectedClients = sortedClients.filter((c) => c.installed || c.detected)
  const undetectedClients = sortedClients.filter((c) => !c.installed && !c.detected)
  const visibleClients =
    showAllClients || detectedClients.length === 0 ? sortedClients : detectedClients

  const activeSnippet = (() => {
    if (!snippets) return { text: '', label: '' }
    switch (snippetTab) {
      case 'json':
        return { text: snippets.genericJson, label: '通用 MCP JSON' }
      case 'claude':
        return { text: snippets.claudeCodeCommand, label: 'Claude Code 命令' }
      case 'codex':
        return { text: snippets.codexToml, label: 'Codex TOML' }
      case 'http':
        return {
          text: `Endpoint: ${snippets.httpEndpointUrl}\n\nHeaders:\n${snippets.httpHeadersJson}`,
          label: 'HTTP 直连配置'
        }
      case 'prompt':
        return selectedRuleFolder
          ? { text: buildProjectArchiveRule(selectedRuleFolder), label: `「${selectedRuleFolder}」归档规则` }
          : { text: snippets.organizerPrompt, label: '整理提示词' }
    }
  })()

  const steps = [
    {
      num: '1',
      title: '开启通道',
      done: status.running,
      sub: status.running ? `已运行 :${status.port}` : '打开下方总开关'
    },
    {
      num: '2',
      title: '一键接入',
      done: installedCount > 0,
      sub: installedCount > 0 ? `已接入 ${installedCount} 款工具` : '选下方 AI 工具'
    },
    {
      num: '3',
      title: '重启开用',
      done: false,
      sub: '对话直接指定目录'
    }
  ]

  return (
    <div className="space-y-5">
      {/* 1. Compact 3-Step Guide */}
      <div className="space-y-2">
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-semibold text-secondary tracking-wide">
            3 步接入
          </span>
          <span className="text-micro text-tertiary">
            无需安装 Node.js · 热更新与刷新密钥自动生效
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {steps.map((step) => (
            <div
              key={step.num}
              className="px-3 py-2.5 rounded-xl border border-separator bg-chrome flex items-center gap-2.5"
            >
              <span
                className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-micro font-semibold shrink-0 ${
                  step.done ? 'bg-success/15 text-success' : 'bg-accent-soft text-accent'
                }`}
              >
                {step.done ? <Check className="w-3 h-3" strokeWidth={2} /> : step.num}
              </span>
              <div className="min-w-0">
                <div className="text-footnote font-medium text-primary leading-tight">
                  {step.title}
                </div>
                <div className="text-micro text-tertiary truncate mt-0.5">{step.sub}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="px-1 flex flex-wrap items-center gap-1.5">
          <span className="text-micro text-tertiary mr-0.5">试试直接对 AI 说：</span>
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

      {/* 2. Bridge Status & Permissions */}
      <div className="space-y-2">
        <div className="px-1 text-caption font-semibold text-secondary tracking-wide">
          通道与权限
        </div>
        <div className="mv-settings-group overflow-hidden divide-y divide-separator/70">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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
                    status.running ? 'bg-success/10 text-success' : 'bg-subtle text-tertiary'
                  }`}
                >
                  {status.running && status.port ? `127.0.0.1:${status.port}` : '未开启'}
                </span>
              </div>
              <div className="text-caption text-tertiary mt-1 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                <span>仅本机回环访问 · 密码文档与加锁笔记硬隔离 · 禁止删除</span>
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
            <div className="px-4 py-2.5 bg-danger/10 text-danger text-caption flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 flex-1">{status.lastError}</span>
            </div>
          )}

          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-[200px]">
              <div className="text-body font-medium text-primary">写入权限</div>
              <div className="text-caption text-tertiary mt-0.5">
                {PERMISSION_HINTS[status.permissionMode]}
              </div>
            </div>
            <SegmentedControl<McpBridgePermissionMode>
              label="外部 AI 写入权限"
              size="sm"
              value={status.permissionMode}
              onChange={(permissionMode) =>
                void handleUpdateConfig({ permissionMode }, '已更新写入权限')
              }
              options={[
                { value: 'read-only', label: '只读' },
                { value: 'safe-write', label: '安全写入' },
                { value: 'read-write', label: '完整读写' }
              ]}
            />
          </div>

          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="text-body font-medium text-primary">AI 新建笔记自动加 #AI整理 标签</div>
            <Switch
              ariaLabel="AI 新建笔记自动标记"
              checked={status.autoTagAiNotes}
              disabled={busy}
              onChange={(autoTagAiNotes) => void handleUpdateConfig({ autoTagAiNotes })}
            />
          </div>

          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-body font-medium text-primary">端口与密钥</span>
              <span className="inline-flex items-center gap-1 font-mono text-caption text-tertiary">
                <KeyRound className="w-3.5 h-3.5" strokeWidth={1.75} />
                {status.tokenPreview || '开启后生成'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-[88px]">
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

      {/* 3. One-click Mainstream AI Clients */}
      <div className="space-y-2">
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-semibold text-secondary tracking-wide">
            一键接入主流 AI 工具
          </span>
          <span className="text-micro text-tertiary">
            安全合并配置，不覆盖原有 MCP 服务
          </span>
        </div>
        <div className="mv-settings-group overflow-hidden">
          <div
            className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2"
            data-guide-target="mcp-clients-grid"
          >
            {visibleClients.map((client) => {
              const isInstalling = installingId === client.id
              return (
                <div
                  key={client.id}
                  title={client.configPath}
                  className="px-3 py-2.5 rounded-lg border border-separator/80 bg-chrome flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-footnote font-medium text-primary truncate">
                        {client.name}
                      </span>
                      {client.installed ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-micro font-medium bg-success/10 text-success shrink-0">
                          <CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />
                          已接入
                        </span>
                      ) : client.detected ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-medium bg-accent-soft text-accent shrink-0">
                          已检测
                        </span>
                      ) : null}
                    </div>
                    <div className="text-micro font-mono text-tertiary truncate mt-0.5">
                      {shortenPath(client.configPath)}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant={client.installed ? 'secondary' : 'primary'}
                    loading={isInstalling}
                    disabled={installingId !== null}
                    icon={<Plug className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => void handleInstallClient(client.id, client.name)}
                  >
                    {client.installed ? '更新' : '接入'}
                  </Button>
                </div>
              )
            })}
          </div>
          {detectedClients.length > 0 && undetectedClients.length > 0 && (
            <div className="px-3 py-2 border-t border-separator/70 flex items-center justify-between gap-2">
              <span className="text-micro text-tertiary">
                其他未检测到：{undetectedClients.map((c) => c.name).join('、')}
              </span>
              <Button
                size="xs"
                variant="plain"
                icon={
                  showAllClients ? (
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )
                }
                onClick={() => setShowAllClients((v) => !v)}
              >
                {showAllClients ? '收起' : `展开全部 (${status.clients.length})`}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 4. Manual Config & Project Archive Rules */}
      <div className="space-y-2" data-guide-target="mcp-snippets">
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-semibold text-secondary tracking-wide">
            手动配置与项目规则
          </span>
          <span className="text-micro text-tertiary">
            其他 MCP 客户端可复制通用 JSON
          </span>
        </div>
        <div className="mv-settings-group overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-separator/70 flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl<SnippetTab>
              label="配置片段类型"
              size="sm"
              value={snippetTab}
              onChange={setSnippetTab}
              options={[
                { value: 'json', label: '通用 JSON' },
                { value: 'claude', label: 'Claude' },
                { value: 'codex', label: 'Codex' },
                { value: 'http', label: 'HTTP' },
                { value: 'prompt', label: '项目规则' }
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
          <div className="p-3.5 space-y-2.5">
            {snippetTab === 'prompt' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-caption text-secondary">
                  选择默认目录（对话中随时可口头覆盖）：
                </span>
                <div className="w-[240px] max-w-full">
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
            <pre className="p-3 rounded-lg bg-subtle/70 border border-separator/70 text-caption font-mono text-primary overflow-x-auto whitespace-pre-wrap break-all leading-relaxed select-text">
              {activeSnippet.text || '正在生成配置…'}
            </pre>
          </div>
        </div>
      </div>

      {/* 5. Recent External AI Activity */}
      <div className="space-y-2">
        <div className="px-1 text-caption font-semibold text-secondary tracking-wide">
          最近调用
        </div>
        <div className="mv-settings-group overflow-hidden">
          {status.recentActivity.length === 0 ? (
            <div className="px-4 py-3 text-caption text-tertiary">
              本次运行暂无外部 AI 调用记录。
            </div>
          ) : (
            <div className="divide-y divide-separator/70">
              {status.recentActivity.map((item) => (
                <div key={item.id} className="px-4 py-2 flex items-center justify-between gap-3">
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
