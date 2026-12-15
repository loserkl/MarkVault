import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Braces,
  Check,
  Code2,
  ExternalLink,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2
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
  parseAiGeneratedExtension,
  renderAiPluginPrompt,
  type AiGeneratedExtensionDraft
} from '@shared/ai/aiPluginRuntime'
import { useOfflineAppBridge } from '../../hooks/useOfflineAppBridge'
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

type BuilderGoalMode = 'offline' | 'ai'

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
    .replace(/```(?:json|html|markvault-plugin|javascript|js)?\s*\n[\s\S]*?```/gi, '')
    .trim()
  return cleaned || '已生成插件，可直接在右侧交互试跑，或继续提修改意见。'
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
  onClearEditing,
  onSwitchManualMode,
  onInstallManifest,
  onInstallAiHtmlApp,
  onOpenPlugin,
  onToast
}) => {
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [sessionModel, setSessionModel] = useState<{ profileId: string; model: string } | null>(null)
  const [goalMode, setGoalMode] = useState<BuilderGoalMode>('offline')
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

  // Live preview / test state
  const [testInput, setTestInput] = useState('')
  const [testFields, setTestFields] = useState<Record<string, string | boolean>>({})
  const [testOutput, setTestOutput] = useState('')
  const [testRunning, setTestRunning] = useState(false)
  const [testError, setTestError] = useState('')
  const [iframeRefreshKey, setIframeRefreshKey] = useState(0)
  const [previewFrameUrl, setPreviewFrameUrl] = useState('')

  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const testStreamRef = useRef<RunningAiStreamHandle | null>(null)
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null)
  const lastEditSigRef = useRef<string | null>(null)

  const configured = isAiConfigured(aiConfig)

  const { theme } = useOfflineAppBridge(previewIframeRef, {
    pluginId: draft?.manifest.id ?? 'preview-draft',
    onToast
  })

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
    (rawText: string, explicitMode?: BuilderGoalMode) => {
      const prompt = rawText.trim()
      if (!prompt || streaming) return
      if (!configured) {
        setBuilderError('尚未配置 AI 模型，请先前往主窗口「设置 → AI 模型」接入云端模型或本机 Ollama。')
        onToast?.('请先在设置中配置 AI 模型', 'info')
        return
      }

      const mode = explicitMode ?? goalMode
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
          ? `\n\n当前离线插件 HTML 源码：\n\`\`\`html\n${draft.htmlSource.slice(0, 32000)}\n\`\`\``
          : ''
        messages.push({
          role: 'system',
          content: `当前已有插件草稿，请在此基础上按用户的新要求升级并输出更新后的完整方案：\n\`\`\`json\n${snapshotMeta}\n\`\`\`${htmlBlock}`
        })
      }

      const recent = nextTurns.slice(-6)
      for (let i = 0; i < recent.length; i++) {
        const t = recent[i]
        if (!t.rawContent) continue
        if (i === recent.length - 1 && t.role === 'user') {
          const modeHint =
            mode === 'offline'
              ? '\n\n（请生成 kind: "html-app" 的 100% 离线工具插件：使用内置 .mv-app / .mv-toolbar / .mv-split / .mv-pane / .mv-btn / .mv-editor / .mv-status 类名，像 MarkVault 内置 JSON 工具一样纯白精致、自带示例数据、支持实时解析校验，并接入 window.MarkVault.copy / readClipboard / insertToNote / storage。）'
              : '\n\n（请生成 kind: "ai-tool" 的 AI 提示词扩展，包含实用参数表单 fields、高质量 systemPrompt 与 promptTemplate。）'
          messages.push({ role: 'user', content: `${t.rawContent}${modeHint}` })
        } else {
          messages.push({
            role: t.role,
            content: t.role === 'assistant' ? t.text : t.rawContent
          })
        }
      }

      let acc = ''
      streamRef.current = aiClient.runStream({
        capability: 'plugin.ai-builder',
        tier: 'main',
        profileId: sessionModel?.profileId,
        model: sessionModel?.model,
        messages,
        temperature: 0.35,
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
              onToast?.(`已生成「${parsed.draft.manifest.name}」，可在右侧直接试跑`, 'success')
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
    },
    [configured, draft, editingManifest?.id, goalMode, onToast, sessionModel, streaming, turns]
  )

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
            onToast?.('离线插件源码为空，无法安装', 'error')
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
        onToast?.(err instanceof Error ? err.message : '安装插件失败', 'error')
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

  const visibleStarters = useMemo(
    () => AI_EXTENSION_STARTERS.filter((s) => s.mode === goalMode),
    [goalMode]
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
            {/* Single calm header strip */}
            <div className="shrink-0 px-4 py-2 border-b border-hairline flex items-center justify-between gap-2">
              <SegmentedControl<BuilderGoalMode>
                size="sm"
                value={goalMode}
                onChange={setGoalMode}
                options={[
                  { value: 'offline', label: '离线工具插件' },
                  { value: 'ai', label: 'AI 提示词扩展' }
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
                      onToast?.('请在主窗口「设置 → AI 模型」中管理模型', 'info')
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
                    重来
                  </Button>
                )}
              </div>
            </div>

            {editingManifest && (
              <div className="shrink-0 px-4 py-1.5 border-b border-hairline bg-accent-soft/40 flex items-center justify-between gap-2 text-caption">
                <span className="text-primary truncate">
                  升级现有插件：<strong>{editingManifest.name}</strong>
                </span>
                <Button size="xs" variant="plain" onClick={handleResetBuilder}>
                  改为新建
                </Button>
              </div>
            )}

            {/* Chat stream or focused starter list */}
            <div
              ref={chatScrollRef}
              className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 space-y-3"
            >
              {turns.length === 0 ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="text-headline font-semibold text-primary">
                      {goalMode === 'offline'
                        ? '像 JSON 工具一样，用对话做出离线插件'
                        : '用对话定制专属 AI 提示词扩展'}
                    </div>
                    <p className="text-caption text-secondary leading-relaxed">
                      {goalMode === 'offline'
                        ? 'AI 帮你写出完整界面与本地算法，安装后断网秒开、不再消耗 Token，支持复制、粘贴与一键插入笔记。'
                        : 'AI 自动生成参数表单与提示词模板，每次使用时调用模型流式处理，适合周报、翻译、审查等场景。'}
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
                        className="text-left rounded-xl border border-separator bg-window hover:border-accent/50 hover:bg-sidebar/40 px-3 py-2.5 transition-colors space-y-1"
                      >
                        <div className="text-footnote font-medium text-primary truncate">
                          {starter.label}
                        </div>
                        <p className="text-caption text-tertiary line-clamp-2 leading-snug">
                          {starter.subtitle}
                        </p>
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
                        className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-footnote leading-relaxed space-y-1.5 select-text ${
                          turn.role === 'user'
                            ? 'bg-accent-soft/80 text-primary'
                            : 'border border-separator bg-sidebar/30 text-primary'
                        }`}
                      >
                        <div className="whitespace-pre-wrap break-words">{turn.text}</div>
                        {turn.parsedDraft && (
                          <div className="flex items-center gap-1.5 pt-0.5 text-caption text-success font-medium">
                            <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                            <span>
                              已更新右侧预览：{turn.parsedDraft.manifest.name}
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
                      <div className="max-w-[90%] rounded-xl border border-separator bg-sidebar/30 px-3.5 py-2.5 text-caption text-secondary space-y-1">
                        <div className="flex items-center gap-1.5 text-accent font-medium">
                          <Sparkles className="w-3.5 h-3.5 animate-pulse" strokeWidth={1.75} />
                          <span>正在编写插件界面与离线逻辑…</span>
                        </div>
                        {streamingPreviewText && (
                          <div className="whitespace-pre-wrap break-words">{streamingPreviewText}</div>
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
              <div className="shrink-0 px-4 pt-2 flex flex-wrap items-center gap-1.5">
                {(draft.extensionKind === 'html-app'
                  ? ['加一个搜索/过滤框', '增加一键插入当前笔记', '增加更多格式化选项']
                  : ['加一个风格下拉选项', '输出改得更结构化', '补充更贴近实战的示例']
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

            {/* Clean Composer + subtle manual mode links */}
            <div className="shrink-0 p-3 border-t border-hairline space-y-2 bg-window">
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
                      ? '继续提需求，例如：加个树形折叠视图、支持压缩、加个导出按钮…'
                      : goalMode === 'offline'
                        ? '描述你想做的离线工具，例如：类似 JSON 工具的 XML/YAML 格式化器、SQL 参数还原工具…'
                        : '描述你想做的 AI 扩展，例如：帮我做一个合同审查助手、高情商回复工具…'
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
                      {draft ? '继续迭代' : '生成插件'}
                    </Button>
                  )}
                </div>
              </div>

              {onSwitchManualMode && (
                <div className="flex items-center justify-between px-1 text-caption text-tertiary">
                  <span>手动接入：</span>
                  <div className="flex items-center gap-2">
                    <Button size="xs" variant="link" onClick={() => onSwitchManualMode('transform')}>
                      文本流水线
                    </Button>
                    <span>·</span>
                    <Button size="xs" variant="link" onClick={() => onSwitchManualMode('web-tool')}>
                      在线网址
                    </Button>
                    <span>·</span>
                    <Button size="xs" variant="link" onClick={() => onSwitchManualMode('local-html')}>
                      本地 HTML
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        }
        second={
          <div className="h-full flex flex-col min-h-0 bg-sidebar/20">
            {!draft ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
                <div className="w-11 h-11 rounded-xl border border-separator bg-window flex items-center justify-center">
                  <Braces className="w-5 h-5 text-accent" strokeWidth={1.75} />
                </div>
                <div className="space-y-1 max-w-xs">
                  <div className="text-headline font-semibold text-primary">
                    实时交互预览区
                  </div>
                  <p className="text-caption text-secondary leading-relaxed">
                    在左侧描述你想要的工具，生成的离线插件会直接在这里以 MarkVault 原生风格运行，试用满意再一键安装。
                  </p>
                </div>
              </div>
            ) : (
              <>
                {/* Draft header */}
                <div className="shrink-0 px-4 py-2 border-b border-hairline bg-window flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <PluginIcon icon={draft.manifest.icon} className="w-4 h-4 text-accent shrink-0" />
                    <span className="text-footnote font-semibold text-primary truncate">
                      {draft.manifest.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-caption font-medium shrink-0 ${
                        draft.extensionKind === 'html-app'
                          ? 'bg-success-soft text-success'
                          : 'bg-accent-soft text-accent'
                      }`}
                    >
                      {draft.extensionKind === 'html-app' ? '离线插件' : 'AI 扩展'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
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
                          正在准备离线预览…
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
                        <div className="rounded-xl border border-separator bg-window p-3.5 space-y-1.5">
                          <div className="flex items-center justify-between text-caption">
                            <span className="font-semibold text-primary flex items-center gap-1.5">
                              <Code2 className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                              <span>离线插件单页源码</span>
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

                {/* Clean bottom install bar */}
                <div className="shrink-0 px-4 py-2.5 border-t border-hairline bg-window flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-caption text-tertiary truncate">
                    <ShieldCheck className="w-3.5 h-3.5 text-success shrink-0" strokeWidth={1.75} />
                    <span className="truncate">
                      {draft.extensionKind === 'html-app'
                        ? '100% 离线运行 · 断网秒开 · 不耗 Token'
                        : '独立窗口运行 · 支持追问微调'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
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
              </>
            )}
          </div>
        }
      />
    </div>
  )
}
