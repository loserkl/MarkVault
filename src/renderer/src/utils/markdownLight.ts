export interface TocHeading {
  level: number
  text: string
  id: string
  line: number
}

interface FenceState {
  marker: '`' | '~'
  length: number
}

function updateFenceState(
  line: string,
  current: FenceState | null
): { fence: FenceState | null; isFenceLine: boolean } {
  if (!current) {
    const openMatch = /^\s*(`{3,}|~{3,})/.exec(line)
    if (!openMatch) return { fence: null, isFenceLine: false }
    const seq = openMatch[1]
    const marker = seq[0] as '`' | '~'
    if (marker === '`' && line.slice(openMatch[0].length).includes('`')) {
      return { fence: null, isFenceLine: false }
    }
    return { fence: { marker, length: seq.length }, isFenceLine: true }
  }

  const closeMatch = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
  if (closeMatch && closeMatch[1][0] === current.marker && closeMatch[1].length >= current.length) {
    return { fence: null, isFenceLine: true }
  }
  return { fence: current, isFenceLine: false }
}

/**
 * Lightweight zero-dependency heading extractor for WYSIWYG edit mode OutlinePanel.
 * Skips fenced code blocks and display math blocks with O(n) single-pass scanning.
 */
export function extractHeadingsFromMarkdown(markdown: string): TocHeading[] {
  if (!markdown) return []
  const headings: TocHeading[] = []
  const lines = markdown.split('\n')
  let inFence: FenceState | null = null
  let inMath = false
  let counter = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceUpdate = updateFenceState(line, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine || inFence) continue

    const trimmed = line.trim()
    if (trimmed.startsWith('$$')) {
      if (!(trimmed.length > 4 && trimmed.endsWith('$$'))) {
        inMath = !inMath
      }
      continue
    }
    if (inMath) continue

    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) {
      const text = m[2]
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[*_`~==]+/g, '')
        .trim()
      if (text) {
        headings.push({
          level: m[1].length,
          text,
          id: `heading-${counter++}`,
          line: i
        })
      }
    }
  }
  return headings
}

/**
 * Toggle the N-th Markdown task list checkbox (- [ ] <-> - [x]) safely outside fenced code blocks.
 */
export function toggleTaskCheckboxInMarkdown(md: string, targetIndex: number): string {
  if (targetIndex < 0) return md
  const lines = md.split('\n')
  let inFence: FenceState | null = null
  let currentIdx = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceUpdate = updateFenceState(line, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine || inFence) continue

    const match = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line)
    if (match) {
      if (currentIdx === targetIndex) {
        const nextCheck = match[2].toLowerCase() === 'x' ? ' ' : 'x'
        lines[i] = `${match[1]}${nextCheck}${match[3]}`
        return lines.join('\n')
      }
      currentIdx++
    }
  }
  return md
}
