import type { AiChatMessage, AiContentPart, AiReasoningEffort } from '../../../shared/types'
import { getAiContentText } from '../../../shared/ai/hosts'
import { isChatImageGenModel } from '../../../shared/aiPresets'
import {
  appendPathPreservingQuery,
  buildAiAuthHeaders,
  humanizeAiHttpError,
  normalizeAiBaseUrl,
  resolveFetch,
  validateAiBaseUrl,
  type AiFetchFn,
  type AiToolDefinition
} from './types'

export function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  return appendPathPreservingQuery(normalizedBase, '/chat/completions')
}

export function buildEmbeddingsUrl(baseUrl: string): string {
  const normalizedBase = normalizeAiBaseUrl(baseUrl)
  return appendPathPreservingQuery(normalizedBase, '/embeddings')
}

function serializeOpenAiContent(content: string | AiContentPart[]): unknown {
  if (typeof content === 'string') return content
  return content.map((part) => {
    if (part.type === 'text') return { type: 'text', text: part.text }
    return {
      type: 'image_url',
      image_url: {
        url: `data:${part.mime};base64,${part.dataBase64}`
      }
    }
  })
}

export function supportsOpenAiReasoningEffort(model: string): boolean {
  return /(?:^|\/)(?:o1|o3|o4|gpt-5|gpt-6|codex)|(?:reasoning|reasoner|deepseek-r1|\br1\b|qwq|qwen3|gemini-2\.5|grok-3-mini|glm-z1|thinking|luna)/i.test(
    model.trim()
  )
}

export function buildOpenAiChatBody(params: {
  model: string
  messages: AiChatMessage[]
  temperature?: number
  maxTokens?: number
  reasoningEffort?: AiReasoningEffort
  stream: boolean
  includeUsage?: boolean
  includeImageModality?: boolean
  responseFormat?: 'json_object'
  tools?: AiToolDefinition[]
}): Record<string, unknown> {
  const wireMessages = params.messages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.toolCallId || 'call_1',
        content: getAiContentText(m.content)
      }
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: getAiContentText(m.content) || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.argumentsJson
          }
        }))
      }
    }
    return {
      role: m.role,
      content: serializeOpenAiContent(m.content)
    }
  })

  const body: Record<string, unknown> = {
    model: params.model,
    messages: wireMessages,
    stream: params.stream
  }
  if (params.stream && params.includeUsage !== false) {
    body.stream_options = { include_usage: true }
  }
  if (typeof params.temperature === 'number') {
    body.temperature = Math.max(0, Math.min(2, params.temperature))
  }
  if (typeof params.maxTokens === 'number' && params.maxTokens > 0) {
    body.max_tokens = Math.round(params.maxTokens)
  }
  if (
    params.reasoningEffort &&
    params.reasoningEffort !== 'auto' &&
    supportsOpenAiReasoningEffort(params.model)
  ) {
    body.reasoning_effort = params.reasoningEffort
  }
  if (params.includeImageModality !== false && isChatImageGenModel(params.model)) {
    body.modalities = ['image', 'text']
  }
  if (params.responseFormat === 'json_object') {
    body.response_format = { type: 'json_object' }
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters
      }
    }))
    body.tool_choice = 'auto'
  }
  return body
}

export async function embedOpenAiCompatible(params: {
  baseUrl: string
  apiKey: string
  model: string
  texts: string[]
  signal?: AbortSignal
  fetchFn?: AiFetchFn
}): Promise<number[][]> {
  if (params.texts.length === 0) return []
  const doFetch = resolveFetch(params.fetchFn)
  const endpoint = buildEmbeddingsUrl(params.baseUrl)
  const headers = buildAiAuthHeaders({
    useAnthropic: false,
    apiKey: params.apiKey,
    contentType: 'application/json',
    accept: 'application/json'
  })
  const res = await doFetch(endpoint, {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      model: params.model.trim(),
      input: params.texts
    })
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(humanizeAiHttpError(res.status, errText, endpoint))
  }
  const data = (await res.json()) as { data?: Array<{ index?: number; embedding?: number[] }> }
  if (!Array.isArray(data.data)) {
    throw new Error('向量接口未返回有效 embeddings 数组')
  }
  const sorted = [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  return sorted.map((item) => (Array.isArray(item.embedding) ? item.embedding : []))
}
