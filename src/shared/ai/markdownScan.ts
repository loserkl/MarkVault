export interface ScannedMarkdownLine {
  line: string
  trimmed: string
  lineIndex: number
  inFence: boolean
  isFenceDelimiter: boolean
}

/**
 * Shared fence-aware line scanner for Markdown documents.
 * Used across checklist extraction, tag extraction, section slicing, and KB chunking.
 */
export function scanMarkdownLines(markdown: string): ScannedMarkdownLine[] {
  if (!markdown) return []
  const rawLines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const out: ScannedMarkdownLine[] = []
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]
    const trimmed = line.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const ch = marker[0] as '`' | '~'
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = marker.length
        out.push({ line, trimmed, lineIndex: i, inFence: true, isFenceDelimiter: true })
        continue
      }
      if (fenceChar === ch && marker.length >= fenceLen && trimmed === ch.repeat(marker.length)) {
        fenceChar = null
        fenceLen = 0
        out.push({ line, trimmed, lineIndex: i, inFence: true, isFenceDelimiter: true })
        continue
      }
    }
    out.push({ line, trimmed, lineIndex: i, inFence: fenceChar !== null, isFenceDelimiter: false })
  }

  return out
}
