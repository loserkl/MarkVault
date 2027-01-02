import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowUp,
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
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Wrench
} from 'lucide-react'
import type {
  AiActionPlan,
  AiChatMessage,
  AiConfig,
  AiConversationRecord,
  AiConversationSummary,
  AiIndexStatus,
  AiModelTier,
  AiReasoningEffort,
  AiToolTraceItem,
  AiUsageSummary,
  InstalledPluginRecord
} from '@shared/types'
import {
  aiClient,
  isAiConfigured,
  runAiStream,
  type RunningAiStreamHandle
} from '../../services/ai/aiClient'
import {
  loadBuilderThreads,
  saveBuilderThreads,
  type BuilderTurn
} from '../../services/ai/aiBuilderThreads'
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
  useConfirm,
  useDelayedLoading
} from '../../ui'
import { PluginIcon } from '../PluginIcon'
import { MainWindowMaximizeButton } from '../MainWindowMaximizeButton'
import { useStickyChatScroll } from '../../hooks/useStickyChatScroll'
import { AiScrollToBottomPill } from './AiScrollToBottomPill'
import { AI_PROMPTS_ZH, MARKVAULT_CHAT_SYSTEM_CONTEXT } from '@shared/ai/prompts'
import { AiActionCard } from './AiActionCard'
import { AiHubChatComposer, type AiHubPendingImage } from './AiHubChatComposer'
import type { AiImageGenSubmitPayload } from './AiImageGenPopover'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { AiTokenCalculatorTab } from './AiTokenCalculatorTab'

export type AiHubTab = 'overview' | 'tokens' | 'conversations' | 'extensions'
type ActiveHubTab = 'conversations' | 'tokens' | 'extensions'
type ConvSourceFilter = 'all' | 'note' | 'plugin' | 'builder'
type AiHubTurn = AiPluginTurn & {
  toolTraces?: AiToolTraceItem[]
  actionPlan?: AiActionPlan
}

function normalizeHubTab(tab?: AiHubTab): ActiveHubTab {
  if (tab === 'tokens' || tab === 'extensions') return tab
  return 'conversations'
}

export interface AiHubPageProps {
  active: boolean
  initialTab?: AiHubTab
  tabSeq?: number
  isMac: boolean
  plugins: InstalledPluginRecord[]
  onOpenNoteWithAi: (noteId: string, conversationId?: string) => void
  onOpenAiSidebar: (conversationId?: string) => void
  onAskMyNotes: (question: string) => void
  onAiDailyReview: () => void
  onAiWeeklyReport: () => void
  onOpenPlugin: (pluginId: string, threadId?: string) => void
  onOpenAiBuilder: (threadId?: string) => void
  onEditPlugin: (pluginId: string) => void
  onOpenAiSettings: () => void
  onExportPlugin?: (pluginId: string) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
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

const PLUGIN_THREAD_PREFIX = 'mv:aiPluginThreads:v1:'

const TIER_META: Array<{ tier: AiModelTier; label: string }> = [
  { tier: 'main', label: '主力对话' },
  { tier: 'fast', label: '快速模型' },
  { tier: 'reasoning', label: '深度推理' },
  { tier: 'vision', label: '多模态识图' },
  { tier: 'image', label: 'AI 生图' },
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

function deriveChatTitle(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find(Boolean)
  if (!firstLine) return '新对话'
  return firstLine.length > 28 ? `${firstLine.slice(0, 28)}…` : firstLine
}

export const AiHubPage: React.FC<AiHubPageProps> = React.memo(({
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
  onEditPlugin,
  onOpenAiSettings,
  onExportPlugin,
  onToast
}) => {
  const confirm = useConfirm()
  const [tab, setTab] = useState<ActiveHubTab>(() => normalizeHubTab(initialTab))
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [usage, setUsage] = useState<AiUsageSummary | null>(null)
  const [usageDays, setUsageDays] = useState(30)
  const [loadingUsage, setLoadingUsage] = useState(false)
  const [indexStatus, setIndexStatus] = useState<AiIndexStatus | null>(null)
  const [indexBusy, setIndexBusy] = useState(false)
  const [quickPrompt, setQuickPrompt] = useState('')

  // Cross-surface conversations & live inline chat state
  const [historyReady, setHistoryReady] = useState(false)
  const [noteConversations, setNoteConversations] = useState<AiConversationSummary[]>([])
  const [convFilter, setConvFilter] = useState<ConvSourceFilter>('all')
  const [convSearch, setConvSearch] = useState('')
  const [selectedConvKey, setSelectedConvKey] = useState<string | null>(null)
  const [selectedTurns, setSelectedTurns] = useState<AiHubTurn[]>([])
  const [selectedNoteRecord, setSelectedNoteRecord] = useState<AiConversationRecord | null>(null)
  const [loadingConvDetail, setLoadingConvDetail] = useState(false)
  const showConvLoading = useDelayedLoading(loadingConvDetail)
  const [localStorageVersion, setLocalStorageVersion] = useState(0)
  const [copiedConv, setCopiedConv] = useState(false)
  const headerRef = useRef<HTMLElement | null>(null)
  const headerScrolledRef = useRef(false)
  const [isNewChatDraft, setIsNewChatDraft] = useState(false)
  const [chatInput, setChatInput] = useState('')
  const [pendingHubImage, setPendingHubImage] = useState<AiHubPendingImage | null>(null)
  const [chatStreaming, setChatStreaming] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null)
  const [sessionProfileId, setSessionProfileId] = useState<string | null>(null)
  const [sessionModel, setSessionModel] = useState<string | null>(null)
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>('auto')
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null)
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null)
  const stopChatRef = useRef<((savePartial: boolean) => void) | null>(null)
  const selectionVersionRef = useRef(0)
  const [savingChat, setSavingChat] = useState(false)
  const selectedTurnsRef = useRef<AiHubTurn[]>([])
  selectedTurnsRef.current = selectedTurns
  const skipNextHydrateKeyRef = useRef<string | null>(null)
  const transcriptContentRef = useRef<HTMLDivElement | null>(null)
  const { handleScroll, snapToBottom, showScrollBottom } = useStickyChatScroll({
    scrollRef: transcriptScrollRef,
    contentRef: transcriptContentRef,
    active: chatStreaming,
    viewportKey: `${tab}:${selectedConvKey ?? ''}`
  })
  const [convCtxMenu, setConvCtxMenu] = useState<{
    item: UnifiedConversationItem
    point: { x: number; y: number }
  } | null>(null)
  const [extCtxMenu, setExtCtxMenu] = useState<{
    rec: InstalledPluginRecord
    point: { x: number; y: number }
  } | null>(null)

  useEffect(() => {
    setTab(normalizeHubTab(initialTab))
  }, [initialTab, tabSeq])

  const usageRequestRef = useRef(0)
  const loadUsage = useCallback(async (days = usageDays) => {
    const version = ++usageRequestRef.current
    setLoadingUsage(true)
    try {
      const sum = await aiClient.getUsageSummary(days)
      if (version === usageRequestRef.current) setUsage(sum)
    } catch {
      if (version === usageRequestRef.current) onToast?.('读取用量记录失败', 'error')
    } finally {
      if (version === usageRequestRef.current) setLoadingUsage(false)
    }
  }, [usageDays, onToast])

  const loadConversations = useCallback(async () => {
    try {
      const list = await window.api?.listAiConversations?.({})
      setNoteConversations(Array.isArray(list) ? list : [])
    } catch {
      setNoteConversations([])
    }
    setLocalStorageVersion((v) => v + 1)
    setHistoryReady(true)
  }, [])

  useEffect(() => {
    headerScrolledRef.current = false
    if (headerRef.current) delete headerRef.current.dataset.scrolled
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
    if (active && tab === 'tokens') void loadUsage(usageDays)
  }, [active, tab, loadUsage, usageDays])

  const handleTabScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const next = e.currentTarget.scrollTop > 4
    if (headerScrolledRef.current === next) return
    headerScrolledRef.current = next
    const el = headerRef.current
    if (!el) return
    if (next) el.dataset.scrolled = 'true'
    else delete el.dataset.scrolled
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
            badge: pluginNameMap.get(pid) || '自定义工具',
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

    // Scan Tool Builder threads
    for (const bt of loadBuilderThreads()) {
      const firstUser = bt.turns.find((t) => t.role === 'user')?.text ?? ''
      list.push({
        key: `builder:${bt.id}`,
        source: 'builder',
        sourceId: bt.id,
        title: bt.title,
        preview: firstUser.replace(/\s+/g, ' ').slice(0, 64),
        badge: '自定义工具',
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
  const selectedConvRef = useRef<UnifiedConversationItem | null>(null)
  selectedConvRef.current = selectedConv

  // Abort active stream on unmount
  useEffect(() => {
    return () => {
      selectionVersionRef.current++
      stopChatRef.current?.(false)
    }
  }, [])

  // Hydrate detail transcript when selected conversation key changes
  useEffect(() => {
    setLoadingConvDetail(false)
    if (!selectedConvKey) {
      setSelectedTurns([])
      setSelectedNoteRecord(null)
      return
    }
    if (skipNextHydrateKeyRef.current === selectedConvKey) {
      skipNextHydrateKeyRef.current = null
      return
    }
    const conv = selectedConvRef.current
    if (!conv) {
      setSelectedTurns([])
      setSelectedNoteRecord(null)
      return
    }
    if (conv.source !== 'note') {
      setSelectedNoteRecord(null)
      setSelectedTurns(conv.pluginTurns ?? [])
      return
    }
    let alive = true
    setLoadingConvDetail(true)
    setSelectedNoteRecord(null)
    void window.api
      ?.getAiConversation?.(conv.sourceId)
      .then((rec) => {
        if (!alive) return
        setSelectedNoteRecord(rec ?? null)
        if (!rec) {
          setSelectedTurns([])
          setChatError('这条对话已不存在，请重新选择或新建对话')
          return
        }
        setSelectedTurns(
          rec.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            reasoning: m.reasoning,
            thinkingMs: m.thinkingMs,
            elapsedMs: m.elapsedMs,
            usage: m.usage,
            model: m.model,
            createdAt: m.createdAt || rec.updatedAt
          }))
        )
      })
      .catch(() => {
        if (alive) {
          setSelectedTurns([])
          setChatError('读取对话失败，请重新打开')
        }
      })
      .finally(() => {
        if (alive) setLoadingConvDetail(false)
      })
    return () => {
      alive = false
    }
  }, [selectedConvKey])

  // Auto-select first conversation when entering Conversations tab (unless starting a new chat)
  useEffect(() => {
    if (
      tab === 'conversations' &&
      historyReady &&
      !isNewChatDraft &&
      !selectedConvKey &&
      !chatStreaming &&
      !savingChat &&
      filteredConversations.length > 0
    ) {
      setSelectedConvKey(filteredConversations[0].key)
    }
  }, [filteredConversations, historyReady, isNewChatDraft, selectedConvKey, chatStreaming, savingChat, tab])

  const persistConversationTurns = useCallback(
    async (
      target: UnifiedConversationItem | null,
      turns: AiPluginTurn[],
      promptText: string,
      resolvedModel: string | undefined,
      resolvedProfileId: string | undefined
    ) => {
      const cleanTurns = turns.filter((t) => t.content.trim().length > 0 || t.reasoning?.trim())
      if (cleanTurns.length === 0) return
      const now = Date.now()

      if (!target || target.source === 'note') {
        const id = target?.sourceId ?? `conv-${now}-${Math.random().toString(36).slice(2, 7)}`
        const baseRec =
          selectedNoteRecord?.id === id ? selectedNoteRecord : null
        const previousMessages = new Map(baseRec?.messages.map((message) => [message.id, message]))
        const record: AiConversationRecord = {
          id,
          title: baseRec?.title || target?.title || deriveChatTitle(promptText),
          noteId: baseRec?.noteId ?? target?.noteId ?? null,
          noteTitle: baseRec?.noteTitle ?? null,
          pinned: Boolean(target?.pinned),
          model: resolvedModel || baseRec?.model || target?.model,
          profileId: resolvedProfileId || baseRec?.profileId,
          createdAt: baseRec?.createdAt || now,
          updatedAt: now,
          messages: cleanTurns.map((t) => previousMessages.get(t.id) ?? {
            id: t.id,
            role: t.role,
            content: t.content,
            reasoning: t.reasoning,
            thinkingMs: t.thinkingMs,
            elapsedMs: t.elapsedMs,
            usage: t.usage,
            model: t.model,
            createdAt: t.createdAt || now
          })
        }
        const version = selectionVersionRef.current
        setSavingChat(true)
        try {
          const summary = await window.api.saveAiConversation(record)
          if (!summary) throw new Error('笔记已锁定或无法保存')
          setNoteConversations((list) => [summary, ...list.filter((item) => item.id !== id)])
          if (version !== selectionVersionRef.current) return
          if (!target) {
            const key = `note:${id}`
            skipNextHydrateKeyRef.current = key
            setSelectedConvKey(key)
          }
          setSelectedNoteRecord(record)
          setIsNewChatDraft(false)
        } catch (err) {
          const message = `对话保存失败：${err instanceof Error ? err.message : '请检查笔记库是否可写'}`
          if (version === selectionVersionRef.current) setChatError(message)
          else onToast?.(message, 'error')
        } finally {
          if (version === selectionVersionRef.current) setSavingChat(false)
        }
        return
      }

      if (target.source === 'plugin' && target.pluginId) {
        const existingThreads = loadAiPluginThreads(target.pluginId)
        const nextThreads = existingThreads.map((th) =>
          th.id === target.sourceId
            ? {
                ...th,
                turns: cleanTurns,
                model: resolvedModel || th.model,
                updatedAt: now
              }
            : th
        )
        saveAiPluginThreads(target.pluginId, nextThreads)
        setLocalStorageVersion((v) => v + 1)
        return
      }

      if (target.source === 'builder') {
        const existingThreads = loadBuilderThreads()
        const nextThreads = existingThreads.map((bt) => {
          if (bt.id !== target.sourceId) return bt
          const existingIds = new Set(bt.turns.map((t) => t.id))
          const newTurnsToAppend: BuilderTurn[] = cleanTurns
            .filter((t) => !existingIds.has(t.id))
            .map((t) => ({
              id: t.id,
              role: t.role,
              text: t.content,
              rawContent: t.content,
              reasoning: t.reasoning,
              thinkingMs: t.thinkingMs
            }))
          return {
            ...bt,
            turns: [...bt.turns, ...newTurnsToAppend],
            updatedAt: now
          }
        })
        saveBuilderThreads(nextThreads)
        setLocalStorageVersion((v) => v + 1)
      }
    },
    [selectedNoteRecord, onToast]
  )

  const handleStopChat = useCallback(() => stopChatRef.current?.(true), [])

  const leaveCurrentChat = useCallback(() => {
    stopChatRef.current?.(true)
    selectionVersionRef.current++
    setSavingChat(false)
    setChatError(null)
    setLastFailedPrompt(null)
  }, [])

  useEffect(() => {
    const unsubCtx = window.api?.onAiContextInvalidated?.(() => {
      stopChatRef.current?.(false)
      selectionVersionRef.current++
      setChatStreaming(false)
      setSavingChat(false)
      setChatError(null)
      setLastFailedPrompt(null)
      setIsNewChatDraft(false)
      setSelectedConvKey(null)
      setSelectedNoteRecord(null)
      setSelectedTurns([])
      void loadConversations()
    })
    return () => {
      unsubCtx?.()
    }
  }, [loadConversations])

  const handleSelectConversation = useCallback(
    (key: string) => {
      if (key === selectedConvKey) return
      leaveCurrentChat()
      setIsNewChatDraft(false)
      setSelectedConvKey(key)
    },
    [leaveCurrentChat, selectedConvKey]
  )

  const handleStartNewChat = useCallback(() => {
    leaveCurrentChat()
    setIsNewChatDraft(true)
    setSelectedConvKey(null)
    setSelectedNoteRecord(null)
    setSelectedTurns([])
    window.requestAnimationFrame(() => chatInputRef.current?.focus())
  }, [leaveCurrentChat])

  const waitingForConversation = !historyReady || savingChat || loadingConvDetail ||
    (selectedConv?.source === 'note' && selectedNoteRecord?.id !== selectedConv.sourceId)
  const handlePickHubImage = useCallback(
    (file: File) => {
      if (!file.type.startsWith('image/')) {
        onToast?.('请选择图片文件', 'info')
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setPendingHubImage({ dataUrl: reader.result, name: file.name || '剪贴板图片' })
        }
      }
      reader.readAsDataURL(file)
    },
    [onToast]
  )

  const handleSendChat = useCallback(
    async (overridePrompt?: string) => {
      const rawText = (overridePrompt ?? chatInput).trim()
      const attachedImg = overridePrompt ? null : pendingHubImage
      const text = rawText || (attachedImg ? '请解读这张图片的内容与要点' : '')
      if (!text || waitingForConversation || stopChatRef.current) return
      if (!configured) {
        onOpenAiSettings()
        return
      }

      if (!overridePrompt) {
        setChatInput('')
        setPendingHubImage(null)
      }
      setChatError(null)
      setLastFailedPrompt(null)

      const target = selectedConvRef.current
      const existingTurns = selectedTurnsRef.current
      const now = Date.now()
      const profileModel = aiConfig?.profiles?.find((p) => p.id === sessionProfileId)?.model
      const resolvedModel = sessionModel || profileModel || aiConfig?.model || undefined
      const resolvedProfileId = sessionProfileId || aiConfig?.activeProfileId || undefined

      const userTurn: AiPluginTurn = {
        id: `u_${now}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: text,
        createdAt: now
      }
      const assistantTurnId = `a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`
      const assistantTurn: AiHubTurn = {
        id: assistantTurnId,
        role: 'assistant',
        content: '',
        model: resolvedModel,
        createdAt: now + 1
      }

      const historyWithPrompt = [...existingTurns, userTurn]
      setSelectedTurns([...historyWithPrompt, assistantTurn])
      setChatStreaming(true)
      snapToBottom()

      let handle: RunningAiStreamHandle | null = null
      let reply: AiHubTurn = assistantTurn
      let cancelled = false
      const persist = (turns: AiPluginTurn[]) =>
        persistConversationTurns(target, turns, text, resolvedModel, resolvedProfileId)

      stopChatRef.current = (savePartial) => {
        cancelled = true
        stopChatRef.current = null
        handle?.abort()
        if (!savePartial) return
        const turns = reply.content || reply.reasoning ? [...historyWithPrompt, reply] : historyWithPrompt
        setSelectedTurns(turns)
        setChatStreaming(false)
        void persist(turns)
      }

      // Build contextual system prompt + conversation history
      const isGeneralOrNoteChat = !target || target.source === 'note'
      const systemParts: string[] = []
      if (isGeneralOrNoteChat) {
        systemParts.push(MARKVAULT_CHAT_SYSTEM_CONTEXT)
      }
      if (target?.source === 'note' && target.noteId) {
        try {
          const note = await window.api?.getNote?.(target.noteId)
          if (note && !note.isLocked && !note.isDeleted && note.noteKind !== 'secret' && note.contentMd) {
            systemParts.push(
              `当前对话关联笔记《${note.title || '无标题笔记'}》，请结合其内容回答用户后续提问：\n\n${note.contentMd.slice(0, 12000)}`
            )
          }
        } catch {
          // continue without note context if unavailable
        }
      } else if (target?.source === 'plugin' && target.pluginId) {
        const rec = plugins.find((p) => p.manifest.id === target.pluginId)
        if (rec?.manifest.aiConfig?.systemPrompt) {
          systemParts.push(rec.manifest.aiConfig.systemPrompt)
        }
      } else if (target?.source === 'builder') {
        const bt = loadBuilderThreads().find((item) => item.id === target.sourceId)
        if (bt?.draft) {
          systemParts.push(
            `你正在延续关于本地工具「${bt.draft.manifest.name}」（${bt.draft.summary || bt.draft.manifest.description}）的讨论，请基于已有对话上下文直接回复用户。`
          )
        }
      }

      if (cancelled) return
      const messages: AiChatMessage[] = []
      if (systemParts.length > 0) {
        messages.push({ role: 'system', content: systemParts.join('\n\n') })
      }
      for (const turn of existingTurns.slice(-24)) {
        if (turn.content.trim()) messages.push({ role: turn.role, content: turn.content })
      }
      if (attachedImg) {
        try {
          const prepared = await aiClient.prepareVisionImagePart(attachedImg.dataUrl)
          if (cancelled) return
          messages.push({
            role: 'user',
            content: [{ type: 'text', text }, prepared.part]
          })
        } catch (err) {
          if (cancelled) return
          stopChatRef.current = null
          setChatStreaming(false)
          setSelectedTurns(existingTurns)
          setChatError(err instanceof Error ? err.message : '图片处理失败')
          return
        }
      } else {
        messages.push({ role: 'user', content: text })
      }

      let thinkingStartMs: number | null = null
      let computedThinkingMs: number | undefined

      handle = runAiStream({
        messages,
        capability: attachedImg
          ? 'vision.ask'
          : target?.source === 'plugin' && target.pluginId
            ? `plugin.ai:${target.pluginId}`
            : target?.source === 'builder'
              ? 'plugin.ai-builder'
              : 'chat',
        tier: attachedImg ? 'vision' : undefined,
        surface:
          target?.source === 'plugin'
            ? 'ai-plugin-runner'
            : target?.source === 'builder'
              ? 'plugin-builder'
              : 'panel',
        profileId: attachedImg ? undefined : resolvedProfileId,
        model: attachedImg ? undefined : resolvedModel,
        reasoningEffort,
        enableTools: isGeneralOrNoteChat && !attachedImg,
        enablePluginTools: isGeneralOrNoteChat && !attachedImg,
        handlers: {
          onToolTrace: (trace) => {
            reply = { ...reply, toolTraces: [...(reply.toolTraces ?? []), trace] }
            setSelectedTurns([...historyWithPrompt, reply])
          },
          onActionPlan: (plan) => {
            reply = { ...reply, actionPlan: plan }
            setSelectedTurns([...historyWithPrompt, reply])
          },
          onReasoning: (_delta, fullReasoning) => {
            if (thinkingStartMs === null) thinkingStartMs = Date.now()
            reply = { ...reply, reasoning: fullReasoning }
            setSelectedTurns([...historyWithPrompt, reply])
          },
          onDelta: (_delta, fullText) => {
            if (thinkingStartMs !== null && computedThinkingMs === undefined) {
              computedThinkingMs = Math.max(200, Date.now() - thinkingStartMs)
            }
            reply = { ...reply, content: fullText, thinkingMs: computedThinkingMs }
            setSelectedTurns([...historyWithPrompt, reply])
          },
          onDone: (res) => {
            if (cancelled) return
            stopChatRef.current = null
            if (thinkingStartMs !== null && computedThinkingMs === undefined) {
              computedThinkingMs = Math.max(200, Date.now() - thinkingStartMs)
            }
            const finalAssistant: AiHubTurn = {
              ...assistantTurn,
              content: res.fullText,
              reasoning: res.fullReasoning,
              thinkingMs: computedThinkingMs,
              elapsedMs: res.elapsedMs,
              usage: res.usage,
              toolTraces: reply.toolTraces,
              actionPlan: reply.actionPlan
            }
            const finalTurns = [...existingTurns, userTurn, finalAssistant]
            setSelectedTurns(finalTurns)
            setChatStreaming(false)
            void persist(finalTurns)
          },
          onError: (errMsg) => {
            if (cancelled) return
            stopChatRef.current = null
            setChatStreaming(false)
            if (reply.content || reply.reasoning) {
              const turns = [...historyWithPrompt, reply]
              setSelectedTurns(turns)
              void persist(turns)
            } else {
              // Remove failed empty assistant placeholder & keep user message clean for retry
              setSelectedTurns(existingTurns)
              setLastFailedPrompt(text)
            }
            setChatError(errMsg || '生成失败，请检查模型配置或稍后重试')
          }
        }
      })

      handle.promise.catch(() => {
        // Error state already handled in onError
      })
    },
    [
      aiConfig?.activeProfileId,
      aiConfig?.model,
      chatInput,
      waitingForConversation,
      configured,
      aiConfig?.profiles,
      onOpenAiSettings,
      pendingHubImage,
      persistConversationTurns,
      plugins,
      reasoningEffort,
      snapToBottom,
      sessionModel,
      sessionProfileId
    ]
  )

  const handleOpenHtmlAsOfflinePlugin = useCallback((html: string) => {
    void window.api?.openPluginWindow?.('center', {
      initialText: `__ai_builder_html__:${html}`
    })
  }, [])

  const handleExecuteActionPlan = useCallback(
    async (turnId: string, plan: AiActionPlan) => {
      try {
        const executed = await aiClient.executeActionPlan(plan)
        setSelectedTurns((prev) => prev.map((m) => (m.id === turnId ? { ...m, actionPlan: executed } : m)))
        if (executed.undoTokens?.some((tok) => tok.kind === 'create_plugin')) {
          onToast?.('已安装本地插件，点击「立即打开」即可使用', 'success')
        } else {
          onToast?.('已执行确认操作', 'success')
        }
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '执行失败', 'error')
      }
    },
    [onToast]
  )

  const handleUndoActionPlan = useCallback(
    async (turnId: string, plan: AiActionPlan) => {
      try {
        const undone = await aiClient.undoActionPlan(plan)
        setSelectedTurns((prev) => prev.map((m) => (m.id === turnId ? { ...m, actionPlan: undone } : m)))
        onToast?.('已撤销操作', 'info')
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '撤销失败', 'error')
      }
    },
    [onToast]
  )

  const handleDismissActionPlan = useCallback((turnId: string) => {
    setSelectedTurns((prev) =>
      prev.map((m) =>
        m.id === turnId && m.actionPlan
          ? { ...m, actionPlan: { ...m.actionPlan, status: 'dismissed' } }
          : m
      )
    )
  }, [])

  const handleGenerateHubImage = useCallback(
    async (payload: AiImageGenSubmitPayload) => {
      if (waitingForConversation || stopChatRef.current) return
      if (!configured) {
        onOpenAiSettings()
        return
      }
      const prompt = payload.prompt.trim()
      if (!prompt) return

      if (payload.mode === 'svg') {
        const ratioViewBox: Record<string, string> = {
          '1:1': '0 0 640 640',
          '16:9': '0 0 880 495',
          '9:16': '0 0 495 880',
          '4:3': '0 0 800 600',
          '3:4': '0 0 600 800'
        }
        const vb = ratioViewBox[payload.aspectRatio] || '0 0 840 480'
        setChatInput('')
        await handleSendChat(
          `${AI_PROMPTS_ZH['media.svg-diagram']}\n\n画布建议 viewBox="${vb}"。\n画面主题：${prompt}`
        )
        return
      }

      setChatInput('')
      setChatError(null)
      const target = selectedConvRef.current
      const existingTurns = selectedTurnsRef.current
      const now = Date.now()
      const resolvedModel =
        payload.model || aiConfig?.routing?.image?.model || sessionModel || aiConfig?.model || 'AI 生图'
      const resolvedProfileId =
        payload.profileId || aiConfig?.routing?.image?.profileId || sessionProfileId || aiConfig?.activeProfileId

      const userTurn: AiPluginTurn = {
        id: `u_${now}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: `AI 生图（${payload.aspectRatio}）：${prompt}`,
        createdAt: now
      }
      const assistantTurn: AiPluginTurn = {
        id: `a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: '',
        model: resolvedModel,
        createdAt: now + 1
      }
      const version = selectionVersionRef.current
      let cancelled = false
      stopChatRef.current = () => {
        cancelled = true
        stopChatRef.current = null
        setChatStreaming(false)
      }
      setSelectedTurns([...existingTurns, userTurn, assistantTurn])
      setChatStreaming(true)
      snapToBottom()

      const res = await aiClient.generateImage({
        prompt,
        aspectRatio: payload.aspectRatio,
        style: payload.style,
        profileId: payload.profileId,
        model: payload.model,
        surface: 'hub'
      })

      if (cancelled || version !== selectionVersionRef.current) {
        return
      }
      stopChatRef.current = null
      setChatStreaming(false)
      if (res.ok && res.markdown) {
        const finalAssistant: AiPluginTurn = {
          ...assistantTurn,
          content: res.markdown,
          model: res.model || resolvedModel,
          elapsedMs: res.elapsedMs
        }
        const finalTurns = [...existingTurns, userTurn, finalAssistant]
        setSelectedTurns(finalTurns)
        void persistConversationTurns(target, finalTurns, prompt, res.model || resolvedModel, resolvedProfileId)
        onToast?.(`已生成 ${res.images.length} 张图片并保存到本地附件`, 'success')
      } else {
        setSelectedTurns(existingTurns)
        setChatError(res.error || '图片生成失败，请检查生图模型配置或改用「SVG 矢量插画」模式')
      }
    },
    [
      aiConfig?.activeProfileId,
      aiConfig?.model,
      aiConfig?.routing?.image?.model,
      aiConfig?.routing?.image?.profileId,
      configured,
      handleSendChat,
      onOpenAiSettings,
      onToast,
      persistConversationTurns,
      sessionModel,
      sessionProfileId,
      snapToBottom,
      waitingForConversation
    ]
  )

  const handleSetDefaultModel = useCallback(
    async (profileId: string, model?: string) => {
      if (!window.api?.setActiveAiProfile) return
      try {
        const updated = await window.api.setActiveAiProfile({ profileId, model })
        if (updated) setAiConfig(updated)
        setSessionProfileId(null)
        setSessionModel(null)
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '设置默认模型失败', 'error')
      }
    },
    [onToast]
  )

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
      const list = loadBuilderThreads().map((t) =>
        t.id === item.sourceId ? { ...t, pinned: !t.pinned } : t
      )
      saveBuilderThreads(list)
      setLocalStorageVersion((v) => v + 1)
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
    if (selectedConvRef.current?.key === item.key) {
      stopChatRef.current?.(false)
      selectionVersionRef.current++
      setChatStreaming(false)
      setSavingChat(false)
      setChatError(null)
      setLastFailedPrompt(null)
      setSelectedConvKey(null)
      setSelectedTurns([])
      setIsNewChatDraft(true)
    }
    if (item.source === 'note') {
      await window.api?.deleteAiConversation?.(item.sourceId)
      await loadConversations()
    } else if (item.source === 'plugin' && item.pluginId) {
      const next = deleteAiPluginThread(loadAiPluginThreads(item.pluginId), item.sourceId)
      saveAiPluginThreads(item.pluginId, next)
      setLocalStorageVersion((v) => v + 1)
    } else if (item.source === 'builder') {
      const next = loadBuilderThreads().filter((t) => t.id !== item.sourceId)
      saveBuilderThreads(next)
      setLocalStorageVersion((v) => v + 1)
    }
  }

  const openUnifiedConv = (item: UnifiedConversationItem) => {
    if (item.source === 'note') {
      if (item.noteId) {
        onOpenNoteWithAi(item.noteId, item.sourceId)
      } else {
        onOpenAiSidebar(item.sourceId)
      }
    } else if (item.source === 'plugin' && item.pluginId) {
      onOpenPlugin(item.pluginId, `__ai_thread__:${item.sourceId}`)
    } else {
      onOpenAiBuilder(item.sourceId)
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
  }

  const handleTogglePrivacyFlag = async (
    key: 'localOnly' | 'redactSensitive' | 'agentTools',
    val: boolean
  ) => {
    const next = await window.api?.updateAiConfig?.({ features: { [key]: val } })
    if (next) setAiConfig(next)
  }

  return (
    <div className="flex-1 min-h-0 h-full w-full flex flex-col mv-ai-surface overflow-hidden">
      {/* Clean Top Header aligned to --mv-tab-height (3 Consolidated Tabs) */}
      <header
        ref={headerRef}
        className={`mv-tabs mv-ai-header titlebar-drag shrink-0 px-5 flex items-center justify-between gap-3 ${
          isMac ? 'mv-tabs-mac-collapsed' : ''
        }`}
      >
        <div className="titlebar-no-drag flex items-center gap-2.5 min-w-0">
          <span className="text-headline font-semibold text-primary shrink-0">AI 中心</span>
          {!configured && (
            <button
              type="button"
              data-composite-row
              onClick={onOpenAiSettings}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-accent-soft text-accent text-caption font-medium hover:bg-accent/15 transition-colors"
            >
              <span>配置模型</span>
            </button>
          )}
        </div>

        <div className="titlebar-no-drag shrink-0">
          <SegmentedControl<ActiveHubTab>
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'conversations', label: `对话 (${unifiedConversations.length})` },
              { value: 'tokens', label: '用量与费用' },
              { value: 'extensions', label: `扩展 (${aiExtensions.length})` }
            ]}
          />
        </div>

        <div className="titlebar-no-drag flex items-center gap-1.5 shrink-0">
          <Button
            size="xs"
            variant="secondary"
            icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={() => onOpenAiBuilder()}
          >
            制作工具
          </Button>
          <Button
            size="xs"
            variant="plain"
            icon={<Settings2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            onClick={onOpenAiSettings}
          >
            设置
          </Button>
          <MainWindowMaximizeButton />
        </div>
      </header>

      {/* Pure Native Full-Bleed Workspace */}
      <div className="flex-1 min-h-0 mv-ai-surface flex flex-col overflow-hidden">
        {tab === 'tokens' && (
          <div
            onScroll={handleTabScroll}
            className="mv-fade-in flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-canvas"
          >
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
          <div className="mv-fade-in flex-1 min-h-0 flex flex-col overflow-hidden w-full">
            {/* Sleek Quick-Ask Command Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const q = quickPrompt.trim()
                if (!q) return
                if (!configured) {
                  onOpenAiSettings()
                  return
                }
                setQuickPrompt('')
                onAskMyNotes(q)
              }}
              className="shrink-0 px-5 py-2.5 border-b border-hairline bg-subtle/20 flex flex-wrap items-center gap-2.5"
            >
              <Search className="w-4 h-4 text-tertiary shrink-0" strokeWidth={1.75} />
              <input
                type="text"
                value={quickPrompt}
                onChange={(e) => setQuickPrompt(e.target.value)}
                placeholder={
                  configured
                    ? '问问我的笔记，例如：上周有哪些待办？'
                    : '想从笔记里查什么？'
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
                    className={configured ? 'mv-codex-send-btn' : undefined}
                    aria-label={configured ? '发送提问' : '配置模型'}
                  >
                    {configured ? <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} /> : '配置模型'}
                  </Button>
                ) : (
                  <>
                    <Button size="xs" variant="plain" onClick={onAiDailyReview}>
                      今日回顾
                    </Button>
                    <Button size="xs" variant="plain" onClick={onAiWeeklyReport}>
                      七日总结
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={handleStartNewChat}
                    >
                      新对话
                    </Button>
                  </>
                )}
              </div>
            </form>

            <div className="flex-1 min-h-0 flex overflow-hidden divide-x divide-hairline w-full">
              {/* Left Cross-Surface Conversations List */}
              <aside className="w-72 shrink-0 bg-sidebar flex flex-col overflow-hidden select-none">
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
                    { value: 'builder', label: '工具' }
                  ]}
                />
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <SearchField
                      value={convSearch}
                      onValueChange={setConvSearch}
                      placeholder="搜索对话…"
                      aria-label="搜索全部对话"
                      className="h-7 text-caption"
                    />
                  </div>
                  <IconButton
                    size="sm"
                    label="新建对话"
                    onClick={handleStartNewChat}
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </IconButton>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-2 space-y-1">
                {filteredConversations.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<MessageSquare className="w-5 h-5" strokeWidth={1.75} />}
                    title="暂无匹配对话"
                    description="笔记对话与工具制作记录都会集中在这里"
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
                        className={`group relative rounded-lg border transition-[color,background-color,border-color,box-shadow] ${
                          isActive
                            ? 'bg-selected border-accent/25 shadow-xs'
                            : 'border-transparent bg-transparent hover:bg-subtle/80'
                        }`}
                      >
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute left-1 top-2 bottom-2 w-0.5 rounded-full bg-accent"
                          />
                        )}
                        <div className="flex items-center gap-1.5 pl-3 pr-2 py-2 min-w-0">
                          <button
                            type="button"
                            data-composite-row
                            onClick={() => handleSelectConversation(c.key)}
                            title={`${c.title} · ${c.badge} · ${c.turnCount} 条 · ${formatRelativeTime(c.updatedAt)}`}
                            className="min-w-0 flex-1 text-left space-y-0.5 focus:outline-none"
                          >
                            <div className="flex items-center justify-between gap-1.5 min-w-0">
                              <span
                                className={`min-w-0 flex-1 text-caption truncate font-medium ${
                                  isActive
                                    ? 'text-primary'
                                    : 'text-secondary group-hover:text-primary'
                                }`}
                              >
                                {c.title}
                              </span>
                            </div>
                            <div
                              className={`text-micro tabular-nums truncate ${
                                isActive ? 'text-secondary' : 'text-tertiary'
                              }`}
                            >
                              {c.badge} · {c.turnCount} 条
                            </div>
                          </button>

                          <div className="relative flex items-center justify-end shrink-0">
                            <span className="text-micro text-tertiary tabular-nums transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-0 group-focus-within:opacity-0">
                              {formatCompactRelativeTime(c.updatedAt)}
                            </span>
                            <div className="absolute right-0 flex items-center opacity-0 pointer-events-none transition-opacity duration-[var(--mv-dur-fast)] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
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
                      </div>
                    )
                  })
                )}
              </div>
            </aside>

            {/* Right Direct Live Conversation Workspace */}
            <div className="flex-1 min-h-0 bg-window flex flex-col overflow-hidden">
              {selectedConv && (
                <div className="shrink-0 px-5 py-2.5 border-b border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-footnote font-semibold text-primary truncate">
                        {selectedConv.title}
                      </span>
                      <span className="text-micro text-tertiary shrink-0">
                        {selectedConv.badge}
                      </span>
                      {(selectedConv.model || sessionModel) && (
                        <span className="text-micro font-mono text-secondary shrink-0">
                          {sessionModel || selectedConv.model}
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
                      }}
                    >
                      导出 .md
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => openUnifiedConv(selectedConv)}
                    >
                      {selectedConv.source === 'note'
                        ? selectedConv.noteId
                          ? '打开笔记'
                          : '在侧栏打开'
                        : selectedConv.source === 'plugin'
                          ? '打开工具'
                          : '打开预览编辑'}
                    </Button>
                  </div>
                </div>
              )}

              <div
                ref={transcriptScrollRef}
                onScroll={handleScroll}
                className="relative flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-scroll-pane px-6 py-6 select-text"
              >
                {showConvLoading && (
                  <div className="pointer-events-none sticky top-0 inset-x-0 h-[2px] -mt-6 mb-6 overflow-hidden z-10" aria-hidden="true">
                    <div className="mv-progress-indeterminate h-full w-2/5 rounded-full bg-accent/80" />
                  </div>
                )}
                <div ref={transcriptContentRef} className={!selectedConv && !selectedTurns.length && !chatError ? 'h-full' : undefined}>
                {!selectedConv && selectedTurns.length === 0 && !chatError ? (
                  <div className="h-full flex items-center justify-center">
                    <EmptyState
                      icon={<MessageSquare className="w-5 h-5" strokeWidth={1.75} />}
                      title="开始新对话"
                      description="在下方直接输入问题开始对话，或选择左侧历史记录接着聊"
                    />
                  </div>
                ) : (
                  <div
                    className={`max-w-3xl mx-auto space-y-6 transition-opacity duration-150 ${
                      loadingConvDetail && selectedTurns.length > 0 ? 'opacity-55' : ''
                    }`}
                  >
                    {loadingConvDetail && selectedTurns.length === 0 ? (
                      showConvLoading ? (
                        <div className="py-10 text-center text-caption text-tertiary">正在加载对话…</div>
                      ) : (
                        <div className="py-10 min-h-[80px]" aria-busy="true" />
                      )
                    ) : !chatError && selectedTurns.length === 0 ? (
                      <div className="py-10 text-center text-caption text-tertiary">
                        该对话暂无内容，可在下方输入消息继续
                      </div>
                    ) : (
                      selectedTurns.map((t, idx) => {
                        const isLastAssistantStreaming =
                          chatStreaming &&
                          t.role === 'assistant' &&
                          idx === selectedTurns.length - 1
                        return t.role === 'user' ? (
                          <div key={t.id} className="flex justify-end">
                            <div className="mv-ai-user-bubble max-w-[85%] px-4 py-2.5 text-primary whitespace-pre-wrap break-words">
                              {t.content}
                            </div>
                          </div>
                        ) : (
                          <div key={t.id} className="space-y-2">
                            <div className="flex items-center gap-2 text-caption">
                              <span
                                aria-hidden="true"
                                className={`mv-ai-avatar shrink-0 ${
                                  isLastAssistantStreaming ? 'mv-ai-avatar-streaming' : ''
                                }`}
                              >
                                <Sparkles className="w-3 h-3" strokeWidth={1.75} />
                              </span>
                              <span className="font-semibold text-primary">
                                {t.model || selectedConv?.model || sessionModel || aiConfig?.model || 'AI'}
                              </span>
                              {!isLastAssistantStreaming &&
                                (t.usage?.totalTokens || (t.elapsedMs && t.elapsedMs > 0)) && (
                                  <span className="text-micro text-tertiary tabular-nums">
                                    {[
                                      t.elapsedMs && t.elapsedMs > 0
                                        ? `${(t.elapsedMs / 1000).toFixed(1)}s`
                                        : '',
                                      t.usage?.totalTokens
                                        ? `${t.usage.totalTokens.toLocaleString()} tok`
                                        : ''
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                )}
                            </div>
                            <div className="pl-7 space-y-2">
                              {t.toolTraces && t.toolTraces.length > 0 && (
                                <ul className="border-l border-hairline ml-1 pl-3 py-0.5 space-y-1 text-caption text-tertiary">
                                  {t.toolTraces.map((tr) => (
                                    <li key={tr.id} className="flex items-baseline gap-1.5 min-w-0">
                                      <span className="w-1.5 h-1.5 rounded-full bg-accent/70 shrink-0 translate-y-[-1px]" />
                                      <span className="break-words">{tr.summary}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {isLastAssistantStreaming && !t.content && !t.reasoning ? (
                                <span className="text-caption text-tertiary">正在思考…</span>
                              ) : (
                                <AiMarkdownRenderer
                                  text={t.content}
                                  reasoning={t.reasoning}
                                  thinkingMs={t.thinkingMs}
                                  streaming={isLastAssistantStreaming}
                                  onOpenHtmlAsOfflinePlugin={handleOpenHtmlAsOfflinePlugin}
                                  onCopySuccess={(msg) => onToast?.(msg, 'success')}
                                />
                              )}
                              {t.actionPlan && t.actionPlan.status !== 'dismissed' && (
                                <AiActionCard
                                  plan={t.actionPlan}
                                  onExecute={(plan) => handleExecuteActionPlan(t.id, plan)}
                                  onUndo={(plan) => handleUndoActionPlan(t.id, plan)}
                                  onDismiss={() => handleDismissActionPlan(t.id)}
                                  onOpenPlugin={(id) => onOpenPlugin(id)}
                                  onEditPlugin={(id) => onEditPlugin(id)}
                                />
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}

                    {chatError && (
                      <div className="mv-ai-error-card rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0 text-caption text-danger">
                          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                          <span className="truncate">{chatError}</span>
                        </div>
                        {lastFailedPrompt && (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<RotateCcw className="w-3 h-3" strokeWidth={1.75} />}
                            onClick={() => void handleSendChat(lastFailedPrompt)}
                          >
                            重试
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                </div>
              </div>

              <AiScrollToBottomPill
                visible={showScrollBottom}
                streaming={chatStreaming}
                onClick={() => snapToBottom(true)}
                className="relative z-10 h-0 -translate-y-9"
              />
              <AiHubChatComposer
                inputRef={chatInputRef}
                value={chatInput}
                placeholder={
                  !configured
                    ? '点击下方「配置模型」即可开始'
                    : selectedConv
                      ? `继续聊「${selectedConv.title}」…`
                      : '输入你的问题…'
                }
                streaming={chatStreaming}
                sendDisabled={waitingForConversation}
                configured={configured}
                aiConfig={aiConfig}
                sessionProfileId={sessionProfileId}
                sessionModel={sessionModel}
                reasoningEffort={reasoningEffort}
                pendingImage={pendingHubImage}
                onChange={setChatInput}
                onPickImage={handlePickHubImage}
                onRemoveImage={() => setPendingHubImage(null)}
                onGenerateImage={(payload) => void handleGenerateHubImage(payload)}
                onSend={() => void handleSendChat()}
                onStop={handleStopChat}
                onReasoningEffortChange={setReasoningEffort}
                onSelectProfileModel={(pid, model) => {
                  setSessionProfileId(pid)
                  setSessionModel(model ?? null)
                }}
                onSetAsDefault={(pid, model) => void handleSetDefaultModel(pid, model)}
                onOpenSettings={onOpenAiSettings}
              />
            </div>
            </div>
          </div>
        )}

        {tab === 'extensions' && (
          <div
            onScroll={handleTabScroll}
            className="mv-fade-in flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-canvas"
          >
            <div className="w-full px-6 py-5 space-y-4">
              {/* Installed Tools Card */}
              <section className="mv-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-headline font-semibold text-primary">已安装的工具</h2>
                    <span className="text-micro text-tertiary tabular-nums">
                      {aiExtensions.length} 个
                    </span>
                  </div>
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                    onClick={() => onOpenAiBuilder()}
                  >
                    制作工具
                  </Button>
                </div>

                {aiExtensions.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Wrench className="w-5 h-5" strokeWidth={1.75} />}
                    title="尚未安装自定义工具"
                    description="点击「制作工具」，把常用操作做成小工具。"
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {aiExtensions.map((rec) => (
                      <div
                        key={rec.manifest.id}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setExtCtxMenu({ rec, point: { x: e.clientX, y: e.clientY } })
                        }}
                        className="rounded-xl border border-hairline bg-window p-3.5 flex flex-col justify-between gap-3 hover:border-separator transition-colors"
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
                            <Button
                              size="xs"
                              variant="plain"
                              onClick={() => onEditPlugin(rec.manifest.id)}
                            >
                              编辑
                            </Button>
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
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="mv-card p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-footnote font-semibold text-primary">模型设置</h2>
                    <Button size="xs" variant="secondary" onClick={onOpenAiSettings}>
                      管理模型
                    </Button>
                  </div>

                  <div className="divide-y divide-hairline">
                    {(aiConfig?.profiles ?? []).length === 0 ? (
                      <div className="py-3 text-caption text-tertiary">尚未添加模型档案</div>
                    ) : (
                      (aiConfig?.profiles ?? []).map((p) => (
                        <div
                          key={p.id}
                          className="py-2.5 first:pt-0 flex items-center justify-between gap-2 text-caption"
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

                  <div className="pt-3 border-t border-hairline flex flex-wrap gap-x-3 gap-y-1.5 text-micro text-tertiary">
                    {TIER_META.map((tm) => {
                      const routed = aiConfig?.routing?.[tm.tier]
                      const prof = routed
                        ? (aiConfig?.profiles ?? []).find((p) => p.id === routed.profileId)
                        : null
                      const modelLabel =
                        routed?.model || prof?.model || (tm.tier === 'main' ? aiConfig?.model : '')
                      return (
                        <span key={tm.tier}>
                          {tm.label}：
                          <span className="text-secondary font-mono">{modelLabel || '默认'}</span>
                        </span>
                      )
                    })}
                  </div>
                </section>

                <section className="mv-card p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-footnote font-semibold text-primary">知识库索引与隐私</h2>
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
                              const run = async () => {
                                if (!indexStatus.enabled) {
                                  const updated = await window.api?.updateAiConfig?.({
                                    features: { semanticIndex: true }
                                  })
                                  if (updated) setAiConfig(updated)
                                }
                                const nextStatus = await window.api?.startAiIndex?.({ rebuild: false })
                                if (nextStatus) setIndexStatus(nextStatus)
                              }
                              void run().finally(() => setIndexBusy(false))
                            }}
                          >
                            {indexStatus.enabled ? '增量更新' : '启用索引'}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {indexStatus && (
                    <div className="px-3.5 py-2.5 rounded-lg bg-subtle/50 flex flex-wrap items-center justify-between gap-2 text-caption">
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

                  <div className="divide-y divide-hairline">
                    <label className="py-2.5 first:pt-0 flex items-center justify-between gap-3 cursor-pointer select-none">
                      <div>
                        <div className="text-caption font-medium text-primary">仅使用本地模型</div>
                        <div className="text-micro text-tertiary">只连接这台电脑或局域网中的模型</div>
                      </div>
                      <Switch
                        checked={Boolean(aiConfig?.features?.localOnly)}
                        ariaLabel="仅使用本地模型"
                        onChange={(v) => void handleTogglePrivacyFlag('localOnly', v)}
                      />
                    </label>
                    <label className="py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none">
                      <div>
                        <div className="text-caption font-medium text-primary">发送前自动脱敏</div>
                        <div className="text-micro text-tertiary">隐藏文本中识别到的密钥和密码</div>
                      </div>
                      <Switch
                        checked={aiConfig?.features?.redactSensitive !== false}
                        ariaLabel="发送前自动脱敏"
                        onChange={(v) => void handleTogglePrivacyFlag('redactSensitive', v)}
                      />
                    </label>
                    <label className="py-2.5 last:pb-0 flex items-center justify-between gap-3 cursor-pointer select-none">
                      <div>
                        <div className="text-caption font-medium text-primary">允许读写笔记</div>
                        <div className="text-micro text-tertiary">读取与修改笔记前先经确认</div>
                      </div>
                      <Switch
                        checked={Boolean(aiConfig?.features?.agentTools)}
                        ariaLabel="允许读写笔记"
                        onChange={(v) => void handleTogglePrivacyFlag('agentTools', v)}
                      />
                    </label>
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
                void copyTextToClipboard(convCtxMenu.item.title)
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
              label="继续编辑"
              onSelect={() => onEditPlugin(extCtxMenu.rec.manifest.id)}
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
}, (prev, next) => {
  if (!prev.active && !next.active) return true
  const keys = Object.keys(next) as Array<keyof AiHubPageProps>
  if (keys.length !== Object.keys(prev).length) return false
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (!Object.is(prev[k], next[k])) return false
  }
  return true
})
AiHubPage.displayName = 'AiHubPage'
