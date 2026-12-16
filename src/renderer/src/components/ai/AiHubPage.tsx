import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2
} from 'lucide-react'
import type {
  AiConfig,
  AiConversationSummary,
  AiIndexStatus,
  AiModelTier,
  AiUsageSummary,
  InstalledPluginRecord
} from '@shared/types'
import { formatTokenCount, USD_TO_CNY_DEFAULT } from '@shared/ai/tokens'
import { aiClient, isAiConfigured } from '../../services/ai/aiClient'
import {
  deleteAiPluginThread,
  formatPluginConversationMarkdown,
  loadAiPluginThreads,
  saveAiPluginThreads,
  togglePinAiPluginThread,
  type AiPluginTurn
} from '../../services/ai/aiPluginThreads'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { formatCompactRelativeTime, formatRelativeTime } from '../../utils/format'
import {
  Button,
  EmptyState,
  IconButton,
  MenuItem,
  MenuSeparator,
  PortalMenu,
  SearchField,
  SegmentedControl,
  Switch,
  useConfirm
} from '../../ui'
import { PluginIcon } from '../PluginIcon'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { AiTokenCalculatorTab } from './AiTokenCalculatorTab'

export type AiHubTab = 'overview' | 'tokens' | 'conversations' | 'extensions'
type ConvSourceFilter = 'all' | 'note' | 'plugin' | 'builder'

export interface AiHubPageProps {
  active: boolean
  initialTab?: AiHubTab
  tabSeq?: number
  isMac: boolean
  plugins: InstalledPluginRecord[]
  onOpenNoteWithAi: (noteId: string) => void
  onOpenAiSidebar: () => void
  onAskMyNotes: (question: string) => void
  onAiDailyReview: () => void
  onAiWeeklyReport: () => void
  onOpenPlugin: (pluginId: string) => void
  onOpenAiBuilder: () => void
  onOpenAiSettings: () => void
  onExportPlugin?: (pluginId: string) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

interface StoredBuilderThreadLite {
  id: string
  title: string
  mode?: 'offline' | 'ai'
  pinned?: boolean
  updatedAt: number
  turns: Array<{
    id: string
    role: 'user' | 'assistant'
    text: string
    reasoning?: string
    thinkingMs?: number
    imageCount?: number
  }>
}

interface UnifiedConversationItem {
  key: string
  source: 'note' | 'plugin' | 'builder'
  sourceId: string
  title: string
  preview: string
  badge: string
  noteId?: string | null
  pluginId?: string
  model?: string
  pinned?: boolean
  turnCount: number
  updatedAt: number
  pluginTurns?: AiPluginTurn[]
}

const BUILDER_THREADS_KEY = 'mv:ai-builder-threads:v1'
const PLUGIN_THREAD_PREFIX = 'mv:aiPluginThreads:v1:'

const TIER_META: Array<{ tier: AiModelTier; label: string }> = [
  { tier: 'main', label: '主力对话' },
  { tier: 'fast', label: '快速模型' },
  { tier: 'reasoning', label: '深度推理' },
  { tier: 'vision', label: '多模态识图' },
  { tier: 'embedding', label: '向量模型' }
]

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function readBuilderThreadsFromStorage(): StoredBuilderThreadLite[] {
  try {
    const raw = localStorage.getItem(BUILDER_THREADS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (t): t is StoredBuilderThreadLite =>
        Boolean(t && typeof t.id === 'string' && Array.isArray(t.turns))
    )
  } catch {
    return []
  }
}

export const AiHubPage: React.FC<AiHubPageProps> = ({
  active,
  initialTab = 'overview',
  tabSeq = 0,
  isMac,
  plugins,
  onOpenNoteWithAi,
  onOpenAiSidebar,
  onAskMyNotes,
  onAiDailyReview,
  onAiWeeklyReport,
  onOpenPlugin,
  onOpenAiBuilder,
  onOpenAiSettings,
  onExportPlugin,
  onToast
}) => {
  const confirm = useConfirm()
  const [tab, setTab] = useState<AiHubTab>(initialTab)
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [usage, setUsage] = useState<AiUsageSummary | null>(null)
  const [usageDays, setUsageDays] = useState(30)
  const [loadingUsage, setLoadingUsage] = useState(false)
  const [indexStatus, setIndexStatus] = useState<AiIndexStatus | null>(null)
  const [indexBusy, setIndexBusy] = useState(false)
  const [quickPrompt, setQuickPrompt] = useState('')

  // Cross-surface conversations state
  const [noteConversations, setNoteConversations] = useState<AiConversationSummary[]>([])
  const [convFilter, setConvFilter] = useState<ConvSourceFilter>('all')
  const [convSearch, setConvSearch] = useState('')
  const [selectedConvKey, setSelectedConvKey] = useState<string | null>(null)
  const [selectedTurns, setSelectedTurns] = useState<AiPluginTurn[]>([])
  const [loadingConvDetail, setLoadingConvDetail] = useState(false)
  const [localStorageVersion, setLocalStorageVersion] = useState(0)
  const [copiedConv, setCopiedConv] = useState(false)
  const [headerScrolled, setHeaderScrolled] = useState(false)
  const [hoveredMiniDay, setHoveredMiniDay] = useState<{
    date: string
    requests: number
    totalTokens: number
    estimatedCostUsd: number
  } | null>(null)
  const [convCtxMenu, setConvCtxMenu] = useState<{
    item: UnifiedConversationItem
    point: { x: number; y: number }
  } | null>(null)
  const [extCtxMenu, setExtCtxMenu] = useState<{
    rec: InstalledPluginRecord
    point: { x: number; y: number }
  } | null>(null)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab, tabSeq])

  const loadUsage = useCallback(async (days = usageDays) => {
    setLoadingUsage(true)
    try {
      const sum = await aiClient.getUsageSummary(days)
      setUsage(sum)
    } finally {
      setLoadingUsage(false)
    }
  }, [usageDays])

  const loadConversations = useCallback(async () => {
    try {
      const list = await window.api?.listAiConversations?.({})
      setNoteConversations(Array.isArray(list) ? list : [])
    } catch {
      setNoteConversations([])
    }
    setLocalStorageVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    setHeaderScrolled(false)
  }, [tab])

  useEffect(() => {
    if (!active) return
    let alive = true
    void window.api?.getAiConfig?.().then((cfg) => {
      if (alive) setAiConfig(cfg)
    })
    void aiClient.getIndexStatus().then((st) => {
      if (alive) setIndexStatus(st)
    })
    void loadConversations()

    const unsubCfg = window.api?.onAiConfigChanged?.((cfg) => {
      if (alive) setAiConfig(cfg)
    })
    const unsubIdx = window.api?.onAiIndexStatusChanged?.((st) => {
      if (alive) setIndexStatus(st)
    })
    return () => {
      alive = false
      unsubCfg?.()
      unsubIdx?.()
    }
  }, [active, loadConversations])

  useEffect(() => {
    if (!active) return
    void loadUsage(usageDays)
  }, [active, loadUsage, usageDays])

  const handleTabScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const next = e.currentTarget.scrollTop > 4
    setHeaderScrolled((prev) => (prev === next ? prev : next))
  }, [])

  const configured = isAiConfigured(aiConfig)
  const aiExtensions = useMemo(
    () =>
      plugins.filter(
        (p) => !p.builtin && (p.manifest.kind === 'ai-tool' || p.manifest.aiAppGenerated)
      ),
    [plugins]
  )

  const pluginNameMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of plugins) {
      map.set(p.manifest.id, p.manifest.name)
    }
    return map
  }, [plugins])

  const unifiedConversations: UnifiedConversationItem[] = useMemo(() => {
    void localStorageVersion
    const list: UnifiedConversationItem[] = []

    for (const nc of noteConversations) {
      list.push({
        key: `note:${nc.id}`,
        source: 'note',
        sourceId: nc.id,
        title: nc.title,
        preview: nc.preview,
        badge: nc.noteTitle ? `笔记 · ${nc.noteTitle}` : '自由对话',
        noteId: nc.noteId,
        model: nc.model,
        pinned: nc.pinned,
        turnCount: nc.messageCount,
        updatedAt: nc.updatedAt
      })
    }

    // Scan standalone AI plugin threads
    try {
      const seenPluginIds = new Set<string>()
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (!k || !k.startsWith(PLUGIN_THREAD_PREFIX)) continue
        const pid = k.slice(PLUGIN_THREAD_PREFIX.length)
        if (!pid || seenPluginIds.has(pid)) continue
        seenPluginIds.add(pid)
        const threads = loadAiPluginThreads(pid)
        for (const th of threads) {
          const lastAssistant = [...th.turns].reverse().find((t) => t.role === 'assistant')?.content
          list.push({
            key: `plugin:${pid}:${th.id}`,
            source: 'plugin',
            sourceId: th.id,
            pluginId: pid,
            title: th.title,
            preview: (lastAssistant || th.input || '').replace(/\s+/g, ' ').slice(0, 64),
            badge: pluginNameMap.get(pid) || 'AI 扩展',
            model: th.model,
            pinned: th.pinned,
            turnCount: th.turns.length,
            updatedAt: th.updatedAt,
            pluginTurns: th.turns
          })
        }
      }
    } catch {
      // Ignore storage read errors
    }

    // Scan AI Studio Builder threads
    for (const bt of readBuilderThreadsFromStorage()) {
      const firstUser = bt.turns.find((t) => t.role === 'user')?.text ?? ''
      list.push({
        key: `builder:${bt.id}`,
        source: 'builder',
        sourceId: bt.id,
        title: bt.title,
        preview: firstUser.replace(/\s+/g, ' ').slice(0, 64),
        badge: bt.mode === 'ai' ? 'AI 造插件 · 助手' : 'AI 造插件 · 本地工具',
        pinned: bt.pinned,
        turnCount: bt.turns.length,
        updatedAt: bt.updatedAt,
        pluginTurns: bt.turns.map((t, idx) => ({
          id: t.id || `bt_${idx}`,
          role: t.role,
          content: t.text,
          reasoning: t.reasoning,
          thinkingMs: t.thinkingMs,
          imageCount: t.imageCount,
          createdAt: bt.updatedAt
        }))
      })
    }

    return list.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
  }, [localStorageVersion, noteConversations, pluginNameMap])

  const filteredConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase()
    return unifiedConversations.filter((c) => {
      if (convFilter !== 'all' && c.source !== convFilter) return false
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q) ||
        c.badge.toLowerCase().includes(q)
      )
    })
  }, [convFilter, convSearch, unifiedConversations])

  const selectedConv = useMemo(
    () => unifiedConversations.find((c) => c.key === selectedConvKey) ?? null,
    [selectedConvKey, unifiedConversations]
  )

  // Hydrate detail transcript when conversation selection changes
  useEffect(() => {
    if (!selectedConv) {
      setSelectedTurns([])
      return
    }
    if (selectedConv.source !== 'note') {
      setSelectedTurns(selectedConv.pluginTurns ?? [])
      return
    }
    let alive = true
    setLoadingConvDetail(true)
    void window.api
      ?.getAiConversation?.(selectedConv.sourceId)
      .then((rec) => {
        if (!alive) return
        if (!rec) {
          setSelectedTurns([])
          return
        }
        setSelectedTurns(
          rec.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            reasoning: m.reasoning,
            model: m.model,
            createdAt: rec.updatedAt
          }))
        )
      })
      .finally(() => {
        if (alive) setLoadingConvDetail(false)
      })
    return () => {
      alive = false
    }
  }, [selectedConv])

  // Auto-select first conversation when entering Conversations tab
  useEffect(() => {
    if (tab === 'conversations' && !selectedConv && filteredConversations.length > 0) {
      setSelectedConvKey(filteredConversations[0].key)
    }
  }, [filteredConversations, selectedConv, tab])

  const handleTogglePinConv = async (item: UnifiedConversationItem) => {
    if (item.source === 'note') {
      await window.api?.updateAiConversationMeta?.({
        id: item.sourceId,
        pinned: !item.pinned
      })
      await loadConversations()
      return
    }
    if (item.source === 'plugin' && item.pluginId) {
      const next = togglePinAiPluginThread(loadAiPluginThreads(item.pluginId), item.sourceId)
      saveAiPluginThreads(item.pluginId, next)
      setLocalStorageVersion((v) => v + 1)
      return
    }
    if (item.source === 'builder') {
      try {
        const list = readBuilderThreadsFromStorage().map((t) =>
          t.id === item.sourceId ? { ...t, pinned: !t.pinned } : t
        )
        localStorage.setItem(BUILDER_THREADS_KEY, JSON.stringify(list))
        setLocalStorageVersion((v) => v + 1)
      } catch {
        // ignore storage error
      }
    }
  }

  const handleDeleteConv = async (item: UnifiedConversationItem) => {
    const ok = await confirm({
      title: `删除对话「${item.title}」？`,
      message: '删除后本地记录不可恢复，但不会影响原笔记或插件本身。',
      confirmText: '确认删除',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    if (item.source === 'note') {
      await window.api?.deleteAiConversation?.(item.sourceId)
      await loadConversations()
    } else if (item.source === 'plugin' && item.pluginId) {
      const next = deleteAiPluginThread(loadAiPluginThreads(item.pluginId), item.sourceId)
      saveAiPluginThreads(item.pluginId, next)
      setLocalStorageVersion((v) => v + 1)
    } else if (item.source === 'builder') {
      try {
        const next = readBuilderThreadsFromStorage().filter((t) => t.id !== item.sourceId)
        localStorage.setItem(BUILDER_THREADS_KEY, JSON.stringify(next))
        setLocalStorageVersion((v) => v + 1)
      } catch {
        // ignore storage error
      }
    }
    if (selectedConvKey === item.key) setSelectedConvKey(null)
    onToast?.('已删除对话记录', 'success')
  }

  const activeModelDisplay = useMemo(() => {
    if (!aiConfig || !configured) return '未配置模型'
    const activeProfile = (aiConfig.profiles ?? []).find((p) => p.id === aiConfig.activeProfileId)
    return activeProfile ? `${activeProfile.name} · ${activeProfile.model}` : aiConfig.model
  }, [aiConfig, configured])

  const dailyMiniSeries = useMemo(() => (usage?.byDay ?? []).slice(-10), [usage?.byDay])
  const maxDailyMini = useMemo(
    () => Math.max(1, ...dailyMiniSeries.map((d) => d.totalTokens)),
    [dailyMiniSeries]
  )

  const openUnifiedConv = (item: UnifiedConversationItem) => {
    if (item.source === 'note') {
      if (item.noteId) {
        onOpenNoteWithAi(item.noteId)
      } else {
        onOpenAiSidebar()
      }
    } else if (item.source === 'plugin' && item.pluginId) {
      onOpenPlugin(item.pluginId)
    } else {
      onOpenAiBuilder()
    }
  }

  const exportUnifiedConvMarkdown = async (item: UnifiedConversationItem) => {
    let turns: AiPluginTurn[] = item.pluginTurns ?? []
    if (item.source === 'note') {
      const rec = await window.api?.getAiConversation?.(item.sourceId)
      if (rec) {
        turns = rec.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          reasoning: m.reasoning,
          model: m.model,
          createdAt: rec.updatedAt
        }))
      }
    }
    const md = formatPluginConversationMarkdown(item.badge, item.title, turns)
    downloadMarkdownFile(`${item.title.slice(0, 24)}.md`, md)
    onToast?.('已导出对话 Markdown', 'success')
  }

  const handleTogglePrivacyFlag = async (
    key: 'localOnly' | 'redactSensitive' | 'agentTools',
    val: boolean
  ) => {
    const next = await window.api?.updateAiConfig?.({ features: { [key]: val } })
    if (next) setAiConfig(next)
  }

  return (
    <div className="flex-1 min-h-0 h-full w-full flex flex-col bg-window overflow-hidden">
      {/* Clean Native Top Chrome */}
      <header
        data-scrolled={headerScrolled ? 'true' : undefined}
        className={`mv-tabs mv-toolbar titlebar-drag shrink-0 h-11 px-5 border-b border-hairline bg-window flex items-center justify-between gap-3 ${
          isMac ? 'mv-tabs-mac-collapsed' : ''
        }`}
      >
        <div className="titlebar-no-drag flex items-center gap-2.5 min-w-0">
          <span className="text-headline font-semibold text-primary shrink-0">AI 中心</span>
          <button
            type="button"
            data-composite-row
            onClick={onOpenAiSettings}
            className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-hairline bg-subtle/40 hover:bg-subtle text-caption text-secondary hover:text-primary transition-colors max-w-xs"
            title="管理模型档案与 API Key"
          >
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                configured ? 'bg-success' : 'bg-warning'
              }`}
            />
            <span className="truncate font-mono text-micro">{activeModelDisplay}</span>
          </button>
        </div>

        <div className="titlebar-no-drag shrink-0">
          <SegmentedControl<AiHubTab>
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: '总览' },
              { value: 'tokens', label: '用量与费用' },
              { value: 'conversations', label: `对话 (${unifiedConversations.length})` },
              { value: 'extensions', label: '扩展' }
            ]}
          />
        </div>

        <div className="titlebar-no-drag flex items-center gap-1.5 shrink-0">
          <Button
            size="xs"
            variant="secondary"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={onOpenAiBuilder}
          >
            造插件
          </Button>
          <Button
            size="xs"
            variant="plain"
            icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={onOpenAiSettings}
          >
            设置
          </Button>
        </div>
      </header>

      {/* Pure Native Full-Bleed Workspace */}
      <div className="flex-1 min-h-0 bg-window flex flex-col overflow-hidden">
        {tab === 'overview' && (
          <div onScroll={handleTabScroll} className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll">
            <div className="w-full">
              {/* Flush Hairline-Divided 4-Column KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-hairline border-b border-hairline">
                <button
                  type="button"
                  data-composite-row
                  onClick={() => setTab('tokens')}
                  className="group mv-keyboard-focus cursor-pointer px-6 py-4 text-left hover:bg-subtle/40 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between text-caption text-tertiary">
                    <span>近 {usageDays} 天 Tokens</span>
                    <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-tertiary" strokeWidth={1.75} />
                  </div>
                  <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
                    {formatTokenCount(usage?.totalTokens ?? 0)}
                  </div>
                  <div className="text-micro text-tertiary tabular-nums">
                    {(usage?.totalTokens ?? 0) === 0 && (usage?.totalRequests ?? 0) > 0
                      ? `${usage?.totalRequests ?? 0} 次调用`
                      : `入 ${formatTokenCount(usage?.totalPromptTokens ?? 0)} · 出 ${formatTokenCount(usage?.totalCompletionTokens ?? 0)}`}
                  </div>
                </button>

                <button
                  type="button"
                  data-composite-row
                  onClick={() => setTab('tokens')}
                  className="group mv-keyboard-focus cursor-pointer px-6 py-4 text-left hover:bg-subtle/40 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between text-caption text-tertiary">
                    <span>预估费用</span>
                    <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-tertiary" strokeWidth={1.75} />
                  </div>
                  <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
                    ${(usage?.estimatedCostUsd ?? 0).toFixed((usage?.estimatedCostUsd ?? 0) >= 1 ? 2 : 3)}
                  </div>
                  <div className="text-micro text-tertiary tabular-nums">
                    约 ¥{((usage?.estimatedCostUsd ?? 0) * USD_TO_CNY_DEFAULT).toFixed(2)}
                  </div>
                </button>

                <button
                  type="button"
                  data-composite-row
                  onClick={() => setTab('conversations')}
                  className="group mv-keyboard-focus cursor-pointer px-6 py-4 text-left hover:bg-subtle/40 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between text-caption text-tertiary">
                    <span>历史对话</span>
                    <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-tertiary" strokeWidth={1.75} />
                  </div>
                  <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
                    {unifiedConversations.length}
                  </div>
                  <div className="text-micro text-tertiary tabular-nums">
                    笔记 {noteConversations.length} · 扩展{' '}
                    {unifiedConversations.length - noteConversations.length}
                  </div>
                </button>

                <button
                  type="button"
                  data-composite-row
                  onClick={() => setTab('extensions')}
                  className="group mv-keyboard-focus cursor-pointer px-6 py-4 text-left hover:bg-subtle/40 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between text-caption text-tertiary">
                    <span>已装扩展</span>
                    <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-tertiary" strokeWidth={1.75} />
                  </div>
                  <div className="text-title font-semibold tracking-[-0.02em] text-primary tabular-nums">
                    {aiExtensions.length}
                  </div>
                  <div className="text-micro text-tertiary tabular-nums">
                    已索引 {indexStatus?.indexedNotes ?? 0} / {indexStatus?.totalNotes ?? 0} 篇笔记
                  </div>
                </button>
              </div>

              {/* Clean Flush Command Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const q = quickPrompt.trim()
                  if (!q) return
                  setQuickPrompt('')
                  onAskMyNotes(q)
                }}
                className="px-6 py-3 border-b border-hairline bg-subtle/20 flex flex-wrap items-center gap-2.5"
              >
                <Search className="w-4 h-4 text-tertiary shrink-0" strokeWidth={1.75} />
                <input
                  type="text"
                  value={quickPrompt}
                  onChange={(e) => setQuickPrompt(e.target.value)}
                  placeholder={
                    configured
                      ? '输入问题检索全部未加密笔记…'
                      : '请先在「设置」中配置模型…'
                  }
                  aria-label="向笔记提问"
                  className="min-w-48 flex-1 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none select-text"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickPrompt.trim() ? (
                    <Button
                      type="submit"
                      size="xs"
                      variant="primary"
                      className="mv-codex-send-btn"
                      aria-label="发送提问"
                    >
                      <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
                    </Button>
                  ) : (
                    <>
                      <Button size="xs" variant="plain" onClick={onAiDailyReview}>
                        今日回顾
                      </Button>
                      <Button size="xs" variant="plain" onClick={onAiWeeklyReport}>
                        七日周报
                      </Button>
                      <Button size="xs" variant="plain" onClick={onOpenAiSidebar}>
                        自由对话
                      </Button>
                    </>
                  )}
                </div>
              </form>

              {/* Lower Overview Hairline Split */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
                <div className="lg:col-span-6 px-6 py-4 flex flex-col space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-footnote font-semibold text-primary">最近对话</span>
                    <Button
                      size="xs"
                      variant="plain"
                      onClick={() => setTab('conversations')}
                    >
                      全部 <ArrowRight className="w-3 h-3" strokeWidth={1.75} />
                    </Button>
                  </div>

                  {unifiedConversations.length === 0 ? (
                    <div className="py-8 text-center text-caption text-tertiary">暂无对话记录</div>
                  ) : (
                    <div className="divide-y divide-hairline">
                      {unifiedConversations.slice(0, 6).map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          data-composite-row
                          onClick={() => {
                            setSelectedConvKey(c.key)
                            setTab('conversations')
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setConvCtxMenu({ item: c, point: { x: e.clientX, y: e.clientY } })
                          }}
                          className="w-full py-2.5 px-1 hover:bg-subtle/40 transition-colors text-left flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {c.pinned && (
                                <Pin className="w-3 h-3 text-secondary shrink-0" strokeWidth={2} />
                              )}
                              <span className="text-caption font-medium text-primary truncate">
                                {c.title}
                              </span>
                              <span className="text-micro text-tertiary shrink-0">
                                {c.badge}
                              </span>
                            </div>
                            {c.preview && (
                              <div className="text-micro text-tertiary truncate">{c.preview}</div>
                            )}
                          </div>
                          <span className="text-micro text-tertiary tabular-nums shrink-0">
                            {formatRelativeTime(c.updatedAt)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-6 divide-y divide-hairline">
                  {/* Mini Trend */}
                  <div className="px-6 py-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-footnote font-semibold text-primary">近期趋势</span>
                      <Button size="xs" variant="plain" onClick={() => setTab('tokens')}>
                        账本与估算 <ArrowRight className="w-3 h-3" strokeWidth={1.75} />
                      </Button>
                    </div>
                    {dailyMiniSeries.length > 0 ? (
                      <div className="space-y-1.5">
                        <div
                          onMouseLeave={() => setHoveredMiniDay(null)}
                          className="h-24 flex items-end justify-around gap-2 border-b border-hairline pb-1"
                        >
                          {dailyMiniSeries.map((d) => {
                            const useReq = (usage?.totalTokens ?? 0) === 0 && (usage?.totalRequests ?? 0) > 0
                            const maxReq = Math.max(1, ...dailyMiniSeries.map((x) => x.requests))
                            const val = useReq ? d.requests : d.totalTokens
                            const maxV = useReq ? maxReq : maxDailyMini
                            const hPct = val > 0 ? Math.max(14, Math.round((val / maxV) * 100)) : 6
                            const isHovered = hoveredMiniDay?.date === d.date
                            return (
                              <div
                                key={d.date}
                                onMouseEnter={() => setHoveredMiniDay(d)}
                                className="flex-1 h-full flex flex-col justify-end items-center cursor-default"
                              >
                                <div
                                  className={`w-full max-w-10 rounded-t-sm transition-colors ${
                                    isHovered ? 'bg-ink' : 'bg-ink/70'
                                  }`}
                                  style={{ height: `${hPct}%` }}
                                />
                              </div>
                            )
                          })}
                        </div>
                        <div className="flex items-center justify-between text-micro text-tertiary tabular-nums min-h-4">
                          {hoveredMiniDay ? (
                            <span className="text-primary font-medium truncate">
                              {hoveredMiniDay.date} · {hoveredMiniDay.requests} 次
                              {hoveredMiniDay.totalTokens > 0
                                ? ` · ${formatTokenCount(hoveredMiniDay.totalTokens)} tok`
                                : ''}
                            </span>
                          ) : (
                            <>
                              <span>{usage?.totalRequests ?? 0} 次调用</span>
                              <span>{formatTokenCount(usage?.totalTokens ?? 0)} tokens</span>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="py-4 text-center text-caption text-tertiary">
                        暂无调用记录
                      </div>
                    )}
                  </div>

                  {/* Installed Tools */}
                  <div className="px-6 py-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-footnote font-semibold text-primary">已装工具</span>
                      <Button size="xs" variant="plain" onClick={onOpenAiBuilder}>
                        新建 <ArrowRight className="w-3 h-3" strokeWidth={1.75} />
                      </Button>
                    </div>
                    {aiExtensions.length === 0 ? (
                      <div className="py-3 text-center text-caption text-tertiary">
                        暂无自定义工具
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5">
                        {aiExtensions.slice(0, 6).map((rec) => (
                          <button
                            key={rec.manifest.id}
                            type="button"
                            data-composite-row
                            onClick={() => onOpenPlugin(rec.manifest.id)}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              setExtCtxMenu({ rec, point: { x: e.clientX, y: e.clientY } })
                            }}
                            className="rounded-lg border border-hairline hover:bg-subtle/50 transition-colors px-2.5 py-2 flex items-center gap-2 text-left"
                          >
                            <PluginIcon
                              icon={rec.manifest.icon}
                              className="w-3.5 h-3.5 text-secondary shrink-0"
                              colored={false}
                            />
                            <span className="text-caption font-medium text-primary truncate flex-1">
                              {rec.manifest.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'tokens' && (
          <div onScroll={handleTabScroll} className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll">
            <AiTokenCalculatorTab
              aiConfig={aiConfig}
              usage={usage}
              usageDays={usageDays}
              loadingUsage={loadingUsage}
              onUsageDaysChange={setUsageDays}
              onRefreshUsage={() => void loadUsage(usageDays)}
              onConfigUpdated={setAiConfig}
              onToast={onToast}
            />
          </div>
        )}

        {tab === 'conversations' && (
          <div className="flex-1 min-h-0 flex overflow-hidden divide-x divide-hairline w-full">
            {/* Left Cross-Surface Conversations List */}
            <aside className="w-64 shrink-0 bg-sidebar/30 flex flex-col overflow-hidden select-none">
              <div className="shrink-0 p-2.5 border-b border-hairline space-y-2">
                <SegmentedControl<ConvSourceFilter>
                  size="sm"
                  fullWidth
                  value={convFilter}
                  onChange={setConvFilter}
                  options={[
                    { value: 'all', label: '全部' },
                    { value: 'note', label: '笔记' },
                    { value: 'plugin', label: '扩展' },
                    { value: 'builder', label: '工坊' }
                  ]}
                />
                <SearchField
                  value={convSearch}
                  onValueChange={setConvSearch}
                  placeholder="搜索跨平台对话…"
                  aria-label="搜索全部 AI 对话"
                  className="h-7 text-caption"
                />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-1.5 space-y-0.5">
                {filteredConversations.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<MessageSquare className="w-5 h-5" strokeWidth={1.75} />}
                    title="暂无匹配对话"
                    description="所有在笔记、AI 扩展和造插件工坊的对话都会集中在此"
                  />
                ) : (
                  filteredConversations.map((c) => {
                    const isActive = c.key === selectedConvKey
                    return (
                      <div
                        key={c.key}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setConvCtxMenu({ item: c, point: { x: e.clientX, y: e.clientY } })
                        }}
                        className={`group rounded-lg border transition-[color,background-color,border-color,box-shadow] ${
                          isActive
                            ? 'bg-elevated border-separator/80 shadow-xs'
                            : 'border-transparent bg-transparent hover:bg-subtle/70'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 px-2 py-1.5 min-w-0">
                          <button
                            type="button"
                            data-composite-row
                            onClick={() => setSelectedConvKey(c.key)}
                            title={`${c.title} · ${c.badge} · ${c.turnCount} 条 · ${formatRelativeTime(c.updatedAt)}`}
                            className="min-w-0 flex-1 text-left space-y-0.5 focus:outline-none"
                          >
                            <div className="flex items-center justify-between gap-1.5 min-w-0">
                              <span
                                className={`min-w-0 flex-1 text-caption truncate ${
                                  isActive
                                    ? 'font-medium text-primary'
                                    : 'text-secondary group-hover:text-primary'
                                }`}
                              >
                                {c.title}
                              </span>
                              <span className="shrink-0 text-micro text-tertiary tabular-nums group-hover:hidden group-focus-within:hidden">
                                {formatCompactRelativeTime(c.updatedAt)}
                              </span>
                            </div>
                            <div className="text-micro text-tertiary tabular-nums truncate">
                              {c.badge} · {c.turnCount} 条
                            </div>
                          </button>

                          <div className="hidden group-hover:flex group-focus-within:flex items-center shrink-0">
                            <IconButton
                              size="xs"
                              label="对话操作"
                              onClick={(e) => {
                                e.stopPropagation()
                                const rect = e.currentTarget.getBoundingClientRect()
                                setConvCtxMenu({
                                  item: c,
                                  point: { x: rect.right, y: rect.bottom + 4 }
                                })
                              }}
                            >
                              <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </IconButton>
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </aside>

            {/* Right Conversation Transcript Preview */}
            <div className="flex-1 min-h-0 bg-window flex flex-col overflow-hidden">
              {!selectedConv ? (
                <div className="flex-1 flex items-center justify-center p-6">
                  <EmptyState
                    icon={<MessageSquare className="w-5 h-5" strokeWidth={1.75} />}
                    title="选择左侧对话查看详情"
                    description="支持按来源检索、导出 Markdown 或直接续聊"
                  />
                </div>
              ) : (
                <>
                  <div className="shrink-0 px-5 py-2.5 border-b border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-footnote font-semibold text-primary truncate">
                          {selectedConv.title}
                        </span>
                        <span className="text-micro text-tertiary shrink-0">
                          {selectedConv.badge}
                        </span>
                        {selectedConv.model && (
                          <span className="text-micro font-mono text-secondary shrink-0">
                            {selectedConv.model}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="plain"
                        disabled={selectedTurns.length === 0}
                        icon={
                          copiedConv ? (
                            <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                          ) : (
                            <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )
                        }
                        onClick={() => {
                          const md = formatPluginConversationMarkdown(
                            selectedConv.badge,
                            selectedConv.title,
                            selectedTurns
                          )
                          void copyTextToClipboard(md).then((ok) => {
                            if (ok) {
                              setCopiedConv(true)
                              window.setTimeout(() => setCopiedConv(false), 1600)
                              onToast?.('已复制完整对话记录', 'success')
                            }
                          })
                        }}
                      >
                        {copiedConv ? '已复制' : '复制'}
                      </Button>
                      <Button
                        size="xs"
                        variant="plain"
                        disabled={selectedTurns.length === 0}
                        icon={<FileDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          const md = formatPluginConversationMarkdown(
                            selectedConv.badge,
                            selectedConv.title,
                            selectedTurns
                          )
                          downloadMarkdownFile(`${selectedConv.title.slice(0, 24)}.md`, md)
                          onToast?.('已导出对话 Markdown', 'success')
                        }}
                      >
                        导出 .md
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          if (selectedConv.source === 'note') {
                            if (selectedConv.noteId) {
                              onOpenNoteWithAi(selectedConv.noteId)
                            } else {
                              onOpenAiSidebar()
                            }
                          } else if (selectedConv.source === 'plugin' && selectedConv.pluginId) {
                            onOpenPlugin(selectedConv.pluginId)
                          } else {
                            onOpenAiBuilder()
                          }
                        }}
                      >
                        {selectedConv.source === 'note'
                          ? selectedConv.noteId
                            ? '打开笔记续聊'
                            : '打开 AI 侧栏'
                          : selectedConv.source === 'plugin'
                            ? '在扩展中继续'
                            : '去工坊继续'}
                      </Button>
                    </div>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-scroll-pane p-5 space-y-4 select-text">
                    {loadingConvDetail ? (
                      <div className="py-10 text-center text-caption text-tertiary">正在加载对话…</div>
                    ) : selectedTurns.length === 0 ? (
                      <div className="py-10 text-center text-caption text-tertiary">该对话暂无文本内容</div>
                    ) : (
                      selectedTurns.map((t) =>
                        t.role === 'user' ? (
                          <div key={t.id} className="flex justify-end">
                            <div className="max-w-lg rounded-xl rounded-br-sm border border-hairline bg-subtle/80 shadow-xs px-3.5 py-2 text-footnote text-primary leading-relaxed whitespace-pre-wrap break-words">
                              {t.content}
                            </div>
                          </div>
                        ) : (
                          <div key={t.id}>
                            <AiMarkdownRenderer
                              text={t.content}
                              reasoning={t.reasoning}
                              thinkingMs={t.thinkingMs}
                              streaming={false}
                            />
                          </div>
                        )
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {tab === 'extensions' && (
          <div onScroll={handleTabScroll} className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll">
            <div className="w-full divide-y divide-hairline">
              {/* Installed Extensions */}
              <section className="px-6 py-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-headline font-semibold text-primary">
                    已装扩展 ({aiExtensions.length})
                  </h2>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                    onClick={onOpenAiBuilder}
                  >
                    新建工具
                  </Button>
                </div>

                {aiExtensions.length === 0 ? (
                  <div className="py-8 text-center text-caption text-tertiary">
                    尚未安装自定义扩展
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                    {aiExtensions.map((rec) => (
                      <div
                        key={rec.manifest.id}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setExtCtxMenu({ rec, point: { x: e.clientX, y: e.clientY } })
                        }}
                        className="rounded-lg border border-hairline bg-window p-3.5 flex flex-col justify-between gap-3 hover:border-separator transition-colors"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <PluginIcon
                            icon={rec.manifest.icon}
                            className="w-4 h-4 text-secondary shrink-0 mt-0.5"
                            colored={false}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-1.5 min-w-0">
                              <span className="text-footnote font-semibold text-primary truncate">
                                {rec.manifest.name}
                              </span>
                              <span className="text-micro text-tertiary shrink-0">
                                {rec.manifest.kind === 'ai-tool' ? '提示词' : '本地'}
                              </span>
                            </div>
                            <p className="text-caption text-tertiary line-clamp-2 leading-snug">
                              {rec.manifest.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-hairline">
                          <span className="text-micro text-tertiary tabular-nums">
                            v{rec.manifest.version} · {rec.enabled ? '已启用' : '已停用'}
                          </span>
                          <div className="flex items-center gap-1">
                            {onExportPlugin && (
                              <Button
                                size="xs"
                                variant="plain"
                                icon={<Download className="w-3 h-3" strokeWidth={1.75} />}
                                onClick={() => onExportPlugin(rec.manifest.id)}
                              >
                                导出
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => onOpenPlugin(rec.manifest.id)}
                            >
                              打开
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Models & Routing + Knowledge Index & Privacy */}
              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
                <section className="px-6 py-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-footnote font-semibold text-primary">模型与路由</h2>
                    <Button size="xs" variant="secondary" onClick={onOpenAiSettings}>
                      管理档案
                    </Button>
                  </div>

                  <div className="divide-y divide-hairline border-y border-hairline">
                    {(aiConfig?.profiles ?? []).length === 0 ? (
                      <div className="py-3 text-caption text-tertiary">尚未添加模型档案</div>
                    ) : (
                      (aiConfig?.profiles ?? []).map((p) => (
                        <div
                          key={p.id}
                          className="py-2 flex items-center justify-between gap-2 text-caption"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              aria-hidden="true"
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                p.id === aiConfig?.activeProfileId ? 'bg-success' : 'bg-tertiary/40'
                              }`}
                            />
                            <span className="font-medium text-primary truncate">{p.name}</span>
                            <span className="font-mono text-tertiary truncate">{p.model}</span>
                          </div>
                          {p.id === aiConfig?.activeProfileId && (
                            <span className="text-micro text-success font-medium shrink-0">
                              默认
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-micro text-tertiary">
                    {TIER_META.map((tm) => {
                      const routed = aiConfig?.routing?.[tm.tier]
                      const prof = routed
                        ? (aiConfig?.profiles ?? []).find((p) => p.id === routed.profileId)
                        : null
                      const modelLabel =
                        routed?.model || prof?.model || (tm.tier === 'main' ? aiConfig?.model : '')
                      return (
                        <span key={tm.tier}>
                          {tm.label}：<span className="text-secondary font-mono">{modelLabel || '默认'}</span>
                        </span>
                      )
                    })}
                  </div>
                </section>

                <section className="px-6 py-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-footnote font-semibold text-primary">索引与隐私</h2>
                    {indexStatus && (
                      <div className="flex items-center gap-1">
                        {indexStatus.state === 'indexing' ? (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<Pause className="w-3 h-3" strokeWidth={1.75} />}
                            onClick={() => void window.api?.pauseAiIndex?.().then(setIndexStatus)}
                          >
                            暂停
                          </Button>
                        ) : (
                          <Button
                            size="xs"
                            variant="secondary"
                            loading={indexBusy}
                            icon={
                              indexStatus.enabled ? (
                                <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                              ) : (
                                <Play className="w-3 h-3" strokeWidth={1.75} />
                              )
                            }
                            onClick={() => {
                              setIndexBusy(true)
                              void window.api
                                ?.startAiIndex?.({ rebuild: false })
                                .then(setIndexStatus)
                                .finally(() => setIndexBusy(false))
                            }}
                          >
                            {indexStatus.enabled ? '增量更新' : '启用索引'}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {indexStatus && (
                    <div className="py-2 border-y border-hairline flex flex-wrap items-center justify-between gap-2 text-caption">
                      <div className="flex items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                        <span className="text-primary tabular-nums">
                          已索引 {indexStatus.indexedNotes} / {indexStatus.totalNotes} 篇（
                          {indexStatus.totalChunks} 分块）
                        </span>
                      </div>
                      <span className="text-micro text-tertiary tabular-nums">
                        {formatBytes(indexStatus.dbSizeBytes)}
                      </span>
                    </div>
                  )}

                  <div className="divide-y divide-hairline rounded-xl border border-hairline bg-window">
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-caption font-medium text-primary">仅使用本机模型</div>
                        <div className="text-micro text-tertiary">拦截所有远端 API 请求</div>
                      </div>
                      <Switch
                        checked={Boolean(aiConfig?.features?.localOnly)}
                        ariaLabel="仅使用本机模型"
                        onChange={(v) => void handleTogglePrivacyFlag('localOnly', v)}
                      />
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-caption font-medium text-primary">发送至远端前自动脱敏</div>
                        <div className="text-micro text-tertiary">自动遮蔽 Key / 令牌 / 口令</div>
                      </div>
                      <Switch
                        checked={aiConfig?.features?.redactSensitive !== false}
                        ariaLabel="发送至远端前自动脱敏"
                        onChange={(v) => void handleTogglePrivacyFlag('redactSensitive', v)}
                      />
                    </div>
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-caption font-medium text-primary">助手工作台操作</div>
                        <div className="text-micro text-tertiary">允许读取与写入笔记，写入前确认</div>
                      </div>
                      <Switch
                        checked={Boolean(aiConfig?.features?.agentTools)}
                        ariaLabel="助手工作台操作"
                        onChange={(v) => void handleTogglePrivacyFlag('agentTools', v)}
                      />
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Unified Conversation Right-Click Context Menu */}
      <PortalMenu
        open={Boolean(convCtxMenu)}
        point={convCtxMenu?.point}
        dialogLabel="跨平台对话操作菜单"
        onClose={() => setConvCtxMenu(null)}
      >
        {convCtxMenu && (
          <>
            <MenuItem
              icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="打开继续对话"
              onSelect={() => openUnifiedConv(convCtxMenu.item)}
            />
            <MenuItem
              icon={
                convCtxMenu.item.pinned ? (
                  <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              label={convCtxMenu.item.pinned ? '取消置顶' : '置顶对话'}
              onSelect={() => void handleTogglePinConv(convCtxMenu.item)}
            />
            <MenuItem
              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="复制标题"
              onSelect={() => {
                void copyTextToClipboard(convCtxMenu.item.title).then((ok) => {
                  if (ok) onToast?.('已复制对话标题', 'success')
                })
              }}
            />
            <MenuItem
              icon={<FileDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="导出 Markdown (.md)"
              onSelect={() => void exportUnifiedConvMarkdown(convCtxMenu.item)}
            />
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="删除此对话"
              onSelect={() => void handleDeleteConv(convCtxMenu.item)}
            />
          </>
        )}
      </PortalMenu>

      {/* AI Extension Right-Click Context Menu */}
      <PortalMenu
        open={Boolean(extCtxMenu)}
        point={extCtxMenu?.point}
        dialogLabel="扩展操作菜单"
        onClose={() => setExtCtxMenu(null)}
      >
        {extCtxMenu && (
          <>
            <MenuItem
              icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="打开扩展"
              onSelect={() => onOpenPlugin(extCtxMenu.rec.manifest.id)}
            />
            <MenuItem
              icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="在造插件中编辑"
              onSelect={onOpenAiBuilder}
            />
            {onExportPlugin && (
              <MenuItem
                icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="导出分享包 (.mvext.json)"
                onSelect={() => onExportPlugin(extCtxMenu.rec.manifest.id)}
              />
            )}
          </>
        )}
      </PortalMenu>
    </div>
  )
}
