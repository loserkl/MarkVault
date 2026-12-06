import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  Copy,
  CornerDownLeft,
  FilePlus2,
  FileText,
  Feather,
  Languages,
  ListChecks,
  ListTree,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  Wand2,
  X
} from 'lucide-react'
import type { AiChatMessage, AiConfig, AiStreamEvent, Note } from '@shared/types'
import { getAiProviderPreset } from '@shared/aiPresets'
import { IconButton } from '../ui'

export interface AiAssistantPanelProps {
  note: Note | null
  onClose: () => void
  onOpenSettings: () => void
  onInsertToNote: (markdown: string) => void
  onCreateNoteFromAi: (title: string, markdown: string) => Promise<void>
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  streaming?: boolean
  error?: boolean
  promptLabel?: string
}

interface QuickPromptRecipe {
  id: string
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
      `请为《${title}》进行文字润色：保持原意与个人风格，消除冗余和拗口表达，让行文更克制、流畅、有质感，直接输出润色后的 Markdown 正文。`
  },
  {
    id: 'summary',
    label: '提炼摘要',
    subtitle: '浓缩核心观点与关键结论',
    icon: FileText,
    requiresNote: true,
    buildPrompt: (title) =>
      `请阅读《${title}》，用简洁凝练的中文输出：1）一句话核心主旨；2）3~5 条关键要点（无序列表）。`
  },
  {
    id: 'outline',
    label: '大纲梳理',
    subtitle: '重构结构层次与逻辑脉络',
    icon: ListTree,
    requiresNote: true,
    buildPrompt: (title) =>
      `请为《${title}》梳理一份结构清晰、层次递进的 Markdown 二级/三级标题大纲，并指出当前逻辑可补充的切入点。`
  },
  {
    id: 'continue',
    label: '续写灵感',
    subtitle: '承接语境自然延伸下一段',
    icon: Wand2,
    requiresNote: true,
    buildPrompt: (title) =>
      `请承接《${title}》的结尾语境与行文节奏，自然续写 2~3 个高质量段落，保持语气一致、避免套话。`
  },
  {
    id: 'translate',
    label: '中英雅译',
    subtitle: '自然地道的双语互译润色',
    icon: Languages,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请将《${title}》的核心内容翻译为自然、地道的英文（若原文为英文则译为雅致中文），保留 Markdown 结构。`
        : '请帮我把下面这段文字翻译为自然、地道的英文（如为英文则译为雅致中文）：\n'
  },
  {
    id: 'tasks',
    label: '提取待办',
    subtitle: '抽取可执行 Markdown 清单',
    icon: ListChecks,
    requiresNote: true,
    buildPrompt: (title) =>
      `请从《${title}》中提取所有具体可落地的行动项，以标准 Markdown 任务清单（- [ ] 事项）格式输出，按优先级排序。`
  }
]

const MAX_NOTE_CONTEXT_CHARS = 6000

/**
 * Lightweight, XSS-safe Markdown block renderer for AI replies (headings, code blocks, lists, inline bold/code).
 */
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
      <div className="space-y-2 text-footnote text-primary/95 leading-[1.72] break-words select-text">
        {blocks.map((block, bIdx) => {
          if (block.kind === 'code') {
            return (
              <div
                key={bIdx}
                className="rounded-xl bg-window border border-separator overflow-hidden my-1.5"
              >
                {block.lang && (
                  <div className="px-3 py-1 border-b border-separator/70 text-caption font-mono text-tertiary uppercase tracking-wider">
                    {block.lang}
                  </div>
                )}
                <pre className="p-3 overflow-x-auto mv-thin-scroll font-mono text-caption text-primary leading-relaxed">
                  <code>{block.content}</code>
                </pre>
              </div>
            )
          }

          return (
            <div key={bIdx} className="space-y-1.5">
              {block.lines.map((line, lIdx) => {
                const trimmed = line.trim()
                if (!trimmed) return <div key={lIdx} className="h-1" />
                const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
                if (hMatch) {
                  return (
                    <div
                      key={lIdx}
                      className={`font-semibold text-primary tracking-tight pt-1 ${
                        hMatch[1].length === 1 ? 'text-callout' : 'text-body'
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
                        className={`mt-1 w-3.5 h-3.5 rounded-[4px] border shrink-0 flex items-center justify-center ${
                          checked
                            ? 'bg-ink border-ink text-on-ink'
                            : 'border-separator-strong bg-window'
                        }`}
                      >
                        {checked && <Check className="w-2.5 h-2.5" strokeWidth={2.5} />}
                      </span>
                      <span className={checked ? 'line-through text-tertiary' : ''}>
                        {renderInline(taskMatch[2])}
                      </span>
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
  onClose,
  onOpenSettings,
  onInsertToNote,
  onCreateNoteFromAi,
  onToast
}) => {
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [input, setInput] = useState('')
  const [includeNoteContext, setIncludeNoteContext] = useState(true)
  const [streamingReqId, setStreamingReqId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const activeReqIdRef = useRef<string | null>(null)
  const activeAssistantIdRef = useRef<string | null>(null)

  // Load AI config & subscribe to updates + stream chunks
  useEffect(() => {
    void window.api
      .getAiConfig()
      .then(setAiConfig)
      .catch(() => undefined)

    const unsubCfg = window.api.onAiConfigChanged((cfg) => {
      setAiConfig(cfg)
    })

    const unsubStream = window.api.onAiStreamEvent((ev: AiStreamEvent) => {
      if (ev.requestId !== activeReqIdRef.current) return
      const targetMsgId = activeAssistantIdRef.current
      if (!targetMsgId) return

      if (ev.type === 'delta' && ev.delta) {
        setMessages((prev) =>
          prev.map((m) => (m.id === targetMsgId ? { ...m, content: m.content + ev.delta } : m))
        )
      } else if (ev.type === 'done') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === targetMsgId
              ? {
                  ...m,
                  content: ev.fullText && !m.content ? ev.fullText : m.content,
                  streaming: false
                }
              : m
          )
        )
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
      } else if (ev.type === 'error') {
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
      unsubCfg()
      unsubStream()
      if (activeReqIdRef.current) {
        void window.api.abortAiChat(activeReqIdRef.current)
        activeReqIdRef.current = null
      }
    }
  }, [])

  // Smooth auto-scroll on new messages / streaming chunks
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [messages])

  const presetMeta = useMemo(
    () => (aiConfig ? getAiProviderPreset(aiConfig.provider) : null),
    [aiConfig]
  )

  const allowKeylessEndpoint = Boolean(
    aiConfig &&
      (aiConfig.provider === 'ollama' ||
        aiConfig.provider === 'custom' ||
        aiConfig.baseUrl.includes('127.0.0.1') ||
        aiConfig.baseUrl.includes('localhost'))
  )

  const isConfigured = Boolean(
    aiConfig &&
      aiConfig.baseUrl.trim() &&
      aiConfig.model.trim() &&
      (aiConfig.hasApiKey || allowKeylessEndpoint)
  )

  const handleStop = useCallback(() => {
    const reqId = activeReqIdRef.current
    if (!reqId) return
    void window.api.abortAiChat(reqId)
  }, [])

  const sendPrompt = useCallback(
    async (promptText: string, promptLabel?: string) => {
      const trimmed = promptText.trim()
      if (!trimmed || activeReqIdRef.current) return

      if (!isConfigured) {
        onToast('请先配置 AI 接口与密钥（支持 DeepSeek、通义千问、OpenAI 或本地 Ollama）', 'info')
        onOpenSettings()
        return
      }

      const reqId = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const userMsgId = `${reqId}-u`
      const assistantMsgId = `${reqId}-a`

      const historyPayload: AiChatMessage[] = []
      if (includeNoteContext && note) {
        const body = note.contentMd.trim()
        const clipped =
          body.length > MAX_NOTE_CONTEXT_CHARS
            ? `${body.slice(0, MAX_NOTE_CONTEXT_CHARS)}\n\n[…后续内容因长度已截断]`
            : body
        historyPayload.push({
          role: 'system',
          content: `当前用户正在编辑的 MarkVault 笔记信息：\n标题：《${note.title || '无标题笔记'}》\n正文：\n${clipped || '（正文目前为空）'}`
        })
      }

      for (const m of messages.slice(-10)) {
        if (!m.error && m.content.trim()) {
          historyPayload.push({ role: m.role, content: m.content })
        }
      }
      historyPayload.push({ role: 'user', content: trimmed })

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', content: promptLabel ? `${promptLabel}` : trimmed },
        { id: assistantMsgId, role: 'assistant', content: '', streaming: true }
      ])
      setInput('')
      activeReqIdRef.current = reqId
      activeAssistantIdRef.current = assistantMsgId
      setStreamingReqId(reqId)

      try {
        await window.api.streamAiChat({
          requestId: reqId,
          messages: historyPayload
        })
      } catch (err) {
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
    [includeNoteContext, isConfigured, messages, note, onOpenSettings, onToast]
  )

  const handleRecipeClick = (recipe: QuickPromptRecipe) => {
    if (recipe.requiresNote && (!note || !note.contentMd.trim())) {
      onToast('当前笔记暂无正文内容，请先写一点文字或直接下方提问', 'info')
      inputRef.current?.focus()
      return
    }
    const prompt = recipe.buildPrompt(note?.title || '')
    if (!recipe.requiresNote && !note?.contentMd.trim()) {
      setInput(prompt)
      inputRef.current?.focus()
      return
    }
    void sendPrompt(prompt, `${recipe.label} · 《${note?.title || '当前笔记'}》`)
  }

  const handleClearChat = () => {
    if (activeReqIdRef.current) handleStop()
    setMessages([])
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

  const canInsert = Boolean(note && !note.isDeleted)

  return (
    <aside className="w-[360px] h-full border-l border-separator bg-sidebar/96 backdrop-blur-xl flex flex-col select-none">
      {/* Satin Header */}
      <div className="h-11 px-3.5 border-b border-separator/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-lg bg-elevated border border-separator flex items-center justify-center text-primary shrink-0 shadow-xs">
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.85} />
          </span>
          <span className="text-body font-semibold text-primary tracking-tight shrink-0">
            AI 助手
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            title="点击切换模型或修改配置"
            className="min-w-0 px-2 py-0.5 rounded-sm bg-subtle hover:bg-subtle-hover border border-separator/80 text-caption text-secondary hover:text-primary truncate transition-colors"
          >
            {isConfigured
              ? aiConfig?.model || presetMeta?.label
              : '未配置模型'}
          </button>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {messages.length > 0 && (
            <IconButton label="清空当前对话" onClick={handleClearChat}>
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.85} />
            </IconButton>
          )}
          <IconButton label="AI 模型设置" onClick={onOpenSettings}>
            <Settings2 className="w-3.5 h-3.5" strokeWidth={1.85} />
          </IconButton>
          <IconButton label="关闭 AI 助手" shortcut="Mod+J" onClick={onClose}>
            <X className="w-4 h-4" strokeWidth={1.85} />
          </IconButton>
        </div>
      </div>

      {/* Active Note Context Strip */}
      {note && (
        <div className="px-3.5 py-2 border-b border-separator/70 bg-window/50 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIncludeNoteContext((v) => !v)}
            className="min-w-0 flex items-center gap-2 text-caption transition-colors group"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 transition-colors ${
                includeNoteContext ? 'bg-success' : 'bg-tertiary/50'
              }`}
            />
            <span className="text-secondary group-hover:text-primary truncate">
              {includeNoteContext
                ? `已关联《${note.title || '无标题笔记'}》`
                : '自由对话（未读取当前笔记）'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setIncludeNoteContext((v) => !v)}
            className="text-caption text-tertiary hover:text-primary shrink-0 transition-colors"
          >
            {includeNoteContext ? '取消关联' : '关联笔记'}
          </button>
        </div>
      )}

      {/* Body: Empty Satin Hero OR Conversation Stream */}
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto mv-thin-scroll px-4 py-4 space-y-4"
      >
        {messages.length === 0 ? (
          <div className="py-3 space-y-5 mv-view-enter">
            {/* Satin Monochrome Centerpiece */}
            <div className="text-center space-y-2.5 pt-2">
              <div className="w-11 h-11 rounded-2xl mv-satin-card mx-auto flex items-center justify-center text-primary">
                <Sparkles className="w-5 h-5" strokeWidth={1.7} />
              </div>
              <div className="space-y-1">
                <h4 className="text-callout font-semibold text-primary tracking-tight">
                  以文字为伴，静候灵感
                </h4>
                <p className="text-caption text-secondary leading-relaxed px-2">
                  结合当前笔记上下文进行润色、提炼、续写与翻译，回复可一键写入正文。
                </p>
              </div>
            </div>

            {/* Unconfigured Gentle Setup Card */}
            {!isConfigured && (
              <div className="p-3.5 rounded-2xl mv-satin-card space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-footnote font-semibold text-primary">
                      尚未连接 AI 模型
                    </div>
                    <p className="text-caption text-secondary mt-0.5 leading-relaxed">
                      直连 DeepSeek、通义千问、OpenAI、智谱 GLM、Kimi 或本地 Ollama，密钥由系统钥匙串加密保存。
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="w-full h-8 rounded-lg bg-ink hover:bg-ink-hover text-on-ink text-caption font-medium mv-btn-primary active:scale-[0.98] transition-all"
                >
                  前往配置 AI 模型
                </button>
              </div>
            )}

            {/* Satin 2-Column Writing Prompt Recipes */}
            <div className="space-y-2">
              <div className="px-0.5 text-caption font-medium text-tertiary tracking-wide">
                写作配方 · 一键触发
              </div>
              <div className="grid grid-cols-2 gap-2 mv-stagger">
                {QUICK_RECIPES.map((recipe) => {
                  const Icon = recipe.icon
                  return (
                    <button
                      key={recipe.id}
                      type="button"
                      onClick={() => handleRecipeClick(recipe)}
                      className="group text-left p-3 rounded-xl mv-satin-card flex flex-col gap-1.5"
                    >
                      <div className="flex items-center gap-1.5 text-primary">
                        <Icon
                          className="w-3.5 h-3.5 text-secondary group-hover:text-primary transition-colors shrink-0"
                          strokeWidth={1.85}
                        />
                        <span className="text-footnote font-semibold truncate">{recipe.label}</span>
                      </div>
                      <span className="text-caption text-tertiary leading-snug line-clamp-2">
                        {recipe.subtitle}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((msg) =>
              msg.role === 'user' ? (
                <div key={msg.id} className="flex justify-end mv-note-enter">
                  <div className="max-w-[88%] px-3.5 py-2.5 rounded-2xl rounded-br-md bg-subtle border border-separator/80 text-footnote text-primary leading-relaxed whitespace-pre-wrap break-words select-text">
                    {msg.content}
                  </div>
                </div>
              ) : (
                <div key={msg.id} className="space-y-2 mv-note-enter">
                  <div className="flex items-center gap-1.5 text-caption text-tertiary">
                    <Sparkles className="w-3 h-3" strokeWidth={1.85} />
                    <span>{aiConfig?.model || 'AI 助手'}</span>
                  </div>

                  {msg.error ? (
                    <div className="p-3 rounded-xl bg-danger-soft/70 border border-danger/25 text-footnote text-danger leading-relaxed space-y-2">
                      <div>{msg.content}</div>
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="text-caption font-medium underline underline-offset-2 hover:opacity-80"
                      >
                        检查 AI 模型配置 →
                      </button>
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

                  {!msg.streaming && !msg.error && msg.content.trim() && (
                    <div className="flex items-center flex-wrap gap-1 pt-0.5">
                      {canInsert && (
                        <button
                          type="button"
                          onClick={() => onInsertToNote(msg.content)}
                          className="h-6 px-2 rounded-md bg-elevated hover:bg-subtle border border-separator text-caption text-secondary hover:text-primary inline-flex items-center gap-1 transition-all active:scale-95"
                        >
                          <CornerDownLeft className="w-3 h-3" strokeWidth={1.85} />
                          <span>插入笔记</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSaveAsNewNote(msg.content)}
                        className="h-6 px-2 rounded-md bg-elevated hover:bg-subtle border border-separator text-caption text-secondary hover:text-primary inline-flex items-center gap-1 transition-all active:scale-95"
                      >
                        <FilePlus2 className="w-3 h-3" strokeWidth={1.85} />
                        <span>存为新笔记</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.content)}
                        className="h-6 px-2 rounded-md bg-transparent hover:bg-subtle text-caption text-tertiary hover:text-primary inline-flex items-center gap-1 transition-all active:scale-95"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-success" strokeWidth={2} />
                            <span className="text-success">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" strokeWidth={1.85} />
                            <span>复制</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* Satin Floating Input Dock */}
      <div className="p-3 border-t border-separator/80 bg-sidebar/90 shrink-0">
        <div className="rounded-2xl bg-window border border-separator focus-within:border-separator-strong focus-within:ring-2 focus-within:ring-accent/15 transition-all p-2.5 space-y-2 shadow-xs">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void sendPrompt(input)
              }
            }}
            placeholder={
              note && includeNoteContext
                ? '围绕当前笔记提问，或输入写作指令…'
                : '输入问题或写作需求…'
            }
            className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary/80 focus:outline-none leading-relaxed max-h-28 mv-thin-scroll select-text"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-caption text-tertiary">
              {streamingReqId ? '流式生成中…' : '↵ 发送 · ⇧↵ 换行'}
            </span>

            {streamingReqId ? (
              <button
                type="button"
                onClick={handleStop}
                className="h-7 px-2.5 rounded-lg bg-danger-soft text-danger hover:bg-danger/15 text-caption font-medium inline-flex items-center gap-1 active:scale-95 transition-all"
              >
                <Square className="w-3 h-3 fill-current" strokeWidth={2} />
                <span>停止</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!input.trim()}
                aria-label="发送给 AI"
                onClick={() => void sendPrompt(input)}
                className="w-7 h-7 rounded-lg bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center active:scale-90 transition-all"
              >
                <ArrowUp className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}

export default AiAssistantPanel
