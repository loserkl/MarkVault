import crypto from 'node:crypto'
import { scanMarkdownLines } from '../../../shared/ai/markdownScan'

export interface NoteChunk {
  id: string
  noteId: string
  headingPath: string
  start: number
  end: number
  contentHash: string
  text: string
}

const MIN_CHUNK_CHARS = 300
const TARGET_CHUNK_CHARS = 760
const OVERLAP_CHARS = 80
/** Bound AI chunking on multi-MB / 100k-row data notes so indexing never stalls or bloats SQLite/embeddings. */
const MAX_AI_CHUNK_SOURCE_CHARS = 120_000
const MAX_ATOMIC_BLOCK_CHARS = 3_200
const MAX_CHUNKS_PER_NOTE = 120

interface AtomicBlock {
  text: string
  start: number
  end: number
  headingPath: string
}

function hashChunk(headingPath: string, text: string): string {
  return crypto.createHash('sha256').update(`${headingPath}\n${text}`).digest('hex').slice(0, 24)
}

/**
 * Splits a Markdown note into semantic chunks (300–800 chars, ~80 char overlap):
 * - Tracks hierarchical heading path (`H1 › H2 › H3`)
 * - Preserves fenced code blocks and Markdown tables as atomic blocks (never split mid-block)
 */
export function chunkMarkdownNote(noteId: string, noteTitle: string, contentMd: string): NoteChunk[] {
  let src = (contentMd || '').replace(/\r\n?/g, '\n')
  if (!src.trim()) return []
  if (src.length > MAX_AI_CHUNK_SOURCE_CHARS) {
    const cutNl = src.lastIndexOf('\n', MAX_AI_CHUNK_SOURCE_CHARS)
    src = src.slice(0, cutNl > MAX_AI_CHUNK_SOURCE_CHARS - 8_000 ? cutNl : MAX_AI_CHUNK_SOURCE_CHARS)
  }

  const scanned = scanMarkdownLines(src)
  const headingStack: Array<{ level: number; title: string }> = []
  const currentPath = (): string => {
    const parts = headingStack.map((h) => h.title)
    return parts.length > 0 ? parts.join(' › ') : noteTitle.trim() || '正文'
  }

  const blocks: AtomicBlock[] = []
  let offset = 0
  let blockStart = 0
  let blockLines: string[] = []
  let blockChars = 0
  let blockPath = currentPath()
  let inTable = false

  const flushBlock = () => {
    const rawText = blockLines.join('\n').trim()
    if (rawText) {
      if (rawText.length <= MAX_ATOMIC_BLOCK_CHARS) {
        blocks.push({
          text: rawText,
          start: blockStart,
          end: offset,
          headingPath: blockPath
        })
      } else {
        // Bound oversized code/table blocks (e.g. 100k-row DB dumps) into a compact representative slice
        const cut = rawText.lastIndexOf('\n', MAX_ATOMIC_BLOCK_CHARS)
        const clipped = rawText.slice(0, cut > MAX_ATOMIC_BLOCK_CHARS - 400 ? cut : MAX_ATOMIC_BLOCK_CHARS).trimEnd()
        blocks.push({
          text: `${clipped}\n…（数据块较长，已截断用于语义索引）`,
          start: blockStart,
          end: Math.min(offset, blockStart + clipped.length),
          headingPath: blockPath
        })
      }
    }
    blockLines = []
    blockChars = 0
  }

  const pushBlockLine = (line: string) => {
    // Stop accumulating lines inside a giant single code/table block once well past MAX_ATOMIC_BLOCK_CHARS
    if (blockChars <= MAX_ATOMIC_BLOCK_CHARS + 512) {
      blockLines.push(line)
      blockChars += line.length + 1
    }
  }

  for (let i = 0; i < scanned.length; i++) {
    const { line, trimmed, inFence, isFenceDelimiter } = scanned[i]
    const lineStart = offset
    const lineLen = line.length + 1

    if (isFenceDelimiter) {
      // Starting fence: flush preceding paragraph
      if (inFence && blockLines.length > 0 && !scanned[i - 1]?.inFence) {
        flushBlock()
        blockStart = lineStart
        blockPath = currentPath()
      }
      if (blockLines.length === 0) {
        blockStart = lineStart
        blockPath = currentPath()
      }
      pushBlockLine(line)
      offset += lineLen
      // Closing fence: flush complete code block as one atomic unit
      if (i > 0 && scanned[i - 1]?.inFence && !scanned[i + 1]?.inFence) {
        flushBlock()
      }
      continue
    }

    if (inFence) {
      if (blockLines.length === 0) {
        blockStart = lineStart
        blockPath = currentPath()
      }
      pushBlockLine(line)
      offset += lineLen
      continue
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed)
    if (headingMatch) {
      flushBlock()
      inTable = false
      const level = headingMatch[1].length
      const title = headingMatch[2].trim()
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop()
      }
      headingStack.push({ level, title })
      blockStart = lineStart
      blockPath = currentPath()
      pushBlockLine(line)
      offset += lineLen
      continue
    }

    const looksLikeTableRow = trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length >= 3
    if (looksLikeTableRow) {
      if (!inTable && blockLines.length > 0) {
        flushBlock()
        blockStart = lineStart
        blockPath = currentPath()
      }
      inTable = true
      if (blockLines.length === 0) {
        blockStart = lineStart
        blockPath = currentPath()
      }
      pushBlockLine(line)
      offset += lineLen
      continue
    } else if (inTable) {
      flushBlock()
      inTable = false
    }

    if (!trimmed) {
      flushBlock()
      offset += lineLen
      continue
    }

    if (blockLines.length === 0) {
      blockStart = lineStart
      blockPath = currentPath()
    }
    pushBlockLine(line)
    offset += lineLen
  }
  flushBlock()

  // Pack atomic blocks into 300-800 char chunks with ~80 char overlap
  const chunks: NoteChunk[] = []
  let accBlocks: AtomicBlock[] = []
  let accLen = 0

  const emitChunk = () => {
    if (accBlocks.length === 0 || chunks.length >= MAX_CHUNKS_PER_NOTE) return
    const text = accBlocks.map((b) => b.text).join('\n\n').trim()
    if (!text) return
    const first = accBlocks[0]
    const last = accBlocks[accBlocks.length - 1]
    const headingPath = first.headingPath
    const idx = chunks.length
    chunks.push({
      id: `${noteId}::c${idx}`,
      noteId,
      headingPath,
      start: first.start,
      end: Math.min(src.length, last.end),
      contentHash: hashChunk(headingPath, text),
      text
    })
  }

  for (const blk of blocks) {
    if (chunks.length >= MAX_CHUNKS_PER_NOTE) break
    const switchingHeading =
      accBlocks.length > 0 &&
      accBlocks[0].headingPath !== blk.headingPath &&
      accLen >= MIN_CHUNK_CHARS

    if (switchingHeading || (accLen > 0 && accLen + blk.text.length + 2 > TARGET_CHUNK_CHARS)) {
      emitChunk()
      // Carry tail overlap from previous chunk if staying in same heading
      if (!switchingHeading && accBlocks.length > 0) {
        const tailText = accBlocks[accBlocks.length - 1].text
        if (tailText.length <= OVERLAP_CHARS * 2) {
          accBlocks = [accBlocks[accBlocks.length - 1]]
          accLen = tailText.length
        } else {
          const tailSlice = tailText.slice(-OVERLAP_CHARS)
          accBlocks = [
            {
              text: tailSlice,
              start: Math.max(0, accBlocks[accBlocks.length - 1].end - OVERLAP_CHARS),
              end: accBlocks[accBlocks.length - 1].end,
              headingPath: blk.headingPath
            }
          ]
          accLen = tailSlice.length
        }
      } else {
        accBlocks = []
        accLen = 0
      }
    }

    accBlocks.push(blk)
    accLen += (accLen > 0 ? 2 : 0) + blk.text.length
  }
  emitChunk()

  return chunks
}
