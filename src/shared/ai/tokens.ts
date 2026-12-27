import type { AiChatMessage, AiModelPricing } from '../types'
import { getAiContentText } from './hosts'

function isCjkCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

/**
 * Fast, deterministic single-pass token estimator tuned for mixed CJK + Latin/Markdown text:
 * - CJK ideographs & fullwidth punctuation ~ 1.0 token per char
 * - ASCII / Latin / digits / code ~ 0.25 token per char (4 chars/token)
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  const len = text.length
  for (let i = 0; i < len; i++) {
    if (isCjkCode(text.charCodeAt(i))) cjk++
  }
  const other = len - cjk
  return Math.max(1, Math.ceil(cjk + other / 4))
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
  [/gemini-2\.|gemini-1\.5|gemini-2\.5|gpt-4\.1|qwen-turbo/i, 1_000_000],
  [/claude-(?:3|sonnet-4|opus-4|haiku-4|4)|\bo3\b|\bo4-mini\b/i, 200_000],
  [/gpt-5|gpt-4o|gpt-4-turbo|\bo1\b|grok-3|kimi-k2|moonshot-v1-128k|moonshot-v1-auto|qwq|qwen-long|qwen-plus|qwen2\.5-.*128k|qwen3|glm-4\.5|glm-4|glm-z1|doubao.*thinking|llama-3\.3|gemma-?3/i, 128_000],
  [/deepseek-(?:chat|reasoner|v3|r1)/i, 64_000],
  [/qwen-max|moonshot-v1-32k|doubao|grok-2/i, 32_000],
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

export const USD_TO_CNY_DEFAULT = 7.25

export interface AiBuiltinModelPrice extends AiModelPricing {
  label: string
  provider: string
  local?: boolean
}

export const DEFAULT_AI_MODEL_PRICING: Record<string, AiBuiltinModelPrice> = {
  // OpenAI
  'gpt-5.4': { inputPerMillion: 2.5, outputPerMillion: 15.0, label: 'GPT-5.4', provider: 'OpenAI' },
  'gpt-5.3': { inputPerMillion: 1.75, outputPerMillion: 14.0, label: 'GPT-5.3', provider: 'OpenAI' },
  'gpt-5.2': { inputPerMillion: 1.75, outputPerMillion: 14.0, label: 'GPT-5.2', provider: 'OpenAI' },
  'gpt-5.1': { inputPerMillion: 1.25, outputPerMillion: 10.0, label: 'GPT-5.1', provider: 'OpenAI' },
  'gpt-5-pro': { inputPerMillion: 15.0, outputPerMillion: 120.0, label: 'GPT-5 Pro', provider: 'OpenAI' },
  'gpt-5-mini': { inputPerMillion: 0.25, outputPerMillion: 2.0, label: 'GPT-5 Mini', provider: 'OpenAI' },
  'gpt-5-nano': { inputPerMillion: 0.05, outputPerMillion: 0.4, label: 'GPT-5 Nano', provider: 'OpenAI' },
  'gpt-5': { inputPerMillion: 1.25, outputPerMillion: 10.0, label: 'GPT-5', provider: 'OpenAI' },
  'gpt-4.1-mini': { inputPerMillion: 0.4, outputPerMillion: 1.6, label: 'GPT-4.1 Mini', provider: 'OpenAI' },
  'gpt-4.1-nano': { inputPerMillion: 0.1, outputPerMillion: 0.4, label: 'GPT-4.1 Nano', provider: 'OpenAI' },
  'gpt-4.1': { inputPerMillion: 2.0, outputPerMillion: 8.0, label: 'GPT-4.1', provider: 'OpenAI' },
  'gpt-4o-mini': { inputPerMillion: 0.15, outputPerMillion: 0.6, label: 'GPT-4o Mini', provider: 'OpenAI' },
  'gpt-4o': { inputPerMillion: 2.5, outputPerMillion: 10.0, label: 'GPT-4o', provider: 'OpenAI' },
  'o3-mini': { inputPerMillion: 1.1, outputPerMillion: 4.4, label: 'o3-mini', provider: 'OpenAI' },
  o3: { inputPerMillion: 2.0, outputPerMillion: 8.0, label: 'o3', provider: 'OpenAI' },
  'o4-mini': { inputPerMillion: 1.1, outputPerMillion: 4.4, label: 'o4-mini', provider: 'OpenAI' },
  o1: { inputPerMillion: 15.0, outputPerMillion: 60.0, label: 'o1', provider: 'OpenAI' },

  // Anthropic
  'claude-opus-4-6': { inputPerMillion: 5.0, outputPerMillion: 25.0, label: 'Claude Opus 4.6', provider: 'Anthropic' },
  'claude-opus-4-5': { inputPerMillion: 5.0, outputPerMillion: 25.0, label: 'Claude Opus 4.5', provider: 'Anthropic' },
  'claude-opus-4': { inputPerMillion: 15.0, outputPerMillion: 75.0, label: 'Claude Opus 4', provider: 'Anthropic' },
  'claude-sonnet-4-6': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Claude Sonnet 4.6', provider: 'Anthropic' },
  'claude-sonnet-4-5': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Claude Sonnet 4.5', provider: 'Anthropic' },
  'claude-sonnet-4': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Claude Sonnet 4', provider: 'Anthropic' },
  'claude-haiku-4-5': { inputPerMillion: 1.0, outputPerMillion: 5.0, label: 'Claude Haiku 4.5', provider: 'Anthropic' },
  'claude-3-7-sonnet': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Claude 3.7 Sonnet', provider: 'Anthropic' },
  'claude-3-5-sonnet': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Claude 3.5 Sonnet', provider: 'Anthropic' },
  'claude-3-5-haiku': { inputPerMillion: 0.8, outputPerMillion: 4.0, label: 'Claude 3.5 Haiku', provider: 'Anthropic' },

  // Google Gemini
  'gemini-3-pro': { inputPerMillion: 2.0, outputPerMillion: 12.0, label: 'Gemini 3 Pro', provider: 'Google' },
  'gemini-3-flash': { inputPerMillion: 0.5, outputPerMillion: 3.0, label: 'Gemini 3 Flash', provider: 'Google' },
  'gemini-2.5-pro': { inputPerMillion: 1.25, outputPerMillion: 10.0, label: 'Gemini 2.5 Pro', provider: 'Google' },
  'gemini-2.5-flash-lite': { inputPerMillion: 0.1, outputPerMillion: 0.4, label: 'Gemini 2.5 Flash-Lite', provider: 'Google' },
  'gemini-2.5-flash': { inputPerMillion: 0.3, outputPerMillion: 2.5, label: 'Gemini 2.5 Flash', provider: 'Google' },
  'gemini-2.0-flash': { inputPerMillion: 0.1, outputPerMillion: 0.4, label: 'Gemini 2.0 Flash', provider: 'Google' },

  // DeepSeek
  'deepseek-chat': { inputPerMillion: 0.28, outputPerMillion: 0.42, label: 'DeepSeek V3', provider: 'DeepSeek' },
  'deepseek-reasoner': { inputPerMillion: 0.28, outputPerMillion: 0.42, label: 'DeepSeek R1 / Reasoner', provider: 'DeepSeek' },
  'deepseek-v3': { inputPerMillion: 0.28, outputPerMillion: 0.42, label: 'DeepSeek V3', provider: 'DeepSeek' },
  'deepseek-r1': { inputPerMillion: 0.55, outputPerMillion: 2.19, label: 'DeepSeek R1', provider: 'DeepSeek' },

  // 阿里云 Qwen
  'qwen3-max': { inputPerMillion: 1.2, outputPerMillion: 6.0, label: '通义千问 3 Max', provider: '阿里云' },
  'qwen3-coder': { inputPerMillion: 0.3, outputPerMillion: 1.2, label: '通义千问 3 Coder', provider: '阿里云' },
  'qwen3-plus': { inputPerMillion: 0.11, outputPerMillion: 0.28, label: '通义千问 3 Plus', provider: '阿里云' },
  'qwen-max': { inputPerMillion: 0.34, outputPerMillion: 1.36, label: '通义千问 Max', provider: '阿里云' },
  'qwen-plus': { inputPerMillion: 0.11, outputPerMillion: 0.28, label: '通义千问 Plus', provider: '阿里云' },
  'qwen-turbo': { inputPerMillion: 0.04, outputPerMillion: 0.08, label: '通义千问 Turbo', provider: '阿里云' },
  qwq: { inputPerMillion: 0.15, outputPerMillion: 0.6, label: 'QwQ 推理', provider: '阿里云' },

  // xAI Grok
  'grok-4': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Grok 4', provider: 'xAI' },
  'grok-3-mini': { inputPerMillion: 0.3, outputPerMillion: 0.5, label: 'Grok 3 Mini', provider: 'xAI' },
  'grok-3': { inputPerMillion: 3.0, outputPerMillion: 15.0, label: 'Grok 3', provider: 'xAI' },

  // 智谱 / Kimi / 豆包 / MiniMax
  'glm-4.6': { inputPerMillion: 0.6, outputPerMillion: 2.2, label: 'GLM-4.6', provider: '智谱' },
  'glm-4.5': { inputPerMillion: 0.6, outputPerMillion: 2.2, label: 'GLM-4.5', provider: '智谱' },
  'glm-4-plus': { inputPerMillion: 0.7, outputPerMillion: 0.7, label: 'GLM-4 Plus', provider: '智谱' },
  'glm-4-flash': { inputPerMillion: 0.01, outputPerMillion: 0.01, label: 'GLM-4 Flash', provider: '智谱' },
  'glm-4': { inputPerMillion: 0.14, outputPerMillion: 0.14, label: 'GLM-4', provider: '智谱' },
  'glm-z1': { inputPerMillion: 0.14, outputPerMillion: 0.14, label: 'GLM-Z1', provider: '智谱' },
  'kimi-k2.5': { inputPerMillion: 0.6, outputPerMillion: 2.5, label: 'Kimi K2.5', provider: '月之暗面' },
  'kimi-k2': { inputPerMillion: 0.6, outputPerMillion: 2.5, label: 'Kimi K2', provider: '月之暗面' },
  'moonshot-v1': { inputPerMillion: 0.84, outputPerMillion: 0.84, label: 'Moonshot v1', provider: '月之暗面' },
  'doubao-seed': { inputPerMillion: 0.11, outputPerMillion: 0.28, label: '豆包 Seed', provider: '火山引擎' },
  'doubao-1-5-pro': { inputPerMillion: 0.11, outputPerMillion: 0.28, label: '豆包 1.5 Pro', provider: '火山引擎' },
  'doubao-pro': { inputPerMillion: 0.11, outputPerMillion: 0.28, label: '豆包 Pro', provider: '火山引擎' },
  'minimax-m2': { inputPerMillion: 0.3, outputPerMillion: 1.2, label: 'MiniMax M2', provider: 'MiniMax' },
  'minimax-m1': { inputPerMillion: 0.4, outputPerMillion: 2.2, label: 'MiniMax M1', provider: 'MiniMax' }
}

const LOCAL_MODEL_RE = /^(?:ollama|llama\d*|qwen2\.5:|qwen3:|deepseek-r1:|gemma\d*|mistral|phi-)|:\d+(?:\.\d+)?b$/i

function normalizeModelIdForMatch(raw: string): string {
  const clean = raw.trim().toLowerCase()
  const withoutProvider = clean.includes('/') ? clean.slice(clean.lastIndexOf('/') + 1) : clean
  // Normalize swapped Claude version order: claude-4-5-sonnet / claude-4.5-sonnet -> claude-sonnet-4-5
  const claudeNormalized = withoutProvider
    .replace(/^claude-(\d+)[.-](\d+)-(opus|sonnet|haiku)/, 'claude-$3-$1-$2')
    .replace(/^claude-(opus|sonnet|haiku)-(\d+)\.(\d+)/, 'claude-$1-$2-$3')
  // Normalize dotted vs hyphenated version separators for consistent prefix matching
  return claudeNormalized.replace(/[_\s]+/g, '-')
}

function matchPricingEntry<T extends AiModelPricing>(
  model: string,
  table?: Record<string, T>
): T | undefined {
  if (!table || !model) return undefined
  if (table[model]) return table[model]
  const rawLower = model.trim().toLowerCase()
  const normalized = normalizeModelIdForMatch(model)
  const normalizedHyphen = normalized.replace(/\./g, '-')
  let bestKey = ''
  let bestEntry: T | undefined
  for (const [k, v] of Object.entries(table)) {
    if (!k) continue
    const kl = k.trim().toLowerCase()
    const kn = normalizeModelIdForMatch(k)
    const knHyphen = kn.replace(/\./g, '-')
    const boundaryMatch = (haystack: string, needle: string): boolean => {
      if (haystack === needle) return true
      if (needle.length <= 3) {
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(haystack)
      }
      return haystack.includes(needle)
    }
    const matched =
      boundaryMatch(rawLower, kl) ||
      boundaryMatch(normalized, kn) ||
      boundaryMatch(normalizedHyphen, knHyphen)
    if (matched && k.length > bestKey.length) {
      bestKey = k
      bestEntry = v
    }
  }
  return bestEntry
}

export function resolveModelPricing(
  model: string,
  customPricing?: Record<string, AiModelPricing>
): { pricing: AiModelPricing; source: 'custom' | 'builtin' | 'local' | 'unknown' } {
  const clean = (model || '').trim()
  const custom = matchPricingEntry(clean, customPricing)
  if (custom) {
    return { pricing: custom, source: 'custom' }
  }
  if (LOCAL_MODEL_RE.test(clean) || (clean.includes(':') && !clean.includes('/'))) {
    return { pricing: { inputPerMillion: 0, outputPerMillion: 0 }, source: 'local' }
  }
  const builtin = matchPricingEntry(clean, DEFAULT_AI_MODEL_PRICING)
  if (builtin) {
    return {
      pricing: { inputPerMillion: builtin.inputPerMillion, outputPerMillion: builtin.outputPerMillion },
      source: 'builtin'
    }
  }
  return { pricing: { inputPerMillion: 0, outputPerMillion: 0 }, source: 'unknown' }
}

export function estimateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
  pricingTable?: Record<string, AiModelPricing>
): number {
  const entry = matchPricingEntry(model, pricingTable)
  if (!entry) return 0
  const inCost = (Math.max(0, promptTokens) / 1_000_000) * Math.max(0, entry.inputPerMillion)
  const outCost = (Math.max(0, completionTokens) / 1_000_000) * Math.max(0, entry.outputPerMillion)
  return inCost + outCost
}

export function estimateCostWithDefaults(
  model: string,
  promptTokens: number,
  completionTokens: number,
  customPricing?: Record<string, AiModelPricing>
): {
  costUsd: number
  source: 'custom' | 'builtin' | 'local' | 'unknown'
  pricing: AiModelPricing
} {
  const resolved = resolveModelPricing(model, customPricing)
  const inCost = (Math.max(0, promptTokens) / 1_000_000) * Math.max(0, resolved.pricing.inputPerMillion)
  const outCost = (Math.max(0, completionTokens) / 1_000_000) * Math.max(0, resolved.pricing.outputPerMillion)
  return {
    costUsd: inCost + outCost,
    source: resolved.source,
    pricing: resolved.pricing
  }
}

export function analyzeTextTokens(text: string): {
  chars: number
  cjkChars: number
  latinWords: number
  lines: number
  tokens: number
} {
  if (!text) {
    return { chars: 0, cjkChars: 0, latinWords: 0, lines: 0, tokens: 0 }
  }
  let cjkChars = 0
  let lines = 1
  const len = text.length
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i)
    if (code === 10) lines++
    else if (isCjkCode(code)) cjkChars++
  }
  const latinMatches = text.match(/[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*/g)
  const latinWords = latinMatches ? latinMatches.length : 0
  const tokens = Math.max(1, Math.ceil(cjkChars + (len - cjkChars) / 4))
  return {
    chars: len,
    cjkChars,
    latinWords,
    lines,
    tokens
  }
}

export function simulateMultiTurnTokens(params: {
  inputTokens: number
  outputTokensPerTurn: number
  turns: number
  systemPromptTokens?: number
}): {
  totalPromptTokens: number
  totalCompletionTokens: number
  totalTokens: number
  peakContextTokens: number
} {
  const turns = Math.max(1, Math.min(100, Math.round(params.turns || 1)))
  const baseIn = Math.max(0, Math.round(params.inputTokens || 0))
  const outPerTurn = Math.max(0, Math.round(params.outputTokensPerTurn || 0))
  const sysTok = Math.max(0, Math.round(params.systemPromptTokens ?? 220))
  const followUpOverhead = 60

  let totalPromptTokens = 0
  let totalCompletionTokens = 0
  let peakContextTokens = 0

  for (let k = 1; k <= turns; k++) {
    const contextThisTurn =
      sysTok + baseIn + (k > 1 ? (k - 1) * (outPerTurn + followUpOverhead) : 0)
    totalPromptTokens += contextThisTurn
    totalCompletionTokens += outPerTurn
    peakContextTokens = Math.max(peakContextTokens, contextThisTurn + outPerTurn)
  }

  return {
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens: totalPromptTokens + totalCompletionTokens,
    peakContextTokens
  }
}
