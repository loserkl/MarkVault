import { describe, expect, it } from 'vitest'
import {
  computeMaterialCharBudget,
  estimateCostUsd,
  estimateTokens,
  getModelContextWindow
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
})
