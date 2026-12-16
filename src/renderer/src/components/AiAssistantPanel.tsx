import {
  Button,
  Checkbox,
  DropdownSelect,
  FilterChip,
  IconButton,
  MenuItem,
  MenuSection,
  MenuSeparator,
  Popover,
  PortalMenu,
  Sheet,
  useConfirm
} from '../ui'
import { usePresence } from '../hooks/usePresence'
import { useStickyChatScroll } from '../hooks/useStickyChatScroll'
import { AiScrollToBottomPill } from './ai/AiScrollToBottomPill'
import { copyTextToClipboard } from '../utils/clipboardWrite'
import { usePref, useStoredBool } from '../utils/prefs'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  BellPlus,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Code2,
  Copy,
  CornerDownLeft,
  Database,
  Feather,
  FileDown,
  FilePlus2,
  FileText,
  GitFork,
  History,
  ImagePlus,
  Languages,
  Layers,
  Lightbulb,
  ListChecks,
  ListTree,
  Lock,
  Mail,
  Maximize2,
  Megaphone,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Quote,
  RefreshCw,
  Replace,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SpellCheck2,
  Square,
  Table2,
  Tag,
  Tags,
  Trash2,
  Wand2,
  Workflow,
  X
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
  AiTokenUsage,
  AiToolTraceItem,
  Note,
  NoteSummary
} from '@shared/types'
import { getPluginHandoffCapability } from '@shared/ai/capabilities'
import {
  AI_OUTPUT_LANGS_ZH,
  AI_OUTPUT_STYLES_ZH,
  AI_PERSONAS_ZH,
  AI_PROMPTS_ZH,
  type AiOutputLangId,
  type AiOutputStyleId
} from '@shared/ai/prompts'
import { getAiProviderPreset, inferModelMeta } from '@shared/aiPresets'
import { computeMaterialCharBudget } from '@shared/ai/tokens'
import { aiClient } from '../services/ai/aiClient'
import { resolvePanelRoute } from '../services/ai/panelRoute'
import { AiActionCard } from './ai/AiActionCard'
import { AiCitationsBar } from './ai/AiCitationsBar'
import type { PluginToAiHandoffPayload } from '@shared/workbenchTypes'
import { assembleAiRequestMessages, buildPluginHandoffAiMaterial } from '@shared/aiPromptAssembly'
import {
  buildVaultKnowledgeMaterial,
  DEFAULT_CUSTOM_AI_PROMPT_TEMPLATES,
  extractAiChecklistTasks,
  extractAiSuggestedTags,
  extractVaultRagKeywords,
  suggestAiFollowUps,
  type CustomAiPrompt,
  type VaultRefNote
} from '@shared/aiOutputActions'
import { parseNaturalReminderInput } from '@shared/naturalTime'
import { deriveConversationTitle } from '@shared/aiTextDiff'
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
import { AiMarkdownRenderer } from './ai/AiMarkdownRenderer'
import { AiDiffViewer } from './ai/AiDiffViewer'
import { AiModelSwitcher } from './ai/AiModelSwitcher'
import { AiHistoryList } from './ai/AiHistoryList'
import { formatCompactRelativeTime } from '../utils/format'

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
  onCreateNoteFromAi: (title: string, markdown: string) => Promise<void | boolean>
  onSelectNote?: (noteId: string, headingText?: string) => void
  onAddTag?: (tagName: string) => void
  isWideDrawer?: boolean
  onToggleDrawerWidth?: () => void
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
  reasoning?: string
  streaming?: boolean
  error?: boolean
  promptLabel?: string
  rawPrompt?: string
  taskKind?: AiTaskKind
  model?: string
  elapsedMs?: number
  thinkingMs?: number
  usage?: AiTokenUsage
  selectionTarget?: AiSelectionTarget
  selectionText?: string
  usedMaterial?: UsedMaterialRecord
  citedNotes?: Array<{ id: string; title: string; source: 'manual' | 'rag' }>
  citations?: AiCitationItem[]
  toolTraces?: AiToolTraceItem[]
  actionPlan?: AiActionPlan
  applied?: boolean
  replaceConflict?: string | null
  sourceNoteId?: string | null
  createdAt: number
}

/**
 * Selection task prompts contain ONLY the task instruction — the quoted selection
 * text is attached ONCE by assembleAiRequestMessages so it is never duplicated.
 */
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

const SELECTION_REFINEMENTS: Array<{ id: string; label: string; instruction: string }> = [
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

type QuickRecipeCategory = 'all' | 'write' | 'organize' | 'think' | 'diagram' | 'dev'

const QUICK_RECIPE_CATEGORIES: ReadonlyArray<{ id: QuickRecipeCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'write', label: '写作' },
  { id: 'organize', label: '整理' },
  { id: 'think', label: '思考' },
  { id: 'diagram', label: '图表' },
  { id: 'dev', label: '研发' }
]

interface QuickPromptRecipe {
  id: string
  taskKind: Exclude<AiTaskKind, 'chat' | 'selection'>
  category: Exclude<QuickRecipeCategory, 'all'>
  label: string
  subtitle: string
  icon: React.FC<{ className?: string; strokeWidth?: number }>
  requiresNote: boolean
  buildPrompt: (noteTitle: string) => string
}

const CUSTOM_PROMPTS_STORAGE_KEY = 'mv:aiCustomPrompts'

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
    category: 'write',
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
    category: 'organize',
    label: '提炼摘要',
    subtitle: '浓缩核心观点与关键结论',
    icon: FileText,
    requiresNote: true,
    buildPrompt: (title) =>
      `请阅读《${title}》的引用内容，用简洁凝练的中文输出：1）一句话核心主旨；2）3~5 条关键要点（无序列表）。`
  },
  {
    id: 'outline',
    taskKind: 'outline',
    category: 'organize',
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
    category: 'write',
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
    category: 'write',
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
    taskKind: 'tasks',
    category: 'organize',
    label: '提取待办',
    subtitle: '提取可执行任务清单',
    icon: ListChecks,
    requiresNote: true,
    buildPrompt: (title) =>
      `请从《${title}》的引用内容中提取所有具体可落地的行动项，以标准 Markdown 任务清单（- [ ] 事项）格式输出，按优先级排序。`
  },
  {
    id: 'mindmap',
    taskKind: 'mermaid',
    category: 'diagram',
    label: '画思维导图',
    subtitle: '提炼层级结构为可视化导图',
    icon: GitFork,
    requiresNote: true,
    buildPrompt: (title) =>
      `请把《${title}》的引用内容提炼为清晰易读的 Mermaid 思维导图：\n${AI_PROMPTS_ZH['write.mindmap']}`
  },
  {
    id: 'mermaid',
    taskKind: 'mermaid',
    category: 'diagram',
    label: '画流程图',
    subtitle: '生成可渲染的 Mermaid 流程图',
    icon: Workflow,
    requiresNote: true,
    buildPrompt: (title) =>
      `请根据《${title}》的引用内容提炼核心流程或架构关系，输出可直接渲染的标准 \`\`\`mermaid 代码块（优先使用 flowchart LR 或 flowchart TD），并在图下附 2~3 条简明说明。`
  },
  {
    id: 'review',
    taskKind: 'review',
    category: 'think',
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
    category: 'think',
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
    category: 'think',
    label: '提炼知识闪卡',
    subtitle: '生成 Q&A 记忆卡与 2 道自测题',
    icon: Layers,
    requiresNote: true,
    buildPrompt: (title) =>
      `请把《${title}》转化为学习记忆闪卡：\n${AI_PROMPTS_ZH['write.flashcards']}`
  },
  {
    id: 'brainstorm',
    taskKind: 'custom',
    category: 'think',
    label: '头脑风暴',
    subtitle: '发散 8–10 个落地创意与评估',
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
    category: 'write',
    label: '改写分享文案',
    subtitle: '转为公众号/小红书高可读文案',
    icon: Megaphone,
    requiresNote: true,
    buildPrompt: (title) =>
      `请把《${title}》改写为分享文案：\n${AI_PROMPTS_ZH['write.social-post']}`
  },
  {
    id: 'email',
    taskKind: 'custom',
    category: 'write',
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
    category: 'write',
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
    category: 'organize',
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
    category: 'organize',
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
    category: 'organize',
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
    category: 'diagram',
    label: '画时序图',
    subtitle: '梳理多方交互与接口调用顺序',
    icon: Workflow,
    requiresNote: true,
    buildPrompt: (title) =>
      `请将《${title}》中的交互流程转为时序图：\n${AI_PROMPTS_ZH['write.sequence']}`
  },
  {
    id: 'code-explain',
    taskKind: 'review',
    category: 'dev',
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
    category: 'dev',
    label: '自然语言写 SQL',
    subtitle: '生成规范 SQL 与索引建议',
    icon: Database,
    requiresNote: false,
    buildPrompt: (title) =>
      title
        ? `请基于《${title}》的表结构或查询需求编写 SQL：\n${AI_PROMPTS_ZH['write.sql-gen']}`
        : `${AI_PROMPTS_ZH['write.sql-gen']}\n\n需求：`
  }
]

function formatDurationSeconds(ms?: number): string {
  if (!ms || ms <= 0) return ''
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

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
    usage: m.usage,
    selectionText: m.selectionText,
    usedMaterial: m.usedMaterial,
    applied: m.applied,
    sourceNoteId: m.sourceNoteId ?? null,
    createdAt: m.createdAt
  }))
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
  onCreateNoteFromAi,
  onSelectNote,
  onAddTag,
  isWideDrawer = false,
  onToggleDrawerWidth,
  onToast
}) => {
  const confirm = useConfirm()
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null)
  const [threadStripMenu, setThreadStripMenu] = useState<{
    item: AiConversationSummary
    point: { x: number; y: number }
  } | null>(null)
  const [sessionProfileId, setSessionProfileId] = useState<string | null>(null)
  const [sessionModel, setSessionModel] = useState<string | null>(null)
  const [agentModeEnabled, setAgentModeEnabled] = useState(false)
  const [recipeCategory, setRecipeCategory] = useState<QuickRecipeCategory>('all')
  const [personaId, setPersonaId] = useState<string>('general')
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>('auto')
  const [outputStyle, setOutputStyle] = useState<AiOutputStyleId>('balanced')
  const [outputLang, setOutputLang] = useState<AiOutputLangId>('auto')
  const [tempPreset, setTempPreset] = useState<'default' | 'precise' | 'balanced' | 'creative'>('default')
  const [styleMenuOpen, setStyleMenuOpen] = useState(false)
  const [styleMenuAnchor, setStyleMenuAnchor] = useState<HTMLElement | null>(null)
  const [pendingImage, setPendingImage] = useState<{ dataUrl: string; name: string } | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const [slashMenuOpen, setSlashMenuOpen] = useState(false)
  const [slashQuery, setSlashQuery] = useState('')
  const [slashHighlightIdx, setSlashHighlightIdx] = useState(0)
  const [retryModelMenu, setRetryModelMenu] = useState<{ msgId: string; anchor: HTMLElement } | null>(null)
  const [msgMoreMenu, setMsgMoreMenu] = useState<{ msg: UiMessage; anchor: HTMLElement } | null>(null)
  const [moreRecipesOpen, setMoreRecipesOpen] = useState(false)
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
  const [pendingOverLimit, setPendingOverLimit] = useState<{
    promptText: string
    promptLabel: string
    taskKind: AiTaskKind
    info: OverLimitAiMaterial
  } | null>(null)
  const [stagedPluginHandoff, setStagedPluginHandoff] = useState<PluginToAiHandoffPayload | null>(null)
  const [attachHistoryForPlugin, setAttachHistoryForPlugin] = useState(false)
  const lastHandledPluginHandoffIdRef = useRef<string | null>(null)

  // Multi-session local history & Wide Studio Modal state
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [conversationTitle, setConversationTitle] = useState<string>('')
  const [conversationCreatedAt, setConversationCreatedAt] = useState<number>(() => Date.now())
  const [conversationPinned, setConversationPinned] = useState(false)
  const [conversations, setConversations] = useState<AiConversationSummary[]>([])
  const [recentThreads, setRecentThreads] = useState<AiConversationSummary[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyScope, setHistoryScope] = useState<'note' | 'all'>(() => (note?.id ? 'note' : 'all'))
  const [historySearch, setHistorySearch] = useState('')
  const [wideModalOpen, setWideModalOpen] = useState(false)
  const wideStudioPresence = usePresence(wideModalOpen)
  const [wideSidebarOpen, setWideSidebarOpen] = usePref('aiWideSidebarOpen')
  const [editingUserMsgId, setEditingUserMsgId] = useState<string | null>(null)
  const [editingUserDraft, setEditingUserDraft] = useState('')

  // Vault RAG + manual multi-note @references + custom prompts + 1-click message actions
  const [vaultRagEnabled, setVaultRagEnabled] = useStoredBool('mv:ai:vaultRag', false)
  const [referencedNotes, setReferencedNotes] = useState<Array<{ id: string; title: string; contentMd: string }>>([])
  const [refPickerOpen, setRefPickerOpen] = useState(false)
  const [refQuery, setRefQuery] = useState('')
  const [refCandidates, setRefCandidates] = useState<NoteSummary[]>([])
  const [customPrompts, setCustomPrompts] = useState<CustomAiPrompt[]>(() => readCustomAiPrompts())
  const [customOpen, setCustomOpen] = useState(false)
  const [customLabelDraft, setCustomLabelDraft] = useState('')
  const [customInstrDraft, setCustomInstrDraft] = useState('')
  const [convertedReminderIds, setConvertedReminderIds] = useState<Set<string>>(() => new Set())
  const [appliedTagMsgIds, setAppliedTagMsgIds] = useState<Set<string>>(() => new Set())
  const [creatingRemindersForId, setCreatingRemindersForId] = useState<string | null>(null)

  const isIncognitoNote = Boolean(isNoteLocked || note?.isLocked)
  const isPanelVisible = open || wideModalOpen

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
              .filter((n) => !n.isLocked && !n.isDeleted && n.id !== note?.id)
              .slice(0, 12)
          )
        } else if (window.api?.listNotes) {
          const list = await window.api.listNotes({ sortBy: 'updated_at', sortDir: 'desc', limit: 20 })
          if (!active) return
          setRefCandidates(list.filter((n) => !n.isLocked && !n.isDeleted && n.id !== note?.id).slice(0, 12))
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
        if (!full || full.isLocked || full.isDeleted) {
          onToast('无法读取受保护或已删除的笔记', 'info')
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
      let addedCount = 0
      let skippedLocked = 0
      let attachedCurrent = false
      const toAdd: Array<{ id: string; title: string; contentMd: string }> = []

      for (const id of uniqueIds) {
        if (note && id === note.id) {
          if (note.isLocked) {
            skippedLocked++
          } else {
            setIncludeNoteContext(true)
            attachedCurrent = true
          }
          continue
        }
        if (referencedNotes.some((r) => r.id === id) || toAdd.some((r) => r.id === id)) {
          continue
        }
        if (referencedNotes.length + toAdd.length >= 6) break
        try {
          const full = await window.api.getNote(id)
          if (!full || full.isDeleted) continue
          if (full.isLocked) {
            skippedLocked++
            continue
          }
          toAdd.push({
            id: full.id,
            title: full.title || '无标题笔记',
            contentMd: full.contentMd || ''
          })
          addedCount++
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
      if (addedCount > 0) {
        const label =
          addedCount === 1
            ? `已拖入上下文：《${toAdd[0].title}》`
            : `已将 ${addedCount} 篇笔记加入对话上下文`
        onToast(label, 'success')
      } else if (attachedCurrent) {
        onToast(`已关联当前笔记：《${note?.title || '无标题笔记'}》`, 'success')
      } else if (skippedLocked > 0) {
        onToast('受保护笔记不会加入 AI 对话上下文', 'info')
      }
      requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
    },
    [note, onToast, referencedNotes, wideModalOpen]
  )

  const handleAttachImageFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return
      if (!file.type.startsWith('image/')) {
        onToast('仅支持附加图片文件（PNG / JPG / WebP）', 'info')
        return
      }
      if (file.size > 15 * 1024 * 1024) {
        onToast('图片体积不能超过 15 MB', 'info')
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : ''
        if (!dataUrl) return
        setPendingImage({ dataUrl, name: file.name || '粘贴截图.png' })
        onToast('已附加图片，可直接提问识图', 'success')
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

  const handleSaveCustomPrompt = useCallback(() => {
    const label = customLabelDraft.trim()
    const instruction = customInstrDraft.trim()
    if (!label || !instruction) return
    const next: CustomAiPrompt[] = [
      { id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, label: label.slice(0, 20), instruction },
      ...customPrompts
    ].slice(0, 20)
    setCustomPrompts(next)
    writeCustomAiPrompts(next)
    void window.api?.updateAiConfig?.({ customPrompts: next }).catch(() => undefined)
    setCustomLabelDraft('')
    setCustomInstrDraft('')
    onToast(`已保存指令「${label.slice(0, 20)}」`, 'success')
  }, [customInstrDraft, customLabelDraft, customPrompts, onToast])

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
        setRecentThreads(list.slice(0, 8))
      } else {
        const recent = await window.api.listAiConversations({ noteId: null })
        setRecentThreads(recent.slice(0, 8))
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
  const messagesRef = useRef<UiMessage[]>(messages)
  messagesRef.current = messages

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
      const id = convMeta?.id ?? activeConversationId ?? `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const title =
        (convMeta?.title ?? conversationTitle).trim() ||
        deriveConversationTitle(firstUser?.content ?? '', '新对话')
      const record: AiConversationRecord = {
        id,
        title,
        noteId: convMeta ? convMeta.noteId : note?.id ?? null,
        noteTitle: convMeta ? convMeta.noteTitle : note?.title?.trim() || null,
        pinned: convMeta ? convMeta.pinned : conversationPinned,
        model: sessionModel || aiConfig?.model || undefined,
        profileId: sessionProfileId || aiConfig?.activeProfileId || undefined,
        createdAt: convMeta ? convMeta.createdAt : conversationCreatedAt,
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
      activeConversationId,
      aiConfig?.activeProfileId,
      aiConfig?.model,
      conversationCreatedAt,
      conversationPinned,
      conversationTitle,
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

  // Load AI config & subscribe to updates + stream chunks (including reasoning, tool traces, action plans & usage)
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

    const unsubStream = window.api.onAiStreamEvent((ev: AiStreamEvent) => {
      if (ev.requestId !== activeReqIdRef.current) return
      const targetMsgId = activeAssistantIdRef.current
      if (!targetMsgId) return

      if (ev.type === 'reasoning' && ev.reasoningDelta) {
        if (bufferedTargetId && bufferedTargetId !== targetMsgId) {
          resetBufferedDelta()
        }
        if (!thinkingStartedAtRef.current.has(targetMsgId)) {
          thinkingStartedAtRef.current.set(targetMsgId, Date.now())
        }
        bufferedTargetId = targetMsgId
        bufferedReasoning += ev.reasoningDelta
        if (deltaRafId === null) {
          deltaRafId = requestAnimationFrame(flushDelta)
        }
      } else if (ev.type === 'delta' && ev.delta) {
        if (bufferedTargetId && bufferedTargetId !== targetMsgId) {
          resetBufferedDelta()
        }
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
        if (deltaRafId === null) {
          deltaRafId = requestAnimationFrame(flushDelta)
        }
      } else if (ev.type === 'tool-trace' && ev.toolTrace) {
        flushDelta()
        const trace = ev.toolTrace
        const next = messagesRef.current.map((m) =>
          m.id === targetMsgId
            ? { ...m, toolTraces: [...(m.toolTraces ?? []), trace] }
            : m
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
        const next = messagesRef.current.map((m) =>
          m.id === targetMsgId
            ? {
                ...m,
                content: ev.fullText && !m.content ? ev.fullText : m.content,
                reasoning: ev.fullReasoning && !m.reasoning ? ev.fullReasoning : m.reasoning,
                elapsedMs: ev.elapsedMs ?? m.elapsedMs,
                thinkingMs: m.thinkingMs ?? leftoverThinkMs,
                usage: ev.usage ?? m.usage,
                streaming: false
              }
            : m
        )
        const snapshot = next.length > 60 ? next.slice(-60) : next
        messagesRef.current = snapshot
        setMessages(snapshot)
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
        if (snapshot.length > 0) {
          void persistRef.current(snapshot)
        }
      } else if (ev.type === 'error') {
        flushDelta()
        const next = messagesRef.current.map((m) =>
          m.id === targetMsgId
            ? {
                ...m,
                content: m.content
                  ? `${m.content}\n\n> ${ev.error || '生成已中断'}`
                  : ev.error || '调用 AI 失败，请检查模型配置',
                elapsedMs: ev.elapsedMs ?? m.elapsedMs,
                streaming: false,
                error: !m.content
              }
            : m
        )
        messagesRef.current = next
        setMessages(next)
        activeReqIdRef.current = null
        activeAssistantIdRef.current = null
        setStreamingReqId(null)
      }
    })

    return () => {
      if (deltaRafId !== null) cancelAnimationFrame(deltaRafId)
      bufferedDelta = ''
      bufferedReasoning = ''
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
    if (!isNearBottomRef.current) return
    snapStreamToBottom(false)
  }, [isNearBottomRef, messages.length, snapStreamToBottom, wideModalOpen])

  useEffect(() => {
    for (const el of [inputRef.current, wideInputRef.current]) {
      if (!el) continue
      el.style.height = 'auto'
      el.style.height = `${Math.max(44, Math.min(el.scrollHeight, 132))}px`
    }
  }, [input, wideModalOpen])

  const activeSelection = useMemo(
    () =>
      !isNoteLocked && selectionRequest && note && selectionRequest.noteId === note.id
        ? selectionRequest
        : null,
    [isNoteLocked, note, selectionRequest]
  )

  const previewForTask = useCallback((taskKind: AiTaskKind) => aiConfig && resolvePanelRoute(aiConfig, {
    taskKind,
    hasImage: Boolean(pendingImage),
    agentMode: agentModeEnabled,
    useKnowledge: vaultRagEnabled,
    profileId: sessionProfileId ?? undefined,
    model: sessionModel ?? undefined
  }), [aiConfig, pendingImage, agentModeEnabled, vaultRagEnabled, sessionProfileId, sessionModel])
  const previewRoute = useMemo(() => previewForTask(activeSelection ? 'selection' : 'chat'), [previewForTask, activeSelection])
  const isConfigured = Boolean(previewRoute?.configured)
  const endpointBadge = previewRoute?.badge ?? formatAiEndpointBadge(undefined)

  const handleStop = useCallback(() => {
    const reqId = activeReqIdRef.current
    if (!reqId) return
    void window.api.abortAiChat(reqId)
  }, [])

  const handleSwitchProfileModel = useCallback(
    async (profileId: string, model?: string) => {
      const prof = aiConfig?.profiles?.find((p) => p.id === profileId)
      const chosenModel = model?.trim() || prof?.model || ''
      setSessionProfileId(profileId)
      setSessionModel(chosenModel || null)
      onToast(`当前会话已切换模型：${chosenModel || prof?.name || profileId}`, 'success')
    },
    [aiConfig?.profiles, onToast]
  )

  const handleSetDefaultProfileModel = useCallback(
    async (profileId: string, model?: string) => {
      if (!window.api?.setActiveAiProfile) return
      try {
        const updated = await window.api.setActiveAiProfile({ profileId, model })
        setAiConfig(updated)
        setSessionProfileId(null)
        setSessionModel(null)
        onToast(`已将 ${updated.model || updated.provider} 设为全局默认模型`, 'success')
      } catch (err) {
        onToast(`设为默认失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    },
    [onToast]
  )

  // Debounced pre-send disclosure preview (200ms debounce, completely idle when panel is hidden)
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
      if (previewRoute?.request.enableTools) extras.push('助手操作')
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
        forceKb?: boolean
        imageDataUrl?: string
        capabilityId?: string
        profileIdOverride?: string
        modelOverride?: string
      }
    ) => {
      const effectiveImageDataUrl = options?.imageDataUrl ?? (options?.materialOverride ? undefined : pendingImage?.dataUrl)
      const trimmed =
        promptText.trim() || (effectiveImageDataUrl ? '请仔细分析这张图片的核心内容与关键信息。' : '')
      if (!trimmed || activeReqIdRef.current) return

      if (
        !options?.materialOverride &&
        isNoteLocked &&
        (includeNoteContext || options?.selectionOverride || activeSelection)
      ) {
        onToast('当前笔记已锁定，请先解锁后再读取正文', 'info')
        return
      }

      const taskKind: AiTaskKind =
        options?.taskKind ?? (options?.selectionOverride || activeSelection ? 'selection' : 'chat')
      const useKbRetrieval = !options?.materialOverride && Boolean(options?.forceKb || vaultRagEnabled)
      const route = aiConfig && resolvePanelRoute(aiConfig, {
        taskKind,
        capabilityId: options?.capabilityId,
        hasImage: Boolean(effectiveImageDataUrl),
        agentMode: agentModeEnabled,
        useKnowledge: useKbRetrieval,
        profileId: options?.profileIdOverride ?? sessionProfileId ?? undefined,
        model: options?.modelOverride ?? (options?.profileIdOverride ? undefined : sessionModel ?? undefined)
      })
      if (!route?.configured) {
        onToast('请先配置 AI 接口与密钥（支持 DeepSeek、Claude、Gemini、OpenAI 或本地 Ollama）', 'info')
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
            scopeChoice: options?.scopeOverride ?? (taskKind === 'continue' ? 'cursor-before' : noteScope),
            segmentIndex: options?.segmentIndex,
            maxChars: Math.max(MAX_NOTE_CONTEXT_CHARS, dynamicBudget)
          })

      if (materialRes.status === 'no-material') {
        if (referencedNotes.length === 0 && !useKbRetrieval && !effectiveImageDataUrl) {
          setMaterialNotice(materialRes.reason)
          onToast(materialRes.reason, 'info')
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

      // Single-IPC Hybrid / FTS Knowledge Retrieval + manual @references (strictly skipping locked notes)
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
            // graceful fallback to no KB material
          }
        } else if (useKbRetrieval && window.api?.searchNotes && window.api?.getNote) {
          const keywords = extractVaultRagKeywords(trimmed)
          if (keywords) {
            try {
              const hits = await window.api.searchNotes(keywords)
              const topHits = hits
                .map((h) => h.note)
                .filter((n) => !n.isLocked && !n.isDeleted && !seenIds.has(n.id))
                .slice(0, 3)
              for (const hit of topHits) {
                try {
                  const full = await window.api.getNote(hit.id)
                  if (full && !full.isLocked && !full.isDeleted && full.contentMd.trim()) {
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
        kbMaterialBlock || (manualOnlyRefs.length === 0 ? buildVaultKnowledgeMaterial(collectedVaultRefs).text : '')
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
        [baseReady.truncatedNote, manualMat.truncatedNote, kbTruncatedNote].filter(Boolean).join('；') || undefined
      const citedNotes =
        collectedVaultRefs.length > 0
          ? collectedVaultRefs.map((r) => ({ id: r.id, title: r.title, source: r.source }))
          : undefined

      if (materialRes.status === 'no-material' && !combinedText && !effectiveImageDataUrl) {
        setMaterialNotice(materialRes.reason)
        onToast(materialRes.reason, 'info')
        return
      }

      setMaterialNotice(null)
      setPendingOverLimit(null)
      setEditingUserMsgId(null)

      const now = Date.now()
      const reqId = `ai-${now}-${Math.random().toString(36).slice(2, 7)}`
      const userMsgId = `${reqId}-u`
      const assistantMsgId = `${reqId}-a`

      const baseMessages = options?.historySlice ?? messages
      if (baseMessages.length === 0 && !activeConversationId) {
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

      const activePersona = AI_PERSONAS_ZH.find((p) => p.id === personaId)
      const activeStyle = AI_OUTPUT_STYLES_ZH.find((s) => s.id === outputStyle)
      const activeLang = AI_OUTPUT_LANGS_ZH.find((l) => l.id === outputLang)
      const systemAddons = [
        activePersona?.systemAddon,
        activeStyle?.systemAddon,
        activeLang?.systemAddon
      ].filter((s): s is string => Boolean(s && s.trim()))
      if (systemAddons.length > 0) {
        const addonBlock = systemAddons.join('\n\n')
        const sysIdx = assembledPayload.findIndex((m) => m.role === 'system')
        if (sysIdx >= 0 && typeof assembledPayload[sysIdx].content === 'string') {
          assembledPayload = assembledPayload.map((m, idx) =>
            idx === sysIdx ? { ...m, content: `${m.content}\n\n${addonBlock}` } : m
          )
        } else {
          assembledPayload = [{ role: 'system', content: addonBlock }, ...assembledPayload]
        }
      }

      let visionDisclosure = ''
      if (effectiveImageDataUrl) {
        try {
          const prepared = await aiClient.prepareVisionImagePart(effectiveImageDataUrl)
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
        sourceLabel: options?.materialOverride?.displaySourceLabel ?? (visionDisclosure ? `${combinedSourceLabel} · ${visionDisclosure}` : combinedSourceLabel),
        scopeLabel: combinedScopeLabel,
        charCount: combinedText.length,
        endpointLabel: route.badge.label,
        excerpt: combinedText,
        historyCount: Math.min(10, historyForModel.length),
        truncatedNote: combinedTruncatedNote
      }

      isNearBottomRef.current = true
      setMessages([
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
      ])
      setInput('')
      if (!options?.imageDataUrl && effectiveImageDataUrl) setPendingImage(null)
      setSlashMenuOpen(false)
      activeReqIdRef.current = reqId
      activeAssistantIdRef.current = assistantMsgId
      setStreamingReqId(reqId)

      const sessionTempOverride =
        tempPreset === 'precise'
          ? 0.2
          : tempPreset === 'balanced'
            ? 0.7
            : tempPreset === 'creative'
              ? 1.0
              : undefined
      try {
        const starter = window.api.runAiStream ?? window.api.streamAiChat
        await starter({
          requestId: reqId,
          messages: assembledPayload,
          ...route.request,
          temperature: sessionTempOverride,
          reasoningEffort,
          surface: 'panel'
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
      outputLang,
      outputStyle,
      pendingImage,
      personaId,
      reasoningEffort,
      referencedNotes,
      sessionModel,
      sessionProfileId,
      tempPreset,
      vaultRagEnabled
    ]
  )

  // Handle external prompts handed off from Home, QuickSearch, Daily Hub, Vision, or Inline AI bar
  const lastExternalReqIdRef = useRef(0)
  useEffect(() => {
    if (!externalPromptRequest || externalPromptRequest.id === lastExternalReqIdRef.current) return
    lastExternalReqIdRef.current = externalPromptRequest.id
    onClearExternalPromptRequest?.()
    if (externalPromptRequest.initialAssistantReply) {
      const now = Date.now()
      setMessages((prev) => [
        ...prev,
        {
          id: `ext-u-${now}`,
          role: 'user',
          content: externalPromptRequest.label || externalPromptRequest.prompt,
          rawPrompt: externalPromptRequest.prompt,
          sourceNoteId: note?.id ?? null,
          createdAt: now
        },
        {
          id: `ext-a-${now}`,
          role: 'assistant',
          content: externalPromptRequest.initialAssistantReply!,
          rawPrompt: externalPromptRequest.prompt,
          model: sessionModel || aiConfig?.model || undefined,
          sourceNoteId: note?.id ?? null,
          createdAt: now + 1
        }
      ])
      return
    }
    if (externalPromptRequest.enableKb) {
      setVaultRagEnabled(true)
    }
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

  // React to incoming editor selection AI action (once AI config is loaded)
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
    (msg: UiMessage, refinement: { label: string; instruction: string }) => {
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
      const next = messages.filter((m) => m.id !== msgId)
      setMessages(next)
      if (activeConversationId) {
        if (next.length === 0) {
          void window.api.deleteAiConversation(activeConversationId).then(() => {
            setActiveConversationId(null)
            void refreshConversations()
          })
        } else {
          void persistCurrentConversation(next)
        }
      }
    },
    [activeConversationId, messages, persistCurrentConversation, refreshConversations]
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
          taskKind: recipe.taskKind,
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
        ;(wideModalOpen ? wideInputRef.current : inputRef.current)?.focus()
        return
      }
      void sendPrompt(prompt, {
        promptLabel: `${recipe.label} · 《${note?.title || '当前笔记'}》`,
        taskKind: recipe.taskKind
      })
    },
    [activeSelection, includeNoteContext, isNoteLocked, note, onToast, sendPrompt, wideModalOpen]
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
    clearBufferedDeltaRef.current()
    if (activeReqIdRef.current) handleStop()
    setMessages([])
    setActiveConversationId(null)
    setConversationTitle('')
    setConversationPinned(false)
    setConversationCreatedAt(Date.now())
    setPendingOverLimit(null)
    setMaterialNotice(null)
    setEditingUserMsgId(null)
    setHistoryOpen(false)
    requestAnimationFrame(() => (wideModalOpen ? wideInputRef.current : inputRef.current)?.focus())
  }, [handleStop, wideModalOpen])

  const handleSelectConversation = useCallback(
    async (id: string) => {
      if (activeReqIdRef.current) handleStop()
      try {
        const record = await window.api.getAiConversation(id)
        if (!record) return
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
            onToast('该历史对话原模型档案已删除，已回落至默认模型', 'info')
          }
        } else {
          setSessionProfileId(null)
          setSessionModel(record.model ?? null)
        }
        setMessages(fromStoredMessages(record.messages))
        setPendingOverLimit(null)
        setMaterialNotice(null)
        setEditingUserMsgId(null)
        setHistoryOpen(false)
        isNearBottomRef.current = true
      } catch {
        onToast('加载历史对话失败', 'error')
      }
    },
    [aiConfig?.profiles, handleStop, onToast]
  )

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
        await window.api.deleteAiConversation(id)
        if (id === activeConversationId) {
          setMessages([])
          setActiveConversationId(null)
          setConversationTitle('')
          setConversationPinned(false)
        }
        await refreshConversations()
        onToast('已删除对话', 'info')
      } catch {
        onToast('删除失败', 'error')
      }
    },
    [activeConversationId, onToast, refreshConversations]
  )

  const formatRecordAsMarkdown = (rec: AiConversationRecord): string => {
    const header = `# ${rec.title || 'AI 对话'}`
    const sections = rec.messages.map(
      (m) => `## ${m.role === 'user' ? '提问' : '回复'}\n\n${m.content}`
    )
    return `${header}\n\n${sections.join('\n\n---\n\n')}\n`
  }

  const handleExportConversationById = useCallback(
    async (id: string) => {
      try {
        const rec = await window.api.getAiConversation(id)
        if (!rec) {
          onToast('未找到对话内容', 'error')
          return
        }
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
        onToast('已导出对话 Markdown', 'success')
      } catch {
        onToast('导出对话失败', 'error')
      }
    },
    [onToast]
  )

  const handleSaveConversationAsNoteById = useCallback(
    async (id: string) => {
      try {
        const rec = await window.api.getAiConversation(id)
        if (!rec) {
          onToast('未找到对话内容', 'error')
          return
        }
        await onCreateNoteFromAi(rec.title || 'AI 对话记录', formatRecordAsMarkdown(rec))
        onToast('已另存为新笔记', 'success')
      } catch {
        onToast('另存为笔记失败', 'error')
      }
    },
    [onCreateNoteFromAi, onToast]
  )

  const handleClearFilteredConversations = useCallback(async () => {
    const targetNoteId = historyScope === 'note' ? (note?.id ?? null) : undefined
    const ok = await confirm({
      title: historyScope === 'note' ? '清空当前笔记的全部对话？' : '清空全部历史 AI 对话？',
      message: '将移除列表中的所有本地 AI 对话记录（不会改动笔记正文），且无法恢复。',
      confirmText: '确认清空',
      cancelText: '取消',
      destructive: true
    })
    if (!ok) return
    try {
      await window.api.clearAiConversations?.(targetNoteId)
      if (!targetNoteId || conversations.some((c) => c.id === activeConversationId)) {
        setMessages([])
        setActiveConversationId(null)
        setConversationTitle('')
        setConversationPinned(false)
      }
      await refreshConversations()
      onToast('已清空对话记录', 'success')
    } catch {
      onToast('清空对话失败', 'error')
    }
  }, [activeConversationId, confirm, conversations, historyScope, note?.id, onToast, refreshConversations])

  const handleCopy = async (id: string, text: string) => {
    try {
      const ok = await copyTextToClipboard(text)
      if (!ok) {
        onToast('复制失败', 'error')
        return
      }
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
      const next = messages.map((m) =>
        m.id === msg.id ? { ...m, applied: true, replaceConflict: null } : m
      )
      setMessages(next)
      if (activeConversationId) void persistCurrentConversation(next)
      return
    }
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, replaceConflict: outcome.message } : m))
    )
  }

  const handleConvertTasksToReminders = async (msgId: string, tasks: readonly string[]) => {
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
        onToast(`已转为 ${created} 条待办提醒`, 'success')
      }
    } catch {
      onToast(created > 0 ? `已创建 ${created} 条提醒，部分条目失败` : '创建提醒失败', 'error')
    } finally {
      setCreatingRemindersForId(null)
    }
  }

  const handleApplySuggestedTags = (msgId: string, tags: readonly string[]) => {
    if (!onAddTag || !canInsert || !tags.length || appliedTagMsgIds.has(msgId)) return
    const existing = new Set((note?.tags ?? []).map((t) => t.name.toLowerCase()))
    const toAdd = tags.filter((tag) => !existing.has(tag.toLowerCase()))
    if (toAdd.length === 0) {
      setAppliedTagMsgIds((prev) => new Set(prev).add(msgId))
      onToast('推荐标签均已存在', 'info')
      return
    }
    for (const tag of toAdd) {
      onAddTag(tag)
    }
    setAppliedTagMsgIds((prev) => new Set(prev).add(msgId))
    onToast(`已添加 ${toAdd.length} 个标签`, 'success')
  }

  const handleRunCustomPrompt = (prompt: CustomAiPrompt) => {
    if (isNoteLocked) {
      onToast('当前笔记已锁定，请先解锁后再操作', 'info')
      return
    }
    void sendPrompt(prompt.instruction, {
      promptLabel: prompt.label,
      taskKind: 'custom'
    })
  }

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

  const handleAiCopySuccess = useCallback(
    (msg: string) => onToast(msg, 'success'),
    [onToast]
  )

  const handleOpenHtmlAsOfflinePlugin = useCallback((html: string) => {
    void window.api?.openPluginWindow?.('center', {
      initialText: `__ai_builder_html__:${html}`
    })
  }, [])

  const renderContextAndAlerts = () => (
    <>
      {/* Only render compact alert strips when strictly relevant — zero cluttered top button rows */}
      {isNoteLocked && (
        <div className="px-3.5 py-2 border-b border-separator/70 bg-warning-soft/50 flex items-center gap-2 text-caption text-warning shrink-0">
          <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
          <span>当前笔记已加锁，已停止生成并清除相关材料</span>
        </div>
      )}

      {!isNoteLocked && activeSelection && (
        <div className="px-3.5 py-2 border-b border-separator/70 bg-accent-soft/60 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-1.5 text-caption">
            <Quote className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />
            <span className="text-primary font-medium shrink-0">
              已选中 {activeSelection.text.length} 字
            </span>
            <span className="text-secondary truncate">
              · {activeSelection.text.replace(/\s+/g, ' ').slice(0, 32)}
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
      )}

      {!isNoteLocked && !activeSelection && isContextTruncated && (
        <div className="px-3.5 py-1.5 border-b border-hairline bg-warning-soft/30 text-caption text-warning shrink-0">
          全文共 {noteBodyLength.toLocaleString()} 字（超 {MAX_NOTE_CONTEXT_CHARS.toLocaleString()} 字），可点击输入框内「全文」切为「当前节」
        </div>
      )}

      {/* Staged External Plugin Material Card */}
      {stagedPluginHandoff && (() => {
        const stagedMaterial = buildPluginHandoffAiMaterial(stagedPluginHandoff)
        const cap = getPluginHandoffCapability(stagedPluginHandoff.taskPreset)
        const pluginRoute = aiConfig && resolvePanelRoute(aiConfig, {
          taskKind: cap.legacyTaskKind ?? 'summary',
          capabilityId: cap.id,
          hasImage: false,
          agentMode: agentModeEnabled,
          useKnowledge: false,
          profileId: sessionProfileId ?? undefined,
          model: sessionModel ?? undefined
        })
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
                  {pluginRoute?.badge.label ?? endpointBadge.label}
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
                <span>
                  附带当前对话历史（最近 {Math.min(10, messages.filter((m) => !m.error && m.content.trim()).length)} 条）；默认独立对话
                </span>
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

      {/* Over-limit explicit choice bar */}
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
    </>
  )

  const renderConversationStream = (isWide: boolean) => (
    <div
      ref={isWide ? wideScrollRef : scrollRef}
      onScroll={handleStreamScroll}
      className={`flex-1 min-h-0 overflow-y-auto mv-thin-scroll mv-ai-scroll-pane ${
        isWide ? 'px-6 py-5' : 'px-4 py-4'
      }`}
    >
      <div
        ref={isWide ? wideStreamContentRef : streamContentRef}
        className={isWide ? 'max-w-3xl mx-auto space-y-6 min-h-full flex flex-col' : 'space-y-5 min-h-full flex flex-col'}
      >
        {messages.length === 0 ? (
          isConfigured ? (
            <div className={`${isWide ? 'my-auto py-6 max-w-2xl mx-auto w-full space-y-5' : 'pt-4 pb-2 space-y-4'} mv-view-enter`}>
              <div className="text-center space-y-1.5 px-2">
                <div className="w-9 h-9 mx-auto rounded-xl border border-hairline bg-subtle/60 flex items-center justify-center">
                  <Sparkles className="w-4 h-4 text-primary" strokeWidth={1.75} />
                </div>
                <div className="text-callout font-semibold tracking-[-0.01em] text-primary pt-0.5">
                  有什么可以帮你？
                </div>
                <p className="text-caption text-tertiary leading-relaxed">
                  拖入笔记、粘贴截图，或输入 / 指令 · @ 引用
                </p>
              </div>

              {/* 2×2 tactile quick-action card grid */}
              <div className="space-y-2">
                <div className={`grid grid-cols-2 ${isWide ? 'gap-2.5' : 'gap-2'}`}>
                  {QUICK_RECIPES.filter((r) =>
                    ['polish', 'summary', 'mermaid', 'tasks'].includes(r.id)
                  ).map((recipe) => {
                    const Icon = recipe.icon
                    return (
                      <button
                        key={recipe.id}
                        type="button"
                        data-composite-row
                        disabled={isNoteLocked}
                        title={previewForTask(recipe.taskKind)?.badge.label}
                        onClick={() => handleRecipeClick(recipe)}
                        className="group mv-codex-starter rounded-xl p-2.5 text-left flex flex-col gap-1.5 min-w-0 disabled:opacity-50"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="w-6 h-6 rounded-lg bg-subtle/80 border border-hairline flex items-center justify-center shrink-0">
                            <Icon className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />
                          </span>
                          <ArrowUpRight
                            className="hidden group-hover:block w-3 h-3 text-tertiary shrink-0"
                            strokeWidth={1.75}
                          />
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-caption font-semibold text-primary truncate leading-tight">
                            {recipe.label}
                          </div>
                          <div className="text-micro text-tertiary truncate">
                            {recipe.subtitle}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
                <div className="flex justify-center pt-0.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="plain"
                    onClick={() => setMoreRecipesOpen((v) => !v)}
                    icon={
                      moreRecipesOpen ? (
                        <ChevronUp className="w-3 h-3" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="w-3 h-3" strokeWidth={1.75} />
                      )
                    }
                  >
                    {moreRecipesOpen ? '收起技能' : '更多写作技能'}
                  </Button>
                </div>
              </div>

              {moreRecipesOpen && (
                <div className="space-y-2.5 pt-2 border-t border-hairline">
                  <div className="flex items-center gap-1 flex-wrap">
                    {QUICK_RECIPE_CATEGORIES.map((cat) => (
                      <FilterChip
                        key={cat.id}
                        type="button"
                        active={recipeCategory === cat.id}
                        onClick={() => setRecipeCategory(cat.id)}
                      >
                        {cat.label}
                      </FilterChip>
                    ))}
                  </div>
                  <div className={`grid gap-1.5 ${isWide ? 'grid-cols-3' : 'grid-cols-2'}`}>
                    {(recipeCategory === 'all'
                      ? QUICK_RECIPES
                      : QUICK_RECIPES.filter((r) => r.category === recipeCategory)
                    ).map((recipe) => {
                      const Icon = recipe.icon
                      return (
                        <Button
                          key={recipe.id}
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={isNoteLocked}
                          title={previewForTask(recipe.taskKind)?.badge.label}
                          onClick={() => handleRecipeClick(recipe)}
                          className="justify-start h-8 px-2.5 bg-window"
                          icon={<Icon className="w-3.5 h-3.5 text-secondary shrink-0" strokeWidth={1.75} />}
                        >
                          <span className="truncate">{recipe.label}</span>
                        </Button>
                      )
                    })}
                  </div>

                  {/* Reusable Custom AI Prompts tucked neatly inside expanded drawer */}
                  <div className="pt-1 space-y-2">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-caption font-medium text-tertiary">我的自定义指令</span>
                      <Button
                        type="button"
                        size="xs"
                        variant="plain"
                        icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
                        onClick={() => setCustomOpen((v) => !v)}
                      >
                        {customOpen ? '收起' : '新建'}
                      </Button>
                    </div>

                {customOpen && (
                  <div className="p-2.5 rounded-xl bg-window border border-separator space-y-2">
                    <div className="flex flex-wrap items-center gap-1 text-caption text-tertiary">
                      <span>模板：</span>
                      {DEFAULT_CUSTOM_AI_PROMPT_TEMPLATES.map((tpl) => (
                        <Button
                          key={tpl.label}
                          type="button"
                          size="xs"
                          variant="plain"
                          onClick={() => {
                            setCustomLabelDraft(tpl.label)
                            setCustomInstrDraft(tpl.instruction)
                          }}
                        >
                          {tpl.label}
                        </Button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={customLabelDraft}
                      onChange={(e) => setCustomLabelDraft(e.target.value)}
                      placeholder="指令名称"
                      maxLength={20}
                      className="w-full h-7 px-2 rounded-md border border-separator bg-list/50 text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent"
                    />
                    <textarea
                      rows={2}
                      value={customInstrDraft}
                      onChange={(e) => setCustomInstrDraft(e.target.value)}
                      placeholder="输入常用指令内容…"
                      className="w-full px-2 py-1.5 rounded-md border border-separator bg-list/50 text-caption text-primary placeholder:text-tertiary focus:outline-none focus:border-accent resize-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button size="xs" variant="plain" type="button" onClick={() => setCustomOpen(false)}>
                        取消
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        type="button"
                        disabled={!customLabelDraft.trim() || !customInstrDraft.trim()}
                        onClick={handleSaveCustomPrompt}
                      >
                        保存指令
                      </Button>
                    </div>
                  </div>
                )}

                {customPrompts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {customPrompts.map((cp) => (
                      <span
                        key={cp.id}
                        className="inline-flex items-center rounded-full border border-separator bg-window pl-2.5 pr-1 py-0.5 text-caption text-primary hover:border-accent/50"
                      >
                        <button
                          type="button"
                          disabled={isNoteLocked}
                          onClick={() => handleRunCustomPrompt(cp)}
                          title={cp.instruction}
                          className="truncate max-w-[140px] hover:text-accent disabled:opacity-50"
                        >
                          {cp.label}
                        </button>
                        <button
                          type="button"
                          aria-label={`删除指令「${cp.label}」`}
                          onClick={() => handleDeleteCustomPrompt(cp.id)}
                          className="ml-1 p-0.5 text-tertiary hover:text-danger"
                        >
                          <X className="w-3 h-3" strokeWidth={2} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                  </div>
                </div>
              )}

              {!isWide && recentThreads.length > 0 && (
                <div className="pt-3 border-t border-hairline space-y-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-micro font-medium text-tertiary">最近对话</span>
                    <Button
                      type="button"
                      size="xs"
                      variant="plain"
                      onClick={() => {
                        setHistoryOpen(true)
                        void refreshConversations()
                      }}
                    >
                      全部 ({conversations.length || recentThreads.length})
                    </Button>
                  </div>
                  <div className="space-y-0.5">
                    {recentThreads.slice(0, 4).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        data-composite-row
                        onClick={() => void handleSelectConversation(item.id)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setThreadStripMenu({ item, point: { x: e.clientX, y: e.clientY } })
                        }}
                        title={`${item.title} · ${item.messageCount} 条（右键更多操作）`}
                        className="group w-full h-8 px-2 rounded-lg hover:bg-subtle/70 flex items-center justify-between gap-2 text-left transition-colors"
                      >
                        <span className="min-w-0 flex-1 truncate text-caption text-secondary group-hover:text-primary">
                          {item.title}
                        </span>
                        <span className="shrink-0 text-micro text-tertiary tabular-nums">
                          {formatCompactRelativeTime(item.updatedAt)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-4 rounded-xl mv-satin-card space-y-2.5 text-footnote text-secondary">
              <div className="flex items-center gap-2 text-primary font-semibold">
                <Sparkles className="w-4 h-4 text-accent" strokeWidth={1.75} />
                <span>配置模型即可开启 AI 写作工作室</span>
              </div>
              <p className="text-caption leading-relaxed text-secondary">
                支持 DeepSeek、OpenAI、Claude、Gemini、通义千问、Kimi 及本地离线 Ollama；支持多模型档案并存与一键切换。
              </p>
              <Button type="button" variant="primary" size="sm" onClick={onOpenSettings}>
                前往配置 AI 模型
              </Button>
            </div>
          )
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              const isEditing = editingUserMsgId === msg.id
              return (
                <div key={msg.id} className="group flex flex-col items-end gap-1 mv-note-enter">
                  {isEditing ? (
                    <div className="w-full max-w-[92%] rounded-xl bg-window border border-accent p-2.5 space-y-2 shadow-xs">
                      <textarea
                        autoFocus
                        rows={3}
                        value={editingUserDraft}
                        onChange={(e) => setEditingUserDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation()
                            setEditingUserMsgId(null)
                          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault()
                            handleCommitUserEdit(msg.id)
                          }
                        }}
                        className="w-full resize-none bg-transparent text-footnote text-primary focus:outline-none leading-relaxed select-text"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="plain"
                          onClick={() => setEditingUserMsgId(null)}
                        >
                          取消
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="primary"
                          disabled={!editingUserDraft.trim() || Boolean(streamingReqId)}
                          onClick={() => handleCommitUserEdit(msg.id)}
                        >
                          重新发送
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="max-w-[88%] px-3.5 py-2 rounded-xl rounded-br-sm border border-hairline bg-subtle/80 shadow-xs text-body text-primary leading-relaxed whitespace-pre-wrap break-words select-text">
                        {msg.content}
                      </div>
                      {!streamingReqId && (
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-[opacity]">
                          <IconButton
                            size="xs"
                            label="编辑并重新发送"
                            onClick={() => {
                              setEditingUserMsgId(msg.id)
                              setEditingUserDraft(msg.rawPrompt || msg.content)
                            }}
                          >
                            <Pencil className="w-3 h-3" strokeWidth={1.75} />
                          </IconButton>
                          <IconButton
                            size="xs"
                            label="复制提问"
                            onClick={() => void handleCopy(msg.id, msg.content)}
                          >
                            <Copy className="w-3 h-3" strokeWidth={1.75} />
                          </IconButton>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )
            }

            const matOpen = expandedMaterialIds.has(msg.id)
            const diffOpen = expandedDiffIds.has(msg.id)
            const durationStr = formatDurationSeconds(msg.elapsedMs)
            const metricLabel = [
              durationStr,
              msg.usage?.totalTokens
                ? `${msg.usage.totalTokens.toLocaleString()} tok`
                : !msg.streaming && msg.content.trim()
                  ? `${msg.content.trim().length.toLocaleString()} 字`
                  : ''
            ]
              .filter(Boolean)
              .join(' · ')

            return (
              <div key={msg.id} className="group space-y-2 mv-note-enter">
                <div className="flex items-center justify-between gap-2 min-w-0 text-micro text-tertiary">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {msg.streaming ? (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-tertiary/50 shrink-0"
                      />
                    )}
                    <span className="min-w-0 truncate font-medium text-secondary">
                      {msg.model || aiConfig?.model || 'AI 助手'}
                    </span>
                    {metricLabel && (
                      <span className="font-mono text-tertiary tabular-nums shrink-0">· {metricLabel}</span>
                    )}
                  </div>
                  {msg.usedMaterial && (
                    <button
                      type="button"
                      aria-expanded={matOpen}
                      onClick={() =>
                        setExpandedMaterialIds((prev) => {
                          const next = new Set(prev)
                          if (next.has(msg.id)) next.delete(msg.id)
                          else next.add(msg.id)
                          return next
                        })
                      }
                      className="inline-flex items-center gap-0.5 text-micro text-tertiary hover:text-primary shrink-0 transition-colors"
                    >
                      <span>所用材料 ({msg.usedMaterial.charCount} 字)</span>
                      <ChevronRight
                        className="mv-chevron w-3 h-3"
                        data-open={matOpen ? 'true' : undefined}
                        strokeWidth={1.75}
                      />
                    </button>
                  )}
                </div>

                {msg.citedNotes && msg.citedNotes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 text-caption">
                    <span className="text-tertiary">参考：</span>
                    {msg.citedNotes.map((c) => (
                      <FilterChip
                        key={c.id}
                        type="button"
                        onClick={() => onSelectNote?.(c.id)}
                        className="max-w-[180px]"
                        title={`${c.source === 'rag' ? '知识库检索' : '手动引用'} · 点击打开《${c.title}》`}
                      >
                        <BookOpen className="w-2.5 h-2.5 shrink-0 text-accent" strokeWidth={2} />
                        <span className="truncate">{c.title}</span>
                      </FilterChip>
                    ))}
                  </div>
                )}

                {msg.usedMaterial && (
                  <div className="mv-accordion" data-open={matOpen ? 'true' : 'false'}>
                    <div className="mv-accordion-inner">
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
                    </div>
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
                    {msg.toolTraces && msg.toolTraces.length > 0 && (() => {
                      const traceOpen = expandedTraceIds.has(msg.id)
                      return (
                        <div className="mb-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTraceIds((prev) => {
                                const next = new Set(prev)
                                if (next.has(msg.id)) next.delete(msg.id)
                                else next.add(msg.id)
                                return next
                              })
                            }
                            aria-expanded={traceOpen}
                            className="inline-flex items-center gap-1.5 py-0.5 text-caption text-tertiary hover:text-primary transition-colors"
                          >
                            {msg.streaming ? (
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full bg-accent mv-pulse-dot shrink-0"
                              />
                            ) : (
                              <Check className="w-3 h-3 text-success shrink-0" strokeWidth={2} />
                            )}
                            <span className="font-medium text-secondary">
                              已执行 {msg.toolTraces.length} 步工具调用
                            </span>
                            <ChevronRight
                              className="mv-chevron w-3 h-3 text-tertiary shrink-0"
                              data-open={traceOpen ? 'true' : undefined}
                              strokeWidth={1.75}
                            />
                          </button>
                          <div className="mv-accordion" data-open={traceOpen ? 'true' : 'false'}>
                            <div className="mv-accordion-inner">
                              <ul className="mt-1 border-l border-hairline ml-1.5 pl-3 py-0.5 space-y-1 text-caption text-tertiary">
                                {msg.toolTraces.map((tr) => (
                                  <li key={tr.id} className="flex items-baseline gap-1.5 min-w-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-accent/70 shrink-0 translate-y-[-1px]" />
                                    <span className="break-words">{tr.summary}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                    <AiMarkdownRenderer
                      text={msg.content}
                      reasoning={msg.reasoning}
                      thinkingMs={msg.thinkingMs}
                      streaming={msg.streaming}
                      canInsert={canInsert}
                      onInsertCode={onInsertToNote}
                      onOpenHtmlAsOfflinePlugin={handleOpenHtmlAsOfflinePlugin}
                      onCopySuccess={handleAiCopySuccess}
                    />

                    {!msg.streaming && msg.citations && msg.citations.length > 0 && (
                      <AiCitationsBar
                        citations={msg.citations}
                        onOpenCitation={(cit) => onSelectNote?.(cit.noteId, cit.headingPath)}
                      />
                    )}

                    {msg.actionPlan && msg.actionPlan.status !== 'dismissed' && (
                      <AiActionCard
                        plan={msg.actionPlan}
                        onExecute={async (plan) => {
                          try {
                            const executed = await aiClient.executeActionPlan(plan)
                            setMessages((prev) =>
                              prev.map((m) => (m.id === msg.id ? { ...m, actionPlan: executed } : m))
                            )
                            onToast(`已执行 ${executed.items.length} 项操作，可随时撤销`, 'success')
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : '执行失败', 'error')
                          }
                        }}
                        onUndo={async (plan) => {
                          try {
                            const undone = await aiClient.undoActionPlan(plan)
                            setMessages((prev) =>
                              prev.map((m) => (m.id === msg.id ? { ...m, actionPlan: undone } : m))
                            )
                            onToast('已撤销刚才执行的全部操作', 'info')
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : '撤销失败', 'error')
                          }
                        }}
                        onDismiss={() => {
                          setMessages((prev) =>
                            prev.map((m) =>
                              m.id === msg.id && m.actionPlan
                                ? { ...m, actionPlan: { ...m.actionPlan, status: 'dismissed' } }
                                : m
                            )
                          )
                        }}
                      />
                    )}
                  </div>
                )}

                {/* Word-level / Side-by-side Diff preview for selection replacements */}
                {!msg.streaming && !msg.error && msg.selectionText && msg.content.trim() && diffOpen && (
                  <AiDiffViewer
                    originalText={msg.selectionText}
                    suggestedText={msg.content.trim()}
                    allowSideBySide={isWide}
                  />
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

                {/* Quick Refinement Chips for latest selection action */}
                {!msg.streaming &&
                  !msg.error &&
                  msg.id === lastAssistantId &&
                  msg.selectionTarget &&
                  msg.selectionText &&
                  !msg.applied &&
                  !streamingReqId && (
                    <div className="flex items-center flex-wrap gap-1 pt-0.5">
                      <span className="text-caption text-tertiary mr-0.5">快速微调：</span>
                      {SELECTION_REFINEMENTS.map((ref) => (
                        <FilterChip
                          key={ref.id}
                          type="button"
                          onClick={() => handleRefineSelection(msg, ref)}
                        >
                          {ref.label}
                        </FilterChip>
                      ))}
                    </div>
                  )}

                {/* Clean Single-Row Message Action Toolbar */}
                {!msg.streaming && !msg.error && msg.content.trim() && (
                  <div
                    className={`flex items-center flex-wrap gap-1 pt-0.5 transition-opacity ${
                      msg.id === lastAssistantId
                        ? 'opacity-100'
                        : 'opacity-60 group-hover:opacity-100 focus-within:opacity-100'
                    }`}
                  >
                    {onReplaceSelection && msg.selectionTarget && (
                      <Button
                        variant={msg.applied ? 'plain' : 'primary'}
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
                    )}
                    {canInsert && (
                      <Button
                        variant="plain"
                        size="xs"
                        type="button"
                        className="text-primary font-medium"
                        onClick={() => onInsertToNote(msg.content)}
                      >
                        <CornerDownLeft className="w-3 h-3" strokeWidth={1.75} />
                        <span>插入笔记</span>
                      </Button>
                    )}
                    {(() => {
                      const extracted = extractedMetaByMsgId.get(msg.id)
                      const aiTasks = extracted?.tasks ?? []
                      const aiTags = extracted?.tags ?? []
                      const tasksDone = convertedReminderIds.has(msg.id)
                      const tagsDone = appliedTagMsgIds.has(msg.id)
                      return (
                        <>
                          {aiTasks.length > 0 && (
                            <Button
                              variant={tasksDone ? 'plain' : 'secondary'}
                              size="xs"
                              type="button"
                              disabled={tasksDone || creatingRemindersForId === msg.id}
                              onClick={() => void handleConvertTasksToReminders(msg.id, aiTasks)}
                              title="自动解析时间并批量写入提醒与桌面小工具"
                            >
                              {tasksDone ? (
                                <>
                                  <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                  <span className="text-success">已转提醒</span>
                                </>
                              ) : (
                                <>
                                  <BellPlus className="w-3 h-3" strokeWidth={1.75} />
                                  <span>转提醒 ({aiTasks.length})</span>
                                </>
                              )}
                            </Button>
                          )}
                          {canInsert && onAddTag && aiTags.length > 0 && (
                            <Button
                              variant={tagsDone ? 'plain' : 'secondary'}
                              size="xs"
                              type="button"
                              disabled={tagsDone}
                              onClick={() => handleApplySuggestedTags(msg.id, aiTags)}
                              title={`一键为当前笔记添加标签：${aiTags.join('、')}`}
                            >
                              {tagsDone ? (
                                <>
                                  <Check className="w-3 h-3 text-success" strokeWidth={2} />
                                  <span className="text-success">已加标签</span>
                                </>
                              ) : (
                                <>
                                  <Tag className="w-3 h-3" strokeWidth={1.75} />
                                  <span>加标签 ({aiTags.length})</span>
                                </>
                              )}
                            </Button>
                          )}
                        </>
                      )
                    })()}
                    <Button
                      variant="plain"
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
                      <>
                        <Button
                          variant="plain"
                          size="xs"
                          type="button"
                          onClick={() => handleRegenerate(msg.id)}
                          title="使用相同提示词重新生成"
                        >
                          <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                          <span>重写</span>
                        </Button>
                        <Button
                          variant="plain"
                          size="xs"
                          type="button"
                          onClick={(e) =>
                            setRetryModelMenu({ msgId: msg.id, anchor: e.currentTarget })
                          }
                          title="切换其他模型重新回答，对比效果"
                        >
                          <ArrowLeftRight className="w-3 h-3" strokeWidth={1.75} />
                          <span>换模型</span>
                        </Button>
                      </>
                    )}
                    {!streamingReqId && (
                      <IconButton
                        size="xs"
                        label="更多回复操作"
                        onClick={(e) => setMsgMoreMenu({ msg, anchor: e.currentTarget })}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5 text-tertiary" strokeWidth={1.75} />
                      </IconButton>
                    )}
                  </div>
                )}

                {/* Contextual Smart Follow-up Chips on latest completed reply (zero extra tokens) */}
                {!msg.streaming &&
                  !msg.error &&
                  msg.id === lastAssistantId &&
                  !msg.selectionTarget &&
                  !streamingReqId &&
                  (() => {
                    const followUps = suggestAiFollowUps(msg.content, {
                      hasMultiNotes: referencedNotes.length >= 1
                    })
                    if (followUps.length === 0) return null
                    return (
                      <div className="flex items-center flex-wrap gap-1.5 pt-1">
                        {followUps.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            data-composite-row
                            onClick={() => void sendPrompt(f.prompt, { promptLabel: f.label })}
                            className="mv-codex-starter inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-caption text-secondary hover:text-primary"
                          >
                            <ArrowUpRight className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                            <span>{f.label}</span>
                          </button>
                        ))}
                      </div>
                    )
                  })()}
              </div>
            )
          })
        )}
      </div>
    </div>
  )

  const slashCandidates = useMemo(() => {
    const q = slashQuery.trim().toLowerCase()
    const items: Array<{ id: string; label: string; hint: string; run: () => void }> = []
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
        label: cp.label,
        hint: cp.instruction.slice(0, 30),
        run: () => handleRunCustomPrompt(cp)
      })
    }
    for (const recipe of QUICK_RECIPES) {
      items.push({
        id: recipe.id,
        label: recipe.label,
        hint: recipe.id,
        run: () => handleRecipeClick(recipe)
      })
    }
    if (!q) return items.slice(0, 12)
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.id.toLowerCase().includes(q) ||
          it.hint.toLowerCase().includes(q)
      )
      .slice(0, 12)
  }, [customPrompts, handleRecipeClick, handleRunCustomPrompt, referencedNotes.length, sendPrompt, slashQuery])

  const hasCustomOutputPref =
    personaId !== 'general' ||
    outputStyle !== 'balanced' ||
    outputLang !== 'auto' ||
    tempPreset !== 'default'
  const activePersonaMeta = AI_PERSONAS_ZH.find((p) => p.id === personaId)
  const activeStyleMeta = AI_OUTPUT_STYLES_ZH.find((s) => s.id === outputStyle)
  const activeLangMeta = AI_OUTPUT_LANGS_ZH.find((l) => l.id === outputLang)
  const outputPrefShortBadge = [
    personaId !== 'general' ? activePersonaMeta?.label : '',
    outputStyle !== 'balanced' ? activeStyleMeta?.shortLabel : '',
    outputLang !== 'auto' ? activeLangMeta?.shortLabel : '',
    tempPreset === 'precise' ? '严谨' : tempPreset === 'creative' ? '灵动' : ''
  ]
    .filter(Boolean)
    .slice(0, 2)
    .join('·')

  const retryModelGroups = useMemo(() => {
    const profiles = aiConfig?.profiles ?? []
    const localOnly = Boolean(aiConfig?.features?.localOnly)
    return profiles
      .map((profile) => {
        const local = isLocalAiEndpoint(profile.baseUrl)
        if (localOnly && !local) return null
        const preset = getAiProviderPreset(profile.provider)
        const recIds =
          profile.provider === 'custom' ? [] : preset.recommendedModels.map((r) => r.id)
        const models = Array.from(
          new Set([profile.model, ...(profile.savedModels ?? []), ...recIds].filter(Boolean))
        ).slice(0, 12)
        return { profile, local, models }
      })
      .filter((g): g is NonNullable<typeof g> => Boolean(g && g.models.length > 0))
  }, [aiConfig?.features?.localOnly, aiConfig?.profiles])

  const renderComposerDock = (isWide: boolean) => (
    <div
      className={`relative ${
        isWide ? 'px-6 pb-4 pt-2' : 'px-3 pb-2.5 pt-1.5'
      } mv-codex-dock shrink-0 space-y-1.5`}
    >
      <AiScrollToBottomPill
        visible={showScrollBottom}
        streaming={Boolean(streamingReqId)}
        onClick={handleScrollToBottom}
        className="absolute -top-9 inset-x-0 z-10"
      />
      <div className={isWide ? 'max-w-3xl mx-auto space-y-1.5' : 'space-y-1.5'}>
        {/* Floating / Slash Command Palette right above the Agent Composer */}
        {slashMenuOpen && (
          <div className="rounded-xl border border-separator bg-window p-1.5 space-y-0.5 shadow-popover mv-animate-in">
            <div className="px-2 py-1 flex items-center justify-between text-caption text-tertiary">
              <span>快捷指令（输入关键词筛选，回车执行）</span>
              <IconButton
                size="xs"
                label="关闭指令菜单"
                onClick={() => setSlashMenuOpen(false)}
              >
                <X className="w-3 h-3" strokeWidth={1.75} />
              </IconButton>
            </div>
            <div className="max-h-48 overflow-y-auto mv-thin-scroll space-y-0.5">
              {slashCandidates.length === 0 ? (
                <div className="py-2 text-center text-caption text-tertiary">暂无匹配指令</div>
              ) : (
                slashCandidates.map((item, idx) => (
                  <Button
                    key={item.id}
                    type="button"
                    size="xs"
                    variant={idx === slashHighlightIdx ? 'secondary' : 'plain'}
                    onClick={() => {
                      setSlashMenuOpen(false)
                      setInput('')
                      item.run()
                    }}
                    className="w-full justify-between"
                  >
                    <span className="truncate font-medium">/{item.label}</span>
                    <span className="truncate text-micro text-tertiary max-w-[48%]">{item.hint}</span>
                  </Button>
                ))
              )}
            </div>
          </div>
        )}
        {/* Floating @ Note Mention Picker right above the Agent Composer */}
        {refPickerOpen && (
          <div className="rounded-xl border border-separator bg-window p-2 space-y-1.5 shadow-popover mv-animate-in">
            <div className="flex items-center gap-1.5">
              <AtSign className="w-3.5 h-3.5 text-accent shrink-0 ml-1" strokeWidth={1.75} />
              <input
                type="text"
                value={refQuery}
                onChange={(e) => {
                  setRefQuery(e.target.value)
                  setAtHighlightIdx(0)
                }}
                onKeyDown={(e) => {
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
                }}
                placeholder="搜索并挂载笔记到上下文…"
                className="flex-1 min-w-0 h-7 px-1.5 bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
              />
              <IconButton
                size="xs"
                label="关闭笔记选择器"
                onClick={() => {
                  setRefPickerOpen(false)
                  setInlineAtActive(false)
                }}
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
            </div>
            <div className="max-h-40 overflow-y-auto mv-thin-scroll space-y-0.5">
              {refCandidates.length === 0 ? (
                <div className="py-2 text-center text-caption text-tertiary">暂无匹配的非锁定笔记</div>
              ) : (
                refCandidates.map((item, idx) => {
                  const selected = referencedNotes.some((r) => r.id === item.id)
                  const highlighted = idx === atHighlightIdx
                  return (
                    <Button
                      key={item.id}
                      type="button"
                      size="xs"
                      variant={selected || highlighted ? 'secondary' : 'plain'}
                      onClick={() => void handleSelectInlineAtNote(item)}
                      className={`w-full justify-between ${selected ? 'text-accent' : ''}`}
                    >
                      <span className="truncate flex items-center gap-1.5 min-w-0">
                        <FileText className="w-3 h-3 text-tertiary shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{item.title || '无标题笔记'}</span>
                      </span>
                      {selected && <Check className="w-3 h-3 shrink-0" strokeWidth={2} />}
                    </Button>
                  )
                })
              )}
            </div>
          </div>
        )}

        {/* Floating Codex Composer Card: Context Pills + Textarea + Minimal Tool Strip */}
        <div
          className={`rounded-xl px-3 pt-2.5 pb-2 space-y-2 ${
            isDragOverNote
              ? 'bg-accent-soft/20 border border-accent ring-2 ring-accent/20'
              : 'mv-codex-composer'
          }`}
        >
          {/* Context Pills inside Composer (Current Note + Dragged / @-Referenced Notes + Attached Image) */}
          {(note || referencedNotes.length > 0 || pendingImage) && !isNoteLocked && (
            <div className="flex items-center flex-wrap gap-1">
              {pendingImage && (
                <span className="inline-flex items-center gap-1.5 max-w-[200px] rounded-md border border-accent/30 bg-accent-soft/50 pl-1 pr-1.5 py-0.5 text-caption text-primary">
                  <img
                    src={pendingImage.dataUrl}
                    alt={pendingImage.name}
                    className="w-5 h-5 rounded-sm object-cover shrink-0 border border-separator/70"
                  />
                  <span className="truncate">{pendingImage.name}</span>
                  <button
                    type="button"
                    aria-label="移除附加图片"
                    className="text-tertiary hover:text-primary shrink-0"
                    onClick={() => setPendingImage(null)}
                  >
                    <X className="w-3 h-3" strokeWidth={2} />
                  </button>
                </span>
              )}
              {note &&
                (includeNoteContext ? (
                  <span className="inline-flex items-center gap-1 max-w-[220px] rounded-md border border-hairline bg-subtle/70 px-1.5 py-0.5 text-caption text-primary">
                    <FileText className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{note.title || '当前笔记'}</span>
                    <button
                      type="button"
                      className="text-tertiary hover:text-accent shrink-0 px-0.5"
                      title="点击切换「当前节 / 全文」范围"
                      onClick={() => {
                        setNoteScope((s) => (s === 'full' ? 'section' : 'full'))
                        setPendingOverLimit(null)
                      }}
                    >
                      · {noteScope === 'full' ? '全文' : '当前节'}
                    </button>
                    <button
                      type="button"
                      aria-label="取消关联当前笔记"
                      className="text-tertiary hover:text-primary shrink-0"
                      onClick={() => {
                        setIncludeNoteContext(false)
                        setMaterialNotice(null)
                      }}
                    >
                      <X className="w-3 h-3" strokeWidth={2} />
                    </button>
                  </span>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    variant="plain"
                    className="h-5 px-1.5 text-tertiary"
                    icon={<Plus className="w-3 h-3" strokeWidth={1.75} />}
                    onClick={() => {
                      setIncludeNoteContext(true)
                      setMaterialNotice(null)
                    }}
                  >
                    当前笔记
                  </Button>
                ))}

              {referencedNotes.map((refNote) => (
                <span
                  key={refNote.id}
                  className="inline-flex items-center gap-1 max-w-[190px] rounded-md border border-accent/30 bg-accent-soft/60 px-1.5 py-0.5 text-caption text-primary"
                >
                  <FileText className="w-3 h-3 text-accent shrink-0" strokeWidth={1.75} />
                  <button
                    type="button"
                    className="truncate hover:underline text-left"
                    title={`打开《${refNote.title}》`}
                    onClick={() => onSelectNote?.(refNote.id)}
                  >
                    {refNote.title}
                  </button>
                  <button
                    type="button"
                    aria-label={`移除引用《${refNote.title}》`}
                    className="text-tertiary hover:text-primary shrink-0"
                    onClick={() => setReferencedNotes((prev) => prev.filter((r) => r.id !== refNote.id))}
                  >
                    <X className="w-3 h-3" strokeWidth={2} />
                  </button>
                </span>
              ))}

              {note?.isLocked && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-warning-soft/60 text-warning text-caption">
                  <ShieldAlert className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>无痕</span>
                </span>
              )}
            </div>
          )}

          <textarea
            ref={isWide ? wideInputRef : inputRef}
            rows={2}
            value={input}
            disabled={isNoteLocked}
            onChange={(e) => handleComposerInputChange(e.target.value)}
            onPaste={handleComposerPaste}
            onKeyDown={(e) => {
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
            }}
            placeholder={
              isNoteLocked
                ? '受保护笔记已锁定，解锁后可继续提问'
                : activeSelection
                  ? '对选中段落输入指令…'
                  : '输入问题、/ 指令、@ 引用笔记，或粘贴截图/拖入笔记…'
            }
            className="w-full resize-none bg-transparent text-footnote text-primary placeholder:text-tertiary focus:outline-none leading-relaxed max-h-[132px] mv-thin-scroll select-text disabled:opacity-50"
          />

          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1 min-w-0 flex-wrap">
              <IconButton
                size="xs"
                label="引用笔记 (@)"
                active={refPickerOpen}
                onClick={() => {
                  setInlineAtActive(false)
                  setRefPickerOpen((v) => !v)
                }}
              >
                <AtSign className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              <IconButton
                size="xs"
                label="附加图片识图（也可直接粘贴截图）"
                active={Boolean(pendingImage)}
                disabled={isNoteLocked}
                onClick={() => imageInputRef.current?.click()}
              >
                <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </IconButton>
              <FilterChip
                type="button"
                active={vaultRagEnabled}
                onClick={() => setVaultRagEnabled((v) => !v)}
                title="自动从全库检索相关笔记并附原文引用"
              >
                <BookOpen className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                <span>知识库</span>
              </FilterChip>
              {aiConfig?.features?.agentTools && (
                <FilterChip
                  type="button"
                  active={agentModeEnabled}
                  onClick={() => setAgentModeEnabled((v) => !v)}
                  title="允许助手查阅笔记/待办并生成待确认操作卡片"
                >
                  <Bot className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>助手</span>
                </FilterChip>
              )}
              {/* Codex-style lightweight Reasoning Effort selector */}
              <DropdownSelect
                size="xs"
                variant="ghost"
                ariaLabel="推理强度"
                className="w-auto min-w-[54px]"
                menuWidthClass="w-36"
                value={reasoningEffort}
                options={[
                  { value: 'auto', label: '推理' },
                  { value: 'low', label: '推理·低' },
                  { value: 'medium', label: '推理·中' },
                  { value: 'high', label: '推理·高' }
                ]}
                onChange={(v) => setReasoningEffort(v as AiReasoningEffort)}
              />
              {hasCustomOutputPref ? (
                <FilterChip
                  type="button"
                  active
                  title="调整角色、输出风格、语言与创造力"
                  onClick={(e) => {
                    setStyleMenuAnchor(e.currentTarget)
                    setStyleMenuOpen((v) => !v)
                  }}
                >
                  <SlidersHorizontal className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>{outputPrefShortBadge}</span>
                </FilterChip>
              ) : (
                <IconButton
                  size="xs"
                  label="输出风格与语言偏好"
                  active={styleMenuOpen}
                  onClick={(e) => {
                    setStyleMenuAnchor(e.currentTarget)
                    setStyleMenuOpen((v) => !v)
                  }}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              )}
            </div>

            {streamingReqId ? (
              <Button
                variant="secondary"
                size="xs"
                type="button"
                aria-label="停止生成"
                title="停止生成"
                className="mv-codex-stop-btn"
                onClick={handleStop}
              >
                <Square className="w-2.5 h-2.5 fill-current rounded-xs" strokeWidth={2} />
              </Button>
            ) : (
              <Button
                variant="primary"
                size="xs"
                type="button"
                disabled={(!input.trim() && !pendingImage) || isNoteLocked}
                aria-label="发送给 AI"
                className="mv-codex-send-btn"
                onClick={() => void sendPrompt(input)}
              >
                <ArrowUp className="w-3.5 h-3.5" strokeWidth={2} />
              </Button>
            )}
          </div>
        </div>

        {/* Whisper-quiet compact disclosure line (full detail on hover) */}
        <div
          data-testid={isWide ? undefined : 'ai-presend-disclosure'}
          className="px-1 flex items-center justify-between gap-2 text-micro text-tertiary tabular-nums"
          title={preSendPreview}
        >
          <span className="min-w-0 truncate">
            {reasoningEffort !== 'auto' && (
              <span className="inline-flex items-center gap-0.5 text-accent mr-1.5">
                <Brain className="w-3 h-3" strokeWidth={1.75} />
                <span>
                  {reasoningEffort === 'low' ? '轻度推理' : reasoningEffort === 'high' ? '深度推理' : '均衡推理'}
                </span>
              </span>
            )}
            <span>
              {note && includeNoteContext && !isNoteLocked
                ? `${noteScope === 'full' ? '全文' : '当前节'} · ${noteBodyLength.toLocaleString()} 字`
                : referencedNotes.length > 0
                  ? `已挂载 ${referencedNotes.length} 篇笔记`
                  : vaultRagEnabled
                    ? '知识库检索'
                    : '自由对话'}
            </span>
          </span>
          <span className="max-w-[52%] shrink-0 truncate whitespace-nowrap text-tertiary" title={endpointBadge.label}>
            {endpointBadge.label}
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <>
      <aside
        data-testid="ai-agent-panel"
        aria-label="AI 助手"
        onDragEnter={handlePanelDragEnter}
        onDragOver={handlePanelDragOver}
        onDragLeave={handlePanelDragLeave}
        onDrop={handlePanelDrop}
        className="relative h-full w-full min-w-0 bg-window flex flex-col select-none"
      >
        {isDragOverNote && (
          <div className="pointer-events-none absolute inset-2 z-30 rounded-xl border-2 border-dashed border-accent bg-accent-soft/80 backdrop-blur-sm flex flex-col items-center justify-center gap-1.5 text-center px-4 mv-animate-in">
            <FileText className="w-6 h-6 text-accent" strokeWidth={1.75} />
            <div className="text-footnote font-semibold text-primary">松手添加到对话上下文</div>
            <div className="text-caption text-secondary">支持拖入单篇/多篇笔记或截图图片</div>
          </div>
        )}
        {/* Minimal Single Top Bar */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-hairline bg-window px-3">
          <div className="min-w-0 flex-1">
            <AiModelSwitcher
              aiConfig={aiConfig}
              isConfigured={isConfigured}
              disabled={Boolean(streamingReqId)}
              sessionProfileId={sessionProfileId}
              sessionModel={sessionModel}
              onSelectProfileModel={(pid, m) => void handleSwitchProfileModel(pid, m)}
              onSetAsDefault={(pid, m) => void handleSetDefaultProfileModel(pid, m)}
              onOpenSettings={onOpenSettings}
            />
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <IconButton
              size="xs"
              label="新建对话"
              onClick={handleNewChat}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            <IconButton
              size="xs"
              label={historyOpen ? '返回当前对话' : '历史对话'}
              active={historyOpen}
              onClick={() => {
                setHistoryOpen((v) => !v)
                if (!historyOpen) void refreshConversations()
              }}
            >
              <History className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
            {onToggleDrawerWidth && (
              <IconButton
                size="xs"
                label={isWideDrawer ? '恢复标准侧栏宽度' : '加宽 AI 侧栏'}
                active={isWideDrawer}
                onClick={onToggleDrawerWidth}
              >
                {isWideDrawer ? (
                  <PanelRightClose className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
              </IconButton>
            )}
            <IconButton
              size="xs"
              label="展开宽屏 AI 工作室"
              onClick={() => {
                setHistoryOpen(false)
                setWideModalOpen(true)
                void refreshConversations()
              }}
            >
              <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>

        {/* Compact Active Conversations Strip (shown only when actively chatting) */}
        {!historyOpen && (messages.length > 0 || Boolean(streamingReqId)) && (liveThread || recentThreads.length > 0) && (
          <div className="h-8 px-2.5 border-b border-hairline bg-subtle/40 flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-composite-row
              onClick={() => {
                setHistoryOpen(true)
                void refreshConversations()
              }}
              title="查看全部正在对话与历史线程"
              className="px-1.5 py-0.5 rounded-md text-micro font-medium text-tertiary hover:text-primary hover:bg-subtle/70 shrink-0 transition-colors"
            >
              正在对话
            </button>
            <div className="mv-codex-thread-strip flex-1 min-w-0 flex items-center gap-1 overflow-x-auto">
              {liveThread && !liveThread.id && (
                <button
                  type="button"
                  data-composite-row
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-elevated border border-separator/80 shadow-xs text-primary font-medium text-caption shrink-0 max-w-[140px]"
                  title={liveThread.title}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      liveThread.streaming ? 'bg-accent mv-pulse-dot' : 'bg-ink'
                    }`}
                  />
                  <span className="truncate">{liveThread.title}</span>
                </button>
              )}
              {recentThreads.slice(0, 6).map((item) => {
                const isActive = item.id === activeConversationId
                const isLiveStreaming = Boolean(isActive && streamingReqId)
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-composite-row
                    onClick={() => {
                      if (!isActive) void handleSelectConversation(item.id)
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setThreadStripMenu({ item, point: { x: e.clientX, y: e.clientY } })
                    }}
                    title={`${item.title} · ${item.messageCount} 条（右键更多操作）`}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-caption shrink-0 max-w-[140px] transition-colors ${
                      isActive
                        ? 'bg-elevated border-separator/80 shadow-xs text-primary font-medium'
                        : 'border-transparent text-secondary hover:bg-subtle/60 hover:text-primary'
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
                    <span className="truncate">{item.title}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* History Drawer View OR Live Conversation Workspace */}
        {historyOpen ? (
          <div className="flex-1 min-h-0 bg-window">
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
              onReturnLive={() => setHistoryOpen(false)}
              onNewChat={handleNewChat}
              onTogglePin={(id, pinned) => void handleTogglePinConversation(id, pinned)}
              onRename={(id, title) => void handleRenameConversation(id, title)}
              onDelete={(id) => void handleDeleteConversation(id)}
              onExport={(id) => void handleExportConversationById(id)}
              onSaveAsNote={(id) => void handleSaveConversationAsNoteById(id)}
              onClearAll={() => void handleClearFilteredConversations()}
              onToast={onToast}
            />
          </div>
        ) : !wideModalOpen ? (
          <>
            {renderContextAndAlerts()}
            {renderConversationStream(false)}
            {renderComposerDock(false)}
          </>
        ) : (
          <div className="flex-1 min-h-0 flex items-center justify-center px-4 text-center text-caption text-tertiary">
            已在宽屏 AI 工作室中展开对话
          </div>
        )}
      </aside>

      {/* Wide AI Studio Modal (Resizable, Maximizable, Split History + Wide Stream) */}
      <Sheet
        open={wideModalOpen}
        onClose={() => setWideModalOpen(false)}
        size="workbench"
        heightClass="h-[84vh]"
        title={conversationTitle || 'AI 写作工作室'}
        subtitle={note ? `关联笔记：《${note.title || '无标题笔记'}》` : '自由对话与写作整理'}
        icon={<Sparkles className="w-4 h-4 text-accent" strokeWidth={1.75} />}
        maximizable
        resizable
        preventEscInEditable
        resizeStorageKey="mv:ai-studio-size"
        maximizeStorageKey="mv:ai-studio-max"
        headerExtra={
          <div className="flex items-center gap-1.5">
            <IconButton
              size="sm"
              label={wideSidebarOpen ? '隐藏历史侧栏' : '显示历史侧栏'}
              active={wideSidebarOpen}
              onClick={() => setWideSidebarOpen((v) => !v)}
            >
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </IconButton>
            <AiModelSwitcher
              aiConfig={aiConfig}
              isConfigured={isConfigured}
              disabled={Boolean(streamingReqId)}
              sessionProfileId={sessionProfileId}
              sessionModel={sessionModel}
              onSelectProfileModel={(pid, m) => void handleSwitchProfileModel(pid, m)}
              onSetAsDefault={(pid, m) => void handleSetDefaultProfileModel(pid, m)}
              onOpenSettings={() => {
                setWideModalOpen(false)
                onOpenSettings()
              }}
            />
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => setWideModalOpen(false)}
              icon={<Minimize2 className="w-3 h-3" strokeWidth={1.75} />}
            >
              收起到侧栏
            </Button>
          </div>
        }
      >
        {wideStudioPresence.present && (
          <div className="flex h-full min-h-0 overflow-hidden bg-window">
            {wideSidebarOpen && (
              <div className="w-[200px] shrink-0 border-r border-hairline bg-chrome/50 min-h-0 flex flex-col">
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
                  onToast={onToast}
                />
              </div>
            )}
            <div
              onDragEnter={handlePanelDragEnter}
              onDragOver={handlePanelDragOver}
              onDragLeave={handlePanelDragLeave}
              onDrop={handlePanelDrop}
              className="relative flex-1 min-w-0 min-h-0 flex flex-col bg-window"
            >
              {isDragOverNote && (
                <div className="pointer-events-none absolute inset-3 z-30 rounded-xl border-2 border-dashed border-accent bg-accent-soft/80 backdrop-blur-sm flex flex-col items-center justify-center gap-1.5 text-center px-4 mv-animate-in">
                  <FileText className="w-6 h-6 text-accent" strokeWidth={1.75} />
                  <div className="text-footnote font-semibold text-primary">松手添加到对话上下文</div>
                  <div className="text-caption text-secondary">支持拖入单篇/多篇笔记或截图图片</div>
                </div>
              )}
              {renderContextAndAlerts()}
              {renderConversationStream(true)}
              {renderComposerDock(true)}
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

      {/* Compact Output & Persona Tuning Popover */}
      <Popover
        open={styleMenuOpen}
        anchorEl={styleMenuAnchor}
        align="right"
        widthClass="w-72"
        label="AI 输出偏好设置"
        onClose={() => setStyleMenuOpen(false)}
      >
        <div className="p-2.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-caption font-semibold text-primary">输出风格与偏好</span>
            {hasCustomOutputPref && (
              <Button
                type="button"
                size="xs"
                variant="plain"
                onClick={() => {
                  setPersonaId('general')
                  setOutputStyle('balanced')
                  setOutputLang('auto')
                  setTempPreset('default')
                }}
              >
                恢复默认
              </Button>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-caption text-tertiary">专家角色</div>
            <div className="flex flex-wrap gap-1">
              {AI_PERSONAS_ZH.map((p) => (
                <FilterChip
                  key={p.id}
                  type="button"
                  active={personaId === p.id}
                  title={p.hint}
                  onClick={() => setPersonaId(p.id)}
                >
                  {p.label}
                </FilterChip>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-caption text-tertiary">回答风格</div>
            <div className="flex flex-wrap gap-1">
              {AI_OUTPUT_STYLES_ZH.map((st) => (
                <FilterChip
                  key={st.id}
                  type="button"
                  active={outputStyle === st.id}
                  title={st.hint}
                  onClick={() => setOutputStyle(st.id)}
                >
                  {st.shortLabel}
                </FilterChip>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-caption text-tertiary">输出语言</div>
            <div className="flex flex-wrap gap-1">
              {AI_OUTPUT_LANGS_ZH.map((lg) => (
                <FilterChip
                  key={lg.id}
                  type="button"
                  active={outputLang === lg.id}
                  onClick={() => setOutputLang(lg.id)}
                >
                  {lg.shortLabel}
                </FilterChip>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-caption text-tertiary">创造力（本次会话）</div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'default', label: '跟随档案' },
                  { id: 'precise', label: '严谨 0.2' },
                  { id: 'balanced', label: '均衡 0.7' },
                  { id: 'creative', label: '灵动 1.0' }
                ] as const
              ).map((tp) => (
                <FilterChip
                  key={tp.id}
                  type="button"
                  active={tempPreset === tp.id}
                  onClick={() => setTempPreset(tp.id)}
                >
                  {tp.label}
                </FilterChip>
              ))}
            </div>
          </div>
        </div>
      </Popover>

      {/* Overflow Menu for Secondary Reply Actions */}
      <PortalMenu
        open={Boolean(msgMoreMenu)}
        anchorEl={msgMoreMenu?.anchor ?? null}
        align="right"
        widthClass="w-44"
        onClose={() => setMsgMoreMenu(null)}
      >
        {msgMoreMenu && (
          <>
            {msgMoreMenu.msg.id === lastAssistantId && (
              <MenuItem
                icon={<Play className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="继续生成"
                onSelect={() => handleContinueReply()}
              />
            )}
            {canInsert && onAppendToNote && (
              <MenuItem
                icon={<ArrowDownToLine className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label="追加到文末"
                onSelect={() => onAppendToNote(msgMoreMenu.msg.content)}
              />
            )}
            <MenuItem
              icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label={note?.isLocked ? '存为受保护笔记' : '存为新笔记'}
              onSelect={() => void handleSaveAsNewNote(msgMoreMenu.msg.content)}
            />
            {msgMoreMenu.msg.selectionText && (
              <MenuItem
                icon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
                label={expandedDiffIds.has(msgMoreMenu.msg.id) ? '收起差异对照' : '查看差异对照'}
                onSelect={() =>
                  setExpandedDiffIds((prev) => {
                    const next = new Set(prev)
                    if (next.has(msgMoreMenu.msg.id)) next.delete(msgMoreMenu.msg.id)
                    else next.add(msgMoreMenu.msg.id)
                    return next
                  })
                }
              />
            )}
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="删除此条回复"
              onSelect={() => handleDeleteMessage(msgMoreMenu.msg.id)}
            />
          </>
        )}
      </PortalMenu>

      {/* Retry With Another Model Menu */}
      <PortalMenu
        open={Boolean(retryModelMenu)}
        anchorEl={retryModelMenu?.anchor ?? null}
        align="left"
        widthClass="w-72"
        onClose={() => setRetryModelMenu(null)}
      >
        <MenuSection title="切换模型重新生成" />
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

      <PortalMenu
        open={Boolean(threadStripMenu)}
        point={threadStripMenu?.point}
        dialogLabel="对话线程菜单"
        onClose={() => setThreadStripMenu(null)}
      >
        {threadStripMenu && (
          <>
            <MenuItem
              icon={<CornerDownLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="切换到此对话"
              onSelect={() => void handleSelectConversation(threadStripMenu.item.id)}
            />
            <MenuItem
              icon={
                threadStripMenu.item.pinned ? (
                  <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              label={threadStripMenu.item.pinned ? '取消置顶' : '置顶对话'}
              onSelect={() =>
                void handleTogglePinConversation(
                  threadStripMenu.item.id,
                  !threadStripMenu.item.pinned
                )
              }
            />
            <MenuItem
              icon={<Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="打开历史列表重命名"
              onSelect={() => {
                setHistoryOpen(true)
                void refreshConversations()
              }}
            />
            <MenuItem
              icon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="复制标题"
              onSelect={() => {
                void copyTextToClipboard(threadStripMenu.item.title).then((ok) => {
                  if (ok) onToast('已复制对话标题', 'success')
                })
              }}
            />
            <MenuItem
              icon={<FileDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="导出 Markdown (.md)"
              onSelect={() => void handleExportConversationById(threadStripMenu.item.id)}
            />
            <MenuItem
              icon={<FilePlus2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="另存为新笔记"
              onSelect={() => void handleSaveConversationAsNoteById(threadStripMenu.item.id)}
            />
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              label="删除此对话"
              onSelect={() => void handleDeleteConversation(threadStripMenu.item.id)}
            />
          </>
        )}
      </PortalMenu>
    </>
  )
}

export default React.memo(AiAssistantPanel)
