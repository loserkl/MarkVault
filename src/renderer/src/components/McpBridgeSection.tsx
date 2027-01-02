import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FolderOpen,
  KeyRound,
  Lock,
  Plug,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import {
  buildProjectArchiveRule,
  DEFAULT_MCP_BRIDGE_PORT,
  type McpBridgeActivityItem,
  type McpBridgeClientSnippets,
  type McpBridgePermissionMode,
  type McpBridgeStatus,
  type McpClientTargetId
} from '@shared/mcpBridge'
import type { Folder } from '@shared/types'
import { Button, DropdownSelect, SegmentedControl, Switch, TextField, useDelayedLoading } from '../ui'
import { copyTextToClipboard } from '../utils/clipboardWrite'

interface McpBridgeSectionProps {
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

type SnippetTab = 'json' | 'claude' | 'codex' | 'http' | 'prompt'
type ActivityFilter = 'all' | 'write' | 'read' | 'error'
type ActivityCategory = 'read' | 'write' | 'delete'

interface ActivityToolMeta {
  label: string
  category: ActivityCategory
  badgeClass: string
}

const ACTIVITY_TOOL_META: Record<string, ActivityToolMeta> = {
  list_folders: { label: '查目录', category: 'read', badgeClass: 'bg-subtle text-secondary' },
  list_notes: { label: '查笔记', category: 'read', badgeClass: 'bg-subtle text-secondary' },
  search_notes: { label: '搜索', category: 'read', badgeClass: 'bg-subtle text-secondary' },
  read_note: { label: '读取', category: 'read', badgeClass: 'bg-subtle text-secondary' },
  create_folder: { label: '建目录', category: 'write', badgeClass: 'bg-success/10 text-success' },
  create_note: { label: '新建', category: 'write', badgeClass: 'bg-success/10 text-success' },
  create_reminder: { label: '待办', category: 'write', badgeClass: 'bg-success/10 text-success' },
  append_note: { label: '追加', category: 'write', badgeClass: 'bg-accent-soft text-accent' },
  append_daily_note: { label: '日记', category: 'write', badgeClass: 'bg-accent-soft text-accent' },
  update_note: { label: '改写', category: 'write', badgeClass: 'bg-accent-soft text-accent' },
  delete_note: { label: '删笔记', category: 'delete', badgeClass: 'bg-danger/10 text-danger' },
  delete_folder: { label: '删目录', category: 'delete', badgeClass: 'bg-danger/10 text-danger' }
}

function getActivityToolMeta(tool: string): ActivityToolMeta {
  return (
    ACTIVITY_TOOL_META[tool] ?? {
      label: tool.slice(0, 6) || '调用',
      category: 'read',
      badgeClass: 'bg-subtle text-secondary'
    }
  )
}

function isActivityMutation(item: McpBridgeActivityItem): boolean {
  const cat = getActivityToolMeta(item.tool).category
  return cat === 'write' || cat === 'delete'
}

const PERMISSION_HINTS: Record<McpBridgePermissionMode, string> = {
  'read-only': '仅允许查看目录、搜索与读取普通笔记',
  'safe-write': '允许读取、新建与追加笔记，不可覆盖已有内容',
  'read-write': '允许完整读写普通笔记'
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

let cachedMcpState: {
  status: McpBridgeStatus
  snippets: McpBridgeClientSnippets | null
  folderPaths: string[]
} | null = null

function updateMcpCache(nextStatus: McpBridgeStatus, nextSnippets?: McpBridgeClientSnippets | null): void {
  cachedMcpState = {
    status: nextStatus,
    snippets: nextSnippets !== undefined ? nextSnippets : cachedMcpState?.snippets ?? null,
    folderPaths: cachedMcpState?.folderPaths ?? []
  }
}

export const McpBridgeSection: React.FC<McpBridgeSectionProps> = ({ onToast }) => {
  const [status, setStatus] = useState<McpBridgeStatus | null>(() => cachedMcpState?.status ?? null)
  const [snippets, setSnippets] = useState<McpBridgeClientSnippets | null>(() => cachedMcpState?.snippets ?? null)
  const [loading, setLoading] = useState(() => !cachedMcpState)
  const showLoading = useDelayedLoading(loading && !status)
  const [busy, setBusy] = useState(false)
  const [installingId, setInstallingId] = useState<McpClientTargetId | null>(null)
  const [portDraft, setPortDraft] = useState(() =>
    String(cachedMcpState?.status.preferredPort || DEFAULT_MCP_BRIDGE_PORT)
  )
  const lastPreferredPortRef = useRef<number | null>(
    cachedMcpState?.status.preferredPort ?? null
  )
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('json')
  const [selectedRuleFolder, setSelectedRuleFolder] = useState('')
  const [folderPaths, setFolderPaths] = useState<string[]>(() => cachedMcpState?.folderPaths ?? [])
  const [showAllClients, setShowAllClients] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all')

  const loadAll = useCallback(async () => {
    try {
      const [nextStatus, nextSnippets, folders] = await Promise.all([
        window.api.getMcpBridgeStatus(),
        window.api.getMcpBridgeSnippets(),
        window.api.listFolders().catch(() => [] as Folder[])
      ])
      const sortedPaths = buildSortedFolderPaths(folders)
      cachedMcpState = { status: nextStatus, snippets: nextSnippets, folderPaths: sortedPaths }
      setStatus(nextStatus)
      setSnippets(nextSnippets)
      setFolderPaths(sortedPaths)
      const nextPort = nextStatus.preferredPort || DEFAULT_MCP_BRIDGE_PORT
      lastPreferredPortRef.current = nextPort
      setPortDraft(String(nextPort))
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

  const recentActivity = status?.recentActivity ?? []

  const activityStats = useMemo(() => {
    let writeCount = 0
    let readCount = 0
    let errorCount = 0
    for (const item of recentActivity) {
      if (!item.ok) errorCount += 1
      if (isActivityMutation(item)) writeCount += 1
      else readCount += 1
    }
    return {
      total: recentActivity.length,
      writeCount,
      readCount,
      errorCount
    }
  }, [recentActivity])

  const filteredActivity = useMemo(() => {
    if (activityFilter === 'all') return recentActivity
    if (activityFilter === 'error') return recentActivity.filter((item) => !item.ok)
    if (activityFilter === 'write') return recentActivity.filter((item) => isActivityMutation(item))
    return recentActivity.filter((item) => !isActivityMutation(item))
  }, [activityFilter, recentActivity])

  useEffect(() => {
    let active = true
    void loadAll()
    const unsub = window.api.onMcpBridgeStatusChanged((next) => {
      updateMcpCache(next)
      if (!active) return
      setStatus(next)
      const nextPreferredPort = next.preferredPort || DEFAULT_MCP_BRIDGE_PORT
      if (lastPreferredPortRef.current !== nextPreferredPort) {
        lastPreferredPortRef.current = nextPreferredPort
        setPortDraft(String(nextPreferredPort))
      }
      void window.api
        .getMcpBridgeSnippets()
        .then((s) => {
          updateMcpCache(next, s)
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
        allowDelete: boolean
        autoTagAiNotes: boolean
        preferredPort: number
      }>,
      successMsg?: string
    ) => {
      setBusy(true)
      try {
        const next = await window.api.updateMcpBridgeConfig(patch)
        setStatus(next)
        const nextPreferredPort = next.preferredPort || DEFAULT_MCP_BRIDGE_PORT
        if (lastPreferredPortRef.current !== nextPreferredPort) {
          lastPreferredPortRef.current = nextPreferredPort
          setPortDraft(String(nextPreferredPort))
        }
        const nextSnippets = await window.api.getMcpBridgeSnippets()
        updateMcpCache(next, nextSnippets)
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
      updateMcpCache(next, nextSnippets)
      setSnippets(nextSnippets)
      onToast('已刷新密钥', 'success')
    } catch (err) {
      onToast(formatIpcError(err), 'error')
    } finally {
      setBusy(false)
    }
  }, [onToast])

  const handleClearActivity = useCallback(async () => {
    setBusy(true)
    try {
      const next = await window.api.clearMcpBridgeActivity()
      updateMcpCache(next)
      setStatus(next)
      setActivityFilter('all')
      onToast('已清空调用日志', 'success')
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
        updateMcpCache(res.status)
        setStatus(res.status)
        if (!res.status.enabled) {
          const started = await window.api.updateMcpBridgeConfig({ enabled: true })
          setStatus(started)
          const nextSnippets = await window.api.getMcpBridgeSnippets()
          updateMcpCache(started, nextSnippets)
          setSnippets(nextSnippets)
          if (started.lastError) {
            onToast(`已写入 ${clientName}，但 MCP 启动异常：${started.lastError}`, 'error')
            return
          }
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
    return showLoading ? (
      <div className="mv-settings-group px-4 py-5 text-footnote text-tertiary">
        正在加载 MCP 服务…
      </div>
    ) : (
      <div className="mv-settings-group px-4 py-5 min-h-[60px]" aria-busy="true" />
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
      title: '开启服务',
      done: status.running
    },
    {
      num: '2',
      title: '接入客户端',
      done: installedCount > 0
    },
    {
      num: '3',
      title: '重启生效',
      done: false
    }
  ]

  return (
    <div className="space-y-5">
      {/* 1. Hero Status & Intro Card */}
      <div className="mv-settings-group overflow-hidden">
        <div
          className="px-4 py-4 mv-mcp-hero-banner"
          data-running={status.running ? 'true' : undefined}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <span
                aria-hidden="true"
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                  status.running
                    ? 'bg-accent-soft text-accent border-accent/15'
                    : 'bg-subtle text-tertiary border-separator'
                }`}
              >
                <PlugZap className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-callout font-semibold text-primary">本地 MCP 服务</span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-micro font-medium tabular-nums ${
                      status.running
                        ? 'bg-success/10 text-success'
                        : status.lastError
                          ? 'bg-danger/10 text-danger'
                          : 'bg-subtle text-tertiary'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        status.running
                          ? 'bg-success'
                          : status.lastError
                            ? 'bg-danger'
                            : 'bg-tertiary/60'
                      }`}
                    />
                    {status.running && status.port
                      ? `运行中 · :${status.port}`
                      : status.lastError
                        ? '异常'
                        : '未开启'}
                  </span>
                </div>
                <p className="text-footnote text-secondary mt-1 leading-relaxed">
                  通过标准 Model Context Protocol，让 Cursor、Claude Code、Codex、Antigravity 等外部 AI 工具直接检索、阅读与整理当前笔记库。
                </p>
              </div>
            </div>
            <div className="shrink-0 pt-1">
              <Switch
                ariaLabel="启用本地 MCP 服务"
                checked={status.enabled}
                disabled={busy}
                onChange={(enabled) =>
                  void handleUpdateConfig(
                    { enabled },
                    enabled ? '已开启本地 MCP 服务' : '已关闭本地 MCP 服务'
                  )
                }
              />
            </div>
          </div>
        </div>

        {status.lastError && (
          <div className="px-4 py-2.5 bg-danger/10 text-danger text-caption flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 flex-1">{status.lastError}</span>
          </div>
        )}

        <div className="px-4 py-2.5 bg-chrome/60 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-caption text-tertiary">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
              仅本机回环
            </span>
            <span aria-hidden="true" className="text-separator">·</span>
            <span className="inline-flex items-center gap-1">
              <Lock className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
              隐私笔记隔离
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-micro">
            {steps.map((step, idx) => (
              <React.Fragment key={step.num}>
                {idx > 0 && (
                  <span aria-hidden="true" className="text-separator">→</span>
                )}
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-micro font-semibold shrink-0 ${
                      step.done
                        ? 'bg-success/15 text-success'
                        : 'bg-subtle text-secondary'
                    }`}
                  >
                    {step.done ? <Check className="w-2.5 h-2.5" strokeWidth={2} /> : step.num}
                  </span>
                  <span className={step.done ? 'text-primary font-medium' : 'text-tertiary'}>
                    {step.title}
                  </span>
                </span>
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* 2. One-click Client Setup */}
      <div className="space-y-2">
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-caption font-semibold text-secondary tracking-wide">
              客户端接入
            </span>
            {installedCount > 0 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-micro font-medium bg-success/10 text-success tabular-nums">
                已接入 {installedCount}
              </span>
            )}
          </div>
          <span className="text-micro text-tertiary">
            自动合并配置，不影响原有服务
          </span>
        </div>
        <div className="mv-settings-group overflow-hidden">
          <div
            className="p-3.5 grid mv-settings-cards-3 gap-2.5"
            data-guide-target="mcp-clients-grid"
          >
            {visibleClients.map((client) => {
              const isInstalling = installingId === client.id
              return (
                <div
                  key={client.id}
                  title={client.configPath}
                  className="px-3.5 py-2.5 rounded-xl border border-separator/80 bg-chrome/60 hover:border-separator-strong transition-colors flex items-center justify-between gap-2.5"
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
            <div className="px-3.5 py-2 border-t border-separator/70 flex items-center justify-between gap-2">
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
          <div className="px-3.5 py-2.5 bg-chrome/40 border-t border-separator/70 flex flex-wrap items-center gap-1.5">
            <span className="text-micro text-tertiary mr-0.5">试试对 AI 说：</span>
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
      </div>

      {/* 3. Permissions & Connection */}
      <div className="space-y-2">
        <div className="px-1 text-caption font-semibold text-secondary tracking-wide">
          权限与连接
        </div>
        <div className="mv-settings-group overflow-hidden">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-[200px]">
              <div className="text-body font-medium text-primary">写入权限</div>
              <div className="text-caption text-tertiary mt-0.5">
                {status.permissionMode === 'read-write' && status.allowDelete
                  ? '允许完整读写及移入废纸篓，密码文档与加锁笔记不可删除'
                  : PERMISSION_HINTS[status.permissionMode]}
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
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium text-primary">允许外部 AI 删除笔记与目录</span>
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-micro font-medium ${
                    status.allowDelete ? 'bg-danger/10 text-danger' : 'bg-subtle text-tertiary'
                  }`}
                >
                  移入废纸篓
                </span>
              </div>
              <div className="text-caption text-tertiary mt-0.5">
                {status.permissionMode !== 'read-write'
                  ? '需先将写入权限切换为「完整读写」'
                  : status.allowDelete
                    ? '允许将普通笔记或目录移入废纸篓，密码文档与加锁笔记不可删除'
                    : '开启后允许将普通笔记或目录移入废纸篓'}
              </div>
            </div>
            <Switch
              ariaLabel="允许外部 AI 删除笔记与目录"
              checked={status.allowDelete}
              disabled={busy || status.permissionMode !== 'read-write'}
              onChange={(allowDelete) =>
                void handleUpdateConfig(
                  { allowDelete },
                  allowDelete
                    ? '已允许外部 AI 移入废纸篓'
                    : '已关闭外部 AI 删除权限'
                )
              }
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
              <span className="text-body font-medium text-primary">端口与访问密钥</span>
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
                    if (e.nativeEvent.isComposing || e.keyCode === 229 || busy) return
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

      {/* 4. Manual Config & Archive Rules */}
      <div className="space-y-2" data-guide-target="mcp-snippets">
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-semibold text-secondary tracking-wide">
            手动配置与归档规则
          </span>
          <span className="text-micro text-tertiary">
            其他客户端可复制配置片段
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
                { value: 'prompt', label: '归档规则' }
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
                  选择默认归档目录：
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
        <div className="px-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption font-semibold text-secondary tracking-wide">
            最近调用
          </span>
          {activityStats.total > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-micro text-tertiary tabular-nums">
              <span>共 {activityStats.total} 条</span>
              <span aria-hidden="true" className="text-separator">·</span>
              <span>变更 {activityStats.writeCount}</span>
              <span aria-hidden="true" className="text-separator">·</span>
              <span>读取 {activityStats.readCount}</span>
              {activityStats.errorCount > 0 && (
                <>
                  <span aria-hidden="true" className="text-separator">·</span>
                  <span className="text-danger font-medium">异常 {activityStats.errorCount}</span>
                </>
              )}
            </div>
          )}
        </div>
        <div className="mv-settings-group overflow-hidden">
          {activityStats.total === 0 ? (
            <div className="px-4 py-3 text-caption text-tertiary">
              本次运行暂无外部 AI 调用记录。
            </div>
          ) : (
            <>
              <div className="px-3.5 py-2 border-b border-separator/70 flex flex-wrap items-center justify-between gap-2">
                <SegmentedControl<ActivityFilter>
                  label="筛选调用日志"
                  size="sm"
                  value={activityFilter}
                  onChange={setActivityFilter}
                  options={[
                    { value: 'all', label: '全部' },
                    { value: 'write', label: '变更' },
                    { value: 'read', label: '读取' },
                    { value: 'error', label: '异常' }
                  ]}
                />
                <Button
                  size="xs"
                  variant="plain"
                  disabled={busy}
                  icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                  onClick={() => void handleClearActivity()}
                >
                  清空
                </Button>
              </div>
              {filteredActivity.length === 0 ? (
                <div className="px-4 py-4 text-center text-caption text-tertiary">
                  当前筛选下暂无调用记录
                </div>
              ) : (
                <div className="max-h-[260px] overflow-y-auto mv-thin-scroll divide-y divide-separator/70">
                  {filteredActivity.map((item) => {
                    const meta = getActivityToolMeta(item.tool)
                    const badgeClass = item.ok ? meta.badgeClass : 'bg-danger/10 text-danger'
                    const badgeLabel = item.ok ? meta.label : '失败'
                    const showErrorDetail = Boolean(!item.ok && item.error && item.error !== item.summary)
                    return (
                      <div
                        key={item.id}
                        className="px-3.5 py-2 flex items-start justify-between gap-3 hover:bg-subtle/40 transition-colors"
                      >
                        <div className="min-w-0 flex-1 flex items-start gap-2.5">
                          <span
                            title={item.tool}
                            className={`w-[52px] inline-flex items-center justify-center py-0.5 rounded-md text-micro font-medium shrink-0 mt-0.5 ${badgeClass}`}
                          >
                            {badgeLabel}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              title={item.summary}
                              className="text-footnote text-primary truncate leading-snug"
                            >
                              {item.summary}
                            </div>
                            {showErrorDetail && (
                              <div className="text-micro text-danger mt-0.5 break-words leading-snug">
                                {item.error}
                              </div>
                            )}
                          </div>
                        </div>
                        <span className="text-micro font-mono text-tertiary tabular-nums shrink-0 mt-0.5">
                          {formatShortTime(item.at)}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
