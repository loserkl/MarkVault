/**
 * Shared pure-TS utilities for locating, keying, and replacing ```mermaid fenced blocks
 * with crisp exported images across Markdown, HTML, PDF, DOCX, and rich-text clipboard exports.
 */

export interface ScannedMermaidFence {
  start: number
  end: number
  indent: string
  code: string
  key: string
}

export function normalizeMermaidBlockKey(code: string): string {
  return code.replace(/\r\n?/g, '\n').trim()
}

function fnv1aHex8(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function buildMermaidPngAssetRelPath(key: string, index: number): string {
  return `assets/mermaid-${index + 1}-${fnv1aHex8(key)}.png`
}

export function inferMermaidDiagramLabel(code: string): string {
  const cleaned = code
    .replace(/\r\n?/g, '\n')
    .replace(/^---[\s\S]*?---\s*/m, '')
    .replace(/%%\{[\s\S]*?\}%%/g, '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith('%%'))
  if (!cleaned) return 'Mermaid 图表'
  if (/^(?:flowchart|graph)\b/i.test(cleaned)) return '流程图'
  if (/^sequenceDiagram\b/i.test(cleaned)) return '时序图'
  if (/^gantt\b/i.test(cleaned)) return '甘特图'
  if (/^erDiagram\b/i.test(cleaned)) return 'ER 图'
  if (/^classDiagram\b/i.test(cleaned)) return '类图'
  if (/^stateDiagram\b/i.test(cleaned)) return '状态图'
  if (/^pie\b/i.test(cleaned)) return '饼图'
  if (/^mindmap\b/i.test(cleaned)) return '思维导图'
  if (/^timeline\b/i.test(cleaned)) return '时间线'
  if (/^gitGraph\b/i.test(cleaned)) return '分支图'
  if (/^architecture(?:-beta)?\b/i.test(cleaned)) return '架构图'
  return 'Mermaid 图表'
}

/**
 * CommonMark-aware fenced code block scanner that locates top-level ```mermaid / ~~~mermaid blocks
 * without touching mermaid blocks nested inside longer outer fences (e.g. ````markdown).
 */
export function scanMermaidFences(markdown: string): ScannedMermaidFence[] {
  if (!markdown || !/\bmermaid\b/i.test(markdown)) return []

  const results: ScannedMermaidFence[] = []
  const len = markdown.length
  let pos = 0

  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let isMermaidFence = false
  let fenceStart = 0
  let fenceIndent = ''
  let bodyStart = 0

  while (pos < len) {
    const lineStart = pos
    let lineEnd = markdown.indexOf('\n', pos)
    let nextPos: number
    if (lineEnd === -1) {
      lineEnd = len
      nextPos = len
    } else {
      nextPos = lineEnd + 1
    }
    const rawLine = markdown.slice(lineStart, lineEnd)
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine

    if (!inFence) {
      const openMatch = /^([ \t]{0,3})(`{3,}|~{3,})([^\n]*)$/.exec(line)
      if (openMatch) {
        const marker = openMatch[2]
        const info = openMatch[3]
        // CommonMark: backtick fence info strings cannot contain backticks
        if (!(marker[0] === '`' && info.includes('`'))) {
          inFence = true
          fenceChar = marker[0]
          fenceLen = marker.length
          const langToken = info.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
          isMermaidFence = langToken === 'mermaid'
          fenceStart = lineStart
          fenceIndent = openMatch[1]
          bodyStart = nextPos
        }
      }
    } else {
      const closeRe = fenceChar === '`' ? /^[ \t]{0,3}(`{3,})[ \t]*$/ : /^[ \t]{0,3}(~{3,})[ \t]*$/
      const closeMatch = closeRe.exec(line)
      if (closeMatch && closeMatch[1].length >= fenceLen) {
        if (isMermaidFence) {
          const code = markdown.slice(bodyStart, lineStart)
          const key = normalizeMermaidBlockKey(code)
          if (key) {
            results.push({
              start: fenceStart,
              end: lineEnd,
              indent: fenceIndent,
              code,
              key
            })
          }
        }
        inFence = false
        isMermaidFence = false
      }
    }

    pos = nextPos
  }

  // Handle unclosed trailing mermaid fence gracefully (matches markdown-it behavior)
  if (inFence && isMermaidFence && bodyStart < len) {
    const code = markdown.slice(bodyStart, len)
    const key = normalizeMermaidBlockKey(code)
    if (key) {
      results.push({
        start: fenceStart,
        end: len,
        indent: fenceIndent,
        code,
        key
      })
    }
  }

  return results
}

export function extractMermaidCodeBlocks(markdown: string): Array<{ key: string; code: string }> {
  const seen = new Set<string>()
  const blocks: Array<{ key: string; code: string }> = []
  for (const fence of scanMermaidFences(markdown)) {
    if (seen.has(fence.key)) continue
    seen.add(fence.key)
    blocks.push({ key: fence.key, code: fence.code })
  }
  return blocks
}

export function replaceMermaidFencesWithMarkdownImages(
  markdown: string,
  resolveImage: (
    block: { key: string; code: string },
    index: number
  ) => { src: string; alt?: string } | null
): string {
  const fences = scanMermaidFences(markdown)
  if (fences.length === 0) return markdown

  let out = ''
  let cursor = 0
  let changed = false

  fences.forEach((fence, index) => {
    const resolved = resolveImage({ key: fence.key, code: fence.code }, index)
    if (!resolved || !resolved.src) return
    changed = true
    const alt = (resolved.alt || inferMermaidDiagramLabel(fence.code)).replace(/[\[\]\r\n]/g, ' ').trim() || '流程图'
    out += markdown.slice(cursor, fence.start)
    out += `${fence.indent}![${alt}](${resolved.src})`
    cursor = fence.end
  })

  return changed ? out + markdown.slice(cursor) : markdown
}
