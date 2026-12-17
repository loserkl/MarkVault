import type { AiModelTier } from '../types'
import type { PluginToAiTaskPreset } from '../workbenchTypes'
import { AI_PROMPTS_ZH } from './prompts'

export type AiSurface =
  | 'inline'
  | 'bubble'
  | 'slash'
  | 'panel'
  | 'home'
  | 'daily'
  | 'quick-search'
  | 'vision'
  | `plugin:${string}`

export type AiCapabilityGroup = 'write' | 'knowledge' | 'daily' | 'plugin' | 'agent'

export type AiCapabilityInputKind =
  | 'selection'
  | 'cursor'
  | 'section'
  | 'note'
  | 'notes'
  | 'free'
  | 'image'
  | 'plugin'

export type AiCapabilityOutputKind = 'markdown' | 'replace' | 'json'

export interface AiJsonSchemaField {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object'
  required?: boolean
  enum?: readonly (string | number | boolean)[]
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  itemType?: 'string' | 'number' | 'object'
}

export interface AiJsonSchema {
  type: 'object'
  fields: Record<string, AiJsonSchemaField>
}

export interface AiPromptCtx {
  userInput?: string
  noteTitle?: string
  referenceDateTime?: string
  extra?: Record<string, string>
}

export interface AiCapability {
  id: string
  label: string
  shortLabel?: string
  description: string
  icon: string
  group: AiCapabilityGroup
  surfaces: readonly AiSurface[]
  input: AiCapabilityInputKind
  output: AiCapabilityOutputKind
  tier: AiModelTier
  prompt: (ctx?: AiPromptCtx) => string
  schema?: AiJsonSchema
  confirm: 'none' | 'apply' | 'always'
  legacyTaskKind?: string
  shortcutHint?: string
}

const FLOWCHART_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  fields: {
    direction: { type: 'string', required: true, enum: ['LR', 'TD'] },
    nodes: { type: 'array', required: true, minItems: 1, maxItems: 24, itemType: 'object' },
    edges: { type: 'array', required: true, minItems: 0, maxItems: 48, itemType: 'object' }
  }
}

const TITLE_TAGS_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  fields: {
    titles: { type: 'array', required: true, minItems: 1, maxItems: 5, itemType: 'string' },
    tags: { type: 'array', required: true, minItems: 1, maxItems: 8, itemType: 'string' }
  }
}

const REMINDER_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  fields: {
    title: { type: 'string', required: true, minLength: 1, maxLength: 160 },
    dueAt: { type: 'string', required: false },
    repeat: { type: 'string', required: false, enum: ['none', 'daily', 'weekly', 'monthly'] },
    note: { type: 'string', required: false }
  }
}

const TEXT_CARD_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  fields: {
    title: { type: 'string', required: true, minLength: 1, maxLength: 40 },
    quote: { type: 'string', required: true, minLength: 2, maxLength: 220 },
    subtitle: { type: 'string', required: false }
  }
}

const LEDGER_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  fields: {
    type: { type: 'string', required: true, enum: ['expense', 'income'] },
    amount: { type: 'number', required: true },
    category: { type: 'string', required: true, minLength: 1 },
    note: { type: 'string', required: false },
    date: { type: 'string', required: false }
  }
}

export const AI_CAPABILITIES: readonly AiCapability[] = [
  // ==================== Writing ====================
  {
    id: 'write.polish',
    label: '润色文采',
    shortLabel: '润色',
    description: '保持原意，提升表达流畅度与质感',
    icon: 'wand',
    group: 'write',
    surfaces: ['inline', 'bubble', 'panel'],
    input: 'selection',
    output: 'replace',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.polish'],
    confirm: 'apply',
    legacyTaskKind: 'polish'
  },
  {
    id: 'write.concise',
    label: '精简提炼',
    shortLabel: '精简',
    description: '去冗存精，保留核心信息',
    icon: 'scissors',
    group: 'write',
    surfaces: ['inline', 'bubble', 'panel'],
    input: 'selection',
    output: 'replace',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.concise'],
    confirm: 'apply',
    legacyTaskKind: 'selection'
  },
  {
    id: 'write.expand',
    label: '补充扩写',
    shortLabel: '扩写',
    description: '围绕要点补充论据与细节',
    icon: 'expand',
    group: 'write',
    surfaces: ['inline', 'panel'],
    input: 'selection',
    output: 'replace',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.expand'],
    confirm: 'apply',
    legacyTaskKind: 'selection'
  },
  {
    id: 'write.tone-formal',
    label: '改正式语气',
    shortLabel: '更正式',
    description: '转为专业得体的书面表达',
    icon: 'briefcase',
    group: 'write',
    surfaces: ['inline'],
    input: 'selection',
    output: 'replace',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.tone-formal'],
    confirm: 'apply',
    legacyTaskKind: 'selection'
  },
  {
    id: 'write.tone-casual',
    label: '改自然口语',
    shortLabel: '更自然',
    description: '转为轻松易读的日常口吻',
    icon: 'message',
    group: 'write',
    surfaces: ['inline'],
    input: 'selection',
    output: 'replace',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.tone-casual'],
    confirm: 'apply',
    legacyTaskKind: 'selection'
  },
  {
    id: 'write.translate',
    label: '中英雅译',
    shortLabel: '翻译',
    description: '自动识别语言并信达翻译',
    icon: 'languages',
    group: 'write',
    surfaces: ['inline', 'bubble', 'slash', 'panel'],
    input: 'selection',
    output: 'replace',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.translate'],
    confirm: 'apply',
    legacyTaskKind: 'translate'
  },
  {
    id: 'write.proofread',
    label: '纠错校对',
    shortLabel: '校对',
    description: '找出错别字、语法与标点问题',
    icon: 'check-circle',
    group: 'write',
    surfaces: ['inline', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.proofread'],
    confirm: 'apply',
    legacyTaskKind: 'proofread'
  },
  {
    id: 'write.explain',
    label: '通俗解释',
    shortLabel: '解释',
    description: '清晰拆解概念与专业术语',
    icon: 'book-open',
    group: 'write',
    surfaces: ['inline', 'bubble', 'panel'],
    input: 'selection',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.explain'],
    confirm: 'none',
    legacyTaskKind: 'selection'
  },
  {
    id: 'write.continue',
    label: '续写灵感',
    shortLabel: '续写',
    description: '顺着光标前文自然续写下一段',
    icon: 'pen-line',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'cursor',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.continue'],
    confirm: 'apply',
    legacyTaskKind: 'continue'
  },
  {
    id: 'write.summary',
    label: '提炼摘要',
    shortLabel: '摘要',
    description: '一句话总览 + 核心要点提炼',
    icon: 'file-text',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.summary'],
    confirm: 'apply',
    legacyTaskKind: 'summary'
  },
  {
    id: 'write.outline',
    label: '梳理大纲',
    shortLabel: '大纲',
    description: '提炼清晰的层级结构框架',
    icon: 'list-tree',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.outline'],
    confirm: 'apply',
    legacyTaskKind: 'outline'
  },
  {
    id: 'write.to-table',
    label: '整理为表格',
    shortLabel: '转表格',
    description: '把零散要点结构化为 Markdown 表格',
    icon: 'table',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'selection',
    output: 'replace',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.to-table'],
    confirm: 'apply',
    legacyTaskKind: 'structure'
  },
  {
    id: 'write.to-checklist',
    label: '提取待办',
    shortLabel: '转清单',
    description: '提取 `- [ ]` 行动项，可一键转提醒',
    icon: 'list-checks',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.to-checklist'],
    confirm: 'apply',
    legacyTaskKind: 'tasks'
  },
  {
    id: 'write.flowchart',
    label: '生成流程图',
    shortLabel: '转流程图',
    description: '一句话或一段话自动生成可视化流程图',
    icon: 'workflow',
    group: 'write',
    surfaces: ['inline', 'bubble', 'slash', 'panel', 'plugin:builtin.diagram-tool'],
    input: 'free',
    output: 'json',
    tier: 'main',
    prompt: (ctx) =>
      ctx?.userInput
        ? `${AI_PROMPTS_ZH['write.flowchart-json']}\n\n用户描述：${ctx.userInput}`
        : AI_PROMPTS_ZH['write.flowchart-json'],
    schema: FLOWCHART_JSON_SCHEMA,
    confirm: 'apply',
    legacyTaskKind: 'mermaid'
  },
  {
    id: 'write.title-tags',
    label: '起标题与标签',
    shortLabel: '标题/标签',
    description: '生成候选标题与推荐标签',
    icon: 'tags',
    group: 'write',
    surfaces: ['panel'],
    input: 'note',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.title-tags'],
    confirm: 'apply',
    legacyTaskKind: 'title-tags'
  },
  {
    id: 'write.title-tags-auto',
    label: '自动标题标签建议',
    description: '后台结构化生成 3 个候选标题与标签',
    icon: 'tags',
    group: 'write',
    surfaces: ['panel'],
    input: 'note',
    output: 'json',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.title-tags-json'],
    schema: TITLE_TAGS_JSON_SCHEMA,
    confirm: 'apply'
  },
  {
    id: 'write.review',
    label: '方案评审',
    shortLabel: '评审',
    description: '审视亮点、潜在风险与可执行改进',
    icon: 'shield-check',
    group: 'write',
    surfaces: ['panel'],
    input: 'note',
    output: 'markdown',
    tier: 'reasoning',
    prompt: () => AI_PROMPTS_ZH['write.review'],
    confirm: 'none',
    legacyTaskKind: 'review'
  },
  {
    id: 'write.meeting',
    label: '会议纪要',
    shortLabel: '纪要',
    description: '把零散记录整理为规范会议纪要',
    icon: 'clipboard-list',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.meeting'],
    confirm: 'apply',
    legacyTaskKind: 'meeting'
  },
  {
    id: 'write.weekly-report',
    label: '整理周报',
    shortLabel: '写周报',
    description: '汇总进展为本周完成/推进中/下周计划',
    icon: 'calendar-range',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel', 'daily'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.weekly-report'],
    confirm: 'apply',
    legacyTaskKind: 'summary'
  },
  {
    id: 'write.ghost',
    label: '行内幽灵补全',
    description: '停顿后自动预测光标后续一句话',
    icon: 'sparkles',
    group: 'write',
    surfaces: ['inline'],
    input: 'cursor',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.ghost'],
    confirm: 'apply'
  },
  {
    id: 'write.mindmap',
    label: '生成思维导图',
    shortLabel: '思维导图',
    description: '把主题或笔记提炼为可渲染的 Mermaid 思维导图',
    icon: 'git-fork',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.mindmap'],
    confirm: 'apply'
  },
  {
    id: 'write.sequence',
    label: '生成时序图',
    shortLabel: '时序图',
    description: '梳理多角色交互或接口调用的 Mermaid 时序图',
    icon: 'workflow',
    group: 'write',
    surfaces: ['inline', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.sequence'],
    confirm: 'apply'
  },
  {
    id: 'write.critique',
    label: '深度批判评审',
    shortLabel: '深度评审',
    description: '找出逻辑漏洞、隐含假设、反例与强化建议',
    icon: 'shield-check',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'reasoning',
    prompt: () => AI_PROMPTS_ZH['write.critique'],
    confirm: 'none'
  },
  {
    id: 'write.feynman',
    label: '费曼通俗讲解',
    shortLabel: '费曼讲解',
    description: '用生活类比把复杂概念讲通透，附常见误区',
    icon: 'lightbulb',
    group: 'write',
    surfaces: ['inline', 'bubble', 'panel'],
    input: 'selection',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.feynman'],
    confirm: 'none'
  },
  {
    id: 'write.brainstorm',
    label: '头脑风暴发散',
    shortLabel: '头脑风暴',
    description: '围绕主题生成 8–10 个多维度创意与落地评估',
    icon: 'sparkles',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'cursor',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.brainstorm'],
    confirm: 'apply'
  },
  {
    id: 'write.flashcards',
    label: '提炼知识闪卡',
    shortLabel: '知识闪卡',
    description: '转为 Q&A 主动回忆闪卡与 2 道自测题',
    icon: 'layers',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.flashcards'],
    confirm: 'apply'
  },
  {
    id: 'write.social-post',
    label: '改写分享文案',
    shortLabel: '分享文案',
    description: '转为适合公众号/小红书/社区的标题与短段落文案',
    icon: 'megaphone',
    group: 'write',
    surfaces: ['inline', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.social-post'],
    confirm: 'apply'
  },
  {
    id: 'write.email',
    label: '起草专业邮件',
    shortLabel: '写邮件',
    description: '基于要点生成结论先行的邮件或工作消息',
    icon: 'mail',
    group: 'write',
    surfaces: ['inline', 'panel'],
    input: 'cursor',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['write.email'],
    confirm: 'apply'
  },
  {
    id: 'write.code-explain',
    label: '代码解读与优化',
    shortLabel: '解读代码',
    description: '解析代码逻辑、复杂度、边界隐患与重构建议',
    icon: 'code',
    group: 'write',
    surfaces: ['inline', 'bubble', 'panel'],
    input: 'selection',
    output: 'markdown',
    tier: 'reasoning',
    prompt: () => AI_PROMPTS_ZH['write.code-explain'],
    confirm: 'none'
  },
  {
    id: 'write.sql-gen',
    label: '自然语言写 SQL',
    shortLabel: '写 SQL',
    description: '按需求生成规范 SQL、索引建议与边界提醒',
    icon: 'database',
    group: 'write',
    surfaces: ['inline', 'panel'],
    input: 'cursor',
    output: 'markdown',
    tier: 'reasoning',
    prompt: () => AI_PROMPTS_ZH['write.sql-gen'],
    confirm: 'apply'
  },
  {
    id: 'media.generate-image',
    label: 'AI 生成图片',
    shortLabel: 'AI 生图',
    description: '调用绘图模型生成配图、插画或封面并自动保存到本地附件',
    icon: 'image',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'free',
    output: 'markdown',
    tier: 'image',
    prompt: (ctx) =>
      ctx?.userInput
        ? `请根据下方描述生成一张构图精致、细节清晰的图片：${ctx.userInput}`
        : '请生成一张精致简洁的主题插画',
    confirm: 'none'
  },
  {
    id: 'media.svg-diagram',
    label: 'SVG 矢量插画',
    shortLabel: '矢量图',
    description: '任意文本模型即可实时生成可预览、可导出的 SVG 矢量信息图',
    icon: 'sparkles',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'free',
    output: 'markdown',
    tier: 'main',
    prompt: (ctx) =>
      ctx?.userInput
        ? `${AI_PROMPTS_ZH['media.svg-diagram']}\n\n画面主题：${ctx.userInput}`
        : AI_PROMPTS_ZH['media.svg-diagram'],
    confirm: 'apply'
  },
  {
    id: 'write.chart-svg',
    label: '数据可视化图表',
    shortLabel: '数据图表',
    description: '把表格或数字一键绘制成高颜值矢量图表并支持导出 PNG',
    icon: 'bar-chart',
    group: 'write',
    surfaces: ['inline', 'slash', 'panel'],
    input: 'note',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['write.chart-svg'],
    confirm: 'apply'
  },
  {
    id: 'write.deep-research',
    label: '知识库深度综述',
    shortLabel: '深度综述',
    description: '跨笔记检索整合、对比分析并找出知识盲点',
    icon: 'book-open',
    group: 'knowledge',
    surfaces: ['panel', 'home'],
    input: 'notes',
    output: 'markdown',
    tier: 'reasoning',
    prompt: (ctx) =>
      ctx?.userInput
        ? `${AI_PROMPTS_ZH['write.deep-research']}\n\n研究主题：${ctx.userInput}`
        : AI_PROMPTS_ZH['write.deep-research'],
    confirm: 'none'
  },

  // ==================== Knowledge Base ====================
  {
    id: 'kb.ask',
    label: '知识库问答',
    shortLabel: '问知识库',
    description: '检索全库笔记并生成带编号引用的回答',
    icon: 'database',
    group: 'knowledge',
    surfaces: ['panel', 'home', 'quick-search'],
    input: 'notes',
    output: 'markdown',
    tier: 'main',
    prompt: (ctx) =>
      ctx?.userInput
        ? `${AI_PROMPTS_ZH['kb.ask']}\n\n用户问题：${ctx.userInput}`
        : AI_PROMPTS_ZH['kb.ask'],
    confirm: 'none',
    legacyTaskKind: 'chat'
  },

  // ==================== Daily & Reminders ====================
  {
    id: 'daily.review',
    label: '今日回顾',
    shortLabel: '今日回顾',
    description: '汇总今日日记与待办，生成今日小结与明日计划',
    icon: 'sun',
    group: 'daily',
    surfaces: ['daily', 'home', 'panel'],
    input: 'notes',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['daily.review'],
    confirm: 'apply'
  },
  {
    id: 'daily.weekly',
    label: '生成七日周报',
    shortLabel: '七日周报',
    description: '串联近 7 天日记与完成项，一键生成复盘周报',
    icon: 'calendar-days',
    group: 'daily',
    surfaces: ['daily', 'home', 'panel'],
    input: 'notes',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['daily.weekly'],
    confirm: 'apply'
  },
  {
    id: 'daily.parse-reminder',
    label: '智能解析提醒',
    description: '规则解析失败时用快速模型识别时间与重复周期',
    icon: 'bell',
    group: 'daily',
    surfaces: ['daily'],
    input: 'free',
    output: 'json',
    tier: 'fast',
    prompt: (ctx) =>
      `${AI_PROMPTS_ZH['daily.parse-reminder-json']}${
        ctx?.referenceDateTime ? `\n当前时间：${ctx.referenceDateTime}` : ''
      }`,
    schema: REMINDER_JSON_SCHEMA,
    confirm: 'always'
  },

  // ==================== Vision ====================
  {
    id: 'vision.describe',
    label: '解读图片',
    shortLabel: '看图解读',
    description: '概括图片重点并提取关键信息',
    icon: 'image',
    group: 'plugin',
    surfaces: ['vision', 'panel', 'plugin:builtin.screenshot'],
    input: 'image',
    output: 'markdown',
    tier: 'vision',
    prompt: () => AI_PROMPTS_ZH['vision.describe'],
    confirm: 'none'
  },
  {
    id: 'vision.extract-table',
    label: '提取图片表格',
    shortLabel: '提表格',
    description: '把图片里的表格或清单还原成 Markdown',
    icon: 'table',
    group: 'plugin',
    surfaces: ['vision', 'panel', 'plugin:builtin.screenshot'],
    input: 'image',
    output: 'markdown',
    tier: 'vision',
    prompt: () => AI_PROMPTS_ZH['vision.extract-table'],
    confirm: 'apply'
  },
  {
    id: 'vision.ask',
    label: '带图提问',
    description: '基于截图或文档图片回答你的问题',
    icon: 'sparkles',
    group: 'plugin',
    surfaces: ['vision', 'panel', 'plugin:builtin.screenshot', 'plugin:builtin.ocr-tool'],
    input: 'image',
    output: 'markdown',
    tier: 'vision',
    prompt: (ctx) =>
      ctx?.userInput
        ? `${AI_PROMPTS_ZH['vision.ask']}\n\n用户问题：${ctx.userInput}`
        : AI_PROMPTS_ZH['vision.ask'],
    confirm: 'none'
  },
  {
    id: 'vision.ocr-markdown',
    label: '图片转 Markdown',
    shortLabel: '图转文档',
    description: '高保真识别截图中的文字、公式、代码与表格并输出 Markdown',
    icon: 'scan-text',
    group: 'plugin',
    surfaces: ['vision', 'panel', 'plugin:builtin.screenshot', 'plugin:builtin.ocr-tool'],
    input: 'image',
    output: 'markdown',
    tier: 'vision',
    prompt: () => AI_PROMPTS_ZH['vision.ocr-markdown'],
    confirm: 'apply'
  },

  // ==================== Plugin Capabilities ====================
  {
    id: 'plugin.ocr-to-tasks',
    label: 'OCR 整理待办',
    description: '从识别文字提炼要点与待办清单',
    icon: 'scan-text',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.ocr-tool'],
    input: 'plugin',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.ocr-to-tasks'],
    confirm: 'apply',
    legacyTaskKind: 'tasks'
  },
  {
    id: 'plugin.diff-summary',
    label: '总结文档差异',
    description: '概括核心变更与影响范围',
    icon: 'git-compare',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.doc-diff'],
    input: 'plugin',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.diff-summary'],
    confirm: 'none',
    legacyTaskKind: 'summary'
  },
  {
    id: 'plugin.sql-analyze',
    label: '解读与优化 SQL',
    description: '分析查询逻辑与索引性能建议',
    icon: 'database',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.sql-workbench'],
    input: 'plugin',
    output: 'markdown',
    tier: 'reasoning',
    prompt: () => AI_PROMPTS_ZH['plugin.sql-analyze'],
    confirm: 'none',
    legacyTaskKind: 'review'
  },
  {
    id: 'plugin.sql-generate',
    label: '自然语言写 SQL',
    description: '根据业务描述生成规范 SQL',
    icon: 'database',
    group: 'plugin',
    surfaces: ['plugin:builtin.sql-workbench'],
    input: 'free',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.sql-generate'],
    confirm: 'apply'
  },
  {
    id: 'plugin.log-diagnose',
    label: '诊断日志异常',
    description: '定位报错根因并给出排查步骤',
    icon: 'terminal',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.log-analyzer'],
    input: 'plugin',
    output: 'markdown',
    tier: 'reasoning',
    prompt: () => AI_PROMPTS_ZH['plugin.log-diagnose'],
    confirm: 'none',
    legacyTaskKind: 'review'
  },
  {
    id: 'plugin.api-analyze',
    label: '分析接口报文',
    description: '解读请求响应结构与状态码',
    icon: 'globe',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.api-client'],
    input: 'plugin',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.api-analyze'],
    confirm: 'none',
    legacyTaskKind: 'review'
  },
  {
    id: 'plugin.data-compare',
    label: '总结数据差异',
    description: '归纳表/数据对比的关键变化',
    icon: 'table',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.data-compare'],
    input: 'plugin',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.data-compare'],
    confirm: 'none',
    legacyTaskKind: 'summary'
  },
  {
    id: 'plugin.json-explain',
    label: '解析 JSON 结构',
    description: '说明字段含义并发现格式问题',
    icon: 'braces',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.json-tool'],
    input: 'plugin',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['plugin.json-explain'],
    confirm: 'none',
    legacyTaskKind: 'review'
  },
  {
    id: 'plugin.file-analyze',
    label: '解读文件片段',
    description: '提炼代码或文档片段要点',
    icon: 'file-search',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.folder-search'],
    input: 'plugin',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.file-analyze'],
    confirm: 'none',
    legacyTaskKind: 'summary'
  },
  {
    id: 'plugin.regex-generate',
    label: '生成与解释正则',
    description: '描述规则即可生成正则表达式并附解释',
    icon: 'regex',
    group: 'plugin',
    surfaces: ['plugin:builtin.regex-tester'],
    input: 'free',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['plugin.regex-generate'],
    confirm: 'apply'
  },
  {
    id: 'plugin.clipboard-translate',
    label: '翻译剪贴板',
    shortLabel: '翻译',
    description: '一键翻译选中剪贴板条目',
    icon: 'languages',
    group: 'plugin',
    surfaces: ['plugin:builtin.clipboard-history'],
    input: 'plugin',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['plugin.clipboard-translate'],
    confirm: 'none'
  },
  {
    id: 'plugin.clipboard-summary',
    label: '总结剪贴板',
    shortLabel: '总结',
    description: '提炼剪贴板长文本要点',
    icon: 'file-text',
    group: 'plugin',
    surfaces: ['plugin:builtin.clipboard-history'],
    input: 'plugin',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['plugin.clipboard-summary'],
    confirm: 'none'
  },
  {
    id: 'plugin.clipboard-rewrite',
    label: '润色改写',
    shortLabel: '改写',
    description: '润色剪贴板文本后可直接复制',
    icon: 'wand',
    group: 'plugin',
    surfaces: ['plugin:builtin.clipboard-history'],
    input: 'plugin',
    output: 'markdown',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['plugin.clipboard-rewrite'],
    confirm: 'none'
  },
  {
    id: 'plugin.text-card-quote',
    label: '提炼卡片金句',
    description: '从长文中提炼标题与核心金句',
    icon: 'sparkles',
    group: 'plugin',
    surfaces: ['plugin:builtin.text-card'],
    input: 'plugin',
    output: 'json',
    tier: 'fast',
    prompt: () => AI_PROMPTS_ZH['plugin.text-card-quote'],
    schema: TEXT_CARD_JSON_SCHEMA,
    confirm: 'apply'
  },
  {
    id: 'plugin.ledger-parse',
    label: '自然语言记账',
    description: '规则未命中时解析口语消费记录',
    icon: 'wallet',
    group: 'plugin',
    surfaces: ['plugin:builtin.smart-ledger'],
    input: 'free',
    output: 'json',
    tier: 'fast',
    prompt: (ctx) =>
      `${AI_PROMPTS_ZH['plugin.ledger-parse-json']}${
        ctx?.referenceDateTime ? `\n当前日期：${ctx.referenceDateTime}` : ''
      }`,
    schema: LEDGER_JSON_SCHEMA,
    confirm: 'always'
  },
  {
    id: 'plugin.ledger-analyze',
    label: '消费结构分析',
    description: '分析月度支出特征并给出温和优化建议',
    icon: 'wallet',
    group: 'plugin',
    surfaces: ['panel', 'plugin:builtin.smart-ledger'],
    input: 'plugin',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['plugin.ledger-analyze'],
    confirm: 'none',
    legacyTaskKind: 'summary'
  },

  // ==================== Agent ====================
  {
    id: 'agent.workspace',
    label: '智能工作台操作',
    shortLabel: '助手操作',
    description: '查阅笔记、提醒与标签，生成可确认撤销的批量操作计划',
    icon: 'bot',
    group: 'agent',
    surfaces: ['panel'],
    input: 'free',
    output: 'markdown',
    tier: 'main',
    prompt: () => AI_PROMPTS_ZH['agent.workspace'],
    confirm: 'always',
    legacyTaskKind: 'chat'
  }
]

const CAPABILITY_BY_ID = new Map<string, AiCapability>(AI_CAPABILITIES.map((c) => [c.id, c]))

export function getAiCapability(id: string): AiCapability | undefined {
  return CAPABILITY_BY_ID.get(id)
}

export function listAiCapabilitiesForSurface(surface: AiSurface): AiCapability[] {
  return AI_CAPABILITIES.filter((c) => c.surfaces.includes(surface))
}

const PLUGIN_PRESET_TO_CAPABILITY: Record<PluginToAiTaskPreset, string> = {
  'ocr-to-tasks': 'plugin.ocr-to-tasks',
  'diff-summary': 'plugin.diff-summary',
  'sql-analyze': 'plugin.sql-analyze',
  'log-diagnose': 'plugin.log-diagnose',
  'api-analyze': 'plugin.api-analyze',
  'data-compare-summary': 'plugin.data-compare',
  'json-explain': 'plugin.json-explain',
  'file-analyze': 'plugin.file-analyze'
}

export function getPluginHandoffCapability(preset: PluginToAiTaskPreset): AiCapability {
  const id = PLUGIN_PRESET_TO_CAPABILITY[preset] ?? 'plugin.file-analyze'
  return CAPABILITY_BY_ID.get(id) ?? AI_CAPABILITIES[0]
}

/**
 * Extracts a JSON object from raw LLM output (supports raw JSON, ```json ... ``` fences,
 * or first balanced {...} block).
 */
export function extractJsonPayload(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, error: '模型返回为空' }

  const candidates: string[] = []
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi
  let m: RegExpExecArray | null
  while ((m = fenceRe.exec(trimmed)) !== null) {
    if (m[1]?.trim()) candidates.push(m[1].trim())
  }
  candidates.push(trimmed)

  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1))
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, value: parsed as Record<string, unknown> }
      }
    } catch {
      // try next candidate
    }
  }
  return { ok: false, error: '无法从模型输出中解析有效 JSON 对象' }
}

/**
 * Zero-dependency structural JSON validator used by aiJobs before accepting structured outputs.
 */
export function validateJsonAgainstSchema(
  value: Record<string, unknown>,
  schema: AiJsonSchema
): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = []
  for (const [key, rule] of Object.entries(schema.fields)) {
    const fieldVal = value[key]
    if (fieldVal === undefined || fieldVal === null) {
      if (rule.required) errors.push(`缺少必填字段 "${key}"`)
      continue
    }
    if (rule.type === 'array') {
      if (!Array.isArray(fieldVal)) {
        errors.push(`字段 "${key}" 必须为数组`)
        continue
      }
      if (rule.minItems !== undefined && fieldVal.length < rule.minItems) {
        errors.push(`字段 "${key}" 至少需要 ${rule.minItems} 项`)
      }
      if (rule.maxItems !== undefined && fieldVal.length > rule.maxItems) {
        errors.push(`字段 "${key}" 最多允许 ${rule.maxItems} 项`)
      }
      if (rule.itemType) {
        for (let i = 0; i < fieldVal.length; i++) {
          const item = fieldVal[i]
          const bad =
            rule.itemType === 'object'
              ? !item || typeof item !== 'object' || Array.isArray(item)
              : typeof item !== rule.itemType
          if (bad) {
            errors.push(`字段 "${key}[${i}]" 类型应为 ${rule.itemType}`)
            break
          }
        }
      }
    } else if (rule.type === 'object') {
      if (typeof fieldVal !== 'object' || Array.isArray(fieldVal)) {
        errors.push(`字段 "${key}" 必须为对象`)
      }
    } else if (typeof fieldVal !== rule.type) {
      errors.push(`字段 "${key}" 类型应为 ${rule.type}`)
    } else {
      if (rule.type === 'string') {
        const str = fieldVal as string
        if (rule.minLength !== undefined && str.trim().length < rule.minLength) {
          errors.push(`字段 "${key}" 长度不能少于 ${rule.minLength}`)
        }
        if (rule.maxLength !== undefined && str.length > rule.maxLength) {
          errors.push(`字段 "${key}" 长度不能超过 ${rule.maxLength}`)
        }
      }
      if (rule.enum && !rule.enum.includes(fieldVal as string | number | boolean)) {
        errors.push(`字段 "${key}" 取值不在允许范围内`)
      }
    }
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors }
}
