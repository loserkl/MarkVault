import type { AiChatMessage, AiModelPricing } from '../types'
import { getAiContentText } from './hosts'

const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/

/**
 * Fast, deterministic token estimator tuned for mixed CJK + Latin/Markdown text:
 * - CJK ideographs & fullwidth punctuation ~ 1.0 token per char
 * - ASCII / Latin / digits / code ~ 0.25 token per char (4 chars/token)
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (let i = 0; i < text.length; i++) {
    if (CJK_RE.test(text[i])) cjk++
    else other++
  }
  return Math.max(1, Math.ceil(cjk * 1.0 + other / 4))
}

export function estimateMessagesTokens(messages: readonly AiChatMessage[]): number {
  let total = 0
  for (const m of messages) {
    total += 4 // role/message framing overhead
    total += estimateTokens(getAiContentText(m.content))
    if (Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part.type === 'image') total += 768 // conservative vision tile budget
      }
    }
  }
  return total
}

const KNOWN_CONTEXT_WINDOWS: ReadonlyArray<[RegExp, number]> = [
  [/gemini-2\.|gemini-1\.5|gemini-2\.5/i, 1_000_000],
  [/claude-(?:3|sonnet-4|opus-4|haiku-4|4)/i, 200_000],
  [/gpt-4\.1|gpt-5|o1|o3|o4/i, 128_000],
  [/gpt-4o|gpt-4-turbo/i, 128_000],
  [/deepseek-(?:chat|reasoner|v3|r1)/i, 64_000],
  [/qwen-long|qwen2\.5-.*128k|qwen3/i, 128_000],
  [/qwen-plus|qwen-max|qwen-turbo/i, 32_000],
  [/glm-4/i, 128_000],
  [/moonshot-v1-128k|kimi/i, 128_000],
  [/moonshot-v1-32k/i, 32_000],
  [/moonshot-v1-8k/i, 8_192],
  [/llama3|qwen2\.5|mistral|gemma/i, 32_000]
]

export function getModelContextWindow(model: string, overrideWindow?: number): number {
  if (typeof overrideWindow === 'number' && Number.isFinite(overrideWindow) && overrideWindow >= 2048) {
    return Math.round(overrideWindow)
  }
  const clean = (model || '').trim()
  for (const [pattern, win] of KNOWN_CONTEXT_WINDOWS) {
    if (pattern.test(clean)) return win
  }
  return 32_000
}

/**
 * Computes safe character budget for quoted note/KB material from the target model's context window:
 *   tokenBudget = contextWindow * 0.6 - historyTokens - reserveOutputTokens
 * Clamped to [3000, 48000] chars so small models don't overflow and giant-window models stay snappy.
 */
export function computeMaterialCharBudget(params: {
  model: string
  contextWindow?: number
  historyTokens?: number
  reserveOutputTokens?: number
}): number {
  const ctxWin = getModelContextWindow(params.model, params.contextWindow)
  const history = Math.max(0, params.historyTokens ?? 0)
  const reserve = Math.max(512, params.reserveOutputTokens ?? 2048)
  const availableTokens = Math.floor(ctxWin * 0.6) - history - reserve
  // Average ~1.5 chars per token for mixed Chinese/English technical notes
  const estimatedChars = Math.floor(availableTokens * 1.5)
  return Math.max(3000, Math.min(48_000, estimatedChars))
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`
  if (tokens >= 10_000) return `${(tokens / 1_000).toFixed(1)}k`
  return tokens.toLocaleString()
}

export function estimateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
  pricingTable?: Record<string, AiModelPricing>
): number {
  if (!pricingTable) return 0
  const exact = pricingTable[model]
  const entry =
    exact ??
    Object.entries(pricingTable).find(([k]) => k && model.toLowerCase().includes(k.toLowerCase()))?.[1]
  if (!entry) return 0
  const inCost = (Math.max(0, promptTokens) / 1_000_000) * Math.max(0, entry.inputPerMillion)
  const outCost = (Math.max(0, completionTokens) / 1_000_000) * Math.max(0, entry.outputPerMillion)
  return inCost + outCost
}
