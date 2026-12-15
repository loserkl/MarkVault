import type { AiChatMessage, AiContentPart, AiProviderPreset, AiReasoningEffort } from '../../../shared/types'
import { getAiContentText } from '../../../shared/ai/hosts'
import {
  appendPathPreservingQuery,
  normalizeAiBaseUrl,
  validateAiBaseUrl,
  type AiToolDefinition
} from './types'

export function isAnthropicEndpoint(baseUrl: string, provider?: AiProviderPreset): boolean {
  if (provider === 'anthropic') return true
  const parsed = URL.parse(baseUrl.trim())
  if (!parsed) return false
  const host = parsed.hostname.toLowerCase()
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  return host === 'api.anthropic.com' || /\/messages$/i.test(trimmedPath)
}

export function buildAnthropicMessagesUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/messages$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  const normParsed = new URL(normalizedBase)
  const hasVersion = /\/v\d+(?:alpha|beta)?(?:\/|$)/i.test(normParsed.pathname.replace(/\/+$/, ''))
  return appendPathPreservingQuery(normalizedBase, hasVersion ? '/messages' : '/v1/messages')
}

function toAnthropicBlocks(content: string | AiContentPart[]): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content }] : []
  }
  const blocks: Array<Record<string, unknown>> = []
  for (const part of content) {
    if (part.type === 'text') {
      if (part.text) blocks.push({ type: 'text', text: part.text })
    } else if (part.type === 'image') {
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: part.mime,
          data: part.dataBase64
        }
      })
    }
  }
  return blocks
}

export function buildAnthropicBody(params: {
  model: string
  messages: AiChatMessage[]
  temperature?: number
  maxTokens?: number
  reasoningEffort?: AiReasoningEffort
  stream: boolean
  tools?: AiToolDefinition[]
}): Record<string, unknown> {
  const systemParts: string[] = []
  const chatItems: Array<{ role: 'user' | 'assistant'; content: string | Array<Record<string, unknown>> }> = []

  const appendTurn = (
    role: 'user' | 'assistant',
    content: string | Array<Record<string, unknown>>
  ) => {
    const prev = chatItems[chatItems.length - 1]
    if (prev && prev.role === role) {
      if (typeof prev.content === 'string' && typeof content === 'string') {
        prev.content = `${prev.content}\n\n${content}`
      } else {
        const prevBlocks =
          typeof prev.content === 'string'
            ? prev.content
              ? [{ type: 'text', text: prev.content }]
              : []
            : prev.content
        const nextBlocks =
          typeof content === 'string'
            ? content
              ? [{ type: 'text', text: content }]
              : []
            : content
        prev.content = [...prevBlocks, ...nextBlocks]
      }
    } else {
      chatItems.push({ role, content })
    }
  }

  for (const m of params.messages) {
    if (m.role === 'system') {
      const sysText = getAiContentText(m.content)
      if (sysText.trim()) systemParts.push(sysText)
      continue
    }
    if (m.role === 'tool') {
      appendTurn('user', [
        {
          type: 'tool_result',
          tool_use_id: m.toolCallId || 'toolu_1',
          content: getAiContentText(m.content)
        }
      ])
      continue
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const blocks = toAnthropicBlocks(m.content)
      for (const tc of m.toolCalls) {
        let parsedInput: Record<string, unknown> = {}
        try {
          parsedInput = JSON.parse(tc.argumentsJson || '{}') as Record<string, unknown>
        } catch {
          parsedInput = {}
        }
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: parsedInput
        })
      }
      appendTurn('assistant', blocks)
      continue
    }
    if (typeof m.content === 'string') {
      appendTurn(m.role, m.content)
    } else {
      appendTurn(m.role, toAnthropicBlocks(m.content))
    }
  }

  if (chatItems.length === 0 || chatItems[0].role !== 'user') {
    chatItems.unshift({ role: 'user', content: '请继续。' })
  }

  const thinkingBudget =
    params.reasoningEffort &&
    params.reasoningEffort !== 'auto' &&
    /claude-(?:3-7|sonnet-4|opus-4|4)/i.test(params.model)
      ? params.reasoningEffort === 'low'
        ? 2048
        : params.reasoningEffort === 'high'
          ? 12288
          : 6144
      : 0

  const baseMaxTokens =
    typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens) && params.maxTokens > 0
      ? Math.round(params.maxTokens)
      : 4096
  const maxTokens = thinkingBudget > 0 ? Math.max(baseMaxTokens, thinkingBudget + 4096) : baseMaxTokens

  const body: Record<string, unknown> = {
    model: params.model,
    max_tokens: maxTokens,
    messages: chatItems,
    stream: params.stream
  }
  if (thinkingBudget > 0) {
    body.thinking = { type: 'enabled', budget_tokens: thinkingBudget }
  } else if (typeof params.temperature === 'number') {
    body.temperature = Math.max(0, Math.min(1, params.temperature))
  }
  if (systemParts.length > 0) {
    body.system = systemParts.join('\n\n')
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters
    }))
  }
  return body
}
