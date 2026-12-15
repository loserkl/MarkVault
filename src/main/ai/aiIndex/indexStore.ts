import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { chunkMarkdownNote, type NoteChunk } from './chunker'
import {
  cosineSimilarityInt8Pair,
  cosineSimilarityWithInt8,
  quantizeVectorInt8,
  reciprocalRankFusion
} from './vectorMath'

export interface IndexedChunkRow {
  id: string
  note_id: string
  heading_path: string
  start_offset: number
  end_offset: number
  content_hash: string
  text: string
  updated_at: number
}

export interface VectorSearchHit {
  chunk: IndexedChunkRow
  score: number
  source: 'hybrid' | 'vector' | 'fts'
}

export interface RelatedNoteHit {
  noteId: string
  score: number
}

const INDEX_DB_FILENAME = 'ai-index.db'

/**
 * Lazy SQLite store for semantic chunks & int8 quantized vectors at `.local/ai-index.db`.
 * Never opens a DB handle until explicitly needed; closes cleanly on idle or memory trim.
 */
export class AiIndexStore {
  private db: Database.Database | null = null
  private readonly dbPath: string

  constructor(private readonly localDir: string) {
    this.dbPath = path.join(localDir, INDEX_DB_FILENAME)
  }

  public existsOnDisk(): boolean {
    return fs.existsSync(this.dbPath)
  }

  public getDbPath(): string {
    return this.dbPath
  }

  private ensureOpen(): Database.Database {
    if (this.db) return this.db
    fs.mkdirSync(this.localDir, { recursive: true })
    const db = new Database(this.dbPath)
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('temp_store = MEMORY')
    db.pragma('cache_size = -2000')
    db.pragma('mmap_size = 0')
    db.exec(`
      CREATE TABLE IF NOT EXISTS ai_chunks (
        id TEXT PRIMARY KEY,
        note_id TEXT NOT NULL,
        heading_path TEXT NOT NULL,
        start_offset INTEGER NOT NULL,
        end_offset INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        text TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_chunks_note ON ai_chunks(note_id);
      CREATE TABLE IF NOT EXISTS ai_vectors (
        chunk_id TEXT PRIMARY KEY,
        model TEXT NOT NULL,
        dim INTEGER NOT NULL,
        vec BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_vectors_model ON ai_vectors(model);
      CREATE TABLE IF NOT EXISTS ai_index_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
    this.db = db
    return db
  }

  public close(): void {
    if (this.db) {
      try {
        this.db.close()
      } catch {
        // ignore
      }
      this.db = null
    }
  }

  public getMeta(key: string): string | null {
    if (!this.db && !this.existsOnDisk()) return null
    const db = this.ensureOpen()
    const row = db.prepare('SELECT value FROM ai_index_meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ?? null
  }

  public setMeta(key: string, value: string): void {
    const db = this.ensureOpen()
    db.prepare('INSERT OR REPLACE INTO ai_index_meta (key, value) VALUES (?, ?)').run(key, value)
  }

  public purgeNote(noteId: string): void {
    if (!this.db && !this.existsOnDisk()) return
    const db = this.ensureOpen()
    const tx = db.transaction((id: string) => {
      db.prepare('DELETE FROM ai_vectors WHERE chunk_id IN (SELECT id FROM ai_chunks WHERE note_id = ?)').run(id)
      db.prepare('DELETE FROM ai_chunks WHERE note_id = ?').run(id)
    })
    tx(noteId)
  }

  public clearAll(): void {
    if (!this.db && !this.existsOnDisk()) return
    const db = this.ensureOpen()
    db.exec('DELETE FROM ai_vectors; DELETE FROM ai_chunks; DELETE FROM ai_index_meta;')
  }

  /**
   * Computes chunks for a note and returns ONLY those needing fresh embeddings
   * (skipping unchanged chunks with matching `content_hash` + `model`).
   */
  public diffNoteChunks(
    noteId: string,
    noteTitle: string,
    contentMd: string,
    model: string
  ): { allChunks: NoteChunk[]; toEmbed: NoteChunk[]; unchangedChunkIds: string[]; needsCommit: boolean } {
    const allChunks = chunkMarkdownNote(noteId, noteTitle, contentMd)
    const db = this.ensureOpen()
    const existingRows = db
      .prepare(
        `SELECT c.id, c.content_hash, c.start_offset, c.end_offset, v.model
         FROM ai_chunks c
         LEFT JOIN ai_vectors v ON v.chunk_id = c.id
         WHERE c.note_id = ?`
      )
      .all(noteId) as Array<Pick<IndexedChunkRow, 'id' | 'content_hash' | 'start_offset' | 'end_offset'> & {
        model: string | null
      }>
    const existingById = new Map(existingRows.map((row) => [row.id, row]))

    let needsCommit = allChunks.length !== existingRows.length
    const toEmbed: NoteChunk[] = []
    const unchangedChunkIds: string[] = []
    for (const ch of allChunks) {
      const prev = existingById.get(ch.id)
      if (prev && prev.content_hash === ch.contentHash && prev.model === model) {
        if (prev.start_offset !== ch.start || prev.end_offset !== ch.end) needsCommit = true
        unchangedChunkIds.push(ch.id)
      } else {
        toEmbed.push(ch)
      }
    }
    return { allChunks, toEmbed, unchangedChunkIds, needsCommit: needsCommit || toEmbed.length > 0 }
  }

  /**
   * Atomically replaces a note's chunks & stores newly computed quantized embeddings.
   */
  public commitNoteChunks(
    noteId: string,
    allChunks: readonly NoteChunk[],
    newVectors: ReadonlyMap<string, number[]>,
    model: string
  ): void {
    const db = this.ensureOpen()
    const now = Date.now()
    const validIds = new Set(allChunks.map((c) => c.id))
    const tx = db.transaction(() => {
      const oldRows = db
        .prepare('SELECT id FROM ai_chunks WHERE note_id = ?')
        .all(noteId) as Array<{ id: string }>
      for (const old of oldRows) {
        if (!validIds.has(old.id)) {
          db.prepare('DELETE FROM ai_vectors WHERE chunk_id = ?').run(old.id)
          db.prepare('DELETE FROM ai_chunks WHERE id = ?').run(old.id)
        }
      }
      const upsertChunk = db.prepare(
        `INSERT OR REPLACE INTO ai_chunks
         (id, note_id, heading_path, start_offset, end_offset, content_hash, text, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const upsertVec = db.prepare(
        'INSERT OR REPLACE INTO ai_vectors (chunk_id, model, dim, vec) VALUES (?, ?, ?, ?)'
      )
      for (const ch of allChunks) {
        upsertChunk.run(
          ch.id,
          ch.noteId,
          ch.headingPath,
          ch.start,
          ch.end,
          ch.contentHash,
          ch.text,
          now
        )
        const vec = newVectors.get(ch.id)
        if (vec && vec.length > 0) {
          upsertVec.run(ch.id, model, vec.length, quantizeVectorInt8(vec))
        }
      }
      db.prepare('INSERT OR REPLACE INTO ai_index_meta (key, value) VALUES (?, ?)').run(
        'embedding_model',
        model
      )
      db.prepare('INSERT OR REPLACE INTO ai_index_meta (key, value) VALUES (?, ?)').run(
        'last_updated_at',
        String(now)
      )
    })
    tx()
  }

  public getStats(): {
    indexedNotes: number
    totalChunks: number
    vectorCount: number
    embeddingModel: string
    dbSizeBytes: number
    lastUpdatedAt: number | null
  } {
    if (!this.db && !this.existsOnDisk()) {
      return {
        indexedNotes: 0,
        totalChunks: 0,
        vectorCount: 0,
        embeddingModel: '',
        dbSizeBytes: 0,
        lastUpdatedAt: null
      }
    }
    const db = this.ensureOpen()
    const chunkStat = db
      .prepare('SELECT COUNT(DISTINCT note_id) AS notes, COUNT(*) AS chunks FROM ai_chunks')
      .get() as { notes: number; chunks: number }
    const vecStat = db.prepare('SELECT COUNT(*) AS cnt FROM ai_vectors').get() as { cnt: number }
    const model = this.getMeta('embedding_model') ?? ''
    const lastRaw = this.getMeta('last_updated_at')
    let dbSizeBytes = 0
    try {
      dbSizeBytes = fs.statSync(this.dbPath).size
    } catch {
      dbSizeBytes = 0
    }
    return {
      indexedNotes: chunkStat?.notes ?? 0,
      totalChunks: chunkStat?.chunks ?? 0,
      vectorCount: vecStat?.cnt ?? 0,
      embeddingModel: model,
      dbSizeBytes,
      lastUpdatedAt: lastRaw ? Number(lastRaw) || null : null
    }
  }

  /**
   * Hybrid vector + FTS5 RRF search over non-locked chunks.
   * `ftsNoteRanks`: ordered noteIds returned by the main vault's SQLite FTS5 bm25 query.
   */
  public searchHybrid(params: {
    queryVector?: readonly number[]
    model?: string
    ftsNoteIds: readonly string[]
    excludedNoteIds: ReadonlySet<string>
    topK?: number
  }): VectorSearchHit[] {
    if (!this.db && !this.existsOnDisk()) return []
    const db = this.ensureOpen()
    const topK = params.topK ?? 8

    // 1. Collect vector top-30 candidates via streaming cursor so all BLOBs are never resident at once
    const vectorRankedIds: string[] = []
    const vectorScoreById = new Map<string, number>()
    if (params.queryVector && params.queryVector.length > 0) {
      const iter = (
        params.model
          ? db
              .prepare(
                `SELECT v.chunk_id, c.note_id, v.vec
                 FROM ai_vectors v
                 JOIN ai_chunks c ON c.id = v.chunk_id
                 WHERE v.model = ?`
              )
              .iterate(params.model)
          : db
              .prepare(
                `SELECT v.chunk_id, c.note_id, v.vec
                 FROM ai_vectors v
                 JOIN ai_chunks c ON c.id = v.chunk_id`
              )
              .iterate()
      ) as IterableIterator<{ chunk_id: string; note_id: string; vec: Buffer }>

      let topScored: Array<{ id: string; sim: number }> = []
      for (const r of iter) {
        if (params.excludedNoteIds.has(r.note_id)) continue
        const sim = cosineSimilarityWithInt8(params.queryVector, r.vec)
        if (sim > 0.15) {
          topScored.push({ id: r.chunk_id, sim })
          if (topScored.length >= 64) {
            topScored.sort((a, b) => b.sim - a.sim)
            topScored = topScored.slice(0, 30)
          }
        }
      }
      topScored.sort((a, b) => b.sim - a.sim)
      for (const s of topScored.slice(0, 30)) {
        vectorRankedIds.push(s.id)
        vectorScoreById.set(s.id, s.sim)
      }
    }

    // 2. Map FTS5 noteIds -> their chunks (up to 30 chunks)
    const lexicalRankedIds: string[] = []
    if (params.ftsNoteIds.length > 0) {
      const selectNoteChunks = db.prepare(
        'SELECT id FROM ai_chunks WHERE note_id = ? ORDER BY start_offset ASC LIMIT 3'
      )
      for (const noteId of params.ftsNoteIds) {
        if (params.excludedNoteIds.has(noteId)) continue
        const rows = selectNoteChunks.all(noteId) as Array<{ id: string }>
        for (const r of rows) {
          lexicalRankedIds.push(r.id)
          if (lexicalRankedIds.length >= 30) break
        }
        if (lexicalRankedIds.length >= 30) break
      }
    }

    if (lexicalRankedIds.length === 0 && vectorRankedIds.length === 0) return []

    const fused = reciprocalRankFusion(lexicalRankedIds, vectorRankedIds, 60).slice(0, topK * 2)
    const getChunk = db.prepare('SELECT * FROM ai_chunks WHERE id = ?')
    const hits: VectorSearchHit[] = []
    const perNoteCount = new Map<string, number>()

    for (const item of fused) {
      const row = getChunk.get(item.id) as IndexedChunkRow | undefined
      if (!row || params.excludedNoteIds.has(row.note_id)) continue
      const cnt = perNoteCount.get(row.note_id) ?? 0
      if (cnt >= 2) continue // max 2 chunks per note for diversity
      perNoteCount.set(row.note_id, cnt + 1)
      const source: VectorSearchHit['source'] =
        item.fromLexical && item.fromSemantic
          ? 'hybrid'
          : item.fromSemantic
            ? 'vector'
            : 'fts'
      hits.push({
        chunk: row,
        score: vectorScoreById.get(item.id) ?? item.score,
        source
      })
      if (hits.length >= topK) break
    }
    return hits
  }

  /**
   * Finds top-N semantically related notes purely from local vectors (zero network requests).
   */
  public findRelatedNotes(
    noteId: string,
    excludedNoteIds: ReadonlySet<string>,
    limit = 5
  ): RelatedNoteHit[] {
    if (!this.db && !this.existsOnDisk()) return []
    const db = this.ensureOpen()
    const sourceVecs = db
      .prepare(
        `SELECT v.vec, v.model
         FROM ai_vectors v
         JOIN ai_chunks c ON c.id = v.chunk_id
         WHERE c.note_id = ?
         ORDER BY c.start_offset ASC
         LIMIT 3`
      )
      .all(noteId) as Array<{ vec: Buffer; model: string }>
    if (sourceVecs.length === 0) return []

    const model = sourceVecs[0].model
    const candidates = db
      .prepare(
        `SELECT c.note_id, v.vec
         FROM ai_vectors v
         JOIN ai_chunks c ON c.id = v.chunk_id
         WHERE v.model = ? AND c.note_id != ?`
      )
      .iterate(model, noteId) as IterableIterator<{ note_id: string; vec: Buffer }>

    const bestByNote = new Map<string, number>()
    for (const cand of candidates) {
      if (excludedNoteIds.has(cand.note_id)) continue
      let maxSim = 0
      for (const sv of sourceVecs) {
        const sim = cosineSimilarityInt8Pair(sv.vec, cand.vec)
        if (sim > maxSim) maxSim = sim
      }
      const prev = bestByNote.get(cand.note_id) ?? 0
      if (maxSim > prev) bestByNote.set(cand.note_id, maxSim)
    }

    return Array.from(bestByNote.entries())
      .filter(([, score]) => score >= 0.25)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id, score]) => ({ noteId: id, score }))
  }
}
