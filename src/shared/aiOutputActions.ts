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
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const tasks: string[] = []
  const seen = new Set<string>()
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const ch = marker[0] as '`' | '~'
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = marker.length
      } else if (fenceChar === ch && marker.length >= fenceLen && trimmed === ch.repeat(marker.length)) {
        fenceChar = null
        fenceLen = 0
      }
      continue
    }
    if (fenceChar) continue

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
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const tags: string[] = []
  const seen = new Set<string>()
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0

  const pushTag = (raw: string) => {
    const clean = raw.replace(/^#+/, '').replace(/^[「『"']|[」』"'.,;，。；、:：]+$/g, '').trim()
    if (!clean || clean.length > 24) return
    if (/^\d+$/.test(clean) || HEX_COLOR_RE.test(clean)) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    tags.push(clean)
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const ch = marker[0] as '`' | '~'
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = marker.length
      } else if (fenceChar === ch && marker.length >= fenceLen && trimmed === ch.repeat(marker.length)) {
        fenceChar = null
        fenceLen = 0
      }
      continue
    }
    if (fenceChar) continue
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
