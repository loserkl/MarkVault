import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CornerDownLeft,
  PanelRightOpen,
  RefreshCw,
  Sparkles,
  Square,
  Workflow,
  X
} from 'lucide-react'
import type { AiConfig } from '../../../../shared/types'
import { AI_CAPABILITIES, type AiCapability } from '../../../../shared/ai/capabilities'
import { AI_PROMPTS_ZH } from '../../../../shared/ai/prompts'
import { aiClient, isAiConfigured, type RunningAiStreamHandle } from '../../services/ai/aiClient'
import { generateAiFlowchartFromText } from '../../utils/aiFlowchartGen'
import { AiDiffViewer } from './AiDiffViewer'
import { AiMarkdownRenderer } from './AiMarkdownRenderer'
import { Button, IconButton, Kbd } from '../../ui'

export interface InlineAiContext {
  noteId: string
  noteTitle: string
  mode: 'rich' | 'split'
  selectionText: string
  textBeforeCursor: string
  noteContentMd: string
  initialCapabilityId?: string
}

interface InlineAiBarProps {
  open: boolean
  context: InlineAiContext | null
  isLocked: boolean
  onClose: () => void
  onAccept: (markdown: string, kind: 'replace' | 'insert') => boolean
  onContinueInSidebar: (prompt: string, reply: string, label?: string) => void
  onOpenSettings: () => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const SELECTION_CAP_IDS = [
  'write.polish',
  'write.concise',
  'write.expand',
  'write.tone-formal',
  'write.tone-casual',
  'write.translate',
  'write.proofread',
  'write.to-table',
  'write.to-checklist',
  'write.flowchart',
  'write.mindmap',
  'write.chart-svg',
  'write.feynman',
  'write.code-explain',
  'write.critique',
  'write.explain'
]

const CURSOR_CAP_IDS = [
  'write.continue',
  'write.summary',
  'write.outline',
  'write.meeting',
  'write.weekly-report',
  'write.flowchart',
  'write.mindmap',
  'write.chart-svg',
  'media.generate-image',
  'media.svg-diagram',
  'write.critique',
  'write.brainstorm',
  'write.flashcards',
  'write.social-post',
  'write.email',
  'write.sql-gen'
]

const INSERT_ONLY_CAPS = new Set([
  'write.explain',
  'write.flowchart',
  'write.chart-svg',
  'media.generate-image',
  'media.svg-diagram'
])

export const InlineAiBar: React.FC<InlineAiBarProps> = ({
  open,
  context,
  isLocked,
  onClose,
  onAccept,
  onContinueInSidebar,
  onOpenSettings,
  onToast
}) => {
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [status, setStatus] = useState<'idle' | 'streaming' | 'preview' | 'error'>('idle')
  const [outputText, setOutputText] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [activePromptLabel, setActivePromptLabel] = useState('')
  const [lastRawPrompt, setLastRawPrompt] = useState('')
  const [lastCapabilityId, setLastCapabilityId] = useState<string | null>(null)
  const [flowchartNodeCount, setFlowchartNodeCount] = useState<number | null>(null)

  const barRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const streamRef = useRef<RunningAiStreamHandle | null>(null)
  const flowchartRunSeqRef = useRef(0)
  const snapshotRef = useRef<{ noteId: string; mode: string; contentHash: string } | null>(null)
  const autoTriggeredCapRef = useRef<string | null>(null)

  const hasSelection = Boolean(context?.selectionText?.trim())
  const configured = isAiConfigured(aiConfig)

  const abortRunning = useCallback(() => {
    flowchartRunSeqRef.current++
    if (streamRef.current) {
      streamRef.current.abort()
      streamRef.current = null
    }
  }, [])

  // Load config only when opened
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

  // Record document snapshot on open; invalidate automatically if note/mode/lock/body shifts while open
  useEffect(() => {
    if (!open || !context) {
      abortRunning()
      snapshotRef.current = null
      autoTriggeredCapRef.current = null
      return
    }
    const contentKey = `${context.noteContentMd.length}:${context.selectionText}`
    if (!snapshotRef.current) {
      snapshotRef.current = { noteId: context.noteId, mode: context.mode, contentHash: contentKey }
      setQuery('')
      setSelectedIdx(0)
      setStatus('idle')
      setOutputText('')
      setErrorMsg('')
      setFlowchartNodeCount(null)
      requestAnimationFrame(() => inputRef.current?.focus())
      return
    }
    if (
      isLocked ||
      snapshotRef.current.noteId !== context.noteId ||
      snapshotRef.current.mode !== context.mode ||
      snapshotRef.current.contentHash !== contentKey
    ) {
      abortRunning()
      onClose()
      if (isLocked) {
        onToast('笔记已加锁，已中止并作废行内 AI 预览', 'info')
      }
    }
  }, [open, context, isLocked, abortRunning, onClose, onToast])

  useEffect(() => () => abortRunning(), [abortRunning])

  const capabilities = useMemo<AiCapability[]>(() => {
    const ids = hasSelection ? SELECTION_CAP_IDS : CURSOR_CAP_IDS
    const builtins = ids
      .map((id) => AI_CAPABILITIES.find((c) => c.id === id))
      .filter((c): c is AiCapability => Boolean(c))
    const customCaps: AiCapability[] = (aiConfig?.customPrompts ?? []).map((cp) => ({
      id: `custom.${cp.id}`,
      label: cp.label,
      description: `自定义指令 · ${cp.instruction.slice(0, 36)}`,
      icon: 'sparkles',
      group: 'write',
      surfaces: ['inline'],
      input: hasSelection ? 'selection' : 'cursor',
      output: 'markdown',
      tier: 'main',
      prompt: () => cp.instruction,
      confirm: 'apply'
    }))
    const list = [...builtins, ...customCaps]
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        (c.shortLabel?.toLowerCase().includes(q) ?? false) ||
        c.description.toLowerCase().includes(q)
    )
  }, [aiConfig?.customPrompts, hasSelection, query])

  useEffect(() => {
    setSelectedIdx(0)
  }, [capabilities.length, query])

  const executePrompt = useCallback(
    async (opts: {
      capabilityId?: string
      instruction: string
      label: string
      isFollowUp?: boolean
    }) => {
      if (!context || isLocked) return
      if (!configured) {
        onToast('请先在设置中连接一个 AI 模型', 'info')
        onOpenSettings()
        return
      }
      abortRunning()
      setStatus('streaming')
      setErrorMsg('')
      setActivePromptLabel(opts.label)
      setLastRawPrompt(opts.instruction)
      setLastCapabilityId(opts.capabilityId ?? null)
      setFlowchartNodeCount(null)

      // Special zero-code visual flowchart JSON pipeline
      if (opts.capabilityId === 'write.flowchart') {
        const seq = ++flowchartRunSeqRef.current
        setOutputText('')
        const isSchemaDefault = opts.instruction.trim() === AI_PROMPTS_ZH['write.flowchart-json'].trim()
        const desc = hasSelection
          ? context.selectionText
          : !isSchemaDefault && opts.instruction.trim()
            ? opts.instruction.trim()
            : context.textBeforeCursor.slice(-1200).trim() || context.noteContentMd.slice(0, 1200)
        const res = await generateAiFlowchartFromText(desc, 'inline')
        if (flowchartRunSeqRef.current !== seq) return
        if (res.ok) {
          setFlowchartNodeCount(res.graph.nodes.length)
          setOutputText(`\`\`\`mermaid\n${res.mermaid}\n\`\`\``)
          setStatus('preview')
        } else {
          setErrorMsg(res.error)
          setStatus('error')
        }
        return
      }

      const prevOut = opts.isFollowUp ? outputText : ''
      setOutputText('')

      const materialText = hasSelection
        ? context.selectionText
        : opts.capabilityId === 'write.continue'
          ? context.textBeforeCursor.slice(-4000)
          : context.noteContentMd.slice(0, 6000)

      const userContent = opts.isFollowUp
        ? `上一次生成结果：\n${prevOut}\n\n请按以下要求继续调整，直接输出调整后的最终文本：\n${opts.instruction}`
        : materialText.trim()
          ? `${opts.instruction}\n\n[正文内容 · 《${context.noteTitle || '无标题笔记'}》]\n${materialText}`
          : opts.instruction

      const cap = opts.capabilityId
        ? AI_CAPABILITIES.find((c) => c.id === opts.capabilityId)
        : undefined

      const handle = aiClient.runStream({
        messages: [{ role: 'user', content: userContent }],
        capability: opts.capabilityId || 'write.inline',
        surface: 'inline',
        tier: cap?.tier ?? 'main',
        handlers: {
          onDelta: (_d, full) => setOutputText(full),
          onDone: ({ fullText }) => {
            streamRef.current = null
            setOutputText(fullText)
            setStatus('preview')
          },
          onError: (err) => {
            streamRef.current = null
            setErrorMsg(err)
            setStatus('error')
          }
        }
      })
      streamRef.current = handle
    },
    [abortRunning, configured, context, hasSelection, isLocked, onOpenSettings, onToast, outputText]
  )

  // Auto-run if launched with a pre-selected capability (e.g. from SelectionBubble or /AI slash command)
  useEffect(() => {
    if (!open || !context?.initialCapabilityId || !configured) return
    const key = `${context.noteId}:${context.initialCapabilityId}:${context.selectionText.slice(0, 20)}`
    if (autoTriggeredCapRef.current === key) return
    const cap = AI_CAPABILITIES.find((c) => c.id === context.initialCapabilityId)
    if (!cap) return
    autoTriggeredCapRef.current = key
    void executePrompt({
      capabilityId: cap.id,
      instruction: cap.prompt({ noteTitle: context.noteTitle }),
      label: cap.label
    })
  }, [open, context, configured, executePrompt])

  const handleAcceptOutput = useCallback(() => {
    if (!outputText.trim()) return
    const modeKind: 'replace' | 'insert' =
      hasSelection && (!lastCapabilityId || !INSERT_ONLY_CAPS.has(lastCapabilityId))
        ? 'replace'
        : 'insert'
    const ok = onAccept(outputText.trim(), modeKind)
    if (ok) {
      onClose()
    }
  }, [hasSelection, lastCapabilityId, onAccept, onClose, outputText])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Strictly ignore IME composition Enter so Chinese input candidates commit cleanly
    if (e.nativeEvent.isComposing || e.keyCode === 229) return

    if (e.key === 'Escape') {
      e.preventDefault()
      if (status === 'streaming') {
        abortRunning()
        setStatus(outputText.trim() ? 'preview' : 'idle')
      } else {
        onClose()
      }
      return
    }

    if (status === 'preview' && !query.trim() && (e.key === 'Tab' || e.key === 'Enter')) {
      e.preventDefault()
      handleAcceptOutput()
      return
    }

    if (status === 'idle') {
      const visibleCaps = query.trim() ? capabilities : capabilities.slice(0, 8)
      if (e.key === 'ArrowDown' && visibleCaps.length > 0) {
        e.preventDefault()
        setSelectedIdx((i) => (i + 1) % visibleCaps.length)
        return
      }
      if (e.key === 'ArrowUp' && visibleCaps.length > 0) {
        e.preventDefault()
        setSelectedIdx((i) => (i - 1 + visibleCaps.length) % visibleCaps.length)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (query.trim()) {
          void executePrompt({ instruction: query.trim(), label: query.trim().slice(0, 24) })
        } else if (visibleCaps[selectedIdx]) {
          const cap = visibleCaps[selectedIdx]
          void executePrompt({
            capabilityId: cap.id,
            instruction: cap.prompt({ noteTitle: context?.noteTitle }),
            label: cap.label
          })
        }
      }
      return
    }

    if (status === 'preview' && e.key === 'Enter' && query.trim()) {
      e.preventDefault()
      const follow = query.trim()
      setQuery('')
      void executePrompt({
        capabilityId: lastCapabilityId ?? undefined,
        instruction: follow,
        label: `追问：${follow.slice(0, 18)}`,
        isFollowUp: true
      })
    }
  }

  // Global Escape & outside-click dismissal so InlineAiBar always closes predictably
  // even when focus moves outside the input (never discards an active preview/stream on outside click).
  useEffect(() => {
    if (!open) return
    const onWinKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (status === 'streaming') {
        abortRunning()
        setStatus(outputText.trim() ? 'preview' : 'idle')
      } else {
        onClose()
      }
    }
    const onOutsidePointerDown = (e: PointerEvent) => {
      if (status === 'streaming' || status === 'preview') return
      const el = barRef.current
      if (el && e.target instanceof Node && !el.contains(e.target)) {
        onClose()
      }
    }
    window.addEventListener('keydown', onWinKeyDown, true)
    document.addEventListener('pointerdown', onOutsidePointerDown, true)
    return () => {
      window.removeEventListener('keydown', onWinKeyDown, true)
      document.removeEventListener('pointerdown', onOutsidePointerDown, true)
    }
  }, [abortRunning, onClose, open, outputText, status])

  if (!open || !context) return null

  return (
    <div
      ref={barRef}
      role="dialog"
      aria-label="行内改写"
      data-inline-ai-bar
      onMouseDown={(e) => e.stopPropagation()}
      className="w-full max-w-[640px] mx-auto my-2 rounded-xl border border-separator bg-elevated shadow-popover overflow-hidden mv-animate-in"
    >
      {/* Top 36px Capsule Input */}
      <div className="min-h-[38px] px-3 py-1.5 flex items-center gap-2 border-b border-hairline">
        <Sparkles className="w-4 h-4 text-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!configured}
          placeholder={
            !configured
              ? '连接模型即可使用行内 AI'
              : status === 'preview'
                ? '继续微调，或按 Enter 接受…'
                : hasSelection
                  ? '对选中内容下达指令…'
                  : '告诉 AI 写什么…'
          }
          className="flex-1 min-w-0 bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none select-text"
        />

        {!configured ? (
          <Button size="xs" variant="primary" onClick={onOpenSettings}>
            快速开始
          </Button>
        ) : status === 'streaming' ? (
          <Button
            size="xs"
            variant="danger"
            icon={<Square className="w-3 h-3" strokeWidth={1.75} />}
            onClick={() => {
              abortRunning()
              setStatus(outputText.trim() ? 'preview' : 'idle')
            }}
          >
            停止
          </Button>
        ) : (
          query.trim() && (
            <IconButton
              size="xs"
              label="发送指令"
              onClick={() => {
                const text = query.trim()
                setQuery('')
                void executePrompt({
                  capabilityId: status === 'preview' ? (lastCapabilityId ?? undefined) : undefined,
                  instruction: text,
                  label: text.slice(0, 22),
                  isFollowUp: status === 'preview'
                })
              }}
            >
              <ArrowRight className="w-3.5 h-3.5 text-accent" strokeWidth={2} />
            </IconButton>
          )
        )}

        <IconButton size="xs" label="关闭" shortcut="Esc" onClick={onClose}>
          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
        </IconButton>
      </div>

      {/* Compact 2-Column Capability Grid (Idle State) */}
      {configured && status === 'idle' && (
        <div className="p-2 max-h-[220px] overflow-y-auto mv-thin-scroll space-y-1.5">
          <div className="px-1 text-caption text-tertiary flex items-center justify-between">
            <span>{hasSelection ? '快捷改写' : '快捷生成'}</span>
            <span className="inline-flex items-center gap-1">
              <Kbd keys="↑↓" />
              <Kbd keys="Enter" />
              <Kbd keys="Esc" />
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {(query.trim() ? capabilities : capabilities.slice(0, 8)).map((cap, idx) => {
              const active = idx === selectedIdx
              return (
                <button
                  key={cap.id}
                  type="button"
                  data-composite-row
                  title={cap.description}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() =>
                    void executePrompt({
                      capabilityId: cap.id,
                      instruction: cap.prompt({ noteTitle: context.noteTitle }),
                      label: cap.label
                    })
                  }
                  className={`px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-left transition-colors ${
                    active ? 'bg-subtle text-primary' : 'text-secondary hover:bg-subtle/60'
                  }`}
                >
                  {cap.id === 'write.flowchart' ? (
                    <Workflow className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
                  )}
                  <span className="text-footnote font-medium text-primary truncate">
                    {cap.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Non-Mutating Preview Area */}
      {(status === 'streaming' || status === 'preview' || status === 'error') && (
        <div className="p-3 space-y-2.5">
          {status === 'error' ? (
            <div className="rounded-lg border border-danger/30 bg-danger-soft/50 px-3 py-2 text-caption text-danger">
              {errorMsg || '生成失败，请检查 AI 模型配置'}
            </div>
          ) : hasSelection &&
            status === 'preview' &&
            (!lastCapabilityId || !INSERT_ONLY_CAPS.has(lastCapabilityId)) ? (
            <div className="max-h-[240px] overflow-y-auto mv-thin-scroll">
              <AiDiffViewer
                originalText={context.selectionText}
                suggestedText={outputText.trim()}
                allowSideBySide={false}
              />
            </div>
          ) : (
            <div className="max-h-[260px] overflow-y-auto mv-thin-scroll rounded-lg border border-hairline bg-sidebar/40 px-3 py-2.5">
              {flowchartNodeCount !== null && (
                <div className="mb-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-accent-soft text-accent text-caption font-medium">
                  <Workflow className="w-3 h-3" strokeWidth={1.75} />
                  <span>已生成流程图（{flowchartNodeCount} 步）</span>
                </div>
              )}
              <AiMarkdownRenderer
                text={outputText}
                streaming={status === 'streaming'}
                canInsert={false}
                onCopySuccess={(m) => onToast(m, 'success')}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="inline-flex items-center gap-1 text-caption text-tertiary">
              {status === 'streaming' ? (
                <>
                  <span>生成中 ·</span>
                  <Kbd keys="Esc" />
                  <span>停止</span>
                </>
              ) : status === 'preview' ? (
                <>
                  <Kbd keys="Enter" />
                  <span>接受 · 支持撤销</span>
                </>
              ) : (
                activePromptLabel
              )}
            </span>

            <div className="flex items-center gap-1.5">
              {status === 'preview' && (
                <>
                  <Button
                    size="xs"
                    variant="primary"
                    shortcut="Enter"
                    icon={<Check className="w-3 h-3" strokeWidth={2} />}
                    onClick={handleAcceptOutput}
                  >
                    <span>
                      {hasSelection && (!lastCapabilityId || !INSERT_ONLY_CAPS.has(lastCapabilityId))
                        ? '接受并替换'
                        : '插入正文'}
                    </span>
                    <Kbd keys="Enter" inverted className="ml-0.5" />
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() =>
                      void executePrompt({
                        capabilityId: lastCapabilityId ?? undefined,
                        instruction: lastRawPrompt,
                        label: activePromptLabel
                      })
                    }
                  >
                    重试
                  </Button>
                  <Button
                    size="xs"
                    variant="plain"
                    icon={<PanelRightOpen className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => {
                      onContinueInSidebar(lastRawPrompt, outputText, activePromptLabel)
                      onClose()
                    }}
                  >
                    在侧栏继续
                  </Button>
                </>
              )}
              {status === 'error' && (
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                  onClick={() =>
                    void executePrompt({
                      capabilityId: lastCapabilityId ?? undefined,
                      instruction: lastRawPrompt,
                      label: activePromptLabel
                    })
                  }
                >
                  重试
                </Button>
              )}
              <Button size="xs" variant="plain" onClick={onClose}>
                <CornerDownLeft className="w-3 h-3 opacity-60" strokeWidth={1.75} />
                <span>丢弃</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
