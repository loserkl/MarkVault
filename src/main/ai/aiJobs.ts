import type { AiChatMessage, AiTokenUsage } from '../../shared/types'
import {
  extractJsonPayload,
  validateJsonAgainstSchema,
  type AiJsonSchema
} from '../../shared/ai/capabilities'
import { runGatewayStream, type ResolvedAiTarget } from './aiGateway'
import type { AiFetchFn } from './providers/types'

export interface StructuredAiJobParams<T = Record<string, unknown>> {
  target: ResolvedAiTarget
  systemPrompt?: string
  userPrompt: string
  schema?: AiJsonSchema
  customValidate?: (value: Record<string, unknown>) => { ok: true; data: T } | { ok: false; error: string }
  capability: string
  surface: string
  redactSensitive?: boolean
  maxOutputTokens?: number
  signal?: AbortSignal
  fetchFn?: AiFetchFn
  usageDir?: string
}

export type StructuredAiJobResult<T = Record<string, unknown>> =
  | { ok: true; data: T; raw: string; usage?: AiTokenUsage; elapsedMs: number; repaired: boolean }
  | { ok: false; error: string; raw: string; elapsedMs: number }

/**
 * Executes a non-streaming structured JSON AI job:
 * 1. Requests `json_object` format where supported (gracefully falls back to fenced JSON).
 * 2. Extracts & validates JSON against `schema` + optional `customValidate`.
 * 3. On failure, automatically runs 1 repair retry feeding exact validation errors back to the model.
 */
export async function runStructuredAiJob<T = Record<string, unknown>>(
  params: StructuredAiJobParams<T>
): Promise<StructuredAiJobResult<T>> {
  const startedAt = Date.now()
  const baseMessages: AiChatMessage[] = []
  if (params.systemPrompt?.trim()) {
    baseMessages.push({ role: 'system', content: params.systemPrompt.trim() })
  }
  baseMessages.push({ role: 'user', content: params.userPrompt })

  const validateRaw = (raw: string): { ok: true; data: T } | { ok: false; error: string } => {
    const extracted = extractJsonPayload(raw)
    if (!extracted.ok) return { ok: false, error: extracted.error }
    if (params.schema) {
      const schemaCheck = validateJsonAgainstSchema(extracted.value, params.schema)
      if (!schemaCheck.ok) {
        return { ok: false, error: schemaCheck.errors.join('；') }
      }
    }
    if (params.customValidate) {
      return params.customValidate(extracted.value)
    }
    return { ok: true, data: extracted.value as T }
  }

  let lastRaw = ''
  try {
    const first = await runGatewayStream({
      target: params.target,
      messages: baseMessages,
      capability: params.capability,
      surface: params.surface,
      redactSensitive: params.redactSensitive,
      maxOutputTokens: params.maxOutputTokens ?? 1536,
      responseFormat: 'json_object',
      signal: params.signal,
      fetchFn: params.fetchFn,
      usageDir: params.usageDir,
      onDelta: () => {}
    })
    lastRaw = first.text
    const firstCheck = validateRaw(first.text)
    if (firstCheck.ok) {
      return {
        ok: true,
        data: firstCheck.data,
        raw: first.text,
        usage: first.usage,
        elapsedMs: Date.now() - startedAt,
        repaired: false
      }
    }

    // 1 automatic repair retry with explicit validation feedback
    const repairMessages: AiChatMessage[] = [
      ...baseMessages,
      { role: 'assistant', content: first.text || '(空回复)' },
      {
        role: 'user',
        content: `你的上一次 JSON 输出未通过校验，原因：${firstCheck.error}。请严格修正并只输出合法的单个 JSON 对象，不要包含任何解释文字。`
      }
    ]
    const second = await runGatewayStream({
      target: params.target,
      messages: repairMessages,
      capability: `${params.capability}:repair`,
      surface: params.surface,
      redactSensitive: params.redactSensitive,
      maxOutputTokens: params.maxOutputTokens ?? 1536,
      responseFormat: 'json_object',
      signal: params.signal,
      fetchFn: params.fetchFn,
      usageDir: params.usageDir,
      onDelta: () => {}
    })
    lastRaw = second.text
    const secondCheck = validateRaw(second.text)
    if (secondCheck.ok) {
      return {
        ok: true,
        data: secondCheck.data,
        raw: second.text,
        usage: second.usage ?? first.usage,
        elapsedMs: Date.now() - startedAt,
        repaired: true
      }
    }
    return {
      ok: false,
      error: `结构化输出校验失败：${secondCheck.error}`,
      raw: second.text,
      elapsedMs: Date.now() - startedAt
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      raw: lastRaw,
      elapsedMs: Date.now() - startedAt
    }
  }
}
