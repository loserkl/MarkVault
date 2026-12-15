import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  changeAiMemory, closeAllAiHistoryDbs, listAiMemories, memoryContext
} from '../src/main/ai/aiHistoryDb'
import { registerAiIpcHandlers, type RegisterAiIpcDeps } from '../src/main/ai/aiIpc'
import { NetworkGuard } from '../src/main/core/networkGuard'
import { MEMORY_LENGTH, MEMORY_LIMIT } from '../src/shared/ai/assistantTasks'
import type { AiConfig, AiRetrieveResult, AiStreamEvent } from '../src/shared/types'

let dir: string
const local = 'http://127.0.0.1:11434/v1'
const remote = 'https://model.example.invalid/v1'
const save = (text: string, allowRemote = false, id?: string) =>
  changeAiMemory(dir, { action: 'save', text, allowRemote, id })

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-memory-'))
})
afterEach(() => {
  closeAllAiHistoryDbs()
  fs.rmSync(dir, { force: true, recursive: true })
})

describe('Vault-specific preferences', () => {
  it('persists edits and deletions on reopen and keeps vaults independent', () => {
    const [entry] = save('  简洁回答  ')
    expect(entry).toMatchObject({ text: '简洁回答', allowRemote: false })
    expect(listAiMemories(path.join(dir, 'other'))).toEqual([])
    closeAllAiHistoryDbs()
    expect(listAiMemories(dir)).toEqual([entry])
    expect(save('详细回答', true, entry.id)).toEqual([{ ...entry, text: '详细回答', allowRemote: true }])
    changeAiMemory(dir, { action: 'delete', id: entry.id })
    closeAllAiHistoryDbs()
    expect(listAiMemories(dir)).toEqual([])
    expect(() => save('旧窗口', false, entry.id)).toThrow('已删除')
  })

  it('prevents accidental secret storage, duplicates and oversized preference lists', () => {
    expect(() => save('   ')).toThrow()
    expect(() => save('x'.repeat(MEMORY_LENGTH + 1))).toThrow()
    expect(() => save('password=' + 'sample'.repeat(3))).toThrow('口令')
    const [first] = save('首选项')
    expect(() => save(' 首选项 ')).toThrow('已保存')
    for (let n = 1; n < MEMORY_LIMIT; n++) save('第' + n + '项')
    expect(() => save('额外项')).toThrow('最多')
    expect(save('修改首选项', false, first.id)).toHaveLength(MEMORY_LIMIT)
  })

  it('treats LAN endpoints as remote for opt-in and immediately honors revocation', () => {
    const [entry] = save('私有偏好')
    for (const url of [local, 'http://localhost', 'http://[::1]']) expect(memoryContext(dir, url)).toContain('私有偏好')
    for (const url of [remote, 'http://192.168.1.5:8080', 'http://localhost.example.invalid', '']) {
      expect(memoryContext(dir, url)).toBe('')
    }
    save('私有偏好', true, entry.id)
    expect(memoryContext(dir, remote)).toContain('私有偏好')
    save('私有偏好', false, entry.id)
    expect(memoryContext(dir, remote)).toBe('')
  })
})

function setup() {
  const config: AiConfig = {
    provider: 'openai', baseUrl: remote, model: 'fixture', hasApiKey: true,
    temperature: 0, systemPrompt: '预设指令'
  }
  const note = { id: 'a', title: '周会', contentMd: '# 结论\n确定交付', isLocked: false, isDeleted: false }
  const handlers = new Map<string, Parameters<RegisterAiIpcDeps['handle']>[1]>()
  const streams = new Map<string, AbortController>()
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ choices: [{ message: { content: '测试回复' } }] })
  )
  const runtime = registerAiIpcHandlers({
    handle: (channel, handler) => handlers.set(channel, handler),
    configStore: {
      getAiConfig: () => config, getDecryptedAiApiKey: () => 'fixture'
    } as RegisterAiIpcDeps['configStore'],
    networkGuard: new NetworkGuard(), aiNetFetch: fetch, activeAiStreams: streams, sendToAllWindows: () => {},
    vault: {
      getLocalDir: () => dir, isNoteLocked: () => note.isLocked, getNote: (id) => id === note.id ? note : null,
      searchNotesFts: () => [{ id: note.id, title: note.title }],
      listUnlockedNoteIds: () => [note.id], countUnlockedNotes: () => 1,
      workspaceAdapter: {} as RegisterAiIpcDeps['vault']['workspaceAdapter']
    }
  })
  const sender = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: (_channel: string, event: AiStreamEvent) => {
      if (event.type === 'done' || event.type === 'error') sender.emit('finish', event)
    }
  })
  const invoke = (name: string, args: unknown) => handlers.get(name)!({ sender } as unknown as IpcMainInvokeEvent, args)
  const run = async (params: Record<string, unknown> = {}) => {
    const done = new Promise<AiStreamEvent>((resolve) => sender.once('finish', resolve))
    invoke('ai:run', {
      requestId: 'fixture', surface: 'panel', capability: 'write.chat', useMemory: true,
      messages: [{ role: 'user', content: '问题' }], ...params
    })
    return done
  }
  return { config, fetch, sender, note, streams, run, invoke, runtime }
}

describe('Assistant IPC dispatch', () => {
  it('merges permitted preferences with the real outbound system prompt only for opted-in ordinary chat', async () => {
    const { invoke, fetch, config, run } = setup()
    invoke('ai:memory-change', { action: 'save', text: '本地专用', allowRemote: false })
    save('已授权远端使用', true)
    expect(invoke('ai:memories', undefined)).toHaveLength(2)
    expect((await run()).type).toBe('done')
    const body = () => String(fetch.mock.calls.at(-1)![1]?.body)
    expect(body()).toContain('预设指令')
    expect(body()).toContain('已授权远端使用')
    expect(body()).not.toContain('本地专用')
    config.baseUrl = local
    await run()
    expect(body()).toContain('本地专用')
    for (const params of [{ useMemory: false }, { surface: 'plugin' }, { capability: 'kb.ask' }, { enableTools: true }]) {
      await run(params)
      expect(body()).not.toMatch(/本地专用|已授权远端使用/)
    }
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('rejects changed targets and stale, locked or deleted citations before network dispatch', async () => {
    const { note, fetch, run, invoke, sender, streams, config } = setup()
    const { items }: AiRetrieveResult = await invoke('ai:retrieve', { query: '交付' })
    expect(items).toHaveLength(1)
    const params = { surface: 'assistant-task', capability: 'kb.research', sources: items, expectedBaseUrl: remote }
    expect((await run(params)).type).toBe('done')
    await vi.waitFor(() => expect(streams.size).toBe(0))
    expect((await run({ ...params, profileId: 'removed' })).type).toBe('error')
    config.baseUrl = local
    expect((await run(params)).type).toBe('error')
    config.baseUrl = remote
    for (const key of ['isLocked', 'isDeleted'] as const) {
      note[key] = true
      expect((await run(params)).type).toBe('error')
      note[key] = false
    }
    note.contentMd = '# 结论\n取消交付'
    expect((await run(params)).type).toBe('error')
    expect(fetch).toHaveBeenCalledOnce()
    expect(streams.size).toBe(0)
    expect(sender.listenerCount('destroyed')).toBe(0)
  })

  it('masks the entire credential before chunking a long note', async () => {
    const { note, invoke } = setup()
    note.contentMd = '交付配置\n-----BEGIN PRIVATE KEY-----\n' + 'fixture'.repeat(250) + '\n-----END PRIVATE KEY-----'
    const result: AiRetrieveResult = await invoke('ai:retrieve', { query: '配置' })
    expect(result.materialText).toContain('已脱敏')
    expect(JSON.stringify(result.items)).not.toContain('fixture')
  })
})
