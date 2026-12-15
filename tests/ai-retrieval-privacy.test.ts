import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import { AiIndexStore } from '../src/main/ai/aiIndex/indexStore'
import { registerAiIpcHandlers, type RegisterAiIpcDeps } from '../src/main/ai/aiIpc'
import { NetworkGuard } from '../src/main/core/networkGuard'
import type { AiConfig, AiRetrieveResult } from '../src/shared/types'

it('ai:retrieve redacts remote queries and renumbers readable citations from a stale hybrid index', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-retrieval-'))
  const store = new AiIndexStore(dir)
  const config: AiConfig = {
    provider: 'openai', baseUrl: 'https://remote.example.com/v1', model: 'test-embedding',
    hasApiKey: true, temperature: 0, systemPrompt: '',
    features: {
      semanticIndex: true, redactSensitive: true, localOnly: false, allowLocalOffline: false,
      inlineGhost: false, inlineGhostDailyCap: 0, autoTitleTags: false, agentTools: false
    }
  }
  const ids = ['locked', 'first', 'deleted', 'missing', 'edited', 'second']
  const handlers = new Map<string, Parameters<RegisterAiIpcDeps['handle']>[1]>()
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: [{ index: 0, embedding: [1, 0] }] })
  )
  const runtime = registerAiIpcHandlers({
    handle: (channel, listener) => handlers.set(channel, listener),
    configStore: {
      getAiConfig: () => config,
      getDecryptedAiApiKey: () => 'test-only'
    } as RegisterAiIpcDeps['configStore'],
    networkGuard: new NetworkGuard(),
    aiNetFetch: fetch,
    activeAiStreams: new Map(),
    sendToAllWindows: () => {},
    vault: {
      getLocalDir: () => dir,
      isNoteLocked: (id) => id === 'locked',
      // Both indexes predate the lock and deletions. Only getNote reflects the current vault.
      searchNotesFts: () => ids.map((id) => ({ id, title: id })),
      getNote: (id) => id === 'missing' ? null : {
        id, title: id, contentMd: id === 'edited' ? 'new content' : `body-${id}`,
        isLocked: id === 'locked', isDeleted: id === 'deleted'
      },
      listUnlockedNoteIds: () => ['first', 'second', 'edited'],
      countUnlockedNotes: () => 3,
      workspaceAdapter: {} as RegisterAiIpcDeps['vault']['workspaceAdapter']
    }
  })
  try {
    ids.forEach((id, rank) => {
      const { allChunks } = store.diffNoteChunks(id, id, `body-${id}`, config.model)
      store.commitNoteChunks(id, allChunks, new Map([[allChunks[0].id, [1, rank * 0.2]]]), config.model)
    })
    const query = '查找配置 password=' + 'sample'.repeat(2)
    const result: AiRetrieveResult = await handlers.get('ai:retrieve')!({} as IpcMainInvokeEvent, { query })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).input).toEqual(['查找配置 password=[已脱敏:口令]'])
    expect(result.mode).toBe('hybrid')
    expect(result.items.map(({ index, noteId, source }) => [index, noteId, source])).toEqual([
      [1, 'first', 'hybrid'],
      [2, 'second', 'hybrid']
    ])
    expect(result.materialText).toContain('[1] 《first》')
    expect(result.materialText).toContain('[2] 《second》')
    expect(result.materialText).not.toMatch(/locked|deleted|missing|body-edited/)
    const offline: AiRetrieveResult = await handlers.get('ai:retrieve')!({} as IpcMainInvokeEvent, {
      query, embeddingBaseUrl: ''
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(offline.mode).toBe('fts')
  } finally {
    runtime.onVaultChanged()
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
