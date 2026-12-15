import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wand2
} from 'lucide-react'
import type { AiChatMessage, AiConfig, InstalledPluginRecord, PluginManifest } from '@shared/types'
import type { PluginHandoffPayload } from '@shared/workbenchTypes'
import { renderAiPluginPrompt } from '@shared/ai/aiPluginRuntime'
import { estimateTokens, formatTokenCount } from '@shared/ai/tokens'
import { aiClient, isAiConfigured, type RunningAiStreamHandle } from '../services/ai/aiClient'
import { copyTextToClipboard, readTextFromClipboard } from '../utils/clipboardWrite'
import { usePref } from '../utils/prefs'
import {
  Button,
  DropdownSelect,
  FilterChip,
  PluginSheet,
  SegmentedControl,
  Switch,
  TextField
} from '../ui'
import { AiMarkdownRenderer } from './ai/AiMarkdownRenderer'
import { AiModelSwitcher } from './ai/AiModelSwitcher'
import { PluginIcon } from './PluginIcon'
import { PluginQuickSwitcher } from './PluginQuickSwitcher'
import { SplitPane } from './workbench/SplitPane'

interface AiToolPluginRunnerModalProps {
  open: boolean
  plugin: PluginManifest | null
  initialText?: string | null
  handoff?: PluginHandoffPayload | null
  onConsumeHandoff?: (id: string) => void
  plugins?: InstalledPluginRecord[]
  hasActiveNote?: boolean
  canCreateNote?: boolean
  onClose: () => void
  onSwitchPlugin?: (pluginId: string) => void
  onOpenPluginCenter?: () => void
  onEditWithAi?: (manifest: PluginManifest) => void
  onInsertToNote?: (markdownBlock: string) => void | Promise<boolean | void>
  onCreateNoteWithText?: (title: string, markdownBlock: string) => void | Promise<boolean | void>
  onExportPlugin?: (pluginId: string) => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
}

function buildDefaultFieldValues(plugin: PluginManifest | null): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {}
  for (const field of plugin?.aiConfig?.fields ?? []) {
    if (field.type === 'toggle') {
      values[field.id] = field.defaultValue === 'true'
    } else {
      values[field.id] = field.defaultValue ?? field.options?.[0] ?? ''
    }
  }
  return values
}

export const AiToolPluginRunnerModal: React.FC<AiToolPluginRunnerModalProps> = ({
  open,
  plugin,
  initialText,
  handoff,
  onConsumeHandoff,
  plugins,
  hasActiveNote = false,
  canCreateNote = false,
  onClose,
  onSwitchPlugin,
  onOpenPluginCenter,
  onEditWithAi,
  onInsertToNote,
  onCreateNoteWithText,
  onExportPlugin,
  onToast
}) => {
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [sessionModel, setSessionModel] = useState<{ profileId: string; model: string } | null>(null)
  const [input, setInput] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({})
  const [output, setOutput] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [running, setRunning] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [followUpInput, setFollowUpInput] = useState('')
  const [conversation, setConversation] = useState<AiChatMessage[]>([])
  const [outputView, setOutputView] = useState<'preview' | 'raw'>('preview')
  const [splitMode, setSplitMode] = usePref('transformSplitMode')
  const [copied, setCopied] = useState(false)

  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const lastPluginIdRef = useRef<string | null>(null)

  const configured = isAiConfigured(aiConfig)
  const aiDef = plugin?.aiConfig

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.abort()
      streamRef.current = null
    }
    setRunning(false)
  }, [])

  // Load AI config when opened
  useEffect(() => {
    if (!open) return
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
  }, [open])

  // Reset form state when switching plugin
  useEffect(() => {
    if (!open || !plugin) return
    if (lastPluginIdRef.current !== plugin.id) {
      stopStream()
      lastPluginIdRef.current = plugin.id
      setFieldValues(buildDefaultFieldValues(plugin))
      setOutput('')
      setReasoning('')
      setErrorMsg('')
      setConversation([])
      setFollowUpInput('')
      if (initialText?.trim()) {
        setInput(initialText)
      } else {
        try {
          const saved = localStorage.getItem(`mv:aiPluginDraft:${plugin.id}`)
          setInput(saved ?? plugin.sampleInput ?? '')
        } catch {
          setInput(plugin.sampleInput ?? '')
        }
      }
    } else if (initialText?.trim()) {
      setInput(initialText)
    }
  }, [initialText, open, plugin, stopStream])

  // Consume handoff text if sent from another tool or editor
  useEffect(() => {
    if (!open || !handoff) return
    if ('text' in handoff && typeof handoff.text === 'string' && handoff.text.trim()) {
      setInput(handoff.text)
    }
    onConsumeHandoff?.(handoff.id)
  }, [handoff, onConsumeHandoff, open])

  // Persist draft per plugin
  useEffect(() => {
    if (!plugin?.id) return
    try {
      localStorage.setItem(`mv:aiPluginDraft:${plugin.id}`, input)
    } catch {
      // ignore storage quota errors
    }
  }, [input, plugin?.id])

  // Abort active stream on close/unmount
  useEffect(() => {
    if (!open) stopStream()
    return () => stopStream()
  }, [open, stopStream])

  const tokenEstimate = useMemo(() => estimateTokens(input), [input])

  const handleRun = useCallback(
    async (followUpText?: string) => {
      if (!plugin || !aiDef) return
      if (!configured) {
        setErrorMsg('尚未配置 AI 模型，请先前往「设置 → AI 模型」接入云端或本机模型。')
        onToast?.('请先在设置中配置 AI 模型', 'info')
        return
      }
      const isFollowUp = Boolean(followUpText?.trim() && conversation.length > 0)
      if (!isFollowUp && aiDef.requiresInput !== false && !input.trim()) {
        onToast?.(`请先填写「${aiDef.inputLabel || '输入内容'}」`, 'info')
        return
      }

      stopStream()
      setErrorMsg('')
      setRunning(true)

      let messages: AiChatMessage[]
      if (isFollowUp && followUpText) {
        messages = [...conversation, { role: 'user', content: followUpText.trim() }]
        setFollowUpInput('')
      } else {
        const rendered = renderAiPluginPrompt(aiDef, input, fieldValues)
        messages = [
          { role: 'system', content: rendered.systemPrompt },
          { role: 'user', content: rendered.userPrompt }
        ]
      }

      let accText = ''
      let accReason = ''
      setOutput('')
      setReasoning('')

      const handle = aiClient.runStream({
        capability: `plugin.ai:${plugin.id}`,
        tier: aiDef.tier ?? 'main',
        profileId: sessionModel?.profileId,
        model: sessionModel?.model,
        messages,
        temperature: aiDef.temperature,
        handlers: {
          onDelta: (delta) => {
            accText += delta
            setOutput(accText)
          },
          onReasoning: (rDelta) => {
            accReason += rDelta
            setReasoning(accReason)
          },
          onDone: ({ fullText, fullReasoning }) => {
            const text = (fullText || accText).trim()
            setOutput(text)
            if (fullReasoning) setReasoning(fullReasoning)
            setConversation([...messages, { role: 'assistant', content: text }])
            setRunning(false)
            streamRef.current = null
          },
          onError: (err) => {
            setErrorMsg(err || 'AI 调用失败，请稍后重试')
            setRunning(false)
            streamRef.current = null
          }
        }
      })
      streamRef.current = handle
    },
    [aiDef, configured, conversation, fieldValues, input, onToast, plugin, sessionModel, stopStream]
  )

  const handleCopy = useCallback(async () => {
    if (!output.trim()) return
    const ok = await copyTextToClipboard(output)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
      onToast?.('已复制 AI 输出结果', 'success')
    }
  }, [onToast, output])

  const handlePaste = useCallback(async () => {
    const text = await readTextFromClipboard()
    if (text) {
      setInput(text)
      onToast?.('已从剪贴板粘贴内容', 'info')
    }
  }, [onToast])

  if (!open || !plugin) return null

  const fields = aiDef?.fields ?? []
  const quickFollowUps = aiDef?.quickFollowUps ?? ['再精简一点', '换更专业语气', '整理成表格']

  return (
    <PluginSheet
      pluginId={plugin.id}
      open={open}
      title={plugin.name}
      icon={<PluginIcon icon={plugin.icon} className="w-4 h-4 text-accent" />}
      closeOnBackdrop={false}
      preventEscInEditable
      maximizable
      onPrimary={() => {
        if (!running) void handleRun()
      }}
      headerExtra={
        <div className="flex items-center gap-2 min-w-0">
          <PluginQuickSwitcher
            plugins={plugins}
            activeId={plugin.id}
            compact
            onSwitchPlugin={onSwitchPlugin}
            onOpenPluginCenter={onOpenPluginCenter}
          />
          <SegmentedControl<'split' | 'first' | 'second'>
            size="sm"
            value={splitMode}
            onChange={setSplitMode}
            options={[
              { value: 'split', label: '分栏' },
              { value: 'first', label: '输入' },
              { value: 'second', label: '输出' }
            ]}
          />
          {onEditWithAi && (
            <Button
              size="xs"
              variant="secondary"
              icon={<Sparkles className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />}
              onClick={() => onEditWithAi(plugin)}
              title="使用 AI 对话继续修改此扩展的表单和提示词"
            >
              AI 改造
            </Button>
          )}
          {onExportPlugin && (
            <Button
              size="xs"
              variant="plain"
              icon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
              onClick={() => onExportPlugin(plugin.id)}
              title="导出插件配置 JSON"
            >
              导出
            </Button>
          )}
        </div>
      }
      onClose={onClose}
    >
      <div className="flex-1 min-h-0 flex flex-col bg-window overflow-hidden">
        {/* Compact description + model switcher bar */}
        <div className="shrink-0 px-4 py-2 border-b border-hairline bg-sidebar/40 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent text-caption font-medium shrink-0">
              AI 扩展
            </span>
            <span className="text-caption text-secondary truncate">
              {plugin.description || '由 AI 驱动的自定义工作流扩展'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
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
          </div>
        </div>

        {/* Main 2-pane interactive workspace */}
        <SplitPane
          mode={splitMode}
          className="flex-1 min-h-0"
          first={
            <div className="h-full flex flex-col min-h-0 bg-window">
              {/* Structured custom fields */}
              {fields.length > 0 && (
                <div className="shrink-0 px-4 py-3 border-b border-hairline bg-sidebar/30 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {fields.map((field) => {
                    const val = fieldValues[field.id]
                    if (field.type === 'select' && field.options?.length) {
                      return (
                        <div key={field.id} className="space-y-1 min-w-0">
                          <label className="text-caption font-medium text-secondary block truncate">
                            {field.label}
                          </label>
                          <DropdownSelect
                            size="sm"
                            ariaLabel={field.label}
                            value={String(val ?? field.defaultValue ?? field.options[0])}
                            options={field.options.map((opt) => ({ value: opt, label: opt }))}
                            onChange={(next) =>
                              setFieldValues((prev) => ({ ...prev, [field.id]: next }))
                            }
                          />
                        </div>
                      )
                    }
                    if (field.type === 'toggle') {
                      const checked =
                        typeof val === 'boolean' ? val : val === 'true'
                      return (
                        <div
                          key={field.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-separator/80 bg-window px-3 py-1.5"
                        >
                          <span className="text-caption font-medium text-primary truncate">
                            {field.label}
                          </span>
                          <Switch
                            checked={checked}
                            ariaLabel={field.label}
                            onChange={(next) =>
                              setFieldValues((prev) => ({ ...prev, [field.id]: next }))
                            }
                          />
                        </div>
                      )
                    }
                    if (field.type === 'textarea') {
                      return (
                        <div key={field.id} className="sm:col-span-2 space-y-1">
                          <label className="text-caption font-medium text-secondary block">
                            {field.label}
                          </label>
                          <textarea
                            rows={2}
                            value={String(val ?? '')}
                            placeholder={field.placeholder || `输入${field.label}…`}
                            onChange={(e) =>
                              setFieldValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-separator bg-window text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 resize-none select-text"
                          />
                        </div>
                      )
                    }
                    return (
                      <div key={field.id} className="space-y-1 min-w-0">
                        <label className="text-caption font-medium text-secondary block truncate">
                          {field.label}
                        </label>
                        <TextField
                          controlSize="sm"
                          value={String(val ?? '')}
                          placeholder={field.placeholder || `输入${field.label}…`}
                          onChange={(e) =>
                            setFieldValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                          }
                        />
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Input label + quick tools */}
              <div className="shrink-0 px-4 py-2 border-b border-hairline flex items-center justify-between gap-2">
                <span className="text-caption font-semibold text-secondary">
                  {aiDef?.inputLabel || '输入内容'}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handlePaste()}
                  >
                    粘贴
                  </Button>
                  {plugin.sampleInput && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Wand2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => setInput(plugin.sampleInput || '')}
                    >
                      示例
                    </Button>
                  )}
                  {input && (
                    <Button
                      size="xs"
                      variant="plain"
                      icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => setInput('')}
                    >
                      清空
                    </Button>
                  )}
                </div>
              </div>

              {/* Main textarea */}
              <div className="flex-1 min-h-0 p-3 flex flex-col">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !running) {
                      e.preventDefault()
                      void handleRun()
                    }
                  }}
                  placeholder={aiDef?.inputPlaceholder || '粘贴或输入内容，按 ⌘↵ 运行 AI 扩展…'}
                  className="flex-1 w-full min-h-[120px] resize-none rounded-lg border border-separator/80 bg-window px-3 py-2.5 text-body text-primary placeholder:text-tertiary leading-relaxed focus:outline-none focus:border-accent/60 select-text mv-thin-scroll"
                />
              </div>

              {/* Bottom run bar */}
              <div className="shrink-0 px-4 py-2.5 border-t border-hairline bg-sidebar/30 flex items-center justify-between gap-2">
                <span className="text-caption text-tertiary tabular-nums">
                  {input.length} 字 · 约 {formatTokenCount(tokenEstimate)} tok
                </span>
                <div className="flex items-center gap-2">
                  {running ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Square className="w-3.5 h-3.5 fill-current" />}
                      onClick={stopStream}
                    >
                      停止生成
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Play className="w-3.5 h-3.5" strokeWidth={2} />}
                      disabled={!configured || (aiDef?.requiresInput !== false && !input.trim())}
                      onClick={() => void handleRun()}
                    >
                      运行 AI 扩展 (⌘↵)
                    </Button>
                  )}
                </div>
              </div>
            </div>
          }
          second={
            <div className="h-full flex flex-col min-h-0 bg-window">
              {/* Output toolbar */}
              <div className="shrink-0 px-4 py-2 border-b border-hairline flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-caption font-semibold text-secondary">AI 输出结果</span>
                  <SegmentedControl<'preview' | 'raw'>
                    size="sm"
                    value={outputView}
                    onChange={setOutputView}
                    options={[
                      { value: 'preview', label: '排版预览' },
                      { value: 'raw', label: '源码' }
                    ]}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="plain"
                    disabled={!output.trim() || running}
                    icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    onClick={() => void handleRun()}
                  >
                    重跑
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={!output.trim()}
                    icon={
                      copied ? (
                        <Check className="w-3.5 h-3.5 text-success" strokeWidth={2} />
                      ) : (
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )
                    }
                    onClick={() => void handleCopy()}
                  >
                    {copied ? '已复制' : '复制'}
                  </Button>
                  {hasActiveNote && onInsertToNote && (
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={!output.trim()}
                      icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => {
                        void onInsertToNote(output)
                        onToast?.('已插入到当前笔记', 'success')
                      }}
                    >
                      插入笔记
                    </Button>
                  )}
                  {canCreateNote && onCreateNoteWithText && (
                    <Button
                      size="xs"
                      variant="plain"
                      disabled={!output.trim()}
                      icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => {
                        void onCreateNoteWithText(`${plugin.name} · 输出`, output)
                        onToast?.('已另存为新笔记', 'success')
                      }}
                    >
                      存为新笔记
                    </Button>
                  )}
                </div>
              </div>

              {/* Output body */}
              <div className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll p-4 select-text">
                {errorMsg && (
                  <div className="mb-3 rounded-lg border border-danger/30 bg-danger-soft/50 px-3 py-2 text-caption text-danger">
                    {errorMsg}
                  </div>
                )}

                {!output && !running && !errorMsg ? (
                  <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center gap-2 text-tertiary px-6">
                    <Sparkles className="w-7 h-7 text-accent/60" strokeWidth={1.75} />
                    <div className="text-body font-medium text-secondary">
                      填好左侧参数，点击「运行 AI 扩展」
                    </div>
                    <p className="text-caption text-tertiary max-w-sm leading-relaxed">
                      {configured
                        ? '生成后可直接复制、插入当前笔记，或在下方继续追问微调。'
                        : '请先前往主窗口「设置 → AI 模型」连接任意云端或本机模型。'}
                    </p>
                  </div>
                ) : outputView === 'raw' ? (
                  <pre className="text-caption font-mono text-primary whitespace-pre-wrap break-words leading-relaxed">
                    {output}
                  </pre>
                ) : (
                  <AiMarkdownRenderer
                    text={output}
                    reasoning={reasoning}
                    streaming={running}
                    canInsert={Boolean(hasActiveNote && onInsertToNote)}
                    onInsertCode={(code) => {
                      void onInsertToNote?.(code)
                      onToast?.('已插入代码块到当前笔记', 'success')
                    }}
                    onCopySuccess={(msg) => onToast?.(msg, 'success')}
                  />
                )}
              </div>

              {/* Quick conversational follow-up refiner */}
              {output.trim() && (
                <div className="shrink-0 px-4 py-2.5 border-t border-hairline bg-sidebar/30 space-y-2">
                  {quickFollowUps.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {quickFollowUps.map((q) => (
                        <FilterChip
                          key={q}
                          type="button"
                          active={false}
                          disabled={running}
                          onClick={() => void handleRun(q)}
                        >
                          {q}
                        </FilterChip>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={followUpInput}
                      disabled={running}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter' && followUpInput.trim() && !running) {
                          e.preventDefault()
                          void handleRun(followUpInput)
                        }
                      }}
                      placeholder="继续追问微调结果（如：再简短一半、改成英文、补充示例）…"
                      className="flex-1 min-w-0 h-8 px-3 rounded-lg border border-separator bg-window text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent/60 select-text"
                    />
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={running || !followUpInput.trim()}
                      icon={<Send className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      onClick={() => void handleRun(followUpInput)}
                    >
                      追问
                    </Button>
                  </div>
                </div>
              )}
            </div>
          }
        />
      </div>
    </PluginSheet>
  )
}
