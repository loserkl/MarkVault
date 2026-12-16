import { describe, expect, it } from 'vitest'
import {
  analyzeTextTokens,
  computeMaterialCharBudget,
  estimateCostUsd,
  estimateCostWithDefaults,
  estimateTokens,
  getModelContextWindow,
  resolveModelPricing,
  simulateMultiTurnTokens
} from '../src/shared/ai/tokens'

describe('AI Token Estimator & Context Budget', () => {
  it('estimates CJK and English mixed text accurately within practical tolerance', () => {
    const zh = '这是一个用于测试中文文档分词估算准确性的示例句子。' // 24 CJK chars
    const en = 'Hello world this is a simple English sentence for testing.' // 58 ASCII chars (~15 tok)
    expect(estimateTokens(zh)).toBeGreaterThanOrEqual(20)
    expect(estimateTokens(zh)).toBeLessThanOrEqual(28)
    expect(estimateTokens(en)).toBeGreaterThanOrEqual(12)
    expect(estimateTokens(en)).toBeLessThanOrEqual(18)
  })

  it('scales material char budget dynamically with model context window', () => {
    const small = computeMaterialCharBudget({ model: 'moonshot-v1-8k' })
    const large = computeMaterialCharBudget({ model: 'claude-sonnet-4-20250514' })
    expect(getModelContextWindow('moonshot-v1-8k')).toBe(8192)
    expect(getModelContextWindow('claude-sonnet-4-20250514')).toBe(200_000)
    expect(large).toBeGreaterThan(small)
    expect(small).toBeGreaterThanOrEqual(3000)
    expect(large).toBeLessThanOrEqual(48_000)
  })

  it('computes USD cost accurately from per-million pricing table', () => {
    const cost = estimateCostUsd('deepseek-chat', 500_000, 250_000, {
      'deepseek-chat': { inputPerMillion: 0.28, outputPerMillion: 0.42 }
    })
    expect(cost).toBeCloseTo(0.14 + 0.105, 5)
  })

  it('resolves custom, local, builtin, and unknown pricing properly', () => {
    expect(resolveModelPricing('qwen3:8b').source).toBe('local')
    expect(resolveModelPricing('qwen3:8b').pricing.inputPerMillion).toBe(0)

    const builtin = resolveModelPricing('deepseek-chat')
    expect(builtin.source).toBe('builtin')
    expect(builtin.pricing.inputPerMillion).toBeGreaterThan(0)

    const custom = resolveModelPricing('deepseek-chat-v3', {
      'deepseek-chat': { inputPerMillion: 0.1, outputPerMillion: 0.2 }
    })
    expect(custom.source).toBe('custom')
    expect(custom.pricing.outputPerMillion).toBe(0.2)

    expect(resolveModelPricing('my-unlisted-model').source).toBe('unknown')

    const est = estimateCostWithDefaults('gpt-4o-mini', 1_000_000, 500_000)
    expect(est.source).toBe('builtin')
    expect(est.costUsd).toBeCloseTo(0.15 + 0.3, 5)

    // Official model variants, provider prefixes, and swapped Claude version formats
    expect(resolveModelPricing('openai/gpt-5.4').source).toBe('builtin')
    expect(resolveModelPricing('openai/gpt-5.4').pricing.inputPerMillion).toBe(2.5)
    expect(resolveModelPricing('claude-4.5-sonnet').source).toBe('builtin')
    expect(resolveModelPricing('claude-sonnet-4-6-20260201').source).toBe('builtin')
    expect(resolveModelPricing('google/gemini-3-pro').source).toBe('builtin')
    expect(resolveModelPricing('grok-4').source).toBe('builtin')
  })

  it('analyzes text breakdown and simulates multi-turn token accumulation', () => {
    const stats = analyzeTextTokens('你好 MarkVault\nHello world 2026')
    expect(stats.cjkChars).toBe(2)
    expect(stats.latinWords).toBe(4)
    expect(stats.lines).toBe(2)
    expect(stats.tokens).toBeGreaterThan(5)

    const single = simulateMultiTurnTokens({
      inputTokens: 1000,
      outputTokensPerTurn: 500,
      turns: 1,
      systemPromptTokens: 200
    })
    expect(single.totalPromptTokens).toBe(1200)
    expect(single.totalCompletionTokens).toBe(500)
    expect(single.peakContextTokens).toBe(1700)

    const threeTurns = simulateMultiTurnTokens({
      inputTokens: 1000,
      outputTokensPerTurn: 500,
      turns: 3,
      systemPromptTokens: 200
    })
    // Turn 1: 1200; Turn 2: 1200 + 560 = 1760; Turn 3: 1200 + 1120 = 2320 -> sum = 5280
    expect(threeTurns.totalPromptTokens).toBe(5280)
    expect(threeTurns.totalCompletionTokens).toBe(1500)
    expect(threeTurns.totalTokens).toBe(6780)
    expect(threeTurns.peakContextTokens).toBe(2820)
  })
})
