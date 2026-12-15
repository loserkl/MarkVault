import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Braces,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  ExternalLink,
  History,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2
} from 'lucide-react'
import type {
  AiChatMessage,
  AiConfig,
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
import { useOfflineAppBridge } from '../../hooks/useOfflineAppBridge'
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
  FilterChip,
  IconButton,
  MenuItem,
  Popover,
  PortalMenu,
  SegmentedControl,
  Switch,
  TextField,
  useConfirm
} from '../../ui'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { AiModelSwitcher } from './AiModelSwitcher'
import { PluginIcon } from '../PluginIcon'
import { SplitPane } from '../workbench/SplitPane'

type BuilderGoalMode = 'offline' | 'ai'

interface BuilderTurn {
  id: string
  role: 'user' | 'assistant'
  text: string
  rawContent: string
  parsedDraft?: AiGeneratedExtensionDraft
  parseError?: string
  truncated?: boolean
}

interface BuilderThread {
  id: string
  title: string
  mode: BuilderGoalMode
  updatedAt: number
  turns: BuilderTurn[]
  draft: AiGeneratedExtensionDraft | null
}

const BUILDER_THREADS_KEY = 'mv:ai-builder-threads:v1'

function loadBuilderThreads(): BuilderThread[] {
  try {
    const raw = localStorage.getItem(BUILDER_THREADS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((t): t is BuilderThread => Boolean(t && typeof t.id === 'string' && Array.isArray(t.turns)))
      .slice(0, 8)
  } catch {
    return []
  }
}

function saveBuilderThreads(list: BuilderThread[]): void {
  try {
    localStorage.setItem(BUILDER_THREADS_KEY, JSON.stringify(list.slice(0, 8)))
  } catch {
    // Ignore storage quota cleanly
  }
}

interface AiPluginBuilderPanelProps {
  editingManifest?: PluginManifest | null
  editingHtmlSource?: string | null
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

function estimateCodeBytesInReply(raw: string): number {
  const idx = raw.indexOf('```')
  if (idx < 0) return 0
  return Math.max(0, raw.length - idx)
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
  const [goalMode, setGoalMode] = useState<BuilderGoalMode>('offline')
  const [turns, setTurns] = useState<BuilderTurn[]>([])
  const [composer, setComposer] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingPreviewText, setStreamingPreviewText] = useState('')
  const [streamingCodeBytes, setStreamingCodeBytes] = useState(0)
  const [continuationHop, setContinuationHop] = useState(0)
  const [builderError, setBuilderError] = useState('')

  const [draft, setDraft] = useState<AiGeneratedExtensionDraft | null>(() =>
    editingManifest ? buildDraftFromExisting(editingManifest, editingHtmlSource) : null
  )
  const [builderThreads, setBuilderThreads] = useState<BuilderThread[]>(() => loadBuilderThreads())
  const [activeThreadId, setActiveThreadId] = useState<string>(
    () => `bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  )
  const [previewTab, setPreviewTab] = useState<'try' | 'config'>('try')
  const [installing, setInstalling] = useState(false)
  const [installedId, setInstalledId] = useState<string | null>(null)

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
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null)
  const lastEditSigRef = useRef<string | null>(null)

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

  const { theme } = useOfflineAppBridge(previewIframeRef, {
    pluginId: draft?.manifest.id ?? 'preview-draft',
    pluginName: draft?.manifest.name,
    onRequestAiConsent: handlePreviewAiConsent,
    onToast
  })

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
      setDraft(loaded)
      setGoalMode(loaded.extensionKind === 'ai-tool' ? 'ai' : 'offline')
      setPreviewTab('try')
      setInstalledId(null)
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
  }, [editingHtmlSource, editingManifest])

  useEffect(() => {
    setCheckReport(null)
    setChecking(false)
    if (!draft) return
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

  useEffect(() => {
    chatScrollRef.current?.scrollTo({ top: chatScrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns, streamingPreviewText])

  useEffect(() => {
    return () => {
      streamRef.current?.abort()
      testStreamRef.current?.abort()
    }
  }, [])

  const stopBuilderStream = useCallback(() => {
    streamRef.current?.abort()
    streamRef.current = null
    setStreaming(false)
    setStreamingPreviewText('')
    setStreamingCodeBytes(0)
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
            const merged = initialAccumulated
              ? stitchAiBuilderContinuation(initialAccumulated, chunkAcc)
              : chunkAcc
            setStreamingPreviewText(stripCodeFencesForChatDisplay(merged))
            setStreamingCodeBytes(estimateCodeBytesInReply(merged))
          },
          onDone: ({ fullText }) => {
            const finalChunk = (fullText || chunkAcc).trim()
            const full = initialAccumulated
              ? stitchAiBuilderContinuation(initialAccumulated, finalChunk)
              : finalChunk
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
              parsedDraft: parsed.ok ? parsed.draft : undefined,
              parseError: parsed.ok ? undefined : parsed.error,
              truncated: !parsed.ok ? parsed.truncated : false
            }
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
            setStreamingCodeBytes(0)
            setContinuationHop(0)
            streamRef.current = null
          },
          onError: (err) => {
            setBuilderError(err || '生成失败，请检查模型连接后重试')
            setStreaming(false)
            setStreamingPreviewText('')
            setStreamingCodeBytes(0)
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
      setStreaming(true)
      setStreamingPreviewText(turn.text)
      setStreamingCodeBytes(estimateCodeBytesInReply(turn.rawContent))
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

  const sendMessage = useCallback(
    (rawText: string, explicitMode?: BuilderGoalMode | 'repair') => {
      const prompt = rawText.trim()
      if (!prompt || streaming) return
      if (!configured) {
        setBuilderError('尚未配置 AI 模型，请先前往主窗口「设置 → AI 模型」接入云端模型或本机服务。')
        onToast?.('请先在设置中配置 AI 模型', 'info')
        return
      }

      const mode = explicitMode ?? goalMode
      setBuilderError('')
      setInstalledId(null)
      if (mode !== 'repair') setComposer('')
      setStreaming(true)
      setStreamingPreviewText('')
      setStreamingCodeBytes(0)
      setContinuationHop(0)

      const userTurn: BuilderTurn = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: prompt,
        rawContent: prompt
      }
      const nextTurns = [...turns, userTurn]
      setTurns(nextTurns)

      const systemPrompt = mode === 'repair' && draft?.extensionKind === 'script'
        ? '你是 MarkVault 脚本维护助手。仅修复沙箱内的文本处理脚本，输出完整的 kind 为 script 的 JSON，不访问外部服务。'
        : AI_EXTENSION_BUILDER_SYSTEM_PROMPT
      const messages: AiChatMessage[] = [{ role: 'system', content: systemPrompt }]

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
          ? `\n\n当前扩展 HTML 源码：\n\`\`\`html\n${draft.htmlSource.slice(0, 28000)}\n\`\`\``
          : ''
        const snapshot = `\`\`\`json\n${snapshotMeta}\n\`\`\`${htmlBlock}`
        if (mode === 'repair') {
          messages.push({ role: 'user', content: `待修复的插件草稿\n${snapshot}` })
        } else {
          messages.push({
            role: 'system',
            content: `当前已有 AI 扩展插件草稿，请在此基础上按用户的新要求升级，保持代码精炼（复用内置 .mv-* 类名，不要写冗长重复 CSS）并确保完整闭合 </html>：\n${snapshot}`
          })
        }
      }

      const recent = mode === 'repair' ? [userTurn] : nextTurns.slice(-6)
      for (let i = 0; i < recent.length; i++) {
        const t = recent[i]
        if (!t.rawContent) continue
        if (mode !== 'repair' && i === recent.length - 1 && t.role === 'user') {
          const modeHint =
            mode === 'offline'
              ? '\n\n（请生成 kind: "html-app" 的本地交互工具扩展：复用内置 .mv-app / .mv-toolbar / .mv-split / .mv-pane / .mv-btn / .mv-editor / .mv-status 类名，纯白精致、自带示例数据、接入 window.MarkVault.copy / insertToNote，保持代码精炼完整闭合。）'
              : '\n\n（请生成 kind: "ai-tool" 的 AI 助手扩展，包含实用参数表单 fields、高质量 systemPrompt 与 promptTemplate。）'
          messages.push({ role: 'user', content: `${t.rawContent}${modeHint}` })
        } else {
          messages.push({
            role: t.role,
            content: t.role === 'assistant' ? t.text : t.rawContent
          })
        }
      }

      runBuilderStreamPipeline(messages, '', 0, draft)
    },
    [configured, draft, goalMode, onToast, runBuilderStreamPipeline, streaming, turns]
  )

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
            setTestOutput(acc)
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
    setTurns([])
    setDraft(null)
    setBuilderError('')
    setInstalledId(null)
    setComposer('')
    setActiveThreadId(`bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`)
    onClearEditing?.()
  }

  // Persist completed studio conversations so users can jump between ongoing extension builds
  useEffect(() => {
    if (streaming || (turns.length === 0 && !draft)) return
    const firstUserText = turns.find((t) => t.role === 'user')?.text?.trim() ?? ''
    const title =
      draft?.manifest.name ||
      editingManifest?.name ||
      (firstUserText ? firstUserText.replace(/\s+/g, ' ').slice(0, 24) : 'AI 扩展对话')
    setBuilderThreads((prev) => {
      const nextThread: BuilderThread = {
        id: activeThreadId,
        title,
        mode: goalMode,
        updatedAt: Date.now(),
        turns: turns.slice(-12),
        draft
      }
      const next = [nextThread, ...prev.filter((t) => t.id !== activeThreadId)].slice(0, 8)
      saveBuilderThreads(next)
      return next
    })
  }, [activeThreadId, draft, editingManifest?.name, goalMode, streaming, turns])

  const handleSelectBuilderThread = (thread: BuilderThread) => {
    if (streaming || thread.id === activeThreadId) return
    onClearEditing?.()
    setActiveThreadId(thread.id)
    setGoalMode(thread.mode)
    setTurns(thread.turns)
    setDraft(thread.draft)
    setBuilderError('')
    setInstalledId(null)
    setPreviewTab('try')
  }

  const updateDraftManifest = (patch: Partial<PluginManifest>) => {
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
            `mv-offline-app://preview/${encodeURIComponent(token)}?theme=${theme}&v=${iframeRefreshKey}`
          )
        }
      })
      .catch(() => {
        if (alive) setPreviewFrameUrl('')
      })
    return () => {
      alive = false
    }
  }, [draft?.extensionKind, draft?.htmlSource, iframeRefreshKey, theme])

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <SplitPane
        mode="split"
        className="flex-1 min-h-0"
        first={
          <div className="h-full flex flex-col min-h-0 bg-window">
            {/* Feather-light 1-row Studio header */}
            <div className="shrink-0 px-4 py-2 border-b border-hairline flex items-center justify-between gap-2 bg-window">
              <SegmentedControl<BuilderGoalMode>
                size="sm"
                value={goalMode}
                onChange={setGoalMode}
                options={[
                  { value: 'offline', label: '本地工具' },
                  { value: 'ai', label: 'AI 助手' }
                ]}
              />
              <div className="flex items-center gap-1 min-w-0">
                {(turns.length > 0 || draft) && (
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={handleResetBuilder}
                  >
                    重来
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

            {/* Persistent Studio Active Conversations Strip */}
            {(builderThreads.length > 0 || turns.length > 0 || streaming) && (
              <div className="h-9 px-3 border-b border-hairline bg-window flex items-center gap-1.5 shrink-0">
                <span className="text-micro font-medium text-tertiary shrink-0">正在对话</span>
                <div className="mv-codex-thread-strip flex-1 min-w-0 flex items-center gap-1 overflow-x-auto">
                  {!builderThreads.some((t) => t.id === activeThreadId) && (turns.length > 0 || streaming) && (
                    <button
                      type="button"
                      data-composite-row
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-subtle text-primary font-medium text-caption shrink-0 max-w-[140px]"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          streaming ? 'bg-accent mv-pulse-dot' : 'bg-ink'
                        }`}
                      />
                      <span className="truncate">{draft?.manifest.name || '新扩展对话'}</span>
                    </button>
                  )}
                  {builderThreads.map((th) => {
                    const isActive = th.id === activeThreadId
                    const isLiveStreaming = Boolean(isActive && streaming)
                    return (
                      <button
                        key={th.id}
                        type="button"
                        data-composite-row
                        disabled={streaming && !isActive}
                        onClick={() => handleSelectBuilderThread(th)}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-caption shrink-0 max-w-[140px] transition-colors ${
                          isActive
                            ? 'bg-subtle text-primary font-medium'
                            : 'text-secondary hover:bg-subtle/60 hover:text-primary'
                        }`}
                      >
                        {(isLiveStreaming || isActive) && (
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isLiveStreaming ? 'bg-accent mv-pulse-dot' : 'bg-ink'
                            }`}
                          />
                        )}
                        <span className="truncate">{th.title}</span>
                      </button>
                    )
                  })}
                </div>
                <IconButton size="xs" label="新建扩展对话" onClick={handleResetBuilder}>
                  <Plus className="w-3 h-3" strokeWidth={1.75} />
                </IconButton>
              </div>
            )}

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
              className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-4"
            >
              {turns.length === 0 ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="text-headline font-semibold tracking-[-0.015em] text-primary">
                      {goalMode === 'offline'
                        ? '像 JSON 工具一样，用对话做出 AI 扩展插件'
                        : '用对话定制专属 AI 助手扩展'}
                    </div>
                    <p className="text-caption text-tertiary leading-relaxed">
                      {goalMode === 'offline'
                        ? 'AI 帮你写出原生交互界面与本地算法，安装后秒开运行、支持复制粘贴与一键插入笔记。'
                        : 'AI 自动生成参数表单与提示词模板，每次使用时调用模型流式处理，适合周报、翻译与审查。'}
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
                        className="group mv-codex-starter text-left rounded-xl px-3 py-2.5 flex items-start gap-2.5"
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
                              className="w-3 h-3 text-tertiary opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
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
                      className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={
                          turn.role === 'user'
                            ? 'max-w-[88%] rounded-xl rounded-br-sm px-3.5 py-2 bg-subtle/80 text-footnote text-primary leading-relaxed space-y-1.5 select-text'
                            : 'max-w-[94%] border-l-2 border-separator pl-3 py-0.5 text-footnote text-primary leading-relaxed space-y-1.5 select-text'
                        }
                      >
                        <div className="whitespace-pre-wrap break-words">{turn.text}</div>
                        {turn.parsedDraft && (
                          <div className="inline-flex items-center gap-1.5 pt-0.5 text-caption text-success font-medium">
                            <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                            <span>
                              已更新右侧预览 · {turn.parsedDraft.manifest.name}
                            </span>
                          </div>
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
                    </div>
                  ))}
                  {streaming && (
                    <div className="flex justify-start">
                      <div className="max-w-[94%] border-l-2 border-accent/60 pl-3 py-0.5 text-caption text-secondary space-y-1.5">
                        <div className="flex items-center gap-1.5 text-primary font-medium">
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                          />
                          <span>
                            {continuationHop > 0
                              ? `代码较长，正在自动续写补全（第 ${continuationHop}/2 次）…`
                              : streamingCodeBytes > 0
                                ? `正在编写扩展界面与逻辑（${(streamingCodeBytes / 1024).toFixed(1)} KB）…`
                                : '正在构思扩展方案…'}
                          </span>
                        </div>
                        {streamingPreviewText && (
                          <div className="whitespace-pre-wrap break-words text-primary">
                            {streamingPreviewText}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
              {builderError && (
                <div className="rounded-lg border border-danger/30 bg-danger-soft/40 px-3 py-2 text-caption text-danger">
                  {builderError}
                </div>
              )}
            </div>

            {/* Quick refinement chips after draft exists */}
            {draft && !streaming && (
              <div className="shrink-0 px-4 pt-1 flex flex-wrap items-center gap-1.5">
                {(draft.extensionKind === 'html-app'
                  ? ['加一个搜索/过滤框', '增加一键插入当前笔记', '增加更多格式化选项']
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

            {/* Floating Codex Composer with Bottom-Docked Model & Reasoning */}
            <div className="shrink-0 mv-codex-dock px-4 pb-3 pt-2">
              <div className="mv-codex-composer rounded-xl px-3.5 pt-3 pb-2.5 flex flex-col gap-2">
                <textarea
                  rows={2}
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      sendMessage(composer)
                    }
                  }}
                  placeholder={
                    draft
                      ? '继续提需求，例如：加个历史记录、美化排版、加个导出按钮…'
                      : goalMode === 'offline'
                        ? '描述你想做的工具扩展，例如：XML/YAML 格式化器、SQL 参数还原、科学计算器…'
                        : '描述你想做的 AI 助手扩展，例如：合同审查助手、高情商回复工具…'
                  }
                  className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none leading-relaxed select-text"
                />
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1 min-w-0 flex-wrap">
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
                      variant="danger"
                      aria-label="停止生成"
                      className="mv-codex-send-btn"
                      onClick={stopBuilderStream}
                    >
                      <Square className="w-3 h-3 fill-current" strokeWidth={2} />
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="primary"
                      aria-label={draft ? '继续迭代插件' : '发送生成插件'}
                      disabled={!composer.trim()}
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
          <div className="h-full flex flex-col min-h-0 mv-codex-canvas p-3">
            {!draft ? (
              <div className="flex-1 overflow-y-auto mv-thin-scroll flex items-center justify-center p-4">
                <div className="mv-codex-stage rounded-xl p-7 max-w-md w-full text-center space-y-5">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-subtle/80 flex items-center justify-center">
                      <Braces className="w-5 h-5 text-primary" strokeWidth={1.75} />
                    </div>
                    <div className="space-y-1 max-w-xs">
                      <div className="text-headline font-semibold tracking-[-0.01em] text-primary">
                        实时交互预览台
                      </div>
                      <p className="text-caption text-tertiary leading-relaxed">
                        在左侧描述你想要的工具，生成的 AI 扩展会在这里以 MarkVault 原生风格运行，满意后再一键安装。
                      </p>
                    </div>
                  </div>

                  {installedAiExtensions.length > 0 && onSelectExistingPlugin && (
                    <div className="text-left space-y-2 pt-3 border-t border-hairline">
                      <div className="text-caption font-medium text-secondary px-0.5">
                        或继续迭代已有 AI 扩展（支持一键回退历史版本）：
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {installedAiExtensions.map((rec) => (
                          <button
                            key={rec.manifest.id}
                            type="button"
                            data-composite-row
                            onClick={() => onSelectExistingPlugin(rec.manifest)}
                            className="group mv-codex-starter rounded-xl px-2.5 py-2 flex items-center gap-2 text-left"
                          >
                            <div className="w-6 h-6 rounded-md bg-window border border-hairline text-primary flex items-center justify-center shrink-0">
                              <PluginIcon icon={rec.manifest.icon} className="w-3.5 h-3.5" colored={false} />
                            </div>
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
            ) : (
              <div className="mv-codex-stage flex-1 min-h-0 flex flex-col rounded-xl overflow-hidden">
                {/* Draft header */}
                <div className="shrink-0 px-4 py-2 border-b border-hairline bg-window flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <PluginIcon icon={draft.manifest.icon} className="w-4 h-4 text-accent shrink-0" />
                    <span className="text-footnote font-semibold text-primary truncate">
                      {draft.manifest.name}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-caption font-medium shrink-0 bg-accent-soft text-accent">
                      AI 扩展
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {snapshots.length > 0 && (
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<History className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={(e) => {
                          setSnapshotsAnchor(e.currentTarget)
                          setSnapshotsOpen((v) => !v)
                        }}
                      >
                        历史版本 ({snapshots.length})
                      </Button>
                    )}
                    {draft.extensionKind === 'html-app' && previewTab === 'try' && (
                      <Button
                        size="xs"
                        variant="plain"
                        icon={<RotateCcw className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => setIframeRefreshKey((k) => k + 1)}
                      >
                        重置
                      </Button>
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
                  </div>
                </div>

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
                          <div className="rounded-xl border border-separator bg-window p-3.5 space-y-1.5 select-text">
                            <div className="text-caption font-semibold text-secondary">试跑结果</div>
                            <AiMarkdownRenderer text={testOutput} streaming={testRunning} />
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
                              <span className="text-tertiary tabular-nums">
                                {Math.max(1, Math.round((draft.htmlSource?.length ?? 0) / 1024))} KB
                              </span>
                            </div>
                            <textarea
                              rows={13}
                              value={draft.htmlSource ?? ''}
                              onChange={(e) => {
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
                <div className="shrink-0 px-4 py-2.5 border-t border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
                  <Button
                    size="xs"
                    variant="plain"
                    loading={checking}
                    disabled={streaming || testRunning || installing}
                    title="本地生成样例并自检，不调用 AI、不安装插件"
                    icon={<ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleSelfCheck()}
                  >
                    本地自检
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
                          icon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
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
    </div>
  )
}
