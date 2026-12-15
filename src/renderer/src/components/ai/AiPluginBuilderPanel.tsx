import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Code2,
  ExternalLink,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2,
  Wrench
} from 'lucide-react'
import type {
  AiChatMessage,
  AiConfig,
  AiModelTier,
  PluginCategory,
  PluginIconName,
  PluginManifest
} from '@shared/types'
import {
  AI_EXTENSION_BUILDER_SYSTEM_PROMPT,
  AI_EXTENSION_STARTERS,
  injectOfflineCspIntoHtml,
  parseAiGeneratedExtension,
  renderAiPluginPrompt,
  type AiGeneratedExtensionDraft,
  type AiGeneratedExtensionKind
} from '@shared/ai/aiPluginRuntime'
import { aiClient, isAiConfigured, type RunningAiStreamHandle } from '../../services/ai/aiClient'
import { executeSandboxedScriptPlugin } from '../../utils/pluginRuntime'
import {
  Button,
  DropdownSelect,
  FilterChip,
  SegmentedControl,
  Switch,
  TextField
} from '../../ui'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { AiModelSwitcher } from './AiModelSwitcher'
import { PluginIcon } from '../PluginIcon'
import { SplitPane } from '../workbench/SplitPane'

interface BuilderTurn {
  id: string
  role: 'user' | 'assistant'
  text: string
  rawContent: string
  parsedDraft?: AiGeneratedExtensionDraft
  parseError?: string
}

interface AiPluginBuilderPanelProps {
  editingManifest?: PluginManifest | null
  editingHtmlSource?: string | null
  onClearEditing?: () => void
  onInstallManifest: (manifest: PluginManifest) => Promise<boolean | void>
  onInstallAiHtmlApp?: (manifest: PluginManifest, htmlSource: string) => Promise<boolean | void>
  onOpenPlugin: (pluginId: string) => void
  onToast?: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const ICON_OPTIONS: Array<{ value: PluginIconName; label: string }> = [
  { value: 'sparkles', label: '星光 Sparkles' },
  { value: 'wand', label: '魔棒 Wand' },
  { value: 'layout-grid', label: '应用 Grid' },
  { value: 'code', label: '代码 Code' },
  { value: 'braces', label: 'JSON Braces' },
  { value: 'database', label: '数据 Database' },
  { value: 'table', label: '表格 Table' },
  { value: 'file-text', label: '文档 Document' },
  { value: 'quote', label: '引用 Quote' },
  { value: 'clock', label: '计时 Clock' },
  { value: 'hourglass', label: '倒计时 Hourglass' },
  { value: 'wallet', label: '账本 Wallet' },
  { value: 'hash', label: '脚本 Hash' },
  { value: 'terminal', label: '终端 Terminal' },
  { value: 'ruler', label: '标尺 Ruler' },
  { value: 'sticky-note', label: '便签 Sticky' }
]

const CATEGORY_OPTIONS: Array<{ value: PluginCategory; label: string }> = [
  { value: 'text', label: '文本处理' },
  { value: 'format', label: '效率格式' },
  { value: 'data', label: '数据处理' },
  { value: 'developer', label: '开发工具' }
]

const TIER_OPTIONS: Array<{ value: AiModelTier; label: string }> = [
  { value: 'main', label: '主力对话模型' },
  { value: 'fast', label: '快速轻量模型' },
  { value: 'reasoning', label: '深度推理模型' }
]

function stripCodeFencesForChatDisplay(raw: string): string {
  const withoutBlocks = raw
    .replace(/```(?:json|html|markvault-plugin|javascript|js)?\s*\n[\s\S]*?```/gi, '')
    .trim()
  return withoutBlocks || '已根据你的需求生成扩展方案，请在右侧实时试跑或继续提出修改意见。'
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

function extensionKindLabel(kind: AiGeneratedExtensionKind): { label: string; cls: string } {
  if (kind === 'html-app') {
    return { label: '交互小应用', cls: 'bg-accent-soft text-accent' }
  }
  if (kind === 'script') {
    return {
      label: 'JS 沙箱脚本',
      cls: 'bg-[var(--mv-fill-important-soft)] text-[var(--mv-fill-important)]'
    }
  }
  return { label: 'AI 智能扩展', cls: 'bg-success-soft text-success' }
}

export const AiPluginBuilderPanel: React.FC<AiPluginBuilderPanelProps> = ({
  editingManifest,
  editingHtmlSource,
  onClearEditing,
  onInstallManifest,
  onInstallAiHtmlApp,
  onOpenPlugin,
  onToast
}) => {
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [sessionModel, setSessionModel] = useState<{ profileId: string; model: string } | null>(null)
  const [preferredKind, setPreferredKind] = useState<'auto' | AiGeneratedExtensionKind>('auto')
  const [turns, setTurns] = useState<BuilderTurn[]>([])
  const [composer, setComposer] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingPreviewText, setStreamingPreviewText] = useState('')
  const [builderError, setBuilderError] = useState('')

  const [draft, setDraft] = useState<AiGeneratedExtensionDraft | null>(() =>
    editingManifest ? buildDraftFromExisting(editingManifest, editingHtmlSource) : null
  )
  const [previewTab, setPreviewTab] = useState<'try' | 'config'>('try')
  const [installing, setInstalling] = useState(false)
  const [installedId, setInstalledId] = useState<string | null>(null)

  // Live Test Bench state
  const [testInput, setTestInput] = useState('')
  const [testFields, setTestFields] = useState<Record<string, string | boolean>>({})
  const [testOutput, setTestOutput] = useState('')
  const [testRunning, setTestRunning] = useState(false)
  const [testError, setTestError] = useState('')
  const [iframeRefreshKey, setIframeRefreshKey] = useState(0)

  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const testStreamRef = useRef<RunningAiStreamHandle | null>(null)
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const lastEditIdRef = useRef<string | null>(null)

  const configured = isAiConfigured(aiConfig)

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

  // Sync incoming editingManifest when user clicks "AI 改造"
  useEffect(() => {
    if (!editingManifest) {
      lastEditIdRef.current = null
      return
    }
    const sig = `${editingManifest.id}:${editingHtmlSource?.length ?? 0}`
    if (lastEditIdRef.current === sig) return
    lastEditIdRef.current = sig
    const loaded = buildDraftFromExisting(editingManifest, editingHtmlSource)
    if (loaded) {
      setDraft(loaded)
      setPreferredKind(loaded.extensionKind)
      setPreviewTab('try')
      setInstalledId(null)
      setTurns([
        {
          id: `edit-init-${Date.now()}`,
          role: 'assistant',
          text: `已载入现有扩展「${editingManifest.name}」。告诉我你想怎样改进它的功能、表单选项、提示词或界面样式，我会保留原插件并直接迭代更新。`,
          rawContent: '',
          parsedDraft: loaded
        }
      ])
    }
  }, [editingHtmlSource, editingManifest])

  // Sync test bench defaults whenever draft changes
  useEffect(() => {
    if (!draft) return
    setTestInput(draft.manifest.sampleInput ?? '')
    const initFields: Record<string, string | boolean> = {}
    for (const f of draft.manifest.aiConfig?.fields ?? []) {
      initFields[f.id] = f.type === 'toggle' ? f.defaultValue === 'true' : f.defaultValue ?? f.options?.[0] ?? ''
    }
    setTestFields(initFields)
    setTestOutput('')
    setTestError('')
    setIframeRefreshKey((k) => k + 1)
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
  }, [])

  const sendMessage = useCallback(
    (rawText: string, explicitKind?: 'auto' | AiGeneratedExtensionKind) => {
      const prompt = rawText.trim()
      if (!prompt || streaming) return
      if (!configured) {
        setBuilderError('尚未配置 AI 模型，请先前往主窗口「设置 → AI 模型」接入云端模型或本机 Ollama。')
        onToast?.('请先在设置中配置 AI 模型', 'info')
        return
      }

      const modeChoice = explicitKind ?? preferredKind
      setBuilderError('')
      setInstalledId(null)
      setComposer('')
      setStreaming(true)
      setStreamingPreviewText('')

      const userTurn: BuilderTurn = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: prompt,
        rawContent: prompt
      }
      const nextTurns = [...turns, userTurn]
      setTurns(nextTurns)

      const messages: AiChatMessage[] = [
        { role: 'system', content: AI_EXTENSION_BUILDER_SYSTEM_PROMPT }
      ]

      // If iterating on an existing draft (especially when loaded via "AI 改造"), provide current manifest as context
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
          ? `\n\n当前 HTML 源码：\n\`\`\`html\n${draft.htmlSource.slice(0, 28000)}\n\`\`\``
          : ''
        messages.push({
          role: 'system',
          content: `当前已有待迭代的插件草稿，请在此基础上按用户的新要求输出更新后的完整方案：\n\`\`\`json\n${snapshotMeta}\n\`\`\`${htmlBlock}`
        })
      }

      // Append recent conversational turns (up to last 6 turns to stay token-efficient)
      const recent = nextTurns.slice(-6)
      for (let i = 0; i < recent.length; i++) {
        const t = recent[i]
        if (!t.rawContent) continue
        if (i === recent.length - 1 && t.role === 'user') {
          const kindHint =
            modeChoice === 'html-app'
              ? '\n\n（请生成 kind: "html-app" 的离线交互式单页小应用插件，确保样式纯白极简精致、功能完整可交互、零外部依赖。）'
              : modeChoice === 'ai-tool'
                ? '\n\n（请生成 kind: "ai-tool" 的 AI 智能扩展插件，包含实用表单项 fields、高质量 systemPrompt 与 promptTemplate。）'
                : modeChoice === 'script'
                  ? '\n\n（请生成 kind: "script" 的零权限本地 JS 转换脚本插件，提供 function transform(input) 与示例输入。）'
                  : ''
          messages.push({ role: 'user', content: `${t.rawContent}${kindHint}` })
        } else {
          messages.push({
            role: t.role,
            content: t.role === 'assistant' ? t.text : t.rawContent
          })
        }
      }

      let acc = ''
      const handle = aiClient.runStream({
        capability: 'plugin.ai-builder',
        tier: 'main',
        profileId: sessionModel?.profileId,
        model: sessionModel?.model,
        messages,
        temperature: 0.4,
        handlers: {
          onDelta: (delta) => {
            acc += delta
            setStreamingPreviewText(stripCodeFencesForChatDisplay(acc))
          },
          onDone: ({ fullText }) => {
            const full = (fullText || acc).trim()
            const parsed = parseAiGeneratedExtension(full, {
              preserveId: editingManifest?.id || draft?.manifest.id
            })
            const assistantTurn: BuilderTurn = {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: stripCodeFencesForChatDisplay(full),
              rawContent: full,
              parsedDraft: parsed.ok ? parsed.draft : undefined,
              parseError: parsed.ok ? undefined : parsed.error
            }
            setTurns((prev) => [...prev, assistantTurn])
            if (parsed.ok) {
              setDraft(parsed.draft)
              setPreviewTab('try')
              onToast?.(`已生成扩展方案「${parsed.draft.manifest.name}」，右侧可立即试跑`, 'success')
            } else {
              setBuilderError(parsed.error)
            }
            setStreaming(false)
            setStreamingPreviewText('')
            streamRef.current = null
          },
          onError: (err) => {
            setBuilderError(err || '生成失败，请检查模型连接后重试')
            setStreaming(false)
            setStreamingPreviewText('')
            streamRef.current = null
          }
        }
      })
      streamRef.current = handle
    },
    [configured, draft, editingManifest?.id, onToast, preferredKind, sessionModel, streaming, turns]
  )

  const handleRunTestBench = useCallback(async () => {
    if (!draft) return
    setTestError('')
    if (draft.extensionKind === 'script') {
      setTestRunning(true)
      try {
        const res = await executeSandboxedScriptPlugin(draft.manifest.scriptCode ?? '', testInput)
        if (res.ok) {
          setTestOutput(res.output)
        } else {
          setTestError(res.error || '脚本执行失败')
        }
      } catch (err) {
        setTestError(err instanceof Error ? err.message : String(err))
      } finally {
        setTestRunning(false)
      }
      return
    }

    if (draft.extensionKind === 'ai-tool' && draft.manifest.aiConfig) {
      if (!configured) {
        setTestError('尚未配置 AI 模型，无法试跑 AI 扩展。')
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
            onToast?.('HTML 应用源码为空，无法安装', 'error')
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
          if (openAfter) {
            onOpenPlugin(draft.manifest.id)
          }
        }
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '安装扩展失败', 'error')
      } finally {
        setInstalling(false)
      }
    },
    [draft, installing, onInstallAiHtmlApp, onInstallManifest, onOpenPlugin, onToast]
  )

  const handleResetBuilder = () => {
    stopBuilderStream()
    testStreamRef.current?.abort()
    setTurns([])
    setDraft(null)
    setBuilderError('')
    setInstalledId(null)
    setComposer('')
    onClearEditing?.()
  }

  const updateDraftManifest = (patch: Partial<PluginManifest>) => {
    setDraft((prev) => (prev ? { ...prev, manifest: { ...prev.manifest, ...patch } } : prev))
    setInstalledId(null)
  }

  const safeIframeSrcDoc = useMemo(() => {
    if (draft?.extensionKind !== 'html-app' || !draft.htmlSource) return ''
    return injectOfflineCspIntoHtml(draft.htmlSource)
  }, [draft])

  const kindBadge = draft ? extensionKindLabel(draft.extensionKind) : null

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
      <SplitPane
        mode="split"
        className="flex-1 min-h-0"
        first={
          <div className="h-full flex flex-col min-h-0 bg-window">
            {/* Builder top bar */}
            <div className="shrink-0 px-4 py-2 border-b border-hairline bg-sidebar/40 flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl<'auto' | AiGeneratedExtensionKind>
                size="sm"
                value={preferredKind}
                onChange={setPreferredKind}
                options={[
                  { value: 'auto', label: '智能匹配' },
                  { value: 'html-app', label: '交互应用' },
                  { value: 'ai-tool', label: 'AI 扩展' },
                  { value: 'script', label: 'JS 脚本' }
                ]}
              />
              <div className="flex items-center gap-1.5">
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
                      onToast?.('请在主窗口「设置 → AI 模型」中管理模型档案', 'info')
                    }}
                  />
                )}
                {(turns.length > 0 || draft) && (
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={handleResetBuilder}
                  >
                    新建对话
                  </Button>
                )}
              </div>
            </div>

            {/* Editing banner */}
            {editingManifest && (
              <div className="shrink-0 px-4 py-2 border-b border-hairline bg-accent-soft/40 flex items-center justify-between gap-2 text-caption">
                <span className="text-primary truncate">
                  正在迭代改造现有扩展：<strong>{editingManifest.name}</strong>
                </span>
                <Button size="xs" variant="plain" onClick={handleResetBuilder}>
                  改为新建
                </Button>
              </div>
            )}

            {/* Chat history or starter inspiration */}
            <div
              ref={chatScrollRef}
              className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3"
            >
              {turns.length === 0 ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-headline font-semibold text-primary">
                      <Sparkles className="w-4 h-4 text-accent" strokeWidth={1.75} />
                      <span>和 AI 对话，定制你的专属插件扩展</span>
                    </div>
                    <p className="text-caption text-secondary leading-relaxed">
                      描述你想要的工具（如计算器、计时器、周报器、审查助手或批量清洗脚本），AI 会自动生成完整扩展并在右侧实时试跑，支持多轮对话微调后一键安装到工作台。
                    </p>
                  </div>

                  {!configured && (
                    <div className="rounded-xl border border-warning/40 bg-warning-soft/40 px-3.5 py-2.5 text-caption text-primary leading-relaxed">
                      尚未连接 AI 模型：请先在主窗口「设置 → AI 模型」接入云端 API 或一键检测本机 Ollama，即可开始对话生成扩展。
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="text-caption font-medium text-tertiary">点一个灵感快速体验</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {AI_EXTENSION_STARTERS.map((starter) => (
                        <button
                          key={starter.label}
                          type="button"
                          data-composite-row
                          onClick={() => {
                            setPreferredKind(starter.preferredKind)
                            if (configured) {
                              sendMessage(starter.prompt, starter.preferredKind)
                            } else {
                              setComposer(starter.prompt)
                            }
                          }}
                          className="text-left rounded-xl border border-separator bg-window hover:border-accent/50 hover:bg-sidebar/40 px-3 py-2.5 transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-footnote font-medium text-primary truncate">
                              {starter.label}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md bg-subtle text-tertiary text-caption shrink-0">
                              {starter.badge}
                            </span>
                          </div>
                          <p className="text-caption text-tertiary line-clamp-2 leading-snug">
                            {starter.prompt}
                          </p>
                        </button>
                      ))}
                    </div>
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
                        className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-footnote leading-relaxed space-y-2 select-text ${
                          turn.role === 'user'
                            ? 'bg-accent-soft/80 text-primary'
                            : 'border border-separator bg-sidebar/40 text-primary'
                        }`}
                      >
                        <div className="whitespace-pre-wrap break-words">{turn.text}</div>
                        {turn.parsedDraft && (
                          <div className="flex items-center gap-1.5 pt-1 text-caption text-success font-medium">
                            <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                            <span>
                              已生成「{turn.parsedDraft.manifest.name}」（
                              {extensionKindLabel(turn.parsedDraft.extensionKind).label}）
                            </span>
                          </div>
                        )}
                        {turn.parseError && (
                          <div className="text-caption text-danger">{turn.parseError}</div>
                        )}
                      </div>
                    </div>
                  ))}
                  {streaming && (
                    <div className="flex justify-start">
                      <div className="max-w-[90%] rounded-xl border border-separator bg-sidebar/40 px-3.5 py-2.5 text-footnote text-secondary space-y-1.5">
                        <div className="flex items-center gap-2 text-caption text-accent font-medium">
                          <Sparkles className="w-3.5 h-3.5 animate-pulse" strokeWidth={1.75} />
                          <span>正在设计并生成插件扩展代码…</span>
                        </div>
                        {streamingPreviewText && (
                          <div className="text-caption text-secondary whitespace-pre-wrap break-words">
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

            {/* Quick follow-up chips once a draft exists */}
            {draft && !streaming && (
              <div className="shrink-0 px-4 pt-2 flex flex-wrap items-center gap-1.5">
                {(draft.extensionKind === 'html-app'
                  ? ['界面更精致、加一键复制结果', '增加导入示例数据按钮', '加一个统计摘要卡片']
                  : draft.extensionKind === 'ai-tool'
                    ? ['增加一个语气风格下拉选项', '把输出改得更结构化带表格', '补充一个更真实的示例输入']
                    : ['处理空行和异常边界', '附带统计信息输出', '增加注释和更丰富的示例']
                ).map((chip) => (
                  <FilterChip
                    key={chip}
                    type="button"
                    active={false}
                    onClick={() => sendMessage(chip)}
                  >
                    + {chip}
                  </FilterChip>
                ))}
              </div>
            )}

            {/* Composer */}
            <div className="shrink-0 p-3 border-t border-hairline bg-window">
              <div className="rounded-xl border border-separator focus-within:border-accent/60 bg-window p-2 flex flex-col gap-2 transition-colors">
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
                      ? '继续和 AI 提修改意见（如：加一个参数选项、改配色、补充导出功能）…'
                      : '描述你想做的插件扩展，例如：帮我做一个带图表的倒计时/房贷计算器/周报生成器…'
                  }
                  className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none leading-relaxed select-text"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption text-tertiary">Enter 发送 · Shift+Enter 换行</span>
                  {streaming ? (
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={<Square className="w-3 h-3 fill-current" />}
                      onClick={stopBuilderStream}
                    >
                      停止
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={!composer.trim()}
                      icon={<Send className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => sendMessage(composer)}
                    >
                      {draft ? '继续迭代' : '生成扩展'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        }
        second={
          <div className="h-full flex flex-col min-h-0 bg-sidebar/20">
            {!draft ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-4">
                <div className="w-12 h-12 rounded-xl border border-separator bg-window flex items-center justify-center shadow-sm">
                  <Layers className="w-6 h-6 text-accent" strokeWidth={1.75} />
                </div>
                <div className="space-y-1 max-w-sm">
                  <div className="text-headline font-semibold text-primary">
                    右侧将实时呈现你的扩展预览
                  </div>
                  <p className="text-caption text-secondary leading-relaxed">
                    生成后你可以直接在这里交互操作、试跑 AI 输出或查看源码，确认好用再一键安装到工作台。
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2.5 w-full max-w-md pt-2 text-left">
                  <div className="rounded-xl border border-separator bg-window p-3 space-y-1">
                    <div className="text-caption font-semibold text-accent">交互小应用</div>
                    <p className="text-caption text-tertiary leading-snug">
                      完整可视化界面，计算器、计时器、图表，100% 离线沙箱运行
                    </p>
                  </div>
                  <div className="rounded-xl border border-separator bg-window p-3 space-y-1">
                    <div className="text-caption font-semibold text-success">AI 智能扩展</div>
                    <p className="text-caption text-tertiary leading-snug">
                      结构化参数表单 + 提示词模板，独立窗口流式生成与追问
                    </p>
                  </div>
                  <div className="rounded-xl border border-separator bg-window p-3 space-y-1">
                    <div className="text-caption font-semibold text-primary">JS 沙箱脚本</div>
                    <p className="text-caption text-tertiary leading-snug">
                      毫秒级离线文本转换、脱敏、正则提取，零权限 Worker 运行
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Draft preview header */}
                <div className="shrink-0 px-4 py-2.5 border-b border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg border border-separator bg-sidebar/50 flex items-center justify-center shrink-0">
                      <PluginIcon icon={draft.manifest.icon} className="w-4 h-4 text-accent" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-footnote font-semibold text-primary truncate">
                          {draft.manifest.name}
                        </span>
                        {kindBadge && (
                          <span className={`px-1.5 py-0.5 rounded-full text-caption font-medium shrink-0 ${kindBadge.cls}`}>
                            {kindBadge.label}
                          </span>
                        )}
                      </div>
                      <div className="text-caption text-tertiary truncate">
                        {draft.manifest.description}
                      </div>
                    </div>
                  </div>
                  <SegmentedControl<'try' | 'config'>
                    size="sm"
                    value={previewTab}
                    onChange={setPreviewTab}
                    options={[
                      { value: 'try', label: '实时试跑' },
                      { value: 'config', label: '微调配置' }
                    ]}
                  />
                </div>

                {/* Preview Body */}
                <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                  {previewTab === 'try' ? (
                    draft.extensionKind === 'html-app' ? (
                      <div className="flex-1 min-h-0 flex flex-col p-3 gap-2">
                        <div className="flex items-center justify-between text-caption text-tertiary px-1">
                          <span>实时交互预览（离线 CSP 沙箱，已拦截外联请求）</span>
                          <Button
                            size="xs"
                            variant="plain"
                            icon={<RotateCcw className="w-3 h-3" strokeWidth={1.75} />}
                            onClick={() => setIframeRefreshKey((k) => k + 1)}
                          >
                            重新加载
                          </Button>
                        </div>
                        <div className="flex-1 min-h-0 rounded-xl border border-separator bg-window overflow-hidden shadow-sm">
                          <iframe
                            key={iframeRefreshKey}
                            title={`${draft.manifest.name} 实时预览`}
                            sandbox="allow-scripts allow-forms"
                            srcDoc={safeIframeSrcDoc}
                            className="w-full h-full border-0 bg-white"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3">
                        {/* Form fields preview for ai-tool */}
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

                        {/* Input box + test button */}
                        <div className="rounded-xl border border-separator bg-window p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption font-semibold text-secondary">
                              {draft.manifest.aiConfig?.inputLabel || '测试输入'}
                            </span>
                            <Button
                              size="xs"
                              variant="primary"
                              loading={testRunning}
                              icon={<Play className="w-3 h-3" strokeWidth={2} />}
                              onClick={() => void handleRunTestBench()}
                            >
                              {draft.extensionKind === 'script' ? '沙箱试跑' : '试运行测试'}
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
                            {draft.extensionKind === 'script' ? (
                              <pre className="text-caption font-mono text-primary whitespace-pre-wrap break-words leading-relaxed">
                                {testOutput}
                              </pre>
                            ) : (
                              <AiMarkdownRenderer text={testOutput} streaming={testRunning} />
                            )}
                          </div>
                        )}
                      </div>
                    )
                  ) : (
                    /* Config fine-tune tab */
                    <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3">
                      <div className="rounded-xl border border-separator bg-window p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-caption font-medium text-secondary block">扩展名称</label>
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

                      {draft.extensionKind === 'ai-tool' && draft.manifest.aiConfig && (
                        <div className="rounded-xl border border-separator bg-window p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption font-semibold text-primary flex items-center gap-1.5">
                              <Wand2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                              <span>AI 提示词与模型档位</span>
                            </span>
                            <div className="w-40">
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
                          <div className="space-y-1">
                            <label className="text-caption font-medium text-secondary block">
                              系统角色提示词 (systemPrompt)
                            </label>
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
                          </div>
                          <div className="space-y-1">
                            <label className="text-caption font-medium text-secondary block">
                              用户提示词模板（支持 {'{{input}}'} 与字段 ID 占位）
                            </label>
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
                        </div>
                      )}

                      {draft.extensionKind === 'html-app' && (
                        <div className="rounded-xl border border-separator bg-window p-3.5 space-y-1.5">
                          <div className="flex items-center justify-between text-caption">
                            <span className="font-semibold text-primary flex items-center gap-1.5">
                              <Code2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                              <span>单页 HTML 源码</span>
                            </span>
                            <span className="text-tertiary tabular-nums">
                              {Math.max(1, Math.round((draft.htmlSource?.length ?? 0) / 1024))} KB
                            </span>
                          </div>
                          <textarea
                            rows={12}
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
                      )}

                      {draft.extensionKind === 'script' && (
                        <div className="rounded-xl border border-separator bg-window p-3.5 space-y-1.5">
                          <div className="text-caption font-semibold text-primary flex items-center gap-1.5">
                            <Wrench className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                            <span>沙箱脚本源码 (function transform(input))</span>
                          </div>
                          <textarea
                            rows={10}
                            value={draft.manifest.scriptCode ?? ''}
                            onChange={(e) => updateDraftManifest({ scriptCode: e.target.value })}
                            className="w-full rounded-lg border border-separator bg-sidebar/30 px-2.5 py-2 text-caption font-mono text-primary focus:outline-none focus:border-accent/60 select-text"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Sticky install bar */}
                <div className="shrink-0 px-4 py-2.5 border-t border-hairline bg-window flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-caption text-tertiary">
                    <ShieldCheck className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={1.75} />
                    <span>
                      {draft.extensionKind === 'html-app'
                        ? '本地离线运行 · 自动注入严格 CSP 禁外联'
                        : draft.extensionKind === 'script'
                          ? '零权限 Worker 沙箱 · 不访问网络与磁盘'
                          : '独立插件窗口 · 支持追问微调与随时 AI 改造'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {installedId ? (
                      <Button
                        size="sm"
                        variant="primary"
                        icon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
                        onClick={() => onOpenPlugin(installedId)}
                      >
                        立即打开使用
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
                          {editingManifest ? '保存并打开' : '安装并立即打开'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        }
      />
    </div>
  )
}
