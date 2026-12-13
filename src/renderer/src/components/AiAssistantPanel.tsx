import { FilterChip, Button, Checkbox, SegmentedControl, formatShortcut, IconButton } from '../ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  FilePlus2,
  FileText,
  Feather,
  Languages,
  ListChecks,
  ListTree,
  Lock,
  Quote,
  RefreshCw,
  Replace,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  Wand2,
  X
} from 'lucide-react'
import type { AiConfig, AiStreamEvent, Note } from '@shared/types'
import type { PluginToAiHandoffPayload } from '@shared/workbenchTypes'
import { assembleAiRequestMessages, buildPluginHandoffAiMaterial } from '@shared/aiPromptAssembly'
import {
  formatAiEndpointBadge,
  formatPreSendDisclosure,
  isLocalAiEndpoint,
  MAX_NOTE_CONTEXT_CHARS,
  resolveAiMaterial,
  type AiReplaceOutcome,
  type AiReplacementTarget,
  type AiScopeChoice,
  type AiTaskKind,
  type EditorCursorContextSnapshot,
  type OverLimitAiMaterial
} from '../utils/aiContext'
import type { SelectionAiAction } from './editor/SelectionBubble'

export interface AiSelectionContext {
  id: number
  noteId: string
  noteRevision?: number
  source: 'rich' | 'split'
  action: SelectionAiAction
  text: string
  rawText?: string
  from: number
  to: number
}

export type AiSelectionTarget = AiReplacementTarget

export interface AiAssistantPanelProps {
  recipeRequest?: { id: number; noteId: string; recipe: 'continue' | 'summary' | 'tasks' } | null
  note: Note | null
  isNoteLocked?: boolean
  selectionRequest?: AiSelectionContext | null
  pluginHandoff?: PluginToAiHandoffPayload | null
  onClearPluginHandoff?: () => void
  getCursorContext?: () => EditorCursorContextSnapshot | null
  onFocusEditor?: () => void
  onClearSelectionRequest?: () => void
  onOpenSettings: () => void
  onInsertToNote: (markdown: string) => void
  onReplaceSelection?: (
    messageId: string,
    markdown: string,
    range: AiSelectionTarget
  ) => AiReplaceOutcome
  onCreateNoteFromAi: (title: string, markdown: string) => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

interface UsedMaterialRecord {
  sourceLabel: string
  scopeLabel: string
  charCount: number
  endpointLabel: string
  excerpt: string
  historyCount: number
  truncatedNote?: string
}

interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  streaming?: boolean
  error?: boolean
  promptLabel?: string
  rawPrompt?: string
  taskKind?: AiTaskKind
  selectionTarget?: AiSelectionTarget
  selectionText?: string
  usedMaterial?: UsedMaterialRecord
  applied?: boolean
  replaceConflict?: string | null
  sourceNoteId?: string | null
}

/**
 * Selection task prompts contain ONLY the task instruction — the quoted selection
 * text is attached ONCE by assembleAiRequestMessages so it is never duplicated.
 */
const SELECTION_ACTION_PROMPTS: Record<
  Exclude<SelectionAiAction, 'ask'>,
  { label: string; instruction: string }
> = {
  polish: {
    label: '润色选中内容',
    instruction:
      '请润色下方引用材料，保持原意与语境，优化表达流畅度与准确度，仅直接输出润色后的 Markdown 正文，不要附加解释或多余前后缀。'
  },
  concise: {
    label: '精简选中内容',
    instruction:
      '请精简下方引用材料，保留所有核心信息并消除冗余，仅直接输出精简后的 Markdown 正文，不要附加解释或多余前后缀。'
  },
  translate: {
    label: '翻译选中内容',
    instruction:
      '请将下方引用材料翻译为自然地道的英文（若原文为英文则译为雅致中文），保留 Markdown 格式，仅直接输出译文，不要附加解释。'
  },
  explain: {
    label: '解释选中内容',
    instruction:
      '请用清晰易懂的中文解释下方引用材料的核心含义、背景或关键概念，并给出简明要点。'
  }
}

interface QuickPromptRecipe {
  id: Exclude<AiTaskKind, 'chat' | 'selection'>
  label: string
  subtitle: string
  icon: React.FC<{ className?: string; strokeWidth?: number }>
  requiresNote: boolean
  buildPrompt: (noteTitle: string) => string
}

const QUICK_RECIPES: QuickPromptRecipe[] = [
  {
    id: 'polish',
    label: '润色文采',
    subtitle: '优化表达质感，保留原意',
    icon: Feather,
    requiresNote: true,
    buildPrompt: (title) =>
      `请为《${title}》的引用内容进行文字润色：保持原意与个人风格，消除冗余和拗口表达，直接输出润色后的 Markdown 正文。`
  },
  {
    id: 'summary',
    label: '提炼摘要',
    subtitle: '浓缩核心观点与关键结论',
    icon: FileText,
    requiresNote: true,
    buildPrompt: (title) =>
      `请阅读《${title}》的引用内容，用简洁凝练的中文输出：1）一句话核心主旨；2）3~5 条关键要点（无序列表）。`
  },
  {
    id: 'outline',
    label: '大纲梳理',
    subtitle: '重构结构层次与逻辑脉络',
    icon: ListTree,
    requiresNote: true,
    buildPrompt: (title) =>
      `请为《${title}》的引用内容梳理一份结构清晰、层次递进的 Markdown 二级/三级标题大纲，并指出当前逻辑可补充的切入点。`
  },
  {
    id: 'continue',
    label: '续写灵感',
    subtitle: '承接光标前文自然延伸',
    icon: Wand2,
    requiresNote: true,
    buildPrompt: (title) =>
      `请紧接《${title}》光标前文的结尾语境与结论节奏，自然续写 2~3 个高质量段落，保持语气一致、避免套话。`
  },
  {
    id: 'translate',
    label: '中英雅译',
    subtitle: '自然地道的双语互译润色',
    icon: Languages,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请将《${title}》的引用内容翻译为自然、地道的英文（若原文为英文则译为雅致中文），保留 Markdown 结构。`
        : '请帮我把下面这段文字翻译为自然、地道的英文（如为英文则译为雅致中文）：\n'
  },
  {
    id: 'tasks',
    label: '提取待办',
    subtitle: '抽取可执行 Markdown 清单',
    icon: ListChecks,
    requiresNote: true,
    buildPrompt: (title) =>
      `请从《${title}》的引用内容中提取所有具体可落地的行动项，以标准 Markdown 任务清单（- [ ] 事项）格式输出，按优先级排序。`
  }
]

const AiCodeBlock: React.FC<{ lang: string; content: string }> = React.memo(
  ({ lang, content }) => {
    const [copied, setCopied] = useState(false)
    const handleCopyCode = async () => {
      try {
        await navigator.clipboard.writeText(content)
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      } catch {
        // ignore clipboard error
      }
    }
    return (
      <div className="rounded-xl bg-window border border-separator overflow-hidden my-1.5">
        <div className="px-3 py-1 border-b border-separator/70 flex items-center justify-between gap-2">
          <span className="text-caption font-mono text-tertiary uppercase tracking-wider truncate">
            {lang || 'code'}
          </span>
          <Button
            variant="plain"
            size="xs"
            type="button"
            onClick={() => void handleCopyCode()}
            className="shrink-0"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-success" strokeWidth={2} />
                <span className="text-success">已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" strokeWidth={1.75} />
                <span>复制</span>
              </>
            )}
          </Button>
        </div>
        <pre className="p-3 overflow-x-auto mv-thin-scroll font-mono text-caption text-primary leading-relaxed">
          <code>{content}</code>
        </pre>
      </div>
    )
  }
)
AiCodeBlock.displayName = 'AiCodeBlock'

const AiMarkdownBody: React.FC<{ text: string; streaming?: boolean }> = React.memo(
  ({ text, streaming }) => {
    const blocks = useMemo(() => {
      const result: Array<
        | { kind: 'code'; lang: string; content: string }
        | { kind: 'text'; lines: string[] }
      > = []
      const lines = text.replace(/\r\n/g, '\n').split('\n')
      let inCode = false
      let codeLang = ''
      let codeBuf: string[] = []
      let textBuf: string[] = []

      const flushText = () => {
        if (textBuf.length > 0) {
          result.push({ kind: 'text', lines: textBuf })
          textBuf = []
        }
      }

      for (const line of lines) {
        const fence = line.match(/^```([\w-]*)\s*$/)
        if (fence) {
          if (!inCode) {
            flushText()
            inCode = true
            codeLang = fence[1] || ''
            codeBuf = []
          } else {
            result.push({ kind: 'code', lang: codeLang, content: codeBuf.join('\n') })
            inCode = false
            codeLang = ''
            codeBuf = []
          }
          continue
        }
        if (inCode) codeBuf.push(line)
        else textBuf.push(line)
      }
      if (inCode) {
        result.push({ kind: 'code', lang: codeLang, content: codeBuf.join('\n') })
      } else {
        flushText()
      }
      return result
    }, [text])

    const renderInline = (line: string): React.ReactNode => {
      const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
      return tokens.map((tok, i) => {
        if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
          return (
            <strong key={i} className="font-semibold text-primary">
              {tok.slice(2, -2)}
            </strong>
          )
        }
        if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
          return (
            <code
              key={i}
              className="px-1 py-0.5 rounded-sm bg-subtle border border-separator/80 font-mono text-caption text-primary"
            >
              {tok.slice(1, -1)}
            </code>
          )
        }
        return <React.Fragment key={i}>{tok}</React.Fragment>
      })
    }

    return (
      <div className="space-y-2 text-body text-primary/95 leading-[1.72] break-words select-text">
        {blocks.map((block, bIdx) => {
          if (block.kind === 'code') {
            return <AiCodeBlock key={bIdx} lang={block.lang} content={block.content} />
          }

          return (
            <div key={bIdx} className="space-y-1.5">
              {block.lines.map((line, lIdx) => {
                const trimmed = line.trim()
                if (!trimmed) return <div key={lIdx} className="h-1" />
                const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
                if (hMatch) {
                  return (
                    <div
                      key={lIdx}
                      className={`font-semibold text-primary tracking-tight pt-1 ${
                        hMatch[1].length === 1
                          ? 'text-callout'
                          : hMatch[1].length <= 3
                            ? 'text-body'
                            : 'text-footnote'
                      }`}
                    >
                      {renderInline(hMatch[2])}
                    </div>
                  )
                }
                const taskMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/)
                if (taskMatch) {
                  const checked = taskMatch[1].toLowerCase() === 'x'
                  return (
                    <div key={lIdx} className="flex items-start gap-2 pl-0.5">
                      <span
                        className={`mt-1 w-3.5 h-3.5 rounded-sm border shrink-0 flex items-center justify-center ${
                          checked
                            ? 'bg-ink border-ink text-on-ink'
                            : 'border-separator-strong bg-window'
                        }`}
                      >
                        {checked && <Check className="w-2.5 h-2.5" strokeWidth={2} />}
                      </span>
                      <span className={checked ? 'line-through text-tertiary' : ''}>
                        {renderInline(taskMatch[2])}
                      </span>
                    </div>
                  )
                }
                const orderedMatch = trimmed.match(/^(\d+)\.\s+(.+)$/)
                if (orderedMatch) {
                  return (
                    <div key={lIdx} className="flex items-start gap-2 pl-0.5">
                      <span className="font-mono text-caption text-tertiary tabular-nums shrink-0 mt-[2px]">
                        {orderedMatch[1]}.
                      </span>
                      <span className="flex-1 min-w-0">{renderInline(orderedMatch[2])}</span>
                    </div>
                  )
                }
                const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/)
                if (bulletMatch) {
                  return (
                    <div key={lIdx} className="flex items-start gap-2 pl-1">
                      <span className="mt-[8px] w-1 h-1 rounded-full bg-tertiary shrink-0" />
                      <span className="flex-1 min-w-0">{renderInline(bulletMatch[1])}</span>
                    </div>
                  )
                }
                const quoteMatch = trimmed.match(/^>\s*(.+)$/)
                if (quoteMatch) {
                  return (
                    <div
                      key={lIdx}
                      className="pl-2.5 border-l-2 border-separator-strong text-secondary italic"
                    >
                      {renderInline(quoteMatch[1])}
                    </div>
                  )
                }
                return <p key={lIdx}>{renderInline(line)}</p>
              })}
            </div>
          )
        })}
        {streaming && (
          <span
            aria-hidden="true"
            className="inline-block w-1.5 h-3.5 align-middle ml-1 rounded-xs bg-ink mv-pulse-dot"
          />
        )}
      </div>
    )
  }
)
AiMarkdownBody.displayName = 'AiMarkdownBody'

const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  note,
  isNoteLocked = false,
  recipeRequest,
  selectionRequest,
  pluginHandoff,
  onClearPluginHandoff,
  getCursorContext,
  onFocusEditor,
  onClearSelectionRequest,
  onOpenSettings,
  onInsertToNote,
  onReplaceSelection,
  onCreateNoteFromAi,
  onToast
}) => {
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [input, setInput] = useState('')
  const [includeNoteContext, setIncludeNoteContext] = useState(true)
  const [noteScope, setNoteScope] = useState<'full' | 'section'>('full')
  const [streamingReqId, setStreamingReqId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedMaterialIds, setExpandedMaterialIds] = useState<Set<string>>(() => new Set())
  const [expandedDiffIds, setExpandedDiffIds] = useState<Set<string>>(() => new Set())
  const [materialNotice, setMaterialNotice] = useState<string | null>(null)
  const [pendingOverLimit, setPendingOverLimit] = useState<{
    promptText: string
    promptLabel: string
    taskKind: AiTaskKind
    info: OverLimitAiMaterial
  } | null>(null)
  const [stagedPluginHandoff, setStagedPluginHandoff] = useState<PluginToAiHandoffPayload | null>(null)
  const [attachHistoryForPlugin, setAttachHistoryForPlugin] = useState(false)
  const lastHandledPluginHandoffIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!pluginHandoff || pluginHandoff.id === lastHandledPluginHandoffIdRef.current) return
    lastHandledPluginHandoffIdRef.current = pluginHandoff.id
    setStagedPluginHandoff({
      id: pluginHandoff.id,
      sourcePluginId: pluginHandoff.sourcePluginId,
      sourceLabel: pluginHandoff.sourceLabel,
      localSourceDetail: pluginHandoff.localSourceDetail,
      taskPreset: pluginHandoff.taskPreset,
      instruction: pluginHandoff.instruction,
      items: pluginHandoff.items,
      createdAt: pluginHandoff.createdAt
    })
    setAttachHistoryForPlugin(false)
  }, [pluginHandoff])

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const activeReqIdRef = useRef<string | null>(null)
  const activeAssistantIdRef = useRef<string | null>(null)
  const clearBufferedDeltaRef = useRef<() => void>(() => undefined)
  const isNearBottomRef = useRef(true)
  const lastHandledSelectionIdRef = useRef(0)

  // Load AI config & subscribe to updates + stream chunks
  useEffect(() => {
    void window.api
      .getAiConfig()
      .then(setAiConfig)
      .catch(() => undefined)

    const unsubCfg = window.api.onAiConfigChanged((cfg) => {
      setAiConfig(cfg)
    })

    let bufferedDelta = ''
    let bufferedTargetId: string | null = null
    let deltaRafId: number | null = null

    const resetBufferedDelta = () => {
      if (deltaRafId !== null) {
        cancelAnimationFrame(deltaRafId)
        deltaRafId = null
      }
      bufferedDelta = ''
      bufferedTargetId = null
    }
    clearBufferedDeltaRef.current = resetBufferedDelta

    const flushDelta = () => {
      if (deltaRafId !== null) {
        cancelAnimationFrame(deltaRafId)
        deltaRafId = null
      }
      if (!bufferedDelta || !bufferedTargetId) return
      const chunk = bufferedDelta
      const targetId = bufferedTargetId
      bufferedDelta = ''
      setMessages((prev) =>
        prev.map((m) => (m.id === targetId ? { ...m, content: m.content + chunk } : m))
      )
    }

    const unsubStream = window.api.onAiStreamEvent((ev: AiStreamEvent) => {
      if (ev.requestId !== activeReqIdRef.current) return
      const targetMsgId = activeAssistantIdRef.current
      if (!targetMsgId) return

      if (ev.type === 'delta' && ev.delta) {
        if (bufferedTargetId && bufferedTargetId !== targetMsgId) {
          resetBufferedDelta()
        }
        bufferedTargetId = targetMsgId
        bufferedDelta += ev.delta
        if (deltaRafId === null) {
          deltaRafId = requestAnimationFrame(flushDelta)
        }
      } else if (ev.type === 'done') {
        flushDelta()
        setMessages((prev) => {
          const next = prev.map((m) =>
            m.id === targetMsgId
              ? {
                  ...m,
                  content: ev.fullText && !m.content ? ev.fullText : m.content,
                  streaming: false
                }
              : m
          )
          return next.length > 60 ? next.slice(-60) : next
        })
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
      } else if (ev.type === 'error') {
        flushDelta()
        setMessages((prev) =>
          prev.map((m) =>
            m.id === targetMsgId
              ? {
                  ...m,
                  content: m.content
                    ? `${m.content}\n\n> ${ev.error || '生成已中断'}`
                    : ev.error || '调用 AI 失败，请检查模型配置',
                  streaming: false,
                  error: !m.content
                }
              : m
          )
        )
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
      }
    })

    return () => {
      if (deltaRafId !== null) cancelAnimationFrame(deltaRafId)
      bufferedDelta = ''
      unsubCfg()
      unsubStream()
      if (activeReqIdRef.current) {
        void window.api.abortAiChat(activeReqIdRef.current)
        activeReqIdRef.current = null
      }
    }
  }, [])

  // Protected note relock enforcement: immediately stop active generation and purge sensitive materials
  useEffect(() => {
    if (!isNoteLocked) return
    clearBufferedDeltaRef.current()
    if (activeReqIdRef.current) {
      void window.api.abortAiChat(activeReqIdRef.current)
      activeReqIdRef.current = null
      activeAssistantIdRef.current = null
      setStreamingReqId(null)
    }
    setPendingOverLimit(null)
    setMaterialNotice(null)
    onClearSelectionRequest?.()
    if (note?.id) {
      setMessages((prev) => prev.filter((m) => m.sourceNoteId !== note.id && m.selectionTarget?.noteId !== note.id))
    } else {
      setMessages([])
    }
  }, [isNoteLocked, note?.id, onClearSelectionRequest])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !isNearBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [messages])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(44, Math.min(el.scrollHeight, 120))}px`
  }, [input])

  const activeSelection = useMemo(
    () =>
      !isNoteLocked && selectionRequest && note && selectionRequest.noteId === note.id
        ? selectionRequest
        : null,
    [isNoteLocked, note, selectionRequest]
  )

  const allowKeylessEndpoint = Boolean(
    aiConfig &&
      (aiConfig.provider === 'ollama' ||
        aiConfig.provider === 'custom' ||
        isLocalAiEndpoint(aiConfig.baseUrl))
  )

  const isConfigured = Boolean(
    aiConfig &&
      aiConfig.baseUrl.trim() &&
      aiConfig.model.trim() &&
      (aiConfig.hasApiKey || allowKeylessEndpoint)
  )
  const modelName = isConfigured ? aiConfig?.model.trim() : undefined
  const endpointBadge = useMemo(() => formatAiEndpointBadge(aiConfig?.baseUrl), [aiConfig?.baseUrl])

  const handleStop = useCallback(() => {
    const reqId = activeReqIdRef.current
    if (!reqId) return
    void window.api.abortAiChat(reqId)
  }, [])

  // Live pre-send disclosure preview (Source · Scope · Actual chars · Local/Remote model)
  const preSendPreview = useMemo(() => {
    if (isNoteLocked) return '受保护笔记已锁定 · 暂不读取正文'
    const cursorCtx = getCursorContext?.() ?? null
    const resolved = resolveAiMaterial({
      taskKind: activeSelection ? 'selection' : 'chat',
      noteTitle: note?.title,
      noteContentMd: note?.contentMd,
      includeNoteContext,
      selectionText: activeSelection?.text ?? null,
      cursorContext: cursorCtx,
      scopeChoice: activeSelection ? 'auto' : noteScope
    })
    if (resolved.status === 'ready') {
      return formatPreSendDisclosure({
        sourceLabel: resolved.sourceLabel,
        scopeLabel: resolved.scopeLabel,
        charCount: resolved.charCount,
        endpointLabel: endpointBadge.label
      })
    }
    return `未附加材料 · ${endpointBadge.label}`
  }, [activeSelection, endpointBadge.label, getCursorContext, includeNoteContext, isNoteLocked, note?.contentMd, note?.title, noteScope])

  const sendPrompt = useCallback(
    async (
      promptText: string,
      options?: {
        promptLabel?: string
        taskKind?: AiTaskKind
        scopeOverride?: AiScopeChoice
        segmentIndex?: number
        isolateHistory?: boolean
        materialOverride?: {
          sourceLabel: string
          displaySourceLabel?: string
          scopeLabel: string
          text: string
        } | null
        selectionOverride?: {
          target: AiSelectionTarget
          text: string
        } | null
        historySlice?: UiMessage[]
      }
    ) => {
      const trimmed = promptText.trim()
      if (!trimmed || activeReqIdRef.current) return

      if (
        !options?.materialOverride &&
        isNoteLocked &&
        (includeNoteContext || options?.selectionOverride || activeSelection)
      ) {
        onToast('当前笔记已锁定，请先解锁后再读取正文', 'info')
        return
      }

      if (!isConfigured) {
        onToast('请先配置 AI 接口与密钥（支持 DeepSeek、通义千问、OpenAI 或本地 Ollama）', 'info')
        onOpenSettings()
        return
      }

      const taskKind: AiTaskKind = options?.taskKind ?? (options?.selectionOverride || activeSelection ? 'selection' : 'chat')
      const effectiveSelection =
        options?.selectionOverride !== undefined
          ? options.selectionOverride
          : activeSelection
            ? {
                target: {
                  noteId: activeSelection.noteId,
                  noteRevision: activeSelection.noteRevision,
                  source: activeSelection.source,
                  from: activeSelection.from,
                  to: activeSelection.to,
                  originalText: activeSelection.text,
                  rawOriginalText: activeSelection.rawText ?? activeSelection.text
                },
                text: activeSelection.text
              }
            : null

      const cursorCtx = getCursorContext?.() ?? null
      const materialRes = options?.materialOverride
        ? {
            status: 'ready' as const,
            sourceLabel: options.materialOverride.sourceLabel,
            scopeLabel: options.materialOverride.scopeLabel,
            text: options.materialOverride.text,
            charCount: options.materialOverride.text.length,
            totalSourceChars: options.materialOverride.text.length,
            truncated: false
          }
        : resolveAiMaterial({
            taskKind,
            noteTitle: note?.title,
            noteContentMd: isNoteLocked ? '' : note?.contentMd,
            includeNoteContext: isNoteLocked ? false : includeNoteContext,
            selectionText: effectiveSelection?.text ?? null,
            cursorContext: cursorCtx,
            scopeChoice: options?.scopeOverride ?? (taskKind === 'continue' ? 'cursor-before' : noteScope),
            segmentIndex: options?.segmentIndex
          })

      if (materialRes.status === 'no-material') {
        setMaterialNotice(materialRes.reason)
        onToast(materialRes.reason, 'info')
        return
      }

      if (materialRes.status === 'over-limit') {
        setPendingOverLimit({
          promptText: trimmed,
          promptLabel: options?.promptLabel || trimmed,
          taskKind,
          info: materialRes
        })
        return
      }

      setMaterialNotice(null)
      setPendingOverLimit(null)

      const reqId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const userMsgId = `${reqId}-u`
      const assistantMsgId = `${reqId}-a`

      const baseMessages = options?.historySlice ?? messages
      const historyForModel = options?.isolateHistory
        ? []
        : baseMessages
            .filter((m) => !m.error && m.content.trim())
            .slice(-10)
            .map((m) => ({ role: m.role, content: m.content }))

      const assembledPayload = assembleAiRequestMessages({
        material: materialRes.text
          ? {
              sourceLabel: materialRes.sourceLabel,
              scopeLabel: materialRes.scopeLabel,
              text: materialRes.text,
              truncatedNote: materialRes.truncatedNote
            }
          : null,
        history: historyForModel,
        userTask: trimmed
      })

      const usedMaterial: UsedMaterialRecord = {
        sourceLabel: options?.materialOverride?.displaySourceLabel ?? materialRes.sourceLabel,
        scopeLabel: materialRes.scopeLabel,
        charCount: materialRes.charCount,
        endpointLabel: endpointBadge.label,
        excerpt: materialRes.text,
        historyCount: historyForModel.length,
        truncatedNote: materialRes.truncatedNote
      }

      isNearBottomRef.current = true
      setMessages([
        ...baseMessages,
        {
          id: userMsgId,
          role: 'user',
          content: options?.promptLabel ? options.promptLabel : trimmed,
          sourceNoteId: note?.id ?? null
        },
        {
          id: assistantMsgId,
          role: 'assistant',
          content: '',
          streaming: true,
          promptLabel: options?.promptLabel,
          rawPrompt: trimmed,
          taskKind,
          selectionTarget: effectiveSelection?.target,
          selectionText: effectiveSelection?.text,
          usedMaterial,
          sourceNoteId: note?.id ?? null
        }
      ])
      setInput('')
      activeReqIdRef.current = reqId
      activeAssistantIdRef.current = assistantMsgId
      setStreamingReqId(reqId)

      try {
        await window.api.streamAiChat({
          requestId: reqId,
          messages: assembledPayload
        })
      } catch (err) {
        clearBufferedDeltaRef.current()
        const errMsg = err instanceof Error ? err.message : String(err)
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: errMsg, streaming: false, error: true }
              : m
          )
        )
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
      }
    },
    [
      activeSelection,
      endpointBadge.label,
      getCursorContext,
      includeNoteContext,
      isConfigured,
      isNoteLocked,
      messages,
      note,
      noteScope,
      onOpenSettings,
      onToast
    ]
  )

  // React to incoming editor selection AI action (once AI config is loaded)
  useEffect(() => {
    if (!activeSelection || aiConfig === null || isNoteLocked) return
    if (activeSelection.id === lastHandledSelectionIdRef.current) return
    lastHandledSelectionIdRef.current = activeSelection.id

    if (activeSelection.action === 'ask') {
      requestAnimationFrame(() => inputRef.current?.focus())
      return
    }

    if (activeReqIdRef.current) {
      clearBufferedDeltaRef.current()
      void window.api.abortAiChat(activeReqIdRef.current)
      activeReqIdRef.current = null
      activeAssistantIdRef.current = null
      setStreamingReqId(null)
    }

    const spec = SELECTION_ACTION_PROMPTS[activeSelection.action]
    void sendPrompt(spec.instruction, {
      promptLabel: `${spec.label}（${activeSelection.text.length} 字）`,
      taskKind: 'selection',
      isolateHistory: true,
      selectionOverride: {
        target: {
          noteId: activeSelection.noteId,
          noteRevision: activeSelection.noteRevision,
          source: activeSelection.source,
          from: activeSelection.from,
          to: activeSelection.to,
          originalText: activeSelection.text,
          rawOriginalText: activeSelection.rawText ?? activeSelection.text
        },
        text: activeSelection.text
      }
    })
  }, [activeSelection, aiConfig, isNoteLocked, sendPrompt])

  const handleRegenerate = useCallback(
    (assistantMsgId: string) => {
      if (activeReqIdRef.current) return
      const idx = messages.findIndex((m) => m.id === assistantMsgId)
      if (idx < 0) return
      const targetMsg = messages[idx]
      const rawPrompt = targetMsg.rawPrompt
      if (!rawPrompt) return
      const prevIsUser = idx > 0 && messages[idx - 1].role === 'user'
      const historySlice = messages.slice(0, prevIsUser ? idx - 1 : idx)
      void sendPrompt(rawPrompt, {
        promptLabel: targetMsg.promptLabel,
        taskKind: targetMsg.taskKind,
        selectionOverride:
          targetMsg.selectionTarget && targetMsg.selectionText
            ? { target: targetMsg.selectionTarget, text: targetMsg.selectionText }
            : null,
        historySlice
      })
    },
    [messages, sendPrompt]
  )

  const handleRecipeClick = useCallback(
    (recipe: QuickPromptRecipe) => {
      if (isNoteLocked) {
        onToast('当前笔记已锁定，请先解锁后再操作', 'info')
        return
      }
      if (activeSelection) {
        const instruction = `${recipe.label}下方引用材料（保留 Markdown 结构，直接输出结果）：`
        void sendPrompt(instruction, {
          promptLabel: `${recipe.label} · 选中片段（${activeSelection.text.length} 字）`,
          taskKind: recipe.id,
          isolateHistory: true
        })
        return
      }
      if (recipe.requiresNote && !includeNoteContext) {
        const msg = `「${recipe.label}」需要正文材料：请先开启「关联笔记」或在编辑器中选中一段文字`
        setMaterialNotice(msg)
        onToast(msg, 'info')
        return
      }
      if (recipe.requiresNote && (!note || !note.contentMd.trim())) {
        const msg = '当前笔记暂无正文内容，请先写一点文字或选中片段后再试'
        setMaterialNotice(msg)
        onToast(msg, 'info')
        return
      }
      const prompt = recipe.buildPrompt(note?.title || '')
      if (!recipe.requiresNote && (!includeNoteContext || !note?.contentMd.trim())) {
        setInput(prompt)
        inputRef.current?.focus()
        return
      }
      void sendPrompt(prompt, {
        promptLabel: `${recipe.label} · 《${note?.title || '当前笔记'}》`,
        taskKind: recipe.id
      })
    },
    [activeSelection, includeNoteContext, isNoteLocked, note, onToast, sendPrompt]
  )

  const handledRecipe = useRef(0)
  useEffect(() => {
    if (!recipeRequest || recipeRequest.noteId !== note?.id || !aiConfig || handledRecipe.current === recipeRequest.id)
      return
    handledRecipe.current = recipeRequest.id
    const recipe = QUICK_RECIPES.find((entry) => entry.id === recipeRequest.recipe)
    if (recipe) handleRecipeClick(recipe)
  }, [recipeRequest, note?.id, aiConfig, handleRecipeClick])

  const handleClearChat = () => {
    clearBufferedDeltaRef.current()
    if (activeReqIdRef.current) handleStop()
    setMessages([])
    setPendingOverLimit(null)
    setMaterialNotice(null)
  }

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      onToast('已复制到剪贴板', 'success')
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600)
    } catch {
      onToast('复制失败', 'error')
    }
  }

  const handleSaveAsNewNote = async (text: string) => {
    const firstHeading = text.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim()
    const fallbackTitle = note?.title ? `${note.title} · AI 整理` : 'AI 写作整理'
    const title = (firstHeading || fallbackTitle).slice(0, 60)
    await onCreateNoteFromAi(title, text)
  }

  const handleApplyReplace = (msg: UiMessage) => {
    if (!onReplaceSelection || !msg.selectionTarget || msg.applied) return
    const outcome = onReplaceSelection(msg.id, msg.content, msg.selectionTarget)
    if (outcome.status === 'replaced' || outcome.status === 'already-applied') {
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, applied: true, replaceConflict: null } : m))
      )
      return
    }
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, replaceConflict: outcome.message } : m))
    )
  }

  const canInsert = Boolean(note && !note.isDeleted && !isNoteLocked)
  const noteBodyLength = note?.contentMd.length || 0
  const isContextTruncated = !activeSelection && includeNoteContext && noteScope === 'full' && noteBodyLength > MAX_NOTE_CONTEXT_CHARS
  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i].id
    }
    return null
  }, [messages])

  return (
    <aside className="h-full w-full min-w-0 bg-list/50 dark:bg-sidebar/30 flex flex-col select-none">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-separator/50 px-3">
        <div className="min-w-0 flex-1">
          <Button
            variant={isConfigured ? 'plain' : 'primary'}
            size="sm"
            type="button"
            onClick={onOpenSettings}
            aria-label="AI 模型设置"
            title={modelName || '配置 AI 模型'}
            icon={<Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />}
            className="max-w-full justify-start"
          >
            <span className="truncate">{modelName || '配置模型'}</span>
          </Button>
        </div>
        {messages.length > 0 && (
          <IconButton size="xs" label="清空当前对话" onClick={handleClearChat}>
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </IconButton>
        )}
      </div>

      {/* Active Lock / Selection / Note Context Strip */}
      {isNoteLocked ? (
        <div className="px-3.5 py-2 border-b border-separator/70 bg-warning-soft/50 flex items-center gap-2 text-caption text-warning shrink-0">
          <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
          <span>当前笔记已加锁，已停止生成并清除相关材料</span>
        </div>
      ) : activeSelection ? (
        <div className="px-3.5 py-2 border-b border-separator/70 bg-accent-soft/60 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-1.5 text-caption">
            <Quote className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />
            <span className="text-primary font-medium shrink-0">
              已选中 {activeSelection.text.length} 字
            </span>
            <span className="text-secondary truncate">
              · {activeSelection.text.replace(/\s+/g, ' ').slice(0, 28)}
            </span>
          </div>
          {onClearSelectionRequest && (
            <Button
              variant="link"
              size="xs"
              type="button"
              onClick={onClearSelectionRequest}
              className="shrink-0"
            >
              切回全文
            </Button>
          )}
        </div>
      ) : (
        note && (
          <div className="px-3.5 py-2 border-b border-separator/70 bg-window/50 space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-caption">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 transition-colors ${
                    includeNoteContext ? 'bg-success' : 'bg-tertiary/50'
                  }`}
                />
                <span className="truncate text-secondary" title={includeNoteContext ? note.title : undefined}>
                  {includeNoteContext
                    ? `已关联《${note.title || '无标题笔记'}》`
                    : '自由对话（未读取当前笔记）'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {includeNoteContext && (
                  <SegmentedControl<'section' | 'full'>
                    size="sm"
                    value={noteScope}
                    onChange={(v) => {
                      setNoteScope(v)
                      setPendingOverLimit(null)
                    }}
                    options={[
                      { value: 'section', label: '当前节' },
                      { value: 'full', label: '全文' }
                    ]}
                  />
                )}
                <Button
                  variant={materialNotice && !includeNoteContext ? 'primary' : 'plain'}
                  size="xs"
                  onClick={() => {
                    setIncludeNoteContext((v) => !v)
                    setMaterialNotice(null)
                    setPendingOverLimit(null)
                  }}
                  className="px-1.5"
                >
                  {includeNoteContext ? '取消关联' : '关联笔记'}
                </Button>
              </div>
            </div>
            {isContextTruncated && (
              <div className="text-caption text-warning flex items-center justify-between gap-2">
                <span>全文共 {noteBodyLength.toLocaleString()} 字（超 {MAX_NOTE_CONTEXT_CHARS.toLocaleString()} 字），总结/提炼时可按节或分段处理</span>
              </div>
            )}
          </div>
        )
      )}

      {/* Staged External Plugin Material Card (OCR paragraphs / Diff hunks — review & remove before sending) */}
      {stagedPluginHandoff && (() => {
        const stagedMaterial = buildPluginHandoffAiMaterial(stagedPluginHandoff)
        return (
        <div className="px-3.5 py-2.5 border-b border-accent/30 bg-accent-soft/40 text-caption space-y-2 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-primary truncate" title={stagedMaterial.localDisplaySourceLabel}>
                待发送插件材料 · {stagedMaterial.localDisplaySourceLabel}
              </div>
              <div className="text-tertiary tabular-nums">
                共 {stagedPluginHandoff.items.length} 段 ·{' '}
                {stagedPluginHandoff.items.reduce((sum, item) => sum + item.text.length, 0).toLocaleString()} 字 ·{' '}
                {endpointBadge.label}
              </div>
              <div className="text-secondary mt-0.5">{stagedMaterial.preSendDisclosure}</div>
            </div>
            <IconButton
              size="xs"
              label="取消本次插件发送"
              onClick={() => {
                setStagedPluginHandoff(null)
                onClearPluginHandoff?.()
              }}
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
          <div className="max-h-36 overflow-y-auto mv-thin-scroll space-y-1">
            {stagedPluginHandoff.items.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-1.5 px-2 py-1.5 rounded-md bg-window border border-separator/70"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-tertiary truncate">{item.label}</div>
                  <div className="text-primary whitespace-pre-wrap break-words line-clamp-2">{item.text}</div>
                </div>
                <IconButton
                  size="xs"
                  label={`移出材料「${item.label}」`}
                  onClick={() => {
                    setStagedPluginHandoff((prev) => {
                      if (!prev) return null
                      const nextItems = prev.items.filter((entry) => entry.id !== item.id)
                      if (nextItems.length === 0) {
                        onClearPluginHandoff?.()
                        return null
                      }
                      return { ...prev, items: nextItems }
                    })
                  }}
                >
                  <X className="w-3 h-3" strokeWidth={2} />
                </IconButton>
              </div>
            ))}
          </div>
          {messages.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer">
              <Checkbox
                checked={attachHistoryForPlugin}
                onChange={(e) => setAttachHistoryForPlugin(e.target.checked)}
              />
              <span>附带当前对话历史（最近 {Math.min(10, messages.filter((m) => !m.error && m.content.trim()).length)} 条）；默认独立对话</span>
            </label>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              onClick={() => {
                setStagedPluginHandoff(null)
                onClearPluginHandoff?.()
              }}
            >
              取消
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={stagedPluginHandoff.items.length === 0 || Boolean(streamingReqId)}
              onClick={() => {
                const payload = stagedPluginHandoff
                const prepared = buildPluginHandoffAiMaterial(payload)
                const isolate = !attachHistoryForPlugin
                setStagedPluginHandoff(null)
                onClearPluginHandoff?.()
                void sendPrompt(payload.instruction, {
                  promptLabel: `${
                    payload.taskPreset === 'ocr-to-tasks' ? 'OCR 段落整理待办' : '总结选中文档差异'
                  }（${payload.items.length} 段）`,
                  taskKind: payload.taskPreset === 'ocr-to-tasks' ? 'tasks' : 'summary',
                  isolateHistory: isolate,
                  selectionOverride: null,
                  materialOverride: {
                    sourceLabel: prepared.requestSourceLabel,
                    displaySourceLabel: prepared.localDisplaySourceLabel,
                    scopeLabel: prepared.requestScopeLabel,
                    text: prepared.text
                  }
                })
              }}
            >
              确认发送给 AI
            </Button>
          </div>
        </div>
        )
      })()}

      {/* Missing material inline stop bar */}
      {materialNotice && (
        <div role="alert" className="px-3.5 py-2 border-b border-warning/30 bg-warning-soft/50 text-caption text-primary space-y-1.5 shrink-0">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" strokeWidth={2} />
            <span>{materialNotice}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {note && !includeNoteContext && (
              <Button
                size="xs"
                variant="primary"
                onClick={() => {
                  setIncludeNoteContext(true)
                  setMaterialNotice(null)
                }}
              >
                开启关联笔记
              </Button>
            )}
            <Button size="xs" variant="secondary" onClick={() => setMaterialNotice(null)}>
              知道了
            </Button>
          </div>
        </div>
      )}

      {/* Over-limit explicit choice bar for long note summary/tasks */}
      {pendingOverLimit && (
        <div className="px-3.5 py-2.5 border-b border-warning/40 bg-warning-soft/50 text-caption space-y-2 shrink-0">
          <div className="font-medium text-primary">
            {pendingOverLimit.info.sourceLabel} 共 {pendingOverLimit.info.totalSourceChars.toLocaleString()} 字，超过单次 {pendingOverLimit.info.maxChars.toLocaleString()} 字上限，请选择处理范围：
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pendingOverLimit.info.currentSection && (
              <Button
                size="xs"
                variant="primary"
                onClick={() => {
                  const req = pendingOverLimit
                  setPendingOverLimit(null)
                  void sendPrompt(req.promptText, {
                    promptLabel: `${req.promptLabel}（当前节）`,
                    taskKind: req.taskKind,
                    scopeOverride: 'section'
                  })
                }}
              >
                仅处理当前节「{pendingOverLimit.info.currentSection.title}」
              </Button>
            )}
            {pendingOverLimit.info.segments.slice(0, 4).map((seg) => (
              <Button
                key={seg.index}
                size="xs"
                variant="secondary"
                onClick={() => {
                  const req = pendingOverLimit
                  setPendingOverLimit(null)
                  void sendPrompt(req.promptText, {
                    promptLabel: `${req.promptLabel}（${seg.label}）`,
                    taskKind: req.taskKind,
                    scopeOverride: 'segment',
                    segmentIndex: seg.index
                  })
                }}
              >
                分段 {seg.index + 1}（{seg.label}）
              </Button>
            ))}
            <Button size="xs" variant="plain" onClick={() => setPendingOverLimit(null)}>
              取消
            </Button>
          </div>
        </div>
      )}

      {/* Body: Empty Satin Hero OR Conversation Stream */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget
          isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72
        }}
        className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-4 py-4 space-y-4"
      >
        {messages.length === 0 ? (
          isConfigured ? (
            <div className="space-y-2 mv-view-enter">
              <div className="px-0.5 text-caption font-medium text-tertiary tracking-wide">
                常用写作操作
              </div>
              <div className="grid grid-cols-2 gap-2 mv-stagger">
                {QUICK_RECIPES.map((recipe) => {
                  const Icon = recipe.icon
                  return (
                    <button
                      key={recipe.id}
                      type="button"
                      disabled={isNoteLocked}
                      onClick={() => handleRecipeClick(recipe)}
                      className="group text-left p-3 rounded-xl mv-satin-card flex flex-col gap-1.5 disabled:opacity-50"
                    >
                      <div className="flex items-center gap-1.5 text-primary">
                        <Icon
                          className="w-3.5 h-3.5 text-secondary group-hover:text-primary transition-colors shrink-0"
                          strokeWidth={1.75}
                        />
                        <span className="text-footnote font-semibold truncate">{recipe.label}</span>
                      </div>
                      <span className="text-footnote text-tertiary leading-snug line-clamp-2">
                        {recipe.subtitle}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <p className="text-footnote leading-relaxed text-secondary">
              配置模型后，可以提问、整理当前笔记或处理选中的文字。
            </p>
          )
        ) : (
          <div className="space-y-4">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end mv-note-enter">
                    <div className="max-w-[88%] px-3.5 py-2.5 rounded-xl rounded-br-md bg-subtle border border-separator/80 text-body text-primary leading-relaxed whitespace-pre-wrap break-words select-text">
                      {msg.content}
                    </div>
                  </div>
                )
              }

              const matOpen = expandedMaterialIds.has(msg.id)
              const diffOpen = expandedDiffIds.has(msg.id)
              return (
                <div key={msg.id} className="space-y-2 mv-note-enter">
                  <div className="flex items-center justify-between gap-2 min-w-0 text-caption text-tertiary">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Sparkles className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                      <span className="min-w-0 truncate">{aiConfig?.model || 'AI 助手'}</span>
                    </div>
                    {msg.usedMaterial && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMaterialIds((prev) => {
                            const next = new Set(prev)
                            if (next.has(msg.id)) next.delete(msg.id)
                            else next.add(msg.id)
                            return next
                          })
                        }
                        className="inline-flex items-center gap-0.5 text-caption text-secondary hover:text-primary shrink-0"
                      >
                        <span>所用材料 ({msg.usedMaterial.charCount} 字)</span>
                        {matOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    )}
                  </div>

                  {msg.usedMaterial && matOpen && (
                    <div className="p-2.5 rounded-lg bg-window border border-separator/80 text-caption text-secondary space-y-1">
                      <div className="text-primary font-medium">
                        {msg.usedMaterial.sourceLabel} · {msg.usedMaterial.scopeLabel} · {msg.usedMaterial.endpointLabel}
                      </div>
                      <div className="text-tertiary">
                        附带历史消息：{msg.usedMaterial.historyCount} 条
                        {msg.usedMaterial.truncatedNote ? ` · ${msg.usedMaterial.truncatedNote}` : ''}
                      </div>
                      {msg.usedMaterial.excerpt && (
                        <pre className="max-h-32 overflow-auto mv-thin-scroll p-2 rounded-md bg-subtle/70 font-mono text-caption text-primary whitespace-pre-wrap break-words select-text">
                          {msg.usedMaterial.excerpt}
                        </pre>
                      )}
                    </div>
                  )}

                  {msg.error ? (
                    <div className="p-3 rounded-xl bg-danger-soft/70 border border-danger/25 text-footnote text-danger leading-relaxed space-y-2">
                      <div>{msg.content}</div>
                      <div className="flex items-center gap-3">
                        {msg.rawPrompt && !streamingReqId && (
                          <Button variant="danger" size="xs" type="button" onClick={() => handleRegenerate(msg.id)}>
                            <RefreshCw className="w-3 h-3" strokeWidth={2} />
                            <span>重试</span>
                          </Button>
                        )}
                        <Button variant="link" size="xs" type="button" onClick={onOpenSettings}>
                          检查 AI 模型配置 →
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="px-0.5">
                      {msg.content ? (
                        <AiMarkdownBody text={msg.content} streaming={msg.streaming} />
                      ) : (
                        <div className="flex items-center gap-2 text-caption text-tertiary py-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-ink mv-pulse-dot" />
                          <span>正在思考与构思…</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Original vs Suggestion preview for selection replacements */}
                  {!msg.streaming && !msg.error && msg.selectionText && msg.content.trim() && diffOpen && (
                    <div className="rounded-lg border border-separator/80 bg-window p-2.5 space-y-2 text-caption">
                      <div>
                        <div className="text-danger font-medium mb-0.5">原文（{msg.selectionText.length} 字）</div>
                        <div className="p-2 rounded-md bg-danger-soft/40 text-primary whitespace-pre-wrap break-words select-text max-h-28 overflow-auto mv-thin-scroll">
                          {msg.selectionText}
                        </div>
                      </div>
                      <div>
                        <div className="text-success font-medium mb-0.5">建议（{msg.content.trim().length} 字）</div>
                        <div className="p-2 rounded-md bg-success-soft/40 text-primary whitespace-pre-wrap break-words select-text max-h-28 overflow-auto mv-thin-scroll">
                          {msg.content.trim()}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Replacement Conflict Recovery Banner (Zero silent fallback insertion!) */}
                  {msg.replaceConflict && (
                    <div
                      role="alert"
                      className="p-2.5 rounded-xl bg-warning-soft/70 border border-warning/40 text-caption text-primary space-y-2"
                    >
                      <div className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" strokeWidth={2} />
                        <span>{msg.replaceConflict}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {onFocusEditor && (
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => {
                              onFocusEditor()
                              onToast('请在编辑器中重新选中要替换的原文', 'info')
                            }}
                          >
                            重新选择原文
                          </Button>
                        )}
                        <Button size="xs" variant="secondary" onClick={() => void handleCopy(msg.id, msg.content)}>
                          复制建议
                        </Button>
                        {canInsert && (
                          <Button
                            size="xs"
                            variant="plain"
                            onClick={() => {
                              onInsertToNote(msg.content)
                              setMessages((prev) =>
                                prev.map((m) => (m.id === msg.id ? { ...m, replaceConflict: null } : m))
                              )
                            }}
                          >
                            改为插入当前光标
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {!msg.streaming && !msg.error && msg.content.trim() && (
                    <div className="flex items-center flex-wrap gap-1 pt-0.5">
                      {onReplaceSelection && msg.selectionTarget && (
                        <>
                          <Button
                            variant={msg.applied ? 'plain' : 'secondary'}
                            size="xs"
                            type="button"
                            disabled={msg.applied || isNoteLocked}
                            onClick={() => handleApplyReplace(msg)}
                          >
                            {msg.applied ? (
                              <>
                                <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                <span className="text-success">已替换</span>
                              </>
                            ) : (
                              <>
                                <Replace className="w-3 h-3" strokeWidth={2} />
                                <span>替换选中</span>
                              </>
                            )}
                          </Button>
                          {msg.selectionText && (
                            <Button
                              variant="plain"
                              size="xs"
                              type="button"
                              onClick={() =>
                                setExpandedDiffIds((prev) => {
                                  const next = new Set(prev)
                                  if (next.has(msg.id)) next.delete(msg.id)
                                  else next.add(msg.id)
                                  return next
                                })
                              }
                            >
                              {diffOpen ? '收起对照' : '对照原文'}
                            </Button>
                          )}
                        </>
                      )}
                      {canInsert && (
                        <Button
                          variant="secondary"
                          size="xs"
                          type="button"
                          onClick={() => onInsertToNote(msg.content)}
                        >
                          <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
                          <span>插入笔记</span>
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="xs"
                        type="button"
                        onClick={() => void handleSaveAsNewNote(msg.content)}
                      >
                        <FilePlus2 className="w-3 h-3" strokeWidth={1.75} />
                        <span>{note?.isLocked ? '存为受保护笔记' : '存为新笔记'}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.content)}
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-success" strokeWidth={2} />
                            <span className="text-success">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" strokeWidth={1.75} />
                            <span>复制</span>
                          </>
                        )}
                      </Button>
                      {msg.id === lastAssistantId && msg.rawPrompt && !streamingReqId && (
                        <Button
                          variant="secondary"
                          size="xs"
                          type="button"
                          onClick={() => handleRegenerate(msg.id)}
                          title="使用相同提示词重新生成"
                        >
                          <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                          <span>重写</span>
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Satin Floating Input Dock */}
      <div className="p-3 border-t border-separator/80 bg-sidebar/90 shrink-0 space-y-2">
        {messages.length > 0 && !streamingReqId && !isNoteLocked && (
          <div className="flex items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {QUICK_RECIPES.map((recipe) => {
              const Icon = recipe.icon
              return (
                <FilterChip
                  key={recipe.id}
                  type="button"
                  onClick={() => handleRecipeClick(recipe)}
                  className="shrink-0"
                >
                  <Icon className="w-3 h-3 opacity-80" strokeWidth={1.75} />
                  <span>{recipe.label}</span>
                </FilterChip>
              )
            })}
          </div>
        )}

        {/* Pre-send disclosure strip: Source · Scope · Actual Chars · Local/Remote Model */}
        <div
          data-testid="ai-presend-disclosure"
          className="px-1 text-caption text-tertiary truncate tabular-nums"
          title={preSendPreview}
        >
          发送范围：{preSendPreview}
        </div>

        <div className="rounded-xl bg-window border border-separator focus-within:border-separator-strong focus-within:ring-2 focus-within:ring-accent/15 transition-[color,background-color,border-color,box-shadow,transform,opacity] p-2.5 space-y-2 shadow-xs">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            disabled={isNoteLocked}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Escape' && streamingReqId) {
                e.preventDefault()
                handleStop()
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void sendPrompt(input)
              }
            }}
            placeholder={
              isNoteLocked
                ? '受保护笔记已锁定，解锁后可继续提问'
                : activeSelection
                  ? '对选中段落输入指令…'
                  : note && includeNoteContext
                    ? '围绕当前笔记提问或输入指令…'
                    : '输入问题或写作需求…'
            }
            className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none leading-relaxed max-h-[120px] mv-thin-scroll select-text disabled:opacity-50"
          />

          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="min-w-0 truncate text-caption text-tertiary">
              {streamingReqId ? '流式生成中… (Esc 停止)' : `↵ 发送 · ${formatShortcut('Shift+↵')} 换行`}
            </span>

            {streamingReqId ? (
              <Button variant="danger" size="sm" type="button" onClick={handleStop}>
                <Square className="w-3 h-3 fill-current" strokeWidth={2} />
                <span>停止</span>
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                type="button"
                disabled={!input.trim() || isNoteLocked}
                aria-label="发送给 AI"
                onClick={() => void sendPrompt(input)}
              >
                <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}

export default AiAssistantPanel
