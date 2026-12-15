import type { AiChatMessage, AiReasoningEffort } from '../../../shared/types'
import { getAiContentText } from '../../../shared/ai/hosts'
import { appendPathPreservingQuery, normalizeAiBaseUrl, validateAiBaseUrl } from './types'

export function buildResponsesUrl(baseUrl: string): string {
  const clean = validateAiBaseUrl(baseUrl)
  const parsed = new URL(clean)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (/\/responses$/i.test(trimmedPath)) {
    parsed.pathname = trimmedPath
    return parsed.toString()
  }
  const normalizedBase = normalizeAiBaseUrl(clean)
  return appendPathPreservingQuery(normalizedBase, '/responses')
}

export function shouldPreferResponsesApi(baseUrl: string): boolean {
  const parsed = URL.parse(baseUrl.trim())
  if (!parsed) return false
  return /\/responses$/i.test(parsed.pathname.replace(/\/+$/, ''))
}

export function shouldFallbackToResponses(status: number, bodyText: string): boolean {
  if (status === 404 || status === 405 || status === 501) return true
  if (status === 400) {
    return /\bresponses\b|chat\/completions.*not\s+supported|unsupported\s+endpoint|unknown\s+url/i.test(
      bodyText
    )
  }
  return false
}

export function buildResponsesBody(params: {
  model: string
  messages: AiChatMessage[]
  stream: boolean
  maxTokens?: number
  reasoningEffort?: AiReasoningEffort
}): Record<string, unknown> {
  const systemParts: string[] = []
  const inputItems: Array<{ role: string; content: string }> = []
  for (const m of params.messages) {
    const text = getAiContentText(m.content)
    if (m.role === 'system') {
      if (text.trim()) systemParts.push(text)
    } else if (m.role === 'tool') {
      inputItems.push({ role: 'user', content: `[工具结果 ${m.toolName || ''}]: ${text}` })
    } else {
      inputItems.push({ role: m.role, content: text })
    }
  }
  const body: Record<string, unknown> = {
    model: params.model,
    input: inputItems.length > 0 ? inputItems : [{ role: 'user', content: '' }],
    stream: params.stream
  }
  if (typeof params.maxTokens === 'number' && params.maxTokens > 0) {
    body.max_output_tokens = Math.round(params.maxTokens)
  }
  if (params.reasoningEffort && params.reasoningEffort !== 'auto') {
    body.reasoning = { effort: params.reasoningEffort }
  }
  if (systemParts.length > 0) {
    body.instructions = systemParts.join('\n\n')
  }
  return body
}
