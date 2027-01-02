import crypto from 'node:crypto'
import type {
  AiActionPlan,
  AiChatMessage,
  AiImageAspectRatio,
  AiImageGenerationResult,
  AiImageStylePreset,
  AiPendingActionItem,
  AiPendingActionKind,
  AiReasoningEffort,
  AiTokenUsage,
  AiToolCall,
  AiToolTraceItem
} from '../../shared/types'
import { extractJsonPayload } from '../../shared/ai/capabilities'
import { runGatewayStream, type ResolvedAiTarget } from './aiGateway'
import type { AiFetchFn, AiToolDefinition } from './providers/types'

export const MAX_AGENT_TOOL_ROUNDS = 8

export interface AgentToolNoteSummary {
  id: string
  title: string
  folderId?: string | null
  tags?: string[]
  updatedAt?: number
  isLocked?: boolean
  isDeleted?: boolean
}

export interface AgentToolNoteDetail extends AgentToolNoteSummary {
  contentMd: string
}

export interface AgentToolReminderSummary {
  id: string
  title: string
  status: string
  dueAt?: number | null
}

export interface AgentWorkspaceAdapter {
  searchNotes: (query: string, limit?: number) => AgentToolNoteSummary[]
  listNotes: (limit?: number) => AgentToolNoteSummary[]
  getNote: (noteId: string) => AgentToolNoteDetail | null
  listReminders: () => AgentToolReminderSummary[]
  listTags: () => Array<{ name: string; count: number }>
  listFolders?: () => Array<{ id: string; name: string; parentId?: string | null }>
  createNote: (params: { title: string; contentMd: string; tags?: string[] }) => { id: string; title: string }
  appendToNote: (params: { noteId: string; appendMd: string }) => { prevContent: string } | null
  updateNoteContent?: (params: { noteId: string; findText: string; replaceText: string }) => { prevContent: string } | null
  restoreNoteContent: (noteId: string, contentMd: string) => boolean
  deleteNotePermanentlyOrTrash: (noteId: string) => boolean
  addTagsToNote: (noteId: string, tags: string[]) => { prevTags: string[] } | null
  setNoteTags: (noteId: string, tags: string[]) => boolean
  createReminder: (params: { title: string; dueAt?: number | null; note?: string }) => { id: string }
  deleteReminder: (id: string) => boolean
  listPlugins?: () => Array<{
    id: string
    name: string
    description: string
    kind: string
    enabled: boolean
    aiGenerated?: boolean
  }>
  installHtmlPlugin?: (params: {
    id: string
    name: string
    description: string
    htmlSource: string
    category?: 'developer' | 'data' | 'text' | 'format'
    icon?: string
  }) => { id: string; name: string }
  uninstallPlugin?: (pluginId: string) => boolean
}

export const AI_WORKSPACE_TOOLS: readonly AiToolDefinition[] = [
  {
    name: 'search_notes',
    description: '按关键词检索知识库中未加锁的笔记列表（返回 id、标题、标签）',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词，留空返回最近笔记' },
        limit: { type: 'number', description: '返回数量上限（1-15）' }
      }
    }
  },
  {
    name: 'read_note',
    description: '读取某篇未加锁笔记的正文内容（返回标题、标签和截断后的正文）',
    parameters: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: '笔记 ID' }
      },
      required: ['noteId']
    }
  },
  {
    name: 'list_reminders',
    description: '列出当前待办与日程提醒',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'list_tags',
    description: '列出知识库中已有标签及使用次数',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'list_folders',
    description: '列出知识库中的目录结构（id、名称、父目录）',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'search_by_tag',
    description: '按标签名筛选知识库中未加锁的笔记列表',
    parameters: {
      type: 'object',
      properties: {
        tag: { type: 'string', description: '标签名（不需要 # 前缀）' },
        limit: { type: 'number', description: '返回数量上限（1-15）' }
      },
      required: ['tag']
    }
  },
  {
    name: 'generate_image',
    description: '调用 AI 生图模型生成配图、封面或插画并自动保存到知识库附件目录，返回可直接嵌入回答或笔记的 Markdown 图片链接',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '详细的画面描述提示词（主体、构图、风格、配色）' },
        aspectRatio: {
          type: 'string',
          enum: ['1:1', '16:9', '9:16', '4:3', '3:4'],
          description: '画面比例，默认 16:9 或 1:1'
        },
        style: {
          type: 'string',
          enum: ['auto', 'illustration', 'infographic', 'photo', '3d', 'watercolor', 'cyber'],
          description: '可选视觉风格预设'
        }
      },
      required: ['prompt']
    }
  },
  {
    name: 'create_note',
    description: '提议新建一篇笔记（不会直接写入，将加入操作卡片等待用户确认）',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '笔记标题' },
        contentMd: { type: 'string', description: 'Markdown 正文' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签列表' }
      },
      required: ['title', 'contentMd']
    }
  },
  {
    name: 'append_to_note',
    description: '提议向某篇未加锁笔记末尾追加 Markdown 内容（加入操作卡片待确认）',
    parameters: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: '目标笔记 ID' },
        appendMd: { type: 'string', description: '追加的 Markdown 内容' }
      },
      required: ['noteId', 'appendMd']
    }
  },
  {
    name: 'update_note',
    description: '提议局部替换某篇未加锁笔记中的指定原文片段（加入操作卡片待确认，可一键撤销）',
    parameters: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: '目标笔记 ID' },
        findText: { type: 'string', description: '笔记中需要被替换的精确原文片段' },
        replaceText: { type: 'string', description: '替换后的新 Markdown 内容' }
      },
      required: ['noteId', 'findText', 'replaceText']
    }
  },
  {
    name: 'add_tags',
    description: '提议给某篇未加锁笔记添加标签（加入操作卡片待确认）',
    parameters: {
      type: 'object',
      properties: {
        noteId: { type: 'string', description: '目标笔记 ID' },
        tags: { type: 'array', items: { type: 'string' }, description: '要添加的标签名数组' }
      },
      required: ['noteId', 'tags']
    }
  },
  {
    name: 'create_reminder',
    description: '提议创建一条待办或定时提醒（加入操作卡片待确认）',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '提醒标题' },
        dueAt: { type: 'string', description: '可选 ISO 日期时间或 YYYY-MM-DD HH:mm' },
        note: { type: 'string', description: '可选备注' }
      },
      required: ['title']
    }
  },
  {
    name: 'list_plugins',
    description: '列出 MarkVault 中当前已安装的内置与本地 AI 插件',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'create_plugin',
    description:
      '提议创建并安装一个单文件离线 HTML/CSS/JS 插件到 MarkVault（加入操作卡片，用户一键确认即可安装并打开）。HTML 必须自包含、零外链/CDN、无网络请求（离线 CSP connect-src none）。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '可选英文插件 ID，如 ai.countdown（会自动规范为 ai.* 前缀）' },
        name: { type: 'string', description: '简洁的中文或英文插件名称（不超过 40 字）' },
        description: { type: 'string', description: '一句话功能简介' },
        category: {
          type: 'string',
          enum: ['developer', 'data', 'text', 'format'],
          description: '分类，默认 format'
        },
        icon: { type: 'string', description: '可选图标名，默认 sparkles' },
        htmlSource: {
          type: 'string',
          description: '完整的单文件 HTML 源码（含 <!DOCTYPE html>、<style>、<script>，禁止外链资源与 fetch）'
        }
      },
      required: ['name', 'htmlSource']
    }
  }
]

const WRITE_TOOL_NAMES = new Set<AiPendingActionKind>([
  'create_note',
  'append_to_note',
  'update_note',
  'add_tags',
  'create_reminder',
  'create_plugin'
])

function stripOuterHtmlFence(raw: string): string {
  const trimmed = raw.trim()
  const fence = /^```(?:html|htm)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed)
  return fence ? fence[1].trim() : trimmed
}

function normalizeAiPluginId(rawId: unknown, fallbackName: string): string {
  const base = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : fallbackName
  let slug = base
    .toLowerCase()
    .replace(/^builtin\./i, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/[-_.]{2,}/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
  if (!slug || slug.length < 2) {
    slug = `tool-${crypto.randomUUID().slice(0, 8)}`
  }
  if (!slug.startsWith('ai.')) {
    slug = `ai.${slug.replace(/^ai[-_]/i, '')}`
  }
  slug = slug.slice(0, 64).replace(/[-_.]+$/g, '')
  if (!/^[a-zA-Z0-9._-]{2,64}$/.test(slug) || slug.startsWith('builtin.')) {
    return `ai.tool-${crypto.randomUUID().slice(0, 8)}`
  }
  return slug
}

function safeParseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}') as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // ignore malformed tool args
  }
  return {}
}

function stageWriteAction(
  name: AiPendingActionKind,
  args: Record<string, unknown>,
  workspace: AgentWorkspaceAdapter
): { item?: AiPendingActionItem; toolResponse: string } {
  const id = `act_${crypto.randomUUID().slice(0, 8)}`
  if (name === 'create_note') {
    const title = String(args.title || 'AI 整理笔记').trim().slice(0, 120)
    const contentMd = String(args.contentMd || '').trim()
    const tags = Array.isArray(args.tags) ? args.tags.map(String).filter(Boolean).slice(0, 10) : []
    if (!contentMd) return { toolResponse: '忽略：contentMd 为空' }
    return {
      item: {
        id,
        kind: 'create_note',
        title: `新建笔记《${title}》`,
        detail: `${contentMd.slice(0, 120)}${contentMd.length > 120 ? '…' : ''}${tags.length ? ` · 标签：${tags.join(', ')}` : ''}`,
        payload: { title, contentMd, tags }
      },
      toolResponse: JSON.stringify({ staged: true, actionId: id, note: '已加入待确认操作卡片' })
    }
  }

  if (name === 'append_to_note') {
    const noteId = String(args.noteId || '').trim()
    const appendMd = String(args.appendMd || '').trim()
    const target = noteId ? workspace.getNote(noteId) : null
    if (!target || target.isLocked || target.isDeleted) {
      return { toolResponse: JSON.stringify({ error: '目标笔记不存在或已加锁，已拒绝' }) }
    }
    return {
      item: {
        id,
        kind: 'append_to_note',
        title: `追加内容到《${target.title || '无标题笔记'}》`,
        detail: `+ ${appendMd.slice(0, 140)}${appendMd.length > 140 ? '…' : ''}`,
        payload: { noteId, appendMd, noteTitle: target.title }
      },
      toolResponse: JSON.stringify({ staged: true, actionId: id, note: '已加入待确认操作卡片' })
    }
  }

  if (name === 'update_note') {
    const noteId = String(args.noteId || '').trim()
    const findText = String(args.findText || '')
    const replaceText = String(args.replaceText ?? '')
    const target = noteId ? workspace.getNote(noteId) : null
    if (!target || target.isLocked || target.isDeleted) {
      return { toolResponse: JSON.stringify({ error: '目标笔记不存在或已加锁，已拒绝' }) }
    }
    if (!findText.trim() || !target.contentMd.includes(findText)) {
      return { toolResponse: JSON.stringify({ error: '未在目标笔记中找到精确匹配的 findText，请先调用 read_note 核对原文' }) }
    }
    return {
      item: {
        id,
        kind: 'update_note',
        title: `局部更新《${target.title || '无标题笔记'}》`,
        detail: `${findText.slice(0, 60).replace(/\s+/g, ' ')} → ${replaceText.slice(0, 80).replace(/\s+/g, ' ')}`,
        payload: { noteId, findText, replaceText, noteTitle: target.title }
      },
      toolResponse: JSON.stringify({ staged: true, actionId: id, note: '已加入待确认操作卡片' })
    }
  }

  if (name === 'add_tags') {
    const noteId = String(args.noteId || '').trim()
    const tags = Array.isArray(args.tags) ? args.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean) : []
    const target = noteId ? workspace.getNote(noteId) : null
    if (!target || target.isLocked || target.isDeleted || tags.length === 0) {
      return { toolResponse: JSON.stringify({ error: '目标笔记不可访问或标签为空' }) }
    }
    return {
      item: {
        id,
        kind: 'add_tags',
        title: `为《${target.title || '无标题笔记'}》添加标签`,
        detail: tags.map((t) => `#${t}`).join(' '),
        payload: { noteId, tags, noteTitle: target.title }
      },
      toolResponse: JSON.stringify({ staged: true, actionId: id, note: '已加入待确认操作卡片' })
    }
  }

  if (name === 'create_reminder') {
    const title = String(args.title || '').trim().slice(0, 140)
    const dueAtStr = typeof args.dueAt === 'string' && args.dueAt.trim() ? args.dueAt.trim() : undefined
    const parsedDue = dueAtStr ? Date.parse(dueAtStr.replace(' ', 'T')) : NaN
    const dueAt = Number.isFinite(parsedDue) ? parsedDue : null
    const note = typeof args.note === 'string' ? args.note.trim().slice(0, 200) : ''
    if (!title) return { toolResponse: JSON.stringify({ error: '提醒标题为空' }) }
    return {
      item: {
        id,
        kind: 'create_reminder',
        title: `创建提醒「${title}」`,
        detail: dueAtStr ? `时间：${dueAtStr}${note ? ` · ${note}` : ''}` : note || '待办事项',
        payload: { title, dueAt, note }
      },
      toolResponse: JSON.stringify({ staged: true, actionId: id, note: '已加入待确认操作卡片' })
    }
  }

  if (name === 'create_plugin') {
    const pluginName = String(args.name || '').trim().slice(0, 40)
    const description = String(args.description || '').trim().slice(0, 140)
    const rawHtml = typeof args.htmlSource === 'string' ? args.htmlSource : typeof args.html === 'string' ? args.html : ''
    const htmlSource = stripOuterHtmlFence(rawHtml)
    if (!pluginName) return { toolResponse: JSON.stringify({ error: '插件名称 name 不能为空' }) }
    const rawIdArg = typeof args.id === 'string' ? args.id.trim() : ''
    if (rawIdArg.toLowerCase().startsWith('builtin.')) {
      return { toolResponse: JSON.stringify({ error: '插件 id 不得使用 builtin.* 保留前缀' }) }
    }
    const byteLen = Buffer.byteLength(htmlSource, 'utf8')
    if (htmlSource.length < 20) {
      return { toolResponse: JSON.stringify({ error: 'htmlSource 内容过短，请提供完整的单文件 HTML 插件源码' }) }
    }
    if (byteLen > 300 * 1024) {
      return { toolResponse: JSON.stringify({ error: 'htmlSource 超过 300 KB 上限，请精简源码后重试' }) }
    }
    const pluginId = normalizeAiPluginId(rawIdArg, pluginName)
    const category =
      args.category === 'developer' || args.category === 'data' || args.category === 'text' || args.category === 'format'
        ? args.category
        : 'format'
    const icon = typeof args.icon === 'string' && args.icon.trim() ? args.icon.trim() : 'sparkles'
    return {
      item: {
        id,
        kind: 'create_plugin',
        title: `安装本地插件「${pluginName}」`,
        detail: `${description || '单文件离线交互插件'} · ${(byteLen / 1024).toFixed(1)} KB`,
        payload: { id: pluginId, name: pluginName, description, htmlSource, category, icon }
      },
      toolResponse: JSON.stringify({ staged: true, actionId: id, pluginId, note: '已生成一键安装卡片，等待用户确认安装' })
    }
  }

  return { toolResponse: JSON.stringify({ error: `未知写入工具: ${name}` }) }
}

function runReadTool(
  name: string,
  args: Record<string, unknown>,
  workspace: AgentWorkspaceAdapter
): { trace: AiToolTraceItem; toolResponse: string } {
  const traceId = `tr_${crypto.randomUUID().slice(0, 8)}`
  if (name === 'search_notes') {
    const query = String(args.query || '').trim()
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8))
    const raw = query ? workspace.searchNotes(query, limit) : workspace.listNotes(limit)
    const visible = raw
      .filter((n) => !n.isLocked && !n.isDeleted)
      .slice(0, limit)
      .map((n) => ({ id: n.id, title: n.title, tags: n.tags ?? [] }))
    return {
      trace: {
        id: traceId,
        name,
        kind: 'read',
        resultCount: visible.length,
        summary: query ? `检索「${query}」找到 ${visible.length} 篇笔记` : `浏览最近 ${visible.length} 篇笔记`
      },
      toolResponse: JSON.stringify({ notes: visible })
    }
  }

  if (name === 'read_note') {
    const noteId = String(args.noteId || '').trim()
    const note = noteId ? workspace.getNote(noteId) : null
    if (!note || note.isLocked || note.isDeleted) {
      return {
        trace: { id: traceId, name, kind: 'read', summary: '跳过不可访问或已加锁笔记', resultCount: 0 },
        toolResponse: JSON.stringify({ error: '该笔记不存在或已加锁，无法读取' })
      }
    }
    return {
      trace: { id: traceId, name, kind: 'read', summary: `阅读了《${note.title || '无标题笔记'}》`, resultCount: 1 },
      toolResponse: JSON.stringify({
        id: note.id,
        title: note.title,
        tags: note.tags ?? [],
        contentMd: note.contentMd.slice(0, 5000)
      })
    }
  }

  if (name === 'list_reminders') {
    const list = workspace.listReminders().slice(0, 30)
    return {
      trace: { id: traceId, name, kind: 'read', summary: `查看了 ${list.length} 条待办与提醒`, resultCount: list.length },
      toolResponse: JSON.stringify({ reminders: list })
    }
  }

  if (name === 'list_tags') {
    const tags = workspace.listTags().slice(0, 50)
    return {
      trace: { id: traceId, name, kind: 'read', summary: `查看了 ${tags.length} 个标签`, resultCount: tags.length },
      toolResponse: JSON.stringify({ tags })
    }
  }

  if (name === 'list_folders') {
    const folders = (workspace.listFolders?.() ?? []).slice(0, 50)
    return {
      trace: {
        id: traceId,
        name,
        kind: 'read',
        summary: `查看了 ${folders.length} 个目录`,
        resultCount: folders.length
      },
      toolResponse: JSON.stringify({ folders })
    }
  }

  if (name === 'search_by_tag') {
    const tag = String(args.tag || '').replace(/^#/, '').trim().toLowerCase()
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 10))
    const all = workspace.listNotes(120)
    const matched = all
      .filter(
        (n) =>
          !n.isLocked &&
          !n.isDeleted &&
          (n.tags ?? []).some((t) => t.toLowerCase() === tag || t.toLowerCase().includes(tag))
      )
      .slice(0, limit)
      .map((n) => ({ id: n.id, title: n.title, tags: n.tags ?? [] }))
    return {
      trace: {
        id: traceId,
        name,
        kind: 'read',
        resultCount: matched.length,
        summary: `按标签 #${tag || '*'} 找到 ${matched.length} 篇笔记`
      },
      toolResponse: JSON.stringify({ notes: matched })
    }
  }

  if (name === 'list_plugins') {
    const plugins = (workspace.listPlugins?.() ?? []).slice(0, 40)
    return {
      trace: {
        id: traceId,
        name,
        kind: 'read',
        resultCount: plugins.length,
        summary: `查看了 ${plugins.length} 个已安装插件`
      },
      toolResponse: JSON.stringify({ plugins })
    }
  }

  return {
    trace: { id: traceId, name, kind: 'read', summary: `未知工具 ${name}`, resultCount: 0 },
    toolResponse: JSON.stringify({ error: `未知工具 ${name}` })
  }
}

/**
 * Runs a bounded agentic tool-calling loop (max 8 rounds):
 * - Read tools execute automatically and emit collapsible `onToolTrace` events.
 * - Write tools are NEVER written immediately; they accumulate into an `AiActionPlan`
 *   emitted via `onActionPlan` for explicit user confirmation & undo.
 * - Also parses JSON action plans if the model does not support native function calling.
 */
export async function runAgentToolLoop(params: {
  target: ResolvedAiTarget
  messages: AiChatMessage[]
  workspace: AgentWorkspaceAdapter
  toolScope?: 'all' | 'plugins-only'
  redactSensitive?: boolean
  reasoningEffort?: AiReasoningEffort
  signal?: AbortSignal
  fetchFn?: AiFetchFn
  usageDir?: string
  generateImage?: (input: {
    prompt: string
    aspectRatio?: AiImageAspectRatio
    style?: AiImageStylePreset
  }) => Promise<AiImageGenerationResult>
  onDelta: (delta: string) => void
  onReasoningDelta?: (delta: string) => void
  onUsage?: (usage: AiTokenUsage) => void
  onToolTrace?: (trace: AiToolTraceItem) => void
  onActionPlan?: (plan: AiActionPlan) => void
}): Promise<{ fullText: string; fullReasoning: string; usage?: AiTokenUsage; plan?: AiActionPlan }> {
  const workingMessages: AiChatMessage[] = [...params.messages]
  const pendingItems: AiPendingActionItem[] = []
  let finalText = ''
  let fullReasoning = ''
  let totalUsage: AiTokenUsage | undefined
  let toolCallsUsed = 0
  const toolScope = params.toolScope ?? 'all'

  for (let round = 0; round < MAX_AGENT_TOOL_ROUNDS; round++) {
    let roundToolCalls: AiToolCall[] = []
    let roundText = ''

    const activeTools = AI_WORKSPACE_TOOLS.filter((t) => {
      if (toolScope === 'plugins-only' && t.name !== 'list_plugins' && t.name !== 'create_plugin') {
        return false
      }
      if (t.name === 'generate_image' && !params.generateImage) return false
      if (t.name === 'list_plugins' && !params.workspace.listPlugins) return false
      if (t.name === 'create_plugin' && !params.workspace.installHtmlPlugin) return false
      return true
    })

    const invokeStream = (tools: AiToolDefinition[] | undefined) =>
      runGatewayStream({
        target: params.target,
        messages: workingMessages,
        capability: 'agent.workspace',
        surface: 'panel',
        redactSensitive: params.redactSensitive,
        reasoningEffort: params.reasoningEffort,
        tools,
        signal: params.signal,
        fetchFn: params.fetchFn,
        usageDir: params.usageDir,
        onDelta: (d) => {
          roundText += d
          params.onDelta(d)
        },
        onReasoningDelta: (r) => {
          fullReasoning += r
          params.onReasoningDelta?.(r)
        },
        onUsage: (u) => {
          const nextUsage = totalUsage
            ? {
                promptTokens: (totalUsage.promptTokens ?? 0) + (u.promptTokens ?? 0),
                completionTokens: (totalUsage.completionTokens ?? 0) + (u.completionTokens ?? 0),
                totalTokens:
                  (totalUsage.totalTokens ?? (totalUsage.promptTokens ?? 0) + (totalUsage.completionTokens ?? 0)) +
                  (u.totalTokens ?? (u.promptTokens ?? 0) + (u.completionTokens ?? 0))
              }
            : u
          totalUsage = nextUsage
          params.onUsage?.(nextUsage)
        },
        onToolCalls: (calls) => {
          roundToolCalls = calls
        }
      })

    try {
      await invokeStream(activeTools.length > 0 ? activeTools : undefined)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const isToolRejected =
        round === 0 &&
        !roundText &&
        !fullReasoning &&
        activeTools.length > 0 &&
        /tool|function/i.test(msg) &&
        /400|422|unsupported|not support|invalid|unknown/i.test(msg)
      if (!isToolRejected) throw err
      await invokeStream(undefined)
    }

    finalText += roundText

    if (roundToolCalls.length === 0) {
      // Fallback: if model returned a JSON plan block `{"actions":[...]}` without native tool calling
      const maybeJson = extractJsonPayload(roundText)
      if (maybeJson.ok && Array.isArray(maybeJson.value.actions)) {
        for (const rawAct of maybeJson.value.actions) {
          if (!rawAct || typeof rawAct !== 'object') continue
          const obj = rawAct as Record<string, unknown>
          const kind = String(obj.kind || obj.tool || '') as AiPendingActionKind
          if (WRITE_TOOL_NAMES.has(kind)) {
            const staged = stageWriteAction(kind, (obj.args as Record<string, unknown>) ?? obj, params.workspace)
            if (staged.item) pendingItems.push(staged.item)
          }
        }
      }
      break
    }

    workingMessages.push({
      role: 'assistant',
      content: roundText,
      toolCalls: roundToolCalls
    })

    for (const call of roundToolCalls) {
      if (toolCallsUsed >= MAX_AGENT_TOOL_ROUNDS) {
        workingMessages.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify({ error: `已达到单轮最多 ${MAX_AGENT_TOOL_ROUNDS} 次工具调用上限，请总结当前结果` })
        })
        continue
      }
      toolCallsUsed++
      const args = safeParseArgs(call.argumentsJson)
      if (WRITE_TOOL_NAMES.has(call.name as AiPendingActionKind)) {
        const staged = stageWriteAction(call.name as AiPendingActionKind, args, params.workspace)
        if (staged.item) {
          pendingItems.push(staged.item)
          params.onToolTrace?.({
            id: staged.item.id,
            name: call.name,
            kind: 'write',
            summary: `已生成待确认操作：${staged.item.title}`
          })
        }
        workingMessages.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: staged.toolResponse
        })
      } else if (call.name === 'generate_image' && params.generateImage) {
        const prompt = String(args.prompt || '').trim()
        const aspectRatio = typeof args.aspectRatio === 'string' ? (args.aspectRatio as AiImageAspectRatio) : undefined
        const style = typeof args.style === 'string' ? (args.style as AiImageStylePreset) : undefined
        const traceId = `tr_${crypto.randomUUID().slice(0, 8)}`
        if (!prompt) {
          workingMessages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({ error: '缺少 prompt 画面描述' })
          })
          continue
        }
        const imgRes = await params.generateImage({ prompt, aspectRatio, style })
        params.onToolTrace?.({
          id: traceId,
          name: call.name,
          kind: 'read',
          resultCount: imgRes.images.length,
          summary: imgRes.ok
            ? `已生成 ${imgRes.images.length} 张配图并保存至附件`
            : `生图失败：${imgRes.error || '请检查生图模型配置'}`
        })
        workingMessages.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: imgRes.ok
            ? JSON.stringify({
                ok: true,
                markdown: imgRes.markdown,
                images: imgRes.images.map((i) => ({ alt: i.alt, path: i.relPath || i.url }))
              })
            : JSON.stringify({ ok: false, error: imgRes.error || '生图失败，建议改用 ```svg 代码块绘制矢量图' })
        })
      } else {
        const readRes = runReadTool(call.name, args, params.workspace)
        params.onToolTrace?.(readRes.trace)
        workingMessages.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: readRes.toolResponse
        })
      }
    }

    if (toolCallsUsed >= MAX_AGENT_TOOL_ROUNDS) {
      const capNotice = `\n\n> 已达到单轮最多 ${MAX_AGENT_TOOL_ROUNDS} 次工具调用限制，以上为已整理结果。`
      finalText += capNotice
      params.onDelta(capNotice)
      break
    }
  }

  let plan: AiActionPlan | undefined
  if (pendingItems.length > 0) {
    plan = {
      planId: `plan_${crypto.randomUUID().slice(0, 10)}`,
      summary: `准备执行 ${pendingItems.length} 项工作台操作（确认后生效，可一键撤销）`,
      items: pendingItems,
      status: 'pending'
    }
    params.onActionPlan?.(plan)
  }

  return { fullText: finalText, fullReasoning, usage: totalUsage, plan }
}

/**
 * Executes a user-confirmed AiActionPlan and records undo tokens for 1-click rollback.
 */
export function executeAiActionPlan(
  plan: AiActionPlan,
  workspace: AgentWorkspaceAdapter
): AiActionPlan {
  const undoTokens: NonNullable<AiActionPlan['undoTokens']> = []
  for (const item of plan.items) {
    if (item.kind === 'create_note') {
      const created = workspace.createNote({
        title: String(item.payload.title || 'AI 整理笔记'),
        contentMd: String(item.payload.contentMd || ''),
        tags: Array.isArray(item.payload.tags) ? item.payload.tags.map(String) : []
      })
      undoTokens.push({ kind: 'create_note', id: created.id })
    } else if (item.kind === 'append_to_note') {
      const noteId = String(item.payload.noteId || '')
      const appendMd = String(item.payload.appendMd || '')
      const res = workspace.appendToNote({ noteId, appendMd })
      if (res) {
        undoTokens.push({ kind: 'append_to_note', id: noteId, prevContent: res.prevContent })
      }
    } else if (item.kind === 'update_note') {
      const noteId = String(item.payload.noteId || '')
      const findText = String(item.payload.findText || '')
      const replaceText = String(item.payload.replaceText ?? '')
      if (workspace.updateNoteContent) {
        const res = workspace.updateNoteContent({ noteId, findText, replaceText })
        if (res) {
          undoTokens.push({ kind: 'update_note', id: noteId, prevContent: res.prevContent })
        }
      } else {
        const cur = workspace.getNote(noteId)
        if (cur && !cur.isLocked && !cur.isDeleted && findText && cur.contentMd.includes(findText)) {
          const nextMd = cur.contentMd.replace(findText, replaceText)
          if (workspace.restoreNoteContent(noteId, nextMd)) {
            undoTokens.push({ kind: 'update_note', id: noteId, prevContent: cur.contentMd })
          }
        }
      }
    } else if (item.kind === 'add_tags') {
      const noteId = String(item.payload.noteId || '')
      const tags = Array.isArray(item.payload.tags) ? item.payload.tags.map(String) : []
      const res = workspace.addTagsToNote(noteId, tags)
      if (res) {
        undoTokens.push({ kind: 'add_tags', id: noteId, prevTags: res.prevTags })
      }
    } else if (item.kind === 'create_reminder') {
      const created = workspace.createReminder({
        title: String(item.payload.title || ''),
        dueAt: typeof item.payload.dueAt === 'number' ? item.payload.dueAt : null,
        note: typeof item.payload.note === 'string' ? item.payload.note : ''
      })
      undoTokens.push({ kind: 'create_reminder', id: created.id })
    } else if (item.kind === 'create_plugin' && workspace.installHtmlPlugin) {
      const categoryRaw = item.payload.category
      const category =
        categoryRaw === 'developer' || categoryRaw === 'data' || categoryRaw === 'text' || categoryRaw === 'format'
          ? categoryRaw
          : 'format'
      const installed = workspace.installHtmlPlugin({
        id: String(item.payload.id || ''),
        name: String(item.payload.name || 'AI 插件'),
        description: String(item.payload.description || ''),
        htmlSource: String(item.payload.htmlSource || ''),
        category,
        icon: typeof item.payload.icon === 'string' ? item.payload.icon : 'sparkles'
      })
      undoTokens.push({ kind: 'create_plugin', id: installed.id })
    }
  }
  return { ...plan, status: 'executed', undoTokens }
}

/**
 * Reverts every operation recorded by `executeAiActionPlan` in reverse order.
 */
export function undoAiActionPlan(
  plan: AiActionPlan,
  workspace: AgentWorkspaceAdapter
): AiActionPlan {
  const tokens = [...(plan.undoTokens ?? [])].reverse()
  for (const tok of tokens) {
    if (tok.kind === 'create_note') {
      workspace.deleteNotePermanentlyOrTrash(tok.id)
    } else if ((tok.kind === 'append_to_note' || tok.kind === 'update_note') && tok.prevContent !== undefined) {
      workspace.restoreNoteContent(tok.id, tok.prevContent)
    } else if (tok.kind === 'add_tags' && tok.prevTags !== undefined) {
      workspace.setNoteTags(tok.id, tok.prevTags)
    } else if (tok.kind === 'create_reminder') {
      workspace.deleteReminder(tok.id)
    } else if (tok.kind === 'create_plugin') {
      workspace.uninstallPlugin?.(tok.id)
    }
  }
  return { ...plan, status: 'undone' }
}
