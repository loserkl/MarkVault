import { scanMarkdownLines } from './ai/markdownScan'

export interface VaultRefNote {
  id: string
  title: string
  contentMd: string
  source: 'manual' | 'rag'
}

export interface CustomAiPrompt {
  id: string
  label: string
  instruction: string
}

export const DEFAULT_CUSTOM_AI_PROMPT_TEMPLATES: readonly Omit<CustomAiPrompt, 'id'>[] = [
  {
    label: '转周报',
    instruction: '请把下方材料整理成精炼的工作周报，分为「本周完成」「推进中」「下周计划」三段，突出关键产出。'
  },
  {
    label: '代码评审',
    instruction: '请从正确性、边界条件、并发/性能、可维护性四个角度评审下方代码或方案，按严重程度给出具体修改建议。'
  },
  {
    label: '提炼决策',
    instruction: '请从下方讨论或记录中提取已确认结论、待定问题与对应负责人，以表格和要点清单呈现。'
  }
]

const HEX_COLOR_RE = /^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/**
 * Extracts deduplicated unchecked Markdown checklist items (`- [ ] ...`) outside fenced code blocks.
 */
export function extractAiChecklistTasks(markdown: string, limit = 20): string[] {
  if (!markdown) return []
  const tasks: string[] = []
  const seen = new Set<string>()

  for (const { line: rawLine, inFence } of scanMarkdownLines(markdown)) {
    if (inFence) continue

    const m = /^\s*(?:[-*+]|\d+\.)\s+\[\s\]\s+(.+)$/.exec(rawLine)
    if (!m) continue
    const cleaned = m[1]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
    if (!cleaned || cleaned.length > 160) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tasks.push(cleaned)
    if (tasks.length >= limit) break
  }

  return tasks
}

/**
 * Extracts clean tag suggestions (`#tag` tokens or explicit `标签：...` lines) outside code fences,
 * ignoring Markdown headings (`# Title`) and hex color codes (`#3b82f6`).
 */
export function extractAiSuggestedTags(markdown: string, limit = 10): string[] {
  if (!markdown) return []
  const tags: string[] = []
  const seen = new Set<string>()

  const pushTag = (raw: string) => {
    const clean = raw.replace(/^#+/, '').replace(/^[「『"']|[」』"'.,;，。；、:：]+$/g, '').trim()
    if (!clean || clean.length > 24) return
    if (/^\d+$/.test(clean) || HEX_COLOR_RE.test(clean)) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    tags.push(clean)
  }

  for (const { line: rawLine, trimmed, inFence } of scanMarkdownLines(markdown)) {
    if (inFence) continue
    // Skip Markdown ATX headings
    if (/^#{1,6}\s+/.test(trimmed)) continue

    // Explicit tag lines like "推荐标签：架构、数据库、Java" or "**标签**：#效率 #总结"
    const labelLine = /^(?:[-*•]\s*)?(?:\*\*)?(?:推荐标签|建议标签|标签|Tags?)(?:\*\*)?\s*[:：]\s*(.+)$/i.exec(trimmed)
    if (labelLine) {
      for (const token of labelLine[1].split(/[、,，/|\s]+/)) {
        const cleaned = token.replace(/[`*]/g, '').trim()
        if (cleaned) pushTag(cleaned)
        if (tags.length >= limit) return tags
      }
      continue
    }

    // Inline #tag tokens (must start at line start or after whitespace/punctuation, not inside URLs)
    const inlineRe = /(?:^|[\s,，。、；;(（【「])#([\u4e00-\u9fa5A-Za-z0-9_-]{1,24})(?=$|[\s,，。、；;.)）】」!?！？])/g
    let match: RegExpExecArray | null
    while ((match = inlineRe.exec(rawLine)) !== null) {
      pushTag(match[1])
      if (tags.length >= limit) return tags
    }
  }

  return tags
}

const RAG_STOP_PHRASES = [
  '从知识库里',
  '从知识库中',
  '根据我的笔记',
  '请帮我',
  '请根据',
  '根据笔记',
  '从知识库',
  '知识库里',
  '知识库中',
  '总结一下',
  '整理一下',
  '笔记里',
  '笔记中',
  '查一下',
  '找一下',
  '看一下',
  '告诉我',
  '有哪些',
  '有什么',
  '是什么',
  '怎么写',
  '怎么做',
  '帮我',
  '请问',
  '如何',
  '关于',
  '相关',
  '内容',
  '信息'
]

/**
 * Extracts high-signal keywords from a natural-language question for local vault FTS retrieval.
 */
export function extractVaultRagKeywords(question: string): string {
  let text = question.trim()
  if (!text) return ''
  for (const phrase of RAG_STOP_PHRASES) {
    text = text.replaceAll(phrase, ' ')
  }
  text = text
    .replace(/[？?！!。，,、；;：:"'“”‘’()（）【】[\]{}<>《》]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return question.trim().slice(0, 60)
  return text.slice(0, 80)
}

/**
 * Formats multiple referenced vault notes into a bounded, structured context block
 * so each note gets fair budget and total outbound size stays predictable.
 */
export function buildVaultKnowledgeMaterial(
  refs: readonly VaultRefNote[],
  maxTotalChars = 10_000
): { text: string; truncatedNote?: string } {
  const usable = refs.filter((r) => r.contentMd.trim().length > 0)
  if (usable.length === 0) return { text: '' }

  const perNoteBudget = Math.max(900, Math.floor(maxTotalChars / usable.length))
  const parts: string[] = []
  let truncatedCount = 0

  for (const ref of usable) {
    const title = ref.title.trim() || '无标题笔记'
    const body = ref.contentMd.trim()
    const tag = ref.source === 'rag' ? '知识库检索' : '手动引用'
    if (body.length > perNoteBudget) {
      truncatedCount++
      parts.push(`### 《${title}》（${tag} · 已截取前 ${perNoteBudget} 字）\n${body.slice(0, perNoteBudget)}…`)
    } else {
      parts.push(`### 《${title}》（${tag}）\n${body}`)
    }
  }

  return {
    text: parts.join('\n\n---\n\n'),
    truncatedNote:
      truncatedCount > 0 ? `${truncatedCount} 篇引用笔记已按上下文预算截断` : undefined
  }
}

export interface AiFollowUpSuggestion {
  id: string
  label: string
  prompt: string
}

/**
 * Deterministically derives 3 contextual next-step follow-up actions from the latest AI reply
 * (zero extra tokens spent) so users can refine, visualize, or convert any answer in 1 click.
 */
export function suggestAiFollowUps(
  replyText: string,
  options?: { hasMultiNotes?: boolean }
): AiFollowUpSuggestion[] {
  const clean = (replyText || '').trim()
  if (clean.length < 24) return []

  const hasMermaid = /```mermaid\b/i.test(clean)
  const hasCode = /```(?!mermaid\b)[a-z0-9_+-]*\n/i.test(clean)
  const hasTable = /^\|.+\|\s*\n\|\s*:?-{2,}/m.test(clean)
  const hasChecklist = /^\s*[-*]\s+\[\s\]\s+/m.test(clean)

  const out: AiFollowUpSuggestion[] = []
  const push = (item: AiFollowUpSuggestion) => {
    if (out.length < 3 && !out.some((x) => x.id === item.id)) out.push(item)
  }

  if (options?.hasMultiNotes) {
    push({
      id: 'compare',
      label: '对比异同并融合',
      prompt: '请结合前面引用的多篇笔记，用 Markdown 表格对比各篇核心观点异同，并综合成一份融合结论。'
    })
  }

  if (hasCode) {
    push({
      id: 'code-edge',
      label: '查边界与隐患',
      prompt: '请检查上面代码可能存在的边界条件、异常输入或性能隐患，并给出更稳健的改进版本。'
    })
    push({
      id: 'code-test',
      label: '补充测试用例',
      prompt: '请为上面代码补充覆盖正常路径与关键边界场景的单元测试用例。'
    })
    push({
      id: 'code-explain',
      label: '通俗讲清原理',
      prompt: '请用简洁清晰的分步说明解释上面代码的核心原理与关键设计取舍。'
    })
    return out
  }

  if (hasMermaid) {
    push({
      id: 'diagram-steps',
      label: '转为分步说明',
      prompt: '请把上面的流程图/图表拆解为清晰的分步操作说明与关键注意事项。'
    })
    push({
      id: 'diagram-table',
      label: '整理成对比表',
      prompt: '请将上面图表中的关键阶段、输入输出与责任项整理为 Markdown 表格。'
    })
    push({
      id: 'diagram-optimize',
      label: '找瓶颈与优化',
      prompt: '请审视上面流程中容易卡壳或出错的环节，提出 3 条具体优化建议。'
    })
    return out
  }

  if (hasTable) {
    if (!hasChecklist) {
      push({
        id: 'to-tasks',
        label: '提取待办清单',
        prompt: '请把上面表格/内容中最关键的执行项提炼为标准 Markdown 任务清单（- [ ] 格式）。'
      })
    }
    push({
      id: 'risks',
      label: '补充风险与对策',
      prompt: '请基于上述内容补充 3~5 条最容易被忽略的潜在风险及对应缓解措施。'
    })
    push({
      id: 'translate-en',
      label: '输出英文版',
      prompt: '请将上面内容翻译为地道、专业、可直接用于文档或邮件的英文版本，保持原有 Markdown 格式。'
    })
    return out
  }

  if (clean.length > 260) {
    push({
      id: 'tldr',
      label: '压缩成 3 条要点',
      prompt: '请将上面回答提炼成 1 句核心结论 + 3 条最关键的精简要点，去掉所有次要细节。'
    })
  } else {
    push({
      id: 'expand',
      label: '展开具体示例',
      prompt: '请对上面回答展开补充具体实例、落地步骤与常见误区。'
    })
  }
  push({
    id: 'to-table',
    label: '整理成表格',
    prompt: '请将上面内容的核心信息重新梳理为清晰易读的 Markdown 对比表格。'
  })
  push({
    id: 'to-mermaid',
    label: '画成流程图',
    prompt: '请把上面内容的核心结构或流程转化为标准 Mermaid 流程图代码块（```mermaid）。'
  })

  return out
}
