import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Braces,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  ExternalLink,
  History,
  ImagePlus,
  Maximize2,
  Minimize2,
  PanelLeft,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
  Wand2,
  X
} from 'lucide-react'
import type {
  AiChatMessage,
  AiConfig,
  AiContentPart,
  AiExtensionSnapshot,
  AiModelTier,
  AiReasoningEffort,
  InstalledPluginRecord,
  PluginCategory,
  PluginIconName,
  PluginManifest
} from '@shared/types'
import {
  AI_EXTENSION_BUILDER_SYSTEM_PROMPT,
  AI_EXTENSION_STARTERS,
  MARKVAULT_EXTENSION_SDK_DOCS,
  parseAiGeneratedExtension,
  renderAiPluginPrompt,
  stitchAiBuilderContinuation,
  type AiGeneratedExtensionDraft
} from '@shared/ai/aiPluginRuntime'
import {
  useOfflineAppBridge,
  type OfflineAppRuntimeError,
  type OfflineSdkCapabilityConsentKind
} from '../../hooks/useOfflineAppBridge'
import { useStickyChatScroll } from '../../hooks/useStickyChatScroll'
import { extractBuilderTrace } from '../../services/ai/aiBuilderTrace'
import {
  MAX_BUILDER_THREADS,
  loadBuilderThreads,
  readLastBuilderThreadId,
  saveBuilderThreads,
  sortBuilderThreads,
  writeLastBuilderThreadId,
  type BuilderGoalMode,
  type BuilderThread,
  type BuilderTurn
} from '../../services/ai/aiBuilderThreads'
import { aiClient, isAiConfigured, type RunningAiStreamHandle } from '../../services/ai/aiClient'
import {
  checkPluginDraft,
  generatePluginSample,
  pluginRepairPrompt,
  type PluginCheckReport
} from '../../services/ai/pluginSelfCheck'
import { copyTextToClipboard } from '../../utils/clipboardWrite'
import { executeSandboxedScriptPlugin } from '../../utils/pluginRuntime'
import {
  Button,
  DropdownSelect,
  formatShortcut,
  IconButton,
  MenuItem,
  MenuSeparator,
  Popover,
  PortalMenu,
  SegmentedControl,
  Switch,
  TextField,
  useConfirm
} from '../../ui'
import { AiBuilderAgentTrace } from './AiBuilderAgentTrace'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { AiModelSwitcher } from './AiModelSwitcher'
import { AiPluginThreadRail, type AiPluginThreadRailItem } from './AiPluginThreadRail'
import { AiScrollToBottomPill } from './AiScrollToBottomPill'
import { PluginIcon } from '../PluginIcon'
import { SplitPane } from '../workbench/SplitPane'

interface PendingBuilderImage {
  id: string
  previewUrl: string
  part: Extract<AiContentPart, { type: 'image' }>
  width: number
  height: number
  sizeKb: number
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

interface AiPluginBuilderPanelProps {
  editingManifest?: PluginManifest | null
  editingHtmlSource?: string | null
  initialThreadId?: string | null
  onConsumeInitialThreadId?: () => void
  installedPlugins?: InstalledPluginRecord[]
  onSelectExistingPlugin?: (manifest: PluginManifest) => void
  onExportPlugin?: (pluginId: string) => void | Promise<void>
  onClearEditing?: () => void
  onSwitchManualMode?: (mode: 'transform' | 'web-tool' | 'local-html') => void
  onInstallManifest: (manifest: PluginManifest) => Promise<boolean | void>
  onInstallAiHtmlApp?: (manifest: PluginManifest, htmlSource: string) => Promise<boolean | void>
  onOpenPlugin: (pluginId: string) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const ICON_OPTIONS: Array<{ value: PluginIconName; label: string }> = [
  { value: 'braces', label: 'JSON / 代码' },
  { value: 'database', label: 'SQL / 数据' },
  { value: 'table', label: '表格 / CSV' },
  { value: 'clock', label: '时间 / 计时' },
  { value: 'wallet', label: '计算 / 财务' },
  { value: 'code', label: '开发工具' },
  { value: 'sparkles', label: 'AI 智能' },
  { value: 'wand', label: '文本处理' },
  { value: 'file-text', label: '文档审查' },
  { value: 'quote', label: '沟通写作' },
  { value: 'layout-grid', label: '工作台' },
  { value: 'hash', label: '脚本哈希' }
]

const CATEGORY_OPTIONS: Array<{ value: PluginCategory; label: string }> = [
  { value: 'developer', label: '开发' },
  { value: 'data', label: '数据' },
  { value: 'text', label: '文本' },
  { value: 'format', label: '效率' }
]

const TIER_OPTIONS: Array<{ value: AiModelTier; label: string }> = [
  { value: 'main', label: '主力模型' },
  { value: 'fast', label: '快速模型' },
  { value: 'reasoning', label: '深度推理' }
]

function stripCodeFencesForChatDisplay(raw: string): string {
  const cleaned = raw
    // Strip all closed fenced code blocks
    .replace(/```[^\n]*\n[\s\S]*?```/g, '')
    // Strip any trailing unclosed fenced code block (during streaming or truncation!)
    .replace(/```[^\n]*[\s\S]*$/g, '')
    // Strip bare HTML documents that escaped without fences
    .replace(/(?:<!doctype\s+html|<html\b)[\s\S]*$/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return cleaned
}

function formatBuilderThreadAsMarkdown(threadTitle: string, threadTurns: BuilderTurn[]): string {
  const header = `# AI 造插件工坊 · ${threadTitle || '对话记录'}`
  if (threadTurns.length === 0) return header
  const sections = threadTurns.map((t) =>
    `${t.role === 'user' ? '## 需求' : '## 响应'}\n\n${t.rawContent || t.text}`
  )
  return `${header}\n\n${sections.join('\n\n---\n\n')}\n`
}

function downloadBuilderMarkdownFile(filename: string, content: string): void {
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

function buildDraftFromExisting(
  manifest: PluginManifest,
  htmlSource?: string | null
): AiGeneratedExtensionDraft | null {
  if (manifest.kind === 'web-tool' && manifest.aiAppGenerated && htmlSource) {
    return {
      extensionKind: 'html-app',
      manifest,
      htmlSource,
      summary: manifest.description || manifest.name
    }
  }
  if (manifest.kind === 'ai-tool' && manifest.aiConfig) {
    return {
      extensionKind: 'ai-tool',
      manifest,
      summary: manifest.description || manifest.name
    }
  }
  if (manifest.kind === 'script' && manifest.scriptCode) {
    return {
      extensionKind: 'script',
      manifest,
      summary: manifest.description || manifest.name
    }
  }
  return null
}

export const AiPluginBuilderPanel: React.FC<AiPluginBuilderPanelProps> = ({
  editingManifest,
  editingHtmlSource,
  initialThreadId,
  onConsumeInitialThreadId,
  installedPlugins = [],
  onSelectExistingPlugin,
  onExportPlugin,
  onClearEditing,
  onSwitchManualMode,
  onInstallManifest,
  onInstallAiHtmlApp,
  onOpenPlugin,
  onToast
}) => {
  const confirm = useConfirm()
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [sessionModel, setSessionModel] = useState<{ profileId: string; model: string } | null>(null)
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>('auto')
  const [initialBootstrap] = useState(() => {
    const threads = loadBuilderThreads()
    const preferredId = initialThreadId || (!editingManifest ? readLastBuilderThreadId() : null)
    const restored = preferredId ? threads.find((t) => t.id === preferredId) ?? null : null
    return { threads, restored }
  })

  const [goalMode, setGoalMode] = useState<BuilderGoalMode>(
    () => initialBootstrap.restored?.mode ?? 'offline'
  )
  const [turns, setTurns] = useState<BuilderTurn[]>(() => initialBootstrap.restored?.turns ?? [])
  const [composer, setComposer] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingPreviewText, setStreamingPreviewText] = useState('')
  const [streamingRaw, setStreamingRaw] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [streamingThinkingMs, setStreamingThinkingMs] = useState(0)
  const [streamStartedAt, setStreamStartedAt] = useState<number | null>(null)
  const [continuationHop, setContinuationHop] = useState(0)
  const [builderError, setBuilderError] = useState('')
  const [pendingImages, setPendingImages] = useState<PendingBuilderImage[]>([])
  const [turnCtxMenu, setTurnCtxMenu] = useState<{
    turn: BuilderTurn
    selectedText: string
    point: { x: number; y: number }
  } | null>(null)

  const [draft, setDraft] = useState<AiGeneratedExtensionDraft | null>(() =>
    editingManifest
      ? buildDraftFromExisting(editingManifest, editingHtmlSource)
      : initialBootstrap.restored?.draft ?? null
  )
  const [builderThreads, setBuilderThreads] = useState<BuilderThread[]>(
    () => initialBootstrap.threads
  )
  const [activeThreadId, setActiveThreadId] = useState<string>(
    () =>
      initialBootstrap.restored?.id ??
      `bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  )
  const [showThreadRail, setShowThreadRail] = useState(false)
  const [previewExpanded, setPreviewExpanded] = useState(false)
  const [previewTab, setPreviewTab] = useState<'try' | 'config'>('try')
  const [runtimeErrors, setRuntimeErrors] = useState<OfflineAppRuntimeError[]>([])
  const [installing, setInstalling] = useState(false)
  const [installedId, setInstalledId] = useState<string | null>(null)
  const [copiedSource, setCopiedSource] = useState(false)

  const [manualMenuOpen, setManualMenuOpen] = useState(false)
  const [manualMenuAnchor, setManualMenuAnchor] = useState<HTMLElement | null>(null)
  const [snapshots, setSnapshots] = useState<AiExtensionSnapshot[]>([])
  const [snapshotsOpen, setSnapshotsOpen] = useState(false)
  const [snapshotsAnchor, setSnapshotsAnchor] = useState<HTMLElement | null>(null)
  const [restoringSnapId, setRestoringSnapId] = useState<string | null>(null)
  const [sdkDocsOpen, setSdkDocsOpen] = useState(false)

  // Live preview / test state
  const [testInput, setTestInput] = useState('')
  const [testFields, setTestFields] = useState<Record<string, string | boolean>>({})
  const [testOutput, setTestOutput] = useState('')
  const [copiedTestOutput, setCopiedTestOutput] = useState(false)
  const [testRunning, setTestRunning] = useState(false)
  const [testError, setTestError] = useState('')
  const [checking, setChecking] = useState(false)
  const [checkReport, setCheckReport] = useState<PluginCheckReport | null>(null)
  const checkRef = useRef<AbortController | null>(null)
  const [iframeRefreshKey, setIframeRefreshKey] = useState(0)
  const [previewFrameUrl, setPreviewFrameUrl] = useState('')

  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const testStreamRef = useRef<RunningAiStreamHandle | null>(null)
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const chatContentRef = useRef<HTMLDivElement | null>(null)
  const {
    showScrollBottom,
    handleScroll: handleChatScroll,
    snapToBottom: snapChatToBottom,
    stickRef: isNearBottomRef
  } = useStickyChatScroll({
    scrollRef: chatScrollRef,
    contentRef: chatContentRef,
    active: streaming,
    viewportKey: `${activeThreadId}:${previewExpanded && Boolean(draft)}`
  })
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const reasoningStartRef = useRef<number | null>(null)
  const streamStartRef = useRef<number | null>(null)
  const lastRawFlushRef = useRef<number>(0)
  const lastReasonFlushRef = useRef<number>(0)
  const lastTestFlushRef = useRef<number>(0)
  const lastEditSigRef = useRef<string | null>(null)
  const threadDirtyRef = useRef(false)
  const themeRef = useRef<'light' | 'dark'>('light')
  const pasteShortcut = formatShortcut('Mod+V')

  const configured = isAiConfigured(aiConfig)

  const handlePreviewAiConsent = useCallback(
    async (name: string, promptPreview: string) =>
      confirm({
        title: '允许预览中的扩展调用内置 AI？',
        message: `扩展「${name}」请求调用当前配置的 AI 模型：\n\n「${promptPreview}」`,
        confirmText: '允许调用',
        cancelText: '拒绝'
      }),
    [confirm]
  )

  const handlePreviewCapabilityConsent = useCallback(
    async (kind: OfflineSdkCapabilityConsentKind, name: string, detail?: string) => {
      if (kind === 'clipboardImage') {
        return confirm({
          title: '允许预览中的扩展读取剪贴板图片？',
          message: `预览扩展「${name}」请求读取剪贴板图片，是否授权？`,
          confirmText: '允许读取',
          cancelText: '拒绝'
        })
      }
      return confirm({
        title: '确认预览扩展将本机数据发往远端 AI？',
        message: `预览扩展「${name}」在本会话中曾读取本机目录或截图，现请求调用远端 AI：\n\n${detail || ''}`,
        confirmText: '本次允许',
        cancelText: '拦截'
      })
    },
    [confirm]
  )

  const handlePreviewRuntimeError = useCallback((err: OfflineAppRuntimeError) => {
    setRuntimeErrors((prev) => {
      if (prev.some((item) => item.message === err.message && item.line === err.line)) {
        return prev
      }
      return [...prev.slice(-4), err]
    })
  }, [])

  const { theme } = useOfflineAppBridge(previewIframeRef, {
    pluginId: draft?.manifest.id ?? 'preview-draft',
    pluginName: draft?.manifest.name,
    onRequestAiConsent: handlePreviewAiConsent,
    onRequestCapabilityConsent: handlePreviewCapabilityConsent,
    onRuntimeError: handlePreviewRuntimeError,
    onToast
  })
  themeRef.current = theme

  const refreshSnapshots = useCallback(async (targetId: string | null | undefined) => {
    const id = targetId?.trim()
    if (!id || !window.api?.listAiExtensionSnapshots) {
      setSnapshots([])
      return
    }
    try {
      const list = await window.api.listAiExtensionSnapshots(id)
      setSnapshots(Array.isArray(list) ? list : [])
    } catch {
      setSnapshots([])
    }
  }, [])

  useEffect(() => {
    const activeTargetId = editingManifest?.id || installedId || null
    void refreshSnapshots(activeTargetId)
  }, [editingManifest?.id, installedId, refreshSnapshots])

  useEffect(() => {
    let alive = true
    void window.api?.getAiConfig?.().then((cfg) => {
      if (alive) setAiConfig(cfg)
    })
    const unsub = window.api?.onAiConfigChanged?.((cfg) => {
      if (alive) setAiConfig(cfg)
    })
    return () => {
      alive = false
      unsub?.()
    }
  }, [])

  // Hydrate when opening "AI 升级 / AI 对话改造" on an installed plugin
  useEffect(() => {
    if (!editingManifest) {
      lastEditSigRef.current = null
      return
    }
    const sig = `${editingManifest.id}:${editingHtmlSource?.length ?? 0}`
    if (lastEditSigRef.current === sig) return
    lastEditSigRef.current = sig
    const loaded = buildDraftFromExisting(editingManifest, editingHtmlSource)
    if (loaded) {
      threadDirtyRef.current = false
      const latestThreads = loadBuilderThreads()
      setBuilderThreads(latestThreads)
      const existingThread = latestThreads.find(
        (t) => t.draft?.manifest.id === editingManifest.id && t.turns.length > 0
      )
      setDraft(loaded)
      setGoalMode(loaded.extensionKind === 'ai-tool' ? 'ai' : 'offline')
      setPreviewTab('try')
      setInstalledId(null)
      if (existingThread) {
        setActiveThreadId(existingThread.id)
        setTurns(existingThread.turns)
        writeLastBuilderThreadId(existingThread.id)
      } else {
        setTurns([
          {
            id: `edit-init-${Date.now()}`,
            role: 'assistant',
            text: `已载入「${editingManifest.name}」。直接说出你想增加的功能或调整的界面细节，我会保留现有能力并在右侧实时更新预览。`,
            rawContent: '',
            parsedDraft: loaded
          }
        ])
      }
    }
  }, [editingHtmlSource, editingManifest])

  useEffect(() => {
    if (!initialThreadId) return
    const latestThreads = loadBuilderThreads()
    setBuilderThreads(latestThreads)
    const thread = latestThreads.find((t) => t.id === initialThreadId)
    if (thread) {
      threadDirtyRef.current = false
      onClearEditing?.()
      setActiveThreadId(thread.id)
      setGoalMode(thread.mode)
      setTurns(thread.turns)
      setDraft(thread.draft)
      setBuilderError('')
      setInstalledId(null)
      setPendingImages([])
      setPreviewTab('try')
      writeLastBuilderThreadId(thread.id)
    }
    onConsumeInitialThreadId?.()
  }, [initialThreadId, onClearEditing, onConsumeInitialThreadId])

  useEffect(() => {
    setCheckReport(null)
    setChecking(false)
    setRuntimeErrors([])
    if (!draft) {
      setPreviewExpanded(false)
      return
    }
    setTestInput(draft.manifest.sampleInput ?? '')
    const initFields: Record<string, string | boolean> = {}
    for (const f of draft.manifest.aiConfig?.fields ?? []) {
      initFields[f.id] =
        f.type === 'toggle' ? f.defaultValue === 'true' : f.defaultValue ?? f.options?.[0] ?? ''
    }
    setTestFields(initFields)
    setTestOutput('')
    setTestError('')
    setIframeRefreshKey((k) => k + 1)
    return () => {
      checkRef.current?.abort()
      checkRef.current = null
    }
  }, [draft])

  const hasStreamingReasoning = Boolean(streamingReasoning)
  useEffect(() => {
    if (!streaming || !hasStreamingReasoning) return
    if (!reasoningStartRef.current) reasoningStartRef.current = Date.now()
    const timer = window.setInterval(() => {
      if (reasoningStartRef.current) {
        setStreamingThinkingMs(Date.now() - reasoningStartRef.current)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [streaming, hasStreamingReasoning])

  useEffect(() => {
    if (!isNearBottomRef.current) return
    snapChatToBottom(false)
  }, [isNearBottomRef, snapChatToBottom, turns.length])

  const handleScrollChatToBottom = useCallback(() => {
    snapChatToBottom(true)
  }, [snapChatToBottom])

  useEffect(() => {
    return () => {
      streamRef.current?.abort()
      testStreamRef.current?.abort()
    }
  }, [])

  const stopBuilderStream = useCallback(() => {
    streamRef.current?.abort()
    streamRef.current = null
    reasoningStartRef.current = null
    streamStartRef.current = null
    setStreaming(false)
    setStreamingPreviewText('')
    setStreamingRaw('')
    setStreamingReasoning('')
    setStreamingThinkingMs(0)
    setStreamStartedAt(null)
    setContinuationHop(0)
  }, [])

  const runBuilderStreamPipeline = useCallback(
    (
      baseMessages: AiChatMessage[],
      initialAccumulated: string,
      hop: number,
      currentDraftSnapshot: AiGeneratedExtensionDraft | null,
      replaceTurnId?: string
    ) => {
      let chunkAcc = ''
      let reasonAcc = ''
      setContinuationHop(hop)
      streamRef.current = aiClient.runStream({
        capability: 'plugin.ai-builder',
        tier: 'main',
        profileId: sessionModel?.profileId,
        model: sessionModel?.model,
        messages: baseMessages,
        temperature: 0.3,
        maxOutputTokens: 16384,
        reasoningEffort,
        handlers: {
          onDelta: (delta) => {
            chunkAcc += delta
            const now = Date.now()
            if (now - lastRawFlushRef.current >= 75) {
              lastRawFlushRef.current = now
              const merged = initialAccumulated
                ? stitchAiBuilderContinuation(initialAccumulated, chunkAcc)
                : chunkAcc
              setStreamingPreviewText(stripCodeFencesForChatDisplay(merged))
              setStreamingRaw(merged)
            }
          },
          onReasoning: (rDelta) => {
            if (!reasoningStartRef.current) reasoningStartRef.current = Date.now()
            reasonAcc += rDelta
            const now = Date.now()
            if (now - lastReasonFlushRef.current >= 75) {
              lastReasonFlushRef.current = now
              setStreamingReasoning(reasonAcc)
            }
          },
          onDone: ({ fullText, fullReasoning, elapsedMs }) => {
            const finalChunk = (fullText || chunkAcc).trim()
            const full = initialAccumulated
              ? stitchAiBuilderContinuation(initialAccumulated, finalChunk)
              : finalChunk
            const finalReasoning = (fullReasoning || reasonAcc).trim() || undefined
            const computedThinkingMs = reasoningStartRef.current
              ? Math.max(200, Date.now() - reasoningStartRef.current)
              : elapsedMs
            const computedElapsedMs = streamStartRef.current
              ? Math.max(200, Date.now() - streamStartRef.current)
              : elapsedMs
            reasoningStartRef.current = null
            streamStartRef.current = null

            const parsed = parseAiGeneratedExtension(full, {
              preserveId: editingManifest?.id || currentDraftSnapshot?.manifest.id,
              existingDraft: currentDraftSnapshot
            })

            // Automatically seamlessly continue up to 2 times if long HTML got truncated mid-stream!
            if (!parsed.ok && parsed.truncated && hop < 2 && finalChunk.length > 40) {
              const tail = full.slice(-600)
              const contMessages: AiChatMessage[] = [
                ...baseMessages,
                { role: 'assistant', content: finalChunk },
                {
                  role: 'user',
                  content: `上次代码在以下位置被截断，请紧接最后一个字符原样续写剩余 HTML 直到 </html> 和闭合 \`\`\`，禁止重复前文或添加解释：\n\n${tail}`
                }
              ]
              runBuilderStreamPipeline(
                contMessages,
                full,
                hop + 1,
                currentDraftSnapshot,
                replaceTurnId
              )
              return
            }

            const humanText = stripCodeFencesForChatDisplay(full)
            const assistantTurn: BuilderTurn = {
              id: replaceTurnId || `a-${Date.now()}`,
              role: 'assistant',
              text:
                humanText ||
                (parsed.ok
                  ? `已更新「${parsed.draft.manifest.name}」，可直接在右侧体验。`
                  : '代码生成未完整闭合。'),
              rawContent: full,
              reasoning: finalReasoning,
              thinkingMs: finalReasoning ? computedThinkingMs : undefined,
              elapsedMs: computedElapsedMs,
              parsedDraft: parsed.ok ? parsed.draft : undefined,
              parseError: parsed.ok ? undefined : parsed.error,
              truncated: !parsed.ok ? parsed.truncated : false
            }
            threadDirtyRef.current = true
            setTurns((prev) =>
              replaceTurnId
                ? prev.map((t) => (t.id === replaceTurnId ? assistantTurn : t))
                : [...prev, assistantTurn]
            )
            if (parsed.ok) {
              setDraft(parsed.draft)
              setPreviewTab('try')
              setBuilderError('')
              onToast?.(`已更新「${parsed.draft.manifest.name}」，可在右侧直接体验`, 'success')
            } else {
              // Error is already cleanly shown inside the assistant bubble — never duplicate!
              setBuilderError('')
            }
            setStreaming(false)
            setStreamingPreviewText('')
            setStreamingRaw('')
            setStreamingReasoning('')
            setStreamingThinkingMs(0)
            setStreamStartedAt(null)
            setContinuationHop(0)
            streamRef.current = null
          },
          onError: (err) => {
            reasoningStartRef.current = null
            streamStartRef.current = null
            setBuilderError(err || '生成失败，请检查模型连接后重试')
            setStreaming(false)
            setStreamingPreviewText('')
            setStreamingRaw('')
            setStreamingReasoning('')
            setStreamingThinkingMs(0)
            setStreamStartedAt(null)
            setContinuationHop(0)
            streamRef.current = null
          }
        }
      })
    },
    [editingManifest?.id, onToast, reasoningEffort, sessionModel]
  )

  const handleContinueTruncatedTurn = useCallback(
    (turn: BuilderTurn) => {
      if (streaming || !turn.rawContent) return
      setBuilderError('')
      const now = Date.now()
      streamStartRef.current = now
      lastRawFlushRef.current = 0
      setStreaming(true)
      setStreamingPreviewText(turn.text)
      setStreamingRaw(turn.rawContent)
      setStreamStartedAt(now)
      const tail = turn.rawContent.slice(-700)
      const messages: AiChatMessage[] = [
        { role: 'system', content: AI_EXTENSION_BUILDER_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `上次生成的 AI 扩展插件 HTML 代码在以下位置被截断，请紧接最后一个字符原样续写剩余代码直到 </html> 和闭合 \`\`\`，禁止重复前文：\n\n${tail}`
        }
      ]
      runBuilderStreamPipeline(messages, turn.rawContent, 1, draft, turn.id)
    },
    [draft, runBuilderStreamPipeline, streaming]
  )

  const handleFilesToImages = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
      if (list.length === 0) return
      const slotsLeft = 2 - pendingImages.length
      if (slotsLeft <= 0) {
        onToast?.('最多附加 2 张参考截图', 'info')
        return
      }
      const nextImages: PendingBuilderImage[] = []
      for (const file of list.slice(0, slotsLeft)) {
        try {
          const dataUrl = await readBlobAsDataUrl(file)
          if (!dataUrl) continue
          const prepared = await aiClient.prepareVisionImagePart(dataUrl)
          nextImages.push({
            id: `bimg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            previewUrl: dataUrl,
            ...prepared
          })
        } catch (err) {
          onToast?.(err instanceof Error ? err.message : '参考截图读取失败', 'error')
        }
      }
      if (nextImages.length > 0) {
        setPendingImages((prev) => [...prev, ...nextImages].slice(0, 2))
        onToast?.(`已添加 ${nextImages.length} 张参考截图`, 'info')
      }
    },
    [onToast, pendingImages.length]
  )

  const handleComposerPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items
      if (!items) return
      const files: File[] = []
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile()
          if (f) files.push(f)
        }
      }
      if (files.length > 0) {
        e.preventDefault()
        void handleFilesToImages(files)
      }
    },
    [handleFilesToImages]
  )

  const handleLoadActiveNoteContext = useCallback(async () => {
    try {
      const note = await window.api?.getActiveNoteForPluginSdk?.()
      if (!note) {
        onToast?.('当前没有打开的可读取笔记（加密笔记已自动排除）', 'info')
        return
      }
      const snippet = `参考当前笔记《${note.title}》：\n${note.contentMd.slice(0, 1800)}`
      setComposer((prev) => (prev.trim() ? `${prev.trim()}\n\n${snippet}` : snippet))
      onToast?.(`已载入笔记《${note.title}》作为需求参考`, 'success')
    } catch {
      onToast?.('读取当前笔记失败', 'error')
    }
  }, [onToast])

  const sendMessage = useCallback(
    (rawText: string, explicitMode?: BuilderGoalMode | 'repair') => {
      const hasImages = pendingImages.length > 0
      const prompt = rawText.trim() || (hasImages ? '请参考附带截图的界面布局和交互风格，制作一个同款 MarkVault 扩展插件。' : '')
      if (!prompt || streaming) return
      if (!configured) {
        setBuilderError('尚未配置 AI 模型，请先前往主窗口「设置 → AI 模型」接入云端模型或本机服务。')
        onToast?.('请先在设置中配置 AI 模型', 'info')
        return
      }

      const mode = explicitMode ?? goalMode
      const imagesForSend = mode === 'repair' ? [] : pendingImages.map((img) => img.part)
      setBuilderError('')
      setInstalledId(null)
      if (mode !== 'repair') {
        setComposer('')
        if (imagesForSend.length > 0) setPendingImages([])
      }
      const startedAt = Date.now()
      streamStartRef.current = startedAt
      lastRawFlushRef.current = 0
      setStreaming(true)
      setStreamingPreviewText('')
      setStreamingRaw('')
      setStreamingReasoning('')
      setStreamingThinkingMs(0)
      setStreamStartedAt(startedAt)
      setContinuationHop(0)
      reasoningStartRef.current = null

      const userTurn: BuilderTurn = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: prompt,
        rawContent: prompt,
        imageCount: imagesForSend.length > 0 ? imagesForSend.length : undefined
      }
      const nextTurns = [...turns, userTurn]
      threadDirtyRef.current = true
      setTurns(nextTurns)
      snapChatToBottom(false)

      const baseSystemPrompt =
        mode === 'repair' && draft?.extensionKind === 'script'
          ? '你是 MarkVault 脚本维护助手。仅修复沙箱内的文本处理脚本，输出完整的 kind 为 script 的 JSON，不访问外部服务。'
          : AI_EXTENSION_BUILDER_SYSTEM_PROMPT

      let mergedSystemPrompt = baseSystemPrompt
      let repairDraftSnapshot = ''

      if (draft) {
        const snapshotMeta = JSON.stringify(
          {
            kind: draft.extensionKind,
            id: draft.manifest.id,
            name: draft.manifest.name,
            shortName: draft.manifest.shortName,
            description: draft.manifest.description,
            icon: draft.manifest.icon,
            category: draft.manifest.category,
            sampleInput: draft.manifest.sampleInput,
            ...(draft.manifest.aiConfig ? { aiConfig: draft.manifest.aiConfig } : {}),
            ...(draft.manifest.scriptCode ? { scriptCode: draft.manifest.scriptCode } : {})
          },
          null,
          2
        )
        const htmlBlock = draft.htmlSource
          ? `\n\n当前扩展 HTML 源码：\n\`\`\`html\n${draft.htmlSource.slice(0, 64000)}\n\`\`\``
          : ''
        const snapshot = `\`\`\`json\n${snapshotMeta}\n\`\`\`${htmlBlock}`
        if (mode === 'repair') {
          repairDraftSnapshot = `待修复的插件草稿：\n${snapshot}`
        } else {
          // Keep a single merged system message so every OpenAI-compatible proxy preserves draft context reliably
          mergedSystemPrompt = `${baseSystemPrompt}\n\n---\n### 当前已有 AI 扩展草稿（请在此基础上按用户的新要求升级优化，保留有效功能并确保完整闭合 \`</html>\`）\n${snapshot}`
        }
      }

      const messages: AiChatMessage[] = [{ role: 'system', content: mergedSystemPrompt }]

      if (mode === 'repair') {
        const combinedRepairPrompt = repairDraftSnapshot
          ? `${repairDraftSnapshot}\n\n${userTurn.rawContent}`
          : userTurn.rawContent
        messages.push({ role: 'user', content: combinedRepairPrompt })
      } else {
        const recent = nextTurns.slice(-6)
        for (let i = 0; i < recent.length; i++) {
          const t = recent[i]
          if (!t.rawContent) continue
          if (i === recent.length - 1 && t.role === 'user') {
            const modeHint =
              mode === 'offline'
                ? '\n\n（请生成 kind: "html-app" 的本地交互工具扩展：优先复用内置 .mv-* 设计原语与 .mv-segmented/.mv-tabs，统一克制的主色层级，预填真实示例并即时交互反馈，接入 window.MarkVault.copy / insertToNote，确保代码完整闭合到 </html>。）'
                : '\n\n（请生成 kind: "ai-tool" 的 AI 助手扩展，包含实用参数表单 fields、高质量 systemPrompt 与 promptTemplate。）'
            const finalText = `${t.rawContent}${modeHint}`
            messages.push({
              role: 'user',
              content:
                imagesForSend.length > 0
                  ? [{ type: 'text', text: finalText }, ...imagesForSend]
                  : finalText
            })
          } else {
            messages.push({
              role: t.role,
              content: t.role === 'assistant' ? t.text : t.rawContent
            })
          }
        }
      }

      runBuilderStreamPipeline(messages, '', 0, draft)
    },
    [configured, draft, goalMode, onToast, pendingImages, runBuilderStreamPipeline, snapChatToBottom, streaming, turns]
  )

  const handleRepairRuntimeErrors = useCallback(() => {
    if (!draft || runtimeErrors.length === 0 || streaming) return
    const summary = runtimeErrors
      .map((err, i) => `${i + 1}. [${err.kind}]${err.line ? ` 第 ${err.line} 行` : ''} ${err.message}`)
      .join('\n')
    setPreviewExpanded(false)
    sendMessage(
      `右侧实时预览中发生了以下脚本运行时错误，请定位原因并修复，同时保留现有所有功能与界面排版，输出完整闭合的元数据 JSON 与 HTML：\n\n${summary}`,
      'repair'
    )
  }, [draft, runtimeErrors, sendMessage, streaming])

  const handleSelfCheck = async () => {
    if (!draft || checkRef.current || streaming || testRunning) return
    const controller = new AbortController()
    checkRef.current = controller
    setChecking(true)
    setCheckReport(null)
    try {
      const report = await checkPluginDraft(draft, controller.signal)
      if (!controller.signal.aborted) setCheckReport(report)
    } catch (err) {
      if (!controller.signal.aborted) {
        onToast?.(err instanceof Error ? err.message : '无法完成本地自检', 'error')
      }
    } finally {
      if (checkRef.current === controller) {
        checkRef.current = null
        setChecking(false)
      }
    }
  }

  const handleFillSample = () => {
    if (!draft) return
    const sample = generatePluginSample(draft)
    setTestInput(sample.input)
    setTestFields(sample.fields)
    setTestOutput('')
    setTestError('')
  }

  const handleRunTestBench = useCallback(async () => {
    if (!draft) return
    setTestError('')
    if (draft.extensionKind === 'script') {
      setTestRunning(true)
      try {
        const res = await executeSandboxedScriptPlugin(draft.manifest.scriptCode ?? '', testInput)
        if (res.ok) setTestOutput(res.output)
        else setTestError(res.error || '执行失败')
      } catch (err) {
        setTestError(err instanceof Error ? err.message : String(err))
      } finally {
        setTestRunning(false)
      }
      return
    }

    if (draft.extensionKind === 'ai-tool' && draft.manifest.aiConfig) {
      if (!configured) {
        setTestError('尚未配置 AI 模型，无法试跑。')
        return
      }
      testStreamRef.current?.abort()
      setTestRunning(true)
      setTestOutput('')
      const rendered = renderAiPluginPrompt(draft.manifest.aiConfig, testInput, testFields)
      let acc = ''
      testStreamRef.current = aiClient.runStream({
        capability: 'plugin.ai-builder-test',
        tier: draft.manifest.aiConfig.tier ?? 'main',
        profileId: sessionModel?.profileId,
        model: sessionModel?.model,
        messages: [
          { role: 'system', content: rendered.systemPrompt },
          { role: 'user', content: rendered.userPrompt }
        ],
        handlers: {
          onDelta: (delta) => {
            acc += delta
            const now = Date.now()
            if (now - lastTestFlushRef.current >= 60) {
              lastTestFlushRef.current = now
              setTestOutput(acc)
            }
          },
          onDone: ({ fullText }) => {
            setTestOutput((fullText || acc).trim())
            setTestRunning(false)
            testStreamRef.current = null
          },
          onError: (err) => {
            setTestError(err || '试跑失败')
            setTestRunning(false)
            testStreamRef.current = null
          }
        }
      })
    }
  }, [configured, draft, sessionModel, testFields, testInput])

  const handleInstallDraft = useCallback(
    async (openAfter: boolean) => {
      if (!draft || installing) return
      setInstalling(true)
      try {
        let ok = false
        if (draft.extensionKind === 'html-app') {
          if (!draft.htmlSource?.trim()) {
            onToast?.('扩展源码为空，无法安装', 'error')
            return
          }
          if (onInstallAiHtmlApp) {
            ok = (await onInstallAiHtmlApp(draft.manifest, draft.htmlSource)) !== false
          } else {
            const res = await window.api.installAiHtmlAppPlugin({
              manifest: draft.manifest,
              htmlSource: draft.htmlSource
            })
            ok = Boolean(res?.installed)
          }
        } else {
          ok = (await onInstallManifest(draft.manifest)) !== false
        }
        if (ok) {
          setInstalledId(draft.manifest.id)
          void refreshSnapshots(draft.manifest.id)
          if (openAfter) {
            onOpenPlugin(draft.manifest.id)
          }
        }
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '安装插件失败', 'error')
      } finally {
        setInstalling(false)
      }
    },
    [draft, installing, onInstallAiHtmlApp, onInstallManifest, onOpenPlugin, onToast, refreshSnapshots]
  )

  const handleRestoreSnapshot = useCallback(
    async (snap: AiExtensionSnapshot) => {
      const targetId = editingManifest?.id || installedId || draft?.manifest.id
      if (!targetId || !window.api?.restoreAiExtensionSnapshot || restoringSnapId) return
      setRestoringSnapId(snap.id)
      try {
        const res = await window.api.restoreAiExtensionSnapshot(targetId, snap.id)
        const restored = buildDraftFromExisting(res.installed.manifest, res.htmlSource)
        if (restored) {
          threadDirtyRef.current = true
          setDraft(restored)
        }
        setInstalledId(res.installed.manifest.id)
        setSnapshotsOpen(false)
        await refreshSnapshots(res.installed.manifest.id)
        onToast?.(`已回退到「${snap.manifest.name} · v${snap.version}」`, 'success')
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '回退历史版本失败', 'error')
      } finally {
        setRestoringSnapId(null)
      }
    },
    [draft?.manifest.id, editingManifest?.id, installedId, onToast, refreshSnapshots, restoringSnapId]
  )

  const handleResetBuilder = () => {
    stopBuilderStream()
    testStreamRef.current?.abort()
    threadDirtyRef.current = false
    writeLastBuilderThreadId(null)
    setTurns([])
    setDraft(null)
    setBuilderError('')
    setInstalledId(null)
    setComposer('')
    setPendingImages([])
    setActiveThreadId(`bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`)
    onClearEditing?.()
  }

  // Persist completed studio conversations so users can jump between ongoing extension builds
  useEffect(() => {
    if (streaming || !threadDirtyRef.current || (turns.length === 0 && !draft)) return
    threadDirtyRef.current = false
    const firstUserText = turns.find((t) => t.role === 'user')?.text?.trim() ?? ''
    const title =
      draft?.manifest.name ||
      editingManifest?.name ||
      (firstUserText ? firstUserText.replace(/\s+/g, ' ').slice(0, 24) : 'AI 扩展对话')
    writeLastBuilderThreadId(activeThreadId)
    setBuilderThreads((prev) => {
      const existing = prev.find((t) => t.id === activeThreadId)
      const resolvedTitle = existing?.customTitle
        ? existing.title
        : existing?.title && existing.title !== 'AI 扩展对话' && !draft?.manifest.name
          ? existing.title
          : title
      const nextThread: BuilderThread = {
        id: activeThreadId,
        title: resolvedTitle,
        customTitle: existing?.customTitle,
        mode: goalMode,
        pinned: existing?.pinned,
        updatedAt: Date.now(),
        turns: turns.slice(-20),
        draft
      }
      const next = sortBuilderThreads([
        nextThread,
        ...prev.filter((t) => t.id !== activeThreadId)
      ]).slice(0, MAX_BUILDER_THREADS)
      saveBuilderThreads(next)
      return next
    })
  }, [activeThreadId, draft, editingManifest?.name, goalMode, streaming, turns])

  const handleSelectBuilderThread = useCallback(
    (threadId: string) => {
      if (streaming || threadId === activeThreadId) return
      const thread = builderThreads.find((t) => t.id === threadId)
      if (!thread) return
      threadDirtyRef.current = false
      writeLastBuilderThreadId(thread.id)
      onClearEditing?.()
      setActiveThreadId(thread.id)
      setGoalMode(thread.mode)
      setTurns(thread.turns)
      setDraft(thread.draft)
      setBuilderError('')
      setInstalledId(null)
      setPendingImages([])
      setPreviewTab('try')
    },
    [activeThreadId, builderThreads, onClearEditing, streaming]
  )

  const handleTogglePinBuilderThread = useCallback((threadId: string) => {
    setBuilderThreads((prev) => {
      const next = sortBuilderThreads(
        prev.map((t) => (t.id === threadId ? { ...t, pinned: !t.pinned } : t))
      )
      saveBuilderThreads(next)
      return next
    })
  }, [])

  const handleRenameBuilderThread = useCallback((threadId: string, newTitle: string) => {
    const trimmed = newTitle.trim()
    if (!trimmed) return
    setBuilderThreads((prev) => {
      const next = prev.map((t) =>
        t.id === threadId ? { ...t, title: trimmed, customTitle: true } : t
      )
      saveBuilderThreads(next)
      return next
    })
  }, [])

  const handleDeleteBuilderThread = useCallback(
    (threadId: string) => {
      if (streaming && threadId === activeThreadId) return
      setBuilderThreads((prev) => {
        const next = prev.filter((t) => t.id !== threadId)
        saveBuilderThreads(next)
        return next
      })
      if (threadId === activeThreadId) {
        writeLastBuilderThreadId(null)
        setTurns([])
        setDraft(null)
        setBuilderError('')
        setInstalledId(null)
        setPendingImages([])
        setActiveThreadId(`bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`)
      }
    },
    [activeThreadId, streaming]
  )

  const handleCopyBuilderThread = useCallback(
    (threadId: string) => {
      const th = builderThreads.find((t) => t.id === threadId)
      if (!th) return
      const md = formatBuilderThreadAsMarkdown(th.title, th.turns)
      void copyTextToClipboard(md).then((ok) => {
        if (ok) onToast?.('已复制完整工坊对话', 'success')
      })
    },
    [builderThreads, onToast]
  )

  const handleExportBuilderThread = useCallback(
    (threadId: string) => {
      const th = builderThreads.find((t) => t.id === threadId)
      if (!th) return
      const md = formatBuilderThreadAsMarkdown(th.title, th.turns)
      const safeName = (th.title || 'builder-chat').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
      downloadBuilderMarkdownFile(`${safeName}.md`, md)
      onToast?.('已导出对话 Markdown 文档', 'success')
    },
    [builderThreads, onToast]
  )

  const handleDuplicateBuilderThread = useCallback(
    (threadId: string) => {
      if (streaming) return
      const th = builderThreads.find((t) => t.id === threadId)
      if (!th) return
      const copyId = `bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      const duplicated: BuilderThread = {
        ...th,
        id: copyId,
        title: `${th.title} (副本)`,
        pinned: false,
        updatedAt: Date.now()
      }
      setBuilderThreads((prev) => {
        const next = sortBuilderThreads([duplicated, ...prev]).slice(0, MAX_BUILDER_THREADS)
        saveBuilderThreads(next)
        return next
      })
      writeLastBuilderThreadId(copyId)
      onClearEditing?.()
      setActiveThreadId(copyId)
      setGoalMode(duplicated.mode)
      setTurns(duplicated.turns)
      setDraft(duplicated.draft)
      setBuilderError('')
      setInstalledId(null)
      onToast?.('已复制为新工坊会话', 'success')
    },
    [builderThreads, onClearEditing, streaming, onToast]
  )

  const handleClearAllBuilderThreads = useCallback(async () => {
    if (streaming || builderThreads.length === 0) return
    const ok = await confirm({
      title: '清空全部工坊对话记录？',
      message: '将移除本地保存的所有造插件历史会话（已安装的插件不受影响）。',
      confirmText: '确认清空',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    saveBuilderThreads([])
    writeLastBuilderThreadId(null)
    setBuilderThreads([])
    setTurns([])
    setDraft(null)
    setBuilderError('')
    setInstalledId(null)
    setActiveThreadId(`bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`)
    onToast?.('已清空工坊对话记录', 'success')
  }, [builderThreads.length, confirm, onToast, streaming])

  const builderRailItems: AiPluginThreadRailItem[] = useMemo(
    () =>
      builderThreads.map((th) => {
        const firstPrompt = th.turns.find((t) => t.role === 'user')?.text
        return {
          id: th.id,
          title: th.title,
          preview: firstPrompt ? firstPrompt.replace(/\s+/g, ' ').slice(0, 48) : undefined,
          badge: th.mode === 'offline' ? '本地工具' : 'AI 助手',
          turnCount: th.turns.length,
          updatedAt: th.updatedAt,
          pinned: th.pinned
        }
      }),
    [builderThreads]
  )

  const updateDraftManifest = (patch: Partial<PluginManifest>) => {
    threadDirtyRef.current = true
    setDraft((prev) => (prev ? { ...prev, manifest: { ...prev.manifest, ...patch } } : prev))
    setInstalledId(null)
  }

  const visibleStarters = useMemo(
    () => AI_EXTENSION_STARTERS.filter((s) => s.mode === goalMode),
    [goalMode]
  )

  const installedAiExtensions = useMemo(
    () =>
      installedPlugins
        .filter((p) => !p.builtin && (p.manifest.aiAppGenerated || p.manifest.kind === 'ai-tool'))
        .slice(0, 6),
    [installedPlugins]
  )

  useEffect(() => {
    if (draft?.extensionKind !== 'html-app' || !draft.htmlSource) {
      setPreviewFrameUrl('')
      return
    }
    let alive = true
    void window.api
      ?.stageOfflineAppPreview?.(draft.htmlSource)
      .then((token) => {
        if (alive && token) {
          setPreviewFrameUrl(
            `mv-offline-app://preview/${encodeURIComponent(token)}?theme=${themeRef.current}&v=${iframeRefreshKey}`
          )
        }
      })
      .catch(() => {
        if (alive) setPreviewFrameUrl('')
      })
    return () => {
      alive = false
    }
  }, [draft?.extensionKind, draft?.htmlSource, iframeRefreshKey])

  const activeLiveTitle = useMemo(() => {
    const firstUser = turns.find((t) => t.role === 'user')?.text?.trim() ?? ''
    return (
      draft?.manifest.name ||
      editingManifest?.name ||
      (firstUser ? firstUser.replace(/\s+/g, ' ').slice(0, 24) : '新扩展对话')
    )
  }, [draft?.manifest.name, editingManifest?.name, turns])

  const handleClearAllThreadsAction = useCallback(() => {
    void handleClearAllBuilderThreads()
  }, [handleClearAllBuilderThreads])

  const handleInspectConfigTab = useCallback(() => {
    setPreviewTab('config')
  }, [])

  const handleCopyTraceToast = useCallback(
    (msg: string) => {
      onToast?.(msg, 'success')
    },
    [onToast]
  )

  const liveBuildTrace = useMemo(() => {
    if (!streaming) return null
    return extractBuilderTrace({
      raw: streamingRaw,
      streaming: true,
      reasoning: streamingReasoning,
      continuationHop
    })
  }, [continuationHop, streaming, streamingRaw, streamingReasoning])

  const liveActiveMeta = useMemo(
    () => ({
      title: activeLiveTitle,
      streaming,
      turnCount: turns.length,
      badge: goalMode === 'offline' ? '本地工具' : 'AI 助手'
    }),
    [activeLiveTitle, goalMode, streaming, turns.length]
  )

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleFilesToImages(e.target.files)
            e.target.value = ''
          }
        }}
      />
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {showThreadRail && !previewExpanded && (
          <AiPluginThreadRail
            title="对话列表"
            items={builderRailItems}
            activeId={activeThreadId}
            liveActive={liveActiveMeta}
            disabledSwitch={streaming}
            emptyHint="每次与 AI 共创扩展的记录会留存于此，可随时切换迭代"
            onNew={handleResetBuilder}
            onSelect={handleSelectBuilderThread}
            onTogglePin={handleTogglePinBuilderThread}
            onRename={handleRenameBuilderThread}
            onDelete={handleDeleteBuilderThread}
            onCopyThread={handleCopyBuilderThread}
            onExportThread={handleExportBuilderThread}
            onDuplicateThread={handleDuplicateBuilderThread}
            onClearAll={handleClearAllThreadsAction}
            onToast={onToast}
          />
        )}
        <SplitPane
          storageKey="mv:ai-builder-split:v2"
          defaultRatio={44}
          minFirstPx={320}
          minSecondPx={380}
          mode={previewExpanded && draft ? 'second' : 'split'}
          className="flex-1 min-h-0"
          first={
            <div className="h-full flex flex-col min-h-0 bg-window">
              {/* Crisp single-row Studio header */}
              <div className="shrink-0 h-11 px-3 border-b border-hairline flex items-center justify-between gap-2 bg-window">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Button
                    size="xs"
                    variant={showThreadRail ? 'secondary' : 'plain'}
                    icon={<PanelLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => setShowThreadRail((v) => !v)}
                    title={showThreadRail ? '收起历史对话列表' : '展开历史对话列表'}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span>对话</span>
                      {streaming && !showThreadRail && (
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot"
                        />
                      )}
                      {builderThreads.length > 0 && (
                        <span className="text-micro text-tertiary tabular-nums">
                          {builderThreads.length}
                        </span>
                      )}
                    </span>
                  </Button>
                  <SegmentedControl<BuilderGoalMode>
                    size="sm"
                    value={goalMode}
                    onChange={setGoalMode}
                    options={[
                      { value: 'offline', label: '本地工具' },
                      { value: 'ai', label: 'AI 助手' }
                    ]}
                  />
                </div>
                <div className="flex items-center gap-1 min-w-0">
                  {!showThreadRail && (turns.length > 0 || draft) && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={handleResetBuilder}
                    >
                      新对话
                    </Button>
                  )}
                  {onSwitchManualMode && (
                    <Button
                      size="xs"
                      variant="plain"
                      onClick={(e) => {
                        setManualMenuAnchor(e.currentTarget)
                        setManualMenuOpen((v) => !v)
                      }}
                      icon={<ChevronDown className="w-3 h-3" strokeWidth={1.75} />}
                    >
                      手动导入
                    </Button>
                  )}
                </div>
              </div>

              {editingManifest && (
                <div className="shrink-0 px-4 py-1.5 border-b border-hairline bg-subtle/60 flex items-center justify-between gap-2 text-caption">
                  <span className="text-primary truncate">
                    迭代升级：<strong>{editingManifest.name}</strong>
                  </span>
                  <Button size="xs" variant="plain" onClick={handleResetBuilder}>
                    改为新建
                  </Button>
                </div>
              )}

            {/* Chat stream or focused starter list */}
            <div
              ref={chatScrollRef}
              onScroll={handleChatScroll}
              className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-scroll-pane px-4 py-4"
            >
              <div ref={chatContentRef} className="max-w-[720px] mx-auto space-y-5">
              {turns.length === 0 ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="text-headline font-semibold tracking-[-0.015em] text-primary">
                      {goalMode === 'offline' ? '描述你想做的本地工具' : '描述你想做的提示词助手'}
                    </div>
                    <p className="text-caption text-tertiary leading-relaxed">
                      {goalMode === 'offline'
                        ? '生成离线单页工具，右侧直接运行，确认后一键安装。'
                        : '生成参数表单与提示词模板，适合周报、翻译与文本审查。'}
                    </p>
                  </div>

                  {!configured && (
                    <div className="rounded-xl border border-warning/40 bg-warning-soft/40 px-3.5 py-2.5 text-caption text-primary">
                      请先前往主窗口「设置 → AI 模型」连接云端模型或本机 Ollama，即可对话生成插件。
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {visibleStarters.map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        data-composite-row
                        onClick={() => {
                          if (configured) {
                            sendMessage(starter.prompt, starter.mode)
                          } else {
                            setComposer(starter.prompt)
                          }
                        }}
                        className="group mv-codex-starter text-left rounded-xl px-2.5 py-2 flex items-start gap-2"
                      >
                        <div className="w-7 h-7 rounded-lg bg-window text-primary border border-hairline flex items-center justify-center shrink-0 mt-0.5">
                          <PluginIcon icon={starter.icon} className="w-3.5 h-3.5" colored={false} />
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-footnote font-medium text-primary truncate">
                              {starter.label}
                            </span>
                            <ArrowUpRight
                              className="hidden group-hover:block w-3 h-3 text-tertiary shrink-0"
                              strokeWidth={1.75}
                            />
                          </div>
                          <p className="text-caption text-tertiary line-clamp-2 leading-snug">
                            {starter.subtitle}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {turns.map((turn) => (
                    <div
                      key={turn.id}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        const selectedText = window.getSelection()?.toString().trim() ?? ''
                        setTurnCtxMenu({
                          turn,
                          selectedText,
                          point: { x: e.clientX, y: e.clientY }
                        })
                      }}
                      className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {turn.role === 'user' ? (
                        <div className="max-w-[86%] rounded-xl rounded-br-md border border-hairline bg-subtle/80 px-3.5 py-2.5 text-footnote text-primary leading-relaxed space-y-1.5 select-text">
                          {turn.imageCount && turn.imageCount > 0 && (
                            <div className="inline-flex items-center gap-1 px-1.5 py-px rounded-sm bg-window text-micro text-secondary">
                              <ImagePlus className="w-2.5 h-2.5" strokeWidth={1.75} />
                              <span>参考截图 {turn.imageCount} 张</span>
                            </div>
                          )}
                          <div className="whitespace-pre-wrap break-words">{turn.text}</div>
                        </div>
                      ) : (
                        <div className="w-full max-w-full space-y-2.5 select-text">
                          {(turn.rawContent.includes('```') ||
                            /(?:<!doctype\s+html|<html\b)/i.test(turn.rawContent) ||
                            Boolean(turn.reasoning) ||
                            turn.parsedDraft ||
                            turn.parseError) && (
                            <AiBuilderAgentTrace
                              raw={turn.rawContent}
                              streaming={false}
                              reasoning={turn.reasoning}
                              thinkingMs={turn.thinkingMs}
                              elapsedMs={turn.elapsedMs}
                              parsedOk={Boolean(turn.parsedDraft)}
                              parsedName={turn.parsedDraft?.manifest.name}
                              parseError={turn.parseError}
                              onInspectConfig={handleInspectConfigTab}
                              onCopySuccess={handleCopyTraceToast}
                            />
                          )}
                          {turn.text && (
                            <AiMarkdownRenderer
                              text={turn.text}
                              streaming={false}
                              onCopySuccess={handleCopyTraceToast}
                            />
                          )}
                          {turn.parseError && (
                            <div className="pt-1 space-y-1.5">
                              <div className="text-caption text-danger">{turn.parseError}</div>
                              {!streaming && (
                                <div className="flex items-center gap-1.5">
                                  {turn.truncated && (
                                    <Button
                                      size="xs"
                                      variant="primary"
                                      icon={<Play className="w-3 h-3" strokeWidth={1.75} />}
                                      onClick={() => handleContinueTruncatedTurn(turn)}
                                    >
                                      继续补全代码
                                    </Button>
                                  )}
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                                    onClick={() => {
                                      const lastUser = [...turns]
                                        .reverse()
                                        .find((t) => t.role === 'user')
                                      if (lastUser) sendMessage(lastUser.rawContent)
                                    }}
                                  >
                                    重新生成
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {streaming && (
                    <div className="w-full max-w-full space-y-2.5 select-text">
                      <AiBuilderAgentTrace
                        raw={streamingRaw}
                        streaming
                        reasoning={streamingReasoning}
                        thinkingMs={streamingThinkingMs || undefined}
                        continuationHop={continuationHop}
                        streamStartAt={streamStartedAt}
                        onInspectConfig={handleInspectConfigTab}
                        onCopySuccess={handleCopyTraceToast}
                      />
                      {streamingPreviewText && (
                        <AiMarkdownRenderer
                          text={streamingPreviewText}
                          streaming
                          onCopySuccess={handleCopyTraceToast}
                        />
                      )}
                    </div>
                  )}
                </>
              )}
              {builderError && (
                <div className="rounded-lg border border-danger/30 bg-danger-soft/40 px-3 py-2 text-caption text-danger">
                  {builderError}
                </div>
              )}

              {/* Quick refinement chips placed inside scroll flow so toggling them never shifts viewport height */}
              {draft && !streaming && (
                <div className="pt-1 flex flex-wrap items-center gap-1.5">
                  {(draft.extensionKind === 'html-app'
                    ? ['优化排版与交互细节', '加搜索与快捷过滤', '支持一键插入当前笔记']
                    : ['加一个风格下拉选项', '输出改得更结构化', '补充更贴近实战的示例']
                  ).map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      data-composite-row
                      onClick={() => sendMessage(chip)}
                      className="mv-codex-starter inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-caption text-secondary hover:text-primary"
                    >
                      <span>+ {chip}</span>
                    </button>
                  ))}
                </div>
              )}
              </div>
            </div>

            {/* Floating Codex Composer with Bottom-Docked Model & Reasoning */}
            <div className="relative shrink-0 mv-codex-dock px-4 pb-3 pt-2">
              <AiScrollToBottomPill
                visible={showScrollBottom}
                streaming={streaming}
                onClick={handleScrollChatToBottom}
                className="absolute -top-9 inset-x-0 z-10"
              />
              <div className="mv-codex-composer rounded-xl px-3.5 pt-3 pb-2.5 flex flex-col gap-2">
                {pendingImages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {pendingImages.map((img) => (
                      <span
                        key={img.id}
                        className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md bg-subtle text-micro text-primary"
                      >
                        <img
                          src={img.previewUrl}
                          alt="参考截图"
                          className="w-5 h-5 rounded-sm object-cover shrink-0"
                        />
                        <span className="text-secondary tabular-nums">
                          {img.width}×{img.height}
                        </span>
                        <IconButton
                          size="xs"
                          label="移除参考截图"
                          onClick={() =>
                            setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                          }
                        >
                          <X className="w-3 h-3" strokeWidth={1.75} />
                        </IconButton>
                      </span>
                    ))}
                  </div>
                )}
                <textarea
                  rows={2}
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  onPaste={handleComposerPaste}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      sendMessage(composer)
                    }
                  }}
                  placeholder={
                    draft
                      ? `继续提需求（支持 ${pasteShortcut} 粘贴参考截图），例如：加个历史记录、美化排版…`
                      : goalMode === 'offline'
                        ? `描述你想做的工具扩展（或 ${pasteShortcut} 贴参考图），例如：XML/YAML 格式化器、科学计算器…`
                        : `描述你想做的 AI 助手扩展（或 ${pasteShortcut} 贴参考图），例如：合同审查助手、高情商回复工具…`
                  }
                  className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none leading-relaxed select-text"
                />
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1 min-w-0 flex-wrap">
                    <IconButton
                      size="xs"
                      label={`添加参考截图（支持 ${pasteShortcut} 粘贴）`}
                      onClick={() => imageInputRef.current?.click()}
                    >
                      <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton
                      size="xs"
                      label="读取当前笔记作为需求/样例参考"
                      onClick={() => void handleLoadActiveNoteContext()}
                    >
                      <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </IconButton>
                    {aiConfig && (
                      <AiModelSwitcher
                        aiConfig={aiConfig}
                        isConfigured={configured}
                        sessionProfileId={sessionModel?.profileId ?? null}
                        sessionModel={sessionModel?.model ?? null}
                        onSelectProfileModel={(profileId, model) =>
                          setSessionModel({ profileId, model: model ?? '' })
                        }
                        onSetAsDefault={(profileId, model) => {
                          void window.api?.setActiveAiProfile?.({ profileId, model }).then(setAiConfig)
                        }}
                        onOpenSettings={() => {
                          void window.api?.openHomeWindow?.()
                          onToast?.('请在主窗口「设置 → AI 模型」中管理模型', 'info')
                        }}
                      />
                    )}
                    <DropdownSelect
                      size="xs"
                      variant="ghost"
                      ariaLabel="推理强度"
                      className="w-auto min-w-[66px]"
                      menuWidthClass="w-36"
                      value={reasoningEffort}
                      options={[
                        { value: 'auto', label: '推理·自动' },
                        { value: 'low', label: '推理·低' },
                        { value: 'medium', label: '推理·中' },
                        { value: 'high', label: '推理·高' }
                      ]}
                      onChange={(v) => setReasoningEffort(v as AiReasoningEffort)}
                    />
                  </div>
                  {streaming ? (
                    <Button
                      size="xs"
                      variant="secondary"
                      aria-label="停止生成"
                      title="停止生成"
                      className="mv-codex-stop-btn"
                      onClick={stopBuilderStream}
                    >
                      <Square className="w-2.5 h-2.5 fill-current rounded-xs" strokeWidth={2} />
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="primary"
                      aria-label={draft ? '继续迭代插件' : '发送生成插件'}
                      disabled={!composer.trim() && pendingImages.length === 0}
                      className="mv-codex-send-btn"
                      onClick={() => sendMessage(composer)}
                    >
                      <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        }
        second={
          <div className="h-full flex flex-col min-h-0 bg-window">
            {!draft ? (
              streaming && liveBuildTrace ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <div className="shrink-0 h-11 px-4 border-b border-hairline bg-window flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                      />
                      <span className="text-footnote font-semibold text-primary truncate">
                        正在生成预览
                      </span>
                    </div>
                    {liveBuildTrace.artifacts.length > 0 && (
                      <span className="text-micro text-tertiary font-mono tabular-nums shrink-0">
                        {liveBuildTrace.artifacts.reduce((acc, a) => acc + a.lines, 0)} 行
                      </span>
                    )}
                  </div>
                  <div className="mv-ai-progress-track shrink-0" aria-hidden="true">
                    <div className="mv-ai-progress-bar" />
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll flex items-center justify-center p-6">
                    <div className="w-full max-w-sm space-y-3">
                      <div className="text-caption font-medium text-secondary">构建进度</div>
                      <div className="divide-y divide-hairline border-y border-hairline">
                        {liveBuildTrace.steps.map((step) => (
                          <div
                            key={step.id}
                            className="py-2.5 flex items-center justify-between gap-2 text-caption"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              {step.status === 'done' ? (
                                <Check className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={2} />
                              ) : (
                                <span className="w-1.5 h-1.5 mx-1 rounded-full bg-accent mv-pulse-dot shrink-0" />
                              )}
                              <span
                                className={`truncate ${
                                  step.status === 'running'
                                    ? 'text-primary font-medium'
                                    : 'text-secondary'
                                }`}
                              >
                                {step.label}
                              </span>
                            </span>
                            {step.detail && (
                              <span className="text-micro font-mono text-tertiary truncate max-w-[140px] tabular-nums">
                                {step.detail}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto mv-thin-scroll flex items-center justify-center p-6">
                  <div className="max-w-md w-full space-y-5">
                    <div className="space-y-1 text-center">
                      <div className="text-footnote font-semibold text-primary">预览区</div>
                      <p className="text-caption text-tertiary">
                        在左侧输入需求，生成后在此直接运行
                      </p>
                    </div>

                    {installedAiExtensions.length > 0 && onSelectExistingPlugin && (
                      <div className="space-y-2 pt-4 border-t border-hairline">
                        <div className="text-micro font-medium text-tertiary">
                          继续修改已有工具
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {installedAiExtensions.map((rec) => (
                            <button
                              key={rec.manifest.id}
                              type="button"
                              data-composite-row
                              onClick={() => onSelectExistingPlugin(rec.manifest)}
                              className="rounded-lg border border-hairline hover:bg-subtle/50 transition-colors px-2.5 py-2 flex items-center gap-2 text-left"
                            >
                              <PluginIcon
                                icon={rec.manifest.icon}
                                className="w-3.5 h-3.5 text-secondary shrink-0"
                                colored={false}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-caption font-medium text-primary truncate">
                                  {rec.manifest.name}
                                </div>
                                <div className="text-micro text-tertiary truncate">
                                  v{rec.manifest.version}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            ) : (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Draft header */}
                <div className="shrink-0 h-11 px-4 border-b border-hairline bg-window flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <PluginIcon
                      icon={draft.manifest.icon}
                      className="w-4 h-4 text-secondary shrink-0"
                      colored={false}
                    />
                    <span
                      title={draft.manifest.name}
                      className="text-footnote font-semibold text-primary truncate"
                    >
                      {draft.manifest.name}
                    </span>
                    {streaming && (
                      <span className="inline-flex items-center gap-1 text-micro text-tertiary shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot" />
                        更新中
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {snapshots.length > 0 && (
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<History className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={(e) => {
                          setSnapshotsAnchor(e.currentTarget)
                          setSnapshotsOpen((v) => !v)
                        }}
                        title="查看历史版本快照"
                      >
                        {snapshots.length}
                      </Button>
                    )}
                    {draft.extensionKind === 'html-app' && previewTab === 'try' && (
                      <IconButton
                        size="xs"
                        label="重新加载预览"
                        onClick={() => {
                          setRuntimeErrors([])
                          setIframeRefreshKey((k) => k + 1)
                        }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </IconButton>
                    )}
                    <SegmentedControl<'try' | 'config'>
                      size="sm"
                      value={previewTab}
                      onChange={setPreviewTab}
                      options={[
                        { value: 'try', label: '实时预览' },
                        { value: 'config', label: '源码配置' }
                      ]}
                    />
                    <IconButton
                      size="xs"
                      label={previewExpanded ? '还原双栏视图' : '全宽放大预览'}
                      onClick={() => setPreviewExpanded((v) => !v)}
                    >
                      {previewExpanded ? (
                        <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                    </IconButton>
                  </div>
                </div>

                {streaming && (
                  <div className="mv-ai-progress-track shrink-0" aria-hidden="true">
                    <div className="mv-ai-progress-bar" />
                  </div>
                )}

                {/* Preview Body */}
                <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                  {previewTab === 'try' ? (
                    draft.extensionKind === 'html-app' ? (
                      previewFrameUrl ? (
                        <iframe
                          ref={previewIframeRef}
                          key={previewFrameUrl}
                          title={`${draft.manifest.name} 实时预览`}
                          sandbox="allow-scripts allow-forms allow-downloads"
                          src={previewFrameUrl}
                          className="flex-1 w-full h-full border-0 bg-window"
                        />
                      ) : (
                        <div className="flex-1 flex items-center justify-center text-caption text-tertiary">
                          正在加载实时预览…
                        </div>
                      )
                    ) : (
                      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3">
                        {draft.extensionKind === 'ai-tool' &&
                          (draft.manifest.aiConfig?.fields?.length ?? 0) > 0 && (
                            <div className="rounded-xl border border-separator bg-window p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {draft.manifest.aiConfig!.fields!.map((f) => {
                                const val = testFields[f.id]
                                if (f.type === 'select' && f.options?.length) {
                                  return (
                                    <div key={f.id} className="space-y-1">
                                      <label className="text-caption font-medium text-secondary block">
                                        {f.label}
                                      </label>
                                      <DropdownSelect
                                        size="sm"
                                        ariaLabel={f.label}
                                        value={String(val ?? f.defaultValue ?? f.options[0])}
                                        options={f.options.map((o) => ({ value: o, label: o }))}
                                        onChange={(next) =>
                                          setTestFields((prev) => ({ ...prev, [f.id]: next }))
                                        }
                                      />
                                    </div>
                                  )
                                }
                                if (f.type === 'toggle') {
                                  return (
                                    <div
                                      key={f.id}
                                      className="flex items-center justify-between gap-2 rounded-lg border border-separator/80 px-3 py-1.5"
                                    >
                                      <span className="text-caption text-primary">{f.label}</span>
                                      <Switch
                                        checked={typeof val === 'boolean' ? val : val === 'true'}
                                        ariaLabel={f.label}
                                        onChange={(next) =>
                                          setTestFields((prev) => ({ ...prev, [f.id]: next }))
                                        }
                                      />
                                    </div>
                                  )
                                }
                                return (
                                  <div key={f.id} className="space-y-1">
                                    <label className="text-caption font-medium text-secondary block">
                                      {f.label}
                                    </label>
                                    <TextField
                                      controlSize="sm"
                                      value={String(val ?? '')}
                                      placeholder={f.placeholder || f.label}
                                      onChange={(e) =>
                                        setTestFields((prev) => ({ ...prev, [f.id]: e.target.value }))
                                      }
                                    />
                                  </div>
                                )
                              })}
                            </div>
                          )}

                        <div className="rounded-xl border border-separator bg-window p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate text-caption font-semibold text-secondary">
                              {draft.manifest.aiConfig?.inputLabel || '测试输入'}
                            </span>
                            <Button
                              size="xs"
                              variant="plain"
                              disabled={testRunning || checking}
                              title="在本地生成样例并替换测试输入与参数"
                              onClick={handleFillSample}
                            >
                              生成样例
                            </Button>
                            <Button
                              size="xs"
                              variant="primary"
                              disabled={checking}
                              loading={testRunning}
                              icon={<Play className="w-3 h-3" strokeWidth={2} />}
                              onClick={() => void handleRunTestBench()}
                            >
                              试运行
                            </Button>
                          </div>
                          <textarea
                            rows={3}
                            value={testInput}
                            onChange={(e) => setTestInput(e.target.value)}
                            placeholder={draft.manifest.aiConfig?.inputPlaceholder || '输入测试文本…'}
                            className="w-full resize-none rounded-lg border border-separator/80 bg-sidebar/30 px-2.5 py-2 text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 select-text"
                          />
                        </div>

                        {testError && (
                          <div className="rounded-lg border border-danger/30 bg-danger-soft/40 px-3 py-2 text-caption text-danger">
                            {testError}
                          </div>
                        )}

                        {testOutput && (
                          <div className="rounded-xl border border-hairline bg-window shadow-xs overflow-hidden select-text">
                            <div className="px-3.5 py-2 border-b border-hairline bg-subtle/40 flex items-center justify-between gap-2">
                              <span className="text-caption font-semibold text-secondary">
                                试跑结果
                              </span>
                              <Button
                                size="xs"
                                variant="plain"
                                icon={
                                  copiedTestOutput ? (
                                    <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                  ) : (
                                    <Copy className="w-3 h-3" strokeWidth={1.75} />
                                  )
                                }
                                onClick={() => {
                                  void copyTextToClipboard(testOutput).then((ok) => {
                                    if (ok) {
                                      setCopiedTestOutput(true)
                                      window.setTimeout(() => setCopiedTestOutput(false), 1400)
                                      onToast?.('已复制试跑结果', 'success')
                                    }
                                  })
                                }}
                              >
                                {copiedTestOutput ? '已复制' : '复制'}
                              </Button>
                            </div>
                            <div className="p-4">
                              <AiMarkdownRenderer
                                text={testOutput}
                                streaming={testRunning}
                                onCopySuccess={handleCopyTraceToast}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  ) : (
                    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3">
                      <div className="rounded-xl border border-separator bg-window p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-caption font-medium text-secondary block">插件名称</label>
                          <TextField
                            controlSize="sm"
                            value={draft.manifest.name}
                            onChange={(e) => updateDraftManifest({ name: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-caption font-medium text-secondary block">卡片简称</label>
                          <TextField
                            controlSize="sm"
                            value={draft.manifest.shortName || ''}
                            onChange={(e) => updateDraftManifest({ shortName: e.target.value })}
                          />
                        </div>
                        <div className="sm:col-span-2 space-y-1">
                          <label className="text-caption font-medium text-secondary block">简介</label>
                          <TextField
                            controlSize="sm"
                            value={draft.manifest.description}
                            onChange={(e) => updateDraftManifest({ description: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-caption font-medium text-secondary block">图标</label>
                          <DropdownSelect
                            size="sm"
                            ariaLabel="插件图标"
                            value={draft.manifest.icon}
                            options={ICON_OPTIONS}
                            onChange={(v) => updateDraftManifest({ icon: v as PluginIconName })}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-caption font-medium text-secondary block">分类</label>
                          <DropdownSelect
                            size="sm"
                            ariaLabel="插件分类"
                            value={draft.manifest.category}
                            options={CATEGORY_OPTIONS}
                            onChange={(v) => updateDraftManifest({ category: v as PluginCategory })}
                          />
                        </div>
                      </div>

                      {draft.extensionKind === 'html-app' && (
                        <>
                          <div className="rounded-xl border border-separator bg-window p-3.5 space-y-1.5">
                            <div className="flex items-center justify-between text-caption">
                              <span className="font-semibold text-primary flex items-center gap-1.5">
                                <Code2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                                <span>AI 扩展单页源码</span>
                              </span>
                              <div className="flex items-center gap-2">
                                <span className="text-tertiary tabular-nums">
                                  {Math.max(1, Math.round((draft.htmlSource?.length ?? 0) / 1024))} KB
                                </span>
                                <Button
                                  size="xs"
                                  variant="plain"
                                  icon={
                                    copiedSource ? (
                                      <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                    ) : (
                                      <Copy className="w-3 h-3" strokeWidth={1.75} />
                                    )
                                  }
                                  onClick={() => {
                                    void copyTextToClipboard(draft.htmlSource ?? '').then((ok) => {
                                      if (ok) {
                                        setCopiedSource(true)
                                        window.setTimeout(() => setCopiedSource(false), 1600)
                                        onToast?.('已复制扩展 HTML 源码', 'success')
                                      }
                                    })
                                  }}
                                >
                                  {copiedSource ? '已复制' : '复制源码'}
                                </Button>
                              </div>
                            </div>
                            <textarea
                              rows={13}
                              value={draft.htmlSource ?? ''}
                              onChange={(e) => {
                                threadDirtyRef.current = true
                                setDraft((prev) =>
                                  prev ? { ...prev, htmlSource: e.target.value } : prev
                                )
                                setInstalledId(null)
                              }}
                              className="w-full rounded-lg border border-separator bg-sidebar/30 px-2.5 py-2 text-caption font-mono text-primary focus:outline-none focus:border-accent/60 select-text"
                            />
                          </div>

                          <div className="rounded-xl border border-separator bg-window overflow-hidden">
                            <button
                              type="button"
                              data-composite-row
                              onClick={() => setSdkDocsOpen((v) => !v)}
                              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-caption font-semibold text-primary hover:bg-subtle/60 transition-colors"
                            >
                              <span className="flex items-center gap-1.5">
                                <Braces className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                                <span>开发者 SDK 速查（window.MarkVault）</span>
                              </span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 text-tertiary transition-transform ${
                                  sdkDocsOpen ? 'rotate-180' : ''
                                }`}
                                strokeWidth={1.75}
                              />
                            </button>
                            {sdkDocsOpen && (
                              <div className="px-3.5 pb-3 pt-1 border-t border-hairline space-y-2">
                                {MARKVAULT_EXTENSION_SDK_DOCS.map((api) => (
                                  <div
                                    key={api.name}
                                    className="rounded-lg bg-sidebar/40 border border-hairline px-2.5 py-2 space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-caption font-mono font-medium text-primary">
                                        {api.name}
                                      </span>
                                      <Button
                                        size="xs"
                                        variant="plain"
                                        icon={<Copy className="w-3 h-3" strokeWidth={1.75} />}
                                        onClick={() => {
                                          void copyTextToClipboard(api.snippet).then((ok) => {
                                            if (ok) onToast?.(`已复制 ${api.name}`, 'success')
                                          })
                                        }}
                                      >
                                        复制
                                      </Button>
                                    </div>
                                    <div className="text-micro text-tertiary">{api.desc}</div>
                                    <pre className="text-micro font-mono text-secondary overflow-x-auto mv-thin-scroll">
                                      {api.snippet}
                                    </pre>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </>
                      )}

                      {draft.extensionKind === 'ai-tool' && draft.manifest.aiConfig && (
                        <div className="rounded-xl border border-separator bg-window p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption font-semibold text-primary flex items-center gap-1.5">
                              <Wand2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                              <span>提示词与模型档位</span>
                            </span>
                            <div className="w-36">
                              <DropdownSelect
                                size="sm"
                                ariaLabel="推荐模型档位"
                                value={draft.manifest.aiConfig.tier ?? 'main'}
                                options={TIER_OPTIONS}
                                onChange={(v) =>
                                  updateDraftManifest({
                                    aiConfig: {
                                      ...draft.manifest.aiConfig!,
                                      tier: v as AiModelTier
                                    }
                                  })
                                }
                              />
                            </div>
                          </div>
                          <textarea
                            rows={3}
                            value={draft.manifest.aiConfig.systemPrompt}
                            onChange={(e) =>
                              updateDraftManifest({
                                aiConfig: {
                                  ...draft.manifest.aiConfig!,
                                  systemPrompt: e.target.value
                                }
                              })
                            }
                            className="w-full rounded-lg border border-separator bg-sidebar/30 px-2.5 py-2 text-caption text-primary focus:outline-none focus:border-accent/60 select-text"
                          />
                          <textarea
                            rows={4}
                            value={draft.manifest.aiConfig.promptTemplate}
                            onChange={(e) =>
                              updateDraftManifest({
                                aiConfig: {
                                  ...draft.manifest.aiConfig!,
                                  promptTemplate: e.target.value
                                }
                              })
                            }
                            className="w-full rounded-lg border border-separator bg-sidebar/30 px-2.5 py-2 text-caption font-mono text-primary focus:outline-none focus:border-accent/60 select-text"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {runtimeErrors.length > 0 && draft.extensionKind === 'html-app' && (
                  <div
                    role="alert"
                    className="shrink-0 border-t border-danger/20 bg-danger-soft/40 px-3.5 py-2 space-y-1.5 text-caption"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-danger min-w-0 truncate">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">
                          预览运行异常（{runtimeErrors.length}）
                        </span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={streaming || installing}
                          onClick={handleRepairRuntimeErrors}
                        >
                          一键让 AI 修复
                        </Button>
                        <Button
                          size="xs"
                          variant="plain"
                          onClick={() => setRuntimeErrors([])}
                        >
                          忽略
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-0.5 max-h-20 overflow-y-auto mv-thin-scroll font-mono text-micro text-secondary">
                      {runtimeErrors.map((err, i) => (
                        <div key={`${err.message}_${err.line ?? i}`} className="truncate select-text">
                          {err.line ? `L${err.line}: ` : ''}
                          {err.message}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {checkReport && (
                  <div
                    role="status"
                    className="shrink-0 max-h-48 overflow-y-auto mv-thin-scroll border-t border-hairline px-4 py-2 space-y-1 text-caption bg-window"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={checkReport.errors.length ? 'flex-1 text-danger' : 'flex-1 text-success'}>
                        {checkReport.method}{checkReport.errors.length ? '未通过' : '通过'}
                      </span>
                      {checkReport.errors.length > 0 && (
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={streaming || installing || testRunning}
                          title="将当前草稿和自检问题发送给所选模型，生成修复草稿"
                          onClick={() => sendMessage(pluginRepairPrompt(draft, checkReport), 'repair')}
                        >
                          让 AI 修复草稿
                        </Button>
                      )}
                      <Button size="xs" variant="plain" onClick={() => setCheckReport(null)}>收起</Button>
                    </div>
                    {checkReport.errors.map((issue) => (
                      <p key={issue} className="break-words text-secondary select-text">{issue}</p>
                    ))}
                    {checkReport.errors.length > 0 && (
                      <p className="text-tertiary">点击修复将发送当前草稿和问题，生成后可预览再安装。</p>
                    )}
                    <details className="text-secondary">
                      <summary className="cursor-pointer">
                        {draft.extensionKind === 'html-app' ? '查看手动试用样例' : '查看自检样例与输出'}
                      </summary>
                      <pre className="mt-1 whitespace-pre-wrap break-words select-text font-mono text-micro">
                        {checkReport.sample.input}
                        {checkReport.preview && `\n\n${checkReport.preview}`}
                      </pre>
                    </details>
                  </div>
                )}

                {/* Clean bottom install bar */}
                <div className="shrink-0 px-3.5 py-2.5 border-t border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={checking}
                    disabled={streaming || testRunning || installing}
                    title="本地生成样例并自检，不调用 AI、不安装插件"
                    icon={
                      <ShieldCheck
                        className={`w-3.5 h-3.5 ${
                          checkReport
                            ? checkReport.errors.length > 0
                              ? 'text-danger'
                              : 'text-success'
                            : 'text-secondary'
                        }`}
                        strokeWidth={1.75}
                      />
                    }
                    onClick={() => void handleSelfCheck()}
                  >
                    {checkReport
                      ? checkReport.errors.length > 0
                        ? `自检异常 (${checkReport.errors.length})`
                        : '自检通过'
                      : '本地自检'}
                  </Button>
                  <div className="flex items-center gap-2 shrink-0">
                    {(installedId || editingManifest?.id) && onExportPlugin && (
                      <Button
                        size="sm"
                        variant="plain"
                        icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => {
                          const targetId = installedId || editingManifest?.id
                          if (targetId) void onExportPlugin(targetId)
                        }}
                      >
                        分享导出
                      </Button>
                    )}
                    {installedId ? (
                      <Button
                        size="sm"
                        variant="primary"
                        icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => onOpenPlugin(installedId)}
                      >
                        打开插件
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={installing}
                          icon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
                          onClick={() => void handleInstallDraft(false)}
                        >
                          {editingManifest ? '保存更新' : '仅安装'}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={installing}
                          icon={<ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
                          onClick={() => void handleInstallDraft(true)}
                        >
                          {editingManifest ? '保存并打开' : '安装并打开'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        }
      />
      </div>

      {onSwitchManualMode && (
        <PortalMenu
          open={manualMenuOpen}
          anchorEl={manualMenuAnchor}
          align="right"
          dialogLabel="手动导入扩展"
          onClose={() => setManualMenuOpen(false)}
        >
          <MenuItem
            label="文本流水线插件（JSON 步骤）"
            onSelect={() => {
              setManualMenuOpen(false)
              onSwitchManualMode('transform')
            }}
          />
          <MenuItem
            label="在线网页工具（Web URL）"
            onSelect={() => {
              setManualMenuOpen(false)
              onSwitchManualMode('web-tool')
            }}
          />
          <MenuItem
            label="本地 HTML 网页包"
            onSelect={() => {
              setManualMenuOpen(false)
              onSwitchManualMode('local-html')
            }}
          />
        </PortalMenu>
      )}

      <Popover
        open={snapshotsOpen}
        anchorEl={snapshotsAnchor}
        align="right"
        widthClass="w-80"
        label="扩展历史版本"
        onClose={() => setSnapshotsOpen(false)}
      >
        <div className="p-2.5 space-y-2 max-h-80 overflow-y-auto mv-thin-scroll">
          <div className="flex items-center justify-between px-1">
            <span className="text-caption font-semibold text-primary">
              版本快照（{snapshots.length}）
            </span>
            <span className="text-micro text-tertiary">每次更新自动保留</span>
          </div>
          {snapshots.map((snap) => (
            <div
              key={snap.id}
              className="rounded-lg border border-separator bg-window p-2 flex items-center justify-between gap-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-caption font-medium text-primary truncate">
                  v{snap.version} · {snap.manifest.name}
                </div>
                <div className="text-micro text-tertiary tabular-nums">
                  {new Date(snap.savedAt).toLocaleString()}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="xs"
                  variant="plain"
                  onClick={() => {
                    const previewDraft = buildDraftFromExisting(
                      snap.manifest,
                      snap.htmlSource ?? null
                    )
                    if (previewDraft) {
                      setDraft(previewDraft)
                      setInstalledId(null)
                      setPreviewTab('try')
                      setSnapshotsOpen(false)
                      onToast?.(`已载入历史版本 v${snap.version} 到右侧预览（点击保存生效）`, 'info')
                    }
                  }}
                >
                  预览
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  loading={restoringSnapId === snap.id}
                  onClick={() => void handleRestoreSnapshot(snap)}
                >
                  回退
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Popover>

      <PortalMenu
        open={Boolean(turnCtxMenu)}
        point={turnCtxMenu?.point}
        dialogLabel="消息操作菜单"
        onClose={() => setTurnCtxMenu(null)}
      >
        {turnCtxMenu && (
          <>
            {turnCtxMenu.selectedText && (
              <MenuItem
                icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="复制选中内容"
                onSelect={() => {
                  void copyTextToClipboard(turnCtxMenu.selectedText).then((ok) => {
                    if (ok) onToast?.('已复制选中内容', 'success')
                  })
                }}
              />
            )}
            <MenuItem
              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="复制整条说明"
              onSelect={() => {
                void copyTextToClipboard(turnCtxMenu.turn.text || turnCtxMenu.turn.rawContent).then(
                  (ok) => {
                    if (ok) onToast?.('已复制消息文本', 'success')
                  }
                )
              }}
            />
            {turnCtxMenu.turn.role === 'user' && !streaming && (
              <MenuItem
                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="重新发送此需求"
                onSelect={() => sendMessage(turnCtxMenu.turn.rawContent)}
              />
            )}
            {turnCtxMenu.turn.truncated && !streaming && (
              <MenuItem
                icon={<Play className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="继续补全代码"
                onSelect={() => handleContinueTruncatedTurn(turnCtxMenu.turn)}
              />
            )}
            {turnCtxMenu.turn.parsedDraft?.htmlSource && (
              <MenuItem
                icon={<Code2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="复制扩展 HTML 源码"
                onSelect={() => {
                  void copyTextToClipboard(turnCtxMenu.turn.parsedDraft?.htmlSource ?? '').then(
                    (ok) => {
                      if (ok) onToast?.('已复制扩展 HTML 源码', 'success')
                    }
                  )
                }}
              />
            )}
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="删除此条记录"
              disabled={streaming}
              onSelect={() => {
                const delId = turnCtxMenu.turn.id
                const nextTurns = turns.filter((t) => t.id !== delId)
                if (nextTurns.length === 0 && !draft) {
                  threadDirtyRef.current = false
                  setBuilderThreads((prev) => {
                    const next = prev.filter((t) => t.id !== activeThreadId)
                    saveBuilderThreads(next)
                    return next
                  })
                } else {
                  threadDirtyRef.current = true
                }
                setTurns(nextTurns)
                onToast?.('已移除该条消息', 'info')
              }}
            />
          </>
        )}
      </PortalMenu>
    </div>
  )
}
