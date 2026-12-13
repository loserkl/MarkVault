import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfigStore, type SecretCryptoAdapter } from '../src/main/core/configStore'
import {
  buildAnthropicMessagesUrl,
  isAnthropicEndpoint,
  parseSseBuffer,
  streamAiChatCompletion,
  testAiConnection
} from '../src/main/core/aiService'
import {
  clearAiConversations,
  deleteAiConversation,
  getAiConversation,
  listAiConversations,
  saveAiConversation,
  updateAiConversationMeta
} from '../src/main/core/aiHistoryStore'
import {
  computeAiInlineDiff,
  computeAiSideBySideDiff,
  deriveConversationTitle,
  splitReasoningAndAnswer
} from '../src/shared/aiTextDiff'

const tmpDirs: string[] = []
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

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

describe('AI Studio Phase 1: Multi-Profile ConfigStore', () => {
  it('stores independent encrypted API keys per profile and quick-switches models without losing keys', () => {
    const dir = makeTmpDir('mv-ai-profiles-')
    const store = new ConfigStore(dir, mockCrypto)

    // Configure default DeepSeek profile
    const cfg1 = store.updateAiConfig({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      savedModels: ['deepseek-chat', 'deepseek-reasoner'],
      apiKey: 'fixture-deepseek-key-111'
    })
    expect(cfg1.profiles).toHaveLength(1)
    expect(cfg1.hasApiKey).toBe(true)

    // Add a second Claude profile with its own independent key
    const cfg2 = store.upsertAiProfile({
      name: 'Claude 深度写作',
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'fixture-claude-key-222',
      activate: true
    })
    expect(cfg2.profiles).toHaveLength(2)
    expect(cfg2.provider).toBe('anthropic')
    expect(cfg2.hasApiKey).toBe(true)
    expect(store.getDecryptedAiApiKey()).toBe('fixture-claude-key-222')

    // Add a third local Ollama profile (keyless)
    const cfg3 = store.upsertAiProfile({
      name: '本地 Ollama',
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
      activate: true
    })
    expect(cfg3.profiles).toHaveLength(3)
    expect(cfg3.provider).toBe('ollama')
    expect(store.getDecryptedAiApiKey()).toBe('')

    // Switch back to DeepSeek profile with model override -> original encrypted key is still intact!
    const deepseekId = cfg1.activeProfileId!
    const switched = store.setActiveAiProfile(deepseekId, 'deepseek-reasoner')
    expect(switched.provider).toBe('deepseek')
    expect(switched.model).toBe('deepseek-reasoner')
    expect(switched.hasApiKey).toBe(true)
    expect(store.getDecryptedAiApiKey()).toBe('fixture-deepseek-key-111')

    // Raw config file on disk never stores plaintext keys
    const rawDisk = fs.readFileSync(path.join(dir, 'markvault-config.json'), 'utf8')
    expect(rawDisk).not.toContain('fixture-deepseek-key-111')
    expect(rawDisk).not.toContain('fixture-claude-key-222')

    // Delete Claude profile -> 2 remain, active stays DeepSeek
    const claudeId = cfg2.activeProfileId!
    const afterDel = store.deleteAiProfile(claudeId)
    expect(afterDel.profiles).toHaveLength(2)
    expect(afterDel.activeProfileId).toBe(deepseekId)
  })
})

describe('AI Studio Phase 1: Reasoning, Usage & Anthropic Native Streaming', () => {
  it('extracts reasoning_content, Responses reasoning, and token usage from SSE chunks', () => {
    const deepseekSse =
      'data: {"choices":[{"delta":{"reasoning_content":"先分析结构"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"这是正文"}}],"usage":{"prompt_tokens":120,"completion_tokens":45,"total_tokens":165}}\n\n' +
      'data: [DONE]\n\n'
    const parsed = parseSseBuffer(deepseekSse)
    expect(parsed.reasoningDeltas).toEqual(['先分析结构'])
    expect(parsed.deltas).toEqual(['这是正文'])
    expect(parsed.usage).toEqual({ promptTokens: 120, completionTokens: 45, totalTokens: 165 })
    expect(parsed.done).toBe(true)
  })

  it('supports Anthropic Messages API streaming (thinking + text + headers) and connection test', async () => {
    expect(isAnthropicEndpoint('https://api.anthropic.com/v1')).toBe(true)
    expect(buildAnthropicMessagesUrl('https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1/messages'
    )

    const seenHeaders: Record<string, string> = {}
    const customFetch = vi.fn(async (url: string, init?: RequestInit) => {
      Object.assign(seenHeaders, init?.headers as Record<string, string>)
      expect(url).toBe('https://api.anthropic.com/v1/messages')
      const body = JSON.parse(String(init?.body || '{}')) as { stream?: boolean; system?: string }
      if (body.stream) {
        expect(body.system).toBe('保持简洁')
        const sse =
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"逐步推导"}}\n\n' +
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"最终答案"}}\n\n' +
          'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":32}}\n\n' +
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(sse))
              controller.close()
            }
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } }
        )
      }
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    const probe = await testAiConnection({
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'fixture-anthropic-key',
      model: 'claude-sonnet-4-20250514',
      fetchFn: customFetch
    })
    expect(probe.ok).toBe(true)
    expect(probe.message).toContain('Claude')
    expect(seenHeaders['x-api-key']).toBe('fixture-anthropic-key')
    expect(seenHeaders['anthropic-version']).toBe('2023-06-01')

    const deltas: string[] = []
    const thoughts: string[] = []
    let usageTokens = 0
    const full = await streamAiChatCompletion({
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'fixture-anthropic-key',
      model: 'claude-sonnet-4-20250514',
      temperature: 0.7,
      messages: [
        { role: 'system', content: '保持简洁' },
        { role: 'user', content: '测试' }
      ],
      onDelta: (d) => deltas.push(d),
      onReasoningDelta: (r) => thoughts.push(r),
      onUsage: (u) => {
        usageTokens = u.completionTokens ?? 0
      },
      fetchFn: customFetch
    })
    expect(full).toBe('最终答案')
    expect(deltas).toEqual(['最终答案'])
    expect(thoughts).toEqual(['逐步推导'])
    expect(usageTokens).toBe(32)
  })
})

describe('AI Studio Phase 1: CJK Diff Engine & Think Tag Splitting', () => {
  it('computes precise CJK character + English word inline diff and aligned side-by-side rows', () => {
    const inline = computeAiInlineDiff('今天天气很好，适合写 Markdown 代码。', '今天天气晴朗，适合写 TypeScript 文档。')
    expect(inline.hasChanges).toBe(true)
    expect(inline.removedChars).toBeGreaterThan(0)
    expect(inline.addedChars).toBeGreaterThan(0)
    expect(inline.segments.some((s) => s.kind === 'removed' && s.text.includes('Markdown'))).toBe(true)
    expect(inline.segments.some((s) => s.kind === 'added' && s.text.includes('TypeScript'))).toBe(true)

    const split = computeAiSideBySideDiff('第一行\n旧第二行\n第三行', '第一行\n新第二行\n追加行\n第三行')
    expect(split.some((r) => r.leftKind === 'removed' && r.rightKind === 'added')).toBe(true)
    expect(split.some((r) => r.leftKind === 'empty' && r.rightKind === 'added')).toBe(true)
  })

  it('splits closed and streaming unclosed <think> tags cleanly', () => {
    const closed = splitReasoningAndAnswer('<think>内部推理步骤</think>\n\n润色后的正文', '', false)
    expect(closed.reasoning).toBe('内部推理步骤')
    expect(closed.answer).toBe('润色后的正文')
    expect(closed.thinkingInProgress).toBe(false)

    const streamingOpen = splitReasoningAndAnswer('<think>正在思考中...', '', true)
    expect(streamingOpen.reasoning).toBe('正在思考中...')
    expect(streamingOpen.answer).toBe('')
    expect(streamingOpen.thinkingInProgress).toBe(true)

    expect(deriveConversationTitle('## 请总结这篇文档\n[引用材料 · 来源：测试]\n正文')).toBe('请总结这篇文档')
  })
})

describe('AI Studio Phase 1: Local Conversation History Store', () => {
  it('saves, filters by note, searches, pins, renames, and deletes conversations atomically', () => {
    const dir = makeTmpDir('mv-ai-history-')
    const now = Date.now()

    saveAiConversation(dir, {
      id: 'c1',
      title: '架构设计讨论',
      noteId: 'note-1',
      noteTitle: '架构评审',
      pinned: false,
      model: 'deepseek-chat',
      createdAt: now - 5000,
      updatedAt: now - 2000,
      messages: [
        { id: 'u1', role: 'user', content: '请优化同步链路', createdAt: now - 5000 },
        { id: 'a1', role: 'assistant', content: '建议引入幂等队列', createdAt: now - 2000 }
      ]
    })

    saveAiConversation(dir, {
      id: 'c2',
      title: '周报润色',
      noteId: 'note-2',
      noteTitle: '本周总结',
      pinned: false,
      model: 'claude-sonnet-4-20250514',
      createdAt: now - 1000,
      updatedAt: now,
      messages: [{ id: 'u2', role: 'user', content: '润色这段周报', createdAt: now - 1000 }]
    })

    // Pin older conversation c1 -> sorts ahead of newer c2
    updateAiConversationMeta(dir, 'c1', { pinned: true, title: '核心架构讨论' })
    const all = listAiConversations(dir)
    expect(all.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(all[0].title).toBe('核心架构讨论')
    expect(all[0].pinned).toBe(true)

    // Filter by noteId & search query
    expect(listAiConversations(dir, { noteId: 'note-2' }).map((c) => c.id)).toEqual(['c2'])
    expect(listAiConversations(dir, { query: '幂等队列' }).map((c) => c.id)).toEqual(['c1'])

    // Reload full record
    const loaded = getAiConversation(dir, 'c1')
    expect(loaded?.messages).toHaveLength(2)

    // Delete & clear
    expect(deleteAiConversation(dir, 'c1')).toBe(true)
    expect(listAiConversations(dir)).toHaveLength(1)
    expect(clearAiConversations(dir)).toBe(1)
    expect(listAiConversations(dir)).toHaveLength(0)
  })
})
