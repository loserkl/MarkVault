import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildChatCompletionsUrl,
  parseSseBuffer,
  validateAiBaseUrl
} from '../src/main/core/aiService'
import { ConfigStore, type SecretCryptoAdapter } from '../src/main/core/configStore'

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

  it('enforces https for remote endpoints while allowing local Ollama http://127.0.0.1', () => {
    expect(buildChatCompletionsUrl('https://api.deepseek.com/v1/')).toBe(
      'https://api.deepseek.com/v1/chat/completions'
    )
    expect(buildChatCompletionsUrl('http://127.0.0.1:11434/v1')).toBe(
      'http://127.0.0.1:11434/v1/chat/completions'
    )
    expect(() => validateAiBaseUrl('http://example.com/v1')).toThrow(/https/i)
    expect(() => validateAiBaseUrl('https://user:pass@api.openai.com/v1')).toThrow(/API Key/)
  })

  it('encrypts AI API key via OS crypto adapter and never exposes plaintext in getAiConfig()', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-cfg-'))
    tmpDirs.push(dir)
    const store = new ConfigStore(dir, mockCrypto)

    const updated = store.updateAiConfig({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-secret-key-999'
    })
    expect(updated.hasApiKey).toBe(true)
    expect(updated.provider).toBe('deepseek')
    expect(store.getDecryptedAiApiKey()).toBe('sk-secret-key-999')

    const rawJson = fs.readFileSync(path.join(dir, 'markvault-config.json'), 'utf8')
    expect(rawJson).not.toContain('sk-secret-key-999')

    const cleared = store.updateAiConfig({ clearApiKey: true })
    expect(cleared.hasApiKey).toBe(false)
    expect(store.getDecryptedAiApiKey()).toBe('')
  })
})
