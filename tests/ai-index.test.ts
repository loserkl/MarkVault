import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { chunkMarkdownNote } from '../src/main/ai/aiIndex/chunker'
import {
  cosineSimilarityWithInt8,
  quantizeVectorInt8,
  reciprocalRankFusion
} from '../src/main/ai/aiIndex/vectorMath'
import { AiIndexStore } from '../src/main/ai/aiIndex/indexStore'

describe('Semantic Knowledge Base Indexer & Hybrid RRF Retrieval', () => {
  it('chunks Markdown preserving heading paths, code blocks, and tables intact', () => {
    const md = [
      '# 系统架构',
      '这是一段系统总体架构介绍，包含核心设计目标和边界约束说明。',
      '## 数据库设计',
      '```sql\nSELECT id, title\nFROM notes\nWHERE is_deleted = 0;\n```',
      '| 字段 | 类型 | 说明 |',
      '| --- | --- | --- |',
      '| id | TEXT | 主键 |',
      '| title | TEXT | 标题 |',
      '## 性能指标',
      '所有核心交互响应目标 P95 小于 50 毫秒，冷启动零多余内存占用。'
    ].join('\n\n')

    const chunks = chunkMarkdownNote('note-1', '架构文档', md)
    expect(chunks.length).toBeGreaterThanOrEqual(1)
    const combined = chunks.map((c) => c.text).join('\n')
    expect(combined).toContain('SELECT id, title\nFROM notes\nWHERE is_deleted = 0;')
    expect(combined).toContain('| id | TEXT | 主键 |')
    expect(chunks.some((c) => c.headingPath.includes('系统架构'))).toBe(true)
  })

  it('quantizes vectors to int8 with >0.99 cosine fidelity and ranks via RRF', () => {
    const v1 = [0.82, -0.35, 0.44, 0.12, -0.91, 0.27, 0.63, -0.18]
    const v2 = [-0.75, 0.41, -0.39, -0.05, 0.88, -0.22, -0.51, 0.14]
    const q1 = quantizeVectorInt8(v1)
    const q2 = quantizeVectorInt8(v2)

    expect(cosineSimilarityWithInt8(v1, q1)).toBeGreaterThan(0.995)
    expect(cosineSimilarityWithInt8(v1, q2)).toBeLessThan(-0.9)

    const fused = reciprocalRankFusion(['c2', 'c1', 'c3'], ['c1', 'c4', 'c2'])
    expect(fused[0].id === 'c1' || fused[0].id === 'c2').toBe(true)
    expect(fused[0].fromLexical && fused[0].fromSemantic).toBe(true)
  })

  it('performs incremental hash diffing, instant lock purge, hybrid search, and related notes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-idx-'))
    const store = new AiIndexStore(dir)
    try {
      const diff1 = store.diffNoteChunks('n1', '数据库优化', '# 索引\n使用 SQLite FTS5 与 WAL 模式加速检索。', 'emb-v1')
      expect(diff1.toEmbed.length).toBe(1)
      store.commitNoteChunks('n1', diff1.allChunks, new Map([[diff1.allChunks[0].id, [1, 0, 0, 0]]]), 'emb-v1')

      // Re-diffing identical content skips embedding
      const diff1Again = store.diffNoteChunks('n1', '数据库优化', '# 索引\n使用 SQLite FTS5 与 WAL 模式加速检索。', 'emb-v1')
      expect(diff1Again.toEmbed.length).toBe(0)
      expect(diff1Again.unchangedChunkIds.length).toBe(1)

      const diff2 = store.diffNoteChunks('n2', 'SQLite 实践', '# 查询\n联合索引与 WAL 模式调优记录。', 'emb-v1')
      store.commitNoteChunks('n2', diff2.allChunks, new Map([[diff2.allChunks[0].id, [0.95, 0.3, 0, 0]]]), 'emb-v1')

      const diff3 = store.diffNoteChunks('n3', '旅行清单', '# 打包\n护照、充电器、防晒霜。', 'emb-v1')
      store.commitNoteChunks('n3', diff3.allChunks, new Map([[diff3.allChunks[0].id, [0, 0, 1, 0]]]), 'emb-v1')

      // Hybrid search favors n1 & n2 for [1, 0, 0, 0]
      const hits = store.searchHybrid({
        queryVector: [1, 0, 0, 0],
        model: 'emb-v1',
        ftsNoteIds: ['n2', 'n1'],
        excludedNoteIds: new Set(),
        topK: 5
      })
      expect(hits.length).toBeGreaterThanOrEqual(2)
      expect(hits[0].chunk.note_id === 'n1' || hits[0].chunk.note_id === 'n2').toBe(true)

      // Related notes for n1 should return n2 (high cosine) and NOT n3 (orthogonal)
      const related = store.findRelatedNotes('n1', new Set(), 5)
      expect(related.map((r) => r.noteId)).toEqual(['n2'])

      // Purging locked note removes all chunks & vectors immediately
      store.purgeNote('n2')
      expect(store.findRelatedNotes('n1', new Set(), 5)).toEqual([])
      expect(store.getStats().indexedNotes).toBe(2)
    } finally {
      store.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
