import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildChatCompletionsUrl,
  buildModelsDiscoveryCandidates,
  buildResponsesUrl,
  extractAiErrorDetail,
  fetchAiModels,
  isLocalOrLanHostname,
  normalizeAiBaseUrl,
  parseAiPasteInput,
  parseModelsResponse,
  parseSseBuffer,
  streamAiChatCompletion,
  testAiConnection,
  validateAiBaseUrl
} from '../src/main/core/aiService'
import {
  captureExecutableIdentity,
  ConfigStore,
  describeUnavailableSecretStorage,
  isExecutableReplacedOnDisk,
  type SecretCryptoAdapter
} from '../src/main/core/configStore'

const tmpDirs: string[] = []

const mockCrypto: SecretCryptoAdapter = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
  decrypt: (cipher) => {
    const decoded = Buffer.from(cipher, 'base64').toString('utf8')
    return decoded.startsWith('enc:') ? decoded.slice(4) : decoded
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe('AI Service: SSE Streaming Parser, URL Validation & Encrypted Key Storage', () => {
  it('parses incremental SSE chunks cleanly including partial lines and [DONE]', () => {
    const part1 =
      'data: {"choices":[{"delta":{"content":"月落"}}]}\n\ndata: {"choices":[{"delta":{"content":"乌啼'
    const r1 = parseSseBuffer(part1)
    expect(r1.deltas).toEqual(['月落'])
    expect(r1.done).toBe(false)

    const part2 = `${r1.rest}霜满天"}}]}\n\ndata: [DONE]\n`
    const r2 = parseSseBuffer(part2)
    expect(r2.deltas).toEqual(['乌啼霜满天'])
    expect(r2.done).toBe(true)
  })

  it('enforces https for remote endpoints while allowing local and LAN http services', () => {
    expect(buildChatCompletionsUrl('https://api.deepseek.com/v1/')).toBe(
      'https://api.deepseek.com/v1/chat/completions'
    )
    expect(buildChatCompletionsUrl('http://127.0.0.1:11434/v1')).toBe(
      'http://127.0.0.1:11434/v1/chat/completions'
    )
    expect(buildChatCompletionsUrl('http://192.168.1.50:11434/v1')).toBe(
      'http://192.168.1.50:11434/v1/chat/completions'
    )
    expect(isLocalOrLanHostname('10.0.0.8')).toBe(true)
    expect(isLocalOrLanHostname('172.16.2.4')).toBe(true)
    expect(isLocalOrLanHostname('172.31.255.1')).toBe(true)
    expect(isLocalOrLanHostname('172.15.0.1')).toBe(false)
    expect(isLocalOrLanHostname('mac-mini.local')).toBe(true)
    expect(() => validateAiBaseUrl('http://example.com/v1')).toThrow(/https/i)
    expect(() => validateAiBaseUrl('https://user:pass@api.openai.com/v1')).toThrow(/API Key/)
  })

  it('normalizes pasted endpoint suffixes and preserves query parameters', () => {
    expect(normalizeAiBaseUrl('https://proxy.example.test/v1/chat/completions')).toBe(
      'https://proxy.example.test/v1'
    )
    expect(normalizeAiBaseUrl('https://proxy.example.test/v1/models?token=abc')).toBe(
      'https://proxy.example.test/v1?token=abc'
    )
    expect(buildChatCompletionsUrl('https://proxy.example.test/v1/models?token=abc')).toBe(
      'https://proxy.example.test/v1/chat/completions?token=abc'
    )
    expect(normalizeAiBaseUrl('http://192.168.1.20:11434/api/tags')).toBe(
      'http://192.168.1.20:11434'
    )
  })

  it('builds prioritized model discovery candidates for bare, versioned, and query URLs', () => {
    const bare = buildModelsDiscoveryCandidates('https://proxy.example.test')
    expect(bare.map((c) => c.modelsUrl)).toEqual([
      'https://proxy.example.test/v1/models',
      'https://proxy.example.test/models',
      'https://proxy.example.test/api/tags'
    ])
    expect(bare[0].resolvedBaseUrl).toBe('https://proxy.example.test/v1')

    const versioned = buildModelsDiscoveryCandidates('https://open.bigmodel.cn/api/paas/v4/chat/completions')
    expect(versioned.map((c) => c.modelsUrl)).toEqual([
      'https://open.bigmodel.cn/api/paas/v4/models',
      'https://open.bigmodel.cn/api/tags'
    ])
    expect(versioned[0].resolvedBaseUrl).toBe('https://open.bigmodel.cn/api/paas/v4')

    const withQuery = buildModelsDiscoveryCandidates('https://proxy.example.test?key=xyz')
    expect(withQuery[0]).toMatchObject({
      modelsUrl: 'https://proxy.example.test/v1/models?key=xyz',
      resolvedBaseUrl: 'https://proxy.example.test/v1?key=xyz'
    })
  })

  it('parses OpenAI, Ollama, Gemini, nested, and bare-array model payloads with deduplication', () => {
    expect(
      parseModelsResponse({
        data: [
          { id: 'gpt-4o', owned_by: 'openai' },
          { id: 'gpt-4o', owned_by: 'duplicate' },
          { id: 'deepseek-r1', ownedBy: 'deepseek' }
        ]
      })
    ).toEqual([
      { id: 'gpt-4o', ownedBy: 'openai' },
      { id: 'deepseek-r1', ownedBy: 'deepseek' }
    ])

    expect(
      parseModelsResponse({
        models: [{ name: 'qwen2.5:14b' }, { model: 'llama3.2:latest' }, { name: 'models/gemini-2.5-flash' }]
      })
    ).toEqual([{ id: 'qwen2.5:14b' }, { id: 'llama3.2:latest' }, { id: 'gemini-2.5-flash' }])

    expect(parseModelsResponse({ data: { data: ['claude-sonnet-4', 'claude-sonnet-4'] } })).toEqual([
      { id: 'claude-sonnet-4' }
    ])
  })

  it('auto-discovers models from bare friend URL, falls back to Ollama /api/tags, and reports 401 cleanly', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://proxy.example.test/v1/models') {
        return new Response(
          JSON.stringify({ data: [{ id: 'gpt-4o-mini', owned_by: 'openai' }, { id: 'deepseek-chat' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === 'http://192.168.1.50:11434/api/tags') {
        return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
      if (url === 'https://auth-only.example.com/v1/models') {
        return new Response('Unauthorized', { status: 401 })
      }
      return new Response('Not Found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const res1 = await fetchAiModels({ baseUrl: 'https://proxy.example.test' })
    expect(res1.ok).toBe(true)
    expect(res1.resolvedBaseUrl).toBe('https://proxy.example.test/v1')
    expect(res1.models.map((m) => m.id)).toEqual(['gpt-4o-mini', 'deepseek-chat'])

    const res2 = await fetchAiModels({ baseUrl: 'http://192.168.1.50:11434' })
    expect(res2.ok).toBe(true)
    expect(res2.resolvedBaseUrl).toBe('http://192.168.1.50:11434/v1')
    expect(res2.models).toEqual([{ id: 'qwen2.5:7b' }])

    const res3 = await fetchAiModels({ baseUrl: 'https://auth-only.example.com' })
    expect(res3.ok).toBe(false)
    expect(res3.message).toContain('API Key')
  })

  it('encrypts AI API key via OS crypto adapter, never leaks across origins, and hides plaintext', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-cfg-'))
    tmpDirs.push(dir)
    const store = new ConfigStore(dir, mockCrypto)

    const updated = store.updateAiConfig({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'markvault-test-only-credential'
    })
    expect(updated.hasApiKey).toBe(true)
    expect(updated.provider).toBe('deepseek')
    expect(store.getDecryptedAiApiKey()).toBe('markvault-test-only-credential')

    // Updating model on the same origin keeps the stored key
    const sameHost = store.updateAiConfig({ model: 'deepseek-reasoner' })
    expect(sameHost.hasApiKey).toBe(true)
    expect(store.getDecryptedAiApiKey()).toBe('markvault-test-only-credential')

    // Switching to another host without providing a new key clears the previous host's key
    const switchedHost = store.updateAiConfig({
      provider: 'custom',
      baseUrl: 'https://friend-proxy.example.com/v1',
      model: 'gpt-4o'
    })
    expect(switchedHost.hasApiKey).toBe(false)
    expect(store.getDecryptedAiApiKey()).toBe('')

    const rawJson = fs.readFileSync(path.join(dir, 'markvault-config.json'), 'utf8')
    expect(rawJson).not.toContain('markvault-test-only-credential')

    store.updateAiConfig({ apiKey: 'markvault-test-only-credential' })
    expect(store.getAiConfig().hasApiKey).toBe(true)
    const cleared = store.updateAiConfig({ clearApiKey: true })
    expect(cleared.hasApiKey).toBe(false)
    expect(store.getDecryptedAiApiKey()).toBe('')
  })

  it('parses combined URL + API key paste inputs cleanly', () => {
    const relayUrl = 'https://relay.example.test/v1'
    const parserFixtureKey = ['sk', 'markvault-parser-fixture-only'].join('-')
    expect(parseAiPasteInput(`${relayUrl} ${parserFixtureKey}`)).toEqual({
      url: relayUrl,
      apiKey: parserFixtureKey
    })
    expect(parseAiPasteInput(`接口：https://api.example.com/v1\nKey：${parserFixtureKey}`)).toEqual({
      url: 'https://api.example.com/v1',
      apiKey: parserFixtureKey
    })
    expect(parseAiPasteInput(relayUrl)).toEqual({ url: relayUrl, apiKey: undefined })
  })

  it('parses OpenAI Responses API SSE events and extracts JSON error details', () => {
    const sse =
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"你好"}\n\n' +
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"世界"}\n\n' +
      'event: response.completed\ndata: {"type":"response.completed"}\n\n'
    const parsed = parseSseBuffer(sse)
    expect(parsed.deltas).toEqual(['你好', '世界'])
    expect(parsed.done).toBe(true)

    expect(extractAiErrorDetail('{"error":"Invalid API key"}')).toBe('Invalid API key')
    expect(
      extractAiErrorDetail('{"error":{"message":"All credentials for model x are unavailable"}}')
    ).toBe('All credentials for model x are unavailable')
    expect(buildResponsesUrl('https://relay.example.com/v1/chat/completions')).toBe(
      'https://relay.example.com/v1/responses'
    )
  })

  it('falls back to /v1/responses when /v1/chat/completions is unsupported and surfaces 401/503 details', async () => {
    const customFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://codex-only.example.com/v1/chat/completions') {
        return new Response('{"error":"Endpoint not found"}', { status: 404 })
      }
      if (url === 'https://codex-only.example.com/v1/responses') {
        const body = JSON.parse(String(init?.body || '{}')) as { stream?: boolean }
        if (body.stream) {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"type":"response.output_text.delta","delta":"OK!"}\n\ndata: {"type":"response.completed"}\n\n'
                )
              )
              controller.close()
            }
          })
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' }
          })
        }
        return new Response(
          JSON.stringify({
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === 'https://bad-key.example.com/v1/models') {
        return new Response('{"error":"Invalid API key"}', { status: 401 })
      }
      if (url === 'https://bad-model.example.com/v1/chat/completions') {
        return new Response(
          '{"error":{"message":"All credentials for model foo are temporarily unavailable"}}',
          { status: 503 }
        )
      }
      return new Response('Not Found', { status: 404 })
    })

    const testOk = await testAiConnection({
      baseUrl: 'https://codex-only.example.com/v1',
      apiKey: 'markvault-test-only-credential',
      model: 'gpt-6.2-sol',
      fetchFn: customFetch
    })
    expect(testOk.ok).toBe(true)
    expect(testOk.message).toContain('Responses')

    const chunks: string[] = []
    const full = await streamAiChatCompletion({
      baseUrl: 'https://codex-only.example.com/v1',
      apiKey: 'markvault-test-only-credential',
      model: 'gpt-6.2-sol',
      temperature: 0.7,
      messages: [
        { role: 'system', content: 'be concise' },
        { role: 'user', content: 'say ok' }
      ],
      onDelta: (d) => chunks.push(d),
      fetchFn: customFetch
    })
    expect(full).toBe('OK!')
    expect(chunks).toEqual(['OK!'])

    const badKey = await fetchAiModels({
      baseUrl: 'https://bad-key.example.com/v1',
      apiKey: 'test-only-invalid-credential',
      fetchFn: customFetch
    })
    expect(badKey.ok).toBe(false)
    expect(badKey.message).toContain('Invalid API key')

    const badModel = await testAiConnection({
      baseUrl: 'https://bad-model.example.com/v1',
      apiKey: 'markvault-test-only-credential',
      model: 'foo',
      fetchFn: customFetch
    })
    expect(badModel.ok).toBe(false)
    expect(badModel.message).toContain('All credentials for model foo')
  })

  it('detects executable replacement on disk and surfaces actionable secret-storage diagnostics', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-crypto-diag-'))
    tmpDirs.push(dir)

    const binPath = path.join(dir, 'MarkVault')
    fs.writeFileSync(binPath, 'v1')
    const initial = captureExecutableIdentity(binPath)
    expect(initial).not.toBeNull()
    expect(isExecutableReplacedOnDisk(initial)).toBe(false)

    // Replace binary atomically with a new inode (simulating reinstall while running)
    const nextPath = path.join(dir, 'MarkVault.new')
    fs.writeFileSync(nextPath, 'v2-longer')
    fs.renameSync(nextPath, binPath)
    expect(isExecutableReplacedOnDisk(initial)).toBe(true)

    const replacedHint = describeUnavailableSecretStorage({
      platform: 'darwin',
      executableReplaced: true
    })
    expect(replacedHint).toContain('覆盖更新')
    expect(replacedHint).toContain('重新打开 MarkVault')

    const unavailableWithReason: SecretCryptoAdapter = {
      isAvailable: () => false,
      encrypt: () => {
        throw new Error('unavailable')
      },
      decrypt: () => {
        throw new Error('unavailable')
      },
      getUnavailableReason: () => replacedHint
    }
    const store = new ConfigStore(dir, unavailableWithReason)
    expect(() =>
      store.upsertAiProfile({
        name: 'Test Profile',
        provider: 'custom',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-test',
        apiKey: 'test-only-key'
      })
    ).toThrow(/系统安全存储不可用，无法安全保存 AI API Key（.*覆盖更新.*）/)

    const throwingEncrypt: SecretCryptoAdapter = {
      isAvailable: () => true,
      encrypt: () => {
        throw new Error('Keychain access denied')
      },
      decrypt: () => '',
      getUnavailableReason: () =>
        describeUnavailableSecretStorage({ platform: 'darwin', executableReplaced: false })
    }
    const store2 = new ConfigStore(dir, throwingEncrypt)
    expect(() =>
      store2.upsertAiProfile({
        name: 'Test Profile 2',
        provider: 'custom',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-test',
        apiKey: 'test-only-key'
      })
    ).toThrow(/系统安全存储不可用，无法安全保存 AI API Key（.*钥匙串访问.*）/)
  })
})
