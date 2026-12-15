/**
 * Compact int8 symmetric quantization for embedding vectors:
 * Format: [4-byte Float32LE scale] + [dim Int8 values in -127..127].
 * Cuts SQLite storage & RAM usage by ~4x vs Float32 while keeping cosine similarity > 0.998.
 */
export function quantizeVectorInt8(vec: readonly number[]): Buffer {
  const dim = vec.length
  const buf = Buffer.allocUnsafe(4 + dim)
  let maxAbs = 0
  for (let i = 0; i < dim; i++) {
    const a = Math.abs(vec[i] || 0)
    if (a > maxAbs) maxAbs = a
  }
  const scale = maxAbs > 1e-12 ? maxAbs / 127 : 1
  buf.writeFloatLE(scale, 0)
  for (let i = 0; i < dim; i++) {
    const q = Math.round((vec[i] || 0) / scale)
    buf.writeInt8(Math.max(-127, Math.min(127, q)), 4 + i)
  }
  return buf
}

export function dequantizeVectorInt8(buf: Buffer): Float32Array {
  if (buf.length < 4) return new Float32Array(0)
  const scale = buf.readFloatLE(0)
  const dim = buf.length - 4
  const out = new Float32Array(dim)
  for (let i = 0; i < dim; i++) {
    out[i] = buf.readInt8(4 + i) * scale
  }
  return out
}

export function cosineSimilarityWithInt8(query: readonly number[] | Float32Array, stored: Buffer): number {
  const dim = stored.length - 4
  if (dim <= 0 || query.length !== dim) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < dim; i++) {
    const a = query[i]
    const b = stored.readInt8(4 + i)
    dot += a * b
    normA += a * a
    normB += b * b
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 1e-12 ? dot / denom : 0
}

export function cosineSimilarityInt8Pair(aBuf: Buffer, bBuf: Buffer): number {
  const dim = aBuf.length - 4
  if (dim <= 0 || bBuf.length !== aBuf.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < dim; i++) {
    const a = aBuf.readInt8(4 + i)
    const b = bBuf.readInt8(4 + i)
    dot += a * b
    normA += a * a
    normB += b * b
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 1e-12 ? dot / denom : 0
}

/**
 * Reciprocal Rank Fusion (RRF) combining lexical (FTS5) and semantic (cosine) ranked chunk IDs.
 */
export function reciprocalRankFusion(
  lexicalIds: readonly string[],
  semanticIds: readonly string[],
  k = 60
): Array<{ id: string; score: number; fromLexical: boolean; fromSemantic: boolean }> {
  const scores = new Map<string, { score: number; fromLexical: boolean; fromSemantic: boolean }>()

  lexicalIds.forEach((id, rank) => {
    const cur = scores.get(id) ?? { score: 0, fromLexical: false, fromSemantic: false }
    cur.score += 1 / (k + rank + 1)
    cur.fromLexical = true
    scores.set(id, cur)
  })

  semanticIds.forEach((id, rank) => {
    const cur = scores.get(id) ?? { score: 0, fromLexical: false, fromSemantic: false }
    cur.score += 1 / (k + rank + 1)
    cur.fromSemantic = true
    scores.set(id, cur)
  })

  return Array.from(scores.entries())
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => b.score - a.score)
}
