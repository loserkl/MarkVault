import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Code2,
  Database,
  Feather,
  FileText,
  GitFork,
  Image,
  Languages,
  Layers,
  Lightbulb,
  ListChecks,
  ListTree,
  Mail,
  Megaphone,
  ScanText,
  ShieldCheck,
  Sparkles,
  SpellCheck2,
  Table2,
  Tags,
  Wand2,
  Workflow
} from 'lucide-react'
import type {
  AiActionPlan,
  AiChatMessage,
  AiCitationItem,
  AiConfig,
  AiConversationRecord,
  AiConversationSummary,
  AiReasoningEffort,
  AiStoredMessage,
  AiStreamEvent,
  Note,
  NoteSummary
} from '@shared/types'
import { getPluginHandoffCapability } from '@shared/ai/capabilities'
import { AI_PROMPTS_ZH, MARKVAULT_CHAT_SYSTEM_CONTEXT } from '@shared/ai/prompts'
import { getAiProviderPreset, inferModelMeta } from '@shared/aiPresets'
import { computeMaterialCharBudget } from '@shared/ai/tokens'
import type { PluginToAiHandoffPayload } from '@shared/workbenchTypes'
import { assembleAiRequestMessages, buildPluginHandoffAiMaterial } from '@shared/aiPromptAssembly'
import {
  buildVaultKnowledgeMaterial,
  extractAiChecklistTasks,
  extractAiSuggestedTags,
  extractVaultRagKeywords,
  type CustomAiPrompt,
  type VaultRefNote
} from '@shared/aiOutputActions'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { deriveConversationTitle } from '@shared/aiTextDiff'
import { aiClient } from '../services/ai/aiClient'
import { resolvePanelRoute } from '../services/ai/panelRoute'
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
import { copyTextToClipboard } from '../utils/clipboardWrite'
import { usePref, useStoredBool } from '../utils/prefs'
import { usePresence } from '../hooks/usePresence'
import { useStickyChatScroll } from '../hooks/useStickyChatScroll'
import { MenuSection, MenuSeparator, Popover, PortalMenu, Sheet, useConfirm } from '../ui'
import type { SelectionAiAction } from './editor/SelectionBubble'
import { AiChatHeader } from './ai/AiChatHeader'
import { AiComposer } from './ai/AiComposer'
import type { AiImageGenSubmitPayload } from './ai/AiImageGenPopover'
import { AiEmptyState, type AiStarterCard } from './ai/AiEmptyState'
import { AiHistoryList } from './ai/AiHistoryList'
import { AiMessageItem } from './ai/AiMessageItem'
import type { SlashCandidateItem } from './ai/AiSlashPalette'
import { AiStatusQueue, type AiUndoBanner } from './ai/AiStatusQueue'
import type {
  AssistantMessageVariant,
  SelectionRefinementOption,
  UiMessage,
  UsedMaterialRecord
} from './ai/aiPanelTypes'

const EMPTY_STRINGS: readonly string[] = []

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
  open?: boolean
  recipeRequest?: { id: number; noteId: string; recipe: 'continue' | 'summary' | 'tasks' } | null
  externalPromptRequest?: {
    id: number
    prompt: string
    label?: string
    enableKb?: boolean
    imageDataUrl?: string
    capabilityId?: string
    initialAssistantReply?: string
  } | null
  onClearExternalPromptRequest?: () => void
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
  onAppendToNote?: (markdown: string) => void
  onReplaceSelection?: (
    messageId: string,
    markdown: string,
    range: AiSelectionTarget
  ) => AiReplaceOutcome
  onUndoNoteApply?: () => void
  onCreateNoteFromAi: (title: string, markdown: string) => Promise<void | boolean>
  onSelectNote?: (noteId: string, headingText?: string) => void
  onAddTag?: (tagName: string) => void
  isWideDrawer?: boolean
  onToggleDrawerWidth?: () => void
  requestedConversation?: { id: string; seq: number } | null
  onConsumeRequestedConversation?: () => void
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void
}

const SELECTION_ACTION_PROMPTS: Record<
  Exclude<SelectionAiAction, 'ask' | 'more'>,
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
  },
  flowchart: {
    label: '转为流程图',
    instruction: AI_PROMPTS_ZH['write.mermaid']
  }
}

const SELECTION_REFINEMENTS: SelectionRefinementOption[] = [
  {
    id: 'shorter',
    label: '再精简',
    instruction:
      '请把下方引用材料改写得更精炼，压缩约 30% 字数同时保留全部核心信息，仅直接输出改写后的 Markdown 正文。'
  },
  {
    id: 'formal',
    label: '更正式',
    instruction:
      '请把下方引用材料改写为专业、克制、正式的书面表达，保持原意不变，仅直接输出改写后的 Markdown 正文。'
  },
  {
    id: 'casual',
    label: '更自然口语',
    instruction:
      '请把下方引用材料改写得更亲切自然、通俗易读，消除生硬腔调，仅直接输出改写后的 Markdown 正文。'
  },
  {
    id: 'expand',
    label: '补充细节',
    instruction:
      '请在保留原意和语气的基础上，为下方引用材料适度补充论据或细节，使表达更丰满有说服力，仅直接输出改写后的 Markdown 正文。'
  }
]

interface QuickPromptRecipe {
  id: string
  taskKind: Exclude<AiTaskKind, 'chat' | 'selection'>
  label: string
  subtitle: string
  icon: React.FC<{ className?: string; strokeWidth?: number }>
  requiresNote: boolean
  buildPrompt: (noteTitle: string) => string
}

const CUSTOM_PROMPTS_STORAGE_KEY = 'mv:aiCustomPrompts'
const LAST_ACTIVE_CONV_KEY = 'mv:ai:lastActiveConvId'

function readLastActiveConvId(): string | null {
  try {
    const val = localStorage.getItem(LAST_ACTIVE_CONV_KEY)?.trim()
    return val || null
  } catch {
    return null
  }
}

function writeLastActiveConvId(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_ACTIVE_CONV_KEY, id)
    else localStorage.removeItem(LAST_ACTIVE_CONV_KEY)
  } catch {
    // ignore storage quota errors
  }
}

function readCustomAiPrompts(): CustomAiPrompt[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PROMPTS_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is CustomAiPrompt =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as CustomAiPrompt).id === 'string' &&
          typeof (item as CustomAiPrompt).label === 'string' &&
          typeof (item as CustomAiPrompt).instruction === 'string'
      )
      .slice(0, 20)
  } catch {
    return []
  }
}

function writeCustomAiPrompts(list: readonly CustomAiPrompt[]): void {
  try {
    localStorage.setItem(CUSTOM_PROMPTS_STORAGE_KEY, JSON.stringify(list.slice(0, 20)))
  } catch {
    // ignore storage quota errors
  }
}

const QUICK_RECIPES: QuickPromptRecipe[] = [
  {
    id: 'polish',
    taskKind: 'polish',
    label: '润色文采',
    subtitle: '优化表达质感，保留原意',
    icon: Feather,
    requiresNote: true,
    buildPrompt: (title) =>
      `请为《${title}》的引用内容进行文字润色：保持原意与个人风格，消除冗余和拗口表达，直接输出润色后的 Markdown 正文。`
  },
  {
    id: 'summary',
    taskKind: 'summary',
    label: '提炼摘要',
    subtitle: '浓缩核心观点与关键结论',
    icon: FileText,
    requiresNote: true,
    buildPrompt: (title) =>
      `请阅读《${title}》的引用内容，用简洁凝练的中文输出：1）一句话核心主旨；2）3~5 条关键要点（无序列表）。`
  },
  {
    id: 'mermaid',
    taskKind: 'mermaid',
    label: '画流程图',
    subtitle: '生成可渲染的 Mermaid 图表',
    icon: Workflow,
    requiresNote: true,
    buildPrompt: (title) =>
      `请根据《${title}》的引用内容提炼核心流程或架构关系，输出可直接渲染的标准 \`\`\`mermaid 代码块（优先使用 flowchart LR 或 flowchart TD），并在图下附 2~3 条简明说明。`
  },
  {
    id: 'tasks',
    taskKind: 'tasks',
    label: '提取待办',
    subtitle: '提取可执行任务清单',
    icon: ListChecks,
    requiresNote: true,
    buildPrompt: (title) =>
      `请从《${title}》的引用内容中提取所有具体可落地的行动项，以标准 Markdown 任务清单（- [ ] 事项）格式输出，按优先级排序。`
  },
  {
    id: 'outline',
    taskKind: 'outline',
    label: '大纲梳理',
    subtitle: '重构结构层次与逻辑脉络',
    icon: ListTree,
    requiresNote: true,
    buildPrompt: (title) =>
      `请为《${title}》的引用内容梳理一份结构清晰、层次递进的 Markdown 二级/三级标题大纲，并指出当前逻辑可补充的切入点。`
  },
  {
    id: 'continue',
    taskKind: 'continue',
    label: '续写灵感',
    subtitle: '承接光标前文自然延伸',
    icon: Wand2,
    requiresNote: true,
    buildPrompt: (title) =>
      `请紧接《${title}》光标前文的结尾语境与结论节奏，自然续写 2~3 个高质量段落，保持语气一致、避免套话。`
  },
  {
    id: 'translate',
    taskKind: 'translate',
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
    id: 'mindmap',
    taskKind: 'mermaid',
    label: '画思维导图',
    subtitle: '提炼层级结构为可视化导图',
    icon: GitFork,
    requiresNote: true,
    buildPrompt: (title) =>
      `请把《${title}》的引用内容提炼为清晰易读的 Mermaid 思维导图：\n${AI_PROMPTS_ZH['write.mindmap']}`
  },
  {
    id: 'review',
    taskKind: 'review',
    label: '深度批判评审',
    subtitle: '挑出逻辑漏洞、盲点与改进点',
    icon: ShieldCheck,
    requiresNote: true,
    buildPrompt: (title) =>
      `请针对《${title}》的引用内容进行批判性评审：\n${AI_PROMPTS_ZH['write.critique']}`
  },
  {
    id: 'feynman',
    taskKind: 'summary',
    label: '费曼通俗讲解',
    subtitle: '用生活类比把难懂概念讲透',
    icon: Lightbulb,
    requiresNote: true,
    buildPrompt: (title) =>
      `请用费曼学习法讲解《${title}》的核心概念：\n${AI_PROMPTS_ZH['write.feynman']}`
  },
  {
    id: 'flashcards',
    taskKind: 'custom',
    label: '提炼知识闪卡',
    subtitle: '生成 Q&A 记忆卡与自测题',
    icon: Layers,
    requiresNote: true,
    buildPrompt: (title) =>
      `请把《${title}》转化为学习记忆闪卡：\n${AI_PROMPTS_ZH['write.flashcards']}`
  },
  {
    id: 'brainstorm',
    taskKind: 'custom',
    label: '头脑风暴',
    subtitle: '发散多个落地创意与评估',
    icon: Sparkles,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请围绕《${title}》进行多维度头脑风暴：\n${AI_PROMPTS_ZH['write.brainstorm']}`
        : `${AI_PROMPTS_ZH['write.brainstorm']}\n\n主题：`
  },
  {
    id: 'social-post',
    taskKind: 'polish',
    label: '改写分享文案',
    subtitle: '转为高可读分享文案',
    icon: Megaphone,
    requiresNote: true,
    buildPrompt: (title) =>
      `请把《${title}》改写为分享文案：\n${AI_PROMPTS_ZH['write.social-post']}`
  },
  {
    id: 'email',
    taskKind: 'custom',
    label: '起草专业邮件',
    subtitle: '结论先行，礼貌清晰可直接发',
    icon: Mail,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请基于《${title}》的要点起草专业邮件：\n${AI_PROMPTS_ZH['write.email']}`
        : `${AI_PROMPTS_ZH['write.email']}\n\n要点：`
  },
  {
    id: 'proofread',
    taskKind: 'proofread',
    label: '纠错校对',
    subtitle: '排查错别字、病句与标点',
    icon: SpellCheck2,
    requiresNote: true,
    buildPrompt: (title) =>
      `请仔细校对《${title}》的引用内容：先用简明表格列出发现的错别字、语病、标点或事实瑕疵（原文 → 建议 → 原因），最后给出修订后的完整正文；若无明显问题请如实说明。`
  },
  {
    id: 'structure',
    taskKind: 'structure',
    label: '结构整理',
    subtitle: '化散为整，转成表格或卡片',
    icon: Table2,
    requiresNote: true,
    buildPrompt: (title) =>
      `请将《${title}》中零散的信息整理为结构清晰的 Markdown 文档：提炼主题小节，并将适合对比或归类的信息整理为 Markdown 表格与要点清单。`
  },
  {
    id: 'meeting',
    taskKind: 'meeting',
    label: '会议纪要',
    subtitle: '提炼结论与可执行待办项',
    icon: ClipboardList,
    requiresNote: true,
    buildPrompt: (title) =>
      `请将《${title}》的引用内容整理为结构化会议纪要，包含「背景与议题」「已确认结论」「待办事项（使用 - [ ] 事项 + 时间/负责人 格式，方便一键转提醒）」。`
  },
  {
    id: 'title-tags',
    taskKind: 'title-tags',
    label: '起标题/标签',
    subtitle: '推荐标题并一键给笔记打标',
    icon: Tags,
    requiresNote: true,
    buildPrompt: (title) =>
      `请阅读《${title}》的引用内容：1）给出 3 个清晰精准的候选标题；2）给出 3~5 个最贴合的标签，单独一行按「推荐标签：#标签1 #标签2 #标签3」格式输出，方便一键应用。`
  },
  {
    id: 'sequence',
    taskKind: 'mermaid',
    label: '画时序图',
    subtitle: '梳理多方交互与调用顺序',
    icon: Workflow,
    requiresNote: true,
    buildPrompt: (title) =>
      `请将《${title}》中的交互流程转为时序图：\n${AI_PROMPTS_ZH['write.sequence']}`
  },
  {
    id: 'code-explain',
    taskKind: 'review',
    label: '代码解读优化',
    subtitle: '分析逻辑、复杂度与边界隐患',
    icon: Code2,
    requiresNote: true,
    buildPrompt: (title) =>
      `请解读并评审《${title}》中的代码：\n${AI_PROMPTS_ZH['write.code-explain']}`
  },
  {
    id: 'sql-gen',
    taskKind: 'custom',
    label: '自然语言写 SQL',
    subtitle: '生成规范 SQL 与索引建议',
    icon: Database,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请基于《${title}》的表结构或查询需求编写 SQL：\n${AI_PROMPTS_ZH['write.sql-gen']}`
        : `${AI_PROMPTS_ZH['write.sql-gen']}\n\n需求：`
  },
  {
    id: 'svg-diagram',
    taskKind: 'custom',
    label: '绘制 SVG 矢量图',
    subtitle: '免生图模型，实时渲染可导出 PNG',
    icon: Image,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请根据《${title}》的核心概念绘制一张精致清晰的 SVG 矢量信息图：\n${AI_PROMPTS_ZH['media.svg-diagram']}`
        : `${AI_PROMPTS_ZH['media.svg-diagram']}\n\n画面主题：`
  },
  {
    id: 'chart-svg',
    taskKind: 'custom',
    label: '生成数据图表',
    subtitle: '把数字和表格绘制成高清 SVG 图表',
    icon: BarChart3,
    requiresNote: true,
    buildPrompt: (title) =>
      `请将《${title}》中的数据或对比维度绘制为高颜值 SVG 数据图表：\n${AI_PROMPTS_ZH['write.chart-svg']}`
  },
  {
    id: 'deep-research',
    taskKind: 'summary',
    label: '知识库深度综述',
    subtitle: '串联多篇笔记提炼洞察与盲点',
    icon: BookOpen,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请结合知识库相关笔记，围绕《${title}》撰写深度专题综述：\n${AI_PROMPTS_ZH['write.deep-research']}`
        : `${AI_PROMPTS_ZH['write.deep-research']}\n\n研究主题：`
  },
  {
    id: 'ocr-markdown',
    taskKind: 'custom',
    label: '图片转 Markdown',
    subtitle: '识图还原文字、公式与表格',
    icon: ScanText,
    requiresNote: false,
    buildPrompt: () => AI_PROMPTS_ZH['vision.ocr-markdown']
  }
]

function toStoredMessages(list: UiMessage[]): AiStoredMessage[] {
  return list
    .filter((m) => !m.streaming && (m.content.trim().length > 0 || (m.reasoning?.trim().length ?? 0) > 0))
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      reasoning: m.reasoning || undefined,
      error: m.error || undefined,
      promptLabel: m.promptLabel,
      rawPrompt: m.rawPrompt,
      taskKind: m.taskKind,
      model: m.model,
      elapsedMs: m.elapsedMs,
      thinkingMs: m.thinkingMs,
      usage: m.usage,
      selectionText: m.selectionText,
      usedMaterial: m.usedMaterial,
      applied: m.applied,
      sourceNoteId: m.sourceNoteId ?? null,
      createdAt: m.createdAt
    }))
}

function fromStoredMessages(list: AiStoredMessage[]): UiMessage[] {
  return list.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    reasoning: m.reasoning,
    streaming: false,
    error: m.error,
    promptLabel: m.promptLabel,
    rawPrompt: m.rawPrompt,
    taskKind: m.taskKind as AiTaskKind | undefined,
    model: m.model,
    elapsedMs: m.elapsedMs,
    thinkingMs: m.thinkingMs,
    usage: m.usage,
    selectionText: m.selectionText,
    usedMaterial: m.usedMaterial,
    applied: m.applied,
    sourceNoteId: m.sourceNoteId ?? null,
    createdAt: m.createdAt
  }))
}

function buildVariantFromMessage(m: UiMessage): AssistantMessageVariant {
  return {
    content: m.content,
    reasoning: m.reasoning,
    model: m.model,
    elapsedMs: m.elapsedMs,
    thinkingMs: m.thinkingMs,
    usage: m.usage,
    error: m.error,
    createdAt: m.createdAt
  }
}

const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  open = true,
  note,
  isNoteLocked = false,
  recipeRequest,
  externalPromptRequest,
  onClearExternalPromptRequest,
  selectionRequest,
  pluginHandoff,
  onClearPluginHandoff,
  getCursorContext,
  onFocusEditor,
  onClearSelectionRequest,
  onOpenSettings,
  onInsertToNote,
  onAppendToNote,
  onReplaceSelection,
  onUndoNoteApply,
  onCreateNoteFromAi,
  onSelectNote,
  onAddTag,
  requestedConversation,
  onConsumeRequestedConversation,
  onToast
}) => {
  const confirm = useConfirm()
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [sessionProfileId, setSessionProfileId] = useState<string | null>(null)
  const [sessionModel, setSessionModel] = useState<string | null>(null)
  const [agentModeEnabled, setAgentModeEnabled] = useState(false)
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>('auto')
  const [pendingImage, setPendingImage] = useState<{ dataUrl: string; name: string } | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const [slashMenuOpen, setSlashMenuOpen] = useState(false)
  const [slashQuery, setSlashQuery] = useState('')
  const [slashHighlightIdx, setSlashHighlightIdx] = useState(0)
  const [retryModelMenu, setRetryModelMenu] = useState<{ msgId: string; anchor: HTMLElement } | null>(null)
  const [dragOverCount, setDragOverCount] = useState(0)
  const [atHighlightIdx, setAtHighlightIdx] = useState(0)
  const [inlineAtActive, setInlineAtActive] = useState(false)
  const isDragOverNote = dragOverCount > 0

  const [messages, setMessages] = useState<UiMessage[]>([])
  const [input, setInput] = useState('')
  const [includeNoteContext, setIncludeNoteContext] = useState(true)
  const [noteScope, setNoteScope] = useState<'full' | 'section'>('full')
  const [streamingReqId, setStreamingReqId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedMaterialIds, setExpandedMaterialIds] = useState<Set<string>>(() => new Set())
  const [expandedDiffIds, setExpandedDiffIds] = useState<Set<string>>(() => new Set())
  const [expandedTraceIds, setExpandedTraceIds] = useState<Set<string>>(() => new Set())
  const [materialNotice, setMaterialNotice] = useState<string | null>(null)
  const [undoBanner, setUndoBanner] = useState<AiUndoBanner | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const [pendingOverLimit, setPendingOverLimit] = useState<{
    promptText: string
    promptLabel: string
    taskKind: AiTaskKind
    info: OverLimitAiMaterial
  } | null>(null)
  const [stagedPluginHandoff, setStagedPluginHandoff] = useState<PluginToAiHandoffPayload | null>(null)
  const [attachHistoryForPlugin, setAttachHistoryForPlugin] = useState(false)
  const lastHandledPluginHandoffIdRef = useRef<string | null>(null)

  // Local history + Studio state
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [conversationTitle, setConversationTitle] = useState<string>('')
  const [conversationCreatedAt, setConversationCreatedAt] = useState<number>(() => Date.now())
  const [conversationPinned, setConversationPinned] = useState(false)
  const [conversations, setConversations] = useState<AiConversationSummary[]>([])
  const [recentThreads, setRecentThreads] = useState<AiConversationSummary[]>([])
  const [historyAnchor, setHistoryAnchor] = useState<HTMLElement | null>(null)
  const [historyScope, setHistoryScope] = useState<'note' | 'all'>(() => (note?.id ? 'note' : 'all'))
  const [historySearch, setHistorySearch] = useState('')
  const [wideModalOpen, setWideModalOpen] = useState(false)
  const wideStudioPresence = usePresence(wideModalOpen)
  const [wideSidebarOpen, setWideSidebarOpen] = usePref('aiWideSidebarOpen')
  const [editingUserMsgId, setEditingUserMsgId] = useState<string | null>(null)
  const [editingUserDraft, setEditingUserDraft] = useState('')

  // Vault RAG + manual @references + custom templates + smart suggestion states
  const [vaultRagEnabled, setVaultRagEnabled] = useStoredBool('mv:ai:vaultRag', false)
  const [referencedNotes, setReferencedNotes] = useState<Array<{ id: string; title: string; contentMd: string }>>([])
  const [refPickerOpen, setRefPickerOpen] = useState(false)
  const [refQuery, setRefQuery] = useState('')
  const [refCandidates, setRefCandidates] = useState<NoteSummary[]>([])
  const [customPrompts, setCustomPrompts] = useState<CustomAiPrompt[]>(() => readCustomAiPrompts())
  const [convertedReminderIds, setConvertedReminderIds] = useState<Set<string>>(() => new Set())
  const [appliedTagMsgIds, setAppliedTagMsgIds] = useState<Set<string>>(() => new Set())
  const [creatingRemindersForId, setCreatingRemindersForId] = useState<string | null>(null)

  const isIncognitoNote = Boolean(isNoteLocked || note?.isLocked || note?.noteKind === 'secret')
  const isPanelVisible = open || wideModalOpen
  const historyOpen = Boolean(historyAnchor)

  const pushUndoBanner = useCallback((label: string, onUndo: () => void) => {
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
    const id = `undo-${Date.now()}`
    setUndoBanner({ id, label, onUndo })
    undoTimerRef.current = window.setTimeout(() => {
      setUndoBanner((prev) => (prev?.id === id ? null : prev))
    }, 6500)
  }, [])

  useEffect(
    () => () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
    },
    []
  )

  useEffect(() => {
    if (!note?.id && historyScope === 'note') {
      setHistoryScope('all')
    }
  }, [note?.id, historyScope])

  useEffect(() => {
    if (!refPickerOpen) return
    let active = true
    const load = async () => {
      try {
        const q = refQuery.trim()
        if (q && window.api?.searchNotes) {
          const hits = await window.api.searchNotes(q)
          if (!active) return
          setRefCandidates(
            hits
              .map((h) => h.note)
              .filter((n) => !n.isLocked && n.noteKind !== 'secret' && !n.isDeleted && n.id !== note?.id)
              .slice(0, 12)
          )
        } else if (window.api?.listNotes) {
          const list = await window.api.listNotes({ sortBy: 'updated_at', sortDir: 'desc', limit: 20 })
          if (!active) return
          setRefCandidates(list.filter((n) => !n.isLocked && n.noteKind !== 'secret' && !n.isDeleted && n.id !== note?.id).slice(0, 12))
        }
      } catch {
        if (active) setRefCandidates([])
      }
    }
    const timer = window.setTimeout(() => void load(), refQuery.trim() ? 120 : 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [refPickerOpen, refQuery, note?.id])

  const handleToggleRefNote = useCallback(
    async (summary: NoteSummary) => {
      if (referencedNotes.some((r) => r.id === summary.id)) {
        setReferencedNotes((prev) => prev.filter((r) => r.id !== summary.id))
        return
      }
      if (referencedNotes.length >= 6) {
        onToast('单次最多同时挂载 6 篇笔记', 'info')
        return
      }
      try {
        const full = await window.api.getNote(summary.id)
        if (!full || full.isLocked || full.noteKind === 'secret' || full.isDeleted) {
          onToast(
            full?.noteKind === 'secret'
              ? '此为专用密码文档，不会被 AI 识别或引用'
              : '受保护或已删除笔记不可引用',
            'info'
          )
          return
        }
        setReferencedNotes((prev) =>
          prev.some((r) => r.id === full.id)
            ? prev
            : [...prev, { id: full.id, title: full.title || '无标题笔记', contentMd: full.contentMd || '' }]
        )
      } catch {
        onToast('读取引用笔记失败', 'error')
      }
    },
    [onToast, referencedNotes]
  )

  const handleAttachNoteIds = useCallback(
    async (noteIds: string[]) => {
      const uniqueIds = Array.from(new Set(noteIds.map((id) => id.trim()).filter(Boolean)))
      if (uniqueIds.length === 0) return
      let skippedLocked = 0
      const toAdd: Array<{ id: string; title: string; contentMd: string }> = []

      for (const id of uniqueIds) {
        if (note && id === note.id) {
          if (note.isLocked || note.noteKind === 'secret') skippedLocked++
          else setIncludeNoteContext(true)
          continue
        }
        if (referencedNotes.some((r) => r.id === id) || toAdd.some((r) => r.id === id)) continue
        if (referencedNotes.length + toAdd.length >= 6) break
        try {
          const full = await window.api.getNote(id)
          if (!full || full.isDeleted) continue
          if (full.isLocked || full.noteKind === 'secret') {
            skippedLocked++
            continue
          }
          toAdd.push({
            id: full.id,
            title: full.title || '无标题笔记',
            contentMd: full.contentMd || ''
          })
        } catch {
          // ignore unreadable note
        }
      }

      if (toAdd.length > 0) {
        setReferencedNotes((prev) => {
          const existing = new Set(prev.map((r) => r.id))
          const fresh = toAdd.filter((r) => !existing.has(r.id))
          return [...prev, ...fresh].slice(0, 6)
        })
      }
      if (toAdd.length === 0 && skippedLocked > 0) {
        onToast('受保护笔记不会加入 AI 上下文', 'info')
      }
      requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
    },
    [note, onToast, referencedNotes, wideModalOpen]
  )

  const handleAttachImageFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return
      if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) {
        onToast('仅支持 15 MB 以内的图片文件（PNG / JPG / WebP）', 'info')
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : ''
        if (!dataUrl) return
        setPendingImage({ dataUrl, name: file.name || '粘贴截图.png' })
        requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
      }
      reader.readAsDataURL(file)
    },
    [onToast, wideModalOpen]
  )

  const handleComposerPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items
      if (!items) return
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        if (it.type && it.type.startsWith('image/')) {
          const file = it.getAsFile()
          if (file) {
            e.preventDefault()
            handleAttachImageFile(file)
            return
          }
        }
      }
    },
    [handleAttachImageFile]
  )

  const hasDroppablePayload = (dt: DataTransfer | null): boolean => {
    if (!dt) return false
    const types = Array.from(dt.types || [])
    return (
      types.includes('application/x-markvault-note') ||
      types.includes('application/x-markvault-notes') ||
      types.includes('Files')
    )
  }

  const handlePanelDragEnter = useCallback((e: React.DragEvent) => {
    if (!hasDroppablePayload(e.dataTransfer)) return
    e.preventDefault()
    setDragOverCount((c) => c + 1)
  }, [])

  const handlePanelDragOver = useCallback((e: React.DragEvent) => {
    if (!hasDroppablePayload(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }, [])

  const handlePanelDragLeave = useCallback((e: React.DragEvent) => {
    if (!hasDroppablePayload(e.dataTransfer)) return
    e.preventDefault()
    setDragOverCount((c) => Math.max(0, c - 1))
  }, [])

  useEffect(() => {
    if (dragOverCount === 0) return
    const resetDrag = () => setDragOverCount(0)
    window.addEventListener('dragend', resetDrag)
    window.addEventListener('drop', resetDrag)
    return () => {
      window.removeEventListener('dragend', resetDrag)
      window.removeEventListener('drop', resetDrag)
    }
  }, [dragOverCount])

  const handlePanelDrop = useCallback(
    (e: React.DragEvent) => {
      if (!hasDroppablePayload(e.dataTransfer)) return
      e.preventDefault()
      setDragOverCount(0)
      const ids: string[] = []
      const multiRaw = e.dataTransfer.getData('application/x-markvault-notes')
      if (multiRaw) {
        try {
          const parsed = JSON.parse(multiRaw)
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === 'string' && item.trim()) ids.push(item.trim())
            }
          }
        } catch {
          // fallback to single id
        }
      }
      if (ids.length === 0) {
        const single = e.dataTransfer.getData('application/x-markvault-note')?.trim()
        if (single) ids.push(single)
      }
      if (ids.length > 0) {
        void handleAttachNoteIds(ids)
        return
      }
      const files = e.dataTransfer.files
      if (files && files.length > 0) {
        for (let i = 0; i < files.length; i++) {
          if (files[i].type.startsWith('image/')) {
            handleAttachImageFile(files[i])
            return
          }
        }
      }
    },
    [handleAttachImageFile, handleAttachNoteIds]
  )

  const handleComposerInputChange = useCallback(
    (nextVal: string) => {
      setInput(nextVal)
      const slashMatch = /^\/([^\s/]{0,20})$/.exec(nextVal)
      if (slashMatch) {
        setSlashMenuOpen(true)
        setSlashQuery(slashMatch[1] ?? '')
        setSlashHighlightIdx(0)
        if (inlineAtActive) {
          setInlineAtActive(false)
          setRefPickerOpen(false)
          setRefQuery('')
        }
        return
      } else if (slashMenuOpen) {
        setSlashMenuOpen(false)
        setSlashQuery('')
      }
      const match = /(?:^|\s)@([^\s@]{0,24})$/.exec(nextVal)
      if (match) {
        setInlineAtActive(true)
        setRefPickerOpen(true)
        setRefQuery(match[1] ?? '')
        setAtHighlightIdx(0)
      } else if (inlineAtActive) {
        setInlineAtActive(false)
        setRefPickerOpen(false)
        setRefQuery('')
      }
    },
    [inlineAtActive, slashMenuOpen]
  )

  const handleSelectInlineAtNote = useCallback(
    async (item: NoteSummary) => {
      await handleToggleRefNote(item)
      if (inlineAtActive) {
        setInput((prev) =>
          prev.replace(/(?:^|\s)@[^\s@]{0,24}$/, (m) => (m.startsWith(' ') ? ' ' : ''))
        )
        setInlineAtActive(false)
        setRefPickerOpen(false)
        setRefQuery('')
      }
      requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
    },
    [handleToggleRefNote, inlineAtActive, wideModalOpen]
  )

  const handleCreateCustomPrompt = useCallback(
    (rawLabel: string, rawInstr: string) => {
      const label = rawLabel.trim()
      const instruction = rawInstr.trim()
      if (!label || !instruction) return
      const next: CustomAiPrompt[] = [
        { id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, label: label.slice(0, 20), instruction },
        ...customPrompts
      ].slice(0, 20)
      setCustomPrompts(next)
      writeCustomAiPrompts(next)
      void window.api?.updateAiConfig?.({ customPrompts: next }).catch(() => undefined)
    },
    [customPrompts]
  )

  const handleDeleteCustomPrompt = useCallback(
    (id: string) => {
      const next = customPrompts.filter((p) => p.id !== id)
      setCustomPrompts(next)
      writeCustomAiPrompts(next)
      void window.api?.updateAiConfig?.({ customPrompts: next }).catch(() => undefined)
    },
    [customPrompts]
  )

  const refreshConversations = useCallback(async () => {
    if (!window.api?.listAiConversations) return
    try {
      const list = await window.api.listAiConversations({
        noteId: historyScope === 'note' && note?.id ? note.id : null,
        query: historySearch.trim() || undefined
      })
      setConversations(list)
      if (!historySearch.trim() && !(historyScope === 'note' && note?.id)) {
        setRecentThreads(list.slice(0, 6))
      } else {
        const recent = await window.api.listAiConversations({ noteId: null })
        setRecentThreads(recent.slice(0, 6))
      }
    } catch {
      // ignore history read errors cleanly
    }
  }, [historyScope, historySearch, note?.id])

  const liveThread = useMemo(() => {
    if (!streamingReqId && messages.length === 0) return null
    const firstUser = messages.find((m) => m.role === 'user')?.content?.trim() ?? ''
    const title =
      conversationTitle ||
      (firstUser ? firstUser.replace(/\s+/g, ' ').slice(0, 28) : '正在进行的对话')
    return {
      id: activeConversationId,
      title,
      streaming: Boolean(streamingReqId),
      messageCount: messages.length,
      model: sessionModel || aiConfig?.model
    }
  }, [activeConversationId, aiConfig?.model, conversationTitle, messages, sessionModel, streamingReqId])

  useEffect(() => {
    if (!isPanelVisible) return
    const timer = window.setTimeout(() => {
      void refreshConversations()
    }, historySearch ? 120 : 0)
    return () => window.clearTimeout(timer)
  }, [isPanelVisible, refreshConversations, historySearch])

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
  const wideScrollRef = useRef<HTMLDivElement | null>(null)
  const streamContentRef = useRef<HTMLDivElement | null>(null)
  const wideStreamContentRef = useRef<HTMLDivElement | null>(null)
  const activeScrollRef = wideModalOpen ? wideScrollRef : scrollRef
  const activeContentRef = wideModalOpen ? wideStreamContentRef : streamContentRef
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const wideInputRef = useRef<HTMLTextAreaElement | null>(null)
  const activeReqIdRef = useRef<string | null>(null)
  const activeAssistantIdRef = useRef<string | null>(null)
  const thinkingStartedAtRef = useRef<Map<string, number>>(new Map())
  const clearBufferedDeltaRef = useRef<() => void>(() => undefined)

  const {
    showScrollBottom,
    handleScroll: handleStreamScroll,
    snapToBottom: snapStreamToBottom,
    stickRef: isNearBottomRef
  } = useStickyChatScroll({
    scrollRef: activeScrollRef,
    contentRef: activeContentRef,
    active: Boolean(streamingReqId),
    viewportKey: `${wideModalOpen}:${wideStudioPresence.present}:${historyOpen}:${activeConversationId ?? 'new'}`
  })

  const lastHandledSelectionIdRef = useRef(0)
  const lastHandledRequestedConvSeqRef = useRef(0)
  const hasAutoRestoredRef = useRef(false)
  const messagesRef = useRef<UiMessage[]>(messages)
  messagesRef.current = messages
  const activeConversationIdRef = useRef<string | null>(activeConversationId)
  activeConversationIdRef.current = activeConversationId
  const conversationTitleRef = useRef<string>(conversationTitle)
  conversationTitleRef.current = conversationTitle
  const conversationCreatedAtRef = useRef<number>(conversationCreatedAt)
  conversationCreatedAtRef.current = conversationCreatedAt
  const conversationPinnedRef = useRef<boolean>(conversationPinned)
  conversationPinnedRef.current = conversationPinned
  const flushDeltaRef = useRef<() => void>(() => undefined)
  const sendingLockRef = useRef(false)
  const convEpochRef = useRef(0)
  const isNoteLockedRef = useRef(isNoteLocked)
  isNoteLockedRef.current = isNoteLocked
  const noteKindRef = useRef(note?.noteKind)
  noteKindRef.current = note?.noteKind
  const refreshConversationsRef = useRef(refreshConversations)
  refreshConversationsRef.current = refreshConversations
  const onClearPluginHandoffRef = useRef(onClearPluginHandoff)
  onClearPluginHandoffRef.current = onClearPluginHandoff
  const onClearSelectionRequestRef = useRef(onClearSelectionRequest)
  onClearSelectionRequestRef.current = onClearSelectionRequest

  const persistCurrentConversation = useCallback(
    async (
      nextMessages: UiMessage[],
      convMeta?: {
        id: string
        title: string
        createdAt: number
        pinned: boolean
        noteId: string | null
        noteTitle: string | null
      }
    ) => {
      if (isIncognitoNote || !window.api?.saveAiConversation) return
      const stored = toStoredMessages(nextMessages)
      if (stored.length === 0) return
      const firstUser = stored.find((m) => m.role === 'user')
      const id =
        convMeta?.id ??
        activeConversationIdRef.current ??
        `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const title =
        (convMeta?.title ?? conversationTitleRef.current).trim() ||
        deriveConversationTitle(firstUser?.content ?? '', '新对话')
      const createdAt = convMeta ? convMeta.createdAt : conversationCreatedAtRef.current
      const pinned = convMeta ? convMeta.pinned : conversationPinnedRef.current
      activeConversationIdRef.current = id
      conversationTitleRef.current = title
      conversationCreatedAtRef.current = createdAt
      conversationPinnedRef.current = pinned
      writeLastActiveConvId(id)
      const record: AiConversationRecord = {
        id,
        title,
        noteId: convMeta ? convMeta.noteId : note?.id ?? null,
        noteTitle: convMeta ? convMeta.noteTitle : note?.title?.trim() || null,
        pinned,
        model: sessionModel || aiConfig?.model || undefined,
        profileId: sessionProfileId || aiConfig?.activeProfileId || undefined,
        createdAt,
        updatedAt: Date.now(),
        messages: stored
      }
      setActiveConversationId(id)
      setConversationTitle(title)
      try {
        await window.api.saveAiConversation(record)
        await refreshConversations()
      } catch {
        // ignore local history save error cleanly
      }
    },
    [
      aiConfig?.activeProfileId,
      aiConfig?.model,
      isIncognitoNote,
      note?.id,
      note?.title,
      refreshConversations,
      sessionModel,
      sessionProfileId
    ]
  )

  const persistRef = useRef(persistCurrentConversation)
  persistRef.current = persistCurrentConversation

  // Load AI config & subscribe to stream events (with variant sync on done/error)
  useEffect(() => {
    void window.api
      .getAiConfig()
      .then((cfg) => {
        setAiConfig(cfg)
        if (cfg.customPrompts && cfg.customPrompts.length > 0) {
          setCustomPrompts(cfg.customPrompts)
        } else {
          const localPrompts = readCustomAiPrompts()
          if (localPrompts.length > 0 && window.api?.updateAiConfig) {
            void window.api.updateAiConfig({ customPrompts: localPrompts }).catch(() => undefined)
          }
        }
      })
      .catch(() => undefined)

    const unsubCfg = window.api.onAiConfigChanged((cfg) => {
      setAiConfig(cfg)
      if (cfg.customPrompts && cfg.customPrompts.length > 0) {
        setCustomPrompts(cfg.customPrompts)
      }
    })

    const unsubContext = window.api.onAiContextInvalidated?.(() => {
      convEpochRef.current += 1
      clearBufferedDeltaRef.current()
      if (activeReqIdRef.current) {
        void window.api.abortAiChat(activeReqIdRef.current)
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
      }
      activeConversationIdRef.current = null
      conversationTitleRef.current = ''
      conversationPinnedRef.current = false
      writeLastActiveConvId(null)
      messagesRef.current = []
      setMessages([])
      setActiveConversationId(null)
      setConversationTitle('')
      setConversationPinned(false)
      setConversationCreatedAt(Date.now())
      setReferencedNotes([])
      setStagedPluginHandoff(null)
      onClearPluginHandoffRef.current?.()
      onClearSelectionRequestRef.current?.()
      setPendingImage(null)
      setPendingOverLimit(null)
      setMaterialNotice(null)
      setEditingUserMsgId(null)
      setHistoryAnchor(null)
      void refreshConversationsRef.current()
    })

    let bufferedDelta = ''
    let bufferedReasoning = ''
    let bufferedTargetId: string | null = null
    let deltaRafId: number | null = null

    const resetBufferedDelta = () => {
      if (deltaRafId !== null) {
        cancelAnimationFrame(deltaRafId)
        deltaRafId = null
      }
      bufferedDelta = ''
      bufferedReasoning = ''
      bufferedTargetId = null
    }
    clearBufferedDeltaRef.current = resetBufferedDelta

    const flushDelta = () => {
      if (deltaRafId !== null) {
        cancelAnimationFrame(deltaRafId)
        deltaRafId = null
      }
      if ((!bufferedDelta && !bufferedReasoning) || !bufferedTargetId) return
      const chunk = bufferedDelta
      const rChunk = bufferedReasoning
      const targetId = bufferedTargetId
      bufferedDelta = ''
      bufferedReasoning = ''
      const updated = messagesRef.current.map((m) =>
        m.id === targetId
          ? {
            ...m,
            content: chunk ? m.content + chunk : m.content,
            reasoning: rChunk ? (m.reasoning || '') + rChunk : m.reasoning
          }
          : m
      )
      messagesRef.current = updated
      setMessages(updated)
    }
    flushDeltaRef.current = flushDelta

    const syncActiveVariant = (m: UiMessage): UiMessage => {
      if (!m.variants || m.variants.length === 0) return m
      const idx = m.activeVariantIdx ?? m.variants.length - 1
      const nextVariants = m.variants.map((v, i) => (i === idx ? buildVariantFromMessage(m) : v))
      return { ...m, variants: nextVariants, activeVariantIdx: idx }
    }

    const applyStreamError = (m: UiMessage, ev: AiStreamEvent): UiMessage =>
      syncActiveVariant({
        ...m,
        content: m.content
          ? `${m.content}\n\n> ${ev.error || '生成已中断'}`
          : ev.error || '调用 AI 失败，请检查模型配置',
        elapsedMs: ev.elapsedMs ?? m.elapsedMs,
        streaming: false,
        error: !m.content
      })

    const unsubStream = window.api.onAiStreamEvent((ev: AiStreamEvent) => {
      if (ev.requestId !== activeReqIdRef.current) return
      const targetMsgId = activeAssistantIdRef.current
      if (!targetMsgId) return

      if (ev.type === 'reasoning' && ev.reasoningDelta) {
        if (bufferedTargetId && bufferedTargetId !== targetMsgId) resetBufferedDelta()
        if (!thinkingStartedAtRef.current.has(targetMsgId)) {
          thinkingStartedAtRef.current.set(targetMsgId, Date.now())
        }
        bufferedTargetId = targetMsgId
        bufferedReasoning += ev.reasoningDelta
        if (deltaRafId === null) deltaRafId = requestAnimationFrame(flushDelta)
      } else if (ev.type === 'delta' && ev.delta) {
        if (bufferedTargetId && bufferedTargetId !== targetMsgId) resetBufferedDelta()
        const thinkStart = thinkingStartedAtRef.current.get(targetMsgId)
        if (thinkStart !== undefined) {
          thinkingStartedAtRef.current.delete(targetMsgId)
          const thinkDuration = Math.max(100, Date.now() - thinkStart)
          messagesRef.current = messagesRef.current.map((m) =>
            m.id === targetMsgId && m.thinkingMs === undefined
              ? { ...m, thinkingMs: thinkDuration }
              : m
          )
        }
        bufferedTargetId = targetMsgId
        bufferedDelta += ev.delta
        if (deltaRafId === null) deltaRafId = requestAnimationFrame(flushDelta)
      } else if (ev.type === 'tool-trace' && ev.toolTrace) {
        flushDelta()
        const trace = ev.toolTrace
        const next = messagesRef.current.map((m) =>
          m.id === targetMsgId ? { ...m, toolTraces: [...(m.toolTraces ?? []), trace] } : m
        )
        messagesRef.current = next
        setMessages(next)
      } else if (ev.type === 'action-plan' && ev.actionPlan) {
        flushDelta()
        const plan = ev.actionPlan
        const next = messagesRef.current.map((m) =>
          m.id === targetMsgId ? { ...m, actionPlan: plan } : m
        )
        messagesRef.current = next
        setMessages(next)
      } else if (ev.type === 'done') {
        flushDelta()
        const leftoverStart = thinkingStartedAtRef.current.get(targetMsgId)
        let leftoverThinkMs: number | undefined
        if (leftoverStart !== undefined) {
          thinkingStartedAtRef.current.delete(targetMsgId)
          leftoverThinkMs = Math.max(100, Date.now() - leftoverStart)
        }
        const next = messagesRef.current.map((m) => {
          if (m.id !== targetMsgId) return m
          const completed: UiMessage = {
            ...m,
            content: ev.fullText || m.content,
            reasoning: ev.fullReasoning || m.reasoning,
            elapsedMs: ev.elapsedMs ?? m.elapsedMs,
            thinkingMs: m.thinkingMs ?? leftoverThinkMs,
            usage: ev.usage ?? m.usage,
            streaming: false,
            error: false
          }
          return syncActiveVariant(completed)
        })
        const snapshot = next.length > 60 ? next.slice(-60) : next
        messagesRef.current = snapshot
        setMessages(snapshot)
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
        if (snapshot.length > 0) void persistRef.current(snapshot)
      } else if (ev.type === 'error') {
        flushDelta()
        const next = messagesRef.current.map((m) => (m.id === targetMsgId ? applyStreamError(m, ev) : m))
        messagesRef.current = next
        setMessages(next)
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
        if (next.length > 0) void persistRef.current(next)
      }
    })

    const onBeforeUnload = () => {
      flushDelta()
      const current = messagesRef.current.map((m) =>
        m.streaming ? { ...m, streaming: false } : m
      )
      if (current.length > 0) {
        void persistRef.current(current)
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)

    return () => {
      if (deltaRafId !== null) cancelAnimationFrame(deltaRafId)
      bufferedDelta = ''
      bufferedReasoning = ''
      window.removeEventListener('beforeunload', onBeforeUnload)
      unsubCfg()
      unsubContext?.()
      unsubStream()
      if (activeReqIdRef.current) {
        void window.api.abortAiChat(activeReqIdRef.current)
        activeReqIdRef.current = null
      }
    }
  }, [])

  // Protected note relock enforcement
  useEffect(() => {
    if (!isNoteLocked) return
    convEpochRef.current += 1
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
    if (!isNearBottomRef.current) return
    snapStreamToBottom(false)
  }, [isNearBottomRef, messages.length, snapStreamToBottom, wideModalOpen])

  useEffect(() => {
    for (const el of [inputRef.current, wideInputRef.current]) {
      if (!el) continue
      if (!input) {
        if (el.style.height !== '46px') el.style.height = '46px'
        continue
      }
      el.style.height = 'auto'
      el.style.height = `${Math.max(46, Math.min(el.scrollHeight, 144))}px`
    }
  }, [input, wideModalOpen])

  const activeSelection = useMemo(
    () =>
      !isNoteLocked && selectionRequest && note && selectionRequest.noteId === note.id
        ? selectionRequest
        : null,
    [isNoteLocked, note, selectionRequest]
  )

  const previewForTask = useCallback(
    (taskKind: AiTaskKind) =>
      aiConfig &&
      resolvePanelRoute(aiConfig, {
        taskKind,
        hasImage: Boolean(pendingImage),
        agentMode: agentModeEnabled,
        useKnowledge: vaultRagEnabled,
        profileId: sessionProfileId ?? undefined,
        model: sessionModel ?? undefined
      }),
    [aiConfig, pendingImage, agentModeEnabled, vaultRagEnabled, sessionProfileId, sessionModel]
  )
  const previewRoute = useMemo(
    () => previewForTask(activeSelection ? 'selection' : 'chat'),
    [previewForTask, activeSelection]
  )
  const isConfigured = Boolean(previewRoute?.configured)
  const endpointBadge = previewRoute?.badge ?? formatAiEndpointBadge(undefined)

  const handleStop = useCallback(() => {
    const reqId = activeReqIdRef.current
    if (!reqId) return
    flushDeltaRef.current()
    void window.api.abortAiChat(reqId)
    const stopped = messagesRef.current.map((m) =>
      m.streaming ? { ...m, streaming: false } : m
    )
    messagesRef.current = stopped
    setMessages(stopped)
    activeReqIdRef.current = null
    activeAssistantIdRef.current = null
    setStreamingReqId(null)
    if (stopped.length > 0) {
      void persistRef.current(stopped)
    }
  }, [])

  const handleSwitchProfileModel = useCallback(
    async (profileId: string, model?: string) => {
      const prof = aiConfig?.profiles?.find((p) => p.id === profileId)
      const chosenModel = model?.trim() || prof?.model || ''
      setSessionProfileId(profileId)
      setSessionModel(chosenModel || null)
    },
    [aiConfig?.profiles]
  )

  const handleSetDefaultProfileModel = useCallback(
    async (profileId: string, model?: string) => {
      if (!window.api?.setActiveAiProfile) return
      try {
        const updated = await window.api.setActiveAiProfile({ profileId, model })
        setAiConfig(updated)
        setSessionProfileId(null)
        setSessionModel(null)
      } catch (err) {
        onToast(err instanceof Error ? err.message : '设置默认模型失败', 'error')
      }
    },
    [onToast]
  )

  // Debounced pre-send disclosure preview (idle when panel is hidden)
  const [preSendPreview, setPreSendPreview] = useState('')
  useEffect(() => {
    if (!isPanelVisible) {
      setPreSendPreview('')
      return
    }
    const compute = () => {
      if (isNoteLocked) {
        setPreSendPreview('受保护笔记已锁定 · 暂不读取正文')
        return
      }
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
      const extras: string[] = []
      if (referencedNotes.length > 0) extras.push(`引用 ${referencedNotes.length} 篇`)
      if (vaultRagEnabled) extras.push('知识库检索')
      if (previewRoute?.request.enableTools) extras.push('助手模式')
      const extraSuffix = extras.length > 0 ? ` · ${extras.join(' · ')}` : ''
      if (resolved.status === 'ready') {
        const base = formatPreSendDisclosure({
          sourceLabel: resolved.sourceLabel,
          scopeLabel: resolved.scopeLabel,
          charCount: resolved.charCount,
          endpointLabel: endpointBadge.label
        })
        if (!extraSuffix) {
          setPreSendPreview(base)
          return
        }
        const badgeSuffix = ` · ${endpointBadge.label}`
        setPreSendPreview(
          base.endsWith(badgeSuffix)
            ? `${base.slice(0, -badgeSuffix.length)}${extraSuffix}${badgeSuffix}`
            : `${base}${extraSuffix}`
        )
        return
      }
      setPreSendPreview(`未附加材料${extraSuffix} · ${endpointBadge.label}`)
    }
    const timer = window.setTimeout(compute, 200)
    return () => window.clearTimeout(timer)
  }, [
    activeSelection,
    previewRoute?.request.enableTools,
    endpointBadge.label,
    getCursorContext,
    includeNoteContext,
    isNoteLocked,
    isPanelVisible,
    note?.contentMd,
    note?.title,
    noteScope,
    referencedNotes.length,
    vaultRagEnabled
  ])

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
        replaceAssistantMsgId?: string
        forceKb?: boolean
        imageDataUrl?: string
        capabilityId?: string
        profileIdOverride?: string
        modelOverride?: string
      }
    ) => {
      const effectiveImageDataUrl =
        options?.imageDataUrl ?? (options?.materialOverride ? undefined : pendingImage?.dataUrl)
      const trimmed =
        promptText.trim() || (effectiveImageDataUrl ? '请仔细分析这张图片的核心内容与关键信息。' : '')
      if (!trimmed || activeReqIdRef.current || sendingLockRef.current) return

      sendingLockRef.current = true
      const startEpoch = convEpochRef.current
      const usesCurrentNote =
        !options?.materialOverride &&
        !options?.forceKb &&
        Boolean(includeNoteContext || options?.selectionOverride || activeSelection)
      try {
      if (
        !options?.materialOverride &&
        (isNoteLocked || note?.noteKind === 'secret') &&
        (includeNoteContext || options?.selectionOverride || activeSelection)
      ) {
        if (note?.noteKind === 'secret') {
          onToast('当前笔记为专用密码文档，不会被 AI 识别或发送', 'info')
        }
        return
      }

      const taskKind: AiTaskKind =
        options?.taskKind ?? (options?.selectionOverride || activeSelection ? 'selection' : 'chat')
      const useKbRetrieval = !options?.materialOverride && Boolean(options?.forceKb || vaultRagEnabled)
      const route =
        aiConfig &&
        resolvePanelRoute(aiConfig, {
          taskKind,
          capabilityId: options?.capabilityId,
          hasImage: Boolean(effectiveImageDataUrl),
          agentMode: agentModeEnabled,
          useKnowledge: useKbRetrieval,
          profileId: options?.profileIdOverride ?? sessionProfileId ?? undefined,
          model:
            options?.modelOverride ?? (options?.profileIdOverride ? undefined : sessionModel ?? undefined)
        })
      if (!route?.configured) {
        onOpenSettings()
        return
      }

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

      const { profile: activeProf, model: effectiveModelName } = route
      const dynamicBudget = computeMaterialCharBudget({
        model: effectiveModelName,
        contextWindow: activeProf?.contextWindow,
        reserveOutputTokens: activeProf?.maxOutputTokens ?? 2048
      })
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
          includeNoteContext: isNoteLocked || options?.forceKb ? false : includeNoteContext,
          selectionText: effectiveSelection?.text ?? null,
          cursorContext: cursorCtx,
          scopeChoice:
            options?.scopeOverride ?? (taskKind === 'continue' ? 'cursor-before' : noteScope),
          segmentIndex: options?.segmentIndex,
          maxChars: Math.max(MAX_NOTE_CONTEXT_CHARS, dynamicBudget)
        })

      if (materialRes.status === 'no-material') {
        if (referencedNotes.length === 0 && !useKbRetrieval && !effectiveImageDataUrl) {
          setMaterialNotice(materialRes.reason)
          return
        }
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

      // Single-IPC Hybrid / FTS Knowledge Retrieval + manual @references
      const collectedVaultRefs: VaultRefNote[] = []
      let retrievedCitations: AiCitationItem[] = []
      let kbMaterialBlock = ''
      let kbTruncatedNote: string | undefined

      if (!options?.materialOverride) {
        const seenIds = new Set<string>()
        if (note?.id && includeNoteContext && !isNoteLocked && !options?.forceKb) seenIds.add(note.id)
        for (const manualRef of referencedNotes) {
          if (seenIds.has(manualRef.id)) continue
          seenIds.add(manualRef.id)
          collectedVaultRefs.push({ ...manualRef, source: 'manual' })
        }
        if (useKbRetrieval && typeof window.api?.retrieveAiKnowledge === 'function') {
          try {
            const retrieved = await aiClient.retrieveKnowledge({
              query: trimmed,
              excludeNoteIds: Array.from(seenIds),
              maxChars: Math.min(16_000, dynamicBudget),
              topK: 8
            })
            if (retrieved.items.length > 0) {
              retrievedCitations = retrieved.items
              kbMaterialBlock = retrieved.materialText
              kbTruncatedNote = retrieved.truncatedNote
              for (const cit of retrieved.items) {
                if (!seenIds.has(cit.noteId)) {
                  seenIds.add(cit.noteId)
                  collectedVaultRefs.push({
                    id: cit.noteId,
                    title: cit.noteTitle,
                    contentMd: cit.snippet,
                    source: 'rag'
                  })
                }
              }
            }
          } catch {
            // graceful fallback
          }
        } else if (useKbRetrieval && window.api?.searchNotes && window.api?.getNote) {
          const keywords = extractVaultRagKeywords(trimmed)
          if (keywords) {
            try {
              const hits = await window.api.searchNotes(keywords)
              const topHits = hits
                .map((h) => h.note)
                .filter((n) => !n.isLocked && n.noteKind !== 'secret' && !n.isDeleted && !seenIds.has(n.id))
                .slice(0, 3)
              for (const hit of topHits) {
                try {
                  const full = await window.api.getNote(hit.id)
                  if (full && !full.isLocked && full.noteKind !== 'secret' && !full.isDeleted && full.contentMd.trim()) {
                    seenIds.add(full.id)
                    collectedVaultRefs.push({
                      id: full.id,
                      title: full.title || '无标题笔记',
                      contentMd: full.contentMd,
                      source: 'rag'
                    })
                  }
                } catch {
                  // ignore
                }
              }
            } catch {
              // ignore
            }
          }
        }
        if (
          convEpochRef.current !== startEpoch ||
          (usesCurrentNote && (isNoteLockedRef.current || noteKindRef.current === 'secret'))
        ) {
          return
        }
      }

      const baseReady =
        materialRes.status === 'ready'
          ? materialRes
          : {
            sourceLabel: '知识库引用',
            scopeLabel: '跨笔记参考',
            text: '',
            charCount: 0,
            truncatedNote: undefined as string | undefined
          }
      const manualOnlyRefs = collectedVaultRefs.filter((r) => r.source === 'manual')
      const manualMat = buildVaultKnowledgeMaterial(manualOnlyRefs)
      const combinedText = [
        baseReady.text,
        manualMat.text,
        kbMaterialBlock ||
        (manualOnlyRefs.length === 0 ? buildVaultKnowledgeMaterial(collectedVaultRefs).text : '')
      ]
        .filter((s) => s.trim().length > 0)
        .join('\n\n---\n\n')
      const combinedSourceLabel =
        collectedVaultRefs.length > 0
          ? baseReady.text
            ? `${baseReady.sourceLabel} + ${collectedVaultRefs.length} 篇引用笔记`
            : `知识库 ${collectedVaultRefs.length} 篇笔记`
          : baseReady.sourceLabel
      const combinedScopeLabel =
        collectedVaultRefs.length > 0
          ? baseReady.text
            ? `${baseReady.scopeLabel} · 含跨笔记引用`
            : collectedVaultRefs.some((r) => r.source === 'rag')
              ? retrievedCitations.some((c) => c.source === 'hybrid' || c.source === 'vector')
                ? '语义混合检索'
                : '关键词分块检索'
              : '手动引用笔记'
          : baseReady.scopeLabel
      const combinedTruncatedNote =
        [baseReady.truncatedNote, manualMat.truncatedNote, kbTruncatedNote].filter(Boolean).join('；') ||
        undefined
      const citedNotes =
        collectedVaultRefs.length > 0
          ? collectedVaultRefs.map((r) => ({ id: r.id, title: r.title, source: r.source }))
          : undefined

      if (materialRes.status === 'no-material' && !combinedText && !effectiveImageDataUrl) {
        setMaterialNotice(materialRes.reason)
        return
      }

      setMaterialNotice(null)
      setPendingOverLimit(null)
      setEditingUserMsgId(null)

      const now = Date.now()
      const reqId = `ai-${now}-${Math.random().toString(36).slice(2, 7)}`
      const userMsgId = `${reqId}-u`
      const assistantMsgId = options?.replaceAssistantMsgId ?? `${reqId}-a`

      const baseMessages = options?.historySlice ?? messages
      if (baseMessages.length === 0 && !activeConversationId && !options?.replaceAssistantMsgId) {
        setConversationCreatedAt(now)
        setConversationTitle(deriveConversationTitle(options?.promptLabel || trimmed, '新对话'))
      }

      const historyForModel = options?.isolateHistory
        ? []
        : baseMessages
          .filter((m) => !m.error && m.content.trim())
          .map((m) => ({ role: m.role, content: m.content }))

      const effectiveTaskText =
        retrievedCitations.length > 0
          ? `${AI_PROMPTS_ZH['kb.ask']}\n\n用户问题：${trimmed}`
          : trimmed

      let assembledPayload: AiChatMessage[] = assembleAiRequestMessages({
        systemPrompt: !effectiveSelection ? MARKVAULT_CHAT_SYSTEM_CONTEXT : undefined,
        material: combinedText
          ? {
            sourceLabel: combinedSourceLabel,
            scopeLabel: combinedScopeLabel,
            text: combinedText,
            truncatedNote: combinedTruncatedNote
          }
          : null,
        history: historyForModel,
        userTask: effectiveTaskText
      })

      let visionDisclosure = ''
      if (effectiveImageDataUrl) {
        try {
          const prepared = await aiClient.prepareVisionImagePart(effectiveImageDataUrl)
          if (
            convEpochRef.current !== startEpoch ||
            (usesCurrentNote && (isNoteLockedRef.current || noteKindRef.current === 'secret'))
          ) {
            return
          }
          visionDisclosure = `1 张图片 (${prepared.width}×${prepared.height}, 约 ${prepared.sizeKb} KB)`
          const lastIdx = assembledPayload.length - 1
          if (lastIdx >= 0 && assembledPayload[lastIdx].role === 'user') {
            const textStr =
              typeof assembledPayload[lastIdx].content === 'string'
                ? assembledPayload[lastIdx].content
                : trimmed
            assembledPayload = [
              ...assembledPayload.slice(0, lastIdx),
              {
                role: 'user',
                content: [{ type: 'text', text: textStr }, prepared.part]
              }
            ]
          }
        } catch (err) {
          onToast(err instanceof Error ? err.message : '图片压缩失败', 'error')
          return
        }
      }

      const usedMaterial: UsedMaterialRecord = {
        sourceLabel:
          options?.materialOverride?.displaySourceLabel ??
          (visionDisclosure ? `${combinedSourceLabel} · ${visionDisclosure}` : combinedSourceLabel),
        scopeLabel: combinedScopeLabel,
        charCount: combinedText.length,
        endpointLabel: route.badge.label,
        excerpt: combinedText,
        historyCount: Math.min(10, historyForModel.length),
        truncatedNote: combinedTruncatedNote
      }

      isNearBottomRef.current = true

      if (options?.replaceAssistantMsgId) {
        // In-place variant regeneration: update messagesRef.current synchronously so fast SSE deltas/errors
        // never read stale prior text and overwrite the new variant branch.
        const nextMessages = messagesRef.current.map((m) => {
          if (m.id !== options.replaceAssistantMsgId) return m
          const priorList: AssistantMessageVariant[] =
            m.variants && m.variants.length > 0
              ? [...m.variants]
              : m.content.trim() && !m.error
                ? [buildVariantFromMessage(m)]
                : []
          const newPlaceholder: AssistantMessageVariant = {
            content: '',
            reasoning: '',
            model: effectiveModelName || undefined,
            createdAt: now
          }
          const nextVariants = [...priorList, newPlaceholder]
          return {
            ...m,
            content: '',
            reasoning: '',
            streaming: true,
            error: false,
            elapsedMs: undefined,
            thinkingMs: undefined,
            usage: undefined,
            model: effectiveModelName || undefined,
            applied: false,
            replaceConflict: null,
            usedMaterial,
            citedNotes,
            citations: retrievedCitations.length > 0 ? retrievedCitations : undefined,
            variants: nextVariants,
            activeVariantIdx: nextVariants.length - 1,
            createdAt: now
          }
        })
        messagesRef.current = nextMessages
        setMessages(nextMessages)
      } else {
        const nextMessages: UiMessage[] = [
          ...baseMessages,
          {
            id: userMsgId,
            role: 'user',
            content: options?.promptLabel ? options.promptLabel : trimmed,
            rawPrompt: trimmed,
            sourceNoteId: note?.id ?? null,
            createdAt: now
          },
          {
            id: assistantMsgId,
            role: 'assistant',
            content: '',
            reasoning: '',
            streaming: true,
            promptLabel: options?.promptLabel,
            rawPrompt: trimmed,
            taskKind,
            model: effectiveModelName || undefined,
            selectionTarget: effectiveSelection?.target,
            selectionText: effectiveSelection?.text,
            usedMaterial,
            citedNotes,
            citations: retrievedCitations.length > 0 ? retrievedCitations : undefined,
            sourceNoteId: note?.id ?? null,
            createdAt: now
          }
        ]
        messagesRef.current = nextMessages
        setMessages(nextMessages)
        void persistRef.current(nextMessages)
      }

      setInput('')
      if (!options?.imageDataUrl && effectiveImageDataUrl) setPendingImage(null)
      setSlashMenuOpen(false)
      activeReqIdRef.current = reqId
      activeAssistantIdRef.current = assistantMsgId
      setStreamingReqId(reqId)

      try {
        const starter = window.api.runAiStream ?? window.api.streamAiChat
        await starter({
          requestId: reqId,
          messages: assembledPayload,
          ...route.request,
          enablePluginTools: !effectiveImageDataUrl && !effectiveSelection,
          reasoningEffort,
          surface: 'panel'
        })
      } catch (err) {
        clearBufferedDeltaRef.current()
        const errMsg = err instanceof Error ? err.message : String(err)
        const failedNext = messagesRef.current.map((m) =>
          m.id === assistantMsgId ? { ...m, content: errMsg, streaming: false, error: true } : m
        )
        messagesRef.current = failedNext
        setMessages(failedNext)
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
        if (failedNext.length > 0) {
          void persistRef.current(failedNext)
        }
      }
      } finally {
        sendingLockRef.current = false
      }
    },
    [
      activeConversationId,
      activeSelection,
      agentModeEnabled,
      aiConfig,
      getCursorContext,
      includeNoteContext,
      isNoteLocked,
      messages,
      note,
      noteScope,
      onOpenSettings,
      onToast,
      pendingImage,
      reasoningEffort,
      referencedNotes,
      sessionModel,
      sessionProfileId,
      vaultRagEnabled
    ]
  )

  // Handle external prompts (Home, QuickSearch, Daily Hub, Vision, Inline AI bar)
  const lastExternalReqIdRef = useRef(0)
  useEffect(() => {
    if (!externalPromptRequest || externalPromptRequest.id === lastExternalReqIdRef.current) return
    lastExternalReqIdRef.current = externalPromptRequest.id
    onClearExternalPromptRequest?.()
    if (externalPromptRequest.initialAssistantReply) {
      const now = Date.now()
      const { prompt, label, initialAssistantReply } = externalPromptRequest
      const sourceNoteId = note?.id ?? null
      const model = sessionModel || aiConfig?.model || undefined
      const next: UiMessage[] = [
        ...messagesRef.current,
        { id: `ext-u-${now}`, role: 'user', content: label || prompt, rawPrompt: prompt, sourceNoteId, createdAt: now },
        { id: `ext-a-${now}`, role: 'assistant', content: initialAssistantReply, rawPrompt: prompt, model, sourceNoteId, createdAt: now + 1 }
      ]
      messagesRef.current = next
      setMessages(next)
      void persistRef.current(next)
      return
    }
    if (externalPromptRequest.enableKb) setVaultRagEnabled(true)
    void sendPrompt(externalPromptRequest.prompt, {
      promptLabel: externalPromptRequest.label,
      forceKb: externalPromptRequest.enableKb,
      imageDataUrl: externalPromptRequest.imageDataUrl,
      capabilityId: externalPromptRequest.capabilityId,
      isolateHistory: Boolean(externalPromptRequest.enableKb || externalPromptRequest.imageDataUrl)
    })
  }, [
    aiConfig?.model,
    externalPromptRequest,
    note?.id,
    onClearExternalPromptRequest,
    sendPrompt,
    sessionModel,
    setVaultRagEnabled
  ])

  // React to editor selection AI action
  useEffect(() => {
    if (!activeSelection || aiConfig === null || isNoteLocked) return
    if (activeSelection.id === lastHandledSelectionIdRef.current) return
    lastHandledSelectionIdRef.current = activeSelection.id

    if (activeSelection.action === 'ask' || activeSelection.action === 'more') {
      requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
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
  }, [activeSelection, aiConfig, isNoteLocked, sendPrompt, wideModalOpen])

  const handleSwitchVariant = useCallback(
    (msgId: string, nextIdx: number) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msgId || !m.variants || nextIdx < 0 || nextIdx >= m.variants.length) return m
          const picked = m.variants[nextIdx]
          return {
            ...m,
            content: picked.content,
            reasoning: picked.reasoning,
            model: picked.model,
            elapsedMs: picked.elapsedMs,
            thinkingMs: picked.thinkingMs,
            usage: picked.usage,
            error: picked.error,
            activeVariantIdx: nextIdx
          }
        })
      )
    },
    []
  )

  const handleRegenerate = useCallback(
    (assistantMsgId: string, override?: { profileId?: string; model?: string }) => {
      if (activeReqIdRef.current) return
      const idx = messages.findIndex((m) => m.id === assistantMsgId)
      if (idx < 0) return
      const targetMsg = messages[idx]
      const rawPrompt = targetMsg.rawPrompt
      if (!rawPrompt) return
      if (override?.profileId) setSessionProfileId(override.profileId)
      if (override?.model) setSessionModel(override.model)
      const prevIsUser = idx > 0 && messages[idx - 1].role === 'user'
      const historySlice = messages.slice(0, prevIsUser ? idx - 1 : idx)
      void sendPrompt(rawPrompt, {
        promptLabel: targetMsg.promptLabel,
        taskKind: targetMsg.taskKind,
        isolateHistory: Boolean(targetMsg.selectionTarget),
        selectionOverride:
          targetMsg.selectionTarget && targetMsg.selectionText
            ? { target: targetMsg.selectionTarget, text: targetMsg.selectionText }
            : null,
        historySlice,
        replaceAssistantMsgId: assistantMsgId,
        profileIdOverride: override?.profileId,
        modelOverride: override?.model
      })
    },
    [messages, sendPrompt]
  )

  const handleContinueReply = useCallback(() => {
    if (activeReqIdRef.current) return
    void sendPrompt('请紧接上一条回答的末尾自然继续展开，不要重复前文已输出的内容。', {
      promptLabel: '继续生成'
    })
  }, [sendPrompt])

  const handleRefineSelection = useCallback(
    (msg: UiMessage, refinement: SelectionRefinementOption) => {
      if (activeReqIdRef.current || !msg.selectionTarget || !msg.selectionText) return
      void sendPrompt(refinement.instruction, {
        promptLabel: `微调选中内容 · ${refinement.label}（${msg.selectionText.length} 字）`,
        taskKind: 'selection',
        isolateHistory: true,
        selectionOverride: {
          target: msg.selectionTarget,
          text: msg.selectionText
        }
      })
    },
    [sendPrompt]
  )

  const handleCommitUserEdit = useCallback(
    (userMsgId: string) => {
      if (activeReqIdRef.current) return
      const nextText = editingUserDraft.trim()
      if (!nextText) return
      const idx = messages.findIndex((m) => m.id === userMsgId)
      if (idx < 0) return
      const historySlice = messages.slice(0, idx)
      setEditingUserMsgId(null)
      setEditingUserDraft('')
      void sendPrompt(nextText, { historySlice })
    },
    [editingUserDraft, messages, sendPrompt]
  )

  const handleDeleteMessage = useCallback(
    (msgId: string) => {
      if (activeReqIdRef.current) return
      const snapshot = messages
      const next = messages.filter((m) => m.id !== msgId)
      setMessages(next)
      if (activeConversationId) {
        if (next.length === 0) {
          activeConversationIdRef.current = null
          writeLastActiveConvId(null)
          void window.api.deleteAiConversation(activeConversationId).then(() => {
            setActiveConversationId(null)
            void refreshConversations()
          })
        } else {
          void persistCurrentConversation(next)
        }
      }
      pushUndoBanner('已删除该条回复', () => {
        setMessages(snapshot)
        void persistCurrentConversation(snapshot)
      })
    },
    [activeConversationId, messages, persistCurrentConversation, pushUndoBanner, refreshConversations]
  )

  const handleRecipeClick = useCallback(
    (recipe: QuickPromptRecipe) => {
      if (isNoteLocked) return
      if (recipe.id === 'ocr-markdown') {
        if (pendingImage) {
          void sendPrompt(AI_PROMPTS_ZH['vision.ocr-markdown'], {
            promptLabel: `图片转 Markdown（${pendingImage.name}）`,
            capabilityId: 'vision.ocr-markdown',
            taskKind: 'custom'
          })
        } else {
          setInput('请将这张图片高保真还原为 Markdown 文档（保留标题、表格、代码与公式）')
          imageInputRef.current?.click()
          onToast('请选择或粘贴一张图片后发送', 'info')
        }
        return
      }
      if (recipe.id === 'deep-research') {
        setVaultRagEnabled(true)
      }
      if (activeSelection) {
        const instruction = `${recipe.label}下方引用材料（保留 Markdown 结构，直接输出结果）：`
        void sendPrompt(instruction, {
          promptLabel: `${recipe.label} · 选中片段（${activeSelection.text.length} 字）`,
          taskKind: recipe.taskKind,
          isolateHistory: true
        })
        return
      }
      if (recipe.requiresNote && !includeNoteContext) {
        setMaterialNotice(`「${recipe.label}」需要正文，请先开启关联笔记或选中一段文字`)
        return
      }
      if (recipe.requiresNote && (!note || !note.contentMd.trim())) {
        setMaterialNotice('当前笔记暂无正文内容，请先写一点文字再试')
        return
      }
      const prompt = recipe.buildPrompt(note?.title || '')
      if (!recipe.requiresNote && (!includeNoteContext || !note?.contentMd.trim())) {
        setInput(prompt)
          ; (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus()
        return
      }
      void sendPrompt(prompt, {
        promptLabel: `${recipe.label} · 《${note?.title || '当前笔记'}》`,
        taskKind: recipe.taskKind,
        forceKb: recipe.id === 'deep-research' ? true : undefined
      })
    },
    [activeSelection, includeNoteContext, isNoteLocked, note, onToast, pendingImage, sendPrompt, wideModalOpen]
  )

  const handledRecipe = useRef(0)
  useEffect(() => {
    if (!recipeRequest || recipeRequest.noteId !== note?.id || !aiConfig || handledRecipe.current === recipeRequest.id)
      return
    handledRecipe.current = recipeRequest.id
    const recipe = QUICK_RECIPES.find((entry) => entry.id === recipeRequest.recipe)
    if (recipe) handleRecipeClick(recipe)
  }, [recipeRequest, note?.id, aiConfig, handleRecipeClick])

  const handleNewChat = useCallback(() => {
    convEpochRef.current += 1
    clearBufferedDeltaRef.current()
    if (activeReqIdRef.current) handleStop()
    activeConversationIdRef.current = null
    conversationTitleRef.current = ''
    conversationPinnedRef.current = false
    writeLastActiveConvId(null)
    setMessages([])
    setActiveConversationId(null)
    setConversationTitle('')
    setConversationPinned(false)
    setConversationCreatedAt(Date.now())
    setPendingOverLimit(null)
    setMaterialNotice(null)
    setEditingUserMsgId(null)
    setHistoryAnchor(null)
    requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
  }, [handleStop, wideModalOpen])

  const hydrateConversationRecord = useCallback(
    (record: AiConversationRecord) => {
      convEpochRef.current += 1
      activeConversationIdRef.current = record.id
      conversationTitleRef.current = record.title
      conversationCreatedAtRef.current = record.createdAt
      conversationPinnedRef.current = record.pinned
      writeLastActiveConvId(record.id)
      setActiveConversationId(record.id)
      setConversationTitle(record.title)
      setConversationCreatedAt(record.createdAt)
      setConversationPinned(record.pinned)
      if (record.profileId) {
        const exists = aiConfig?.profiles?.some((p) => p.id === record.profileId)
        if (exists) {
          setSessionProfileId(record.profileId)
          setSessionModel(record.model ?? null)
        } else {
          setSessionProfileId(null)
          setSessionModel(null)
        }
      } else {
        setSessionProfileId(null)
        setSessionModel(record.model ?? null)
      }
      const restored = fromStoredMessages(record.messages)
      messagesRef.current = restored
      setMessages(restored)
      setPendingOverLimit(null)
      setMaterialNotice(null)
      setEditingUserMsgId(null)
      setHistoryAnchor(null)
      isNearBottomRef.current = true
    },
    [aiConfig?.profiles, isNearBottomRef]
  )

  const handleSelectConversation = useCallback(
    async (id: string) => {
      if (activeReqIdRef.current) handleStop()
      const loadEpoch = ++convEpochRef.current
      try {
        const record = await window.api.getAiConversation(id)
        if (!record || convEpochRef.current !== loadEpoch) return
        hydrateConversationRecord(record)
      } catch {
        if (convEpochRef.current === loadEpoch) {
          onToast('加载历史对话失败', 'error')
        }
      }
    },
    [handleStop, hydrateConversationRecord, onToast]
  )

  useEffect(() => {
    if (!requestedConversation?.id || requestedConversation.seq === lastHandledRequestedConvSeqRef.current) {
      return
    }
    lastHandledRequestedConvSeqRef.current = requestedConversation.seq
    hasAutoRestoredRef.current = true
    if (activeReqIdRef.current) handleStop()
    onConsumeRequestedConversation?.()
    let alive = true
    void window.api
      ?.getAiConversation?.(requestedConversation.id)
      .then((record) => {
        if (!alive || !record) return
        hydrateConversationRecord(record)
      })
      .catch(() => {
        if (alive) onToast('加载历史对话失败', 'error')
      })
    return () => {
      alive = false
    }
  }, [handleStop, hydrateConversationRecord, onConsumeRequestedConversation, onToast, requestedConversation])

  useEffect(() => {
    if (hasAutoRestoredRef.current || !isPanelVisible) return
    hasAutoRestoredRef.current = true
    if (
      messagesRef.current.length > 0 ||
      activeConversationIdRef.current ||
      requestedConversation ||
      externalPromptRequest ||
      selectionRequest ||
      recipeRequest ||
      isIncognitoNote
    ) {
      return
    }
    const lastId = readLastActiveConvId()
    if (!lastId || !window.api?.getAiConversation) return
    let alive = true
    void window.api
      .getAiConversation(lastId)
      .then((record) => {
        if (!alive || messagesRef.current.length > 0 || activeReqIdRef.current) return
        if (record && record.messages.length > 0) {
          hydrateConversationRecord(record)
        } else {
          writeLastActiveConvId(null)
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [
    externalPromptRequest,
    hydrateConversationRecord,
    isIncognitoNote,
    isPanelVisible,
    recipeRequest,
    requestedConversation,
    selectionRequest
  ])

  const handleTogglePinConversation = useCallback(
    async (id: string, pinned: boolean) => {
      try {
        await window.api.updateAiConversationMeta({ id, pinned })
        if (id === activeConversationId) setConversationPinned(pinned)
        await refreshConversations()
      } catch {
        onToast('更新置顶状态失败', 'error')
      }
    },
    [activeConversationId, onToast, refreshConversations]
  )

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      try {
        await window.api.updateAiConversationMeta({ id, title })
        if (id === activeConversationId) setConversationTitle(title)
        await refreshConversations()
      } catch {
        onToast('重命名失败', 'error')
      }
    },
    [activeConversationId, onToast, refreshConversations]
  )

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      try {
        const backup = await window.api.getAiConversation(id)
        await window.api.deleteAiConversation(id)
        const wasActive = id === activeConversationId
        if (wasActive) {
          if (activeReqIdRef.current) {
            const staleReq = activeReqIdRef.current
            activeReqIdRef.current = null
            setStreamingReqId(null)
            void window.api.abortAiChat?.(staleReq).catch(() => undefined)
          }
          clearBufferedDeltaRef.current()
          activeConversationIdRef.current = null
          writeLastActiveConvId(null)
          messagesRef.current = []
          setMessages([])
          setActiveConversationId(null)
          setConversationTitle('')
          setConversationPinned(false)
        }
        await refreshConversations()
        if (backup) {
          pushUndoBanner(`已删除「${backup.title.slice(0, 18)}」`, () => {
            void window.api.saveAiConversation(backup).then(() => {
              void refreshConversations()
              if (wasActive) {
                hydrateConversationRecord(backup)
              }
            })
          })
        }
      } catch {
        onToast('删除失败', 'error')
      }
    },
    [activeConversationId, hydrateConversationRecord, onToast, pushUndoBanner, refreshConversations]
  )

  const formatRecordAsMarkdown = (rec: AiConversationRecord): string => {
    const header = `# ${rec.title || 'AI 对话'}`
    const sections = rec.messages.map(
      (m) => `## ${m.role === 'user' ? '提问' : '回复'}\n\n${m.content}`
    )
    return `${header}\n\n${sections.join('\n\n---\n\n')}\n`
  }

  const handleExportConversationById = useCallback(async (id: string) => {
    try {
      const rec = await window.api.getAiConversation(id)
      if (!rec) return
      const md = formatRecordAsMarkdown(rec)
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${(rec.title || 'ai-chat').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')}.md`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      // silent
    }
  }, [])

  const handleSaveConversationAsNoteById = useCallback(
    async (id: string) => {
      try {
        const rec = await window.api.getAiConversation(id)
        if (!rec) return
        await onCreateNoteFromAi(rec.title || 'AI 对话记录', formatRecordAsMarkdown(rec))
      } catch {
        // silent
      }
    },
    [onCreateNoteFromAi]
  )

  const handleClearFilteredConversations = useCallback(async () => {
    const targetNoteId = historyScope === 'note' ? (note?.id ?? null) : undefined
    const ok = await confirm({
      title: historyScope === 'note' ? '清空当前笔记的全部对话？' : '清空全部历史 AI 对话？',
      message: '将移除列表中的所有本地对话记录（不影响笔记正文），且无法恢复。',
      confirmText: '确认清空',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    try {
      await window.api.clearAiConversations?.(targetNoteId)
      if (!targetNoteId || conversations.some((c) => c.id === activeConversationId)) {
        if (activeReqIdRef.current) {
          const staleReq = activeReqIdRef.current
          activeReqIdRef.current = null
          setStreamingReqId(null)
          void window.api.abortAiChat?.(staleReq).catch(() => undefined)
        }
        clearBufferedDeltaRef.current()
        activeConversationIdRef.current = null
        writeLastActiveConvId(null)
        messagesRef.current = []
        setMessages([])
        setActiveConversationId(null)
        setConversationTitle('')
        setConversationPinned(false)
      }
      await refreshConversations()
    } catch {
      onToast('清空对话失败', 'error')
    }
  }, [activeConversationId, confirm, conversations, historyScope, note?.id, onToast, refreshConversations])

  const handleCopy = useCallback(async (id: string, text: string) => {
    try {
      const ok = await copyTextToClipboard(text)
      if (!ok) return
      setCopiedId(id)
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1400)
    } catch {
      // ignore
    }
  }, [])

  const handleSaveAsNewNote = useCallback(
    async (text: string) => {
      const firstHeading = text.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim()
      const fallbackTitle = note?.title ? `${note.title} · 整理` : '对话整理'
      const title = (firstHeading || fallbackTitle).slice(0, 60)
      await onCreateNoteFromAi(title, text)
    },
    [note?.title, onCreateNoteFromAi]
  )

  const handleInsertWithUndo = useCallback(
    (markdown: string) => {
      onInsertToNote(markdown)
      if (onUndoNoteApply) {
        pushUndoBanner('已插入到当前笔记', onUndoNoteApply)
      }
    },
    [onInsertToNote, onUndoNoteApply, pushUndoBanner]
  )

  const handleAppendWithUndo = useCallback(
    (markdown: string) => {
      if (!onAppendToNote) return
      onAppendToNote(markdown)
      if (onUndoNoteApply) {
        pushUndoBanner('已追加到笔记末尾', onUndoNoteApply)
      }
    },
    [onAppendToNote, onUndoNoteApply, pushUndoBanner]
  )

  const handleApplyReplace = useCallback(
    (msg: UiMessage) => {
      if (!onReplaceSelection || !msg.selectionTarget || msg.applied) return
      const outcome = onReplaceSelection(msg.id, msg.content, msg.selectionTarget)
      if (outcome.status === 'replaced' || outcome.status === 'already-applied') {
        const next = messagesRef.current.map((m) =>
          m.id === msg.id ? { ...m, applied: true, replaceConflict: null } : m
        )
        messagesRef.current = next
        setMessages(next)
        if (activeConversationId) void persistCurrentConversation(next)
        if (onUndoNoteApply) {
          pushUndoBanner('已替换选中内容', () => {
            onUndoNoteApply()
            setMessages((prev) =>
              prev.map((m) => (m.id === msg.id ? { ...m, applied: false } : m))
            )
          })
        }
        return
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, replaceConflict: outcome.message } : m))
      )
    },
    [activeConversationId, onReplaceSelection, onUndoNoteApply, persistCurrentConversation, pushUndoBanner]
  )

  const handleConvertTasksToReminders = useCallback(
    async (msgId: string, tasks: readonly string[]) => {
      if (!tasks.length || creatingRemindersForId || convertedReminderIds.has(msgId)) return
      setCreatingRemindersForId(msgId)
      let created = 0
      try {
        const baseNow = Date.now()
        for (const rawTask of tasks) {
          const parsed = parseNaturalReminderInput(rawTask, baseNow)
          const title = (parsed.cleanTitle || rawTask).trim().slice(0, 120)
          if (!title) continue
          if (parsed.mode === 'interval' && parsed.intervalMinutes) {
            await window.api.createReminder({
              title,
              mode: 'interval',
              noteId: note?.id ?? null,
              intervalMinutes: parsed.intervalMinutes,
              anchorAt: parsed.anchorAt ?? null,
              intervalDays: parsed.intervalDays,
              windowStartMin: parsed.windowStartMin ?? null,
              windowEndMin: parsed.windowEndMin ?? null
            })
          } else if (parsed.mode === 'scheduled' && parsed.remindAt) {
            await window.api.createReminder({
              title,
              mode: 'scheduled',
              noteId: note?.id ?? null,
              remindAt: parsed.remindAt,
              repeatRule: parsed.repeatRule
            })
          } else {
            await window.api.createReminder({
              title,
              mode: 'todo',
              noteId: note?.id ?? null
            })
          }
          created++
        }
        if (created > 0) {
          setConvertedReminderIds((prev) => new Set(prev).add(msgId))
        }
      } catch {
        onToast('创建提醒失败', 'error')
      } finally {
        setCreatingRemindersForId(null)
      }
    },
    [convertedReminderIds, creatingRemindersForId, note?.id, onToast]
  )

  const handleApplySuggestedTags = useCallback(
    (msgId: string, tags: readonly string[]) => {
      if (!onAddTag || !note || note.isDeleted || isNoteLocked || !tags.length || appliedTagMsgIds.has(msgId))
        return
      const existing = new Set((note.tags ?? []).map((t) => t.name.toLowerCase()))
      const toAdd = tags.filter((tag) => !existing.has(tag.toLowerCase()))
      for (const tag of toAdd) onAddTag(tag)
      setAppliedTagMsgIds((prev) => new Set(prev).add(msgId))
    },
    [appliedTagMsgIds, isNoteLocked, note, onAddTag]
  )

  const handleRunCustomPrompt = useCallback(
    (prompt: CustomAiPrompt) => {
      if (isNoteLocked) return
      // Support lightweight {笔记} and {选区} template variables
      const expanded = prompt.instruction
        .replace(/\{笔记\}/g, note?.title ? `《${note.title}》` : '当前笔记')
        .replace(/\{选区\}/g, activeSelection?.text || '当前内容')
      void sendPrompt(expanded, {
        promptLabel: prompt.label,
        taskKind: 'custom'
      })
    },
    [activeSelection?.text, isNoteLocked, note?.title, sendPrompt]
  )

  const canInsert = Boolean(note && !note.isDeleted && !isNoteLocked)
  const noteBodyLength = note?.contentMd.length || 0
  const isContextTruncated =
    !activeSelection && includeNoteContext && noteScope === 'full' && noteBodyLength > MAX_NOTE_CONTEXT_CHARS

  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i].id
    }
    return null
  }, [messages])

  const extractedMetaCacheRef = useRef<
    Map<string, { content: string; value: { tasks: string[]; tags: string[] } }>
  >(new Map())
  const extractedMetaByMsgId = useMemo(() => {
    const map = new Map<string, { tasks: string[]; tags: string[] }>()
    const cache = extractedMetaCacheRef.current
    const activeIds = new Set<string>()
    for (const m of messages) {
      if (m.role !== 'assistant' || m.streaming || m.error || !m.content.trim()) continue
      activeIds.add(m.id)
      const cached = cache.get(m.id)
      if (cached && cached.content === m.content) {
        map.set(m.id, cached.value)
        continue
      }
      const computed = {
        tasks: extractAiChecklistTasks(m.content),
        tags: extractAiSuggestedTags(m.content)
      }
      cache.set(m.id, { content: m.content, value: computed })
      map.set(m.id, computed)
    }
    for (const k of cache.keys()) {
      if (!activeIds.has(k)) cache.delete(k)
    }
    return map
  }, [messages])

  const handleScrollToBottom = useCallback(() => {
    snapStreamToBottom(true)
  }, [snapStreamToBottom])

  const handleOpenHtmlAsOfflinePlugin = useCallback((html: string) => {
    void window.api?.openPluginWindow?.('center', {
      initialText: `__ai_builder_html__:${html}`
    })
  }, [])

  const handleOpenPluginFromCard = useCallback((pluginId: string) => {
    void window.api?.openPluginWindow?.(pluginId)
  }, [])

  const handleEditPluginFromCard = useCallback((pluginId: string) => {
    void window.api?.openPluginWindow?.('center', {
      initialText: `__ai_builder_edit__:${pluginId}`
    })
  }, [])

  const handleExecuteActionPlan = useCallback(
    async (msgId: string, plan: AiActionPlan) => {
      try {
        const executed = await aiClient.executeActionPlan(plan)
        setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, actionPlan: executed } : m)))
      } catch (err) {
        onToast(err instanceof Error ? err.message : '执行失败', 'error')
      }
    },
    [onToast]
  )

  const handleUndoActionPlan = useCallback(
    async (msgId: string, plan: AiActionPlan) => {
      try {
        const undone = await aiClient.undoActionPlan(plan)
        setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, actionPlan: undone } : m)))
      } catch (err) {
        onToast(err instanceof Error ? err.message : '撤销失败', 'error')
      }
    },
    [onToast]
  )

  const handleDismissActionPlan = useCallback((msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.actionPlan
          ? { ...m, actionPlan: { ...m.actionPlan, status: 'dismissed' } }
          : m
      )
    )
  }, [])

  const [imageGenOpenSeq, setImageGenOpenSeq] = useState(0)

  const handleGenerateImage = useCallback(
    async (payload: AiImageGenSubmitPayload) => {
      if (isNoteLocked) {
        onToast('笔记已锁定，解锁后可使用 AI 生图', 'info')
        return
      }
      if (!isConfigured) {
        onOpenSettings()
        return
      }
      const prompt = payload.prompt.trim()
      if (!prompt) return

      if (payload.mode === 'svg') {
        const styleHints: Record<string, string> = {
          auto: '',
          illustration: '，现代极简扁平插画风格',
          infographic: '，高颜值信息图解卡片风格',
          photo: '，细腻光影层次海报风格',
          '3d': '，等距立体卡片质感风格',
          watercolor: '，柔和手绘水彩质感配色',
          cyber: '，未来科技霓虹暗调风格'
        }
        const ratioViewBox: Record<string, string> = {
          '1:1': '0 0 640 640',
          '16:9': '0 0 880 495',
          '9:16': '0 0 495 880',
          '4:3': '0 0 800 600',
          '3:4': '0 0 600 800'
        }
        const vb = ratioViewBox[payload.aspectRatio] || '0 0 840 480'
        const svgInstruction = `${AI_PROMPTS_ZH['media.svg-diagram']}\n\n画布建议 viewBox="${vb}"${styleHints[payload.style] || ''}。\n画面主题：${prompt}`
        await sendPrompt(svgInstruction, {
          promptLabel: `生成 SVG 矢量图：${prompt.slice(0, 32)}${prompt.length > 32 ? '…' : ''}`,
          capabilityId: 'media.svg-diagram',
          taskKind: 'custom'
        })
        return
      }

      const now = Date.now()
      const userMsgId = `u-${now}`
      const assistantMsgId = `a-${now + 1}`
      const targetModelLabel =
        payload.model || aiConfig?.routing?.image?.model || sessionModel || aiConfig?.model || 'AI 生图'
      const placeholder: UiMessage[] = [
        ...messagesRef.current,
        {
          id: userMsgId,
          role: 'user',
          content: `AI 生图（${payload.aspectRatio}）：${prompt}`,
          rawPrompt: prompt,
          sourceNoteId: note?.id ?? null,
          createdAt: now
        },
        {
          id: assistantMsgId,
          role: 'assistant',
          content: '',
          streaming: true,
          promptLabel: 'AI 生成图片',
          rawPrompt: prompt,
          taskKind: 'custom',
          model: targetModelLabel,
          sourceNoteId: note?.id ?? null,
          createdAt: now + 1
        }
      ]
      const imgReqId = `img-${now}`
      const convSnapshot = activeConversationIdRef.current
      activeReqIdRef.current = imgReqId
      messagesRef.current = placeholder
      setMessages(placeholder)
      setStreamingReqId(imgReqId)
      setInput('')

      const res = await aiClient.generateImage({
        prompt,
        aspectRatio: payload.aspectRatio,
        style: payload.style,
        profileId: payload.profileId,
        model: payload.model,
        surface: 'panel'
      })

      if (activeReqIdRef.current !== imgReqId || activeConversationIdRef.current !== convSnapshot) {
        return
      }
      activeReqIdRef.current = null
      setStreamingReqId(null)
      const finished = messagesRef.current.map((m) => {
        if (m.id !== assistantMsgId) return m
        if (res.ok && res.markdown) {
          return {
            ...m,
            content: res.markdown,
            model: res.model || m.model,
            elapsedMs: res.elapsedMs,
            streaming: false,
            error: false
          }
        }
        return {
          ...m,
          content: res.error || '图片生成失败，请检查生图模型配置或改用「SVG 矢量插画」模式',
          model: res.model || m.model,
          elapsedMs: res.elapsedMs,
          streaming: false,
          error: true
        }
      })
      messagesRef.current = finished
      setMessages(finished)
      void persistRef.current(finished)
      if (res.ok) {
        onToast(`已生成 ${res.images.length} 张图片并自动保存到本地附件`, 'success')
      }
    },
    [aiConfig?.model, aiConfig?.routing?.image?.model, isConfigured, isNoteLocked, note?.id, onOpenSettings, onToast, sendPrompt, sessionModel]
  )

  const slashCandidates = useMemo<SlashCandidateItem[]>(() => {
    const q = slashQuery.trim().toLowerCase()
    const items: SlashCandidateItem[] = [
      {
        id: 'draw-image',
        label: 'AI 生图 / 画图',
        hint: '打开生图面板（支持绘图模型与 SVG 矢量图）',
        run: () => setImageGenOpenSeq((n) => n + 1)
      }
    ]
    if (referencedNotes.length >= 1) {
      items.push({
        id: 'compare-notes',
        label: '对比综合多篇笔记',
        hint: '表格对比异同 + 融合结论',
        run: () =>
          void sendPrompt(AI_PROMPTS_ZH['write.compare-notes'], {
            promptLabel: '对比综合多篇笔记'
          })
      })
    }
    for (const cp of customPrompts) {
      items.push({
        id: `custom:${cp.id}`,
        customId: cp.id,
        label: cp.label,
        hint: cp.instruction.slice(0, 32),
        run: () => handleRunCustomPrompt(cp)
      })
    }
    for (const recipe of QUICK_RECIPES) {
      items.push({
        id: recipe.id,
        label: recipe.label,
        hint: recipe.subtitle,
        run: () => handleRecipeClick(recipe)
      })
    }
    if (!q) return items.slice(0, 14)
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.id.toLowerCase().includes(q) ||
          it.hint.toLowerCase().includes(q)
      )
      .slice(0, 14)
  }, [customPrompts, handleRecipeClick, handleRunCustomPrompt, referencedNotes.length, sendPrompt, slashQuery])

  // 4 Context-Aware Starter Cards (adapts to Selection / Active Note / Free Chat)
  const emptyStarters = useMemo<AiStarterCard[]>(() => {
    if (activeSelection) {
      const selActions: Array<{
        id: Exclude<SelectionAiAction, 'ask' | 'more' | 'flowchart'>
        label: string
        subtitle: string
        icon: React.FC<{ className?: string; strokeWidth?: number }>
      }> = [
          { id: 'polish', label: '润色这段话', subtitle: '更流畅自然，保留原意', icon: Feather },
          { id: 'concise', label: '精简提炼', subtitle: '去掉冗余，突出重点', icon: FileText },
          { id: 'translate', label: '中英雅译', subtitle: '自动识别语种双语互译', icon: Languages },
          { id: 'explain', label: '深入解读', subtitle: '拆解核心概念与要点', icon: Lightbulb }
        ]
      return selActions.map((act) => ({
        id: `sel-${act.id}`,
        label: act.label,
        subtitle: act.subtitle,
        icon: act.icon,
        onClick: () => {
          const spec = SELECTION_ACTION_PROMPTS[act.id]
          void sendPrompt(spec.instruction, {
            promptLabel: `${spec.label}（${activeSelection.text.length} 字）`,
            taskKind: 'selection',
            isolateHistory: true
          })
        }
      }))
    }
    const targetIds =
      note && note.contentMd.trim().length > 0
        ? ['polish', 'summary', 'mermaid', 'tasks']
        : ['brainstorm', 'translate', 'email', 'sql-gen']
    return targetIds
      .map((id) => QUICK_RECIPES.find((r) => r.id === id))
      .filter((r): r is QuickPromptRecipe => Boolean(r))
      .map((r) => ({
        id: r.id,
        label: r.label,
        subtitle: r.subtitle,
        icon: r.icon,
        onClick: () => handleRecipeClick(r)
      }))
  }, [activeSelection, handleRecipeClick, note, sendPrompt])

  const retryModelGroups = useMemo(() => {
    const profiles = aiConfig?.profiles ?? []
    const localOnly = Boolean(aiConfig?.features?.localOnly)
    return profiles
      .filter((p) => !localOnly || isLocalAiEndpoint(p.baseUrl))
      .map((p) => {
        const local = isLocalAiEndpoint(p.baseUrl)
        const preset = getAiProviderPreset(p.provider)
        const saved = [p.model, ...(p.savedModels ?? [])].filter((m) => Boolean(m?.trim()))
        const rec = p.provider === 'custom' ? [] : preset.recommendedModels.slice(0, 4).map((r) => r.id)
        return {
          profile: p,
          local,
          models: Array.from(new Set([...saved, ...rec])).slice(0, 8)
        }
      })
      .filter((g) => g.models.length > 0)
  }, [aiConfig?.features?.localOnly, aiConfig?.profiles])

  // Precompute staged plugin handoff disclosure metadata
  const stagedPluginMeta = useMemo(() => {
    if (!stagedPluginHandoff) return null
    const stagedMaterial = buildPluginHandoffAiMaterial(stagedPluginHandoff)
    const cap = getPluginHandoffCapability(stagedPluginHandoff.taskPreset)
    const pluginRoute =
      aiConfig &&
      resolvePanelRoute(aiConfig, {
        taskKind: cap.legacyTaskKind ?? 'summary',
        capabilityId: cap.id,
        hasImage: false,
        agentMode: agentModeEnabled,
        useKnowledge: false,
        profileId: sessionProfileId ?? undefined,
        model: sessionModel ?? undefined
      })
    return {
      cap,
      displayLabel: stagedMaterial.localDisplaySourceLabel,
      disclosure: stagedMaterial.preSendDisclosure,
      routeLabel: pluginRoute?.badge.label ?? endpointBadge.label
    }
  }, [agentModeEnabled, aiConfig, endpointBadge.label, sessionModel, sessionProfileId, stagedPluginHandoff])

  const handleConfirmPluginHandoff = useCallback(() => {
    if (!stagedPluginHandoff || !stagedPluginMeta) return
    const payload = stagedPluginHandoff
    const prepared = buildPluginHandoffAiMaterial(payload)
    const isolate = !attachHistoryForPlugin
    const cap = stagedPluginMeta.cap
    setStagedPluginHandoff(null)
    onClearPluginHandoff?.()
    void sendPrompt(payload.instruction, {
      promptLabel: `${cap.label}（${payload.items.length} 段）`,
      taskKind: (cap.legacyTaskKind as AiTaskKind) ?? 'summary',
      capabilityId: cap.id,
      isolateHistory: isolate,
      selectionOverride: null,
      materialOverride: {
        sourceLabel: prepared.requestSourceLabel,
        displaySourceLabel: prepared.localDisplaySourceLabel,
        scopeLabel: prepared.requestScopeLabel,
        text: prepared.text
      }
    })
  }, [attachHistoryForPlugin, onClearPluginHandoff, sendPrompt, stagedPluginHandoff, stagedPluginMeta])

  const handleComposerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (slashMenuOpen) {
        if (e.key === 'ArrowDown' && slashCandidates.length > 0) {
          e.preventDefault()
          setSlashHighlightIdx((i) => (i + 1) % slashCandidates.length)
          return
        }
        if (e.key === 'ArrowUp' && slashCandidates.length > 0) {
          e.preventDefault()
          setSlashHighlightIdx((i) => (i - 1 + slashCandidates.length) % slashCandidates.length)
          return
        }
        if (e.key === 'Enter' && slashCandidates[slashHighlightIdx]) {
          e.preventDefault()
          const picked = slashCandidates[slashHighlightIdx]
          setSlashMenuOpen(false)
          setInput('')
          picked.run()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setSlashMenuOpen(false)
          return
        }
      }
      if (refPickerOpen && inlineAtActive) {
        if (e.key === 'ArrowDown' && refCandidates.length > 0) {
          e.preventDefault()
          setAtHighlightIdx((i) => (i + 1) % refCandidates.length)
          return
        }
        if (e.key === 'ArrowUp' && refCandidates.length > 0) {
          e.preventDefault()
          setAtHighlightIdx((i) => (i - 1 + refCandidates.length) % refCandidates.length)
          return
        }
        if (e.key === 'Enter' && refCandidates[atHighlightIdx]) {
          e.preventDefault()
          void handleSelectInlineAtNote(refCandidates[atHighlightIdx])
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setRefPickerOpen(false)
          setInlineAtActive(false)
          return
        }
      }
      if (e.key === 'Escape' && streamingReqId) {
        e.preventDefault()
        handleStop()
        return
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        void sendPrompt(input)
      }
    },
    [
      atHighlightIdx,
      handleSelectInlineAtNote,
      handleStop,
      inlineAtActive,
      input,
      refCandidates,
      refPickerOpen,
      sendPrompt,
      slashCandidates,
      slashHighlightIdx,
      slashMenuOpen,
      streamingReqId
    ]
  )

  const handleRefInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        setRefPickerOpen(false)
        setInlineAtActive(false)
      } else if (e.key === 'ArrowDown' && refCandidates.length > 0) {
        e.preventDefault()
        setAtHighlightIdx((i) => (i + 1) % refCandidates.length)
      } else if (e.key === 'ArrowUp' && refCandidates.length > 0) {
        e.preventDefault()
        setAtHighlightIdx((i) => (i - 1 + refCandidates.length) % refCandidates.length)
      } else if (e.key === 'Enter' && refCandidates[atHighlightIdx]) {
        e.preventDefault()
        void handleSelectInlineAtNote(refCandidates[atHighlightIdx])
      }
    },
    [atHighlightIdx, handleSelectInlineAtNote, refCandidates]
  )

  const handleStartEditUserMsg = useCallback((m: UiMessage) => {
    setEditingUserMsgId(m.id)
    setEditingUserDraft(m.rawPrompt || m.content)
  }, [])
  const handleCancelEditUserMsg = useCallback(() => setEditingUserMsgId(null), [])
  const handleCopyMsg = useCallback((id: string, txt: string) => {
    void handleCopy(id, txt)
  }, [handleCopy])
  const handleToggleMaterialMsg = useCallback((id: string) => {
    setExpandedMaterialIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const handleToggleDiffMsg = useCallback((id: string) => {
    setExpandedDiffIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const handleToggleTraceMsg = useCallback((id: string) => {
    setExpandedTraceIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const handleRegenerateMsg = useCallback((id: string) => {
    handleRegenerate(id)
  }, [handleRegenerate])
  const handleOpenRetryModelMenuMsg = useCallback((id: string, anchor: HTMLElement) => {
    setRetryModelMenu({ msgId: id, anchor })
  }, [])
  const handleOpenSettingsMsg = useCallback(() => {
    setWideModalOpen(false)
    onOpenSettings()
  }, [onOpenSettings])
  const handleSaveAsNewNoteMsg = useCallback((txt: string) => {
    void handleSaveAsNewNote(txt)
  }, [handleSaveAsNewNote])
  const handleConvertTasksMsg = useCallback((id: string, tasks: readonly string[]) => {
    void handleConvertTasksToReminders(id, tasks)
  }, [handleConvertTasksToReminders])
  const handleClearReplaceConflictMsg = useCallback((id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, replaceConflict: null } : m))
    )
  }, [])
  const handleRunFollowUpMsg = useCallback((p: string, lbl?: string) => {
    void sendPrompt(p, { promptLabel: lbl })
  }, [sendPrompt])

  // Single unified workspace body shared seamlessly between Dock & Studio
  const renderWorkspace = (isWide: boolean) => (
    <div
      onDragEnter={handlePanelDragEnter}
      onDragOver={handlePanelDragOver}
      onDragLeave={handlePanelDragLeave}
      onDrop={handlePanelDrop}
      className="relative flex-1 min-w-0 min-h-0 flex flex-col mv-ai-surface"
    >
      {isDragOverNote && (
        <div className="pointer-events-none absolute inset-3 z-30 rounded-xl border-2 border-dashed border-accent bg-accent-soft/95 flex flex-col items-center justify-center gap-1.5 text-center px-4 mv-animate-in">
          <FileText className="w-6 h-6 text-accent" strokeWidth={1.75} />
          <div className="text-footnote font-semibold text-primary">松手加入上下文</div>
          <div className="text-caption text-secondary">支持笔记与截图图片</div>
        </div>
      )}

      {/* Unified Scrollable Stream */}
      <div
        ref={isWide ? wideScrollRef : scrollRef}
        onScroll={handleStreamScroll}
        className={`flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-scroll-pane ${isWide ? 'px-6 py-6' : 'px-4 py-5'
          }`}
      >
        <div
          ref={isWide ? wideStreamContentRef : streamContentRef}
          className={
            isWide
              ? 'max-w-3xl mx-auto space-y-7 min-h-full flex flex-col'
              : 'space-y-6 min-h-full flex flex-col'
          }
        >
          {messages.length === 0 ? (
            <AiEmptyState
              isWide={isWide}
              isConfigured={isConfigured}
              isNoteLocked={isNoteLocked}
              hasSelection={Boolean(activeSelection)}
              hasNoteContent={Boolean(note && note.contentMd.trim().length > 0)}
              noteTitle={note?.title}
              starters={emptyStarters}
              recentThreads={recentThreads}
              onOpenSettings={onOpenSettings}
              onSelectConversation={(id) => void handleSelectConversation(id)}
              onOpenSlashPalette={() => {
                setSlashQuery('')
                setSlashMenuOpen(true)
                setSlashHighlightIdx(0)
              }}
            />
          ) : (
            messages.map((msg) => {
              const extracted = extractedMetaByMsgId.get(msg.id)
              const isDiffOpen = expandedDiffIds.has(msg.id)
              const isEditingThisUser = editingUserMsgId === msg.id
              return (
                <AiMessageItem
                  key={msg.id}
                  msg={msg}
                  isWide={isWide}
                  isLastAssistant={msg.id === lastAssistantId}
                  streamingAny={Boolean(streamingReqId)}
                  fallbackModelName={sessionModel || aiConfig?.model || 'AI 助手'}
                  canInsert={canInsert}
                  isNoteLocked={isNoteLocked}
                  noteIsLocked={Boolean(note?.isLocked || note?.noteKind === 'secret')}
                  hasMultiNotes={referencedNotes.length >= 1}
                  copied={copiedId === msg.id}
                  materialOpen={expandedMaterialIds.has(msg.id)}
                  diffOpen={isDiffOpen}
                  traceOpen={expandedTraceIds.has(msg.id)}
                  extractedTasks={extracted?.tasks ?? EMPTY_STRINGS}
                  extractedTags={extracted?.tags ?? EMPTY_STRINGS}
                  tasksConverted={convertedReminderIds.has(msg.id)}
                  tagsApplied={appliedTagMsgIds.has(msg.id)}
                  creatingReminders={creatingRemindersForId === msg.id}
                  editingUserMsgId={isEditingThisUser ? editingUserMsgId : null}
                  editingUserDraft={isEditingThisUser ? editingUserDraft : ''}
                  selectionRefinements={SELECTION_REFINEMENTS}
                  onStartEditUser={handleStartEditUserMsg}
                  onChangeEditUserDraft={setEditingUserDraft}
                  onCancelEditUser={handleCancelEditUserMsg}
                  onCommitEditUser={handleCommitUserEdit}
                  onCopy={handleCopyMsg}
                  onToggleMaterial={handleToggleMaterialMsg}
                  onToggleDiff={handleToggleDiffMsg}
                  onToggleTrace={handleToggleTraceMsg}
                  onSwitchVariant={handleSwitchVariant}
                  onRegenerate={handleRegenerateMsg}
                  onOpenRetryModelMenu={handleOpenRetryModelMenuMsg}
                  onOpenSettings={handleOpenSettingsMsg}
                  onApplyReplace={handleApplyReplace}
                  onInsertToNote={handleInsertWithUndo}
                  onAppendToNote={onAppendToNote ? handleAppendWithUndo : undefined}
                  onSaveAsNewNote={handleSaveAsNewNoteMsg}
                  onContinueReply={handleContinueReply}
                  onRefineSelection={handleRefineSelection}
                  onConvertTasksToReminders={handleConvertTasksMsg}
                  onApplySuggestedTags={handleApplySuggestedTags}
                  onDeleteMessage={handleDeleteMessage}
                  onClearReplaceConflict={handleClearReplaceConflictMsg}
                  onFocusEditor={onFocusEditor}
                  onSelectNote={onSelectNote}
                  onOpenHtmlAsOfflinePlugin={handleOpenHtmlAsOfflinePlugin}
                  onCopySuccess={(msg) => onToast(msg, 'success')}
                  onExecuteActionPlan={handleExecuteActionPlan}
                  onUndoActionPlan={handleUndoActionPlan}
                  onDismissActionPlan={handleDismissActionPlan}
                  onOpenPlugin={handleOpenPluginFromCard}
                  onEditPlugin={handleEditPluginFromCard}
                  onRunFollowUp={handleRunFollowUpMsg}
                  onAddTagAvailable={Boolean(onAddTag)}
                  hasReplaceSelection={Boolean(onReplaceSelection)}
                  noteContentFallback={isDiffOpen ? note?.contentMd : undefined}
                />
              )
            })
          )}
        </div>
      </div>

      {/* Unified Floating Composer + Single-Slot Status Queue */}
      <AiComposer
        isWide={isWide}
        inputRef={isWide ? wideInputRef : inputRef}
        input={input}
        isNoteLocked={isNoteLocked}
        isDragOverNote={isDragOverNote}
        streaming={Boolean(streamingReqId)}
        showScrollBottom={showScrollBottom}
        onScrollToBottom={handleScrollToBottom}
        onInputChange={handleComposerInputChange}
        onPaste={handleComposerPaste}
        onKeyDown={handleComposerKeyDown}
        onSend={() => void sendPrompt(input)}
        onStop={handleStop}
        stopButtonClassName="mv-codex-stop-btn"
        note={note}
        includeNoteContext={includeNoteContext}
        noteScope={noteScope}
        noteBodyLength={noteBodyLength}
        isContextTruncated={isContextTruncated}
        activeSelection={activeSelection}
        referencedNotes={referencedNotes}
        pendingImage={pendingImage}
        vaultRagEnabled={vaultRagEnabled}
        agentModeEnabled={agentModeEnabled}
        agentToolsAvailable={Boolean(aiConfig?.features?.agentTools)}
        preSendPreview={preSendPreview}
        onClearSelection={onClearSelectionRequest}
        onToggleNoteScope={() => {
          setNoteScope((s) => (s === 'full' ? 'section' : 'full'))
          setPendingOverLimit(null)
        }}
        onToggleIncludeNote={(next) => {
          setIncludeNoteContext(next)
          setMaterialNotice(null)
        }}
        onSelectNote={onSelectNote}
        onRemoveReferencedNote={(id) =>
          setReferencedNotes((prev) => prev.filter((r) => r.id !== id))
        }
        onRemoveImage={() => setPendingImage(null)}
        onToggleVaultRag={() => setVaultRagEnabled((v) => !v)}
        onToggleAgentMode={() => setAgentModeEnabled((v) => !v)}
        onPickImage={() => imageInputRef.current?.click()}
        onGenerateImage={(payload) => void handleGenerateImage(payload)}
        imageGenOpenSeq={imageGenOpenSeq}
        slashMenuOpen={slashMenuOpen}
        slashCandidates={slashCandidates}
        slashHighlightIdx={slashHighlightIdx}
        customPrompts={customPrompts}
        onOpenSlashPalette={() => {
          setSlashQuery('')
          setSlashMenuOpen(true)
          setSlashHighlightIdx(0)
        }}
        onCloseSlashPalette={() => setSlashMenuOpen(false)}
        onSelectSlashCandidate={(item) => {
          setSlashMenuOpen(false)
          setInput('')
          item.run()
        }}
        onCreateCustomPrompt={handleCreateCustomPrompt}
        onDeleteCustomPrompt={handleDeleteCustomPrompt}
        refPickerOpen={refPickerOpen}
        refQuery={refQuery}
        refCandidates={refCandidates}
        atHighlightIdx={atHighlightIdx}
        onOpenRefPicker={() => {
          setInlineAtActive(false)
          setRefPickerOpen(true)
        }}
        onCloseRefPicker={() => {
          setRefPickerOpen(false)
          setInlineAtActive(false)
        }}
        onRefQueryChange={(val) => {
          setRefQuery(val)
          setAtHighlightIdx(0)
        }}
        onRefKeyDown={handleRefInputKeyDown}
        onSelectRefCandidate={(item) => void handleSelectInlineAtNote(item)}
        aiConfig={aiConfig}
        isConfigured={isConfigured}
        sessionProfileId={sessionProfileId}
        sessionModel={sessionModel}
        reasoningEffort={reasoningEffort}
        onReasoningEffortChange={setReasoningEffort}
        onSelectProfileModel={(pid, m) => void handleSwitchProfileModel(pid, m)}
        onSetAsDefault={(pid, m) => void handleSetDefaultProfileModel(pid, m)}
        onOpenSettings={() => {
          if (isWide) setWideModalOpen(false)
          onOpenSettings()
        }}
        statusQueueNode={
          <AiStatusQueue
            isNoteLocked={isNoteLocked}
            stagedPluginHandoff={stagedPluginHandoff}
            stagedDisplayLabel={stagedPluginMeta?.displayLabel}
            stagedDisclosure={stagedPluginMeta?.disclosure}
            stagedRouteLabel={stagedPluginMeta?.routeLabel}
            attachHistoryForPlugin={attachHistoryForPlugin}
            historyMessageCount={messages.filter((m) => !m.error && m.content.trim()).length}
            streaming={Boolean(streamingReqId)}
            onToggleAttachHistoryForPlugin={setAttachHistoryForPlugin}
            onRemoveStagedItem={(itemId) => {
              setStagedPluginHandoff((prev) => {
                if (!prev) return null
                const nextItems = prev.items.filter((entry) => entry.id !== itemId)
                if (nextItems.length === 0) {
                  onClearPluginHandoff?.()
                  return null
                }
                return { ...prev, items: nextItems }
              })
            }}
            onCancelPluginHandoff={() => {
              setStagedPluginHandoff(null)
              onClearPluginHandoff?.()
            }}
            onConfirmPluginHandoff={handleConfirmPluginHandoff}
            pendingOverLimit={pendingOverLimit}
            onSelectOverLimitSection={() => {
              if (!pendingOverLimit) return
              const req = pendingOverLimit
              setPendingOverLimit(null)
              void sendPrompt(req.promptText, {
                promptLabel: `${req.promptLabel}（当前节）`,
                taskKind: req.taskKind,
                scopeOverride: 'section'
              })
            }}
            onSelectOverLimitSegment={(index, label) => {
              if (!pendingOverLimit) return
              const req = pendingOverLimit
              setPendingOverLimit(null)
              void sendPrompt(req.promptText, {
                promptLabel: `${req.promptLabel}（${label}）`,
                taskKind: req.taskKind,
                scopeOverride: 'segment',
                segmentIndex: index
              })
            }}
            onCancelOverLimit={() => setPendingOverLimit(null)}
            materialNotice={materialNotice}
            canEnableNoteContext={Boolean(note && !includeNoteContext)}
            onEnableNoteContext={() => {
              setIncludeNoteContext(true)
              setMaterialNotice(null)
            }}
            onDismissMaterialNotice={() => setMaterialNotice(null)}
            undoBanner={undoBanner}
            onDismissUndo={() => setUndoBanner(null)}
          />
        }
      />
    </div>
  )

  return (
    <>
      <aside
        data-testid="ai-agent-panel"
        aria-label="AI 助手"
        className="relative h-full w-full min-w-0 mv-ai-surface flex flex-col select-none"
      >
        <AiChatHeader
          mode="dock"
          title={conversationTitle}
          streaming={Boolean(streamingReqId)}
          canRename={Boolean(activeConversationId)}
          historyOpen={historyOpen}
          onRenameTitle={(nextTitle) => {
            if (activeConversationId) void handleRenameConversation(activeConversationId, nextTitle)
          }}
          onToggleHistory={(anchor) => {
            if (historyAnchor) {
              setHistoryAnchor(null)
            } else {
              setHistoryAnchor(anchor)
              void refreshConversations()
            }
          }}
          onNewChat={handleNewChat}
          onToggleExpand={() => {
            setHistoryAnchor(null)
            setWideModalOpen(true)
            void refreshConversations()
          }}
        />

        {!wideModalOpen ? (
          renderWorkspace(false)
        ) : (
          <div className="flex-1 min-h-0 flex items-center justify-center px-4 text-center text-caption text-tertiary">
            已在宽屏模式中展开对话
          </div>
        )}
      </aside>

      {/* Dock History Dropdown Popover */}
      <Popover
        open={Boolean(historyAnchor) && !wideModalOpen}
        anchorEl={historyAnchor}
        align="right"
        widthClass="w-80"
        label="历史对话"
        onClose={() => setHistoryAnchor(null)}
      >
        <div className="h-[420px] flex flex-col overflow-hidden">
          <AiHistoryList
            compact
            conversations={conversations}
            activeConversationId={activeConversationId}
            liveThread={liveThread}
            currentNoteId={note?.id ?? null}
            scope={historyScope}
            search={historySearch}
            onScopeChange={setHistoryScope}
            onSearchChange={setHistorySearch}
            onSelect={(id) => void handleSelectConversation(id)}
            onReturnLive={() => setHistoryAnchor(null)}
            onNewChat={handleNewChat}
            onTogglePin={(id, pinned) => void handleTogglePinConversation(id, pinned)}
            onRename={(id, title) => void handleRenameConversation(id, title)}
            onDelete={(id) => void handleDeleteConversation(id)}
            onExport={(id) => void handleExportConversationById(id)}
            onSaveAsNote={(id) => void handleSaveConversationAsNoteById(id)}
            onClearAll={() => void handleClearFilteredConversations()}
          />
        </div>
      </Popover>

      {/* Unified Wide AI Studio Modal (Shares exact same workspace body) */}
      <Sheet
        open={wideModalOpen}
        onClose={() => setWideModalOpen(false)}
        size="workbench"
        heightClass="h-[86vh]"
        title={conversationTitle || 'AI 对话'}
        hideHeader
        maximizable
        resizable
        preventEscInEditable
        resizeStorageKey="mv:ai-studio-size"
        maximizeStorageKey="mv:ai-studio-max"
      >
        {wideStudioPresence.present && (
          <div className="flex h-full min-h-0 overflow-hidden mv-ai-surface">
            {wideSidebarOpen && (
              <div className="w-[232px] shrink-0 border-r border-hairline bg-sidebar/40 min-h-0 flex flex-col">
                <AiHistoryList
                  conversations={conversations}
                  activeConversationId={activeConversationId}
                  liveThread={liveThread}
                  currentNoteId={note?.id ?? null}
                  scope={historyScope}
                  search={historySearch}
                  onScopeChange={setHistoryScope}
                  onSearchChange={setHistorySearch}
                  onSelect={(id) => void handleSelectConversation(id)}
                  onNewChat={handleNewChat}
                  onTogglePin={(id, pinned) => void handleTogglePinConversation(id, pinned)}
                  onRename={(id, title) => void handleRenameConversation(id, title)}
                  onDelete={(id) => void handleDeleteConversation(id)}
                  onExport={(id) => void handleExportConversationById(id)}
                  onSaveAsNote={(id) => void handleSaveConversationAsNoteById(id)}
                  onClearAll={() => void handleClearFilteredConversations()}
                />
              </div>
            )}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              <AiChatHeader
                mode="studio"
                title={conversationTitle || (note ? `《${note.title || '无标题笔记'}》` : 'AI 对话')}
                streaming={Boolean(streamingReqId)}
                canRename={Boolean(activeConversationId)}
                historyOpen={false}
                studioSidebarOpen={wideSidebarOpen}
                onRenameTitle={(nextTitle) => {
                  if (activeConversationId) void handleRenameConversation(activeConversationId, nextTitle)
                }}
                onToggleHistory={() => undefined}
                onToggleStudioSidebar={() => setWideSidebarOpen((v) => !v)}
                onNewChat={handleNewChat}
                onToggleExpand={() => setWideModalOpen(false)}
              />
              {renderWorkspace(true)}
            </div>
          </div>
        )}
      </Sheet>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) handleAttachImageFile(f)
          e.target.value = ''
        }}
      />

      {/* Retry With Another Model Menu */}
      <PortalMenu
        open={Boolean(retryModelMenu)}
        anchorEl={retryModelMenu?.anchor ?? null}
        align="left"
        widthClass="w-72"
        onClose={() => setRetryModelMenu(null)}
      >
        <MenuSection title="切换模型对比重写" />
        {retryModelGroups.map((group, gIdx) => (
          <React.Fragment key={group.profile.id}>
            {gIdx > 0 && <MenuSeparator />}
            <MenuSection title={group.profile.name} />
            {group.models.map((modelId) => {
              const meta = inferModelMeta(modelId, group.local)
              return (
                <button
                  key={`${group.profile.id}:${modelId}`}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetMsgId = retryModelMenu?.msgId
                    setRetryModelMenu(null)
                    if (targetMsgId) {
                      handleRegenerate(targetMsgId, {
                        profileId: group.profile.id,
                        model: modelId
                      })
                    }
                  }}
                  className="mv-menu-row w-full text-left flex items-center justify-between gap-2 text-primary hover:bg-subtle focus-visible:bg-subtle"
                >
                  <span className="truncate">{modelId}</span>
                  {meta.capabilities.includes('reasoning') && (
                    <span className="px-1 py-px rounded-sm bg-accent-soft text-accent text-micro shrink-0">
                      推理
                    </span>
                  )}
                </button>
              )
            })}
          </React.Fragment>
        ))}
      </PortalMenu>
    </>
  )
}

export default React.memo(AiAssistantPanel)
