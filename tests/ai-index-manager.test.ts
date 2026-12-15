import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiIndexManager, type IndexableNote } from '../src/main/ai/aiIndex/indexManager'
import { AiIndexStore } from '../src/main/ai/aiIndex/indexStore'
import type { AiConfig, AiIndexStatus } from '../src/shared/types'

const cleanups: Array<() => void> = []
afterEach(() => {
  vi.restoreAllMocks()
  while (cleanups.length) cleanups.pop()!()
})

function setup(notes: IndexableNote[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-index-manager-'))
  const cfg: AiConfig = {
    provider: 'custom', baseUrl: 'https://remote.example.invalid/v1', model: 'test-embed',
    hasApiKey: false, temperature: 0, systemPrompt: '',
    features: {
      semanticIndex: true, redactSensitive: true, localOnly: false, allowLocalOffline: false,
      inlineGhost: false, inlineGhostDailyCap: 0, autoTitleTags: false, agentTools: false
    }
  }
  const payloads: string[][] = []
  const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
    const input = JSON.parse(String(init?.body)).input as string[]
    payloads.push(input)
    return Response.json({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) })
  })
  const byId = new Map(notes.map((n) => [n.id, n]))
  const getNoteById = vi.fn((id: string) => byId.get(id) ?? null)
  const listUnlockedNoteIds = vi.fn(() => [...byId.keys()])
  const statuses: AiIndexStatus[] = []
  const manager = new AiIndexManager({
    getLocalDir: () => dir, getAiConfig: () => cfg, getDecryptedKey: () => '',
    listUnlockedNoteIds, countUnlockedNotes: () => byId.size, getNoteById, fetchFn,
    onStatusChanged: (status) => statuses.push(status)
  })
  cleanups.push(() => {
    manager.resetForVaultChange()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const rebuild = async (clear = false) => {
    await manager.rebuildOrResume(clear)
    await vi.waitFor(() => expect(statuses.at(-1)?.state).toBe('idle'), { interval: 5, timeout: 5000 })
  }
  return { manager, cfg, getNoteById, listUnlockedNoteIds, payloads, fetchFn, rebuild }
}

describe('AI indexing privacy and work per note', () => {
  it('masks title, headings, body and chunk overlaps for incremental and full builds', async () => {
    const sample = 'synthetic-value'.repeat(10)
    const contentMd = '# password=' + sample + '\n\n' + 'x'.repeat(550) + ' token=' + sample + '\n\n' + 'y'.repeat(800)
    const note = { id: 'one', title: 'secret=' + sample, contentMd }
    const { manager, payloads, rebuild } = setup([note])
    await manager.indexSingleNote(note.id)
    await rebuild(true)
    expect(payloads).toHaveLength(2)
    for (const input of payloads) {
      expect(input.length).toBeGreaterThan(1)
      expect(input.join('')).toContain('[已脱敏:口令]')
      expect(input.join('')).not.toContain('synthetic-value')
    }
    expect(note.contentMd).toBe(contentMd)
  })

  it('keeps local inputs and explicitly unmasked inputs intact', async () => {
    const note = { id: 'one', title: 'local', contentMd: 'password=' + 'example'.repeat(2) }
    const { cfg, payloads, rebuild } = setup([note])
    cfg.features!.redactSensitive = false
    await rebuild(true)
    cfg.features!.redactSensitive = true
    cfg.baseUrl = 'http://127.0.0.1:1234/v1'
    await rebuild(true)
    expect(payloads).toHaveLength(2)
    expect(payloads.every(([text]) => text.includes(note.contentMd))).toBe(true)
  })

  it('counts without reading bodies and avoids unchanged writes, but removes stale trailing chunks', async () => {
    const notes = Array.from({ length: 50 }, (_, i) => ({ id: String(i), title: 'note', contentMd: 'data' }))
    notes[0].contentMd = 'Heading\n\n' + 'a'.repeat(900)
    const { manager, getNoteById, listUnlockedNoteIds, fetchFn, rebuild } = setup(notes)
    expect(manager.getStatus().totalNotes).toBe(50)
    expect(getNoteById).not.toHaveBeenCalled()
    expect(listUnlockedNoteIds).not.toHaveBeenCalled()
    await rebuild()
    expect(getNoteById).toHaveBeenCalledTimes(50)
    expect(listUnlockedNoteIds).toHaveBeenCalledTimes(1)
    const writes = vi.spyOn(AiIndexStore.prototype, 'commitNoteChunks')
    fetchFn.mockClear()
    await rebuild()
    expect(getNoteById).toHaveBeenCalledTimes(100)
    expect(fetchFn).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
    notes[0].contentMd = 'Heading'
    await manager.indexSingleNote('0')
    expect(writes).toHaveBeenCalledTimes(1)
    expect(manager.getStatus().totalChunks).toBe(50)
  })

  it('does not restore a purged note when a delayed embedding finishes', async () => {
    const { manager, fetchFn } = setup([{ id: 'n', title: 'sample', contentMd: 'text' }])
    let finish!: (response: Response) => void
    fetchFn.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve }))
    const pending = manager.indexSingleNote('n')
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledOnce())
    manager.purgeNote('n')
    expect(fetchFn.mock.calls[0][1]?.signal?.aborted).toBe(true)
    finish(Response.json({ data: [{ index: 0, embedding: [1, 0] }] }))
    await pending
    expect(manager.getStatus().indexedNotes).toBe(0)
  })
})
