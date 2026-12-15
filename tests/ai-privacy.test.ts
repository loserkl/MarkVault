import { describe, expect, it } from 'vitest'
import type { AiConfig } from '../src/shared/types'
import { redactSensitiveForAi } from '../src/shared/ai/hosts'
import { resolveAiTarget } from '../src/main/ai/aiGateway'
import { NetworkGuard, OfflineModeBlockedError } from '../src/main/core/networkGuard'

describe('AI Privacy Guards (Local-Only, Redaction & Strict Offline Loopback Exemption)', () => {
  it('blocks remote endpoints when features.localOnly is enabled while allowing Ollama', () => {
    const baseCfg: AiConfig = {
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o',
      hasApiKey: true,
      temperature: 0.7,
      systemPrompt: '',
      activeProfileId: 'remote',
      profiles: [
        {
          id: 'remote',
          name: 'OpenAI',
          provider: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o',
          hasApiKey: true,
          temperature: 0.7,
          systemPrompt: ''
        },
        {
          id: 'local',
          name: 'Ollama',
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434/v1',
          model: 'qwen2.5:7b',
          hasApiKey: false,
          temperature: 0.5,
          systemPrompt: ''
        }
      ],
      features: {
        inlineGhost: false,
        inlineGhostDailyCap: 300,
        autoTitleTags: false,
        semanticIndex: false,
        agentTools: false,
        localOnly: true,
        redactSensitive: true,
        allowLocalOffline: false
      }
    }

    expect(() =>
      resolveAiTarget({ config: baseCfg, getDecryptedKey: () => 'sk-12345678', profileId: 'remote' })
    ).toThrow(/仅使用本机模型/)

    const localTarget = resolveAiTarget({
      config: baseCfg,
      getDecryptedKey: () => '',
      profileId: 'local'
    })
    expect(localTarget.isLocal).toBe(true)
  })

  it('redacts API keys, private keys, bearer tokens, password fields, and CN ID numbers', () => {
    const sample = [
      'API: sk-proj-abcdefghijklmnop12345',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
      'password: MySuperSecretPassword123',
      '身份证：11010119900307123X',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQE\n-----END RSA PRIVATE KEY-----'
    ].join('\n')

    const { text, redactedCount } = redactSensitiveForAi(sample)
    expect(redactedCount).toBeGreaterThanOrEqual(5)
    expect(text).not.toContain('sk-proj-abcdefghijklmnop12345')
    expect(text).not.toContain('MySuperSecretPassword123')
    expect(text).not.toContain('11010119900307123X')
    expect(text).not.toContain('MIIEowIBAAKCAQE')
    expect(text).toContain('[已脱敏:API密钥]')
    expect(text).toContain('[已脱敏:证件号]')
    expect(text).toContain('[已脱敏:私钥]')
  })

  it('blocks loopback AI in strict offline mode by default, and exempts ONLY loopback when explicitly opted in', () => {
    const guard = new NetworkGuard()
    guard.setStrictOfflineMode(true)

    // Default: strict offline blocks even 127.0.0.1 Ollama
    expect(() =>
      guard.assertAllowed({ source: 'ai', method: 'POST', url: 'http://127.0.0.1:11434/v1/chat/completions' })
    ).toThrow(OfflineModeBlockedError)

    // Opt-in loopback exemption: allows ONLY 127.0.0.1 / localhost for source='ai'
    guard.setAllowLocalAiOffline(true)
    expect(() =>
      guard.assertAllowed({ source: 'ai', method: 'POST', url: 'http://127.0.0.1:11434/v1/chat/completions' })
    ).not.toThrow()
    expect(() =>
      guard.assertAllowed({ source: 'ai', method: 'POST', url: 'http://localhost:11434/api/tags' })
    ).not.toThrow()

    // LAN and remote remain strictly blocked!
    expect(() =>
      guard.assertAllowed({ source: 'ai', method: 'POST', url: 'http://192.168.1.50:11434/v1/chat/completions' })
    ).toThrow(OfflineModeBlockedError)
    expect(() =>
      guard.assertAllowed({ source: 'ai', method: 'POST', url: 'https://api.openai.com/v1/chat/completions' })
    ).toThrow(OfflineModeBlockedError)
    // Non-AI sources on loopback remain blocked in strict offline
    expect(() =>
      guard.assertAllowed({ source: 'web-tool', method: 'GET', url: 'http://127.0.0.1:8080/' })
    ).toThrow(OfflineModeBlockedError)
  })
})
