export interface TocHeading {
  level: number
  text: string
  id: string
  line: number
}

/**
 * Lightweight zero-dependency heading extractor for WYSIWYG edit mode OutlinePanel.
 * Skips fenced code blocks and display math blocks with O(n) single-pass scanning.
 */
export function extractHeadingsFromMarkdown(markdown: string): TocHeading[] {
  if (!markdown) return []
  const headings: TocHeading[] = []
  const lines = markdown.split('\n')
  let inFence: string | null = null
  let inMath = false
  let counter = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (!inFence) inFence = marker
      else if (inFence === marker) inFence = null
      continue
    }
    if (inFence) continue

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
  const lines = md.split('\n')
  let inFence = false
  let currentIdx = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue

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
