import { describe, expect, it } from 'vitest'
import { runStructuredAiJob } from '../src/main/ai/aiJobs'
import type { ResolvedAiTarget } from '../src/main/ai/aiGateway'
import { getAiCapability } from '../src/shared/ai/capabilities'

const MOCK_TARGET: ResolvedAiTarget = {
  profileId: 'p1',
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKey: 'sk-test-12345678',
  temperature: 0.2,
  systemPrompt: '',
  connectTimeoutMs: 10_000,
  idleTimeoutMs: 10_000,
  isLocal: false
}

describe('Structured AI Jobs with automatic repair retry', () => {
  it('extracts JSON from markdown code fences and validates schema', async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '```json\n{"titles":["架构方案设计"],"tags":["架构","设计"]}\n```'
              }
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )

    const res = await runStructuredAiJob<{ titles: string[]; tags: string[] }>({
      target: MOCK_TARGET,
      userPrompt: '生成标题和标签',
      schema: getAiCapability('write.title-tags-auto')!.schema,
      capability: 'write.title-tags-auto',
      surface: 'test',
      fetchFn: mockFetch
    })

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.repaired).toBe(false)
      expect(res.data.titles).toEqual(['架构方案设计'])
      expect(res.data.tags).toEqual(['架构', '设计'])
    }
  })

  it('automatically repairs malformed output once and succeeds on second attempt', async () => {
    let calls = 0
    const mockFetch = async () => {
      calls++
      const content =
        calls === 1
          ? '{"titles": []}' // fails minItems: 1 and missing tags
          : '{"titles":["复盘总结"],"tags":["周报","复盘"]}'
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }

    const res = await runStructuredAiJob<{ titles: string[]; tags: string[] }>({
      target: MOCK_TARGET,
      userPrompt: '生成标题',
      schema: getAiCapability('write.title-tags-auto')!.schema,
      capability: 'write.title-tags-auto',
      surface: 'test',
      fetchFn: mockFetch
    })

    expect(calls).toBe(2)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.repaired).toBe(true)
      expect(res.data.titles[0]).toBe('复盘总结')
    }
  })

  it('returns structured failure after two invalid outputs', async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'not json at all' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })

    const res = await runStructuredAiJob({
      target: MOCK_TARGET,
      userPrompt: 'test',
      schema: getAiCapability('write.title-tags-auto')!.schema,
      capability: 'write.title-tags-auto',
      surface: 'test',
      fetchFn: mockFetch
    })

    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toContain('校验失败')
    }
  })
})
