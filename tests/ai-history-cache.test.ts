import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearAiConversations,
  clearAiHistoryCache,
  configureAiHistoryCacheLimits,
  DEFAULT_MAX_AI_HISTORY_CACHE_BYTES,
  DEFAULT_MAX_CACHED_AI_STORES,
  deleteAiConversation,
  getAiConversation,
  getAiHistoryCacheStats,
  listAiConversations,
  saveAiConversation,
  updateAiConversationMeta
} from '../src/main/core/aiHistoryStore'
import type { AiConversationRecord } from '../src/shared/types'

const tempDirs: string[] = []
function makeTempDir(prefix = 'mv-ai-cache-1a-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function makeConversation(
  id: string,
  body: string,
  opts?: { noteId?: string | null; title?: string; createdAt?: number; updatedAt?: number; msgCount?: number }
): AiConversationRecord {
  const createdAt = opts?.createdAt ?? 1000
  const updatedAt = opts?.updatedAt ?? 2000
  const msgCount = opts?.msgCount ?? 2
  const messages = Array.from({ length: msgCount }, (_, idx) => ({
    id: `${id}-m-${idx}`,
    role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: idx === 0 ? body : `${body} #reply-${idx}`,
    createdAt: createdAt + idx
  }))
  return {
    id,
    title: opts?.title ?? `会话 ${id}`,
    noteId: opts?.noteId === undefined ? `note-${id}` : opts.noteId,
    noteTitle: `笔记 ${id}`,
    pinned: false,
    createdAt,
    updatedAt,
    messages
  }
}

beforeEach(() => {
  clearAiHistoryCache()
  configureAiHistoryCacheLimits()
})

afterEach(() => {
  vi.restoreAllMocks()
  clearAiHistoryCache()
  configureAiHistoryCacheLimits()
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Batch 1A: aiHistoryStore unified LRU eviction, byte budget, and corruption safety', () => {
  it('enforces the 6-store cap across 8 sequential vault writes, LRU touch on read, and evicted-vault reload', () => {
    const base = makeTempDir('mv-ai-8vaults-')
    const vaults = Array.from({ length: 8 }, (_, i) => path.join(base, `vault-${i}`))
    const expectedDigests: string[] = []

    for (let i = 0; i < 8; i++) {
      const body = `合成测试正文_VAULT_${i}_${'中文English'.repeat(8)}`
      expectedDigests.push(sha256(body))
      const saved = saveAiConversation(vaults[i], makeConversation(`conv-${i}`, body, { createdAt: 1000 + i, updatedAt: 2000 + i }))
      expect(saved?.id).toBe(`conv-${i}`)
      expect(getAiHistoryCacheStats().entries).toBeLessThanOrEqual(DEFAULT_MAX_CACHED_AI_STORES)
    }

    // After 8 sequential writes, ONLY the 6 most recent vaults (2..7) stay resident in cache.
    const statsAfterWrites = getAiHistoryCacheStats()
    expect(statsAfterWrites.entries).toBe(6)
    expect(statsAfterWrites.maxEntries).toBe(6)
    expect(statsAfterWrites.approxBytes).toBeGreaterThan(0)
    const diskBytesRecent6 = vaults
      .slice(2)
      .reduce((sum, v) => sum + fs.statSync(path.join(v, 'ai-conversations.json')).size, 0)
    expect(statsAfterWrites.approxBytes).toBe(diskBytesRecent6)

    const readSpy = vi.spyOn(fs, 'readFileSync')

    // Re-reading recent vault 2 (currently LRU head) must be a cache HIT (0 disk reads) and promote it to LRU tail!
    const gotV2 = getAiConversation(vaults[2], 'conv-2')
    expect(gotV2).not.toBeNull()
    expect(sha256(gotV2!.messages[0].content)).toBe(expectedDigests[2])
    expect(readSpy).toHaveBeenCalledTimes(0)

    // Re-reading evicted vault 0 must trigger exactly 1 disk read, return intact content, and evict vault 3 (NOT promoted vault 2!)
    const gotV0 = getAiConversation(vaults[0], 'conv-0')
    expect(gotV0).not.toBeNull()
    expect(sha256(gotV0!.messages[0].content)).toBe(expectedDigests[0])
    expect(readSpy).toHaveBeenCalledTimes(1)
    expect(getAiHistoryCacheStats().entries).toBe(6)

    // Vault 2 is still cached (0 additional disk reads) because reading it moved it to LRU tail
    expect(getAiConversation(vaults[2], 'conv-2')?.id).toBe('conv-2')
    expect(readSpy).toHaveBeenCalledTimes(1)

    // Vault 3 was evicted -> reading it triggers 1 disk read
    const gotV3 = getAiConversation(vaults[3], 'conv-3')
    expect(sha256(gotV3!.messages[0].content)).toBe(expectedDigests[3])
    expect(readSpy).toHaveBeenCalledTimes(2)
    expect(getAiHistoryCacheStats().entries).toBe(6)

    // Every single one of the 8 vaults remains completely intact on disk
    for (let i = 0; i < 8; i++) {
      const rec = getAiConversation(vaults[i], `conv-${i}`)
      expect(rec).not.toBeNull()
      expect(sha256(rec!.messages[0].content)).toBe(expectedDigests[i])
      expect(getAiHistoryCacheStats().entries).toBeLessThanOrEqual(6)
    }
  })

  it('deducts previous size on repeated overwrites of the same vault so byte accounting never drifts', () => {
    const dir = makeTempDir('mv-ai-overwrite-')
    const filePath = path.join(dir, 'ai-conversations.json')

    for (let round = 1; round <= 12; round++) {
      const payload = `第${round}轮覆盖内容_${'X'.repeat(round * 120)}`
      saveAiConversation(dir, makeConversation('conv-same', payload, { updatedAt: 10_000 + round }))
      const diskSize = fs.statSync(filePath).size
      const stats = getAiHistoryCacheStats()
      expect(stats.entries).toBe(1)
      expect(stats.approxBytes).toBe(diskSize)
    }

    // Shrink by replacing with shorter content
    saveAiConversation(dir, makeConversation('conv-same', '短内容', { updatedAt: 99_999 }))
    expect(getAiHistoryCacheStats()).toMatchObject({
      entries: 1,
      approxBytes: fs.statSync(filePath).size
    })

    // Deleting the last conversation removes disk file and zeroes cache stats
    expect(deleteAiConversation(dir, 'conv-same')).toBe(true)
    expect(fs.existsSync(filePath)).toBe(false)
    expect(getAiHistoryCacheStats()).toMatchObject({ entries: 0, approxBytes: 0 })
  })

  it('enforces total byte budgets (including 8/16/32 MiB tiers) and skips caching single vaults exceeding budget while keeping disk reads/writes working', () => {
    // Default budget is 16 MiB
    expect(getAiHistoryCacheStats().maxApproxBytes).toBe(DEFAULT_MAX_AI_HISTORY_CACHE_BYTES)
    expect(DEFAULT_MAX_AI_HISTORY_CACHE_BYTES).toBe(16 * 1024 * 1024)

    // Verify 8 / 16 / 32 MiB budget configurations accept and clamp cleanly
    for (const mb of [8, 16, 32]) {
      configureAiHistoryCacheLimits({ maxStores: 6, maxApproxBytes: mb * 1024 * 1024 })
      expect(getAiHistoryCacheStats().maxApproxBytes).toBe(mb * 1024 * 1024)
    }

    // Tighten budget to 10 KiB to exercise byte-driven eviction & oversized single-vault bypass deterministically
    configureAiHistoryCacheLimits({ maxStores: 6, maxApproxBytes: 10 * 1024 })
    const base = makeTempDir('mv-ai-budget-')
    const small1 = path.join(base, 'small-1')
    const small2 = path.join(base, 'small-2')
    const small3 = path.join(base, 'small-3')
    const huge = path.join(base, 'huge-1')

    // Each ~4 KB serialized -> 2 fit in 10 KiB, 3rd evicts 1st
    saveAiConversation(small1, makeConversation('s1', 'A'.repeat(1800)))
    saveAiConversation(small2, makeConversation('s2', 'B'.repeat(1800)))
    expect(getAiHistoryCacheStats().entries).toBe(2)
    expect(getAiHistoryCacheStats().approxBytes).toBeLessThanOrEqual(10 * 1024)

    saveAiConversation(small3, makeConversation('s3', 'C'.repeat(1800)))
    expect(getAiHistoryCacheStats().entries).toBe(2)
    expect(getAiHistoryCacheStats().approxBytes).toBeLessThanOrEqual(10 * 1024)

    // Oversized single vault (~16 KB > 10 KiB budget): saves and reads cleanly from disk, skipped from cache!
    const hugeBody = `HUGE_${'华'.repeat(2600)}`
    const hugeDigest = sha256(hugeBody)
    saveAiConversation(huge, makeConversation('huge-c1', hugeBody))
    const entriesBeforeHugeRead = getAiHistoryCacheStats().entries
    const readSpy = vi.spyOn(fs, 'readFileSync')
    const read1 = getAiConversation(huge, 'huge-c1')
    const read2 = getAiConversation(huge, 'huge-c1')
    expect(read1).not.toBeNull()
    expect(sha256(read1!.messages[0].content)).toBe(hugeDigest)
    expect(sha256(read2!.messages[0].content)).toBe(hugeDigest)
    // Both reads hit disk because oversized store skipped caching; existing cached entries stayed within budget
    expect(readSpy).toHaveBeenCalledTimes(2)
    expect(getAiHistoryCacheStats().entries).toBe(entriesBeforeHugeRead)
    expect(getAiHistoryCacheStats().approxBytes).toBeLessThanOrEqual(10 * 1024)
  })

  it('detects external disk modifications via mtime/size and preserves prior file on atomic write failure', () => {
    const dir = makeTempDir('mv-ai-ext-fail-')
    const filePath = path.join(dir, 'ai-conversations.json')

    saveAiConversation(dir, makeConversation('c1', '原始正文_V1'))
    const v1Raw = fs.readFileSync(filePath, 'utf8')
    const v1Digest = sha256('原始正文_V1')

    // 1) Simulate disk write failure during renameSync -> error propagates, old file remains readable & intact
    const origRename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('ENOSPC simulated atomic rename failure')
    })
    expect(() => saveAiConversation(dir, makeConversation('c2', '写入失败不应落盘'))).toThrow('ENOSPC')
    vi.spyOn(fs, 'renameSync').mockImplementation(origRename)

    expect(fs.readFileSync(filePath, 'utf8')).toBe(v1Raw)
    expect(listAiConversations(dir).map((c) => c.id)).toEqual(['c1'])
    expect(sha256(getAiConversation(dir, 'c1')!.messages[0].content)).toBe(v1Digest)

    // 2) External modification on disk -> cache invalidates and reads fresh record
    const extRecord = makeConversation('c-ext', '外部修改写入的新正文_EXT_2026', { updatedAt: 55_000 })
    const extPayload = JSON.stringify({ version: 1, conversations: [extRecord] })
    fs.writeFileSync(filePath, extPayload, 'utf8')
    const futureTime = new Date(Date.now() + 5000)
    fs.utimesSync(filePath, futureTime, futureTime)

    const readSpy = vi.spyOn(fs, 'readFileSync')
    const loaded = getAiConversation(dir, 'c-ext')
    expect(loaded).not.toBeNull()
    expect(loaded!.messages[0].content).toBe('外部修改写入的新正文_EXT_2026')
    expect(readSpy).toHaveBeenCalledTimes(1)
    expect(getAiHistoryCacheStats().approxBytes).toBe(fs.statSync(filePath).size)
  })

  it('never treats corrupted/invalid JSON as empty history on mutations, and recovers cleanly after cache clear/reopen', () => {
    const dir = makeTempDir('mv-ai-corrupt-')
    const filePath = path.join(dir, 'ai-conversations.json')
    const corruptedRaw = '{"version":1,"conversations":[{"id":"broken"'
    fs.writeFileSync(filePath, corruptedRaw, 'utf8')

    // Read-only list/get remain resilient without crashing
    expect(listAiConversations(dir)).toEqual([])
    expect(getAiConversation(dir, 'broken')).toBeNull()
    expect(getAiHistoryCacheStats().entries).toBe(0)

    // Mutating operations MUST throw instead of overwriting the unreadable/corrupted file as empty!
    expect(() => saveAiConversation(dir, makeConversation('c-new', '新对话'))).toThrow()
    expect(() => updateAiConversationMeta(dir, 'broken', { title: 'x' })).toThrow()
    expect(() => deleteAiConversation(dir, 'broken')).toThrow()
    expect(() => clearAiConversations(dir, 'note-1')).toThrow()
    expect(fs.readFileSync(filePath, 'utf8')).toBe(corruptedRaw)

    // Explicit full clear still removes the broken file when requested
    clearAiConversations(dir)
    expect(fs.existsSync(filePath)).toBe(false)

    // Retention rules (max 80 conversations, max 60 messages per conversation) + simulated restart reload
    const validDir = makeTempDir('mv-ai-reopen-')
    saveAiConversation(validDir, makeConversation('c-big', '重开验证正文', { msgCount: 75 }))
    const freed = clearAiHistoryCache()
    expect(freed).toBeGreaterThan(0)
    expect(getAiHistoryCacheStats()).toMatchObject({ entries: 0, approxBytes: 0 })

    const readSpy = vi.spyOn(fs, 'readFileSync')
    const reopened = getAiConversation(validDir, 'c-big')
    expect(readSpy).toHaveBeenCalledTimes(1)
    expect(reopened).not.toBeNull()
    expect(reopened!.messages).toHaveLength(60)
    expect(reopened!.messages[0].content).toContain('#reply-15')
  })

  it('keeps aiHistoryStore strictly inside main process without importing renderer modules', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/main/core/aiHistoryStore.ts'), 'utf8')
    expect(src).not.toMatch(/from\s+['"][^'"]*renderer/)
    expect(src).not.toMatch(/from\s+['"]react['"]/)
  })
})

