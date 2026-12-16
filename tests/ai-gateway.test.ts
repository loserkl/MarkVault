import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AiConfig } from '../src/shared/types'
import {
  resolveAiTarget,
  runGatewayStream,
  streamAiChatCompletion
} from '../src/main/ai/aiGateway'
import { clearAiUsageLedger, recordAiUsage, summarizeAiUsage } from '../src/main/ai/usageLedger'
import { resolvePanelRoute } from '../src/renderer/src/services/ai/panelRoute'

function makeConfig(): AiConfig {
  return {
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    hasApiKey: true,
    temperature: 0.7,
    systemPrompt: 'sys',
    activeProfileId: 'p-main',
    profiles: [
      {
        id: 'p-main',
        name: 'Main',
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        savedModels: ['gpt-4o', 'gpt-4o-mini'],
        hasApiKey: true,
        temperature: 0.7,
        systemPrompt: 'sys'
      },
      {
        id: 'p-local',
        name: 'Ollama',
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        hasApiKey: false,
        temperature: 0.5,
        systemPrompt: 'sys'
      }
    ],
    routing: {
      main: { profileId: 'p-main', model: 'gpt-4o' },
      fast: { profileId: 'p-main', model: 'gpt-4o-mini' },
      embedding: { profileId: 'p-local', model: 'nomic-embed-text' }
    }
  }
}

describe('AI Gateway routing, retries, timeouts, concurrency & usage ledger', () => {
  it('uses the same profile, host, tier and model for panel disclosure and dispatch', () => {
    const cfg = makeConfig()
    cfg.activeProfileId = 'p-local'
    cfg.baseUrl = cfg.profiles![1].baseUrl
    cfg.routing!.vision = { profileId: 'p-main', model: 'vision-test' }
    const defaults = { taskKind: 'chat', hasImage: false, agentMode: false, useKnowledge: false }
    const cases = [
      [defaults, 'p-local', 'qwen2.5:7b'],
      [{ ...defaults, hasImage: true }, 'p-main', 'vision-test'],
      [{ ...defaults, useKnowledge: true }, 'p-main', 'gpt-4o'],
      [{ ...defaults, capabilityId: 'write.translate' }, 'p-main', 'gpt-4o-mini'],
      [{ ...defaults, profileId: 'p-main', model: 'session-only' }, 'p-main', 'session-only'],
      [{ ...defaults, profileId: 'p-local', hasImage: true }, 'p-local', 'qwen2.5:7b']
    ] as const
    for (const [input, profileId, model] of cases) {
      const route = resolvePanelRoute(cfg, input)
      const target = resolveAiTarget({ config: cfg, getDecryptedKey: () => 'test-only', ...route.request })
      expect(target.profileId).toBe(profileId)
      expect(target.model).toBe(model)
      expect(route.model).toBe(model)
      expect(route.badge.host).toBe(new URL(target.baseUrl).host)
      expect(route.badge.isLocal).toBe(target.isLocal)
    }
  })

  it('discloses a separate remote search endpoint alongside a local answer model', () => {
    const cfg = makeConfig()
    cfg.routing!.embedding = { profileId: 'p-main', model: 'embed' }
    cfg.features = {
      semanticIndex: true, redactSensitive: true, localOnly: false, allowLocalOffline: false,
      inlineGhost: false, inlineGhostDailyCap: 0, autoTitleTags: false, agentTools: false
    }
    const input = { taskKind: 'chat', profileId: 'p-local', hasImage: false, agentMode: false, useKnowledge: true }
    const preview = resolvePanelRoute(cfg, input)
    expect(preview.badge.label).toContain('127.0.0.1')
    expect(preview.badge.label).toContain('api.openai.com')
    expect(preview.request.profileId).toBe('p-local')
    cfg.features.localOnly = true
    expect(resolvePanelRoute(cfg, input).badge.label).not.toContain('api.openai.com')
  })

  it('routes fast/embedding tiers and falls back unspecified tiers to main', () => {
    const cfg = makeConfig()
    const keyFn = () => 'sk-test-12345678'

    const fast = resolveAiTarget({ config: cfg, getDecryptedKey: keyFn, tier: 'fast' })
    expect(fast.model).toBe('gpt-4o-mini')
    expect(fast.profileId).toBe('p-main')

    const reasoning = resolveAiTarget({ config: cfg, getDecryptedKey: keyFn, tier: 'reasoning' })
    expect(reasoning.model).toBe('gpt-4o')

    const emb = resolveAiTarget({ config: cfg, getDecryptedKey: keyFn, tier: 'embedding' })
    expect(emb.profileId).toBe('p-local')
    expect(emb.model).toBe('nomic-embed-text')
    expect(emb.isLocal).toBe(true)
  })

  it('retries 429 before first token honoring Retry-After and succeeds', async () => {
    let attempts = 0
    const mockFetch = async (): Promise<Response> => {
      attempts++
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), {
          status: 429,
          headers: { 'retry-after': '0' }
        })
      }
      const sse =
        'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"世界"}}],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n' +
        'data: [DONE]\n\n'
      return new Response(sse, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    }

    let streamed = ''
    const full = await streamAiChatCompletion({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test-12345678',
      model: 'gpt-4o-mini',
      temperature: 0.7,
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: (d) => {
        streamed += d
      },
      fetchFn: mockFetch
    })

    expect(attempts).toBe(2)
    expect(full).toBe('你好世界')
    expect(streamed).toBe('你好世界')
  })

  it('aborts cleanly on stream idle timeout without retrying after first token', async () => {
    let attempts = 0
    const mockFetch = async (): Promise<Response> => {
      attempts++
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')
          )
          // Never closes or emits again -> triggers idle timeout
        }
      })
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    }

    let got = ''
    await expect(
      streamAiChatCompletion({
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test-12345678',
        model: 'gpt-4o-mini',
        temperature: 0.7,
        idleTimeoutMs: 1000,
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: (d) => {
          got += d
        },
        fetchFn: mockFetch
      })
    ).rejects.toThrow(/空闲超时/)

    expect(attempts).toBe(1)
    expect(got).toBe('partial')
  })

  it('caps per-profile concurrency to 3 and queues overflow cleanly', async () => {
    let inFlight = 0
    let peak = 0
    const mockFetch = async (): Promise<Response> => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 40))
      inFlight--
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 4, completion_tokens: 2 } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    const cfg = makeConfig()
    const target = resolveAiTarget({ config: cfg, getDecryptedKey: () => 'sk-test-12345678' })
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-gw-'))
    try {
      await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          runGatewayStream({
            target,
            messages: [{ role: 'user', content: `q-${i}` }],
            capability: 'write.polish',
            surface: 'inline',
            usageDir: tmpDir,
            fetchFn: mockFetch,
            onDelta: () => {}
          })
        )
      )
      expect(peak).toBeLessThanOrEqual(3)

      const summary = summarizeAiUsage(tmpDir, 30, {
        'gpt-4o': { inputPerMillion: 5, outputPerMillion: 15 }
      })
      expect(summary.totalRequests).toBe(5)
      expect(summary.totalTokens).toBe(30)
      expect(summary.estimatedCostUsd).toBeGreaterThan(0)
      expect(summary.byCapability[0].capability).toBe('write.polish')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('keeps the local calendar month budget independent of the selected report range', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-budget-'))
    const now = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 20, 12).getTime())
    try {
      for (const date of [new Date(2026, 10, 30, 23, 59), new Date(2026, 11, 1), new Date(2026, 11, 19)]) {
        recordAiUsage(dir, {
          ts: date.getTime(), capability: 'chat', surface: 'panel', profileId: 'p1',
          model: 'budget-test', promptTokens: 1000000, completionTokens: 0, totalTokens: 1000000, elapsedMs: 100, ok: true
        })
      }
      const pricing = { 'budget-test': { inputPerMillion: 1, outputPerMillion: 0 } }
      for (const [days, total] of [[7, 1], [90, 3]]) {
        const summary = summarizeAiUsage(dir, days, pricing)
        expect(summary.estimatedCostUsd).toBe(total)
        expect(summary.monthToDateCostUsd).toBe(2)
        expect(summary.recentEntries).toHaveLength(total)
      }
    } finally {
      now.mockRestore()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('records and summarizes usage ledger safely across models', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-ledger-'))
    try {
      recordAiUsage(tmpDir, {
        ts: Date.now(),
        capability: 'kb.ask',
        surface: 'panel',
        profileId: 'p1',
        model: 'deepseek-chat',
        promptTokens: 1000,
        completionTokens: 500,
        totalTokens: 1500,
        elapsedMs: 900,
        ok: true
      })
      const sum = summarizeAiUsage(tmpDir, 30)
      expect(sum.totalRequests).toBe(1)
      expect(sum.totalTokens).toBe(1500)
      expect(sum.byModel[0].model).toBe('deepseek-chat')
      expect(sum.estimatedCostUsd).toBeGreaterThan(0)
      expect(sum.byDay?.length).toBe(1)
      expect(sum.bySurface?.[0]).toMatchObject({ surface: 'panel', requests: 1, totalTokens: 1500 })
      expect(sum.avgElapsedMs).toBe(900)
      expect(sum.recentEntries).toHaveLength(1)

      const removed = clearAiUsageLedger(tmpDir)
      expect(removed).toBe(1)
      expect(summarizeAiUsage(tmpDir, 30).totalRequests).toBe(0)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
